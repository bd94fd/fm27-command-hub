/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 1-Tap Position Depth & Cover Drill-Down Sheet (R138).
 * Lists every squad teammate who covers the selected pitch slot using the
 * universal MobilePlayerCard with 1-tap VS (against the starter) and 1-tap
 * Swap into XI.
 */

import React, { useMemo, useState } from 'react';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import { ArrowLeftRight, ExternalLink, GitCompare, Shield, UserPlus } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { SolvedSlot } from '../../utils/bestXiSolver';
import { DEFAULT_CURRENCY_SYMBOL, type CurrencySymbol } from '../../utils/formatting';
import type { PositionCoverCandidate } from '../../utils/pitchLensHelpers';
import {
  findShortlistCoverTargets,
  type ShortlistCoverCandidate,
} from '../../utils/pitchShortlistCover';
import { buildTargetVsStarterComparison } from '../../utils/recruitmentHelpers';
import type { RoleWeightOverridesMap } from '../../utils/roleAttributeFit';
import { readShortlistAgentQuotes } from '../../utils/shortlistAgentQuotesSchema';
import { OverlayBoundary } from '../LazyBoundary';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { MobilePlayerCard } from '../mobile/MobilePlayerCard';
import { StatusBadge } from '../ui/StatusBadge';
import { SectionHeading } from '../ui/SectionHeading';
import type { SemanticTone } from '../../design/statusTokens';
import { captureEvent, type AnalystPromptSourceValue } from '../../utils/telemetry';

const QuickCompareSheet = createRetryableLazy(
  () => import('../mobile/QuickCompareSheet').then((m) => ({ default: m.QuickCompareSheet })),
  'PitchPositionCoverSheet:QuickCompareSheet',
);

const EMPTY_SHORTLIST_CANDIDATES: ShortlistCoverCandidate[] = [];

export interface PitchPositionCoverSheetProps {
  isOpen: boolean;
  onClose: () => void;
  slot: SolvedSlot | undefined;
  candidates: PositionCoverCandidate[];
  recruitmentTargets?: readonly RecruitmentTarget[];
  currencySymbol?: CurrencySymbol;
  sessionStorage?: Parameters<typeof readShortlistAgentQuotes>[0];
  customRoleWeights?: RoleWeightOverridesMap | null;
  readOnly?: boolean;
  onSwapIntoSlot?: (playerId: string) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  onOpenFullShortlistForSlot?: (slot: SolvedSlot) => void;
}

