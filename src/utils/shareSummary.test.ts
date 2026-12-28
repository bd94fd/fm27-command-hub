import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHARE_MAX_SHORTLIST_TARGETS,
  SHARE_TOKEN_MAX_LENGTH,
  buildClubSharePayloadV2,
  buildShareSummary,
  buildShortlistSharePayload,
  buildTacticsSharePayload,
  decodeSharePayload,
  decodeShareSummary,
  describeSharePayload,
  describeShareSummary,
  encodeSharePayloadWithBudget,
  encodeShareSummary,
  safeText,
  topPlayersByRating,
  type ShareSummarySources,
  type ShareV2ShortlistPayload,
  type ShareV2TacticsPayload,
  type ShortlistShareTargetInput,
  type TacticsShareSlotInput,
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

function makeTacticSlots(
  count = 11,
  withSplitFits = true,
  longLabels = false,
): TacticsShareSlotInput[] {
  return Array.from({ length: count }, (_, i) => ({
    slotId: `S${i + 1}`,
    label: `P${i + 1}`,
    playerName: longLabels ? `Maximiliano Fernandez-Gonzalez ${i + 1}` : `Player ${i + 1}`,
    ipRole: longLabels ? `Complete Wing-Back Attacking ${i + 1}` : 'Central Midfielder',
    oopRole: longLabels ? `Pressing Wing-Back Defensive ${i + 1}` : 'Central Midfielder',
    combinedFitPct: 82 + (i % 10),
    ipFitPct: withSplitFits ? 84 : null,
    oopFitPct: withSplitFits ? 80 : null,
    abilityStars: 3.5 + (i % 3) * 0.5,
  }));
}

function makeShortlistTargets(count: number, verbose = false): ShortlistShareTargetInput[] {
  return Array.from({ length: count }, (_, i) => ({
    name: verbose ? `Alessandro Pellegrini-Moretti ${i + 1}` : `Target ${i + 1}`,
    position: 'AM (RLC)',
    age: 21 + (i % 8),
    currentClub: verbose ? `Atletico Deportivo Club ${i + 1}` : `Club ${i + 1}`,
    tierLabel: verbose ? 'Priority Direct Upgrade' : 'Strong Fit',
    bestIpRole: verbose ? 'Inverted Winger Attacking Role' : 'Inverted Winger',
    ipRoleFitPct: 86,
    feeLabel: verbose ? 'Est. £12.5M–£15.0M' : '£5M',
    contractLabel: verbose ? 'Expires Jun 2028' : '24m left',
  }));
}

