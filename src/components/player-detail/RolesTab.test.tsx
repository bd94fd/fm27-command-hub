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
} from '../../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../../test/componentFixtures';
import { analyzePlayerCard } from '../../utils/playerCardAnalysis';
import { RolesTab } from './RolesTab';

describe('RolesTab', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1024, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders positional familiarity map, top IP/OOP roles, and custom scout notes', () => {
    const squad = makeComponentSquad();
    const player = makeComponentPlayer({
      id: 'roles-player-1',
      uid: 4101,
      name: 'Bram Vermeer',
      notes: 'Natural inside forward who presses aggressively from the left.',
    });
    const analysis = analyzePlayerCard(player, [...squad, player], null);

    render(<RolesTab player={player} analysis={analysis} />);

    assert.ok(screen.getByText('FM27 Positional Familiarity Map'));
    assert.ok(screen.getByText('18–20 = Natural · 15–17 = Accomplished · 12–14 = Competent'));
    assert.ok(screen.getAllByText(/\/20$/).length >= 10);

    assert.ok(screen.getByText('Top In-Possession (IP) Roles'));
    assert.ok(screen.getByText('Top Out-of-Possession (OOP) Roles'));
    assert.ok(analysis.topIpRoles.length > 0);
    assert.ok(analysis.topOopRoles.length > 0);
    assert.ok(screen.getAllByText(analysis.topIpRoles[0]!.role.name).length >= 1);
    assert.ok(screen.getAllByText(analysis.topOopRoles[0]!.role.name).length >= 1);

    assert.ok(screen.getByText('Scout & Tactical Notes'));
    assert.ok(screen.getByText('Natural inside forward who presses aggressively from the left.'));
  });

  test('renders default synced note fallback when player notes are empty', () => {
    const player = makeComponentPlayer({
      id: 'roles-player-2',
      uid: 4102,
      name: 'Kobe Peeters',
      notes: '',
    });
    const analysis = analyzePlayerCard(player, [player], null);

    render(<RolesTab player={player} analysis={analysis} />);

    assert.ok(screen.getByText('Synced directly from FM27 save.'));
  });
});
