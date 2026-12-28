import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseAnalystChatResponse,
  parseJourneyBriefingResponse,
  parseMatchDebriefResponse,
  sanitizeAnalystPlayerUpdate,
} from './analystResponse.ts';

const validPayload = {
  screenDetected: 'Squad',
  inGameDate: '11/08/2027',
  analysisMarkdown: '### Verdict\nHold the shape.',
  immediateClicks: ['Open Tactics', '', 42],
  followUpQuestions: ['Who rotates?'],
  isMatchResult: true,
  chronicleTitle: 'Window opens',
  chronicleOutcomeMetric: 'Squad audited',
  sourceCitations: ['Squad tab'],
  matchFields: {
    competition: 'Friendly',
    opponent: 'KVC Wilrijk',
    venue: 'H',
    result: 'W',
    score: '3-1',
    xGFor: 2.4,
    xGAgainst: 0.8,
    possession: 58,
    passCompletion: 84,
    shotsFor: '14',
    shotsAgainst: '6',
    cccFor: 4,
    cccAgainst: 1,
    goalTimeline: "12' Nathan",
    potm: 'Nathan',
    defensiveWatchpoints: 'Rest defence',
    tacticalAudit: 'Playbook v2.0',
  },
  playerUpdates: [
    {
      name: 'Nathan Kaninda',
      notes: 'Scored the opener',
      ipRole: 'Inside Forward',
      oopRole: 'Press',
      status: 'Starter',
      condition: 96,
      rating: 7.8,
      goalsAdded: 1,
      assistsAdded: 0,
      minutesAdded: 90,
    },
  ],
};

test('parseAnalystChatResponse keeps a response that matches the schema', () => {
  const parsed = parseAnalystChatResponse(validPayload);

  assert.equal(parsed.screenDetected, 'Squad');
  assert.equal(parsed.inGameDate, '11/08/2027');
  assert.equal(parsed.analysisMarkdown, '### Verdict\nHold the shape.');
  assert.deepEqual(parsed.immediateClicks, ['Open Tactics']);
  assert.deepEqual(parsed.followUpQuestions, ['Who rotates?']);
  assert.equal(parsed.isMatchResult, true);
  assert.deepEqual(parsed.sourceCitations, ['Squad tab']);
  assert.equal(parsed.matchFields?.opponent, 'KVC Wilrijk');
  assert.equal(parsed.matchFields?.venue, 'H');
  assert.equal(parsed.matchFields?.result, 'W');
  assert.equal(parsed.matchFields?.xGFor, 2.4);
  assert.equal(parsed.playerUpdates.length, 1);
  assert.deepEqual(parsed.playerUpdates[0], {
    name: 'Nathan Kaninda',
    notes: 'Scored the opener',
    ipRole: 'Inside Forward',
    oopRole: 'Press',
    status: 'Starter',
    condition: 96,
    rating: 7.8,
    goalsAdded: 1,
    assistsAdded: 0,
    minutesAdded: 90,
  });
  assert.deepEqual(parsed.issues, []);
});

test('parseAnalystChatResponse survives a response that is not an object', () => {
  for (const raw of [null, undefined, 'text', 42, [1, 2, 3]]) {
    const parsed = parseAnalystChatResponse(raw);
    assert.equal(parsed.analysisMarkdown, '');
    assert.equal(parsed.isMatchResult, false);
    assert.equal(parsed.matchFields, null);
    assert.deepEqual(parsed.playerUpdates, []);
    assert.equal(parsed.issues.length, 1);
  }
});

test('parseAnalystChatResponse drops player updates the model got wrong', () => {
  const parsed = parseAnalystChatResponse({
    playerUpdates: [
      { name: 'Good Player', notes: 'Fine' },
      { name: '', notes: 'No name' },
      { notes: 'No name at all' },
      { name: 'No Notes' },
      'not an object',
      null,
    ],
  });

  assert.deepEqual(
    parsed.playerUpdates.map((u) => u.name),
    ['Good Player'],
  );
  assert.ok(parsed.issues.some((issue) => issue.includes('dropped 5 player updates')));
});

test('parseAnalystChatResponse clamps condition and refuses invented statuses', () => {
  const parsed = parseAnalystChatResponse({
    playerUpdates: [
      { name: 'A', notes: 'x', condition: 250, status: 'Legend' },
      { name: 'B', notes: 'x', condition: -4, status: 'injured' },
      { name: 'C', notes: 'x', condition: Number.NaN, status: 'Rotation' },
      { name: 'D', notes: 'x', goalsAdded: -3, minutesAdded: 90.6 },
    ],
  });

  const [a, b, c, d] = parsed.playerUpdates;
  assert.equal(a.condition, 100);
  assert.equal(a.status, undefined);
  assert.equal(b.condition, 1);
  assert.equal(b.status, 'Injured');
  assert.equal(c.condition, undefined);
  assert.equal(c.status, 'Rotation');
  assert.equal(d.goalsAdded, 0);
  assert.equal(d.minutesAdded, 91);
});

