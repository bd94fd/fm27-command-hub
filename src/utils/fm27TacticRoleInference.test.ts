import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import fm27RolesJson from '../data/fm27Roles.json' with { type: 'json' };
import { createSeedFm27BinaryDictionary } from './fm27BinaryDictionary.ts';
import {
  buildTacticOverrideKey,
  clearTacticRoleOverrides,
  getFm27RoleTendencies,
  getSlotPositionBucket,
  getValidFm27RolesForSlot,
  loadTacticRoleOverrides,
  resolveSlotDualPhaseRoles,
  restoreTacticRoleOverrides,
  ROLE_EXPECTED_SETTING_RANGE,
  saveTacticRoleOverride,
  TACTIC_ROLE_OVERRIDES_STORAGE_KEY,
} from './fm27TacticRoleInference.ts';

const RETIRED_FM24_ROLE_RE =
  /\b(mezzala|enganche|trequartista|carrilero|raumdeuter|segundo volante)\b/i;

test('buildTacticOverrideKey and getSlotPositionBucket normalize tactic keys and position buckets', () => {
  assert.equal(buildTacticOverrideKey('4-3-3 Counter Positive', 0), '4-3-3_counter_positive#0');
  assert.equal(getSlotPositionBucket('GK'), 'GK');
  assert.equal(getSlotPositionBucket('DC'), 'DC');
  assert.equal(getSlotPositionBucket('DCR'), 'DC');
  assert.equal(getSlotPositionBucket('DCL'), 'DC');
  assert.equal(getSlotPositionBucket('SW'), 'DC');
  assert.equal(getSlotPositionBucket('DR'), 'FB');
  assert.equal(getSlotPositionBucket('DL'), 'FB');
  assert.equal(getSlotPositionBucket('WBR'), 'WB');
  assert.equal(getSlotPositionBucket('WBL'), 'WB');
  assert.equal(getSlotPositionBucket('DM'), 'DM');
  assert.equal(getSlotPositionBucket('DMR'), 'DM');
  assert.equal(getSlotPositionBucket('DML'), 'DM');
  assert.equal(getSlotPositionBucket('MC'), 'MC');
  assert.equal(getSlotPositionBucket('MCR'), 'MC');
  assert.equal(getSlotPositionBucket('MCL'), 'MC');
  assert.equal(getSlotPositionBucket('ML'), 'WM');
  assert.equal(getSlotPositionBucket('MR'), 'WM');
  assert.equal(getSlotPositionBucket('AMR'), 'W');
  assert.equal(getSlotPositionBucket('AML'), 'W');
  assert.equal(getSlotPositionBucket('AMC'), 'AMC');
  assert.equal(getSlotPositionBucket('AMCR'), 'AMC');
  assert.equal(getSlotPositionBucket('AMCL'), 'AMC');
  assert.equal(getSlotPositionBucket('ST'), 'ST');
  assert.equal(getSlotPositionBucket('STC'), 'ST');
  assert.equal(getSlotPositionBucket('STCL'), 'ST');
  assert.equal(getSlotPositionBucket('STCR'), 'ST');
  assert.equal(getSlotPositionBucket(null), 'MC');
  assert.equal(getSlotPositionBucket(undefined), 'MC');
  assert.equal(getSlotPositionBucket(''), 'MC');
  assert.equal(getSlotPositionBucket('UNKNOWN_CODE'), 'MC');
});

test('getValidFm27RolesForSlot narrows FB vs WB vs W roles and never includes retired FM24 roles', () => {
  const fbOop = getValidFm27RolesForSlot('DR', 'oop').map((r) => r.name);
  assert.ok(fbOop.includes('Holding Full-Back'));
  assert.ok(fbOop.includes('Full-Back'));

  const wbOop = getValidFm27RolesForSlot('WBR', 'oop').map((r) => r.name);
  assert.ok(wbOop.includes('Wing-Back'));
  assert.ok(!wbOop.includes('Holding Full-Back'));

  const wOop = getValidFm27RolesForSlot('AML', 'oop').map((r) => r.name);
  assert.ok(wOop.includes('Tracking Winger'));

  for (const pos of ['GK', 'DC', 'DR', 'WBR', 'DM', 'MC', 'MR', 'AML', 'AMC', 'STC']) {
    for (const phase of ['ip', 'oop'] as const) {
      const roles = getValidFm27RolesForSlot(pos, phase);
      assert.ok(roles.length > 0, `Expected valid ${phase} roles for ${pos}`);
      for (const r of roles) {
        assert.equal(RETIRED_FM24_ROLE_RE.test(r.name), false, `Retired role found: ${r.name}`);
      }
    }
  }
});

