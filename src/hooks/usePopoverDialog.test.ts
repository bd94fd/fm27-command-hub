import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  attachPopoverFocusManagement,
  focusPopoverPanel,
  type PopoverDocumentLike,
  type PopoverElementLike,
  type PopoverKeyEventLike,
  type PopoverPointerEventLike,
  type PopoverWindowLike,
} from './usePopoverDialog.ts';
import { resetBodyScrollLockForTests } from '../utils/focusTrap.ts';
import {
  getModalStackDepth,
  isTopModalLayer,
  pushModalLayer,
  removeModalLayer,
  resetModalStackForTests,
} from './useModalDialog.ts';

interface FakeControl {
  name: string;
  tabIndex: number;
  focused: number;
  getClientRects: () => unknown[];
  closest: () => null;
  focus: () => void;
}

interface FakePopoverEnv {
  win: PopoverWindowLike;
  doc: PopoverDocumentLike;
  body: { style: { overflow: string } };
  trigger: PopoverElementLike & { focused: number; visible: boolean; mounted: boolean };
  panel: PopoverElementLike & { focused: number };
  controls: FakeControl[];
  navFallback: { focused: number; focus: () => void };
  fireKeyDown: (key: string, shiftKey?: boolean) => { prevented: number; stopped: number };
  firePointerDown: (type: 'mousedown' | 'touchstart', target: EventTarget | null) => void;
  fireFocusIn: (target: EventTarget | null) => void;
  flushRaf: () => void;
  rafCancelled: () => boolean;
  listenerCounts: () => { keydown: number; mousedown: number; touchstart: number; focusin: number };
}

function makeControl(name: string, onFocus: (c: FakeControl) => void): FakeControl {
  const el: FakeControl = {
    name,
    tabIndex: 0,
    focused: 0,
    getClientRects: () => [{}],
    closest: () => null,
    focus: () => {
      el.focused += 1;
      onFocus(el);
    },
  };
  return el;
}

