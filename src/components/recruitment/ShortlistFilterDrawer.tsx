/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R305: Collapsible Recruitment Shortlist Filter Drawer with Saved Named Presets,
 * numeric ranges (Age, Wage, Est. Fee, Expiry), canonical IP/OOP role fit, and
 * composable 47-attribute threshold rules. Reuses PlayerFilterControls with zero
 * static cross-imports from src/components/squad/.
 */

import React, { useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { captureEvent } from '../../utils/telemetry';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useCurrency } from '../../context/CurrencyContext';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import { useModalDialog } from '../../hooks/useModalDialog';
import { trapTabKey } from '../../utils/focusTrap';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import type { AttributeFilterRule, RoleMatchMode } from '../../utils/playerFilterPredicates';
import type {
  ShortlistLoanRealismFilter,
  ShortlistNumericRangeFilters,
  ShortlistPassportFilter,
  ShortlistPreferredFootFilter,
  ShortlistSigningRealismFilter,
} from '../../utils/shortlistFilterEngine';
import type { ShortlistFilterPreset } from '../../utils/shortlistFilterPresets';
import {
  AttributeRuleBuilder,
  DualPhaseRoleFilterControls,
  NumericRangeInputs,
  type NumericRangeFieldSpec,
} from '../filters/PlayerFilterControls';
import { ToggleButton } from '../ToggleButton';

export interface ShortlistFilterDrawerProps {
  id?: string;
  filtersOpen: boolean;
  onClose?: () => void;
  numericRanges: ShortlistNumericRangeFilters;
  setNumericRanges: Dispatch<SetStateAction<ShortlistNumericRangeFilters>>;
  preferredFoot: ShortlistPreferredFootFilter;
  setPreferredFoot: Dispatch<SetStateAction<ShortlistPreferredFootFilter>>;
  nationalityFilter: string;
  setNationalityFilter: Dispatch<SetStateAction<string>>;
  passportFilter?: ShortlistPassportFilter;
  setPassportFilter?: Dispatch<SetStateAction<ShortlistPassportFilter>>;
  hideForeignU18?: boolean;
  setHideForeignU18?: Dispatch<SetStateAction<boolean>>;
  hideAgreedFutureTransfers?: boolean;
  setHideAgreedFutureTransfers?: Dispatch<SetStateAction<boolean>>;
  managedClubCountry?: string | null;
  hasReleaseClauseOnly: boolean;
  setHasReleaseClauseOnly: Dispatch<SetStateAction<boolean>>;
  signingRealism?: ShortlistSigningRealismFilter;
  setSigningRealism?: Dispatch<SetStateAction<ShortlistSigningRealismFilter>>;
  loanRealism?: ShortlistLoanRealismFilter;
  setLoanRealism?: Dispatch<SetStateAction<ShortlistLoanRealismFilter>>;
  ipRoleFilter: string;
  setIpRoleFilter: Dispatch<SetStateAction<string>>;
  oopRoleFilter: string;
  setOopRoleFilter: Dispatch<SetStateAction<string>>;
  roleMatchMode: RoleMatchMode;
  setRoleMatchMode: Dispatch<SetStateAction<RoleMatchMode>>;
  roleFitMinPct: number;
  setRoleFitMinPct: Dispatch<SetStateAction<number>>;
  attributeRules: AttributeFilterRule[];
  setAttributeRules: Dispatch<SetStateAction<AttributeFilterRule[]>>;
  presets: readonly ShortlistFilterPreset[];
  activePresetId: string | null;
  onApplyPreset: (preset: ShortlistFilterPreset) => void;
  onSavePreset: (name: string) => void;
  onRenamePreset: (id: string, nextName: string) => void;
  onDeletePreset: (id: string) => void;
  hasAnyActiveFilter: boolean;
  onResetFilters: () => void;
}

