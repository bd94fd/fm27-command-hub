import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createDomTestEnv } from '../testUtils/hookTestHarness.ts';
import {
  acquireBodyScrollLock,
  getFocusableElements,
  getMobileSheetFrameClasses,
  getScrollableSheetBodyAttributes,
  MobileSheetFrame,
  releaseBodyScrollLock,
  resetBodyScrollLockForTests,
} from './MobileSheetFrame.tsx';

test('getMobileSheetFrameClasses enforces bottom-anchored mobile sheet, 92dvh cap, and 44px close target', () => {
  const defaultClasses = getMobileSheetFrameClasses();
  const overlayTokens = defaultClasses.overlayClass.split(/\s+/);
  const surfaceTokens = defaultClasses.surfaceClass.split(/\s+/);
  const closeTokens = defaultClasses.closeButtonClass.split(/\s+/);

  assert.ok(overlayTokens.includes('items-end'));
  assert.ok(overlayTokens.includes('sm:items-center'));
  assert.ok(overlayTokens.includes('short-viewport:items-center'));
  assert.ok(overlayTokens.includes('short-viewport:py-2'));
  assert.ok(surfaceTokens.includes('max-h-[92dvh]'));
  assert.ok(surfaceTokens.includes('short-viewport:max-h-full'));
  assert.ok(surfaceTokens.includes('rounded-t-2xl'));
  assert.ok(surfaceTokens.includes('sm:rounded-2xl'));
  assert.ok(closeTokens.includes('min-h-[44px]'));
  assert.ok(closeTokens.includes('min-w-[44px]'));

  const paletteClasses = getMobileSheetFrameClasses({
    maxWidthClass: 'sm:max-w-xl',
    alignTopDesktop: true,
    zIndexClass: 'z-[80]',
  });
  const paletteOverlayTokens = paletteClasses.overlayClass.split(/\s+/);
  const paletteSurfaceTokens = paletteClasses.surfaceClass.split(/\s+/);
  assert.ok(overlayTokens.includes('z-50'));
  assert.ok(paletteOverlayTokens.includes('z-[80]'));
  assert.ok(!paletteOverlayTokens.includes('z-50'));
  assert.ok(paletteOverlayTokens.includes('sm:items-start'));
  assert.ok(paletteOverlayTokens.includes('short-viewport:items-center'));
  assert.ok(paletteOverlayTokens.includes('short-viewport:py-2'));
  assert.ok(paletteSurfaceTokens.includes('sm:max-w-xl'));
  assert.ok(paletteSurfaceTokens.includes('short-viewport:max-h-full'));
});

test('R784: getMobileSheetFrameClasses locks desktop outer overflow while preserving mobile and short-viewport scroll fallback', () => {
  const { surfaceClass } = getMobileSheetFrameClasses();
  const surfaceTokens = surfaceClass.split(/\s+/);

  assert.ok(surfaceTokens.includes('overflow-y-auto'));
  assert.ok(surfaceTokens.includes('overscroll-contain'));
  assert.ok(surfaceTokens.includes('desktop-shell:overflow-hidden'));
  assert.ok(surfaceTokens.includes('short-viewport:overflow-y-auto'));
  assert.equal(surfaceTokens.includes('overflow-hidden'), false);
  assert.ok(
    surfaceTokens.indexOf('desktop-shell:overflow-hidden') <
      surfaceTokens.indexOf('short-viewport:overflow-y-auto'),
    'short-viewport:overflow-y-auto must follow desktop-shell:overflow-hidden',
  );

  const indexCss = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
  const desktopVariantIndex = indexCss.indexOf('@custom-variant desktop-shell');
  const shortViewportVariantIndex = indexCss.indexOf('@custom-variant short-viewport');
  assert.ok(desktopVariantIndex >= 0, 'Expected @custom-variant desktop-shell in src/index.css');
  assert.ok(
    shortViewportVariantIndex > desktopVariantIndex,
    'Expected @custom-variant short-viewport after @custom-variant desktop-shell so short-viewport:overflow-y-auto overrides desktop-shell:overflow-hidden',
  );
});

test('body scroll lock uses reference counting across stacked modals', () => {
  resetBodyScrollLockForTests();
  const fakeDoc = {
    body: {
      style: { overflow: 'auto' },
    },
  } as unknown as Pick<Document, 'body'>;

  acquireBodyScrollLock(fakeDoc);
  assert.equal(fakeDoc.body.style.overflow, 'hidden');

  acquireBodyScrollLock(fakeDoc);
  assert.equal(fakeDoc.body.style.overflow, 'hidden');

  // Releasing one of two stacked sheets keeps body locked
  releaseBodyScrollLock(fakeDoc);
  assert.equal(fakeDoc.body.style.overflow, 'hidden');

  // Releasing final sheet restores original overflow value
  releaseBodyScrollLock(fakeDoc);
  assert.equal(fakeDoc.body.style.overflow, 'auto');

  // Extra release calls stay safe no-ops
  releaseBodyScrollLock(fakeDoc);
  assert.equal(fakeDoc.body.style.overflow, 'auto');
});

