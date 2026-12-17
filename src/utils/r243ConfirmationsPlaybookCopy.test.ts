import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppErrorBoundary } from '../components/AppErrorBoundary.tsx';
import { clearAllBrowserStorage } from '../hooks/useClearAllData.ts';
import {
  BUILT_IN_PLAYBOOK_TEMPLATES,
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  PERSONAL_PLAYBOOK_UPDATED_EVENT,
  cloneTemplateToCustomPlaybook,
  getActivePlaybook,
  subscribePersonalPlaybookUpdates,
  writePersonalPlaybookStore,
} from './personalPlaybook.ts';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R243: clearAllBrowserStorage pauses autosave when provided and clears persisted state, progression, chat history, and save cache', async () => {
  const events: string[] = [];

  await clearAllBrowserStorage({
    pauseAutosave: () => events.push('pauseAutosave'),
    cancelPendingRestore: () => events.push('cancelPendingRestore'),
    clearPersisted: async () => {
      events.push('clearPersisted');
    },
    loadClearModules: async () => [
      { clearProgressionArchive: () => events.push('clearProgression') },
      {
        clearAllSaveCache: async () => {
          events.push('clearSaveCache');
        },
      },
      { clearAllChatHistory: () => events.push('clearChatHistory') },
    ],
  });

  assert.deepEqual(events, [
    'pauseAutosave',
    'cancelPendingRestore',
    'clearPersisted',
    'clearProgression',
    'clearChatHistory',
    'clearSaveCache',
    'clearPersisted',
  ]);
});

test('R243: AppErrorBoundary hides raw error.message behind collapsed Technical details in both inline and overlay modes and arms a 5-second two-tap reset', () => {
  const inlineBoundary = new AppErrorBoundary({
    children: null,
    scopeLabel: 'Tactical War Room',
  });
  inlineBoundary.state = {
    hasError: true,
    errorMessage: 'TypeError: Cannot read properties of undefined (reading "roles")',
    lastReport: null,
    copyState: 'idle',
    retryCount: 0,
    confirmResetPending: false,
    isResetting: false,
    showTechnicalDetails: false,
  };

  const inlineCollapsedHtml = renderToStaticMarkup(inlineBoundary.render() as React.ReactElement);
  assert.match(inlineCollapsedHtml, /Technical details/);
  assert.match(inlineCollapsedHtml, /aria-expanded="false"/);
  assert.doesNotMatch(
    inlineCollapsedHtml,
    /Cannot read properties of undefined/,
    'Raw JS error message must be hidden while Technical details is collapsed',
  );
  assert.match(inlineCollapsedHtml, /Reset Local Cache &amp; Reload/);
  assert.doesNotMatch(inlineCollapsedHtml, /Tap Again to Confirm Reset/);

  // Armed confirmation state shows Tap Again to Confirm Reset + Cancel
  inlineBoundary.state = {
    ...inlineBoundary.state,
    confirmResetPending: true,
    showTechnicalDetails: true,
  };
  const inlineArmedHtml = renderToStaticMarkup(inlineBoundary.render() as React.ReactElement);
  assert.match(inlineArmedHtml, /Tap Again to Confirm Reset/);
  assert.match(inlineArmedHtml, />Cancel</);
  assert.match(inlineArmedHtml, /aria-expanded="true"/);
  assert.match(inlineArmedHtml, /Cannot read properties of undefined/);

  // Overlay fallback also hides raw error.message behind collapsed Technical details
  const overlayBoundary = new AppErrorBoundary({
    children: null,
    scopeLabel: 'Player Detail',
    mode: 'overlay',
    onClose: () => {},
  });
  overlayBoundary.state = {
    hasError: true,
    errorMessage: 'RangeError: Maximum call stack size exceeded',
    lastReport: null,
    copyState: 'idle',
    retryCount: 0,
    confirmResetPending: false,
    isResetting: false,
    showTechnicalDetails: false,
  };

  const overlayHtml = renderToStaticMarkup(overlayBoundary.render() as React.ReactElement);
  assert.match(overlayHtml, /Technical details/);
  assert.match(overlayHtml, /aria-expanded="false"/);
  assert.doesNotMatch(overlayHtml, /Maximum call stack size exceeded/);

  // Source contract: AppErrorBoundary delegates to shared clearAllBrowserStorage with untimed Escape-dismissible confirmation
  const boundarySrc = readSrc('src/components/AppErrorBoundary.tsx');
  assert.match(boundarySrc, /clearAllBrowserStorage/);
  assert.match(boundarySrc, /handleConfirmEscape/);
  assert.doesNotMatch(boundarySrc, /CONFIRM_WINDOW_MS/);
});

