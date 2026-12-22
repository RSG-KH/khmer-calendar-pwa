// Start the PWA locally, then run node tests/event-editor-browser.mjs [URL].
// Exercise both editor paths in Chromium, including the native input used on iOS.
import assert from 'node:assert/strict';
import { withBrowser } from './browser-helpers.mjs';

function checkEditor(native, language) {
  const find = selector => document.querySelector(selector);
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const events = () => JSON.parse(localStorage.getItem('khmer_calendar_custom_events'));
  const allDay = () => find('#ev-all-day');
  const time = () => find('#ev-time');
  const zone = () => find('#ev-zone-menu [aria-checked="true"]').dataset.value;
  const choose = value => {
    find('#ev-zone').click();
    const option = find('#ev-zone-menu [data-value="' + value + '"]');
    const bounds = option.getBoundingClientRect();
    check(bounds.width > 0 && bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
      'Zone option must fit on screen');
    option.click();
    check(zone() === value && document.activeElement === find('#ev-zone'), 'Selection or focus was lost');
  };
  const save = () => find('.btn-form-save').click();
  const edit = title => {
    const row = [...document.querySelectorAll('.event-row-card')].find(item => item.innerText.includes(title));
    row.click();
    find('.btn-ev-edit').click();
  };
  function mode(untimed, draft) {
    check(allDay().checked === untimed && time().disabled === untimed, 'Wrong switch or input state');
    check(find('#ev-time-field').hidden === untimed && find('.event-time-zone').hidden === untimed, 'Wrong time controls');
    check(time().value === draft, 'Expected time ' + draft + ', got ' + time().value);
    check(time().type === (native ? 'time' : 'hidden'), 'Wrong time picker');
    if (native) check(time().required !== untimed, 'Native time must be required while timed');
    const form = find('#custom-event-form');
    check(form.scrollWidth <= form.clientWidth + 1, 'Editor overflows horizontally');
  }
  find('.nav-tab[data-page="1"]').click();
  find('[data-filter="4"]').click();
  find('.btn-fab-add').click();
  mode(false, '09:00');
  check(zone() === 'cambodia', 'New event ignored Today follows');
  check(find('#ev-zone-value').textContent === (language === 'km' ? 'កម្ពុជា (UTC+7)' : 'Cambodia (UTC+7)'), 'Wrong zone label');
  check(allDay().labels[0].textContent.trim() === (language === 'km' ? 'ពេញមួយថ្ងៃ' : 'All day'), 'Wrong switch label');
  find('#ev-title').value = 'Breakfast';
  save();
  check(events()[1]?.time === '09:00' && events()[1].instant.endsWith('T02:00:00.000Z'), 'Default time was not saved');

  edit('Breakfast');
  const originalDate = find('#ev-date').value;
  choose('local');
  allDay().click();
  allDay().click();
  check(zone() === 'local' && find('#ev-date').value === originalDate && time().value === '09:00', 'Zone switch changed wall time or reset the draft');
  save();
  check(events()[1].sourceTimeZone === 'Pacific/Honolulu' && events()[1].instant === originalDate + 'T19:00:00.000Z',
    'Zone-only edit did not change the instant');
  edit('Breakfast');
  check(zone() === 'local' && find('#ev-date').value === originalDate && time().value === '09:00',
    'Reopening edited the displayed time instead of the selected zone');
  choose('cambodia');
  if (native) {
    time().value = '';
    time().dispatchEvent(new Event('input'));
    save();
    check(find('#custom-event-form') && events()[1].time === '09:00', 'Clearing native time saved an all-day event');
    time().value = '13:25';
    time().dispatchEvent(new Event('change'));
  } else {
    check(!find('.custom-time-field [data-value=""]'), 'Blank time option in a timed event');
    ['13', '25'].forEach((value, i) => {
      const field = document.querySelectorAll('.custom-time-field .settings-picker')[i];
      field.querySelector('.settings-select').click();
      field.querySelector('[data-value="' + value + '"]').click();
    });
  }
  allDay().click();
  mode(true, '13:25');
  allDay().click();
  mode(false, '13:25');
  save();
  check(events()[1].time === '13:25', 'Draft time lost');
  edit('Breakfast');
  allDay().click();
  save();
  check(!events()[1].time && !events()[1].instant && !events()[1].sourceTimeZone, 'Time leaked into an all-day event');
  edit('Breakfast');
  mode(true, '09:00');
  find('.btn-form-cancel').click();

  const original = events()[0];
  edit(original.title);
  mode(true, '09:00');
  save();
  check(JSON.stringify(events()[0]) === JSON.stringify(original), 'Changed untouched all-day series');
  edit(original.title);
  allDay().click();
  mode(false, '09:00');
  save();
  const timed = events()[0];
  check(timed.time === '09:00' && timed.instant === original.date + 'T02:00:00.000Z' &&
    timed.repeat.timeZone === 'Asia/Phnom_Penh', 'New time did not use the active calendar zone');
  edit(original.title);
  choose('local');
  save();
  check(events()[0].repeat.timeZone === 'Pacific/Honolulu' && events()[0].repeat.until === original.repeat.until &&
    events()[0].instant === original.date + 'T19:00:00.000Z', 'Series switch lost its schedule');

  const before = JSON.stringify(events());
  edit('Breakfast');
  allDay().click();
  choose('local');
  find('#ev-date').value = '2200-12-31';
  find('#ev-date').dispatchEvent(new Event('input'));
  save();
  const message = language === 'km' ? '១៨០០–២២០០' : '1800–2200';
  check(find('#custom-event-form .form-error')?.textContent.includes(message), 'Missing calendar range warning');
  check(JSON.stringify(events()) === before, 'Out-of-range edit overwrote the original');
  choose('cambodia');
  save();
  check(events()[1].date === '2200-12-31', 'A visible boundary event should save');
}

