import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  escapeHtml,
  formatAnnualMoney,
  formatCappedMarketValueLabel,
  formatClubMoney,
  formatCompactAnnualMoney,
  formatCompactCurrency,
  formatCompactMoney,
  formatCompactWeeklyWage,
  formatCompactWeeklyWageOrZero,
  formatCurrencyBadge,
  formatExactMoney,
  formatExactWeeklyWage,
  formatMarketValue,
  formatMonthlyMoney,
  formatOrdinal,
  formatPlayedMinutes,
  formatSignedClubMoney,
  formatSignedCompactWeeklyWage,
  formatSignedDecimal,
  formatSignedInt,
  formatSignedWeeklyWageDelta,
  formatStarRating,
  formatWeeklyAmount,
  formatWeeklyWage,
  getCurrencyCode,
  resolveCurrencySymbol,
} from './formatting';
import { formatDynamicCurrency } from '../components/charts/chartScaleHelpers';
import { checkFormattingSource } from '../../scripts/check-formatting-contract.mjs';

test('resolveCurrencySymbol detects €, $, £ from save labels and falls back to £', () => {
  assert.equal(resolveCurrencySymbol('€12.4M', '€248K/wk'), '€');
  assert.equal(resolveCurrencySymbol('EUR 12.4M'), '€');
  assert.equal(resolveCurrencySymbol(null, '$45K/wk'), '$');
  assert.equal(resolveCurrencySymbol('USD 45K'), '$');
  assert.equal(resolveCurrencySymbol('£142K'), '£');
  assert.equal(resolveCurrencySymbol('GBP 142K'), '£');
  assert.equal(resolveCurrencySymbol('', undefined, null, '--'), DEFAULT_CURRENCY_SYMBOL);
});

test('getCurrencyCode and formatCurrencyBadge map currency symbols cleanly', () => {
  assert.equal(getCurrencyCode('€'), 'EUR');
  assert.equal(getCurrencyCode('$'), 'USD');
  assert.equal(getCurrencyCode('£'), 'GBP');
  assert.equal(getCurrencyCode(), 'GBP');
  assert.equal(formatCurrencyBadge('€'), 'EUR €');
  assert.equal(formatCurrencyBadge('$'), 'USD $');
  assert.equal(formatCurrencyBadge('£'), 'GBP £');
  assert.equal(formatCurrencyBadge(), 'GBP £');
});

test('formatExactMoney and formatAnnualMoney format whole numbers with symbol and handle missing values', () => {
  assert.equal(formatExactMoney(12500, '€'), '€12,500');
  assert.equal(formatExactMoney(-12500, '£'), '-£12,500');
  assert.equal(formatExactMoney(0, '€'), '€0');
  assert.equal(formatExactMoney(null, '€'), MISSING_VALUE);
  assert.equal(formatExactMoney(undefined, '€'), MISSING_VALUE);
  assert.equal(formatExactMoney(Number.NaN, '€'), MISSING_VALUE);

  assert.equal(formatAnnualMoney(520_000, '€'), '€520,000/yr');
  assert.equal(formatAnnualMoney(null, '€'), MISSING_VALUE);

  assert.equal(formatCompactAnnualMoney(10_140_000, '£'), '£10.14M/yr');
  assert.equal(formatCompactAnnualMoney(520_000, '€'), '€520K/yr');
  assert.equal(formatCompactAnnualMoney(950, '$'), '$950/yr');
  assert.equal(formatCompactAnnualMoney(0, '£'), '£0/yr');
  assert.equal(formatCompactAnnualMoney(-520_000, '€'), '-€520K/yr');
  assert.equal(formatCompactAnnualMoney(null, '£'), MISSING_VALUE);
  assert.equal(formatCompactAnnualMoney(undefined, '€'), MISSING_VALUE);
  assert.equal(formatCompactAnnualMoney(Number.NaN, '$'), MISSING_VALUE);
  assert.equal(formatCompactAnnualMoney(Number.POSITIVE_INFINITY, '£'), MISSING_VALUE);
});

test('formatCompactWeeklyWage / formatWeeklyWage formats weekly wages with /wk and respects currency symbol', () => {
  assert.equal(formatCompactWeeklyWage(1_357_000, '£'), '£1.36M/wk');
  assert.equal(formatCompactWeeklyWage(1_357_000, '€'), '€1.36M/wk');
  assert.equal(formatCompactWeeklyWage(1_000_000, '$'), '$1.00M/wk');
  assert.equal(formatWeeklyWage(1_357_000, '€'), '€1.36M/wk');
  assert.equal(formatWeeklyWage(248_000, '€'), '€248.0K/wk');
  assert.equal(formatCompactWeeklyWage(4_500, '€'), '€4.50K/wk');
  assert.equal(formatWeeklyWage(12_500, '€'), '€12.5K/wk');
  assert.equal(formatWeeklyWage(850, '€'), '€850/wk');
  assert.equal(formatWeeklyWage(0, '€'), MISSING_VALUE);
  assert.equal(formatWeeklyWage(-50, '£'), MISSING_VALUE);
  assert.equal(formatWeeklyWage(null, '£'), MISSING_VALUE);
  assert.equal(formatWeeklyWage(undefined), MISSING_VALUE);
});

