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
import { normalizeChronicleClubScope } from './chronicleScope';
import type { SeasonRecapReport } from './seasonRecapAwards';
import { selectBestXiLineup, type BestXiLineup } from './bestXiPitch';
import { parseSaveDateMs } from './saveJourneyTimeline';
import { formatDisplayDate } from './dateFormat';
import {
  aggregateCompetitiveMatchRecord,
  classifyMatchEntryBucket,
  deriveFootballSeasonLabel,
} from './matchScopeHelpers';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatClubMoney,
  formatOrdinal,
  formatSignedClubMoney,
  formatStarRating,
  type CurrencySymbol,
} from './formatting';
import { readValidAbility } from './playerMetricGuards';
import { readValidMarketValue } from './valuationGuards';

export { formatOrdinal };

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

export type ChronicleScope = 'club' | 'all';

export type CareerSpellMilestoneKind = 'club_move' | 'promotion' | 'relegation' | 'title';

export interface CareerSpellMilestone {
  id: string;
  kind: CareerSpellMilestoneKind;
  label: string;
  tone: ChronicleMilestoneTone;
}

export interface CareerClubSpell {
  id: string;
  clubName: string;
  clubScope: string;
  spellIndex: number;
  divisionName: string | null;
  divisions: string[];
  divisionSpanLabel: string | null;
  startDate: string;
  endDate: string;
  seasonSpanLabel: string;
  snapshotCount: number;
  finalLeaguePosition: number | null;
  finalPoints: number | null;
  balanceChange: ChronicleBalanceChange | null;
  milestones: CareerSpellMilestone[];
  isCurrent: boolean;
}

export interface EnrichedChronicleChapter {
  chapter: ChronicleChapter;
  clubName?: string;
  divisionName?: string | null;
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
  bestXi?: BestXiLineup | null;
}

export interface EnrichChronicleInput {
  clubName?: string;
  scope?: ChronicleScope;
  chapters: ReadonlyArray<ChronicleChapter>;
  snapshots?: ReadonlyArray<SaveHistoryPoint>;
  matches?: ReadonlyArray<MatchLogEntry>;
  recapReport?: SeasonRecapReport | null;
  currencySymbol?: CurrencySymbol;
  indexed?: IndexedChronicleData;
}

interface TimedChronicleEntry<T> {
  item: T;
  dateMs: number;
}

export interface IndexedChronicleData {
  activeClubScope?: string;
  sameClubSnapshots: ReadonlyArray<TimedChronicleEntry<SaveHistoryPoint>>;
  snapshotsByClub?: ReadonlyMap<string, ReadonlyArray<TimedChronicleEntry<SaveHistoryPoint>>>;
  competitiveMatches: ReadonlyArray<TimedChronicleEntry<MatchLogEntry>>;
}

