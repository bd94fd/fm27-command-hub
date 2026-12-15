/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selector for Role-Personalised Player Charts (R136).
 * Frames Player Detail -> Engine & Charts around the player's actual position
 * group and active IP/OOP roles using real decoded match output (with an
 * honest attribute fallback under 90 minutes). Zero fake data, zero raw CA/PA.
 */

import type { PlayerRecord } from '../types/fm27';
import type { DivisionBenchmarks } from '../types/fmSave';
import {
  buildPlayerOutputPizzaModel,
  classifyOutputPositionGroup,
  type OutputPizzaSlice,
  type OutputPositionGroup,
} from './playerOutputPizza';

export interface PlayerRoleChartProfile {
  readonly mode: 'match_output' | 'attributes_fallback';
  readonly positionGroup: OutputPositionGroup;
  readonly roleLabel: string;
  readonly keySliceKeys: readonly string[];
  readonly headline: string;
  readonly strengths: readonly string[];
  readonly watchOut: string | null;
}

/**
 * Selects the 3-4 output pizza slices that matter most for a player's
 * position group and active IP/OOP role.
 */
export function resolveRoleKeySliceKeys(
  positionGroup: OutputPositionGroup,
  ipRole: string,
  oopRole: string,
): readonly string[] {
  const combined = `${ipRole} ${oopRole}`.toLowerCase();

  if (positionGroup === 'GK') {
    return ['xGPreventedPer90', 'savesPer90', 'rating', 'prPassesPer90'];
  }
  if (positionGroup === 'FWD') {
    if (combined.includes('press')) {
      return ['xGPer90', 'goalsPer90', 'pressuresPer90', 'rating'];
    }
    if (
      combined.includes('inside') ||
      combined.includes('winger') ||
      combined.includes('creator')
    ) {
      return ['xGPer90', 'xAPer90', 'drbPer90', 'rating'];
    }
    return ['xGPer90', 'goalsPer90', 'xAPer90', 'rating'];
  }
  if (positionGroup === 'DEF') {
    if (combined.includes('wing-back') || combined.includes('full-back')) {
      return ['tckPct', 'intPer90', 'xAPer90', 'pressuresPer90'];
    }
    return ['tckPct', 'intPer90', 'prPassesPer90', 'rating'];
  }
  // MID
  if (
    combined.includes('playmaker') ||
    combined.includes('channel') ||
    combined.includes('attacking')
  ) {
    return ['xAPer90', 'prPassesPer90', 'drbPer90', 'rating'];
  }
  return ['prPassesPer90', 'pressuresPer90', 'intPer90', 'tckPct'];
}

function topAttributeLabels(player: PlayerRecord, positionGroup: OutputPositionGroup): string[] {
  const a = player.attributes;
  const pairs: Array<{ label: string; value: number }> =
    positionGroup === 'GK'
      ? [
          { label: 'Reflexes', value: a.reflexes ?? 0 },
          { label: 'Handling', value: a.handling ?? 0 },
          { label: 'Aerial Reach', value: a.aerialReach ?? 0 },
          { label: 'One on Ones', value: a.oneOnOnes ?? 0 },
        ]
      : positionGroup === 'FWD'
        ? [
            { label: 'Finishing', value: a.finishing ?? 0 },
            { label: 'Off The Ball', value: a.offTheBall ?? 0 },
            { label: 'Pace', value: a.pace ?? 0 },
            { label: 'First Touch', value: a.firstTouch ?? 0 },
          ]
        : positionGroup === 'DEF'
          ? [
              { label: 'Tackling', value: a.tackling ?? 0 },
              { label: 'Positioning', value: a.positioning ?? 0 },
              { label: 'Jumping Reach', value: a.jumpingReach ?? 0 },
              { label: 'Pace', value: a.pace ?? 0 },
            ]
          : [
              { label: 'Passing', value: a.passing ?? 0 },
              { label: 'Decisions', value: a.decisions ?? 0 },
              { label: 'Work Rate', value: a.workRate ?? 0 },
              { label: 'Stamina', value: a.stamina ?? 0 },
            ];

  return pairs
    .filter((p) => p.value > 0)
    .sort((x, y) => y.value - x.value)
    .slice(0, 2)
    .map((p) => `${p.label} (${p.value}/20)`);
}

/**
 * Builds a plain-English, role-framed verdict and key slice highlight set
 * for Player Detail -> Engine & Charts.
 */
export function buildPlayerRoleChartProfile(
  player: PlayerRecord,
  squadPlayers: readonly PlayerRecord[],
  divisionBenchmarks: DivisionBenchmarks | null,
  ipRole: string,
  oopRole: string,
): PlayerRoleChartProfile {
  const positionGroup = classifyOutputPositionGroup(player.position);
  const cleanIp = ipRole.trim() || player.ipRole || player.position;
  const cleanOop = oopRole.trim() || player.oopRole || '';
  const roleLabel = cleanOop && cleanOop !== cleanIp ? `${cleanIp} / ${cleanOop}` : cleanIp;
  const keySliceKeys = resolveRoleKeySliceKeys(positionGroup, cleanIp, cleanOop);

  const outputModel = buildPlayerOutputPizzaModel(
    player,
    squadPlayers,
    divisionBenchmarks,
    'position_group',
  );

  if (!outputModel.hasEnoughMinutes) {
    const attrStrengths = topAttributeLabels(player, positionGroup);
    return {
      mode: 'attributes_fallback',
      positionGroup,
      roleLabel,
      keySliceKeys,
      headline: `Under 90 mins played — judging ${cleanIp} profile on decoded attributes for now.`,
      strengths:
        attrStrengths.length > 0 ? [`Key ${cleanIp} attributes: ${attrStrengths.join(' & ')}`] : [],
      watchOut:
        'Play 90+ competitive minutes to unlock live per-90 percentile rankings against teammates.',
    };
  }

  const keySet = new Set(keySliceKeys);
  const scoredKeySlices: OutputPizzaSlice[] = outputModel.slices.filter(
    (s) => keySet.has(s.key) && typeof s.percentile === 'number',
  );
  const scoredAll = outputModel.slices.filter((s) => typeof s.percentile === 'number');
  const pool = scoredKeySlices.length >= 2 ? scoredKeySlices : scoredAll;

  const sortedHigh = [...pool].sort((a, b) => (b.percentile ?? 0) - (a.percentile ?? 0));
  const topTwo = sortedHigh.filter((s) => (s.percentile ?? 0) >= 65).slice(0, 2);
  const weakest = [...pool]
    .sort((a, b) => (a.percentile ?? 100) - (b.percentile ?? 100))
    .find((s) => (s.percentile ?? 100) <= 40);

  const strengths = topTwo.map((s) => `${s.label} (${s.formattedValue} · ${s.percentile}th pct)`);

  const headline =
    topTwo.length > 0
      ? `For a ${cleanIp}, stands out for ${topTwo.map((s) => s.label).join(' & ')} (${outputModel.cohortLabel}).`
      : `Steady ${cleanIp} output across key role metrics (${outputModel.cohortLabel}).`;

  const watchOut = weakest
    ? `Watch-out for ${cleanIp}: ${weakest.label} (${weakest.formattedValue} · ${weakest.percentile}th pct) lags peers.`
    : null;

  return {
    mode: 'match_output',
    positionGroup,
    roleLabel,
    keySliceKeys,
    headline,
    strengths,
    watchOut,
  };
}
