import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { waitForCondition } from '../testUtils/asyncSync.ts';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache.ts';
import {
  BACKUP_IMPORT_ERROR_MESSAGES,
  createLazyBackupControllerBridge,
  getBackupImportErrorMessage,
  type BackupFileReaderLike,
  type BackupImportErrorCode,
  type CommitFmStateBackupResult,
  type LazyBackupController,
  type ParsedFmStateBackup,
  type PendingBackupRestore,
} from './useBackupTransfer.ts';
import {
  backupFileName,
  buildBackupComparisonSummary,
  commitBackupWithGuards,
  confirmPendingBackupRestore,
  createBackupTransferController,
  createGuardedAsyncRunner,
  downloadBackupJsonFile,
  readBackupFileText,
  resolveBackupSaveDate,
  runBackupExport,
  runBackupImportFile,
  stagePendingBackupRestore,
} from './backupTransferRuntime.ts';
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
    'runtime_load_failed',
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

test('R310: readBackupFileText and runBackupImportFile catch synchronous readAsText throws, non-string results, parseJson throws, and commit rejections', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // 1. Synchronous readAsText throw
    const syncThrowResult = await readBackupFileText(new Blob(['{}']), () => ({
      onload: null,
      onerror: null,
      readAsText() {
        throw new Error('NotReadableError');
      },
    }));
    assert.deepEqual(syncThrowResult, { ok: false, reason: 'file_read_error' });

    // 2. Non-string onload result (ArrayBuffer) -> empty_file
    const nonStringResult = await readBackupFileText(new Blob(['{}']), () => ({
      onload: null,
      onerror: null,
      readAsText() {
        this.onload?.({ target: { result: new ArrayBuffer(4) } });
      },
    }));
    assert.deepEqual(nonStringResult, { ok: false, reason: 'empty_file' });

    // 3. parseJson synchronous throw -> invalid_json
    const parseReasons: BackupImportErrorCode[] = [];
    await runBackupImportFile(
      new Blob(['{"v":1}']),
      {
        onImport: () => assert.fail('Must not import when parseJson throws'),
        onImportFailed: (reason) => parseReasons.push(reason),
      },
      {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText() {
            this.onload?.({ target: { result: '{"v":1}' } });
          },
        }),
        parseJson: () => {
          throw new Error('Unexpected parser crash');
        },
      },
    );
    assert.deepEqual(parseReasons, ['invalid_json']);

    // 4. commitBackup rejection -> storage_write_failed (also with omitted optional guards)
    const commitReasons: BackupImportErrorCode[] = [];
    const parsedBackup: ParsedFmStateBackup = {
      state: {
        version: 1,
        lastSyncedAt: '2027-08-11T00:00:00Z',
        ...emptySnapshot(),
      },
      trackedScoutTargets: [],
      saveHistory: [],
    };
    await runBackupImportFile(
      new Blob(['{"v":1}']),
      {
        hasActiveCampaign: false,
        onImport: () => assert.fail('Must not import when commitBackup rejects'),
        onImportFailed: (reason) => commitReasons.push(reason),
      },
      {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText() {
            this.onload?.({ target: { result: '{"v":1}' } });
          },
        }),
        parseJson: () => ({ ok: true, backup: parsedBackup }),
        commitBackup: async () => {
          throw new Error('IDB transaction aborted');
        },
        scheduleResume: (fn) => fn(),
      },
    );
    assert.deepEqual(commitReasons, ['storage_write_failed']);
  } finally {
    console.warn = originalWarn;
  }
});

test('R310: stagePendingBackupRestore builds comparison summaries and gracefully falls back when save history lookup rejects', async () => {
  const currentSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    clubName: 'Snapshot Club',
    saveDate: '12/08/2027',
    players: [{ id: 'p1', name: 'Player One' } as PersistableSnapshot['players'][number]],
    matches: [{ id: 'm1' } as PersistableSnapshot['matches'][number]],
  };
  const incomingBackup: ParsedFmStateBackup = {
    backupFormatVersion: 3,
    state: {
      version: 1,
      lastSyncedAt: '2027-08-15T00:00:00Z',
      ...emptySnapshot(),
      clubName: 'Incoming FC',
      saveDate: '15/08/2027',
      players: [
        { id: 'p1', name: 'A' } as PersistableSnapshot['players'][number],
        { id: 'p2', name: 'B' } as PersistableSnapshot['players'][number],
      ],
      matches: [],
    },
    trackedScoutTargets: [{ uid: 10 } as ParsedFmStateBackup['trackedScoutTargets'][number]],
    saveHistory: [
      { id: 'h1' } as unknown as ParsedFmStateBackup['saveHistory'][number],
      { id: 'h2' } as unknown as ParsedFmStateBackup['saveHistory'][number],
    ],
    companionStores: {
      clubDnaWeights: {
        physicalIntensity: 40,
        technicalSecurity: 30,
        tacticalDiscipline: 20,
        aerialDominance: 10,
      },
    },
  };

  const staged = await stagePendingBackupRestore(
    incomingBackup,
    currentSnapshot,
    { clubName: 'Active Club', trackedTargetsCount: 3 },
    {
      listSaveHistoryPoints: async () => [
        { id: 'cur-1' } as unknown as ParsedFmStateBackup['saveHistory'][number],
      ],
      readCurrentCompanionStoresSummary: () => ({
        transferPlanMoves: 2,
        contractDecisions: 1,
        customPlaybooks: 0,
        hasCustomDna: false,
        analystChatTurns: 4,
        agentQuotes: 1,
        progressionSnapshots: 2,
        matchdayChecklists: 0,
        shortlistFilterPresets: 0,
        importedScoutingTargets: 0,
        mentoringPlans: 0,
        tacticRoleOverrides: 0,
        squadCustomColumns: 0,
        binaryDictionaryMappings: 0,
      }),
      summarizeCompanionStores: () => ({
        transferPlanMoves: 0,
        contractDecisions: 0,
        customPlaybooks: 0,
        hasCustomDna: true,
        analystChatTurns: 0,
        agentQuotes: 0,
        progressionSnapshots: 0,
        matchdayChecklists: 0,
        shortlistFilterPresets: 0,
        importedScoutingTargets: 0,
        mentoringPlans: 0,
        tacticRoleOverrides: 0,
        squadCustomColumns: 0,
        binaryDictionaryMappings: 0,
      }),
    },
  );

  assert.equal(staged.currentSummary.clubName, 'Active Club');
  assert.equal(staged.currentSummary.saveHistoryCount, 1);
  assert.equal(staged.currentSummary.trackedTargetsCount, 3);
  assert.equal(staged.currentSummary.companionSummary?.transferPlanMoves, 2);
  assert.equal(staged.incomingSummary.clubName, 'Incoming FC');
  assert.equal(staged.incomingSummary.playerCount, 2);
  assert.equal(staged.incomingSummary.saveHistoryCount, 2);
  assert.equal(staged.incomingSummary.backupFormatVersion, 3);
  assert.equal(staged.incomingSummary.companionSummary?.hasCustomDna, true);

  // History lookup rejection falls back to saveHistoryCount: 0 and default companion module
  const stagedFallback = await stagePendingBackupRestore(
    incomingBackup,
    currentSnapshot,
    {},
    {
      listSaveHistoryPoints: async () => {
        throw new Error('IndexedDB blocked');
      },
    },
  );
  assert.equal(stagedFallback.currentSummary.clubName, 'Snapshot Club');
  assert.equal(stagedFallback.currentSummary.saveHistoryCount, 0);
  assert.equal(stagedFallback.incomingSummary.companionSummary?.hasCustomDna, true);
});

test('R310: confirmPendingBackupRestore handles null pending, success, storage failure result, and thrown commit exception', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};

  const parsedBackup: ParsedFmStateBackup = {
    state: {
      version: 1,
      lastSyncedAt: '2027-08-11T00:00:00Z',
      ...emptySnapshot(),
    },
    trackedScoutTargets: [],
    saveHistory: [],
  };
  const pending: PendingBackupRestore = {
    backup: parsedBackup,
    currentSummary: buildBackupComparisonSummary({
      clubName: 'Old Club',
      saveDate: '10/08/2027',
      playerCount: 1,
      matchCount: 0,
      trackedTargetsCount: 0,
      saveHistoryCount: 0,
    }),
    incomingSummary: buildBackupComparisonSummary({
      clubName: 'New Club',
      saveDate: '11/08/2027',
      playerCount: 2,
      matchCount: 1,
      trackedTargetsCount: 0,
      saveHistoryCount: 0,
    }),
  };

  try {
    // 1. Null pending -> no-op
    let anyCalled = false;
    await confirmPendingBackupRestore(
      null,
      {
        pauseAutosave: () => {
          anyCalled = true;
        },
        cancelPendingRestore: () => {
          anyCalled = true;
        },
        resumeAutosave: () => {
          anyCalled = true;
        },
      },
      {
        clearPendingRestore: () => {
          anyCalled = true;
        },
        onImport: () => {
          anyCalled = true;
        },
        onImportFailed: () => {
          anyCalled = true;
        },
      },
    );
    assert.equal(anyCalled, false);

    // 2. Success -> clears pending and calls onImport
    const okEvents: string[] = [];
    await confirmPendingBackupRestore(
      pending,
      {
        pauseAutosave: () => okEvents.push('pause'),
        cancelPendingRestore: () => okEvents.push('cancel'),
        resumeAutosave: () => okEvents.push('resume'),
      },
      {
        clearPendingRestore: () => okEvents.push('clearPending'),
        onImport: () => okEvents.push('onImport'),
        onImportFailed: () => assert.fail('Must not fail'),
      },
      {
        commitBackup: async (b) => ({
          ok: true,
          state: b.state,
          trackedScoutTargets: b.trackedScoutTargets,
          saveHistory: b.saveHistory,
          persisted: true,
        }),
        scheduleResume: (fn) => fn(),
      },
    );
    assert.deepEqual(okEvents, ['pause', 'cancel', 'clearPending', 'onImport', 'resume']);

    // 3. Persisted=false -> clears pending, captures telemetry event, calls onImportFailed
    const failResultEvents: string[] = [];
    const capturedTelemetry: string[] = [];
    await confirmPendingBackupRestore(
      pending,
      {
        pauseAutosave: () => failResultEvents.push('pause'),
        cancelPendingRestore: () => failResultEvents.push('cancel'),
        resumeAutosave: () => failResultEvents.push('resume'),
      },
      {
        clearPendingRestore: () => failResultEvents.push('clearPending'),
        onImport: () => assert.fail('Must not call onImport on storage failure'),
        onImportFailed: (reason) => failResultEvents.push(`failed:${reason}`),
      },
      {
        commitBackup: async (b) => ({
          ok: false,
          state: b.state,
          trackedScoutTargets: b.trackedScoutTargets,
          saveHistory: b.saveHistory,
          persisted: false,
          error: 'storage_write_failed',
        }),
        scheduleResume: (fn) => fn(),
        captureEvent: (eventName) => {
          capturedTelemetry.push(eventName);
        },
      },
    );
    assert.deepEqual(capturedTelemetry, ['campaign_backup_restore_failed']);
    assert.deepEqual(failResultEvents, [
      'pause',
      'cancel',
      'clearPending',
      'failed:storage_write_failed',
      'resume',
    ]);

    // 4. Thrown commitBackup -> catches, clears pending, emits telemetry, reports storage_write_failed
    const throwEvents: string[] = [];
    const throwTelemetry: string[] = [];
    await confirmPendingBackupRestore(
      pending,
      {
        pauseAutosave: () => throwEvents.push('pause'),
        cancelPendingRestore: () => throwEvents.push('cancel'),
        resumeAutosave: () => throwEvents.push('resume'),
      },
      {
        clearPendingRestore: () => throwEvents.push('clearPending'),
        onImport: () => assert.fail('Must not call onImport when commit throws'),
        onImportFailed: (reason) => throwEvents.push(`failed:${reason}`),
      },
      {
        commitBackup: async () => {
          throw new Error('QuotaExceededError');
        },
        scheduleResume: (fn) => fn(),
        captureEvent: (eventName) => {
          throwTelemetry.push(eventName);
        },
      },
    );
    assert.deepEqual(throwTelemetry, ['campaign_backup_restore_failed']);
    assert.deepEqual(throwEvents, [
      'pause',
      'cancel',
      'resume',
      'clearPending',
      'failed:storage_write_failed',
    ]);
  } finally {
    console.warn = originalWarn;
  }
});

