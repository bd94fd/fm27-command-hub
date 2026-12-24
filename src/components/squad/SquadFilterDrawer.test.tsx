/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React, { useState } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { CurrencyProvider } from '../../context/CurrencyContext';
import {
  EMPTY_SQUAD_NUMERIC_RANGES,
  type AvailabilityFilter,
  type PositionGroupFilter,
  type SquadAttributeFilterRule,
  type SquadNumericRangeFilters,
  type SquadRoleMatchMode,
} from '../../utils/squadViewHelpers';
import { SquadFilterDrawer } from './SquadFilterDrawer';

interface HarnessProps {
  filtersOpen?: boolean;
  availableExpiryYears?: string[];
  activeSecondaryFilterCount?: number;
  search?: string;
  initialPos?: PositionGroupFilter;
  initialStatus?: string;
  initialAvailability?: AvailabilityFilter;
  initialExpiryYear?: string;
  initialRanges?: SquadNumericRangeFilters;
  initialIpRole?: string;
  initialOopRole?: string;
  initialRoleMatchMode?: SquadRoleMatchMode;
  initialRoleFitMinPct?: number;
  initialAttributeRules?: SquadAttributeFilterRule[];
  onReset?: () => void;
  onStateChange?: (snapshot: {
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
  }) => void;
}

const StatefulSquadFilterDrawer: React.FC<HarnessProps> = ({
  filtersOpen = true,
  availableExpiryYears = ['2027', '2028', '2029'],
  activeSecondaryFilterCount = 0,
  search = '',
  initialPos = 'ALL',
  initialStatus = 'ALL',
  initialAvailability = 'ALL',
  initialExpiryYear = 'ALL',
  initialRanges = EMPTY_SQUAD_NUMERIC_RANGES,
  initialIpRole = 'ALL',
  initialOopRole = 'ALL',
  initialRoleMatchMode = 'assigned',
  initialRoleFitMinPct = 70,
  initialAttributeRules = [],
  onReset = () => {},
  onStateChange,
}) => {
  const [posFilter, setPosFilter] = useState<PositionGroupFilter>(initialPos);
  const [statusFilter, setStatusFilter] = useState<string>(initialStatus);
  const [availabilityFilter, setAvailabilityFilter] =
    useState<AvailabilityFilter>(initialAvailability);
  const [expiryYearFilter, setExpiryYearFilter] = useState<string>(initialExpiryYear);
  const [numericRanges, setNumericRanges] = useState<SquadNumericRangeFilters>(initialRanges);
  const [ipRoleFilter, setIpRoleFilter] = useState<string>(initialIpRole);
  const [oopRoleFilter, setOopRoleFilter] = useState<string>(initialOopRole);
  const [roleMatchMode, setRoleMatchMode] = useState<SquadRoleMatchMode>(initialRoleMatchMode);
  const [roleFitMinPct, setRoleFitMinPct] = useState<number>(initialRoleFitMinPct);
  const [attributeRules, setAttributeRules] =
    useState<SquadAttributeFilterRule[]>(initialAttributeRules);

  onStateChange?.({
    posFilter,
    statusFilter,
    availabilityFilter,
    expiryYearFilter,
    numericRanges,
    ipRoleFilter,
    oopRoleFilter,
    roleMatchMode,
    roleFitMinPct,
    attributeRules,
  });

  return (
    <CurrencyProvider currencySymbol="€">
      <SquadFilterDrawer
        filtersOpen={filtersOpen}
        posFilter={posFilter}
        setPosFilter={setPosFilter}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        availabilityFilter={availabilityFilter}
        setAvailabilityFilter={setAvailabilityFilter}
        availableExpiryYears={availableExpiryYears}
        expiryYearFilter={expiryYearFilter}
        setExpiryYearFilter={setExpiryYearFilter}
        numericRanges={numericRanges}
        setNumericRanges={setNumericRanges}
        ipRoleFilter={ipRoleFilter}
        setIpRoleFilter={setIpRoleFilter}
        oopRoleFilter={oopRoleFilter}
        setOopRoleFilter={setOopRoleFilter}
        roleMatchMode={roleMatchMode}
        setRoleMatchMode={setRoleMatchMode}
        roleFitMinPct={roleFitMinPct}
        setRoleFitMinPct={setRoleFitMinPct}
        attributeRules={attributeRules}
        setAttributeRules={setAttributeRules}
        activeSecondaryFilterCount={activeSecondaryFilterCount}
        search={search}
        handleResetFilters={onReset}
      />
    </CurrencyProvider>
  );
};