test('parseAnalystChatResponse refuses a match result with no opponent or score', () => {
  const noOpponent = parseAnalystChatResponse({
    isMatchResult: true,
    matchFields: { score: '2-1' },
  });
  assert.equal(noOpponent.matchFields, null);
  assert.equal(noOpponent.isMatchResult, false);
  assert.ok(noOpponent.issues.some((issue) => issue.includes('lacked an opponent')));

  const noScore = parseAnalystChatResponse({
    isMatchResult: true,
    matchFields: { opponent: 'KVC Wilrijk' },
  });
  assert.equal(noScore.matchFields, null);
  assert.equal(noScore.isMatchResult, false);

  const claimsMatchWithoutFields = parseAnalystChatResponse({ isMatchResult: true });
  assert.equal(claimsMatchWithoutFields.isMatchResult, false);
  assert.ok(
    claimsMatchWithoutFields.issues.some((issue) => issue.includes('no usable matchFields')),
  );
});

test('parseAnalystChatResponse normalises venue and result to the app vocabulary', () => {
  const parsed = parseAnalystChatResponse({
    isMatchResult: true,
    matchFields: { opponent: 'X', score: '1-0', venue: 'away', result: 'won' },
  });
  assert.equal(parsed.matchFields?.venue, 'A');
  assert.equal(parsed.matchFields?.result, 'W');
  assert.ok(
    parsed.issues.some((issue) => issue.includes('normalized matchFields venue "away" to "A"')),
  );
  assert.ok(
    parsed.issues.some((issue) => issue.includes('normalized matchFields result "won" to "W"')),
  );

  const home = parseAnalystChatResponse({
    isMatchResult: true,
    matchFields: { opponent: 'X', score: '1-0', venue: 'h', result: 'l' },
  });
  assert.equal(home.matchFields?.venue, 'H');
  assert.equal(home.matchFields?.result, 'L');
});

test('parseAnalystChatResponse leaves missing optional numbers empty, never zero', () => {
  const parsed = parseAnalystChatResponse({
    isMatchResult: true,
    matchFields: {
      opponent: 'X',
      score: '1-0',
      venue: 'H',
      result: 'W',
      xGFor: 'lots',
      possession: null,
    },
  });
  assert.equal(parsed.matchFields?.xGFor, null);
  assert.equal(parsed.matchFields?.possession, null);
  assert.equal(parsed.matchFields?.competition, null);
  assert.equal(parsed.matchFields?.potm, null);
});

test('parseAnalystChatResponse reports a non-array playerUpdates instead of throwing', () => {
  const parsed = parseAnalystChatResponse({ playerUpdates: 'Nathan scored' });
  assert.deepEqual(parsed.playerUpdates, []);
  assert.ok(parsed.issues.some((issue) => issue.includes('playerUpdates was not an array')));
});

test('R279: parseAnalystChatResponse strips retired FM24 ipRole/oopRole, records issues, and keeps valid fields', () => {
  const parsed = parseAnalystChatResponse({
    analysisMarkdown: 'Adjust midfield spacing.',
    playerUpdates: [
      {
        name: 'Nathan Karinda',
        notes: 'Keep pushing into the half-space',
        ipRole: '  Mezzala (Attack)  ',
        oopRole: 'Tracking Winger',
        status: 'Starter',
        condition: 91,
        rating: 7.5,
      },
      {
        name: 'Bram Peeters',
        notes: 'Anchor rest defence',
        ipRole: 'Deep-Lying Playmaker',
        oopRole: 'segundo volante',
        condition: 88,
      },
    ],
  });

  assert.equal(parsed.playerUpdates.length, 2);

  const [karinda, peeters] = parsed.playerUpdates;
  assert.equal(karinda.ipRole, undefined);
  assert.equal(karinda.oopRole, 'Tracking Winger');
  assert.equal(karinda.status, 'Starter');
  assert.equal(karinda.condition, 91);
  assert.equal(karinda.rating, 7.5);
  assert.equal(karinda.notes, 'Keep pushing into the half-space');

  assert.equal(peeters.ipRole, 'Deep-Lying Playmaker');
  assert.equal(peeters.oopRole, undefined);
  assert.equal(peeters.condition, 88);
  assert.equal(peeters.notes, 'Anchor rest defence');

  assert.ok(parsed.issues.some((issue) => issue.includes('Mezzala (Attack)')));
  assert.ok(parsed.issues.some((issue) => issue.includes('segundo volante')));
});

test('R444: parseAnalystChatResponse drops swapped OOP-only ipRole and IP-only oopRole while allowing shared roles and shorthands', () => {
  const parsed = parseAnalystChatResponse({
    analysisMarkdown: 'Adjust dual-phase roles.',
    playerUpdates: [
      {
        name: 'Nathan Kaninda',
        notes: 'Swapped phase roles should be dropped',
        ipRole: 'Tracking Winger',
        oopRole: 'Inside Forward',
      },
      {
        name: 'Bram Peeters',
        notes: 'Valid shared role and shorthand should pass',
        ipRole: 'Winger',
        oopRole: 'Press',
      },
    ],
  });

  assert.equal(parsed.playerUpdates.length, 2);
  const [kaninda, peeters] = parsed.playerUpdates;
  assert.equal(kaninda.ipRole, undefined);
  assert.equal(kaninda.oopRole, undefined);
  assert.equal(peeters.ipRole, 'Winger');
  assert.equal(peeters.oopRole, 'Press');

  assert.ok(parsed.issues.some((issue) => issue.includes('OOP-only ipRole "Tracking Winger"')));
  assert.ok(parsed.issues.some((issue) => issue.includes('IP-only oopRole "Inside Forward"')));
});

