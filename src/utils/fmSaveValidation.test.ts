import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FmSaveValidationError, assertValidDecodedFmSavePayload } from './fmSaveValidation.ts';

function validPayload() {
  return {
    meta: {
      game: 'FM27',
      build: '27.1.0',
      knownBuild: true,
      saveName: 'kvv',
      gameDateIso: '2026-11-01',
      gameDateDmy: '01/11/2026',
      clubUid: 1,
      clubName: 'KVV Zelzate',
      managerName: 'Manager',
      balance: 1000,
      fmsaveVersion: '1.0',
    },
    players: [
      {
        uid: 1,
        name: 'Player One',
        position: 'ST',
        attributes: { finishing: 12 },
      },
    ],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
  };
}

test('accepts a structurally valid decoded save', () => {
  const payload = validPayload();
  assert.equal(assertValidDecodedFmSavePayload(payload), payload);
});

test('rejects a non-object payload with a clear path', () => {
  assert.throws(
    () => assertValidDecodedFmSavePayload(null),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.code === 'FM_SAVE_PAYLOAD_INVALID' &&
      error.issues[0].path === 'payload',
  );
});

test('rejects a missing meta block before it can reach the UI', () => {
  const payload = validPayload() as Record<string, unknown>;
  delete payload.meta;
  assert.throws(
    () => assertValidDecodedFmSavePayload(payload),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.issues.some((issue) => issue.path === 'meta') &&
      /did not load it/.test(error.message) &&
      /Re-import the \.fm file/.test(error.message),
  );
});

test('rejects malformed players and names the first bad field', () => {
  const payload = validPayload();
  payload.players.push({
    uid: 2,
    name: '',
    position: 'CB',
    attributes: [],
  } as never);
  assert.throws(
    () => assertValidDecodedFmSavePayload(payload),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.issues[0].path === 'players[1].name' &&
      error.message.includes('players[1].name') &&
      error.issues.some(
        (issue) =>
          issue.path === 'players[1].attributes' &&
          issue.message === 'expected an attribute object or null',
      ),
  );
});

test('accepts null player attributes while rejecting undefined, arrays, and primitives', () => {
  const payload = validPayload();
  payload.players[0].attributes = null as never;
  assert.equal(assertValidDecodedFmSavePayload(payload), payload);
  assert.equal(assertValidDecodedFmSavePayload(payload, { mode: 'checkpoint' }), payload);

  for (const invalidAttributes of [undefined, [], 'invalid', 42, true]) {
    const bad = validPayload();
    bad.players[0].attributes = invalidAttributes as never;
    assert.throws(
      () => assertValidDecodedFmSavePayload(bad),
      (error: unknown) =>
        error instanceof FmSaveValidationError &&
        error.issues.some(
          (issue) =>
            issue.path === 'players[0].attributes' &&
            issue.message === 'expected an attribute object or null',
        ),
    );
  }
});

test('rejects wrong collection types', () => {
  const payload = validPayload() as Record<string, unknown>;
  payload.staff = {};
  payload.playedMatches = 'not an array';
  assert.throws(
    () => assertValidDecodedFmSavePayload(payload),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.issues.some((issue) => issue.path === 'staff') &&
      error.issues.some((issue) => issue.path === 'playedMatches'),
  );
});

test('checkpoints require meta, hydrator arrays, and players', () => {
  const checkpoint = validPayload();
  assert.equal(assertValidDecodedFmSavePayload(checkpoint, { mode: 'checkpoint' }), checkpoint);

  const missingMetaAndArrays = {
    players: [{ uid: 1, name: 'Player One', position: 'ST', attributes: {} }],
  };
  assert.throws(
    () => assertValidDecodedFmSavePayload(missingMetaAndArrays, { mode: 'checkpoint' }),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.issues.some((issue) => issue.path === 'meta') &&
      error.issues.some((issue) => issue.path === 'playedMatches') &&
      error.issues.some((issue) => issue.path === 'upcomingFixtures') &&
      error.issues.some((issue) => issue.path === 'tactics') &&
      error.issues.some((issue) => issue.path === 'activeInjuries') &&
      error.issues.some((issue) => issue.path === 'mentoring'),
  );

  for (const requiredArray of [
    'playedMatches',
    'upcomingFixtures',
    'tactics',
    'activeInjuries',
    'mentoring',
  ]) {
    const incomplete = validPayload() as Record<string, unknown>;
    delete incomplete[requiredArray];
    assert.throws(
      () => assertValidDecodedFmSavePayload(incomplete, { mode: 'checkpoint' }),
      (error: unknown) =>
        error instanceof FmSaveValidationError &&
        error.issues.some((issue) => issue.path === requiredArray),
    );
  }

  const emptyPlayers = validPayload();
  emptyPlayers.players = [];
  assert.throws(
    () => assertValidDecodedFmSavePayload(emptyPlayers, { mode: 'checkpoint' }),
    (error: unknown) =>
      error instanceof FmSaveValidationError && error.issues[0].path === 'players',
  );
});

test('allows optional null blocks and omits optional arrays', () => {
  const payload = validPayload() as Record<string, unknown>;
  payload.finances = null;
  payload.leagueStanding = null;
  assert.equal(assertValidDecodedFmSavePayload(payload), payload);
});

