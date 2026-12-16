/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared FM27 verified-mechanics & coaching-guideline registry (R225).
 * Pure TypeScript with zero JSON or React imports so both Node (`server/`)
 * and Vite client bundles (`src/`) share one canonical source of truth.
 *
 * Every `verified_patch` entry MUST carry a primary Sports Interactive URL.
 * Every `coaching_guideline` entry represents a qualitative or tactical best
 * practice rather than an unverified numeric engine formula.
 */

export type GuidanceProvenance = 'verified_patch' | 'coaching_guideline';

export interface Fm27GuidanceRule {
  readonly id: string;
  readonly title: string;
  readonly provenance: GuidanceProvenance;
  readonly sourceUrl?: string;
  readonly sourceLabel?: string;
  readonly summary: string;
  readonly shortDirective: string;
}

export { VERIFIED_FM27_PATCH, VERIFIED_FM27_PATCH_LABEL } from './fm27PatchVersion';

/** Maximum days between adjacent fixtures classified as a congested double-gameweek turnaround. */
export const DOUBLE_GW_CONGESTION_DAYS = 4;

export const FM27_GUIDANCE_REGISTRY = {
  doubleGameweekRotation: {
    id: 'double-gw-rotation-and-rest',
    title: 'Double-Gameweek Rotation & Post-Match Rest Guideline',
    provenance: 'coaching_guideline',
    summary:
      'In congested double gameweeks (two fixtures within 4 days), rotate starters—especially lower-Stamina outfielders—to manage combined minutes around a single full-match load (~90–120 minutes) and schedule Post-Match Recovery plus Rest to protect condition and reduce soft-tissue injury risk.',
    shortDirective:
      'Rotate starters across 4-day double gameweeks (~90–120 combined minutes for lower-Stamina outfielders) and schedule Post-Match Recovery + Rest.',
  },
  postMatchRecoveryBuffer: {
    id: 'post-match-recovery-buffer',
    title: 'Post-Match Recovery & Rest Buffer',
    provenance: 'coaching_guideline',
    summary:
      'Balanced weekly load with dedicated Post-Match Recovery and Rest slots protects squad condition, sharpness, and durability across congested weeks.',
    shortDirective: 'Post-Match Recovery + Rest buffer to protect condition and durability.',
  },
  tacticalEffectivenessFocus: {
    id: 'tactical-effectiveness-focus',
    title: 'Tactical Effectiveness Training Priorities (Patch 27.1.0+)',
    provenance: 'verified_patch',
    sourceLabel: 'Sports Interactive — FM27 Update 27.1.0 Changelist',
    sourceUrl:
      'https://community.sports-interactive.com/forums/topic/590001-fm27-update-2710-changelist/',
    summary:
      'Patch 27.1.0 rebalanced Tactical Effectiveness and Match Exposure progression. Prioritise Build Up, Chance Creation, and Pressing Intensity sessions alongside natural IP/OOP positional familiarity rather than stacking excessive instructions early.',
    shortDirective:
      'Build Tactical Effectiveness incrementally through Build Up, Chance Creation, and Pressing Intensity sessions.',
  },
  congestionLoadAndConcussion: {
    id: 'congestion-load-and-concussion',
    title: 'Fixture Congestion Load & PFA Concussion Protocol',
    provenance: 'verified_patch',
    sourceLabel: 'Sports Interactive — FM27 Medical, Recovery & Concussion Protocol Notes',
    sourceUrl:
      'https://www.footballmanager.com/news/football-manager-27-training-recovery-concussion-protocol',
    summary:
      'Short fixture turnarounds (<= 4 days between matches) accelerate condition decay and injury risk, especially for lower-Stamina players, and FM27 enforces the PFA Concussion Recovery Protocol.',
    shortDirective:
      'Short turnarounds (<= 4 days) accelerate fatigue and injury risk; follow Recovery sessions and PFA Concussion Protocol.',
  },
} as const satisfies Record<string, Fm27GuidanceRule>;

export const FM27_GUIDANCE_RULES: readonly Fm27GuidanceRule[] =
  /*#__PURE__*/ Object.values(FM27_GUIDANCE_REGISTRY);
