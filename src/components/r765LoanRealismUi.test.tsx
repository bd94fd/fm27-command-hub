/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R765 component tests:
 * - ShortlistFilterDrawer: Loan Realism dropdown options & callback
 * - ShortlistView: loan realism badges on cards, quick Loan Realism dropdown under Loans chip, and realistic loan drilldown
 * - ScoutTargetDetailModal: Loan Availability & Promise panel for Realistic, Stretch (unverified), and Unavailable targets
 * - LoanStrategyView: Shortlisted Loan Options header button showing realistic loan count alongside total candidates
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentSquad } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import type { RecruitmentTarget } from '../types/fmSave';
import { DEFAULT_CLUB_DNA_WEIGHTS } from '../utils/clubDnaWeightsSchema';
import { evaluateInGameShortlist } from '../utils/shortlistAdviceEngine';
import { attachBidRealismToShortlistAudit } from '../utils/shortlistBidRealism';
import { buildSquadTransferAudit } from '../utils/transferAudit';
import type { ShortlistLoanRealismFilter } from '../utils/shortlistFilterEngine';
import { ScoutTargetDetailModal } from './ScoutTargetDetailModal';
import { ShortlistFilterDrawer } from './recruitment/ShortlistFilterDrawer';
import { ShortlistView } from './recruitment/ShortlistView';
import { LoanStrategyView } from './recruitment/LoanStrategyView';

function makeLoanTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9801,
    name: "Callum O'Hare",
    age: 21,
    nationality: 'England',
    currentClub: 'Brighton U21',
    primaryPosition: 'D (R)',
    positionRatings: { 'D (R)': 20, 'WB (R)': 18 },
    preferredFoot: 'Right',
    heightCm: 179,
    personality: 'Professional',
    isFreeAgent: false,
    isLoanCandidate: true,
    expires: '30/06/2028',
    contractExpiryMonths: 24,
    currentWagePw: 3_500,
    demandedWageEur: 3_500,
    transferValue: 6_000_000,
    transferValueState: 'ok',
    shortlistOrigin: 'in_game_shortlist',
    playerReputation: 5200,
    clubReputation: 6400,
    squadStatus: 'Fringe Player',
    clubCountry: 'England',
    attributes: {
      pace: 16,
      acceleration: 16,
      stamina: 16,
      tackling: 16,
      marking: 15,
      positioning: 16,
      crossing: 15,
      passing: 15,
      dribbling: 15,
      firstTouch: 15,
      technique: 15,
      decisions: 16,
      anticipation: 16,
      composure: 15,
      concentration: 15,
      teamwork: 16,
      offTheBall: 15,
      workRate: 16,
      determination: 16,
    },
    ...overrides,
  };
}

