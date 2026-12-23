// Copyright (c) 2026 RSG-KH | Apache-2.0 License

import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { readCalendar, readCalendars, writeCalendar, calendarId, CalendarLimitError, MAX_CALENDAR_BYTES, MAX_CALENDAR_EVENTS, MAX_TRANSFER_EVENTS } =
  await server.ssrLoadModule('/src/data/ICalendar.ts');
const zone = 'Asia/Phnom_Penh';
const encode = value => new TextEncoder().encode(value);
const decode = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const calendar = items => 'BEGIN:VCALENDAR\nVERSION:2.0\n' + items + 'END:VCALENDAR\n';
const timed = (fields = '', start = 'DTSTART:20260131T091500', uid = 'one@example.org') =>
  'BEGIN:VEVENT\nUID:' + uid + '\nSUMMARY:Meeting\n' + start + '\n' + fields + '\nEND:VEVENT\n';
const read = items => readCalendar(encode(calendar(items)), zone);
const uuid = '46d91f0b-1a9f-471b-a1f5-1f54f1d485de';
const base = { id: uuid, title: 'Meeting ប្រជុំ', date: '2026-01-31', time: '09:15', instant: '2026-01-31T02:15:00.000Z' };
const roundTrip = (item, display = zone) => {
  const result = readCalendar(writeCalendar([item], zone), display);
  assert.equal(result.skipped, 0);
  assert.equal(result.warnings, 0);
  assert.equal(result.events.length, 1);
  return result.events[0];
};

test('UTF-8 lines fold at 75 bytes, escape text, and keep Khmer notes in one event', () => {
  const item = { ...base, title: 'ក'.repeat(22) + '📆'.repeat(20),
    notes: 'ក, milk; coffee: 1\\2\nRoom A\nEND:VEVENT\nBEGIN:VEVENT\nSUMMARY:Fake' + 'ក'.repeat(1850) };
  const bytes = writeCalendar([item], zone);
  const output = decode(bytes);
  assert.match(output, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\nPRODID:/);
  assert.match(output, /END:VCALENDAR\r\n$/);
  assert.match(output, /\r\n /);
  assert.equal(output.split('\r\n').filter(line => line === 'BEGIN:VEVENT').length, 1);
  assert.ok(output.replaceAll('\r\n ', '').includes('ក\\, milk\\; coffee: 1\\\\2\\nRoom A'));
  for (const line of output.trimEnd().split('\r\n')) assert.ok(encode(line).length <= 75);
  assert.deepEqual(roundTrip(item), item);
  assert.equal(roundTrip({ ...base, notes: 'a\fb\u0001c\r\nd' }).notes, 'a\nb\ufffdc\nd');
});

