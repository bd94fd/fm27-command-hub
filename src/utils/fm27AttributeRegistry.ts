/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical FM27 attribute registry mapping every PlayerRecord['attributes'] key
 * to its official FM27 display label and resolving legacy snake_case / display aliases.
 */

import type { PlayerRecord } from '../types/fm27';

export type PlayerAttributeKey = keyof PlayerRecord['attributes'];

/**
 * Official FM27 display label for every canonical PlayerRecord['attributes'] key.
 */
export const FM27_ATTRIBUTE_LABELS: Readonly<Record<PlayerAttributeKey, string>> = {
  // Goalkeeping (11)
  aerialReach: 'Aerial Reach',
  commandOfArea: 'Command of Area',
  communication: 'Communication',
  eccentricity: 'Eccentricity',
  handling: 'Handling',
  kicking: 'Kicking',
  oneOnOnes: 'One on Ones',
  punching: 'Punching',
  reflexes: 'Reflexes',
  rushingOut: 'Rushing Out',
  throwing: 'Throwing',
  // Technical (14)
  corners: 'Corners',
  crossing: 'Crossing',
  dribbling: 'Dribbling',
  finishing: 'Finishing',
  firstTouch: 'First Touch',
  freeKicks: 'Free Kick Taking',
  heading: 'Heading',
  longShots: 'Long Shots',
  longThrows: 'Long Throws',
  marking: 'Marking',
  passing: 'Passing',
  penalties: 'Penalty Taking',
  tackling: 'Tackling',
  technique: 'Technique',
  // Mental (14)
  aggression: 'Aggression',
  anticipation: 'Anticipation',
  bravery: 'Bravery',
  composure: 'Composure',
  concentration: 'Concentration',
  decisions: 'Decisions',
  determination: 'Determination',
  flair: 'Flair',
  leadership: 'Leadership',
  offTheBall: 'Off the Ball',
  positioning: 'Positioning',
  teamwork: 'Teamwork',
  vision: 'Vision',
  workRate: 'Work Rate',
  // Physical (8)
  acceleration: 'Acceleration',
  agility: 'Agility',
  balance: 'Balance',
  jumpingReach: 'Jumping Reach',
  naturalFitness: 'Natural Fitness',
  pace: 'Pace',
  stamina: 'Stamina',
  strength: 'Strength',
};

/**
 * Legacy snake_case priority keys mapped to canonical camelCase PlayerRecord['attributes'] keys.
 */
export const FM27_LEGACY_ATTR_MAP: Readonly<Record<string, PlayerAttributeKey>> = {
  aerial_ability: 'aerialReach',
  aerial_reach: 'aerialReach',
  command_of_area: 'commandOfArea',
  communication: 'communication',
  eccentricity: 'eccentricity',
  handling: 'handling',
  kicking: 'kicking',
  one_on_ones: 'oneOnOnes',
  reflexes: 'reflexes',
  rushing_out: 'rushingOut',
  tendency_to_punch: 'punching',
  punching: 'punching',
  throwing: 'throwing',
  corners: 'corners',
  crossing: 'crossing',
  dribbling: 'dribbling',
  finishing: 'finishing',
  first_touch: 'firstTouch',
  free_kicks: 'freeKicks',
  heading: 'heading',
  long_shots: 'longShots',
  long_throws: 'longThrows',
  marking: 'marking',
  passing: 'passing',
  penalty_taking: 'penalties',
  penalties: 'penalties',
  tackling: 'tackling',
  technique: 'technique',
  aggression: 'aggression',
  anticipation: 'anticipation',
  bravery: 'bravery',
  composure: 'composure',
  concentration: 'concentration',
  decisions: 'decisions',
  determination: 'determination',
  flair: 'flair',
  leadership: 'leadership',
  off_the_ball: 'offTheBall',
  positioning: 'positioning',
  team_work: 'teamwork',
  teamwork: 'teamwork',
  vision: 'vision',
  work_rate: 'workRate',
  acceleration: 'acceleration',
  agility: 'agility',
  balance: 'balance',
  jumping: 'jumpingReach',
  jumping_reach: 'jumpingReach',
  natural_fitness: 'naturalFitness',
  pace: 'pace',
  stamina: 'stamina',
  strength: 'strength',
};

const CANONICAL_KEY_SET: ReadonlySet<string> = new Set(Object.keys(FM27_ATTRIBUTE_LABELS));

const EXTRA_DISPLAY_ALIASES: Readonly<Record<string, PlayerAttributeKey>> = {
  'aerial ability': 'aerialReach',
  'punching (tendency)': 'punching',
  'rushing out (tendency)': 'rushingOut',
  'free kicks': 'freeKicks',
  penalties: 'penalties',
  'off the ball': 'offTheBall',
  'team work': 'teamwork',
  jumping: 'jumpingReach',
};

const NORMALIZED_ALIAS_TO_KEY: ReadonlyMap<string, PlayerAttributeKey> = (() => {
  const map = new Map<string, PlayerAttributeKey>();
  for (const key of Object.keys(FM27_ATTRIBUTE_LABELS) as PlayerAttributeKey[]) {
    map.set(key, key);
    map.set(key.toLowerCase(), key);
    const label = FM27_ATTRIBUTE_LABELS[key];
    map.set(label, key);
    map.set(label.toLowerCase(), key);
  }
  for (const [legacy, canonical] of Object.entries(FM27_LEGACY_ATTR_MAP)) {
    map.set(legacy, canonical);
    map.set(legacy.toLowerCase(), canonical);
  }
  for (const [alias, canonical] of Object.entries(EXTRA_DISPLAY_ALIASES)) {
    map.set(alias, canonical);
    map.set(alias.toLowerCase(), canonical);
  }
  return map;
})();

export function isCanonicalAttributeKey(key: string): key is PlayerAttributeKey {
  return CANONICAL_KEY_SET.has(key);
}

/**
 * Resolves a canonical camelCase key, legacy snake_case key, or FM27 display label
 * to a canonical PlayerRecord['attributes'] key.
 */
export function resolveCanonicalAttributeKey(input: string): PlayerAttributeKey | undefined {
  if (!input) return undefined;
  if (CANONICAL_KEY_SET.has(input)) return input as PlayerAttributeKey;
  const direct = NORMALIZED_ALIAS_TO_KEY.get(input);
  if (direct) return direct;
  return NORMALIZED_ALIAS_TO_KEY.get(input.trim().toLowerCase());
}

/**
 * Returns the official FM27 display label for any canonical key, legacy snake_case key,
 * or display alias.
 */
export function getCanonicalAttributeLabel(input: string): string {
  const key = resolveCanonicalAttributeKey(input);
  if (key) return FM27_ATTRIBUTE_LABELS[key];
  return input.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
