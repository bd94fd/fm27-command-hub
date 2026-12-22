/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helpers for the R138 Interactive Tactic Pitch 4-Lens Switcher
 * (Roles | Status | Rest Def | Form) and 1-Tap Position Depth/Cover Drill-Down.
 * Strictly zero fake data and zero raw CA/PA.
 */

import type { PlayerRecord } from '../types/fm27';
import type { ActiveSuspensionRecord, RecruitmentTarget } from '../types/fmSave';
import {
  computeDurabilityProfile,
  evaluatePlayerForSlot,
  isSuspensionActiveForCompetition,
  type SolvedSlot,
} from './bestXiSolver';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import { buildScoutTargetPlayerRecord } from './recruitmentHelpers';
import type { RestDefenseSlotNode } from './restDefenseEngine';
import { formatAgentQuoteBadge, type ShortlistAgentQuoteMap } from './shortlistAgentQuotesSchema';

export type PitchLensMode = 'roles' | 'status' | 'rest-defense' | 'form';
export type PitchPhaseToggle = 'ip' | 'oop' | 'combined';

export interface PitchTileLensBadge {
  text: string;
  tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'purple' | 'slate';
  ariaLabel: string;
}

export interface PositionCoverCandidate {
  player: PlayerRecord;
  combinedFitPct: number;
  ipFitPct: number;
  oopFitPct: number;
  isNaturalPosition: boolean;
}

export interface ShortlistCoverCandidate {
  target: RecruitmentTarget;
  combinedFitPct: number;
  ipFitPct: number;
  oopFitPct: number;
  isNaturalPosition: boolean;
  fitDeltaVsStarter: number | null;
  quoteBadge: ReturnType<typeof formatAgentQuoteBadge> | null;
  wageLabel: string;
  dealLabel: string;
}

export type PitchRoleAbbrevPhase = 'ip' | 'oop';

const FM27_IP_ROLE_BADGES: Readonly<Record<string, string>> = {
  // Goalkeepers (IP)
  goalkeeper: 'GK',
  'ball playing goalkeeper': 'BPGK',
  'no nonsense goalkeeper': 'NNGK',
  // Centre-Backs (IP)
  'centre back': 'CB',
  'ball playing centre back': 'BPCB',
  'no nonsense centre back': 'NNCB',
  'wide centre back': 'WCB',
  'advanced centre back': 'ACB',
  'overlapping centre back': 'OCB',
  // Full-Backs & Wing-Backs (IP)
  'full back': 'FB',
  'inside full back': 'IFB',
  'inside wing back': 'IWB',
  'playmaking wing back': 'PWB',
  'wing back': 'WB',
  'advanced wing back': 'AWB',
  // Defensive Midfielders (IP)
  'defensive midfielder': 'DM',
  'box to box midfielder': 'BBM',
  'box to box playmaker': 'BBP',
  'deep lying playmaker': 'DLP',
  'half back': 'HB',
  // Central Midfielders (IP)
  'central midfielder': 'CM',
  'advanced playmaker': 'AP',
  'midfield playmaker': 'MP',
  'wide central midfielder': 'WCM',
  'channel midfielder': 'CHM',
  // Wide Midfielders & Wingers (IP)
  'wide midfielder': 'WM',
  'inside winger': 'IW',
  'playmaking winger': 'PW',
  winger: 'WG',
  'wide forward': 'WF',
  'inside forward': 'IF',
  // Attacking Midfielders (IP)
  'attacking midfielder': 'AM',
  'free role': 'FR',
  'second striker': 'SS',
  // Strikers (IP)
  'centre forward': 'CF',
  'channel forward': 'CFW',
  'deep lying forward': 'DLF',
  'false nine': 'F9',
  poacher: 'PO',
  'target forward': 'TF',
};

