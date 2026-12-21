import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { KhmerCalendar, toEpochDay, fromEpochDay } = await server.ssrLoadModule('/src/domain/KhmerCalendar.ts');
const { todayInZone, eventInstant, dateTimeInZone, isSupportedDate, localOffsetLabel, timeZoneOffsetLabel } = await server.ssrLoadModule('/src/domain/DateTime.ts');
const { CalendarWords, L } = await server.ssrLoadModule('/src/data/i18n.ts');
const { Storage, DEFAULT_SETTINGS } = await server.ssrLoadModule('/src/data/Storage.ts');
const { EventRepository } = await server.ssrLoadModule('/src/data/EventRepository.ts');
const { escapeHtml } = await server.ssrLoadModule('/src/ui/html.ts');
const { MonthPickerDraft } = await server.ssrLoadModule('/src/ui/MonthPicker.ts');
const { parseCoordinate, parseCoordinatePair } = await server.ssrLoadModule('/src/domain/Coordinates.ts');
const { effectiveTheme, appearanceBackground } = await server.ssrLoadModule('/src/ui/Appearance.ts');
const { ganzhiColumns, ganzhiAnimalLabel, ganzhiEmojiSummary } = await server.ssrLoadModule('/src/domain/Ganzhi.ts');
const values = new Map();
globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };

test('decimal coordinates preserve Google Maps order and precision', () => {
  assert.deepEqual(parseCoordinatePair('41.40338, 2.17403'), { latitude: 41.40338, longitude: 2.17403 });
  assert.deepEqual(parseCoordinatePair(' -33.86514, 151.20990\n'), { latitude: -33.86514, longitude: 151.2099 });
  assert.deepEqual(parseCoordinatePair('0, -180'), { latitude: 0, longitude: -180 });
  assert.equal(parseCoordinate('80.123456789', 'latitude'), 80.123456789);
  assert.equal(parseCoordinate('90', 'latitude'), 90);
  assert.equal(parseCoordinate('-180', 'longitude'), -180);
  for (const value of ['91, 10', '10, -181', '41,40338, 2,17403']) {
    assert.equal(parseCoordinatePair(value), null, value);
  }
});

test('Google Maps DMS and decimal-minute coordinates convert to decimal degrees', () => {
  assert.deepEqual(parseCoordinatePair('41°24\'12.2"N 2°10\'26.5"E'),
    { latitude: 41.403388889, longitude: 2.174027778 });
  assert.deepEqual(parseCoordinatePair('41 24.2028, 2 10.4418'),
    { latitude: 41.40338, longitude: 2.17403 });
  assert.equal(parseCoordinate('N 41°24′12.2″', 'latitude'), 41.403388889);
  assert.equal(parseCoordinate('2°10\'26.5"E', 'longitude'), 2.174027778);
  assert.deepEqual(parseCoordinatePair('122°05\'06.24"W 37°25\'19.07"N'),
    { latitude: 37.421963889, longitude: -122.085066667 });
});

test('coordinate formats reject invalid directions, components, and ranges', () => {
  for (const value of ['41W', '90°0\'1"N', '41°60\'0"N', '41°24\'60"N',
    '-41°24\'12"N', '1e2', 'not a coordinate']) {
    assert.equal(parseCoordinate(value, 'latitude'), null, value);
  }
  assert.equal(parseCoordinate('181°W', 'longitude'), null);
  assert.equal(parseCoordinatePair('41°24\'12.2"N 2°10\'60"E'), null);
});

test('matches the Android festival and Buddhist Era anchors', () => {
  for (const [date, expected] of [
    ['2021-05-28', [2, false, 6, 2565]],
    ['2026-05-01', [15, true, 5, 2569]],
    ['2026-05-02', [1, false, 5, 2570]],
    ['2026-09-10', [13, false, 8, 2570]],
    ['2026-09-11', [14, false, 8, 2570]],
    ['2026-09-12', [1, true, 9, 2570]],
    ['2026-10-11', [15, false, 9, 2570]],
    ['2026-11-24', [15, true, 11, 2570]]
  ]) {
    const lunar = KhmerCalendar.fromGregorian(...date.split('-').map(Number));
    assert.deepEqual([lunar.day, lunar.waxing, lunar.month, lunar.buddhistYear], expected, date);
  }
});

