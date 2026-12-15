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
  resolveSaveImportErrorCopy,
  resolveSaveImportStageCopy,
} from './playerCopyCatalog.ts';
import { FmUploadProgressCard } from '../components/FmUploadProgressCard.tsx';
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
      collectStrings(val, prefix ? `${prefix}.${key}` : key)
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
      `Prohibited engineering term(s) [${hits.join(', ')}] found in ${entry.path}: "${entry.text}"`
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
    'Core Fields Failed Extraction',
    'Strict auto-extract mode',
    'Gemini 3.5 Tactical Analyst',
    'Export JSON Backup',
    'Reset Local Memory',
    'Inspect Raw Decoded .fm Data',
  ];

  for (const sample of sampleJargon) {
    assert.ok(
      findProhibitedPlayerCopyTerms(sample).length > 0,
      `Expected denylist to catch "${sample}"`
    );
  }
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
    SAVE_IMPORT_ERROR_COPY.memfs_limit
  );
  assert.equal(
    resolveSaveImportErrorCopy('memfs_limit', 'raw MEMFS detail').technicalDetail,
    'raw MEMFS detail'
  );
  assert.equal(
    resolveSaveImportErrorCopy('NotAFmSaveError: invalid magic').message,
    SAVE_IMPORT_ERROR_COPY.not_fm_save
  );
  assert.equal(
    resolveSaveImportErrorCopy('UnsupportedGameError: FM24').message,
    SAVE_IMPORT_ERROR_COPY.unsupported_game
  );
  assert.equal(
    resolveSaveImportErrorCopy('CorruptSaveError: truncated').message,
    SAVE_IMPORT_ERROR_COPY.corrupt_save
  );
  assert.equal(
    resolveSaveImportErrorCopy('Refusing to copy ArrayBuffer into MEMFS BUFFER_TMP').message,
    SAVE_IMPORT_ERROR_COPY.memfs_limit
  );
  assert.equal(
    resolveSaveImportErrorCopy('WebAssembly MemoryError: out of memory').message,
    SAVE_IMPORT_ERROR_COPY.out_of_memory
  );
  assert.equal(
    resolveSaveImportErrorCopy('Pyodide failed to initialize').message,
    SAVE_IMPORT_ERROR_COPY.unknown_error
  );
  assert.equal(
    resolveSaveImportErrorCopy('').message,
    SAVE_IMPORT_ERROR_COPY.unknown_error
  );
  assert.equal(
    resolveSaveImportErrorCopy('Could not open that file right now.').message,
    'Could not open that file right now.'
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
    })
  );
  assert.match(uploadHtml, /Preparing save reader/);
  assert.match(uploadHtml, /Technical details/);
  assert.match(uploadHtml, /aria-expanded="false"/);
  assert.deepEqual(findProhibitedPlayerCopyTerms(uploadHtml), []);

  // 2. ClubBaselineStrip shows Saved on device instead of MEMORY ACTIVE
  const baselineHtml = renderToStaticMarkup(
    React.createElement(ClubBaselineStrip, {
      activeTab: 'sync',
      hydrated: null,
      hasSave: true,
      saveDate: '14/03/2027',
      nextFixture: 'vs Liverpool (H)',
      managerName: 'Mikel Arteta',
      balance: '£84.50M',
      wageSpend: '£142K/wk',
      squadSize: 25,
      playerBasicWeekly: 142000,
      summary: computeCompetitiveSummary([]),
      leagueStandingSub: '1st · Premier League · 68 pts',
      hasManualMatches: false,
      manualMatchCount: 0,
      isRestoredFromMemory: true,
      showMobileDetails: false,
      liveGovernance: null,
      onToggleMobileDetails: () => {},
      onAskAnalystPrompt: () => {},
      onOpenCalibrationLab: () => {},
    })
  );
  assert.match(baselineHtml, /Saved on device/);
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
    React.createElement(LiveFmSaveProofCard, { hydrated: minimalHydrated })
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
      players: [],
      onClose: () => {},
      onDictionaryChanged: () => {},
    })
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
  assert.match(mobileMore, /PLAYER_COPY\.mobileMore\.exportClubBackup/);
  assert.match(mobileMore, /PLAYER_COPY\.mobileMore\.clearSavedData/);

  assert.doesNotMatch(staffModal, /FM27 Preferred Jobs \(fmsave\)/);
  assert.match(staffModal, /FM27 Preferred Jobs/);

  assert.doesNotMatch(matchArchive, /Gemini 3\.5 Tactical Analyst/);
  assert.match(matchArchive, /'Tactical Analyst'/);
});
