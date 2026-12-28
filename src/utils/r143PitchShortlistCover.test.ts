import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  evaluatePlayerForSlot,
  isNaturalPositionCandidateForSlot,
  type SolvedSlot,
} from './bestXiSolver';
import { findShortlistCoverTargets } from './pitchShortlistCover';
import { buildScoutTargetPlayerRecord } from './recruitmentHelpers';
import { measureWithGuardrail } from '../testUtils/timingGuardrail';
import { PitchPositionCoverSheet } from '../components/pitch/PitchPositionCoverSheet';
import { mapSolvedSlotToBucketCode } from '../components/recruitment/recruitmentTypes';
import type { ShortlistAgentQuoteMap } from './shortlistAgentQuotes';
import { SHORTLIST_AGENT_QUOTES_KEY } from './shortlistAgentQuotesSchema';

function makeStarter(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'starter-st',
    name: 'Mbey Epolo',
    number: 9,
    position: 'ST (C)',
    apps: '9',
    minutes: 800,
    rating: 7.17,
    goals: 9,
    xG: 6.93,
    xGPer90: 0.78,
    assists: 1,
    xA: 0.8,
    xAPer90: 0.09,
    drbPer90: 1.4,
    prPassesPer90: 2.1,
    hdrPct: 48,
    intPer90: 0.2,
    tckPct: 55,
    personality: 'Resolute',
    age: 23,
    ability: 3.5,
    potential: 4.0,
    expires: '2028-06-30',
    nation: 'BEL',
    wagePw: 650,
    status: 'Starter',
    sharpness: 92,
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 12,
      determination: 13,
      passing: 11,
      finishing: 13,
      tackling: 6,
      offTheBall: 13,
      composure: 12,
      workRate: 13,
      decisions: 12,
      firstTouch: 12,
    },
    ...overrides,
  };
}

function makeSlot(player: PlayerRecord | null): SolvedSlot {
  return {
    slotId: 'ST',
    label: 'ST',
    positionGroup: 'Striker',
    flank: 'C',
    x: 50,
    y: 16,
    ipRole: 'Channel Forward',
    oopRole: 'Central Outlet Centre Forward',
    player,
    ipFitPct: 68,
    oopFitPct: 66,
    combinedFitPct: 67,
    isNaturalPosition: true,
    warnings: [],
  };
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    age: 21,
    nationality: 'BEL',
    primaryPosition: 'ST (C)',
    currentClub: 'KMSK Deinze',
    shortlistOrigin: 'in_game_shortlist',
    currentWagePw: 320,
    transferValue: 95000,
    transferValueState: 'ok',
    isFreeAgent: false,
    isLoanCandidate: false,
    contractExpiryMonths: 14,
    demandedWageEur: 0,
    attributes: {
      pace: 16,
      acceleration: 16,
      stamina: 15,
      finishing: 15,
      offTheBall: 15,
      composure: 14,
      workRate: 15,
      decisions: 14,
      firstTouch: 14,
      dribbling: 14,
    },
    ...overrides,
  };
}

