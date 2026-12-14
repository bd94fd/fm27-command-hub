import assert from 'node:assert/strict';
import test from 'node:test';
import { attachPopoverFocus, type PopoverFocusDomDeps } from './usePopoverFocus.ts';
import { resetBodyScrollLockForTests } from '../utils/focusTrap.ts';

interface FakeNode {
  name: string;
  tabIndex: number;
  focused: number;
  mounted: boolean;
  getClientRects: () => unknown[];
  closest: () => null;
  focus: () => void;
}

function makeControl(name: string, onFocus?: (node: FakeNode) => void): FakeNode {
  const node: FakeNode = {
    name,
    tabIndex: 0,
    focused: 0,
    mounted: true,
    getClientRects: () => (node.mounted ? [{}] : []),
    closest: () => null,
    focus: () => {
      node.focused += 1;
      onFocus?.(node);
    },
  };
  return node;
}

function makeHarness(controls: FakeNode[] = []) {
  resetBodyScrollLockForTests();
  let activeElement: FakeNode | null = null;
  const keyListeners = new Set<(event: KeyboardEvent) => void>();
  const focusInListeners = new Set<(event: FocusEvent) => void>();
  const rafQueue: FrameRequestCallback[] = [];
  let cancelledRaf: number | null = null;

  const setActive = (node: FakeNode | null) => {
    activeElement = node;
  };

  const body = makeControl('body', setActive);
  (body as unknown as { style: { overflow: string } }).style = { overflow: '' };

  const trigger = makeControl('trigger', setActive);
  const anchor = makeControl('nav-anchor', setActive);
  const outside = makeControl('outside-btn', setActive);

  const panelControls = controls.map((c) => {
    const origFocus = c.focus;
    c.focus = () => {
      origFocus();
      setActive(c);
    };
    return c;
  });

  const panel = {
    name: 'panel',
    tabIndex: -1,
    focused: 0,
    focus: () => {
      panel.focused += 1;
      setActive(panel as unknown as FakeNode);
    },
    querySelectorAll: () => panelControls,
    contains: (node: unknown) =>
      node === panel || panelControls.includes(node as FakeNode),
  };

  const dom: PopoverFocusDomDeps = {
    win: {
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'keydown' && typeof listener === 'function') {
          keyListeners.add(listener as (event: KeyboardEvent) => void);
        }
      },
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'keydown' && typeof listener === 'function') {
          keyListeners.delete(listener as (event: KeyboardEvent) => void);
        }
      },
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
      cancelAnimationFrame: (id: number) => {
        cancelledRaf = id;
      },
    } as PopoverFocusDomDeps['win'],
    doc: {
      body: body as unknown as HTMLElement,
      get activeElement() {
        return activeElement as unknown as Element | null;
      },
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'focusin' && typeof listener === 'function') {
          focusInListeners.add(listener as (event: FocusEvent) => void);
        }
      },
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'focusin' && typeof listener === 'function') {
          focusInListeners.delete(listener as (event: FocusEvent) => void);
        }
      },
      contains: (node: unknown) => {
        if (node === trigger) return trigger.mounted;
        return true;
      },
      querySelector: (selector: string) => {
        if (selector === 'header button') return anchor as unknown as Element;
        return null;
      },
    } as PopoverFocusDomDeps['doc'],
  };

  const fireKey = (key: string, shiftKey = false) => {
    const evt = {
      key,
      shiftKey,
      prevented: 0,
      stopped: 0,
      preventDefault() {
        this.prevented += 1;
      },
      stopPropagation() {
        this.stopped += 1;
      },
    };
    for (const fn of keyListeners) {
      fn(evt as unknown as KeyboardEvent);
    }
    return evt;
  };

  const fireFocusIn = (target: unknown) => {
    for (const fn of focusInListeners) {
      fn({ target } as unknown as FocusEvent);
    }
  };

  return {
    dom,
    body: body as unknown as FakeNode & { style: { overflow: string } },
    trigger,
    anchor,
    outside,
    panel,
    panelControls,
    setActive,
    fireKey,
    fireFocusIn,
    runRaf: () => {
      for (const cb of rafQueue) cb(0);
    },
    getCancelledRaf: () => cancelledRaf,
    listenerCounts: () => ({
      key: keyListeners.size,
      focusIn: focusInListeners.size,
    }),
  };
}

