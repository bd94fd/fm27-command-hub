import assert from 'node:assert/strict';
import test from 'node:test';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import {
  computeMobileKeyboardState,
  isEditableInputElement,
  isMobileViewportWidth,
  useMobileKeyboard,
} from './useMobileKeyboard.ts';

test('isEditableInputElement distinguishes text controls from checkboxes, buttons, and readOnly fields', () => {
  assert.equal(isEditableInputElement({ tagName: 'TEXTAREA' }), true);
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'search' }), true);
  assert.equal(isEditableInputElement({ tagName: 'DIV', isContentEditable: true }), true);

  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'file' }), false);
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'range' }), false);
  assert.equal(isEditableInputElement({ tagName: 'TEXTAREA', readOnly: true }), false);
  assert.equal(isEditableInputElement({ tagName: 'INPUT', type: 'text', disabled: true }), false);
  assert.equal(isEditableInputElement({ tagName: 'BUTTON' }), false);
  assert.equal(isEditableInputElement(null), false);
});

test('isMobileViewportWidth triggers strictly below desktop-shell breakpoint (1024px)', () => {
  assert.equal(isMobileViewportWidth(360), true);
  assert.equal(isMobileViewportWidth(412), true);
  assert.equal(isMobileViewportWidth(767), true);
  assert.equal(isMobileViewportWidth(768), true);
  assert.equal(isMobileViewportWidth(1023), true);
  assert.equal(isMobileViewportWidth(1024), false);
  assert.equal(isMobileViewportWidth(1280), false);
});

test('computeMobileKeyboardState detects Android Chrome resizes-visual, resizes-content, and landscape touch keyboards', () => {
  // Android Chrome resizes-visual: visualViewport shrinks while innerHeight stays tall
  const visualMode = computeMobileKeyboardState({
    viewportWidth: 390,
    innerHeight: 844,
    visualViewportHeight: 510,
    baselineHeight: 844,
    isEditableFocused: true,
  });
  assert.equal(visualMode.isKeyboardOpen, true);
  assert.equal(visualMode.keyboardHeight, 334);

  // Android Chrome resizes-content: both innerHeight and visualViewport shrink from baseline
  const contentMode = computeMobileKeyboardState({
    viewportWidth: 412,
    innerHeight: 520,
    visualViewportHeight: 520,
    baselineHeight: 860,
    isEditableFocused: true,
  });
  assert.equal(contentMode.isKeyboardOpen, true);
  assert.equal(contentMode.keyboardHeight, 340);

  // Landscape phone (844x390) with keyboard open
  const landscapePhone = computeMobileKeyboardState({
    viewportWidth: 844,
    innerHeight: 390,
    visualViewportHeight: 200,
    baselineHeight: 390,
    isEditableFocused: true,
    isCoarsePointer: true,
  });
  assert.equal(landscapePhone.isKeyboardOpen, true);
  assert.equal(landscapePhone.keyboardHeight, 190);

  // Wide coarse-pointer short viewport (1080x450) still tracks keyboard
  const wideCoarseShort = computeMobileKeyboardState({
    viewportWidth: 1080,
    innerHeight: 450,
    visualViewportHeight: 250,
    baselineHeight: 450,
    isEditableFocused: true,
    isCoarsePointer: true,
  });
  assert.equal(wideCoarseShort.isKeyboardOpen, true);

  // Small browser address-bar shift without keyboard must not hide nav
  const urlBarShift = computeMobileKeyboardState({
    viewportWidth: 390,
    innerHeight: 790,
    visualViewportHeight: 790,
    baselineHeight: 844,
    isEditableFocused: true,
  });
  assert.equal(urlBarShift.isKeyboardOpen, false);

  // When editable element blurs and viewport restores, nav returns
  const closed = computeMobileKeyboardState({
    viewportWidth: 390,
    innerHeight: 844,
    visualViewportHeight: 844,
    baselineHeight: 844,
    isEditableFocused: false,
  });
  assert.equal(closed.isKeyboardOpen, false);
  assert.equal(closed.keyboardHeight, 0);

  // Desktop viewports never report mobile keyboard open
  const desktop = computeMobileKeyboardState({
    viewportWidth: 1024,
    innerHeight: 800,
    visualViewportHeight: 450,
    baselineHeight: 800,
    isEditableFocused: true,
  });
  assert.equal(desktop.isKeyboardOpen, false);

  // Non-editable focus must never report keyboard open even when deltaFromInner >= threshold
  const unfocusedShrink = computeMobileKeyboardState({
    viewportWidth: 390,
    innerWidth: 390,
    innerHeight: 844,
    visualViewportHeight: 500,
    visualViewportScale: 1,
    baselineHeight: 844,
    isEditableFocused: false,
  });
  assert.equal(unfocusedShrink.isKeyboardOpen, false);
  assert.equal(unfocusedShrink.keyboardHeight, 0);

  // Layout viewport expansion (e.g. 782x1691 vs 390x844 visual viewport) must not false-trigger
  const layoutExpanded = computeMobileKeyboardState({
    viewportWidth: 390,
    innerWidth: 782,
    innerHeight: 1691,
    visualViewportHeight: 844,
    visualViewportScale: 1,
    baselineHeight: 844,
    isEditableFocused: true,
  });
  assert.equal(layoutExpanded.isKeyboardOpen, false);
  assert.equal(layoutExpanded.keyboardHeight, 0);

  // Pinch zoom (scale > 1.05) must not false-trigger keyboard open
  const pinchZoomed = computeMobileKeyboardState({
    viewportWidth: 390,
    innerWidth: 390,
    innerHeight: 844,
    visualViewportHeight: 422,
    visualViewportScale: 2,
    baselineHeight: 844,
    isEditableFocused: true,
  });
  assert.equal(pinchZoomed.isKeyboardOpen, false);
  assert.equal(pinchZoomed.keyboardHeight, 0);
});

