import assert from 'node:assert/strict';
import { test, after, beforeEach } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { Storage, DEFAULT_SETTINGS } = await server.ssrLoadModule('/src/data/Storage.ts');
const { EventRepository } = await server.ssrLoadModule('/src/data/EventRepository.ts');
const { writeCalendar, calendarId } = await server.ssrLoadModule('/src/data/ICalendar.ts');
const { editedEventTime, eventEditorStart } = await server.ssrLoadModule('/src/ui/EventTime.ts');
const { readArchive, writeArchive } = await server.ssrLoadModule('/src/data/CalendarArchive.ts');
const { previewImport, commitImport, exportEvents, shareEventFile, DuplicateEventIdError, TransferStorageError, TransferLimitError } =
  await server.ssrLoadModule('/src/data/PersonalEventTransfer.ts');

const settings = { ...DEFAULT_SETTINGS, todayTimeZone: 'cambodia' };
const key = 'khmer_calendar_custom_events';
const records = new Map();
const save = events => records.set(key, JSON.stringify(events));
const restored = event => ({ ...event, id: calendarId(event.id) });
const file = events => new File([writeCalendar(events, 'Asia/Phnom_Penh')], 'events.ics');
const first = { id: 'custom_1', title: 'Family day', date: '2026-09-10' };
const second = { id: 'custom_2', title: 'ប្រជុំ', date: '2026-09-11', notes: 'មន្ទីរពេទ្យ\nRoom 2',
  time: '10:00', instant: '2026-09-11T03:00:00.000Z' };
beforeEach(() => {
  records.clear();
  globalThis.localStorage = { getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, value) };
  Storage.saveSettings(settings);
});

test('export, preview and confirm a personal calendar without reminders, settings or built-ins', async () => {
  assert.equal(exportEvents(settings), null);
  save([first, { ...second, remind: true }]);
  const { file: backup, exceedsYearLimit } = exportEvents(settings);
  assert.equal(exceedsYearLimit, false);
  assert.match(backup.name, /^personal-events-\d{4}-\d\d-\d\d\.ics$/);
  assert.equal(backup.type, 'text/calendar');
  assert.doesNotMatch(await backup.text(), /VALARM|remind|todayTimeZone|X-KHMER-ALL-DAY/);
  assert.match(await backup.text(), /DTSTART;VALUE=DATE:20260910\r\n/);
  assert.equal(Storage.getCustomEvents()[0].time, undefined);
  assert.equal((await previewImport(backup, settings)).duplicates, 2);
  records.delete(key);
  const preview = await previewImport(backup, settings);
  assert.equal(records.has(key), false);
  assert.equal(commitImport(preview, settings), 2);
  assert.deepEqual(Storage.getCustomEvents(), [first, second].map(restored));
  assert.deepEqual(await previewImport(backup, settings), { events: [], duplicates: 2, skipped: 0, warnings: 0 });
});

test('Android backup restores the original instant and all local dates across Mexico City rule changes', async () => {
  const definition = (name, offset) => ['BEGIN:VTIMEZONE', 'TZID:' + name, 'BEGIN:DAYLIGHT',
    'DTSTART:20270629T000000', 'TZOFFSETFROM:' + offset, 'TZOFFSETTO:' + offset, 'END:DAYLIGHT', 'END:VTIMEZONE'];
  const event = (id, name, until) => ['BEGIN:VEVENT', 'UID:' + id + '@com.rsgkh.calendar',
    'DTSTART;TZID=' + name + ':20270701T090000', 'SUMMARY:' + name,
    ...(until ? ['RRULE:FREQ=WEEKLY;UNTIL=' + until] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'DESCRIPTION:Meeting', 'END:VALARM', 'END:VEVENT'];
  const mexico = 'America/Mexico_City', cambodia = 'Asia/Phnom_Penh';
  const sender = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RSG-KH//Khmer Calendar//EN', 'CALSCALE:GREGORIAN',
    ...definition(mexico, '-0500'), ...definition(cambodia, '+0700'),
    ...event('a45ea2a0-270d-46ec-82c8-b5d43eb3146d', mexico, '20270715T140000Z'),
    ...event('3a58533d-1c3e-454d-86aa-2ce93b0a1914', mexico),
    ...event('dfd94593-c1a7-45f6-8ca5-b0878debb286', cambodia, '20270715T020000Z'),
    'END:VCALENDAR'].join('\r\n');
  const preview = await previewImport(new File([sender], 'sender.ics'), settings);
  assert.equal(preview.hasZoneConflict, true);
  assert.equal(preview.skipped, 0);
  assert.equal(preview.warnings, 3); // alarms, independently of the zone warning
  const [weekly, single, control] = preview.events;
  assert.equal(weekly.time, '09:00');
  assert.equal(weekly.instant, '2027-07-01T15:00:00.000Z');
  assert.equal(weekly.repeat.until, '2027-07-15');
  assert.equal(single.instant, '2027-07-01T14:00:00.000Z');
  assert.equal(single.sourceTimeZone, mexico);
  assert.equal(single.time, '21:00');
  assert.equal(commitImport(preview, settings), 3);
  for (const series of [weekly, control]) {
    const dates = EventRepository.forMonth(2027, 7).filter(row => row.seriesId === series.id).map(row => row.date);
    assert.deepEqual(dates, ['2027-07-01', '2027-07-08', '2027-07-15']);
  }
  const backup = exportEvents(settings).file;
  save([]);
  const restored = await previewImport(backup, settings);
  assert.ok(!restored.hasZoneConflict);
  assert.deepEqual(restored.events, preview.events);
});