function toBase64UrlJson(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

test('R587: trimTacticsPayloadToBudget exercises no-trim, Step 1 (drop split fits), Step 2 (trim/drop instructions), Step 3 (shorten labels), and over-budget null', () => {
  // Fits without trimming
  const compactTactic = buildTacticsSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    formation: '4-3-3 DM Wide',
    presetName: 'Home',
    mentality: 'Positive',
    restDefenseStructure: '2-3 Rest-Defence',
    restDefenseScore: 86,
    avgFitPct: 84,
    teamInstructions: {
      inPossession: ['Play Out Of Defence', 'Play Out Of Defence', 'Shorter Passing'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press'],
    },
    slots: makeTacticSlots(11, true, false),
    generatedAt: new Date('2026-11-26T09:30:00Z'),
  });
  const compactRes = encodeSharePayloadWithBudget(compactTactic);
  assert.ok(compactRes.token);
  assert.equal(compactRes.trimmed, false);
  assert.deepEqual(compactRes.trimReasons, []);
  assert.equal(compactRes.payload.ti?.ip?.length, 2); // deduplicated

  // Step 1: Drop split IP/OOP fit percentages to fit within 3,000 chars
  // Craft a payload that is just over 3,000 chars with `if`/`of` present and fits once they are dropped
  const step1Base: ShareV2TacticsPayload = {
    ...buildTacticsSharePayload({
      clubName: 'KVV Zelzate',
      saveDate: '11/08/2027',
      formation: '4-3-3 DM Wide',
      presetName: 'European Home Press',
      mentality: 'Positive',
      restDefenseStructure: '2-3-5 Rest-Defence Balanced Midfield Cover Zone',
      slots: makeTacticSlots(11, true, true),
      generatedAt: new Date('2026-11-26T09:30:00Z'),
    }),
    ti: {
      ip: ['Instruction Alpha One', 'Instruction Beta Two', 'Instruction Gamma Three'],
      tr: ['Transition Alpha One', 'Transition Beta Two', 'Transition Gamma Three'],
      oop: ['OutPossess Alpha One', 'OutPossess Beta Two', 'OutPossess Gamma Three'],
    },
  };
  const step1BaseLen = toBase64UrlJson(step1Base).length;
  const padChars = Math.max(10, Math.ceil((SHARE_TOKEN_MAX_LENGTH - step1BaseLen) * 0.75) + 45);
  const step1Adjusted: ShareV2TacticsPayload = {
    ...step1Base,
    club: 'C'.repeat(padChars),
  };
  assert.ok(toBase64UrlJson(step1Adjusted).length > SHARE_TOKEN_MAX_LENGTH);
  const step1Res = encodeSharePayloadWithBudget(step1Adjusted);
  assert.ok(step1Res.token);
  assert.equal(step1Res.trimmed, true);
  assert.ok(step1Res.trimReasons.some((r) => r.includes('Omitted split IP/OOP fit percentages')));
  assert.equal(step1Res.payload.slots[0].if, undefined);
  assert.equal(step1Res.payload.slots[0].of, undefined);

  // Step 2a: Trim team instruction chips to 3 per phase
  const manyTi = Array.from({ length: 8 }, (_, i) => `Tactical Instruction Chip #${i + 1}`);
  const step2Base = buildTacticsSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    formation: '4-3-3 DM Wide',
    presetName: 'European Away Press',
    mentality: 'Positive',
    restDefenseStructure: '2-3-5 Rest-Defence High Line',
    restDefenseScore: 80,
    avgFitPct: 82,
    teamInstructions: {
      inPossession: manyTi,
      inTransition: manyTi.map((s) => `TR ${s}`),
      outOfPossession: manyTi.map((s) => `OOP ${s}`),
    },
    slots: makeTacticSlots(11, false, true),
    generatedAt: new Date('2026-11-26T09:30:00Z'),
  });
  const step2BaseLen = toBase64UrlJson(step2Base).length;
  const step2Payload: ShareV2TacticsPayload = {
    ...step2Base,
    club:
      step2BaseLen <= SHARE_TOKEN_MAX_LENGTH
        ? 'B'.repeat(Math.ceil((SHARE_TOKEN_MAX_LENGTH - step2BaseLen) * 0.75) + 120)
        : step2Base.club,
  };
  const step2TrimRes = encodeSharePayloadWithBudget(step2Payload);
  assert.ok(step2TrimRes.token);
  assert.equal(step2TrimRes.trimmed, true);
  assert.ok(
    step2TrimRes.trimReasons.some((r) =>
      /Trimmed team instruction chips to [123] per phase/.test(r),
    ),
  );

  // Step 2b + Step 3: Drop team instructions completely (cap === 0) and shorten long player/role labels
  const step3Base = buildTacticsSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    formation: '4-3-3 DM Wide',
    teamInstructions: {
      inPossession: ['Short Pass'],
      inTransition: ['Counter'],
      outOfPossession: ['High Press'],
    },
    slots: makeTacticSlots(11, false, true),
    generatedAt: new Date('2026-11-26T09:30:00Z'),
  });
  const step3BaseLen = toBase64UrlJson(step3Base).length;
  const step3Payload: ShareV2TacticsPayload = {
    ...step3Base,
    // Pad club so even after dropping `ti`, Step 3 label shortening is required to fit
    club: 'A'.repeat(Math.ceil((SHARE_TOKEN_MAX_LENGTH - step3BaseLen) * 0.75) + 160),
  };
  const step3Res = encodeSharePayloadWithBudget(step3Payload);
  assert.ok(step3Res.token);
  assert.equal(step3Res.trimmed, true);
  assert.ok(step3Res.trimReasons.some((r) => r.includes('Omitted team instruction chips')));
  assert.ok(step3Res.trimReasons.some((r) => r.includes('Shortened long player and role labels')));
  assert.equal(step3Res.payload.ti, undefined);
  assert.ok(step3Res.payload.slots[0].n.length <= 18);

  // Over-budget even after Step 3 -> returns token: null
  const impossibleTactic: ShareV2TacticsPayload = {
    ...step3Payload,
    club: 'X'.repeat(3000),
  };
  const impossibleRes = encodeSharePayloadWithBudget(impossibleTactic);
  assert.equal(impossibleRes.token, null);
  assert.ok(impossibleRes.length > SHARE_TOKEN_MAX_LENGTH);
});

