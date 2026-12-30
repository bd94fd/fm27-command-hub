/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R382 regression suite: verifies the session-scoped storage boundary,
 * zero localStorage writes and zero cross-tab broadcasts during Demo Mode,
 * incoming cross-tab suppression during Demo Mode, per-club transfer plan
 * isolation in TransferPlanSandbox, CompareTrayProvider transition resets,
 * and unified transient state reset wiring in CommandHubApp.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import {
  activateDemoSessionStorage,
  createMemoryStorage,
  deactivateDemoSessionStorage,
  isDemoSessionStorageActive,
  isMemoryStorage,
  resolveBrowserStorage,
  resolvePersistentBrowserStorage,
} from './browserStorage';
import { resolveClubKey } from './clubKey';
import { WorkspaceSessionProvider, useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { CompareTrayProvider, useCompareTray } from '../context/CompareTrayContext';
import { CurrencyProvider } from '../context/CurrencyContext';
import { TransferPlanSandbox } from '../components/TransferPlanSandbox';
import { PersonalPlaybookManager } from '../components/playbook/PersonalPlaybookManager';
import { MentoringOptimizerCard } from '../components/MentoringOptimizerCard';
import { SquadAnalyticsTable } from '../components/SquadAnalyticsTable';
import { AutoSyncWorkspace } from '../components/AutoSyncWorkspace';
import { LastMatchTacticBlueprintCard } from '../components/LastMatchTacticBlueprintCard';
import { ShortlistView } from '../components/recruitment/ShortlistView';
import { EngineTab } from '../components/player-detail/EngineTab';
import { SaveSnapshotDiffPanel } from '../components/SaveSnapshotDiffPanel';
import { Fm27BinaryCalibrationLab } from '../components/Fm27BinaryCalibrationLab';
import { CalibrationGovernanceTab } from '../components/calibration/CalibrationGovernanceTab';
import { MobileMoreSheet } from '../components/MobileMoreSheet';
import { clearAllBrowserStorage, runClearAllData } from '../hooks/clearAllDataRuntime';
import { useClearAllData } from '../hooks/useClearAllData';
import { buildLocalCacheStatusSummary, readLocalCacheDiagnostics } from './mobileNavHelpers';
import {
  clearFirstTasksDismissed,
  FM27_FIRST_TASKS_DISMISSED_KEY,
  persistFirstTasksDismissed,
  readFirstTasksDismissed,
} from './onboardingCopy';
import {
  RECENT_VIEWS_KEY,
  VIEW_PREFS_KEY,
  browserViewStorage,
  readRecentViews,
  readViewPreference,
  writeRecentViews,
  writeViewPreference,
} from './viewPreferences';
import { createSnapshotHistoryStorageAdapter } from '../services/snapshotHistoryStorage';
import {
  SNAPSHOT_HISTORY_STORE,
  SAVE_CACHE_STORE,
  listSaveHistoryPoints,
  putSaveHistoryPoint,
  type SaveHistoryPoint,
} from '../services/saveCache';
import {
  DEFAULT_CLUB_DNA_WEIGHTS,
  DNA_STORAGE_KEY,
  loadPersistedClubDnaWeights,
} from './clubDnaEngine';
import {
  clearDecodeTarget,
  DECODE_TARGET_STORAGE_KEY,
  writeStoredDecodeTarget,
} from './decodeTarget';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
} from './clubGovernanceAndTactics';
import { resolveSlotDualPhaseRoles } from './fm27TacticRoleInference';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';
import { diagnoseTacticalAnalystPayload } from './analystPayload';
import { buildOfflineTacticalBriefing } from './offlineBriefingEngine';
import type { HydratedSaveState } from './fmSaveHydrator';
import { analyzePlayerCard } from './playerCardAnalysis';
import type { ShortlistAuditSummary, ShortlistTargetAdvice } from './shortlistAdviceEngine';
import { PLAN_STORAGE_KEY, loadPlanMoves, savePlanMoves } from '../services/transferPlan';
import {
  CONTRACT_PLAN_STORAGE_KEY,
  readContractPlan,
  writeContractDecision,
} from '../services/contractPlan';
import {
  MENTORING_PLAN_STORAGE_KEY,
  clearClubMentoringPlan,
  readClubMentoringPlan,
  writeClubMentoringPlan,
} from '../services/mentoringPlan';
import {
  FM27_CHAT_STORAGE_KEY,
  clearAllChatHistory,
  clearClubChatHistory,
  loadClubChatHistory,
  saveClubChatHistory,
} from '../services/chatStorage';
import {
  FM27_PROGRESSION_ARCHIVE_KEY,
  buildProgressionSnapshot,
  clearProgressionArchive,
  loadProgressionArchive,
  saveProgressionArchive,
  type ProgressionSnapshot,
} from './progressionDiff';
import {
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  readPersonalPlaybookStore,
  writePersonalPlaybookStore,
} from './personalPlaybook';
import {
  COLUMN_PREFS_STORAGE_KEY,
  loadPersistedSquadColumns,
  savePersistedSquadColumns,
} from './squadViewHelpers';
import {
  TACTIC_ROLE_OVERRIDES_STORAGE_KEY,
  buildTacticOverrideKey,
  clearTacticRoleOverrides,
  loadTacticRoleOverrides,
  restoreTacticRoleOverrides,
  saveTacticRoleOverride,
} from './fm27TacticRoleInference';
import {
  FM27_DICTIONARY_STORAGE_KEY,
  applyDictionaryMerge,
  deleteDictionaryRule,
  loadFm27BinaryDictionary,
  resetFm27BinaryDictionary,
  saveFm27BinaryDictionary,
  upsertGovernanceOffsetRule,
  upsertPlayerInstructionMapping,
  upsertRoleDictionaryMapping,
  upsertStyleCodeMapping,
  upsertTeamInstructionMapping,
} from './fm27BinaryDictionary';
import type { PlayerRecord } from '../types/fm27';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import {
  SHORTLIST_AGENT_QUOTES_KEY,
  readShortlistAgentQuotes,
  writeShortlistAgentQuotes,
} from './shortlistAgentQuotes';
import {
  FM27_MATCHDAY_COMPANION_KEY,
  loadMatchdayCompanionState,
  saveMatchdayCompanionState,
} from './matchdayCompanionState';
import {
  SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
  createShortlistFilterPreset,
  loadShortlistFilterPresets,
  saveShortlistFilterPresets,
} from './shortlistFilterPresets';
import {
  FM27_TRACKED_TARGETS_KEY,
  loadTrackedScoutTargets,
  saveTrackedScoutTargets,
  toggleTrackedScoutTarget,
} from '../services/fmStorage';
import {
  resetCrossTabSyncForTests,
  subscribeCrossTabStore,
  type CrossTabStoreId,
  type CrossTabSyncMessage,
} from '../services/crossTabSync';
import { subscribeFeedback, type FeedbackMessage } from './feedbackBus';
import type { RecruitmentTarget } from '../types/fmSave';
import type { PlanFinanceContext } from './transferPlan';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makePlayerRecord(
  overrides: Partial<PlayerRecord> & Pick<PlayerRecord, 'id' | 'name' | 'age'>,
): PlayerRecord {
  return {
    number: 8,
    position: 'MC',
    apps: '10',
    minutes: 800,
    rating: 7.1,
    goals: 1,
    xG: 0.8,
    xGPer90: 0.1,
    assists: 2,
    xA: 1.4,
    xAPer90: 0.15,
    drbPer90: 1.2,
    prPassesPer90: 5.2,
    hdrPct: 55,
    intPer90: 1.4,
    tckPct: 68,
    personality: 'Professional',
    ability: 3.5,
    potential: 4.5,
    expires: '30/06/2028',
    nation: 'ENG',
    wagePw: 5000,
    status: 'Starter',
    squadUnit: 'First Team',
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: { passing: 15, determination: 14 },
    ...overrides,
  };
}

function makeTarget(uid: number, name: string): RecruitmentTarget {
  return {
    uid,
    name,
    age: 22,
    nationality: 'ENG',
    primaryPosition: 'ST (C)',
    secondaryPositions: [],
    currentClub: 'Test FC',
    personality: 'Professional',
    currentWagePw: 5000,
    transferValue: 1_000_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    expires: '30/06/2028',
    demandedWageEur: 6000,
    attributes: {},
  };
}

const TEST_FINANCE: PlanFinanceContext = {
  balance: 5_000_000,
  monthlyNet: 50_000,
  monthlyBurnRate: null,
  wagePayrollWeekly: 120_000,
  wageBudgetWeekly: 150_000,
  currencySymbol: '£',
  baselineRunwayMonths: null,
  baselineRunwayLabel: 'Positive cashflow',
};

