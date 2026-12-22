// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import { md5 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { DEFAULT_EVENT_TIME, canWriteUtc, dateTimeInZone, isSupportedDate, namedTimeZone, zonedEventInstant } from '../domain/DateTime';
import { repeatDates, validRepeat } from '../domain/EventRepeat';
import type { CustomEvent } from './Storage';
import { type CalendarField, one, readRule, writeRule } from './ICalendarRecurrence';
import { CalendarBackup } from './ICalendarBackup';
import {
  CalendarLimitError, CalendarZone, calendarZones, check, civil, compactDate, DAY, isoDay, parseDate,
  parseTimestamp, stamp, utcStamp
} from './ICalendarTime';

export { CalendarLimitError };
export const MAX_CALENDAR_BYTES = 5 * 1024 * 1024;
export const MAX_CALENDAR_EVENTS = 2000;
export const MAX_TRANSFER_EVENTS = 24_000;
export interface CalendarImport { events: CustomEvent[]; skipped: number; warnings: number; hasZoneConflict?: boolean }

const uidSuffix = '@com.rsgkh.calendar';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const lost = new Set(['LOCATION', 'ATTACH', 'ORGANIZER', 'ATTENDEE', 'URL', 'GEO']);
const encoder = new TextEncoder();
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
type ZoneLookup = ReturnType<typeof calendarZones>;

function formatUuid(hex: string) {
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

// Match Android's UUID.nameUUIDFromBytes for foreign UIDs. Java hashes the
// UTF-8 bytes directly with no namespace prefix. This is only an event ID.
function foreignId(uid: string) {
  const bytes = md5(encoder.encode('uid:' + uid));
  bytes[6] = (bytes[6] & 0x0f) | 0x30; // UUID version 3
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  return formatUuid(bytesToHex(bytes));
}

// Preserve the PWA's existing aliases for local IDs and events without a UID.
function pwaId(key: string) {
  const words = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  for (const byte of encoder.encode(key)) {
    for (let i = 0; i < words.length; i++) words[i] = Math.imul(words[i] ^ byte, 0x01000193 + i * 6);
  }
  return formatUuid(words.map(word => (word >>> 0).toString(16).padStart(8, '0')).join(''));
}

// Android preserves UUIDs in this namespace. Legacy PWA IDs need a stable
// alias so an edited event still has the same UID after a round trip.
export function calendarId(id: string) {
  return uuid.test(id) ? id : pwaId('custom:' + id);
}

function unescape(value: string) {
  return value.replace(/\\([nN\\;,])/g, (_, c) => c === 'n' || c === 'N' ? '\n' : c);
}

function text(field: CalendarField) {
  const p = field.params;
  check((p.get('VALUE') ?? 'TEXT').toUpperCase() === 'TEXT' &&
    (p.get('CHARSET') ?? 'UTF-8').toUpperCase() === 'UTF-8' && !p.has('ENCODING'));
  return unescape(field.value).trim();
}

// Split only outside quoted parameters (e.g. ALTREP="cid:a;b", TZID="+05:30").
function property(line: string): CalendarField {
  check(!/[\x00-\x08\x0a-\x1f\x7f]/.test(line));
  let name = '', quoted = false, start = 0;
  const params = new Map<string, string>();
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    if (quoted || (line[i] !== ';' && line[i] !== ':')) continue;
    const part = line.slice(start, i);
    if (!start) {
      check(/^[\w-]+$/.test(part));
      name = part.toUpperCase();
    } else {
      const split = part.indexOf('=');
      const key = part.slice(0, split).toUpperCase();
      check(split > 0 && !params.has(key) && params.size < 32);
      const value = part.slice(split + 1);
      params.set(key, value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value);
    }
    if (line[i] === ':') return { name, params, value: line.slice(i + 1) };
    start = i + 1;
  }
  throw new RangeError('Malformed calendar field');
}

