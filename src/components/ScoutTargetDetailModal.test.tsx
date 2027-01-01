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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import { useRecruitmentDossierState } from '../hooks/useRecruitmentDossierState';
import type { RecruitmentTarget } from '../types/fmSave';
import { createMemoryStorage, type StorageLike } from '../utils/browserStorage';
import { DEFAULT_CLUB_DNA_WEIGHTS } from '../utils/clubDnaWeightsSchema';
import { buildTargetVsStarterComparison } from '../utils/recruitmentHelpers';
import type { ShortlistTargetAdvice } from '../utils/shortlistAdviceEngine';
import type { ShortlistAgentQuote } from '../utils/shortlistAgentQuotes';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../utils/usageSignals';
import { ScoutTargetDetailModal } from './ScoutTargetDetailModal';

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9001,
    name: 'Matteo Verhoeven',
    age: 21,
    nationality: 'Belgium',
    currentClub: 'KRC Genk B',
    primaryPosition: 'ST (C)',
    positionRatings: {
      'ST (C)': 20,
      'AM (R)': 16,
      'AM (L)': 13,
      'D (C)': 5,
    },
    preferredFoot: 'Right',
    heightCm: 184,
    personality: 'Driven',
    isFreeAgent: false,
    expires: '30/06/2027',
    contractExpiryMonths: 14,
    currentWagePw: 1400,
    demandedWageEur: 1800,
    shortlistOrigin: 'in_game_shortlist',
    scoutBadges: ['Consistent Performer', 'Injury-Prone'],
    traits: ['Likes To Beat Offside Trap'],
    attributes: {
      finishing: 16,
      dribbling: 15,
      firstTouch: 14,
      passing: 13,
      technique: 15,
      offTheBall: 16,
      anticipation: 15,
      composure: 14,
      decisions: 14,
      determination: 17,
      workRate: 15,
      pace: 17,
      acceleration: 16,
      stamina: 14,
      strength: 12,
      agility: 14,
      balance: 13,
      jumpingReach: 13,
      naturalFitness: 15,
    },
    ...overrides,
  };
}

function makeShortlistAdvice(target: RecruitmentTarget): ShortlistTargetAdvice {
  const squad = makeComponentSquad();
  const incumbent = squad.find((p) => p.id === 'st-1') ?? makeComponentPlayer();
  return {
    target,
    syntheticPlayer: makeComponentPlayer({ id: 'syn-9001', uid: target.uid, name: target.name }),
    bucketCode: 'ST',
    exactSlot: 'STC',
    tier: 'direct_xi_upgrade',
    tierLabel: 'Direct XI Upgrade',
    badgeTone: 'emerald',
    priorityScore: 91,
    isActionable: true,
    bestIpRole: 'Channel Forward',
    bestOopRole: 'Pressing Centre Forward',
    ipRoleFitPct: 86,
    oopRoleFitPct: 82,
    dnaFitPct: 84,
    archetypeName: 'Direct Poacher',
    archetypeScore: 85,
    targetIncumbent: incumbent,
    incumbentRoleLabel: 'First-Team Starter',
    matchedNeed: null,
    footballDelta: 6.4,
    headline: 'Immediate upgrade over Sam Peeters',
    whyUpgradeOrHold: 'Stronger movement and finishing profile with resale upside.',
    howFitsNow: 'Walks straight into the central striker slot.',
    howFitsFuture: '21 years old with room to grow into a high-value sale.',
    dealStructureAdvice: 'Negotiate a structured fee with sell-on cap.',
    budget: {
      passesBudgetGate: false,
      dealRoute: 'cash_fee',
      estimatedFee: 320_000,
      feeLabel: '€320k est. fee',
      expectedWagePw: 1800,
      netWeeklyWageDelta: 600,
      budgetSummary: 'Requires outgoing sale first',
      whenViableNote: 'Viable after one senior sale',
    },
    character: {
      modifier: 4,
      personalityLabel: 'Driven',
      positiveSignals: ['High determination'],
      riskSignals: ['Minor hamstring history'],
      traitNotes: ['! Slight injury risk', 'Beats offside trap'],
      hasSeriousRedFlag: false,
    },
    comparison: {
      ...buildTargetVsStarterComparison(target, incumbent),
      radarAxes: [
        { key: 'finishing', label: 'Finishing', targetVal: 16, starterVal: 15, delta: 1 },
        { key: 'pace', label: 'Pace', targetVal: 17, starterVal: 16, delta: 1 },
        { key: 'passing', label: 'Passing', targetVal: 12, starterVal: 13, delta: -1 },
        { key: 'decisions', label: 'Decisions', targetVal: 14, starterVal: 14, delta: 0 },
      ],
    },
  };
}

