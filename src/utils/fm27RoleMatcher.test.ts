import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import {
  CANONICAL_POSITION_GROUP_TO_UI_BUCKET,
  doesPlayerMatchRolePositionGroup,
  doesPlayerMatchRolePositionGroups,
  getNaturalRolesForPlayer,
  getRoleUiPositionBuckets,
  indexPositionRatingsUpper,
  inferFm27Roles,
  isRoleEligibleForPositionGroup,
  isSurplusPlayer,
  IN_POSSESSION_ROLES,
  OUT_OF_POSSESSION_ROLES,
  resolveNaturalDefaultRoles,
  scorePlayerForFm27Role,
} from './fm27RoleMatcher';
import { parseFmPositionSet } from './fmPositionParser';

test('inferFm27Roles returns authentic FM27 dual-phase roles from the canonical catalog', () => {
  assert.equal(IN_POSSESSION_ROLES.length, 40, 'Must have authentic FM27 IP roles');
  assert.equal(OUT_OF_POSSESSION_ROLES.length, 39, 'Must have authentic FM27 OOP roles');

  const positionsToTest = [
    'GK',
    'D (C)',
    'D (R)',
    'D (L)',
    'WB (R)',
    'WB (L)',
    'DM',
    'DM, M (C)',
    'M (C)',
    'AM (R)',
    'AM (L)',
    'M/AM (RL)',
    'AM (C)',
    'ST (C)',
  ];

  const ipRoleNames = new Set(IN_POSSESSION_ROLES.map((r) => r.name));
  const oopRoleNames = new Set(OUT_OF_POSSESSION_ROLES.map((r) => r.name));
  const forbiddenRetired = ['Defend', 'Support', 'Attack', 'Mezzala', 'Enganche', 'Trequartista'];

  for (const pos of positionsToTest) {
    const roles = inferFm27Roles(pos);

    assert.ok(
      ipRoleNames.has(roles.ipRole),
      `IP role "${roles.ipRole}" for ${pos} must be an authentic FM27 IP role`,
    );
    assert.ok(
      oopRoleNames.has(roles.oopRole),
      `OOP role "${roles.oopRole}" for ${pos} must be an authentic FM27 OOP role`,
    );

    for (const forbidden of forbiddenRetired) {
      const retiredWordRe = new RegExp(`\\b${forbidden}\\b`);
      assert.ok(
        !retiredWordRe.test(roles.ipRole),
        `IP role "${roles.ipRole}" must not include retired token "${forbidden}"`,
      );
      assert.ok(
        !retiredWordRe.test(roles.oopRole),
        `OOP role "${roles.oopRole}" must not include retired token "${forbidden}"`,
      );
    }
  }
});

test('inferFm27Roles differentiates striker roles based on finishing vs acceleration/pace', () => {
  const poacherAttrs = {
    finishing: 15,
    offTheBall: 10,
    pace: 10,
    acceleration: 10,
    passing: 8,
    jumpingReach: 10,
    stamina: 10,
    determination: 12,
    tackling: 2,
    firstTouch: 12,
    decisions: 10,
    workRate: 10,
  };
  const poacher = inferFm27Roles('ST (C)', poacherAttrs);
  assert.equal(poacher.ipRole, 'Poacher');
  assert.equal(poacher.oopRole, 'Central Outlet Centre Forward');

  const channelForwardAttrs = {
    finishing: 10,
    offTheBall: 14,
    pace: 15,
    acceleration: 15,
    passing: 10,
    jumpingReach: 10,
    stamina: 12,
    determination: 12,
    tackling: 4,
    firstTouch: 12,
    decisions: 11,
    workRate: 12,
  };
  const cf = inferFm27Roles('ST (C)', channelForwardAttrs);
  assert.equal(cf.ipRole, 'Channel Forward');
  assert.equal(cf.oopRole, 'Central Outlet Centre Forward');

  const targetForwardAttrs = {
    finishing: 12,
    offTheBall: 9,
    pace: 10,
    acceleration: 9,
    passing: 9,
    jumpingReach: 16,
    stamina: 12,
    determination: 14,
    tackling: 5,
    firstTouch: 11,
    decisions: 11,
    workRate: 12,
  };
  const tf = inferFm27Roles('ST (C)', targetForwardAttrs);
  assert.equal(tf.ipRole, 'Target Forward');
  assert.equal(tf.oopRole, 'Central Outlet Centre Forward');
});

test('positional-familiarity gate excludes unnatural positions (AMC 20/20, MC 2/20) from MC role rankings and default roles', async () => {
  const { scorePlayerForFm27Role, rankSquadForFm27Role, resolveNaturalDefaultRoles } =
    await import('./fm27RoleMatcher');

  const baseAttrs = {
    pace: 13,
    acceleration: 13,
    stamina: 14,
    jumpingReach: 10,
    determination: 14,
    passing: 16,
    finishing: 13,
    tackling: 10,
    firstTouch: 15,
    decisions: 15,
    workRate: 14,
    offTheBall: 15,
    vision: 16,
    technique: 15,
    composure: 14,
  };

  const amcOnlyPlayer = {
    id: 'p-amc',
    number: 10,
    name: 'AMC Specialist',
    position: 'AM (C)',
    apps: '10',
    minutes: 900,
    rating: 7.2,
    goals: 5,
    xG: 4.1,
    xGPer90: 0.41,
    assists: 4,
    xA: 3.5,
    xAPer90: 0.35,
    drbPer90: 1.5,
    prPassesPer90: 4.2,
    hdrPct: 40,
    intPer90: 0.8,
    tckPct: 65,
    personality: 'Professional',
    age: 24,
    ability: 4.0,
    potential: 4.0,
    expires: '2028-06-30',
    nation: 'Belgium',
    wagePw: 600,
    status: 'Starter' as const,
    positionRatings: { AMC: 20, MC: 2 },
    attributes: baseAttrs,
    ipRole: 'Central Midfielder', // Deliberately wrong unnatural role
    oopRole: 'Pressing Central Midfielder',
    notes: '',
  };

  const naturalMcPlayer = {
    ...amcOnlyPlayer,
    id: 'p-mc',
    number: 8,
    name: 'Natural MC',
    position: 'M (C)',
    ability: 3.0,
    positionRatings: { MC: 18, AMC: 8 },
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Pressing Central Midfielder',
  };

  const mcRole = IN_POSSESSION_ROLES.find((r) => r.positionGroup === 'Central Midfielder');
  assert.ok(mcRole, 'Expected a Central Midfielder role in IN_POSSESSION_ROLES');

  const amcScoreInMc = scorePlayerForFm27Role(amcOnlyPlayer, mcRole);
  const mcScoreInMc = scorePlayerForFm27Role(naturalMcPlayer, mcRole);
  assert.ok(
    amcScoreInMc !== null &&
      mcScoreInMc !== null &&
      amcScoreInMc < 35 &&
      mcScoreInMc > amcScoreInMc + 35,
    `Expected unnatural MC (2/20) score (${amcScoreInMc}) to be heavily penalized vs natural MC (${mcScoreInMc})`,
  );

  const ranked = rankSquadForFm27Role([amcOnlyPlayer, naturalMcPlayer], mcRole, 5);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].player.id, 'p-mc');

  const defaults = resolveNaturalDefaultRoles(amcOnlyPlayer);
  const resolvedIp = IN_POSSESSION_ROLES.find((r) => r.name === defaults.ipRole);
  const resolvedOop = OUT_OF_POSSESSION_ROLES.find((r) => r.name === defaults.oopRole);
  assert.ok(resolvedIp, 'Expected resolved IP role');
  assert.ok(resolvedOop, 'Expected resolved OOP role');
  assert.ok(
    (resolvedIp.positionGroups ?? [resolvedIp.positionGroup]).includes('Attacking midfield'),
    `Expected AMC default IP role "${resolvedIp.name}" to include "Attacking midfield" in positionGroups`,
  );
  assert.equal(resolvedOop.positionGroup, 'Attacking Midfielder');
});

test('natural-position OOP role filtering restricts STC players to Striker OOP roles (never Pressing Full-Back)', async () => {
  const { getNaturalRolesForPlayer, resolveNaturalDefaultRoles } =
    await import('./fm27RoleMatcher');

  const strikerPlayer = {
    id: 'p-mbey',
    number: 9,
    name: 'Mbey Epolo',
    position: 'ST (C)',
    apps: '12',
    minutes: 980,
    rating: 7.1,
    goals: 8,
    xG: 6.4,
    xGPer90: 0.59,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.14,
    drbPer90: 1.8,
    prPassesPer90: 1.2,
    hdrPct: 55,
    intPer90: 0.4,
    tckPct: 50,
    personality: 'Driven',
    age: 22,
    ability: 3.5,
    potential: 4.0,
    expires: '2028-06-30',
    nation: 'BEL',
    wagePw: 450,
    status: 'Starter' as const,
    positionRatings: { ST: 20, DR: 2, DL: 1, WBR: 1 },
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 13,
      determination: 14,
      passing: 10,
      finishing: 14,
      tackling: 7,
      firstTouch: 12,
      decisions: 12,
      workRate: 13,
      offTheBall: 14,
    },
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Full-Back', // Deliberately wrong OOP role
    notes: '',
  };

  const oopOptions = getNaturalRolesForPlayer(strikerPlayer, 'Out of Possession');
  assert.ok(oopOptions.length > 0);
  assert.ok(
    oopOptions.every((r) => r.positionGroup === 'Striker'),
    `Expected only Striker OOP roles, got: ${oopOptions.map((r) => r.name).join(', ')}`,
  );
  assert.equal(
    oopOptions.some((r) => r.name === 'Pressing Full-Back'),
    false,
  );

  const defaults = resolveNaturalDefaultRoles(strikerPlayer);
  assert.notEqual(defaults.oopRole, 'Pressing Full-Back');
  assert.ok(
    oopOptions.some((r) => r.name === defaults.oopRole),
    `Expected default OOP role "${defaults.oopRole}" to be a Striker OOP role`,
  );
});