test('a shifted 1920 Phnom Penh occurrence stays exact when shared alone or in a series', async () => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', 'BEGIN:VEVENT',
    'UID:46d91f0b-1a9f-471b-a1f5-1f54f1d485de@com.rsgkh.calendar', 'SUMMARY:Shift',
    'DTSTART;TZID=Asia/Phnom_Penh:19200401T000500', 'RRULE:FREQ=WEEKLY;UNTIL=19200414T170500Z',
    'RDATE:19200331T172256Z', 'END:VEVENT', 'END:VCALENDAR'];
  const preview = await previewImport(new File([lines.join('\r\n')], 'historic.ics'), settings);
  assert.equal(commitImport(preview, settings), 1);
  const item = preview.events[0];
  const occurrences = EventRepository.forMonth(1920, 4).filter(row => row.seriesId === item.id);
  assert.deepEqual(occurrences.map(row => row.time), ['00:22', '00:05', '00:05']);
  const occurrence = shareEventFile(occurrences[0], false, settings);
  const series = shareEventFile(occurrences[0], true, settings);
  assert.ok((await occurrence.text()).includes('DTSTART;TZID="+06:42:04":19200401T000500'));
  save([]);
  assert.deepEqual((await previewImport(series, settings)).events, [item]);
  const shared = await previewImport(occurrence, settings);
  assert.equal(shared.events[0].instant, '1920-03-31T17:22:56.000Z');
  assert.equal(shared.events[0].sourceTimeZone, '+06:42:04');
  assert.equal(commitImport(shared, settings), 1);
  const backup = exportEvents(settings).file;
  save([]);
  assert.deepEqual((await previewImport(backup, settings)).events, shared.events);
});

test('damaged numeric intervals never truncate during backup', () => {
  for (const interval of [2.75, '2', Number.MAX_SAFE_INTEGER + 1]) {
    for (const frequency of ['days', 'weekly']) {
      save([first, { ...second, repeat: { frequency, interval, until: '2026-10-10', timeZone: 'UTC' } }]);
      assert.deepEqual(Storage.getCustomEvents(), [first]);
      assert.throws(() => exportEvents(settings), TransferStorageError);
    }
  }
});

test('a real 09:00 appointment and an otherwise identical all-day event survive a restore', async () => {
  for (const repeat of [{}, { repeat: { frequency: 'yearly', until: '2029-09-10', timeZone: 'Asia/Phnom_Penh' } }]) {
    const allDay = { ...first, ...repeat };
    const real = { ...allDay, id: 'custom_real', time: '09:00', instant: first.date + 'T02:00:00.000Z' };
    const preview = await previewImport(file([allDay, real]), settings);
    const expected = allDay.repeat ? { ...allDay, repeat: { ...allDay.repeat, timeZone: 'UTC' } } : allDay;
    assert.deepEqual(preview.events, [expected, real].map(restored));
    assert.equal(commitImport(preview, settings), 2);
    assert.equal((await previewImport(file([allDay, real]), settings)).duplicates, 2);
    records.clear();
  }
});

