/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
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
import { PitchZoneHeatmap } from '../charts/PitchZoneHeatmap';
import { FinishingDumbbellChart } from '../charts/FinishingDumbbellChart';
import {
  InteractiveScatterExplorer,
  SquadDepthAndPlannerChart,
} from '../charts/SquadScatterAndPlannerCharts';
import { PressingLeadersCard } from '../charts/PressingLeadersCard';
import { AgeMinutesCurveChart } from '../charts/AgeMinutesCurveChart';
import { WageValueChart } from '../charts/WageValueAndPulseCharts';
import { SquadDepthVerdictCard } from './SquadDepthVerdictCard';
import { DEFAULT_SCATTER_EXPLORER_STATE, type ScatterExplorerState } from './squadTableConfig';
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

    assert.ok(screen.getByText('Weekly Wage Bill'));
    assert.ok(screen.getByText('Surplus Savings'));
    assert.ok(screen.getByText('Overpaid >=1.5x'));
    assert.ok(screen.getByRole('tab', { name: /Overpaid \(/i }));
    assert.ok(screen.getByRole('tab', { name: /Surplus Audit \(/i }));
    assert.ok(screen.getByRole('tab', { name: 'Best Value' }));
    assert.ok(screen.getByRole('tab', { name: 'Heaviest Wages' }));
  });

  test('R944: scatterState and radarPlayerId updates on desktop only reconcile InteractiveScatterExplorer', () => {
    harness.matchMedia.setMatches(() => false);
    const players = makeComponentSquad();
    const audit = buildSquadTransferAudit(players, '15/08/2026', undefined, undefined);
    const noopSelectPlayer = () => {};
    const noopSetRadarPlayerId = () => {};
    const noopChangeScatterState = () => {};

    type MemoComponentLike = {
      $$typeof?: symbol;
      type?: (props: Record<string, unknown>) => React.ReactNode;
    };

    const REACT_MEMO_TYPE = Symbol.for('react.memo');
    assert.equal(
      (SquadAnalyticsView as unknown as MemoComponentLike).$$typeof,
      REACT_MEMO_TYPE,
      'SquadAnalyticsView should be wrapped in React.memo',
    );

    const chartEntries: ReadonlyArray<readonly [string, MemoComponentLike]> = [
      ['PitchZoneHeatmap', PitchZoneHeatmap as unknown as MemoComponentLike],
      ['FinishingDumbbellChart', FinishingDumbbellChart as unknown as MemoComponentLike],
      ['InteractiveScatterExplorer', InteractiveScatterExplorer as unknown as MemoComponentLike],
      ['PressingLeadersCard', PressingLeadersCard as unknown as MemoComponentLike],
      ['AgeMinutesCurveChart', AgeMinutesCurveChart as unknown as MemoComponentLike],
      ['WageValueChart', WageValueChart as unknown as MemoComponentLike],
      ['SquadDepthVerdictCard', SquadDepthVerdictCard as unknown as MemoComponentLike],
      ['SquadDepthAndPlannerChart', SquadDepthAndPlannerChart as unknown as MemoComponentLike],
    ];

    const renderCounts: Record<string, number> = {};
    const originals = new Map<
      MemoComponentLike,
      (props: Record<string, unknown>) => React.ReactNode
    >();

    for (const [name, comp] of chartEntries) {
      assert.equal(comp.$$typeof, REACT_MEMO_TYPE, `${name} should be wrapped in React.memo`);
      assert.equal(typeof comp.type, 'function', `${name} should expose memoized render function`);
      const originalFn = comp.type!;
      originals.set(comp, originalFn);
      renderCounts[name] = 0;
      comp.type = (props: Record<string, unknown>) => {
        renderCounts[name] += 1;
        return originalFn(props);
      };
    }

    try {
      const initialScatter: ScatterExplorerState = { ...DEFAULT_SCATTER_EXPLORER_STATE };
      const { rerender } = render(
        <SquadAnalyticsView
          players={players}
          lastMatchTactic={null}
          squadPlanner={null}
          onSelectPlayer={noopSelectPlayer}
          activeRadarPlayer={players[0] ?? null}
          setRadarPlayerId={noopSetRadarPlayerId}
          squadTransferAudit={audit}
          scatterState={initialScatter}
          onChangeScatterState={noopChangeScatterState}
        />,
      );

      for (const [name] of chartEntries) {
        assert.equal(renderCounts[name], 1, `${name} should mount once initially`);
      }

      // Update scatterState
      const updatedScatter: ScatterExplorerState = {
        ...initialScatter,
        posGroup: 'FWD',
        benchmarkMode: 'starters',
      };
      rerender(
        <SquadAnalyticsView
          players={players}
          lastMatchTactic={null}
          squadPlanner={null}
          onSelectPlayer={noopSelectPlayer}
          activeRadarPlayer={players[0] ?? null}
          setRadarPlayerId={noopSetRadarPlayerId}
          squadTransferAudit={audit}
          scatterState={updatedScatter}
          onChangeScatterState={noopChangeScatterState}
        />,
      );

      // Update activeRadarPlayer (radarPlayerId)
      rerender(
        <SquadAnalyticsView
          players={players}
          lastMatchTactic={null}
          squadPlanner={null}
          onSelectPlayer={noopSelectPlayer}
          activeRadarPlayer={players[1] ?? null}
          setRadarPlayerId={noopSetRadarPlayerId}
          squadTransferAudit={audit}
          scatterState={updatedScatter}
          onChangeScatterState={noopChangeScatterState}
        />,
      );

      assert.equal(
        renderCounts.InteractiveScatterExplorer,
        3,
        'InteractiveScatterExplorer should re-render on scatterState and radarPlayerId updates',
      );

      const nonScatterCharts = [
        'PitchZoneHeatmap',
        'FinishingDumbbellChart',
        'PressingLeadersCard',
        'AgeMinutesCurveChart',
        'WageValueChart',
        'SquadDepthVerdictCard',
        'SquadDepthAndPlannerChart',
      ];
      for (const name of nonScatterCharts) {
        assert.equal(
          renderCounts[name],
          1,
          `${name} should not re-render when only scatterState or radarPlayerId changes`,
        );
      }
    } finally {
      for (const [comp, originalFn] of originals) {
        comp.type = originalFn;
      }
    }
  });

  test('R974: PitchZoneHeatmap renders non-color tier labels, border styles, descriptive aria-labels, and polite live status outside player buttons', () => {
    harness.matchMedia.setMatches(() => false);
    const players = makeComponentSquad();
    let clickedPlayerName: string | null = null;

    const { container } = render(
      <PitchZoneHeatmap
        players={players}
        onSelectPlayer={(player) => {
          clickedPlayerName = player.name;
        }}
      />,
    );

    const statusRegion = screen.getByTestId('pitch-zone-heatmap-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.querySelectorAll('button, a[href]').length, 0);

    // Every zone tile button should expose an explicit aria-label with zone code, tier, and player count
    const zoneButtons = Array.from(container.querySelectorAll('button[aria-pressed]'));
    assert.ok(zoneButtons.length >= 10, 'Expected pitch zone buttons');
    for (const btn of zoneButtons) {
      const label = btn.getAttribute('aria-label') ?? '';
      assert.match(
        label,
        /(Strong|Covered|Thin|Gap)/,
        `Zone button aria-label should include tier label: "${label}"`,
      );
      assert.match(
        label,
        /\d+ players?|No players/,
        `Zone button aria-label should include player count: "${label}"`,
      );
      assert.match(
        btn.className,
        /border-(solid|dashed|dotted)/,
        `Zone button should include a non-color border style class: "${btn.className}"`,
      );
      assert.match(
        btn.textContent ?? '',
        /(Strong|Covered|Thin|Gap)/,
        `Zone button should display a visible compact tier label: "${btn.textContent}"`,
      );
    }

    // Select a zone with players and verify status announcement updates without nesting interactive buttons
    const populatedZoneBtn = zoneButtons.find(
      (btn) => !(btn.getAttribute('aria-label') ?? '').includes('No players'),
    );
    assert.ok(populatedZoneBtn, 'Expected at least one populated pitch zone');
    fireEvent.click(populatedZoneBtn);
    assert.equal(populatedZoneBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(
      (statusRegion.textContent ?? '').trim().length > 0,
      'Selecting a zone should announce summary in polite status region',
    );
    assert.equal(
      statusRegion.querySelectorAll('button, a[href]').length,
      0,
      'Live status region must remain free of interactive player buttons',
    );

    // Clicking a player in the detail panel still invokes onSelectPlayer
    const playerButtons = Array.from(container.querySelectorAll('button')).filter(
      (btn) => !btn.hasAttribute('aria-pressed') && btn.textContent?.includes('★'),
    );
    if (playerButtons.length > 0) {
      fireEvent.click(playerButtons[0]!);
      assert.ok(clickedPlayerName !== null);
    }
  });

  test('R976: renders squad_view SquadStatsNotice with single Import Full Save CTA and propagates importCoverage to all three season charts', () => {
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
    let importClicks = 0;
    let fullSyncClicks = 0;

    // Omit statsNoticeMode to verify resolvedStatsNoticeMode fallback derives 'squad_view' from importCoverage
    render(
      <SquadAnalyticsView
        players={players}
        lastMatchTactic={null}
        squadPlanner={null}
        activeRadarPlayer={players[0] ?? null}
        setRadarPlayerId={() => {}}
        squadTransferAudit={audit}
        missingMatchStats={true}
        importCoverage="squad_view"
        isFastSync={false}
        onRequestImport={() => {
          importClicks += 1;
        }}
        onRequestFullSync={() => {
          fullSyncClicks += 1;
        }}
      />,
    );

    assert.ok(screen.getByText(/Squad View import active:/i));
    assert.equal(screen.queryByText(/Pre-season snapshot/i) === null, true);
    const importButtons = screen.getAllByRole('button', { name: 'Import Full Save' });
    assert.equal(importButtons.length, 1);
    fireEvent.click(importButtons[0]!);
    assert.equal(importClicks, 1);
    assert.equal(fullSyncClicks, 0);

    // All three season-stat charts display Squad View copy rather than play-matches copy
    assert.ok(screen.getByText(/Goals & xG unavailable in Squad View/i));
    assert.ok(screen.getByText(/Squad View exports omit match pressing stats/i));
    assert.ok(
      screen.getByText(
        /Squad age distribution — Squad View exports omit season minutes; import a full \.fm save to populate minutes share/i,
      ),
    );
    assert.equal(screen.queryByText(/Once competitive matches are played/i) === null, true);
    assert.equal(screen.queryByText(/No competitive pressing stats decoded yet/i) === null, true);
    assert.equal(
      screen.queryByText(/minutes share updates once matches are played/i) === null,
      true,
    );

    // Switching dumbbell mode to Assists vs xA preserves Squad View copy
    fireEvent.click(screen.getByRole('tab', { name: 'Assists vs xA' }));
    assert.ok(screen.getByText(/Assists & xA unavailable in Squad View/i));
  });
});
