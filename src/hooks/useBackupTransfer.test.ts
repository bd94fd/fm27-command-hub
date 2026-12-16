import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BACKUP_IMPORT_ERROR_MESSAGES,
  backupFileName,
  buildBackupComparisonSummary,
  commitBackupWithGuards,
  createGuardedAsyncRunner,
  getBackupImportErrorMessage,
  runBackupExport,
  runBackupImportFile,
  type BackupFileReaderLike,
  type BackupImportErrorCode,
  type CommitFmStateBackupResult,
  type ParsedFmStateBackup,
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

test('runBackupImportFile calls onImportFailed with file_read_error on FileReader.onerror', async () => {
  const reasons: BackupImportErrorCode[] = [];
  let importedCalls = 0;
  const fakeReader: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      this.onerror?.(new Error('Disk read failed'));
    },
  };

  await runBackupImportFile(
    new Blob(['{}']),
    {
      onImport: () => {
        importedCalls += 1;
      },
      onImportFailed: (reason) => {
        reasons.push(reason);
      },
    },
    { createReader: () => fakeReader },
  );

  assert.equal(importedCalls, 0);
  assert.deepEqual(reasons, ['file_read_error']);
});

test('runBackupImportFile calls onImportFailed with empty_file on empty or whitespace-only backup files', async () => {
  for (const content of ['', '   \n\t  ']) {
    const reasons: BackupImportErrorCode[] = [];
    let importedCalls = 0;
    const fakeReader: BackupFileReaderLike = {
      onload: null,
      onerror: null,
      readAsText() {
        this.onload?.({ target: { result: content } });
      },
    };

    await runBackupImportFile(
      new Blob([content]),
      {
        onImport: () => {
          importedCalls += 1;
        },
        onImportFailed: (reason) => {
          reasons.push(reason);
        },
      },
      { createReader: () => fakeReader },
    );

    assert.equal(importedCalls, 0);
    assert.deepEqual(reasons, ['empty_file']);
  }
});

test('runBackupImportFile commits immediately when no active campaign is loaded and emits typed errors for invalid JSON and schema', async () => {
  const importedResults: CommitFmStateBackupResult[] = [];
  const reasons: BackupImportErrorCode[] = [];
  const guardEvents: string[] = [];

  const validState = {
    version: 1,
    lastSyncedAt: '2027-08-11T00:00:00Z',
    ...emptySnapshot(),
  } as FmHubPersistedState;
  const parsedBackup: ParsedFmStateBackup = {
    state: validState,
    trackedScoutTargets: [],
    saveHistory: [],
  };

  const readerSuccess: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      this.onload?.({ target: { result: '{"version":1}' } });
    },
  };
  await runBackupImportFile(
    new Blob(['{"version":1}']),
    {
      hasActiveCampaign: false,
      pauseAutosave: () => guardEvents.push('pause'),
      cancelPendingRestore: () => guardEvents.push('cancel'),
      resumeAutosave: () => guardEvents.push('resume'),
      onImport: (result) => {
        guardEvents.push('onImport');
        importedResults.push(result);
      },
      onImportFailed: (reason) => reasons.push(reason),
    },
    {
      createReader: () => readerSuccess,
      parseJson: () => ({ ok: true, backup: parsedBackup }),
      commitBackup: async (backup) => {
        guardEvents.push('commit');
        return {
          ok: true,
          state: backup.state,
          trackedScoutTargets: backup.trackedScoutTargets,
          saveHistory: backup.saveHistory,
          persisted: true,
        };
      },
      scheduleResume: (fn) => fn(),
    },
  );
  assert.equal(importedResults.length, 1);
  assert.equal(importedResults[0].persisted, true);
  assert.equal(reasons.length, 0);
  assert.deepEqual(guardEvents, ['pause', 'cancel', 'commit', 'onImport', 'resume']);

  const readerBadJson: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      this.onload?.({ target: { result: '{broken' } });
    },
  };
  await runBackupImportFile(
    new Blob(['{broken']),
    {
      onImport: (result) => importedResults.push(result),
      onImportFailed: (reason) => reasons.push(reason),
    },
    {
      createReader: () => readerBadJson,
      parseJson: () => ({ ok: false, error: 'invalid_json' }),
    },
  );

  const readerBadSchema: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      this.onload?.({ target: { result: '{"players":"bad"}' } });
    },
  };
  await runBackupImportFile(
    new Blob(['{"players":"bad"}']),
    {
      onImport: (result) => importedResults.push(result),
      onImportFailed: (reason) => reasons.push(reason),
    },
    {
      createReader: () => readerBadSchema,
      parseJson: () => ({ ok: false, error: 'invalid_schema' }),
    },
  );

  assert.deepEqual(reasons, ['invalid_json', 'invalid_schema']);
});

