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
});
