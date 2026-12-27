import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildCashflowLedgerSummary,
  buildClubFinancesPanel,
  buildFinancesPanelFromSave,
  buildSponsorshipPanelRows,
  classifyWageCompliance,
  computeSquadWageSubtotal,
  filterUsableSponsorshipDeals,
  formatClubMoney,
  formatFinanceMonthLabel,
  formatScoutingBudgetLabel,
  formatSignedClubMoney,
  formatSponsorKindLabel,
  formatWageComplianceSummary,
  formatWeeklyAmount,
  parseSignedMoneyValue,
  parseWageSpendTriple,
  resolveCanonicalBalanceNum,
  resolveCanonicalClubFinances,
} from './clubFinances.ts';
import { formatWeeklyWage } from './formatting.ts';

test('parseSignedMoneyValue parses positive, negative, bracketed, and scaled money strings', () => {
  assert.equal(parseSignedMoneyValue('-£749K'), -749_000);
  assert.equal(parseSignedMoneyValue('£-749K'), -749_000);
  assert.equal(parseSignedMoneyValue('€-802K'), -802_000);
  assert.equal(parseSignedMoneyValue('$-1.50M'), -1_500_000);
  assert.equal(parseSignedMoneyValue('(£749K)'), -749_000);
  assert.equal(parseSignedMoneyValue('£1.50M'), 1_500_000);
  assert.equal(parseSignedMoneyValue('-€802K'), -802_000);
  assert.equal(parseSignedMoneyValue('£12,400'), 12_400);
  assert.equal(parseSignedMoneyValue('--'), null);
  assert.equal(parseSignedMoneyValue(null), null);
});

test('parseWageSpendTriple extracts payroll/budget pairs and single values', () => {
  assert.deepEqual(parseWageSpendTriple('£10,257 / £10,203 p/w (-£54 p/w)'), {
    payroll: 10_257,
    budget: 10_203,
  });
  assert.deepEqual(parseWageSpendTriple('£8,500 p/w'), {
    payroll: 8_500,
    budget: null,
  });
  assert.deepEqual(parseWageSpendTriple('--'), {
    payroll: null,
    budget: null,
  });
});

test('formatClubMoney stays exact and formatWeeklyWage is the single shared wage formatter', () => {
  assert.equal(formatClubMoney(1_550_000), '£1.55M');
  assert.equal(formatClubMoney(-749_400), '-£749K');
  assert.equal(formatClubMoney(450), '£450');
  assert.equal(formatClubMoney(null), '--');

  // Imported from squadViewHelpers: clubFinances no longer exports a competing formatter.
  assert.equal(formatWeeklyWage(10_257), '£10.3K/wk');
  assert.equal(formatWeeklyWage(450), '£450/wk');
  assert.equal(formatWeeklyWage(0), '--');
  assert.equal(formatWeeklyWage(undefined), '--');
});

test('resolveCanonicalBalanceNum obeys strict priority order (finances > monthly > meta > label)', () => {
  assert.equal(
    resolveCanonicalBalanceNum({
      financesBalance: -749_000,
      monthlyFinances: [
        { month: '2027-03', balance: -760_000, wageSpend: 40_000, netCashflow: -10_000 },
      ],
      metaBalance: -802_000,
      balanceLabel: '-£900K',
    }),
    -749_000,
  );

  assert.equal(
    resolveCanonicalBalanceNum({
      monthlyFinances: [
        { month: '2027-02', balance: -710_000, wageSpend: 40_000, netCashflow: -15_000 },
        { month: '2027-03', balance: -760_000, wageSpend: 40_000, netCashflow: -10_000 },
      ],
      metaBalance: -802_000,
    }),
    -760_000,
  );

  assert.equal(
    resolveCanonicalBalanceNum({ metaBalance: -802_000, balanceLabel: '-£900K' }),
    -802_000,
  );

  assert.equal(resolveCanonicalBalanceNum({ balanceLabel: '-£900K' }), -900_000);
});

