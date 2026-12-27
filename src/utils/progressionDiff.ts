/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PlayerRecord } from '../types/fm27';
import type { FormerPlayerRecord, FormerPlayerStatus, RecruitmentTarget } from '../types/fmSave';
import { publishCrossTabUpdate } from '../services/crossTabSync';
import { isValidAttribute, readValidAttribute } from './attributeValidity';
import { isAgeAtMost } from './ageValidity';
import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeStringStorage,
  type StorageLike,
} from './browserStorage';
import { evaluatePlayerClubDna, loadPersistedClubDnaWeights } from './clubDnaEngine';
import { monthsBetweenDates } from './contractExpiryHelper';
import { FM27_ATTRIBUTE_LABELS, isCanonicalAttributeKey } from './fm27AttributeRegistry';
import { parseFmDate } from './fmDate';
import { DEFAULT_CURRENCY_SYMBOL, formatClubMoney, type CurrencySymbol } from './formatting';
import { isGoalkeeperPosition } from './goalkeeperHelpers';
import { evaluatePlayerMetaScore } from './metaScoreEngine';
import { isLoanedOutSquadPlayer, resolveSquadUnitFromPlayer } from './squadPoolSummary';
import type {
  AgentQuoteDismissReason,
  ShortlistAgentQuote,
  ShortlistAgentQuoteMap,
} from './shortlistAgentQuotesSchema';
import {
  compareProgressionSnapshots,
  FM27_PROGRESSION_ARCHIVE_KEY,
  MAX_PROGRESSION_SNAPSHOTS,
  MAX_WORLDWIDE_U18_SNAPSHOT_ENTRIES,
  normalizeProgressionArchive,
  sortProgressionArchiveChronologically,
  type FormerPlayerProgressionSnapshot,
  type PlayerProgressionSnapshot,
  type ProgressionMentoringGroupSnapshot,
  type ProgressionSnapshot,
  type ShortlistTargetSnapshot,
  type ShortlistTargetValueState,
  type WorldwideU18IntakeSnapshot,
} from './progressionArchiveSchema';
import { readValidTransferValue } from './valuationGuards';

export {
  FM27_PROGRESSION_ARCHIVE_KEY,
  isGoalkeeperPosition,
  MAX_PROGRESSION_SNAPSHOTS,
  MAX_WORLDWIDE_U18_SNAPSHOT_ENTRIES,
  sortProgressionArchiveChronologically,
  type FormerPlayerProgressionSnapshot,
  type PlayerProgressionSnapshot,
  type ProgressionMentoringGroupSnapshot,
  type ProgressionSnapshot,
  type ShortlistTargetSnapshot,
  type ShortlistTargetValueState,
  type WorldwideU18IntakeSnapshot,
};

export type { StorageLike };

