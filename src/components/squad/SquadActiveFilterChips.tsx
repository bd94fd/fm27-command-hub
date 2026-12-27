import React from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { X } from 'lucide-react';
import {
  AvailabilityFilter,
  NumericRangeFilter,
  PositionGroupFilter,
  SquadAttributeFilterRule,
  SquadNumericRangeFilters,
  SquadRoleMatchMode,
  hasActiveNumericRange,
} from '../../utils/squadViewHelpers';
import { formatWeeklyWage } from '../../utils/formatting';
import { getSortOptionsForCategory } from '../../utils/squadSortCatalog';
import { useCurrency } from '../../context/CurrencyContext';

const ATTR_LABEL_BY_KEY = new Map<string, string>(
  getSortOptionsForCategory('attributes').map((opt) => [opt.value, opt.label]),
);

const AVAILABILITY_LABELS: Record<Exclude<AvailabilityFilter, 'ALL'>, string> = {
  AVAILABLE: 'Available',
  UNAVAILABLE: 'Banned / Inj',
  EXPIRING: 'Expiring ≤6m',
};

function formatRangeChipText(
  label: string,
  range: NumericRangeFilter | undefined,
  formatVal: (n: number) => string = (n) => String(n),
): string | null {
  if (!hasActiveNumericRange(range)) return null;
  const min = typeof range?.min === 'number' && Number.isFinite(range.min) ? range.min : null;
  const max = typeof range?.max === 'number' && Number.isFinite(range.max) ? range.max : null;
  if (min !== null && max !== null) {
    return `${label} ${formatVal(min)}–${formatVal(max)}`;
  }
  if (min !== null) {
    return `${label} ≥ ${formatVal(min)}`;
  }
  if (max !== null) {
    return `${label} ≤ ${formatVal(max)}`;
  }
  return null;
}

interface ActiveFilterChip {
  id: string;
  label: string;
  removeAriaLabel: string;
  onRemove: () => void;
}

interface SquadActiveFilterChipsProps {
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  posFilter: PositionGroupFilter;
  setPosFilter: Dispatch<SetStateAction<PositionGroupFilter>>;
  statusFilter: string;
  setStatusFilter: Dispatch<SetStateAction<string>>;
  availabilityFilter: AvailabilityFilter;
  setAvailabilityFilter: Dispatch<SetStateAction<AvailabilityFilter>>;
  expiryYearFilter: string;
  setExpiryYearFilter: Dispatch<SetStateAction<string>>;
  numericRanges: SquadNumericRangeFilters;
  setNumericRanges: Dispatch<SetStateAction<SquadNumericRangeFilters>>;
  ipRoleFilter: string;
  setIpRoleFilter: Dispatch<SetStateAction<string>>;
  oopRoleFilter: string;
  setOopRoleFilter: Dispatch<SetStateAction<string>>;
  roleMatchMode: SquadRoleMatchMode;
  roleFitMinPct: number;
  attributeRules: SquadAttributeFilterRule[];
  setAttributeRules: Dispatch<SetStateAction<SquadAttributeFilterRule[]>>;
}

