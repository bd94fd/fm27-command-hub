import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNextMatchBriefing } from './nextMatchBriefing';

test('buildNextMatchBriefing builds opponent briefing and prompt from decoded save (R75)', () => {
  const briefing = buildNextMatchBriefing({
    upcomingFixtures: [
      {
        dateIso: '2026-11-29',
        dateDmy: '29/11/2026',
        competition: 'Belgian First Division B',
        opponent: 'KSC Lokeren',
        venue: 'H',
      },
    ],
    leagueStanding: {
      competitionName: 'Belgian First Division B',
      position: 2,
      totalTeams: 16,
      played: 14,
      won: 9,
      drawn: 3,
      lost: 2,
      goalsFor: 26,
      goalsAgainst: 11,
      goalDiff: 15,
      points: 30,
      nextOpponentStanding: {
        clubName: 'KSC Lokeren',
        position: 3,
        points: 27,
        played: 14,
        goalDiff: 9,
      },
      top5: [],
    },
  });

  assert.ok(briefing);
  assert.equal(briefing.opponentName, 'KSC Lokeren');
  assert.equal(briefing.venueLabel, 'Home');
  assert.equal(briefing.dateLabel, '2026-11-29');
  assert.equal(briefing.opponentStandingLabel, '3rd · 27 pts (14 played · GD +9)');
  assert.match(briefing.suggestedPrompt, /Home match vs KSC Lokeren/);
});

test('buildNextMatchBriefing returns null when no upcoming fixture exists (zero fake data)', () => {
  assert.equal(buildNextMatchBriefing(null), null);
  assert.equal(buildNextMatchBriefing(undefined), null);
  assert.equal(buildNextMatchBriefing({ upcomingFixtures: [], leagueStanding: null }), null);
});

test('R588: buildNextMatchBriefing returns null for empty or whitespace-only opponent names', () => {
  const blankOpponents = ['', '   ', '\t\n'];
  for (const opponent of blankOpponents) {
    const briefing = buildNextMatchBriefing({
      upcomingFixtures: [
        {
          dateIso: '2026-12-06',
          dateDmy: '06/12/2026',
          competition: 'Belgian First Division B',
          opponent,
          venue: 'H',
        },
      ],
      leagueStanding: null,
    });
    assert.equal(briefing, null, `Expected null briefing for opponent=${JSON.stringify(opponent)}`);
  }
});

test('R588: buildNextMatchBriefing formats ordinal suffixes accurately across 1st/2nd/3rd/4th/11th-13th/21st', () => {
  const cases: ReadonlyArray<{ position: number; expectedOrdinal: string }> = [
    { position: 1, expectedOrdinal: '1st' },
    { position: 2, expectedOrdinal: '2nd' },
    { position: 3, expectedOrdinal: '3rd' },
    { position: 4, expectedOrdinal: '4th' },
    { position: 11, expectedOrdinal: '11th' },
    { position: 12, expectedOrdinal: '12th' },
    { position: 13, expectedOrdinal: '13th' },
    { position: 21, expectedOrdinal: '21st' },
  ];

  for (const { position, expectedOrdinal } of cases) {
    const briefing = buildNextMatchBriefing({
      upcomingFixtures: [
        {
          dateIso: '2026-12-12',
          dateDmy: '12/12/2026',
          competition: 'League One',
          opponent: '  RFC Liege  ',
          venue: 'A',
        },
      ],
      leagueStanding: {
        competitionName: 'League One',
        position: 5,
        totalTeams: 24,
        played: 16,
        won: 9,
        drawn: 4,
        lost: 3,
        goalsFor: 24,
        goalsAgainst: 14,
        goalDiff: 10,
        points: 31,
        nextOpponentStanding: {
          clubName: 'RFC Liege',
          position,
          points: 20,
          played: 16,
          goalDiff: 2,
        },
        top5: [],
      },
    });

    assert.ok(briefing);
    assert.equal(briefing.opponentName, 'RFC Liege');
    assert.equal(briefing.venueLabel, 'Away');
    assert.equal(briefing.opponentStandingLabel, `${expectedOrdinal} · 20 pts (16 played · GD +2)`);
    assert.match(
      briefing.suggestedPrompt,
      new RegExp(`Away match vs RFC Liege \\(${expectedOrdinal} · 20 pts`),
    );
  }
});

