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
import { CurrencyProvider } from '../../context/CurrencyContext';
import type { AvailabilityFilter, SquadSummaryStats } from '../../utils/squadViewHelpers';
import { SquadSummaryStrip } from './SquadSummaryStrip';

describe('R591 SquadSummaryStrip behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders singular vs plural player count and hides optional age/wage/alert pills when absent', () => {
    const emptyMetrics: SquadSummaryStats = {
      count: 1,
      avgAge: null,
      totalWagePw: 0,
      bannedCount: 0,
      injuredCount: 0,
      expiringSoonCount: 0,
    };

    const { container, rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <SquadSummaryStrip summary={emptyMetrics} setAvailabilityFilter={() => {}} />
      </CurrencyProvider>,
    );

    assert.match(container.textContent || '', /1 player(?!s)/);
    assert.equal(screen.queryByText(/Avg Age/i), null);
    assert.equal(screen.queryByText(/Wages/i), null);
    assert.equal(screen.queryByRole('button'), null);

    rerender(
      <CurrencyProvider currencySymbol="€">
        <SquadSummaryStrip
          summary={{
            count: 24,
            avgAge: 23.4,
            totalWagePw: 18500,
            bannedCount: 0,
            injuredCount: 0,
            expiringSoonCount: 0,
          }}
          setAvailabilityFilter={() => {}}
        />
      </CurrencyProvider>,
    );

    assert.match(container.textContent || '', /24 players/);
    assert.match(container.textContent || '', /Avg Age 23\.4/);
    assert.match(container.textContent || '', /Wages €18\.5K\/wk|Wages €18,500\/wk/);
  });

  test('toggles availability filter and exposes aria-pressed when Banned, Injured, and Expiring pills are clicked', () => {
    let filter: AvailabilityFilter = 'ALL';
    const summary: SquadSummaryStats = {
      count: 20,
      avgAge: 24.1,
      totalWagePw: 12000,
      bannedCount: 2,
      injuredCount: 3,
      expiringSoonCount: 4,
    };
    const setFilter = (
      updater: AvailabilityFilter | ((prev: AvailabilityFilter) => AvailabilityFilter),
    ) => {
      filter = typeof updater === 'function' ? updater(filter) : updater;
    };

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <SquadSummaryStrip
          summary={summary}
          availabilityFilter={filter}
          setAvailabilityFilter={setFilter}
        />
      </CurrencyProvider>,
    );

    const rerenderWithFilter = () =>
      rerender(
        <CurrencyProvider currencySymbol="£">
          <SquadSummaryStrip
            summary={summary}
            availabilityFilter={filter}
            setAvailabilityFilter={setFilter}
          />
        </CurrencyProvider>,
      );

    assert.equal(
      screen.getByRole('button', { name: '2 Banned' }).getAttribute('aria-pressed'),
      'false',
    );
    assert.equal(
      screen.getByRole('button', { name: '3 Injured' }).getAttribute('aria-pressed'),
      'false',
    );
    assert.equal(
      screen.getByRole('button', { name: '4 Expiring ≤6m' }).getAttribute('aria-pressed'),
      'false',
    );

    fireEvent.click(screen.getByRole('button', { name: '2 Banned' }));
    assert.equal(filter, 'UNAVAILABLE');
    rerenderWithFilter();
    assert.equal(
      screen.getByRole('button', { name: '2 Banned' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      screen.getByRole('button', { name: '3 Injured' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      screen.getByRole('button', { name: '4 Expiring ≤6m' }).getAttribute('aria-pressed'),
      'false',
    );

    fireEvent.click(screen.getByRole('button', { name: '2 Banned' }));
    assert.equal(filter, 'ALL');
    rerenderWithFilter();
    assert.equal(
      screen.getByRole('button', { name: '2 Banned' }).getAttribute('aria-pressed'),
      'false',
    );

    fireEvent.click(screen.getByRole('button', { name: '3 Injured' }));
    assert.equal(filter, 'UNAVAILABLE');
    rerenderWithFilter();
    assert.equal(
      screen.getByRole('button', { name: '3 Injured' }).getAttribute('aria-pressed'),
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: '3 Injured' }));
    assert.equal(filter, 'ALL');
    rerenderWithFilter();

    fireEvent.click(screen.getByRole('button', { name: '4 Expiring ≤6m' }));
    assert.equal(filter, 'EXPIRING');
    rerenderWithFilter();
    assert.equal(
      screen.getByRole('button', { name: '4 Expiring ≤6m' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      screen.getByRole('button', { name: '2 Banned' }).getAttribute('aria-pressed'),
      'false',
    );

    fireEvent.click(screen.getByRole('button', { name: '4 Expiring ≤6m' }));
    assert.equal(filter, 'ALL');
    rerenderWithFilter();
    assert.equal(
      screen.getByRole('button', { name: '4 Expiring ≤6m' }).getAttribute('aria-pressed'),
      'false',
    );
  });
});