test('R703: formatCompactWeeklyWageOrZero renders explicit zero as <currency>0/wk and compacts positive wages', () => {
  assert.equal(formatCompactWeeklyWageOrZero(0, '£'), '£0/wk');
  assert.equal(formatCompactWeeklyWageOrZero(0, '€'), '€0/wk');
  assert.equal(formatCompactWeeklyWageOrZero(0, '$'), '$0/wk');
  assert.equal(formatCompactWeeklyWageOrZero(-0, '£'), '£0/wk');
  assert.equal(formatCompactWeeklyWageOrZero(3_250_000, '£'), '£3.25M/wk');
  assert.equal(formatCompactWeeklyWageOrZero(656_000, '£'), '£656.0K/wk');
  assert.equal(formatCompactWeeklyWageOrZero(4_500, '€'), '€4.50K/wk');
  assert.equal(formatCompactWeeklyWageOrZero(450, '$'), '$450/wk');
  assert.equal(formatCompactWeeklyWageOrZero(-1, '£'), MISSING_VALUE);
  assert.equal(formatCompactWeeklyWageOrZero(null, '£'), MISSING_VALUE);
  assert.equal(formatCompactWeeklyWageOrZero(undefined), MISSING_VALUE);
  assert.equal(formatCompactWeeklyWageOrZero(Number.NaN, '€'), MISSING_VALUE);
});

test('R804: formatSignedCompactWeeklyWage formats negative, zero, and positive weekly room without altering non-negative helpers', () => {
  assert.equal(formatSignedCompactWeeklyWage(42_000, '£'), '£42.0K/wk');
  assert.equal(formatSignedCompactWeeklyWage(4_500, '€'), '€4.50K/wk');
  assert.equal(formatSignedCompactWeeklyWage(0, '£'), '£0/wk');
  assert.equal(formatSignedCompactWeeklyWage(-0.2, '€'), '€0/wk');
  assert.equal(formatSignedCompactWeeklyWage(-12_500, '£'), '-£12.5K/wk');
  assert.equal(formatSignedCompactWeeklyWage(-4_500, '€'), '-€4.50K/wk');
  assert.equal(formatSignedCompactWeeklyWage(-1_250_000, '$'), '-$1.25M/wk');
  assert.equal(formatSignedCompactWeeklyWage(-450, '£'), '-£450/wk');
  assert.equal(formatSignedCompactWeeklyWage(null, '£'), MISSING_VALUE);
  assert.equal(formatSignedCompactWeeklyWage(undefined, '€'), MISSING_VALUE);
  assert.equal(formatSignedCompactWeeklyWage(Number.NaN, '£'), MISSING_VALUE);
  assert.equal(formatSignedCompactWeeklyWage(Number.NEGATIVE_INFINITY, '£'), MISSING_VALUE);
});

test('formatStarRating formats canonical 1dp star ratings, signed deltas, and missing values', () => {
  assert.equal(formatStarRating(3.5), '3.5★');
  assert.equal(formatStarRating(4), '4.0★');
  assert.equal(formatStarRating(3.76), '3.8★');
  assert.equal(formatStarRating(0.5, { signed: true }), '+0.5★');
  assert.equal(formatStarRating(-0.5, { signed: true }), '-0.5★');
  assert.equal(formatStarRating(0, { signed: true }), '0.0★');
  assert.equal(formatStarRating(-0.01, { signed: true }), '0.0★');
  assert.equal(formatStarRating(null), MISSING_VALUE);
  assert.equal(formatStarRating(undefined), MISSING_VALUE);
  assert.equal(formatStarRating(Number.NaN), MISSING_VALUE);
  assert.equal(formatStarRating(Number.POSITIVE_INFINITY), MISSING_VALUE);
});

test('formatExactWeeklyWage and formatSignedWeeklyWageDelta format exact, compact, and signed weekly amounts', () => {
  assert.equal(formatExactWeeklyWage(10_257, '£'), '£10,257/wk');
  assert.equal(formatExactWeeklyWage(248_000, '€'), '€248,000/wk');
  assert.equal(formatExactWeeklyWage(0, '€'), '€0/wk');
  assert.equal(formatExactWeeklyWage(null, '€'), MISSING_VALUE);

  assert.equal(formatSignedWeeklyWageDelta(12_000, '€'), '+€12,000/wk');
  assert.equal(formatSignedWeeklyWageDelta(-5_500, '€'), '-€5,500/wk');
  assert.equal(formatSignedWeeklyWageDelta(12_500, '€', 'compact'), '+€12.5K/wk');
  assert.equal(formatSignedWeeklyWageDelta(-5_500, '€', 'compact'), '-€5.50K/wk');
  assert.equal(formatSignedWeeklyWageDelta(0, '£'), '£0/wk');
  assert.equal(formatSignedWeeklyWageDelta(null, '£'), MISSING_VALUE);
});

test('formatCompactMoney and formatCompactCurrency respect currency symbol', () => {
  assert.equal(formatCompactMoney(-749_000, '€'), '-€749K');

  assert.equal(formatCompactCurrency(12_500_000, '€'), '€12.50M');
  assert.equal(formatCompactCurrency(1_500_000, '£'), '£1.50M');
  assert.equal(formatCompactCurrency(450_000, '€'), '€450K');
  assert.equal(formatCompactCurrency(750, '$'), '$750');
  assert.equal(formatCompactCurrency(-1, '€'), MISSING_VALUE);
  assert.equal(formatCompactCurrency(null, '£'), MISSING_VALUE);
});

