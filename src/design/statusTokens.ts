/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical semantic status registry for FM27 Command Hub (R192).
 * Restricts status chrome across Squad, Player Detail, Recruitment, and Matches
 * to four semantic tones (critical, warning, positive, info) plus neutral slate,
 * and provides priority-ordered pill partitioning for cards and modal headers.
 */

import type { TransferActionVerdict } from '../utils/transferAudit';
import type { PlayerMetaEvaluation } from '../utils/metaScoreEngine';

export type SemanticTone = 'critical' | 'warning' | 'positive' | 'info' | 'neutral';

export type AvailabilityStatusKind =
  'banned' | 'cup-ban' | 'injured' | 'loan' | 'trial' | 'surplus' | 'available';

export type DurabilityTierKind = 'Ironman' | 'Reliable' | 'Manage Load' | 'Fragile' | 'Unrated';

export type PhysicalTierKind = 'Elite' | 'Strong' | 'Average' | 'Below Par' | 'Unrated';

export type RenewalRiskKind = 'Expiring Soon' | 'Monitor' | 'Secure';

export type PositionalDepthStatusKind =
  'Need Signing' | 'Promote Internal' | 'Succession Gap' | 'Overstocked' | 'Covered';

export type ShortlistTierBadgeKind =
  'emerald' | 'sky' | 'teal' | 'purple' | 'amber' | 'slate' | 'rose';

export type LoanContextToneKind = 'incoming' | 'development_out' | 'wage_relief' | 'window_context';

export type LegacyColorTone =
  | 'emerald'
  | 'sky'
  | 'amber'
  | 'rose'
  | 'slate'
  | 'indigo'
  | 'cyan'
  | 'purple'
  | 'orange'
  | 'teal'
  | 'violet';

export interface StatusToneStyle {
  readonly badge: string;
  readonly interactiveBadge: string;
  readonly text: string;
  readonly dot: string;
}

export const STATUS_TONE_CLASSES: Readonly<Record<SemanticTone, StatusToneStyle>> = {
  critical: {
    badge: 'bg-rose-500/15 border-rose-500/45 text-rose-300',
    interactiveBadge:
      'bg-rose-500/15 border-rose-500/45 text-rose-300 hover:bg-rose-500/25 hover:border-rose-400/60',
    text: 'text-rose-400',
    dot: 'bg-rose-400',
  },
  warning: {
    badge: 'bg-amber-500/15 border-amber-500/45 text-amber-300',
    interactiveBadge:
      'bg-amber-500/15 border-amber-500/45 text-amber-300 hover:bg-amber-500/25 hover:border-amber-400/60',
    text: 'text-amber-300',
    dot: 'bg-amber-400',
  },
  positive: {
    badge: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
    interactiveBadge:
      'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 hover:border-emerald-400/60',
    text: 'text-emerald-400',
    dot: 'bg-emerald-400',
  },
  info: {
    badge: 'bg-sky-500/15 border-sky-500/40 text-sky-300',
    interactiveBadge:
      'bg-sky-500/15 border-sky-500/40 text-sky-300 hover:bg-sky-500/25 hover:border-sky-400/60',
    text: 'text-sky-300',
    dot: 'bg-sky-400',
  },
  neutral: {
    badge: 'bg-slate-800 border-slate-700 text-slate-200',
    interactiveBadge: 'bg-slate-800/70 border-slate-700 text-slate-200 hover:bg-slate-800',
    text: 'text-slate-300',
    dot: 'bg-slate-500',
  },
};

export const STATUS_PILL_CAPS = {
  card: 2,
  modalHeader: 3,
} as const;

export const STATUS_PRIORITY = {
  availabilityCritical: 10,
  availabilityWarning: 15,
  contractCritical: 20,
  contractWarning: 25,
  verdictOrFit: 40,
  availabilityInfo: 50,
  secondaryMeta: 70,
} as const;

