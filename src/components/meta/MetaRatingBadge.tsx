/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Interactive Meta rating pill. Hovering opens an anchored explanation on
 * pointer devices, tapping opens the same explanation as a bottom sheet on
 * phones, so the score is never a mystery number.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, X } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import {
  evaluatePlayerMetaScore,
  getTopMetaWeights,
  META_SCORE_PROVENANCE,
  type PlayerMetaEvaluation,
} from '../../utils/metaScoreEngine';
import { VERIFICATION_TIER_META } from '../../utils/metricExplainers';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { SectionHeading } from '../ui/SectionHeading';
import { usePopoverDialog } from '../../hooks/usePopoverDialog';
import { useDeveloperDiagnostics } from '../../hooks/useDeveloperDiagnostics';
import { getMetaTierTone, getStatusInteractiveBadgeClass } from '../../design/statusTokens';
import { COMPACT_SHELL_MEDIA_QUERY, isCompactTouchViewport } from '../../utils/viewportBreakpoints';

const META_TIER_LEGEND: Array<{
  tier: PlayerMetaEvaluation['tier'];
  range: string;
}> = [
  { tier: 'Elite', range: '14.5 and above' },
  { tier: 'Strong', range: '12.5 to 14.4' },
  { tier: 'Solid', range: '10.5 to 12.4' },
  { tier: 'Below Par', range: 'under 10.5' },
];

const OUTFIELD_TOP_WEIGHTS = getTopMetaWeights(false, 5);
const GK_TOP_WEIGHTS = getTopMetaWeights(true, 5);

const formatWeightSummary = (entries: ReturnType<typeof getTopMetaWeights>): string => {
  const parts = entries.map((entry) => `${entry.label} (${entry.weight.toFixed(1)})`);
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
    : (parts[0] ?? '');
};

const OUTFIELD_WEIGHT_SUMMARY = formatWeightSummary(OUTFIELD_TOP_WEIGHTS);
const GK_WEIGHT_SUMMARY = formatWeightSummary(GK_TOP_WEIGHTS);

interface MetaRatingBadgeProps {
  player: PlayerRecord;
  className?: string;
}

const supportsHover = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(hover: hover) and (pointer: fine)').matches
    : false;

const POPOVER_WIDTH = 360;
const POPOVER_MARGIN = 8;
const POPOVER_MIN_HEIGHT = 120;
export const HOVER_CLOSE_DELAY_MS = 180;

interface PopoverPosition {
  top: number;
  left: number;
  maxHeight: number;
}

function computeClampedPopoverPosition(
  rect: DOMRect,
  viewportWidth: number,
  viewportHeight: number,
): PopoverPosition {
  const width = Math.min(POPOVER_WIDTH, Math.max(200, viewportWidth - POPOVER_MARGIN * 2));
  const left = Math.min(
    Math.max(POPOVER_MARGIN, rect.left),
    Math.max(POPOVER_MARGIN, viewportWidth - width - POPOVER_MARGIN),
  );
  const maxViewportHeight = Math.max(POPOVER_MIN_HEIGHT, viewportHeight - POPOVER_MARGIN * 2);
  const desiredMaxHeight = Math.min(Math.floor(viewportHeight * 0.7), maxViewportHeight);
  const spaceBelow = viewportHeight - (rect.bottom + POPOVER_MARGIN) - POPOVER_MARGIN;
  const spaceAbove = rect.top - POPOVER_MARGIN - POPOVER_MARGIN;

  if (spaceBelow >= 220 || spaceBelow >= spaceAbove) {
    const top = Math.max(
      POPOVER_MARGIN,
      Math.min(rect.bottom + POPOVER_MARGIN, viewportHeight - POPOVER_MARGIN - POPOVER_MIN_HEIGHT),
    );
    const maxHeight = Math.max(
      POPOVER_MIN_HEIGHT,
      Math.min(desiredMaxHeight, viewportHeight - top - POPOVER_MARGIN),
    );
    return { top, left, maxHeight };
  }

  const maxHeight = Math.max(
    POPOVER_MIN_HEIGHT,
    Math.min(desiredMaxHeight, Math.max(POPOVER_MIN_HEIGHT, spaceAbove)),
  );
  const top = Math.max(
    POPOVER_MARGIN,
    Math.min(rect.top - POPOVER_MARGIN - maxHeight, viewportHeight - maxHeight - POPOVER_MARGIN),
  );
  return { top, left, maxHeight };
}