test('R310: createBackupTransferController orchestrates export, empty input, staged confirmation, cancel, failure telemetry, and confirmed commit', async () => {
  const activeSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    clubName: 'Bristol City',
    players: [{ id: 'p1', name: 'Player One' } as PersistableSnapshot['players'][number]],
  };
  const parsedBackup: ParsedFmStateBackup = {
    state: {
      version: 1,
      lastSyncedAt: '2027-08-11T00:00:00Z',
      ...emptySnapshot(),
      clubName: 'Restored FC',
    },
    trackedScoutTargets: [],
    saveHistory: [],
  };

  let pendingRestore: PendingBackupRestore | null = null;
  const busyExport: boolean[] = [];
  const busyImport: boolean[] = [];
  let exportedCount = 0;
  let importedCount = 0;
  const failedReasons: BackupImportErrorCode[] = [];
  const telemetryEvents: string[] = [];

  const depsRef: {
    current: Parameters<typeof createBackupTransferController>[0]['current'];
  } = {
    current: {
      snapshot: activeSnapshot,
      clubName: 'Bristol City',
      trackedTargetsCount: 1,
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      onImport: () => {
        importedCount += 1;
      },
      onExported: () => {
        exportedCount += 1;
      },
      onImportFailed: (reason: BackupImportErrorCode) => {
        failedReasons.push(reason);
      },
      pendingRestore,
    },
  };

  const controller = createBackupTransferController(
    depsRef,
    {
      setIsExporting: (b) => busyExport.push(b),
      setIsImporting: (b) => busyImport.push(b),
      setPendingRestore: (next) => {
        pendingRestore = next;
        depsRef.current.pendingRestore = next;
      },
    },
    {
      exportDeps: {
        exportStoredJson: async () => '{"version":1}',
        downloadFile: () => true,
      },
      importDeps: {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText(blob) {
            if (blob.size === 1) {
              this.onerror?.(new Error('bad'));
              return;
            }
            this.onload?.({ target: { result: '{"version":1}' } });
          },
        }),
        parseJson: () => ({ ok: true, backup: parsedBackup }),
      },
      stageDeps: {
        listSaveHistoryPoints: async () => [],
        readCurrentCompanionStoresSummary: () => ({
          transferPlanMoves: 0,
          contractDecisions: 0,
          customPlaybooks: 0,
          hasCustomDna: false,
          analystChatTurns: 0,
          agentQuotes: 0,
          progressionSnapshots: 0,
          matchdayChecklists: 0,
          shortlistFilterPresets: 0,
          importedScoutingTargets: 0,
          mentoringPlans: 0,
          tacticRoleOverrides: 0,
          squadCustomColumns: 0,
          binaryDictionaryMappings: 0,
        }),
        summarizeCompanionStores: () => undefined,
      },
      confirmDeps: {
        commitBackup: async (b) => ({
          ok: true,
          state: b.state,
          trackedScoutTargets: b.trackedScoutTargets,
          saveHistory: b.saveHistory,
          persisted: true,
        }),
        scheduleResume: (fn) => fn(),
      },
      captureEvent: (name) => {
        telemetryEvents.push(name);
      },
    },
  );

  // 1. Export
  await controller.exportBackup();
  assert.equal(exportedCount, 1);
  assert.deepEqual(busyExport, [true, false]);

  // 2. Empty file input -> no-op
  const emptyTarget = { files: [] as unknown as FileList, value: 'C:\\fake.json' };
  controller.importBackup({
    target: emptyTarget,
  } as unknown as import('react').ChangeEvent<HTMLInputElement>);
  assert.equal(emptyTarget.value, '');

  // 3. Valid file with active campaign -> stages pendingRestore
  const okFile = new File(['{"version":1}'], 'backup.json', { type: 'application/json' });
  controller.importBackup({
    target: { files: [okFile] as unknown as FileList, value: 'backup.json' },
  } as unknown as import('react').ChangeEvent<HTMLInputElement>);
  await waitForCondition(() => pendingRestore !== null, {
    message: 'Expected pendingRestore to be staged',
  });
  assert.ok(pendingRestore !== null);
  assert.equal((pendingRestore as PendingBackupRestore).incomingSummary.clubName, 'Restored FC');

  // 4. Cancel clears pendingRestore
  controller.cancelPendingRestore();
  assert.equal(pendingRestore, null);

  // 5. Re-stage and confirm -> commits and clears pendingRestore
  controller.importBackup({
    target: { files: [okFile] as unknown as FileList, value: 'backup.json' },
  } as unknown as import('react').ChangeEvent<HTMLInputElement>);
  await waitForCondition(() => pendingRestore !== null, {
    message: 'Expected pendingRestore to be re-staged',
  });
  assert.ok(pendingRestore);
  await controller.confirmPendingRestore();
  assert.equal(pendingRestore, null);
  assert.equal(importedCount, 1);

  // 6. Failing file read -> emits telemetry and calls onImportFailed
  const badFile = new File(['x'], 'bad.json', { type: 'application/json' });
  controller.importBackup({
    target: { files: [badFile] as unknown as FileList, value: 'bad.json' },
  } as unknown as import('react').ChangeEvent<HTMLInputElement>);
  await waitForCondition(() => failedReasons.length > 0, {
    message: 'Expected failedReasons to record file_read_error',
  });
  assert.deepEqual(failedReasons, ['file_read_error']);
  assert.deepEqual(telemetryEvents, ['campaign_backup_restore_failed']);
});

test('R381: runBackupExport prioritizes live in-memory edits and live trackedTargets over older stored JSON', async () => {
  const downloads: Array<{ json: string; fileName: string }> = [];
  let storedExportCalls = 0;
  let loadTrackedCalls = 0;
  let exportedCount = 0;

  const liveSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    clubName: 'Bristol City',
    saveDate: '19/09/2027',
    players: [
      {
        id: 'p-live',
        name: 'Unsaved Live Signing',
        position: 'ST',
      } as PersistableSnapshot['players'][number],
    ],
  };
  const liveTargets = [
    {
      uid: 777,
      name: 'Live Shortlist Striker',
      club: 'Lyon',
      position: 'ST',
    },
  ] as unknown as NonNullable<Parameters<typeof runBackupExport>[2]>['trackedTargets'];

  const ok = await runBackupExport(
    liveSnapshot,
    () => {
      exportedCount += 1;
    },
    {
      trackedTargets: liveTargets,
      exportStoredJson: async () => {
        storedExportCalls += 1;
        return JSON.stringify({
          version: 1,
          clubName: 'Stale Stored Club',
          saveDate: '01/08/2027',
          players: [{ id: 'p-stale', name: 'Stale Player' }],
        });
      },
      loadTrackedTargets: () => {
        loadTrackedCalls += 1;
        return [
          {
            uid: 1,
            name: 'Stale Stored Target',
            club: 'Old FC',
            position: 'DC',
          },
        ] as unknown as ReturnType<
          NonNullable<NonNullable<Parameters<typeof runBackupExport>[2]>['loadTrackedTargets']>
        >;
      },
      loadSaveHistory: async () => [],
      loadCompanionStores: () => ({}),
      downloadFile: (json, fileName) => downloads.push({ json, fileName }),
      notifyFeedback: (input) => ({
        id: 1,
        tone: input.tone ?? 'info',
        text: input.text,
        durationMs: 5000,
      }),
    },
  );

  assert.equal(ok, true);
  assert.equal(exportedCount, 1);
  assert.equal(storedExportCalls, 0);
  assert.equal(loadTrackedCalls, 0);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].fileName, 'fm27-hub-backup-19-09-2027.json');

  const parsed = JSON.parse(downloads[0].json) as {
    backupFormatVersion: number;
    clubName: string;
    saveDate: string;
    players: Array<{ id: string; name: string }>;
    trackedScoutTargets: Array<{ name: string }>;
  };
  assert.equal(parsed.backupFormatVersion, 3);
  assert.equal(parsed.clubName, 'Bristol City');
  assert.equal(parsed.saveDate, '19/09/2027');
  assert.equal(parsed.players[0]?.name, 'Unsaved Live Signing');
  assert.equal(parsed.trackedScoutTargets[0]?.name, 'Live Shortlist Striker');
});

