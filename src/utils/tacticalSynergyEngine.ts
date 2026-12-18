/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, deterministic pre-match tactical synergy, instruction contradiction,
 * role-vs-instruction conflict, and Left/Center/Right channel partnership
 * diagnostics engine.
 *
 * Strictly zero UI imports, zero match-history prerequisite, and zero raw CA/PA usage.
 */

import type { PresetTeamInstructions } from '../services/fmStorage';
import type { DeepTacticRecord, TacticSlotAssignment } from '../types/fmSave';
import type { FormationPresetKey, SolvedSlot } from './bestXiSolver';

export type InstructionPhase = keyof PresetTeamInstructions;

export const FM27_MENTALITY_OPTIONS = [
  'Very Defensive',
  'Defensive',
  'Cautious',
  'Balanced',
  'Positive',
  'Attacking',
  'Very Attacking',
] as const;

export type Fm27Mentality = (typeof FM27_MENTALITY_OPTIONS)[number];

export const DEFAULT_PRESET_MENTALITY: Fm27Mentality = 'Balanced';

export interface InstructionGroupSpec {
  id: string;
  label: string;
  phase: InstructionPhase;
  exclusive: boolean;
  /** Subset of options surfaced in the compact default view for quick toggling. */
  quickOptions: readonly string[];
  /** Complete canonical FM27 labels matching fm27NativeBinaryDecoder.ts. */
  options: readonly string[];
}

export const FM27_INSTRUCTION_GROUPS: readonly InstructionGroupSpec[] = [
  // ── IN POSSESSION ──────────────────────────────────────────────────────
  {
    id: 'passing-directness',
    label: 'Passing Directness',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: ['Shorter Passing', 'More Direct Passing'],
    options: [
      'Much Shorter Passing',
      'Shorter Passing',
      'More Direct Passing',
      'Much More Direct Passing',
    ],
  },
  {
    id: 'tempo',
    label: 'Tempo',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: ['Higher Tempo', 'Lower Tempo'],
    options: ['Much Lower Tempo', 'Lower Tempo', 'Higher Tempo', 'Much Higher Tempo'],
  },
  {
    id: 'build-up',
    label: 'Build-Up',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: ['Play Through Press'],
    options: ['Play Through Press', 'Bypass Press'],
  },
  {
    id: 'pass-reception',
    label: 'Pass Reception',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: ['Pass Into Space'],
    options: ['Pass Into Space', 'Pass To Feet'],
  },
  {
    id: 'supporting-runs',
    label: 'Supporting Runs',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: ['Overlap Left', 'Overlap Right'],
    options: ['Overlap Both Flanks', 'Overlap Left', 'Overlap Right'],
  },
  {
    id: 'patience',
    label: 'Final Third Patience',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: ['Work Ball Into Box'],
    options: ['Work Ball Into Box', 'Hit Early Crosses'],
  },
  {
    id: 'shots-distance',
    label: 'Shots From Distance',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: [],
    options: ['Discourage Long Shots', 'Shoot On Sight'],
  },
  {
    id: 'dribbling',
    label: 'Dribbling',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: [],
    options: ['Dribble Less', 'Run At Defence'],
  },
  {
    id: 'crossing-style',
    label: 'Crossing Style',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: [],
    options: ['Floated Crosses', 'Low Crosses', 'Whipped Crosses'],
  },
  {
    id: 'progress-through',
    label: 'Focus Play',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: [],
    options: [
      'Focus Play Down Both Flanks',
      'Focus Play Down Left',
      'Focus Play Through Middle',
      'Focus Play Down Right',
    ],
  },
  {
    id: 'attacking-width',
    label: 'Attacking Width',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: [],
    options: ['Width: Much Narrower', 'Width: Narrower', 'Width: Wider', 'Width: Much Wider'],
  },
  {
    id: 'creative-freedom',
    label: 'Creative Freedom',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: [],
    options: ['Be More Expressive', 'Be More Disciplined'],
  },
  {
    id: 'time-wasting',
    label: 'Time Wasting',
    phase: 'inPossession',
    exclusive: true,
    quickOptions: [],
    options: ['Waste Time Less Often', 'Waste Time More Often'],
  },
  {
    id: 'set-piece-approach',
    label: 'Set-Piece Approach',
    phase: 'inPossession',
    exclusive: false,
    quickOptions: [],
    options: ['Play For Set Pieces'],
  },

  // ── IN TRANSITION ──────────────────────────────────────────────────────
  {
    id: 'defensive-transition',
    label: 'When Possession Lost',
    phase: 'inTransition',
    exclusive: true,
    quickOptions: ['Counter-Press', 'Regroup'],
    options: ['Counter-Press', 'Regroup'],
  },
  {
    id: 'attacking-transition',
    label: 'When Possession Won',
    phase: 'inTransition',
    exclusive: true,
    quickOptions: ['Counter-Attack', 'Hold Shape'],
    options: ['Counter-Attack', 'Hold Shape'],
  },
  {
    id: 'gk-distribution-speed',
    label: 'GK Distribution Speed',
    phase: 'inTransition',
    exclusive: true,
    quickOptions: ['Distribute Quickly'],
    options: ['Distribute Quickly', 'Slow Pace Down'],
  },
  {
    id: 'goal-kicks',
    label: 'Goal Kicks',
    phase: 'inTransition',
    exclusive: true,
    quickOptions: ['Short Goal Kicks'],
    options: ['Short Goal Kicks', 'Long Goal Kicks'],
  },
  {
    id: 'gk-distribution-target',
    label: 'GK Distribution Target',
    phase: 'inTransition',
    exclusive: true,
    quickOptions: [],
    options: [
      'Distribute to Centre-Backs',
      'Distribute to Full-Backs',
      'Distribute to Flanks',
      'Distribute to Playmaker',
      'Distribute to Target Forward',
    ],
  },

  // ── OUT OF POSSESSION ──────────────────────────────────────────────────
  {
    id: 'line-of-engagement',
    label: 'Line of Engagement',
    phase: 'outOfPossession',
    exclusive: true,
    quickOptions: ['High Press', 'Mid Block', 'Low Block'],
    options: ['High Press', 'Mid Block', 'Low Block'],
  },
  {
    id: 'defensive-line',
    label: 'Defensive Line',
    phase: 'outOfPossession',
    exclusive: true,
    quickOptions: ['Higher Defensive Line', 'Lower Defensive Line'],
    options: [
      'Much Higher Defensive Line',
      'Higher Defensive Line',
      'Lower Defensive Line',
      'Much Lower Defensive Line',
    ],
  },
  {
    id: 'trigger-press',
    label: 'Trigger Press',
    phase: 'outOfPossession',
    exclusive: true,
    quickOptions: ['Trigger Press More Often'],
    options: [
      'Trigger Press Much Less Often',
      'Trigger Press Less Often',
      'Trigger Press More Often',
      'Trigger Press Much More Often',
    ],
  },
  {
    id: 'defensive-line-behaviour',
    label: 'Defensive Line Behaviour',
    phase: 'outOfPossession',
    exclusive: true,
    quickOptions: ['Step Up More'],
    options: ['Step Up More', 'Drop Off More'],
  },
  {
    id: 'pressing-traps',
    label: 'Pressing Traps',
    phase: 'outOfPossession',
    exclusive: true,
    quickOptions: ['Trap Outside'],
    options: ['Trap Inside', 'Trap Outside'],
  },
  {
    id: 'tackling',
    label: 'Tackling',
    phase: 'outOfPossession',
    exclusive: true,
    quickOptions: [],
    options: ['Get Stuck In', 'Stay On Feet'],
  },
  {
    id: 'cross-engagement',
    label: 'Cross Engagement',
    phase: 'outOfPossession',
    exclusive: true,
    quickOptions: [],
    options: ['Stop Crosses', 'Invite Crosses'],
  },
  {
    id: 'gk-press',
    label: 'GK Pressing',
    phase: 'outOfPossession',
    exclusive: false,
    quickOptions: [],
    options: ['Prevent Short GK Distribution'],
  },
];