function timestamp(field: CalendarField, defaultZone: CalendarZone, zones: ZoneLookup, allowGap = false, backup?: CalendarBackup) {
  check((field.params.get('VALUE') ?? 'DATE-TIME').toUpperCase() === 'DATE-TIME');
  const { date, time, seconds, utc } = parseTimestamp(field.value);
  const name = field.params.get('TZID');
  check(!utc || name === undefined);
  const current = utc ? zones('UTC') : name === undefined ? defaultZone : zones(name.replace(/^\//, ''));
  const zone = backup && name !== undefined ? backup.source(current) : current;
  const ms = zone.instant(date, time, allowGap) + seconds * 1000;
  return { date, time, zone, ms, seconds, utc };
}

function checkEnd(fields: CalendarField[], start: number, untimed: boolean, display: CalendarZone, zones: ZoneLookup) {
  const end = one(fields, 'DTEND');
  const duration = one(fields, 'DURATION');
  if (end) {
    check(!duration);
    if (untimed) {
      check(end.params.get('VALUE')?.toUpperCase() === 'DATE' && !end.params.has('TZID') &&
        end.value === compactDate(isoDay(start + DAY)));
    } else check(timestamp(end, display, zones).ms > start);
  }
  if (duration) {
    const value = duration.value;
    if (untimed) check(/^\+?P0*1D$/i.test(value));
    else check(/^\+?P(?:\d+W|(?:\d+D)?(?:T(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+S)?)?)$/i.test(value) && /[1-9]/.test(value));
  }
}

function visibleSeries(event: CustomEvent, zone: CalendarZone, display: CalendarZone) {
  const rule = event.repeat!;
  if (event.date > '1800-01-02') return false;
  // Only an early anchor can move into view. Check the first later date(s)
  // without expanding the whole series just to validate the year boundary.
  const step = rule.frequency === 'days' ? rule.interval : rule.frequency === 'weekly' ? 7 : undefined;
  const dates = step ? [step, 2 * step].filter(d => d <= (civil(rule.until) - civil(event.date)) / DAY)
    .map(d => isoDay(civil(event.date) + d * DAY))
    : repeatDates(event.date, rule, event.date, '1808-12-31').dates.slice(1, 2);
  return dates.some(d => isSupportedDate(dateTimeInZone(new Date(zone.instant(d, event.time!, true)), display.name).date));
}

function parseEvent(fields: CalendarField[], display: CalendarZone, zones: ZoneLookup, alarm: boolean, backup: CalendarBackup) {
  const summary = one(fields, 'SUMMARY');
  const start = one(fields, 'DTSTART');
  check(summary && start && !one(fields, 'EXRULE'));
  const title = text(summary);
  const description = one(fields, 'DESCRIPTION');
  const notes = description && text(description);
  check(title && title.length <= 120 && (!notes || notes.length <= 2000));
  const uidField = one(fields, 'UID');
  const uid = uidField && text(uidField);
  const candidate = uid?.endsWith(uidSuffix) ? uid.slice(0, -uidSuffix.length) : undefined;
  const appId = candidate && uuid.test(candidate) ? candidate : undefined;
  const own = !!appId && backup.own;
  const rule = one(fields, 'RRULE');
  const series = !!rule;
  check(uid === undefined ? !series : uid.length > 0 && uid.length <= 1024);
  const event: CustomEvent = { id: '', title, date: '', ...(notes ? { notes } : {}) };
  const untimed = start.params.get('VALUE')?.toUpperCase() === 'DATE';
  const originalZone = one(fields, 'X-KHMER-TZID');
  const fold = one(fields, 'X-KHMER-OFFSET-SECONDS');
  const hintedDate = !untimed && appId && !alarm && !one(fields, 'DTEND') && !one(fields, 'DURATION')
    ? one(fields, 'X-KHMER-ALL-DAY')?.value : undefined;
  // The receiving zone may have skipped this date. Validate a floating
  // compatibility start in UTC and keep only its original calendar date.
  const floatingDay = hintedDate && !series && !start.params.has('TZID') &&
    start.value.toUpperCase() === hintedDate + 'T090000';
  let zone = display;
  if (untimed || floatingDay) {
    check(!start.params.has('TZID') && !originalZone && !fold);
    event.date = floatingDay ? timestamp(start, zones('UTC'), zones).date : parseDate(start.value);
    // Older files may specify a zone. Plain dates have no local clock.
    zone = zones(one(fields, 'X-KHMER-DATE-ZONE')?.value ?? 'UTC');
    checkEnd(fields, civil(event.date), true, display, zones);
  } else {
    // A zone update can put an existing series' first wall time in a gap.
    // Only our own series can shift forward, and readRule verifies that
    // RDATE contains the exact replacement instant.
    const allowGap = !!appId && start.params.has('TZID') && !!rule && /(?:^|;)UNTIL=/i.test(rule.value) &&
      fields.some(f => f.name === 'RDATE') && !originalZone && !fold && !fields.some(f =>
        f.name === 'X-KHMER-ALL-DAY' || f.name === 'X-KHMER-DATE-ZONE' || f.name === 'X-KHMER-PWA-ROUNDED-ANCHOR');
    const anchor = timestamp(start, display, zones, allowGap, own ? backup : undefined);
    check(anchor.seconds === 0);
    zone = anchor.zone;
    let ms = anchor.ms;
    if (originalZone) {
      check(anchor.utc && !series);
      try {
        const source = zones(originalZone.value);
        const local = dateTimeInZone(new Date(ms), source.name);
        if (own && isSupportedDate(local.date) && source.offset(ms) % 60_000 === 0) zone = source;
        check(source.laterFold(local.date, local.time, source.offset(ms) / 1000) === ms);
      } catch (error) {
        // A later-fold appointment is already unambiguous in UTC. New
        // rules can remove the original overlap without changing that instant.
        if (!own || !(error instanceof RangeError)) throw error;
        backup.hasZoneConflict = true;
      }
    }
    if (fold) {
      check(series && /^-?\d+$/.test(fold.value));
      ms = zone.laterFold(anchor.date, anchor.time, Number(fold.value));
    }
    checkEnd(fields, ms, false, display, zones);
    event.date = anchor.date;
    event.time = anchor.time;
    event.instant = new Date(ms).toISOString();
  }
  const repeat = readRule(fields, event, zone);
  if (repeat) event.repeat = repeat;
  // Zoned starts and series must pass the timed recurrence checks first.
  if (event.time === '09:00' && hintedDate === compactDate(event.date)) {
    delete event.time;
    delete event.instant;
  }
  const rounded = one(fields, 'X-KHMER-PWA-ROUNDED-ANCHOR');
  if (rounded) check(rounded.value === 'TRUE' && repeat && event.instant && Date.parse(event.instant) % 60_000 !== 0);
  if (event.instant) {
    const ms = Date.parse(event.instant);
    if (zone.saved) {
      // Validate the series in its original rules first. Then keep the
      // complete civil schedule under the recipient's rules. A one-off
      // retains its exact instant, including the original side of a fold.
      const current = zones(zone.name);
      const end = repeat ? zone.instant(repeat.until, event.time!, true) : ms;
      if (zone.saved.differsFrom(current, ms, end) || (fold && current.instant(event.date, event.time!, true) === ms)) {
        backup.hasZoneConflict = true;
      }
      if (repeat && ms + current.offset(ms) !== civil(event.date, event.time)) {
        const adjusted = current.instant(event.date, event.time!, true);
        if (adjusted !== ms) {
          event.instant = new Date(adjusted).toISOString();
          backup.hasZoneConflict = true;
        }
      }
      // An old offset with seconds may no longer correspond to a local
      // whole minute. Keep the saved fixed offset for the next export.
      zone = !repeat && !canWriteUtc(ms) && zone.offset(ms) !== current.offset(ms)
        ? zones(offsetId(zone.offset(ms))) : current;
    }
    if (rounded && Date.parse(event.instant) === ms) {
      event.instant = new Date(Math.ceil(ms / 60_000) * 60_000).toISOString();
    }
    const local = dateTimeInZone(new Date(event.instant), display.name);
    check(isSupportedDate(local.date) || (repeat && visibleSeries(event, zone, display)));
    if (!repeat) {
      Object.assign(event, local);
      // App backups preserve the editor's zone as well as the instant. Older
      // one-offs written in UTC without a source zone stay that way.
      if (!canWriteUtc(ms) || (own && (start.params.has('TZID') || (originalZone && zone.name !== 'UTC')))) {
        event.sourceTimeZone = zone.name;
      }
    }
  }
  event.id = uid ? appId ?? foreignId(uid) : pwaId(JSON.stringify([title, notes, event.instant ?? event.date]));
  return event;
}

function unfold(bytes: Uint8Array) {
  // A nonconforming producer can even fold partway through a Khmer character.
  const data = new Uint8Array(bytes.length);
  let length = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 10 && (bytes[i + 1] === 32 || bytes[i + 1] === 9)) {
      if (data[length - 1] === 13) length--;
      i++;
    } else data[length++] = bytes[i];
  }
  return utf8.decode(data.subarray(0, length)).replace(/^\uFEFF/, '');
}

