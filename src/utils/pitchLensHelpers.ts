/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helpers for the R138 Interactive Tactic Pitch 4-Lens Switcher
 * (Roles | Status | Rest Def | Form) and 1-Tap Position Depth/Cover Drill-Down.
 * Strictly zero fake data and zero raw CA/PA.
 */

import type { PlayerRecord } from '../types/fm27';
import type { ActiveSuspensionRecord } from '../types/fmSave';
import {
  computeDurabilityProfile,
  evaluatePlayerForSlot,
  isSuspensionActiveForCompetition,
  type SolvedSlot,
} from './bestXiSolver';
import type { RestDefenseSlotNode } from './restDefenseEngine';

export type PitchLensMode = 'roles' | 'status' | 'rest-defense' | 'form';
export type PitchPhaseToggle = 'ip' | 'oop';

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

const ROLE_ABBREVIATIONS: readonly { pattern: RegExp; code: string }[] = [
  { pattern: /sweeper\s*keeper/i, code: 'SK' },
  { pattern: /ball[- ]playing\s*goalkeeper/i, code: 'BPGK' },
  { pattern: /goalkeeper|keeper/i, code: 'GK' },
  { pattern: /ball[- ]playing\s*centre[- ]back/i, code: 'BPD' },
  { pattern: /wide\s*centre[- ]back/i, code: 'WCB' },
  { pattern: /stopping\s*centre[- ]back/i, code: 'SCB' },
  { pattern: /covering\s*centre[- ]back/i, code: 'CCB' },
  { pattern: /centre[- ]back|central\s*defender/i, code: 'CB' },
  { pattern: /inverted\s*wing[- ]back/i, code: 'IWB' },
  { pattern: /inverted\s*full[- ]back/i, code: 'IFB' },
  { pattern: /holding\s*wing[- ]back|wing[- ]back/i, code: 'WB' },
  { pattern: /holding\s*full[- ]back|full[- ]back/i, code: 'FB' },
  { pattern: /deep[- ]lying\s*playmaker/i, code: 'DLP' },
  { pattern: /advanced\s*playmaker/i, code: 'AP' },
  { pattern: /box[- ]to[- ]box/i, code: 'BBM' },
  { pattern: /channel\s*midfielder/i, code: 'CHM' },
  { pattern: /defensive\s*midfielder|anchor|half[- ]back/i, code: 'DM' },
  { pattern: /inside\s*forward/i, code: 'IF' },
  { pattern: /inverted\s*winger/i, code: 'IW' },
  { pattern: /wide\s*forward/i, code: 'WF' },
  { pattern: /winger|wide\s*midfielder/i, code: 'W' },
  { pattern: /attacking\s*midfielder|shadow\s*striker/i, code: 'AM' },
  { pattern: /central\s*midfielder|midfielder/i, code: 'CM' },
  { pattern: /pressing\s*(?:centre\s*)?forward/i, code: 'PF' },
  { pattern: /advanced\s*forward/i, code: 'AF' },
  { pattern: /deep[- ]lying\s*forward/i, code: 'DLF' },
  { pattern: /channel\s*forward/i, code: 'CFW' },
  { pattern: /target\s*forward/i, code: 'TF' },
  { pattern: /poacher/i, code: 'P' },
  { pattern: /forward|striker/i, code: 'CF' },
];

export function abbreviatePitchRole(role: string | undefined): string {
  const cleaned = (role || '').trim();
  if (!cleaned) return '--';
  for (const entry of ROLE_ABBREVIATIONS) {
    if (entry.pattern.test(cleaned)) return entry.code;
  }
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
  nextCompetitionName: string | null = null
): PitchTileLensBadge {
  const player = slot.player;

  if (lens === 'roles') {
    const role = phase === 'oop' ? slot.oopRole : slot.ipRole;
    const fit = phase === 'oop' ? slot.oopFitPct : slot.ipFitPct;
    const code = abbreviatePitchRole(role);
    return {
      text: code,
      tone: player ? fitTone(fit) : 'slate',
      ariaLabel: `${phase.toUpperCase()} role ${role || 'unassigned'}`,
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
        (b) =>
          (b.playerName || '').trim().toLowerCase() ===
          player.name.trim().toLowerCase()
      ),
    ];
    if (
      playerBans.some((b) =>
        isSuspensionActiveForCompetition(b, nextCompetitionName)
      )
    ) {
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
  slot: SolvedSlot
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
      slot.flank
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
