/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Clear Analyst Reasoning Depth picker (R130):
 * replaces the bare dropdown with a tappable guide showing what Fast Co-Pilot,
 * Deep Analyst, and Max Synthesis do and roughly how long each takes.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Clock, Sparkles, X } from 'lucide-react';
import {
  ANALYST_LEVEL_OPTIONS,
  getAnalystLevelOption,
  type AnalystLevelId,
} from '../../utils/metricExplainers';
import { usePopoverFocus } from '../../hooks/usePopoverFocus';

export interface AnalystLevelPickerProps {
  value: AnalystLevelId;
  onChange: (next: AnalystLevelId) => void;
}

const PICKER_WIDTH = 320;

export const AnalystLevelPicker: React.FC<AnalystLevelPickerProps> = ({
  value,
  onChange,
}) => {
  const active = getAnalystLevelOption(value);
  const [open, setOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const close = useCallback(() => {
    setOpen(false);
  }, []);

  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const narrow = window.innerWidth < 640;
    setIsNarrow(narrow);
    if (narrow) {
      setCoords(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(PICKER_WIDTH, window.innerWidth - 16);
    const left = Math.min(
      Math.max(8, rect.right - width),
      window.innerWidth - width - 8
    );
    setCoords({ top: rect.bottom + 6, left });
  }, []);

  usePopoverFocus({
    isOpen: open,
    isModal: isNarrow,
    panelRef,
    triggerRef,
    onClose: close,
  });

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    window.addEventListener('resize', updatePosition);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open, close, updatePosition]);

  const handleSelect = (next: AnalystLevelId) => {
    onChange(next);
    close();
    triggerRef.current?.focus();
  };

  const optionsList = (
    <div role="listbox" aria-label="Choose Analyst reasoning level" className="space-y-1.5">
      {ANALYST_LEVEL_OPTIONS.map((opt) => {
        const selected = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="option"
            aria-selected={selected}
            onClick={() => handleSelect(opt.id)}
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
        onClick={() => {
          if (open) {
            close();
          } else {
            updatePosition();
            setOpen(true);
          }
        }}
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
              <div
                className="fixed inset-0 z-[80] flex flex-col justify-end"
                onClick={close}
              >
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-slate-950/75"
                />
                <div
                  ref={panelRef}
                  tabIndex={-1}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Analyst reasoning level guide"
                  onClick={(e) => e.stopPropagation()}
                  className="relative z-10 mx-3 mb-4 rounded-2xl border border-slate-700 bg-slate-900/95 p-4 shadow-2xl space-y-3 focus:outline-none"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                        Analyst Reasoning Level
                      </h3>
                      <p className="text-micro text-slate-400 mt-0.5">
                        Pick speed vs depth for your next question.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={close}
                      aria-label="Close Analyst level picker"
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  {optionsList}
                </div>
              </div>
            ) : coords ? (
              <div
                ref={panelRef}
                tabIndex={-1}
                role="dialog"
                aria-label="Analyst reasoning level guide"
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                  width: PICKER_WIDTH,
                }}
                className="z-[80] rounded-xl border border-slate-700 bg-slate-900/95 p-3 shadow-2xl space-y-2 focus:outline-none"
              >
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <span className="text-micro font-bold uppercase tracking-wider text-slate-300">
                    Analyst Reasoning Level
                  </span>
                  <button
                    type="button"
                    onClick={close}
                    aria-label="Close Analyst level picker"
                    className="rounded-md p-1 text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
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
