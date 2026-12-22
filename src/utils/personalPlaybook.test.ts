/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS } from './fm27TeamInstructionCatalog';
import { BUILT_IN_PLAYBOOK_TEMPLATES } from './personalPlaybook';

interface CanonicalRoleEntry {
  name: string;
  phase: string;
}

const CANONICAL_TEAM_INSTRUCTIONS = new Set(
  FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS.flatMap((group) => group.options),
);

const CANONICAL_ROLES: readonly CanonicalRoleEntry[] = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'src/data/fm27Roles.json'), 'utf8'),
);
const CANONICAL_ROLE_NAMES = new Set(CANONICAL_ROLES.map((r) => r.name));

test('R705: built-in playbook templates use canonical FM27 team instructions and roles from official catalogs', () => {
  const serialized = JSON.stringify(BUILT_IN_PLAYBOOK_TEMPLATES);

  const requiredCanonicalInstructions = [
    'Higher Defensive Line',
    'Trigger Press More Often',
    'Prevent Short GK Distribution',
    'Drop Off More',
    'Trap Outside',
    'Counter-Attack',
    'Distribute Quickly',
    'Distribute to Flanks',
    'Play Through Press',
    'Shorter Passing',
    'Work Ball Into Box',
  ];
  for (const label of requiredCanonicalInstructions) {
    assert.equal(
      CANONICAL_TEAM_INSTRUCTIONS.has(label),
      true,
      `Expected "${label}" to exist in FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS`,
    );
    assert.equal(
      serialized.includes(label),
      true,
      `Expected built-in playbook templates to include canonical FM27 instruction "${label}"`,
    );
  }

  assert.equal(
    CANONICAL_ROLE_NAMES.has('Target Forward'),
    true,
    'Expected "Target Forward" to exist in src/data/fm27Roles.json',
  );
  assert.equal(
    serialized.includes('Target Forward'),
    true,
    'Expected built-in playbook templates to reference canonical "Target Forward"',
  );

  for (const nonCanonical of [
    'Target Centre Forward',
    'Patient Build-Up',
    'Press Goalkeeper',
    'Quick GK Distribution',
  ]) {
    assert.equal(
      serialized.includes(nonCanonical),
      false,
      `Found non-canonical label in built-in playbooks: ${nonCanonical}`,
    );
  }

  for (const template of BUILT_IN_PLAYBOOK_TEMPLATES) {
    for (const rule of template.rules) {
      if (rule.inGameSetting) {
        assert.doesNotMatch(
          rule.inGameSetting,
          /\bCounter\b(?!-(?:Attack|Press))/i,
          `Found retired bare "Counter" in playbook rule ${rule.id}: ${rule.inGameSetting}`,
        );
      }
    }
  }
});

test('R705: MatchdayCompanionView 82-minute Game State checklist uses canonical Waste Time More Often', () => {
  assert.equal(
    CANONICAL_TEAM_INSTRUCTIONS.has('Waste Time More Often'),
    true,
    'Expected "Waste Time More Often" in FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS',
  );
  const matchdaySource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MatchdayCompanionView.tsx'),
    'utf8',
  );
  assert.equal(
    matchdaySource.includes('Waste Time More Often'),
    true,
    'MatchdayCompanionView.tsx must use canonical "Waste Time More Often"',
  );
  assert.equal(
    matchdaySource.includes('Time Wasting Sometimes'),
    false,
    'MatchdayCompanionView.tsx must not contain retired FM24 "Time Wasting Sometimes"',
  );
});
