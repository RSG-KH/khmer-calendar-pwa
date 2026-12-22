// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import { dateTimeInZone, eventInstant, namedTimeZone, todayInZone, zonedEventInstant } from '../domain/DateTime';
import { repeatDates } from '../domain/EventRepeat';
import { ArchiveLimitError, MAX_ARCHIVE_BYTES, readArchive, writeArchive } from './CalendarArchive';
import {
  calendarId, CalendarLimitError, MAX_CALENDAR_BYTES, MAX_CALENDAR_EVENTS, MAX_TRANSFER_EVENTS,
  readCalendars, writeCalendar
} from './ICalendar';
import { customEventOccurrences } from './CustomEventOccurrences';
import type { CalendarEvent } from './EventRepository';
import { Storage, type AppSettings, type CustomEvent } from './Storage';

export { ArchiveCompressionError } from './CalendarArchive';
export class TransferLimitError extends Error {}
export class TransferStorageError extends Error {}
export class DuplicateEventIdError extends TransferStorageError {}

export interface ImportPreview {
  events: CustomEvent[];
  duplicates: number;
  skipped: number;
  warnings: number;
  hasZoneConflict?: boolean;
}

export const MAX_EVENTS_PER_YEAR = 12_000;
const dayMs = 86_400_000;

function contentKey(event: CustomEvent, zone: string): string {
  const rule = event.repeat;
  const start = event.instant || (event.time && eventInstant(event.date, event.time, rule?.timeZone || zone));
  return JSON.stringify([event.title, event.notes || '', start ? Date.parse(start) : [event.date, event.time || ''],
    // A shifted gap occurrence can share an instant with a different wall-clock series.
    rule && [event.date, event.time || '', rule.frequency, rule.until, event.time ? rule.timeZone : '', rule.frequency === 'days' && rule.interval,
      !!rule.includeThirty, !!rule.includeFebruary]]);
}

// Events renders a year at a time. Count civil dates in bulk for long daily
// series, resolving only occurrences that could cross a displayed year boundary.
function countEvents(event: CustomEvent, zone: string, add: (year: number, count: number) => void) {
  const rule = event.repeat;
  if (!rule) {
    const date = event.instant ? dateTimeInZone(new Date(event.instant), zone).date : event.date;
    add(Number(date.slice(0, 4)), 1);
    return;
  }
  const addDate = (date: string) => {
    if (event.time && /-(?:01-0[12]|12-3[01])$/.test(date)) {
      const instant = date === event.date && event.instant ? event.instant :
        zonedEventInstant(date, event.time, rule.timeZone, true);
      if (instant) date = dateTimeInZone(new Date(instant), zone).date;
    }
    add(Number(date.slice(0, 4)), 1);
  };
  if (rule.frequency === 'monthly' || rule.frequency === 'yearly') {
    for (const date of repeatDates(event.date, rule).dates) addDate(date);
    return;
  }
  const step = rule.frequency === 'weekly' ? 7 : rule.interval!;
  const start = Date.parse(event.date);
  const end = Date.parse(rule.until);
  let previous = 0;
  for (let year = Number(event.date.slice(0, 4)); year <= Number(rule.until.slice(0, 4)); year++) {
    const last = Math.min(end, Date.UTC(year, 11, 31));
    const total = Math.floor((last - start) / dayMs / step) + 1;
    let count = total - previous;
    if (event.time) {
      // Only the first and last two days of the year can shift into another year.
      const boundary = (index: number) => addDate(new Date(start + index * step * dayMs).toISOString().slice(0, 10));
      for (let i = previous; i < Math.min(total, previous + 2); i++) { boundary(i); count--; }
      for (let i = total - 1; i >= Math.max(previous + 2, total - 2); i--) { boundary(i); count--; }
    }
    if (count) add(year, count);
    previous = total;
  }
}

// A manual edit can create a busier year than the importer accepts. Check
// the same displayed years when exporting, without restricting the download.
function exceedsYearLimit(incoming: CustomEvent[], zone: string, existing: CustomEvent[] = []) {
  if (existing.length + incoming.length <= MAX_EVENTS_PER_YEAR &&
      !incoming.some(event => event.repeat) && !existing.some(event => event.repeat)) return false;
  const years = new Map<number, number>();
  const add = (year: number, count: number) => {
    const total = (years.get(year) ?? 0) + count;
    years.set(year, total);
    return total;
  };
  for (const event of existing) countEvents(event, zone, add);
  for (const event of incoming) {
    let exceeded = false;
    countEvents(event, zone, (year, count) => {
      if (add(year, count) > MAX_EVENTS_PER_YEAR) exceeded = true;
    });
    if (exceeded) return true;
  }
  return false;
}

