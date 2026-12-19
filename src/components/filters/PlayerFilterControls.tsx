/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R305: Reusable filter drawer controls (numeric ranges, dual-phase IP/OOP
 * role fit selector, and composable 47-attribute threshold rule builder)
 * shared between SquadFilterDrawer and ShortlistFilterDrawer with zero
 * cross-imports between src/components/squad/ and src/components/recruitment/.
 */

import React, { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Plus, RotateCcw, X } from 'lucide-react';
import {
  ATTRIBUTE_FILTER_OPTIONS,
  CANONICAL_IP_ROLES,
  CANONICAL_OOP_ROLES,
  formatCompactFeeInput,
  formatInputNumber,
  hasActiveNumericRange,
  parseCompactMoneyInput,
  parseOptionalNumericInput,
  type AttributeFilterRule,
  type NumericRangeFilter,
  type PlayerAttributeFilterKey,
  type RoleMatchMode,
} from '../../utils/playerFilterPredicates';

export interface NumericRangeFieldSpec<K extends string = string> {
  key: K;
  label: string;
  ariaBase: string;
  inputMode: 'numeric' | 'decimal' | 'text';
  min?: number;
  max?: number;
  step?: number;
  minPlaceholder: string;
  maxPlaceholder: string;
  wide?: boolean;
  compactMoney?: boolean;
}

interface CompactMoneyInputProps {
  value?: number | null;
  placeholder: string;
  ariaLabel: string;
  className: string;
  onCommit: (next: number | null) => void;
}

const CompactMoneyInput: React.FC<CompactMoneyInputProps> = ({
  value,
  placeholder,
  ariaLabel,
  className,
  onCommit,
}) => {
  const formatted = formatCompactFeeInput(value);
  const [draft, setDraft] = useState(formatted);

  useEffect(() => {
    setDraft(formatCompactFeeInput(value));
  }, [value]);

  return (
    <input
      type="text"
      inputMode="text"
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        if (!nextRaw.trim()) {
          onCommit(null);
          return;
        }
        const parsed = parseCompactMoneyInput(nextRaw);
        if (parsed !== null) {
          onCommit(parsed);
        }
      }}
      onBlur={() => setDraft(formatCompactFeeInput(value))}
      className={className}
    />
  );
};

export interface NumericRangeInputsProps<K extends string> {
  fields: readonly NumericRangeFieldSpec<K>[];
  values: Partial<Record<K, NumericRangeFilter>>;
  onChangeBound: (field: K, bound: 'min' | 'max', value: number | null) => void;
  layout?: 'wrap' | 'grid';
}