const FM27_OOP_ROLE_BADGES: Readonly<Record<string, string>> = {
  // Shared base roles (OOP)
  goalkeeper: 'GK',
  'centre back': 'CB',
  'wide centre back': 'WCB',
  'full back': 'FB',
  'wing back': 'WB',
  'defensive midfielder': 'DM',
  'central midfielder': 'CM',
  'wide midfielder': 'WM',
  'attacking midfielder': 'AM',
  winger: 'WG',
  'centre forward': 'CF',
  // Goalkeepers (OOP)
  'line holding keeper': 'LHK',
  'sweeper keeper': 'SK',
  // Centre-Backs (OOP)
  'covering centre back': 'CCB',
  'stopping centre back': 'SCB',
  'covering wide centre back': 'CWCB',
  'stopping wide centre back': 'SWCB',
  // Full-Backs & Wing-Backs (OOP)
  'holding full back': 'HFB',
  'pressing full back': 'PFB',
  'holding wing back': 'HWB',
  'pressing wing back': 'PrWB',
  // Defensive Midfielders (OOP)
  'dropping defensive midfielder': 'DDM',
  'pressing defensive midfielder': 'PDM',
  'screening defensive midfielder': 'SDM',
  'wide covering defensive midfielder': 'WCDM',
  // Central Midfielders (OOP)
  'pressing central midfielder': 'PCM',
  'screening central midfielder': 'SCM',
  'wide covering central midfielder': 'WCCM',
  // Wide Midfielders & Wingers (OOP)
  'tracking wide midfielder': 'TWM',
  'wide outlet wide midfielder': 'WOWM',
  'inside outlet winger': 'IOW',
  'tracking winger': 'TW',
  'wide outlet winger': 'WOW',
  // Attacking Midfielders (OOP)
  'central outlet attacking midfielder': 'COAM',
  'splitting outlet attacking midfielder': 'SOAM',
  'tracking attacking midfielder': 'TAM',
  // Strikers (OOP)
  'central outlet centre forward': 'COCF',
  'splitting outlet centre forward': 'SOCF',
  'tracking centre forward': 'TrCF',
};

const LEGACY_ROLE_BADGES: Readonly<Record<string, string>> = {
  'central defender': 'CB',
  'inverted full back': 'IFB',
  'inverted wing back': 'IWB',
  'attacking wing back': 'AWB',
  'ball winning midfielder': 'BWM',
  'holding midfielder': 'HM',
  anchor: 'DM',
  'inverted winger': 'IW',
  'shadow striker': 'SS',
  'target centre forward': 'TCF',
  'pressing centre forward': 'PCF',
  'outlet centre forward': 'OCF',
  'pressing forward': 'PF',
  'advanced forward': 'AF',
};

export function abbreviatePitchRole(
  role: string | undefined,
  phase?: PitchRoleAbbrevPhase,
): string {
  const cleaned = (role || '').trim();
  if (!cleaned) return '--';
  const norm = cleaned.toLowerCase().replace(/[-\s]+/g, ' ');
  if (phase === 'oop') {
    const oopHit = FM27_OOP_ROLE_BADGES[norm] ?? FM27_IP_ROLE_BADGES[norm];
    if (oopHit) return oopHit;
  } else {
    const ipHit = FM27_IP_ROLE_BADGES[norm] ?? FM27_OOP_ROLE_BADGES[norm];
    if (ipHit) return ipHit;
  }
  const legacyHit = LEGACY_ROLE_BADGES[norm];
  if (legacyHit) return legacyHit;

  const words = cleaned.split(/[\s-]+/).filter(Boolean);
  if (words.length >= 2) {
    return words
      .slice(0, 3)
      .map((w) => w[0].toUpperCase())
      .join('');
  }
  return cleaned.slice(0, 4).toUpperCase();
}

function fitTone(fitPct: number): 'emerald' | 'sky' | 'amber' {
  if (fitPct >= 80) return 'emerald';
  if (fitPct >= 65) return 'sky';
  return 'amber';
}

