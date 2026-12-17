/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R305: Shared pure player filter predicates, numeric range parsers, canonical
 * FM27 dual-phase role lists, and 47-attribute rule evaluators shared across
 * Squad Analytics and Recruitment Shortlists with zero static chunk cycles.
 */

import type { PlayerRecord } from '../types/fm27';
import {
  computeTouchlineAttributeFit,
  FM27_TOUCHLINE_ROLES,
  type TouchlineRoleDefinition,
} from './dualPhaseRoleEngine';

export interface NumericRangeFilter {
  min?: number | null;
  max?: number | null;
}

export type RoleMatchMode = 'assigned' | 'fit';

export type PlayerAttributeFilterKey =
  | 'attr_pace'
  | 'attr_acceleration'
  | 'attr_stamina'
  | 'attr_naturalFitness'
  | 'attr_strength'
  | 'attr_jumpingReach'
  | 'attr_agility'
  | 'attr_balance'
  | 'attr_passing'
  | 'attr_firstTouch'
  | 'attr_technique'
  | 'attr_dribbling'
  | 'attr_finishing'
  | 'attr_crossing'
  | 'attr_longShots'
  | 'attr_heading'
  | 'attr_tackling'
  | 'attr_marking'
  | 'attr_corners'
  | 'attr_freeKicks'
  | 'attr_penalties'
  | 'attr_longThrows'
  | 'attr_decisions'
  | 'attr_vision'
  | 'attr_anticipation'
  | 'attr_composure'
  | 'attr_offTheBall'
  | 'attr_positioning'
  | 'attr_workRate'
  | 'attr_teamwork'
  | 'attr_concentration'
  | 'attr_determination'
  | 'attr_leadership'
  | 'attr_bravery'
  | 'attr_aggression'
  | 'attr_flair'
  | 'attr_reflexes'
  | 'attr_handling'
  | 'attr_aerialReach'
  | 'attr_commandOfArea'
  | 'attr_oneOnOnes'
  | 'attr_communication'
  | 'attr_kicking'
  | 'attr_throwing'
  | 'attr_rushingOut'
  | 'attr_punching'
  | 'attr_eccentricity';

export interface AttributeFilterRule {
  id: string;
  key: PlayerAttributeFilterKey;
  min?: number | null;
  max?: number | null;
}

export interface AttributeFilterOptionMeta {
  value: PlayerAttributeFilterKey;
  label: string;
  shortLabel: string;
}

