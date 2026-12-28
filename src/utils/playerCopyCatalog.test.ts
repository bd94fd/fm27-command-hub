import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  PLAYER_COPY,
  SAVE_IMPORT_ERROR_COPY,
  SAVE_IMPORT_STAGE_COPY,
  findProhibitedPlayerCopyTerms,
  formatComposerMissingDetailsStatus,
  formatSaveValidationWarningMessage,
  resolveSaveImportErrorCopy,
  resolveSaveImportStageCopy,
} from './playerCopyCatalog.ts';
import { validatePreFlightAnalystPayload } from './analystPayload.ts';
import { FmUploadProgressCard } from '../components/FmUploadProgressCard.tsx';
import { InlineAiErrorBanner } from '../components/InlineAiErrorBanner.tsx';
import { ClubBaselineStrip } from '../components/shell/ClubBaselineStrip.tsx';
import { LiveFmSaveProofCard } from '../components/LiveFmSaveProofCard.tsx';
import { Fm27BinaryCalibrationLab } from '../components/Fm27BinaryCalibrationLab.tsx';
import { computeCompetitiveSummary } from './competitiveSummary.ts';
import type { HydratedSaveState } from './fmSaveHydrator.ts';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function collectStrings(value: unknown, prefix = ''): Array<{ path: string; text: string }> {
  if (typeof value === 'string') {
    return [{ path: prefix, text: value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) => collectStrings(item, `${prefix}[${idx}]`));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, val]) =>
      collectStrings(val, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [];
}

test('R185: all player-facing copy catalog exports contain zero denylisted engineering terms', () => {
  const entries = [
    ...collectStrings(PLAYER_COPY, 'PLAYER_COPY'),
    ...collectStrings(SAVE_IMPORT_STAGE_COPY, 'SAVE_IMPORT_STAGE_COPY'),
    ...collectStrings(SAVE_IMPORT_ERROR_COPY, 'SAVE_IMPORT_ERROR_COPY'),
  ];

  assert.ok(entries.length > 40, 'Expected catalog to export player-facing strings');

  for (const entry of entries) {
    const hits = findProhibitedPlayerCopyTerms(entry.text);
    assert.deepEqual(
      hits,
      [],
      `Prohibited engineering term(s) [${hits.join(', ')}] found in ${entry.path}: "${entry.text}"`,
    );
  }
});

test('R185: findProhibitedPlayerCopyTerms catches every prohibited engineering term', () => {
  const sampleJargon = [
    'Booting Pyodide 314.0.8',
    'WebAssembly memory error',
    'Mounting via WORKERFS',
    'Refusing MEMFS copy',
    'ArrayBuffer limit exceeded',
    'Decoded via fmsave 0.18.5',
    'roleBits + trailBits',
    'MEMORY ACTIVE',
    'Zero Mock Baseline',
    'UID-first hydration',
    'hydrating Command Hub',
    'Pre-Flight Payload Check',
    'Pre-flight check found missing save data',
    'Core Fields Failed Extraction',
    '2 core field(s) missing',
    'Strict auto-extract mode',
    'Gemini 3.5 Tactical Analyst',
    'Export JSON Backup',
    'Restore from a JSON backup file',
    'Bucket Category',
    'SemHiel2003/fm27-trainer JSON',
    'partial checkpoint recovery or table timeout',
    'Goals & Shutouts',
    'Rest-Defense Base',
    'Analyzing…',
    'Pure IP/OOP role catalog',
    'Reset Local Memory',
    'Inspect Raw Decoded .fm Data',
  ];

  for (const sample of sampleJargon) {
    assert.ok(
      findProhibitedPlayerCopyTerms(sample).length > 0,
      `Expected denylist to catch "${sample}"`,
    );
  }
});