test('Ganzhi pillars match Android at solar boundaries and the 23:00 hour rollover', () => {
  assert.equal(ganzhiColumns(2024, 2, 3)[0].pillar.nameZh, '癸卯');
  assert.equal(ganzhiColumns(2024, 2, 4)[0].pillar.nameZh, '甲辰');
  const noon = ganzhiColumns(2026, 1, 1, 12);
  const late = ganzhiColumns(2026, 1, 1, 23);
  assert.equal(noon[2].pillar.nameZh, '乙亥');
  assert.equal(noon[3].pillar.nameZh, '壬午');
  assert.equal(late[3].pillar.nameZh, '戊子');
  assert.equal(ganzhiAnimalLabel(late[3].pillar.branch, false, false), 'Rat');
  assert.equal(ganzhiAnimalLabel(late[3].pillar.branch, true, false), 'ជូត');
  assert.equal(ganzhiAnimalLabel(late[3].pillar.clashBranch, false, true), '🐴');
  assert.equal(ganzhiEmojiSummary(2026, 9, 11), '☯️ (🐴🐔🐭 x 🐭🐰🐴)');
  assert.equal(ganzhiEmojiSummary(1800, 1, 1), null);
  const historical = ganzhiColumns(1800, 1, 1);
  assert.equal(historical[0].pillar, null);
  assert.equal(historical[1].pillar, null);
  assert.ok(historical[2].pillar);
});

test('all 146,462 supported days form continuous lunar months', () => {
  let previous;
  let checked = 0;
  for (let epoch = toEpochDay(1800, 1, 1); epoch <= toEpochDay(2200, 12, 31); epoch++) {
    const date = fromEpochDay(epoch);
    const lunar = KhmerCalendar.fromGregorian(date.year, date.month, date.day);
    assert.ok(lunar.day >= 1 && lunar.day <= 15);
    if (previous) {
      const ordinal = previous.day + (previous.waxing ? 0 : 15);
      assert.equal(lunar.day + (lunar.waxing ? 0 : 15), ordinal === previous.monthLength ? 1 : ordinal + 1);
      if (ordinal === previous.monthLength) assert.ok(previous.isHolyDay);
      if (lunar.buddhistYear !== previous.buddhistYear) {
        assert.deepEqual([lunar.day, lunar.waxing, lunar.month], [1, false, 5]);
        assert.equal(lunar.buddhistYear, previous.buddhistYear + 1);
      }
    }
    previous = lunar;
    checked++;
  }
  assert.equal(checked, 146462);
});

test('date navigation boundaries reject invalid dates', () => {
  for (const date of ['1799-12-31', '2201-01-01', '2026-02-30', '2026-13-01']) {
    assert.equal(isSupportedDate(date), false);
    assert.throws(() => KhmerCalendar.fromGregorian(...date.split('-').map(Number)), RangeError);
  }
  for (const date of ['1800-01-01', '2200-12-31', '2024-02-29']) assert.equal(isSupportedDate(date), true);
});

test('Cambodia midnight and local DST event times match Android semantics', () => {
  const priorZone = process.env.TZ;
  process.env.TZ = 'Europe/Brussels';
  try {
    const now = new Date('2026-09-13T18:00:00Z');
    assert.equal(todayInZone('local', now), '2026-09-13');
    assert.equal(todayInZone('cambodia', now), '2026-09-14');
    assert.equal(eventInstant('2026-03-29', '02:30', 'local'), undefined);
    assert.equal(eventInstant('2026-03-29', '02:30', 'cambodia'), '2026-03-28T19:30:00.000Z');
    assert.deepEqual(dateTimeInZone(new Date('2026-09-13T18:00:00Z'), 'cambodia'), { date: '2026-09-14', time: '01:00' });
  } finally {
    if (priorZone === undefined) delete process.env.TZ; else process.env.TZ = priorZone;
  }
});