function selectEvents(incoming: CustomEvent[], settings: AppSettings, commit: boolean) {
  const zone = namedTimeZone(settings.todayTimeZone);
  try {
    return Storage.importCustomEvents(commit, (existing, ids) => {
      // Older local ids travel as stable UUIDs so Android preserves them through edits.
      for (const id of [...ids]) ids.add(calendarId(id));
      const contents = new Set(existing.map(event => contentKey(event, zone)));
      const additions = incoming.filter(event => {
        const id = calendarId(event.id);
        if (ids.has(id)) return false;
        ids.add(id);
        const key = contentKey(event, zone);
        if (contents.has(key)) return false;
        contents.add(key);
        return true;
      });
      if (!additions.length) return [];
      if (existing.length + additions.length > MAX_TRANSFER_EVENTS || exceedsYearLimit(additions, zone, existing)) {
        throw new TransferLimitError();
      }
      return additions;
    });
  } catch (error) {
    if (error instanceof TransferLimitError) throw error;
    throw new TransferStorageError();
  }
}

function checkLimit(error: unknown): never {
  if (error instanceof CalendarLimitError || error instanceof ArchiveLimitError) throw new TransferLimitError();
  throw error;
}

export async function previewImport(file: File, settings: AppSettings): Promise<ImportPreview> {
  if (file.size > MAX_ARCHIVE_BYTES) throw new TransferLimitError();
  const header = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const zip = header[0] === 0x50 && header[1] === 0x4b;
  if (!zip && file.size > MAX_CALENDAR_BYTES) throw new TransferLimitError();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const zone = namedTimeZone(settings.todayTimeZone);
  let parsed;
  try {
    const parts = zip ? await readArchive(bytes) : [bytes];
    parsed = readCalendars(parts, zone);
  } catch (error) { checkLimit(error); }
  const events = selectEvents(parsed.events, settings, false);
  return { ...parsed, events, duplicates: parsed.events.length - events.length };
}

export function commitImport(preview: ImportPreview, settings: AppSettings): number {
  // A second tab may have changed the calendar since the preview was opened.
  return selectEvents(preview.events, settings, true).length;
}

function savedEvents(): CustomEvent[] {
  try { return Storage.eventsForExport(); }
  catch { throw new TransferStorageError(); }
}

function calendarFile(bytes: Uint8Array, name: string, zip = false) {
  return new File([new Uint8Array(bytes)], name + (zip ? '.zip' : '.ics'),
    { type: zip ? 'application/zip' : 'text/calendar' });
}

export function exportEvents(settings: AppSettings): { file: File; exceedsYearLimit: boolean } | null {
  const events = savedEvents();
  if (!events.length) return null;
  if (events.length > MAX_TRANSFER_EVENTS) throw new TransferLimitError();
  // Restore deduplicates by UID across all parts. Check serialized IDs before
  // splitting the file because a legacy ID and its UUID can coexist in storage.
  const ids = new Set(events.map(event => calendarId(event.id)));
  if (ids.size !== events.length) throw new DuplicateEventIdError();
  const zone = namedTimeZone(settings.todayTimeZone);
  const parts: Uint8Array[] = [];
  let size = 0;
  function encode(batch: CustomEvent[]) {
    try {
      const bytes = writeCalendar(batch, zone);
      size += bytes.length;
      if (size > MAX_ARCHIVE_BYTES) throw new TransferLimitError();
      parts.push(bytes);
    } catch (error) {
      if (!(error instanceof CalendarLimitError) || batch.length < 2) checkLimit(error);
      const middle = Math.floor(batch.length / 2);
      encode(batch.slice(0, middle));
      encode(batch.slice(middle));
    }
  }
  for (let i = 0; i < events.length; i += MAX_CALENDAR_EVENTS) encode(events.slice(i, i + MAX_CALENDAR_EVENTS));
  const filename = 'personal-events-' + todayInZone(settings.todayTimeZone);
  try {
    const file = parts.length === 1 ? calendarFile(parts[0], filename) : calendarFile(writeArchive(parts), filename, true);
    return { file, exceedsYearLimit: exceedsYearLimit(events, zone) };
  } catch (error) { return checkLimit(error); }
}

export function shareEventFile(event: CalendarEvent, series: boolean, settings: AppSettings): File {
  if (event.kind !== 'CUSTOM') throw new TypeError('Only personal events can be shared');
  let source: CustomEvent | undefined;
  try { source = Storage.eventForSharing(event.seriesId || event.id); }
  catch { throw new TransferStorageError(); }
  const zone = namedTimeZone(settings.todayTimeZone);
  if (!source || source.title !== event.titleEn || (source.notes || '') !== (event.notes || '') ||
      source.repeat?.frequency !== event.repeat?.frequency || source.repeat?.until !== event.repeat?.until) {
    throw new TransferStorageError();
  }
  let item = source;
  if (event.seriesId) {
    const current = customEventOccurrences(source, event.date, event.date, zone).find(row => row.id === event.id);
    if (!current || current.instant !== event.instant) throw new TransferStorageError();
    if (!series) item = { id: current.id, title: current.title, notes: current.notes,
      instant: current.instant, date: current.date, time: current.time, sourceTimeZone: source.repeat?.timeZone };
  } else if (source.instant !== event.instant || (!source.instant && (source.date !== event.date || source.time !== event.time))) {
    throw new TransferStorageError();
  }
  try { return calendarFile(writeCalendar([item], zone), 'event'); }
  catch (error) { return checkLimit(error); }
}
