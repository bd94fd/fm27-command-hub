/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../../test/componentFixtures';
import { CurrencyProvider } from '../../context/CurrencyContext';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import { buildSquadTransferAudit, type SquadTransferAuditSummary } from '../../utils/transferAudit';
import { buildLoanWatchSummary } from '../../utils/loanWatch';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../../utils/usageSignals';
import { LoanStrategyView } from './LoanStrategyView';

function makeBaseAudit(): SquadTransferAuditSummary {
  return buildSquadTransferAudit(makeComponentSquad(), '14/03/2027', undefined, null, {
    competitionName: 'Challenger Pro League',
    leaguePosition: 2,
    totalClubs: 16,
  });
}

function makeLoanCandidateTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9001,
    name: 'Loan Starlet',
    age: 19,
    nationality: 'Belgium',
    primaryPosition: 'ST (C)',
    positions: ['ST (C)'],
    currentClub: 'Club Brugge',
    expires: '30/06/2028',
    contractExpiryMonths: 15,
    isFreeAgent: false,
    isLoanCandidate: true,
    demandedWageEur: 400,
    transferValue: 900_000,
    abilityStars: 3.5,
    potentialStars: 4.5,
    personality: 'Model Citizen',
    attributes: makeComponentPlayer().attributes,
    ...overrides,
  } as RecruitmentTarget;
}

