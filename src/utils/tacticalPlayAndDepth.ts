/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared selectors for R107:
 *  1. "Play vs Instructions" check — compares actual competitive match numbers
 *     against decoded FM27 team instructions.
 *  2. 3-tier Squad Depth verdicts — First Choice / Backup / Development per
 *     position using relative stars and age only (zero raw CA/PA).
 *
 * Consumed identically by UI panels (Tactics & Squad) and the AI Analyst.
 */

import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { LastMatchTacticBlueprint } from '../types/fmSave';
import { type CanonicalFmPositionCode, parseFmPositions } from './fmPositionParser';
import { classifyMatchEntryBucket } from './matchScopeHelpers';
import { buildSquadPressingLeaderboard } from './pressingAndPositionInsights';
import { formatStarRating } from './formatting';
import { FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS } from './fm27TeamInstructionCatalog';
import { isAgeAtMost, readValidAge } from './ageValidity';
import { isActiveClubPlayer } from './loanSemantics';

function catalogOptions(groupId: string): readonly string[] {
  const group = FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS.find((g) => g.id === groupId);
  return group ? group.options : [];
}

function normInstr(value: string): string {
  return value.trim().toLowerCase();
}

const CANONICAL_SHORT_PASSING_SET = new Set(
  catalogOptions('passing-directness')
    .filter((opt) => /shorter/i.test(opt))
    .map(normInstr),
);
const CANONICAL_DIRECT_PASSING_SET = new Set(
  catalogOptions('passing-directness')
    .filter((opt) => /direct/i.test(opt))
    .map(normInstr),
);
const CANONICAL_SHORT_BUILDUP_IP_SET = new Set([
  ...CANONICAL_SHORT_PASSING_SET,
  ...catalogOptions('build-up')
    .filter((opt) => /play through press/i.test(opt))
    .map(normInstr),
  ...catalogOptions('patience')
    .filter((opt) => /work ball into box/i.test(opt))
    .map(normInstr),
]);
const CANONICAL_DIRECT_IP_SET = new Set([
  ...CANONICAL_DIRECT_PASSING_SET,
  ...catalogOptions('pass-reception')
    .filter((opt) => /pass into space/i.test(opt))
    .map(normInstr),
]);
const CANONICAL_HIGH_TRIGGER_PRESS_SET = new Set(
  catalogOptions('trigger-press')
    .filter((opt) => /more often/i.test(opt))
    .map(normInstr),
);
const CANONICAL_LOW_TRIGGER_PRESS_SET = new Set(
  catalogOptions('trigger-press')
    .filter((opt) => /less often/i.test(opt))
    .map(normInstr),
);
const CANONICAL_HIGH_PRESS_OOP_SET = new Set([
  ...CANONICAL_HIGH_TRIGGER_PRESS_SET,
  ...catalogOptions('line-of-engagement')
    .filter((opt) => /high press/i.test(opt))
    .map(normInstr),
]);
const CANONICAL_LOW_PRESS_OOP_SET = new Set([
  ...CANONICAL_LOW_TRIGGER_PRESS_SET,
  ...catalogOptions('line-of-engagement')
    .filter((opt) => /low block/i.test(opt))
    .map(normInstr),
]);
const CANONICAL_HIGH_PRESS_TRANSITION_SET = new Set(
  catalogOptions('defensive-transition')
    .filter((opt) => /counter-press/i.test(opt))
    .map(normInstr),
);
const CANONICAL_LOW_PRESS_TRANSITION_SET = new Set(
  catalogOptions('defensive-transition')
    .filter((opt) => /regroup/i.test(opt))
    .map(normInstr),
);

export type InstructionCheckStatus = 'aligned' | 'drifting' | 'mismatch';

export interface PlayVsInstructionCheck {
  id: 'possession' | 'attack' | 'defence' | 'balance' | 'pressing';
  title: string;
  instructionLabel: string;
  observedLabel: string;
  status: InstructionCheckStatus;
  verdict: string;
}

