import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { PlayerRecord } from '../types/fm27';
import {
  analyzePlayerCard,
  evaluateContractStanding,
  evaluateDevelopmentAdvice,
  evaluateDurability,
  evaluatePhysicalVerdict,
  evaluateSeasonProduction,
  evaluateSquadDepth,
  getBestIpRoleFitForPlayer,
  getPrimaryPositionCode,
  getRealShirtNumber,
  rankRolesForPlayer,
} from './playerCardAnalysis';
import {
  computeSquadRelativePercentile,
  getPizzaSlicesForPosition,
} from '../components/charts/PlayerRadarAndPizzaCharts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    number: 18,
    name: 'Wolf Ackx',
    position: 'STC, AML',
    apps: '0',
    minutes: 0,
    rating: null,
    goals: 0,
    xG: 0,
    xGPer90: 0,
    assists: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 0,
    hdrPct: 0,
    intPer90: 0,
    tckPct: 0,
    personality: 'Balanced',
    age: 25,
    ability: 3.5,
    potential: 5.0,
    heightCm: 167,
    expires: '30/06/2029',
    nation: 'Belgium',
    wagePw: 541,
    status: 'Starter',
    attributes: {
      pace: 15,
      acceleration: 16,
      stamina: 6,
      jumpingReach: 6,
      determination: 12,
      passing: 8,
      finishing: 9,
      tackling: 4,
      firstTouch: 10,
      decisions: 8,
      workRate: 10,
      offTheBall: 4,
      heading: 5,
      composure: 10,
      dribbling: 12,
      naturalFitness: 9,
    },
    ipRole: 'Centre Forward',
    oopRole: 'Central Outlet Centre Forward',
    notes: '',
    ...overrides,
  };
}

test('analyzePlayerCard generates plain-English verdict, strengths, watchpoints, and fragile durability for pacey low-stamina forward', () => {
  const wolf = makePlayer();
  const teammate = makePlayer({
    id: 'p-2',
    name: 'Joran Triest',
    ability: 4.0,
    attributes: { ...wolf.attributes, pace: 12, acceleration: 12, stamina: 14 },
  });
  const squad = [
    wolf,
    teammate,
    makePlayer({ id: 'p-3', position: 'MC', attributes: { ...wolf.attributes, pace: 11 } }),
    makePlayer({ id: 'p-4', position: 'DC', attributes: { ...wolf.attributes, pace: 10 } }),
    makePlayer({ id: 'p-5', position: 'GK', attributes: { ...wolf.attributes, pace: 8 } }),
  ];

  const result = analyzePlayerCard(wolf, squad);

  assert.ok(result.scoutingVerdict.includes('3.5★'));
  assert.ok(result.strengths.some((s) => s.label === 'Acceleration' && s.value === 16));
  assert.ok(result.strengths.some((s) => s.label === 'Pace' && s.value === 15));
  assert.ok(result.watchpoints.some((w) => w.label === 'Stamina' || w.label === 'Off the Ball'));
  assert.equal(result.physical.durability.tier, 'Fragile');
  assert.ok(result.physical.durability.headline.includes('60'));
  assert.ok(
    result.physical.speedIndex !== null &&
      result.physical.speedIndex >= 0 &&
      result.physical.speedIndex <= 100,
  );
  assert.ok(
    result.physical.aerialIndex !== null &&
      result.physical.aerialIndex >= 0 &&
      result.physical.aerialIndex <= 100,
  );
  assert.ok(
    result.physical.staminaIndex !== null &&
      result.physical.staminaIndex >= 0 &&
      result.physical.staminaIndex <= 100,
  );
  assert.equal(result.physical.speedIndex, 77);
  assert.equal(result.squadDepth?.rank, 2);
  assert.equal(result.squadDepth?.bestTeammate?.name, 'Joran Triest');
});

test('getRealShirtNumber suppresses #1 on outfield players but keeps #1 on goalkeepers', () => {
  const winger = makePlayer({ number: 1, position: 'AMR' });
  const gk = makePlayer({ number: 1, position: 'GK' });
  const striker = makePlayer({ number: 18, position: 'STC' });

  assert.equal(getRealShirtNumber(winger), null);
  assert.equal(getRealShirtNumber(gk), 1);
  assert.equal(getRealShirtNumber(striker), 18);
});

test('evaluateSeasonProduction distinguishes fast_sync_missing, no_appearances, and has_stats', () => {
  const zeroPlayer = makePlayer({ apps: '0', minutes: 0 });
  const activeTeammate = makePlayer({
    id: 'p-2',
    apps: '10',
    minutes: 900,
    goals: 6,
    xG: 4.2,
  });

  const fastSync = evaluateSeasonProduction(zeroPlayer, [zeroPlayer]);
  assert.equal(fastSync.mode, 'fast_sync_missing');

  const unusedSub = evaluateSeasonProduction(zeroPlayer, [zeroPlayer, activeTeammate]);
  assert.equal(unusedSub.mode, 'no_appearances');

  const clinical = evaluateSeasonProduction(activeTeammate, [zeroPlayer, activeTeammate]);
  assert.equal(clinical.mode, 'has_stats');
  assert.ok(clinical.finishingNote?.includes('above xG'));
});

