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
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import { buildSquadTransferAudit, type PositionBucketCode } from '../../utils/transferAudit';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { PositionalNeed, SquadAudit } from './recruitmentTypes';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import { PositionalDepthView } from './PositionalDepthView';

function makeNeed(overrides: Partial<PositionalNeed> = {}): PositionalNeed {
  return {
    code: 'ST',
    label: 'Striker',
    currentCount: 2,
    effectiveReadyCount: 2,
    totalWithCoverCount: 2,
    idealMin: 2,
    idealMax: 3,
    status: 'Balanced',
    hasSuccessionGap: false,
    seniorPrimaryPlayers: [],
    secondaryCoverPlayers: [],
    firstTeamReadyYouthPlayers: [],
    academyProspectPlayers: [],
    youthReservePlayers: [],
    onLoanPlayers: [],
    players: [],
    scoutProfile: 'Target a mobile Channel Forward with pace 14+.',
    ...overrides,
  };
}

function makeShortlistMatch(
  overrides: Partial<ShortlistTargetAdvice> & {
    targetOverrides?: Partial<RecruitmentTarget>;
  } = {},
): ShortlistTargetAdvice {
  const { targetOverrides, ...rest } = overrides;
  const target: RecruitmentTarget = {
    uid: 7001,
    name: 'Kieran Dewsbury',
    age: 22,
    nationality: 'Belgium',
    primaryPosition: 'ST (C)',
    currentClub: 'Anderlecht',
    currentWagePw: 1800,
    transferValue: 500_000,
    expires: '30/06/2028',
    isFreeAgent: false,
    contractExpiryMonths: 15,
    demandedWageEur: 1800,
    personality: 'Model Citizen',
    attributes: makeComponentPlayer().attributes,
    ...targetOverrides,
  };
  return {
    target,
    syntheticPlayer: makeComponentPlayer({
      id: `t-${target.uid}`,
      uid: target.uid,
      name: target.name,
    }),
    bucketCode: 'ST',
    exactSlot: 'STC',
    tier: 'fills_gap_now',
    tierLabel: 'Gap Filler',
    badgeTone: 'emerald',
    priorityScore: 85,
    isActionable: true,
    bestIpRole: 'Channel Forward',
    bestOopRole: 'Pressing Centre Forward',
    ipRoleFitPct: 82,
    oopRoleFitPct: 79,
    dnaFitPct: 80,
    archetypeName: 'Direct Runner',
    archetypeScore: 81,
    targetIncumbent: null,
    incumbentRoleLabel: null,
    comparison: null,
    footballDelta: null,
    budget: {
      passesBudgetGate: true,
      dealRoute: 'cash_fee',
      estimatedFee: 500_000,
      feeLabel: '£500K',
      expectedWagePw: 1800,
      netWeeklyWageDelta: null,
      budgetSummary: 'Within budget',
      whenViableNote: null,
    },
    character: {
      modifier: 5,
      personalityLabel: 'Model Citizen',
      positiveSignals: ['Model Citizen'],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: 'Fits striker gap',
    howFitsNow: 'Ready to rotate',
    howFitsFuture: 'High upside',
    whyUpgradeOrHold: 'Fills immediate need',
    dealStructureAdvice: 'Permanent transfer',
    ...rest,
  };
}

function makeEmptyShortlistBuckets(): Record<PositionBucketCode, ShortlistTargetAdvice[]> {
  return {
    GK: [],
    RB: [],
    CB: [],
    LB: [],
    DM: [],
    CM: [],
    AM: [],
    W: [],
    ST: [],
  };
}

describe('PositionalDepthView', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders all depth status cards, shortlist matches, promotion callouts, and player sections with click callbacks', () => {
    const baseAudit = buildSquadTransferAudit(makeComponentSquad(), '14/03/2027');

    const seniorTeenStarter = makeComponentPlayer({
      id: 'st-teen',
      name: 'Niels Verheyen',
      age: 19,
      ability: 4.0,
      potential: 4.5,
      position: 'ST (C)',
      wagePw: 1500,
    });
    const seniorSurplus = makeComponentPlayer({
      id: 'cm-surplus',
      name: 'Bram Surplus',
      age: 30,
      ability: 2.5,
      potential: 2.5,
      position: 'M (C)',
      status: 'Surplus',
      wagePw: 2200,
    });
    const readyYouthStarter = makeComponentPlayer({
      id: 'rb-ready-1',
      name: 'Daan Ready',
      age: 19,
      ability: 3.8,
      potential: 4.5,
      position: 'D (R)',
      wagePw: 400,
    });
    const readyYouthRotation = makeComponentPlayer({
      id: 'rb-ready-2',
      name: 'Senne Rotation',
      age: 20,
      ability: 3.2,
      potential: 4.0,
      position: 'D (R)',
      wagePw: 350,
    });
    const coverPlayer = makeComponentPlayer({
      id: 'cov-1',
      name: 'Milo Cover',
      age: 24,
      position: 'M (C), ST (C)',
    });
    const devProspect = makeComponentPlayer({
      id: 'yth-dev',
      name: 'Liam Developing',
      age: 18,
      ability: 2.5,
      potential: 4.5,
      position: 'D (C)',
    });
    const rawProspect = makeComponentPlayer({
      id: 'yth-raw',
      name: 'Finn Raw',
      age: 17,
      ability: 1.5,
      potential: 3.0,
      position: 'D (C)',
    });
    const loanInPlayer = makeComponentPlayer({
      id: 'loan-in-1',
      name: 'Tibo Borrowed',
      age: 21,
      ability: 3.5,
      potential: 4.0,
      position: 'ST (C)',
      onLoan: true,
    });

    const thinNeed = makeNeed({
      code: 'ST',
      label: 'Striker',
      status: 'Need Signing',
      currentCount: 1,
      effectiveReadyCount: 1,
      idealMin: 2,
      idealMax: 3,
      seniorPrimaryPlayers: [seniorTeenStarter],
      secondaryCoverPlayers: [coverPlayer],
      onLoanPlayers: [loanInPlayer],
      scoutProfile: 'Sign a pressing striker with pace 15+.',
    });

    const promoteNeed = makeNeed({
      code: 'RB',
      label: 'Right-Back',
      status: 'Promote Internal',
      currentCount: 0,
      effectiveReadyCount: 2,
      idealMin: 2,
      idealMax: 2,
      seniorPrimaryPlayers: [],
      firstTeamReadyYouthPlayers: [readyYouthStarter, readyYouthRotation],
    });

    const successionNeed = makeNeed({
      code: 'CB',
      label: 'Centre-Back',
      status: 'Balanced',
      hasSuccessionGap: true,
      currentCount: 3,
      effectiveReadyCount: 3,
      idealMin: 3,
      idealMax: 4,
      seniorPrimaryPlayers: [],
      academyProspectPlayers: [devProspect, rawProspect],
    });

    const overstockedNeed = makeNeed({
      code: 'CM',
      label: 'Central Midfield',
      status: 'Overstocked',
      currentCount: 6,
      effectiveReadyCount: 6,
      idealMin: 3,
      idealMax: 4,
      seniorPrimaryPlayers: [seniorSurplus],
    });

    const audit: SquadAudit = {
      ...baseAudit,
      tierBenchmarks: {
        ...baseAudit.tierBenchmarks,
        firstTeamRotationFloor: 3.0,
        firstTeamStarterFloor: 3.5,
      },
      positionalNeeds: [thinNeed, promoteNeed, successionNeed, overstockedNeed],
    };

    const shortlistByBucketCode = makeEmptyShortlistBuckets();
    const actionableMatch = makeShortlistMatch({
      targetOverrides: { uid: 7001, name: 'Arne Target' },
      isActionable: true,
      tier: 'fills_gap_now',
      tierLabel: 'Gap Filler',
    });
    const blockedMatch = makeShortlistMatch({
      targetOverrides: { uid: 7002, name: 'Benoit Blocked' },
      isActionable: false,
      tier: 'monitor_budget_blocked',
      tierLabel: 'Budget Blocked',
    });
    const ignoredMatch = makeShortlistMatch({
      targetOverrides: { uid: 7003, name: 'Ignored Below' },
      isActionable: false,
      tier: 'below_squad_level',
      tierLabel: 'Below Level',
    });
    shortlistByBucketCode.ST = [actionableMatch, blockedMatch, ignoredMatch];
    // CB has succession gap with 0 shortlist matches to exercise empty shortlist fallback
    shortlistByBucketCode.CB = [];

    const selectedPlayers: PlayerRecord[] = [];
    const openedTargets: RecruitmentTarget[] = [];

    render(
      <PositionalDepthView
        audit={audit}
        thinPositions={[thinNeed]}
        promoteInternalPositions={[promoteNeed]}
        successionGapPositions={[successionNeed]}
        overstockedPositions={[overstockedNeed]}
        shortlistByBucketCode={shortlistByBucketCode}
        onSelectPlayer={(p) => selectedPlayers.push(p)}
        onOpenShortlistTarget={(t) => openedTargets.push(t)}
      />,
    );

    // Summary bar counts
    assert.ok(screen.getByText('Need Signing: 1'));
    assert.ok(screen.getByText('Promote Internal: 1'));
    assert.ok(screen.getByText('Succession: 1'));
    assert.ok(screen.getByText('Overstocked: 1'));

    // Need Signing card + versatile cover + shortlist matches (filtered to actionable + monitor_budget_blocked)
    assert.ok(screen.getByText(/First-Team Primary Gap \(1\/2 ready, 1 versatile cover\)/));
    assert.ok(screen.getByText('Sign a pressing striker with pace 15+.'));
    assert.ok(screen.getByText('On Your In-Game Shortlist (1 Budget-Ready)'));
    assert.ok(screen.getByText(/Arne Target/));
    assert.ok(screen.getByText(/Benoit Blocked/));
    assert.equal(screen.queryByText(/Ignored Below/) === null, true);

    // Promote Internal card (plural options) + ready youth labels + empty senior slot note
    assert.ok(screen.getByText(/Promote 2 First-Team Ready U21 Options/));
    assert.ok(screen.getByText('0 assigned to Senior slot — promote Ready U21 below'));
    assert.ok(screen.getByText('Starter Level'));
    assert.ok(screen.getByText('Rotation Ready'));

    // Succession Gap card + empty shortlist fallback + empty senior primary + academy prospect tiers
    assert.ok(screen.getByText(/All senior primary options are/));
    assert.ok(screen.getByText(/No matching CB on your in-game shortlist yet/));
    assert.ok(screen.getByText('No senior primary options'));
    assert.ok(screen.getByText('Developing U21'));
    assert.ok(screen.getByText('Raw Academy'));
    assert.ok(screen.getByText('High Ceiling'));

    // Overstocked card + Young Starter & Surplus tags
    assert.ok(screen.getByText(/Senior primary depth is overstocked \(6 vs ideal 3–4\)/));
    assert.ok(screen.getByText('Young Starter'));
    assert.ok(screen.getByText('Surplus'));

    // Click handlers across every section
    fireEvent.click(screen.getByText(/Arne Target/).closest('button')!);
    assert.equal(openedTargets.length, 1);
    assert.equal(openedTargets[0].uid, 7001);

    fireEvent.click(screen.getByText('Niels Verheyen').closest('button')!);
    const readyYouthBtn = screen
      .getAllByText(/Daan Ready/)
      .map((el: HTMLElement) => el.closest('button'))
      .find((btn: HTMLButtonElement | null): btn is HTMLButtonElement => btn !== null);
    assert.equal(readyYouthBtn !== undefined, true);
    fireEvent.click(readyYouthBtn!);
    fireEvent.click(screen.getByText('Milo Cover').closest('button')!);
    fireEvent.click(screen.getByText(/Liam Developing/).closest('button')!);
    fireEvent.click(screen.getByText('Tibo Borrowed').closest('button')!);

    assert.deepEqual(
      selectedPlayers.map((p) => p.id),
      ['st-teen', 'rb-ready-1', 'cov-1', 'yth-dev', 'loan-in-1'],
    );
  });

  test('renders singular Promote Internal wording and Need Signing without secondary cover', () => {
    const baseAudit = buildSquadTransferAudit(makeComponentSquad(), '14/03/2027');
    const singleReady = makeComponentPlayer({
      id: 'lb-ready-1',
      name: 'Kobe Solo',
      age: 19,
      ability: 3.4,
      potential: 4.0,
      position: 'D (L)',
    });
    const promoteSingle = makeNeed({
      code: 'LB',
      label: 'Left-Back',
      status: 'Promote Internal',
      currentCount: 1,
      effectiveReadyCount: 2,
      idealMin: 2,
      idealMax: 2,
      firstTeamReadyYouthPlayers: [singleReady],
    });
    const thinNoCover = makeNeed({
      code: 'DM',
      label: 'Defensive Midfield',
      status: 'Need Signing',
      currentCount: 0,
      effectiveReadyCount: 0,
      idealMin: 2,
      idealMax: 2,
      secondaryCoverPlayers: [],
    });

    const audit: SquadAudit = {
      ...baseAudit,
      positionalNeeds: [promoteSingle, thinNoCover],
    };

    const view = render(
      <PositionalDepthView
        audit={audit}
        thinPositions={[thinNoCover]}
        promoteInternalPositions={[promoteSingle]}
        successionGapPositions={[]}
        overstockedPositions={[]}
        onSelectPlayer={() => {}}
      />,
    );

    assert.ok(screen.getByText(/Promote 1 First-Team Ready U21 Option$/));
    assert.ok(screen.getByText('First-Team Primary Gap (0/2 ready)'));
    const h3Headings = Array.from(view.container.querySelectorAll('h3')).map((el) =>
      el.textContent?.trim(),
    );
    assert.deepEqual(h3Headings, ['Left-Back', 'Defensive Midfield']);
    assert.equal(view.container.querySelectorAll('h4').length, 0);
  });

  test('wraps senior, ready youth, and academy player rows with 44px mobile targets and wrapping status badges', () => {
    const baseAudit = buildSquadTransferAudit(makeComponentSquad(), '14/03/2027');

    const seniorTeenSurplus = makeComponentPlayer({
      id: 'st-teen-surplus',
      name: 'Jean-Baptiste Van Der Linden',
      age: 19,
      ability: 4.0,
      potential: 4.5,
      position: 'ST (C)',
      status: 'Surplus',
      wagePw: 1850,
    });
    const readyYouth = makeComponentPlayer({
      id: 'st-ready-youth',
      name: 'Matteo Vandersteen',
      age: 19,
      ability: 3.8,
      potential: 4.5,
      position: 'ST (C)',
      wagePw: 500,
    });
    const academyProspect = makeComponentPlayer({
      id: 'st-academy',
      name: 'Kylian De Schepper',
      age: 17,
      ability: 2.2,
      potential: 4.5,
      position: 'ST (C)',
      wagePw: 150,
    });

    const stNeed = makeNeed({
      code: 'ST',
      label: 'Striker',
      seniorPrimaryPlayers: [seniorTeenSurplus],
      firstTeamReadyYouthPlayers: [readyYouth],
      academyProspectPlayers: [academyProspect],
    });

    const audit: SquadAudit = {
      ...baseAudit,
      positionalNeeds: [stNeed],
    };

    render(
      <PositionalDepthView
        audit={audit}
        thinPositions={[]}
        promoteInternalPositions={[]}
        successionGapPositions={[]}
        overstockedPositions={[]}
        onSelectPlayer={() => {}}
      />,
    );

    const assertWrappingPlayerRow = (playerNamePattern: RegExp) => {
      const btn = screen.getByText(playerNamePattern).closest('button') as HTMLButtonElement;
      assert.ok(btn, `expected button row for ${playerNamePattern}`);
      assert.match(btn.className, /\bflex-wrap\b/);
      assert.match(btn.className, /\bmin-h-\[44px\]/);
      assert.match(btn.className, /\bdesktop-shell:min-h-0\b/);

      const leftCol = btn.firstElementChild as HTMLElement;
      assert.match(leftCol.className, /\bflex-\[1_1_8rem\]/);
      assert.match(leftCol.className, /\bmin-w-0\b/);

      const rating = btn.lastElementChild as HTMLElement;
      assert.match(rating.className, /\bshrink-0\b/);
      assert.match(rating.className, /\bml-auto\b/);
    };

    assertWrappingPlayerRow(/Jean-Baptiste Van Der Linden/);
    assertWrappingPlayerRow(/Matteo Vandersteen/);
    assertWrappingPlayerRow(/Kylian De Schepper/);

    const youngStarterBadge = screen.getByText('Young Starter');
    assert.match(youngStarterBadge.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(youngStarterBadge.className, /\bwhitespace-nowrap\b/);

    const surplusBadge = screen.getByText('Surplus');
    assert.match(surplusBadge.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(surplusBadge.className, /\bwhitespace-nowrap\b/);
  });

  test('R942: emits positional_depth_item_clicked for shortlist targets and all 5 squad depth groups', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r942_positional_depth' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );
    const stripAppVersion = (props?: Record<string, unknown>) => {
      const { app_version: _v, ...rest } = props ?? {};
      return rest;
    };

    try {
      const baseAudit = buildSquadTransferAudit(makeComponentSquad(), '14/03/2027');
      const senior = makeComponentPlayer({ id: 'p-sen', name: 'Senior Striker', age: 27 });
      const readyYouth = makeComponentPlayer({ id: 'p-rdy', name: 'Ready Youth', age: 19 });
      const cover = makeComponentPlayer({ id: 'p-cov', name: 'Cover Forward', position: 'AM (C)' });
      const academy = makeComponentPlayer({ id: 'p-aca', name: 'Academy Teen', age: 17 });
      const loanIn = makeComponentPlayer({ id: 'p-lon', name: 'Loaned Striker', age: 22 });
      const shortlistMatch = makeShortlistMatch({ isActionable: true });

      const thinNeed = makeNeed({
        code: 'ST',
        label: 'Striker',
        status: 'Need Signing',
        hasSuccessionGap: false,
        seniorPrimaryPlayers: [senior],
        firstTeamReadyYouthPlayers: [readyYouth],
        secondaryCoverPlayers: [cover],
        academyProspectPlayers: [academy],
        onLoanPlayers: [loanIn],
      });

      const audit: SquadAudit = {
        ...baseAudit,
        positionalNeeds: [thinNeed],
      };

      render(
        <PositionalDepthView
          audit={audit}
          thinPositions={[thinNeed]}
          promoteInternalPositions={[]}
          successionGapPositions={[]}
          overstockedPositions={[]}
          shortlistByBucketCode={
            { ST: [shortlistMatch] } as Record<PositionBucketCode, ShortlistTargetAdvice[]>
          }
          onSelectPlayer={() => {}}
          onOpenShortlistTarget={() => {}}
        />,
      );

      captured.length = 0;

      fireEvent.click(screen.getByText(/Kieran Dewsbury/).closest('button') as HTMLButtonElement);
      fireEvent.click(screen.getByText('Senior Striker').closest('button') as HTMLButtonElement);
      fireEvent.click(screen.getByText(/Ready Youth/).closest('button') as HTMLButtonElement);
      fireEvent.click(screen.getByText('Cover Forward').closest('button') as HTMLButtonElement);
      fireEvent.click(screen.getByText(/Academy Teen/).closest('button') as HTMLButtonElement);
      fireEvent.click(screen.getByText('Loaned Striker').closest('button') as HTMLButtonElement);

      const events = captured
        .filter((e) => e.event === 'positional_depth_item_clicked')
        .map((e) => stripAppVersion(e.properties));
      assert.deepEqual(events, [
        { item_kind: 'shortlist_target', need_status: 'need_signing', is_actionable: true },
        { item_kind: 'senior_primary', need_status: 'need_signing' },
        { item_kind: 'ready_youth', need_status: 'need_signing' },
        { item_kind: 'secondary_cover', need_status: 'need_signing' },
        { item_kind: 'academy_prospect', need_status: 'need_signing' },
        { item_kind: 'on_loan_in', need_status: 'need_signing' },
      ]);

      const serialized = JSON.stringify(captured);
      assert.doesNotMatch(
        serialized,
        /Kieran Dewsbury|Senior Striker|Ready Youth|Cover Forward|Academy Teen|Loaned Striker/,
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
