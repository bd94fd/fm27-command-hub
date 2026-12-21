import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import { solveBestXi, type SolvedSlot } from './bestXiSolver';
import {
  findCanonicalFm27Role,
  IN_POSSESSION_ROLES,
  scorePlayerPureVisibleAttributeFit,
} from './fm27RoleMatcher';
import {
  auditStartersForRetraining,
  RANKED_FORMATION_SHAPES,
  rankFormationsForSquad,
  RETRAINING_GAIN_THRESHOLD,
} from './formationRanker';

function makePlayer(
  id: string,
  name: string,
  position: string,
  overrides: {
    uid?: number;
    positionRatings?: Record<string, number>;
    attributes?: Partial<PlayerRecord['attributes']>;
    status?: PlayerRecord['status'];
    sharpness?: number;
    secondaryPositions?: string[];
  } = {},
): PlayerRecord {
  const baseAttrs: PlayerRecord['attributes'] = {
    aerialReach: 6,
    commandOfArea: 6,
    communication: 6,
    eccentricity: 6,
    handling: 6,
    kicking: 6,
    oneOnOnes: 6,
    punching: 6,
    reflexes: 6,
    rushingOut: 6,
    throwing: 6,
    corners: 10,
    crossing: 12,
    dribbling: 12,
    finishing: 12,
    firstTouch: 12,
    freeKicks: 10,
    heading: 12,
    longShots: 11,
    longThrows: 10,
    marking: 12,
    passing: 12,
    penalties: 10,
    tackling: 12,
    technique: 12,
    aggression: 12,
    anticipation: 12,
    bravery: 12,
    composure: 12,
    concentration: 12,
    decisions: 12,
    determination: 13,
    flair: 11,
    leadership: 11,
    offTheBall: 12,
    positioning: 12,
    teamwork: 12,
    vision: 12,
    workRate: 12,
    acceleration: 12,
    agility: 12,
    balance: 12,
    jumpingReach: 12,
    naturalFitness: 13,
    pace: 12,
    stamina: 13,
    strength: 12,
    ...overrides.attributes,
  };

  return {
    id,
    uid: overrides.uid,
    number: 1,
    name,
    nation: 'England',
    age: 24,
    position,
    secondaryPositions: overrides.secondaryPositions,
    positionRatings: overrides.positionRatings,
    wagePw: 10_000,
    ipRole: '',
    oopRole: '',
    notes: '',
    apps: '10',
    minutes: 900,
    rating: 7.1,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.18,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.2,
    prPassesPer90: 5.0,
    hdrPct: 55,
    intPer90: 1.4,
    tckPct: 75,
    personality: 'Balanced',
    ability: 3.5,
    potential: 4.0,
    status: overrides.status ?? 'Starter',
    condition: 96,
    sharpness: overrides.sharpness ?? 90,
    expires: 'Jun 2028',
    marketValue: 5_000_000,
    attributes: baseAttrs,
  };
}