export const EMPTY_PRESET_TEAM_INSTRUCTIONS: PresetTeamInstructions = {
  inPossession: [],
  inTransition: [],
  outOfPossession: [],
};

const GROUP_BY_PHASE_AND_LABEL = new Map<string, InstructionGroupSpec>();
for (const group of FM27_INSTRUCTION_GROUPS) {
  for (const option of group.options) {
    GROUP_BY_PHASE_AND_LABEL.set(`${group.phase}:${option.toLowerCase()}`, group);
  }
}

export function getInstructionGroupsForPhase(phase: InstructionPhase): InstructionGroupSpec[] {
  return FM27_INSTRUCTION_GROUPS.filter((g) => g.phase === phase);
}

/**
 * Toggles an instruction within its phase while enforcing mutually exclusive groups.
 * Clicking an active instruction turns it off; clicking a sibling replaces the prior selection.
 */
export function toggleTeamInstruction(
  current: PresetTeamInstructions | undefined,
  phase: InstructionPhase,
  label: string,
): PresetTeamInstructions {
  const base: PresetTeamInstructions = {
    inPossession: [...(current?.inPossession ?? [])],
    inTransition: [...(current?.inTransition ?? [])],
    outOfPossession: [...(current?.outOfPossession ?? [])],
  };

  const trimmed = label.trim();
  if (!trimmed) return base;

  const list = base[phase];
  const lower = trimmed.toLowerCase();
  const existingIdx = list.findIndex((item) => item.toLowerCase() === lower);

  if (existingIdx >= 0) {
    base[phase] = list.filter((_, idx) => idx !== existingIdx);
    return base;
  }

  const group = GROUP_BY_PHASE_AND_LABEL.get(`${phase}:${lower}`);
  let filtered = list;
  if (group?.exclusive) {
    const exclusiveSet = new Set(group.options.map((opt) => opt.toLowerCase()));
    filtered = list.filter((item) => !exclusiveSet.has(item.toLowerCase()));
  }

  base[phase] = [...filtered, trimmed];
  return base;
}

/**
 * Normalizes a saved/decoded team instructions list so no mutually exclusive group
 * holds two conflicting values simultaneously.
 */
