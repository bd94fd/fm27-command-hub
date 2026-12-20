import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getHorizontalScrollEdges,
  getScrollableRegionAttributes,
  getScrollableRegionClassName,
  isElementOverflowing,
  observeContainerOverflow,
  type ObservableScrollContainer,
  type ResizeObserverLike,
} from './ScrollableTableRegion.tsx';

test('isElementOverflowing detects horizontal and vertical overflow accurately', () => {
  assert.equal(isElementOverflowing(null), false);
  assert.equal(
    isElementOverflowing({
      scrollWidth: 600,
      clientWidth: 600,
      scrollHeight: 240,
      clientHeight: 240,
    }),
    false,
  );
  assert.equal(
    isElementOverflowing({
      scrollWidth: 720,
      clientWidth: 360,
      scrollHeight: 240,
      clientHeight: 240,
    }),
    true,
  );
  assert.equal(
    isElementOverflowing({
      scrollWidth: 360,
      clientWidth: 360,
      scrollHeight: 480,
      clientHeight: 240,
    }),
    true,
  );
});

test('getScrollableRegionAttributes omits tabIndex and role when content does not overflow', () => {
  const attrs = getScrollableRegionAttributes({
    isOverflowing: false,
    label: 'Set-piece assignments',
  });
  assert.deepEqual(attrs, {});
});

test('getScrollableRegionAttributes sets tabIndex, region role, and accessible name when overflowing or alwaysFocusable', () => {
  const withLabel = getScrollableRegionAttributes({
    isOverflowing: true,
    label: 'Monthly cashflow ledger',
  });
  assert.deepEqual(withLabel, {
    tabIndex: 0,
    role: 'region',
    'aria-label': 'Monthly cashflow ledger',
  });

  const withLabelledBy = getScrollableRegionAttributes({
    isOverflowing: false,
    alwaysFocusable: true,
    labelledBy: 'archive-heading',
  });
  assert.deepEqual(withLabelledBy, {
    tabIndex: 0,
    role: 'region',
    'aria-labelledby': 'archive-heading',
  });

  // Unnamed overflowing containers remain focusable without emitting an unnamed landmark
  const unnamed = getScrollableRegionAttributes({
    isOverflowing: true,
    label: '   ',
  });
  assert.deepEqual(unnamed, {
    tabIndex: 0,
  });
});

test('getScrollableRegionClassName guarantees overflow-x-auto and inset focus ring offset', () => {
  const fromEmpty = getScrollableRegionClassName('');
  assert.deepEqual(fromEmpty.split(/\s+/), [
    'overflow-x-auto',
    'focus-visible:outline-offset-[-2px]',
  ]);

  const preservingExisting = getScrollableRegionClassName(
    'lg:col-span-8 overflow-x-auto rounded-xl',
  );
  const tokens = preservingExisting.split(/\s+/);
  assert.equal(tokens.filter((t) => t === 'overflow-x-auto').length, 1);
  assert.ok(tokens.includes('lg:col-span-8'));
  assert.ok(tokens.includes('rounded-xl'));
  assert.ok(tokens.includes('focus-visible:outline-offset-[-2px]'));
});

test('observeContainerOverflow tracks container and child resizes and disconnects on cleanup', async () => {
  const observedTargets: Element[] = [];
  const resizeCallbacks: Array<() => void> = [];
  let disconnected = false;

  class FakeResizeObserver implements ResizeObserverLike {
    constructor(callback: () => void) {
      resizeCallbacks.push(callback);
    }
    observe(target: Element): void {
      observedTargets.push(target);
    }
    disconnect(): void {
      disconnected = true;
    }
  }

  const triggerResize = () => {
    for (const cb of resizeCallbacks) cb();
  };

  const fakeTable = { tagName: 'TABLE' } as unknown as Element;
  const container: ObservableScrollContainer = {
    scrollWidth: 600,
    clientWidth: 600,
    scrollHeight: 200,
    clientHeight: 200,
    firstElementChild: fakeTable,
  };

  const updates: boolean[] = [];
  let resolveFonts!: () => void;
  const fontsReady = new Promise<void>((resolve) => {
    resolveFonts = resolve;
  });

  const cleanup = observeContainerOverflow(container, (overflowing) => updates.push(overflowing), {
    ResizeObserverImpl: FakeResizeObserver,
    fontsReady,
  });

  assert.equal(observedTargets.length, 2);
  assert.deepEqual(updates, [false]);

  // Simulate narrowing viewport so table overflows horizontally
  container.clientWidth = 360;
  triggerResize();
  assert.deepEqual(updates, [false, true]);

  // Simulate widening viewport so overflow disappears
  container.clientWidth = 640;
  triggerResize();
  assert.deepEqual(updates, [false, true, false]);

  // Simulate font swap causing horizontal overflow
  container.scrollWidth = 700;
  resolveFonts();
  await fontsReady;
  assert.deepEqual(updates, [false, true, false, true]);

  cleanup();
  assert.equal(disconnected, true);

  // Subsequent callbacks after cleanup are ignored
  container.scrollWidth = 300;
  triggerResize();
  assert.deepEqual(updates, [false, true, false, true]);
});

test('observeContainerOverflow falls back to focusable when ResizeObserver is unavailable', () => {
  const container: ObservableScrollContainer = {
    scrollWidth: 400,
    clientWidth: 800,
    scrollHeight: 200,
    clientHeight: 400,
  };

  const updates: boolean[] = [];
  const cleanup = observeContainerOverflow(container, (overflowing) => updates.push(overflowing), {
    ResizeObserverImpl: undefined,
  });

  assert.deepEqual(updates, [true]);
  cleanup();
});

test('getHorizontalScrollEdges computes left and right fade states accurately', () => {
  assert.deepEqual(getHorizontalScrollEdges(null), {
    canScrollLeft: false,
    canScrollRight: false,
  });
  assert.deepEqual(
    getHorizontalScrollEdges({ scrollWidth: 600, clientWidth: 600, scrollLeft: 0 }),
    { canScrollLeft: false, canScrollRight: false },
  );
  // Within 1px subpixel tolerance does not trigger false overflow
  assert.deepEqual(
    getHorizontalScrollEdges({ scrollWidth: 601, clientWidth: 600, scrollLeft: 0 }),
    { canScrollLeft: false, canScrollRight: false },
  );
  // Overflowing at start: right edge visible only
  assert.deepEqual(
    getHorizontalScrollEdges({ scrollWidth: 960, clientWidth: 640, scrollLeft: 0 }),
    { canScrollLeft: false, canScrollRight: true },
  );
  // Scrolled into the middle: both edges visible
  assert.deepEqual(
    getHorizontalScrollEdges({ scrollWidth: 960, clientWidth: 640, scrollLeft: 120 }),
    { canScrollLeft: true, canScrollRight: true },
  );
  // Scrolled to right end: left edge visible only
  assert.deepEqual(
    getHorizontalScrollEdges({ scrollWidth: 960, clientWidth: 640, scrollLeft: 320 }),
    { canScrollLeft: true, canScrollRight: false },
  );
});