test('R143: findShortlistCoverTargets ranks natural role fits, excludes Not For Sale and Not Interested, and limits to top 3', () => {
  const slot = makeSlot(makeStarter());
  const targets: RecruitmentTarget[] = [
    makeTarget({
      uid: 101,
      name: 'Lucas De Vries',
      isFreeAgent: true,
      currentClub: 'Free Agent',
      currentWagePw: 0,
    }),
    makeTarget({ uid: 102, name: 'Capped Striker', transferValueState: 'capped' }),
    makeTarget({ uid: 103, name: 'Declined Striker' }),
    makeTarget({ uid: 104, name: 'Loan Striker', isLoanCandidate: true, currentWagePw: 400 }),
    makeTarget({ uid: 105, name: 'Expiring Striker', contractExpiryMonths: 4, currentWagePw: 280 }),
    makeTarget({ uid: 106, name: 'Fourth Striker', attributes: { pace: 11, finishing: 11 } }),
    makeTarget({
      uid: 107,
      name: 'Pure Keeper',
      primaryPosition: 'GK',
      attributes: { reflexes: 15, handling: 15 },
    }),
  ];

  const quotes: ShortlistAgentQuoteMap = {
    '103': {
      targetUid: 103,
      interest: 'not_interested',
      dealType: 'permanent',
      quotedWagePw: null,
      quotedFee: null,
      updatedAt: '2027-10-09',
    },
    '104': {
      targetUid: 104,
      interest: 'interested',
      dealType: 'loan_1yr',
      quotedWagePw: 250,
      quotedFee: 0,
      updatedAt: '2027-10-09',
    },
  };

  const results = findShortlistCoverTargets(targets, slot, quotes, 3);
  assert.equal(results.length, 3);

  const names = results.map((r) => r.target.name);
  assert.ok(!names.includes('Capped Striker'), 'Not For Sale targets must be excluded');
  assert.ok(
    !names.includes('Declined Striker'),
    'Not Interested Agent Quote targets must be excluded',
  );
  assert.ok(!names.includes('Pure Keeper'), 'Out-of-position GK must be excluded from ST slot');

  const loanMatch = results.find((r) => r.target.uid === 104);
  assert.ok(loanMatch, 'Interested 1-Yr Loan target should appear in top 3');
  assert.equal(loanMatch.quoteBadge?.tone, 'emerald');
  assert.equal(loanMatch.dealLabel, '1-Yr Loan');
  assert.match(loanMatch.wageLabel, /£250\/wk \(Agent\)/);
  assert.ok(
    loanMatch.fitDeltaVsStarter !== null && loanMatch.fitDeltaVsStarter > 0,
    'Stronger target should show positive fit delta vs starter',
  );

  const expiringMatch = results.find((r) => r.target.uid === 105);
  assert.ok(expiringMatch, 'Expiring striker should appear');
  assert.equal(expiringMatch.dealLabel, 'Expiring ≤6m');
  assert.match(expiringMatch.wageLabel, /Now £280\/wk · ask agent/);
});

test('R143: PitchPositionCoverSheet renders Shortlist Fits section with VS Starter action and zero raw CA/PA', () => {
  const starter = makeStarter();
  const slot = makeSlot(starter);
  const target = makeTarget({
    uid: 201,
    name: 'Hasan Bulut',
    currentClub: 'OH Leuven',
    isLoanCandidate: true,
    currentWagePw: 100,
  });
  const quotes: ShortlistAgentQuoteMap = {
    '201': {
      targetUid: 201,
      interest: 'interested',
      dealType: 'loan_1yr',
      quotedWagePw: 150,
      quotedFee: 0,
      updatedAt: '2027-10-09',
    },
  };
  const html = renderToStaticMarkup(
    React.createElement(PitchPositionCoverSheet, {
      isOpen: true,
      onClose: () => {},
      slot,
      candidates: [],
      recruitmentTargets: [target],
      sessionStorage: {
        getItem: (key) => (key === SHORTLIST_AGENT_QUOTES_KEY ? JSON.stringify(quotes) : null),
      },
      onAskAnalyst: () => {},
    }),
  );

  assert.match(html, /Shortlist Fits \(1\)/);
  assert.match(html, /Hasan Bulut/);
  assert.match(html, /OH Leuven/);
  assert.match(html, /1-Yr Loan/);
  assert.match(html, /£150\/wk \(Agent\)/);
  assert.match(html, /VS Starter/);
  assert.match(html, /VS Starter: compare Hasan Bulut with Mbey Epolo/);
  assert.doesNotMatch(html, /\bCA\s*:\s*\d+|\bPA\s*:\s*\d+/);
});