function sliceTimedEntriesByDateBounds<T>(
  entries: ReadonlyArray<TimedChronicleEntry<T>>,
  startMs: number,
  endMs: number,
): T[] {
  if (!entries.length || (startMs > 0 && endMs > 0 && startMs > endMs)) return [];
  if (startMs <= 0 && endMs <= 0) return entries.map((e) => e.item);
  const seek = (target: number, inclusive: boolean) => {
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (inclusive ? entries[mid].dateMs <= target : entries[mid].dateMs < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const startIdx = seek(startMs > 0 ? startMs : 0, startMs <= 0);
  const endIdx = endMs > 0 ? seek(endMs, true) : entries.length;
  return startIdx >= endIdx ? [] : entries.slice(startIdx, endIdx).map((e) => e.item);
}

export function indexChronicleData(
  clubName: string,
  snapshots: ReadonlyArray<SaveHistoryPoint>,
  matches: ReadonlyArray<MatchLogEntry>,
): IndexedChronicleData {
  const targetScope = normalizeChronicleClubScope(clubName);
  const timedSnapshots = snapshots
    .map((item) => ({ item, dateMs: parseSaveDateMs(item.inGameDate) }))
    .sort((a, b) => a.dateMs - b.dateMs || a.item.capturedAt.localeCompare(b.item.capturedAt));

  const snapshotsByClub = new Map<string, TimedChronicleEntry<SaveHistoryPoint>[]>();
  for (const entry of timedSnapshots) {
    const scope = normalizeChronicleClubScope(entry.item.clubName || '');
    const bucket = snapshotsByClub.get(scope);
    if (bucket) bucket.push(entry);
    else snapshotsByClub.set(scope, [entry]);
  }

  const sameClubSnapshots = snapshotsByClub.get(targetScope) ?? [];
  const competitiveMatches = matches
    .filter((match) => classifyMatchEntryBucket(match, matches) !== 'friendly')
    .map((item) => ({ item, dateMs: parseSaveDateMs(item.date) }))
    .sort((a, b) => a.dateMs - b.dateMs);
  return {
    activeClubScope: targetScope,
    sameClubSnapshots,
    snapshotsByClub,
    competitiveMatches,
  };
}

const KNOWN_DIVISION_TIER_PATTERNS: ReadonlyArray<readonly [RegExp, number]> = [
  [/\b(?:national league|vanarama|conference|derde afdeling)\b/i, 5],
  [/\b(?:league two|tweede afdeling|2de afdeling)\b/i, 4],
  [/\b(?:league one|3\.\s*liga|serie c|national 1|eerste nationale|1ste nationale)\b/i, 3],
  [
    /\b(?:championship|2\.\s*bundesliga|la\s?liga\s*2|serie b|ligue 2|segunda|eerste divisie|challenger pro)\b/i,
    2,
  ],
  [/\b(?:premier league|la\s?liga|bundesliga|serie a|ligue 1|eredivisie|pro league|jupiler)\b/i, 1],
];

function inferDivisionTier(divisionName: string | null | undefined): number | null {
  const trimmed = (divisionName ?? '').trim();
  if (!trimmed) return null;
  for (const [pattern, tier] of KNOWN_DIVISION_TIER_PATTERNS) {
    if (pattern.test(trimmed)) return tier;
  }
  return null;
}

function resolveSnapshotSeason(snap: SaveHistoryPoint): string | null {
  const explicit = (snap.seasonLabel ?? '').trim();
  if (explicit && explicit !== 'Unknown Season') return explicit;
  const derived = deriveFootballSeasonLabel(snap.inGameDate);
  return derived && derived !== 'Unknown Season' ? derived : null;
}

/**
 * Pure career-spell selector (R883).
 * Groups all cached SaveHistoryPoint records into consecutive chronological club
 * spells using existing clubName, divisionName, inGameDate, seasonLabel,
 * leaguePosition, points, and balanceNum fields.
 */
export function selectCareerClubSpells(
  snapshots: ReadonlyArray<SaveHistoryPoint>,
  options?: { activeClubName?: string; currencySymbol?: CurrencySymbol },
): CareerClubSpell[] {
  if (snapshots.length === 0) return [];
  const currencySymbol = options?.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const activeScope = options?.activeClubName
    ? normalizeChronicleClubScope(options.activeClubName)
    : null;

  const chronological = [...snapshots].sort((a, b) => {
    const da = parseSaveDateMs(a.inGameDate);
    const db = parseSaveDateMs(b.inGameDate);
    return da !== db ? da - db : a.capturedAt.localeCompare(b.capturedAt);
  });

  const groups: Array<{ clubScope: string; snaps: SaveHistoryPoint[] }> = [];
  for (const snap of chronological) {
    const scope = normalizeChronicleClubScope(snap.clubName || '');
    const last = groups[groups.length - 1];
    if (last && last.clubScope === scope) {
      last.snaps.push(snap);
    } else {
      groups.push({ clubScope: scope, snaps: [snap] });
    }
  }

  let currentSpellIdx = groups.length - 1;
  if (activeScope) {
    for (let i = groups.length - 1; i >= 0; i -= 1) {
      if (groups[i].clubScope === activeScope) {
        currentSpellIdx = i;
        break;
      }
    }
  }

  return groups.map((group, spellIndex) => {
    const { clubScope, snaps } = group;
    const first = snaps[0];
    const last = snaps[snaps.length - 1];
    const clubName =
      [...snaps]
        .reverse()
        .map((s) => (s.clubName ?? '').trim())
        .find(Boolean) ?? 'Unknown Club';

    const divisions: string[] = [];
    for (const s of snaps) {
      const div = (s.divisionName ?? '').trim();
      if (div && divisions[divisions.length - 1] !== div) {
        divisions.push(div);
      }
    }
    const divisionName = divisions.length > 0 ? divisions[divisions.length - 1] : null;
    const divisionSpanLabel =
      divisions.length > 1
        ? `${divisions[0]} → ${divisions[divisions.length - 1]}`
        : (divisions[0] ?? null);

    const seasons: string[] = [];
    for (const s of snaps) {
      const season = resolveSnapshotSeason(s);
      if (season && seasons[seasons.length - 1] !== season) {
        seasons.push(season);
      }
    }
    const startFormatted = formatDisplayDate(first.inGameDate);
    const endFormatted = formatDisplayDate(last.inGameDate);
    const seasonSpanLabel =
      seasons.length > 1
        ? `${seasons[0]}–${seasons[seasons.length - 1]}`
        : (seasons[0] ??
          (startFormatted !== '--' && endFormatted !== '--' && startFormatted !== endFormatted
            ? `${startFormatted} – ${endFormatted}`
            : startFormatted !== '--'
              ? startFormatted
              : MISSING_VALUE));

    const latestWithPos = [...snaps]
      .reverse()
      .find((s) => typeof s.leaguePosition === 'number' && s.leaguePosition > 0);
    const finalLeaguePosition = latestWithPos?.leaguePosition ?? null;
    const finalPoints =
      typeof latestWithPos?.points === 'number'
        ? latestWithPos.points
        : typeof last.points === 'number'
          ? last.points
          : null;

    let balanceChange: ChronicleBalanceChange | null = null;
    if (
      first.cacheKey !== last.cacheKey &&
      typeof first.balanceNum === 'number' &&
      Number.isFinite(first.balanceNum) &&
      typeof last.balanceNum === 'number' &&
      Number.isFinite(last.balanceNum)
    ) {
      const delta = last.balanceNum - first.balanceNum;
      if (delta !== 0) {
        balanceChange = {
          from: first.balanceNum,
          to: last.balanceNum,
          delta,
          formattedDelta: formatSignedClubMoney(delta, currencySymbol),
        };
      }
    }

    const milestones: CareerSpellMilestone[] = [];
    if (spellIndex > 0) {
      milestones.push({
        id: 'club_move',
        kind: 'club_move',
        label: 'Club Move',
        tone: 'amber',
      });
    }

    const isCurrent = spellIndex === currentSpellIdx;

    // Group snapshots inside this spell into chronological season buckets and
    // resolve each bucket's final standing from its latest positive leaguePosition.
    // A season bucket counts as completed only when a later season exists in the
    // same spell, or when it is the final season of a non-current spell and the
    // next spell starts in a different season.
    const seasonBuckets: Array<{ season: string | null; snaps: SaveHistoryPoint[] }> = [];
    for (const snap of snaps) {
      const season = resolveSnapshotSeason(snap);
      const lastBucket = seasonBuckets[seasonBuckets.length - 1];
      if (lastBucket && lastBucket.season === season) {
        lastBucket.snaps.push(snap);
      } else {
        seasonBuckets.push({ season, snaps: [snap] });
      }
    }

    const nextGroup = groups[spellIndex + 1];
    const nextSpellStartSeason = nextGroup
      ? (nextGroup.snaps.map((s) => resolveSnapshotSeason(s)).find(Boolean) ?? null)
      : null;

    let hasTitle = false;
    let hasPromotion = false;
    let hasRelegation = false;

    for (let bucketIdx = 0; bucketIdx < seasonBuckets.length; bucketIdx += 1) {
      const bucket = seasonBuckets[bucketIdx];
      const hasLaterSeasonInSpell = seasonBuckets
        .slice(bucketIdx + 1)
        .some((later) => later.season !== null && later.season !== bucket.season);
      const isCompletedNonCurrentFinal =
        bucketIdx === seasonBuckets.length - 1 &&
        !isCurrent &&
        bucket.season !== null &&
        nextSpellStartSeason !== null &&
        bucket.season !== nextSpellStartSeason;

      if (!hasLaterSeasonInSpell && !isCompletedNonCurrentFinal) {
        continue;
      }

      const seasonFinalStanding = [...bucket.snaps]
        .reverse()
        .find((s) => typeof s.leaguePosition === 'number' && s.leaguePosition > 0);
      if (seasonFinalStanding?.leaguePosition === 1) {
        hasTitle = true;
      }
    }

    let prevDiv: string | null = null;
    let prevDivLastPos: number | null = null;
    for (const snap of snaps) {
      const div = (snap.divisionName ?? '').trim();
      const pos =
        typeof snap.leaguePosition === 'number' && snap.leaguePosition > 0
          ? snap.leaguePosition
          : null;
      if (!div) {
        continue;
      }
      if (prevDiv === null) {
        prevDiv = div;
        prevDivLastPos = pos;
        continue;
      }
      if (prevDiv.toLowerCase() === div.toLowerCase()) {
        if (pos !== null) {
          prevDivLastPos = pos;
        }
        continue;
      }
      const prevTier = inferDivisionTier(prevDiv);
      const nextTier = inferDivisionTier(div);
      if (prevTier !== null && nextTier !== null && prevTier !== nextTier) {
        if (nextTier < prevTier) hasPromotion = true;
        else hasRelegation = true;
      } else if (prevDivLastPos !== null) {
        if (prevDivLastPos <= 6) hasPromotion = true;
        else if (prevDivLastPos >= 15) hasRelegation = true;
      }
      prevDiv = div;
      prevDivLastPos = pos;
    }

    if (hasTitle) {
      milestones.push({
        id: 'title',
        kind: 'title',
        label: 'Title Finish',
        tone: 'emerald',
      });
    }
    if (hasPromotion) {
      milestones.push({
        id: 'promotion',
        kind: 'promotion',
        label: 'Promotion',
        tone: 'emerald',
      });
    }
    if (hasRelegation) {
      milestones.push({
        id: 'relegation',
        kind: 'relegation',
        label: 'Relegation',
        tone: 'rose',
      });
    }

    return {
      id: `${clubScope}::${spellIndex}`,
      clubName,
      clubScope,
      spellIndex,
      divisionName,
      divisions,
      divisionSpanLabel,
      startDate: first.inGameDate,
      endDate: last.inGameDate,
      seasonSpanLabel,
      snapshotCount: snaps.length,
      finalLeaguePosition,
      finalPoints,
      balanceChange,
      milestones,
      isCurrent,
    };
  });
}

function toTransferHighlight(
  player: CompactPlayerSnapshot,
  currencySymbol: CurrencySymbol,
): ChronicleTransferHighlight {
  const validMarketValue = readValidMarketValue(player, { requirePositive: true });
  return {
    name: player.name,
    position: player.position,
    abilityStars: formatStarRating(readValidAbility(player.ability)),
    marketValueLabel:
      validMarketValue !== null ? formatClubMoney(validMarketValue, currencySymbol) : null,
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
  const aggregated = aggregateCompetitiveMatchRecord(matchedMatches, {
    preferAwayWinOnMarginTie: false,
  });
  let { played, wins, draws, losses, goalsFor, goalsAgainst, cleanSheets } = aggregated;
  const { longestUnbeatenRun } = aggregated;
  const biggestWin: ChronicleBiggestWin | null = aggregated.biggestWin
    ? {
        opponent: aggregated.biggestWin.match.opponent,
        score: aggregated.biggestWin.match.score,
        venue: aggregated.biggestWin.match.venue,
        competition: aggregated.biggestWin.match.competition,
        date: aggregated.biggestWin.match.date,
        margin: aggregated.biggestWin.margin,
      }
    : null;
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
    ({ played, wins, draws, losses, goalsFor, goalsAgainst, cleanSheets } = recapReport.record);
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

  let leaguePositionSwing: ChronicleLeagueSwing | null = null;
  const arrivals: ChronicleTransferHighlight[] = [];
  const departures: ChronicleTransferHighlight[] = [];
  const arrivalUids = new Set<number>();
  let balanceChange: ChronicleBalanceChange | null = null;

  if (earliestSnap && latestSnap && earliestSnap.cacheKey !== latestSnap.cacheKey) {
    const ePos = earliestSnap.leaguePosition;
    const lPos = latestSnap.leaguePosition;
    if (typeof ePos === 'number' && ePos > 0 && typeof lPos === 'number' && lPos > 0) {
      const delta = ePos - lPos;
      if (delta !== 0) leaguePositionSwing = { from: ePos, to: lPos, delta };
    }

    const earliestPermanent = earliestSnap.players.filter((p) => !p.onTrial);
    const latestPermanent = latestSnap.players.filter((p) => !p.onTrial);
    const earlyUids = new Set(earliestPermanent.map((p) => p.uid));
    const lateUids = new Set(latestPermanent.map((p) => p.uid));
    const byStars = (a: CompactPlayerSnapshot, b: CompactPlayerSnapshot) => {
      const aStars = readValidAbility(a.ability);
      const bStars = readValidAbility(b.ability);
      return (
        (aStars === bStars ? 0 : (bStars ?? -Infinity) - (aStars ?? -Infinity)) ||
        a.name.localeCompare(b.name)
      );
    };
    const arrivalPlayers: CompactPlayerSnapshot[] = [];
    const departurePlayers: CompactPlayerSnapshot[] = [];
    for (const p of latestPermanent) {
      if (!earlyUids.has(p.uid)) {
        arrivalUids.add(p.uid);
        arrivalPlayers.push(p);
      }
    }
    for (const p of earliestPermanent) {
      if (!lateUids.has(p.uid)) departurePlayers.push(p);
    }
    arrivals.push(
      ...arrivalPlayers.sort(byStars).map((p) => toTransferHighlight(p, currencySymbol)),
    );
    departures.push(
      ...departurePlayers.sort(byStars).map((p) => toTransferHighlight(p, currencySymbol)),
    );

    const eBal = earliestSnap.balanceNum;
    const lBal = latestSnap.balanceNum;
    if (
      typeof eBal === 'number' &&
      Number.isFinite(eBal) &&
      typeof lBal === 'number' &&
      Number.isFinite(lBal)
    ) {
      const delta = lBal - eBal;
      if (delta !== 0) {
        balanceChange = {
          from: eBal,
          to: lBal,
          delta,
          formattedDelta: formatSignedClubMoney(delta, currencySymbol),
        };
      }
    }
  }

  // Auto-detect concise milestone badges
  const milestones: ChronicleMilestone[] = [];
  if (leaguePositionSwing) {
    const moved = Math.abs(leaguePositionSwing.delta);
    milestones.push({
      id: 'league_swing',
      label: `${leaguePositionSwing.delta > 0 ? 'Climbed' : 'Dropped'} ${moved} ${moved === 1 ? 'place' : 'places'} (${formatOrdinal(leaguePositionSwing.from)} to ${formatOrdinal(leaguePositionSwing.to)})`,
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
    const parts = [
      arrivals.length > 0
        ? `${arrivals.length} ${arrivals.length === 1 ? 'Arrival' : 'Arrivals'}`
        : '',
      departures.length > 0
        ? `${departures.length} ${departures.length === 1 ? 'Departure' : 'Departures'}`
        : '',
    ].filter(Boolean);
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

  const bestXi = latestSnap
    ? selectBestXiLineup(latestSnap.players, {
        tacticFormation: latestSnap.tacticFormation,
        arrivalUids,
      })
    : null;

  const resolvedClubName =
    latestSnap?.clubName?.trim() || earliestSnap?.clubName?.trim() || undefined;
  const resolvedDivisionName =
    latestSnap?.divisionName?.trim() || earliestSnap?.divisionName?.trim() || null;

  return {
    chapter,
    ...(resolvedClubName ? { clubName: resolvedClubName } : {}),
    ...(resolvedDivisionName ? { divisionName: resolvedDivisionName } : {}),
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
    bestXi,
  };
}

export function enrichChronicleChapters(input: EnrichChronicleInput): EnrichedChronicleChapter[] {
  const currencySymbol = input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const scope: ChronicleScope = input.scope ?? 'club';
  const indexed =
    input.indexed ??
    indexChronicleData(input.clubName ?? '', input.snapshots ?? [], input.matches ?? []);
  const activeClubScope =
    indexed.activeClubScope ?? normalizeChronicleClubScope(input.clubName ?? '');

  const orderedChapters = [...input.chapters].sort((a, b) => {
    if (scope === 'all' && a.clubScope !== b.clubScope) {
      const aStart = parseSaveDateMs(a.startDate) || parseSaveDateMs(a.endDate);
      const bStart = parseSaveDateMs(b.startDate) || parseSaveDateMs(b.endDate);
      if (aStart !== bStart) {
        if (aStart === 0) return 1;
        if (bStart === 0) return -1;
        return aStart - bStart;
      }
      return a.createdAt.localeCompare(b.createdAt);
    }
    return a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);
  });

  return orderedChapters.map((chapter) => {
    const startMs = parseSaveDateMs(chapter.startDate);
    const endMs = parseSaveDateMs(chapter.endDate);
    const isActiveClub = chapter.clubScope === activeClubScope;
    const clubSnaps =
      scope === 'all' && indexed.snapshotsByClub
        ? (indexed.snapshotsByClub.get(chapter.clubScope) ?? [])
        : indexed.sameClubSnapshots;
    const matchedSnapshots = sliceTimedEntriesByDateBounds(clubSnaps, startMs, endMs);
    const matchedMatches = isActiveClub
      ? sliceTimedEntriesByDateBounds(indexed.competitiveMatches, startMs, endMs)
      : [];
    const enriched = buildEnrichedChronicleChapter(
      chapter,
      matchedSnapshots,
      matchedMatches,
      startMs,
      endMs,
      isActiveClub ? input.recapReport : null,
      currencySymbol,
    );
    if (!enriched.clubName) {
      const clubFallback = isActiveClub
        ? input.clubName?.trim()
        : clubSnaps[clubSnaps.length - 1]?.item.clubName?.trim();
      const divisionFallback = clubSnaps[clubSnaps.length - 1]?.item.divisionName?.trim() || null;
      return {
        ...enriched,
        ...(clubFallback ? { clubName: clubFallback } : {}),
        ...(enriched.divisionName === undefined && divisionFallback
          ? { divisionName: divisionFallback }
          : {}),
      };
    }
    return enriched;
  });
}

export interface SaveChronicleExportInput {
  clubName: string;
  saveDate: string;
  chapters: ReadonlyArray<EnrichedChronicleChapter>;
  recap?: SeasonRecapReport | null;
  isDemoMode?: boolean;
  scope?: ChronicleScope;
  careerSpells?: ReadonlyArray<CareerClubSpell>;
}

export interface BuildSaveChronicleExportPayloadInput {
  clubName: string;
  saveDate: string;
  scope: ChronicleScope;
  chapters: ReadonlyArray<ChronicleChapter>;
  draftOverrides?: ReadonlyMap<string, ChronicleChapter>;
  snapshots?: ReadonlyArray<SaveHistoryPoint>;
  matches?: ReadonlyArray<MatchLogEntry>;
  indexed?: IndexedChronicleData;
  careerSpells?: ReadonlyArray<CareerClubSpell>;
  recap?: SeasonRecapReport | null;
  currencySymbol?: CurrencySymbol;
  isDemoMode?: boolean;
}

export function buildSaveChronicleExportPayload(
  input: BuildSaveChronicleExportPayloadInput,
): SaveChronicleExportInput {
  const scope: ChronicleScope = input.scope;
  const activeClubScope = normalizeChronicleClubScope(input.clubName);
  const currencySymbol = input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;

  const mergedChapters =
    input.draftOverrides && input.draftOverrides.size > 0
      ? input.chapters.map((chapter) => input.draftOverrides?.get(chapter.id) ?? chapter)
      : input.chapters;

  const exportRawChapters =
    scope === 'all'
      ? mergedChapters
      : mergedChapters.filter((chapter) => chapter.clubScope === activeClubScope);

  const enrichedChapters = enrichChronicleChapters({
    clubName: input.clubName,
    scope,
    chapters: exportRawChapters,
    snapshots: input.snapshots,
    matches: input.matches,
    indexed: input.indexed,
    recapReport: input.recap,
    currencySymbol,
  });

  const resolvedCareerSpells =
    scope === 'all'
      ? (input.careerSpells ??
        selectCareerClubSpells(input.snapshots ?? [], {
          activeClubName: input.clubName,
          currencySymbol,
        }))
      : undefined;

  return {
    clubName: input.clubName,
    saveDate: input.saveDate,
    chapters: enrichedChapters,
    recap: input.recap && input.recap.hasData ? input.recap : null,
    isDemoMode: Boolean(input.isDemoMode),
    scope,
    careerSpells: resolvedCareerSpells,
  };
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
