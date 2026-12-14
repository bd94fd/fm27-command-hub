import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backupFileName,
  executeBackupExport,
  executeBackupImport,
  type BackupFileReaderLike,
} from './useBackupTransfer.ts';
import type { PersistableSnapshot } from './useSavePersistence.ts';
import type { FmHubPersistedState } from '../services/fmStorage.ts';
import type { FeedbackMessage } from '../utils/feedbackBus.ts';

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

test('the backup file is named after the in-game date', () => {
  assert.equal(backupFileName('11/08/2027'), 'fm27-hub-backup-11-08-2027.json');
  assert.equal(backupFileName('01/01/2028'), 'fm27-hub-backup-01-01-2028.json');
});

test('a save with no date yet still produces a valid file name', () => {
  assert.equal(backupFileName('--'), 'fm27-hub-backup---.json');
});

test('importBackup surfaces FileReader.onerror via onImportFailed', () => {
  let importedCount = 0;
  let failedCount = 0;
  const reader: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    error: new Error('Disk read failed'),
    readAsText() {
      this.onerror?.();
    },
  };

  executeBackupImport(
    new Blob(['{}'], { type: 'application/json' }),
    {
      onImport: () => {
        importedCount += 1;
      },
      onImportFailed: () => {
        failedCount += 1;
      },
    },
    { createFileReader: () => reader }
  );

  assert.equal(importedCount, 0);
  assert.equal(failedCount, 1);
});

test('importBackup calls onImportFailed for empty or whitespace-only backup files', async () => {
  for (const content of ['', '   \n\t  ']) {
    let importedCount = 0;
    let failedCount = 0;
    let importCalled = false;
    const reader: BackupFileReaderLike = {
      onload: null,
      onerror: null,
      readAsText() {
        void this.onload?.({ target: { result: content } });
      },
    };

    executeBackupImport(
      new Blob([content], { type: 'application/json' }),
      {
        onImport: () => {
          importedCount += 1;
        },
        onImportFailed: () => {
          failedCount += 1;
        },
      },
      {
        createFileReader: () => reader,
        importBackupJson: async () => {
          importCalled = true;
          return null;
        },
      }
    );

    assert.equal(importedCount, 0);
    assert.equal(failedCount, 1);
    assert.equal(importCalled, false);
  }
});

test('importBackup handles valid imports, null results, and thrown errors', async () => {
  const validState = {
    version: 1,
    lastSyncedAt: '2027-08-11T00:00:00.000Z',
    ...emptySnapshot(),
  } as FmHubPersistedState;

  const runCase = async (
    importBackupJson: (text: string) => Promise<FmHubPersistedState | null>
  ) => {
    const imported: FmHubPersistedState[] = [];
    let failedCount = 0;
    let onloadPromise: Promise<void> | undefined;
    const reader: BackupFileReaderLike = {
      onload: null,
      onerror: null,
      readAsText() {
        onloadPromise = Promise.resolve(this.onload?.({ target: { result: '{"version":1}' } }));
      },
    };

    executeBackupImport(
      new Blob(['{"version":1}'], { type: 'application/json' }),
      {
        onImport: (state) => imported.push(state),
        onImportFailed: () => {
          failedCount += 1;
        },
      },
      { createFileReader: () => reader, importBackupJson }
    );
    await onloadPromise;
    return { imported, failedCount };
  };

  const ok = await runCase(async () => validState);
  assert.equal(ok.imported.length, 1);
  assert.equal(ok.failedCount, 0);

  const invalid = await runCase(async () => null);
  assert.equal(invalid.imported.length, 0);
  assert.equal(invalid.failedCount, 1);

  const rejected = await runCase(async () => {
    throw new Error('Corrupted JSON');
  });
  assert.equal(rejected.imported.length, 0);
  assert.equal(rejected.failedCount, 1);
});

test('exportBackup reports errors via emitFeedback and does not invoke onExported', async () => {
  const toasts: Array<{ text: string; tone?: string }> = [];
  let exportedCount = 0;

  await executeBackupExport(
    emptySnapshot(),
    () => {
      exportedCount += 1;
    },
    {
      exportStoredJson: async () => {
        throw new Error('IndexedDB blocked');
      },
      notifyFeedback: (input) => {
        toasts.push({ text: input.text, tone: input.tone });
        return {
          id: 1,
          tone: input.tone ?? 'error',
          text: input.text,
          durationMs: 9000,
        } as FeedbackMessage;
      },
    }
  );

  assert.equal(exportedCount, 0);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]?.tone, 'error');
  assert.match(toasts[0]?.text ?? '', /Could not export campaign backup/);
});

test('exportBackup catches download failures and reports them via emitFeedback', async () => {
  const toasts: Array<{ text: string; tone?: string }> = [];
  let exportedCount = 0;

  await executeBackupExport(
    emptySnapshot(),
    () => {
      exportedCount += 1;
    },
    {
      exportStoredJson: async () => '{"version":1}',
      triggerDownload: () => {
        throw new Error('Blob URL failed');
      },
      notifyFeedback: (input) => {
        toasts.push({ text: input.text, tone: input.tone });
        return {
          id: 1,
          tone: input.tone ?? 'error',
          text: input.text,
          durationMs: 9000,
        } as FeedbackMessage;
      },
    }
  );

  assert.equal(exportedCount, 0);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]?.tone, 'error');
});

test('exportBackup emits info feedback when there is no save data to back up', async () => {
  const toasts: Array<{ text: string; tone?: string }> = [];
  let exportedCount = 0;

  await executeBackupExport(
    emptySnapshot(),
    () => {
      exportedCount += 1;
    },
    {
      exportStoredJson: async () => null,
      notifyFeedback: (input) => {
        toasts.push({ text: input.text, tone: input.tone });
        return {
          id: 1,
          tone: input.tone ?? 'info',
          text: input.text,
          durationMs: 6000,
        } as FeedbackMessage;
      },
    }
  );

  assert.equal(exportedCount, 0);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]?.tone, 'info');
});

test('exportBackup downloads the backup and invokes onExported on success', async () => {
  const downloaded: Array<{ json: string; filename: string }> = [];
  let exportedCount = 0;

  await executeBackupExport(
    emptySnapshot(),
    () => {
      exportedCount += 1;
    },
    {
      exportStoredJson: async () => '{"version":1}',
      triggerDownload: (json, filename) => downloaded.push({ json, filename }),
    }
  );

  assert.equal(exportedCount, 1);
  assert.deepEqual(downloaded, [
    { json: '{"version":1}', filename: 'fm27-hub-backup-11-08-2027.json' },
  ]);
});
