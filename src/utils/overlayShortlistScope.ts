/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-heavy-dependency overlay target scoping helper for `CommandHubApp` and
 * `useOverlayShortlistAudit`. Narrows the shortlist candidate pool to only the
 * targets needed by the active modal or drawer while keeping `shortlistAdviceEngine`,
 * `transferAudit`, and `fmPositionParser` out of the eager Hub boot closure.
 */

import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';

export type OverlayPositionBucketCode = 'GK' | 'RB' | 'CB' | 'LB' | 'DM' | 'CM' | 'AM' | 'W' | 'ST';

const isGkPos = (position: string): boolean => /\bGK\b/i.test(String(position ?? '').trim());

const BUCKET_FAM_KEYS: readonly (readonly [OverlayPositionBucketCode, readonly string[]])[] = [
  ['GK', ['gk']],
  ['RB', ['dr', 'rb', 'wbr']],
  ['CB', ['dc', 'cb']],
  ['LB', ['dl', 'lb', 'wbl']],
  ['DM', ['dm']],
  ['CM', ['mc', 'cm']],
  ['AM', ['amc', 'am']],
  ['W', ['amr', 'aml', 'mr', 'ml', 'rw', 'lw']],
  ['ST', ['st', 'stc', 'cf']],
];

function tokenToBucket(token: string): OverlayPositionBucketCode | null {
  if (token === 'GK') return 'GK';
  if (/^(DL|LB|WBL|LWB)$/.test(token)) return 'LB';
  if (/^(DR|RB|WBR|RWB)$/.test(token)) return 'RB';
  if (/^(DC[LR]?|[LR]?CB|SW)$/.test(token)) return 'CB';
  if (/^(DM[CLR]?|CDM|[LR]DM|DMC[LR])$/.test(token)) return 'DM';
  if (/^(MC[LR]?|[LR]?CM)$/.test(token)) return 'CM';
  if (/^(AMC[LR]?|CAM|AM|[LR]AM)$/.test(token)) return 'AM';
  if (/^([LR]M|M[LR]|AM[LR]|[LR]WF?)$/.test(token)) return 'W';
  if (/^(ST[CLR]?|STC[LR]|CF|F)$/.test(token)) return 'ST';
  return null;
}

function parseFirstPrimaryBucketFromText(rawPosition: string): OverlayPositionBucketCode | null {
  const upper = (rawPosition || '').toUpperCase().trim();
  if (!upper) return null;

  for (const segment of upper.split(/[,;]+/)) {
    const paren = /([A-Z]+(?:\s*\/\s*[A-Z]+)*)\s*\(([^)]+)\)/.exec(segment);
    if (paren) {
      const line = paren[1].split('/')[0]?.trim() ?? '';
      const side = paren[2].replace(/[^LRC]/g, '')[0];
      if (line === 'GK' || line === 'DM' || line === 'ST') return line;
      if (line === 'D' || line === 'WB') {
        if (side === 'L') return 'LB';
        if (side === 'R') return 'RB';
        if (line === 'D' && side === 'C') return 'CB';
      }
      if (line === 'M' || line === 'AM') {
        if (side === 'L' || side === 'R') return 'W';
        if (side === 'C') return line === 'AM' ? 'AM' : 'CM';
      }
    }
    for (const token of segment.replace(/[()]/g, ' ').split(/[\s/]+/)) {
      const bucket = token ? tokenToBucket(token) : null;
      if (bucket) return bucket;
    }
  }
  return null;
}

/**
 * Mirrors `resolvePrimaryPositionBucket` in `src/utils/transferAudit.ts` so
 * `PlayerDetailModal` bucket scoping matches `buildBucketPlayersIndex` without
 * importing `transferAudit` or `fmPositionParser`.
 */
export function resolveOverlayPlayerBucket(p: PlayerRecord): OverlayPositionBucketCode {
  const primary = parseFirstPrimaryBucketFromText(p.position);
  const pr = p.positionRatings;
  let bestCode: OverlayPositionBucketCode | null = null;
  let bestScore = -1;

  if (pr && Object.values(pr).some((v) => typeof v === 'number' && v > 1)) {
    const lower: Record<string, number> = {};
    for (const [k, v] of Object.entries(pr)) {
      if (typeof v === 'number') lower[k.toLowerCase()] = v;
    }
    for (const [code, keys] of BUCKET_FAM_KEYS) {
      if (code === 'ST' && !keys.some((k) => k in lower)) continue;
      const fam = Math.max(0, ...keys.map((k) => lower[k] || 0));
      if (fam <= 0) continue;
      const weighted = fam + (primary === code ? 0.5 : 0);
      if (weighted > bestScore) {
        bestScore = weighted;
        bestCode = code;
      }
    }
  }

  if (bestCode && bestScore >= 14) return bestCode;
  return primary ?? bestCode ?? 'CM';
}

/**
 * Mirrors `mapExactSlotToBucketCode(classifyExactPositionSlot(position))` from
 * `src/utils/recruitmentHelpers.ts` + `src/utils/shortlistAdviceEngine.ts`.
 */