test('resolveSlotDualPhaseRoles obeys precedence: confirmed override > explicit save > fingerprint > inferred', () => {
  const emptyDict = createSeedFm27BinaryDictionary();
  const tacticKey = buildTacticOverrideKey('4-3-3 Counter', 0);

  // 1. User confirmed override wins over everything
  const confirmed = resolveSlotDualPhaseRoles({
    slot: {
      slotIndex: 8,
      position: 'AML',
      outOfPossessionPosition: 'AML',
      inPossessionRole: 'Winger',
      outOfPossessionRole: 'Wide Outlet Winger',
    },
    slotIndex: 8,
    styleName: 'Fluid Counter-Attack',
    mentality: 'Positive',
    tacticKey,
    overrides: {
      bySlot: {
        [`${tacticKey}::8`]: {
          ipRole: 'Inside Forward',
          oopRole: 'Tracking Winger',
        },
      },
      byFingerprint: {},
    },
    dictionary: emptyDict,
  });
  assert.equal(confirmed.ipRole, 'Inside Forward');
  assert.equal(confirmed.ipSource, 'confirmed');
  assert.equal(confirmed.ipConfidence, 100);
  assert.equal(confirmed.oopRole, 'Tracking Winger');
  assert.equal(confirmed.oopSource, 'confirmed');

  // 2. Explicit save role wins when no override or dictionary/native bitmask matches
  const explicit = resolveSlotDualPhaseRoles({
    slot: {
      slotIndex: 8,
      position: 'AML',
      outOfPossessionPosition: 'AML',
      inPossessionRole: 'Inside Forward',
      outOfPossessionRole: 'Tracking Winger',
    },
    slotIndex: 8,
    styleName: 'Fluid Counter-Attack',
    mentality: 'Positive',
    tacticKey,
    overrides: { bySlot: {}, byFingerprint: {} },
    dictionary: emptyDict,
  });
  assert.equal(explicit.ipRole, 'Inside Forward');
  assert.equal(explicit.ipSource, 'save_decoded');
  assert.equal(explicit.oopRole, 'Tracking Winger');
  assert.equal(explicit.oopSource, 'save_decoded');

  // 3. Legacy fingerprint match wins over inference when explicit save role is absent
  const fingerprinted = resolveSlotDualPhaseRoles({
    slot: {
      slotIndex: 8,
      position: 'AML',
      outOfPossessionPosition: 'AML',
      ipBinaryFingerprint: 'fp_ip_01',
      oopBinaryFingerprint: 'fp_oop_01',
    },
    slotIndex: 8,
    styleName: 'Fluid Counter-Attack',
    mentality: 'Positive',
    tacticKey,
    overrides: {
      bySlot: {},
      byFingerprint: {
        'W::ip::fp_ip_01': 'Winger',
        'W::oop::fp_oop_01': 'Tracking Winger',
      },
    },
    dictionary: emptyDict,
  });
  assert.equal(fingerprinted.ipRole, 'Winger');
  assert.equal(fingerprinted.ipSource, 'fingerprint_matched');
  assert.equal(fingerprinted.oopRole, 'Tracking Winger');
  assert.equal(fingerprinted.oopSource, 'fingerprint_matched');

  // 4. Clean deterministic inference fallback when no binary or override exists
  const inferred = resolveSlotDualPhaseRoles({
    slot: { slotIndex: 10, position: 'STC', outOfPossessionPosition: 'STC' },
    slotIndex: 10,
    styleName: 'Fluid Counter-Attack',
    mentality: 'Positive',
    tacticKey,
    overrides: { bySlot: {}, byFingerprint: {} },
    dictionary: emptyDict,
  });
  assert.equal(inferred.ipSource, 'inferred');
  assert.equal(inferred.oopSource, 'inferred');
  assert.ok(inferred.validIpRoles.includes(inferred.ipRole));
  assert.ok(inferred.validOopRoles.includes(inferred.oopRole));
  assert.equal(RETIRED_FM24_ROLE_RE.test(inferred.ipRole), false);
  assert.equal(RETIRED_FM24_ROLE_RE.test(inferred.oopRole), false);
});

