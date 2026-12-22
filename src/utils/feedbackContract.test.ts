import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PwaStatusBanners } from '../components/PwaStatusBanners';
import {
  __resetFeedbackBusForTests,
  emitFeedback,
  feedback,
  feedbackDuration,
  subscribeFeedback,
  type FeedbackMessage,
} from './feedbackBus';
import { runClearAllData } from '../hooks/clearAllDataRuntime';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

test('every message gets a fresh id so a repeat of the same text still renders', () => {
  __resetFeedbackBusForTests();
  const seen: number[] = [];
  const off = subscribeFeedback((m) => seen.push(m.id));
  feedback.success('Synced');
  feedback.success('Synced');
  off();
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0], seen[1]);
});

test('unsubscribing stops delivery', () => {
  __resetFeedbackBusForTests();
  let count = 0;
  const off = subscribeFeedback(() => {
    count += 1;
  });
  feedback.info('one');
  off();
  feedback.info('two');
  assert.equal(count, 1);
});

test('tone drives styling and screen-reader urgency', () => {
  __resetFeedbackBusForTests();
  assert.equal(emitFeedback({ text: 'ok' }).tone, 'success');
  assert.equal(feedback.error('bad').tone, 'error');
  assert.equal(feedback.info('note').tone, 'info');
  // An action without an explicit tone is informational, never a success claim.
  assert.equal(feedback.undo('Removed file', () => {}).tone, 'info');
});

test('errors stay up longer than confirmations, and actionable undo toasts persist until dismissed', () => {
  const errorDuration = feedbackDuration('error', false);
  const infoDuration = feedbackDuration('info', false);
  const successDuration = feedbackDuration('success', false);
  assert.equal(typeof errorDuration, 'number');
  assert.equal(typeof infoDuration, 'number');
  assert.equal(typeof successDuration, 'number');
  assert.ok((errorDuration as number) > (successDuration as number));
  assert.equal(feedbackDuration('info', true), null);
  assert.equal(feedbackDuration('success', true), null);
  assert.equal(feedbackDuration('error', true), null);
  assert.equal(feedback.undo('Removed file', () => {}).durationMs, null);
});

test('undo action is carried through untouched and runs on demand', async () => {
  __resetFeedbackBusForTests();
  let restored = 0;
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => {
    received.push(m);
  });
  const message = feedback.undo('Snapshot deleted', () => {
    restored += 1;
  });
  off();
  assert.equal(received[0]?.action?.label, 'Undo');
  assert.equal(restored, 0, 'undo must not run until it is asked for');
  await message.action?.run();
  assert.equal(restored, 1);
  // Rapid duplicate clicks must not execute the undo handler twice.
  await message.action?.run();
  assert.equal(restored, 1);
});

test('the toast host announces errors assertively and everything else politely', () => {
  const toast = read('src/components/FeedbackToast.tsx');
  // role, aria-live and aria-atomic must sit on the same element, or the live
  // region and the role can disagree about urgency.
  assert.match(
    toast,
    /role=\{isError \? 'alert' : 'status'\}\s+aria-live=\{isError \? 'assertive' : 'polite'\}\s+aria-atomic="true"/,
  );
  assert.match(toast, /Message timer paused/);
  // Pausing on hover and focus is what keeps an undo affordance reachable.
  assert.match(toast, /onPointerEnter=\{pause\}/);
  assert.match(toast, /onFocus=\{pause\}/);
  // The action dismisses first, so a re-render cannot strand a dead toast.
  assert.match(toast, /onDismiss\(id\);[\s\S]{0,120}await message\.action\.run\(\)/);
});

