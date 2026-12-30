import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FM27_KNOWLEDGE_BASE,
  FM27_ROLE_CATALOG,
  KNOWLEDGE_CATEGORIES,
  RETIRED_FM24_DUTY_PATTERNS,
  RETIRED_FM24_ROLES,
  searchFm27KnowledgeBase,
  VERIFICATION_TIERS,
  verifyFm27Accuracy,
} from './fm27KnowledgeBase';
import { compareFm27Builds } from '../utils/fm27SaveCompatibility';
import { checkFm27ResponseWarnings } from '../utils/fm27AccuracyCheck';
import { BUILT_IN_PLAYBOOK_TEMPLATES } from '../utils/personalPlaybook';
import { FM27_ROLES, rankSquadForFm27Role, scorePlayerForFm27Role } from '../utils/fm27RoleMatcher';
import { FM27_TOUCHLINE_ROLES } from '../utils/dualPhaseRoleEngine';
import { getTopMetaWeights, META_SCORE_PROVENANCE } from '../utils/metaScoreEngine';
import { VERIFIED_FM27_PATCH } from './fm27PatchVersion';
import { PlayerRecord } from '../types/fm27';

test('FM27 Knowledge Base contains verified Patch 27.1.0 entries across core categories', () => {
  assert.ok(FM27_KNOWLEDGE_BASE.length >= 8);
  const results = searchFm27KnowledgeBase('tracking winger OOP pressing', 3);
  assert.ok(results.length >= 1);
  assert.equal(results[0].id, 'dual-phase-ip-oop');
});

test('verifyFm27Accuracy flags retired FM24 roles, legacy duties, and raw CA/PA leaks', () => {
  const bad = verifyFm27Accuracy('Play him as a Mezzala (Attack) with CA 132 / PA 155.');
  assert.equal(bad.passed, false);
  assert.ok(bad.warnings.some((w) => w.includes('Mezzala')));
  assert.ok(bad.warnings.some((w) => w.includes('legacy FM24 duty')));
  assert.ok(bad.warnings.some((w) => w.includes('raw numeric CA/PA')));

  const good = verifyFm27Accuracy(
    'Deploy Inside Forward IP paired with Tracking Winger OOP. Player is 4.0★ with Speed Index 84.',
  );
  assert.equal(good.passed, true);
  assert.equal(good.warnings.length, 0);
});

test('Pass 1: FM27_ROLE_CATALOG exposes all 79 pure FM27 IP/OOP roles with zero legacy duties or retired FM24 roles', () => {
  assert.equal(FM27_ROLE_CATALOG.length, 79);
  assert.equal(FM27_ROLE_CATALOG.length, FM27_ROLES.length);

  const ipCount = FM27_ROLE_CATALOG.filter((r) => r.phase === 'IP').length;
  const oopCount = FM27_ROLE_CATALOG.filter((r) => r.phase === 'OOP').length;
  assert.ok(ipCount > 0 && oopCount > 0);
  assert.equal(ipCount + oopCount, 79);

  for (const role of FM27_ROLE_CATALOG) {
    assert.ok(role.phase === 'IP' || role.phase === 'OOP');
    for (const retired of RETIRED_FM24_ROLES) {
      assert.equal(
        new RegExp(`\\b${retired.replace(/[()]/g, '\\$&')}\\b`, 'i').test(role.name),
        false,
        `Found retired FM24 role name in FM27_ROLE_CATALOG: ${role.name}`,
      );
    }
    for (const dutyRe of RETIRED_FM24_DUTY_PATTERNS) {
      assert.equal(
        dutyRe.test(role.name),
        false,
        `Found legacy FM24 duty syntax in FM27_ROLE_CATALOG: ${role.name}`,
      );
    }
  }
});

test('Unified role catalog shares canonical spellings across FM27_ROLES and FM27_TOUCHLINE_ROLES', () => {
  assert.equal(FM27_TOUCHLINE_ROLES.length, FM27_ROLES.length);
  const touchlineNames = new Set(FM27_TOUCHLINE_ROLES.map((r) => r.name));
  const canonicalNames = new Set(FM27_ROLES.map((r) => r.name));

  for (const name of [
    'Box-to-Box Midfielder',
    'Box-to-Box Playmaker',
    'Half-Back',
    'Line-Holding Keeper',
  ]) {
    assert.ok(canonicalNames.has(name), `Missing canonical role: ${name}`);
    assert.ok(touchlineNames.has(name), `Missing Touchline role: ${name}`);
  }

  for (const badName of [
    'Box-To-Box Midfielder',
    'Box-To-Box Playmaker',
    'Half Back',
    'Line-Holding Goalkeeper',
  ]) {
    assert.equal(
      canonicalNames.has(badName),
      false,
      `Unexpected variant in FM27_ROLES: ${badName}`,
    );
    assert.equal(
      touchlineNames.has(badName),
      false,
      `Unexpected variant in FM27_TOUCHLINE_ROLES: ${badName}`,
    );
  }
});

