/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Centralized player-facing copy catalog for save import, club status,
 * verification, calibration, and secondary modals.
 *
 * Technical diagnostics (runtime names, mount modes, bitfield signatures,
 * decoder versions) are kept separate and revealed only inside explicit
 * collapsed "Technical details" disclosures or browser console logs.
 */

export type FmSaveStageCode =
  | 'boot'
  | 'install'
  | 'memfs_limit'
  | 'open_save'
  | 'squad'
  | 'finances'
  | 'staff'
  | 'tactics'
  | 'injuries'
  | 'facilities'
  | 'competition_rules'
  | 'transfer_windows'
  | 'secondary_ops'
  | 'player_match_stats'
  | 'contracts_and_bans'
  | 'shortlist'
  | 'fixtures'
  | 'league_table'
  | 'team_match_stats'
  | 'player_season_stats'
  | 'player_season_history'
  | 'server_complete'
  | 'server_running'
  | 'fallback_on_device'
  | 'fallback_browser'
  | 'fallback_fast_sync';

export type FmSaveErrorCode =
  | 'not_fm_save'
  | 'unsupported_game'
  | 'corrupt_save'
  | 'out_of_memory'
  | 'memfs_limit'
  | 'worker_init_failed'
  | 'server_timeout'
  | 'server_unreachable'
  | 'unknown_error';

export interface SaveImportStageCopy {
  title: string;
  subtitle: string;
  technicalDetail?: string;
}

export interface SaveImportErrorCopy {
  message: string;
  technicalDetail?: string;
}

export interface SaveImportStageInput {
  stage?: 'boot' | 'install' | 'read' | 'parse';
  stageCode?: string;
  step?: string;
  phase?: string;
  label?: string;
  technicalDetail?: string;
}

export const SAVE_IMPORT_STAGE_COPY: Record<FmSaveStageCode, { title: string; subtitle: string }> =
  {
    boot: {
      title: 'Preparing save reader',
      subtitle: 'Starting the local save reader on your device…',
    },
    install: {
      title: 'Preparing save reader',
      subtitle: 'Loading Football Manager save tools on your device…',
    },
    memfs_limit: {
      title: 'Save file too large for quick buffer',
      subtitle:
        'Pick your .fm save directly from the file picker so it can be read without extra device memory.',
    },
    open_save: {
      title: 'Step 1 of 4 · Opening save',
      subtitle: 'Opening your Football Manager save file…',
    },
    squad: {
      title: 'Step 1 of 4 · Reading squad',
      subtitle: 'Reading squad players, attributes, contracts, and injuries…',
    },
    finances: {
      title: 'Step 2 of 4 · Reading finances',
      subtitle: 'Reading club finances and 12-month cash runway…',
    },
    staff: {
      title: 'Step 2 of 4 · Reading staff',
      subtitle: 'Reading coaching, recruitment, and medical staff…',
    },
    tactics: {
      title: 'Step 2 of 4 · Reading tactics',
      subtitle: 'Reading active tactics and mentoring groups…',
    },
    injuries: {
      title: 'Step 3 of 4 · Reading injuries',
      subtitle: 'Reading club injury records…',
    },
    facilities: {
      title: 'Step 3 of 4 · Reading facilities',
      subtitle: 'Reading training and youth facilities…',
    },
    competition_rules: {
      title: 'Step 3 of 4 · Reading competition rules',
      subtitle: 'Reading league and cup registration rules…',
    },
    transfer_windows: {
      title: 'Step 3 of 4 · Reading transfer windows',
      subtitle: 'Reading transfer window dates…',
    },
    secondary_ops: {
      title: 'Step 3 of 4 · Reading club details',
      subtitle: 'Reading sponsorships, set pieces, and training…',
    },
    player_match_stats: {
      title: 'Step 3 of 4 · Reading recent form',
      subtitle: 'Reading recent player match form…',
    },
    contracts_and_bans: {
      title: 'Step 3 of 4 · Reading contracts',
      subtitle: 'Reading contract and suspension details…',
    },
    shortlist: {
      title: 'Step 3 of 4 · Reading shortlist',
      subtitle: 'Reading your in-game FM27 shortlist…',
    },
    fixtures: {
      title: 'Step 4 of 4 · Loading fixtures',
      subtitle: 'Loading fixtures and match results…',
    },
    league_table: {
      title: 'Step 4 of 4 · Loading league table',
      subtitle: 'Loading the domestic league table…',
    },
    team_match_stats: {
      title: 'Step 4 of 4 · Loading match stats',
      subtitle: 'Loading team match stats (xG, shots, and possession)…',
    },
    player_season_stats: {
      title: 'Step 4 of 4 · Loading season stats',
      subtitle: 'Loading player season statistics…',
    },
    player_season_history: {
      title: 'Step 4 of 4 · Loading career history',
      subtitle: 'Loading player career history…',
    },
    server_complete: {
      title: 'Finalising save',
      subtitle: 'Save read complete — updating your club hub…',
    },
    server_running: {
      title: 'Reading save',
      subtitle: 'Reading your Football Manager save file…',
    },
    fallback_on_device: {
      title: 'Reading on this device',
      subtitle: 'Switched to reading your save on this device…',
    },
    fallback_browser: {
      title: 'Reading on this device',
      subtitle: 'Server reader unavailable — switching to reading on your device…',
    },
    fallback_fast_sync: {
      title: 'Reading with Fast Sync',
      subtitle: 'Switching to on-device Fast Sync to save device memory…',
    },
  };

