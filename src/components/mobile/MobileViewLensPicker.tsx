/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact mobile (< md) view/lens picker trigger (R246):
 * replaces stacked inner tablist rows with a single 44px button that opens
 * an accessible selection list inside MobileSheetFrame on narrow viewports or an
 * anchored popover on wider viewports.
 */

import { Check, ChevronDown } from 'lucide-react';
import { AnchoredListboxPicker } from '../AnchoredListboxPicker';

export interface MobileViewLensOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly detail?: string;
}

export interface MobileViewLensPickerProps<T extends string = string> {
  options: readonly MobileViewLensOption<T>[];
  activeId: T;
  onChange: (id: T) => void;
  /** Short prefix shown before the active label, e.g. "Lens" or "View". */
  prefix: string;
  /** Accessible title for the sheet/popover dialog and listbox. */
  dialogTitle: string;
  /** Optional helper subtitle shown inside the mobile sheet header. */
  dialogSubtitle?: string;
  /** Optional extra classes for the trigger button (e.g. "md:hidden"). */
  className?: string;
}

const PICKER_WIDTH = 280;

export function MobileViewLensPicker<T extends string = string>({
  options,
  activeId,
  onChange,
  prefix,
  dialogTitle,
  dialogSubtitle,
  className = '',
}: MobileViewLensPickerProps<T>) {
  const activeOption = options.find((opt) => opt.id === activeId) ?? options[0];

  return (
    <AnchoredListboxPicker
      options={options}
      activeId={activeId}
      onChange={onChange}
      maxWidth={PICKER_WIDTH}
      align="left"
      estimatedHeight={260}
      listboxAriaLabel={dialogTitle}
      sheetAriaLabel={dialogTitle}
      closeAriaLabel={`Close ${dialogTitle}`}
      dialogTitle={dialogTitle}
      dialogSubtitle={dialogSubtitle}
      optionClassName="px-3 py-2"
      renderTrigger={({ triggerRef, open, dialogId, togglePopover }) => (
        <button
          ref={triggerRef}
          type="button"
          aria-label={`${prefix}: ${activeOption?.label ?? ''}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={open ? dialogId : undefined}
          onClick={togglePopover}
          className={`min-h-[44px] inline-flex items-center justify-between gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${className}`.trim()}
        >
          <span className="truncate">
            <span className="text-slate-600 dark:text-slate-400 font-medium">{prefix}:</span>{' '}
            {activeOption?.label ?? ''}
          </span>
          <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
        </button>
      )}
      renderOption={(opt, { selected }) => (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold truncate">{opt.label}</span>
            {selected && <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />}
          </div>
          {opt.detail && (
            <p className="mt-0.5 type-meta text-slate-400 leading-snug">{opt.detail}</p>
          )}
        </>
      )}
    />
  );
}
