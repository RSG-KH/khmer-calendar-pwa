/**
 * Portrait phone popups are bottom sheets with a drag handle. Swiping down on a sheet whose
 * content is at the top, or dragging its handle strip with a mouse or pen, closes it like Close,
 * Escape, Back or tapping the scrim. A short or upward release settles it back in place.
 */
const slop = 10;
const longPressMs = 500;
const flingVelocity = 0.5; // px/ms
const slideOutMs = 200; // The sheet's stylesheet transform transition.
const editable = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** The overlay's own sheet, only while the stylesheet draws its handle (portrait phones). */
function sheetFor(overlay: HTMLElement, target: EventTarget | null): HTMLElement | undefined {
  const sheet = (target as Element | null)?.closest?.<HTMLElement>('.modal-dialog-surface');
  if (!sheet || sheet.closest('.modal-overlay') !== overlay || !overlay.classList.contains('open')) return;
  const handle = getComputedStyle(sheet, '::before').content;
  return handle && handle !== 'none' && handle !== 'normal' ? sheet : undefined;
}

/** Scrolled content scrolls back up before the sheet moves. */
function atTop(target: Element, sheet: HTMLElement): boolean {
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (element.scrollTop > 0) return false;
    if (element === sheet) return true;
  }
  return false;
}

export function bindSheetDrag(overlay: HTMLElement, close: () => void): void {
  let drag: { sheet: HTMLElement; originY: number; samples: { time: number; y: number }[] } | undefined;
  let touch: { x: number; y: number; time: number; sheet: HTMLElement } | undefined;
  let closing = false;

  const start = (sheet: HTMLElement, y: number, time: number) => {
    drag = { sheet, originY: y, samples: [{ time, y }] };
    sheet.style.transition = 'none';
  };

  const follow = (y: number, time: number) => {
    if (!drag) return;
    drag.sheet.style.transform = `translateY(${Math.max(0, y - drag.originY)}px)`;
    drag.samples.push({ time, y });
    // Release velocity comes from about the last 100ms of movement.
    while (drag.samples.length > 2 && time - drag.samples[0].time > 100) drag.samples.shift();
  };

  const finish = (cancelled: boolean) => {
    if (!drag) return;
    const { sheet, originY, samples } = drag;
    drag = undefined;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const offset = last.y - originY;
    const velocity = (last.y - first.y) / Math.max(1, last.time - first.time);
    const dismiss = !cancelled && offset > 0 && (velocity > flingVelocity
      || (offset > Math.min(120, sheet.offsetHeight / 4) && velocity > -flingVelocity / 2));
    sheet.style.transition = '';
    if (!dismiss) {
      sheet.style.transform = '';
      return;
    }
    closing = true;
    sheet.style.transform = 'translateY(100%)';
    setTimeout(() => {
      closing = false;
      // Close, Escape or Back may already have closed it during the slide.
      if (overlay.classList.contains('open') && sheet.isConnected) close();
      sheet.style.transform = '';
    }, slideOutMs);
  };

  overlay.addEventListener('touchstart', event => {
    touch = undefined;
    if (drag) {
      finish(true); // A second finger cancels the drag.
      return;
    }
    if (closing || event.touches.length !== 1) return;
    const target = event.target as Element;
    const sheet = sheetFor(overlay, target);
    if (!sheet || target.closest(editable) || !atTop(target, sheet)) return;
    const point = event.touches[0];
    touch = { x: point.clientX, y: point.clientY, time: event.timeStamp, sheet };
  }, { passive: true });

  overlay.addEventListener('touchmove', event => {
    if (!touch || event.touches.length !== 1) return;
    const point = event.touches[0];
    if (!drag) {
      const dx = point.clientX - touch.x;
      const dy = point.clientY - touch.y;
      if (Math.hypot(dx, dy) < slop) return;
      // Only a prompt, mostly downward swipe; after a long press the finger is selecting text.
      if (dy <= Math.abs(dx) || event.timeStamp - touch.time > longPressMs || !event.cancelable) {
        touch = undefined;
        return;
      }
      start(touch.sheet, point.clientY, event.timeStamp);
    }
    event.preventDefault();
    follow(point.clientY, event.timeStamp);
  }, { passive: false });

  const touchEnd = (event: TouchEvent) => {
    if (event.touches.length) return;
    touch = undefined;
    finish(event.type === 'touchcancel');
  };
  overlay.addEventListener('touchend', touchEnd);
  overlay.addEventListener('touchcancel', touchEnd);

  // Touch is handled above; the browser cancels touch pointers once it starts scrolling.
  overlay.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' || event.button !== 0 || drag || closing) return;
    const target = event.target as Element;
    const sheet = sheetFor(overlay, target);
    // A mouse or pen drags only the handle strip above the content, keeping text selection.
    if (!sheet || !atTop(target, sheet)
      || event.clientY - sheet.getBoundingClientRect().top > parseFloat(getComputedStyle(sheet).paddingTop)) return;
    event.preventDefault();
    sheet.setPointerCapture(event.pointerId);
    start(sheet, event.clientY, event.timeStamp);
  });
  overlay.addEventListener('pointermove', event => {
    if (event.pointerType !== 'touch') follow(event.clientY, event.timeStamp);
  });
  overlay.addEventListener('pointerup', event => {
    if (event.pointerType !== 'touch') finish(false);
  });
  overlay.addEventListener('pointercancel', event => {
    if (event.pointerType !== 'touch') finish(true);
  });
}
