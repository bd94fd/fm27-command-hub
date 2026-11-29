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
  assert.equal(briefing.dateLabel, '29/11/2026');
  assert.equal(briefing.opponentStandingLabel, '3rd · 27 pts (14 played · GD +9)');
  assert.match(briefing.suggestedPrompt, /Home match vs KSC Lokeren/);
});

test('buildNextMatchBriefing returns null when no upcoming fixture exists (zero fake data)', () => {
  assert.equal(buildNextMatchBriefing(null), null);
  assert.equal(buildNextMatchBriefing({ upcomingFixtures: [], leagueStanding: null }), null);
});