test('an edited appointment overrides a legacy backup’s all-day hint', async () => {
  const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:' + calendarId(first.id) + '@com.rsgkh.calendar',
    'DTSTART:20260910T090000', 'X-KHMER-ALL-DAY:20260910', 'SUMMARY:Family day', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const original = await previewImport(new File([text], 'legacy.ics'), settings);
  assert.deepEqual(original.events, [restored(first)]);
  for (const change of ['20260910T103000', '20260911T090000', '20260910T090000\r\nDURATION:PT1H',
    '20260910T090000\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nEND:VALARM']) {
    const updated = new File([text.replace('20260910T090000', change)], 'event.ics');
    assert.ok((await previewImport(updated, settings)).events[0].time);
  }
});

test('recheck existing IDs and content on confirmation, including unknown saved records', async () => {
  const unknown = { id: first.id, futureFormat: true };
  const existing = { ...second, id: 'custom_other' };
  const third = { ...first, id: 'custom_3', title: 'School' };
  const preview = await previewImport(file([first, second, third]), settings);
  save([unknown, existing]);
  assert.equal(commitImport(preview, settings), 1);
  assert.equal(commitImport(preview, settings), 0);
  assert.deepEqual(JSON.parse(records.get(key)), [unknown, existing, restored(third)]);
});

