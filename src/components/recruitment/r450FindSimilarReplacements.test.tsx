/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { CurrencyProvider } from '../../context/CurrencyContext';
import type { PlayerRecord, StaffRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import { buildContractExpiryCentre } from '../../utils/contractExpiryCentre';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { PlayerTransferAdvice, SquadTransferAuditSummary } from '../../utils/transferAudit';
import type { TransferDecisionsSummary } from '../../utils/transferDecisionsQueues';
import { analyzePlayerCard } from '../../utils/playerCardAnalysis';
import { OUTFIELD_VISIBLE_ATTRIBUTE_KEYS } from '../../utils/playerSimilarityEngine';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import { OverviewTab } from '../player-detail/OverviewTab';
import { ContractExpiryCentre } from './ContractExpiryCentre';
import { FindSimilarReplacementsDrawer } from './FindSimilarReplacementsDrawer';
import { ReplacementCompareOverlay } from './ReplacementCompareOverlay';
import { TransferDecisionsView } from './TransferDecisionsView';

function buildFullOutfieldAttrs(
  overrides: Partial<PlayerRecord['attributes']> = {},
): PlayerRecord['attributes'] {
  const base: Record<string, number> = {};
  OUTFIELD_VISIBLE_ATTRIBUTE_KEYS.forEach((key, idx) => {
    base[key] = 11 + (idx % 6);
  });
  return { ...base, ...overrides } as PlayerRecord['attributes'];
}

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-cm-1',
    uid: 1001,
    number: 8,
    name: 'Marcus Lindholm',
    position: 'MC',
    age: 31,
    ability: 3.5,
    potential: 3.5,
    wagePw: 68_000,
    expires: '30/06/2027',
    nation: 'Sweden',
    apps: '28 (2)',
    minutes: 2300,
    rating: 7.21,
    goals: 5,
    xG: 4.1,
    xGPer90: 0.16,
    assists: 7,
    xA: 6.4,
    xAPer90: 0.25,
    drbPer90: 1.2,
    prPassesPer90: 6.4,
    hdrPct: 48,
    intPer90: 1.8,
    tckPct: 72,
    personality: 'Model Professional',
    status: 'Starter',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: buildFullOutfieldAttrs({
      vision: 16,
      passing: 16,
      workRate: 16,
      stamina: 15,
      decisions: 15,
      pace: 14,
    }),
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 2001,
    name: 'Lukas Bergstrom',
    age: 24,
    nationality: 'Sweden',
    primaryPosition: 'MC',
    currentClub: 'Malmo FF',
    isFreeAgent: false,
    contractExpiryMonths: 14,
    demandedWageEur: 42_000,
    attributes: buildFullOutfieldAttrs({
      vision: 16,
      passing: 15,
      workRate: 16,
      stamina: 15,
      decisions: 15,
      pace: 11,
    }),
    ...overrides,
  };
}

function makeAdvice(target: RecruitmentTarget, passesBudgetGate: boolean): ShortlistTargetAdvice {
  return {
    target,
    tier: passesBudgetGate ? 'direct_xi_upgrade' : 'monitor_budget_blocked',
    tierLabel: passesBudgetGate ? 'Direct XI Upgrade' : 'Budget Blocked',
    whyUpgradeOrHold: 'Strong visible-attribute replacement fitting wage ceiling.',
    budget: {
      passesBudgetGate,
      dealRoute: passesBudgetGate ? 'cash_fee' : 'not_for_sale',
      estimatedFee: passesBudgetGate ? 2_500_000 : 28_000_000,
      feeLabel: passesBudgetGate ? '£2.5M' : '£28.0M',
      expectedWagePw: target.demandedWageEur,
      netWeeklyWageDelta: -26_000,
      budgetSummary: passesBudgetGate
        ? 'Passes Strict Club Budget Gate'
        : 'Exceeds club transfer budget',
      whenViableNote: null,
    },
  } as unknown as ShortlistTargetAdvice;
}