function createFakeEnv(controlNames: string[] = ['close', 'option-1']): FakePopoverEnv {
  resetBodyScrollLockForTests();
  const body = { style: { overflow: '' } };
  const keydownListeners = new Set<(e: PopoverKeyEventLike) => void>();
  const mousedownListeners = new Set<(e: PopoverPointerEventLike) => void>();
  const touchstartListeners = new Set<(e: PopoverPointerEventLike) => void>();
  const focusinListeners = new Set<(e: PopoverPointerEventLike) => void>();

  let rafId = 0;
  let pendingRaf: (() => void) | null = null;
  let cancelledRaf = false;

  const navFallback = {
    focused: 0,
    focus: () => {
      navFallback.focused += 1;
      doc.activeElement = navFallback as unknown as EventTarget;
    },
  };

  const controls: FakeControl[] = controlNames.map((name) =>
    makeControl(name, (c) => {
      doc.activeElement = c as unknown as EventTarget;
    }),
  );

  const panel: PopoverElementLike & { focused: number } = {
    focused: 0,
    contains: (node) =>
      node === (panel as unknown as Node) || controls.includes(node as unknown as FakeControl),
    focus: () => {
      panel.focused += 1;
      doc.activeElement = panel as unknown as EventTarget;
    },
    querySelectorAll: <E extends Element = Element>() => controls as unknown as NodeListOf<E>,
  };

  const trigger: PopoverElementLike & { focused: number; visible: boolean; mounted: boolean } = {
    focused: 0,
    visible: true,
    mounted: true,
    contains: (node) => node === (trigger as unknown as Node),
    focus: () => {
      trigger.focused += 1;
      doc.activeElement = trigger as unknown as EventTarget;
    },
    querySelectorAll: <E extends Element = Element>() => [] as unknown as NodeListOf<E>,
    getClientRects: () => (trigger.visible ? [{}] : []),
  };

  const doc: PopoverDocumentLike = {
    activeElement: trigger as unknown as EventTarget,
    body: body as unknown as HTMLElement,
    contains: (node) => (node === (trigger as unknown as Node) ? trigger.mounted : true),
    querySelector: <E extends Element = Element>(selector: string) => {
      if (selector.includes('header button')) {
        return navFallback as unknown as E;
      }
      return null;
    },
    addEventListener: (type, fn) => {
      if (type === 'mousedown') mousedownListeners.add(fn);
      else if (type === 'touchstart') touchstartListeners.add(fn);
      else if (type === 'focusin') focusinListeners.add(fn);
    },
    removeEventListener: (type, fn) => {
      if (type === 'mousedown') mousedownListeners.delete(fn);
      else if (type === 'touchstart') touchstartListeners.delete(fn);
      else if (type === 'focusin') focusinListeners.delete(fn);
    },
  };

  const win: PopoverWindowLike = {
    addEventListener: (_type, fn) => {
      keydownListeners.add(fn);
    },
    removeEventListener: (_type, fn) => {
      keydownListeners.delete(fn);
    },
    requestAnimationFrame: (cb) => {
      rafId += 1;
      pendingRaf = cb;
      return rafId;
    },
    cancelAnimationFrame: () => {
      cancelledRaf = true;
      pendingRaf = null;
    },
  };

  return {
    win,
    doc,
    body,
    trigger,
    panel,
    controls,
    navFallback,
    fireKeyDown: (key, shiftKey = false) => {
      const state = { prevented: 0, stopped: 0 };
      const event: PopoverKeyEventLike = {
        key,
        shiftKey,
        preventDefault: () => {
          state.prevented += 1;
        },
        stopPropagation: () => {
          state.stopped += 1;
        },
      };
      for (const fn of keydownListeners) fn(event);
      return state;
    },
    firePointerDown: (type, target) => {
      const listeners = type === 'mousedown' ? mousedownListeners : touchstartListeners;
      for (const fn of listeners) fn({ target });
    },
    fireFocusIn: (target) => {
      for (const fn of focusinListeners) fn({ target });
    },
    flushRaf: () => {
      const cb = pendingRaf;
      pendingRaf = null;
      cb?.();
    },
    rafCancelled: () => cancelledRaf,
    listenerCounts: () => ({
      keydown: keydownListeners.size,
      mousedown: mousedownListeners.size,
      touchstart: touchstartListeners.size,
      focusin: focusinListeners.size,
    }),
  };
}

test('focusPopoverPanel focuses the first focusable control, or falls back to the panel itself', () => {
  const envWithControls = createFakeEnv(['close', 'option-1']);
  assert.equal(focusPopoverPanel(envWithControls.panel), true);
  assert.equal(envWithControls.controls[0].focused, 1);
  assert.equal(envWithControls.panel.focused, 0);

  const envEmpty = createFakeEnv([]);
  assert.equal(focusPopoverPanel(envEmpty.panel), true);
  assert.equal(envEmpty.panel.focused, 1);

  assert.equal(focusPopoverPanel(null), false);
});

test('opening a popover moves focus into the panel and closing via Close/selection restores focus to trigger', () => {
  const env = createFakeEnv(['close', 'option-1']);
  let closed = 0;
  const cleanup = attachPopoverFocusManagement({
    isNarrow: false,
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {
      closed += 1;
    },
    win: env.win,
    doc: env.doc,
  });

  // Focus enters first focusable control immediately on open
  assert.equal(env.controls[0].focused, 1);
  assert.equal(env.doc.activeElement, env.controls[0] as unknown as EventTarget);
  assert.equal(env.body.style.overflow, '');

  // Closing via Close button or option selection invokes cleanup and restores focus to trigger
  cleanup();
  assert.equal(closed, 0);
  assert.equal(env.trigger.focused, 1);
  assert.equal(env.rafCancelled(), true);
  assert.deepEqual(env.listenerCounts(), {
    keydown: 0,
    mousedown: 0,
    touchstart: 0,
    focusin: 0,
  });
});

