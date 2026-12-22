// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import type { CustomEvent } from './Storage';
import { dateTimeInZone, isSupportedDate, zonedEventInstant } from '../domain/DateTime';
import { paddedDateRange, repeatDates } from '../domain/EventRepeat';

export type CustomOccurrence = CustomEvent & { seriesId?: string };

/** A timed event must have at least one occurrence in the calendar's display range. */
export function firstVisibleEventTime(event: CustomEvent, displayZone: string) {
  const { date, time, instant, repeat } = event;
  if (!instant || !time) return;
  const first = dateTimeInZone(new Date(instant), displayZone);
  if (isSupportedDate(first.date)) return first;
  // Only an early anchor can move into view. A zone change can shift a
  // date by up to two days, so check at most the next two occurrences.
  if (!repeat || date > '1800-01-02') return;
  const step = repeat.frequency === 'days' ? repeat.interval : repeat.frequency === 'weekly' ? 7 : undefined;
  const start = Date.parse(date);
  const dates = step ? [step, 2 * step].filter(d => d <= (Date.parse(repeat.until) - start) / 86_400_000)
    .map(d => new Date(start + d * 86_400_000).toISOString().slice(0, 10))
    : repeatDates(date, repeat, date, '1801-01-02').dates.slice(1, 2);
  for (const next of dates) {
    const at = zonedEventInstant(next, time, repeat.timeZone, true);
    if (!at) continue;
    const local = dateTimeInZone(new Date(at), displayZone);
    if (isSupportedDate(local.date)) return local;
  }
}

export function customEventOccurrences(event: CustomEvent, from: string, through: string, displayZone: string): CustomOccurrence[] {
  if (!event.repeat) return event.date >= from && event.date <= through ? [event] : [];
  const repeat = event.repeat;
  const range = event.time ? paddedDateRange(from, through) : [from, through];
  const dates = repeatDates(event.date, repeat, range[0], range[1]).dates;
  return dates.flatMap(date => {
    const instant = event.time
      ? date === event.date && event.instant ? event.instant : zonedEventInstant(date, event.time, repeat.timeZone, true)
      : undefined;
    const displayed = instant ? dateTimeInZone(new Date(instant), displayZone) : { date, time: event.time };
    if (displayed.date < from || displayed.date > through) return [];
    return [{ ...event, ...displayed, instant, id: `${event.id}@${date}`, seriesId: event.id }];
  });
}