test('R587: trimShortlistPayloadToBudget and trimClubPayloadToBudget exercise all progressive trimming steps', () => {
  // > 15 targets records cap reason even when token fits within 3,000 chars
  const cappedShortlist = buildShortlistSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    shortlistName: 'Summer Targets',
    description: 'Short note',
    currency: '€',
    targets: makeShortlistTargets(SHARE_MAX_SHORTLIST_TARGETS + 3, false),
    generatedAt: new Date('2026-11-26T09:30:00Z'),
  });
  assert.equal(cappedShortlist.targets.length, SHARE_MAX_SHORTLIST_TARGETS);
  assert.equal(cappedShortlist.total, SHARE_MAX_SHORTLIST_TARGETS + 3);
  const cappedRes = encodeSharePayloadWithBudget(cappedShortlist);
  assert.ok(cappedRes.token);
  assert.equal(cappedRes.trimmed, true);
  assert.ok(cappedRes.trimReasons.some((r) => r.includes('Showing the first 15 of 18 targets')));

  // Step 1a: Shorten desc to 50 chars to fit within 3,000 chars
  const baseVerbose10 = buildShortlistSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    shortlistName: 'Verbose Shortlist',
    description:
      'Detailed recruitment brief covering priority wingers and central defenders for summer',
    targets: makeShortlistTargets(10, true),
    generatedAt: new Date('2026-11-26T09:30:00Z'),
  });
  const baseVerboseLen = toBase64UrlJson(baseVerbose10).length;
  const descShortenPayload: ShareV2ShortlistPayload = {
    ...baseVerbose10,
    club: 'C'.repeat(
      Math.max(10, Math.ceil((SHARE_TOKEN_MAX_LENGTH - baseVerboseLen) * 0.75) + 25),
    ),
  };
  const descShortenRes = encodeSharePayloadWithBudget(descShortenPayload);
  assert.ok(descShortenRes.token);
  assert.ok(descShortenRes.trimReasons.some((r) => r.includes('Shortened the shortlist note')));
  assert.ok((descShortenRes.payload.desc?.length ?? 0) <= 50);

  // Step 1b: Omit desc completely when shortening to 50 chars is not enough
  const descOmitPayload: ShareV2ShortlistPayload = {
    ...baseVerbose10,
    desc: 'Short note that cannot be shortened past fifty',
    club: 'C'.repeat(
      Math.max(10, Math.ceil((SHARE_TOKEN_MAX_LENGTH - baseVerboseLen) * 0.75) + 55),
    ),
  };
  const descOmitRes = encodeSharePayloadWithBudget(descOmitPayload);
  assert.ok(descOmitRes.token);
  assert.ok(descOmitRes.trimReasons.some((r) => r.includes('Omitted the shortlist note')));
  assert.equal(descOmitRes.payload.desc, undefined);

  // Step 2: Shorten verbose target labels to fit within 3,000 chars
  const step2ShortlistBase = buildShortlistSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    shortlistName: 'Verbose Labels',
    targets: makeShortlistTargets(11, true),
    generatedAt: new Date('2026-11-26T09:30:00Z'),
  });
  const step2BaseLen = toBase64UrlJson(step2ShortlistBase).length;
  const step2ShortlistPayload: ShareV2ShortlistPayload = {
    ...step2ShortlistBase,
    club: 'C'.repeat(Math.max(10, Math.ceil((SHARE_TOKEN_MAX_LENGTH - step2BaseLen) * 0.75) + 80)),
  };
  const step2ShortlistRes = encodeSharePayloadWithBudget(step2ShortlistPayload);
  assert.ok(step2ShortlistRes.token);
  assert.ok(
    step2ShortlistRes.trimReasons.some((r) => r.includes('Shortened target club and role labels')),
  );

  // Step 3: Drop trailing shortlist rows when 15 verbose targets exceed 3,000 chars
  const step3Shortlist = buildShortlistSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    shortlistName: 'Full 15 Verbose Shortlist',
    description: 'Long recruitment brief note that gets dropped before rows are trimmed down',
    targets: makeShortlistTargets(15, true),
    generatedAt: new Date('2026-11-26T09:30:00Z'),
  });
  const step3ShortlistRes = encodeSharePayloadWithBudget(step3Shortlist, 15);
  assert.ok(step3ShortlistRes.token);
  assert.ok(step3ShortlistRes.payload.targets.length < 15);
  assert.equal(step3ShortlistRes.payload.total, 15);
  assert.ok(
    step3ShortlistRes.trimReasons.some((r) => /Trimmed shortlist to \d+ of 15 targets/.test(r)),
  );

  // trimClubPayloadToBudget: trims top-rated players list when oversized
  const oversizedClub = {
    ...buildClubSharePayloadV2(sources),
    club: 'X'.repeat(1850),
    top: Array.from({ length: 10 }, (_, i) => ({
      n: `Very Long Player Name Number ${i + 1}`,
      p: 'AM (RLC)',
      r: '8.50',
    })),
  };
  const trimmedClubRes = encodeSharePayloadWithBudget(oversizedClub);
  assert.ok(trimmedClubRes.token);
  assert.equal(trimmedClubRes.trimmed, true);
  assert.ok(trimmedClubRes.payload.top.length < 10);
  assert.ok(trimmedClubRes.trimReasons.some((r) => r.includes('Trimmed top-rated players list')));

  // encodeShareSummary returns null when exceeding SHARE_TOKEN_MAX_LENGTH; safeText handles non-string & max <= 0
  assert.equal(encodeShareSummary({ ...buildShareSummary(sources), club: 'Z'.repeat(3000) }), null);
  assert.equal(safeText(123, 10), '');
  assert.equal(safeText('hello', 0), '');
});