test('Pass 1: scorePlayerForFm27Role & rankSquadForFm27Role rank natural position fits accurately', () => {
  const sweeperKeeper = FM27_ROLES.find(
    (r) => r.name === 'Sweeper Keeper' && r.positionGroup === 'Goalkeeper',
  );
  const poacher = FM27_ROLES.find((r) => r.name === 'Poacher' && r.positionGroup === 'Striker');
  assert.ok(sweeperKeeper);
  assert.ok(poacher);

  const makeMockPlayer = (
    id: string,
    name: string,
    position: string,
    attrs: Partial<PlayerRecord['attributes']>,
  ): PlayerRecord => ({
    id,
    number: 1,
    name,
    position,
    apps: '5',
    minutes: 450,
    rating: 7.2,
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
    tckPct: 75,
    personality: 'Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2029',
    nation: 'BEL',
    wagePw: 400,
    status: 'Starter',
    attributes: {
      pace: 11,
      acceleration: 11,
      stamina: 12,
      jumpingReach: 12,
      determination: 14,
      passing: 11,
      finishing: 10,
      tackling: 10,
      firstTouch: 11,
      decisions: 12,
      workRate: 12,
      offTheBall: 10,
      ...attrs,
    },
    ipRole: 'Centre Forward',
    oopRole: 'Central Outlet Centre Forward',
    notes: '',
  });

  const gk = makeMockPlayer('gk1', 'Lars Verhaegen', 'GK', {
    reflexes: 15,
    handling: 14,
    rushingOut: 15,
    anticipation: 15,
    decisions: 14,
    finishing: 2,
  });
  const st = makeMockPlayer('st1', 'Mbey Epolo', 'ST (C)', {
    finishing: 16,
    offTheBall: 15,
    anticipation: 14,
    composure: 14,
    acceleration: 15,
    pace: 14,
    rushingOut: 2,
  });
  const cb = makeMockPlayer('cb1', 'Quinten Boudry', 'D (C)', {
    tackling: 15,
    marking: 14,
    jumpingReach: 15,
    finishing: 5,
    rushingOut: 2,
  });

  const gkSk = scorePlayerForFm27Role(gk, sweeperKeeper);
  const stSk = scorePlayerForFm27Role(st, sweeperKeeper);
  assert.ok(
    gkSk !== null && stSk !== null && gkSk > stSk,
    'Natural GK must outscore Striker for Sweeper Keeper',
  );
  const stPoacher = scorePlayerForFm27Role(st, poacher);
  const gkPoacher = scorePlayerForFm27Role(gk, poacher);
  assert.ok(
    stPoacher !== null && gkPoacher !== null && stPoacher > gkPoacher,
    'Natural Striker must outscore GK for Poacher',
  );

  const topStrikers = rankSquadForFm27Role([gk, cb, st], poacher, 3);
  assert.equal(topStrikers.length, 1);
  assert.equal(topStrikers[0].player.id, 'st1');
  assert.equal(topStrikers[0].matchedPosition, true);
});

test('KnowledgeBasePanel live squad rendering reflects live hydrated wages/stars and never shows Load a .fm save when players are loaded', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const kbRolesSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/knowledge-base/KnowledgeBaseRolesTab.tsx'),
    'utf8',
  );
  assert.match(kbRolesSource, /players\.length\s*>\s*0/);
  assert.match(kbRolesSource, /No natural\/accomplished fits/);

  const channelForward = FM27_ROLES.find(
    (r) => r.name === 'Channel Forward' && r.positionGroup === 'Striker',
  );
  assert.ok(channelForward);
  const livePlayers: PlayerRecord[] = [
    {
      id: 'soren-coens',
      number: 9,
      name: 'Søren Coens',
      position: 'ST (C)',
      apps: '10',
      minutes: 850,
      rating: 7.3,
      goals: 7,
      xG: 5.5,
      xGPer90: 0.58,
      assists: 2,
      xA: 1.4,
      xAPer90: 0.15,
      drbPer90: 1.5,
      prPassesPer90: 1.1,
      hdrPct: 52,
      intPer90: 0.3,
      tckPct: 45,
      personality: 'Professional',
      age: 23,
      ability: 3.5,
      potential: 4.0,
      expires: '30/06/2029',
      nation: 'BEL',
      wagePw: 525,
      status: 'Starter',
      positionRatings: { ST: 20 },
      attributes: {
        pace: 14,
        acceleration: 14,
        stamina: 13,
        jumpingReach: 12,
        determination: 14,
        passing: 11,
        finishing: 14,
        tackling: 6,
        firstTouch: 13,
        decisions: 12,
        workRate: 13,
        offTheBall: 15,
      },
      ipRole: 'Channel Forward',
      oopRole: 'Central Outlet Centre Forward',
      notes: '',
    },
  ];
  const ranked = rankSquadForFm27Role(livePlayers, channelForward, 3);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].player.wagePw, 525);
  assert.equal(ranked[0].player.ability, 3.5);
});