interface Candidate { event: CustomEvent; uid?: string; warning: boolean }

function readPart(bytes: Uint8Array, zones: ZoneLookup, display: CalendarZone, excluded: Set<string>, remaining: number) {
  if (bytes.length > MAX_CALENDAR_BYTES) throw new CalendarLimitError('Calendar file too large');
  const stack: string[] = [];
  const candidates: Candidate[] = [];
  const partUids = new Set<string>();
  const backup = new CalendarBackup();
  let definition: string[] | undefined;
  let hasProduct = false;
  let finished = false, cancelled = false, count = 0;
  let fields: CalendarField[] = [];
  let invalid = false, alarm = false, size = 0, lines = 0;
  for (const [line] of unfold(bytes).matchAll(/[^\r\n]+/g)) {
    if (definition) {
      if (stack.length === 2 && /^END:VTIMEZONE$/i.test(line)) {
        backup.add(definition);
        definition = undefined;
      } else if (definition.length <= 1 + 5 * 2048) definition.push(line);
    }
    const begin = /^BEGIN:/i.test(line);
    if (begin || /^END:/i.test(line)) {
      check(line.length <= 80);
      const component = line.slice(line.indexOf(':') + 1).toUpperCase();
      check(/^[\w-]+$/.test(component));
      if (begin) {
        check(!finished && stack.length < 8 && (component === 'VCALENDAR') === (stack.length === 0));
        if (component === 'VTIMEZONE' && stack.length === 1 && backup.own) {
          check(!count);
          definition = [];
        } else if (component === 'VEVENT') {
          check(stack.length === 1);
          if (++count > MAX_CALENDAR_EVENTS || count > remaining) throw new CalendarLimitError('Too many calendar entries');
          fields = [];
          invalid = alarm = false;
          size = lines = 0;
        } else if (stack[1] === 'VEVENT') {
          if (component === 'VALARM' && stack.length === 2) alarm = true;
          else invalid = true;
        }
        stack.push(component);
      } else {
        check(component === stack.pop());
        if (component === 'VCALENDAR') finished = true;
        if (component === 'VEVENT') {
          const uids = fields.filter(f => f.name === 'UID').map(f => unescape(f.value).trim()).filter(uid => uid.length <= 1024);
          for (const uid of uids) partUids.add(uid);
          if (fields.some(f => f.name === 'RECURRENCE-ID' || (f.name === 'STATUS' && /^CANCELLED$/i.test(f.value.trim())))) {
            for (const uid of uids) excluded.add(uid);
          } else if (!invalid) {
            try {
              const event = parseEvent(fields, display, zones, alarm, backup);
              const warning = alarm || fields.some(f => lost.has(f.name) ||
                (event.time && (f.name === 'DTEND' || f.name === 'DURATION')));
              candidates.push({ event, uid: uids[0], warning });
            } catch (error) {
              // An unsupported item must neither hide valid neighbors nor
              // suppress a file-wide limit or an unexpected implementation error.
              if (!(error instanceof RangeError)) throw error;
              if (backup.own && uids.some(uid => uid.endsWith(uidSuffix) && uuid.test(uid.slice(0, -uidSuffix.length))) &&
                  fields.some(f => f.name === 'DTSTART' && f.params.has('TZID'))) backup.hasZoneConflict = true;
            }
          }
        }
      }
    } else if (stack[1] === 'VEVENT') {
      size += line.length;
      if (++lines > 512 || size > 128 * 1024 || line.length > 8192) invalid = true;
      // Inspect detached overrides even when the component is too big to save.
      if (stack.length !== 2 || (invalid && !/^(?:UID|RECURRENCE-ID|STATUS)[;:]/i.test(line))) continue;
      try { fields.push(property(line)); } catch { invalid = true; }
    } else if (stack.length === 1) {
      if (!/^(?:VERSION|CALSCALE|METHOD|PRODID)(?=[;:\s]|$)/i.test(line)) continue;
      const field = property(line);
      if (field.name === 'PRODID') {
        check(!hasProduct);
        hasProduct = true;
        backup.own = /^-\/\/RSG-KH\/\/Khmer Calendar(?: PWA)?\/\/EN$/.test(field.value);
        if (backup.own) check(!count);
      }
      if (field.name === 'VERSION') check(field.value === '2.0');
      if (field.name === 'CALSCALE') check(field.value.toUpperCase() === 'GREGORIAN');
      if (field.name === 'METHOD' && field.value.trim().toUpperCase() === 'CANCEL') cancelled = true;
    } else check(stack.length);
  }
  check(finished && !stack.length);
  if (cancelled) for (const uid of partUids) excluded.add(uid);
  return { candidates: cancelled ? [] : candidates, count, hasZoneConflict: !cancelled && backup.hasZoneConflict };
}