test('edits returned by Android with a UUID still match legacy PWA records', async () => {
  save([first]);
  const androidId = calendarId(first.id);
  assert.match(androidId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  assert.ok((await exportEvents(settings).file.text()).includes('UID:' + androidId + '@com.rsgkh.calendar'));
  const preview = await previewImport(file([{ ...first, id: androidId, title: 'Revised' }]), settings);
  assert.equal(preview.duplicates, 1);
  assert.equal(commitImport(preview, settings), 0);
  assert.deepEqual(Storage.getCustomEvents(), [first]);
});

test('duplicates across archive parts are counted only once, regardless of filename', async () => {
  const bytes = writeArchive([writeCalendar([first, second], 'UTC'),
    writeCalendar([{ ...first, title: 'Edited' }, { ...second, id: 'custom_3' }], 'UTC')]);
  const preview = await previewImport(new File([bytes], 'download'), settings);
  assert.equal(preview.duplicates, 2);
  assert.deepEqual(preview.events.map(e => e.title), [first.title, second.title]);
});

test('quota failures and malformed saved data never cause a partial write or incomplete backup', async () => {
  const source = file([first]);
  save([second]);
  const preview = await previewImport(source, settings);
  localStorage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  assert.throws(() => commitImport(preview, settings), TransferStorageError);
  assert.equal(records.get(key), JSON.stringify([second]));
  for (const raw of ['', 'null', '{bad']) {
    records.set(key, raw);
    await assert.rejects(previewImport(source, settings), TransferStorageError);
    assert.throws(() => commitImport(preview, settings), TransferStorageError);
    assert.throws(() => exportEvents(settings), TransferStorageError);
    assert.equal(records.get(key), raw);
  }
  save([second, {}]);
  assert.throws(() => exportEvents(settings), TransferStorageError);
});

test('duplicate saved IDs block full export without preventing unrelated imports or shares', async () => {
  const ambiguous = [first, { ...second, id: first.id }];
  save(ambiguous);
  const before = records.get(key);
  assert.throws(() => exportEvents(settings), DuplicateEventIdError);
  assert.equal(records.get(key), before);

  const third = { ...first, id: 'custom_3', title: 'School' };
  assert.equal(commitImport(await previewImport(file([third]), settings), settings), 1);
  assert.deepEqual(JSON.parse(records.get(key)), [...ambiguous, restored(third)]);
  const selected = { ...restored(third), kind: 'CUSTOM', titleEn: third.title };
  assert.match(await shareEventFile(selected, false, settings).text(), /SUMMARY:School/);
});

test('a legacy ID and its serialized UUID cannot collide across exported ZIP parts', () => {
  const middle = Array.from({ length: 1999 }, (_, i) => ({ ...first, id: 'middle_' + i, title: 'Visit ' + i }));
  save([first, ...middle, { ...second, id: calendarId(first.id) }]);
  const before = records.get(key);
  assert.throws(() => exportEvents(settings), DuplicateEventIdError);
  assert.equal(records.get(key), before);
});

test('a calendar over 2,000 events exports as a single ZIP and restores in order', async () => {
  const events = Array.from({ length: 2001 }, (_, i) => ({ ...first, id: 'custom_' + i, title: 'Visit ' + i }));
  save(events);
  const { file: backup } = exportEvents(settings);
  assert.equal(backup.type, 'application/zip');
  assert.match(backup.name, /\.zip$/);
  const parts = await readArchive(new Uint8Array(await backup.arrayBuffer()));
  const text = parts.map(part => new TextDecoder().decode(part)).join('');
  assert.equal(text.match(/DTSTART;VALUE=DATE:20260910\r\n/g)?.length, events.length);
  assert.doesNotMatch(text, /X-KHMER-ALL-DAY/);
  save([]);
  assert.equal(commitImport(await previewImport(backup, settings), settings), events.length);
  assert.deepEqual(Storage.getCustomEvents(), events.map(restored));
});

test('the per-year limit includes existing occurrences and is rechecked on confirmation', async () => {
  const daily = Array.from({ length: 33 }, (_, i) => ({ id: 'custom_day' + i, title: 'Visit ' + i,
    date: '2026-01-01', repeat: { frequency: 'days', interval: 1, until: '2026-12-31', timeZone: 'UTC' } }));
  const preview = await previewImport(file(daily.slice(1)), settings);
  save([daily[0]]);
  assert.throws(() => commitImport(preview, settings), TransferLimitError);
  await assert.rejects(previewImport(file(daily), settings), TransferLimitError);
  assert.deepEqual(Storage.getCustomEvents(), [daily[0]]);
  // Locally created series can exceed the restore limit. Keep the whole
  // download available and let the user know it cannot be restored as-is.
  save(daily);
  const backup = exportEvents(settings);
  assert.equal(backup.exceedsYearLimit, true);
  assert.equal((await backup.file.text()).match(/BEGIN:VEVENT/g).length, daily.length);
  save([]);
  await assert.rejects(previewImport(backup.file, settings), TransferLimitError);
});

test('successive imports cannot leave the calendar above the export count limit', async () => {
  const incoming = file([first]);
  const preview = await previewImport(incoming, settings);
  const full = Array.from({ length: 24000 }, (_, i) => ({
    id: 'custom_long' + i, title: 'Entry ' + i, date: (2027 + i % 4) + '-01-01'
  }));
  save(full);
  const before = records.get(key);
  await assert.rejects(previewImport(incoming, settings), TransferLimitError);
  assert.throws(() => commitImport(preview, settings), TransferLimitError);
  assert.equal(records.get(key), before);
});

test('one-offs keep their editor zone across display changes and switch only on an explicit edit', async () => {
  const date = '2026-11-01', time = '01:30';
  const legacy = { ...second, date, time, instant: '2026-11-01T06:30:00.000Z' };
  save([legacy]);
  const raw = records.get(key);
  const [displayed] = Storage.getCustomEvents();
  const start = eventEditorStart(displayed, 'cambodia');
  assert.equal(start.zone, 'Asia/Phnom_Penh');
  assert.equal(start.event.time, '13:30');
  const preserved = editedEventTime(start.event, date, start.event.time, start.zone);
  assert.equal(preserved.instant, legacy.instant);
  assert.equal(preserved.sourceTimeZone, undefined);
  const assigned = editedEventTime(start.event, date, start.event.time, 'America/New_York', undefined, start.zone);
  assert.equal(assigned.instant, '2026-11-01T18:30:00.000Z');
  assert.equal(assigned.sourceTimeZone, 'America/New_York');
  assert.equal(records.get(key), raw);

  const saved = { ...legacy, sourceTimeZone: 'America/New_York' };
  save([saved]);
  const { event, zone } = eventEditorStart(Storage.getCustomEvents()[0], 'cambodia');
  assert.deepEqual(event, saved);
  assert.equal(zone, 'America/New_York');
  assert.equal(editedEventTime(event, date, time, zone).instant, legacy.instant, 'preserve the second 01:30');
  const changed = editedEventTime(event, date, time, 'Asia/Phnom_Penh');
  assert.deepEqual(changed, { instant: '2026-10-31T18:30:00.000Z', sourceTimeZone: 'Asia/Phnom_Penh' });
  Storage.saveCustomEventSync({ ...event, ...changed });
  assert.equal(Storage.getCustomEvents('America/New_York')[0].date, '2026-10-31');
  const other = { ...event, id: 'outside', ...changed, sourceTimeZone: undefined };
  assert.equal((await previewImport(file([other]), settings)).duplicates, 1);
});

test('a series follows its selected zone, rejecting a missing clock time after switching', () => {
  const source = { ...second, date: '2026-03-08', time: '02:30', instant: '2026-03-07T19:30:00.000Z',
    repeat: { frequency: 'weekly', timeZone: 'Asia/Phnom_Penh', until: '2026-03-29' } };
  const repeat = { ...source.repeat, timeZone: 'America/New_York' };
  assert.equal(editedEventTime(source, source.date, source.time, repeat.timeZone, repeat).instant, undefined);
  assert.equal(editedEventTime(source, source.date, '03:30', repeat.timeZone, repeat).instant, '2026-03-08T07:30:00.000Z');
  const untimed = { ...source, time: undefined, instant: undefined, repeat };
  assert.equal(eventEditorStart(untimed, 'cambodia').zone, 'Asia/Phnom_Penh');
});

test('new and revised historical one-offs remain exportable in another display zone', async () => {
  const date = '1880-12-20', time = '09:00';
  for (const existing of [undefined, second]) {
    const edited = editedEventTime(existing, date, time, 'Europe/Paris');
    assert.equal(edited.sourceTimeZone, 'Europe/Paris');
    assert.equal(edited.instant, '1880-12-20T08:50:39.000Z');
    save([{ ...second, date, time, ...edited }]);
    const backup = exportEvents(settings).file;
    save([]);
    assert.equal((await previewImport(backup, settings)).events[0].instant, edited.instant);
  }
  assert.equal(editedEventTime(undefined, '1800-01-01', '01:00', 'Asia/Tokyo').sourceTimeZone, 'Asia/Tokyo');
});

test('ending a historical series and editing its title keep the exact instant exportable', async () => {
  const source = new File([['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:historic',
    'DTSTART;TZID=Europe/Paris:18801220T090000', 'SUMMARY:Meeting', 'RRULE:FREQ=WEEKLY;COUNT=3',
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')], 'history.ics');
  const [series] = (await previewImport(source, settings)).events;
  const time = editedEventTime(series, series.date, series.time, series.repeat.timeZone, undefined);
  assert.equal(time.sourceTimeZone, 'Europe/Paris');
  save([{ ...series, ...time, repeat: undefined }]);
  const [local] = Storage.getCustomEvents();
  const { event, zone } = eventEditorStart(local, 'cambodia');
  assert.equal(zone, 'Europe/Paris');
  assert.equal(event.time, series.time);
  const edited = editedEventTime(event, event.date, event.time, zone, undefined);
  assert.equal(edited.instant, series.instant);
  save([{ ...event, ...edited, title: 'Edited' }]);
  const backup = exportEvents(settings);
  save([]);
  const [copy] = (await previewImport(backup.file, settings)).events;
  assert.equal(copy.instant, series.instant);
  assert.equal(copy.title, 'Edited');
  assert.equal(copy.repeat, undefined);
  const repeat = { ...series.repeat, timeZone: 'Asia/Phnom_Penh' };
  const changed = editedEventTime(local, local.date, local.time, 'cambodia', repeat);
  save([{ ...local, ...changed, repeat }]);
  assert.ok(exportEvents(settings).file.size > 0);
});

test('updated zone rules resolve a series by wall time without moving one-offs or rewriting stored anchors', async () => {
  const series = { ...first, date: '2026-07-01', time: '09:00', instant: '2026-07-01T08:00:00.000Z',
    repeat: { frequency: 'weekly', until: '2026-07-15', timeZone: 'Europe/Brussels' } };
  const one = { ...series, id: 'one', repeat: undefined };
  const corrected = { ...series, instant: '2026-07-01T07:00:00.000Z' };
  save([series, one]);
  const raw = records.get(key);
  const [schedule, appointment] = Storage.getCustomEvents('Europe/Brussels');
  assert.deepEqual(schedule, corrected);
  assert.equal(appointment.instant, one.instant);
  assert.equal(appointment.time, '10:00');
  const occurrences = EventRepository.forMonth(2026, 7).filter(row => row.seriesId === series.id);
  assert.deepEqual(occurrences.map(row => row.time), ['14:00', '14:00', '14:00']);
  const single = shareEventFile(occurrences[0], false, settings);
  const all = shareEventFile(occurrences[0], true, settings);
  const backup = exportEvents(settings).file;
  assert.equal(records.get(key), raw);
  const preview = await previewImport(file([{ ...corrected, id: 'elsewhere' }, second]), settings);
  assert.equal(preview.duplicates, 1);
  assert.equal(commitImport(preview, settings), 1);
  Storage.saveCustomEventSync({ ...second, id: 'other' });
  assert.deepEqual(JSON.parse(records.get(key))[0], series);
  Storage.saveCustomEventSync({ ...schedule, title: 'Edited' });
  assert.deepEqual(JSON.parse(records.get(key))[0], { ...corrected, title: 'Edited' });
  save([]);
  assert.equal((await previewImport(single, settings)).events[0].instant, corrected.instant);
  assert.deepEqual((await previewImport(all, settings)).events, [restored(corrected)]);
  assert.deepEqual((await previewImport(backup, settings)).events.map(row => row.instant), [corrected.instant, one.instant]);
});

test('a newly skipped first time shifts only that occurrence and stays distinct from a later series', async () => {
  const series = { ...first, date: '2026-03-29', time: '02:30', instant: '2026-03-29T00:30:00.000Z',
    repeat: { frequency: 'weekly', until: '2026-04-05', timeZone: 'Europe/Brussels' } };
  save([series]);
  const updated = { ...series, instant: '2026-03-29T01:30:00.000Z' };
  assert.deepEqual(Storage.getCustomEvents(), [updated]);
  const firstDay = EventRepository.forMonth(2026, 3).find(row => row.seriesId === series.id);
  const next = EventRepository.forMonth(2026, 4).find(row => row.seriesId === series.id);
  assert.equal(firstDay.instant, updated.instant);
  assert.equal(next.instant, '2026-04-05T00:30:00.000Z');
  const different = { ...updated, id: 'different', time: '03:30' };
  assert.equal((await previewImport(file([different]), settings)).duplicates, 0);
  const all = shareEventFile(firstDay, true, settings);
  const backup = exportEvents(settings).file;
  assert.deepEqual(JSON.parse(records.get(key)), [series]);
  save([]);
  for (const source of [all, backup]) {
    assert.deepEqual((await previewImport(source, settings)).events, [restored(updated)]);
  }
});

test('both offsets of a repeated hour survive, but impossible and fixed-zone mismatches still block backup', async () => {
  const series = { ...first, date: '2026-10-25', time: '02:30', instant: '2026-10-25T00:30:00.000Z',
    repeat: { frequency: 'weekly', until: '2026-11-08', timeZone: 'Europe/Brussels' } };
  const later = { ...series, id: 'later', instant: '2026-10-25T01:30:00.000Z' };
  save([series, later]);
  assert.deepEqual(Storage.getCustomEvents(), [series, later]);
  const backup = exportEvents(settings).file;
  save([]);
  assert.deepEqual((await previewImport(backup, settings)).events, [series, later].map(restored));
  for (const damaged of [{ ...series, instant: '2025-10-25T01:30:00.000Z' },
    { ...series, repeat: { ...series.repeat, timeZone: 'UTC' } }]) {
    save([damaged, second]);
    assert.deepEqual(Storage.getCustomEvents(), [second]);
    assert.throws(() => exportEvents(settings), TransferStorageError);
    assert.throws(() => Storage.saveCustomEventSync(damaged), RangeError);
  }
});

test('sharing uses the selected occurrence or its original series across time zones', async () => {
  const series = { ...second, time: '20:00', instant: '2026-09-12T00:00:00.000Z',
    repeat: { frequency: 'weekly', until: '2026-10-23', timeZone: 'America/New_York' } };
  save([series]);
  const occurrence = EventRepository.forMonth(2026, 9).find(row => row.date === '2026-09-19' && row.seriesId === series.id);
  assert.equal(occurrence.time, '07:00');
  const single = shareEventFile(occurrence, false, settings);
  const all = shareEventFile(occurrence, true, settings);
  assert.throws(() => shareEventFile({ ...occurrence, kind: 'HOLIDAY' }, false, settings), TypeError);
  save([{ ...series, notes: 'Private edit' }]);
  assert.throws(() => shareEventFile(occurrence, true, settings), TransferStorageError);
  save([]);
  const [event] = (await previewImport(single, settings)).events;
  assert.equal(event.instant, '2026-09-19T00:00:00.000Z');
  assert.equal(event.repeat, undefined);
  const [restored] = (await previewImport(all, settings)).events;
  assert.equal(restored.date, series.date);
  assert.equal(restored.time, series.time);
  assert.equal(restored.repeat.timeZone, series.repeat.timeZone);
  assert.equal(restored.repeat.until, series.repeat.until);
});