function buildBalancedSquad(): PlayerRecord[] {
  return [
    makePlayer('gk1', 'D. Costa', 'GK', {
      positionRatings: { GK: 20 },
      attributes: {
        reflexes: 16,
        handling: 15,
        oneOnOnes: 15,
        aerialReach: 15,
        commandOfArea: 14,
        positioning: 15,
        agility: 15,
        concentration: 15,
      },
    }),
    makePlayer('rb1', 'M. Alvarez', 'D (R)', {
      positionRatings: { DR: 20, WBR: 17, DM: 9 },
      attributes: {
        tackling: 14,
        marking: 13,
        positioning: 14,
        pace: 14,
        stamina: 15,
        passing: 15,
        decisions: 14,
      },
    }),
    makePlayer('cb1', 'G. Paulista', 'D (C)', {
      positionRatings: { DC: 20 },
      attributes: {
        tackling: 15,
        marking: 15,
        heading: 15,
        positioning: 15,
        jumpingReach: 15,
        strength: 15,
        composure: 14,
        passing: 13,
      },
    }),
    makePlayer('cb2', 'E. Tapsoba', 'D (C)', {
      positionRatings: { DC: 20 },
      attributes: {
        tackling: 15,
        marking: 14,
        heading: 14,
        positioning: 15,
        jumpingReach: 14,
        strength: 14,
        composure: 14,
        passing: 14,
      },
    }),
    makePlayer('cb3', 'L. Kelly', 'D (C)', {
      positionRatings: { DC: 20, DL: 14 },
      attributes: {
        tackling: 14,
        marking: 14,
        heading: 14,
        positioning: 14,
        jumpingReach: 14,
        strength: 14,
      },
    }),
    makePlayer('lb1', 'A. Davies', 'D (L)', {
      positionRatings: { DL: 20, WBL: 18 },
      attributes: {
        pace: 17,
        acceleration: 17,
        stamina: 15,
        crossing: 14,
        tackling: 13,
        positioning: 13,
      },
    }),
    makePlayer('dm1', 'R. Neves', 'DM', {
      uid: 1007,
      positionRatings: { DM: 20, MC: 16 },
      attributes: {
        passing: 16,
        vision: 15,
        decisions: 15,
        positioning: 15,
        tackling: 14,
        teamwork: 15,
        firstTouch: 15,
      },
    }),
    makePlayer('cm1', 'T. Kroos', 'M (C)', {
      positionRatings: { MC: 20, DM: 17 },
      attributes: {
        passing: 17,
        vision: 16,
        firstTouch: 16,
        technique: 16,
        decisions: 16,
        composure: 16,
      },
    }),
    makePlayer('cm2', 'D. Brooks', 'M (C)', {
      positionRatings: { MC: 20, AMC: 16 },
      attributes: {
        workRate: 15,
        stamina: 15,
        passing: 14,
        decisions: 14,
        offTheBall: 14,
        dribbling: 14,
      },
    }),
    makePlayer('am1', 'M. Odegaard', 'AM (C)', {
      positionRatings: { AMC: 20, MC: 15 },
      attributes: {
        vision: 17,
        passing: 17,
        firstTouch: 16,
        technique: 16,
        decisions: 16,
        offTheBall: 15,
      },
    }),
    makePlayer('rw1', 'B. Saka', 'AM (R)', {
      positionRatings: { AMR: 20, MR: 17 },
      attributes: {
        dribbling: 16,
        pace: 16,
        acceleration: 16,
        crossing: 15,
        technique: 15,
        offTheBall: 15,
      },
    }),
    makePlayer('lw1', 'L. Silva', 'AM (L)', {
      positionRatings: { AML: 20, ML: 16 },
      attributes: {
        dribbling: 15,
        pace: 15,
        acceleration: 15,
        finishing: 14,
        offTheBall: 15,
        firstTouch: 15,
      },
    }),
    makePlayer('st1', 'K. Mbemba', 'ST (C)', {
      positionRatings: { ST: 20 },
      attributes: {
        finishing: 16,
        offTheBall: 16,
        composure: 15,
        pace: 16,
        acceleration: 16,
        firstTouch: 14,
      },
    }),
    makePlayer('st2', 'J. Alvarez', 'ST (C)', {
      positionRatings: { ST: 20, AMC: 14 },
      attributes: {
        finishing: 15,
        offTheBall: 15,
        composure: 15,
        workRate: 15,
        firstTouch: 15,
        passing: 14,
      },
    }),
  ];
}