test('R588: buildNextMatchBriefing handles competition/date fallbacks and missing, zero, or negative standing fields', () => {
  const cases: ReadonlyArray<{
    name: string;
    fixture: {
      dateIso?: string;
      dateDmy?: string;
      competition?: string;
      opponent: string;
      venue: 'H' | 'A';
    };
    standing: {
      clubName: string;
      position: number;
      points: number;
      played: number;
      goalDiff?: number | null;
    } | null;
    expectedVenue: 'Home' | 'Away';
    expectedCompetition: string;
    expectedDate: string;
    expectedStanding: string | null;
  }> = [
    {
      name: 'Away venue with missing competition and ISO date fallback + negative GD',
      fixture: {
        dateIso: '2026-12-20',
        dateDmy: '',
        competition: '',
        opponent: 'Club NXT',
        venue: 'A',
      },
      standing: {
        clubName: 'Club NXT',
        position: 14,
        points: 12,
        played: 15,
        goalDiff: -6,
      },
      expectedVenue: 'Away',
      expectedCompetition: 'League',
      expectedDate: '2026-12-20',
      expectedStanding: '14th · 12 pts (15 played · GD -6)',
    },
    {
      name: 'Missing both dates falls back to -- and zero GD shows unsigned 0',
      fixture: {
        dateIso: '',
        dateDmy: '',
        competition: 'Croky Cup',
        opponent: 'Deinze',
        venue: 'H',
      },
      standing: {
        clubName: 'Deinze',
        position: 8,
        points: 22,
        played: 15,
        goalDiff: 0,
      },
      expectedVenue: 'Home',
      expectedCompetition: 'Croky Cup',
      expectedDate: '--',
      expectedStanding: '8th · 22 pts (15 played · GD 0)',
    },
    {
      name: 'Non-numeric goalDiff omits GD suffix',
      fixture: {
        dateIso: '2026-12-26',
        dateDmy: '26/12/2026',
        competition: 'Challenger Pro League',
        opponent: 'Lommel SK',
        venue: 'H',
      },
      standing: {
        clubName: 'Lommel SK',
        position: 6,
        points: 25,
        played: 15,
        goalDiff: undefined,
      },
      expectedVenue: 'Home',
      expectedCompetition: 'Challenger Pro League',
      expectedDate: '2026-12-26',
      expectedStanding: '6th · 25 pts (15 played)',
    },
    {
      name: 'Zero opponent position yields null standing label',
      fixture: {
        dateIso: '2027-01-03',
        dateDmy: '03/01/2027',
        competition: 'Challenger Pro League',
        opponent: 'Beveren',
        venue: 'A',
      },
      standing: {
        clubName: 'Beveren',
        position: 0,
        points: 18,
        played: 15,
        goalDiff: 1,
      },
      expectedVenue: 'Away',
      expectedCompetition: 'Challenger Pro League',
      expectedDate: '2027-01-03',
      expectedStanding: null,
    },
    {
      name: 'Negative opponent position yields null standing label',
      fixture: {
        dateIso: '2027-01-10',
        dateDmy: '10/01/2027',
        competition: 'Challenger Pro League',
        opponent: 'Patro Eisden',
        venue: 'H',
      },
      standing: {
        clubName: 'Patro Eisden',
        position: -2,
        points: 18,
        played: 15,
        goalDiff: -3,
      },
      expectedVenue: 'Home',
      expectedCompetition: 'Challenger Pro League',
      expectedDate: '2027-01-10',
      expectedStanding: null,
    },
    {
      name: 'Null nextOpponentStanding omits standing clause from prompt',
      fixture: {
        dateIso: '2027-01-17',
        dateDmy: '17/01/2027',
        competition: 'Challenger Pro League',
        opponent: 'Lierse',
        venue: 'A',
      },
      standing: null,
      expectedVenue: 'Away',
      expectedCompetition: 'Challenger Pro League',
      expectedDate: '2027-01-17',
      expectedStanding: null,
    },
  ];

  for (const tc of cases) {
    const briefing = buildNextMatchBriefing({
      upcomingFixtures: [tc.fixture as never],
      leagueStanding: tc.standing
        ? ({
            competitionName: tc.expectedCompetition,
            position: 2,
            totalTeams: 16,
            played: 15,
            won: 10,
            drawn: 3,
            lost: 2,
            goalsFor: 28,
            goalsAgainst: 12,
            goalDiff: 16,
            points: 33,
            nextOpponentStanding: tc.standing,
            top5: [],
          } as never)
        : null,
    });

    assert.ok(briefing, tc.name);
    assert.equal(briefing.venueLabel, tc.expectedVenue, tc.name);
    assert.equal(briefing.competition, tc.expectedCompetition, tc.name);
    assert.equal(briefing.dateLabel, tc.expectedDate, tc.name);
    assert.equal(briefing.opponentStandingLabel, tc.expectedStanding, tc.name);
    if (tc.expectedStanding === null) {
      assert.ok(
        briefing.suggestedPrompt.includes(
          `${tc.expectedVenue} match vs ${tc.fixture.opponent} in ${tc.expectedCompetition}`,
        ),
        `${tc.name}: unexpected prompt ${briefing.suggestedPrompt}`,
      );
    } else {
      assert.ok(
        briefing.suggestedPrompt.includes(`(${tc.expectedStanding})`),
        `${tc.name}: expected standing in prompt ${briefing.suggestedPrompt}`,
      );
    }
  }
});