const MetaExplainer: React.FC<{
  player: PlayerRecord;
  meta: PlayerMetaEvaluation;
  onClose: () => void;
  showCloseButton: boolean;
  /** The mobile sheet header already shows the player name. */
  showPlayerName?: boolean;
  summaryHeadingLevel?: 2 | 3;
}> = ({
  player,
  meta,
  onClose,
  showCloseButton,
  showPlayerName = true,
  summaryHeadingLevel = 2,
}) => {
  const sectionHeadingLevel: 3 | 4 = summaryHeadingLevel === 2 ? 3 : 4;
  const current = meta.metaScore ?? 0;
  const potential = meta.paMetaScore ?? current;
  const topWeights = useMemo(
    () =>
      getTopMetaWeights(meta.isGoalkeeper, 5)
        .map((entry) => ({
          ...entry,
          value: player.attributes[entry.key],
        }))
        .filter((entry) => typeof entry.value === 'number'),
    [player, meta.isGoalkeeper],
  );
  const developerDiagnosticsEnabled = useDeveloperDiagnostics();
  const metaTierStyle = VERIFICATION_TIER_META[META_SCORE_PROVENANCE.metaWeights.verificationTier];
  const potTierStyle =
    VERIFICATION_TIER_META[META_SCORE_PROVENANCE.projectedPotential.verificationTier];

  return (
    <div className="space-y-3 text-slate-200">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="type-label text-emerald-400">Meta rating explained</div>
          <SectionHeading level={summaryHeadingLevel} className="text-white mt-0.5 break-words">
            {showPlayerName ? `${player.name}: ` : ''}
            {current.toFixed(1)} now
            {potential > current ? `, up to ${potential.toFixed(1)} at full potential` : ''}
          </SectionHeading>
          <p className="type-body text-slate-400 mt-0.5">
            Tier {meta.tier}
            {meta.isGoalkeeper ? ' · goalkeeper weights' : ' · outfield weights'}
          </p>
        </div>
        {showCloseButton && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Meta rating explanation"
            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <section className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <SectionHeading level={sectionHeadingLevel} className="text-slate-300">
            What the score measures
          </SectionHeading>
          {developerDiagnosticsEnabled && (
            <span
              className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold ${metaTierStyle.badgeClass}`}
            >
              {META_SCORE_PROVENANCE.metaWeights.tierLabel}
            </span>
          )}
        </div>
        {developerDiagnosticsEnabled && (
          <p className="mt-1 type-meta text-slate-400">
            {META_SCORE_PROVENANCE.metaWeights.patchStatus} · Source:{' '}
            {META_SCORE_PROVENANCE.metaWeights.source}
          </p>
        )}
        <p className="mt-1 type-body leading-snug text-slate-300">
          A single 1 to 20 score for how much a player adds in the match engine. We weight the
          attributes that FM-Arena match testing rates as most influential, then average the result.
        </p>
        <p className="mt-1.5 type-body leading-snug text-slate-400">
          Outfield weights lead with {OUTFIELD_WEIGHT_SUMMARY}. Keepers lead with{' '}
          {GK_WEIGHT_SUMMARY}.
        </p>
        {topWeights.length > 0 && (
          <ul className="mt-1.5 space-y-0.5 type-meta text-slate-400">
            {topWeights.map((entry) => (
              <li key={entry.key} className="flex items-center justify-between gap-2">
                <span className="capitalize truncate">{entry.label}</span>
                <span className="font-mono text-slate-300 shrink-0">
                  {entry.value} × {entry.weight.toFixed(1)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 pt-2 border-t border-slate-800 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="type-meta font-semibold text-slate-200">Pot projection</span>
            {developerDiagnosticsEnabled && (
              <span
                className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold ${potTierStyle.badgeClass}`}
              >
                {META_SCORE_PROVENANCE.projectedPotential.tierLabel}
              </span>
            )}
          </div>
          <p className="type-body leading-snug text-slate-400">
            Pot is the ceiling if the player reaches full potential. We take the gap between current
            and potential ability stars, multiply by 1.15, and scale it by age: full uplift to 21,
            65% to 24, then 25%. The result stops at 20.
          </p>
        </div>
      </section>

      <section className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
        <SectionHeading level={sectionHeadingLevel} className="text-slate-300">
          How it differs from other scores
        </SectionHeading>
        <dl className="mt-1 space-y-1.5 type-meta leading-snug">
          <div>
            <dt className="font-semibold text-sky-300">Best Fit %</dt>
            <dd className="text-slate-400">
              Tactical role suitability. The role engine scores how well the player suits a job in
              and out of possession. A strong role fit does not always mean a high Meta score,
              because roles weight attributes differently.
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-amber-300">Star ratings</dt>
            <dd className="text-slate-400">
              Ability and potential measured against your own squad. Five stars is your best player,
              not a global benchmark, so two clubs rate the same player differently.
            </dd>
          </div>
        </dl>
      </section>

      <section className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
        <SectionHeading level={sectionHeadingLevel} className="text-slate-300">
          Tier legend
        </SectionHeading>
        <ul className="mt-1 space-y-1 type-meta">
          {META_TIER_LEGEND.map((entry) => {
            const isCurrent = entry.tier === meta.tier;
            return (
              <li
                key={entry.tier}
                className={`flex items-center justify-between gap-2 rounded-md px-1.5 py-0.5 ${
                  isCurrent ? 'bg-emerald-500/15 text-emerald-200' : 'text-slate-400'
                }`}
              >
                <span className="font-semibold">{entry.tier}</span>
                <span className="font-mono">{entry.range}</span>
              </li>
            );
          })}
        </ul>
        <p className="mt-1.5 type-body leading-snug text-slate-500">
          The weights follow public FM-Arena testing, so treat them as a guide rather than official
          Sports Interactive data. Meta and Pot stay the same whatever tactic you pick. Best Fit %
          and stars do not.
        </p>
      </section>
    </div>
  );
};

