/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared compare-tray rules. Shortlisted targets and current squad members go
 * through the same slot budget, so one tray can hold either kind of player.
 */

import type { RecruitmentTarget } from '../types/fmSave';

export const MAX_COMPARE_TRAY_SIZE = 3;

export type CompareTrayToggleResult = 'added' | 'removed' | 'full';

export interface CompareTrayToggleOutcome {
  targets: RecruitmentTarget[];
  result: CompareTrayToggleResult;
}

export function isTargetInCompareTray(targets: RecruitmentTarget[], uid: number): boolean {
  return targets.some((target) => target.uid === uid);
}

export function toggleCompareTrayEntry(
  targets: RecruitmentTarget[],
  target: RecruitmentTarget,
  maxSize: number = MAX_COMPARE_TRAY_SIZE,
): CompareTrayToggleOutcome {
  if (isTargetInCompareTray(targets, target.uid)) {
    return {
      targets: targets.filter((existing) => existing.uid !== target.uid),
      result: 'removed',
    };
  }
  if (targets.length >= maxSize) {
    return { targets, result: 'full' };
  }
  return { targets: [...targets, target], result: 'added' };
}

export function normalizeCompareTrayEntries(
  targets: readonly RecruitmentTarget[],
  maxSize: number = MAX_COMPARE_TRAY_SIZE,
): RecruitmentTarget[] {
  const seen = new Set<number>();
  const normalized: RecruitmentTarget[] = [];
  for (const entry of targets) {
    if (seen.has(entry.uid)) continue;
    seen.add(entry.uid);
    normalized.push(entry);
    if (normalized.length >= maxSize) break;
  }
  return normalized;
}

export function replaceCompareTraySlot(
  targets: readonly RecruitmentTarget[],
  slotIndex: number,
  nextTarget: RecruitmentTarget,
  maxSize: number = MAX_COMPARE_TRAY_SIZE,
): RecruitmentTarget[] {
  if (slotIndex < 0 || slotIndex >= maxSize) {
    return normalizeCompareTrayEntries(targets, maxSize);
  }
  const next = targets.slice(0, maxSize);
  if (slotIndex < next.length) next[slotIndex] = nextTarget;
  else next.push(nextTarget);
  return normalizeCompareTrayEntries(
    next.filter((entry, index) => index === slotIndex || entry.uid !== nextTarget.uid),
    maxSize,
  );
}

export function removeCompareTrayIndex(
  targets: readonly RecruitmentTarget[],
  slotIndex: number,
): RecruitmentTarget[] {
  if (slotIndex < 0 || slotIndex >= targets.length) {
    return [...targets];
  }
  return targets.filter((_, index) => index !== slotIndex);
}
