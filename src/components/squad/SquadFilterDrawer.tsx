import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import {
  AvailabilityFilter,
  PositionGroupFilter,
  SquadAttributeFilterRule,
  SquadNumericRangeFilters,
  SquadRoleMatchMode,
} from '../../utils/squadViewHelpers';
import { useCurrency } from '../../context/CurrencyContext';
import {
  AttributeRuleBuilder,
  DualPhaseRoleFilterControls,
  NumericRangeInputs,
  type NumericRangeFieldSpec,
} from '../filters/PlayerFilterControls';
import { ToggleButton } from '../ToggleButton';

interface SquadFilterDrawerProps {
  filtersOpen: boolean;
  posFilter: PositionGroupFilter;
  setPosFilter: Dispatch<SetStateAction<PositionGroupFilter>>;
  statusFilter: string;
  setStatusFilter: Dispatch<SetStateAction<string>>;
  availabilityFilter: AvailabilityFilter;
  setAvailabilityFilter: Dispatch<SetStateAction<AvailabilityFilter>>;
  availableExpiryYears: string[];
  expiryYearFilter: string;
  setExpiryYearFilter: Dispatch<SetStateAction<string>>;
  numericRanges: SquadNumericRangeFilters;
  setNumericRanges: Dispatch<SetStateAction<SquadNumericRangeFilters>>;
  ipRoleFilter: string;
  setIpRoleFilter: Dispatch<SetStateAction<string>>;
  oopRoleFilter: string;
  setOopRoleFilter: Dispatch<SetStateAction<string>>;
  roleMatchMode: SquadRoleMatchMode;
  setRoleMatchMode: Dispatch<SetStateAction<SquadRoleMatchMode>>;
  roleFitMinPct: number;
  setRoleFitMinPct: Dispatch<SetStateAction<number>>;
  attributeRules: SquadAttributeFilterRule[];
  setAttributeRules: Dispatch<SetStateAction<SquadAttributeFilterRule[]>>;
  activeSecondaryFilterCount: number;
  search: string;
  handleResetFilters: () => void;
}

