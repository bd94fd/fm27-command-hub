import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHARE_TOKEN_MAX_LENGTH,
  buildClubSharePayloadV2,
  buildShareSummary,
  decodeSharePayload,
  decodeShareSummary,
  describeShareSummary,
  encodeSharePayloadWithBudget,
  encodeShareSummary,
  safeText,
  topPlayersByRating,
  type ShareSummarySources,
} from './shareSummary';

const players = [
  { name: 'Mario Gega', position: 'AML', rating: 8.1 },
  { name: 'Shawn Golike', position: 'STC', rating: 7.7 },
  { name: 'No Rating', position: 'MC', rating: null },
  { name: 'Nathan Kaninda', position: 'AMR', rating: 7.0 },
];

const sources: ShareSummarySources = {
  clubName: 'KVV Zelzate',
  saveDate: '11/08/2027',
  players,
  staff: [{ name: 'a' }, { name: 'b' }],
  finances: {
    payroll: { wagePayrollWeekly: 10_604, wageBudgetWeekly: 10_203 },
    cash: { balanceAmount: -631_197, runwayLabel: 'Critical · 0 months' },
  },
  generatedAt: new Date('2026-11-26T09:30:00Z'),
};

test('the top players helper sorts by rating and drops unrated players', () => {
  const top = topPlayersByRating(players);
  assert.deepEqual(
    top.map((player) => player.name),
    ['Mario Gega', 'Shawn Golike', 'Nathan Kaninda'],
  );
  assert.equal(top[0].rating, '8.10');
  assert.equal(topPlayersByRating(players, 2).length, 2);
});

test('a summary carries counts, money and the rating list only', () => {
  const summary = buildShareSummary(sources);
  assert.equal(summary.v, 1);
  assert.equal(summary.club, 'KVV Zelzate');
  assert.equal(summary.squad, 4);
  assert.equal(summary.staff, 2);
  assert.equal(summary.wageBillPw, 10_604);
  assert.equal(summary.balance, -631_197);
  assert.equal(summary.runway, 'Critical · 0 months');
  assert.equal(summary.created, '2026-11-26');
  assert.equal(summary.top.length, 3);
});

test('a missing finance panel leaves the money fields null, not zero', () => {
  const summary = buildShareSummary({ clubName: 'X', saveDate: '', players: [] });
  assert.equal(summary.wageBillPw, null);
  assert.equal(summary.balance, null);
  assert.equal(summary.runway, '');
  assert.deepEqual(summary.top, []);
});

test('a long club name is trimmed so the link stays short', () => {
  const summary = buildShareSummary({ ...sources, clubName: 'A'.repeat(200) });
  assert.equal(summary.club.length, 60);
});

test('a summary round-trips through the token', () => {
  const summary = buildShareSummary(sources);
  const token = encodeShareSummary(summary);
  assert.ok(token);
  assert.match(token!, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeShareSummary(token), summary);
});

test('hostile or broken tokens return null instead of throwing', () => {
  assert.equal(decodeShareSummary(null), null);
  assert.equal(decodeShareSummary(undefined), null);
  assert.equal(decodeShareSummary(''), null);
  assert.equal(decodeShareSummary('bad token!'), null);
  assert.equal(decodeShareSummary('a'.repeat(SHARE_TOKEN_MAX_LENGTH + 1)), null);
  assert.equal(decodeShareSummary('eyJ2IjoyfQ'), null);
  assert.equal(decodeShareSummary('bm90IGpzb24'), null);
});

test('decoded values are clamped and trimmed', () => {
  const token = encodeShareSummary({
    ...buildShareSummary(sources),
    squad: 5000,
    staff: -3,
    club: 'x'.repeat(120),
    top: Array.from({ length: 12 }, () => ({ n: 'p'.repeat(80), p: 'GK', r: '9' })),
  })!;
  const decoded = decodeShareSummary(token)!;
  assert.equal(decoded.squad, 999);
  assert.equal(decoded.staff, 0);
  assert.equal(decoded.club.length, 60);
  assert.equal(decoded.top.length, 10);
  assert.equal(decoded.top[0].n.length, 40);
});

test('a summary with no club name is rejected', () => {
  const token = encodeShareSummary({ ...buildShareSummary(sources), club: '' })!;
  assert.equal(decodeShareSummary(token), null);
});

test('the description states what is shared and what is left out', () => {
  const text = describeShareSummary(buildShareSummary(sources)).join(' | ');
  assert.match(text, /KVV Zelzate, 11\/08\/2027/);
  assert.match(text, /4 players, 2 staff/);
  assert.match(text, /no player list/);
});