test('R587: decodeSharePayload handles v1/v2 club, tactics, shortlist, malformed inputs, clamping, and unknown-key stripping', () => {
  // Malformed tokens
  assert.equal(decodeSharePayload(null), null);
  assert.equal(decodeSharePayload(undefined), null);
  assert.equal(decodeSharePayload(''), null);
  assert.equal(decodeSharePayload('a'.repeat(SHARE_TOKEN_MAX_LENGTH + 1)), null);
  assert.equal(decodeSharePayload('bad!token'), null);
  assert.equal(decodeSharePayload('bm90IGpzb24'), null); // "not json"
  assert.equal(decodeSharePayload(toBase64UrlJson([1, 2, 3])), null); // JSON array
  assert.equal(decodeSharePayload(toBase64UrlJson({ v: 2, mode: 'club', club: '' })), null); // missing club
  assert.equal(decodeSharePayload(toBase64UrlJson({ v: 3, club: 'Test FC' })), null); // unsupported version
  assert.equal(
    decodeSharePayload(toBase64UrlJson({ v: 2, mode: 'unknown', club: 'Test FC' })),
    null,
  );

  // v1 club via decodeSharePayload (exercises decodeClubFields with tactic and currency)
  const v1Summary = buildShareSummary({
    ...sources,
    tactic: { formation: '4-3-3', presetName: 'Home', mentality: 'Positive', restDefenseScore: 75 },
    currency: '€',
  });
  const v1Decoded = decodeSharePayload(encodeShareSummary(v1Summary));
  assert.ok(v1Decoded && v1Decoded.v === 1);
  assert.equal(v1Decoded.tactic?.f, '4-3-3');
  assert.equal(v1Decoded.currency, '€');

  // decodeV2Tactics malformed & clamped inputs
  assert.equal(
    decodeSharePayload(toBase64UrlJson({ v: 2, mode: 'tactics', club: 'FC', f: '', slots: [] })),
    null,
  );
  assert.equal(
    decodeSharePayload(
      toBase64UrlJson({ v: 2, mode: 'tactics', club: 'FC', f: '4-3-3', slots: 'bad' }),
    ),
    null,
  );

  const rawTacticsToken = toBase64UrlJson({
    v: 2,
    mode: 'tactics',
    club: 'Test FC',
    saveDate: '2027-03-01',
    created: '2027-03-01',
    f: '4-2-3-1',
    p: 'Away',
    m: 'Balanced',
    rds: '2-3',
    rd: 150, // clamps to 100
    af: -10, // clamps to 0
    ti: { ip: ['Short Passing', ''], tr: 'not-array', oop: ['Mid Block'] },
    ca: 180, // stripped
    slots: [
      null,
      ['array-entry'],
      { id: 'S1', n: '' }, // missing n -> filtered out
      {
        id: '',
        l: '',
        n: 'Striker One',
        ip: '',
        oop: '',
        f: 120, // clamps to 100
        if: 90,
        of: -5, // clamps to 0
        s: 8.4, // clamps to 5.0
        ca: 175,
        pa: 190,
      },
      {
        id: 'GK',
        l: 'GK',
        n: 'Keeper Zero',
        ip: 'Sweeper Keeper',
        oop: 'Sweeper Keeper',
        f: null,
        s: 0, // <= 0 -> null
      },
    ],
  });
  const decodedTactics = decodeSharePayload(rawTacticsToken);
  assert.ok(decodedTactics && decodedTactics.v === 2 && decodedTactics.mode === 'tactics');
  assert.equal(decodedTactics.rd, 100);
  assert.equal(decodedTactics.af, 0);
  assert.equal('ca' in decodedTactics, false);
  assert.equal(decodedTactics.slots.length, 2);
  assert.equal(decodedTactics.slots[0].id, 'S4');
  assert.equal(decodedTactics.slots[0].l, 'S4');
  assert.equal(decodedTactics.slots[0].ip, 'Role');
  assert.equal(decodedTactics.slots[0].oop, 'Role');
  assert.equal(decodedTactics.slots[0].f, 100);
  assert.equal(decodedTactics.slots[0].if, 90);
  assert.equal(decodedTactics.slots[0].of, 0);
  assert.equal(decodedTactics.slots[0].s, 5);
  assert.equal('ca' in decodedTactics.slots[0], false);
  assert.equal(decodedTactics.slots[1].s, null);

  // decodeV2Shortlist malformed & clamped inputs
  assert.equal(
    decodeSharePayload(
      toBase64UrlJson({ v: 2, mode: 'shortlist', club: 'FC', name: '', targets: [] }),
    ),
    null,
  );
  assert.equal(
    decodeSharePayload(
      toBase64UrlJson({ v: 2, mode: 'shortlist', club: 'FC', name: 'List', targets: 'bad' }),
    ),
    null,
  );

  const rawShortlistToken = toBase64UrlJson({
    v: 2,
    mode: 'shortlist',
    club: 'Test FC',
    saveDate: '2027-03-01',
    created: '2027-03-01',
    name: 'Striker List',
    desc: 'Top targets',
    total: 5000, // clamps to 999
    currency: '$',
    targets: [
      null,
      ['bad'],
      { n: '' }, // missing name -> filtered out
      {
        n: 'Valid Target',
        p: '',
        a: 12, // < 14 -> null
        cl: '',
        t: '',
        r: '',
        f: 105, // clamps to 100
        fe: '',
        co: '',
        pa: 185,
      },
      {
        n: 'Veteran Target',
        p: 'ST',
        a: 60, // > 55 -> null
        cl: 'Club X',
        t: 'Priority',
        r: 'Poacher',
        f: 78,
        fe: '$2M',
        co: '6m',
      },
    ],
  });
  const decodedShortlist = decodeSharePayload(rawShortlistToken);
  assert.ok(decodedShortlist && decodedShortlist.v === 2 && decodedShortlist.mode === 'shortlist');
  assert.equal(decodedShortlist.total, 999);
  assert.equal(decodedShortlist.currency, '$');
  assert.equal(decodedShortlist.targets.length, 2);
  assert.equal(decodedShortlist.targets[0].p, '--');
  assert.equal(decodedShortlist.targets[0].a, null);
  assert.equal(decodedShortlist.targets[0].t, 'Watchlist');
  assert.equal(decodedShortlist.targets[0].f, 100);
  assert.equal('pa' in decodedShortlist.targets[0], false);
  assert.equal(decodedShortlist.targets[1].a, null);
});