test('R403: evaluateSeasonProduction treats "0 (0)" and zero-start variants as unplayed', () => {
  const zeroZeroPlayer = makePlayer({
    apps: '0 (0)',
    minutes: 0,
    goals: 0,
    assists: 0,
  });
  const subAppearancePlayer = makePlayer({
    id: 'p-sub',
    apps: '0 (2)',
    minutes: 0,
    goals: 0,
    assists: 0,
  });

  const preseason = evaluateSeasonProduction(zeroZeroPlayer, [zeroZeroPlayer], {
    isFastSync: false,
    playedMatchesCount: 0,
  });
  assert.equal(preseason.hasPlayed, false);
  assert.equal(preseason.mode, 'preseason_no_matches');

  const unusedWithSubTeammate = evaluateSeasonProduction(zeroZeroPlayer, [
    zeroZeroPlayer,
    subAppearancePlayer,
  ]);
  assert.equal(unusedWithSubTeammate.hasPlayed, false);
  assert.equal(unusedWithSubTeammate.mode, 'no_appearances');

  const subPlayed = evaluateSeasonProduction(subAppearancePlayer, [
    zeroZeroPlayer,
    subAppearancePlayer,
  ]);
  assert.equal(subPlayed.hasPlayed, true);
  assert.equal(subPlayed.mode, 'has_stats');
});

test('evaluateContractStanding detects Star Player promise vs Rotation status mismatch', () => {
  const player = makePlayer({
    wagePw: 625,
    status: 'Rotation',
    expires: '',
    contractExpiryMonths: 5,
    contractDetails: {
      promisedPlayingTime: 'Star Player',
      releaseClauses: [],
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
    },
  });

  const standing = evaluateContractStanding(player);
  assert.equal(standing.annualWage, 625 * 52);
  assert.equal(standing.renewalRisk, 'Expiring Soon');
  assert.ok(standing.promiseMismatch?.includes('Star Player'));
});

test('evaluateDurability classifies high stamina + natural fitness as Ironman', () => {
  const engine = makePlayer({
    attributes: {
      ...makePlayer().attributes,
      stamina: 15,
      naturalFitness: 14,
    },
  });
  assert.equal(evaluateDurability(engine).tier, 'Ironman');
});

test('getPizzaSlicesForPosition gives forwards attacking slices (no tackling) and squad-relative percentiles scale to squad', () => {
  const fwdSlices = getPizzaSlicesForPosition('STC, AML');
  assert.ok(fwdSlices.some((s) => s.key === 'finishing'));
  assert.ok(fwdSlices.some((s) => s.key === 'composure'));
  assert.equal(
    fwdSlices.some((s) => s.key === 'tackling'),
    false,
  );

  const squad = [8, 9, 10, 11, 15].map((pace, i) =>
    makePlayer({
      id: `sq-${i}`,
      attributes: { ...makePlayer().attributes, pace },
    }),
  );
  const topPct = computeSquadRelativePercentile(15, 'pace', squad);
  const lowPct = computeSquadRelativePercentile(8, 'pace', squad);
  assert.ok(topPct >= 85);
  assert.ok(lowPct <= 15);
});

test('role-fit explainability lists attribute weights, thresholds and a nearest alternative', () => {
  const wolf = makePlayer();
  const ranked = rankRolesForPlayer(wolf, 'In Possession');
  assert.ok(ranked.length > 0);
  const best = ranked[0];

  assert.ok(best.attributeWeights.length > 0);
  assert.ok(
    best.attributeWeights.every(
      (attr) =>
        (attr.missing
          ? attr.value === null && attr.weightedPoints === null
          : attr.value !== null && attr.value >= 1 && attr.value <= 20) &&
        attr.weight >= 1 &&
        attr.weight <= 3,
    ),
  );
  const share = best.attributeWeights.reduce((sum, attr) => sum + attr.weightSharePct, 0);
  assert.ok(share >= 95 && share <= 105, `weight shares should total ~100, got ${share}`);
  assert.ok(best.attributeWeights.some((attr) => attr.weight === 3));
  assert.ok(best.keyThresholds.length > 0);
  assert.ok(best.nearestAlternative);
  assert.notEqual(best.nearestAlternative?.roleName, best.role.name);
  assert.equal(best.nearestAlternative?.fitPct, ranked[1].fitPct);
});

