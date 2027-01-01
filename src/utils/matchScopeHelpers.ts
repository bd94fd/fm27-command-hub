import type { MatchLogEntry } from '../types/fm27';
import { parseFmDate } from './fmDate';

export type MatchCompetitionBucket = 'league' | 'cup' | 'friendly';
export type MatchCompetitionFilter = 'competitive' | 'league' | 'cup' | 'friendly' | 'all';

export interface CompetitionBucketRecord {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  xgMatchesCount: number;
  xgFor: number | null;
  xgAgainst: number | null;
  xgDiff: number | null;
}

export interface CompetitionScopeBreakdown {
  seasonLabel: string;
  competitive: CompetitionBucketRecord;
  league: CompetitionBucketRecord;
  cup: CompetitionBucketRecord;
  friendly: CompetitionBucketRecord;
  all: CompetitionBucketRecord;
}

export type ChronologicalMatchInput = Pick<MatchLogEntry, 'date'> & {
  eventNumber?: number;
};

function compareMatchTimestamps(timeA: number | null, timeB: number | null): number {
  if (timeA !== null && timeB !== null) {
    if (timeA !== timeB) return timeA - timeB;
    return 0;
  }
  if (timeA === null && timeB === null) return 0;
  // Undated/unparseable fixtures sort before dated fixtures so the most recent
  // dated matches remain at the tail for rolling windows and recent-pulse slices.
  return timeA === null ? -1 : 1;
}

/**
 * Returns a new match array sorted chronologically (oldest -> newest) without mutating
 * the input array. Ties on date break by ascending `eventNumber`, then original array index.
 */
