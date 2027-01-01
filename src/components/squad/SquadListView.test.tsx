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
  waitFor,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { CurrencyProvider } from '../../context/CurrencyContext';
import { subscribeFeedback, type FeedbackMessage } from '../../utils/feedbackBus';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';
import type { PlayerRecord, ShortlistRecord } from '../../types/fm27';
import {
  EMPTY_SQUAD_NUMERIC_RANGES,
  SQUAD_VIEW_PRESETS,
  buildEnrichedSquadRows,
  computeSquadSummary,
  type EnrichedSquadRow,
} from '../../utils/squadViewHelpers';
import { SquadListView } from './SquadListView';

function makePlayer(id: string, uid: number, name: string, position = 'ST (C)'): PlayerRecord {
  return {
    id,
    uid,
    number: uid % 99,
    name,
    age: 23,
    position,
    ability: 3.5,
    potential: 4.0,
    wagePw: 12000,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.25,
    apps: '18',
    minutes: 1520,
    goals: 8,
    assists: 4,
    xG: 7.1,
    xGPer90: 0.42,
    xA: 3.4,
    xAPer90: 0.2,
    drbPer90: 1.5,
    prPassesPer90: 3.1,
    hdrPct: 54,
    intPer90: 0.7,
    tckPct: 68,
    attributes: {
      pace: 15,
      acceleration: 15,
      finishing: 14,
      passing: 13,
      stamina: 14,
      jumpingReach: 13,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
  };
}

function buildViewProps(
  players: PlayerRecord[],
  overrides: Partial<React.ComponentProps<typeof SquadListView>> = {},
): React.ComponentProps<typeof SquadListView> {
  const rows: EnrichedSquadRow[] = buildEnrichedSquadRows(players);
  const preset = SQUAD_VIEW_PRESETS[0]!;
  return {
    youthReservesCount: 0,
    firstTeamCount: players.length,
    players,
    squadUnitFilter: 'FIRST_TEAM',
    setSquadUnitFilter: () => {},
    activePresetId: preset.id,
    setActivePresetId: () => {},
    search: '',
    setSearch: () => {},
    sortBy: 'position',
    sortDir: 'asc',
    setSortDir: () => {},
    handleSortSelect: () => {},
    filtersOpen: false,
    setFiltersOpen: () => {},
    columnsOpen: false,
    setColumnsOpen: () => {},
    activeSecondaryFilterCount: 0,
    hasCustomColumnsForPreset: false,
    displayMode: 'table',
    setDisplayMode: () => {},
    setDisplayManuallySet: () => {},
    posFilter: 'ALL',
    setPosFilter: () => {},
    statusFilter: 'ALL',
    setStatusFilter: () => {},
    availabilityFilter: 'ALL',
    setAvailabilityFilter: () => {},
    availableExpiryYears: ['2029'],
    expiryYearFilter: 'ALL',
    setExpiryYearFilter: () => {},
    numericRanges: EMPTY_SQUAD_NUMERIC_RANGES,
    setNumericRanges: () => {},
    ipRoleFilter: 'ALL',
    setIpRoleFilter: () => {},
    oopRoleFilter: 'ALL',
    setOopRoleFilter: () => {},
    roleMatchMode: 'assigned',
    setRoleMatchMode: () => {},
    roleFitMinPct: 0,
    setRoleFitMinPct: () => {},
    attributeRules: [],
    setAttributeRules: () => {},
    handleResetFilters: () => {},
    activePreset: preset,
    handleResetPresetColumns: () => {},
    activeColumns: [...preset.defaultColumns],
    handleToggleColumn: () => {},
    summary: computeSquadSummary(rows),
    showStatsNotice: false,
    statsNoticeMode: 'fast_sync',
    filteredRows: rows,
    visibleRows: rows,
    divisionBenchmarks: null,
    lastMatchTactic: null,
    governance: null,
    transferVerdictById: new Map(),
    cardMetricColumns: ['age', 'wage'],
    handleHeaderSortClick: () => {},
    setVisibleRowLimit: () => {},
    clubName: 'KVV Zelzate',
    shortlists: [],
    ...overrides,
  };
}

describe('SquadListView interactive flows', () => {
  let harness: ComponentTestHarness;
  let feedbackEvents: FeedbackMessage[];
  let unsubscribeFeedback: () => void;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    feedbackEvents = [];
    unsubscribeFeedback = subscribeFeedback((msg) => {
      feedbackEvents.push(msg);
    });
  });

  afterEach(() => {
    unsubscribeFeedback();
    harness.cleanup();
  });

  test('exports filtered CSV on success, handles downloadTextFile false fallback, and catches export errors', async () => {
    const players = [
      makePlayer('p1', 101, 'Sam Peeters'),
      makePlayer('p2', 102, 'Lukas De Vries', 'D (C)'),
    ];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView {...buildViewProps(players)} />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // 1. Success path
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV (2 filtered squad rows)' }));
    await waitFor(() => {
      assert.equal(harness.downloads.entries.length, 1);
      assert.ok(
        feedbackEvents.some((e) => e.tone === 'success' && e.text === 'Exported 2 players to CSV'),
      );
    });
    assert.match(harness.downloads.entries[0]!.filename, /^fm27-squad-filtered-kvv-zelzate\.csv$/);

    // 2. downloadTextFile returning false fallback
    harness.downloads.setShouldFail(true);
    feedbackEvents.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV (2 filtered squad rows)' }));
    await waitFor(() => {
      assert.ok(
        feedbackEvents.some(
          (e) => e.tone === 'error' && e.text === 'Could not download CSV in this browser.',
        ),
      );
    });

    // 3. Thrown error inside try/catch (simulating dynamic import / export helper failure)
    harness.downloads.setShouldFail(false);
    feedbackEvents.length = 0;
    const throwingClubName = {
      toLowerCase() {
        throw new Error('forced export failure');
      },
    } as unknown as string;

    rerender(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView {...buildViewProps(players, { clubName: throwingClubName })} />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV (2 filtered squad rows)' }));
    await waitFor(() => {
      assert.ok(
        feedbackEvents.some(
          (e) =>
            e.tone === 'error' &&
            e.text === 'Could not load CSV export tools. Check your connection and try again.',
        ),
      );
    });
  });

  test('exports selected rows CSV on success, downloadTextFile false fallback, and catch fallback', async () => {
    const players = [
      makePlayer('p1', 101, 'Sam Peeters'),
      makePlayer('p2', 102, 'Lukas De Vries', 'D (C)'),
    ];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView {...buildViewProps(players)} />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByLabelText('Select Sam Peeters'));

    // 1. Success path (singular "1 selected player")
    fireEvent.click(await screen.findByRole('button', { name: 'Export Selected CSV' }));
    await waitFor(() => {
      assert.equal(harness.downloads.entries.length, 1);
      assert.ok(
        feedbackEvents.some(
          (e) => e.tone === 'success' && e.text === 'Exported 1 selected player to CSV',
        ),
      );
    });
    assert.match(harness.downloads.entries[0]!.filename, /^fm27-squad-selected-kvv-zelzate\.csv$/);

    // 2. downloadTextFile returning false fallback
    harness.downloads.setShouldFail(true);
    feedbackEvents.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Export Selected CSV' }));
    await waitFor(() => {
      assert.ok(
        feedbackEvents.some(
          (e) => e.tone === 'error' && e.text === 'Could not download CSV in this browser.',
        ),
      );
    });

    // 3. Thrown error inside try/catch
    harness.downloads.setShouldFail(false);
    feedbackEvents.length = 0;
    const throwingClubName = {
      toLowerCase() {
        throw new Error('forced selected export failure');
      },
    } as unknown as string;

    rerender(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView {...buildViewProps(players, { clubName: throwingClubName })} />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Export Selected CSV' }));
    await waitFor(() => {
      assert.ok(
        feedbackEvents.some(
          (e) =>
            e.tone === 'error' &&
            e.text === 'Could not load CSV export tools. Check your connection and try again.',
        ),
      );
    });
  });

  test('covers all four handleBulkAddToCompare tray capacity outcomes', () => {
    const players = [
      makePlayer('p1', 101, 'Player One'),
      makePlayer('p2', 102, 'Player Two'),
      makePlayer('p3', 103, 'Player Three'),
      makePlayer('p4', 104, 'Player Four'),
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView {...buildViewProps(players)} />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Outcome 1: added > 0, skippedFull === 0 (add 2 players)
    fireEvent.click(screen.getByLabelText('Select Player One'));
    fireEvent.click(screen.getByLabelText('Select Player Two'));
    fireEvent.click(screen.getByRole('button', { name: '+ Compare' }));
    assert.equal(feedbackEvents.at(-1)?.tone, 'success');
    assert.equal(feedbackEvents.at(-1)?.text, 'Added 2 players to Compare Tray');

    // Outcome 2: added === 0, skippedFull === 0 (already in tray)
    fireEvent.click(screen.getByRole('button', { name: '+ Compare' }));
    assert.equal(feedbackEvents.at(-1)?.tone, 'info');
    assert.equal(feedbackEvents.at(-1)?.text, 'Selected players are already in Compare Tray.');

    // Outcome 3: added > 0, skippedFull > 0 (tray has 2/3, selecting Player Three + Player Four adds 1 and skips 1)
    fireEvent.click(screen.getByLabelText('Select Player One'));
    fireEvent.click(screen.getByLabelText('Select Player Two'));
    fireEvent.click(screen.getByLabelText('Select Player Three'));
    fireEvent.click(screen.getByLabelText('Select Player Four'));
    fireEvent.click(screen.getByRole('button', { name: '+ Compare' }));
    assert.equal(feedbackEvents.at(-1)?.tone, 'info');
    assert.equal(
      feedbackEvents.at(-1)?.text,
      'Added 1 to Compare Tray (3-player maximum reached).',
    );

    // Outcome 4: added === 0, skippedFull > 0 (tray is full at 3/3, Player Four still not in tray)
    fireEvent.click(screen.getByLabelText('Select Player Three'));
    fireEvent.click(screen.getByRole('button', { name: '+ Compare' }));
    assert.equal(feedbackEvents.at(-1)?.tone, 'info');
    assert.equal(
      feedbackEvents.at(-1)?.text,
      'Compare tray holds up to 3 players — remove one first.',
    );
  });

  test('adds selected players to existing or newly created shortlist and renders empty & cards views', () => {
    const players = [makePlayer('p1', 101, 'Sam Peeters')];
    const shortlists: ShortlistRecord[] = [
      {
        id: 'sl-1',
        name: 'Priority Keepers',
        description: '',
        createdAt: '2027-06-01',
        playerIds: [],
      },
    ];
    const addedCalls: Array<{ shortlistId: string; playerIds: readonly string[] }> = [];
    const createdCalls: Array<{
      name: string;
      description: string;
      initialPlayerIds?: readonly string[];
    }> = [];
    let resetCalls = 0;

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView
            {...buildViewProps(players, {
              shortlists,
              onAddPlayersToShortlist: (shortlistId, playerIds) => {
                addedCalls.push({ shortlistId, playerIds });
              },
              onCreateShortlist: (name, description, initialPlayerIds) => {
                createdCalls.push({ name, description, initialPlayerIds });
              },
              handleResetFilters: () => {
                resetCalls += 1;
              },
            })}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Select player and add to existing shortlist
    fireEvent.click(screen.getByLabelText('Select Sam Peeters'));
    fireEvent.click(screen.getByRole('button', { name: /Add to Shortlist/i }));
    fireEvent.click(screen.getByRole('button', { name: /Priority Keepers/i }));
    assert.deepEqual(addedCalls, [{ shortlistId: 'sl-1', playerIds: ['p1'] }]);

    // Re-select player and create new shortlist with player
    fireEvent.click(screen.getByLabelText('Select Sam Peeters'));
    fireEvent.click(screen.getByRole('button', { name: /Add to Shortlist/i }));
    fireEvent.change(screen.getByPlaceholderText(/New shortlist name/i), {
      target: { value: 'Winter Targets' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create & Add/i }));
    assert.equal(createdCalls.length, 1);
    assert.equal(createdCalls[0]?.name, 'Winter Targets');
    assert.deepEqual(createdCalls[0]?.initialPlayerIds, ['p1']);

    // Cards mode branch
    rerender(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView {...buildViewProps(players, { displayMode: 'cards' })} />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText('Sam Peeters'));

    // Empty filtered rows branch
    rerender(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView
            {...buildViewProps(players, {
              filteredRows: [],
              visibleRows: [],
              handleResetFilters: () => {
                resetCalls += 1;
              },
            })}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText('No players match your current filters.'));
    fireEvent.click(screen.getByRole('button', { name: /Clear Filters/i }));
    assert.equal(resetCalls, 1);
  });

  test('R872: toggling filtersOpen and columnsOpen does not re-render SquadDataTable or SquadCardsList', () => {
    const players = [
      makePlayer('p1', 101, 'Sam Peeters'),
      makePlayer('p2', 102, 'Lukas De Vries', 'D (C)'),
    ];
    const baseProps = buildViewProps(players);
    let noteReads = 0;
    const spiedFirstRow: EnrichedSquadRow = { ...baseProps.visibleRows[0]! };
    Object.defineProperty(spiedFirstRow, 'cleanNote', {
      enumerable: true,
      configurable: true,
      get() {
        noteReads += 1;
        return 'R872 stable note';
      },
    });
    const spiedRows = [spiedFirstRow, baseProps.visibleRows[1]!];

    // 1. Table mode: toggling filtersOpen and columnsOpen keeps SquadDataTable memoized
    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView
            {...baseProps}
            displayMode="table"
            filteredRows={spiedRows}
            visibleRows={spiedRows}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    const tableReadsAfterMount = noteReads;
    assert.ok(tableReadsAfterMount > 0);

    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    fireEvent.click(screen.getByRole('button', { name: /Columns/i }));
    assert.equal(
      noteReads,
      tableReadsAfterMount,
      'Toggling filtersOpen/columnsOpen must not re-render memoized SquadDataTable',
    );

    // 2. Cards mode: toggling filtersOpen keeps SquadCardsList memoized
    rerender(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView
            {...baseProps}
            displayMode="cards"
            filteredRows={spiedRows}
            visibleRows={spiedRows}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    const cardsReadsAfterMount = noteReads;
    assert.ok(cardsReadsAfterMount > tableReadsAfterMount);

    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    assert.equal(
      noteReads,
      cardsReadsAfterMount,
      'Toggling filtersOpen must not re-render memoized SquadCardsList',
    );
  });

  test('emits report_exported and report_export_failed for squad CSV exports across download, prepare, and opt-out paths', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests, setUsageSignalsEnabled } =
      await import('../../utils/usageSignals');

    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ error: unknown; context?: unknown }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);

    try {
      await initTelemetry(
        { posthogKey: 'phc_squad_export_test', sentryDsn: 'https://key@sentry.io/42' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              capturedEvents.push({ event, properties });
            },
          }),
          loadSentry: async () => ({
            init: () => {},
            captureException: (error, context) => {
              capturedExceptions.push({ error, context });
            },
          }),
        },
      );

      const players = [
        makePlayer('p1', 101, 'Sam Peeters'),
        makePlayer('p2', 102, 'Lukas De Vries', 'D (C)'),
      ];

      const { rerender } = render(
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <SquadListView {...buildViewProps(players)} />
          </CompareTrayProvider>
        </CurrencyProvider>,
      );

      // 1. Success emits report_exported
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV (2 filtered squad rows)' }));
      await waitFor(() => {
        assert.equal(capturedEvents.length, 1);
      });
      assert.equal(capturedEvents[0].event, 'report_exported');
      assert.equal(capturedEvents[0].properties?.report_kind, 'squad');
      assert.equal(capturedEvents[0].properties?.format, 'csv');

      // 2. Download failure emits report_export_failed (stage: download)
      harness.downloads.setShouldFail(true);
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV (2 filtered squad rows)' }));
      await waitFor(() => {
        assert.equal(capturedEvents.length, 2);
      });
      assert.equal(capturedEvents[1].event, 'report_export_failed');
      assert.equal(capturedEvents[1].properties?.report_kind, 'squad');
      assert.equal(capturedEvents[1].properties?.format, 'csv');
      assert.equal(capturedEvents[1].properties?.stage, 'download');
      assert.equal(capturedExceptions.length, 1);

      // 3. Thrown error emits report_export_failed (stage: prepare)
      harness.downloads.setShouldFail(false);
      const throwingClubName = {
        toLowerCase() {
          throw new Error('forced export failure');
        },
      } as unknown as string;
      rerender(
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <SquadListView {...buildViewProps(players, { clubName: throwingClubName })} />
          </CompareTrayProvider>
        </CurrencyProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV (2 filtered squad rows)' }));
      await waitFor(() => {
        assert.equal(capturedEvents.length, 3);
      });
      assert.equal(capturedEvents[2].event, 'report_export_failed');
      assert.equal(capturedEvents[2].properties?.stage, 'prepare');
      assert.equal(capturedExceptions.length, 2);

      // 4. Zero PII in events or Sentry context
      assert.doesNotMatch(
        JSON.stringify({ capturedEvents, capturedExceptions }),
        /Sam Peeters|Lukas De Vries|KVV Zelzate/i,
      );

      // 5. Opt-out suppresses telemetry
      setUsageSignalsEnabled(false);
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV (2 filtered squad rows)' }));
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(capturedEvents.length, 3);
      assert.equal(capturedExceptions.length, 2);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R959: injectLazyModuleFault catches SquadListView:BulkSelectionBar in LazyBoundary and recovers via Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    const players = [
      makePlayer('p1', 1001, 'Sam Peeters', 'ST (C)'),
      makePlayer('p2', 1002, 'Lukas De Vries', 'M (C)'),
    ];

    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'SquadListView:BulkSelectionBar',
        error: new Error('Simulated BulkSelectionBar chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <SquadListView {...buildViewProps(players)} />
          </CompareTrayProvider>
        </CurrencyProvider>,
      );

      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Sam Peeters' }));

      await screen.findByText(
        /Bulk Selection Bar encountered an unexpected data issue/i,
        undefined,
        { timeout: 5000 },
      );

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(
            screen.queryByText(/Bulk Selection Bar encountered an unexpected data issue/i),
            null,
          );
          assert.ok(screen.getByText(/1 selected/i));
        },
        { timeout: 5000 },
      );
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('R976: renders SquadStatsNotice in squad_view mode with Import Full Save routed to onRequestImport', () => {
    const players = [makePlayer('p1', 1001, 'Sam Peeters', 'ST (C)')];
    let importClicks = 0;
    let fullSyncClicks = 0;

    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadListView
            {...buildViewProps(players, {
              showStatsNotice: true,
              statsNoticeMode: 'squad_view',
              onRequestImport: () => {
                importClicks += 1;
              },
              onRequestFullSync: () => {
                fullSyncClicks += 1;
              },
            })}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText(/Squad View import active:/i));
    fireEvent.click(screen.getByRole('button', { name: 'Import Full Save' }));
    assert.equal(importClicks, 1);
    assert.equal(fullSyncClicks, 0);
  });
});
