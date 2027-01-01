/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Component interaction & accessibility tests for StandingsRaceReplay (R950).
 */

import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { buildStandingsRaceFrames, type StandingsRaceResult } from '../utils/leagueProjections';
import type {
  CompetitionRegistrationRules,
  DivisionFixture,
  LeagueTableRow,
} from '../types/fmSave';
import { StandingsRaceReplay } from './StandingsRaceReplay';

let harness: ComponentTestHarness;

function buildSampleRace(teamCount = 14, managedIndex = 11): StandingsRaceResult {
  const clubNames = Array.from(
    { length: teamCount },
    (_, i) => `Club ${String(i + 1).padStart(2, '0')}`,
  );
  const fixtures: DivisionFixture[] = [];
  const pts = new Array<number>(teamCount).fill(0);
  const gf = new Array<number>(teamCount).fill(0);
  const ga = new Array<number>(teamCount).fill(0);
  const won = new Array<number>(teamCount).fill(0);
  const drawn = new Array<number>(teamCount).fill(0);
  const lost = new Array<number>(teamCount).fill(0);

  // 7 matchdays so 5-round rank deltas exercise both <=5 and >=6 rounds
  const rounds = 7;
  for (let round = 0; round < rounds; round += 1) {
    for (let k = 0; k < teamCount / 2; k += 1) {
      const a = (round + k) % teamCount;
      const b = (teamCount - 1 - k + round) % teamCount;
      if (a === b) continue;
      // Stronger lower-index teams win more often so rankings shift across rounds
      const homeGoals = a < b ? 2 : round >= 4 && a === managedIndex ? 3 : 1;
      const awayGoals = a < b ? 0 : 1;
      const day = String(1 + round * 7).padStart(2, '0');
      fixtures.push({
        homeClubUid: 1000 + a,
        awayClubUid: 1000 + b,
        homeGoals,
        awayGoals,
        dateIso: `2026-09-${day}`,
        played: true,
      });
      gf[a] += homeGoals;
      ga[a] += awayGoals;
      gf[b] += awayGoals;
      ga[b] += homeGoals;
      if (homeGoals > awayGoals) {
        pts[a] += 3;
        won[a] += 1;
        lost[b] += 1;
      } else if (homeGoals < awayGoals) {
        pts[b] += 3;
        won[b] += 1;
        lost[a] += 1;
      } else {
        pts[a] += 1;
        pts[b] += 1;
        drawn[a] += 1;
        drawn[b] += 1;
      }
    }
  }

  const rows: LeagueTableRow[] = clubNames
    .map((clubName, i) => ({
      position: i + 1,
      clubUid: 1000 + i,
      clubName,
      played: rounds,
      won: won[i],
      drawn: drawn[i],
      lost: lost[i],
      goalsFor: gf[i],
      goalsAgainst: ga[i],
      goalDifference: gf[i] - ga[i],
      points: pts[i],
      form: [],
    }))
    .sort((x, y) => y.points - x.points || y.goalDifference - x.goalDifference)
    .map((row, idx) => ({ ...row, position: idx + 1 }));

  const rules: CompetitionRegistrationRules = {
    competitionName: 'Premier Test League',
    maxSquadSize: null,
    minHomegrownClub: null,
    minHomegrownNation: null,
    maxForeignPlayers: null,
    u21Exempt: null,
    matchdaySubsLimit: null,
    promotionPlaces: 2,
    playoffPlaces: 4,
    relegationPlaces: 3,
    fixturesPerClub: 26,
  };

  return buildStandingsRaceFrames({
    leagueStanding: {
      competitionName: 'Premier Test League',
      position: rows.find((r) => r.clubUid === 1000 + managedIndex)?.position ?? 1,
      totalTeams: teamCount,
      points: pts[managedIndex],
      won: won[managedIndex],
      drawn: drawn[managedIndex],
      lost: lost[managedIndex],
      goalsFor: gf[managedIndex],
      goalsAgainst: ga[managedIndex],
      goalDiff: gf[managedIndex] - ga[managedIndex],
      played: rounds,
      nextOpponentStanding: null,
      top5: [],
      rows,
      fixtures,
    },
    competitionRules: rules,
    clubUid: 1000 + managedIndex,
    clubName: clubNames[managedIndex],
    nextOpponentName: clubNames[1],
  });
}

