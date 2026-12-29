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
import type { PlayerRecord } from '../../types/fm27';
import type {
  ContractHorizonSummary,
  ContractHorizonTier,
  PlayerAdviceItem,
  SquadAudit,
} from './recruitmentTypes';
import { TransferDecisionsView } from './TransferDecisionsView';
import { buildTransferDecisionsSummary } from '../../utils/transferDecisionsQueues';
import {
  buildContractExpiryCentre,
  type ContractCentreSummary,
  type ContractDecision,
} from '../../utils/contractExpiryCentre';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';

function makePlayerAdvice(player: PlayerRecord, monthsLeft: number): PlayerAdviceItem {
  return {
    player,
    verdict: 'Renew Now',
    reason: 'Starter entering final 6 months',
    monthsLeft,
    priorityScore: 85,
  } as unknown as PlayerAdviceItem;
}

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 9,
    name: 'Joris Van Der Berg',
    position: 'ST',
    apps: '25',
    minutes: 2100,
    rating: 7.3,
    goals: 15,
    xG: 12.1,
    xGPer90: 0.52,
    assists: 5,
    xA: 4.0,
    xAPer90: 0.17,
    drbPer90: 1.2,
    prPassesPer90: 2.8,
    hdrPct: 50,
    intPer90: 0.3,
    tckPct: 55,
    personality: 'Professional',
    age: 26,
    ability: 4.0,
    potential: 4.0,
    potentialUncertain: false,
    expires: '2027-06-30',
    contractExpiryMonths: 6,
    nation: 'Belgium',
    wagePw: 12_000,
    marketValue: 4_500_000,
    marketValueState: 'ok',
    status: 'Starter',
    attributes: { pace: 14, finishing: 16 },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

const emptyAudit = {
  loanAdvice: {
    incomingLoanPriorities: [],
    developmentLoansOut: [],
    activeLoansMonitor: [],
    wageReliefLoanFallbacks: [],
    doNotLoanGuardrails: [],
  },
  leagueLevelCalibration: {
    standingContextLabel: null,
    starterAttrBaseline: 12,
  },
  tierBenchmarks: {
    firstTeamStarterFloor: 3.5,
    firstTeamRotationFloor: 3.0,
  },
  positionalNeeds: [],
  playerAdvice: [],
} as unknown as SquadAudit;