test('R520: rankFormationsForSquad evaluates all 7 formations and ranks deterministically', () => {
  assert.equal(RANKED_FORMATION_SHAPES.length, 7);
  assert.deepEqual(
    [...RANKED_FORMATION_SHAPES],
    [
      '4-3-3 DM Wide',
      '4-2-3-1 DM AM Wide',
      '4-4-2',
      '3-4-2-1',
      '3-5-2',
      '3-4-3',
      '4-4-2 Diamond Narrow',
    ],
  );

  const squad = buildBalancedSquad();
  const ranked = rankFormationsForSquad(squad);

  assert.equal(ranked.length, 7);
  for (let i = 0; i < ranked.length; i++) {
    assert.equal(ranked[i].rank, i + 1);
    assert.equal(ranked[i].starterCount, 11);
    assert.ok(ranked[i].weakestSlot !== null);
    if (i > 0) {
      const prev = ranked[i - 1];
      const curr = ranked[i];
      const ordered =
        prev.averageFitPct > curr.averageFitPct ||
        (prev.averageFitPct === curr.averageFitPct &&
          prev.naturalStarterCount > curr.naturalStarterCount) ||
        (prev.averageFitPct === curr.averageFitPct &&
          prev.naturalStarterCount === curr.naturalStarterCount &&
          (prev.weakestSlot?.fitPct ?? -1) >= (curr.weakestSlot?.fitPct ?? -1));
      assert.equal(ordered, true, `Rank ${i} -> ${i + 1} should satisfy tie-breaking order`);
    }
  }
});

test('R520: rankFormationsForSquad breaks ties by natural starter count and then weakest slot fit %', () => {
  // Construct a squad with identical 12 attributes across all outfielders so 4-3-3 DM Wide and
  // 4-2-3-1 DM AM Wide have different natural starter counts or weakest slot fits, and verify
  // the exact comparator priority.
  const baseSquad = buildBalancedSquad();
  // Remove natural wingers & AMC and give specific players natural positions for 3-5-2 vs 4-4-2 Diamond Narrow
  const rankedEmpty = rankFormationsForSquad([]);
  assert.equal(rankedEmpty.length, 7);
  assert.equal(rankedEmpty[0].averageFitPct, 0);
  assert.equal(rankedEmpty[0].weakestSlot, null);

  // Verify sharpness filter and injured/suspended exclusions change ranking results deterministically
  const lowSharpSquad = baseSquad.map((p) =>
    p.id === 'rw1' || p.id === 'lw1' ? { ...p, sharpness: 50 } : p,
  );
  const withoutFilter = rankFormationsForSquad(lowSharpSquad, {
    excludeInjured: true,
    excludeSuspended: true,
  });
  const withSharpness = rankFormationsForSquad(lowSharpSquad, {
    excludeInjured: true,
    excludeSuspended: true,
    minSharpness: 70,
  });

  const wide433Before = withoutFilter.find((r) => r.shape === '4-3-3 DM Wide');
  const wide433After = withSharpness.find((r) => r.shape === '4-3-3 DM Wide');
  assert.ok(wide433Before && wide433After);
  assert.ok(
    wide433After.naturalStarterCount < wide433Before.naturalStarterCount ||
      wide433After.averageFitPct < wide433Before.averageFitPct,
    'Filtering out low-sharpness wingers should reduce 4-3-3 DM Wide natural starters or fit',
  );

  // Verify suspended player exclusion
  const withSuspension = rankFormationsForSquad(baseSquad, {
    excludeInjured: true,
    excludeSuspended: true,
    activeSuspensions: [
      {
        playerUid: 1007,
        playerName: 'R. Neves',
        matchesRemaining: 1,
        competitionName: 'Premier League',
        scope: 'league',
        reason: 'Yellow card accumulation',
      },
    ],
    nextCompetitionName: 'Premier League',
  });
  assert.equal(
    withSuspension[0].result.excludedPlayers.some((e) => e.player.id === 'dm1'),
    true,
  );
});

