import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { SolvedSlot } from './bestXiSolver';
import { findShortlistCoverTargets } from './pitchShortlistCover';
import { PitchPositionCoverSheet } from '../components/pitch/PitchPositionCoverSheet';
import { mapSolvedSlotToBucketCode } from '../components/recruitment/recruitmentTypes';
import type { ShortlistAgentQuoteMap } from './shortlistAgentQuotes';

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
  const shortlistCandidates = findShortlistCoverTargets([target], slot, quotes, 3);

  const html = renderToStaticMarkup(
    React.createElement(PitchPositionCoverSheet, {
      isOpen: true,
      onClose: () => {},
      slot,
      candidates: [],
      shortlistCandidates,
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
      shortlistCandidates: [],
      onOpenFullShortlistForSlot: () => {},
    }),
  );

  assert.match(html, /Open Full Shortlist for ST/);
  assert.match(html, /Channel Forward \/ Central Outlet Centre Forward/);
  assert.doesNotMatch(html, /\bCA\s*:\s*\d+|\bPA\s*:\s*\d+/);
});