test('missing role attributes are labelled and do not appear as supporting strengths', () => {
  const thin = makePlayer({
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 10,
      jumpingReach: 10,
      determination: 10,
      passing: 10,
      finishing: 10,
      tackling: 10,
      firstTouch: 10,
      decisions: 10,
      workRate: 10,
      offTheBall: 10,
    },
  });
  const best = rankRolesForPlayer(thin, 'In Possession')[0];
  const missing = best.attributeWeights.filter((attr) => attr.missing);
  assert.ok(missing.length > 0);
  assert.ok(missing.every((m) => m.value === null && m.weightedPoints === null));
  assert.ok(best.topSupporting.every((item) => !missing.some((m) => m.label === item.label)));
});

test('R260: empty attributes produce Unrated durability/physical verdicts and empty keyThresholds without fabricated 9/10 values', () => {
  const emptyPlayer = makePlayer({
    position: 'STC',
    positionRatings: undefined,
    attributes: {} as unknown as PlayerRecord['attributes'],
  });

  const ranked = rankRolesForPlayer(emptyPlayer, 'In Possession');
  assert.ok(ranked.length > 0);
  const first = ranked[0];
  assert.ok(first.attributeWeights.every((w) => w.value === null && w.weightedPoints === null));
  assert.deepEqual(first.keyThresholds, []);

  const durability = evaluateDurability(emptyPlayer);
  assert.equal(durability.tier, 'Unrated');
  assert.equal(durability.stamina, null);

  const physical = evaluatePhysicalVerdict(emptyPlayer, [emptyPlayer]);
  assert.equal(physical.tier, 'Unrated');
  assert.equal(physical.score, null);
  assert.equal(physical.speedIndex, null);
  assert.equal(physical.aerialIndex, null);
  assert.equal(physical.staminaIndex, null);
  assert.equal(physical.durability.tier, 'Unrated');
});