export const PitchPositionCoverSheet: React.NamedExoticComponent<PitchPositionCoverSheetProps> =
  React.memo(function PitchPositionCoverSheet({
    isOpen,
    onClose,
    slot,
    candidates,
    recruitmentTargets,
    currencySymbol = DEFAULT_CURRENCY_SYMBOL,
    sessionStorage = null,
    customRoleWeights,
    readOnly = false,
    onSwapIntoSlot,
    onSelectPlayer,
    onAskAnalyst,
    onOpenFullShortlistForSlot,
  }) {
    const [compareCandidate, setCompareCandidate] = useState<PlayerRecord | null>(null);
    const [compareShortlistTarget, setCompareShortlistTarget] = useState<RecruitmentTarget | null>(
      null,
    );

    const resolvedShortlistCandidates = useMemo(() => {
      if (!isOpen || !slot || !recruitmentTargets?.length) return EMPTY_SHORTLIST_CANDIDATES;
      return findShortlistCoverTargets(
        recruitmentTargets,
        slot,
        readShortlistAgentQuotes(sessionStorage),
        3,
        currencySymbol,
        customRoleWeights,
      );
    }, [isOpen, slot, recruitmentTargets, sessionStorage, currencySymbol, customRoleWeights]);

    const shortlistComparison = useMemo(() => {
      if (!compareShortlistTarget || !slot?.player) return null;
      return {
        target: compareShortlistTarget,
        starter: slot.player,
        comparison: buildTargetVsStarterComparison(compareShortlistTarget, slot.player),
      };
    }, [compareShortlistTarget, slot]);

    if (!isOpen || !slot) return null;

    return (
      <>
        <MobileSheetFrame
          isOpen={isOpen}
          onClose={onClose}
          ariaLabel={`Position cover for ${slot.label}`}
          closeAriaLabel="Close position cover"
          maxWidthClass="sm:max-w-lg"
          bodyClassName="p-3 sm:p-4 space-y-4"
          header={
            <div className="min-w-0">
              <div className="type-label text-emerald-400 flex items-center gap-1.5">
                <Shield aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                Position Depth &amp; Cover · {slot.label}
              </div>
              <SectionHeading level={2} scale="section" className="text-white truncate mt-0.5">
                {slot.player
                  ? `Cover for ${slot.player.name} (${slot.combinedFitPct}% Fit)`
                  : `Available Cover for ${slot.label}`}
              </SectionHeading>
            </div>
          }
        >
          {candidates.length === 0 ? (
            <div className="rounded-xl border border-slate-800 surface-recessed p-5 text-center text-xs text-slate-400">
              No additional squad cover found for <strong>{slot.label}</strong>.
            </div>
          ) : (
            <div className="space-y-3">
              {candidates.map((item) => (
                <div key={item.player.id} className="space-y-1.5">
                  <MobilePlayerCard
                    player={item.player}
                    verdictLabel={
                      item.isNaturalPosition
                        ? `Natural · ${item.combinedFitPct}%`
                        : `Cover · ${item.combinedFitPct}%`
                    }
                    verdictTone={item.isNaturalPosition ? 'emerald' : 'sky'}
                    onSelect={(p) => {
                      if (onSelectPlayer) {
                        captureEvent('tactics_cover_sheet_action', {
                          action: 'select_player_card',
                          is_natural_position: item.isNaturalPosition,
                        });
                        onClose();
                        onSelectPlayer(p);
                      }
                    }}
                    onCompare={
                      slot.player
                        ? (p) => {
                            captureEvent('tactics_cover_sheet_action', {
                              action: 'compare_squad_cover',
                              is_natural_position: item.isNaturalPosition,
                            });
                            setCompareCandidate(p);
                          }
                        : undefined
                    }
                  />
                  {!readOnly && onSwapIntoSlot && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          captureEvent('tactics_cover_sheet_action', {
                            action: 'swap_into_slot',
                            is_natural_position: item.isNaturalPosition,
                          });
                          onSwapIntoSlot(item.player.id);
                          onClose();
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-4 text-xs font-semibold text-emerald-200 transition cursor-pointer"
                      >
                        <ArrowLeftRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                        Swap into {slot.label}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {(resolvedShortlistCandidates.length > 0 || onOpenFullShortlistForSlot) && (
            <section
              aria-label={`Shortlist fits for ${slot.label}`}
              className="pt-3 border-t border-slate-800 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="type-label text-sky-400 flex items-center gap-1.5">
                  <UserPlus aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                  Shortlist Fits ({resolvedShortlistCandidates.length})
                </div>
                <span className="type-meta text-slate-400 truncate">
                  {slot.ipRole} / {slot.oopRole}
                </span>
              </div>

              {resolvedShortlistCandidates.length > 0 && (
                <div className="space-y-2">
                  {resolvedShortlistCandidates.map((item) => {
                    const { target } = item;
                    const quoteBadgeTone: SemanticTone =
                      item.quoteBadge?.tone === 'emerald'
                        ? 'positive'
                        : item.quoteBadge?.tone === 'amber'
                          ? 'warning'
                          : 'critical';

                    return (
                      <div
                        key={target.uid}
                        className="rounded-xl border border-slate-800 bg-slate-900 p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold text-white truncate">
                                {target.name}
                              </span>
                              <span className="type-meta font-mono text-slate-400">
                                {target.primaryPosition}
                                {target.age !== null ? ` · ${target.age}y` : ''}
                              </span>
                            </div>
                            <div className="mt-0.5 type-meta text-slate-400 truncate">
                              {target.currentClub || 'Free Agent'} · {item.dealLabel} ·{' '}
                              {item.wageLabel}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <StatusBadge tone={item.isNaturalPosition ? 'positive' : 'info'}>
                              {item.isNaturalPosition ? 'Natural' : 'Cover'} · {item.combinedFitPct}
                              %
                            </StatusBadge>
                            {item.fitDeltaVsStarter !== null && item.fitDeltaVsStarter > 0 && (
                              <span className="type-meta font-semibold text-emerald-400">
                                +{item.fitDeltaVsStarter}% vs Starter
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            {item.quoteBadge && (
                              <StatusBadge tone={quoteBadgeTone}>
                                {item.quoteBadge.label}
                              </StatusBadge>
                            )}
                          </div>
                          {slot.player && (
                            <button
                              type="button"
                              onClick={() => {
                                captureEvent('tactics_cover_sheet_action', {
                                  action: 'compare_shortlist_target',
                                  is_natural_position: item.isNaturalPosition,
                                });
                                setCompareShortlistTarget(target);
                              }}
                              aria-label={`VS Starter: compare ${target.name} with ${slot.player.name}`}
                              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 text-xs font-semibold text-sky-200 transition cursor-pointer"
                            >
                              <GitCompare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                              VS Starter
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {onOpenFullShortlistForSlot && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      captureEvent('tactics_cover_sheet_action', {
                        action: 'open_full_shortlist',
                        shortlist_candidate_count: resolvedShortlistCandidates.length,
                      });
                      onClose();
                      onOpenFullShortlistForSlot(slot);
                    }}
                    className="min-h-[44px] desktop-shell:min-h-[36px] w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-500/45 bg-sky-500/15 hover:bg-sky-500/25 px-4 text-xs font-semibold text-sky-200 transition cursor-pointer"
                  >
                    <ExternalLink aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    Open Full Shortlist for {slot.label}
                  </button>
                </div>
              )}
            </section>
          )}
        </MobileSheetFrame>

        {slot.player && compareCandidate && (
          <OverlayBoundary
            scopeLabel="Quick Compare"
            size="lg"
            onClose={() => setCompareCandidate(null)}
          >
            <QuickCompareSheet
              mode="squad"
              isOpen={Boolean(compareCandidate)}
              onClose={() => setCompareCandidate(null)}
              leftPlayer={slot.player}
              rightPlayer={compareCandidate}
              onAskAnalyst={onAskAnalyst}
            />
          </OverlayBoundary>
        )}

        {slot.player && shortlistComparison && (
          <OverlayBoundary
            scopeLabel="Quick Compare"
            size="lg"
            onClose={() => setCompareShortlistTarget(null)}
          >
            <QuickCompareSheet
              mode="shortlist"
              isOpen={Boolean(compareShortlistTarget)}
              onClose={() => setCompareShortlistTarget(null)}
              activeComparison={shortlistComparison}
              onAskAnalyst={onAskAnalyst}
            />
          </OverlayBoundary>
        )}
      </>
    );
  });