describe('R591 LoanStrategyView behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders empty states for incoming, outgoing dev, wage-relief, and do-not-loan guardrails when all lists are empty', () => {
    const base = makeBaseAudit();
    const emptyAudit: SquadTransferAuditSummary = {
      ...base,
      loanAdvice: {
        ...base.loanAdvice,
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        wageReliefLoanFallbacks: [],
        doNotLoanGuardrails: [],
      },
    };

    render(
      <CurrencyProvider currencySymbol="€">
        <LoanStrategyView
          audit={emptyAudit}
          scoutedTargets={[]}
          onSelectPlayer={() => {}}
          onJumpToLoanTargets={() => {}}
        />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('Opportunistic Only'));
    assert.ok(screen.getByText('0 Prospects'));
    assert.ok(screen.getByText('0 Seniors'));
    assert.ok(screen.getByText(/Your core 4-3-3 positional depth is already covered internally/i));
    assert.ok(screen.getByText(/No 18–23yo developing prospects need an outgoing loan right now/i));
    assert.ok(screen.getByText(/No paid surplus seniors flagged for wage-relief loans/i));
    assert.ok(screen.getByText(/No U21 starters need protecting from a loan right now/i));
    assert.equal(screen.queryByRole('button', { name: /Shortlisted Loan Options/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Ask Analyst for Loan Plan/i }), null);
  });

  test('renders populated loan sections, LoanWatchSection, and fires jump, select, and analyst callbacks', () => {
    const base = makeBaseAudit();
    const devProspect = makeComponentPlayer({
      id: 'u21-dev',
      name: 'Noah De Cock',
      age: 19,
      position: 'M (C)',
      ability: 2.5,
      potential: 4.5,
    });
    const surplusSenior = makeComponentPlayer({
      id: 'surplus-1',
      name: 'Wouter Van Den Berg',
      age: 31,
      position: 'D (C)',
      wagePw: 3200,
    });
    const protectedU21 = makeComponentPlayer({
      id: 'u21-protect-1',
      name: 'Arthur Vermeeren Jr',
      age: 20,
      position: 'DM',
      ability: 4.0,
    });
    const protectedCore = makeComponentPlayer({
      id: 'u21-protect-2',
      name: 'Lars Peeters',
      age: 20,
      position: 'ST (C)',
      ability: 3.5,
    });

    const sampleAdviceItem = base.playerAdvice[0];
    const populatedAudit: SquadTransferAuditSummary = {
      ...base,
      loanAdvice: {
        ...base.loanAdvice,
        incomingLoanPriorities: [
          {
            bucketCode: 'ST',
            bucketLabel: 'Centre Forward',
            reason: 'Need Signing',
            rationale: 'Need a pacey backup striker without blocking the academy.',
            recommendedWageSplitLabel: '0–30% wage share',
            maxWeeklyWageSharePw: 600,
            targetRoles: 'Channel Forward / Poacher',
          },
        ],
        developmentLoansOut: [
          {
            ...sampleAdviceItem,
            player: devProspect,
            rationale: 'Blocked by senior midfielders.',
            recommendedMove: 'Loan to tier-3 starter role',
          },
        ],
        wageReliefLoanFallbacks: [
          {
            ...sampleAdviceItem,
            player: surplusSenior,
            primaryBucketCode: 'CB',
          },
        ],
        doNotLoanGuardrails: [
          {
            ...sampleAdviceItem,
            player: protectedU21,
            tags: ['Promote to Starter'],
          },
          {
            ...sampleAdviceItem,
            player: protectedCore,
            tags: ['First Team'],
          },
        ],
      },
    };

    const loanWatch = buildLoanWatchSummary({
      players: [
        makeComponentPlayer({
          id: 'loan-in-1',
          name: 'Cedric Loanee',
          onLoan: true,
        }),
      ],
      loansOut: [],
      saveDate: '14/03/2027',
      fastSync: false,
    });

    const jumpedBuckets: Array<string | undefined> = [];
    const selectedPlayers: PlayerRecord[] = [];
    const analystPrompts: string[] = [];

    render(
      <CurrencyProvider currencySymbol="£">
        <LoanStrategyView
          audit={populatedAudit}
          scoutedTargets={[makeLoanCandidateTarget()]}
          loanWatch={loanWatch}
          onJumpToLoanTargets={(bucket) => jumpedBuckets.push(bucket)}
          onSelectPlayer={(player) => selectedPlayers.push(player)}
          onSelectPlayerById={() => {}}
          onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        />
      </CurrencyProvider>,
    );

    // Header counts & singular labels
    assert.ok(screen.getByText('1 Prospect'));
    assert.ok(screen.getByText('1 Senior'));

    // Header CTA: Shortlisted Loan Options (1)
    fireEvent.click(screen.getByRole('button', { name: /Shortlisted Loan Options \(1\)/i }));
    assert.deepEqual(jumpedBuckets, [undefined]);

    // Bucket-specific jump button
    fireEvent.click(screen.getByRole('button', { name: /Filter Scouted Loan Candidates for ST/i }));
    assert.deepEqual(jumpedBuckets, [undefined, 'ST']);

    // Ask Analyst CTA
    fireEvent.click(screen.getByRole('button', { name: /Ask Analyst for Loan Plan/i }));
    assert.equal(analystPrompts.length, 1);
    assert.match(analystPrompts[0], /Incoming & Outgoing Loan Plan/i);

    // Outgoing dev loan player click
    fireEvent.click(screen.getByRole('button', { name: /Noah De Cock/i }));
    // Wage-relief senior player click
    fireEvent.click(screen.getByRole('button', { name: /Wouter Van Den Berg/i }));
    // Do-not-loan guardrail player clicks + Promote tag vs Core Starter fallback
    assert.ok(screen.getByText('Promote to Starter'));
    assert.ok(screen.getByText('Core Starter'));
    fireEvent.click(screen.getByRole('button', { name: /Arthur Vermeeren Jr/i }));

    assert.deepEqual(
      selectedPlayers.map((p) => p.id),
      ['u21-dev', 'surplus-1', 'u21-protect-1'],
    );

    // LoanWatchSection rendered
    assert.ok(screen.getByText(/Cedric Loanee/i));
  });

  test('R797: emits loan_strategy_drilldown_clicked for header CTA and position card buttons and respects opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r797_loan_strategy_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const base = makeBaseAudit();
      const populatedAudit: SquadTransferAuditSummary = {
        ...base,
        loanAdvice: {
          ...base.loanAdvice,
          incomingLoanPriorities: [
            {
              bucketCode: 'ST',
              bucketLabel: 'Centre Forward',
              reason: 'Need Signing',
              rationale: 'Need a pacey backup striker.',
              recommendedWageSplitLabel: '0–30% wage share',
              maxWeeklyWageSharePw: 600,
              targetRoles: 'Poacher',
            },
          ],
        },
      };

      const jumpedBuckets: Array<string | undefined> = [];
      render(
        <CurrencyProvider currencySymbol="£">
          <LoanStrategyView
            audit={populatedAudit}
            scoutedTargets={[makeLoanCandidateTarget()]}
            onJumpToLoanTargets={(bucket) => jumpedBuckets.push(bucket)}
            onSelectPlayer={() => {}}
          />
        </CurrencyProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: /Shortlisted Loan Options \(1\)/i }));
      fireEvent.click(
        screen.getByRole('button', { name: /Filter Scouted Loan Candidates for ST/i }),
      );

      assert.deepEqual(jumpedBuckets, [undefined, 'ST']);
      assert.equal(captured.length, 2);
      assert.equal(captured[0].event, 'loan_strategy_drilldown_clicked');
      assert.equal(captured[0].properties?.source, 'header_cta');
      assert.equal(captured[0].properties?.has_position_filter, false);

      assert.equal(captured[1].event, 'loan_strategy_drilldown_clicked');
      assert.equal(captured[1].properties?.source, 'position_card');
      assert.equal(captured[1].properties?.has_position_filter, true);

      // Opt-out suppresses subsequent clicks
      setUsageSignalsEnabled(false);
      fireEvent.click(screen.getByRole('button', { name: /Shortlisted Loan Options \(1\)/i }));
      assert.equal(captured.length, 2);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R805: excludes free agents and capped targets from loan candidate count and expands wage-relief & guardrail lists beyond 6 rows', () => {
    const base = makeBaseAudit();
    const sampleAdviceItem = base.playerAdvice[0];
    const wageReliefList = Array.from({ length: 8 }, (_, idx) => ({
      ...sampleAdviceItem,
      player: makeComponentPlayer({
        id: `wage-relief-${idx + 1}`,
        name: `Surplus Senior ${idx + 1}`,
        age: 30,
        position: 'D (C)',
        wagePw: 2500 + idx * 100,
      }),
      primaryBucketCode: 'CB' as const,
    }));
    const guardrailsList = Array.from({ length: 8 }, (_, idx) => ({
      ...sampleAdviceItem,
      player: makeComponentPlayer({
        id: `guardrail-${idx + 1}`,
        name: `Protected U21 ${idx + 1}`,
        age: 19,
        position: 'M (C)',
        ability: 3.5,
      }),
      tags: ['Promote to Starter'],
    }));

    const auditWithLongLists: SquadTransferAuditSummary = {
      ...base,
      loanAdvice: {
        ...base.loanAdvice,
        wageReliefLoanFallbacks: wageReliefList,
        doNotLoanGuardrails: guardrailsList,
      },
    };

    render(
      <CurrencyProvider currencySymbol="€">
        <LoanStrategyView
          audit={auditWithLongLists}
          scoutedTargets={[
            makeLoanCandidateTarget({ uid: 9101, name: 'Valid Loanee' }),
            makeLoanCandidateTarget({ uid: 9102, name: 'Free Agent Mistagged', isFreeAgent: true }),
            makeLoanCandidateTarget({
              uid: 9103,
              name: 'Capped Not For Sale',
              transferValueState: 'capped',
            }),
          ]}
          realisticLoanCount={1}
          onJumpToLoanTargets={() => {}}
          onSelectPlayer={() => {}}
        />
      </CurrencyProvider>,
    );

    // Only the 1 valid contracted loan candidate counts (free agent & capped excluded)
    assert.ok(
      screen.getByRole('button', { name: /Shortlisted Loan Options \(1 realistic \/ 1\)/i }),
    );

    // Initially shows 6 rows and hides 7th & 8th in both panels
    assert.ok(screen.getByRole('button', { name: /Surplus Senior 6/i }));
    assert.ok(screen.queryByRole('button', { name: /Surplus Senior 7/i }) === null);
    assert.ok(screen.getByRole('button', { name: /Protected U21 6/i }));
    assert.ok(screen.queryByRole('button', { name: /Protected U21 7/i }) === null);

    const expandButtons = screen.getAllByRole('button', { name: /Show 2 more players/i });
    assert.equal(expandButtons.length, 2);

    // Expand wage-relief list -> reveals 7 & 8
    fireEvent.click(expandButtons[0]);
    assert.ok(screen.getByRole('button', { name: /Surplus Senior 7/i }));
    assert.ok(screen.getByRole('button', { name: /Surplus Senior 8/i }));

    // Expand guardrails list -> reveals 7 & 8
    fireEvent.click(expandButtons[1]);
    assert.ok(screen.getByRole('button', { name: /Protected U21 7/i }));
    assert.ok(screen.getByRole('button', { name: /Protected U21 8/i }));

    // Collapse first list back to 6 rows
    const collapseButtons = screen.getAllByRole('button', { name: /Show fewer/i });
    assert.equal(collapseButtons.length, 2);
    fireEvent.click(collapseButtons[0]);
    assert.ok(screen.queryByRole('button', { name: /Surplus Senior 7/i }) === null);
  });

  test('R838: wraps league standing calibration StatusBadge inside a min-w-0 container', () => {
    const base = makeBaseAudit();
    const audit: SquadTransferAuditSummary = {
      ...base,
      leagueLevelCalibration: {
        ...base.leagueLevelCalibration,
        standingContextLabel: 'Domestic Division (Top-Flight Club)',
      },
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <LoanStrategyView
          audit={audit}
          scoutedTargets={[]}
          onJumpToLoanTargets={() => {}}
          onSelectPlayer={() => {}}
        />
      </CurrencyProvider>,
    );

    const calibrationBadge = screen.getByText('Domestic Division (Top-Flight Club)');
    const badgeTokens = calibrationBadge.className.split(/\s+/);
    assert.ok(badgeTokens.includes('whitespace-normal'));
    assert.ok(badgeTokens.includes('max-w-full'));
    assert.ok(badgeTokens.includes('text-left'));
    const headingRow = calibrationBadge.parentElement;
    assert.ok(headingRow !== null);
    assert.ok(headingRow.className.split(/\s+/).includes('min-w-0'));
    const headerContainer = headingRow.parentElement;
    assert.ok(headerContainer !== null);
    assert.ok(headerContainer.className.split(/\s+/).includes('min-w-0'));
  });

  test('R940: emits analyst_handoff_clicked with surface loan_strategy before onAskAnalyst', async () => {
    const callOrder: string[] = [];
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r940_loan_strategy_handoff_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              callOrder.push(`telemetry:${event}`);
              captured.push({ event, properties });
            },
          }),
        },
      );

      render(
        <CurrencyProvider currencySymbol="£">
          <LoanStrategyView
            audit={makeBaseAudit()}
            scoutedTargets={[]}
            onJumpToLoanTargets={() => {}}
            onSelectPlayer={() => {}}
            onAskAnalyst={() => {
              callOrder.push('onAskAnalyst');
            }}
          />
        </CurrencyProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst for Loan Plan/i }));
      assert.deepEqual(callOrder, ['telemetry:analyst_handoff_clicked', 'onAskAnalyst']);
      assert.deepEqual(captured, [
        {
          event: 'analyst_handoff_clicked',
          properties: {
            app_version: '1.0.0',
            surface: 'loan_strategy',
          },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
