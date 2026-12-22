// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import { fixedOffsetMs } from '../domain/DateTime';
import { CalendarZone, check, DAY, stamp, type Transition } from './ICalendarTime';

function offset(value: string) {
  const match = /^([+-]\d\d)(\d\d)(\d\d)?$/.exec(value);
  check(match);
  const ms = fixedOffsetMs(match[1] + ':' + match[2] + (match[3] ? ':' + match[3] : ''));
  check(ms !== undefined);
  return ms;
}

// Both writers emit a fixed initial offset and then one explicit observance
// per transition. Only accept that bounded format, never arbitrary zone rules.
export class SavedZone {
  private readonly transitions: Transition[] = [];

  constructor(name: string, lines: string[]) {
    const fixed = name === 'UTC' ? 0 : fixedOffsetMs(name);
    check(lines.length > 1 && lines.length <= 1 + 5 * 2048 && (lines.length - 1) % 5 === 0);
    for (let i = 1; i < lines.length; i += 5) {
      const kind = lines[i];
      check((kind === 'BEGIN:DAYLIGHT' || kind === 'BEGIN:STANDARD') &&
        lines[i + 4] === 'END:' + kind.slice(6));
      const local = /^DTSTART:((?:1799|1[89]\d\d|2[01]\d\d|220[01])\d{4}T\d{6})$/.exec(lines[i + 1])?.[1];
      check(local && lines[i + 2].startsWith('TZOFFSETFROM:') && lines[i + 3].startsWith('TZOFFSETTO:'));
      const wall = Date.parse(local.replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/, '$1-$2-$3T$4:$5:$6Z'));
      check(Number.isFinite(wall) && stamp(wall) === local);
      const from = offset(lines[i + 2].slice(13));
      const to = offset(lines[i + 3].slice(11));
      const at = wall - from;
      const previous = this.transitions.at(-1);
      if (!previous) check(from === to && (fixed === undefined || from === fixed));
      else {
        check(fixed === undefined && previous.to === from && from !== to && Math.abs(to - from) <= DAY);
        check(at > previous.at);
        // The initial offset sample can fall inside the hour repeated by
        // the first rollback. Only actual changes need disjoint local spans.
        if (previous.from !== previous.to) {
          check(at + Math.min(from, to) > previous.at + Math.max(previous.from, previous.to));
        }
      }
      this.transitions.push({ at, from, to });
    }
  }

  // Resolve by UTC or by local clock. The latter uses the earlier offset in
  // overlaps and shifts a missing time forward by the size of the gap.
  private index(ms: number, local = false) {
    let low = 0, high = this.transitions.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const { at, from, to } = this.transitions[middle];
      if (at + (local ? Math.max(from, to) : 0) <= ms) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  offset(ms: number) {
    const index = this.index(ms);
    check(index >= 0);
    return this.transitions[index].to;
  }

  instant(wall: number, shiftGap: boolean) {
    const index = this.index(wall, true);
    check(index >= 0);
    const offset = this.transitions[index].to;
    const ms = wall - offset;
    check(shiftGap || this.offset(ms) === offset);
    return ms;
  }

  *changes(first: number, last: number) {
    for (let i = Math.max(1, this.index(first) + 1); i < this.transitions.length; i++) {
      if (this.transitions[i].at > last) break;
      yield this.transitions[i];
    }
  }

  differsFrom(current: CalendarZone, start: number, end: number) {
    if (this.offset(start) !== current.offset(start)) return true;
    if (end <= start) return false;
    const original = this.changes(start, end);
    for (const change of current.changes(start, end)) {
      const saved = original.next().value;
      if (!saved || saved.at !== change.at || saved.to !== change.to) return true;
    }
    return !original.next().done;
  }
}

export class CalendarBackup {
  private definitions = new Map<string, string[] | CalendarZone | null>();
  own = false;
  hasZoneConflict = false;

  add(lines: string[]) {
    if (!lines[0]?.startsWith('TZID:')) return;
    const name = lines[0].slice(5);
    this.definitions.set(name, this.definitions.has(name) ? null : lines);
  }

  // Only instantiate definitions referenced by a recognized app event.
  source(current: CalendarZone) {
    const definition = this.definitions.get(current.name);
    if (definition instanceof CalendarZone) return definition;
    this.definitions.set(current.name, null);
    check(definition);
    const zone = current.withRules(new SavedZone(current.name, definition));
    this.definitions.set(current.name, zone);
    return zone;
  }
}
