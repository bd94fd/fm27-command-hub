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
import { makeComponentHydratedSave, makeComponentPlayer } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import type {
  CompetitionRegistrationRules,
  DivisionFixture,
  LeagueTableRow,
  UpcomingFixtureRecord,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { LeagueReportPanel } from './LeagueReportPanel';
import { MatchPrepCard } from './MatchPrepCard';
import { NextMatchBriefingCard } from './analyst/NextMatchBriefingCard';
import { PoissonMatchOddsBlock } from './PoissonMatchOddsBlock';
import { computeNextMatchPoissonOdds } from '../utils/leagueProjections';

function buildSixClubLeagueData(): {
  rows: LeagueTableRow[];
  fixtures: DivisionFixture[];
  upcomingFixtures: UpcomingFixtureRecord[];
} {
  const clubs = [
    { uid: 101, name: 'Albion Rovers', attack: 2, defense: 0 },
    { uid: 102, name: 'Kingsport United', attack: 2, defense: 1 },
    { uid: 103, name: 'FC Northbridge', attack: 1, defense: 1 },
    { uid: 104, name: 'Harbor City', attack: 1, defense: 1 },
    { uid: 105, name: 'Westvale Athletic', attack: 1, defense: 2 },
    { uid: 106, name: 'Millbrook FC', attack: 0, defense: 2 },
  ];

  // Build full double round-robin (30 matches total): first 15 played, last 15 remaining.
  const allPairs: Array<{ homeIdx: number; awayIdx: number }> = [];
  for (let i = 0; i < clubs.length; i += 1) {
    for (let j = 0; j < clubs.length; j += 1) {
      if (i !== j) allPairs.push({ homeIdx: i, awayIdx: j });
    }
  }

  const stats = clubs.map((c) => ({
    clubUid: c.uid,
    clubName: c.name,
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    points: 0,
    form: [] as string[],
  }));

  const fixtures: DivisionFixture[] = allPairs.map((pair, idx) => {
    const played = idx < 15;
    const h = clubs[pair.homeIdx];
    const a = clubs[pair.awayIdx];
    const day = 1 + (idx % 28);
    const month = 8 + Math.floor(idx / 5);
    const year = month > 12 ? 2027 : 2026;
    const normMonth = month > 12 ? month - 12 : month;
    const dateIso = `${year}-${String(normMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    if (!played) {
      return {
        homeClubUid: h.uid,
        awayClubUid: a.uid,
        homeGoals: null,
        awayGoals: null,
        dateIso,
        played: false,
      };
    }

    const homeGoals = Math.max(0, h.attack + (idx % 2) - Math.floor(a.defense / 2));
    const awayGoals = Math.max(0, a.attack - Math.floor(h.defense / 2));

    const hs = stats[pair.homeIdx];
    const as = stats[pair.awayIdx];
    hs.played += 1;
    as.played += 1;
    hs.goalsFor += homeGoals;
    hs.goalsAgainst += awayGoals;
    as.goalsFor += awayGoals;
    as.goalsAgainst += homeGoals;
    if (homeGoals > awayGoals) {
      hs.won += 1;
      hs.points += 3;
      hs.form.push('W');
      as.lost += 1;
      as.form.push('L');
    } else if (homeGoals < awayGoals) {
      as.won += 1;
      as.points += 3;
      as.form.push('W');
      hs.lost += 1;
      hs.form.push('L');
    } else {
      hs.drawn += 1;
      hs.points += 1;
      hs.form.push('D');
      as.drawn += 1;
      as.points += 1;
      as.form.push('D');
    }

    return {
      homeClubUid: h.uid,
      awayClubUid: a.uid,
      homeGoals,
      awayGoals,
      dateIso,
      played: true,
    };
  });

  stats.sort(
    (a, b) =>
      b.points - a.points ||
      b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst) ||
      b.goalsFor - a.goalsFor,
  );

  const rows: LeagueTableRow[] = stats.map((s, idx) => ({
    position: idx + 1,
    clubUid: s.clubUid,
    clubName: s.clubName,
    played: s.played,
    won: s.won,
    drawn: s.drawn,
    lost: s.lost,
    goalsFor: s.goalsFor,
    goalsAgainst: s.goalsAgainst,
    goalDifference: s.goalsFor - s.goalsAgainst,
    points: s.points,
    form: s.form.slice(-5),
  }));

  const upcomingFixtures: UpcomingFixtureRecord[] = [
    {
      dateIso: '2027-01-16',
      dateDmy: '16/01/2027',
      competitionId: 11,
      competition: 'Premier Division',
      opponent: 'Kingsport United',
      opponentClubUid: 102,
      venue: 'H',
    },
  ];

  return { rows, fixtures, upcomingFixtures };
}

function buildDecodedPayload(
  overrides?: Partial<DecodedFmSavePayload>,
  options?: { includeFixtures?: boolean; competitionRules?: CompetitionRegistrationRules },
): DecodedFmSavePayload {
  const { rows, fixtures, upcomingFixtures } = buildSixClubLeagueData();
  const includeFixtures = options?.includeFixtures ?? true;
  return {
    meta: {
      gameDate: '12/01/2027',
      gameDateIso: '2027-01-12',
      clubName: 'Albion Rovers',
      division: 'Premier Division',
      managerName: 'Alex Reid',
      seasonLabel: '2026/27',
    },
    clubUid: 101,
    leagueStanding: {
      competitionId: 11,
      competitionName: 'Premier Division',
      position: rows.find((r) => r.clubUid === 101)?.position ?? 1,
      teamCount: rows.length,
      played: rows.find((r) => r.clubUid === 101)?.played ?? 5,
      won: rows.find((r) => r.clubUid === 101)?.won ?? 3,
      drawn: rows.find((r) => r.clubUid === 101)?.drawn ?? 1,
      lost: rows.find((r) => r.clubUid === 101)?.lost ?? 1,
      goalsFor: rows.find((r) => r.clubUid === 101)?.goalsFor ?? 9,
      goalsAgainst: rows.find((r) => r.clubUid === 101)?.goalsAgainst ?? 4,
      goalDifference: rows.find((r) => r.clubUid === 101)?.goalDifference ?? 5,
      points: rows.find((r) => r.clubUid === 101)?.points ?? 10,
      form: ['W', 'W', 'D', 'L', 'W'],
      rows,
      ...(includeFixtures ? { fixtures } : {}),
    },
    upcomingFixtures,
    ...(options?.competitionRules ? { competitionRules: options.competitionRules } : {}),
    ...overrides,
  } as DecodedFmSavePayload;
}

describe('R603 Poisson Match Odds, Projections & Season Charts UI', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('PoissonMatchOddsBlock renders full and compact variants with W/D/L summing to 100%', () => {
    const payload = buildDecodedPayload();
    const odds = computeNextMatchPoissonOdds({
      leagueStanding: payload.leagueStanding,
      upcomingFixtures: payload.upcomingFixtures,
      clubName: 'Albion Rovers',
      clubUid: 101,
    });
    assert.ok(odds, 'expected Poisson odds for domestic league fixture');
    assert.equal(odds.winPct + odds.drawPct + odds.lossPct, 100);
    assert.equal(odds.topScorelines.length, 3);

    render(<PoissonMatchOddsBlock odds={odds} variant="full" />);
    assert.ok(screen.getByText(/Pre-Match Poisson Odds/i));
    assert.ok(screen.getByText(`Win ${odds.winPct}%`));
    assert.ok(screen.getByText(`Draw ${odds.drawPct}%`));
    assert.ok(screen.getByText(`Loss ${odds.lossPct}%`));
    assert.ok(screen.getByText(odds.managedXg.toFixed(2)));
    assert.ok(screen.getByText(odds.opponentXg.toFixed(2)));
    assert.ok(screen.getByText(odds.topScorelines[0].label));
  });

  test('MatchPrepCard renders Poisson odds for domestic fixtures and omits them for non-domestic cups', () => {
    const payload = buildDecodedPayload();
    const hydrated = makeComponentHydratedSave({
      decodedPayload: payload,
    });
    const players = [
      makeComponentPlayer({ id: 'p1', name: 'Marcus Cole', position: 'ST', number: 9 }),
    ];

    render(<MatchPrepCard hydratedFmSave={hydrated} players={players} clubName="Albion Rovers" />);

    const oddsEl = screen.getByTestId('poisson-match-odds');
    assert.equal(oddsEl.getAttribute('data-odds-source'), 'fixtures');
    assert.ok(screen.getByText(/Pre-Match Poisson Odds/i));
    assert.ok(screen.getByText(/Division goal model/i));

    // Re-render with Fast Sync payload (no fixtures -> table average fallback)
    harness.cleanup();
    harness = createComponentTestHarness();
    const fastSyncPayload = buildDecodedPayload(undefined, { includeFixtures: false });
    const fastHydrated = makeComponentHydratedSave({
      fastSync: true,
      decodedPayload: fastSyncPayload,
    });
    render(
      <MatchPrepCard hydratedFmSave={fastHydrated} players={players} clubName="Albion Rovers" />,
    );
    const fallbackOddsEl = screen.getByTestId('poisson-match-odds');
    assert.equal(fallbackOddsEl.getAttribute('data-odds-source'), 'table_fallback');
    assert.ok(screen.getByText(/Table averages/i));

    // Re-render with non-domestic cup fixture -> no Poisson block
    harness.cleanup();
    harness = createComponentTestHarness();
    const cupPayload = buildDecodedPayload({
      upcomingFixtures: [
        {
          dateIso: '2027-01-20',
          dateDmy: '20/01/2027',
          competitionId: 99,
          competition: 'FA Cup',
          opponent: 'Non-League FC',
          opponentClubUid: 999,
          venue: 'A',
        },
      ],
    });
    const cupHydrated = makeComponentHydratedSave({
      decodedPayload: cupPayload,
    });
    render(
      <MatchPrepCard hydratedFmSave={cupHydrated} players={players} clubName="Albion Rovers" />,
    );
    assert.equal(screen.queryByTestId('poisson-match-odds'), null);
  });

  test('NextMatchBriefingCard renders compact Poisson odds and preserves React.memo', () => {
    assert.equal(
      (NextMatchBriefingCard as unknown as { $$typeof?: symbol }).$$typeof,
      Symbol.for('react.memo'),
    );
    const payload = buildDecodedPayload();
    render(<NextMatchBriefingCard decodedPayload={payload} onAskAnalyst={() => {}} />);

    assert.ok(screen.getByTestId('poisson-match-odds'));
    assert.ok(screen.getByText(/Pre-Match Poisson Odds/i));
    assert.ok(screen.getByText(/xG:/i));
  });

  test('LeagueReportPanel switches between Standings, Projections, and Season Charts with competitionRules', () => {
    const championshipRules: CompetitionRegistrationRules = {
      competitionName: 'Championship',
      maxSquadSize: 25,
      minHomegrownClub: null,
      minHomegrownNation: null,
      maxForeignPlayers: null,
      u21Exempt: true,
      matchdaySubsLimit: 5,
      promotionPlaces: 2,
      playoffPlaces: 4,
      relegationPlaces: 2,
    };
    const payload = buildDecodedPayload(undefined, {
      competitionRules: championshipRules,
    });
    const players = [
      makeComponentPlayer({ id: 'p1', name: 'Marcus Cole', position: 'ST', number: 9 }),
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          leagueStanding={payload.leagueStanding}
          divisionBenchmarks={null}
          upcomingFixtures={payload.upcomingFixtures}
          competitionRules={championshipRules}
          clubUid={payload.clubUid}
          players={players}
          clubName="Albion Rovers"
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    const switcher = screen.getByRole('group', { name: 'Standings table view mode' });
    assert.ok(switcher);
    const projectionsBtn = screen.getByRole('button', { name: 'Projections' });
    const chartsBtn = screen.getByRole('button', { name: 'Season Charts' });

    // Switch to Projections
    fireEvent.click(projectionsBtn);
    assert.equal(projectionsBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByTestId('league-projections-table'));
    assert.ok(screen.getByText(/4,000 Monte Carlo runs/i));
    // Championship rules -> Promo % and PO % headers
    assert.ok(screen.getByText('Promo %'));
    assert.ok(screen.getByText('PO %'));
    assert.ok(screen.getByText('Rel %'));
    assert.ok(screen.getByText('10th–90th'));
    // Toggle sort on 1st %
    fireEvent.click(screen.getByRole('button', { name: /1st %/i }));

    // Switch to Season Charts
    fireEvent.click(chartsBtn);
    assert.equal(chartsBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByTestId('league-trajectory-chart'));
    const pointsBtn = screen.getByRole('button', { name: 'Points Race' });
    const positionBtn = screen.getByRole('button', { name: 'Matchday Position' });
    assert.equal(pointsBtn.getAttribute('aria-pressed'), 'true');

    // Hover a matchday hitbox and verify interactive tooltip updates
    const hitboxes = screen.getAllByTestId(/^trajectory-hit-md-/);
    assert.ok(hitboxes.length > 0, 'expected interactive matchday hitboxes');
    fireEvent.mouseEnter(hitboxes[0]);
    const tooltip = screen.getByTestId('trajectory-tooltip');
    assert.ok(tooltip.textContent?.includes('Matchday 1'));

    // Toggle to Matchday Position mode
    fireEvent.click(positionBtn);
    assert.equal(positionBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(pointsBtn.getAttribute('aria-pressed'), 'false');

    // R648: Live region attributes and sibling ChartPointInspector keyboard stepper
    assert.equal(tooltip.getAttribute('role'), 'status');
    assert.equal(tooltip.getAttribute('aria-live'), 'polite');
    assert.equal(tooltip.getAttribute('aria-atomic'), 'true');

    const chartRoot = screen.getByTestId('league-trajectory-chart');
    const svg = chartRoot.querySelector('svg[role="img"]');
    assert.ok(svg, 'Expected <svg role="img"> in LeagueTrajectoryChart');
    assert.equal(
      svg.querySelectorAll('[tabindex], [role="button"], button').length,
      0,
      'Expected zero focusable descendants inside <svg role="img">',
    );

    const stepperGroup = screen.getByRole('group', {
      name: /Step through .* matchdays/i,
    });
    assert.equal(
      tooltip.contains(stepperGroup),
      false,
      'ChartPointInspector must live outside the trajectory-tooltip live region',
    );
    const prevBtn = screen.getByRole('button', { name: 'Previous matchday' });
    const nextBtn = screen.getByRole('button', { name: 'Next matchday' });

    // Clear hover state by leaving chart surface so activeMd defaults to currentMd
    const chartSurface = svg.parentElement!;
    fireEvent.mouseLeave(chartSurface);
    const totalMds = hitboxes.length;
    assert.ok(totalMds >= 2, 'Expected at least 2 matchdays for stepper testing');
    assert.ok(tooltip.textContent?.includes(`Matchday ${totalMds}`));
    assert.equal(nextBtn.hasAttribute('disabled'), false);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(prevBtn.hasAttribute('disabled'), false);
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'false');

    // Step backward with Previous button, then forward with Next button
    fireEvent.click(prevBtn);
    assert.ok(tooltip.textContent?.includes(`Matchday ${totalMds - 1}`));
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'false');
    fireEvent.click(nextBtn);
    assert.ok(tooltip.textContent?.includes(`Matchday ${totalMds}`));

    // Keyboard Home, ArrowRight, ArrowLeft, End, and Escape
    fireEvent.keyDown(stepperGroup, { key: 'Home' });
    assert.ok(tooltip.textContent?.includes('Matchday 1'));
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'true');
    fireEvent.keyDown(stepperGroup, { key: 'ArrowRight' });
    assert.ok(tooltip.textContent?.includes('Matchday 2'));
    fireEvent.keyDown(stepperGroup, { key: 'ArrowLeft' });
    assert.ok(tooltip.textContent?.includes('Matchday 1'));
    fireEvent.keyDown(stepperGroup, { key: 'End' });
    assert.ok(tooltip.textContent?.includes(`Matchday ${totalMds}`));
    fireEvent.keyDown(stepperGroup, { key: 'Home' });
    assert.ok(tooltip.textContent?.includes('Matchday 1'));
    fireEvent.keyDown(stepperGroup, { key: 'Escape' });
    assert.ok(tooltip.textContent?.includes(`Matchday ${totalMds}`));

    // Clicking a hit column pins that matchday across mouseLeave, clicking again unpins
    fireEvent.click(hitboxes[0]);
    fireEvent.mouseLeave(chartSurface);
    assert.ok(tooltip.textContent?.includes('Matchday 1'));
    fireEvent.click(hitboxes[0]);
    assert.ok(tooltip.textContent?.includes(`Matchday ${totalMds}`));
  });

  test('LeagueReportPanel shows graceful fallback cards when division fixtures are absent (Fast Sync)', () => {
    const payload = buildDecodedPayload(undefined, { includeFixtures: false });
    const players = [
      makeComponentPlayer({ id: 'p1', name: 'Marcus Cole', position: 'ST', number: 9 }),
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          leagueStanding={payload.leagueStanding}
          divisionBenchmarks={null}
          upcomingFixtures={payload.upcomingFixtures}
          competitionRules={null}
          clubUid={payload.clubUid}
          players={players}
          clubName="Albion Rovers"
          isFastSync={true}
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
    assert.ok(screen.getByTestId('league-projections-fallback'));
    assert.ok(screen.getByText(/Full Sync required for Monte Carlo projections/i));

    fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
    assert.ok(screen.getByTestId('league-charts-fallback'));
    assert.ok(screen.getByText(/Full Sync required for season trajectory charts/i));
  });

  test('R950: Season Charts switches cleanly between Points Race, Matchday Position, Elo Power Rating, and lazy Standings Race', async () => {
    const payload = buildDecodedPayload();
    const players = [
      makeComponentPlayer({ id: 'p1', name: 'Marcus Cole', position: 'ST', number: 9 }),
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          leagueStanding={payload.leagueStanding}
          divisionBenchmarks={null}
          upcomingFixtures={payload.upcomingFixtures}
          competitionRules={{
            competitionName: 'EFL Championship',
            maxSquadSize: null,
            minHomegrownClub: null,
            minHomegrownNation: null,
            maxForeignPlayers: null,
            u21Exempt: null,
            matchdaySubsLimit: null,
            promotionPlaces: 2,
            playoffPlaces: 4,
            relegationPlaces: 3,
            fixturesPerClub: 46,
          }}
          clubUid={payload.clubUid}
          players={players}
          clubName="Albion Rovers"
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
    assert.ok(screen.getByRole('button', { name: 'Points Race' }));
    assert.ok(screen.getByRole('button', { name: 'Matchday Position' }));
    const eloBtn = screen.getByRole('button', { name: 'Elo Power Rating' });
    const raceBtn = screen.getByRole('button', { name: 'Standings Race' });

    // Switch to Elo Power Rating (>= 5 matches played in buildDecodedPayload)
    fireEvent.click(eloBtn);
    assert.equal(eloBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByTestId('elo-baseline-1500'));
    const tooltip = screen.getByTestId('trajectory-tooltip');
    assert.match(tooltip.textContent ?? '', /\d{4}\s*\([+-]?\d+\)/);

    // Step matchdays in Elo mode via ChartPointInspector
    const prevBtn = screen.getByRole('button', { name: 'Previous matchday' });
    fireEvent.click(prevBtn);
    assert.match(tooltip.textContent ?? '', /Matchday \d+/);

    // Switch to lazy-loaded Standings Race while retaining keyboard focus on the mode button
    raceBtn.focus();
    assert.equal(harness.document.activeElement, raceBtn);
    fireEvent.click(raceBtn);
    const raceRoot = await screen.findByTestId('standings-race-replay');
    assert.ok(raceRoot);
    assert.ok(screen.getByTestId('standings-race-heading'));
    assert.equal(raceBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(
      harness.document.activeElement,
      raceBtn,
      'Expected focus to stay on Standings Race button after lazy chart mount',
    );
    assert.equal(
      screen.getAllByRole('group', { name: 'Season trajectory chart mode' }).length,
      1,
      'Expected a single lifted Season trajectory chart mode switcher',
    );

    // Switch back to Points Race from Standings Race while retaining focus
    const pointsBtn = screen.getByRole('button', { name: 'Points Race' });
    pointsBtn.focus();
    fireEvent.click(pointsBtn);
    assert.ok(screen.getByTestId('league-trajectory-chart'));
    assert.equal(pointsBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(
      harness.document.activeElement,
      pointsBtn,
      'Expected focus to stay on Points Race button when leaving Standings Race',
    );
  });

  test('R950: Elo Power Rating shows plain-language empty state when fewer than 5 domestic matches are played', () => {
    const payload = buildDecodedPayload();
    const shortFixtures = (payload.leagueStanding?.fixtures ?? [])
      .filter((fx) => fx.played)
      .slice(0, 4);
    const shortStanding = {
      ...payload.leagueStanding!,
      played: 1,
      fixtures: shortFixtures,
    };
    const players = [
      makeComponentPlayer({ id: 'p1', name: 'Marcus Cole', position: 'ST', number: 9 }),
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          leagueStanding={shortStanding}
          divisionBenchmarks={null}
          upcomingFixtures={payload.upcomingFixtures}
          competitionRules={null}
          clubUid={payload.clubUid}
          players={players}
          clubName="Albion Rovers"
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Elo Power Rating' }));
    const notice = screen.getByTestId('elo-insufficient-matches');
    assert.ok(notice.textContent?.includes('At least 5 played domestic league matches'));
  });
});
