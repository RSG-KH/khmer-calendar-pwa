// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import {
  calendarCatalog,
  occurrencePresentation,
  type CalendarCatalog,
  type CatalogEvent,
  type CatalogHolidayCalendar,
  type CatalogNewYearArrival,
  type CatalogOverride,
  type CatalogSource,
  type PublicHolidayNote
} from './RecurringEvents';
import { KhmerCalendar, calendarEngine, toEpochDay, fromEpochDay } from '../domain/KhmerCalendar';
import { EventDateOverride, GregorianDate, createRule, type RecurrenceRule as EngineRecurrenceRule } from 'khmer-calendar-engine';
import { L } from './i18n';
import { namedTimeZone } from '../domain/DateTime';
import { Storage } from './Storage';
import { customEventOccurrences } from './CustomEventOccurrences';
import type { EventRepeat } from '../domain/EventRepeat';

export type EventKind = 'HOLIDAY' | 'OBSERVANCE' | 'HOLY_DAY' | 'CUSTOM';
export type DateBasis = 'calculated' | 'khmer_lunar' | 'custom' | 'recorded' | 'corrected' | 'official';

export interface CalendarEvent {
  id: string;
  eventId?: string;
  date: string; // 'YYYY-MM-DD'
  titleKm: string;
  titleEn: string;
  kind: EventKind;
  basis: DateBasis;
  officialSourceUrl?: string | null;
  citation?: string | null;
  citationEn?: string | null;
  citationKm?: string | null;
  displayNote?: PublicHolidayNote;
  cancelledLeave?: { citationEn: string | null; citationKm: string | null; displayNote?: PublicHolidayNote };
  sourceIds?: string[];
  time?: string;
  notes?: string;
  instant?: string;
  seriesId?: string;
  repeat?: EventRepeat;
  anniversaryBase?: number;
}

const eventKindOrder: Record<EventKind, number> = { CUSTOM: 0, HOLIDAY: 1, OBSERVANCE: 2, HOLY_DAY: 3 };

export function compareCalendarEvents(a: CalendarEvent, b: CalendarEvent): number {
  const dateOrder = a.date.localeCompare(b.date);
  if (dateOrder) return dateOrder;
  const kindOrder = eventKindOrder[a.kind] - eventKindOrder[b.kind];
  if (kindOrder) return kindOrder;
  // A missing personal-event time follows every valid clock time, including midnight.
  if (a.kind === 'CUSTOM') return (a.time || '24:00').localeCompare(b.time || '24:00');
  return a.id.localeCompare(b.id);
}

export class CatalogEvaluator {
  private readonly compiledRules: Map<string, EngineRecurrenceRule>;
  private readonly sourcesMap: Map<string, CatalogSource>;
  private readonly eventsMap: Map<string, CatalogEvent>;
  private readonly arrivalsByYear: Map<number, CatalogNewYearArrival>;
  private readonly overridesByEvent: Map<string, CatalogOverride[]>;
  private readonly holidayCalendarsByYear: Map<number, CatalogHolidayCalendar>;

  constructor(private readonly catalog: CalendarCatalog) {
    this.compiledRules = new Map<string, EngineRecurrenceRule>(
      catalog.events.filter(e => !!e.rule).map(e => [e.id, createRule(e.rule!)])
    );
    this.sourcesMap = new Map<string, CatalogSource>(
      catalog.sources.map(s => [s.id, s])
    );
    this.eventsMap = new Map<string, CatalogEvent>(
      catalog.events.map(e => [e.id, e])
    );
    this.arrivalsByYear = new Map<number, CatalogNewYearArrival>(
      catalog.newYearArrivals?.map(a => [a.year, a]) ?? []
    );
    this.overridesByEvent = new Map<string, CatalogOverride[]>();
    for (const override of catalog.overrides) {
      const list = this.overridesByEvent.get(override.eventId);
      if (list) list.push(override);
      else this.overridesByEvent.set(override.eventId, [override]);
    }
    this.holidayCalendarsByYear = new Map<number, CatalogHolidayCalendar>(
      catalog.holidayCalendars.map(c => [c.year, c])
    );
  }

  private getSourceInfo(sourceIds: string[]) {
    const sources = sourceIds.map(id => this.sourcesMap.get(id)).filter((s): s is CatalogSource => !!s);
    const govSources = sources.filter(s => s.kind === 'government');
    if (govSources.length === 0) {
      return { url: null, citationEn: null, citationKm: null };
    }
    const withUrl = govSources.find(s => !!s.url);
    const withRef = govSources.find(s => !!s.referenceKm || !!s.reference);
    const primary = withRef || govSources[0];

    const url = withUrl?.url || primary?.url || null;
    const citationEn = primary?.reference || primary?.title || null;
    const citationKm = primary?.referenceKm || primary?.reference || primary?.title || null;
    return { url, citationEn, citationKm };
  }

