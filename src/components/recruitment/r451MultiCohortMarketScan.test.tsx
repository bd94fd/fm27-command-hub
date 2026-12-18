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
import { CurrencyProvider } from '../../context/CurrencyContext';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { makeComponentSquad } from '../../test/componentFixtures';
import type { RecruitmentTarget } from '../../types/fmSave';
import { hydrateAppFromDecodedFmSave, type DecodedFmSavePayload } from '../../utils/fmSaveHydrator';
import { evaluateInGameShortlist } from '../../utils/shortlistAdviceEngine';
import { buildSquadTransferAudit } from '../../utils/transferAudit';
import {
  EMPTY_SHORTLIST_ADVANCED_FILTERS,
  computeShortlistRoleFitMaps,
  matchesShortlistAdvancedFilters,
} from '../../utils/shortlistFilterEngine';
import {
  EXPIRING_MARKET_LIST_ID,
  IN_GAME_SHORTLIST_ID,
  RELEASE_CLAUSES_MARKET_LIST_ID,
  SURPLUS_POOL_MARKET_LIST_ID,
  ShortlistSwitcherStrip,
} from './ShortlistSwitcherStrip';
import { ShortlistView } from './ShortlistView';

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    age: 22,
    nationality: 'POR',
    primaryPosition: 'WB (R)',
    positionRatings: { WBR: 20, DR: 16 },
    currentClub: 'Vitória SC',
    shortlistOrigin: 'save_market_scan',
    marketCohort: 'expiring',
    currentWagePw: 18_500,
    transferValue: 9_000_000,
    transferValueState: 'ok',
    demandedWageEur: 20_000,
    contractExpiryMonths: 24,
    isFreeAgent: false,
    personality: 'Professional',
    secondaryPositions: ['DR'],
    attributes: {
      pace: 16,
      acceleration: 16,
      stamina: 16,
      crossing: 15,
      dribbling: 15,
      passing: 14,
      vision: 14,
      decisions: 14,
      tackling: 14,
      positioning: 14,
      workRate: 16,
    },
    ...overrides,
  };
}

function buildTestAudit(targets: RecruitmentTarget[]) {
  const squad = makeComponentSquad();
  const finances = {
    balance: 25_000_000,
    wageBudgetWeekly: 450_000,
    wagePayrollWeekly: 320_000,
    transferBudgetRemaining: 20_000_000,
    currencySymbol: '£' as const,
  };
  const transferAudit = buildSquadTransferAudit(squad, '2027-01-15', finances);
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit: transferAudit,
    transferBudgetRemaining: finances.transferBudgetRemaining,
  });
  return { squad, shortlistAudit };
}