test('R381: runBackupExport succeeds when browser storage fails during autosave and falls back to loadTrackedTargets only when omitted', async () => {
  const downloads: Array<{ json: string; fileName: string }> = [];
  let exportedCount = 0;

  const liveSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    clubName: 'Leeds United',
    saveDate: '24/10/2027',
    players: [
      {
        id: 'p-live-2',
        name: 'Quota-Safe Player',
        position: 'MC',
      } as PersistableSnapshot['players'][number],
    ],
  };

  const ok = await runBackupExport(
    liveSnapshot,
    () => {
      exportedCount += 1;
    },
    {
      exportStoredJson: async () => {
        throw new Error('QuotaExceededError');
      },
      loadSaveHistory: async () => {
        throw new Error('IndexedDB blocked');
      },
      loadTrackedTargets: () =>
        [
          {
            uid: 99,
            name: 'Stored Fallback Target',
            club: 'Ajax',
            position: 'DM',
          },
        ] as unknown as ReturnType<
          NonNullable<NonNullable<Parameters<typeof runBackupExport>[2]>['loadTrackedTargets']>
        >,
      loadCompanionStores: () => {
        throw new Error('localStorage blocked');
      },
      downloadFile: (json, fileName) => downloads.push({ json, fileName }),
      notifyFeedback: (input) => ({
        id: 1,
        tone: input.tone ?? 'info',
        text: input.text,
        durationMs: 5000,
      }),
    },
  );

  assert.equal(ok, true);
  assert.equal(exportedCount, 1);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].fileName, 'fm27-hub-backup-24-10-2027.json');
  const parsed = JSON.parse(downloads[0].json) as {
    backupFormatVersion: number;
    players: Array<{ name: string }>;
    trackedScoutTargets: Array<{ name: string }>;
    saveHistory: unknown[];
    companionStores: Record<string, unknown>;
  };
  assert.equal(parsed.backupFormatVersion, 3);
  assert.equal(parsed.players[0]?.name, 'Quota-Safe Player');
  assert.equal(parsed.trackedScoutTargets[0]?.name, 'Stored Fallback Target');
  assert.deepEqual(parsed.saveHistory, []);
  assert.deepEqual(parsed.companionStores, {});
});

test('R381: runBackupExport and createBackupTransferController block exports in Demo Mode with an info notice', async () => {
  const notices: Array<{ text: string; tone?: string }> = [];
  const downloads: Array<{ json: string; fileName: string }> = [];
  let storedExportCalls = 0;
  let exportedCount = 0;

  const demoSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    clubName: 'Sample FC',
    saveDate: '01/07/2027',
    players: [{ id: 'demo-1', name: 'Sample Player' } as PersistableSnapshot['players'][number]],
  };

  const ok = await runBackupExport(
    demoSnapshot,
    () => {
      exportedCount += 1;
    },
    {
      isDemoMode: true,
      exportStoredJson: async () => {
        storedExportCalls += 1;
        return '{"version":1,"clubName":"Hidden Real Club","saveDate":"15/11/2027"}';
      },
      downloadFile: (json, fileName) => downloads.push({ json, fileName }),
      notifyFeedback: (input) => {
        notices.push(input);
        return { id: 1, tone: input.tone ?? 'info', text: input.text, durationMs: 5000 };
      },
    },
  );

  assert.equal(ok, false);
  assert.equal(exportedCount, 0);
  assert.equal(storedExportCalls, 0);
  assert.equal(downloads.length, 0);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].tone, 'info');
  assert.match(notices[0].text, /Demo Mode/i);

  // Also verify createBackupTransferController forwards isDemoMode from depsRef.current
  const controllerNotices: Array<{ text: string; tone?: string }> = [];
  const depsRef: {
    current: Parameters<typeof createBackupTransferController>[0]['current'];
  } = {
    current: {
      snapshot: demoSnapshot,
      clubName: 'Sample FC',
      isDemoMode: true,
      trackedTargets: [],
      trackedTargetsCount: 0,
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      onImport: () => {},
      onExported: () => {
        exportedCount += 1;
      },
      onImportFailed: () => {},
      pendingRestore: null,
    },
  };
  const controller = createBackupTransferController(
    depsRef,
    {
      setIsExporting: () => {},
      setIsImporting: () => {},
      setPendingRestore: () => {},
    },
    {
      exportDeps: {
        downloadFile: (json, fileName) => downloads.push({ json, fileName }),
        notifyFeedback: (input) => {
          controllerNotices.push(input);
          return { id: 2, tone: input.tone ?? 'info', text: input.text, durationMs: 5000 };
        },
      },
    },
  );

  await controller.exportBackup();
  assert.equal(exportedCount, 0);
  assert.equal(downloads.length, 0);
  assert.equal(controllerNotices[0]?.tone, 'info');
  assert.match(controllerNotices[0]?.text ?? '', /Demo Mode/i);
});

test('R381: empty in-memory snapshot falls back to stored JSON and derives filename from the stored payload saveDate', async () => {
  const downloads: Array<{ json: string; fileName: string }> = [];
  let exportedCount = 0;

  const emptyWithPlaceholderDate: PersistableSnapshot = {
    ...emptySnapshot(),
    saveDate: '--',
  };
  const storedJson = JSON.stringify({
    version: 1,
    backupFormatVersion: 3,
    clubName: 'Stored Campaign FC',
    saveDate: '05/12/2027',
    players: [{ id: 'p-stored', name: 'Stored Player' }],
  });

  const ok = await runBackupExport(
    emptyWithPlaceholderDate,
    () => {
      exportedCount += 1;
    },
    {
      exportStoredJson: async () => storedJson,
      downloadFile: (json, fileName) => downloads.push({ json, fileName }),
      notifyFeedback: (input) => ({
        id: 1,
        tone: input.tone ?? 'info',
        text: input.text,
        durationMs: 5000,
      }),
    },
  );

  assert.equal(ok, true);
  assert.equal(exportedCount, 1);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].fileName, 'fm27-hub-backup-05-12-2027.json');
  assert.equal(downloads[0].json, storedJson);
  assert.equal(resolveBackupSaveDate('not-json', '11/08/2027'), '11/08/2027');
  assert.equal(resolveBackupSaveDate('{"saveDate":"  "}', '11/08/2027'), '11/08/2027');
});

test('R424: runBackupExport includes Chronicle chapters and stagePendingBackupRestore populates current and incoming chapter counts', async () => {
  const downloads: Array<{ json: string; fileName: string }> = [];
  const sampleChapter = {
    id: 'ch-r424-1',
    clubScope: 'ajax',
    title: 'Title Charge',
    kicker: '2026/27',
    pullQuote: 'Unbeaten away.',
    body: 'Won 12 straight.',
    startDate: '01/08/2026',
    endDate: '18/05/2027',
    sortOrder: 0,
    createdAt: '2026-08-01T10:00:00.000Z',
    updatedAt: '2027-05-18T10:00:00.000Z',
  };
  const activeSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    clubName: 'Ajax',
    saveDate: '18/05/2027',
    players: [
      {
        id: 'p1',
        number: 9,
        name: 'Brian Brobbey',
        age: 24,
        position: 'STC',
        ability: 4,
        potential: 4.5,
        wagePw: 32_000,
        expires: '30/06/2029',
        marketValue: 28_000_000,
        nation: 'Netherlands',
        personality: 'Resolute',
        status: 'Starter',
        ipRole: 'AF',
        oopRole: 'PF',
        condition: 95,
        morale: 'Superb',
        apps: '30',
        minutes: 2500,
        goals: 24,
        xG: 19.2,
        xGPer90: 0.69,
        assists: 5,
        xA: 3.1,
        xAPer90: 0.11,
        drbPer90: 1.5,
        prPassesPer90: 1.8,
        hdrPct: 62,
        intPer90: 0.2,
        tckPct: 45,
        rating: 7.52,
        notes: '',
        attributes: {},
      },
    ],
  };

  const exportedOk = await runBackupExport(activeSnapshot, () => {}, {
    loadSaveHistory: async () => [],
    loadChronicleChapters: async () => [sampleChapter],
    loadTrackedTargets: () => [],
    loadCompanionStores: () => ({}),
    downloadFile: (json, fileName) => downloads.push({ json, fileName }),
  });
  assert.equal(exportedOk, true);
  assert.equal(downloads.length, 1);
  const exportedPayload = JSON.parse(downloads[0].json) as {
    chronicleChapters?: Array<{ id: string; title: string }>;
  };
  assert.equal(exportedPayload.chronicleChapters?.length, 1);
  assert.equal(exportedPayload.chronicleChapters?.[0]?.title, 'Title Charge');

  const pending = await stagePendingBackupRestore(
    {
      state: {
        version: 1,
        lastSyncedAt: '2027-05-18T12:00:00.000Z',
        ...activeSnapshot,
      },
      trackedScoutTargets: [],
      saveHistory: [],
      chronicleChapters: [sampleChapter, { ...sampleChapter, id: 'ch-r424-2', sortOrder: 1 }],
    },
    activeSnapshot,
    { clubName: 'Ajax', trackedTargetsCount: 0 },
    {
      listSaveHistoryPoints: async () => [],
      listAllChronicleChapters: async () => [sampleChapter],
      readCurrentCompanionStoresSummary: () => ({
        transferPlanMoves: 0,
        contractDecisions: 0,
        customPlaybooks: 0,
        hasCustomDna: false,
        analystChatTurns: 0,
        agentQuotes: 0,
        progressionSnapshots: 0,
        matchdayChecklists: 0,
        shortlistFilterPresets: 0,
        importedScoutingTargets: 0,
        mentoringPlans: 0,
        tacticRoleOverrides: 0,
        squadCustomColumns: 0,
        binaryDictionaryMappings: 0,
      }),
      summarizeCompanionStores: () => undefined,
    },
  );

  assert.equal(pending.currentSummary.chronicleChaptersCount, 1);
  assert.equal(pending.incomingSummary.chronicleChaptersCount, 2);
});