export function enforceExclusiveInstructions(
  raw?: Partial<PresetTeamInstructions> | null,
): PresetTeamInstructions {
  let result: PresetTeamInstructions = {
    inPossession: [],
    inTransition: [],
    outOfPossession: [],
  };
  if (!raw) return result;
  const phases: InstructionPhase[] = ['inPossession', 'inTransition', 'outOfPossession'];
  for (const phase of phases) {
    const items = Array.isArray(raw[phase]) ? raw[phase] : [];
    for (const item of items) {
      if (typeof item !== 'string' || !item.trim()) continue;
      const alreadyActive = result[phase].some(
        (existing) => existing.toLowerCase() === item.trim().toLowerCase(),
      );
      if (!alreadyActive) {
        result = toggleTeamInstruction(result, phase, item.trim());
      }
    }
  }
  return result;
}

/**
 * Copies the decoded mentality and team instructions from an active `.fm` save tactic
 * into preset-compatible shape for the "Load from Save" action.
 */
export function extractPresetInstructionsFromSavedTactic(
  tactic?: DeepTacticRecord | null,
): { mentality: Fm27Mentality; teamInstructions: PresetTeamInstructions } | null {
  if (!tactic) return null;
  const ti = tactic.teamInstructions;
  const rawMentality = (tactic.mentality || ti?.mentality || '').trim();
  const matchedMentality =
    FM27_MENTALITY_OPTIONS.find((m) => m.toLowerCase() === rawMentality.toLowerCase()) ??
    DEFAULT_PRESET_MENTALITY;

  if (!ti && !rawMentality) return null;

  return {
    mentality: matchedMentality,
    teamInstructions: enforceExclusiveInstructions(ti),
  };
}

// ── PRE-MATCH DIAGNOSTICS TYPES ─────────────────────────────────────────────

export type ChannelName = 'Left' | 'Center' | 'Right';
export type ChannelMetricVerdict = 'Healthy' | 'Watch' | 'Risk';

export interface ChannelPartnershipRow {
  channel: ChannelName;
  penetration: ChannelMetricVerdict;
  solidity: ChannelMetricVerdict;
  support: ChannelMetricVerdict;
  summary: string;
}

export type SynergyAlertKind = 'contradiction' | 'role-conflict' | 'partnership';
export type SynergyAlertSeverity = 'error' | 'warning';

export interface TacticalSynergyAlert {
  id: string;
  kind: SynergyAlertKind;
  severity: SynergyAlertSeverity;
  scope: string;
  title: string;
  detail: string;
  recommendation: string;
}

export interface SynergySlotInput {
  slotId: string;
  label: string;
  positionGroup: string;
  flank: 'L' | 'C' | 'R';
  ipRole: string;
  oopRole: string;
}

export interface TacticalSynergyReport {
  shape: string;
  mentality: string;
  channels: [ChannelPartnershipRow, ChannelPartnershipRow, ChannelPartnershipRow];
  alerts: TacticalSynergyAlert[];
  summary: {
    contradictionCount: number;
    roleConflictCount: number;
    partnershipCount: number;
    totalAlerts: number;
    verdict: 'Balanced' | 'Minor Tensions' | 'Tactical Conflicts';
  };
}

export function normalizeSolvedSlotsToSynergySlots(
  slots: ReadonlyArray<SolvedSlot>,
): SynergySlotInput[] {
  return slots.map((slot) => ({
    slotId: slot.slotId,
    label: slot.label,
    positionGroup: slot.positionGroup,
    flank: slot.flank,
    ipRole: slot.ipRole,
    oopRole: slot.oopRole,
  }));
}

function inferPositionGroupFromCode(pos: string): string {
  const upper = pos.toUpperCase();
  if (upper === 'GK') return 'Goalkeeper';
  if (upper.startsWith('ST') || upper === 'CF') return 'Striker';
  if (
    upper.startsWith('AML') ||
    upper.startsWith('AMR') ||
    upper === 'ML' ||
    upper === 'MR' ||
    upper === 'LW' ||
    upper === 'RW'
  ) {
    return 'Wide Midfielder / Winger';
  }
  if (upper.startsWith('AMC') || upper === 'AM') return 'Attacking Midfielder';
  if (upper.startsWith('DM')) return 'Defensive Midfielder';
  if (upper.startsWith('MC') || upper === 'CM' || upper === 'LCM' || upper === 'RCM') {
    return 'Central Midfielder';
  }
  if (
    upper.startsWith('DL') ||
    upper.startsWith('DR') ||
    upper.startsWith('WB') ||
    upper === 'LB' ||
    upper === 'RB'
  ) {
    return 'Full-Back / Wing-Back';
  }
  if (upper.startsWith('DC') || upper === 'CB' || upper === 'LCB' || upper === 'RCB') {
    return 'Centre-Back';
  }
  return 'Central Midfielder';
}

const CENTRAL_FLANK_SLOT_CODES = new Set([
  'GK',
  'SW',
  'DC',
  'DCL',
  'DCR',
  'CB',
  'LCB',
  'RCB',
  'DM',
  'DML',
  'DMR',
  'DMC',
  'DMCL',
  'DMCR',
  'LDM',
  'RDM',
  'MC',
  'MCL',
  'MCR',
  'CM',
  'LCM',
  'RCM',
  'AMC',
  'AMCL',
  'AMCR',
  'AM',
  'LAM',
  'RAM',
  'ST',
  'STC',
  'STCL',
  'STCR',
  'CF',
]);

