import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getMonthsUntilPreContractWindow,
  monthsBetweenDates,
  parseContractDate,
  resolvePlayerContractMonthsLeft,
  resolveTargetContractExpiryMonths,
} from './contractExpiryHelper';
import { parseFmDate } from './fmDate';

test('parseFmDate parses UK, dashed, ISO, text, and bare-year dates in UTC', () => {
  const cases: Array<[string, number, number, number]> = [
    ['15/02/2027', 2027, 1, 15],
    ['15-02-2027', 2027, 1, 15],
    ['2027-02-15', 2027, 1, 15],
    ['2027-02-15T12:30:00Z', 2027, 1, 15],
    ['15 Feb 2027', 2027, 1, 15],
    ['15 February 2027', 2027, 1, 15],
    ['Feb 15, 2027', 2027, 1, 15],
    ['15th Feb 2027', 2027, 1, 15],
    ['2028', 2028, 5, 30],
  ];

  for (const [raw, year, monthIndex, day] of cases) {
    const d = parseFmDate(raw);
    assert.ok(d instanceof Date, `Expected Date for "${raw}"`);
    assert.equal(d.getUTCFullYear(), year, `UTC year for "${raw}"`);
    assert.equal(d.getUTCMonth(), monthIndex, `UTC month for "${raw}"`);
    assert.equal(d.getUTCDate(), day, `UTC day for "${raw}"`);
    assert.equal(d.getUTCHours(), 0, `UTC midnight for "${raw}"`);
  }

  assert.equal(parseFmDate('2028', { allowBareYear: false }), null);
  assert.equal(parseFmDate('31/02/2027'), null);
  assert.equal(parseFmDate('2027-02-30'), null);
  assert.equal(parseFmDate('--'), null);
  assert.equal(parseFmDate('N/A'), null);
  assert.equal(parseFmDate('Unknown'), null);
  assert.equal(parseFmDate(''), null);
  assert.equal(parseFmDate(null), null);
});

test('parseContractDate delegates to the shared UTC parser including text dates', () => {
  const d = parseContractDate('30 Jun 2028');
  assert.ok(d instanceof Date);
  assert.equal(d.toISOString(), '2028-06-30T00:00:00.000Z');
});

test('monthsBetweenDates adjusts for day-of-month boundaries across expired and future contracts', () => {
  // Expired 29 days ago within the same calendar month must be negative, never 0
  assert.ok(
    monthsBetweenDates(new Date(Date.UTC(2027, 5, 30)), new Date(Date.UTC(2027, 5, 1))) < 0,
  );
  // Expired 2 days ago across a month boundary must remain negative
  assert.ok(
    monthsBetweenDates(new Date(Date.UTC(2027, 6, 2)), new Date(Date.UTC(2027, 5, 30))) < 0,
  );
  // Exact same day returns 0
  assert.equal(
    monthsBetweenDates(new Date(Date.UTC(2027, 5, 30)), new Date(Date.UTC(2027, 5, 30))),
    0,
  );
  // 395 days remaining (2027-06-01 -> 2028-06-30) must not undercount to 12
  assert.equal(
    monthsBetweenDates(new Date(Date.UTC(2027, 5, 1)), new Date(Date.UTC(2028, 5, 30))),
    13,
  );
  // 1 day remaining across month boundary does not overcount to 1
  assert.equal(
    monthsBetweenDates(new Date(Date.UTC(2027, 5, 30)), new Date(Date.UTC(2027, 6, 1))),
    0,
  );
  // Exact 12 months
  assert.equal(
    monthsBetweenDates(new Date(Date.UTC(2027, 5, 30)), new Date(Date.UTC(2028, 5, 30))),
    12,
  );
});

test('resolvePlayerContractMonthsLeft agrees across ISO, UK, and text dates', () => {
  const player = { expires: '30 Jun 2027', contractExpiryMonths: undefined, onTrial: false };
  assert.equal(resolvePlayerContractMonthsLeft(player, '2027-02-15'), 5);
  assert.equal(resolvePlayerContractMonthsLeft(player, '15/02/2027'), 5);
  assert.equal(resolvePlayerContractMonthsLeft(player, '15 Feb 2027'), 5);
});

test('R683: resolveTargetContractExpiryMonths distinguishes decoded imminent expiry from undecoded sentinels', () => {
  assert.equal(resolveTargetContractExpiryMonths({ contractExpiryMonths: 14, expires: null }), 14);
  assert.equal(
    resolveTargetContractExpiryMonths({ contractExpiryMonths: 0, expires: '30/06/2027' }),
    1,
  );
  assert.equal(resolveTargetContractExpiryMonths({ contractExpiryMonths: 0, expires: null }), null);
  assert.equal(resolveTargetContractExpiryMonths({ contractExpiryMonths: 0, expires: '--' }), null);
  assert.equal(resolveTargetContractExpiryMonths({ contractExpiryMonths: 0, expires: '' }), null);
  assert.equal(
    resolveTargetContractExpiryMonths({ contractExpiryMonths: -3, expires: null }),
    null,
  );
  assert.equal(
    resolveTargetContractExpiryMonths({ contractExpiryMonths: Number.NaN, expires: '30/06/2027' }),
    null,
  );
  assert.equal(
    resolveTargetContractExpiryMonths({
      contractExpiryMonths: Number.POSITIVE_INFINITY,
      expires: '30/06/2027',
    }),
    null,
  );
});

test('R860: getMonthsUntilPreContractWindow respects England domestic 1m vs cross-border 6m windows', () => {
  // England domestic transfers use a 1-month pre-contract window
  assert.equal(getMonthsUntilPreContractWindow(10, 'England', 'England'), 9);
  assert.equal(getMonthsUntilPreContractWindow(4, 'ENG', 'England'), 3);
  assert.equal(getMonthsUntilPreContractWindow(2, 'England', 'ENG'), 1);
  assert.equal(getMonthsUntilPreContractWindow(1, 'England', 'England'), null);
  assert.equal(getMonthsUntilPreContractWindow(0, 'England', 'England'), null);

  // Cross-border and omitted country default to a 6-month Bosman window
  assert.equal(getMonthsUntilPreContractWindow(10, 'France', 'England'), 4);
  assert.equal(getMonthsUntilPreContractWindow(10, 'England', 'Spain'), 4);
  assert.equal(getMonthsUntilPreContractWindow(10, 'England', undefined), 4);
  assert.equal(getMonthsUntilPreContractWindow(6, 'France', 'England'), null);
  assert.equal(getMonthsUntilPreContractWindow(4, 'France', 'England'), null);

  // Non-finite inputs return null
  assert.equal(getMonthsUntilPreContractWindow(Number.NaN, 'England', 'England'), null);
  assert.equal(
    getMonthsUntilPreContractWindow(Number.POSITIVE_INFINITY, 'England', 'England'),
    null,
  );
});
