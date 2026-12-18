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
import { makeComponentHydratedSave } from '../test/componentFixtures';
import { MatchPrepCard } from './MatchPrepCard';
import { FixtureRunInStrip } from './FixtureRunInStrip';
import { buildFixtureRunInSummary } from '../utils/fixtureRunIn';
import type { NextOpponentScout, UpcomingFixtureRecord } from '../types/fmSave';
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
      assert.match(bar.className, /bg-slate-300/);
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
      assert.match(bar.className, /bg-slate-300/);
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
});