test('R807: save validation warnings and composer sync status helpers emit plain English with zero prohibited terms', () => {
  const warningMsg = formatSaveValidationWarningMessage(['Club Standing', 'Next Opponent']);
  assert.match(warningMsg, /Club Standing, Next Opponent/);
  assert.match(warningMsg, /Re-import/i);
  assert.deepEqual(findProhibitedPlayerCopyTerms(warningMsg), []);

  const oneMissing = formatComposerMissingDetailsStatus(1);
  const twoMissing = formatComposerMissingDetailsStatus(2);
  assert.equal(oneMissing, 'Save incomplete: 1 club detail missing — re-import advised');
  assert.equal(twoMissing, 'Save incomplete: 2 club details missing — re-import advised');
  assert.deepEqual(findProhibitedPlayerCopyTerms(oneMissing), []);
  assert.deepEqual(findProhibitedPlayerCopyTerms(twoMissing), []);

  const validation = validatePreFlightAnalystPayload({
    clubStanding: null,
    nextOpponent: null,
    squadRoleFits: null,
    boardPromises: null,
  });
  assert.equal(validation.valid, false);
  assert.ok(validation.warningTitle);
  assert.ok(validation.warningMessage);
  assert.deepEqual(findProhibitedPlayerCopyTerms(validation.warningTitle), []);
  assert.deepEqual(findProhibitedPlayerCopyTerms(validation.warningMessage), []);
  assert.doesNotMatch(validation.warningMessage, /Pre-flight check|core field\(s\) missing/i);
});

test('R185: resolveSaveImportStageCopy maps structured codes and scrubs raw jargon while preserving technicalDetail', () => {
  const boot = resolveSaveImportStageCopy({
    stage: 'boot',
    stageCode: 'boot',
    step: 'Init 1/2',
    label: 'Booting Pyodide WebAssembly runtime',
    technicalDetail: 'Pyodide 314.0.8',
  });
  assert.equal(boot.title, SAVE_IMPORT_STAGE_COPY.boot.title);
  assert.equal(boot.subtitle, SAVE_IMPORT_STAGE_COPY.boot.subtitle);
  assert.equal(boot.technicalDetail, 'Pyodide 314.0.8');
  assert.deepEqual(findProhibitedPlayerCopyTerms(`${boot.title} ${boot.subtitle}`), []);

  // Infers stageCode from phase or stage when stageCode is omitted
  const byPhase = resolveSaveImportStageCopy({
    stage: 'parse',
    phase: 'squad',
    label: 'Reading squad for Arsenal',
  });
  assert.equal(byPhase.subtitle, 'Reading squad for Arsenal');

  const byInstallStage = resolveSaveImportStageCopy({
    stage: 'install',
    label: 'Loading fmsave 0.18.5 decoder',
  });
  assert.equal(byInstallStage.title, SAVE_IMPORT_STAGE_COPY.install.title);
  assert.equal(byInstallStage.subtitle, SAVE_IMPORT_STAGE_COPY.install.subtitle);
  assert.equal(byInstallStage.technicalDetail, 'Loading fmsave 0.18.5 decoder');

  const byReadStage = resolveSaveImportStageCopy({
    stage: 'read',
    label: 'Opening via WORKERFS',
  });
  assert.equal(byReadStage.title, SAVE_IMPORT_STAGE_COPY.open_save.title);
  assert.equal(byReadStage.technicalDetail, 'Opening via WORKERFS');

  // Unknown stage with jargon falls back to safe default copy
  const unknownJargon = resolveSaveImportStageCopy({
    stage: 'parse',
    step: 'MEMFS copy',
    label: 'Copying ArrayBuffer into MEMFS',
  });
  assert.equal(unknownJargon.title, PLAYER_COPY.saveImport.defaultTitle);
  assert.equal(unknownJargon.subtitle, PLAYER_COPY.saveImport.defaultSubtitle);
  assert.equal(unknownJargon.technicalDetail, 'Copying ArrayBuffer into MEMFS');

  // Clean custom stage passes through untouched
  const cleanCustom = resolveSaveImportStageCopy({
    stage: 'parse',
    step: 'Reading fixtures',
    label: 'Loading 38 league fixtures…',
  });
  assert.equal(cleanCustom.title, 'Reading fixtures');
  assert.equal(cleanCustom.subtitle, 'Loading 38 league fixtures…');
  assert.equal(cleanCustom.technicalDetail, undefined);

  // Empty fallback
  const empty = resolveSaveImportStageCopy({});
  assert.equal(empty.title, PLAYER_COPY.saveImport.defaultTitle);
  assert.equal(empty.subtitle, PLAYER_COPY.saveImport.defaultSubtitle);
});