export const SAVE_IMPORT_ERROR_COPY: Record<FmSaveErrorCode, string> = {
  not_fm_save: 'This file is not a valid Football Manager (.fm) save file.',
  unsupported_game:
    'This .fm save comes from an unsupported Football Manager version. Only FM26 and FM27 saves are supported.',
  corrupt_save:
    'This .fm save appears incomplete or is still being written by Football Manager. Save again or copy the file first.',
  out_of_memory:
    'Your browser ran out of memory while reading this save. Close extra tabs, try Fast Sync, or import on desktop.',
  memfs_limit:
    'This save is too large to read from a temporary buffer. Pick the .fm file again from the file picker so it can be read directly.',
  worker_init_failed:
    'Could not start the local save reader on your device. Check your connection and try again.',
  server_timeout:
    'The server save reader took too long to respond. Try again or decode it privately on this device.',
  server_unreachable:
    'The server save reader could not be reached. Try again or decode it privately on this device.',
  unknown_error: 'Could not finish reading this .fm save. Please try importing the file again.',
};

export const PLAYER_COPY = {
  saveImport: {
    defaultTitle: 'Syncing .fm Save',
    defaultSubtitle: 'Reading your Football Manager save file…',
    technicalDetailsLabel: 'Technical details',
    hideTechnicalDetailsLabel: 'Hide technical details',
  },
  clubStatus: {
    savedOnDevice: 'Saved on device',
    saveSyncedLocally: 'Save synced locally',
    localSaveReader: 'Football Manager 27 · Local Save Reader',
    awaitingSave: 'Awaiting .fm save — drop a save to sync',
  },
  saveProof: {
    verifiedPrefix: 'Save synced locally',
    technicalDetailsLabel: 'Technical details',
    technicalDetailsHint: 'Decoder info & raw save data',
  },
  governance: {
    loadedFromSave: 'Loaded from your .fm save',
    notAvailableInSave: 'Not available in this save file',
  },
  calibration: {
    title: 'Tactic Role Calibration',
    readPrivately: 'Read privately on your device',
    exportRules: 'Export Rules',
    closeAriaLabel: 'Close Tactic Role Calibration',
    tabs: {
      roles: 'Role Mapping',
      instructions: 'Team & Player Instructions',
      diff: 'Compare Saves',
      governance: 'Club Rules',
    },
    rolesHeading: 'In-Possession & Out-of-Possession Roles',
    rolesDescription:
      'Role mappings match each player position and tactical phase automatically, so tweaking individual player instructions will not break role detection in future saves.',
    rolesEmptyState: 'Import an FM27 save file to review and adjust tactic role mappings.',
    technicalDetailsLabel: 'Technical details',
    technicalDetailsHint: 'Patch diagnostics & raw rule export',
    copyPatchReport: 'Copy Patch Diagnostic Report',
    exportRawJson: 'Export Raw JSON',
  },
  mobileMore: {
    exportClubBackup: 'Export Club Backup',
    clearSavedData: 'Clear Saved Data',
    confirmClearSavedData: 'Tap Again to Confirm Clear',
  },
  staffDetail: {
    preferredJobsHeading: 'FM27 Preferred Jobs',
  },
  matchLog: {
    analystSource: 'Tactical Analyst' as const,
    playbookSource: 'Playbook v2.0 Engine' as const,
  },
} as const;