test('the player sheet overview renders the role-fit explanation, not only a score', () => {
  const source = readFileSync(
    new URL('../components/player-detail/OverviewTab.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /RoleFitExplainability/);
  assert.ok(source.includes('Why this score'));
  assert.match(source, /attributeWeights\.map/);
  assert.match(source, /keyThresholds\.map/);
  assert.match(source, /Nearest alternative/);
});

test('R258: evaluateContractStanding resolves expires against saveDate, returns null wages when missing/zero, and clears trialist fields', () => {
  const expiring = makePlayer({
    expires: '30/06/2027',
    contractExpiryMonths: undefined,
    wagePw: 0,
  });
  const standing = evaluateContractStanding(expiring, '15/02/2027');
  assert.equal(standing.renewalRisk, 'Expiring Soon');
  assert.equal(standing.monthsRemaining, 5);
  assert.equal(standing.annualWage, null);

  const missingWage = makePlayer({
    expires: '30/06/2029',
    wagePw: Number.NaN,
  });
  assert.equal(evaluateContractStanding(missingWage, '15/02/2027').annualWage, null);

  const trialist = makePlayer({
    onTrial: true,
    wagePw: 500,
    expires: '30/06/2027',
    contractExpiryMonths: 4,
  });
  const trialStanding = evaluateContractStanding(trialist, '15/02/2027');
  assert.equal(trialStanding.annualWage, null);
  assert.equal(trialStanding.monthsRemaining, null);
  assert.equal(trialStanding.promisedPlayingTime, 'On Trial');
  assert.equal(trialStanding.renewalRisk, 'Secure');

  const card = analyzePlayerCard(expiring, [expiring], null, undefined, '15/02/2027');
  assert.equal(card.contractStanding.renewalRisk, 'Expiring Soon');
  assert.equal(card.contractStanding.monthsRemaining, 5);
});

test('R258: evaluateSquadDepth ranks non-squad scout targets by hypothetical insertion position', () => {
  const squad = [
    makePlayer({ id: 'st-1', position: 'ST', ability: 3.0, potential: 3.5 }),
    makePlayer({ id: 'st-2', position: 'ST', ability: 2.5, potential: 3.0 }),
    makePlayer({ id: 'st-3', position: 'ST', ability: 2.0, potential: 2.5 }),
  ];

  const eliteTarget = makePlayer({ id: 'target-1', position: 'ST', ability: 5.0, potential: 5.0 });
  const eliteDepth = evaluateSquadDepth(eliteTarget, squad);
  assert.ok(eliteDepth);
  assert.equal(eliteDepth.rank, 1);
  assert.equal(eliteDepth.totalAtPosition, 4);
  assert.equal(eliteDepth.summary, 'Would rank #1 among your 3 Strikers');

  const tieBreakTarget = makePlayer({
    id: 'target-2',
    position: 'ST',
    ability: 2.5,
    potential: 4.0,
  });
  const tieDepth = evaluateSquadDepth(tieBreakTarget, squad);
  assert.equal(tieDepth?.rank, 2);

  const backupTarget = makePlayer({ id: 'target-3', position: 'ST', ability: 1.5, potential: 2.0 });
  const backupDepth = evaluateSquadDepth(backupTarget, squad);
  assert.equal(backupDepth?.rank, 4);
});

test('R419: getPrimaryPositionCode parses FM position strings cleanly without unclosed parentheses', () => {
  const cases: Array<[string, string]> = [
    ['GK', 'GK'],
    ['D (C)', 'DC'],
    ['D (L)', 'DL'],
    ['D (R)', 'DR'],
    ['WB (L)', 'WBL'],
    ['WB (R)', 'WBR'],
    ['DM', 'DM'],
    ['DM (C)', 'DM'],
    ['M (RL)', 'M'],
    ['M (C)', 'MC'],
    ['AM (R)', 'AMR'],
    ['AM (L)', 'AML'],
    ['AM (C)', 'AMC'],
    ['AM (RLC)', 'AM'],
    ['ST (C)', 'ST'],
    ['STC', 'ST'],
    ['AM (R), ST (C)', 'AMR'],
    ['D/WB (L)', 'DL'],
    ['M/AM (RLC)', 'M'],
    ['AM (', 'AM'],
    ['', 'PL'],
    ['   ', 'PL'],
  ];

  for (const [input, expected] of cases) {
    const result = getPrimaryPositionCode(input);
    assert.equal(result, expected, `Expected "${input}" -> "${expected}", got "${result}"`);
    assert.ok(!result.includes('(') && !result.includes(')'), `Unclosed paren in "${result}"`);
  }
});

test('R470: getBestIpRoleFitForPlayer matches analyzePlayerCard().bestIpRole across positionRatings, sparse ratings, compound positions, GKs, preset ipRole, and empty attributes', () => {
  const cases: PlayerRecord[] = [
    makePlayer({
      id: 'r470-full-ratings',
      position: 'M (C)',
      positionRatings: { MC: 20, DM: 16, AMC: 15 },
      ipRole: '',
    }),
    makePlayer({
      id: 'r470-sparse-ratings',
      position: 'AM (RLC), ST (C)',
      secondaryPositions: ['M (R)'],
      positionRatings: undefined,
      ipRole: '',
    }),
    makePlayer({
      id: 'r470-compound-wb',
      position: 'D/WB (L)',
      secondaryPositions: ['M (L)'],
      positionRatings: { DL: 18, WBL: 19 },
      ipRole: '',
    }),
    makePlayer({
      id: 'r470-gk',
      position: 'GK',
      positionRatings: { GK: 20 },
      attributes: {
        ...makePlayer().attributes,
        reflexes: 16,
        handling: 15,
        commandOfArea: 14,
        aerialReach: 15,
        oneOnOnes: 14,
        kicking: 13,
      },
      ipRole: '',
    }),
    makePlayer({
      id: 'r470-preset-iprole-match',
      position: 'M (C)',
      positionRatings: { MC: 20, DM: 18 },
      ipRole: 'Deep-Lying Playmaker',
    }),
    makePlayer({
      id: 'r470-preset-iprole-mismatch',
      position: 'D (C)',
      positionRatings: { DC: 20 },
      ipRole: 'Centre Forward',
    }),
    makePlayer({
      id: 'r470-empty-attrs',
      position: 'ST (C)',
      positionRatings: undefined,
      attributes: {} as PlayerRecord['attributes'],
      ipRole: '',
    }),
  ];

  for (const player of cases) {
    const full = analyzePlayerCard(player, cases).bestIpRole;
    const fast = getBestIpRoleFitForPlayer(player);
    assert.equal(
      fast?.role.name ?? null,
      full?.role.name ?? null,
      `role mismatch for ${player.id}`,
    );
    assert.equal(fast?.fitPct ?? null, full?.fitPct ?? null, `fitPct mismatch for ${player.id}`);
  }
});

test('R600: rankRolesForPlayer reports position_familiarity as met across multi-position roles for natural AMC and DM players', () => {
  const naturalAmc = makePlayer({
    id: 'r600-natural-amc',
    position: 'AM (C)',
    positionRatings: { AMC: 20, MC: 1 },
    attributes: {
      passing: 17,
      vision: 18,
      technique: 17,
      firstTouch: 16,
      decisions: 16,
      flair: 16,
      composure: 15,
      dribbling: 15,
      offTheBall: 15,
      agility: 14,
      anticipation: 15,
      balance: 14,
      teamwork: 14,
    },
  });

  const amcRanked = rankRolesForPlayer(naturalAmc, 'In Possession');
  const advPlaymaker = amcRanked.find((entry) => entry.role.name === 'Advanced Playmaker');
  assert.ok(advPlaymaker, 'Expected Advanced Playmaker in ranked IP roles for natural AMC');
  const amcFamThreshold = advPlaymaker.keyThresholds.find((t) => t.key === 'position_familiarity');
  assert.ok(amcFamThreshold, 'Expected position_familiarity threshold for Advanced Playmaker');
  assert.equal(amcFamThreshold.value, 20);
  assert.equal(amcFamThreshold.met, true);

  const naturalDm = makePlayer({
    id: 'r600-natural-dm',
    position: 'DM',
    positionRatings: { DM: 20, MC: 1 },
    attributes: {
      stamina: 17,
      workRate: 17,
      tackling: 15,
      passing: 15,
      offTheBall: 15,
      decisions: 15,
      positioning: 15,
      teamwork: 16,
      firstTouch: 14,
      composure: 14,
      anticipation: 15,
      acceleration: 14,
      pace: 14,
    },
  });

  const dmRanked = rankRolesForPlayer(naturalDm, 'In Possession');
  const b2b = dmRanked.find((entry) => entry.role.name === 'Box-to-Box Midfielder');
  assert.ok(b2b, 'Expected Box-to-Box Midfielder in ranked IP roles for natural DM');
  const dmFamThreshold = b2b.keyThresholds.find((t) => t.key === 'position_familiarity');
  assert.ok(dmFamThreshold, 'Expected position_familiarity threshold for Box-to-Box Midfielder');
  assert.equal(dmFamThreshold.value, 20);
  assert.equal(dmFamThreshold.met, true);
});

test('R659: trialists never demote contracted players, skew benchmarks/pace percentiles, while keeping hypothetical insertion ranking', () => {
  const starter = makePlayer({
    id: 'st-1',
    name: 'Starter Striker',
    position: 'STC',
    ability: 4.0,
    potential: 4.0,
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 13,
      determination: 14,
      passing: 12,
      finishing: 14,
      tackling: 6,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 14,
      heading: 12,
      composure: 14,
      dribbling: 13,
      naturalFitness: 13,
    },
  });
  const backup1 = makePlayer({
    id: 'st-2',
    name: 'Backup Striker 1',
    position: 'STC',
    ability: 3.5,
    potential: 3.5,
    attributes: { ...starter.attributes, pace: 11, finishing: 11, composure: 11, offTheBall: 11 },
  });
  const backup2 = makePlayer({
    id: 'st-3',
    name: 'Backup Striker 2',
    position: 'STC',
    ability: 3.0,
    potential: 3.0,
    attributes: { ...starter.attributes, pace: 10, finishing: 10, composure: 10, offTheBall: 10 },
  });
  const mid = makePlayer({
    id: 'mc-1',
    name: 'Club Midfielder',
    position: 'MC',
    ability: 3.5,
    attributes: { ...starter.attributes, pace: 11, finishing: 9, composure: 10, offTheBall: 10 },
  });
  const def = makePlayer({
    id: 'dc-1',
    name: 'Club Defender',
    position: 'DC',
    ability: 3.5,
    attributes: { ...starter.attributes, pace: 10, finishing: 7, composure: 10, offTheBall: 9 },
  });

  const baseSquad = [starter, backup1, backup2, mid, def];
  const trialists = [1, 2, 3].map((i) =>
    makePlayer({
      id: `trial-st-${i}`,
      name: `Super Trialist ${i}`,
      position: 'STC',
      ability: 5.0,
      potential: 5.0,
      onTrial: true,
      attributes: {
        pace: 20,
        acceleration: 20,
        stamina: 20,
        jumpingReach: 20,
        determination: 20,
        passing: 20,
        finishing: 20,
        tackling: 20,
        firstTouch: 20,
        decisions: 20,
        workRate: 20,
        offTheBall: 20,
        heading: 20,
        composure: 20,
        dribbling: 20,
        naturalFitness: 20,
      },
    }),
  );

  const baselineAnalysis = analyzePlayerCard(starter, baseSquad);
  const withTrialistsAnalysis = analyzePlayerCard(starter, [...baseSquad, ...trialists]);

  assert.equal(withTrialistsAnalysis.squadDepth?.rank, 1);
  assert.equal(withTrialistsAnalysis.squadDepth?.totalAtPosition, 3);
  assert.equal(withTrialistsAnalysis.squadDepth?.bestTeammate?.id, 'st-2');
  assert.match(withTrialistsAnalysis.squadDepth?.summary ?? '', /^#1 of 3 Strikers/);
  assert.deepEqual(
    withTrialistsAnalysis.strengths.map((s) => s.attrKey),
    baselineAnalysis.strengths.map((s) => s.attrKey),
  );
  assert.equal(withTrialistsAnalysis.physical.speedVerdict, baselineAnalysis.physical.speedVerdict);

  // Hypothetical insertion ranking preserved when evaluating a trialist or external target
  const trialistDepth = evaluateSquadDepth(trialists[0], [...baseSquad, ...trialists]);
  assert.ok(trialistDepth);
  assert.equal(trialistDepth.rank, 1);
  assert.equal(trialistDepth.totalAtPosition, 4);
  assert.equal(trialistDepth.bestTeammate?.id, 'st-1');
  assert.equal(trialistDepth.summary, 'Would rank #1 among your 3 Strikers');
});

test('R659: evaluateContractStanding uses club weekly wage share and gates renewalRisk for incoming loans', () => {
  const partialLoanee = makePlayer({
    id: 'loan-partial',
    onLoan: true,
    wagePw: 50_000,
    expires: '30/06/2027',
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 101,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 4,
      parentWagePw: 50_000,
      borrowerWagePw: 10_000,
      wageSharePct: 20,
    },
  });
  const partialStanding = evaluateContractStanding(partialLoanee, '15/02/2027');
  assert.equal(partialStanding.annualWage, 520_000);
  assert.equal(partialStanding.monthsRemaining, 4);
  assert.equal(partialStanding.renewalRisk, 'Secure');

  const zeroCostLoanee = makePlayer({
    id: 'loan-zero',
    onLoan: true,
    wagePw: 50_000,
    expires: '30/06/2027',
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 101,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 3,
      parentWagePw: 50_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
  });
  const zeroStanding = evaluateContractStanding(zeroCostLoanee, '15/03/2027');
  assert.equal(zeroStanding.annualWage, 0);
  assert.equal(zeroStanding.monthsRemaining, 3);
  assert.equal(zeroStanding.renewalRisk, 'Secure');

  const permanentExpiring = makePlayer({
    id: 'perm-exp',
    onLoan: false,
    wagePw: 2_000,
    expires: '30/06/2027',
  });
  const permStanding = evaluateContractStanding(permanentExpiring, '15/02/2027');
  assert.equal(permStanding.annualWage, 104_000);
  assert.equal(permStanding.renewalRisk, 'Expiring Soon');

  const unknownWagePermanent = makePlayer({
    id: 'perm-unknown-wage',
    onLoan: false,
    wagePw: 0,
  });
  assert.equal(evaluateContractStanding(unknownWagePermanent, '15/02/2027').annualWage, null);
});

test('R659: evaluateDevelopmentAdvice routes invalid ages to Peak Years fallback instead of youth stages', () => {
  for (const invalidAge of [Number.NaN, null as unknown as number, 0, -4]) {
    const player = makePlayer({
      age: invalidAge,
      ability: 2.5,
      potential: 5.0,
    });
    const advice = evaluateDevelopmentAdvice(player, null);
    assert.equal(
      advice.stage,
      'Peak Years',
      `Expected Peak Years fallback for invalid age ${String(invalidAge)}, got ${advice.stage}`,
    );
  }

  const validProspect = makePlayer({ age: 19, ability: 2.5, potential: 4.5 });
  assert.equal(evaluateDevelopmentAdvice(validProspect, null).stage, 'High-Upside Prospect');

  const validDeveloping = makePlayer({ age: 23, ability: 3.0, potential: 4.0 });
  assert.equal(evaluateDevelopmentAdvice(validDeveloping, null).stage, 'Developing');
});

test('R729: getBestIpRoleFitForPlayer handles whitespace-padded ipRole, rejects out-of-pool preset, and matches analyzePlayerCard().bestIpRole', () => {
  const paddedPreset = makePlayer({
    id: 'r729-padded-preset',
    position: 'M (C)',
    positionRatings: { MC: 20, DM: 18 },
    ipRole: '  Deep-Lying Playmaker  ',
  });
  const paddedFast = getBestIpRoleFitForPlayer(paddedPreset);
  const paddedFull = analyzePlayerCard(paddedPreset, [paddedPreset]).bestIpRole;
  assert.equal(paddedFast?.role.name, 'Deep-Lying Playmaker');
  assert.equal(paddedFast?.role.name, paddedFull?.role.name);
  assert.equal(paddedFast?.fitPct, paddedFull?.fitPct);

  const outOfPoolPreset = makePlayer({
    id: 'r729-out-of-pool',
    position: 'D (C)',
    positionRatings: { DC: 20 },
    ipRole: '  Centre Forward  ',
  });
  const outFast = getBestIpRoleFitForPlayer(outOfPoolPreset);
  const outFull = analyzePlayerCard(outOfPoolPreset, [outOfPoolPreset]).bestIpRole;
  assert.notEqual(outFast?.role.name, 'Centre Forward');
  assert.equal(outFast?.role.name, outFull?.role.name);
  assert.equal(outFast?.fitPct, outFull?.fitPct);

  const emptyAttrs = makePlayer({
    id: 'r729-empty-attrs',
    position: 'ST (C)',
    positionRatings: undefined,
    attributes: {} as PlayerRecord['attributes'],
    ipRole: '   ',
  });
  const emptyFast = getBestIpRoleFitForPlayer(emptyAttrs);
  const emptyFull = analyzePlayerCard(emptyAttrs, [emptyAttrs]).bestIpRole;
  assert.ok(emptyFast);
  assert.equal(emptyFast.fitPct, 0);
  assert.equal(emptyFast.role.name, emptyFull?.role.name);
});

test('R737: evaluateContractStanding delegates directly to resolvePlayerContractMonthsLeft without saveDate bypass', () => {
  const undecodedZero = makePlayer({
    expires: '',
    contractExpiryMonths: 0,
  });
  const undecodedStanding = evaluateContractStanding(undecodedZero);
  assert.equal(undecodedStanding.monthsRemaining, null);
  assert.equal(undecodedStanding.renewalRisk, 'Secure');

  for (const invalidMonths of [-4, Number.NaN, Number.POSITIVE_INFINITY]) {
    const invalidPlayer = makePlayer({
      expires: '',
      contractExpiryMonths: invalidMonths,
    });
    const standing = evaluateContractStanding(invalidPlayer);
    assert.equal(standing.monthsRemaining, null);
    assert.equal(standing.renewalRisk, 'Secure');
  }

  const incomingLoanee = makePlayer({
    onLoan: true,
    expires: '30/06/2030',
    contractExpiryMonths: 36,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 99,
      loanStart: null,
      loanEnd: null,
      loanMonthsLeft: 5,
      parentWagePw: 1000,
      borrowerWagePw: 500,
      wageSharePct: 50,
    },
  });
  const loanStanding = evaluateContractStanding(incomingLoanee);
  assert.equal(loanStanding.monthsRemaining, 5);
  assert.equal(loanStanding.renewalRisk, 'Secure');
});