test('getRolePositionFamiliarity matches between standalone scan and pre-indexed uppercase map across all groups and edge cases', async () => {
  const { getRolePositionFamiliarity, indexPositionRatingsUpper } =
    await import('./fm27RoleMatcher');

  const cases: Array<{
    ratings?: Record<string, number>;
    groups: Array<{ group: string; flank?: 'L' | 'C' | 'R' }>;
  }> = [
    {
      ratings: {
        gk: 20,
        dc: 14,
        dl: 18,
        dr: 11,
        wbl: 16,
        wbr: 15,
        dm: 17,
        mc: 19,
        ml: 13,
        mr: 12,
        amc: 15,
        aml: 14,
        amr: 18,
        st: 16,
      },
      groups: [
        { group: 'Goalkeeper' },
        { group: 'Centre-Back' },
        { group: 'Full-Back', flank: 'L' },
        { group: 'Full-Back', flank: 'R' },
        { group: 'Full-Back' },
        { group: 'Wing-Back', flank: 'L' },
        { group: 'Wing-Back', flank: 'R' },
        { group: 'Wing-Back' },
        { group: 'Defensive Midfielder' },
        { group: 'Central Midfielder' },
        { group: 'Wide Midfielder', flank: 'L' },
        { group: 'Wide Midfielder', flank: 'R' },
        { group: 'Wide Midfielder' },
        { group: 'Attacking Midfielder' },
        { group: 'Winger', flank: 'L' },
        { group: 'Winger', flank: 'R' },
        { group: 'Winger' },
        { group: 'Striker' },
        { group: 'Unknown Group' },
      ],
    },
    {
      // Striker omitted from positionRatings should return null to trigger text fallback
      ratings: { DC: 18, MC: 10 },
      groups: [{ group: 'Striker' }, { group: 'Centre-Back' }, { group: 'Goalkeeper' }],
    },
    {
      // Non-finite or empty ratings should return null
      ratings: { DC: Number.NaN, MC: Number.POSITIVE_INFINITY },
      groups: [{ group: 'Centre-Back' }],
    },
    {
      ratings: undefined,
      groups: [{ group: 'Centre-Back' }],
    },
  ];

  for (const c of cases) {
    const player = {
      position: 'M (C)',
      secondaryPositions: [],
      positionRatings: c.ratings,
    };
    const indexed = indexPositionRatingsUpper(c.ratings);
    for (const { group, flank } of c.groups) {
      const standalone = getRolePositionFamiliarity(player, group, flank);
      const fromIndex = getRolePositionFamiliarity(player, group, flank, indexed);
      assert.equal(
        standalone,
        fromIndex,
        `Mismatch for group="${group}" flank="${flank ?? ''}" ratings=${JSON.stringify(c.ratings)}`,
      );
    }
  }
});

test('scorePlayerForFm27Role uses precompiled priorities with zero Object.entries calls on catalog roles and handles ad-hoc roles', async () => {
  const { scorePlayerForFm27Role, indexPositionRatingsUpper } = await import('./fm27RoleMatcher');

  const player = {
    id: 'p-precompiled',
    number: 8,
    name: 'Precompiled Midfielder',
    position: 'M (C)',
    apps: '10',
    minutes: 900,
    rating: 7.2,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.15,
    assists: 4,
    xA: 3.1,
    xAPer90: 0.31,
    drbPer90: 1.2,
    prPassesPer90: 5.0,
    hdrPct: 48,
    intPer90: 1.4,
    tckPct: 78,
    personality: 'Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2028-06-30',
    nation: 'Belgium',
    wagePw: 800,
    status: 'Starter' as const,
    positionRatings: { MC: 20, DM: 16 },
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 15,
      jumpingReach: 11,
      determination: 14,
      passing: 16,
      finishing: 11,
      tackling: 13,
      firstTouch: 15,
      decisions: 15,
      workRate: 15,
      offTheBall: 14,
      vision: 15,
      technique: 15,
      composure: 14,
    },
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Pressing Central Midfielder',
    notes: '',
  };

  const indexed = indexPositionRatingsUpper(player.positionRatings);
  const origEntries = Object.entries;
  let entriesCalls = 0;
  Object.entries = ((target: object) => {
    entriesCalls++;
    return origEntries(target);
  }) as typeof Object.entries;

  try {
    for (const role of IN_POSSESSION_ROLES) {
      const s1 = scorePlayerForFm27Role(player, role);
      const s2 = scorePlayerForFm27Role(player, role, {
        indexedPositionRatings: indexed,
      });
      assert.equal(s1, s2);
    }
  } finally {
    Object.entries = origEntries;
  }

  assert.equal(
    entriesCalls,
    0,
    'Scoring catalog roles must not invoke Object.entries on role.priorities or positionRatings',
  );

  // Ad-hoc roles (empty priorities and unknown priority keys) remain supported
  const emptyRole = {
    positionGroup: 'Central Midfielder',
    name: 'Empty Role',
    phase: 'In Possession' as const,
    priorities: {},
  };
  assert.equal(scorePlayerForFm27Role(player, emptyRole), null);

  const customRole = {
    positionGroup: 'Central Midfielder',
    name: 'Custom Role',
    phase: 'In Possession' as const,
    priorities: { passing: 'primary', unknown_attr_key: 'secondary' },
  };
  const customScore = scorePlayerForFm27Role(player, customRole);
  assert.ok(customScore !== null && customScore >= 1 && customScore <= 99);
});

test('Line-Holding Keeper and Sweeper Keeper priorities align with Touchline shot-stopping and sweeping attributes', async () => {
  const { scorePlayerForFm27Role } = await import('./fm27RoleMatcher');
  const { FM27_TOUCHLINE_ROLES, scoreTouchlineRole } = await import('./dualPhaseRoleEngine');

  const lineHoldingRole = OUT_OF_POSSESSION_ROLES.find((r) => r.name === 'Line-Holding Keeper');
  const lineHoldingTouchline = FM27_TOUCHLINE_ROLES.find((r) => r.name === 'Line-Holding Keeper');
  const sweeperRole = OUT_OF_POSSESSION_ROLES.find((r) => r.name === 'Sweeper Keeper');
  const sweeperTouchline = FM27_TOUCHLINE_ROLES.find((r) => r.name === 'Sweeper Keeper');

  assert.ok(lineHoldingRole && lineHoldingTouchline);
  assert.ok(sweeperRole && sweeperTouchline);

  // Positioning-only GK with weak shot-stopping should NOT get a near-perfect Line-Holding Keeper score
  const positioningOnlyGk = {
    id: 'gk-pos-only',
    number: 1,
    name: 'Positioning Only GK',
    position: 'GK',
    positionRatings: { GK: 20 },
    age: 26,
    ability: 3.0,
    potential: 3.0,
    wagePw: 500,
    expires: '2028-06-30',
    nation: 'BEL',
    personality: 'Balanced',
    status: 'Starter' as const,
    ipRole: 'Goalkeeper',
    oopRole: 'Line-Holding Keeper',
    apps: '10',
    minutes: 900,
    rating: 6.8,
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
    notes: '',
    attributes: {
      positioning: 18,
      concentration: 18,
      reflexes: 5,
      handling: 5,
      oneOnOnes: 5,
      aerialReach: 5,
      communication: 5,
      rushingOut: 6,
      anticipation: 14,
      decisions: 14,
      acceleration: 5,
      composure: 6,
      pace: 8,
      stamina: 10,
      jumpingReach: 10,
      determination: 12,
      passing: 10,
      finishing: 1,
      tackling: 2,
      firstTouch: 8,
      workRate: 10,
      offTheBall: 5,
    },
  };

  const matcherScore = scorePlayerForFm27Role(positioningOnlyGk, lineHoldingRole);
  const touchlineScore = scoreTouchlineRole(lineHoldingTouchline, positioningOnlyGk);
  assert.ok(matcherScore !== null);
  assert.ok(touchlineScore !== null && touchlineScore.overall !== null);
  assert.ok(
    Math.abs(matcherScore - touchlineScore.overall) <= 15,
    `Expected Line-Holding Keeper parity within 15 pts, got matcher=${matcherScore} vs touchline=${touchlineScore.overall}`,
  );
  assert.ok(matcherScore < 65, `Expected positioning-only GK to be penalized, got ${matcherScore}`);

  // Verify Sweeper Keeper also aligns across engines
  const skMatcher = scorePlayerForFm27Role(positioningOnlyGk, sweeperRole);
  const skTouchline = scoreTouchlineRole(sweeperTouchline, positioningOnlyGk);
  assert.ok(skMatcher !== null);
  assert.ok(skTouchline !== null && skTouchline.overall !== null);
  assert.ok(
    Math.abs(skMatcher - skTouchline.overall) <= 15,
    `Expected Sweeper Keeper parity within 15 pts, got matcher=${skMatcher} vs touchline=${skTouchline.overall}`,
  );
});