test('formatCappedMarketValueLabel and formatMarketValue emit uppercase M and respect currency symbol', () => {
  assert.equal(formatCappedMarketValueLabel('€'), 'Not for sale (€300M cap)');
  assert.equal(formatCappedMarketValueLabel('£', 'short'), '£300M cap');
  assert.equal(
    formatCappedMarketValueLabel('$', 'tooltip'),
    "Stored at FM27's $300M ceiling (Not for sale / placeholder valuation)",
  );
  assert.equal(formatCappedMarketValueLabel(), 'Not for sale (£300M cap)');

  assert.equal(
    formatMarketValue(300_000_000, { capped: true, currencySymbol: '€' }),
    'Not for sale (€300M cap)',
  );
  assert.equal(
    formatMarketValue(300_000_000, { capped: true, currencySymbol: '€', capVariant: 'short' }),
    '€300M cap',
  );
  assert.equal(formatMarketValue(14_250_000, { currencySymbol: '€' }), '€14.25M');
  assert.equal(formatMarketValue(null, { currencySymbol: '€' }), MISSING_VALUE);
  assert.equal(formatMarketValue(-5, { currencySymbol: '€' }), MISSING_VALUE);
});

test('formatDynamicCurrency scales chart axes with uppercase suffixes and currency symbol', () => {
  assert.equal(formatDynamicCurrency(0, 'marketValue', '€'), '€0');
  assert.equal(formatDynamicCurrency(5_000_000, 'marketValue', '€'), '€5.00M');
  assert.equal(formatDynamicCurrency(2_500_000, 'marketValue', '€'), '€2.50M');
  assert.equal(formatDynamicCurrency(750_000, 'marketValue', '€'), '€750K');
  assert.equal(formatDynamicCurrency(500, 'marketValue', '€'), '€500');

  assert.equal(formatDynamicCurrency(0, 'wagePw', '£'), '£0/wk');
  assert.equal(formatDynamicCurrency(50_000, 'wagePw', '€'), '€50.0K/wk');
  assert.equal(formatDynamicCurrency(2_500, 'wagePw', '€'), '€2.50K/wk');
  assert.equal(formatDynamicCurrency(600, 'wagePw', '€'), '€600/wk');
});

test('re-exported moneyFormat helpers remain available from formatting.ts', () => {
  assert.equal(formatClubMoney(1_500_000, '€'), '€1.50M');
  assert.equal(formatWeeklyAmount(10_257, '£'), '£10,257/wk');
  assert.equal(formatSignedClubMoney(-25_000, '€'), '-€25K');
});

test('R407: formatMonthlyMoney formats exact monthly amounts across GBP, EUR, and USD', () => {
  assert.equal(formatMonthlyMoney(40_000, '£'), '£40,000/mo');
  assert.equal(formatMonthlyMoney(40_000, '€'), '€40,000/mo');
  assert.equal(formatMonthlyMoney(40_000, '$'), '$40,000/mo');
  assert.equal(formatMonthlyMoney(-12_500, '€'), '-€12,500/mo');
  assert.equal(formatMonthlyMoney(0, '$'), '$0/mo');
  assert.equal(formatMonthlyMoney(null, '€'), MISSING_VALUE);
  assert.equal(formatMonthlyMoney(undefined, '$'), MISSING_VALUE);
  assert.equal(formatMonthlyMoney(Number.NaN, '£'), MISSING_VALUE);
});

function findHardcodedGbpLiterals(source: string): Array<{ line: number; text: string }> {
  const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, ' '),
  );
  const lines = withoutBlockComments.split('\n');
  const violations: Array<{ line: number; text: string }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const codeOnly = lines[i].replace(/\/\/.*$/, '');
    if (!codeOnly.includes('£')) continue;
    // Allow currency-symbol character classes used by money/wage parsers (e.g. /[£€$]/).
    const withoutParserCharClasses = codeOnly.replace(/\[[^\]]*£[^\]]*\]/g, '');
    if (withoutParserCharClasses.includes('£')) {
      violations.push({ line: i + 1, text: lines[i].trim() });
    }
  }
  return violations;
}

test('R407: financial and advisory modules contain zero hardcoded £ literals outside comments or parser patterns', () => {
  // Self-check: detector catches hardcoded £ template and string literals, but ignores comments and [£€$] parsers.
  const synthetic = [
    '// Comment mentioning £10,000/wk is allowed',
    '/* Block comment with £0 Free Transfer is allowed */',
    'const rx = /[£€$]\\s*([\\d,]+)/;',
    'const badTemplate = `est. burn £${rate}/mo`;',
    "const badLiteral = '£0 Free Transfer';",
  ].join('\n');
  assert.deepEqual(
    findHardcodedGbpLiterals(synthetic).map((hit) => hit.line),
    [4, 5],
  );

  const guardedModules = [
    './clubFinances.ts',
    './transferAudit.ts',
    './shortlistAdviceEngine.ts',
    './saveJourneyReport.ts',
  ];
  for (const rel of guardedModules) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    const hits = findHardcodedGbpLiterals(src);
    assert.deepEqual(
      hits,
      [],
      `Expected zero hardcoded £ literals in ${rel}, found: ${JSON.stringify(hits)}`,
    );
  }
});

