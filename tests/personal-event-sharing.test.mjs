import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { bindEventSharing, renderTransfer } = await server.ssrLoadModule('/src/ui/PersonalEventTransfer.ts');
const settings = { language: 'en', todayTimeZone: 'cambodia' };
const base = { id: 'one', title: 'Meeting <img>', date: '2026-01-03', notes: 'Private note' };

function fixture(events = []) {
  class Element extends EventTarget {
    classes = new Set();
    classList = { contains: c => this.classes.has(c), add: c => this.classes.add(c), remove: c => this.classes.delete(c), toggle() {} };
    children = new Map();
    style = { setProperty() {}, removeProperty() {} };
    setAttribute() {}
    removeAttribute() {}
    get innerHTML() { return this.html ?? ''; }
    set innerHTML(html) { this.html = html; this.children.clear(); }
    insertAdjacentHTML(_, html) { this.innerHTML += html; }
    querySelector(selector) {
      const key = selector.slice(1);
      if (!this.innerHTML.includes(key)) return null;
      if (!this.children.has(key)) this.children.set(key, new Element());
      return this.children.get(key);
    }
    replaceChildren() { this.innerHTML = ''; }
    click() { this.dispatchEvent(new Event('click')); }
    focus() { document.activeElement = this; }
    remove() { this.isConnected = false; }
  }
  const parent = new Element();
  parent.innerHTML = '<button class="btn-ev-share"></button>';
  const app = new Element();
  const shared = [];
  let overlay;
  const body = { append(el) { overlay = el; el.isConnected = true; } };
  globalThis.HTMLElement = Element;
  globalThis.document = Object.assign(new EventTarget(), { body, createElement: () => new Element(),
    getElementById: () => app, querySelectorAll: () => [], querySelector: () => null });
  globalThis.window = Object.assign(new EventTarget(), { innerHeight: 900, innerWidth: 400 });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    canShare: () => true, share: async ({ files }) => shared.push(...files)
  } });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => key === 'khmer_calendar_custom_events' ? JSON.stringify(events) : null,
    setItem: (_, value) => { events = JSON.parse(value); }
  } });
  return { parent, shared, get events() { return events; }, get sheet() { return overlay?.isConnected ? overlay : null; },
    open(event, km = false) {
      bindEventSharing(parent, { ...event, kind: 'CUSTOM', titleEn: event.title, titleKm: event.title }, settings, km);
      parent.querySelector('.btn-ev-share').click();
    } };
}

test('sharing asks before including notes and sends only the selected event', async () => {
  const ui = fixture([base, { ...base, id: 'two', title: 'Unrelated' }]);
  ui.open(base);
  assert.match(ui.sheet.innerHTML, /includes your notes/);
  assert.match(ui.sheet.innerHTML, /Meeting &lt;img&gt;/);
  assert.equal(ui.parent.inert, true);
  assert.equal(ui.shared.length, 0);
  ui.sheet.querySelector('#share-event').click();
  assert.equal(ui.parent.inert, false);
  assert.equal(ui.shared.length, 1);
  assert.equal(ui.shared[0].name, 'event.ics');
  const content = await ui.shared[0].text();
  assert.match(content, /DESCRIPTION:Private note/);
  assert.doesNotMatch(content, /Unrelated/);
});

test('one damaged record does not prevent sharing a different personal event', async () => {
  const ui = fixture([null, { id: 'broken', title: 'Unrelated', date: 'invalid' }, base]);
  ui.open(base);
  assert.ok(ui.sheet.querySelector('#share-event'));
  ui.sheet.querySelector('#share-event').click();
  assert.equal(ui.shared.length, 1);
  const file = await ui.shared[0].text();
  assert.match(file, /SUMMARY:Meeting <img>/);
  assert.doesNotMatch(file, /Unrelated/);
});

test('a damaged or ambiguous selected event cannot be shared', () => {
  for (const events of [[{ ...base, date: 'invalid' }], [base, { ...base, title: 'Other' }]]) {
    const ui = fixture(events);
    ui.open(base);
    assert.equal(ui.shared.length, 0);
    assert.doesNotMatch(ui.sheet.innerHTML, /id="share-event"|Private note/);
  }
});

test('a stale event cannot expose another tab’s new notes', () => {
  const ui = fixture([{ ...base, notes: 'Changed after opening' }]);
  ui.open(base);
  assert.match(ui.sheet.innerHTML, /event changed/);
  assert.doesNotMatch(ui.sheet.innerHTML, /Changed after opening|id="share-event"/);
  assert.equal(ui.shared.length, 0);
});

test('share occurrence and share series use different dates and recurrence rules', async () => {
  const series = { ...base, repeat: { frequency: 'weekly', until: '2026-01-31', timeZone: 'UTC' } };
  for (const [action, date] of [['occurrence', '20260110'], ['series', '20260103']]) {
    const ui = fixture([series]);
    ui.open({ ...series, id: 'one@2026-01-10', date: '2026-01-10', seriesId: 'one' });
    assert.equal(ui.shared.length, 0);
    ui.sheet.querySelector('#share-' + action).click();
    const content = await ui.shared[0].text();
    assert.ok(content.includes((action === 'series' ? 'DTSTART;TZID=Asia/Phnom_Penh:' : 'DTSTART:') + date + 'T090000'));
    assert.doesNotMatch(content, /DTSTART;VALUE=DATE:/);
    assert.equal(content.includes('RRULE:FREQ=WEEKLY'), action === 'series');
  }
});

test('cancelled shares stay cancelled, unsupported file sharing offers a localized download', async () => {
  const ui = fixture([base]);
  navigator.share = async () => { throw new DOMException('Cancelled', 'AbortError'); };
  ui.open(base);
  ui.sheet.querySelector('#share-event').click();
  await setImmediate();
  assert.equal(ui.sheet, null);
  const km = fixture([base]);
  navigator.canShare = () => false;
  km.open(base, true);
  assert.match(km.sheet.innerHTML, /ទាញយក .ics/);
  assert.ok(km.sheet.querySelector('#download-event'));
  km.sheet.querySelector('.transfer-close').click();
  assert.equal(km.parent.inert, false);
  assert.equal(km.shared.length, 0);
});

function startImport() {
  const ui = fixture();
  const dispose = renderTransfer(ui.parent, settings);
  const input = ui.parent.querySelector('#personal-import-file');
  const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:new@example.org\r\nDTSTART:20270107T061500Z\r\nSUMMARY:Meeting <img>\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  input.files = [new File([ics], 'calendar.ics')];
  input.dispatchEvent(new Event('change'));
  return { ui, dispose };
}

test('the preview escapes event names and writes only on confirmation', async () => {
  const { ui, dispose } = startImport();
  await setImmediate();
  assert.equal(ui.events.length, 0);
  assert.match(ui.sheet.querySelector('.transfer-list').innerHTML, /Meeting &lt;img&gt;/);
  ui.sheet.querySelector('#personal-import-confirm').click();
  assert.equal(ui.events.length, 1);
  assert.equal(ui.events[0].title, 'Meeting <img>');
  assert.match(ui.sheet.innerHTML, /1 event imported/);
  dispose();
  assert.equal(ui.sheet, null);
});

test('leaving the page while an import is being read prevents a stale preview', async () => {
  const { ui, dispose } = startImport();
  dispose();
  await setImmediate();
  assert.equal(ui.events.length, 0);
  assert.equal(ui.sheet, null);
});