test('attachPopoverFocus focuses first control on open, closes on Escape, and restores focus to trigger', () => {
  const closeBtn = makeControl('close');
  const optionBtn = makeControl('option');
  const h = makeHarness([closeBtn, optionBtn]);
  let closed = 0;

  const detach = attachPopoverFocus({
    isModal: false,
    getPanel: () => h.panel as unknown as HTMLElement,
    getTrigger: () => h.trigger as unknown as HTMLElement,
    onClose: () => {
      closed += 1;
    },
    dom: h.dom,
  });

  assert.equal(closeBtn.focused, 1);
  assert.equal(h.body.style.overflow, '');

  const esc = h.fireKey('Escape');
  assert.equal(closed, 1);
  assert.equal(esc.prevented, 1);
  assert.equal(esc.stopped, 1);

  detach();
  assert.equal(h.trigger.focused, 1);
  assert.deepEqual(h.listenerCounts(), { key: 0, focusIn: 0 });
  assert.equal(h.getCancelledRaf(), 1);
});

test('attachPopoverFocus falls back to focusing panel when no focusable descendants exist', () => {
  const h = makeHarness([]);
  const detach = attachPopoverFocus({
    isModal: false,
    getPanel: () => h.panel as unknown as HTMLElement,
    getTrigger: () => h.trigger as unknown as HTMLElement,
    onClose: () => {},
    dom: h.dom,
  });

  assert.equal(h.panel.focused, 1);
  detach();
  assert.equal(h.trigger.focused, 1);
});

test('attachPopoverFocus traps Tab, guards stray focusin, and locks body scroll in narrow modal mode', () => {
  const first = makeControl('first');
  const last = makeControl('last');
  const h = makeHarness([first, last]);

  const detach = attachPopoverFocus({
    isModal: true,
    getPanel: () => h.panel as unknown as HTMLElement,
    getTrigger: () => h.trigger as unknown as HTMLElement,
    onClose: () => {},
    dom: h.dom,
  });

  assert.equal(h.body.style.overflow, 'hidden');
  assert.equal(first.focused, 1);

  // Shift+Tab on first wraps to last
  const shiftTab = h.fireKey('Tab', true);
  assert.equal(shiftTab.prevented, 1);
  assert.equal(last.focused, 1);

  // Tab on last wraps back to first
  const tab = h.fireKey('Tab', false);
  assert.equal(tab.prevented, 1);
  assert.equal(first.focused, 2);

  // Stray focusin outside the modal is pulled back inside
  h.fireFocusIn(h.outside);
  assert.equal(first.focused, 3);

  detach();
  assert.equal(h.body.style.overflow, '');
  assert.equal(h.trigger.focused, 1);
});

test('attachPopoverFocus respects focusOnOpen: false for hover previews and avoids stealing focus on mouse leave', () => {
  const closeBtn = makeControl('close');
  const h = makeHarness([closeBtn]);
  h.setActive(h.outside);

  const detach = attachPopoverFocus({
    isModal: false,
    getPanel: () => h.panel as unknown as HTMLElement,
    getTrigger: () => h.trigger as unknown as HTMLElement,
    onClose: () => {},
    focusOnOpen: false,
    dom: h.dom,
  });

  // Hover open should not steal focus
  assert.equal(closeBtn.focused, 0);

  // Closing while focus stayed outside should not yank focus to trigger
  detach();
  assert.equal(h.trigger.focused, 0);
});

test('attachPopoverFocus restores focus via rAF late-mount fallback and falls back to nav anchor if trigger unmounts', () => {
  const closeBtn = makeControl('close');
  const h = makeHarness([closeBtn]);
  let panelReady = false;

  const detach = attachPopoverFocus({
    isModal: false,
    getPanel: () => (panelReady ? (h.panel as unknown as HTMLElement) : null),
    getTrigger: () => h.trigger as unknown as HTMLElement,
    onClose: () => {},
    dom: h.dom,
  });

  assert.equal(closeBtn.focused, 0);
  panelReady = true;
  h.runRaf();
  assert.equal(closeBtn.focused, 1);

  // Simulate trigger unmounting before close
  h.trigger.mounted = false;
  detach();
  assert.equal(h.trigger.focused, 0);
  assert.equal(h.anchor.focused, 1);
});