test('runtime: useMobileKeyboard reacts to visualViewport resize, orientationchange resets, and focusin/focusout timers', (t) => {
  const env = createDomTestEnv({ width: 390, height: 844 });
  t.after(env.cleanup);

  env.stubMatchMedia((query) => query.includes('max-width: 1023px'));
  const vv = env.stubVisualViewport({ width: 390, height: 844 });

  // Deterministic timer control on env.window
  let nextTimerId = 1;
  const timers = new Map<number, { fn: () => void; delay: number }>();
  env.window.setTimeout = ((fn: TimerHandler, delay = 0) => {
    const id = nextTimerId++;
    if (typeof fn === 'function') {
      timers.set(id, { fn: fn as () => void, delay: Number(delay) });
    }
    return id;
  }) as typeof env.window.setTimeout;
  env.window.clearTimeout = ((id?: number) => {
    if (typeof id === 'number') {
      timers.delete(id);
    }
  }) as typeof env.window.clearTimeout;

  const runTimers = () => {
    const entries = [...timers.entries()];
    timers.clear();
    for (const [, entry] of entries) {
      entry.fn();
    }
  };

  const input = env.document.createElement('input');
  input.type = 'text';
  env.document.body.appendChild(input);

  const { result, unmount, act } = renderHook(() => useMobileKeyboard(), { env });
  t.after(unmount);

  assert.deepEqual(result.current, { isKeyboardOpen: false, keyboardHeight: 0 });

  // 1. visualViewport resize shrinks height while editable input is focused -> keyboard opens
  act(() => {
    input.focus();
    vv.setSize(390, 500);
    vv.dispatch('resize');
  });
  assert.equal(result.current.isKeyboardOpen, true);
  assert.equal(result.current.keyboardHeight, 344);

  // 2. focusout schedules 120ms blur timer; focusin before it fires cancels blur timer and schedules 150ms evaluate
  act(() => {
    vv.setSize(390, 844);
    env.document.dispatchEvent(new env.window.Event('focusout'));
  });
  assert.equal(timers.size, 1);

  act(() => {
    input.focus();
    env.document.dispatchEvent(new env.window.Event('focusin'));
  });
  // focusin evaluated immediately (closed since height=844) and scheduled 150ms timer
  assert.equal(result.current.isKeyboardOpen, false);

  // Simulate Android resizes-content arriving before 150ms timer fires
  Object.defineProperty(env.window, 'innerHeight', { value: 520, configurable: true });
  vv.setSize(390, 520);
  act(() => {
    runTimers();
  });
  assert.equal(result.current.isKeyboardOpen, true);
  assert.equal(result.current.keyboardHeight, 324);

  // 3. focusout -> 120ms timer restores closed state when blurred and viewport restored
  act(() => {
    input.blur();
    Object.defineProperty(env.window, 'innerHeight', { value: 844, configurable: true });
    vv.setSize(390, 844);
    env.document.dispatchEvent(new env.window.Event('focusout'));
    runTimers();
  });
  assert.equal(result.current.isKeyboardOpen, false);
  assert.equal(result.current.keyboardHeight, 0);

  // 4. orientationchange resets baseline height and width
  Object.defineProperty(env.window, 'innerWidth', { value: 844, configurable: true });
  Object.defineProperty(env.window, 'innerHeight', { value: 390, configurable: true });
  vv.setSize(844, 390);
  act(() => {
    env.window.dispatchEvent(new env.window.Event('orientationchange'));
  });
  assert.equal(result.current.isKeyboardOpen, false);

  // Pending blur timer is cleared on unmount
  act(() => {
    env.document.dispatchEvent(new env.window.Event('focusout'));
  });
  assert.ok(timers.size > 0);
  unmount();
  assert.equal(timers.size, 0);
});

