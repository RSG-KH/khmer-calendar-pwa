// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import { createRule, type RuleInput, type RecurrenceRule as EngineRecurrenceRule } from 'khmer-calendar-engine';
import catalogData from './khmer-calendar-data-0.6.1.json';
import knowledgeData from './event-knowledge.json';
import type { CalendarEvent } from './EventRepository';
import { calendarEngine, KhmerCalendar, khmerNumber } from '../domain/KhmerCalendar';

export interface CatalogNames {
  en: string;
  km: string;
}

export interface KnowledgeEntry {
  id: string;
  category: string;
  summaryKm: string;
  summaryEn: string;
}

export interface PublicHolidayNote extends CatalogNames {
  question?: CatalogNames;
}

export interface CatalogSource {
  id: string;
  kind: 'government' | 'calendar' | 'historical' | 'other';
  title: string;
  publisher: string;
  url?: string;
  reference?: string;
  referenceKm?: string;
  publishedOn?: string;
  notes?: string;
}

export type ResolvedRuleInput = RuleInput & {
  offset: number;
  duration: number;
  fromYear: number;
  throughYear: number;
};

export interface CatalogEvent {
  id: string;
  kind: 'traditional' | 'historical' | 'observance';
  names: CatalogNames;
  sourceIds: string[];
  description?: CatalogNames;
  originalDate?: string;
  dates?: string[];
  rule?: ResolvedRuleInput;
  anniversaryBase?: number;
}

export interface CatalogHoliday {
  id: string;
  names: CatalogNames;
  dates: string[];
  status: 'draft' | 'active' | 'cancelled';
  sourceIds: string[];
  eventId?: string;
  noteId?: string;
}

export interface CatalogHolidayCalendar {
  year: number;
  coverage: 'complete' | 'partial';
  sourceIds: string[];
  holidays: CatalogHoliday[];
}

export interface CatalogOverride {
  eventId: string;
  year: number;
  dates: string[];
  sourceId: string;
  reason: string;
}

export interface CatalogNewYearArrival {
  year: number;
  localDate?: string;
  localTime?: string | null;
  minuteOfDay?: number | null;
  second?: number | null;
  precision?: string | null;
  grade: string;
  status: string;
  role: string;
  interpretedOffset?: string | null;
  interpretedZone?: string | null;
  zoneStated?: boolean;
  zoneBasis?: string;
  sourceIds?: string[];
  retrieved?: string;
  sourceConflictNote?: string;
  disputeReason?: string;
}

export interface CalendarCatalog {
  schemaVersion: 4;
  dataVersion: string;
  sources: CatalogSource[];
  events: CatalogEvent[];
  holidayNotes?: Record<string, string | PublicHolidayNote>;
  holidayCalendars: CatalogHolidayCalendar[];
  newYearArrivals?: CatalogNewYearArrival[];
  overrides: CatalogOverride[];
}

export interface ParsedArrivalClock {
  hour24: number;
  minute: number;
  second: number | null;
  minuteOfDay: number;
  precision: 'minute' | 'second';
}

export function parseArrivalClock(localTime: string): ParsedArrivalClock {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(localTime.trim());
  if (!match) {
    throw new Error(`Invalid arrival localTime: ${localTime}`);
  }
  const hour24 = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] !== undefined ? Number(match[3]) : null;
  return {
    hour24,
    minute,
    second,
    minuteOfDay: hour24 * 60 + minute,
    precision: second !== null ? 'second' : 'minute'
  };
}

function resolveCatalogRule(eventId: string, rawRule: Record<string, unknown>): ResolvedRuleInput {
  const type = rawRule.type;
  if (typeof type !== 'string') {
    throw new Error(`Missing rule.type on catalog event ${eventId}`);
  }
  const base = {
    ...rawRule,
    id: eventId,
    offset: typeof rawRule.offset === 'number' ? rawRule.offset : 0,
    duration: typeof rawRule.duration === 'number' ? rawRule.duration : 1,
    fromYear: typeof rawRule.fromYear === 'number' ? rawRule.fromYear : KhmerCalendar.minYear,
    throughYear: typeof rawRule.throughYear === 'number' ? rawRule.throughYear : KhmerCalendar.maxYear
  } as Record<string, unknown>;
  if (type === 'khmer_lunar' && typeof base.monthPolicy !== 'string') {
    base.monthPolicy = 'exact';
  }
  if (type === 'chinese_festival' && typeof base.monthPolicy !== 'string') {
    base.monthPolicy = 'cn-reference-utc8';
  }
  return base as unknown as ResolvedRuleInput;
}