test('R234/R645: findShortlistCoverTargets threads currencySymbol across agent quotes and demandedWageEur estimates', () => {
  const slot = makeSlot(makeStarter());
  const quotedTarget = makeTarget({
    uid: 301,
    name: 'Quoted Striker',
    currentWagePw: 500,
  });
  const demandedEurTarget = makeTarget({
    uid: 302,
    name: 'Euro Demand Striker',
    currentWagePw: 0,
    demandedWageEur: 1_200,
  });
  const quotes: ShortlistAgentQuoteMap = {
    '301': {
      targetUid: 301,
      interest: 'interested',
      dealType: 'permanent',
      quotedWagePw: 900,
      quotedFee: 250_000,
      updatedAt: '2027-10-09',
    },
  };

  const usdResults = findShortlistCoverTargets(
    [quotedTarget, demandedEurTarget],
    slot,
    quotes,
    3,
    '$',
  );
  const quoted = usdResults.find((r) => r.target.uid === 301);
  const demandedUsd = usdResults.find((r) => r.target.uid === 302);

  assert.ok(quoted);
  assert.equal(quoted.wageLabel, '$900/wk (Agent)');
  assert.equal(quoted.dealLabel, 'Permanent · $250K');
  assert.ok(demandedUsd);
  assert.equal(demandedUsd.wageLabel, '$1.20K/wk (Est.)');

  const eurResults = findShortlistCoverTargets([demandedEurTarget], slot, {}, 3, '€');
  assert.equal(eurResults[0]?.wageLabel, '€1.20K/wk (Est.)');

  const gbpResults = findShortlistCoverTargets([demandedEurTarget], slot, {}, 3, '£');
  assert.equal(gbpResults[0]?.wageLabel, '£1.20K/wk (Est.)');
});

test('R369: mapSolvedSlotToBucketCode maps tactical slots cleanly and PitchPositionCoverSheet renders Open Full Shortlist drill-down action with zero raw CA/PA', () => {
  assert.equal(mapSolvedSlotToBucketCode({ positionGroup: 'Goalkeeper', flank: 'C' }), 'GK');
  assert.equal(mapSolvedSlotToBucketCode({ positionGroup: 'Centre-Back', flank: 'C' }), 'CB');
  assert.equal(
    mapSolvedSlotToBucketCode({ positionGroup: 'Full-Back / Wing-Back', flank: 'L' }),
    'LB',
  );
  assert.equal(
    mapSolvedSlotToBucketCode({ positionGroup: 'Full-Back / Wing-Back', flank: 'R' }),
    'RB',
  );
  assert.equal(
    mapSolvedSlotToBucketCode({ positionGroup: 'Defensive Midfielder', flank: 'C' }),
    'DM',
  );
  assert.equal(
    mapSolvedSlotToBucketCode({ positionGroup: 'Central Midfielder', flank: 'C' }),
    'CM',
  );
  assert.equal(
    mapSolvedSlotToBucketCode({ positionGroup: 'Attacking Midfielder', flank: 'C' }),
    'AM',
  );
  assert.equal(
    mapSolvedSlotToBucketCode({ positionGroup: 'Wide Midfielder / Winger', flank: 'L' }),
    'W',
  );
  assert.equal(mapSolvedSlotToBucketCode({ positionGroup: 'Striker', flank: 'C' }), 'ST');

  const starter = makeStarter();
  const slot = makeSlot(starter);
  const html = renderToStaticMarkup(
    React.createElement(PitchPositionCoverSheet, {
      isOpen: true,
      onClose: () => {},
      slot,
      candidates: [],
      onOpenFullShortlistForSlot: () => {},
    }),
  );

  assert.match(html, /Open Full Shortlist for ST/);
  assert.match(html, /Channel Forward \/ Central Outlet Centre Forward/);
  assert.doesNotMatch(html, /\bCA\s*:\s*\d+|\bPA\s*:\s*\d+/);
});

