/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Thin wrapper delegating Shortlist "VS Starter" comparisons to the unified
 * QuickCompareSheet (R137) so recruitment and squad comparisons share one layout.
 */

import React from 'react';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { ActiveComparison } from './recruitmentTypes';
import { QuickCompareSheet } from '../mobile/QuickCompareSheet';

interface CompareTargetModalProps {
  activeComparison: ActiveComparison | null;
  shortlistAdvice?: ShortlistTargetAdvice | null;
  setCompareTarget: (target: RecruitmentTarget | null) => void;
  handleOpenTargetCard: (target: RecruitmentTarget) => void;
  handleToggleTrack: (target: RecruitmentTarget) => void;
  trackedTargets: RecruitmentTarget[];
  onAskAnalyst?: (prompt: string) => void;
}

export const CompareTargetModal: React.FC<CompareTargetModalProps> = ({
  activeComparison,
  shortlistAdvice = null,
  setCompareTarget,
  handleOpenTargetCard,
  handleToggleTrack,
  trackedTargets,
  onAskAnalyst,
}) => {
  return (
    <QuickCompareSheet
      mode="shortlist"
      isOpen={Boolean(activeComparison)}
      onClose={() => setCompareTarget(null)}
      activeComparison={activeComparison}
      shortlistAdvice={shortlistAdvice}
      trackedTargets={trackedTargets}
      onOpenTargetCard={handleOpenTargetCard}
      onToggleTrack={handleToggleTrack}
      onAskAnalyst={onAskAnalyst}
    />
  );
};
