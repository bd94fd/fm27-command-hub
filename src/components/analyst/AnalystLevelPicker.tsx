/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Clear Analyst Reasoning Depth picker (R130):
 * replaces the bare dropdown with a tappable guide showing what Fast Co-Pilot,
 * Deep Analyst, and Max Synthesis do and roughly how long each takes.
 */

import React from 'react';
import { Check, ChevronDown, Clock, Sparkles } from 'lucide-react';
import { AnchoredListboxPicker } from '../AnchoredListboxPicker';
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

export const AnalystLevelPicker: React.FC<AnalystLevelPickerProps> = ({ value, onChange }) => {
  const active = getAnalystLevelOption(value);

  return (
    <AnchoredListboxPicker
      options={ANALYST_LEVEL_OPTIONS}
      activeId={value}
      onChange={onChange}
      maxWidth={PICKER_WIDTH}
      align="right"
      estimatedHeight={440}
      listboxAriaLabel="Choose Analyst reasoning level"
      sheetAriaLabel="Analyst reasoning level guide"
      closeAriaLabel="Close Analyst level picker"
      dialogTitle="Analyst Reasoning Level"
      dialogSubtitle="Pick speed vs depth for your next question."
      dialogSubtitleClassName="type-body text-slate-400 mt-0.5"
      mobileHeaderIcon={
        <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
      }
      optionClassName="p-2.5"
      renderTrigger={({ triggerRef, open, dialogId, togglePopover }) => (
        <button
          ref={triggerRef}
          type="button"
          aria-label={`Analyst Reasoning Depth: ${active.label} ${active.speedLabel}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={open ? dialogId : undefined}
          onClick={togglePopover}
          className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 type-meta font-semibold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:border-emerald-500/50 rounded-lg transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <span className="truncate">{active.label}</span>
          <span className="hidden sm:inline font-mono type-meta text-emerald-700 dark:text-emerald-300 tabular-nums">
            {active.speedLabel}
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
        </button>
      )}
      renderOption={(opt, { selected }) => (
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-bold truncate">{opt.label}</span>
              {opt.recommended && (
                <span className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 type-meta font-semibold text-emerald-300 shrink-0">
                  Default
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-1.5 py-0.5 font-mono type-meta font-semibold text-slate-300 tabular-nums">
                <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                {opt.speedLabel}
              </span>
              {selected && (
                <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              )}
            </div>
          </div>
          <p className="mt-1 type-body text-slate-300 leading-snug">{opt.detail}</p>
        </>
      )}
    />
  );
};
