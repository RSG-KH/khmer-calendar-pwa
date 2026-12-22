import assert from 'node:assert/strict';
import { test, after, beforeEach } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { Storage, DEFAULT_SETTINGS } = await server.ssrLoadModule('/src/data/Storage.ts');
const { EventRepository } = await server.ssrLoadModule('/src/data/EventRepository.ts');
const { writeCalendar, calendarId } = await server.ssrLoadModule('/src/data/ICalendar.ts');
const { editedEventTime } = await server.ssrLoadModule('/src/ui/EventTime.ts');
const { writeArchive } = await server.ssrLoadModule('/src/data/CalendarArchive.ts');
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
  assert.doesNotMatch(await backup.text(), /VALARM|remind|todayTimeZone/);
  assert.match(await backup.text(), /DTSTART:20260910T090000/);
  assert.equal(Storage.getCustomEvents()[0].time, undefined);
  assert.equal((await previewImport(backup, settings)).duplicates, 2);
  records.delete(key);
  const preview = await previewImport(backup, settings);
  assert.equal(records.has(key), false);
  assert.equal(commitImport(preview, settings), 2);
  assert.deepEqual(Storage.getCustomEvents(), [first, second].map(restored));
  assert.deepEqual(await previewImport(backup, settings), { events: [], duplicates: 2, skipped: 0, warnings: 0 });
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

test('an edited appointment overrides the original all-day hint', async () => {
  const text = await file([first]).text();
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

test('ending a historical series and editing its title keep the exact instant exportable', async () => {
  const source = new File([['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:historic',
    'DTSTART;TZID=Europe/Paris:18801220T090000', 'SUMMARY:Meeting', 'RRULE:FREQ=WEEKLY;COUNT=3',
    'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')], 'history.ics');
  const [series] = (await previewImport(source, settings)).events;
  const time = editedEventTime(series, series.date, series.time, series.repeat.timeZone, undefined);
  assert.equal(time.sourceTimeZone, 'Europe/Paris');
  save([{ ...series, ...time, repeat: undefined }]);
  const [local] = Storage.getCustomEvents();
  const edited = editedEventTime(local, local.date, local.time, 'cambodia', undefined);
  assert.equal(edited.instant, series.instant);
  save([{ ...local, ...edited, title: 'Edited' }]);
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
