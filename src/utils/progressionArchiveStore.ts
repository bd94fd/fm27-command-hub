/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Scoring-free progression snapshot archive persistence and dismissed-target
 * recheck evaluation (R871). Kept separate from `progressionDiff.ts` so UI
 * surfaces that only read snapshots or evaluate dismissed shortlist triggers
 * never pull `clubDnaEngine` or `metaScoreEngine`.
 */

import { publishCrossTabUpdate } from '../services/crossTabSync';
import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeStringStorage,
  type StorageLike,
} from './browserStorage';
import { monthsBetweenDates } from './contractExpiryHelper';
import { parseFmDate } from './fmDate';
import { DEFAULT_CURRENCY_SYMBOL, formatClubMoney, type CurrencySymbol } from './formatting';
import {
  compareProgressionSnapshots,
  FM27_PROGRESSION_ARCHIVE_KEY,
  MAX_PROGRESSION_SNAPSHOTS,
  normalizeProgressionArchive,
  type ProgressionSnapshot,
  type ShortlistTargetSnapshot,
} from './progressionArchiveSchema';
import type {
  AgentQuoteDismissReason,
  ShortlistAgentQuote,
  ShortlistAgentQuoteMap,
} from './shortlistAgentQuotesSchema';
import { readValidTransferValue } from './valuationGuards';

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

export function getCachedProgressionArchive(
  storage?: StorageLike | null,
): ProgressionSnapshot[] | undefined {
  const store = storage === undefined ? resolveBrowserStorage() : storage;
  return store ? progressionArchiveCache.get(store)?.parsed : undefined;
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

export function normalizeClubKey(club?: string): string {
  return (club ?? '').trim().toLowerCase();
}

export function resolveEffectiveExpiryMonths(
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

export type { ProgressionSnapshot };
