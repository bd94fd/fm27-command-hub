/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R705: 79-role exhaustiveness suite verifying canonical FM27 role briefs,
 * compact unique pitch badges, and valid catalog phases for synergy role sets.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { abbreviatePitchRole } from './pitchLensHelpers';
import { describeFm27RoleBrief } from './squadPlannerHelper';
import { HOLDING_OOP_FB_ROLES, INVERTED_IP_FB_ROLES } from './tacticalSynergyEngine';

interface Fm27RoleEntry {
  name: string;
  phase: 'In Possession' | 'Out of Possession';
}

const FM27_ROLES: readonly Fm27RoleEntry[] = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'src/data/fm27Roles.json'), 'utf8'),
);

test('R705: all 79 canonical FM27 roles return non-null, phase-accurate briefs with distinct IP vs OOP copy', () => {
  const ipRoles = FM27_ROLES.filter((r) => r.phase === 'In Possession');
  const oopRoles = FM27_ROLES.filter((r) => r.phase === 'Out of Possession');
  assert.equal(FM27_ROLES.length, 79);
  assert.equal(ipRoles.length, 40);
  assert.equal(oopRoles.length, 39);

  for (const role of FM27_ROLES) {
    const phase = role.phase === 'In Possession' ? 'ip' : 'oop';
    const brief = describeFm27RoleBrief(role.name, phase);
    assert.ok(
      brief && brief.length > 20,
      `Missing or empty brief for ${role.name} (${role.phase})`,
    );
    if (phase === 'oop') {
      assert.match(
        brief,
        /out of possession/i,
        `OOP role "${role.name}" brief should describe out-of-possession play: "${brief}"`,
      );
    }
  }

  // Every role name shared between IP and OOP must have distinct IP vs OOP briefs
  const ipNames = new Set(ipRoles.map((r) => r.name));
  const sharedNames = oopRoles.filter((r) => ipNames.has(r.name)).map((r) => r.name);
  assert.ok(
    sharedNames.length >= 10,
    `Expected shared IP/OOP base roles, found ${sharedNames.length}`,
  );
  for (const name of sharedNames) {
    const ipBrief = describeFm27RoleBrief(name, 'ip');
    const oopBrief = describeFm27RoleBrief(name, 'oop');
    assert.notEqual(
      ipBrief,
      oopBrief,
      `Shared role "${name}" must return distinct briefs for IP vs OOP`,
    );
  }

  // Distinct OOP outlet strikers must not share identical briefs
  assert.notEqual(
    describeFm27RoleBrief('Central Outlet Centre Forward', 'oop'),
    describeFm27RoleBrief('Splitting Outlet Centre Forward', 'oop'),
  );
});

test('R705: all 79 canonical FM27 roles map to compact (2-4 char) unique pitch badges with zero legacy BPD codes', () => {
  const ipCodes = new Map<string, string>();
  const oopCodes = new Map<string, string>();
  const codeToRoleNames = new Map<string, Set<string>>();

  for (const role of FM27_ROLES) {
    const phase = role.phase === 'In Possession' ? 'ip' : 'oop';
    const code = abbreviatePitchRole(role.name, phase);
    assert.ok(
      code.length >= 2 && code.length <= 4,
      `Pitch badge "${code}" for ${role.name} (${role.phase}) must be 2-4 chars`,
    );
    assert.notEqual(code, 'BPD', `Legacy FM24 badge BPD found for ${role.name}`);
    assert.notEqual(code, '--', `Empty fallback badge found for ${role.name}`);

    const phaseMap = phase === 'ip' ? ipCodes : oopCodes;
    const prev = phaseMap.get(code);
    assert.equal(
      prev,
      undefined,
      `Duplicate ${phase.toUpperCase()} pitch badge "${code}" shared by "${prev}" and "${role.name}"`,
    );
    phaseMap.set(code, role.name);

    const names = codeToRoleNames.get(code) ?? new Set<string>();
    names.add(role.name);
    codeToRoleNames.set(code, names);
  }

  // No two distinct role names may collide on the same badge code across IP/OOP
  for (const [code, names] of codeToRoleNames) {
    assert.equal(
      names.size,
      1,
      `Cross-role badge collision on "${code}": ${[...names].join(', ')}`,
    );
  }
});

test('R705: synergy full-back conflict role sets match valid canonical catalog phases', () => {
  const ipNameSet = new Set(
    FM27_ROLES.filter((r) => r.phase === 'In Possession').map((r) => r.name.toLowerCase()),
  );
  const oopNameSet = new Set(
    FM27_ROLES.filter((r) => r.phase === 'Out of Possession').map((r) => r.name.toLowerCase()),
  );

  assert.ok(INVERTED_IP_FB_ROLES.size >= 2);
  for (const role of INVERTED_IP_FB_ROLES) {
    assert.equal(
      ipNameSet.has(role),
      true,
      `INVERTED_IP_FB_ROLES entry "${role}" must be a canonical In Possession role`,
    );
  }

  assert.ok(HOLDING_OOP_FB_ROLES.size >= 2);
  for (const role of HOLDING_OOP_FB_ROLES) {
    assert.equal(
      oopNameSet.has(role),
      true,
      `HOLDING_OOP_FB_ROLES entry "${role}" must be a canonical Out of Possession role`,
    );
  }
});
