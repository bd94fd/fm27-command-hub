/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Head-to-Head 2-Player Visual Comparison selector (R117).
 * Supports both squad-vs-squad and squad-vs-shortlist comparisons using visible
 * FM27 role profiles (evaluateDualPhaseRoles), real per-90 output, shared wage
 * formatting (formatWeeklyWage), automatic "Who has the edge" callouts, and a
 * 1-tap AI Analyst handoff prompt. Strictly zero fake data and zero raw CA/PA.
 */

import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  extractComparisonAttributes,
  isPlayerRecord,
  resolveComparisonAge,
  resolveComparisonPosition,
  resolveComparisonWagePw,
} from './comparisonPlayerNormalizer';
import { evaluateDualPhaseRoles } from './dualPhaseRoleEngine';
import { isGoalkeeperPosition } from './goalkeeperHelpers';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatSignedDecimal,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import { isFiniteNumber } from './valueGuards';

export type HeadToHeadSide = 'left' | 'right' | 'even';

export interface HeadToHeadPlayerProfile {
  id: string;
  name: string;
  position: string;
  age: number | null;
  source: 'squad' | 'shortlist';
  starsLabel: string;
  wagePw: number | null;
  wageLabel: string;
  minutes: number | null;
  bestIpRole: string | null;
  bestIpFit: number | null;
  bestOopRole: string | null;
  bestOopFit: number | null;
}

export interface HeadToHeadMetricRow {
  key: string;
  label: string;
  group: 'Role & Profile' | 'Per-90 Output';
  leftValue: number | null;
  rightValue: number | null;
  leftFormatted: string;
  rightFormatted: string;
  /** True when a lower number is better (e.g. weekly wage). */
  lowerIsBetter?: boolean;
  edge: HeadToHeadSide;
  leftBarPct: number;
  rightBarPct: number;
}

export interface HeadToHeadEdgeCallout {
  category: string;
  winner: HeadToHeadSide;
  winnerName: string;
  detail: string;
}

export interface HeadToHeadComparisonModel {
  left: HeadToHeadPlayerProfile;
  right: HeadToHeadPlayerProfile;
  mode: 'squad_vs_squad' | 'squad_vs_shortlist' | 'shortlist_vs_shortlist';
  isGoalkeeperMatchup: boolean;
  profileRows: HeadToHeadMetricRow[];
  outputRows: HeadToHeadMetricRow[];
  hasPer90Comparison: boolean;
  edges: HeadToHeadEdgeCallout[];
  verdict: string;
}

function toRoleAdapter(target: RecruitmentTarget): PlayerRecord {
  const attrs = extractComparisonAttributes(target);
  return {
    id: String(target.uid ?? target.name),
    uid: target.uid,
    number: 0,
    name: target.name,
    position: resolveComparisonPosition(target, 'MC'),
    apps: '0 (0)',
    minutes: 0,
    rating: null,
    goals: 0,
    xG: 0,
    xGPer90: 0,
    assists: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 0,
    hdrPct: 0,
    intPer90: 0,
    tckPct: 0,
    personality: target.personality || 'Unknown',
    age: resolveComparisonAge(target.age) ?? 0,
    ability: 0,
    potential: 0,
    expires: target.expires || '--',
    nation: target.nationality || '--',
    wagePw: resolveComparisonWagePw(target) ?? 0,
    status: 'Rotation',
    attributes: {
      pace: attrs.pace,
      acceleration: attrs.acceleration,
      stamina: attrs.stamina,
      jumpingReach: attrs.jumpingReach,
      determination: attrs.determination,
      passing: attrs.passing,
      finishing: attrs.finishing,
      tackling: attrs.tackling,
      firstTouch: attrs.firstTouch,
      decisions: attrs.decisions,
      workRate: attrs.workRate,
      offTheBall: attrs.offTheBall,
      heading: attrs.heading,
      crossing: attrs.crossing,
      dribbling: attrs.dribbling,
      technique: attrs.technique,
      marking: attrs.marking,
      anticipation: attrs.anticipation,
      composure: attrs.composure,
      concentration: attrs.concentration,
      positioning: attrs.positioning,
      vision: attrs.vision,
      strength: attrs.strength,
      agility: attrs.agility,
      balance: attrs.balance,
      reflexes: attrs.reflexes,
      handling: attrs.handling,
      aerialReach: attrs.aerialReach,
    } as PlayerRecord['attributes'],
    ipRole: '',
    oopRole: '',
    notes: '',
  };
}