export function sortMatchesChronologically<T extends ChronologicalMatchInput>(
  matches: readonly T[],
): T[] {
  if (matches.length <= 1) return [...matches];
  return matches
    .map((match, index) => ({
      match,
      index,
      timestamp: parseFmDate(match.date, { allowBareYear: false })?.getTime() ?? null,
      eventNumber:
        typeof match.eventNumber === 'number' && Number.isFinite(match.eventNumber)
          ? match.eventNumber
          : null,
    }))
    .sort((a, b) => {
      const dateDiff = compareMatchTimestamps(a.timestamp, b.timestamp);
      if (dateDiff !== 0) return dateDiff;
      if (a.eventNumber !== null && b.eventNumber !== null && a.eventNumber !== b.eventNumber) {
        return a.eventNumber - b.eventNumber;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.match);
}

/**
 * Derives a European football season label (Jul 1 -> Jun 30) from FM date formats
 * (`D Mon YYYY`, `DD/MM/YYYY`, `YYYY-MM-DD`, etc.) via `parseFmDate`.
 * Example: '11/08/2027' -> '2027/28', '5 Nov 2026' -> '2026/27', '15/05/2027' -> '2026/27'.
 */
export function deriveFootballSeasonLabel(dateStr?: string | null): string {
  const parsed = parseFmDate(dateStr, { allowBareYear: false });
  if (!parsed) return 'Unknown Season';
  const year = parsed.getUTCFullYear();
  const month = parsed.getUTCMonth() + 1;
  const startYear = month >= 7 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}/${endShort}`;
}

/**
 * Scopes a match list to the active football season derived from `saveDate`
 * without mutating the input array. Falls back to returning a shallow copy of
 * all matches only when `saveDate` cannot be parsed.
 */
export function filterMatchesForActiveSeason<T extends Pick<MatchLogEntry, 'date'>>(
  matches: readonly T[],
  saveDate?: string | null,
): T[] {
  const targetSeason = deriveFootballSeasonLabel(saveDate);
  if (targetSeason === 'Unknown Season') {
    return [...matches];
  }
  return matches.filter((m) => deriveFootballSeasonLabel(m.date) === targetSeason);
}

const AMBIGUOUS_FALLBACK_COMP_RE =
  /^(league\s*\/\s*cup|cup\s*\/\s*friendly|unclassified(?:\s+match)?|unknown|other|match|—|-)$/i;

const GROUP_STAGE_OR_LEAGUE_CUP_RE =
  /\b(champions\s+league|europa\s+league|conference\s+league|nations\s+league|world\s+cup|euro\s*20\d\d|copa\s+am[eé]rica|afcon|asian\s+cup|club\s+world\s+cup|checkatrade|efl\s+trophy|vertu\s+trophy|group\s+stage|league\s+phase)\b/i;

export function isPreSeasonCalendarWindow(dateStr?: string | null): boolean {
  const parsed = parseFmDate(dateStr, { allowBareYear: false });
  if (!parsed) return false;
  const month = parsed.getUTCMonth() + 1;
  const day = parsed.getUTCDate();
  if (month === 6 && day >= 15) return true;
  if (month === 7) return true;
  if (month === 8 && day <= 18) return true;
  return false;
}

/**
 * Single source of truth for classifying any FM27 match competition string into
 * 'league', 'cup', or 'friendly'. Never lumps friendlies or ambiguous placeholders into cup.
 */
export function classifyMatchCompetitionBucket(
  competition?: string | null,
): MatchCompetitionBucket {
  const c = (competition || '').trim().toLowerCase();
  if (!c) return 'friendly';

  if (
    /\bfriendly\b|\bfriendlies\b|friendly\s+cup|pre[- ]?season|testimonial|exhibition|non[-_ ]?comp|\breserve\b|\bu21\b|\bu19\b|\bu18\b|\byouth\b|\binternational\b|club friendly|match practice|vriendschappelijk|oefenwedstrijd|oefenduel|amical|amicaux|freundschaft|testspiel|amistoso|amichevole|inter-?squad|intra-?squad|training\s+match|summer\s+tour|trial(?:ist)?/i.test(
      c,
    )
  ) {
    return 'friendly';
  }

  // Legacy ambiguous placeholders ("League / Cup", "Cup / Friendly", "Unclassified Match")
  // must NEVER inflate Cup counts.
  if (AMBIGUOUS_FALLBACK_COMP_RE.test(c)) {
    return 'friendly';
  }

  if (
    /\bcup\b|\bbeker\b|\bcoupe\b|\bpokal\b|\bcopa\b|\bcoppa\b|\btaca\b|\btaça\b|\btrophy\b|\bshield\b|super ?cup|knockout|champions league|europa league|conference league|croky|fa cup|efl cup|carabao|play-?off/i.test(
      c,
    )
  ) {
    return 'cup';
  }

  return 'league';
}

const GENERIC_CUP_RE = /^(domestic\s+cup|cup)$/i;

type MatchBucketContextEntry = Pick<MatchLogEntry, 'competition' | 'date' | 'result'>;

interface SeasonCompAggregate {
  count: number;
  losses: number;
  allPreSeason: boolean;
}

interface MatchContextCupIndex {
  length: number;
  aggregates: Map<string, SeasonCompAggregate>;
}

const matchContextCupIndexCache = new WeakMap<
  ReadonlyArray<MatchBucketContextEntry>,
  MatchContextCupIndex
>();

function getOrBuildMatchContextCupIndex(
  contextMatches: ReadonlyArray<MatchBucketContextEntry>,
): MatchContextCupIndex {
  const cached = matchContextCupIndexCache.get(contextMatches);
  if (cached && cached.length === contextMatches.length) {
    return cached;
  }

  const aggregates = new Map<string, SeasonCompAggregate>();
  for (let i = 0; i < contextMatches.length; i += 1) {
    const m = contextMatches[i];
    if (classifyMatchCompetitionBucket(m.competition) !== 'cup') continue;

    const compRaw = m.competition.trim();
    if (GROUP_STAGE_OR_LEAGUE_CUP_RE.test(compRaw)) continue;

    const compKey = compRaw.toLowerCase();
    const season = deriveFootballSeasonLabel(m.date);
    const key = `${season}\0${compKey}`;
    const isGenericCup = GENERIC_CUP_RE.test(compRaw);

    let agg = aggregates.get(key);
    if (!agg) {
      agg = {
        count: 0,
        losses: 0,
        allPreSeason: isGenericCup,
      };
      aggregates.set(key, agg);
    }

    agg.count += 1;
    if (m.result === 'L') {
      agg.losses += 1;
    }
    if (isGenericCup && agg.allPreSeason && !isPreSeasonCalendarWindow(m.date)) {
      agg.allPreSeason = false;
    }
  }

  const index: MatchContextCupIndex = {
    length: contextMatches.length,
    aggregates,
  };
  matchContextCupIndexCache.set(contextMatches, index);
  return index;
}

/**
 * Context-aware match bucket classifier.
 * Detects legacy/cached FM saves where pre-season friendlies were dumped into a generic
 * single-elimination Cup bucket (impossible to suffer 2+ losses in one season in a knockout cup!).
 */
export function classifyMatchEntryBucket(
  match: MatchBucketContextEntry,
  contextMatches?: ReadonlyArray<MatchBucketContextEntry>,
): MatchCompetitionBucket {
  const base = classifyMatchCompetitionBucket(match.competition);
  if (base !== 'cup') return base;

  const compRaw = (match.competition || '').trim();
  if (GROUP_STAGE_OR_LEAGUE_CUP_RE.test(compRaw)) return 'cup';
  if (!contextMatches || contextMatches.length < 2) return base;

  const index = getOrBuildMatchContextCupIndex(contextMatches);
  const matchSeason = deriveFootballSeasonLabel(match.date);
  const compKey = compRaw.toLowerCase();
  const agg = index.aggregates.get(`${matchSeason}\0${compKey}`);
  if (!agg) return base;

  // Impossible in a single-elimination generic domestic cup to lose 2+ matches in the same season.
  if (GENERIC_CUP_RE.test(compRaw) && agg.losses >= 2) {
    return 'friendly';
  }

  // Generic "Domestic Cup" / "Cup" played exclusively inside the pre-season window (3+ matches)
  if (GENERIC_CUP_RE.test(compRaw) && agg.count >= 3 && agg.allPreSeason) {
    return 'friendly';
  }

  return base;
}

export function matchesEntryCompetitionFilter(
  match: Pick<MatchLogEntry, 'competition' | 'date' | 'result'>,
  filter: MatchCompetitionFilter,
  contextMatches?: ReadonlyArray<Pick<MatchLogEntry, 'competition' | 'date' | 'result'>>,
): boolean {
  if (filter === 'all') return true;
  const bucket = classifyMatchEntryBucket(match, contextMatches);
  if (filter === 'competitive') return bucket === 'league' || bucket === 'cup';
  return bucket === filter;
}

export function formatCompetitionBucketTag(bucket: MatchCompetitionBucket): string {
  if (bucket === 'league') return 'LGE';
  if (bucket === 'cup') return 'CUP';
  return 'FRD';
}

export function formatCompetitionFilterLabel(filter: MatchCompetitionFilter): string {
  switch (filter) {
    case 'competitive':
      return 'Competitive (League + Cup)';
    case 'league':
      return 'League Only';
    case 'cup':
      return 'Cup Only';
    case 'friendly':
      return 'Friendlies Only';
    case 'all':
      return 'All Matches';
  }
}

export function parseScorePair(score?: string | null): [number, number] | null {
  const m = (score || '').match(/(\d+)\s*[-\u2013\u2014\u2212:]\s*(\d+)/);
  if (!m) return null;
  const a = Number.parseInt(m[1] ?? '', 10);
  const b = Number.parseInt(m[2] ?? '', 10);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return [a, b];
}

export function parseScoreGoals(score?: string | null): [number, number] {
  return parseScorePair(score) ?? [0, 0];
}

export interface CompetitiveBiggestWin {
  match: MatchLogEntry;
  margin: number;
  goalsFor: number;
}

export interface CompetitiveMatchAggregation {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  cleanSheets: number;
  ppg: number | null;
  longestUnbeatenRun: number;
  biggestWin: CompetitiveBiggestWin | null;
}

export interface AggregateCompetitiveMatchOptions {
  preferAwayWinOnMarginTie?: boolean;
}

/**
 * Shared competitive match aggregation for Save Chronicle and Season Recap (R548).
 * Tracks W/D/L, goals, clean sheets, PPG, longest unbeaten run, and biggest win
 * without re-parsing score strings on tie-breaks.
 */
function compareBiggestWins(
  a: CompetitiveBiggestWin,
  b: CompetitiveBiggestWin,
  preferAwayWinOnMarginTie: boolean,
): number {
  if (a.margin !== b.margin) return a.margin - b.margin;
  if (preferAwayWinOnMarginTie) {
    const aAway = a.match.venue === 'A' ? 1 : 0;
    const bAway = b.match.venue === 'A' ? 1 : 0;
    if (aAway !== bAway) return aAway - bAway;
  }
  if (a.goalsFor !== b.goalsFor) return a.goalsFor - b.goalsFor;
  const aTime = parseFmDate(a.match.date, { allowBareYear: false })?.getTime() ?? null;
  const bTime = parseFmDate(b.match.date, { allowBareYear: false })?.getTime() ?? null;
  const timeDiff = compareMatchTimestamps(aTime, bTime);
  if (timeDiff !== 0) return -timeDiff;
  const aDate = (a.match.date || '').trim();
  const bDate = (b.match.date || '').trim();
  if (aDate !== bDate) return aDate < bDate ? 1 : -1;
  const aId = a.match.id || '';
  const bId = b.match.id || '';
  if (aId !== bId) return aId < bId ? -1 : 1;
  return 0;
}

export function aggregateCompetitiveMatchRecord(
  matches: ReadonlyArray<MatchLogEntry>,
  options?: AggregateCompetitiveMatchOptions,
): CompetitiveMatchAggregation {
  const preferAwayWinOnMarginTie = options?.preferAwayWinOnMarginTie ?? false;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let cleanSheets = 0;
  let currentUnbeaten = 0;
  let longestUnbeatenRun = 0;
  let biggestWin: CompetitiveBiggestWin | null = null;

  for (const m of matches) {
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
        const candidate: CompetitiveBiggestWin = { match: m, margin: gf - ga, goalsFor: gf };
        if (
          !biggestWin ||
          compareBiggestWins(candidate, biggestWin, preferAwayWinOnMarginTie) > 0
        ) {
          biggestWin = candidate;
        }
      }
    }
  }

  const played = matches.length;
  const ppg = played > 0 ? Math.round(((wins * 3 + draws) / played) * 100) / 100 : null;

  return {
    played,
    wins,
    draws,
    losses,
    goalsFor,
    goalsAgainst,
    cleanSheets,
    ppg,
    longestUnbeatenRun,
    biggestWin,
  };
}

export function buildBucketRecord(matches: MatchLogEntry[]): CompetitionBucketRecord {
  let won = 0;
  let drawn = 0;
  let lost = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let xgMatchesCount = 0;
  let xgForSum = 0;
  let xgAgainstSum = 0;

  for (const m of matches) {
    if (m.result === 'W') won += 1;
    else if (m.result === 'D') drawn += 1;
    else if (m.result === 'L') lost += 1;

    const [gf, ga] = parseScoreGoals(m.score);
    goalsFor += gf;
    goalsAgainst += ga;

    if (
      typeof m.xGFor === 'number' &&
      Number.isFinite(m.xGFor) &&
      typeof m.xGAgainst === 'number' &&
      Number.isFinite(m.xGAgainst)
    ) {
      xgMatchesCount += 1;
      xgForSum += m.xGFor;
      xgAgainstSum += m.xGAgainst;
    }
  }

  const xgFor = xgMatchesCount > 0 ? Number(xgForSum.toFixed(2)) : null;
  const xgAgainst = xgMatchesCount > 0 ? Number(xgAgainstSum.toFixed(2)) : null;
  const xgDiff =
    xgFor !== null && xgAgainst !== null ? Number((xgFor - xgAgainst).toFixed(2)) : null;

  return {
    played: matches.length,
    won,
    drawn,
    lost,
    goalsFor,
    goalsAgainst,
    points: won * 3 + drawn,
    xgMatchesCount,
    xgFor,
    xgAgainst,
    xgDiff,
  };
}

export function extractMatchSeasons(
  matches: MatchLogEntry[],
  currentSaveDate?: string | null,
): { seasons: string[]; currentSeason: string } {
  const set = new Set<string>();
  for (const m of matches) {
    const label = deriveFootballSeasonLabel(m.date);
    if (label !== 'Unknown Season') set.add(label);
  }
  const seasons = Array.from(set).sort((a, b) => b.localeCompare(a));
  const fromSave = deriveFootballSeasonLabel(currentSaveDate);
  if (fromSave !== 'Unknown Season' && seasons.includes(fromSave)) {
    return { seasons, currentSeason: fromSave };
  }
  if (seasons.length > 0) {
    return { seasons, currentSeason: seasons[0] };
  }
  return {
    seasons: fromSave !== 'Unknown Season' ? [fromSave] : [],
    currentSeason: fromSave !== 'Unknown Season' ? fromSave : 'ALL',
  };
}

export function summarizeMatchesByScope(
  matches: MatchLogEntry[],
  seasonFilter?: string | null,
): CompetitionScopeBreakdown {
  const effectiveSeason =
    seasonFilter && seasonFilter !== 'ALL' && seasonFilter !== 'Unknown Season'
      ? seasonFilter
      : 'All Seasons';

  const scoped =
    effectiveSeason === 'All Seasons'
      ? matches
      : matches.filter((m) => deriveFootballSeasonLabel(m.date) === effectiveSeason);

  const leagueMatches: MatchLogEntry[] = [];
  const cupMatches: MatchLogEntry[] = [];
  const friendlyMatches: MatchLogEntry[] = [];

  for (const m of scoped) {
    const b = classifyMatchEntryBucket(m, scoped);
    if (b === 'league') leagueMatches.push(m);
    else if (b === 'cup') cupMatches.push(m);
    else friendlyMatches.push(m);
  }

  return {
    seasonLabel: effectiveSeason,
    competitive: buildBucketRecord([...leagueMatches, ...cupMatches]),
    league: buildBucketRecord(leagueMatches),
    cup: buildBucketRecord(cupMatches),
    friendly: buildBucketRecord(friendlyMatches),
    all: buildBucketRecord(scoped),
  };
}

export function formatBucketCompactSummary(rec: CompetitionBucketRecord): string {
  if (rec.played === 0) return '0 GP';
  const base = `${rec.played} GP (${rec.won}W-${rec.drawn}D-${rec.lost}L, ${rec.goalsFor}:${rec.goalsAgainst})`;
  if (rec.xgFor !== null && rec.xgAgainst !== null && rec.xgDiff !== null) {
    return `${base} · xG ${rec.xgFor.toFixed(2)}-${rec.xgAgainst.toFixed(2)} (${rec.xgDiff >= 0 ? '+' : ''}${rec.xgDiff.toFixed(2)})`;
  }
  return base;
}

export type CupOutcomeMatchInput = Pick<
  MatchLogEntry,
  'competition' | 'date' | 'result' | 'wentToExtraTime'
>;

/**
 * Returns true when a match is a drawn knockout cup tie (excluding group-stage
 * or league-phase cup competitions where draws stand without extra time/penalties).
 */
export function isKnockoutCupDraw(
  match: CupOutcomeMatchInput,
  contextMatches?: ReadonlyArray<Pick<MatchLogEntry, 'competition' | 'date' | 'result'>>,
  compBucketOverride?: MatchCompetitionBucket,
): boolean {
  if (match.result !== 'D') return false;
  const bucket = compBucketOverride ?? classifyMatchEntryBucket(match, contextMatches);
  if (bucket !== 'cup') return false;
  const compRaw = (match.competition || '').trim();
  return !GROUP_STAGE_OR_LEAGUE_CUP_RE.test(compRaw);
}

/**
 * Formats the match result badge label, appending AET when extra time is proven
 * from player match minutes (>= 100 mins).
 */
export function formatMatchScoreBadgeLabel(
  match: Pick<MatchLogEntry, 'result' | 'score' | 'wentToExtraTime'>,
): string {
  const base = `${match.result} ${match.score}`;
  return match.wentToExtraTime ? `${base} AET` : base;
}

/**
 * Plain-English cup outcome note for Match Cards and Post-Match Debriefs.
 * Shared with the AI Analyst via formatAnalystMatchOutcomeSuffix so UI and Analyst
 * never disagree or invent a penalty shootout winner.
 */
export function getCupOutcomeNote(
  match: CupOutcomeMatchInput,
  contextMatches?: ReadonlyArray<Pick<MatchLogEntry, 'competition' | 'date' | 'result'>>,
  compBucketOverride?: MatchCompetitionBucket,
): string | null {
  const knockoutDraw = isKnockoutCupDraw(match, contextMatches, compBucketOverride);
  if (knockoutDraw && match.wentToExtraTime) {
    return 'Went to extra time (AET) · Penalty shootout winner not exported by .fm save reader';
  }
  if (knockoutDraw) {
    return 'Cup tie level · Extra time / penalty shootout outcome not exported by .fm save reader';
  }
  if (match.wentToExtraTime) {
    return 'Decided after extra time (AET)';
  }
  return null;
}

/**
 * Compact suffix appended to played match lines in the AI Analyst context
 * (both import prompt and live tactical context) so the Analyst never mistakes
 * a knockout cup shootout draw for a regular league draw.
 */
export function formatAnalystMatchOutcomeSuffix(
  match: CupOutcomeMatchInput,
  contextMatches?: ReadonlyArray<Pick<MatchLogEntry, 'competition' | 'date' | 'result'>>,
): string {
  const knockoutDraw = isKnockoutCupDraw(match, contextMatches);
  if (knockoutDraw && match.wentToExtraTime) {
    return ' (AET; penalty shootout winner not exported by .fm save)';
  }
  if (knockoutDraw) {
    return ' (cup tie level; extra time/penalties not exported by .fm save)';
  }
  if (match.wentToExtraTime) {
    return ' (AET)';
  }
  return '';
}

/**
 * Shared compact match-detail stats line (possession, shots, CCC, pass completion)
 * used by both Matches UI and the live AI Analyst `recent_matches` block so both
 * surfaces quote identical match detail and never invent zeros for missing stats.
 */
function normalizeMatchStatToken(v: string | number | null | undefined): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'string') {
    const t = v.trim();
    if (t && t !== '—' && t !== '-' && t !== '--' && t.toUpperCase() !== 'N/A') return t;
  }
  return null;
}

export function formatCompactMatchStatsSummary(
  match: Pick<
    MatchLogEntry,
    'possession' | 'shotsFor' | 'shotsAgainst' | 'cccFor' | 'cccAgainst' | 'passCompletion'
  >,
): string {
  const parts: string[] = [];
  if (typeof match.possession === 'number' && Number.isFinite(match.possession)) {
    parts.push(`${Math.round(match.possession)}% poss`);
  }
  const sf = normalizeMatchStatToken(match.shotsFor);
  const sa = normalizeMatchStatToken(match.shotsAgainst);
  if (sf !== null && sa !== null) {
    parts.push(`${sf}-${sa} sh`);
  }
  const cf = normalizeMatchStatToken(match.cccFor);
  const ca = normalizeMatchStatToken(match.cccAgainst);
  if (cf !== null && ca !== null) {
    parts.push(`${cf}-${ca} CCC`);
  }
  if (typeof match.passCompletion === 'number' && Number.isFinite(match.passCompletion)) {
    parts.push(`${Math.round(match.passCompletion)}% pass`);
  }
  return parts.join(', ');
}

export interface LeagueVenueSplitInput {
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
}

/**
 * Shared Home vs Away league record formatter for Hub/Proof and AI Analyst club_snapshot.
 */
export function formatLeagueHomeAwaySplit(
  homeSplit: LeagueVenueSplitInput | null | undefined,
  awaySplit: LeagueVenueSplitInput | null | undefined,
): string | null {
  const fmt = (label: string, s: LeagueVenueSplitInput | null | undefined): string | null => {
    if (!s || !Number.isFinite(s.played) || s.played <= 0) return null;
    return `${label} ${s.won}W-${s.drawn}D-${s.lost}L (${s.points}pts, ${s.goalsFor}-${s.goalsAgainst})`;
  };
  const parts = [fmt('Home', homeSplit), fmt('Away', awaySplit)].filter((v): v is string =>
    Boolean(v),
  );
  return parts.length > 0 ? parts.join(' | ') : null;
}

export const UNTAGGED_FORMATION = 'Untagged';

export type MatchVenueFilter = 'all' | 'H' | 'A';
export type MatchFormationFilter = 'all' | string;

export interface MatchSplitRecord extends CompetitionBucketRecord {
  winPct: number;
  ppg: number;
  xgForPerMatch: number | null;
  xgAgainstPerMatch: number | null;
  xgDiffPerMatch: number | null;
}

export interface VenueSplitRow extends MatchSplitRecord {
  venue: 'H' | 'A';
  label: 'Home' | 'Away';
}

export interface FormationSplitRow extends MatchSplitRecord {
  formation: string;
  isUntagged: boolean;
}

export const MANAGER_NOTE_MAX_LENGTH = 160;

export function normalizeManagerNote(note?: string | null): string | undefined {
  if (typeof note !== 'string') return undefined;
  const collapsed = note.replace(/[\r\n\t]+/g, ' ').trim();
  if (!collapsed) return undefined;
  return collapsed.length > MANAGER_NOTE_MAX_LENGTH
    ? collapsed.slice(0, MANAGER_NOTE_MAX_LENGTH).trimEnd()
    : collapsed;
}

export function normalizeOpponentName(name?: string | null): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns prior logged matches against `opponent` that carry a non-empty `managerNote`,
 * excluding fixtures on or after `upcomingDate` (when parseable), ordered newest first.
 */
export function findRematchMemoryMatches(
  matches: readonly MatchLogEntry[],
  opponent?: string | null,
  upcomingDate?: string | null,
): MatchLogEntry[] {
  const targetOpponent = normalizeOpponentName(opponent);
  if (!targetOpponent || matches.length === 0) return [];
  const upcomingTimestamp = upcomingDate
    ? (parseFmDate(upcomingDate, { allowBareYear: false })?.getTime() ?? null)
    : null;

  const matching = matches.filter((m) => {
    if (normalizeOpponentName(m.opponent) !== targetOpponent) return false;
    if (!normalizeManagerNote(m.managerNote)) return false;
    if (upcomingTimestamp !== null) {
      const matchTimestamp = parseFmDate(m.date, { allowBareYear: false })?.getTime() ?? null;
      if (matchTimestamp !== null && matchTimestamp >= upcomingTimestamp) {
        return false;
      }
    }
    return true;
  });

  if (matching.length <= 1) return matching;
  return sortMatchesChronologically(matching).reverse();
}

export function normalizeMatchFormation(formation?: string | null): string | undefined {
  const trimmed = (formation ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === UNTAGGED_FORMATION.toLowerCase()) {
    return undefined;
  }
  return trimmed;
}

export function buildMatchSplitRecord(matches: MatchLogEntry[]): MatchSplitRecord {
  const base = buildBucketRecord(matches);
  const winPct = base.played > 0 ? Math.round((base.won / base.played) * 100) : 0;
  const ppg = base.played > 0 ? Number((base.points / base.played).toFixed(2)) : 0;
  const hasXg = base.xgMatchesCount > 0 && base.xgFor !== null && base.xgAgainst !== null;
  const xgForPerMatch = hasXg ? Number((base.xgFor! / base.xgMatchesCount).toFixed(2)) : null;
  const xgAgainstPerMatch = hasXg
    ? Number((base.xgAgainst! / base.xgMatchesCount).toFixed(2))
    : null;
  const xgDiffPerMatch =
    xgForPerMatch !== null && xgAgainstPerMatch !== null
      ? Number((xgForPerMatch - xgAgainstPerMatch).toFixed(2))
      : null;

  return {
    ...base,
    winPct,
    ppg,
    xgForPerMatch,
    xgAgainstPerMatch,
    xgDiffPerMatch,
  };
}

export function buildVenueSplits(matches: MatchLogEntry[]): VenueSplitRow[] {
  const homeMatches: MatchLogEntry[] = [];
  const awayMatches: MatchLogEntry[] = [];
  for (const m of matches) {
    if (m.venue === 'H') homeMatches.push(m);
    else awayMatches.push(m);
  }
  return [
    { venue: 'H', label: 'Home', ...buildMatchSplitRecord(homeMatches) },
    { venue: 'A', label: 'Away', ...buildMatchSplitRecord(awayMatches) },
  ];
}

export function buildFormationSplits(matches: MatchLogEntry[]): FormationSplitRow[] {
  const groups = new Map<string, MatchLogEntry[]>();
  const untagged: MatchLogEntry[] = [];

  for (const m of matches) {
    const normalized = normalizeMatchFormation(m.formation);
    if (!normalized) {
      untagged.push(m);
      continue;
    }
    const list = groups.get(normalized);
    if (list) list.push(m);
    else groups.set(normalized, [m]);
  }

  const taggedRows: FormationSplitRow[] = Array.from(groups.entries())
    .map(([formation, group]) => ({
      formation,
      isUntagged: false,
      ...buildMatchSplitRecord(group),
    }))
    .sort((a, b) => {
      if (b.played !== a.played) return b.played - a.played;
      if (b.ppg !== a.ppg) return b.ppg - a.ppg;
      return a.formation.localeCompare(b.formation);
    });

  if (untagged.length > 0) {
    taggedRows.push({
      formation: UNTAGGED_FORMATION,
      isUntagged: true,
      ...buildMatchSplitRecord(untagged),
    });
  }

  return taggedRows;
}

export function extractMatchFormations(matches: MatchLogEntry[]): {
  formations: string[];
  hasUntagged: boolean;
} {
  const splits = buildFormationSplits(matches);
  const formations: string[] = [];
  let hasUntagged = false;
  for (const row of splits) {
    if (row.isUntagged) hasUntagged = true;
    else formations.push(row.formation);
  }
  return { formations, hasUntagged };
}

export function matchesVenueFilter(
  match: Pick<MatchLogEntry, 'venue'>,
  filter: MatchVenueFilter,
): boolean {
  if (filter === 'all') return true;
  return match.venue === filter;
}

export function matchesFormationFilter(
  match: Pick<MatchLogEntry, 'formation'>,
  filter: MatchFormationFilter,
): boolean {
  if (filter === 'all') return true;
  const normalized = normalizeMatchFormation(match.formation);
  if (filter === UNTAGGED_FORMATION) return !normalized;
  return normalized === filter;
}

export function updateMatchInList(
  matches: MatchLogEntry[],
  updated: MatchLogEntry,
): MatchLogEntry[] {
  const isPinningMatchOfTheSeason = updated.isMatchOfTheSeason === true;
  const updatedSeason = isPinningMatchOfTheSeason ? deriveFootballSeasonLabel(updated.date) : null;
  return matches.map((m) => {
    if (m.id === updated.id) return updated;
    if (
      isPinningMatchOfTheSeason &&
      m.isMatchOfTheSeason &&
      deriveFootballSeasonLabel(m.date) === updatedSeason
    ) {
      const { isMatchOfTheSeason: _cleared, ...rest } = m;
      return rest;
    }
    return m;
  });
}

export function removeMatchFromList(
  matches: MatchLogEntry[],
  matchId: string,
): { next: MatchLogEntry[]; removed: MatchLogEntry | null; index: number } {
  const index = matches.findIndex((m) => m.id === matchId);
  if (index === -1) {
    return { next: matches, removed: null, index: -1 };
  }
  const removed = matches[index];
  return {
    next: [...matches.slice(0, index), ...matches.slice(index + 1)],
    removed,
    index,
  };
}

export function restoreMatchAtIndex(
  matches: MatchLogEntry[],
  entry: MatchLogEntry,
  index: number,
): MatchLogEntry[] {
  if (matches.some((m) => m.id === entry.id)) return matches;
  const safeIndex = Math.max(0, Math.min(index, matches.length));
  return [...matches.slice(0, safeIndex), entry, ...matches.slice(safeIndex)];
}