test('runBackupImportFile defers commit to onNeedsConfirmation when an active campaign is loaded', async () => {
  let commitCalls = 0;
  let importCalls = 0;
  const confirmations: ParsedFmStateBackup[] = [];

  const parsedBackup: ParsedFmStateBackup = {
    state: {
      version: 1,
      lastSyncedAt: '2027-08-11T00:00:00Z',
      ...emptySnapshot(),
    },
    trackedScoutTargets: [],
    saveHistory: [],
  };

  const reader: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      this.onload?.({ target: { result: '{"version":1}' } });
    },
  };

  await runBackupImportFile(
    new Blob(['{"version":1}']),
    {
      hasActiveCampaign: true,
      onNeedsConfirmation: (backup) => {
        confirmations.push(backup);
      },
      onImport: () => {
        importCalls += 1;
      },
      onImportFailed: () => {
        assert.fail('Should not fail on valid backup');
      },
    },
    {
      createReader: () => reader,
      parseJson: () => ({ ok: true, backup: parsedBackup }),
      commitBackup: async () => {
        commitCalls += 1;
        throw new Error('Must not commit before confirmation');
      },
    },
  );

  assert.equal(commitCalls, 0);
  assert.equal(importCalls, 0);
  assert.equal(confirmations.length, 1);
  assert.equal(confirmations[0], parsedBackup);
});

test('commitBackupWithGuards always resumes autosave even when commitBackup throws', async () => {
  const events: string[] = [];
  const parsedBackup: ParsedFmStateBackup = {
    state: {
      version: 1,
      lastSyncedAt: '2027-08-11T00:00:00Z',
      ...emptySnapshot(),
    },
    trackedScoutTargets: [],
    saveHistory: [],
  };

  await assert.rejects(
    () =>
      commitBackupWithGuards(
        parsedBackup,
        {
          pauseAutosave: () => events.push('pause'),
          cancelPendingRestore: () => events.push('cancel'),
          resumeAutosave: () => events.push('resume'),
        },
        () => events.push('onImport'),
        {
          commitBackup: async () => {
            events.push('commit');
            throw new Error('Quota boom');
          },
          scheduleResume: (fn) => fn(),
        },
      ),
    /Quota boom/,
  );

  assert.deepEqual(events, ['pause', 'cancel', 'commit', 'resume']);
});

test('getBackupImportErrorMessage returns distinct plain-language messages for every typed error code', () => {
  const codes: BackupImportErrorCode[] = [
    'file_read_error',
    'empty_file',
    'invalid_json',
    'invalid_schema',
    'storage_write_failed',
  ];
  const messages = codes.map((code) => getBackupImportErrorMessage(code));
  assert.equal(new Set(messages).size, codes.length);
  for (const code of codes) {
    assert.equal(getBackupImportErrorMessage(code), BACKUP_IMPORT_ERROR_MESSAGES[code]);
    assert.ok(BACKUP_IMPORT_ERROR_MESSAGES[code].length > 10);
  }
});