test('R469: stagePendingBackupRestore counts history points and chronicle chapters without invoking store.getAll()', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  let getAllCalls = 0;
  let countCalls = 0;

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const db = {
        onversionchange: null as (() => void) | null,
        onclose: null as (() => void) | null,
        close: () => {},
        objectStoreNames: { contains: () => true },
        transaction: () => {
          let pending = 0;
          const tx: Record<string, unknown> = {
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: (name: string) => ({
              count: () => {
                countCalls += 1;
                pending += 1;
                const req: Record<string, unknown> = {
                  result: name === 'snapshot_history' ? 14 : 6,
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => {
                  (req.onsuccess as (() => void) | null)?.();
                  pending -= 1;
                  if (pending === 0) {
                    (tx.oncomplete as (() => void) | null)?.();
                  }
                });
                return req;
              },
              getAll: () => {
                getAllCalls += 1;
                throw new Error('store.getAll() must not be called during backup restore staging');
              },
            }),
          };
          return tx;
        },
      };
      const req: Record<string, unknown> = {
        result: db,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  try {
    const activeSnapshot: PersistableSnapshot = {
      ...emptySnapshot(),
      saveDate: '18/05/2027',
      players: [{ id: 'p1', name: 'Striker' }] as never,
    };
    const pending = await stagePendingBackupRestore(
      {
        state: {
          version: 1,
          lastSyncedAt: '2027-05-18T12:00:00.000Z',
          ...activeSnapshot,
        },
        trackedScoutTargets: [],
        saveHistory: [],
        chronicleChapters: [],
      },
      activeSnapshot,
      { clubName: 'Ajax', trackedTargetsCount: 0 },
      {
        readCurrentCompanionStoresSummary: () => ({
          transferPlanMoves: 0,
          contractDecisions: 0,
          customPlaybooks: 0,
          hasCustomDna: false,
          analystChatTurns: 0,
          agentQuotes: 0,
          progressionSnapshots: 0,
          matchdayChecklists: 0,
          shortlistFilterPresets: 0,
          importedScoutingTargets: 0,
          mentoringPlans: 0,
          tacticRoleOverrides: 0,
          squadCustomColumns: 0,
          binaryDictionaryMappings: 0,
        }),
        summarizeCompanionStores: () => undefined,
      },
    );

    assert.equal(getAllCalls, 0, 'staging must never invoke store.getAll()');
    assert.equal(countCalls, 2, 'staging must count both stores via IDBObjectStore.count()');
    assert.equal(pending.currentSummary.saveHistoryCount, 14);
    assert.equal(pending.currentSummary.chronicleChaptersCount, 6);
  } finally {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R469: runBackupExport skips JSON.parse for default in-memory export while preserving resolveBackupSaveDate for custom buildJson and exportStoredJson', async () => {
  const activeSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    saveDate: ' 22/08/2027 ',
    players: [{ id: 'p1', name: 'Striker' }] as never,
  };
  const downloads: Array<{ json: string; fileName: string }> = [];

  let parseCalls = 0;
  const origParse = JSON.parse;
  JSON.parse = ((
    text: string,
    reviver?: (this: unknown, key: string, value: unknown) => unknown,
  ) => {
    parseCalls += 1;
    return origParse(text, reviver);
  }) as typeof JSON.parse;
  try {
    const ok = await runBackupExport(activeSnapshot, () => {}, {
      loadSaveHistory: async () => [],
      loadChronicleChapters: async () => [],
      loadTrackedTargets: () => [],
      loadCompanionStores: () => ({}),
      downloadFile: (json, fileName) => downloads.push({ json, fileName }),
    });
    assert.equal(ok, true);
    assert.equal(parseCalls, 0, 'in-memory default export must not re-parse backup JSON');
    assert.equal(downloads[0]?.fileName, 'fm27-hub-backup-22-08-2027.json');

    // Custom deps.buildJson still resolves saveDate from the returned JSON
    const customDownloads: Array<{ json: string; fileName: string }> = [];
    const customOk = await runBackupExport(activeSnapshot, () => {}, {
      loadSaveHistory: async () => [],
      loadChronicleChapters: async () => [],
      loadTrackedTargets: () => [],
      loadCompanionStores: () => ({}),
      buildJson: () => JSON.stringify({ version: 1, saveDate: '01/09/2027' }),
      downloadFile: (json, fileName) => customDownloads.push({ json, fileName }),
    });
    assert.equal(customOk, true);
    assert.equal(parseCalls, 1, 'custom buildJson must still resolve saveDate from JSON');
    assert.equal(customDownloads[0]?.fileName, 'fm27-hub-backup-01-09-2027.json');
  } finally {
    JSON.parse = origParse;
  }
});

test('R485: createLazyBackupControllerBridge evicts rejected chunk promises, retries cleanly, and handles load errors without unhandled rejections', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    let loadAttempts = 0;
    let exportCalls = 0;
    let importCalls = 0;
    let confirmCalls = 0;
    const failedReasons: BackupImportErrorCode[] = [];
    const notices: Array<{ text: string; tone?: string }> = [];

    const stubController: LazyBackupController = {
      exportBackup: async () => {
        exportCalls += 1;
      },
      importBackup: () => {
        importCalls += 1;
      },
      confirmPendingRestore: async () => {
        confirmCalls += 1;
      },
      cancelPendingRestore: () => {},
    };

    let shouldFail = true;
    const bridge = createLazyBackupControllerBridge({
      loadController: async () => {
        loadAttempts += 1;
        if (shouldFail) {
          throw new Error('Chunk load failed');
        }
        return stubController;
      },
      onImportFailed: () => (reason) => {
        failedReasons.push(reason);
      },
      notifyFeedback: (input) => {
        notices.push(input);
        return {
          id: notices.length,
          tone: input.tone ?? 'info',
          text: input.text,
          durationMs: 5000,
        };
      },
    });

    // 1. Concurrent export + confirm during a single failed load share one load attempt and report errors cleanly.
    await Promise.all([bridge.exportBackup(), bridge.confirmPendingRestore()]);
    assert.equal(loadAttempts, 1);
    assert.equal(exportCalls, 0);
    assert.equal(confirmCalls, 0);
    assert.equal(notices.length, 1);
    assert.equal(notices[0]?.tone, 'error');
    assert.match(notices[0]?.text ?? '', /Could not export campaign backup/i);
    assert.deepEqual(failedReasons, ['runtime_load_failed']);

    // 2. importBackup catches chunk rejection without unhandled promise rejection and clears input value.
    const fakeFile = new Blob(['{}']);
    const event = {
      target: { files: [fakeFile], value: 'backup.json' },
    } as unknown as Parameters<typeof bridge.importBackup>[0];
    bridge.importBackup(event);
    assert.equal(event.target.value, '');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(loadAttempts, 2);
    assert.equal(importCalls, 0);
    assert.deepEqual(failedReasons, ['runtime_load_failed', 'runtime_load_failed']);

    // 3. Once the network recovers, the evicted promise retries, succeeds, and stays cached for the session.
    shouldFail = false;
    await bridge.exportBackup();
    await bridge.confirmPendingRestore();
    bridge.importBackup({
      target: { files: [fakeFile], value: 'backup.json' },
    } as unknown as Parameters<typeof bridge.importBackup>[0]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(
      loadAttempts,
      3,
      'successful runtime load must stay cached for subsequent actions',
    );
    assert.equal(exportCalls, 1);
    assert.equal(confirmCalls, 1);
    assert.equal(importCalls, 1);
  } finally {
    console.warn = originalWarn;
  }
});

test('R565: createLazyBackupControllerBridge reports chunk load rejections to Sentry and failure telemetry', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const capturedExceptions: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  const failedReasons: BackupImportErrorCode[] = [];

  try {
    const chunkError = new Error('Loading chunk backupTransferRuntime failed');
    const bridge = createLazyBackupControllerBridge({
      loadController: async () => {
        throw chunkError;
      },
      onImportFailed: () => (reason) => {
        failedReasons.push(reason);
      },
      notifyFeedback: () => ({ id: 1, tone: 'error', text: '', durationMs: 5000 }),
      captureEvent: ((event: string, properties?: Record<string, unknown>) => {
        capturedEvents.push({ event, properties });
      }) as NonNullable<Parameters<typeof createLazyBackupControllerBridge>[0]['captureEvent']>,
      captureException: (error, context) => {
        capturedExceptions.push({ error, context: context as Record<string, unknown> | undefined });
      },
    });

    // 1. Export chunk load failure
    await bridge.exportBackup();
    assert.deepEqual(capturedEvents[0], {
      event: 'campaign_backup_export_failed',
      properties: { reason: 'runtime_load_failed' },
    });
    assert.equal(capturedExceptions[0]?.error, chunkError);
    assert.equal(capturedExceptions[0]?.context?.scope, 'backup.export');
    assert.equal(capturedExceptions[0]?.context?.stage, 'runtime_load_failed');

    // 2. Import chunk load failure
    const fakeFile = new Blob(['{}']);
    bridge.importBackup({
      target: { files: [fakeFile], value: 'backup.json' },
    } as unknown as Parameters<typeof bridge.importBackup>[0]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(capturedEvents[1], {
      event: 'campaign_backup_restore_failed',
      properties: { reason: 'runtime_load_failed' },
    });
    assert.equal(capturedExceptions[1]?.error, chunkError);
    assert.equal(capturedExceptions[1]?.context?.scope, 'backup.restore');
    assert.equal(capturedExceptions[1]?.context?.stage, 'runtime_load_failed');

    // 3. Restore confirmation chunk load failure
    await bridge.confirmPendingRestore();
    assert.deepEqual(capturedEvents[2], {
      event: 'campaign_backup_restore_failed',
      properties: { reason: 'runtime_load_failed' },
    });
    assert.equal(capturedExceptions[2]?.error, chunkError);
    assert.equal(capturedExceptions[2]?.context?.scope, 'backup.restore');
    assert.equal(capturedExceptions[2]?.context?.stage, 'runtime_load_failed');
    assert.deepEqual(failedReasons, ['runtime_load_failed', 'runtime_load_failed']);
  } finally {
    console.warn = originalWarn;
  }
});