test('R723: useMobileKeyboard covers tagName/type fallbacks, invalid widths, missing visualViewport, width-change baseline resets, and overlapping focusout timer cancellation', (t) => {
  // 1. tagName and type fallbacks in isEditableInputElement
  assert.equal(isEditableInputElement({}), false);
  assert.equal(isEditableInputElement({ tagName: 'INPUT' }), true);

  // 2. invalid-width guards in isMobileViewportWidth
  assert.equal(isMobileViewportWidth(0), false);
  assert.equal(isMobileViewportWidth(-100), false);
  assert.equal(isMobileViewportWidth(Number.NaN), false);

  // 3. invalid visualViewportHeight fallback in computeMobileKeyboardState
  const invalidVv = computeMobileKeyboardState({
    viewportWidth: 390,
    innerHeight: 500,
    visualViewportHeight: 0,
    baselineHeight: 844,
    isEditableFocused: true,
  });
  assert.equal(invalidVv.isKeyboardOpen, true);
  assert.equal(invalidVv.keyboardHeight, 344);

  // 4. Missing window.visualViewport, width-change baseline reset (>60px), and overlapping focusout cancellation
  const env = createDomTestEnv({ width: 390, height: 844 });
  t.after(env.cleanup);
  env.stubMatchMedia((query) => query.includes('max-width: 1023px'));

  // Explicitly ensure window.visualViewport is undefined
  Object.defineProperty(env.window, 'visualViewport', {
    value: undefined,
    configurable: true,
    writable: true,
  });

  let nextTimerId = 1;
  const timers = new Map<number, () => void>();
  let clearedCount = 0;
  env.window.setTimeout = ((fn: TimerHandler) => {
    const id = nextTimerId++;
    if (typeof fn === 'function') {
      timers.set(id, fn as () => void);
    }
    return id;
  }) as typeof env.window.setTimeout;
  env.window.clearTimeout = ((id?: number) => {
    if (typeof id === 'number' && timers.delete(id)) {
      clearedCount += 1;
    }
  }) as typeof env.window.clearTimeout;

  const { result, unmount, act } = renderHook(() => useMobileKeyboard(), { env });
  t.after(unmount);

  assert.deepEqual(result.current, { isKeyboardOpen: false, keyboardHeight: 0 });

  // Material width change (>60px) resets baselineHeightRef without needing orientationchange
  Object.defineProperty(env.window, 'innerWidth', { value: 520, configurable: true });
  Object.defineProperty(env.window, 'innerHeight', { value: 600, configurable: true });
  act(() => {
    env.window.dispatchEvent(new env.window.Event('resize'));
  });
  assert.equal(result.current.isKeyboardOpen, false);

  // Overlapping focusout cancels the first blurTimer before scheduling the second
  act(() => {
    env.document.dispatchEvent(new env.window.Event('focusout'));
    env.document.dispatchEvent(new env.window.Event('focusout'));
  });
  assert.equal(clearedCount, 1);
  assert.equal(timers.size, 1);

  unmount();
});