test('R185: resolveSaveImportErrorCopy maps structured codes and raw runtime errors to plain guidance', () => {
  assert.equal(
    resolveSaveImportErrorCopy('memfs_limit', 'raw MEMFS detail').message,
    SAVE_IMPORT_ERROR_COPY.memfs_limit,
  );
  assert.equal(
    resolveSaveImportErrorCopy('memfs_limit', 'raw MEMFS detail').technicalDetail,
    'raw MEMFS detail',
  );
  assert.equal(
    resolveSaveImportErrorCopy('NotAFmSaveError: invalid magic').message,
    SAVE_IMPORT_ERROR_COPY.not_fm_save,
  );
  assert.equal(
    resolveSaveImportErrorCopy('UnsupportedGameError: FM24').message,
    SAVE_IMPORT_ERROR_COPY.unsupported_game,
  );
  assert.match(SAVE_IMPORT_ERROR_COPY.unsupported_game, /Only FM27 saves are supported/i);
  assert.doesNotMatch(SAVE_IMPORT_ERROR_COPY.unsupported_game, /\bFM26\b/i);
  assert.equal(
    resolveSaveImportErrorCopy('CorruptSaveError: truncated').message,
    SAVE_IMPORT_ERROR_COPY.corrupt_save,
  );
  assert.equal(
    resolveSaveImportErrorCopy('Refusing to copy ArrayBuffer into MEMFS BUFFER_TMP').message,
    SAVE_IMPORT_ERROR_COPY.memfs_limit,
  );
  assert.equal(
    resolveSaveImportErrorCopy('WebAssembly MemoryError: out of memory').message,
    SAVE_IMPORT_ERROR_COPY.out_of_memory,
  );
  assert.equal(
    resolveSaveImportErrorCopy('Pyodide failed to initialize').message,
    SAVE_IMPORT_ERROR_COPY.unknown_error,
  );
  assert.equal(resolveSaveImportErrorCopy('').message, SAVE_IMPORT_ERROR_COPY.unknown_error);
  assert.equal(
    resolveSaveImportErrorCopy('Could not open that file right now.').message,
    'Could not open that file right now.',
  );
});