export const ShortlistFilterDrawer: React.FC<ShortlistFilterDrawerProps> = ({
  id = 'shortlist-filter-drawer',
  filtersOpen,
  onClose,
  numericRanges,
  setNumericRanges,
  preferredFoot,
  setPreferredFoot,
  nationalityFilter,
  setNationalityFilter,
  passportFilter = 'ALL',
  setPassportFilter,
  hideForeignU18 = false,
  setHideForeignU18,
  hideAgreedFutureTransfers = false,
  setHideAgreedFutureTransfers,
  managedClubCountry = null,
  hasReleaseClauseOnly,
  setHasReleaseClauseOnly,
  signingRealism = 'ALL',
  setSigningRealism,
  loanRealism = 'ALL',
  setLoanRealism,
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
  presets,
  activePresetId,
  onApplyPreset,
  onSavePreset,
  onRenamePreset,
  onDeletePreset,
  hasAnyActiveFilter,
  onResetFilters,
}) => {
  const { currencySymbol } = useCurrency();
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  const [draftPresetName, setDraftPresetName] = useState('');
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const isCompactViewport = useIsMobileViewport('compact');
  const isDesktopModal = filtersOpen && Boolean(onClose) && !isCompactViewport;
  const titleId = `${id}-title`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const savePresetButtonRef = useRef<HTMLButtonElement | null>(null);
  const focusHandoff = useInlineFocusHandoff({
    enabled: filtersOpen,
    fallbackRef: savePresetButtonRef,
  });

  const cancelActiveInlineForm = (): boolean => {
    if (renamingPresetId) {
      focusHandoff.requestFocus(`preset:${renamingPresetId}`);
      setRenamingPresetId(null);
      setRenameDraft('');
      return true;
    }
    if (isSavingPreset) {
      focusHandoff.requestFocus('save-preset');
      setIsSavingPreset(false);
      setDraftPresetName('');
      return true;
    }
    return false;
  };

  useModalDialog({
    isOpen: isDesktopModal,
    onClose: () => {
      if (cancelActiveInlineForm()) return;
      onClose?.();
    },
    surfaceRef,
    rootRef,
  });

  if (!filtersOpen) return null;

  const rangeFields: readonly NumericRangeFieldSpec<keyof ShortlistNumericRangeFilters>[] = [
    {
      key: 'age',
      label: 'Age',
      ariaBase: 'Age',
      inputMode: 'numeric',
      min: 14,
      max: 50,
      step: 1,
      minPlaceholder: 'Min',
      maxPlaceholder: 'Max',
    },
    {
      key: 'wage',
      label: `Wage (${currencySymbol}/wk)`,
      ariaBase: 'Expected Weekly Wage',
      inputMode: 'numeric',
      min: 0,
      step: 500,
      minPlaceholder: 'Min',
      maxPlaceholder: 'Max',
      wide: true,
    },
    {
      key: 'fee',
      label: 'Est. Fee',
      ariaBase: 'Estimated Transfer Fee',
      inputMode: 'text',
      minPlaceholder: 'Min',
      maxPlaceholder: 'e.g. 8M',
      compactMoney: true,
    },
    {
      key: 'expiryMonths',
      label: 'Expiry (m)',
      ariaBase: 'Contract Expiry Months',
      inputMode: 'numeric',
      min: 0,
      max: 120,
      step: 1,
      minPlaceholder: 'Min',
      maxPlaceholder: '12',
    },
    {
      key: 'heightCm',
      label: 'Height (cm)',
      ariaBase: 'Height in centimetres',
      inputMode: 'numeric',
      min: 140,
      max: 225,
      step: 1,
      minPlaceholder: '175',
      maxPlaceholder: '205',
    },
    {
      key: 'releaseClause',
      label: 'Release Clause',
      ariaBase: 'Minimum Release Clause',
      inputMode: 'text',
      minPlaceholder: 'Min',
      maxPlaceholder: 'e.g. 15M',
      compactMoney: true,
    },
    {
      key: 'minutes',
      label: 'Minutes',
      ariaBase: 'Season Minutes',
      inputMode: 'numeric',
      min: 0,
      max: 6000,
      step: 90,
      minPlaceholder: '450',
      maxPlaceholder: 'Max',
    },
    {
      key: 'averageRating',
      label: 'Avg Rating',
      ariaBase: 'Season Average Rating',
      inputMode: 'decimal',
      min: 0,
      max: 10,
      step: 0.1,
      minPlaceholder: '7.0',
      maxPlaceholder: 'Max',
    },
  ];

  const handleRangeChange = (
    field: keyof ShortlistNumericRangeFilters,
    bound: 'min' | 'max',
    parsed: number | null,
  ) => {
    setNumericRanges((prev) => ({
      ...prev,
      [field]: { ...(prev[field] ?? { min: null, max: null }), [bound]: parsed },
    }));
  };

  const handleSavePresetSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = draftPresetName.trim();
    if (!trimmed) return;
    focusHandoff.requestFocus('save-preset');
    onSavePreset(trimmed);
    setDraftPresetName('');
    setIsSavingPreset(false);
  };

  const handleRenameSubmit = (event: React.SubmitEvent<HTMLFormElement>, presetId: string) => {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    focusHandoff.requestFocus(`preset:${presetId}`);
    onRenamePreset(presetId, trimmed);
    setRenamingPresetId(null);
    setRenameDraft('');
  };

  const handleDeletePreset = (presetId: string) => {
    const neighborKeys = resolveNeighborFocusKeys(
      presets.map((preset) => preset.id),
      presetId,
      'preset:',
    );
    focusHandoff.requestFocus({
      keys: [...neighborKeys, 'save-preset', 'save-input'],
      fallbackRef: savePresetButtonRef,
    });
    onDeletePreset(presetId);
  };

  return (
    <div ref={rootRef}>
      {onClose && (
        <div
          aria-hidden="true"
          data-testid="shortlist-filter-drawer-backdrop"
          onClick={onClose}
          className="hidden desktop-shell:block fixed inset-0 z-40 bg-slate-950/75"
        />
      )}
      <section
        ref={surfaceRef}
        id={id}
        role={isDesktopModal ? 'dialog' : undefined}
        aria-modal={isDesktopModal ? 'true' : undefined}
        aria-labelledby={isDesktopModal ? titleId : undefined}
        aria-label={isDesktopModal ? undefined : 'Shortlist filter drawer'}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (isDesktopModal) {
            trapTabKey(event, surfaceRef.current, document.activeElement);
            return;
          }
          if (event.key === 'Escape' && cancelActiveInlineForm()) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        className="mt-2.5 pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-3 desktop-shell:fixed desktop-shell:inset-y-0 desktop-shell:right-0 desktop-shell:z-50 desktop-shell:mt-0 desktop-shell:pt-0 desktop-shell:w-[460px] desktop-shell:max-w-[92vw] desktop-shell:border-t-0 desktop-shell:border-l desktop-shell:border-slate-200 dark:desktop-shell:border-slate-800 desktop-shell:bg-white dark:desktop-shell:bg-slate-900 desktop-shell:shadow-2xl desktop-shell:flex desktop-shell:flex-col desktop-shell:space-y-0 desktop-shell:overflow-hidden"
      >
        <div className="hidden desktop-shell:flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <SectionHeading id={titleId} level={2} scale="section">
            Shortlist Filters
          </SectionHeading>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close filter drawer"
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="space-y-3 desktop-shell:flex-1 desktop-shell:min-h-0 desktop-shell:overflow-y-auto desktop-shell:overscroll-contain desktop-shell:p-4">
          {/* 1. Saved Presets Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800/80">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="type-label uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
                Saved Presets
              </span>
              {presets.length === 0 && !isSavingPreset && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  No saved presets yet — save current criteria for repeatable scouting.
                </span>
              )}
              {presets.map((preset) => {
                const isActive = activePresetId === preset.id;
                if (renamingPresetId === preset.id) {
                  return (
                    <form
                      key={preset.id}
                      onSubmit={(e) => handleRenameSubmit(e, preset.id)}
                      className="flex flex-wrap items-center gap-1.5 w-full max-w-full min-w-0"
                    >
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        aria-label="Rename filter preset"
                        className="min-h-[44px] desktop-shell:min-h-[36px] min-w-0 flex-1 basis-full sm:basis-[10rem] max-w-full px-3 py-1 rounded-md border border-emerald-500/60 bg-white dark:bg-slate-900 text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        autoFocus
                      />
                      <button
                        type="submit"
                        aria-label="Confirm rename preset"
                        className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] shrink-0 inline-flex items-center justify-center rounded-md bg-emerald-500/20 border border-emerald-500/45 text-emerald-300 px-2 py-1 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label="Cancel rename preset"
                        onClick={() => {
                          focusHandoff.requestFocus(`preset:${preset.id}`);
                          setRenamingPresetId(null);
                          setRenameDraft('');
                        }}
                        className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] shrink-0 inline-flex items-center justify-center rounded-md border border-slate-700 bg-slate-800/70 text-slate-300 px-2 py-1 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </form>
                  );
                }
                return (
                  <div
                    key={preset.id}
                    className={`inline-flex items-center rounded-lg border transition ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/50'
                        : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    <button
                      ref={focusHandoff.registerTarget(`preset:${preset.id}`)}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => onApplyPreset(preset)}
                      className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 inline-flex items-center px-3 py-1 text-xs font-semibold rounded-l-lg cursor-pointer transition ${
                        isActive
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
                      }`}
                    >
                      {preset.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`Rename preset ${preset.name}`}
                      onClick={() => {
                        setRenamingPresetId(preset.id);
                        setRenameDraft(preset.name);
                      }}
                      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center px-2 desktop-shell:px-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete preset ${preset.name}`}
                      onClick={() => handleDeletePreset(preset.id)}
                      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center px-2 desktop-shell:px-1.5 rounded-r-lg text-slate-500 dark:text-slate-400 hover:text-rose-500 dark:hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>

            {isSavingPreset ? (
              <form
                onSubmit={handleSavePresetSubmit}
                className="flex flex-wrap items-center gap-1.5 w-full max-w-full min-w-0 desktop-shell:w-auto"
              >
                <input
                  ref={focusHandoff.registerTarget('save-input')}
                  type="text"
                  value={draftPresetName}
                  onChange={(e) => setDraftPresetName(e.target.value)}
                  placeholder="Preset name (e.g. U23 Pressing WB)"
                  aria-label="New filter preset name"
                  required
                  className="min-h-[44px] desktop-shell:min-h-[36px] min-w-0 flex-1 basis-full sm:basis-[10rem] desktop-shell:basis-48 max-w-full px-3 py-1 rounded-lg border border-emerald-500/60 bg-white dark:bg-slate-900 text-base desktop-shell:text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  autoFocus
                />
                <PrimaryButton
                  size="sm"
                  type="submit"
                  disabled={!draftPresetName.trim()}
                  className="min-w-[44px] desktop-shell:min-w-0 shrink-0"
                >
                  Save
                </PrimaryButton>
                <button
                  type="button"
                  aria-label="Cancel saving preset"
                  onClick={() => {
                    focusHandoff.requestFocus('save-preset');
                    setIsSavingPreset(false);
                    setDraftPresetName('');
                  }}
                  className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] shrink-0 inline-flex items-center justify-center px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </form>
            ) : (
              <button
                ref={(node) => {
                  savePresetButtonRef.current = node;
                  focusHandoff.registerTarget('save-preset')(node);
                }}
                type="button"
                onClick={() => setIsSavingPreset(true)}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-emerald-500/60 hover:text-emerald-700 dark:hover:text-emerald-300 text-xs font-semibold transition cursor-pointer shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Save Preset
              </button>
            )}
          </div>

          {/* 2. Numeric Ranges Row */}
          <NumericRangeInputs
            fields={rangeFields}
            values={numericRanges}
            onChangeBound={handleRangeChange}
            layout="grid"
          />

          {/* 2b. Physical, Nationality, Realism & Clause Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80 text-xs">
            <div className="flex flex-col gap-1 min-w-0">
              <span className="type-label text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
                Preferred Foot
              </span>
              <select
                aria-label="Preferred Foot"
                value={preferredFoot}
                onChange={(e) => setPreferredFoot(e.target.value as ShortlistPreferredFootFilter)}
                className={`min-h-[44px] desktop-shell:min-h-[36px] w-full px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border text-base desktop-shell:text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  preferredFoot !== 'ALL'
                    ? 'border-emerald-500/60 text-emerald-800 dark:text-emerald-300 font-semibold'
                    : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                }`}
              >
                <option value="ALL">Any Foot</option>
                <option value="Left">Left</option>
                <option value="Right">Right</option>
                <option value="Either">Either</option>
              </select>
            </div>

            <div className="flex flex-col gap-1 min-w-0">
              <span className="type-label text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
                Nationality
              </span>
              <input
                type="text"
                aria-label="Nationality filter"
                placeholder="e.g. England, Brazil"
                value={nationalityFilter}
                onChange={(e) => setNationalityFilter(e.target.value)}
                className={`min-h-[44px] desktop-shell:min-h-[36px] w-full px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border text-base desktop-shell:text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  nationalityFilter.trim().length > 0
                    ? 'border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
                    : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder:text-slate-400'
                }`}
              />
            </div>

            <div className="flex flex-col gap-1 min-w-0">
              <span className="type-label text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
                Signing Realism
              </span>
              <select
                aria-label="Signing Realism"
                value={signingRealism}
                onChange={(e) => {
                  const next = e.target.value as ShortlistSigningRealismFilter;
                  if (next === signingRealism || !setSigningRealism) return;
                  setSigningRealism(next);
                  captureEvent('shortlist_realism_filter_changed', {
                    filter_kind: 'signing',
                    filter_value: next,
                    surface: 'drawer',
                  });
                }}
                className={`min-h-[44px] desktop-shell:min-h-[36px] w-full px-3 py-1 rounded-md bg-white dark:bg-slate-900 border text-base desktop-shell:text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  signingRealism !== 'ALL'
                    ? 'border-emerald-500/60 text-emerald-800 dark:text-emerald-300 font-semibold'
                    : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                }`}
              >
                <option value="ALL">All Realism</option>
                <option value="LIKELY">Likely Only</option>
                <option value="LIKELY_OR_POSSIBLE">Likely + Possible</option>
                <option value="UNLIKELY">Unlikely Only</option>
              </select>
            </div>

            <div className="flex flex-col gap-1 min-w-0">
              <span className="type-label text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
                Loan Realism
              </span>
              <select
                aria-label="Loan Realism"
                value={loanRealism}
                onChange={(e) => {
                  const next = e.target.value as ShortlistLoanRealismFilter;
                  if (next === loanRealism || !setLoanRealism) return;
                  setLoanRealism(next);
                  captureEvent('shortlist_realism_filter_changed', {
                    filter_kind: 'loan',
                    filter_value: next,
                    surface: 'drawer',
                  });
                }}
                className={`min-h-[44px] desktop-shell:min-h-[36px] w-full px-3 py-1 rounded-md bg-white dark:bg-slate-900 border text-base desktop-shell:text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  loanRealism !== 'ALL'
                    ? 'border-sky-500/60 text-sky-800 dark:text-sky-300 font-semibold'
                    : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                }`}
              >
                <option value="ALL">All</option>
                <option value="REALISTIC">Realistic Only</option>
                <option value="REALISTIC_OR_STRETCH">Realistic + Stretch</option>
                <option value="HIDE_UNAVAILABLE">Hide Unavailable</option>
              </select>
            </div>

            <div className="flex flex-col gap-1 min-w-0 justify-end">
              <span className="type-label text-slate-600 dark:text-slate-400 font-medium whitespace-nowrap">
                Clause Filter
              </span>
              <ToggleButton
                pressed={hasReleaseClauseOnly}
                onClick={() => setHasReleaseClauseOnly((prev) => !prev)}
                className={`min-h-[44px] desktop-shell:min-h-[36px] w-full inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-md border text-xs font-semibold transition cursor-pointer ${
                  hasReleaseClauseOnly
                    ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-800 dark:text-emerald-300'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/50'
                }`}
              >
                Has Release Clause
              </ToggleButton>
            </div>
          </div>

          {/* 2c. Passport Eligibility & FIFA Article 19 Foreign U18 Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80 text-xs">
            <div
              role="group"
              aria-label="Passport eligibility"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(
                [
                  { value: 'ALL', label: 'All Passports' },
                  { value: 'DOMESTIC', label: 'Domestic' },
                  { value: 'EU_EEA', label: 'EU / EEA' },
                  { value: 'NON_EU', label: 'Non-EU' },
                  { value: 'NO_WORK_PERMIT', label: 'No Work Permit' },
                ] as const
              ).map((option) => {
                const isActive = passportFilter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      if (option.value === passportFilter || !setPassportFilter) return;
                      setPassportFilter(option.value);
                      captureEvent('shortlist_eligibility_filter_changed', {
                        filter_kind: 'passport',
                        passport_filter: option.value,
                        hide_foreign_u18: hideForeignU18,
                      });
                    }}
                    className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-3 py-1 rounded-md border text-xs transition cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-800 dark:text-emerald-300 font-semibold'
                        : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/50 font-medium'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={hideForeignU18}
                onClick={() => {
                  if (!setHideForeignU18) return;
                  const nextHideForeignU18 = !hideForeignU18;
                  setHideForeignU18(nextHideForeignU18);
                  captureEvent('shortlist_eligibility_filter_changed', {
                    filter_kind: 'foreign_u18',
                    passport_filter: passportFilter,
                    hide_foreign_u18: nextHideForeignU18,
                  });
                }}
                className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-2 px-3 py-1 rounded-md border text-xs font-semibold transition cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  hideForeignU18
                    ? 'bg-amber-500/15 border-amber-500/60 text-amber-800 dark:text-amber-200'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/50'
                }`}
              >
                <span>Hide Foreign U18</span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                    hideForeignU18
                      ? 'border-amber-500/60 bg-amber-500/30'
                      : 'border-slate-300 dark:border-slate-600 bg-slate-200 dark:bg-slate-800'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                      hideForeignU18
                        ? 'translate-x-4 bg-amber-600 dark:bg-amber-300'
                        : 'translate-x-0.5 bg-slate-500 dark:bg-slate-400'
                    }`}
                  />
                </span>
              </button>
              {setHideAgreedFutureTransfers && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={hideAgreedFutureTransfers}
                  title="Optional filter: FM27 save contract chains can include unaccepted contract offers, so a future contract entry does not prove an agreed transfer."
                  onClick={() => {
                    const nextHideFuture = !hideAgreedFutureTransfers;
                    setHideAgreedFutureTransfers(nextHideFuture);
                    captureEvent('shortlist_eligibility_filter_changed', {
                      filter_kind: 'future_contract',
                      passport_filter: passportFilter,
                      hide_foreign_u18: hideForeignU18,
                      hide_future_contract: nextHideFuture,
                    });
                  }}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-2 px-3 py-1 rounded-md border text-xs font-semibold transition cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                    hideAgreedFutureTransfers
                      ? 'bg-amber-500/15 border-amber-500/60 text-amber-800 dark:text-amber-200'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-500/50'
                  }`}
                >
                  <span>Hide Future Contract Entries</span>
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                      hideAgreedFutureTransfers
                        ? 'border-amber-500/60 bg-amber-500/30'
                        : 'border-slate-300 dark:border-slate-600 bg-slate-200 dark:bg-slate-800'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                        hideAgreedFutureTransfers
                          ? 'translate-x-4 bg-amber-600 dark:bg-amber-300'
                          : 'translate-x-0.5 bg-slate-500 dark:bg-slate-400'
                      }`}
                    />
                  </span>
                </button>
              )}
              {managedClubCountry && (
                <span className="type-meta text-slate-600 dark:text-slate-400 border-l border-slate-200 dark:border-slate-800 pl-3">
                  Club Nation:{' '}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {managedClubCountry}
                  </strong>
                </span>
              )}
            </div>
          </div>

          {/* 3. Dual-Phase Role Row */}
          <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80">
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

          {/* 4. Composable 47-Attribute Rules + Reset */}
          <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80">
            <AttributeRuleBuilder
              attributeRules={attributeRules}
              setAttributeRules={setAttributeRules}
              showReset={hasAnyActiveFilter}
              onReset={onResetFilters}
            />
          </div>
        </div>
      </section>
    </div>
  );
};