test('R782: analyzePlayerCard aligns bestIpRole/bestOopRole with topIpRoles/topOopRoles under customRoleWeights while preserving saved natural roles', () => {
  const striker = makePlayer({
    id: 'r782-card-striker',
    position: 'ST (C)',
    positionRatings: { ST: 20 },
    ipRole: '',
    oopRole: '',
    attributes: {
      finishing: 18,
      pace: 17,
      acceleration: 17,
      offTheBall: 17,
      composure: 16,
      dribbling: 15,
      firstTouch: 14,
      jumpingReach: 20,
      strength: 20,
      heading: 20,
      balance: 19,
      bravery: 19,
      passing: 10,
      vision: 10,
      technique: 11,
      workRate: 20,
      stamina: 20,
      aggression: 20,
      teamwork: 19,
      tackling: 16,
      anticipation: 14,
      decisions: 13,
    },
  });

  const customWeights = {
    'in::Deep-Lying Forward': {
      jumpingReach: 5,
      strength: 5,
      heading: 5,
      balance: 5,
      bravery: 5,
      passing: 0,
      vision: 0,
      technique: 0,
      firstTouch: 0,
      decisions: 0,
      offTheBall: 0,
      teamwork: 0,
      composure: 0,
      dribbling: 0,
      finishing: 0,
    },
    'out::Splitting Outlet Centre Forward': {
      workRate: 5,
      stamina: 5,
      aggression: 5,
      jumpingReach: 5,
      strength: 5,
      teamwork: 0,
      tackling: 0,
      pace: 0,
      acceleration: 0,
      anticipation: 0,
      decisions: 0,
      bravery: 0,
      positioning: 0,
      concentration: 0,
      offTheBall: 0,
      firstTouch: 0,
      dribbling: 0,
    },
  };

  const unweightedAnalysis = analyzePlayerCard(striker, [striker], null);
  assert.notEqual(unweightedAnalysis.bestIpRole?.role.name, 'Deep-Lying Forward');
  assert.notEqual(unweightedAnalysis.bestOopRole?.role.name, 'Splitting Outlet Centre Forward');

  const analysis = analyzePlayerCard(
    striker,
    [striker],
    null,
    undefined,
    undefined,
    null,
    customWeights,
  );
  assert.ok(analysis.bestIpRole);
  assert.ok(analysis.bestOopRole);
  assert.equal(analysis.bestIpRole.role.name, analysis.topIpRoles[0]?.role.name);
  assert.equal(analysis.bestIpRole.fitPct, analysis.topIpRoles[0]?.fitPct);
  assert.equal(analysis.bestOopRole.role.name, analysis.topOopRoles[0]?.role.name);
  assert.equal(analysis.bestOopRole.fitPct, analysis.topOopRoles[0]?.fitPct);
  assert.equal(analysis.bestIpRole.role.name, 'Deep-Lying Forward');
  assert.equal(analysis.bestOopRole.role.name, 'Splitting Outlet Centre Forward');

  const withSavedNatural = makePlayer({
    ...striker,
    ipRole: 'Poacher',
    oopRole: 'Tracking Centre Forward',
  });
  const preserved = analyzePlayerCard(
    withSavedNatural,
    [withSavedNatural],
    null,
    undefined,
    undefined,
    null,
    customWeights,
  );
  assert.equal(preserved.bestIpRole?.role.name, 'Poacher');
  assert.equal(preserved.bestOopRole?.role.name, 'Tracking Centre Forward');
});

