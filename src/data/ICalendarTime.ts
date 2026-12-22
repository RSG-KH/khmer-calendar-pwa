// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import { fixedOffsetMs, isSupportedDate, zonedEventInstant } from '../domain/DateTime';
import type { SavedZone } from './ICalendarBackup';

export class CalendarLimitError extends Error {}

export function check(ok: unknown): asserts ok {
  if (!ok) throw new RangeError('Invalid or unsupported calendar item');
}

export const DAY = 86_400_000;
export const civil = (date: string, time = '00:00') => Date.parse(date + 'T' + time + ':00Z');
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const compactDate = (date: string) => date.replaceAll('-', '');
export const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '');
export const utcStamp = (ms: number) => stamp(ms) + 'Z';

export function parseDate(value: string, boundary = false) {
  check(/^\d{8}$/.test(value));
  const date = value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6);
  // A local endpoint inside the app's date range may fall outside it in UTC.
  check(isSupportedDate(date) || (boundary && (date === '1799-12-31' || date === '2201-01-01')));
  return date;
}

export function parseTimestamp(value: string, boundary = false) {
  check(/^\d{8}T(?:[01]\d|2[0-3])[0-5]\d[0-5]\dZ?$/i.test(value));
  const date = parseDate(value.slice(0, 8), boundary && /Z$/i.test(value));
  const time = value.slice(9, 11) + ':' + value.slice(11, 13);
  return { date, time, seconds: Number(value.slice(13, 15)), utc: /Z$/i.test(value) };
}

export type Transition = { at: number; from: number; to: number };

// Intl provides local offsets but no transition list on older browsers. Probe in
// short steps, bisect a changed offset to the second, and share each year's
// work across COUNT, DST-gap additions and VTIMEZONE generation for this file.
export class CalendarZone {
  private years = new Map<number, Transition[]>();
  private formatter?: Intl.DateTimeFormat;
  private fixed?: number;

  constructor(readonly name: string, private budget: { years: number; dates: number; additions: number },
    readonly saved?: SavedZone) {
    this.fixed = fixedOffsetMs(name);
    if (this.fixed === undefined && !saved) {
      check(/^[a-z][a-z0-9_+./-]{0,99}$/i.test(name));
      this.formatter = new Intl.DateTimeFormat('en', { timeZone: name, timeZoneName: 'longOffset', year: 'numeric' });
    }
  }

  withRules(saved: SavedZone) {
    return new CalendarZone(this.name, this.budget, saved);
  }

  // Distinct transition years alone don't bound CPU work. Many records can
  // ask for the same centuries of monthly dates or extra wall-time lookups.
  checkDates(dates: number, additions = 0) {
    this.budget.dates -= dates;
    this.budget.additions -= additions;
    if (this.budget.dates < 0 || this.budget.additions < 0) throw new CalendarLimitError('Too many recurrence dates');
  }

  offset(ms: number): number {
    if (this.fixed !== undefined) return this.fixed;
    if (this.saved) return this.saved.offset(ms);
    const value = this.formatter!.formatToParts(ms).find(p => p.type === 'timeZoneName')!.value;
    if (value === 'GMT') return 0;
    const match = /^GMT([+-])(\d\d):(\d\d)(?::(\d\d))?$/.exec(value);
    check(match);
    return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)) * 1000;
  }

  instant(date: string, time: string, shiftGap = false): number {
    if (this.saved) return this.saved.instant(civil(date, time), shiftGap);
    const result = zonedEventInstant(date, time, this.name, shiftGap);
    check(result);
    return Date.parse(result);
  }

  laterFold(date: string, time: string, seconds: number): number {
    const ms = civil(date, time) - seconds * 1000;
    check(Number.isInteger(seconds) && this.offset(ms) === seconds * 1000 && ms > this.instant(date, time));
    return ms;
  }

  private transitions(year: number) {
    const known = this.years.get(year);
    if (known) return known;
    if (--this.budget.years < 0) throw new CalendarLimitError('Too many calendar time zone transitions');
    const result: Transition[] = [];
    let left = Date.UTC(year, 0, 1) - 1000;
    let from = this.offset(left);
    const stop = Date.UTC(year + 1, 0, 1) - 1000;
    while (left < stop) {
      const right = Math.min(stop, left + 3 * DAY);
      const to = this.offset(right);
      if (from !== to) {
        let at = right;
        while (at - left > 1000) {
          const mid = left + Math.floor((at - left) / 2000) * 1000;
          if (this.offset(mid) === from) left = mid;
          else at = mid;
        }
        result.push({ at, from, to });
      }
      left = right;
      from = to;
    }
    this.years.set(year, result);
    return result;
  }

  *changes(first: number, last: number) {
    if (this.name === 'UTC' || this.fixed !== undefined) return;
    if (this.saved) {
      for (const change of this.saved.changes(first, last)) {
        this.checkDates(1);
        yield change;
      }
      return;
    }
    const firstYear = new Date(first).getUTCFullYear();
    const lastYear = new Date(last).getUTCFullYear();
    this.checkDates(lastYear - firstYear + 1);
    for (let year = firstYear; year <= lastYear; year++) {
      for (const change of this.transitions(year)) {
        if (change.at > first && change.at <= last) yield change;
      }
    }
  }

  // Every RRULE skips non-existent wall times. The PWA moves them forward,
  // so only a matching RDATE can preserve the original set of appointments.
  *gapDates(start: string, until: string, time: string) {
    const clock = civil(start, time) - civil(start);
    for (const { at, from, to } of this.changes(civil(start) - DAY, civil(until) + 2 * DAY)) {
      if (to <= from) continue;
      const wall = Math.ceil((at + from - clock) / DAY) * DAY + clock;
      if (wall < at + to) {
        const date = isoDay(wall);
        if (date >= start && date <= until) yield date;
      }
    }
  }
}

export function calendarZones() {
  const zones = new Map<string, CalendarZone>();
  const budget = { years: 2000, dates: 1_000_000, additions: 120_000 };
  return (name: string) => {
    let zone = zones.get(name);
    if (!zone) {
      zone = new CalendarZone(name, budget);
      zones.set(name, zone);
    }
    return zone;
  };
}

export function localEnd(value: string, zone: CalendarZone, time?: string) {
  if (value.length === 8) return parseDate(value);
  check(time);
  const end = parseTimestamp(value, true);
  const limit = civil(end.date, end.time) + 1000 * end.seconds;
  const day = end.utc ? isoDay(limit + zone.offset(limit)) : end.date;
  const candidate = end.utc ? zone.instant(day, time, true) : civil(day, time);
  return candidate <= limit ? day : isoDay(civil(day) - DAY);
}