test('R492: parseAnalystChatResponse drops Ball-Playing Defender and unhyphenated retired FM24 role variants into issues', () => {
  const parsed = parseAnalystChatResponse({
    analysisMarkdown: 'Updated backline roles.',
    playerUpdates: [
      {
        name: 'Liam De Vos',
        notes: 'Centre-back role update',
        ipRole: 'Ball-Playing Defender',
        oopRole: 'Inverted Wing Back',
      },
    ],
  });

  assert.equal(parsed.playerUpdates.length, 1);
  assert.equal(parsed.playerUpdates[0].ipRole, undefined);
  assert.equal(parsed.playerUpdates[0].oopRole, undefined);
  assert.ok(
    parsed.issues.some((issue) =>
      issue.includes('dropped retired FM24 ipRole "Ball-Playing Defender"'),
    ),
  );
  assert.ok(
    parsed.issues.some((issue) =>
      issue.includes('dropped retired FM24 oopRole "Inverted Wing Back"'),
    ),
  );
});

test('R608: drops legacy FM24 duty roles and dash-suffixed phase swaps while preserving valid sibling fields', () => {
  const parsed = parseAnalystChatResponse({
    analysisMarkdown: 'Updated wing-back and wide roles.',
    playerUpdates: [
      {
        name: 'Nathan Kaninda',
        notes: 'Keep width in build-up',
        ipRole: 'Inside Wing-Back (Support)',
        oopRole: 'Holding Wing-Back',
        status: 'Starter',
        condition: 94,
        rating: 7.4,
      },
      {
        name: 'Bram Peeters',
        notes: 'Drop legacy duty on OOP only',
        ipRole: 'Inside Forward',
        oopRole: 'Holding Wing-Back - Defend',
        goalsAdded: 1,
      },
      {
        name: 'Liam De Vos',
        notes: 'Dash-suffixed phase swaps should be dropped',
        ipRole: 'Tracking Winger - IP',
        oopRole: 'Inside Forward - OOP',
        condition: 89,
      },
    ],
  });

  assert.equal(parsed.playerUpdates.length, 3);
  const [kaninda, peeters, deVos] = parsed.playerUpdates;

  assert.equal(kaninda.ipRole, undefined);
  assert.equal(kaninda.oopRole, 'Holding Wing-Back');
  assert.equal(kaninda.status, 'Starter');
  assert.equal(kaninda.condition, 94);
  assert.equal(kaninda.rating, 7.4);

  assert.equal(peeters.ipRole, 'Inside Forward');
  assert.equal(peeters.oopRole, undefined);
  assert.equal(peeters.goalsAdded, 1);

  assert.equal(deVos.ipRole, undefined);
  assert.equal(deVos.oopRole, undefined);
  assert.equal(deVos.condition, 89);

  assert.ok(
    parsed.issues.some((issue) =>
      issue.includes(
        'dropped legacy FM24 duty ipRole "Inside Wing-Back (Support)" for Nathan Kaninda',
      ),
    ),
  );
  assert.ok(
    parsed.issues.some((issue) =>
      issue.includes(
        'dropped legacy FM24 duty oopRole "Holding Wing-Back - Defend" for Bram Peeters',
      ),
    ),
  );
  assert.ok(
    parsed.issues.some((issue) =>
      issue.includes('dropped OOP-only ipRole "Tracking Winger - IP" for Liam De Vos'),
    ),
  );
  assert.ok(
    parsed.issues.some((issue) =>
      issue.includes('dropped IP-only oopRole "Inside Forward - OOP" for Liam De Vos'),
    ),
  );
});

