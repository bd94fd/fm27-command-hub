import assert from 'node:assert/strict';
import test from 'node:test';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import type { SwipeDirection } from '../utils/mobileSwipeNav.ts';
import {
  isSwipeExcludedTarget,
  useAutoCenterActiveChip,
  useAutoHideMobileHeader,
  useInnerTabSwipe,
  useMobilePageSwipe,
} from './useMobileSwipeNav.ts';

test('useAutoHideMobileHeader hides on scroll-down, reveals on scroll-up, reacts to keyboard/overlay/resetKey, and cancels rAF on unmount', (t) => {
  const env = createDomTestEnv({ width: 390, height: 844 });
  t.after(env.cleanup);

  const mq = env.stubMatchMedia((q) => q.includes('max-width: 1023px'));

  let nextRaf = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();
  env.window.requestAnimationFrame = (cb: FrameRequestCallback) => {
    const id = nextRaf++;
    rafQueue.set(id, cb);
    return id;
  };
  env.window.cancelAnimationFrame = (id: number) => {
    rafQueue.delete(id);
  };
  const flushRaf = () => {
    const callbacks = [...rafQueue.values()];
    rafQueue.clear();
    for (const cb of callbacks) cb(16);
  };

  let scrollY = 0;
  Object.defineProperty(env.window, 'scrollY', {
    get: () => scrollY,
    configurable: true,
  });

  const { result, rerender, unmount, act } = renderHook(
    (props: { isOverlayOpen: boolean; isKeyboardOpen: boolean; resetKey: string }) =>
      useAutoHideMobileHeader(props),
    {
      env,
      initialProps: { isOverlayOpen: false, isKeyboardOpen: false, resetKey: 'sync' },
    },
  );
  t.after(unmount);

  assert.equal(result.current.headerHidden, false);

  // Scroll down past threshold -> hides header
  act(() => {
    scrollY = 120;
    env.window.dispatchEvent(new env.window.Event('scroll'));
    // Second scroll before rAF flushes is deduplicated
    env.window.dispatchEvent(new env.window.Event('scroll'));
    flushRaf();
  });
  assert.equal(result.current.headerHidden, true);

  // Scroll up -> reveals header
  act(() => {
    scrollY = 90;
    env.window.dispatchEvent(new env.window.Event('scroll'));
    flushRaf();
  });
  assert.equal(result.current.headerHidden, false);

  // Keyboard open on phone viewport hides header; opening overlay reveals it
  rerender({ isOverlayOpen: false, isKeyboardOpen: true, resetKey: 'sync' });
  assert.equal(result.current.headerHidden, true);

  rerender({ isOverlayOpen: true, isKeyboardOpen: true, resetKey: 'sync' });
  assert.equal(result.current.headerHidden, false);

  // resetKey change reveals header after scroll-hide
  rerender({ isOverlayOpen: false, isKeyboardOpen: false, resetKey: 'sync' });
  act(() => {
    scrollY = 200;
    env.window.dispatchEvent(new env.window.Event('scroll'));
    flushRaf();
  });
  assert.equal(result.current.headerHidden, true);

  rerender({ isOverlayOpen: false, isKeyboardOpen: false, resetKey: 'squad' });
  assert.equal(result.current.headerHidden, false);

  // Desktop viewport keeps header visible on scroll
  mq.setMatches(() => false);
  act(() => {
    scrollY = 300;
    env.window.dispatchEvent(new env.window.Event('scroll'));
    flushRaf();
  });
  assert.equal(result.current.headerHidden, false);

  // Pending rAF is cancelled on unmount
  act(() => {
    env.window.dispatchEvent(new env.window.Event('scroll'));
  });
  assert.equal(rafQueue.size, 1);
  unmount();
  assert.equal(rafQueue.size, 0);
});