const WIDE_LEFT_FLANK_SLOT_CODES = new Set([
  'DL',
  'WBL',
  'LB',
  'LWB',
  'ML',
  'LM',
  'AML',
  'LW',
  'LWF',
]);

const WIDE_RIGHT_FLANK_SLOT_CODES = new Set([
  'DR',
  'WBR',
  'RB',
  'RWB',
  'MR',
  'RM',
  'AMR',
  'RW',
  'RWF',
]);

function inferFlankFromCode(pos: string): 'L' | 'C' | 'R' {
  const upper = pos.trim().toUpperCase();
  if (
    CENTRAL_FLANK_SLOT_CODES.has(upper) ||
    /^(?:GK|SW|DC|CB|DM|DMC|MC|CM|AMC|ST|STC|CF)\s*\([^)]*\)$/.test(upper)
  ) {
    return 'C';
  }
  if (WIDE_LEFT_FLANK_SLOT_CODES.has(upper) || /^(?:D|WB|M|AM)\s*\(\s*L\s*\)$/.test(upper)) {
    return 'L';
  }
  if (WIDE_RIGHT_FLANK_SLOT_CODES.has(upper) || /^(?:D|WB|M|AM)\s*\(\s*R\s*\)$/.test(upper)) {
    return 'R';
  }
  return 'C';
}

export function normalizeBlueprintStartersToSynergySlots(
  starters: ReadonlyArray<TacticSlotAssignment>,
): SynergySlotInput[] {
  return starters.map((slot) => {
    const pos = slot.position || 'MC';
    const ipRole = slot.inPossessionRole || slot.ipRole || 'Standard';
    const oopRole = slot.outOfPossessionRole || slot.oopRole || ipRole;
    return {
      slotId: `${pos}-${slot.slotIndex}`,
      label: pos,
      positionGroup: inferPositionGroupFromCode(pos),
      flank: inferFlankFromCode(pos),
      ipRole,
      oopRole,
    };
  });
}

// ── ROLE CLASSIFICATION SETS (FM27 dual-phase IP/OOP roles) ──────────────

const CUTTING_INSIDE_WIDE_ROLES = new Set([
  'inside forward',
  'inside winger',
  'wide forward',
  'playmaking winger',
]);

const OVERLAPPING_FB_ROLES = new Set(['wing-back', 'advanced wing-back', 'playmaking wing-back']);

const INVERTED_OR_HOLDING_FB_ROLES = new Set([
  'inside full-back',
  'inside wing-back',
  'holding full-back',
  'holding wing-back',
]);

const PENETRATING_ROLES = new Set([
  'centre forward',
  'channel forward',
  'poacher',
  'second striker',
  'inside forward',
  'inside winger',
  'wide forward',
  'winger',
  'advanced wing-back',
  'channel midfielder',
  'box-to-box midfielder',
]);

const SUPPORT_CREATOR_ROLES = new Set([
  'deep-lying playmaker',
  'advanced playmaker',
  'midfield playmaker',
  'box-to-box playmaker',
  'playmaking winger',
  'playmaking wing-back',
  'free role',
  'deep-lying forward',
  'false nine',
  'central midfielder',
  'wide midfielder',
  'inside winger',
  'wing-back',
  'full-back',
  'box-to-box midfielder',
  'attacking midfielder',
]);

const PLAYMAKER_ROLES = new Set([
  'deep-lying playmaker',
  'advanced playmaker',
  'midfield playmaker',
  'box-to-box playmaker',
  'playmaking winger',
  'playmaking wing-back',
]);

const SOLID_DEFENSIVE_IP_ROLES = new Set([
  'centre-back',
  'ball-playing centre-back',
  'no-nonsense centre-back',
  'wide centre-back',
  'defensive midfielder',
  'half-back',
  'deep-lying playmaker',
  'full-back',
  'inside full-back',
]);

const SOLID_DEFENSIVE_OOP_ROLES = new Set([
  'centre-back',
  'stopping centre-back',
  'covering centre-back',
  'wide centre-back',
  'stopping wide centre-back',
  'covering wide centre-back',
  'holding full-back',
  'holding wing-back',
  'full-back',
  'screening defensive midfielder',
  'dropping defensive midfielder',
  'defensive midfielder',
  'screening central midfielder',
  'tracking winger',
  'tracking wide midfielder',
]);

function hasInstr(set: ReadonlySet<string>, ...labels: string[]): boolean {
  return labels.some((label) => set.has(label.toLowerCase()));
}

function scoreToVerdict(score: number): ChannelMetricVerdict {
  if (score >= 2) return 'Healthy';
  if (score === 1) return 'Watch';
  return 'Risk';
}

/**
 * Evaluates pre-match tactical contradictions, role-vs-instruction conflicts,
 * and Left / Center / Right channel Penetration, Solidity, and Support partnerships.
 * Runs with zero logged matches and zero raw CA/PA values.
 */
