/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Save Chronicle enrichment selector (R370).
 * Pairs user-authored career chapters with cached SaveHistoryPoint snapshots,
 * competitive MatchLogEntry records, and SeasonRecapReport data while strictly
 * enforcing the Zero Raw CA/PA guarantee (star ratings, match stats, transfers,
 * and finances only).
 */

import type { MatchLogEntry } from '../types/fm27';
import type {
  ChronicleChapter,
  CompactPlayerSnapshot,
  SaveHistoryPoint,
} from '../services/saveCache';
import { normalizeChronicleClubScope } from '../services/saveCache';
import type { SeasonRecapReport } from './seasonRecapAwards';
import { parseSaveDateMs } from './saveJourneyTimeline';
import { formatDisplayDate } from './dateFormat';
import { classifyMatchEntryBucket } from './matchScopeHelpers';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatSignedClubMoney,
  formatStarRating,
  type CurrencySymbol,
} from './formatting';

export type ChronicleMilestoneTone = 'emerald' | 'sky' | 'amber' | 'rose' | 'slate';

export interface ChronicleMilestone {
  id: string;
  label: string;
  tone: ChronicleMilestoneTone;
}

export interface ChronicleTransferHighlight {
  name: string;
  position: string;
  abilityStars: string;
  marketValueLabel: string | null;
}

export interface ChronicleLeagueSwing {
  from: number;
  to: number;
  /** Positive means climbed up the table (e.g. 6th -> 2nd = +4). */
  delta: number;
}

export interface ChronicleBiggestWin {
  opponent: string;
  score: string;
  venue: string;
  competition: string;
  date: string;
  margin: number;
}

export interface ChronicleBalanceChange {
  from: number;
  to: number;
  delta: number;
  formattedDelta: string;
}

export interface ChronicleChapterRecord {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  cleanSheets: number;
  ppg: number | null;
}

export interface EnrichedChronicleChapter {
  chapter: ChronicleChapter;
  dateRangeLabel: string;
  snapshotCount: number;
  latestSnapshotDate: string | null;
  leagueFinish: { position: number; points: number | null } | null;
  leaguePositionSwing: ChronicleLeagueSwing | null;
  record: ChronicleChapterRecord;
  biggestWin: ChronicleBiggestWin | null;
  longestUnbeatenRun: number;
  arrivals: ChronicleTransferHighlight[];
  departures: ChronicleTransferHighlight[];
  balanceChange: ChronicleBalanceChange | null;
  milestones: ChronicleMilestone[];
}

export interface EnrichChronicleInput {
  clubName: string;
  chapters: ReadonlyArray<ChronicleChapter>;
  snapshots: ReadonlyArray<SaveHistoryPoint>;
  matches: ReadonlyArray<MatchLogEntry>;
  recapReport?: SeasonRecapReport | null;
  currencySymbol?: CurrencySymbol;
}

function parseScorePair(score: string): [number, number] | null {
  const m = (score || '').match(/(\d+)\s*[-–:]\s*(\d+)/);
  if (!m) return null;
  const a = Number.parseInt(m[1] ?? '', 10);
  const b = Number.parseInt(m[2] ?? '', 10);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return [a, b];
}

function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

function isWithinDateBounds(dateMs: number, startMs: number, endMs: number): boolean {
  if (dateMs <= 0) return startMs <= 0 && endMs <= 0;
  if (startMs > 0 && dateMs < startMs) return false;
  if (endMs > 0 && dateMs > endMs) return false;
  return true;
}

interface TimedChronicleEntry<T> {
  item: T;
  dateMs: number;
}

export interface IndexedChronicleData {
  sameClubSnapshots: ReadonlyArray<TimedChronicleEntry<SaveHistoryPoint>>;
  competitiveMatches: ReadonlyArray<TimedChronicleEntry<MatchLogEntry>>;
}

