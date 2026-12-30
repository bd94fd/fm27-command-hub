import assert from 'node:assert/strict';
import test from 'node:test';
import { clampPlayerAttributesRecord, mergeSquadWithSave } from './hydratePlayerMerge.ts';
import { buildAvailabilityIndex } from './hydrateAvailability.ts';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import type { PlayerRecord } from '../types/fm27';

const savePlayer = (uid: number, name: string, extra: Record<string, unknown> = {}) =>
  ({
    uid,
    name,
    ca: 110,
    pa: 140,
    abilityStars: 3.5,
    potentialStars: 4,
    position: 'CM',
    age: 24,
    nation: 'Belgium',
    wagePw: 400,
    expires: '30 Jun 2028',
    minutes: 1200,
    apps: '15',
    rating: 7.1,
    goals: 3,
    assists: 2,
    attributes: { passing: 13, tackling: 11, pace: 12 },
    teamSlot: 0,
    ...extra,
  }) as never;

const squadPlayer = (uid: number, name: string, extra: Partial<PlayerRecord> = {}) =>
  ({
    id: `fm-uid-${uid}`,
    uid,
    number: 0,
    name,
    position: 'CM',
    secondaryPositions: [],
    apps: '10',
    minutes: 800,
    rating: 6.9,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.2,
    assists: 1,
    xA: 1,
    xAPer90: 0.1,
    drbPer90: 0.5,
    prPassesPer90: 3,
    hdrPct: 50,
    intPer90: 1.2,
    tckPct: 60,
    personality: 'Balanced',
    age: 23,
    ability: 3,
    potential: 3.5,
    condition: 90,
    sharpness: 85,
    leftFoot: 10,
    rightFoot: 15,
    preferredFoot: 'Right',
    heightCm: 180,
    positionRatings: null,
    expires: '30 Jun 2027',
    nation: 'Belgium',
    wagePw: 350,
    marketValue: 100000,
    morale: 'Good',
    status: 'Rotation',
    teamSlot: 0,
    squadUnit: 'First Team',
    onLoan: false,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 13,
      jumpingReach: 10,
      determination: 12,
      passing: 13,
      finishing: 9,
      tackling: 11,
      firstTouch: 12,
      decisions: 12,
      workRate: 13,
      offTheBall: 11,
    },
    traits: [],
    scoutBadges: [],
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: 'Baseline note',
    ...extra,
  }) as unknown as PlayerRecord;

const decodedWith = (players: unknown[], extra: Record<string, unknown> = {}) =>
  ({
    meta: { fmsaveVersion: '0.6.2', game: 'FM27', build: 1875, fastSync: false },
    players,
    playedMatches: [],
    activeSuspensions: [],
    activeInjuries: [],
    ...extra,
  }) as unknown as DecodedFmSavePayload;

const merge = (decoded: DecodedFmSavePayload, squad: PlayerRecord[]) =>
  mergeSquadWithSave({
    decoded,
    currentSquad: squad,
    availability: buildAvailabilityIndex(decoded),
  });

test('a matching uid updates the numbers and records what changed', () => {
  const result = merge(decodedWith([savePlayer(101, 'René Vanden Borre')]), [
    squadPlayer(101, 'René Vanden Borre'),
  ]);
  const p = result.squad[0];
  assert.equal(p.minutes, 1200);
  assert.equal(p.goals, 3);
  assert.equal(p.wagePw, 400);
  assert.equal(p.uid, 101);
  assert.deepEqual(result.changedPlayers[0].changes.slice(0, 3), [
    'Mins 800→1200',
    'Rating 6.9→7.1',
    'Goals 2→3',
  ]);
  assert.equal(result.removedPlayers.length, 0);
});

test('a legacy record without a positive uid matches an unambiguous normalised full name and binds the save uid', () => {
  const result = merge(decodedWith([savePlayer(202, 'Tom Peeters')]), [
    squadPlayer(0, '  tom   peeters ', { id: 'legacy-tom', uid: undefined }),
  ]);
  assert.equal(result.squad.length, 1);
  assert.equal(result.squad[0].uid, 202);
  assert.equal(result.squad[0].minutes, 1200);
  assert.equal(result.changedPlayers.length, 1);
  assert.equal(result.removedPlayers.length, 0);
});

