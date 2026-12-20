/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical FM27 team instruction catalog (27 groups covering all 70 verified
 * FM27 team instruction labels decoded by `fm27NativeBinaryDecoder.ts`).
 *
 * Strictly zero UI, decoder, or guidance-registry imports so both tactical
 * engines and calibration/dictionary schemas can share one source of truth.
 */

export type CanonicalTeamInstructionPhase = 'inPossession' | 'inTransition' | 'outOfPossession';

export type SnakeCaseTeamInstructionPhase = 'in_possession' | 'in_transition' | 'out_of_possession';

export interface CanonicalInstructionGroupSpec {
  id: string;
  label: string;
  phase: CanonicalTeamInstructionPhase;
  exclusive: boolean;
  /** Subset of options surfaced in the compact default view for quick toggling. */
  quickOptions: readonly string[];
  /** Complete canonical FM27 labels matching fm27NativeBinaryDecoder.ts. */
  options: readonly string[];
}

const CAMEL_TO_SNAKE_PHASE: Readonly<
  Record<CanonicalTeamInstructionPhase, SnakeCaseTeamInstructionPhase>
> = {
  inPossession: 'in_possession',
  inTransition: 'in_transition',
  outOfPossession: 'out_of_possession',
};

const SNAKE_TO_CAMEL_PHASE: Readonly<
  Record<SnakeCaseTeamInstructionPhase, CanonicalTeamInstructionPhase>
> = {
  in_possession: 'inPossession',
  in_transition: 'inTransition',
  out_of_possession: 'outOfPossession',
};

export function toSnakeCaseTeamInstructionPhase(
  phase: CanonicalTeamInstructionPhase,
): SnakeCaseTeamInstructionPhase {
  return CAMEL_TO_SNAKE_PHASE[phase];
}

export function toCamelCaseTeamInstructionPhase(
  phase: SnakeCaseTeamInstructionPhase,
): CanonicalTeamInstructionPhase {
  return SNAKE_TO_CAMEL_PHASE[phase];
}

export const FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS: readonly CanonicalInstructionGroupSpec[] = [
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