describe('TransferDecisionsView R857 LazyBoundary contract panel isolation', () => {
  let harness: ComponentTestHarness;
  let originalConsoleError: typeof console.error;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    originalConsoleError = console.error;
  });

  afterEach(() => {
    console.error = originalConsoleError;
    harness.cleanup();
  });

  test('isolates a render error in ContractExpiryCentre while keeping ContractHorizonView mounted and interactive', async () => {
    await Promise.all([
      import('./ContractExpiryCentre'),
      import('./ContractHorizonView'),
      import('../AppErrorBoundaryFallback'),
    ]);

    const watchPlayer = makePlayer({
      id: 'p-watch',
      uid: 2002,
      name: 'Niels Peeters',
      position: 'CM',
      expires: '2028-06-30',
      contractExpiryMonths: 15,
    });
    const expiringPlayer = makePlayer({
      id: 'p-exp',
      uid: 2001,
      name: 'Bram De Vries',
      expires: '2027-06-30',
      contractExpiryMonths: 6,
    });

    const baseContractCentre = buildContractExpiryCentre({
      players: [makePlayerAdvice(expiringPlayer, 6)],
      staff: [],
      saveDate: '2027-01-01',
      decisions: {},
    });
    const failingContractCentre: ContractCentreSummary = {
      ...baseContractCentre,
    };
    Object.defineProperty(failingContractCentre, 'rows', {
      enumerable: true,
      get() {
        throw new Error('Simulated ContractExpiryCentre render failure');
      },
    });

    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [],
      audit: emptyAudit,
      expiringPlayerCount: 1,
      expiringStaffCount: 0,
      thinPositions: [],
      successionGapPositions: [],
    });

    const watchAdvice = makePlayerAdvice(watchPlayer, 15);
    const contractHorizonSummary: ContractHorizonSummary = {
      critical6m: [],
      warning12m: [],
      watch18m: [watchAdvice],
      secure18mPlus: [],
      wageAtRisk12m: 0,
      keyAssetsAtRisk: [],
      projectedWageFreed: 0,
      activeList: [watchAdvice],
    };

    const selectedTiers: ContractHorizonTier[] = [];
    console.error = () => {};

    render(
      <CurrencyProvider currencySymbol="€">
        <TransferDecisionsView
          decisions={decisions}
          audit={emptyAudit}
          contractCentre={failingContractCentre}
          contractHorizonSummary={contractHorizonSummary}
          contractHorizonTier="ALL"
          setContractHorizonTier={(next) => {
            if (typeof next === 'function') {
              selectedTiers.push(next('ALL'));
            } else {
              selectedTiers.push(next);
            }
          }}
          thinPositions={[]}
          promoteInternalPositions={[]}
          successionGapPositions={[]}
          overstockedPositions={[]}
          shortlistByBucketCode={{}}
          scoutedTargets={[]}
          onSetContractDecision={() => {}}
          onClearContractPlan={() => {}}
          onSelectPlayerById={() => {}}
          onSelectPlayer={() => {}}
          onOpenShortlistTarget={() => {}}
          onJumpToLoanTargets={() => {}}
        />
      </CurrencyProvider>,
    );

    await act(async () => {
      await harness.flushMicrotasks(10);
    });

    // ContractExpiryCentre boundary catches its error with its dedicated scopeLabel
    await waitFor(() => {
      const alert = harness.document.querySelector('[role="alert"]');
      assert.ok(alert, 'Expected Contract Expiry Centre LazyBoundary alert to render');
      assert.match(
        alert.textContent ?? '',
        /Contract Expiry Centre encountered an unexpected data issue/,
      );
    });

    // Sibling ContractHorizonView stays mounted and interactive
    const horizonSummary = await waitFor(() =>
      screen.getByText(/Longer-term contracts \(12m\+\)/i),
    );
    assert.ok(horizonSummary, 'Expected ContractHorizonView summary to stay mounted');
    const detailsEl = horizonSummary.closest('details');
    assert.ok(detailsEl, 'Expected ContractHorizonView to render inside a <details> element');
    detailsEl.open = true;
    const watchTierButton = screen.getByRole('button', { name: /Watch \(12–18 Months\)/i });
    fireEvent.click(watchTierButton);
    assert.deepEqual(selectedTiers, ['WATCH_18M']);
  });

  test('injectLazyModuleFault isolates chunk rejections in ContractExpiryCentre, ContractHorizonView, LoanStrategyView, and PositionalDepthView with Reload View recovery', async () => {
    const watchPlayer = makePlayer({
      id: 'p-fault-watch',
      uid: 4002,
      name: 'Niels Peeters',
      position: 'CM',
      expires: '2028-06-30',
      contractExpiryMonths: 15,
    });
    const expiringPlayer = makePlayer({
      id: 'p-fault-exp',
      uid: 4001,
      name: 'Bram De Vries',
      expires: '2027-06-30',
      contractExpiryMonths: 6,
    });

    const contractCentre = buildContractExpiryCentre({
      players: [makePlayerAdvice(expiringPlayer, 6)],
      staff: [],
      saveDate: '2027-01-01',
      decisions: {},
    });
    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [],
      audit: emptyAudit,
      expiringPlayerCount: 1,
      expiringStaffCount: 0,
      thinPositions: [],
      successionGapPositions: [],
    });
    const watchAdvice = makePlayerAdvice(watchPlayer, 15);
    const contractHorizonSummary: ContractHorizonSummary = {
      critical6m: [],
      warning12m: [],
      watch18m: [watchAdvice],
      secure18mPlus: [],
      wageAtRisk12m: 0,
      keyAssetsAtRisk: [],
      projectedWageFreed: 0,
      activeList: [watchAdvice],
    };

    const panelCases = [
      {
        key: 'TransferDecisionsView:ContractExpiryCentre',
        scopeLabel: 'Contract Expiry Centre',
        siblingText: /Longer-term contracts \(12m\+\)/i,
        extraProps: {},
      },
      {
        key: 'TransferDecisionsView:ContractHorizonView',
        scopeLabel: 'Contract Horizon',
        siblingText: /Bram De Vries/i,
        extraProps: {},
      },
      {
        key: 'TransferDecisionsView:LoanStrategyView',
        scopeLabel: 'Loan Decisions',
        siblingText: /Bram De Vries/i,
        extraProps: { loansQueueOpen: true },
      },
      {
        key: 'TransferDecisionsView:PositionalDepthView',
        scopeLabel: 'Position Gaps & Succession',
        siblingText: /Bram De Vries/i,
        extraProps: { gapsQueueOpen: true },
      },
    ] as const;

    console.error = () => {};
    try {
      for (const panelCase of panelCases) {
        const disposeFault = injectLazyModuleFault({
          kind: 'component',
          key: panelCase.key,
          error: new Error(`Simulated chunk failure for ${panelCase.key}`),
          times: Infinity,
        });

        const view = render(
          <CurrencyProvider currencySymbol="€">
            <TransferDecisionsView
              decisions={decisions}
              audit={emptyAudit}
              contractCentre={contractCentre}
              contractHorizonSummary={contractHorizonSummary}
              contractHorizonTier="ALL"
              setContractHorizonTier={() => {}}
              thinPositions={[]}
              promoteInternalPositions={[]}
              successionGapPositions={[]}
              overstockedPositions={[]}
              shortlistByBucketCode={{}}
              scoutedTargets={[]}
              onSetContractDecision={() => {}}
              onClearContractPlan={() => {}}
              onSelectPlayerById={() => {}}
              onSelectPlayer={() => {}}
              onOpenShortlistTarget={() => {}}
              onJumpToLoanTargets={() => {}}
              {...panelCase.extraProps}
            />
          </CurrencyProvider>,
        );

        await waitFor(
          () => {
            const alert = harness.document.querySelector('[role="alert"]');
            assert.ok(alert, `Expected LazyBoundary alert for ${panelCase.key}`);
            assert.ok(
              (alert.textContent ?? '').includes(
                `${panelCase.scopeLabel} encountered an unexpected data issue`,
              ),
              `Expected scopeLabel "${panelCase.scopeLabel}" in alert`,
            );
          },
          { timeout: 4000 },
        );

        // Sibling panel stays mounted and readable
        await waitFor(() => {
          assert.ok(screen.getAllByText(panelCase.siblingText).length > 0);
        });

        // Clicking Reload View recovers the rejected panel chunk cleanly
        disposeFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(
          () => {
            assert.equal(
              harness.document.querySelector('[role="alert"]') === null,
              true,
              `Expected alert to clear after Reload View for ${panelCase.key}`,
            );
          },
          { timeout: 4000 },
        );

        await act(async () => {
          await harness.flushMicrotasks(10);
        });
        view.unmount();
      }
    } finally {
      resetLazyModuleFaults();
    }
  });

  test('isolates a render error in ContractHorizonView while keeping ContractExpiryCentre mounted and interactive', async () => {
    await Promise.all([
      import('./ContractExpiryCentre'),
      import('./ContractHorizonView'),
      import('../AppErrorBoundaryFallback'),
    ]);

    const expiringPlayer = makePlayer({
      id: 'p-exp-2',
      uid: 3001,
      name: 'Kobe Vermeulen',
      expires: '2027-06-30',
      contractExpiryMonths: 5,
    });

    const contractCentre = buildContractExpiryCentre({
      players: [makePlayerAdvice(expiringPlayer, 5)],
      staff: [],
      saveDate: '2027-01-01',
      decisions: {},
    });

    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [],
      audit: emptyAudit,
      expiringPlayerCount: 1,
      expiringStaffCount: 0,
      thinPositions: [],
      successionGapPositions: [],
    });

    const failingHorizonSummary: ContractHorizonSummary = {
      critical6m: [],
      warning12m: [],
      watch18m: [],
      secure18mPlus: [],
      wageAtRisk12m: 0,
      keyAssetsAtRisk: [],
      projectedWageFreed: 0,
      activeList: [],
    };
    Object.defineProperty(failingHorizonSummary, 'watch18m', {
      enumerable: true,
      get() {
        throw new Error('Simulated ContractHorizonView render failure');
      },
    });

    const recordedDecisions: Array<{ rowKey: string; decision: ContractDecision | null }> = [];
    console.error = () => {};

    render(
      <CurrencyProvider currencySymbol="€">
        <TransferDecisionsView
          decisions={decisions}
          audit={emptyAudit}
          contractCentre={contractCentre}
          contractHorizonSummary={failingHorizonSummary}
          contractHorizonTier="ALL"
          setContractHorizonTier={() => {}}
          thinPositions={[]}
          promoteInternalPositions={[]}
          successionGapPositions={[]}
          overstockedPositions={[]}
          shortlistByBucketCode={{}}
          scoutedTargets={[]}
          onSetContractDecision={(rowKey, decision) => {
            recordedDecisions.push({ rowKey, decision });
          }}
          onClearContractPlan={() => {}}
          onSelectPlayerById={() => {}}
          onSelectPlayer={() => {}}
          onOpenShortlistTarget={() => {}}
          onJumpToLoanTargets={() => {}}
        />
      </CurrencyProvider>,
    );

    await act(async () => {
      await harness.flushMicrotasks(10);
    });

    // ContractHorizonView boundary catches its error with its dedicated scopeLabel
    await waitFor(() => {
      const alert = harness.document.querySelector('[role="alert"]');
      assert.ok(alert, 'Expected Contract Horizon LazyBoundary alert to render');
      assert.match(
        alert.textContent ?? '',
        /Contract Horizon encountered an unexpected data issue/,
      );
    });

    // Sibling ContractExpiryCentre stays mounted and interactive
    assert.ok(
      screen.getByText('Kobe Vermeulen'),
      'Expected ContractExpiryCentre row to stay mounted',
    );
    const renewButton = screen.getByRole('button', { name: 'Renew' });
    fireEvent.click(renewButton);
    assert.equal(recordedDecisions.length, 1);
    assert.equal(recordedDecisions[0].decision, 'renew');
  });

  test('R870: decisions_loans focus opens loans in controlled and local state even when expiring is default-open, scrolls header, and consumes once', async () => {
    await Promise.all([
      import('./ContractExpiryCentre'),
      import('./ContractHorizonView'),
      import('./LoanStrategyView'),
    ]);

    const expiringPlayer = makePlayer({
      id: 'p-exp',
      name: 'Expiring Lead',
      contractExpiryMonths: 5,
    });
    const expiringAdvice = makePlayerAdvice(expiringPlayer, 5);
    const contractCentre = buildContractExpiryCentre({
      players: [expiringAdvice],
      staff: [],
      saveDate: '2027-01-15',
      decisions: {},
    });
    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [expiringAdvice],
      audit: emptyAudit,
      loansOutCount: 2,
      sellHighCount: 0,
      expiringPlayerCount: contractCentre.playerCount,
      expiringStaffCount: 0,
      thinPositions: [],
      successionGapPositions: [],
    });
    assert.equal(decisions.defaultOpenQueue, 'expiring');

    const horizonSummary: ContractHorizonSummary = {
      critical6m: [],
      warning12m: [],
      watch18m: [],
      secure18mPlus: [],
      wageAtRisk12m: 0,
      keyAssetsAtRisk: [],
      projectedWageFreed: 0,
      activeList: [],
    };

    const scrollCalls: ScrollIntoViewOptions[] = [];
    const consumed: number[] = [];
    const loanOpenChanges: boolean[] = [];
    const origScrollIntoView = harness.window.HTMLElement.prototype.scrollIntoView;
    harness.window.HTMLElement.prototype.scrollIntoView = function (
      arg?: boolean | ScrollIntoViewOptions,
    ) {
      scrollCalls.push(typeof arg === 'object' && arg ? arg : {});
    };

    try {
      let controlledLoansOpen = false;
      const { rerender } = render(
        <CurrencyProvider currencySymbol="€">
          <TransferDecisionsView
            decisions={decisions}
            audit={emptyAudit}
            contractCentre={contractCentre}
            contractHorizonSummary={horizonSummary}
            contractHorizonTier="ALL"
            setContractHorizonTier={() => {}}
            thinPositions={[]}
            promoteInternalPositions={[]}
            successionGapPositions={[]}
            overstockedPositions={[]}
            shortlistByBucketCode={{}}
            scoutedTargets={[]}
            onSetContractDecision={() => {}}
            onClearContractPlan={() => {}}
            onSelectPlayerById={() => {}}
            onSelectPlayer={() => {}}
            onOpenShortlistTarget={() => {}}
            onJumpToLoanTargets={() => {}}
            loansQueueOpen={controlledLoansOpen}
            onLoansQueueOpenChange={(next) => {
              controlledLoansOpen = next;
              loanOpenChanges.push(next);
            }}
            focusRequest={{ section: 'decisions_loans', requestId: 1 }}
            onConsumeFocusRequest={(id) => consumed.push(id)}
          />
        </CurrencyProvider>,
      );

      assert.deepEqual(loanOpenChanges, [true]);
      assert.deepEqual(consumed, [1]);
      assert.equal(scrollCalls.length, 1);
      assert.deepEqual(scrollCalls[0], { behavior: 'smooth', block: 'start' });

      // Simulate parent updating controlled loansQueueOpen=true
      rerender(
        <CurrencyProvider currencySymbol="€">
          <TransferDecisionsView
            decisions={decisions}
            audit={emptyAudit}
            contractCentre={contractCentre}
            contractHorizonSummary={horizonSummary}
            contractHorizonTier="ALL"
            setContractHorizonTier={() => {}}
            thinPositions={[]}
            promoteInternalPositions={[]}
            successionGapPositions={[]}
            overstockedPositions={[]}
            shortlistByBucketCode={{}}
            scoutedTargets={[]}
            onSetContractDecision={() => {}}
            onClearContractPlan={() => {}}
            onSelectPlayerById={() => {}}
            onSelectPlayer={() => {}}
            onOpenShortlistTarget={() => {}}
            onJumpToLoanTargets={() => {}}
            loansQueueOpen={true}
            onLoansQueueOpenChange={(next) => {
              controlledLoansOpen = next;
              loanOpenChanges.push(next);
            }}
            focusRequest={{ section: 'decisions_loans', requestId: 1 }}
            onConsumeFocusRequest={(id) => consumed.push(id)}
          />
        </CurrencyProvider>,
      );

      const loansBtn = screen.getByRole('button', { name: /Loan Decisions/i });
      assert.equal(loansBtn.getAttribute('aria-expanded'), 'true');

      // Manual collapse notifies parent with false and does not re-open
      fireEvent.click(loansBtn);
      assert.deepEqual(loanOpenChanges, [true, false]);
      assert.deepEqual(consumed, [1]);
    } finally {
      harness.window.HTMLElement.prototype.scrollIntoView = origScrollIntoView;
    }
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R870: decisions_expiring focus opens expiring when loans is default-open and respects prefers-reduced-motion', async () => {
    await Promise.all([
      import('./ContractExpiryCentre'),
      import('./ContractHorizonView'),
      import('./LoanStrategyView'),
    ]);

    const contractCentre = buildContractExpiryCentre({
      players: [],
      staff: [],
      saveDate: '2027-01-15',
      decisions: {},
    });
    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [],
      audit: emptyAudit,
      loansOutCount: 2,
      sellHighCount: 0,
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      thinPositions: [],
      successionGapPositions: [],
    });
    assert.equal(decisions.defaultOpenQueue, 'loans');

    const horizonSummary: ContractHorizonSummary = {
      critical6m: [],
      warning12m: [],
      watch18m: [],
      secure18mPlus: [],
      wageAtRisk12m: 0,
      keyAssetsAtRisk: [],
      projectedWageFreed: 0,
      activeList: [],
    };

    const scrollCalls: ScrollIntoViewOptions[] = [];
    const consumed: number[] = [];
    const origMatchMedia = harness.window.matchMedia;
    const origScrollIntoView = harness.window.HTMLElement.prototype.scrollIntoView;
    harness.window.matchMedia = ((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof harness.window.matchMedia;
    harness.window.HTMLElement.prototype.scrollIntoView = function (
      arg?: boolean | ScrollIntoViewOptions,
    ) {
      scrollCalls.push(typeof arg === 'object' && arg ? arg : {});
    };

    try {
      render(
        <CurrencyProvider currencySymbol="€">
          <TransferDecisionsView
            decisions={decisions}
            audit={emptyAudit}
            contractCentre={contractCentre}
            contractHorizonSummary={horizonSummary}
            contractHorizonTier="ALL"
            setContractHorizonTier={() => {}}
            thinPositions={[]}
            promoteInternalPositions={[]}
            successionGapPositions={[]}
            overstockedPositions={[]}
            shortlistByBucketCode={{}}
            scoutedTargets={[]}
            onSetContractDecision={() => {}}
            onClearContractPlan={() => {}}
            onSelectPlayerById={() => {}}
            onSelectPlayer={() => {}}
            onOpenShortlistTarget={() => {}}
            onJumpToLoanTargets={() => {}}
            focusRequest={{ section: 'decisions_expiring', requestId: 2 }}
            onConsumeFocusRequest={(id) => consumed.push(id)}
          />
        </CurrencyProvider>,
      );

      const expiringBtn = screen.getByRole('button', { name: /Contracts Expiring/i });
      assert.equal(expiringBtn.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(consumed, [2]);
      assert.equal(scrollCalls.length, 1);
      assert.deepEqual(scrollCalls[0], { behavior: 'instant', block: 'start' });

      // Manual collapse works afterward
      fireEvent.click(expiringBtn);
      assert.equal(expiringBtn.getAttribute('aria-expanded'), 'false');
    } finally {
      harness.window.matchMedia = origMatchMedia;
      harness.window.HTMLElement.prototype.scrollIntoView = origScrollIntoView;
    }
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });
});
