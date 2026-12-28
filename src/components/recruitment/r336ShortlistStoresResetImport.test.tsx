/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { CurrencyProvider } from '../../context/CurrencyContext';
import { ShortlistView } from './ShortlistView';
import {
  SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
  createShortlistFilterPreset,
  loadShortlistFilterPresets,
  saveShortlistFilterPresets,
} from '../../utils/shortlistFilterPresets';
import {
  FM27_IMPORTED_SCOUTING_TARGETS_KEY,
  FM27_STORAGE_KEY,
  saveImportedScoutingTargets,
  type FmHubPersistedState,
} from '../../services/fmStorage';
import {
  clearAllCompanionStores,
  normalizeCompanionStoresBackup,
  readCompanionStoresForBackup,
} from '../../services/companionStores';
import {
  buildFmStateBackupJson,
  commitFmStateBackup,
  parseFmStateBackupJson,
} from '../../services/fmBackup';
import {
  CROSS_TAB_STORAGE_KEY_TO_STORE_ID,
  resetCrossTabSyncForTests,
} from '../../services/crossTabSync';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../../utils/feedbackBus';
import { useFmFileIngest, type FmFileIngestOptions } from '../../hooks/useFmFileIngest';
import { evaluateInGameShortlist } from '../../utils/shortlistAdviceEngine';
import { buildSquadTransferAudit } from '../../utils/transferAudit';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { StorageLike } from '../../utils/browserStorage';

function makeQuotaError(): Error {
  const err = new Error('Storage quota exceeded');
  err.name = 'QuotaExceededError';
  return err;
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 501,
    name: 'Luka Petkovic',
    age: 21,
    nationality: 'Croatia',
    primaryPosition: 'M (C)',
    secondaryPositions: ['DM'],
    currentClub: 'Dinamo',
    personality: 'Model Professional',
    currentWagePw: 8_000,
    transferValue: 4_000_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 14,
    expires: '30/06/2028',
    demandedWageEur: 9_000,
    shortlistOrigin: 'in_game_shortlist',
    attributes: {
      passing: 16,
      vision: 15,
      stamina: 15,
      pace: 14,
      decisions: 15,
      firstTouch: 15,
      technique: 15,
      workRate: 15,
    },
    ...overrides,
  };
}

function makeShortlistAudit(targets: RecruitmentTarget[]) {
  const audit = buildSquadTransferAudit([], '14/02/2027');
  return evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: [],
    audit,
    divisionBenchmarks: null,
    lastMatchTactic: null,
    transferBudgetRemaining: 20_000_000,
  });
}

function makeBaseState(clubName = 'Bristol City'): FmHubPersistedState {
  return {
    version: 3,
    lastSyncedAt: '2027-02-14T12:00:00.000Z',
    saveDate: '14/02/2027',
    clubName,
    nextFixture: 'vs Leeds',
    leagueStandingSub: '3rd',
    wageSpend: '£120K',
    balance: '£8.5M',
    players: [],
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
  };
}

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