describe('ScoutTargetDetailModal interactive DOM tests (R415)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when target is null', () => {
    const { container } = render(
      <ScoutTargetDetailModal
        target={null}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('renders Fit tab, switches to Attributes and Compare tabs, and resets tab when target changes', () => {
    const squad = makeComponentSquad();
    const target = makeTarget();
    const advice = makeShortlistAdvice(target);

    const { rerender } = render(
      <ScoutTargetDetailModal
        target={target}
        shortlistAdvice={advice}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={squad}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );

    // Dialog header & Fit tab rendered by default
    assert.ok(screen.getByRole('dialog', { name: `Shortlist player profile for ${target.name}` }));
    assert.ok(screen.getByText('In-Game Shortlist'));
    assert.ok(screen.getByText(/Direct XI Upgrade/));
    assert.ok(screen.getByText('How He Helps Right Now'));
    assert.ok(screen.getByText('1–3 Year Future Outlook'));
    assert.ok(screen.getByText('Consistent Performer'));
    assert.ok(screen.getByText('Injury-Prone'));
    assert.ok(screen.getByText('! Slight injury risk'));
    assert.ok(screen.getByText('Minor hamstring history'));

    // Switch to Attributes tab (outfield view)
    fireEvent.click(screen.getByRole('tab', { name: '52 Attrs & Positions' }));
    assert.ok(screen.getByText('Positional Familiarity (1–20)'));
    assert.ok(screen.getByText('ST (C): 20/20'));
    assert.ok(screen.getByText('AM (R): 16/20'));
    assert.ok(screen.getByText('AM (L): 13/20'));
    assert.ok(screen.getByText('Technical'));
    assert.ok(screen.getByText('Mental'));
    assert.ok(screen.getByText('Physical'));
    assert.ok(screen.getByText('Finishing'));

    // Switch to Compare tab (Head-to-Head)
    fireEvent.click(screen.getByRole('tab', { name: 'Head-to-Head' }));
    assert.ok(screen.getAllByText('Finishing').length >= 1);
    assert.ok(screen.getAllByText('+1').length >= 1);
    assert.ok(screen.getByText('-1'));

    // Rerender with a different target uid resets activeTab back to 'fit'
    const freeAgentTarget = makeTarget({
      uid: 9002,
      name: 'Niels Peeters',
      isFreeAgent: true,
      currentClub: '',
      currentWagePw: 0,
      demandedWageEur: 950,
      shortlistOrigin: 'save_market_scan',
      scoutBadges: [],
      traits: [],
    });
    rerender(
      <ScoutTargetDetailModal
        target={freeAgentTarget}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={squad}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );
    assert.ok(screen.getByText('Expiring Market'));
    assert.ok(screen.getByText(/No special traits or reliability flags recorded in save/));
    assert.ok(screen.getByText(/Unattached/));
  });

  test('renders Goalkeeping attribute group for GK targets', () => {
    const gkTarget = makeTarget({
      uid: 9010,
      name: 'Bram Vermeer',
      primaryPosition: 'GK',
      positionRatings: { GK: 20 },
      isFreeAgent: true,
      currentWagePw: 0,
      demandedWageEur: 0,
      attributes: {
        aerialReach: 16,
        commandOfArea: 14,
        communication: 13,
        eccentricity: 8,
        handling: 15,
        kicking: 13,
        oneOnOnes: 14,
        punching: 11,
        reflexes: 17,
        rushingOut: 12,
        throwing: 13,
        determination: 15,
        agility: 14,
      },
    });

    render(
      <ScoutTargetDetailModal
        target={gkTarget}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );

    assert.ok(screen.getByText(/Free Agent · wage demand unverified/));

    fireEvent.click(screen.getByRole('tab', { name: '52 Attrs & Positions' }));
    assert.ok(screen.getByText('Goalkeeping'));
    assert.ok(screen.getByText('Reflexes'));
    assert.ok(screen.getByText('Aerial Reach'));
    assert.equal(screen.queryByText('Technical'), null);
  });

  test('invokes onToggleTrack and onAskAnalyst (with and without agentQuote) and closes on Ask', () => {
    const target = makeTarget({ uid: 9020, name: 'Lucas De Smet' });
    const trackedCalls: RecruitmentTarget[] = [];
    const analystPrompts: string[] = [];
    let closeCount = 0;

    const { rerender } = render(
      <ScoutTargetDetailModal
        target={target}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked={false}
        onToggleTrack={(t) => trackedCalls.push(t)}
        onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        onClose={() => {
          closeCount += 1;
        }}
      />,
    );

    // Toggle tracking when untracked
    const pinButton = screen.getByRole('button', { name: /Pin Priority Target/i });
    assert.equal(pinButton.getAttribute('aria-pressed'), 'false');
    assert.match(pinButton.className, /\bmin-h-\[44px\]/);
    assert.match(pinButton.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(pinButton.className, /\brounded-lg\b/);
    assert.doesNotMatch(pinButton.className, /\brounded-xl\b/);
    assert.equal(pinButton.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
    fireEvent.click(pinButton);
    assert.equal(trackedCalls.length, 1);
    assert.equal(trackedCalls[0].uid, 9020);

    // Ask Analyst without verified agent quote
    const askButton = screen.getByRole('button', { name: /Ask Analyst About Smet/i });
    assert.equal(askButton.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
    fireEvent.click(askButton);
    assert.equal(closeCount, 1);
    assert.equal(analystPrompts.length, 1);
    assert.match(analystPrompts[0], /Lucas De Smet/);
    assert.match(analystPrompts[0], /be honest about what is unverified/);

    // Rerender as tracked with verified agent quote
    const quote: ShortlistAgentQuote = {
      targetUid: 9020,
      dealType: 'permanent',
      interest: 'interested',
      quotedWagePw: 1500,
      quotedFee: 250_000,
      notes: 'Wants regular starter minutes',
      updatedAt: '2027-03-01T12:00:00.000Z',
    };
    rerender(
      <ScoutTargetDetailModal
        target={target}
        agentQuote={quote}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked
        onToggleTrack={(t) => trackedCalls.push(t)}
        onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        onClose={() => {
          closeCount += 1;
        }}
      />,
    );

    const pinnedButton = screen.getByRole('button', { name: /Priority Pinned/i });
    assert.equal(pinnedButton.getAttribute('aria-pressed'), 'true');
    assert.equal(pinnedButton.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
    fireEvent.click(pinnedButton);
    assert.equal(trackedCalls.length, 2);

    fireEvent.click(screen.getByRole('button', { name: /Ask Analyst About Smet/i }));
    assert.equal(closeCount, 2);
    assert.equal(analystPrompts.length, 2);
    assert.match(analystPrompts[1], /VERIFIED/);
    assert.match(analystPrompts[1], /Wants regular starter minutes/);
  });

  test('R645: renders Season Output xG/xA deltas and totals with 2 decimals', () => {
    const target = makeTarget({
      uid: 9030,
      name: 'Matteo Rossi',
      seasonStats: {
        starts: 17,
        subApps: 1,
        minutes: 1520,
        goals: 7,
        assists: 4,
        keyPasses: 31,
        tacklesCompleted: 12,
        interceptions: 7,
        expectedGoals: 4.6,
        expectedAssists: 2.8,
        goalsMinusXg: 2.4,
        assistsMinusXa: 1.2,
        goalsPer90: 0.41,
        xGPer90: 0.27,
        assistsPer90: 0.24,
        xAPer90: 0.17,
        keyPassesPer90: 1.85,
        tacklesIntPer90: 1.12,
        averageRating: 7.35,
        leaguePeerMedianRating: 6.95,
        ratingVsLeaguePeer: 0.4,
      },
    });

    render(
      <ScoutTargetDetailModal
        target={target}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );

    const bodyText = harness.document.body.textContent ?? '';
    assert.ok(bodyText.includes('+2.40 Goals vs xG (7G / 4.60 xG)'));
    assert.ok(bodyText.includes('+1.20 Assists vs xA (4A / 2.80 xA)'));
  });

  test('R678: dossier tab switcher uses wrapping flex container with 44px mobile height and desktop-shell:min-h-[38px]', () => {
    const target = makeTarget();
    render(
      <ScoutTargetDetailModal
        target={target}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );

    const tabBar = screen.getByTestId('scout-dossier-tab-bar');
    const barTokens = tabBar.className.split(/\s+/);
    assert.ok(barTokens.includes('flex'));
    assert.ok(barTokens.includes('flex-wrap'));
    assert.equal(barTokens.includes('grid-cols-3'), false);

    for (const label of ['Fit & Verdict', '52 Attrs & Positions', 'Head-to-Head']) {
      const btn = screen.getByRole('tab', { name: label });
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'), `Tab "${label}" missing min-h-[44px]`);
      assert.ok(
        tokens.includes('desktop-shell:min-h-[38px]'),
        `Tab "${label}" missing desktop-shell:min-h-[38px]`,
      );
      assert.ok(tokens.includes('whitespace-normal'), `Tab "${label}" should allow text wrapping`);
    }
  });

  test('R761: Bid Estimator summary cards use rem-scaled auto-fit grid instead of fixed grid-cols-3', () => {
    const target = makeTarget();
    const advice: ShortlistTargetAdvice = {
      ...makeShortlistAdvice(target),
      bidEstimate: {
        estimatedAskingLow: 240_000,
        estimatedAskingHigh: 320_000,
        openingBid: 180_000,
        walkAwayCap: 360_000,
        openingBidLabel: '£180k',
        askingRangeLabel: '£240k–£320k',
        walkAwayLabel: '£360k',
        basisNote: 'Anchored to contract length and squad role.',
        instalmentTip: null,
        sellOnTip: null,
        u24TribunalWarning: null,
        fifaMinorWarning: null,
      },
    };

    render(
      <ScoutTargetDetailModal
        target={target}
        agentQuote={null}
        shortlistAdvice={advice}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );

    const openingLabel = screen.getByText('Opening Bid');
    const openingCard = openingLabel.parentElement;
    assert.ok(openingCard);
    assert.ok(openingCard.className.split(/\s+/).includes('min-w-0'));

    const cardsGrid = openingCard.parentElement;
    assert.ok(cardsGrid);
    const gridTokens = cardsGrid.className.split(/\s+/);
    assert.ok(
      gridTokens.includes('grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))]'),
      `Expected rem-scaled auto-fit grid on Bid Estimator cards, got: ${cardsGrid.className}`,
    );
    assert.equal(gridTokens.includes('grid-cols-3'), false);
    assert.ok(screen.getByText('£180k'));
    assert.ok(screen.getByText('£240k–£320k'));
    assert.ok(screen.getByText('£360k'));
  });

  test('R811: rating bar legend uses flex-wrap with horizontal and vertical gaps at 200% text scale', () => {
    const target = makeTarget({
      name: 'Martin Zubimendi',
      seasonStats: {
        starts: 16,
        subApps: 1,
        minutes: 1450,
        goals: 2,
        assists: 4,
        keyPasses: 23,
        tacklesCompleted: 31,
        interceptions: 19,
        expectedGoals: 1.8,
        expectedAssists: 3.5,
        goalsMinusXg: 0.2,
        assistsMinusXa: 0.5,
        averageRating: 7.18,
        leaguePeerMedianRating: 6.92,
        ratingVsLeaguePeer: 0.26,
        goalsPer90: 0.12,
        xGPer90: 0.11,
        assistsPer90: 0.25,
        xAPer90: 0.22,
        keyPassesPer90: 1.45,
        tacklesIntPer90: 3.1,
      },
    });

    render(
      <ScoutTargetDetailModal
        target={target}
        agentQuote={null}
        shortlistAdvice={makeShortlistAdvice(target)}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );

    const medianLabel = screen.getByText('6.92 Median');
    const legendRow = medianLabel.parentElement;
    assert.ok(legendRow);
    const legendTokens = legendRow.className.split(/\s+/);
    assert.ok(legendTokens.includes('flex'));
    assert.ok(legendTokens.includes('flex-wrap'));
    assert.ok(legendTokens.includes('gap-x-3'));
    assert.ok(legendTokens.includes('gap-y-1'));
    assert.ok(screen.getByText('6.00'));
    assert.ok(screen.getByText('7.18 Zubimendi'));
    assert.ok(screen.getByText('8.00'));
  });

  test('R813: dossier switcher uses roving tablist/tabpanel ARIA with ArrowRight/ArrowLeft navigation', () => {
    const target = makeTarget();
    render(
      <ScoutTargetDetailModal
        target={target}
        agentQuote={null}
        shortlistAdvice={makeShortlistAdvice(target)}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={makeComponentSquad()}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );

    const tablist = screen.getByRole('tablist', { name: 'Scout dossier sections' });
    assert.equal(tablist.getAttribute('data-testid'), 'scout-dossier-tab-bar');

    const fitTab = screen.getByRole('tab', { name: 'Fit & Verdict' });
    const attrsTab = screen.getByRole('tab', { name: '52 Attrs & Positions' });
    const compareTab = screen.getByRole('tab', { name: 'Head-to-Head' });

    assert.equal(fitTab.getAttribute('aria-selected'), 'true');
    assert.equal(fitTab.getAttribute('tabindex'), '0');
    assert.equal(attrsTab.getAttribute('aria-selected'), 'false');
    assert.equal(attrsTab.getAttribute('tabindex'), '-1');
    assert.equal(compareTab.getAttribute('aria-selected'), 'false');
    assert.equal(compareTab.getAttribute('tabindex'), '-1');

    const initialPanel = screen.getByRole('tabpanel');
    assert.equal(initialPanel.getAttribute('id'), fitTab.getAttribute('aria-controls'));
    assert.equal(initialPanel.getAttribute('aria-labelledby'), fitTab.getAttribute('id'));

    // ArrowRight moves focus and activates Attributes tab
    fitTab.focus();
    fireEvent.keyDown(fitTab, { key: 'ArrowRight' });
    assert.equal(harness.document.activeElement, attrsTab);
    assert.equal(attrsTab.getAttribute('aria-selected'), 'true');
    assert.equal(attrsTab.getAttribute('tabindex'), '0');
    assert.equal(fitTab.getAttribute('aria-selected'), 'false');
    assert.equal(fitTab.getAttribute('tabindex'), '-1');
    assert.ok(screen.getByText('Positional Familiarity (1–20)'));

    const attrsPanel = screen.getByRole('tabpanel');
    assert.equal(attrsPanel.getAttribute('id'), attrsTab.getAttribute('aria-controls'));
    assert.equal(attrsPanel.getAttribute('aria-labelledby'), attrsTab.getAttribute('id'));

    // ArrowLeft moves focus back to Fit tab
    fireEvent.keyDown(attrsTab, { key: 'ArrowLeft' });
    assert.equal(harness.document.activeElement, fitTab);
    assert.equal(fitTab.getAttribute('aria-selected'), 'true');
    assert.equal(fitTab.getAttribute('tabindex'), '0');
    assert.equal(attrsTab.getAttribute('aria-selected'), 'false');
    assert.equal(attrsTab.getAttribute('tabindex'), '-1');
  });

  test('R849: emits scout_dossier_tab_changed on user switch only and scout_dossier_analyst_handoff with verified quote flag', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    try {
      await initTelemetry(
        { posthogKey: 'phc_r849_dossier' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const squad = makeComponentSquad();
      const target1 = makeTarget({ uid: 9101 });
      const target2 = makeTarget({ uid: 9102, name: 'Second Target' });
      const verifiedQuote: ShortlistAgentQuote = {
        targetUid: 9102,
        interest: 'interested',
        dealType: 'permanent',
        quotedWagePw: 2500,
        quotedFee: 150000,
        updatedAt: '2026-12-26',
      };

      const { rerender } = render(
        <ScoutTargetDetailModal
          target={target1}
          agentQuote={null}
          clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
          squadPlayers={squad}
          isTracked={false}
          onToggleTrack={() => {}}
          onAskAnalyst={() => {}}
          onClose={() => {}}
        />,
      );

      fireEvent.click(screen.getByRole('tab', { name: '52 Attrs & Positions' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Head-to-Head' }));
      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst About/i }));

      // Changing target resets activeTab to 'fit' automatically and must NOT emit scout_dossier_tab_changed
      rerender(
        <ScoutTargetDetailModal
          target={target2}
          agentQuote={verifiedQuote}
          clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
          squadPlayers={squad}
          isTracked={false}
          onToggleTrack={() => {}}
          onAskAnalyst={() => {}}
          onClose={() => {}}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst About/i }));

      assert.deepEqual(
        captured.map((entry) => ({ event: entry.event, props: entry.properties })),
        [
          {
            event: 'entity_detail_modal_opened',
            props: {
              entity_kind: 'scout_target',
              viewport_class: 'desktop',
              has_switcher: false,
              is_managed_club: false,
              has_verified_quote: false,
              is_tracked: false,
              app_version: '1.0.0',
            },
          },
          {
            event: 'scout_dossier_tab_changed',
            props: { tab: 'attributes', app_version: '1.0.0' },
          },
          {
            event: 'scout_dossier_tab_changed',
            props: { tab: 'compare', app_version: '1.0.0' },
          },
          {
            event: 'scout_dossier_analyst_handoff',
            props: { has_verified_quote: false, app_version: '1.0.0' },
          },
          {
            event: 'scout_dossier_analyst_handoff',
            props: { has_verified_quote: true, app_version: '1.0.0' },
          },
        ],
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R849: useRecruitmentDossierState emits quote/DNA success events and emits storage_write_failed while suppressing success on write error', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const sentryExceptions: Array<{ tags?: Record<string, string> }> = [];
    try {
      await initTelemetry(
        { posthogKey: 'phc_r849_dossier_hook', sentryDsn: 'https://key@sentry.example/1' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
          loadSentry: async () => ({
            init: () => {},
            captureException: (_err, ctx) => {
              sentryExceptions.push({ tags: ctx?.tags });
            },
          }),
        },
      );

      let latest!: ReturnType<typeof useRecruitmentDossierState>;
      const Harness: React.FC<{ storage: StorageLike }> = ({ storage }) => {
        latest = useRecruitmentDossierState({
          storage,
          isDemoMode: true,
          sessionResetNonce: 0,
        });
        return null;
      };

      const okStorage = createMemoryStorage();
      const { rerender } = render(<Harness storage={okStorage} />);

      const quote: ShortlistAgentQuote = {
        targetUid: 9201,
        interest: 'interested',
        dealType: 'free',
        quotedWagePw: 900,
        quotedFee: 0,
        notes: 'Wants starter role',
        updatedAt: '2026-12-26',
      };

      act(() => {
        latest.saveAgentQuote(quote);
      });
      act(() => {
        latest.saveAgentQuote({
          ...quote,
          interest: 'not_interested',
          dismissReason: 'unwilling',
          notes: undefined,
        });
      });
      act(() => {
        latest.clearAgentQuote(9201, 'Matteo Verhoeven');
      });
      act(() => {
        latest.setClubDnaWeights({
          physicalIntensity: 50,
          technicalSecurity: 20,
          tacticalDiscipline: 20,
          aerialDominance: 10,
        });
      });
      act(() => {
        latest.setClubDnaWeights(DEFAULT_CLUB_DNA_WEIGHTS);
      });

      assert.deepEqual(
        captured.map((entry) => ({ event: entry.event, props: entry.properties })),
        [
          {
            event: 'agent_quote_saved',
            props: {
              interest: 'interested',
              deal_type: 'free',
              has_dismiss_reason: false,
              has_notes: true,
              is_update: false,
              app_version: '1.0.0',
            },
          },
          {
            event: 'agent_quote_saved',
            props: {
              interest: 'not_interested',
              deal_type: 'free',
              has_dismiss_reason: true,
              has_notes: false,
              is_update: true,
              app_version: '1.0.0',
            },
          },
          {
            event: 'agent_quote_cleared',
            props: { app_version: '1.0.0' },
          },
          {
            event: 'club_dna_weights_updated',
            props: { is_default: false, app_version: '1.0.0' },
          },
          {
            event: 'club_dna_weights_updated',
            props: { is_default: true, app_version: '1.0.0' },
          },
        ],
      );

      // Failing storage must emit storage_write_failed and suppress success events
      captured.length = 0;
      sentryExceptions.length = 0;
      const throwingStorage: StorageLike = {
        getItem: () => null,
        setItem: () => {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        },
        removeItem: () => {
          throw new Error('Blocked');
        },
      };
      rerender(<Harness storage={throwingStorage} />);

      act(() => {
        latest.saveAgentQuote(quote);
      });
      act(() => {
        latest.clearAgentQuote(9201);
      });
      act(() => {
        latest.setClubDnaWeights({
          physicalIntensity: 40,
          technicalSecurity: 30,
          tacticalDiscipline: 20,
          aerialDominance: 10,
        });
      });

      assert.deepEqual(
        captured.map((entry) => ({ event: entry.event, props: entry.properties })),
        [
          {
            event: 'storage_write_failed',
            props: { store: 'shortlist_agent_quotes', operation: 'put', app_version: '1.0.0' },
          },
          {
            event: 'storage_write_failed',
            props: { store: 'shortlist_agent_quotes', operation: 'delete', app_version: '1.0.0' },
          },
          {
            event: 'storage_write_failed',
            props: { store: 'club_dna_weights', operation: 'put', app_version: '1.0.0' },
          },
        ],
      );
      assert.equal(sentryExceptions.length, 3);

      // Opt-out suppresses events
      captured.length = 0;
      setUsageSignalsEnabled(false);
      rerender(<Harness storage={okStorage} />);
      act(() => {
        latest.setClubDnaWeights(DEFAULT_CLUB_DNA_WEIGHTS);
      });
      assert.equal(captured.length, 0);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('uses rem-based auto-fit grids with min-w-0 and wrapping tiles on per-90 and Head-to-Head radar sections', () => {
    const squad = makeComponentSquad();
    const target = makeTarget({
      seasonStats: {
        minutes: 1420,
        starts: 16,
        subApps: 2,
        goals: 9,
        assists: 4,
        expectedGoals: 7.8,
        expectedAssists: 3.4,
        keyPasses: 29,
        tacklesCompleted: 14,
        interceptions: 8,
        averageRating: 7.31,
        leaguePeerMedianRating: 6.95,
        ratingVsLeaguePeer: 0.36,
        goalsPer90: 0.57,
        xGPer90: 0.49,
        assistsPer90: 0.25,
        xAPer90: 0.22,
        keyPassesPer90: 1.85,
        tacklesIntPer90: 1.42,
        goalsMinusXg: 1.2,
        assistsMinusXa: 0.6,
      },
    });
    const advice = makeShortlistAdvice(target);

    render(
      <ScoutTargetDetailModal
        target={target}
        shortlistAdvice={advice}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        squadPlayers={squad}
        isTracked={false}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
        onClose={() => {}}
      />,
    );

    // Season per-90 metric strip uses canonical InlineMetricStrip (<dl> with lg:grid-cols-6 and min-w-0 items)
    const keyPassesLabel = screen.getByText('Key Passes/90');
    const statCard = keyPassesLabel.parentElement;
    assert.ok(statCard?.className.includes('min-w-0'), 'Expected per-90 stat card to have min-w-0');
    const per90Grid = statCard?.parentElement;
    assert.equal(
      per90Grid?.tagName,
      'DL',
      'Expected per-90 metrics to render in canonical InlineMetricStrip <dl>',
    );
    assert.ok(
      per90Grid?.className.includes('lg:grid-cols-6') && per90Grid.className.includes('border-y'),
      `Expected per-90 InlineMetricStrip to use lg:grid-cols-6 hairline strip, got: ${per90Grid?.className}`,
    );

    // Switch to Head-to-Head tab and verify 9rem auto-fit radar grid and wrapping tile rows
    fireEvent.click(screen.getByRole('tab', { name: 'Head-to-Head' }));
    const finishingLabel = screen
      .getAllByText('Finishing')
      .find(
        (el: HTMLElement) =>
          el.tagName === 'SPAN' &&
          Boolean(el.parentElement?.className.includes('surface-recessed')),
      );
    assert.ok(finishingLabel, 'Expected Finishing span in Head-to-Head radar tiles');
    const radarTile = finishingLabel.parentElement;
    assert.ok(
      radarTile?.className.includes('min-w-0') &&
        radarTile.className.includes('flex-wrap') &&
        radarTile.className.includes('gap-x-2') &&
        radarTile.className.includes('gap-y-1'),
      `Expected radar tile row to include min-w-0 and flex-wrap gap spacing, got: ${radarTile?.className}`,
    );
    const radarGrid = radarTile?.parentElement;
    assert.ok(
      radarGrid?.className.includes('grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))]') &&
        !radarGrid.className.includes('grid-cols-2'),
      `Expected Head-to-Head radar grid to use 9rem auto-fit instead of fixed grid-cols-2, got: ${radarGrid?.className}`,
    );
  });
});
