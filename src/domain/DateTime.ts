export type TodayTimeZone = 'local' | 'cambodia';
export const DEFAULT_EVENT_TIME = '09:00';

export function localOffsetLabel(now = new Date()): string {
  return offsetLabel(-now.getTimezoneOffset());
}

function offsetLabel(offset: number): string {
  const hours = Math.floor(Math.abs(offset) / 60);
  const minutes = Math.abs(offset) % 60;
  return `UTC${offset >= 0 ? '+' : '-'}${hours}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`;
}

export function namedTimeZone(zone: string): string {
  return zone === 'cambodia' ? 'Asia/Phnom_Penh'
    : zone === 'local' ? Intl.DateTimeFormat().resolvedOptions().timeZone : zone;
}

// Android can prefix a fixed offset with GMT, UTC or UT. Keep the original
// zone ID for backups, including historical offsets with seconds.
export function fixedOffsetMs(name: string) {
  const match = /^(?:GMT|UTC|UT)?([+-])(\d\d):([0-5]\d)(?::([0-5]\d))?$/.exec(name);
  if (!match) return undefined;
  const seconds = Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0);
  if (seconds > 18 * 3600) throw new RangeError('Invalid time zone offset');
  return seconds * (match[1] === '-' ? -1000 : 1000);
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const maxCachedFormatters = 32;
function localParts(now: Date, zone: string) {
  const name = namedTimeZone(zone);
  const offset = fixedOffsetMs(name);
  if (offset !== undefined) {
    const iso = new Date(now.getTime() + offset).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16), seconds: iso.slice(17, 19) };
  }
  let formatter = formatters.get(name);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: name,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
  }
  // Keep frequently used zones warm without retaining every zone ever visited.
  formatters.delete(name);
  formatters.set(name, formatter);
  if (formatters.size > maxCachedFormatters) formatters.delete(formatters.keys().next().value!);
  const parts = formatter.formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)!.value;
  return { date: `${value('year')}-${value('month')}-${value('day')}`, time: `${value('hour')}:${value('minute')}`, seconds: value('second') };
}

export function dateTimeInZone(now: Date, zone: string): { date: string; time: string } {
  const { date, time } = localParts(now, zone);
  return { date, time };
}

export function timeZoneOffsetLabel(zone: string, at = new Date()): string {
  const { date, time } = dateTimeInZone(at, zone);
  const utcMinute = Math.floor(at.getTime() / 60_000) * 60_000;
  return offsetLabel((Date.parse(`${date}T${time}:00Z`) - utcMinute) / 60_000);
}

export function todayInZone(zone: TodayTimeZone, now = new Date()): string {
  return dateTimeInZone(now, zone).date;
}

export function isSupportedDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '1800-01-01' || date > '2200-12-31') return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

// A one-off needs its source zone if its UTC start crosses the supported
// year boundary or cannot be expressed as a whole minute.
export function canWriteUtc(instant: number) {
  return instant % 60_000 === 0 && isSupportedDate(new Date(instant).toISOString().slice(0, 10));
}

export function eventInstant(date: string, time: string, zone: string): string | undefined {
  if (!isSupportedDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return undefined;
  if (zone !== 'local' && zone !== 'cambodia') return zonedEventInstant(date, time, zone);
  const chosen = new Date(`${date}T${time}:00${zone === 'cambodia' ? '+07:00' : ''}`);
  if (Number.isNaN(chosen.getTime())) return undefined;
  const roundTrip = dateTimeInZone(chosen, zone);
  // Reject local times skipped when daylight saving time starts.
  if (roundTrip.date !== date || roundTrip.time !== time) return undefined;
  return chosen.toISOString();
}

/** Resolve wall time in a saved IANA zone. Folds use the earlier instant; future
 * recurrence gaps move forward by the clock change, without moving the anchor. */
export function zonedEventInstant(date: string, time: string, zone: string, shiftGap = false): string | undefined {
  if (!isSupportedDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return undefined;
  const target = Date.parse(`${date}T${time}:00Z`);
  const civilMillis = (instant: number) => {
    // Both sides of a clock gap matter. The old offset can include seconds
    // even when the new offset is a whole number of hours.
    const parts = localParts(new Date(instant), zone);
    return Date.parse(`${parts.date}T${parts.time}:${parts.seconds}Z`);
  };
  const offsets = new Set([-2, 0, 2].map(days => {
    const sample = target + days * 86_400_000;
    return civilMillis(sample) - sample;
  }));
  const candidates = [...offsets].map(offset => target - offset).sort((a, b) => a - b);
  const exact = candidates.find(candidate => civilMillis(candidate) === target);
  const resolved = exact ?? (shiftGap ? candidates.find(candidate => civilMillis(candidate) > target) : undefined);
  return resolved === undefined ? undefined : new Date(resolved).toISOString();
}