function referenceUnfilteredScan(
  targets: readonly RecruitmentTarget[],
  slot: SolvedSlot,
  quotes: ShortlistAgentQuoteMap = {},
  limit = 3,
): Array<{
  uid: number;
  combinedFitPct: number;
  ipFitPct: number;
  oopFitPct: number;
  isNaturalPosition: boolean;
  fitDeltaVsStarter: number | null;
}> {
  const matches = [];
  for (const target of targets) {
    if (target.transferValueState === 'capped') continue;
    const quote = quotes[String(target.uid)];
    if (quote?.interest === 'not_interested') continue;
    const adapter = buildScoutTargetPlayerRecord(target);
    const score = evaluatePlayerForSlot(
      adapter,
      slot.positionGroup,
      slot.ipRole,
      slot.oopRole,
      slot.flank,
    );
    if (!score.isNaturalPosition && score.combinedFitPct < 60) continue;
    const interestBoost = quote?.interest === 'interested' ? 4 : 0;
    const naturalBoost = score.isNaturalPosition ? 8 : 0;
    matches.push({
      uid: target.uid,
      name: target.name,
      combinedFitPct: score.combinedFitPct,
      ipFitPct: score.ipFitPct,
      oopFitPct: score.oopFitPct,
      isNaturalPosition: score.isNaturalPosition,
      fitDeltaVsStarter: slot.player ? score.combinedFitPct - slot.combinedFitPct : null,
      sortScore: score.combinedFitPct + naturalBoost + interestBoost,
    });
  }
  matches.sort((a, b) => {
    if (b.sortScore !== a.sortScore) return b.sortScore - a.sortScore;
    if (b.combinedFitPct !== a.combinedFitPct) return b.combinedFitPct - a.combinedFitPct;
    return a.name.localeCompare(b.name);
  });
  return matches.slice(0, limit).map(({ name: _name, sortScore: _sortScore, ...rest }) => rest);
}

test('R752: findShortlistCoverTargets matches unfiltered reference scan across ST, GK, DC, FB, and Winger slots including partial positionRatings and tie-breaks', () => {
  const slots: SolvedSlot[] = [
    makeSlot(makeStarter()),
    {
      ...makeSlot(makeStarter({ position: 'GK' })),
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      flank: 'C',
      ipRole: 'Ball-Playing Goalkeeper',
      oopRole: 'Sweeper Keeper',
    },
    {
      ...makeSlot(makeStarter({ position: 'D (C)' })),
      slotId: 'DCL',
      label: 'DC',
      positionGroup: 'Centre-Back',
      flank: 'C',
      ipRole: 'Ball-Playing Centre-Back',
      oopRole: 'Centre-Back',
    },
    {
      ...makeSlot(makeStarter({ position: 'D (L)' })),
      slotId: 'DL',
      label: 'DL',
      positionGroup: 'Full-Back / Wing-Back',
      flank: 'L',
      ipRole: 'Wing-Back',
      oopRole: 'Full-Back',
    },
    {
      ...makeSlot(makeStarter({ position: 'AM (R)' })),
      slotId: 'AMR',
      label: 'RW',
      positionGroup: 'Wide Midfielder / Winger',
      flank: 'R',
      ipRole: 'Winger',
      oopRole: 'Tracking Winger',
    },
  ];

  const pool: RecruitmentTarget[] = [
    // Exact ST with partial positionRatings omitting ST/STC (must still match via primaryPosition fallback)
    makeTarget({
      uid: 501,
      name: 'Alpha Striker',
      primaryPosition: 'ST (C)',
      positionRatings: { MC: 10 },
      attributes: { pace: 16, finishing: 16, offTheBall: 16, composure: 15, acceleration: 16 },
    }),
    // Identical attributes to test alphabetical tie-break
    makeTarget({
      uid: 502,
      name: 'Beta Striker',
      primaryPosition: 'ST (C)',
      positionRatings: { ST: 20 },
      attributes: { pace: 16, finishing: 16, offTheBall: 16, composure: 15, acceleration: 16 },
    }),
    makeTarget({
      uid: 503,
      name: 'Gamma Striker',
      primaryPosition: 'ST (C)',
      positionRatings: { ST: 16 },
      attributes: { pace: 15, finishing: 15, offTheBall: 15, composure: 14, acceleration: 15 },
    }),
    makeTarget({
      uid: 504,
      name: 'Natural Keeper',
      primaryPosition: 'GK',
      positionRatings: { GK: 20 },
      attributes: { reflexes: 16, handling: 16, oneOnOnes: 15, aerialReach: 15, positioning: 15 },
    }),
    makeTarget({
      uid: 505,
      name: 'Partial Keeper',
      primaryPosition: 'GK',
      positionRatings: { DC: 5 },
      attributes: { reflexes: 15, handling: 15, oneOnOnes: 14, aerialReach: 14, positioning: 14 },
    }),
    makeTarget({
      uid: 506,
      name: 'Solid Centre-Back',
      primaryPosition: 'D (C)',
      positionRatings: { DC: 20 },
      attributes: { tackling: 16, marking: 16, positioning: 16, heading: 15, strength: 15 },
    }),
    makeTarget({
      uid: 507,
      name: 'Left Full-Back',
      primaryPosition: 'D (L)',
      positionRatings: { DL: 19, WBL: 17, DR: 8 },
      attributes: { pace: 15, acceleration: 15, tackling: 14, crossing: 14, stamina: 15 },
    }),
    makeTarget({
      uid: 508,
      name: 'Right Full-Back',
      primaryPosition: 'D (R)',
      positionRatings: { DR: 20, WBR: 18, DL: 7 },
      attributes: { pace: 16, acceleration: 16, tackling: 15, crossing: 15, stamina: 16 },
    }),
    makeTarget({
      uid: 509,
      name: 'Right Winger',
      primaryPosition: 'AM (R)',
      positionRatings: { AMR: 20, MR: 16, AML: 9 },
      attributes: { pace: 17, acceleration: 17, dribbling: 16, crossing: 15, flair: 15 },
    }),
    makeTarget({
      uid: 510,
      name: 'Left Winger',
      primaryPosition: 'AM (L)',
      positionRatings: { AML: 20, ML: 18, AMR: 6 },
      attributes: { pace: 17, acceleration: 17, dribbling: 16, crossing: 15, flair: 15 },
    }),
    // Non-natural primary ST explicitly rated low at ST/STC
    makeTarget({
      uid: 511,
      name: 'Low-Familiarity ST',
      primaryPosition: 'ST (C)',
      positionRatings: { ST: 10, STC: 10, MC: 20 },
      attributes: { pace: 19, finishing: 19, offTheBall: 19, composure: 19, acceleration: 19 },
    }),
  ];

  const quotes: ShortlistAgentQuoteMap = {
    '503': {
      targetUid: 503,
      interest: 'interested',
      dealType: 'permanent',
      quotedWagePw: 300,
      quotedFee: 100_000,
      updatedAt: '2027-10-10',
    },
  };

  for (const slot of slots) {
    const actual = findShortlistCoverTargets(pool, slot, quotes, 3).map((r) => ({
      uid: r.target.uid,
      combinedFitPct: r.combinedFitPct,
      ipFitPct: r.ipFitPct,
      oopFitPct: r.oopFitPct,
      isNaturalPosition: r.isNaturalPosition,
      fitDeltaVsStarter: r.fitDeltaVsStarter,
    }));
    const expected = referenceUnfilteredScan(pool, slot, quotes, 3);
    assert.deepEqual(actual, expected, `Parity mismatch on slot ${slot.slotId}`);
  }

  assert.equal(
    isNaturalPositionCandidateForSlot(pool[0], 'Striker', 'C'),
    true,
    'Partial positionRatings omitting ST must still classify primaryPosition ST as natural',
  );
  assert.equal(
    isNaturalPositionCandidateForSlot(pool[3], 'Striker', 'C'),
    false,
    'GK must not classify as natural for Striker slot',
  );
});

