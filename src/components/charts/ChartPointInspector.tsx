/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared companion keyboard inspector rendered outside `<svg role="img">` charts (R317).
 * Provides two WCAG 2.2 compliant interaction modes:
 * - `discrete`: roving-focus native `<button type="button" aria-pressed>` strip for
 *   radial axes and pizza slices (ArrowLeft/ArrowRight/Home/End, Enter/Space, Escape).
 * - `stepper`: Previous/Next native `<button type="button">` controls for ordered
 *   timeline snapshots (matching RollingXgTrendChart).
 */

import React, { useId, useRef, useState } from 'react';
import { resolveRovingTabIndex } from '../../hooks/useRovingTablist';

export interface ChartPointInspectorItem {
  id: string;
  label: string;
  valueLabel?: string;
  ariaDescription?: string;
  indicatorClassName?: string;
  highlight?: boolean;
}

export interface DiscreteChartPointInspectorProps {
  mode: 'discrete';
  items: readonly ChartPointInspectorItem[];
  pinnedId: string | null;
  activeId: string | null;
  onPinChange: (nextPinnedId: string | null) => void;
  onHoverChange?: (nextHoveredId: string | null) => void;
  groupLabel: string;
  className?: string;
}

export interface StepperChartPointInspectorProps {
  mode: 'stepper';
  count: number;
  activeIndex: number;
  onSelectIndex: (nextIndex: number) => void;
  previousLabel: string;
  nextLabel: string;
  groupLabel: string;
  statusLabel?: string;
  onClearPin?: () => void;
  className?: string;
}

export type ChartPointInspectorProps =
  DiscreteChartPointInspectorProps | StepperChartPointInspectorProps;

export const ChartPointInspector: React.FC<ChartPointInspectorProps> = (props) => {
  if (props.mode === 'stepper') {
    return <StepperInspector {...props} />;
  }
  return <DiscreteInspector {...props} />;
};

