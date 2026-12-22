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
import type { ShortlistRecord } from '../types/fm27';
import { BulkSelectionBar, getBulkSelectionBarOffset } from './BulkSelectionBar';

const SHORTLISTS: ShortlistRecord[] = [
  {
    id: 'sl-1',
    name: 'Summer Strikers',
    description: 'Primary striker targets',
    playerIds: ['p-1', 'p-2'],
    createdAt: '2026-08-01T00:00:00Z',
  },
];

describe('R723 BulkSelectionBar interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('computes compare-dock stacking offsets and renders null when selectedCount is 0', () => {
    assert.equal(getBulkSelectionBarOffset(false).dockStacked, false);
    assert.equal(getBulkSelectionBarOffset(true).dockStacked, true);

    render(<BulkSelectionBar selectedCount={0} onClear={() => {}} />);
    assert.equal(screen.queryByTestId('bulk-selection-bar'), null);
  });

  test('opens shortlist picker, handles existing shortlist selection and quick-create submission, and fires all bulk action buttons', () => {
    const addedTo: string[] = [];
    const created: Array<{ name: string; desc: string }> = [];
    let pinCalls = 0;
    let unpinCalls = 0;
    let removeCalls = 0;
    let compareCalls = 0;
    let exportCalls = 0;
    let clearCalls = 0;

    const view = render(
      <BulkSelectionBar
        selectedCount={2}
        onClear={() => {
          clearCalls += 1;
        }}
        shortlists={SHORTLISTS}
        onAddToShortlist={(id) => addedTo.push(id)}
        onCreateShortlistAndAdd={(name, desc) => created.push({ name, desc })}
        allSelectedPinned={false}
        onBulkPin={() => {
          pinCalls += 1;
        }}
        onBulkUnpin={() => {
          unpinCalls += 1;
        }}
        onBulkRemoveFromList={() => {
          removeCalls += 1;
        }}
        onBulkAddToCompare={() => {
          compareCalls += 1;
        }}
        onExportSelectedCsv={() => {
          exportCalls += 1;
        }}
        hasCompareDock={true}
      />,
    );

    const bar = screen.getByTestId('bulk-selection-bar');
    assert.equal(bar.getAttribute('data-stacked'), 'true');
    assert.ok(screen.getByText('2 selected'));

    // Open shortlist picker and pick existing shortlist
    fireEvent.click(screen.getByRole('button', { name: /Add to Shortlist/i }));
    assert.ok(screen.getByRole('dialog', { name: 'Choose custom shortlist' }));
    fireEvent.click(screen.getByRole('button', { name: /Summer Strikers/i }));
    assert.deepEqual(addedTo, ['sl-1']);
    assert.equal(screen.queryByRole('dialog', { name: 'Choose custom shortlist' }), null);

    // Re-open picker and submit quick-create form
    fireEvent.click(screen.getByRole('button', { name: /Add to Shortlist/i }));
    const input = screen.getByLabelText('New shortlist name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  Winter Midfielders  ' } });
    fireEvent.submit(input.closest('form')!);
    assert.deepEqual(created, [{ name: 'Winter Midfielders', desc: '' }]);
    assert.equal(screen.queryByRole('dialog', { name: 'Choose custom shortlist' }), null);

    // Bulk action buttons
    fireEvent.click(screen.getByRole('button', { name: /Pin All/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Remove$/i }));
    fireEvent.click(screen.getByRole('button', { name: /\+ Compare/i }));
    fireEvent.click(screen.getByRole('button', { name: /Export Selected CSV/i }));
    assert.equal(pinCalls, 1);
    assert.equal(removeCalls, 1);
    assert.equal(compareCalls, 1);
    assert.equal(exportCalls, 1);

    // Unpin All branch + empty shortlists message + Clear button
    view.rerender(
      <BulkSelectionBar
        selectedCount={1}
        onClear={() => {
          clearCalls += 1;
        }}
        shortlists={[]}
        onCreateShortlistAndAdd={(name, desc) => created.push({ name, desc })}
        allSelectedPinned={true}
        onBulkPin={() => {
          pinCalls += 1;
        }}
        onBulkUnpin={() => {
          unpinCalls += 1;
        }}
        hasCompareDock={false}
      />,
    );
    assert.equal(screen.getByTestId('bulk-selection-bar').getAttribute('data-stacked'), 'false');
    fireEvent.click(screen.getByRole('button', { name: /Unpin All/i }));
    assert.equal(unpinCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: /Add to Shortlist/i }));
    assert.ok(screen.getByText(/No custom shortlists yet/i));
    fireEvent.click(screen.getByRole('button', { name: /^Clear$/i }));
    assert.equal(clearCalls, 1);
  });
});