const GK_ONLY_ATTRIBUTES = new Set([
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

const OUTFIELD_ONLY_NOISE_FOR_GK = new Set([
  'corners',
  'crossing',
  'dribbling',
  'finishing',
  'flair',
  'freeKicks',
  'heading',
  'longShots',
  'longThrows',
  'marking',
  'offTheBall',
  'penalties',
  'tackling',
  'technique',
]);

const UNIVERSAL_KEY_ATTRIBUTES = new Set([
  'pace',
  'acceleration',
  'stamina',
  'determination',
  'decisions',
  'composure',
  'anticipation',
  'workRate',
]);

export function formatAttributeLabel(attrKey: string): string {
  if (isCanonicalAttributeKey(attrKey)) return FM27_ATTRIBUTE_LABELS[attrKey];
  // Fallback humanizer for any future camelCase or snake_case attribute key
  return attrKey
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/**
 * Filters out goalkeeper-only attributes on outfield players and irrelevant
 * outfield-only attributes (finishing, crossing, long throws, etc.) on goalkeepers.
 */
export function isAttributeRelevantForPosition(attrKey: string, position: string): boolean {
  const isGk = isGoalkeeperPosition(position);
  if (isGk) {
    return !OUTFIELD_ONLY_NOISE_FOR_GK.has(attrKey);
  }
  return !GK_ONLY_ATTRIBUTES.has(attrKey);
}

/**
 * Flags attributes that meaningfully impact match performance for a given position
 * (physical engine + core mental + position-defining technical/GK skills).
 */
export function isKeyRoleAttribute(attrKey: string, position: string): boolean {
  const pos = (position || '').toUpperCase();
  if (isGoalkeeperPosition(pos)) {
    return (
      attrKey === 'reflexes' ||
      attrKey === 'handling' ||
      attrKey === 'aerialReach' ||
      attrKey === 'oneOnOnes' ||
      attrKey === 'commandOfArea' ||
      attrKey === 'positioning' ||
      attrKey === 'decisions' ||
      attrKey === 'agility' ||
      attrKey === 'kicking' ||
      attrKey === 'concentration' ||
      attrKey === 'determination'
    );
  }
  if (UNIVERSAL_KEY_ATTRIBUTES.has(attrKey)) return true;
  if (/\bST\b|\bSTC\b|\bCF\b/.test(pos)) {
    return (
      attrKey === 'finishing' ||
      attrKey === 'offTheBall' ||
      attrKey === 'firstTouch' ||
      attrKey === 'dribbling' ||
      attrKey === 'jumpingReach' ||
      attrKey === 'strength'
    );
  }
  if (/\bD\s*\([RLC]*C|\bDC\b|\bCB\b/.test(pos)) {
    return (
      attrKey === 'jumpingReach' ||
      attrKey === 'tackling' ||
      attrKey === 'marking' ||
      attrKey === 'positioning' ||
      attrKey === 'strength' ||
      attrKey === 'concentration' ||
      attrKey === 'heading'
    );
  }
  if (/\b(D|WB)\s*\([RL]|\bDL\b|\bDR\b|\bWBL\b|\bWBR\b/.test(pos)) {
    return (
      attrKey === 'tackling' ||
      attrKey === 'marking' ||
      attrKey === 'positioning' ||
      attrKey === 'crossing' ||
      attrKey === 'dribbling' ||
      attrKey === 'passing'
    );
  }
  if (/\bDM\b|\bMC\b|\bCM\b|\bM\s*\(C/.test(pos)) {
    return (
      attrKey === 'passing' ||
      attrKey === 'firstTouch' ||
      attrKey === 'vision' ||
      attrKey === 'tackling' ||
      attrKey === 'positioning' ||
      attrKey === 'technique'
    );
  }
  // Wingers / Attacking Mids
  return (
    attrKey === 'dribbling' ||
    attrKey === 'firstTouch' ||
    attrKey === 'passing' ||
    attrKey === 'crossing' ||
    attrKey === 'offTheBall' ||
    attrKey === 'finishing' ||
    attrKey === 'vision' ||
    attrKey === 'agility'
  );
}

export type ProgressionImpactTier = 'major' | 'key' | 'minor';

export interface AttributeDeltaEntry {
  uid: number;
  playerName: string;
  position: string;
  age: number;
  attributeName: string;
  attributeLabel: string;
  isKeyStat: boolean;
  impactTier: ProgressionImpactTier;
  fromValue: number;
  toValue: number;
  delta: number;
}

export interface PlayerProgressionSummary {
  uid: number;
  playerName: string;
  position: string;
  age: number;
  netDelta: number;
  totalRises: number;
  totalFalls: number;
  majorCount: number;
  keyCount: number;
  minorCount: number;
  impactScore: number;
  meaningfulDeltas: AttributeDeltaEntry[];
  minorDeltas: AttributeDeltaEntry[];
  deltas: AttributeDeltaEntry[];
  /** R716: True when the player left the club between baseline and latest save. */
  isDeparted?: boolean;
  formerStatus?: FormerPlayerStatus;
  currentClub?: string | null;
  parentClub?: string | null;
}

export interface YouthIntakeFlag {
  uid: number;
  playerName: string;
  position: string;
  age: number;
  isYouthIntakeHighlight: boolean;
  abilityStars: number;
  potentialStars: number;
  clubDnaFitPct: number | null;
  bestArchetypeShortLabel: string;
  physicalEngineScore: number;
  determination: number;
  pace: number;
}

/**
 * R768: Ranked external U18 intake arrival detected across consecutive saves.
 * Strictly visible metrics only (zero raw CA/PA).
 */
export interface WorldwideNewgenRadarEntry {
  uid: number;
  playerName: string;
  position: string;
  age: number;
  currentClub: string | null;
  nationality: string | null;
  metaScore: number | null;
  clubDnaFitPct: number | null;
  bestArchetypeShortLabel: string;
  physicalEngineScore: number;
  determination: number;
  pace: number;
  transferValue: number | null;
  transferValueState?: ShortlistTargetValueState;
}

export interface WorldwideIntakeWaveSummary {
  /** False when either snapshot predates R768 worldwideU18Intake indexing. */
  available: boolean;
  totalNewArrivals: number;
  clubCount: number;
  topProspect: WorldwideNewgenRadarEntry | null;
}

export interface PersonalityTransitionEntry {
  uid: number;
  playerName: string;
  position: string;
  age: number;
  fromPersonality: string;
  toPersonality: string;
  mentoringGroupLabel: string | null;
  determinationDelta: number | null;
}

export interface MentoringCohortMetrics {
  youngsterCount: number;
  avgDeterminationDelta: number | null;
  improvedCount: number;
  declinedCount: number;
  personalityShiftCount: number;
}

export interface MentoringGroupProgressSummary {
  groupLabel: string;
  youngsterCount: number;
  avgDeterminationDelta: number | null;
  personalityShiftCount: number;
}

export interface MentoringProgressComparison {
  hasMentoringData: boolean;
  mentored: MentoringCohortMetrics;
  unmentored: MentoringCohortMetrics;
  byGroup: MentoringGroupProgressSummary[];
  personalityTransitions: PersonalityTransitionEntry[];
}

export const STALLED_U23_MIN_DAYS = 90;
export const STALLED_U23_MIN_COMPARABLE_ATTRIBUTES = 4;

export type StalledU23ActionTag =
  'Loan Out' | 'Increase Minutes' | 'Recall / Review Loan' | 'Sell-High';

/**
 * R802: Stalled U23 prospect detected across a multi-save comparison window.
 * Strictly visible FM27 attributes, star ratings, role-fit, minutes, and loan status only
 * (zero raw CA/PA or hidden attributes).
 */
export interface StalledU23Prospect {
  uid: number;
  playerName: string;
  position: string;
  age: number;
  abilityStars: number;
  potentialStars: number;
  starHeadroom: number;
  netDelta: number;
  keyAttributeNetDelta: number;
  roleFitPct: number | null;
  roleFitDelta: number;
  minutes: number | null;
  squadUnit: string | null;
  onLoan: boolean;
  actionTag: StalledU23ActionTag;
}

export interface ComputeProgressionDiffOptions {
  /** Optional current-save players used to enrich visible minutes, squad unit, and loan status. */
  players?: readonly PlayerRecord[];
  /** Number of archived snapshots spanning the comparison window (fallback when save dates are missing). */
  snapshotSpanCount?: number;
}

export interface ProgressionDiffReport {
  baselineSaveDate: string;
  latestSaveDate: string;
  /** R802: Elapsed in-game days between baselineSaveDate and latestSaveDate, or null when dates cannot be parsed. */
  elapsedDays: number | null;
  risers: AttributeDeltaEntry[];
  fallers: AttributeDeltaEntry[];
  majorShiftsCount: number;
  filteredIrrelevantCount: number;
  playerSummaries: PlayerProgressionSummary[];
  /** R716: Former club players who left between baseline and latest save with visible post-exit attribute diffs. */
  departedPlayerSummaries: PlayerProgressionSummary[];
  /** R802: U23 prospects with flat or negative visible growth over >= 90 in-game days (or >= 2 snapshots without dates). */
  stalledU23Prospects: StalledU23Prospect[];
  mentoringDeterminationJumps: AttributeDeltaEntry[];
  mentoringProgress: MentoringProgressComparison;
  newgenRadar: YouthIntakeFlag[];
  youthIntakeHighlights: YouthIntakeFlag[];
  /** R768: Ranked brand-new external U18 prospects detected since baseline save. */
  worldwideNewgenRadar: WorldwideNewgenRadarEntry[];
  /** R768: Compact intake wave summary (availability, count, club count, top prospect). */
  worldwideIntakeWave: WorldwideIntakeWaveSummary;
}

/**
 * Extracts only numeric camelCase attributes (1-20) from a PlayerRecord.
 * Explicitly excludes any raw CA/PA fields.
 */
function extractNumericCamelCaseAttributes(
  attrs: PlayerRecord['attributes'] | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!attrs || typeof attrs !== 'object') return out;
  for (const [key, val] of Object.entries(attrs)) {
    if (key.includes('_')) continue;
    const lower = key.toLowerCase();
    if (
      lower === 'ca' ||
      lower === 'pa' ||
      lower === 'currentability' ||
      lower === 'potentialability'
    ) {
      continue;
    }
    const valid = readValidAttribute(val);
    if (valid !== null) {
      out[key] = valid;
    }
  }
  return out;
}

/**
 * Computes the FM27 Physical Engine Score (0-100) from valid 1-20 attributes
 * without substituting fabricated defaults when attributes are unencoded.
 */
function computeSnapshotPhysicalEngineScore(attrs: Record<string, number>): number {
  const entries: Array<[number | null, number]> = [
    [readValidAttribute(attrs.pace), 1.4],
    [readValidAttribute(attrs.acceleration), 1.5],
    [readValidAttribute(attrs.jumpingReach), 1.1],
    [readValidAttribute(attrs.stamina), 1.0],
  ];
  let weightedSum = 0;
  let totalWeight = 0;
  for (const [val, weight] of entries) {
    if (val !== null) {
      weightedSum += val * weight;
      totalWeight += weight;
    }
  }
  if (totalWeight === 0) return 0;
  const normalized = (weightedSum / totalWeight) * 5;
  return Math.min(100, Math.max(0, Math.round(normalized)));
}

/**
 * Estimates relative 1.0-5.0 star ratings from visible 1-20 attributes when an older
 * snapshot did not store abilityStars/potentialStars (strictly zero raw CA/PA).
 */
function estimateStarsFromVisibleAttributes(
  attrs: Record<string, number>,
  age: number,
): { abilityStars: number; potentialStars: number } | null {
  const vals = Object.values(attrs).filter(
    (v) => typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 20,
  );
  if (vals.length === 0) return null;
  const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
  const rawAbility = Math.min(5, Math.max(1, 1.5 + (avg - 8) * 0.35));
  const abilityStars = Math.round(rawAbility * 2) / 2;
  const youthRoom = isAgeAtMost(age, 18) ? 1.5 : isAgeAtMost(age, 21) ? 1.0 : 0.5;
  const potentialStars = Math.min(5, Math.max(abilityStars, abilityStars + youthRoom));
  return { abilityStars, potentialStars };
}

function extractMinReleaseClause(target: RecruitmentTarget): number | null {
  const clauses = target.contractDetails?.releaseClauses;
  if (!Array.isArray(clauses) || clauses.length === 0) return null;
  const amounts = clauses
    .map((c) => c.amount)
    .filter(
      (amount): amount is number =>
        typeof amount === 'number' && Number.isFinite(amount) && amount > 0,
    );
  if (amounts.length === 0) return null;
  return Math.round(Math.min(...amounts));
}

function buildShortlistTargetSnapshots(
  recruitmentTargets?: readonly RecruitmentTarget[],
): Record<number, ShortlistTargetSnapshot> | undefined {
  if (!recruitmentTargets || recruitmentTargets.length === 0) return undefined;
  const byUid: Record<number, ShortlistTargetSnapshot> = {};
  let count = 0;

  for (const target of recruitmentTargets) {
    if (typeof target.uid !== 'number' || !Number.isFinite(target.uid) || target.uid <= 0) {
      continue;
    }
    const cleanUid = Math.round(target.uid);
    const currentClub =
      typeof target.currentClub === 'string' && target.currentClub.trim()
        ? target.currentClub.trim()
        : undefined;
    const transferValue =
      typeof target.transferValue === 'number' && Number.isFinite(target.transferValue)
        ? Math.round(target.transferValue)
        : null;
    const currentWagePw =
      typeof target.currentWagePw === 'number' && Number.isFinite(target.currentWagePw)
        ? Math.round(target.currentWagePw)
        : null;
    const contractExpiryMonths =
      typeof target.contractExpiryMonths === 'number' &&
      Number.isFinite(target.contractExpiryMonths)
        ? Math.max(0, Math.round(target.contractExpiryMonths))
        : 0;
    const expires =
      typeof target.expires === 'string' && target.expires.trim()
        ? target.expires.trim()
        : undefined;

    byUid[cleanUid] = {
      uid: cleanUid,
      name: target.name.trim() || `Target ${cleanUid}`,
      ...(currentClub ? { currentClub } : {}),
      transferValue,
      ...(target.transferValueState ? { transferValueState: target.transferValueState } : {}),
      currentWagePw,
      contractExpiryMonths,
      ...(expires ? { expires } : {}),
      isFreeAgent: Boolean(target.isFreeAgent),
      minReleaseClause: extractMinReleaseClause(target),
    };
    count += 1;
  }

  return count > 0 ? byUid : undefined;
}

function compareWorldwideU18Rank(
  a: Pick<
    WorldwideU18IntakeSnapshot,
    'metaScore' | 'clubDnaFitPct' | 'determination' | 'physicalEngineScore' | 'age' | 'name'
  >,
  b: Pick<
    WorldwideU18IntakeSnapshot,
    'metaScore' | 'clubDnaFitPct' | 'determination' | 'physicalEngineScore' | 'age' | 'name'
  >,
): number {
  return (
    (b.metaScore ?? -1) - (a.metaScore ?? -1) ||
    (b.clubDnaFitPct ?? -1) - (a.clubDnaFitPct ?? -1) ||
    b.determination - a.determination ||
    b.physicalEngineScore - a.physicalEngineScore ||
    a.age - b.age ||
    a.name.localeCompare(b.name)
  );
}

/**
 * R768: Builds a compact visible-only U18 worldwide intake index from external
 * recruitment targets aged <= 18 outside the managed squad. Sanitizes attributes
 * via `extractNumericCamelCaseAttributes` (strictly zero raw CA/PA) and persists
 * only precomputed visible metrics (never raw 36-attribute maps).
 */
interface WorldwideU18IntakeBuildResult {
  intake: Record<number, WorldwideU18IntakeSnapshot>;
  seenUids: number[];
}

function buildWorldwideU18IntakeSnapshots(
  recruitmentTargets: readonly RecruitmentTarget[] | undefined,
  managedSquadUids: ReadonlySet<number>,
  storage?: StorageLike | null,
): WorldwideU18IntakeBuildResult | undefined {
  if (!Array.isArray(recruitmentTargets) || recruitmentTargets.length === 0) return undefined;
  const dnaWeights = loadPersistedClubDnaWeights(storage);
  const entries: WorldwideU18IntakeSnapshot[] = [];
  const seenUids = new Set<number>();

  for (const target of recruitmentTargets) {
    if (typeof target.uid !== 'number' || !Number.isFinite(target.uid) || target.uid <= 0) {
      continue;
    }
    const cleanUid = Math.round(target.uid);
    if (seenUids.has(cleanUid) || managedSquadUids.has(cleanUid)) continue;
    if (!isAgeAtMost(target.age, 18)) continue;
    seenUids.add(cleanUid);

    const age = Math.round(target.age as number);
    const name = (target.name || '').trim() || `Target ${cleanUid}`;
    const position = (target.primaryPosition || '').trim() || 'MID';
    const currentClub =
      typeof target.currentClub === 'string' && target.currentClub.trim()
        ? target.currentClub.trim().slice(0, 96)
        : undefined;
    const nationality =
      typeof target.nationality === 'string' && target.nationality.trim()
        ? target.nationality.trim().slice(0, 64)
        : undefined;

    const sanitizedAttrs = extractNumericCamelCaseAttributes(
      target.attributes as PlayerRecord['attributes'] | undefined,
    );
    const metaEval = evaluatePlayerMetaScore({
      position,
      age,
      attributes: sanitizedAttrs as PlayerRecord['attributes'],
    } as PlayerRecord);
    const dnaEval = evaluatePlayerClubDna(
      position,
      sanitizedAttrs as Partial<PlayerRecord['attributes']>,
      dnaWeights,
    );
    const physicalEngineScore = computeSnapshotPhysicalEngineScore(sanitizedAttrs);
    const determination = readValidAttribute(sanitizedAttrs.determination) ?? 0;
    const pace = readValidAttribute(sanitizedAttrs.pace) ?? 0;
    const transferValueState =
      target.transferValueState === 'ok' ||
      target.transferValueState === 'capped' ||
      target.transferValueState === 'unset' ||
      target.transferValueState === 'zero'
        ? target.transferValueState
        : undefined;
    const validTransferValue = readValidTransferValue({
      transferValue: target.transferValue,
      transferValueState,
    });
    const transferValue = validTransferValue !== null ? Math.round(validTransferValue) : null;

    entries.push({
      uid: cleanUid,
      name: name.slice(0, 120),
      position: position.slice(0, 48),
      age,
      ...(currentClub ? { currentClub } : {}),
      ...(nationality ? { nationality } : {}),
      metaScore: metaEval.metaScore,
      clubDnaFitPct: dnaEval.overallDnaScore,
      bestArchetypeShortLabel: dnaEval.bestArchetypeShortLabel,
      physicalEngineScore,
      determination,
      pace,
      transferValue,
      ...(transferValueState ? { transferValueState } : {}),
    });
  }

  if (entries.length > MAX_WORLDWIDE_U18_SNAPSHOT_ENTRIES) {
    entries.sort(compareWorldwideU18Rank);
    entries.length = MAX_WORLDWIDE_U18_SNAPSHOT_ENTRIES;
  }

  const byUid: Record<number, WorldwideU18IntakeSnapshot> = {};
  for (const entry of entries) {
    byUid[entry.uid] = entry;
  }
  return { intake: byUid, seenUids: Array.from(seenUids) };
}

function buildMentoringGroupSnapshots(
  mentoringGroups?: readonly ProgressionMentoringGroupSnapshot[],
): ProgressionMentoringGroupSnapshot[] | undefined {
  if (!mentoringGroups || mentoringGroups.length === 0) return undefined;
  const result: ProgressionMentoringGroupSnapshot[] = [];
  for (let i = 0; i < mentoringGroups.length; i += 1) {
    const group = mentoringGroups[i];
    if (!group || !Array.isArray(group.members)) continue;
    const members = group.members
      .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
      .map((m) => m.trim().slice(0, 120));
    if (members.length === 0) continue;
    const groupNumber =
      typeof group.groupNumber === 'number' &&
      Number.isFinite(group.groupNumber) &&
      group.groupNumber > 0
        ? Math.round(group.groupNumber)
        : result.length + 1;
    const label =
      typeof group.label === 'string' && group.label.trim()
        ? group.label.trim().slice(0, 80)
        : `Group ${groupNumber}`;
    result.push({ groupNumber, label, members });
    if (result.length >= 16) break;
  }
  return result.length > 0 ? result : undefined;
}

export interface ProgressionClubBudgets {
  wageBudgetWeekly?: number | null;
  transferBudget?: number | null;
}

/**
 * Builds a compact progression snapshot keyed by numeric player `uid`,
 * optionally including visible-only shortlist target market snapshots,
 * active mentoring groups, and club budget baselines (zero raw CA/PA).
 */
function buildFormerPlayerSnapshots(
  formerPlayers?: readonly FormerPlayerRecord[],
): Record<number, FormerPlayerProgressionSnapshot> | undefined {
  if (!Array.isArray(formerPlayers) || formerPlayers.length === 0) return undefined;
  const out: Record<number, FormerPlayerProgressionSnapshot> = {};
  let count = 0;
  for (const fp of formerPlayers) {
    if (typeof fp.uid !== 'number' || !Number.isFinite(fp.uid) || fp.uid <= 0) continue;
    const cleanUid = Math.round(fp.uid);
    const abilityStars =
      typeof fp.ability === 'number' && Number.isFinite(fp.ability) && fp.ability > 0
        ? Math.min(5, fp.ability)
        : undefined;
    out[cleanUid] = {
      uid: cleanUid,
      name: (fp.name || '').trim(),
      position: (fp.position || '').trim(),
      age: typeof fp.age === 'number' && Number.isFinite(fp.age) ? Math.round(fp.age) : 0,
      status: fp.status,
      ...(fp.currentClub ? { currentClub: fp.currentClub } : {}),
      ...(fp.onLoan === true ? { onLoan: true } : {}),
      ...(fp.parentClub ? { parentClub: fp.parentClub } : {}),
      ...(fp.isFreeAgent === true ? { isFreeAgent: true } : {}),
      ...(abilityStars !== undefined ? { abilityStars } : {}),
      attributes: extractNumericCamelCaseAttributes(
        fp.attributes as PlayerRecord['attributes'] | undefined,
      ),
    };
    count += 1;
    if (count >= 150) break;
  }
  return count > 0 ? out : undefined;
}

export function buildProgressionSnapshot(
  saveDate: string,
  clubName: string,
  players: PlayerRecord[],
  capturedAt: string = new Date().toISOString(),
  recruitmentTargets?: readonly RecruitmentTarget[],
  mentoringGroups?: readonly ProgressionMentoringGroupSnapshot[],
  clubBudgets?: ProgressionClubBudgets | null,
  formerPlayers?: readonly FormerPlayerRecord[],
  storage?: StorageLike | null,
): ProgressionSnapshot {
  const playersByUid: Record<number, PlayerProgressionSnapshot> = {};

  for (const p of players) {
    if (p.onTrial) {
      continue;
    }
    if (typeof p.uid !== 'number' || !Number.isFinite(p.uid) || p.uid <= 0) {
      continue;
    }
    const abilityStars =
      typeof p.ability === 'number' && Number.isFinite(p.ability) && p.ability > 0
        ? Math.min(5, p.ability)
        : undefined;
    const potentialStars =
      typeof p.potential === 'number' && Number.isFinite(p.potential) && p.potential > 0
        ? Math.min(5, Math.max(abilityStars ?? 0, p.potential))
        : undefined;
    const personality =
      typeof p.personality === 'string' && p.personality.trim()
        ? p.personality.trim().slice(0, 64)
        : undefined;
    const transferValue =
      typeof p.marketValue === 'number' && Number.isFinite(p.marketValue)
        ? Math.round(p.marketValue)
        : undefined;
    const transferValueState: ShortlistTargetValueState | undefined =
      p.marketValueState === 'ok' ||
      p.marketValueState === 'capped' ||
      p.marketValueState === 'unset' ||
      p.marketValueState === 'zero'
        ? p.marketValueState
        : p.marketValueCapped === true
          ? 'capped'
          : undefined;
    playersByUid[p.uid] = {
      uid: p.uid,
      name: p.name,
      position: p.position,
      age: p.age,
      ...(personality ? { personality } : {}),
      ...(abilityStars !== undefined ? { abilityStars } : {}),
      ...(potentialStars !== undefined ? { potentialStars } : {}),
      ...(p.onLoan === true ? { onLoan: true } : {}),
      ...(transferValue !== undefined ? { transferValue } : {}),
      ...(transferValueState ? { transferValueState } : {}),
      attributes: extractNumericCamelCaseAttributes(p.attributes),
    };
  }

  const managedSquadUids = new Set<number>();
  for (const p of players) {
    if (typeof p.uid === 'number' && Number.isFinite(p.uid) && p.uid > 0) {
      managedSquadUids.add(Math.round(p.uid));
    }
  }
  const formerPlayerSnapshots = buildFormerPlayerSnapshots(formerPlayers);
  const shortlistTargets = buildShortlistTargetSnapshots(recruitmentTargets);
  const worldwideU18 = buildWorldwideU18IntakeSnapshots(
    recruitmentTargets,
    managedSquadUids,
    storage,
  );
  const normalizedMentoringGroups = buildMentoringGroupSnapshots(mentoringGroups);
  const clubWageBudgetWeekly =
    typeof clubBudgets?.wageBudgetWeekly === 'number' &&
    Number.isFinite(clubBudgets.wageBudgetWeekly) &&
    clubBudgets.wageBudgetWeekly >= 0
      ? Math.round(clubBudgets.wageBudgetWeekly)
      : undefined;
  const clubTransferBudget =
    typeof clubBudgets?.transferBudget === 'number' &&
    Number.isFinite(clubBudgets.transferBudget) &&
    clubBudgets.transferBudget >= 0
      ? Math.round(clubBudgets.transferBudget)
      : undefined;

  return {
    saveDate: saveDate.trim() || 'Unknown Date',
    clubName: clubName.trim() || 'Managed Club',
    capturedAt,
    players: playersByUid,
    ...(formerPlayerSnapshots ? { formerPlayers: formerPlayerSnapshots } : {}),
    ...(shortlistTargets ? { shortlistTargets } : {}),
    ...(worldwideU18 !== undefined
      ? {
          worldwideU18Intake: worldwideU18.intake,
          worldwideU18SeenUids: worldwideU18.seenUids,
        }
      : {}),
    ...(normalizedMentoringGroups ? { mentoringGroups: normalizedMentoringGroups } : {}),
    ...(clubWageBudgetWeekly !== undefined ? { clubWageBudgetWeekly } : {}),
    ...(clubTransferBudget !== undefined ? { clubTransferBudget } : {}),
  };
}

interface CachedArchive {
  raw: string;
  parsed: ProgressionSnapshot[];
}

const progressionArchiveCache = new WeakMap<StorageLike, CachedArchive>();

/**
 * Loads the rolling progression snapshot archive from storage.
 */
export function loadProgressionArchive(storage?: StorageLike | null): ProgressionSnapshot[] {
  const store = storage === undefined ? resolveBrowserStorage() : storage;
  if (!store) return [];

  try {
    const raw = store.getItem(FM27_PROGRESSION_ARCHIVE_KEY);
    if (!raw) {
      progressionArchiveCache.delete(store);
      return [];
    }
    const cached = progressionArchiveCache.get(store);
    if (cached && cached.raw === raw) {
      return cached.parsed;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      progressionArchiveCache.delete(store);
      return [];
    }
    const valid = normalizeProgressionArchive(parsed);
    progressionArchiveCache.set(store, { raw, parsed: valid });
    return valid;
  } catch {
    progressionArchiveCache.delete(store);
    return [];
  }
}

function hasWorldwideU18Payload(snapshot: ProgressionSnapshot): boolean {
  return snapshot.worldwideU18Intake !== undefined || snapshot.worldwideU18SeenUids !== undefined;
}

function stripWorldwideU18Payload(snapshot: ProgressionSnapshot): ProgressionSnapshot {
  if (!hasWorldwideU18Payload(snapshot)) return snapshot;
  const copy: ProgressionSnapshot = { ...snapshot };
  delete copy.worldwideU18Intake;
  delete copy.worldwideU18SeenUids;
  return copy;
}

function stripShortlistTargetsPayload(snapshot: ProgressionSnapshot): ProgressionSnapshot {
  if (snapshot.shortlistTargets === undefined) return snapshot;
  const copy: ProgressionSnapshot = { ...snapshot };
  delete copy.shortlistTargets;
  return copy;
}

/**
 * Persists the rolling progression archive, capping at MAX_PROGRESSION_SNAPSHOTS
 * and automatically trimming optional worldwide U18 intake and shortlist target
 * payloads before pruning oldest entries if `QuotaExceededError` is thrown.
 */
export function saveProgressionArchive(
  archive: ProgressionSnapshot[],
  storage?: StorageLike | null,
): {
  saved: boolean;
  ok: boolean;
  quotaExceeded: boolean;
  unavailable: boolean;
  prunedCount: number;
  count: number;
} {
  const store = storage === undefined ? resolveBrowserStorage() : storage;
  const working = archive.slice(-MAX_PROGRESSION_SNAPSHOTS);
  let prunedCount = Math.max(0, archive.length - working.length);

  if (!store) {
    return {
      saved: false,
      ok: false,
      quotaExceeded: false,
      unavailable: true,
      prunedCount,
      count: working.length,
    };
  }

  if (archive.length === 0) {
    const emptyRaw = '[]';
    const emptyResult = writeStringStorage(FM27_PROGRESSION_ARCHIVE_KEY, emptyRaw, store);
    if (emptyResult.ok) {
      progressionArchiveCache.set(store, { raw: emptyRaw, parsed: [] });
      if (!isMemoryStorage(store)) {
        publishCrossTabUpdate('progressionArchive');
      }
      return {
        saved: true,
        ok: true,
        quotaExceeded: false,
        unavailable: false,
        prunedCount: 0,
        count: 0,
      };
    }
    return {
      saved: false,
      ok: false,
      quotaExceeded: emptyResult.quotaExceeded,
      unavailable: emptyResult.unavailable,
      prunedCount: 0,
      count: 0,
    };
  }

  let sawQuotaExceeded = false;
  let strippedOlderU18 = false;
  let strippedAllU18 = false;
  let strippedAllShortlists = false;
  while (working.length > 0) {
    const serialized = JSON.stringify(working);
    const result = writeStringStorage(FM27_PROGRESSION_ARCHIVE_KEY, serialized, store);
    if (result.ok) {
      progressionArchiveCache.set(store, {
        raw: serialized,
        parsed: working.slice(),
      });
      if (!isMemoryStorage(store)) {
        publishCrossTabUpdate('progressionArchive');
      }
      return {
        saved: true,
        ok: true,
        quotaExceeded: false,
        unavailable: false,
        prunedCount,
        count: working.length,
      };
    }
    if (result.quotaExceeded) {
      sawQuotaExceeded = true;
      if (!strippedOlderU18) {
        strippedOlderU18 = true;
        const keepFullFrom = Math.max(0, working.length - 2);
        let strippedAny = false;
        for (let i = 0; i < keepFullFrom; i += 1) {
          if (hasWorldwideU18Payload(working[i])) {
            working[i] = stripWorldwideU18Payload(working[i]);
            strippedAny = true;
          }
        }
        if (strippedAny) continue;
      }
      if (!strippedAllU18) {
        strippedAllU18 = true;
        let strippedAny = false;
        for (let i = 0; i < working.length; i += 1) {
          if (hasWorldwideU18Payload(working[i])) {
            working[i] = stripWorldwideU18Payload(working[i]);
            strippedAny = true;
          }
        }
        if (strippedAny) continue;
      }
      if (!strippedAllShortlists) {
        strippedAllShortlists = true;
        let strippedAny = false;
        for (let i = 0; i < working.length; i += 1) {
          if (working[i].shortlistTargets !== undefined) {
            working[i] = stripShortlistTargetsPayload(working[i]);
            strippedAny = true;
          }
        }
        if (strippedAny) continue;
      }
      working.shift();
      prunedCount += 1;
    } else {
      progressionArchiveCache.delete(store);
      return {
        saved: false,
        ok: false,
        quotaExceeded: false,
        unavailable: result.unavailable,
        prunedCount,
        count: working.length,
      };
    }
  }

  return {
    saved: false,
    ok: false,
    quotaExceeded: sawQuotaExceeded,
    unavailable: false,
    prunedCount,
    count: 0,
  };
}

/**
 * Captures a new snapshot into the rolling archive, deduplicating by
 * `(clubName, saveDate)`, sorting chronologically, and auto-pruning oldest
 * entries on quota exhaustion.
 */
export function captureProgressionSnapshot(
  saveDate: string,
  clubName: string,
  players: PlayerRecord[],
  storage?: StorageLike | null,
  capturedAt?: string,
  recruitmentTargets?: readonly RecruitmentTarget[],
  mentoringGroups?: readonly ProgressionMentoringGroupSnapshot[],
  clubBudgets?: ProgressionClubBudgets | null,
  formerPlayers?: readonly FormerPlayerRecord[],
): {
  archive: ProgressionSnapshot[];
  saved: boolean;
  ok: boolean;
  quotaExceeded: boolean;
  writeAttempted: boolean;
  prunedCount: number;
} {
  const snapshot = buildProgressionSnapshot(
    saveDate,
    clubName,
    players,
    capturedAt,
    recruitmentTargets,
    mentoringGroups,
    clubBudgets,
    formerPlayers,
    storage,
  );
  if (Object.keys(snapshot.players).length === 0) {
    const existing = loadProgressionArchive(storage);
    return {
      archive: existing,
      saved: false,
      ok: false,
      quotaExceeded: false,
      writeAttempted: false,
      prunedCount: 0,
    };
  }

  const existing = loadProgressionArchive(storage);
  const normalizedDate = snapshot.saveDate.trim().toLowerCase();
  const normalizedClub = snapshot.clubName.trim().toLowerCase();
  const deduped = existing.filter(
    (entry) =>
      entry.saveDate.trim().toLowerCase() !== normalizedDate ||
      entry.clubName.trim().toLowerCase() !== normalizedClub,
  );
  deduped.push(snapshot);
  deduped.sort(compareProgressionSnapshots);

  const capped = deduped.slice(-MAX_PROGRESSION_SNAPSHOTS);
  const result = saveProgressionArchive(capped, storage);

  const resolvedStore = storage === undefined ? resolveBrowserStorage() : storage;
  const finalArchive = !result.saved
    ? existing
    : ((resolvedStore ? progressionArchiveCache.get(resolvedStore)?.parsed : undefined) ??
      (result.count < capped.length ? capped.slice(capped.length - result.count) : capped));

  return {
    archive: finalArchive,
    saved: result.saved,
    ok: result.ok,
    quotaExceeded: result.quotaExceeded,
    writeAttempted: true,
    prunedCount: result.prunedCount,
  };
}

/**
 * Clears the progression snapshot archive from storage.
 * Returns true if the archive entry was removed or storage is unavailable, or false when removeItem throws.
 */
export function clearProgressionArchive(storage?: StorageLike | null): boolean {
  const store = storage === undefined ? resolveBrowserStorage() : storage;
  if (!store) return true;
  try {
    store.removeItem(FM27_PROGRESSION_ARCHIVE_KEY);
    progressionArchiveCache.delete(store);
    if (!isMemoryStorage(store)) {
      publishCrossTabUpdate('progressionArchive');
    }
    return true;
  } catch {
    progressionArchiveCache.delete(store);
    return false;
  }
}

function tierRank(tier: ProgressionImpactTier): number {
  return tier === 'major' ? 0 : tier === 'key' ? 1 : 2;
}

type ElapsedInGameDaysResult =
  | { status: 'valid'; days: number }
  | { status: 'reversed'; days: number }
  | { status: 'undated'; days: null };

function computeElapsedInGameDaysStatus(
  baselineSaveDate: string,
  latestSaveDate: string,
): ElapsedInGameDaysResult {
  const baseDate = parseFmDate(baselineSaveDate, { allowBareYear: false });
  const latestDate = parseFmDate(latestSaveDate, { allowBareYear: false });
  if (!baseDate || !latestDate) return { status: 'undated', days: null };
  const diffDays = Math.round((latestDate.getTime() - baseDate.getTime()) / 86_400_000);
  if (diffDays < 0) return { status: 'reversed', days: diffDays };
  return { status: 'valid', days: diffDays };
}

/**
 * R802/R817: Derives one clear visible-data action tag for a stalled U23 prospect.
 * Uses only age, visible star headroom, growth deltas, season minutes, squad unit, and outgoing loan status.
 */
export function resolveStalledU23ActionTag(input: {
  age: number;
  starHeadroom: number;
  netDelta: number;
  keyAttributeNetDelta: number;
  minutes: number | null;
  squadUnit: string | null;
  isLoanedOut?: boolean;
  onLoan?: boolean;
}): StalledU23ActionTag {
  const { age, starHeadroom, netDelta, keyAttributeNetDelta, minutes, squadUnit } = input;
  const isLoanedOut = input.isLoanedOut ?? input.onLoan === true;
  const isFirstTeam = squadUnit === 'First Team';
  const isYouthUnit = Boolean(squadUnit) && !isFirstTeam;
  const hasLowMinutes = minutes === null || minutes < 180;

  if (isLoanedOut) {
    return 'Recall / Review Loan';
  }
  if (age >= 22 && (starHeadroom <= 0.5 || keyAttributeNetDelta < 0 || netDelta < 0 || age >= 23)) {
    return 'Sell-High';
  }
  if (age <= 22 && isFirstTeam && hasLowMinutes && starHeadroom >= 1.0) {
    return 'Increase Minutes';
  }
  if (age <= 21 && (isYouthUnit || hasLowMinutes)) {
    return 'Loan Out';
  }
  if (age >= 22) {
    return starHeadroom >= 1.0 && isFirstTeam ? 'Increase Minutes' : 'Sell-High';
  }
  return 'Increase Minutes';
}

/**
 * Computes position-filtered, humanized attribute risers/fallers, player-grouped
 * impact summaries, Mentoring Determination Jumps (`delta >= 2`), Youth Intake /
 * Newgen Radar, and Stalled U23 Prospects (R802).
 */
export function computeProgressionDiff(
  baseline: ProgressionSnapshot,
  latest: ProgressionSnapshot,
  options?: ComputeProgressionDiffOptions,
): ProgressionDiffReport {
  const risers: AttributeDeltaEntry[] = [];
  const fallers: AttributeDeltaEntry[] = [];
  const mentoringDeterminationJumps: AttributeDeltaEntry[] = [];
  const playerSummaries: PlayerProgressionSummary[] = [];
  const departedPlayerSummaries: PlayerProgressionSummary[] = [];
  const stalledU23Prospects: StalledU23Prospect[] = [];
  const newgenRadar: YouthIntakeFlag[] = [];
  let filteredIrrelevantCount = 0;
  let majorShiftsCount = 0;

  const elapsedStatus = computeElapsedInGameDaysStatus(baseline.saveDate, latest.saveDate);
  const elapsedDays = elapsedStatus.status === 'valid' ? elapsedStatus.days : null;
  const snapshotSpanCount = options?.snapshotSpanCount ?? 2;
  const meetsStalledWindow =
    elapsedStatus.status === 'valid'
      ? elapsedStatus.days >= STALLED_U23_MIN_DAYS
      : elapsedStatus.status === 'undated'
        ? snapshotSpanCount >= 2
        : false;

  const currentPlayerByUid = new Map<number, PlayerRecord>();
  if (options?.players) {
    for (const player of options.players) {
      if (typeof player.uid === 'number') {
        currentPlayerByUid.set(player.uid, player);
      }
    }
  }

  const baselinePlayers = baseline.players || {};
  const latestPlayers = latest.players || {};
  const dnaWeights = loadPersistedClubDnaWeights();

  const normalizeMemberName = (name: string): string => name.trim().toLowerCase();
  const mentoringGroupByPlayerName = new Map<string, string>();
  for (const g of baseline.mentoringGroups ?? []) {
    const label = g.label?.trim() || `Group ${g.groupNumber}`;
    for (const member of g.members ?? []) {
      const key = normalizeMemberName(member);
      if (key) mentoringGroupByPlayerName.set(key, label);
    }
  }
  for (const g of latest.mentoringGroups ?? []) {
    const label = g.label?.trim() || `Group ${g.groupNumber}`;
    for (const member of g.members ?? []) {
      const key = normalizeMemberName(member);
      if (key) mentoringGroupByPlayerName.set(key, label);
    }
  }

  const personalityTransitions: PersonalityTransitionEntry[] = [];
  const mentoredDeltas: number[] = [];
  const unmentoredDeltas: number[] = [];
  let mentoredYoungsterCount = 0;
  let unmentoredYoungsterCount = 0;
  let mentoredPersonalityShifts = 0;
  let unmentoredPersonalityShifts = 0;
  const groupCohortStats = new Map<
    string,
    { youngsterCount: number; detDeltas: number[]; personalityShiftCount: number }
  >();

  for (const latestPlayer of Object.values(latestPlayers)) {
    if (latestPlayer.onTrial) continue;
    const uid = latestPlayer.uid;
    const basePlayer = baselinePlayers[uid];

    if (!basePlayer) {
      if (latestPlayer.onLoan === true) continue;
      const dnaEval = evaluatePlayerClubDna(
        latestPlayer.position,
        latestPlayer.attributes as Partial<PlayerRecord['attributes']>,
        dnaWeights,
      );
      const physicalEngineScore = computeSnapshotPhysicalEngineScore(latestPlayer.attributes);
      const estimatedStars = estimateStarsFromVisibleAttributes(
        latestPlayer.attributes,
        latestPlayer.age,
      );
      const abilityStars =
        typeof latestPlayer.abilityStars === 'number' &&
        Number.isFinite(latestPlayer.abilityStars) &&
        latestPlayer.abilityStars > 0
          ? latestPlayer.abilityStars
          : (estimatedStars?.abilityStars ?? 0);
      const potentialStars =
        typeof latestPlayer.potentialStars === 'number' &&
        Number.isFinite(latestPlayer.potentialStars) &&
        latestPlayer.potentialStars > 0
          ? Math.max(abilityStars, latestPlayer.potentialStars)
          : (estimatedStars?.potentialStars ?? abilityStars);

      newgenRadar.push({
        uid,
        playerName: latestPlayer.name,
        position: latestPlayer.position,
        age: latestPlayer.age,
        isYouthIntakeHighlight: isAgeAtMost(latestPlayer.age, 18),
        abilityStars,
        potentialStars,
        clubDnaFitPct: dnaEval.overallDnaScore,
        bestArchetypeShortLabel: dnaEval.bestArchetypeShortLabel,
        physicalEngineScore,
        determination: readValidAttribute(latestPlayer.attributes.determination) ?? 0,
        pace: readValidAttribute(latestPlayer.attributes.pace) ?? 0,
      });
      continue;
    }

    const mentoringGroupLabel =
      mentoringGroupByPlayerName.get(normalizeMemberName(latestPlayer.name)) ??
      mentoringGroupByPlayerName.get(normalizeMemberName(basePlayer.name)) ??
      null;
    const fromDet = basePlayer.attributes?.determination;
    const toDet = latestPlayer.attributes?.determination;
    const determinationDelta =
      isValidAttribute(fromDet) && isValidAttribute(toDet) ? toDet - fromDet : null;

    const fromPersonality =
      typeof basePlayer.personality === 'string' ? basePlayer.personality.trim() : '';
    const toPersonality =
      typeof latestPlayer.personality === 'string' ? latestPlayer.personality.trim() : '';
    const personalityChanged =
      Boolean(fromPersonality) &&
      Boolean(toPersonality) &&
      fromPersonality.toLowerCase() !== 'unknown' &&
      toPersonality.toLowerCase() !== 'unknown' &&
      fromPersonality.toLowerCase() !== toPersonality.toLowerCase();

    if (personalityChanged) {
      personalityTransitions.push({
        uid,
        playerName: latestPlayer.name,
        position: latestPlayer.position,
        age: latestPlayer.age,
        fromPersonality,
        toPersonality,
        mentoringGroupLabel,
        determinationDelta,
      });
    }

    if (isAgeAtMost(latestPlayer.age, 22)) {
      if (mentoringGroupLabel) {
        mentoredYoungsterCount += 1;
        if (determinationDelta !== null) mentoredDeltas.push(determinationDelta);
        if (personalityChanged) mentoredPersonalityShifts += 1;
        const entry = groupCohortStats.get(mentoringGroupLabel) ?? {
          youngsterCount: 0,
          detDeltas: [],
          personalityShiftCount: 0,
        };
        entry.youngsterCount += 1;
        if (determinationDelta !== null) entry.detDeltas.push(determinationDelta);
        if (personalityChanged) entry.personalityShiftCount += 1;
        groupCohortStats.set(mentoringGroupLabel, entry);
      } else {
        unmentoredYoungsterCount += 1;
        if (determinationDelta !== null) unmentoredDeltas.push(determinationDelta);
        if (personalityChanged) unmentoredPersonalityShifts += 1;
      }
    }

    const playerDeltas: AttributeDeltaEntry[] = [];
    let totalRises = 0;
    let totalFalls = 0;
    let majorCount = 0;
    let keyCount = 0;
    let minorCount = 0;
    let keyAttributeNetDelta = 0;
    let keyAttributeRises = 0;
    let comparableAttributeCount = 0;

    for (const [attrName, toVal] of Object.entries(latestPlayer.attributes)) {
      const fromVal = basePlayer.attributes[attrName];
      if (!isValidAttribute(fromVal) || !isValidAttribute(toVal)) continue;
      comparableAttributeCount += 1;
      const delta = toVal - fromVal;
      if (delta === 0) continue;

      // Filter out irrelevant GK-only stats on outfielders (and outfield-only noise on GKs)
      if (!isAttributeRelevantForPosition(attrName, latestPlayer.position)) {
        filteredIrrelevantCount += 1;
        continue;
      }

      const isKeyStat = isKeyRoleAttribute(attrName, latestPlayer.position);
      if (isKeyStat) {
        keyAttributeNetDelta += delta;
        if (delta > 0) keyAttributeRises += delta;
      }
      const impactTier: ProgressionImpactTier =
        Math.abs(delta) >= 2 ? 'major' : isKeyStat ? 'key' : 'minor';

      if (impactTier === 'major') {
        majorCount += 1;
        majorShiftsCount += 1;
      } else if (impactTier === 'key') {
        keyCount += 1;
      } else {
        minorCount += 1;
      }

      const entry: AttributeDeltaEntry = {
        uid,
        playerName: latestPlayer.name,
        position: latestPlayer.position,
        age: latestPlayer.age,
        attributeName: attrName,
        attributeLabel: formatAttributeLabel(attrName),
        isKeyStat,
        impactTier,
        fromValue: fromVal,
        toValue: toVal,
        delta,
      };

      playerDeltas.push(entry);

      if (delta > 0) {
        risers.push(entry);
        totalRises += delta;
        if (attrName === 'determination' && delta >= 2) {
          mentoringDeterminationJumps.push(entry);
        }
      } else {
        fallers.push(entry);
        totalFalls += Math.abs(delta);
      }
    }

    const netDelta = totalRises - totalFalls;

    // R802/R817: Evaluate every non-trial, non-incoming-loan U23 player present in both
    // baseline and latest snapshots with sufficient comparable attributes and valid star ratings.
    const matchedPlayer = currentPlayerByUid.get(uid);
    const isLoanedOut = matchedPlayer ? isLoanedOutSquadPlayer(matchedPlayer) : false;
    const isIncomingLoan =
      !isLoanedOut && (latestPlayer.onLoan === true || matchedPlayer?.onLoan === true);

    if (
      meetsStalledWindow &&
      !isIncomingLoan &&
      comparableAttributeCount >= STALLED_U23_MIN_COMPARABLE_ATTRIBUTES &&
      isAgeAtMost(latestPlayer.age, 23)
    ) {
      const hasExplicitAbility = latestPlayer.abilityStars !== undefined;
      const hasExplicitPotential = latestPlayer.potentialStars !== undefined;
      const validAbility =
        typeof latestPlayer.abilityStars === 'number' &&
        Number.isFinite(latestPlayer.abilityStars) &&
        latestPlayer.abilityStars > 0
          ? latestPlayer.abilityStars
          : null;
      const validPotential =
        typeof latestPlayer.potentialStars === 'number' &&
        Number.isFinite(latestPlayer.potentialStars) &&
        latestPlayer.potentialStars > 0
          ? latestPlayer.potentialStars
          : null;
      const hasInvalidStarSentinel =
        (hasExplicitAbility && validAbility === null) ||
        (hasExplicitPotential && validPotential === null);
      const estimatedStars =
        !hasInvalidStarSentinel && (validAbility === null || validPotential === null)
          ? estimateStarsFromVisibleAttributes(latestPlayer.attributes, latestPlayer.age)
          : null;
      const abilityStars = hasInvalidStarSentinel
        ? null
        : (validAbility ?? estimatedStars?.abilityStars ?? null);
      const potentialStars =
        hasInvalidStarSentinel || abilityStars === null
          ? null
          : validPotential !== null
            ? Math.max(abilityStars, validPotential)
            : estimatedStars !== null
              ? Math.max(abilityStars, estimatedStars.potentialStars)
              : null;
      const starHeadroom =
        abilityStars !== null && potentialStars !== null
          ? Number((potentialStars - abilityStars).toFixed(2))
          : null;

      if (
        abilityStars !== null &&
        potentialStars !== null &&
        starHeadroom !== null &&
        starHeadroom >= 0.5
      ) {
        const baseRoleFit = evaluatePlayerClubDna(
          basePlayer.position || latestPlayer.position,
          basePlayer.attributes as Partial<PlayerRecord['attributes']>,
          dnaWeights,
        ).overallDnaScore;
        const latestRoleFit = evaluatePlayerClubDna(
          latestPlayer.position,
          latestPlayer.attributes as Partial<PlayerRecord['attributes']>,
          dnaWeights,
        ).overallDnaScore;
        const roleFitDelta =
          baseRoleFit !== null && latestRoleFit !== null ? latestRoleFit - baseRoleFit : 0;
        const isStalledGrowth = netDelta <= 0 && (roleFitDelta <= 0 || keyAttributeRises === 0);

        if (isStalledGrowth) {
          const minutes =
            matchedPlayer &&
            typeof matchedPlayer.minutes === 'number' &&
            Number.isFinite(matchedPlayer.minutes) &&
            matchedPlayer.minutes >= 0
              ? Math.round(matchedPlayer.minutes)
              : null;
          const squadUnit = matchedPlayer ? resolveSquadUnitFromPlayer(matchedPlayer) : null;
          const actionTag = resolveStalledU23ActionTag({
            age: latestPlayer.age,
            starHeadroom,
            netDelta,
            keyAttributeNetDelta,
            minutes,
            squadUnit,
            isLoanedOut,
          });

          stalledU23Prospects.push({
            uid,
            playerName: latestPlayer.name,
            position: latestPlayer.position,
            age: latestPlayer.age,
            abilityStars,
            potentialStars,
            starHeadroom,
            netDelta,
            keyAttributeNetDelta,
            roleFitPct: latestRoleFit,
            roleFitDelta,
            minutes,
            squadUnit,
            onLoan: isLoanedOut,
            actionTag,
          });
        }
      }
    }

    if (playerDeltas.length > 0) {
      playerDeltas.sort(
        (a, b) =>
          tierRank(a.impactTier) - tierRank(b.impactTier) ||
          Math.abs(b.delta) - Math.abs(a.delta) ||
          b.delta - a.delta ||
          a.attributeLabel.localeCompare(b.attributeLabel),
      );
      const meaningfulDeltas = playerDeltas.filter(
        (d) => d.impactTier === 'major' || d.impactTier === 'key',
      );
      const minorDeltas = playerDeltas.filter((d) => d.impactTier === 'minor');
      // Impact score prioritizes major shifts (|Δ|>=2) first, then key role stats, then total magnitude
      const impactScore = majorCount * 10 + keyCount * 3 + Math.abs(netDelta) + minorCount * 0.5;

      playerSummaries.push({
        uid,
        playerName: latestPlayer.name,
        position: latestPlayer.position,
        age: latestPlayer.age,
        netDelta,
        totalRises,
        totalFalls,
        majorCount,
        keyCount,
        minorCount,
        impactScore,
        meaningfulDeltas,
        minorDeltas,
        deltas: playerDeltas,
      });
    }
  }

  // R716: Compute visible post-exit attribute deltas for players who left the club
  const latestFormerPlayers = latest.formerPlayers || {};
  for (const basePlayer of Object.values(baselinePlayers)) {
    if (basePlayer.onTrial) continue;
    const uid = basePlayer.uid;
    if (latestPlayers[uid]) continue;
    const former = latestFormerPlayers[uid];
    if (!former) continue;

    const resolvedPosition = former.position || basePlayer.position;
    const resolvedName = former.name || basePlayer.name;
    const resolvedAge = former.age > 0 ? former.age : basePlayer.age;
    const formerDeltas: AttributeDeltaEntry[] = [];
    let fRises = 0;
    let fFalls = 0;
    let fMajor = 0;
    let fKey = 0;
    let fMinor = 0;

    for (const [attrName, toVal] of Object.entries(former.attributes || {})) {
      const fromVal = basePlayer.attributes[attrName];
      if (!isValidAttribute(fromVal) || !isValidAttribute(toVal)) continue;
      const delta = toVal - fromVal;
      if (delta === 0) continue;
      if (!isAttributeRelevantForPosition(attrName, resolvedPosition)) continue;

      const isKeyStat = isKeyRoleAttribute(attrName, resolvedPosition);
      const impactTier: ProgressionImpactTier =
        Math.abs(delta) >= 2 ? 'major' : isKeyStat ? 'key' : 'minor';
      if (impactTier === 'major') fMajor += 1;
      else if (impactTier === 'key') fKey += 1;
      else fMinor += 1;

      if (delta > 0) fRises += delta;
      else fFalls += Math.abs(delta);

      formerDeltas.push({
        uid,
        playerName: resolvedName,
        position: resolvedPosition,
        age: resolvedAge,
        attributeName: attrName,
        attributeLabel: formatAttributeLabel(attrName),
        isKeyStat,
        impactTier,
        fromValue: fromVal,
        toValue: toVal,
        delta,
      });
    }

    formerDeltas.sort(
      (a, b) =>
        tierRank(a.impactTier) - tierRank(b.impactTier) ||
        Math.abs(b.delta) - Math.abs(a.delta) ||
        b.delta - a.delta ||
        a.attributeLabel.localeCompare(b.attributeLabel),
    );
    const meaningfulDeltas = formerDeltas.filter(
      (d) => d.impactTier === 'major' || d.impactTier === 'key',
    );
    const minorDeltas = formerDeltas.filter((d) => d.impactTier === 'minor');
    const impactScore = fMajor * 10 + fKey * 3 + Math.abs(fRises - fFalls) + fMinor * 0.5;

    departedPlayerSummaries.push({
      uid,
      playerName: resolvedName,
      position: resolvedPosition,
      age: resolvedAge,
      netDelta: fRises - fFalls,
      totalRises: fRises,
      totalFalls: fFalls,
      majorCount: fMajor,
      keyCount: fKey,
      minorCount: fMinor,
      impactScore,
      meaningfulDeltas,
      minorDeltas,
      deltas: formerDeltas,
      isDeparted: true,
      formerStatus: former.status,
      currentClub: former.currentClub ?? null,
      parentClub: former.parentClub ?? null,
    });
  }

  departedPlayerSummaries.sort(
    (a, b) =>
      b.impactScore - a.impactScore ||
      b.netDelta - a.netDelta ||
      a.playerName.localeCompare(b.playerName),
  );

  risers.sort(
    (a, b) =>
      b.delta - a.delta ||
      tierRank(a.impactTier) - tierRank(b.impactTier) ||
      a.playerName.localeCompare(b.playerName),
  );
  fallers.sort(
    (a, b) =>
      a.delta - b.delta ||
      tierRank(a.impactTier) - tierRank(b.impactTier) ||
      a.playerName.localeCompare(b.playerName),
  );
  mentoringDeterminationJumps.sort(
    (a, b) => b.delta - a.delta || a.playerName.localeCompare(b.playerName),
  );
  playerSummaries.sort(
    (a, b) =>
      b.impactScore - a.impactScore ||
      b.netDelta - a.netDelta ||
      a.playerName.localeCompare(b.playerName),
  );
  newgenRadar.sort(
    (a, b) =>
      Number(b.isYouthIntakeHighlight) - Number(a.isYouthIntakeHighlight) ||
      b.potentialStars - a.potentialStars ||
      (b.clubDnaFitPct ?? -1) - (a.clubDnaFitPct ?? -1) ||
      b.physicalEngineScore - a.physicalEngineScore ||
      b.abilityStars - a.abilityStars ||
      a.age - b.age ||
      a.playerName.localeCompare(b.playerName),
  );

  personalityTransitions.sort(
    (a, b) =>
      Number(Boolean(b.mentoringGroupLabel)) - Number(Boolean(a.mentoringGroupLabel)) ||
      (b.determinationDelta ?? 0) - (a.determinationDelta ?? 0) ||
      a.playerName.localeCompare(b.playerName),
  );

  const summarizeCohort = (
    youngsterCount: number,
    deltas: number[],
    personalityShiftCount: number,
  ): MentoringCohortMetrics => ({
    youngsterCount,
    avgDeterminationDelta:
      deltas.length > 0
        ? Number((deltas.reduce((sum, v) => sum + v, 0) / deltas.length).toFixed(2))
        : null,
    improvedCount: deltas.filter((v) => v > 0).length,
    declinedCount: deltas.filter((v) => v < 0).length,
    personalityShiftCount,
  });

  const byGroup: MentoringGroupProgressSummary[] = [...groupCohortStats.entries()]
    .map(([groupLabel, stats]) => ({
      groupLabel,
      youngsterCount: stats.youngsterCount,
      avgDeterminationDelta:
        stats.detDeltas.length > 0
          ? Number(
              (stats.detDeltas.reduce((sum, v) => sum + v, 0) / stats.detDeltas.length).toFixed(2),
            )
          : null,
      personalityShiftCount: stats.personalityShiftCount,
    }))
    .sort((a, b) => a.groupLabel.localeCompare(b.groupLabel));

  const mentoringProgress: MentoringProgressComparison = {
    hasMentoringData:
      personalityTransitions.length > 0 ||
      (baseline.mentoringGroups?.length ?? 0) > 0 ||
      (latest.mentoringGroups?.length ?? 0) > 0,
    mentored: summarizeCohort(mentoredYoungsterCount, mentoredDeltas, mentoredPersonalityShifts),
    unmentored: summarizeCohort(
      unmentoredYoungsterCount,
      unmentoredDeltas,
      unmentoredPersonalityShifts,
    ),
    byGroup,
    personalityTransitions,
  };

  // R768 / R783: Diff compact worldwide U18 intake maps when both snapshots carry the index
  const hasWorldwideIndex =
    baseline.worldwideU18Intake !== undefined && latest.worldwideU18Intake !== undefined;
  const worldwideNewgenRadar: WorldwideNewgenRadarEntry[] = [];
  if (hasWorldwideIndex) {
    const baselineWorldwide = baseline.worldwideU18Intake ?? {};
    const baselineSeenUids =
      baseline.worldwideU18SeenUids !== undefined
        ? new Set<number>(baseline.worldwideU18SeenUids)
        : null;
    const latestWorldwide = latest.worldwideU18Intake ?? {};
    for (const prospect of Object.values(latestWorldwide)) {
      if (!isAgeAtMost(prospect.age, 18)) continue;
      if (
        baselineSeenUids !== null
          ? baselineSeenUids.has(prospect.uid) || Boolean(baselineWorldwide[prospect.uid])
          : Boolean(baselineWorldwide[prospect.uid])
      ) {
        continue;
      }
      if (latestPlayers[prospect.uid] || baselinePlayers[prospect.uid]) continue;
      const validTransferValue = readValidTransferValue({
        transferValue: prospect.transferValue,
        transferValueState: prospect.transferValueState,
      });
      worldwideNewgenRadar.push({
        uid: prospect.uid,
        playerName: prospect.name,
        position: prospect.position,
        age: prospect.age,
        currentClub: prospect.currentClub ?? null,
        nationality: prospect.nationality ?? null,
        metaScore: prospect.metaScore,
        clubDnaFitPct: prospect.clubDnaFitPct,
        bestArchetypeShortLabel: prospect.bestArchetypeShortLabel,
        physicalEngineScore: prospect.physicalEngineScore,
        determination: prospect.determination,
        pace: prospect.pace,
        transferValue: validTransferValue !== null ? Math.round(validTransferValue) : null,
        ...(prospect.transferValueState ? { transferValueState: prospect.transferValueState } : {}),
      });
    }
    worldwideNewgenRadar.sort(
      (a, b) =>
        (b.metaScore ?? -1) - (a.metaScore ?? -1) ||
        (b.clubDnaFitPct ?? -1) - (a.clubDnaFitPct ?? -1) ||
        b.determination - a.determination ||
        b.physicalEngineScore - a.physicalEngineScore ||
        a.age - b.age ||
        a.playerName.localeCompare(b.playerName),
    );
  }

  const distinctClubs = new Set<string>();
  for (const entry of worldwideNewgenRadar) {
    if (entry.currentClub && entry.currentClub.trim()) {
      distinctClubs.add(entry.currentClub.trim().toLowerCase());
    }
  }
  const worldwideIntakeWave: WorldwideIntakeWaveSummary = {
    available: hasWorldwideIndex,
    totalNewArrivals: worldwideNewgenRadar.length,
    clubCount: distinctClubs.size,
    topProspect: worldwideNewgenRadar[0] ?? null,
  };

  stalledU23Prospects.sort(
    (a, b) =>
      a.netDelta - b.netDelta ||
      a.roleFitDelta - b.roleFitDelta ||
      b.starHeadroom - a.starHeadroom ||
      a.playerName.localeCompare(b.playerName),
  );

  return {
    baselineSaveDate: baseline.saveDate,
    latestSaveDate: latest.saveDate,
    elapsedDays,
    risers,
    fallers,
    majorShiftsCount,
    filteredIrrelevantCount,
    playerSummaries,
    departedPlayerSummaries,
    stalledU23Prospects,
    mentoringDeterminationJumps,
    mentoringProgress,
    newgenRadar,
    youthIntakeHighlights: newgenRadar.filter((f) => f.isYouthIntakeHighlight),
    worldwideNewgenRadar,
    worldwideIntakeWave,
  };
}

export interface PlayerProgressionPoint {
  saveDate: string;
  capturedAt: string;
  age: number;
  abilityStars: number | null;
  potentialStars: number | null;
  avgCoreAttr: number;
  netDeltaFromStart: number;
}

/**
 * Builds a chronological progression series for a single player UID across
 * saved snapshots (strictly zero raw CA/PA — uses relative star ratings and
 * visible attribute averages/deltas).
 */
export function buildPlayerProgressionSeries(
  uid: number | undefined,
  archive: readonly ProgressionSnapshot[],
): PlayerProgressionPoint[] {
  if (typeof uid !== 'number' || !Number.isFinite(uid) || !Array.isArray(archive)) {
    return [];
  }

  const orderedArchive = sortProgressionArchiveChronologically(archive);
  const points: PlayerProgressionPoint[] = [];
  const baselineByAttr: Record<string, number> = {};

  for (const snap of orderedArchive) {
    const entry = snap.players?.[uid];
    if (!entry) continue;

    const attrs = entry.attributes || {};
    const relevantEntries: Array<[string, number]> = [];
    for (const [k, v] of Object.entries(attrs)) {
      if (isValidAttribute(v) && isAttributeRelevantForPosition(k, entry.position)) {
        relevantEntries.push([k, v]);
      }
    }
    const values = relevantEntries.map(([, v]) => v);
    const avgCoreAttr =
      values.length > 0
        ? Number((values.reduce((acc, v) => acc + v, 0) / values.length).toFixed(2))
        : 0;

    let netDeltaFromStart = 0;
    for (const [k, v] of relevantEntries) {
      if (baselineByAttr[k] === undefined) {
        baselineByAttr[k] = v;
      }
      netDeltaFromStart += v - baselineByAttr[k];
    }

    points.push({
      saveDate: snap.saveDate,
      capturedAt: snap.capturedAt,
      age: entry.age,
      abilityStars:
        typeof entry.abilityStars === 'number' && Number.isFinite(entry.abilityStars)
          ? entry.abilityStars
          : null,
      potentialStars:
        typeof entry.potentialStars === 'number' && Number.isFinite(entry.potentialStars)
          ? entry.potentialStars
          : null,
      avgCoreAttr,
      netDeltaFromStart,
    });
  }

  return points;
}

export type ShortlistWatchlistChangeKind =
  'price_drop' | 'status_flip' | 'clause_change' | 'expiring_contract' | 'club_move';

export interface ShortlistWatchlistChangeBadge {
  kind: ShortlistWatchlistChangeKind;
  label: string;
  tone: 'positive' | 'info' | 'warning' | 'critical';
}

export interface ShortlistWatchlistTargetDiff {
  uid: number;
  name: string;
  badges: ShortlistWatchlistChangeBadge[];
}

export interface ShortlistWatchlistDiffReport {
  baselineSaveDate: string;
  latestSaveDate: string;
  changesByUid: Record<number, ShortlistWatchlistTargetDiff>;
  changes: ShortlistWatchlistTargetDiff[];
}

function normalizeClubKey(club?: string): string {
  return (club ?? '').trim().toLowerCase();
}

function resolveEffectiveExpiryMonths(
  target: ShortlistTargetSnapshot,
  snapshotSaveDate: Date | null,
): number | null {
  if (target.contractExpiryMonths > 0) {
    return target.contractExpiryMonths;
  }
  if (target.contractExpiryMonths !== 0 || !snapshotSaveDate) {
    return null;
  }
  const expiresDate = parseFmDate(target.expires);
  if (!expiresDate) return null;
  const months = monthsBetweenDates(snapshotSaveDate, expiresDate);
  if (months < 0) return null;
  return months === 0 ? 1 : months;
}

/**
 * Computes save-to-save recruitment market diffs for shortlisted targets using
 * only visible recruitment fields (price drops, status flips, release clause changes,
 * expiring contract windows, and club moves). Legacy snapshots without `shortlistTargets`
 * return an empty diff report cleanly.
 */
export function computeShortlistWatchlistDiff(
  baseline: ProgressionSnapshot,
  latest: ProgressionSnapshot,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): ShortlistWatchlistDiffReport {
  const changesByUid: Record<number, ShortlistWatchlistTargetDiff> = {};
  const changes: ShortlistWatchlistTargetDiff[] = [];

  const baseTargets = baseline.shortlistTargets;
  const latestTargets = latest.shortlistTargets;
  if (!baseTargets || !latestTargets || compareProgressionSnapshots(baseline, latest) >= 0) {
    return {
      baselineSaveDate: baseline.saveDate,
      latestSaveDate: latest.saveDate,
      changesByUid,
      changes,
    };
  }

  const baselineSaveDate = parseFmDate(baseline.saveDate);
  const latestSaveDate = parseFmDate(latest.saveDate);

  for (const curr of Object.values(latestTargets)) {
    const base = baseTargets[curr.uid];
    if (!base) continue;

    const badges: ShortlistWatchlistChangeBadge[] = [];

    // 1. Price drop (visible asking valuation dropped between saves)
    const baseVal = readValidTransferValue(base, { requirePositive: true });
    const currVal = readValidTransferValue(curr);
    if (baseVal !== null && currVal !== null && currVal < baseVal) {
      const drop = baseVal - currVal;
      badges.push({
        kind: 'price_drop',
        label: `Price -${formatClubMoney(drop, currencySymbol)}`,
        tone: 'positive',
      });
    }

    // 2. Status flips (free agency or not-for-sale availability changes)
    if (!base.isFreeAgent && curr.isFreeAgent) {
      badges.push({
        kind: 'status_flip',
        label: 'Now Free Agent',
        tone: 'positive',
      });
    } else if (base.isFreeAgent && !curr.isFreeAgent) {
      badges.push({
        kind: 'status_flip',
        label: 'Signed Contract',
        tone: 'warning',
      });
    } else if (
      base.transferValueState !== 'unset' &&
      curr.transferValueState !== 'unset' &&
      base.transferValueState === 'capped' &&
      curr.transferValueState !== 'capped'
    ) {
      badges.push({
        kind: 'status_flip',
        label: 'Now Available',
        tone: 'positive',
      });
    } else if (
      base.transferValueState !== 'unset' &&
      curr.transferValueState !== 'unset' &&
      base.transferValueState !== 'capped' &&
      curr.transferValueState === 'capped'
    ) {
      badges.push({
        kind: 'status_flip',
        label: 'Not For Sale',
        tone: 'critical',
      });
    }

    // 3. Release clause changes
    const baseClause = base.minReleaseClause;
    const currClause = curr.minReleaseClause;
    if (baseClause !== currClause) {
      if (baseClause === null && currClause !== null) {
        badges.push({
          kind: 'clause_change',
          label: `Clause ${formatClubMoney(currClause, currencySymbol)}`,
          tone: 'info',
        });
      } else if (baseClause !== null && currClause === null) {
        badges.push({
          kind: 'clause_change',
          label: 'Clause Removed',
          tone: 'warning',
        });
      } else if (baseClause !== null && currClause !== null && currClause < baseClause) {
        badges.push({
          kind: 'clause_change',
          label: `Clause ↓ ${formatClubMoney(currClause, currencySymbol)}`,
          tone: 'positive',
        });
      } else if (baseClause !== null && currClause !== null && currClause > baseClause) {
        badges.push({
          kind: 'clause_change',
          label: `Clause ↑ ${formatClubMoney(currClause, currencySymbol)}`,
          tone: 'warning',
        });
      }
    }

    // 4. Expiring contract window transitions (Bosman <=6m or Expiring <=12m)
    if (!curr.isFreeAgent) {
      const baseExpiryMonths = resolveEffectiveExpiryMonths(base, baselineSaveDate);
      const currExpiryMonths = resolveEffectiveExpiryMonths(curr, latestSaveDate);
      if (
        baseExpiryMonths !== null &&
        currExpiryMonths !== null &&
        baseExpiryMonths > 6 &&
        currExpiryMonths <= 6 &&
        currExpiryMonths > 0
      ) {
        badges.push({
          kind: 'expiring_contract',
          label: 'Bosman ≤6m',
          tone: 'positive',
        });
      } else if (
        baseExpiryMonths !== null &&
        currExpiryMonths !== null &&
        baseExpiryMonths > 12 &&
        currExpiryMonths <= 12 &&
        currExpiryMonths > 0
      ) {
        badges.push({
          kind: 'expiring_contract',
          label: 'Expiring ≤12m',
          tone: 'warning',
        });
      }
    }

    // 5. Club moves
    const baseClubKey = normalizeClubKey(base.currentClub);
    const currClubKey = normalizeClubKey(curr.currentClub);
    if (currClubKey && currClubKey !== baseClubKey) {
      badges.push({
        kind: 'club_move',
        label: `Moved → ${curr.currentClub!.trim()}`,
        tone: 'info',
      });
    }

    if (badges.length > 0) {
      const entry: ShortlistWatchlistTargetDiff = {
        uid: curr.uid,
        name: curr.name,
        badges,
      };
      changesByUid[curr.uid] = entry;
      changes.push(entry);
    }
  }

  return {
    baselineSaveDate: baseline.saveDate,
    latestSaveDate: latest.saveDate,
    changesByUid,
    changes,
  };
}

/**
 * Selects the two most recent progression snapshots containing `shortlistTargets`
 * (scoped to `clubName` when provided) and computes their watchlist diff.
 */
export function selectLatestShortlistWatchlistDiff(
  archive: readonly ProgressionSnapshot[],
  clubName?: string,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): ShortlistWatchlistDiffReport | null {
  const normalizedClub = (clubName ?? '').trim().toLowerCase();
  const candidates = sortProgressionArchiveChronologically(
    archive.filter((snap) => {
      if (!snap.shortlistTargets || Object.keys(snap.shortlistTargets).length === 0) {
        return false;
      }
      if (!normalizedClub) return true;
      return snap.clubName.trim().toLowerCase() === normalizedClub;
    }),
  );
  if (candidates.length < 2) return null;
  const baseline = candidates[candidates.length - 2];
  const latest = candidates[candidates.length - 1];
  return computeShortlistWatchlistDiff(baseline, latest, currencySymbol);
}

export type DismissedTargetRecheckTriggerKind =
  | 'free_agent'
  | 'bosman_6m'
  | 'price_drop'
  | 'clause_drop'
  | 'wage_budget_rise'
  | 'club_move'
  | 'new_window_120d';

export interface DismissedTargetRecheckTrigger {
  kind: DismissedTargetRecheckTriggerKind;
  label: string;
  tone: 'positive' | 'info';
}

export interface DismissedTargetRecheckItem {
  uid: number;
  name: string;
  currentClub?: string;
  dismissReason: AgentQuoteDismissReason;
  dismissedSaveDate: string | null;
  baselineSaveDate: string;
  latestSaveDate: string;
  triggers: DismissedTargetRecheckTrigger[];
  daysElapsed: number | null;
}

export interface DismissedTargetRecheckReport {
  latestSaveDate: string;
  items: DismissedTargetRecheckItem[];
  signedIntoSquad: Array<{ uid: number; name: string }>;
}

export interface EvaluateDismissedTargetRecheckOptions {
  archive: readonly ProgressionSnapshot[];
  agentQuotes: ShortlistAgentQuoteMap;
  clubName?: string;
  currencySymbol?: CurrencySymbol;
  /** Optional current squad player UIDs/names to detect signed targets even before archive sync. */
  currentSquadPlayers?: readonly { uid?: number | null; name: string; onTrial?: boolean }[];
  /** Optional live club weekly wage budget fallback when latest snapshot lacks `clubWageBudgetWeekly`. */
  currentWageBudgetWeekly?: number | null;
  /** Optional explicit baseline snapshot (e.g. Save Journey selected `from` save). */
  baselineSnapshotOverride?: ProgressionSnapshot | null;
  /** Optional explicit latest snapshot (e.g. Save Journey selected `to` save). */
  latestSnapshotOverride?: ProgressionSnapshot | null;
  /** Optional target name lookup fallback for targets not present in snapshot shortlist maps. */
  targetNameByUid?: Readonly<Record<number, string>>;
}

const MS_PER_DAY_RECHECK = 86_400_000;
const NEW_WINDOW_RECHECK_DAYS = 120;
const WAGE_BUDGET_RISE_RATIO = 0.1;

function datesMatchOrMs(dateStr: string | undefined): { key: string; ms: number | null } {
  const trimmed = (dateStr ?? '').trim();
  const parsed = trimmed ? parseFmDate(trimmed, { allowBareYear: false }) : null;
  return {
    key: trimmed.toLowerCase(),
    ms: parsed ? parsed.getTime() : null,
  };
}

function snapshotsRepresentSameDate(a: ProgressionSnapshot, b: ProgressionSnapshot): boolean {
  const da = datesMatchOrMs(a.saveDate);
  const db = datesMatchOrMs(b.saveDate);
  if (da.ms !== null && db.ms !== null) {
    return da.ms === db.ms;
  }
  return da.key !== '' && da.key === db.key;
}

function resolveBaselineSnapshotForQuote(
  quote: ShortlistAgentQuote,
  clubSnapshots: readonly ProgressionSnapshot[],
  latest: ProgressionSnapshot,
  override?: ProgressionSnapshot | null,
): ProgressionSnapshot | null {
  if (override) return override;
  if (clubSnapshots.length === 0) return null;

  if (quote.dismissedSaveDate) {
    const target = datesMatchOrMs(quote.dismissedSaveDate);
    // 1. Exact date match (including matching latest -> means dismissed on latest save, no re-trigger)
    for (let i = clubSnapshots.length - 1; i >= 0; i -= 1) {
      const snap = clubSnapshots[i];
      const sd = datesMatchOrMs(snap.saveDate);
      if (
        (target.ms !== null && sd.ms !== null && target.ms === sd.ms) ||
        (target.key && sd.key === target.key)
      ) {
        return snap;
      }
    }
    // 2. Latest snapshot strictly on or before dismissedSaveDate
    if (target.ms !== null) {
      for (let i = clubSnapshots.length - 1; i >= 0; i -= 1) {
        const snap = clubSnapshots[i];
        const sd = datesMatchOrMs(snap.saveDate);
        if (sd.ms !== null && sd.ms <= target.ms) {
          return snap;
        }
      }
    }
  }

  // 3. Legacy fallback: snapshot immediately preceding `latest`
  for (let i = clubSnapshots.length - 1; i >= 0; i -= 1) {
    const snap = clubSnapshots[i];
    if (
      snap !== latest &&
      !snapshotsRepresentSameDate(snap, latest) &&
      compareProgressionSnapshots(snap, latest) < 0
    ) {
      return snap;
    }
  }
  return null;
}

/**
 * Pure snapshot-driven dismissed target recheck evaluator (R602).
 * Compares each dismissed target's dismissal-date baseline snapshot (with clean legacy
 * fallback to the previous snapshot) against the latest snapshot using only visible
 * market, contract, club, and budget fields (zero raw CA/PA).
 */
export function evaluateDismissedTargetRecheck(
  options: EvaluateDismissedTargetRecheckOptions,
): DismissedTargetRecheckReport {
  const {
    archive,
    agentQuotes,
    clubName,
    currencySymbol = DEFAULT_CURRENCY_SYMBOL,
    currentSquadPlayers,
    currentWageBudgetWeekly = null,
    baselineSnapshotOverride = null,
    latestSnapshotOverride = null,
    targetNameByUid,
  } = options;

  const normalizedClub = (clubName ?? '').trim().toLowerCase();
  const clubSnapshots = archive
    .filter((snap) => {
      if (!normalizedClub) return true;
      return snap.clubName.trim().toLowerCase() === normalizedClub;
    })
    .slice()
    .sort(compareProgressionSnapshots);

  const latest =
    latestSnapshotOverride ??
    (clubSnapshots.length > 0 ? clubSnapshots[clubSnapshots.length - 1] : null);

  if (!latest) {
    return { latestSaveDate: '', items: [], signedIntoSquad: [] };
  }

  const squadNameByUid = new Map<number, string>();
  for (const p of Object.values(latest.players)) {
    if (!p.onTrial && typeof p.uid === 'number' && p.uid > 0) {
      squadNameByUid.set(Math.round(p.uid), p.name);
    }
  }
  if (currentSquadPlayers) {
    for (const p of currentSquadPlayers) {
      if (!p.onTrial && typeof p.uid === 'number' && Number.isFinite(p.uid) && p.uid > 0) {
        squadNameByUid.set(Math.round(p.uid), p.name);
      }
    }
  }

  const items: DismissedTargetRecheckItem[] = [];
  const signedIntoSquad: Array<{ uid: number; name: string }> = [];
  const latestDate = parseFmDate(latest.saveDate, { allowBareYear: false });

  for (const quote of Object.values(agentQuotes)) {
    const effectiveReason: AgentQuoteDismissReason | null =
      quote.dismissReason ?? (quote.interest === 'not_interested' ? 'unwilling' : null);
    if (!effectiveReason) continue;

    const uid = Math.round(quote.targetUid);
    const signedName = squadNameByUid.get(uid);
    if (signedName) {
      signedIntoSquad.push({ uid, name: signedName });
      continue;
    }

    if (quote.dismissedSaveDate) {
      const dismissedInfo = datesMatchOrMs(quote.dismissedSaveDate);
      const latestInfo = datesMatchOrMs(latest.saveDate);
      if (
        (dismissedInfo.ms !== null &&
          latestInfo.ms !== null &&
          dismissedInfo.ms >= latestInfo.ms) ||
        (dismissedInfo.key !== '' && dismissedInfo.key === latestInfo.key)
      ) {
        continue;
      }
    }

    const baseline = resolveBaselineSnapshotForQuote(
      quote,
      clubSnapshots,
      latest,
      baselineSnapshotOverride,
    );
    if (
      !baseline ||
      baseline === latest ||
      snapshotsRepresentSameDate(baseline, latest) ||
      compareProgressionSnapshots(baseline, latest) >= 0
    ) {
      continue;
    }

    const baseTarget = baseline.shortlistTargets?.[uid] ?? null;
    const currTarget = latest.shortlistTargets?.[uid] ?? null;

    // Anchor elapsed days on dismissedSaveDate when available and valid, else baseline.saveDate
    const baselineDate =
      (quote.dismissedSaveDate && !baselineSnapshotOverride
        ? parseFmDate(quote.dismissedSaveDate, { allowBareYear: false })
        : null) ?? parseFmDate(baseline.saveDate, { allowBareYear: false });
    const daysElapsed =
      baselineDate && latestDate
        ? Math.max(
            0,
            Math.round((latestDate.getTime() - baselineDate.getTime()) / MS_PER_DAY_RECHECK),
          )
        : null;

    const triggers: DismissedTargetRecheckTrigger[] = [];

    // 1. Free agency flip
    if (currTarget && currTarget.isFreeAgent && (!baseTarget || !baseTarget.isFreeAgent)) {
      triggers.push({
        kind: 'free_agent',
        label: 'Now Free Agent',
        tone: 'positive',
      });
    }

    // 2. Bosman <=6m entry
    if (currTarget && !currTarget.isFreeAgent) {
      const baseExpiry = baseTarget
        ? resolveEffectiveExpiryMonths(baseTarget, parseFmDate(baseline.saveDate))
        : null;
      const currExpiry = resolveEffectiveExpiryMonths(currTarget, latestDate);
      if (
        currExpiry !== null &&
        currExpiry > 0 &&
        currExpiry <= 6 &&
        (baseExpiry === null || baseExpiry > 6)
      ) {
        triggers.push({
          kind: 'bosman_6m',
          label: 'Bosman ≤6m',
          tone: 'positive',
        });
      }
    }

    // 3. Visible price drop
    const baseVal = baseTarget
      ? readValidTransferValue(baseTarget, { requirePositive: true })
      : null;
    const currVal = currTarget ? readValidTransferValue(currTarget) : null;
    if (baseVal !== null && currVal !== null && currVal < baseVal) {
      const drop = baseVal - currVal;
      triggers.push({
        kind: 'price_drop',
        label: `Price -${formatClubMoney(drop, currencySymbol)}`,
        tone: 'positive',
      });
    }

    // 4. Release clause drop
    if (
      baseTarget &&
      currTarget &&
      typeof baseTarget.minReleaseClause === 'number' &&
      typeof currTarget.minReleaseClause === 'number' &&
      currTarget.minReleaseClause < baseTarget.minReleaseClause
    ) {
      triggers.push({
        kind: 'clause_drop',
        label: `Clause ↓ ${formatClubMoney(currTarget.minReleaseClause, currencySymbol)}`,
        tone: 'positive',
      });
    }

    // 5. Club weekly wage budget rose >= 10% for "Too Expensive" refusals
    if (effectiveReason === 'too_expensive') {
      const baseWageBudget =
        !baselineSnapshotOverride &&
        typeof quote.dismissedWageBudgetWeekly === 'number' &&
        quote.dismissedWageBudgetWeekly > 0
          ? quote.dismissedWageBudgetWeekly
          : typeof baseline.clubWageBudgetWeekly === 'number' && baseline.clubWageBudgetWeekly > 0
            ? baseline.clubWageBudgetWeekly
            : null;
      const latestWageBudget =
        typeof latest.clubWageBudgetWeekly === 'number' && latest.clubWageBudgetWeekly > 0
          ? latest.clubWageBudgetWeekly
          : typeof currentWageBudgetWeekly === 'number' && currentWageBudgetWeekly > 0
            ? currentWageBudgetWeekly
            : null;
      if (baseWageBudget !== null && latestWageBudget !== null) {
        const ratio = (latestWageBudget - baseWageBudget) / baseWageBudget;
        if (ratio >= WAGE_BUDGET_RISE_RATIO) {
          const pct = Math.round(ratio * 100);
          triggers.push({
            kind: 'wage_budget_rise',
            label: `Wage Budget +${pct}%`,
            tone: 'positive',
          });
        }
      }
    }

    // 6. Club move
    if (baseTarget && currTarget) {
      const baseClubKey = normalizeClubKey(baseTarget.currentClub);
      const currClubKey = normalizeClubKey(currTarget.currentClub);
      if (currClubKey && currClubKey !== baseClubKey) {
        triggers.push({
          kind: 'club_move',
          label: `Moved → ${currTarget.currentClub!.trim()}`,
          tone: 'info',
        });
      }
    }

    // 7. New transfer window (>= 120 in-game days elapsed)
    if (daysElapsed !== null && daysElapsed >= NEW_WINDOW_RECHECK_DAYS) {
      triggers.push({
        kind: 'new_window_120d',
        label: `New Window (${daysElapsed}d)`,
        tone: 'info',
      });
    }

    if (triggers.length === 0) continue;

    const resolvedName =
      currTarget?.name ?? baseTarget?.name ?? targetNameByUid?.[uid] ?? `Target #${uid}`;
    const resolvedClub = currTarget?.isFreeAgent
      ? 'Free Agent'
      : (currTarget?.currentClub ?? baseTarget?.currentClub);

    items.push({
      uid,
      name: resolvedName,
      ...(resolvedClub ? { currentClub: resolvedClub } : {}),
      dismissReason: effectiveReason,
      dismissedSaveDate: quote.dismissedSaveDate ?? null,
      baselineSaveDate: baseline.saveDate,
      latestSaveDate: latest.saveDate,
      triggers,
      daysElapsed,
    });
  }

  return {
    latestSaveDate: latest.saveDate,
    items,
    signedIntoSquad,
  };
}