test('R608: normalizes full-word venue/result synonyms with repair notes and rejects unrecognized values', () => {
  const synonyms: Array<{
    venue: string;
    result: string;
    expectedVenue: 'H' | 'A';
    expectedResult: 'W' | 'D' | 'L';
  }> = [
    { venue: 'Home', result: 'Win', expectedVenue: 'H', expectedResult: 'W' },
    { venue: 'home', result: 'Won', expectedVenue: 'H', expectedResult: 'W' },
    { venue: 'Away', result: 'Draw', expectedVenue: 'A', expectedResult: 'D' },
    { venue: 'away', result: 'Drew', expectedVenue: 'A', expectedResult: 'D' },
    { venue: 'Away', result: 'Loss', expectedVenue: 'A', expectedResult: 'L' },
    { venue: 'Home', result: 'Lost', expectedVenue: 'H', expectedResult: 'L' },
  ];

  for (const sample of synonyms) {
    const parsed = parseAnalystChatResponse({
      analysisMarkdown: 'Match logged.',
      isMatchResult: true,
      matchFields: {
        opponent: 'KAA Gent',
        score: '2-1',
        venue: sample.venue,
        result: sample.result,
      },
    });
    assert.equal(parsed.isMatchResult, true);
    assert.equal(parsed.matchFields?.venue, sample.expectedVenue);
    assert.equal(parsed.matchFields?.result, sample.expectedResult);
    assert.ok(
      parsed.issues.some((issue) =>
        issue.includes(
          `normalized matchFields venue "${sample.venue}" to "${sample.expectedVenue}"`,
        ),
      ),
    );
    assert.ok(
      parsed.issues.some((issue) =>
        issue.includes(
          `normalized matchFields result "${sample.result}" to "${sample.expectedResult}"`,
        ),
      ),
    );
  }

  // Unrecognized venue or result must reject matchFields instead of silently coercing to A/D
  const badVenue = parseAnalystChatResponse({
    analysisMarkdown: 'Neutral cup final.',
    isMatchResult: true,
    matchFields: { opponent: 'Club Brugge', score: '1-0', venue: 'Neutral', result: 'W' },
  });
  assert.equal(badVenue.matchFields, null);
  assert.equal(badVenue.isMatchResult, false);
  assert.ok(badVenue.issues.some((issue) => issue.includes('unrecognized venue "Neutral"')));
  assert.ok(badVenue.issues.some((issue) => issue.includes('no usable matchFields')));

  const badResult = parseAnalystChatResponse({
    analysisMarkdown: 'Postponed fixture.',
    isMatchResult: true,
    matchFields: { opponent: 'Club Brugge', score: '0-0', venue: 'H', result: 'Postponed' },
  });
  assert.equal(badResult.matchFields, null);
  assert.equal(badResult.isMatchResult, false);
  assert.ok(badResult.issues.some((issue) => issue.includes('unrecognized result "Postponed"')));
  assert.ok(badResult.issues.some((issue) => issue.includes('no usable matchFields')));
});

test('R661: drops out-of-range rating, possession, passCompletion, xG, and CCC values while recording repair issues', () => {
  const parsed = parseAnalystChatResponse({
    analysisMarkdown: 'Match report logged.',
    isMatchResult: true,
    playerUpdates: [
      {
        name: 'Nathan Kaninda',
        notes: 'Out-of-range high rating',
        rating: 145,
      },
      {
        name: 'Bram Peeters',
        notes: 'Out-of-range negative rating',
        rating: -0.5,
      },
      {
        name: 'Liam De Vos',
        notes: 'Valid boundary ratings',
        rating: 10,
      },
    ],
    matchFields: {
      opponent: 'KVC Wilrijk',
      score: '2 - 1',
      venue: 'H',
      result: 'W',
      xGFor: -2.5,
      xGAgainst: -0.1,
      possession: 150,
      passCompletion: -5,
      cccFor: -1,
      cccAgainst: -3,
    },
  });

  assert.equal(parsed.isMatchResult, true);
  assert.equal(parsed.playerUpdates[0].rating, undefined);
  assert.equal(parsed.playerUpdates[1].rating, undefined);
  assert.equal(parsed.playerUpdates[2].rating, 10);

  assert.equal(parsed.matchFields?.xGFor, null);
  assert.equal(parsed.matchFields?.xGAgainst, null);
  assert.equal(parsed.matchFields?.possession, null);
  assert.equal(parsed.matchFields?.passCompletion, null);
  assert.equal(parsed.matchFields?.cccFor, null);
  assert.equal(parsed.matchFields?.cccAgainst, null);

  assert.ok(parsed.issues.some((issue) => issue.includes('out-of-range rating 145')));
  assert.ok(parsed.issues.some((issue) => issue.includes('out-of-range rating -0.5')));
  assert.ok(parsed.issues.some((issue) => issue.includes('matchFields.xGFor (-2.5)')));
  assert.ok(parsed.issues.some((issue) => issue.includes('matchFields.xGAgainst (-0.1)')));
  assert.ok(parsed.issues.some((issue) => issue.includes('matchFields.possession (150)')));
  assert.ok(parsed.issues.some((issue) => issue.includes('matchFields.passCompletion (-5)')));
  assert.ok(parsed.issues.some((issue) => issue.includes('matchFields.cccFor (-1)')));
  assert.ok(parsed.issues.some((issue) => issue.includes('matchFields.cccAgainst (-3)')));
});

test('R690: parseAnalystChatResponse accepts omitted or null notes when another valid field is present while still dropping bare or invalid-only updates', () => {
  const parsed = parseAnalystChatResponse({
    playerUpdates: [
      { name: 'Kyle Striker', ipRole: 'Poacher', condition: 88 },
      {
        name: 'Null Note Midfielder',
        notes: null,
        oopRole: 'Pressing Central Midfielder',
        rating: 7.4,
      },
      { name: 'No Notes' },
      { name: 'Retired Duty Only', ipRole: 'Winger - Attack' },
      { name: 'Non-String Notes', notes: 123, condition: 90 },
    ],
  });

  assert.deepEqual(parsed.playerUpdates, [
    {
      name: 'Kyle Striker',
      notes: '',
      ipRole: 'Poacher',
      condition: 88,
    },
    {
      name: 'Null Note Midfielder',
      notes: '',
      oopRole: 'Pressing Central Midfielder',
      rating: 7.4,
    },
  ]);
  assert.ok(
    parsed.issues.some((issue) =>
      issue.includes('dropped legacy FM24 duty ipRole "Winger - Attack" for Retired Duty Only'),
    ),
  );
  assert.ok(parsed.issues.some((issue) => issue.includes('dropped 3 player updates')));
});