test('R275: all 79 roles conform to single canonical schema and maintain cross-engine score parity', async () => {
  const { readFileSync } = await import('node:fs');
  const { FM27_ROLES, scorePlayerForFm27Role } = await import('./fm27RoleMatcher');
  const { FM27_TOUCHLINE_ROLES, scoreTouchlineRole } = await import('./dualPhaseRoleEngine');
  const { FM27_ATTRIBUTE_LABELS, getCanonicalAttributeLabel, isCanonicalAttributeKey } =
    await import('./fm27AttributeRegistry');

  const rawJson = JSON.parse(
    readFileSync(new URL('../data/fm27Roles.json', import.meta.url), 'utf8'),
  ) as Array<Record<string, unknown>>;

  assert.equal(rawJson.length, 79);
  assert.equal(FM27_ROLES.length, 79);
  assert.equal(FM27_TOUCHLINE_ROLES.length, 79);

  // Build a representative full-attribute profile with varied values across all 47 attributes
  const allAttrKeys = Object.keys(FM27_ATTRIBUTE_LABELS) as Array<
    keyof typeof FM27_ATTRIBUTE_LABELS
  >;
  const representativeAttrs: Record<string, number> = {};
  allAttrKeys.forEach((key, idx) => {
    representativeAttrs[key] = 7 + ((idx * 5) % 12); // deterministic 7..18 spread
  });

  const posMapForGroup = (
    positionGroup: string,
  ): { position: string; positionRatings: Record<string, number> } => {
    const grp = positionGroup.toUpperCase();
    if (grp.includes('GOALKEEPER')) return { position: 'GK', positionRatings: { GK: 20 } };
    if (grp.includes('CENTRE-BACK')) return { position: 'D (C)', positionRatings: { DC: 20 } };
    if (grp.includes('FULL-BACK') || grp.includes('WING-BACK')) {
      return { position: 'D/WB (R)', positionRatings: { DR: 20, WBR: 20 } };
    }
    if (grp.includes('DEFENSIVE MIDFIELDER')) {
      return { position: 'DM', positionRatings: { DM: 20 } };
    }
    if (grp.includes('CENTRAL MIDFIELDER')) {
      return { position: 'M (C)', positionRatings: { MC: 20 } };
    }
    if (grp.includes('ATTACKING MIDFIELDER')) {
      return { position: 'AM (C)', positionRatings: { AMC: 20 } };
    }
    if (grp.includes('WIDE MIDFIELDER') || grp.includes('WINGER')) {
      return { position: 'M/AM (R)', positionRatings: { MR: 20, AMR: 20 } };
    }
    return { position: 'ST (C)', positionRatings: { ST: 20, STC: 20 } };
  };

  const previouslyZeroOverlapIpRoles = new Set([
    'Goalkeeper',
    'Ball-Playing Goalkeeper',
    'Centre-Back',
    'Wide Centre-Back',
    'Full-Back',
    'Inside Full-Back',
  ]);

  for (let i = 0; i < rawJson.length; i++) {
    const raw = rawJson[i];
    const role = FM27_ROLES[i];
    const touchline = FM27_TOUCHLINE_ROLES[i];

    // Zero legacy duplicate schemas in fm27Roles.json
    assert.equal('priorities' in raw, false, `Role ${role.name} still contains legacy priorities`);
    assert.equal(
      'touchlinePriority' in raw,
      false,
      `Role ${role.name} still contains legacy touchlinePriority`,
    );
    assert.equal(
      'touchlineSupporting' in raw,
      false,
      `Role ${role.name} still contains legacy touchlineSupporting`,
    );

    assert.ok(role.attributes, `Role ${role.name} missing canonical attributes object`);
    assert.ok(
      role.attributes.primary.length >= 3,
      `Role ${role.name} (${role.phase}) must have >= 3 primary attributes`,
    );
    assert.ok(
      role.attributes.secondary.length >= 3,
      `Role ${role.name} (${role.phase}) must have >= 3 secondary attributes`,
    );

    const seen = new Set<string>();
    for (const key of [...role.attributes.primary, ...role.attributes.secondary]) {
      assert.equal(
        isCanonicalAttributeKey(key),
        true,
        `Non-canonical attribute key "${key}" on role "${role.name}"`,
      );
      assert.equal(seen.has(key), false, `Duplicate attribute "${key}" on role "${role.name}"`);
      seen.add(key);
    }

    if (role.phase === 'In Possession' && previouslyZeroOverlapIpRoles.has(role.name)) {
      assert.equal(
        role.attributes.primary.includes('marking'),
        false,
        `IP role "${role.name}" must not list defensive marking as primary`,
      );
      assert.equal(
        role.attributes.primary.includes('tackling'),
        false,
        `IP role "${role.name}" must not list defensive tackling as primary`,
      );
    }

    // Identical attribute sets across both engines
    assert.deepEqual(
      touchline.priority,
      role.attributes.primary.map((k) => getCanonicalAttributeLabel(k)),
      `Primary attribute mismatch between engines on ${role.name} (${role.phase})`,
    );
    assert.deepEqual(
      touchline.supporting,
      role.attributes.secondary.map((k) => getCanonicalAttributeLabel(k)),
      `Secondary attribute mismatch between engines on ${role.name} (${role.phase})`,
    );

    // Cross-engine score parity within documented +8 natural familiarity delta
    const { position, positionRatings } = posMapForGroup(role.positionGroup);
    const player = {
      id: `rep-${i}`,
      number: 10,
      name: `Rep ${role.name}`,
      position,
      positionRatings,
      age: 25,
      ability: 3.5,
      potential: 4.0,
      wagePw: 1000,
      expires: '2029-06-30',
      nation: 'BEL',
      personality: 'Professional',
      status: 'Starter' as const,
      ipRole: role.phase === 'In Possession' ? role.name : 'Central Midfielder',
      oopRole: role.phase === 'Out of Possession' ? role.name : 'Pressing Central Midfielder',
      apps: '10',
      minutes: 900,
      rating: 7.0,
      goals: 0,
      xG: 0,
      xGPer90: 0,
      assists: 0,
      xA: 0,
      xAPer90: 0,
      drbPer90: 0,
      prPassesPer90: 0,
      hdrPct: 50,
      intPer90: 1,
      tckPct: 70,
      notes: '',
      attributes: representativeAttrs,
    };

    const matcherScore = scorePlayerForFm27Role(player, role);
    const touchlineScore = scoreTouchlineRole(touchline, player);
    assert.ok(matcherScore !== null, `Expected matcher score for ${role.name} (${role.phase})`);
    assert.ok(
      touchlineScore !== null && touchlineScore.overall !== null,
      `Expected eligible touchline score for ${role.name} (${role.phase})`,
    );
    const delta = Math.abs(matcherScore - touchlineScore.overall);
    assert.ok(
      delta <= 8.5,
      `Expected natural-position parity <= 8.5 pts for ${role.name} (${role.phase}), got matcher=${matcherScore} vs touchline=${touchlineScore.overall} (delta=${delta.toFixed(1)})`,
    );
  }
});