test('restoreTacticRoleOverrides restores cleared tactic overrides, preserves other tactics, and reports quota errors', () => {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { localStorage: mockLocalStorage },
  });

  try {
    const keyA = buildTacticOverrideKey('4-3-3 Control', 0);
    const keyB = buildTacticOverrideKey('4-2-3-1 Counter', 1);

    saveTacticRoleOverride({
      tacticKey: keyA,
      slotIndex: 1,
      phase: 'ip',
      roleName: 'Wing-Back',
      positionCode: 'DR',
    });
    saveTacticRoleOverride({
      tacticKey: keyA,
      slotIndex: 1,
      phase: 'oop',
      roleName: 'Holding Full-Back',
      positionCode: 'DR',
    });
    saveTacticRoleOverride({
      tacticKey: keyB,
      slotIndex: 5,
      phase: 'ip',
      roleName: 'Deep-Lying Playmaker',
      positionCode: 'DM',
    });

    const snapshot = loadTacticRoleOverrides();
    clearTacticRoleOverrides(keyA);
    assert.equal(loadTacticRoleOverrides().bySlot[`${keyA}::1`], undefined);
    assert.equal(loadTacticRoleOverrides().bySlot[`${keyB}::5`]?.ipRole, 'Deep-Lying Playmaker');

    // Edit tactic B after clearing tactic A, then restore tactic A
    saveTacticRoleOverride({
      tacticKey: keyB,
      slotIndex: 6,
      phase: 'ip',
      roleName: 'Box-to-Box Midfielder',
      positionCode: 'MC',
    });

    const restoredA = restoreTacticRoleOverrides(snapshot, keyA);
    assert.equal(restoredA.ok, true);
    const afterRestoreA = loadTacticRoleOverrides();
    assert.deepEqual(afterRestoreA.bySlot[`${keyA}::1`], {
      ipRole: 'Wing-Back',
      oopRole: 'Holding Full-Back',
    });
    assert.equal(afterRestoreA.bySlot[`${keyB}::6`]?.ipRole, 'Box-to-Box Midfielder');

    // Full restore without tacticKey replaces the store with the snapshot
    clearTacticRoleOverrides();
    assert.equal(store.has(TACTIC_ROLE_OVERRIDES_STORAGE_KEY), false);
    const restoredAll = restoreTacticRoleOverrides(snapshot);
    assert.equal(restoredAll.ok, true);
    assert.deepEqual(loadTacticRoleOverrides().bySlot[`${keyA}::1`], {
      ipRole: 'Wing-Back',
      oopRole: 'Holding Full-Back',
    });
    assert.equal(loadTacticRoleOverrides().bySlot[`${keyB}::6`], undefined);

    // Quota error during restore surfaces typed StorageWriteResult
    mockLocalStorage.setItem = () => {
      const err = new Error('Storage quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    };
    const quotaFail = restoreTacticRoleOverrides(snapshot, keyA);
    assert.equal(quotaFail.ok, false);
    assert.equal(quotaFail.quotaExceeded, true);
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: previousWindow,
      });
    }
  }
});

test('R600: getValidFm27RolesForSlot includes all multi-position IP midfield roles while preserving wide slot narrowing', () => {
  const dmIp = getValidFm27RolesForSlot('DM', 'ip').map((r) => r.name);
  assert.equal(dmIp.length, 5);
  assert.ok(dmIp.includes('Box-to-Box Midfielder'));
  assert.ok(dmIp.includes('Box-to-Box Playmaker'));

  const mcIp = getValidFm27RolesForSlot('MC', 'ip').map((r) => r.name);
  assert.equal(mcIp.length, 8);
  assert.ok(mcIp.includes('Attacking Midfielder'));

  const amcIp = getValidFm27RolesForSlot('AMC', 'ip').map((r) => r.name);
  assert.equal(amcIp.length, 5);
  assert.ok(amcIp.includes('Advanced Playmaker'));
  assert.ok(amcIp.includes('Channel Midfielder'));

  // Wide slot narrowing stays intact
  const wbIp = getValidFm27RolesForSlot('WBR', 'ip').map((r) => r.name);
  assert.ok(!wbIp.includes('Full-Back'));
  assert.ok(wbIp.includes('Wing-Back'));
  const wIp = getValidFm27RolesForSlot('AMR', 'ip').map((r) => r.name);
  assert.ok(!wIp.includes('Wide Midfielder'));
  assert.ok(wIp.includes('Inside Forward'));
});