export const SquadFilterDrawer: React.FC<SquadFilterDrawerProps> = ({
  filtersOpen,
  posFilter,
  setPosFilter,
  statusFilter,
  setStatusFilter,
  availabilityFilter,
  setAvailabilityFilter,
  availableExpiryYears,
  expiryYearFilter,
  setExpiryYearFilter,
  numericRanges,
  setNumericRanges,
  ipRoleFilter,
  setIpRoleFilter,
  oopRoleFilter,
  setOopRoleFilter,
  roleMatchMode,
  setRoleMatchMode,
  roleFitMinPct,
  setRoleFitMinPct,
  attributeRules,
  setAttributeRules,
  activeSecondaryFilterCount,
  search,
  handleResetFilters,
}) => {
  const { currencySymbol } = useCurrency();

  if (!filtersOpen) return null;

  const rangeFields: readonly NumericRangeFieldSpec<keyof SquadNumericRangeFilters>[] = [
    {
      key: 'age',
      label: 'Age',
      ariaBase: 'Age',
      inputMode: 'numeric',
      min: 14,
      max: 50,
      step: 1,
      minPlaceholder: 'min',
      maxPlaceholder: 'max',
    },
    {
      key: 'wage',
      label: `Wage (${currencySymbol}/wk)`,
      ariaBase: 'Weekly Wage',
      inputMode: 'numeric',
      min: 0,
      step: 500,
      minPlaceholder: 'min',
      maxPlaceholder: 'max',
      wide: true,
    },
    {
      key: 'rating',
      label: 'Avg Rating',
      ariaBase: 'Average Rating',
      inputMode: 'decimal',
      min: 0,
      max: 10,
      step: 0.1,
      minPlaceholder: 'min',
      maxPlaceholder: 'max',
    },
    {
      key: 'ability',
      label: 'Ability ★',
      ariaBase: 'Ability Stars',
      inputMode: 'decimal',
      min: 1,
      max: 5,
      step: 0.5,
      minPlaceholder: '1.0',
      maxPlaceholder: '5.0',
    },
    {
      key: 'potential',
      label: 'Potential ★',
      ariaBase: 'Potential Stars',
      inputMode: 'decimal',
      min: 1,
      max: 5,
      step: 0.5,
      minPlaceholder: '1.0',
      maxPlaceholder: '5.0',
    },
  ];

  const updateRangeBound = (
    field: keyof SquadNumericRangeFilters,
    bound: 'min' | 'max',
    parsed: number | null,
  ) => {
    setNumericRanges((prev) => ({
      ...prev,
      [field]: { ...(prev[field] ?? { min: null, max: null }), [bound]: parsed },
    }));
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2.5">
      {/* Categorical Row 1: Position Group & Squad Status */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Position group filter"
          className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg max-w-full overflow-x-auto"
        >
          {(['ALL', 'GK', 'DEF', 'MID', 'FWD'] as const).map((grp) => (
            <ToggleButton
              key={grp}
              pressed={posFilter === grp}
              onClick={() => setPosFilter(grp)}
              className={`target-min inline-flex items-center justify-center px-2 py-1 type-meta font-semibold rounded-md transition cursor-pointer ${
                posFilter === grp
                  ? 'bg-white dark:bg-slate-900 text-emerald-500 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {grp}
            </ToggleButton>
          ))}
        </div>

        <div
          role="group"
          aria-label="Squad status filter"
          className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg max-w-full overflow-x-auto"
        >
          {(['ALL', 'Starter', 'Rotation', 'Youth', 'Surplus'] as const).map((st) => (
            <ToggleButton
              key={st}
              pressed={statusFilter === st}
              onClick={() => setStatusFilter(st)}
              className={`target-min inline-flex items-center justify-center px-2 py-1 type-meta font-medium rounded-md transition whitespace-nowrap cursor-pointer ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {st}
            </ToggleButton>
          ))}
        </div>
      </div>

      {/* Categorical Row 2: Availability & Contract Expiry */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Availability filter"
          className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg max-w-full overflow-x-auto"
        >
          {(
            [
              { id: 'ALL', label: 'All Avail.' },
              { id: 'AVAILABLE', label: 'Available' },
              { id: 'UNAVAILABLE', label: 'Banned / Inj' },
              { id: 'EXPIRING', label: 'Expiring ≤6m' },
            ] as const
          ).map((opt) => (
            <ToggleButton
              key={opt.id}
              pressed={availabilityFilter === opt.id}
              onClick={() => setAvailabilityFilter(opt.id)}
              className={`target-min inline-flex items-center justify-center px-2 py-1 type-meta font-medium rounded-md transition whitespace-nowrap cursor-pointer ${
                availabilityFilter === opt.id
                  ? 'bg-white dark:bg-slate-900 text-emerald-500 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {opt.label}
            </ToggleButton>
          ))}
        </div>

        {availableExpiryYears.length > 0 && (
          <select
            aria-label="Filter by contract expiry year"
            value={expiryYearFilter}
            onChange={(e) => setExpiryYearFilter(e.target.value)}
            className="target-min px-2.5 py-1 type-meta font-medium bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg max-w-full"
          >
            <option value="ALL">Expiry: All Years</option>
            {availableExpiryYears.map((yr) => (
              <option key={yr} value={yr}>
                Expires {yr}
              </option>
            ))}
          </select>
        )}
      </div>

      <hr className="border-slate-200 dark:border-slate-800" />

      {/* Section 1 & 2: Core Numeric Ranges & Dual-Phase FM27 Roles */}
      <div className="space-y-2 text-xs">
        <NumericRangeInputs
          fields={rangeFields}
          values={numericRanges}
          onChangeBound={updateRangeBound}
          layout="wrap"
        />

        <DualPhaseRoleFilterControls
          ipRoleFilter={ipRoleFilter}
          onChangeIpRole={setIpRoleFilter}
          oopRoleFilter={oopRoleFilter}
          onChangeOopRole={setOopRoleFilter}
          roleMatchMode={roleMatchMode}
          onChangeRoleMatchMode={setRoleMatchMode}
          roleFitMinPct={roleFitMinPct}
          onChangeRoleFitMinPct={setRoleFitMinPct}
        />
      </div>

      <hr className="border-slate-200 dark:border-slate-800" />

      {/* Section 3: Composable 47-Attribute Threshold Rules + Reset */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <AttributeRuleBuilder
            attributeRules={attributeRules}
            setAttributeRules={setAttributeRules}
            showReset={false}
          />
        </div>
        {(activeSecondaryFilterCount > 0 || Boolean(search)) && (
          <button
            type="button"
            onClick={handleResetFilters}
            className="target-min px-3 py-1 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 dark:text-rose-300 text-xs font-semibold transition cursor-pointer shrink-0"
          >
            Reset Filters
          </button>
        )}
      </div>
    </div>
  );
};
