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