test('R782: analyzePlayerCard excludes youth, reserve, and loaned-out peers from senior fallback baseline and retains <4 fallback', () => {
  const makeMid = (
    id: string,
    attrVal: number,
    overrides: Partial<PlayerRecord> = {},
  ): PlayerRecord =>
    makePlayer({
      id,
      name: `Player ${id}`,
      position: 'M (C)',
      positionRatings: { MC: 20 },
      teamSlot: undefined,
      attributes: {
        passing: attrVal,
        vision: attrVal,
        firstTouch: attrVal,
        technique: attrVal,
        decisions: attrVal,
        teamwork: attrVal,
        workRate: attrVal,
        stamina: attrVal,
        positioning: attrVal,
        tackling: attrVal,
        composure: attrVal,
        anticipation: attrVal,
        offTheBall: attrVal,
        pace: attrVal,
        acceleration: attrVal,
      },
      ...overrides,
    });

  const targetSenior = makeMid('senior-target', 14, { teamType: 0, squadUnit: 'First Team' });
  const seniorSquad: PlayerRecord[] = [
    targetSenior,
    makeMid('senior-2', 14, { teamType: 0, squadUnit: 'First Team' }),
    makeMid('senior-3', 14, { teamType: 0, squadUnit: 'First Team' }),
    makeMid('senior-4', 14, { teamType: 0, squadUnit: 'First Team' }),
  ];

  const seniorOnlyAnalysis = analyzePlayerCard(targetSenior, seniorSquad, null);

  const nonSeniorPeers: PlayerRecord[] = [
    makeMid('u18-1', 5, { teamType: 12, squadUnit: 'U18', teamSlot: undefined }),
    makeMid('u18-2', 5, { teamType: 12, squadUnit: 'U18', teamSlot: undefined }),
    makeMid('u21-1', 6, { teamType: 10, squadUnit: 'U21', teamSlot: undefined }),
    makeMid('res-1', 6, { teamType: 1, squadUnit: 'Reserves', teamSlot: undefined }),
    Object.assign(
      makeMid('loan-out-1', 4, {
        teamType: 0,
        ownerTeamType: 0,
        onLoan: true,
        teamSlot: undefined,
      }),
      { isLoanedOut: true },
    ),
    makeMid('loan-out-2', 4, {
      teamType: 5,
      ownerTeamType: 0,
      onLoan: true,
      teamSlot: undefined,
    }),
  ];

  const withNonSeniorPeers = analyzePlayerCard(
    targetSenior,
    [...seniorSquad, ...nonSeniorPeers],
    null,
  );
  assert.deepEqual(
    withNonSeniorPeers.strengths.map((s) => s.attrKey),
    seniorOnlyAnalysis.strengths.map((s) => s.attrKey),
    'Adding U18, U21, reserve, and loaned-out players must not inflate senior strengths',
  );
  assert.deepEqual(
    withNonSeniorPeers.watchpoints.map((w) => w.attrKey),
    seniorOnlyAnalysis.watchpoints.map((w) => w.attrKey),
  );

  // When fewer than 4 active first-team players exist, fall back cleanly to activeSquadPlayers
  const tinySeniorSquad = [
    targetSenior,
    makeMid('senior-small-2', 14, { teamType: 0, squadUnit: 'First Team' }),
    makeMid('u18-fallback-1', 6, { teamType: 12, squadUnit: 'U18', teamSlot: undefined }),
    makeMid('u18-fallback-2', 6, { teamType: 12, squadUnit: 'U18', teamSlot: undefined }),
    makeMid('u18-fallback-3', 6, { teamType: 12, squadUnit: 'U18', teamSlot: undefined }),
  ];
  const fallbackAnalysis = analyzePlayerCard(targetSenior, tinySeniorSquad, null);
  assert.ok(
    fallbackAnalysis.strengths.length > seniorOnlyAnalysis.strengths.length,
    'When fewer than 4 first-team players exist, fallback to activeSquadPlayers must remain active',
  );
});