test('rAF fallback focuses panel if late-mounted content was not ready synchronously', () => {
  const env = createFakeEnv(['close']);
  let panelMounted = false;
  const cleanup = attachPopoverFocusManagement({
    isNarrow: false,
    getPanel: () => (panelMounted ? env.panel : null),
    getTrigger: () => env.trigger,
    onClose: () => {},
    win: env.win,
    doc: env.doc,
  });

  assert.equal(env.controls[0].focused, 0);
  panelMounted = true;
  env.flushRaf();
  assert.equal(env.controls[0].focused, 1);

  cleanup();
  assert.equal(env.trigger.focused, 1);
});

test('Escape closes the popover, stops propagation to parent modals, and restores focus to trigger', () => {
  const env = createFakeEnv(['close', 'option-1']);
  let closed = 0;
  const cleanup = attachPopoverFocusManagement({
    isNarrow: false,
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {
      closed += 1;
    },
    win: env.win,
    doc: env.doc,
  });

  const result = env.fireKeyDown('Escape');
  assert.equal(result.prevented, 1);
  assert.equal(result.stopped, 1);
  assert.equal(closed, 1);

  cleanup();
  assert.equal(env.trigger.focused, 1);
});

test('narrow-viewport modal traps Tab/Shift+Tab, locks body scroll, contains focusin, and restores focus on close', () => {
  const env = createFakeEnv(['close', 'fast', 'deep']);
  let closed = 0;
  const cleanup = attachPopoverFocusManagement({
    isNarrow: true,
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {
      closed += 1;
    },
    win: env.win,
    doc: env.doc,
  });

  assert.equal(env.body.style.overflow, 'hidden');
  assert.equal(env.controls[0].focused, 1);

  // Shift+Tab on first control wraps to last control
  const backWrap = env.fireKeyDown('Tab', true);
  assert.equal(backWrap.prevented, 1);
  assert.equal(env.controls[2].focused, 1);

  // Tab on last control wraps back to first control
  const forwardWrap = env.fireKeyDown('Tab', false);
  assert.equal(forwardWrap.prevented, 1);
  assert.equal(env.controls[0].focused, 2);

  // External focusin is pulled back inside the narrow modal dialog
  const outsideNode = { tag: 'outside' } as unknown as EventTarget;
  env.fireFocusIn(outsideNode);
  assert.equal(env.controls[0].focused, 3);

  // Tapping the dark backdrop (outside panel/trigger) closes and restores focus
  env.firePointerDown('touchstart', outsideNode);
  assert.equal(closed, 1);

  cleanup();
  assert.equal(env.body.style.overflow, '');
  assert.equal(env.trigger.focused, 1);
});

test('desktop outside pointer dismissal closes without stealing focus back to trigger', () => {
  const env = createFakeEnv(['close']);
  let closed = 0;
  const cleanup = attachPopoverFocusManagement({
    isNarrow: false,
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {
      closed += 1;
    },
    win: env.win,
    doc: env.doc,
  });

  // Pointer inside trigger or panel does not close
  env.firePointerDown('mousedown', env.trigger as unknown as EventTarget);
  env.firePointerDown('mousedown', env.controls[0] as unknown as EventTarget);
  env.firePointerDown('mousedown', null);
  assert.equal(closed, 0);

  // Pointer outside closes and skips focus restoration on desktop
  env.firePointerDown('mousedown', { tag: 'other-button' } as unknown as EventTarget);
  assert.equal(closed, 1);

  cleanup();
  assert.equal(env.trigger.focused, 0);
});

test('autoFocus: false (hover preview) does not steal focus on open or mouse-leave, unless user focused inside panel', () => {
  const env = createFakeEnv(['close']);
  const cleanupHoverOnly = attachPopoverFocusManagement({
    isNarrow: false,
    autoFocus: false,
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {},
    win: env.win,
    doc: env.doc,
  });

  assert.equal(env.controls[0].focused, 0);
  cleanupHoverOnly();
  assert.equal(env.trigger.focused, 0);

  // If the user focused the Close button inside the hover-opened panel, closing restores focus
  const env2 = createFakeEnv(['close']);
  const cleanupAfterInteraction = attachPopoverFocusManagement({
    isNarrow: false,
    autoFocus: false,
    getPanel: () => env2.panel,
    getTrigger: () => env2.trigger,
    onClose: () => {},
    win: env2.win,
    doc: env2.doc,
  });
  env2.fireFocusIn(env2.controls[0] as unknown as EventTarget);
  cleanupAfterInteraction();
  assert.equal(env2.trigger.focused, 1);
});

