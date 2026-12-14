/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Clear Analyst Reasoning Depth picker (R130):
 * replaces the bare dropdown with a tappable guide showing what Fast Co-Pilot,
 * Deep Analyst, and Max Synthesis do and roughly how long each takes.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Clock, Sparkles, X } from 'lucide-react';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { useAnchoredPopover } from '../../hooks/useAnchoredPopover';
import {
  getOptionTabIndex,
  handleListboxKeyDown,
} from '../../utils/listboxKeyboard';
import {
  ANALYST_LEVEL_OPTIONS,
  getAnalystLevelOption,
  type AnalystLevelId,
} from '../../utils/metricExplainers';

export interface AnalystLevelPickerProps {
  value: AnalystLevelId;
  onChange: (next: AnalystLevelId) => void;
}

const PICKER_WIDTH = 320;
const SELECTED_OPTION_SELECTOR = '[role="option"][aria-selected="true"]';

export const AnalystLevelPicker: React.FC<AnalystLevelPickerProps> = ({
  value,
  onChange,
}) => {
  const active = getAnalystLevelOption(value);
  const baseId = useId();
  const dialogId = `${baseId}-dialog`;
  const headingId = `${baseId}-heading`;
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectedIndex = Math.max(
    0,
    ANALYST_LEVEL_OPTIONS.findIndex((opt) => opt.id === value)
  );
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex);

  const {
    open,
    isNarrow,
    coords,
    triggerRef,
    panelRef,
    closePopover,
    togglePopover,
  } = useAnchoredPopover({
    maxWidth: PICKER_WIDTH,
    align: 'right',
    estimatedHeight: 280,
    initialFocusSelector: SELECTED_OPTION_SELECTOR,
  });

  useEffect(() => {
    if (open) {
      setFocusedIndex(selectedIndex);
    }
  }, [open, selectedIndex]);

  const handleSelect = (next: AnalystLevelId) => {
    onChange(next);
    closePopover({ restoreFocus: !isNarrow });
  };

  const optionsList = (
    <div role="listbox" aria-label="Choose Analyst reasoning level" className="space-y-1.5">
      {ANALYST_LEVEL_OPTIONS.map((opt, index) => {
        const selected = opt.id === value;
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
                count: ANALYST_LEVEL_OPTIONS.length,
                onActiveIndexChange: setFocusedIndex,
                onSelect: (nextIdx) => {
                  const chosen = ANALYST_LEVEL_OPTIONS[nextIdx];
                  if (chosen) handleSelect(chosen.id);
                },
                focusOption: (nextIdx) => {
                  optionRefs.current[nextIdx]?.focus();
                },
              });
            }}
            className={`w-full min-h-[44px] rounded-xl border p-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              selected
                ? 'border-emerald-500/50 bg-emerald-500/15 text-white'
                : 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700 hover:bg-slate-800/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs font-bold truncate">{opt.label}</span>
                {opt.recommended && (
                  <span className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 text-2xs font-semibold text-emerald-300 shrink-0">
                    Default
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-2xs font-semibold text-slate-300 tabular-nums">
                  <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                  {opt.speedLabel}
                </span>
                {selected && (
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                )}
              </div>
            </div>
            <p className="mt-1 text-micro text-slate-300 leading-snug">
              {opt.detail}
            </p>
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
        aria-label={`Analyst Reasoning Depth: ${active.label} ${active.speedLabel}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? dialogId : undefined}
        onClick={togglePopover}
        className="min-h-[40px] md:min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs md:text-micro font-semibold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:border-emerald-500/50 rounded-lg transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
      >
        <span className="truncate">{active.label}</span>
        <span className="font-mono text-2xs text-emerald-700 dark:text-emerald-300 tabular-nums">
          {active.speedLabel}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            isNarrow ? (
              <MobileSheetFrame
                isOpen
                id={dialogId}
                onClose={() => closePopover()}
                ariaLabel="Analyst reasoning level guide"
                ariaLabelledBy={headingId}
                closeAriaLabel="Close Analyst level picker"
                zIndexClass="z-[80]"
                maxWidthClass="sm:max-w-md"
                bodyClassName="p-4"
                header={
                  <div className="min-w-0">
                    <h3
                      id={headingId}
                      className="text-sm font-bold text-white flex items-center gap-1.5"
                    >
                      <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                      Analyst Reasoning Level
                    </h3>
                    <p className="text-micro text-slate-400 mt-0.5">
                      Pick speed vs depth for your next question.
                    </p>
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
                  <h3
                    id={headingId}
                    className="text-micro font-bold uppercase tracking-wider text-slate-300"
                  >
                    Analyst Reasoning Level
                  </h3>
                  <button
                    type="button"
                    onClick={() => closePopover({ restoreFocus: true })}
                    aria-label="Close Analyst level picker"
                    className="rounded-md p-1 text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
                {optionsList}
              </div>
            ) : null,
            document.body
          )
        : null}
    </>
  );
};