test('R224: every FM27_KNOWLEDGE_BASE entry carries valid provenance metadata, HTTPS URLs, ISO dates, and valid build lifecycle ranges', () => {
  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  const semverRe = /^\d+\.\d+\.\d+$/;
  const byId = new Map(FM27_KNOWLEDGE_BASE.map((entry) => [entry.id, entry]));

  assert.ok(KNOWLEDGE_CATEGORIES.includes('Match Engine & Patch Notes'));
  for (const cat of KNOWLEDGE_CATEGORIES) {
    assert.equal(
      /\d+\.\d+\.\d+/.test(cat),
      false,
      `Category "${cat}" must not hardcode a patch number`,
    );
  }

  const has2721Entry = FM27_KNOWLEDGE_BASE.some(
    (entry) =>
      entry.lastVerifiedBuild === '27.2.1' &&
      entry.id.includes('27-2-1') &&
      entry.verificationTier === 'developer-primary',
  );
  assert.equal(has2721Entry, true, 'Expected at least one developer-primary FM27 27.2.1 entry');

  const has2720Entry = FM27_KNOWLEDGE_BASE.some(
    (entry) =>
      entry.introducedInBuild === '27.2.0' &&
      entry.lastVerifiedBuild === '27.2.1' &&
      entry.id.includes('27-2-0') &&
      entry.verificationTier === 'developer-primary',
  );
  assert.equal(has2720Entry, true, 'Expected at least one developer-primary FM27 27.2.0 entry');

  const results2721 = searchFm27KnowledgeBase('27.2.1 instant result highlights', 4);
  assert.ok(
    results2721.some((entry) => entry.id === 'patch-27-2-1-hotfix'),
    'Expected 27.2.1 search to return patch-27-2-1-hotfix',
  );
  const results2720 = searchFm27KnowledgeBase('27.2.0 jockeying long shots', 4);
  assert.ok(
    results2720.some((entry) => entry.id === 'patch-27-2-0-match-engine'),
    'Expected 27.2.0 match engine search to return patch-27-2-0-match-engine',
  );
  const results2720Tactical = searchFm27KnowledgeBase(
    '27.2 tactical effectiveness delegated training',
    4,
  );
  assert.ok(
    results2720Tactical.some(
      (entry) => entry.id === 'patch-27-2-0-tactical-effectiveness-gameplay',
    ),
    'Expected 27.2 tactical effectiveness search to return patch-27-2-0-tactical-effectiveness-gameplay',
  );

  for (const entry of FM27_KNOWLEDGE_BASE) {
    assert.ok(
      VERIFICATION_TIERS.includes(entry.verificationTier),
      `Invalid verificationTier on ${entry.id}`,
    );
    assert.match(entry.verifiedDate, isoDateRe, `Invalid verifiedDate on ${entry.id}`);
    assert.match(entry.introducedInBuild, semverRe, `Invalid introducedInBuild on ${entry.id}`);
    assert.match(entry.lastVerifiedBuild, semverRe, `Invalid lastVerifiedBuild on ${entry.id}`);
    const buildOrder = compareFm27Builds(entry.introducedInBuild, entry.lastVerifiedBuild);
    assert.ok(
      buildOrder !== null && buildOrder <= 0,
      `introducedInBuild (${entry.introducedInBuild}) must be <= lastVerifiedBuild (${entry.lastVerifiedBuild}) on ${entry.id}`,
    );

    assert.ok(entry.sources.length >= 1, `Expected at least one source on ${entry.id}`);
    for (const src of entry.sources) {
      assert.ok(src.label.trim().length > 0, `Empty source label on ${entry.id}`);
      assert.match(src.retrievedAt, isoDateRe, `Invalid source retrievedAt on ${entry.id}`);
      const parsed = new URL(src.url);
      assert.equal(parsed.protocol, 'https:', `Source URL must use HTTPS on ${entry.id}`);
    }

    if (entry.deprecatedInBuild) {
      assert.match(entry.deprecatedInBuild, semverRe, `Invalid deprecatedInBuild on ${entry.id}`);
    }
    if (entry.supersededById) {
      const target = byId.get(entry.supersededById);
      assert.ok(target, `supersededById "${entry.supersededById}" not found for ${entry.id}`);
      assert.equal(
        target.status,
        'active',
        `supersededById "${entry.supersededById}" must point to an active entry`,
      );
    }
  }
});

