/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Component interaction & accessibility tests for R766 Window Transfer Planner
 * and its integration inside TransferDecisionsView.
 */

import test, { afterEach, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type {
  PlayerTransferAdvice,
  PositionBucketCode,
  PositionalSigningNeed,
} from '../../utils/transferAudit';
import type { SquadAudit } from './recruitmentTypes';
import { buildTransferDecisionsSummary } from '../../utils/transferDecisionsQueues';
import { buildContractExpiryCentre } from '../../utils/contractExpiryCentre';
import { createMemoryStorage, type StorageLike } from '../../utils/browserStorage';
import { resetCrossTabSyncForTests } from '../../services/crossTabSync';
import { PLAN_STORAGE_KEY, loadPlanMoves, savePlanMoves } from '../../services/transferPlan';
import { buildPlanImpact } from '../../utils/transferPlan';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../../utils/feedbackBus';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import { CurrencyProvider } from '../../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import { TransferDecisionsView } from './TransferDecisionsView';
import { WindowTransferPlannerPanel } from './WindowTransferPlannerPanel';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 5,
    name: 'Senior CB',
    position: 'D (C)',
    apps: '22',
    minutes: 1900,
    rating: 7.1,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.07,
    assists: 1,
    xA: 0.5,
    xAPer90: 0.02,
    drbPer90: 0.4,
    prPassesPer90: 4.5,
    hdrPct: 71,
    intPer90: 1.9,
    tckPct: 80,
    personality: 'Professional',
    age: 31,
    ability: 3.5,
    potential: 3.5,
    potentialUncertain: false,
    expires: '2029-06-30',
    contractExpiryMonths: 30,
    nation: 'England',
    wagePw: 22_000,
    marketValue: 4_200_000,
    marketValueState: 'ok',
    status: 'Starter',
    attributes: { tackling: 15, marking: 15, positioning: 14 },
    ipRole: 'Ball-Playing Defender',
    oopRole: 'Stopper',
    notes: '',
    ...overrides,
  };
}

function makeNeed(
  code: PositionBucketCode,
  overrides: Partial<PositionalSigningNeed> = {},
): PositionalSigningNeed {
  return {
    code,
    label: code,
    currentCount: 2,
    effectiveReadyCount: 2,
    totalWithCoverCount: 2,
    idealMin: 2,
    idealMax: 3,
    status: 'Balanced',
    hasSuccessionGap: false,
    seniorPrimaryPlayers: [makePlayer({ id: `starter-${code}`, position: code })],
    secondaryCoverPlayers: [],
    firstTeamReadyYouthPlayers: [],
    academyProspectPlayers: [],
    youthReservePlayers: [],
    onLoanPlayers: [],
    players: [],
    scoutProfile: '',
    ...overrides,
  };
}

function makeTargetAdvice(
  name: string,
  bucketCode: PositionBucketCode,
  options: {
    uid: number;
    age: number;
    dealRoute: ShortlistTargetAdvice['budget']['dealRoute'];
    estimatedFee: number;
    expectedWagePw: number;
    ipRoleFitPct: number;
    dnaFitPct: number | null;
    priorityScore: number;
  },
): ShortlistTargetAdvice {
  const target: RecruitmentTarget = {
    uid: options.uid,
    name,
    currentClub: 'Scouted FC',
    primaryPosition: bucketCode,
    age: options.age,
    nationality: 'England',
    currentWagePw: options.expectedWagePw,
    demandedWageEur: 0,
    contractExpiryMonths: 18,
    transferValue: options.estimatedFee,
    isFreeAgent: options.dealRoute === 'free_agent',
    attributes: { pace: 14, tackling: 15 },
  };
  return {
    target,
    syntheticPlayer: makePlayer({ id: `t-${options.uid}`, name, age: options.age }),
    bucketCode,
    exactSlot: bucketCode as ShortlistTargetAdvice['exactSlot'],
    tier: 'fills_gap_now',
    tierLabel: 'Fills Gap Now',
    badgeTone: 'sky',
    priorityScore: options.priorityScore,
    isActionable: true,
    bestIpRole: 'Central Defender',
    bestOopRole: 'Stopper',
    ipRoleFitPct: options.ipRoleFitPct,
    oopRoleFitPct: options.ipRoleFitPct - 2,
    dnaFitPct: options.dnaFitPct,
    archetypeName: 'Composed Defender',
    archetypeScore: 78,
    targetIncumbent: null,
    incumbentRoleLabel: null,
    comparison: null,
    footballDelta: 5,
    budget: {
      passesBudgetGate: true,
      dealRoute: options.dealRoute,
      estimatedFee: options.estimatedFee,
      feeLabel: '',
      expectedWagePw: options.expectedWagePw,
      netWeeklyWageDelta: options.expectedWagePw,
      budgetSummary: '',
      whenViableNote: null,
    },
    character: {
      modifier: 2,
      personalityLabel: 'Professional',
      positiveSignals: [],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: '',
    howFitsNow: '',
    howFitsFuture: '',
    whyUpgradeOrHold: '',
    dealStructureAdvice: '',
  };
}

describe('R797 WindowTransferPlannerPanel telemetry', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('R797: emits all 4 Window Transfer Planner events and reports storage_write_failed once on export failure', async () => {
    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r797_planner_panel_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
      },
    );

    const memoryStorage = createMemoryStorage();
    const audit = {
      clubProfile: {
        balanceNum: 6_000_000,
        balanceLabel: '£6M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 140_000,
        wageHeadroomWeekly: 40_000,
        wageComplianceSeverity: 'healthy',
        wageComplianceLabel: '£100k/wk / £140k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 4_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: [
        {
          player: makePlayer({
            id: 'exit-1',
            name: 'Surplus Mid',
            age: 30,
            position: 'MC',
            wagePw: 12_000,
            marketValue: 1_500_000,
            marketValueState: 'ok',
          }),
          verdict: 'Sell / Transfer List' as const,
          priority: 'High' as const,
          monthsLeft: 18,
          headline: '',
          rationale: 'Surplus',
          recommendedMove: '',
          tags: [],
        } as unknown as PlayerTransferAdvice,
      ],
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Affordable Striker', 'ST', {
          uid: 901,
          age: 22,
          dealRoute: 'cash_fee',
          estimatedFee: 1_500_000,
          expectedWagePw: 10_000,
          ipRoleFitPct: 84,
          dnaFitPct: 80,
          priorityScore: 88,
        }),
        makeTargetAdvice('Backup Striker', 'ST', {
          uid: 902,
          age: 24,
          dealRoute: 'loan_option',
          estimatedFee: 0,
          expectedWagePw: 6_000,
          ipRoleFitPct: 80,
          dnaFitPct: 78,
          priorityScore: 82,
        }),
      ],
    };

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:telemetry"
        sessionResetNonce={1}
        storage={memoryStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={audit.playerAdvice}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // 1. Auto-build
    fireEvent.click(view.getByTestId('window-plan-auto-build-btn'));
    // 2. Pick alternative
    fireEvent.click(view.getByTestId('window-plan-swap-btn-ST'));
    fireEvent.click(view.getByTestId('window-plan-pick-ST-1'));
    // 3. Toggle suggested exits
    fireEvent.click(view.getByTestId('window-plan-sales-toggle'));
    // 4. Export to sandbox (succeeds)
    fireEvent.click(view.getByTestId('window-plan-export-btn'));

    assert.deepEqual(
      capturedEvents.map((e) => e.event),
      [
        'window_transfer_plan_auto_built',
        'window_transfer_plan_alternative_picked',
        'window_transfer_plan_exits_toggled',
        'window_transfer_plan_exported',
      ],
    );
    assert.equal(capturedEvents[0].properties?.filled_slot_count, 1);
    assert.equal(capturedEvents[0].properties?.total_slot_count, 1);
    assert.equal(capturedEvents[0].properties?.had_overrides, false);

    assert.equal(capturedEvents[1].properties?.position_bucket, 'ST');
    assert.equal(capturedEvents[1].properties?.budget_status, 'on_track');

    assert.equal(capturedEvents[2].properties?.enabled, true);
    assert.equal(capturedEvents[2].properties?.suggested_exit_count, 1);
    assert.equal(capturedEvents[2].properties?.included_exit_count, 1);
    assert.equal(capturedEvents[2].properties?.action, 'include');
    assert.equal(capturedEvents[2].properties?.scope, 'all');

    assert.equal(capturedEvents[3].properties?.move_count, 2);
    assert.equal(capturedEvents[3].properties?.filled_slot_count, 1);
    assert.equal(capturedEvents[3].properties?.included_exit_count, 1);
    assert.equal(capturedEvents[3].properties?.is_demo_mode, false);

    // 5. Storage failure reports storage_write_failed once (from transferPlan.ts) and does not emit exported
    capturedEvents.length = 0;
    const throwingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:telemetry"
        sessionResetNonce={2}
        storage={throwingStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={audit.playerAdvice}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(view.getByTestId('window-plan-export-btn'));
    assert.equal(capturedEvents.length, 1);
    assert.equal(capturedEvents[0].event, 'storage_write_failed');
    assert.equal(capturedEvents[0].properties?.store, 'transfer_plan');
    assert.equal(capturedEvents[0].properties?.operation, 'put');
  });
});