export function resolveOverlayTargetBucket(position: string): OverlayPositionBucketCode {
  const p = (position || '').toUpperCase().trim();
  if (!p) return 'CM';
  if (p.includes('GK')) return 'GK';
  if (/\bSTC?\b|\bCF\b|ST\s*\(/i.test(p)) return 'ST';
  if (/(AM|M)\s*\(?[LR]|\b([LR]WF?|[LR]M)\b/.test(p)) return 'W';
  if (/AM\s*\(?C/.test(p)) return 'AM';
  if (/(D|WB)\s*\(?L|\b(LB|LWB)\b/.test(p)) return 'LB';
  if (/(D|WB)\s*\(?R|\b(RB|RWB)\b/.test(p)) return 'RB';
  if (/D\s*\(?C|CB/.test(p)) return 'CB';
  if (p.includes('DM')) return 'DM';
  if (/M\s*\(?C/.test(p)) return 'CM';
  if (p.startsWith('D')) return 'CB';
  if (p.startsWith('A') || p.startsWith('F')) return 'ST';
  return 'CM';
}

export interface ScopeOverlayCandidateTargetsInput {
  candidateTargets: RecruitmentTarget[];
  selectedPlayer: PlayerRecord | null;
  findSimilarPlayer: PlayerRecord | null;
  selectedShortlistTarget: RecruitmentTarget | null;
  compareReplacement: { target: RecruitmentTarget; departingPlayer: PlayerRecord } | null;
}

type OverlayPositionGroup = 'GK' | 'DEF' | 'MID' | 'FWD';

function bucketToOverlayPositionGroup(bucket: OverlayPositionBucketCode): OverlayPositionGroup {
  if (bucket === 'GK') return 'GK';
  if (bucket === 'RB' || bucket === 'CB' || bucket === 'LB') return 'DEF';
  if (bucket === 'ST') return 'FWD';
  return 'MID';
}

function collectPositionGroupsFromText(rawPosition: string, out: Set<OverlayPositionGroup>): void {
  const upper = (rawPosition || '').toUpperCase().trim();
  if (!upper) return;
  for (const segment of upper.split(/[,;]+/)) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const bucket = parseFirstPrimaryBucketFromText(trimmed) ?? resolveOverlayTargetBucket(trimmed);
    const group = bucketToOverlayPositionGroup(bucket);
    if (group !== 'GK') out.add(group);
  }
}

function resolveOutfieldCompatibleGroups(player: PlayerRecord): Set<OverlayPositionGroup> {
  const groups = new Set<OverlayPositionGroup>();
  const primaryGroup = bucketToOverlayPositionGroup(resolveOverlayPlayerBucket(player));
  if (primaryGroup !== 'GK') groups.add(primaryGroup);
  collectPositionGroupsFromText(player.position, groups);
  if (groups.size === 0) groups.add('MID');
  return groups;
}

function targetMatchesOutfieldGroups(
  target: RecruitmentTarget,
  compatibleGroups: ReadonlySet<OverlayPositionGroup>,
): boolean {
  if (isGkPos(target.primaryPosition)) return false;
  const primaryGroup = bucketToOverlayPositionGroup(
    resolveOverlayTargetBucket(target.primaryPosition),
  );
  if (compatibleGroups.has(primaryGroup)) return true;

  const secondary = target.secondaryPositions;
  if (secondary && secondary.length > 0) {
    for (let i = 0; i < secondary.length; i++) {
      const sec = secondary[i];
      if (!sec || isGkPos(sec)) continue;
      const secGroup = bucketToOverlayPositionGroup(resolveOverlayTargetBucket(sec));
      if (compatibleGroups.has(secGroup)) return true;
    }
  }
  return false;
}

export function scopeOverlayCandidateTargets({
  candidateTargets,
  selectedPlayer,
  findSimilarPlayer,
  selectedShortlistTarget,
  compareReplacement,
}: ScopeOverlayCandidateTargetsInput): RecruitmentTarget[] {
  if (!selectedPlayer && !findSimilarPlayer && !selectedShortlistTarget && !compareReplacement) {
    return candidateTargets;
  }

  const pushUnique = (list: RecruitmentTarget[], seen: Set<number>, t: RecruitmentTarget) => {
    if (!seen.has(t.uid)) {
      seen.add(t.uid);
      list.push(t);
    }
  };

  const explicit: RecruitmentTarget[] = [];
  const explicitUids = new Set<number>();
  for (const t of [selectedShortlistTarget, compareReplacement?.target]) {
    if (t) {
      pushUnique(explicit, explicitUids, candidateTargets.find((c) => c.uid === t.uid) ?? t);
    }
  }

  if (!findSimilarPlayer && !selectedPlayer) return explicit;

  const scoped: RecruitmentTarget[] = [];
  const seen = new Set<number>();
  const sourceIsGk = findSimilarPlayer ? isGkPos(findSimilarPlayer.position) : false;
  const compatibleOutfieldGroups =
    findSimilarPlayer && !sourceIsGk ? resolveOutfieldCompatibleGroups(findSimilarPlayer) : null;
  const playerBucket =
    !findSimilarPlayer && selectedPlayer ? resolveOverlayPlayerBucket(selectedPlayer) : null;

  for (let i = 0; i < candidateTargets.length; i++) {
    const t = candidateTargets[i];
    const match = findSimilarPlayer
      ? sourceIsGk
        ? isGkPos(t.primaryPosition)
        : targetMatchesOutfieldGroups(t, compatibleOutfieldGroups!)
      : resolveOverlayTargetBucket(t.primaryPosition) === playerBucket;
    if (match) pushUnique(scoped, seen, t);
  }
  for (const t of explicit) pushUnique(scoped, seen, t);
  return scoped;
}
