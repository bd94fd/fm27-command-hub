import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMatchLog } from './hydrateMatchLog.ts';
import { MISSING_VALUE } from './formatting';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import type { MatchLogEntry } from '../types/fm27';

const played = (extra: Record<string, unknown> = {}) => ({
  dateIso: '2027-02-08',
  dateDmy: '8 Feb 2027',
  competition: 'Jupiler Pro League',
  opponent: 'Club Brugge',
  venue: 'H',
  result: 'W',
  score: '2-1',
  ...extra,
});

const decodedWith = (playedMatches: unknown[], extra: Record<string, unknown> = {}) =>
  ({
    meta: { saveName: 'zelzate.fm' },
    playedMatches,
    teamMatchStats: [],
    ...extra,
  }) as unknown as DecodedFmSavePayload;

const withFillers = (match: Record<string, unknown>) => [
  match,
  played({ dateIso: '2027-01-31', dateDmy: '31 Jan 2027', opponent: 'Filler One', score: '1-0' }),
  played({ dateIso: '2027-01-24', dateDmy: '24 Jan 2027', opponent: 'Filler Two', score: '0-1' }),
  played({ dateIso: '2027-01-17', dateDmy: '17 Jan 2027', opponent: 'Filler Three', score: '2-2' }),
];

const logEntry = (extra: Partial<MatchLogEntry> = {}) =>
  ({
    id: 'match-1',
    eventNumber: 4,
    date: '8 Feb 2027',
    competition: 'Jupiler Pro League',
    opponent: 'Club Brugge',
    venue: 'H',
    result: 'W',
    score: '2-1',
    xGFor: null,
    xGAgainst: null,
    possession: null,
    passCompletion: null,
    shotsFor: '—',
    shotsAgainst: '—',
    cccFor: null,
    cccAgainst: null,
    goalTimeline: 'Human report',
    potm: 'Tom Peeters',
    defensiveWatchpoints: 'Watch the counter',
    tacticalAudit: 'Human note',
    source: 'MANUAL',
    ...extra,
  }) as unknown as MatchLogEntry;

test('a match already in the log keeps human detail and takes the missing numbers from the save', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith(withFillers(played({ xGFor: 1.84, xGAgainst: 1.12, possession: 55 }))),
    currentMatches: [logEntry()],
  });
  const merged = matches.find((m) => m.id === 'match-1');
  assert.ok(merged);
  assert.equal(matches[0].goalTimeline, 'Human report');
  assert.equal(matches[0].potm, 'Tom Peeters');
  assert.equal(matches[0].xGFor, 1.84);
  assert.equal(matches[0].possession, 55);
  assert.equal(matches[0].source, 'FM_SAVE');
});

test('numbers the log already has are not overwritten by the save', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith(withFillers(played({ xGFor: 0.1, shotsFor: '1' }))),
    currentMatches: [logEntry({ xGFor: 2.5, shotsFor: '14 (5)' })],
  });
  assert.equal(matches[0].xGFor, 2.5);
  assert.equal(matches[0].shotsFor, '14 (5)');
});

test('team match stats fill xG, possession and shots when the match row has none', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith([played()], {
      teamMatchStats: [
        {
          matchId: null,
          date: '2027-02-08',
          opponent: 'Club Brugge',
          isHome: true,
          xgFor: 1.42,
          xgAgainst: 0.88,
          possession: 61,
          passCompletion: 84,
          shots: 15,
          shotsOnTarget: 6,
        },
      ],
    }),
    currentMatches: [],
  });
  assert.equal(matches[0].xGFor, 1.42);
  assert.equal(matches[0].xGAgainst, 0.88);
  assert.equal(matches[0].possession, 61);
  assert.equal(matches[0].passCompletion, 84);
  assert.equal(matches[0].shotsFor, '15 (6)');
});

test('team match stats without a shots-on-target figure give the shot count alone', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith([played()], {
      teamMatchStats: [
        {
          matchId: null,
          date: '2027-02-08',
          opponent: 'Club Brugge',
          isHome: true,
          shots: 9,
          shotsOnTarget: null,
        },
      ],
    }),
    currentMatches: [],
  });
  assert.equal(matches[0].shotsFor, '9');
});

test('a generic competition label becomes the save competition, or Friendly when there is none', () => {
  const generic = buildMatchLog({
    decoded: decodedWith([played({ competition: 'League/Cup' })]),
    currentMatches: [],
  });
  assert.equal(generic.matches[0].competition, 'League/Cup');

  const named = buildMatchLog({
    decoded: decodedWith([played({ competition: 'Belgian Cup' })]),
    currentMatches: [],
  });
  assert.equal(named.matches[0].competition, 'Belgian Cup');

  const empty = buildMatchLog({
    decoded: decodedWith([played({ competition: '  ' })]),
    currentMatches: [],
  });
  assert.equal(empty.matches[0].competition, 'Friendly');
});