test('unfold before decoding UTF-8 and parse quoted parameters, lowercase names and escaped delimiters', () => {
  const value = '\uFEFFbegin:vcalendar\r\nversion:2.0\r\nbegin:vevent\r\nuid:external\r\n' +
    'summary;LANGUAGE=km;ALTREP="cid:a;b":ជួប\\, គ្នា\r\n\tនៅផ្ទះ\r\n' +
    'description:one\\Ntwo\\; 3\\\\n4:5\r\ndtstart;tzid="Asia/Phnom_Penh":20260101T070000\r\nend:vevent\r\nend:vcalendar\r\n';
  const data = encode(value);
  const split = data.indexOf(encode('ជ')[0], 5) + 1;
  const bytes = Uint8Array.from([...data.slice(0, split), 13, 10, 32, ...data.slice(split)]);
  const event = readCalendar(bytes, zone).events[0];
  assert.equal(event.title, 'ជួប, គ្នានៅផ្ទះ');
  assert.equal(event.notes, 'one\ntwo; 3\\n4:5');
  assert.equal(event.instant, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(bytes.slice(split, split + 3), Uint8Array.of(13, 10, 32));
});

test('a gap at the start of an app series requires the exact shifted occurrence and keeps the original clock', () => {
  const item = { ...base, date: '2026-03-29', time: '02:30', instant: '2026-03-29T01:30:00.000Z',
    repeat: { frequency: 'weekly', until: '2026-04-12', timeZone: 'Europe/Brussels' } };
  const uid = uuid + '@com.rsgkh.calendar';
  const first = 'DTSTART;TZID=Europe/Brussels:20260329T023000';
  const rule = 'RRULE:FREQ=WEEKLY;UNTIL=20260412T003000Z';
  const shifted = 'RDATE:20260329T013000Z';
  const output = decode(writeCalendar([item], zone));
  for (const line of [first, rule, shifted]) assert.ok(output.includes(line));
  assert.deepEqual(roundTrip(item), item);
  assert.throws(() => writeCalendar([{ ...item, instant: '2026-03-29T02:30:00.000Z' }], zone));
  const valid = timed(rule + '\n' + shifted, first, uid);
  for (const invalid of [timed(rule, first, uid), timed('', first, uid),
    valid.replace(uuid, 'foreign'), valid.replace('@com.rsgkh.calendar', '@example.org'),
    valid.replace(shifted, 'RDATE:20260329T023000Z'), valid.replace(rule, rule + '\nX-KHMER-ALL-DAY:20260329'),
    valid.replace(first, 'DTSTART;TZID=Europe/Brussels:20260230T023000')]) {
    assert.equal(read(invalid).skipped, 1, invalid);
  }
});

test('timed events retain their instant after a display-zone change, including the later DST fold', () => {
  const result = read(timed('', 'DTSTART:20260131T234500Z') +
    timed('', 'DTSTART;TZID=Europe/Paris:20260131T234500', 'paris') +
    timed('', 'DTSTART;VALUE=DATE-TIME:20260131T234500', 'local'));
  assert.deepEqual(result.events.map(event => [event.date, event.time, event.instant]), [
    ['2026-02-01', '06:45', '2026-01-31T23:45:00.000Z'],
    ['2026-02-01', '05:45', '2026-01-31T22:45:00.000Z'],
    ['2026-01-31', '23:45', '2026-01-31T16:45:00.000Z']
  ]);
  assert.equal(roundTrip(base, 'America/New_York').date, '2026-01-30');
  const fold = read(timed('X-KHMER-TZID:Europe/Brussels', 'DTSTART:20261025T013000Z')).events[0];
  assert.equal(roundTrip(fold, 'Europe/Brussels').instant, '2026-10-25T01:30:00.000Z');
  assert.equal(read(timed('X-KHMER-TZID:Europe/Brussels', 'DTSTART:20261025T003000Z')).skipped, 1);
});

test('one-offs keep an explicit editor zone in an app backup, even on either side of a fold', () => {
  for (const [sourceTimeZone, instant, line] of [
    ['Asia/Phnom_Penh', '2026-11-01T01:00:00.000Z', 'DTSTART;TZID=Asia/Phnom_Penh:20261101T080000'],
    ['UTC', '2026-11-01T01:00:00.000Z', 'DTSTART;TZID=UTC:20261101T010000'],
    ['America/New_York', '2026-11-01T05:30:00.000Z', 'DTSTART;TZID=America/New_York:20261101T013000'],
    ['America/New_York', '2026-11-01T06:30:00.000Z', 'DTSTART:20261101T063000Z\r\nX-KHMER-TZID:America/New_York']
  ]) {
    const item = { ...base, instant, sourceTimeZone };
    const backup = writeCalendar([item], 'Europe/Paris');
    assert.ok(decode(backup).includes(line));
    const imported = readCalendar(backup, 'Asia/Tokyo');
    assert.equal(imported.events[0].instant, instant);
    assert.equal(imported.events[0].sourceTimeZone, sourceTimeZone);
    assert.ok(!imported.hasZoneConflict);
  }
  assert.doesNotMatch(decode(writeCalendar([base], zone)), /TZID|VTIMEZONE/);
});

test('one-offs with historical offsets or UTC year boundaries stay exportable after changing zones', () => {
  for (const [source, start] of [['Europe/Paris', '18801220T090000'], ['Asia/Tokyo', '18000101T060000']]) {
    const original = 'DTSTART;TZID=' + source + ':' + start;
    const item = read(timed('', original)).events[0];
    assert.equal(item.sourceTimeZone, source);
    const exported = writeCalendar([base, item], 'America/New_York');
    assert.ok(decode(exported).includes(original));
    assert.deepEqual(readCalendar(exported, zone), { events: [base, item], skipped: 0, warnings: 0 });
  }
  assert.equal(read(timed('', 'DTSTART;TZID=Europe/Paris:20260101T090000')).events[0].sourceTimeZone, undefined);
});

test('foreign UIDs match Android name UUIDs after unescaping and UTF-8 encoding', () => {
  // Generated by java.util.UUID.nameUUIDFromBytes(("uid:" + uid).getBytes(UTF_8)).
  for (const [uid, expected] of [
    ['one@example.org', '2fa80b60-cd30-3868-9959-b21ece7bd8da'],
    ['ប្រជុំ-២០២៦@ភ្នំពេញ.ខ្មែរ', 'ae4c4797-a99e-3b4b-a09d-7ad3220e0202'],
    ['calendar-😀-ការងារ', 'f08949f4-2167-3a32-9dad-c0c4c22d9916'],
    ['ជួប\\,ប្រជុំ', 'fb3b3a7f-b9df-36d4-8472-8a26b47568c4'],
    [uuid, '653d6c2d-b516-3a0c-af25-e1527284b04a']
  ]) {
    const source = timed('', undefined, uid);
    const item = read(source).events[0];
    assert.equal(item.id, expected);
    assert.equal(read(source.replace('Meeting', 'Edited')).events[0].id, expected);
    assert.deepEqual(roundTrip(item), item);
  }
});

test('Android UUIDs round-trip, other IDs get stable aliases and never re-export an email', () => {
  assert.equal(calendarId(uuid), uuid);
  assert.equal(calendarId('custom_abc123'), 'bd2af9e8-1eef-6dec-9463-5a36f55a63a0');
  for (const id of ['custom_abc123', 'legacy@other.org']) {
    const alias = calendarId(id);
    assert.match(alias, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    assert.equal(roundTrip({ ...base, id }).id, alias);
    assert.equal(roundTrip({ ...base, id, title: 'Changed' }).id, alias);
    assert.ok(decode(writeCalendar([{ ...base, id }], zone)).includes('UID:' + alias + '@com.rsgkh.calendar'));
  }
  const item = read(timed()).events[0];
  assert.doesNotMatch(decode(writeCalendar([item], zone)), /one@example/);
  const missing = timed().replace('UID:one@example.org\n', '');
  assert.equal(read(missing).events[0].id, '50b9e0d0-9cff-4e06-bccf-e05207e92d7e');
  assert.equal(read(missing.replace('SUMMARY:', 'RRULE:FREQ=DAILY;COUNT=3\nSUMMARY:')).skipped, 1);
});

test('Android alarms and unavailable metadata are ignored with one warning per affected event', () => {
  const alarm = 'BEGIN:VALARM\nACTION:DISPLAY\nTRIGGER:-PT15M\nDESCRIPTION:Alert\nEND:VALARM';
  const result = read(timed(alarm) + timed('DTEND:20260201T120000\nLOCATION:Hall\nATTACH:ignored\n' + alarm) +
    timed('DURATION:P1W') + timed());
  assert.equal(result.events.length, 4);
  assert.equal(result.warnings, 3);
  assert.ok(result.events.every(e => !e.notes && !e.remind));
  assert.doesNotMatch(decode(writeCalendar([{ ...base, remind: true }], zone)), /VALARM|TRIGGER/);
});

test('all-day exports keep civil dates even when the display zone skipped that day', () => {
  const display = 'Pacific/Apia';
  for (const repeat of [{}, { repeat: { frequency: 'yearly', until: '2016-12-30', timeZone: display } }]) {
    const item = { id: uuid, title: 'Anniversary', date: '2011-12-30', ...repeat };
    const output = writeCalendar([item], display);
    assert.match(decode(output), /DTSTART;VALUE=DATE:20111230\r\n/);
    assert.doesNotMatch(decode(output), /X-KHMER-ALL-DAY|TZID|VTIMEZONE/);
    const result = readCalendar(output, display);
    assert.equal(result.skipped, 0);
    assert.equal(result.events[0].date, item.date);
    assert.equal(result.events[0].time, undefined);
    assert.equal(result.events[0].repeat?.until, item.repeat?.until);
  }
});

test('legacy floating and UTC all-day backups survive dates skipped in the receiving zone', () => {
  for (const [display, date] of [['Pacific/Apia', '2011-12-30'], ['Pacific/Kiritimati', '1994-12-31']]) {
    const item = { id: uuid, title: 'Meeting', date };
    const day = date.replaceAll('-', '');
    const uid = uuid + '@com.rsgkh.calendar';
    const marker = 'X-KHMER-ALL-DAY:' + day;
    const start = 'DTSTART:' + day + 'T090000';
    for (const legacy of [start, start + 'Z']) {
      const backup = encode(calendar(timed(marker, legacy, uid)));
      assert.deepEqual(readCalendar(backup, display), { events: [item], skipped: 0, warnings: 0 });
    }

    // Real appointments and edited hints still require a valid local clock time.
    const invalid = [
      timed('', start, uid), timed(marker, start, 'external@example.org'),
      timed('X-KHMER-ALL-DAY:20240229', start, uid), timed(marker, start.replace('T090000', 'T100000'), uid),
      timed(marker + '\nDURATION:PT1H', start, uid), timed(marker + '\nDTEND:20250101T120000', start, uid),
      timed(marker + '\nBEGIN:VALARM\nACTION:DISPLAY\nTRIGGER:-PT15M\nEND:VALARM', start, uid),
      timed(marker + '\nRRULE:FREQ=DAILY;COUNT=2', start, uid),
      timed(marker, 'DTSTART;TZID=' + display + ':' + day + 'T090000', uid),
      timed(marker, 'DTSTART;VALUE=DATE:' + day + 'T090000', uid),
      timed('X-KHMER-ALL-DAY:20110229', 'DTSTART:20110229T090000', uid)
    ];
    assert.deepEqual(readCalendar(encode(calendar(invalid.join(''))), display),
      { events: [], skipped: invalid.length, warnings: 0 });
  }
});

test('only app UUIDs can mark a 09:00 appointment as all day', () => {
  const marker = 'X-KHMER-ALL-DAY:20240229';
  for (const uid of ['foreign@com.rsgkh.calendar', '1-1-1-1-1@com.rsgkh.calendar', uuid, uuid + '@example.org']) {
    for (const fields of [marker, marker + '\nRRULE:FREQ=YEARLY;COUNT=2']) {
      const event = read(timed(fields, 'DTSTART:20240229T090000', uid)).events[0];
      assert.equal(event.time, '09:00');
      assert.equal(event.instant, '2024-02-29T02:00:00.000Z');
    }
  }
  const local = { id: 'custom_legacy', title: 'Anniversary', date: '2024-02-29' };
  assert.deepEqual(roundTrip(local), { ...local, id: calendarId(local.id) });
});

test('all-day series export date-only starts, inclusive ends and leap-day fallbacks', () => {
  const untimed = { id: uuid, title: 'Birthday', date: '2024-02-29',
    repeat: { frequency: 'yearly', until: '2028-02-29', includeFebruary: true, timeZone: zone } };
  const restored = { ...untimed, repeat: { ...untimed.repeat, timeZone: 'UTC' } };
  const output = decode(writeCalendar([untimed], 'Europe/Brussels'));
  assert.doesNotMatch(output, /TZID|VTIMEZONE|X-KHMER-DATE-ZONE|Europe\/Brussels|Asia\/Phnom_Penh/);
  assert.match(output, /DTSTART;VALUE=DATE:20240229\r\n/);
  assert.match(output, /RRULE:FREQ=YEARLY;UNTIL=20280229\r\n/);
  assert.match(output, /RDATE;VALUE=DATE:20250228,20260228,20270228\r\n/);
  assert.doesNotMatch(output, /X-KHMER-ALL-DAY/);
  assert.deepEqual(roundTrip(untimed, 'Pacific/Honolulu'), restored);
  assert.equal(untimed.time, undefined);
  assert.equal(untimed.repeat.timeZone, zone);
  const legacy = read(timed('RRULE:FREQ=YEARLY;UNTIL=20280229\nX-KHMER-INCLUDE-FEBRUARY:TRUE\nRDATE;VALUE=DATE:20250228,20260228,20270228',
    'DTSTART;VALUE=DATE:20240229'));
  assert.equal(legacy.events[0].time, undefined);
  assert.deepEqual(legacy.events[0].repeat, restored.repeat);
  const old = read(timed('RRULE:FREQ=WEEKLY;COUNT=3\nX-KHMER-DATE-ZONE:Pacific/Honolulu', 'DTSTART;VALUE=DATE:20240229'));
  assert.equal(old.events[0].repeat.timeZone, 'Pacific/Honolulu');
  assert.doesNotMatch(decode(writeCalendar(old.events, zone)), /TZID|VTIMEZONE|X-KHMER-DATE-ZONE|Honolulu|Phnom_Penh/);
  const start = 'DTSTART;VALUE=DATE:20261231';
  const input = read(timed('DTEND;VALUE=DATE:20270101', start) + timed('DTEND;VALUE=DATE:20270102', start));
  assert.equal(input.events.length, 1);
  assert.equal(input.events[0].date, '2026-12-31');
  assert.equal(input.events[0].time, undefined);
  assert.equal(input.skipped, 1);
  assert.equal(input.warnings, 0);
});

test('a legacy 09:00 UTC series needs its all-day marker and re-exports as dates', () => {
  const marker = 'X-KHMER-ALL-DAY:20240229';
  const legacy = timed([marker, 'RRULE:FREQ=YEARLY;UNTIL=20280229T090000Z', 'X-KHMER-INCLUDE-FEBRUARY:TRUE',
    'RDATE:20250228T090000Z,20260228T090000Z,20270228T090000Z'].join('\n'),
    'DTSTART:20240229T090000Z', uuid + '@com.rsgkh.calendar');
  const item = { id: uuid, title: 'Meeting', date: '2024-02-29',
    repeat: { frequency: 'yearly', until: '2028-02-29', includeFebruary: true, timeZone: 'UTC' } };
  const restored = read(legacy);
  assert.deepEqual(restored.events, [item]);
  assert.match(decode(writeCalendar(restored.events, zone)), /DTSTART;VALUE=DATE:20240229\r\n/);
  const plain = read(legacy.replace(marker + '\n', ''));
  assert.deepEqual(plain.events, [{ ...item, time: '09:00', instant: '2024-02-29T09:00:00.000Z' }]);
});

test('COUNT includes the anchor, skips missing civil dates and preserves weekly intervals', () => {
  const cases = [
    ['DAILY;INTERVAL=8;COUNT=3', 'days', 8, '2026-02-16'],
    ['WEEKLY;WKST=MO;BYDAY=SA;COUNT=3', 'weekly', undefined, '2026-02-14'],
    ['WEEKLY;INTERVAL=2;COUNT=3', 'days', 14, '2026-02-28'],
    ['MONTHLY;BYMONTHDAY=31;COUNT=3', 'monthly', undefined, '2026-05-31'],
    ['YEARLY;BYMONTH=1;BYMONTHDAY=31;COUNT=3', 'yearly', undefined, '2028-01-31']
  ];
  for (const [pattern, frequency, interval, until] of cases) {
    const item = read(timed('RRULE:FREQ=' + pattern)).events[0];
    assert.deepEqual(item.repeat, { frequency, until, timeZone: zone, ...(interval ? { interval } : {}) });
    assert.deepEqual(roundTrip(item, 'America/New_York'), item);
  }
  const leap = read(timed('RRULE:FREQ=YEARLY;COUNT=2', 'DTSTART:20960229T150000Z'));
  assert.equal(leap.events[0].repeat.until, '2104-02-29');
  const long = { ...base, repeat: { frequency: 'days', timeZone: zone, interval: Number.MAX_SAFE_INTEGER, until: '2028-01-31' } };
  assert.deepEqual(roundTrip(long), long);
});

test('Android month-end extensions are accepted only with their exact additional appointments', () => {
  const item = { ...base, id: uuid, repeat: { frequency: 'monthly', until: '2026-04-30', timeZone: zone,
    includeThirty: true, includeFebruary: true } };
  const output = decode(writeCalendar([item], zone));
  assert.ok(output.includes('BEGIN:VTIMEZONE\r\nTZID:Asia/Phnom_Penh'));
  assert.ok(output.includes('X-KHMER-INCLUDE-THIRTY:TRUE\r\nX-KHMER-INCLUDE-FEBRUARY:TRUE'));
  assert.ok(output.includes('RDATE:20260228T021500Z,20260430T021500Z'));
  assert.deepEqual(roundTrip(item), item);
  assert.equal(readCalendar(encode(output.replace('20260228T021500Z', '20260227T021500Z')), zone).skipped, 1);
});

test('DST gaps skip a COUNT slot, including a second gap reached when extending the series', () => {
  for (const [frequency, date, end] of [
    ['WEEKLY', '20260322', '2026-04-12'], ['DAILY', '20260328', '2026-03-31'],
    ['MONTHLY', '20260129', '2026-05-29'], ['YEARLY', '20250329', '2028-03-29']
  ]) {
    const start = 'DTSTART;TZID=Europe/Brussels:' + date + 'T023000';
    const rule = 'RRULE:FREQ=' + frequency + ';COUNT=3';
    const event = read(timed(rule + '\nRDATE:20260329T013000Z', start)).events[0];
    assert.equal(event.repeat.until, end);
    assert.deepEqual(roundTrip(event), event);
    assert.equal(read(timed(rule, start)).skipped, 1);
  }
  const series = read(timed('RRULE:FREQ=WEEKLY;COUNT=53\nRDATE:20260329T013000Z,20270328T013000Z',
    'DTSTART;TZID=Europe/Brussels:20260322T023000')).events[0];
  assert.equal(series.repeat.until, '2027-04-04');
  assert.match(decode(writeCalendar([series], zone)), /BEGIN:DAYLIGHT\r\nDTSTART:20260329T020000/);
});

test('historical PWA anchors and folded RDATEs round-trip across the full date range', async () => {
  const { zonedEventInstant } = await server.ssrLoadModule('/src/domain/DateTime.ts');
  const date = '1800-01-31';
  const item = { ...base, date, instant: zonedEventInstant(date, base.time, zone),
    repeat: { frequency: 'monthly', timeZone: zone, until: '2200-12-31', includeThirty: true, includeFebruary: true } };
  assert.deepEqual(roundTrip(item), item);
  const legacy = { ...item, instant: '1800-01-31T02:33:00.000Z' };
  assert.deepEqual(readCalendar(writeCalendar([legacy], zone), zone), { events: [legacy], skipped: 0, warnings: 0 });
  assert.equal(decode(writeCalendar([item], zone)).match(/\r\nRDATE:/g).length, 41);
});

test('month-end validation stops at the first missing date in a 401-year rule', async t => {
  const { CalendarZone } = await server.ssrLoadModule('/src/data/ICalendarTime.ts');
  const calls = t.mock.method(CalendarZone.prototype, 'instant');
  const rule = 'RRULE:FREQ=MONTHLY;UNTIL=22001231T010000Z\nX-KHMER-INCLUDE-FEBRUARY:TRUE\nX-KHMER-INCLUDE-THIRTY:TRUE';
  const start = 'DTSTART;TZID=America/New_York:18000131T023000';
  const result = read(timed(rule, start) + timed(rule + '\nRDATE:18000331T022000Z', start));
  assert.deepEqual(result, { events: [], skipped: 2, warnings: 0 });
  assert.ok(calls.mock.callCount() < 15);
});

test('a later-fold series replaces only its ambiguous first occurrence', () => {
  const event = { ...base, date: '2026-10-25', time: '02:30', instant: '2026-10-25T01:30:00.000Z',
    repeat: { frequency: 'weekly', until: '2026-11-25', timeZone: 'Europe/Brussels' } };
  const output = decode(writeCalendar([event], zone));
  assert.match(output, /X-KHMER-OFFSET-SECONDS:3600\r\nEXDATE:20261025T003000Z\r\nRDATE:20261025T013000Z/);
  assert.deepEqual(roundTrip(event), event);
  assert.equal(readCalendar(encode(output.replace('EXDATE:20261025T003000Z\r\n', '')), zone).skipped, 1);
});

test('UTC UNTIL resolves in the original zone and respects a one-second cutoff', () => {
  for (const [until, end] of [['20260202T225959Z', '2026-02-02'], ['20260202T230000Z', '2026-02-03'], ['20260203', '2026-02-03']]) {
    const series = read(timed('RRULE:FREQ=DAILY;UNTIL=' + until, 'DTSTART;TZID=Asia/Phnom_Penh:20260131T060000'));
    assert.equal(series.events[0].repeat.until, end);
  }
  assert.equal(read(timed('RRULE:FREQ=DAILY;COUNT=1', 'DTSTART:22001231T190000Z')).skipped, 1);
  const early = count => readCalendar(encode(calendar(timed('RRULE:FREQ=DAILY;COUNT=' + count,
    'DTSTART;TZID=Asia/Tokyo:18000101T010000'))), 'Pacific/Honolulu');
  assert.equal(early(1).skipped, 1);
  assert.equal(early(2).events.length, 1);
  const shifted = count => readCalendar(encode(calendar(timed('RRULE:FREQ=DAILY;COUNT=' + count,
    'DTSTART;TZID="GMT+18:00":18000101T010000'))), '-18:00');
  assert.equal(shifted(2).skipped, 1);
  assert.equal(shifted(3).events.length, 1);
  const late = readCalendar(encode(calendar(timed('RRULE:FREQ=DAILY;UNTIL=22010101T013000Z',
    'DTSTART;TZID=America/New_York:22001231T203000'))), 'America/New_York');
  assert.equal(late.events[0].repeat.until, '2200-12-31');
});

test('only app files with a matching UID can use a saved zone definition', () => {
  const definition = ['BEGIN:VTIMEZONE', 'TZID:Asia/Phnom_Penh', 'BEGIN:STANDARD', 'DTSTART:20270101T000000',
    'TZOFFSETFROM:+0600', 'TZOFFSETTO:+0600', 'END:STANDARD', 'END:VTIMEZONE', ''].join('\n');
  const header = 'PRODID:-//RSG-KH//Khmer Calendar PWA//EN\n';
  const body = timed('', 'DTSTART;TZID=Asia/Phnom_Penh:20270103T090000', uuid + '@com.rsgkh.calendar');
  const file = header + definition + body;
  assert.equal(read(file).events[0].instant, '2027-01-03T03:00:00.000Z');
  for (const foreign of [file.replace(header, ''), file.replace(uuid, 'foreign'), file.replace('PWA', 'Other')]) {
    const result = read(foreign);
    assert.equal(result.events[0].instant, '2027-01-03T02:00:00.000Z');
    assert.ok(!result.hasZoneConflict);
  }
  for (const broken of [file.replace(definition, ''), header + definition + definition + body,
    file.replace('+0600', '+1801'), file.replace('+0600', '+0560'), file.replace('20270101', '20270231'),
    file.replace('20270101', '20270104'), file.replace('TZOFFSETTO:+0600', 'TZOFFSETTO:+0500'),
    file.replace('END:STANDARD', 'RRULE:FREQ=YEARLY\nEND:STANDARD')]) {
    const result = read(broken + timed());
    assert.equal(result.hasZoneConflict, true);
    assert.equal(result.skipped, 1);
    assert.deepEqual(result.events, read(timed()).events);
  }
});

const savedZone = (name, ...steps) => ['BEGIN:VTIMEZONE', 'TZID:' + name,
  ...steps.flatMap(([clock, from, to = from]) => ['BEGIN:STANDARD', 'DTSTART:' + clock,
    'TZOFFSETFROM:' + from, 'TZOFFSETTO:' + to, 'END:STANDARD']), 'END:VTIMEZONE', ''].join('\n');
const savedAppointment = (index, name, clock, fields = '') => timed(fields, 'DTSTART;TZID=' + name + ':' + clock,
  uuid.slice(0, -1) + index + '@com.rsgkh.calendar');
const androidHeader = 'PRODID:-//RSG-KH//Khmer Calendar//EN\n';
const havana = 'America/Havana';

test('Android fixed-offset IDs survive import, export and edits in another time zone', async () => {
  const { eventEditorStart, editedEventTime } = await server.ssrLoadModule('/src/ui/EventTime.ts');
  for (const [name, offset, instant] of [
    ['GMT+07:00', '+0700', '2027-01-03T02:00:00.000Z'],
    ['UTC-03:30', '-0330', '2027-01-03T12:30:00.000Z'],
    ['UT+06:42:04', '+064204', '2027-01-03T02:17:56.000Z']
  ]) {
    const quoted = '"' + name + '"';
    const backup = androidHeader + savedZone(name, ['20270101T000000', offset]) +
      savedAppointment(1, quoted, '20270103T090000') +
      savedAppointment(2, quoted, '20270103T090000', 'RRULE:FREQ=WEEKLY;UNTIL=' +
        instant.replace('01-03', '01-17').replace(/[-:]|\.000/g, ''));
    const imported = readCalendar(encode(calendar(backup)), 'America/New_York');
    assert.equal(imported.skipped, 0, name);
    assert.ok(!imported.hasZoneConflict);
    const [appointment, series] = imported.events;
    assert.equal(appointment.sourceTimeZone, name);
    assert.equal(appointment.instant, instant);
    assert.deepEqual(series.repeat, { frequency: 'weekly', timeZone: name, until: '2027-01-17' });
    assert.equal(series.instant, instant);
    const draft = eventEditorStart(appointment, 'cambodia');
    assert.equal(draft.event.time, '09:00');
    const edited = editedEventTime(draft.event, draft.event.date, '10:00', draft.zone);
    assert.equal(Date.parse(edited.instant), Date.parse(instant) + 3600000);
    const saved = writeCalendar(imported.events, zone);
    assert.ok(decode(saved).includes('DTSTART;TZID=' + quoted + ':20270103T090000'));
    assert.deepEqual(readCalendar(saved, 'America/New_York'), imported);
    assert.equal(read(backup.replaceAll(offset, '+0900')).skipped, 2, 'Contradictory time zone offsets');
  }
  for (const invalid of ['GMT+18:01', 'GMT+07:60', 'UTC+01:00:60', 'Bad+03:00']) {
    assert.equal(read(timed('', 'DTSTART;TZID="' + invalid + '":20270103T090000')).skipped, 1, invalid);
  }
});

test('Android backups retain every appointment when the initial midnight repeats', () => {
  const shared = savedZone(havana, ['20261101T000000', '-0400'], ['20261101T010000', '-0400', '-0500']);
  const mixed = read(androidHeader + shared + savedZone(zone, ['20261101T000000', '+0700']) +
    savedAppointment(1, havana, '20261103T090000') + savedAppointment(2, zone, '20261103T090000') +
    savedAppointment(3, havana, '20270103T090000'));
  assert.equal(mixed.skipped, 0);
  assert.ok(!mixed.hasZoneConflict);
  assert.deepEqual(mixed.events.map(e => e.instant), [
    '2026-11-03T14:00:00.000Z', '2026-11-03T02:00:00.000Z', '2027-01-03T14:00:00.000Z'
  ]);
  for (const [name, day, from, to, start, instant] of [
    [havana, '20271107', '-0400', '-0500', '20271109', '2027-11-09T14:00:00.000Z'],
    ['Atlantic/Azores', '20271031', '+0000', '-0100', '20271102', '2027-11-02T10:00:00.000Z']
  ]) {
    const single = read(androidHeader + savedZone(name, [day + 'T000000', from], [day + 'T010000', from, to]) +
      savedAppointment(1, name, start + 'T090000'));
    assert.equal(single.skipped, 0);
    assert.ok(!single.hasZoneConflict);
    assert.equal(single.events[0].instant, instant);
  }
});

test('a PWA series round-trips with a zone sample before, inside or after a repeated hour', () => {
  for (const [date, time, utc] of [['2027-11-08', '22:59', '03:59'], ['2027-11-08', '23:00', '04:00'],
    ['2027-11-08', '23:30', '04:30'], ['2027-11-09', '00:01', '05:01']]) {
    const item = { ...base, date, time, instant: '2027-11-09T' + utc + ':00.000Z',
      repeat: { frequency: 'weekly', timeZone: havana, until: '2027-12-01' } };
    const bytes = writeCalendar([item], havana);
    if (time === '23:30') assert.match(decode(bytes), /DTSTART:20271107T003000[\s\S]*DTSTART:20271107T010000/);
    assert.deepEqual(readCalendar(bytes, havana), { events: [item], warnings: 0, skipped: 0 });
  }
});

test('the first clock change must follow the sample in UTC and later changes cannot overlap', () => {
  const sample = ['20271107T000000', '-0400'];
  const rollback = ['20271107T010000', '-0400', '-0500'];
  for (const invalid of [
    [sample, ['20271107T000000', '-0400', '-0500']],
    [sample, ['20271107T010000', '-0300', '-0500']],
    [sample, rollback, ['20271107T003000', '-0500', '-0400']],
    [sample, rollback, ['20271107T010000', '-0500', '-0400']]
  ]) {
    const result = read(androidHeader + savedZone(havana, ...invalid) + savedAppointment(1, havana, '20271109T090000'));
    assert.equal(result.skipped, 1);
    assert.equal(result.hasZoneConflict, true);
  }
});

test('a named-zone all-day hint compares the original clock before the rules change', () => {
  const name = 'America/Mexico_City', marker = 'X-KHMER-ALL-DAY:20270701';
  const source = 'PRODID:-//RSG-KH//Khmer Calendar PWA//EN\n' + savedZone(name, ['20270629T000000', '-0500']) +
    savedAppointment(1, name, '20270701T090000', marker) + savedAppointment(2, name, '20270701T100000', marker);
  const result = readCalendar(encode(calendar(source)), name);
  assert.equal(result.skipped, 0);
  assert.equal(result.hasZoneConflict, true);
  const [allDay, changed] = result.events;
  assert.equal(allDay.date, '2027-07-01');
  assert.equal(allDay.time, undefined);
  assert.equal(allDay.instant, undefined);
  assert.equal(changed.time, '09:00');
  assert.equal(changed.instant, '2027-07-01T15:00:00.000Z');
});

test('old gap replacements and fold exclusions are validated against the sender schedule', () => {
  const own = uuid + '@com.rsgkh.calendar';
  const source = (from, date, entry) => ['PRODID:-//RSG-KH//Khmer Calendar//EN', 'BEGIN:VTIMEZONE',
    'TZID:Asia/Phnom_Penh', 'BEGIN:STANDARD', 'DTSTART:20270301T000000', 'TZOFFSETFROM:' + from,
    'TZOFFSETTO:' + from, 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:' + date, 'TZOFFSETFROM:' + from,
    'TZOFFSETTO:+0700', 'END:DAYLIGHT', 'END:VTIMEZONE', entry].join('\n');
  const start = 'DTSTART;TZID=Asia/Phnom_Penh:20270328T023000';
  const rule = 'RRULE:FREQ=WEEKLY;UNTIL=20270410T193000Z\n';
  const gap = source('+0600', '20270328T020000', timed(rule + 'RDATE:20270327T203000Z', start, own));
  const fold = source('+0800', '20270328T030000', timed(rule +
    'X-KHMER-OFFSET-SECONDS:25200\nEXDATE:20270327T183000Z\nRDATE:20270327T193000Z', start, own));
  for (const calendar of [gap, fold]) {
    const result = read(calendar);
    assert.equal(result.skipped, 0);
    assert.equal(result.hasZoneConflict, true);
    assert.equal(result.events[0].instant, '2027-03-27T19:30:00.000Z');
    assert.equal(result.events[0].repeat.until, '2027-04-11');
    assert.deepEqual(roundTrip(result.events[0]), result.events[0]);
    assert.equal(read(calendar.replace('RDATE:20270327', 'RDATE:20270326')).skipped, 1);
  }
  assert.equal(read(fold.replace('EXDATE:20270327', 'EXDATE:20270326')).skipped, 1);
  assert.equal(read(gap.replace('20270410T193000Z', '20270410T192959Z')).skipped, 1);
  const formerFold = read('PRODID:-//RSG-KH//Khmer Calendar//EN\n' +
    timed('X-KHMER-TZID:Asia/Phnom_Penh', 'DTSTART:20270327T193000Z', own));
  assert.equal(formerFold.events[0].instant, '2027-03-27T19:30:00.000Z');
  assert.equal(formerFold.hasZoneConflict, true);
});

test('unknown calendar metadata cannot invalidate other entries or mask a cancellation', () => {
  const header = 'X_CUSTOM:1\nX LEGACY:ignored\nX-BROKEN;PARAM:ignored\n';
  assert.deepEqual(read(header + timed()), read(timed()));
  assert.equal(read(header + 'METHOD;X-SOURCE=SYNC:CANCEL\n' + timed()).skipped, 1);
  assert.throws(() => read('METHOD;BROKEN:CANCEL\n' + timed()));
});

test('detached cancellations and overrides exclude the whole affected UID in either order', () => {
  const master = timed('RRULE:FREQ=WEEKLY;COUNT=4');
  const other = timed('', 'DTSTART:20260102T040000Z', 'other');
  for (const change of ['RECURRENCE-ID:20260207T091500', 'STATUS:CANCELLED', 'DESCRIPTION:' + 'a'.repeat(9000) + '\nRECURRENCE-ID:20260207T091500']) {
    for (const records of [master + timed(change), timed(change) + master]) {
      const result = read(records + other);
      assert.equal(result.skipped, 2);
      assert.deepEqual(result.events, read(other).events);
    }
  }
  for (const method of ['METHOD:CANCEL', 'METHOD;X-SOURCE=SYNC:CANCEL', 'method;x-source="urn:sync;test":cancel']) {
    assert.equal(read(method + '\n' + master + other).skipped, 2);
  }
  assert.deepEqual(read('METHOD;X-SOURCE="urn:test:CANCEL":PUBLISH\n' + master), read(master));
});

test('archive cancellation and override UIDs exclude the master even across files and in either order', () => {
  const part = value => encode(calendar(value));
  const master = part(timed('RRULE:FREQ=WEEKLY;COUNT=4\nLOCATION:Hall'));
  const other = timed('', 'DTSTART:20260102T040000Z', 'other');
  for (const change of [timed('RECURRENCE-ID:20260207T091500'), timed('STATUS:CANCELLED'),
    'METHOD:CANCEL\nBEGIN:VEVENT\nUID:one@example.org\nEND:VEVENT\n']) {
    const detached = part(change);
    for (const parts of [[master, detached], [detached, master]]) {
      assert.deepEqual(readCalendars([...parts, part(other)], zone), { ...read(other), skipped: 2 });
    }
  }
});

test('archive limits count skipped entries per file and in aggregate', () => {
  const entries = n => encode(calendar('BEGIN:VEVENT\nEND:VEVENT\n'.repeat(n)));
  const parts = Array(MAX_TRANSFER_EVENTS / MAX_CALENDAR_EVENTS).fill(entries(MAX_CALENDAR_EVENTS));
  assert.equal(readCalendars(parts, zone).skipped, 24_000);
  assert.throws(() => readCalendars([...parts, entries(1)], zone), CalendarLimitError);
  assert.throws(() => readCalendars([entries(1), entries(MAX_CALENDAR_EVENTS + 1)], zone), CalendarLimitError);
});

test('skip unsupported recurrence shapes, unknown zones and invalid fields without losing neighbors', () => {
  const invalid = ['FREQ=DAILY', 'FREQ=DAILY;COUNT=0', 'FREQ=DAILY;COUNT=2147483647', 'FREQ=DAILY;COUNT=1;UNTIL=20280101',
    'FREQ=DAILY;INTERVAL=0;COUNT=1', 'FREQ=WEEKLY;BYDAY=SA,SU;COUNT=3', 'FREQ=WEEKLY;BYDAY=FR;COUNT=3',
    'FREQ=YEARLY;BYMONTHDAY=31;COUNT=3', 'FREQ=MONTHLY;INTERVAL=2;COUNT=5', 'FREQ=DAILY;UNTIL=22010101',
    'FREQ=DAILY;COUNT=2;COUNT=5', 'FREQ=DAILY;COUNT=4\nEXDATE:20260201T091500'].map(r => timed('RRULE:' + r));
  for (const field of ['DURATION:-PT1H', 'DURATION:P0W', 'DTEND:20260131T091400', 'DESCRIPTION:' + 'x'.repeat(2001),
    'SUMMARY:duplicate', 'EXDATE:20260131T091500', 'RDATE:20260131T091500', 'invalid', 'BEGIN:UNKNOWN\nEND:UNKNOWN']) invalid.push(timed(field));
  for (const value of ['TZID=NoWhere/City:20260101T100000', 'TZID=Europe/Paris:20260101T100000Z',
    'TZID=Europe/Brussels:20260329T023000', 'VALUE=DATE-TIME:20260230T150000', 'VALUE=DATE-TIME:20260202T150001']) {
    invalid.push(timed('', 'DTSTART;' + value));
  }
  const result = read(timed() + invalid.join('') + timed('', 'DTSTART:20270101T000000Z', 'another'));
  assert.equal(result.skipped, invalid.length);
  assert.equal(result.events.length, 2);
});

test('reject malformed calendars, invalid UTF-8 and oversized imports and exports', () => {
  for (const source of ['', timed(), calendar(timed()) + calendar(timed()), calendar(timed()).replace('2.0', '1.0'),
    calendar(timed()).replace('END:VEVENT', 'END:VTODO'), calendar(timed()).replace('END:VCALENDAR', '')]) {
    assert.throws(() => readCalendar(encode(source), zone));
  }
  assert.throws(() => readCalendar(Uint8Array.of(0xc0, 0xaf), zone));
  assert.throws(() => readCalendar(new Uint8Array(MAX_CALENDAR_BYTES + 1), zone), CalendarLimitError);
  assert.throws(() => read('BEGIN:VEVENT\nEND:VEVENT\n'.repeat(MAX_CALENDAR_EVENTS + 1)), CalendarLimitError);
  assert.throws(() => writeCalendar(Array(MAX_CALENDAR_EVENTS + 1).fill(base), zone), CalendarLimitError);
  assert.throws(() => writeCalendar(Array(900).fill({ ...base, notes: 'ក'.repeat(2000) }), zone), CalendarLimitError);
  assert.throws(() => writeCalendar([base, { ...base, notes: 'x'.repeat(2001) }], zone), RangeError);
});