export interface PrioritizedStatusPill {
  readonly id: string;
  readonly label: string;
  readonly compactLabel?: string;
  readonly ariaLabel: string;
  readonly tone: SemanticTone;
  readonly priority: number;
  readonly title?: string;
  readonly detailLabel?: string;
  readonly detailValue?: string;
}

export interface PartitionedStatusPills {
  readonly visible: PrioritizedStatusPill[];
  readonly overflow: PrioritizedStatusPill[];
}

export function getStatusBadgeClass(tone: SemanticTone): string {
  return STATUS_TONE_CLASSES[tone].badge;
}

export function getStatusInteractiveBadgeClass(tone: SemanticTone): string {
  return STATUS_TONE_CLASSES[tone].interactiveBadge;
}

export function getStatusTextClass(tone: SemanticTone): string {
  return STATUS_TONE_CLASSES[tone].text;
}

/** FM27 attributes run 1–20: 16+ is elite, 13+ strong, 10+ usable. */
export function attrColorClass(val: number | null): string {
  if (val === null) return 'text-slate-400';
  if (val >= 16) return 'text-emerald-300 font-bold';
  if (val >= 13) return 'text-sky-300 font-semibold';
  if (val >= 10) return 'text-amber-200';
  return 'text-slate-400';
}

export function getAvailabilityTone(kind: AvailabilityStatusKind): SemanticTone {
  switch (kind) {
    case 'banned':
    case 'injured':
    case 'surplus':
      return 'critical';
    case 'cup-ban':
      return 'warning';
    case 'loan':
    case 'trial':
      return 'info';
    case 'available':
      return 'positive';
  }
}

export function getTransferVerdictTone(verdict: TransferActionVerdict): SemanticTone {
  switch (verdict) {
    case 'Sell / Transfer List':
      return 'critical';
    case 'Replace Before Selling':
    case 'Let Expire':
      return 'warning';
    case 'Renew Now':
      return 'positive';
    case 'Protect Youth Asset':
    case 'Loan Out':
      return 'info';
    case 'Hold':
      return 'neutral';
  }
}

export function getDurabilityTone(tier: DurabilityTierKind): SemanticTone {
  switch (tier) {
    case 'Ironman':
      return 'positive';
    case 'Reliable':
      return 'info';
    case 'Manage Load':
      return 'warning';
    case 'Fragile':
      return 'critical';
    case 'Unrated':
      return 'neutral';
  }
}

export function getPhysicalTierTone(tier: PhysicalTierKind | null | undefined): SemanticTone {
  switch (tier) {
    case 'Elite':
      return 'positive';
    case 'Strong':
      return 'info';
    case 'Below Par':
      return 'warning';
    case 'Average':
    case 'Unrated':
    default:
      return 'neutral';
  }
}

export function getPhysicalScoreTone(score: number | null | undefined): SemanticTone {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return 'neutral';
  }
  if (score >= 72) return 'positive';
  if (score >= 58) return 'info';
  if (score >= 45) return 'neutral';
  return 'warning';
}

export function getRenewalRiskTone(risk: RenewalRiskKind): SemanticTone {
  switch (risk) {
    case 'Expiring Soon':
      return 'critical';
    case 'Monitor':
      return 'warning';
    case 'Secure':
      return 'positive';
  }
}

export function getMetaTierTone(tier: PlayerMetaEvaluation['tier']): SemanticTone {
  switch (tier) {
    case 'Elite':
      return 'positive';
    case 'Strong':
      return 'info';
    case 'Solid':
    case 'Unrated':
      return 'neutral';
    case 'Below Par':
      return 'warning';
  }
}

export function getClubDnaFitTone(score: number | null | undefined): SemanticTone {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return 'neutral';
  }
  if (score >= 80) return 'positive';
  if (score >= 65) return 'info';
  if (score >= 50) return 'warning';
  return 'critical';
}

export function getRoleFitTone(score: number | null | undefined): SemanticTone {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return 'neutral';
  }
  if (score >= 80) return 'positive';
  if (score >= 65) return 'info';
  return 'warning';
}