test('an existing generic competition label is replaced by the save label', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith(withFillers(played({ competition: 'Jupiler Pro League' }))),
    currentMatches: [logEntry({ competition: 'Cup / Friendly' })],
  });
  assert.equal(matches[0].competition, 'Jupiler Pro League');
});

test('a played match with no date is skipped instead of creating a blank row', () => {
  const { matches, newlyAddedCount } = buildMatchLog({
    decoded: decodedWith([played({ dateIso: '', dateDmy: '', opponent: 'No Date FC' })]),
    currentMatches: [],
  });
  assert.equal(matches.length, 0);
  assert.equal(newlyAddedCount, 0);
});

test('a new match gets a stable id, the next event number and a readable audit line', () => {
  const { matches, newlyAddedCount } = buildMatchLog({
    decoded: decodedWith([
      played({ opponent: 'Anderlecht', xGFor: 1.84, xGAgainst: 1.12, distanceKm: 112.4 }),
    ]),
    currentMatches: [logEntry({ eventNumber: 7 })],
  });
  assert.equal(newlyAddedCount, 1);
  assert.equal(matches[0].id, 'fm-match-8 Feb 2027-anderlecht');
  assert.equal(matches[0].eventNumber, 8);
  assert.equal(matches[0].defensiveWatchpoints, 'Team distance: 112.4 km');
  assert.match(
    matches[0].tacticalAudit,
    /^Verified directly from zelzate\.fm \(W 2-1, xG 1\.84-1\.12\)\.$/,
  );
});

test('a new match with no numbers says so rather than inventing them', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith([played({ shotsAgainst: '12', cccFor: 2, cccAgainst: 4 })]),
    currentMatches: [],
  });
  assert.equal(matches[0].xGFor, null);
  assert.equal(matches[0].shotsFor, MISSING_VALUE);
  assert.equal(matches[0].shotsAgainst, '12');
  assert.equal(matches[0].cccFor, 2);
  assert.equal(matches[0].defensiveWatchpoints, MISSING_VALUE);
  assert.match(matches[0].tacticalAudit, /\(W 2-1\)\.$/);
});

test('R234: a legacy em-dash shotsFor placeholder upgrades when the save provides real shot stats', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith(withFillers(played()), {
      teamMatchStats: [
        {
          matchId: null,
          date: '2027-02-08',
          opponent: 'Club Brugge',
          isHome: true,
          shots: 15,
          shotsOnTarget: 6,
        },
      ],
    }),
    currentMatches: [logEntry({ shotsFor: '—' })],
  });
  const merged = matches.find((m) => m.id === 'match-1');
  assert.ok(merged);
  assert.equal(merged.shotsFor, '15 (6)');
});

test('four or more played matches replace the log, newest first', () => {
  const four = [4, 3, 2, 1].map((d) =>
    played({ dateIso: `2027-02-0${d}`, dateDmy: `${d} Feb 2027`, opponent: `Opp ${d}` }),
  );
  const { matches } = buildMatchLog({
    decoded: decodedWith(four),
    currentMatches: [logEntry({ id: 'old-1', date: '1 Jan 2027', opponent: 'Old Match' })],
  });
  assert.equal(matches.length, 4);
  assert.equal(matches[0].opponent, 'Opp 4');
  assert.equal(matches[3].opponent, 'Opp 1');
  assert.ok(!matches.some((m) => m.id === 'old-1'));
});

test('a short save keeps the older log entries instead of dropping them', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith([played({ dateIso: '2027-02-08', dateDmy: '8 Feb 2027' })]),
    currentMatches: [logEntry({ id: 'old-1', date: '1 Jan 2027', opponent: 'Old Match' })],
  });
  assert.equal(matches.length, 2);
  assert.equal(matches[1].id, 'old-1');
});

test('a short save merges the save numbers into a row the log already has', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith([played({ xGFor: 1.84 })]),
    currentMatches: [logEntry({ xGFor: null })],
  });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].xGFor, 1.84);
  assert.equal(matches[0].potm, 'Tom Peeters');
});

test('a short save refreshes the score of a row already in the log', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith([played({ score: '3-0' })]),
    currentMatches: [logEntry({ score: '2-1' })],
  });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].score, '3-0');
  assert.equal(matches[0].goalTimeline, 'Human report');
});

