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
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { CurrencyProvider } from '../context/CurrencyContext';
import type { PlayerRecord } from '../types/fm27';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { SquadAnalyticsTable } from './SquadAnalyticsTable';

function makeSquadPlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 1,
    apps: '18',
    minutes: 1520,
    rating: 7.25,
    goals: 4,
    xG: 3.4,
    xGPer90: 0.2,
    assists: 5,
    xA: 4.1,
    xAPer90: 0.24,
    drbPer90: 1.6,
    prPassesPer90: 5.2,
    hdrPct: 62,
    intPer90: 1.4,
    tckPct: 74,
    personality: 'Resolute',
    age: 23,
    ability: 3.5,
    potential: 4.5,
    expires: '2029',
    nation: 'ENG',
    wagePw: 25_000,
    status: 'Starter',
    squadUnit: 'First Team',
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      passing: 15,
      vision: 14,
      tackling: 13,
      finishing: 13,
      decisions: 14,
    },
    ...overrides,
  };
}

const SAMPLE_SQUAD: PlayerRecord[] = [
  makeSquadPlayer({ id: 'p-1', name: 'Declan Rice', position: 'DM, M (C)', number: 41 }),
  makeSquadPlayer({
    id: 'p-2',
    name: 'Bukayo Saka',
    position: 'AM (R)',
    number: 7,
    goals: 11,
    assists: 9,
  }),
  makeSquadPlayer({
    id: 'p-3',
    name: 'William Saliba',
    position: 'D (C)',
    number: 2,
    goals: 2,
    assists: 1,
  }),
];

const LAZY_SUBVIEWS = [
  {
    key: 'SquadAnalyticsView',
    view: 'analytics' as const,
    scopeLabel: 'Squad Analytics',
  },
  {
    key: 'SquadCompareView',
    view: 'compare' as const,
    scopeLabel: 'Player Comparison',
  },
  {
    key: 'SquadTrainingView',
    view: 'training' as const,
    scopeLabel: 'Squad Training',
  },
  {
    key: 'SquadProgressionView',
    view: 'progression' as const,
    scopeLabel: 'Squad Progression',
  },
  {
    key: 'SquadMedicalFitnessView',
    view: 'medical' as const,
    scopeLabel: 'Squad Medical & Fitness',
  },
];