export function readCalendars(parts: readonly Uint8Array[], defaultZone: string): CalendarImport {
  const zones = calendarZones();
  const display = zones(defaultZone);
  const candidates: Candidate[] = [];
  const excluded = new Set<string>();
  let count = 0, hasZoneConflict = false;
  for (const part of parts) {
    const parsed = readPart(part, zones, display, excluded, MAX_TRANSFER_EVENTS - count);
    count += parsed.count;
    if (parsed.hasZoneConflict) hasZoneConflict = true;
    candidates.push(...parsed.candidates);
  }
  // A detached override or cancellation can be in a different archive part.
  const accepted = candidates.filter(c => !c.uid || !excluded.has(c.uid));
  return { events: accepted.map(c => c.event), skipped: count - accepted.length, warnings: accepted.filter(c => c.warning).length,
    ...(hasZoneConflict ? { hasZoneConflict: true } : {}) };
}

export function readCalendar(bytes: Uint8Array, defaultZone: string): CalendarImport {
  return readCalendars([bytes], defaultZone);
}

function escape(value: string) {
  return value.replace(/[\x00-\x08\x0e-\x1f\x7f]/g, '\ufffd')
    .replace(/[\\;,]/g, '\\$&').replace(/\r\n|[\n\r\v\f]/g, '\\n');
}

