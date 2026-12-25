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
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import type { RecruitmentTarget } from '../types/fmSave';
import { DEFAULT_CLUB_DNA_WEIGHTS } from '../utils/clubDnaWeightsSchema';
import { buildTargetVsStarterComparison } from '../utils/recruitmentHelpers';
import type { ShortlistTargetAdvice } from '../utils/shortlistAdviceEngine';
import type { ShortlistAgentQuote } from '../utils/shortlistAgentQuotes';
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
});
