/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { CurrencyProvider } from '../../context/CurrencyContext';
import type { PlayerRecord } from '../../types/fm27';
import {
  SQUAD_VIEW_PRESETS,
  buildEnrichedSquadRows,
  type EnrichedSquadRow,
  type SquadSortKey,
} from '../../utils/squadViewHelpers';
import { SquadDataTable } from './SquadDataTable';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 9,
    name: 'Sam Peeters',
    age: 24,
    position: 'ST (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 8500,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.3,
    apps: '20',
    minutes: 1700,
    goals: 12,
    assists: 4,
    xG: 10.2,
    xGPer90: 0.54,
    xA: 3.1,
    xAPer90: 0.16,
    drbPer90: 1.8,
    prPassesPer90: 2.3,
    hdrPct: 58,
    intPer90: 0.5,
    tckPct: 64,
    attributes: { pace: 15, acceleration: 15, finishing: 14 },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: 'Key striker note',
    ...overrides,
  };
}

describe('SquadDataTable interactive controls', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('handles header sorting, row click & keyboard activation, checkboxes, status badges, and scroll cue', () => {
    const baseRows = buildEnrichedSquadRows([
      makePlayer({
        id: 'p1',
        uid: 101,
        name: 'Sam Peeters',
        onLoan: true,
        onTrial: true,
      }),
      makePlayer({
        id: 'p2',
        uid: 102,
        name: 'Lukas De Vries',
        position: 'D (C)',
        number: 4,
      }),
    ]);

    const rows: EnrichedSquadRow[] = [
      {
        ...baseRows[0]!,
        isBanned: true,
        activeBanMatches: 2,
        activeBanTooltip: 'League suspension (2m)',
        isInjured: true,
        cleanNote: 'Returning from knock',
      },
      {
        ...baseRows[1]!,
        isBanned: false,
        hasOtherCompBan: true,
        activeBanMatches: 1,
        activeBanTooltip: 'Cup suspension only',
      },
    ];

    const sortClicks: SquadSortKey[] = [];
    const selectedPlayers: string[] = [];
    const toggledIds: string[] = [];
    const selectAllCalls: Array<readonly string[]> = [];

    const preset = SQUAD_VIEW_PRESETS[0]!;
    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadDataTable
            activePreset={preset}
            activeColumns={['pos', 'age', 'wage']}
            sortBy="name"
            sortDir="asc"
            handleHeaderSortClick={(nextKey) => sortClicks.push(nextKey)}
            visibleRows={rows}
            onSelectPlayer={(p) => selectedPlayers.push(p.id)}
            selectedIds={new Set(['p1'])}
            onToggleSelect={(id) => toggledIds.push(id)}
            onToggleSelectAll={(ids) => selectAllCalls.push(ids)}
            allSelected={false}
            someSelected={true}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Indeterminate select-all checkbox + click
    const selectAllCheckbox = screen.getByLabelText(
      'Select all visible squad players',
    ) as HTMLInputElement;
    assert.equal(selectAllCheckbox.indeterminate, true);
    fireEvent.click(selectAllCheckbox);
    assert.deepEqual(selectAllCalls, [['p1', 'p2']]);

    // Individual checkbox toggle should not bubble to row click
    fireEvent.click(screen.getByLabelText('Select Sam Peeters'));
    assert.deepEqual(toggledIds, ['p1']);
    assert.deepEqual(selectedPlayers, []);

    // Status badges (capped to STATUS_PILL_CAPS.card = 2 via StatusPillOverflow) + roles subline + clean note
    assert.ok(screen.getByText('BAN 2m'));
    assert.ok(screen.getByText('CUP BAN 1m'));
    assert.ok(screen.getByText('INJ'));
    // Sam Peeters has 4 badges (BAN 2m, INJ, LOAN, TRIAL); LOAN and TRIAL overflow into "+2 more"
    assert.equal(screen.queryByText('LOAN'), null);
    assert.equal(screen.queryByText('TRIAL'), null);
    const overflowBtn = screen.getByRole('button', { name: 'Show 2 more status tags' });
    assert.equal(overflowBtn.textContent?.trim(), '+2 more');
    fireEvent.click(overflowBtn);
    assert.deepEqual(selectedPlayers, []);
    assert.ok(screen.getByText('LOAN'));
    assert.ok(screen.getByText('TRIAL'));
    assert.ok(screen.getByText('Returning from knock'));

    // Header sort clicks
    fireEvent.click(screen.getByRole('button', { name: /Player/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Age' }));
    assert.deepEqual(sortClicks, ['name', 'age']);

    // Row click and Enter keyboard activation
    const rowEl = screen.getByText('Lukas De Vries').closest('tr');
    assert.ok(rowEl);
    fireEvent.click(rowEl);
    fireEvent.keyDown(rowEl, { key: 'Enter' });
    fireEvent.keyDown(rowEl, { key: 'Escape' });
    assert.deepEqual(selectedPlayers, ['p2', 'p2']);

    // Scroll cue updates via ResizeObserver + rAF + scroll events
    const scrollContainer = container.querySelector('.overflow-x-auto') as HTMLDivElement | null;
    assert.ok(scrollContainer);
    Object.defineProperty(scrollContainer, 'clientWidth', { value: 400, configurable: true });
    Object.defineProperty(scrollContainer, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(scrollContainer, 'scrollLeft', {
      value: 0,
      writable: true,
      configurable: true,
    });

    act(() => {
      harness.resizeObserver.trigger(scrollContainer);
      harness.animationFrame.flush();
    });
    assert.equal(
      screen.getByTestId('squad-table-scroll-cue').textContent,
      'Pinned Player · Swipe →',
    );

    scrollContainer.scrollLeft = 100;
    fireEvent.scroll(scrollContainer);
    assert.equal(
      screen.getByTestId('squad-table-scroll-cue').textContent,
      '← Pinned Player · Swipe →',
    );

    scrollContainer.scrollLeft = 500;
    fireEvent.scroll(scrollContainer);
    assert.equal(screen.getByTestId('squad-table-scroll-cue').textContent, '← Swipe back');
  });

  test('R843: exposes native title tooltips on truncated player name, combined IP/OOP role subtitle, and player note while preserving sm:max-w-[240px]', () => {
    const longName = 'Jean-Baptiste Van Der Linden-Vermeulen';
    const ipRole = 'Inverted Wing-Back (Support)';
    const oopRole = 'Pressing Defensive Full-Back';
    const longNote = 'Monitor contract extension before January window opens';
    const baseRows = buildEnrichedSquadRows([
      makePlayer({
        id: 'p-long',
        uid: 501,
        name: longName,
        ipRole,
        oopRole,
        notes: longNote,
      }),
    ]);
    const rows: EnrichedSquadRow[] = [{ ...baseRows[0]!, cleanNote: longNote }];

    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadDataTable
            activePreset={SQUAD_VIEW_PRESETS[0]!}
            activeColumns={['pos', 'age', 'wage']}
            sortBy="name"
            sortDir="asc"
            handleHeaderSortClick={() => {}}
            visibleRows={rows}
            onSelectPlayer={() => {}}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    const nameEl = screen.getByText(longName);
    assert.equal(nameEl.getAttribute('title'), longName);
    assert.ok(nameEl.className.includes('truncate'));

    const expectedRoleSubline = `${ipRole} / ${oopRole}`;
    const roleEl = screen.getByText(expectedRoleSubline);
    assert.equal(roleEl.getAttribute('title'), expectedRoleSubline);
    assert.ok(roleEl.className.includes('truncate'));

    const noteEl = screen.getByText(longNote);
    assert.equal(noteEl.getAttribute('title'), longNote);
    assert.ok(noteEl.className.includes('truncate'));

    const stickyCell = nameEl.closest('th[scope="row"]');
    assert.ok(stickyCell?.className.includes('sm:max-w-[240px]'));
  });

  test('R872: sets data-scrolled-left="true" on horizontal scroll without re-rendering table rows', () => {
    const baseRows = buildEnrichedSquadRows([
      makePlayer({ id: 'p1', uid: 101, name: 'Sam Peeters', notes: 'Key striker' }),
    ]);
    let noteReads = 0;
    const spiedRow: EnrichedSquadRow = { ...baseRows[0]! };
    Object.defineProperty(spiedRow, 'cleanNote', {
      enumerable: true,
      configurable: true,
      get() {
        noteReads += 1;
        return 'Key striker';
      },
    });
    const rows: EnrichedSquadRow[] = [spiedRow];
    const activeColumns = ['pos', 'age', 'wage'] as const;
    const noopSort = () => {};
    const noopSelect = () => {};

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadDataTable
            activePreset={SQUAD_VIEW_PRESETS[0]!}
            activeColumns={[...activeColumns]}
            sortBy="name"
            sortDir="asc"
            handleHeaderSortClick={noopSort}
            visibleRows={rows}
            onSelectPlayer={noopSelect}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    const stickyCell = screen.getByText('Sam Peeters').closest('th[scope="row"]');
    assert.ok(stickyCell?.className.includes('squad-sticky-player-cell'));

    const scrollContainer = container.querySelector('.overflow-x-auto') as HTMLDivElement | null;
    assert.ok(scrollContainer);
    const scrollWrapper = scrollContainer.parentElement;
    assert.ok(scrollWrapper);
    Object.defineProperty(scrollContainer, 'clientWidth', { value: 400, configurable: true });
    Object.defineProperty(scrollContainer, 'scrollWidth', { value: 900, configurable: true });
    Object.defineProperty(scrollContainer, 'scrollLeft', {
      value: 0,
      writable: true,
      configurable: true,
    });

    assert.equal(scrollWrapper.getAttribute('data-scrolled-left'), null);
    const readsAfterMount = noteReads;
    assert.ok(readsAfterMount > 0);

    // Scroll right past 4px threshold -> sets data-scrolled-left="true" without re-rendering rows
    scrollContainer.scrollLeft = 100;
    fireEvent.scroll(scrollContainer);
    assert.equal(scrollWrapper.getAttribute('data-scrolled-left'), 'true');
    assert.equal(
      noteReads,
      readsAfterMount,
      'Horizontal scroll must not rebuild columns or re-render DataTable rows',
    );

    // Scroll back to 0 -> clears data-scrolled-left without re-rendering rows
    scrollContainer.scrollLeft = 0;
    fireEvent.scroll(scrollContainer);
    assert.equal(scrollWrapper.getAttribute('data-scrolled-left'), null);
    assert.equal(
      noteReads,
      readsAfterMount,
      'Returning scrollLeft to 0 must not re-render DataTable rows',
    );

    const bodyRows = Array.from(container.querySelectorAll('tbody tr'));
    assert.ok(bodyRows.length > 0);
    for (const tr of bodyRows) {
      const rowHeaders = tr.querySelectorAll('th[scope="row"]');
      assert.equal(rowHeaders.length, 1);
      assert.match(rowHeaders[0]!.className, /\bfont-normal\b/);
      assert.match(rowHeaders[0]!.className, /\bsticky\b/);
    }
  });
});
