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
import type { PlayerRecord } from '../../types/fm27';
import { SquadDepthVerdictCard } from './SquadDepthVerdictCard';

describe('R760 SquadDepthVerdictCard', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('enforces 44px mobile height on filled slot buttons and empty fallback rows while preserving truncation and sm:block layout', () => {
    const selected: PlayerRecord[] = [];
    const players: PlayerRecord[] = [
      makeComponentPlayer({
        id: 'gk-1',
        name: 'David Raya',
        position: 'GK',
        age: 29,
        ability: 4.0,
        potential: 4.0,
      }),
      makeComponentPlayer({
        id: 'gk-2',
        name: 'Aaron Ramsdale',
        position: 'GK',
        age: 26,
        ability: 3.5,
        potential: 3.5,
      }),
      makeComponentPlayer({
        id: 'gk-3',
        name: 'Tommy Setford',
        position: 'GK',
        age: 19,
        ability: 2.5,
        potential: 4.0,
      }),
      makeComponentPlayer({
        id: 'st-1',
        name: 'Kai Havertz',
        position: 'ST (C)',
        age: 26,
        ability: 4.0,
        potential: 4.0,
      }),
    ];

    render(
      <SquadDepthVerdictCard
        players={players}
        onSelectPlayer={(player) => {
          selected.push(player);
        }}
      />,
    );

    const rayaBtn = screen.getByRole('button', { name: /David Raya/i });
    assert.ok(rayaBtn.className.includes('min-h-[44px]'));
    assert.ok(!rayaBtn.className.includes('min-h-[40px]'));
    assert.ok(rayaBtn.className.includes('sm:block'));

    const nameSpan = screen.getByText('David Raya');
    assert.ok(nameSpan.className.includes('truncate'));
    assert.ok(nameSpan.parentElement?.className.includes('min-w-0'));

    fireEvent.click(rayaBtn);
    assert.equal(selected.length, 1);
    assert.equal(selected[0].id, 'gk-1');

    // Empty fallback rows also align to 44px mobile height
    const missingRows = screen.getAllByText('Missing');
    assert.ok(missingRows.length > 0);
    for (const label of missingRows) {
      assert.ok(label.parentElement?.className.includes('min-h-[44px]'));
    }

    const noneRows = screen.getAllByText('None');
    assert.ok(noneRows.length > 0);
    for (const label of noneRows) {
      assert.ok(label.parentElement?.className.includes('min-h-[44px]'));
    }
  });
});