test('R741: parseMatchDebriefResponse validates and narrows valid, partial, empty, and malformed payloads', () => {
  const full = parseMatchDebriefResponse({
    headlineVerdict: '  Dominant win on xG  ',
    xgAndExecutionAudit: '  2.40 xG vs 0.65 xGA  ',
    primaryTacticalFlaws: ['Late transitions', '', 42, null],
    subOptimalRoleCombinations: ['Left flank spacing', '   ', 99],
    inGameAdjustmentRecommendations: ['Drop OOP line 1 notch', false],
    sourceCitations: ['Match Log', '', 12],
    accuracyWarnings: ['  Check OOP role  ', ''],
  });
  assert.deepEqual(full, {
    headlineVerdict: 'Dominant win on xG',
    xgAndExecutionAudit: '2.40 xG vs 0.65 xGA',
    primaryTacticalFlaws: ['Late transitions'],
    subOptimalRoleCombinations: ['Left flank spacing'],
    inGameAdjustmentRecommendations: ['Drop OOP line 1 notch'],
    sourceCitations: ['Match Log'],
    accuracyWarnings: ['Check OOP role'],
  });

  // Partial valid payload narrows missing/non-array optional fields safely
  const partial = parseMatchDebriefResponse({
    headlineVerdict: 'Tight away draw',
    xgAndExecutionAudit: 123,
    primaryTacticalFlaws: [],
    subOptimalRoleCombinations: 'not-an-array',
    inGameAdjustmentRecommendations: null,
  });
  assert.deepEqual(partial, {
    headlineVerdict: 'Tight away draw',
    xgAndExecutionAudit: '',
    primaryTacticalFlaws: [],
    subOptimalRoleCombinations: [],
    inGameAdjustmentRecommendations: [],
  });

  // Empty and malformed payloads return null
  for (const invalid of [
    null,
    undefined,
    'text',
    42,
    [],
    {},
    { headlineVerdict: '   ', primaryTacticalFlaws: [] },
    { headlineVerdict: 'Missing flaws array' },
    { headlineVerdict: 'Bad flaws type', primaryTacticalFlaws: 'flaw' },
  ]) {
    assert.equal(parseMatchDebriefResponse(invalid), null);
  }
});

test('R741: parseJourneyBriefingResponse validates nested, top-level, partial, empty, and malformed payloads', () => {
  const nested = parseJourneyBriefingResponse({
    briefing: {
      headline: '  Squad value surged across autumn  ',
      journeyArc: '  Steady climb into title contention.  ',
      whatImproved: ['Pressing efficiency', '', 7],
      whatWorsened: ['Wage drift', null],
      thingsToNote: ['Two contracts expire in 9 months'],
      tacticalEvolution: '  Shifted to Screening DM OOP.  ',
      governanceAndPromisesAudit: '  Board confidence steady.  ',
      priorityNextActions: ['Extend starting GK', 123],
      generatedAtIso: ' 2026-12-23T12:00:00.000Z ',
    },
    sourceCitations: ['Save History', ''],
    accuracyWarnings: ['  Minor note  '],
  });
  assert.deepEqual(nested, {
    headline: 'Squad value surged across autumn',
    journeyArc: 'Steady climb into title contention.',
    whatImproved: ['Pressing efficiency'],
    whatWorsened: ['Wage drift'],
    thingsToNote: ['Two contracts expire in 9 months'],
    tacticalEvolution: 'Shifted to Screening DM OOP.',
    governanceAndPromisesAudit: 'Board confidence steady.',
    priorityNextActions: ['Extend starting GK'],
    sourceCitations: ['Save History'],
    accuracyWarnings: ['Minor note'],
    generatedAtIso: '2026-12-23T12:00:00.000Z',
  });

  // Top-level payload (e.g. IndexedDB cached record) with partial/malformed secondary fields
  const topLevel = parseJourneyBriefingResponse({
    headline: 'Winter rebuild on track',
    journeyArc: 42,
    whatImproved: 'not-an-array',
    whatWorsened: null,
    thingsToNote: undefined,
    tacticalEvolution: null,
    governanceAndPromisesAudit: false,
    priorityNextActions: ['Sign backup left-back', ''],
  });
  assert.deepEqual(topLevel, {
    headline: 'Winter rebuild on track',
    journeyArc: '',
    whatImproved: [],
    whatWorsened: [],
    thingsToNote: [],
    tacticalEvolution: '',
    governanceAndPromisesAudit: '',
    priorityNextActions: ['Sign backup left-back'],
  });

  // Empty, whitespace-headline, and malformed payloads return null (including empty cached shells)
  for (const invalid of [
    null,
    undefined,
    'text',
    42,
    [],
    {},
    { headline: '' },
    { headline: '   ' },
    { briefing: null },
    { briefing: [] },
    { briefing: 'malformed' },
    { briefing: {} },
    { briefing: { headline: '   ', journeyArc: 'No headline' } },
  ]) {
    assert.equal(parseJourneyBriefingResponse(invalid), null);
  }
});