describe('R591 SquadFilterDrawer behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when closed and renders categorical, range, role, and attribute controls when open', () => {
    const { container, rerender } = render(<StatefulSquadFilterDrawer filtersOpen={false} />);
    assert.equal(container.innerHTML, '');

    rerender(<StatefulSquadFilterDrawer filtersOpen={true} />);
    assert.ok(screen.getByRole('button', { name: 'GK' }));
    assert.ok(screen.getByRole('button', { name: 'Starter' }));
    assert.ok(screen.getByRole('button', { name: 'Banned / Inj' }));
    assert.ok(screen.getByLabelText('Filter by contract expiry year'));
    assert.ok(screen.getByText('Wage (€/wk)'));
    assert.ok(screen.getByLabelText('In-Possession Role'));
    assert.ok(screen.getByLabelText('Out-of-Possession Role'));
    assert.equal(screen.queryByRole('button', { name: 'Reset Filters' }), null);
  });

  test('updates position, status, availability, and contract expiry year filters', () => {
    const stateRef: { current: Parameters<NonNullable<HarnessProps['onStateChange']>>[0] | null } =
      {
        current: null,
      };
    render(
      <StatefulSquadFilterDrawer
        onStateChange={(snap) => {
          stateRef.current = snap;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'MID' }));
    assert.equal(stateRef.current?.posFilter, 'MID');

    fireEvent.click(screen.getByRole('button', { name: 'Surplus' }));
    assert.equal(stateRef.current?.statusFilter, 'Surplus');

    fireEvent.click(screen.getByRole('button', { name: 'Expiring ≤6m' }));
    assert.equal(stateRef.current?.availabilityFilter, 'EXPIRING');

    const expirySelect = screen.getByLabelText(
      'Filter by contract expiry year',
    ) as HTMLSelectElement;
    fireEvent.change(expirySelect, { target: { value: '2028' } });
    assert.equal(stateRef.current?.expiryYearFilter, '2028');
  });

  test('hides expiry year select when availableExpiryYears is empty', () => {
    render(<StatefulSquadFilterDrawer availableExpiryYears={[]} />);
    assert.equal(screen.queryByLabelText('Filter by contract expiry year'), null);
  });

  test('updates numeric range bounds and handles undefined prior field gracefully', () => {
    const stateRef: { current: Parameters<NonNullable<HarnessProps['onStateChange']>>[0] | null } =
      {
        current: null,
      };
    render(
      <StatefulSquadFilterDrawer
        initialRanges={{}}
        onStateChange={(snap) => {
          stateRef.current = snap;
        }}
      />,
    );

    fireEvent.change(screen.getByLabelText('Minimum Age'), { target: { value: '19' } });
    fireEvent.change(screen.getByLabelText('Maximum Age'), { target: { value: '27' } });
    fireEvent.change(screen.getByLabelText('Maximum Weekly Wage'), { target: { value: '5000' } });
    fireEvent.change(screen.getByLabelText('Minimum Average Rating'), {
      target: { value: '7.1' },
    });

    assert.deepEqual(stateRef.current?.numericRanges.age, { min: 19, max: 27 });
    assert.deepEqual(stateRef.current?.numericRanges.wage, { min: null, max: 5000 });
    assert.deepEqual(stateRef.current?.numericRanges.rating, { min: 7.1, max: null });
  });

  test('updates dual-phase IP/OOP role filters, fit mode threshold, and attribute rules', () => {
    const stateRef: { current: Parameters<NonNullable<HarnessProps['onStateChange']>>[0] | null } =
      {
        current: null,
      };
    render(
      <StatefulSquadFilterDrawer
        onStateChange={(snap) => {
          stateRef.current = snap;
        }}
      />,
    );

    const ipSelect = screen.getByLabelText('In-Possession Role') as HTMLSelectElement;
    const firstIpOption = Array.from(ipSelect.options).find((o) => o.value !== 'ALL');
    assert.ok(firstIpOption, 'Expected at least one canonical IP role option');
    fireEvent.change(ipSelect, { target: { value: firstIpOption.value } });
    assert.equal(stateRef.current?.ipRoleFilter, firstIpOption.value);

    const oopSelect = screen.getByLabelText('Out-of-Possession Role') as HTMLSelectElement;
    const firstOopOption = Array.from(oopSelect.options).find((o) => o.value !== 'ALL');
    assert.ok(firstOopOption, 'Expected at least one canonical OOP role option');
    fireEvent.change(oopSelect, { target: { value: firstOopOption.value } });
    assert.equal(stateRef.current?.oopRoleFilter, firstOopOption.value);

    fireEvent.click(screen.getByRole('button', { name: /Fit ≥ 70%/i }));
    assert.equal(stateRef.current?.roleMatchMode, 'fit');

    const minFitInput = screen.getByLabelText('Minimum role fit percentage');
    fireEvent.change(minFitInput, { target: { value: '82' } });
    assert.equal(stateRef.current?.roleFitMinPct, 82);

    fireEvent.click(screen.getByRole('button', { name: /Add Attribute/i }));
    assert.equal(stateRef.current?.attributeRules.length, 1);
  });

  test('shows Reset Filters when secondary filters or search are active and invokes callback', () => {
    let resetCalls = 0;
    const { rerender } = render(
      <StatefulSquadFilterDrawer
        activeSecondaryFilterCount={2}
        onReset={() => {
          resetCalls += 1;
        }}
      />,
    );

    const resetBtn = screen.getByRole('button', { name: 'Reset Filters' });
    fireEvent.click(resetBtn);
    assert.equal(resetCalls, 1);

    rerender(
      <StatefulSquadFilterDrawer
        activeSecondaryFilterCount={0}
        search="Peeters"
        onReset={() => {
          resetCalls += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    assert.equal(resetCalls, 2);
  });

  test('R763: exposes role="group" labels and aria-pressed transitions across all three filter groups including reset', () => {
    const ResettableHarness: React.FC = () => {
      const [posFilter, setPosFilter] = useState<PositionGroupFilter>('ALL');
      const [statusFilter, setStatusFilter] = useState<string>('ALL');
      const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('ALL');
      const [expiryYearFilter, setExpiryYearFilter] = useState<string>('ALL');
      const [numericRanges, setNumericRanges] = useState<SquadNumericRangeFilters>(
        EMPTY_SQUAD_NUMERIC_RANGES,
      );
      const [ipRoleFilter, setIpRoleFilter] = useState<string>('ALL');
      const [oopRoleFilter, setOopRoleFilter] = useState<string>('ALL');
      const [roleMatchMode, setRoleMatchMode] = useState<SquadRoleMatchMode>('assigned');
      const [roleFitMinPct, setRoleFitMinPct] = useState<number>(70);
      const [attributeRules, setAttributeRules] = useState<SquadAttributeFilterRule[]>([]);

      const activeCount =
        (posFilter !== 'ALL' ? 1 : 0) +
        (statusFilter !== 'ALL' ? 1 : 0) +
        (availabilityFilter !== 'ALL' ? 1 : 0);

      return (
        <CurrencyProvider currencySymbol="€">
          <SquadFilterDrawer
            filtersOpen={true}
            posFilter={posFilter}
            setPosFilter={setPosFilter}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            availabilityFilter={availabilityFilter}
            setAvailabilityFilter={setAvailabilityFilter}
            availableExpiryYears={[]}
            expiryYearFilter={expiryYearFilter}
            setExpiryYearFilter={setExpiryYearFilter}
            numericRanges={numericRanges}
            setNumericRanges={setNumericRanges}
            ipRoleFilter={ipRoleFilter}
            setIpRoleFilter={setIpRoleFilter}
            oopRoleFilter={oopRoleFilter}
            setOopRoleFilter={setOopRoleFilter}
            roleMatchMode={roleMatchMode}
            setRoleMatchMode={setRoleMatchMode}
            roleFitMinPct={roleFitMinPct}
            setRoleFitMinPct={setRoleFitMinPct}
            attributeRules={attributeRules}
            setAttributeRules={setAttributeRules}
            activeSecondaryFilterCount={activeCount}
            search=""
            handleResetFilters={() => {
              setPosFilter('ALL');
              setStatusFilter('ALL');
              setAvailabilityFilter('ALL');
            }}
          />
        </CurrencyProvider>
      );
    };

    render(<ResettableHarness />);

    const posGroup = screen.getByRole('group', { name: 'Position group filter' });
    const statusGroup = screen.getByRole('group', { name: 'Squad status filter' });
    const availGroup = screen.getByRole('group', { name: 'Availability filter' });

    const getGroupButton = (group: HTMLElement, label: string): HTMLButtonElement => {
      const btn = Array.from(group.querySelectorAll('button')).find(
        (el) => el.textContent?.trim() === label,
      );
      assert.ok(btn, `Expected button "${label}" inside ${group.getAttribute('aria-label')}`);
      return btn;
    };

    // Default pressed states
    assert.equal(getGroupButton(posGroup, 'ALL').getAttribute('aria-pressed'), 'true');
    assert.equal(getGroupButton(posGroup, 'MID').getAttribute('aria-pressed'), 'false');
    assert.equal(getGroupButton(statusGroup, 'ALL').getAttribute('aria-pressed'), 'true');
    assert.equal(getGroupButton(statusGroup, 'Surplus').getAttribute('aria-pressed'), 'false');
    assert.equal(getGroupButton(availGroup, 'All Avail.').getAttribute('aria-pressed'), 'true');
    assert.equal(getGroupButton(availGroup, 'Expiring ≤6m').getAttribute('aria-pressed'), 'false');

    // Select non-default options in each group
    fireEvent.click(getGroupButton(posGroup, 'MID'));
    fireEvent.click(getGroupButton(statusGroup, 'Surplus'));
    fireEvent.click(getGroupButton(availGroup, 'Expiring ≤6m'));

    assert.equal(getGroupButton(posGroup, 'ALL').getAttribute('aria-pressed'), 'false');
    assert.equal(getGroupButton(posGroup, 'MID').getAttribute('aria-pressed'), 'true');
    assert.equal(getGroupButton(statusGroup, 'ALL').getAttribute('aria-pressed'), 'false');
    assert.equal(getGroupButton(statusGroup, 'Surplus').getAttribute('aria-pressed'), 'true');
    assert.equal(getGroupButton(availGroup, 'All Avail.').getAttribute('aria-pressed'), 'false');
    assert.equal(getGroupButton(availGroup, 'Expiring ≤6m').getAttribute('aria-pressed'), 'true');

    // Reset Filters restores aria-pressed="true" on all 3 default buttons
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    assert.equal(getGroupButton(posGroup, 'ALL').getAttribute('aria-pressed'), 'true');
    assert.equal(getGroupButton(posGroup, 'MID').getAttribute('aria-pressed'), 'false');
    assert.equal(getGroupButton(statusGroup, 'ALL').getAttribute('aria-pressed'), 'true');
    assert.equal(getGroupButton(statusGroup, 'Surplus').getAttribute('aria-pressed'), 'false');
    assert.equal(getGroupButton(availGroup, 'All Avail.').getAttribute('aria-pressed'), 'true');
    assert.equal(getGroupButton(availGroup, 'Expiring ≤6m').getAttribute('aria-pressed'), 'false');
  });
});
