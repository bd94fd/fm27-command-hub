import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Plus, RotateCcw, X } from 'lucide-react';
import {
  AvailabilityFilter,
  PositionGroupFilter,
  SquadAttributeFilterRule,
  SquadAttributeSortKey,
  SquadNumericRangeFilters,
  SquadRoleMatchMode,
  hasActiveNumericRange,
} from '../../utils/squadViewHelpers';
import { getSortOptionsForCategory } from '../../utils/squadSortCatalog';
import { FM27_TOUCHLINE_ROLES } from '../../utils/dualPhaseRoleEngine';
import { useCurrency } from '../../context/CurrencyContext';

const CANONICAL_IP_ROLES: readonly string[] = Array.from(
  new Set(FM27_TOUCHLINE_ROLES.filter((r) => r.phase === 'in').map((r) => r.name)),
).sort((a, b) => a.localeCompare(b));

const CANONICAL_OOP_ROLES: readonly string[] = Array.from(
  new Set(FM27_TOUCHLINE_ROLES.filter((r) => r.phase === 'out').map((r) => r.name)),
).sort((a, b) => a.localeCompare(b));

const ATTRIBUTE_FILTER_OPTIONS = getSortOptionsForCategory('attributes');

function parseOptionalNumericInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatInputNumber(value?: number | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

interface RangeFieldConfig {
  key: keyof SquadNumericRangeFilters;
  label: string;
  ariaBase: string;
  inputMode: 'numeric' | 'decimal';
  min: number;
  max?: number;
  step: number;
  minPlaceholder: string;
  maxPlaceholder: string;
  wide?: boolean;
}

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

  const rangeFields: readonly RangeFieldConfig[] = [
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
    raw: string,
  ) => {
    const parsed = parseOptionalNumericInput(raw);
    setNumericRanges((prev) => ({
      ...prev,
      [field]: { ...(prev[field] ?? { min: null, max: null }), [bound]: parsed },
    }));
  };

  const handleAddAttributeRule = () => {
    const usedKeys = new Set(attributeRules.map((r) => r.key));
    const nextOption =
      ATTRIBUTE_FILTER_OPTIONS.find((opt) => !usedKeys.has(opt.value as SquadAttributeSortKey)) ??
      ATTRIBUTE_FILTER_OPTIONS[0];
    if (!nextOption) return;
    setAttributeRules((prev) => [
      ...prev,
      {
        id: `attr-${Date.now()}-${prev.length}`,
        key: nextOption.value as SquadAttributeSortKey,
        min: 14,
        max: null,
      },
    ]);
  };

  const updateAttributeRule = (
    id: string,
    patch: Partial<Pick<SquadAttributeFilterRule, 'key' | 'min' | 'max'>>,
  ) => {
    setAttributeRules((prev) =>
      prev.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)),
    );
  };

  const rangeInputClass = (isActive: boolean, wide?: boolean) =>
    `target-min ${wide ? 'w-20' : 'w-16'} px-2 py-1 rounded-md bg-white dark:bg-slate-900 border font-mono tabular-nums text-center text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
      isActive
        ? 'border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
        : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500'
    }`;

  const roleSelectClass = (isActive: boolean) =>
    `target-min min-w-0 max-w-full px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-900 border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
      isActive
        ? 'border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
        : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
    }`;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2.5">
      {/* Categorical Row 1: Position Group & Squad Status */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg max-w-full overflow-x-auto">
          {(['ALL', 'GK', 'DEF', 'MID', 'FWD'] as const).map((grp) => (
            <button
              key={grp}
              type="button"
              onClick={() => setPosFilter(grp)}
              className={`target-min inline-flex items-center justify-center px-2 py-1 text-micro font-semibold rounded-md transition cursor-pointer ${
                posFilter === grp
                  ? 'bg-white dark:bg-slate-900 text-emerald-500 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {grp}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg max-w-full overflow-x-auto">
          {(['ALL', 'Starter', 'Rotation', 'Youth', 'Surplus'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`target-min inline-flex items-center justify-center px-2 py-1 text-micro font-medium rounded-md transition whitespace-nowrap cursor-pointer ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Categorical Row 2: Availability & Contract Expiry */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg max-w-full overflow-x-auto">
          {(
            [
              { id: 'ALL', label: 'All Avail.' },
              { id: 'AVAILABLE', label: 'Available' },
              { id: 'UNAVAILABLE', label: 'Banned / Inj' },
              { id: 'EXPIRING', label: 'Expiring ≤6m' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setAvailabilityFilter(opt.id)}
              className={`target-min inline-flex items-center justify-center px-2 py-1 text-micro font-medium rounded-md transition whitespace-nowrap cursor-pointer ${
                availabilityFilter === opt.id
                  ? 'bg-white dark:bg-slate-900 text-emerald-500 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {availableExpiryYears.length > 0 && (
          <select
            aria-label="Filter by contract expiry year"
            value={expiryYearFilter}
            onChange={(e) => setExpiryYearFilter(e.target.value)}
            className="target-min px-2.5 py-1 text-micro font-medium bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg max-w-full"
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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {rangeFields.map((field) => {
            const current = numericRanges[field.key];
            return (
              <div key={field.key} className="flex items-center gap-1.5">
                <span className="text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
                  {field.label}
                </span>
                <input
                  type="number"
                  inputMode={field.inputMode}
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  aria-label={`Minimum ${field.ariaBase}`}
                  placeholder={field.minPlaceholder}
                  value={formatInputNumber(current?.min)}
                  onChange={(e) => updateRangeBound(field.key, 'min', e.target.value)}
                  className={rangeInputClass(
                    hasActiveNumericRange({ min: current?.min }),
                    field.wide,
                  )}
                />
                <span className="text-slate-500">to</span>
                <input
                  type="number"
                  inputMode={field.inputMode}
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  aria-label={`Maximum ${field.ariaBase}`}
                  placeholder={field.maxPlaceholder}
                  value={formatInputNumber(current?.max)}
                  onChange={(e) => updateRangeBound(field.key, 'max', e.target.value)}
                  className={rangeInputClass(
                    hasActiveNumericRange({ max: current?.max }),
                    field.wide,
                  )}
                />
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 min-w-0 max-w-full">
            <span className="text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
              IP Role
            </span>
            <select
              aria-label="In-Possession Role"
              value={ipRoleFilter}
              onChange={(e) => setIpRoleFilter(e.target.value)}
              className={roleSelectClass(ipRoleFilter !== 'ALL')}
            >
              <option value="ALL">All IP Roles</option>
              {CANONICAL_IP_ROLES.map((roleName) => (
                <option key={roleName} value={roleName}>
                  {roleName}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 min-w-0 max-w-full">
            <span className="text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
              OOP Role
            </span>
            <select
              aria-label="Out-of-Possession Role"
              value={oopRoleFilter}
              onChange={(e) => setOopRoleFilter(e.target.value)}
              className={roleSelectClass(oopRoleFilter !== 'ALL')}
            >
              <option value="ALL">All OOP Roles</option>
              {CANONICAL_OOP_ROLES.map((roleName) => (
                <option key={roleName} value={roleName}>
                  {roleName}
                </option>
              ))}
            </select>
          </div>

          <div className="inline-flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
            {(
              [
                { id: 'assigned', label: 'Assigned' },
                { id: 'fit', label: `Fit ≥ ${roleFitMinPct}%` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRoleMatchMode(opt.id)}
                className={`target-min inline-flex items-center justify-center px-2.5 py-1 text-micro font-semibold rounded-md transition whitespace-nowrap cursor-pointer tabular-nums ${
                  roleMatchMode === opt.id
                    ? 'bg-white dark:bg-slate-900 text-emerald-500 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {roleMatchMode === 'fit' && (
            <div className="flex items-center gap-1">
              <span className="text-slate-500 dark:text-slate-400 text-micro font-medium">
                Min Fit %
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                step={5}
                aria-label="Minimum role fit percentage"
                value={roleFitMinPct}
                onChange={(e) => {
                  const next = parseOptionalNumericInput(e.target.value);
                  if (next !== null) {
                    setRoleFitMinPct(Math.max(1, Math.min(100, Math.round(next))));
                  }
                }}
                className={rangeInputClass(true)}
              />
            </div>
          )}
        </div>
      </div>

      <hr className="border-slate-200 dark:border-slate-800" />

      {/* Section 3: Composable 47-Attribute Threshold Rules + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {attributeRules.map((rule) => (
            <div
              key={rule.id}
              className="inline-flex flex-wrap items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 max-w-full"
            >
              <select
                aria-label="Attribute filter key"
                value={rule.key}
                onChange={(e) =>
                  updateAttributeRule(rule.id, {
                    key: e.target.value as SquadAttributeSortKey,
                  })
                }
                className="target-min max-w-full min-w-0 bg-transparent text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none"
              >
                {ATTRIBUTE_FILTER_OPTIONS.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    {opt.label}
                  </option>
                ))}
              </select>

              <span className="text-slate-500 text-micro">min</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={20}
                step={1}
                aria-label="Attribute minimum value"
                placeholder="1"
                value={formatInputNumber(rule.min)}
                onChange={(e) =>
                  updateAttributeRule(rule.id, { min: parseOptionalNumericInput(e.target.value) })
                }
                className="target-min w-12 px-1.5 py-0.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono tabular-nums text-center text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />

              <span className="text-slate-500 text-micro">max</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={20}
                step={1}
                aria-label="Attribute maximum value"
                placeholder="20"
                value={formatInputNumber(rule.max)}
                onChange={(e) =>
                  updateAttributeRule(rule.id, { max: parseOptionalNumericInput(e.target.value) })
                }
                className="target-min w-12 px-1.5 py-0.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono tabular-nums text-center text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />

              <button
                type="button"
                onClick={() => setAttributeRules((prev) => prev.filter((r) => r.id !== rule.id))}
                aria-label="Remove attribute rule"
                className="target-min inline-flex items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:text-rose-500 dark:hover:text-rose-300 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}

          <button
            type="button"
            onClick={handleAddAttributeRule}
            className="target-min inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-dashed border-slate-400 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Attribute
          </button>
        </div>

        {(activeSecondaryFilterCount > 0 || search) && (
          <button
            type="button"
            onClick={handleResetFilters}
            className="target-min inline-flex items-center gap-1 px-2 py-1 type-meta font-semibold text-rose-500 dark:text-rose-400 hover:text-rose-600 dark:hover:text-rose-300 cursor-pointer ml-auto"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reset
          </button>
        )}
      </div>
    </div>
  );
};
