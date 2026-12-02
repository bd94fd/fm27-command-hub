/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 1-Tap Position Depth & Cover Drill-Down Sheet (R138).
 * Lists every squad teammate who covers the selected pitch slot using the
 * universal MobilePlayerCard with 1-tap VS (against the starter) and 1-tap
 * Swap into XI.
 */

import React, { useState } from 'react';
import { ArrowLeftRight, Shield } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { SolvedSlot } from '../../utils/bestXiSolver';
import type { PositionCoverCandidate } from '../../utils/pitchLensHelpers';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { MobilePlayerCard } from '../mobile/MobilePlayerCard';
import { QuickCompareSheet } from '../mobile/QuickCompareSheet';

export interface PitchPositionCoverSheetProps {
  isOpen: boolean;
  onClose: () => void;
  slot: SolvedSlot | undefined;
  candidates: PositionCoverCandidate[];
  readOnly?: boolean;
  onSwapIntoSlot?: (playerId: string) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onAskAnalyst?: (prompt: string) => void;
}

export const PitchPositionCoverSheet: React.FC<PitchPositionCoverSheetProps> = ({
  isOpen,
  onClose,
  slot,
  candidates,
  readOnly = false,
  onSwapIntoSlot,
  onSelectPlayer,
  onAskAnalyst,
}) => {
  const [compareCandidate, setCompareCandidate] = useState<PlayerRecord | null>(null);

  if (!isOpen || !slot) return null;

  return (
    <>
      <MobileSheetFrame
        isOpen={isOpen}
        onClose={onClose}
        ariaLabel={`Position cover for ${slot.label}`}
        closeAriaLabel="Close position cover"
        maxWidthClass="sm:max-w-lg"
        bodyClassName="p-3.5 sm:p-4 space-y-3"
        header={
          <div className="min-w-0">
            <div className="text-2xs font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <Shield aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              Position Depth &amp; Cover · {slot.label}
            </div>
            <h3 className="text-sm font-bold text-white truncate mt-0.5">
              {slot.player
                ? `Cover for ${slot.player.name} (${slot.combinedFitPct}% Fit)`
                : `Available Cover for ${slot.label}`}
            </h3>
          </div>
        }
      >
        {candidates.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-5 text-center text-xs text-slate-400">
            No additional squad cover found for <strong>{slot.label}</strong>.
          </div>
        ) : (
          <div className="space-y-2.5">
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
                      onClose();
                      onSelectPlayer(p);
                    }
                  }}
                  onCompare={
                    slot.player
                      ? (p) => setCompareCandidate(p)
                      : undefined
                  }
                />
                {!readOnly && onSwapIntoSlot && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        onSwapIntoSlot(item.player.id);
                        onClose();
                      }}
                      className="min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3.5 text-xs font-semibold text-emerald-200 transition cursor-pointer"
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
      </MobileSheetFrame>

      {slot.player && compareCandidate && (
        <QuickCompareSheet
          mode="squad"
          isOpen={Boolean(compareCandidate)}
          onClose={() => setCompareCandidate(null)}
          leftPlayer={slot.player}
          rightPlayer={compareCandidate}
          onAskAnalyst={onAskAnalyst}
        />
      )}
    </>
  );
};