test('R742: parseAnalystChatResponse and sanitizeAnalystPlayerUpdate scrub raw CA/PA leaks across all user-visible text fields while preserving safe star ratings and attributes', async () => {
  const { sanitizeAnalystPlayerUpdate } = await import('./analystResponse.ts');

  const directUpdate = sanitizeAnalystPlayerUpdate({
    name: 'Nathan Kaninda',
    notes: 'Scouted at CA/PA of 145/175 (PA is ~175), rated 4/5 stars with Pa=14 and PA 85%.',
  });
  assert.ok(directUpdate);
  assert.equal(
    directUpdate.notes,
    'Scouted at [redacted] ([redacted]), rated 4/5 stars with Pa=14 and PA 85%.',
  );

  const parsed = parseAnalystChatResponse({
    screenDetected: 'Squad',
    inGameDate: '15/09/2027',
    analysisMarkdown:
      'Keep Nathan (CA ~145, Potential Ability around 175) — Current Ability: 4/5 stars, 3.5★.',
    immediateClicks: ['Check wingers (CA/PA ~138/165) vs 4/5★ starters'],
    followUpQuestions: ['Should we sell the striker with PA ≈ 175?'],
    isMatchResult: true,
    chronicleTitle: 'Big win despite CA/PA is 130/155 gap',
    chronicleOutcomeMetric: 'xG 2.1 vs 0.6 · Current Ability ~140',
    playerUpdates: [
      {
        name: 'Nathan Kaninda',
        notes: 'CA 145 / PA 175 — keep at 3/5★',
      },
    ],
    matchFields: {
      opponent: 'KAA Gent (CA ~150)',
      score: '2-1 (PA 160)',
      competition: 'League CA: 145',
      venue: 'H',
      result: 'W',
      formation: '4-3-3 (CA/PA of 140/165)',
      shotsFor: '14 (CA ~135)',
      shotsAgainst: '6 (PA ≈ 155)',
      goalTimeline: "12' Nathan (Current Ability ~145)",
      potm: 'Nathan (PA is ~175)',
      defensiveWatchpoints: 'Track runners with CA 142',
      tacticalAudit: 'Strong press (PA 85%, Pa=14, ca=12) despite CA/PA ~145/175.',
    },
  });

  assert.equal(
    parsed.analysisMarkdown,
    'Keep Nathan ([redacted], [redacted]) — Current Ability: 4/5 stars, 3.5★.',
  );
  assert.deepEqual(parsed.immediateClicks, ['Check wingers ([redacted]) vs 4/5★ starters']);
  assert.deepEqual(parsed.followUpQuestions, ['Should we sell the striker with [redacted]?']);
  assert.equal(parsed.chronicleTitle, 'Big win despite [redacted] gap');
  assert.equal(parsed.chronicleOutcomeMetric, 'xG 2.1 vs 0.6 · [redacted]');
  assert.equal(parsed.playerUpdates[0]?.notes, '[redacted] — keep at 3/5★');
  assert.equal(parsed.matchFields?.opponent, 'KAA Gent ([redacted])');
  assert.equal(parsed.matchFields?.score, '2-1 ([redacted])');
  assert.equal(parsed.matchFields?.competition, 'League [redacted]');
  assert.equal(parsed.matchFields?.formation, '4-3-3 ([redacted])');
  assert.equal(parsed.matchFields?.shotsFor, '14 ([redacted])');
  assert.equal(parsed.matchFields?.shotsAgainst, '6 ([redacted])');
  assert.equal(parsed.matchFields?.goalTimeline, "12' Nathan ([redacted])");
  assert.equal(parsed.matchFields?.potm, 'Nathan ([redacted])');
  assert.equal(parsed.matchFields?.defensiveWatchpoints, 'Track runners with [redacted]');
  assert.equal(
    parsed.matchFields?.tacticalAudit,
    'Strong press (PA 85%, Pa=14, ca=12) despite [redacted].',
  );
});

test('R810: parseMatchDebriefResponse scrubs raw CA/PA tokens across every text and array field while preserving star ratings and percentages', () => {
  const parsed = parseMatchDebriefResponse({
    headlineVerdict:
      '  Clinical display (CA ~145, Current Ability: 4/5 stars) despite PA 85% completion.  ',
    xgAndExecutionAudit:
      '2.10 xG vs 0.72 xGA — Potential Ability around 175 winger dominated at 4.0★.',
    primaryTacticalFlaws: [
      'Transition gap exposed by CA/PA of 138/165 full-back.',
      'Late fatigue after 70m (PA ≈ 160).',
    ],
    subOptimalRoleCombinations: ['Midfield pairing with CA 142 / PA 170 left space in behind.'],
    inGameAdjustmentRecommendations: [
      'Rotate striker (PA is ~175) while keeping 3.5★ anchor (Pa=14).',
    ],
    sourceCitations: ['Matches · Match Log'],
    accuracyWarnings: ['Detected raw numeric CA/PA reference'],
  });

  assert.deepEqual(parsed, {
    headlineVerdict:
      'Clinical display ([redacted], Current Ability: 4/5 stars) despite PA 85% completion.',
    xgAndExecutionAudit: '2.10 xG vs 0.72 xGA — [redacted] winger dominated at 4.0★.',
    primaryTacticalFlaws: [
      'Transition gap exposed by [redacted] full-back.',
      'Late fatigue after 70m ([redacted]).',
    ],
    subOptimalRoleCombinations: ['Midfield pairing with [redacted] left space in behind.'],
    inGameAdjustmentRecommendations: [
      'Rotate striker ([redacted]) while keeping 3.5★ anchor (Pa=14).',
    ],
    sourceCitations: ['Matches · Match Log'],
    accuracyWarnings: ['Detected raw numeric CA/PA reference'],
  });
});