test('R752: incompatible targets skip buildScoutTargetPlayerRecord and 2,000-target shortlist completes within timing budget', () => {
  const slot = makeSlot(makeStarter());
  let incompatibleAttributeReads = 0;

  const incompatibleGk = makeTarget({
    uid: 9001,
    name: 'Guarded Keeper',
    primaryPosition: 'GK',
    positionRatings: { GK: 20 },
  });
  Object.defineProperty(incompatibleGk, 'attributes', {
    configurable: true,
    enumerable: true,
    get() {
      incompatibleAttributeReads += 1;
      return { reflexes: 16 };
    },
  });

  const naturalSt = makeTarget({
    uid: 9002,
    name: 'Natural Striker',
    primaryPosition: 'ST (C)',
    positionRatings: { ST: 20 },
  });

  const guardResults = findShortlistCoverTargets([incompatibleGk, naturalSt], slot, {}, 3);
  assert.equal(guardResults.length, 1);
  assert.equal(guardResults[0].target.uid, 9002);
  assert.equal(
    incompatibleAttributeReads,
    0,
    'Incompatible targets must be pre-filtered before buildScoutTargetPlayerRecord reads attributes',
  );

  const positions = ['GK', 'D (C)', 'D (L)', 'D (R)', 'DM', 'M (C)', 'AM (L)', 'AM (R)', 'ST (C)'];
  const largePool: RecruitmentTarget[] = Array.from({ length: 2000 }, (_, i) => {
    const pos = positions[i % positions.length];
    return makeTarget({
      uid: 10_000 + i,
      name: `Shortlist Player ${String(i).padStart(4, '0')}`,
      primaryPosition: pos,
      attributes: {
        pace: 10 + (i % 9),
        acceleration: 10 + ((i + 2) % 9),
        finishing: 10 + ((i + 3) % 9),
        offTheBall: 10 + ((i + 4) % 9),
        composure: 10 + ((i + 5) % 9),
      },
    });
  });

  const { result: top3 } = measureWithGuardrail({
    label: 'R752 2,000-target findShortlistCoverTargets',
    run: () => findShortlistCoverTargets(largePool, slot, {}, 3),
    budgetMs: 250,
  });

  assert.equal(top3.length, 3);
});