test('getFocusableElements keeps only tabbable controls for the focus trap', () => {
  const fakeContainer = {
    querySelectorAll: () =>
      [
        { tag: 'button', tabIndex: 0 },
        { tag: 'surface', tabIndex: -1 },
        { tag: 'input', tabIndex: 2 },
      ] as unknown as HTMLElement[],
  };
  const focusable = getFocusableElements(
    fakeContainer as unknown as Pick<HTMLElement, 'querySelectorAll'>,
  );
  assert.equal(focusable.length, 2);
  assert.deepEqual(
    focusable.map((el) => (el as unknown as { tag: string }).tag),
    ['button', 'input'],
  );
});

test('getScrollableSheetBodyAttributes sets tabIndex=0 only when overflowing and omits landmark ARIA', () => {
  assert.deepEqual(getScrollableSheetBodyAttributes(false), {});

  const overflowingAttrs = getScrollableSheetBodyAttributes(true);
  assert.deepEqual(overflowingAttrs, { tabIndex: 0 });
  assert.equal('role' in overflowingAttrs, false);
  assert.equal('aria-label' in overflowingAttrs, false);
  assert.equal('aria-labelledby' in overflowingAttrs, false);
});

test('src/index.css keeps an unlayered inset focus-visible offset for scrollable sheet bodies', () => {
  const indexCss = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
  assert.match(
    indexCss,
    /\[data-scrollable-table-region\]:focus-visible,\s*\[data-scrollable-sheet-body\]:focus-visible\s*\{\s*outline-offset:\s*-2px;\s*\}/,
  );
});

test('MobileSheetFrame toggles body tabIndex=0 on overflow and wraps sibling children for ResizeObserver', async () => {
  const env = createDomTestEnv();
  const originalResizeObserverDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'ResizeObserver',
  );
  const observedTargets: Element[] = [];
  const resizeCallbacks: Array<() => void> = [];

  class FakeResizeObserver {
    constructor(callback: () => void) {
      resizeCallbacks.push(callback);
    }
    observe(target: Element): void {
      observedTargets.push(target);
    }
    disconnect(): void {}
  }

  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: FakeResizeObserver,
    configurable: true,
    writable: true,
  });
  env.registerCleanup(() => {
    if (originalResizeObserverDescriptor) {
      Object.defineProperty(globalThis, 'ResizeObserver', originalResizeObserverDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).ResizeObserver;
    }
  });

  const container = env.document.createElement('div');
  env.document.body.appendChild(container);
  let root: Root | null = null;

  try {
    act(() => {
      root = createRoot(container);
      root.render(
        createElement(MobileSheetFrame, {
          isOpen: true,
          onClose: () => {},
          ariaLabel: 'Staff profile',
          bodyClassName: 'p-4 space-y-4',
          children: [
            createElement('section', { key: 'a' }, 'Attributes'),
            createElement('section', { key: 'b' }, 'Role Ratings'),
          ],
        }),
      );
    });

    const bodyEl = container.querySelector<HTMLElement>('[data-scrollable-sheet-body="true"]');
    assert.ok(bodyEl, 'Expected scrollable sheet body element');
    const bodyTokens = bodyEl.className.split(/\s+/);
    assert.ok(
      bodyTokens.includes('relative'),
      'Expected relative positioning on [data-scrollable-sheet-body="true"] to contain .sr-only and absolute descendants',
    );
    assert.ok(bodyTokens.includes('overflow-y-auto'));
    assert.ok(bodyTokens.includes('overscroll-contain'));
    assert.equal(bodyEl.getAttribute('tabindex'), null);
    assert.equal(bodyEl.getAttribute('role'), null);
    assert.equal(bodyEl.getAttribute('aria-label'), null);

    // Sibling children live inside one inner flow wrapper so observeContainerOverflow tracks all content.
    assert.equal(bodyEl.children.length, 1);
    const innerFlow = bodyEl.firstElementChild as HTMLElement;
    assert.equal(innerFlow.className, 'p-4 space-y-4');
    assert.equal(innerFlow.children.length, 2);
    assert.ok(observedTargets.includes(bodyEl));
    assert.ok(observedTargets.includes(innerFlow));

    // Simulate vertical overflow
    Object.defineProperty(bodyEl, 'clientHeight', { value: 300, configurable: true });
    Object.defineProperty(bodyEl, 'scrollHeight', { value: 640, configurable: true });
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    assert.equal(bodyEl.getAttribute('tabindex'), '0');
    assert.equal(bodyEl.getAttribute('role'), null);
    assert.equal(bodyEl.getAttribute('aria-label'), null);

    // Simulate content shrinking to fit viewport
    Object.defineProperty(bodyEl, 'scrollHeight', { value: 280, configurable: true });
    act(() => {
      for (const cb of resizeCallbacks) cb();
    });
    assert.equal(bodyEl.getAttribute('tabindex'), null);

    // Closing the sheet resets cleanly
    act(() => {
      root?.render(
        createElement(MobileSheetFrame, {
          isOpen: false,
          onClose: () => {},
          ariaLabel: 'Staff profile',
          children: createElement('div', null, 'Closed'),
        }),
      );
    });
    assert.equal(container.querySelector('[data-scrollable-sheet-body="true"]'), null);
  } finally {
    act(() => {
      root?.unmount();
    });
    await env.flushMicrotasks();
    container.remove();
    env.cleanup();
  }
});
