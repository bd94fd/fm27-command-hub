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
import {
  makeComponentHydratedSave,
  makeComponentMatch,
  makeComponentPlayer,
} from '../test/componentFixtures';
import { MatchPrepCard } from './MatchPrepCard';
import { FixtureRunInStrip } from './FixtureRunInStrip';
import { buildFixtureRunInSummary } from '../utils/fixtureRunIn';
import type {
  ActiveSuspensionRecord,
  NextOpponentScout,
  UpcomingFixtureRecord,
} from '../types/fmSave';
import type { SolvedSlot } from '../utils/bestXiSolver';
import { EMPTY_STATES, PARTIAL_IMPORT_EMPTY_STATES } from '../utils/emptyStateCopy';
import { MISSING_VALUE } from '../utils/formatting';

const EIGHT_FIXTURES: UpcomingFixtureRecord[] = [
  {
    dateIso: '2027-03-14',
    dateDmy: '14/03/2027',
    competitionId: 11,
    competition: 'Premier League',
    opponent: 'Arsenal',
    opponentClubUid: 102,
    venue: 'A',
  },
  {
    dateIso: '2027-03-21',
    dateDmy: '21/03/2027',
    competitionId: 11,
    competition: 'Premier League',
    opponent: 'West Ham',
    opponentClubUid: 113,
    venue: 'H',
  },
  {
    dateIso: '2027-03-24',
    dateDmy: '24/03/2027',
    competitionId: 99,
    competition: 'FA Cup',
    opponent: 'Newcastle',
    opponentClubUid: 105,
    venue: 'A',
  },
  {
    dateIso: '2027-04-04',
    dateDmy: '04/04/2027',
    competitionId: 11,
    competition: 'Premier League',
    opponent: 'Fulham',
    opponentClubUid: 111,
    venue: 'H',
  },
  {
    dateIso: '2027-04-11',
    dateDmy: '11/04/2027',
    competitionId: 11,
    competition: 'Premier League',
    opponent: 'Brentford',
    opponentClubUid: 110,
    venue: 'A',
  },
  {
    dateIso: '2027-04-14',
    dateDmy: '14/04/2027',
    competitionId: 11,
    competition: 'Premier League',
    opponent: 'Liverpool',
    opponentClubUid: 101,
    venue: 'H',
  },
  {
    dateIso: '2027-04-19',
    dateDmy: '19/04/2027',
    competitionId: 11,
    competition: 'Premier League',
    opponent: 'Aston Villa',
    opponentClubUid: 104,
    venue: 'A',
  },
  {
    dateIso: '2027-04-25',
    dateDmy: '25/04/2027',
    competitionId: 11,
    competition: 'Premier League',
    opponent: 'Nottm Forest',
    opponentClubUid: 115,
    venue: 'H',
  },
];

const FULL_OPPONENT_SCOUT: NextOpponentScout = {
  clubUid: 102,
  clubName: 'Arsenal',
  source: 'full_sync',
  last5Results: [
    {
      dateIso: '2027-03-10',
      dateDmy: '10/03/2027',
      competition: 'Premier League',
      opponent: 'Chelsea',
      venue: 'H',
      result: 'W',
      score: '2-0',
    },
    {
      dateIso: '2027-03-06',
      dateDmy: '06/03/2027',
      competition: 'Premier League',
      opponent: 'Everton',
      venue: 'A',
      result: 'W',
      score: '3-1',
    },
    {
      dateIso: '2027-03-01',
      dateDmy: '01/03/2027',
      competition: 'Premier League',
      opponent: 'Tottenham',
      venue: 'A',
      result: 'D',
      score: '1-1',
    },
    {
      dateIso: '2027-02-24',
      dateDmy: '24/02/2027',
      competition: 'Premier League',
      opponent: 'Wolves',
      venue: 'H',
      result: 'W',
      score: '4-0',
    },
    {
      dateIso: '2027-02-18',
      dateDmy: '18/02/2027',
      competition: 'Premier League',
      opponent: 'Liverpool',
      venue: 'A',
      result: 'L',
      score: '0-1',
    },
  ],
  absences: [
    {
      playerUid: 9001,
      playerName: 'Bukayo Saka',
      position: 'AMR',
      kind: 'injured',
      detail: 'Hamstring strain',
      expectedReturn: '29/03/2027',
    },
    {
      playerUid: 9002,
      playerName: 'Declan Rice',
      position: 'DM',
      kind: 'suspended',
      detail: '1-match ban (10 YC)',
      expectedReturn: null,
    },
  ],
  outfieldAttributes: {
    pace: 14.1,
    passing: 15.4,
    defending: 14.8,
    aerial: 13.8,
    physical: 14.0,
    mental: 15.1,
    sampleSize: 10,
  },
};