test('buildBackupComparisonSummary normalizes club name and date fallbacks', () => {
  const summary = buildBackupComparisonSummary({
    clubName: '  ',
    saveDate: '',
    playerCount: 25,
    matchCount: 12,
    trackedTargetsCount: 4,
    saveHistoryCount: 3,
    fallbackClubName: 'Incoming Backup',
  });
  assert.deepEqual(summary, {
    clubName: 'Incoming Backup',
    saveDate: '--',
    playerCount: 25,
    matchCount: 12,
    trackedTargetsCount: 4,
    saveHistoryCount: 3,
  });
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

test('runBackupExport fallback path bundles companionStores when stored JSON is unavailable', async () => {
  const downloads: Array<{ json: string; fileName: string }> = [];
  const snapshotWithData: PersistableSnapshot = {
    ...emptySnapshot(),
    clubName: 'Bristol City',
    players: [
      {
        id: 'p1',
        name: 'Test Player',
        position: 'MC',
      } as PersistableSnapshot['players'][number],
    ],
  };

  const ok = await runBackupExport(snapshotWithData, () => {}, {
    exportStoredJson: async () => null,
    loadSaveHistory: async () => [],
    loadTrackedTargets: () => [],
    loadCompanionStores: () => ({
      clubDnaWeights: {
        physicalIntensity: 40,
        technicalSecurity: 30,
        tacticalDiscipline: 20,
        aerialDominance: 10,
      },
    }),
    downloadFile: (json, fileName) => downloads.push({ json, fileName }),
    notifyFeedback: (input) => ({
      id: 1,
      tone: input.tone ?? 'info',
      text: input.text,
      durationMs: 5000,
    }),
  });

  assert.equal(ok, true);
  assert.equal(downloads.length, 1);
  const parsed = JSON.parse(downloads[0].json) as {
    backupFormatVersion: number;
    companionStores: { clubDnaWeights?: { physicalIntensity: number } };
  };
  assert.equal(parsed.backupFormatVersion, 3);
  assert.equal(parsed.companionStores.clubDnaWeights?.physicalIntensity, 40);
});

test('R271: commitBackupWithGuards gates onImport on commit success and resumes autosave only after rollback finishes', async () => {
  const events: string[] = [];
  const failedReasons: BackupImportErrorCode[] = [];
  const parsedBackup: ParsedFmStateBackup = {
    state: {
      version: 1,
      lastSyncedAt: '2027-08-11T00:00:00Z',
      ...emptySnapshot(),
    },
    trackedScoutTargets: [],
    saveHistory: [],
  };

  const result = await commitBackupWithGuards(
    parsedBackup,
    {
      pauseAutosave: () => events.push('pause'),
      cancelPendingRestore: () => events.push('cancel'),
      resumeAutosave: () => events.push('resume'),
    },
    () => events.push('onImport'),
    {
      commitBackup: async (backup) => {
        events.push('commit-start');
        await Promise.resolve();
        events.push('rollback-complete');
        return {
          ok: false,
          state: backup.state,
          trackedScoutTargets: backup.trackedScoutTargets,
          saveHistory: backup.saveHistory,
          persisted: false,
          error: 'storage_write_failed',
        };
      },
      onImportFailed: (reason) => {
        events.push(`onImportFailed:${reason}`);
        failedReasons.push(reason);
      },
      scheduleResume: (fn) => fn(),
    },
  );

  assert.equal(result.ok, false);
  assert.equal(result.persisted, false);
  assert.deepEqual(failedReasons, ['storage_write_failed']);
  assert.deepEqual(events, [
    'pause',
    'cancel',
    'commit-start',
    'rollback-complete',
    'onImportFailed:storage_write_failed',
    'resume',
  ]);
});

test('R271: runBackupImportFile does not call onImport when commit fails and storage_write_failed copy states prior campaign remains intact', async () => {
  assert.match(BACKUP_IMPORT_ERROR_MESSAGES.storage_write_failed, /full or blocked/i);
  assert.match(BACKUP_IMPORT_ERROR_MESSAGES.storage_write_failed, /remains intact/i);

  let importCalls = 0;
  const failedReasons: BackupImportErrorCode[] = [];
  const events: string[] = [];
  const parsedBackup: ParsedFmStateBackup = {
    state: {
      version: 1,
      lastSyncedAt: '2027-08-11T00:00:00Z',
      ...emptySnapshot(),
    },
    trackedScoutTargets: [],
    saveHistory: [],
  };
  const reader: BackupFileReaderLike = {
    onload: null,
    onerror: null,
    readAsText() {
      this.onload?.({ target: { result: '{"version":1}' } });
    },
  };

  await runBackupImportFile(
    new Blob(['{"version":1}']),
    {
      hasActiveCampaign: false,
      pauseAutosave: () => events.push('pause'),
      cancelPendingRestore: () => events.push('cancel'),
      resumeAutosave: () => events.push('resume'),
      onImport: () => {
        importCalls += 1;
        events.push('onImport');
      },
      onImportFailed: (reason) => {
        failedReasons.push(reason);
        events.push(`failed:${reason}`);
      },
    },
    {
      createReader: () => reader,
      parseJson: () => ({ ok: true, backup: parsedBackup }),
      commitBackup: async (backup) => {
        events.push('commit-and-rollback');
        return {
          ok: false,
          state: backup.state,
          trackedScoutTargets: backup.trackedScoutTargets,
          saveHistory: backup.saveHistory,
          persisted: false,
          error: 'storage_write_failed',
        };
      },
      scheduleResume: (fn) => fn(),
    },
  );

  assert.equal(importCalls, 0);
  assert.deepEqual(failedReasons, ['storage_write_failed']);
  assert.deepEqual(events, [
    'pause',
    'cancel',
    'commit-and-rollback',
    'failed:storage_write_failed',
    'resume',
  ]);
});