test('an empty save leaves the log alone', () => {
  const { matches, newlyAddedCount } = buildMatchLog({
    decoded: decodedWith([]),
    currentMatches: [logEntry()],
  });
  assert.equal(matches.length, 1);
  assert.equal(newlyAddedCount, 0);
});

test('R96: buildMatchLog detects wentToExtraTime from playerMatchStats >= 100 mins and preserves decoder flag', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith(
      [
        played({
          dateIso: '2027-09-12',
          dateDmy: '12/09/2027',
          competition: 'Croky Cup',
          opponent: 'Club Brugge',
          result: 'D',
          score: '1 - 1',
        }),
        played({
          dateIso: '2027-09-19',
          dateDmy: '19/09/2027',
          competition: 'Challenger Pro League',
          opponent: 'KRC Genk',
          result: 'D',
          score: '0 - 0',
        }),
        played({
          dateIso: '2027-10-03',
          dateDmy: '03/10/2027',
          competition: 'Croky Cup',
          opponent: 'Anderlecht',
          result: 'W',
          score: '2 - 1',
          wentToExtraTime: true,
        }),
      ],
      {
        playerMatchStats: {
          101: [
            {
              date: '2027-09-12',
              rating: 7.4,
              goals: 0,
              assists: 0,
              opponent: 'Club Brugge',
              minutes: 120,
            },
            {
              date: '2027-09-19',
              rating: 6.9,
              goals: 0,
              assists: 0,
              opponent: 'KRC Genk',
              minutes: 90,
            },
          ],
        },
      },
    ),
    currentMatches: [],
  });

  const brugge = matches.find((m) => m.opponent === 'Club Brugge');
  const genk = matches.find((m) => m.opponent === 'KRC Genk');
  const anderlecht = matches.find((m) => m.opponent === 'Anderlecht');

  assert.equal(brugge?.wentToExtraTime, true);
  assert.match(brugge?.tacticalAudit || '', /1 - 1 AET/);
  assert.equal(genk?.wentToExtraTime, undefined);
  assert.equal(anderlecht?.wentToExtraTime, true);
});

test('R220: user-assigned formation tags survive .fm save merges while new .fm matches leave formation unset', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith(
      withFillers(played({ opponent: 'Club Brugge', score: '2-1', xGFor: 1.9, xGAgainst: 0.8 })),
    ),
    currentMatches: [logEntry({ formation: '4-3-3 DM Wide' })],
  });

  const merged = matches.find((m) => m.id === 'match-1');
  assert.ok(merged);
  assert.equal(merged.formation, '4-3-3 DM Wide');

  const newlyHydrated = matches.find((m) => m.opponent === 'Filler One');
  assert.ok(newlyHydrated);
  assert.equal(newlyHydrated.formation, undefined);
});

test('R255: findTeamMatchStat never copies stats across dates for repeat opponents', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith(
      [
        played({
          matchId: 'match-jan',
          dateIso: '2027-01-10',
          dateDmy: '10/01/2027',
          opponent: 'Arsenal',
          venue: 'H',
          xGFor: null,
          xGAgainst: null,
        }),
      ],
      {
        teamMatchStats: [
          {
            matchId: 'match-sep',
            date: '2026-09-12',
            opponent: 'Arsenal',
            isHome: true,
            xgFor: 2.34,
            xgAgainst: 0.71,
            possession: 58,
            shots: 16,
            shotsOnTarget: 7,
          },
        ],
      },
    ),
    currentMatches: [],
  });

  assert.equal(matches.length, 1);
  assert.equal(matches[0].opponent, 'Arsenal');
  assert.equal(matches[0].xGFor, null);
  assert.equal(matches[0].xGAgainst, null);
});

