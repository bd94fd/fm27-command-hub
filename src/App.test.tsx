/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  render,
  screen,
  type ComponentTestHarness,
} from './test/domTestHarness';
import App, { preloadCommandHubApp } from './App';
import { buildShareSummary, encodeShareSummary } from './utils/shareSummary';

describe('R359 root entry App router', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders SharedReportView directly for ?share= links without mounting CommandHubApp', async () => {
    const summary = buildShareSummary({
      clubName: 'KVV Zelzate',
      saveDate: '14 Feb 2027',
      players: [{ name: 'Alex Mercer', position: 'ST', rating: 7.45 }],
      staff: [{ id: 1 }],
      generatedAt: new Date('2026-12-15T10:00:00Z'),
    });
    const token = encodeShareSummary(summary);
    assert.ok(token, 'Expected encoded share token');

    harness.window.history.replaceState({}, '', `/?share=${encodeURIComponent(token)}`);
    render(<App />);

    const heading = await screen.findByText('KVV Zelzate', {}, { timeout: 5000 });
    assert.ok(heading);
  });

  test('preloadCommandHubApp resolves the lazy CommandHubApp module', async () => {
    const mod = await preloadCommandHubApp();
    assert.equal(typeof mod.CommandHubApp, 'function');
    assert.equal(mod.default, mod.CommandHubApp);
  });
});
