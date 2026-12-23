/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R522 component tests:
 * - ShortlistFilterDrawer: Minutes, Avg Rating, and Signing Realism controls
 * - ShortlistView: Proven Performers quick filter, Rep vs You badges, inline season-output metrics
 * - ScoutTargetDetailModal: Season Output panel + Bid Estimator & Signing Realism (incl. England U24 tribunal warning)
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
import type { RecruitmentTarget } from '../types/fmSave';
import { DEFAULT_CLUB_DNA_WEIGHTS } from '../utils/clubDnaWeightsSchema';
import { evaluateInGameShortlist } from '../utils/shortlistAdviceEngine';
import { attachBidRealismToShortlistAudit } from '../utils/shortlistBidRealism';
import { buildSquadTransferAudit } from '../utils/transferAudit';
import { ScoutTargetDetailModal } from './ScoutTargetDetailModal';
import { ShortlistView } from './recruitment/ShortlistView';

function makeRichTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9201,
    name: 'Matteo Conti',
    age: 23,
    nationality: 'Italy',
    currentClub: 'Bologna',
    primaryPosition: 'ST (C)',
    positionRatings: { 'ST (C)': 20 },
    preferredFoot: 'Right',
    heightCm: 184,
    personality: 'Driven',
    isFreeAgent: false,
    expires: '30/06/2028',
    contractExpiryMonths: 24,
    currentWagePw: 55_000,
    demandedWageEur: 85_000,
    transferValue: 32_000_000,
    transferValueState: 'ok',
    shortlistOrigin: 'in_game_shortlist',
    playerReputation: 7100,
    clubReputation: 7000,
    squadStatus: 'Important Player',
    clubCountry: 'Italy',
    seasonStats: {
      minutes: 1845,
      starts: 21,
      subApps: 2,
      averageRating: 7.38,
      goals: 13,
      expectedGoals: 11.2,
      assists: 5,
      expectedAssists: 4.4,
      keyPasses: 38,
      tacklesCompleted: 18,
      interceptions: 11,
      goalsPer90: 0.63,
      assistsPer90: 0.24,
      xGPer90: 0.54,
      xAPer90: 0.21,
      keyPassesPer90: 1.85,
      tacklesIntPer90: 1.42,
      goalsMinusXg: 1.8,
      assistsMinusXa: 0.6,
      leaguePeerMedianRating: 7.04,
      ratingVsLeaguePeer: 0.34,
    },
    attributes: {
      finishing: 16,
      dribbling: 15,
      firstTouch: 15,
      passing: 14,
      offTheBall: 16,
      composure: 15,
      pace: 16,
      acceleration: 15,
      determination: 16,
    },
    ...overrides,
  };
}

describe('Roadmap R522: ShortlistView & ScoutTargetDetailModal UI', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ matchMedia: () => false });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('ShortlistView renders Proven Performers chip, Signing Realism drawer control, Rep badge, and inline season output', () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-08-01', {
      balanceNum: 80_000_000,
      transferBudgetRemaining: 45_000_000,
      wageBudgetWeekly: 1_500_000,
      wagePayrollWeekly: 1_100_000,
    });
    const provenTarget = makeRichTarget();
    const noStatsTarget = makeRichTarget({
      uid: 9202,
      name: 'Unproven Rookie',
      seasonStats: undefined,
      playerReputation: 9400,
      clubReputation: 9500,
      squadStatus: 'Star Player',
    });

    const baseShortlistAudit = evaluateInGameShortlist({
      shortlistTargets: [provenTarget, noStatsTarget],
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 45_000_000,
      managedClubReputation: 7500,
    });
    const shortlistAudit = attachBidRealismToShortlistAudit(baseShortlistAudit, {
      audit,
      transferBudgetRemaining: 45_000_000,
      managedClubReputation: 7500,
    });

    render(
      <ShortlistView
        shortlistAudit={shortlistAudit}
        trackedTargets={[]}
        initialFiltersOpen={true}
        handleAskAnalystCompareShortlist={() => {}}
        handleOpenTargetCard={() => {}}
        setCompareTarget={() => {}}
        handleToggleTrack={() => {}}
        handleToggleCompareTray={() => {}}
        compareTrayTargets={[]}
      />,
    );

    // Drawer exposes Minutes, Avg Rating, and Signing Realism
    assert.ok(screen.getByLabelText('Signing Realism'));
    assert.ok(screen.getByLabelText('Minimum Season Minutes'));
    assert.ok(screen.getByLabelText('Minimum Season Average Rating'));

    // Rep vs You badges and inline season output metrics render on cards
    assert.ok(screen.getByText('Rep: Likely'));
    assert.ok(screen.getByText('Rep: Unlikely'));
    assert.ok(screen.getByText('1,845m'));
    assert.ok(screen.getByText('+1.80 vs xG'));

    // Proven Performers quick filter narrows the matched shortlist cards to Matteo Conti only
    const provenChip = screen.getByText('Proven Performers (1)');
    fireEvent.click(provenChip);
    assert.ok(screen.queryByLabelText('Select Matteo Conti') !== null);
    assert.ok(screen.queryByLabelText('Select Unproven Rookie') === null);

    // Reset to All and filter by Signing Realism = UNLIKELY -> shows only Unproven Rookie
    fireEvent.click(screen.getByText('All (2)'));
    const realismSelect = screen.getByLabelText('Signing Realism');
    fireEvent.change(realismSelect, { target: { value: 'UNLIKELY' } });
    assert.ok(screen.queryByLabelText('Select Unproven Rookie') !== null);
    assert.ok(screen.queryByLabelText('Select Matteo Conti') === null);
  });

  test('ScoutTargetDetailModal renders Season Output, Bid Estimator, Rep vs You, and England U24 tribunal warning', () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-08-01', {
      balanceNum: 80_000_000,
      transferBudgetRemaining: 45_000_000,
      wageBudgetWeekly: 1_500_000,
      wagePayrollWeekly: 1_100_000,
    });

    const target = makeRichTarget({
      uid: 9205,
      name: 'Liam Brooks',
      age: 21,
      contractExpiryMonths: 1,
      expires: '30/06/2027',
      clubCountry: 'England',
    });

    const baseAdviceSummary = evaluateInGameShortlist({
      shortlistTargets: [target],
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 45_000_000,
      managedClubReputation: 7500,
      managedClubCountry: 'England',
    });
    const [advice] = attachBidRealismToShortlistAudit(baseAdviceSummary, {
      audit,
      transferBudgetRemaining: 45_000_000,
      managedClubReputation: 7500,
      managedClubCountry: 'England',
    }).items;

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

    assert.ok(screen.getByText('Bid Estimator'));
    assert.ok(screen.getByText('Rep vs You · Signing Realism'));
    assert.ok(screen.getByText('Likely'));
    assert.ok(screen.getAllByText(/England U24 Tribunal Warning/).length >= 1);
    assert.ok(screen.getByText('Season Output'));
    assert.ok(screen.getByText(/7\.38 Avg Rating/));
    assert.ok(screen.getByText(/7\.04 League Peer Median/));
    assert.ok(screen.getByText('0.63'));
    assert.ok(screen.getByText(/\+1\.80 Goals vs xG/));

    // Clean empty note when seasonStats is absent
    const targetWithoutStats = makeRichTarget({ uid: 9206, seasonStats: undefined });
    rerender(
      <ScoutTargetDetailModal
        target={targetWithoutStats}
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
    assert.ok(screen.getByText(/No current-season match output decoded/));
  });
});
