import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inferFm27Roles,
  IP_ROLE_NAMES,
  OOP_ROLE_NAMES,
  IN_POSSESSION_ROLES,
  OUT_OF_POSSESSION_ROLES,
} from './fm27RoleMatcher';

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

  const forbiddenRetired = ['Defend', 'Support', 'Attack', 'Mezzala', 'Enganche', 'Trequartista'];

  for (const pos of positionsToTest) {
    const roles = inferFm27Roles(pos);

    assert.ok(
      IP_ROLE_NAMES.has(roles.ipRole),
      `IP role "${roles.ipRole}" for ${pos} must be an authentic FM27 IP role`,
    );
    assert.ok(
      OOP_ROLE_NAMES.has(roles.oopRole),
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
    amcScoreInMc < 35 && mcScoreInMc > amcScoreInMc + 35,
    `Expected unnatural MC (2/20) score (${amcScoreInMc}) to be heavily penalized vs natural MC (${mcScoreInMc})`,
  );

  const ranked = rankSquadForFm27Role([amcOnlyPlayer, naturalMcPlayer], mcRole, 5);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].player.id, 'p-mc');

  const defaults = resolveNaturalDefaultRoles(amcOnlyPlayer);
  const resolvedIp = IN_POSSESSION_ROLES.find((r) => r.name === defaults.ipRole);
  const resolvedOop = OUT_OF_POSSESSION_ROLES.find((r) => r.name === defaults.oopRole);
  assert.equal(resolvedIp?.positionGroup, 'Attacking Midfielder');
  assert.equal(resolvedOop?.positionGroup, 'Attacking Midfielder');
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
        positionGroup: role.positionGroup,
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
  assert.equal(scorePlayerForFm27Role(player, emptyRole), 50);

  const customRole = {
    positionGroup: 'Central Midfielder',
    name: 'Custom Role',
    phase: 'In Possession' as const,
    priorities: { passing: 'primary', unknown_attr_key: 'secondary' },
  };
  const customScore = scorePlayerForFm27Role(player, customRole);
  assert.ok(customScore >= 1 && customScore <= 99);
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
  assert.ok(touchlineScore !== null && touchlineScore.overall !== null);
  assert.ok(
    Math.abs(matcherScore - touchlineScore.overall) <= 15,
    `Expected Line-Holding Keeper parity within 15 pts, got matcher=${matcherScore} vs touchline=${touchlineScore.overall}`,
  );
  assert.ok(matcherScore < 65, `Expected positioning-only GK to be penalized, got ${matcherScore}`);

  // Verify Sweeper Keeper also aligns across engines
  const skMatcher = scorePlayerForFm27Role(positioningOnlyGk, sweeperRole);
  const skTouchline = scoreTouchlineRole(sweeperTouchline, positioningOnlyGk);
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