test('compact tactic summary round-trips within SHARE_TOKEN_MAX_LENGTH and clamps fields', () => {
  const summary = buildShareSummary({
    ...sources,
    tactic: {
      formation: '4-2-3-1 DM AM Wide',
      presetName: 'European Away',
      mentality: 'Positive',
      restDefenseScore: 84,
    },
  });
  assert.deepEqual(summary.tactic, {
    f: '4-2-3-1 DM AM Wide',
    p: 'European Away',
    m: 'Positive',
    rd: 84,
  });

  const token = encodeShareSummary(summary);
  assert.ok(token);
  assert.ok(token!.length <= SHARE_TOKEN_MAX_LENGTH);

  const decoded = decodeShareSummary(token);
  assert.deepEqual(decoded?.tactic, summary.tactic);

  const desc = describeShareSummary(summary).join(' | ');
  assert.match(desc, /Active tactic overview \(4-2-3-1 DM AM Wide/);
  assert.match(desc, /Rest-Defence 84\/100/);

  const clampedToken = encodeShareSummary({
    ...summary,
    tactic: {
      f: '4-3-3 '.repeat(20),
      p: 'Preset '.repeat(20),
      m: 'Attacking '.repeat(20),
      rd: 140,
    },
  })!;
  const clampedDecoded = decodeShareSummary(clampedToken);
  assert.ok(clampedDecoded?.tactic);
  assert.ok(clampedDecoded!.tactic!.f.length <= 24);
  assert.equal(clampedDecoded!.tactic!.f, '4-3-3 4-3-3 4-3-3 4-3-3');
  assert.ok((clampedDecoded!.tactic!.p?.length ?? 0) <= 24);
  assert.equal(clampedDecoded!.tactic!.p, 'Preset Preset Preset');
  assert.ok((clampedDecoded!.tactic!.m?.length ?? 0) <= 20);
  assert.equal(clampedDecoded!.tactic!.m, 'Attacking Attacking');
  assert.equal(clampedDecoded!.tactic!.rd, 100);
});

test('R234: share summaries preserve currencySymbol across €, $, £ and default legacy v1 tokens to £', () => {
  for (const symbol of ['€', '$', '£'] as const) {
    const summary = buildShareSummary({ ...sources, currencySymbol: symbol });
    assert.equal(summary.currencySymbol, symbol);
    const token = encodeShareSummary(summary);
    assert.ok(token);
    const decoded = decodeShareSummary(token);
    assert.equal(decoded?.currencySymbol, symbol);
    assert.deepEqual(decoded, summary);
  }

  // Legacy v1 payload without currencySymbol must decode cleanly and default to £
  const legacyPayload = {
    v: 1,
    club: 'KVV Zelzate',
    date: '11/08/2027',
    squad: 4,
    staff: 2,
    wageBillPw: 10_604,
    balance: -631_197,
    runway: 'Critical · 0 months',
    top: [],
    created: '2026-11-26',
  };
  const legacyToken = Buffer.from(JSON.stringify(legacyPayload), 'utf8').toString('base64url');
  const decodedLegacy = decodeShareSummary(legacyToken);
  assert.ok(decodedLegacy);
  assert.equal(decodedLegacy.currencySymbol, '£');

  // Unrecognized currency symbol falls back to £
  const invalidCurrencyToken = Buffer.from(
    JSON.stringify({ ...legacyPayload, currencySymbol: '¥' }),
    'utf8',
  ).toString('base64url');
  const decodedInvalid = decodeShareSummary(invalidCurrencyToken);
  assert.ok(decodedInvalid);
  assert.equal(decodedInvalid.currencySymbol, '£');
});

test('R242: share summaries encode validated currency from context or finances.currencySymbol and preserve legacy v1 omission', () => {
  // Explicit currency field round-trips for EUR, USD, GBP
  for (const symbol of ['€', '$', '£'] as const) {
    const summary = buildShareSummary({ ...sources, currency: symbol });
    assert.equal(summary.currency, symbol);
    assert.equal(summary.currencySymbol, symbol);
    const token = encodeShareSummary(summary);
    assert.ok(token);
    assert.ok(token!.length <= SHARE_TOKEN_MAX_LENGTH);
    const decoded = decodeShareSummary(token);
    assert.equal(decoded?.currency, symbol);
    assert.equal(decoded?.currencySymbol, symbol);
  }

  // Resolves currency from finances.currencySymbol when context.currency is omitted
  const fromFinancesEur = buildShareSummary({
    ...sources,
    finances: {
      ...sources.finances!,
      currencySymbol: '€',
    },
  });
  assert.equal(fromFinancesEur.currency, '€');

  const fromFinancesUsd = buildShareSummary({
    ...sources,
    finances: {
      ...sources.finances!,
      currencySymbol: 'USD',
    },
  });
  assert.equal(fromFinancesUsd.currency, '$');

  // Legacy v1 link with no currency or currencySymbol decodes with currency omitted so UI can show a fallback note
  const legacyV1Token = Buffer.from(
    JSON.stringify({
      v: 1,
      club: 'Legacy FC',
      saveDate: '11/08/2027',
      squad: 24,
      staff: 12,
      wageBillPw: 120_000,
      wageBudgetPw: 150_000,
      balance: 1_500_000,
      runway: '12 months',
      top: [],
      created: '2026-10-01',
    }),
    'utf8',
  ).toString('base64url');
  const decodedLegacy = decodeShareSummary(legacyV1Token);
  assert.ok(decodedLegacy);
  assert.equal(decodedLegacy.currency, undefined);
  assert.equal(decodedLegacy.currencySymbol, '£');

  // Legacy token with currency-only field (no currencySymbol) decodes both
  const currencyOnlyToken = Buffer.from(
    JSON.stringify({
      v: 1,
      club: 'Bayer 04 Leverkusen',
      saveDate: '14 Feb 2027',
      squad: 26,
      staff: 19,
      wageBillPw: 1_420_000,
      wageBudgetPw: 1_650_000,
      balance: 42_800_000,
      runway: '18 months',
      top: [],
      currency: '€',
      created: '2026-12-15',
    }),
    'utf8',
  ).toString('base64url');
  const decodedCurrencyOnly = decodeShareSummary(currencyOnlyToken);
  assert.ok(decodedCurrencyOnly);
  assert.equal(decodedCurrencyOnly.currency, '€');
  assert.equal(decodedCurrencyOnly.currencySymbol, '€');
});

test('R387: safeText trims overflow at word/delimiter boundaries, drops unclosed parentheses, and preserves unbroken fallback', () => {
  // Drops incomplete parenthetical group from unmatched '(' onward
  assert.equal(safeText('M/AM (C)', 6), 'M/AM');
  assert.equal(safeText('2-3-5 Rest-Defence (2 CB + 3 Midfielders)', 32), '2-3-5 Rest-Defence');
  assert.equal(safeText('Alpha (Beta) (Gamma Delta)', 18), 'Alpha (Beta)');
  assert.equal(safeText('Alpha (Beta (Gamma) Delta', 20), 'Alpha');

  // Trims at word/delimiter boundary and strips trailing separators/spaces
  assert.equal(safeText('Preset Preset Preset Preset', 24), 'Preset Preset Preset');
  assert.equal(safeText('D/WB/M (RL)', 5), 'D/WB');
  assert.equal(safeText('2-3 Rest-Defence — Aggressive High Line', 20), '2-3 Rest-Defence');

  // Preserves exact .slice(0, max) fallback for unbroken strings without delimiters
  assert.equal(safeText('A'.repeat(200), 60), 'A'.repeat(60));
  assert.equal(safeText('UnbrokenSuperLongToken', 10), 'UnbrokenSu');

  // Leaves strings within max untouched
  assert.equal(safeText('M/AM (C)', 16), 'M/AM (C)');
  assert.equal(safeText('  M/AM   (C)  ', 16), 'M/AM (C)');
});

test('R387: multi-position player labels round-trip intact in v1 and v2 club share summaries', () => {
  const multiPosSources: ShareSummarySources = {
    ...sources,
    players: [
      { name: 'Martin Odegaard', position: 'M/AM (C)', rating: 8.2 },
      { name: 'Jurrien Timber', position: 'D/WB (RL)', rating: 7.9 },
      { name: 'Bukayo Saka', position: 'AM (RL)', rating: 7.8 },
    ],
  };

  // v1 encode/decode
  const v1Summary = buildShareSummary(multiPosSources);
  assert.equal(v1Summary.top[0].p, 'M/AM (C)');
  assert.equal(v1Summary.top[1].p, 'D/WB (RL)');
  assert.equal(v1Summary.top[2].p, 'AM (RL)');
  const v1Token = encodeShareSummary(v1Summary);
  assert.ok(v1Token);
  const v1Decoded = decodeShareSummary(v1Token);
  assert.ok(v1Decoded);
  assert.equal(v1Decoded.top[0].p, 'M/AM (C)');
  assert.equal(v1Decoded.top[1].p, 'D/WB (RL)');

  // v2 club encode/decode
  const v2Payload = buildClubSharePayloadV2(multiPosSources);
  const v2Encoded = encodeSharePayloadWithBudget(v2Payload);
  assert.ok(v2Encoded.token);
  const v2Decoded = decodeSharePayload(v2Encoded.token);
  assert.ok(v2Decoded && v2Decoded.v === 2 && v2Decoded.mode === 'club');
  assert.equal(v2Decoded.top[0].p, 'M/AM (C)');
  assert.equal(v2Decoded.top[1].p, 'D/WB (RL)');
});

test('R579: describeShareSummary only lists financial metrics when at least one financial field is present', () => {
  const withoutFinances = buildClubSharePayloadV2({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    players,
    staff: [{ name: 'a' }],
    finances: null,
  });
  const withoutLines = describeShareSummary(withoutFinances).join(' | ');
  assert.doesNotMatch(withoutLines, /Wage bill, wage budget, balance and runway/);

  const withRunwayOnly = buildShareSummary({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    players,
    finances: {
      payroll: { wagePayrollWeekly: null, wageBudgetWeekly: null },
      cash: { balanceAmount: null, runwayLabel: 'Stable · 18 months' },
    },
  });
  assert.match(
    describeShareSummary(withRunwayOnly).join(' | '),
    /Wage bill, wage budget, balance and runway/,
  );

  const withBalanceOnly = buildShareSummary({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    players,
    finances: {
      payroll: { wagePayrollWeekly: null, wageBudgetWeekly: null },
      cash: { balanceAmount: 0, runwayLabel: '' },
    },
  });
  assert.match(
    describeShareSummary(withBalanceOnly).join(' | '),
    /Wage bill, wage budget, balance and runway/,
  );
});