test('classifyWageCompliance separates under-budget, minor near-cap variance, and material breach', () => {
  const under = classifyWageCompliance(9_500, 10_000);
  assert.equal(under.severity, 'under');
  assert.equal(under.isOverWageBudget, false);
  assert.equal(under.wageHeadroomWeekly, 500);

  // £54 over £10,203 is 0.5% (within max(£150, 3%) minor tolerance)
  const minor = classifyWageCompliance(10_257, 10_203);
  assert.equal(minor.severity, 'minor_over');
  assert.equal(minor.isOverWageBudget, true);
  assert.equal(minor.isMateriallyOverWageBudget, false);

  // £1,200 over £10,000 is 12% -> genuine material breach
  const material = classifyWageCompliance(11_200, 10_000);
  assert.equal(material.severity, 'over');
  assert.equal(material.isMateriallyOverWageBudget, true);

  assert.equal(classifyWageCompliance(null, 10_000).severity, 'unknown');
});

test('resolveCanonicalClubFinances produces unified balance, wage compliance, and runway fields', () => {
  const resolved = resolveCanonicalClubFinances({
    financesBalance: -240_000,
    wageSpendLabel: '£10,257 / £10,203 p/w',
    transferBudgetRemaining: 25_000,
    financialRunway: {
      currentBalance: -240_000,
      monthlyBurnRate: 30_000,
      runwayMonths: 8,
      status: 'Warning',
    },
  });

  assert.equal(resolved.balanceNum, -240_000);
  assert.equal(resolved.balanceLabel, '-£240K');
  assert.equal(resolved.isInDebt, true);
  assert.equal(resolved.wageComplianceSeverity, 'minor_over');
  assert.equal(resolved.wageComplianceLabel, formatWageComplianceSummary(10_257, 10_203));
  assert.equal(resolved.monthlyBurnRate, 30_000);
  assert.equal(resolved.monthlyBurnLabel, '£30,000/mo');
  assert.equal(resolved.runwayStatus, 'Warning');
});

test('computeSquadWageSubtotal labels a partial sum and never claims club payroll', () => {
  const complete = computeSquadWageSubtotal([1200, 800, 500]);
  assert.equal(complete.count, 3);
  assert.equal(complete.knownWeekly, 2500);
  assert.equal(complete.missingWageCount, 0);
  assert.equal(complete.label, '£2.50K/wk');

  const partial = computeSquadWageSubtotal([1200, null, undefined]);
  assert.equal(partial.knownWeekly, 1200);
  assert.equal(partial.missingWageCount, 2);
  assert.equal(partial.label, '£1.20K/wk known (2 of 3 with no weekly wage — youth/amateur/loan)');

  assert.equal(computeSquadWageSubtotal([]).label, '--');
  assert.equal(computeSquadWageSubtotal(null).label, '--');
  assert.equal(computeSquadWageSubtotal([1200, 800], '€').label, '€2.00K/wk');
});

test('parseWageSpendTriple scales K/M suffixes and supports both /wk and legacy p/w', () => {
  const euroCompact = parseWageSpendTriple('€248K / €273.8K/wk (+€25.8K/wk)');
  assert.equal(euroCompact.payroll, 248_000);
  assert.equal(euroCompact.budget, 273_800);

  const singleCompact = parseWageSpendTriple('€248K/wk');
  assert.equal(singleCompact.payroll, 248_000);
  assert.equal(singleCompact.budget, null);

  const millionCompact = parseWageSpendTriple('£1.2M / £1.5M/wk');
  assert.equal(millionCompact.payroll, 1_200_000);
  assert.equal(millionCompact.budget, 1_500_000);

  const legacyPw = parseWageSpendTriple('£10,257 / £10,203 p/w (-£54 p/w)');
  assert.equal(legacyPw.payroll, 10_257);
  assert.equal(legacyPw.budget, 10_203);

  assert.equal(
    formatWageComplianceSummary(248_000, 273_800, '€'),
    '€248.0K / €273.8K/wk (+€25.8K/wk)',
  );
  assert.equal(formatWageComplianceSummary(10_257, 10_203, '£'), '£10.3K / £10.2K/wk (-£54/wk)');
  assert.equal(formatWageComplianceSummary(null, null, '€'), '--');
});

