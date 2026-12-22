// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import { repeatDates, validRepeat, type EventRepeat } from '../domain/EventRepeat';
import { isSupportedDate } from '../domain/DateTime';
import { CalendarZone, DAY, check, civil, compactDate, isoDay, localEnd, parseDate, utcStamp } from './ICalendarTime';
import type { CustomEvent } from './Storage';

export interface CalendarField {
  name: string;
  params: Map<string, string>;
  value: string;
}

export function one(fields: CalendarField[], name: string) {
  const values = fields.filter(f => f.name === name);
  check(values.length <= 1);
  return values[0] as CalendarField | undefined;
}

const lastDate = '2200-12-31';
const maxInterval = 2_147_483_647;
const ruleKeys = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST', 'BYDAY', 'BYMONTH', 'BYMONTHDAY']);
const weekdays = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function positive(value: string) {
  check(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0);
  return Number(value);
}

function* gaps(event: CustomEvent, rule: EventRepeat, zone: CalendarZone, until: string) {
  if (!event.time) return;
  for (const date of zone.gapDates(event.date, until, event.time)) {
    if (repeatDates(event.date, rule, date, date).dates.length) yield date;
  }
}

// Derive COUNT's inclusive last date without expanding a 400-year daily
// series. A skipped clock gap can move the endpoint past another gap.
function countedEnd(event: CustomEvent, rule: EventRepeat, zone: CalendarZone, count: number, additions: Set<string>) {
  const start = event.date;
  const step = rule.frequency === 'days' ? rule.interval : rule.frequency === 'weekly' ? 7 : undefined;
  const remaining = (civil(lastDate) - civil(start)) / DAY;
  check(step ? count - 1 <= remaining / step : count <= 4812);
  // Bound expansion for short series. Even for a 31st or leap day, two
  // months or eight years respectively cover the next valid calendar date.
  const candidateDays = (rule.frequency === 'monthly' ? 62 : 8 * 366) * count;
  const through = isoDay(civil(start) + Math.min(remaining, candidateDays) * DAY);
  if (!step) zone.checkDates(Math.min(rule.frequency === 'monthly' ? 4812 : 401, Math.ceil(candidateDays /
    (rule.frequency === 'monthly' ? 28 : 365)) + 1));
  const candidates = step ? [] : repeatDates(start, rule, start, through).dates;
  let index = count - 1;
  for (;;) {
    const end = step ? isoDay(civil(start) + index * step * DAY) : candidates[index];
    check(end && end <= lastDate);
    let missed = 0;
    for (const date of gaps(event, rule, zone, end)) {
      check(additions.has(utcStamp(occurrence(event, zone, date))));
      missed++;
    }
    if (count - 1 + missed === index) return end;
    index = count - 1 + missed;
  }
}

function occurrence(event: CustomEvent, zone: CalendarZone, date: string) {
  return date === event.date && event.instant ? Date.parse(event.instant) : zone.instant(date, event.time!, true);
}

// Android's X-KHMER-* extensions describe the editor choices. Require exactly
// the matching RFC dates too, so no unrelated exceptions silently disappear.
function exceptions(event: CustomEvent, rule: EventRepeat, zone: CalendarZone, actualDates?: Set<string>) {
  const additions = new Set<string>();
  const add = (value: string) => {
    check(!actualDates || actualDates.has(value));
    additions.add(value);
  };
  let exclusion: string | undefined;
  if (event.time) {
    const first = zone.instant(event.date, event.time, true);
    const actual = occurrence(event, zone, event.date);
    if (first !== actual) {
      check(actual === zone.laterFold(event.date, event.time, zone.offset(actual) / 1000));
      exclusion = utcStamp(first);
      add(utcStamp(actual));
    }
  }
  if (rule.includeThirty || rule.includeFebruary) {
    check(rule.frequency === 'monthly' || rule.frequency === 'yearly');
    // Validate as we go. A forged centuries-long monthly rule with no
    // matching RDATEs should fail in the first year that needs one.
    const lastYear = Number(rule.until.slice(0, 4));
    for (let year = Number(event.date.slice(0, 4)); year <= lastYear; year++) {
      zone.checkDates(rule.frequency === 'monthly' ? 12 : 1);
      for (const date of repeatDates(event.date, rule, year + '-01-01', year + '-12-31').dates) {
        if (date.slice(8) !== event.date.slice(8)) {
          add(event.time ? utcStamp(occurrence(event, zone, date)) : compactDate(date));
        }
      }
    }
  }
  for (const date of gaps(event, rule, zone, rule.until)) {
    add(utcStamp(occurrence(event, zone, date)));
  }
  return { additions, exclusion };
}