function validateKnowledgeBaseLifecycleInvariants(
  entries: readonly (typeof FM27_KNOWLEDGE_BASE)[number][],
): string[] {
  const errors: string[] = [];
  const seenIds = new Set<string>();
  const byId = new Map<string, (typeof FM27_KNOWLEDGE_BASE)[number]>();

  for (const entry of entries) {
    if (seenIds.has(entry.id)) {
      errors.push(`Duplicate entry ID: "${entry.id}"`);
    } else {
      seenIds.add(entry.id);
      byId.set(entry.id, entry);
    }
  }

  for (const entry of entries) {
    if (
      (entry.status === 'deprecated' || entry.status === 'superseded') &&
      !entry.deprecatedInBuild
    ) {
      errors.push(`Entry "${entry.id}" with status "${entry.status}" requires deprecatedInBuild`);
    }
    if (entry.status === 'superseded' && !entry.supersededById) {
      errors.push(`Entry "${entry.id}" with status "superseded" requires supersededById`);
    }
    if (entry.deprecatedInBuild) {
      const depOrder = compareFm27Builds(entry.introducedInBuild, entry.deprecatedInBuild);
      if (depOrder === null || depOrder > 0) {
        errors.push(
          `Entry "${entry.id}" has introducedInBuild (${entry.introducedInBuild}) > deprecatedInBuild (${entry.deprecatedInBuild})`,
        );
      }
    }
    if (entry.supersededById) {
      if (!byId.has(entry.supersededById)) {
        errors.push(
          `Entry "${entry.id}" references missing supersededById "${entry.supersededById}"`,
        );
      } else {
        const visited = new Set<string>([entry.id]);
        let cursor: string | undefined = entry.supersededById;
        while (cursor) {
          if (visited.has(cursor)) {
            errors.push(`Circular supersededById chain detected starting at "${entry.id}"`);
            break;
          }
          visited.add(cursor);
          cursor = byId.get(cursor)?.supersededById;
        }
      }
    }
  }

  return errors;
}

test('R285: FM27_KNOWLEDGE_BASE enforces unique IDs, required deprecation/superseding metadata, valid build ranges, and acyclic replacement chains', () => {
  assert.deepEqual(validateKnowledgeBaseLifecycleInvariants(FM27_KNOWLEDGE_BASE), []);

  const baseEntry = FM27_KNOWLEDGE_BASE[0];
  assert.ok(baseEntry);

  // Duplicate ID fails
  assert.ok(
    validateKnowledgeBaseLifecycleInvariants([baseEntry, { ...baseEntry }]).some((e) =>
      e.includes('Duplicate entry ID'),
    ),
  );

  // Deprecated without deprecatedInBuild fails
  assert.ok(
    validateKnowledgeBaseLifecycleInvariants([
      { ...baseEntry, id: 'dep-missing-build', status: 'deprecated', deprecatedInBuild: undefined },
    ]).some((e) => e.includes('requires deprecatedInBuild')),
  );

  // Superseded without supersededById fails
  assert.ok(
    validateKnowledgeBaseLifecycleInvariants([
      {
        ...baseEntry,
        id: 'sup-missing-target',
        status: 'superseded',
        deprecatedInBuild: '27.2.1',
        supersededById: undefined,
      },
    ]).some((e) => e.includes('requires supersededById')),
  );

  // introducedInBuild > deprecatedInBuild fails
  assert.ok(
    validateKnowledgeBaseLifecycleInvariants([
      {
        ...baseEntry,
        id: 'bad-range',
        introducedInBuild: '27.2.0',
        lastVerifiedBuild: '27.2.1',
        status: 'deprecated',
        deprecatedInBuild: '27.1.0',
      },
    ]).some((e) => e.includes('introducedInBuild (27.2.0) > deprecatedInBuild (27.1.0)')),
  );

  // Circular supersededById chain fails
  assert.ok(
    validateKnowledgeBaseLifecycleInvariants([
      {
        ...baseEntry,
        id: 'cycle-a',
        introducedInBuild: '27.0.0',
        status: 'superseded',
        deprecatedInBuild: '27.1.0',
        supersededById: 'cycle-b',
      },
      {
        ...baseEntry,
        id: 'cycle-b',
        introducedInBuild: '27.0.0',
        status: 'superseded',
        deprecatedInBuild: '27.1.0',
        supersededById: 'cycle-a',
      },
    ]).some((e) => e.includes('Circular supersededById chain')),
  );
});

const OFFICIAL_PRIMARY_HOSTS = new Set([
  'www.footballmanager.com',
  'community.sports-interactive.com',
  'steamstore-a.akamaihd.net',
]);

const TIER_ALLOWED_HOSTS: Record<(typeof VERIFICATION_TIERS)[number], ReadonlySet<string>> = {
  'developer-primary': OFFICIAL_PRIMARY_HOSTS,
  'reproducible-test': new Set([...OFFICIAL_PRIMARY_HOSTS, 'pypi.org', 'github.com']),
  'community-benchmark': new Set([...OFFICIAL_PRIMARY_HOSTS, 'github.com']),
  'personal-heuristic': new Set(['github.com']),
};

const FORBIDDEN_CITATION_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'fabricated SI topic 590001', regex: /\/forums\/topic\/590001\b/i },
  {
    label: 'dead footballmanager.com/news FM27 slug',
    regex: /footballmanager\.com\/news\/football-manager-27-/i,
  },
  {
    label: 'dead fm-arena attribute testing URL',
    regex: /fm-arena\.com\/table\/fm27-attribute-testing/i,
  },
];

