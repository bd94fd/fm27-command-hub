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
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import type { OpponentConquestRow, OpponentConquestSummary } from '../utils/opponentConquest';
import { OpponentConquestDexPanel } from './OpponentConquestDexPanel';

function makeRow(index: number, overrides: Partial<OpponentConquestRow> = {}): OpponentConquestRow {
  const opponent = overrides.opponent ?? `Club ${String(index).padStart(2, '0')}`;
  const normalizedKey = overrides.normalizedKey ?? opponent.toLowerCase().replace(/\s+/g, '-');
  return {
    opponent,
    normalizedKey,
    played: 3,
    wins: 2,
    draws: 1,
    losses: 0,
    goalsFor: 5,
    goalsAgainst: 2,
    goalDiff: 3,
    points: 7,
    ppg: 2.33,
    homePlayed: 2,
    homeWins: 1,
    awayPlayed: 1,
    awayWins: 1,
    status: 'beaten',
    homeConquered: true,
    awayConquered: true,
    lastFacedDate: '2027-01-10',
    ...overrides,
  };
}

function makeSummary(rowCount = 10): OpponentConquestSummary {
  const rows: OpponentConquestRow[] = Array.from({ length: rowCount }, (_, idx) => {
    if (idx === 0) {
      return makeRow(idx + 1, {
        opponent: 'Anderlecht',
        normalizedKey: 'anderlecht',
        played: 15,
        wins: 0,
        draws: 5,
        losses: 10,
        goalsFor: 1,
        goalsAgainst: 5,
        goalDiff: -4,
        points: 5,
        ppg: 0.33,
        homeWins: 0,
        awayWins: 0,
        status: 'unbeaten',
        homeConquered: false,
        awayConquered: false,
      });
    }
    return makeRow(idx + 1, { played: 12 - idx });
  });

  const beatenCount = rows.filter((r) => r.status === 'beaten').length;
  const unbeatenCount = rows.length - beatenCount;
  const awayConqueredCount = rows.filter((r) => r.awayConquered).length;

  return {
    rows,
    totalOpponents: rows.length,
    beatenCount,
    unbeatenCount,
    awayConqueredCount,
    totalMatches: rows.reduce((sum, r) => sum + r.played, 0),
    longestUnbeatenStreak: 6,
    longestWinlessStreak: 2,
    nemesis: rows[0] ?? null,
  };
}

describe('OpponentConquestDexPanel (R840 WCAG semantics)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('uses DisclosureButton with table aria-controls, removes aria-pressed from sortable headers, preserves row aria-pressed, and announces filter/opponent updates via persistent FilterResultsStatus', () => {
    const summary = makeSummary(10);
    const toggledKeys: string[] = [];

    const { rerender } = render(
      <OpponentConquestDexPanel
        summary={summary}
        activeOpponentKey={null}
        onToggleOpponentFilter={(key) => toggledKeys.push(key)}
        expanded={true}
        onToggleExpanded={() => {}}
      />,
    );

    // 1. Persistent live region stays quiet on initial mount and has no interactive children
    const liveStatus = screen.getByTestId('conquest-dex-filter-status');
    assert.equal(liveStatus.getAttribute('role'), 'status');
    assert.equal(liveStatus.getAttribute('aria-live'), 'polite');
    assert.equal(liveStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(liveStatus.textContent, '');
    assert.equal(liveStatus.querySelector('button'), null);

    // 2. Sortable <th> buttons use aria-sort on <th> without aria-pressed on <button>
    const table = screen.getByRole('table', { name: 'Opponent conquest ledger' });
    const tableId = table.getAttribute('id');
    assert.ok(tableId && tableId.length > 0, 'Expected stable id on conquest ledger <table>');

    const headers = within(table).getAllByRole('columnheader');
    assert.equal(headers.length, 7);
    for (const th of headers) {
      assert.ok(th.hasAttribute('aria-sort'), 'Expected aria-sort on sortable <th>');
      const btn = within(th).getByRole('button');
      assert.equal(
        btn.hasAttribute('aria-pressed'),
        false,
        `Sortable header button "${btn.textContent}" must not set aria-pressed`,
      );
    }

    // 3. Opponent row filter buttons preserve aria-pressed
    const anderlechtBtn = within(table).getByRole('button', { name: 'Anderlecht' });
    assert.equal(anderlechtBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(anderlechtBtn);
    assert.deepEqual(toggledKeys, ['anderlecht']);

    // 4. Expand rows button uses DisclosureButton with aria-expanded and aria-controls={tableId}
    const showAllBtn = screen.getByRole('button', { name: 'Show all 10 opponents' });
    assert.equal(showAllBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(showAllBtn.getAttribute('aria-controls'), tableId);
    fireEvent.click(showAllBtn);
    const showFewerBtn = screen.getByRole('button', { name: 'Show fewer opponents' });
    assert.equal(showFewerBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(showFewerBtn.getAttribute('aria-controls'), tableId);

    // 5. Status filter changes announce updated counts via FilterResultsStatus
    fireEvent.click(screen.getByRole('button', { name: /Not Yet Beaten \(1\)/i }));
    assert.equal(liveStatus.textContent, 'Showing 1 of 10 opponents (Not Yet Beaten).');

    // 6. Updating activeOpponentKey announces the opponent Match Log filter and sets row aria-pressed="true"
    rerender(
      <OpponentConquestDexPanel
        summary={summary}
        activeOpponentKey="anderlecht"
        onToggleOpponentFilter={(key) => toggledKeys.push(key)}
        expanded={true}
        onToggleExpanded={() => {}}
      />,
    );
    assert.equal(
      within(screen.getByRole('table', { name: 'Opponent conquest ledger' }))
        .getByRole('button', { name: 'Anderlecht' })
        .getAttribute('aria-pressed'),
      'true',
    );
    assert.match(liveStatus.textContent ?? '', /Match Log filtered to Anderlecht\./);
  });

  test('announces zero-match empty state when a status filter matches no opponents', () => {
    const allBeatenSummary = makeSummary(2);
    allBeatenSummary.rows = allBeatenSummary.rows.map((r) => ({
      ...r,
      status: 'beaten',
      awayConquered: true,
    }));
    allBeatenSummary.beatenCount = 2;
    allBeatenSummary.unbeatenCount = 0;

    render(
      <OpponentConquestDexPanel
        summary={allBeatenSummary}
        activeOpponentKey={null}
        onToggleOpponentFilter={() => {}}
        expanded={true}
        onToggleExpanded={() => {}}
      />,
    );

    const liveStatus = screen.getByTestId('conquest-dex-filter-status');
    assert.equal(liveStatus.textContent, '');

    fireEvent.click(screen.getByRole('button', { name: /Not Yet Beaten \(0\)/i }));
    assert.equal(liveStatus.textContent, 'No opponents match the Not Yet Beaten conquest filter.');

    const showAllBtn = screen.getByRole('button', { name: 'Show all opponents' });
    activateAndAssertFocusPreserved(showAllBtn, {
      label: 'OpponentConquestDexPanel Show all opponents',
      expectTarget: (el) => el.textContent?.trim().startsWith('All') ?? false,
      expectedDescription: 'All status filter button',
    });
  });
});