describe('WindowTransferPlannerPanel inside TransferDecisionsView (R766)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(async () => {
    await act(async () => {
      await harness.flushMicrotasks(4);
    });
    harness.cleanup();
  });

  test('renders prioritized slots, swaps alternatives inline, toggles suggested exits, exports via savePlanMoves, and preserves all 5 queues', () => {
    const memoryStorage = createMemoryStorage();
    const surplusPlayer = makePlayer({
      id: 'surplus-1',
      name: 'Surplus Midfielder',
      position: 'MC',
      wagePw: 18_000,
      marketValue: 4_200_000,
      marketValueState: 'ok',
    });

    const moveOnAdvice = {
      player: surplusPlayer,
      verdict: 'Sell / Transfer List' as const,
      priority: 'High' as const,
      monthsLeft: 18,
      headline: '',
      rationale: '',
      recommendedMove: '',
      tags: [],
    } as unknown as PlayerTransferAdvice;

    const audit = {
      clubProfile: {
        balanceNum: 20_000_000,
        balanceLabel: '£20M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 142_000,
        wageHeadroomWeekly: 42_000,
        wageComplianceSeverity: 'safe',
        wageComplianceLabel: '£100k/wk / £142k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 14_500_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('LB', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
        makeNeed('CB', { hasSuccessionGap: true }),
      ],
      playerAdvice: [moveOnAdvice],
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;

    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [moveOnAdvice],
      audit,
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      thinPositions: [audit.positionalNeeds[0]],
      successionGapPositions: [audit.positionalNeeds[1]],
    });

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      LB: [
        makeTargetAdvice('Lukas Meier', 'LB', {
          uid: 101,
          age: 23,
          dealRoute: 'free_agent',
          estimatedFee: 0,
          expectedWagePw: 14_000,
          ipRoleFitPct: 82,
          dnaFitPct: 79,
          priorityScore: 90,
        }),
      ],
      CB: [
        makeTargetAdvice('Tomas Silva', 'CB', {
          uid: 102,
          age: 24,
          dealRoute: 'cash_fee',
          estimatedFee: 6_800_000,
          expectedWagePw: 16_000,
          ipRoleFitPct: 84,
          dnaFitPct: 81,
          priorityScore: 88,
        }),
        makeTargetAdvice('Jonas Lindqvist', 'CB', {
          uid: 103,
          age: 25,
          dealRoute: 'free_agent',
          estimatedFee: 0,
          expectedWagePw: 15_000,
          ipRoleFitPct: 81,
          dnaFitPct: 78,
          priorityScore: 84,
        }),
      ],
    };

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:demo-fc"
        sessionResetNonce={1}
        storage={memoryStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <TransferDecisionsView
            decisions={decisions}
            audit={audit}
            contractCentre={buildContractExpiryCentre({
              players: [],
              staff: [],
              saveDate: '2026-07-01',
              decisions: {},
            })}
            contractHorizonSummary={{
              critical6m: [],
              warning12m: [],
              watch18m: [],
              secure18mPlus: [],
              wageAtRisk12m: 0,
              keyAssetsAtRisk: [],
              projectedWageFreed: 0,
              activeList: [],
            }}
            contractHorizonTier="ALL"
            setContractHorizonTier={() => undefined}
            thinPositions={[audit.positionalNeeds[0]]}
            promoteInternalPositions={[]}
            successionGapPositions={[audit.positionalNeeds[1]]}
            overstockedPositions={[]}
            shortlistByBucketCode={shortlistByBucketCode}
            scoutedTargets={[]}
            onSetContractDecision={() => undefined}
            onClearContractPlan={() => undefined}
            onSelectPlayerById={() => undefined}
            onSelectPlayer={() => undefined}
            onOpenShortlistTarget={() => undefined}
            onJumpToLoanTargets={() => undefined}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // Planner renders collapsed at top of TransferDecisionsView with summary bar
    assert.ok(view.getByTestId('window-transfer-planner'));
    const toggleBtn = view.getByTestId('window-plan-toggle-btn');
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(toggleBtn.getAttribute('aria-controls'), null);
    assert.ok(view.getByTestId('window-plan-summary-bar'));
    assert.equal(
      view.getByTestId('window-plan-filled-summary').textContent,
      '2 squad gaps flagged',
    );
    assert.equal(view.getByTestId('window-plan-budget-status').textContent, 'On Track');
    assert.match(view.getByTestId('window-plan-summary-cash').textContent ?? '', /£14\.50M/);
    assert.match(view.getByTestId('window-plan-summary-wage').textContent ?? '', /£42\.0K\/wk/);
    assert.equal(view.queryByTestId('window-plan-body'), null);

    // All 5 existing collapsible queues remain intact
    assert.ok(view.getByText('Contracts Expiring (≤12m)'));
    assert.ok(view.getByText('Sell-High Timing'));
    assert.ok(view.getByText('Move On & Wage Relief'));
    assert.ok(view.getByText('Loan Decisions'));
    assert.ok(view.getByText('Position Gaps & Succession'));

    // Expand planner via DisclosureButton -> reveals horizontal budget strip and full-width slots
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(toggleBtn.getAttribute('aria-controls'));
    assert.equal(view.queryByTestId('window-plan-summary-bar'), null);
    assert.ok(view.getByTestId('window-plan-body'));
    assert.ok(view.getByTestId('window-plan-budget-rail'));
    assert.ok(view.getByText(/Picked: Lukas Meier/));
    assert.ok(view.getByText(/Picked: Tomas Silva/));
    assert.match(
      view.getByTestId('window-plan-cash-summary').textContent ?? '',
      /£6\.80M spent of £14\.50M/,
    );
    assert.match(
      view.getByTestId('window-plan-route-breakdown').textContent ?? '',
      /1 Free Agent.*0 Pre-Contract.*0 Loan.*1 Cash Fee/,
    );

    // Expand CB alternatives drawer using DisclosureButton
    const swapBtn = view.getByTestId('window-plan-swap-btn-CB');
    assert.equal(swapBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(swapBtn);
    assert.equal(swapBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(swapBtn.getAttribute('aria-controls'));
    assert.ok(view.getByTestId('window-plan-alternatives-CB'));
    assert.ok(view.getByText(/Jonas Lindqvist/));

    // Swap CB pick to Jonas Lindqvist (Free Agent) -> Transfer Cash drops to £0 spent
    fireEvent.click(view.getByTestId('window-plan-pick-CB-1'));
    assert.ok(view.getByText(/Picked: Jonas Lindqvist/));
    assert.match(
      view.getByTestId('window-plan-cash-summary').textContent ?? '',
      /£0 spent of £14\.50M/,
    );

    // Reset via ArmedConfirmButton -> Tomas Silva restored
    const resetGuard = view.getByTestId('window-plan-reset-confirm');
    fireEvent.click(within(resetGuard).getByRole('button', { name: 'Reset to Auto-build' }));
    fireEvent.click(within(resetGuard).getByRole('button', { name: 'Confirm reset' }));
    assert.ok(view.getByText(/Picked: Tomas Silva/));

    // Toggle suggested sales -> starting cash rises from £14.5M to £18.7M
    const salesToggle = view.getByTestId('window-plan-sales-toggle');
    fireEvent.click(salesToggle);
    assert.match(
      view.getByTestId('window-plan-cash-summary').textContent ?? '',
      /£6\.80M spent of £18\.70M/,
    );

    // Export plan to Finance Sandbox via savePlanMoves (Demo Mode isolated memoryStorage)
    fireEvent.click(view.getByTestId('window-plan-export-btn'));
    const statusBanner = view.getByTestId('window-plan-export-status');
    assert.match(
      statusBanner.textContent ?? '',
      /Sent 3 moves to Finance Sandbox \(Demo session\)\./,
    );

    const saved = loadPlanMoves('club:demo-fc', memoryStorage);
    assert.equal(saved.length, 3);
    const impact = buildPlanImpact([surplusPlayer], saved, {
      balance: 20_000_000,
      monthlyNet: 0,
      monthlyBurnRate: 0,
      wagePayrollWeekly: 100_000,
      wageBudgetWeekly: 142_000,
      currencySymbol: '£',
      baselineRunwayMonths: null,
      baselineRunwayLabel: 'Sustainable',
    });
    assert.equal(impact.feeOut, 6_800_000);
    assert.equal(impact.feeIn, 4_200_000);
    assert.equal(impact.wageDeltaWeekly, 12_000); // +14k + 16k - 18k

    // Collapse planner back to summary bar
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(view.queryByTestId('window-plan-body'), null);
    assert.ok(view.getByTestId('window-plan-summary-bar'));
  });

  test('renders clean empty state when no positional needs are flagged', () => {
    const memoryStorage = createMemoryStorage();
    const emptyAudit = {
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [],
      playerAdvice: [],
    } as unknown as SquadAudit;

    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [],
      audit: emptyAudit,
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      thinPositions: [],
      successionGapPositions: [],
    });

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:empty"
        sessionResetNonce={1}
        storage={memoryStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <TransferDecisionsView
            decisions={decisions}
            audit={emptyAudit}
            contractCentre={buildContractExpiryCentre({
              players: [],
              staff: [],
              saveDate: '2026-07-01',
              decisions: {},
            })}
            contractHorizonSummary={{
              critical6m: [],
              warning12m: [],
              watch18m: [],
              secure18mPlus: [],
              wageAtRisk12m: 0,
              keyAssetsAtRisk: [],
              projectedWageFreed: 0,
              activeList: [],
            }}
            contractHorizonTier="ALL"
            setContractHorizonTier={() => undefined}
            thinPositions={[]}
            promoteInternalPositions={[]}
            successionGapPositions={[]}
            overstockedPositions={[]}
            shortlistByBucketCode={{}}
            scoutedTargets={[]}
            onSetContractDecision={() => undefined}
            onClearContractPlan={() => undefined}
            onSelectPlayerById={() => undefined}
            onSelectPlayer={() => undefined}
            onOpenShortlistTarget={() => undefined}
            onJumpToLoanTargets={() => undefined}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    assert.equal(
      view.getByTestId('window-plan-filled-summary').textContent,
      '0 squad gaps flagged',
    );
    fireEvent.click(view.getByTestId('window-plan-toggle-btn'));
    assert.ok(view.getByTestId('window-plan-empty'));
    const exportBtn = view.getByTestId('window-plan-export-btn') as HTMLButtonElement;
    assert.equal(exportBtn.disabled, true);
  });

  test('renders unfilled slot warnings, over-budget status on unaffordable override, and storage write error feedback', () => {
    const throwingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };

    const audit = {
      clubProfile: {
        balanceNum: 2_000_000,
        balanceLabel: '£2M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 108_000,
        wageHeadroomWeekly: 8_000,
        wageComplianceSeverity: 'tight',
        wageComplianceLabel: '£100k/wk / £108k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 1_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
        makeNeed('DM', { hasSuccessionGap: true }),
      ],
      playerAdvice: [],
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;

    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [],
      audit,
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      thinPositions: [audit.positionalNeeds[0]],
      successionGapPositions: [audit.positionalNeeds[1]],
    });

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Noah Kone', 'ST', {
          uid: 801,
          age: 21,
          dealRoute: 'loan_option',
          estimatedFee: 0,
          expectedWagePw: 7_500,
          ipRoleFitPct: 80,
          dnaFitPct: null,
          priorityScore: 80,
        }),
        makeTargetAdvice('Pricey Striker', 'ST', {
          uid: 802,
          age: 24,
          dealRoute: 'cash_fee',
          estimatedFee: 5_000_000,
          expectedWagePw: 15_000,
          ipRoleFitPct: 85,
          dnaFitPct: 82,
          priorityScore: 90,
        }),
      ],
      DM: [
        makeTargetAdvice('Blocked DM', 'DM', {
          uid: 803,
          age: 26,
          dealRoute: 'not_for_sale',
          estimatedFee: 0,
          expectedWagePw: 4_000,
          ipRoleFitPct: 79,
          dnaFitPct: 75,
          priorityScore: 82,
        }),
      ],
    };

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:tight"
        sessionResetNonce={1}
        storage={throwingStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <TransferDecisionsView
            decisions={decisions}
            audit={audit}
            contractCentre={buildContractExpiryCentre({
              players: [],
              staff: [],
              saveDate: '2026-07-01',
              decisions: {},
            })}
            contractHorizonSummary={{
              critical6m: [],
              warning12m: [],
              watch18m: [],
              secure18mPlus: [],
              wageAtRisk12m: 0,
              keyAssetsAtRisk: [],
              projectedWageFreed: 0,
              activeList: [],
            }}
            contractHorizonTier="ALL"
            setContractHorizonTier={() => undefined}
            thinPositions={[audit.positionalNeeds[0]]}
            promoteInternalPositions={[]}
            successionGapPositions={[audit.positionalNeeds[1]]}
            overstockedPositions={[]}
            shortlistByBucketCode={shortlistByBucketCode}
            scoutedTargets={[]}
            onSetContractDecision={() => undefined}
            onClearContractPlan={() => undefined}
            onSelectPlayerById={() => undefined}
            onSelectPlayer={() => undefined}
            onOpenShortlistTarget={() => undefined}
            onJumpToLoanTargets={() => undefined}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // Collapsed summary shows flagged gaps without running the solver before expanding
    assert.equal(
      view.getByTestId('window-plan-filled-summary').textContent,
      '2 squad gaps flagged',
    );
    assert.equal(view.getByTestId('window-plan-budget-status').textContent, 'On Track');

    // Expand planner to inspect slot warnings, manual override, and storage error feedback
    fireEvent.click(view.getByTestId('window-plan-toggle-btn'));

    // ST picks loan option while warning about cash targets; DM is unfilled with warning
    assert.ok(view.getByTestId('window-plan-warning-ST'));
    assert.ok(view.getByTestId('window-plan-warning-DM'));
    assert.equal(view.getByTestId('window-plan-budget-status').textContent, 'Tight');

    // Expand ST alternatives and manually pick unaffordable Pricey Striker -> Over Budget
    fireEvent.click(view.getByTestId('window-plan-swap-btn-ST'));
    fireEvent.click(view.getByTestId('window-plan-pick-ST-1'));
    assert.equal(view.getByTestId('window-plan-budget-status').textContent, 'Over Budget');

    // Exporting with failing storage renders storage warning
    fireEvent.click(view.getByTestId('window-plan-export-btn'));
    assert.match(view.getByTestId('window-plan-export-status').textContent ?? '', /Transfer plan/i);
  });
});