test('R496: backup export and restore failures route to captureException and emit structured telemetry reasons', async () => {
  const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const capturedExceptions: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  const originalWarn = console.warn;
  console.warn = () => {};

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

  try {
    // 1. Export download failure emits campaign_backup_export_failed(download_failed) + captureException
    const downloadFailed = await runBackupExport(snapshotWithData, () => {}, {
      buildJson: () => '{"version":1,"saveDate":"2027-08-11"}',
      loadSaveHistory: async () => [],
      loadChronicleChapters: async () => [],
      loadTrackedTargets: () => [],
      loadCompanionStores: () => ({}),
      downloadFile: () => false,
      notifyFeedback: (input) => ({
        id: 1,
        tone: input.tone ?? 'error',
        text: input.text,
        durationMs: 5000,
      }),
      captureEvent: ((event: string, properties?: Record<string, unknown>) => {
        capturedEvents.push({ event, properties });
      }) as NonNullable<Parameters<typeof runBackupExport>[2]>['captureEvent'],
      captureException: (error, context) => {
        capturedExceptions.push({ error, context: context as Record<string, unknown> | undefined });
      },
    });
    assert.equal(downloadFailed, false);
    assert.deepEqual(capturedEvents[0], {
      event: 'campaign_backup_export_failed',
      properties: { reason: 'download_failed' },
    });
    assert.equal(capturedExceptions[0].context?.scope, 'backup.export');
    assert.equal(capturedExceptions[0].context?.stage, 'download_failed');

    // 2. Export thrown error emits campaign_backup_export_failed(export_error) + captureException
    const exportBoom = new Error('Serialize boom');
    const exportThrew = await runBackupExport(snapshotWithData, () => {}, {
      buildJson: () => {
        throw exportBoom;
      },
      loadSaveHistory: async () => [],
      loadChronicleChapters: async () => [],
      loadTrackedTargets: () => [],
      loadCompanionStores: () => ({}),
      notifyFeedback: (input) => ({
        id: 2,
        tone: input.tone ?? 'error',
        text: input.text,
        durationMs: 5000,
      }),
      captureEvent: ((event: string, properties?: Record<string, unknown>) => {
        capturedEvents.push({ event, properties });
      }) as NonNullable<Parameters<typeof runBackupExport>[2]>['captureEvent'],
      captureException: (error, context) => {
        capturedExceptions.push({ error, context: context as Record<string, unknown> | undefined });
      },
    });
    assert.equal(exportThrew, false);
    assert.deepEqual(capturedEvents[1], {
      event: 'campaign_backup_export_failed',
      properties: { reason: 'export_error' },
    });
    assert.equal(capturedExceptions[1].error, exportBoom);

    // 3. confirmPendingBackupRestore failure emits campaign_backup_restore_failed with reason + captureException
    const pendingBackup: ParsedFmStateBackup = {
      state: { version: 1, lastSyncedAt: '2027-08-11T00:00:00Z', ...emptySnapshot() },
      trackedScoutTargets: [],
      saveHistory: [],
    };
    const failedReasons: BackupImportErrorCode[] = [];
    await confirmPendingBackupRestore(
      {
        backup: pendingBackup,
        currentSummary: {
          clubName: 'Current',
          saveDate: '--',
          playerCount: 0,
          matchCount: 0,
          trackedTargetsCount: 0,
          saveHistoryCount: 0,
        },
        incomingSummary: {
          clubName: 'Incoming',
          saveDate: '--',
          playerCount: 0,
          matchCount: 0,
          trackedTargetsCount: 0,
          saveHistoryCount: 0,
        },
      },
      {
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
      },
      {
        clearPendingRestore: () => {},
        onImport: () => {},
        onImportFailed: (reason) => failedReasons.push(reason),
      },
      {
        commitBackup: async () => ({
          ok: false,
          state: pendingBackup.state,
          trackedScoutTargets: [],
          saveHistory: [],
          persisted: false,
          error: 'storage_write_failed',
        }),
        scheduleResume: (fn) => fn(),
        captureEvent: ((event: string, properties?: Record<string, unknown>) => {
          capturedEvents.push({ event, properties });
        }) as NonNullable<Parameters<typeof confirmPendingBackupRestore>[3]>['captureEvent'],
        captureException: (error, context) => {
          capturedExceptions.push({
            error,
            context: context as Record<string, unknown> | undefined,
          });
        },
      },
    );
    assert.deepEqual(failedReasons, ['storage_write_failed']);
    assert.deepEqual(capturedEvents[2], {
      event: 'campaign_backup_restore_failed',
      properties: { reason: 'storage_write_failed' },
    });
    assert.equal(capturedExceptions[2].context?.scope, 'backup.restore');
    assert.equal(capturedExceptions[2].context?.stage, 'storage_write_failed');
  } finally {
    console.warn = originalWarn;
  }
});

test('R573: backupTransferRuntime uses static imports for co-bundled fmBackup and companionStores while keeping saveCache fallbacks', () => {
  const runtimeSource = readFileSync(
    new URL('./backupTransferRuntime.ts', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(
    runtimeSource,
    /import\(\s*['"]\.\.\/services\/fmBackup['"]\s*\)/,
    'backupTransferRuntime.ts must not dynamically import ../services/fmBackup',
  );
  assert.doesNotMatch(
    runtimeSource,
    /import\(\s*['"]\.\.\/services\/companionStores['"]\s*\)/,
    'backupTransferRuntime.ts must not dynamically import ../services/companionStores',
  );
  assert.match(runtimeSource, /from '\.\.\/services\/fmBackup'/);
  assert.match(runtimeSource, /from '\.\.\/services\/companionStores'/);
  assert.match(runtimeSource, /import\('\.\.\/services\/saveCache'\)/);
});

test('R573: runBackupImportFile catches onNeedsConfirmation rejections and reports runtime_load_failed without unhandled rejections', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const failedReasons: BackupImportErrorCode[] = [];
    let importCalls = 0;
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
        onNeedsConfirmation: async () => {
          throw new Error('Unexpected staging failure');
        },
        onImport: () => {
          importCalls += 1;
        },
        onImportFailed: (reason) => {
          failedReasons.push(reason);
        },
      },
      {
        createReader: () => reader,
        parseJson: () => ({ ok: true, backup: parsedBackup }),
      },
    );

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(importCalls, 0);
    assert.deepEqual(failedReasons, ['runtime_load_failed']);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    console.warn = originalWarn;
  }
});

test('R573: createBackupTransferController().importBackup catches staging and unexpected import rejections, clears busy state, and emits telemetry', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const activeSnapshot: PersistableSnapshot = {
      ...emptySnapshot(),
      clubName: 'Active FC',
      players: [{ id: 'p1', name: 'Captain' } as PersistableSnapshot['players'][number]],
    };
    const parsedBackup: ParsedFmStateBackup = {
      state: {
        version: 1,
        lastSyncedAt: '2027-08-11T00:00:00Z',
        ...activeSnapshot,
      },
      trackedScoutTargets: [],
      saveHistory: [],
    };

    // 1. Staging rejection via stageDeps inside onNeedsConfirmation
    const stagingBusy: boolean[] = [];
    const stagingFailed: BackupImportErrorCode[] = [];
    const stagingEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const stagingExceptions: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
    let stagedPending: PendingBackupRestore | null = null;

    const stagingController = createBackupTransferController(
      {
        current: {
          snapshot: activeSnapshot,
          clubName: 'Active FC',
          trackedTargetsCount: 0,
          pauseAutosave: () => {},
          cancelPendingRestore: () => {},
          resumeAutosave: () => {},
          onImport: () => assert.fail('Must not import when staging throws'),
          onExported: () => {},
          onImportFailed: (reason) => stagingFailed.push(reason),
          pendingRestore: null,
        },
      },
      {
        setIsExporting: () => {},
        setIsImporting: (busy) => stagingBusy.push(busy),
        setPendingRestore: (next) => {
          stagedPending = next;
        },
      },
      {
        importDeps: {
          createReader: () => ({
            onload: null,
            onerror: null,
            readAsText() {
              this.onload?.({ target: { result: '{"version":1}' } });
            },
          }),
          parseJson: () => ({ ok: true, backup: parsedBackup }),
        },
        stageDeps: {
          listSaveHistoryPoints: async () => [],
          listAllChronicleChapters: async () => [],
          readCurrentCompanionStoresSummary: () => {
            throw new Error('Companion summary boom');
          },
          summarizeCompanionStores: () => undefined,
        },
        captureEvent: ((event: string, properties?: Record<string, unknown>) => {
          stagingEvents.push({ event, properties });
        }) as NonNullable<Parameters<typeof createBackupTransferController>[2]>['captureEvent'],
        captureException: (error, context) => {
          stagingExceptions.push({
            error,
            context: context as Record<string, unknown> | undefined,
          });
        },
      },
    );

    stagingController.importBackup({
      target: { files: [new Blob(['{"version":1}'])], value: 'backup.json' },
    } as unknown as Parameters<typeof stagingController.importBackup>[0]);
    await waitForCondition(() => stagingBusy.length >= 2 && stagingFailed.length > 0, {
      message: 'Expected stagingController runtime_load_failed',
    });

    assert.equal(stagedPending, null);
    assert.deepEqual(stagingBusy, [true, false]);
    assert.deepEqual(stagingFailed, ['runtime_load_failed']);
    assert.deepEqual(stagingEvents, [
      {
        event: 'campaign_backup_restore_failed',
        properties: { reason: 'runtime_load_failed' },
      },
    ]);
    assert.equal(stagingExceptions.length, 1);
    assert.equal(stagingExceptions[0]?.context?.scope, 'backup.restore');
    assert.equal(stagingExceptions[0]?.context?.stage, 'runtime_load_failed');

    // 2. Unexpected rejection escaping runBackupImportFile (caught by controller .catch())
    const catchBusy: boolean[] = [];
    const catchFailed: BackupImportErrorCode[] = [];
    const catchEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const catchExceptions: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
    const readerCrash = new Error('Reader factory boom');

    const catchController = createBackupTransferController(
      {
        current: {
          snapshot: emptySnapshot(),
          trackedTargetsCount: 0,
          pauseAutosave: () => {},
          cancelPendingRestore: () => {},
          resumeAutosave: () => {},
          onImport: () => assert.fail('Must not import when reader factory throws'),
          onExported: () => {},
          onImportFailed: (reason) => catchFailed.push(reason),
          pendingRestore: null,
        },
      },
      {
        setIsExporting: () => {},
        setIsImporting: (busy) => catchBusy.push(busy),
        setPendingRestore: () => {},
      },
      {
        importDeps: {
          createReader: () => {
            throw readerCrash;
          },
        },
        captureEvent: ((event: string, properties?: Record<string, unknown>) => {
          catchEvents.push({ event, properties });
        }) as NonNullable<Parameters<typeof createBackupTransferController>[2]>['captureEvent'],
        captureException: (error, context) => {
          catchExceptions.push({
            error,
            context: context as Record<string, unknown> | undefined,
          });
        },
      },
    );

    catchController.importBackup({
      target: { files: [new Blob(['{"version":1}'])], value: 'backup.json' },
    } as unknown as Parameters<typeof catchController.importBackup>[0]);
    await waitForCondition(() => catchBusy.length >= 2 && catchFailed.length > 0, {
      message: 'Expected catchController runtime_load_failed',
    });

    assert.deepEqual(catchBusy, [true, false]);
    assert.deepEqual(catchFailed, ['runtime_load_failed']);
    assert.deepEqual(catchEvents, [
      {
        event: 'campaign_backup_restore_failed',
        properties: { reason: 'runtime_load_failed' },
      },
    ]);
    assert.equal(catchExceptions.length, 1);
    assert.equal(catchExceptions[0]?.error, readerCrash);
    assert.equal(catchExceptions[0]?.context?.scope, 'backup.restore');
    assert.equal(catchExceptions[0]?.context?.stage, 'runtime_load_failed');
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    console.warn = originalWarn;
  }
});