test('local UTC labels match Android across DST, zero and fractional offsets', () => {
  const priorZone = process.env.TZ;
  try {
    for (const [zone, date, expected] of [
      ['Europe/Brussels', '2026-01-15', 'UTC+1'],
      ['Europe/Brussels', '2026-07-15', 'UTC+2'],
      ['Asia/Phnom_Penh', '2026-07-15', 'UTC+7'],
      ['Asia/Kolkata', '2026-07-15', 'UTC+5:30'],
      ['Asia/Kathmandu', '2026-07-15', 'UTC+5:45'],
      ['America/St_Johns', '2026-01-15', 'UTC-3:30'],
      ['America/New_York', '2026-01-15', 'UTC-5'],
      ['UTC', '2026-07-15', 'UTC+0']
    ]) {
      process.env.TZ = zone;
      assert.equal(localOffsetLabel(new Date(`${date}T12:00:00Z`)), expected, zone);
    }
  } finally {
    if (priorZone === undefined) delete process.env.TZ; else process.env.TZ = priorZone;
  }
});

test('event header UTC offsets use the saved zone and selected date', () => {
  for (const [zone, instant, expected] of [
    ['Europe/Brussels', '2026-01-15T23:45:59.999Z', 'UTC+1'],
    ['Europe/Brussels', '2026-07-15T23:45:59.999Z', 'UTC+2'],
    ['cambodia', '2026-07-15T23:45:59.999Z', 'UTC+7'],
    ['Asia/Kathmandu', '2026-07-15T23:45:59.999Z', 'UTC+5:45'],
    ['America/St_Johns', '2026-01-15T00:00:59.999Z', 'UTC-3:30'],
    ['UTC', '2026-07-15T23:45:59.999Z', 'UTC+0']
  ]) assert.equal(timeZoneOffsetLabel(zone, new Date(instant)), expected, zone);
});

test('saved custom events preserve their instant when changing display time zone', () => {
  values.clear();
  Storage.saveSettings({ ...DEFAULT_SETTINGS, todayTimeZone: 'cambodia' });
  Storage.saveCustomEventSync({ id: 'test', title: 'Family <birthday>', date: '2026-09-14', time: '01:00', instant: '2026-09-13T18:00:00.000Z' });
  assert.equal(EventRepository.forDate('2026-09-14').find(event => event.id === 'test').time, '01:00');
  Storage.saveSettings({ ...DEFAULT_SETTINGS, todayTimeZone: 'local' });
  const expected = dateTimeInZone(new Date('2026-09-13T18:00:00Z'), 'local');
  const event = EventRepository.forDate(expected.date).find(event => event.id === 'test');
  assert.equal(event.time, expected.time);
  assert.equal(event.instant, '2026-09-13T18:00:00.000Z');
  Storage.deleteCustomEventSync('test');
  assert.equal(Storage.getCustomEvents().length, 0);
});

test('legacy events and preferences remain readable', () => {
  values.clear();
  localStorage.setItem('khmer_calendar_settings', JSON.stringify({ language: 'en', accent: 'rose' }));
  localStorage.setItem('khmer_calendar_custom_events', JSON.stringify([{ id: 'legacy', title: 'Old event', date: '2026-09-13', time: '09:00' }]));
  assert.equal(Storage.getSettings().language, 'en');
  assert.equal(Storage.getSettings().mondayFirst, false);
  assert.equal(Storage.getSettings().backgroundAccent, true);
  assert.equal(Storage.getSettings().headerBackground, true, 'header artwork defaults on, matching Android');
  assert.equal(Storage.getSettings().showLongerWeekdayNames, true);
  values.set('khmer_calendar_settings', JSON.stringify({ showLongerWeekdayNames: false }));
  assert.equal(Storage.getSettings().showLongerWeekdayNames, false, 'preserve a saved short-heading choice');
  assert.equal(Storage.getSettings().highlightWeekdayNames, true);
  assert.equal(Storage.getSettings().showObservances, true);
  assert.equal(Storage.getSettings().showGanzhi, true);
  assert.equal(Storage.getSettings().showWesternZodiac, true);
  assert.equal(Storage.getSettings().useEmojiForGanzhiAnimals, false);
  assert.equal(Storage.getCustomEvents()[0].date, '2026-09-13');
  values.clear();
});

