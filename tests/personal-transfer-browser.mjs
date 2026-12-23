// Start the PWA locally, then run node tests/personal-transfer-browser.mjs [URL].
// Optional TRANSFER_SCREENSHOTS directory and ANDROID_QA_ICS (two synthetic timed events).
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withBrowser } from './browser-helpers.mjs';

const url = process.argv[2] || 'http://127.0.0.1:5173/';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname));
const screenshots = process.env.TRANSFER_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });

async function check(language, dir) {
  const km = language === 'km';
  await withBrowser(url, async ({ call, evaluate, load }) => {
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await call('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
    await load();
    const settings = { language, fontScale: km ? 1.3 : 1.1, theme: km ? 'dark' : 'light', todayTimeZone: 'cambodia' };
    await evaluate('localStorage.setItem("khmer_calendar_settings", ' + JSON.stringify(JSON.stringify(settings)) + ')');
    await load();
    const year = await evaluate('Number(new Intl.DateTimeFormat("en",{year:"numeric",timeZone:"Asia/Phnom_Penh"}).format(new Date()))');
    const events = () => evaluate('JSON.parse(localStorage.getItem("khmer_calendar_custom_events") || "[]")');
    const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
    async function tap(selector) {
      const { x, y } = await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const box = el.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      })()`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      }
    }
    async function capture(name) {
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
      if (!screenshots) return;
      await evaluate('document.fonts.ready.then(() => true)');
      await delay(260);
      const { data } = await call('Page.captureScreenshot');
      await writeFile(path.join(screenshots, language + '-' + name + '.png'), Buffer.from(data, 'base64'));
    }
    async function pick(file) {
      const { root } = await call('DOM.getDocument');
      const { nodeId } = await call('DOM.querySelector', { nodeId: root.nodeId, selector: '#personal-import-file' });
      await call('DOM.setFileInputFiles', { nodeId, files: [path.resolve(file)] });
      for (let i = 0; i < 80; i++) {
        const text = await evaluate('document.querySelector(".transfer-dialog")?.innerText');
        if (text) return text;
        await delay(50);
      }
      assert.fail('Import did not show a preview or error');
    }
    async function download(pattern) {
      for (let i = 0; i < 100; i++) {
        const files = await readdir(dir);
        const file = files.find(name => pattern.test(name));
        // Chrome on Windows can update the timestamp after the final filename
        // appears. Selecting it mid-update invalidates the browser's File snapshot.
        if (file && !files.some(name => name.endsWith('.crdownload'))) {
          const target = path.join(dir, file);
          const before = await stat(target);
          if (before.size > 0) {
            await delay(150);
            const after = await stat(target);
            if (before.size === after.size && before.mtimeMs === after.mtimeMs) return target;
          }
        }
        await delay(50);
      }
      assert.fail('Missing download ' + pattern);
    }
    await tap('.nav-tab[data-page="2"]');
    await tap('[data-settings-page="transfer"]');
    const description = await evaluate('document.querySelector("#personal-export").previousElementSibling.textContent');
    assert.match(description, km ? /ទិន្នន័យធំត្រូវបានរក្សាទុកជា \.zip/ : /Large exports use \.zip/);
    assert.doesNotMatch(description, /09:00/);
    await capture('settings');
    await click('#personal-export');
    assert.match(await evaluate('document.querySelector(".transfer-dialog").innerText'), km ? /គ្មាន/ : /No personal/);
    await click('.transfer-close');

    const fixture = path.join(dir, 'sample.ics');
    // The first Brussels occurrence is shifted by the spring clock change.
    await writeFile(fixture, ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', 'BEGIN:VEVENT',
      'UID:46d91f0b-1a9f-471b-a1f5-1f54f1d485de@com.rsgkh.calendar', 'DTSTAMP:20260101T000000Z',
      'SUMMARY:Shift', 'DTSTART;TZID=Europe/Brussels:20270328T023000',
      'RRULE:FREQ=WEEKLY;UNTIL=20270411T003000Z', 'RDATE:20270328T013000Z',
      'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
    const gap = await pick(fixture);
    assert.match(gap, km ? /លើកដំបូង · ២៨ មីនា ២០២៧ · 03:30/ : /First occurrence · Mar 28, 2027 · 03:30/);
    assert.match(gap, km ? /ម៉ោងធម្មតា · 02:30/ : /Usual time · 02:30/);
    await capture('shifted-start');
    await click('.transfer-close');

    // An older Android restore carries Mexico City's former UTC−05 summer rules.
    await writeFile(fixture, ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RSG-KH//Khmer Calendar//EN',
      'CALSCALE:GREGORIAN', 'BEGIN:VTIMEZONE', 'TZID:America/Mexico_City', 'BEGIN:DAYLIGHT',
      'DTSTART:20270629T000000', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0500', 'END:DAYLIGHT', 'END:VTIMEZONE',
      'BEGIN:VEVENT', 'UID:a45ea2a0-270d-46ec-82c8-b5d43eb3146d@com.rsgkh.calendar', 'DTSTAMP:20261222T022405Z',
      'DTSTART;TZID=America/Mexico_City:20270701T090000', 'SUMMARY:Mexico weekly', 'RRULE:FREQ=WEEKLY;UNTIL=20270715T140000Z',
      'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
    const conflict = await pick(fixture);
    const zoneWarning = km ? /ច្បាប់តំបន់ម៉ោងខុសគ្នា/ : /different time zone rules/;
    assert.match(conflict, zoneWarning);
    assert.match(conflict, km ? /១៥ កក្កដា ២០២៧/ : /Jul 15, 2027/);
    assert.doesNotMatch(conflict, km ? /ម៉ោងធម្មតា/ : /Usual time/);
    await capture('zone-conflict');
    await click('.transfer-close');

    const entry = (id, start, title, extras) => ['BEGIN:VEVENT', 'UID:' + id + '@example.org', 'DTSTART' + start,
      'SUMMARY:' + title, ...extras, 'END:VEVENT'];
    await writeFile(fixture, ['BEGIN:VCALENDAR', 'VERSION:2.0',
      ...entry(1, ';VALUE=DATE:' + year + '0908', 'Family day', ['DESCRIPTION:Bring flowers']),
      ...entry(2, ';TZID=Asia/Phnom_Penh:' + year + '1103T080000', 'ប្រជុំ', ['RRULE:FREQ=WEEKLY;COUNT=3',
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'DESCRIPTION:Meeting', 'END:VALARM']),
      ...entry(3, ':' + year + '1201T100000Z', 'Unsupported', ['RRULE:FREQ=MONTHLY']),
      'END:VCALENDAR', ''].join('\r\n'));
    const preview = await pick(fixture);
    assert.doesNotMatch(preview, zoneWarning);
    assert.match(preview, km ? /មិនគាំទ្រ · ១/ : /Unsupported · 1/);
    assert.equal((await events()).length, 0);
    await capture('preview');
    await click('#personal-import-confirm');
    const imported = await events();
    assert.equal(imported.length, 2);
    assert.equal(imported.find(e => e.title === 'ប្រជុំ').repeat.frequency, 'weekly');
    await capture('imported');
    await click('.transfer-close');
    await click('#personal-export');
    const backup = await download(/^personal-events-.*\.ics$/);
    const text = await readFile(backup, 'utf8');
    assert.equal(text.match(/BEGIN:VEVENT/g)?.length, 2);
    assert.match(text, /DESCRIPTION:Bring flowers/);
    assert.ok(text.includes('DTSTART;VALUE=DATE:' + year + '0908\r\n'));
    assert.equal((await events()).find(e => e.title === 'Family day').time, undefined);
    assert.match(text, /SUMMARY:ប្រជុំ/);
    assert.doesNotMatch(text, /VALARM|Unsupported|X-KHMER-ALL-DAY/);
    await capture('exported');
    await click('.transfer-close');
    assert.match(await pick(backup), km ? /ស្ទួន · ២/ : /Duplicates skipped · 2/);
    assert.equal(await evaluate('!!document.querySelector("#personal-import-confirm")'), false);
    await capture('duplicates');
    await click('.transfer-close');

    if (process.env.ANDROID_QA_ICS) {
      await pick(process.env.ANDROID_QA_ICS);
      await capture('android-preview');
      await click('#personal-import-confirm');
      const added = (await events()).slice(imported.length);
      assert.equal(added.length, 2);
      assert.ok(added.every(e => e.instant && e.notes));
      assert.ok(added.some(e => e.notes.includes('សាកល្បង')));
      await click('.transfer-close');
    }
    // Never open a native share target, even on hosts supporting Web Share.
    await evaluate('Object.defineProperty(navigator, "share", {value: undefined}); true');
    await click('.nav-tab[data-page="1"]');
    await click('[data-filter="4"]');
    const open = async title => {
      await evaluate('[...document.querySelectorAll(".event-row-card")].find(e=>e.innerText.includes(' + JSON.stringify(title) +
        ')).click()');
      if (title === 'Family day') await capture('details');
      await click('.btn-ev-share');
    };
    await open('Family day');
    await capture('share');
    await click('#download-event');
    async function readShare() {
      const file = await download(/^event\.ics$/);
      const data = await readFile(file, 'utf8');
      await unlink(file);
      return data;
    }
    const single = await readShare();
    assert.ok(single.includes('DTSTART;VALUE=DATE:' + year + '0908\r\n'));
    assert.match(single, /DESCRIPTION:Bring flowers/);
    assert.doesNotMatch(single, /ប្រជុំ|X-KHMER-ALL-DAY/);
    await click('.btn-ev-close');
    await open('ប្រជុំ');
    await capture('series');
    await click('#share-occurrence');
    const occurrence = await readShare();
    assert.match(occurrence, /SUMMARY:ប្រជុំ/);
    assert.doesNotMatch(occurrence, /RRULE/);
    await click('.btn-ev-share');
    await click('#share-series');
    assert.match(await readShare(), /RRULE:FREQ=WEEKLY/);
    await click('.btn-ev-close');

    // Cross the single-file threshold, then restore from the browser's real ZIP download.
    await click('.nav-tab[data-page="2"]');
    await click('[data-settings-page="transfer"]');
    await evaluate(`localStorage.setItem("khmer_calendar_custom_events", JSON.stringify(Array.from({ length: 2001 },
      (_, i) => ({ id: 'bulk-' + i, title: 'Meeting ' + i, date: '${year}-09-20' }))))`);
    await click('#personal-export');
    const archive = await download(/^personal-events-.*\.zip$/);
    await click('.transfer-close');
    await evaluate('localStorage.removeItem("khmer_calendar_custom_events")');
    await pick(archive);
    const visible = () => evaluate('document.querySelectorAll(".transfer-list li").length');
    assert.equal(await visible(), 40);
    await click('.transfer-more');
    assert.equal(await visible(), 80);
    await evaluate(`(() => {
      const more = document.querySelector('.transfer-more');
      more.focus();
      for (let i = 0; i < 50 && !more.hidden; i++) more.click();
    })()`);
    assert.equal(await visible(), 2001);
    assert.ok(await evaluate('document.activeElement.matches(".transfer-body")'));
    await click('#personal-import-confirm');
    assert.equal((await events()).length, 2001);
    await click('.transfer-close');
    await evaluate(`localStorage.setItem("khmer_calendar_custom_events", JSON.stringify(Array.from({ length: 33 },
      (_, i) => ({ id: 'daily-' + i, title: 'Daily ' + i, date: '2026-01-01',
        repeat: { frequency: 'days', interval: 1, until: '2026-12-31', timeZone: 'UTC' } }))))`);
    await click('#personal-export');
    assert.match(await evaluate('document.querySelector(".transfer-dialog").innerText'),
      km ? /សូមកុំលុបទិន្នន័យដើម/ : /Keep your original data/);
    await click('.transfer-close');

    const conflicting = ['School', 'Dinner'].map(title => ({ id: 'same', title, date: year + '-01-01' }));
    await evaluate('localStorage.setItem("khmer_calendar_custom_events", ' + JSON.stringify(JSON.stringify(conflicting)) + ')');
    await click('#personal-export');
    assert.match(await evaluate('document.querySelector(".transfer-dialog").innerText'),
      km ? /លេខសម្គាល់ដូចគ្នា/ : /share the same ID/);
    assert.deepEqual(await events(), conflicting);
    await click('.transfer-close');

    // A folded SUMMARY can contain many explicit newlines within the 120-character limit.
    const title = Array.from({ length: 30 }, (_, i) => String(i + 1)).join('\n');
    const escaped = title.replaceAll('\n', '\\n');
    await writeFile(fixture, ['BEGIN:VCALENDAR', 'VERSION:2.0',
      ...entry(4, ';VALUE=DATE:' + year + '0908', escaped.slice(0, 60), [' ' + escaped.slice(60), 'DESCRIPTION:Bring flowers']),
      'END:VCALENDAR', ''].join('\r\n'));
    await call('Emulation.setDeviceMetricsOverride', {
      width: km ? 640 : 360, height: km ? 320 : 640, deviceScaleFactor: 1, mobile: true
    });
    const smallScreen = { ...settings, fontScale: km ? 1.5 : 1, showCopyButtons: km };
    await evaluate('localStorage.setItem("khmer_calendar_settings", ' + JSON.stringify(JSON.stringify(smallScreen)) + ')');
    await evaluate('localStorage.removeItem("khmer_calendar_custom_events")');
    await load();
    await evaluate('Object.defineProperty(navigator, "share", {value: undefined}); true');
    await click('.nav-tab[data-page="2"]');
    await click('[data-settings-page="transfer"]');
    await pick(fixture);
    await click('#personal-import-confirm');
    assert.equal((await events())[0].title, title);
    await click('.transfer-close');
    await click('.nav-tab[data-page="1"]');
    await click('[data-filter="4"]');
    await click('.event-row-card');
    await evaluate('document.fonts.ready.then(() => true)');
    const actions = () => evaluate(`['.btn-ev-delete', '.btn-ev-edit', '.btn-ev-close'].map(selector => {
      const button = document.querySelector(selector);
      const box = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) ? box.y : null;
    })`);
    const initial = await actions();
    assert.ok(initial.every(y => y !== null), 'All event actions must be visible and tappable');
    assert.equal(await evaluate('document.querySelector(".event-detail-title").textContent'), title);
    assert.ok(await evaluate(`(() => {
      const title = document.querySelector('.event-detail-title');
      const body = document.querySelector('.event-detail-content');
      title.scrollTop = title.scrollHeight;
      return title.scrollTop > 0 && title.scrollTop + title.clientHeight >= title.scrollHeight - 1 &&
        body.clientHeight > 0 && body.innerText.includes('Bring flowers');
    })()`));
    await capture('long-title');
    await tap('.btn-ev-share');
    assert.ok(await evaluate('!!document.querySelector("#download-event")'));
    await click('.transfer-close');
    assert.deepEqual(await actions(), initial);
    await tap('.btn-ev-close');
    assert.ok(await evaluate('!document.querySelector(".event-detail-dialog")'));
    console.log(language + ' personal .ics and ZIP import/export, long titles, duplicates and sharing fallback passed');
  });
}

for (const language of ['en', 'km']) {
  const dir = await mkdtemp(path.join(tmpdir(), 'khmer-transfer-'));
  try { await check(language, dir); }
  finally {
    const folder = await realpath(dir);
    assert.equal(path.dirname(folder), await realpath(tmpdir()));
    assert.ok(path.basename(folder).startsWith('khmer-transfer-'));
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}
