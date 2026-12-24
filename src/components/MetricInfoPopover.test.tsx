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

  test('R649: custom trigger renders without native title, lists structured items, and restores focus on Escape', () => {
    render(
      <MetricInfoPopover
        title="Additional traits"
        description="2 additional recommended trait actions:"
        items={[
          { label: '+ Cuts Inside', detail: 'High dribbling and flair' },
          { label: '- Dwells On Ball', detail: 'Slows transition tempo' },
        ]}
        ariaLabel="Show 2 more trait recommendations"
        triggerClassName="rounded-md border px-2 py-0.5 text-xs font-semibold"
        triggerContent="+2 more"
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Show 2 more trait recommendations' });
    assert.equal(trigger.getAttribute('title'), null);
    assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(trigger.getAttribute('aria-controls'), null);
    assert.equal(trigger.textContent?.trim(), '+2 more');

    fireEvent.click(trigger);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    const dialogId = trigger.getAttribute('aria-controls');
    assert.ok(dialogId, 'Expected aria-controls when popover is open');

    const dialog = screen.getByRole('dialog', { name: 'Additional traits' });
    assert.equal(dialog.id, dialogId);
    assert.match(dialog.textContent ?? '', /2 additional recommended trait actions:/);
    assert.match(dialog.textContent ?? '', /\+ Cuts Inside/);
    assert.match(dialog.textContent ?? '', /High dribbling and flair/);
    assert.match(dialog.textContent ?? '', /- Dwells On Ball/);
    assert.match(dialog.textContent ?? '', /Slows transition tempo/);

    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: 'Additional traits' }), null);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, trigger);
  });

  test('R649: custom trigger opens MobileSheetFrame with structured items on narrow viewports', () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });

    render(
      <MetricInfoPopover
        title="Intensity Audit"
        items={[{ label: 'Injured player on double load' }, { label: 'Low natural fitness (9)' }]}
        ariaLabel="Explain intensity audit"
        triggerClassName="rounded-md border px-2 py-0.5 text-xs font-semibold"
        triggerContent="Lower to Half"
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Explain intensity audit' });
    assert.equal(trigger.getAttribute('title'), null);
    assert.match(trigger.className, /min-h-\[44px\]/);
    assert.match(trigger.className, /min-w-\[44px\]/);

    fireEvent.click(trigger);
    const sheet = screen.getByRole('dialog', { name: 'Intensity Audit' });
    assert.match(sheet.textContent ?? '', /Injured player on double load/);
    assert.match(sheet.textContent ?? '', /Low natural fitness \(9\)/);

    // Close mobile sheet via close button
    fireEvent.click(screen.getByRole('button', { name: 'Close Intensity Audit explanation' }));
    assert.equal(screen.queryByRole('dialog', { name: 'Intensity Audit' }), null);
  });

  test('desktop Close button restores focus, stops panel click propagation, and supports info icon & triggerTone', () => {
    let parentClicks = 0;

    render(
      <div onClick={() => (parentClicks += 1)}>
        <MetricInfoPopover
          title="Pressing Load"
          description="Measures high-intensity sprints per 90."
          howToRead="Higher scores demand deeper squad rotation."
          icon="info"
          triggerTone="warning"
          triggerContent="Load Info"
          ariaLabel="Explain Pressing Load"
        />
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Explain Pressing Load' });
    fireEvent.click(trigger);
    assert.equal(parentClicks, 0);

    const dialog = screen.getByRole('dialog', { name: 'Pressing Load' });
    assert.match(dialog.textContent ?? '', /Higher scores demand deeper squad rotation\./);

    fireEvent.click(dialog);
    assert.equal(parentClicks, 0, 'Clicking inside desktop popover must stopPropagation');

    fireEvent.click(screen.getByRole('button', { name: 'Close Pressing Load explanation' }));
    assert.equal(screen.queryByRole('dialog', { name: 'Pressing Load' }), null);
    assert.equal(document.activeElement, trigger);
  });
});