test('R579: Demo Mode bypasses BackupRestoreConfirmModal and restores a real backup directly', async () => {
  const sampleSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    players: [
      {
        id: 'demo-1',
        name: 'Sample Player',
        number: 9,
        position: 'STC',
        age: 23,
        ability: 3.5,
        potential: 4.0,
        wagePw: 10000,
        expires: '2029-06-30',
        nation: 'England',
        personality: 'Balanced',
        status: 'Starter',
        rating: 7.2,
        apps: '10',
        minutes: 900,
        goals: 5,
        assists: 2,
        xG: 4.5,
        xGPer90: 0.45,
        xA: 1.5,
        xAPer90: 0.15,
        drbPer90: 1.2,
        prPassesPer90: 3.1,
        hdrPct: 50,
        intPer90: 0.4,
        tckPct: 70,
        attributes: {
          pace: 14,
          acceleration: 14,
          stamina: 14,
          jumpingReach: 13,
          determination: 14,
          passing: 12,
          finishing: 15,
          tackling: 8,
          firstTouch: 13,
          decisions: 13,
          workRate: 13,
          offTheBall: 14,
          leadership: 11,
        },
        ipRole: 'Advanced Forward',
        oopRole: 'Pressing Forward',
        notes: '',
      },
    ],
  };
  const validState = {
    version: 1,
    lastSyncedAt: '2027-08-11T00:00:00Z',
    clubName: 'KVV Zelzate',
    ...emptySnapshot(),
  } as FmHubPersistedState;
  const parsedBackup: ParsedFmStateBackup = {
    state: validState,
    trackedScoutTargets: [],
    saveHistory: [],
  };

  let stagedPending: PendingBackupRestore | null = null;
  const imported: CommitFmStateBackupResult[] = [];
  const failed: BackupImportErrorCode[] = [];

  const controller = createBackupTransferController(
    {
      current: {
        snapshot: sampleSnapshot,
        isDemoMode: true,
        clubName: 'Sample Club FC',
        trackedTargetsCount: 0,
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onImport: (result) => imported.push(result),
        onExported: () => {},
        onImportFailed: (reason) => failed.push(reason),
        pendingRestore: null,
      },
    },
    {
      setIsExporting: () => {},
      setIsImporting: () => {},
      setPendingRestore: (next) => {
        stagedPending = next;
      },
    },
    {
      importDeps: {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText() {
            this.onload?.({ target: { result: '{"version":1}' } });
          },
        }),
        parseJson: () => ({ ok: true, backup: parsedBackup }),
        commitBackup: async (backup) => ({
          ok: true,
          state: backup.state,
          trackedScoutTargets: backup.trackedScoutTargets,
          saveHistory: backup.saveHistory,
          persisted: true,
        }),
        scheduleResume: (fn) => fn(),
      },
    },
  );

  controller.importBackup({
    target: { files: [new Blob(['{"version":1}'])], value: 'backup.json' },
  } as unknown as Parameters<typeof controller.importBackup>[0]);
  await waitForCondition(() => imported.length === 1, {
    message: 'Expected Demo Mode backup import to complete',
  });

  assert.equal(stagedPending, null, 'Demo Mode must not stage the overwrite confirmation modal');
  assert.deepEqual(failed, []);
  assert.equal(imported.length, 1);
  assert.equal(imported[0]?.state.clubName, 'KVV Zelzate');
});

test('R622: Demo Mode backup restore stages confirmation from real persisted localStorage/IndexedDB campaign and cancels cleanly without mutating storage', async () => {
  const samplePlayer = {
    id: 'sample-1',
    name: 'Sample Striker',
    number: 9,
    position: 'STC',
    age: 22,
    ability: 3.5,
    potential: 4.0,
    wagePw: 10000,
    expires: '2029-06-30',
    nation: 'England',
    personality: 'Balanced',
    status: 'Starter' as const,
    rating: 7.2,
    apps: '10',
    minutes: 900,
    goals: 5,
    assists: 2,
    xG: 4.5,
    xGPer90: 0.45,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.2,
    prPassesPer90: 3.1,
    hdrPct: 50,
    intPer90: 0.4,
    tckPct: 70,
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      determination: 14,
      passing: 12,
      finishing: 15,
      tackling: 8,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 14,
      leadership: 11,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
  };
  const sampleSnapshot: PersistableSnapshot = {
    ...emptySnapshot(),
    saveDate: '01/08/2027',
    players: [samplePlayer],
  };

  const olderLocalState: FmHubPersistedState = {
    ...emptySnapshot(),
    version: 1,
    lastSyncedAt: '2027-09-01T10:00:00.000Z',
    saveDate: '01/09/2027',
    clubName: 'Older Local Club',
    players: [samplePlayer],
    matches: [],
  };
  const newerIndexedDbState: FmHubPersistedState = {
    ...emptySnapshot(),
    version: 1,
    lastSyncedAt: '2027-10-12T18:30:00.000Z',
    saveDate: '12/10/2027',
    clubName: 'Real Persisted Club',
    players: [samplePlayer, { ...samplePlayer, id: 'real-2' }],
    matches: [
      {
        id: 'm1',
        eventNumber: 1,
        date: '10/10/2027',
        competition: 'League',
        opponent: 'Club Brugge',
        venue: 'H',
        result: 'W',
        score: '2-1',
        xGFor: 1.8,
        xGAgainst: 0.9,
        possession: 54,
        shotsFor: '14 (6)',
        shotsAgainst: '9 (3)',
        cccFor: 2,
        cccAgainst: 1,
        passCompletion: 84,
        goalTimeline: '',
        potm: 'Sample Striker',
        defensiveWatchpoints: '',
        tacticalAudit: '',
      },
    ],
  };
  const incomingState: FmHubPersistedState = {
    ...emptySnapshot(),
    version: 1,
    lastSyncedAt: '2027-11-01T00:00:00.000Z',
    clubName: 'Incoming Club FC',
    saveDate: '01/11/2027',
  };
  const parsedBackup: ParsedFmStateBackup = {
    state: incomingState,
    trackedScoutTargets: [],
    saveHistory: [],
    chronicleChapters: [],
    companionStores: {},
    backupFormatVersion: 3,
  };

  const staged: Array<PendingBackupRestore | null> = [];
  let commitCalls = 0;
  const imported: CommitFmStateBackupResult[] = [];
  const failed: BackupImportErrorCode[] = [];

  const controller = createBackupTransferController(
    {
      current: {
        snapshot: sampleSnapshot,
        isDemoMode: true,
        clubName: 'Sample Club FC',
        trackedTargetsCount: 0,
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onImport: (result) => imported.push(result),
        onExported: () => {},
        onImportFailed: (reason) => failed.push(reason),
        pendingRestore: null,
      },
    },
    {
      setIsExporting: () => {},
      setIsImporting: () => {},
      setPendingRestore: (next) => {
        staged.push(next);
      },
    },
    {
      probeDeps: {
        resolvePersistentStorage: () => null,
        loadPersistedState: () => olderLocalState,
        loadPersistedStateFromIndexedDb: async () => newerIndexedDbState,
        loadTrackedTargets: () => [
          {
            uid: 101,
            name: 'Scouted Midfielder',
            club: 'Anderlecht',
            nationality: 'BEL',
            primaryPosition: 'MC',
            position: 'MC',
            age: 20,
            isFreeAgent: false,
            contractExpiryMonths: 18,
            wagePw: 3500,
            demandedWageEur: 4000,
            transferValue: 500000,
            attributes: {},
          },
        ],
        readCompanionStores: () => ({
          shortlistAgentQuotes: {
            '101': {
              targetUid: 101,
              interest: 'interested',
              dealType: 'permanent',
              quotedWagePw: 4000,
              quotedFee: 500000,
              updatedAt: '2027-10-12T12:00:00.000Z',
            },
          },
        }),
        getSaveCacheRecordCounts: async () => ({
          saveHistoryCount: 3,
          chronicleChaptersCount: 2,
        }),
      },
      importDeps: {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText() {
            this.onload?.({ target: { result: '{"version":1}' } });
          },
        }),
        parseJson: () => ({ ok: true, backup: parsedBackup }),
        commitBackup: async (backup) => {
          commitCalls += 1;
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
    },
  );

  controller.importBackup({
    target: { files: [new Blob(['{"version":1}'])], value: 'backup.json' },
  } as unknown as Parameters<typeof controller.importBackup>[0]);
  await waitForCondition(() => staged.length > 0, {
    message: 'Expected pending restore to be staged',
  });
  assert.equal(commitCalls, 0, 'must not commit until user confirms');
  assert.deepEqual(failed, []);
  assert.equal(imported.length, 0);
  const stagedPending = staged[staged.length - 1] ?? null;
  assert.ok(stagedPending, 'must stage PendingBackupRestore when real persisted campaign exists');
  assert.equal(stagedPending.replacesSavedDeviceCampaign, true);
  assert.equal(stagedPending.currentSummary.clubName, 'Real Persisted Club');
  assert.equal(stagedPending.currentSummary.saveDate, '12/10/2027');
  assert.equal(stagedPending.currentSummary.playerCount, 2);
  assert.equal(stagedPending.currentSummary.matchCount, 1);
  assert.equal(stagedPending.currentSummary.trackedTargetsCount, 1);
  assert.equal(stagedPending.currentSummary.saveHistoryCount, 3);
  assert.equal(stagedPending.currentSummary.chronicleChaptersCount, 2);
  assert.equal(stagedPending.currentSummary.companionSummary?.agentQuotes, 1);

  controller.cancelPendingRestore();
  assert.equal(
    staged[staged.length - 1],
    null,
    'canceling modal clears pending restore without committing',
  );
  assert.equal(commitCalls, 0);
});