function findUnapprovedExactWeeklyWageCalls(source: string): Array<{ line: number; text: string }> {
  const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, ' '),
  );
  const lines = withoutBlockComments.split('\n');
  const violations: Array<{ line: number; text: string }> = [];
  const exactCallRe = /\b(?:formatExactWeeklyWage|formatWeeklyAmount|formatAnnualMoney)\s*\(/;
  for (let i = 0; i < lines.length; i += 1) {
    const codeOnly = lines[i].replace(/\/\/.*$/, '');
    if (!exactCallRe.test(codeOnly)) continue;
    // Allow exact weekly/annual formatters strictly inside hover tooltip expressions (`title` / `valueTitle` / `Exact:`)
    // within the same statement (stop scanning backward at statement terminators `;`).
    const contextLines: string[] = [codeOnly];
    for (let j = i - 1; j >= Math.max(0, i - 4); j -= 1) {
      const prev = lines[j].replace(/\/\/.*$/, '').trim();
      if (!prev || prev.endsWith(';')) break;
      contextLines.unshift(prev);
    }
    const contextWindow = contextLines.join(' ');
    const isApprovedTooltip =
      /\b(?:title|valueTitle|exactComplianceTitle|payrollExactTitle|wageExactTitle)\s*[:=]/.test(
        contextWindow,
      ) || contextWindow.includes('Exact:');
    if (!isApprovedTooltip) {
      violations.push({ line: i + 1, text: lines[i].trim() });
    }
  }
  return violations;
}

test('R703/R845: primary desktop views do not mix exact weekly or annual currency formatters outside approved hover tooltips', () => {
  const synthetic = [
    "const tooltip = `Exact: ${formatExactWeeklyWage(260_000, '£')}`;",
    "const okTitle = <span title={`Exact: ${formatExactWeeklyWage(12_000, '€')} (${formatAnnualMoney(624_000, '€')})`}>€12.0K/wk</span>;",
    "const badDisplay = <span>{formatExactWeeklyWage(260_000, '£')}</span>;",
    "const badAmount = formatWeeklyAmount(10_000, '£');",
    "const badAnnual = <span>{formatAnnualMoney(520_000, '£')}</span>;",
  ].join('\n');
  assert.deepEqual(
    findUnapprovedExactWeeklyWageCalls(synthetic).map((hit) => hit.line),
    [3, 4, 5],
  );

  const guardedDesktopViews = [
    '../components/analyst/HubFinancesPanel.tsx',
    '../components/StaffDirectory.tsx',
    '../components/recruitment/ShortlistView.tsx',
    '../components/recruitment/ContractExpiryCentre.tsx',
    '../components/ScoutTargetDetailModal.tsx',
    '../components/player-detail/ContractTab.tsx',
    './clubFinances.ts',
    './staffRatings.ts',
    './transferAudit.ts',
    './projectedWageRoom.ts',
    './shortlistAdviceEngine.ts',
  ];
  for (const rel of guardedDesktopViews) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    const hits = findUnapprovedExactWeeklyWageCalls(src);
    assert.deepEqual(
      hits,
      [],
      `Expected zero unapproved formatExactWeeklyWage/formatWeeklyAmount/formatAnnualMoney calls in ${rel}, found: ${JSON.stringify(hits)}`,
    );
  }
});

test('R845: check-formatting-contract catches JSX N/A, lowercase n/a, ternary em-dash, and single-arg formatCompactAnnualMoney while allowing defensive checks', () => {
  const badSource = [
    '<StatusBadge>N/A</StatusBadge>',
    'const label = "Mins n/a";',
    "const slot = count === 0 ? '—' : 'R1';",
    'const annual = formatCompactAnnualMoney(520_000);',
  ].join('\n');
  const badHits: string[] = checkFormattingSource(badSource, 'src/components/SamplePanel.tsx');
  assert.equal(badHits.length, 4);
  assert.match(badHits[0], /\[non-canonical-na\]/);
  assert.match(badHits[1], /\[non-canonical-na\]/);
  assert.match(badHits[2], /\[non-canonical-em-dash-fallback\]/);
  assert.match(badHits[3], /\[single-arg-money-formatter\]/);

  const goodSource = [
    "if (raw === 'N/A' || raw.toLowerCase() === 'n/a') return MISSING_VALUE;",
    'const ok = <StatusBadge>{MISSING_VALUE}</StatusBadge>;',
    'const annual = formatCompactAnnualMoney(520_000, currencySymbol);',
  ].join('\n');
  assert.deepEqual(checkFormattingSource(goodSource, 'src/components/SamplePanel.tsx'), []);
});