/**
 * Denylisted internal engineering, runtime, filesystem, serialization, and
 * model terms that must never appear in default player-facing copy.
 */
export const PROHIBITED_PLAYER_COPY_PATTERNS: ReadonlyArray<{
  term: string;
  pattern: RegExp;
}> = [
  { term: 'Pyodide', pattern: /\bPyodide\b/i },
  { term: 'WebAssembly', pattern: /\bWebAssembly\b/i },
  { term: 'WORKERFS', pattern: /\bWORKERFS\b/i },
  { term: 'MEMFS', pattern: /\bMEMFS\b/i },
  { term: 'ArrayBuffer', pattern: /\bArrayBuffer\b/i },
  { term: 'fmsave', pattern: /\bfmsave\b/i },
  { term: 'roleBits', pattern: /\broleBits\b/i },
  { term: 'trailBits', pattern: /\btrailBits\b/i },
  { term: 'MEMORY ACTIVE', pattern: /\bMEMORY ACTIVE\b/ },
  { term: 'Zero Mock Baseline', pattern: /\bZero Mock Baseline\b/i },
  { term: 'UID-first hydration', pattern: /\bUID-first hydration\b/i },
  { term: 'hydrating Command Hub', pattern: /\bhydrating Command Hub\b/i },
  { term: 'Pre-Flight Payload Check', pattern: /\bPre-Flight Payload Check\b/i },
  { term: 'Core Fields Failed Extraction', pattern: /\bCore Fields Failed Extraction\b/i },
  { term: 'Strict auto-extract mode', pattern: /\bStrict auto-extract mode\b/i },
  { term: 'Gemini 3.5 Tactical Analyst', pattern: /\bGemini 3\.5 Tactical Analyst\b/i },
  { term: 'Export JSON Backup', pattern: /\bExport JSON Backup\b/i },
  { term: 'JSON backup', pattern: /\bJSON backup\b/i },
  { term: 'Bucket Category', pattern: /\bBucket Category\b/i },
  { term: 'SemHiel2003', pattern: /\bSemHiel2003\b/i },
  { term: 'table timeout', pattern: /\btable timeout\b/i },
  { term: 'Shutouts', pattern: /\bShutouts?\b/i },
  { term: 'Rest-Defense', pattern: /\bRest-Defense\b/i },
  { term: 'Analyzing…', pattern: /\bAnalyzing\b/i },
  { term: 'role catalog', pattern: /\brole catalog\b/i },
  { term: 'Reset Local Memory', pattern: /\bReset Local Memory\b/i },
  { term: 'Inspect Raw Decoded', pattern: /\bInspect Raw Decoded\b/i },
];

export function findProhibitedPlayerCopyTerms(text: string): string[] {
  const hits: string[] = [];
  for (const { term, pattern } of PROHIBITED_PLAYER_COPY_PATTERNS) {
    if (pattern.test(text)) {
      hits.push(term);
    }
  }
  return hits;
}

function isStageCode(value: string | undefined): value is FmSaveStageCode {
  return Boolean(value && value in SAVE_IMPORT_STAGE_COPY);
}

function isErrorCode(value: string | undefined): value is FmSaveErrorCode {
  return Boolean(value && value in SAVE_IMPORT_ERROR_COPY);
}

function inferStageCodeFromStage(input: SaveImportStageInput): FmSaveStageCode | null {
  if (isStageCode(input.stageCode)) return input.stageCode;
  if (isStageCode(input.phase)) return input.phase;
  if (input.stage === 'boot') return 'boot';
  if (input.stage === 'install') return 'install';
  if (input.stage === 'read') return 'open_save';
  return null;
}

/**
 * Resolves a save-import progress event into plain player-facing title and
 * subtitle copy while keeping any technical details separate for collapsed
 * diagnostics.
 */
