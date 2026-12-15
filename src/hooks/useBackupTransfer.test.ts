import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backupFileName,
  createGuardedAsyncRunner,
  runBackupExport,
  runBackupImportFile,
  type BackupFileReaderLike,
} from './useBackupTransfer.ts';
import type { PersistableSnapshot } from './useSavePersistence.ts';
import type { FmHubPersistedState } from '../services/fmStorage.ts';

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

test('runBackupExport surfaces errors via error feedback instead of failing silently', async () => {
  const notices: Array<{ text: string; tone?: string }> = [];
  let exportedCount = 0;
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const ok = await runBackupExport(
      emptySnapshot(),
      () => {
        exportedCount += 1;
      },
      {
        exportStoredJson: async () => {
          throw new Error('IndexedDB unavailable');
        },
        notifyFeedback: (input) => {
          notices.push(input);
          return { id: 1, tone: input.tone ?? 'info', text: input.text, durationMs: 5000 };
        },
      },
    );
    assert.equal(ok, false);
    assert.equal(exportedCount, 0);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].tone, 'error');
    assert.match(notices[0].text, /Could not export campaign backup/i);
  } finally {
    console.warn = originalWarn;
  }
});

test('runBackupExport emits info toast when no save data exists and succeeds when JSON is present', async () => {
  const notices: Array<{ text: string; tone?: string }> = [];
  const downloads: Array<{ json: string; fileName: string }> = [];
  let exportedCount = 0;

  const emptyResult = await runBackupExport(emptySnapshot(), () => {}, {
    exportStoredJson: async () => null,
    notifyFeedback: (input) => {
      notices.push(input);
      return { id: 1, tone: input.tone ?? 'info', text: input.text, durationMs: 5000 };
    },
  });
  assert.equal(emptyResult, false);
  assert.equal(notices[0]?.tone, 'info');

  const okResult = await runBackupExport(
    emptySnapshot(),
    () => {
      exportedCount += 1;
    },
    {
      exportStoredJson: async () => '{"version":1}',
      downloadFile: (json, fileName) => downloads.push({ json, fileName }),
      notifyFeedback: (input) => {
        notices.push(input);
        return { id: 2, tone: input.tone ?? 'info', text: input.text, durationMs: 5000 };
      },
    },
  );
  assert.equal(okResult, true);
  assert.equal(exportedCount, 1);
  assert.deepEqual(downloads, [
    { json: '{"version":1}', fileName: 'fm27-hub-backup-11-08-2027.json' },
  ]);

  const failedDownloadNotices: Array<{ text: string; tone?: string }> = [];
  const failedDownload = await runBackupExport(
    emptySnapshot(),
    () => {
      exportedCount += 1;
    },
    {
      exportStoredJson: async () => '{"version":1}',
      downloadFile: async () => false,
      notifyFeedback: (input) => {
        failedDownloadNotices.push(input);
        return { id: 3, tone: input.tone ?? 'info', text: input.text, durationMs: 5000 };
      },
    },
  );
  assert.equal(failedDownload, false);
  assert.equal(exportedCount, 1);
  assert.equal(failedDownloadNotices[0]?.tone, 'error');
});

test('runBackupImportFile calls onImportFailed on FileReader.onerror', () => {
  let failedCalls = 0;
  let importedCalls = 0;
  const fakeReader: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      this.onerror?.(new Error('Disk read failed'));
    },
  };

  runBackupImportFile(
    new Blob(['{}']),
    {
      onImport: () => {
        importedCalls += 1;
      },
      onImportFailed: () => {
        failedCalls += 1;
      },
    },
    { createReader: () => fakeReader },
  );

  assert.equal(importedCalls, 0);
  assert.equal(failedCalls, 1);
});