describe('StandingsRaceReplay (R950)', () => {
  beforeEach(() => {
    harness = createComponentTestHarness({ matchMedia: () => false });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('starts paused at latest completed matchday, supports stepping, slider, keyboard, and zero localStorage writes', () => {
    const race = buildSampleRace(14, 11);
    const localStorageBefore = harness.window.localStorage.length;
    const selectedModes: string[] = [];

    render(
      <StandingsRaceReplay
        race={race}
        competitionName="Premier Test League"
        onSelectChartMode={(mode) => selectedModes.push(mode)}
      />,
    );

    const root = screen.getByTestId('standings-race-replay');
    const heading = screen.getByTestId('standings-race-heading');
    assert.ok(
      heading.textContent?.includes(`Matchday ${race.currentMatchday} of ${race.totalMatchdays}`),
    );

    // Paused by default (Play/Pause is an action button without conflicting aria-pressed)
    const playBtn = screen.getByRole('button', { name: 'Play' });
    assert.equal(playBtn.hasAttribute('aria-pressed'), false);

    // Step backward & forward via Prev / Next buttons (aria-disabled instead of native disabled)
    const prevBtn = screen.getByRole('button', { name: 'Previous matchday' });
    const nextBtn = screen.getByRole('button', { name: 'Next matchday' });
    assert.equal(nextBtn.hasAttribute('disabled'), false);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(prevBtn.hasAttribute('disabled'), false);
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'false');

    // Clicking Next at the upper boundary is a no-op
    fireEvent.click(nextBtn);
    assert.ok(heading.textContent?.includes(`Matchday ${race.currentMatchday} of`));

    fireEvent.click(prevBtn);
    assert.ok(heading.textContent?.includes(`Matchday ${race.currentMatchday - 1} of`));
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'false');

    fireEvent.click(nextBtn);
    assert.ok(heading.textContent?.includes(`Matchday ${race.currentMatchday} of`));

    // Keyboard Home, ArrowRight, ArrowLeft, End
    fireEvent.keyDown(root, { key: 'Home' });
    assert.ok(heading.textContent?.includes('Matchday 1 of'));
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    assert.ok(heading.textContent?.includes('Matchday 2 of'));
    fireEvent.keyDown(root, { key: 'ArrowLeft' });
    assert.ok(heading.textContent?.includes('Matchday 1 of'));
    fireEvent.keyDown(root, { key: 'End' });
    assert.ok(heading.textContent?.includes(`Matchday ${race.currentMatchday} of`));

    // Scrubber slider updates matchday immediately
    const slider = screen.getByRole('slider', { name: 'Matchday scrubber' }) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '3' } });
    assert.ok(heading.textContent?.includes('Matchday 3 of'));

    // Mode switch buttons fire callback
    fireEvent.click(screen.getByRole('button', { name: 'Points Race' }));
    fireEvent.click(screen.getByRole('button', { name: 'Matchday Position' }));
    fireEvent.click(screen.getByRole('button', { name: 'Elo Power Rating' }));
    assert.deepEqual(selectedModes, ['points', 'position', 'elo']);

    // Zero new localStorage keys written
    assert.equal(harness.window.localStorage.length, localStorageBefore);
  });

  test('Follow Our Club vs Top 10 pins managed club below a divider when outside top 10 and renders zone cutlines', () => {
    const race = buildSampleRace(14, 13);
    render(<StandingsRaceReplay race={race} competitionName="Premier Test League" />);

    const followBtn = screen.getByRole('button', { name: 'Follow Our Club' });
    const top10Btn = screen.getByRole('button', { name: 'Top 10' });
    assert.equal(followBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(top10Btn.getAttribute('aria-pressed'), 'false');

    // In Follow Our Club mode, managed club is inside the visible slice (not pinned separately)
    assert.equal(screen.queryByTestId('standings-race-pinned-divider'), null);
    assert.ok(screen.getByTestId('standings-race-managed-row'));

    // Switch to Top 10 -> cutlines appear and managed club (ranked > 10) is pinned below divider
    fireEvent.click(top10Btn);
    assert.equal(top10Btn.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByTestId('standings-race-cutline-promotion'));
    assert.ok(screen.getByTestId('standings-race-cutline-playoff'));
    assert.ok(screen.getByTestId('standings-race-pinned-divider'));
    assert.ok(screen.getByTestId('standings-race-pinned-managed-row'));
  });

  test('Play restarts from Matchday 1 when at final round, advances on timer, supports 2x speed, and stops cleanly at final round', () => {
    const race = buildSampleRace(6, 2);
    const intervals: Array<{ cb: () => void; ms: number; cleared: boolean }> = [];
    const origSetInterval = harness.window.setInterval;
    const origClearInterval = harness.window.clearInterval;

    harness.window.setInterval = ((cb: () => void, ms?: number) => {
      const entry = { cb, ms: ms ?? 0, cleared: false };
      intervals.push(entry);
      return intervals.length as unknown as ReturnType<typeof setInterval>;
    }) as unknown as typeof window.setInterval;
    harness.window.clearInterval = ((id: unknown) => {
      const idx = Number(id) - 1;
      if (intervals[idx]) intervals[idx].cleared = true;
    }) as unknown as typeof window.clearInterval;

    try {
      render(<StandingsRaceReplay race={race} competitionName="Premier Test League" />);

      const heading = screen.getByTestId('standings-race-heading');
      // Currently at final matchday -> clicking Play restarts at Matchday 1
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
      assert.ok(screen.getByRole('button', { name: 'Pause' }));
      assert.ok(heading.textContent?.includes('Matchday 1 of'));
      assert.equal(intervals.length, 1);
      assert.equal(intervals[0].ms, 700);

      // Switch to 2x speed -> recreates interval at 350ms
      fireEvent.click(screen.getByRole('button', { name: '2x' }));
      assert.equal(intervals[0].cleared, true);
      assert.equal(intervals.length, 2);
      assert.equal(intervals[1].ms, 350);

      // Tick through all remaining frames until final matchday
      for (let i = 1; i < race.currentMatchday; i += 1) {
        act(() => {
          intervals[1].cb();
        });
      }

      assert.ok(heading.textContent?.includes(`Matchday ${race.currentMatchday} of`));
      // Playback stops cleanly at the final completed matchday
      assert.ok(screen.getByRole('button', { name: 'Play' }));
    } finally {
      harness.window.setInterval = origSetInterval;
      harness.window.clearInterval = origClearInterval;
    }
  });

  test('respects prefers-reduced-motion: reduce by disabling bar transition classes', () => {
    harness.matchMedia.setMatches((q) => q === '(prefers-reduced-motion: reduce)');
    const race = buildSampleRace(6, 1);

    render(<StandingsRaceReplay race={race} competitionName="Premier Test League" />);

    const bar = screen.getByTestId(`standings-race-bar-${race.managedClubUid}`);
    assert.ok(
      bar.className.includes('transition-none'),
      `Expected transition-none under reduced motion, got: ${bar.className}`,
    );
    assert.equal(bar.className.includes('duration-300'), false);
  });

  test('R974: gates live region during playback, announces discrete status transitions, exposes rank delta sr-only text, and applies dark-mode slider track class', () => {
    const race = buildSampleRace(6, 2);
    const intervals: Array<{ cb: () => void; ms: number; cleared: boolean }> = [];
    const origSetInterval = harness.window.setInterval;
    const origClearInterval = harness.window.clearInterval;

    harness.window.setInterval = ((cb: () => void, ms?: number) => {
      const entry = { cb, ms: ms ?? 0, cleared: false };
      intervals.push(entry);
      return intervals.length as unknown as ReturnType<typeof setInterval>;
    }) as unknown as typeof window.setInterval;
    harness.window.clearInterval = ((id: unknown) => {
      const idx = Number(id) - 1;
      if (intervals[idx]) intervals[idx].cleared = true;
    }) as unknown as typeof window.clearInterval;

    try {
      render(<StandingsRaceReplay race={race} competitionName="Premier Test League" />);

      const heading = screen.getByTestId('standings-race-heading');
      const playbackStatus = screen.getByTestId('standings-race-playback-status');
      const slider = screen.getByRole('slider', { name: 'Matchday scrubber' });
      const prevBtn = screen.getByRole('button', { name: 'Previous matchday' });

      // Heading starts polite + atomic; slider applies shared dark-mode/forced-colors class
      assert.equal(heading.getAttribute('aria-live'), 'polite');
      assert.equal(heading.getAttribute('aria-atomic'), 'true');
      assert.equal(playbackStatus.getAttribute('role'), 'status');
      assert.equal(playbackStatus.getAttribute('aria-live'), 'polite');
      assert.equal(playbackStatus.getAttribute('aria-atomic'), 'true');
      assert.ok(
        slider.className.includes('role-weight-slider') ||
          slider.className.includes('fm-range-slider'),
        `Expected shared slider track class, got: ${slider.className}`,
      );

      // Rank delta StatusBadges expose descriptive sr-only text
      const srOnlyLabels = Array.from<Element>(
        screen.getByTestId('standings-race-replay').querySelectorAll('.sr-only'),
      )
        .map((el) => el.textContent ?? '')
        .filter((text) => text.startsWith('5-round rank change:'));
      assert.ok(srOnlyLabels.length > 0, 'Expected sr-only 5-round rank change descriptions');

      // Start playback -> heading mutes to aria-live="off", Play/Pause omits aria-pressed, status announces start
      const playBtn = screen.getByRole('button', { name: 'Play' });
      assert.equal(playBtn.hasAttribute('aria-pressed'), false);
      fireEvent.click(playBtn);
      const pauseBtn = screen.getByRole('button', { name: 'Pause' });
      assert.equal(pauseBtn.hasAttribute('aria-pressed'), false);
      assert.equal(heading.getAttribute('aria-live'), 'off');
      assert.match(playbackStatus.textContent ?? '', /Playback started at Matchday 1/);

      // Pause manually -> heading returns to polite, status announces pause
      fireEvent.click(pauseBtn);
      assert.equal(heading.getAttribute('aria-live'), 'polite');
      assert.match(playbackStatus.textContent ?? '', /Playback paused at Matchday 1/);

      // Previous at Matchday 1 stays focusable via aria-disabled="true" and is a no-op
      assert.equal(prevBtn.hasAttribute('disabled'), false);
      assert.equal(prevBtn.getAttribute('aria-disabled'), 'true');
      fireEvent.click(prevBtn);
      assert.ok(heading.textContent?.includes('Matchday 1 of'));

      // Resume and advance to completion -> status announces completion
      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
      const latestInterval = intervals[intervals.length - 1];
      for (let i = 1; i < race.currentMatchday; i += 1) {
        act(() => {
          latestInterval.cb();
        });
      }
      assert.equal(heading.getAttribute('aria-live'), 'polite');
      assert.match(
        playbackStatus.textContent ?? '',
        new RegExp(`Playback completed at Matchday ${race.currentMatchday}`),
      );
    } finally {
      harness.window.setInterval = origSetInterval;
      harness.window.clearInterval = origClearInterval;
    }
  });
});