export const MetaRatingBadge: React.FC<MetaRatingBadgeProps> = ({ player, className = '' }) => {
  const meta = useMemo(() => evaluatePlayerMetaScore(player), [player]);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [asSheet, setAsSheet] = useState(false);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelScheduledClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const close = useCallback(() => {
    cancelScheduledClose();
    setOpen(false);
    setPinned(false);
  }, [cancelScheduledClose]);

  const scheduleClose = useCallback(() => {
    if (!supportsHover() || pinned) return;
    cancelScheduledClose();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (typeof document !== 'undefined' && panelRef.current?.contains(document.activeElement)) {
        return;
      }
      close();
    }, HOVER_CLOSE_DELAY_MS);
  }, [pinned, cancelScheduledClose, close]);

  useEffect(() => () => cancelScheduledClose(), [cancelScheduledClose]);

  const updatePopoverPosition = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect || typeof window === 'undefined') return;
    setPosition(computeClampedPopoverPosition(rect, window.innerWidth, window.innerHeight));
  }, []);

  const openFromAnchor = useCallback(() => {
    if (isCompactTouchViewport()) {
      setAsSheet(true);
      setOpen(true);
      return;
    }
    setAsSheet(false);
    updatePopoverPosition();
    setOpen(true);
  }, [updatePopoverPosition]);

  usePopoverDialog({
    isOpen: open && !asSheet,
    isNarrow: false,
    autoFocus: pinned,
    onClose: close,
    triggerRef: buttonRef,
    panelRef,
  });

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;

    const syncPresentation = () => {
      const nextAsSheet = isCompactTouchViewport();
      setAsSheet(nextAsSheet);
      if (!nextAsSheet) {
        updatePopoverPosition();
      }
    };

    const mediaQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia(COMPACT_SHELL_MEDIA_QUERY) : null;

    mediaQuery?.addEventListener?.('change', syncPresentation);
    window.addEventListener('resize', syncPresentation);
    window.addEventListener('orientationchange', syncPresentation);
    if (!asSheet) {
      window.addEventListener('scroll', updatePopoverPosition, true);
    }

    return () => {
      mediaQuery?.removeEventListener?.('change', syncPresentation);
      window.removeEventListener('resize', syncPresentation);
      window.removeEventListener('orientationchange', syncPresentation);
      if (!asSheet) {
        window.removeEventListener('scroll', updatePopoverPosition, true);
      }
    };
  }, [open, asSheet, updatePopoverPosition]);

  if (meta.metaScore === null) return null;

  const hasProjection = meta.paMetaScore !== null && meta.paMetaScore > meta.metaScore;
  const width = Math.min(
    POPOVER_WIDTH,
    typeof window !== 'undefined' ? window.innerWidth - 16 : POPOVER_WIDTH,
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          if (open && pinned) {
            close();
            return;
          }
          cancelScheduledClose();
          openFromAnchor();
          setPinned(true);
        }}
        onMouseEnter={() => {
          if (!supportsHover()) return;
          cancelScheduledClose();
          if (open) return;
          openFromAnchor();
        }}
        onMouseLeave={() => {
          if (!supportsHover() || pinned) return;
          scheduleClose();
        }}
        className={`rounded-md border px-2.5 sm:px-2 py-0.5 min-h-[44px] desktop-shell:min-h-[26px] text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 transition ${getStatusInteractiveBadgeClass(
          getMetaTierTone(meta.tier),
        )} ${className}`}
        title={`Meta tier: ${meta.tier} — tap or hover to see how the Meta rating works`}
      >
        <span className="whitespace-nowrap">
          Meta {meta.metaScore.toFixed(1)}
          {hasProjection && meta.paMetaScore !== null
            ? ` → ${meta.paMetaScore.toFixed(1)} Pot`
            : ''}
        </span>
        <HelpCircle className="h-3.5 w-3.5 opacity-80 shrink-0" aria-hidden="true" />
      </button>

      {open && !asSheet && position && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={panelRef}
              role="dialog"
              tabIndex={-1}
              aria-label="About the Meta rating"
              onMouseEnter={supportsHover() ? cancelScheduledClose : undefined}
              onMouseLeave={supportsHover() ? scheduleClose : undefined}
              style={{
                position: 'fixed',
                top: position.top,
                left: position.left,
                width,
                maxHeight: position.maxHeight,
              }}
              className="z-[70] overflow-y-auto overscroll-contain rounded-xl border border-slate-700 bg-slate-900 shadow-2xl p-3.5 focus:outline-none"
            >
              <MetaExplainer player={player} meta={meta} onClose={close} showCloseButton />
            </div>,
            document.body,
          )
        : null}

      {open && asSheet && typeof document !== 'undefined'
        ? createPortal(
            // Portalled and lifted above the profile sheet, which itself sits at z-50.
            <div className="relative z-[80]">
              <MobileSheetFrame
                isOpen
                onClose={close}
                ariaLabel="About the Meta rating"
                closeAriaLabel="Close Meta rating explanation"
                maxWidthClass="sm:max-w-md"
                bodyClassName="p-4"
                header={
                  <div className="min-w-0">
                    <div className="type-label text-emerald-400">Meta rating</div>
                    <SectionHeading
                      level={2}
                      scale="section"
                      className="text-white mt-0.5 break-words"
                    >
                      {player.name}
                    </SectionHeading>
                  </div>
                }
              >
                <MetaExplainer
                  player={player}
                  meta={meta}
                  onClose={close}
                  showCloseButton={false}
                  showPlayerName={false}
                  summaryHeadingLevel={3}
                />
              </MobileSheetFrame>
            </div>,
            document.body,
          )
        : null}
    </>
  );
};
