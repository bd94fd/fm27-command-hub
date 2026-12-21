import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BackupRestoreConfirmModal } from './BackupRestoreConfirmModal.tsx';
import type { PendingBackupRestore } from '../hooks/useBackupTransfer.ts';
import type { FmHubPersistedState } from '../services/fmStorage.ts';

function makePendingRestore(): PendingBackupRestore {
  const state: FmHubPersistedState = {
    version: 1,
    lastSyncedAt: '2027-03-02T12:00:00.000Z',
    saveDate: '02/03/2027',
    nextFixture: 'Bayern Munich',
    leagueStandingSub: '#1',
    wageSpend: '£2.1M',
    balance: '£64.0M',
    clubName: 'Borussia Dortmund',
    players: [],
    matches: [],
    hydratedFmSave: null,
  };

  return {
    backup: {
      state,
      trackedScoutTargets: [],
      saveHistory: [],
    },
    currentSummary: {
      clubName: 'Arsenal',
      saveDate: '14 Oct 2026',
      playerCount: 28,
      matchCount: 14,
      trackedTargetsCount: 6,
      saveHistoryCount: 4,
    },
    incomingSummary: {
      clubName: 'Borussia Dortmund',
      saveDate: '02 Mar 2027',
      playerCount: 31,
      matchCount: 26,
      trackedTargetsCount: 9,
      saveHistoryCount: 7,
    },
  };
}

test('BackupRestoreConfirmModal renders accessible comparison dialog with both campaign summaries and actions', () => {
  const html = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: makePendingRestore(),
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );

  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  assert.match(html, /aria-labelledby="backup-restore-dialog-title"/);
  assert.match(html, /Replace active campaign\?/);
  assert.match(html, /Arsenal/);
  assert.match(html, /14 Oct 2026/);
  assert.match(html, /28 players/);
  assert.match(html, /14 matches/);
  assert.match(html, /6 tracked targets/);
  assert.match(html, /4 journey snapshots/);

  assert.match(html, /Borussia Dortmund/);
  assert.match(html, /02 Mar 2027/);
  assert.match(html, /31 players/);
  assert.match(html, /26 matches/);
  assert.match(html, /9 tracked targets/);
  assert.match(html, /7 journey snapshots/);

  assert.match(html, /role="alert"/);
  assert.match(html, /Unsaved changes in Arsenal will be overwritten/);
  assert.match(html, /Export Current Backup First/);
  assert.match(html, /Cancel/);
  assert.match(html, /Replace Active Save/);
});

test('BackupRestoreConfirmModal renders busy states with aria-busy and disabled actions while restoring or exporting', () => {
  const restoringHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: makePendingRestore(),
      isRestoring: true,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );

  assert.match(restoringHtml, /aria-busy="true"/);
  assert.match(restoringHtml, /Restoring…/);
  assert.match(restoringHtml, /disabled=""/);

  const exportingHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: makePendingRestore(),
      isRestoring: false,
      isExporting: true,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );

  assert.match(exportingHtml, /aria-busy="true"/);
  assert.match(exportingHtml, /Exporting Backup…/);
});

test('BackupRestoreConfirmModal displays current and incoming companion counts for v3 backups and legacy notice for v1/v2 backups', () => {
  const v3Pending = makePendingRestore();
  v3Pending.backup.backupFormatVersion = 3;
  v3Pending.backup.companionStores = {};
  v3Pending.currentSummary.companionSummary = {
    transferPlanMoves: 4,
    contractDecisions: 3,
    customPlaybooks: 2,
    hasCustomDna: true,
    analystChatTurns: 14,
    agentQuotes: 5,
    progressionSnapshots: 9,
    matchdayChecklists: 2,
    shortlistFilterPresets: 1,
    importedScoutingTargets: 2,
    mentoringPlans: 1,
    tacticRoleOverrides: 0,
    squadCustomColumns: 0,
    binaryDictionaryMappings: 0,
  };
  v3Pending.incomingSummary.backupFormatVersion = 3;
  v3Pending.incomingSummary.companionSummary = {
    transferPlanMoves: 3,
    contractDecisions: 2,
    customPlaybooks: 1,
    hasCustomDna: false,
    analystChatTurns: 8,
    agentQuotes: 3,
    progressionSnapshots: 6,
    matchdayChecklists: 1,
    shortlistFilterPresets: 0,
    importedScoutingTargets: 0,
    mentoringPlans: 0,
    tacticRoleOverrides: 0,
    squadCustomColumns: 0,
    binaryDictionaryMappings: 0,
  };

  const v3Html = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: v3Pending,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );

  assert.match(v3Html, /Full Backup/);
  assert.doesNotMatch(v3Html, /Backup v3|v3 backup|ten companion campaign stores/i);
  assert.match(v3Html, /saved plans, playbooks, notes, and history/);
  assert.match(v3Html, /Companion Data/);
  assert.match(v3Html, /7 transfer &amp; contract moves/);
  assert.match(v3Html, /2 custom playbooks · Custom DNA/);
  assert.match(v3Html, /14 analyst turns · 5 quotes/);
  assert.match(v3Html, /9 progression · 2 matchday/);
  assert.match(v3Html, /5 transfer &amp; contract moves/);
  assert.match(v3Html, /1 custom playbook · Default DNA/);
  assert.match(v3Html, /8 analyst turns · 3 quotes/);
  assert.match(v3Html, /6 progression · 1 matchday/);
  assert.doesNotMatch(v3Html, /data-testid="legacy-backup-notice"/);

  const legacyPending = makePendingRestore();
  legacyPending.backup.backupFormatVersion = 2;
  legacyPending.backup.companionStores = undefined;
  legacyPending.incomingSummary.backupFormatVersion = 2;
  legacyPending.incomingSummary.companionSummary = undefined;

  const legacyHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: legacyPending,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );

  assert.match(legacyHtml, /Older Backup/);
  assert.doesNotMatch(legacyHtml, /Backup v2|legacy v2|companion stores/i);
  assert.match(legacyHtml, /data-testid="legacy-backup-notice"/);
  assert.match(legacyHtml, /Older backup file:/);
  assert.match(legacyHtml, /Not included in this older backup/);
});

