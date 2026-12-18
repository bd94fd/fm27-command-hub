import test from 'node:test';
import assert from 'node:assert/strict';
import { doesDateRangeSpanYears, formatDisplayDate, formatShortChartDate } from './dateFormat';
import {
  MISSING_VALUE,
  formatDisplayDate as formattingDisplayDate,
  formatShortChartDate as formattingShortChartDate,
} from './formatting';

test('formatDisplayDate normalizes ISO, DMY, timestamps, and text dates to YYYY-MM-DD', () => {
  assert.equal(formatDisplayDate('2027-06-30'), '2027-06-30');
  assert.equal(formatDisplayDate('2027-6-5'), '2027-06-05');
  assert.equal(formatDisplayDate('30/06/2027'), '2027-06-30');
  assert.equal(formatDisplayDate('5/6/2027'), '2027-06-05');
  assert.equal(formatDisplayDate('01-11-2027'), '2027-11-01');
  assert.equal(formatDisplayDate('2027-06-30T14:22:00.000Z'), '2027-06-30');
  assert.equal(formatDisplayDate('15 Feb 2027'), '2027-02-15');
  assert.equal(formatDisplayDate('Feb 15, 2027'), '2027-02-15');
});

test('formatDisplayDate handles placeholders, non-date strings, bare years, and impossible dates safely', () => {
  for (const placeholder of [
    null,
    undefined,
    '',
    '  ',
    '-',
    '--',
    'N/A',
    'Unknown',
    '\u2014',
    '\u2013',
  ]) {
    assert.equal(formatDisplayDate(placeholder), MISSING_VALUE);
  }

  assert.equal(formatDisplayDate('End of season'), 'End of season');
  assert.equal(formatDisplayDate('2026'), '2026');
  assert.equal(formatDisplayDate('2026-02-31'), '2026-02-31');
  assert.equal(formatDisplayDate('31/02/2028'), '31/02/2028');
});

test('formatting.ts re-exports canonical formatDisplayDate and formatShortChartDate', () => {
  assert.equal(formattingDisplayDate, formatDisplayDate);
  assert.equal(formattingShortChartDate, formatShortChartDate);
  assert.equal(doesDateRangeSpanYears(['2026-11-15', '2027-01-10']), true);
  assert.equal(formatShortChartDate('2027-06-30', true), "30 Jun '27");
});