function hasBilingualText(value: unknown): value is CatalogNames {
  return typeof value === 'object' && value !== null
    && 'km' in value && typeof value.km === 'string' && !!value.km.trim()
    && 'en' in value && typeof value.en === 'string' && !!value.en.trim();
}

function parseHolidayNotes(raw: unknown): CalendarCatalog['holidayNotes'] {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid catalog holidayNotes.');
  return Object.fromEntries(Object.entries(raw).map(([id, note]) => {
    if (typeof note === 'string') return [id, note];
    if (!hasBilingualText(note) || ('question' in note && !hasBilingualText(note.question))) {
      throw new Error(`Invalid bilingual holiday note ${id}.`);
    }
    return [id, note];
  }));
}

export function parseCatalog(raw: unknown): CalendarCatalog {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Catalog must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 4) {
    throw new Error(`Unsupported catalog schemaVersion ${String(obj.schemaVersion)}; expected 4.`);
  }
  if (!Array.isArray(obj.sources) || !Array.isArray(obj.events) || !Array.isArray(obj.holidayCalendars) || !Array.isArray(obj.overrides)) {
    throw new Error('Catalog missing required top-level arrays.');
  }

  const events: CatalogEvent[] = obj.events.map((rawEvent) => {
    const e = rawEvent as Record<string, unknown>;
    const id = String(e.id ?? '');
    if (!id) throw new Error('Catalog event missing id.');
    const rule = e.rule && typeof e.rule === 'object'
      ? resolveCatalogRule(id, e.rule as Record<string, unknown>)
      : undefined;
    return {
      ...(e as unknown as CatalogEvent),
      rule
    };
  });

  const eventMap = new Map<string, CatalogEvent>(events.map(e => [e.id, e]));
  const holidayNotes = parseHolidayNotes(obj.holidayNotes);

  const holidayCalendars: CatalogHolidayCalendar[] = obj.holidayCalendars.map((rawCal) => {
    const cal = rawCal as Record<string, unknown>;
    const year = Number(cal.year);
    const calSourceIds = Array.isArray(cal.sourceIds) ? cal.sourceIds.map(String) : [];
    const rawHolidays = Array.isArray(cal.holidays) ? cal.holidays : [];
    const holidays: CatalogHoliday[] = rawHolidays.map((rawHoliday) => {
      const h = rawHoliday as Record<string, unknown>;
      const id = String(h.id ?? '');
      const eventId = typeof h.eventId === 'string' && h.eventId ? h.eventId : undefined;
      const linkedEvent = eventId ? eventMap.get(eventId) : undefined;
      if (eventId && !linkedEvent) {
        throw new Error(`Holiday ${id} in ${year} references unknown eventId ${eventId}.`);
      }
      const names = (h.names as CatalogNames | undefined) ?? linkedEvent?.names;
      if (!names || typeof names.en !== 'string' || typeof names.km !== 'string') {
        throw new Error(`Holiday ${id} in ${year} is missing names.`);
      }
      const status = (h.status as CatalogHoliday['status'] | undefined) ?? 'active';
      const sourceIds = Array.isArray(h.sourceIds)
        ? h.sourceIds.map(String)
        : [...calSourceIds];
      const dates = Array.isArray(h.dates) ? h.dates.map(String) : [];
      if (h.noteId !== undefined && (typeof h.noteId !== 'string' || !holidayNotes || !Object.hasOwn(holidayNotes, h.noteId))) {
        throw new Error(`Holiday ${id} in ${year} references an unknown noteId.`);
      }
      return {
        id,
        names,
        dates,
        status,
        sourceIds,
        ...(eventId ? { eventId } : {}),
        ...(typeof h.noteId === 'string' ? { noteId: h.noteId } : {})
      };
    });
    return {
      year,
      coverage: cal.coverage === 'partial' ? 'partial' : 'complete',
      sourceIds: calSourceIds,
      holidays
    };
  });

  const newYearArrivals = Array.isArray(obj.newYearArrivals)
    ? (obj.newYearArrivals as CatalogNewYearArrival[]).map((arrival) => {
        if (arrival.status === 'evidenced' && arrival.role === 'traditional_arrival' && typeof arrival.localTime === 'string') {
          parseArrivalClock(arrival.localTime);
        }
        return arrival;
      })
    : undefined;

  return {
    schemaVersion: 4,
    dataVersion: String(obj.dataVersion ?? ''),
    sources: obj.sources as CatalogSource[],
    events,
    ...(holidayNotes ? { holidayNotes } : {}),
    holidayCalendars,
    ...(newYearArrivals ? { newYearArrivals } : {}),
    overrides: obj.overrides as CatalogOverride[]
  };
}