  private eventDates(event: CatalogEvent, year: number) {
    const dates = new Map<string, { basis: 'recorded' | 'corrected' | 'calculated'; sourceIds: string[] }>();
    const yearPrefix = `${year}-`;
    for (const date of event.dates ?? []) {
      if (date.startsWith(yearPrefix)) dates.set(date, { basis: 'recorded', sourceIds: event.sourceIds });
    }

    const rule = event.rule;
    if (!rule) return dates;
    const compiled = this.compiledRules.get(event.id)!;
    const overrides = this.overridesByEvent.get(event.id) ?? [];
    const firstYear = Math.max(KhmerCalendar.minYear, rule.fromYear);
    const lastYear = Math.min(KhmerCalendar.maxYear, rule.throughYear);
    // Offsets and durations can cross two year boundaries. Overrides can move an occurrence farther.
    const anchorYears = new Set<number>();
    for (let anchor = Math.max(firstYear, year - 2); anchor <= Math.min(lastYear, year + 2); anchor++) {
      anchorYears.add(anchor);
    }
    for (const override of overrides) {
      if (override.year >= firstYear && override.year <= lastYear && override.dates.some(d => d.startsWith(yearPrefix))) {
        anchorYears.add(override.year);
      }
    }

    for (const anchor of anchorYears) {
      const override = overrides.find(o => o.year === anchor);
      const replacement = override ? new EventDateOverride(event.id, anchor, override.dates.map(iso => {
        const [y, m, d] = iso.split('-').map(Number);
        return new GregorianDate(y, m, d);
      }), override.sourceId, override.reason) : undefined;
      for (const occ of calendarEngine.evaluateRule(anchor, compiled, replacement)) {
        const date = occ.date.iso;
        if (occ.date.year !== year || (event.kind === 'historical' && event.originalDate && date < event.originalDate)) continue;
        if (occ.basis === 'source_override' && occ.sourceId) {
          const sourceIds = event.id === 'khmer_new_year_1' ? [...event.sourceIds, occ.sourceId] : [occ.sourceId];
          dates.set(date, { basis: 'corrected', sourceIds });
        } else if (!dates.has(date)) {
          dates.set(date, { basis: 'calculated', sourceIds: event.sourceIds });
        }
      }
    }
    return dates;
  }

  evaluateYear(year: number): CalendarEvent[] {
    if (!Number.isInteger(year) || year < KhmerCalendar.minYear || year > KhmerCalendar.maxYear) {
      throw new RangeError('Supported years: 1800–2200.');
    }

    const events: CalendarEvent[] = [];
    for (const event of this.catalog.events) {
      for (const [date, detail] of this.eventDates(event, year)) {
        const display = occurrencePresentation(event.id, event.names, event.anniversaryBase, year, date, this.arrivalsByYear);
        events.push({
          id: event.id,
          eventId: event.id,
          date,
          titleKm: display.km,
          titleEn: display.en,
          kind: 'OBSERVANCE',
          basis: detail.basis,
          sourceIds: [...new Set([...detail.sourceIds, ...display.arrivalSourceIds])],
          anniversaryBase: event.anniversaryBase
        });
      }
    }

    // Only active leave designations overlay the cultural occurrences.
    const holidayCalendar = this.holidayCalendarsByYear.get(year);
    if (holidayCalendar) {
      for (const h of holidayCalendar.holidays) {
        if (h.status !== 'active' && h.status !== 'cancelled') continue;
        const { url, citationEn, citationKm } = this.getSourceInfo(h.sourceIds);
        const note = h.noteId ? this.catalog.holidayNotes?.[h.noteId] : undefined;
        const displayNote = typeof note === 'object' ? note : undefined;
        const eventId = h.eventId ?? h.id;
        const linked = this.eventsMap.get(eventId);

        for (const date of h.dates) {
          if (h.status === 'cancelled') {
            const observance = h.eventId && events.find(e => e.kind === 'OBSERVANCE' && e.eventId === h.eventId && e.date === date);
            if (observance) observance.cancelledLeave = { citationEn, citationKm, displayNote };
            continue;
          }
          const display = occurrencePresentation(eventId, h.names, linked?.anniversaryBase, year, date, this.arrivalsByYear);

          const existing = events.find(e => e.date === date && e.id === h.id)
            ?? (h.eventId ? events.find(e => e.date === date && e.eventId === h.eventId) : undefined);
          if (existing) {
            existing.kind = 'HOLIDAY';
            existing.displayNote = displayNote;
            existing.basis = 'official';
            existing.eventId = existing.eventId ?? h.eventId;
            if (display.km) existing.titleKm = display.km;
            if (display.en) existing.titleEn = display.en;
            existing.anniversaryBase = existing.anniversaryBase ?? linked?.anniversaryBase;
            existing.sourceIds = [...new Set([...(existing.sourceIds || []), ...h.sourceIds, ...display.arrivalSourceIds])];
            if (url) existing.officialSourceUrl = url;
            if (citationEn) existing.citation = citationEn;
            if (citationEn) existing.citationEn = citationEn;
            if (citationKm) existing.citationKm = citationKm;
          } else {
            events.push({
              id: h.id,
              eventId: h.eventId,
              date,
              titleKm: display.km,
              titleEn: display.en,
              kind: 'HOLIDAY',
              basis: 'official',
              displayNote,
              officialSourceUrl: url,
              citation: citationEn,
              citationEn,
              citationKm,
              sourceIds: [...new Set([...h.sourceIds, ...display.arrivalSourceIds])],
              anniversaryBase: linked?.anniversaryBase
            });
          }
        }
      }
    }

    // Buddhist Holy Days (Thngai Sil)
    const holyDays = calculateHolyDays(year);
    for (const date of holyDays) {
      events.push({
        id: `sil:${date}`,
        date,
        titleKm: L.text('event.holy_day', true),
        titleEn: L.text('event.holy_day', false),
        kind: 'HOLY_DAY',
        basis: 'khmer_lunar'
      });
    }

    events.sort(compareCalendarEvents);
    return events;
  }
}