describe('SquadAnalyticsTable lazy sub-view fault recovery tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    resetLazyModuleFaults();
    harness.cleanup();
  });

  for (const subview of LAZY_SUBVIEWS) {
    test(`R888: ${subview.key} chunk rejection triggers ${subview.scopeLabel} LazyBoundary and recovers on Reload View`, async () => {
      const origError = console.error;
      console.error = () => {};
      try {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: subview.key,
          error: new Error(`Simulated ${subview.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        render(
          <CurrencyProvider currencySymbol="£">
            <CompareTrayProvider>
              <SquadAnalyticsTable
                players={SAMPLE_SQUAD}
                clubName="Arsenal FC"
                saveDate="14/03/2027"
                externalViewRequest={{ view: subview.view, requestId: 1 }}
              />
            </CompareTrayProvider>
          </CurrencyProvider>,
        );

        const fallbackPattern = new RegExp(
          `${subview.scopeLabel} encountered an unexpected data issue`,
          'i',
        );
        await waitFor(() => {
          assert.ok(screen.getByText(fallbackPattern));
        });

        clearFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(() => {
          assert.equal(screen.queryByText(fallbackPattern), null);
          assert.equal(screen.queryByRole('button', { name: 'Reload View' }), null);
        });
      } finally {
        console.error = origError;
        resetLazyModuleFaults();
      }
    });
  }
});

describe('SquadAnalyticsTable Squad List interaction telemetry', () => {
  let harness: ComponentTestHarness;
  let captured: Array<{ event: string; properties?: Record<string, unknown> }>;

  const TELEMETRY_SQUAD: PlayerRecord[] = [
    ...SAMPLE_SQUAD,
    makeSquadPlayer({
      id: 'p-4',
      name: 'Ethan Nwaneri',
      position: 'AM (C)',
      number: 53,
      age: 18,
      status: 'Youth',
      squadUnit: 'U21',
      expires: '2027',
    }),
  ];

  beforeEach(async () => {
    harness = createComponentTestHarness({ width: 1440, height: 900 });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    captured = [];
    await initTelemetry(
      { posthogKey: 'phc_squad_list_telemetry_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('emits squad_list_controls_changed for toolbar controls without leaking raw search text or custom unit names', () => {
    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadAnalyticsTable
            players={TELEMETRY_SQUAD}
            clubName="Arsenal FC"
            saveDate="14/03/2027"
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Search transition (empty -> non-empty -> empty) emits boolean has_search only
    const searchInput = screen.getByPlaceholderText(/Search/i);
    fireEvent.change(searchInput, { target: { value: 'Bukayo Saka' } });
    fireEvent.change(searchInput, { target: { value: 'Bukayo' } }); // still non-empty: no duplicate event
    fireEvent.change(searchInput, { target: { value: '' } });

    const searchEvents = captured.filter(
      (e) => e.event === 'squad_list_controls_changed' && e.properties?.control === 'search',
    );
    assert.equal(searchEvents.length, 2);
    assert.equal(searchEvents[0].properties?.has_search, true);
    assert.equal(searchEvents[1].properties?.has_search, false);
    assert.equal(JSON.stringify(captured).includes('Bukayo'), false);

    // Preset change
    const statsPresetBtn = screen.getByRole('button', { name: /^Stats$/i });
    fireEvent.click(statsPresetBtn);
    const presetEvent = captured.find(
      (e) => e.event === 'squad_list_controls_changed' && e.properties?.control === 'preset',
    );
    assert.ok(presetEvent);
    assert.equal(presetEvent.properties?.preset, 'stats');

    // Display mode toggle (cards)
    const cardsBtn = screen.getByRole('button', { name: /Compact card view/i });
    fireEvent.click(cardsBtn);
    const displayEvent = captured.find(
      (e) => e.event === 'squad_list_controls_changed' && e.properties?.control === 'display_mode',
    );
    assert.ok(displayEvent);
    assert.equal(displayEvent.properties?.display_mode, 'cards');

    // Sort direction toggle
    const sortDirBtn = screen.getByRole('button', { name: /Sort (ascending|descending)/i });
    fireEvent.click(sortDirBtn);
    const sortDirEvent = captured.find(
      (e) => e.event === 'squad_list_controls_changed' && e.properties?.control === 'sort_dir',
    );
    assert.ok(sortDirEvent);

    // Filters drawer toggle
    const filtersBtn = screen.getByRole('button', { name: /Filters/i });
    fireEvent.click(filtersBtn);
    const drawerEvent = captured.find(
      (e) =>
        e.event === 'squad_list_controls_changed' && e.properties?.control === 'filters_drawer',
    );
    assert.ok(drawerEvent);
    assert.equal(drawerEvent.properties?.expanded, true);

    // Custom unit name never leaks
    assert.equal(JSON.stringify(captured).includes('U21 Squad'), false);
  });

  test('emits squad_list_filtered and squad_list_columns_changed for filter drawer and column picker interactions', () => {
    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadAnalyticsTable
            players={TELEMETRY_SQUAD}
            clubName="Arsenal FC"
            saveDate="14/03/2027"
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Open Filters drawer and select MID position
    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    const midBtn = screen.getByRole('button', { name: /^MID$/i });
    fireEvent.click(midBtn);

    const posFilterEvent = captured.find(
      (e) => e.event === 'squad_list_filtered' && e.properties?.control === 'position',
    );
    assert.ok(posFilterEvent);
    assert.equal(posFilterEvent.properties?.position_group, 'MID');
    assert.equal(posFilterEvent.properties?.active_filter_count, 1);

    // Expiry year filter emits has_expiry_year: true without leaking year string
    const expirySelect = screen.getByLabelText(/Contract expiry/i);
    fireEvent.change(expirySelect, { target: { value: '2027' } });
    const expiryEvent = captured.find(
      (e) => e.event === 'squad_list_filtered' && e.properties?.control === 'expiry_year',
    );
    assert.ok(expiryEvent);
    assert.equal(expiryEvent.properties?.has_expiry_year, true);
    assert.equal(JSON.stringify(expiryEvent).includes('2027'), false);

    // Reset filters
    const resetBtn = screen.getByRole('button', { name: /Reset Filters/i });
    fireEvent.click(resetBtn);
    const resetEvent = captured.find(
      (e) => e.event === 'squad_list_filtered' && e.properties?.control === 'reset',
    );
    assert.ok(resetEvent);
    assert.equal(resetEvent.properties?.active_filter_count, 0);

    // Open Columns drawer, toggle a column, then reset to preset
    fireEvent.click(screen.getByRole('button', { name: /Columns/i }));
    const colBtn = screen.getByRole('button', { name: /^Age$/i, pressed: true });
    fireEvent.click(colBtn);

    const colToggleEvent = captured.find(
      (e) =>
        e.event === 'squad_list_columns_changed' &&
        (e.properties?.action === 'column_added' || e.properties?.action === 'column_removed'),
    );
    assert.ok(colToggleEvent);
    assert.equal(colToggleEvent.properties?.is_custom, true);

    const resetColsBtn = screen.getByRole('button', { name: /Reset Preset/i });
    fireEvent.click(resetColsBtn);
    const colResetEvent = captured.find(
      (e) => e.event === 'squad_list_columns_changed' && e.properties?.action === 'preset_reset',
    );
    assert.ok(colResetEvent);
    assert.equal(colResetEvent.properties?.is_custom, false);
  });

  test('debounces rapid numeric filter updates and emits squad_list_filtered after settling', async () => {
    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadAnalyticsTable
            players={TELEMETRY_SQUAD}
            clubName="Arsenal FC"
            saveDate="14/03/2027"
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    const minAgeInput = screen.getByLabelText(/Minimum age/i);
    fireEvent.change(minAgeInput, { target: { value: '19' } });
    fireEvent.change(minAgeInput, { target: { value: '21' } });

    // Not emitted synchronously while debounce timer is pending
    assert.equal(
      captured.filter(
        (e) => e.event === 'squad_list_filtered' && e.properties?.control === 'numeric_range',
      ).length,
      0,
    );

    await waitFor(() => {
      const ageRangeEvents = captured.filter(
        (e) => e.event === 'squad_list_filtered' && e.properties?.control === 'numeric_range',
      );
      assert.equal(ageRangeEvents.length, 1);
      assert.equal(ageRangeEvents[0].properties?.active_filter_count, 1);
    });
  });
});