export function parseKnowledge(raw: unknown): Map<string, KnowledgeEntry> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Knowledge data must be a JSON object.');
  }
  const file = raw as { formatVersion?: unknown; entries?: unknown };
  if (file.formatVersion !== 2) {
    throw new Error(`Unsupported knowledge formatVersion ${String(file.formatVersion)}; expected 2.`);
  }
  if (!Array.isArray(file.entries)) {
    throw new Error('Knowledge data missing entries array.');
  }
  return new Map(
    file.entries.map((entry: Record<string, unknown>) => {
      const id = String(entry.id ?? '');
      return [id, {
        id,
        category: String(entry.category ?? ''),
        summaryKm: String(entry.summary_km ?? ''),
        summaryEn: String(entry.summary_en ?? ''),
      }];
    })
  );
}

export function parseHolidaySummaries(raw: unknown, catalog: Pick<CalendarCatalog, 'holidayCalendars'>): Map<string, CatalogNames> {
  const summaries = new Map<string, CatalogNames>();
  if (!raw || typeof raw !== 'object') throw new Error('Knowledge data must be a JSON object.');
  if (!('holidayEntries' in raw) || raw.holidayEntries === undefined) return summaries;
  if (!Array.isArray(raw.holidayEntries)) throw new Error('Knowledge holidayEntries must be an array.');
  for (const article of raw.holidayEntries) {
    const summary = { km: article?.summary_km, en: article?.summary_en };
    if (!Number.isInteger(article?.year) || !Array.isArray(article.holidayIds) || !article.holidayIds.length
        || !article.holidayIds.every((id: unknown) => typeof id === 'string' && id.trim().length > 0) || !hasBilingualText(summary)) {
      throw new Error('A holiday summary needs a calendar year, holiday IDs and Khmer and English text.');
    }
    const calendar = catalog.holidayCalendars.find(c => c.year === article.year);
    if (!calendar) continue;
    for (const holiday of calendar.holidays) {
      if (holiday.status !== 'active' || holiday.eventId || !article.holidayIds.includes(holiday.id)) continue;
      for (const date of holiday.dates) {
        if (!date.startsWith(`${calendar.year}-`)) continue;
        const key = `${date}/${holiday.id}`;
        if (summaries.has(key)) throw new Error(`Duplicate holiday summary for ${key}.`);
        summaries.set(key, summary);
      }
    }
  }
  return summaries;
}

export const calendarCatalog = parseCatalog(catalogData);

export const knowledgeById: Map<string, KnowledgeEntry> = parseKnowledge(knowledgeData);
const holidaySummaries = parseHolidaySummaries(knowledgeData, calendarCatalog);

export function knowledgeForOccurrence(event: Pick<CalendarEvent, 'kind' | 'id' | 'eventId'>): KnowledgeEntry | undefined {
  return event.kind === 'OBSERVANCE' || (event.kind === 'HOLIDAY' && event.eventId)
    ? knowledgeById.get(event.eventId || event.id)
    : undefined;
}