export interface PlayVsInstructionsReport {
  hasEnoughData: boolean;
  sampleSize: number;
  tacticName: string;
  avgPossession: number | null;
  avgPassCompletion: number | null;
  avgXgFor: number | null;
  avgXgAgainst: number | null;
  avgShotsFor: number | null;
  avgShotsAgainst: number | null;
  overallStatus: InstructionCheckStatus | 'insufficient_sample';
  headline: string;
  checks: PlayVsInstructionCheck[];
}

export type DepthTierVerdict = 'strong' | 'no_youth' | 'thin_backup' | 'gap';

export interface DepthTierSlot {
  playerId: string;
  name: string;
  age: number;
  ability: number;
  potential: number;
  position: string;
}

export interface ThreeTierPositionDepthRow {
  code: 'GK' | 'RB' | 'CB' | 'LB' | 'DM' | 'CM' | 'AMW' | 'ST';
  label: string;
  targetStarters: number;
  firstChoice: DepthTierSlot | null;
  backup: DepthTierSlot | null;
  development: DepthTierSlot | null;
  totalOptions: number;
  verdict: DepthTierVerdict;
  verdictLabel: string;
  explanation: string;
}

export interface ThreeTierSquadDepthSummary {
  rows: ThreeTierPositionDepthRow[];
  gapCount: number;
  thinCount: number;
  strongCount: number;
  headline: string;
}