test('R587: describeSharePayload covers v1, v2 club, v2 tactics (with/without RD, AF, TI singular/plural), and v2 shortlist (singular/plural/desc)', () => {
  // v1 and v2 club delegate to describeShareSummary
  const v1Desc = describeSharePayload(buildShareSummary(sources));
  assert.ok(v1Desc.some((l) => l.includes('KVV Zelzate, 11/08/2027')));

  const v2ClubDesc = describeSharePayload(buildClubSharePayloadV2(sources));
  assert.ok(v2ClubDesc.some((l) => l.includes('Squad and staff counts')));

  // v2 tactics with RD, RDS, AF, and 1 team instruction ("label" singular)
  const tacticsFull = buildTacticsSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    formation: '4-3-3 DM Wide',
    presetName: 'Home',
    mentality: 'Positive',
    restDefenseStructure: '2-3 Rest-Defence',
    restDefenseScore: 84,
    avgFitPct: 81,
    teamInstructions: { inPossession: ['Play Out Of Defence'] },
    slots: makeTacticSlots(11, false, false),
  });
  const tacticsFullLines = describeSharePayload(tacticsFull).join(' | ');
  assert.match(
    tacticsFullLines,
    /Rest-Defence stability \(84\/100, 2-3 Rest-Defence\) and Avg XI Fit \(81%\)/,
  );
  assert.match(tacticsFullLines, /1 team instruction label across phases/);
  assert.match(tacticsFullLines, /no raw CA\/PA/);

  // v2 tactics without RD, without AF, without saveDate, and multiple team instructions ("labels" plural)
  const tacticsMinimal = buildTacticsSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '',
    formation: '4-4-2',
    restDefenseScore: null,
    avgFitPct: null,
    teamInstructions: {
      inPossession: ['Short Passing'],
      outOfPossession: ['High Press'],
    },
    slots: makeTacticSlots(11, false, false),
  });
  const tacticsMinLines = describeSharePayload(tacticsMinimal).join(' | ');
  assert.match(tacticsMinLines, /Club name and save date \(KVV Zelzate\)/);
  assert.match(tacticsMinLines, /Average XI Fit \(not set\)/);
  assert.match(tacticsMinLines, /2 team instruction labels across phases/);

  // v2 shortlist with 1 target ("target" singular) and desc
  const shortlistSingle = buildShortlistSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    shortlistName: 'Striker Hunt',
    description: 'Immediate starter',
    targets: makeShortlistTargets(1, false),
  });
  const singleLines = describeSharePayload(shortlistSingle).join(' | ');
  assert.match(singleLines, /Shortlist "Striker Hunt" and its short note/);
  assert.match(singleLines, /1 recruitment target \(/);

  // v2 shortlist with multiple targets ("targets" plural), no desc, no saveDate
  const shortlistMulti = buildShortlistSharePayload({
    clubName: 'KVV Zelzate',
    saveDate: '',
    shortlistName: 'Summer Watch',
    targets: makeShortlistTargets(3, false),
  });
  const multiLines = describeSharePayload(shortlistMulti).join(' | ');
  assert.match(multiLines, /Club name and save date \(KVV Zelzate\)/);
  assert.match(multiLines, /Shortlist "Summer Watch"/);
  assert.doesNotMatch(multiLines, /short note/);
  assert.match(multiLines, /3 recruitment targets \(/);
});