export function summaryForOccurrence(event: Pick<CalendarEvent, 'kind' | 'id' | 'eventId' | 'date'>): CatalogNames | undefined {
  if (event.kind === 'HOLIDAY' && !event.eventId) return holidaySummaries.get(`${event.date}/${event.id}`);
  const entry = knowledgeForOccurrence(event);
  return entry && { km: entry.summaryKm, en: entry.summaryEn };
}

export const newYearArrivalsByYear = new Map<number, CatalogNewYearArrival>(
  calendarCatalog.newYearArrivals?.map(a => [a.year, a]) ?? []
);

export function toKhmerNumerals(rawDigits: string): string {
  const kmDigits = ['\u17E0', '\u17E1', '\u17E2', '\u17E3', '\u17E4', '\u17E5', '\u17E6', '\u17E7', '\u17E8', '\u17E9'];
  return rawDigits.replace(/[0-9]/g, ch => kmDigits[Number(ch)]);
}

export function getKhmerPeriod(hour24: number, minute: number): string {
  if (hour24 < 3) return 'រំលងអធ្រាត្រ';
  if (hour24 < 12) return 'ព្រឹក';
  if (hour24 === 12 && minute === 0) return 'ថ្ងៃត្រង់';
  if (hour24 < 15) return 'រសៀល';
  if (hour24 < 20) return 'ល្ងាច';
  return 'យប់';
}