test('falls back to findFocusAnchor when trigger unmounted, and skips restore when shouldRestoreOnCleanup is false', () => {
  const env = createFakeEnv(['close']);
  const cleanupStillOpen = attachPopoverFocusManagement({
    isNarrow: false,
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {},
    shouldRestoreOnCleanup: () => false,
    win: env.win,
    doc: env.doc,
  });
  cleanupStillOpen();
  assert.equal(env.trigger.focused, 0);

  const envUnmounted = createFakeEnv(['close']);
  const cleanupUnmounted = attachPopoverFocusManagement({
    isNarrow: false,
    getPanel: () => envUnmounted.panel,
    getTrigger: () => envUnmounted.trigger,
    onClose: () => {},
    win: envUnmounted.win,
    doc: envUnmounted.doc,
  });
  envUnmounted.trigger.mounted = false;
  cleanupUnmounted();
  assert.equal(envUnmounted.trigger.focused, 0);
  assert.equal(envUnmounted.navFallback.focused, 1);

  // SSR / missing window/document returns safe no-op cleanup
  const noop = attachPopoverFocusManagement({
    isNarrow: true,
    getPanel: () => null,
    getTrigger: () => null,
    onClose: () => {},
    win: null,
    doc: null,
  });
  assert.doesNotThrow(() => noop());
});

