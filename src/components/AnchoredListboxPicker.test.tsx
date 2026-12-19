/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { AnalystLevelPicker } from './analyst/AnalystLevelPicker';
import { MobileViewLensPicker, type MobileViewLensOption } from './mobile/MobileViewLensPicker';
import { COMPACT_SHELL_MEDIA_QUERY } from '../utils/viewportBreakpoints';

const LENS_OPTIONS: readonly MobileViewLensOption<'overview' | 'tactics' | 'depth'>[] = [
  { id: 'overview', label: 'Overview', detail: 'High-level squad summary' },
  { id: 'tactics', label: 'Tactics', detail: 'Role fit and formation' },
  { id: 'depth', label: 'Depth', detail: 'Positional cover matrix' },
];

describe('AnchoredListboxPicker (via AnalystLevelPicker and MobileViewLensPicker)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('AnalystLevelPicker opens desktop dialog with SectionHeading, navigates via keyboard, selects option, and restores focus', () => {
    const selected: string[] = [];
    render(
      <AnalystLevelPicker
        value="deep_high"
        onChange={(next) => {
          selected.push(next);
        }}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Analyst Reasoning Depth:/i });
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog');

    fireEvent.click(trigger);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');

    const dialog = screen.getByRole('dialog');
    const heading = dialog.querySelector('h3');
    assert.ok(heading);
    assert.match(heading.className, /heading-eyebrow/);
    assert.equal(heading.textContent, 'Analyst Reasoning Level');

    const options = screen.getAllByRole('option');
    assert.equal(options.length, 3);
    assert.equal(options[1]?.getAttribute('aria-selected'), 'true');
    assert.equal(options[1]?.getAttribute('tabindex'), '0');

    // Navigate down with ArrowDown and commit with Enter
    fireEvent.keyDown(options[1]!, { key: 'ArrowDown' });
    assert.equal(options[2]?.getAttribute('tabindex'), '0');
    fireEvent.keyDown(options[2]!, { key: 'Enter' });

    assert.deepEqual(selected, ['max_xhigh']);
    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(harness.document.activeElement, trigger);
  });

  test('MobileViewLensPicker opens MobileSheetFrame on narrow viewport and selects option', () => {
    harness.cleanup();
    harness = createComponentTestHarness({
      width: 390,
      height: 844,
      matchMedia: (query) => query === COMPACT_SHELL_MEDIA_QUERY,
    });

    const selected: string[] = [];
    render(
      <MobileViewLensPicker
        options={LENS_OPTIONS}
        activeId="overview"
        onChange={(next) => {
          selected.push(next);
        }}
        prefix="Lens"
        dialogTitle="Select Lens"
        dialogSubtitle="Switch between squad views."
      />,
    );

    const trigger = screen.getByRole('button', { name: 'Lens: Overview' });
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    const heading = dialog.querySelector('h3');
    assert.ok(heading);
    assert.match(heading.className, /heading-card/);
    assert.equal(heading.textContent, 'Select Lens');
    assert.ok(screen.getByText('Switch between squad views.'));

    const tacticsOption = screen.getByRole('option', { name: /Tactics/i });
    fireEvent.click(tacticsOption);

    assert.deepEqual(selected, ['tactics']);
    assert.equal(screen.queryByRole('dialog'), null);
  });

  test('desktop close IconButton closes dialog and restores focus to trigger', () => {
    render(
      <MobileViewLensPicker
        options={LENS_OPTIONS}
        activeId="overview"
        onChange={() => {}}
        prefix="View"
        dialogTitle="Choose View"
      />,
    );

    const trigger = screen.getByRole('button', { name: 'View: Overview' });
    fireEvent.click(trigger);

    const closeBtn = screen.getByRole('button', { name: 'Close Choose View' });
    fireEvent.click(closeBtn);

    assert.equal(screen.queryByRole('dialog'), null);
    assert.equal(harness.document.activeElement, trigger);
  });

  test('R531: AnalystLevelPicker opens MobileSheetFrame on 844x390 landscape touch viewport', () => {
    harness.cleanup();
    harness = createComponentTestHarness({
      width: 844,
      height: 390,
      matchMedia: (query) => query === COMPACT_SHELL_MEDIA_QUERY,
    });

    render(<AnalystLevelPicker value="deep_high" onChange={() => {}} />);

    const trigger = screen.getByRole('button', { name: /Analyst Reasoning Depth:/i });
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    const heading = dialog.querySelector('h3');
    assert.ok(heading);
    assert.match(heading.className, /heading-card/);
    assert.ok(screen.getByRole('option', { name: /Max Synthesis/i }));
  });

  test('R531: short desktop viewport (1280x420) clamps dialog maxHeight and enables internal listbox scrolling', () => {
    harness.cleanup();
    harness = createComponentTestHarness({
      width: 1280,
      height: 420,
      matchMedia: () => false,
    });

    render(<AnalystLevelPicker value="deep_high" onChange={() => {}} />);

    const trigger = screen.getByRole('button', { name: /Analyst Reasoning Depth:/i });
    trigger.getBoundingClientRect = () =>
      ({
        top: 60,
        bottom: 92,
        left: 900,
        right: 1020,
        width: 120,
        height: 32,
        x: 900,
        y: 60,
        toJSON: () => ({}),
      }) as DOMRect;

    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog') as HTMLElement;
    assert.equal(dialog.style.maxHeight, '314px');
    assert.match(dialog.className, /\bflex\b/);
    assert.match(dialog.className, /\bflex-col\b/);

    const listbox = screen.getByRole('listbox');
    const scrollWrapper = listbox.parentElement;
    assert.ok(scrollWrapper);
    assert.match(scrollWrapper.className, /overflow-y-auto/);
    assert.match(scrollWrapper.className, /min-h-0/);
  });
});