test('a squad player the save no longer lists is removed once the save looks like a full squad', () => {
  const players = Array.from({ length: 10 }, (_, i) => savePlayer(500 + i, `Player ${i}`));
  const result = merge(decodedWith(players), [
    squadPlayer(1, 'Departed One'),
    squadPlayer(500, 'Player 0'),
  ]);
  assert.deepEqual(
    result.removedPlayers.map((p) => p.name),
    ['Departed One'],
  );
  assert.equal(result.squad.length, 10);
});

test('a short save keeps the squad instead of wiping it', () => {
  const result = merge(decodedWith([savePlayer(101, 'René Vanden Borre')]), [
    squadPlayer(101, 'René Vanden Borre'),
    squadPlayer(102, 'Unlisted Player'),
  ]);
  assert.equal(result.removedPlayers.length, 0);
  assert.equal(result.squad.length, 2);
});

test('a save player who matches nothing arrives as a new signing, once', () => {
  const result = merge(
    decodedWith([
      savePlayer(505, 'New Signing', {
        minutes: 0,
        apps: '0',
        rating: null,
        age: 19,
        abilityStars: 1.5,
        potentialStars: 2,
      }),
    ]),
    [],
  );
  assert.equal(result.squad.length, 1);
  assert.equal(result.squad[0].name, 'New Signing');
  assert.equal(result.squad[0].status, 'Youth');
  assert.match(result.changedPlayers[0].changes[0], /Added from \.fm save/);
});

test('a second save player with the same name is added rather than merged twice', () => {
  const result = merge(
    decodedWith([savePlayer(101, 'Tom Peeters'), savePlayer(102, 'Tom Peeters')]),
    [squadPlayer(101, 'Tom Peeters')],
  );
  assert.equal(result.squad.length, 2);
  assert.deepEqual(
    result.squad.map((p) => p.uid),
    [101, 102],
  );
});

test('an injured player is marked injured even when the save promises him minutes', () => {
  const decoded = decodedWith(
    [savePlayer(404, 'Jelle Maes', { contractDetails: { promisedPlayingTime: 'Star Player' } })],
    {
      activeInjuries: [{ playerUid: 404, playerName: 'Jelle Maes' }],
    },
  );
  const result = merge(decoded, [squadPlayer(404, 'Jelle Maes')]);
  assert.equal(result.squad[0].status, 'Injured');
});

test('a live ban is attached, and a cleared one is removed', () => {
  const banned = merge(
    decodedWith([
      savePlayer(101, 'René Vanden Borre', {
        activeSuspensions: [
          {
            playerUid: 101,
            playerName: 'René Vanden Borre',
            competitionName: 'Jupiler Pro League',
            matchesRemaining: 2,
            scope: 'league',
            reason: 'Red card',
          },
        ],
      }),
    ]),
    [squadPlayer(101, 'René Vanden Borre')],
  );
  assert.equal(banned.squad[0].activeSuspensions?.length, 1);

  const cleared = merge(decodedWith([savePlayer(101, 'René Vanden Borre')]), [
    squadPlayer(101, 'René Vanden Borre', {
      activeSuspensions: [
        {
          playerUid: 101,
          playerName: 'René Vanden Borre',
          competitionName: 'Jupiler Pro League',
          matchesRemaining: 0,
          scope: 'league',
          reason: 'Red card',
        },
      ],
    }),
  ]);
  assert.deepEqual(cleared.squad[0].activeSuspensions, []);
});

test('a legacy CA/PA tag in the notes is stripped on every merge', () => {
  const result = merge(decodedWith([savePlayer(101, 'René Vanden Borre')]), [
    squadPlayer(101, 'René Vanden Borre', { notes: 'Good engine [FM Save CA 120/PA 150 hidden]' }),
  ]);
  assert.equal(result.squad[0].notes, 'Good engine');
});

test('season stats label the source, and a save without them falls back to recent matches', () => {
  const withStats = merge(decodedWith([savePlayer(101, 'René Vanden Borre')]), [
    squadPlayer(101, 'René Vanden Borre'),
  ]);
  assert.equal(withStats.squad[0].statsSource, 'Season Stats');

  const withoutStats = merge(
    decodedWith(
      [
        savePlayer(101, 'René Vanden Borre', {
          minutes: 0,
          apps: '0',
          rating: null,
          goals: 0,
          assists: 0,
        }),
      ],
      {
        playedMatches: [
          { dateIso: '2027-02-08', dateDmy: '8 Feb 2027', opponent: 'Club Brugge', venue: 'H' },
        ],
        playerMatchStats: { 101: [{ rating: 7.4 }, { rating: 7.8 }] },
      },
    ),
    [squadPlayer(101, 'René Vanden Borre')],
  );
  assert.equal(withoutStats.squad[0].statsSource, 'From Recent Matches');
  assert.equal(withoutStats.squad[0].apps, '2');
  assert.equal(withoutStats.squad[0].rating, 7.6);
});