test('R255: findTeamMatchStat matches by matchId first, rejects conflicting date, and falls back only when date is missing', () => {
  const { matches } = buildMatchLog({
    decoded: decodedWith(
      [
        played({
          matchId: 'm-100',
          dateIso: '2027-01-10',
          dateDmy: '10/01/2027',
          opponent: 'Arsenal',
          venue: 'H',
        }),
        played({
          matchId: 'm-200',
          dateIso: '2027-01-17',
          dateDmy: '17/01/2027',
          opponent: 'Chelsea',
          venue: 'A',
        }),
        played({
          dateIso: '2027-01-24',
          dateDmy: '24/01/2027',
          opponent: 'Liverpool',
          venue: 'H',
        }),
      ],
      {
        teamMatchStats: [
          {
            matchId: 'm-100',
            date: '2027-01-10',
            opponent: 'Arsenal FC',
            isHome: true,
            xgFor: 1.95,
            xgAgainst: 0.65,
            shots: 12,
            shotsOnTarget: 5,
          },
          {
            matchId: 'm-200',
            date: '2026-08-01',
            opponent: 'Chelsea',
            isHome: false,
            xgFor: 3.1,
            xgAgainst: 0.2,
            shots: 20,
            shotsOnTarget: 9,
          },
          {
            matchId: '',
            date: '',
            opponent: 'Liverpool',
            isHome: true,
            xgFor: 1.44,
            xgAgainst: 1.11,
            shots: 11,
            shotsOnTarget: 4,
          },
        ],
      },
    ),
    currentMatches: [],
  });

  const arsenal = matches.find((m) => m.opponent === 'Arsenal');
  const chelsea = matches.find((m) => m.opponent === 'Chelsea');
  const liverpool = matches.find((m) => m.opponent === 'Liverpool');

  assert.equal(arsenal?.xGFor, 1.95);
  assert.equal(chelsea?.xGFor, null);
  assert.equal(liverpool?.xGFor, 1.44);
});

test('R255: clubs sharing a 6-character prefix and repeat fixtures on different dates stay distinct', () => {
  const existingUnited = logEntry({
    id: 'match-man-utd',
    date: '10/10/2026',
    opponent: 'Manchester United',
    venue: 'H',
    result: 'W',
    score: '2 - 1',
    xGFor: 2.15,
    xGAgainst: 0.85,
    goalTimeline: 'United human timeline',
    potm: 'United POTM',
    defensiveWatchpoints: 'United watchpoints',
    tacticalAudit: 'United report',
    formation: '4-2-3-1',
  });

  const { matches, newlyAddedCount } = buildMatchLog({
    decoded: decodedWith([
      played({
        dateIso: '2026-11-15',
        dateDmy: '15/11/2026',
        opponent: 'Manchester City',
        venue: 'H',
        result: 'W',
        score: '2 - 1',
        xGFor: 1.4,
        xGAgainst: 1.2,
      }),
    ]),
    currentMatches: [existingUnited],
  });

  assert.equal(newlyAddedCount, 1);
  assert.equal(matches.length, 2);
  const city = matches.find((m) => m.opponent === 'Manchester City');
  const united = matches.find((m) => m.opponent === 'Manchester United');
  assert.ok(city);
  assert.ok(united);
  assert.equal(city.xGFor, 1.4);
  assert.notEqual(city.tacticalAudit, 'United report');
  assert.equal(united.id, 'match-man-utd');
  assert.equal(united.xGFor, 2.15);
  assert.equal(united.goalTimeline, 'United human timeline');
  assert.equal(united.potm, 'United POTM');
  assert.equal(united.defensiveWatchpoints, 'United watchpoints');
  assert.equal(united.tacticalAudit, 'United report');
  assert.equal(united.formation, '4-2-3-1');
});

test('R255: same opponent with matching score on different dates does not collide, while matching normalized date preserves user fields', () => {
  const existingFixture = logEntry({
    id: 'match-arsenal-oct',
    date: '10/10/2026',
    opponent: 'Arsenal',
    venue: 'H',
    result: 'W',
    score: '2 - 1',
    goalTimeline: 'October report',
    potm: 'Player A',
    defensiveWatchpoints: 'Watch saka',
    tacticalAudit: 'October audit',
    formation: '4-3-3',
  });

  const differentDate = buildMatchLog({
    decoded: decodedWith([
      played({
        dateIso: '2026-11-15',
        dateDmy: '15/11/2026',
        opponent: 'Arsenal',
        venue: 'H',
        result: 'W',
        score: '2 - 1',
      }),
    ]),
    currentMatches: [existingFixture],
  });

  assert.equal(differentDate.newlyAddedCount, 1);
  assert.equal(differentDate.matches.length, 2);

  const sameDateDifferentFormat = buildMatchLog({
    decoded: decodedWith([
      played({
        dateIso: '2026-10-10',
        dateDmy: '10 Oct 2026',
        opponent: 'Arsenal',
        venue: 'H',
        result: 'W',
        score: '2 - 1',
        xGFor: 1.77,
      }),
    ]),
    currentMatches: [existingFixture],
  });

  assert.equal(sameDateDifferentFormat.newlyAddedCount, 0);
  assert.equal(sameDateDifferentFormat.matches.length, 1);
  assert.equal(sameDateDifferentFormat.matches[0].id, 'match-arsenal-oct');
  assert.equal(sameDateDifferentFormat.matches[0].xGFor, 1.77);
  assert.equal(sameDateDifferentFormat.matches[0].goalTimeline, 'October report');
  assert.equal(sameDateDifferentFormat.matches[0].potm, 'Player A');
  assert.equal(sameDateDifferentFormat.matches[0].defensiveWatchpoints, 'Watch saka');
  assert.equal(sameDateDifferentFormat.matches[0].tacticalAudit, 'October audit');
  assert.equal(sameDateDifferentFormat.matches[0].formation, '4-3-3');
});

