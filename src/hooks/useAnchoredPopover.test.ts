import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {
  attachAnchoredPopoverHandlers,
  computeAnchoredPopoverCoords,
  findAdjacentFocusable,
  isCompactPopoverViewport,
  isNarrowViewport,
  useAnchoredPopover,
} from './useAnchoredPopover.ts';
import { createComponentTestHarness, fireEvent, render, screen } from '../test/domTestHarness.ts';
import { COMPACT_SHELL_MEDIA_QUERY } from '../utils/viewportBreakpoints.ts';
import {
  attachModalDialogHandlers,
  getModalStackDepth,
  resetModalStackForTests,
} from './useModalDialog.ts';
import { resetBodyScrollLockForTests } from '../utils/focusTrap.ts';

interface FakeNode {
  id: string;
  tabIndex: number;
  focused: number;
  selected?: boolean;
  children: FakeNode[];
  enclosingModal?: FakeNode | null;
  focus: () => void;
  contains: (node: unknown) => boolean;
  querySelector: (selector: string) => FakeNode | null;
  querySelectorAll: () => FakeNode[];
  getClientRects: () => unknown[];
  closest: (selector: string) => FakeNode | null;
}

type Listener = (event: unknown) => void;

function createFakePopoverEnv() {
  const docListeners = new Map<string, Set<Listener>>();
  const winListeners = new Map<string, Set<Listener>>();

  const env = {
    doc: {
      body: null as unknown as FakeNode & { style: { overflow: string } },
      activeElement: null as FakeNode | null,
      addEventListener(type: string, fn: Listener) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: Listener) {
        docListeners.get(type)?.delete(fn);
      },
      dispatch(type: string, event: unknown) {
        for (const fn of [...(docListeners.get(type) ?? [])]) {
          fn(event);
        }
      },
      contains() {
        return true;
      },
      querySelector() {
        return null;
      },
    },
    win: {
      addEventListener(type: string, fn: Listener) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: Listener) {
        winListeners.get(type)?.delete(fn);
      },
      dispatch(type: string, event: Record<string, unknown> & { stopped?: boolean }) {
        for (const fn of [...(winListeners.get(type) ?? [])]) {
          if (event.stopped) break;
          fn(event);
        }
      },
    },
  };

  function makeNode(
    id: string,
    options: {
      tabIndex?: number;
      selected?: boolean;
      children?: FakeNode[];
      enclosingModal?: FakeNode | null;
    } = {},
  ): FakeNode {
    const node: FakeNode = {
      id,
      tabIndex: options.tabIndex ?? 0,
      focused: 0,
      selected: options.selected,
      children: options.children ?? [],
      enclosingModal: options.enclosingModal ?? null,
      focus: () => {
        node.focused += 1;
        env.doc.activeElement = node;
      },
      contains: (target: unknown) =>
        target === node || node.children.some((child) => child.contains(target)),
      querySelector: (selector: string) => {
        if (selector.includes('aria-selected="true"')) {
          return node.children.find((child) => child.selected) ?? null;
        }
        return null;
      },
      querySelectorAll: () => node.children,
      getClientRects: () => [{}],
      closest: (selector: string) => {
        if (selector.includes('aria-modal="true"')) return node.enclosingModal ?? null;
        return null;
      },
    };
    return node;
  }

  const bodyNode = makeNode('body', { tabIndex: -1 }) as FakeNode & {
    style: { overflow: string };
  };
  bodyNode.style = { overflow: '' };
  env.doc.body = bodyNode;

  return { ...env, makeNode };
}

test('isNarrowViewport matches Tailwind sm breakpoint (< 640px)', () => {
  assert.equal(isNarrowViewport(375), true);
  assert.equal(isNarrowViewport(639), true);
  assert.equal(isNarrowViewport(640), false);
  assert.equal(isNarrowViewport(1440), false);
});