test('R185: default rendered views hide technical details and contain zero prohibited engineering jargon', () => {
  // 1. FmUploadProgressCard with jargon technicalDetail collapsed by default
  const uploadHtml = renderToStaticMarkup(
    React.createElement(FmUploadProgressCard, {
      stage: {
        stage: 'boot',
        stageCode: 'boot',
        step: 'Preparing save reader',
        label: 'Starting the local save reader on your device…',
        technicalDetail: 'Pyodide 314.0.8 WORKERFS WebAssembly',
      },
      elapsedSec: 3,
      clubCoreReady: false,
      wakeLockActive: false,
      onCancel: () => {},
    }),
  );
  assert.match(uploadHtml, /Preparing save reader/);
  assert.match(uploadHtml, /Technical details/);
  assert.match(uploadHtml, /aria-expanded="false"/);
  assert.deepEqual(findProhibitedPlayerCopyTerms(uploadHtml), []);

  // 2. ClubBaselineStrip renders compact single-row context with zero prohibited terms
  const baselineHtml = renderToStaticMarkup(
    React.createElement(ClubBaselineStrip, {
      activeTab: 'sync',
      hubPanel: 'analyst',
      hydrated: null,
      hasSave: true,
      saveDate: '14/03/2027',
      nextFixture: 'vs Liverpool (H)',
      wageSpend: '£142K/wk',
      summary: computeCompetitiveSummary([]),
      leagueStandingSub: '1st · Premier League · 68 pts',
      hasManualMatches: false,
      onOpenDataAndSave: () => {},
    }),
  );
  assert.match(baselineHtml, /Data &amp; Save/);
  assert.deepEqual(findProhibitedPlayerCopyTerms(baselineHtml), []);

  // 3. LiveFmSaveProofCard shows Save synced locally and collapsed Technical details
  const minimalHydrated = {
    decodedPayload: {
      meta: {
        clubName: 'Arsenal FC',
        managerName: 'Mikel Arteta',
        game: 'FM27',
        build: '27.1.0',
        fileName: 'arsenal.fm',
        fileSizeMb: 42.5,
        fmsaveVersion: '0.18.5',
        mountMode: 'WORKERFS',
      },
      players: [],
      staff: [],
      playedMatches: [],
      upcomingFixtures: [],
      leagueStanding: null,
      finances: null,
      tactics: [],
      activeInjuries: [],
      mentoring: [],
    },
    updatedSquad: [],
    saveDateLabel: '14/03/2027',
    fastSync: false,
  } as unknown as HydratedSaveState;

  const proofHtml = renderToStaticMarkup(
    React.createElement(LiveFmSaveProofCard, { hydrated: minimalHydrated }),
  );
  assert.match(proofHtml, /Save synced locally/);
  assert.match(proofHtml, /Technical details/);
  assert.match(proofHtml, /aria-expanded="false"/);
  assert.deepEqual(findProhibitedPlayerCopyTerms(proofHtml), []);

  // 4. Fm27BinaryCalibrationLab renders as Tactic Role Calibration with collapsed Technical details
  const calibrationHtml = renderToStaticMarkup(
    React.createElement(Fm27BinaryCalibrationLab, {
      isOpen: true,
      decodedPayload: null,
      onClose: () => {},
      onDictionaryChanged: () => {},
    }),
  );
  assert.match(calibrationHtml, /Tactic Role Calibration/);
  assert.match(calibrationHtml, /In-Possession &amp; Out-of-Possession Roles/);
  assert.match(calibrationHtml, /Export Rules/);
  assert.match(calibrationHtml, /Technical details/);
  assert.match(calibrationHtml, /aria-expanded="false"/);
  assert.deepEqual(findProhibitedPlayerCopyTerms(calibrationHtml), []);
});

test('R185: audited secondary modals and archives use plain football-management labels', () => {
  const mobileMore = readSrc('src/components/MobileMoreSheet.tsx');
  const staffModal = readSrc('src/components/StaffDetailModal.tsx');
  const matchArchive = readSrc('src/components/MatchLogArchive.tsx');

  assert.doesNotMatch(mobileMore, /Export JSON Backup/);
  assert.doesNotMatch(mobileMore, /Reset Local Memory/);
  assert.match(mobileMore, /MOBILE_MORE_COPY\.exportClubBackup/);
  assert.match(mobileMore, /MOBILE_MORE_COPY\.clearSavedData/);
  assert.equal(PLAYER_COPY.mobileMore.exportClubBackup, 'Export Club Backup');
  assert.equal(PLAYER_COPY.mobileMore.clearSavedData, 'Clear Saved Data');

  assert.doesNotMatch(staffModal, /FM27 Preferred Jobs \(fmsave\)/);
  assert.match(staffModal, /FM27 Preferred Jobs/);

  assert.doesNotMatch(matchArchive, /Gemini 3\.5 Tactical Analyst/);
  assert.match(matchArchive, /'Tactical Analyst'/);
});