function binarySearchBound<T>(
  entries: ReadonlyArray<TimedChronicleEntry<T>>,
  targetMs: number,
  inclusive: boolean,
): number {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const ms = entries[mid].dateMs;
    if (inclusive ? ms <= targetMs : ms < targetMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function sliceTimedEntriesByDateBounds<T>(
  entries: ReadonlyArray<TimedChronicleEntry<T>>,
  startMs: number,
  endMs: number,
): T[] {
  if (entries.length === 0) return [];
  if (startMs <= 0 && endMs <= 0) return entries.map((e) => e.item);
  if (startMs > 0 && endMs > 0 && startMs > endMs) return [];
  const startIdx =
    startMs > 0 ? binarySearchBound(entries, startMs, false) : binarySearchBound(entries, 0, true);
  const endIdx = endMs > 0 ? binarySearchBound(entries, endMs, true) : entries.length;
  return startIdx >= endIdx ? [] : entries.slice(startIdx, endIdx).map((e) => e.item);
}

export function indexChronicleData(
  clubName: string,
  snapshots: ReadonlyArray<SaveHistoryPoint>,
  matches: ReadonlyArray<MatchLogEntry>,
): IndexedChronicleData {
  const targetScope = normalizeChronicleClubScope(clubName);

  const sameClubSnapshots: TimedChronicleEntry<SaveHistoryPoint>[] = [];
  for (const snap of snapshots) {
    if (normalizeChronicleClubScope(snap.clubName || '') === targetScope) {
      sameClubSnapshots.push({ item: snap, dateMs: parseSaveDateMs(snap.inGameDate) });
    }
  }
  sameClubSnapshots.sort((a, b) => {
    if (a.dateMs !== b.dateMs) return a.dateMs - b.dateMs;
    return a.item.capturedAt.localeCompare(b.item.capturedAt);
  });

  const competitiveMatches: TimedChronicleEntry<MatchLogEntry>[] = [];
  for (const match of matches) {
    if (classifyMatchEntryBucket(match, matches) !== 'friendly') {
      competitiveMatches.push({ item: match, dateMs: parseSaveDateMs(match.date) });
    }
  }
  competitiveMatches.sort((a, b) => a.dateMs - b.dateMs);

  return { sameClubSnapshots, competitiveMatches };
}

function toTransferHighlight(
  player: CompactPlayerSnapshot,
  currencySymbol: CurrencySymbol,
): ChronicleTransferHighlight {
  return {
    name: player.name,
    position: player.position,
    abilityStars: formatStarRating(player.ability),
    marketValueLabel:
      typeof player.marketValue === 'number' &&
      Number.isFinite(player.marketValue) &&
      player.marketValue > 0
        ? formatClubMoney(player.marketValue, currencySymbol)
        : null,
  };
}

function formatChapterDateRange(startDate: string, endDate: string): string {
  const formattedStart = formatDisplayDate(startDate);
  const formattedEnd = formatDisplayDate(endDate);
  const s = formattedStart === '--' ? '' : formattedStart;
  const e = formattedEnd === '--' ? '' : formattedEnd;
  if (s && e) return `${s} to ${e}`;
  if (s) return `From ${s}`;
  if (e) return `Until ${e}`;
  return 'All dates';
}

function buildEnrichedChronicleChapter(
  chapter: ChronicleChapter,
  matchedSnapshots: ReadonlyArray<SaveHistoryPoint>,
  matchedMatches: ReadonlyArray<MatchLogEntry>,
  startMs: number,
  endMs: number,
  recapReport: SeasonRecapReport | null | undefined,
  currencySymbol: CurrencySymbol,
): EnrichedChronicleChapter {
  const earliestSnap = matchedSnapshots[0] ?? null;
  const latestSnap = matchedSnapshots[matchedSnapshots.length - 1] ?? null;

  // Compute competitive match record, biggest win, clean sheets, and longest unbeaten run
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let cleanSheets = 0;
  let currentUnbeaten = 0;
  let longestUnbeatenRun = 0;
  let biggestWin: ChronicleBiggestWin | null = null;

  for (const m of matchedMatches) {
    if (m.result === 'W') {
      wins += 1;
      currentUnbeaten += 1;
    } else if (m.result === 'D') {
      draws += 1;
      currentUnbeaten += 1;
    } else if (m.result === 'L') {
      losses += 1;
      currentUnbeaten = 0;
    }
    if (currentUnbeaten > longestUnbeatenRun) {
      longestUnbeatenRun = currentUnbeaten;
    }

    const pair = parseScorePair(m.score);
    if (pair) {
      const [gf, ga] = pair;
      goalsFor += gf;
      goalsAgainst += ga;
      if (ga === 0) cleanSheets += 1;
      if (m.result === 'W') {
        const margin = gf - ga;
        if (
          !biggestWin ||
          margin > biggestWin.margin ||
          (margin === biggestWin.margin && gf > (parseScorePair(biggestWin.score)?.[0] ?? 0))
        ) {
          biggestWin = {
            opponent: m.opponent,
            score: m.score,
            venue: m.venue,
            competition: m.competition,
            date: m.date,
            margin,
          };
        }
      }
    }
  }

  let played = matchedMatches.length;
  // Fallback to latest matched snapshot totals when individual matches are outside the log window
  if (
    played === 0 &&
    latestSnap &&
    typeof latestSnap.played === 'number' &&
    latestSnap.played > 0
  ) {
    played = latestSnap.played;
    wins = latestSnap.won ?? 0;
    draws = latestSnap.drawn ?? 0;
    losses = latestSnap.lost ?? 0;
    goalsFor = latestSnap.goalsFor ?? 0;
    goalsAgainst = latestSnap.goalsAgainst ?? 0;
  } else if (
    played === 0 &&
    !latestSnap &&
    startMs === 0 &&
    endMs === 0 &&
    recapReport &&
    recapReport.record.played > 0
  ) {
    played = recapReport.record.played;
    wins = recapReport.record.wins;
    draws = recapReport.record.draws;
    losses = recapReport.record.losses;
    goalsFor = recapReport.record.goalsFor;
    goalsAgainst = recapReport.record.goalsAgainst;
    cleanSheets = recapReport.record.cleanSheets;
  }

  const ppg = played > 0 ? Math.round(((wins * 3 + draws) / played) * 100) / 100 : null;

  // League finish from latest matched snapshot
  const leagueFinish =
    latestSnap && typeof latestSnap.leaguePosition === 'number' && latestSnap.leaguePosition > 0
      ? {
          position: latestSnap.leaguePosition,
          points: typeof latestSnap.points === 'number' ? latestSnap.points : null,
        }
      : null;

  // League position swing across earliest -> latest matched snapshot
  let leaguePositionSwing: ChronicleLeagueSwing | null = null;
  if (
    earliestSnap &&
    latestSnap &&
    earliestSnap.cacheKey !== latestSnap.cacheKey &&
    typeof earliestSnap.leaguePosition === 'number' &&
    earliestSnap.leaguePosition > 0 &&
    typeof latestSnap.leaguePosition === 'number' &&
    latestSnap.leaguePosition > 0
  ) {
    const delta = earliestSnap.leaguePosition - latestSnap.leaguePosition;
    if (delta !== 0) {
      leaguePositionSwing = {
        from: earliestSnap.leaguePosition,
        to: latestSnap.leaguePosition,
        delta,
      };
    }
  }

  // Squad arrivals & departures across earliest -> latest matched snapshot (star ratings only)
  const arrivals: ChronicleTransferHighlight[] = [];
  const departures: ChronicleTransferHighlight[] = [];
  if (earliestSnap && latestSnap && earliestSnap.cacheKey !== latestSnap.cacheKey) {
    const earlyUids = new Set(earliestSnap.players.map((p) => p.uid));
    const lateUids = new Set(latestSnap.players.map((p) => p.uid));
    for (const p of latestSnap.players) {
      if (!earlyUids.has(p.uid)) {
        arrivals.push(toTransferHighlight(p, currencySymbol));
      }
    }
    for (const p of earliestSnap.players) {
      if (!lateUids.has(p.uid)) {
        departures.push(toTransferHighlight(p, currencySymbol));
      }
    }
    arrivals.sort((a, b) => Number.parseFloat(b.abilityStars) - Number.parseFloat(a.abilityStars));
    departures.sort(
      (a, b) => Number.parseFloat(b.abilityStars) - Number.parseFloat(a.abilityStars),
    );
  }

  // Balance change across earliest -> latest matched snapshot
  let balanceChange: ChronicleBalanceChange | null = null;
  if (
    earliestSnap &&
    latestSnap &&
    earliestSnap.cacheKey !== latestSnap.cacheKey &&
    typeof earliestSnap.balanceNum === 'number' &&
    Number.isFinite(earliestSnap.balanceNum) &&
    typeof latestSnap.balanceNum === 'number' &&
    Number.isFinite(latestSnap.balanceNum)
  ) {
    const delta = latestSnap.balanceNum - earliestSnap.balanceNum;
    if (delta !== 0) {
      balanceChange = {
        from: earliestSnap.balanceNum,
        to: latestSnap.balanceNum,
        delta,
        formattedDelta: formatSignedClubMoney(delta, currencySymbol),
      };
    }
  }

  // Auto-detect concise milestone badges
  const milestones: ChronicleMilestone[] = [];
  if (leaguePositionSwing) {
    const moved = Math.abs(leaguePositionSwing.delta);
    const dir = leaguePositionSwing.delta > 0 ? 'Climbed' : 'Dropped';
    milestones.push({
      id: 'league_swing',
      label: `${dir} ${moved} ${moved === 1 ? 'place' : 'places'} (${formatOrdinal(leaguePositionSwing.from)} to ${formatOrdinal(leaguePositionSwing.to)})`,
      tone: leaguePositionSwing.delta > 0 ? 'emerald' : 'rose',
    });
  }
  if (longestUnbeatenRun >= 3) {
    milestones.push({
      id: 'unbeaten_run',
      label: `${longestUnbeatenRun}-Match Unbeaten Run`,
      tone: 'sky',
    });
  }
  if (biggestWin) {
    milestones.push({
      id: 'biggest_win',
      label: `Biggest Win ${biggestWin.score} vs ${biggestWin.opponent}`,
      tone: 'amber',
    });
  }
  if (cleanSheets >= 1) {
    milestones.push({
      id: 'clean_sheets',
      label: `${cleanSheets} Clean ${cleanSheets === 1 ? 'Sheet' : 'Sheets'}`,
      tone: 'slate',
    });
  }
  if (arrivals.length > 0 || departures.length > 0) {
    const parts: string[] = [];
    if (arrivals.length > 0) {
      parts.push(`${arrivals.length} ${arrivals.length === 1 ? 'Arrival' : 'Arrivals'}`);
    }
    if (departures.length > 0) {
      parts.push(`${departures.length} ${departures.length === 1 ? 'Departure' : 'Departures'}`);
    }
    milestones.push({
      id: 'squad_turnover',
      label: parts.join(' · '),
      tone: 'slate',
    });
  }
  if (balanceChange) {
    milestones.push({
      id: 'balance_change',
      label: `Balance ${balanceChange.formattedDelta}`,
      tone: balanceChange.delta > 0 ? 'emerald' : 'rose',
    });
  }

  const formattedLatestSnapshot = latestSnap?.inGameDate
    ? formatDisplayDate(latestSnap.inGameDate)
    : null;
  const latestSnapshotDate =
    formattedLatestSnapshot && formattedLatestSnapshot !== '--' ? formattedLatestSnapshot : null;

  return {
    chapter,
    dateRangeLabel: formatChapterDateRange(chapter.startDate, chapter.endDate),
    snapshotCount: matchedSnapshots.length,
    latestSnapshotDate,
    leagueFinish,
    leaguePositionSwing,
    record: {
      played,
      wins,
      draws,
      losses,
      goalsFor,
      goalsAgainst,
      cleanSheets,
      ppg,
    },
    biggestWin,
    longestUnbeatenRun,
    arrivals,
    departures,
    balanceChange,
    milestones,
  };
}

export function enrichChronicleChapter(
  chapter: ChronicleChapter,
  sameClubSnapshotsChronological: ReadonlyArray<SaveHistoryPoint>,
  competitiveMatchesChronological: ReadonlyArray<MatchLogEntry>,
  recapReport: SeasonRecapReport | null | undefined,
  currencySymbol: CurrencySymbol,
): EnrichedChronicleChapter {
  const startMs = parseSaveDateMs(chapter.startDate);
  const endMs = parseSaveDateMs(chapter.endDate);

  const matchedSnapshots = sameClubSnapshotsChronological.filter((snap) =>
    isWithinDateBounds(parseSaveDateMs(snap.inGameDate), startMs, endMs),
  );
  const matchedMatches = competitiveMatchesChronological.filter((match) =>
    isWithinDateBounds(parseSaveDateMs(match.date), startMs, endMs),
  );

  return buildEnrichedChronicleChapter(
    chapter,
    matchedSnapshots,
    matchedMatches,
    startMs,
    endMs,
    recapReport,
    currencySymbol,
  );
}

export function enrichIndexedChronicleChapter(
  chapter: ChronicleChapter,
  indexed: IndexedChronicleData,
  recapReport: SeasonRecapReport | null | undefined,
  currencySymbol: CurrencySymbol,
): EnrichedChronicleChapter {
  const startMs = parseSaveDateMs(chapter.startDate);
  const endMs = parseSaveDateMs(chapter.endDate);
  const matchedSnapshots = sliceTimedEntriesByDateBounds(indexed.sameClubSnapshots, startMs, endMs);
  const matchedMatches = sliceTimedEntriesByDateBounds(indexed.competitiveMatches, startMs, endMs);

  return buildEnrichedChronicleChapter(
    chapter,
    matchedSnapshots,
    matchedMatches,
    startMs,
    endMs,
    recapReport,
    currencySymbol,
  );
}

export function enrichIndexedChronicleChapters(
  chapters: ReadonlyArray<ChronicleChapter>,
  indexed: IndexedChronicleData,
  recapReport: SeasonRecapReport | null | undefined,
  currencySymbol: CurrencySymbol,
): EnrichedChronicleChapter[] {
  const sortedChapters = [...chapters].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.createdAt.localeCompare(b.createdAt);
  });

  return sortedChapters.map((chapter) =>
    enrichIndexedChronicleChapter(chapter, indexed, recapReport, currencySymbol),
  );
}

export function enrichChronicleChapters(input: EnrichChronicleInput): EnrichedChronicleChapter[] {
  const currencySymbol = input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const indexed = indexChronicleData(input.clubName, input.snapshots, input.matches);
  return enrichIndexedChronicleChapters(input.chapters, indexed, input.recapReport, currencySymbol);
}

export function createDraftChronicleChapter(params: {
  clubName: string;
  existingCount: number;
  defaultStartDate?: string;
  defaultEndDate?: string;
}): ChronicleChapter {
  const nowIso = new Date().toISOString();
  const chapterNumber = params.existingCount + 1;
  return {
    id: `chap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    clubScope: normalizeChronicleClubScope(params.clubName),
    title: chapterNumber === 1 ? 'Chapter 1: Setting the Standard' : `Chapter ${chapterNumber}`,
    kicker: `Chapter ${chapterNumber}`,
    pullQuote: '',
    body: '',
    startDate: params.defaultStartDate ?? '',
    endDate: params.defaultEndDate ?? '',
    sortOrder: params.existingCount,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
