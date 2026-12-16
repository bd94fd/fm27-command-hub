import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FmSaveValidationError,
  assertValidDecodedFmSavePayload,
  isValidDecodedFmSavePayload,
} from './fmSaveValidation.ts';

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
  assert.equal(isValidDecodedFmSavePayload(payload), true);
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
  assert.equal(isValidDecodedFmSavePayload(partial), true);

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
    assert.equal(isValidDecodedFmSavePayload(staged, { allowPartialCheckpoint: false }), false);
  }

  // Undefined or whitespace-only checkpointStage is treated as complete even in strict mode.
  const blankStage = { ...validPayload(), checkpointStage: '   ' };
  assert.equal(
    assertValidDecodedFmSavePayload(blankStage, { allowPartialCheckpoint: false }),
    blankStage,
  );
  assert.equal(
    isValidDecodedFmSavePayload(validPayload(), { allowPartialCheckpoint: false }),
    true,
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