/** All 47 visible FM27 attributes (Physical -> Technical -> Mental -> Goalkeeping). Zero raw CA/PA. */
export const ATTRIBUTE_FILTER_OPTIONS: readonly AttributeFilterOptionMeta[] = [
  { value: 'attr_pace', label: 'Pace', shortLabel: 'Pac' },
  { value: 'attr_acceleration', label: 'Acceleration', shortLabel: 'Acc' },
  { value: 'attr_stamina', label: 'Stamina', shortLabel: 'Sta' },
  { value: 'attr_naturalFitness', label: 'Natural Fitness', shortLabel: 'Nat' },
  { value: 'attr_strength', label: 'Strength', shortLabel: 'Str' },
  { value: 'attr_jumpingReach', label: 'Jumping Reach', shortLabel: 'Jum' },
  { value: 'attr_agility', label: 'Agility', shortLabel: 'Agi' },
  { value: 'attr_balance', label: 'Balance', shortLabel: 'Bal' },
  { value: 'attr_passing', label: 'Passing', shortLabel: 'Pas' },
  { value: 'attr_firstTouch', label: 'First Touch', shortLabel: 'Fir' },
  { value: 'attr_technique', label: 'Technique', shortLabel: 'Tec' },
  { value: 'attr_dribbling', label: 'Dribbling', shortLabel: 'Dri' },
  { value: 'attr_finishing', label: 'Finishing', shortLabel: 'Fin' },
  { value: 'attr_crossing', label: 'Crossing', shortLabel: 'Cro' },
  { value: 'attr_longShots', label: 'Long Shots', shortLabel: 'Lon' },
  { value: 'attr_heading', label: 'Heading', shortLabel: 'Hea' },
  { value: 'attr_tackling', label: 'Tackling', shortLabel: 'Tck' },
  { value: 'attr_marking', label: 'Marking', shortLabel: 'Mar' },
  { value: 'attr_corners', label: 'Corners', shortLabel: 'Cor' },
  { value: 'attr_freeKicks', label: 'Free Kicks', shortLabel: 'Fre' },
  { value: 'attr_penalties', label: 'Penalties', shortLabel: 'Pen' },
  { value: 'attr_longThrows', label: 'Long Throws', shortLabel: 'LTh' },
  { value: 'attr_decisions', label: 'Decisions', shortLabel: 'Dec' },
  { value: 'attr_vision', label: 'Vision', shortLabel: 'Vis' },
  { value: 'attr_anticipation', label: 'Anticipation', shortLabel: 'Ant' },
  { value: 'attr_composure', label: 'Composure', shortLabel: 'Cmp' },
  { value: 'attr_offTheBall', label: 'Off The Ball', shortLabel: 'OtB' },
  { value: 'attr_positioning', label: 'Positioning', shortLabel: 'Pos' },
  { value: 'attr_workRate', label: 'Work Rate', shortLabel: 'Wor' },
  { value: 'attr_teamwork', label: 'Teamwork', shortLabel: 'Tea' },
  { value: 'attr_concentration', label: 'Concentration', shortLabel: 'Cnt' },
  { value: 'attr_determination', label: 'Determination', shortLabel: 'Det' },
  { value: 'attr_leadership', label: 'Leadership', shortLabel: 'Ldr' },
  { value: 'attr_bravery', label: 'Bravery', shortLabel: 'Bra' },
  { value: 'attr_aggression', label: 'Aggression', shortLabel: 'Agg' },
  { value: 'attr_flair', label: 'Flair', shortLabel: 'Fla' },
  { value: 'attr_reflexes', label: 'Reflexes (GK)', shortLabel: 'Ref' },
  { value: 'attr_handling', label: 'Handling (GK)', shortLabel: 'Han' },
  { value: 'attr_aerialReach', label: 'Aerial Reach (GK)', shortLabel: 'Aer' },
  { value: 'attr_commandOfArea', label: 'Command of Area (GK)', shortLabel: 'Cmd' },
  { value: 'attr_oneOnOnes', label: 'One on Ones (GK)', shortLabel: '1v1' },
  { value: 'attr_communication', label: 'Communication (GK)', shortLabel: 'Com' },
  { value: 'attr_kicking', label: 'Kicking (GK)', shortLabel: 'Kic' },
  { value: 'attr_throwing', label: 'Throwing (GK)', shortLabel: 'Thr' },
  { value: 'attr_rushingOut', label: 'Rushing Out (GK)', shortLabel: 'Rus' },
  { value: 'attr_punching', label: 'Punching (GK)', shortLabel: 'Pun' },
  { value: 'attr_eccentricity', label: 'Eccentricity (GK)', shortLabel: 'Ecc' },
];

const ATTRIBUTE_LABEL_BY_KEY = new Map<PlayerAttributeFilterKey, string>(
  ATTRIBUTE_FILTER_OPTIONS.map((opt) => [opt.value, opt.label]),
);

export const CANONICAL_IP_ROLES: readonly string[] = Array.from(
  new Set(FM27_TOUCHLINE_ROLES.filter((r) => r.phase === 'in').map((r) => r.name)),
).sort((a, b) => a.localeCompare(b));

export const CANONICAL_OOP_ROLES: readonly string[] = Array.from(
  new Set(FM27_TOUCHLINE_ROLES.filter((r) => r.phase === 'out').map((r) => r.name)),
).sort((a, b) => a.localeCompare(b));

