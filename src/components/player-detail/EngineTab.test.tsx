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
import { makeComponentPlayer, makeComponentSquad } from '../../test/componentFixtures';
import { analyzePlayerCard, type PlayerCardAnalysis } from '../../utils/playerCardAnalysis';
import { EngineTab } from './EngineTab';

describe('R723 EngineTab interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders KPI strip, toggles mobile visuals disclosure, and switches teammate comparison', () => {
    const squad = makeComponentSquad();
    const player = squad[squad.length - 1]!;
    const teammate = squad[0]!;
    const analysis = analyzePlayerCard(player, squad, null);
    const compareChanges: string[] = [];

    render(
      <EngineTab
        player={player}
        analysis={analysis}
        squadPlayers={squad}
        effectiveIpRole="Channel Forward"
        effectiveOopRole="Pressing Centre Forward"
        highlightedPrimaryKeys={new Set(['pace', 'finishing'])}
        compareCandidates={[teammate]}
        comparePlayerId="__AUTO__"
        onComparePlayerChange={(id) => compareChanges.push(id)}
        resolvedComparePlayer={teammate}
      />,
    );

    assert.ok(screen.getByText(/Role Profile ·/));
    assert.ok(screen.getAllByText('Physical').length >= 1);
    assert.ok(screen.getByText('Speed Index'));
    assert.ok(screen.getByText('Aerial Index'));
    assert.ok(screen.getByText('Durability'));

    const toggleBtn = screen.getByRole('button', { name: /More visuals & teammate radar/i });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText('Hide'));

    const compareSelect = screen.getByLabelText('Compare with teammate');
    fireEvent.change(compareSelect, { target: { value: teammate.id } });
    fireEvent.change(compareSelect, { target: { value: '__NONE__' } });
    assert.deepEqual(compareChanges, [teammate.id, '__NONE__']);

    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  });

  test('renders missing-attribute fallbacks and hides teammate select when compareCandidates is empty', () => {
    const barePlayer = makeComponentPlayer({
      id: 'bare-1',
      uid: 9999,
      name: 'Unscouted Youth',
      attributes: {},
    });
    const baseAnalysis = analyzePlayerCard(barePlayer, [barePlayer], null);
    const nullPhysicalAnalysis: PlayerCardAnalysis = {
      ...baseAnalysis,
      physical: {
        ...baseAnalysis.physical,
        score: null,
        speedIndex: null,
        aerialIndex: null,
        durability: {
          ...baseAnalysis.physical.durability,
          stamina: null,
          naturalFitness: null,
        },
      },
      squadDepth: null,
    };

    render(
      <EngineTab
        player={barePlayer}
        analysis={nullPhysicalAnalysis}
        squadPlayers={[barePlayer]}
        effectiveIpRole="Channel Forward"
        effectiveOopRole="Pressing Centre Forward"
        highlightedPrimaryKeys={new Set()}
        compareCandidates={[]}
        comparePlayerId="__NONE__"
        onComparePlayerChange={() => {}}
        resolvedComparePlayer={null}
      />,
    );

    assert.equal(screen.queryByLabelText('Compare with teammate'), null);
    assert.ok(screen.getAllByText('--').length >= 3);
  });
});
