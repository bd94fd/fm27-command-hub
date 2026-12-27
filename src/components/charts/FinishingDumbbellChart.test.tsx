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
import { FinishingDumbbellChart } from './FinishingDumbbellChart';

describe('FinishingDumbbellChart behavioral DOM tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders empty state for Goals vs xG and Assists vs xA when no output is recorded', () => {
    render(
      <FinishingDumbbellChart
        players={[makeComponentPlayer({ goals: 0, xG: 0, assists: 0, xA: 0 })]}
      />,
    );

    assert.ok(screen.getByText(/No Goals or xG recorded yet/i));
    fireEvent.click(screen.getByRole('tab', { name: 'Assists vs xA' }));
    assert.ok(screen.getByText(/No Assists or xA recorded yet/i));
  });

  test('R868: renders Fast Sync empty-state copy without claiming zero matches or repeating Run Full Sync buttons', () => {
    render(
      <FinishingDumbbellChart
        players={[makeComponentPlayer({ goals: 0, xG: 0, assists: 0, xA: 0 })]}
        isFastSync={true}
      />,
    );

    assert.ok(screen.getByText(/Goals & xG skipped in Fast Sync/i));
    assert.ok(screen.getByText(/Fast Sync skipped season match stats/i));
    assert.ok(screen.queryByText(/No Goals or xG recorded yet/i) === null);
    assert.ok(screen.queryByText(/Once competitive matches are played/i) === null);
    assert.ok(screen.queryByRole('button', { name: /Run Full Sync/i }) === null);

    fireEvent.click(screen.getByRole('tab', { name: 'Assists vs xA' }));
    assert.ok(screen.getByText(/Assists & xA skipped in Fast Sync/i));
    assert.ok(screen.queryByText(/No Assists or xA recorded yet/i) === null);
  });

  test('renders Goals vs xG and Assists vs xA rows and invokes onSelectPlayer on click', () => {
    const selected: string[] = [];
    const hot = makeComponentPlayer({
      id: 'p-hot',
      name: 'Sam Peeters',
      position: 'ST (C)',
      goals: 12,
      xG: 8.5,
      assists: 4,
      xA: 2.1,
    });
    const cold = makeComponentPlayer({
      id: 'p-cold',
      name: 'Kobe Wouters',
      position: 'AM (C)',
      goals: 2,
      xG: 5.4,
      assists: 1,
      xA: 3.8,
    });

    render(
      <FinishingDumbbellChart
        players={[hot, cold]}
        onSelectPlayer={(player) => selected.push(player.id)}
      />,
    );

    assert.ok(screen.getByText('Sam Peeters'));
    assert.ok(screen.getByText('Kobe Wouters'));
    assert.ok(screen.getByText(/12 G \/ 8\.50 xG/));
    fireEvent.click(screen.getByText('Sam Peeters'));
    assert.deepEqual(selected, ['p-hot']);

    fireEvent.click(screen.getByRole('tab', { name: 'Assists vs xA' }));
    assert.ok(screen.getByText(/4 A \/ 2\.10 xA/));
  });
});