function buildProfile(
  input: PlayerRecord | RecruitmentTarget,
  currencySymbol: CurrencySymbol,
): HeadToHeadPlayerProfile {
  const position = resolveComparisonPosition(input, '--');
  const age = resolveComparisonAge(input.age);
  const wagePw = resolveComparisonWagePw(input);
  const wageLabel = wagePw !== null ? formatWeeklyWage(wagePw, currencySymbol) : '--';

  if (isPlayerRecord(input)) {
    const dual = evaluateDualPhaseRoles(input, 1);
    const abilityStr =
      isFiniteNumber(input.ability) && input.ability > 0 ? `${input.ability.toFixed(1)}★` : '--';
    return {
      id: input.id,
      name: input.name,
      position,
      age,
      source: 'squad',
      starsLabel: abilityStr,
      wagePw,
      wageLabel,
      minutes: isFiniteNumber(input.minutes) ? Math.max(0, Math.round(input.minutes)) : 0,
      bestIpRole: dual.bestInPossession?.name ?? (input.ipRole || null),
      bestIpFit: dual.bestInPossession?.fit ?? null,
      bestOopRole: dual.bestOutOfPossession?.name ?? (input.oopRole || null),
      bestOopFit: dual.bestOutOfPossession?.fit ?? null,
    };
  }

  const adapted = toRoleAdapter(input);
  const dual = evaluateDualPhaseRoles(adapted, 1);
  return {
    id: String(input.uid ?? input.name),
    name: input.name,
    position,
    age,
    source: 'shortlist',
    starsLabel: 'Scouted',
    wagePw,
    wageLabel,
    minutes: null,
    bestIpRole: dual.bestInPossession?.name ?? null,
    bestIpFit: dual.bestInPossession?.fit ?? null,
    bestOopRole: dual.bestOutOfPossession?.name ?? null,
    bestOopFit: dual.bestOutOfPossession?.fit ?? null,
  };
}

function buildRow(params: {
  key: string;
  label: string;
  group: 'Role & Profile' | 'Per-90 Output';
  leftVal: number | null;
  rightVal: number | null;
  format: (v: number) => string;
  minDelta?: number;
  lowerIsBetter?: boolean;
}): HeadToHeadMetricRow {
  const {
    key,
    label,
    group,
    leftVal,
    rightVal,
    format,
    minDelta = 0.01,
    lowerIsBetter = false,
  } = params;

  let edge: HeadToHeadSide = 'even';
  if (leftVal !== null && rightVal !== null) {
    const diff = lowerIsBetter ? rightVal - leftVal : leftVal - rightVal;
    if (diff >= minDelta) edge = 'left';
    else if (diff <= -minDelta) edge = 'right';
  }

  const hasNegative = (leftVal !== null && leftVal < 0) || (rightVal !== null && rightVal < 0);

  const scaleBarPct = (val: number | null): number => {
    if (val === null) return 0;
    if (hasNegative) {
      const minBound = Math.min(0, leftVal ?? 0, rightVal ?? 0);
      const maxBound = Math.max(0, leftVal ?? 0, rightVal ?? 0);
      const span = Math.max(0.01, maxBound - minBound);
      const normalized = (val - minBound) / span;
      return Math.max(8, Math.min(100, Math.round(8 + normalized * 92)));
    }
    const maxPos = Math.max(0.01, leftVal ?? 0, rightVal ?? 0);
    return Math.max(8, Math.min(100, Math.round((val / maxPos) * 100)));
  };

  return {
    key,
    label,
    group,
    leftValue: leftVal,
    rightValue: rightVal,
    leftFormatted: leftVal !== null ? format(leftVal) : '--',
    rightFormatted: rightVal !== null ? format(rightVal) : '--',
    lowerIsBetter,
    edge,
    leftBarPct: scaleBarPct(leftVal),
    rightBarPct: scaleBarPct(rightVal),
  };
}

