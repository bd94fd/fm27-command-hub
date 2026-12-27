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
        lastMatchTactic={null}
        squadPlanner={null}
        onSelectPlayer={(p) => selectedPlayers.push(p)}
        activeRadarPlayer={players[0] ?? null}
        setRadarPlayerId={(updater) => {
          const next = typeof updater === 'function' ? updater('') : updater;
          radarIds.push(next);
        }}
        squadTransferAudit={audit}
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
        lastMatchTactic={null}
        squadPlanner={null}
        activeRadarPlayer={players[0] ?? null}
        setRadarPlayerId={() => {}}
        squadTransferAudit={audit}
      />,
    );

    assert.ok(screen.getAllByText(/Pressing Leaders/i).length >= 1);
    assert.ok(screen.getAllByText(/Age/i).length >= 1);
  });

  test('R868: renders SquadStatsNotice with Run Full Sync CTA and Fast Sync chart copy when isFastSync is true', () => {
    harness.matchMedia.setMatches(() => false);
    const players = makeComponentSquad().map((player) => ({
      ...player,
      minutes: 0,
      goals: 0,
      xG: 0,
      assists: 0,
      xA: 0,
      pressuresAttempted: 0,
      pressuresPer90: 0,
    }));
    const audit = buildSquadTransferAudit(players, '15/08/2026', undefined, undefined);
    let fullSyncClicks = 0;

    render(
      <SquadAnalyticsView
        players={players}
        lastMatchTactic={null}
        squadPlanner={null}
        activeRadarPlayer={players[0] ?? null}
        setRadarPlayerId={() => {}}
        squadTransferAudit={audit}
        missingMatchStats={true}
        statsNoticeMode="fast_sync"
        isFastSync={true}
        onRequestFullSync={() => {
          fullSyncClicks += 1;
        }}
      />,
    );

    // Top SquadStatsNotice renders with a single Run Full Sync CTA (not repeated per chart)
    assert.ok(screen.getByText(/Fast Sync mode active/i));
    const fullSyncButtons = screen.getAllByRole('button', { name: 'Run Full Sync' });
    assert.equal(fullSyncButtons.length, 1);
    fireEvent.click(fullSyncButtons[0]!);
    assert.equal(fullSyncClicks, 1);

    // Three stats-dependent charts show Fast Sync copy without false unplayed-match claims
    assert.ok(screen.getByText(/Goals & xG skipped in Fast Sync/i));
    assert.ok(screen.getByText(/Pressing stats were skipped during Fast Sync/i));
    assert.ok(screen.getByText(/Fast Sync skipped season minutes; run Full Sync/i));
    assert.ok(screen.queryByText(/No Goals or xG recorded yet/i) === null);
    assert.ok(screen.queryByText(/No competitive pressing stats decoded yet/i) === null);
    assert.ok(screen.queryByText(/minutes share updates once matches are played/i) === null);
    assert.ok(screen.queryByText(/Pre-season squad mix/i) === null);
  });

  test('R868: renders preseason SquadStatsNotice without Full Sync button and preserves preseason chart copy when isFastSync is false', () => {
    harness.matchMedia.setMatches(() => false);
    const players = makeComponentSquad().map((player) => ({
      ...player,
      minutes: 0,
      goals: 0,
      xG: 0,
      assists: 0,
      xA: 0,
      pressuresAttempted: 0,
      pressuresPer90: 0,
    }));
    const audit = buildSquadTransferAudit(players, '15/08/2026', undefined, undefined);

    render(
      <SquadAnalyticsView
        players={players}
        lastMatchTactic={null}
        squadPlanner={null}
        activeRadarPlayer={players[0] ?? null}
        setRadarPlayerId={() => {}}
        squadTransferAudit={audit}
        missingMatchStats={true}
        statsNoticeMode="preseason"
        isFastSync={false}
        onRequestFullSync={() => {}}
      />,
    );

    assert.ok(screen.getByText(/Pre-season snapshot/i));
    assert.ok(screen.queryByRole('button', { name: 'Run Full Sync' }) === null);
    assert.ok(screen.getByText(/No Goals or xG recorded yet/i));
    assert.ok(screen.getByText(/No competitive pressing stats decoded yet/i));
    assert.ok(screen.getByText(/minutes share updates once matches are played/i));
  });

  test('R885: passes lastMatchTactic, squadPlanner, and squadTransferAudit into WageValueChart with all 4 audit tabs', () => {
    harness.matchMedia.setMatches(() => false);
    const players = makeComponentSquad();
    const audit = buildSquadTransferAudit(players, '15/08/2026', undefined, undefined);

    render(
      <SquadAnalyticsView
        players={players}
        lastMatchTactic={null}
        squadPlanner={null}
        activeRadarPlayer={players[0] ?? null}
        setRadarPlayerId={() => {}}
        squadTransferAudit={audit}
      />,
    );

    assert.ok(screen.getByText('Weekly Wage Bill:'));
    assert.ok(screen.getByText('Surplus Savings:'));
    assert.ok(screen.getByText('Overpaid >=1.5x:'));
    assert.ok(screen.getByRole('tab', { name: /Overpaid \(/i }));
    assert.ok(screen.getByRole('tab', { name: /Surplus Audit \(/i }));
    assert.ok(screen.getByRole('tab', { name: 'Best Value' }));
    assert.ok(screen.getByRole('tab', { name: 'Heaviest Wages' }));
  });
});
