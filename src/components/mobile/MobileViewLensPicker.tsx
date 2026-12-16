/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact mobile (< md) view/lens picker trigger (R246):
 * replaces stacked inner tablist rows with a single 44px button that opens
 * an accessible selection list inside MobileSheetFrame on narrow viewports or an
 * anchored popover on wider viewports.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, X } from 'lucide-react';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { IconButton } from '../IconButton';
import { SectionHeading } from '../ui/SectionHeading';
import { useAnchoredPopover } from '../../hooks/useAnchoredPopover';
import { getOptionTabIndex, handleListboxKeyDown } from '../../utils/listboxKeyboard';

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
const SELECTED_OPTION_SELECTOR = '[role="option"][aria-selected="true"]';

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
  const baseId = useId();
  const dialogId = `${baseId}-dialog`;
  const headingId = `${baseId}-heading`;
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.id === activeId),
  );
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex);

  const { open, isNarrow, coords, triggerRef, panelRef, closePopover, togglePopover } =
    useAnchoredPopover({
      maxWidth: PICKER_WIDTH,
      align: 'left',
      estimatedHeight: 260,
      initialFocusSelector: SELECTED_OPTION_SELECTOR,
    });

  useEffect(() => {
    if (open) {
      setFocusedIndex(selectedIndex);
    }
  }, [open, selectedIndex]);

  const handleSelect = (next: T) => {
    onChange(next);
    closePopover({ restoreFocus: !isNarrow });
  };

  const optionsList = (
    <div role="listbox" aria-label={dialogTitle} className="space-y-1.5">
      {options.map((opt, index) => {
        const selected = opt.id === activeId;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              optionRefs.current[index] = el;
            }}
            type="button"
            role="option"
            aria-selected={selected}
            tabIndex={getOptionTabIndex(index, focusedIndex)}
            onFocus={() => setFocusedIndex(index)}
            onClick={() => handleSelect(opt.id)}
            onKeyDown={(event) => {
              handleListboxKeyDown({
                event,
                activeIndex: index,
                count: options.length,
                onActiveIndexChange: setFocusedIndex,
                onSelect: (nextIdx) => {
                  const chosen = options[nextIdx];
                  if (chosen) handleSelect(chosen.id);
                },
                focusOption: (nextIdx) => {
                  optionRefs.current[nextIdx]?.focus();
                },
              });
            }}
            className={`w-full min-h-[44px] rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              selected
                ? 'border-emerald-500/50 bg-emerald-500/15 text-white'
                : 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700 hover:bg-slate-800/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold truncate">{opt.label}</span>
              {selected && (
                <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              )}
            </div>
            {opt.detail && (
              <p className="mt-0.5 type-meta text-slate-400 leading-snug">{opt.detail}</p>
            )}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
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

      {open && typeof document !== 'undefined'
        ? createPortal(
            isNarrow ? (
              <MobileSheetFrame
                isOpen
                id={dialogId}
                onClose={() => closePopover()}
                ariaLabel={dialogTitle}
                ariaLabelledBy={headingId}
                closeAriaLabel={`Close ${dialogTitle}`}
                zIndexClass="z-[80]"
                maxWidthClass="sm:max-w-md"
                bodyClassName="p-4"
                header={
                  <div className="min-w-0">
                    <SectionHeading
                      level={3}
                      scale="card"
                      id={headingId}
                      className="text-sm font-bold text-white"
                    >
                      {dialogTitle}
                    </SectionHeading>
                    {dialogSubtitle && (
                      <p className="type-meta text-slate-400 mt-0.5">{dialogSubtitle}</p>
                    )}
                  </div>
                }
              >
                {optionsList}
              </MobileSheetFrame>
            ) : coords ? (
              <div
                ref={panelRef}
                id={dialogId}
                role="dialog"
                aria-labelledby={headingId}
                tabIndex={-1}
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                  width: coords.width,
                }}
                className="z-[80] rounded-xl border border-slate-700 bg-slate-900/95 p-3 shadow-2xl space-y-2 focus:outline-none"
              >
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <SectionHeading
                    level={3}
                    scale="eyebrow"
                    id={headingId}
                    className="text-slate-300"
                  >
                    {dialogTitle}
                  </SectionHeading>
                  <IconButton
                    onClick={() => closePopover({ restoreFocus: true })}
                    aria-label={`Close ${dialogTitle}`}
                    className="rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </IconButton>
                </div>
                {optionsList}
              </div>
            ) : null,
            document.body,
          )
        : null}
    </>
  );
}