test('R355: rankSquadForFm27Role skips attribute scoring for non-matching positions', async () => {
  const { FM27_ROLES, rankSquadForFm27Role } = await import('./fm27RoleMatcher');

  const strikerRole = FM27_ROLES.find((r) => r.name === 'Poacher' && r.phase === 'In Possession');
  assert.ok(strikerRole, 'Expected Poacher role in FM27_ROLES');

  const makeTrackedPlayer = (
    id: string,
    position: string,
    positionRatings: Record<string, number>,
  ) => {
    let attrReads = 0;
    const rawAttrs = {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 12,
      determination: 14,
      passing: 12,
      finishing: 16,
      tackling: 8,
      firstTouch: 14,
      decisions: 14,
      workRate: 13,
      offTheBall: 15,
      composure: 14,
      anticipation: 14,
    };
    const trackedAttrs = new Proxy(rawAttrs, {
      get(target, prop, receiver) {
        attrReads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    const player = {
      id,
      number: 9,
      name: `Player ${id}`,
      position,
      positionRatings,
      age: 24,
      ability: 3.5,
      potential: 4.0,
      wagePw: 900,
      expires: '2029-06-30',
      nation: 'ENG',
      personality: 'Professional',
      status: 'Starter' as const,
      ipRole: 'Poacher',
      oopRole: 'Central Outlet Centre Forward',
      apps: '10',
      minutes: 900,
      rating: 7.1,
      goals: 5,
      xG: 4.2,
      xGPer90: 0.42,
      assists: 1,
      xA: 1.0,
      xAPer90: 0.1,
      drbPer90: 1.2,
      prPassesPer90: 2.0,
      hdrPct: 50,
      intPer90: 0.5,
      tckPct: 60,
      notes: '',
      attributes: trackedAttrs,
    };
    return { player, getAttrReads: () => attrReads };
  };

  const gk = makeTrackedPlayer('gk-1', 'GK', { GK: 20, ST: 1 });
  const cb = makeTrackedPlayer('cb-1', 'D (C)', { DC: 20, ST: 3 });
  const st = makeTrackedPlayer('st-1', 'ST (C)', { ST: 20, STC: 20 });

  const ranked = rankSquadForFm27Role([gk.player, cb.player, st.player], strikerRole, 3);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].player.id, 'st-1');
  assert.equal(gk.getAttrReads(), 0, 'Non-matching GK must not run attribute scoring');
  assert.equal(cb.getAttrReads(), 0, 'Non-matching CB must not run attribute scoring');
  assert.ok(st.getAttrReads() > 0, 'Matching ST must run attribute scoring');
});

test('R355: rankSquadForFm27Role and rankSquadForFm27Roles match baseline output across all 79 canonical roles and index positionRatings once per squad', async () => {
  const {
    FM27_ROLES,
    doesPlayerMatchRolePositionGroups,
    getBestRolePositionFamiliarity,
    getRolePositionGroups,
    rankSquadForFm27Role,
    rankSquadForFm27Roles,
    scorePlayerForFm27Role,
  } = await import('./fm27RoleMatcher');

  const templates: Array<{
    position: string;
    secondaryPositions?: string[];
    positionRatings?: Record<string, number>;
    status?: 'Starter' | 'Surplus';
    promisedPlayingTime?: string;
    ability: number;
    attrSeed: number;
  }> = [
    { position: 'GK', positionRatings: { GK: 20 }, ability: 3.5, attrSeed: 1 },
    { position: 'GK', positionRatings: { GK: 18 }, status: 'Surplus', ability: 4.5, attrSeed: 2 },
    { position: 'D (C)', positionRatings: { DC: 20, DR: 12 }, ability: 3.5, attrSeed: 3 },
    { position: 'D (C)', positionRatings: { DC: 20, DR: 12 }, ability: 4.0, attrSeed: 3 },
    { position: 'D/WB (R)', positionRatings: { DR: 19, WBR: 18 }, ability: 3.5, attrSeed: 4 },
    { position: 'D/WB (L)', positionRatings: { DL: 19, WBL: 17 }, ability: 3.0, attrSeed: 5 },
    { position: 'DM', positionRatings: { DM: 20, MC: 16 }, ability: 3.5, attrSeed: 6 },
    {
      position: 'M (C)',
      positionRatings: { MC: 20, DM: 15, AMC: 15 },
      promisedPlayingTime: 'Surplus to Requirements',
      ability: 4.5,
      attrSeed: 7,
    },
    { position: 'M (C)', positionRatings: { MC: 19, AMC: 15 }, ability: 3.0, attrSeed: 8 },
    { position: 'AM (C)', positionRatings: { AMC: 20, MC: 15 }, ability: 3.5, attrSeed: 9 },
    {
      position: 'M/AM (R)',
      positionRatings: { AMR: 20, MR: 18, AML: 15 },
      ability: 3.5,
      attrSeed: 10,
    },
    { position: 'M/AM (L)', positionRatings: { AML: 20, ML: 18 }, ability: 3.0, attrSeed: 11 },
    { position: 'ST (C)', positionRatings: { ST: 20, STC: 20 }, ability: 3.5, attrSeed: 12 },
    {
      position: 'ST (C)',
      secondaryPositions: ['AM (C)'],
      positionRatings: undefined,
      ability: 3.0,
      attrSeed: 13,
    },
  ];

  const ratingReadsByPlayerId = new Map<string, number>();
  const squad = templates.map((t, idx) => {
    const id = `eq-${idx}`;
    const rawRatings = t.positionRatings;
    const player = {
      id,
      number: idx + 1,
      name: `Squad Player ${idx}`,
      position: t.position,
      secondaryPositions: t.secondaryPositions,
      positionRatings: rawRatings,
      age: 22 + (idx % 10),
      ability: t.ability,
      potential: 4.0,
      wagePw: 700 + idx * 50,
      expires: '2029-06-30',
      nation: 'BEL',
      personality: 'Professional',
      status: t.status ?? ('Starter' as const),
      contractDetails: t.promisedPlayingTime
        ? {
            promisedPlayingTime: t.promisedPlayingTime,
            releaseClauses: [],
            optionalExtensionYears: 0,
            bonuses: {},
            loanWageContributionPct: null,
          }
        : undefined,
      ipRole: 'Central Midfielder',
      oopRole: 'Pressing Central Midfielder',
      apps: '10',
      minutes: 900,
      rating: 7.0,
      goals: 1,
      xG: 1,
      xGPer90: 0.1,
      assists: 1,
      xA: 1,
      xAPer90: 0.1,
      drbPer90: 1,
      prPassesPer90: 3,
      hdrPct: 50,
      intPer90: 1,
      tckPct: 70,
      notes: '',
      attributes: {
        pace: 10 + (t.attrSeed % 7),
        acceleration: 10 + ((t.attrSeed + 1) % 7),
        stamina: 11 + (t.attrSeed % 6),
        jumpingReach: 10 + (t.attrSeed % 7),
        determination: 12 + (t.attrSeed % 5),
        passing: 10 + ((t.attrSeed + 2) % 7),
        finishing: 9 + (t.attrSeed % 8),
        tackling: 9 + ((t.attrSeed + 3) % 8),
        firstTouch: 11 + (t.attrSeed % 6),
        decisions: 11 + ((t.attrSeed + 4) % 6),
        workRate: 11 + (t.attrSeed % 6),
        offTheBall: 10 + ((t.attrSeed + 5) % 7),
        vision: 10 + (t.attrSeed % 7),
        technique: 11 + (t.attrSeed % 6),
        composure: 10 + (t.attrSeed % 7),
        positioning: 10 + (t.attrSeed % 7),
        marking: 9 + (t.attrSeed % 8),
        anticipation: 11 + (t.attrSeed % 6),
        concentration: 10 + (t.attrSeed % 7),
        reflexes: 10 + (t.attrSeed % 7),
        handling: 10 + (t.attrSeed % 7),
        oneOnOnes: 10 + (t.attrSeed % 7),
        aerialReach: 10 + (t.attrSeed % 7),
        communication: 10 + (t.attrSeed % 7),
        rushingOut: 10 + (t.attrSeed % 7),
      },
    };
    Object.defineProperty(player, 'positionRatings', {
      enumerable: true,
      get() {
        ratingReadsByPlayerId.set(id, (ratingReadsByPlayerId.get(id) ?? 0) + 1);
        return rawRatings;
      },
    });
    return player;
  });

  // Baseline reference logic (scores all players before filtering, unindexed)
  const baselineRank = (role: (typeof FM27_ROLES)[number], limit: number) => {
    const isSurplus = (p: (typeof squad)[number]) =>
      p.status === 'Surplus' || /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');
    const roleGroups = getRolePositionGroups(role);
    return squad
      .map((player) => {
        const familiarity = getBestRolePositionFamiliarity(player, roleGroups);
        const matchedPosition =
          familiarity !== null
            ? familiarity >= 15
            : doesPlayerMatchRolePositionGroups(
                player.position,
                player.secondaryPositions,
                roleGroups,
              );
        return {
          player,
          fitPct: scorePlayerForFm27Role(player, role),
          matchedPosition,
        };
      })
      .filter((c): c is typeof c & { fitPct: number } => c.matchedPosition && c.fitPct !== null)
      .sort((a, b) => {
        const aSurplus = isSurplus(a.player);
        const bSurplus = isSurplus(b.player);
        if (aSurplus !== bSurplus) return aSurplus ? 1 : -1;
        if (b.fitPct !== a.fitPct) return b.fitPct - a.fitPct;
        return b.player.ability - a.player.ability;
      })
      .slice(0, limit);
  };

  // Batch rank across all 79 canonical roles and verify positionRatings is indexed once per player
  ratingReadsByPlayerId.clear();
  const batchEntries = FM27_ROLES.map((role, idx) => ({ id: `role-${idx}`, role }));
  const batchMap = rankSquadForFm27Roles(squad, batchEntries, 3);
  for (const player of squad) {
    assert.equal(
      ratingReadsByPlayerId.get(player.id),
      1,
      `Expected batch ranking to read positionRatings exactly once for ${player.id} across all 79 roles`,
    );
  }

  for (let i = 0; i < FM27_ROLES.length; i++) {
    const role = FM27_ROLES[i];
    const expected = baselineRank(role, 3).map((c) => ({
      id: c.player.id,
      fitPct: c.fitPct,
      matchedPosition: c.matchedPosition,
    }));
    const single = rankSquadForFm27Role(squad, role, 3).map((c) => ({
      id: c.player.id,
      fitPct: c.fitPct,
      matchedPosition: c.matchedPosition,
    }));
    const batched = (batchMap.get(`role-${i}`) ?? []).map((c) => ({
      id: c.player.id,
      fitPct: c.fitPct,
      matchedPosition: c.matchedPosition,
    }));

    assert.deepEqual(single, expected, `Single rank mismatch on role ${role.name} (${role.phase})`);
    assert.deepEqual(batched, expected, `Batch rank mismatch on role ${role.name} (${role.phase})`);
  }

  // Edge cases: empty squad, empty roles, zero limit
  assert.deepEqual(rankSquadForFm27Role([], FM27_ROLES[0], 3), []);
  assert.deepEqual(rankSquadForFm27Role(squad, FM27_ROLES[0], 0), []);
  assert.equal(rankSquadForFm27Roles([], batchEntries, 3).size, 0);
  assert.equal(rankSquadForFm27Roles(squad, [], 3).size, 0);
  assert.equal(rankSquadForFm27Roles(squad, batchEntries, 0).size, 0);
});

test('R393: findCanonicalFm27Role resolves all 79 catalog roles exactly and falls back to longest name only when unmatched', async () => {
  const { FM27_ROLES, findCanonicalFm27Role } = await import('./fm27RoleMatcher');

  assert.equal(FM27_ROLES.length, 79);
  for (const role of FM27_ROLES) {
    const exact = findCanonicalFm27Role(role.name, role.phase);
    assert.equal(
      exact?.name,
      role.name,
      `Expected exact match for "${role.name}" (${role.phase}), got "${exact?.name}"`,
    );
    assert.equal(exact?.phase, role.phase);

    const caseInsensitive = findCanonicalFm27Role(`  ${role.name.toUpperCase()}  `, role.phase);
    assert.equal(caseInsensitive?.name, role.name);
  }

  // Longest-name fallback when no exact match exists
  assert.equal(
    findCanonicalFm27Role('Ball-Playing Goalkeeper (Custom)', 'In Possession')?.name,
    'Ball-Playing Goalkeeper',
  );
  assert.equal(
    findCanonicalFm27Role('Wide Centre-Back - Left', 'In Possession')?.name,
    'Wide Centre-Back',
  );
  assert.equal(
    findCanonicalFm27Role('Wide Centre-Back - Right', 'Out of Possession')?.name,
    'Wide Centre-Back',
  );
  assert.equal(
    findCanonicalFm27Role('Inside Full-Back (L)', 'In Possession')?.name,
    'Inside Full-Back',
  );
  assert.equal(findCanonicalFm27Role('', 'In Possession'), undefined);
  assert.equal(findCanonicalFm27Role('Nonexistent Role', 'In Possession'), undefined);
});

test('R393: multi-position roles include natural AMC and DM players across scoring, ranking, and natural role pools while preserving slotContext.positionGroup overrides', async () => {
  const {
    IN_POSSESSION_ROLES,
    getNaturalRolesForPlayer,
    rankSquadForFm27Role,
    scorePlayerForFm27Role,
  } = await import('./fm27RoleMatcher');

  const basePlayer = {
    number: 10,
    apps: '10',
    minutes: 900,
    rating: 7.2,
    goals: 4,
    xG: 3.2,
    xGPer90: 0.32,
    assists: 4,
    xA: 3.1,
    xAPer90: 0.31,
    drbPer90: 1.8,
    prPassesPer90: 5.0,
    hdrPct: 45,
    intPer90: 1.2,
    tckPct: 72,
    personality: 'Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2029-06-30',
    nation: 'ENG',
    wagePw: 900,
    status: 'Starter' as const,
    ipRole: 'Attacking Midfielder',
    oopRole: 'Tracking Attacking Midfielder',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      jumpingReach: 11,
      determination: 14,
      passing: 16,
      finishing: 13,
      tackling: 13,
      firstTouch: 15,
      decisions: 15,
      workRate: 15,
      offTheBall: 15,
      vision: 16,
      technique: 15,
      composure: 14,
      positioning: 14,
      anticipation: 14,
      teamwork: 14,
    },
  };

  const naturalAmc = {
    ...basePlayer,
    id: 'natural-amc',
    name: 'Natural AMC',
    position: 'AM (C)',
    positionRatings: { AMC: 20, MC: 4, DM: 1 },
  };

  const naturalDm = {
    ...basePlayer,
    id: 'natural-dm',
    name: 'Natural DM',
    position: 'DM',
    positionRatings: { DM: 20, MC: 5, AMC: 1 },
  };

  const advancedPlaymaker = IN_POSSESSION_ROLES.find((r) => r.name === 'Advanced Playmaker');
  const channelMidfielder = IN_POSSESSION_ROLES.find((r) => r.name === 'Channel Midfielder');
  const boxToBox = IN_POSSESSION_ROLES.find((r) => r.name === 'Box-to-Box Midfielder');
  assert.ok(advancedPlaymaker && channelMidfielder && boxToBox);

  // Natural AMC matches Advanced Playmaker and Channel Midfielder
  const amcNaturalNames = new Set(
    getNaturalRolesForPlayer(naturalAmc, 'In Possession').map((r) => r.name),
  );
  assert.ok(amcNaturalNames.has('Advanced Playmaker'));
  assert.ok(amcNaturalNames.has('Channel Midfielder'));
  assert.equal(amcNaturalNames.has('Box-to-Box Midfielder'), false);

  const apRanked = rankSquadForFm27Role([naturalAmc, naturalDm], advancedPlaymaker, 5);
  assert.deepEqual(
    apRanked.map((c) => c.player.id),
    ['natural-amc'],
  );
  const cmRanked = rankSquadForFm27Role([naturalAmc, naturalDm], channelMidfielder, 5);
  assert.deepEqual(
    cmRanked.map((c) => c.player.id),
    ['natural-amc'],
  );

  // Natural DM matches Box-to-Box Midfielder
  const dmNaturalNames = new Set(
    getNaturalRolesForPlayer(naturalDm, 'In Possession').map((r) => r.name),
  );
  assert.ok(dmNaturalNames.has('Box-to-Box Midfielder'));
  assert.equal(dmNaturalNames.has('Advanced Playmaker'), false);

  const b2bRanked = rankSquadForFm27Role([naturalAmc, naturalDm], boxToBox, 5);
  assert.deepEqual(
    b2bRanked.map((c) => c.player.id),
    ['natural-dm'],
  );

  // Explicit slotContext.positionGroup override enforces strict per-slot check
  const amcApUnscoped = scorePlayerForFm27Role(naturalAmc, advancedPlaymaker);
  const amcApForcedMcSlot = scorePlayerForFm27Role(naturalAmc, advancedPlaymaker, {
    positionGroup: 'Central Midfielder',
  });
  assert.ok(
    amcApUnscoped !== null &&
      amcApForcedMcSlot !== null &&
      amcApUnscoped >= 70 &&
      amcApForcedMcSlot < 35,
    `Expected unscoped AMC Advanced Playmaker (${amcApUnscoped}) >> MC-slot override (${amcApForcedMcSlot})`,
  );
});

test('R393: inferFm27Roles assigns Midfield Playmaker (not DM-only Deep-Lying Playmaker) to passing central midfielders', () => {
  const inferred = inferFm27Roles('M (C)', {
    passing: 15,
    firstTouch: 13,
    workRate: 11,
    stamina: 11,
  });
  assert.equal(inferred.ipRole, 'Midfield Playmaker');
  assert.equal(inferred.oopRole, 'Screening Central Midfielder');
});