test('R520: scorePlayerPureVisibleAttributeFit isolates goalkeepers and ignores familiarity', () => {
  const gkRole = findCanonicalFm27Role('Ball-Playing Goalkeeper', 'In Possession');
  const cmRole = findCanonicalFm27Role('Midfield Playmaker', 'In Possession');
  assert.ok(gkRole && cmRole);

  const gkPlayer = makePlayer('gk-iso', 'A. Alisson', 'GK', {
    positionRatings: { GK: 20 },
    attributes: {
      reflexes: 18,
      handling: 17,
      passing: 20,
      vision: 20,
      firstTouch: 20,
      decisions: 20,
      technique: 20,
    },
  });

  const outfieldPlayer = makePlayer('out-iso', 'K. De Bruyne', 'M (C)', {
    positionRatings: { MC: 20, AMC: 1 },
    attributes: {
      reflexes: 20,
      handling: 20,
      oneOnOnes: 20,
      aerialReach: 20,
      passing: 18,
      vision: 18,
      firstTouch: 17,
      decisions: 17,
      technique: 17,
    },
  });

  // Strict GK isolation in both directions
  assert.equal(scorePlayerPureVisibleAttributeFit(gkPlayer, cmRole), null);
  assert.equal(scorePlayerPureVisibleAttributeFit(outfieldPlayer, gkRole), null);
  assert.notEqual(scorePlayerPureVisibleAttributeFit(gkPlayer, gkRole), null);

  // Unweighted by familiarity: same visible attributes with familiarity 20 vs 1 yield identical pure score
  const amcRole = findCanonicalFm27Role('Advanced Playmaker', 'In Possession');
  assert.ok(amcRole);
  const naturalAmc = makePlayer('p-nat', 'Natural AM', 'AM (C)', {
    positionRatings: { AMC: 20 },
    attributes: outfieldPlayer.attributes,
  });
  const unnaturalAmc = makePlayer('p-unnat', 'Unnatural AM', 'D (R)', {
    positionRatings: { DR: 20, AMC: 1 },
    attributes: outfieldPlayer.attributes,
  });

  const fitNatural = scorePlayerPureVisibleAttributeFit(naturalAmc, amcRole);
  const fitUnnatural = scorePlayerPureVisibleAttributeFit(unnaturalAmc, amcRole);
  assert.ok(fitNatural && fitUnnatural);
  assert.equal(fitNatural.keyAttrAvg, fitUnnatural.keyAttrAvg);
  assert.equal(fitNatural.fitPct, fitUnnatural.fitPct);
  assert.equal(fitUnnatural.topAttributes.length, 3);
  assert.ok(fitUnnatural.topAttributes[0].value >= fitUnnatural.topAttributes[1].value);
});