test('R877: check-formatting-contract catches utility-layer currency, manual /wk or /yr suffixes, toLocaleDateString, and 1-decimal xG/xA while allowing canonical definitions and safe patterns', () => {
  const badUtilSource = [
    "const label = formatClubMoney(500_000, '£');",
    'const wage = `${formatClubMoney(5_000, currencySymbol)}/wk`;',
    'const deal = `${row.annualValueLabel}/yr`;',
    "const opened = new Date(ts).toLocaleDateString('en-GB');",
    'const xgText = `${player.xG.toFixed(1)} xG`;',
    'const xaText = `${row.xA.toFixed(1)} xA`;',
    'const dateLine = `Updated ${snap.saveDate}`;',
  ].join('\n');
  const utilHits: string[] = checkFormattingSource(badUtilSource, 'src/utils/sampleDriftHelper.ts');
  assert.equal(utilHits.length, 7);
  assert.match(utilHits[0], /\[hardcoded-gbp\]/);
  assert.match(utilHits[1], /\[manual-period-suffix\]/);
  assert.match(utilHits[2], /\[manual-period-suffix\]/);
  assert.match(utilHits[3], /\[locale-date-string\]/);
  assert.match(utilHits[4], /\[one-decimal-xg\]/);
  assert.match(utilHits[5], /\[one-decimal-xg\]/);
  assert.match(utilHits[6], /\[raw-date-display\]/);

  // Negative cases: canonical formatter files are allowlisted, and safe unit labels / regexes / .toFixed(2) pass cleanly.
  assert.deepEqual(
    checkFormattingSource(
      "export const DEFAULT_CURRENCY_SYMBOL = '£';\nconst out = `${currencySymbol}0/wk`;",
      'src/utils/formatting.ts',
    ),
    [],
  );
  const safeComponentSource = [
    'const header = `Wage (${currencySymbol}/wk)`;',
    'const cleaned = text.replace(/\\s+([.,])/g, "$1");',
    'const xgText = `${player.xG.toFixed(2)} xG`;',
    'const runway = `${months.toFixed(1)} mo`;',
    'const opened = `Opened ${formatDisplayDate(iso)}`;',
  ].join('\n');
  assert.deepEqual(checkFormattingSource(safeComponentSource, 'src/components/CleanPanel.tsx'), []);
});

test('R914: formatPlayedMinutes formats finite non-negative minutes with canonical m suffix and MISSING_VALUE for invalid inputs', () => {
  assert.equal(formatPlayedMinutes(0), '0m');
  assert.equal(formatPlayedMinutes(90), '90m');
  assert.equal(formatPlayedMinutes(1440), '1,440m');
  assert.equal(formatPlayedMinutes(92.6), '93m');
  assert.equal(formatPlayedMinutes(-5), MISSING_VALUE);
  assert.equal(formatPlayedMinutes(Number.NaN), MISSING_VALUE);
  assert.equal(formatPlayedMinutes(Number.POSITIVE_INFINITY), MISSING_VALUE);
  assert.equal(formatPlayedMinutes(null), MISSING_VALUE);
  assert.equal(formatPlayedMinutes(undefined), MISSING_VALUE);
});

test('R914: check-formatting-contract catches generic-variable .toFixed(1) inside xG switch branches/formatters and enforces pruned allowlists', () => {
  const badXgSwitch = [
    'function formatMetric(metric: string, value: number) {',
    '  switch (metric) {',
    "    case 'finishing_vs_xg':",
    '      return value.toFixed(1);',
    "    case 'runway':",
    '      return value.toFixed(1);',
    '  }',
    '}',
  ].join('\n');
  const switchHits: string[] = checkFormattingSource(badXgSwitch, 'src/utils/playerLeaderboard.ts');
  assert.equal(switchHits.length, 1);
  assert.match(switchHits[0], /:4 \[one-decimal-xg\]/);

  const badXgFallthrough = [
    'switch (metric) {',
    "  case 'finishing_vs_xg':",
    "  case 'peer_adjusted_rating': {",
    "    const decimals = metric === 'finishing_vs_xg' ? 1 : 2;",
    '    return value.toFixed(decimals);',
    '  }',
    '}',
  ].join('\n');
  const fallthroughHits: string[] = checkFormattingSource(
    badXgFallthrough,
    'src/utils/playerLeaderboard.ts',
  );
  assert.equal(fallthroughHits.length, 1);
  assert.match(fallthroughHits[0], /\[one-decimal-xg\]/);

  const badXgFn = [
    'function formatXgDelta(value: number) {',
    '  return value.toFixed(1);',
    '}',
    'const formatExpectedGoals = (v: number) => v.toFixed(1);',
  ].join('\n');
  const fnHits: string[] = checkFormattingSource(badXgFn, 'src/utils/metricHelper.ts');
  assert.equal(fnHits.length, 2);
  for (const hit of fnHits) {
    assert.match(hit, /\[one-decimal-xg\]/);
  }

  // Pruned ONE_DECIMAL_XG_ALLOWLIST and PERIOD_SUFFIX_DEFINITION_ALLOWLIST entries are now enforced.
  assert.equal(
    checkFormattingSource('const s = `${xGForTotal.toFixed(1)}`;', 'src/utils/reportExport.ts')
      .length,
    1,
  );
  assert.equal(
    checkFormattingSource(
      'const s = `${clinical.xG.toFixed(1)}`;',
      'src/utils/seasonRecapAwards.ts',
    ).length,
    1,
  );
  assert.ok(
    checkFormattingSource(
      'const w = `${currencySymbol}${wage}/wk`;',
      'src/utils/recruitmentHelpers.ts',
    ).some((h) => h.includes('[manual-period-suffix]')),
  );
  assert.ok(
    checkFormattingSource(
      'const w = `+${currencySymbol}${rounded}/wk`;',
      'src/utils/transferPlan.ts',
    ).some((h) => h.includes('[manual-period-suffix]')),
  );

  // Two-decimal formatting inside xG switch branches and formatters passes cleanly.
  const cleanXgCode = [
    'function formatXgDelta(value: number) {',
    '  return value.toFixed(2);',
    '}',
    'switch (metric) {',
    "  case 'finishing_vs_xg':",
    '    return value.toFixed(2);',
    "  case 'runway':",
    '    return value.toFixed(1);',
    '}',
  ].join('\n');
  assert.deepEqual(checkFormattingSource(cleanXgCode, 'src/utils/playerLeaderboard.ts'), []);
});

