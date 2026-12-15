import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BUILT_IN_PLAYBOOK_TEMPLATES,
  cloneTemplateToCustomPlaybook,
  createBlankCustomPlaybook,
  DEFAULT_PLAYBOOK_ID,
  formatActivePlaybookForAnalyst,
  getActivePlaybook,
  getAllPlaybooks,
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  readPersonalPlaybookStore,
  writePersonalPlaybookStore,
} from './personalPlaybook';
import { PersonalPlaybookManager } from '../components/playbook/PersonalPlaybookManager';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, val: string) => {
      map.set(key, val);
    },
  };
}

test('R140: BUILT_IN_PLAYBOOK_TEMPLATES includes Bobby Dean Playbook v2.0 and defaults safely on corrupt storage', () => {
  assert.ok(BUILT_IN_PLAYBOOK_TEMPLATES.length >= 4);
  assert.equal(BUILT_IN_PLAYBOOK_TEMPLATES[0].id, DEFAULT_PLAYBOOK_ID);
  assert.match(BUILT_IN_PLAYBOOK_TEMPLATES[0].name, /Bobby Dean/i);

  const storage = createMemoryStorage();
  storage.setItem(PERSONAL_PLAYBOOK_STORAGE_KEY, '{corrupt json');
  const recovered = readPersonalPlaybookStore(storage);
  assert.equal(recovered.activePlaybookId, DEFAULT_PLAYBOOK_ID);
  assert.equal(recovered.customPlaybooks.length, 0);

  storage.setItem(
    PERSONAL_PLAYBOOK_STORAGE_KEY,
    JSON.stringify({ activePlaybookId: 'nonexistent-id', customPlaybooks: ['bad'] }),
  );
  const sanitized = readPersonalPlaybookStore(storage);
  assert.equal(sanitized.activePlaybookId, DEFAULT_PLAYBOOK_ID);
  assert.equal(sanitized.customPlaybooks.length, 0);
});

test('R140: cloning a template and saving a custom playbook round-trips through user-intent storage', () => {
  const storage = createMemoryStorage();
  const bobbyTemplate = BUILT_IN_PLAYBOOK_TEMPLATES[0];
  const cloned = cloneTemplateToCustomPlaybook(bobbyTemplate, 'My Zelzate 3-4-2-1');
  cloned.preferredShape = '3-4-2-1';
  cloned.clubAims = 'Win promotion while cutting wage spend by 10%';

  const blank = createBlankCustomPlaybook('Youth Counter');
  assert.equal(blank.source, 'custom');

  writePersonalPlaybookStore(
    { activePlaybookId: cloned.id, customPlaybooks: [cloned, blank] },
    storage,
  );

  const loaded = readPersonalPlaybookStore(storage);
  assert.equal(loaded.activePlaybookId, cloned.id);
  assert.equal(loaded.customPlaybooks.length, 2);
  assert.equal(getAllPlaybooks(loaded).length, BUILT_IN_PLAYBOOK_TEMPLATES.length + 2);

  const active = getActivePlaybook(loaded);
  assert.equal(active.name, 'My Zelzate 3-4-2-1');
  assert.equal(active.preferredShape, '3-4-2-1');
});

test('R140: formatActivePlaybookForAnalyst outputs concise, zero-CA/PA philosophy block within budget', () => {
  const custom = cloneTemplateToCustomPlaybook(
    BUILT_IN_PLAYBOOK_TEMPLATES[1],
    'Pressing Youth Blueprint',
  );
  custom.clubAims = 'Finish top 6 with 3 academy graduates starting';
  const promptText = formatActivePlaybookForAnalyst(custom, 900);

  assert.match(promptText, /ACTIVE MANAGER PLAYBOOK: Pressing Youth Blueprint \(Custom\)/);
  assert.match(promptText, /Preferred Shape: 4-2-3-1 DM AM Wide/);
  assert.match(promptText, /Finish top 6 with 3 academy graduates starting/);
  assert.ok(promptText.length <= 900);
  assert.doesNotMatch(promptText, /\bCA\b|\bPA\b/);

  const compact = formatActivePlaybookForAnalyst(custom, 180);
  assert.ok(compact.length <= 180);
});

test('R140: PersonalPlaybookManager renders active playbook, templates, Use as Template, and New Custom actions', () => {
  const html = renderToStaticMarkup(React.createElement(PersonalPlaybookManager));
  assert.match(html, /Bobby Dean&#x27;s Playbook v2\.0/);
  assert.match(html, /Active for App &amp; AI Analyst/);
  assert.match(html, /Use as Template/);
  assert.match(html, /New Custom/);
  assert.match(html, /High-Press Youth Developer/);
  assert.match(html, /Pragmatic Low-Block Counter/);
});
