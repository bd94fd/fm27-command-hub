import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDecodedSetPiecesSummary } from './trainingPlanner.ts';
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
