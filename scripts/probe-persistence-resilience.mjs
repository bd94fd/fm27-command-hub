#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic offline metric probe for `persistence-fault-resilience-rate`.
 *
 * Runs 8 deterministic persistence, recovery, and offline-reload probes against
 * the client storage services using dynamically loaded canonical keys from
 * `COMPANION_STORE_REGISTRY` (`src/services/companionStores.ts`) and
 * `runClearAllData` (`src/hooks/clearAllDataRuntime.ts`).
 *
 * Emits machine-readable JSON on stdout and exits 0 on any valid measurement.
 *
 * Usage:
 *   npm run probe:persistence-resilience
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBuiltinCampaignSeed } from './lib/campaign-seed.mjs';
import {
  COMPANION_STORE_REGISTRY,
  replaceCompanionStores,
} from '../src/services/companionStores.ts';
import {
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_TRACKED_TARGETS_KEY,
  clearPersistedFmState,
  loadPersistedFmState,
  loadTrackedScoutTargets,
  readStoredCampaignRevision,
  savePersistedFmState,
  saveTrackedScoutTargets,
} from '../src/services/fmStorage.ts';
import {
  buildFmStateBackupJson,
  commitFmStateBackup,
  parseFmStateBackupJson,
} from '../src/services/fmBackup.ts';
import { runClearAllData } from '../src/hooks/clearAllDataRuntime.ts';
import {
  hasPersistedContent,
  isIndexedDbSnapshotNewer,
} from '../src/utils/persistedStateRecency.ts';

export const CORE_CAMPAIGN_STORAGE_KEYS = [
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_TRACKED_TARGETS_KEY,
];

/**
 * Returns all canonical campaign localStorage keys dynamically from fmStorage
 * core constants plus COMPANION_STORE_REGISTRY.
 */
export function getCanonicalCampaignStorageKeys() {
  return [
    ...CORE_CAMPAIGN_STORAGE_KEYS,
    ...COMPANION_STORE_REGISTRY.map((entry) => entry.storageKey),
  ];
}

function createFaultableStorage(options = {}) {
  const store = new Map();
  let shouldThrowQuota = options.shouldThrowQuota ?? null;

  const storage = {
    get length() {
      return store.size;
    },
    key(index) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      const serialized = String(value);
      if (typeof shouldThrowQuota === 'function' && shouldThrowQuota(key, serialized)) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(key, serialized);
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };

  return {
    storage,
    store,
    setQuotaPredicate(fn) {
      shouldThrowQuota = fn;
    },
  };
}

function makeSeededState(clubName = 'Arsenal FC') {
  const seed = JSON.parse(buildBuiltinCampaignSeed());
  return {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-15T12:00:00.000Z',
    saveDate: seed.saveDate,
    clubName,
    nextFixture: seed.nextFixture,
    leagueStandingSub: seed.leagueStandingSub,
    wageSpend: seed.wageSpend,
    balance: seed.balance,
    players: seed.players,
    matches: seed.matches,
    staff: seed.staff,
    recruitmentCases: [],
    shortlists: [],
    activeShape: seed.activeShape,
    hydratedFmSave: {
      ...seed.hydratedFmSave,
      clubName,
      decodedPayload: {
        meta: {
          decodedAtIso: '2026-12-15T12:00:00.000Z',
          gameVersion: '27.2.1+2536568',
        },
        club: { name: clubName },
        squad: seed.players,
      },
    },
  };
}

async function withMockBrowserEnvironment(storage, fn) {
  const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevLocalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevSessionDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const prevWarn = console.warn;

  const sessionHarness = createFaultableStorage();
  const mockWindow = {
    localStorage: storage,
    sessionStorage: sessionHarness.storage,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };

  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: sessionHarness.storage,
    configurable: true,
    writable: true,
  });
  console.warn = () => {};

  try {
    return await fn();
  } finally {
    console.warn = prevWarn;
    if (prevWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', prevWindowDescriptor);
    } else {
      delete globalThis.window;
    }
    if (prevLocalDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevLocalDescriptor);
    } else {
      delete globalThis.localStorage;
    }
    if (prevSessionDescriptor) {
      Object.defineProperty(globalThis, 'sessionStorage', prevSessionDescriptor);
    } else {
      delete globalThis.sessionStorage;
    }
  }
}