test('R600: every canonical role in fm27Roles.json has a setting range and non-empty, unshadowed tendencies', () => {
  assert.equal(fm27RolesJson.length, 79);

  for (const role of fm27RolesJson) {
    const range = ROLE_EXPECTED_SETTING_RANGE[role.name];
    assert.ok(
      Array.isArray(range) && range.length === 2 && range[0] <= range[1],
      `Missing or invalid ROLE_EXPECTED_SETTING_RANGE entry for "${role.name}"`,
    );
    const tendencies = getFm27RoleTendencies(role.name);
    assert.ok(
      tendencies.length > 0,
      `Expected non-empty getFm27RoleTendencies for canonical role "${role.name}"`,
    );
  }

  // Unshadowed OOP wide centre-back and wide midfielder tendencies
  const baseWideCb = getFm27RoleTendencies('Wide Centre-Back');
  const stoppingWideCb = getFm27RoleTendencies('Stopping Wide Centre-Back');
  const coveringWideCb = getFm27RoleTendencies('Covering Wide Centre-Back');
  assert.notDeepEqual(stoppingWideCb, baseWideCb);
  assert.notDeepEqual(coveringWideCb, baseWideCb);
  assert.deepEqual(stoppingWideCb, getFm27RoleTendencies('Stopping Centre-Back'));
  assert.deepEqual(coveringWideCb, getFm27RoleTendencies('Covering Centre-Back'));

  const baseWideMid = getFm27RoleTendencies('Wide Midfielder');
  const trackingWideMid = getFm27RoleTendencies('Tracking Wide Midfielder');
  const outletWideMid = getFm27RoleTendencies('Wide Outlet Wide Midfielder');
  assert.notDeepEqual(trackingWideMid, baseWideMid);
  assert.notDeepEqual(outletWideMid, baseWideMid);
  assert.deepEqual(trackingWideMid, getFm27RoleTendencies('Tracking Winger'));
  assert.deepEqual(outletWideMid, getFm27RoleTendencies('Wide Outlet Winger'));
});

test('R600: static regression guard prevents singular role.positionGroup filtering or scoring across src/utils and src/components', () => {
  function collectSourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...collectSourceFiles(fullPath));
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
        out.push(fullPath);
      }
    }
    return out;
  }

  const repoRoot = process.cwd();
  const files = [
    ...collectSourceFiles(join(repoRoot, 'src', 'utils')),
    ...collectSourceFiles(join(repoRoot, 'src', 'components')),
  ];

  // Explicit allowlist of display-only / fallback-only singular positionGroup reads
  const ALLOWED_ROLE_POSITION_GROUP_FILES = new Set([
    'src/utils/fm27RoleMatcher.ts',
    'src/utils/bestXiSolver.ts',
    'src/utils/formationRanker.ts',
    'src/components/KnowledgeBasePanel.tsx',
    'src/components/player-detail/EngineTab.tsx',
  ]);

  const forbiddenPatterns: Array<{ name: string; re: RegExp }> = [
    {
      name: 'singular doesPlayerMatchRolePositionGroup(..., role.positionGroup)',
      re: /doesPlayerMatchRolePositionGroup\s*\([^)]*\b(?:role|r)\.positionGroup\b/s,
    },
    {
      name: 'singular getRolePositionFamiliarity(..., role.positionGroup)',
      re: /getRolePositionFamiliarity\s*\([^)]*\b(?:role|r)\.positionGroup\b/s,
    },
    {
      name: 'singular role catalog filter on .positionGroup ===',
      re: /\b(?:FM27_ROLES|IN_POSSESSION_ROLES|OUT_OF_POSSESSION_ROLES|FM27_ROLE_CATALOG)\s*\.\s*(?:filter|find|some|every)\s*\([^)]*\.positionGroup\b/s,
    },
    {
      name: 'direct role.positionGroup equality check',
      re: /\brole\.positionGroup\s*(?:===|!==)/,
    },
  ];

  const violations: string[] = [];
  for (const file of files) {
    const rel = relative(repoRoot, file).replace(/\\/g, '/');
    if (ALLOWED_ROLE_POSITION_GROUP_FILES.has(rel)) continue;
    const content = readFileSync(file, 'utf8');
    for (const { name, re } of forbiddenPatterns) {
      if (re.test(content)) {
        violations.push(`${rel}: matched ${name}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden singular role.positionGroup filtering/scoring:\n${violations.join('\n')}`,
  );
});