test('R622: Demo Mode backup restore requires confirmation when persistent storage has companion-only data and fails closed on storage read errors', async () => {
  const incomingState: FmHubPersistedState = {
    ...emptySnapshot(),
    version: 1,
    lastSyncedAt: '2027-11-01T00:00:00.000Z',
    clubName: 'Incoming Club FC',
  };
  const parsedBackup: ParsedFmStateBackup = {
    state: incomingState,
    trackedScoutTargets: [],
    saveHistory: [],
  };

  const staged: Array<PendingBackupRestore | null> = [];
  let commitCalls = 0;
  const failed: BackupImportErrorCode[] = [];

  const companionOnlyController = createBackupTransferController(
    {
      current: {
        snapshot: emptySnapshot(),
        isDemoMode: true,
        clubName: 'Sample Club FC',
        trackedTargetsCount: 0,
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onImport: () => {},
        onExported: () => {},
        onImportFailed: (reason) => failed.push(reason),
        pendingRestore: null,
      },
    },
    {
      setIsExporting: () => {},
      setIsImporting: () => {},
      setPendingRestore: (next) => {
        staged.push(next);
      },
    },
    {
      probeDeps: {
        resolvePersistentStorage: () => null,
        loadPersistedState: () => null,
        loadPersistedStateFromIndexedDb: async () => null,
        loadTrackedTargets: () => [],
        readCompanionStores: () => ({
          shortlistAgentQuotes: {
            '77': {
              targetUid: 77,
              interest: 'interested',
              dealType: 'free',
              quotedWagePw: 2500,
              quotedFee: 0,
              updatedAt: '2027-10-01T00:00:00.000Z',
            },
          },
        }),
        getSaveCacheRecordCounts: async () => ({
          saveHistoryCount: 0,
          chronicleChaptersCount: 0,
        }),
      },
      importDeps: {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText() {
            this.onload?.({ target: { result: '{"version":1}' } });
          },
        }),
        parseJson: () => ({ ok: true, backup: parsedBackup }),
        commitBackup: async (backup) => {
          commitCalls += 1;
          return {
            ok: true,
            state: backup.state,
            trackedScoutTargets: backup.trackedScoutTargets,
            saveHistory: backup.saveHistory,
            persisted: true,
          };
        },
      },
    },
  );

  companionOnlyController.importBackup({
    target: { files: [new Blob(['{"version":1}'])], value: 'backup.json' },
  } as unknown as Parameters<typeof companionOnlyController.importBackup>[0]);
  await waitForCondition(() => staged.length > 0, {
    message: 'Expected companion-only persisted data to stage confirmation',
  });

  assert.equal(commitCalls, 0);
  assert.deepEqual(failed, []);
  const stagedPending = staged[staged.length - 1] ?? null;
  assert.ok(stagedPending, 'companion-only persisted data must trigger confirmation');
  assert.equal(stagedPending.currentSummary.clubName, 'Saved Campaign on This Device');
  assert.equal(stagedPending.currentSummary.companionSummary?.agentQuotes, 1);

  // Fail closed when persistent storage throws on read
  let errorStaged: PendingBackupRestore | null = null;
  let errorCommits = 0;
  const errorReasons: BackupImportErrorCode[] = [];
  const failingController = createBackupTransferController(
    {
      current: {
        snapshot: emptySnapshot(),
        isDemoMode: true,
        clubName: 'Sample Club FC',
        trackedTargetsCount: 0,
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onImport: () => {},
        onExported: () => {},
        onImportFailed: (reason) => errorReasons.push(reason),
        pendingRestore: null,
      },
    },
    {
      setIsExporting: () => {},
      setIsImporting: () => {},
      setPendingRestore: (next) => {
        errorStaged = next;
      },
    },
    {
      probeDeps: {
        resolvePersistentStorage: () => ({
          getItem() {
            throw new Error('SecurityError: storage blocked');
          },
          setItem() {},
          removeItem() {},
        }),
      },
      importDeps: {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText() {
            this.onload?.({ target: { result: '{"version":1}' } });
          },
        }),
        parseJson: () => ({ ok: true, backup: parsedBackup }),
        commitBackup: async (backup) => {
          errorCommits += 1;
          return {
            ok: true,
            state: backup.state,
            trackedScoutTargets: backup.trackedScoutTargets,
            saveHistory: backup.saveHistory,
            persisted: true,
          };
        },
      },
    },
  );

  failingController.importBackup({
    target: { files: [new Blob(['{"version":1}'])], value: 'backup.json' },
  } as unknown as Parameters<typeof failingController.importBackup>[0]);
  await waitForCondition(() => errorReasons.length > 0, {
    message: 'Expected storage_write_failed error reason',
  });

  assert.equal(errorCommits, 0, 'must fail closed and never commit when storage read throws');
  assert.equal(errorStaged, null);
  assert.deepEqual(errorReasons, ['storage_write_failed']);
});

test('R622: Demo Mode allows pre-overwrite persisted backup export while keeping standard Demo Mode export blocked', async () => {
  const downloaded: Array<{ json: string; fileName: string }> = [];
  const feedback: Array<{ text: string; tone?: string }> = [];
  let exportedCount = 0;

  const controller = createBackupTransferController(
    {
      current: {
        snapshot: { ...emptySnapshot(), saveDate: '01/08/2027' },
        isDemoMode: true,
        clubName: 'Sample Club FC',
        trackedTargetsCount: 0,
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onImport: () => {},
        onExported: () => {
          exportedCount += 1;
        },
        onImportFailed: () => {},
        pendingRestore: null,
      },
    },
    {
      setIsExporting: () => {},
      setIsImporting: () => {},
      setPendingRestore: () => {},
    },
    {
      exportDeps: {
        exportStoredJson: async () =>
          JSON.stringify({
            backupFormatVersion: 3,
            clubName: 'Real Persisted Club',
            saveDate: '12/10/2027',
          }),
        downloadFile: (json, fileName) => {
          downloaded.push({ json, fileName });
          return true;
        },
        notifyFeedback: (msg) => {
          feedback.push(msg);
          return {
            id: feedback.length,
            text: msg.text,
            tone: msg.tone ?? 'info',
            durationMs: 4000,
          };
        },
      },
    },
  );

  // Standard Demo Mode export remains blocked
  await controller.exportBackup();
  assert.equal(downloaded.length, 0);
  assert.equal(exportedCount, 0);
  assert.equal(feedback.length, 1);
  assert.match(feedback[0]!.text, /Demo Mode uses sample club data/);

  // Pre-overwrite confirmation modal export exports the real persisted campaign
  await controller.exportBackup({ allowPersistedInDemo: true });
  assert.equal(downloaded.length, 1);
  assert.equal(downloaded[0]?.fileName, 'fm27-hub-backup-12-10-2027.json');
  assert.match(downloaded[0]!.json, /Real Persisted Club/);
  assert.equal(exportedCount, 1);
});

test('R638: Demo Mode backup restore detects localStorage-only persisted campaign when IndexedDB is empty and commits after confirmation', async () => {
  const localOnlyState: FmHubPersistedState = {
    ...emptySnapshot(),
    version: 1,
    lastSyncedAt: '2027-09-15T10:00:00.000Z',
    saveDate: '15/09/2027',
    clubName: 'Local Only FC',
  };
  const incomingState: FmHubPersistedState = {
    ...emptySnapshot(),
    version: 1,
    lastSyncedAt: '2027-11-01T00:00:00.000Z',
    saveDate: '01/11/2027',
    clubName: 'Restored Club FC',
  };
  const parsedBackup: ParsedFmStateBackup = {
    state: incomingState,
    trackedScoutTargets: [],
    saveHistory: [],
    chronicleChapters: [],
    companionStores: {},
    backupFormatVersion: 3,
  };

  let pending: PendingBackupRestore | null = null;
  const imported: CommitFmStateBackupResult[] = [];
  const depsRef = {
    current: {
      snapshot: emptySnapshot(),
      isDemoMode: true,
      clubName: 'FC Northbridge',
      trackedTargetsCount: 0,
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      onImport: (result: CommitFmStateBackupResult) => imported.push(result),
      onExported: () => {},
      onImportFailed: () => {},
      pendingRestore: null as PendingBackupRestore | null,
    },
  };

  const controller = createBackupTransferController(
    depsRef,
    {
      setIsExporting: () => {},
      setIsImporting: () => {},
      setPendingRestore: (next) => {
        pending = next;
        depsRef.current.pendingRestore = next;
      },
    },
    {
      probeDeps: {
        resolvePersistentStorage: () => null,
        loadPersistedState: () => localOnlyState,
        loadPersistedStateFromIndexedDb: async () => null,
        loadTrackedTargets: () => [],
        readCompanionStores: () => ({}),
        getSaveCacheRecordCounts: async () => ({
          saveHistoryCount: 0,
          chronicleChaptersCount: 0,
        }),
      },
      importDeps: {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText() {
            this.onload?.({ target: { result: '{"version":1}' } });
          },
        }),
        parseJson: () => ({ ok: true, backup: parsedBackup }),
      },
      confirmDeps: {
        commitBackup: async (backup) => ({
          ok: true,
          state: backup.state,
          trackedScoutTargets: backup.trackedScoutTargets,
          saveHistory: backup.saveHistory,
          persisted: true,
        }),
        scheduleResume: (fn) => fn(),
      },
    },
  );

  controller.importBackupFile(new Blob(['{"version":1}']) as unknown as File);
  await waitForCondition(() => pending !== null, {
    message: 'Expected localStorage-only saved campaign to stage confirmation modal',
  });

  const stagedPending = pending as PendingBackupRestore | null;
  assert.ok(stagedPending, 'localStorage-only saved campaign must stage confirmation modal');
  assert.equal(stagedPending.replacesSavedDeviceCampaign, true);
  assert.equal(stagedPending.currentSummary.clubName, 'Local Only FC');
  assert.equal(stagedPending.currentSummary.saveDate, '15/09/2027');
  assert.equal(imported.length, 0);

  await controller.confirmPendingRestore();
  assert.equal(pending, null);
  assert.equal(imported.length, 1);
  assert.equal(imported[0]?.state.clubName, 'Restored Club FC');
});