export function buildPitchTileLensBadge(
  lens: PitchLensMode,
  slot: SolvedSlot,
  phase: PitchPhaseToggle,
  restNode?: RestDefenseSlotNode,
  activeSuspensions: readonly ActiveSuspensionRecord[] = [],
  nextCompetitionName: string | null = null,
): PitchTileLensBadge {
  const player = slot.player;

  if (lens === 'roles') {
    const role = phase === 'oop' ? slot.oopRole : slot.ipRole;
    const fit = phase === 'oop' ? slot.oopFitPct : slot.ipFitPct;
    const code = abbreviatePitchRole(role, phase === 'oop' ? 'oop' : 'ip');
    const ariaLabel =
      phase === 'combined'
        ? `Combined IP ${slot.ipRole || 'unassigned'} / OOP ${slot.oopRole || 'unassigned'}`
        : `${phase.toUpperCase()} role ${role || 'unassigned'}`;
    return {
      text: code,
      tone: player ? fitTone(fit) : 'slate',
      ariaLabel,
    };
  }

  if (lens === 'rest-defense') {
    if (!restNode) {
      return { text: slot.label, tone: 'slate', ariaLabel: 'No rest defence role' };
    }
    if (restNode.category === 'BASE_ANCHOR') {
      return { text: 'Base', tone: 'emerald', ariaLabel: 'Rest defence base anchor' };
    }
    if (restNode.category === 'TRANSITION_SHUTTLE') {
      return { text: 'Shuttle', tone: 'sky', ariaLabel: 'Transition shuttle' };
    }
    if (restNode.category === 'ATTACKING_OUTLET') {
      return { text: 'Outlet', tone: 'purple', ariaLabel: 'Attacking outlet' };
    }
    return { text: 'GK', tone: 'slate', ariaLabel: 'Goalkeeper sweeper' };
  }

  if (lens === 'status') {
    if (!player) {
      return { text: '--', tone: 'slate', ariaLabel: 'Unassigned slot' };
    }
    if (player.status === 'Injured') {
      return { text: 'INJ', tone: 'rose', ariaLabel: 'Injured' };
    }
    const playerBans = [
      ...(player.activeSuspensions || []),
      ...activeSuspensions.filter(
        (b) => (b.playerName || '').trim().toLowerCase() === player.name.trim().toLowerCase(),
      ),
    ];
    if (playerBans.some((b) => isSuspensionActiveForCompetition(b, nextCompetitionName))) {
      return { text: 'SUS', tone: 'rose', ariaLabel: 'Suspended for next match' };
    }
    const dur = computeDurabilityProfile(player);
    if (dur.label === 'Manage Load') {
      return { text: 'Load', tone: 'amber', ariaLabel: 'Manage load' };
    }
    if (dur.sharpness !== null) {
      return {
        text: `${Math.round(dur.sharpness)}%`,
        tone: dur.sharpness >= 80 ? 'emerald' : dur.sharpness >= 65 ? 'sky' : 'amber',
        ariaLabel: `Match sharpness ${Math.round(dur.sharpness)}%`,
      };
    }
    if (dur.label === 'Unrated') {
      return { text: '--', tone: 'slate', ariaLabel: 'Durability unrated' };
    }
    return {
      text: dur.label === 'Ironman' ? 'Fit' : dur.label === 'Durable' ? 'OK' : 'Warn',
      tone: dur.label === 'Ironman' ? 'emerald' : dur.label === 'Durable' ? 'sky' : 'amber',
      ariaLabel: dur.label,
    };
  }

  // Form lens: real season average rating (never fabricated)
  if (!player || player.rating === null || !Number.isFinite(player.rating) || player.rating <= 0) {
    return { text: '--', tone: 'slate', ariaLabel: 'No season rating yet' };
  }
  const ratingText = player.rating.toFixed(2);
  return {
    text: ratingText,
    tone: player.rating >= 7.15 ? 'emerald' : player.rating >= 6.75 ? 'sky' : 'amber',
    ariaLabel: `Season average rating ${ratingText}`,
  };
}

/**
 * Find non-trialist squad teammates who can cover a pitch slot (excluding the
 * current starter). Sorted by natural position first, then dual-phase fit and
 * star ability.
 */
export function findPositionCoverPlayers(
  players: readonly PlayerRecord[],
  slot: SolvedSlot,
): PositionCoverCandidate[] {
  const currentId = slot.player?.id;
  const candidates: PositionCoverCandidate[] = [];

  for (const player of players) {
    if (player.id === currentId) continue;
    if (player.onTrial) continue;
    const score = evaluatePlayerForSlot(
      player,
      slot.positionGroup,
      slot.ipRole,
      slot.oopRole,
      slot.flank,
    );
    if (!score.isNaturalPosition && score.combinedFitPct < 55) continue;
    candidates.push({
      player,
      combinedFitPct: score.combinedFitPct,
      ipFitPct: score.ipFitPct,
      oopFitPct: score.oopFitPct,
      isNaturalPosition: score.isNaturalPosition,
    });
  }

  candidates.sort((a, b) => {
    if (a.isNaturalPosition !== b.isNaturalPosition) {
      return a.isNaturalPosition ? -1 : 1;
    }
    if (b.combinedFitPct !== a.combinedFitPct) {
      return b.combinedFitPct - a.combinedFitPct;
    }
    const abDiff = (b.player.ability || 0) - (a.player.ability || 0);
    if (Math.abs(abDiff) > 0.01) return abDiff;
    return a.player.name.localeCompare(b.player.name);
  });

  return candidates;
}