test('R587: covers default/omitted field fallbacks across builders, decoders, and describers', () => {
  // buildShareSummary defaults: empty clubName, tactic with empty formation, tactic without p/m and null rd
  const emptyFormation = buildShareSummary({
    clubName: '',
    saveDate: '',
    players: [],
    tactic: { formation: '   ', restDefenseScore: null },
  });
  assert.equal(emptyFormation.club, 'FM27 save');
  assert.equal(emptyFormation.tactic, undefined);

  const minimalTacticSummary = buildShareSummary({
    clubName: 'Minimal FC',
    saveDate: '',
    players: [],
    tactic: { formation: '4-4-2', restDefenseScore: null },
  });
  assert.deepEqual(minimalTacticSummary.tactic, { f: '4-4-2', rd: null });
  const minDesc = describeShareSummary(minimalTacticSummary).join(' | ');
  assert.match(minDesc, /Active tactic overview \(4-4-2\)/);
  assert.doesNotMatch(minDesc, /Rest-Defence/);

  // decodeShareSummary edge cases: JSON "null", non-array top, null top entry, tactic with empty f & null rd, non-numeric squad/staff
  assert.equal(decodeShareSummary(toBase64UrlJson(null)), null);
  const sparseV1 = decodeShareSummary(
    toBase64UrlJson({
      v: 1,
      club: 'Sparse FC',
      squad: 'bad',
      staff: null,
      top: 'not-array',
      tactic: { f: '' },
    }),
  );
  assert.ok(sparseV1);
  assert.equal(sparseV1.squad, 0);
  assert.equal(sparseV1.staff, 0);
  assert.deepEqual(sparseV1.top, []);
  assert.equal(sparseV1.tactic, undefined);

  const nullEntryV1 = decodeShareSummary(
    toBase64UrlJson({
      v: 1,
      club: 'Null Entry FC',
      top: [null, { n: '' }, { n: 'Valid', p: 'ST', r: '7.5' }],
      tactic: { f: '4-4-2', rd: null },
    }),
  );
  assert.ok(nullEntryV1);
  assert.equal(nullEntryV1.top.length, 1);
  assert.deepEqual(nullEntryV1.tactic, { f: '4-4-2', rd: null });

  // decodeSharePayload (decodeClubFields) with sparse v2 club payload
  const sparseV2Club = decodeSharePayload(
    toBase64UrlJson({
      v: 2,
      mode: 'club',
      club: 'Sparse V2 Club',
      squad: 'bad',
      staff: undefined,
      top: [null, { n: '' }],
      tactic: { f: '3-5-2', rd: null },
      currencySymbol: '$',
    }),
  );
  assert.ok(sparseV2Club && sparseV2Club.v === 2 && sparseV2Club.mode === 'club');
  assert.equal(sparseV2Club.squad, 0);
  assert.equal(sparseV2Club.currency, '$');
  assert.deepEqual(sparseV2Club.top, []);
  assert.deepEqual(sparseV2Club.tactic, { f: '3-5-2', rd: null });

  const nonArrayTopV2Club = decodeSharePayload(
    toBase64UrlJson({
      v: 2,
      mode: 'club',
      club: 'No Top Club',
      top: 'bad',
      tactic: { f: '' },
    }),
  );
  assert.ok(nonArrayTopV2Club && nonArrayTopV2Club.v === 2 && nonArrayTopV2Club.mode === 'club');
  assert.equal(nonArrayTopV2Club.currencySymbol, '£');
  assert.equal(nonArrayTopV2Club.tactic, undefined);

  // buildTacticsSharePayload defaults: empty formation/club, empty slot fields, >8 instructions, low star rating clamped to 1.0
  const fallbackTactic = buildTacticsSharePayload({
    clubName: '',
    saveDate: '',
    formation: '',
    teamInstructions: {
      inPossession: Array.from({ length: 10 }, (_, i) => `Chip ${i + 1}`),
      inTransition: [],
      outOfPossession: [],
    },
    slots: [
      {
        slotId: '',
        label: '',
        playerName: '',
        ipRole: '',
        oopRole: '',
        combinedFitPct: null,
        abilityStars: 0.5,
      },
    ],
  });
  assert.equal(fallbackTactic.club, 'FM27 save');
  assert.equal(fallbackTactic.f, '4-3-3 DM Wide');
  assert.equal(fallbackTactic.ti?.ip?.length, 8);
  assert.equal(fallbackTactic.slots[0].id, 'S1');
  assert.equal(fallbackTactic.slots[0].n, 'Unassigned');
  assert.equal(fallbackTactic.slots[0].ip, 'Role');
  assert.equal(fallbackTactic.slots[0].s, 1);

  // buildTacticsSharePayload with empty instruction arrays -> ti omitted
  const emptyTiTactic = buildTacticsSharePayload({
    clubName: 'Empty TI FC',
    saveDate: '2027-03-01',
    formation: '4-3-3',
    restDefenseScore: 72,
    avgFitPct: null,
    teamInstructions: { inPossession: ['  '], inTransition: [], outOfPossession: [] },
    slots: [],
  });
  assert.equal(emptyTiTactic.ti, undefined);
  const rdNoAfDesc = describeSharePayload(emptyTiTactic).join(' | ');
  assert.match(rdNoAfDesc, /Rest-Defence stability \(72\/100\)/);
  assert.doesNotMatch(rdNoAfDesc, /Avg XI Fit/);
  assert.doesNotMatch(rdNoAfDesc, /team instruction/);

  // describeSharePayload tactics with rd === null and af !== null
  const afOnlyDesc = describeSharePayload(
    buildTacticsSharePayload({
      clubName: 'AF Only FC',
      saveDate: '2027-03-01',
      formation: '4-3-3',
      restDefenseScore: null,
      avgFitPct: 79,
      slots: [],
    }),
  ).join(' | ');
  assert.match(afOnlyDesc, /Average XI Fit \(79%\)/);

  // buildShortlistSharePayload defaults: empty club, empty shortlistName, empty target fields
  const fallbackShortlist = buildShortlistSharePayload({
    clubName: '',
    saveDate: '',
    shortlistName: '',
    targets: [
      {
        name: '',
        position: '',
        age: null,
        currentClub: '',
        tierLabel: '',
        bestIpRole: '',
        ipRoleFitPct: null,
        feeLabel: '',
        contractLabel: '',
      },
    ],
  });
  assert.equal(fallbackShortlist.club, 'FM27 save');
  assert.equal(fallbackShortlist.name, 'Recruitment Shortlist');
  assert.equal(fallbackShortlist.targets[0].n, 'Unknown');
  assert.equal(fallbackShortlist.targets[0].p, '--');
  assert.equal(fallbackShortlist.targets[0].t, 'Watchlist');

  // decodeV2Tactics and decodeV2Shortlist without optional fields
  const minimalDecodedTactics = decodeSharePayload(
    toBase64UrlJson({
      v: 2,
      mode: 'tactics',
      club: 'Min Tac FC',
      f: '4-4-2',
      ti: 'bad-ti',
      slots: [{ id: 'GK', l: 'GK', n: 'Keeper', ip: 'GK', oop: 'GK', f: 80, s: 3.5 }],
    }),
  );
  assert.ok(
    minimalDecodedTactics &&
      minimalDecodedTactics.v === 2 &&
      minimalDecodedTactics.mode === 'tactics',
  );
  assert.equal(minimalDecodedTactics.ti, undefined);
  assert.equal(minimalDecodedTactics.p, undefined);

  const minimalDecodedShortlist = decodeSharePayload(
    toBase64UrlJson({
      v: 2,
      mode: 'shortlist',
      club: 'Min List FC',
      name: 'List',
      total: 0,
      currency: '¥',
      targets: [],
    }),
  );
  assert.ok(
    minimalDecodedShortlist &&
      minimalDecodedShortlist.v === 2 &&
      minimalDecodedShortlist.mode === 'shortlist',
  );
  assert.equal(minimalDecodedShortlist.total, undefined);
  assert.equal(minimalDecodedShortlist.currency, undefined);
});