test('isCompactPopoverViewport uses compact-shell by default and honors explicit pixel breakpoint overrides', () => {
  const makeWin = (innerWidth: number, innerHeight: number, compactMatch: boolean) => ({
    innerWidth,
    innerHeight,
    matchMedia: (query: string) => ({
      matches: query === COMPACT_SHELL_MEDIA_QUERY ? compactMatch : false,
    }),
  });

  // Landscape phone (844x390) and portrait tablet (768x1024) default to compact sheet
  assert.equal(isCompactPopoverViewport(makeWin(844, 390, true)), true);
  assert.equal(isCompactPopoverViewport(makeWin(768, 1024, true)), true);
  // Fine-pointer desktop (including short 1280x420 window) stays anchored popover
  assert.equal(isCompactPopoverViewport(makeWin(1280, 420, false)), false);
  assert.equal(isCompactPopoverViewport(null), false);

  // Explicit pixel breakpoint override takes precedence over compact-shell media query
  assert.equal(isCompactPopoverViewport(makeWin(844, 390, true), 640), false);
  assert.equal(isCompactPopoverViewport(makeWin(600, 900, false), 640), true);
});

test('computeAnchoredPopoverCoords clamps horizontally, flips above near bottom edge, and bounds maxHeight', () => {
  const leftAligned = computeAnchoredPopoverCoords({
    triggerRect: { top: 100, bottom: 132, left: 40, right: 68 },
    viewportWidth: 1280,
    viewportHeight: 800,
    maxWidth: 300,
    align: 'left',
  });
  assert.deepEqual(leftAligned, { top: 138, left: 32, width: 300, maxHeight: 654 });

  const rightAligned = computeAnchoredPopoverCoords({
    triggerRect: { top: 60, bottom: 92, left: 900, right: 1020 },
    viewportWidth: 1280,
    viewportHeight: 800,
    maxWidth: 320,
    align: 'right',
  });
  assert.deepEqual(rightAligned, { top: 98, left: 700, width: 320, maxHeight: 694 });

  // Near right edge clamps to viewportWidth - width - margin
  const clampedRight = computeAnchoredPopoverCoords({
    triggerRect: { top: 100, bottom: 132, left: 1180, right: 1220 },
    viewportWidth: 1280,
    viewportHeight: 800,
    maxWidth: 300,
    align: 'left',
  });
  assert.equal(clampedRight.left, 972);
  assert.equal(clampedRight.maxHeight, 654);

  // Near bottom edge flips above trigger and stays within viewport bounds
  const flippedAbove = computeAnchoredPopoverCoords({
    triggerRect: { top: 720, bottom: 752, left: 120, right: 148 },
    viewportWidth: 1280,
    viewportHeight: 800,
    maxWidth: 300,
    estimatedHeight: 180,
  });
  assert.equal(flippedAbove.top, 560);
  assert.equal(flippedAbove.maxHeight, 232);

  // Short desktop window (1280x420) clamps below when below has more room than above
  const shortDesktopBelow = computeAnchoredPopoverCoords({
    triggerRect: { top: 60, bottom: 92, left: 900, right: 1020 },
    viewportWidth: 1280,
    viewportHeight: 420,
    maxWidth: 320,
    align: 'right',
    estimatedHeight: 440,
  });
  assert.equal(shortDesktopBelow.top, 98);
  assert.equal(shortDesktopBelow.maxHeight, 314);
  assert.ok(shortDesktopBelow.top + shortDesktopBelow.maxHeight <= 420 - 8);

  // Short desktop window (1280x420) clamps above when above has more room than below
  const shortDesktopAbove = computeAnchoredPopoverCoords({
    triggerRect: { top: 340, bottom: 372, left: 900, right: 1020 },
    viewportWidth: 1280,
    viewportHeight: 420,
    maxWidth: 320,
    align: 'right',
    estimatedHeight: 440,
  });
  assert.equal(shortDesktopAbove.top, 8);
  assert.equal(shortDesktopAbove.maxHeight, 326);
  assert.ok(shortDesktopAbove.top + shortDesktopAbove.maxHeight <= 340);
});

