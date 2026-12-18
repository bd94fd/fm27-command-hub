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
import type {
  AvailabilityFilter,
  PositionGroupFilter,
  SquadAttributeFilterRule,
  SquadNumericRangeFilters,
  SquadRoleMatchMode,
} from '../../utils/squadViewHelpers';
import { SquadActiveFilterChips } from './SquadActiveFilterChips';

function makeEmptyRanges(): SquadNumericRangeFilters {
  return {
    age: { min: null, max: null },
    wage: { min: null, max: null },
    rating: { min: null, max: null },
    ability: { min: null, max: null },
    potential: { min: null, max: null },
  };
}

interface FilterState {
  search: string;
  posFilter: PositionGroupFilter;
  statusFilter: string;
  availabilityFilter: AvailabilityFilter;
  expiryYearFilter: string;
  numericRanges: SquadNumericRangeFilters;
  ipRoleFilter: string;
  oopRoleFilter: string;
  roleMatchMode: SquadRoleMatchMode;
  roleFitMinPct: number;
  attributeRules: SquadAttributeFilterRule[];
}

function makeDefaultState(overrides: Partial<FilterState> = {}): FilterState {
  return {
    search: '',
    posFilter: 'ALL',
    statusFilter: 'ALL',
    availabilityFilter: 'ALL',
    expiryYearFilter: 'ALL',
    numericRanges: makeEmptyRanges(),
    ipRoleFilter: 'ALL',
    oopRoleFilter: 'ALL',
    roleMatchMode: 'assigned',
    roleFitMinPct: 75,
    attributeRules: [],
    ...overrides,
  };
}