describe('R450: Find Similar replacements workflow', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('FindSimilarReplacementsDrawer ranks candidates, filters Budget-Ready / U26, shows low-confidence badge, and invokes Open Profile / Compare', () => {
    const departing = makePlayer();
    const u26BudgetReady = makeTarget({
      uid: 2001,
      name: 'Lukas Bergstrom',
      age: 24,
      demandedWageEur: 42_000,
    });
    const olderBlocked = makeTarget({
      uid: 2002,
      name: 'Tomasz Zielinski',
      age: 29,
      currentClub: 'Lech Poznan',
      demandedWageEur: 75_000,
    });
    const partialScout = makeTarget({
      uid: 2003,
      name: 'Henrik Solberg',
      age: 22,
      currentClub: 'Bodo/Glimt',
      demandedWageEur: 31_000,
      attributes: {
        vision: 15,
        passing: 15,
        workRate: 17,
      },
    });

    const adviceByUid = new Map<number, ShortlistTargetAdvice>([
      [2001, makeAdvice(u26BudgetReady, true)],
      [2002, makeAdvice(olderBlocked, false)],
      [2003, makeAdvice(partialScout, true)],
    ]);

    const openedTargets: RecruitmentTarget[] = [];
    const comparedPairs: Array<{ target: RecruitmentTarget; departingPlayer: PlayerRecord }> = [];

    render(
      <CurrencyProvider currencySymbol="£">
        <FindSimilarReplacementsDrawer
          isOpen
          departingPlayer={departing}
          candidates={[olderBlocked, partialScout, u26BudgetReady]}
          shortlistAdviceByUid={adviceByUid}
          onClose={() => {}}
          onOpenShortlistTarget={(target) => openedTargets.push(target)}
          onCompareCandidate={(target, player) =>
            comparedPairs.push({ target, departingPlayer: player })
          }
        />
      </CurrencyProvider>,
    );

    const drawer = screen.getByTestId('find-similar-drawer');
    assert.ok(within(drawer).getByText('Similar to Marcus Lindholm'));
    assert.ok(within(drawer).getByText(/Visible Attributes Only/i));
    assert.ok(within(drawer).getByText('Lukas Bergstrom'));
    assert.ok(within(drawer).getByText('Tomasz Zielinski'));
    assert.ok(within(drawer).getByText('Henrik Solberg'));
    assert.ok(within(drawer).getByText(/Low confidence/i));
    const firstCardBeforeFilter = screen.getByTestId('similar-candidate-2001');
    assert.ok(within(firstCardBeforeFilter).getByText(/Gap: Pace 11\/20/i));

    // Filter to Budget-Ready -> excludes olderBlocked
    fireEvent.click(within(drawer).getByRole('button', { name: 'Budget-Ready' }));
    assert.ok(within(drawer).getByText('Lukas Bergstrom'));
    assert.ok(within(drawer).getByText('Henrik Solberg'));
    assert.equal(within(drawer).queryByText('Tomasz Zielinski'), null);

    // Filter to U26 Succession -> keeps Lukas & Henrik
    fireEvent.click(within(drawer).getByRole('button', { name: 'U26 Succession' }));
    assert.ok(within(drawer).getByText('Lukas Bergstrom'));
    assert.equal(within(drawer).queryByText('Tomasz Zielinski'), null);

    // Click Open Profile and Compare on top candidate
    const firstCard = screen.getByTestId('similar-candidate-2001');
    const openProfileBtn = within(firstCard).getByRole('button', { name: 'Open Profile' });
    const compareBtn = within(firstCard).getByRole('button', { name: 'Compare' });
    assert.match(compareBtn.className, /\bmin-h-\[44px\]/);
    assert.match(compareBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(compareBtn.className, /\brounded-lg\b/);
    assert.doesNotMatch(compareBtn.className, /\bdesktop-shell:min-h-8\b/);
    fireEvent.click(openProfileBtn);
    fireEvent.click(compareBtn);

    assert.deepEqual(
      openedTargets.map((t) => t.uid),
      [2001],
    );
    assert.equal(comparedPairs.length, 1);
    assert.equal(comparedPairs[0].target.uid, 2001);
    assert.equal(comparedPairs[0].departingPlayer.id, departing.id);
  });

  test('ContractExpiryCentre shows Find Similar on Sell/Release player rows only and hides it on Renew and staff rows', () => {
    const foundIds: string[] = [];
    const sellPlayer: PlayerTransferAdvice = {
      player: makePlayer({ id: 'p-sell', name: 'Sell Midfielder', expires: '30/06/2027' }),
      squadTier: 'senior',
      primaryBucketCode: 'CM',
      abilityReadinessTier: 'starter_level',
      abilityReadinessLabel: 'Starter',
      clubWidePositionRank: 1,
      verdict: 'Sell / Transfer List',
      priority: 'High',
      monthsLeft: 5,
      annualWage: 150_000,
      tags: [],
      headline: 'Sell now',
      rationale: 'Peak value',
      recommendedMove: 'Cash in now.',
    } as unknown as PlayerTransferAdvice;

    const releasePlayer: PlayerTransferAdvice = {
      ...sellPlayer,
      player: makePlayer({ id: 'p-rel', name: 'Release Defender', expires: '30/06/2027' }),
      verdict: 'Let Expire',
    } as unknown as PlayerTransferAdvice;

    const renewPlayer: PlayerTransferAdvice = {
      ...sellPlayer,
      player: makePlayer({ id: 'p-ren', name: 'Renew Keeper', expires: '30/06/2027' }),
      verdict: 'Renew Now',
    } as unknown as PlayerTransferAdvice;

    const staffMember = {
      id: 's-1',
      name: 'Dirk De Vries',
      role: 'Assistant Manager',
      age: 48,
      nation: 'Belgium',
      club: 'Northbridge FC',
      wagePw: 1100,
      expires: '30/09/2026',
      attributes: {},
    } as StaffRecord;

    const summary = buildContractExpiryCentre({
      players: [sellPlayer, releasePlayer, renewPlayer],
      staff: [staffMember],
      saveDate: '01/07/2026',
      decisions: {
        'player:p-sell': 'sell',
        'player:p-rel': 'release',
        'player:p-ren': 'renew',
        'staff:s-1': 'release',
      },
    });

    render(
      <CurrencyProvider currencySymbol="£">
        <ContractExpiryCentre
          summary={summary}
          onSetDecision={() => {}}
          onFindSimilar={(id) => foundIds.push(id)}
          onClearAll={() => {}}
        />
      </CurrencyProvider>,
    );

    const sellBtn = screen.getByRole('button', {
      name: 'Find similar replacements for Sell Midfielder',
    });
    const relBtn = screen.getByRole('button', {
      name: 'Find similar replacements for Release Defender',
    });
    assert.ok(sellBtn);
    assert.ok(relBtn);
    assert.equal(
      screen.queryByRole('button', { name: 'Find similar replacements for Renew Keeper' }),
      null,
    );
    assert.equal(
      screen.queryByRole('button', { name: 'Find similar replacements for Dirk De Vries' }),
      null,
    );

    fireEvent.click(sellBtn);
    fireEvent.click(relBtn);
    assert.deepEqual(foundIds, ['p-sell', 'p-rel']);
  });

  test('TransferDecisionsView renders Find Similar on Move On & Wage Relief cards including Replace Before Selling', () => {
    const replacePlayer = makePlayer({ id: 'p-rbs', name: 'Aging Captain' });
    const sellPlayer = makePlayer({ id: 'p-stl', name: 'Surplus Winger', position: 'AMR' });
    const foundPlayers: PlayerRecord[] = [];

    const decisions: TransferDecisionsSummary = {
      defaultOpenQueue: 'move_on',
      expiringCount: 0,
      loansCount: 0,
      gapsCount: 0,
      totalActionableCount: 2,
      moveOnWeeklySavings: 95_000,
      moveOnItems: [
        {
          player: replacePlayer,
          verdict: 'Replace Before Selling',
          monthsLeft: 8,
        } as unknown as PlayerTransferAdvice,
        {
          player: sellPlayer,
          verdict: 'Sell / Transfer List',
          monthsLeft: 10,
        } as unknown as PlayerTransferAdvice,
      ],
    };

    const emptyAudit = {
      playerAdvice: decisions.moveOnItems,
      positionalNeeds: [],
      loanAdvice: {
        incomingLoanPriorities: [],
        developmentLoansOut: [],
        activeLoansMonitor: [],
      },
    } as unknown as SquadTransferAuditSummary;

    render(
      <CurrencyProvider currencySymbol="£">
        <TransferDecisionsView
          decisions={decisions}
          audit={emptyAudit}
          contractCentre={buildContractExpiryCentre({
            players: [],
            staff: [],
            saveDate: '01/07/2026',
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
          onFindSimilar={(player) => foundPlayers.push(player)}
          onOpenShortlistTarget={() => {}}
          onJumpToLoanTargets={() => {}}
        />
      </CurrencyProvider>,
    );

    const replaceBtn = screen.getByRole('button', {
      name: 'Find similar replacements for Aging Captain',
    });
    const sellBtn = screen.getByRole('button', {
      name: 'Find similar replacements for Surplus Winger',
    });
    fireEvent.click(replaceBtn);
    fireEvent.click(sellBtn);

    assert.deepEqual(
      foundPlayers.map((p) => p.id),
      ['p-rbs', 'p-stl'],
    );
  });

  test('AppOverlays wires shortlistUpgrades and onOpenShortlistTarget into PlayerDetailModal and OverviewTab renders the replacement card', () => {
    const overlaysSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/shell/AppOverlays.tsx'),
      'utf8',
    );
    assert.match(overlaysSrc, /shortlistUpgrades=\{shortlistUpgrades\}/);
    assert.match(overlaysSrc, /onOpenShortlistTarget=\{onOpenShortlistTarget\}/);
    assert.match(overlaysSrc, /onFindSimilar=\{onFindSimilar\}/);

    const player = makePlayer();
    const target = makeTarget();
    const advice = makeAdvice(target, true);
    const analysis = analyzePlayerCard(player, [player], null, undefined, '01/07/2026');
    const opened: RecruitmentTarget[] = [];
    let closeCalls = 0;

    render(
      <CurrencyProvider currencySymbol="£">
        <OverviewTab
          player={player}
          analysis={analysis}
          cardIntel={null}
          shortlistUpgrades={[advice]}
          onOpenShortlistTarget={(t) => opened.push(t)}
          onClose={() => {
            closeCalls += 1;
          }}
        />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText(/In-Game Shortlist Upgrade \/ Replacement Ready \(1\)/i));
    assert.ok(screen.getByText('Lukas Bergstrom'));

    fireEvent.click(screen.getByRole('button', { name: /Open Profile/i }));
    assert.equal(closeCalls, 1);
    assert.deepEqual(
      opened.map((t) => t.uid),
      [2001],
    );
  });

  test('ReplacementCompareOverlay renders QuickCompareSheet comparing replacement candidate against departing player above the drawer with departing-player copy', () => {
    const departing = makePlayer({ status: 'Rotation' });
    const candidate = makeTarget();
    let closed = false;

    render(
      <CurrencyProvider currencySymbol="£">
        <ReplacementCompareOverlay
          target={candidate}
          departingPlayer={departing}
          trackedTargets={[candidate]}
          onOpenTargetCard={() => {}}
          onClose={() => {
            closed = true;
          }}
        />
      </CurrencyProvider>,
    );

    const dialog = screen.getByRole('dialog', {
      name: 'Compare replacement Lukas Bergstrom against departing player Marcus Lindholm',
    });
    assert.ok(dialog.className.includes('z-[65]'));
    assert.ok(screen.getByText('Replacement Compare vs Departing Player'));
    assert.ok(screen.getByText('Departing Player'));
    assert.equal(screen.queryByText('1-Tap Compare vs Current Senior Starter'), null);
    assert.equal(screen.queryByText('Current Starter'), null);
    assert.ok(screen.getAllByText('Lukas Bergstrom').length >= 1);
    assert.ok(screen.getAllByText('Marcus Lindholm').length >= 1);

    fireEvent.click(screen.getByRole('button', { name: /Close/i }));
    assert.equal(closed, true);
  });

  test('R542: skips ranking work while closed, virtualizes 1,000 candidates to bounded DOM nodes, and resets scroll on filter or player change', () => {
    const departingA = makePlayer({ id: 'p-cm-a', uid: 1001, name: 'Marcus Lindholm' });
    const departingB = makePlayer({ id: 'p-cm-b', uid: 1002, name: 'Soren Kjaer' });

    let attributeReadCount = 0;
    const trackedAttrs = buildFullOutfieldAttrs({ vision: 16, passing: 16, workRate: 16 });
    const instrumentedTarget = makeTarget({ uid: 9001, name: 'Instrumented Candidate', age: 23 });
    Object.defineProperty(instrumentedTarget, 'attributes', {
      enumerable: true,
      get() {
        attributeReadCount += 1;
        return trackedAttrs;
      },
    });

    // 1. Closed drawer must not execute similarity ranking
    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <FindSimilarReplacementsDrawer
          isOpen={false}
          departingPlayer={departingA}
          candidates={[instrumentedTarget]}
          onClose={() => {}}
          onOpenShortlistTarget={() => {}}
        />
      </CurrencyProvider>,
    );
    assert.equal(screen.queryByTestId('find-similar-drawer') === null, true);
    assert.equal(attributeReadCount, 0);

    // 2. Opening with 1,000 candidates mounts only a bounded virtualized slice
    const largePool: RecruitmentTarget[] = [
      instrumentedTarget,
      ...Array.from({ length: 999 }, (_, idx) =>
        makeTarget({
          uid: 9100 + idx,
          name: `Replacement Candidate ${idx}`,
          age: 19 + (idx % 14),
          currentClub: `Club ${idx}`,
        }),
      ),
    ];

    rerender(
      <CurrencyProvider currencySymbol="£">
        <FindSimilarReplacementsDrawer
          isOpen
          departingPlayer={departingA}
          candidates={largePool}
          onClose={() => {}}
          onOpenShortlistTarget={() => {}}
        />
      </CurrencyProvider>,
    );

    assert.ok(attributeReadCount > 0, 'Expected ranking to run once drawer opens');
    const drawer = screen.getByTestId('find-similar-drawer');
    const mountedCards = drawer.querySelectorAll('article');
    assert.ok(mountedCards.length > 0, 'Expected initial virtualized candidate cards to render');
    assert.ok(
      mountedCards.length < 50,
      `Expected bounded virtualized DOM (< 50 cards) for 1,000 candidates, got ${mountedCards.length}`,
    );

    // 3. Scroll position resets to top when activeFilter or departingPlayer changes
    const virtualList = screen.getByTestId('find-similar-virtual-list');
    virtualList.scrollTop = 480;
    assert.equal(virtualList.scrollTop, 480);

    fireEvent.click(within(drawer).getByRole('button', { name: 'U26 Succession' }));
    assert.equal(virtualList.scrollTop, 0);

    virtualList.scrollTop = 360;
    rerender(
      <CurrencyProvider currencySymbol="£">
        <FindSimilarReplacementsDrawer
          isOpen
          departingPlayer={departingB}
          candidates={largePool}
          onClose={() => {}}
          onOpenShortlistTarget={() => {}}
        />
      </CurrencyProvider>,
    );
    assert.equal(screen.getByTestId('find-similar-virtual-list').scrollTop, 0);
  });

  test('R790: bounds results to top 50, reuses prepared pool when shortlistAdviceByUid resolves without re-scanning attributes, and preserves chip filters & fallback messaging', () => {
    const departing = makePlayer({
      id: 'p-r790',
      name: 'Departing CB',
      position: 'D (C)',
      age: 30,
    });
    let attributeReadCount = 0;

    const pool: RecruitmentTarget[] = Array.from({ length: 120 }, (_, idx) => {
      const base = makeTarget({
        uid: 9500 + idx,
        name: `Candidate ${String(idx).padStart(3, '0')}`,
        age: idx < 10 ? 22 : 29,
        primaryPosition: 'D (C)',
        currentClub: `Club ${idx}`,
      });
      const rawAttrs = { ...base.attributes };
      const rawPace = rawAttrs.pace;
      Object.defineProperty(rawAttrs, 'pace', {
        enumerable: true,
        configurable: true,
        get() {
          attributeReadCount += 1;
          return rawPace;
        },
      });
      return { ...base, attributes: rawAttrs };
    });

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <FindSimilarReplacementsDrawer
          isOpen
          departingPlayer={departing}
          candidates={pool}
          onClose={() => {}}
          onOpenShortlistTarget={() => {}}
        />
      </CurrencyProvider>,
    );

    const drawer = screen.getByTestId('find-similar-drawer');
    const readsAfterInitialOpen = attributeReadCount;
    assert.ok(readsAfterInitialOpen > 0, 'Expected initial open to scan candidate attributes');
    assert.ok(
      readsAfterInitialOpen <= pool.length + 50,
      `Expected initial open to scan scalar attributes once plus top-50 finalization (<= ${pool.length + 50}), got ${readsAfterInitialOpen}`,
    );

    // When shortlistAdviceByUid arrives, stage-1 pool must be reused instead of re-scanning all 120 candidates.
    const adviceByUid = new Map<number, ShortlistTargetAdvice>(
      pool.slice(0, 60).map((t) => [t.uid, makeAdvice(t, false)]),
    );
    const readsBeforeAdviceRerender = attributeReadCount;
    rerender(
      <CurrencyProvider currencySymbol="£">
        <FindSimilarReplacementsDrawer
          isOpen
          departingPlayer={departing}
          candidates={pool}
          shortlistAdviceByUid={adviceByUid}
          onClose={() => {}}
          onOpenShortlistTarget={() => {}}
        />
      </CurrencyProvider>,
    );

    const readsAfterAdvice = attributeReadCount - readsBeforeAdviceRerender;
    assert.ok(
      readsAfterAdvice <= 50,
      `Expected shortlistAdviceByUid resolution not to re-scan full pool (delta <= 50), got +${readsAfterAdvice}`,
    );

    // Budget-Ready chip shows fallback empty message with bounded 50 compatible candidates
    fireEvent.click(within(drawer).getByRole('button', { name: 'Budget-Ready' }));
    assert.match(drawer.textContent ?? '', /No candidates match this filter/i);
    assert.match(
      drawer.textContent ?? '',
      /50 compatible candidates available under All Candidates/i,
    );

    // U26 Succession chip still shows the young candidates
    fireEvent.click(within(drawer).getByRole('button', { name: 'U26 Succession' }));
    assert.ok(drawer.querySelectorAll('article').length > 0);
  });

  test('R849: emits similar_replacements_filtered on user filter clicks only and similar_replacement_action on Open Profile and Compare', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    try {
      await initTelemetry(
        { posthogKey: 'phc_r849_similar' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const departing1 = makePlayer({
        id: 'p-dep-1',
        name: 'Midfield Leader',
        position: 'MC',
        age: 29,
      });
      const departing2 = makePlayer({
        id: 'p-dep-2',
        name: 'Second Leader',
        position: 'MC',
        age: 28,
      });
      const readyYoung = makeTarget({ uid: 2201, name: 'Young Ready', age: 22 });
      const blockedOlder = makeTarget({ uid: 2202, name: 'Older Blocked', age: 29 });
      const adviceByUid = new Map<number, ShortlistTargetAdvice>([
        [readyYoung.uid, makeAdvice(readyYoung, true)],
        [blockedOlder.uid, makeAdvice(blockedOlder, false)],
      ]);

      const { rerender } = render(
        <CurrencyProvider currencySymbol="£">
          <FindSimilarReplacementsDrawer
            isOpen
            departingPlayer={departing1}
            candidates={[readyYoung, blockedOlder]}
            shortlistAdviceByUid={adviceByUid}
            onClose={() => {}}
            onOpenShortlistTarget={() => {}}
            onCompareCandidate={() => {}}
          />
        </CurrencyProvider>,
      );

      const drawer = screen.getByTestId('find-similar-drawer');
      fireEvent.click(within(drawer).getByRole('button', { name: 'Budget-Ready' }));
      fireEvent.click(within(drawer).getByRole('button', { name: 'U26 Succession' }));

      const readyCard = screen.getByTestId('similar-candidate-2201');
      fireEvent.click(within(readyCard).getByRole('button', { name: 'Open Profile' }));
      fireEvent.click(within(readyCard).getByRole('button', { name: 'Compare' }));

      // Switching departingPlayer resets filter automatically without emitting similar_replacements_filtered
      rerender(
        <CurrencyProvider currencySymbol="£">
          <FindSimilarReplacementsDrawer
            isOpen
            departingPlayer={departing2}
            candidates={[readyYoung, blockedOlder]}
            shortlistAdviceByUid={adviceByUid}
            onClose={() => {}}
            onOpenShortlistTarget={() => {}}
            onCompareCandidate={() => {}}
          />
        </CurrencyProvider>,
      );

      assert.deepEqual(
        captured.map((entry) => ({ event: entry.event, props: entry.properties })),
        [
          {
            event: 'similar_replacements_filtered',
            props: { filter: 'budget_ready', result_count: 1, app_version: '1.0.0' },
          },
          {
            event: 'similar_replacements_filtered',
            props: { filter: 'u26', result_count: 1, app_version: '1.0.0' },
          },
          {
            event: 'similar_replacement_action',
            props: { action: 'open_profile', is_budget_ready: true, app_version: '1.0.0' },
          },
          {
            event: 'similar_replacement_action',
            props: { action: 'compare', is_budget_ready: true, app_version: '1.0.0' },
          },
        ],
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
