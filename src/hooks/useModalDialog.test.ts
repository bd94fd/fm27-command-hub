import assert from 'node:assert/strict';
import test from 'node:test';
import { resetBodyScrollLockForTests } from '../utils/focusTrap.ts';
import {
  attachModalDialogHandlers,
  getModalStackDepth,
  isTopModalLayer,
  pushModalLayer,
  removeModalLayer,
  resetModalStackForTests,
} from './useModalDialog.ts';

interface FakeElement {
  id: string;
  tabIndex: number;
  focused: number;
  mounted: boolean;
  visible: boolean;
  children: FakeElement[];
  focus: () => void;
  contains: (node: unknown) => boolean;
  querySelectorAll: () => FakeElement[];
  getClientRects: () => unknown[];
  closest: () => null;
}

function makeFakeElement(
  id: string,
  doc: FakeDocument,
  options: {
    tabIndex?: number;
    children?: FakeElement[];
    mounted?: boolean;
    visible?: boolean;
  } = {},
): FakeElement {
  const el: FakeElement = {
    id,
    tabIndex: options.tabIndex ?? 0,
    focused: 0,
    mounted: options.mounted ?? true,
    visible: options.visible ?? true,
    children: options.children ?? [],
    focus: () => {
      el.focused += 1;
      doc.activeElement = el;
    },
    contains: (node: unknown) => node === el || el.children.some((child) => child.contains(node)),
    querySelectorAll: () => el.children,
    getClientRects: () => (el.visible ? [{}] : []),
    closest: () => null,
  };
  return el;
}

type Listener = (event: unknown) => void;

interface FakeDocument {
  body: { style: { overflow: string } };
  activeElement: FakeElement | null;
  listeners: Map<string, Set<Listener>>;
  addEventListener: (type: string, fn: Listener) => void;
  removeEventListener: (type: string, fn: Listener) => void;
  dispatch: (type: string, event: unknown) => void;
  contains: (node: unknown) => boolean;
  querySelector: (selector: string) => FakeElement | null;
  anchorButton: FakeElement | null;
}

function createFakeEnv() {
  const docListeners = new Map<string, Set<Listener>>();
  const winListeners = new Map<string, Set<Listener>>();

  const doc: FakeDocument = {
    body: { style: { overflow: '' } },
    activeElement: null,
    listeners: docListeners,
    anchorButton: null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type)!.add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of [...(docListeners.get(type) ?? [])]) {
        fn(event);
      }
    },
    contains(node: unknown) {
      return Boolean((node as FakeElement | null)?.mounted);
    },
    querySelector(selector: string) {
      if (selector === 'header button') return doc.anchorButton;
      return null;
    },
  };

  const win = {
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
  };

  return { doc, win };
}

test('modal layer stack tracks topmost layer, deduplicates re-pushes, and unwinds cleanly', () => {
  resetModalStackForTests();
  const base = Symbol('base');
  const nested = Symbol('nested');

  assert.equal(getModalStackDepth(), 0);
  assert.equal(isTopModalLayer(base), false);

  pushModalLayer(base);
  assert.equal(getModalStackDepth(), 1);
  assert.equal(isTopModalLayer(base), true);

  pushModalLayer(nested);
  assert.equal(getModalStackDepth(), 2);
  assert.equal(isTopModalLayer(base), false);
  assert.equal(isTopModalLayer(nested), true);

  // Re-pushing base lifts it to top without duplicating
  pushModalLayer(base);
  assert.equal(getModalStackDepth(), 2);
  assert.equal(isTopModalLayer(base), true);

  removeModalLayer(base);
  assert.equal(getModalStackDepth(), 1);
  assert.equal(isTopModalLayer(nested), true);

  removeModalLayer(nested);
  assert.equal(getModalStackDepth(), 0);
  assert.equal(isTopModalLayer(nested), false);

  // Removing a missing layer is a safe no-op
  removeModalLayer(base);
  assert.equal(getModalStackDepth(), 0);
});