test('a promised playing time overrides the status, and the save team slot sets the squad unit', () => {
  const result = merge(
    decodedWith([
      savePlayer(101, 'René Vanden Borre', {
        contractDetails: { promisedPlayingTime: 'Star Player' },
        teamSlot: 2,
      }),
    ]),
    [squadPlayer(101, 'René Vanden Borre')],
  );
  assert.equal(result.squad[0].status, 'Starter');
  assert.equal(result.squad[0].squadUnit, 'U21');
});

test('an empty squad and an empty save produce an empty result', () => {
  const result = merge(decodedWith([]), []);
  assert.deepEqual(result, { squad: [], changedPlayers: [], removedPlayers: [] });
});

test('R255: preseason rollover resets prior-season stats and form while refreshing profile, roles, zero wage, injury recovery, and preserving notes', () => {
  const existing = squadPlayer(101, 'René Vanden Borre', {
    ability: 2.5,
    potential: 3.0,
    position: 'CM',
    number: 8,
    nation: 'Belgium',
    wagePw: 12000,
    minutes: 2100,
    apps: '25',
    rating: 7.32,
    drbPer90: 1.4,
    prPassesPer90: 5.2,
    hdrPct: 64,
    intPer90: 1.9,
    tckPct: 78,
    last5Ratings: [{ date: '2026-05-01', rating: 7.4, goals: 1, assists: 0, opponent: 'Genk' }],
    last5Form: { recentRatings: [7.4], averageRating: 7.4, trend: 'stable' },
    statsSource: 'Season Stats',
    status: 'Injured',
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: 'Manual tactical note',
  });

  const rolloverSave = decodedWith(
    [
      savePlayer(101, 'René Vanden Borre', {
        abilityStars: 4.0,
        potentialStars: 4.5,
        position: 'CB',
        shirtNumber: 4,
        nation: 'Netherlands',
        wagePw: 0,
        minutes: 0,
        apps: '0',
        rating: null,
        goals: 0,
        assists: 0,
        drbPer90: 0,
        prPassesPer90: 0,
        hdrPct: 0,
        intPer90: 0,
        tckPct: 0,
        attributes: { passing: 13, firstTouch: 12, pace: 13, decisions: 12 },
        positionRatings: { DC: 20 },
      }),
    ],
    {
      playedMatches: [],
      leagueStanding: { played: 0 },
      activeInjuries: [],
    },
  );

  const result = merge(rolloverSave, [existing]);
  const updated = result.squad[0];

  assert.equal(updated.rating, null);
  assert.equal(updated.apps, '0');
  assert.equal(updated.minutes, 0);
  assert.equal(updated.drbPer90, 0);
  assert.equal(updated.prPassesPer90, 0);
  assert.equal(updated.hdrPct, 0);
  assert.equal(updated.intPer90, 0);
  assert.equal(updated.tckPct, 0);
  assert.equal(updated.last5Ratings, undefined);
  assert.equal(updated.last5Form, undefined);
  assert.equal(updated.statsSource, undefined);

  assert.equal(updated.ability, 4.0);
  assert.equal(updated.potential, 4.5);
  assert.equal(updated.position, 'CB');
  assert.equal(updated.number, 4);
  assert.equal(updated.nation, 'Netherlands');
  assert.equal(updated.wagePw, 0);
  assert.equal(updated.ipRole, 'Ball-Playing Centre-Back');
  assert.equal(updated.oopRole, 'Covering Centre-Back');
  assert.equal(updated.status, 'Starter');
  assert.equal(updated.notes, 'Manual tactical note');
});

