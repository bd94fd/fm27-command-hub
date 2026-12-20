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
import { makeComponentPlayer } from '../../test/componentFixtures';
import { buildEnrichedSquadRows, type EnrichedSquadRow } from '../../utils/squadViewHelpers';
import { SquadListFooter } from './SquadListFooter';

function makeRows(count: number): EnrichedSquadRow[] {
  const [template] = buildEnrichedSquadRows([makeComponentPlayer()]);
  return Array.from({ length: count }, (_, idx) => ({
    ...template,
    player: { ...template.player, id: `p-${idx + 1}`, name: `Player ${idx + 1}` },
  }));
}

describe('R591 SquadListFooter behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders nothing when all filtered rows are already visible', () => {
    const rows = makeRows(12);
    const { container } = render(
      <SquadListFooter filteredRows={rows} visibleRows={rows} setVisibleRowLimit={() => {}} />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('shows incremental button without Show All when remaining rows are <= 35', () => {
    const rows = makeRows(40);
    let currentLimit = 25;
    render(
      <SquadListFooter
        filteredRows={rows}
        visibleRows={rows.slice(0, 25)}
        setVisibleRowLimit={(updater) => {
          currentLimit = typeof updater === 'function' ? updater(currentLimit) : updater;
        }}
      />,
    );

    assert.ok(screen.getByText('Showing 25 of 40 players'));
    assert.equal(screen.queryByRole('button', { name: /Show All/i }), null);

    fireEvent.click(screen.getByRole('button', { name: 'Show 15 More' }));
    assert.equal(currentLimit, 40);
  });

  test('shows both Show 35 More and Show All when remaining rows exceed 35', () => {
    const rows = makeRows(90);
    let currentLimit = 25;
    render(
      <SquadListFooter
        filteredRows={rows}
        visibleRows={rows.slice(0, 25)}
        setVisibleRowLimit={(updater) => {
          currentLimit = typeof updater === 'function' ? updater(currentLimit) : updater;
        }}
      />,
    );

    assert.ok(screen.getByText('Showing 25 of 90 players'));
    fireEvent.click(screen.getByRole('button', { name: 'Show 35 More' }));
    assert.equal(currentLimit, 60);

    fireEvent.click(screen.getByRole('button', { name: 'Show All (90)' }));
    assert.equal(currentLimit, 90);
  });
});