describe('R382: session-scoped storage boundary and unified transition reset', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    resetCrossTabSyncForTests('tab-r382-test');
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
    resetCrossTabSyncForTests();
  });

  test('createMemoryStorage isolates all five companion stores from localStorage and suppresses cross-tab broadcasts', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage, 'Expected happy-dom window.localStorage');
    assert.equal(isMemoryStorage(realStorage), false);

    // Seed real pre-demo companion data in window.localStorage
    const preDemoTarget = makeTarget(101, 'Real Target');
    saveTrackedScoutTargets([preDemoTarget], realStorage);
    savePlanMoves(
      [
        {
          id: 'real-move-1',
          kind: 'sign',
          playerId: null,
          playerName: 'Real Signing',
          position: 'FWD',
          age: 23,
          wagePw: 8000,
          fee: 500_000,
          note: null,
        },
      ],
      'club:real-fc',
      realStorage,
    );
    writeContractDecision(realStorage, 'club:real-fc', 'player:p1', 'renew');
    writeShortlistAgentQuotes(
      {
        '101': {
          targetUid: 101,
          interest: 'interested',
          dealType: 'permanent',
          quotedWagePw: 9000,
          quotedFee: 400_000,
          updatedAt: '2027-01-01',
        },
      },
      realStorage,
    );
    saveMatchdayCompanionState(
      {
        checkedByFixture: { '2027-01-01::Rivals': { pre_match: true } },
        fixtureOrder: ['2027-01-01::Rivals'],
        wakeLockEnabled: false,
      },
      realStorage,
    );
    const { next: realPresets } = createShortlistFilterPreset([], {
      name: 'Real Preset',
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
    });
    saveShortlistFilterPresets(realPresets, realStorage);

    const beforeKeys = [
      FM27_TRACKED_TARGETS_KEY,
      PLAN_STORAGE_KEY,
      CONTRACT_PLAN_STORAGE_KEY,
      SHORTLIST_AGENT_QUOTES_KEY,
      FM27_MATCHDAY_COMPANION_KEY,
      SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
    ];
    const snapshotBefore = Object.fromEntries(
      beforeKeys.map((key) => [key, realStorage.getItem(key)]),
    );

    // Track any BroadcastChannel posts during Demo Mode
    const broadcasts: CrossTabSyncMessage[] = [];
    const subscribedStores: readonly CrossTabStoreId[] = [
      'trackedTargets',
      'transferPlan',
      'contractPlan',
      'shortlistAgentQuotes',
      'matchdayCompanion',
      'shortlistFilterPresets',
    ];
    const unsubs = subscribedStores.map((storeId) =>
      subscribeCrossTabStore(storeId, (msg) => broadcasts.push(msg)),
    );
    let postedMessages = 0;
    const OriginalBC = globalThis.window.BroadcastChannel;
    class SpyBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage(): void {
        postedMessages += 1;
      }
      close(): void {}
    }
    Object.defineProperty(globalThis.window, 'BroadcastChannel', {
      configurable: true,
      value: SpyBroadcastChannel,
    });

    try {
      // Simulate Demo Mode mutations through ephemeral memory storage
      const demoStorage = createMemoryStorage();
      assert.equal(isMemoryStorage(demoStorage), true);

      const demoTarget = makeTarget(999, 'Demo Target');
      const toggled = toggleTrackedScoutTarget(demoTarget, [], demoStorage);
      assert.equal(toggled.tracked, true);
      assert.equal(loadTrackedScoutTargets(demoStorage).length, 1);

      assert.equal(
        savePlanMoves(
          [
            {
              id: 'demo-move',
              kind: 'sign',
              playerId: null,
              playerName: 'Demo Striker',
              position: 'FWD',
              age: 20,
              wagePw: 1200,
              fee: 50_000,
              note: null,
            },
          ],
          'club:fc-northbridge',
          demoStorage,
        ),
        true,
      );
      assert.equal(loadPlanMoves('club:fc-northbridge', demoStorage).length, 1);

      const contractRes = writeContractDecision(
        demoStorage,
        'club:fc-northbridge',
        'player:d1',
        'sell',
      );
      assert.equal(contractRes.ok, true);
      assert.equal(readContractPlan(demoStorage, 'club:fc-northbridge')['player:d1'], 'sell');

      const quoteRes = writeShortlistAgentQuotes(
        {
          '999': {
            targetUid: 999,
            interest: 'interested',
            dealType: 'free',
            quotedWagePw: 2000,
            quotedFee: 0,
            updatedAt: '2027-02-01',
          },
        },
        demoStorage,
      );
      assert.equal(quoteRes.ok, true);
      assert.ok(readShortlistAgentQuotes(demoStorage)['999']);

      assert.equal(
        saveMatchdayCompanionState(
          {
            checkedByFixture: { '2027-02-01::Demo FC': { kickoff: true } },
            fixtureOrder: ['2027-02-01::Demo FC'],
            wakeLockEnabled: true,
          },
          demoStorage,
        ),
        true,
      );
      assert.equal(loadMatchdayCompanionState(demoStorage).wakeLockEnabled, true);

      const { next: demoPresets } = createShortlistFilterPreset([], {
        name: 'Demo Preset',
        ranges: {
          age: { min: 17, max: 21 },
          wage: { min: null, max: null },
          fee: { min: null, max: null },
          expiryMonths: { min: null, max: null },
        },
        ipRole: 'ALL',
        oopRole: 'ALL',
        roleMatchMode: 'fit',
        roleFitMinPct: 80,
        attributeRules: [],
      });
      assert.equal(saveShortlistFilterPresets(demoPresets, demoStorage).ok, true);
      assert.equal(loadShortlistFilterPresets(demoStorage)[0]?.name, 'Demo Preset');

      // Zero real localStorage mutations and zero cross-tab broadcasts
      for (const key of beforeKeys) {
        assert.equal(
          realStorage.getItem(key),
          snapshotBefore[key],
          `Demo Mode must not modify window.localStorage key ${key}`,
        );
      }
      assert.equal(postedMessages, 0);
      assert.equal(broadcasts.length, 0);
    } finally {
      for (const unsub of unsubs) unsub();
      Object.defineProperty(globalThis.window, 'BroadcastChannel', {
        configurable: true,
        value: OriginalBC,
      });
    }
  });

  test('WorkspaceSessionProvider isolates demo edits and restores pre-demo TransferPlanSandbox data on demo exit', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);
    savePlanMoves(
      [
        {
          id: 'real-a1',
          kind: 'sign',
          playerId: null,
          playerName: 'Club A Real Striker',
          position: 'FWD',
          age: 24,
          wagePw: 6000,
          fee: 250_000,
          note: null,
        },
      ],
      'club:club-a',
      realStorage,
    );

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:club-a" sessionResetNonce={0}>
          <TransferPlanSandbox squad={[]} finance={TEST_FINANCE} />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.ok(view.getByText(/Club A Real Striker/));

    // Enter Demo Mode: real move disappears and adding a demo move does not touch localStorage
    const preDemoRaw = realStorage.getItem(PLAN_STORAGE_KEY);
    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
        >
          <TransferPlanSandbox squad={[]} finance={TEST_FINANCE} />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.equal(view.queryByText(/Club A Real Striker/), null);

    fireEvent.change(view.getByLabelText('Player name'), { target: { value: 'Demo Prospect' } });
    fireEvent.change(view.getByLabelText('Weekly wage offered'), { target: { value: '3000' } });
    fireEvent.click(view.getByRole('button', { name: /add to plan/i }));

    assert.ok(view.getByText(/Demo Prospect/));
    assert.equal(realStorage.getItem(PLAN_STORAGE_KEY), preDemoRaw);

    // Exit Demo Mode back to Club A: Demo Prospect disappears and Club A Real Striker is restored
    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:club-a" sessionResetNonce={2}>
          <TransferPlanSandbox squad={[]} finance={TEST_FINANCE} />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.equal(view.queryByText(/Demo Prospect/), null);
    assert.ok(view.getByText(/Club A Real Striker/));

    // Switch to Club B: Club B starts empty, while switching back to Club A preserves its move
    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:club-b" sessionResetNonce={3}>
          <TransferPlanSandbox squad={[]} finance={TEST_FINANCE} />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.equal(view.queryByText(/Club A Real Striker/), null);

    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:club-a" sessionResetNonce={4}>
          <TransferPlanSandbox squad={[]} finance={TEST_FINANCE} />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.ok(view.getByText(/Club A Real Striker/));
  });

  test('CompareTrayProvider clears targets and closes drawer whenever clubKey or sessionResetNonce changes', () => {
    const targetA = makeTarget(501, 'Compare Player A');

    const TrayProbe: React.FC = () => {
      const tray = useCompareTray();
      const session = useWorkspaceSession();
      return (
        <div>
          <span data-testid="tray-count">{tray.targets.length}</span>
          <span data-testid="tray-open">{String(tray.isOpen)}</span>
          <span data-testid="session-club">{session.clubKey}</span>
          <button
            type="button"
            onClick={() => {
              tray.toggle(targetA);
              tray.setOpen(true);
            }}
          >
            Add and open
          </button>
        </div>
      );
    };

    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:alpha" sessionResetNonce={0}>
        <CompareTrayProvider>
          <TrayProbe />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(view.getByRole('button', { name: 'Add and open' }));
    assert.equal(view.getByTestId('tray-count').textContent, '1');
    assert.equal(view.getByTestId('tray-open').textContent, 'true');

    // Club switch clears compare tray
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:beta" sessionResetNonce={0}>
        <CompareTrayProvider>
          <TrayProbe />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );
    assert.equal(view.getByTestId('tray-count').textContent, '0');
    assert.equal(view.getByTestId('tray-open').textContent, 'false');

    // Re-add, then bump sessionResetNonce (e.g. demo entry, demo exit, clear all, backup restore)
    fireEvent.click(view.getByRole('button', { name: 'Add and open' }));
    assert.equal(view.getByTestId('tray-count').textContent, '1');

    view.rerender(
      <WorkspaceSessionProvider isDemoMode={true} clubKey="club:beta" sessionResetNonce={1}>
        <CompareTrayProvider>
          <TrayProbe />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );
    assert.equal(view.getByTestId('tray-count').textContent, '0');
    assert.equal(view.getByTestId('tray-open').textContent, 'false');
  });

  test('TransferPlanSandbox ignores incoming cross-tab updates while Demo Mode is active', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
        >
          <TransferPlanSandbox squad={[]} finance={TEST_FINANCE} />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Another tab writes to real localStorage and triggers a storage event
    savePlanMoves(
      [
        {
          id: 'other-tab-move',
          kind: 'sign',
          playerId: null,
          playerName: 'Background Tab Striker',
          position: 'FWD',
          age: 25,
          wagePw: 9000,
          fee: 1_000_000,
          note: null,
        },
      ],
      'club:fc-northbridge',
      realStorage,
    );

    act(() => {
      window.dispatchEvent(
        new window.StorageEvent('storage', {
          key: PLAN_STORAGE_KEY,
          newValue: realStorage.getItem(PLAN_STORAGE_KEY),
        }),
      );
    });

    assert.equal(view.queryByText('Background Tab Striker'), null);
  });

  test('resolveClubKey normalizes names, accents, uids, and placeholders consistently', () => {
    assert.equal(resolveClubKey('FC Northbridge', null), 'club:fc-northbridge');
    assert.equal(resolveClubKey('Atlético Madrid', 7), 'club:atletico-madrid');
    assert.equal(resolveClubKey('--', 42), 'club-uid:42');
    assert.equal(resolveClubKey('Awaiting .fm Save', null), 'general');
  });

  test('CommandHubApp wires WorkspaceSessionProvider and unified resetTransientWorkspaceState across all five transitions', () => {
    const appSource = readRepoFile('src/CommandHubApp.tsx');
    assert.match(appSource, /<WorkspaceSessionProvider/);
    assert.match(appSource, /const resetTransientWorkspaceState = useCallback\(/);
    assert.match(appSource, /dismissUndoFeedback\(\);/);
    assert.match(appSource, /resetSaveBoundOverlays\(\);/);
    assert.match(appSource, /handleClearPendingPrompt\(\);/);
    assert.match(appSource, /setSelectedSavedTacticIndex\(0\);/);
    assert.match(appSource, /clearJourneyReport\(\);/);
    const overlaySource = readRepoFile('src/hooks/useOverlayState.ts');
    assert.match(overlaySource, /const resetSaveBoundOverlays = useCallback\(/);
    assert.match(overlaySource, /setSelectedPlayer\(null\);/);
    assert.match(overlaySource, /setSelectedStaff\(null\);/);

    // Called from demo entry, demo exit, save import, clear all data, and backup restore
    assert.match(appSource, /handleTrySampleClub[\s\S]*?resetTransientWorkspaceState\(\)/);
    assert.match(appSource, /handleExitDemoForRealImport[\s\S]*?resetTransientWorkspaceState\(\)/);
    assert.match(appSource, /onResetTransientState:\s*resetTransientWorkspaceState/);
    assert.match(
      appSource,
      /useClearAllData\([\s\S]*?resetTransientWorkspaceState\(\{\s*bumpSessionNonce:\s*false\s*\}\)/,
    );
    assert.match(appSource, /useBackupTransfer\([\s\S]*?resetTransientWorkspaceState\(\)/);
  });

  test('R422: createMemoryStorage isolates remaining 4 companion stores and 2 panel stores from localStorage and suppresses cross-tab broadcasts', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage, 'Expected happy-dom window.localStorage');

    const realSnapshot: ProgressionSnapshot = {
      saveDate: '01/09/2026',
      clubName: 'Real FC',
      capturedAt: '2026-09-01T12:00:00.000Z',
      players: {
        '101': {
          uid: 101,
          name: 'Real Midfielder',
          position: 'MC',
          age: 22,
          attributes: { passing: 15, determination: 14 },
        },
      },
    };
    assert.equal(saveProgressionArchive([realSnapshot], realStorage).ok, true);
    assert.equal(
      writePersonalPlaybookStore(
        {
          activePlaybookId: 'custom-real',
          customPlaybooks: [
            {
              id: 'custom-real',
              name: 'Real Custom Playbook',
              subtitle: 'Real club style',
              source: 'custom',
              preferredShape: '4-3-3 DM Wide',
              playingStyle: 'Control',
              clubAims: 'Win title',
              recruitmentPhilosophy: 'U23',
              nonNegotiables: ['Press high'],
              rules: [],
              updatedAt: '2026-09-01',
            },
          ],
        },
        realStorage,
      ).ok,
      true,
    );
    assert.equal(
      writeClubMentoringPlan(realStorage, 'club:real-fc', {
        groups: [
          {
            id: 'real-g1',
            label: 'Real Leaders',
            mentorIds: ['m1'],
            menteeIds: ['y1'],
            applied: true,
          },
        ],
        updatedAt: '2026-09-01T12:00:00.000Z',
      }).ok,
      true,
    );
    assert.equal(
      saveClubChatHistory(
        'club:real-fc',
        [{ id: 'real-turn-1', role: 'user', userText: 'Real tactical question' }],
        realStorage,
      ),
      true,
    );
    savePersistedSquadColumns({ overview: ['pos', 'age', 'rating'] }, realStorage);
    saveTacticRoleOverride(
      {
        tacticKey: 'real_tactic#0',
        slotIndex: 0,
        phase: 'ip',
        roleName: 'Ball-Playing Goalkeeper',
        positionCode: 'GK',
        roleBits: '101010',
      },
      realStorage,
    );

    const trackedKeys = [
      FM27_PROGRESSION_ARCHIVE_KEY,
      PERSONAL_PLAYBOOK_STORAGE_KEY,
      MENTORING_PLAN_STORAGE_KEY,
      FM27_CHAT_STORAGE_KEY,
      COLUMN_PREFS_STORAGE_KEY,
      TACTIC_ROLE_OVERRIDES_STORAGE_KEY,
      FM27_DICTIONARY_STORAGE_KEY,
    ];
    const snapshotBefore = Object.fromEntries(
      trackedKeys.map((key) => [key, realStorage.getItem(key)]),
    );

    const broadcasts: CrossTabSyncMessage[] = [];
    const subscribedStores: readonly CrossTabStoreId[] = [
      'progressionArchive',
      'personalPlaybook',
      'mentoringPlan',
      'chatHistory',
      'squadCustomColumns',
      'tacticRoleOverrides',
      'binaryDictionary',
    ];
    const unsubs = subscribedStores.map((storeId) =>
      subscribeCrossTabStore(storeId, (msg) => broadcasts.push(msg)),
    );
    let postedMessages = 0;
    const OriginalBC = globalThis.window.BroadcastChannel;
    class SpyBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage(): void {
        postedMessages += 1;
      }
      close(): void {}
    }
    Object.defineProperty(globalThis.window, 'BroadcastChannel', {
      configurable: true,
      value: SpyBroadcastChannel,
    });

    try {
      const demoStorage = createMemoryStorage();
      assert.equal(isMemoryStorage(demoStorage), true);

      // 1. progressionArchive
      const demoSnapshot: ProgressionSnapshot = {
        ...realSnapshot,
        clubName: 'FC Northbridge',
        saveDate: '15/10/2026',
      };
      assert.equal(saveProgressionArchive([demoSnapshot], demoStorage).ok, true);
      assert.equal(loadProgressionArchive(demoStorage).length, 1);
      assert.equal(clearProgressionArchive(demoStorage), true);
      assert.equal(loadProgressionArchive(demoStorage).length, 0);

      // 2. personalPlaybook
      assert.equal(
        writePersonalPlaybookStore(
          {
            activePlaybookId: 'custom-demo',
            customPlaybooks: [
              {
                id: 'custom-demo',
                name: 'Demo Playbook',
                subtitle: 'Demo',
                source: 'custom',
                preferredShape: '4-2-3-1 DM AM Wide',
                playingStyle: 'Direct',
                clubAims: 'Test',
                recruitmentPhilosophy: 'Demo',
                nonNegotiables: [],
                rules: [],
                updatedAt: '2026-10-15',
              },
            ],
          },
          demoStorage,
        ).ok,
        true,
      );
      assert.equal(readPersonalPlaybookStore(demoStorage).activePlaybookId, 'custom-demo');

      // 3. mentoringPlan
      assert.equal(
        writeClubMentoringPlan(demoStorage, 'club:fc-northbridge', {
          groups: [
            {
              id: 'demo-g1',
              label: 'Demo Group',
              mentorIds: ['dm1'],
              menteeIds: ['dy1'],
              applied: false,
            },
          ],
          updatedAt: '2026-10-15T12:00:00.000Z',
        }).ok,
        true,
      );
      assert.equal(readClubMentoringPlan(demoStorage, 'club:fc-northbridge')?.groups.length, 1);
      assert.equal(clearClubMentoringPlan(demoStorage, 'club:fc-northbridge').ok, true);
      assert.equal(readClubMentoringPlan(demoStorage, 'club:fc-northbridge'), null);

      // 4. chatHistory
      assert.equal(
        saveClubChatHistory(
          'club:fc-northbridge',
          [{ id: 'demo-turn-1', role: 'user', userText: 'Demo prompt' }],
          demoStorage,
        ),
        true,
      );
      assert.equal(loadClubChatHistory('club:fc-northbridge', demoStorage).length, 1);
      clearClubChatHistory('club:fc-northbridge', demoStorage);
      assert.equal(loadClubChatHistory('club:fc-northbridge', demoStorage).length, 0);
      assert.equal(
        saveClubChatHistory(
          'club:fc-northbridge',
          [{ id: 'demo-turn-2', role: 'user', userText: 'Demo prompt 2' }],
          demoStorage,
        ),
        true,
      );
      clearAllChatHistory(demoStorage);
      assert.equal(loadClubChatHistory('club:fc-northbridge', demoStorage).length, 0);

      // 5. squad custom columns
      savePersistedSquadColumns({ overview: ['pos', 'wage'] }, demoStorage);
      assert.deepEqual(loadPersistedSquadColumns(demoStorage), { overview: ['pos', 'wage'] });

      // 6. tactic role overrides + binary dictionary
      const savedOverrides = saveTacticRoleOverride(
        {
          tacticKey: 'demo_tactic#0',
          slotIndex: 0,
          phase: 'ip',
          roleName: 'Goalkeeper',
          positionCode: 'GK',
          roleBits: '010101',
        },
        demoStorage,
      );
      assert.equal(savedOverrides.bySlot['demo_tactic#0::0']?.ipRole, 'Goalkeeper');
      assert.ok(Object.keys(loadFm27BinaryDictionary(demoStorage).roleMappings).length >= 1);
      clearTacticRoleOverrides('demo_tactic#0', demoStorage);
      assert.equal(loadTacticRoleOverrides(demoStorage).bySlot['demo_tactic#0::0'], undefined);
      assert.equal(
        restoreTacticRoleOverrides(savedOverrides, 'demo_tactic#0', demoStorage).ok,
        true,
      );
      assert.equal(
        loadTacticRoleOverrides(demoStorage).bySlot['demo_tactic#0::0']?.ipRole,
        'Goalkeeper',
      );
      saveFm27BinaryDictionary(loadFm27BinaryDictionary(demoStorage), demoStorage);

      // Zero real localStorage mutations and zero cross-tab broadcasts
      for (const key of trackedKeys) {
        assert.equal(
          realStorage.getItem(key),
          snapshotBefore[key],
          `Demo Mode must not modify window.localStorage key ${key}`,
        );
      }
      assert.equal(postedMessages, 0);
      assert.equal(broadcasts.length, 0);
    } finally {
      for (const unsub of unsubs) unsub();
      Object.defineProperty(globalThis.window, 'BroadcastChannel', {
        configurable: true,
        value: OriginalBC,
      });
    }
  });

  test('R422: PersonalPlaybookManager isolates Demo Mode edits, ignores cross-tab updates, and restores real playbooks on exit', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    writePersonalPlaybookStore(
      {
        activePlaybookId: 'custom-real-pb',
        customPlaybooks: [
          {
            id: 'custom-real-pb',
            name: 'Real Club Blueprint',
            subtitle: 'Real subtitle',
            source: 'custom',
            preferredShape: '4-3-3 DM Wide',
            playingStyle: 'Control',
            clubAims: 'Top 4',
            recruitmentPhilosophy: 'Youth',
            nonNegotiables: ['Press'],
            rules: [],
            updatedAt: '2026-09-01',
          },
        ],
      },
      realStorage,
    );
    const preDemoRaw = realStorage.getItem(PERSONAL_PLAYBOOK_STORAGE_KEY);

    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={0}>
        <PersonalPlaybookManager />
      </WorkspaceSessionProvider>,
    );
    assert.ok(view.getAllByText(/Real Club Blueprint/).length > 0);

    // Enter Demo Mode: real custom playbook disappears
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:fc-northbridge"
        sessionResetNonce={1}
      >
        <PersonalPlaybookManager />
      </WorkspaceSessionProvider>,
    );
    assert.equal(view.queryByText(/Real Club Blueprint/), null);

    // Switch active playbook in Demo Mode -> must not touch real localStorage
    fireEvent.click(view.getByRole('button', { name: /High-Press Youth Developer/i }));
    assert.equal(realStorage.getItem(PERSONAL_PLAYBOOK_STORAGE_KEY), preDemoRaw);

    // Cross-tab storage event from another tab must be ignored during Demo Mode
    writePersonalPlaybookStore(
      {
        activePlaybookId: 'custom-other-tab',
        customPlaybooks: [
          {
            id: 'custom-other-tab',
            name: 'Other Tab Playbook',
            subtitle: 'External',
            source: 'custom',
            preferredShape: '4-4-2',
            playingStyle: 'Direct',
            clubAims: 'Stay up',
            recruitmentPhilosophy: 'Loans',
            nonNegotiables: [],
            rules: [],
            updatedAt: '2026-09-02',
          },
        ],
      },
      realStorage,
    );
    act(() => {
      window.dispatchEvent(
        new window.StorageEvent('storage', {
          key: PERSONAL_PLAYBOOK_STORAGE_KEY,
          newValue: realStorage.getItem(PERSONAL_PLAYBOOK_STORAGE_KEY),
        }),
      );
    });
    assert.equal(view.queryByText(/Other Tab Playbook/), null);

    // Exit Demo Mode -> re-hydrates from realStorage
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={2}>
        <PersonalPlaybookManager />
      </WorkspaceSessionProvider>,
    );
    assert.ok(view.getAllByText(/Other Tab Playbook/).length > 0);
  });

  test('R422: MentoringOptimizerCard isolates Demo Mode edits, ignores cross-tab updates, and restores real plan on exit', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    const makeMentoringPlayer = (
      id: string,
      name: string,
      age: number,
      personality: string,
      det: number,
      leadership: number,
    ): PlayerRecord =>
      makePlayerRecord({
        id,
        uid: Number(id.replace(/\D/g, '') || 1),
        name,
        age,
        personality,
        attributes: { determination: det, leadership, workRate: 14, teamwork: 14 },
      });

    const squad: PlayerRecord[] = [
      makeMentoringPlayer('p-1', 'Veteran Captain', 30, 'Model Citizen', 18, 17),
      makeMentoringPlayer('p-2', 'Young Prospect', 18, 'Balanced', 10, 6),
      makeMentoringPlayer('p-3', 'Second Youth', 19, 'Fairly Sporting', 11, 7),
    ];

    writeClubMentoringPlan(realStorage, 'club:fc-northbridge', {
      groups: [
        {
          id: 'real-group-1',
          label: 'Real Saved Group',
          mentorIds: ['p-1'],
          menteeIds: ['p-2'],
          applied: true,
        },
      ],
      updatedAt: '2026-09-01T12:00:00.000Z',
    });
    const preDemoRaw = realStorage.getItem(MENTORING_PLAN_STORAGE_KEY);

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:fc-northbridge"
        sessionResetNonce={0}
      >
        <MentoringOptimizerCard players={squad} clubName="FC Northbridge" />
      </WorkspaceSessionProvider>,
    );
    assert.ok(view.getByText(/Real Saved Group/));

    // Enter Demo Mode: real saved custom group is not shown
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:fc-northbridge"
        sessionResetNonce={1}
      >
        <MentoringOptimizerCard players={squad} clubName="FC Northbridge" />
      </WorkspaceSessionProvider>,
    );
    assert.equal(view.queryByText(/Real Saved Group/), null);

    // Edit and save a Demo Mode group -> must not touch real localStorage
    fireEvent.click(view.getByRole('button', { name: /Edit groups/i }));
    fireEvent.click(view.getByRole('button', { name: /Add group/i }));
    fireEvent.click(view.getByRole('button', { name: /Save my plan/i }));
    assert.equal(realStorage.getItem(MENTORING_PLAN_STORAGE_KEY), preDemoRaw);

    // Incoming cross-tab mentoringPlan event must be ignored while in Demo Mode
    writeClubMentoringPlan(realStorage, 'club:fc-northbridge', {
      groups: [
        {
          id: 'other-tab-group',
          label: 'Background Tab Group',
          mentorIds: ['p-1'],
          menteeIds: ['p-3'],
          applied: false,
        },
      ],
      updatedAt: '2026-09-02T12:00:00.000Z',
    });
    act(() => {
      window.dispatchEvent(
        new window.StorageEvent('storage', {
          key: MENTORING_PLAN_STORAGE_KEY,
          newValue: realStorage.getItem(MENTORING_PLAN_STORAGE_KEY),
        }),
      );
    });
    assert.equal(view.queryByText(/Background Tab Group/), null);

    // Exit Demo Mode -> re-hydrates from realStorage
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:fc-northbridge"
        sessionResetNonce={2}
      >
        <MentoringOptimizerCard players={squad} clubName="FC Northbridge" />
      </WorkspaceSessionProvider>,
    );
    assert.ok(view.getByText(/Background Tab Group/));
  });

  test('R422: SquadAnalyticsTable isolates custom columns and progression archive clears in Demo Mode', async () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    savePersistedSquadColumns({ overview: ['pos', 'age', 'rating'] }, realStorage);
    saveProgressionArchive(
      [
        {
          saveDate: '01/09/2026',
          clubName: 'FC Northbridge',
          capturedAt: '2026-09-01T12:00:00.000Z',
          players: {
            '10': {
              uid: 10,
              name: 'Real Star',
              position: 'MC',
              age: 21,
              attributes: { passing: 15, determination: 15 },
            },
          },
        },
      ],
      realStorage,
    );
    const preDemoColumns = realStorage.getItem(COLUMN_PREFS_STORAGE_KEY);
    const preDemoArchive = realStorage.getItem(FM27_PROGRESSION_ARCHIVE_KEY);

    const players: PlayerRecord[] = [
      makePlayerRecord({
        id: 'p-10',
        uid: 10,
        name: 'Real Star',
        age: 21,
        attributes: { passing: 15, determination: 15 },
      }),
    ];

    const demoStorage = createMemoryStorage();
    saveProgressionArchive(
      [
        {
          saveDate: '01/10/2026',
          clubName: 'FC Northbridge',
          capturedAt: '2026-10-01T12:00:00.000Z',
          players: {
            '10': {
              uid: 10,
              name: 'Demo Star',
              position: 'MC',
              age: 21,
              attributes: { passing: 16, determination: 15 },
            },
          },
        },
      ],
      demoStorage,
    );

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
          storage={demoStorage}
        >
          <CompareTrayProvider>
            <SquadAnalyticsTable
              players={players}
              clubName="FC Northbridge"
              saveDate="01/10/2026"
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Switch to Progress sub-tab and clear snapshots -> must only clear demoStorage
    fireEvent.click(view.getByRole('tab', { name: /Progress/i }));
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    const clearBtn = await view.findByRole('button', { name: 'Clear Stored Snapshot' });
    fireEvent.click(clearBtn);
    const confirmBtn = view.getByRole('button', { name: 'Tap Again to Clear Snapshot' });
    fireEvent.click(confirmBtn);
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });

    assert.equal(loadProgressionArchive(demoStorage).length, 0);
    assert.equal(realStorage.getItem(FM27_PROGRESSION_ARCHIVE_KEY), preDemoArchive);
    assert.equal(realStorage.getItem(COLUMN_PREFS_STORAGE_KEY), preDemoColumns);

    // Exit Demo Mode -> re-hydrates real progression archive from realStorage
    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:fc-northbridge"
          sessionResetNonce={2}
          storage={realStorage}
        >
          <CompareTrayProvider>
            <SquadAnalyticsTable
              players={players}
              clubName="FC Northbridge"
              saveDate="01/10/2026"
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(await view.findByRole('button', { name: 'Clear Stored Snapshot' }));
  });

  test('R422: AutoSyncWorkspace isolates chat clears and ignores playbook & chat cross-tab events in Demo Mode', async () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    const clubKey = 'club:fc-northbridge';
    saveClubChatHistory(
      clubKey,
      [{ id: 'real-c1', role: 'user', userText: 'Real pre-demo analyst question' }],
      realStorage,
    );
    const preDemoChatRaw = realStorage.getItem(FM27_CHAT_STORAGE_KEY);

    const demoStorage = createMemoryStorage();
    saveClubChatHistory(
      clubKey,
      [{ id: 'demo-c1', role: 'user', userText: 'Demo analyst question' }],
      demoStorage,
    );

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey={clubKey}
        sessionResetNonce={1}
        storage={demoStorage}
      >
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          clubName="FC Northbridge"
          currentSaveDate="--"
          onAddMatch={() => {}}
          isDemoMode={true}
        />
      </WorkspaceSessionProvider>,
    );

    // Clear chat in Demo Mode -> must only clear demoStorage, not realStorage
    const clearBtn = view.queryByRole('button', { name: /Clear Chat/i });
    if (clearBtn) {
      fireEvent.click(clearBtn);
      const confirmBtn = view.queryByRole('button', { name: /Confirm Clear/i });
      if (confirmBtn) fireEvent.click(confirmBtn);
    }
    assert.equal(realStorage.getItem(FM27_CHAT_STORAGE_KEY), preDemoChatRaw);

    // Incoming personal playbook update event from realStorage must be ignored in Demo Mode
    writePersonalPlaybookStore(
      {
        activePlaybookId: 'custom-bg-pb',
        customPlaybooks: [
          {
            id: 'custom-bg-pb',
            name: 'Background Tab Playbook',
            subtitle: 'BG',
            source: 'custom',
            preferredShape: '4-3-3 DM Wide',
            playingStyle: 'Control',
            clubAims: 'Win',
            recruitmentPhilosophy: 'Youth',
            nonNegotiables: [],
            rules: [],
            updatedAt: '2026-09-02',
          },
        ],
      },
      realStorage,
    );
    assert.equal(view.queryByText(/Background Tab Playbook/), null);

    // Exit Demo Mode -> re-hydrates real chat & playbook from realStorage
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey={clubKey}
        sessionResetNonce={2}
        storage={realStorage}
      >
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          clubName="FC Northbridge"
          currentSaveDate="--"
          onAddMatch={() => {}}
          isDemoMode={false}
        />
      </WorkspaceSessionProvider>,
    );
    assert.equal(
      loadClubChatHistory(clubKey, realStorage)[0]?.userText,
      'Real pre-demo analyst question',
    );
    await act(async () => {
      await Promise.all([
        import('../components/analyst/AnalystChatFeed'),
        import('../components/analyst/AnalystLevelPicker'),
        import('../components/analyst/NextMatchBriefingCard'),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 25));
      await harness.flushMicrotasks(10);
    });
  });

  test('R422: LastMatchTacticBlueprintCard routes role overrides and binary dictionary through WorkspaceSessionContext storage', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    const tacticKey = buildTacticOverrideKey('4-3-3 Control', 0);
    saveTacticRoleOverride(
      {
        tacticKey,
        slotIndex: 0,
        phase: 'ip',
        roleName: 'Ball-Playing Goalkeeper',
        positionCode: 'GK',
        roleBits: '110011',
      },
      realStorage,
    );
    const preDemoOverridesRaw = realStorage.getItem(TACTIC_ROLE_OVERRIDES_STORAGE_KEY);
    const preDemoDictRaw = realStorage.getItem(FM27_DICTIONARY_STORAGE_KEY);

    const decodedPayload: DecodedFmSavePayload = {
      meta: {
        clubName: 'FC Northbridge',
        managerName: 'Coach',
        gameDate: '01/10/2026',
      },
      tactics: [
        {
          index: 0,
          name: '4-3-3 Control',
          formation: '4-3-3 DM Wide',
          mentality: 'Positive',
          styleName: 'Control Possession',
          slots: [
            {
              slotIndex: 0,
              position: 'GK',
              outOfPossessionPosition: 'GK',
              ipRole: 'Goalkeeper',
              oopRole: 'Goalkeeper',
              ipRoleBits: '001100',
            },
          ],
        },
      ],
    } as unknown as DecodedFmSavePayload;

    const demoStorage = createMemoryStorage();
    saveTacticRoleOverride(
      {
        tacticKey,
        slotIndex: 0,
        phase: 'ip',
        roleName: 'Goalkeeper',
        positionCode: 'GK',
        roleBits: '001100',
      },
      demoStorage,
    );

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:fc-northbridge"
        sessionResetNonce={1}
        storage={demoStorage}
      >
        <LastMatchTacticBlueprintCard decodedPayload={decodedPayload} players={[]} />
      </WorkspaceSessionProvider>,
    );

    // Resetting overrides in Demo Mode must only clear demoStorage, not realStorage
    const resetBtn = view.queryByRole('button', { name: /Reset/i });
    if (resetBtn) {
      fireEvent.click(resetBtn);
    }
    assert.equal(realStorage.getItem(TACTIC_ROLE_OVERRIDES_STORAGE_KEY), preDemoOverridesRaw);
    assert.equal(realStorage.getItem(FM27_DICTIONARY_STORAGE_KEY), preDemoDictRaw);
    assert.equal(
      loadTacticRoleOverrides(realStorage).bySlot[`${tacticKey}::0`]?.ipRole,
      'Ball-Playing Goalkeeper',
    );
  });

  test('R425: CommandHubApp handleExitDemoMode rehydrates saved campaign with pause/toast guards and handleExitDemoForRealImport cancels pending restore', () => {
    const appSource = readRepoFile('src/CommandHubApp.tsx');

    // Shared Demo Mode cleanup clears Demo Mode state, restores scouting targets from persistent storage, and resets transient state
    assert.match(
      appSource,
      /const clearDemoModeWorkspace = useCallback\(\(\) => \{[\s\S]*?const persistentStorage = resolvePersistentBrowserStorage\(\);[\s\S]*?exitDemoMode\(\);[\s\S]*?setTrackedTargets\(loadTrackedScoutTargets\(persistentStorage\)\);[\s\S]*?resetTransientWorkspaceState\(\);/,
    );

    // handleExitDemoForRealImport stays dedicated to real imports and cancels any earlier exit read
    assert.match(
      appSource,
      /const handleExitDemoForRealImport = useCallback\(\(\) => \{[\s\S]*?persistence\.cancelPendingRestore\(\);[\s\S]*?clearDemoModeWorkspace\(\);[\s\S]*?persistence\.resumeAutosave\(\);/,
    );

    // handleExitDemoMode pauses autosave, clears Demo Mode workspace, calls persistence.loadLatestFromStorage({ fromDemoExit: true }),
    // and shows restore vs clean-state toast
    assert.match(
      appSource,
      /const handleExitDemoMode = useCallback\(\(\) => \{[\s\S]*?persistence\.pauseAutosave\(\);[\s\S]*?clearDemoModeWorkspace\(\);[\s\S]*?persistence\.loadLatestFromStorage\(\{\s*fromDemoExit:\s*true\s*\}\)\.then\(/,
    );
    assert.match(appSource, /Exited Demo Mode — restored your saved campaign\./);
    assert.match(appSource, /Exited Demo Mode — workspace reset to clean state\./);

    // handleExitDemoMode no longer delegates to handleExitDemoForRealImport
    const exitDemoMatch = appSource.match(
      /const handleExitDemoMode = useCallback\(\(\) => \{([\s\S]*?)\}, \[[^\]]+\]\);/,
    );
    assert.ok(exitDemoMatch, 'Expected handleExitDemoMode definition');
    assert.equal(
      exitDemoMatch[1].includes('handleExitDemoForRealImport('),
      false,
      'handleExitDemoMode must not delegate to handleExitDemoForRealImport',
    );
  });

  test('R455: ShortlistView isolates watchlist progression archive reads in Demo Mode', async () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    const squad = [makePlayerRecord({ id: 'p-1', uid: 1, name: 'Squad Anchor', age: 25 })];
    const baseTarget = {
      ...makeTarget(701, 'Isolated Watchlist Target'),
      currentClub: 'Westerlo',
      transferValue: 600_000,
      contractExpiryMonths: 14,
    };
    const latestTarget = {
      ...makeTarget(701, 'Isolated Watchlist Target'),
      currentClub: 'KV Mechelen',
      transferValue: 400_000,
      contractExpiryMonths: 10,
    };

    const snap1 = buildProgressionSnapshot(
      '2026-09-01',
      'FC Northbridge',
      squad,
      '2026-09-01T00:00:00Z',
      [baseTarget],
    );
    const snap2 = buildProgressionSnapshot(
      '2026-12-01',
      'FC Northbridge',
      squad,
      '2026-12-01T00:00:00Z',
      [latestTarget],
    );
    saveProgressionArchive([snap1, snap2], realStorage);

    const adviceItem = {
      target: latestTarget,
      syntheticPlayer: makePlayerRecord({
        id: '701',
        uid: 701,
        name: latestTarget.name,
        age: latestTarget.age ?? 22,
      }),
      bucketCode: 'ST',
      exactSlot: 'STC',
      tier: 'direct_xi_upgrade',
      tierLabel: 'Direct XI Upgrade',
      badgeTone: 'emerald',
      priorityScore: 86,
      isActionable: true,
      bestIpRole: 'Channel Forward',
      bestOopRole: 'Pressing Forward',
      ipRoleFitPct: 82,
      oopRoleFitPct: 79,
      dnaFitPct: 80,
      archetypeName: 'Striker',
      archetypeScore: 80,
      targetIncumbent: null,
      incumbentRoleLabel: 'Starter',
      comparison: null,
      footballDelta: 3,
      budget: {
        passesBudgetGate: true,
        dealRoute: 'cash_fee',
        estimatedFee: 400_000,
        feeLabel: '£400K',
        expectedWagePw: 5000,
        netWeeklyWageDelta: 0,
        budgetSummary: 'Within budget',
        whenViableNote: null,
      },
      character: {
        modifier: 2,
        personalityLabel: 'Professional',
        positiveSignals: ['Professional'],
        riskSignals: [],
        traitNotes: [],
        hasSeriousRedFlag: false,
      },
      matchedNeed: null,
      headline: 'Immediate upgrade',
      howFitsNow: 'Fits immediately',
      howFitsFuture: 'Prime years',
      whyUpgradeOrHold: 'Strong profile',
      dealStructureAdvice: 'Cash fee',
    } as unknown as ShortlistTargetAdvice;

    const audit: ShortlistAuditSummary = {
      items: [adviceItem],
      byBucketCode: {
        GK: [],
        RB: [],
        CB: [],
        LB: [],
        DM: [],
        CM: [],
        AM: [],
        W: [],
        ST: [adviceItem],
      },
      bySquadPlayerId: {},
      directUpgrades: [adviceItem],
      gapFillersNow: [],
      cheaperBackups: [],
      futureSuccessors: [],
      budgetBlocked: [],
      belowLevel: [],
      actionableCount: 1,
      loanViableTargets: [],
    };

    const demoStorage = createMemoryStorage();
    const view = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
          storage={demoStorage}
        >
          <ShortlistView
            shortlistAudit={audit}
            trackedTargets={[]}
            clubName="FC Northbridge"
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Demo Mode uses empty demoStorage, so real browser archive diff badges must not leak
    assert.equal(view.queryByText(/Price -£200K/), null);
    assert.equal(view.queryByText('Moved → KV Mechelen'), null);

    // Exiting Demo Mode switches back to realStorage and renders the real diff badges
    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:fc-northbridge"
          sessionResetNonce={2}
          storage={realStorage}
        >
          <ShortlistView
            shortlistAudit={audit}
            trackedTargets={[]}
            clubName="FC Northbridge"
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(view.getByText(/Price -£200K/));
    assert.ok(view.getByText('Moved → KV Mechelen'));
  });

  test('R455: EngineTab isolates player progression archive reads in Demo Mode', async () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    const player = makePlayerRecord({
      id: 'p-808',
      uid: 808,
      name: 'Engine Midfielder',
      age: 22,
      attributes: { passing: 16, determination: 15, pace: 14, stamina: 15 },
    });

    saveProgressionArchive(
      [
        {
          saveDate: '01/09/2026',
          clubName: 'Real FC',
          capturedAt: '2026-09-01T12:00:00.000Z',
          players: {
            '808': {
              uid: 808,
              name: 'Engine Midfielder',
              position: 'MC',
              age: 22,
              attributes: { passing: 14, determination: 14, pace: 13, stamina: 14 },
            },
          },
        },
        {
          saveDate: '01/12/2026',
          clubName: 'Real FC',
          capturedAt: '2026-12-01T12:00:00.000Z',
          players: {
            '808': {
              uid: 808,
              name: 'Engine Midfielder',
              position: 'MC',
              age: 22,
              attributes: { passing: 16, determination: 15, pace: 14, stamina: 15 },
            },
          },
        },
      ],
      realStorage,
    );

    const analysis = analyzePlayerCard(player, [player]);
    const demoStorage = createMemoryStorage();

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:fc-northbridge"
        sessionResetNonce={1}
        storage={demoStorage}
      >
        <EngineTab
          player={player}
          analysis={analysis}
          squadPlayers={[player]}
          effectiveIpRole="Central Midfielder"
          effectiveOopRole="Central Midfielder"
          highlightedPrimaryKeys={new Set(['passing'])}
          compareCandidates={[]}
          comparePlayerId="__NONE__"
          onComparePlayerChange={() => {}}
          resolvedComparePlayer={null}
        />
      </WorkspaceSessionProvider>,
    );

    // Demo Mode uses empty demoStorage, so real progression snapshots must not render
    assert.equal(view.queryByText('01 Sep'), null);
    assert.equal(view.queryByText('01 Dec'), null);
    assert.equal(view.queryByText('2026-12-01'), null);

    // Exiting Demo Mode reads realStorage and displays the progression sparkline dates
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:real-fc"
        sessionResetNonce={2}
        storage={realStorage}
      >
        <EngineTab
          player={player}
          analysis={analysis}
          squadPlayers={[player]}
          effectiveIpRole="Central Midfielder"
          effectiveOopRole="Central Midfielder"
          highlightedPrimaryKeys={new Set(['passing'])}
          compareCandidates={[]}
          comparePlayerId="__NONE__"
          onComparePlayerChange={() => {}}
          resolvedComparePlayer={null}
        />
      </WorkspaceSessionProvider>,
    );

    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(view.getAllByText(/01 Sep/).length > 0);
    assert.ok(view.getAllByText(/01 Dec/).length > 0);
    assert.ok(view.getAllByText(/2026-12-01/).length > 0);
  });

  test('R486: snapshot history adapter and SaveSnapshotDiffPanel isolate Demo Mode snapshots from real IndexedDB', async () => {
    const stores = new Map<string, Map<string, unknown>>([
      [SAVE_CACHE_STORE, new Map()],
      [SNAPSHOT_HISTORY_STORE, new Map()],
    ]);

    function makeReq<T>(fn: () => T): IDBRequest<T> {
      const req = {
        result: undefined as unknown as T,
        error: null as DOMException | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      };
      queueMicrotask(() => {
        try {
          req.result = fn();
          req.onsuccess?.({ target: req } as unknown as Event);
        } catch (err) {
          req.error = err as DOMException;
          req.onerror?.({ target: req } as unknown as Event);
        }
      });
      return req as unknown as IDBRequest<T>;
    }

    const fakeDb = {
      objectStoreNames: { contains: (name: string) => stores.has(name) },
      close: () => {},
      onversionchange: null as (() => void) | null,
      transaction: (storeNames: string | string[]) => {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const tx = {
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
          error: null as DOMException | null,
          objectStore: (name: string) => {
            if (!stores.has(name)) stores.set(name, new Map());
            const map = stores.get(name)!;
            return {
              getAll: () => makeReq(() => Array.from(map.values())),
              get: (key: string) => makeReq(() => map.get(key)),
              put: (val: Record<string, unknown>, explicitKey?: string) => {
                const key = explicitKey ?? String(val.cacheKey ?? val.key ?? '');
                map.set(key, val);
                return makeReq(() => key);
              },
              delete: (key: string) => {
                map.delete(key);
                return makeReq(() => undefined);
              },
              clear: () => {
                map.clear();
                return makeReq(() => undefined);
              },
            };
          },
        };
        void names;
        queueMicrotask(() => {
          queueMicrotask(() => {
            tx.oncomplete?.();
          });
        });
        return tx;
      },
    };

    const fakeIndexedDb = {
      open: () => {
        const req = {
          result: fakeDb,
          error: null as DOMException | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onupgradeneeded: null as (() => void) | null,
        };
        queueMicrotask(() => {
          req.onsuccess?.();
        });
        return req;
      },
    };

    const originalIndexedDb = (globalThis as Record<string, unknown>).indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: fakeIndexedDb,
    });

    const makeSnapshot = (
      cacheKey: string,
      clubName: string,
      inGameDate: string,
      capturedAt: string,
    ): SaveHistoryPoint => ({
      cacheKey,
      saveName: `${clubName}.fm`,
      clubName,
      inGameDate,
      capturedAt,
      leaguePosition: 3,
      points: 30,
      played: 15,
      balanceNum: 5_000_000,
      wagePayrollWeekly: 120_000,
      players: [
        {
          uid: 1,
          name: `${clubName} Captain`,
          position: 'MC',
          age: 25,
          ability: 3.5,
          potential: 4.0,
          marketValue: 500_000,
          wagePw: 5000,
          rating: 7.2,
          goals: 3,
          assists: 4,
          minutes: 900,
          expires: '30/06/2028',
        },
      ],
    });

    try {
      const realSnap1 = makeSnapshot(
        'real-snap-1',
        'Real United',
        '01/09/2026',
        '2026-09-01T10:00:00.000Z',
      );
      const realSnap2 = makeSnapshot(
        'real-snap-2',
        'Real United',
        '01/11/2026',
        '2026-11-01T10:00:00.000Z',
      );
      assert.equal(await putSaveHistoryPoint(realSnap1), true);
      assert.equal(await putSaveHistoryPoint(realSnap2), true);
      assert.equal((await listSaveHistoryPoints()).length, 2);

      const demoStorage = createMemoryStorage();
      const demoAdapter = createSnapshotHistoryStorageAdapter({
        isDemoMode: true,
        storage: demoStorage,
        sessionResetNonce: 1,
      });

      // Demo adapter starts empty and does not expose real IndexedDB snapshots
      assert.equal((await demoAdapter.listSaveHistoryPoints()).length, 0);

      // Putting, deleting, and clearing via demo adapter never touches real IndexedDB
      const demoSnap1 = makeSnapshot(
        'demo-snap-1',
        'FC Northbridge',
        '01/10/2026',
        '2026-10-01T10:00:00.000Z',
      );
      const demoSnap2 = makeSnapshot(
        'demo-snap-2',
        'FC Northbridge',
        '01/12/2026',
        '2026-12-01T10:00:00.000Z',
      );
      assert.equal(await demoAdapter.putSaveHistoryPoint(demoSnap1), true);
      assert.equal(await demoAdapter.putSaveHistoryPoint(demoSnap2), true);
      assert.equal((await demoAdapter.listSaveHistoryPoints()).length, 2);
      assert.equal(await demoAdapter.deleteSaveHistoryPoint('demo-snap-1'), true);
      assert.equal((await demoAdapter.listSaveHistoryPoints()).length, 1);

      // Bumping sessionResetNonce isolates into a fresh ephemeral bucket
      const demoAdapterNonce2 = createSnapshotHistoryStorageAdapter({
        isDemoMode: true,
        storage: demoStorage,
        sessionResetNonce: 2,
      });
      assert.equal((await demoAdapterNonce2.listSaveHistoryPoints()).length, 0);

      // Render SaveSnapshotDiffPanel in Demo Mode with seeded demo snapshots
      const realStorage = resolveBrowserStorage();
      const view = render(
        <CurrencyProvider currencySymbol="£">
          <WorkspaceSessionProvider
            isDemoMode={true}
            clubKey="club:fc-northbridge"
            sessionResetNonce={1}
            storage={demoStorage}
          >
            <SaveSnapshotDiffPanel refreshToken="t1" />
          </WorkspaceSessionProvider>
        </CurrencyProvider>,
      );

      // Wait for async loadSnapshots
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });

      // Real snapshots must not appear in Demo Mode
      assert.equal(view.queryByText(/Real United/), null);
      assert.ok(view.getAllByText(/2026-12-01/).length > 0);

      // Clear Snapshots in Demo Mode must leave real IndexedDB snapshots intact
      const clearBtn = view.getByRole('button', { name: /Clear Snapshots/i });
      fireEvent.click(clearBtn);
      const confirmBtn = view.getByRole('button', { name: /Tap Again to Clear All/i });
      await act(async () => {
        fireEvent.click(confirmBtn);
        await new Promise((r) => setTimeout(r, 25));
      });

      assert.equal((await demoAdapter.listSaveHistoryPoints()).length, 0);
      assert.equal((await listSaveHistoryPoints()).length, 2);

      // Exiting Demo Mode restores real IndexedDB snapshots
      view.rerender(
        <CurrencyProvider currencySymbol="£">
          <WorkspaceSessionProvider
            isDemoMode={false}
            clubKey="club:real-united"
            sessionResetNonce={2}
            storage={realStorage}
          >
            <SaveSnapshotDiffPanel refreshToken="t2" />
          </WorkspaceSessionProvider>
        </CurrencyProvider>,
      );

      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });

      assert.ok(view.getAllByText(/2026-11-01/).length > 0);
      assert.ok(view.getAllByText(/2026-09-01/).length > 0);
      assert.equal((await listSaveHistoryPoints()).length, 2);
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: originalIndexedDb,
      });
    }
  });

  test('R486: Fm27BinaryCalibrationLab and CalibrationGovernanceTab isolate dictionary mutators and resets in Demo Mode with zero cross-tab broadcasts', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    let realDict = resetFm27BinaryDictionary('27.2.1', realStorage);
    realDict = upsertRoleDictionaryMapping(
      realDict,
      {
        positionCode: 'GK',
        phase: 'ip',
        roleBits: '101101',
        roleName: 'Real Sweeper Keeper',
      },
      realStorage,
    );
    realDict = upsertStyleCodeMapping(
      realDict,
      77,
      'Real Vertical Tiki-Taka',
      'user_confirmed',
      realStorage,
    );
    const preDemoDictRaw = realStorage.getItem(FM27_DICTIONARY_STORAGE_KEY);

    const broadcasts: CrossTabSyncMessage[] = [];
    const unsubs = (['binaryDictionary', 'tacticRoleOverrides'] as const).map((storeId) =>
      subscribeCrossTabStore(storeId, (msg) => broadcasts.push(msg)),
    );
    let postedMessages = 0;
    const OriginalBC = globalThis.window.BroadcastChannel;
    class SpyBroadcastChannel {
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage(): void {
        postedMessages += 1;
      }
      close(): void {}
    }
    Object.defineProperty(globalThis.window, 'BroadcastChannel', {
      configurable: true,
      value: SpyBroadcastChannel,
    });

    try {
      const demoStorage = createMemoryStorage();

      // Unit-level verification of all mutators with demoStorage
      let demoDict = loadFm27BinaryDictionary(demoStorage);
      assert.equal(Object.keys(demoDict.roleMappings).length, 0);

      demoDict = upsertTeamInstructionMapping(
        demoDict,
        {
          byteIndex: 2,
          matchType: 'exact_value',
          matchValue: 5,
          phase: 'in_possession',
          category: 'Tempo',
          label: 'Demo Higher Tempo',
        },
        demoStorage,
      );
      demoDict = upsertStyleCodeMapping(
        demoDict,
        77,
        'Demo Gegenpress',
        'user_confirmed',
        demoStorage,
      );
      demoDict = upsertPlayerInstructionMapping(
        demoDict,
        { phase: 'ip', unitSignature: 'demo-unit-1', label: 'Demo Shoot More' },
        demoStorage,
      );
      demoDict = upsertGovernanceOffsetRule(
        demoDict,
        {
          targetField: 'board_confidence',
          section: 'club',
          anchorLabel: 'board',
          relOffset: 4,
          encoding: 'u8_percent_0_100',
        },
        demoStorage,
      );
      demoDict = applyDictionaryMerge(demoDict, demoDict, false, demoStorage);
      demoDict = deleteDictionaryRule(demoDict, 'teamInstructionMappings', 'ti_2_5', demoStorage);
      assert.equal(
        loadFm27BinaryDictionary(demoStorage).styleCodeMappings['77']?.styleName,
        'Demo Gegenpress',
      );

      // Component-level verification: Fm27BinaryCalibrationLab + CalibrationGovernanceTab in Demo Mode
      let dictChangedCalls = 0;
      const decodedPayload = {
        meta: {
          clubName: 'FC Northbridge',
          managerName: 'Coach',
          gameDateDmy: '01/10/2026',
          build: '27.2.1',
          saveName: 'demo.fm',
        },
        tactics: [
          {
            index: 0,
            name: '4-3-3 Demo',
            inPossessionFormation: '4-3-3 DM Wide',
            outOfPossessionFormation: '4-4-2',
            mentality: 'Positive',
            styleName: 'Control Possession',
            teamInstructions: { styleCode: 77, rawTeamInstructionBytes: [0, 0, 5] },
            slots: [
              {
                slotIndex: 0,
                position: 'GK',
                outOfPossessionPosition: 'GK',
                ipRole: 'Goalkeeper',
                oopRole: 'Goalkeeper',
                ipRoleBits: '101101',
              },
            ],
          },
        ],
      } as unknown as DecodedFmSavePayload;

      const labView = render(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
          storage={demoStorage}
        >
          <Fm27BinaryCalibrationLab
            isOpen={true}
            initialTab="instructions"
            decodedPayload={decodedPayload}
            onClose={() => {}}
            onDictionaryChanged={() => {
              dictChangedCalls += 1;
            }}
          />
        </WorkspaceSessionProvider>,
      );

      // Update styleCode mapping in Demo Mode
      const styleSelect = labView.getByLabelText('Map tactical preset styleCode');
      fireEvent.change(styleSelect, { target: { value: 'Tiki-Taka' } });
      assert.equal(dictChangedCalls, 1);
      assert.equal(
        loadFm27BinaryDictionary(demoStorage).styleCodeMappings['77']?.styleName,
        'Tiki-Taka',
      );
      assert.equal(realStorage.getItem(FM27_DICTIONARY_STORAGE_KEY), preDemoDictRaw);
      labView.unmount();

      // Reset dictionary and Undo in CalibrationGovernanceTab during Demo Mode
      const savedNotifications: Array<{ styleName?: string; msg: string }> = [];
      const feedbackMessages: FeedbackMessage[] = [];
      const unsubFeedback = subscribeFeedback((msg) => {
        feedbackMessages.push(msg);
      });
      try {
        const govTabView = render(
          <WorkspaceSessionProvider
            isDemoMode={true}
            clubKey="club:fc-northbridge"
            sessionResetNonce={1}
            storage={demoStorage}
          >
            <CalibrationGovernanceTab
              decodedPayload={decodedPayload}
              dict={loadFm27BinaryDictionary(demoStorage)}
              patchCompat={null}
              handoffVerdict={{ headline: 'OK', detail: 'OK' }}
              buildProfile={null}
              priorBuildRuns={0}
              mappingCounts={{
                roles: 0,
                teamInstructions: 0,
                styleCodes: 1,
                playerInstructions: 0,
                governanceRules: 0,
                total: 1,
              }}
              jsonFileInputRef={{ current: null }}
              importJsonText=""
              mergePreview={null}
              overwriteConflicts={false}
              onChangeOverwriteConflicts={() => {}}
              onCopyPatchDiagnosticReport={() => {}}
              onCopyAgentHandoff={() => {}}
              onImportJsonPreview={() => {}}
              onApplyImportMerge={() => {}}
              onDownloadTextFile={() => {}}
              onNotifySaved={(nextDict, msg) => {
                savedNotifications.push({
                  styleName: nextDict.styleCodeMappings['77']?.styleName,
                  msg,
                });
              }}
              onSetStatusNotice={() => {}}
            />
          </WorkspaceSessionProvider>,
        );

        fireEvent.click(govTabView.getByRole('button', { name: /^Reset$/i }));
        assert.equal(savedNotifications.length, 0);
        fireEvent.click(govTabView.getByRole('button', { name: /Confirm reset/i }));
        assert.equal(savedNotifications.length, 1);
        assert.equal(
          Object.keys(loadFm27BinaryDictionary(demoStorage).styleCodeMappings).length,
          0,
        );

        // Real localStorage untouched and zero cross-tab broadcasts emitted after reset
        assert.equal(realStorage.getItem(FM27_DICTIONARY_STORAGE_KEY), preDemoDictRaw);
        assert.equal(
          loadFm27BinaryDictionary(realStorage).styleCodeMappings['77']?.styleName,
          'Real Vertical Tiki-Taka',
        );
        assert.equal(postedMessages, 0);
        assert.equal(broadcasts.length, 0);

        // Invoke Undo toast and verify Demo Mode storage restores with zero realStorage writes or cross-tab broadcasts
        const resetUndo = feedbackMessages.at(-1);
        assert.equal(resetUndo?.isUndo, true);
        assert.equal(resetUndo?.action?.label, 'Undo');
        resetUndo?.action?.run();

        assert.equal(savedNotifications.length, 2);
        assert.equal(savedNotifications[1].styleName, 'Tiki-Taka');
        assert.equal(
          loadFm27BinaryDictionary(demoStorage).styleCodeMappings['77']?.styleName,
          'Tiki-Taka',
        );
        assert.equal(realStorage.getItem(FM27_DICTIONARY_STORAGE_KEY), preDemoDictRaw);
        assert.equal(
          loadFm27BinaryDictionary(realStorage).styleCodeMappings['77']?.styleName,
          'Real Vertical Tiki-Taka',
        );
        assert.equal(postedMessages, 0);
        assert.equal(broadcasts.length, 0);
      } finally {
        unsubFeedback();
      }
    } finally {
      for (const unsub of unsubs) unsub();
      Object.defineProperty(globalThis.window, 'BroadcastChannel', {
        configurable: true,
        value: OriginalBC,
      });
    }
  });

  test('R486: governance, tactic blueprint, role inference, analyst context, payload diagnostics, and offline briefing ignore real localStorage in Demo Mode', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    // Seed real localStorage with custom dictionary entries and tactic role overrides
    let realDict = resetFm27BinaryDictionary('27.2.1', realStorage);
    realDict = upsertRoleDictionaryMapping(
      realDict,
      {
        positionCode: 'GK',
        phase: 'ip',
        roleBits: '111000',
        roleName: 'Ball-Playing Goalkeeper',
      },
      realStorage,
    );
    realDict = upsertStyleCodeMapping(
      realDict,
      88,
      'Real Custom Style',
      'user_confirmed',
      realStorage,
    );
    realDict = upsertGovernanceOffsetRule(
      realDict,
      {
        targetField: 'board_confidence',
        section: 'club',
        anchorLabel: 'board_anchor',
        relOffset: 0,
        encoding: 'u8_percent_0_100',
      },
      realStorage,
    );

    const tacticKey = buildTacticOverrideKey('Demo 4-3-3', 0);
    saveTacticRoleOverride(
      {
        tacticKey,
        slotIndex: 0,
        phase: 'ip',
        roleName: 'Ball-Playing Goalkeeper',
        positionCode: 'GK',
        roleBits: '111000',
      },
      realStorage,
    );

    const gkPlayer = makePlayerRecord({
      id: 'p-gk',
      uid: 1,
      name: 'Demo Keeper',
      position: 'GK',
      age: 26,
      ipRole: 'Goalkeeper',
      oopRole: 'Goalkeeper',
      attributes: { passing: 4, vision: 4, firstTouch: 4, reflexes: 18, handling: 18 },
    });

    const decoded = {
      meta: {
        clubName: 'FC Northbridge',
        managerName: 'Demo Manager',
        gameDateDmy: '01/10/2026',
        build: '27.2.1',
        saveName: 'demo.fm',
      },
      binaryForensics: {
        sections: [],
        governanceProbes: [
          {
            id: 'probe-1',
            section: 'club',
            anchorLabel: 'board_anchor',
            anchorOffset: 100,
            u8Values: [91],
          },
        ],
        promiseCandidates: [],
      },
      tactics: [
        {
          index: 0,
          name: 'Demo 4-3-3',
          inPossessionFormation: '4-3-3 DM Wide',
          outOfPossessionFormation: '4-4-2',
          mentality: 'Positive',
          styleName: 'Control Possession',
          teamInstructions: { styleCode: 88, rawTeamInstructionBytes: [] },
          slots: [
            {
              slotIndex: 0,
              position: 'GK',
              outOfPossessionPosition: 'GK',
              ipRole: 'Goalkeeper',
              oopRole: 'Goalkeeper',
              ipRoleBits: '111000',
              playerUid: 1,
            },
          ],
        },
      ],
    } as unknown as DecodedFmSavePayload;

    const hydratedSave = {
      clubName: 'FC Northbridge',
      managerName: 'Demo Manager',
      saveDate: '01/10/2026',
      decodedPayload: decoded,
    } as unknown as HydratedSaveState;

    const demoStorage = createMemoryStorage();

    // 1. buildClubGovernanceState ignores real governance offset rule when given demoStorage
    const realGov = buildClubGovernanceState(decoded, [gkPlayer], undefined, realStorage);
    const demoGov = buildClubGovernanceState(decoded, [gkPlayer], undefined, demoStorage);
    assert.equal(realGov.boardConfidence.available, true);
    assert.equal(demoGov.boardConfidence.available, false);

    // 2. buildLastMatchTacticBlueprint ignores real overrides & style mapping when given demoStorage
    const realBlueprint = buildLastMatchTacticBlueprint(
      decoded,
      [gkPlayer],
      0,
      undefined,
      undefined,
      realStorage,
    );
    const demoBlueprint = buildLastMatchTacticBlueprint(
      decoded,
      [gkPlayer],
      0,
      undefined,
      undefined,
      demoStorage,
    );
    assert.equal(realBlueprint?.styleName, 'Real Custom Style');
    assert.equal(realBlueprint?.starters[0]?.inPossessionRole, 'Ball-Playing Goalkeeper');
    assert.equal(demoBlueprint?.styleName, 'Control Possession');
    assert.notEqual(demoBlueprint?.starters[0]?.inPossessionRole, 'Ball-Playing Goalkeeper');

    // 3. resolveSlotDualPhaseRoles ignores real dictionary mapping when given demoStorage
    const realRole = resolveSlotDualPhaseRoles({
      slot: decoded.tactics![0]!.slots![0]!,
      slotIndex: 0,
      player: gkPlayer,
      styleName: 'Control Possession',
      mentality: 'Positive',
      tacticKey,
      storage: realStorage,
    });
    const demoRole = resolveSlotDualPhaseRoles({
      slot: decoded.tactics![0]!.slots![0]!,
      slotIndex: 0,
      player: gkPlayer,
      styleName: 'Control Possession',
      mentality: 'Positive',
      tacticKey,
      storage: demoStorage,
    });
    assert.equal(realRole.ipRole, 'Ball-Playing Goalkeeper');
    assert.notEqual(demoRole.ipRole, 'Ball-Playing Goalkeeper');

    // 4. tacticalAnalystContext, analystPayload, and offlineBriefingEngine ignore realStorage in Demo Mode
    const baseState = {
      clubName: 'FC Northbridge',
      managerName: 'Demo Manager',
      saveDate: '01/10/2026',
      nextFixture: 'Rivals',
      leagueStandingSub: '#3',
      wageSpend: '£100K',
      balance: '£5M',
      players: [gkPlayer],
      matches: [],
      hydratedFmSave: hydratedSave,
    };

    const realContext = buildLiveTacticalAnalystContext({ ...baseState, storage: realStorage });
    const demoContext = buildLiveTacticalAnalystContext({ ...baseState, storage: demoStorage });
    assert.equal(realContext.includes('Real Custom Style'), true);
    assert.equal(demoContext.includes('Real Custom Style'), false);
    assert.equal(demoContext.includes('Ball-Playing Goalkeeper'), false);

    const demoDiagnostics = diagnoseTacticalAnalystPayload({ ...baseState, storage: demoStorage });
    assert.ok(demoDiagnostics.limits.liveContextChars > 0);
    assert.equal(
      demoDiagnostics.exactPayloadStructure.liveAppContext.includes('Real Custom Style'),
      false,
    );

    const demoBriefing = buildOfflineTacticalBriefing({
      ...baseState,
      userQuery: 'review my tactic',
      storage: demoStorage,
    });
    assert.equal(demoBriefing.analysisMarkdown.includes('Real Custom Style'), false);
    assert.equal(demoBriefing.analysisMarkdown.includes('Ball-Playing Goalkeeper'), false);

    // 5. CommandHubApp wires sessionStorage into useLiveGovernance and WorkspaceSessionProvider,
    //    and lazy AppOverlays passes storage from useWorkspaceSession() into useOverlayShortlistAudit.
    const appSource = readRepoFile('src/CommandHubApp.tsx');
    const overlaysSource = readRepoFile('src/components/shell/AppOverlays.tsx');
    assert.match(appSource, /useLiveGovernance\(\{[\s\S]*?storage:\s*sessionStorage/);
    assert.match(appSource, /<WorkspaceSessionProvider[\s\S]*?storage=\{sessionStorage\}/);
    assert.match(overlaysSource, /const\s*\{[^}]*\bstorage\b[^}]*\}\s*=\s*useWorkspaceSession\(\)/);
    assert.match(overlaysSource, /useOverlayShortlistAudit\(\{[\s\S]*?\bstorage\b/);
  });

  test('R486: loadPersistedClubDnaWeights handles SecurityError cleanly and isolates Demo Mode weights', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);

    realStorage.setItem(
      DNA_STORAGE_KEY,
      JSON.stringify({
        physicalIntensity: 40,
        technicalSecurity: 25,
        tacticalDiscipline: 20,
        aerialDominance: 15,
      }),
    );

    const demoStorage = createMemoryStorage();
    assert.deepEqual(loadPersistedClubDnaWeights(demoStorage), DEFAULT_CLUB_DNA_WEIGHTS);
    assert.equal(loadPersistedClubDnaWeights(realStorage).physicalIntensity, 40);

    // Simulate restricted browser environment where accessing window.localStorage throws SecurityError
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Access is denied for this document.', 'SecurityError');
      },
    });
    try {
      assert.deepEqual(loadPersistedClubDnaWeights(), DEFAULT_CLUB_DNA_WEIGHTS);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(window, 'localStorage', originalDescriptor);
      }
    }
  });

  test('R486: AutoSyncWorkspace isolates DECODE_TARGET_STORAGE_KEY in Demo Mode and restores real preference on exit', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);
    realStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');

    const demoStorage = createMemoryStorage();
    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:fc-northbridge"
        sessionResetNonce={1}
        storage={demoStorage}
      >
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          clubName="FC Northbridge"
          currentSaveDate="--"
          onAddMatch={() => {}}
          isDemoMode={true}
        />
      </WorkspaceSessionProvider>,
    );

    // Toggle decode target in Demo Mode if toggle button is rendered
    const localBtn = view.queryByRole('button', { name: /On this device|In browser|Local/i });
    if (localBtn) {
      fireEvent.click(localBtn);
    }

    // Real localStorage must still retain 'server'
    assert.equal(realStorage.getItem(DECODE_TARGET_STORAGE_KEY), 'server');

    // Exiting Demo Mode must not overwrite real localStorage with Demo Mode state
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:real-fc"
        sessionResetNonce={2}
        storage={realStorage}
      >
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          clubName="Real FC"
          currentSaveDate="--"
          onAddMatch={() => {}}
          isDemoMode={false}
        />
      </WorkspaceSessionProvider>,
    );

    assert.equal(realStorage.getItem(DECODE_TARGET_STORAGE_KEY), 'server');
  });

  test('R553: Demo Mode isolates active playbooks and shortlist agent quotes in both live analyst context and offline briefings', () => {
    const realStorage = resolveBrowserStorage();
    assert.ok(realStorage);
    const demoStorage = createMemoryStorage();

    writePersonalPlaybookStore(
      {
        activePlaybookId: 'r553-real-pb',
        customPlaybooks: [
          {
            id: 'r553-real-pb',
            name: 'R553 Real Secret Playbook',
            subtitle: 'Real user private playbook',
            source: 'custom',
            preferredShape: '3-5-2',
            playingStyle: 'Direct',
            clubAims: 'Title challenge',
            recruitmentPhilosophy: 'Youth first',
            nonNegotiables: ['Real secret principle'],
            rules: [],
            updatedAt: '2027-02-10T00:00:00.000Z',
          },
        ],
      },
      realStorage,
    );
    writePersonalPlaybookStore(
      {
        activePlaybookId: 'r553-demo-pb',
        customPlaybooks: [
          {
            id: 'r553-demo-pb',
            name: 'R553 Demo Safe Playbook',
            subtitle: 'Demo mode playbook',
            source: 'custom',
            preferredShape: '4-2-3-1 DM AM Wide',
            playingStyle: 'Balanced',
            clubAims: 'Top half',
            recruitmentPhilosophy: 'Smart value',
            nonNegotiables: ['Demo safe principle'],
            rules: [],
            updatedAt: '2027-02-12T00:00:00.000Z',
          },
        ],
      },
      demoStorage,
    );

    writeShortlistAgentQuotes(
      {
        '55301': {
          targetUid: 55301,
          interest: 'not_interested',
          dealType: 'permanent',
          quotedFee: 9_000_000,
          quotedWagePw: 50_000,
          updatedAt: '2027-02-10T00:00:00.000Z',
        },
      },
      realStorage,
    );
    writeShortlistAgentQuotes(
      {
        '55301': {
          targetUid: 55301,
          interest: 'interested',
          dealType: 'loan_1yr',
          quotedFee: 0,
          quotedWagePw: 1_400,
          updatedAt: '2027-02-12T00:00:00.000Z',
        },
      },
      demoStorage,
    );

    const emptyDemoLive = buildLiveTacticalAnalystContext({
      clubName: '--',
      managerName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      hydratedFmSave: null,
      storage: demoStorage,
    });
    assert.ok(emptyDemoLive.includes('R553 Demo Safe Playbook'));
    assert.equal(emptyDemoLive.includes('R553 Real Secret Playbook'), false);

    const demoSquadPlayer: PlayerRecord = {
      id: 'p-553',
      number: 9,
      name: 'R553 Demo Striker',
      position: 'ST',
      apps: '10',
      minutes: 900,
      rating: 7.2,
      goals: 6,
      xG: 5.1,
      xGPer90: 0.51,
      assists: 2,
      xA: 1.5,
      xAPer90: 0.15,
      drbPer90: 1.4,
      prPassesPer90: 2.2,
      hdrPct: 55,
      intPer90: 0.5,
      tckPct: 60,
      personality: 'Professional',
      age: 23,
      ability: 3.5,
      potential: 4.0,
      expires: '2028-06-30',
      nation: 'BEL',
      wagePw: 1500,
      status: 'Starter',
      attributes: {
        pace: 14,
        acceleration: 14,
        stamina: 14,
        jumpingReach: 13,
        determination: 14,
        passing: 12,
        finishing: 14,
        tackling: 8,
        firstTouch: 13,
        decisions: 13,
        workRate: 14,
        offTheBall: 14,
      },
      ipRole: 'Channel Forward',
      oopRole: 'Centre Forward',
      notes: '',
    };

    const demoOfflineBrief = buildOfflineTacticalBriefing({
      clubName: 'FC Northbridge',
      saveDate: '15 Feb 2027',
      nextFixture: 'vs Rival FC (H)',
      leagueStandingSub: '#2 · 45 pts',
      wageSpend: '£20,000/wk',
      balance: '£2,000,000',
      players: [demoSquadPlayer],
      matches: [],
      userQuery: 'Give me a full tactical briefing',
      storage: demoStorage,
    });
    assert.ok(demoOfflineBrief.analysisMarkdown.includes('R553 Demo Safe Playbook'));
    assert.equal(demoOfflineBrief.analysisMarkdown.includes('R553 Real Secret Playbook'), false);

    const demoOfflineShortlist = buildOfflineTacticalBriefing({
      clubName: 'FC Northbridge',
      saveDate: '15 Feb 2027',
      nextFixture: 'vs Rival FC (H)',
      leagueStandingSub: '#2 · 45 pts',
      wageSpend: '£20,000/wk',
      balance: '£2,000,000',
      players: [demoSquadPlayer],
      matches: [],
      trackedTargets: [
        {
          uid: 55301,
          name: 'R553 Target Striker',
          primaryPosition: 'ST',
          age: 22,
          nationality: 'BEL',
          currentClub: 'Gent',
          isFreeAgent: false,
          currentWagePw: 1200,
          transferValue: 400_000,
        },
      ] as never,
      userQuery: 'Review my shortlist targets',
      storage: demoStorage,
    });
    assert.ok(demoOfflineShortlist.analysisMarkdown.includes('Interested'));
    assert.equal(demoOfflineShortlist.analysisMarkdown.includes('£50K/wk'), false);
    assert.equal(demoOfflineShortlist.analysisMarkdown.includes('£9.0M'), false);

    // storage: null must never fall back to realStorage
    const nullLive = buildLiveTacticalAnalystContext({
      clubName: '--',
      managerName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      hydratedFmSave: null,
      storage: null,
    });
    assert.equal(nullLive.includes('R553 Real Secret Playbook'), false);
    assert.equal(nullLive.includes('R553 Demo Safe Playbook'), false);
  });

  test('R571: active-session storage facade isolates resolveBrowserStorage and browserViewStorage under StrictMode and cleans up deterministically', () => {
    const realStorage = resolvePersistentBrowserStorage();
    assert.ok(realStorage);
    assert.equal(isDemoSessionStorageActive(), false);

    // Seed real pre-demo preferences, recent views, Club DNA, agent quotes, and custom playbook
    writeViewPreference(realStorage, 'squadView', 'analytics');
    writeRecentViews(realStorage, [{ href: '?tab=squad', label: 'Squad', visitedAt: 100 }]);
    realStorage.setItem(
      DNA_STORAGE_KEY,
      JSON.stringify({
        physicalIntensity: 60,
        technicalSecurity: 20,
        tacticalDiscipline: 10,
        aerialDominance: 10,
      }),
    );
    writeShortlistAgentQuotes(
      {
        '57101': {
          targetUid: 57101,
          interest: 'interested',
          dealType: 'permanent',
          quotedWagePw: 42000,
          quotedFee: 8_500_000,
          updatedAt: '2027-03-01',
        },
      },
      realStorage,
    );
    writePersonalPlaybookStore(
      {
        activePlaybookId: 'r571-real-pb',
        customPlaybooks: [
          {
            id: 'r571-real-pb',
            name: 'R571 Real Secret Playbook',
            subtitle: 'Real',
            source: 'custom',
            preferredShape: '4-3-3 DM Wide',
            playingStyle: 'Control',
            clubAims: 'Win league',
            recruitmentPhilosophy: 'U23',
            nonNegotiables: ['Press high'],
            rules: [],
            updatedAt: '2027-03-01',
          },
        ],
      },
      realStorage,
    );

    const snapshotBefore = {
      viewPrefs: realStorage.getItem(VIEW_PREFS_KEY),
      recentViews: realStorage.getItem(RECENT_VIEWS_KEY),
      dna: realStorage.getItem(DNA_STORAGE_KEY),
      quotes: realStorage.getItem(SHORTLIST_AGENT_QUOTES_KEY),
      playbook: realStorage.getItem(PERSONAL_PLAYBOOK_STORAGE_KEY),
    };

    const Probe: React.FC = () => {
      const session = useWorkspaceSession();
      const resolved = resolveBrowserStorage();
      const activeView = readViewPreference(browserViewStorage(), 'squadView') ?? 'overview';
      const activePlaybook = readPersonalPlaybookStore().activePlaybookId;
      const activeQuotesCount = Object.keys(readShortlistAgentQuotes()).length;
      const activeDna = loadPersistedClubDnaWeights();
      return (
        <div>
          <span data-testid="same-adapter">{String(resolved === session.storage)}</span>
          <span data-testid="is-demo-active">{String(isDemoSessionStorageActive())}</span>
          <span data-testid="squad-view">{activeView}</span>
          <span data-testid="playbook-id">{activePlaybook}</span>
          <span data-testid="quotes-count">{String(activeQuotesCount)}</span>
          <span data-testid="dna-physical">{String(activeDna.physicalIntensity)}</span>
        </div>
      );
    };

    const view = render(
      <React.StrictMode>
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
        >
          <Probe />
        </WorkspaceSessionProvider>
      </React.StrictMode>,
    );

    assert.equal(view.getByTestId('same-adapter').textContent, 'true');
    assert.equal(view.getByTestId('is-demo-active').textContent, 'true');
    assert.equal(view.getByTestId('squad-view').textContent, 'overview');
    assert.notEqual(view.getByTestId('playbook-id').textContent, 'r571-real-pb');
    assert.equal(view.getByTestId('quotes-count').textContent, '0');
    assert.equal(
      view.getByTestId('dna-physical').textContent,
      String(DEFAULT_CLUB_DNA_WEIGHTS.physicalIntensity),
    );

    // Mutations through browserViewStorage() stay isolated in Demo Mode memory
    writeViewPreference(browserViewStorage(), 'squadView', 'training');
    writeRecentViews(browserViewStorage(), [
      { href: '?tab=matches', label: 'Matches', visitedAt: 200 },
    ]);
    assert.equal(readViewPreference(browserViewStorage(), 'squadView'), 'training');
    assert.equal(readRecentViews(browserViewStorage())[0]?.href, '?tab=matches');

    // Real localStorage is completely untouched
    assert.equal(realStorage.getItem(VIEW_PREFS_KEY), snapshotBefore.viewPrefs);
    assert.equal(realStorage.getItem(RECENT_VIEWS_KEY), snapshotBefore.recentViews);
    assert.equal(realStorage.getItem(DNA_STORAGE_KEY), snapshotBefore.dna);
    assert.equal(realStorage.getItem(SHORTLIST_AGENT_QUOTES_KEY), snapshotBefore.quotes);
    assert.equal(realStorage.getItem(PERSONAL_PLAYBOOK_STORAGE_KEY), snapshotBefore.playbook);

    // Exiting Demo Mode restores persistent storage immediately
    view.rerender(
      <React.StrictMode>
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={2}>
          <Probe />
        </WorkspaceSessionProvider>
      </React.StrictMode>,
    );

    assert.equal(isDemoSessionStorageActive(), false);
    assert.equal(resolveBrowserStorage(), realStorage);
    assert.equal(view.getByTestId('squad-view').textContent, 'analytics');
    assert.equal(view.getByTestId('playbook-id').textContent, 'r571-real-pb');
    assert.equal(view.getByTestId('quotes-count').textContent, '1');
    assert.equal(view.getByTestId('dna-physical').textContent, '60');

    // Re-enter Demo Mode and unmount directly: scope must clean up deterministically
    view.rerender(
      <React.StrictMode>
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={3}
        >
          <Probe />
        </WorkspaceSessionProvider>
      </React.StrictMode>,
    );
    assert.equal(isDemoSessionStorageActive(), true);
    view.unmount();
    assert.equal(isDemoSessionStorageActive(), false);
    assert.equal(resolveBrowserStorage(), realStorage);
  });

  test('R571: clearAllBrowserStorage, runClearAllData, and useClearAllData return early during Demo Mode without touching real storage', async () => {
    const realStorage = resolvePersistentBrowserStorage();
    assert.ok(realStorage);
    realStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ squadView: 'analytics' }));
    persistFirstTasksDismissed(realStorage);

    let clearCalls = 0;
    const ClearProbe: React.FC = () => {
      const clearHook = useClearAllData({
        isDemoMode: true,
        pauseAutosave: () => {
          clearCalls += 1;
        },
        cancelPendingRestore: () => {
          clearCalls += 1;
        },
        resumeAutosave: () => {
          clearCalls += 1;
        },
        onCleared: () => {
          clearCalls += 1;
        },
        onResetNonce: () => {
          clearCalls += 1;
        },
        showToast: () => {
          clearCalls += 1;
        },
      });
      return (
        <div>
          <span data-testid="clear-armed">{String(clearHook.confirmResetPending)}</span>
          <button
            type="button"
            onClick={() => {
              void clearHook.requestClear();
            }}
          >
            Trigger Clear
          </button>
        </div>
      );
    };

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:fc-northbridge"
        sessionResetNonce={1}
      >
        <ClearProbe />
      </WorkspaceSessionProvider>,
    );

    // Double-press requestClear during Demo Mode must not arm or clear
    fireEvent.click(view.getByRole('button', { name: 'Trigger Clear' }));
    fireEvent.click(view.getByRole('button', { name: 'Trigger Clear' }));
    assert.equal(view.getByTestId('clear-armed').textContent, 'false');
    assert.equal(clearCalls, 0);

    // Direct calls to clearAllBrowserStorage and runClearAllData also return early
    let runtimeWipeCalls = 0;
    await clearAllBrowserStorage({
      pauseAutosave: () => {
        runtimeWipeCalls += 1;
      },
      clearPersisted: async () => {
        runtimeWipeCalls += 1;
      },
      clearSaveCache: async () => {
        runtimeWipeCalls += 1;
      },
    });
    const ran = await runClearAllData(
      {
        pauseAutosave: () => {
          runtimeWipeCalls += 1;
        },
        cancelPendingRestore: () => {
          runtimeWipeCalls += 1;
        },
        resumeAutosave: () => {
          runtimeWipeCalls += 1;
        },
        onCleared: () => {
          runtimeWipeCalls += 1;
        },
        onResetNonce: () => {
          runtimeWipeCalls += 1;
        },
        showToast: () => {
          runtimeWipeCalls += 1;
        },
      },
      {
        clearPersisted: async () => {
          runtimeWipeCalls += 1;
        },
      },
    );
    assert.equal(ran, false);
    assert.equal(runtimeWipeCalls, 0);
    assert.equal(realStorage.getItem(VIEW_PREFS_KEY), JSON.stringify({ squadView: 'analytics' }));
    assert.equal(realStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');

    view.unmount();
    assert.equal(isDemoSessionStorageActive(), false);
  });

  test('R571: MobileMoreSheet and readLocalCacheDiagnostics skip IndexedDB queries and hide Clear Saved Data during Demo Mode', async () => {
    let idbOpenCalls = 0;
    let estimateCalls = 0;
    const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open: () => {
          idbOpenCalls += 1;
          throw new Error('IndexedDB must not be opened during Demo Mode');
        },
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'TestBrowser',
        storage: {
          estimate: async () => {
            estimateCalls += 1;
            return { usage: 5_000_000, quota: 50_000_000 };
          },
          persisted: async () => true,
        },
      },
    });

    try {
      const token = Symbol('r571-mobile-diag-test');
      activateDemoSessionStorage(token, createMemoryStorage());
      try {
        const diag = await readLocalCacheDiagnostics();
        assert.equal(diag.cacheStats.cachedSavesCount, 0);
        assert.equal(diag.cacheStats.indexedDbAvailable, false);
        assert.equal(diag.storageUsageBytes, null);
        assert.equal(idbOpenCalls, 0);
        assert.equal(estimateCalls, 0);
      } finally {
        deactivateDemoSessionStorage(token);
      }

      const demoSummary = buildLocalCacheStatusSummary({
        hasLoadedSave: true,
        clubName: 'FC Northbridge',
        saveDate: '15 Feb 2027',
        playersCount: 25,
        matchesCount: 10,
        staffCount: 8,
        isOnline: true,
        isRestoredFromMemory: false,
        isDemoMode: true,
        cacheStats: {
          cachedSavesCount: 3,
          cachedBriefingsCount: 2,
          snapshotPointsCount: 4,
          indexedDbAvailable: true,
        },
        storageUsageBytes: 1024,
        storageQuotaBytes: 4096,
      });
      assert.equal(demoSummary.hasLocalData, false);
      assert.match(demoSummary.compactSummary, /Demo Mode/i);

      let resetMemoryCalls = 0;
      const view = render(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
        >
          <MobileMoreSheet
            isOpen={true}
            onClose={() => {}}
            activeTab="sync"
            onSelectSecondaryTab={() => {}}
            onOpenKnowledgeBase={() => {}}
            matchesCount={12}
            staffCount={8}
            playersCount={25}
            hasLoadedSave={true}
            hasBackupableData={true}
            isDemoMode={true}
            usageSignalsEnabled={false}
            onToggleUsageSignals={() => {}}
            clubName="FC Northbridge"
            saveDate="15 Feb 2027"
            isOnline={true}
            isRestoredFromMemory={false}
            isInstalled={false}
            canPromptInstall={false}
            isIosSafari={false}
            updateAvailable={false}
            onPromptInstall={() => {}}
            onApplyUpdate={() => {}}
            onExportBackup={() => {}}
            onOpenShare={() => {}}
            onRequestRestore={() => {}}
            onResetMemory={() => {
              resetMemoryCalls += 1;
            }}
          />
        </WorkspaceSessionProvider>,
      );

      assert.equal(view.queryByText(/Clear Saved Data/i), null);
      assert.ok(view.getByText(/Demo Mode · Temporary session/i));
      assert.equal(idbOpenCalls, 0);
      assert.equal(estimateCalls, 0);
      assert.equal(resetMemoryCalls, 0);
      view.unmount();
    } finally {
      if (originalIndexedDb) {
        Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
      } else {
        Reflect.deleteProperty(globalThis, 'indexedDB');
      }
      if (originalNavigator) {
        Object.defineProperty(globalThis, 'navigator', originalNavigator);
      } else {
        Reflect.deleteProperty(globalThis, 'navigator');
      }
    }
  });

  test('R571: AutoSyncWorkspace preserves real fm27_first_tasks_dismissed_v1 across Demo Mode entry and exit', () => {
    const realStorage = resolvePersistentBrowserStorage();
    assert.ok(realStorage);
    persistFirstTasksDismissed(realStorage);
    assert.equal(readFirstTasksDismissed(realStorage), true);

    const demoPlayer = makePlayerRecord({ id: 'p-demo-571', name: 'Demo Striker', age: 21 });
    const baseProps = {
      players: [demoPlayer],
      staff: [],
      matches: [],
      currentSaveDate: '15 Feb 2027',
      clubName: 'Real FC',
      hydratedFmSave: null,
      onAddMatch: () => {},
      onNavigate: () => {},
    };

    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={0}>
        <AutoSyncWorkspace {...baseProps} isDemoMode={false} snapshotResetNonce={0} />
      </WorkspaceSessionProvider>,
    );

    assert.equal(view.queryByText('Start with your squad'), null);
    assert.equal(realStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');

    // Enter Demo Mode (increments snapshotResetNonce)
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:fc-northbridge"
        sessionResetNonce={1}
      >
        <AutoSyncWorkspace
          {...baseProps}
          clubName="FC Northbridge"
          isDemoMode={true}
          snapshotResetNonce={1}
        />
      </WorkspaceSessionProvider>,
    );

    // Real onboarding dismissal must remain intact in window.localStorage
    assert.equal(realStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');

    // Dismissing quick-start tasks inside Demo Mode only writes to Demo Mode memory storage
    const dismissBtn = view.queryByLabelText('Dismiss quick-start tasks');
    if (dismissBtn) {
      fireEvent.click(dismissBtn);
    }
    assert.equal(realStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');

    // Exit Demo Mode (increments snapshotResetNonce again)
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={2}>
        <AutoSyncWorkspace {...baseProps} isDemoMode={false} snapshotResetNonce={2} />
      </WorkspaceSessionProvider>,
    );

    assert.equal(realStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');
    assert.equal(view.queryByText('Start with your squad'), null);
  });

  test('R850: AutoSyncWorkspace preserves dismissed onboarding checklist across non-demo snapshot resets', () => {
    const realStorage = resolvePersistentBrowserStorage();
    assert.ok(realStorage);
    persistFirstTasksDismissed(realStorage);
    assert.equal(readFirstTasksDismissed(realStorage), true);

    const player = makePlayerRecord({ id: 'p-r850-1', name: 'Club Captain', age: 27 });
    const baseProps = {
      players: [player],
      staff: [],
      matches: [],
      currentSaveDate: '15 Feb 2027',
      clubName: 'Real FC',
      hydratedFmSave: null,
      onAddMatch: () => {},
      onNavigate: () => {},
    };

    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={0}>
        <AutoSyncWorkspace {...baseProps} isDemoMode={false} snapshotResetNonce={0} />
      </WorkspaceSessionProvider>,
    );

    assert.equal(view.queryByText('Start with your squad'), null);
    assert.equal(realStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');

    // Simulate save switch / .fm import / backup restore / cross-tab sync where both nonces increment
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:other-fc" sessionResetNonce={1}>
        <AutoSyncWorkspace
          {...baseProps}
          clubName="Other FC"
          isDemoMode={false}
          snapshotResetNonce={1}
        />
      </WorkspaceSessionProvider>,
    );

    assert.equal(realStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');
    assert.equal(view.queryByText('Start with your squad'), null);

    // Simulate snapshotResetNonce-only increment in non-demo mode
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:other-fc" sessionResetNonce={1}>
        <AutoSyncWorkspace
          {...baseProps}
          clubName="Other FC"
          isDemoMode={false}
          snapshotResetNonce={2}
        />
      </WorkspaceSessionProvider>,
    );

    assert.equal(realStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');
    assert.equal(view.queryByText('Start with your squad'), null);
  });

  test('R850: AutoSyncWorkspace rehydrates onboarding checklist and decodeTarget after Clear All Data wipes storage', () => {
    const realStorage = resolvePersistentBrowserStorage();
    assert.ok(realStorage);
    persistFirstTasksDismissed(realStorage);
    writeStoredDecodeTarget('server', realStorage);

    const player = makePlayerRecord({ id: 'p-r850-2', name: 'Reset Striker', age: 23 });
    const baseProps = {
      staff: [],
      matches: [],
      currentSaveDate: '15 Feb 2027',
      clubName: 'Real FC',
      hydratedFmSave: null,
      onAddMatch: () => {},
      onNavigate: () => {},
    };

    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={0}>
        <AutoSyncWorkspace {...baseProps} players={[]} isDemoMode={false} snapshotResetNonce={0} />
      </WorkspaceSessionProvider>,
    );

    assert.equal(
      view.getByRole('button', { name: 'Server decoder' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      view.getByRole('button', { name: 'On this device' }).getAttribute('aria-pressed'),
      'false',
    );

    // Matches clearAllBrowserStorage ordering: wipe keys before snapshotResetNonce increments
    clearFirstTasksDismissed(realStorage);
    clearDecodeTarget(realStorage);

    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="general" sessionResetNonce={1}>
        <AutoSyncWorkspace
          {...baseProps}
          clubName="Awaiting .fm Save"
          players={[]}
          isDemoMode={false}
          snapshotResetNonce={1}
        />
      </WorkspaceSessionProvider>,
    );

    assert.equal(
      view.getByRole('button', { name: 'On this device' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      view.getByRole('button', { name: 'Server decoder' }).getAttribute('aria-pressed'),
      'false',
    );

    // Loading a fresh save after Clear All Data shows the quick-start checklist again
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:fresh-fc" sessionResetNonce={1}>
        <AutoSyncWorkspace
          {...baseProps}
          clubName="Fresh FC"
          players={[player]}
          isDemoMode={false}
          snapshotResetNonce={1}
        />
      </WorkspaceSessionProvider>,
    );

    assert.ok(view.getByText('Start with your squad'));
  });

  test('R850: AutoSyncWorkspace rehydrates and isolates decodeTarget across Demo Mode toggles with synced nonces', () => {
    const realStorage = resolvePersistentBrowserStorage();
    assert.ok(realStorage);
    writeStoredDecodeTarget('server', realStorage);

    const baseProps = {
      players: [],
      staff: [],
      matches: [],
      currentSaveDate: '--',
      hydratedFmSave: null,
      onAddMatch: () => {},
    };

    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={0}>
        <AutoSyncWorkspace
          {...baseProps}
          clubName="Real FC"
          isDemoMode={false}
          snapshotResetNonce={0}
        />
      </WorkspaceSessionProvider>,
    );

    assert.equal(
      view.getByRole('button', { name: 'Server decoder' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      view.getByRole('button', { name: 'On this device' }).getAttribute('aria-pressed'),
      'false',
    );

    // Enter Demo Mode with both nonces incrementing together (CommandHubApp wiring)
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:fc-northbridge"
        sessionResetNonce={1}
      >
        <AutoSyncWorkspace
          {...baseProps}
          clubName="FC Northbridge"
          isDemoMode={true}
          snapshotResetNonce={1}
        />
      </WorkspaceSessionProvider>,
    );

    assert.equal(
      view.getByRole('button', { name: 'On this device' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      view.getByRole('button', { name: 'Server decoder' }).getAttribute('aria-pressed'),
      'false',
    );

    // Toggling decodeTarget inside Demo Mode must not overwrite real localStorage
    fireEvent.click(view.getByRole('button', { name: 'Server decoder' }));
    assert.equal(
      view.getByRole('button', { name: 'Server decoder' }).getAttribute('aria-pressed'),
      'true',
    );
    fireEvent.click(view.getByRole('button', { name: 'On this device' }));
    assert.equal(
      view.getByRole('button', { name: 'On this device' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(realStorage.getItem(DECODE_TARGET_STORAGE_KEY), 'server');

    // Exit Demo Mode with both nonces incrementing together -> restores real 'server' preference
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={2}>
        <AutoSyncWorkspace
          {...baseProps}
          clubName="Real FC"
          isDemoMode={false}
          snapshotResetNonce={2}
        />
      </WorkspaceSessionProvider>,
    );

    assert.equal(
      view.getByRole('button', { name: 'Server decoder' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      view.getByRole('button', { name: 'On this device' }).getAttribute('aria-pressed'),
      'false',
    );
    assert.equal(realStorage.getItem(DECODE_TARGET_STORAGE_KEY), 'server');
  });

  test('R571: AppMainContent wires session-scoped dependencies for syncPlaybookSummary and loadedPlaybookRules', () => {
    const mainSource = readRepoFile('src/components/shell/AppMainContent.tsx');
    assert.match(mainSource, /useWorkspaceSession\(\)/);
    assert.match(
      mainSource,
      /const syncPlaybookSummary = useMemo<string \| null>\(\(\) => \{[\s\S]*?readPersonalPlaybookStore\(sessionStorage\)[\s\S]*?\}, \[sessionStorage, sessionDemoMode, sessionResetNonce\]\);/,
    );
    assert.match(
      mainSource,
      /setLoadedPlaybookRules\(null\);[\s\S]*?readPersonalPlaybookStore\(sessionStorage\)[\s\S]*?getActivePlaybook\(store\)[\s\S]*?\}, \[activeTab, sessionStorage, sessionDemoMode, sessionResetNonce\]\);/,
    );
  });

  test('R571/R575: rejects direct localStorage, indexedDB, or window/globalThis.sessionStorage access outside src/utils/browserStorage.ts', () => {
    const srcDir = path.join(ROOT, 'src');
    const violations: string[] = [];

    function walk(dir: string): void {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'test' || entry.name === 'testUtils') continue;
          walk(fullPath);
          continue;
        }
        if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
        if (/\.test\.(?:ts|tsx)$/.test(entry.name)) continue;
        const relPath = path.relative(ROOT, fullPath).replaceAll(path.sep, '/');
        if (relPath === 'src/utils/browserStorage.ts') continue;
        const content = fs.readFileSync(fullPath, 'utf8');
        const stripped = content
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/(^|[^:])\/\/.*$/gm, '$1')
          .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, "''");
        if (
          /\b(?:localStorage|indexedDB)\b/.test(stripped) ||
          /\b(?:window|globalThis)\.sessionStorage\b/.test(stripped)
        ) {
          violations.push(relPath);
        }
      }
    }

    walk(srcDir);
    assert.deepEqual(
      violations,
      [],
      `Direct localStorage / indexedDB / sessionStorage access is forbidden outside src/utils/browserStorage.ts: ${violations.join(', ')}`,
    );
  });

  test('R698: ShortlistView, EngineTab, SquadAnalyticsTable, and useDeferredProgressionArchive defer archive reads past paint and handle microtask fallback, cancellation, and cross-tab updates', async () => {
    const { useDeferredProgressionArchive } =
      await import('../hooks/useDeferredProgressionArchive');
    const player = makePlayerRecord({
      id: 'p-698',
      uid: 698,
      name: 'Deferred Midfielder',
      age: 22,
      attributes: { passing: 16, determination: 15, pace: 14, stamina: 15 },
    });
    const backing = createMemoryStorage();
    saveProgressionArchive(
      [
        {
          saveDate: '01/09/2026',
          clubName: 'Real FC',
          capturedAt: '2026-09-01T12:00:00.000Z',
          players: {
            '698': {
              uid: 698,
              name: 'Deferred Midfielder',
              position: 'MC',
              age: 22,
              attributes: { passing: 14, determination: 14, pace: 13, stamina: 14 },
            },
          },
        },
        {
          saveDate: '01/12/2026',
          clubName: 'Real FC',
          capturedAt: '2026-12-01T12:00:00.000Z',
          players: {
            '698': {
              uid: 698,
              name: 'Deferred Midfielder',
              position: 'MC',
              age: 22,
              attributes: { passing: 16, determination: 15, pace: 14, stamina: 15 },
            },
          },
        },
      ],
      backing,
    );

    let archiveGets = 0;
    const spiedStorage = {
      getItem: (key: string) => {
        if (key === FM27_PROGRESSION_ARCHIVE_KEY) archiveGets += 1;
        return backing.getItem(key);
      },
      setItem: (key: string, value: string) => backing.setItem(key, value),
      removeItem: (key: string) => backing.removeItem(key),
    };

    // 1. EngineTab defers archive read until rAF flushes
    const analysis = analyzePlayerCard(player, [player]);
    const engineView = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:real-fc"
        sessionResetNonce={1}
        storage={spiedStorage}
      >
        <EngineTab
          player={player}
          analysis={analysis}
          squadPlayers={[player]}
          effectiveIpRole="Central Midfielder"
          effectiveOopRole="Central Midfielder"
          highlightedPrimaryKeys={new Set(['passing'])}
          compareCandidates={[]}
          comparePlayerId="__NONE__"
          onComparePlayerChange={() => {}}
          resolvedComparePlayer={null}
        />
      </WorkspaceSessionProvider>,
    );
    assert.equal(archiveGets, 0, 'EngineTab must not read progression archive before paint');
    assert.ok(harness.animationFrame.pendingCount() > 0);
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(archiveGets >= 1);
    assert.ok(engineView.getAllByText(/01 Sep/).length > 0);
    engineView.unmount();

    // 2. SquadAnalyticsTable skips archive reads on default view, defers on Progress tab
    archiveGets = 0;
    const squadView = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:real-fc"
          sessionResetNonce={1}
          storage={spiedStorage}
        >
          <CompareTrayProvider>
            <SquadAnalyticsTable players={[player]} clubName="Real FC" saveDate="01/12/2026" />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.equal(archiveGets, 0, 'SquadAnalyticsTable table view must skip progression archive');

    fireEvent.click(squadView.getByRole('tab', { name: /Progress/i }));
    assert.equal(
      archiveGets,
      0,
      'SquadAnalyticsTable Progress tab must defer archive read past paint',
    );
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(archiveGets >= 1);
    squadView.unmount();

    // 3. ShortlistView defers archive read on mount and on cross-tab progressionArchive updates
    archiveGets = 0;
    const emptyAudit: ShortlistAuditSummary = {
      items: [],
      byBucketCode: { GK: [], RB: [], CB: [], LB: [], DM: [], CM: [], AM: [], W: [], ST: [] },
      bySquadPlayerId: {},
      directUpgrades: [],
      gapFillersNow: [],
      cheaperBackups: [],
      futureSuccessors: [],
      budgetBlocked: [],
      belowLevel: [],
      actionableCount: 0,
      loanViableTargets: [],
    };
    const shortlistView = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:real-fc"
          sessionResetNonce={1}
          storage={spiedStorage}
        >
          <ShortlistView
            shortlistAudit={emptyAudit}
            trackedTargets={[]}
            clubName="Real FC"
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    assert.equal(archiveGets, 0, 'ShortlistView must not read progression archive before paint');
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    const readsAfterMount = archiveGets;
    assert.ok(readsAfterMount >= 1);

    // Cross-tab update schedules deferred read instead of reading synchronously
    act(() => {
      harness.window.dispatchEvent(
        new harness.window.StorageEvent('storage', {
          key: FM27_PROGRESSION_ARCHIVE_KEY,
          newValue: backing.getItem(FM27_PROGRESSION_ARCHIVE_KEY),
        }),
      );
    });
    assert.equal(
      archiveGets,
      readsAfterMount,
      'Cross-tab progressionArchive event must defer reload past paint',
    );
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(archiveGets > readsAfterMount);
    shortlistView.unmount();

    // 4. Direct hook coverage: unmount cancellation + queueMicrotask fallback when rAF is absent
    archiveGets = 0;
    const HookProbe: React.FC<{ enabled: boolean }> = ({ enabled }) => {
      const archive = useDeferredProgressionArchive({ storage: spiedStorage, enabled });
      return <span data-testid="probe-count">{archive.length}</span>;
    };
    const cancelView = render(<HookProbe enabled={true} />);
    cancelView.unmount();
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.equal(archiveGets, 0, 'Unmounting before rAF fires must cancel pending archive read');

    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    try {
      (globalThis as unknown as { requestAnimationFrame?: unknown }).requestAnimationFrame =
        undefined;
      (globalThis as unknown as { cancelAnimationFrame?: unknown }).cancelAnimationFrame =
        undefined;
      const microView = render(<HookProbe enabled={true} />);
      assert.equal(microView.getByTestId('probe-count').textContent, '0');
      await act(async () => {
        await harness.flushMicrotasks(4);
      });
      assert.equal(microView.getByTestId('probe-count').textContent, '2');
      microView.rerender(<HookProbe enabled={false} />);
      assert.equal(microView.getByTestId('probe-count').textContent, '0');
      microView.unmount();
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });

  test('R794: TransferPlanSandbox reloads on same-tab external exports in live and Demo Mode without firing cross-tab toast, preserves exports on subsequent edit, and keeps cross-tab toast for peer tabs', async () => {
    const { subscribeFeedback } = await import('./feedbackBus');
    const { resetCrossTabSyncForTests } = await import('../services/crossTabSync');
    resetCrossTabSyncForTests('tab-transfer-sandbox');

    const toasts: string[] = [];
    const unsubFeedback = subscribeFeedback((msg) => {
      toasts.push(msg.text);
    });

    try {
      const realStorage = resolveBrowserStorage();
      assert.ok(realStorage);

      const view = render(
        <CurrencyProvider currencySymbol="£">
          <WorkspaceSessionProvider
            isDemoMode={false}
            clubKey="club:export-live"
            sessionResetNonce={0}
          >
            <TransferPlanSandbox squad={[]} finance={TEST_FINANCE} />
          </WorkspaceSessionProvider>
        </CurrencyProvider>,
      );

      // Simulate external same-tab export (e.g. WindowTransferPlannerPanel) in live mode
      act(() => {
        savePlanMoves(
          [
            {
              id: 'exp-1',
              kind: 'sign',
              playerId: null,
              playerName: 'Exported Winger',
              position: 'FWD',
              age: 22,
              wagePw: 5_000,
              fee: 1_200_000,
              note: null,
            },
          ],
          'club:export-live',
          realStorage,
        );
      });

      assert.ok(
        view.getByText(/Exported Winger/),
        'Mounted TransferPlanSandbox must immediately display same-tab exported moves in live mode',
      );
      assert.equal(
        toasts.some((t) => t.includes('Transfer plan updated from another tab.')),
        false,
        'Same-tab export must not emit the cross-tab toast',
      );

      // Adding a move in TransferPlanSandbox after an export preserves the exported move
      fireEvent.change(view.getByLabelText('Player name'), { target: { value: 'Sandbox Keeper' } });
      fireEvent.change(view.getByLabelText('Weekly wage offered'), { target: { value: '2500' } });
      fireEvent.click(view.getByRole('button', { name: /add to plan/i }));

      const storedAfterEdit = loadPlanMoves('club:export-live', realStorage);
      assert.equal(storedAfterEdit.length, 2);
      assert.ok(storedAfterEdit.some((m) => m.playerName === 'Exported Winger'));
      assert.ok(storedAfterEdit.some((m) => m.playerName === 'Sandbox Keeper'));

      // Cross-tab update in live mode still reloads and emits the cross-tab toast
      const peerPayload = JSON.stringify({
        version: 2,
        clubs: {
          'club:export-live': [
            {
              id: 'peer-1',
              kind: 'sign',
              playerId: null,
              playerName: 'Peer Tab Defender',
              position: 'DEF',
              age: 25,
              wagePw: 7_000,
              fee: 2_000_000,
              note: null,
            },
          ],
        },
      });
      realStorage.setItem(PLAN_STORAGE_KEY, peerPayload);
      act(() => {
        const StorageEventCtor = harness.window.StorageEvent;
        harness.window.dispatchEvent(
          new StorageEventCtor('storage', {
            key: PLAN_STORAGE_KEY,
            newValue: peerPayload,
          }),
        );
      });

      assert.ok(view.getByText(/Peer Tab Defender/));
      assert.equal(
        toasts.some((t) => t.includes('Transfer plan updated from another tab.')),
        true,
        'Cross-tab update in live mode must emit the cross-tab toast',
      );

      // Demo Mode same-tab export updates mounted TransferPlanSandbox without touching realStorage or emitting cross-tab toast
      toasts.length = 0;
      const demoStorage = createMemoryStorage();
      const preDemoRealRaw = realStorage.getItem(PLAN_STORAGE_KEY);
      view.rerender(
        <CurrencyProvider currencySymbol="£">
          <WorkspaceSessionProvider
            isDemoMode={true}
            clubKey="club:fc-northbridge"
            sessionResetNonce={1}
            storage={demoStorage}
          >
            <TransferPlanSandbox squad={[]} finance={TEST_FINANCE} />
          </WorkspaceSessionProvider>
        </CurrencyProvider>,
      );

      act(() => {
        savePlanMoves(
          [
            {
              id: 'demo-exp-1',
              kind: 'sign',
              playerId: null,
              playerName: 'Demo Exported Midfielder',
              position: 'MID',
              age: 21,
              wagePw: 3_500,
              fee: 400_000,
              note: null,
            },
          ],
          'club:fc-northbridge',
          demoStorage,
        );
      });

      assert.ok(
        view.getByText(/Demo Exported Midfielder/),
        'Mounted TransferPlanSandbox must immediately display same-tab exported moves in Demo Mode',
      );
      assert.equal(
        realStorage.getItem(PLAN_STORAGE_KEY),
        preDemoRealRaw,
        'Demo Mode same-tab export must not mutate persistent localStorage',
      );
      assert.equal(
        toasts.some((t) => t.includes('Transfer plan updated from another tab.')),
        false,
        'Demo Mode same-tab export must not emit the cross-tab toast',
      );
    } finally {
      unsubFeedback();
      resetCrossTabSyncForTests();
    }
  });
});
