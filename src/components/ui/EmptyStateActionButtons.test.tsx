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
} from '../../test/domTestHarness';
import { EMPTY_STATE_ACTION } from '../../utils/emptyStateCopy';
import { EmptyStateActionButtons } from './EmptyStateActionButtons';

describe('R728: EmptyStateActionButtons', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when both callbacks are omitted', () => {
    const { container } = render(<EmptyStateActionButtons />);
    assert.equal(container.innerHTML, '');
  });

  test('renders upload variant and canonical Try Sample Club button and dispatches clicks', () => {
    let importClicks = 0;
    let sampleClicks = 0;

    const { container } = render(
      <EmptyStateActionButtons
        onRequestImport={() => {
          importClicks += 1;
        }}
        onTrySampleClub={() => {
          sampleClicks += 1;
        }}
        importVariant="upload"
        className="justify-center pt-2"
      />,
    );

    const wrapper = container.firstElementChild as HTMLElement;
    assert.match(wrapper.className, /\bjustify-center\b/);
    assert.match(wrapper.className, /\bpt-2\b/);

    const importBtn = screen.getByRole('button', { name: 'Import .fm Save' });
    const sampleBtn = screen.getByRole('button', { name: 'Try Sample Club' });
    assert.match(importBtn.className, /\bmin-h-\[44px\]/);
    assert.match(importBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(importBtn.className, /\bmax-w-full\b/);
    assert.doesNotMatch(importBtn.className, /\bwhitespace-nowrap\b/);
    assert.match(sampleBtn.className, /\bmin-h-\[44px\]/);
    assert.match(sampleBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(sampleBtn.className, /\brounded-lg\b/);
    assert.doesNotMatch(sampleBtn.className, /\brounded-xl\b/);
    assert.match(sampleBtn.className, /\bpy-2\b/);
    assert.match(sampleBtn.className, /\bmax-w-full\b/);
    assert.doesNotMatch(sampleBtn.className, /\bwhitespace-nowrap\b/);

    fireEvent.click(importBtn);
    fireEvent.click(sampleBtn);
    assert.equal(importClicks, 1);
    assert.equal(sampleClicks, 1);
  });

  test('renders open-hub variant with EMPTY_STATE_ACTION label and omits sample club when undefined', () => {
    let importClicks = 0;

    render(
      <EmptyStateActionButtons
        onRequestImport={() => {
          importClicks += 1;
        }}
        importVariant="open-hub"
        className="mt-3.5 justify-center"
      />,
    );

    const importBtn = screen.getByRole('button', { name: EMPTY_STATE_ACTION });
    fireEvent.click(importBtn);
    assert.equal(importClicks, 1);
    assert.equal(screen.queryByRole('button', { name: /Try Sample Club|Loading…/ }), null);
  });

  test('renders sample club only when onRequestImport is omitted and disables while loading', () => {
    let sampleClicks = 0;

    const { rerender } = render(
      <EmptyStateActionButtons
        onTrySampleClub={() => {
          sampleClicks += 1;
        }}
      />,
    );

    assert.equal(screen.queryByRole('button', { name: /Import \.fm Save|Open Hub/i }), null);
    fireEvent.click(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(sampleClicks, 1);

    rerender(
      <EmptyStateActionButtons
        onRequestImport={() => {}}
        onTrySampleClub={() => {
          sampleClicks += 1;
        }}
        isLoadingSampleClub
      />,
    );

    const loadingBtn = screen.getByRole('button', { name: 'Loading…' }) as HTMLButtonElement;
    assert.equal(loadingBtn.disabled, true);
    assert.equal(loadingBtn.getAttribute('aria-busy'), 'true');
    fireEvent.click(loadingBtn);
    assert.equal(sampleClicks, 1);
  });

  test('supports neutral secondary importTone without emerald fill', () => {
    let importClicks = 0;
    render(
      <EmptyStateActionButtons
        onRequestImport={() => {
          importClicks += 1;
        }}
        importVariant="upload"
        importTone="secondary"
      />,
    );

    const importBtn = screen.getByRole('button', { name: 'Import .fm Save' });
    assert.doesNotMatch(importBtn.className, /bg-emerald-/);
    assert.match(importBtn.className, /\brounded-lg\b/);
    assert.doesNotMatch(importBtn.className, /\brounded-xl\b/);
    fireEvent.click(importBtn);
    assert.equal(importClicks, 1);
  });
});