export const SquadActiveFilterChips: React.FC<SquadActiveFilterChipsProps> = ({
  search,
  setSearch,
  posFilter,
  setPosFilter,
  statusFilter,
  setStatusFilter,
  availabilityFilter,
  setAvailabilityFilter,
  expiryYearFilter,
  setExpiryYearFilter,
  numericRanges,
  setNumericRanges,
  ipRoleFilter,
  setIpRoleFilter,
  oopRoleFilter,
  setOopRoleFilter,
  roleMatchMode,
  roleFitMinPct,
  attributeRules,
  setAttributeRules,
}) => {
  const { currencySymbol } = useCurrency();
  const chips: ActiveFilterChip[] = [];

  const trimmedSearch = search.trim();
  if (trimmedSearch) {
    chips.push({
      id: 'search',
      label: `Search: "${trimmedSearch}"`,
      removeAriaLabel: 'Remove search filter',
      onRemove: () => setSearch(''),
    });
  }

  if (posFilter !== 'ALL') {
    chips.push({
      id: 'pos',
      label: `Pos: ${posFilter}`,
      removeAriaLabel: `Remove ${posFilter} position filter`,
      onRemove: () => setPosFilter('ALL'),
    });
  }

  if (statusFilter !== 'ALL') {
    chips.push({
      id: 'status',
      label: `Status: ${statusFilter}`,
      removeAriaLabel: `Remove ${statusFilter} status filter`,
      onRemove: () => setStatusFilter('ALL'),
    });
  }

  if (availabilityFilter !== 'ALL') {
    const availLabel = AVAILABILITY_LABELS[availabilityFilter];
    chips.push({
      id: 'availability',
      label: availLabel,
      removeAriaLabel: `Remove ${availLabel} filter`,
      onRemove: () => setAvailabilityFilter('ALL'),
    });
  }

  if (expiryYearFilter !== 'ALL') {
    chips.push({
      id: 'expiry',
      label: `Expires ${expiryYearFilter}`,
      removeAriaLabel: `Remove expiry ${expiryYearFilter} filter`,
      onRemove: () => setExpiryYearFilter('ALL'),
    });
  }

  const clearRange = (key: keyof SquadNumericRangeFilters) => {
    setNumericRanges((prev) => ({ ...prev, [key]: { min: null, max: null } }));
  };

  const ageText = formatRangeChipText('Age', numericRanges.age);
  if (ageText) {
    chips.push({
      id: 'range-age',
      label: ageText,
      removeAriaLabel: 'Remove Age range filter',
      onRemove: () => clearRange('age'),
    });
  }

  const wageText = formatRangeChipText('Wage', numericRanges.wage, (n) =>
    formatWeeklyWage(n, currencySymbol),
  );
  if (wageText) {
    chips.push({
      id: 'range-wage',
      label: wageText,
      removeAriaLabel: 'Remove Weekly Wage range filter',
      onRemove: () => clearRange('wage'),
    });
  }

  const ratingText = formatRangeChipText('Rating', numericRanges.rating, (n) => n.toFixed(1));
  if (ratingText) {
    chips.push({
      id: 'range-rating',
      label: ratingText,
      removeAriaLabel: 'Remove Average Rating range filter',
      onRemove: () => clearRange('rating'),
    });
  }

  const abilityText = formatRangeChipText(
    'Ability',
    numericRanges.ability,
    (n) => `${n.toFixed(1)}★`,
  );
  if (abilityText) {
    chips.push({
      id: 'range-ability',
      label: abilityText,
      removeAriaLabel: 'Remove Ability Stars range filter',
      onRemove: () => clearRange('ability'),
    });
  }

  const potentialText = formatRangeChipText(
    'Potential',
    numericRanges.potential,
    (n) => `${n.toFixed(1)}★`,
  );
  if (potentialText) {
    chips.push({
      id: 'range-potential',
      label: potentialText,
      removeAriaLabel: 'Remove Potential Stars range filter',
      onRemove: () => clearRange('potential'),
    });
  }

  if (ipRoleFilter !== 'ALL') {
    const suffix = roleMatchMode === 'fit' ? ` ≥ ${roleFitMinPct}%` : '';
    chips.push({
      id: 'ip-role',
      label: `IP: ${ipRoleFilter}${suffix}`,
      removeAriaLabel: `Remove IP Role ${ipRoleFilter} filter`,
      onRemove: () => setIpRoleFilter('ALL'),
    });
  }

  if (oopRoleFilter !== 'ALL') {
    const suffix = roleMatchMode === 'fit' ? ` ≥ ${roleFitMinPct}%` : '';
    chips.push({
      id: 'oop-role',
      label: `OOP: ${oopRoleFilter}${suffix}`,
      removeAriaLabel: `Remove OOP Role ${oopRoleFilter} filter`,
      onRemove: () => setOopRoleFilter('ALL'),
    });
  }

  for (const rule of attributeRules) {
    const attrLabel = ATTR_LABEL_BY_KEY.get(rule.key) ?? rule.key.replace(/^attr_/, '');
    const ruleText = formatRangeChipText(attrLabel, rule);
    if (ruleText) {
      chips.push({
        id: `attr-${rule.id}`,
        label: ruleText,
        removeAriaLabel: `Remove ${attrLabel} attribute filter`,
        onRemove: () => setAttributeRules((prev) => prev.filter((item) => item.id !== rule.id)),
      });
    }
  }

  if (chips.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Active squad filters"
      className="flex flex-wrap items-center gap-1.5 px-0.5"
    >
      {chips.map((chip) => (
        <span
          key={chip.id}
          className="inline-flex items-center gap-1 pl-2.5 pr-1 rounded-md bg-emerald-600/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-300 text-xs font-medium tabular-nums max-w-full"
        >
          <span className="truncate">{chip.label}</span>
          <button
            type="button"
            onClick={chip.onRemove}
            aria-label={chip.removeAriaLabel}
            className="target-min inline-flex items-center justify-center rounded-full text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-950 dark:hover:text-white transition cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" aria-hidden="true" />
          </button>
        </span>
      ))}
    </div>
  );
};
