// Start the PWA locally, then run node tests/settings-pages-browser.mjs [URL].
import { withBrowser } from './browser-helpers.mjs';

async function checkPages({ language, fontScale, phone }) {
  const root = document.documentElement;
  root.toggleAttribute('data-phone', phone);
  const find = selector => document.querySelector(selector);
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  async function until(condition, message) {
    const end = performance.now() + 3000;
    do {
      await frame();
      if (condition()) return;
    } while (performance.now() < end);
    throw new Error(message);
  }
  const screen = () => find('#screen-container');
  const settingsTab = () => [...document.querySelectorAll('button[data-page="2"]')].find(el => el.getClientRects().length);
  const toggle = key => find('[data-setting="' + key + '"]');
  function checkLayout() {
    const container = find('.settings-container');
    check(settingsTab().classList.contains('active'), 'Left the Settings tab');
    check(screen().scrollWidth <= screen().clientWidth + 1 && container.scrollWidth <= container.clientWidth + 1,
      'Horizontal overflow on ' + (find('.settings-header')?.innerText || 'menu'));
    check(!/notifications?|ការជូនដំណឹង/i.test(container.innerText), 'Native notification controls on the web');
  }

  settingsTab().click();
  await document.fonts.ready;
  checkLayout();
  check(find('[data-lang="' + language + '"].active') && find('#font-scale-value').innerText === Math.round(fontScale * 100) + '%', 'Incorrect profile');
  check(find('#today-zone') && find('.about-card') && toggle('headerBackground'), 'Missing home settings');
  check([...document.querySelectorAll('[data-settings-page]')].map(el => el.dataset.settingsPage).join() === 'calendar,astrology,transfer', 'Incorrect categories');

  async function open(page) {
    const key = '[data-settings-page="' + page + '"]';
    const button = find(key);
    button.scrollIntoView({ block: 'center', behavior: 'instant' });
    const saved = screen().scrollTop;
    button.click();
    await frame();
    checkLayout();
    check(find('.settings-header h1').innerText === button.querySelector('.settings-title').textContent, 'Wrong category title');
    check(screen().scrollTop === 0 && document.activeElement === find('.settings-back'), 'Incorrect initial category position or focus');
    return async () => {
      await until(() => find(key), 'Did not return from ' + page);
      await frame();
      check(Math.abs(screen().scrollTop - saved) <= 1, 'Lost menu position after ' + page);
      check(document.activeElement === find(key), 'Lost menu focus after ' + page);
    };
  }

  const calendarReturn = await open('calendar');
  check(toggle('showLunar') && toggle('holyDayMarkers') && toggle('showHolyDaysInEvents'), 'Missing calendar settings');
  find('.settings-back').click();
  await calendarReturn();

  const astrologyReturn = await open('astrology');
  const title = language === 'km' ? 'សសរទាំង៤ (四柱)' : 'Four Pillars (四柱)';
  check(toggle('showGanzhi').getAttribute('aria-label') === title, 'Incorrect Four Pillars label');
  function checkOptions(western, pillars) {
    check(!toggle('enableAstrologyAndZodiac') && toggle('showWesternZodiac').checked === western &&
      toggle('showGanzhi').checked === pillars, 'Incorrect switch states');
    check(Boolean(find('#rising-place')) === western && Boolean(find('#past-future-time')) === (western || pillars), 'Incorrect place or time visibility');
    check(Boolean(toggle('useEmojiForWesternZodiac')) === western && Boolean(toggle('useEmojiForGanzhiAnimals')) === pillars, 'Incorrect emoji controls');
  }
  checkOptions(true, true);
  toggle('showWesternZodiac').click();
  checkOptions(false, true);
  toggle('showGanzhi').click();
  checkOptions(false, false);
  toggle('showWesternZodiac').click();
  checkOptions(true, false);
  toggle('showGanzhi').click();
  checkOptions(true, true);
  check(!toggle('useEmojiForWesternZodiac').checked && toggle('useEmojiForGanzhiAnimals').checked, 'Lost emoji preferences');
  find('#past-future-time').click();
  await until(() => find('.modal-overlay.open'), 'Picker did not open');
  history.back();
  await until(() => !find('.modal-overlay.open'), 'Back did not dismiss picker');
  checkOptions(true, true);
  history.back();
  await astrologyReturn();

  const transferReturn = await open('transfer');
  check(document.querySelectorAll('.transfer-card').length === 2 && find('#personal-import') && find('#personal-export'), 'Missing transfer controls');
  settingsTab().click();
  await transferReturn();
}

await withBrowser(process.argv[2] ?? 'http://localhost:5173/', async ({ call, evaluate, load }) => {
  await load();
  for (const [width, height, phone] of [[320, 640, true], [844, 390, true], [800, 1280, false], [1280, 800, false]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    for (const language of ['en', 'km']) for (const fontScale of [0.8, 1.5]) {
      const settings = { language, fontScale, theme: language === 'km' ? 'dark' : 'light',
        showWesternZodiac: true, showGanzhi: true, useEmojiForWesternZodiac: false, useEmojiForGanzhiAnimals: true };
      console.log(width + 'x' + height, language, fontScale);
      await evaluate("localStorage.setItem('khmer_calendar_settings'," + JSON.stringify(JSON.stringify(settings)) + ')');
      await load();
      await evaluate('(' + checkPages + ')(' + JSON.stringify({ language, fontScale, phone }) + ')');
    }
  }
});