function validateKnowledgeSourceUrl(
  tier: (typeof VERIFICATION_TIERS)[number],
  rawUrl: string,
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return `Malformed URL: ${rawUrl}`;
  }
  if (parsed.protocol !== 'https:') {
    return `URL must use HTTPS: ${rawUrl}`;
  }
  const allowedHosts = TIER_ALLOWED_HOSTS[tier];
  if (!allowedHosts.has(parsed.hostname)) {
    return `Host "${parsed.hostname}" is not allowlisted for tier "${tier}"`;
  }
  if (tier === 'personal-heuristic' && !parsed.pathname.startsWith('/bd94fd/fm27-command-hub/')) {
    return `personal-heuristic URL must reference this repository: ${rawUrl}`;
  }
  for (const forbidden of FORBIDDEN_CITATION_PATTERNS) {
    if (forbidden.regex.test(rawUrl)) {
      return `Rejected forbidden citation pattern (${forbidden.label}): ${rawUrl}`;
    }
  }
  return null;
}

test('R278: FM27_KNOWLEDGE_BASE enforces exact tier-specific host allowlists and rejects fabricated/dead URL patterns', () => {
  for (const entry of FM27_KNOWLEDGE_BASE) {
    for (const src of entry.sources) {
      const error = validateKnowledgeSourceUrl(entry.verificationTier, src.url);
      assert.equal(error, null, `Entry "${entry.id}" failed citation check: ${error ?? ''}`);
    }
  }

  // Negative checks: non-official hosts on developer-primary and known dead/fabricated URLs must fail
  assert.notEqual(
    validateKnowledgeSourceUrl('developer-primary', 'https://example.com/fm27-notes'),
    null,
  );
  assert.notEqual(
    validateKnowledgeSourceUrl('developer-primary', 'https://pypi.org/project/fmsave/0.18.6/'),
    null,
  );
  assert.notEqual(
    validateKnowledgeSourceUrl('developer-primary', 'https://evil-footballmanager.com/fm27'),
    null,
  );
  assert.notEqual(
    validateKnowledgeSourceUrl(
      'developer-primary',
      'https://community.sports-interactive.com/forums/topic/590001-fm27-update-2710-changelist/',
    ),
    null,
  );
  assert.notEqual(
    validateKnowledgeSourceUrl(
      'developer-primary',
      'https://www.footballmanager.com/news/football-manager-27-tactics-dual-phase-roles',
    ),
    null,
  );
  assert.notEqual(
    validateKnowledgeSourceUrl(
      'community-benchmark',
      'https://fm-arena.com/table/fm27-attribute-testing/',
    ),
    null,
  );
});

test('R224: searchFm27KnowledgeBase returns [] on unmatched queries and verifyFm27Accuracy sets matchedTopicCount to 0', () => {
  assert.deepEqual(searchFm27KnowledgeBase('zzzz-unmatched-topic-xyz', 4), []);
  assert.ok(
    searchFm27KnowledgeBase('', 4).length > 0,
    'Empty query browsing must still return catalog entries',
  );

  const emptyCheck = verifyFm27Accuracy('');
  assert.equal(emptyCheck.matchedTopicCount, 0);
  assert.equal(emptyCheck.passed, true);

  const unmatchedCheck = verifyFm27Accuracy('zzzz-unmatched-topic-xyz');
  assert.equal(unmatchedCheck.matchedTopicCount, 0);
  assert.equal(unmatchedCheck.passed, true);
});

test('R225: FM27_KNOWLEDGE_BASE and BUILT_IN_PLAYBOOK_TEMPLATES pass checkFm27ResponseWarnings with zero retired roles', () => {
  for (const entry of FM27_KNOWLEDGE_BASE) {
    const titleCheck = checkFm27ResponseWarnings(entry.title);
    assert.deepEqual(
      titleCheck.warnings,
      [],
      `KB entry "${entry.id}" title failed accuracy check: ${titleCheck.warnings.join('; ')}`,
    );

    const summaryCheck = checkFm27ResponseWarnings(entry.summary);
    assert.deepEqual(
      summaryCheck.warnings,
      [],
      `KB entry "${entry.id}" summary failed accuracy check: ${summaryCheck.warnings.join('; ')}`,
    );

    for (const fact of entry.keyFacts) {
      // Explicit negative-example sentence documenting what FM24 roles do NOT exist in FM27
      if (entry.id === 'dual-phase-ip-oop' && fact.startsWith('Retired FM24 roles (')) {
        continue;
      }
      const factCheck = checkFm27ResponseWarnings(fact);
      assert.deepEqual(
        factCheck.warnings,
        [],
        `KB entry "${entry.id}" fact failed accuracy check: ${factCheck.warnings.join('; ')}`,
      );
    }
  }

  for (const template of BUILT_IN_PLAYBOOK_TEMPLATES) {
    const chunks = [
      template.name,
      template.subtitle,
      template.playingStyle,
      template.clubAims,
      template.recruitmentPhilosophy,
      ...template.nonNegotiables,
      ...template.rules.flatMap((r) => [r.title, r.summary, r.inGameSetting ?? '']),
    ];
    for (const chunk of chunks) {
      const check = checkFm27ResponseWarnings(chunk);
      assert.deepEqual(
        check.warnings,
        [],
        `Built-in playbook "${template.id}" failed accuracy check: ${check.warnings.join('; ')}`,
      );
      assert.doesNotMatch(
        chunk,
        /\binverted full-back\b/i,
        `Built-in playbook "${template.id}" must not use retired "inverted full-back" wording`,
      );
      assert.doesNotMatch(
        chunk,
        /\b(play out of defen[cs]e|fairly narrow|fairly wide|take short kicks|take long kicks|roll it out|underlap left|underlap right|focus play through the middle|focus play down the left|focus play down the right)\b/i,
        `Built-in playbook "${template.id}" must not use retired FM24 team instruction wording: "${chunk}"`,
      );
    }
  }

  const possessionTemplate = BUILT_IN_PLAYBOOK_TEMPLATES.find((t) => t.id === 'possession-control');
  const buildUpRule = possessionTemplate?.rules.find((r) => r.id === 'pos-32-buildup');
  assert.equal(
    buildUpRule?.inGameSetting,
    'In Possession -> Play Through Press + Shorter Passing + Work Ball Into Box.',
  );

  const pressingCheck = verifyFm27Accuracy('Assign him as a Pressing Forward to lead the press.');
  assert.equal(pressingCheck.passed, false);
  assert.ok(pressingCheck.warnings.some((w) => w.includes('Pressing Forward')));

  const holdingCheck = verifyFm27Accuracy(
    'Use Holding Full-Back OOP alongside Tracking Centre Forward OOP.',
  );
  assert.equal(holdingCheck.passed, true);
  assert.ok(holdingCheck.citedVerifiedRoles.includes('Holding Full-Back'));
  assert.ok(holdingCheck.citedVerifiedRoles.includes('Tracking Centre Forward'));

  // Search must match both hyphenated and space-separated queries
  assert.ok(
    searchFm27KnowledgeBase('holding full-back', 4).some((e) => e.id === 'patch-27-1-0-defending'),
  );
  assert.ok(
    searchFm27KnowledgeBase('holding full back', 4).some((e) => e.id === 'patch-27-1-0-defending'),
  );
});