test('R656: backupFileName omits trailing dash on blank date and Demo export does not leak sample saveDate', async () => {
  assert.equal(backupFileName(''), 'fm27-hub-backup.json');
  assert.equal(backupFileName('   '), 'fm27-hub-backup.json');
  assert.equal(backupFileName('12/10/2027'), 'fm27-hub-backup-12-10-2027.json');

  const downloaded: Array<{ json: string; fileName: string }> = [];
  const ok = await runBackupExport({ ...emptySnapshot(), saveDate: '01/08/2027' }, () => {}, {
    isDemoMode: true,
    allowPersistedExportInDemoMode: true,
    exportStoredJson: async () =>
      JSON.stringify({
        backupFormatVersion: 3,
        saveDate: '',
        trackedScoutTargets: [{ uid: 1, name: 'Real Target' }],
      }),
    downloadFile: (json, fileName) => {
      downloaded.push({ json, fileName });
      return true;
    },
  });
  assert.equal(ok, true);
  assert.equal(downloaded.length, 1);
  assert.equal(downloaded[0]?.fileName, 'fm27-hub-backup.json');
});

test('R656: non-demo empty workspace probes persistent storage and stages confirmation before overwriting saved data', async () => {
  const incomingState: FmHubPersistedState = {
    ...emptySnapshot(),
    version: 1,
    lastSyncedAt: '2027-11-01T00:00:00.000Z',
    saveDate: '01/11/2027',
    clubName: 'Incoming Club FC',
  };
  const parsedBackup: ParsedFmStateBackup = {
    state: incomingState,
    trackedScoutTargets: [],
    saveHistory: [],
    chronicleChapters: [],
    companionStores: {},
    backupFormatVersion: 3,
  };

  let pending: PendingBackupRestore | null = null;
  let commitCalls = 0;

  const controller = createBackupTransferController(
    {
      current: {
        snapshot: emptySnapshot(),
        isDemoMode: false,
        clubName: undefined,
        trackedTargetsCount: 0,
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onImport: () => {},
        onExported: () => {},
        onImportFailed: () => {},
        pendingRestore: null,
      },
    },
    {
      setIsExporting: () => {},
      setIsImporting: () => {},
      setPendingRestore: (next) => {
        pending = next;
      },
    },
    {
      probeDeps: {
        resolvePersistentStorage: () => null,
        loadPersistedState: () => null,
        loadPersistedStateFromIndexedDb: async () => null,
        loadTrackedTargets: () => [
          { uid: 7, name: 'Stored Target', club: 'Gent', position: 'ST', age: 21 } as never,
        ],
        readCompanionStores: () => ({}),
        getSaveCacheRecordCounts: async () => ({
          saveHistoryCount: 0,
          chronicleChaptersCount: 0,
        }),
      },
      importDeps: {
        createReader: () => ({
          onload: null,
          onerror: null,
          readAsText() {
            this.onload?.({ target: { result: '{"version":1}' } });
          },
        }),
        parseJson: () => ({ ok: true, backup: parsedBackup }),
        commitBackup: async (backup) => {
          commitCalls += 1;
          return {
            ok: true,
            state: backup.state,
            trackedScoutTargets: backup.trackedScoutTargets,
            saveHistory: backup.saveHistory,
            persisted: true,
          };
        },
      },
    },
  );

  controller.importBackupFile(new Blob(['{"version":1}']) as unknown as File);
  await waitForCondition(() => pending !== null, {
    message: 'Expected pending restore to be staged',
  });

  assert.equal(commitCalls, 0);
  const staged = pending as PendingBackupRestore | null;
  assert.ok(
    staged,
    'must stage confirmation modal when empty non-demo workspace has persisted targets',
  );
  assert.equal(staged.replacesSavedDeviceCampaign, undefined);
  assert.equal(staged.currentSummary.clubName, 'Current Campaign');
  assert.equal(staged.currentSummary.trackedTargetsCount, 1);
});

test('downloadBackupJsonFile downloads a UTF-8 JSON Blob with noopener and 4s Safari revoke delay, and fails cleanly when URL.createObjectURL is unavailable', async () => {
  const originalDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const originalSetTimeout = globalThis.setTimeout;

  try {
    // 1. Fails cleanly when URL.createObjectURL is unavailable (e.g. restricted environment).
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        body: { appendChild: () => {} },
        createElement: () => ({}),
      },
    });
    (URL as unknown as { createObjectURL?: unknown }).createObjectURL = undefined;

    assert.equal(downloadBackupJsonFile('{"version":1}', 'fm27-hub-backup.json'), false);

    const notices: Array<{ text: string; tone?: string }> = [];
    let exportedCount = 0;
    const exportOk = await runBackupExport(
      emptySnapshot(),
      () => {
        exportedCount += 1;
      },
      {
        exportStoredJson: async () => '{"version":1}',
        notifyFeedback: (input) => {
          notices.push(input);
          return { id: 1, tone: input.tone ?? 'info', text: input.text, durationMs: 5000 };
        },
        captureEvent: () => {},
        captureException: () => {},
      },
    );
    assert.equal(exportOk, false);
    assert.equal(exportedCount, 0);
    assert.equal(notices[0]?.tone, 'error');
    assert.match(notices[0]?.text ?? '', /Could not export campaign backup/i);

    // 2. Succeeds when document + URL.createObjectURL are available, preserving UTF-8 JSON Blob, noopener, and 4s revoke.
    let capturedBlob: Blob | null = null;
    const revokedUrls: string[] = [];
    const scheduledTimers: Array<{ delay: number; fn: () => void }> = [];
    let appended = false;
    let clicked = false;
    let removed = false;
    const fakeAnchor = {
      href: '',
      download: '',
      rel: '',
      click() {
        clicked = true;
      },
      remove() {
        removed = true;
      },
    };
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        body: {
          appendChild(el: unknown) {
            appended = el === fakeAnchor;
          },
        },
        createElement(tag: string) {
          assert.equal(tag, 'a');
          return fakeAnchor;
        },
      },
    });
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      capturedBlob = blob as Blob;
      return 'blob:fm27-backup-test';
    };
    URL.revokeObjectURL = (url: string) => {
      revokedUrls.push(url);
    };
    globalThis.setTimeout = ((fn: () => void, delay?: number) => {
      scheduledTimers.push({ fn, delay: Number(delay ?? 0) });
      return 1 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;

    const ok = downloadBackupJsonFile('{"version":1}', 'fm27-hub-backup-11-08-2027.json');
    assert.equal(ok, true);
    assert.ok(capturedBlob !== null);
    assert.equal((capturedBlob as Blob).type, 'application/json;charset=utf-8');
    assert.equal(fakeAnchor.href, 'blob:fm27-backup-test');
    assert.equal(fakeAnchor.download, 'fm27-hub-backup-11-08-2027.json');
    assert.equal(fakeAnchor.rel, 'noopener');
    assert.equal(appended, true);
    assert.equal(clicked, true);
    assert.equal(removed, true);
    assert.equal(scheduledTimers.length, 1);
    assert.equal(scheduledTimers[0]?.delay, 4000);
    assert.deepEqual(revokedUrls, []);
    scheduledTimers[0]?.fn();
    assert.deepEqual(revokedUrls, ['blob:fm27-backup-test']);
  } finally {
    if (originalDocumentDesc) {
      Object.defineProperty(globalThis, 'document', originalDocumentDesc);
    } else {
      delete (globalThis as Record<string, unknown>).document;
    }
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    globalThis.setTimeout = originalSetTimeout;
  }
});

test('R959: injectLazyModuleFault intercepts useBackupTransfer:backupTransferRuntime and recovers cleanly on retry', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  const feedback: Array<{ text: string; tone?: string }> = [];
  const importFailures: BackupImportErrorCode[] = [];
  let exportCalls = 0;

  try {
    const bridge = createLazyBackupControllerBridge({
      loadController: async () =>
        ({
          exportBackup: async () => {
            exportCalls += 1;
          },
          importBackup: () => {},
          importBackupFile: () => {},
          confirmPendingRestore: async () => {},
          cancelPendingRestore: () => {},
        }) as unknown as LazyBackupController,
      onImportFailed: () => (reason) => {
        importFailures.push(reason);
      },
      notifyFeedback: (msg) => {
        feedback.push(msg);
        return {
          id: feedback.length,
          tone: msg.tone ?? 'info',
          text: msg.text,
          durationMs: 4000,
          createdAt: 0,
        };
      },
      captureException: () => {},
      captureEvent: () => {},
    });

    injectLazyModuleFault({
      kind: 'module',
      key: 'useBackupTransfer:backupTransferRuntime',
      error: new Error('Simulated backupTransferRuntime chunk failure'),
      times: 1,
    });

    await bridge.exportBackup();
    assert.equal(exportCalls, 0);
    assert.equal(feedback.at(-1)?.tone, 'error');
    assert.match(feedback.at(-1)?.text ?? '', /Could not export campaign backup/i);

    // Retry after 1-shot fault expires succeeds cleanly
    await bridge.exportBackup();
    assert.equal(exportCalls, 1);
    assert.deepEqual(importFailures, []);
  } finally {
    resetLazyModuleFaults();
    console.warn = originalWarn;
  }
});