test('R882: user-authored managerNote survives .fm save re-hydration alongside formation and enforces 160-char single-line limit', () => {
  const longNote = `Inverted RB shut down their left half-space\nafter 60m sub. ${'x'.repeat(200)}`;
  const existingWithNote = logEntry({
    id: 'match-note-1',
    date: '10/10/2026',
    opponent: 'Arsenal',
    venue: 'H',
    result: 'W',
    score: '3 - 1',
    formation: '4-3-3 DM Wide',
    managerNote: longNote,
  });
  const existingWithBlankNote = logEntry({
    id: 'match-note-2',
    date: '17/10/2026',
    opponent: 'Liverpool',
    venue: 'H',
    result: 'D',
    score: '1 - 1',
    managerNote: '   \n  ',
  });

  const { matches } = buildMatchLog({
    decoded: decodedWith([
      played({
        dateIso: '2026-10-10',
        dateDmy: '10/10/2026',
        opponent: 'Arsenal',
        venue: 'H',
        result: 'W',
        score: '3 - 1',
      }),
      played({
        dateIso: '2026-10-17',
        dateDmy: '17/10/2026',
        opponent: 'Liverpool',
        venue: 'H',
        result: 'D',
        score: '1 - 1',
      }),
      played({
        dateIso: '2026-10-24',
        dateDmy: '24/10/2026',
        opponent: 'Chelsea',
        venue: 'A',
        result: 'W',
        score: '2 - 0',
      }),
    ]),
    currentMatches: [existingWithNote, existingWithBlankNote],
  });

  const arsenal = matches.find((m) => m.opponent === 'Arsenal');
  const liverpool = matches.find((m) => m.opponent === 'Liverpool');
  const chelsea = matches.find((m) => m.opponent === 'Chelsea');

  assert.equal(arsenal?.formation, '4-3-3 DM Wide');
  assert.ok(arsenal?.managerNote);
  assert.equal(arsenal.managerNote.length, 160);
  assert.equal(arsenal.managerNote.includes('\n'), false);
  assert.ok(
    arsenal.managerNote.startsWith('Inverted RB shut down their left half-space after 60m sub.'),
  );

  assert.equal(liverpool?.managerNote, undefined);
  assert.equal(chelsea?.managerNote, undefined);
});

test('R949: isMatchOfTheSeason pin survives .fm save re-hydration alongside managerNote and omits false/unset flags', () => {
  const pinnedExisting = logEntry({
    id: 'match-mots-1',
    date: '16/05/2027',
    opponent: 'Arsenal',
    venue: 'A',
    result: 'W',
    score: '3 - 2',
    managerNote: 'Switched to 4-2-3-1 at 65m and stole the winner.',
    isMatchOfTheSeason: true,
  });
  const unpinnedExisting = logEntry({
    id: 'match-mots-2',
    date: '23/05/2027',
    opponent: 'Chelsea',
    venue: 'H',
    result: 'D',
    score: '1 - 1',
    isMatchOfTheSeason: false,
  });

  const { matches } = buildMatchLog({
    decoded: decodedWith([
      played({
        dateIso: '2027-05-16',
        dateDmy: '16/05/2027',
        opponent: 'Arsenal',
        venue: 'A',
        result: 'W',
        score: '3 - 2',
      }),
      played({
        dateIso: '2027-05-23',
        dateDmy: '23/05/2027',
        opponent: 'Chelsea',
        venue: 'H',
        result: 'D',
        score: '1 - 1',
      }),
    ]),
    currentMatches: [pinnedExisting, unpinnedExisting],
  });

  const arsenal = matches.find((m) => m.opponent === 'Arsenal');
  const chelsea = matches.find((m) => m.opponent === 'Chelsea');
  assert.equal(arsenal?.isMatchOfTheSeason, true);
  assert.equal(arsenal?.managerNote, 'Switched to 4-2-3-1 at 65m and stole the winner.');
  assert.equal(chelsea?.isMatchOfTheSeason, undefined);
  assert.equal(Object.hasOwn(chelsea ?? {}, 'isMatchOfTheSeason'), false);
});