test('R401: doesPlayerMatchRolePositionGroup parses multi-flank, slash-compound, and compact FM positions without false positives', async () => {
  const { doesPlayerMatchRolePositionGroup } = await import('./fm27RoleMatcher');

  // All 12 failing multi-flank and compact cases from the R401 repro
  assert.equal(doesPlayerMatchRolePositionGroup('D (LC)', undefined, 'Centre-Back'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('D (RC)', undefined, 'Centre-Back'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('D (RLC)', undefined, 'Centre-Back'), true);
  assert.equal(
    doesPlayerMatchRolePositionGroup('AM (RLC)', undefined, 'Attacking Midfielder'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('AM (LC)', undefined, 'Attacking Midfielder'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('M/AM (RLC)', undefined, 'Attacking Midfielder'),
    true,
  );
  assert.equal(doesPlayerMatchRolePositionGroup('M (LC)', undefined, 'Central Midfielder'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('M (RC)', undefined, 'Central Midfielder'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('M (RLC)', undefined, 'Central Midfielder'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('M/AM (C)', undefined, 'Central Midfielder'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('LB', undefined, 'Full-Back / Wing-Back'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('RB', undefined, 'Full-Back / Wing-Back'), true);

  // Additional compound & single-position coverage
  assert.equal(doesPlayerMatchRolePositionGroup('D (C)', undefined, 'Centre-Back'), true);
  assert.equal(
    doesPlayerMatchRolePositionGroup('D/WB (RL)', undefined, 'Full-Back / Wing-Back'),
    true,
  );
  assert.equal(doesPlayerMatchRolePositionGroup('M (L)', undefined, 'Wide Midfielder'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('M (R)', undefined, 'Wide Midfielder'), true);
  assert.equal(
    doesPlayerMatchRolePositionGroup('M/AM (C)', undefined, 'Attacking Midfielder'),
    true,
  );
  assert.equal(doesPlayerMatchRolePositionGroup('D (L)', ['D (C)', 'DM'], 'Centre-Back'), true);
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (L)', ['D (C)', 'DM'], 'Defensive Midfielder'),
    true,
  );

  // No false positives on compound or adjacent position strings
  assert.equal(doesPlayerMatchRolePositionGroup('M/AM (C)', undefined, 'Wide Midfielder'), false);
  assert.equal(doesPlayerMatchRolePositionGroup('M/AM (C)', undefined, 'Winger'), false);
  assert.equal(doesPlayerMatchRolePositionGroup('AM (C)', undefined, 'Central Midfielder'), false);
  assert.equal(doesPlayerMatchRolePositionGroup('D/WB (RL)', undefined, 'Centre-Back'), false);
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (C)', undefined, 'Full-Back / Wing-Back'),
    false,
  );
  assert.equal(doesPlayerMatchRolePositionGroup('', undefined, 'Central Midfielder'), false);
});

test('R401: rankSquadForFm27Role includes natural D (LC) defenders when positionRatings is omitted', async () => {
  const { IN_POSSESSION_ROLES, rankSquadForFm27Role } = await import('./fm27RoleMatcher');

  const cbRole = IN_POSSESSION_ROLES.find((r) => r.name === 'Centre-Back');
  assert.ok(cbRole, 'Expected Centre-Back role');

  const multiFlankCb = {
    id: 'cb-dlc',
    number: 4,
    name: 'Left-Sided Stopper',
    position: 'D (LC)',
    apps: '10',
    minutes: 900,
    rating: 7.1,
    goals: 1,
    xG: 0.8,
    xGPer90: 0.08,
    assists: 0,
    xA: 0.3,
    xAPer90: 0.03,
    drbPer90: 0.4,
    prPassesPer90: 3.1,
    hdrPct: 72,
    intPer90: 1.8,
    tckPct: 81,
    personality: 'Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2029-06-30',
    nation: 'BEL',
    wagePw: 800,
    status: 'Starter' as const,
    positionRatings: undefined,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 15,
      determination: 14,
      passing: 12,
      finishing: 6,
      tackling: 15,
      marking: 15,
      positioning: 15,
      firstTouch: 11,
      decisions: 14,
      workRate: 13,
      offTheBall: 8,
    },
    ipRole: 'Centre-Back',
    oopRole: 'Stopping Centre-Back',
    notes: '',
  };

  const ranked = rankSquadForFm27Role([multiFlankCb], cbRole, 5);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].player.id, 'cb-dlc');
  assert.equal(ranked[0].matchedPosition, true);
});

test('R401: inferFm27Roles resolves wide midfielders, multi-flank centre-backs, compact aliases, and respects positionRatings precedence', () => {
  // Wide midfielders M (L) and M (R)
  const mlWinger = inferFm27Roles('M (L)', { finishing: 9 });
  assert.equal(mlWinger.ipRole, 'Winger');
  assert.equal(mlWinger.oopRole, 'Tracking Winger');

  const mrInsideForward = inferFm27Roles('M (R)', { finishing: 13 });
  assert.equal(mrInsideForward.ipRole, 'Inside Forward');
  assert.equal(mrInsideForward.oopRole, 'Tracking Winger');

  // Multi-flank centre-backs preserve Centre-Back natural priority
  for (const pos of ['D (C)', 'D (LC)', 'D (RC)', 'D (RLC)']) {
    const cb = inferFm27Roles(pos, { passing: 9, firstTouch: 9, pace: 10, decisions: 10 });
    assert.equal(cb.ipRole, 'Centre-Back', `Expected Centre-Back IP role for ${pos}`);
    assert.equal(
      cb.oopRole,
      'Stopping Centre-Back',
      `Expected Stopping Centre-Back OOP role for ${pos}`,
    );
  }

  // Compact aliases LB / RB and compound D/WB (RL)
  const lb = inferFm27Roles('LB', { pace: 11, stamina: 11 });
  assert.equal(lb.ipRole, 'Full-Back');
  assert.equal(lb.oopRole, 'Holding Full-Back');

  const rbWb = inferFm27Roles('D/WB (RL)', { pace: 14, stamina: 13 });
  assert.equal(rbWb.ipRole, 'Wing-Back');
  assert.equal(rbWb.oopRole, 'Holding Wing-Back');

  // positionRatings >= 15 still overrides position text
  const ratedWide = inferFm27Roles('D (LC)', { finishing: 9 }, { ML: 20, DC: 12 });
  assert.equal(ratedWide.ipRole, 'Winger');
  assert.equal(ratedWide.oopRole, 'Tracking Winger');
});

test('R401: scorePlayerForFm27Role evaluates goalkeeper status via canonical parsed codes', async () => {
  const { IN_POSSESSION_ROLES, scorePlayerForFm27Role } = await import('./fm27RoleMatcher');
  const gkRole = IN_POSSESSION_ROLES.find((r) => r.name === 'Goalkeeper');
  const cbRole = IN_POSSESSION_ROLES.find((r) => r.name === 'Centre-Back');
  assert.ok(gkRole && cbRole);

  const basePlayer = {
    id: 'gk-canon',
    number: 1,
    name: 'Canonical Keeper',
    position: 'GK (C)',
    apps: '10',
    minutes: 900,
    rating: 7.0,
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
    personality: 'Professional',
    age: 25,
    ability: 3.5,
    potential: 4.0,
    expires: '2029-06-30',
    nation: 'BEL',
    wagePw: 700,
    status: 'Starter' as const,
    positionRatings: undefined,
    attributes: {
      reflexes: 15,
      handling: 15,
      aerialReach: 14,
      commandOfArea: 14,
      positioning: 14,
      decisions: 14,
      passing: 12,
      firstTouch: 11,
      tackling: 14,
      marking: 14,
      jumpingReach: 14,
      pace: 12,
      acceleration: 12,
      stamina: 12,
      determination: 13,
      finishing: 5,
      workRate: 12,
      offTheBall: 8,
    },
    ipRole: 'Goalkeeper',
    oopRole: 'Line-Holding Keeper',
    notes: '',
  };

  const gkInGkRole = scorePlayerForFm27Role(basePlayer, gkRole);
  const plainGkInGkRole = scorePlayerForFm27Role({ ...basePlayer, position: 'GK' }, gkRole);
  const gkInCbRole = scorePlayerForFm27Role(basePlayer, cbRole);
  assert.equal(gkInGkRole, plainGkInGkRole);
  assert.ok(
    gkInGkRole !== null && gkInCbRole !== null && gkInGkRole > gkInCbRole + 30 && gkInCbRole < 30,
    `Expected GK (C) to score much higher as GK (${gkInGkRole}) than CB (${gkInCbRole})`,
  );

  // Non-canonical substring containing "GK" (e.g. "D (C) / GKP") must not be treated as GK
  const nonGkWithSubstring = { ...basePlayer, position: 'D (C) / GKP' };
  const nonGkInCbRole = scorePlayerForFm27Role(nonGkWithSubstring, cbRole);
  const nonGkInGkRole = scorePlayerForFm27Role(nonGkWithSubstring, gkRole);
  assert.ok(
    nonGkInCbRole !== null &&
      nonGkInGkRole !== null &&
      nonGkInCbRole > nonGkInGkRole + 30 &&
      nonGkInGkRole < 30,
    `Expected D (C) / GKP to score as CB (${nonGkInCbRole}) and be penalized as GK (${nonGkInGkRole})`,
  );
});

test('R403: scorePlayerForFm27Role returns null for unencoded players instead of fabricating 50% from missingFallback 9', async () => {
  const { IN_POSSESSION_ROLES, scorePlayerForFm27Role } = await import('./fm27RoleMatcher');
  const mcRole = IN_POSSESSION_ROLES.find((r) => r.positionGroup === 'Central Midfielder');
  assert.ok(mcRole);

  const unencoded = {
    id: 'unencoded-mc',
    number: 0,
    name: 'Unencoded Midfielder',
    position: 'MC',
    apps: '0 (0)',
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
    age: 22,
    ability: 2.5,
    potential: 3.0,
    expires: '--',
    nation: 'ENG',
    wagePw: 0,
    status: 'Rotation' as const,
    attributes: {} as PlayerRecord['attributes'],
    ipRole: '',
    oopRole: '',
    notes: '',
  };

  assert.equal(scorePlayerForFm27Role(unencoded, mcRole), null);
});

test('R470: hoisted precomputed position sets and indexed ratings produce identical outputs across role matcher helpers', () => {
  const samplePlayers: PlayerRecord[] = [
    {
      id: 'hoist-1',
      number: 7,
      name: 'Compound Winger',
      position: 'AM (RL), ST (C)',
      secondaryPositions: ['M (R)'],
      positionRatings: undefined,
      apps: '10',
      minutes: 900,
      rating: 7.1,
      goals: 4,
      xG: 3.5,
      xGPer90: 0.35,
      assists: 3,
      xA: 2.8,
      xAPer90: 0.28,
      drbPer90: 2.4,
      prPassesPer90: 3.1,
      hdrPct: 40,
      intPer90: 0.9,
      tckPct: 68,
      personality: 'Driven',
      age: 23,
      ability: 3.5,
      potential: 4.0,
      expires: '30/6/2029',
      nation: 'ENG',
      wagePw: 5000,
      status: 'Starter',
      attributes: {
        pace: 16,
        acceleration: 16,
        stamina: 14,
        jumpingReach: 10,
        determination: 15,
        passing: 14,
        finishing: 14,
        tackling: 8,
        firstTouch: 15,
        decisions: 14,
        workRate: 14,
        offTheBall: 15,
        dribbling: 16,
        crossing: 14,
        technique: 15,
      },
      ipRole: '',
      oopRole: '',
      notes: '',
    },
    {
      id: 'hoist-2',
      number: 4,
      name: 'Rated Defender',
      position: 'D (C)',
      secondaryPositions: ['DM'],
      positionRatings: { DC: 20, DM: 16, MC: 12 },
      apps: '12',
      minutes: 1080,
      rating: 7.2,
      goals: 1,
      xG: 0.8,
      xGPer90: 0.07,
      assists: 0,
      xA: 0.4,
      xAPer90: 0.03,
      drbPer90: 0.3,
      prPassesPer90: 4.2,
      hdrPct: 78,
      intPer90: 2.5,
      tckPct: 82,
      personality: 'Professional',
      age: 26,
      ability: 4.0,
      potential: 4.0,
      expires: '30/6/2030',
      nation: 'BEL',
      wagePw: 8000,
      status: 'Starter',
      attributes: {
        pace: 13,
        acceleration: 13,
        stamina: 15,
        jumpingReach: 16,
        determination: 16,
        passing: 14,
        finishing: 7,
        tackling: 16,
        firstTouch: 13,
        decisions: 15,
        workRate: 15,
        offTheBall: 10,
        marking: 16,
        positioning: 16,
        heading: 16,
        strength: 16,
      },
      ipRole: 'Ball-Playing Centre-Back',
      oopRole: '',
      notes: '',
    },
  ];

  for (const player of samplePlayers) {
    const indexedPositionRatings = indexPositionRatingsUpper(player.positionRatings);
    const primaryPositionCodes = parseFmPositionSet(player.position);
    const combinedPositionCodes = parseFmPositionSet(
      [player.position, ...(player.secondaryPositions || [])].filter(Boolean).join(', '),
    );

    for (const phase of ['In Possession', 'Out of Possession'] as const) {
      const baseline = getNaturalRolesForPlayer(player, phase);
      const hoisted = getNaturalRolesForPlayer(player, phase, {
        indexedPositionRatings,
        combinedPositionCodes,
      });
      assert.deepEqual(
        hoisted.map((r) => r.name),
        baseline.map((r) => r.name),
      );
    }

    const baseDefaults = resolveNaturalDefaultRoles(player);
    const hoistedDefaults = resolveNaturalDefaultRoles(player, {
      ipNaturalRoles: getNaturalRolesForPlayer(player, 'In Possession'),
      oopNaturalRoles: getNaturalRolesForPlayer(player, 'Out of Possession'),
      indexedPositionRatings,
      primaryPositionCodes,
      combinedPositionCodes,
    });
    assert.deepEqual(hoistedDefaults, baseDefaults);

    for (const role of [...IN_POSSESSION_ROLES, ...OUT_OF_POSSESSION_ROLES]) {
      const baseScore = scorePlayerForFm27Role(player, role);
      const hoistedScore = scorePlayerForFm27Role(player, role, {
        indexedPositionRatings,
        primaryPositionCodes,
        combinedPositionCodes,
      });
      assert.equal(hoistedScore, baseScore, `score mismatch for ${player.id} / ${role.name}`);
      assert.equal(
        doesPlayerMatchRolePositionGroup(
          player.position,
          player.secondaryPositions,
          role.positionGroup,
          combinedPositionCodes,
        ),
        doesPlayerMatchRolePositionGroup(
          player.position,
          player.secondaryPositions,
          role.positionGroup,
        ),
      );
      if (role.positionGroups) {
        assert.equal(
          doesPlayerMatchRolePositionGroups(
            player.position,
            player.secondaryPositions,
            role.positionGroups,
            combinedPositionCodes,
          ),
          doesPlayerMatchRolePositionGroups(
            player.position,
            player.secondaryPositions,
            role.positionGroups,
          ),
        );
      }
    }
  }
});

test('R517: getRoleUiPositionBuckets and isRoleEligibleForPositionGroup map canonical positionGroups for all five multi-position IP roles', () => {
  // Every canonical positionGroups value in the catalog maps to one of the 8 UI buckets
  const uiBuckets = new Set([
    'Goalkeeper',
    'Centre-Back',
    'Full-Back / Wing-Back',
    'Defensive Midfielder',
    'Central Midfielder',
    'Wide Midfielder / Winger',
    'Attacking Midfielder',
    'Striker',
  ]);
  for (const role of [...IN_POSSESSION_ROLES, ...OUT_OF_POSSESSION_ROLES]) {
    const resolvedBuckets = getRoleUiPositionBuckets(role);
    assert.ok(resolvedBuckets.length > 0, `Expected at least one UI bucket for ${role.name}`);
    for (const bucket of resolvedBuckets) {
      assert.ok(uiBuckets.has(bucket), `Unexpected UI bucket "${bucket}" for ${role.name}`);
    }
    for (const group of role.positionGroups ?? []) {
      assert.ok(
        group in CANONICAL_POSITION_GROUP_TO_UI_BUCKET,
        `Missing canonical mapping for "${group}" on ${role.name}`,
      );
    }
  }

  const findIp = (name: string) => {
    const found = IN_POSSESSION_ROLES.find((r) => r.name === name);
    assert.ok(found, `Expected IP role "${name}" in catalog`);
    return found;
  };

  // All five multi-position IP roles spanning two UI position buckets
  const spanningCases: Array<{
    roleName: string;
    eligible: [string, string];
    ineligible: string;
  }> = [
    {
      roleName: 'Advanced Playmaker',
      eligible: ['Attacking Midfielder', 'Central Midfielder'],
      ineligible: 'Defensive Midfielder',
    },
    {
      roleName: 'Channel Midfielder',
      eligible: ['Central Midfielder', 'Attacking Midfielder'],
      ineligible: 'Defensive Midfielder',
    },
    {
      roleName: 'Attacking Midfielder',
      eligible: ['Attacking Midfielder', 'Central Midfielder'],
      ineligible: 'Defensive Midfielder',
    },
    {
      roleName: 'Box-to-Box Midfielder',
      eligible: ['Central Midfielder', 'Defensive Midfielder'],
      ineligible: 'Attacking Midfielder',
    },
    {
      roleName: 'Box-to-Box Playmaker',
      eligible: ['Central Midfielder', 'Defensive Midfielder'],
      ineligible: 'Attacking Midfielder',
    },
  ];

  for (const { roleName, eligible, ineligible } of spanningCases) {
    const role = findIp(roleName);
    assert.deepEqual(
      new Set(getRoleUiPositionBuckets(role)),
      new Set(eligible),
      `${roleName} must resolve to exactly [${eligible.join(', ')}]`,
    );
    for (const bucket of eligible) {
      assert.equal(
        isRoleEligibleForPositionGroup(role, bucket),
        true,
        `${roleName} must be eligible for ${bucket}`,
      );
    }
    assert.equal(
      isRoleEligibleForPositionGroup(role, ineligible),
      false,
      `${roleName} must not be eligible for ${ineligible}`,
    );
  }

  // Deep-Lying Playmaker stays strictly Defensive Midfielder only
  const dlp = findIp('Deep-Lying Playmaker');
  assert.deepEqual(getRoleUiPositionBuckets(dlp), ['Defensive Midfielder']);
  assert.equal(isRoleEligibleForPositionGroup(dlp, 'Defensive Midfielder'), true);
  assert.equal(isRoleEligibleForPositionGroup(dlp, 'Central Midfielder'), false);

  // Case-insensitive / whitespace-trimmed matching & fallback when positionGroups is omitted
  const adHocRole = { positionGroup: 'Central Midfielder' };
  assert.deepEqual(getRoleUiPositionBuckets(adHocRole), ['Central Midfielder']);
  assert.equal(isRoleEligibleForPositionGroup(adHocRole, '  central midfielder  '), true);
  assert.equal(isRoleEligibleForPositionGroup(adHocRole, ''), false);
});

test('R548: isSurplusPlayer detects Surplus status and case-insensitive promisedPlayingTime safely', () => {
  const makeTestPlayer = (overrides: Partial<PlayerRecord> = {}): PlayerRecord => ({
    id: 'surplus-test-1',
    number: 10,
    name: 'Test Player',
    position: 'M (C)',
    age: 26,
    ability: 3.5,
    potential: 3.5,
    wagePw: 1000,
    expires: '2028-06-30',
    nation: 'ENG',
    personality: 'Balanced',
    status: 'Starter',
    ipRole: 'Central Midfielder',
    oopRole: 'Pressing Central Midfielder',
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 1,
    xG: 1,
    xGPer90: 0.1,
    assists: 1,
    xA: 1,
    xAPer90: 0.1,
    drbPer90: 1,
    prPassesPer90: 3,
    hdrPct: 50,
    intPer90: 1,
    tckPct: 70,
    notes: '',
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 12,
      jumpingReach: 12,
      determination: 12,
      passing: 12,
      finishing: 12,
      tackling: 12,
      firstTouch: 12,
      decisions: 12,
      workRate: 12,
      offTheBall: 12,
    },
    ...overrides,
  });

  // Explicit status === 'Surplus'
  assert.equal(isSurplusPlayer(makeTestPlayer({ status: 'Surplus' })), true);

  // Case-insensitive promisedPlayingTime matches
  assert.equal(
    isSurplusPlayer(
      makeTestPlayer({
        status: 'Rotation',
        contractDetails: {
          promisedPlayingTime: 'Surplus to Requirements',
          releaseClauses: [],
          optionalExtensionYears: 0,
          bonuses: {},
          loanWageContributionPct: null,
        },
      }),
    ),
    true,
  );
  assert.equal(
    isSurplusPlayer(
      makeTestPlayer({
        status: 'Starter',
        contractDetails: {
          promisedPlayingTime: 'SURPLUS TO REQUIREMENTS',
          releaseClauses: [],
          optionalExtensionYears: 0,
          bonuses: {},
          loanWageContributionPct: null,
        },
      }),
    ),
    true,
  );

  // Missing contractDetails or empty promisedPlayingTime returns false without throwing
  assert.equal(isSurplusPlayer(makeTestPlayer({ contractDetails: undefined })), false);
  assert.equal(
    isSurplusPlayer(
      makeTestPlayer({
        contractDetails: {
          promisedPlayingTime: '',
          releaseClauses: [],
          optionalExtensionYears: 0,
          bonuses: {},
          loanWageContributionPct: null,
        },
      }),
    ),
    false,
  );

  // Regular non-surplus player
  assert.equal(
    isSurplusPlayer(
      makeTestPlayer({
        status: 'Starter',
        contractDetails: {
          promisedPlayingTime: 'Important Player',
          releaseClauses: [],
          optionalExtensionYears: 0,
          bonuses: {},
          loanWageContributionPct: null,
        },
      }),
    ),
    false,
  );
});

test('R613: treats all-1 positionRatings maps as unpopulated across familiarity, role ranking, and natural roles', async () => {
  const {
    FM27_ROLES,
    getNaturalRolesForPlayer,
    getRolePositionFamiliarity,
    hasPopulatedPositionRatings,
    indexPositionRatingsUpper,
    rankSquadForFm27Role,
  } = await import('./fm27RoleMatcher');

  const makeR613Player = (overrides: Partial<PlayerRecord> = {}): PlayerRecord =>
    ({
      id: 'r613-player',
      number: 9,
      name: 'Natural Striker',
      position: 'ST (C)',
      secondaryPositions: [],
      apps: '10',
      minutes: 900,
      rating: 7.1,
      goals: 5,
      xG: 4.5,
      xGPer90: 0.45,
      assists: 2,
      xA: 1.5,
      xAPer90: 0.15,
      drbPer90: 1.2,
      prPassesPer90: 2.0,
      hdrPct: 50,
      intPer90: 0.5,
      tckPct: 70,
      personality: 'Balanced',
      age: 24,
      ability: 3.5,
      potential: 4.0,
      condition: 95,
      sharpness: 95,
      expires: '2028-06-30',
      nation: 'England',
      wagePw: 5000,
      status: 'Starter',
      attributes: {},
      ipRole: '',
      oopRole: '',
      notes: '',
      ...overrides,
    }) as PlayerRecord;

  const allOneRatings: Record<string, number> = {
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

  assert.equal(hasPopulatedPositionRatings(undefined), false);
  assert.equal(hasPopulatedPositionRatings(null), false);
  assert.equal(hasPopulatedPositionRatings({}), false);
  assert.equal(hasPopulatedPositionRatings(allOneRatings), false);
  assert.equal(hasPopulatedPositionRatings({ DC: Number.NaN, ST: 0 }), false);
  assert.equal(hasPopulatedPositionRatings({ GK: 1, ST: 2 }), true);

  assert.equal(indexPositionRatingsUpper(allOneRatings), null);
  assert.equal(indexPositionRatingsUpper({}), null);

  // Leading 1 entries before a populated >=2 entry must be preserved in the uppercase map
  const mixedIndexed = indexPositionRatingsUpper({ gk: 1, st: 1, dc: 18, mc: 1 });
  assert.ok(mixedIndexed !== null);
  assert.equal(mixedIndexed.get('GK'), 1);
  assert.equal(mixedIndexed.get('ST'), 1);
  assert.equal(mixedIndexed.get('DC'), 18);
  assert.equal(mixedIndexed.get('MC'), 1);

  const makeStriker = (positionRatings?: Record<string, number>): PlayerRecord =>
    makeR613Player({
      id: positionRatings ? 'st-all-ones' : 'st-omitted',
      name: 'Natural Striker',
      position: 'ST (C)',
      secondaryPositions: [],
      positionRatings,
      attributes: {
        finishing: 16,
        offTheBall: 16,
        acceleration: 15,
        pace: 15,
        anticipation: 15,
        composure: 15,
        firstTouch: 14,
        decisions: 14,
        agility: 14,
        balance: 14,
        dribbling: 14,
        workRate: 14,
      },
    });

  const strikerAllOnes = makeStriker(allOneRatings);
  const strikerOmitted = makeStriker(undefined);

  // Familiarity returns null (matching omitted) for all-1 map, but preserves 1 on populated map
  assert.equal(getRolePositionFamiliarity(strikerAllOnes, 'Striker'), null);
  assert.equal(getRolePositionFamiliarity(strikerOmitted, 'Striker'), null);
  assert.equal(
    getRolePositionFamiliarity(
      strikerAllOnes,
      'Striker',
      undefined,
      indexPositionRatingsUpper(allOneRatings),
    ),
    null,
  );
  const populatedCbWithStOne = makeR613Player({
    position: 'D (C)',
    positionRatings: { DC: 20, ST: 1 },
  });
  assert.equal(getRolePositionFamiliarity(populatedCbWithStOne, 'Striker'), 1);
  assert.equal(
    getRolePositionFamiliarity(
      populatedCbWithStOne,
      'Striker',
      undefined,
      indexPositionRatingsUpper(populatedCbWithStOne.positionRatings),
    ),
    1,
  );

  // rankSquadForFm27Role returns the natural striker identically for all-1 and omitted maps
  const poacher = FM27_ROLES.find((r) => r.phase === 'In Possession' && r.name === 'Poacher');
  assert.ok(poacher, 'Expected Poacher role in catalog');

  const rankedAllOnes = rankSquadForFm27Role([strikerAllOnes], poacher, 5);
  const rankedOmitted = rankSquadForFm27Role([strikerOmitted], poacher, 5);
  assert.equal(rankedAllOnes.length, 1);
  assert.equal(rankedOmitted.length, 1);
  assert.equal(rankedAllOnes[0].fitPct, rankedOmitted[0].fitPct);

  // getNaturalRolesForPlayer returns only striker roles (not all 39 IP roles)
  const ipAllOnes = getNaturalRolesForPlayer(strikerAllOnes, 'In Possession').map((r) => r.name);
  const ipOmitted = getNaturalRolesForPlayer(strikerOmitted, 'In Possession').map((r) => r.name);
  assert.deepEqual(ipAllOnes, ipOmitted);
  assert.ok(ipAllOnes.length > 0 && ipAllOnes.length < 10);
  assert.ok(ipAllOnes.includes('Poacher'));
});

test('R613: rankSquadForFm27Role and rankSquadForFm27Roles exclude trialists by default, keep incoming loanees, and honor excludeTrialists: false', async () => {
  const { FM27_ROLES, rankSquadForFm27Role, rankSquadForFm27Roles } =
    await import('./fm27RoleMatcher');

  const poacher = FM27_ROLES.find((r) => r.phase === 'In Possession' && r.name === 'Poacher');
  assert.ok(poacher);

  const makeR613Player = (overrides: Partial<PlayerRecord> = {}): PlayerRecord =>
    ({
      id: 'r613-player',
      number: 9,
      name: 'Player',
      position: 'ST (C)',
      secondaryPositions: [],
      apps: '10',
      minutes: 900,
      rating: 7.1,
      goals: 5,
      xG: 4.5,
      xGPer90: 0.45,
      assists: 2,
      xA: 1.5,
      xAPer90: 0.15,
      drbPer90: 1.2,
      prPassesPer90: 2.0,
      hdrPct: 50,
      intPer90: 0.5,
      tckPct: 70,
      personality: 'Balanced',
      age: 24,
      ability: 3.5,
      potential: 4.0,
      condition: 95,
      sharpness: 95,
      expires: '2028-06-30',
      nation: 'England',
      wagePw: 5000,
      status: 'Starter',
      attributes: {},
      ipRole: '',
      oopRole: '',
      notes: '',
      ...overrides,
    }) as PlayerRecord;

  const trialistStar = makeR613Player({
    id: 'trial-st',
    name: 'Trialist Star',
    position: 'ST (C)',
    onTrial: true,
    onLoan: false,
    positionRatings: { ST: 20 },
    attributes: {
      finishing: 19,
      offTheBall: 19,
      acceleration: 19,
      pace: 19,
      anticipation: 19,
      composure: 19,
    },
  });
  const permPlayer = makeR613Player({
    id: 'perm-st',
    name: 'Perm Player',
    position: 'ST (C)',
    onTrial: false,
    onLoan: false,
    positionRatings: { ST: 20 },
    attributes: {
      finishing: 14,
      offTheBall: 14,
      acceleration: 14,
      pace: 14,
      anticipation: 14,
      composure: 14,
    },
  });
  const incomingLoanee = makeR613Player({
    id: 'loan-st',
    name: 'Incoming Loanee',
    position: 'ST (C)',
    onTrial: false,
    onLoan: true,
    positionRatings: { ST: 20 },
    attributes: {
      finishing: 16,
      offTheBall: 16,
      acceleration: 16,
      pace: 16,
      anticipation: 16,
      composure: 16,
    },
  });

  const squad = [trialistStar, permPlayer, incomingLoanee];

  const defaultRanked = rankSquadForFm27Role(squad, poacher, 5);
  assert.deepEqual(
    defaultRanked.map((c) => c.player.name),
    ['Incoming Loanee', 'Perm Player'],
  );

  const optInRanked = rankSquadForFm27Role(squad, poacher, 5, undefined, {
    excludeTrialists: false,
  });
  assert.deepEqual(
    optInRanked.map((c) => c.player.name),
    ['Trialist Star', 'Incoming Loanee', 'Perm Player'],
  );

  const batchDefault = rankSquadForFm27Roles(squad, [{ id: 'poacher', role: poacher }], 5);
  assert.deepEqual(
    batchDefault.get('poacher')?.map((c) => c.player.name),
    ['Incoming Loanee', 'Perm Player'],
  );

  const batchOptIn = rankSquadForFm27Roles(squad, [{ id: 'poacher', role: poacher }], 5, {
    excludeTrialists: false,
  });
  assert.deepEqual(
    batchOptIn.get('poacher')?.map((c) => c.player.name),
    ['Trialist Star', 'Incoming Loanee', 'Perm Player'],
  );
});

test('R660: merges case-variant/padded positionRatings with Math.max and aligns strict Wing-back and Wide attack groups', async () => {
  const {
    FM27_ROLES,
    doesPlayerMatchRolePositionGroup,
    getRolePositionFamiliarity,
    indexPositionRatingsUpper,
    scorePlayerForFm27Role,
  } = await import('./fm27RoleMatcher');

  const makeR660Player = (overrides: Partial<PlayerRecord> = {}): PlayerRecord =>
    ({
      id: 'r660-player',
      number: 3,
      name: 'Wide Specialist',
      position: 'D (L)',
      secondaryPositions: [],
      apps: '10',
      minutes: 900,
      rating: 7.1,
      goals: 1,
      xG: 0.8,
      xGPer90: 0.08,
      assists: 3,
      xA: 2.2,
      xAPer90: 0.22,
      drbPer90: 1.5,
      prPassesPer90: 3.0,
      hdrPct: 50,
      intPer90: 1.5,
      tckPct: 75,
      personality: 'Balanced',
      age: 24,
      ability: 3.5,
      potential: 4.0,
      condition: 95,
      sharpness: 95,
      expires: '2028-06-30',
      nation: 'England',
      wagePw: 5000,
      status: 'Starter',
      attributes: {},
      ipRole: '',
      oopRole: '',
      notes: '',
      ...overrides,
    }) as PlayerRecord;

  // Duplicate case-variant keys retain Math.max; whitespace-padded keys are trimmed
  const dupIndexed = indexPositionRatingsUpper({ DL: 20, dl: 1 });
  assert.ok(dupIndexed !== null);
  assert.equal(dupIndexed.get('DL'), 20);
  const paddedIndexed = indexPositionRatingsUpper({ ' DL ': 20, MC: 10 });
  assert.ok(paddedIndexed !== null);
  assert.equal(paddedIndexed.get('DL'), 20);
  assert.equal(paddedIndexed.get('MC'), 10);

  const dupPlayer = makeR660Player({ position: 'D (L)', positionRatings: { DL: 20, dl: 1 } });
  const paddedPlayer = makeR660Player({
    position: 'D (L)',
    positionRatings: { ' DL ': 20, MC: 10 },
  });
  assert.equal(getRolePositionFamiliarity(dupPlayer, 'Full-back'), 20);
  assert.equal(getRolePositionFamiliarity(dupPlayer, 'Full-back', 'L', dupIndexed), 20);
  assert.equal(getRolePositionFamiliarity(paddedPlayer, 'Full-back'), 20);
  assert.equal(getRolePositionFamiliarity(paddedPlayer, 'Full-back', 'L', paddedIndexed), 20);

  // Strict Wing-back maps only to WBL/WBR; pure DL must not receive high familiarity for Advanced Wing-Back
  const pureDl = makeR660Player({
    id: 'pure-dl',
    position: 'D (L)',
    positionRatings: { DL: 20, WBL: 1, WBR: 1 },
    attributes: {
      pace: 16,
      acceleration: 16,
      stamina: 16,
      crossing: 15,
      dribbling: 15,
      offTheBall: 15,
      workRate: 15,
      passing: 14,
      decisions: 14,
      tackling: 14,
    },
  });
  assert.equal(doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Wing-back'), false);
  assert.equal(doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Full-back'), true);
  assert.equal(doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Full-Back / Wing-Back'), true);
  assert.equal(getRolePositionFamiliarity(pureDl, 'Wing-back'), 1);
  assert.equal(getRolePositionFamiliarity(pureDl, 'Wing-back', 'L'), 1);
  assert.equal(getRolePositionFamiliarity(pureDl, 'Full-Back / Wing-Back', 'L'), 20);

  const awbRole = FM27_ROLES.find((r) => r.name === 'Advanced Wing-Back');
  assert.ok(awbRole, 'Expected Advanced Wing-Back in catalog');
  const dlAwbScore = scorePlayerForFm27Role(pureDl, awbRole);
  assert.ok(
    dlAwbScore !== null && dlAwbScore < 60,
    `Expected low AWB score for pure DL, got ${dlAwbScore}`,
  );

  // Strict Wide attack maps only to AML/AMR; pure ML must not receive high familiarity for Inside Forward
  const pureMl = makeR660Player({
    id: 'pure-ml',
    position: 'M (L)',
    positionRatings: { ML: 20, AML: 1, AMR: 1 },
    attributes: {
      pace: 16,
      acceleration: 16,
      dribbling: 16,
      finishing: 15,
      offTheBall: 16,
      firstTouch: 15,
      technique: 15,
      agility: 15,
      composure: 14,
      passing: 14,
    },
  });
  assert.equal(doesPlayerMatchRolePositionGroup('M (L)', undefined, 'Wide attack'), false);
  assert.equal(doesPlayerMatchRolePositionGroup('M (L)', undefined, 'Wide midfield'), true);
  assert.equal(
    doesPlayerMatchRolePositionGroup('M (L)', undefined, 'Wide Midfielder / Winger'),
    true,
  );
  assert.equal(getRolePositionFamiliarity(pureMl, 'Wide attack'), 1);
  assert.equal(getRolePositionFamiliarity(pureMl, 'Wide attack', 'L'), 1);
  assert.equal(getRolePositionFamiliarity(pureMl, 'Wide Midfielder / Winger', 'L'), 20);

  const ifRole = FM27_ROLES.find((r) => r.name === 'Inside Forward');
  assert.ok(ifRole, 'Expected Inside Forward in catalog');
  const mlIfScore = scorePlayerForFm27Role(pureMl, ifRole);
  assert.ok(
    mlIfScore !== null && mlIfScore < 60,
    `Expected low IF score for pure ML, got ${mlIfScore}`,
  );
});

test('R738: doesPlayerMatchRolePositionGroup(s) and scorePlayerForFm27Role enforce flank in text fallback when positionRatings is absent', async () => {
  const { FM27_ROLES } = await import('./fm27RoleMatcher');
  // Flank-specific checks across all wide position groups
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Full-Back', undefined, 'L'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Full-Back', undefined, 'R'),
    false,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Full-Back / Wing-Back', undefined, 'L'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Full-Back / Wing-Back', undefined, 'R'),
    false,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('WB (R)', undefined, 'Wing-Back', undefined, 'R'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('WB (R)', undefined, 'Wing-Back', undefined, 'L'),
    false,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('AM (R)', undefined, 'Winger', undefined, 'R'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('AM (R)', undefined, 'Winger', undefined, 'L'),
    false,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('M (L)', undefined, 'Wide Midfielder', undefined, 'L'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('M (L)', undefined, 'Wide Midfielder', undefined, 'R'),
    false,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup(
      'AM (R)',
      undefined,
      'Wide Midfielder / Winger',
      undefined,
      'R',
    ),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup(
      'AM (R)',
      undefined,
      'Wide Midfielder / Winger',
      undefined,
      'L',
    ),
    false,
  );

  // Dual-flank players match both L and R; omitted or 'C' flank remains flank-agnostic
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (RL)', undefined, 'Full-Back', undefined, 'L'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (RL)', undefined, 'Full-Back', undefined, 'R'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('AM (RL)', undefined, 'Winger', undefined, 'L'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroup('AM (RL)', undefined, 'Winger', undefined, 'R'),
    true,
  );
  assert.equal(doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Full-Back'), true);
  assert.equal(
    doesPlayerMatchRolePositionGroup('D (L)', undefined, 'Full-Back', undefined, 'C'),
    true,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroups('D (L)', undefined, ['Full-Back'], undefined, 'R'),
    false,
  );
  assert.equal(
    doesPlayerMatchRolePositionGroups('D (L)', undefined, ['Full-Back'], undefined, 'L'),
    true,
  );

  const makeNoRatingsPlayer = (id: string, position: string): PlayerRecord => ({
    id,
    number: 3,
    name: id,
    age: 24,
    position,
    nation: 'England',
    personality: 'Balanced',
    ipRole: 'Full-Back',
    oopRole: 'Full-Back',
    ability: 3.5,
    potential: 4.0,
    wagePw: 15_000,
    expires: '30/06/2029',
    status: 'Starter',
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 1,
    xG: 0.8,
    xGPer90: 0.08,
    assists: 3,
    xA: 2.2,
    xAPer90: 0.22,
    drbPer90: 1.5,
    prPassesPer90: 4.0,
    hdrPct: 55,
    tckPct: 75,
    intPer90: 1.4,
    notes: '',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      workRate: 15,
      tackling: 15,
      marking: 14,
      positioning: 14,
      anticipation: 14,
      concentration: 14,
      crossing: 15,
      dribbling: 15,
      passing: 14,
      firstTouch: 14,
      technique: 14,
      offTheBall: 15,
      decisions: 14,
      agility: 15,
      finishing: 14,
    },
  });

  const fbRole = FM27_ROLES.find((r) => r.name === 'Full-Back' && r.phase === 'In Possession');
  assert.ok(fbRole, 'Expected In Possession Full-Back role');
  const pureLeftBack = makeNoRatingsPlayer('pure-lb-no-ratings', 'D (L)');
  const lbAtLeft = scorePlayerForFm27Role(pureLeftBack, fbRole, {
    positionGroup: 'Full-Back',
    flank: 'L',
  });
  const lbAtRight = scorePlayerForFm27Role(pureLeftBack, fbRole, {
    positionGroup: 'Full-Back',
    flank: 'R',
  });
  assert.ok(
    lbAtLeft !== null && lbAtLeft >= 75,
    `Expected natural LB score >= 75, got ${lbAtLeft}`,
  );
  assert.ok(
    lbAtRight !== null && lbAtRight <= 35,
    `Expected penalized RB score <= 35 for pure D (L), got ${lbAtRight}`,
  );
  assert.ok(lbAtLeft - lbAtRight >= 45);

  const wingerRole = FM27_ROLES.find((r) => r.name === 'Winger' && r.phase === 'In Possession');
  assert.ok(wingerRole, 'Expected In Possession Winger role');
  const pureRightWinger = makeNoRatingsPlayer('pure-rw-no-ratings', 'AM (R)');
  const rwAtRight = scorePlayerForFm27Role(pureRightWinger, wingerRole, {
    positionGroup: 'Winger',
    flank: 'R',
  });
  const rwAtLeft = scorePlayerForFm27Role(pureRightWinger, wingerRole, {
    positionGroup: 'Winger',
    flank: 'L',
  });
  assert.ok(
    rwAtRight !== null && rwAtRight >= 75,
    `Expected natural RW score >= 75, got ${rwAtRight}`,
  );
  assert.ok(
    rwAtLeft !== null && rwAtLeft <= 35,
    `Expected penalized LW score <= 35 for pure AM (R), got ${rwAtLeft}`,
  );
});

test('R782: resolveNaturalDefaultRoles respects precomputed.customRoleWeights and preserves saved natural roles', () => {
  const striker: PlayerRecord = {
    id: 'r782-striker',
    number: 9,
    name: 'Custom Weight Striker',
    age: 24,
    position: 'ST (C)',
    positionRatings: { ST: 20 },
    nation: 'BEL',
    personality: 'Professional',
    ipRole: '',
    oopRole: '',
    ability: 3.5,
    potential: 4.0,
    wagePw: 5000,
    expires: '2029-06-30',
    status: 'Starter',
    apps: '10',
    minutes: 900,
    rating: 7.1,
    goals: 6,
    xG: 5.2,
    xGPer90: 0.52,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.2,
    prPassesPer90: 2.0,
    hdrPct: 60,
    tckPct: 50,
    intPer90: 0.4,
    notes: '',
    attributes: {
      finishing: 18,
      pace: 18,
      acceleration: 18,
      offTheBall: 18,
      composure: 16,
      dribbling: 15,
      firstTouch: 15,
      jumpingReach: 20,
      strength: 20,
      heading: 19,
      balance: 19,
      bravery: 19,
      passing: 9,
      vision: 9,
      technique: 10,
      workRate: 19,
      stamina: 19,
      aggression: 19,
      tackling: 16,
      anticipation: 14,
      decisions: 13,
      teamwork: 18,
    },
  };

  const baselineDefaults = resolveNaturalDefaultRoles(striker);
  const customRoleWeights = {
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
      pace: 0,
      acceleration: 0,
      tackling: 0,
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

  const weightedDefaults = resolveNaturalDefaultRoles(striker, { customRoleWeights });
  assert.notEqual(baselineDefaults.ipRole, 'Deep-Lying Forward');
  assert.notEqual(baselineDefaults.oopRole, 'Splitting Outlet Centre Forward');
  assert.equal(weightedDefaults.ipRole, 'Deep-Lying Forward');
  assert.equal(weightedDefaults.oopRole, 'Splitting Outlet Centre Forward');

  const withSavedRoles: PlayerRecord = {
    ...striker,
    ipRole: 'Poacher',
    oopRole: 'Tracking Centre Forward',
  };
  const preservedDefaults = resolveNaturalDefaultRoles(withSavedRoles, { customRoleWeights });
  assert.equal(preservedDefaults.ipRole, 'Poacher');
  assert.equal(preservedDefaults.oopRole, 'Tracking Centre Forward');
});
