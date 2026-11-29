import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTransferWindowCountdown } from './transferWindowHelpers';

test('formatTransferWindowCountdown formats open window with days remaining (R71)', () => {
  const label = formatTransferWindowCountdown(
    {
      isOpen: true,
      windows: [{ name: 'Summer', startDate: '2026-07-01', endDate: '2026-08-31', isOpen: true }],
    },
    '2026-08-19',
  );
  assert.equal(label, 'Window: OPEN · closes in 12d (31 Aug)');
});

test('formatTransferWindowCountdown formats closed window with next opening countdown (R71)', () => {
  const label = formatTransferWindowCountdown(
    {
      isOpen: false,
      windows: [
        { name: 'Summer', startDate: '2026-07-01', endDate: '2026-08-31', isOpen: false },
        { name: 'Winter', startDate: '2027-01-01', endDate: '2027-02-01', isOpen: false },
      ],
    },
    '2026-11-17',
  );
  assert.equal(label, 'Window: Closed · opens in 45d (1 Jan)');
});

test('formatTransferWindowCountdown degrades cleanly when dates are absent', () => {
  assert.equal(formatTransferWindowCountdown({ isOpen: true }), 'Window: OPEN');
  assert.equal(formatTransferWindowCountdown({ isOpen: false }), 'Window: Closed');
  assert.equal(formatTransferWindowCountdown(null), 'Window: --');
});