test('BackupRestoreConfirmModal enforces mobile safe-area padding, unified vertical scroll, flex-wrap footer, and 44px min-h-11 touch targets', () => {
  const html = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: makePendingRestore(),
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );

  // Backdrop safe-area insets on all four sides
  assert.match(html, /padding-top:calc\(1rem \+ env\(safe-area-inset-top, 0px\)\)/);
  assert.match(html, /padding-right:calc\(1rem \+ env\(safe-area-inset-right, 0px\)\)/);
  assert.match(html, /padding-bottom:calc\(1rem \+ env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(html, /padding-left:calc\(1rem \+ env\(safe-area-inset-left, 0px\)\)/);

  // Dialog container scrolls as one unit without trapping header/footer in overflow-hidden
  assert.match(
    html,
    /role="dialog"[^>]*class="[^"]*max-h-full[^"]*overflow-y-auto[^"]*overscroll-contain/,
  );
  assert.doesNotMatch(html, /max-h-\[90dvh\]/);
  assert.doesNotMatch(html, /overflow-hidden/);
  assert.doesNotMatch(html, /flex-1 overflow-y-auto/);

  // Footer action group wraps and all three buttons use min-h-11 (44px) without min-h-[38px]
  assert.match(html, /flex flex-wrap items-center justify-end/);
  assert.doesNotMatch(html, /min-h-\[38px\]/);
  const minH11Matches = html.match(/\bmin-h-11\b/g) ?? [];
  assert.equal(minH11Matches.length, 3, 'All three footer buttons must use min-h-11');
});

test('R424: BackupRestoreConfirmModal renders both current and incoming Save Chronicle chapter counts', () => {
  const pending = makePendingRestore();
  pending.currentSummary.chronicleChaptersCount = 1;
  pending.incomingSummary.chronicleChaptersCount = 5;

  const html = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );

  assert.match(html, /Save Chronicle/);
  assert.match(html, /1 chapter/);
  assert.match(html, /5 chapters/);
});

test('R579: BackupRestoreConfirmModal renders cross-club switch warning only when club names differ after normalization', () => {
  const differentClubPending = makePendingRestore();
  const differentClubHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: differentClubPending,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );
  assert.match(differentClubHtml, /data-testid="cross-club-warning"/);
  assert.match(
    differentClubHtml,
    /Switching clubs: you are replacing Arsenal with a backup from Borussia Dortmund\./,
  );

  const sameClubDifferentCase = makePendingRestore();
  sameClubDifferentCase.currentSummary.clubName = '  Arsenal  ';
  sameClubDifferentCase.incomingSummary.clubName = 'arsenal';
  const sameClubHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: sameClubDifferentCase,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );
  assert.doesNotMatch(sameClubHtml, /data-testid="cross-club-warning"/);

  const blankClubPending = makePendingRestore();
  blankClubPending.currentSummary.clubName = '   ';
  blankClubPending.incomingSummary.clubName = 'Borussia Dortmund';
  const blankClubHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: blankClubPending,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );
  assert.doesNotMatch(blankClubHtml, /data-testid="cross-club-warning"/);
});

test('R622: BackupRestoreConfirmModal labels the current card as Saved Campaign on This Device during Demo Mode', () => {
  const demoPending = makePendingRestore();
  demoPending.backup.backupFormatVersion = 3;
  demoPending.backup.companionStores = {};
  demoPending.replacesSavedDeviceCampaign = true;

  const fullHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: demoPending,
      isDemoMode: true,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );

  assert.match(fullHtml, /Replace saved campaign on this device\?/);
  assert.match(fullHtml, /Saved Campaign on This Device/);
  assert.match(fullHtml, /Saved on Device/);
  assert.match(fullHtml, /Confirming will exit Demo Mode/);
  assert.match(fullHtml, /rather than Sample Club FC/);
  assert.match(fullHtml, /not Demo Mode \(Sample Club FC\)/);
  assert.match(fullHtml, /Export Current Backup First/);
  assert.match(fullHtml, /Replace Saved Campaign/);

  const legacyDemoPending = makePendingRestore();
  legacyDemoPending.replacesSavedDeviceCampaign = true;
  const legacyHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: legacyDemoPending,
      isDemoMode: true,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );
  assert.match(legacyHtml, /Confirming will exit Demo Mode/);
  assert.match(legacyHtml, /Restoring this older backup will replace your saved squad/);

  const normalHtml = renderToStaticMarkup(
    React.createElement(BackupRestoreConfirmModal, {
      pending: makePendingRestore(),
      isDemoMode: false,
      isRestoring: false,
      isExporting: false,
      onConfirm: () => {},
      onExportFirst: () => {},
      onCancel: () => {},
    }),
  );
  assert.doesNotMatch(normalHtml, /Confirming will exit Demo Mode/);
});