test('findAdjacentFocusable locates next and previous controls inside body or enclosing modal', () => {
  const { doc, makeNode } = createFakePopoverEnv();
  const prevBtn = makeNode('prev');
  const triggerBtn = makeNode('trigger');
  const nextBtn = makeNode('next');
  doc.body.children = [prevBtn, triggerBtn, nextBtn];

  assert.equal(
    findAdjacentFocusable(triggerBtn as unknown as HTMLElement, 'next', doc as unknown as Document),
    nextBtn as unknown as HTMLElement,
  );
  assert.equal(
    findAdjacentFocusable(triggerBtn as unknown as HTMLElement, 'prev', doc as unknown as Document),
    prevBtn as unknown as HTMLElement,
  );
  assert.equal(findAdjacentFocusable(null, 'next', doc as unknown as Document), null);

  // Scoped to enclosing modal when trigger sits inside a modal sheet
  const modalNext = makeNode('modal-next');
  const modal = makeNode('modal', { tabIndex: -1 });
  const modalTrigger = makeNode('modal-trigger', { enclosingModal: modal });
  modal.children = [modalTrigger, modalNext];

  assert.equal(
    findAdjacentFocusable(
      modalTrigger as unknown as HTMLElement,
      'next',
      doc as unknown as Document,
    ),
    modalNext as unknown as HTMLElement,
  );
});

