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
import { makeComponentPlayer } from '../../test/componentFixtures';
import type { PlayerRecord } from '../../types/fm27';
import type { LastMatchTacticBlueprint, SquadPlannerSlot } from '../../types/fmSave';
import { WageValueChart } from './WageValueAndPulseCharts';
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

    // Payroll summary strip
    assert.ok(screen.getByText('Weekly Wage Bill:'));
    assert.ok(screen.getByText('£69.0K/wk'));
    assert.ok(screen.getByText('Surplus Savings:'));
    assert.ok(screen.getByText(/£35\.0K\/wk \(50\.7%\)/));
    assert.ok(screen.getByText('Overpaid >=1.5x:'));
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
});