function parseShotCount(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string' || !raw) return null;
  const match = raw.match(/\d+/);
  if (!match) return null;
  const parsed = Number.parseInt(match[0], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function meanOf(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return valid.reduce((sum, v) => sum + v, 0) / valid.length;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function buildPlayVsInstructionsReport(
  matches: MatchLogEntry[],
  tactic: LastMatchTacticBlueprint | null | undefined,
  players?: PlayerRecord[],
): PlayVsInstructionsReport {
  const competitive = matches.filter((m) => classifyMatchEntryBucket(m, matches) !== 'friendly');
  const tacticName = tactic?.tacticName || tactic?.inPossessionFormation || 'Active Tactic';

  const avgPossession = meanOf(competitive.map((m) => m.possession));
  const avgPassCompletion = meanOf(competitive.map((m) => m.passCompletion));
  const avgXgFor = meanOf(competitive.map((m) => m.xGFor));
  const avgXgAgainst = meanOf(competitive.map((m) => m.xGAgainst));
  const avgShotsFor = meanOf(competitive.map((m) => parseShotCount(m.shotsFor)));
  const avgShotsAgainst = meanOf(competitive.map((m) => parseShotCount(m.shotsAgainst)));

  if (competitive.length < 3) {
    return {
      hasEnoughData: false,
      sampleSize: competitive.length,
      tacticName,
      avgPossession: avgPossession !== null ? round1(avgPossession) : null,
      avgPassCompletion: avgPassCompletion !== null ? round1(avgPassCompletion) : null,
      avgXgFor: avgXgFor !== null ? round2(avgXgFor) : null,
      avgXgAgainst: avgXgAgainst !== null ? round2(avgXgAgainst) : null,
      avgShotsFor: avgShotsFor !== null ? round1(avgShotsFor) : null,
      avgShotsAgainst: avgShotsAgainst !== null ? round1(avgShotsAgainst) : null,
      overallStatus: 'insufficient_sample',
      headline: `Play at least 3 competitive matches to compare your match numbers against ${tacticName} instructions (${competitive.length}/3 logged).`,
      checks: [],
    };
  }

  const ti = tactic?.teamInstructions;
  const mentality = (tactic?.mentality || ti?.mentality || 'Balanced').trim();
  const passing = (ti?.passingDirectness || '').trim();
  const pressing = (ti?.pressingIntensity || '').trim();
  const ipList = ti?.inPossession || [];
  const transList = ti?.inTransition || [];
  const oopList = ti?.outOfPossession || [];

  const passingNorm = normInstr(passing);
  const pressingNorm = normInstr(pressing);

  const isShortControl =
    CANONICAL_SHORT_PASSING_SET.has(passingNorm) ||
    /short|patient/i.test(passing) ||
    ipList.some((x) => {
      const n = normInstr(x);
      return (
        CANONICAL_SHORT_BUILDUP_IP_SET.has(n) || /short|work ball|play out of defen[cs]e/i.test(x)
      );
    });
  const isDirect =
    CANONICAL_DIRECT_PASSING_SET.has(passingNorm) ||
    /direct|long/i.test(passing) ||
    ipList.some(
      (x) => CANONICAL_DIRECT_IP_SET.has(normInstr(x)) || /direct|pass into space/i.test(x),
    );
  const isAttackingMentality = /attacking|positive|very attacking/i.test(mentality);
  const isCautiousMentality = /cautious|defensive|very defensive/i.test(mentality);
  const isLowPress =
    CANONICAL_LOW_TRIGGER_PRESS_SET.has(pressingNorm) ||
    /^(?:much\s+)?less often$|\blow block\b/i.test(pressing) ||
    oopList.some((x) => {
      const n = normInstr(x);
      return (
        CANONICAL_LOW_PRESS_OOP_SET.has(n) ||
        CANONICAL_LOW_PRESS_TRANSITION_SET.has(n) ||
        /less often|regroup|low block/i.test(x)
      );
    }) ||
    transList.some((x) => CANONICAL_LOW_PRESS_TRANSITION_SET.has(normInstr(x)));
  const isHighPress =
    CANONICAL_HIGH_TRIGGER_PRESS_SET.has(pressingNorm) ||
    /^(?:much\s+)?more often$|\bhigh(?:\s+press)?\b/i.test(pressing) ||
    oopList.some((x) => {
      const n = normInstr(x);
      return (
        CANONICAL_HIGH_PRESS_OOP_SET.has(n) ||
        CANONICAL_HIGH_PRESS_TRANSITION_SET.has(n) ||
        /counter-press|high press|(?:^|\s)(?:much\s+)?more often$/i.test(x)
      );
    }) ||
    transList.some((x) => CANONICAL_HIGH_PRESS_TRANSITION_SET.has(normInstr(x)));

  const checks: PlayVsInstructionCheck[] = [];

  // 1. Possession & Passing execution
  if (avgPossession !== null || avgPassCompletion !== null) {
    const instrLabel = passing
      ? `${passing} passing`
      : isShortControl
        ? 'Control / Short build-up'
        : isDirect
          ? 'Direct progression'
          : `${mentality} build-up`;
    const obsParts: string[] = [];
    if (avgPossession !== null) obsParts.push(`${round1(avgPossession)}% poss`);
    if (avgPassCompletion !== null) obsParts.push(`${round1(avgPassCompletion)}% pass`);
    const observedLabel = obsParts.join(' · ');

    let status: InstructionCheckStatus = 'aligned';
    let verdict = 'Ball retention matches your tactical instructions.';
    if (isShortControl) {
      if (
        (avgPossession !== null && avgPossession < 46) ||
        (avgPassCompletion !== null && avgPassCompletion < 77)
      ) {
        status = 'mismatch';
        verdict =
          'You asked for shorter control, but possession/passing accuracy are low — tempo may be too high or midfield support too far apart.';
      } else if (
        (avgPossession !== null && avgPossession < 51) ||
        (avgPassCompletion !== null && avgPassCompletion < 81)
      ) {
        status = 'drifting';
        verdict =
          'Control plan is slightly under-delivering — add a closer passing option in build-up.';
      } else {
        verdict =
          'Strong ball retention and passing accuracy — the team is executing your control plan.';
      }
    } else if (isDirect) {
      if (avgPossession !== null && avgPossession > 58 && (avgShotsFor ?? 12) < 10) {
        status = 'drifting';
        verdict =
          'Direct passing is set, yet you are holding sterile possession without vertical shots.';
      } else {
        verdict =
          'Direct profile looks healthy — vertical progression without forcing sterile possession.';
      }
    } else if (avgPossession !== null && avgPossession < 42 && isAttackingMentality) {
      status = 'mismatch';
      verdict = `${mentality} mentality is set, but you are averaging only ${round1(avgPossession)}% possession — turnovers are handing control away.`;
    }

    checks.push({
      id: 'possession',
      title: 'Ball Retention & Passing',
      instructionLabel: instrLabel,
      observedLabel,
      status,
      verdict,
    });
  }

  // 2. Attacking Threat vs Mentality
  if (avgXgFor !== null || avgShotsFor !== null) {
    const obsParts: string[] = [];
    if (avgXgFor !== null) obsParts.push(`${round2(avgXgFor)} xG/m`);
    if (avgShotsFor !== null) obsParts.push(`${round1(avgShotsFor)} shots/m`);
    const observedLabel = obsParts.join(' · ');

    let status: InstructionCheckStatus = 'aligned';
    let verdict = 'Chance creation aligns with your mentality.';
    if (isAttackingMentality) {
      if ((avgXgFor !== null && avgXgFor < 1.1) || (avgShotsFor !== null && avgShotsFor < 9)) {
        status = 'mismatch';
        verdict = `${mentality} mentality expects front-foot threat, but you are creating under 1.10 xG/match — check striker service and box runners.`;
      } else if (avgXgFor !== null && avgXgFor < 1.45) {
        status = 'drifting';
        verdict =
          'Attacking intent is producing moderate xG — sharper final-third roles could lift chance quality.';
      } else {
        verdict = `Front-foot ${mentality} setup is generating strong chances (${observedLabel}).`;
      }
    } else if (isCautiousMentality) {
      if (avgXgFor !== null && avgXgFor >= 1.1) {
        verdict = 'Cautious shape is still carving out reliable counter-attacking chances.';
      } else if (avgXgFor !== null && avgXgFor < 0.75) {
        status = 'drifting';
        verdict =
          'Cautious shape is starving the attack of transition outlets — add a runner on the break.';
      }
    } else if (avgXgFor !== null && avgXgFor < 0.95) {
      status = 'drifting';
      verdict = 'Balanced setup is slightly blunt in the final third — review chance creation.';
    }

    checks.push({
      id: 'attack',
      title: 'Attacking Threat',
      instructionLabel: `${mentality} mentality`,
      observedLabel,
      status,
      verdict,
    });
  }

  // 3. Out-of-Possession Control & Press
  if (avgXgAgainst !== null || avgShotsAgainst !== null) {
    const instrLabel = pressing
      ? `${pressing} press`
      : isHighPress
        ? 'High press / Counter-press'
        : `${mentality} out-of-possession`;
    const obsParts: string[] = [];
    if (avgXgAgainst !== null) obsParts.push(`${round2(avgXgAgainst)} xGA/m`);
    if (avgShotsAgainst !== null) obsParts.push(`${round1(avgShotsAgainst)} shots ag./m`);
    const observedLabel = obsParts.join(' · ');

    let status: InstructionCheckStatus = 'aligned';
    let verdict = 'Defensive numbers are holding up well.';
    if (isHighPress) {
      if (
        (avgXgAgainst !== null && avgXgAgainst > 1.5) ||
        (avgShotsAgainst !== null && avgShotsAgainst > 13)
      ) {
        status = 'mismatch';
        verdict =
          'High press is being bypassed — opponents are finding high-value chances behind your line. Drop line or tighten Rest Defence.';
      } else if (avgXgAgainst !== null && avgXgAgainst > 1.2) {
        status = 'drifting';
        verdict =
          'Press is active but conceding slightly too much xGA — watch space behind full-backs.';
      } else {
        verdict = 'High press is smothering opponents effectively and keeping xGA low.';
      }
    } else if (avgXgAgainst !== null && avgXgAgainst > 1.55) {
      status = 'mismatch';
      verdict = `Conceding ${round2(avgXgAgainst)} xGA/match — defensive block is leaking big chances.`;
    } else if (avgXgAgainst !== null && avgXgAgainst > 1.25) {
      status = 'drifting';
      verdict = 'Defensive numbers are a touch open — tighten central protection.';
    }

    checks.push({
      id: 'defence',
      title: 'Out-of-Possession Control',
      instructionLabel: instrLabel,
      observedLabel,
      status,
      verdict,
    });
  }

  // 4. Net xG Balance
  if (avgXgFor !== null && avgXgAgainst !== null) {
    const netXg = round2(avgXgFor - avgXgAgainst);
    const sign = netXg >= 0 ? '+' : '';
    let status: InstructionCheckStatus = 'aligned';
    let verdict = `Positive net xG (${sign}${netXg}/match) shows your system is winning the territorial battle.`;
    if (netXg < -0.25) {
      status = 'mismatch';
      verdict = `Negative net xG (${netXg}/match) across ${competitive.length} competitive matches — the system is consistently out-chanced.`;
    } else if (netXg < 0.05) {
      status = 'drifting';
      verdict = `Margins are razor-thin (${sign}${netXg} net xG/match) — matches are swinging on finishing luck.`;
    }
    checks.push({
      id: 'balance',
      title: 'Net xG Balance',
      instructionLabel: tacticName,
      observedLabel: `${sign}${netXg} net xG/m`,
      status,
      verdict,
    });
  }

  // 5. Pressing Execution vs Out-of-Possession Trigger Press (R113 — fmsave 0.16.0)
  if (Array.isArray(players) && players.length > 0) {
    const pressingBoard = buildSquadPressingLeaderboard(players, 5);
    if (pressingBoard.totalPlayersWithData >= 3 && pressingBoard.teamAvgPressuresPer90 !== null) {
      const avgP90 = pressingBoard.teamAvgPressuresPer90;
      const winPct = pressingBoard.teamAvgSuccessPct;
      const topLabel = pressingBoard.topPresser
        ? ` · led by ${pressingBoard.topPresser.name} (${pressingBoard.topPresser.pressuresPer90.toFixed(1)}/90)`
        : '';
      const obsLabel = `${avgP90.toFixed(1)}/90 avg${winPct !== null ? ` · ${winPct}% won` : ''}`;
      const instrLabel = pressing
        ? `${pressing} press`
        : isHighPress
          ? 'High / Counter-press'
          : isLowPress
            ? 'Compact / Low press'
            : 'Standard trigger press';

      let status: InstructionCheckStatus = 'aligned';
      let verdict = `Outfield pressing volume (${avgP90.toFixed(1)}/90) aligns with your out-of-possession setup${topLabel}.`;

      if (isHighPress) {
        if (avgP90 < 2.2) {
          status = 'mismatch';
          verdict = `You asked for a high press, but outfielders average only ${avgP90.toFixed(1)} pressures/90 — raise line of engagement or check front-line Work Rate${topLabel}.`;
        } else if (winPct !== null && winPct < 20) {
          status = 'drifting';
          verdict = `High press is active (${avgP90.toFixed(1)}/90) but only winning ${winPct}% of pressures — players may be chasing individually without compact cover${topLabel}.`;
        } else {
          verdict = `High press is showing up in the numbers (${obsLabel})${topLabel}.`;
        }
      } else if (isLowPress && avgP90 > 6.5) {
        status = 'drifting';
        verdict = `You set a conservative press, yet outfielders are chasing ${avgP90.toFixed(1)}/90 — check individual Tackle Harder / Press More instructions${topLabel}.`;
      } else if (winPct !== null && winPct < 18) {
        status = 'drifting';
        verdict = `Press win rate is low (${winPct}%) — tighten horizontal compactness so pressing traps have support${topLabel}.`;
      }

      checks.push({
        id: 'pressing',
        title: 'Pressing Execution',
        instructionLabel: instrLabel,
        observedLabel: obsLabel,
        status,
        verdict,
      });
    }
  }

  const mismatchCount = checks.filter((c) => c.status === 'mismatch').length;
  const driftingCount = checks.filter((c) => c.status === 'drifting').length;
  const overallStatus: InstructionCheckStatus =
    mismatchCount > 0 ? 'mismatch' : driftingCount > 0 ? 'drifting' : 'aligned';

  const headline =
    mismatchCount > 0
      ? `${mismatchCount} tactical mismatch${mismatchCount === 1 ? '' : 'es'} detected across ${competitive.length} competitive matches — review instructions below.`
      : driftingCount > 0
        ? `Mostly aligned across ${competitive.length} competitive matches, with ${driftingCount} area${driftingCount === 1 ? '' : 's'} drifting.`
        : `On-pitch numbers match your ${tacticName} instructions across ${competitive.length} competitive matches.`;

  return {
    hasEnoughData: true,
    sampleSize: competitive.length,
    tacticName,
    avgPossession: avgPossession !== null ? round1(avgPossession) : null,
    avgPassCompletion: avgPassCompletion !== null ? round1(avgPassCompletion) : null,
    avgXgFor: avgXgFor !== null ? round2(avgXgFor) : null,
    avgXgAgainst: avgXgAgainst !== null ? round2(avgXgAgainst) : null,
    avgShotsFor: avgShotsFor !== null ? round1(avgShotsFor) : null,
    avgShotsAgainst: avgShotsAgainst !== null ? round1(avgShotsAgainst) : null,
    overallStatus,
    headline,
    checks,
  };
}

interface PositionBucketDef {
  code: ThreeTierPositionDepthRow['code'];
  label: string;
  targetStarters: number;
  codes: readonly CanonicalFmPositionCode[];
}

const POSITION_BUCKETS: readonly PositionBucketDef[] = [
  { code: 'GK', label: 'Goalkeeper', targetStarters: 1, codes: ['GK'] },
  { code: 'RB', label: 'Right-Back / RWB', targetStarters: 1, codes: ['DR', 'WBR'] },
  { code: 'CB', label: 'Centre-Back', targetStarters: 2, codes: ['DC'] },
  { code: 'LB', label: 'Left-Back / LWB', targetStarters: 1, codes: ['DL', 'WBL'] },
  { code: 'DM', label: 'Defensive Midfield', targetStarters: 1, codes: ['DM'] },
  { code: 'CM', label: 'Central Midfield', targetStarters: 2, codes: ['MC'] },
  {
    code: 'AMW',
    label: 'Attacking Mid / Wingers',
    targetStarters: 2,
    codes: ['AMC', 'AML', 'AMR', 'ML', 'MR'],
  },
  { code: 'ST', label: 'Striker', targetStarters: 1, codes: ['ST'] },
];

const POSITION_CODE_TO_BUCKET = new Map<CanonicalFmPositionCode, PositionBucketDef['code']>(
  POSITION_BUCKETS.flatMap((def) => def.codes.map((code) => [code, def.code] as const)),
);

function toDepthSlot(p: PlayerRecord): DepthTierSlot {
  return {
    playerId: p.id,
    name: p.name,
    age: p.age,
    ability: p.ability,
    potential: p.potential,
    position: p.position,
  };
}

function classifyPlayerBucket(player: PlayerRecord): ThreeTierPositionDepthRow['code'] | null {
  const parsedCodes = parseFmPositions(player.position);
  for (const code of parsedCodes) {
    const bucket = POSITION_CODE_TO_BUCKET.get(code);
    if (bucket) {
      return bucket;
    }
  }
  return null;
}

export function buildThreeTierSquadDepth(players: PlayerRecord[]): ThreeTierSquadDepthSummary {
  const grouped = new Map<ThreeTierPositionDepthRow['code'], PlayerRecord[]>();
  for (const def of POSITION_BUCKETS) {
    grouped.set(def.code, []);
  }

  for (const player of players) {
    if (!isActiveClubPlayer(player)) continue;
    const code = classifyPlayerBucket(player);
    if (code) {
      grouped.get(code)?.push(player);
    }
  }

  const rows: ThreeTierPositionDepthRow[] = POSITION_BUCKETS.map((def) => {
    const list = (grouped.get(def.code) || []).slice().sort((a, b) => {
      if (b.ability !== a.ability) return b.ability - a.ability;
      const rDiff = (b.rating ?? 0) - (a.rating ?? 0);
      if (rDiff !== 0) return rDiff;
      return (b.minutes ?? 0) - (a.minutes ?? 0);
    });

    const firstChoicePlayer = list[0] ?? null;
    const restAfterFirst = list.slice(1);
    const backupPlayer = restAfterFirst[0] ?? null;
    const restAfterBackup = list.slice(2);

    const devCandidates = restAfterBackup
      .filter((p) => isAgeAtMost(p.age, 22) && p.potential >= 3.0)
      .sort((a, b) => b.potential - a.potential || a.age - b.age);
    let devPlayer = devCandidates[0] ?? null;
    if (
      !devPlayer &&
      backupPlayer &&
      isAgeAtMost(backupPlayer.age, 22) &&
      backupPlayer.potential >= 3.5
    ) {
      devPlayer = backupPlayer;
    }

    let verdict: DepthTierVerdict;
    let verdictLabel: string;
    let explanation: string;

    if (!firstChoicePlayer) {
      verdict = 'gap';
      verdictLabel = 'Priority Gap';
      explanation = `No natural ${def.label.toLowerCase()} in the squad — recruit immediately.`;
    } else if (!backupPlayer) {
      verdict = 'thin_backup';
      verdictLabel = 'No Backup';
      explanation = `Only ${firstChoicePlayer.name} covers ${def.label} — one injury forces a makeshift switch.`;
    } else if (def.targetStarters >= 2 && list.length < 3) {
      verdict = 'thin_backup';
      verdictLabel = 'Thin Cover';
      explanation = `${def.label} needs ${def.targetStarters} starters, so ${list.length} natural options leaves zero spare cover.`;
    } else if (!devPlayer) {
      verdict = 'no_youth';
      verdictLabel = 'No U22 Pathway';
      explanation = `Senior starter and backup are covered, but no U22 prospect (3.0★+ pot) is coming through.`;
    } else {
      verdict = 'strong';
      verdictLabel = '3-Tier Strong';
      explanation = `First choice, senior backup, and U22 development pathway are all covered.`;
    }

    return {
      code: def.code,
      label: def.label,
      targetStarters: def.targetStarters,
      firstChoice: firstChoicePlayer ? toDepthSlot(firstChoicePlayer) : null,
      backup: backupPlayer ? toDepthSlot(backupPlayer) : null,
      development: devPlayer ? toDepthSlot(devPlayer) : null,
      totalOptions: list.length,
      verdict,
      verdictLabel,
      explanation,
    };
  });

  const gapCount = rows.filter((r) => r.verdict === 'gap').length;
  const thinCount = rows.filter((r) => r.verdict === 'thin_backup').length;
  const strongCount = rows.filter((r) => r.verdict === 'strong').length;

  const headline =
    gapCount > 0
      ? `${gapCount} priority gap${gapCount === 1 ? '' : 's'} and ${thinCount} thin position${thinCount === 1 ? '' : 's'} across the 8 core roles.`
      : thinCount > 0
        ? `No empty positions, but ${thinCount} role${thinCount === 1 ? '' : 's'} lack proper backup (${strongCount}/8 fully 3-tier covered).`
        : `Balanced 3-tier depth across the squad (${strongCount}/8 roles with starter, backup, and U22 pathway).`;

  return { rows, gapCount, thinCount, strongCount, headline };
}

export function formatPlayVsInstructionsForAnalyst(report: PlayVsInstructionsReport): string {
  if (!report.hasEnoughData) {
    return `PLAY VS INSTRUCTIONS: Insufficient competitive sample (${report.sampleSize}/3 matches).`;
  }
  const lines = report.checks.map(
    (c) =>
      `- ${c.title} [${c.status.toUpperCase()}]: ${c.instructionLabel} vs ${c.observedLabel} — ${c.verdict}`,
  );
  return `PLAY VS INSTRUCTIONS (${report.tacticName}, ${report.sampleSize} competitive matches):\n${lines.join('\n')}`;
}

export function formatThreeTierDepthForAnalyst(summary: ThreeTierSquadDepthSummary): string {
  const lines = summary.rows.map((r) => {
    const fc = r.firstChoice
      ? `${r.firstChoice.name} (${r.firstChoice.position}, ${formatStarRating(r.firstChoice.ability)})`
      : 'NONE';
    const bk = r.backup
      ? `${r.backup.name} (${r.backup.position}, ${formatStarRating(r.backup.ability)})`
      : 'NONE';
    const devAge = r.development ? readValidAge(r.development.age) : null;
    const dv = r.development
      ? `${r.development.name} (${r.development.position},${devAge !== null ? ` ${devAge}y,` : ''} ${formatStarRating(r.development.potential)} pot)`
      : 'None';
    return `- ${r.code} [${r.verdictLabel}]: 1st=${fc} | Backup=${bk} | Dev=${dv}`;
  });
  return `3-TIER SQUAD DEPTH VERDICTS (${summary.headline}):\n${lines.join('\n')}`;
}
