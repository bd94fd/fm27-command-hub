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
import { makeComponentPlayer } from '../../test/componentFixtures';
import { analyzePlayerCard, type PlayerCardAnalysis } from '../../utils/playerCardAnalysis';
import { MISSING_VALUE } from '../../utils/formatting';
import { CurrencyProvider } from '../../context/CurrencyContext';
import { ContractTab } from './ContractTab';

function makeAnalysis(
  player = makeComponentPlayer(),
  overrides: {
    seasonProduction?: Partial<PlayerCardAnalysis['seasonProduction']>;
    contractStanding?: Partial<PlayerCardAnalysis['contractStanding']>;
  } = {},
): PlayerCardAnalysis {
  const base = analyzePlayerCard(player, [player], null, undefined, '14/03/2027');
  return {
    ...base,
    seasonProduction: {
      ...base.seasonProduction,
      ...overrides.seasonProduction,
    },
    contractStanding: {
      ...base.contractStanding,
      ...overrides.contractStanding,
    },
  };
}

describe('ContractTab', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders played season production, loan rows, clauses, bonuses, notes, and career history', () => {
    const player = makeComponentPlayer({
      name: 'Sam Peeters',
      statsSource: 'Season Stats',
      apps: '18 (2)',
      minutes: 1520,
      rating: 7.45,
      goals: 11,
      xG: 8.2,
      xGPer90: 0.49,
      assists: 5,
      xA: 3.4,
      xAPer90: 0.2,
      drbPer90: 2.35,
      prPassesPer90: 3.1,
      intPer90: 0.65,
      tckPct: 64,
      hdrPct: 51,
      onLoan: true,
      loanDetails: {
        parentClub: 'Club Brugge',
        parentClubUid: 200,
        loanStart: '01/07/2026',
        loanEnd: '30/06/2027',
        loanMonthsLeft: 4,
        parentWagePw: 2000,
        borrowerWagePw: 1200,
        wageSharePct: 60,
      },
      marketValue: 1_200_000,
      marketValueCapped: true,
      potentialUncertain: true,
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        optionalExtensionYears: 2,
        releaseClauses: [{ type: 'Minimum Fee Release', amount: 3_500_000 }],
        bonuses: {
          appearanceFee: 450,
          goalBonus: 300,
          assistBonus: 200,
          cleanSheetBonus: 150,
          unusedSubFee: 900,
        },
        otherClauses: [
          {
            category: 'wage_rise',
            label: 'Yearly Wage Rise',
            percentage: 10,
            amount: null,
          },
          {
            category: 'extension',
            label: '1-Year Extension After Games',
            percentage: null,
            amount: null,
          },
          {
            category: 'sell_on',
            label: 'Next Sale Profit Share',
            percentage: 15,
            amount: null,
          },
          {
            category: 'wage_drop',
            label: 'Relegation Wage Drop',
            percentage: 25,
            amount: null,
          },
        ],
        loanWageContributionPct: 60,
      },
      seasonHistory: [
        {
          season: '2025/26',
          club: 'KVV Zelzate',
          apps: 28,
          goals: 14,
          assists: 6,
          avgRating: 7.31,
        },
        { season: '2024/25', club: 'KSC Lokeren', apps: 22, goals: 8, assists: 4, avgRating: 7.05 },
      ],
    });

    const analysis = makeAnalysis(player, {
      seasonProduction: {
        mode: 'has_stats',
        hasPlayed: true,
        finishingNote: 'Outperforming xG by +2.8 goals',
        creationNote: 'Converting assists above xA',
      },
      contractStanding: {
        promisedPlayingTime: 'Regular Starter',
        monthsRemaining: 15,
        promiseMismatch: 'Playing time below Regular Starter promise',
      },
    });

    render(<ContractTab player={player} analysis={analysis} />);

    // Season Production
    assert.ok(screen.getByText('Season Stats'));
    assert.ok(screen.getByText('18 (2) (1520m)'));
    assert.ok(screen.getByText('7.45'));
    assert.ok(screen.getByText(/Outperforming xG by \+2\.8 goals/));
    assert.ok(screen.getByText(/Converting assists above xA/));

    // Contract & Squad Standing + Loan rows + Capped value + Ranged potential + Promise mismatch
    assert.ok(screen.getByText('Club Brugge'));
    assert.ok(screen.getByText('30/06/2027 (4m left)'));
    assert.ok(screen.getByText('60%'));
    assert.ok(screen.getByText(/Not for sale/i));
    assert.ok(screen.getByText(/\(Ranged\)/));
    assert.ok(screen.getByText('Playing time below Regular Starter promise'));

    // Clauses & Bonuses
    assert.ok(screen.getByText('Promised: Regular Starter'));
    assert.ok(screen.getByText('+2 years (Club Option)'));
    assert.ok(screen.getByText(/Minimum Fee Release:/));
    assert.ok(screen.getByText(/Appearance Fee:/));
    assert.ok(screen.getByText(/Goal Bonus:/));
    assert.ok(screen.getByText(/Assist Bonus:/));
    assert.ok(screen.getByText(/Clean Sheet Bonus:/));
    assert.ok(screen.getByText(/Unused Sub Fee:/));
    assert.ok(screen.getByText('Loan Wage Split: 60%'));
    assert.ok(screen.getByText('Wage, Extension & Sell-On Clauses'));

    // Career Season History (both mobile card and desktop table)
    assert.ok(screen.getByText('Career Season History (2 Seasons)'));
    assert.ok(screen.getAllByText('2025/26').length >= 1);
    assert.ok(screen.getAllByText('7.31').length >= 1);
  });

  test('renders Fast Sync missing banner and trial player with standard contract terms and no history', () => {
    const player = makeComponentPlayer({
      onTrial: true,
      expires: '15/04/2027',
      marketValue: 0,
      contractDetails: {
        promisedPlayingTime: '',
        releaseClauses: [],
        optionalExtensionYears: 1,
        bonuses: {},
        loanWageContributionPct: null,
      },
      seasonHistory: [],
    });

    const analysis = makeAnalysis(player, {
      seasonProduction: {
        mode: 'fast_sync_missing',
        hasPlayed: false,
      },
      contractStanding: {
        promisedPlayingTime: '',
        monthsRemaining: null,
        promiseMismatch: null,
      },
    });

    render(<ContractTab player={player} analysis={analysis} />);

    assert.ok(screen.getByText(/Fast Sync mode active:/));
    assert.ok(
      screen.getByText('Awaiting Full Sync to populate appearances, goals, assists and ratings.'),
    );
    assert.ok(screen.getByText('On Trial'));
    assert.ok(screen.getByText('Trial Ends:'));
    assert.ok(screen.getByText('+1 year (Club Option)'));
    assert.ok(screen.getByText('No release clauses'));
    assert.ok(screen.getByText('Standard terms'));
    assert.equal(screen.queryByText(/Career Season History/) === null, true);
  });

  test('renders preseason_no_matches and stats_unavailable banners plus zero-stat MISSING_VALUE fallbacks', () => {
    const player = makeComponentPlayer({
      rating: 0,
      drbPer90: 0,
      prPassesPer90: 0,
      intPer90: 0,
      tckPct: 0,
      hdrPct: 0,
      onLoan: true,
      loanDetails: {
        parentClub: '',
        parentClubUid: null,
        loanStart: null,
        loanEnd: '',
        loanMonthsLeft: null,
        parentWagePw: null,
        borrowerWagePw: null,
        wageSharePct: null,
      },
      contractDetails: undefined,
    });

    // 1. preseason_no_matches
    const preseasonAnalysis = makeAnalysis(player, {
      seasonProduction: {
        mode: 'preseason_no_matches',
        hasPlayed: false,
      },
    });
    const { rerender } = render(<ContractTab player={player} analysis={preseasonAnalysis} />);
    assert.ok(screen.getByText(/Pre-season snapshot \(0 competitive matches played\):/));
    assert.ok(screen.getByText('No competitive appearances recorded yet this season.'));

    // 2. stats_unavailable
    const unavailableAnalysis = makeAnalysis(player, {
      seasonProduction: {
        mode: 'stats_unavailable',
        hasPlayed: false,
      },
    });
    rerender(<ContractTab player={player} analysis={unavailableAnalysis} />);
    assert.ok(screen.getByText(/Season match stats unavailable in this snapshot:/));
    assert.ok(screen.getByText('Season stats were not populated for this snapshot.'));

    // 3. Played with zero/null sub-metrics -> MISSING_VALUE fallbacks
    const playedZeroAnalysis = makeAnalysis(player, {
      seasonProduction: {
        mode: 'has_stats',
        hasPlayed: true,
        finishingNote: null,
        creationNote: null,
      },
    });
    rerender(<ContractTab player={player} analysis={playedZeroAnalysis} />);
    const allText = harness.document.body.textContent ?? '';
    assert.ok(allText.includes(MISSING_VALUE));
  });

  test('R639: renders Run Full Sync button on fast_sync_missing and stats_unavailable notices and replaces stale Club KPIs copy', () => {
    const player = makeComponentPlayer({ minutes: 0, apps: '0' });
    let clicks = 0;
    const onRequestFullSync = () => {
      clicks += 1;
    };

    const fastSyncAnalysis = makeAnalysis(player, {
      seasonProduction: { mode: 'fast_sync_missing', hasPlayed: false },
    });
    const { rerender } = render(
      <ContractTab
        player={player}
        analysis={fastSyncAnalysis}
        onRequestFullSync={onRequestFullSync}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(clicks, 1);

    const preseasonAnalysis = makeAnalysis(player, {
      seasonProduction: { mode: 'preseason_no_matches', hasPlayed: false },
    });
    rerender(
      <ContractTab
        player={player}
        analysis={preseasonAnalysis}
        onRequestFullSync={onRequestFullSync}
      />,
    );
    assert.equal(screen.queryByRole('button', { name: 'Run Full Sync' }), null);

    const unavailableAnalysis = makeAnalysis(player, {
      seasonProduction: { mode: 'stats_unavailable', hasPlayed: false },
    });
    rerender(
      <ContractTab
        player={player}
        analysis={unavailableAnalysis}
        onRequestFullSync={onRequestFullSync}
      />,
    );
    const bodyText = harness.document.body.textContent ?? '';
    assert.match(bodyText, /Data & Save in Hub/i);
    assert.doesNotMatch(bodyText, /Club KPIs/i);
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(clicks, 2);
  });

  test('R645: threads active EUR currencySymbol into playbook contract notes with zero stray £', () => {
    const player = makeComponentPlayer({
      wagePw: 1000,
      marketValue: 1_000_000,
      ability: 3.5,
      potential: 4.0,
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        optionalExtensionYears: 0,
        loanWageContributionPct: null,
        bonuses: {
          appearanceFee: null,
          goalBonus: null,
          assistBonus: null,
          cleanSheetBonus: null,
          unusedSubFee: 150,
        },
        releaseClauses: [{ type: 'Minimum Fee Release', amount: 200_000 }],
      },
    });
    const analysis = makeAnalysis(player);

    render(
      <CurrencyProvider currencySymbol="€">
        <ContractTab player={player} analysis={analysis} />
      </CurrencyProvider>,
    );

    const bodyText = harness.document.body.textContent ?? '';
    assert.ok(bodyText.includes('€150/match'));
    assert.ok(bodyText.includes('€200,000'));
    assert.ok(!bodyText.includes('£'));
  });
});
