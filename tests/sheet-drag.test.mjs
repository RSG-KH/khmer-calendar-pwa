import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
after(() => server.close());
const { bindSheetDrag } = await server.ssrLoadModule('/src/ui/SheetDrag.ts');
const slideOut = () => new Promise(resolve => setTimeout(resolve, 260));

function fixture({ handle = true } = {}) {
  class Node extends EventTarget {
    scrollTop = 0;
    isConnected = true;
    style = { transform: '', transition: '' };
    constructor(selector, parentElement = null) { super(); this.selector = selector; this.parentElement = parentElement; }
    closest(selectors) {
      const wanted = selectors.split(',').map(selector => selector.trim());
      for (let element = this; element; element = element.parentElement) if (wanted.includes(element.selector)) return element;
      return null;
    }
  }
  const classes = new Set(['open']);
  const overlay = Object.assign(new Node('.modal-overlay'), { classList: { contains: key => classes.has(key) } });
  const sheet = Object.assign(new Node('.modal-dialog-surface', overlay), {
    offsetHeight: 480, getBoundingClientRect: () => ({ top: 400 }), setPointerCapture() {}
  });
  const content = new Node('.date-details-content', sheet);
  const field = new Node('input', content);
  // The stylesheet draws the handle only in the portrait phone sheet layout.
  globalThis.getComputedStyle = (_, pseudo) => pseudo ? { content: handle ? '""' : 'none' } : { paddingTop: '26px' };
  let closed = 0;
  bindSheetDrag(overlay, () => { closed++; classes.delete('open'); });

  let clock = 0;
  const dispatch = (type, target, props) => {
    const event = new Event(type, { cancelable: true });
    for (const [key, value] of Object.entries({ target, timeStamp: clock, ...props })) Object.defineProperty(event, key, { value });
    overlay.dispatchEvent(event);
    return event;
  };
  /** Points are y values (x stays 200) or [x, y] pairs; the first is the touch start. */
  function swipe(target, points, { stepMs = 16, holdMs = 0 } = {}) {
    const touch = point => [Array.isArray(point) ? { clientX: point[0], clientY: point[1] } : { clientX: 200, clientY: point }];
    dispatch('touchstart', target, { touches: touch(points[0]) });
    clock += holdMs;
    let prevented = false;
    const shifts = [];
    for (const point of points.slice(1)) {
      clock += stepMs;
      prevented = dispatch('touchmove', target, { touches: touch(point) }).defaultPrevented || prevented;
      shifts.push(sheet.style.transform);
    }
    dispatch('touchend', target, { touches: [] });
    return { prevented, shifts, released: sheet.style.transform };
  }
  function mouse(target, from, to) {
    const pointer = { pointerType: 'mouse', pointerId: 1, button: 0 };
    dispatch('pointerdown', target, { ...pointer, clientY: from });
    for (const y of [(from + to) / 2, to]) { clock += 16; dispatch('pointermove', target, { ...pointer, clientY: y }); }
    dispatch('pointerup', target, { ...pointer, clientY: to });
    return sheet.style.transform;
  }
  return { sheet, content, field, swipe, mouse, closeElsewhere: () => classes.delete('open'), get closed() { return closed; } };
}

test('swiping down on content at the top follows the finger, slides the sheet out, then closes it once', async () => {
  const f = fixture();
  const result = f.swipe(f.content, [600, 620, 660, 720, 780]);
  assert.equal(result.prevented, true, 'the swipe moves the sheet instead of scrolling');
  assert.deepEqual(result.shifts, ['translateY(0px)', 'translateY(40px)', 'translateY(100px)', 'translateY(160px)']);
  assert.equal(result.released, 'translateY(100%)');
  assert.equal(f.closed, 0, 'close after the slide-out');
  await slideOut();
  assert.equal(f.closed, 1);
  assert.equal(f.sheet.style.transform, '');
  assert.equal(f.sheet.style.transition, '');
});

test('a quick flick closes; a short slow drag or an upward release settles back', async () => {
  const f = fixture();
  assert.equal(f.swipe(f.content, [600, 615, 630, 645]).released, 'translateY(100%)', 'flick');
  await slideOut();
  assert.equal(f.closed, 1);

  const g = fixture();
  assert.equal(g.swipe(g.content, [600, 615, 630, 645], { stepMs: 120 }).released, '', 'short and slow');
  assert.equal(g.swipe(g.content, [600, 620, 700, 800, 900, 860, 820, 800], { stepMs: 50 }).released, '', 'released moving up');
  await slideOut();
  assert.equal(g.closed, 0);
});

test('scrolled content, fields, sideways or upward swipes, long presses and non-sheet layouts are left alone', async () => {
  const f = fixture();
  f.content.scrollTop = 40;
  const swipes = [f.swipe(f.content, [600, 700, 800])];
  f.content.scrollTop = 0;
  swipes.push(
    f.swipe(f.field, [600, 700, 800]),
    f.swipe(f.content, [[200, 600], [260, 610], [320, 620]]),
    f.swipe(f.content, [600, 560, 500]),
    f.swipe(f.content, [600, 700, 800], { holdMs: 600 }));
  const g = fixture({ handle: false });
  swipes.push(g.swipe(g.content, [600, 700, 800]));
  for (const result of swipes) assert.deepEqual(result, { prevented: false, shifts: result.shifts.map(() => ''), released: '' });
  await slideOut();
  assert.equal(f.closed + g.closed, 0);
});

test('a mouse drags the handle strip, but not the content, where it selects text', async () => {
  const f = fixture();
  assert.equal(f.mouse(f.content, 500, 800), '');
  assert.equal(f.mouse(f.sheet, 410, 700), 'translateY(100%)');
  await slideOut();
  assert.equal(f.closed, 1);
});

test('a sheet already closed by Close, Escape or Back during the slide-out is not closed again', async () => {
  const f = fixture();
  f.swipe(f.content, [600, 620, 700, 800]);
  f.closeElsewhere();
  await slideOut();
  assert.equal(f.closed, 0);
  assert.equal(f.sheet.style.transform, '');
});