test('R255: Fast Sync fallback preserves recent match stats and ignores out-of-range shirt numbers', () => {
  const existing = squadPlayer(101, 'René Vanden Borre', {
    number: 14,
    drbPer90: 1.1,
    tckPct: 67,
    status: 'Injured',
    age: 20,
    ability: 2.0,
  });

  const fastSyncSave = decodedWith(
    [
      savePlayer(101, 'René Vanden Borre', {
        abilityStars: 2.0,
        potentialStars: 3.0,
        shirtNumber: 120,
        age: 20,
        minutes: 0,
        apps: '0',
        rating: null,
        goals: 0,
        assists: 0,
        drbPer90: 0,
        tckPct: 0,
      }),
    ],
    {
      meta: { fmsaveVersion: '0.6.2', game: 'FM27', build: 1875, fastSync: true },
      playedMatches: [],
      playerMatchStats: { 101: [{ rating: 7.5, minutes: 90, goals: 1, assists: 0 }] },
      activeInjuries: [],
    },
  );

  const result = merge(fastSyncSave, [existing]);
  const updated = result.squad[0];

  assert.equal(updated.statsSource, 'From Recent Matches');
  assert.equal(updated.rating, 7.5);
  assert.equal(updated.minutes, 90);
  assert.equal(updated.drbPer90, 1.1);
  assert.equal(updated.tckPct, 67);
  assert.equal(updated.number, 14);
  assert.equal(updated.status, 'Rotation');
});

test('R255: recovered injured youth player without promisedPlayingTime falls back to Youth status', () => {
  const existing = squadPlayer(101, 'Young Prospect', {
    status: 'Injured',
    age: 19,
    ability: 2.0,
    minutes: 0,
  });

  const result = merge(
    decodedWith(
      [
        savePlayer(101, 'Young Prospect', {
          age: 19,
          abilityStars: 2.0,
          potentialStars: 3.5,
          minutes: 0,
          apps: '0',
          rating: null,
          goals: 0,
          assists: 0,
        }),
      ],
      { activeInjuries: [] },
    ),
    [existing],
  );

  assert.equal(result.squad[0].status, 'Youth');
});

test('R398: selling one sibling while another stays removes the departed sibling without duplicating UIDs', () => {
  const filler = Array.from({ length: 9 }, (_, i) => savePlayer(500 + i, `Squad Player ${i}`));
  const decoded = decodedWith([savePlayer(2002, 'Theo Hernandez', { wagePw: 950 }), ...filler]);
  const result = merge(decoded, [
    squadPlayer(1001, 'Lucas Hernandez', { wagePw: 800 }),
    squadPlayer(2002, 'Theo Hernandez', { wagePw: 700 }),
  ]);

  assert.deepEqual(
    result.removedPlayers.map((p) => ({ uid: p.uid, name: p.name })),
    [{ uid: 1001, name: 'Lucas Hernandez' }],
  );
  const theoRows = result.squad.filter((p) => p.uid === 2002);
  assert.equal(theoRows.length, 1);
  assert.equal(theoRows[0].name, 'Theo Hernandez');
  assert.equal(theoRows[0].wagePw, 950);
  const uniqueUids = new Set(result.squad.map((p) => p.uid));
  assert.equal(uniqueUids.size, result.squad.length);
});

test('R398: selling a player and signing a new player with the same surname removes the departed player and adds the signing', () => {
  const filler = Array.from({ length: 9 }, (_, i) => savePlayer(600 + i, `Squad Player ${i}`));
  const decoded = decodedWith([
    savePlayer(3003, 'Theo Hernandez', { age: 21, wagePw: 1200 }),
    ...filler,
  ]);
  const result = merge(decoded, [
    squadPlayer(1001, 'Lucas Hernandez', { age: 29, wagePw: 850 }),
    squadPlayer(600, 'Squad Player 0'),
  ]);

  assert.deepEqual(
    result.removedPlayers.map((p) => ({ uid: p.uid, name: p.name })),
    [{ uid: 1001, name: 'Lucas Hernandez' }],
  );
  const newSigning = result.squad.find((p) => p.uid === 3003);
  assert.ok(newSigning);
  assert.equal(newSigning.name, 'Theo Hernandez');
  assert.equal(newSigning.age, 21);
  assert.equal(newSigning.wagePw, 1200);
});

test('R398: on a short save, a positive-UID player absent from the save stays untouched instead of matching a shared-surname signing', () => {
  const result = merge(decodedWith([savePlayer(3003, 'Theo Hernandez', { age: 21 })]), [
    squadPlayer(1001, 'Lucas Hernandez', { age: 29 }),
  ]);

  assert.equal(result.removedPlayers.length, 0);
  assert.deepEqual(
    result.squad.map((p) => ({ uid: p.uid, name: p.name })),
    [
      { uid: 1001, name: 'Lucas Hernandez' },
      { uid: 3003, name: 'Theo Hernandez' },
    ],
  );
});