function readPressuresPer90(p: PlayerRecord): number | null {
  if (isFiniteNumber(p.pressuresPer90) && p.pressuresPer90 >= 0) return p.pressuresPer90;
  if (isFiniteNumber(p.pressuresAttempted) && isFiniteNumber(p.minutes) && p.minutes > 0) {
    return (p.pressuresAttempted * 90) / p.minutes;
  }
  return null;
}

function readSavesPer90(p: PlayerRecord): number | null {
  if (isFiniteNumber(p.savesTotal) && isFiniteNumber(p.minutes) && p.minutes > 0) {
    return (p.savesTotal * 90) / p.minutes;
  }
  return null;
}

/**
 * Resolves a Compare Tray entry back to the full squad PlayerRecord when that
 * player belongs to the club (unlocking real per-90 output, stars, and roles),
 * or keeps the RecruitmentTarget for scouted shortlist players.
 */
export function resolveCompareTrayComparable(
  entry: RecruitmentTarget,
  auditPlayers: readonly PlayerRecord[],
): PlayerRecord | RecruitmentTarget {
  const byUid =
    typeof entry.uid === 'number' && entry.uid > 0
      ? auditPlayers.find((p) => p.uid === entry.uid)
      : undefined;
  if (byUid) return byUid;
  const byName = auditPlayers.find((p) => p.name.toLowerCase() === entry.name.toLowerCase());
  return byName ?? entry;
}