test('runtime: useMobileKeyboard ignores non-editable button taps, layout expansion, pinch zoom, isolates baseline, and clears focus timers', (t) => {
  const env = createDomTestEnv({ width: 390, height: 844 });
  t.after(env.cleanup);

  env.stubMatchMedia((query) => query.includes('max-width: 1023px'));
  const vv = env.stubVisualViewport({ width: 390, height: 844 });

  let nextTimerId = 1;
  const timers = new Map<number, { fn: () => void; delay: number }>();
  env.window.setTimeout = ((fn: TimerHandler, delay = 0) => {
    const id = nextTimerId++;
    if (typeof fn === 'function') {
      timers.set(id, { fn: fn as () => void, delay: Number(delay) });
    }
    return id;
  }) as typeof env.window.setTimeout;
  env.window.clearTimeout = ((id?: number) => {
    if (typeof id === 'number') {
      timers.delete(id);
    }
  }) as typeof env.window.clearTimeout;

  const button = env.document.createElement('button');
  button.type = 'button';
  env.document.body.appendChild(button);

  const input = env.document.createElement('input');
  input.type = 'text';
  env.document.body.appendChild(input);

  const { result, unmount, act } = renderHook(() => useMobileKeyboard(), { env });
  t.after(unmount);

  // 1. Tapping a non-editable button during layout expansion (782x1691 vs 390x844) must not open keyboard or schedule 150ms timer
  Object.defineProperty(env.window, 'innerWidth', { value: 782, configurable: true });
  Object.defineProperty(env.window, 'innerHeight', { value: 1691, configurable: true });
  vv.setSize(390, 844);
  act(() => {
    button.focus();
    env.document.dispatchEvent(new env.window.Event('focusin'));
    vv.dispatch('resize');
  });
  assert.deepEqual(result.current, { isKeyboardOpen: false, keyboardHeight: 0 });
  assert.equal(timers.size, 0, 'Non-editable focusin must not schedule the 150ms focus timer');

  // 2. Recovering from layout expansion keeps baselineHeightRef isolated from 1691px
  Object.defineProperty(env.window, 'innerWidth', { value: 390, configurable: true });
  Object.defineProperty(env.window, 'innerHeight', { value: 844, configurable: true });
  vv.setSize(390, 844);
  act(() => {
    input.focus();
    env.document.dispatchEvent(new env.window.Event('focusin'));
  });
  assert.deepEqual(result.current, { isKeyboardOpen: false, keyboardHeight: 0 });
  assert.equal(timers.size, 1, 'Editable focusin schedules a tracked 150ms timer');

  // Overlapping editable focusin replaces the previous 150ms timer rather than leaking
  act(() => {
    env.document.dispatchEvent(new env.window.Event('focusin'));
  });
  assert.equal(timers.size, 1);

  // focusout clears the pending 150ms focus timer and schedules only the 120ms blur timer
  act(() => {
    env.document.dispatchEvent(new env.window.Event('focusout'));
  });
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0]?.delay, 120);

  // 3. Pinch zoom (scale: 2) while editable input is focused must not report keyboard open
  vv.scale = 2;
  vv.setSize(390, 422);
  act(() => {
    input.focus();
    env.document.dispatchEvent(new env.window.Event('focusin'));
    vv.dispatch('resize');
  });
  assert.deepEqual(result.current, { isKeyboardOpen: false, keyboardHeight: 0 });

  // Orientation change while zoomed uses safe vvHeight instead of inflated innerHeight
  Object.defineProperty(env.window, 'innerWidth', { value: 844, configurable: true });
  Object.defineProperty(env.window, 'innerHeight', { value: 1200, configurable: true });
  vv.setSize(422, 390);
  act(() => {
    env.window.dispatchEvent(new env.window.Event('orientationchange'));
  });
  assert.deepEqual(result.current, { isKeyboardOpen: false, keyboardHeight: 0 });

  // 4. Unmount clears any pending 150ms focus timer
  vv.scale = 1;
  Object.defineProperty(env.window, 'innerWidth', { value: 390, configurable: true });
  Object.defineProperty(env.window, 'innerHeight', { value: 844, configurable: true });
  vv.setSize(390, 844);
  act(() => {
    input.focus();
    env.document.dispatchEvent(new env.window.Event('focusin'));
  });
  assert.equal(timers.size, 1);
  unmount();
  assert.equal(timers.size, 0, 'Unmount must clear pending 150ms focus timer');
});