test('useAutoCenterActiveChip centers active chip via scrollTo (smooth & reduced-motion) and scrollLeft fallback', (t) => {
  const env = createDomTestEnv({ width: 390, height: 844 });
  t.after(env.cleanup);

  const mq = env.stubMatchMedia(() => false);

  const container = env.document.createElement('div');
  const chip = env.document.createElement('button');
  chip.setAttribute('aria-selected', 'true');
  container.appendChild(chip);
  env.document.body.appendChild(container);

  Object.defineProperty(container, 'clientWidth', { value: 300, configurable: true });
  Object.defineProperty(container, 'scrollWidth', { value: 600, configurable: true });
  container.scrollLeft = 0;
  container.getBoundingClientRect = () =>
    ({ left: 0, width: 300, top: 0, right: 300, bottom: 40, height: 40 }) as DOMRect;
  chip.getBoundingClientRect = () =>
    ({ left: 260, width: 80, top: 0, right: 340, bottom: 40, height: 40 }) as DOMRect;

  const scrollCalls: Array<{ left?: number; behavior?: ScrollBehavior }> = [];
  container.scrollTo = ((arg: ScrollToOptions | number) => {
    if (typeof arg === 'object' && arg !== null) {
      scrollCalls.push({ left: arg.left, behavior: arg.behavior });
    }
  }) as typeof container.scrollTo;

  const ref = { current: container as HTMLElement | null };
  const { rerender, unmount } = renderHook(
    (activeKey: string) => useAutoCenterActiveChip(ref, activeKey),
    { env, initialProps: 'tab-1' },
  );
  t.after(unmount);

  assert.deepEqual(scrollCalls[0], { left: 150, behavior: 'smooth' });

  // prefers-reduced-motion switches behavior to 'auto'
  mq.setMatches((q) => q.includes('prefers-reduced-motion'));
  rerender('tab-2');
  assert.deepEqual(scrollCalls[1], { left: 150, behavior: 'auto' });

  // Fallback to container.scrollLeft when scrollTo is not a function
  Object.defineProperty(container, 'scrollTo', { value: undefined, configurable: true });
  rerender('tab-3');
  assert.equal(container.scrollLeft, 150);
});

test('isSwipeExcludedTarget excludes interactive controls, opt-outs, draggable tiles, text nodes, and horizontal scrollers', (t) => {
  const env = createDomTestEnv({ width: 390, height: 844 });
  t.after(env.cleanup);

  const input = env.document.createElement('input');
  const optOut = env.document.createElement('div');
  optOut.setAttribute('data-swipe-ignore', 'true');
  const childText = env.document.createTextNode('Inside opt-out');
  optOut.appendChild(childText);

  const draggable = env.document.createElement('div');
  draggable.setAttribute('draggable', 'true');

  const hScroll = env.document.createElement('div');
  hScroll.style.overflowX = 'auto';
  Object.defineProperty(hScroll, 'scrollWidth', { value: 500, configurable: true });
  Object.defineProperty(hScroll, 'clientWidth', { value: 300, configurable: true });
  const hScrollChild = env.document.createElement('span');
  hScroll.appendChild(hScrollChild);

  const normal = env.document.createElement('div');
  env.document.body.append(input, optOut, draggable, hScroll, normal);

  assert.equal(isSwipeExcludedTarget(null), false);
  assert.equal(isSwipeExcludedTarget(input), true);
  assert.equal(isSwipeExcludedTarget(childText), true);
  assert.equal(isSwipeExcludedTarget(draggable), true);
  assert.equal(isSwipeExcludedTarget(hScrollChild), true);
  assert.equal(isSwipeExcludedTarget(normal), false);
});