export function buildHeadToHeadComparison(
  leftInput: PlayerRecord | RecruitmentTarget,
  rightInput: PlayerRecord | RecruitmentTarget,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): HeadToHeadComparisonModel {
  const left = buildProfile(leftInput, currencySymbol);
  const right = buildProfile(rightInput, currencySymbol);
  const isLeftSquad = isPlayerRecord(leftInput);
  const isRightSquad = isPlayerRecord(rightInput);
  const mode: HeadToHeadComparisonModel['mode'] =
    isLeftSquad && isRightSquad
      ? 'squad_vs_squad'
      : isLeftSquad || isRightSquad
        ? 'squad_vs_shortlist'
        : 'shortlist_vs_shortlist';
  const isGoalkeeperMatchup =
    isGoalkeeperPosition(left.position) && isGoalkeeperPosition(right.position);

  const formatPct = (v: number): string => `${Math.round(v)}%`;
  const formatDec2 = (v: number): string => v.toFixed(2);
  const formatDec1 = (v: number): string => v.toFixed(1);

  const profileRows: HeadToHeadMetricRow[] = [
    buildRow({
      key: 'ipFit',
      label: 'In-Possession Fit',
      group: 'Role & Profile',
      leftVal: left.bestIpFit,
      rightVal: right.bestIpFit,
      format: formatPct,
      minDelta: 2,
    }),
    buildRow({
      key: 'oopFit',
      label: 'Out-of-Possession Fit',
      group: 'Role & Profile',
      leftVal: left.bestOopFit,
      rightVal: right.bestOopFit,
      format: formatPct,
      minDelta: 2,
    }),
    buildRow({
      key: 'age',
      label: 'Age (Younger Edge)',
      group: 'Role & Profile',
      leftVal: left.age,
      rightVal: right.age,
      format: (v) => `${Math.round(v)}y`,
      minDelta: 1,
      lowerIsBetter: true,
    }),
    buildRow({
      key: 'wage',
      label: 'Weekly Wage (Lower Edge)',
      group: 'Role & Profile',
      leftVal: left.wagePw,
      rightVal: right.wagePw,
      format: (v) => formatWeeklyWage(v, currencySymbol),
      minDelta: 50,
      lowerIsBetter: true,
    }),
  ];

  const leftHasMins = isLeftSquad && (left.minutes ?? 0) >= 90;
  const rightHasMins = isRightSquad && (right.minutes ?? 0) >= 90;
  const hasPer90Comparison = leftHasMins && rightHasMins;

  const outputRows: HeadToHeadMetricRow[] =
    isLeftSquad && isRightSquad
      ? (isGoalkeeperMatchup
          ? [
              buildRow({
                key: 'rating',
                label: 'Avg Rating',
                group: 'Per-90 Output',
                leftVal:
                  leftHasMins && isFiniteNumber(leftInput.rating) && leftInput.rating > 0
                    ? leftInput.rating
                    : null,
                rightVal:
                  rightHasMins && isFiniteNumber(rightInput.rating) && rightInput.rating > 0
                    ? rightInput.rating
                    : null,
                format: formatDec2,
                minDelta: 0.08,
              }),
              buildRow({
                key: 'savesPer90',
                label: 'Saves / 90',
                group: 'Per-90 Output',
                leftVal: leftHasMins ? readSavesPer90(leftInput) : null,
                rightVal: rightHasMins ? readSavesPer90(rightInput) : null,
                format: formatDec1,
                minDelta: 0.3,
              }),
              buildRow({
                key: 'xGPrevented',
                label: 'xG Prevented',
                group: 'Per-90 Output',
                leftVal:
                  leftHasMins && isFiniteNumber(leftInput.xGPrevented)
                    ? leftInput.xGPrevented
                    : null,
                rightVal:
                  rightHasMins && isFiniteNumber(rightInput.xGPrevented)
                    ? rightInput.xGPrevented
                    : null,
                format: (v: number) => formatSignedDecimal(v, 2),
                minDelta: 0.25,
              }),
            ]
          : [
              buildRow({
                key: 'xGPer90',
                label: 'xG / 90',
                group: 'Per-90 Output',
                leftVal:
                  leftHasMins && isFiniteNumber(leftInput.xGPer90) ? leftInput.xGPer90 : null,
                rightVal:
                  rightHasMins && isFiniteNumber(rightInput.xGPer90) ? rightInput.xGPer90 : null,
                format: formatDec2,
                minDelta: 0.04,
              }),
              buildRow({
                key: 'xAPer90',
                label: 'xA / 90',
                group: 'Per-90 Output',
                leftVal:
                  leftHasMins && isFiniteNumber(leftInput.xAPer90) ? leftInput.xAPer90 : null,
                rightVal:
                  rightHasMins && isFiniteNumber(rightInput.xAPer90) ? rightInput.xAPer90 : null,
                format: formatDec2,
                minDelta: 0.04,
              }),
              buildRow({
                key: 'prPassesPer90',
                label: 'Prog. Passes / 90',
                group: 'Per-90 Output',
                leftVal:
                  leftHasMins && isFiniteNumber(leftInput.prPassesPer90)
                    ? leftInput.prPassesPer90
                    : null,
                rightVal:
                  rightHasMins && isFiniteNumber(rightInput.prPassesPer90)
                    ? rightInput.prPassesPer90
                    : null,
                format: formatDec1,
                minDelta: 0.4,
              }),
              buildRow({
                key: 'pressuresPer90',
                label: 'Pressures / 90',
                group: 'Per-90 Output',
                leftVal: leftHasMins ? readPressuresPer90(leftInput) : null,
                rightVal: rightHasMins ? readPressuresPer90(rightInput) : null,
                format: formatDec1,
                minDelta: 1.0,
              }),
              buildRow({
                key: 'intPer90',
                label: 'Interceptions / 90',
                group: 'Per-90 Output',
                leftVal:
                  leftHasMins && isFiniteNumber(leftInput.intPer90) ? leftInput.intPer90 : null,
                rightVal:
                  rightHasMins && isFiniteNumber(rightInput.intPer90) ? rightInput.intPer90 : null,
                format: formatDec1,
                minDelta: 0.25,
              }),
              buildRow({
                key: 'rating',
                label: 'Avg Rating',
                group: 'Per-90 Output',
                leftVal:
                  leftHasMins && isFiniteNumber(leftInput.rating) && leftInput.rating > 0
                    ? leftInput.rating
                    : null,
                rightVal:
                  rightHasMins && isFiniteNumber(rightInput.rating) && rightInput.rating > 0
                    ? rightInput.rating
                    : null,
                format: formatDec2,
                minDelta: 0.08,
              }),
            ]
        ).filter((r) => r.leftValue !== null || r.rightValue !== null)
      : [];

  // Build automatic "Who has the edge" callouts
  const edges: HeadToHeadEdgeCallout[] = [];

  if (left.bestIpFit !== null && right.bestIpFit !== null) {
    const leftAvg = ((left.bestIpFit ?? 0) + (left.bestOopFit ?? left.bestIpFit ?? 0)) / 2;
    const rightAvg = ((right.bestIpFit ?? 0) + (right.bestOopFit ?? right.bestIpFit ?? 0)) / 2;
    const diff = Math.round(leftAvg - rightAvg);
    if (Math.abs(diff) >= 2) {
      const winner: HeadToHeadSide = diff > 0 ? 'left' : 'right';
      const winnerProfile = winner === 'left' ? left : right;
      edges.push({
        category: 'Tactical Role Fit',
        winner,
        winnerName: winnerProfile.name,
        detail: `${winnerProfile.name} holds a +${Math.abs(diff)}% dual-phase fit edge (${winnerProfile.bestIpRole || winnerProfile.position} ${winnerProfile.bestIpFit ?? '--'}% IP).`,
      });
    } else {
      edges.push({
        category: 'Tactical Role Fit',
        winner: 'even',
        winnerName: 'Level',
        detail: `Both players post virtually identical dual-phase role fit (${Math.round(leftAvg)}% vs ${Math.round(rightAvg)}%).`,
      });
    }
  }

  if (hasPer90Comparison && isLeftSquad && isRightSquad) {
    if (isGoalkeeperMatchup) {
      const lXgp = isFiniteNumber(leftInput.xGPrevented) ? leftInput.xGPrevented : null;
      const rXgp = isFiniteNumber(rightInput.xGPrevented) ? rightInput.xGPrevented : null;
      if (lXgp !== null && rXgp !== null && Math.abs(lXgp - rXgp) >= 0.35) {
        const winner: HeadToHeadSide = lXgp > rXgp ? 'left' : 'right';
        const winnerName = winner === 'left' ? left.name : right.name;
        edges.push({
          category: 'Shot Stopping',
          winner,
          winnerName,
          detail: `${winnerName} leads xG prevented (${formatSignedDecimal(lXgp, 2)} vs ${formatSignedDecimal(rXgp, 2)}).`,
        });
      }
    } else {
      const leftThreat = (leftInput.xGPer90 || 0) + (leftInput.xAPer90 || 0);
      const rightThreat = (rightInput.xGPer90 || 0) + (rightInput.xAPer90 || 0);
      const threatDiff = Number((leftThreat - rightThreat).toFixed(2));
      if (Math.abs(threatDiff) >= 0.06) {
        const winner: HeadToHeadSide = threatDiff > 0 ? 'left' : 'right';
        const winnerName = winner === 'left' ? left.name : right.name;
        edges.push({
          category: 'Attacking Output',
          winner,
          winnerName,
          detail: `${winnerName} generates +${Math.abs(threatDiff).toFixed(2)} more xG+xA per 90 (${leftThreat.toFixed(2)} vs ${rightThreat.toFixed(2)}).`,
        });
      }

      const lp = readPressuresPer90(leftInput);
      const rp = readPressuresPer90(rightInput);
      if (lp !== null && rp !== null && Math.abs(lp - rp) >= 1.5) {
        const winner: HeadToHeadSide = lp > rp ? 'left' : 'right';
        const winnerName = winner === 'left' ? left.name : right.name;
        edges.push({
          category: 'Pressing Volume',
          winner,
          winnerName,
          detail: `${winnerName} leads pressing intensity by +${Math.abs(lp - rp).toFixed(1)} pressures/90 (${lp.toFixed(1)} vs ${rp.toFixed(1)}).`,
        });
      }
    }
  }

  if (
    left.wagePw !== null &&
    right.wagePw !== null &&
    Math.abs(left.wagePw - right.wagePw) >= 100
  ) {
    const cheaper: HeadToHeadSide = left.wagePw < right.wagePw ? 'left' : 'right';
    const cheaperProfile = cheaper === 'left' ? left : right;
    const saving = Math.abs(left.wagePw - right.wagePw);
    edges.push({
      category: 'Wage Efficiency',
      winner: cheaper,
      winnerName: cheaperProfile.name,
      detail: `${cheaperProfile.name} costs ${formatWeeklyWage(saving, currencySymbol)} less (${left.wageLabel} vs ${right.wageLabel}).`,
    });
  } else if (left.age !== null && right.age !== null && Math.abs(left.age - right.age) >= 2) {
    const younger: HeadToHeadSide = left.age < right.age ? 'left' : 'right';
    const youngerProfile = younger === 'left' ? left : right;
    edges.push({
      category: 'Age & Headroom',
      winner: younger,
      winnerName: youngerProfile.name,
      detail: `${youngerProfile.name} is ${Math.abs(left.age - right.age)} years younger (${left.age} vs ${right.age}).`,
    });
  }

  let leftWins = 0;
  let rightWins = 0;
  for (const r of [...profileRows, ...outputRows]) {
    if (r.edge === 'left') leftWins += 1;
    else if (r.edge === 'right') rightWins += 1;
  }

  const verdict =
    leftWins > rightWins
      ? `${left.name} edges this matchup (${leftWins}–${rightWins} across measured categories).`
      : rightWins > leftWins
        ? `${right.name} edges this matchup (${rightWins}–${leftWins} across measured categories).`
        : `${left.name} and ${right.name} are closely matched (${leftWins}–${rightWins}) — pick by tactical role need.`;

  return {
    left,
    right,
    mode,
    isGoalkeeperMatchup,
    profileRows,
    outputRows,
    hasPer90Comparison,
    edges,
    verdict,
  };
}

export function buildHeadToHeadAnalystPrompt(model: HeadToHeadComparisonModel): string {
  const { left, right, edges, verdict } = model;
  const edgeBullets = edges.map((e) => `${e.category}: ${e.detail}`).join(' | ');
  return [
    `Compare ${left.name} (${left.position}, age ${left.age ?? '--'}, ${left.wageLabel}, best IP ${left.bestIpRole ?? '--'} ${left.bestIpFit ?? '--'}% / OOP ${left.bestOopRole ?? '--'} ${left.bestOopFit ?? '--'}%)`,
    `vs ${right.name} (${right.position}, age ${right.age ?? '--'}, ${right.wageLabel}, best IP ${right.bestIpRole ?? '--'} ${right.bestIpFit ?? '--'}% / OOP ${right.bestOopRole ?? '--'} ${right.bestOopFit ?? '--'}%).`,
    `Head-to-head summary: ${verdict}`,
    edgeBullets ? `Key edges: ${edgeBullets}` : '',
    'Who should start in our FM27 In-Possession and Out-of-Possession setup, and when does the other player make more tactical sense?',
  ]
    .filter(Boolean)
    .join(' ');
}