export function getAttributeFilterLabel(key: PlayerAttributeFilterKey): string {
  return ATTRIBUTE_LABEL_BY_KEY.get(key) ?? key.slice(5);
}

export function isFiniteFilterNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function hasActiveNumericRange(range?: NumericRangeFilter): boolean {
  if (!range) return false;
  return isFiniteFilterNumber(range.min) || isFiniteFilterNumber(range.max);
}

export function matchesNumericRange(value: number | null, range?: NumericRangeFilter): boolean {
  if (!range) return true;
  const hasMin = isFiniteFilterNumber(range.min);
  const hasMax = isFiniteFilterNumber(range.max);
  if (!hasMin && !hasMax) return true;
  if (value === null || !Number.isFinite(value)) return false;
  if (hasMin && value < (range.min as number)) return false;
  if (hasMax && value > (range.max as number)) return false;
  return true;
}

export function parseOptionalNumericInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parses numeric inputs including optional K/M suffixes (e.g. "8M" -> 8_000_000,
 * "250k" -> 250_000, "£35,000" -> 35_000) for fee/wage filter inputs.
 */
export function parseCompactMoneyInput(raw: string): number | null {
  const cleaned = raw
    .trim()
    .replace(/[£€$,\s]/g, '')
    .toUpperCase();
  if (!cleaned) return null;
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)([KM])?$/);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return null;
  const suffix = match[2];
  if (suffix === 'M') return Math.round(base * 1_000_000);
  if (suffix === 'K') return Math.round(base * 1_000);
  return base;
}

export function formatInputNumber(value?: number | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

export function formatCompactFeeInput(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  if (value >= 1_000_000 && value % 100_000 === 0) {
    const millions = value / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (value >= 1_000 && value % 1_000 === 0) {
    return `${value / 1_000}K`;
  }
  return String(value);
}

export function readPlayerAttributeValue(
  attributes: Partial<PlayerRecord['attributes']> | undefined,
  key: PlayerAttributeFilterKey,
): number | null {
  if (!attributes) return null;
  const attrName = key.slice(5) as keyof PlayerRecord['attributes'];
  const raw = attributes[attrName];
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
}

export function matchesAttributeRules(
  attributes: Partial<PlayerRecord['attributes']> | undefined,
  rules: readonly AttributeFilterRule[],
): boolean {
  for (const rule of rules) {
    if (!hasActiveNumericRange(rule)) continue;
    const val = readPlayerAttributeValue(attributes, rule.key);
    if (!matchesNumericRange(val, rule)) return false;
  }
  return true;
}

function buildTouchlineRoleMap(phase: 'in' | 'out'): ReadonlyMap<string, TouchlineRoleDefinition> {
  const map = new Map<string, TouchlineRoleDefinition>();
  for (const role of FM27_TOUCHLINE_ROLES) {
    if (role.phase === phase && !map.has(role.name)) {
      map.set(role.name, role);
    }
  }
  return map;
}

const TOUCHLINE_ROLE_BY_PHASE: Record<
  'in' | 'out',
  ReadonlyMap<string, TouchlineRoleDefinition>
> = {
  in: buildTouchlineRoleMap('in'),
  out: buildTouchlineRoleMap('out'),
};

export function resolveTouchlineRoleDefinition(
  roleName: string,
  phase: 'in' | 'out',
): TouchlineRoleDefinition | undefined {
  return TOUCHLINE_ROLE_BY_PHASE[phase].get(roleName);
}

export function scorePlayerRoleFit(
  player: PlayerRecord,
  roleName: string,
  phase: 'in' | 'out',
): number | null {
  const roleDef = resolveTouchlineRoleDefinition(roleName, phase);
  if (!roleDef) return null;
  const fit = computeTouchlineAttributeFit(roleDef, player.attributes);
  return fit !== null && Number.isFinite(fit) ? fit : null;
}