describe('R448 MatchPrepCard fixture run-in & opponent scouting', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders 8-match run-in strip, congestion summary, last 5 form pills, absences, and visible attribute comparison in Full Sync', () => {
    const base = makeComponentHydratedSave();
    const hydrated = {
      ...base,
      fastSync: false,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        upcomingFixtures: EIGHT_FIXTURES,
        nextOpponentScout: FULL_OPPONENT_SCOUT,
      },
    };

    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );

    // 8-match run-in strip + 2 congested turnarounds
    assert.ok(screen.getByTestId('match-prep-fixture-run-in'));
    for (let i = 0; i < 8; i += 1) {
      assert.ok(screen.getByTestId(`fixture-run-in-card-${i}`));
    }
    const congestionBadge = screen.getByTestId('fixture-congestion-summary');
    assert.match(congestionBadge.textContent ?? '', /2 Congested Turnarounds/);

    // Last 5 form pills
    const formGrid = screen.getByTestId('opponent-last5-form');
    assert.match(formGrid.textContent ?? '', /W 2-0/);
    assert.match(formGrid.textContent ?? '', /D 1-1/);
    assert.match(formGrid.textContent ?? '', /L 0-1/);
    assert.ok(screen.getByText('10 pts / 15'));

    // Unavailable players
    const absencesList = screen.getByTestId('opponent-absences-list');
    assert.match(absencesList.textContent ?? '', /Bukayo Saka/);
    assert.match(absencesList.textContent ?? '', /INJURED/);
    assert.match(absencesList.textContent ?? '', /Declan Rice/);
    assert.match(absencesList.textContent ?? '', /SUSPENDED/);

    // Visible 1-20 outfield attribute comparison
    const attrComp = screen.getByTestId('opponent-attribute-comparison');
    for (const label of ['Pace', 'Passing', 'Defending', 'Aerial', 'Physical', 'Mental']) {
      assert.match(attrComp.textContent ?? '', new RegExp(label));
    }
    assert.match(attrComp.textContent ?? '', /15\.4/);
  });

  test('renders 8-match run-in strip and clear Full Sync prompt when Fast Sync omits nextOpponentScout', () => {
    const base = makeComponentHydratedSave();
    const hydrated = {
      ...base,
      fastSync: true,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: true,
        upcomingFixtures: EIGHT_FIXTURES,
        nextOpponentScout: null,
      },
    };

    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );

    assert.ok(screen.getByTestId('match-prep-fixture-run-in'));
    const fallback = screen.getByTestId('opponent-scout-fallback');
    assert.match(fallback.textContent ?? '', /Full Sync required for detailed opponent scouting/i);
    assert.match(fallback.textContent ?? '', /Fast Sync skips opponent squad/i);
  });

  test('R482: renders MISSING_VALUE and zero-width muted bar when managed XI attribute groups are null', () => {
    const base = makeComponentHydratedSave();
    const sparseSquad = base.updatedSquad.map((player) => ({
      ...player,
      attributes: player.position.toUpperCase().includes('GK')
        ? player.attributes
        : {
            pace: 14,
            acceleration: 14,
          },
    }));
    const hydrated = {
      ...base,
      fastSync: false,
      updatedSquad: sparseSquad,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        upcomingFixtures: EIGHT_FIXTURES,
        nextOpponentScout: FULL_OPPONENT_SCOUT,
      },
    };

    render(<MatchPrepCard players={sparseSquad} hydratedFmSave={hydrated} clubName="Brighton" />);

    const attrComp = screen.getByTestId('opponent-attribute-comparison');
    assert.match(attrComp.textContent ?? '', /14\.0/);
    assert.ok((attrComp.textContent ?? '').includes(MISSING_VALUE));
    assert.doesNotMatch(attrComp.textContent ?? '', /\b0\.0\b/);

    const mutedZeroBars = attrComp.querySelectorAll('div[style*="width: 0%"]');
    assert.equal(mutedZeroBars.length, 5);
    for (const bar of mutedZeroBars) {
      assert.match(bar.className, /bg-slate-700/);
    }
  });

  test('R501: non-compact unranked and cup cards show neutral rank placeholder without duplicating tier label', () => {
    const base = makeComponentHydratedSave();
    const unrankedFixtures: UpcomingFixtureRecord[] = [
      {
        dateIso: '2026-08-15',
        dateDmy: '15/08/2026',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Newly Promoted FC',
        opponentClubUid: 501,
        venue: 'H',
      },
      {
        dateIso: '2026-08-22',
        dateDmy: '22/08/2026',
        competitionId: 99,
        competition: 'FA Cup',
        opponent: 'Non-League Town',
        opponentClubUid: 999,
        venue: 'A',
      },
    ];
    const hydrated = {
      ...base,
      fastSync: false,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        upcomingFixtures: unrankedFixtures,
        leagueStanding: {
          ...base.decodedPayload!.leagueStanding!,
          competitionId: 11,
          competitionName: 'Premier League',
          nextOpponentStanding: null,
          rows: [],
        },
        nextOpponentScout: null,
      },
    };

    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );

    const card0 = screen.getByTestId('fixture-run-in-card-0');
    const card0Text = card0.textContent ?? '';
    assert.match(card0Text, /No table rank/);
    assert.equal((card0Text.match(/Unranked/g) ?? []).length, 1);

    const card1 = screen.getByTestId('fixture-run-in-card-1');
    const card1Text = card1.textContent ?? '';
    assert.match(card1Text, /No table rank/);
    assert.equal((card1Text.match(/Cup\/Non-League/g) ?? []).length, 1);

    // Compact mode hides StatusBadge and keeps the tier label in the rank line
    const compactSummary = buildFixtureRunInSummary(unrankedFixtures, {
      competitionId: 11,
      competitionName: 'Premier League',
      totalTeams: 20,
      rows: [],
    });
    harness.cleanup();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    render(<FixtureRunInStrip summary={compactSummary} compact />);
    const compactCard0 = screen.getByTestId('fixture-run-in-card-0');
    assert.match(compactCard0.textContent ?? '', /Unranked/);
    assert.doesNotMatch(compactCard0.textContent ?? '', /No table rank/);
  });

  test('R501: truncated opponent scouting shows partial-scan warning and never claims 0 Out', () => {
    const base = makeComponentHydratedSave();
    const hydrated = {
      ...base,
      fastSync: false,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        upcomingFixtures: EIGHT_FIXTURES,
        nextOpponentScout: {
          ...FULL_OPPONENT_SCOUT,
          absences: [],
          truncated: true,
        },
      },
    };

    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );

    const report = screen.getByTestId('opponent-scouting-report');
    const reportText = report.textContent ?? '';
    assert.ok(screen.getByTestId('opponent-scout-truncated-badge'));
    assert.ok(screen.getByTestId('opponent-scout-truncated-caveat'));
    assert.match(reportText, /Partial Scan/);
    assert.match(reportText, /Scan Incomplete/);
    assert.doesNotMatch(reportText, /\b0 Out\b/);
    assert.doesNotMatch(reportText, /No active injuries or suspensions recorded/i);
  });

  test('R501: hides 0.00 PPG at matchweek 0 when opponentStanding.played is 0', () => {
    const base = makeComponentHydratedSave();
    const hydrated = {
      ...base,
      fastSync: false,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        upcomingFixtures: EIGHT_FIXTURES,
        leagueStanding: {
          ...base.decodedPayload!.leagueStanding!,
          nextOpponentStanding: {
            clubName: 'Arsenal',
            position: 1,
            played: 0,
            points: 0,
            goalDiff: 0,
          },
          rows: [
            {
              position: 1,
              clubUid: 102,
              clubName: 'Arsenal',
              played: 0,
              won: 0,
              drawn: 0,
              lost: 0,
              goalsFor: 0,
              goalsAgainst: 0,
              goalDifference: 0,
              points: 0,
              form: [],
            },
          ],
        },
        nextOpponentScout: FULL_OPPONENT_SCOUT,
      },
    };

    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );

    const report = screen.getByTestId('opponent-scouting-report');
    assert.doesNotMatch(report.textContent ?? '', /0\.00 PPG/);
  });

  test('R501: renders MISSING_VALUE and muted zero-width bars for null and legacy 0.0 opponent attribute groups', () => {
    const base = makeComponentHydratedSave();
    const hydrated = {
      ...base,
      fastSync: false,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        upcomingFixtures: EIGHT_FIXTURES,
        nextOpponentScout: {
          ...FULL_OPPONENT_SCOUT,
          outfieldAttributes: {
            pace: 14.5,
            passing: null,
            defending: 0,
            aerial: null,
            physical: 0.0,
            mental: 15.2,
            sampleSize: 10,
          },
        },
      },
    };

    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );

    const attrComp = screen.getByTestId('opponent-attribute-comparison');
    const text = attrComp.textContent ?? '';
    assert.match(text, /14\.5/);
    assert.match(text, /15\.2/);
    assert.ok(text.includes(MISSING_VALUE));
    assert.doesNotMatch(text, /\b0\.0\b/);

    const mutedZeroBars = attrComp.querySelectorAll('div[style*="width: 0%"]');
    assert.equal(mutedZeroBars.length, 4);
    for (const bar of mutedZeroBars) {
      assert.match(bar.className, /bg-slate-700/);
    }
  });

  test('R501: Run Full Sync button in opponent-scout-fallback invokes onRequestImport and hides when prop is omitted', () => {
    const base = makeComponentHydratedSave();
    const hydrated = {
      ...base,
      fastSync: true,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: true,
        upcomingFixtures: EIGHT_FIXTURES,
        nextOpponentScout: null,
      },
    };

    // Omitted when onRequestImport is undefined
    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );
    const fallbackNoAction = screen.getByTestId('opponent-scout-fallback');
    assert.equal(fallbackNoAction.querySelector('button') === null, true);

    // Rendered and wired when onRequestImport is provided
    harness.cleanup();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    let importCalls = 0;
    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
        onRequestImport={() => {
          importCalls += 1;
        }}
      />,
    );
    const fallbackWithAction = screen.getByTestId('opponent-scout-fallback');
    const fullSyncBtn = fallbackWithAction.querySelector('button');
    assert.equal(fullSyncBtn !== null, true);
    assert.match(fullSyncBtn!.textContent ?? '', /Run Full Sync/);
    fireEvent.click(fullSyncBtn!);
    assert.equal(importCalls, 1);
  });

  test('R511: renders empty save state for none and inline PartialSaveNotice for realistic squad_view with players', () => {
    let importCalls = 0;
    const { rerender } = render(
      <MatchPrepCard
        players={[]}
        hydratedFmSave={null}
        clubName="--"
        onRequestImport={() => {
          importCalls += 1;
        }}
      />,
    );
    assert.ok(screen.getByText(EMPTY_STATES.matchPrep.title));

    const squadViewPlayers = makeComponentHydratedSave().updatedSquad;
    rerender(
      <MatchPrepCard
        players={squadViewPlayers}
        hydratedFmSave={null}
        importCoverage="squad_view"
        clubName="Brighton"
        onRequestImport={() => {
          importCalls += 1;
        }}
      />,
    );

    const notice = screen.getByTestId('match-prep-partial-save-notice');
    assert.ok(notice.textContent?.includes(PARTIAL_IMPORT_EMPTY_STATES.matchPrep.title));
    assert.ok(notice.textContent?.includes(PARTIAL_IMPORT_EMPTY_STATES.matchPrep.detail));
    assert.equal(screen.queryByText('Next Fixture: -- (No upcoming fixture in save)'), null);
    assert.ok(screen.getByText('Squad View Matchday Prep'));

    // Emerald all-11-starters clearance must never render on Squad View
    assert.equal(
      screen.queryByText(/All 11 starters are uninjured, eligible for this match/i),
      null,
    );
    const xiSquadView = screen.getByTestId('xi-readiness-squad-view');
    assert.ok(xiSquadView.textContent?.includes('unavailable in Squad View'));

    // Squad-derived cards stay visible
    assert.ok(screen.getByText(/62' & 75' Stamina Sub Script/));
    assert.ok(screen.getByText(/Set-Piece Takers \(Active XI\)/));
    assert.ok(screen.getByText(/Match Cues/));

    const noticeBtn = notice.querySelector('button');
    assert.ok(noticeBtn !== null);
    assert.match(noticeBtn.textContent ?? '', /Import Full Save/);
    fireEvent.click(noticeBtn);
    assert.equal(importCalls, 1);

    const xiImportBtn = xiSquadView.querySelector('button');
    assert.ok(xiImportBtn !== null);
    fireEvent.click(xiImportBtn);
    assert.equal(importCalls, 2);
  });

  test('renders coverage-aware and starter-count-aware Active XI readiness states across Fast Sync, incomplete lineup, and full 11-starter saves', () => {
    const base = makeComponentHydratedSave();
    const elevenCleanStarters = Array.from({ length: 11 }, (_, idx) =>
      makeComponentPlayer({
        id: `clean-${idx + 1}`,
        uid: 8000 + idx,
        name: `Starter ${idx + 1}`,
        position: idx === 0 ? 'GK' : idx <= 4 ? 'DC' : idx <= 8 ? 'MC' : 'ST',
        status: 'Starter',
        sharpness: 88,
        scoutBadges: [],
      }),
    );

    // 1. Fast Sync with 0 xiWarnings -> amber partial-check notice with Run Full Sync, never emerald clearance
    let fullSyncCalls = 0;
    const fastSyncSave = {
      ...base,
      fastSync: true,
      updatedSquad: elevenCleanStarters,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: true,
        upcomingFixtures: [EIGHT_FIXTURES[0]],
      },
    };
    const { rerender } = render(
      <MatchPrepCard
        players={elevenCleanStarters}
        hydratedFmSave={fastSyncSave}
        clubName="Brighton"
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    assert.equal(
      screen.queryByText(/All 11 starters are uninjured, eligible for this match/i),
      null,
    );
    const fastSyncXi = screen.getByTestId('xi-readiness-fast-sync');
    assert.ok(fastSyncXi.textContent?.includes('Fast Sync skips global injuries'));
    const runFullSyncBtn = fastSyncXi.querySelector('button');
    assert.ok(runFullSyncBtn !== null);
    assert.match(runFullSyncBtn.textContent ?? '', /Run Full Sync/);
    fireEvent.click(runFullSyncBtn);
    assert.equal(fullSyncCalls, 1);

    // 2. Fast Sync with > 0 xiWarnings -> warning list + short Fast Sync caveat
    const fastSyncWithWarning = elevenCleanStarters.map((p, idx) =>
      idx === 1 ? { ...p, sharpness: 50 } : p,
    );
    rerender(
      <MatchPrepCard
        players={fastSyncWithWarning}
        hydratedFmSave={{ ...fastSyncSave, updatedSquad: fastSyncWithWarning }}
        clubName="Brighton"
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    assert.ok(screen.getByTestId('xi-warnings-fast-sync-caveat'));
    assert.ok(screen.getByText(/SHARP 50%/));

    // 3. Full non-Fast-Sync save with fewer than 11 starters -> neutral incomplete count
    const nineStarters = elevenCleanStarters.slice(0, 9);
    const fullSaveBase = {
      ...base,
      fastSync: false,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        meta: { ...base.decodedPayload!.meta, fastSync: false },
        upcomingFixtures: [EIGHT_FIXTURES[0]],
      },
    };
    rerender(
      <MatchPrepCard
        players={nineStarters}
        hydratedFmSave={{ ...fullSaveBase, updatedSquad: nineStarters }}
        clubName="Brighton"
      />,
    );
    assert.equal(
      screen.queryByText(/All 11 starters are uninjured, eligible for this match/i),
      null,
    );
    const incompleteNotice = screen.getByTestId('xi-readiness-incomplete');
    assert.ok(incompleteNotice.textContent?.includes('9 of 11 starters checked'));

    // 4. Full non-Fast-Sync save with 11 starters and 0 xiWarnings -> emerald all-11-starters clearance
    rerender(
      <MatchPrepCard
        players={elevenCleanStarters}
        hydratedFmSave={{ ...fullSaveBase, updatedSquad: elevenCleanStarters }}
        clubName="Brighton"
      />,
    );
    assert.ok(
      screen.getByText(
        /All 11 starters are uninjured, eligible for this match, and carry no durability or sharpness warnings\./,
      ),
    );
  });

  test('R511: renders missing fixtures fallback, baseline tactical cue, and GK-only set-piece fallback', () => {
    const gkOnly = [
      makeComponentPlayer({
        id: 'gk-only',
        uid: 9101,
        name: 'Lukas Keeper',
        position: 'GK',
      }),
    ];
    const base = makeComponentHydratedSave({ updatedSquad: gkOnly });
    const hydrated = {
      ...base,
      decodedPayload: {
        ...base.decodedPayload!,
        upcomingFixtures: [],
        leagueStanding: null,
        nextOpponentScout: null,
      },
    };

    render(<MatchPrepCard players={gkOnly} hydratedFmSave={hydrated} clubName="--" />);

    assert.ok(screen.getByText('Next Fixture: -- (No upcoming fixture in save)'));
    assert.ok(screen.getByText(/Tactical Baseline: Balanced Ground Build-Up/));
    assert.ok(screen.getByText(/No bench replacements available/));
    assert.ok(screen.getByText(/Reserve for tactical closer/));
    assert.equal(screen.queryByTestId('opponent-scouting-report') === null, true);
  });

  test('R511: renders non-Fast-Sync scouting fallback, rows-based opponent standing, and empty scout sub-panels', () => {
    const base = makeComponentHydratedSave();
    const hydratedNoScout = {
      ...base,
      fastSync: false,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        upcomingFixtures: [EIGHT_FIXTURES[0]],
        leagueStanding: {
          competitionId: 11,
          competitionName: 'Premier League',
          position: 6,
          totalTeams: 20,
          played: 25,
          won: 12,
          drawn: 6,
          lost: 7,
          goalsFor: 40,
          goalsAgainst: 30,
          goalDiff: 10,
          points: 42,
          top5: [],
          nextOpponentStanding: null,
          rows: [
            {
              position: 2,
              clubUid: 102,
              clubName: 'Arsenal',
              played: 25,
              won: 18,
              drawn: 4,
              lost: 3,
              goalsFor: 55,
              goalsAgainst: 20,
              goalDifference: 35,
              points: 58,
              form: ['W', 'W', 'D', 'W', 'L'],
            },
          ],
        },
        nextOpponentScout: null,
      },
    };

    const { rerender } = render(
      <MatchPrepCard
        players={hydratedNoScout.updatedSquad}
        hydratedFmSave={hydratedNoScout}
        clubName="Brighton"
      />,
    );

    const fallback = screen.getByTestId('opponent-scout-fallback');
    assert.match(
      fallback.textContent ?? '',
      /Detailed opponent scouting not present in this save/i,
    );
    const reportText = screen.getByTestId('opponent-scouting-report').textContent ?? '';
    assert.match(reportText, /2\.32 PPG/);
    assert.match(reportText, /2\.20 GF\/g/);
    assert.match(reportText, /0\.80 GA\/g/);
    // Away vs Top-4 cue (#2 Arsenal)
    assert.ok(screen.getByText(/Away at Top-4 Opponent:/));

    // Full scout with empty form, empty absences (non-truncated), and null outfieldAttributes
    const hydratedEmptyScout = {
      ...hydratedNoScout,
      decodedPayload: {
        ...hydratedNoScout.decodedPayload!,
        nextOpponentScout: {
          clubUid: 102,
          clubName: 'Arsenal',
          source: 'full_sync' as const,
          last5Results: [],
          absences: [],
          outfieldAttributes: null,
          truncated: false,
        },
      },
    };
    rerender(
      <MatchPrepCard
        players={hydratedEmptyScout.updatedSquad}
        hydratedFmSave={hydratedEmptyScout}
        clubName="Brighton"
      />,
    );

    assert.ok(screen.getByText(/No recent played results found for Arsenal in this save/));
    assert.ok(screen.getByText(/No active injuries or suspensions recorded for Arsenal/));
    assert.ok(
      screen.getByText(/Visible outfield attribute averages are unavailable for this matchup/),
    );
  });

  test('R511: renders injury, suspension, sharpness, and load-risk Active XI warnings', () => {
    const injuredPlayer = makeComponentPlayer({
      id: 'w-inj',
      uid: 6001,
      name: 'Injured Ian',
      position: 'M (C)',
      status: 'Injured',
    });
    const bannedPlayer = makeComponentPlayer({
      id: 'w-ban',
      uid: 6002,
      name: 'Banned Bram',
      position: 'D (C)',
      status: 'Starter',
    });
    const unsharpPlayer = makeComponentPlayer({
      id: 'w-sharp',
      uid: 6003,
      name: 'Rusty Rob',
      position: 'ST (C)',
      sharpness: 52,
    });
    const loadRiskPlayer = makeComponentPlayer({
      id: 'w-load',
      uid: 6004,
      name: 'Fragile Finn',
      position: 'AM (R)',
      scoutBadges: ['Injury-Prone'],
      attributes: {
        ...makeComponentPlayer().attributes,
        stamina: 10,
      },
    });
    const squad = [injuredPlayer, bannedPlayer, unsharpPlayer, loadRiskPlayer];
    const suspensions: ActiveSuspensionRecord[] = [
      {
        playerUid: 6002,
        playerName: 'Banned Bram',
        matchesRemaining: 2,
        competitionName: 'Premier League',
        scope: 'league',
        reason: 'Red card',
      },
    ];
    const base = makeComponentHydratedSave({ updatedSquad: squad });
    const hydrated = {
      ...base,
      decodedPayload: {
        ...base.decodedPayload!,
        upcomingFixtures: [EIGHT_FIXTURES[0]],
      },
    };

    render(
      <MatchPrepCard
        players={squad}
        hydratedFmSave={hydrated}
        activeSuspensions={suspensions}
        clubName="Brighton"
      />,
    );

    assert.ok(screen.getByText('Active XI Warnings (4)'));
    assert.ok(screen.getByText('[INJURED]'));
    assert.ok(screen.getByText('[BANNED (2m)]'));
    assert.ok(screen.getByText('[SHARP 52%]'));
    assert.ok(screen.getByText('[LOAD RISK]'));
  });

  test('R968: renders clean [BANNED] badge without undefinedm when matchesRemaining is omitted', () => {
    const bannedPlayer = makeComponentPlayer({
      id: 'w-ban-undef',
      uid: 6099,
      name: 'Indefinite Ban',
      position: 'M (C)',
    });
    const squad = [bannedPlayer];
    const suspensions: ActiveSuspensionRecord[] = [
      {
        playerUid: 6099,
        playerName: 'Indefinite Ban',
        matchesRemaining: undefined as unknown as number,
        competitionName: 'Premier League',
        scope: 'league',
        reason: 'Disciplinary suspension',
      },
    ];
    const base = makeComponentHydratedSave({ updatedSquad: squad });
    const hydrated = {
      ...base,
      decodedPayload: {
        ...base.decodedPayload!,
        upcomingFixtures: [EIGHT_FIXTURES[0]],
      },
    };

    const { container } = render(
      <MatchPrepCard
        players={squad}
        hydratedFmSave={hydrated}
        activeSuspensions={suspensions}
        clubName="Brighton"
      />,
    );

    assert.ok(screen.getByText('[BANNED]'));
    assert.equal(container.textContent?.includes('undefinedm'), false);
  });

  test('R511: builds 62m and 75m sub scripts, enforces dual-CB continuity lock, and picks set-piece takers', () => {
    const gkStarter = makeComponentPlayer({
      id: 's-gk',
      uid: 7101,
      name: 'Keeper Starter',
      position: 'GK',
    });
    const cb1 = makeComponentPlayer({
      id: 's-cb1',
      uid: 7102,
      name: 'CB Alpha',
      position: 'D (C)',
      sharpness: 68,
      attributes: { ...makeComponentPlayer().attributes, stamina: 7, naturalFitness: 8 },
    });
    const cb2 = makeComponentPlayer({
      id: 's-cb2',
      uid: 7103,
      name: 'CB Beta',
      position: 'D (C)',
      sharpness: 70,
      attributes: { ...makeComponentPlayer().attributes, stamina: 8, naturalFitness: 8 },
    });
    const cmStarter = makeComponentPlayer({
      id: 's-cm',
      uid: 7104,
      name: 'Mid Starter',
      position: 'M (C)',
      sharpness: 72,
      attributes: {
        ...makeComponentPlayer().attributes,
        stamina: 9,
        naturalFitness: 9,
        corners: 17,
        freeKicks: 16,
      },
    });
    const stStarter = makeComponentPlayer({
      id: 's-st',
      uid: 7105,
      name: 'Striker Starter',
      position: 'ST (C)',
      sharpness: 74,
      attributes: {
        ...makeComponentPlayer().attributes,
        stamina: 9,
        naturalFitness: 10,
        penalties: 18,
      },
    });
    const amlStarter = makeComponentPlayer({
      id: 's-aml',
      uid: 7106,
      name: 'Winger Starter',
      position: 'AM (L)',
      sharpness: 75,
      attributes: { ...makeComponentPlayer().attributes, stamina: 10, naturalFitness: 10 },
    });

    const benchCb1 = makeComponentPlayer({
      id: 'b-cb1',
      uid: 7201,
      name: 'Bench CB One',
      position: 'D (C)',
      sharpness: 92,
    });
    const benchCb2 = makeComponentPlayer({
      id: 'b-cb2',
      uid: 7202,
      name: 'Bench CB Two',
      position: 'D (C)',
      sharpness: 90,
    });
    const benchCm = makeComponentPlayer({
      id: 'b-cm',
      uid: 7203,
      name: 'Bench Mid',
      position: 'M (C)',
      sharpness: 90,
    });
    const benchSt = makeComponentPlayer({
      id: 'b-st',
      uid: 7204,
      name: 'Bench Striker',
      position: 'ST (C)',
      sharpness: 90,
    });
    const benchAml = makeComponentPlayer({
      id: 'b-aml',
      uid: 7205,
      name: 'Bench Winger',
      position: 'AM (L)',
      sharpness: 90,
    });

    const makeSlot = (
      slotId: string,
      label: string,
      positionGroup: SolvedSlot['positionGroup'],
      flank: SolvedSlot['flank'],
      ipRole: string,
      oopRole: string,
      player: typeof cb1,
    ): SolvedSlot => ({
      slotId,
      label,
      positionGroup,
      flank,
      ipRole,
      oopRole,
      x: 50,
      y: 50,
      player,
      ipFitPct: 82,
      oopFitPct: 80,
      combinedFitPct: 81,
      isNaturalPosition: true,
      warnings: [],
    });

    const activeSlots: SolvedSlot[] = [
      makeSlot('gk', 'GK', 'Goalkeeper', 'C', 'Sweeper Keeper', 'Sweeper Keeper', gkStarter),
      makeSlot('cb1', 'LCB', 'Centre-Back', 'C', 'Ball-Playing Centre-Back', 'Centre-Back', cb1),
      makeSlot('cb2', 'RCB', 'Centre-Back', 'C', 'Ball-Playing Centre-Back', 'Centre-Back', cb2),
      makeSlot(
        'cm',
        'CM',
        'Central Midfielder',
        'C',
        'Box-to-Box Midfielder',
        'Central Midfielder',
        cmStarter,
      ),
      makeSlot('st', 'ST', 'Striker', 'C', 'Channel Forward', 'Pressing Centre Forward', stStarter),
      makeSlot(
        'aml',
        'AML',
        'Wide Midfielder / Winger',
        'L',
        'Inside Forward',
        'Tracking Winger',
        amlStarter,
      ),
    ];

    const allPlayers = [
      gkStarter,
      cb1,
      cb2,
      cmStarter,
      stStarter,
      amlStarter,
      benchCb1,
      benchCb2,
      benchCm,
      benchSt,
      benchAml,
    ];
    const base = makeComponentHydratedSave({ updatedSquad: allPlayers });

    render(
      <MatchPrepCard
        players={allPlayers}
        activeSlots={activeSlots}
        hydratedFmSave={base}
        clubName="Brighton"
      />,
    );

    const bodyText = harness.document.body.textContent ?? '';
    // Window 1 (62') and Window 2 (75') both populated
    assert.doesNotMatch(bodyText, /No bench replacements available/);
    assert.doesNotMatch(bodyText, /Reserve for tactical closer/);
    // CB Alpha (lowest durability) is subbed, while CB Beta is protected by dual-CB continuity lock
    assert.match(bodyText, /ON for CB Alpha/);
    assert.doesNotMatch(bodyText, /ON for CB Beta/);
    // Set-piece takers
    assert.match(bodyText, /Mid Starter \(17\)/);
    assert.match(bodyText, /Striker Starter \(18\)/);
    assert.match(bodyText, /Mid Starter \(16\)/);
  });

  test('R511: renders Away non-Top-4, Home vs Lower-Half, and Home vs Upper-Half tactical venue cues', () => {
    const base = makeComponentHydratedSave();
    const makeVenueSave = (venue: 'H' | 'A', oppPos: number, totalTeams = 16) => ({
      ...base,
      decodedPayload: {
        ...base.decodedPayload!,
        upcomingFixtures: [
          {
            dateIso: '2027-03-21',
            dateDmy: '21/03/2027',
            competitionId: 11,
            competition: 'Premier League',
            opponent: 'Lommel SK',
            venue,
          },
        ],
        leagueStanding: {
          competitionId: 11,
          competitionName: 'Premier League',
          position: 4,
          totalTeams,
          played: 20,
          won: 12,
          drawn: 4,
          lost: 4,
          goalsFor: 35,
          goalsAgainst: 20,
          goalDiff: 15,
          points: 40,
          top5: [],
          nextOpponentStanding: {
            clubName: 'Lommel SK',
            position: oppPos,
            played: 20,
            points: 25,
            goalDiff: -5,
          },
          rows: [],
        },
        nextOpponentScout: null,
      },
    });

    // 1. Away non-Top-4
    const { rerender } = render(
      <MatchPrepCard
        players={base.updatedSquad}
        hydratedFmSave={makeVenueSave('A', 9, 16)}
        clubName="Brighton"
      />,
    );
    assert.ok(screen.getByText(/Away Fixture: Keep Mid Block/));

    // 2. Home vs Lower-Half (pos 12 > ceil(16/2) = 8)
    rerender(
      <MatchPrepCard
        players={base.updatedSquad}
        hydratedFmSave={makeVenueSave('H', 12, 16)}
        clubName="Brighton"
      />,
    );
    assert.ok(screen.getByText(/Home vs Lower-Half Opponent:/));

    // 3. Home vs Upper-Half (pos 3 <= 8)
    rerender(
      <MatchPrepCard
        players={base.updatedSquad}
        hydratedFmSave={makeVenueSave('H', 3, 16)}
        clubName="Brighton"
      />,
    );
    assert.ok(screen.getByText(/Home Fixture: Positive Mentality/));
  });

  test('R534: opponent form pills and unavailable players rows use wrapping classes for narrow and zoomed viewports', () => {
    const base = makeComponentHydratedSave();
    const longAbsenceScout: NextOpponentScout = {
      ...FULL_OPPONENT_SCOUT,
      last5Results: FULL_OPPONENT_SCOUT.last5Results.slice(0, 3),
      absences: [
        {
          playerUid: 9010,
          playerName: 'Rodrigo Hernandez Cascante',
          position: 'DM / MC',
          kind: 'suspended',
          detail: '3-match violent conduct suspension across domestic competitions',
          expectedReturn: '14/04/2027',
        },
        {
          playerUid: 9011,
          playerName: 'Joao Pedro Junqueira de Jesus',
          position: '',
          kind: 'injured',
          detail: 'Ankle ligament sprain',
          expectedReturn: null,
        },
      ],
    };
    const hydrated = {
      ...base,
      fastSync: false,
      decodedPayload: {
        ...base.decodedPayload!,
        fastSync: false,
        upcomingFixtures: EIGHT_FIXTURES,
        nextOpponentScout: longAbsenceScout,
      },
    };

    const { rerender } = render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );

    // Fewer than 5 results still wrap cleanly with single-line pills
    const formWrap = screen.getByTestId('opponent-last5-form');
    assert.match(formWrap.className, /\bflex\b/);
    assert.match(formWrap.className, /\bflex-wrap\b/);
    assert.doesNotMatch(formWrap.className, /\bgrid-cols-5\b/);
    assert.equal(formWrap.children.length, 3);
    for (const pill of Array.from(formWrap.children) as Element[]) {
      assert.match(pill.className, /\bflex-1\b/);
      assert.match(pill.className, /min-w-\[4\.25rem\]/);
      assert.match(pill.className, /\bwhitespace-nowrap\b/);
    }

    // Unavailable players rows allow wrapping and word-breaking instead of truncation
    const absencesList = screen.getByTestId('opponent-absences-list');
    assert.equal(absencesList.children.length, 2);
    const firstRow = absencesList.children[0] as HTMLElement;
    assert.match(firstRow.className, /\bflex-wrap\b/);
    const textWrapper = firstRow.firstElementChild as HTMLElement;
    assert.match(textWrapper.className, /\bflex-1\b/);
    assert.match(textWrapper.className, /\bbasis-36\b/);

    const nameEl = screen.getByText('Rodrigo Hernandez Cascante');
    assert.match(nameEl.className, /\bbreak-words\b/);
    assert.doesNotMatch(nameEl.className, /\btruncate\b/);
    assert.match((nameEl.parentElement as HTMLElement).className, /\bflex-wrap\b/);

    const detailEl = screen.getByText(/3-match violent conduct suspension/);
    assert.match(detailEl.className, /\bbreak-words\b/);
    assert.doesNotMatch(detailEl.className, /\btruncate\b/);

    const suspendedBadge = screen.getByText('SUSPENDED');
    assert.match(suspendedBadge.className, /\bmax-w-full\b/);

    // Missing position string renders cleanly without position chip
    const secondRow = absencesList.children[1] as HTMLElement;
    assert.match(secondRow.textContent ?? '', /Joao Pedro Junqueira de Jesus/);
    assert.match(secondRow.textContent ?? '', /INJURED/);

    // Full 5-result form renders all 5 pills with wrapping classes
    rerender(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={{
          ...hydrated,
          decodedPayload: {
            ...hydrated.decodedPayload!,
            nextOpponentScout: FULL_OPPONENT_SCOUT,
          },
        }}
        clubName="Brighton"
      />,
    );
    const fullForm = screen.getByTestId('opponent-last5-form');
    assert.equal(fullForm.children.length, 5);
    assert.match(fullForm.textContent ?? '', /W 2-0/);
    assert.match(fullForm.textContent ?? '', /L 0-1/);
  });

  test('R538: formats next fixture date via formatDisplayDate and applies tabular-nums to standing chips', () => {
    const base = makeComponentHydratedSave();
    const dmyOnlyFixtures = [{ ...EIGHT_FIXTURES[0], dateIso: '' }, ...EIGHT_FIXTURES.slice(1)];
    const hydrated = {
      ...base,
      decodedPayload: {
        ...base.decodedPayload!,
        upcomingFixtures: dmyOnlyFixtures,
        leagueStanding: {
          competitionId: 11,
          competitionName: 'Premier League',
          position: 5,
          totalTeams: 20,
          played: 28,
          won: 15,
          drawn: 6,
          lost: 7,
          goalsFor: 44,
          goalsAgainst: 30,
          points: 51,
          goalDiff: 14,
          top5: [],
          nextOpponentStanding: {
            clubName: 'Arsenal',
            position: 1,
            points: 65,
            played: 28,
            goalDiff: 34,
          },
          rows: [],
        },
      },
    };
    render(
      <MatchPrepCard
        players={hydrated.updatedSquad}
        hydratedFmSave={hydrated}
        clubName="Brighton"
      />,
    );

    const fixtureMeta = screen.getByText(/2027-03-14 · Premier League/);
    assert.match(fixtureMeta.className, /\btabular-nums\b/);

    const opponentStandingTile = screen.getByText('Opponent Standing').parentElement as HTMLElement;
    const standingContainer = opponentStandingTile.parentElement as HTMLElement;
    assert.match(standingContainer.className, /\btabular-nums\b/);
    assert.match(opponentStandingTile.className, /\bsurface-recessed\b/);
  });

  test('R696: makes Active XI warning rows clickable for player inspection and pitch navigation', () => {
    const base = makeComponentHydratedSave();
    const tiredPlayer = makeComponentPlayer({
      id: 'p-tired',
      name: 'Liam Exhausted',
      status: 'Injured',
      condition: 62,
    });
    const activeXi: SolvedSlot[] = [
      {
        slotId: 'slot-st',
        label: 'ST',
        positionGroup: 'ST',
        flank: 'C',
        x: 50,
        y: 12,
        ipRole: 'Centre Forward',
        oopRole: 'Centre Forward',
        player: tiredPlayer,
        combinedFitPct: 86,
        ipFitPct: 86,
        oopFitPct: 85,
        isNaturalPosition: true,
        warnings: [],
      },
    ];
    const selectedIds: string[] = [];
    let pitchJumps = 0;

    render(
      <MatchPrepCard
        players={[tiredPlayer, ...base.updatedSquad]}
        hydratedFmSave={base}
        clubName="Brighton"
        activeSlots={activeXi}
        onSelectPlayer={(player) => selectedIds.push(player.id)}
        onJumpToPitch={() => {
          pitchJumps += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Liam Exhausted/i }));
    assert.deepEqual(selectedIds, ['p-tired']);

    fireEvent.click(
      screen.getByRole('button', { name: 'Jump to pitch lineup for Liam Exhausted' }),
    );
    assert.equal(pitchJumps, 1);
  });

  test('R949: renders Rematch Memory banner with normalized opponent recall, multi-note toggle, and clean empty-state omission', () => {
    const base = makeComponentHydratedSave();
    const hydratedWithRematch = {
      ...base,
      decodedPayload: {
        ...base.decodedPayload!,
        upcomingFixtures: [
          {
            dateIso: '2027-04-10',
            dateDmy: '10/04/2027',
            competitionId: 11,
            competition: 'Champions League',
            opponent: 'Atlético Madrid',
            opponentClubUid: 501,
            venue: 'H' as const,
          },
        ],
      },
    };

    const singleNoteMatches = [
      makeComponentMatch({
        id: 'rematch-1',
        date: '14/02/2027',
        competition: 'Champions League',
        opponent: 'Atletico-Madrid',
        venue: 'A',
        result: 'L',
        score: '1 - 2',
        managerNote: 'Drop the line slightly against their counter-attack.',
      }),
      makeComponentMatch({
        id: 'rematch-same-day',
        date: '10/04/2027',
        competition: 'Champions League',
        opponent: 'Atlético Madrid',
        venue: 'H',
        result: 'W',
        score: '3 - 0',
        managerNote: 'Same-day match must not show as prior rematch memory.',
      }),
    ];

    const { rerender } = render(
      <MatchPrepCard
        players={hydratedWithRematch.updatedSquad}
        matches={singleNoteMatches}
        hydratedFmSave={hydratedWithRematch}
        clubName="Brighton"
      />,
    );

    const banner = screen.getByTestId('match-prep-rematch-memory');
    assert.ok(banner.textContent?.includes('Rematch Memory'));
    assert.ok(banner.textContent?.includes('L 1 - 2'));
    assert.ok(banner.textContent?.includes('Drop the line slightly against their counter-attack.'));
    assert.equal(banner.textContent?.includes('Same-day match must not show'), false);
    assert.equal(screen.queryByRole('button', { name: /earlier note/i }), null);

    // Multiple prior notes -> shows latest by default and toggles earlier notes inline
    const multiNoteMatches = [
      ...singleNoteMatches,
      makeComponentMatch({
        id: 'rematch-0',
        date: '12/10/2026',
        competition: 'Club Friendly',
        opponent: 'ATLETICO MADRID',
        venue: 'H',
        result: 'W',
        score: '2 - 0',
        managerNote: 'High press forced turnovers from their left CB.',
      }),
    ];

    rerender(
      <MatchPrepCard
        players={hydratedWithRematch.updatedSquad}
        matches={multiNoteMatches}
        hydratedFmSave={hydratedWithRematch}
        clubName="Brighton"
      />,
    );

    const toggleBtn = screen.getByRole('button', { name: /\+1 earlier note/i });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByTestId('match-prep-rematch-earlier-notes'), null);

    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    const earlierPanel = screen.getByTestId('match-prep-rematch-earlier-notes');
    assert.ok(earlierPanel.textContent?.includes('W 2 - 0'));
    assert.ok(
      earlierPanel.textContent?.includes('High press forced turnovers from their left CB.'),
    );

    // Collapse back
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByTestId('match-prep-rematch-earlier-notes'), null);

    // Omitted cleanly when no prior notes exist for opponent
    rerender(
      <MatchPrepCard
        players={hydratedWithRematch.updatedSquad}
        matches={[
          makeComponentMatch({
            id: 'other-opp',
            opponent: 'Chelsea',
            managerNote: 'Not the next opponent.',
          }),
        ]}
        hydratedFmSave={hydratedWithRematch}
        clubName="Brighton"
      />,
    );
    assert.equal(screen.queryByTestId('match-prep-rematch-memory'), null);

    // Omitted cleanly when no upcoming fixture is loaded
    const hydratedNoFixture = {
      ...base,
      decodedPayload: {
        ...base.decodedPayload!,
        upcomingFixtures: [],
      },
    };
    rerender(
      <MatchPrepCard
        players={hydratedNoFixture.updatedSquad}
        matches={multiNoteMatches}
        hydratedFmSave={hydratedNoFixture}
        clubName="Brighton"
      />,
    );
    assert.equal(screen.queryByTestId('match-prep-rematch-memory'), null);
  });
});
