/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared resolver mapping visible RivalPlayerSummary rows (from Relegated Club
 * Raids and RivalSquadDrawer) to RecruitmentTarget records.
 * Strictly zero raw CA or PA — matches existing shortlistOverlayTargets by UID
 * first, otherwise builds a `manual_tracked` fallback from visible fields only.
 */

import {
  clampAttributeValue,
  type PlayerAttributes,
  type RecruitmentTarget,
  type RivalPlayerSummary,
} from '../types/fmSave';
import { monthsBetweenDates } from './contractExpiryHelper';
import { parseFmDate } from './fmDate';

const ALLOWED_VISIBLE_ATTRIBUTE_KEYS: ReadonlySet<keyof PlayerAttributes> = new Set([
  'corners',
  'crossing',
  'dribbling',
  'finishing',
  'firstTouch',
  'freeKickTaking',
  'heading',
  'longShots',
  'longThrows',
  'marking',
  'passing',
  'penaltyTaking',
  'tackling',
  'technique',
  'aggression',
  'anticipation',
  'bravery',
  'composure',
  'concentration',
  'decisions',
  'determination',
  'flair',
  'leadership',
  'offTheBall',
  'positioning',
  'teamwork',
  'vision',
  'workRate',
  'acceleration',
  'agility',
  'balance',
  'jumpingReach',
  'naturalFitness',
  'pace',
  'stamina',
  'strength',
  'aerialReach',
  'commandOfArea',
  'communication',
  'eccentricity',
  'handling',
  'kicking',
  'oneOnOnes',
  'punching',
  'reflexes',
  'rushingOut',
  'throwing',
]);

export interface ResolveRivalTargetOptions {
  clubName?: string;
  clubReputation?: number | null;
  shortlistOverlayTargets?: readonly RecruitmentTarget[];
  saveDate?: string | null;
}

function estimateContractMonths(contractEnd: string | null, saveDate?: string | null): number {
  const contractDate = parseFmDate(contractEnd);
  if (!contractDate) return 0;
  const saveRef = parseFmDate(saveDate, { allowBareYear: false });
  if (!saveRef) return -1;
  return Math.max(0, monthsBetweenDates(saveRef, contractDate));
}

/**
 * Resolves a visible `RivalPlayerSummary` to a `RecruitmentTarget`:
 * 1. Returns the existing target from `shortlistOverlayTargets` when `uid` matches.
 * 2. Otherwise synthesizes a `manual_tracked` fallback strictly from visible scouting
 *    fields with zero raw CA or PA.
 */
export function resolveRivalPlayerToRecruitmentTarget(
  player: RivalPlayerSummary,
  options: ResolveRivalTargetOptions = {},
): RecruitmentTarget {
  const { clubName, clubReputation = null, shortlistOverlayTargets = [], saveDate } = options;

  if (typeof player.uid === 'number' && Number.isFinite(player.uid) && player.uid > 0) {
    const existing = shortlistOverlayTargets.find((target) => target.uid === player.uid);
    if (existing) {
      return existing;
    }
  }

  const attributes: RecruitmentTarget['attributes'] = {};
  if (Array.isArray(player.keyAttributes)) {
    for (const attr of player.keyAttributes) {
      if (!attr || typeof attr.key !== 'string' || typeof attr.value !== 'number') continue;
      if (!Number.isFinite(attr.value)) continue;
      const key = attr.key as keyof PlayerAttributes;
      if (!ALLOWED_VISIBLE_ATTRIBUTE_KEYS.has(key)) continue;
      attributes[key] = clampAttributeValue(attr.value);
    }
  }

  const hasMarketValue =
    typeof player.marketValue === 'number' &&
    Number.isFinite(player.marketValue) &&
    player.marketValue >= 0;
  const wagePw =
    typeof player.wagePw === 'number' && Number.isFinite(player.wagePw) && player.wagePw > 0
      ? Math.round(player.wagePw)
      : null;

  return {
    uid: player.uid,
    name: player.name,
    age: player.age,
    nationality: '',
    primaryPosition: player.position,
    currentClub: clubName?.trim() || undefined,
    shortlistOrigin: 'manual_tracked',
    currentWagePw: wagePw,
    transferValue: hasMarketValue ? Math.round(player.marketValue as number) : null,
    transferValueState: hasMarketValue ? (player.marketValue === 0 ? 'zero' : 'ok') : 'unset',
    isFreeAgent: false,
    contractExpiryMonths: estimateContractMonths(player.contractEnd, saveDate),
    expires: player.contractEnd ?? null,
    demandedWageEur: wagePw ?? 0,
    clubReputation:
      typeof clubReputation === 'number' && Number.isFinite(clubReputation) ? clubReputation : null,
    attributes,
  };
}