test('R398: UID-less legacy matching skips ambiguous duplicate namesakes and resolves once Pass 1 disambiguates', () => {
  const filler = Array.from({ length: 8 }, (_, i) => savePlayer(700 + i, `Squad Player ${i}`));
  const decoded = decodedWith([
    savePlayer(1001, 'João Silva', { age: 25 }),
    savePlayer(2002, 'João Silva', { age: 20 }),
    ...filler,
  ]);

  // Ambiguous: two unmatched save players share "João Silva"
  const ambiguous = merge(decoded, [
    squadPlayer(0, 'João Silva', { id: 'legacy-joao', uid: undefined }),
  ]);
  assert.deepEqual(
    ambiguous.removedPlayers.map((p) => p.id),
    ['legacy-joao'],
  );
  assert.deepEqual(
    ambiguous.squad.filter((p) => p.name === 'João Silva').map((p) => p.uid),
    [1001, 2002],
  );

  // Disambiguated: Pass 1 claims UID 1001, leaving only UID 2002 for Pass 2
  const disambiguated = merge(decoded, [
    squadPlayer(0, 'João Silva', { id: 'legacy-joao', uid: undefined, notes: 'Legacy note' }),
    squadPlayer(1001, 'João Silva', { notes: 'Senior note' }),
  ]);
  assert.equal(disambiguated.removedPlayers.length, 0);
  const byUid = new Map(disambiguated.squad.map((p) => [p.uid, p]));
  assert.equal(byUid.get(1001)?.notes, 'Senior note');
  assert.equal(byUid.get(2002)?.notes, 'Legacy note');
});

test('R398: duplicate positive-UID entries in currentSquad never claim the same save player twice', () => {
  const filler = Array.from({ length: 9 }, (_, i) => savePlayer(800 + i, `Squad Player ${i}`));
  const decoded = decodedWith([savePlayer(2002, 'Theo Hernandez'), ...filler]);
  const result = merge(decoded, [
    squadPlayer(2002, 'Theo Hernandez', { notes: 'First copy' }),
    squadPlayer(2002, 'Theo Hernandez', { id: 'dup-2002', notes: 'Duplicate copy' }),
  ]);

  assert.equal(result.squad.filter((p) => p.uid === 2002).length, 1);
  assert.equal(result.squad.find((p) => p.uid === 2002)?.notes, 'First copy');
  assert.deepEqual(
    result.removedPlayers.map((p) => p.notes),
    ['Duplicate copy'],
  );
});

test('R398: injury on one UID-bearing namesake does not mark healthy teammate with the same name as Injured', () => {
  const decoded = decodedWith(
    [
      savePlayer(1001, 'João Silva', { status: 'Starter' }),
      savePlayer(2002, 'João Silva', { status: 'Starter' }),
    ],
    {
      activeInjuries: [{ playerUid: 1001, playerName: 'João Silva' }],
    },
  );
  const result = merge(decoded, [
    squadPlayer(1001, 'João Silva', { status: 'Starter' }),
    squadPlayer(2002, 'João Silva', { status: 'Starter' }),
  ]);

  const injuredSilva = result.squad.find((p) => p.uid === 1001);
  const healthySilva = result.squad.find((p) => p.uid === 2002);
  assert.equal(injuredSilva?.status, 'Injured');
  assert.notEqual(healthySilva?.status, 'Injured');
});