export function NumericRangeInputs<K extends string>({
  fields,
  values,
  onChangeBound,
  layout = 'wrap',
}: NumericRangeInputsProps<K>): React.ReactElement {
  const rangeInputClass = (isActive: boolean, wide?: boolean) =>
    `min-h-[44px] desktop-shell:min-h-[36px] ${layout === 'grid' ? 'w-full min-w-0' : wide ? 'w-20 min-w-[44px]' : 'w-16 min-w-[44px]'} px-2 py-1 rounded-md bg-white dark:bg-slate-900 border font-mono tabular-nums text-center text-base desktop-shell:text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
      isActive
        ? 'border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
        : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder:text-slate-400'
    }`;

  if (layout === 'grid') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {fields.map((field) => {
          const current = values[field.key];
          return (
            <div key={field.key} className="flex flex-col gap-1 min-w-0">
              <span className="type-label text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
                {field.label}
              </span>
              <div className="flex items-center gap-1.5">
                {field.compactMoney ? (
                  <>
                    <CompactMoneyInput
                      value={current?.min}
                      placeholder={field.minPlaceholder}
                      ariaLabel={`Minimum ${field.ariaBase}`}
                      className={rangeInputClass(hasActiveNumericRange({ min: current?.min }))}
                      onCommit={(val) => onChangeBound(field.key, 'min', val)}
                    />
                    <span className="text-slate-500 shrink-0">to</span>
                    <CompactMoneyInput
                      value={current?.max}
                      placeholder={field.maxPlaceholder}
                      ariaLabel={`Maximum ${field.ariaBase}`}
                      className={rangeInputClass(hasActiveNumericRange({ max: current?.max }))}
                      onCommit={(val) => onChangeBound(field.key, 'max', val)}
                    />
                  </>
                ) : (
                  <>
                    <input
                      type="number"
                      inputMode={field.inputMode === 'decimal' ? 'decimal' : 'numeric'}
                      min={field.min}
                      max={field.max}
                      step={field.step}
                      aria-label={`Minimum ${field.ariaBase}`}
                      placeholder={field.minPlaceholder}
                      value={formatInputNumber(current?.min)}
                      onChange={(e) =>
                        onChangeBound(field.key, 'min', parseOptionalNumericInput(e.target.value))
                      }
                      className={rangeInputClass(hasActiveNumericRange({ min: current?.min }))}
                    />
                    <span className="text-slate-500 shrink-0">to</span>
                    <input
                      type="number"
                      inputMode={field.inputMode === 'decimal' ? 'decimal' : 'numeric'}
                      min={field.min}
                      max={field.max}
                      step={field.step}
                      aria-label={`Maximum ${field.ariaBase}`}
                      placeholder={field.maxPlaceholder}
                      value={formatInputNumber(current?.max)}
                      onChange={(e) =>
                        onChangeBound(field.key, 'max', parseOptionalNumericInput(e.target.value))
                      }
                      className={rangeInputClass(hasActiveNumericRange({ max: current?.max }))}
                    />
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
      {fields.map((field) => {
        const current = values[field.key];
        return (
          <div key={field.key} className="flex items-center gap-1.5">
            <span className="text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
              {field.label}
            </span>
            {field.compactMoney ? (
              <>
                <CompactMoneyInput
                  value={current?.min}
                  placeholder={field.minPlaceholder}
                  ariaLabel={`Minimum ${field.ariaBase}`}
                  className={rangeInputClass(
                    hasActiveNumericRange({ min: current?.min }),
                    field.wide,
                  )}
                  onCommit={(val) => onChangeBound(field.key, 'min', val)}
                />
                <span className="text-slate-500">to</span>
                <CompactMoneyInput
                  value={current?.max}
                  placeholder={field.maxPlaceholder}
                  ariaLabel={`Maximum ${field.ariaBase}`}
                  className={rangeInputClass(
                    hasActiveNumericRange({ max: current?.max }),
                    field.wide,
                  )}
                  onCommit={(val) => onChangeBound(field.key, 'max', val)}
                />
              </>
            ) : (
              <>
                <input
                  type="number"
                  inputMode={field.inputMode === 'decimal' ? 'decimal' : 'numeric'}
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  aria-label={`Minimum ${field.ariaBase}`}
                  placeholder={field.minPlaceholder}
                  value={formatInputNumber(current?.min)}
                  onChange={(e) =>
                    onChangeBound(field.key, 'min', parseOptionalNumericInput(e.target.value))
                  }
                  className={rangeInputClass(
                    hasActiveNumericRange({ min: current?.min }),
                    field.wide,
                  )}
                />
                <span className="text-slate-500">to</span>
                <input
                  type="number"
                  inputMode={field.inputMode === 'decimal' ? 'decimal' : 'numeric'}
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  aria-label={`Maximum ${field.ariaBase}`}
                  placeholder={field.maxPlaceholder}
                  value={formatInputNumber(current?.max)}
                  onChange={(e) =>
                    onChangeBound(field.key, 'max', parseOptionalNumericInput(e.target.value))
                  }
                  className={rangeInputClass(
                    hasActiveNumericRange({ max: current?.max }),
                    field.wide,
                  )}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export interface DualPhaseRoleFilterControlsProps {
  ipRoleFilter: string;
  onChangeIpRole: (next: string) => void;
  oopRoleFilter: string;
  onChangeOopRole: (next: string) => void;
  roleMatchMode: RoleMatchMode;
  onChangeRoleMatchMode: (next: RoleMatchMode) => void;
  roleFitMinPct: number;
  onChangeRoleFitMinPct: (next: number) => void;
}

export const DualPhaseRoleFilterControls: React.FC<DualPhaseRoleFilterControlsProps> = ({
  ipRoleFilter,
  onChangeIpRole,
  oopRoleFilter,
  onChangeOopRole,
  roleMatchMode,
  onChangeRoleMatchMode,
  roleFitMinPct,
  onChangeRoleFitMinPct,
}) => {
  const roleSelectClass = (isActive: boolean) =>
    `min-h-[44px] desktop-shell:min-h-[36px] min-w-0 max-w-full px-3 py-1 text-base desktop-shell:text-xs font-medium bg-white dark:bg-slate-900 border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
      isActive
        ? 'border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
        : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
    }`;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <div className="flex items-center gap-1.5 min-w-0 max-w-full">
        <span className="text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
          IP Role
        </span>
        <select
          aria-label="In-Possession Role"
          value={ipRoleFilter}
          onChange={(e) => onChangeIpRole(e.target.value)}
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
          onChange={(e) => onChangeOopRole(e.target.value)}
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

      <div className="inline-flex flex-wrap items-center gap-1 p-0.5 max-w-full bg-slate-200/70 dark:bg-slate-800 rounded-lg">
        {(
          [
            { id: 'assigned', label: 'Assigned' },
            { id: 'fit', label: `Fit ≥ ${roleFitMinPct}%` },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={roleMatchMode === opt.id}
            onClick={() => onChangeRoleMatchMode(opt.id)}
            className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 inline-flex items-center justify-center px-3 py-1 type-meta font-semibold rounded-md transition whitespace-nowrap cursor-pointer tabular-nums ${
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
          <span className="text-slate-500 dark:text-slate-400 type-meta font-medium">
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
                onChangeRoleFitMinPct(Math.max(1, Math.min(100, Math.round(next))));
              }
            }}
            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 w-16 px-2 py-1 rounded-md bg-white dark:bg-slate-900 border border-emerald-500/60 font-mono tabular-nums text-center text-base desktop-shell:text-xs text-emerald-800 dark:text-emerald-300 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
      )}
    </div>
  );
};

export interface AttributeRuleBuilderProps {
  attributeRules: AttributeFilterRule[];
  setAttributeRules: Dispatch<SetStateAction<AttributeFilterRule[]>>;
  showReset?: boolean;
  onReset?: () => void;
}

export const AttributeRuleBuilder: React.FC<AttributeRuleBuilderProps> = ({
  attributeRules,
  setAttributeRules,
  showReset = false,
  onReset,
}) => {
  const handleAddAttributeRule = () => {
    const usedKeys = new Set(attributeRules.map((r) => r.key));
    const nextOption =
      ATTRIBUTE_FILTER_OPTIONS.find((opt) => !usedKeys.has(opt.value)) ??
      ATTRIBUTE_FILTER_OPTIONS[0];
    if (!nextOption) return;
    setAttributeRules((prev) => [
      ...prev,
      {
        id: `attr-${Date.now()}-${prev.length}`,
        key: nextOption.value,
        min: 14,
        max: null,
      },
    ]);
  };

  const updateAttributeRule = (
    id: string,
    patch: Partial<Pick<AttributeFilterRule, 'key' | 'min' | 'max'>>,
  ) => {
    setAttributeRules((prev) =>
      prev.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)),
    );
  };

  return (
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
                  key: e.target.value as PlayerAttributeFilterKey,
                })
              }
              className="min-h-[44px] desktop-shell:min-h-[36px] max-w-full min-w-0 bg-transparent text-base desktop-shell:text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none"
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

            <span className="text-slate-500 type-meta">min</span>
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
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 w-12 px-1.5 py-0.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono tabular-nums text-center text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />

            <span className="text-slate-500 type-meta">max</span>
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
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 w-12 px-1.5 py-0.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono tabular-nums text-center text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />

            <button
              type="button"
              onClick={() => setAttributeRules((prev) => prev.filter((r) => r.id !== rule.id))}
              aria-label="Remove attribute rule"
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:text-rose-500 dark:hover:text-rose-300 transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}

        <button
          type="button"
          onClick={handleAddAttributeRule}
          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-dashed border-slate-400 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium transition cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Add Attribute
        </button>
      </div>

      {showReset && onReset && (
        <button
          type="button"
          onClick={onReset}
          className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 inline-flex items-center gap-1 px-2 py-1 type-meta font-semibold text-rose-500 dark:text-rose-400 hover:text-rose-600 dark:hover:text-rose-300 cursor-pointer ml-auto"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
          Reset
        </button>
      )}
    </div>
  );
};