await withBrowser(process.argv[2] ?? 'http://127.0.0.1:5173/', async ({ call, evaluate, load }) => {
  await call('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
  await call('Emulation.setTimezoneOverride', { timezoneId: 'Pacific/Honolulu' });
  await load();
  const year = await evaluate('new Intl.DateTimeFormat("en",{year:"numeric",timeZone:"Asia/Phnom_Penh"}).format(new Date())');
  const series = { id: 'custom_series', title: 'Family day', date: year + '-06-01', notes: 'Holiday',
    repeat: { frequency: 'weekly', until: year + '-06-08', timeZone: 'Pacific/Honolulu' } };
  for (const native of [false, true]) for (const language of ['en', 'km']) {
    console.log(language, native ? 'native' : 'custom');
    await call('Emulation.setDeviceMetricsOverride', { width: native ? 360 : 320, height: 740, deviceScaleFactor: 1, mobile: true });
    await call('Emulation.setUserAgentOverride', { userAgent: native ? 'Mozilla/5.0 (iPhone)' : 'Mozilla/5.0 (Android Mobile)' });
    const settings = { language, fontScale: native ? 1.3 : 1.5, todayTimeZone: 'cambodia' };
    await evaluate("localStorage.setItem('khmer_calendar_settings'," + JSON.stringify(JSON.stringify(settings)) + ')');
    await evaluate("localStorage.setItem('khmer_calendar_custom_events'," + JSON.stringify(JSON.stringify([series])) + ')');
    await load();
    await evaluate('(' + checkEditor + ')(' + native + ',' + JSON.stringify(language) + ')');
  }

  console.log('Changing the device time zone mid-edit');
  await call('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Brussels' });
  await evaluate(`
    localStorage.setItem('khmer_calendar_settings', JSON.stringify({language: 'en', todayTimeZone: 'local'}));
    localStorage.removeItem('khmer_calendar_custom_events');
  `);
  await load();
  await evaluate(`
    document.querySelector('.nav-tab[data-page="1"]').click();
    document.querySelector('.btn-fab-add').click();
    document.querySelector('#ev-title').value = 'Travel';
    document.querySelector('#ev-date').value = '2026-12-24';
    document.querySelector('#ev-time').value = '13:25';
    document.querySelector('#ev-time').dispatchEvent(new Event('change'));
    document.querySelector('#ev-notes').value = 'Boarding';
  `);
  await call('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
  await evaluate("window.dispatchEvent(new Event('focus'))");
  assert.equal(await evaluate("document.querySelector('#ev-zone-value').textContent"), 'Europe/Brussels (UTC+1)');
  const saved = await evaluate(`
    document.querySelector('#ev-all-day').click();
    document.querySelector('#ev-all-day').click();
    document.querySelector('.btn-form-save').click();
    JSON.parse(localStorage.getItem('khmer_calendar_custom_events'))[0];
  `);
  assert.equal(saved.instant, '2026-12-24T12:25:00.000Z');
  assert.equal(saved.time, '13:25');
  assert.equal(saved.notes, 'Boarding');
  assert.equal(saved.sourceTimeZone, 'Europe/Brussels');
  await evaluate(`
    document.querySelector('.btn-fab-add').click();
    document.querySelector('#ev-title').value = 'Holiday';
    document.querySelector('#ev-date').value = '2026-12-31';
    document.querySelector('#ev-date').dispatchEvent(new Event('change'));
  `);
  assert.equal(await evaluate("document.querySelector('#ev-zone-value').textContent"), 'Local (UTC-5)');
  await evaluate("document.querySelector('#ev-all-day').click()");
  await call('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Phnom_Penh' });
  const allDay = await evaluate(`
    window.dispatchEvent(new Event('focus'));
    document.querySelector('.btn-form-save').click();
    JSON.parse(localStorage.getItem('khmer_calendar_custom_events'))[1];
  `);
  assert.equal(allDay.date, '2026-12-31');
  assert.equal(allDay.time, undefined);
  assert.equal(allDay.instant, undefined);

  console.log('Editing a 0.17.1 appointment with no saved zone');
  const legacy = { id: 'legacy', title: 'Family call', date: year + '-05-31', time: '23:30',
    instant: year + '-06-01T04:30:00.000Z', remind: true };
  const records = JSON.stringify([legacy, series, allDay]);
  await evaluate("localStorage.setItem('khmer_calendar_custom_events'," + JSON.stringify(records) + ')');
  await load();
  assert.equal(await evaluate("localStorage.getItem('khmer_calendar_custom_events')"), records);
  const edited = await evaluate(`
    document.querySelector('.nav-tab[data-page="1"]').click();
    document.querySelector('[data-filter="4"]').click();
    [...document.querySelectorAll('.event-row-card')].find(row => row.innerText.includes('Family call')).click();
    document.querySelector('.btn-ev-edit').click();
    document.querySelector('#ev-title').value = 'Renamed call';
    document.querySelector('.btn-form-save').click();
    JSON.parse(localStorage.getItem('khmer_calendar_custom_events'));
  `);
  assert.deepEqual(edited, [
    { ...legacy, title: 'Renamed call', date: year + '-06-01', time: '11:30' }, series, allDay
  ]);

  console.log('Selecting Local after a time zone change');
  await call('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
  await evaluate(`
    localStorage.setItem('khmer_calendar_settings', JSON.stringify({language: 'en', todayTimeZone: 'cambodia'}));
    localStorage.removeItem('khmer_calendar_custom_events');
  `);
  await load();
  await evaluate(`
    document.querySelector('.nav-tab[data-page="1"]').click();
    document.querySelector('.btn-fab-add').click();
    document.querySelector('#ev-title').value = 'Travel';
    document.querySelector('#ev-date').value = '2027-01-15';
    document.querySelector('#ev-date').dispatchEvent(new Event('input'));
  `);
  await call('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
  const selected = await evaluate(`
    document.querySelector('#ev-zone').click();
    document.querySelector('#ev-zone-menu [data-value="local"]').click();
    document.querySelector('.btn-form-save').click();
    JSON.parse(localStorage.getItem('khmer_calendar_custom_events'))[0];
  `);
  assert.equal(selected.sourceTimeZone, 'America/Los_Angeles');
  assert.equal(selected.instant, '2027-01-15T17:00:00.000Z');

  console.log('Saving a series that starts outside the display range');
  await evaluate(`
    localStorage.setItem('khmer_calendar_settings', JSON.stringify({language: 'en', todayTimeZone: 'local'}));
    localStorage.removeItem('khmer_calendar_custom_events');
  `);
  await load();
  await evaluate(`
    document.querySelector('.nav-tab[data-page="1"]').click();
    document.querySelector('.btn-fab-add').click();
    document.querySelector('#ev-title').value = 'Boundary';
    document.querySelector('#ev-zone').click();
    document.querySelector('#ev-zone-menu [data-value="cambodia"]').click();
    document.querySelector('#ev-date').value = '1800-01-01';
    document.querySelector('#ev-date').dispatchEvent(new Event('input'));
    document.querySelector('[data-repeat="weekly"]').click();
    document.querySelector('#ev-repeat-end').value = '1800-01-07';
    document.querySelector('#ev-repeat-end').dispatchEvent(new Event('input'));
    document.querySelector('.btn-form-save').click();
  `);
  assert.equal(await evaluate("localStorage.getItem('khmer_calendar_custom_events')"), null);
  assert.match(await evaluate("document.querySelector('#custom-event-form .form-error').textContent"), /1800–2200/);
  const first = await evaluate(`
    document.querySelector('#ev-repeat-end').value = '1800-01-08';
    document.querySelector('#ev-repeat-end').dispatchEvent(new Event('input'));
    document.querySelector('.btn-form-save').click();
    JSON.parse(localStorage.getItem('khmer_calendar_custom_events'))[0];
  `);
  assert.equal(first.date, '1800-01-01');
  assert.equal(first.repeat.until, '1800-01-08');
});
