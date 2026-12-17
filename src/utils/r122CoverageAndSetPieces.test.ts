import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeSetPiecesByCategory,
  formatDecodedSetPiecesForCategory,
  formatDecodedSetPiecesSummary,
} from './trainingPlanner.ts';
import { DECODER_FIELD_EXPECTATIONS } from './decoderFieldCoverage.ts';

test('R122: formatDecodedSetPiecesSummary summarizes decoded routines and returns null when absent', () => {
  assert.equal(formatDecodedSetPiecesSummary(null), null);
  assert.equal(formatDecodedSetPiecesSummary(undefined), null);
  assert.equal(formatDecodedSetPiecesSummary({}), null);

  assert.equal(
    formatDecodedSetPiecesSummary({
      routines: [
        { slot: 3, name: 'Routine 1' },
        { slot: 13, name: 'Routine 1' },
        { slot: 19, name: 'Routine 2' },
        { slot: 20, name: 'Routine 3' },
      ],
      totalSlots: 22,
    }),
    '4 active routines across 22 slots (Routine 1 ×2, Routine 2, Routine 3)',
  );

  assert.equal(
    formatDecodedSetPiecesSummary({ routines: [], totalSlots: 12 }),
    '12 set-piece slots decoded (no active routines named)',
  );
});

test('R371: decodeSetPiecesByCategory classifies routines per hub category while keeping one-line summary intact', () => {
  assert.equal(decodeSetPiecesByCategory(null), null);
  assert.equal(decodeSetPiecesByCategory({}), null);

  const decoded = decodeSetPiecesByCategory({
    routines: [
      { slot: 0, name: 'Attacking Corner Near Post' },
      { slot: 8, name: 'Wide FK Routine 1' },
      { slot: 9, name: 'Direct FK Routine 2' },
      { slot: 19, name: 'Long Throw Overload' },
      { slot: 25, name: 'Penalty Order 1' },
    ],
    totalSlots: 26,
  });

  assert.ok(decoded);
  assert.equal(decoded.totalSlots, 26);
  assert.equal(decoded.totalRoutines, 5);
  assert.equal(decoded.byCategory.corners.length, 1);
  assert.equal(decoded.byCategory.free_kicks.length, 2);
  assert.equal(decoded.byCategory.throw_ins.length, 1);
  assert.equal(decoded.byCategory.penalties.length, 1);

  assert.equal(
    formatDecodedSetPiecesForCategory(decoded, 'free_kicks'),
    '2 active in-game routines decoded (Direct FK Routine 2, Wide FK Routine 1)',
  );
  assert.equal(
    formatDecodedSetPiecesForCategory(decoded, 'corners'),
    '1 active in-game routine decoded (Attacking Corner Near Post)',
  );

  // Generic routine names fall back to FM27 slot ranges
  const bySlot = decodeSetPiecesByCategory({
    routines: [
      { slot: 1, name: 'Routine 1' },
      { slot: 10, name: 'Routine 2' },
      { slot: 20, name: 'Routine 3' },
    ],
    totalSlots: 24,
  });
  assert.ok(bySlot);
  assert.equal(bySlot.byCategory.corners.length, 1);
  assert.equal(bySlot.byCategory.free_kicks.length, 1);
  assert.equal(bySlot.byCategory.throw_ins.length, 1);
});

test('R122: DECODER_FIELD_EXPECTATIONS has zero unused football fields and tracks fmsave 0.17.0/0.18.0 fields', () => {
  const unusedFields = DECODER_FIELD_EXPECTATIONS.filter((item) => item.origin === 'unused').map(
    (item) => item.path,
  );
  assert.deepEqual(
    unusedFields,
    ['binaryForensics'],
    'Only diagnostics binaryForensics should remain classified as unused',
  );

  const trackedPaths = new Set(DECODER_FIELD_EXPECTATIONS.map((item) => item.path));
  for (const requiredPath of [
    'players[].moraleLabel',
    'players[].subApps',
    'players[].weakerFootTraining',
    'players[].individualTrainingIntensity',
    'staff[].scoutingKnowledge',
    'governance.captaincy',
    'governance.pendingContractRenewals',
    'governance.agentContractDiscussions',
    'activeTransferOffers',
    'setPieces',
    'training',
  ]) {
    assert.ok(
      trackedPaths.has(requiredPath),
      `Expected ${requiredPath} in DECODER_FIELD_EXPECTATIONS`,
    );
  }
});