test('R481: preseason rollover clears last5Ratings and last5Form for both existing and newly added save players', () => {
  const staleRatings = [
    { date: '2026-05-10', opponent: 'Club A', rating: 7.4, minutes: 90, goals: 1, assists: 0 },
    { date: '2026-05-17', opponent: 'Club B', rating: 7.1, minutes: 90, goals: 0, assists: 1 },
    { date: '2026-05-24', opponent: 'Club C', rating: 6.9, minutes: 90, goals: 0, assists: 0 },
  ];

  // Preseason rollover: no season stats, not fastSync, 0 played matches, 0 league standing played
  const preseasonDecoded = decodedWith(
    [
      savePlayer(101, 'Existing Veteran', {
        minutes: 0,
        apps: '0',
        rating: null,
        goals: 0,
        assists: 0,
        last5Ratings: staleRatings,
      }),
      savePlayer(202, 'Summer Signing', {
        minutes: 0,
        apps: '0',
        rating: null,
        goals: 0,
        assists: 0,
        last5Ratings: staleRatings,
      }),
    ],
    {
      playedMatches: [],
      leagueStanding: { played: 0 },
    },
  );

  const preseasonResult = merge(preseasonDecoded, [
    squadPlayer(101, 'Existing Veteran', {
      last5Ratings: staleRatings,
      last5Form: { recentRatings: [7.4, 7.1, 6.9], averageRating: 7.13, trend: 'stable' },
    }),
  ]);

  const existing = preseasonResult.squad.find((p) => p.uid === 101);
  const added = preseasonResult.squad.find((p) => p.uid === 202);
  assert.ok(existing);
  assert.ok(added);
  assert.equal(existing.last5Ratings, undefined);
  assert.equal(existing.last5Form, undefined);
  assert.equal(added.last5Ratings, undefined);
  assert.equal(added.last5Form, undefined);

  // When competitive matches have been played (allowRecentFallback = true), newly added players still retain recent ratings
  const activeSeasonDecoded = decodedWith(
    [
      savePlayer(202, 'Summer Signing', {
        minutes: 0,
        apps: '0',
        rating: null,
        goals: 0,
        assists: 0,
        last5Ratings: staleRatings,
      }),
    ],
    {
      leagueStanding: { played: 3 },
    },
  );
  const activeResult = merge(activeSeasonDecoded, []);
  const activeAdded = activeResult.squad.find((p) => p.uid === 202);
  assert.ok(activeAdded);
  assert.equal(activeAdded.last5Ratings?.length, 3);
  assert.ok(activeAdded.last5Form);
  assert.equal(activeAdded.last5Form.recentRatings.length, 3);
  assert.equal(activeAdded.statsSource, 'From Recent Matches');
});

test('R903: mergeSquadWithSave preserves valid ratings and contractExpiryMonths against 0, NaN, and Infinity sentinels', () => {
  const baseSquad = [
    squadPlayer(501, 'Rating Zero', { rating: 7.42, contractExpiryMonths: 24 }),
    squadPlayer(502, 'Rating NaN', { rating: 7.42, contractExpiryMonths: 24 }),
    squadPlayer(503, 'Rating Inf', { rating: 7.42, contractExpiryMonths: 24 }),
    squadPlayer(504, 'Rating Cleared', { rating: 7.42, contractExpiryMonths: 24 }),
    squadPlayer(505, 'Rating Updated', { rating: 7.42, contractExpiryMonths: 24 }),
  ];

  // Preseason rollover (!allowRecentFallback) so rating: null clears, while 0 / NaN / Infinity preserve 7.42
  const decoded = decodedWith(
    [
      savePlayer(501, 'Rating Zero', {
        minutes: 0,
        apps: '0',
        rating: 0,
        contractExpiryMonths: Number.NaN,
      }),
      savePlayer(502, 'Rating NaN', {
        minutes: 0,
        apps: '0',
        rating: Number.NaN,
        contractExpiryMonths: Number.POSITIVE_INFINITY,
      }),
      savePlayer(503, 'Rating Inf', {
        minutes: 0,
        apps: '0',
        rating: Number.POSITIVE_INFINITY,
        contractExpiryMonths: 0,
      }),
      savePlayer(504, 'Rating Cleared', {
        minutes: 0,
        apps: '0',
        rating: null,
        contractExpiryMonths: 18,
      }),
      savePlayer(505, 'Rating Updated', {
        minutes: 90,
        apps: '1',
        rating: 7.85,
        contractExpiryMonths: 12,
      }),
    ],
    {
      playedMatches: [],
      leagueStanding: { played: 0 },
    },
  );

  const result = merge(decoded, baseSquad);
  const byUid = new Map(result.squad.map((p) => [p.uid, p]));

  assert.equal(byUid.get(501)?.rating, 7.42);
  assert.equal(byUid.get(501)?.contractExpiryMonths, 24);

  assert.equal(byUid.get(502)?.rating, 7.42);
  assert.equal(byUid.get(502)?.contractExpiryMonths, 24);

  assert.equal(byUid.get(503)?.rating, 7.42);
  assert.equal(byUid.get(503)?.contractExpiryMonths, 0);

  assert.equal(byUid.get(504)?.rating, null);
  assert.equal(byUid.get(504)?.contractExpiryMonths, 18);

  assert.equal(byUid.get(505)?.rating, 7.85);
  assert.equal(byUid.get(505)?.contractExpiryMonths, 12);
});