test('buildClubFinancesPanel assembles cash, payroll, and sponsorship rows', () => {
  const panel = buildClubFinancesPanel({
    financesBalance: -749_000,
    monthlyFinances: [
      { month: '2027-08', balance: 300_000, wageSpend: 42_000, netCashflow: -100_000 },
      { month: '2027-09', balance: 200_000, wageSpend: 42_000, netCashflow: -100_000 },
    ],
    wagePayrollWeekly: 10_257,
    wageBudgetWeekly: 10_203,
    transferBudgetRemaining: 250_000,
    financialRunway: {
      currentBalance: -749_000,
      monthlyBurnRate: 100_000,
      runwayMonths: 1,
      status: 'Critical',
    },
    staff: [{ wagePw: 400 }, { wagePw: null }],
    playerWages: [1_200, 800, null],
    sponsorships: [
      {
        name: 'Kit Deal',
        type: 'Main',
        annualValue: 1_500_000,
        expires: '30/06/2028',
      },
      {
        name: 'Ended Deal',
        type: 'Secondary',
        annualValue: null,
        expires: '--',
        dates_reordered: true,
      },
    ],
  });

  assert.equal(panel.cash.balanceLabel, '-£749K');
  assert.equal(panel.cash.isInDebt, true);
  assert.equal(panel.cash.monthlyNetAmount, -100_000);
  assert.equal(panel.cash.monthlyNetLabel, '-£100K/mo');
  assert.equal(panel.cash.runwayStatus, 'Critical');
  assert.match(panel.cash.runwayWarning ?? '', /Critical runway/);

  assert.equal(panel.payroll.clubPayrollLabel, '£10.3K/wk');
  assert.equal(panel.payroll.wageBudgetLabel, '£10.2K/wk');
  assert.equal(panel.payroll.wageSeverity, 'minor_over');
  assert.equal(panel.payroll.staffPayrollLabel, '£400/wk known (1 of 2 without wage)');
  assert.equal(panel.payroll.staffMissingWageCount, 1);
  assert.equal(
    panel.payroll.squadWageSubtotalLabel,
    '£2.00K/wk known (1 of 3 with no weekly wage — youth/amateur/loan)',
  );
  assert.equal(panel.payroll.squadWageMissingCount, 1);

  assert.equal(panel.sponsorships.length, 2);
  assert.equal(panel.sponsorships[0].name, 'Kit Deal');
  assert.equal(panel.sponsorships[0].annualValueLabel, '£1.50M');
  assert.equal(panel.sponsorships[1].datesReordered, true);
  assert.equal(panel.sponsorships[1].annualValueLabel, '--');
});

test('buildClubFinancesPanel reads fmsave snake_case sponsorship fields', () => {
  const panel = buildClubFinancesPanel({
    sponsorships: [
      {
        club_uid: 18104898,
        club_name: 'KVV Zelzate',
        kind: { label: 1, raw: 1 },
        start: '2027-05-23',
        end: '2030-05-23',
        total_value: 681435,
        annual_value: 227145,
        dates_reordered: false,
      },
    ] as never,
  });

  assert.equal(panel.sponsorships.length, 1);
  assert.equal(panel.sponsorships[0].name, 'Main Kit');
  assert.equal(panel.sponsorships[0].type, 'Main Kit');
  assert.equal(panel.sponsorships[0].annualValueLabel, '£227K');
  assert.equal(panel.sponsorships[0].start, '2027-05-23');
  assert.equal(panel.sponsorships[0].expires, '2030-05-23');
  assert.equal(panel.sponsorships[0].datesReordered, false);
});

