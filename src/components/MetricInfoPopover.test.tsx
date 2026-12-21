/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import {
  resetDeveloperDiagnosticsSessionForTests,
  setDeveloperDiagnosticsEnabled,
} from '../utils/developerDiagnostics';
import { MetricInfoPopover } from './MetricInfoPopover';

describe('R641: MetricInfoPopover QA provenance gating', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    resetDeveloperDiagnosticsSessionForTests();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    resetDeveloperDiagnosticsSessionForTests();
    harness.cleanup();
  });

  test('hides verification tier badge and patch note on desktop popover when diagnostics are off and shows them reactively when toggled on', () => {
    render(<MetricInfoPopover metricId="meta_score" />);

    fireEvent.click(screen.getByRole('button', { name: 'Explain Meta Score' }));
    const dialog = screen.getByRole('dialog', { name: 'Meta Score' });

    assert.match(dialog.textContent ?? '', /ceiling/i);
    assert.doesNotMatch(dialog.textContent ?? '', /Community Benchmark/);
    assert.doesNotMatch(dialog.textContent ?? '', /Personal Heuristic/);
    assert.doesNotMatch(dialog.textContent ?? '', /\bheuristic\b|\bheadroom\b/i);

    act(() => {
      setDeveloperDiagnosticsEnabled(true);
    });
    assert.match(dialog.textContent ?? '', /Community Benchmark/);
    assert.match(dialog.textContent ?? '', /Personal Heuristic/);

    act(() => {
      setDeveloperDiagnosticsEnabled(false);
    });
    assert.doesNotMatch(dialog.textContent ?? '', /Community Benchmark/);
    assert.doesNotMatch(dialog.textContent ?? '', /Personal Heuristic/);
  });

  test('hides verification tier badge and patch note on mobile sheet when diagnostics are off and shows them when toggled on', () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });

    render(<MetricInfoPopover metricId="meta_score" />);

    fireEvent.click(screen.getByRole('button', { name: 'Explain Meta Score' }));
    const dialog = screen.getByRole('dialog', { name: 'Meta Score' });

    assert.doesNotMatch(dialog.textContent ?? '', /Community Benchmark/);
    assert.doesNotMatch(dialog.textContent ?? '', /Personal Heuristic/);

    act(() => {
      setDeveloperDiagnosticsEnabled(true);
    });
    assert.match(dialog.textContent ?? '', /Community Benchmark/);
    assert.match(dialog.textContent ?? '', /Personal Heuristic/);
  });
});