export function evaluateTacticalSynergy(input: {
  slots: ReadonlyArray<SynergySlotInput>;
  mentality?: string | null;
  teamInstructions?: Partial<PresetTeamInstructions> | null;
  shape?: FormationPresetKey | string;
}): TacticalSynergyReport {
  const shape = input.shape || '4-3-3 DM Wide';
  const mentality =
    (input.mentality || DEFAULT_PRESET_MENTALITY).trim() || DEFAULT_PRESET_MENTALITY;
  const ti = enforceExclusiveInstructions(input.teamInstructions);
  const ipSet = new Set(ti.inPossession.map((i) => i.toLowerCase()));
  const trSet = new Set(ti.inTransition.map((i) => i.toLowerCase()));
  const oopSet = new Set(ti.outOfPossession.map((i) => i.toLowerCase()));
  const alerts: TacticalSynergyAlert[] = [];

  // ── 1. INSTRUCTION CONTRADICTIONS ────────────────────────────────────────
  const hasShortPass = hasInstr(ipSet, 'Shorter Passing', 'Much Shorter Passing');
  const hasHighTempo = hasInstr(ipSet, 'Higher Tempo', 'Much Higher Tempo');
  const hasMuchHighTempo = hasInstr(ipSet, 'Much Higher Tempo');
  const hasPassIntoSpace = hasInstr(ipSet, 'Pass Into Space');

  if (hasShortPass && hasHighTempo && hasPassIntoSpace) {
    alerts.push({
      id: 'contradiction-short-tempo-space',
      kind: 'contradiction',
      severity: 'error',
      scope: 'In Possession',
      title: 'Short Passing + High Tempo + Pass Into Space',
      detail:
        'Asking for Shorter Passing while rushing Tempo and playing Pass Into Space pulls players in opposite directions and spikes rushed central turnovers.',
      recommendation:
        'Drop Pass Into Space for Pass To Feet, or lower Tempo to Standard when keeping Shorter Passing.',
    });
  } else if (hasShortPass && (hasMuchHighTempo || hasHighTempo)) {
    alerts.push({
      id: 'contradiction-short-high-tempo',
      kind: 'contradiction',
      severity: hasMuchHighTempo ? 'error' : 'warning',
      scope: 'In Possession',
      title: 'Shorter Passing with Fast Tempo',
      detail:
        'Shorter Passing paired with Higher Tempo risks rushed turnovers when building through congested central zones.',
      recommendation:
        'Lower Tempo to Standard for controlled buildup, or switch to Standard passing if you want vertical speed.',
    });
  }

  if (hasInstr(ipSet, 'Work Ball Into Box') && hasInstr(ipSet, 'Shoot On Sight')) {
    alerts.push({
      id: 'contradiction-box-vs-shoot',
      kind: 'contradiction',
      severity: 'error',
      scope: 'In Possession',
      title: 'Work Ball Into Box + Shoot On Sight',
      detail:
        'Work Ball Into Box tells attackers to be patient for high-xG cutbacks, while Shoot On Sight urges speculative efforts from range.',
      recommendation:
        'Remove Shoot On Sight to keep patient box creation, or switch to Discourage Long Shots.',
    });
  }

  if (
    hasInstr(oopSet, 'Low Block') &&
    hasInstr(oopSet, 'Higher Defensive Line', 'Much Higher Defensive Line')
  ) {
    alerts.push({
      id: 'contradiction-low-block-high-line',
      kind: 'contradiction',
      severity: 'error',
      scope: 'Out of Possession',
      title: 'Low Block + High Defensive Line',
      detail:
        'A Low Block invites opponents onto the ball in midfield without pressure, which leaves your High Defensive Line exposed to balls over the top.',
      recommendation:
        'Pair Low Block with a Standard or Lower Defensive Line, or raise engagement to Mid Block / High Press.',
    });
  }

  if (
    hasInstr(oopSet, 'High Press') &&
    hasInstr(oopSet, 'Lower Defensive Line', 'Much Lower Defensive Line')
  ) {
    alerts.push({
      id: 'contradiction-high-press-low-line',
      kind: 'contradiction',
      severity: 'error',
      scope: 'Out of Possession',
      title: 'High Press + Lower Defensive Line',
      detail:
        'Pressing high up the pitch while dropping your back line stretches the team vertically and opens a huge pocket between midfield and defence.',
      recommendation:
        'Push up to a Standard or Higher Defensive Line to stay compact, or drop engagement to Mid Block.',
    });
  }

  if (
    hasInstr(trSet, 'Counter-Press') &&
    hasInstr(oopSet, 'Trigger Press Less Often', 'Trigger Press Much Less Often')
  ) {
    alerts.push({
      id: 'contradiction-counterpress-passive',
      kind: 'contradiction',
      severity: 'warning',
      scope: 'In Transition',
      title: 'Counter-Press + Passive Trigger Press',
      detail:
        'Counter-Press demands immediate swarm pressure after losing the ball, which clashes with Trigger Press Less Often.',
      recommendation:
        'Raise Trigger Press to Standard or More Often, or switch defensive transition to Regroup.',
    });
  }

  if (
    hasInstr(trSet, 'Regroup') &&
    hasInstr(oopSet, 'High Press') &&
    hasInstr(oopSet, 'Trigger Press Much More Often')
  ) {
    alerts.push({
      id: 'contradiction-regroup-high-press',
      kind: 'contradiction',
      severity: 'warning',
      scope: 'In Transition',
      title: 'Regroup + Extreme High Press',
      detail:
        'Dropping off immediately on turnover (Regroup) works against an aggressive High Press with maximum pressing triggers.',
      recommendation:
        'Switch to Counter-Press to lock opponents in, or dial engagement back to Mid Block.',
    });
  }

  if (
    hasInstr(ipSet, 'Much Lower Tempo', 'Lower Tempo') &&
    hasInstr(trSet, 'Counter-Attack') &&
    hasInstr(trSet, 'Distribute Quickly')
  ) {
    alerts.push({
      id: 'contradiction-slow-tempo-fast-counter',
      kind: 'contradiction',
      severity: 'warning',
      scope: 'In Transition',
      title: 'Slow Tempo vs Fast Counter-Attack',
      detail:
        'Lower Tempo slows down ball circulation while Counter-Attack and Distribute Quickly push for urgent vertical breaks.',
      recommendation:
        'Use Standard/Higher Tempo for a counter-attacking plan, or switch transition to Hold Shape for a patient control system.',
    });
  }

  if (
    hasInstr(ipSet, 'More Direct Passing', 'Much More Direct Passing') &&
    hasInstr(ipSet, 'Play Through Press') &&
    hasInstr(trSet, 'Short Goal Kicks')
  ) {
    alerts.push({
      id: 'contradiction-direct-vs-short-buildup',
      kind: 'contradiction',
      severity: 'warning',
      scope: 'In Possession',
      title: 'Direct Passing + Short Build-Up',
      detail:
        'Playing short from goal kicks and through the press only to launch direct passes immediately can surrender possession cheaply.',
      recommendation:
        'Switch to Bypass Press or Long Goal Kicks for direct play, or moderate Passing Directness to Standard.',
    });
  }

  // ── 2. ROLE-VS-INSTRUCTION CONFLICTS ─────────────────────────────────────
  const slots = input.slots;
  const gkSlot = slots.find((s) => s.positionGroup === 'Goalkeeper');
  const cbSlots = slots.filter((s) => s.positionGroup === 'Centre-Back');
  const fbSlots = slots.filter((s) => s.positionGroup === 'Full-Back / Wing-Back');
  const wideSlots = slots.filter((s) => s.positionGroup === 'Wide Midfielder / Winger');
  const stSlots = slots.filter((s) => s.positionGroup === 'Striker');
  const centralMidSlots = slots.filter(
    (s) =>
      s.positionGroup === 'Defensive Midfielder' ||
      s.positionGroup === 'Central Midfielder' ||
      s.positionGroup === 'Attacking Midfielder',
  );

  // High line + Line-Holding Keeper
  if (
    gkSlot &&
    gkSlot.oopRole.toLowerCase().includes('line-holding') &&
    hasInstr(oopSet, 'Higher Defensive Line', 'Much Higher Defensive Line')
  ) {
    alerts.push({
      id: 'role-conflict-high-line-gk',
      kind: 'role-conflict',
      severity: 'warning',
      scope: 'Out of Possession',
      title: 'High Line with Line-Holding Keeper',
      detail: `Your ${gkSlot.label} (${gkSlot.oopRole}) stays glued to the six-yard box while your back line pushes high, leaving space for through-balls.`,
      recommendation:
        'Switch GK out-of-possession role to Sweeper Keeper, or drop the Defensive Line to Standard.',
    });
  }

  // Play Through Press / Short Goal Kicks with No-Nonsense GK + No-Nonsense CB
  const hasNoNonsenseGk = Boolean(gkSlot?.ipRole.toLowerCase().includes('no-nonsense'));
  const hasNoNonsenseCb = cbSlots.some((cb) => cb.ipRole.toLowerCase().includes('no-nonsense'));
  if (
    (hasInstr(ipSet, 'Play Through Press') || hasInstr(trSet, 'Short Goal Kicks')) &&
    (hasNoNonsenseGk || hasNoNonsenseCb)
  ) {
    alerts.push({
      id: 'role-conflict-short-buildup-nononsense',
      kind: 'role-conflict',
      severity: 'warning',
      scope: 'In Possession',
      title: 'Short Build-Up with No-Nonsense Defenders',
      detail:
        'Play Through Press / Short Goal Kicks asks deep players to combine under pressure, but a No-Nonsense GK or CB looks to clear early.',
      recommendation:
        'Use Ball-Playing Centre-Back / Goalkeeper roles for short build-up, or switch to Bypass Press.',
    });
  }

  // Crossing style vs Striker profile
  const hasTargetForward = stSlots.some((st) => st.ipRole.toLowerCase().includes('target forward'));
  const hasNonAerialStrikerOnly =
    stSlots.length > 0 &&
    stSlots.every((st) => {
      const r = st.ipRole.toLowerCase();
      return r.includes('false nine') || r.includes('poacher') || r.includes('channel forward');
    });
  if (hasTargetForward && hasInstr(ipSet, 'Low Crosses')) {
    alerts.push({
      id: 'role-conflict-low-crosses-tf',
      kind: 'role-conflict',
      severity: 'warning',
      scope: 'In Possession',
      title: 'Low Crosses with Target Forward',
      detail:
        'Low Crosses under-uses an aerial Target Forward whose main edge is winning high deliveries in the box.',
      recommendation:
        'Switch Crossing Style to Floated Crosses or Standard, or change striker role to Channel Forward / Poacher.',
    });
  } else if (hasNonAerialStrikerOnly && hasInstr(ipSet, 'Floated Crosses')) {
    alerts.push({
      id: 'role-conflict-floated-crosses-agile-st',
      kind: 'role-conflict',
      severity: 'warning',
      scope: 'In Possession',
      title: 'Floated Crosses without Aerial Target',
      detail:
        'Floated Crosses favours tall box strikers, whereas your forward line is built for movement and ground combinations.',
      recommendation:
        'Switch to Low Crosses or Whipped Crosses to play to your strikers’ movement.',
    });
  }

  // Overlap instructions without overlapping flank full-backs
  const leftFb = fbSlots.find((s) => s.flank === 'L');
  const rightFb = fbSlots.find((s) => s.flank === 'R');
  const leftFbOverlaps = Boolean(leftFb && OVERLAPPING_FB_ROLES.has(leftFb.ipRole.toLowerCase()));
  const rightFbOverlaps = Boolean(
    rightFb && OVERLAPPING_FB_ROLES.has(rightFb.ipRole.toLowerCase()),
  );

  if (
    hasInstr(ipSet, 'Overlap Left', 'Overlap Both Flanks') &&
    leftFb &&
    INVERTED_OR_HOLDING_FB_ROLES.has(leftFb.ipRole.toLowerCase())
  ) {
    alerts.push({
      id: 'role-conflict-overlap-left-fb',
      kind: 'role-conflict',
      severity: 'warning',
      scope: 'Left Flank',
      title: `Overlap Left clashes with ${leftFb.ipRole}`,
      detail: `Overlap Left tells wide players to wait for an outside run, but ${leftFb.label} is set to ${leftFb.ipRole} and tucks inside or holds.`,
      recommendation: `Change ${leftFb.label} to Wing-Back / Advanced Wing-Back, or disable Overlap Left.`,
    });
  }

  if (
    hasInstr(ipSet, 'Overlap Right', 'Overlap Both Flanks') &&
    rightFb &&
    INVERTED_OR_HOLDING_FB_ROLES.has(rightFb.ipRole.toLowerCase())
  ) {
    alerts.push({
      id: 'role-conflict-overlap-right-fb',
      kind: 'role-conflict',
      severity: 'warning',
      scope: 'Right Flank',
      title: `Overlap Right clashes with ${rightFb.ipRole}`,
      detail: `Overlap Right tells wide players to wait for an outside run, but ${rightFb.label} is set to ${rightFb.ipRole} and tucks inside or holds.`,
      recommendation: `Change ${rightFb.label} to Wing-Back / Advanced Wing-Back, or disable Overlap Right.`,
    });
  }

  // Focus Play Through Middle with thin central midfield
  if (hasInstr(ipSet, 'Focus Play Through Middle') && centralMidSlots.length < 2) {
    alerts.push({
      id: 'role-conflict-focus-middle-thin',
      kind: 'role-conflict',
      severity: 'warning',
      scope: 'Center',
      title: 'Focus Play Through Middle with Thin Midfield',
      detail:
        'Funneling play centrally with fewer than two central midfielders risks getting outnumbered in the middle third.',
      recommendation:
        'Remove Focus Play Through Middle or add an extra central midfielder / Inside Full-Back.',
    });
  }

  // ── 3. CHANNEL PARTNERSHIPS MATRIX (Left, Center, Right) ────────────────
  const evaluateFlankChannel = (flank: 'L' | 'R'): ChannelPartnershipRow => {
    const channelName: ChannelName = flank === 'L' ? 'Left' : 'Right';
    const flankSlots = slots.filter((s) => s.flank === flank);
    const wide = wideSlots.find((s) => s.flank === flank);
    const fb = fbSlots.find((s) => s.flank === flank);
    const overlapActive =
      flank === 'L'
        ? hasInstr(ipSet, 'Overlap Left', 'Overlap Both Flanks')
        : hasInstr(ipSet, 'Overlap Right', 'Overlap Both Flanks');

    let penetrationScore = 0;
    let solidityScore = 0;
    let supportScore = 0;

    for (const s of flankSlots) {
      const ip = s.ipRole.toLowerCase();
      const oop = s.oopRole.toLowerCase();
      if (PENETRATING_ROLES.has(ip)) penetrationScore += 1;
      if (SOLID_DEFENSIVE_IP_ROLES.has(ip) || SOLID_DEFENSIVE_OOP_ROLES.has(oop)) {
        solidityScore += 1;
      }
      if (SUPPORT_CREATOR_ROLES.has(ip)) supportScore += 1;
    }

    // Bonus for classic cutting-inside + overlapping flank partnership
    const wideCutsInside = Boolean(
      wide && CUTTING_INSIDE_WIDE_ROLES.has(wide.ipRole.toLowerCase()),
    );
    const fbOverlaps = flank === 'L' ? leftFbOverlaps : rightFbOverlaps;

    if (wideCutsInside && (fbOverlaps || overlapActive)) {
      penetrationScore += 1;
      supportScore += 1;
    }

    // Flank partnership alert: cutting-inside winger without overlapping FB or Overlap instruction
    if (wideCutsInside && !fbOverlaps && !overlapActive && fb) {
      supportScore = Math.min(supportScore, 1);
      penetrationScore = Math.min(penetrationScore, 1);
      alerts.push({
        id: `partnership-${channelName.toLowerCase()}-width`,
        kind: 'partnership',
        severity: 'warning',
        scope: `${channelName} Flank`,
        title: `${channelName} Flank Width Gap`,
        detail: `Your ${wide?.label} (${wide?.ipRole}) cuts inside early while ${fb.label} (${fb.ipRole}) holds back.`,
        recommendation: `Consider an overlapping ${fb.label} (Wing-Back) or enabling Overlap ${channelName} to maintain width.`,
      });
    } else if (flankSlots.length === 0) {
      alerts.push({
        id: `partnership-${channelName.toLowerCase()}-empty`,
        kind: 'partnership',
        severity: 'warning',
        scope: `${channelName} Flank`,
        title: `No Natural ${channelName} Channel Runner`,
        detail: `No player is assigned to the ${channelName.toLowerCase()} channel in this shape.`,
        recommendation: `Assign a wing-back or wide midfielder on the ${channelName.toLowerCase()} flank for width and cover.`,
      });
    }

    const penetration = scoreToVerdict(penetrationScore);
    const solidity = scoreToVerdict(solidityScore);
    const support = scoreToVerdict(supportScore);

    return {
      channel: channelName,
      penetration,
      solidity,
      support,
      summary: `${flankSlots.length} slot${flankSlots.length === 1 ? '' : 's'} · ${penetration} penetration, ${solidity} solidity, ${support} support`,
    };
  };

  const evaluateCenterChannel = (): ChannelPartnershipRow => {
    const centerSlots = slots.filter((s) => s.flank === 'C' && s.positionGroup !== 'Goalkeeper');
    let penetrationScore = 0;
    let solidityScore = 0;
    let supportScore = 0;
    let playmakerCount = 0;

    for (const s of centerSlots) {
      const ip = s.ipRole.toLowerCase();
      const oop = s.oopRole.toLowerCase();
      if (PENETRATING_ROLES.has(ip)) penetrationScore += 1;
      if (SOLID_DEFENSIVE_IP_ROLES.has(ip) || SOLID_DEFENSIVE_OOP_ROLES.has(oop)) {
        solidityScore += 1;
      }
      if (SUPPORT_CREATOR_ROLES.has(ip)) supportScore += 1;
      if (PLAYMAKER_ROLES.has(ip)) playmakerCount += 1;
    }

    // Two central playmakers without a runner can congest central build-up
    if (playmakerCount >= 2 && penetrationScore <= 1) {
      supportScore = Math.min(supportScore, 1);
      alerts.push({
        id: 'partnership-center-dual-playmakers',
        kind: 'partnership',
        severity: 'warning',
        scope: 'Center',
        title: 'Dual Central Playmakers Competing for Space',
        detail:
          'Multiple central playmakers seek the ball to feet in the same zone without enough vertical runners ahead of them.',
        recommendation:
          'Convert one playmaker into a Box-to-Box Midfielder or Channel Midfielder to add forward runs.',
      });
    }

    if (centerSlots.length >= 4 && penetrationScore === 0) {
      alerts.push({
        id: 'partnership-center-no-penetration',
        kind: 'partnership',
        severity: 'warning',
        scope: 'Center',
        title: 'Low Central Box Penetration',
        detail:
          'No central slot is tasked with stretching the back line or attacking the penalty box directly.',
        recommendation:
          'Use a Centre Forward, Channel Forward, Poacher, or Second Striker to pin opposing centre-backs.',
      });
    }

    // Center solidity scales cleanly: 2+ CBs plus a holding pivot = Healthy (3+), 2 CBs = Watch if no DM
    const adjustedSolidityScore = solidityScore >= 3 ? 2 : solidityScore === 2 ? 1 : 0;

    const penetration = scoreToVerdict(penetrationScore);
    const solidity = scoreToVerdict(adjustedSolidityScore);
    const support = scoreToVerdict(supportScore);

    return {
      channel: 'Center',
      penetration,
      solidity,
      support,
      summary: `${centerSlots.length} central outfield slots · ${penetration} penetration, ${solidity} solidity, ${support} support`,
    };
  };

  const leftChannel = evaluateFlankChannel('L');
  const centerChannel = evaluateCenterChannel();
  const rightChannel = evaluateFlankChannel('R');

  const contradictionCount = alerts.filter((a) => a.kind === 'contradiction').length;
  const roleConflictCount = alerts.filter((a) => a.kind === 'role-conflict').length;
  const partnershipCount = alerts.filter((a) => a.kind === 'partnership').length;
  const totalAlerts = alerts.length;
  const hasError = alerts.some((a) => a.severity === 'error');

  return {
    shape,
    mentality,
    channels: [leftChannel, centerChannel, rightChannel],
    alerts,
    summary: {
      contradictionCount,
      roleConflictCount,
      partnershipCount,
      totalAlerts,
      verdict:
        totalAlerts === 0
          ? 'Balanced'
          : hasError || contradictionCount > 0
            ? 'Tactical Conflicts'
            : 'Minor Tensions',
    },
  };
}
