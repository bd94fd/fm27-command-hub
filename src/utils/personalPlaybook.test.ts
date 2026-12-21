/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILT_IN_PLAYBOOK_TEMPLATES } from './personalPlaybook';

test('R682: built-in playbook templates use canonical FM27 instructions and role names', () => {
  const serialized = JSON.stringify(BUILT_IN_PLAYBOOK_TEMPLATES);
  for (const stale of [
    'Drop Off More',
    'Work Ball Into Box',
    'Prevent Short GK Distribution',
    'Target Forward',
  ]) {
    assert.equal(
      serialized.includes(stale),
      false,
      `Found stale FM24 term in built-in playbooks: ${stale}`,
    );
  }
  assert.equal(serialized.includes('Target Centre Forward'), true);
});