test('runBackupImportFile calls onImportFailed on empty or whitespace-only backup files', async () => {
  for (const content of ['', '   \n\t  ']) {
    let failedCalls = 0;
    let importedCalls = 0;
    let pendingLoad: Promise<void> | void = undefined;
    const fakeReader: BackupFileReaderLike = {
      onload: null,
      onerror: null,
      readAsText() {
        pendingLoad = this.onload?.({ target: { result: content } });
      },
    };

    runBackupImportFile(
      new Blob([content]),
      {
        onImport: () => {
          importedCalls += 1;
        },
        onImportFailed: () => {
          failedCalls += 1;
        },
      },
      { createReader: () => fakeReader },
    );
    await pendingLoad;

    assert.equal(importedCalls, 0);
    assert.equal(failedCalls, 1);
  }
});

test('runBackupImportFile imports valid JSON and calls onImportFailed when parsing fails or throws', async () => {
  const importedPayloads: FmHubPersistedState[] = [];
  let failedCalls = 0;
  let pendingLoad: Promise<void> | void = undefined;

  const validState = {
    version: 1,
    lastSyncedAt: '2027-08-11T00:00:00Z',
    ...emptySnapshot(),
  } as FmHubPersistedState;

  const readerSuccess: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      pendingLoad = this.onload?.({ target: { result: '{"version":1}' } });
    },
  };
  runBackupImportFile(
    new Blob(['{"version":1}']),
    {
      onImport: (state) => importedPayloads.push(state),
      onImportFailed: () => {
        failedCalls += 1;
      },
    },
    {
      createReader: () => readerSuccess,
      importJson: async () => validState,
    },
  );
  await pendingLoad;
  assert.equal(importedPayloads.length, 1);
  assert.equal(failedCalls, 0);

  const readerInvalid: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      pendingLoad = this.onload?.({ target: { result: 'not-json' } });
    },
  };
  runBackupImportFile(
    new Blob(['not-json']),
    {
      onImport: (state) => importedPayloads.push(state),
      onImportFailed: () => {
        failedCalls += 1;
      },
    },
    {
      createReader: () => readerInvalid,
      importJson: async () => null,
    },
  );
  await pendingLoad;
  assert.equal(failedCalls, 1);

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const readerThrows: BackupFileReaderLike = {
      onload: null,
      onerror: null,
      readAsText() {
        pendingLoad = this.onload?.({ target: { result: '{"corrupt":true}' } });
      },
    };
    runBackupImportFile(
      new Blob(['{"corrupt":true}']),
      {
        onImport: (state) => importedPayloads.push(state),
        onImportFailed: () => {
          failedCalls += 1;
        },
      },
      {
        createReader: () => readerThrows,
        importJson: async () => {
          throw new Error('Corrupted JSON');
        },
      },
    );
    await pendingLoad;
    assert.equal(failedCalls, 2);
  } finally {
    console.warn = originalWarn;
  }
});

test('createGuardedAsyncRunner toggles busy state, blocks concurrent re-entry, and resets on failure', async () => {
  const busyStates: boolean[] = [];
  const runGuarded = createGuardedAsyncRunner((busy) => busyStates.push(busy));

  let releaseFirst!: () => void;
  let startedCount = 0;

  const firstRun = runGuarded(async () => {
    startedCount += 1;
    await new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    return 'done';
  });

  // Concurrent click while in-flight must be ignored without overlapping storage work.
  const overlappingRun = runGuarded(async () => {
    startedCount += 1;
    return 'should-not-run';
  });

  assert.equal(await overlappingRun, undefined);
  assert.equal(startedCount, 1);
  assert.deepEqual(busyStates, [true]);

  releaseFirst();
  assert.equal(await firstRun, 'done');
  assert.deepEqual(busyStates, [true, false]);

  // Rejected tasks must still clear the busy flag so controls never get stuck disabled.
  await assert.rejects(
    () =>
      runGuarded(async () => {
        throw new Error('Storage boom');
      }),
    /Storage boom/,
  );
  assert.deepEqual(busyStates, [true, false, true, false]);
});