test('R638: v2 share payloads round-trip demo flag, omit when false, survive budget trimming, and keep legacy links compatible', () => {
  const realClub = buildClubSharePayloadV2(sources);
  assert.equal('demo' in realClub, false);
  const realClubToken = encodeSharePayloadWithBudget(realClub).token!;
  const decodedRealClub = decodeSharePayload(realClubToken);
  assert.ok(decodedRealClub && decodedRealClub.v === 2 && decodedRealClub.mode === 'club');
  assert.equal('demo' in decodedRealClub, false);
  assert.equal(
    describeSharePayload(decodedRealClub).some((line) => /Demo Mode sample club/.test(line)),
    false,
  );

  const demoClub = buildClubSharePayloadV2({
    ...sources,
    clubName: 'FC Northbridge',
    saveDate: '14 Nov 2026',
    isDemoMode: true,
  });
  assert.equal(demoClub.demo, true);
  const demoClubEncoded = encodeSharePayloadWithBudget(demoClub);
  assert.ok(demoClubEncoded.token);
  const decodedDemoClub = decodeSharePayload(demoClubEncoded.token);
  assert.ok(decodedDemoClub && decodedDemoClub.v === 2 && decodedDemoClub.mode === 'club');
  assert.equal(decodedDemoClub.demo, true);
  assert.ok(
    describeShareSummary(decodedDemoClub).some((line) => /Demo Mode sample club/.test(line)),
  );
  assert.ok(
    describeSharePayload(decodedDemoClub).some((line) => /Demo Mode sample club/.test(line)),
  );

  // Tactics v2 with demo: true and budget trimming
  const longInstructions = Array.from(
    { length: 8 },
    (_, idx) => `Instruction Label ${idx + 1} Extra`,
  );
  const heavySlots: TacticsShareSlotInput[] = Array.from({ length: 11 }, (_, idx) => ({
    slotId: `S${idx + 1}`,
    label: `P${idx + 1}`,
    playerName: `Demo Player Long Name ${idx + 1}`,
    ipRole: `Advanced Inverted Playmaker ${idx + 1}`,
    oopRole: `Pressing Wide Midfielder ${idx + 1}`,
    ipFitPct: 88,
    oopFitPct: 84,
    combinedFitPct: 86,
    abilityStars: 4.0,
  }));
  const demoTactics = buildTacticsSharePayload({
    clubName: 'FC Northbridge',
    saveDate: '14 Nov 2026',
    formation: '4-3-3 DM Wide',
    presetName: 'Home Press',
    mentality: 'Positive',
    restDefenseStructure: '2-3 Rest-Defence',
    restDefenseScore: 78,
    avgFitPct: 86,
    teamInstructions: {
      inPossession: longInstructions,
      inTransition: longInstructions,
      outOfPossession: longInstructions,
    },
    slots: heavySlots,
    isDemoMode: true,
    generatedAt: new Date('2026-12-20T12:00:00Z'),
  });
  assert.equal(demoTactics.demo, true);
  const demoTacticsEncoded = encodeSharePayloadWithBudget(demoTactics);
  assert.ok(demoTacticsEncoded.token);
  assert.equal(demoTacticsEncoded.payload.demo, true);
  const decodedDemoTactics = decodeSharePayload(demoTacticsEncoded.token);
  assert.ok(
    decodedDemoTactics && decodedDemoTactics.v === 2 && decodedDemoTactics.mode === 'tactics',
  );
  assert.equal(decodedDemoTactics.demo, true);
  assert.ok(
    describeSharePayload(decodedDemoTactics).some((line) => /Demo Mode sample club/.test(line)),
  );

  // Shortlist v2 with demo: true and budget trimming
  const heavyTargets: ShortlistShareTargetInput[] = Array.from({ length: 18 }, (_, idx) => ({
    name: `Demo Target Long Name ${idx + 1}`,
    position: 'AMR',
    age: 21,
    currentClub: `Sample Rival Club ${idx + 1}`,
    tierLabel: 'Priority Target',
    bestIpRole: 'Inverted Winger Support',
    ipRoleFitPct: 87,
    feeLabel: '£12.5M - £16.0M',
    contractLabel: 'Expires Jun 2028',
  }));
  const demoShortlist = buildShortlistSharePayload({
    clubName: 'FC Northbridge',
    saveDate: '14 Nov 2026',
    shortlistName: 'Summer Demo Targets',
    description:
      'A long shortlist note that triggers trimming when paired with many targets in Demo Mode.',
    currency: '£',
    targets: heavyTargets,
    isDemoMode: true,
    generatedAt: new Date('2026-12-20T12:00:00Z'),
  });
  assert.equal(demoShortlist.demo, true);
  const demoShortlistEncoded = encodeSharePayloadWithBudget(demoShortlist, heavyTargets.length);
  assert.ok(demoShortlistEncoded.token);
  assert.equal(demoShortlistEncoded.payload.demo, true);
  const decodedDemoShortlist = decodeSharePayload(demoShortlistEncoded.token);
  assert.ok(
    decodedDemoShortlist &&
      decodedDemoShortlist.v === 2 &&
      decodedDemoShortlist.mode === 'shortlist',
  );
  assert.equal(decodedDemoShortlist.demo, true);
  assert.ok(
    describeSharePayload(decodedDemoShortlist).some((line) => /Demo Mode sample club/.test(line)),
  );

  // Legacy v1 link without demo decodes cleanly as a normal save
  const legacyV1Token = encodeShareSummary(buildShareSummary(sources));
  assert.ok(legacyV1Token);
  const decodedLegacyV1 = decodeSharePayload(legacyV1Token);
  assert.ok(decodedLegacyV1 && decodedLegacyV1.v === 1);
  assert.equal('demo' in decodedLegacyV1, false);
});