describe('R765 Loan Realism UI component suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ matchMedia: () => false });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('ShortlistFilterDrawer renders Loan Realism select with all four options and updates state', () => {
    let selected: ShortlistLoanRealismFilter = 'ALL';
    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistFilterDrawer
          filtersOpen={true}
          numericRanges={{}}
          setNumericRanges={() => {}}
          preferredFoot="ALL"
          setPreferredFoot={() => {}}
          nationalityFilter=""
          setNationalityFilter={() => {}}
          hasReleaseClauseOnly={false}
          setHasReleaseClauseOnly={() => {}}
          loanRealism="ALL"
          setLoanRealism={(next) => {
            selected = typeof next === 'function' ? next(selected) : next;
          }}
          ipRoleFilter="ALL"
          setIpRoleFilter={() => {}}
          oopRoleFilter="ALL"
          setOopRoleFilter={() => {}}
          roleMatchMode="fit"
          setRoleMatchMode={() => {}}
          roleFitMinPct={75}
          setRoleFitMinPct={() => {}}
          attributeRules={[]}
          setAttributeRules={() => {}}
          presets={[]}
          activePresetId={null}
          onApplyPreset={() => {}}
          onSavePreset={() => {}}
          onRenamePreset={() => {}}
          onDeletePreset={() => {}}
          hasAnyActiveFilter={false}
          onResetFilters={() => {}}
        />
      </CurrencyProvider>,
    );

    const select = screen.getByLabelText('Loan Realism') as HTMLSelectElement;
    assert.ok(select);
    assert.deepEqual(
      Array.from(select.options).map((o) => o.value),
      ['ALL', 'REALISTIC', 'REALISTIC_OR_STRETCH', 'HIDE_UNAVAILABLE'],
    );
    fireEvent.change(select, { target: { value: 'REALISTIC' } });
    assert.equal(selected, 'REALISTIC');
  });

  test('ShortlistView renders loan realism badges and filters Realistic Only from Loans chip and drilldown', () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-08-01', {
      balanceNum: 5_000_000,
      transferBudgetRemaining: 500_000,
      wageBudgetWeekly: 500_000,
      wagePayrollWeekly: 350_000,
    });

    const realisticTarget = makeLoanTarget({
      uid: 9801,
      name: "Callum O'Hare",
      age: 21,
      squadStatus: 'Fringe Player',
    });
    const unavailableTarget = makeLoanTarget({
      uid: 9802,
      name: 'Ben White',
      age: 26,
      squadStatus: 'Regular Starter',
    });
    const unverifiedTarget = makeLoanTarget({
      uid: 9803,
      name: 'Unknown Status Loanee',
      age: 20,
      squadStatus: undefined,
    });

    const base = evaluateInGameShortlist({
      shortlistTargets: [realisticTarget, unavailableTarget, unverifiedTarget],
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 500_000,
    });
    const shortlistAudit = attachBidRealismToShortlistAudit(base, {
      audit,
      transferBudgetRemaining: 500_000,
      managedClubReputation: 7000,
    });

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={shortlistAudit}
          trackedTargets={[]}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          drilldown={{
            tier: 'LOAN',
            position: 'ALL',
            loanRealism: 'REALISTIC',
            requestId: 1,
          }}
        />
      </CurrencyProvider>,
    );

    // Pre-filtered to realistic loans by drilldown; positive loan realism collapses into "+N more" when card hits 2-pill cap
    assert.ok(screen.queryByLabelText("Select Callum O'Hare") !== null);
    assert.ok(screen.queryByLabelText('Select Ben White') === null);
    assert.ok(screen.queryByLabelText('Select Unknown Status Loanee') === null);
    const callumOverflowBtn = screen.queryByRole('button', { name: /Show \d+ more status tag/i });
    if (callumOverflowBtn) {
      fireEvent.click(callumOverflowBtn);
    }
    assert.ok(screen.queryByText('Loan: Realistic · Rotation') !== null);

    // Quick Loan Realism selector is visible and switches to All to reveal Unavailable badge
    const quickSelect = screen.getByLabelText('Quick Loan Realism filter') as HTMLSelectElement;
    assert.equal(quickSelect.value, 'REALISTIC');
    fireEvent.change(quickSelect, { target: { value: 'ALL' } });
    assert.ok(screen.queryByLabelText('Select Ben White') !== null);
    assert.ok(screen.queryByText('Loan: Unavailable') !== null);
    assert.ok(screen.queryByText('Loan: Stretch · Rotation') !== null);
  });

  test('ScoutTargetDetailModal renders Loan Availability & Promise panel with status, promise, offered role, and reasons', () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-08-01', {
      balanceNum: 5_000_000,
      transferBudgetRemaining: 500_000,
      wageBudgetWeekly: 500_000,
      wagePayrollWeekly: 350_000,
    });

    const target = makeLoanTarget({
      uid: 9810,
      name: "Callum O'Hare",
      age: 21,
      squadStatus: 'Fringe Player',
    });
    const base = evaluateInGameShortlist({
      shortlistTargets: [target],
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 500_000,
    });
    const [advice] = attachBidRealismToShortlistAudit(base, {
      audit,
      transferBudgetRemaining: 500_000,
      managedClubReputation: 7000,
    }).items;

    render(
      <CurrencyProvider currencySymbol="£">
        <ScoutTargetDetailModal
          target={target}
          squadPlayers={squad}
          shortlistAdvice={advice}
          agentQuote={null}
          clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
          onClose={() => {}}
          onAskAnalyst={() => {}}
          onToggleTrack={() => {}}
          isTracked={false}
        />
      </CurrencyProvider>,
    );

    const panel = screen.getByTestId('loan-availability-promise-panel');
    assert.ok(panel);
    assert.match(panel.textContent ?? '', /Loan Availability & Promise/);
    assert.match(panel.textContent ?? '', /Realistic/);
    assert.match(panel.textContent ?? '', /Fringe Player/);
    assert.match(panel.textContent ?? '', /Squad Player/);
    assert.match(panel.textContent ?? '', /Your Offered Role/);
  });

  test('LoanStrategyView displays realistic loan count alongside total candidates in Shortlisted Loan Options button', () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-08-01', {
      balanceNum: 5_000_000,
      transferBudgetRemaining: 500_000,
      wageBudgetWeekly: 500_000,
      wagePayrollWeekly: 350_000,
    });
    const targets = [
      makeLoanTarget({ uid: 9821, name: 'Loan A', squadStatus: 'Fringe Player' }),
      makeLoanTarget({ uid: 9822, name: 'Loan B', squadStatus: 'Regular Starter' }),
      makeLoanTarget({ uid: 9823, name: 'Loan C', squadStatus: 'Important Player' }),
    ];
    let jumped = false;

    render(
      <CurrencyProvider currencySymbol="£">
        <LoanStrategyView
          audit={audit}
          scoutedTargets={targets}
          realisticLoanCount={1}
          onSelectPlayer={() => {}}
          onJumpToLoanTargets={() => {
            jumped = true;
          }}
        />
      </CurrencyProvider>,
    );

    const btn = screen.getByRole('button', {
      name: /Shortlisted Loan Options \(1 realistic \/ 3\)/i,
    });
    assert.ok(btn);
    fireEvent.click(btn);
    assert.equal(jumped, true);
  });
});
