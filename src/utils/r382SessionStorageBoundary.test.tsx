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
import { PLAN_STORAGE_KEY, loadPlanMoves, savePlanMoves } from '../services/transferPlan';
import {
  CONTRACT_PLAN_STORAGE_KEY,
  readContractPlan,
  writeContractDecision,
} from '../services/contractPlan';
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
});