test('astrology defaults use noon and Sangkat Voat Phnum, while legacy Rising places migrate', () => {
  values.clear();
  const fresh = Storage.getSettings();
  assert.equal(fresh.showWesternZodiac && fresh.showGanzhi, true);
  assert.equal(fresh.pastFutureTime, '12:00');
  assert.equal(fresh.risingPlace.source, 'CambodiaDivisions');
  assert.equal(fresh.risingPlace.divisionId, '018ae4a2-6397-49c9-8e5d-f5e0adabff2b');
  assert.equal(fresh.risingPlace.label, 'Sangkat Voat Phnum');
  assert.deepEqual([fresh.risingPlace.latitude, fresh.risingPlace.longitude], [11.5745158, 104.9241723]);
  assert.equal(fresh.risingPlace.countryCode, 'KH');
  assert.equal(fresh.risingPlace.timeZone, 'Asia/Phnom_Penh');

  const legacyPlace = { source: 'manual', label: 'Brussels', latitude: 50.85,
    longitude: 4.35, timeZone: 'Europe/Brussels' };
  Storage.saveBirthplace(legacyPlace);
  localStorage.setItem('khmer_calendar_settings', JSON.stringify({ language: 'en', pastFutureTime: '25:61' }));
  const migrated = Storage.getSettings();
  assert.equal(migrated.showWesternZodiac && migrated.showGanzhi, true);
  assert.equal(migrated.pastFutureTime, '12:00');
  assert.deepEqual(migrated.risingPlace, legacyPlace);

  Storage.saveSettings({ ...migrated, pastFutureTime: '06:15', risingPlace: fresh.risingPlace });
  assert.equal(Storage.getSettings().pastFutureTime, '06:15');
  assert.deepEqual(Storage.getSettings().risingPlace, fresh.risingPlace);
  values.clear();
});

test('all eight legacy switch combinations preserve visibility and allow either feature to be enabled independently', () => {
  const key = 'khmer_calendar_settings';
  for (const master of [false, true]) for (const western of [false, true]) for (const pillars of [false, true]) {
    const saved = { enableAstrologyAndZodiac: master, showWesternZodiac: western, showGanzhi: pillars,
      useEmojiForWesternZodiac: true, useEmojiForGanzhiAnimals: true, pastFutureTime: '07:25' };
    localStorage.setItem(key, JSON.stringify(saved));
    const settings = Storage.getSettings();
    assert.deepEqual([settings.showWesternZodiac, settings.showGanzhi], [master && western, master && pillars]);
    assert.ok(settings.useEmojiForWesternZodiac && settings.useEmojiForGanzhiAnimals);
    assert.equal(settings.pastFutureTime, '07:25');
    assert.equal(localStorage.getItem(key), JSON.stringify(saved), 'reading does not rewrite existing settings');
    Storage.saveSettings({ ...settings, showGanzhi: !settings.showGanzhi });
    assert.equal('enableAstrologyAndZodiac' in JSON.parse(localStorage.getItem(key)), false);
    assert.equal(Storage.getSettings().showGanzhi, !settings.showGanzhi);
    assert.equal(Storage.getSettings().showWesternZodiac, settings.showWesternZodiac);
  }
  localStorage.setItem('khmer_calendar_settings', JSON.stringify({ enableAstrologyAndZodiac: 'false' }));
  assert.equal(Storage.getSettings().showWesternZodiac && Storage.getSettings().showGanzhi, true);
  values.clear();
});