export function readRule(fields: CalendarField[], event: CustomEvent, zone: CalendarZone): EventRepeat | undefined {
  const rrule = one(fields, 'RRULE');
  const exclusion = one(fields, 'EXDATE');
  const additions = fields.filter(f => f.name === 'RDATE');
  if (!rrule) {
    check(!exclusion && !additions.length);
    return;
  }
  const actual = new Set<string>();
  for (const prop of additions) {
    check(event.time ? !prop.params.size : prop.params.size === 1 && prop.params.get('VALUE') === 'DATE');
    for (const value of prop.value.split(',')) {
      check(event.time ? /^\d{8}T\d{6}Z$/.test(value) : /^\d{8}$/.test(value));
      actual.add(value);
    }
  }
  zone.checkDates(0, actual.size);
  check(rrule.value.length <= 512 && !rrule.params.size);
  const parts = new Map<string, string>();
  for (const part of rrule.value.toUpperCase().split(';')) {
    const [key, value, ...other] = part.split('=');
    check(ruleKeys.has(key) && !parts.has(key) && value && !other.length);
    parts.set(key, value);
  }
  const freq = parts.get('FREQ');
  const interval = positive(parts.get('INTERVAL') ?? '1');
  check(interval <= maxInterval && parts.has('COUNT') !== parts.has('UNTIL'));
  const anchor = new Date(civil(event.date));
  if (parts.has('WKST')) check(weekdays.includes(parts.get('WKST')!));
  if (parts.has('BYDAY')) check(freq === 'WEEKLY' && parts.get('BYDAY') === weekdays[anchor.getUTCDay()]);
  if (parts.has('BYMONTH')) check(freq === 'YEARLY' && positive(parts.get('BYMONTH')!) === anchor.getUTCMonth() + 1);
  if (parts.has('BYMONTHDAY')) {
    check((freq === 'MONTHLY' || (freq === 'YEARLY' && parts.has('BYMONTH'))) &&
      positive(parts.get('BYMONTHDAY')!) === anchor.getUTCDate());
  }
  check(freq === 'DAILY' || freq === 'WEEKLY' || ((freq === 'MONTHLY' || freq === 'YEARLY') && interval === 1));
  const long = one(fields, 'X-KHMER-INTERVAL');
  if (long) check(freq === 'DAILY' && interval === maxInterval && positive(long.value) > maxInterval);
  const frequency = freq === 'MONTHLY' ? 'monthly' : freq === 'YEARLY' ? 'yearly'
    : freq === 'WEEKLY' && interval === 1 ? 'weekly' : 'days';
  const rule: EventRepeat = { frequency, until: lastDate, timeZone: zone.name };
  if (rule.frequency === 'days') {
    rule.interval = freq === 'WEEKLY' ? interval * 7 : long ? positive(long.value) : interval;
  }
  const civilEnd = one(fields, 'X-KHMER-UNTIL');
  if (civilEnd) {
    rule.until = parseDate(civilEnd.value);
    check(event.time && utcStamp(occurrence(event, zone, rule.until)) === parts.get('UNTIL'));
  } else {
    rule.until = parts.has('COUNT') ? countedEnd(event, rule, zone, positive(parts.get('COUNT')!), actual)
      : localEnd(parts.get('UNTIL')!, zone, event.time);
    // Both apps encode the inclusive local end at the scheduled hour.
    // A conflicting definition must never silently remove the last date.
    if (zone.saved) check(utcStamp(occurrence(event, zone, rule.until)) === parts.get('UNTIL'));
  }
  for (const [field, key] of [['X-KHMER-INCLUDE-THIRTY', 'includeThirty'], ['X-KHMER-INCLUDE-FEBRUARY', 'includeFebruary']] as const) {
    const flag = one(fields, field);
    if (flag) {
      check(flag.value === 'TRUE');
      rule[key] = true;
    }
  }
  check(validRepeat(event.date, rule));
  const expected = exceptions(event, rule, zone, actual);
  check(!exclusion?.params.size && exclusion?.value === expected.exclusion);
  check(actual.size === expected.additions.size);
  return rule;
}

export function writeRule(event: CustomEvent, zone: CalendarZone, line: (s: string) => void) {
  const rule = event.repeat!;
  check(validRepeat(event.date, rule));
  const freq = rule.frequency === 'days' ? 'DAILY;INTERVAL=' + Math.min(rule.interval!, maxInterval)
    : rule.frequency.toUpperCase();
  if (rule.frequency === 'days' && rule.interval! > maxInterval) line('X-KHMER-INTERVAL:' + rule.interval);
  const end = event.time ? occurrence(event, zone, rule.until) : undefined;
  line('RRULE:FREQ=' + freq + ';UNTIL=' + (end === undefined ? compactDate(rule.until) : utcStamp(end)));
  if (end !== undefined && (isoDay(end + zone.offset(end)) !== rule.until || !isSupportedDate(isoDay(end)))) {
    line('X-KHMER-UNTIL:' + compactDate(rule.until));
  }
  if (rule.includeThirty) line('X-KHMER-INCLUDE-THIRTY:TRUE');
  if (rule.includeFebruary) line('X-KHMER-INCLUDE-FEBRUARY:TRUE');
  const { additions, exclusion } = exceptions(event, rule, zone);
  if (exclusion) {
    line('X-KHMER-OFFSET-SECONDS:' + zone.offset(Date.parse(event.instant!)) / 1000);
    line('EXDATE:' + exclusion);
  }
  const dates = [...additions];
  for (let i = 0; i < dates.length; i += 50) {
    line((event.time ? 'RDATE:' : 'RDATE;VALUE=DATE:') + dates.slice(i, i + 50).join(','));
  }
}