describe('R451: Bounded multi-cohort save market scan hydration, switcher, and filtering', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('hydrateAppFromDecodedFmSave preserves valid marketCohort tags, defaults legacy save_market_scan to expiring, and scrubs CA/PA', () => {
    const rawDecoded = {
      meta: {
        clubName: 'Brighton',
        gameDate: '2027-01-15',
        currencySymbol: '£',
      },
      players: [],
      staff: [],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      leagueTable: [],
      activeInjuries: [],
      mentoring: [],
      finances: {},
      recruitmentTargets: [
        {
          ...makeTarget({
            uid: 1,
            name: 'Diogo Valente',
            shortlistOrigin: 'save_market_scan',
            marketCohort: 'release_clause',
          }),
          ca: 155,
          pa: 175,
          currentAbility: 155,
          potentialAbility: 175,
          hiddenPersonality: { professionalism: 18 },
        },
        {
          ...makeTarget({
            uid: 2,
            name: 'Reserve Gem',
            shortlistOrigin: 'save_market_scan',
            marketCohort: 'surplus_pool',
          }),
        },
        {
          ...makeTarget({
            uid: 3,
            name: 'Legacy Market Scan',
            shortlistOrigin: 'save_market_scan',
            marketCohort: undefined,
          }),
        },
        {
          ...makeTarget({
            uid: 4,
            name: 'In-Game Pick',
            shortlistOrigin: 'in_game_shortlist',
            marketCohort: undefined,
          }),
        },
      ],
    } as unknown as DecodedFmSavePayload;

    const hydrated = hydrateAppFromDecodedFmSave(rawDecoded, [], []);
    assert.equal(hydrated.recruitmentTargets.length, 4);

    const [t1, t2, t3, t4] = hydrated.recruitmentTargets;
    assert.equal(t1.shortlistOrigin, 'save_market_scan');
    assert.equal(t1.marketCohort, 'release_clause');
    assert.equal('ca' in t1, false);
    assert.equal('pa' in t1, false);
    assert.equal('currentAbility' in t1, false);
    assert.equal('potentialAbility' in t1, false);
    assert.equal('hiddenPersonality' in t1, false);

    assert.equal(t2.marketCohort, 'surplus_pool');
    assert.equal(t3.marketCohort, 'expiring');
    assert.equal(t4.marketCohort, undefined);
  });

  test('ShortlistSwitcherStrip renders Expiring, Release Clauses, and Surplus / League Pool pills with counts and callbacks', () => {
    const selected: string[] = [];
    render(
      <ShortlistSwitcherStrip
        inGameCount={18}
        expiringMarketCount={114}
        releaseClausesCount={142}
        surplusPoolCount={128}
        shortlists={[]}
        activeListId={RELEASE_CLAUSES_MARKET_LIST_ID}
        onSelectList={(id) => selected.push(id)}
      />,
    );

    const expiringBtn = screen.getByRole('button', { name: 'Expiring (114)' });
    const releaseBtn = screen.getByRole('button', { name: 'Release Clauses (142)' });
    const surplusBtn = screen.getByRole('button', { name: 'Surplus / League Pool (128)' });

    assert.equal(expiringBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(releaseBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(surplusBtn.getAttribute('aria-pressed'), 'false');

    fireEvent.click(expiringBtn);
    fireEvent.click(surplusBtn);
    fireEvent.click(screen.getByRole('button', { name: 'In-Game Shortlist (18)' }));

    assert.deepEqual(selected, [
      EXPIRING_MARKET_LIST_ID,
      SURPLUS_POOL_MARKET_LIST_ID,
      IN_GAME_SHORTLIST_ID,
    ]);
  });

  test('ShortlistView partitions all 3 market cohorts cleanly and reuses ShortlistFilterDrawer release-clause, role-fit, and attribute rules', () => {
    const inGameTarget = makeTarget({
      uid: 100,
      name: 'In-Game Prospect',
      shortlistOrigin: 'in_game_shortlist',
      marketCohort: undefined,
    });
    const expiringTarget = makeTarget({
      uid: 201,
      name: 'Expiring Freebie',
      shortlistOrigin: 'save_market_scan',
      marketCohort: 'expiring',
      contractExpiryMonths: 5,
    });
    const rcBargain = makeTarget({
      uid: 202,
      name: 'Diogo Valente',
      shortlistOrigin: 'save_market_scan',
      marketCohort: 'release_clause',
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        releaseClauses: [{ type: 'Minimum Fee Release', amount: 11_500_000 }],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
      attributes: {
        pace: 17,
        acceleration: 16,
        stamina: 16,
        crossing: 15,
        dribbling: 15,
        passing: 15,
        vision: 14,
        decisions: 15,
        tackling: 15,
        positioning: 14,
        workRate: 16,
        offTheBall: 15,
        teamwork: 16,
        technique: 15,
        firstTouch: 15,
        agility: 15,
      },
    });
    const rcExpensive = makeTarget({
      uid: 203,
      name: 'Expensive Clause',
      shortlistOrigin: 'save_market_scan',
      marketCohort: 'release_clause',
      contractDetails: {
        promisedPlayingTime: 'Squad Player',
        releaseClauses: [{ type: 'Minimum Fee Release', amount: 35_000_000 }],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
      },
      attributes: {
        pace: 12,
        acceleration: 12,
        stamina: 13,
        crossing: 12,
        dribbling: 12,
        passing: 12,
        vision: 12,
        decisions: 12,
        tackling: 12,
        positioning: 12,
        workRate: 12,
      },
    });
    const surplusTarget = makeTarget({
      uid: 204,
      name: 'Surplus Reserve',
      primaryPosition: 'MC',
      shortlistOrigin: 'save_market_scan',
      marketCohort: 'surplus_pool',
      currentClub: 'Manchester City',
    });

    const { squad, shortlistAudit } = buildTestAudit([
      inGameTarget,
      expiringTarget,
      rcBargain,
      rcExpensive,
      surplusTarget,
    ]);

    // Engine check: release clause max + visible attribute rule + IP role fit filter the release_clause cohort accurately
    const rcAdviceItems = shortlistAudit.items.filter(
      (i) => i.target.marketCohort === 'release_clause',
    );
    const roleFitMaps = computeShortlistRoleFitMaps(rcAdviceItems, [], {
      roleMatchMode: 'fit',
      ipRole: 'Wing-Back',
      oopRole: 'ALL',
    });
    const matchedRc = rcAdviceItems.filter((item) =>
      matchesShortlistAdvancedFilters(
        item,
        {
          ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
          ranges: {
            ...EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
            releaseClause: { min: null, max: 15_000_000 },
          },
          ipRole: 'Wing-Back',
          roleMatchMode: 'fit',
          roleFitMinPct: 70,
          attributeRules: [{ id: 'pace-min', key: 'attr_pace', min: 15, max: null }],
        },
        roleFitMaps,
      ),
    );
    assert.deepEqual(
      matchedRc.map((i) => i.target.name),
      ['Diogo Valente'],
    );

    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={shortlistAudit}
            trackedTargets={[]}
            shortlists={[]}
            players={squad}
            clubName="Brighton"
            fastSync={false}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Switch to Release Clauses
    fireEvent.click(screen.getByRole('button', { name: 'Release Clauses (2)' }));
    assert.ok(screen.getByText('Diogo Valente'));
    assert.ok(screen.getByText('Expensive Clause'));
    assert.equal(Boolean(screen.queryByText('Expiring Freebie')), false);
    assert.equal(Boolean(screen.queryByText('Surplus Reserve')), false);

    // Open ShortlistFilterDrawer and filter by Release Clause max = 15M
    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    const maxClauseInput = screen.getByLabelText(/Maximum Minimum Release Clause/i);
    fireEvent.change(maxClauseInput, { target: { value: '15M' } });

    const valenteCard = screen.getByText('Diogo Valente').closest('article');
    assert.ok(valenteCard, 'expected Diogo Valente card');
    assert.equal(valenteCard.parentElement?.querySelectorAll('article').length, 1);

    // Switch to Surplus / League Pool
    fireEvent.click(screen.getByRole('button', { name: 'Surplus / League Pool (1)' }));
    // Clear filter so Surplus Reserve (no release clause) is visible
    fireEvent.click(screen.getAllByRole('button', { name: /^Reset/i })[0]);
    assert.ok(screen.getByText('Surplus Reserve'));
    assert.equal(Boolean(screen.queryByText('Diogo Valente')), false);
  });

  test('ShortlistView shows Fast Sync notice on Release Clauses and Surplus / League Pool when fastSync is true', () => {
    const { squad, shortlistAudit } = buildTestAudit([]);
    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={shortlistAudit}
            trackedTargets={[]}
            shortlists={[]}
            players={squad}
            clubName="Brighton"
            fastSync={true}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Release Clauses (0)' }));
    assert.ok(screen.getByText('Market Scan Requires Full Sync'));

    fireEvent.click(screen.getByRole('button', { name: 'Surplus / League Pool (0)' }));
    assert.ok(screen.getByText('Market Scan Requires Full Sync'));
  });
});