test('buildSponsorshipPanelRows is the shared UI/Analyst row formatter', () => {
  const rows = buildSponsorshipPanelRows(
    filterUsableSponsorshipDeals([
      {
        club_name: 'KVV Zelzate',
        annual_value: 227145,
        end: '2030-05-23',
        dates_reordered: false,
      },
      {
        club_name: 'KVV Zelzate',
        annual_value: 2248,
        end: '2032-08-31',
        dates_reordered: true,
      },
    ]) ?? [],
  );

  assert.deepEqual(rows, [
    {
      name: 'Sponsorship 1',
      type: 'Sponsorship',
      annualValue: 227145,
      annualValueLabel: '£227K',
      start: '--',
      expires: '2030-05-23',
      datesReordered: false,
    },
    {
      name: 'Sponsorship 2',
      type: 'Sponsorship',
      annualValue: 2248,
      annualValueLabel: '£2K',
      start: '--',
      expires: '2032-08-31',
      datesReordered: true,
    },
  ]);

  const dmyRows = buildSponsorshipPanelRows([
    {
      name: 'Kit Sponsor',
      type: 'Kit',
      annualValue: 500_000,
      start: '01/07/2026',
      expires: '30/06/2029',
    },
  ]);
  assert.equal(dmyRows[0]?.start, '2026-07-01');
  assert.equal(dmyRows[0]?.expires, '2029-06-30');
});

test('buildClubFinancesPanel degrades to explicit gaps when the save has no finances', () => {
  const panel = buildClubFinancesPanel({});
  assert.equal(panel.cash.balanceLabel, '--');
  assert.equal(panel.cash.monthlyNetLabel, '--');
  assert.equal(panel.cash.runwayStatus, null);
  assert.equal(panel.cash.runwayWarning, null);
  assert.equal(panel.payroll.clubPayrollLabel, '--');
  assert.equal(panel.payroll.staffPayrollLabel, '--');
  assert.equal(panel.payroll.squadWageSubtotalLabel, '--');
  assert.deepEqual(panel.sponsorships, []);
});

test('formatWeeklyAmount prints an exact weekly figure and refuses to invent one', () => {
  assert.equal(formatWeeklyAmount(1234), '£1,234/wk');
  assert.equal(formatWeeklyAmount(1234.6), '£1,235/wk');
  assert.equal(formatWeeklyAmount(0), '£0/wk');
  assert.equal(formatWeeklyAmount(2000, '€'), '€2,000/wk');
  assert.equal(formatWeeklyAmount(null), '--');
  assert.equal(formatWeeklyAmount(undefined), '--');
  assert.equal(formatWeeklyAmount(Number.NaN), '--');
});

test('formatSignedClubMoney marks the direction of a change in compact money', () => {
  assert.equal(formatSignedClubMoney(12_400), '+£12K');
  assert.equal(formatSignedClubMoney(1_200_000), '+£1.20M');
  assert.equal(formatSignedClubMoney(950), '+£950');
  assert.equal(formatSignedClubMoney(0), '+£0');
  assert.equal(formatSignedClubMoney(-802_000), '-£802K');
  assert.equal(formatSignedClubMoney(-500, '€'), '-€500');
  assert.equal(formatSignedClubMoney(null), '--');
  assert.equal(formatSignedClubMoney(undefined), '--');
  assert.equal(formatSignedClubMoney(Number.NaN), '--');
  assert.equal(formatClubMoney(undefined), '--');
  assert.equal(formatClubMoney(1_500, '€'), '€2K');
});