describe('R804 WindowTransferPlannerPanel deficits, guardrails, inspect, exit chips, and cap notice', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    __resetFeedbackBusForTests();
  });

  afterEach(() => {
    __resetFeedbackBusForTests();
    harness.cleanup();
  });

  test('renders signed deficits and explicit over wording for negative cash/wage room, and -- for null room', () => {
    const memoryStorage = createMemoryStorage();
    const negativeAudit = {
      clubProfile: {
        balanceNum: -1_000_000,
        balanceLabel: '-£1.00M',
        isInDebt: true,
        wagePayrollWeekly: 120_000,
        wageBudgetWeekly: 108_000,
        wageHeadroomWeekly: -12_000,
        wageComplianceSeverity: 'breach',
        wageComplianceLabel: '£120K/wk / £108K/wk',
        isMateriallyOverWageBudget: true,
        transferBudgetRemaining: -500_000,
        monthlyBurnRate: null,
        strategyLabel: 'Sell to Buy',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: [],
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Expensive Striker', 'ST', {
          uid: 910,
          age: 24,
          dealRoute: 'cash_fee',
          estimatedFee: 2_000_000,
          expectedWagePw: 8_000,
          ipRoleFitPct: 84,
          dnaFitPct: 80,
          priorityScore: 88,
        }),
      ],
    };

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:deficit"
        sessionResetNonce={1}
        storage={memoryStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={negativeAudit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[]}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // Collapsed summary bar displays exact deficits ("over"), never "-- left"
    const summaryCash = view.getByTestId('window-plan-summary-cash').textContent ?? '';
    const summaryWage = view.getByTestId('window-plan-summary-wage').textContent ?? '';
    assert.match(summaryCash, /£500K over/);
    assert.match(summaryWage, /£12\.0K\/wk over/);
    assert.doesNotMatch(summaryCash, /--/);
    assert.doesNotMatch(summaryWage, /--/);

    // Expanded budget rail displays signed starting deficits and explicit "over" remaining wording
    fireEvent.click(view.getByTestId('window-plan-toggle-btn'));
    const railCash = view.getByTestId('window-plan-cash-summary').textContent ?? '';
    const railWage = view.getByTestId('window-plan-wage-summary').textContent ?? '';
    assert.match(railCash, /of -£500K \(£500K over\)/);
    assert.match(railWage, /of -£12\.0K\/wk \(£12\.0K\/wk over\)/);
    assert.doesNotMatch(railCash, /-- left/);
    assert.doesNotMatch(railWage, /-- left/);

    // Null starting cash and wage room still render "--" cleanly
    const nullBudgetAudit = {
      ...negativeAudit,
      clubProfile: {
        ...negativeAudit.clubProfile,
        transferBudgetRemaining: null,
        wageHeadroomWeekly: null,
      },
    } as unknown as SquadAudit;

    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:null-budget"
        sessionResetNonce={2}
        storage={memoryStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={nullBudgetAudit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[]}
            defaultExpanded={true}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    assert.match(view.getByTestId('window-plan-cash-summary').textContent ?? '', /of -- \(--\)/);
    assert.match(view.getByTestId('window-plan-wage-summary').textContent ?? '', /of -- \(--\)/);
  });

  test('guards export and reset with ArmedConfirmButton + feedback.undo, supports dossier inspect, per-exit chips, and alternatives cap notice', () => {
    const memoryStorage = createMemoryStorage();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => {
      feedbackMessages.push(msg);
    });

    const priorSavedMoves = [
      {
        id: 'prior-move-1',
        kind: 'sign' as const,
        playerId: null,
        playerName: 'Existing Sandbox Signing',
        position: 'MID' as const,
        age: 24,
        wagePw: 12_000,
        fee: 3_000_000,
        note: 'Custom move',
      },
    ];
    savePlanMoves(priorSavedMoves, 'club:r804', memoryStorage);

    const exitOne = makePlayer({
      id: 'exit-a',
      name: 'Alpha Exit',
      position: 'MC',
      wagePw: 10_000,
      marketValue: 3_000_000,
      marketValueState: 'ok',
    });
    const exitTwo = makePlayer({
      id: 'exit-b',
      name: 'Beta Exit',
      position: 'ST',
      wagePw: 5_000,
      marketValue: 1_200_000,
      marketValueState: 'ok',
    });
    const moveOnItems = [
      {
        player: exitOne,
        verdict: 'Sell / Transfer List' as const,
        priority: 'High' as const,
        monthsLeft: 18,
        headline: '',
        rationale: '',
        recommendedMove: '',
        tags: [],
      },
      {
        player: exitTwo,
        verdict: 'Sell / Transfer List' as const,
        priority: 'Medium' as const,
        monthsLeft: 14,
        headline: '',
        rationale: '',
        recommendedMove: '',
        tags: [],
      },
    ] as unknown as PlayerTransferAdvice[];

    const audit = {
      clubProfile: {
        balanceNum: 15_000_000,
        balanceLabel: '£15M',
        isInDebt: false,
        wagePayrollWeekly: 80_000,
        wageBudgetWeekly: 120_000,
        wageHeadroomWeekly: 40_000,
        wageComplianceSeverity: 'safe',
        wageComplianceLabel: '£80K/wk / £120K/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 5_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: moveOnItems,
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;

    // 8 ST candidates -> 1 picked + 7 alternatives (capped at 5 in UI with disclosure note)
    const stCandidates = Array.from({ length: 8 }, (_, idx) =>
      makeTargetAdvice(`Target ST ${idx + 1}`, 'ST', {
        uid: 9500 + idx,
        age: 21 + idx,
        dealRoute: idx === 0 ? 'cash_fee' : 'free_agent',
        estimatedFee: idx === 0 ? 2_000_000 : 0,
        expectedWagePw: 8_000,
        ipRoleFitPct: 86 - idx,
        dnaFitPct: 80,
        priorityScore: 95 - idx,
      }),
    );

    const inspectedTargets: RecruitmentTarget[] = [];
    const inspectedPlayers: PlayerRecord[] = [];

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:r804"
        sessionResetNonce={1}
        storage={memoryStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={{ ST: stCandidates }}
            moveOnItems={moveOnItems}
            defaultExpanded={true}
            onOpenShortlistTarget={(target) => inspectedTargets.push(target)}
            onSelectPlayer={(player) => inspectedPlayers.push(player)}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // 1. Inspect picked target dossier
    fireEvent.click(view.getByTestId('window-plan-inspect-pick-ST'));
    assert.equal(inspectedTargets.length, 1);
    assert.equal(inspectedTargets[0].name, 'Target ST 1');

    // 2. Open alternatives drawer -> cap disclosure shows "Showing top 5 of 7 alternatives"
    fireEvent.click(view.getByTestId('window-plan-swap-btn-ST'));
    assert.equal(
      view.getByTestId('window-plan-alternatives-cap-ST').textContent,
      'Showing top 5 of 7 alternatives',
    );

    // 3. Inspect alternative target dossier
    fireEvent.click(view.getByTestId('window-plan-inspect-alt-ST-1'));
    assert.equal(inspectedTargets.length, 2);
    assert.equal(inspectedTargets[1].name, 'Target ST 2');

    // 4. Swap to Target ST 2 -> Reset to Auto-build requires confirmation + supports undo
    fireEvent.click(view.getByTestId('window-plan-pick-ST-1'));
    assert.ok(view.getByText(/Picked: Target ST 2/));

    const resetGuard = view.getByTestId('window-plan-reset-confirm');
    fireEvent.click(within(resetGuard).getByRole('button', { name: 'Reset to Auto-build' }));
    // Still Target ST 2 until confirmed
    assert.ok(view.getByText(/Picked: Target ST 2/));
    activateAndAssertFocusPreserved(
      within(resetGuard).getByRole('button', { name: 'Confirm reset' }),
      {
        label: 'WindowTransferPlannerPanel Confirm reset',
        expectTarget: (el) => el.getAttribute('data-testid') === 'window-plan-auto-build-btn',
        expectedDescription: 'Auto-build window plan button',
      },
    );
    assert.ok(view.getByText(/Picked: Target ST 1/));

    const resetUndoMsg = feedbackMessages[feedbackMessages.length - 1];
    assert.ok(resetUndoMsg?.isUndo);
    assert.ok(resetUndoMsg.action);
    act(() => {
      resetUndoMsg.action?.run();
    });
    assert.ok(view.getByText(/Picked: Target ST 2/));

    // 5. Inspect suggested exit player and toggle only exit-a via per-exit chip
    fireEvent.click(view.getByTestId('window-plan-exit-inspect-exit-a'));
    assert.equal(inspectedPlayers.length, 1);
    assert.equal(inspectedPlayers[0].id, 'exit-a');

    const exitAToggle = view.getByTestId('window-plan-exit-toggle-exit-a');
    const exitBToggle = view.getByTestId('window-plan-exit-toggle-exit-b');
    assert.equal(exitAToggle.getAttribute('aria-pressed'), 'false');
    assert.equal(exitBToggle.getAttribute('aria-pressed'), 'false');

    fireEvent.click(exitAToggle);
    assert.equal(exitAToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(exitBToggle.getAttribute('aria-pressed'), 'false');
    // Starting cash rises from £5.00M to £8.00M (+£3.00M from exit-a only, not +£1.20M from exit-b)
    assert.match(view.getByTestId('window-plan-cash-summary').textContent ?? '', /of £8\.00M/);

    // 6. Export with existing saved moves requires ArmedConfirmButton confirmation + supports undo
    const exportGuard = view.getByTestId('window-plan-export-confirm');
    fireEvent.click(
      within(exportGuard).getByRole('button', { name: /Send plan to Finance Sandbox/i }),
    );
    // Prior moves untouched until confirmed
    assert.deepEqual(
      loadPlanMoves('club:r804', memoryStorage).map((m) => m.playerName),
      ['Existing Sandbox Signing'],
    );
    activateAndAssertFocusPreserved(
      within(exportGuard).getByRole('button', { name: 'Replace 1 saved move' }),
      {
        label: 'WindowTransferPlannerPanel Confirm Replace',
        expectTarget: (el) => /Send plan to Finance Sandbox/i.test(el.textContent ?? ''),
        expectedDescription: 'Send plan to Finance Sandbox trigger button',
      },
    );

    // Exported moves include picked Target ST 2 + only selected Alpha Exit
    const exportedMoves = loadPlanMoves('club:r804', memoryStorage);
    assert.deepEqual(
      exportedMoves.map((m) => m.playerName),
      ['Target ST 2', 'Alpha Exit'],
    );

    // Undo restores exact prior move list to original clubKey
    const exportUndoMsg = feedbackMessages[feedbackMessages.length - 1];
    assert.ok(exportUndoMsg?.isUndo);
    assert.ok(exportUndoMsg.action);
    act(() => {
      exportUndoMsg.action?.run();
    });
    assert.deepEqual(
      loadPlanMoves('club:r804', memoryStorage).map((m) => m.playerName),
      ['Existing Sandbox Signing'],
    );

    unsubscribe();
  });

  test('R814: activating Pick closes the alternatives drawer and restores focus to the slot Swap alternative DisclosureButton', () => {
    const memoryStorage = createMemoryStorage();
    const audit = {
      clubProfile: {
        balanceNum: 8_000_000,
        balanceLabel: '£8.0M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 160_000,
        wageHeadroomWeekly: 60_000,
        wageComplianceSeverity: 'healthy',
        wageComplianceLabel: '£100k/wk / £160k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 5_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: [],
      totalPlayers: 1,
      moveOnCount: 0,
      keepCount: 1,
      loanOutCount: 0,
      contractAlertCount: 0,
    } as unknown as SquadAudit;

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Primary Striker', 'ST', {
          uid: 8141,
          age: 23,
          dealRoute: 'cash_fee',
          estimatedFee: 2_000_000,
          expectedWagePw: 12_000,
          ipRoleFitPct: 84,
          dnaFitPct: 80,
          priorityScore: 90,
        }),
        makeTargetAdvice('Backup Striker', 'ST', {
          uid: 8142,
          age: 22,
          dealRoute: 'free_agent',
          estimatedFee: 0,
          expectedWagePw: 8_000,
          ipRoleFitPct: 79,
          dnaFitPct: 76,
          priorityScore: 84,
        }),
      ],
    };

    const view = render(
      <WorkspaceSessionProvider
        clubKey="club:r814"
        storage={memoryStorage}
        isDemoMode={false}
        sessionResetNonce={0}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[]}
            defaultExpanded
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    const swapBtn = view.getByTestId('window-plan-swap-btn-ST');
    assert.equal(swapBtn.getAttribute('aria-expanded'), 'false');

    fireEvent.click(swapBtn);
    assert.equal(swapBtn.getAttribute('aria-expanded'), 'true');

    const pickBtn = view.getByTestId('window-plan-pick-ST-1');
    pickBtn.focus();
    assert.equal(document.activeElement, pickBtn);

    fireEvent.click(pickBtn);

    // Alternatives drawer is collapsed and Pick button unmounted
    assert.equal(view.queryByTestId('window-plan-alternatives-ST'), null);
    assert.equal(swapBtn.getAttribute('aria-expanded'), 'false');
    // Keyboard focus lands cleanly on the surviving slot DisclosureButton (not document.body)
    assert.equal(document.activeElement, swapBtn);
  });

  test('R837: emits window_transfer_plan_exits_toggled with scope, action, and included_exit_count for single and bulk exit toggles', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r837_window_exits' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
      },
    );

    const memoryStorage = createMemoryStorage();
    const makeExit = (id: string, name: string, marketValue: number, wagePw: number) =>
      ({
        player: makePlayer({
          id,
          name,
          age: 29,
          position: 'MC',
          wagePw,
          marketValue,
          marketValueState: 'ok',
        }),
        verdict: 'Sell / Transfer List' as const,
        priority: 'High' as const,
        monthsLeft: 18,
        headline: '',
        rationale: 'Surplus',
        recommendedMove: '',
        tags: [],
      }) as unknown as PlayerTransferAdvice;

    const exitA = makeExit('exit-a', 'Exit Alpha', 2_000_000, 10_000);
    const exitB = makeExit('exit-b', 'Exit Beta', 3_000_000, 12_000);
    const audit = {
      clubProfile: {
        balanceNum: 6_000_000,
        balanceLabel: '£6M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 140_000,
        wageHeadroomWeekly: 40_000,
        wageComplianceSeverity: 'healthy',
        wageComplianceLabel: '£100k/wk / £140k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 4_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: [exitA, exitB],
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;
    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Top Striker', 'ST', {
          uid: 9001,
          age: 22,
          dealRoute: 'cash_fee',
          estimatedFee: 3_000_000,
          expectedWagePw: 10_000,
          ipRoleFitPct: 84,
          dnaFitPct: 80,
          priorityScore: 88,
        }),
      ],
    };

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:r837-exits"
        sessionResetNonce={0}
        storage={memoryStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[exitA, exitB]}
            defaultExpanded
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // 1. Single include
    fireEvent.click(view.getByTestId('window-plan-exit-toggle-exit-a'));
    // 2. Bulk select all (fills remaining exit)
    fireEvent.click(view.getByTestId('window-plan-sales-toggle'));
    // 3. Partial single exclude (2 -> 1, enabled stays true)
    fireEvent.click(view.getByTestId('window-plan-exit-toggle-exit-b'));
    // 4. Bulk select all again, then bulk clear all (2 -> 0, enabled becomes false)
    fireEvent.click(view.getByTestId('window-plan-sales-toggle'));
    fireEvent.click(view.getByTestId('window-plan-sales-toggle'));

    const exitEvents = capturedEvents.filter(
      (entry) => entry.event === 'window_transfer_plan_exits_toggled',
    );
    assert.equal(exitEvents.length, 5);
    assert.deepEqual(
      exitEvents.map((entry) => ({
        enabled: entry.properties?.enabled,
        suggested_exit_count: entry.properties?.suggested_exit_count,
        included_exit_count: entry.properties?.included_exit_count,
        action: entry.properties?.action,
        scope: entry.properties?.scope,
      })),
      [
        {
          enabled: true,
          suggested_exit_count: 2,
          included_exit_count: 1,
          action: 'include',
          scope: 'single',
        },
        {
          enabled: true,
          suggested_exit_count: 2,
          included_exit_count: 2,
          action: 'include',
          scope: 'all',
        },
        {
          enabled: true,
          suggested_exit_count: 2,
          included_exit_count: 1,
          action: 'exclude',
          scope: 'single',
        },
        {
          enabled: true,
          suggested_exit_count: 2,
          included_exit_count: 2,
          action: 'include',
          scope: 'all',
        },
        {
          enabled: false,
          suggested_exit_count: 2,
          included_exit_count: 0,
          action: 'exclude',
          scope: 'all',
        },
      ],
    );
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  test('R838: allows wrapping on planner action buttons and budget StatusBadge pills while preserving 44px touch targets', () => {
    const memoryStorage = createMemoryStorage();
    savePlanMoves(
      [
        {
          id: 'saved-1',
          kind: 'sign' as const,
          playerId: null,
          playerName: 'Existing Target',
          position: 'MID' as const,
          age: 24,
          wagePw: 5_000,
          fee: 1_000_000,
          note: 'Custom move',
        },
      ],
      'club:r838-wrap',
      memoryStorage,
    );

    const audit = {
      clubProfile: {
        balanceNum: 8_000_000,
        balanceLabel: '£8.0M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 160_000,
        wageHeadroomWeekly: 60_000,
        wageComplianceSeverity: 'healthy',
        wageComplianceLabel: '£100k/wk / £160k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 5_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: [],
      totalPlayers: 1,
      moveOnCount: 0,
      keepCount: 1,
      loanOutCount: 0,
      contractAlertCount: 0,
    } as unknown as SquadAudit;

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Primary Striker', 'ST', {
          uid: 8381,
          age: 23,
          dealRoute: 'cash_fee',
          estimatedFee: 2_000_000,
          expectedWagePw: 12_000,
          ipRoleFitPct: 84,
          dnaFitPct: 80,
          priorityScore: 90,
        }),
        makeTargetAdvice('Backup Striker', 'ST', {
          uid: 8382,
          age: 22,
          dealRoute: 'free_agent',
          estimatedFee: 0,
          expectedWagePw: 8_000,
          ipRoleFitPct: 79,
          dnaFitPct: 76,
          priorityScore: 84,
        }),
      ],
    };

    const view = render(
      <WorkspaceSessionProvider
        clubKey="club:r838-wrap"
        storage={memoryStorage}
        isDemoMode={false}
        sessionResetNonce={0}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[]}
            defaultExpanded={false}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // Collapsed view: Auto-build, Expand plan, and collapsed budget StatusBadge wrap cleanly
    const autoBuildBtn = view.getByTestId('window-plan-auto-build-btn');
    assert.ok(autoBuildBtn.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(autoBuildBtn.className.split(/\s+/).includes('min-h-[44px]'));
    assert.equal(autoBuildBtn.className.split(/\s+/).includes('whitespace-nowrap'), false);

    const toggleBtn = view.getByTestId('window-plan-toggle-btn');
    assert.ok(toggleBtn.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(toggleBtn.className.split(/\s+/).includes('min-h-[44px]'));
    assert.equal(toggleBtn.className.split(/\s+/).includes('whitespace-nowrap'), false);

    const collapsedBudgetBadge = view.getByTestId('window-plan-budget-status');
    assert.ok(collapsedBudgetBadge.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(collapsedBudgetBadge.className.split(/\s+/).includes('max-w-full'));

    // Expand plan -> expanded budget badge & Send plan to Finance Sandbox ArmedConfirmButton wrap
    fireEvent.click(toggleBtn);
    const expandedBudgetBadge = view.getByTestId('window-plan-budget-status');
    assert.ok(expandedBudgetBadge.className.split(/\s+/).includes('whitespace-normal'));

    const exportGuard = view.getByTestId('window-plan-export-confirm');
    const exportBtn = within(exportGuard).getByRole('button', {
      name: /Send plan to Finance Sandbox/i,
    });
    assert.ok(exportBtn.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(exportBtn.className.split(/\s+/).includes('min-h-[44px]'));
    assert.equal(exportBtn.className.split(/\s+/).includes('whitespace-nowrap'), false);

    // Override a slot -> Reset to Auto-build ArmedConfirmButton wraps
    fireEvent.click(view.getByTestId('window-plan-swap-btn-ST'));
    fireEvent.click(view.getByTestId('window-plan-pick-ST-1'));
    const resetGuard = view.getByTestId('window-plan-reset-confirm');
    const resetBtn = within(resetGuard).getByRole('button', { name: 'Reset to Auto-build' });
    assert.ok(resetBtn.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(resetBtn.className.split(/\s+/).includes('min-h-[44px]'));
    assert.equal(resetBtn.className.split(/\s+/).includes('whitespace-nowrap'), false);
  });

  test('R840: wraps suggested sales in a named role="group" and announces budget updates via quiet-on-mount FilterResultsStatus when exits are toggled', () => {
    const memoryStorage = createMemoryStorage();
    const surplusPlayer = makePlayer({
      id: 'r840-surplus',
      name: 'Surplus Midfielder',
      position: 'MC',
      wagePw: 18_000,
      marketValue: 4_200_000,
      marketValueState: 'ok',
    });
    const moveOnAdvice = {
      player: surplusPlayer,
      verdict: 'Sell / Transfer List' as const,
      priority: 'High' as const,
      monthsLeft: 18,
      headline: '',
      rationale: '',
      recommendedMove: '',
      tags: [],
    } as unknown as PlayerTransferAdvice;

    const audit = {
      clubProfile: {
        balanceNum: 20_000_000,
        balanceLabel: '£20M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 140_000,
        wageHeadroomWeekly: 40_000,
        wageComplianceSeverity: 'safe',
        wageComplianceLabel: '£100k/wk / £140k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 10_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: [moveOnAdvice],
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Primary Striker', 'ST', {
          uid: 8401,
          age: 23,
          dealRoute: 'cash_fee',
          estimatedFee: 6_000_000,
          expectedWagePw: 20_000,
          ipRoleFitPct: 84,
          dnaFitPct: 80,
          priorityScore: 90,
        }),
      ],
    };

    const view = render(
      <WorkspaceSessionProvider
        clubKey="club:r840-budget-live"
        storage={memoryStorage}
        isDemoMode={false}
        sessionResetNonce={0}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[moveOnAdvice]}
            defaultExpanded={true}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // 1. Live region is persistently mounted, quiet on initial mount, and wraps no interactive controls
    const liveStatus = view.getByTestId('window-plan-budget-live-status');
    assert.equal(liveStatus.getAttribute('role'), 'status');
    assert.equal(liveStatus.getAttribute('aria-live'), 'polite');
    assert.equal(liveStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(liveStatus.textContent, '');
    assert.equal(liveStatus.querySelector('button'), null);

    // 2. Suggested sales chips are wrapped in a named role="group"
    const salesGroup = view.getByRole('group', {
      name: 'Suggested player sales to include in transfer budget',
    });
    const exitChip = within(salesGroup).getByRole('button', { name: /Surplus Midfielder/i });
    assert.equal(exitChip.getAttribute('aria-pressed'), 'false');

    // 3. Toggling suggested exit updates aria-pressed and announces updated cash, wage room, and status
    fireEvent.click(exitChip);
    assert.equal(exitChip.getAttribute('aria-pressed'), 'true');
    assert.match(
      liveStatus.textContent ?? '',
      /Shared Window Budget On Track: 1 of 1 suggested sales included, transfer cash £8\.20M left, wage room £38\.0K\/wk left\./i,
    );
  });
});

