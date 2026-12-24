import type { PositionBucketCode, SquadTransferAuditSummary } from '../../utils/transferAudit';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { TargetVsStarterComparison } from '../../utils/recruitmentHelpers';
import type {
  ShortlistFilterKey,
  ShortlistLoanRealismFilter,
} from '../../utils/shortlistFilterEngine';

export interface ShortlistDrilldownState {
  tier: ShortlistFilterKey;
  position: string;
  loanRealism?: ShortlistLoanRealismFilter;
  ipRole?: string;
  oopRole?: string;
  slotLabel?: string;
  requestId: number;
}

/**
 * Purely maps a solved tactical pitch slot (positionGroup + flank) to the
 * recruitment shortlist position bucket code with zero runtime dependencies.
 */
export function mapSolvedSlotToBucketCode(slot: {
  positionGroup: string;
  flank: 'L' | 'C' | 'R';
}): PositionBucketCode {
  switch (slot.positionGroup) {
    case 'Goalkeeper':
      return 'GK';
    case 'Centre-Back':
      return 'CB';
    case 'Full-Back / Wing-Back':
      return slot.flank === 'L' ? 'LB' : 'RB';
    case 'Defensive Midfielder':
      return 'DM';
    case 'Central Midfielder':
      return 'CM';
    case 'Attacking Midfielder':
      return 'AM';
    case 'Wide Midfielder / Winger':
      return 'W';
    case 'Striker':
      return 'ST';
    default:
      return 'CM';
  }
}

export type SquadAudit = SquadTransferAuditSummary;
export type PlayerAdviceItem = SquadAudit['playerAdvice'][number];
export type PositionalNeed = SquadAudit['positionalNeeds'][number];

export type AuditView = 'decisions' | 'shortlist' | 'audit' | 'raids';

export const AUDIT_VIEWS: readonly AuditView[] = ['decisions', 'shortlist', 'audit', 'raids'];

/** Falls back cleanly and migrates pre-R139 stored view preferences. */
export function coerceAuditView(value: string | null): AuditView {
  if (!value) return 'decisions';
  if ((AUDIT_VIEWS as readonly string[]).includes(value)) {
    return value as AuditView;
  }
  if (value === 'relegated_raids') return 'raids';
  if (value === 'advice') return 'audit';
  if (value === 'loans' || value === 'contracts' || value === 'depth') {
    return 'decisions';
  }
  return 'decisions';
}

export type ContractHorizonTier =
  'ALL' | 'CRITICAL_6M' | 'WARNING_12M' | 'WATCH_18M' | 'SECURE_18M_PLUS';

export type TargetSortKey = 'GAP_FIT' | 'CLUB_DNA' | 'ROLE_FIT' | 'ARCHETYPE' | 'AGE' | 'WAGE';

export interface RegistrationCheck {
  u21Count: number;
  countableSenior: number;
  overLimit: boolean;
}

export interface ContractHorizonSummary {
  critical6m: PlayerAdviceItem[];
  warning12m: PlayerAdviceItem[];
  watch18m: PlayerAdviceItem[];
  secure18mPlus: PlayerAdviceItem[];
  wageAtRisk12m: number;
  keyAssetsAtRisk: PlayerAdviceItem[];
  projectedWageFreed: number;
  activeList: PlayerAdviceItem[];
}

export interface ActiveComparison {
  target: RecruitmentTarget;
  starter: PlayerRecord | null;
  comparison: TargetVsStarterComparison | null;
}