test('R866: v2 club share payloads carry optional fastSync flag within token budget while keeping legacy links backward-compatible', () => {
  // Fast Sync v2 club payload encodes, stays within SHARE_TOKEN_MAX_LENGTH, decodes fastSync: true, and discloses it
  const fastSyncClub = buildClubSharePayloadV2({
    ...sources,
    isFastSync: true,
    generatedAt: new Date('2026-12-27T12:00:00Z'),
  });
  assert.equal(fastSyncClub.fastSync, true);
  const encodedFastSync = encodeSharePayloadWithBudget(fastSyncClub);
  assert.ok(encodedFastSync.token);
  assert.ok(encodedFastSync.length <= SHARE_TOKEN_MAX_LENGTH);
  assert.equal(encodedFastSync.payload.fastSync, true);

  const decodedFastSync = decodeSharePayload(encodedFastSync.token);
  assert.ok(decodedFastSync && decodedFastSync.v === 2 && decodedFastSync.mode === 'club');
  assert.equal(decodedFastSync.fastSync, true);
  assert.ok(
    describeShareSummary(decodedFastSync).some((line) => /Fast Sync partial-save label/.test(line)),
  );
  assert.ok(
    describeSharePayload(decodedFastSync).some((line) => /Fast Sync partial-save label/.test(line)),
  );

  // Full Sync v2 club payload omits fastSync and disclosure line
  const fullSyncClub = buildClubSharePayloadV2({
    ...sources,
    isFastSync: false,
    generatedAt: new Date('2026-12-27T12:00:00Z'),
  });
  assert.equal('fastSync' in fullSyncClub, false);
  const encodedFullSync = encodeSharePayloadWithBudget(fullSyncClub);
  assert.ok(encodedFullSync.token);
  const decodedFullSync = decodeSharePayload(encodedFullSync.token);
  assert.ok(decodedFullSync && decodedFullSync.v === 2 && decodedFullSync.mode === 'club');
  assert.equal(decodedFullSync.fastSync, undefined);
  assert.equal(
    describeShareSummary(decodedFullSync).some((line) => /Fast Sync/.test(line)),
    false,
  );

  // Legacy v2 club token without fastSync or with non-boolean fastSync treats it as false/omitted
  const legacyV2Token = toBase64UrlJson({
    v: 2,
    mode: 'club',
    club: 'Legacy V2 FC',
    saveDate: '01/09/2026',
    squad: 24,
    staff: 9,
    wageBillPw: 12_000,
    wageBudgetPw: 15_000,
    balance: 900_000,
    runway: '12 months',
    top: [],
    created: '2026-09-01',
  });
  const decodedLegacyV2 = decodeSharePayload(legacyV2Token);
  assert.ok(decodedLegacyV2 && decodedLegacyV2.v === 2 && decodedLegacyV2.mode === 'club');
  assert.equal(decodedLegacyV2.fastSync, undefined);

  const hostileFastSyncToken = toBase64UrlJson({
    v: 2,
    mode: 'club',
    club: 'Hostile Flag FC',
    saveDate: '01/09/2026',
    squad: 20,
    staff: 5,
    wageBillPw: null,
    wageBudgetPw: null,
    balance: null,
    runway: '',
    top: [],
    fastSync: 'true',
    created: '2026-09-01',
  });
  const decodedHostile = decodeSharePayload(hostileFastSyncToken);
  assert.ok(decodedHostile && decodedHostile.v === 2 && decodedHostile.mode === 'club');
  assert.equal(decodedHostile.fastSync, undefined);
});

test('R894: decodeShareSummary and decodeSharePayload return equal ShareSummary objects for valid v1 tokens', () => {
  const summary = buildShareSummary(sources);
  const token = encodeShareSummary(summary);
  assert.ok(token);
  const viaSummary = decodeShareSummary(token);
  const viaPayload = decodeSharePayload(token);
  assert.ok(viaSummary);
  assert.deepEqual(viaSummary, viaPayload);
});