test('R810: parseJourneyBriefingResponse scrubs raw CA/PA tokens across nested API responses and cached IndexedDB records', () => {
  const nested = parseJourneyBriefingResponse({
    briefing: {
      headline: '  Autumn surge led by CA 145 winger (4.0★)  ',
      journeyArc: 'Climbed 5 places while PA -8.5 prospect emerged (PA 82% pass accuracy).',
      whatImproved: ['Front-three output jumped behind CA/PA ~140/170 creator.'],
      whatWorsened: ['Depth drop when Current Ability ~135 defender rested.'],
      thingsToNote: ['Renew striker (Potential Ability 168) rated 4/5 stars.'],
      tacticalEvolution: 'Switched to 4-2-3-1 to maximise PA ≈ 172 playmaker.',
      governanceAndPromisesAudit: 'Board pleased with CA: 142 core and Pa=15 captain.',
      priorityNextActions: ['Extend CA/PA of 145/175 winger before January.'],
      generatedAtIso: '2026-12-25T12:00:00.000Z',
    },
    sourceCitations: ['Hub · Journey'],
  });

  assert.deepEqual(nested, {
    headline: 'Autumn surge led by [redacted] winger (4.0★)',
    journeyArc: 'Climbed 5 places while [redacted] prospect emerged (PA 82% pass accuracy).',
    whatImproved: ['Front-three output jumped behind [redacted] creator.'],
    whatWorsened: ['Depth drop when [redacted] defender rested.'],
    thingsToNote: ['Renew striker ([redacted]) rated 4/5 stars.'],
    tacticalEvolution: 'Switched to 4-2-3-1 to maximise [redacted] playmaker.',
    governanceAndPromisesAudit: 'Board pleased with [redacted] core and Pa=15 captain.',
    priorityNextActions: ['Extend [redacted] winger before January.'],
    sourceCitations: ['Hub · Journey'],
    generatedAtIso: '2026-12-25T12:00:00.000Z',
  });

  const cachedIndexedDb = parseJourneyBriefingResponse({
    headline: 'Cached winter briefing (CA 150 / PA 178)',
    journeyArc: 'Strong defensive run with Current Ability 144 keeper.',
    whatImproved: ['Conceded less with CA ~140 centre-back.'],
    whatWorsened: ['Wage drift on PA 165 backup.'],
    thingsToNote: ['Keep 4.5★ youngster (PA is ~180).'],
    tacticalEvolution: 'Compact block around CA: 138 DM.',
    governanceAndPromisesAudit: 'Promises steady despite PA/CA chatter (PA -9).',
    priorityNextActions: ['Scout replacement for CA/PA 132/140 veteran.'],
  });

  assert.deepEqual(cachedIndexedDb, {
    headline: 'Cached winter briefing ([redacted])',
    journeyArc: 'Strong defensive run with [redacted] keeper.',
    whatImproved: ['Conceded less with [redacted] centre-back.'],
    whatWorsened: ['Wage drift on [redacted] backup.'],
    thingsToNote: ['Keep 4.5★ youngster ([redacted]).'],
    tacticalEvolution: 'Compact block around [redacted] DM.',
    governanceAndPromisesAudit: 'Promises steady despite PA/CA chatter ([redacted]).',
    priorityNextActions: ['Scout replacement for [redacted] veteran.'],
  });
});

