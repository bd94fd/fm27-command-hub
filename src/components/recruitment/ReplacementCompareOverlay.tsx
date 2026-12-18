/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-loaded wrapper for comparing a Find Similar replacement candidate
 * against the departing squad player via QuickCompareSheet without pulling
 * recruitment comparison engines into the initial entry bundle.
 */

import React, { useMemo } from 'react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import { buildTargetVsStarterComparison } from '../../utils/recruitmentHelpers';
import { QuickCompareSheet } from '../mobile/QuickCompareSheet';

export interface ReplacementCompareOverlayProps {
  target: RecruitmentTarget;
  departingPlayer: PlayerRecord;
  shortlistAdvice?: ShortlistTargetAdvice | null;
  trackedTargets: RecruitmentTarget[];
  onClose: () => void;
  onOpenTargetCard: (target: RecruitmentTarget) => void;
  onToggleTrack?: (target: RecruitmentTarget) => void;
  zIndexClass?: string;
}

export const ReplacementCompareOverlay: React.FC<ReplacementCompareOverlayProps> = ({
  target,
  departingPlayer,
  shortlistAdvice = null,
  trackedTargets,
  onClose,
  onOpenTargetCard,
  onToggleTrack,
  zIndexClass = 'z-[65]',
}) => {
  const activeComparison = useMemo(
    () => ({
      target,
      starter: departingPlayer,
      comparison: buildTargetVsStarterComparison(target, departingPlayer),
    }),
    [target, departingPlayer],
  );

  return (
    <QuickCompareSheet
      mode="shortlist"
      isOpen
      onClose={onClose}
      activeComparison={activeComparison}
      shortlistAdvice={shortlistAdvice}
      trackedTargets={trackedTargets}
      onOpenTargetCard={onOpenTargetCard}
      onToggleTrack={onToggleTrack}
      zIndexClass={zIndexClass}
      headerSubtitle="Replacement Compare vs Departing Player"
      ariaLabel={`Compare replacement ${target.name} against departing player ${departingPlayer.name}`}
      incumbentLabel="Departing Player"
    />
  );
};
