/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared anchored listbox picker shell (R460):
 * renders a responsive portal that opens inside MobileSheetFrame on narrow
 * viewports or an anchored desktop role="dialog" popover on wider viewports,
 * with roving-tabindex keyboard navigation and SectionHeading headers.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { MobileSheetFrame } from './MobileSheetFrame';
import { IconButton } from './IconButton';
import { SectionHeading } from './ui/SectionHeading';
import { useAnchoredPopover } from '../hooks/useAnchoredPopover';
import { getOptionTabIndex, handleListboxKeyDown } from '../utils/listboxKeyboard';

export interface AnchoredListboxTriggerRenderProps {
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  open: boolean;
  dialogId: string;
  togglePopover: () => void;
}

export interface AnchoredListboxPickerProps<
  T extends string = string,
  TOption extends { readonly id: T } = { readonly id: T },
> {
  options: readonly TOption[];
  activeId: T;
  onChange: (next: T) => void;
  maxWidth: number;
  align?: 'left' | 'right';
  estimatedHeight?: number;
  listboxAriaLabel: string;
  sheetAriaLabel: string;
  closeAriaLabel: string;
  dialogTitle: string;
  dialogSubtitle?: string;
  dialogSubtitleClassName?: string;
  mobileHeaderIcon?: React.ReactNode;
  optionClassName?: string;
  renderTrigger: (props: AnchoredListboxTriggerRenderProps) => React.ReactNode;
  renderOption: (option: TOption, state: { selected: boolean }) => React.ReactNode;
}

const SELECTED_OPTION_SELECTOR = '[role="option"][aria-selected="true"]';

export function AnchoredListboxPicker<
  T extends string = string,
  TOption extends { readonly id: T } = { readonly id: T },
>({
  options,
  activeId,
  onChange,
  maxWidth,
  align = 'left',
  estimatedHeight = 260,
  listboxAriaLabel,
  sheetAriaLabel,
  closeAriaLabel,
  dialogTitle,
  dialogSubtitle,
  dialogSubtitleClassName = 'type-meta text-slate-400 mt-0.5',
  mobileHeaderIcon,
  optionClassName = 'px-3 py-2',
  renderTrigger,
  renderOption,
}: AnchoredListboxPickerProps<T, TOption>) {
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
      maxWidth,
      align,
      estimatedHeight,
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
    <div role="listbox" aria-label={listboxAriaLabel} className="space-y-1.5">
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
            className={`w-full min-h-[44px] rounded-xl border ${optionClassName} text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              selected
                ? 'border-emerald-500/50 bg-emerald-500/15 text-white'
                : 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700 hover:bg-slate-800/70'
            }`}
          >
            {renderOption(opt, { selected })}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      {renderTrigger({
        triggerRef,
        open,
        dialogId,
        togglePopover,
      })}

      {open && typeof document !== 'undefined'
        ? createPortal(
            isNarrow ? (
              <MobileSheetFrame
                isOpen
                id={dialogId}
                onClose={() => closePopover()}
                ariaLabel={sheetAriaLabel}
                ariaLabelledBy={headingId}
                closeAriaLabel={closeAriaLabel}
                zIndexClass="z-[80]"
                maxWidthClass="sm:max-w-md"
                bodyClassName="p-4"
                header={
                  <div className="min-w-0">
                    <SectionHeading
                      level={3}
                      scale="card"
                      id={headingId}
                      className={`text-white${mobileHeaderIcon ? ' flex items-center gap-1.5' : ''}`}
                    >
                      {mobileHeaderIcon}
                      {dialogTitle}
                    </SectionHeading>
                    {dialogSubtitle && <p className={dialogSubtitleClassName}>{dialogSubtitle}</p>}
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
                  maxHeight: coords.maxHeight,
                }}
                className="z-[80] flex flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900/95 p-3 shadow-2xl gap-2 focus:outline-none"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 px-0.5">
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
                    aria-label={closeAriaLabel}
                    className="rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </IconButton>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  {optionsList}
                </div>
              </div>
            ) : null,
            document.body,
          )
        : null}
    </>
  );
}