export function formatNewYearArrivalTime(
  hour24: number,
  minute: number,
  second: number | null = null,
  isOfficial: boolean,
  lang: 'km' | 'en'
): string {
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  if (lang === 'km') {
    const period = getKhmerPeriod(hour24, minute);
    const status = isOfficial ? '(ម៉ោងផ្លូវការ)' : '(ម៉ោងប៉ាន់ស្មាន)';
    const rawDigits = second !== null
      ? `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`
      : `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return `ម៉ោង ${toKhmerNumerals(rawDigits)} ${period} ${status}`;
  } else {
    const amPm = hour24 < 12 ? 'AM' : 'PM';
    const status = isOfficial ? '(Official time)' : '(Estimated time)';
    const rawTime = second !== null
      ? `${hour12}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} ${amPm}`
      : `${hour12}:${String(minute).padStart(2, '0')} ${amPm}`;
    return `${rawTime} ${status}`;
  }
}

export interface NewYearArrivalDisplay {
  localDate: string | null;
  hour24: number;
  minute: number;
  second: number | null;
  isOfficial: boolean;
  titleKm: string;
  titleEn: string;
  sourceIds: string[];
}

export function resolveNewYearArrival(
  year: number,
  arrivalsByYear: ReadonlyMap<number, CatalogNewYearArrival> = newYearArrivalsByYear
): NewYearArrivalDisplay {
  const record = arrivalsByYear.get(year);
  if (record?.status === 'evidenced' && record.role === 'traditional_arrival' && record.localDate && typeof record.localTime === 'string') {
    const parsed = parseArrivalClock(record.localTime);
    const second = record.second ?? parsed.second;
    return {
      localDate: record.localDate,
      hour24: parsed.hour24,
      minute: parsed.minute,
      second,
      isOfficial: true,
      titleKm: formatNewYearArrivalTime(parsed.hour24, parsed.minute, second, true, 'km'),
      titleEn: formatNewYearArrivalTime(parsed.hour24, parsed.minute, second, true, 'en'),
      sourceIds: record.sourceIds ?? []
    };
  }
  try {
    const { start, arrivalEstimate } = calendarEngine.newYear(year);
    const { hour, minute } = arrivalEstimate;
    return {
      localDate: start.iso,
      hour24: hour,
      minute,
      second: null,
      isOfficial: false,
      titleKm: formatNewYearArrivalTime(hour, minute, null, false, 'km'),
      titleEn: formatNewYearArrivalTime(hour, minute, null, false, 'en'),
      sourceIds: []
    };
  } catch {
    // Graceful fallback if engine calculation is unavailable
  }
  return {
    localDate: null,
    hour24: 0,
    minute: 0,
    second: null,
    isOfficial: false,
    titleKm: '',
    titleEn: '',
    sourceIds: []
  };
}

export const recurrenceEvents = calendarCatalog.events.filter(e => !!e.rule);
export const recurrenceRules = recurrenceEvents.map(e => e.rule!);

const compiledRules = new Map<string, EngineRecurrenceRule>(
  recurrenceEvents.map(e => [e.id, createRule(e.rule!)])
);

export function ordinalSuffix(n: number): string {
  const hundredRem = n % 100;
  const tenRem = n % 10;
  if (hundredRem >= 11 && hundredRem <= 13) return 'th';
  return tenRem === 1 ? 'st' : tenRem === 2 ? 'nd' : tenRem === 3 ? 'rd' : 'th';
}

export function occurrencePresentation(
  eventId: string,
  names: CatalogNames,
  anniversaryBase: number | undefined,
  year: number,
  date: string,
  arrivalsByYear: ReadonlyMap<number, CatalogNewYearArrival> = newYearArrivalsByYear
): CatalogNames & { arrivalSourceIds: string[] } {
  let { en, km } = names;
  if (anniversaryBase !== undefined) {
    const anniversary = year - anniversaryBase;
    en = en.replaceAll('{anniversary}', `${anniversary}${ordinalSuffix(anniversary)}`);
    km = km.replaceAll('{anniversary}', khmerNumber(anniversary));
  }
  if (eventId === 'khmer_new_year_1') {
    const arrival = resolveNewYearArrival(year, arrivalsByYear);
    if (date === arrival.localDate) {
      return {
        en: en ? `${en} ${arrival.titleEn}` : arrival.titleEn,
        km: km ? `${km} ${arrival.titleKm}` : arrival.titleKm,
        arrivalSourceIds: arrival.sourceIds
      };
    }
  }
  return { en, km, arrivalSourceIds: [] };
}

export type RuleDates = { rule: ResolvedRuleInput; event: CatalogEvent; dates: string[] };

export class RecurringEvents {
  static dates(year: number): RuleDates[] {
    if (!Number.isInteger(year) || year < KhmerCalendar.minYear || year > KhmerCalendar.maxYear) {
      throw new RangeError('Supported years: 1800–2200.');
    }
    const yearPrefix = `${year}-`;
    const results: RuleDates[] = [];
    const minAnchor = Math.max(KhmerCalendar.minYear, year - 2);
    const maxAnchor = Math.min(KhmerCalendar.maxYear, year + 2);
    for (const e of recurrenceEvents) {
      const ruleDef = e.rule!;
      const compiled = compiledRules.get(e.id)!;
      const inYearDates: string[] = [];
      const seen = new Set<string>();
      for (let anchor = minAnchor; anchor <= maxAnchor; anchor++) {
        if (anchor < ruleDef.fromYear || anchor > ruleDef.throughYear) continue;
        for (const occ of calendarEngine.evaluateRule(anchor, compiled)) {
          const iso = occ.date.iso;
          if (iso.startsWith(yearPrefix) && !seen.has(iso)) {
            seen.add(iso);
            inYearDates.push(iso);
          }
        }
      }
      if (inYearDates.length > 0) {
        inYearDates.sort();
        results.push({ rule: ruleDef, event: e, dates: inYearDates });
      }
    }
    return results;
  }

  static forYear(year: number) {
    return this.fromDates(year, this.dates(year));
  }

  static fromDates(year: number, list: RuleDates[]) {
    return list.flatMap(({ event, dates }) => dates.map(date => {
      const { en, km, arrivalSourceIds } = occurrencePresentation(event.id, event.names, event.anniversaryBase, year, date);
      return {
        id: event.id,
        eventId: event.id,
        date,
        km,
        en,
        kind: 'OBSERVANCE' as const,
        sourceIds: arrivalSourceIds.length ? [...new Set([...event.sourceIds, ...arrivalSourceIds])] : event.sourceIds
      };
    }));
  }
}