test('desktop formatting contract guard catches bare raw dates, cardIntelligenceEngine manual wages, /mo & per-week prose, inline xG .toFixed(1), and raw minutes units', () => {
  // 1. raw-date-display: bare saveDate, fromDate, toDate, and previousExpires/currentExpires
  const rawDateCases = [
    '<span>Save Date: {saveDate}</span>',
    '<div>No relegated clubs between {fromDate} and {toDate}</div>',
    "<span>{saveDate || 'Save date not shared'}</span>",
    'const msg = `last updated on ${saveDate}`;',
    '<span>Exp: {c.previousExpires} → {c.currentExpires}</span>',
    '<span>Exp: {previousExpires} → {currentExpires}</span>',
  ];
  for (const snippet of rawDateCases) {
    const hits: string[] = checkFormattingSource(snippet, 'src/components/ExamplePanel.tsx');
    assert.ok(
      hits.some((h) => h.includes('[raw-date-display]')),
      `Expected [raw-date-display] for: ${snippet}`,
    );
  }

  // Non-display prop forwarding, destructuring, object shorthand, cache keys, and formatted dates must not trigger false positives.
  const cleanDateCases = [
    'const Foo = ({ saveDate, fromDate, toDate }: Props) => {',
    'const { saveDate } = props;',
    'const opts = saveDate ? { saveDate } : undefined;',
    'return <Child saveDate={saveDate} fromDate={fromDate} />;',
    'const cacheKey = `${clubName}|${saveDate}|${runCount}`;',
    '<span>Save Date: {formatDisplayDate(saveDate)}</span>',
    '<span>Exp: {formatDisplayDate(c.previousExpires)} → {formatDisplayDate(c.currentExpires)}</span>',
    "<span>{saveDate ? formatDisplayDate(saveDate) : 'Save date not shared'}</span>",
  ];
  assert.deepEqual(
    checkFormattingSource(cleanDateCases.join('\n'), 'src/components/ExamplePanel.tsx'),
    [],
  );

  // 2. cardIntelligenceEngine.ts is no longer exempt from manual-period-suffix
  const cardIntelHits: string[] = checkFormattingSource(
    'const w = `+${currencySymbol}${comparison.wageDelta}/wk`;',
    'src/utils/cardIntelligenceEngine.ts',
  );
  assert.ok(cardIntelHits.some((h) => h.includes('[manual-period-suffix]')));

  // 3. manual-period-suffix: raw /mo concatenation and prose "per week" interpolations
  const monthlyHit: string[] = checkFormattingSource(
    'const label = `${currencySymbol}${monthlyBurnRate.toLocaleString()}/mo`;',
    'src/utils/clubFinances.ts',
  );
  assert.ok(monthlyHit.some((h) => h.includes('[manual-period-suffix]')));

  const perWeekLessHit: string[] = checkFormattingSource(
    'const detail = `costs ${formatWeeklyWage(saving, currencySymbol)} less per week`;',
    'src/utils/headToHeadComparison.ts',
  );
  assert.ok(perWeekLessHit.some((h) => h.includes('[manual-period-suffix]')));

  const perWeekDeltaHit: string[] = checkFormattingSource(
    'const detail = `adds ${Math.abs(wageDelta)} per week`;',
    'src/utils/transferPlan.ts',
  );
  assert.ok(perWeekDeltaHit.some((h) => h.includes('[manual-period-suffix]')));

  // Legitimate static prose labels and compact formatClubMoney/formatSignedClubMoney /mo labels pass cleanly.
  const cleanPeriodCases = [
    'const hint = "Enter weekly wage budget per week";',
    'const unit = `Wage (${currencySymbol}/mo)`;',
    'const net = `${formatSignedClubMoney(avgNet, currencySymbol)}/mo`;',
  ];
  assert.deepEqual(
    checkFormattingSource(cleanPeriodCases.join('\n'), 'src/utils/clubFinances.ts'),
    [],
  );

  // 4. one-decimal-xg: generic diff.toFixed(1) on lines mentioning xG or xA
  const xgDiffHits: string[] = checkFormattingSource(
    [
      'const clinical = `Clinical — scoring +${diff.toFixed(1)} above xG`;',
      'const cold = `Cold finishing — ${diff.toFixed(1)} below xG`;',
      'const xaNote = `xA delta: ${diff.toFixed(1)}`;',
    ].join('\n'),
    'src/utils/playerCardAnalysis.ts',
  );
  assert.equal(xgDiffHits.length, 3);
  for (const hit of xgDiffHits) {
    assert.match(hit, /\[one-decimal-xg\]/);
  }

  // Multi-metric line with .toFixed(1) for xPts and .toFixed(2) for xG must not false-positive.
  const cleanMultiMetric =
    'const v = `You are ${Math.abs(pointsDelta).toFixed(1)} pts below xPts and ${Math.abs(finishingDelta).toFixed(2)} goals under xG.`;';
  assert.deepEqual(checkFormattingSource(cleanMultiMetric, 'src/utils/seasonInsights.ts'), []);

  // 5. raw-minutes-unit: raw "mins" or prime "'" suffixes
  const rawMinutesCases = [
    '<div>{target.seasonStats.minutes.toLocaleString()} mins</div>',
    '<div>{item.minutes} mins</div>',
    'const label = `${prospect.minutes} mins`;',
    "const summary = `${p.goals}G/${p.assists}A in ${p.minutes}'`;",
  ];
  for (const snippet of rawMinutesCases) {
    const hits: string[] = checkFormattingSource(snippet, 'src/components/ExampleModal.tsx');
    assert.ok(
      hits.some((h) => h.includes('[raw-minutes-unit]')),
      `Expected [raw-minutes-unit] for: ${snippet}`,
    );
  }

  // Canonical formatPlayedMinutes and non-numeric prose/possessives pass cleanly.
  const cleanMinutesCases = [
    '<div>{formatPlayedMinutes(target.seasonStats.minutes)}</div>',
    "const note = `${player.name}'s contract expires soon`;",
    'const label = "Minutes played";',
  ];
  assert.deepEqual(
    checkFormattingSource(cleanMinutesCases.join('\n'), 'src/components/ExampleModal.tsx'),
    [],
  );

  // R935: expanded raw-minutes-unit catches MISSING_VALUE mins, camelCase apostrophes,
  // plus-sign thresholds, adjective-qualified mins, full-word minutes, and pruned desktop files.
  const expandedBadMinutesCases = [
    '<span>Season: {MISSING_VALUE} mins</span>',
    "const label = `Min ${minMinutes.toLocaleString()}'`;",
    'const reason = `Only ${minutes} competitive mins so far`;',
    'const guard = `Not enough teammates with ${MIN_OUTPUT_PIZZA_MINUTES}+ mins`;',
    'const rationale = `Standout performer logging ${ypots.minutes} minutes`;',
  ];
  for (const snippet of expandedBadMinutesCases) {
    const hits: string[] = checkFormattingSource(snippet, 'src/utils/loanWatch.ts');
    assert.ok(
      hits.some((h) => h.includes('[raw-minutes-unit]')),
      `Expected [raw-minutes-unit] for: ${snippet}`,
    );
  }

  for (const rel of [
    'src/components/charts/AgeMinutesCurveChart.tsx',
    'src/components/LeaguePlayerLeadersView.tsx',
    'src/utils/loanWatch.ts',
    'src/utils/managerActionRadar.ts',
    'src/utils/managerReportCard.ts',
    'src/utils/mentoringOptimizer.ts',
    'src/utils/playerOutputPizza.ts',
    'src/utils/seasonRecapAwards.ts',
  ]) {
    const hits: string[] = checkFormattingSource('const x = `${minutes} mins`;', rel);
    assert.ok(
      hits.some((h) => h.includes('[raw-minutes-unit]')),
      `Expected [raw-minutes-unit] for pruned desktop file ${rel}`,
    );
  }

  // Non-workload English prose and percentage shares must not false-positive.
  const expandedCleanCases = [
    'const reason = `Only ${formatPlayedMinutes(minutes)} so far — not the development minutes agreed.`;',
    'const share = `${Math.round(lead.actualMinutesSharePct)}% mins vs target`;',
    'const header = "No competitive minutes logged yet on loan";',
  ];
  assert.deepEqual(
    checkFormattingSource(expandedCleanCases.join('\n'), 'src/utils/loanWatch.ts'),
    [],
  );
});

