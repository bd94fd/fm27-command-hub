/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact, accessible tappable `?` info popover for FM27 scores and metrics (R130).
 * Portals to document.body at z-[80] so it never clips inside overflow-hidden cards
 * or sits behind z-50 detail sheets.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, X } from 'lucide-react';
import {
  getMetricExplainer,
  type MetricExplainerId,
} from '../utils/metricExplainers';
import { usePopoverFocus } from '../hooks/usePopoverFocus';

export interface MetricInfoPopoverProps {
  metricId: MetricExplainerId;
  className?: string;
}

const POPOVER_MAX_WIDTH = 300;

export const MetricInfoPopover: React.FC<MetricInfoPopoverProps> = ({
  metricId,
  className = '',
}) => {
  const entry = getMetricExplainer(metricId);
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
    const width = Math.min(POPOVER_MAX_WIDTH, window.innerWidth - 16);
    const left = Math.min(Math.max(8, rect.left - 8), window.innerWidth - width - 8);
    const preferBelow = rect.bottom + 180 <= window.innerHeight;
    const top = preferBelow
      ? rect.bottom + 6
      : Math.max(8, rect.top - 160);
    setCoords({ top, left });
  }, []);

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (open) {
      close();
      return;
    }
    updatePosition();
    setOpen(true);
  };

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

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-label={`Explain ${entry.title}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`What is ${entry.title}?`}
        className={`inline-flex items-center justify-center rounded-full min-h-[36px] min-w-[36px] lg:min-h-[28px] lg:min-w-[28px] -my-2 -mx-1 lg:my-0 lg:mx-0 p-1 text-slate-400 hover:text-emerald-300 hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors cursor-pointer shrink-0 touch-manipulation ${className}`}
      >
        <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            isNarrow ? (
              <div
                className="fixed inset-0 z-[80] flex flex-col justify-end"
                onClick={(e) => {
                  e.stopPropagation();
                  close();
                }}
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
                  aria-label={`About ${entry.title}`}
                  onClick={(e) => e.stopPropagation()}
                  className="relative z-10 mx-3 mb-4 rounded-xl border border-slate-700 bg-slate-900/95 p-4 text-left shadow-2xl space-y-2 overscroll-contain focus:outline-none"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-bold text-white leading-snug">
                      {entry.title}
                    </h4>
                    <button
                      type="button"
                      onClick={close}
                      aria-label={`Close ${entry.title} explanation`}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {entry.short}
                  </p>
                  <p className="text-micro text-emerald-300 leading-relaxed pt-1 border-t border-slate-800">
                    {entry.howToRead}
                  </p>
                </div>
              </div>
            ) : coords ? (
              <div
                ref={panelRef}
                tabIndex={-1}
                role="dialog"
                aria-label={`About ${entry.title}`}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                  width: POPOVER_MAX_WIDTH,
                }}
                className="z-[80] rounded-xl border border-slate-700 bg-slate-900/95 p-3.5 text-left shadow-2xl space-y-1.5 focus:outline-none"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs font-bold text-white leading-snug">
                    {entry.title}
                  </h4>
                  <button
                    type="button"
                    onClick={close}
                    aria-label={`Close ${entry.title} explanation`}
                    className="rounded-md p-1 text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-micro text-slate-200 leading-relaxed">
                  {entry.short}
                </p>
                <p className="text-micro text-emerald-300 leading-relaxed pt-1 border-t border-slate-800">
                  {entry.howToRead}
                </p>
              </div>
            ) : null,
            document.body
          )
        : null}
    </>
  );
};