function zoneOffset(ms: number) {
  const seconds = Math.abs(ms) / 1000;
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  return (ms < 0 ? '-' : '+') + two(seconds / 3600) + two(seconds / 60 % 60) + (seconds % 60 ? two(seconds % 60) : '');
}

function offsetId(ms: number) {
  return zoneOffset(ms).replace(/([+-]\d\d)(\d\d)(\d\d)?/, (_, hours, minutes, seconds) =>
    hours + ':' + minutes + (seconds ? ':' + seconds : ''));
}

function writeZone(zone: CalendarZone, first: number, last: number, line: (s: string) => void) {
  function observance(at: number, from: number, to: number) {
    const kind = to > from ? 'DAYLIGHT' : 'STANDARD';
    line('BEGIN:' + kind);
    line('DTSTART:' + stamp(at + from));
    line('TZOFFSETFROM:' + zoneOffset(from));
    line('TZOFFSETTO:' + zoneOffset(to));
    line('END:' + kind);
  }
  line('BEGIN:VTIMEZONE');
  line('TZID:' + zone.name);
  const from = zone.offset(first);
  observance(first, from, from);
  for (const change of zone.changes(first, last)) observance(change.at, change.from, change.to);
  line('END:VTIMEZONE');
}

export function writeCalendar(events: readonly CustomEvent[], defaultZone: string): Uint8Array<ArrayBuffer> {
  if (events.length > MAX_CALENDAR_EVENTS) throw new CalendarLimitError('Too many calendar entries');
  const lines: string[] = [];
  let size = 0;
  function line(value: string) {
    check(!/[\n\r]/.test(value));
    const data = encoder.encode(value);
    for (let i = 0; i < data.length;) {
      let end = Math.min(data.length, i + (i ? 74 : 75));
      while (end < data.length && (data[end] & 0xc0) === 0x80) end--;
      size += (i ? 1 : 0) + end - i + 2;
      if (size > MAX_CALENDAR_BYTES) throw new CalendarLimitError('Calendar file too large');
      lines.push((i ? ' ' : '') + utf8.decode(data.subarray(i, end)) + '\r\n');
      i = end;
    }
  }

  const zones = calendarZones();
  const ranges = new Map<CalendarZone, { first: number; last: number }>();
  const entries = events.map(event => {
    check(event.id && event.title.trim() && event.title.length <= 120 && (event.notes?.length ?? 0) <= 2000 && isSupportedDate(event.date));
    check(!event.repeat || validRepeat(event.date, event.repeat));
    // Older Android readers skip VALUE=DATE. Give only the file a start
    // time. A floating one-off means 09:00 on the recipient's calendar.
    if (!event.time) {
      check(!event.instant);
      if (!event.repeat) {
        // Some zones skipped an entire date. Preserve it even if no local start exists.
        const localStart = zonedEventInstant(event.date, DEFAULT_EVENT_TIME, defaultZone);
        return { event, zone: zones('UTC'),
          start: ':' + compactDate(event.date) + 'T' + DEFAULT_EVENT_TIME.replace(':', '') + '00' + (localStart ? '' : 'Z') };
      }
      // Use UTC for compatibility starts, UNTIL and RDATE. An all-day
      // schedule must not disclose the sender's display or saved zone.
      event = { ...event, time: DEFAULT_EVENT_TIME, repeat: { ...event.repeat, timeZone: 'UTC' } };
    }
    let zone = zones(namedTimeZone(event.repeat?.timeZone ?? event.sourceTimeZone ?? defaultZone));
    const time = event.time!;
    let instant = event.instant ? Date.parse(event.instant) : zone.instant(event.date, time);
    check(Number.isFinite(instant) && instant % 1000 === 0);
    // One-off events are instants. Their saved display date may have been
    // recorded in a different zone. Series must retain the original wall time.
    if (!event.repeat && canWriteUtc(instant)) {
      const wall = instant + zone.offset(instant);
      if (!event.sourceTimeZone || wall % 60_000 || !isSupportedDate(isoDay(wall))) {
        return { event, zone, start: ':' + utcStamp(instant) };
      }
      // A local DTSTART denotes the earlier side of a repeated hour. Use
      // Android's UTC form for the later occurrence to keep it unambiguous.
      if (zone.instant(isoDay(wall), new Date(wall).toISOString().slice(11, 16)) !== instant) {
        return { event, zone, start: ':' + utcStamp(instant), laterFold: true };
      }
    }
    // Historical IANA offsets can include seconds. Older PWA editors
    // resolved these to the next UTC minute. Keep the saved anchor for a
    // PWA reimport while emitting its exact local wall time to other readers.
    let rounded = false;
    if (event.repeat && instant % 60_000 === 0 && zone.offset(instant) % 60_000 !== 0) {
      const exact = zone.instant(event.date, time);
      check(Math.ceil(exact / 60_000) * 60_000 === instant);
      instant = exact;
      event = { ...event, instant: new Date(exact).toISOString() };
      rounded = true;
    }
    if (!event.repeat && (instant + zone.offset(instant)) % 60_000 !== 0) {
      // Sharing a shifted occurrence can leave seconds in the local clock.
      // Encode the same instant at its exact pre-transition offset, which
      // gives a valid whole-minute DTSTART even for historical gaps.
      for (const { at, from, to } of zone.changes(instant - DAY, instant)) {
        if (instant < at + to - from && (instant + from) % 60_000 === 0) {
          zone = zones(offsetId(from));
          break;
        }
      }
    }
    const actualWall = instant + zone.offset(instant);
    const wall = event.repeat ? civil(event.date, time) : actualWall;
    if (event.repeat) check(wall === actualWall || zone.instant(event.date, time, true) === instant);
    else check(wall % 60_000 === 0 && isSupportedDate(isoDay(wall)));
    const local = stamp(wall);
    if (zone.name === 'UTC' && !event.sourceTimeZone) return { event, zone, start: ':' + local + 'Z' };
    const first = instant - 2 * DAY;
    const last = civil(event.repeat?.until ?? isoDay(wall)) + 2 * DAY;
    const prior = ranges.get(zone);
    ranges.set(zone, { first: Math.min(first, prior?.first ?? first), last: Math.max(last, prior?.last ?? last) });
    const name = zone.name.includes(':') ? '"' + zone.name + '"' : zone.name;
    return { event, zone, start: ';TZID=' + name + ':' + local, rounded };
  });

  line('BEGIN:VCALENDAR');
  line('VERSION:2.0');
  line('PRODID:-//RSG-KH//Khmer Calendar PWA//EN');
  line('CALSCALE:GREGORIAN');
  for (const [zone, { first, last }] of ranges) writeZone(zone, first, last, line);
  const now = utcStamp(Date.now());
  for (const [index, { event, zone, start, rounded, laterFold }] of entries.entries()) {
    line('BEGIN:VEVENT');
    line('UID:' + calendarId(event.id) + uidSuffix);
    line('DTSTAMP:' + now);
    line('DTSTART' + start);
    if (laterFold) line('X-KHMER-TZID:' + zone.name);
    if (!events[index].time) line('X-KHMER-ALL-DAY:' + compactDate(event.date));
    line('SUMMARY:' + escape(event.title));
    if (event.notes) line('DESCRIPTION:' + escape(event.notes));
    if (event.repeat) {
      if (rounded) line('X-KHMER-PWA-ROUNDED-ANCHOR:TRUE');
      writeRule(event, zone, line);
    }
    line('END:VEVENT');
  }
  line('END:VCALENDAR');
  return encoder.encode(lines.join(''));
}