async function runProbe(id, name, fn) {
  try {
    const result = await fn();
    return {
      id,
      name,
      passed: Boolean(result.passed),
      detail: result.detail,
    };
  } catch (error) {
    return {
      id,
      name,
      passed: false,
      detail: `Unexpected error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export async function runPersistenceResilienceProbe() {
  const canonicalKeys = getCanonicalCampaignStorageKeys();
  const checks = [];

  // Probe 1: Quota compaction fallback
  checks.push(
    await runProbe('quota_compaction_fallback', 'Quota-exceeded compaction fallback', async () => {
      const harness = createFaultableStorage();
      let fullPayloadBlocked = false;
      harness.setQuotaPredicate((key, value) => {
        if (key === FM27_STORAGE_KEY && value.length > 2000 && value.includes('decodedPayload')) {
          fullPayloadBlocked = true;
          return true;
        }
        return false;
      });
      return withMockBrowserEnvironment(harness.storage, async () => {
        const state = makeSeededState('Quota Test FC');
        const saved = await savePersistedFmState(state, { silentCrossTab: true });
        const loaded = loadPersistedFmState();
        const passed =
          fullPayloadBlocked &&
          saved === true &&
          loaded !== null &&
          loaded.clubName === 'Quota Test FC' &&
          loaded.players.length === state.players.length;
        return {
          passed,
          detail: passed
            ? `Compacted save succeeded after quota rejection (${loaded.players.length} players preserved)`
            : `Expected quota compaction recovery (blocked=${fullPayloadBlocked}, saved=${String(saved)}, loaded=${Boolean(loaded)})`,
        };
      });
    }),
  );

  // Probe 2: Corrupt JSON load resilience
  checks.push(
    await runProbe('corrupt_json_load_resilience', 'Corrupt JSON load resilience', async () => {
      const harness = createFaultableStorage();
      harness.storage.setItem(FM27_STORAGE_KEY, '{corrupt-json:::');
      harness.storage.setItem(FM27_STORAGE_META_KEY, 'not-valid-meta');
      return withMockBrowserEnvironment(harness.storage, async () => {
        const loaded = loadPersistedFmState();
        const rev = readStoredCampaignRevision();
        const passed = loaded === null && rev.revision === 0 && rev.syncedAt === null;
        return {
          passed,
          detail: passed
            ? 'Corrupt campaign & metadata JSON degraded safely to null/revision 0'
            : `Unexpected result: loaded=${String(loaded)}, rev=${JSON.stringify(rev)}`,
        };
      });
    }),
  );

  // Probe 3: Stranded compact-shell recovery via IndexedDB recency
  checks.push(
    await runProbe(
      'stranded_compact_shell_recovery',
      'Stranded compact-shell IndexedDB recovery',
      async () => {
        const fullIdbState = {
          ...makeSeededState('Recovery FC'),
          syncRevision: 3,
          localStorageCompacted: false,
        };
        const strandedLocalShell = {
          ...makeSeededState('Recovery FC'),
          syncRevision: 5,
          localStorageCompacted: true,
          hydratedFmSave: null,
        };
        const idbWins = isIndexedDbSnapshotNewer(fullIdbState, strandedLocalShell);
        return {
          passed: idbWins,
          detail: idbWins
            ? 'Full IndexedDB snapshot wins over stranded compact shell even with higher local revision'
            : 'Stranded compact shell incorrectly shadowed full IndexedDB snapshot',
        };
      },
    ),
  );

  // Probe 4: Atomic v3 backup export, parse, and restore round-trip
  checks.push(
    await runProbe(
      'atomic_backup_restore_roundtrip',
      'Atomic v3 backup export and restore round-trip',
      async () => {
        const harness = createFaultableStorage();
        return withMockBrowserEnvironment(harness.storage, async () => {
          const initialState = makeSeededState('Backup Roundtrip FC');
          const target = {
            id: 't-roundtrip',
            uid: 777001,
            name: 'Martin Zubimendi',
            age: 27,
            nationality: 'Spain',
            primaryPosition: 'DM',
            currentClub: 'Real Sociedad',
            shortlistOrigin: 'in_game_shortlist',
          };
          await savePersistedFmState(initialState, { silentCrossTab: true });
          saveTrackedScoutTargets([target], harness.storage, { silentCrossTab: true });

          const json = buildFmStateBackupJson(initialState, { trackedScoutTargets: [target] });
          const parsed = parseFmStateBackupJson(json);
          if (!parsed.ok) {
            return { passed: false, detail: `Backup parse failed: ${parsed.error}` };
          }

          await clearPersistedFmState();
          const committed = await commitFmStateBackup(parsed.backup);
          const restored = loadPersistedFmState();
          const restoredTargets = loadTrackedScoutTargets(harness.storage);

          const passed =
            committed.ok &&
            restored !== null &&
            restored.clubName === 'Backup Roundtrip FC' &&
            restoredTargets.length === 1 &&
            restoredTargets[0].name === 'Martin Zubimendi';
          return {
            passed,
            detail: passed
              ? 'v3 backup round-trip preserved primary campaign and tracked scout targets'
              : `Round-trip mismatch (committed=${committed.ok}, club=${restored?.clubName ?? 'null'}, targets=${restoredTargets.length})`,
          };
        });
      },
    ),
  );

  // Probe 5: Failed backup restore rollback atomicity
  checks.push(
    await runProbe(
      'failed_restore_rollback_atomicity',
      'Failed restore rollback atomicity',
      async () => {
        const harness = createFaultableStorage();
        return withMockBrowserEnvironment(harness.storage, async () => {
          const priorState = makeSeededState('Prior Club FC');
          const incomingState = makeSeededState('Incoming Club FC');
          await savePersistedFmState(priorState, { silentCrossTab: true });
          replaceCompanionStores(
            {
              shortlistAgentQuotes: {
                'prior-target': {
                  askingFee: 10000000,
                  demandedWagePw: 50000,
                  updatedAt: '2026-12-01T00:00:00.000Z',
                },
              },
            },
            harness.storage,
            { silentCrossTab: true },
          );

          const backupJson = buildFmStateBackupJson(incomingState, { trackedScoutTargets: [] });
          const parsed = parseFmStateBackupJson(backupJson);
          if (!parsed.ok) {
            return { passed: false, detail: `Failed to parse incoming backup: ${parsed.error}` };
          }

          const failingCompanionKey = COMPANION_STORE_REGISTRY[0].storageKey;
          const incomingBackup = {
            ...parsed.backup,
            companionStores: {
              ...parsed.backup.companionStores,
              chatHistory: {
                version: 1,
                clubs: {
                  incoming_club_fc: {
                    clubName: 'Incoming Club FC',
                    messages: [],
                    updatedAt: '2026-12-15T12:00:00.000Z',
                  },
                },
              },
            },
          };

          let injectedFailure = false;
          harness.setQuotaPredicate((key) => {
            if (!injectedFailure && key === failingCompanionKey) {
              injectedFailure = true;
              return true;
            }
            return false;
          });

          const commitResult = await commitFmStateBackup(incomingBackup);
          harness.setQuotaPredicate(null);
          const afterState = loadPersistedFmState();

          const passed =
            injectedFailure &&
            !commitResult.ok &&
            afterState !== null &&
            afterState.clubName === 'Prior Club FC';
          return {
            passed,
            detail: passed
              ? 'Mid-restore companion quota error rolled back primary campaign to Prior Club FC'
              : `Rollback check failed (injected=${injectedFailure}, ok=${commitResult.ok}, club=${afterState?.clubName ?? 'null'})`,
          };
        });
      },
    ),
  );

  // Probe 6: Canonical campaign storage reset coverage (dynamic COMPANION_STORE_REGISTRY + runClearAllData)
  checks.push(
    await runProbe(
      'canonical_campaign_storage_reset_coverage',
      'Canonical campaign storage reset coverage via runClearAllData',
      async () => {
        const harness = createFaultableStorage();
        return withMockBrowserEnvironment(harness.storage, async () => {
          for (const key of canonicalKeys) {
            harness.storage.setItem(key, JSON.stringify({ seededForResetProbe: true }));
          }

          let paused = false;
          let cancelled = false;
          let resumed = false;
          let clearedCallback = false;
          let resetNonce = false;
          let toastMessage = '';

          const ok = await runClearAllData(
            {
              pauseAutosave: () => {
                paused = true;
              },
              cancelPendingRestore: () => {
                cancelled = true;
              },
              resumeAutosave: () => {
                resumed = true;
              },
              onCleared: () => {
                clearedCallback = true;
              },
              onResetNonce: () => {
                resetNonce = true;
              },
              showToast: (msg) => {
                toastMessage = msg;
              },
            },
            {
              scheduleResume: (fn) => fn(),
            },
          );

          const unclearedKeys = canonicalKeys.filter((key) => {
            const raw = harness.storage.getItem(key);
            if (raw === null) return false;
            // resetFm27BinaryDictionary intentionally writes a clean default dictionary
            if (key === 'fm27_binary_dictionary_v1' && !raw.includes('seededForResetProbe')) {
              return false;
            }
            return true;
          });
          const passed =
            ok &&
            paused &&
            cancelled &&
            resumed &&
            clearedCallback &&
            resetNonce &&
            Boolean(toastMessage) &&
            unclearedKeys.length === 0;
          return {
            passed,
            detail: passed
              ? `Cleared/reset all ${canonicalKeys.length} canonical keys (${CORE_CAMPAIGN_STORAGE_KEYS.length} core + ${COMPANION_STORE_REGISTRY.length} companion) cleanly`
              : `Uncleared keys after runClearAllData (${unclearedKeys.length}/${canonicalKeys.length}): ${unclearedKeys.join(', ')}`,
          };
        });
      },
    ),
  );

  // Probe 7: Cross-tab stale revision & post-clear conflict guard
  checks.push(
    await runProbe(
      'cross_tab_stale_revision_and_clear_conflict',
      'Cross-tab stale revision and post-clear write conflict guard',
      async () => {
        const harness = createFaultableStorage();
        return withMockBrowserEnvironment(harness.storage, async () => {
          const stateV1 = makeSeededState('Conflict FC v1');
          await savePersistedFmState(stateV1, { silentCrossTab: true });
          const rev1 = readStoredCampaignRevision(harness.storage).revision;

          const stateV2 = makeSeededState('Conflict FC v2');
          await savePersistedFmState(stateV2, {
            expectedRevision: rev1,
            silentCrossTab: true,
          });
          const rev2 = readStoredCampaignRevision(harness.storage).revision;

          const conflicts = [];
          const staleSave = await savePersistedFmState(makeSeededState('Stale Tab FC'), {
            expectedRevision: rev1,
            silentCrossTab: true,
            onConflict: (c) => conflicts.push(c.reason),
          });

          await clearPersistedFmState();
          const postClearSave = await savePersistedFmState(makeSeededState('Resurrected FC'), {
            expectedRevision: rev2,
            silentCrossTab: true,
            onConflict: (c) => conflicts.push(c.reason),
          });

          const afterClear = loadPersistedFmState();
          const passed =
            staleSave === false &&
            postClearSave === false &&
            conflicts.includes('newer_revision') &&
            conflicts.includes('storage_cleared') &&
            afterClear === null;
          return {
            passed,
            detail: passed
              ? 'Blocked both newer_revision and storage_cleared stale writes without resurrecting data'
              : `Conflict guard failed (rev1=${rev1}, rev2=${rev2}, conflicts=${conflicts.join(',')}, afterClear=${Boolean(afterClear)})`,
          };
        });
      },
    ),
  );

  // Probe 8: Offline reload state continuity
  checks.push(
    await runProbe(
      'offline_reload_state_continuity',
      'Offline reload state continuity',
      async () => {
        const harness = createFaultableStorage();
        return withMockBrowserEnvironment(harness.storage, async () => {
          const seeded = makeSeededState('Offline Reload FC');
          const saved = await savePersistedFmState(seeded, { silentCrossTab: true });
          const reloaded = loadPersistedFmState();
          const passed =
            saved === true &&
            hasPersistedContent(reloaded) &&
            reloaded.clubName === 'Offline Reload FC' &&
            reloaded.players.length === seeded.players.length &&
            reloaded.matches.length === seeded.matches.length &&
            reloaded.staff.length === seeded.staff.length;
          return {
            passed,
            detail: passed
              ? `Reloaded ${reloaded.players.length} players, ${reloaded.matches.length} matches, and ${reloaded.staff.length} staff offline`
              : `Offline reload continuity failed (saved=${String(saved)}, reloaded=${Boolean(reloaded)})`,
          };
        });
      },
    ),
  );

  const total = checks.length;
  const passed = checks.filter((c) => c.passed).length;
  const passRatePct = total > 0 ? Number(((passed / total) * 100).toFixed(1)) : 0;

  return {
    metric: 'persistence-fault-resilience-rate',
    passRatePct,
    passed,
    total,
    canonicalStorageKeysCount: canonicalKeys.length,
    companionStoreCount: COMPANION_STORE_REGISTRY.length,
    checks,
  };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const report = await runPersistenceResilienceProbe();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(0);
}