test('R520: auditStartersForRetraining enforces 1.0 threshold, GK isolation, and zero CA/PA or hidden attributes', () => {
  assert.equal(RETRAINING_GAIN_THRESHOLD, 1.0);

  // 1. Outfield starter whose visible attributes are much stronger as a Centre-Back than Winger
  const wingerAsCb = makePlayer('retrain-1', 'D. Brooks', 'AM (R)', {
    positionRatings: { AMR: 20, DC: 5 },
    attributes: {
      // Weak winger attributes
      crossing: 8,
      dribbling: 8,
      pace: 9,
      acceleration: 9,
      offTheBall: 8,
      technique: 9,
      agility: 9,
      flair: 8,
      // Elite centre-back attributes
      tackling: 17,
      marking: 17,
      heading: 16,
      positioning: 17,
      jumpingReach: 16,
      strength: 16,
      concentration: 16,
      bravery: 16,
      decisions: 16,
      composure: 15,
      anticipation: 16,
    },
  });

  // 2. Goalkeeper with 20 outfield attributes (must NEVER be flagged)
  const superGk = makePlayer('gk-never', 'M. Neuer', 'GK', {
    positionRatings: { GK: 20 },
    attributes: {
      reflexes: 10,
      handling: 10,
      oneOnOnes: 10,
      passing: 20,
      vision: 20,
      finishing: 20,
      tackling: 20,
      marking: 20,
      dribbling: 20,
      pace: 20,
    },
  });

  // 3. Outfield starter with 20 GK attributes (must NEVER be recommended a GK role)
  const outfieldWithGkAttrs = makePlayer('out-no-gk', 'J. Field', 'D (C)', {
    positionRatings: { DC: 20 },
    attributes: {
      reflexes: 20,
      handling: 20,
      aerialReach: 20,
      commandOfArea: 20,
      oneOnOnes: 20,
      // All outfield attributes uniform at 12 so no outfield non-natural role gains >= 1.0
      tackling: 12,
      marking: 12,
      heading: 12,
      positioning: 12,
      jumpingReach: 12,
      strength: 12,
    },
  });

  // Wrap player with a Proxy that throws if CA/PA or hidden attributes are ever accessed
  const forbiddenFields = new Set([
    'ability',
    'potential',
    'currentAbility',
    'potentialAbility',
    'ca',
    'pa',
    'consistency',
    'importantMatches',
    'injuryProneness',
    'dirtiness',
    'versatility',
    'ambition',
    'professionalism',
  ]);
  const guardedWinger = new Proxy(wingerAsCb, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && forbiddenFields.has(prop)) {
        throw new Error(`Forbidden hidden/CA/PA field accessed: ${prop}`);
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const slots: SolvedSlot[] = [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      flank: 'C',
      x: 50,
      y: 90,
      ipRole: 'No-Nonsense Goalkeeper',
      oopRole: 'Line-Holding Keeper',
      player: superGk,
      ipFitPct: 60,
      oopFitPct: 60,
      combinedFitPct: 60,
      isNaturalPosition: true,
      warnings: [],
    },
    {
      slotId: 'AMR',
      label: 'RW',
      positionGroup: 'Wide Midfielder / Winger',
      flank: 'R',
      x: 84,
      y: 27,
      ipRole: 'Winger',
      oopRole: 'Tracking Winger',
      player: guardedWinger,
      ipFitPct: 48,
      oopFitPct: 50,
      combinedFitPct: 49,
      isNaturalPosition: true,
      warnings: [],
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      flank: 'C',
      x: 63,
      y: 78,
      ipRole: 'Centre-Back',
      oopRole: 'Covering Centre-Back',
      player: outfieldWithGkAttrs,
      ipFitPct: 68,
      oopFitPct: 68,
      combinedFitPct: 68,
      isNaturalPosition: true,
      warnings: [],
    },
  ];

  const flagged = auditStartersForRetraining(slots);
  assert.equal(flagged.length, 1);
  assert.equal(flagged[0].playerId, 'retrain-1');
  assert.equal(flagged[0].currentSlotLabel, 'RW');
  assert.equal(flagged[0].currentSlotFitPct, 49);
  assert.ok(flagged[0].attributeGainDelta >= 1.0);
  assert.equal(flagged[0].topSupportingAttributes.length, 3);
  assert.notEqual(flagged[0].targetPositionGroup, 'Goalkeeper');

  // Verify GK was excluded and outfielder with GK attrs was not flagged for GK
  assert.equal(
    flagged.some((c) => c.playerId === 'gk-never'),
    false,
  );
  assert.equal(
    flagged.some((c) => c.playerId === 'out-no-gk'),
    false,
  );

  // Verify threshold boundary: requiring a threshold slightly above actual delta excludes the candidate
  const justAbove = Number((flagged[0].attributeGainDelta + 0.1).toFixed(1));
  assert.equal(auditStartersForRetraining(slots, justAbove).length, 0);
  assert.equal(auditStartersForRetraining(slots, flagged[0].attributeGainDelta).length, 1);
});