test('useMobilePageSwipe delegates to useInnerTabSwipe first, then falls back to main section swipe at boundaries', (t) => {
  const env = createDomTestEnv({ width: 390, height: 844 });
  t.after(env.cleanup);

  env.stubMatchMedia((q) => q.includes('max-width: 1023px'));

  const mainEl = env.document.createElement('main');
  const bodyContent = env.document.createElement('div');
  const excludedInput = env.document.createElement('input');
  mainEl.append(bodyContent, excludedInput);
  env.document.body.appendChild(mainEl);

  const mainSwipes: SwipeDirection[] = [];
  const innerChanges: string[] = [];
  const tabs = ['pitch', 'prep', 'setpieces'] as const;

  const containerRef = { current: mainEl as HTMLElement | null };
  const { rerender, unmount, act } = renderHook(
    (props: { activeInner: (typeof tabs)[number]; innerEnabled: boolean }) => {
      useMobilePageSwipe({
        enabled: true,
        containerRef,
        onSwipeMainSection: (dir) => mainSwipes.push(dir),
      });
      useInnerTabSwipe(
        tabs,
        props.activeInner,
        (next) => innerChanges.push(next),
        props.innerEnabled,
      );
      return null;
    },
    { env, initialProps: { activeInner: 'pitch' as (typeof tabs)[number], innerEnabled: true } },
  );
  t.after(unmount);

  const dispatchTouch = (
    target: EventTarget,
    type: 'touchstart' | 'touchend' | 'touchcancel',
    coords: Array<{ clientX: number; clientY: number }> = [],
  ) => {
    const evt = new env.window.Event(type, { bubbles: true }) as unknown as TouchEvent;
    Object.defineProperty(evt, 'touches', { value: coords, configurable: true });
    Object.defineProperty(evt, 'changedTouches', { value: coords, configurable: true });
    target.dispatchEvent(evt);
  };

  // Swipe left (next) on 'pitch' -> handled by useInnerTabSwipe ('prep'), NOT main section
  act(() => {
    dispatchTouch(bodyContent, 'touchstart', [{ clientX: 280, clientY: 200 }]);
    dispatchTouch(bodyContent, 'touchend', [{ clientX: 120, clientY: 205 }]);
  });
  assert.deepEqual(innerChanges, ['prep']);
  assert.deepEqual(mainSwipes, []);

  // At boundary ('setpieces'), swipe left (next) falls through to onSwipeMainSection
  rerender({ activeInner: 'setpieces', innerEnabled: true });
  act(() => {
    dispatchTouch(bodyContent, 'touchstart', [{ clientX: 280, clientY: 200 }]);
    dispatchTouch(bodyContent, 'touchend', [{ clientX: 120, clientY: 205 }]);
  });
  assert.deepEqual(mainSwipes, ['next']);

  // Excluded target (input) does not trigger swipe
  act(() => {
    dispatchTouch(excludedInput, 'touchstart', [{ clientX: 280, clientY: 200 }]);
    dispatchTouch(excludedInput, 'touchend', [{ clientX: 120, clientY: 205 }]);
  });
  assert.deepEqual(mainSwipes, ['next']);

  // touchcancel aborts tracking
  act(() => {
    dispatchTouch(bodyContent, 'touchstart', [{ clientX: 100, clientY: 200 }]);
    dispatchTouch(bodyContent, 'touchcancel', []);
    dispatchTouch(bodyContent, 'touchend', [{ clientX: 260, clientY: 200 }]);
  });
  assert.deepEqual(mainSwipes, ['next']);

  // Multi-touch is ignored
  act(() => {
    dispatchTouch(bodyContent, 'touchstart', [
      { clientX: 100, clientY: 200 },
      { clientX: 140, clientY: 200 },
    ]);
    dispatchTouch(bodyContent, 'touchend', [{ clientX: 260, clientY: 200 }]);
  });
  assert.deepEqual(mainSwipes, ['next']);

  // Unmount removes listeners
  unmount();
  dispatchTouch(bodyContent, 'touchstart', [{ clientX: 100, clientY: 200 }]);
  dispatchTouch(bodyContent, 'touchend', [{ clientX: 260, clientY: 200 }]);
  assert.deepEqual(mainSwipes, ['next']);
});
