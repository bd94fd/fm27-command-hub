/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Multi-signal sell-high timing engine (Roadmap: R521, matching mezzala's sell_high.py).
 * Pure, deterministic, zero-CA/PA engine evaluating permanent owned players across:
 *   4 single-save signals:
 *     1. Past peak age (>= 29 outfield, >= 32 goalkeeper)
 *     2. At development ceiling (potential - ability <= 0.5 stars when potentialUncertain is false)
 *     3. Overvalued vs peers (marketValue >= 1.3x club peer median for players aged >= 24)
 *     4. Expiring contract (contractExpiryMonths <= 12)
 *   2 cross-snapshot signals:
 *     5. Value drawdown (current marketValue >= 10% below highest prior snapshot transferValue)
 *     6. Stalled growth with rising value (>= 180 in-game days with non-increasing visible
 *        attribute sum and star ability while marketValue rose >= 10%)
 *
 * Strictly excludes `capped`, `unset`, and `zero` valuations from value-based signals and
 * club peer-median baselines. Never reads, stores, or emits raw CA/PA.
 */

import type { PlayerRecord } from '../types/fm27';
import type { CompactPlayerSnapshot, SaveHistoryPoint } from '../services/saveCache';
import { isValidAttribute } from './attributeValidity';
import { parseFmDate } from './fmDate';
import { isGoalkeeperPlayer } from './goalkeeperHelpers';
import { canRenewPlayerContract } from './loanSemantics';
import type {
  PlayerProgressionSnapshot,
  ProgressionSnapshot,
  ShortlistTargetValueState,
} from './progressionArchiveSchema';

export type SellHighSignalId =
  | 'past_peak_age'
  | 'at_ceiling'
  | 'overvalued_vs_peers'
  | 'expiring_contract'
  | 'value_drawdown'
  | 'stalled_growth_rising_value';

export type SellHighSignalCategory = 'single_save' | 'multi_save';

export interface SellHighSignal {
  id: SellHighSignalId;
  category: SellHighSignalCategory;
  label: string;
  detail: string;
  tone: 'warning' | 'critical' | 'info' | 'neutral';
}

export interface SellHighCandidate {
  player: PlayerRecord;
  uid: number | null;
  signals: SellHighSignal[];
  signalCount: number;
  singleSaveSignalCount: number;
  multiSaveSignalCount: number;
  currentValue: number | null;
  hasUsableValue: boolean;
  peakValue: number | null;
  peakDate: string | null;
  drawdownPct: number | null;
  peerMultiple: number | null;
  stalledDays: number | null;
  stalledValueRisePct: number | null;
  stalledAttributeSumDelta: number | null;
  stalledAbilityDelta: number | null;
  contractMonthsLeft: number | null;
}

export interface SellHighTimingReport {
  candidates: SellHighCandidate[];
  multiSaveCandidates: SellHighCandidate[];
  clubPeerMedian: number | null;
  eligiblePeerCount: number;
  hasMultiSaveHistory: boolean;
  totalSignalsEvaluated: 4 | 6;
}

export interface SnapshotPairSellHighEntry {
  uid: number;
  name: string;
  position: string;
  age: number;
  fromAbility: number;
  toAbility: number;
  abilityDelta: number;
  fromValue: number;
  toValue: number;
  valueDelta: number;
  valueDeltaPct: number;
  peakPriorValue: number | null;
  peakPriorDate: string | null;
  drawdownPct: number | null;
  stalledDays: number | null;
  attributeSumDelta: number | null;
  hasDrawdown: boolean;
  hasStalledGrowthSpike: boolean;
  isFlatAbilityValueShift: boolean;
  signalLabels: string[];
}

export interface SnapshotPairSellHighReport {
  fromDate: string;
  toDate: string;
  daysElapsed: number | null;
  drawdownCount: number;
  stalledGrowthCount: number;
  flatAbilityShiftCount: number;
  entries: SnapshotPairSellHighEntry[];
}

const MS_PER_DAY = 86_400_000;
const OUTFIELD_PEAK_AGE = 29;
const GK_PEAK_AGE = 32;
const CEILING_HEADROOM_MAX = 0.5;
const OVERVALUED_MIN_AGE = 24;
const OVERVALUED_PEER_MULTIPLIER = 1.3;
const EXPIRING_MAX_MONTHS = 12;
const DRAWDOWN_MIN_RATIO = 0.1;
const STALLED_MIN_DAYS = 180;
const STALLED_MIN_VALUE_RISE_RATIO = 0.1;

const EXCLUDED_VALUE_STATES = new Set<ShortlistTargetValueState>(['capped', 'unset', 'zero']);

/**
 * Returns true only when a market valuation is finite, strictly positive, and
 * not flagged as `capped`, `unset`, or `zero`.
 */
export function isUsableMarketValue(
  value: number | null | undefined,
  state?: ShortlistTargetValueState | null,
  cappedFlag?: boolean | null,
): value is number {
  if (cappedFlag === true) return false;
  if (state && EXCLUDED_VALUE_STATES.has(state)) return false;
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Computes the median of a list of finite numbers, returning `null` when empty.
 */
export function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function hasPositiveStarRating(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function resolveContractMonthsLeft(player: PlayerRecord, saveDateMs: number | null): number | null {
  if (
    typeof player.contractExpiryMonths === 'number' &&
    Number.isFinite(player.contractExpiryMonths) &&
    player.contractExpiryMonths > 0
  ) {
    return Math.round(player.contractExpiryMonths);
  }
  if (saveDateMs === null || !player.expires) return null;
  const expiryDate = parseFmDate(player.expires, { allowBareYear: true });
  if (!expiryDate) return null;
  const diffDays = (expiryDate.getTime() - saveDateMs) / MS_PER_DAY;
  return Math.max(0, Math.round(diffDays / 30.4375));
}

function isDisallowedAttributeKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    key.includes('_') ||
    lower === 'ca' ||
    lower === 'pa' ||
    lower === 'currentability' ||
    lower === 'potentialability'
  );
}

/**
 * Computes the delta between current and prior visible numeric attributes across
 * the shared attribute keys present in both snapshots (zero raw CA/PA).
 * Returns `null` when fewer than 1 shared visible numeric attributes exist.
 */
function computeSharedAttributeSumDelta(
  priorAttrs: Record<string, number> | undefined,
  currentAttrs: PlayerRecord['attributes'] | Record<string, number> | undefined,
): number | null {
  if (!priorAttrs || !currentAttrs) return null;
  let sharedCount = 0;
  let delta = 0;
  for (const [key, prevVal] of Object.entries(priorAttrs)) {
    if (isDisallowedAttributeKey(key)) continue;
    if (!isValidAttribute(prevVal)) continue;
    const currVal = (currentAttrs as Record<string, unknown>)[key];
    if (!isValidAttribute(currVal)) continue;
    delta += currVal - prevVal;
    sharedCount += 1;
  }
  return sharedCount > 0 ? Math.round(delta) : null;
}

interface PriorPlayerPoint {
  saveDate: string;
  saveDateMs: number | null;
  snapshot: PlayerProgressionSnapshot;
}

function collectPriorSnapshots(
  archive: readonly ProgressionSnapshot[],
  currentSaveDateMs: number | null,
  clubName?: string,
): ProgressionSnapshot[] {
  if (archive.length === 0) return [];
  const normalizedClub = clubName?.trim().toLowerCase() || '';
  const scoped = normalizedClub
    ? archive.filter((s) => !s.clubName || s.clubName.trim().toLowerCase() === normalizedClub)
    : [...archive];

  const dated = scoped
    .map((snap) => ({
      snap,
      ms: parseFmDate(snap.saveDate, { allowBareYear: false })?.getTime() ?? null,
    }))
    .filter(({ ms }) => {
      if (currentSaveDateMs === null || ms === null) return true;
      return ms < currentSaveDateMs;
    })
    .sort((a, b) => (a.ms ?? 0) - (b.ms ?? 0));

  return dated.map((entry) => entry.snap);
}

/**
 * Evaluates all permanent owned players across the 4 single-save and 2 cross-snapshot
 * sell-high timing signals, ranking candidates by signal count then current market value.
 */
export function evaluateSellHighTiming(params: {
  players: readonly PlayerRecord[];
  saveDate?: string | null;
  progressionArchive?: readonly ProgressionSnapshot[];
  clubName?: string;
}): SellHighTimingReport {
  const { players, saveDate, progressionArchive = [], clubName } = params;
  const saveDateMs = saveDate
    ? (parseFmDate(saveDate, { allowBareYear: false })?.getTime() ?? null)
    : null;

  const ownedPlayers = players.filter((p) => canRenewPlayerContract(p));

  // Club peer-median baseline uses only permanent owned players with usable valuations.
  const peerValues: number[] = [];
  for (const player of ownedPlayers) {
    if (
      isUsableMarketValue(player.marketValue, player.marketValueState, player.marketValueCapped)
    ) {
      peerValues.push(player.marketValue);
    }
  }
  const clubPeerMedian = computeMedian(peerValues);

  const priorSnapshots = collectPriorSnapshots(progressionArchive, saveDateMs, clubName);
  const priorByUid = new Map<number, PriorPlayerPoint[]>();
  let hasPriorValuedSnapshot = false;

  for (const snap of priorSnapshots) {
    const snapMs = parseFmDate(snap.saveDate, { allowBareYear: false })?.getTime() ?? null;
    for (const entry of Object.values(snap.players)) {
      if (!entry || !canRenewPlayerContract(entry)) continue;
      if (typeof entry.uid !== 'number' || !Number.isFinite(entry.uid) || entry.uid <= 0) continue;
      if (isUsableMarketValue(entry.transferValue, entry.transferValueState, false)) {
        hasPriorValuedSnapshot = true;
      }
      const list = priorByUid.get(entry.uid);
      const point: PriorPlayerPoint = {
        saveDate: snap.saveDate,
        saveDateMs: snapMs,
        snapshot: entry,
      };
      if (list) list.push(point);
      else priorByUid.set(entry.uid, [point]);
    }
  }

  const hasMultiSaveHistory = hasPriorValuedSnapshot && peerValues.length > 0;
  const totalSignalsEvaluated: 4 | 6 = hasMultiSaveHistory ? 6 : 4;

  const candidates: SellHighCandidate[] = [];

  for (const player of ownedPlayers) {
    const signals: SellHighSignal[] = [];
    const currentValue = isUsableMarketValue(
      player.marketValue,
      player.marketValueState,
      player.marketValueCapped,
    )
      ? Math.round(player.marketValue)
      : null;
    const isGk = isGoalkeeperPlayer(player);
    const peakAgeThreshold = isGk ? GK_PEAK_AGE : OUTFIELD_PEAK_AGE;

    // 1. Past peak age
    if (
      typeof player.age === 'number' &&
      Number.isFinite(player.age) &&
      player.age >= peakAgeThreshold
    ) {
      signals.push({
        id: 'past_peak_age',
        category: 'single_save',
        label: 'Peak Age',
        detail: `${isGk ? 'Goalkeeper' : 'Outfield'} aged ${Math.floor(player.age)} (>= ${peakAgeThreshold})`,
        tone: 'warning',
      });
    }

    // 2. At development ceiling
    if (
      !player.potentialUncertain &&
      hasPositiveStarRating(player.ability) &&
      hasPositiveStarRating(player.potential) &&
      player.potential - player.ability <= CEILING_HEADROOM_MAX + 1e-9
    ) {
      signals.push({
        id: 'at_ceiling',
        category: 'single_save',
        label: 'At Ceiling',
        detail: `Within ${CEILING_HEADROOM_MAX.toFixed(1)}★ of potential (${player.ability.toFixed(1)}★/${player.potential.toFixed(1)}★)`,
        tone: 'neutral',
      });
    }

    // 3. Overvalued vs club peers
    let peerMultiple: number | null = null;
    if (
      currentValue !== null &&
      typeof player.age === 'number' &&
      Number.isFinite(player.age) &&
      player.age >= OVERVALUED_MIN_AGE &&
      clubPeerMedian !== null &&
      clubPeerMedian > 0
    ) {
      const ratio = currentValue / clubPeerMedian;
      if (ratio >= OVERVALUED_PEER_MULTIPLIER - 1e-9) {
        peerMultiple = Number(ratio.toFixed(1));
        signals.push({
          id: 'overvalued_vs_peers',
          category: 'single_save',
          label: `Overvalued ${peerMultiple.toFixed(1)}x`,
          detail: `Valued at ${peerMultiple.toFixed(1)}x club peer median`,
          tone: 'info',
        });
      }
    }

    // 4. Expiring contract
    const contractMonthsLeft = resolveContractMonthsLeft(player, saveDateMs);
    if (contractMonthsLeft !== null && contractMonthsLeft <= EXPIRING_MAX_MONTHS) {
      signals.push({
        id: 'expiring_contract',
        category: 'single_save',
        label: 'Expiring ≤12m',
        detail: `${contractMonthsLeft}m remaining on contract`,
        tone: 'critical',
      });
    }

    // Cross-snapshot signals (5 & 6)
    let peakValue: number | null = null;
    let peakDate: string | null = null;
    let drawdownPct: number | null = null;
    let stalledDays: number | null = null;
    let stalledValueRisePct: number | null = null;
    let stalledAttributeSumDelta: number | null = null;
    let stalledAbilityDelta: number | null = null;

    const uid =
      typeof player.uid === 'number' && Number.isFinite(player.uid) && player.uid > 0
        ? Math.round(player.uid)
        : null;
    const historyPoints = uid !== null ? (priorByUid.get(uid) ?? []) : [];

    if (currentValue !== null && historyPoints.length > 0) {
      // 5. Value drawdown from highest prior snapshot peak
      for (const point of historyPoints) {
        if (
          isUsableMarketValue(
            point.snapshot.transferValue,
            point.snapshot.transferValueState,
            false,
          )
        ) {
          if (peakValue === null || point.snapshot.transferValue > peakValue) {
            peakValue = Math.round(point.snapshot.transferValue);
            peakDate = point.saveDate;
          }
        }
      }
      if (peakValue !== null && peakValue > 0) {
        const dropRatio = (peakValue - currentValue) / peakValue;
        if (dropRatio >= DRAWDOWN_MIN_RATIO - 1e-9) {
          drawdownPct = Math.round(dropRatio * 100);
          signals.push({
            id: 'value_drawdown',
            category: 'multi_save',
            label: 'Value Drawdown',
            detail: `Down ${drawdownPct}% from prior peak on ${peakDate ?? 'earlier save'}`,
            tone: 'critical',
          });
        }
      }

      // 6. Stalled growth with rising value over >= 180 in-game days
      if (saveDateMs !== null) {
        for (const point of historyPoints) {
          if (point.saveDateMs === null) continue;
          const elapsedDays = Math.round((saveDateMs - point.saveDateMs) / MS_PER_DAY);
          if (elapsedDays < STALLED_MIN_DAYS) continue;
          if (
            !isUsableMarketValue(
              point.snapshot.transferValue,
              point.snapshot.transferValueState,
              false,
            )
          ) {
            continue;
          }
          const priorVal = point.snapshot.transferValue;
          const riseRatio = (currentValue - priorVal) / priorVal;
          if (riseRatio < STALLED_MIN_VALUE_RISE_RATIO - 1e-9) continue;

          const priorAbility = point.snapshot.abilityStars;
          const hasAbilityComparison =
            hasPositiveStarRating(priorAbility) && hasPositiveStarRating(player.ability);
          const abilityDelta = hasAbilityComparison
            ? Number((player.ability - priorAbility).toFixed(2))
            : null;
          if (abilityDelta !== null && abilityDelta > 0) continue;

          const attrSumDelta = computeSharedAttributeSumDelta(
            point.snapshot.attributes,
            player.attributes,
          );
          if (attrSumDelta !== null && attrSumDelta > 0) continue;
          if (!hasAbilityComparison && attrSumDelta === null) continue;

          stalledDays = elapsedDays;
          stalledValueRisePct = Math.round(riseRatio * 100);
          stalledAttributeSumDelta = attrSumDelta;
          stalledAbilityDelta = abilityDelta;
          signals.push({
            id: 'stalled_growth_rising_value',
            category: 'multi_save',
            label: 'Stalled Growth',
            detail: `Value +${stalledValueRisePct}% over ${stalledDays}d with flat growth`,
            tone: 'warning',
          });
          break;
        }
      }
    }

    if (signals.length === 0) continue;

    const singleSaveSignalCount = signals.filter((s) => s.category === 'single_save').length;
    const multiSaveSignalCount = signals.length - singleSaveSignalCount;

    candidates.push({
      player,
      uid,
      signals,
      signalCount: signals.length,
      singleSaveSignalCount,
      multiSaveSignalCount,
      currentValue,
      hasUsableValue: currentValue !== null,
      peakValue,
      peakDate,
      drawdownPct,
      peerMultiple,
      stalledDays,
      stalledValueRisePct,
      stalledAttributeSumDelta,
      stalledAbilityDelta,
      contractMonthsLeft,
    });
  }

  candidates.sort(
    (a, b) =>
      b.signalCount - a.signalCount ||
      (b.currentValue ?? -1) - (a.currentValue ?? -1) ||
      a.player.name.localeCompare(b.player.name),
  );

  const multiSaveCandidates = candidates.filter((c) => c.multiSaveSignalCount > 0);

  return {
    candidates,
    multiSaveCandidates,
    clubPeerMedian,
    eligiblePeerCount: peerValues.length,
    hasMultiSaveHistory,
    totalSignalsEvaluated,
  };
}

function findProgressionSnapshotByDate(
  archive: readonly ProgressionSnapshot[],
  inGameDate: string,
): ProgressionSnapshot | null {
  const targetMs = parseFmDate(inGameDate, { allowBareYear: false })?.getTime() ?? null;
  for (const snap of archive) {
    if (snap.saveDate === inGameDate) return snap;
    if (targetMs !== null) {
      const snapMs = parseFmDate(snap.saveDate, { allowBareYear: false })?.getTime() ?? null;
      if (snapMs === targetMs) return snap;
    }
  }
  return null;
}

/**
 * Computes sell-high timing trajectories (drawdowns, stalled-growth price spikes,
 * and flat-ability value shifts) between two selected `SaveHistoryPoint` snapshots
 * for the `SaveSnapshotDiffPanel` "Sell-High Timing" tab.
 */
export function buildSnapshotPairSellHighDiff(params: {
  fromSnapshot: SaveHistoryPoint;
  toSnapshot: SaveHistoryPoint;
  allSnapshots?: readonly SaveHistoryPoint[];
  progressionArchive?: readonly ProgressionSnapshot[];
}): SnapshotPairSellHighReport {
  const {
    fromSnapshot,
    toSnapshot,
    allSnapshots = [fromSnapshot, toSnapshot],
    progressionArchive = [],
  } = params;

  const fromMs = parseFmDate(fromSnapshot.inGameDate, { allowBareYear: false })?.getTime() ?? null;
  const toMs = parseFmDate(toSnapshot.inGameDate, { allowBareYear: false })?.getTime() ?? null;
  const daysElapsed =
    fromMs !== null && toMs !== null ? Math.max(0, Math.round((toMs - fromMs) / MS_PER_DAY)) : null;

  const fromByUid = new Map<number, CompactPlayerSnapshot>();
  for (const p of fromSnapshot.players) {
    if (canRenewPlayerContract(p)) fromByUid.set(p.uid, p);
  }

  // Track peak prior value per uid across all snapshots strictly before (or up to) toSnapshot
  const peakPriorByUid = new Map<number, { value: number; date: string }>();
  for (const snap of allSnapshots) {
    if (snap.cacheKey === toSnapshot.cacheKey) continue;
    const snapMs = parseFmDate(snap.inGameDate, { allowBareYear: false })?.getTime() ?? null;
    if (toMs !== null && snapMs !== null && snapMs >= toMs) continue;
    for (const p of snap.players) {
      if (!canRenewPlayerContract(p)) continue;
      if (!isUsableMarketValue(p.marketValue, p.marketValueState, false)) continue;
      const existing = peakPriorByUid.get(p.uid);
      if (!existing || p.marketValue > existing.value) {
        peakPriorByUid.set(p.uid, { value: Math.round(p.marketValue), date: snap.inGameDate });
      }
    }
  }

  const fromProgSnap = findProgressionSnapshotByDate(progressionArchive, fromSnapshot.inGameDate);
  const toProgSnap = findProgressionSnapshotByDate(progressionArchive, toSnapshot.inGameDate);

  const entries: SnapshotPairSellHighEntry[] = [];

  for (const curr of toSnapshot.players) {
    if (!canRenewPlayerContract(curr)) continue;
    const prev = fromByUid.get(curr.uid);
    if (!prev) continue;
    if (!isUsableMarketValue(curr.marketValue, curr.marketValueState, false)) continue;
    if (!isUsableMarketValue(prev.marketValue, prev.marketValueState, false)) continue;

    const fromValue = Math.round(prev.marketValue);
    const toValue = Math.round(curr.marketValue);
    const valueDelta = toValue - fromValue;
    const valueDeltaPct = Math.round((valueDelta / fromValue) * 100);
    const hasAbilityComparison =
      hasPositiveStarRating(prev.ability) && hasPositiveStarRating(curr.ability);
    const abilityDelta = hasAbilityComparison
      ? Number((curr.ability - prev.ability).toFixed(2))
      : 0;

    // Peak prior value includes at least `fromSnapshot`
    const recordedPeak = peakPriorByUid.get(curr.uid);
    const peakPriorValue =
      recordedPeak && recordedPeak.value >= fromValue ? recordedPeak.value : fromValue;
    const peakPriorDate =
      recordedPeak && recordedPeak.value >= fromValue ? recordedPeak.date : fromSnapshot.inGameDate;

    const dropRatio = peakPriorValue > 0 ? (peakPriorValue - toValue) / peakPriorValue : 0;
    const hasDrawdown = dropRatio >= DRAWDOWN_MIN_RATIO - 1e-9;
    const drawdownPct = hasDrawdown ? Math.round(dropRatio * 100) : null;

    const fromProgEntry = fromProgSnap?.players[curr.uid];
    const toProgEntry = toProgSnap?.players[curr.uid];
    const attrSumDelta = computeSharedAttributeSumDelta(
      fromProgEntry && canRenewPlayerContract(fromProgEntry) ? fromProgEntry.attributes : undefined,
      toProgEntry && canRenewPlayerContract(toProgEntry) ? toProgEntry.attributes : undefined,
    );

    const hasVerifiedGrowthMetric = hasAbilityComparison || attrSumDelta !== null;
    const riseRatio = (toValue - fromValue) / fromValue;
    const hasStalledGrowthSpike =
      daysElapsed !== null &&
      daysElapsed >= STALLED_MIN_DAYS &&
      hasVerifiedGrowthMetric &&
      (!hasAbilityComparison || abilityDelta <= 0) &&
      (attrSumDelta === null || attrSumDelta <= 0) &&
      riseRatio >= STALLED_MIN_VALUE_RISE_RATIO - 1e-9;

    const isFlatAbilityValueShift = hasAbilityComparison && abilityDelta === 0 && valueDelta !== 0;

    if (!hasDrawdown && !hasStalledGrowthSpike && !isFlatAbilityValueShift) {
      continue;
    }

    const signalLabels: string[] = [];
    if (hasDrawdown) signalLabels.push('Value Drawdown');
    if (hasStalledGrowthSpike) signalLabels.push('Stalled Growth Spike');
    if (isFlatAbilityValueShift && !hasDrawdown && !hasStalledGrowthSpike) {
      signalLabels.push(valueDelta > 0 ? 'Flat-Star Value Rise' : 'Flat-Star Value Drop');
    }

    entries.push({
      uid: curr.uid,
      name: curr.name,
      position: curr.position,
      age: curr.age,
      fromAbility: prev.ability,
      toAbility: curr.ability,
      abilityDelta,
      fromValue,
      toValue,
      valueDelta,
      valueDeltaPct,
      peakPriorValue,
      peakPriorDate,
      drawdownPct,
      stalledDays: hasStalledGrowthSpike ? daysElapsed : null,
      attributeSumDelta: attrSumDelta,
      hasDrawdown,
      hasStalledGrowthSpike,
      isFlatAbilityValueShift,
      signalLabels,
    });
  }

  entries.sort((a, b) => {
    const scoreA =
      (a.hasDrawdown ? 2 : 0) +
      (a.hasStalledGrowthSpike ? 2 : 0) +
      (a.isFlatAbilityValueShift ? 1 : 0);
    const scoreB =
      (b.hasDrawdown ? 2 : 0) +
      (b.hasStalledGrowthSpike ? 2 : 0) +
      (b.isFlatAbilityValueShift ? 1 : 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    return Math.abs(b.valueDelta) - Math.abs(a.valueDelta) || a.name.localeCompare(b.name);
  });

  return {
    fromDate: fromSnapshot.inGameDate,
    toDate: toSnapshot.inGameDate,
    daysElapsed,
    drawdownCount: entries.filter((e) => e.hasDrawdown).length,
    stalledGrowthCount: entries.filter((e) => e.hasStalledGrowthSpike).length,
    flatAbilityShiftCount: entries.filter((e) => e.isFlatAbilityValueShift).length,
    entries,
  };
}