test('R778: formatOrdinal normalizes negative and fractional inputs and handles English teen suffixes', () => {
  assert.equal(formatOrdinal(1), '1st');
  assert.equal(formatOrdinal(2), '2nd');
  assert.equal(formatOrdinal(3), '3rd');
  assert.equal(formatOrdinal(4), '4th');
  assert.equal(formatOrdinal(11), '11th');
  assert.equal(formatOrdinal(12), '12th');
  assert.equal(formatOrdinal(13), '13th');
  assert.equal(formatOrdinal(21), '21st');
  assert.equal(formatOrdinal(22), '22nd');
  assert.equal(formatOrdinal(23), '23rd');
  assert.equal(formatOrdinal(111), '111th');
  assert.equal(formatOrdinal(-3), '3rd');
  assert.equal(formatOrdinal(2.9), '2nd');
  assert.equal(formatOrdinal(-12.7), '12th');
});

test('R778: escapeHtml escapes HTML/XML entities with &#39; and coerces nullish values', () => {
  assert.equal(
    escapeHtml('<script>alert("x" & \'y\')</script>'),
    '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;',
  );
  assert.equal(escapeHtml(null as unknown as string), '');
  assert.equal(escapeHtml(undefined as unknown as string), '');
});

test('R977: unsigned zero in formatSignedClubMoney and hardened formatting contract rules', () => {
  assert.equal(formatSignedClubMoney(0, '£'), '£0');
  assert.equal(formatSignedClubMoney(-0, '€'), '€0');
  assert.equal(formatSignedClubMoney(0.2, '$'), '$0');
  assert.equal(formatSignedClubMoney(12_000, '£'), '+£12K');
  assert.equal(formatSignedClubMoney(-1_200_000, '€'), '-€1.20M');

  // 1. Manual ${currencySymbol} amount interpolation
  const manualCurrencyHits: string[] = checkFormattingSource(
    [
      'const a = `${currencySymbol}${amount.toLocaleString()}`;',
      'const b = `${currencySymbol}300M cap`;',
    ].join('\n'),
    'src/utils/recruitmentHelpers.ts',
  );
  assert.equal(manualCurrencyHits.length, 2);
  assert.ok(manualCurrencyHits.every((h) => h.includes('[manual-currency-interpolation]')));

  // Unit-only currency labels remain allowed
  assert.deepEqual(
    checkFormattingSource(
      'const u = `Wage (${currencySymbol}/wk)`;',
      'src/utils/recruitmentHelpers.ts',
    ),
    [],
  );

  // 2. Variable-held /wk suffix
  const varPeriodHits: string[] = checkFormattingSource(
    "const suffix = clause.category === 'wage_rise' ? '/wk' : '';",
    'src/utils/contractClauseFormat.ts',
  );
  assert.ok(varPeriodHits.some((h) => h.includes('[variable-period-suffix]')));

  // 3. Single-dash '-' missing-value fallback
  const singleDashHits: string[] = checkFormattingSource(
    "const msg = `Rating ${player.rating ?? '-'}`;",
    'src/utils/fmFileImporter.ts',
  );
  assert.ok(singleDashHits.some((h) => h.includes('[non-canonical-single-dash-fallback]')));

  // Sign ternaries must not trigger single-dash fallback
  assert.deepEqual(
    checkFormattingSource("const sign = amount > 0 ? '+' : '-';", 'src/utils/example.ts'),
    [],
  );

  // 4. Raw date properties .expires, .latestSnapshotDate, .verifiedDate
  for (const snippet of [
    'const s = `Ends ${deal.expires}`;',
    '<span>{selected.latestSnapshotDate}</span>',
    '<span>Verified {entry.verifiedDate}</span>',
  ]) {
    const hits: string[] = checkFormattingSource(snippet, 'src/components/ExamplePanel.tsx');
    assert.ok(
      hits.some((h) => h.includes('[raw-date-display]')),
      `Expected hit for: ${snippet}`,
    );
  }

  // 5. Multi-line JSX apostrophe-entity minutes
  const multilineMinutesHits: string[] = checkFormattingSource(
    ['<p>', '  at least {minMinutes.toLocaleString()}', '  &apos; played.', '</p>'].join('\n'),
    'src/components/LeaguePlayerLeadersView.tsx',
  );
  assert.ok(multilineMinutesHits.some((h) => h.includes('[raw-minutes-unit]')));
});