test('observance and Ganzhi settings persist independently', () => {
  values.clear();
  Storage.saveSettings({ ...DEFAULT_SETTINGS, showObservances: false, showGanzhi: false, useEmojiForGanzhiAnimals: true, useEmojiForWesternZodiac: true });
  const settings = Storage.getSettings();
  assert.equal(settings.showObservances, false);
  assert.equal(settings.showGanzhi, false);
  assert.equal(settings.useEmojiForGanzhiAnimals, true);
  assert.equal(settings.showWesternZodiac, true);
  assert.equal(settings.useEmojiForWesternZodiac, true);
  values.clear();
});

test('calendar labels resolve in both languages and user text is rendered literally', () => {
  for (let day = 0; day < 7; day++) {
    for (const khmer of [true, false]) {
      for (const style of ['full', 'short', 'narrow', 'grid_long']) assert.ok(!CalendarWords.weekday(day, khmer, style).startsWith('calendar.'));
    }
  }
  for (const khmer of [true, false]) {
    const labels = [
      ...Array.from({ length: 12 }, (_, index) => [CalendarWords.month(index + 1, khmer), CalendarWords.month(index + 1, khmer, true)]).flat(),
      ...Array.from({ length: 14 }, (_, index) => CalendarWords.lunarMonth(index, khmer)),
      ...Array.from({ length: 12 }, (_, index) => CalendarWords.animal(index, khmer)),
      ...Array.from({ length: 10 }, (_, index) => CalendarWords.sak(index, khmer)),
      ...[true, false].flatMap(waxing => [CalendarWords.phase(waxing, khmer), CalendarWords.phase(waxing, khmer, true)])
    ];
    assert.ok(labels.every(label => label && !label.startsWith('calendar.')), 'Dynamic calendar labels retain their translations');
  }
  assert.equal(escapeHtml('<img src=x> "Family" & friends'), '&lt;img src=x&gt; &quot;Family&quot; &amp; friends');
});

test('personal event labels use app terminology in both languages', () => {
  assert.equal(L.text('ui.custom.917053', false), 'Personal');
  assert.equal(L.text('ui.custom.917053', true), 'ផ្ទាល់ខ្លួន');
  assert.equal(L.text('ui.a_custom_event_saved_on_your_device.96d6e7', false), 'A personal event saved on your device.');
  assert.equal(L.text('ui.a_custom_event_saved_on_your_device.96d6e7', true), 'ព្រឹត្តិការណ៍ផ្ទាល់ខ្លួនដែលរក្សាទុកក្នុងឧបករណ៍របស់អ្នក។');
});

test('v0.9.0 learn-more, online-search and date-label translations match Android', () => {
  assert.equal(L.text('ui.learn_more', false), 'Learn more');
  assert.equal(L.text('ui.learn_more', true), 'ស្វែងយល់បន្ថែម');
  assert.equal(L.text('ui.ask_ai', false), 'Ask AI');
  assert.equal(L.text('ui.ask_ai', true), 'សួរ AI');
  assert.equal(L.text('ui.opens_in_external_browser', false), 'Opens in external browser');
  assert.equal(L.text('ui.opens_in_external_browser', true), 'បើកនៅក្នុងកម្មវិធីរុករកខាងក្រៅ');
  assert.equal(L.text('ui.no_browser_or_search_app', false), 'No browser or search app available');
  assert.equal(L.text('ui.no_browser_or_search_app', true), 'គ្មានកម្មវិធីរុករក ឬកម្មវិធីស្វែងរក');
  // Khmer date labels carry the ទី day-number prefix.
  assert.equal(CalendarWords.date(2026, 9, 8, true), 'ថ្ងៃអង្គារ ទី៨ ខែកញ្ញា ២០២៦');
  assert.equal(CalendarWords.date(2026, 9, 8, false), 'Tuesday, September 8, 2026');
});

