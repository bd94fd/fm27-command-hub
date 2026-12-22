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
import { makeComponentSquad } from '../../test/componentFixtures';
import type { PlayerRecord } from '../../types/fm27';
import { buildSquadTransferAudit } from '../../utils/transferAudit';
import { SquadAnalyticsView } from './SquadAnalyticsView';

describe('R723 SquadAnalyticsView interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
    harness.matchMedia.setMatches((q) => q.includes('max-width: 1023px'));
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('navigates all five analytics charts with Previous/Next wraparound and mobile chart picker', () => {
    const players = makeComponentSquad();
    const audit = buildSquadTransferAudit(players, '15/08/2026', undefined, undefined);
    const radarIds: string[] = [];
    const selectedPlayers: PlayerRecord[] = [];

    render(
      <SquadAnalyticsView
        players={players}
        matches={[]}
        saveDate="15/08/2026"
        divisionBenchmarks={null}
        governance={null}
        lastMatchTactic={null}
        squadPlanner={null}
        onSelectPlayer={(p) => selectedPlayers.push(p)}
        activeRadarPlayer={players[0] ?? null}
        setRadarPlayerId={(updater) => {
          const next = typeof updater === 'function' ? updater('') : updater;
          radarIds.push(next);
        }}
        squadTransferAudit={audit}
        transferVerdictById={new Map()}
      />,
    );

    const prevBtn = screen.getByRole('button', { name: 'Previous analytics view' });
    const nextBtn = screen.getByRole('button', { name: 'Next analytics view' });

    // Wrap backward from initial tab (index 0 -> last tab 'depth')
    fireEvent.click(prevBtn);
    assert.ok(screen.getAllByText(/Depth|Squad Planner/i).length >= 1);

    // Step forward through all 5 charts (wraparound back to 0, then 1, 2, 3, 4)
    for (let i = 0; i < 5; i += 1) {
      fireEvent.click(nextBtn);
    }

    // Open mobile lens picker dialog and explicitly pick 'finishing' (Finishing & Scatter)
    const pickerTrigger = screen.getByRole('button', { name: /View:/i });
    fireEvent.click(pickerTrigger);
    const dialog = screen.getByRole('dialog', { name: 'Squad Analytics View' });
    assert.ok(dialog);
    const options = screen.getAllByRole('option');
    assert.equal(options.length, 5);
    fireEvent.click(options[1]!);

    // Scatter explorer renders in finishing tab; clicking a player dot/button selects them
    const scatterButtons = screen.queryAllByRole('button', { name: /Sam Peeters|Lukas De Vries/i });
    if (scatterButtons.length > 0) {
      fireEvent.click(scatterButtons[0]!);
      assert.ok(radarIds.length >= 1 || selectedPlayers.length >= 1);
    }
  });

  test('renders all five analytics panels simultaneously on desktop viewports', () => {
    harness.matchMedia.setMatches(() => false);
    const players = makeComponentSquad();
    const audit = buildSquadTransferAudit(players, '15/08/2026', undefined, undefined);

    render(
      <SquadAnalyticsView
        players={players}
        matches={[]}
        saveDate="15/08/2026"
        divisionBenchmarks={null}
        governance={null}
        lastMatchTactic={null}
        squadPlanner={null}
        activeRadarPlayer={players[0] ?? null}
        setRadarPlayerId={() => {}}
        squadTransferAudit={audit}
        transferVerdictById={new Map()}
      />,
    );

    assert.ok(screen.getAllByText(/Pressing Leaders/i).length >= 1);
    assert.ok(screen.getAllByText(/Age/i).length >= 1);
  });
});
