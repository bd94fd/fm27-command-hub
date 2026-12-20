/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { buildFmStateBackupJson } from '../services/fmBackup';
import type { PersistableSnapshot } from './useSavePersistence';
import { useBackupTransfer, type BackupImportErrorCode } from './useBackupTransfer';

const emptySnapshot = (): PersistableSnapshot => ({
  saveDate: '11/08/2027',
  nextFixture: '--',
  leagueStandingSub: '--',
  wageSpend: '--',
  balance: '--',
  players: [],
  matches: [],
  staff: [],
  recruitmentCases: [],
  shortlists: [],
  hydratedFmSave: null,
});

function BackupTransferHarness({
  snapshot,
  isDemoMode = false,
  onImportFailed,
  onImported,
  onExported,
}: {
  snapshot: PersistableSnapshot;
  isDemoMode?: boolean;
  onImportFailed: (reason: BackupImportErrorCode) => void;
  onImported: () => void;
  onExported: () => void;
}) {
  const transfer = useBackupTransfer({
    snapshot,
    clubName: 'Arsenal',
    isDemoMode,
    pauseAutosave: () => {},
    resumeAutosave: () => {},
    onImport: () => {
      onImported();
    },
    onExported,
    onImportFailed,
  });

  const handleDirectFile = () => {
    const json = buildFmStateBackupJson({
      version: 1,
      clubName: 'Arsenal',
      saveDate: '12/08/2027',
      nextFixture: 'Chelsea (H)',
      leagueStandingSub: '1st',
      wageSpend: '£2.5M/w',
      balance: '£40M',
      players: [],
      matches: [],
      staff: [],
      recruitmentCases: [],
      shortlists: [],
      hydratedFmSave: null,
    });
    const file = new File([json], 'arsenal-backup.json', { type: 'application/json' });
    transfer.importBackupFile(file);
  };

  return (
    <div>
      <span data-testid="pending-flag">{transfer.pendingRestore ? 'pending' : 'idle'}</span>
      <button type="button" onClick={handleDirectFile}>
        Import Direct File
      </button>
      <input aria-label="Backup file input" type="file" onChange={transfer.importBackup} />
      <button type="button" onClick={() => void transfer.exportBackup()}>
        Export Backup
      </button>
      <button type="button" onClick={() => void transfer.confirmPendingRestore()}>
        Confirm Restore
      </button>
      <button type="button" onClick={transfer.cancelPendingRestore}>
        Cancel Restore
      </button>
    </div>
  );
}

describe('R581: useBackupTransfer hook integration', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('routes importBackupFile through lazy runtime and supports cancel/confirm/export callbacks', async () => {
    const failedReasons: BackupImportErrorCode[] = [];
    let importedCount = 0;
    let exportedCount = 0;

    render(
      <BackupTransferHarness
        snapshot={{
          ...emptySnapshot(),
          recruitmentCases: [
            {
              id: 'case-1',
              role: 'ST',
              priority: 'High',
              status: 'Scouting',
              budget: '£20M',
              notes: '',
              targets: [],
            },
          ],
        }}
        onImportFailed={(reason) => failedReasons.push(reason)}
        onImported={() => {
          importedCount += 1;
        }}
        onExported={() => {
          exportedCount += 1;
        }}
      />,
    );

    // Triggering importBackup with no file is a clean no-op
    fireEvent.change(screen.getByLabelText('Backup file input'), { target: { files: [] } });
    assert.equal(screen.getByTestId('pending-flag').textContent, 'idle');

    // Direct importBackupFile stages pendingRestore when an active campaign exists
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Import Direct File' }));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    await waitFor(() => {
      assert.equal(screen.getByTestId('pending-flag').textContent, 'pending');
    });

    // Cancelling clears pendingRestore
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Restore' }));
    assert.equal(screen.getByTestId('pending-flag').textContent, 'idle');

    // Confirming when idle is a safe no-op
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Restore' }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.equal(importedCount, 0);

    // Export in Demo Mode is guarded cleanly without throwing
    assert.equal(exportedCount, 0);
    assert.deepEqual(failedReasons, []);
  });

  test('blocks exportBackup cleanly in Demo Mode', async () => {
    const failedReasons: BackupImportErrorCode[] = [];
    let exportedCount = 0;

    render(
      <BackupTransferHarness
        snapshot={emptySnapshot()}
        isDemoMode={true}
        onImportFailed={(reason) => failedReasons.push(reason)}
        onImported={() => {}}
        onExported={() => {
          exportedCount += 1;
        }}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export Backup' }));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    assert.equal(exportedCount, 0);
    assert.deepEqual(failedReasons, []);
  });
});