test('new appearance preferences round-trip while preserving existing explicit theme choices', () => {
  values.clear();
  for (const theme of ['system', 'light', 'dark']) {
    Storage.saveSettings({ ...DEFAULT_SETTINGS, theme, backgroundAccent: false, headerBackground: false, showLongerWeekdayNames: true, highlightWeekdayNames: false });
    const settings = Storage.getSettings();
    assert.equal(settings.theme, theme);
    assert.equal(settings.backgroundAccent, false);
    assert.equal(settings.headerBackground, false);
    assert.equal(settings.showLongerWeekdayNames, true);
    assert.equal(settings.highlightWeekdayNames, false);
    for (const dark of [false, true]) assert.equal(effectiveTheme(theme, dark), theme === 'system' ? (dark ? 'dark' : 'light') : theme);
  }
  assert.equal(appearanceBackground({ accent: 'rose', backgroundAccent: false }, true, '#A84465'), '#000000');
  assert.equal(appearanceBackground({ accent: 'rose', backgroundAccent: true }, true, '#A84465'), '#110D14');
  assert.equal(appearanceBackground({ accent: 'blue', backgroundAccent: true }, false, '#4564B5'), '#e1e4f0');
  assert.equal(L.text('ui.header_background', false), 'Header background');
  assert.equal(L.text('ui.header_background', true), 'ផ្ទៃខាងក្រោយផ្នែកក្បាល');
  assert.equal(L.text('ui.header_background_subtitle', false), 'Display calendar header artwork');
  assert.equal(L.text('ui.header_background_subtitle', true), 'បង្ហាញរូបភាពលើក្បាលប្រតិទិន');
  values.clear();
});

test('month picker This year changes only the draft year and handles invalid intermediate input', () => {
  const draft = new MonthPickerDraft();
  draft.reset(2031, 8);
  draft.thisYear('2026-12-31');
  assert.equal(draft.year, 2026);
  assert.equal(draft.month, 8);
  for (const invalid of ['', '20', '1799', '2201', '2026.5', '2e3']) {
    draft.yearText = invalid;
    assert.equal(draft.valid, false, invalid);
    draft.shiftYear(1);
    assert.equal(draft.yearText, invalid);
  }
  draft.reset(1800, 1); draft.shiftYear(-1); assert.equal(draft.year, 1800);
  draft.reset(2200, 12); draft.shiftYear(1); assert.equal(draft.year, 2200);
  draft.reset(2031, 8); assert.equal(draft.month, 8); assert.ok(draft.valid);
  const priorZone = process.env.TZ;
  process.env.TZ = 'Europe/Brussels';
  try {
    const now = new Date('2026-12-31T18:00:00Z');
    draft.thisYear(todayInZone('local', now)); assert.equal(draft.year, 2026);
    draft.thisYear(todayInZone('cambodia', now)); assert.equal(draft.year, 2027);
    assert.equal(draft.month, 8);
  } finally {
    if (priorZone === undefined) delete process.env.TZ; else process.env.TZ = priorZone;
  }
});

test('April month-card watermarks show the animal-year transition pair, matching Android', async () => {
  const { Zodiac } = await server.ssrLoadModule('/src/domain/Zodiac.ts');
  const { KhmerDateDetails } = await server.ssrLoadModule('/src/domain/KhmerDateDetails.ts');
  for (const [year, outgoing, incoming] of [
    [2026, 5, 6],   // Snake -> Horse
    [2020, 11, 0],  // Pig -> Rat
    [1800, 7, 8],   // Goat -> Monkey (first supported April)
    [2200, 11, 0]   // Pig -> Rat (last supported April)
  ]) {
    assert.deepEqual(Zodiac.aprilAnimalTransition(year), { outgoing, incoming }, String(year));
  }
  // The engine agrees before and after the Khmer New Year transition, which is
  // why a single mid-April snapshot cannot represent the month.
  assert.equal(KhmerDateDetails.fromGregorian(2026, 4, 10).animalYear, 5);
  assert.equal(KhmerDateDetails.fromGregorian(2026, 4, 20).animalYear, 6);
  assert.equal(KhmerDateDetails.fromGregorian(2026, 6, 15).animalYear, Zodiac.animalYearIndex(2026));
});