const DiscreteInspector: React.FC<DiscreteChartPointInspectorProps> = ({
  items,
  pinnedId,
  activeId,
  onPinChange,
  onHoverChange,
  groupLabel,
  className = '',
}) => {
  const descriptionBaseId = useId();
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);

  if (items.length === 0) {
    return null;
  }

  if (buttonRefs.current.length > items.length) {
    buttonRefs.current.length = items.length;
  }

  const pinnedIndex = pinnedId !== null ? items.findIndex((item) => item.id === pinnedId) : -1;
  const tabStopIndex =
    focusedIndex !== null && focusedIndex >= 0 && focusedIndex < items.length
      ? focusedIndex
      : pinnedIndex >= 0
        ? pinnedIndex
        : 0;

  const togglePin = (itemId: string) => {
    if (pinnedId === itemId) {
      onPinChange(null);
      onHoverChange?.(null);
    } else {
      onPinChange(itemId);
    }
  };

  const handleKeyDown = (
    itemId: string,
    index: number,
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    if (event.key === 'Escape') {
      if (pinnedId !== null || activeId !== null) {
        event.preventDefault();
        onPinChange(null);
        onHoverChange?.(null);
      }
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      togglePin(itemId);
      return;
    }

    const nextIndex = resolveRovingTabIndex(index, event.key, items.length);
    if (nextIndex === null) return;

    event.preventDefault();
    setFocusedIndex(nextIndex);
    const nextItem = items[nextIndex];
    if (nextItem) {
      onHoverChange?.(nextItem.id);
    }
    buttonRefs.current[nextIndex]?.focus();
  };

  const handleGroupBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
      onHoverChange?.(null);
    }
  };

  return (
    <div
      role="group"
      aria-label={groupLabel}
      onBlur={handleGroupBlur}
      className={`mt-2 flex flex-wrap items-center justify-center gap-1.5 w-full ${className}`.trim()}
    >
      {items.map((item, index) => {
        const isPinned = pinnedId === item.id;
        const isActive = activeId === item.id;
        const descriptionText = item.ariaDescription?.trim();
        const descriptionId = descriptionText ? `${descriptionBaseId}-desc-${index}` : undefined;
        return (
          <React.Fragment key={item.id}>
            <button
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              type="button"
              tabIndex={index === tabStopIndex ? 0 : -1}
              aria-pressed={isPinned}
              aria-describedby={descriptionId}
              onFocus={() => {
                setFocusedIndex(index);
                onHoverChange?.(item.id);
              }}
              onMouseEnter={() => onHoverChange?.(item.id)}
              onMouseLeave={() => onHoverChange?.(null)}
              onClick={() => togglePin(item.id)}
              onKeyDown={(event) => handleKeyDown(item.id, index, event)}
              className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 max-w-full inline-flex flex-wrap items-center justify-center gap-1.5 rounded-lg border px-3 py-1 type-meta font-semibold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950 ${
                isPinned
                  ? 'border-emerald-400 bg-emerald-500/20 text-white'
                  : isActive
                    ? 'border-emerald-500/60 bg-slate-900 text-white'
                    : item.highlight
                      ? 'border-emerald-500/35 bg-slate-900 text-slate-200 hover:border-emerald-500/60'
                      : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              {item.indicatorClassName && (
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full shrink-0 ${item.indicatorClassName}`}
                />
              )}
              <span className="min-w-0 break-words">{item.label}</span>
              {item.valueLabel && (
                <>
                  {' '}
                  <span className="font-mono tabular-nums text-emerald-300 shrink-0">
                    {item.valueLabel}
                  </span>
                </>
              )}
            </button>
            {descriptionId && (
              <span id={descriptionId} className="sr-only">
                {descriptionText}
              </span>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};

const StepperInspector: React.FC<StepperChartPointInspectorProps> = ({
  count,
  activeIndex,
  onSelectIndex,
  previousLabel,
  nextLabel,
  groupLabel,
  statusLabel,
  onClearPin,
  className = '',
}) => {
  const safeMax = Math.max(0, count - 1);
  const hasSelection = count > 0 && activeIndex >= 0;
  const clampedIndex = hasSelection ? Math.min(safeMax, activeIndex) : -1;
  const canStepBack = hasSelection && clampedIndex > 0;
  const canStepForward = count > 0 && (!hasSelection || clampedIndex < safeMax);
  const nextTargetIndex = hasSelection ? clampedIndex + 1 : 0;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft' && canStepBack) {
      event.preventDefault();
      onSelectIndex(clampedIndex - 1);
    } else if (event.key === 'ArrowRight' && canStepForward) {
      event.preventDefault();
      onSelectIndex(nextTargetIndex);
    } else if (event.key === 'Home' && count > 0 && clampedIndex !== 0) {
      event.preventDefault();
      onSelectIndex(0);
    } else if (event.key === 'End' && count > 0 && clampedIndex !== safeMax) {
      event.preventDefault();
      onSelectIndex(safeMax);
    } else if (event.key === 'Escape' && onClearPin) {
      event.preventDefault();
      onClearPin();
    }
  };

  return (
    <div
      role="group"
      aria-label={groupLabel}
      onKeyDown={handleKeyDown}
      className={`flex items-center gap-1 shrink-0 ${className}`.trim()}
    >
      {statusLabel && (
        <span className="type-meta font-mono tabular-nums text-slate-400 mr-1">{statusLabel}</span>
      )}
      <button
        type="button"
        aria-label={previousLabel}
        aria-disabled={!canStepBack}
        onClick={(event) => {
          if (!canStepBack) {
            event.preventDefault();
            return;
          }
          onSelectIndex(clampedIndex - 1);
        }}
        className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-[30px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-emerald-500/60 hover:text-white aria-disabled:opacity-35 aria-disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-4 w-4"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={nextLabel}
        aria-disabled={!canStepForward}
        onClick={(event) => {
          if (!canStepForward) {
            event.preventDefault();
            return;
          }
          onSelectIndex(nextTargetIndex);
        }}
        className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-[30px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-emerald-500/60 hover:text-white aria-disabled:opacity-35 aria-disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-4 w-4"
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>
    </div>
  );
};
