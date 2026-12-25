/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared pure deduplicating merger for FM27 recruitment target lists
 * (in-game shortlist, manually tracked targets, and imported scouting views).
 */

import type { RecruitmentTarget } from '../types/fmSave';

export function normalizeRecruitmentTargetName(name: string | null | undefined): string {
  return typeof name === 'string' ? name.trim().toLowerCase() : '';
}

/**
 * Merges one or more recruitment target lists in precedence order without
 * mutating any input array. Earlier lists win on duplicate numeric `uid` or
 * normalized lowercase player name; every unique target from subsequent lists
 * is appended in order.
 */
export function mergeRecruitmentTargets(
  ...lists: ReadonlyArray<readonly RecruitmentTarget[] | null | undefined>
): RecruitmentTarget[] {
  const seenUids = new Set<number>();
  const seenNames = new Set<string>();
  const merged: RecruitmentTarget[] = [];
  for (const list of lists) {
    if (!Array.isArray(list) || list.length === 0) continue;
    for (const target of list) {
      if (!target) continue;
      const hasUid =
        typeof target.uid === 'number' && Number.isFinite(target.uid) && target.uid > 0;
      const normalizedName = normalizeRecruitmentTargetName(target.name);
      if (hasUid && seenUids.has(target.uid)) continue;
      if (normalizedName && seenNames.has(normalizedName)) continue;
      if (hasUid) seenUids.add(target.uid);
      if (normalizedName) seenNames.add(normalizedName);
      merged.push(target);
    }
  }
  return merged;
}
