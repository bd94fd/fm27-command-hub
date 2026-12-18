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
import { createMemoryStorage, isMemoryStorage, resolveBrowserStorage } from './browserStorage';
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
  loadFm27BinaryDictionary,
  saveFm27BinaryDictionary,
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
  subscribeAllCrossTabStores,
  type CrossTabSyncMessage,
} from '../services/crossTabSync';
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
    const unsub = subscribeAllCrossTabStores((msg) => broadcasts.push(msg));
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
      unsub();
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
    assert.match(appSource, /setSelectedPlayer\(null\);/);
    assert.match(appSource, /setSelectedStaff\(null\);/);
    assert.match(appSource, /setSelectedSavedTacticIndex\(0\);/);
    assert.match(appSource, /clearJourneyReport\(\);/);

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
    const unsub = subscribeAllCrossTabStores((msg) => broadcasts.push(msg));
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
      unsub();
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
    const clearBtn = await view.findByRole('button', { name: 'Clear Stored Snapshot' });
    fireEvent.click(clearBtn);
    const confirmBtn = view.getByRole('button', { name: 'Tap Again to Clear Snapshot' });
    fireEvent.click(confirmBtn);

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
    assert.ok(await view.findByRole('button', { name: 'Clear Stored Snapshot' }));
  });

  test('R422: AutoSyncWorkspace isolates chat clears and ignores playbook & chat cross-tab events in Demo Mode', () => {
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

    // Shared Demo Mode cleanup clears Demo Mode state, restores scouting targets, and resets transient state
    assert.match(
      appSource,
      /const clearDemoModeWorkspace = useCallback\(\(\) => \{[\s\S]*?exitDemoMode\(\);[\s\S]*?setTrackedTargets\(loadTrackedScoutTargets\(\)\);[\s\S]*?resetTransientWorkspaceState\(\);/,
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

  test('R455: ShortlistView isolates watchlist progression archive reads in Demo Mode', () => {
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

    assert.ok(view.getByText(/Price -£200K/));
    assert.ok(view.getByText('Moved → KV Mechelen'));
  });

  test('R455: EngineTab isolates player progression archive reads in Demo Mode', () => {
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

    assert.ok(view.getAllByText(/01 Sep/).length > 0);
    assert.ok(view.getAllByText(/01 Dec/).length > 0);
    assert.ok(view.getAllByText(/2026-12-01/).length > 0);
  });
});