test('R214: resolveSaveImportErrorCopy maps HTTP statuses, missing uploadId, timeouts, network errors, worker errors, and stack traces to plain guidance while keeping technicalDetail', () => {
  const http500 = resolveSaveImportErrorCopy('Failed to initialize server upload (HTTP 500).');
  assert.equal(http500.message, SAVE_IMPORT_ERROR_COPY.server_unreachable);
  assert.equal(http500.technicalDetail, 'Failed to initialize server upload (HTTP 500).');
  assert.doesNotMatch(http500.message, /\bHTTP\s*500\b/i);

  const missingUploadId = resolveSaveImportErrorCopy('Server did not return an uploadId.');
  assert.equal(missingUploadId.message, SAVE_IMPORT_ERROR_COPY.server_unreachable);
  assert.equal(missingUploadId.technicalDetail, 'Server did not return an uploadId.');
  assert.doesNotMatch(missingUploadId.message, /uploadId/i);

  const missingJobId = resolveSaveImportErrorCopy('Server did not return a decode jobId.');
  assert.equal(missingJobId.message, SAVE_IMPORT_ERROR_COPY.server_unreachable);
  assert.equal(missingJobId.technicalDetail, 'Server did not return a decode jobId.');

  const networkFail = resolveSaveImportErrorCopy('TypeError: Failed to fetch');
  assert.equal(networkFail.message, SAVE_IMPORT_ERROR_COPY.server_unreachable);
  assert.equal(networkFail.technicalDetail, 'TypeError: Failed to fetch');

  const http504 = resolveSaveImportErrorCopy('Server decoder unavailable (HTTP 504).');
  assert.equal(http504.message, SAVE_IMPORT_ERROR_COPY.server_timeout);
  assert.equal(http504.technicalDetail, 'Server decoder unavailable (HTTP 504).');

  const timedOut = resolveSaveImportErrorCopy(
    'ERR_CONNECTION_TIMED_OUT: Save reader worker at wss://reader.fm27hub.internal failed to respond within 15000ms.',
  );
  assert.equal(timedOut.message, SAVE_IMPORT_ERROR_COPY.server_timeout);
  assert.match(timedOut.technicalDetail ?? '', /ERR_CONNECTION_TIMED_OUT/);
  assert.doesNotMatch(timedOut.message, /worker|wss:\/\/|ERR_CONNECTION/i);

  const http507 = resolveSaveImportErrorCopy('Server decoder unavailable (HTTP 507).');
  assert.equal(http507.message, SAVE_IMPORT_ERROR_COPY.out_of_memory);
  assert.equal(http507.technicalDetail, 'Server decoder unavailable (HTTP 507).');

  const workerFail = resolveSaveImportErrorCopy('fm-save-worker.js failed to load');
  assert.equal(workerFail.message, SAVE_IMPORT_ERROR_COPY.worker_init_failed);
  assert.equal(workerFail.technicalDetail, 'fm-save-worker.js failed to load');

  const stackTrace = resolveSaveImportErrorCopy(
    'Unexpected failure\n    at decodeSave (fmSaveReader.ts:612)',
  );
  assert.equal(stackTrace.message, SAVE_IMPORT_ERROR_COPY.unknown_error);
  assert.match(stackTrace.technicalDetail ?? '', /decodeSave/);
});