export function resolveSaveImportStageCopy(input: SaveImportStageInput): SaveImportStageCopy {
  const mappedCode = inferStageCodeFromStage(input);
  const rawLabel = (input.label || '').trim();
  const rawStep = (input.step || '').trim();
  const rawHasJargon = findProhibitedPlayerCopyTerms(`${rawStep} ${rawLabel}`).length > 0;

  const technicalDetail =
    input.technicalDetail?.trim() || (rawHasJargon ? rawLabel || rawStep : undefined);

  if (mappedCode) {
    const catalogEntry = SAVE_IMPORT_STAGE_COPY[mappedCode];
    const useIncomingLabel = rawLabel.length > 0 && !rawHasJargon && !input.stageCode;
    return {
      title: !rawHasJargon && rawStep && !input.stageCode ? rawStep : catalogEntry.title,
      subtitle: useIncomingLabel ? rawLabel : catalogEntry.subtitle,
      technicalDetail,
    };
  }

  if (rawHasJargon) {
    return {
      title: PLAYER_COPY.saveImport.defaultTitle,
      subtitle: PLAYER_COPY.saveImport.defaultSubtitle,
      technicalDetail,
    };
  }

  return {
    title: rawStep || PLAYER_COPY.saveImport.defaultTitle,
    subtitle: rawLabel || PLAYER_COPY.saveImport.defaultSubtitle,
    technicalDetail,
  };
}

/**
 * Resolves a save-import error code or raw message into plain player-facing
 * guidance while keeping raw technical text for console logs or diagnostics.
 */
export function resolveSaveImportErrorCopy(
  codeOrMessage: string,
  technicalDetail?: string,
): SaveImportErrorCopy {
  const trimmed = (codeOrMessage || '').trim();
  if (isErrorCode(trimmed)) {
    return {
      message: SAVE_IMPORT_ERROR_COPY[trimmed],
      technicalDetail: technicalDetail?.trim() || undefined,
    };
  }

  if (/NotAFmSaveError/i.test(trimmed)) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.not_fm_save,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }
  if (/UnsupportedGameError/i.test(trimmed)) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.unsupported_game,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }
  if (/CorruptSaveError/i.test(trimmed)) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.corrupt_save,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }
  if (/MEMFS|BUFFER_TMP|MAX_MEMFS/i.test(trimmed)) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.memfs_limit,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }
  if (/MemoryError|out of memory|abort\(|\bHTTP\s*507\b/i.test(trimmed)) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.out_of_memory,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }
  if (
    /\bHTTP\s*(?:408|504)\b/i.test(trimmed) ||
    /\b(?:timed?\s*out|timeout|ETIMEDOUT|ERR_CONNECTION_TIMED_OUT)\b/i.test(trimmed) ||
    /took too long/i.test(trimmed)
  ) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.server_timeout,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }
  if (
    /\bHTTP\s*[45]\d{2}\b/i.test(trimmed) ||
    /\b(?:uploadId|jobId)\b/i.test(trimmed) ||
    /\b(?:Failed to fetch|NetworkError|TypeError:\s*fetch|ERR_CONNECTION_|ECONNREFUSED|ECONNRESET|ENOTFOUND|network\s+(?:error|failure|request failed))\b/i.test(
      trimmed,
    ) ||
    /Server (?:decoder|upload|chunk upload|decode status) (?:unavailable|failed)|Failed to initialize server upload|Failed to upload chunk|Failed to finish upload|Server \.fm decode failed/i.test(
      trimmed,
    )
  ) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.server_unreachable,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }
  if (/\b(?:fm-save-worker|web\s*worker|worker\b)/i.test(trimmed)) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.worker_init_failed,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }
  if (
    /Traceback \(most recent call last\)|(?:\n|\s)at\s+\S+\s*\(|\.[cm]?[jt]sx?:\d+|wss?:\/\//i.test(
      trimmed,
    )
  ) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.unknown_error,
      technicalDetail: technicalDetail?.trim() || trimmed,
    };
  }

  const hasJargon = findProhibitedPlayerCopyTerms(trimmed).length > 0;
  if (hasJargon || !trimmed) {
    return {
      message: SAVE_IMPORT_ERROR_COPY.unknown_error,
      technicalDetail: technicalDetail?.trim() || trimmed || undefined,
    };
  }

  return {
    message: trimmed,
    technicalDetail: technicalDetail?.trim() || undefined,
  };
}