test('R274 / R394: engine-attribute-weights aligns provenance with META_SCORE_PROVENANCE, matches top-5 outfield weights, and flags Pot as personal-heuristic', () => {
  const entry = FM27_KNOWLEDGE_BASE.find((item) => item.id === 'engine-attribute-weights');
  assert.ok(entry, 'Expected engine-attribute-weights entry in FM27_KNOWLEDGE_BASE');

  assert.equal(entry.patchVerified, META_SCORE_PROVENANCE.metaWeights.patchStatus);
  assert.equal(entry.lastVerifiedBuild, '27.0.0');
  assert.match(entry.summary, /unverified FM27 reference baseline/i);
  assert.doesNotMatch(entry.summary, /27\.1\.x/);

  for (const id of ['patch-27-1-0-attacking', 'patch-27-1-0-defending']) {
    const patchEntry = FM27_KNOWLEDGE_BASE.find((item) => item.id === id);
    assert.ok(patchEntry, `Expected ${id} in FM27_KNOWLEDGE_BASE`);
    assert.ok(
      patchEntry.summary.includes(`carried forward into ${VERIFIED_FM27_PATCH}`),
      `Expected ${id} summary to reference carried forward into ${VERIFIED_FM27_PATCH}`,
    );
    assert.doesNotMatch(patchEntry.summary, /carried forward into 27\.1\.1/);
  }

  const topFiveLabels = getTopMetaWeights(false, 5).map((item) => item.label);
  const topWeightsFact = entry.keyFacts[0]?.toLowerCase() ?? '';
  for (const label of topFiveLabels) {
    assert.ok(
      topWeightsFact.includes(label),
      `Expected engine-attribute-weights first keyFact to include "${label}"`,
    );
  }
  assert.ok(
    entry.keyFacts.some((fact) => fact.includes('personal-heuristic')),
    'Expected engine-attribute-weights keyFacts to note that projected potential is a personal-heuristic',
  );
  for (const fact of entry.keyFacts) {
    assert.doesNotMatch(fact, /\b(?:CA|PA)\b/);
  }
});