test('MetricInfoPopover, AnalystLevelPicker, and MetaRatingBadge wire shared popover focus management and ARIA contracts', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  const metricInfo = read('src/components/MetricInfoPopover.tsx');
  assert.match(metricInfo, /useAnchoredPopover\(\{/);
  assert.match(metricInfo, /<MobileSheetFrame/);
  assert.match(metricInfo, /aria-haspopup="dialog"/);
  assert.match(metricInfo, /role="dialog"/);
  assert.match(metricInfo, /tabIndex=\{-1\}/);

  const anchoredPicker = read('src/components/AnchoredListboxPicker.tsx');
  assert.match(anchoredPicker, /useAnchoredPopover\(\{/);
  assert.match(anchoredPicker, /<MobileSheetFrame/);
  assert.match(anchoredPicker, /role="dialog"/);
  assert.match(anchoredPicker, /tabIndex=\{-1\}/);

  const analystPicker = read('src/components/analyst/AnalystLevelPicker.tsx');
  assert.match(analystPicker, /<AnchoredListboxPicker\b/);
  assert.match(analystPicker, /aria-haspopup="dialog"/);
  assert.doesNotMatch(analystPicker, /aria-haspopup="listbox"/);

  const metaBadge = read('src/components/meta/MetaRatingBadge.tsx');
  assert.match(metaBadge, /usePopoverDialog\(\{/);
  assert.match(metaBadge, /aria-haspopup="dialog"/);
  assert.match(metaBadge, /role="dialog"\s+tabIndex=\{-1\}/);
});

test('portalled popover opened above an active modal sits atop modalStack and unwinds cleanly on close', () => {
  resetModalStackForTests();
  const baseModalId = Symbol('base-modal');
  pushModalLayer(baseModalId);
  assert.equal(isTopModalLayer(baseModalId), true);
  assert.equal(getModalStackDepth(), 1);

  const env = createFakeEnv(['close', 'info']);
  let popoverClosed = 0;
  const cleanup = attachPopoverFocusManagement({
    isNarrow: false,
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {
      popoverClosed += 1;
    },
    win: env.win,
    doc: env.doc,
  });

  // While popover is open, it sits above baseModalId so baseModalId is no longer topmost
  assert.equal(getModalStackDepth(), 2);
  assert.equal(isTopModalLayer(baseModalId), false);

  env.flushRaf();
  assert.equal(env.controls[0].focused, 1);

  // Escape closes the popover
  const esc = env.fireKeyDown('Escape');
  assert.equal(esc.prevented, 1);
  assert.equal(popoverClosed, 1);

  // Cleanup pops the popover layer and makes baseModalId topmost again
  cleanup();
  assert.equal(getModalStackDepth(), 1);
  assert.equal(isTopModalLayer(baseModalId), true);

  removeModalLayer(baseModalId);
  assert.equal(getModalStackDepth(), 0);
});

test('R327: roleMode "menu" focuses first enabled menuitem, skips disabled items on Arrow/Home/End, and updates roving tabIndex on focusin', () => {
  const env = createFakeEnv(['disabled-first', 'share', 'backup-disabled', 'restore']);
  const [disabledFirst, share, backupDisabled, restore] = env.controls as Array<
    FakeControl & { disabled?: boolean; getAttribute?: (name: string) => string | null }
  >;
  disabledFirst.disabled = true;
  backupDisabled.getAttribute = (name: string) => (name === 'aria-disabled' ? 'true' : null);

  let closed = 0;
  const cleanup = attachPopoverFocusManagement({
    isNarrow: false,
    roleMode: 'menu',
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {
      closed += 1;
    },
    win: env.win,
    doc: env.doc,
  });

  // Initial focus lands on first enabled item ('share') with roving tabIndex
  assert.equal(share.focused, 1);
  assert.equal(disabledFirst.focused, 0);
  assert.equal(disabledFirst.tabIndex, -1);
  assert.equal(share.tabIndex, 0);
  assert.equal(backupDisabled.tabIndex, -1);
  assert.equal(restore.tabIndex, -1);

  // ArrowDown skips aria-disabled="true" item and lands on 'restore'
  const down = env.fireKeyDown('ArrowDown');
  assert.equal(down.prevented, 1);
  assert.equal(down.stopped, 1);
  assert.equal(restore.focused, 1);
  assert.equal(restore.tabIndex, 0);
  assert.equal(share.tabIndex, -1);

  // ArrowDown wraps back to 'share', skipping leading disabled item
  env.fireKeyDown('ArrowDown');
  assert.equal(share.focused, 2);
  assert.equal(share.tabIndex, 0);

  // End jumps to last enabled item ('restore')
  env.fireKeyDown('End');
  assert.equal(restore.focused, 2);

  // Home jumps to first enabled item ('share')
  env.fireKeyDown('Home');
  assert.equal(share.focused, 3);

  // Programmatic focusin on 'restore' syncs roving tabIndex
  env.fireFocusIn(restore as unknown as EventTarget);
  assert.equal(restore.tabIndex, 0);
  assert.equal(share.tabIndex, -1);

  // Escape closes and restores focus to trigger
  const esc = env.fireKeyDown('Escape');
  assert.equal(esc.prevented, 1);
  assert.equal(esc.stopped, 1);
  assert.equal(closed, 1);

  cleanup();
  assert.equal(env.trigger.focused, 1);
});

test('R327: roleMode "listbox" syncs roving tabIndex to aria-selected option and focuses search input or selected option', () => {
  const env = createFakeEnv(['opt-1', 'opt-2', 'opt-3']);
  const [opt1, opt2, opt3] = env.controls as Array<
    FakeControl & { getAttribute?: (name: string) => string | null }
  >;
  opt2.getAttribute = (name: string) => (name === 'aria-selected' ? 'true' : null);

  const cleanup = attachPopoverFocusManagement({
    isNarrow: false,
    roleMode: 'listbox',
    getPanel: () => env.panel,
    getTrigger: () => env.trigger,
    onClose: () => {},
    win: env.win,
    doc: env.doc,
  });

  // Selected option receives roving tabIndex=0 and initial focus
  assert.equal(opt1.tabIndex, -1);
  assert.equal(opt2.tabIndex, 0);
  assert.equal(opt3.tabIndex, -1);
  assert.equal(opt2.focused, 1);

  env.fireKeyDown('ArrowUp');
  assert.equal(opt1.focused, 1);
  assert.equal(opt1.tabIndex, 0);
  assert.equal(opt2.tabIndex, -1);

  cleanup();
  assert.equal(env.trigger.focused, 1);
});