describe('R336: shortlist companion stores, quota warnings, filter reset, and scouting import', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    __resetFeedbackBusForTests();
    resetCrossTabSyncForTests();
  });

  afterEach(() => {
    __resetFeedbackBusForTests();
    resetCrossTabSyncForTests();
    harness.cleanup();
  });

  test('saveShortlistFilterPresets and saveImportedScoutingTargets return quota status on QuotaExceededError', () => {
    const quotaStorage: Pick<StorageLike, 'setItem'> = {
      setItem: () => {
        throw makeQuotaError();
      },
    };

    const { next } = createShortlistFilterPreset([], {
      name: 'U23 Midfielders',
      tierFilter: 'ACTIONABLE',
      posFilter: 'CM',
      ranges: {
        age: { min: 18, max: 23 },
        wage: { min: null, max: null },
        fee: { min: null, max: null },
        expiryMonths: { min: null, max: null },
      },
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 75,
      attributeRules: [],
    });

    const presetResult = saveShortlistFilterPresets(next, quotaStorage);
    assert.deepEqual(presetResult, { ok: false, quotaExceeded: true, unavailable: false });

    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      const targetResult = saveImportedScoutingTargets([makeTarget()], quotaStorage);
      assert.deepEqual(targetResult, { ok: false, quotaExceeded: true, unavailable: false });
    } finally {
      console.warn = originalWarn;
    }

    assert.deepEqual(saveShortlistFilterPresets(next, null), {
      ok: false,
      quotaExceeded: false,
      unavailable: true,
    });
    assert.deepEqual(saveImportedScoutingTargets([makeTarget()], null), {
      ok: false,
      quotaExceeded: false,
      unavailable: true,
    });
  });

  test('ShortlistView suppresses success toast and emits storage warning on QuotaExceededError during preset save, rename, and delete', () => {
    const existing = createShortlistFilterPreset([], {
      name: 'Existing Preset',
      tierFilter: 'ACTIONABLE',
      posFilter: 'CM',
      ranges: {
        age: { min: 18, max: 23 },
        wage: { min: null, max: null },
        fee: { min: null, max: null },
        expiryMonths: { min: null, max: null },
      },
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 75,
      attributeRules: [],
    }).next;
    window.localStorage.setItem(SHORTLIST_FILTER_PRESETS_STORAGE_KEY, JSON.stringify(existing));

    const originalSetItem = window.localStorage.setItem.bind(window.localStorage);
    Object.defineProperty(window.localStorage, 'setItem', {
      configurable: true,
      writable: true,
      value: () => {
        throw makeQuotaError();
      },
    });

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      render(
        <CurrencyProvider currencySymbol="£">
          <ShortlistView
            shortlistAudit={makeShortlistAudit([makeTarget()])}
            trackedTargets={[]}
            initialFiltersOpen={true}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CurrencyProvider>,
      );

      // 1. Save preset hits quota -> warning emitted, NO success toast
      fireEvent.click(screen.getByRole('button', { name: /Save Preset/i }));
      fireEvent.change(screen.getByLabelText('New filter preset name'), {
        target: { value: 'Quota Preset' },
      });
      fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));

      assert.equal(
        messages.some((m) => m.tone === 'success'),
        false,
      );
      assert.equal(
        messages.some(
          (m) =>
            m.tone === 'error' && m.text.includes('Shortlist filter presets could not be saved'),
        ),
        true,
      );

      // 2. Rename preset hits quota -> warning emitted after resetting cooldown
      __resetFeedbackBusForTests();
      const renameMessages: FeedbackMessage[] = [];
      const unsubRename = subscribeFeedback((msg) => renameMessages.push(msg));
      try {
        fireEvent.click(screen.getByLabelText('Rename preset Existing Preset'));
        fireEvent.change(screen.getByLabelText('Rename filter preset'), {
          target: { value: 'Renamed Preset' },
        });
        fireEvent.click(screen.getByLabelText('Confirm rename preset'));
        assert.equal(
          renameMessages.some(
            (m) => m.tone === 'error' && m.text.includes('browser storage is full'),
          ),
          true,
        );
      } finally {
        unsubRename();
      }

      // 3. Delete preset hits quota -> warning emitted after resetting cooldown
      __resetFeedbackBusForTests();
      const deleteMessages: FeedbackMessage[] = [];
      const unsubDelete = subscribeFeedback((msg) => deleteMessages.push(msg));
      try {
        fireEvent.click(screen.getByLabelText('Delete preset Renamed Preset'));
        assert.equal(
          deleteMessages.some(
            (m) => m.tone === 'error' && m.text.includes('browser storage is full'),
          ),
          true,
        );
      } finally {
        unsubDelete();
      }
    } finally {
      unsubscribe();
      Object.defineProperty(window.localStorage, 'setItem', {
        configurable: true,
        writable: true,
        value: originalSetItem,
      });
    }
  });

  test('ShortlistView re-syncs presets and clears activePresetId on snapshotResetNonce increment and cross-tab storage event', async () => {
    const presetA = createShortlistFilterPreset([], {
      name: 'Campaign A Preset',
      tierFilter: 'ACTIONABLE',
      posFilter: 'CM',
      ranges: {
        age: { min: 18, max: 24 },
        wage: { min: null, max: null },
        fee: { min: null, max: null },
        expiryMonths: { min: null, max: null },
      },
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 75,
      attributeRules: [],
    }).next;
    window.localStorage.setItem(SHORTLIST_FILTER_PRESETS_STORAGE_KEY, JSON.stringify(presetA));

    const audit = makeShortlistAudit([makeTarget()]);
    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={audit}
          trackedTargets={[]}
          initialFiltersOpen={true}
          snapshotResetNonce={0}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    const presetBtn = screen.getByRole('button', { name: 'Campaign A Preset' });
    fireEvent.click(presetBtn);
    assert.equal(presetBtn.getAttribute('aria-pressed'), 'true');

    // Simulate Clear All Data wiping companion stores and incrementing snapshotResetNonce
    clearAllCompanionStores(window.localStorage);
    assert.deepEqual(loadShortlistFilterPresets(window.localStorage), []);

    rerender(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={audit}
          trackedTargets={[]}
          initialFiltersOpen={true}
          snapshotResetNonce={1}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    assert.equal(screen.queryByRole('button', { name: 'Campaign A Preset' }), null);

    // Simulate another tab saving a new preset and firing a native storage event
    const presetB = createShortlistFilterPreset([], {
      name: 'Other Tab Preset',
      ranges: {
        age: { min: null, max: null },
        wage: { min: null, max: null },
        fee: { min: null, max: null },
        expiryMonths: { min: null, max: null },
      },
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 75,
      attributeRules: [],
    }).next;
    window.localStorage.setItem(SHORTLIST_FILTER_PRESETS_STORAGE_KEY, JSON.stringify(presetB));
    act(() => {
      window.dispatchEvent(
        new window.StorageEvent('storage', {
          key: SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
          newValue: JSON.stringify(presetB),
        }),
      );
    });

    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Other Tab Preset' }));
    });
    assert.equal(
      CROSS_TAB_STORAGE_KEY_TO_STORE_ID[SHORTLIST_FILTER_PRESETS_STORAGE_KEY],
      'shortlistFilterPresets',
    );
    assert.equal(
      CROSS_TAB_STORAGE_KEY_TO_STORE_ID[FM27_IMPORTED_SCOUTING_TARGETS_KEY],
      'importedScoutingTargets',
    );
  });

  test('ShortlistView shows Reset when basic filters (tier, position, search) are active and clears all basic and advanced filters', () => {
    const audit = makeShortlistAudit([
      makeTarget({ uid: 1, name: 'Luka Petkovic', primaryPosition: 'M (C)' }),
      makeTarget({ uid: 2, name: 'Marco Rossi', primaryPosition: 'ST (C)' }),
    ]);

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={audit}
          trackedTargets={[]}
          initialFiltersOpen={true}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    // Initially no filters active -> Reset button hidden
    assert.equal(screen.queryByRole('button', { name: /^Reset$/i }), null);

    // Activate basic search filter -> Reset button appears
    const searchInput = screen.getByLabelText('Search shortlist targets') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'Luka' } });
    assert.ok(screen.getByRole('button', { name: /^Reset$/i }));

    // Also activate position filter and min age advanced filter
    const posSelect = screen.getByLabelText('Filter shortlist by position') as HTMLSelectElement;
    fireEvent.change(posSelect, { target: { value: 'CM' } });
    const ageMinInput = screen.getByLabelText('Minimum Age') as HTMLInputElement;
    fireEvent.change(ageMinInput, { target: { value: '19' } });

    // Click Reset -> clears search, position, and advanced filter
    fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
    assert.equal(searchInput.value, '');
    assert.equal(posSelect.value, 'ALL');
    assert.equal(ageMinInput.value, '');
    assert.equal(screen.queryByRole('button', { name: /^Reset$/i }), null);
  });

  test('ShortlistView disables Import Scouting View while parsing, reports per-file failures by name, and suppresses success toast on storage failure', async () => {
    const audit = makeShortlistAudit([makeTarget()]);
    const importedBatches: RecruitmentTarget[][] = [];
    let importReturnValue: { ok: boolean; quotaExceeded: boolean; unavailable: boolean } = {
      ok: true,
      quotaExceeded: false,
      unavailable: false,
    };

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      render(
        <CurrencyProvider currencySymbol="£">
          <ShortlistView
            shortlistAudit={audit}
            trackedTargets={[]}
            onImportScoutingTargets={(targets) => {
              importedBatches.push(targets);
              return importReturnValue;
            }}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CurrencyProvider>,
      );

      const fileInput = screen.getByLabelText('Import scouting view files') as HTMLInputElement;
      const importBtn = screen.getByRole('button', {
        name: /Import Scouting View/i,
      }) as HTMLButtonElement;

      // Create a deferred valid file + an empty file + a broken unreadable file
      let resolveValidText!: (val: string) => void;
      const validFile = {
        name: 'valid-scouts.csv',
        text: () =>
          new Promise<string>((resolve) => {
            resolveValidText = resolve;
          }),
      } as unknown as File;
      const emptyFile = {
        name: 'empty-view.csv',
        text: async () => 'Name,Pos,Pac,Sta,Pas,Fin\n',
      } as unknown as File;
      const brokenFile = {
        name: 'corrupt-export.rtf',
        text: async () => {
          throw new Error('Disk read failed');
        },
      } as unknown as File;

      fireEvent.change(fileInput, {
        target: { files: [validFile, emptyFile, brokenFile] },
      });

      // Button must be disabled with busy state while awaiting file.text()
      await waitFor(() => {
        assert.equal(importBtn.disabled, true);
        assert.equal(importBtn.getAttribute('aria-busy'), 'true');
        assert.match(importBtn.textContent ?? '', /Importing…/);
      });

      resolveValidText('Name,Pos,Club,Pac,Sta,Pas,Fin\nNico Paz,AM (C),Como,14,15,16,13');

      await waitFor(() => {
        assert.equal(importBtn.disabled, false);
        assert.equal(importBtn.getAttribute('aria-busy'), 'false');
      });

      assert.equal(importedBatches.length, 1);
      assert.equal(importedBatches[0][0].name, 'Nico Paz');
      const lastMsg = messages.at(-1);
      assert.equal(lastMsg?.tone, 'success');
      assert.match(lastMsg?.text ?? '', /Imported 1 target/);
      assert.match(lastMsg?.text ?? '', /empty-view\.csv/);
      assert.match(lastMsg?.text ?? '', /corrupt-export\.rtf/);

      // Now simulate QuotaExceededError during scouting import -> suppress success toast (R632: handleImportScoutingTargets owns emitStorageQuotaWarning)
      messages.length = 0;
      importReturnValue = { ok: false, quotaExceeded: true, unavailable: false };
      const quotaFile = {
        name: 'quota-scouts.csv',
        text: async () =>
          'Name,Pos,Club,Pac,Sta,Pas,Fin\nArda Guler,AM (C),Real Madrid,14,13,17,15',
      } as unknown as File;
      fireEvent.change(fileInput, { target: { files: [quotaFile] } });

      await waitFor(() => {
        assert.equal(importedBatches.length, 2);
        assert.equal(importBtn.disabled, false);
      });
      assert.equal(
        messages.some((m) => m.tone === 'success'),
        false,
      );
      assert.equal(
        messages.some(
          (m) =>
            m.tone === 'error' && m.text.includes('Imported scouting targets could not be saved'),
        ),
        false,
      );
    } finally {
      unsubscribe();
    }
  });

  test('useFmFileIngest suppresses success toast and reports chat error without duplicating storage warning when scouting target persistence fails', async () => {
    const messages: FeedbackMessage[] = [];
    const chatErrors: Array<string | null> = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      const options: FmFileIngestOptions = {
        cancelDecodeRef: { current: null },
        decodeTarget: 'local',
        dispatchToAnalyst: async () => ({ status: 'completed' }),
        exportDestination: 'recruitment_shortlist',
        fastSync: false,
        importScope: 'club_and_division',
        isDeviceOnline: true,
        getMessageInput: () => '',
        onImportScoutingTargets: () => ({
          ok: false,
          quotaExceeded: true,
          unavailable: false,
        }),
        setAttachedFmFiles: () => {},
        setCacheHitNotice: () => {},
        setChatError: (err) => {
          if (typeof err === 'string' || err === null) chatErrors.push(err);
        },
        setChatFallbackNotice: () => {},
        setClubCoreReadyDuringDecode: () => {},
        setExtractionWarnings: () => {},
        setFmDecodeStage: () => {},
        setLastStepTimingsMs: () => {},
        setOfflineServerRouteFile: () => {},
        setUploadedImages: () => {},
        uploadControlRef: { current: null },
      };

      const ingest = useFmFileIngest(options);
      const validShortlist = new File(
        ['Name,Pos,Club,Pac,Sta,Pas,Fin\nLuka Modric,M (C),AC Milan,11,13,18,12'],
        'shortlist-quota.csv',
        { type: 'text/csv' },
      );
      await ingest([validShortlist]);

      assert.equal(
        messages.some((m) => m.tone === 'success'),
        false,
      );
      assert.equal(
        messages.some(
          (m) =>
            m.tone === 'error' && m.text.includes('Imported scouting targets could not be saved'),
        ),
        false,
      );
      assert.equal(
        chatErrors.some(
          (err) => typeof err === 'string' && err.includes('Browser storage is full'),
        ),
        true,
      );
    } finally {
      unsubscribe();
    }
  });

  test('v3 backup round-trips shortlistFilterPresets and importedScoutingTargets, rolls back on write failure, and clears them on legacy restore', async () => {
    const preset = createShortlistFilterPreset([], {
      name: 'Pressing DM',
      tierFilter: 'ACTIONABLE',
      posFilter: 'DM',
      ranges: {
        age: { min: 19, max: 25 },
        wage: { min: null, max: 20_000 },
        fee: { min: null, max: 6_000_000 },
        expiryMonths: { min: null, max: 24 },
      },
      ipRole: 'Deep-Lying Playmaker',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 80,
      attributeRules: [{ id: 'r1', key: 'attr_tackling', min: 14, max: null }],
    }).preset;
    const scoutingTarget = makeTarget({
      uid: 777,
      name: 'Samuele Ricci',
      shortlistOrigin: 'scouting_view_import',
    });

    const json = buildFmStateBackupJson(makeBaseState('Club A'), {
      trackedScoutTargets: [],
      saveHistory: [],
      companionStores: {
        shortlistFilterPresets: [preset],
        importedScoutingTargets: [scoutingTarget],
      },
    });
    const parsed = parseFmStateBackupJson(json);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;

    assert.equal(parsed.backup.companionStores?.shortlistFilterPresets?.length, 1);
    assert.equal(parsed.backup.companionStores?.importedScoutingTargets?.length, 1);

    const committed = await commitFmStateBackup(parsed.backup);
    assert.equal(committed.ok, true);

    const readBack = readCompanionStoresForBackup(window.localStorage);
    assert.equal(readBack.shortlistFilterPresets?.[0].name, 'Pressing DM');
    assert.equal(readBack.importedScoutingTargets?.[0].name, 'Samuele Ricci');

    // Simulate mid-restore QuotaExceededError on importedScoutingTargets -> both keys roll back
    const incomingBackupJson = buildFmStateBackupJson(makeBaseState('Club B'), {
      trackedScoutTargets: [],
      saveHistory: [],
      companionStores: {
        shortlistFilterPresets: [{ ...preset, id: 'preset-b', name: 'Club B Preset' }],
        importedScoutingTargets: [{ ...scoutingTarget, uid: 888, name: 'Club B Target' }],
      },
    });
    const incomingParsed = parseFmStateBackupJson(incomingBackupJson);
    assert.equal(incomingParsed.ok, true);
    if (!incomingParsed.ok) return;

    const originalSetItem = window.localStorage.setItem.bind(window.localStorage);
    const originalWarn = console.warn;
    console.warn = () => {};
    let failedOnce = false;
    Object.defineProperty(window.localStorage, 'setItem', {
      configurable: true,
      writable: true,
      value: (key: string, value: string) => {
        if (key === FM27_IMPORTED_SCOUTING_TARGETS_KEY && !failedOnce) {
          failedOnce = true;
          throw makeQuotaError();
        }
        originalSetItem(key, value);
      },
    });
    try {
      const failedCommit = await commitFmStateBackup(incomingParsed.backup);
      assert.equal(failedCommit.ok, false);
    } finally {
      Object.defineProperty(window.localStorage, 'setItem', {
        configurable: true,
        writable: true,
        value: originalSetItem,
      });
      console.warn = originalWarn;
    }

    // Pre-restore values must still be intact after rollback
    const afterRollback = readCompanionStoresForBackup(window.localStorage);
    assert.equal(afterRollback.shortlistFilterPresets?.[0].name, 'Pressing DM');
    assert.equal(afterRollback.importedScoutingTargets?.[0].name, 'Samuele Ricci');
    assert.ok(window.localStorage.getItem(FM27_STORAGE_KEY)?.includes('Club A'));

    // Legacy v2 backup without companionStores clears both shortlist keys
    const legacyParsed = parseFmStateBackupJson(
      JSON.stringify({
        ...makeBaseState('Legacy Club'),
        backupFormatVersion: 2,
      }),
    );
    assert.equal(legacyParsed.ok, true);
    if (!legacyParsed.ok) return;
    const legacyCommit = await commitFmStateBackup(legacyParsed.backup);
    assert.equal(legacyCommit.ok, true);
    assert.equal(window.localStorage.getItem(SHORTLIST_FILTER_PRESETS_STORAGE_KEY), null);
    assert.equal(window.localStorage.getItem(FM27_IMPORTED_SCOUTING_TARGETS_KEY), null);
  });

  test('normalizeCompanionStoresBackup strips malformed shortlistFilterPresets and importedScoutingTargets', () => {
    const normalized = normalizeCompanionStoresBackup({
      shortlistFilterPresets: [
        null,
        { id: '', name: 'No ID' },
        { id: 'p-no-name', name: '   ' },
        {
          id: 'p-valid',
          name: 'Valid Preset',
          roleMatchMode: 'assigned',
          roleFitMinPct: 150,
          ranges: { age: { min: 18, max: Number.NaN } },
          attributeRules: [
            null,
            { id: 'bad', key: 'invalid_key', min: 10 },
            { id: 'ok', key: 'attr_pace', min: 14, max: null },
          ],
        },
      ],
      importedScoutingTargets: [null, { uid: 1, name: '   ' }, { uid: 2, name: 'Valid Target' }],
    });

    assert.equal(normalized.shortlistFilterPresets?.length, 1);
    assert.equal(normalized.shortlistFilterPresets?.[0].roleMatchMode, 'assigned');
    assert.equal(normalized.shortlistFilterPresets?.[0].roleFitMinPct, 100);
    assert.equal(normalized.shortlistFilterPresets?.[0].ranges.age?.max, null);
    assert.equal(normalized.shortlistFilterPresets?.[0].attributeRules.length, 1);
    assert.equal(normalized.importedScoutingTargets?.length, 1);
    assert.equal(normalized.importedScoutingTargets?.[0].name, 'Valid Target');

    // Empty memory storage returns empty backup cleanly
    const mem = createMemoryStorage();
    assert.deepEqual(readCompanionStoresForBackup(mem), {});
  });
});