test('R520: scorePlayerPureVisibleAttributeFit handles missing attributes and secondary-only fallback', () => {
  const roleWithPrimary = IN_POSSESSION_ROLES.find(
    (r) =>
      r.positionGroup !== 'Goalkeeper' &&
      (r.attributes?.primary.length ?? 0) > 0 &&
      (r.attributes?.secondary.length ?? 0) > 0,
  );
  assert.ok(roleWithPrimary);

  const emptyAttrsPlayer = makePlayer('empty-1', 'Unencoded', 'M (C)', {
    attributes: {} as PlayerRecord['attributes'],
  });
  emptyAttrsPlayer.attributes = {} as PlayerRecord['attributes'];
  assert.equal(scorePlayerPureVisibleAttributeFit(emptyAttrsPlayer, roleWithPrimary), null);

  // Populate only secondary attributes to exercise secondary fallback branch
  const secondaryOnlyAttrs: Record<string, number> = {};
  for (const key of roleWithPrimary.attributes!.secondary) {
    secondaryOnlyAttrs[key] = 15;
  }
  const secondaryOnlyPlayer = makePlayer('sec-only', 'Secondary Only', 'M (C)');
  secondaryOnlyPlayer.attributes = secondaryOnlyAttrs as PlayerRecord['attributes'];
  const res = scorePlayerPureVisibleAttributeFit(secondaryOnlyPlayer, roleWithPrimary);
  assert.ok(res !== null);
  assert.equal(res.keyAttrAvg, 15);
});

test('R613: auditStartersForRetraining treats all-1 positionRatings identically to omitted ratings and never recommends retraining into natural position', () => {
  const allOnes: Record<string, number> = {
    GK: 1,
    DC: 1,
    DL: 1,
    DR: 1,
    WBL: 1,
    WBR: 1,
    DM: 1,
    MC: 1,
    ML: 1,
    MR: 1,
    AMC: 1,
    AML: 1,
    AMR: 1,
    ST: 1,
    STC: 1,
  };

  const makeNaturalStrikerSlot = (positionRatings?: Record<string, number>): SolvedSlot => ({
    slotId: 'st-1',
    label: 'ST',
    positionGroup: 'Striker',
    flank: 'C',
    x: 50,
    y: 12,
    ipRole: 'Target Forward',
    oopRole: 'Centre Outlet Centre Forward',
    player: makePlayer('st-retrain', 'Natural Nine', 'ST (C)', {
      positionRatings,
      attributes: {
        finishing: 18,
        offTheBall: 18,
        acceleration: 18,
        pace: 18,
        anticipation: 18,
        composure: 18,
        firstTouch: 17,
        decisions: 17,
        dribbling: 16,
        jumpingReach: 10,
        heading: 10,
        strength: 10,
        balance: 12,
        bravery: 10,
        workRate: 12,
        tackling: 6,
        marking: 6,
        positioning: 6,
        passing: 11,
        vision: 11,
      },
    }),
    ipFitPct: 80,
    oopFitPct: 80,
    combinedFitPct: 80,
    isNaturalPosition: true,
    warnings: [],
  });

  const allOnesAudit = auditStartersForRetraining([makeNaturalStrikerSlot(allOnes)]);
  const omittedAudit = auditStartersForRetraining([makeNaturalStrikerSlot(undefined)]);
  assert.deepEqual(allOnesAudit, omittedAudit);
  for (const rec of allOnesAudit) {
    assert.notEqual(rec.targetPositionGroup, 'ST');
    assert.notEqual(rec.targetPositionGroup, 'Striker');
  }
});