test('R243 + R320: PersonalPlaybookManager uses untimed useInlineConfirm delete confirmation and text-base sm:text-xs on all 6 editor fields', () => {
  const src = readSrc('src/components/playbook/PersonalPlaybookManager.tsx');
  assert.match(src, /useInlineConfirm/);
  assert.doesNotMatch(src, /CONFIRM_WINDOW_MS/);
  assert.match(src, /Tap Again to Delete/);
  assert.match(src, /handleRequestDeleteCustom/);
  assert.match(src, /handleCancelDelete/);

  const mobileInputMatches = src.match(/text-base sm:text-xs/g) ?? [];
  assert.equal(
    mobileInputMatches.length,
    6,
    `Expected all 6 input/textarea elements in PersonalPlaybookManager to use text-base sm:text-xs, found ${mobileInputMatches.length}`,
  );
});

test('R243: writePersonalPlaybookStore emits update event and AutoSyncWorkspace / useAnalystDispatch read active playbook name dynamically', () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const listeners = new Map<string, Set<(evt: unknown) => void>>();
  let dispatchedEvents: string[] = [];

  (globalThis as { window?: unknown }).window = {
    addEventListener: (type: string, fn: (evt: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (evt: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent: (evt: { type: string }) => {
      dispatchedEvents.push(evt.type);
      for (const fn of listeners.get(evt.type) ?? []) {
        fn(evt);
      }
      return true;
    },
  };

  try {
    const map = new Map<string, string>();
    const storage: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, val) => {
        map.set(key, val);
      },
    };

    let notifications = 0;
    const unsubscribe = subscribePersonalPlaybookUpdates(() => {
      notifications += 1;
    });

    const custom = cloneTemplateToCustomPlaybook(
      BUILT_IN_PLAYBOOK_TEMPLATES[0],
      'Zelzate High-Press 4-2-3-1',
    );
    writePersonalPlaybookStore({ activePlaybookId: custom.id, customPlaybooks: [custom] }, storage);

    assert.deepEqual(dispatchedEvents, [PERSONAL_PLAYBOOK_UPDATED_EVENT]);
    assert.equal(notifications, 1);
    assert.equal(
      getActivePlaybook({ activePlaybookId: custom.id, customPlaybooks: [custom] }).name,
      'Zelzate High-Press 4-2-3-1',
    );

    // Cross-tab storage event for the playbook key also triggers subscribers
    for (const fn of listeners.get('storage') ?? []) {
      fn({ key: PERSONAL_PLAYBOOK_STORAGE_KEY });
    }
    assert.equal(notifications, 2);

    unsubscribe();
    dispatchedEvents = [];
    writePersonalPlaybookStore(
      { activePlaybookId: BUILT_IN_PLAYBOOK_TEMPLATES[0].id, customPlaybooks: [custom] },
      storage,
    );
    assert.equal(notifications, 2, 'Unsubscribed listener should not fire');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }

  const dispatchSrc = readSrc('src/hooks/useAnalystDispatch.ts');
  assert.doesNotMatch(dispatchSrc, /Bobby Dean/);
  assert.match(dispatchSrc, /getActivePlaybook\(\)\.name/);

  const autoSyncSrc = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.doesNotMatch(autoSyncSrc, /Bobby Dean/);
  assert.match(autoSyncSrc, /subscribePersonalPlaybookUpdates/);
  assert.match(autoSyncSrc, /activePlaybookName/);
});

test('R326: AppErrorBoundary renders h1 when headingLevel={1}, h2 by default, and top-level boundaries opt into headingLevel={1}', () => {
  const defaultBoundary = new AppErrorBoundary({
    children: null,
    scopeLabel: 'Nested Panel',
  });
  defaultBoundary.state = {
    hasError: true,
    errorMessage: 'Panel boom',
    lastReport: null,
    copyState: 'idle',
    retryCount: 0,
    confirmResetPending: false,
    isResetting: false,
    showTechnicalDetails: false,
  };
  const defaultHtml = renderToStaticMarkup(defaultBoundary.render() as React.ReactElement);
  assert.match(defaultHtml, /<h2 class="heading-section text-white">/);
  assert.doesNotMatch(defaultHtml, /<h1\b/);

  const topLevelBoundary = new AppErrorBoundary({
    children: null,
    scopeLabel: 'Tactical War Room',
    headingLevel: 1,
  });
  topLevelBoundary.state = { ...defaultBoundary.state };
  const topLevelHtml = renderToStaticMarkup(topLevelBoundary.render() as React.ReactElement);
  assert.match(topLevelHtml, /<h1 class="heading-page text-white">/);
  assert.doesNotMatch(topLevelHtml, /<h2\b/);

  const mainSrc = readSrc('src/main.tsx');
  assert.match(mainSrc, /<AppErrorBoundary[^>]*headingLevel=\{1\}/);

  const mainContentSrc = readSrc('src/components/shell/AppMainContent.tsx');
  const topLevelMatches = mainContentSrc.match(/<AppErrorBoundary[^>]*headingLevel=\{1\}/g) ?? [];
  assert.equal(
    topLevelMatches.length,
    6,
    `Expected all 6 top-level tab AppErrorBoundary wrappers to pass headingLevel={1}, found ${topLevelMatches.length}`,
  );

  const lazyBoundarySrc = readSrc('src/components/LazyBoundary.tsx');
  assert.doesNotMatch(lazyBoundarySrc, /headingLevel=\{1\}/);
});