test('R983: formatSignedInt formats signed integers with optional suffix, unsigned zero, and MISSING_VALUE guards', () => {
  assert.equal(formatSignedInt(5), '+5');
  assert.equal(formatSignedInt(-3), '-3');
  assert.equal(formatSignedInt(0), '0');
  assert.equal(formatSignedInt(-0), '0');
  assert.equal(formatSignedInt(-0.4), '0');
  assert.equal(formatSignedInt(0.4), '0');
  assert.equal(formatSignedInt(4, { suffix: '%' }), '+4%');
  assert.equal(formatSignedInt(-2, { suffix: '%' }), '-2%');
  assert.equal(formatSignedInt(0, { suffix: '%' }), '0%');
  assert.equal(formatSignedInt(null), MISSING_VALUE);
  assert.equal(formatSignedInt(undefined), MISSING_VALUE);
  assert.equal(formatSignedInt(Number.NaN), MISSING_VALUE);
  assert.equal(formatSignedInt(Number.POSITIVE_INFINITY), MISSING_VALUE);
  assert.equal(formatSignedInt(Number.NEGATIVE_INFINITY), MISSING_VALUE);
});

test('R983: formatSignedDecimal pre-rounds before sign, preserves unsigned zero by default, and supports zeroSign plus', () => {
  assert.equal(formatSignedDecimal(1.234, 2), '+1.23');
  assert.equal(formatSignedDecimal(-1.234, 2), '-1.23');
  assert.equal(formatSignedDecimal(0.5, 1), '+0.5');
  assert.equal(formatSignedDecimal(-0.5, 1), '-0.5');
  assert.equal(formatSignedDecimal(0, 2), '0.00');
  assert.equal(formatSignedDecimal(-0, 2), '0.00');
  assert.equal(formatSignedDecimal(-0.004, 2), '0.00');
  assert.equal(formatSignedDecimal(0.004, 2), '0.00');
  assert.equal(formatSignedDecimal(-0.006, 2), '-0.01');
  assert.equal(formatSignedDecimal(-0.004, 2, { zeroSign: 'plus' }), '+0.00');
  assert.equal(formatSignedDecimal(0, 1, { zeroSign: 'plus' }), '+0.0');
  assert.equal(formatSignedDecimal(0, 1, { zeroSign: 'none' }), '0.0');
  assert.equal(formatSignedDecimal(null, 2), MISSING_VALUE);
  assert.equal(formatSignedDecimal(undefined, 2), MISSING_VALUE);
  assert.equal(formatSignedDecimal(Number.NaN, 2), MISSING_VALUE);
  assert.equal(formatSignedDecimal(Number.POSITIVE_INFINITY, 2), MISSING_VALUE);
  assert.equal(formatSignedDecimal(Number.NEGATIVE_INFINITY, 2), MISSING_VALUE);
});