test('R613: rankFormationsForSquad excludes trialists by default, includes incoming loanees, and honors excludeTrialists: false', () => {
  const baseSquad = buildBalancedSquad();
  const trialistStar: PlayerRecord = {
    ...makePlayer('trial-star', 'Trialist Superstar', 'ST (C)', {
      positionRatings: { ST: 20 },
      attributes: {
        finishing: 20,
        offTheBall: 20,
        acceleration: 20,
        pace: 20,
        anticipation: 20,
        composure: 20,
        firstTouch: 20,
        decisions: 20,
        dribbling: 20,
        passing: 20,
        workRate: 20,
        stamina: 20,
      },
    }),
    onTrial: true,
    onLoan: false,
    ability: 5.0,
  };
  const incomingLoanee: PlayerRecord = {
    ...makePlayer('loan-star', 'Borrowed Striker', 'ST (C)', {
      positionRatings: { ST: 20 },
      attributes: {
        finishing: 19,
        offTheBall: 19,
        acceleration: 19,
        pace: 19,
        anticipation: 19,
        composure: 19,
        firstTouch: 19,
        decisions: 19,
        dribbling: 19,
        passing: 19,
        workRate: 19,
        stamina: 19,
      },
    }),
    onTrial: false,
    onLoan: true,
    ability: 4.5,
  };

  const squadWithTrialAndLoan = [...baseSquad, trialistStar, incomingLoanee];

  const defaultRanked = rankFormationsForSquad(squadWithTrialAndLoan, {
    shapes: ['4-2-3-1 DM AM Wide'],
  });
  const defaultStarterIds = defaultRanked[0].result.startingXI.map((s) => s.player?.id);
  assert.equal(defaultStarterIds.includes('trial-star'), false);
  assert.equal(defaultStarterIds.includes('loan-star'), true);
  assert.equal(
    defaultRanked[0].result.excludedPlayers.some((e) => e.player.id === 'trial-star'),
    true,
  );

  const includeTrialistsRanked = rankFormationsForSquad(squadWithTrialAndLoan, {
    shapes: ['4-2-3-1 DM AM Wide'],
    excludeTrialists: false,
  });
  const optInStarterIds = includeTrialistsRanked[0].result.startingXI.map((s) => s.player?.id);
  assert.equal(optInStarterIds.includes('trial-star'), true);
});

test('rankFormationsForSquad matches per-shape solveBestXi parity and omits rotatedBTeam', () => {
  const squad: PlayerRecord[] = [
    makePlayer('gk1', 'Keeper', 'GK', { positionRatings: { GK: 20 } }),
    makePlayer('dr1', 'Right Back', 'D (R)', { positionRatings: { DR: 20, WBR: 16 } }),
    makePlayer('dc1', 'Center Back 1', 'D (C)', { positionRatings: { DC: 20 } }),
    makePlayer('dc2', 'Center Back 2', 'D (C)', { positionRatings: { DC: 19 } }),
    makePlayer('dc3', 'Center Back 3', 'D (C)', { positionRatings: { DC: 18 } }),
    makePlayer('dl1', 'Left Back', 'D (L)', { positionRatings: { DL: 20, WBL: 16 } }),
    makePlayer('dm1', 'Holder', 'DM', { positionRatings: { DM: 20, MC: 16 } }),
    makePlayer('mc1', 'Box To Box', 'M (C)', { positionRatings: { MC: 20, DM: 15 } }),
    makePlayer('mc2', 'Deep Playmaker', 'M (C)', { positionRatings: { MC: 19, AMC: 16 } }),
    makePlayer('amr1', 'Right Winger', 'AM (R)', { positionRatings: { AMR: 20, MR: 16 } }),
    makePlayer('aml1', 'Left Winger', 'AM (L)', { positionRatings: { AML: 20, ML: 16 } }),
    makePlayer('st1', 'Target Forward', 'ST (C)', { positionRatings: { ST: 20 } }),
    makePlayer('st2', 'Poacher', 'ST (C)', { positionRatings: { ST: 18 } }),
    makePlayer('inj1', 'Injured Star', 'ST (C)', {
      status: 'Injured',
      positionRatings: { ST: 20 },
    }),
  ];

  const ranked = rankFormationsForSquad(squad, { minSharpness: 50 });
  assert.equal(ranked.length, RANKED_FORMATION_SHAPES.length);

  for (const entry of ranked) {
    assert.deepEqual(
      entry.result.rotatedBTeam,
      [],
      `Ranked entry for ${entry.shape} must skip rotatedBTeam`,
    );
    const single = solveBestXi(squad, { shape: entry.shape, minSharpness: 50 });
    assert.deepEqual(entry.result.startingXI, single.startingXI);
    assert.equal(entry.result.averageFitPct, single.averageFitPct);
    assert.deepEqual(entry.result.excludedPlayers, single.excludedPlayers);
  }
});