/**
 * Find the top shortlisted transfer targets who fit a specific pitch slot's
 * IP/OOP role and flank (R143). Excludes Not For Sale targets and any target
 * marked Not Interested in the user's Agent Quote log (R142).
 */
export function findShortlistCoverTargets(
  targets: readonly RecruitmentTarget[],
  slot: SolvedSlot,
  quotes: ShortlistAgentQuoteMap = {},
  limit = 3,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): ShortlistCoverCandidate[] {
  if (!targets.length || limit <= 0) return [];

  const matches: Array<ShortlistCoverCandidate & { sortScore: number }> = [];

  for (const target of targets) {
    if (target.transferValueState === 'capped') continue;
    const quote = quotes[String(target.uid)];
    if (quote?.interest === 'not_interested') continue;

    const adapter = buildScoutTargetPlayerRecord(target);
    const score = evaluatePlayerForSlot(
      adapter,
      slot.positionGroup,
      slot.ipRole,
      slot.oopRole,
      slot.flank,
    );
    if (!score.isNaturalPosition && score.combinedFitPct < 60) continue;

    const quoteBadge = quote ? formatAgentQuoteBadge(quote, currencySymbol) : null;

    let wageLabel = 'Wage unverified';
    if (quote?.quotedWagePw && quote.quotedWagePw > 0) {
      wageLabel = `${formatWeeklyWage(quote.quotedWagePw, currencySymbol)} (Agent)`;
    } else if (target.currentWagePw && target.currentWagePw > 0) {
      wageLabel = `Now ${formatWeeklyWage(target.currentWagePw, currencySymbol)} · ask agent`;
    } else if (target.demandedWageEur && target.demandedWageEur > 0) {
      wageLabel = `${formatWeeklyWage(target.demandedWageEur, currencySymbol)} (Est.)`;
    }

    let dealLabel = 'Check Availability';
    if (quote) {
      const baseDeal =
        quote.dealType === 'free'
          ? 'Free'
          : quote.dealType === 'loan_1yr'
            ? '1-Yr Loan'
            : 'Permanent';
      dealLabel =
        quote.quotedFee && quote.quotedFee > 0
          ? `${baseDeal} · ${formatClubMoney(quote.quotedFee, currencySymbol)}`
          : baseDeal;
    } else if (target.isFreeAgent) {
      dealLabel = 'Free Agent';
    } else if (target.isLoanCandidate) {
      dealLabel = 'Loan Listed (1-Yr)';
    } else if (target.contractExpiryMonths > 0 && target.contractExpiryMonths <= 6) {
      dealLabel = 'Expiring ≤6m';
    }

    const fitDeltaVsStarter = slot.player ? score.combinedFitPct - slot.combinedFitPct : null;

    const interestBoost = quote?.interest === 'interested' ? 4 : 0;
    const naturalBoost = score.isNaturalPosition ? 8 : 0;

    matches.push({
      target,
      combinedFitPct: score.combinedFitPct,
      ipFitPct: score.ipFitPct,
      oopFitPct: score.oopFitPct,
      isNaturalPosition: score.isNaturalPosition,
      fitDeltaVsStarter,
      quoteBadge,
      wageLabel,
      dealLabel,
      sortScore: score.combinedFitPct + naturalBoost + interestBoost,
    });
  }

  matches.sort((a, b) => {
    if (b.sortScore !== a.sortScore) return b.sortScore - a.sortScore;
    if (b.combinedFitPct !== a.combinedFitPct) {
      return b.combinedFitPct - a.combinedFitPct;
    }
    return a.target.name.localeCompare(b.target.name);
  });

  return matches.slice(0, limit).map(({ sortScore: _sortScore, ...rest }) => rest);
}