test('stacked modals handle Escape and focusin only for the topmost modal and restore focus in order', () => {
  resetModalStackForTests();
  resetBodyScrollLockForTests();
  const { doc, win } = createFakeEnv();

  const pageOpener = makeFakeElement('page-opener', doc);
  const baseTrigger = makeFakeElement('metric-trigger', doc);
  const baseClose = makeFakeElement('base-close', doc);
  const baseSurface = makeFakeElement('base-surface', doc, {
    tabIndex: -1,
    children: [baseClose, baseTrigger],
  });
  const baseRoot = makeFakeElement('base-root', doc, {
    tabIndex: -1,
    children: [baseSurface],
  });

  const topClose = makeFakeElement('top-close', doc);
  const topSurface = makeFakeElement('top-surface', doc, {
    tabIndex: -1,
    children: [topClose],
  });
  const topRoot = makeFakeElement('top-root', doc, {
    tabIndex: -1,
    children: [topSurface],
  });

  const outsideControl = makeFakeElement('outside', doc);

  // Open base modal from pageOpener
  pageOpener.focus();
  let baseClosed = 0;
  const detachBase = attachModalDialogHandlers({
    layerId: Symbol('base-modal'),
    getSurface: () => baseSurface as unknown as HTMLElement,
    getRoot: () => baseRoot as unknown as HTMLElement,
    onClose: () => {
      baseClosed += 1;
    },
    isEscapeDisabled: () => false,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  assert.equal(doc.activeElement, baseClose);
  assert.equal(doc.body.style.overflow, 'hidden');

  // Move focus to the nested trigger inside base modal, then open top modal
  baseTrigger.focus();
  let topClosed = 0;
  const detachTop = attachModalDialogHandlers({
    layerId: Symbol('top-modal'),
    getSurface: () => topSurface as unknown as HTMLElement,
    getRoot: () => topRoot as unknown as HTMLElement,
    onClose: () => {
      topClosed += 1;
    },
    isEscapeDisabled: () => false,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  assert.equal(doc.activeElement, topClose);
  assert.equal(getModalStackDepth(), 2);

  // focusin on topClose (outside baseRoot) must NOT be stolen back by base modal
  doc.dispatch('focusin', { target: topClose });
  assert.equal(doc.activeElement, topClose);

  // focusin on outsideControl (outside topRoot) MUST be pulled back into top modal
  doc.dispatch('focusin', { target: outsideControl });
  assert.equal(doc.activeElement, topClose);
  assert.equal(topClose.focused, 2);

  // Escape closes ONLY the top modal, not the base modal
  let prevented = 0;
  const escapeEvent = {
    key: 'Escape',
    stopped: false,
    preventDefault: () => {
      prevented += 1;
    },
    stopImmediatePropagation: () => {
      escapeEvent.stopped = true;
    },
  };
  win.dispatch('keydown', escapeEvent);
  assert.equal(prevented, 1);
  assert.equal(topClosed, 1);
  assert.equal(baseClosed, 0);

  // Closing top modal restores focus to baseTrigger and leaves body scroll locked
  detachTop();
  assert.equal(doc.activeElement, baseTrigger);
  assert.equal(doc.body.style.overflow, 'hidden');
  assert.equal(getModalStackDepth(), 1);

  // Next Escape closes base modal and restores focus to pageOpener
  const secondEscape = {
    key: 'Escape',
    stopped: false,
    preventDefault: () => {
      prevented += 1;
    },
    stopImmediatePropagation: () => {
      secondEscape.stopped = true;
    },
  };
  win.dispatch('keydown', secondEscape);
  assert.equal(baseClosed, 1);

  detachBase();
  assert.equal(doc.activeElement, pageOpener);
  assert.equal(doc.body.style.overflow, '');
  assert.equal(getModalStackDepth(), 0);
});

test('attachModalDialogHandlers respects disableEscape, focusout recovery, and unmounted opener fallback', async () => {
  resetModalStackForTests();
  resetBodyScrollLockForTests();
  const { doc, win } = createFakeEnv();

  const anchor = makeFakeElement('header-anchor', doc);
  doc.anchorButton = anchor;

  const opener = makeFakeElement('ephemeral-opener', doc);
  opener.focus();

  const surface = makeFakeElement('empty-surface', doc, {
    tabIndex: -1,
    children: [],
  });
  const root = makeFakeElement('empty-root', doc, {
    tabIndex: -1,
    children: [surface],
  });

  let closed = 0;
  const detach = attachModalDialogHandlers({
    layerId: Symbol('no-esc-modal'),
    getSurface: () => surface as unknown as HTMLElement,
    getRoot: () => root as unknown as HTMLElement,
    onClose: () => {
      closed += 1;
    },
    isEscapeDisabled: () => true,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  // Surface itself receives focus when there are no focusable children
  assert.equal(doc.activeElement, surface);

  // Escape is ignored when disableEscape is true
  win.dispatch('keydown', {
    key: 'Escape',
    preventDefault: () => {},
  });
  assert.equal(closed, 0);

  // focusout to null triggers setTimeout recovery back to surface
  doc.activeElement = null;
  doc.dispatch('focusout', { relatedTarget: null });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(doc.activeElement, surface);

  // Unmounting opener before close falls back to findFocusAnchor()
  opener.mounted = false;
  detach();
  assert.equal(doc.activeElement, anchor);
});

test('nested modal falls back to underlying topmost modal surface when opener unmounts, and out-of-order unmount cleans up', () => {
  resetModalStackForTests();
  resetBodyScrollLockForTests();
  const { doc, win } = createFakeEnv();

  const baseClose = makeFakeElement('base-close', doc);
  const baseTrigger = makeFakeElement('ephemeral-nested-trigger', doc);
  const baseSurface = makeFakeElement('base-surface', doc, {
    tabIndex: -1,
    children: [baseClose, baseTrigger],
  });
  const baseRoot = makeFakeElement('base-root', doc, {
    tabIndex: -1,
    children: [baseSurface],
  });

  const topClose = makeFakeElement('top-close', doc);
  const topSurface = makeFakeElement('top-surface', doc, {
    tabIndex: -1,
    children: [topClose],
  });
  const topRoot = makeFakeElement('top-root', doc, {
    tabIndex: -1,
    children: [topSurface],
  });

  const detachBase = attachModalDialogHandlers({
    layerId: Symbol('base'),
    getSurface: () => baseSurface as unknown as HTMLElement,
    getRoot: () => baseRoot as unknown as HTMLElement,
    onClose: () => {},
    isEscapeDisabled: () => false,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  baseTrigger.focus();
  const detachTop = attachModalDialogHandlers({
    layerId: Symbol('top'),
    getSurface: () => topSurface as unknown as HTMLElement,
    getRoot: () => topRoot as unknown as HTMLElement,
    onClose: () => {},
    isEscapeDisabled: () => false,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  // Unmount the trigger inside base modal before closing top modal
  baseTrigger.mounted = false;
  detachTop();

  // Focus must fall back to the newly topmost modal surface (baseClose or baseSurface), not page anchor
  assert.equal(baseSurface.contains(doc.activeElement), true);
  assert.equal(getModalStackDepth(), 1);

  detachBase();
  assert.equal(getModalStackDepth(), 0);
});

test('R678: attachModalDialogHandlers passes preventScroll on initial focus, falls back if unsupported, and honors initialFocus: surface', () => {
  resetModalStackForTests();
  resetBodyScrollLockForTests();
  const { doc, win } = createFakeEnv();

  const focusCalls: Array<{ id: string; options: unknown }> = [];
  const footerBtn = makeFakeElement('footer-btn', doc);
  footerBtn.focus = ((options?: unknown) => {
    focusCalls.push({ id: 'footer-btn', options });
    footerBtn.focused += 1;
    doc.activeElement = footerBtn;
  }) as () => void;

  const surface = makeFakeElement('modal-surface', doc, {
    tabIndex: -1,
    children: [footerBtn],
  });
  surface.focus = ((options?: unknown) => {
    focusCalls.push({ id: 'modal-surface', options });
    surface.focused += 1;
    doc.activeElement = surface;
  }) as () => void;

  const root = makeFakeElement('modal-root', doc, {
    tabIndex: -1,
    children: [surface],
  });

  // initialFocus: 'surface' focuses surface with preventScroll: true even when children exist
  const detachSurface = attachModalDialogHandlers({
    layerId: Symbol('surface-focus-modal'),
    getSurface: () => surface as unknown as HTMLElement,
    getRoot: () => root as unknown as HTMLElement,
    onClose: () => {},
    isEscapeDisabled: () => false,
    initialFocus: 'surface',
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  assert.equal(doc.activeElement, surface);
  assert.deepEqual(focusCalls[0], { id: 'modal-surface', options: { preventScroll: true } });
  detachSurface();

  // Default first-focusable falls back cleanly when focus(options) throws
  let fallbackCalls = 0;
  footerBtn.focus = ((options?: unknown) => {
    if (options !== undefined) {
      throw new TypeError('FocusOptions unsupported');
    }
    fallbackCalls += 1;
    footerBtn.focused += 1;
    doc.activeElement = footerBtn;
  }) as () => void;

  const detachFallback = attachModalDialogHandlers({
    layerId: Symbol('fallback-focus-modal'),
    getSurface: () => surface as unknown as HTMLElement,
    getRoot: () => root as unknown as HTMLElement,
    onClose: () => {},
    isEscapeDisabled: () => false,
    doc: doc as unknown as Document,
    win: win as unknown as Window,
  });

  assert.equal(doc.activeElement, footerBtn);
  assert.equal(fallbackCalls, 1);
  detachFallback();
});