test('Western sign lookup runs only when the sign is requested', async () => {
  const { Zodiac } = await server.ssrLoadModule('/src/domain/Zodiac.ts');
  const { KhmerDateDetails } = await server.ssrLoadModule('/src/domain/KhmerDateDetails.ts');
  const original = Zodiac.forMonthDay;
  let calls = 0;
  Zodiac.forMonthDay = (...args) => {
    calls++;
    return original.apply(Zodiac, args);
  };
  try {
    const details = KhmerDateDetails.fromGregorian(2026, 9, 23);
    assert.equal(calls, 0, 'Khmer and lunar details do not calculate the Western sign');
    assert.equal(details.zodiac.signName, 'Libra');
    assert.equal(details.zodiac.signName, 'Libra');
    assert.equal(calls, 1, 'Western sign is calculated once on demand');
  } finally {
    Zodiac.forMonthDay = original;
  }
});

test('Western Zodiac Big 3 columns compute Sun, Moon, and conditional Rising sign', async () => {
  const { westernZodiacColumns, westernZodiacLabel, westernZodiacEmoji } = await server.ssrLoadModule('/src/domain/WesternZodiac.ts');
  // Past date without time -> Sun, Moon, and Rising sign placeholder (3 columns)
  const pastCols = westernZodiacColumns({ year: 2026, month: 9, day: 24 });
  assert.equal(pastCols.length, 3);
  assert.equal(pastCols[0].key, 'sun');
  assert.equal(pastCols[1].key, 'moon');
  assert.equal(pastCols[2].key, 'rising');
  assert.equal(pastCols[2].sign, null);
  assert.equal(westernZodiacLabel(pastCols[2].sign, false, false), '—');
  assert.equal(pastCols[0].sign.englishName, 'Libra');
  assert.equal(westernZodiacLabel(pastCols[0].sign, false, false), 'Libra');
  assert.equal(westernZodiacLabel(pastCols[0].sign, true, false), 'Libra');
  assert.equal(westernZodiacLabel(pastCols[0].sign, false, true), '♎️');
  assert.equal(westernZodiacEmoji(pastCols[0].sign), '♎️');

  // Today with hour and minute -> Sun, Moon, Rising sign (3 columns)
  const todayCols = westernZodiacColumns({ year: 2026, month: 9, day: 26, hour: 14, minute: 30,
    timeZone: 'cambodia', latitude: 11.5564, longitude: 104.9282 });
  assert.equal(todayCols.length, 3);
  assert.equal(todayCols[0].key, 'sun');
  assert.equal(todayCols[1].key, 'moon');
  assert.equal(todayCols[2].key, 'rising');
  assert.equal(todayCols[0].sign.englishName, 'Libra');
  assert.equal(todayCols[1].sign.englishName, 'Pisces');
  assert.equal(todayCols[2].sign.englishName, 'Aquarius');
});

test('Rising sign requires an explicit birthplace and a valid selected time', async () => {
  const { westernZodiacColumns } = await server.ssrLoadModule('/src/domain/WesternZodiac.ts');
  const previousZone = process.env.TZ;
  process.env.TZ = 'Europe/Brussels';
  try {
    const rising = options => westernZodiacColumns(options)[2].sign?.englishName ?? null;
    const boundary = { year: 2008, month: 10, day: 27, hour: 1, minute: 30 };
    assert.equal(rising({ ...boundary, timeZone: 'cambodia' }), null);
    assert.equal(rising({ ...boundary, timeZone: 'local' }), null);
    assert.equal(rising({ ...boundary, timeZone: 'Europe/Brussels' }), null);

    // A place supplies both coordinates and the zone used for this date.
    const place = { latitude: 50.85, longitude: 4.35, timeZone: 'Europe/Brussels' };
    assert.equal(eventInstant('2008-10-27', '01:30', 'local'), '2008-10-27T00:30:00.000Z');
    assert.ok(rising({ ...boundary, ...place }));
    assert.equal(rising({ ...boundary, latitude: place.latitude, longitude: place.longitude }), null);
    assert.equal(rising({ year: 2008, month: 10, day: 27, ...place }), null);

    // No instant exists during the spring-forward gap, so Rising is unavailable.
    assert.equal(rising({ year: 2026, month: 3, day: 29, hour: 2, minute: 30, ...place }), null);
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});