describe('R851 WindowTransferPlannerPanel cross-tab sync and session resets', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    __resetFeedbackBusForTests();
  });

  afterEach(() => {
    resetCrossTabSyncForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    __resetFeedbackBusForTests();
    harness.cleanup();
  });

  function makeNonMemoryStorage(): StorageLike {
    const entries = new Map<string, string>();
    return {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => {
        entries.set(key, value);
      },
      removeItem: (key: string) => {
        entries.delete(key);
      },
    };
  }

  function makePlannerFixtures() {
    const surplusPlayer = makePlayer({
      id: 'r851-exit-1',
      name: 'Surplus Midfielder',
      position: 'MC',
      wagePw: 12_000,
      marketValue: 2_000_000,
      marketValueState: 'ok',
    });
    const moveOnAdvice = {
      player: surplusPlayer,
      verdict: 'Sell / Transfer List' as const,
      priority: 'High' as const,
      monthsLeft: 18,
      headline: '',
      rationale: 'Surplus',
      recommendedMove: '',
      tags: [],
    } as unknown as PlayerTransferAdvice;

    const audit = {
      clubProfile: {
        balanceNum: 10_000_000,
        balanceLabel: '£10M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 160_000,
        wageHeadroomWeekly: 60_000,
        wageComplianceSeverity: 'healthy',
        wageComplianceLabel: '£100k/wk / £160k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 8_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: [moveOnAdvice],
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Primary Striker', 'ST', {
          uid: 8511,
          age: 23,
          dealRoute: 'cash_fee',
          estimatedFee: 2_000_000,
          expectedWagePw: 12_000,
          ipRoleFitPct: 86,
          dnaFitPct: 82,
          priorityScore: 92,
        }),
        makeTargetAdvice('Backup Striker', 'ST', {
          uid: 8512,
          age: 22,
          dealRoute: 'free_agent',
          estimatedFee: 0,
          expectedWagePw: 8_000,
          ipRoleFitPct: 80,
          dnaFitPct: 78,
          priorityScore: 84,
        }),
      ],
    };

    return { audit, shortlistByBucketCode, moveOnItems: [moveOnAdvice] };
  }

  test('R851: peer-tab transferPlan updates switch PrimaryButton to ArmedConfirmButton and clear exportStatus in live mode, but are ignored in Demo Mode and memory storage', () => {
    const channels: Array<{
      name: string;
      onmessage: ((event: { data: unknown }) => void) | null;
      postMessage: (data: unknown) => void;
      close: () => void;
    }> = [];
    class FakeBroadcastChannel {
      name: string;
      onmessage: ((event: { data: unknown }) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        channels.push(this);
      }
      postMessage(_data: unknown) {}
      close() {
        const idx = channels.indexOf(this);
        if (idx >= 0) channels.splice(idx, 1);
      }
    }

    const win = window as unknown as Record<string, unknown>;
    const prevBroadcastChannel = win.BroadcastChannel;
    win.BroadcastChannel = FakeBroadcastChannel;
    resetCrossTabSyncForTests('tab-planner-r851');

    const { audit, shortlistByBucketCode, moveOnItems } = makePlannerFixtures();
    const persistentStorage = makeNonMemoryStorage();

    try {
      const view = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:r851-live"
          sessionResetNonce={0}
          storage={persistentStorage}
        >
          <CurrencyProvider currencySymbol="£">
            <WindowTransferPlannerPanel
              audit={audit}
              shortlistByBucketCode={shortlistByBucketCode}
              moveOnItems={moveOnItems}
              defaultExpanded
            />
          </CurrencyProvider>
        </WorkspaceSessionProvider>,
      );

      // Initially 0 saved moves -> PrimaryButton is rendered
      assert.ok(view.getByTestId('window-plan-export-btn'));
      assert.equal(view.queryByTestId('window-plan-export-confirm'), null);

      // Peer tab writes 2 saved moves directly to persistent storage and broadcasts cross-tab update
      persistentStorage.setItem(
        PLAN_STORAGE_KEY,
        JSON.stringify({
          version: 2,
          clubs: {
            'club:r851-live': [
              {
                id: 'peer-1',
                kind: 'sign',
                playerId: null,
                playerName: 'Peer Target A',
                position: 'FWD',
                age: 24,
                wagePw: 10_000,
                fee: 2_000_000,
                note: 'From peer tab',
              },
              {
                id: 'peer-2',
                kind: 'sell',
                playerId: 'r851-exit-1',
                playerName: 'Surplus Midfielder',
                position: 'MID',
                age: 30,
                wagePw: 12_000,
                fee: 2_000_000,
                note: 'From peer tab',
              },
            ],
          },
        }),
      );
      act(() => {
        for (const ch of [...channels]) {
          ch.onmessage?.({
            data: {
              storeId: 'transferPlan',
              revision: 1,
              sourceTabId: 'peer-tab-b',
              syncedAt: '2026-12-26T12:00:00.000Z',
            },
          });
        }
      });

      // Live mode switches from PrimaryButton to ArmedConfirmButton with updated move count
      assert.equal(view.queryByTestId('window-plan-export-btn'), null);
      const exportGuard = view.getByTestId('window-plan-export-confirm');
      fireEvent.click(
        within(exportGuard).getByRole('button', { name: /Send plan to Finance Sandbox/i }),
      );
      assert.ok(within(exportGuard).getByRole('button', { name: 'Replace 2 saved moves' }));

      // Confirm export so exportStatus banner appears, then simulate peer-tab clear
      fireEvent.click(within(exportGuard).getByRole('button', { name: 'Replace 2 saved moves' }));
      assert.ok(view.getByTestId('window-plan-export-status'));

      persistentStorage.removeItem(PLAN_STORAGE_KEY);
      act(() => {
        for (const ch of [...channels]) {
          ch.onmessage?.({
            data: {
              storeId: 'transferPlan',
              revision: 2,
              sourceTabId: 'peer-tab-b',
              syncedAt: '2026-12-26T12:01:00.000Z',
              action: 'clear',
            },
          });
        }
      });

      // Stale exportStatus banner is cleared and button reverts to PrimaryButton
      assert.equal(view.queryByTestId('window-plan-export-status'), null);
      assert.ok(view.getByTestId('window-plan-export-btn'));
      assert.equal(view.queryByTestId('window-plan-export-confirm'), null);

      // Demo Mode must ignore peer-tab transferPlan broadcasts
      const demoStorage = makeNonMemoryStorage();
      view.rerender(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:r851-demo"
          sessionResetNonce={0}
          storage={demoStorage}
        >
          <CurrencyProvider currencySymbol="£">
            <WindowTransferPlannerPanel
              audit={audit}
              shortlistByBucketCode={shortlistByBucketCode}
              moveOnItems={moveOnItems}
              defaultExpanded
            />
          </CurrencyProvider>
        </WorkspaceSessionProvider>,
      );

      assert.ok(view.getByTestId('window-plan-export-btn'));
      demoStorage.setItem(
        PLAN_STORAGE_KEY,
        JSON.stringify({
          version: 2,
          clubs: {
            'club:r851-demo': [
              {
                id: 'peer-demo-1',
                kind: 'sign',
                playerId: null,
                playerName: 'Leaked Target',
                position: 'FWD',
                age: 22,
                wagePw: 8_000,
                fee: 0,
                note: 'Should be ignored',
              },
            ],
          },
        }),
      );
      act(() => {
        for (const ch of [...channels]) {
          ch.onmessage?.({
            data: {
              storeId: 'transferPlan',
              revision: 3,
              sourceTabId: 'peer-tab-b',
              syncedAt: '2026-12-26T12:02:00.000Z',
            },
          });
        }
      });
      assert.ok(view.getByTestId('window-plan-export-btn'));
      assert.equal(view.queryByTestId('window-plan-export-confirm'), null);

      // Memory storage must also skip cross-tab subscription even when isDemoMode is false
      const memoryStorage = createMemoryStorage();
      view.rerender(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:r851-mem"
          sessionResetNonce={0}
          storage={memoryStorage}
        >
          <CurrencyProvider currencySymbol="£">
            <WindowTransferPlannerPanel
              audit={audit}
              shortlistByBucketCode={shortlistByBucketCode}
              moveOnItems={moveOnItems}
              defaultExpanded
            />
          </CurrencyProvider>
        </WorkspaceSessionProvider>,
      );

      assert.ok(view.getByTestId('window-plan-export-btn'));
      memoryStorage.setItem(
        PLAN_STORAGE_KEY,
        JSON.stringify({
          version: 2,
          clubs: {
            'club:r851-mem': [
              {
                id: 'peer-mem-1',
                kind: 'sign',
                playerId: null,
                playerName: 'Ignored Mem Target',
                position: 'FWD',
                age: 22,
                wagePw: 8_000,
                fee: 0,
                note: 'Should be ignored',
              },
            ],
          },
        }),
      );
      act(() => {
        for (const ch of [...channels]) {
          ch.onmessage?.({
            data: {
              storeId: 'transferPlan',
              revision: 4,
              sourceTabId: 'peer-tab-b',
              syncedAt: '2026-12-26T12:03:00.000Z',
            },
          });
        }
      });
      assert.ok(view.getByTestId('window-plan-export-btn'));
      assert.equal(view.queryByTestId('window-plan-export-confirm'), null);
    } finally {
      resetCrossTabSyncForTests();
      win.BroadcastChannel = prevBroadcastChannel;
    }
  });

  test('R851: resets overrides, expandedSlot, includedExitIds, exportStatus, pendingAutoBuildRef, and disarms ArmedConfirmButton on clubKey, isDemoMode, and sessionResetNonce changes', async () => {
    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r851_session_reset_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
      },
    );

    const { audit, shortlistByBucketCode, moveOnItems } = makePlannerFixtures();
    const storage = makeNonMemoryStorage();

    const renderPanel = (
      props: {
        clubKey: string;
        isDemoMode: boolean;
        sessionResetNonce: number;
        shortlistAuditReady: boolean;
      },
      rerender?: (ui: React.ReactElement) => void,
    ) => {
      const ui = (
        <WorkspaceSessionProvider
          isDemoMode={props.isDemoMode}
          clubKey={props.clubKey}
          sessionResetNonce={props.sessionResetNonce}
          storage={storage}
        >
          <CurrencyProvider currencySymbol="£">
            <WindowTransferPlannerPanel
              audit={audit}
              shortlistByBucketCode={shortlistByBucketCode}
              moveOnItems={moveOnItems}
              shortlistAuditReady={props.shortlistAuditReady}
              defaultExpanded
            />
          </CurrencyProvider>
        </WorkspaceSessionProvider>
      );
      if (rerender) {
        rerender(ui);
        return null;
      }
      return render(ui);
    };

    const view = renderPanel({
      clubKey: 'club:alpha',
      isDemoMode: false,
      sessionResetNonce: 0,
      shortlistAuditReady: true,
    })!;

    const dirtyPlannerState = (sessionProps: {
      clubKey: string;
      isDemoMode: boolean;
      sessionResetNonce: number;
    }) => {
      // 1. Trigger pendingAutoBuildRef while shortlistAuditReady=false
      renderPanel({ ...sessionProps, shortlistAuditReady: false }, view.rerender);
      fireEvent.click(view.getByTestId('window-plan-auto-build-btn'));

      // 2. Pick an alternative (sets overrides)
      fireEvent.click(view.getByTestId('window-plan-swap-btn-ST'));
      fireEvent.click(view.getByTestId('window-plan-pick-ST-1'));
      assert.ok(view.getByText(/Picked: Backup Striker/));
      assert.ok(view.getByTestId('window-plan-reset-confirm'));

      // 3. Re-open slot alternatives drawer (sets expandedSlot)
      fireEvent.click(view.getByTestId('window-plan-swap-btn-ST'));
      assert.ok(view.getByTestId('window-plan-alternatives-ST'));

      // 4. Toggle suggested exit (sets includedExitIds)
      const exitBtn = view.getByTestId('window-plan-exit-toggle-r851-exit-1');
      fireEvent.click(exitBtn);
      assert.equal(exitBtn.getAttribute('aria-pressed'), 'true');

      // 5. Export to sandbox (sets exportStatus)
      const exportBtn = view.queryByTestId('window-plan-export-btn');
      if (exportBtn) {
        fireEvent.click(exportBtn);
      } else {
        const exportGuard = view.getByTestId('window-plan-export-confirm');
        fireEvent.click(
          within(exportGuard).getByRole('button', { name: /Send plan to Finance Sandbox/i }),
        );
        fireEvent.click(within(exportGuard).getByRole('button', { name: /Replace \d+ saved/i }));
      }
      assert.ok(view.getByTestId('window-plan-export-status'));
    };

    const assertCleanStateAndNoStaleAutoBuild = (sessionProps: {
      clubKey: string;
      isDemoMode: boolean;
      sessionResetNonce: number;
    }) => {
      assert.ok(view.getByText(/Picked: Primary Striker/));
      assert.equal(view.queryByTestId('window-plan-reset-confirm'), null);
      assert.ok(view.getByTestId('window-plan-auto-build-btn'));
      assert.equal(view.queryByTestId('window-plan-alternatives-ST'), null);
      assert.equal(
        view.getByTestId('window-plan-exit-toggle-r851-exit-1').getAttribute('aria-pressed'),
        'false',
      );
      assert.equal(view.queryByTestId('window-plan-export-status'), null);

      // Flipping shortlistAuditReady to true must NOT emit a stale window_transfer_plan_auto_built
      capturedEvents.length = 0;
      renderPanel({ ...sessionProps, shortlistAuditReady: true }, view.rerender);
      assert.equal(
        capturedEvents.filter((entry) => entry.event === 'window_transfer_plan_auto_built').length,
        0,
      );
    };

    // Boundary 1: clubKey changes
    dirtyPlannerState({ clubKey: 'club:alpha', isDemoMode: false, sessionResetNonce: 0 });
    renderPanel(
      { clubKey: 'club:beta', isDemoMode: false, sessionResetNonce: 0, shortlistAuditReady: false },
      view.rerender,
    );
    assertCleanStateAndNoStaleAutoBuild({
      clubKey: 'club:beta',
      isDemoMode: false,
      sessionResetNonce: 0,
    });

    // Boundary 2: isDemoMode toggles (also verify ArmedConfirmButton disarms on Demo Mode toggle)
    dirtyPlannerState({ clubKey: 'club:beta', isDemoMode: false, sessionResetNonce: 0 });
    const armedExportGuard = view.getByTestId('window-plan-export-confirm');
    fireEvent.click(
      within(armedExportGuard).getByRole('button', { name: /Send plan to Finance Sandbox/i }),
    );
    assert.ok(within(armedExportGuard).getByRole('button', { name: /Replace \d+ saved/i }));

    renderPanel(
      { clubKey: 'club:beta', isDemoMode: true, sessionResetNonce: 0, shortlistAuditReady: false },
      view.rerender,
    );
    assertCleanStateAndNoStaleAutoBuild({
      clubKey: 'club:beta',
      isDemoMode: true,
      sessionResetNonce: 0,
    });
    // ArmedConfirmButton disarmed because confirmResetKey includes isDemoMode
    const disarmedExportGuard = view.getByTestId('window-plan-export-confirm');
    assert.equal(
      within(disarmedExportGuard).queryByRole('button', { name: /Replace \d+ saved/i }),
      null,
    );
    assert.ok(
      within(disarmedExportGuard).getByRole('button', { name: /Send plan to Finance Sandbox/i }),
    );

    // Boundary 3: sessionResetNonce increments
    dirtyPlannerState({ clubKey: 'club:beta', isDemoMode: true, sessionResetNonce: 0 });
    renderPanel(
      { clubKey: 'club:beta', isDemoMode: true, sessionResetNonce: 1, shortlistAuditReady: false },
      view.rerender,
    );
    assertCleanStateAndNoStaleAutoBuild({
      clubKey: 'club:beta',
      isDemoMode: true,
      sessionResetNonce: 1,
    });
  });

  test('R867: positive export renders Open Finance Sandbox button and calls onOpenFinances, while warning status or omitted callback hides it', () => {
    const audit = {
      clubProfile: {
        balanceNum: 6_000_000,
        balanceLabel: '£6M',
        isInDebt: false,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 140_000,
        wageHeadroomWeekly: 40_000,
        wageComplianceSeverity: 'healthy',
        wageComplianceLabel: '£100k/wk / £140k/wk',
        isMateriallyOverWageBudget: false,
        transferBudgetRemaining: 4_000_000,
        monthlyBurnRate: null,
        strategyLabel: 'Balanced',
        strategyHeadline: '',
      },
      loanAdvice: {
        headline: '',
        strategyNotes: [],
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
      positionalNeeds: [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      playerAdvice: [],
      tierBenchmarks: {
        p75PaidWeeklyWage: 25_000,
        medianPaidWeeklyWage: 15_000,
        p75AbilityStars: 3.5,
        top11AvgAbility: 3.5,
        firstTeamStarterFloor: 3.5,
        firstTeamRotationFloor: 3.0,
        squadBestAbility: 4.0,
        divisionCompared: false,
        divisionDeficits: [],
      },
    } as unknown as SquadAudit;

    const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
      ST: [
        makeTargetAdvice('Sandbox Striker', 'ST', {
          uid: 951,
          age: 23,
          dealRoute: 'cash_fee',
          estimatedFee: 1_500_000,
          expectedWagePw: 10_000,
          ipRoleFitPct: 85,
          dnaFitPct: 80,
          priorityScore: 89,
        }),
      ],
    };

    // 1. Positive export with onOpenFinances -> button renders inside window-plan-export-status and invokes callback
    let openFinancesCalls = 0;
    const okStorage = createMemoryStorage();
    const withCallbackView = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:r867-ok"
        sessionResetNonce={1}
        storage={okStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[]}
            defaultExpanded={true}
            onOpenFinances={() => {
              openFinancesCalls += 1;
            }}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(withCallbackView.getByTestId('window-plan-export-btn'));
    const statusBanner = withCallbackView.getByTestId('window-plan-export-status');
    const openBtn = within(statusBanner).getByRole('button', { name: 'Open Finance Sandbox' });
    assert.ok(openBtn);
    fireEvent.click(openBtn);
    assert.equal(openFinancesCalls, 1);
    withCallbackView.unmount();

    // 2. Warning status (storage write failure) with onOpenFinances -> hides the button
    const throwingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    const warningView = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:r867-warn"
        sessionResetNonce={2}
        storage={throwingStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[]}
            defaultExpanded={true}
            onOpenFinances={() => {
              openFinancesCalls += 1;
            }}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(warningView.getByTestId('window-plan-export-btn'));
    const warningBanner = warningView.getByTestId('window-plan-export-status');
    assert.equal(
      within(warningBanner).queryByRole('button', { name: 'Open Finance Sandbox' }),
      null,
    );
    warningView.unmount();

    // 3. Positive export with onOpenFinances omitted -> hides the button
    const omittedStorage = createMemoryStorage();
    const omittedView = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:r867-omitted"
        sessionResetNonce={3}
        storage={omittedStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={[]}
            defaultExpanded={true}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(omittedView.getByTestId('window-plan-export-btn'));
    const omittedBanner = omittedView.getByTestId('window-plan-export-status');
    assert.equal(
      within(omittedBanner).queryByRole('button', { name: 'Open Finance Sandbox' }),
      null,
    );
    omittedView.unmount();
  });

  test('R872: skips solver while collapsed and emits telemetry from post-render effect without synchronous double-solving', async () => {
    resetTelemetryStateForTests();
    const captured: Array<{ event: string; props: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r872_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, props) => {
            captured.push({ event, props: props ?? {} });
          },
        }),
      },
    );

    try {
      const storage = createMemoryStorage();
      const { audit, shortlistByBucketCode: baseShortlist, moveOnItems } = makePlannerFixtures();
      let shortlistScoreReads = 0;
      const baseAlt1 = baseShortlist.ST![0]!;
      const spiedAlt1: ShortlistTargetAdvice = { ...baseAlt1 };
      Object.defineProperty(spiedAlt1, 'priorityScore', {
        enumerable: true,
        configurable: true,
        get() {
          shortlistScoreReads += 1;
          return baseAlt1.priorityScore;
        },
      });
      const shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]> = {
        ST: [spiedAlt1, baseShortlist.ST![1]!],
      };

      const view = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:r872-solver"
          sessionResetNonce={0}
          storage={storage}
        >
          <CurrencyProvider currencySymbol="£">
            <WindowTransferPlannerPanel
              audit={audit}
              shortlistByBucketCode={shortlistByBucketCode}
              moveOnItems={moveOnItems}
              defaultExpanded={false}
            />
          </CurrencyProvider>
        </WorkspaceSessionProvider>,
      );

      // Collapsed initial render must not invoke buildWindowTransferPlan
      assert.equal(
        shortlistScoreReads,
        0,
        'Collapsed WindowTransferPlannerPanel must not run buildWindowTransferPlan',
      );
      assert.equal(
        view.getByTestId('window-plan-filled-summary').textContent,
        '1 squad gap flagged',
      );

      // Expanding runs the solver once
      fireEvent.click(view.getByTestId('window-plan-toggle-btn'));
      const readsPerSingleSolve = shortlistScoreReads;
      assert.ok(readsPerSingleSolve > 0, 'Expanding planner must run buildWindowTransferPlan');

      // Pick alternative -> solver runs once (not synchronously + in useMemo) and emits telemetry
      fireEvent.click(view.getByTestId('window-plan-swap-btn-ST'));
      const beforePick = shortlistScoreReads;
      fireEvent.click(view.getByTestId('window-plan-pick-ST-1'));
      assert.equal(
        shortlistScoreReads - beforePick,
        readsPerSingleSolve,
        'Picking an alternative must run buildWindowTransferPlan once, not twice',
      );
      assert.ok(
        captured.some((e) => e.event === 'window_transfer_plan_alternative_picked'),
        'Expected window_transfer_plan_alternative_picked telemetry event',
      );

      // Toggle exits -> solver runs once and emits telemetry
      const beforeExits = shortlistScoreReads;
      fireEvent.click(view.getByTestId('window-plan-sales-toggle'));
      assert.equal(
        shortlistScoreReads - beforeExits,
        readsPerSingleSolve,
        'Toggling exits must run buildWindowTransferPlan once, not twice',
      );
      assert.ok(
        captured.some((e) => e.event === 'window_transfer_plan_exits_toggled'),
        'Expected window_transfer_plan_exits_toggled telemetry event',
      );

      // Auto-build (via inline Reset confirmation) -> solver runs once and emits telemetry
      fireEvent.click(view.getByRole('button', { name: /Reset to Auto-build/i }));
      const beforeAutoBuild = shortlistScoreReads;
      fireEvent.click(view.getByRole('button', { name: /Confirm Reset/i }));
      assert.equal(
        shortlistScoreReads - beforeAutoBuild,
        readsPerSingleSolve,
        'Auto-build must run buildWindowTransferPlan once, not twice',
      );
      assert.ok(
        captured.some((e) => e.event === 'window_transfer_plan_auto_built'),
        'Expected window_transfer_plan_auto_built telemetry event',
      );

      view.unmount();
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('R905: clicking Open Finance Sandbox emits window_transfer_plan_finances_opened and invokes onOpenFinances', async () => {
    resetTelemetryStateForTests();
    const captured: Array<{ event: string; props: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r905_finances_handoff' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, props) => {
            captured.push({ event, props: props ?? {} });
          },
        }),
      },
    );

    try {
      const storage = createMemoryStorage();
      const { audit, shortlistByBucketCode, moveOnItems } = makePlannerFixtures();
      let openedFinances = 0;

      const view = render(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:r905-handoff"
          sessionResetNonce={0}
          storage={storage}
        >
          <CurrencyProvider currencySymbol="£">
            <WindowTransferPlannerPanel
              audit={audit}
              shortlistByBucketCode={shortlistByBucketCode}
              moveOnItems={moveOnItems}
              defaultExpanded={true}
              onOpenFinances={() => {
                openedFinances += 1;
              }}
            />
          </CurrencyProvider>
        </WorkspaceSessionProvider>,
      );

      fireEvent.click(view.getByTestId('window-plan-export-btn'));
      fireEvent.click(view.getByTestId('window-plan-open-finances-btn'));

      assert.equal(openedFinances, 1);
      const handoff = captured.find((e) => e.event === 'window_transfer_plan_finances_opened');
      assert.ok(handoff, 'Expected window_transfer_plan_finances_opened telemetry event');
      assert.equal(handoff.props.is_demo_mode, true);
      assert.equal(typeof handoff.props.move_count, 'number');
      assert.ok((handoff.props.move_count as number) >= 1);
      assert.ok(['on_track', 'tight', 'over_budget'].includes(String(handoff.props.budget_status)));

      view.unmount();
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('bounds Suggested Sales exit chips, wraps relief text, and enforces 44px mobile target on exit inspect buttons', () => {
    const storage = createMemoryStorage();
    const { audit, shortlistByBucketCode, moveOnItems } = makePlannerFixtures();

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:mobile-exit-chips"
        sessionResetNonce={0}
        storage={storage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={moveOnItems}
            defaultExpanded={true}
            onSelectPlayer={() => {}}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    const suggestedExitsCard = view.getByTestId('window-plan-suggested-exits');
    assert.ok(suggestedExitsCard.className.split(/\s+/).includes('min-w-0'));

    const salesGroup = within(suggestedExitsCard).getByRole('group', {
      name: /Suggested player sales/i,
    });
    assert.ok(salesGroup.className.split(/\s+/).includes('min-w-0'));

    const exitChip = view.getByTestId('window-plan-exit-chip-r851-exit-1');
    const chipTokens = exitChip.className.split(/\s+/);
    assert.ok(chipTokens.includes('max-w-full'));
    assert.ok(chipTokens.includes('min-w-0'));

    const inspectBtn = view.getByTestId('window-plan-exit-inspect-r851-exit-1');
    const inspectTokens = inspectBtn.className.split(/\s+/);
    assert.ok(inspectTokens.includes('min-w-[44px]'));
    assert.ok(inspectTokens.includes('desktop-shell:min-w-0'));
    assert.ok(inspectTokens.includes('justify-center'));
    assert.ok(inspectTokens.includes('max-w-full'));
    assert.ok(inspectTokens.includes('break-words'));

    const exitToggle = view.getByTestId('window-plan-exit-toggle-r851-exit-1');
    const toggleTokens = exitToggle.className.split(/\s+/);
    assert.ok(toggleTokens.includes('max-w-full'));
    assert.ok(toggleTokens.includes('min-w-0'));
    assert.ok(toggleTokens.includes('flex-wrap'));
    assert.ok(toggleTokens.includes('text-left'));

    const reliefSpan = Array.from(exitToggle.querySelectorAll('span')).find(
      (el) => !el.className.includes('sr-only'),
    );
    assert.ok(reliefSpan);
    const reliefTokens = reliefSpan.className.split(/\s+/);
    assert.ok(reliefTokens.includes('min-w-0'));
    assert.ok(reliefTokens.includes('break-words'));
    assert.ok(reliefTokens.includes('[overflow-wrap:anywhere]'));

    // Also verify fallback non-interactive player name span when onSelectPlayer is omitted
    view.rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:mobile-exit-chips"
        sessionResetNonce={0}
        storage={storage}
      >
        <CurrencyProvider currencySymbol="£">
          <WindowTransferPlannerPanel
            audit={audit}
            shortlistByBucketCode={shortlistByBucketCode}
            moveOnItems={moveOnItems}
            defaultExpanded={true}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    const fallbackName = within(view.getByTestId('window-plan-exit-chip-r851-exit-1')).getByText(
      'Surplus Midfielder',
    );
    const fallbackTokens = fallbackName.className.split(/\s+/);
    assert.ok(fallbackTokens.includes('max-w-full'));
    assert.ok(fallbackTokens.includes('min-w-0'));
    assert.ok(fallbackTokens.includes('break-words'));

    view.unmount();
  });
});