test('the toast anchors at the bottom above --bottom-dock-offset on mobile with a 44px dismiss target and bottom-right on desktop', () => {
  const toast = read('src/components/FeedbackToast.tsx');
  assert.match(
    toast,
    /top-auto\s+bottom-\[calc\(max\(var\(--bottom-dock-offset,0px\),env\(safe-area-inset-bottom,0px\)\)\+0\.75rem\)\]/,
  );
  assert.match(toast, /transition-\[bottom\]\s+duration-200/);
  assert.doesNotMatch(toast, /top-\[calc\(max\(var\(--app-header-offset/);
  assert.match(
    toast,
    /desktop-shell:top-auto\s+desktop-shell:bottom-\[calc\(var\(--bottom-dock-offset,0px\)\+3\.75rem\)\]\s+desktop-shell:justify-end\s+desktop-shell:px-6/,
  );
  assert.match(
    toast,
    /short-viewport:top-auto\s+short-viewport:bottom-\[calc\(max\(var\(--bottom-dock-offset,0px\),env\(safe-area-inset-bottom,0px\)\)\+0\.75rem\)\]\s+short-viewport:justify-end\s+short-viewport:px-4/,
  );
  assert.match(toast, /short-viewport:py-1\.5/);
  assert.doesNotMatch(toast, /\bmd:(?:top-auto|bottom-|justify-end|px-6)\b/);
  assert.match(toast, /min-h-\[44px\]\s+shrink-0[\s\S]*?desktop-shell:min-h-\[36px\]/);
  assert.match(
    toast,
    /min-h-\[44px\]\s+min-w-\[44px\][\s\S]*?desktop-shell:min-h-\[36px\]\s+desktop-shell:min-w-\[36px\]/,
  );
  assert.doesNotMatch(toast, /\bh-9\s+w-9\b/);
  assert.match(toast, /pointerType === 'touch'/);
  assert.match(toast, /aria-label="Dismiss message"/);
  assert.match(toast, /motion-safe:animate-feedback-in/);

  const app = read('src/CommandHubApp.tsx');
  assert.match(app, /new ResizeObserver\(measure\)/);
  assert.match(
    app,
    /const measure = \(\) => \{[\s\S]{0,220}requestAnimationFrame\([\s\S]{0,220}new ResizeObserver\(measure\)/,
  );
  assert.match(app, /cancelAnimationFrame\(frameId\)/);
  assert.match(app, /headerRef=\{headerRef\}/);
  assert.match(app, /'--app-header-offset':\s*headerHidden\s*\?\s*'0px'/);
  assert.match(app, /calc\(7\.25rem \+ env\(safe-area-inset-top, 0px\)\)/);

  const header = read('src/components/shell/AppHeader.tsx');
  assert.match(header, /headerRef\?: React\.RefObject<HTMLElement \| null>;/);
  assert.match(header, /<header[\s\S]*?ref=\{headerRef\}/);
});

test('motion yields to the OS reduce-motion preference', () => {
  const css = read('src/index.css');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /animation-duration: 0\.01ms !important/);
  assert.match(css, /transition-duration: 0\.01ms !important/);
  assert.match(css, /scroll-behavior: auto !important/);
  assert.match(css, /--animate-feedback-in: feedback-in 180ms ease-out/);
});

test('snapshot deletion offers a real undo that writes the point back', () => {
  const panel = read('src/components/SaveSnapshotDiffPanel.tsx');
  assert.match(
    panel,
    /const removed = snapshots\.find\(\(point\) => point\.cacheKey === cacheKey\)/,
  );
  assert.match(panel, /feedback\.undo\(/, 'deleting a snapshot must be reversible');
  assert.match(panel, /await putSaveHistoryPoint\(removed\)/);
  assert.match(panel, /feedback\.error\('Could not delete that snapshot/);
});

test('destructive clears confirm what happened, and clearing everything stays irreversible on purpose', () => {
  const panel = read('src/components/SaveSnapshotDiffPanel.tsx');
  assert.match(panel, /Snapshot history cleared/);
  const progression = read('src/components/SquadAnalyticsTable.tsx');
  assert.match(progression, /feedback\.success\('Progression archive cleared'\)/);
});

test('removing a chosen save file or screenshot can be undone', () => {
  const sync = read('src/components/AutoSyncWorkspace.tsx');
  assert.match(sync, /const removed = attachedFmFiles\.find/);
  assert.match(sync, /const removed = uploadedImages\[index\]/);
  assert.equal((sync.match(/feedback\.undo\(/g) ?? []).length, 2);
});

test('failures are reported as errors, not successes', () => {
  const app = read('src/CommandHubApp.tsx');
  assert.match(app, /tone: 'error'/);
  assert.doesNotMatch(app, /showGlobalToast\('Invalid FM27 backup file format\.'\)/);
  assert.match(
    app,
    /showGlobalToast = useCallback\(\(msg: string, tone: FeedbackTone = 'success'\)/,
  );
  assert.match(app, /emitFeedback\(\{ text: msg, tone \}\)/);
});

test('ShareReportModal propagates error tone for CSV, PNG, print, oversized link, and clipboard failures', () => {
  const overlays = read('src/components/shell/AppOverlays.tsx');
  assert.match(overlays, /onToast: \(message: string, tone\?: FeedbackTone\) => void;/);

  const modal = read('src/components/ShareReportModal.tsx');
  assert.match(modal, /onToast\?: \(message: string, tone\?: FeedbackTone\) => void;/);
  assert.match(modal, /notify = \(message: string, tone: FeedbackTone = 'success'\)/);
  assert.match(modal, /notify\('Could not save the CSV in this browser\.', 'error'\)/);
  assert.match(modal, /notify\('Could not build the PNG in this browser\.', 'error'\)/);
  assert.match(modal, /notify\('This browser would not open the print sheet\.', 'error'\)/);
  assert.match(modal, /notify\('This summary is too large to put in a link\.', 'error'\)/);
  assert.match(modal, /notify\('Could not copy the link\. Select it below instead\.', 'error'\)/);
  assert.match(modal, /notify\('Could not copy the link\. Select it instead\.', 'error'\)/);
});

test('RecruitmentWorkspace delegates controlled shortlist toasts to feedbackBus without a duplicate local toast overlay', () => {
  const workspace = read('src/components/RecruitmentWorkspace.tsx');
  assert.doesNotMatch(workspace, /toastMessage/);
  assert.doesNotMatch(workspace, /const showToast =/);
  assert.doesNotMatch(
    workspace,
    /z-50 flex items-center gap-2 rounded-xl border border-emerald-500\/50/,
  );
  assert.match(
    workspace,
    /if \(onToggleTrackTarget\) \{\s*onToggleTrackTarget\(target\);\s*return;\s*\}/,
  );
  assert.match(
    workspace,
    /feedback\.info\('Compare tray holds up to 3 players — remove one first\.'\)/,
  );
  assert.match(workspace, /feedback\.success\(`Pinned \$\{target\.name\} as Priority Target`\)/);
  assert.match(workspace, /feedback\.info\(`Unpinned \$\{target\.name\}`\)/);
});

test('AppHeader exposes disabled and aria-busy states with Loader2 spinners for Backup and Reset', () => {
  const app = read('src/CommandHubApp.tsx');
  assert.match(app, /isExportingBackup=\{isExporting\}/);
  assert.match(app, /isClearingMemory=\{isClearing\}/);

  const header = read('src/components/shell/AppHeader.tsx');
  assert.match(header, /isExportingBackup\?: boolean;/);
  assert.match(header, /isClearingMemory\?: boolean;/);
  assert.match(header, /disabled=\{isExportingBackup\}/);
  assert.match(header, /aria-busy=\{isExportingBackup \|\| undefined\}/);
  assert.match(header, /disabled=\{isClearingMemory\}/);
  assert.match(header, /aria-busy=\{isClearingMemory \|\| undefined\}/);
  assert.match(header, /Backing up…/);
  assert.match(header, /Clearing…/);
  assert.match(header, /<Loader2/);
});

test('runClearAllData clears caches on success and always resumes autosave even when storage fails', async () => {
  let paused = 0;
  let cancelled = 0;
  let resumed = 0;
  let cleared = 0;
  let resetNonce = 0;
  const toasts: string[] = [];
  const errors: string[] = [];

  const ok = await runClearAllData(
    {
      pauseAutosave: () => {
        paused += 1;
      },
      cancelPendingRestore: () => {
        cancelled += 1;
      },
      resumeAutosave: () => {
        resumed += 1;
      },
      onCleared: () => {
        cleared += 1;
      },
      onResetNonce: () => {
        resetNonce += 1;
      },
      showToast: (msg) => {
        toasts.push(msg);
      },
    },
    {
      clearPersisted: async () => {},
      clearProgression: () => {},
      clearSaveCache: async () => {},
      clearChatHistory: () => {},
      scheduleResume: (fn) => fn(),
      notifyError: (msg) => errors.push(msg),
    },
  );

  assert.equal(ok, true);
  assert.equal(paused, 1);
  assert.equal(cancelled, 1);
  assert.equal(resumed, 1);
  assert.equal(cleared, 1);
  assert.equal(resetNonce, 1);
  assert.deepEqual(toasts, ['All saved data and cached snapshots cleared.']);
  assert.deepEqual(errors, []);

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const failErrors: string[] = [];
    const failed = await runClearAllData(
      {
        pauseAutosave: () => {
          paused += 1;
        },
        cancelPendingRestore: () => {
          cancelled += 1;
        },
        resumeAutosave: () => {
          resumed += 1;
        },
        onCleared: () => {
          cleared += 1;
        },
        onResetNonce: () => {
          resetNonce += 1;
        },
        showToast: (msg) => {
          toasts.push(msg);
        },
      },
      {
        clearPersisted: async () => {
          throw new Error('IndexedDB locked');
        },
        clearProgression: () => {},
        clearSaveCache: async () => {},
        clearChatHistory: () => {},
        scheduleResume: (fn) => fn(),
        notifyError: (msg) => {
          failErrors.push(msg);
        },
      },
    );

    assert.equal(failed, false);
    assert.equal(resumed, 2, 'resumeAutosave must still run in finally when clearing fails');
    assert.equal(cleared, 1, 'onCleared must not fire on storage failure');
    assert.equal(failErrors.length, 1);
    assert.match(failErrors[0], /Could not clear saved data/i);
  } finally {
    console.warn = originalWarn;
  }
});

test('autosave persistence failure clears memory badge, shows dismissible storage warning banner with Export Backup, and recovers on save', () => {
  const app = read('src/CommandHubApp.tsx');
  assert.match(
    app,
    /onPersisted:\s*\(\)\s*=>\s*\{[\s\S]{0,120}setIsRestoredFromMemory\(true\)[\s\S]{0,120}setStorageWarningOpen\(false\)/,
  );
  assert.match(
    app,
    /onPersistFailed:\s*\(reason\)\s*=>\s*\{[\s\S]{0,120}setIsRestoredFromMemory\(false\)[\s\S]{0,120}setStorageWarningOpen\(true\)[\s\S]{0,120}emitFeedback\(\{ text: reason, tone: 'error' \}\)/,
  );
  assert.match(app, /showStorageWarning=\{storageWarningOpen\}/);
  assert.match(app, /onExportBackup=\{handleExportBackup\}/);

  const bannerHtml = renderToStaticMarkup(
    React.createElement(PwaStatusBanners, {
      isOnline: true,
      clubName: 'KVV Zelzate',
      hasLoadedSave: true,
      showStorageWarning: true,
      onExportBackup: () => {},
      onDismissStorageWarning: () => {},
      showUpdateBanner: false,
      onApplyUpdate: () => {},
      onDismissUpdate: () => {},
      showInstallBanner: false,
      canPromptInstall: false,
      isIosSafari: false,
      onPromptInstall: () => {},
      onDismissInstall: () => {},
    }),
  );
  assert.match(bannerHtml, /role="alert"/);
  assert.match(bannerHtml, /Autosave paused — browser storage is full/);
  assert.match(bannerHtml, /Export Backup/);
  assert.match(bannerHtml, /aria-label="Dismiss warning banner"/);

  const recoveryHtml = renderToStaticMarkup(
    React.createElement(PwaStatusBanners, {
      isOnline: true,
      clubName: 'Arsenal',
      hasLoadedSave: true,
      recoveryPreview: {
        checkpointStage: 'stage_1_squad',
        file: null,
        previousClubName: 'Wrexham',
      },
      onRestorePartialRecovery: () => {},
      onRetryPartialRecovery: () => {},
      onConfirmPartialRecovery: () => {},
      showUpdateBanner: false,
      onApplyUpdate: () => {},
      onDismissUpdate: () => {},
      showInstallBanner: false,
      canPromptInstall: false,
      isIosSafari: false,
      onPromptInstall: () => {},
      onDismissInstall: () => {},
    }),
  );
  assert.match(recoveryHtml, /data-testid="partial-recovery-banner"/);
  assert.match(recoveryHtml, /role="alert"/);
  assert.match(recoveryHtml, /Partial recovery preview — autosave paused \(Arsenal\)/);
  assert.match(recoveryHtml, /Stage 1 \(Club &amp; Squad\)/);
  assert.doesNotMatch(recoveryHtml, /stage_1_squad/);
  assert.match(recoveryHtml, /Restore Wrexham/);
  assert.match(recoveryHtml, /Retry Full Decode/);
  assert.match(recoveryHtml, /Keep Partial Club/);

  const partialFallbackHtml = renderToStaticMarkup(
    React.createElement(PwaStatusBanners, {
      isOnline: true,
      clubName: 'Arsenal',
      hasLoadedSave: true,
      recoveryPreview: {
        file: null,
        checkpointStage: 'partial',
        previousClubName: null,
      },
      onRestorePartialRecovery: () => {},
      onRetryPartialRecovery: () => {},
      onConfirmPartialRecovery: () => {},
      showUpdateBanner: false,
      onApplyUpdate: () => {},
      onDismissUpdate: () => {},
      showInstallBanner: false,
      canPromptInstall: false,
      isIosSafari: false,
      onPromptInstall: () => {},
      onDismissInstall: () => {},
    }),
  );
  assert.match(partialFallbackHtml, /Decode stopped at Partial Checkpoint\./);
  assert.doesNotMatch(partialFallbackHtml, /Decode stopped at partial\./);

  const offlineUpdateHtml = renderToStaticMarkup(
    React.createElement(PwaStatusBanners, {
      isOnline: false,
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      hasLoadedSave: true,
      showUpdateBanner: true,
      onApplyUpdate: () => {},
      onDismissUpdate: () => {},
      showInstallBanner: true,
      canPromptInstall: false,
      isIosSafari: true,
      onPromptInstall: () => {},
      onDismissInstall: () => {},
    }),
  );
  assert.match(offlineUpdateHtml, /14\/03\/2027/);
  assert.match(offlineUpdateHtml, /Update/i);

  // R577 follow-up: workspace-replacement transitions invoke resetImportBaseline (not only setRecoveryPreview(null))
  assert.match(
    app,
    /const clearStatusBanners = useCallback\(\(\) => \{[\s\S]*?resetImportBaselineRef\.current\?\.\(\);[\s\S]*?\}, \[\]\);/,
  );
  assert.match(
    app,
    /const handleLoadLatestTabState = useCallback\(\(\) => \{[\s\S]*?resetImportBaseline\(\);/,
  );
  assert.match(
    app,
    /onImport:\s*\(result\) => \{[\s\S]*?resetImportBaseline\(\);[\s\S]*?persistence\.syncKnownRevision\(result\.committedRevision\);/,
  );

  // R625/R631: handleRetryPartialRecovery and handleQuickFmFilePicked do not eagerly clear recoveryPreview;
  // fmSaveImportRuntime remains the single owner, retry emits partial_recovery_resolved('retried') and
  // forwards full-decode retry options, and the banner hides only while background sync is active.
  assert.match(
    app,
    /const handleRetryPartialRecovery = \(\) => \{\s*const file = recoveryPreview\?\.file \?\? null;\s*captureEvent\('partial_recovery_resolved', \{ outcome: 'retried' \}\);\s*setMobileHomeOpen\(false\);\s*selectTab\('sync', 'analyst'\);\s*if \(file\) \{\s*pendingQuickPickRetryRef\.current = false;\s*setExternalFmFileRequest\(\{\s*file,\s*entryPoint: 'partial_recovery_retry',\s*fastSyncOverride: false,\s*forceRefresh: true,\s*isRetry: true,\s*\}\);\s*\} else \{\s*pendingQuickPickRetryRef\.current = true;\s*quickFmFileInputRef\.current\?\.click\(\);\s*\}\s*\};/,
  );
  assert.match(
    app,
    /const handleQuickFmFilePicked = useCallback\(\s*\(e: React\.ChangeEvent<HTMLInputElement>\) => \{\s*const picked = e\.target\.files\?\.\[0\] \?\? null;\s*e\.target\.value = '';\s*if \(!picked\) return;\s*setMobileHomeOpen\(false\);\s*selectTab\('sync', 'analyst'\);\s*const isPartialRetry = pendingQuickPickRetryRef\.current;\s*const pendingEntryPoint = pendingQuickPickEntryPointRef\.current;\s*pendingQuickPickRetryRef\.current = false;\s*pendingQuickPickEntryPointRef\.current = null;\s*setExternalFmFileRequest\(\s*isPartialRetry\s*\?\s*\{\s*file: picked,\s*entryPoint: 'partial_recovery_retry',\s*fastSyncOverride: false,\s*forceRefresh: true,\s*isRetry: true,\s*\}\s*:\s*\{\s*file: picked,\s*entryPoint: pendingEntryPoint \?\? 'quick_sync',\s*\},\s*\);\s*\},\s*\[selectTab, setMobileHomeOpen\],\s*\);/,
  );
  assert.match(
    app,
    /const visibleRecoveryPreview = isBackgroundSyncActive \? null : recoveryPreview;/,
  );
  assert.match(app, /Boolean\(visibleRecoveryPreview\)/);
  assert.match(app, /recoveryPreview=\{visibleRecoveryPreview\}/);
});

test('backup transfer, shortlist undo, and data reset hooks enforce error guardrails', () => {
  const backup = read('src/hooks/backupTransferRuntime.ts');
  assert.match(backup, /reader\.onerror\s*=/);
  assert.match(backup, /if \(!text\.trim\(\)\)/);
  assert.match(backup, /tone: 'error'/);

  const recruitment = read('src/hooks/useRecruitmentState.ts');
  assert.match(recruitment, /saveTrackedScoutTargets/);
  assert.match(recruitment, /undoShortlistRemoval\(previous,\s*setTrackedTargets(?:,|\))/);

  const clearAll = read('src/hooks/clearAllDataRuntime.ts');
  assert.match(
    clearAll,
    /try\s*\{[\s\S]*?\}\s*catch[\s\S]*?finally\s*\{[\s\S]*?scheduleResume\(resumeAutosave\)/,
  );
  assert.match(clearAll, /notifyError\(/);
});