test('clampPlayerAttributesRecord drops 0, negative, NaN, Infinity, and >20 sentinels instead of clamping them to 1 or 20', () => {
  const cleaned = clampPlayerAttributesRecord({
    pace: 0,
    passing: -1,
    finishing: Number.NaN,
    tackling: 255,
    stamina: Number.POSITIVE_INFINITY,
    dribbling: 21,
    decisions: 1,
    vision: 14.6,
    composure: 20,
  });

  assert.equal(cleaned.pace, undefined);
  assert.equal(cleaned.passing, undefined);
  assert.equal(cleaned.finishing, undefined);
  assert.equal(cleaned.tackling, undefined);
  assert.equal(cleaned.stamina, undefined);
  assert.equal(cleaned.dribbling, undefined);
  assert.equal(cleaned.decisions, 1);
  assert.equal(cleaned.vision, 15);
  assert.equal(cleaned.composure, 20);
});

test('mergeSquadWithSave preserves existing valid attributes and Left preferredFoot against sentinel values on matched players', () => {
  const existing = squadPlayer(601, 'Lefty Midfielder', {
    leftFoot: 18,
    rightFoot: 9,
    preferredFoot: 'Left',
    attributes: {
      pace: 14,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 10,
      determination: 14,
      passing: 15,
      finishing: 12,
      tackling: 11,
      firstTouch: 14,
      decisions: 13,
      workRate: 14,
      offTheBall: 12,
    },
  });

  const decoded = decodedWith([
    savePlayer(601, 'Lefty Midfielder', {
      leftFoot: 0,
      rightFoot: 0,
      preferredFoot: undefined,
      attributes: {
        pace: 0,
        passing: -1,
        finishing: Number.NaN,
        tackling: 255,
        stamina: Number.POSITIVE_INFINITY,
        firstTouch: 16,
      },
    }),
  ]);

  const result = merge(decoded, [existing]);
  const merged = result.squad[0];

  assert.equal(merged.attributes.pace, 14);
  assert.equal(merged.attributes.passing, 15);
  assert.equal(merged.attributes.finishing, 12);
  assert.equal(merged.attributes.tackling, 11);
  assert.equal(merged.attributes.stamina, 13);
  assert.equal(merged.attributes.firstTouch, 16);
  assert.equal(merged.leftFoot, 18);
  assert.equal(merged.rightFoot, 9);
  assert.equal(merged.preferredFoot, 'Left');
});

test('mergeSquadWithSave leaves sentinel attributes, 0/0 foot ratings, and negative wagePw unfabricated on new players', () => {
  const decoded = decodedWith([
    savePlayer(701, 'Sentinel New Signing', {
      leftFoot: 0,
      rightFoot: 0,
      preferredFoot: undefined,
      wagePw: -1,
      attributes: {
        pace: 0,
        passing: -1,
        finishing: Number.NaN,
        tackling: 255,
        stamina: 14,
      },
    }),
    savePlayer(702, 'Zero Wage Prospect', {
      leftFoot: 17,
      rightFoot: 8,
      preferredFoot: undefined,
      wagePw: 0,
      attributes: { pace: 13 },
    }),
  ]);

  const result = merge(decoded, []);
  const sentinel = result.squad.find((p) => p.uid === 701);
  const valid = result.squad.find((p) => p.uid === 702);

  assert.ok(sentinel);
  assert.equal(sentinel.attributes.pace, undefined);
  assert.equal(sentinel.attributes.passing, undefined);
  assert.equal(sentinel.attributes.finishing, undefined);
  assert.equal(sentinel.attributes.tackling, undefined);
  assert.equal(sentinel.attributes.stamina, 14);
  assert.equal(sentinel.leftFoot, undefined);
  assert.equal(sentinel.rightFoot, undefined);
  assert.equal(sentinel.preferredFoot, undefined);
  assert.ok(Number.isNaN(sentinel.wagePw));

  assert.ok(valid);
  assert.equal(valid.leftFoot, 17);
  assert.equal(valid.rightFoot, 8);
  assert.equal(valid.preferredFoot, 'Left');
  assert.equal(valid.wagePw, 0);
});