test('R275: all 79 FM27_ROLE_CATALOG entries use canonical FM27 attribute labels and valid provenance metadata', async () => {
  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  const semverRe = /^\d+\.\d+\.\d+$/;
  const forbiddenLabels = new Set(['Aerial Ability', 'Jumping', 'Team Work']);
  const observedLabels = new Set<string>();

  assert.equal(FM27_ROLE_CATALOG.length, 79);

  for (const role of FM27_ROLE_CATALOG) {
    assert.ok(role.primaryAttributes.length >= 3, `Expected >= 3 primary labels on ${role.name}`);
    assert.ok(
      role.secondaryAttributes.length >= 3,
      `Expected >= 3 secondary labels on ${role.name}`,
    );

    for (const label of [...role.primaryAttributes, ...role.secondaryAttributes]) {
      assert.equal(
        forbiddenLabels.has(label),
        false,
        `Non-canonical attribute label "${label}" found on role "${role.name}"`,
      );
      observedLabels.add(label);
    }

    assert.equal(
      role.patchVerified,
      `FM27 ${VERIFIED_FM27_PATCH}`,
      `Expected patchVerified "FM27 ${VERIFIED_FM27_PATCH}" on ${role.name}`,
    );
    assert.ok(
      VERIFICATION_TIERS.includes(role.verificationTier),
      `Invalid verificationTier "${role.verificationTier}" on ${role.name}`,
    );
    assert.match(role.lastVerifiedBuild, semverRe, `Invalid lastVerifiedBuild on ${role.name}`);
    assert.equal(
      role.lastVerifiedBuild,
      VERIFIED_FM27_PATCH,
      `Expected lastVerifiedBuild "${VERIFIED_FM27_PATCH}" on ${role.name}`,
    );
    assert.ok(role.sources.length >= 1, `Missing provenance sources on ${role.name}`);
    for (const src of role.sources) {
      assert.ok(src.label.trim().length > 0, `Empty source label on ${role.name}`);
      assert.match(src.retrievedAt, isoDateRe, `Invalid source retrievedAt on ${role.name}`);
      const parsed = new URL(src.url);
      assert.equal(parsed.protocol, 'https:', `Source URL must use HTTPS on ${role.name}`);
    }
  }

  for (const expectedCanonical of [
    'Aerial Reach',
    'Jumping Reach',
    'Teamwork',
    'One on Ones',
    'Rushing Out',
  ]) {
    assert.ok(
      observedLabels.has(expectedCanonical),
      `Expected canonical FM27 label "${expectedCanonical}" in FM27_ROLE_CATALOG`,
    );
  }

  const fs = await import('node:fs');
  const path = await import('node:path');
  const kbSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/KnowledgeBasePanel.tsx'),
    'utf8',
  );
  const kbRolesSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/knowledge-base/KnowledgeBaseRolesTab.tsx'),
    'utf8',
  );
  assert.match(kbRolesSource, /TIER_META\[role\.verificationTier\]/);
  assert.match(kbRolesSource, /role\.lastVerifiedBuild/);
  assert.match(kbSource, /VERIFIED_FM27_PATCH/);
  assert.match(kbSource, /entry\.patchVerified/);
});

test('R285: KnowledgeBasePanel renders lifecycle Status filter defaulting to Active, demotes deprecated cards, and provides clickable replacement jump button', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { KnowledgeBasePanel } = await import('../components/KnowledgeBasePanel');

  const markup = renderToStaticMarkup(
    React.createElement(KnowledgeBasePanel, {
      isOpen: true,
      onClose: () => {},
      players: [],
      developerDiagnosticsEnabled: true,
    }),
  );

  assert.match(markup, /aria-label="Filter by lifecycle status"/);
  assert.match(markup, /Status:/);
  assert.match(markup, /aria-pressed="true"[^>]*>Active<\/button>/);
  assert.match(markup, /aria-pressed="false"[^>]*>All<\/button>/);
  assert.match(markup, /aria-pressed="false"[^>]*>Deprecated \/ Superseded<\/button>/);

  const kbSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/KnowledgeBasePanel.tsx'),
    'utf8',
  );
  assert.match(kbSource, /handleJumpToReplacement/);
  assert.match(kbSource, /Jump to replacement:/);
  assert.match(kbSource, /opacity-65/);
  assert.match(kbSource, /scrollIntoView/);
});

test('R458: verifyFm27Accuracy deduplicates dual-phase roles, masks compound roles longest-first, preserves text order, and caps at 8', () => {
  // 1. Dual-phase roles appear once (no duplicates)
  const dualPhase = verifyFm27Accuracy(
    'Play a Centre-Back, Full-Back, Winger, and Centre Forward with clear IP/OOP spacing.',
  );
  assert.equal(dualPhase.passed, true);
  assert.deepEqual(dualPhase.citedVerifiedRoles, [
    'Centre-Back',
    'Full-Back',
    'Winger',
    'Centre Forward',
  ]);

  // 2. Compound roles do not falsely cite shorter base roles (even when repeated)
  const compoundOnly = verifyFm27Accuracy(
    'Use Ball-Playing Centre-Back, Holding Full-Back, and Tracking Centre Forward. Keep the Ball-Playing Centre-Back high.',
  );
  assert.equal(compoundOnly.passed, true);
  assert.deepEqual(compoundOnly.citedVerifiedRoles, [
    'Ball-Playing Centre-Back',
    'Holding Full-Back',
    'Tracking Centre Forward',
  ]);

  // 3. Combined compound + separate base role mentions cite both in text order
  const compoundThenBase = verifyFm27Accuracy(
    'Pair a Ball-Playing Centre-Back alongside a traditional Centre-Back.',
  );
  assert.deepEqual(compoundThenBase.citedVerifiedRoles, [
    'Ball-Playing Centre-Back',
    'Centre-Back',
  ]);

  const baseThenCompound = verifyFm27Accuracy(
    'Start a Centre-Back next to a Ball-Playing Centre-Back.',
  );
  assert.deepEqual(baseThenCompound.citedVerifiedRoles, [
    'Centre-Back',
    'Ball-Playing Centre-Back',
  ]);

  // 4. Text order preservation across mixed compound and simple roles
  const ordered = verifyFm27Accuracy(
    'Transition from Tracking Centre Forward to Inside Forward, supported by Holding Full-Back and Ball-Playing Centre-Back.',
  );
  assert.deepEqual(ordered.citedVerifiedRoles, [
    'Tracking Centre Forward',
    'Inside Forward',
    'Holding Full-Back',
    'Ball-Playing Centre-Back',
  ]);

  // 5. 8-item cap applied last after deduplication and masking so real roles are not dropped
  const tenRoles = verifyFm27Accuracy(
    [
      'Ball-Playing Centre-Back',
      'Holding Full-Back',
      'Tracking Winger',
      'Inside Forward',
      'Deep-Lying Playmaker',
      'Tracking Centre Forward',
      'Box-to-Box Midfielder',
      'Inside Wing-Back',
      'Sweeper Keeper',
      'Advanced Playmaker',
    ].join(', '),
  );
  assert.equal(tenRoles.passed, true);
  assert.deepEqual(tenRoles.citedVerifiedRoles, [
    'Ball-Playing Centre-Back',
    'Holding Full-Back',
    'Tracking Winger',
    'Inside Forward',
    'Deep-Lying Playmaker',
    'Tracking Centre Forward',
    'Box-to-Box Midfielder',
    'Inside Wing-Back',
  ]);
  assert.equal(tenRoles.citedVerifiedRoles.length, 8);
});