function calculateHolyDays(year: number): string[] {
  const dates: string[] = [];
  const startEpoch = toEpochDay(year, 1, 1);
  const endEpoch = toEpochDay(year, 12, 31);
  for (let epoch = startEpoch; epoch <= endEpoch; epoch++) {
    const { year: dy, month: dm, day: dd } = fromEpochDay(epoch);
    const lunar = KhmerCalendar.fromGregorian(dy, dm, dd);
    if (lunar.isHolyDay) {
      dates.push(`${dy}-${String(dm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`);
    }
  }
  return dates;
}

export function evaluateCatalogYear(catalog: CalendarCatalog, year: number): CalendarEvent[] {
  return new CatalogEvaluator(catalog).evaluateYear(year);
}

export class EventRepository {
  private static readonly maxCachedYears = 12;
  private static yearCache = new Map<number, CalendarEvent[]>();
  private static readonly defaultEvaluator = new CatalogEvaluator(calendarCatalog);

  static hasBundledYear(year: number): boolean {
    return year >= KhmerCalendar.minYear && year <= KhmerCalendar.maxYear;
  }

  static clearCache(): void {
    this.yearCache.clear();
  }

  static getYearEvents(year: number): CalendarEvent[] {
    if (!Number.isInteger(year) || year < KhmerCalendar.minYear || year > KhmerCalendar.maxYear) {
      throw new RangeError('Supported years: 1800–2200.');
    }
    if (this.yearCache.has(year)) {
      const cached = this.yearCache.get(year)!;
      this.yearCache.delete(year);
      this.yearCache.set(year, cached);
      return cached;
    }

    const events = this.defaultEvaluator.evaluateYear(year);
    this.yearCache.set(year, events);
    if (this.yearCache.size > this.maxCachedYears) {
      this.yearCache.delete(this.yearCache.keys().next().value!);
    }
    return events;
  }

  static forMonth(year: number, month: number): CalendarEvent[] {
    const yearEvents = this.getYearEvents(year);
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
    const filtered = yearEvents.filter(e => e.date.startsWith(monthPrefix));

    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    filtered.push(...this.customForRange(`${monthPrefix}01`, `${monthPrefix}${lastDay}`));

    return filtered.sort(compareCalendarEvents);
  }

  static forDate(dateStr: string): CalendarEvent[] {
    const parts = dateStr.split('-').map(Number);
    const monthEvents = this.forMonth(parts[0], parts[1]);
    return monthEvents.filter(e => e.date === dateStr);
  }

  static forYearWithCustom(year: number): CalendarEvent[] {
    const yearEvents = [...this.getYearEvents(year)];
    yearEvents.push(...this.customForRange(`${year}-01-01`, `${year}-12-31`));
    return yearEvents.sort(compareCalendarEvents);
  }

  private static customForRange(from: string, through: string): CalendarEvent[] {
    // Resolve the device zone once per list, including every repeated occurrence.
    const zone = namedTimeZone(Storage.getSettings().todayTimeZone);
    return Storage.getCustomEvents(zone).flatMap(event => customEventOccurrences(event, from, through, zone))
      .map(c => ({
        id: c.id, seriesId: c.seriesId, repeat: c.repeat, date: c.date,
        titleKm: c.title, titleEn: c.title, kind: 'CUSTOM', basis: 'custom',
        time: c.time, notes: c.notes, instant: c.instant
      }));
  }
}