describe('SquadActiveFilterChips', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when no filters are active (including whitespace search and empty attribute rule)', () => {
    const state = makeDefaultState({
      search: '   ',
      attributeRules: [{ id: 'empty-rule', key: 'attr_pace', min: null, max: null }],
    });

    const { container } = render(
      <SquadActiveFilterChips
        {...state}
        setSearch={() => {}}
        setPosFilter={() => {}}
        setStatusFilter={() => {}}
        setAvailabilityFilter={() => {}}
        setExpiryYearFilter={() => {}}
        setNumericRanges={() => {}}
        setIpRoleFilter={() => {}}
        setOopRoleFilter={() => {}}
        setAttributeRules={() => {}}
      />,
    );

    assert.equal(container.innerHTML, '');
  });

  test('renders all filter chips with range formatting, role fit suffixes, attribute rules, and invokes removal callbacks', () => {
    const state = makeDefaultState({
      search: ' Peeters ',
      posFilter: 'FWD',
      statusFilter: 'Starter',
      availabilityFilter: 'EXPIRING',
      expiryYearFilter: '2027',
      numericRanges: {
        age: { min: 18, max: 23 },
        wage: { min: 1000, max: null },
        rating: { min: null, max: 7.2 },
        ability: { min: 3.0, max: 4.5 },
        potential: { min: 4.0, max: null },
      },
      ipRoleFilter: 'Channel Forward',
      oopRoleFilter: 'Pressing Centre Forward',
      roleMatchMode: 'fit',
      roleFitMinPct: 78,
      attributeRules: [
        { id: 'r1', key: 'attr_pace', min: 15, max: null },
        {
          id: 'r2',
          key: 'attr_customMetric' as unknown as SquadAttributeFilterRule['key'],
          min: 10,
          max: 16,
        },
      ],
    });

    let lastSearch = state.search;
    let lastPos = state.posFilter;
    let lastStatus = state.statusFilter;
    let lastAvail = state.availabilityFilter;
    let lastExpiry = state.expiryYearFilter;
    let lastRanges = state.numericRanges;
    let lastIpRole = state.ipRoleFilter;
    let lastOopRole = state.oopRoleFilter;
    let lastAttrRules = state.attributeRules;

    render(
      <SquadActiveFilterChips
        {...state}
        setSearch={(v) => {
          lastSearch = typeof v === 'function' ? v(lastSearch) : v;
        }}
        setPosFilter={(v) => {
          lastPos = typeof v === 'function' ? v(lastPos) : v;
        }}
        setStatusFilter={(v) => {
          lastStatus = typeof v === 'function' ? v(lastStatus) : v;
        }}
        setAvailabilityFilter={(v) => {
          lastAvail = typeof v === 'function' ? v(lastAvail) : v;
        }}
        setExpiryYearFilter={(v) => {
          lastExpiry = typeof v === 'function' ? v(lastExpiry) : v;
        }}
        setNumericRanges={(v) => {
          lastRanges = typeof v === 'function' ? v(lastRanges) : v;
        }}
        setIpRoleFilter={(v) => {
          lastIpRole = typeof v === 'function' ? v(lastIpRole) : v;
        }}
        setOopRoleFilter={(v) => {
          lastOopRole = typeof v === 'function' ? v(lastOopRole) : v;
        }}
        setAttributeRules={(v) => {
          lastAttrRules = typeof v === 'function' ? v(lastAttrRules) : v;
        }}
      />,
    );

    // Chip labels
    assert.ok(screen.getByText('Search: "Peeters"'));
    assert.ok(screen.getByText('Pos: FWD'));
    assert.ok(screen.getByText('Status: Starter'));
    assert.ok(screen.getByText('Expiring ≤6m'));
    assert.ok(screen.getByText('Expires 2027'));
    assert.ok(screen.getByText('Age 18–23'));
    assert.ok(screen.getByText(/Wage ≥ £/));
    assert.ok(screen.getByText('Rating ≤ 7.2'));
    assert.ok(screen.getByText('Ability 3.0★–4.5★'));
    assert.ok(screen.getByText('Potential ≥ 4.0★'));
    assert.ok(screen.getByText('IP: Channel Forward ≥ 78%'));
    assert.ok(screen.getByText('OOP: Pressing Centre Forward ≥ 78%'));
    assert.ok(screen.getByText(/Pace ≥ 15/));
    assert.ok(screen.getByText('customMetric 10–16'));

    // Click every remove button and verify state updates
    fireEvent.click(screen.getByLabelText('Remove search filter'));
    assert.equal(lastSearch, '');

    fireEvent.click(screen.getByLabelText('Remove FWD position filter'));
    assert.equal(lastPos, 'ALL');

    fireEvent.click(screen.getByLabelText('Remove Starter status filter'));
    assert.equal(lastStatus, 'ALL');

    fireEvent.click(screen.getByLabelText('Remove Expiring ≤6m filter'));
    assert.equal(lastAvail, 'ALL');

    fireEvent.click(screen.getByLabelText('Remove expiry 2027 filter'));
    assert.equal(lastExpiry, 'ALL');

    fireEvent.click(screen.getByLabelText('Remove Age range filter'));
    assert.deepEqual(lastRanges.age, { min: null, max: null });

    fireEvent.click(screen.getByLabelText('Remove Weekly Wage range filter'));
    assert.deepEqual(lastRanges.wage, { min: null, max: null });

    fireEvent.click(screen.getByLabelText('Remove Average Rating range filter'));
    assert.deepEqual(lastRanges.rating, { min: null, max: null });

    fireEvent.click(screen.getByLabelText('Remove Ability Stars range filter'));
    assert.deepEqual(lastRanges.ability, { min: null, max: null });

    fireEvent.click(screen.getByLabelText('Remove Potential Stars range filter'));
    assert.deepEqual(lastRanges.potential, { min: null, max: null });

    fireEvent.click(screen.getByLabelText('Remove IP Role Channel Forward filter'));
    assert.equal(lastIpRole, 'ALL');

    fireEvent.click(screen.getByLabelText('Remove OOP Role Pressing Centre Forward filter'));
    assert.equal(lastOopRole, 'ALL');

    fireEvent.click(screen.getByLabelText('Remove customMetric attribute filter'));
    assert.deepEqual(
      lastAttrRules.map((r) => r.id),
      ['r1'],
    );
  });

  test('renders IP/OOP role chips without percentage suffix when roleMatchMode is assigned', () => {
    const state = makeDefaultState({
      ipRoleFilter: 'Ball-Playing Centre-Back',
      oopRoleFilter: 'Stopper',
      roleMatchMode: 'assigned',
      availabilityFilter: 'UNAVAILABLE',
    });

    render(
      <SquadActiveFilterChips
        {...state}
        setSearch={() => {}}
        setPosFilter={() => {}}
        setStatusFilter={() => {}}
        setAvailabilityFilter={() => {}}
        setExpiryYearFilter={() => {}}
        setNumericRanges={() => {}}
        setIpRoleFilter={() => {}}
        setOopRoleFilter={() => {}}
        setAttributeRules={() => {}}
      />,
    );

    assert.ok(screen.getByText('IP: Ball-Playing Centre-Back'));
    assert.ok(screen.getByText('OOP: Stopper'));
    assert.ok(screen.getByText('Banned / Inj'));
  });
});