test('R214: InlineAiErrorBanner renders plain guidance, recovery buttons, and collapsed Technical details without leaking raw diagnostics', () => {
  const html = renderToStaticMarkup(
    React.createElement(InlineAiErrorBanner, {
      message: SAVE_IMPORT_ERROR_COPY.server_unreachable,
      technicalDetail: 'Failed to initialize server upload (HTTP 500).',
      retryLabel: 'Retry import',
      onRetry: () => {},
      secondaryAction: React.createElement(
        'button',
        { type: 'button', className: 'min-h-[44px] sm:min-h-[36px]' },
        'Decode on this device',
      ),
      onDismiss: () => {},
    }),
  );

  assert.match(html, /role="alert"/);
  assert.match(html, /Retry import/);
  assert.match(html, /Decode on this device/);
  assert.match(html, /Technical details/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(
    html,
    /HTTP 500/,
    'Raw HTTP status must stay hidden while Technical details is collapsed',
  );
});

test('R214: FmUploadProgressCard renders device-aware fallback wording for desktop vs mobile browsers', () => {
  const baseStage = {
    stage: 'read' as const,
    step: 'Uploading save',
    label: 'Uploading save to server…',
    canFallbackToLocal: true,
  };

  const desktopHtml = renderToStaticMarkup(
    React.createElement(FmUploadProgressCard, {
      stage: baseStage,
      elapsedSec: 5,
      clubCoreReady: false,
      wakeLockActive: false,
      isMobileDevice: false,
      onDecodeOnPhone: () => {},
      onCancel: () => {},
    }),
  );
  assert.match(desktopHtml, /Decode on this device/);
  assert.doesNotMatch(desktopHtml, /Decode on phone instead/);

  const mobileHtml = renderToStaticMarkup(
    React.createElement(FmUploadProgressCard, {
      stage: baseStage,
      elapsedSec: 5,
      clubCoreReady: false,
      wakeLockActive: false,
      isMobileDevice: true,
      onDecodeOnPhone: () => {},
      onCancel: () => {},
    }),
  );
  assert.match(mobileHtml, /Decode on phone instead/);
  assert.doesNotMatch(mobileHtml, /Decode on this device/);
});

test('R243: player-facing components and hooks contain zero denylisted jargon or US spellings', () => {
  const r243Patterns: ReadonlyArray<{ term: string; pattern: RegExp }> = [
    { term: 'JSON backup', pattern: /\bJSON backup\b/i },
    { term: 'Bucket Category', pattern: /\bBucket Category\b/i },
    { term: 'SemHiel2003', pattern: /\bSemHiel2003\b/i },
    { term: 'table timeout', pattern: /\btable timeout\b/i },
    { term: 'Shutouts', pattern: /\bShutouts?\b/i },
    { term: 'Rest-Defense', pattern: /\bRest-Defense\b/i },
    { term: 'Analyzing…', pattern: /\bAnalyzing(?:\u2026|\.\.\.)/i },
    { term: 'role catalog', pattern: /\brole catalog\b/i },
  ];

  const auditedFiles = [
    'src/components/analyst/HubFinancesPanel.tsx',
    'src/components/MatchLogArchive.tsx',
    'src/components/MatchdayCompanionView.tsx',
    'src/components/MatchLogCard.tsx',
    'src/components/MatchLogDebriefPanel.tsx',
    'src/components/KnowledgeBasePanel.tsx',
    'src/components/SetPiecesAndTraining.tsx',
    'src/components/player-detail/ContractTab.tsx',
    'src/components/squad/SquadStatsNotice.tsx',
    'src/components/squad/SquadTrainingView.tsx',
    'src/components/shell/AppHeader.tsx',
    'src/App.tsx',
    'src/hooks/useSavePersistence.ts',
    'src/utils/mobileNavHelpers.ts',
  ];

  for (const relPath of auditedFiles) {
    const src = readSrc(relPath);
    for (const { term, pattern } of r243Patterns) {
      assert.doesNotMatch(
        src,
        pattern,
        `Prohibited player-facing term "${term}" found in ${relPath}`,
      );
    }
  }

  const financesSrc = readSrc('src/components/analyst/HubFinancesPanel.tsx');
  assert.doesNotMatch(financesSrc, /\bselectors\b/i);
  assert.doesNotMatch(financesSrc, /\bfmsave\b/i);

  const matchArchiveSrc = readSrc('src/components/MatchLogArchive.tsx');
  assert.match(matchArchiveSrc, /Goals & Clean Sheets/);
  assert.match(matchArchiveSrc, /Rest-Defence Base/);

  const matchCardSrc =
    readSrc('src/components/MatchLogCard.tsx') + readSrc('src/components/MatchLogDebriefPanel.tsx');
  assert.match(matchCardSrc, /Analysing…/);

  const kbSrc = readSrc('src/components/KnowledgeBasePanel.tsx');
  assert.match(kbSrc, /role catalogue/);
});

test('R388: resolveSaveImportErrorCopy returns classified FmSaveErrorCode for structured codes, raw errors, and plain server messages', () => {
  assert.equal(resolveSaveImportErrorCopy('not_fm_save').code, 'not_fm_save');
  assert.equal(resolveSaveImportErrorCopy('NotAFmSaveError: bad header').code, 'not_fm_save');
  assert.equal(
    resolveSaveImportErrorCopy('This file is not a valid Football Manager (.fm) save file.').code,
    'not_fm_save',
  );
  assert.equal(resolveSaveImportErrorCopy('UnsupportedGameError: FM24').code, 'unsupported_game');
  assert.equal(
    resolveSaveImportErrorCopy(
      'This .fm save comes from an unsupported Football Manager version/build. fmsave supports FM26 and FM27 saves.',
    ).code,
    'unsupported_game',
  );
  assert.equal(resolveSaveImportErrorCopy('CorruptSaveError: truncated').code, 'corrupt_save');
  assert.equal(
    resolveSaveImportErrorCopy(
      'The .fm save appears incomplete or still being written by Football Manager. Save again or copy the file first.',
    ).code,
    'corrupt_save',
  );
  assert.equal(resolveSaveImportErrorCopy('HTTP 507 out of memory').code, 'out_of_memory');
  assert.equal(resolveSaveImportErrorCopy('MEMFS limit reached').code, 'memfs_limit');
  assert.equal(resolveSaveImportErrorCopy('HTTP 504 gateway timeout').code, 'server_timeout');
  assert.equal(resolveSaveImportErrorCopy('TypeError: Failed to fetch').code, 'server_unreachable');
  assert.equal(resolveSaveImportErrorCopy('fm-save-worker failed').code, 'worker_init_failed');
  assert.equal(resolveSaveImportErrorCopy('').code, 'unknown_error');
});

test('R389: resolveSaveImportErrorCopy maps HTTP 401 and unauthorized errors to server_unauthorized', () => {
  const http401 = resolveSaveImportErrorCopy('HTTP 401');
  assert.equal(http401.code, 'server_unauthorized');
  assert.equal(http401.message, SAVE_IMPORT_ERROR_COPY.server_unauthorized);
  assert.notEqual(http401.message, SAVE_IMPORT_ERROR_COPY.server_unreachable);
  assert.doesNotMatch(http401.message, /HUB_ACCESS_TOKEN|401/);

  const uploadInit401 = resolveSaveImportErrorCopy(
    'Failed to initialize server upload (HTTP 401).',
  );
  assert.equal(uploadInit401.code, 'server_unauthorized');
  assert.equal(uploadInit401.message, SAVE_IMPORT_ERROR_COPY.server_unauthorized);

  const byCode = resolveSaveImportErrorCopy('server_unauthorized');
  assert.equal(byCode.code, 'server_unauthorized');
  assert.equal(byCode.message, SAVE_IMPORT_ERROR_COPY.server_unauthorized);
});

test('R694: FmUploadProgressCard stall tips are device-aware and contain zero prohibited engineering jargon', () => {
  const desktopStallHtml = renderToStaticMarkup(
    React.createElement(FmUploadProgressCard, {
      stage: {
        stage: 'parse',
        label: 'Uploading save to server',
        stallTipVisible: true,
        transport: 'server_upload',
      },
      elapsedSec: 9,
      clubCoreReady: false,
      wakeLockActive: false,
      isMobileDevice: false,
      onCancel: () => {},
    }),
  );
  assert.match(desktopStallHtml, /Slow file read tip:/);
  assert.match(desktopStallHtml, /local folder on this device/);
  assert.doesNotMatch(desktopStallHtml, /Google Drive tip:/);
  assert.deepEqual(findProhibitedPlayerCopyTerms(desktopStallHtml), []);

  const mobileStallHtml = renderToStaticMarkup(
    React.createElement(FmUploadProgressCard, {
      stage: {
        stage: 'parse',
        label: 'Uploading save to server',
        stallTipVisible: true,
        transport: 'server_upload',
      },
      elapsedSec: 9,
      clubCoreReady: false,
      wakeLockActive: false,
      isMobileDevice: true,
      onCancel: () => {},
    }),
  );
  assert.match(mobileStallHtml, /Google Drive tip:/);
  assert.doesNotMatch(mobileStallHtml, /Slow file read tip:/);
  assert.deepEqual(findProhibitedPlayerCopyTerms(mobileStallHtml), []);
});