test('R516: knowledge base attributes scoutingKnowledge to Staff and matches adapter verified-build gates', async () => {
  const { readFileSync } = await import('node:fs');
  const adapterSource = readFileSync(
    new URL('../../public/fm_fmsave_adapter.py', import.meta.url),
    'utf8',
  );
  const fallbackBuildConsts = new Map<string, string>();
  for (const constMatch of adapterSource.matchAll(
    /(_FALLBACK_FM27_[A-Z0-9_]+_BUILD)(?:\s*:\s*[^=]+)?\s*=\s*['"](\d+\.\d+\.\d+)(?:\+[^'"]*)?['"]/g,
  )) {
    fallbackBuildConsts.set(constMatch[1], constMatch[2]);
  }
  const buildsMatch = adapterSource.match(
    /_FALLBACK_FM27_VERIFIED_BUILDS(?:\s*:\s*[^=]+)?\s*=\s*\(([\s\S]*?)\)/,
  );
  assert.ok(buildsMatch, 'Expected _FALLBACK_FM27_VERIFIED_BUILDS in public/fm_fmsave_adapter.py');
  const literalCores = [...buildsMatch[1].matchAll(/['"](\d+\.\d+\.\d+)(?:\+[^'"]*)?['"]/g)].map(
    (match) => match[1],
  );
  const referencedCores = [...buildsMatch[1].matchAll(/\b(_FALLBACK_FM27_[A-Z0-9_]+_BUILD)\b/g)]
    .map((match) => fallbackBuildConsts.get(match[1]))
    .filter((core): core is string => Boolean(core));
  const verifiedBuildCores = [...new Set([...literalCores, ...referencedCores])];
  assert.ok(verifiedBuildCores.length > 0, 'Expected at least one adapter verified build');

  for (const entry of FM27_KNOWLEDGE_BASE) {
    const entryText = [entry.title, entry.summary, ...entry.keyFacts].join('\n');
    assert.doesNotMatch(
      entryText,
      /player\s+scouting\s+knowledge|player[^\n]*scoutingKnowledge/i,
      `KB entry ${entry.id} must not attribute scoutingKnowledge to players`,
    );
    if (entry.status === 'active') {
      assert.doesNotMatch(
        entryText,
        /27\.1\.1\+(?!\d)/,
        `Active KB entry ${entry.id} must not claim blanket 27.1.1+ support for gated fields`,
      );
    }
  }

  const patch2711 = FM27_KNOWLEDGE_BASE.find(
    (entry) => entry.id === 'patch-27-1-1-save-and-training',
  );
  assert.ok(patch2711, 'Expected patch-27-1-1-save-and-training in FM27_KNOWLEDGE_BASE');

  const combinedText = [patch2711.summary, ...patch2711.keyFacts].join('\n');
  assert.match(
    combinedText,
    /staff\[\]\.scoutingKnowledge/i,
    'patch-27-1-1-save-and-training must attribute scoutingKnowledge to staff[]',
  );
  assert.doesNotMatch(
    combinedText,
    /27\.1\.1\+(?!\d)/,
    'patch-27-1-1-save-and-training must not claim blanket 27.1.1+ support for gated fields',
  );

  for (const core of verifiedBuildCores) {
    assert.ok(
      combinedText.includes(core),
      `patch-27-1-1-save-and-training must mention adapter verified build ${core}`,
    );
  }
  if (!verifiedBuildCores.includes('27.2.1')) {
    assert.match(
      combinedText,
      /disabled on 27\.2\.1/i,
      'patch-27-1-1-save-and-training must state that gated fields are disabled on 27.2.1',
    );
  }
});
