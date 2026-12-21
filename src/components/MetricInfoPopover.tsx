/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact, accessible tappable `?` info popover for FM27 scores and metrics (R130).
 * Portals to document.body at z-[80] so it never clips inside overflow-hidden cards
 * or sits behind z-50 detail sheets.
 */

import React, { useId } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, Info, X } from 'lucide-react';
import { MobileSheetFrame } from './MobileSheetFrame';
import { IconButton } from './IconButton';
import { SectionHeading } from './ui/SectionHeading';
import { useAnchoredPopover } from '../hooks/useAnchoredPopover';
import { useDeveloperDiagnostics } from '../hooks/useDeveloperDiagnostics';
import {
  getMetricExplainer,
  VERIFICATION_TIER_META,
  type MetricExplainerId,
} from '../utils/metricExplainers';

export interface MetricInfoPopoverBaseProps {
  className?: string;
  icon?: 'help' | 'info';
  ariaLabel?: string;
}

export type MetricInfoPopoverProps =
  | (MetricInfoPopoverBaseProps & {
      metricId: MetricExplainerId;
      title?: never;
      description?: never;
      howToRead?: never;
    })
  | (MetricInfoPopoverBaseProps & {
      metricId?: never;
      title: string;
      description: string;
      howToRead?: string;
    });

const POPOVER_MAX_WIDTH = 300;

export const MetricInfoPopover: React.FC<MetricInfoPopoverProps> = (props) => {
  const { className = '', icon = 'help', ariaLabel } = props;
  const developerDiagnosticsEnabled = useDeveloperDiagnostics();
  const entry = props.metricId !== undefined ? getMetricExplainer(props.metricId) : null;
  const title = entry ? entry.title : (props.title ?? '');
  const description = entry ? entry.short : (props.description ?? '');
  const howToRead = entry ? entry.howToRead : props.howToRead;
  const tierMeta =
    developerDiagnosticsEnabled && entry && entry.verificationTier
      ? VERIFICATION_TIER_META[entry.verificationTier]
      : null;
  const patchNote = developerDiagnosticsEnabled && entry ? entry.patchNote : undefined;
  const triggerAriaLabel = ariaLabel ?? `Explain ${title}`;
  const triggerTitle = ariaLabel ?? `What is ${title}?`;
  const TriggerIcon = icon === 'info' ? Info : HelpCircle;
  const baseId = useId();
  const dialogId = `${baseId}-dialog`;
  const headingId = `${baseId}-heading`;

  const { open, isNarrow, coords, triggerRef, panelRef, closePopover, togglePopover } =
    useAnchoredPopover({
      maxWidth: POPOVER_MAX_WIDTH,
      align: 'left',
      estimatedHeight: 180,
    });

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    togglePopover();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-label={triggerAriaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? dialogId : undefined}
        title={triggerTitle}
        className={`inline-flex items-center justify-center rounded-full min-h-[44px] min-w-[44px] lg:min-h-[28px] lg:min-w-[28px] -my-3 -mr-2 -ml-1 lg:my-0 lg:mx-0 p-1 text-slate-400 hover:text-emerald-300 hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors cursor-pointer shrink-0 touch-manipulation ${className}`}
      >
        <TriggerIcon className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            isNarrow ? (
              <MobileSheetFrame
                isOpen
                id={dialogId}
                onClose={() => closePopover()}
                ariaLabel={`About ${title}`}
                ariaLabelledBy={headingId}
                closeAriaLabel={`Close ${title} explanation`}
                zIndexClass="z-[80]"
                maxWidthClass="sm:max-w-md"
                bodyClassName="p-4 space-y-2 text-left"
                header={
                  <SectionHeading
                    level={2}
                    scale="section"
                    id={headingId}
                    className="text-white leading-snug"
                  >
                    {title}
                  </SectionHeading>
                }
              >
                {(tierMeta || patchNote) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tierMeta && (
                      <span
                        className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold ${tierMeta.badgeClass}`}
                      >
                        {tierMeta.label}
                      </span>
                    )}
                    {patchNote && (
                      <span className="type-meta text-slate-400 leading-snug">{patchNote}</span>
                    )}
                  </div>
                )}
                <p className="text-xs text-slate-200 leading-relaxed">{description}</p>
                {howToRead && (
                  <p className="type-body text-emerald-300 leading-relaxed pt-2 border-t border-slate-800">
                    {howToRead}
                  </p>
                )}
              </MobileSheetFrame>
            ) : coords ? (
              <div
                ref={panelRef}
                id={dialogId}
                role="dialog"
                aria-labelledby={headingId}
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                  width: coords.width,
                  maxHeight: coords.maxHeight,
                }}
                className="z-[80] flex flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900/95 p-3.5 text-left shadow-2xl gap-1.5 focus:outline-none"
              >
                <div className="flex shrink-0 items-start justify-between gap-2">
                  <SectionHeading
                    level={2}
                    scale="section"
                    id={headingId}
                    className="text-white leading-snug"
                  >
                    {title}
                  </SectionHeading>
                  <IconButton
                    onClick={() => closePopover({ restoreFocus: true })}
                    aria-label={`Close ${title} explanation`}
                    className="rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </IconButton>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-1.5">
                  {(tierMeta || patchNote) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {tierMeta && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold ${tierMeta.badgeClass}`}
                        >
                          {tierMeta.label}
                        </span>
                      )}
                      {patchNote && (
                        <span className="type-meta text-slate-400 leading-snug">{patchNote}</span>
                      )}
                    </div>
                  )}
                  <p className="type-body text-slate-200 leading-relaxed">{description}</p>
                  {howToRead && (
                    <p className="type-body text-emerald-300 leading-relaxed pt-1 border-t border-slate-800">
                      {howToRead}
                    </p>
                  )}
                </div>
              </div>
            ) : null,
            document.body,
          )
        : null}
    </>
  );
};