test('the Hub validates both final and checkpoint payloads before hydration', () => {
  const src =
    readFileSync(new URL('../components/AutoSyncWorkspace.tsx', import.meta.url), 'utf8') +
    readFileSync(new URL('../hooks/useFmFileIngest.ts', import.meta.url), 'utf8');
  assert.match(src, /assertValidDecodedFmSavePayload\(/);
  assert.match(src, /mode: 'checkpoint'/);
});

test('R266: allowPartialCheckpoint defaults to true, rejects non-empty checkpointStage when false, and validates type', () => {
  const partial = {
    ...validPayload(),
    checkpointStage: 'stage_1_squad',
  };

  // Default (allowPartialCheckpoint = true) and checkpoint mode accept partial snapshots for live recovery.
  assert.equal(assertValidDecodedFmSavePayload(partial), partial);
  assert.equal(assertValidDecodedFmSavePayload(partial, { mode: 'checkpoint' }), partial);

  // Strict mode rejects non-empty checkpointStage values with path 'checkpointStage'.
  for (const stage of [
    'stage_1_squad',
    'stage_2_club_core',
    'stage_3_club_ops',
    'stage_4_league',
  ]) {
    const staged = { ...validPayload(), checkpointStage: stage };
    assert.throws(
      () => assertValidDecodedFmSavePayload(staged, { allowPartialCheckpoint: false }),
      (error: unknown) =>
        error instanceof FmSaveValidationError &&
        error.issues.some((issue) => issue.path === 'checkpointStage'),
    );
  }

  // Undefined or whitespace-only checkpointStage is treated as complete even in strict mode.
  const blankStage = { ...validPayload(), checkpointStage: '   ' };
  assert.equal(
    assertValidDecodedFmSavePayload(blankStage, { allowPartialCheckpoint: false }),
    blankStage,
  );
  const completePayload = validPayload();
  assert.equal(
    assertValidDecodedFmSavePayload(completePayload, { allowPartialCheckpoint: false }),
    completePayload,
  );

  // Non-string checkpointStage fails optional collection validation regardless of allowPartialCheckpoint.
  const invalidStageType = { ...validPayload(), checkpointStage: 123 as unknown as string };
  assert.throws(
    () => assertValidDecodedFmSavePayload(invalidStageType),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.issues.some((issue) => issue.path === 'checkpointStage'),
  );
});

test('R958: validates meta field types, player/staff/match/fixture/tactic elements, optional collections, and 20-issue cap', () => {
  const badMeta = validPayload() as Record<string, unknown>;
  badMeta.meta = {
    game: 'FM27',
    build: '27.1.0',
    knownBuild: 'yes',
    saveName: 42,
    gameDateIso: 123,
    gameDateDmy: false,
    clubName: 'KVV Zelzate',
    balance: '1000',
    fmsaveVersion: '1.0',
  };
  assert.throws(
    () => assertValidDecodedFmSavePayload(badMeta),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.issues.some((i) => i.path === 'meta.knownBuild') &&
      error.issues.some((i) => i.path === 'meta.saveName') &&
      error.issues.some((i) => i.path === 'meta.gameDateIso') &&
      error.issues.some((i) => i.path === 'meta.gameDateDmy') &&
      error.issues.some((i) => i.path === 'meta.balance'),
  );

  const badElements = validPayload() as Record<string, unknown>;
  badElements.players = [
    null,
    {
      uid: 0,
      name: 'Valid Name',
      position: 'CM',
      attributes: null,
      secondaryPositions: 'RW',
      traits: 'Plays One-Twos',
    },
  ];
  badElements.staff = [null, { uid: -1, name: '' }];
  badElements.playedMatches = [null, { dateIso: '', dateDmy: '', opponent: '' }];
  badElements.upcomingFixtures = [null, { opponent: '' }];
  badElements.tactics = [null, { name: '' }, null, null, null, null];
  badElements.monthlyFinances = 'not-array';
  badElements.finances = 'not-object';
  badElements.fastSync = 'true';

  assert.throws(
    () => assertValidDecodedFmSavePayload(badElements),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.issues.length === 20 &&
      error.issues.some((i) => i.path === 'players[0]') &&
      error.issues.some((i) => i.path === 'players[1].uid') &&
      error.issues.some((i) => i.path === 'players[1].secondaryPositions') &&
      error.issues.some((i) => i.path === 'players[1].traits') &&
      error.issues.some((i) => i.path === 'staff[0]') &&
      error.issues.some((i) => i.path === 'staff[1].uid') &&
      error.issues.some((i) => i.path === 'playedMatches[0]') &&
      error.issues.some((i) => i.path === 'playedMatches[1].dateIso') &&
      error.issues.some((i) => i.path === 'upcomingFixtures[0]') &&
      error.issues.some((i) => i.path === 'tactics[0]') &&
      error.issues.some((i) => i.path === 'monthlyFinances'),
  );

  // Separate check for optionalObject and fastSync (beyond the 20-issue cap above)
  const badOptional = validPayload() as Record<string, unknown>;
  badOptional.finances = 'not-object';
  badOptional.fastSync = 'true';
  assert.throws(
    () => assertValidDecodedFmSavePayload(badOptional),
    (error: unknown) =>
      error instanceof FmSaveValidationError &&
      error.issues.some((i) => i.path === 'finances') &&
      error.issues.some((i) => i.path === 'fastSync'),
  );
});
