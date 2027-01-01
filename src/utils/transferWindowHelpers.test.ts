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

test('R958: formatTransferWindowCountdown covers same-day boundaries, missing reference date, and multi-window sorting', () => {
  // Open window closing today (daysLeft === 0)
  assert.equal(
    formatTransferWindowCountdown({ isOpen: true, endDate: '2026-08-31' }, '2026-08-31'),
    'Window: OPEN · closes today (31 Aug)',
  );

  // Open window without referenceDateIso
  assert.equal(
    formatTransferWindowCountdown({ isOpen: true, endDate: '2026-08-31' }, null),
    'Window: OPEN · closes 31 Aug',
  );

  // Closed window opening today (daysUntil === 0)
  assert.equal(
    formatTransferWindowCountdown({ isOpen: false, startDate: '2027-01-01' }, '2027-01-01'),
    'Window: Closed · opens today (1 Jan)',
  );

  // Closed window with multiple upcoming candidate starts sorts earliest first and handles missing referenceDateIso
  assert.equal(
    formatTransferWindowCountdown(
      {
        isOpen: false,
        startDate: '2027-07-01',
        windows: [
          { name: 'Summer Next', startDate: '2027-06-15', endDate: '2027-08-31', isOpen: false },
          { name: 'Winter', startDate: '2027-01-01', endDate: '2027-02-01', isOpen: false },
          { name: 'Invalid', startDate: 'not-a-date', endDate: 'bad', isOpen: false },
        ],
      },
      '2026-11-17',
    ),
    'Window: Closed · opens in 45d (1 Jan)',
  );

  assert.equal(
    formatTransferWindowCountdown(
      {
        isOpen: false,
        windows: [
          { name: 'Summer', startDate: '2027-07-01', endDate: '2027-08-31', isOpen: false },
          { name: 'Winter', startDate: '2027-01-01', endDate: '2027-02-01', isOpen: false },
        ],
      },
      undefined,
    ),
    'Window: Closed · opens 1 Jan',
  );
});
