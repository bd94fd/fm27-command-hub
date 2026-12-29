/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { CurrencyProvider } from '../../context/CurrencyContext';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { makeComponentMatch, makeComponentPlayer } from '../../test/componentFixtures';
import type { MatchLogEntry, PlayerRecord } from '../../types/fm27';
import type { LastMatchTacticBlueprint, SquadPlannerSlot } from '../../types/fmSave';
import type { SquadTransferAuditSummary } from '../../utils/transferAudit';
import { formatPeerRatio, MatchdayXgPulseRibbon, WageValueChart } from './WageValueAndPulseCharts';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';

describe('R885 WageValueChart peer-ratio & surplus audit', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  function buildAuditSquad(): {
    players: PlayerRecord[];
    lastMatchTactic: LastMatchTacticBlueprint;
    squadPlanner: SquadPlannerSlot[];
  } {
    const players: PlayerRecord[] = [
      makeComponentPlayer({
        id: 'p-starter',
        uid: 201,
        name: 'Theo Lindqvist',
        position: 'RW',
        age: 26,
        ability: 3.5,
        potential: 3.5,
        rating: 7.12,
        minutes: 900,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'p-depth',
        uid: 202,
        name: 'Lucas Moretti',
        position: 'CM',
        age: 27,
        ability: 3.5,
        potential: 3.5,
        rating: 6.81,
        minutes: 620,
        wagePw: 18_000,
        status: 'Rotation',
      }),
      makeComponentPlayer({
        id: 'p-surplus-1',
        uid: 203,
        name: 'Marcus Vance',
        position: 'ST',
        age: 29,
        ability: 3.0,
        potential: 3.0,
        rating: 6.74,
        minutes: 310,
        wagePw: 24_000,
        status: 'Surplus',
      }),
      makeComponentPlayer({
        id: 'p-surplus-2',
        uid: 204,
        name: 'Kieran Gallagher',
        position: 'CB',
        age: 28,
        ability: 3.0,
        potential: 3.0,
        rating: 6.68,
        minutes: 250,
        wagePw: 11_000,
        status: 'Surplus',
      }),
      makeComponentPlayer({
        id: 'p-bargain',
        uid: 205,
        name: 'Julian Weber',
        position: 'CB',
        age: 25,
        ability: 3.5,
        potential: 3.5,
        rating: 7.25,
        minutes: 900,
        wagePw: 6_000,
        status: 'Starter',
      }),
    ];

    const lastMatchTactic = {
      source: 'last_match_reconstructed',
      tacticName: '4-3-3',
      styleName: 'Gegenpress',
      mentality: 'Positive',
      inPossessionFormation: '4-3-3',
      outOfPossessionFormation: '4-4-2',
      teamInstructions: {},
      starters: [
        { slotIndex: 0, position: 'AMR', playerUid: 201, playerName: 'Theo Lindqvist' },
        { slotIndex: 1, position: 'DC', playerUid: 205, playerName: 'Julian Weber' },
      ],
      substitutes: [{ slot: 0, playerUid: 202, playerName: 'Lucas Moretti' }],
      hasDecodedInstructions: true,
      tacticalEffectivenessScore: 78,
      tacticalEffectivenessNotes: [],
    } as unknown as LastMatchTacticBlueprint;

    const squadPlanner: SquadPlannerSlot[] = [
      {
        seasonOffset: 0,
        slot: 15,
        positionCode: 'MC',
        playerUids: [201, 202],
        playerNames: ['Theo Lindqvist', 'Lucas Moretti'],
      },
    ];

    return { players, lastMatchTactic, squadPlanner };
  }

  test('renders payroll summary strip, all 4 roving-tablist tabs, role badges, peer ratios, and player selection', () => {
    const { players, lastMatchTactic, squadPlanner } = buildAuditSquad();
    const selected: PlayerRecord[] = [];

    render(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart
          players={players}
          lastMatchTactic={lastMatchTactic}
          squadPlanner={squadPlanner}
          onSelectPlayer={(p) => selected.push(p)}
        />
      </CurrencyProvider>,
    );

    // Payroll summary strip (InlineMetricStrip size="summary")
    assert.ok(screen.getByText('Weekly Wage Bill'));
    const weeklyWageValue = screen.getByText('£69.0K/wk');
    assert.match(weeklyWageValue.className, /\btype-kpi-value\b/);
    assert.ok(screen.getByText('Surplus Savings'));
    assert.ok(screen.getByText(/£35\.0K\/wk \(50\.7%\)/));
    assert.ok(screen.getByText('Overpaid >=1.5x'));
    assert.ok(screen.getByText('2 players'));

    // 4 keyboard-accessible tabs
    const tabs = screen.getAllByRole('tab');
    assert.equal(tabs.length, 4);
    assert.equal(tabs[0]?.getAttribute('aria-selected'), 'true');
    assert.match(tabs[0]?.textContent ?? '', /Overpaid \(2\)/);
    assert.match(tabs[1]?.textContent ?? '', /Surplus Audit \(2\)/);
    assert.equal(tabs[2]?.textContent, 'Best Value');
    assert.equal(tabs[3]?.textContent, 'Heaviest Wages');

    // Overpaid tab shows flagged players with role bucket, star/avg rating, wage, and peer ratio
    const vanceBtn = screen.getByRole('button', { name: /Marcus Vance/i });
    assert.match(vanceBtn.textContent ?? '', /ST/);
    assert.match(vanceBtn.textContent ?? '', /3\.0★/);
    assert.match(vanceBtn.textContent ?? '', /6\.74 avg/);
    assert.match(vanceBtn.textContent ?? '', /Surplus/);
    assert.match(vanceBtn.textContent ?? '', /£24\.0K\/wk/);
    assert.match(vanceBtn.textContent ?? '', /2\.2x peer/);

    fireEvent.click(vanceBtn);
    assert.equal(selected.length, 1);
    assert.equal(selected[0]?.id, 'p-surplus-1');

    // Keyboard roving navigation to Surplus Audit tab
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    assert.equal(tabs[1]?.getAttribute('aria-selected'), 'true');
    assert.ok(screen.getByRole('button', { name: /Kieran Gallagher/i }));

    // Best Value tab preserves existing Bargain/Fair/Heavy Wage ranking
    fireEvent.click(tabs[2]!);
    assert.equal(tabs[2]?.getAttribute('aria-selected'), 'true');
    assert.ok(screen.getByRole('button', { name: /Julian Weber/i }));
    assert.ok(screen.getByText('Bargain'));

    // Heaviest Wages tab remains intact
    fireEvent.click(tabs[3]!);
    assert.equal(tabs[3]?.getAttribute('aria-selected'), 'true');
    assert.ok(screen.getAllByText('Heavy Wage').length >= 1);
  });

  test('renders clear empty states when no paid wages exist or zero players exceed 1.5x', () => {
    const unpaid = [
      makeComponentPlayer({ id: 'u1', name: 'Zero Wage', wagePw: 0 }),
      makeComponentPlayer({ id: 'u2', name: 'Trialist', wagePw: 5_000, onTrial: true }),
    ];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="€">
        <WageValueChart players={unpaid} />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('No paid squad wages decoded yet'));
    assert.ok(screen.getByText('€0/wk'));

    // Evenly paid squad: 0 overpaid players, 0 surplus players
    const balanced = [
      makeComponentPlayer({ id: 'b1', name: 'Balanced One', wagePw: 10_000, status: 'Starter' }),
      makeComponentPlayer({ id: 'b2', name: 'Balanced Two', wagePw: 10_500, status: 'Starter' }),
      makeComponentPlayer({ id: 'b3', name: 'Balanced Three', wagePw: 11_000, status: 'Starter' }),
    ];

    rerender(
      <CurrencyProvider currencySymbol="€">
        <WageValueChart players={balanced} />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('No players exceed 1.5x peer wages'));
    assert.ok(screen.getByText('0 players'));

    const surplusTab = screen.getByRole('tab', { name: /Surplus Audit \(0\)/i });
    fireEvent.click(surplusTab);
    assert.ok(screen.getByText('No surplus earners identified'));
  });

  test('R905: emits wage_audit_tab_changed and wage_audit_player_selected without player or club PII', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r905_wage_audit' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      const { players, lastMatchTactic, squadPlanner } = buildAuditSquad();
      render(
        <CurrencyProvider currencySymbol="£">
          <WageValueChart
            players={players}
            lastMatchTactic={lastMatchTactic}
            squadPlanner={squadPlanner}
            onSelectPlayer={() => {}}
          />
        </CurrencyProvider>,
      );

      const tabs = screen.getAllByRole('tab');
      // Clicking active tab does not emit
      fireEvent.click(tabs[0]!);
      assert.equal(captured.length, 0);

      // Click audit player row on Overpaid tab
      fireEvent.click(screen.getByRole('button', { name: /Marcus Vance/i }));
      // Keyboard navigate to Surplus Audit tab
      fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
      // Click Best Value tab and select a value row
      fireEvent.click(tabs[2]!);
      fireEvent.click(screen.getByRole('button', { name: /Julian Weber/i }));

      assert.deepEqual(captured, [
        {
          event: 'wage_audit_player_selected',
          properties: {
            app_version: '1.0.0',
            tab: 'overpaid',
            role_bucket: 'Surplus',
            is_overpaid: true,
          },
        },
        {
          event: 'wage_audit_tab_changed',
          properties: { app_version: '1.0.0', tab: 'surplus' },
        },
        {
          event: 'wage_audit_tab_changed',
          properties: { app_version: '1.0.0', tab: 'best' },
        },
        {
          event: 'wage_audit_player_selected',
          properties: {
            app_version: '1.0.0',
            tab: 'best',
            value_tier: 'bargain',
          },
        },
      ]);

      const serialized = JSON.stringify(captured);
      assert.doesNotMatch(serialized, /Marcus Vance|Julian Weber|p-surplus-1|p-bargain/i);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('displays classificationSource across all fallback tiers and omits it when no paid wages exist', () => {
    const { players, lastMatchTactic, squadPlanner } = buildAuditSquad();
    const positionalAudit = {
      positionalNeeds: [
        {
          code: 'RW',
          label: 'Right Wing',
          idealMin: 1,
          idealMax: 2,
          players: [players[0]!],
        },
      ],
    } as unknown as SquadTransferAuditSummary;

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart
          players={players}
          lastMatchTactic={lastMatchTactic}
          squadPlanner={squadPlanner}
        />
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText('Roles: Last match tactic'));

    rerender(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart players={players} squadPlanner={squadPlanner} />
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText('Roles: Squad planner'));

    rerender(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart players={players} squadTransferAudit={positionalAudit} />
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText('Roles: Positional needs'));

    rerender(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart players={players} />
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText('Roles: Star rating fallback'));

    // Empty state with zero paid players omits classificationSource
    rerender(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart players={[makeComponentPlayer({ id: 'unpaid', wagePw: 0 })]} />
      </CurrencyProvider>,
    );
    assert.ok(screen.queryByText(/^Roles:/i) === null);
  });

  test('renders per-row peer median, peer scope, and sample size including full squad fallback', () => {
    // 5 identical-band/position/age peers -> exact peers; plus 1 isolated 1.5★ player -> full squad fallback
    const players: PlayerRecord[] = [
      makeComponentPlayer({
        id: 'cm-1',
        uid: 301,
        name: 'Exact Peer 1',
        position: 'CM',
        age: 26,
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'cm-2',
        uid: 302,
        name: 'Exact Peer 2',
        position: 'CM',
        age: 26,
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'cm-3',
        uid: 303,
        name: 'Exact Peer 3',
        position: 'CM',
        age: 26,
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'cm-4',
        uid: 304,
        name: 'Exact Peer 4',
        position: 'CM',
        age: 26,
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'cm-overpaid',
        uid: 305,
        name: 'Overpaid Exact CM',
        position: 'CM',
        age: 26,
        ability: 3.5,
        wagePw: 20_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'st-fallback',
        uid: 306,
        name: 'Isolated Squad Fallback',
        position: 'ST',
        age: 29,
        ability: 1.5,
        wagePw: 18_000,
        status: 'Surplus',
      }),
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart players={players} />
      </CurrencyProvider>,
    );

    const exactRow = screen.getByRole('button', { name: /Overpaid Exact CM/i });
    assert.match(exactRow.textContent ?? '', /Peer median: £10\.0K\/wk/);
    assert.match(exactRow.textContent ?? '', /5 exact peers/);

    const fallbackRow = screen.getByRole('button', { name: /Isolated Squad Fallback/i });
    assert.match(fallbackRow.textContent ?? '', /Peer median: £10\.0K\/wk/);
    assert.match(fallbackRow.textContent ?? '', /full squad fallback \(n=6\)/);
  });

  test('formats near-threshold non-overpaid ratios honestly so blue badges never render 1.5x peer', () => {
    assert.equal(formatPeerRatio(1.44, false), '1.4x');
    assert.equal(formatPeerRatio(1.45, false), '1.45x');
    assert.equal(formatPeerRatio(1.48, false), '1.48x');
    assert.equal(formatPeerRatio(1.49, false), '1.49x');
    assert.equal(formatPeerRatio(1.5, false), '1.49x');
    assert.equal(formatPeerRatio(1.5, true), '1.5x');
    assert.equal(formatPeerRatio(2.18, true), '2.2x');

    // Squad median is £10,000/wk:
    // - Surplus Near (14,800/wk) -> rawRatio = 1.48, isOverpaid = false -> 1.48x peer
    // - Surplus Edge (14,960/wk) -> rawRatio = 1.496, peerRatio = 1.5, isOverpaid = false -> 1.49x peer
    const players: PlayerRecord[] = [
      makeComponentPlayer({
        id: 'p1',
        name: 'Base One',
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'p2',
        name: 'Base Two',
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'p3',
        name: 'Base Three',
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'p4',
        name: 'Base Four',
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'p5',
        name: 'Base Five',
        ability: 3.5,
        wagePw: 10_000,
        status: 'Starter',
      }),
      makeComponentPlayer({
        id: 'p-near',
        name: 'Surplus Near',
        position: 'ST',
        age: 28,
        ability: 3.5,
        wagePw: 14_800,
        status: 'Surplus',
      }),
      makeComponentPlayer({
        id: 'p-edge',
        name: 'Surplus Edge',
        position: 'ST',
        age: 28,
        ability: 3.5,
        wagePw: 14_960,
        status: 'Surplus',
      }),
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart players={players} />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('0 players'));
    fireEvent.click(screen.getByRole('tab', { name: /Surplus Audit \(2\)/i }));

    const nearRow = screen.getByRole('button', { name: /Surplus Near/i });
    assert.match(nearRow.textContent ?? '', /1\.48x peer/);
    assert.doesNotMatch(nearRow.textContent ?? '', /1\.5x peer|1\.50x peer/);

    const edgeRow = screen.getByRole('button', { name: /Surplus Edge/i });
    assert.match(edgeRow.textContent ?? '', /1\.49x peer/);
    assert.doesNotMatch(edgeRow.textContent ?? '', /1\.5x peer|1\.50x peer/);
  });

  test('renders wrapping flex containers across all four WageValueChart tabs for 320px and 200% text-scale reflow', () => {
    const { players, lastMatchTactic, squadPlanner } = buildAuditSquad();

    render(
      <CurrencyProvider currencySymbol="£">
        <WageValueChart
          players={players}
          lastMatchTactic={lastMatchTactic}
          squadPlanner={squadPlanner}
        />
      </CurrencyProvider>,
    );

    const tabs = screen.getAllByRole('tab');

    // Audit tabs: Overpaid (0) and Surplus Audit (1)
    for (const tabIdx of [0, 1]) {
      fireEvent.click(tabs[tabIdx]!);
      const peerBadge = screen.getAllByText(/peer$/)[0];
      assert.ok(peerBadge);
      const badgeTokens = peerBadge.className.split(/\s+/);
      assert.equal(badgeTokens.includes('shrink-0'), false);

      const wageGroup = peerBadge.parentElement;
      assert.ok(wageGroup);
      const wageGroupTokens = wageGroup.className.split(/\s+/);
      assert.ok(wageGroupTokens.includes('flex-wrap'));
      assert.ok(wageGroupTokens.includes('min-w-0'));
      assert.ok(wageGroupTokens.includes('max-w-full'));
      assert.equal(wageGroupTokens.includes('shrink-0'), false);
    }

    // Value/wage tabs: Best Value (2) and Heaviest Wages (3)
    for (const tabIdx of [2, 3]) {
      fireEvent.click(tabs[tabIdx]!);
      const rowBtn = screen.getByRole('button', { name: /Julian Weber/i });
      const nameSpan = Array.from<HTMLElement>(rowBtn.querySelectorAll('span')).find(
        (el) => el.textContent === 'Julian Weber',
      );
      assert.ok(nameSpan);
      assert.ok(nameSpan.className.split(/\s+/).includes('max-w-full'));

      const innerNameGroup = nameSpan.parentElement;
      assert.ok(innerNameGroup);
      assert.ok(innerNameGroup.className.split(/\s+/).includes('flex-wrap'));

      const outerHeader = innerNameGroup.parentElement;
      assert.ok(outerHeader);
      assert.ok(outerHeader.className.split(/\s+/).includes('flex-wrap'));

      const metricRow = outerHeader.nextElementSibling;
      assert.ok(metricRow);
      assert.ok(metricRow.className.split(/\s+/).includes('flex-wrap'));
    }
  });

  test('WCAG 2.2 SC 1.3.1 & 4.1.3: MatchdayXgPulseRibbon exposes labeled role="group", ToggleButton pressed states, and quiet-on-mount FilterResultsStatus', () => {
    const matches: MatchLogEntry[] = [
      makeComponentMatch({
        id: 'm-1',
        date: '10/08/2026',
        competition: 'Premier League',
        opponent: 'Chelsea',
        venue: 'H',
        result: 'W',
        score: '2-0',
        xGFor: 2.15,
        xGAgainst: 0.65,
        possession: 56,
        shotsFor: '14 (6)',
        shotsAgainst: '7 (2)',
        passCompletion: 86,
      }),
      makeComponentMatch({
        id: 'm-2',
        date: '17/08/2026',
        competition: 'Premier League',
        opponent: 'Liverpool',
        venue: 'A',
        result: 'L',
        score: '1-2',
        xGFor: 0.95,
        xGAgainst: 1.85,
        possession: 48,
        shotsFor: '9 (3)',
        shotsAgainst: '15 (6)',
        passCompletion: 81,
      }),
    ];

    render(<MatchdayXgPulseRibbon matches={matches} />);

    const group = screen.getByRole('group', { name: 'Matchday xG pulse fixtures' });
    const buttons = Array.from(
      group.querySelectorAll('button[type="button"]'),
    ) as HTMLButtonElement[];
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0]!.getAttribute('aria-pressed'), 'false');
    assert.equal(buttons[1]!.getAttribute('aria-pressed'), 'true');

    const statusRegion = screen.getByTestId('matchday-xg-pulse-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(
      statusRegion.textContent,
      '',
      'Pulse live region must stay quiet on initial mount',
    );
    assert.equal(statusRegion.contains(buttons[0]!), false);

    fireEvent.click(buttons[0]!);
    assert.equal(buttons[0]!.getAttribute('aria-pressed'), 'true');
    assert.equal(buttons[1]!.getAttribute('aria-pressed'), 'false');
    assert.match(
      statusRegion.textContent ?? '',
      /vs Chelsea 2-0.*Premier League.*xG 2\.15 to 0\.65/i,
    );
  });
});