test('R782: findShortlistCoverTargets excludes dismissed targets and matches evaluatePlayerForSlot under customRoleWeights', () => {
  const slot = makeSlot(makeStarter());
  const dismissedInterested = makeTarget({
    uid: 801,
    name: 'Dismissed Star Striker',
    attributes: {
      pace: 20,
      acceleration: 20,
      finishing: 20,
      offTheBall: 20,
      composure: 20,
      dribbling: 20,
      firstTouch: 20,
      decisions: 20,
      workRate: 20,
      stamina: 20,
      aggression: 20,
    },
  });
  const aerialTarget = makeTarget({
    uid: 802,
    name: 'Aerial Target',
    attributes: {
      pace: 10,
      acceleration: 10,
      finishing: 10,
      offTheBall: 10,
      composure: 10,
      dribbling: 10,
      firstTouch: 10,
      decisions: 10,
      workRate: 10,
      stamina: 10,
      aggression: 10,
      jumpingReach: 20,
      strength: 20,
      heading: 20,
    },
  });
  const paceTarget = makeTarget({
    uid: 803,
    name: 'Pace Striker',
    attributes: {
      pace: 19,
      acceleration: 19,
      finishing: 18,
      offTheBall: 18,
      composure: 17,
      dribbling: 17,
      firstTouch: 16,
      decisions: 16,
      workRate: 17,
      stamina: 17,
      aggression: 16,
      jumpingReach: 6,
      strength: 6,
      heading: 6,
    },
  });

  const quotes: ShortlistAgentQuoteMap = {
    '801': {
      targetUid: 801,
      interest: 'interested',
      dealType: 'permanent',
      quotedWagePw: 500,
      quotedFee: 100000,
      dismissReason: 'too_expensive',
      updatedAt: '2027-10-10',
    },
  };

  const customRoleWeights = {
    [`in::${slot.ipRole}`]: {
      jumpingReach: 5,
      strength: 5,
      heading: 5,
      pace: 0,
      acceleration: 0,
      finishing: 0,
      offTheBall: 0,
      composure: 0,
      dribbling: 0,
      firstTouch: 0,
      decisions: 0,
    },
    [`out::${slot.oopRole}`]: {
      jumpingReach: 5,
      strength: 5,
      heading: 5,
      workRate: 0,
      stamina: 0,
      aggression: 0,
      pace: 0,
      acceleration: 0,
    },
  };

  const results = findShortlistCoverTargets(
    [dismissedInterested, aerialTarget, paceTarget],
    slot,
    quotes,
    3,
    '£',
    customRoleWeights,
  );

  assert.ok(
    !results.some((r) => r.target.uid === 801),
    'Dismissed targets must be excluded even when quote.interest is interested',
  );
  assert.equal(results[0]?.target.uid, 802, 'Custom role weights should elevate Aerial Target');

  const expectedScore = evaluatePlayerForSlot(
    buildScoutTargetPlayerRecord(aerialTarget),
    slot.positionGroup,
    slot.ipRole,
    slot.oopRole,
    slot.flank,
    customRoleWeights,
  );
  assert.equal(results[0]?.combinedFitPct, expectedScore.combinedFitPct);
});