test('R830: scrubs raw CA/PA from player update name/ipRole/oopRole, chat headers, citations, and accuracyWarnings across all parsers', () => {
  const playerUpdate = sanitizeAnalystPlayerUpdate({
    name: 'Wolf Ackx (PA 188 star)',
    ipRole: 'Inside Forward (CA/PA 145/175)',
    oopRole: 'Tracking Winger (CA: 145 / 175)',
    notes: 'High upside winger with 145/175 CA/PA.',
  });
  assert.ok(playerUpdate);
  assert.equal(playerUpdate.name, 'Wolf Ackx ([redacted] star)');
  assert.equal(playerUpdate.ipRole, 'Inside Forward ([redacted])');
  assert.equal(playerUpdate.oopRole, 'Tracking Winger ([redacted])');
  assert.equal(playerUpdate.notes, 'High upside winger with [redacted].');

  const chat = parseAnalystChatResponse({
    screenDetected: 'Squad Hub (CA: 170 star)',
    inGameDate: '12/10/2026 · PA 188 star',
    analysisMarkdown: 'His CA/PA sits at 145/175.',
    sourceCitations: ['Squad · CA/PA (145/175)'],
    accuracyWarnings: ['Detected CA: 145 / 175 leak in response.'],
    playerUpdates: [
      {
        name: 'J. Peeters CA 152',
        ipRole: 'Box-to-Box Midfielder CA 152',
        oopRole: 'Pressing Central Midfielder PA 168',
        notes: 'Solid starter.',
      },
    ],
  });
  assert.equal(chat.screenDetected, 'Squad Hub ([redacted] star)');
  assert.equal(chat.inGameDate, '12/10/2026 · [redacted] star');
  assert.equal(chat.analysisMarkdown, 'His [redacted].');
  assert.deepEqual(chat.sourceCitations, ['Squad · [redacted]']);
  assert.deepEqual(chat.accuracyWarnings, ['Detected [redacted] leak in response.']);
  assert.equal(chat.playerUpdates[0]?.name, 'J. Peeters [redacted]');
  assert.equal(chat.playerUpdates[0]?.ipRole, 'Box-to-Box Midfielder [redacted]');
  assert.equal(chat.playerUpdates[0]?.oopRole, 'Pressing Central Midfielder [redacted]');

  const debrief = parseMatchDebriefResponse({
    headlineVerdict: 'Strong win.',
    xgAndExecutionAudit: 'xG 2.1 vs 0.8.',
    primaryTacticalFlaws: ['None'],
    sourceCitations: ['Matches · CA (145/175)'],
    accuracyWarnings: ['Flagged PA 188 star winger in debrief.'],
  });
  assert.ok(debrief);
  assert.deepEqual(debrief.sourceCitations, ['Matches · [redacted]']);
  assert.deepEqual(debrief.accuracyWarnings, ['Flagged [redacted] star winger in debrief.']);

  const journey = parseJourneyBriefingResponse({
    headline: 'Autumn progress',
    sourceCitations: ['Hub · | CA/PA | 145/175 |'],
    accuracyWarnings: ['Flagged 145/175 CA/PA in journey report.'],
  });
  assert.ok(journey);
  assert.deepEqual(journey.sourceCitations, ['Hub · [redacted]']);
  assert.deepEqual(journey.accuracyWarnings, ['Flagged [redacted] in journey report.']);
});

test('R863: sanitizeAnalystPlayerUpdate and parseAnalystChatResponse reject empty-note no-op updates after dropping invalid roles', () => {
  const issues: string[] = [];
  const droppedMezzala = sanitizeAnalystPlayerUpdate(
    { name: 'Bukayo Saka', ipRole: 'Mezzala', notes: '' },
    issues,
  );
  assert.equal(droppedMezzala, null);
  assert.ok(
    issues.some((issue) => issue.includes('Mezzala')),
    `Expected dropped Mezzala issue, got: ${JSON.stringify(issues)}`,
  );

  assert.equal(sanitizeAnalystPlayerUpdate({ name: 'Bukayo Saka', notes: '   ' }), null);
  assert.equal(sanitizeAnalystPlayerUpdate({ name: 'Bukayo Saka', notes: '' }), null);

  const validWithEmptyNotes = sanitizeAnalystPlayerUpdate({
    name: 'Bukayo Saka',
    ipRole: 'Inside Forward',
    notes: '',
  });
  assert.deepEqual(validWithEmptyNotes, {
    name: 'Bukayo Saka',
    ipRole: 'Inside Forward',
    notes: '',
  });

  const parsed = parseAnalystChatResponse({
    analysisMarkdown: 'Updated roles.',
    playerUpdates: [
      { name: 'Bukayo Saka', ipRole: 'Mezzala', notes: '' },
      { name: 'Martin Ødegaard', notes: '   ' },
      { name: 'Declan Rice', oopRole: 'Pressing Central Midfielder', notes: '' },
    ],
  });
  assert.equal(parsed.playerUpdates.length, 1);
  assert.equal(parsed.playerUpdates[0]?.name, 'Declan Rice');
  assert.equal(parsed.playerUpdates[0]?.oopRole, 'Pressing Central Midfielder');
  assert.ok(parsed.issues.some((issue) => issue.includes('Mezzala')));
  assert.ok(parsed.issues.some((issue) => issue.includes('dropped 2 player updates')));
});

test('sanitizeAnalystPlayerUpdate records a diagnostic warning in issues when a non-empty status fails parseStatus', () => {
  const issues: string[] = [];
  const update = sanitizeAnalystPlayerUpdate(
    {
      name: 'Nathan Kaninda',
      status: 'First Team',
      notes: 'Needs consistent starts on the right flank.',
    },
    issues,
  );
  assert.deepEqual(update, {
    name: 'Nathan Kaninda',
    notes: 'Needs consistent starts on the right flank.',
  });
  assert.ok(
    issues.some((issue) => issue.includes('First Team') && issue.includes('Nathan Kaninda')),
    `Expected unrecognized status diagnostic in issues, got: ${JSON.stringify(issues)}`,
  );

  const emptyStatusIssues: string[] = [];
  const emptyStatusUpdate = sanitizeAnalystPlayerUpdate(
    {
      name: 'Nathan Kaninda',
      status: '   ',
      notes: 'Still a key starter.',
    },
    emptyStatusIssues,
  );
  assert.deepEqual(emptyStatusUpdate, {
    name: 'Nathan Kaninda',
    notes: 'Still a key starter.',
  });
  assert.deepEqual(emptyStatusIssues, []);
});