export function getStaffStarSuitabilityTone(stars: number | null | undefined): SemanticTone {
  if (typeof stars !== 'number' || !Number.isFinite(stars)) {
    return 'neutral';
  }
  if (stars >= 4.5) return 'positive';
  if (stars >= 3.5) return 'info';
  return 'neutral';
}

export function getPositionalDepthTone(status: PositionalDepthStatusKind): SemanticTone {
  switch (status) {
    case 'Need Signing':
      return 'critical';
    case 'Promote Internal':
    case 'Covered':
      return 'positive';
    case 'Succession Gap':
      return 'info';
    case 'Overstocked':
      return 'warning';
  }
}

export function getCountAwareTone(
  count: number | null | undefined,
  nonZeroTone: SemanticTone,
): SemanticTone {
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) {
    return 'neutral';
  }
  return nonZeroTone;
}

export function getPositionalDepthCountTone(
  status: PositionalDepthStatusKind,
  count: number | null | undefined,
): SemanticTone {
  return getCountAwareTone(count, getPositionalDepthTone(status));
}

export function getSignedWageRoomTone(weeklyWageRoom: number | null | undefined): SemanticTone {
  if (
    typeof weeklyWageRoom !== 'number' ||
    !Number.isFinite(weeklyWageRoom) ||
    weeklyWageRoom === 0
  ) {
    return 'neutral';
  }
  return weeklyWageRoom > 0 ? 'positive' : 'critical';
}

export function getPpgTone(ppg: number | null | undefined): SemanticTone {
  if (typeof ppg !== 'number' || !Number.isFinite(ppg)) {
    return 'neutral';
  }
  if (ppg >= 1.8) return 'positive';
  if (ppg >= 1.3) return 'info';
  if (ppg >= 1.0) return 'warning';
  return 'critical';
}

export function getSignedMetricTone(value: number | null | undefined): SemanticTone {
  if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) {
    return 'neutral';
  }
  return value > 0 ? 'positive' : 'critical';
}

export function getAssignedSlotTone(assignedName: string | null | undefined): SemanticTone {
  if (typeof assignedName !== 'string') {
    return 'warning';
  }
  const trimmed = assignedName.trim();
  if (!trimmed || trimmed.toLowerCase() === 'unassigned') {
    return 'warning';
  }
  return 'positive';
}

export function getShortlistTierTone(badgeTone: ShortlistTierBadgeKind): SemanticTone {
  switch (badgeTone) {
    case 'emerald':
      return 'positive';
    case 'sky':
    case 'teal':
    case 'purple':
      return 'info';
    case 'amber':
      return 'warning';
    case 'rose':
      return 'critical';
    case 'slate':
    default:
      return 'neutral';
  }
}

export function getLoanContextTone(kind: LoanContextToneKind): SemanticTone {
  switch (kind) {
    case 'incoming':
    case 'window_context':
      return 'info';
    case 'development_out':
      return 'positive';
    case 'wage_relief':
      return 'warning';
  }
}

export function mapLegacyColorToSemanticTone(color: LegacyColorTone): SemanticTone {
  switch (color) {
    case 'rose':
      return 'critical';
    case 'amber':
    case 'orange':
      return 'warning';
    case 'emerald':
      return 'positive';
    case 'sky':
    case 'indigo':
    case 'cyan':
    case 'purple':
    case 'teal':
    case 'violet':
      return 'info';
    case 'slate':
      return 'neutral';
  }
}

/**
 * Stably sorts status pills by urgency priority (lower number = higher urgency)
 * and partitions them into visible pills (up to maxVisible) and overflow pills.
 */
export function partitionStatusPills(
  pills: readonly PrioritizedStatusPill[],
  maxVisible: number,
): PartitionedStatusPills {
  const safeCap = Math.max(0, Math.floor(maxVisible));
  const sorted = pills
    .map((pill, index) => ({ pill, index }))
    .sort((a, b) => a.pill.priority - b.pill.priority || a.index - b.index)
    .map((entry) => entry.pill);

  return {
    visible: sorted.slice(0, safeCap),
    overflow: sorted.slice(safeCap),
  };
}