test('money and attribute formatting stay in one place', () => {
  const root = process.cwd();
  const walk = (dir: string): string[] =>
    fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const rel = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(rel);
      return /\.(ts|tsx)$/.test(entry.name) ? [rel] : [];
    });

  const files = walk('src').filter((rel) => !/\.test\.tsx?$/.test(rel));
  const offenders: string[] = [];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    const isMoneyHome = rel === path.join('src', 'utils', 'moneyFormat.ts');
    const isClampHome = rel === path.join('src', 'types', 'fmSave.ts');
    if (
      !isMoneyHome &&
      /function format(?:ClubMoney|SignedClubMoney|WeeklyAmount|CompactMoney|CompactMoneyDelta|WeeklyExact|WeeklyMoney)\b/.test(
        text,
      )
    ) {
      offenders.push(`${rel} defines its own compact or weekly money formatter`);
    }
    if (!isClampHome && /Math\.max\(1,\s*Math\.min\(20,\s*Math\.round\(/.test(text)) {
      offenders.push(`${rel} repeats the 1-20 attribute clamp`);
    }
    for (const line of text.split('\n')) {
      if (line.includes('£${') && /[)}]k(?=\/wk|\s\/\s?(?:3y|1y)|\sper\b)/.test(line)) {
        offenders.push(`${rel} prints a lowercase money unit: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('formatScoutingBudgetLabel formats total and remaining scouting budget cleanly (R68)', () => {
  assert.equal(formatScoutingBudgetLabel(12000, 4500), '£5K left of £12K');
  assert.equal(formatScoutingBudgetLabel(null, 3000), '£3K left');
  assert.equal(formatScoutingBudgetLabel(8000, null), '£8K');
  assert.equal(formatScoutingBudgetLabel(null, null), '--');
});

test('formatSponsorKindLabel maps fmsave IntEnum codes and string names cleanly (R94, R110)', () => {
  assert.equal(formatSponsorKindLabel({ label: 1, raw: 1 }), 'Main Kit');
  assert.equal(formatSponsorKindLabel({ label: 'MAIN_KIT', raw: 1 }), 'Main Kit');
  assert.equal(formatSponsorKindLabel({ label: 12, raw: 12 }), 'Shorts');
  assert.equal(formatSponsorKindLabel({ label: 13, raw: 13 }), 'Training Kit');
  assert.equal(formatSponsorKindLabel({ label: 'TRAINING_KIT', raw: 13 }), 'Training Kit');
  assert.equal(formatSponsorKindLabel({ label: 19, raw: 19 }), 'Shirt Sleeve');
  assert.equal(formatSponsorKindLabel({ label: 'SHIRT_SLEEVE', raw: 19 }), 'Shirt Sleeve');
  assert.equal(formatSponsorKindLabel({ label: 22, raw: 22 }), 'Kit Manufacturer');
  assert.equal(formatSponsorKindLabel({ label: -1, raw: 14 }), null);
  assert.equal(formatSponsorKindLabel('UNKNOWN'), null);

  const rows = buildSponsorshipPanelRows([
    {
      kind: { label: 1, raw: 1 },
      start: '2027-05-23',
      end: '2030-05-23',
      annual_value: 227145,
    },
    {
      kind: { label: -1, raw: 14 },
      start: '2027-09-01',
      end: '2032-08-31',
      annual_value: 2248,
    },
  ]);
  assert.equal(rows[0].name, 'Main Kit');
  assert.equal(rows[0].type, 'Main Kit');
  assert.equal(rows[0].start, '2027-05-23');
  assert.equal(rows[0].expires, '2030-05-23');
  assert.equal(rows[0].annualValueLabel, '£227K');
  assert.equal(rows[1].name, 'Sponsorship 2');
  assert.equal(rows[1].type, 'Sponsorship');
});

test('buildCashflowLedgerSummary computes Money In/Out, non-wage costs, lump-sum months, and Analyst line (R94)', () => {
  assert.equal(formatFinanceMonthLabel('2027-08-01'), 'Aug 2027');
  assert.equal(formatFinanceMonthLabel('Month'), 'Month');

  const ledger = buildCashflowLedgerSummary([
    {
      month: '2027-03-01',
      balance: -861_901,
      wageSpend: 8_165,
      netCashflow: -90_301,
      totalIncome: 8_408,
      totalExpenditure: 98_709,
      incomeExTransfers: 8_408,
      expenditureExTransfers: 98_709,
      netTransfers: 0,
      monthlyWageBill: 79_013,
    },
    {
      month: '2027-04-01',
      balance: -558_392,
      wageSpend: 9_135,
      netCashflow: 303_509,
      totalIncome: 447_866,
      totalExpenditure: 144_357,
      incomeExTransfers: 24_716,
      expenditureExTransfers: 144_357,
      netTransfers: 0,
      monthlyWageBill: 85_591,
    },
    {
      month: '2027-05-01',
      balance: -430_391,
      wageSpend: 8_875,
      netCashflow: 128_001,
      totalIncome: 259_711,
      totalExpenditure: 131_710,
      incomeExTransfers: 259_711,
      expenditureExTransfers: 131_710,
      netTransfers: 0,
      monthlyWageBill: 100_345,
    },
    {
      month: '2027-06-01',
      balance: -510_840,
      wageSpend: 8_430,
      netCashflow: -80_449,
      totalIncome: 19_886,
      totalExpenditure: 100_335,
      incomeExTransfers: 19_886,
      expenditureExTransfers: 100_335,
      netTransfers: 0,
      monthlyWageBill: 78_366,
    },
    {
      month: '2027-07-01',
      balance: -631_197,
      wageSpend: 10_604,
      netCashflow: -120_357,
      totalIncome: 20_533,
      totalExpenditure: 140_890,
      incomeExTransfers: 20_533,
      expenditureExTransfers: 140_890,
      netTransfers: 0,
      monthlyWageBill: 80_541,
    },
    {
      month: '2027-08-01',
      balance: -749_475,
      wageSpend: 10_257,
      netCashflow: -118_278,
      totalIncome: 32_351,
      totalExpenditure: 150_629,
      incomeExTransfers: 22_783,
      expenditureExTransfers: 150_629,
      netTransfers: -9_568,
      monthlyWageBill: 110_347,
    },
  ]);

  assert.equal(ledger.monthCount, 6);
  assert.equal(ledger.hasDetailedBreakdown, true);
  assert.equal(ledger.latest?.monthLabel, 'Aug 2027');
  assert.equal(ledger.latest?.totalIncomeLabel, '£32K');
  assert.equal(ledger.latest?.totalExpenditureLabel, '£151K');
  assert.equal(ledger.latest?.monthlyWageBillLabel, '£110K');
  assert.equal(ledger.latest?.nonWageCosts, 40_282);
  assert.equal(ledger.latest?.nonWageCostsLabel, '£40K');
  assert.equal(ledger.latest?.netTransfersLabel, '+£10K in');
  assert.deepEqual(
    ledger.lumpSumMonths.map((m) => m.monthLabel),
    ['Apr 2027', 'May 2027'],
  );
  assert.ok(ledger.analystSummaryLine?.includes('Cashflow (Aug 2027): In £32K, Out £151K'));
  assert.ok(ledger.analystSummaryLine?.includes('Lump-Sum Income Months'));
});

test('buildCashflowLedgerSummary degrades cleanly when legacy save lacks detailed income/outgoings (R94)', () => {
  const ledger = buildCashflowLedgerSummary([
    { month: '2027-07-01', balance: -631_197, wageSpend: 10_604, netCashflow: -120_357 },
    { month: '2027-08-01', balance: -749_475, wageSpend: 10_257, netCashflow: -118_278 },
  ]);
  assert.equal(ledger.hasDetailedBreakdown, false);
  assert.equal(ledger.latest?.totalIncome, null);
  assert.equal(ledger.latest?.totalIncomeLabel, '--');
  assert.equal(ledger.latest?.nonWageCosts, null);
  assert.equal(ledger.averageMonthlyNetLabel, '-£119K/mo');
  assert.deepEqual(ledger.lumpSumMonths, []);
});

test('buildClubFinancesPanel computes combinedKnownWeeklyPayroll when both player and staff wages are known (R95)', () => {
  const panel = buildClubFinancesPanel({
    wagePayrollWeekly: 10_257,
    wageBudgetWeekly: 10_203,
    staff: [{ wagePw: 6_000 }, { wagePw: 5_171 }, { wagePw: null }],
    playerWages: [4_000, 3_975, null],
  });
  assert.equal(panel.payroll.combinedKnownWeeklyPayroll, 21_428);
  assert.equal(panel.payroll.combinedKnownWeeklyPayrollLabel, '£21.4K/wk');
  assert.equal(panel.payroll.staffMissingWageCount, 1);

  const missingStaff = buildClubFinancesPanel({
    wagePayrollWeekly: 10_257,
    wageBudgetWeekly: 10_203,
    staff: [],
    playerWages: [4_000],
  });
  assert.equal(missingStaff.payroll.combinedKnownWeeklyPayroll, null);
  assert.equal(missingStaff.payroll.combinedKnownWeeklyPayrollLabel, '--');
});

test('R258: buildClubFinancesPanel formats staffPayrollLabel with active currencySymbol', () => {
  const panel = buildClubFinancesPanel({
    currencySymbol: '€',
    wagePayrollWeekly: 10_000,
    wageBudgetWeekly: 12_000,
    staff: [{ wagePw: 1_000 }],
    playerWages: [9_000],
  });
  assert.equal(panel.payroll.staffPayrollLabel, '€1.00K/wk');
});

test('R407: buildFinancesPanelFromSave infers EUR/USD from labels and forwards explicit currencySymbol', () => {
  const makeHydratedSave = (balanceLabel: string | null, wageComplianceLabel: string | null) => ({
    balanceLabel,
    wageComplianceLabel,
    financialRunway: {
      currentBalance: 1_200_000,
      monthlyBurnRate: 40_000,
      runwayMonths: 6,
      status: 'Warning' as const,
    },
    updatedStaff: [{ wagePw: 1_200 }],
    decodedPayload: {
      finances: {
        balance: 1_200_000,
        wagePayrollWeekly: 10_000,
        wageBudgetWeekly: 12_000,
        transferBudgetRemaining: 250_000,
      },
      meta: {
        balance: 1_200_000,
        scoutingBudget: 50_000,
        scoutingBudgetRemaining: 30_000,
      },
      monthlyFinances: [
        { month: '2027-07-01', balance: 1_240_000, wageSpend: 10_000, netCashflow: -40_000 },
        { month: '2027-08-01', balance: 1_200_000, wageSpend: 10_000, netCashflow: -40_000 },
      ],
      sponsorships: [
        { name: 'Main Shirt', type: 'Kit', annualValue: 350_000, expires: '30/06/2029' },
      ],
    },
  });

  // 1. Inferred from EUR labels when currencySymbol is omitted
  const eurInferred = buildFinancesPanelFromSave({
    hydratedSave: makeHydratedSave('€1.20M', '€10,000 / €12,000/wk (+€2,000/wk)'),
    players: [{ wagePw: 4_500 }, { wagePw: 3_500 }],
  });
  assert.equal(eurInferred.currencySymbol, '€');
  assert.equal(eurInferred.cash.balanceLabel, '€1.20M');
  assert.equal(eurInferred.cash.monthlyNetLabel, '-€40K/mo');
  assert.equal(eurInferred.payroll.clubPayrollLabel, '€10.0K/wk');
  assert.equal(eurInferred.payroll.staffPayrollLabel, '€1.20K/wk');
  assert.equal(eurInferred.sponsorships[0]?.annualValueLabel, '€350K');
  assert.equal(JSON.stringify(eurInferred).includes('£'), false);

  // 2. Explicit USD currencySymbol forwarded even when labels are absent
  const usdExplicit = buildFinancesPanelFromSave({
    hydratedSave: makeHydratedSave(null, null),
    players: [{ wagePw: 4_500 }, { wagePw: 3_500 }],
    currencySymbol: '$',
  });
  assert.equal(usdExplicit.currencySymbol, '$');
  assert.equal(usdExplicit.cash.balanceLabel, '$1.20M');
  assert.equal(usdExplicit.cash.monthlyNetLabel, '-$40K/mo');
  assert.equal(usdExplicit.payroll.clubPayrollLabel, '$10.0K/wk');
  assert.equal(usdExplicit.payroll.staffPayrollLabel, '$1.20K/wk');
  assert.equal(usdExplicit.sponsorships[0]?.annualValueLabel, '$350K');
  assert.equal(JSON.stringify(usdExplicit).includes('£'), false);

  // 3. Inferred from USD wageSpendLabel alone when balanceLabel is omitted
  const usdWageOnly = resolveCanonicalClubFinances({
    financesBalance: 500_000,
    wageSpendLabel: '$8,000 / $10,000/wk (+$2,000/wk)',
  });
  assert.equal(usdWageOnly.currencySymbol, '$');
  assert.equal(usdWageOnly.balanceLabel, '$500K');
  assert.equal(usdWageOnly.wageComplianceLabel.includes('$'), true);
  assert.equal(usdWageOnly.wageComplianceLabel.includes('£'), false);
});

test('R480: buildFinancesPanelFromSave resolves incoming loan wage shares, excludes trialists, and guards NaN wages', () => {
  // Exact reproduction case: £5,000 permanent + £20,000 incoming loan (£4,000 share) + £3,000 trialist => £9,000/wk
  const reproPanel = buildFinancesPanelFromSave({
    players: [
      { wagePw: 5_000, onLoan: false, onTrial: false },
      {
        wagePw: 20_000,
        onLoan: true,
        onTrial: false,
        loanDetails: {
          parentClub: 'Parent FC',
          parentClubUid: 10,
          loanStart: '2027-08-01',
          loanEnd: '2028-06-30',
          loanMonthsLeft: 6,
          parentWagePw: 20_000,
          borrowerWagePw: 4_000,
          wageSharePct: 20,
        },
      },
      { wagePw: 3_000, onTrial: true },
    ],
  });

  assert.equal(reproPanel.payroll.squadWageSubtotalLabel, '£9.00K/wk');
  assert.equal(reproPanel.payroll.squadWageMissingCount, 0);

  // Zero-cost incoming loan and NaN player wage stay finite and do not inflate subtotal
  const zeroAndNanPanel = buildFinancesPanelFromSave({
    players: [
      { wagePw: 5_000 },
      {
        wagePw: 12_000,
        onLoan: true,
        loanDetails: {
          parentClub: 'Parent FC',
          parentClubUid: 11,
          loanStart: '2027-08-01',
          loanEnd: '2028-06-30',
          loanMonthsLeft: 6,
          parentWagePw: 12_000,
          borrowerWagePw: 0,
          wageSharePct: 0,
        },
      },
      { wagePw: Number.NaN },
      { wagePw: 2_500, onTrial: true },
    ],
  });

  assert.equal(
    zeroAndNanPanel.payroll.squadWageSubtotalLabel,
    '£5.00K/wk known (2 of 3 with no weekly wage — youth/amateur/loan)',
  );
  assert.equal(zeroAndNanPanel.payroll.squadWageMissingCount, 2);

  // computeSquadWageSubtotal remains backward-compatible with raw numeric arrays
  const rawSubtotal = computeSquadWageSubtotal([5_000, 4_000, Number.NaN, null, undefined]);
  assert.equal(rawSubtotal.knownWeekly, 9_000);
  assert.equal(rawSubtotal.missingWageCount, 3);
});