test('attachAnchoredPopoverHandlers moves initial focus, handles Escape/Tab/outside pointer/scroll, and coexists with modal stack', () => {
  resetModalStackForTests();
  resetBodyScrollLockForTests();
  const { doc, win, makeNode } = createFakePopoverEnv();

  const trigger = makeNode('trigger');
  const afterTrigger = makeNode('after-trigger');
  const outside = makeNode('outside');
  doc.body.children = [trigger, afterTrigger, outside];

  const closeBtn = makeNode('close-btn');
  const opt1 = makeNode('opt-1', { tabIndex: -1 });
  const opt2 = makeNode('opt-2', { tabIndex: 0, selected: true });
  const panel = makeNode('panel', {
    tabIndex: -1,
    children: [closeBtn, opt1, opt2],
  });

  // Underlying modal stays open when desktop popover handles Escape
  const modalClose = makeNode('modal-close');
  const modalSurface = makeNode('modal-surface', {
    tabIndex: -1,
    children: [modalClose, trigger],
  });
  let modalClosed = 0;
  const detachModal = attachModalDialogHandlers({
    layerId: Symbol('underlying-modal'),
    getSurface: () => modalSurface as unknown as HTMLElement,
    getRoot: () => modalSurface as unknown as HTMLElement,
    onClose: () => {
      modalClosed += 1;
    },
    isEscapeDisabled: () => false,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  let popoverClosed = 0;
  let repositioned = 0;
  const detachPopover = attachAnchoredPopoverHandlers({
    layerId: Symbol('desktop-popover'),
    getTrigger: () => trigger as unknown as HTMLElement,
    getPanel: () => panel as unknown as HTMLElement,
    onClose: () => {
      popoverClosed += 1;
    },
    onUpdatePosition: () => {
      repositioned += 1;
    },
    initialFocusSelector: '[role="option"][aria-selected="true"]',
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  // Initial focus lands on the selected option
  assert.equal(doc.activeElement, opt2);
  assert.equal(getModalStackDepth(), 2);

  // Resize and scroll reposition the popover
  win.dispatch('resize', {});
  win.dispatch('scroll', {});
  assert.equal(repositioned, 2);

  // Pointer inside trigger or panel does not close
  doc.dispatch('mousedown', { target: opt2 });
  doc.dispatch('mousedown', { target: trigger });
  assert.equal(popoverClosed, 0);

  // Tab from last focusable control (opt2) closes and advances to afterTrigger
  let tabPrevented = 0;
  win.dispatch('keydown', {
    key: 'Tab',
    shiftKey: false,
    preventDefault: () => {
      tabPrevented += 1;
    },
  });
  assert.equal(tabPrevented, 1);
  assert.equal(popoverClosed, 1);
  assert.equal(doc.activeElement, afterTrigger);

  // Shift+Tab from first focusable control (closeBtn) closes and returns to trigger
  closeBtn.focus();
  win.dispatch('keydown', {
    key: 'Tab',
    shiftKey: true,
    preventDefault: () => {
      tabPrevented += 1;
    },
  });
  assert.equal(tabPrevented, 2);
  assert.equal(popoverClosed, 2);
  assert.equal(doc.activeElement, trigger);

  // Escape closes ONLY popover, restores focus to trigger, and does NOT close underlying modal
  opt2.focus();
  const escEvent = {
    key: 'Escape',
    stopped: false,
    preventDefault: () => {},
    stopPropagation: () => {},
    stopImmediatePropagation: () => {
      escEvent.stopped = true;
    },
  };
  win.dispatch('keydown', escEvent);
  assert.equal(popoverClosed, 3);
  assert.equal(modalClosed, 0);
  assert.equal(doc.activeElement, trigger);

  // Outside pointer click closes popover without stealing focus
  outside.focus();
  doc.dispatch('mousedown', { target: outside });
  assert.equal(popoverClosed, 4);
  assert.equal(doc.activeElement, outside);

  detachPopover();
  assert.equal(getModalStackDepth(), 1);
  detachModal();
  assert.equal(getModalStackDepth(), 0);
});

test('R723: attachAnchoredPopoverHandlers covers default focus fallback, rAF focus recovery, non-top layer guard, and trigger Tab fallback', (t) => {
  resetModalStackForTests();
  resetBodyScrollLockForTests();

  const origRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const origCancelRaf = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');
  const rafCallbacks: FrameRequestCallback[] = [];
  let cancelledId: number | null = null;
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    },
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: (id: number) => {
      cancelledId = id;
    },
  });
  t.after(() => {
    if (origRaf) {
      Object.defineProperty(globalThis, 'requestAnimationFrame', origRaf);
    } else {
      Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
    }
    if (origCancelRaf) {
      Object.defineProperty(globalThis, 'cancelAnimationFrame', origCancelRaf);
    } else {
      Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
    }
    resetModalStackForTests();
    resetBodyScrollLockForTests();
  });

  const { doc, win, makeNode } = createFakePopoverEnv();
  const trigger = makeNode('only-trigger');
  const outside = makeNode('outside-el');
  // trigger is the last focusable in body so findAdjacentFocusable(trigger, 'next') returns null
  doc.body.children = [trigger];

  // Panel with NO focusable children -> falls back to focusing panel itself
  const emptyPanel = makeNode('empty-panel', { tabIndex: -1, children: [] });
  let closedCount = 0;

  const detach = attachAnchoredPopoverHandlers({
    layerId: Symbol('popover-a'),
    getTrigger: () => trigger as unknown as HTMLElement,
    getPanel: () => emptyPanel as unknown as HTMLElement,
    onClose: () => {
      closedCount += 1;
    },
    onUpdatePosition: () => {},
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  assert.equal(doc.activeElement, emptyPanel);

  // Move focus outside panel, then run rAF callback -> restores focus to panel
  outside.focus();
  assert.equal(doc.activeElement, outside);
  assert.equal(rafCallbacks.length, 1);
  rafCallbacks[0]!(16);
  assert.equal(doc.activeElement, emptyPanel);

  // Tab from panel when trigger has no next sibling -> closes and falls back to focusing trigger
  win.dispatch('keydown', {
    key: 'Tab',
    shiftKey: false,
    preventDefault: () => {},
  });
  assert.equal(closedCount, 1);
  assert.equal(doc.activeElement, trigger);

  // Non-top modal layer guard: push a higher layer, Escape and rAF must be ignored
  const upperLayer = Symbol('upper-modal');
  const detachUpper = attachModalDialogHandlers({
    layerId: upperLayer,
    getSurface: () => outside as unknown as HTMLElement,
    getRoot: () => outside as unknown as HTMLElement,
    onClose: () => {},
    isEscapeDisabled: () => false,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  win.dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {},
    stopPropagation: () => {},
  });
  assert.equal(closedCount, 1);
  rafCallbacks[0]!(32);
  assert.equal(doc.activeElement, outside);

  // Null target on pointerdown is ignored
  doc.dispatch('mousedown', { target: null });
  assert.equal(closedCount, 1);

  detachUpper();
  detach();
  assert.equal(cancelledId, 1);
});

test('R723: useAnchoredPopover hook manages desktop coords, narrow viewport mode, togglePopover, and closePopover focus restore', () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });
  try {
    function PopoverDemo() {
      const pop = useAnchoredPopover({ maxWidth: 280, align: 'right', estimatedHeight: 160 });
      return React.createElement(
        'div',
        null,
        React.createElement(
          'button',
          {
            ref: pop.triggerRef,
            type: 'button',
            onClick: pop.togglePopover,
          },
          'Toggle Popover',
        ),
        React.createElement('span', { 'data-testid': 'is-open' }, String(pop.open)),
        React.createElement('span', { 'data-testid': 'is-narrow' }, String(pop.isNarrow)),
        React.createElement('span', { 'data-testid': 'has-coords' }, String(Boolean(pop.coords))),
        pop.open
          ? React.createElement(
              'div',
              { ref: pop.panelRef, tabIndex: -1, 'data-testid': 'popover-panel' },
              React.createElement(
                'button',
                {
                  type: 'button',
                  onClick: () => pop.closePopover({ restoreFocus: true }),
                },
                'Close Popover',
              ),
            )
          : null,
      );
    }

    const view = render(React.createElement(PopoverDemo));
    const trigger = screen.getByRole('button', { name: 'Toggle Popover' });
    trigger.getBoundingClientRect = () =>
      ({
        top: 100,
        bottom: 132,
        left: 600,
        right: 720,
        width: 120,
        height: 32,
        x: 600,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect;

    // Open on desktop -> coords computed, panel rendered
    fireEvent.click(trigger);
    assert.equal(screen.getByTestId('is-open').textContent, 'true');
    assert.equal(screen.getByTestId('is-narrow').textContent, 'false');
    assert.equal(screen.getByTestId('has-coords').textContent, 'true');
    assert.ok(screen.getByTestId('popover-panel'));

    // Close via button restores focus to trigger
    fireEvent.click(screen.getByRole('button', { name: 'Close Popover' }));
    assert.equal(screen.getByTestId('is-open').textContent, 'false');
    assert.equal(harness.document.activeElement, trigger);

    // Toggle open and then toggle closed via trigger
    fireEvent.click(trigger);
    assert.equal(screen.getByTestId('is-open').textContent, 'true');
    fireEvent.click(trigger);
    assert.equal(screen.getByTestId('is-open').textContent, 'false');

    // Narrow viewport sets isNarrow=true and coords=null
    Object.defineProperty(harness.window, 'innerWidth', { value: 390, configurable: true });
    harness.matchMedia.setMatches((q) => q.includes('max-width: 1023px'));
    fireEvent.click(trigger);
    assert.equal(screen.getByTestId('is-open').textContent, 'true');
    assert.equal(screen.getByTestId('is-narrow').textContent, 'true');
    assert.equal(screen.getByTestId('has-coords').textContent, 'false');

    view.unmount();
  } finally {
    harness.cleanup();
  }
});
