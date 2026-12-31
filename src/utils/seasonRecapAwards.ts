/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Magazine-Style Season Recap & Awards selector (R109).
 * Inspired by YagoBi123/FM27-Season-Recap-KR, built strictly on read-only
 * decoded .fm save data (zero fake data, zero raw CA/PA, competitive matches
 * only via classifyMatchEntryBucket, shared money/wage formatters).
 */

import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type {
  ClubGovernanceState,
  DecodedLoanedOutPlayer,
  DivisionBenchmarks,
  DivisionFixture,
  LeagueTableRow,
} from '../types/fmSave';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatDisplayDate,
  formatExactWeeklyWage,
  formatPlayedMinutes,
  formatStarRating,
  formatWeeklyWage,
  getCurrencyUnitName,
  type CurrencySymbol,
} from './formatting';
import {
  aggregateCompetitiveMatchRecord,
  classifyMatchEntryBucket,
  filterMatchesForActiveSeason,
  normalizeManagerNote,
  sortMatchesChronologically,
} from './matchScopeHelpers';
import { isAgeAtMost, readValidAge } from './ageValidity';
import {
  isActiveClubPlayer,
  isLoanedOutSquadPlayer,
  resolveClubWeeklyWageShare,
} from './loanSemantics';
import { classifyPositionGroup } from './positionGroup';
import {
  compareBestXiFormations,
  selectBestXiLineup,
  type BestXiFormationComparison,
  type BestXiLineup,
} from './bestXiPitch';
import type {
  ManagerFinancesSnapshot,
  ManagerReportCard,
  ManagerReportCardInput,
} from './managerReportCard';
import type { SeasonDataGraphics, SeasonDataGraphicsInput } from './seasonDataGraphics';
import { buildOpponentConquestSummary, type OpponentConquestSummary } from './opponentConquest';

export function mapScoreToSeasonGrade(score: number): SeasonGradeLetter {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  if (clamped >= 88) return 'S';
  if (clamped >= 78) return 'A';
  if (clamped >= 68) return 'B';
  if (clamped >= 56) return 'C';
  if (clamped >= 44) return 'D';
  return 'F';
}

const SEASON_RECAP_QUERY_PATTERN =
  /\b(season\s*(?:recap|review|summary|awards?|grades?|report\s*card)|end[- ]of[- ]season|player\s+of\s+the\s+(?:season|year)|young\s+player\s+of\s+the\s+(?:season|year)|golden\s+boot|top\s+(?:performers?|graded)|manager\s+report\s+card|club\s+awards?|awards?\s+(?:summary|review|list|winners?)|loanee\s+(?:review|grades?|recap|summary|standouts?)|loaned[- ]out\s+(?:review|grades?|performers?|standouts?))\b/i;

/**
 * Returns true when the manager's query explicitly targets the Season Recap,
 * end-of-season awards, Player of the Season, or loanee performance grades.
 */
export function isSeasonRecapQuery(userQuery?: string | null): boolean {
  const trimmed = (userQuery || '').trim();
  if (!trimmed) return false;
  return SEASON_RECAP_QUERY_PATTERN.test(trimmed);
}

export interface SeasonRecapLeagueSnapshot {
  competitionName: string;
  position: number;
  totalTeams?: number;
  played: number;
  points: number;
  goalDiff: number;
  rows?: ReadonlyArray<LeagueTableRow>;
  fixtures?: ReadonlyArray<DivisionFixture>;
}

export type SeasonGradeLetter = 'S' | 'A' | 'B' | 'C' | 'D' | 'F';
export type SeasonPositionGroup = 'GK' | 'DEF' | 'MID' | 'FWD';

export interface SeasonRecapInput {
  clubName: string;
  saveDate: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  loansOut?: ReadonlyArray<DecodedLoanedOutPlayer> | null;
  leagueStanding?: SeasonRecapLeagueSnapshot | null;
  finances?: ManagerFinancesSnapshot | null;
  governance?: Partial<ClubGovernanceState> | null;
  divisionBenchmarks?: DivisionBenchmarks | null;
  bankBalance?: number | null;
  runwayLabel?: string | null;
  tacticFormation?: string | null;
  currencySymbol?: CurrencySymbol;
  includeDetailedGrades?: boolean;
  isFastSync: boolean;
}

export interface GradedSquadPlayer {
  id: string;
  uid?: number;
  name: string;
  position: string;
  positionGroup: SeasonPositionGroup;
  age: number | null;
  score: number;
  grade: SeasonGradeLetter;
  rating: number | null;
  minutes: number;
  appearances: string;
  goals: number;
  assists: number;
  xG: number;
  abilityStars: number;
  potentialStars: number;
  onLoan: boolean;
  rationale: string;
}

export interface GradedLoanedOutPlayer {
  uid: number;
  name: string;
  position: string;
  positionGroup: SeasonPositionGroup;
  age: number | null;
  loanClub: string | null;
  loanEnd: string | null;
  loanMonthsLeft: number | null;
  score: number;
  grade: SeasonGradeLetter;
  rating: number | null;
  appearances: string;
  minutes: number;
  goals: number;
  assists: number;
  abilityStars: number;
  potentialStars: number;
  rationale: string;
}

export interface SeasonAwardCard {
  id: 'pots' | 'ypots' | 'top_scorer' | 'clinical' | 'best_value' | 'biggest_win';
  title: string;
  winnerName: string;
  position: string | null;
  statHighlight: string;
  rationale: string;
  playerId: string | null;
}

export interface SeasonRecapRecord {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  cleanSheets: number;
  ppg: number | null;
}

export interface SeasonMatchOfTheSeasonSpotlight {
  matchId: string;
  opponent: string;
  score: string;
  result: 'W' | 'D' | 'L';
  venue: 'H' | 'A';
  competition: string;
  date: string;
  xGFor: number | null;
  xGAgainst: number | null;
  wentToExtraTime?: boolean;
  managerNote: string | null;
}

export interface SeasonRecapReport {
  clubName: string;
  saveDate: string;
  hasData: boolean;
  statsPending?: boolean;
  record: SeasonRecapRecord;
  leagueLine: string | null;
  financeLine: string | null;
  headline: string;
  awards: SeasonAwardCard[];
  matchOfTheSeason?: SeasonMatchOfTheSeasonSpotlight | null;
  bestXi?: BestXiLineup | null;
  formationComparison?: BestXiFormationComparison | null;
  squadGrades?: GradedSquadPlayer[];
  loanedOutGrades?: GradedLoanedOutPlayer[];
  managerReportCard?: ManagerReportCard | null;
  dataGraphics?: SeasonDataGraphics | null;
  conquestSummary?: OpponentConquestSummary | null;
}

export function classifySeasonPositionGroup(rawPosition: string): SeasonPositionGroup {
  return classifyPositionGroup(rawPosition);
}

interface VisibleGradeMetrics {
  positionGroup: SeasonPositionGroup;
  rating: number | null;
  minutes: number;
  referenceMinutes: number;
  goals: number;
  assists: number;
  xG: number | null;
  abilityStars: number;
  loanClub?: string | null;
}

function clampFinite(value: number | null | undefined, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function hasPositiveRating(rating: number | null | undefined): rating is number {
  return typeof rating === 'number' && Number.isFinite(rating) && rating > 0;
}

function isZeroStatPlayer(
  minutes: number | null | undefined,
  rating: number | null | undefined,
): boolean {
  return clampFinite(minutes, 0, 10_000) === 0 && !hasPositiveRating(rating);
}

function computeVisibleSeasonGrade(metrics: VisibleGradeMetrics): {
  score: number;
  grade: SeasonGradeLetter;
  rationale: string;
} {
  const rating =
    typeof metrics.rating === 'number' && Number.isFinite(metrics.rating) && metrics.rating > 0
      ? metrics.rating
      : null;
  const minutes = clampFinite(metrics.minutes, 0, 10_000);
  const refMinutes = Math.max(450, metrics.referenceMinutes);
  const minutesShare = Math.min(1, minutes / refMinutes);
  const goals = clampFinite(metrics.goals, 0, 200);
  const assists = clampFinite(metrics.assists, 0, 200);
  const abilityStars = clampFinite(metrics.abilityStars, 0, 5);
  const xgDiff =
    typeof metrics.xG === 'number' && Number.isFinite(metrics.xG) && metrics.xG > 0
      ? goals - metrics.xG
      : 0;

  // Dampen rating impact when sample size is very small (< 270 mins) so short cameos never inflate to S/A.
  const sampleReliability = minutes >= 450 ? 1 : minutes >= 180 ? 0.85 : minutes > 0 ? 0.65 : 0;

  let rawScore: number;
  if (rating !== null) {
    // 6.50 rating -> ~38 base, 7.00 -> ~53 + minutes/output/stars (~70 B), 7.30 -> ~82 A, 7.50+ -> ~92+ S
    const ratingDelta = (rating - 6.5) * 30 * sampleReliability;
    const baseRatingComponent = 38 + ratingDelta;
    const minutesComponent = minutesShare * 14;

    const outputWeight =
      metrics.positionGroup === 'FWD'
        ? goals * 0.65 + assists * 0.55
        : metrics.positionGroup === 'MID'
          ? goals * 0.75 + assists * 0.75
          : metrics.positionGroup === 'DEF'
            ? goals * 0.95 + assists * 0.85
            : 0;
    const outputComponent = Math.min(9, outputWeight);
    const xgComponent = Math.max(-3, Math.min(4, xgDiff * 1.1));
    const starComponent = abilityStars * 1.2;
    rawScore =
      baseRatingComponent + minutesComponent + outputComponent + xgComponent + starComponent;
  } else {
    // No average rating recorded yet: fall back cleanly to minutes share, visible output, and star rating.
    const minutesComponent = minutesShare * 28;
    const outputComponent = Math.min(12, goals * 1.5 + assists * 1.2);
    const starComponent = abilityStars * 4.5;
    rawScore = 24 + minutesComponent + outputComponent + starComponent;
    if (minutes < 90) {
      rawScore = Math.min(52, rawScore);
    }
  }

  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const grade = mapScoreToSeasonGrade(score);

  const rationale = buildVisibleGradeRationale({
    ...metrics,
    rating,
    minutes,
    minutesShare,
    goals,
    assists,
    xgDiff,
    abilityStars,
    grade,
  });

  return { score, grade, rationale };
}

function buildVisibleGradeRationale(ctx: {
  positionGroup: SeasonPositionGroup;
  rating: number | null;
  minutes: number;
  minutesShare: number;
  goals: number;
  assists: number;
  xgDiff: number;
  abilityStars: number;
  grade: SeasonGradeLetter;
  loanClub?: string | null;
}): string {
  const clubPhrase = ctx.loanClub ? ` at ${ctx.loanClub}` : '';
  if (ctx.minutes === 0 && ctx.rating === null) {
    return ctx.loanClub
      ? `No competitive minutes logged yet on loan${clubPhrase}; rated ${formatStarRating(ctx.abilityStars)}.`
      : `Unused squad option so far (${formatStarRating(ctx.abilityStars)}).`;
  }
  if (ctx.rating === null) {
    return `Logged ${formatPlayedMinutes(ctx.minutes)}${clubPhrase} (${ctx.goals}G / ${ctx.assists}A) with no average rating recorded yet.`;
  }

  const parts: string[] = [];
  if (ctx.grade === 'S') {
    parts.push(
      `Elite ${ctx.rating.toFixed(2)} avg rating across ${formatPlayedMinutes(ctx.minutes)}${clubPhrase}`,
    );
  } else if (ctx.grade === 'A') {
    parts.push(
      `Strong ${ctx.rating.toFixed(2)} avg rating over ${formatPlayedMinutes(ctx.minutes)}${clubPhrase}`,
    );
  } else if (ctx.grade === 'B') {
    parts.push(
      `Reliable ${ctx.rating.toFixed(2)} avg rating (${formatPlayedMinutes(ctx.minutes)}${clubPhrase})`,
    );
  } else if (ctx.grade === 'C') {
    parts.push(
      ctx.minutes < 270
        ? `Limited sample (${formatPlayedMinutes(ctx.minutes)}${clubPhrase}) at ${ctx.rating.toFixed(2)} avg`
        : `Steady rotational return (${ctx.rating.toFixed(2)} avg, ${formatPlayedMinutes(ctx.minutes)}${clubPhrase})`,
    );
  } else {
    parts.push(
      ctx.minutes < 180
        ? `Fringe minutes (${formatPlayedMinutes(ctx.minutes)}${clubPhrase}, ${ctx.rating.toFixed(2)} avg)`
        : `Below-par ${ctx.rating.toFixed(2)} avg rating across ${formatPlayedMinutes(ctx.minutes)}${clubPhrase}`,
    );
  }

  if (ctx.goals + ctx.assists > 0) {
    const outputDetail = `${ctx.goals}G / ${ctx.assists}A`;
    if (ctx.xgDiff >= 1.5) {
      parts.push(`clinical ${outputDetail} (+${ctx.xgDiff.toFixed(2)} vs xG)`);
    } else {
      parts.push(`contributing ${outputDetail}`);
    }
  } else if (ctx.positionGroup === 'GK' || ctx.positionGroup === 'DEF') {
    parts.push(ctx.minutesShare >= 0.65 ? 'regular defensive starter' : 'defensive rotation cover');
  } else if (ctx.abilityStars > 0) {
    parts.push(`assessed at ${formatStarRating(ctx.abilityStars)}`);
  }

  return `${parts.join('; ')}.`;
}

interface SeasonRecapCacheEntry {
  clubName: string;
  saveDate: string;
  loansOut: ReadonlyArray<DecodedLoanedOutPlayer> | null;
  leagueStanding: SeasonRecapLeagueSnapshot | null;
  finances: ManagerFinancesSnapshot | null;
  governance: Partial<ClubGovernanceState> | null;
  divisionBenchmarks: DivisionBenchmarks | null;
  bankBalance: number | null;
  runwayLabel: string | null;
  tacticFormation: string | null;
  currencySymbol: CurrencySymbol;
  includeDetailedGrades: boolean;
  isFastSync: boolean;
  report: SeasonRecapReport;
}

const MAX_RECAP_CACHE_VARIANTS = 8;

const seasonRecapReportCache = new WeakMap<
  PlayerRecord[],
  WeakMap<MatchLogEntry[], SeasonRecapCacheEntry[]>
>();

function leagueStandingEquals(
  a: SeasonRecapLeagueSnapshot | null,
  b: SeasonRecapLeagueSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.competitionName === b.competitionName &&
    a.position === b.position &&
    a.totalTeams === b.totalTeams &&
    a.played === b.played &&
    a.points === b.points &&
    a.goalDiff === b.goalDiff &&
    a.rows === b.rows
  );
}

export function buildSeasonRecapReport(input: SeasonRecapInput): SeasonRecapReport {
  const includeDetailedGrades = input.includeDetailedGrades ?? true;
  const isFastSync = Boolean(input.isFastSync);
  const normalizedLoansOut = input.loansOut ?? null;
  const normalizedLeagueStanding = input.leagueStanding ?? null;
  const normalizedFinances = input.finances ?? null;
  const normalizedGovernance = input.governance ?? null;
  const normalizedDivisionBenchmarks = input.divisionBenchmarks ?? null;
  const normalizedBankBalance = input.bankBalance ?? null;
  const normalizedRunwayLabel = input.runwayLabel ?? null;
  const normalizedTacticFormation = input.tacticFormation ?? null;
  const normalizedCurrency = input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;

  let byMatches = seasonRecapReportCache.get(input.players);
  let variants = byMatches?.get(input.matches);
  if (variants) {
    const cached = variants.find(
      (entry) =>
        entry.clubName === input.clubName &&
        entry.saveDate === input.saveDate &&
        entry.loansOut === normalizedLoansOut &&
        leagueStandingEquals(entry.leagueStanding, normalizedLeagueStanding) &&
        entry.finances === normalizedFinances &&
        entry.governance === normalizedGovernance &&
        entry.divisionBenchmarks === normalizedDivisionBenchmarks &&
        Object.is(entry.bankBalance, normalizedBankBalance) &&
        entry.runwayLabel === normalizedRunwayLabel &&
        entry.tacticFormation === normalizedTacticFormation &&
        entry.currencySymbol === normalizedCurrency &&
        entry.includeDetailedGrades === includeDetailedGrades &&
        entry.isFastSync === isFastSync,
    );
    if (cached) {
      return cached.report;
    }
  }

  const clubName = input.clubName || 'Your Club';
  const saveDate = input.saveDate || '--';
  const activeSeasonMatches = filterMatchesForActiveSeason(input.matches, input.saveDate);
  const competitive = activeSeasonMatches.filter(
    (m) => classifyMatchEntryBucket(m, activeSeasonMatches) !== 'friendly',
  );
  const conquestSummary = competitive.length > 0 ? buildOpponentConquestSummary(competitive) : null;

  const { played, wins, draws, losses, goalsFor, goalsAgainst, cleanSheets, ppg, biggestWin } =
    aggregateCompetitiveMatchRecord(competitive, { preferAwayWinOnMarginTie: true });

  const minMinutesThreshold = played >= 6 ? 270 : 90;
  const activePlayers = input.players.filter(
    (p) => isActiveClubPlayer(p) && !isLoanedOutSquadPlayer(p),
  );
  const ratedPlayers = activePlayers.filter(
    (p) => typeof p.rating === 'number' && p.rating > 0 && p.minutes >= minMinutesThreshold,
  );

  const awards: SeasonAwardCard[] = [];

  // 1. Player of the Season
  const pots = ratedPlayers
    .slice()
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.minutes - a.minutes)[0];
  if (pots && pots.rating !== null) {
    awards.push({
      id: 'pots',
      title: 'Player of the Season',
      winnerName: pots.name,
      position: pots.position,
      statHighlight: `${pots.rating.toFixed(2)} avg · ${formatPlayedMinutes(pots.minutes)}`,
      rationale: `${pots.name} (${pots.position}) leads the squad on competitive match rating with ${pots.goals}G / ${pots.assists}A.`,
      playerId: pots.id,
    });
  }

  // 2. Young Player of the Season (U21)
  const ypots = ratedPlayers
    .filter((p) => isAgeAtMost(p.age, 21))
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.minutes - a.minutes)[0];
  const ypotsAge = ypots ? readValidAge(ypots.age) : null;
  if (ypots && ypots.rating !== null && ypotsAge !== null) {
    awards.push({
      id: 'ypots',
      title: 'Young Player of the Season',
      winnerName: ypots.name,
      position: ypots.position,
      statHighlight: `${ypotsAge}y · ${ypots.rating.toFixed(2)} avg`,
      rationale: `Standout U21 performer (${ypots.position}) logging ${formatPlayedMinutes(ypots.minutes)} with ${formatStarRating(ypots.potential)} potential.`,
      playerId: ypots.id,
    });
  }

  // 3. Top Scorer (Golden Boot)
  const topScorer = activePlayers
    .filter((p) => p.goals >= 1)
    .sort((a, b) => b.goals - a.goals || a.minutes - b.minutes)[0];
  if (topScorer) {
    const xgPart = topScorer.xG > 0 ? ` (${topScorer.xG.toFixed(2)} xG)` : '';
    awards.push({
      id: 'top_scorer',
      title: 'Golden Boot',
      winnerName: topScorer.name,
      position: topScorer.position,
      statHighlight: `${topScorer.goals} goal${topScorer.goals === 1 ? '' : 's'}${xgPart}`,
      rationale: `Club top scorer from ${topScorer.position}, adding ${topScorer.assists} assist${topScorer.assists === 1 ? '' : 's'}.`,
      playerId: topScorer.id,
    });
  }

  // 4. Most Clinical Finisher (Goals - xG >= 0.5)
  const clinical = activePlayers
    .filter((p) => p.goals >= 2 && p.xG > 0 && p.goals - p.xG >= 0.5)
    .sort((a, b) => b.goals - b.xG - (a.goals - a.xG))[0];
  if (clinical) {
    const diff = clinical.goals - clinical.xG;
    awards.push({
      id: 'clinical',
      title: 'Most Clinical Finisher',
      winnerName: clinical.name,
      position: clinical.position,
      statHighlight: `+${diff.toFixed(2)} over xG (${clinical.goals}G / ${clinical.xG.toFixed(2)} xG)`,
      rationale: `Outperforming expected goals by +${diff.toFixed(2)} — converting half-chances into points.`,
      playerId: clinical.id,
    });
  }

  // 5. Best Wage Value (strong rating on modest wage)
  const bestValueEntry = ratedPlayers
    .map((player) => ({
      player,
      clubWage: resolveClubWeeklyWageShare(player),
    }))
    .filter(
      (entry): entry is { player: PlayerRecord; clubWage: number } =>
        (entry.player.rating ?? 0) >= 6.8 && entry.clubWage !== null && entry.clubWage >= 0,
    )
    .sort((a, b) => {
      const scoreA = ((a.player.rating ?? 6.5) - 6.0) / Math.max(50, a.clubWage);
      const scoreB = ((b.player.rating ?? 6.5) - 6.0) / Math.max(50, b.clubWage);
      return scoreB - scoreA;
    })[0];
  const bestValueRating = bestValueEntry?.player.rating ?? null;
  if (bestValueEntry && bestValueRating !== null) {
    const { player: bestValue, clubWage } = bestValueEntry;
    const currency = input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
    const formattedClubWage =
      clubWage === 0 ? formatExactWeeklyWage(0, currency) : formatWeeklyWage(clubWage, currency);
    const currencyUnitWord = getCurrencyUnitName(currency);
    const payrollValuePhrase = currencyUnitWord
      ? `high return per ${currencyUnitWord} on payroll`
      : 'high return on payroll';
    awards.push({
      id: 'best_value',
      title: 'Best Wage Value',
      winnerName: bestValue.name,
      position: bestValue.position,
      statHighlight: `${bestValueRating.toFixed(2)} avg on ${formattedClubWage}`,
      rationale: `Delivering strong output at ${formattedClubWage} — ${payrollValuePhrase}.`,
      playerId: bestValue.id,
    });
  }

  // 6. Biggest Win / Statement Match
  if (biggestWin) {
    const bm = biggestWin.match;
    awards.push({
      id: 'biggest_win',
      title: 'Statement Result',
      winnerName: `${bm.score} vs ${bm.opponent} (${bm.venue})`,
      position: null,
      statHighlight: `${bm.competition} · ${formatDisplayDate(bm.date)}`,
      rationale:
        typeof bm.xGFor === 'number' &&
        Number.isFinite(bm.xGFor) &&
        typeof bm.xGAgainst === 'number' &&
        Number.isFinite(bm.xGAgainst)
          ? `Dominant competitive win (${bm.xGFor.toFixed(2)} xG vs ${bm.xGAgainst.toFixed(2)} xGA).`
          : `Largest competitive winning margin of the campaign.`,
      playerId: null,
    });
  }

  const ls = input.leagueStanding;
  const leagueLine = ls
    ? `#${ls.position} in ${ls.competitionName} (${ls.points} pts, ${ls.goalDiff >= 0 ? '+' : ''}${ls.goalDiff} GD)`
    : null;

  const financeParts: string[] = [];
  if (typeof input.bankBalance === 'number' && Number.isFinite(input.bankBalance)) {
    financeParts.push(
      `Balance ${formatClubMoney(input.bankBalance, input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL)}`,
    );
  }
  if (input.runwayLabel) {
    financeParts.push(input.runwayLabel);
  }
  const financeLine = financeParts.length > 0 ? financeParts.join(' · ') : null;

  const rawLoansOut = Array.isArray(input.loansOut) ? input.loansOut : [];
  let formationComparison: BestXiFormationComparison | null = null;
  let bestXi: BestXiLineup | null = null;
  let squadGrades: GradedSquadPlayer[] = [];
  let loanedOutGrades: GradedLoanedOutPlayer[] = [];

  if (includeDetailedGrades) {
    const bestXiCandidates = activePlayers.map((p, idx) => ({
      uid: typeof p.uid === 'number' && Number.isFinite(p.uid) && p.uid > 0 ? p.uid : idx + 1,
      name: p.name,
      position: p.position,
      rating: p.rating,
      minutes: p.minutes,
      goals: p.goals,
      assists: p.assists,
      ability: p.ability,
      onLoan: p.onLoan,
      onTrial: p.onTrial,
    }));

    formationComparison = compareBestXiFormations(bestXiCandidates, {
      tacticFormation: input.tacticFormation,
    });
    bestXi =
      formationComparison?.activeLineup ??
      selectBestXiLineup(bestXiCandidates, { tacticFormation: input.tacticFormation });

    const maxSquadMinutes = activePlayers.reduce(
      (max, p) =>
        Math.max(max, typeof p.minutes === 'number' && Number.isFinite(p.minutes) ? p.minutes : 0),
      0,
    );
    const referenceMinutes = Math.max(played * 90, maxSquadMinutes, 900);

    const gradeableSquadPlayers = isFastSync
      ? activePlayers.filter((p) => !isZeroStatPlayer(p.minutes, p.rating))
      : activePlayers;

    squadGrades = gradeableSquadPlayers
      .map((p) => {
        const positionGroup = classifySeasonPositionGroup(p.position);
        const graded = computeVisibleSeasonGrade({
          positionGroup,
          rating: p.rating,
          minutes: p.minutes,
          referenceMinutes,
          goals: p.goals,
          assists: p.assists,
          xG: p.xG,
          abilityStars: p.ability,
        });
        return {
          id: p.id,
          uid: p.uid,
          name: p.name,
          position: p.position,
          positionGroup,
          age: readValidAge(p.age),
          score: graded.score,
          grade: graded.grade,
          rating:
            typeof p.rating === 'number' && Number.isFinite(p.rating) && p.rating > 0
              ? p.rating
              : null,
          minutes: clampFinite(p.minutes, 0, 10_000),
          appearances: p.apps || '0',
          goals: clampFinite(p.goals, 0, 200),
          assists: clampFinite(p.assists, 0, 200),
          xG: clampFinite(p.xG, 0, 200),
          abilityStars: clampFinite(p.ability, 0, 5),
          potentialStars: clampFinite(p.potential, 0, 5),
          onLoan: p.onLoan === true,
          rationale: graded.rationale,
        };
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          (b.rating ?? 0) - (a.rating ?? 0) ||
          b.minutes - a.minutes ||
          a.name.localeCompare(b.name),
      );

    const maxLoanMinutes = rawLoansOut.reduce(
      (max, l) =>
        Math.max(max, typeof l.minutes === 'number' && Number.isFinite(l.minutes) ? l.minutes : 0),
      0,
    );
    const loanReferenceMinutes = Math.max(referenceMinutes, maxLoanMinutes, 900);

    const gradeableLoanees = isFastSync
      ? rawLoansOut.filter((l) => !isZeroStatPlayer(l.minutes, l.rating))
      : rawLoansOut;

    loanedOutGrades = gradeableLoanees
      .map((loanee) => {
        const position = loanee.primaryPosition || loanee.position || '--';
        const positionGroup = classifySeasonPositionGroup(position);
        const graded = computeVisibleSeasonGrade({
          positionGroup,
          rating: loanee.rating,
          minutes: loanee.minutes,
          referenceMinutes: loanReferenceMinutes,
          goals: loanee.goals,
          assists: loanee.assists,
          xG: null,
          abilityStars: loanee.abilityStars,
          loanClub: loanee.loanClub,
        });
        return {
          uid: loanee.uid,
          name: loanee.name,
          position,
          positionGroup,
          age: readValidAge(loanee.age),
          loanClub: loanee.loanClub ?? null,
          loanEnd: loanee.loanEnd ?? null,
          loanMonthsLeft:
            typeof loanee.loanMonthsLeft === 'number' && Number.isFinite(loanee.loanMonthsLeft)
              ? loanee.loanMonthsLeft
              : null,
          score: graded.score,
          grade: graded.grade,
          rating:
            typeof loanee.rating === 'number' && Number.isFinite(loanee.rating) && loanee.rating > 0
              ? loanee.rating
              : null,
          appearances: loanee.apps || '0',
          minutes: clampFinite(loanee.minutes, 0, 10_000),
          goals: clampFinite(loanee.goals, 0, 200),
          assists: clampFinite(loanee.assists, 0, 200),
          abilityStars: clampFinite(loanee.abilityStars, 0, 5),
          potentialStars: clampFinite(loanee.potentialStars, 0, 5),
          rationale: graded.rationale,
        };
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          (b.rating ?? 0) - (a.rating ?? 0) ||
          b.minutes - a.minutes ||
          a.name.localeCompare(b.name),
      );
  }

  const pinnedCandidates = activeSeasonMatches.filter((m) => m.isMatchOfTheSeason === true);
  const pinnedMatch =
    pinnedCandidates.length > 1
      ? sortMatchesChronologically(pinnedCandidates)[pinnedCandidates.length - 1]
      : (pinnedCandidates[0] ?? null);
  const matchOfTheSeason: SeasonMatchOfTheSeasonSpotlight | null = pinnedMatch
    ? {
        matchId: pinnedMatch.id,
        opponent: pinnedMatch.opponent,
        score: pinnedMatch.score,
        result: pinnedMatch.result,
        venue: pinnedMatch.venue,
        competition: pinnedMatch.competition,
        date: pinnedMatch.date,
        xGFor:
          typeof pinnedMatch.xGFor === 'number' && Number.isFinite(pinnedMatch.xGFor)
            ? pinnedMatch.xGFor
            : null,
        xGAgainst:
          typeof pinnedMatch.xGAgainst === 'number' && Number.isFinite(pinnedMatch.xGAgainst)
            ? pinnedMatch.xGAgainst
            : null,
        ...(pinnedMatch.wentToExtraTime ? { wentToExtraTime: true } : {}),
        managerNote: normalizeManagerNote(pinnedMatch.managerNote) ?? null,
      }
    : null;

  const statsPending = isFastSync;
  const hasData =
    played > 0 ||
    awards.length > 0 ||
    activePlayers.length > 0 ||
    rawLoansOut.length > 0 ||
    Boolean(matchOfTheSeason);
  const headline = !hasData
    ? 'Import a .fm save with competitive matches played to generate your Season Recap & Awards.'
    : statsPending && played === 0
      ? leagueLine
        ? `${clubName} sit ${leagueLine} — match records and player season stats await a Full Sync.`
        : `Fast Sync loaded ${clubName}'s squad — run a Full Sync to unlock match records, club awards, and player season grades.`
      : leagueLine
        ? `${clubName} sit ${leagueLine} with a ${wins}W-${draws}D-${losses}L competitive record (${ppg?.toFixed(2) ?? '--'} PPG).`
        : `${clubName} hold a ${wins}W-${draws}D-${losses}L competitive record across ${played} matches (${ppg?.toFixed(2) ?? '--'} PPG).`;

  const report: SeasonRecapReport = {
    clubName,
    saveDate,
    hasData,
    statsPending,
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
    leagueLine,
    financeLine,
    headline,
    awards,
    matchOfTheSeason,
    bestXi,
    formationComparison,
    squadGrades,
    loanedOutGrades,
    managerReportCard: null,
    dataGraphics: null,
    conquestSummary,
  };

  if (!byMatches) {
    byMatches = new WeakMap<MatchLogEntry[], SeasonRecapCacheEntry[]>();
    seasonRecapReportCache.set(input.players, byMatches);
  }
  if (!variants) {
    variants = [];
    byMatches.set(input.matches, variants);
  }
  if (variants.length >= MAX_RECAP_CACHE_VARIANTS) {
    variants.shift();
  }
  variants.push({
    clubName: input.clubName,
    saveDate: input.saveDate,
    loansOut: normalizedLoansOut,
    leagueStanding: normalizedLeagueStanding,
    finances: normalizedFinances,
    governance: normalizedGovernance,
    divisionBenchmarks: normalizedDivisionBenchmarks,
    bankBalance: normalizedBankBalance,
    runwayLabel: normalizedRunwayLabel,
    tacticFormation: normalizedTacticFormation,
    currencySymbol: normalizedCurrency,
    includeDetailedGrades,
    isFastSync,
    report,
  });

  return report;
}

/**
 * Builds the pure input payload for `buildManagerReportCard` from a
 * `SeasonRecapInput` + computed `SeasonRecapReport`, preserving Fast Sync
 * gating and raw loanee counts without eagerly importing `managerReportCard.ts`.
 */
export function buildManagerReportCardInput(
  input: SeasonRecapInput,
  report: Pick<SeasonRecapReport, 'hasData' | 'record' | 'loanedOutGrades'>,
): ManagerReportCardInput | null {
  if (input.includeDetailedGrades === false || !report.hasData) return null;
  const clubName = (input.clubName || 'Your Club').trim() || 'Your Club';
  const saveDate = (input.saveDate || '--').trim() || '--';
  const rawLoansOut = Array.isArray(input.loansOut) ? input.loansOut : [];
  return {
    clubName,
    saveDate,
    players: input.players,
    record: {
      played: report.record.played,
      wins: report.record.wins,
      draws: report.record.draws,
      losses: report.record.losses,
      ppg: report.record.ppg,
    },
    leagueStanding: input.leagueStanding ?? null,
    finances: input.finances ?? null,
    bankBalance: input.bankBalance ?? null,
    runwayLabel: input.runwayLabel ?? null,
    governance: input.governance ?? null,
    divisionBenchmarks: input.divisionBenchmarks ?? null,
    loanedOutGrades: report.loanedOutGrades ?? [],
    rawLoaneeCount: rawLoansOut.length,
    isFastSync: Boolean(input.isFastSync),
    currencySymbol: input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL,
  };
}

/**
 * Builds the pure input payload for `buildSeasonDataGraphics` without eagerly
 * importing `seasonDataGraphics.ts`.
 */
export function buildSeasonDataGraphicsInput(
  input: SeasonRecapInput,
  report: Pick<SeasonRecapReport, 'hasData'>,
): SeasonDataGraphicsInput | null {
  if (input.includeDetailedGrades === false || !report.hasData) return null;
  const clubName = (input.clubName || 'Your Club').trim() || 'Your Club';
  const saveDate = (input.saveDate || '--').trim() || '--';
  return {
    clubName,
    saveDate,
    matches: input.matches,
    leagueRows: input.leagueStanding?.rows ?? null,
  };
}

/**
 * Lazily computes and attaches `managerReportCard` and `dataGraphics` onto a
 * `SeasonRecapReport` on demand (used by HTML/Markdown export handlers so the
 * overview bundle stays free of inactive sub-tab compute modules).
 */
export async function enrichSeasonRecapForExport(
  report: SeasonRecapReport,
  input: SeasonRecapInput,
): Promise<SeasonRecapReport> {
  if (!report.hasData || input.includeDetailedGrades === false) {
    return report;
  }
  const needsManagerCard = !report.managerReportCard;
  const needsDataGraphics = !report.dataGraphics;
  if (!needsManagerCard && !needsDataGraphics) {
    return report;
  }
  const managerInput = needsManagerCard ? buildManagerReportCardInput(input, report) : null;
  const graphicsInput = needsDataGraphics ? buildSeasonDataGraphicsInput(input, report) : null;
  const [managerMod, graphicsMod] = await Promise.all([
    managerInput ? import('./managerReportCard') : Promise.resolve(null),
    graphicsInput ? import('./seasonDataGraphics') : Promise.resolve(null),
  ]);
  return {
    ...report,
    managerReportCard:
      managerInput && managerMod
        ? managerMod.buildManagerReportCard(managerInput)
        : report.managerReportCard,
    dataGraphics:
      graphicsInput && graphicsMod
        ? graphicsMod.buildSeasonDataGraphics(graphicsInput)
        : report.dataGraphics,
  };
}

function formatConquestSummaryLine(conquest?: OpponentConquestSummary | null): string | null {
  if (!conquest || conquest.totalMatches === 0) return null;
  const nemesisText = conquest.nemesis
    ? `${conquest.nemesis.opponent} (${conquest.nemesis.wins}W-${conquest.nemesis.draws}D-${conquest.nemesis.losses}L, ${conquest.nemesis.played} meetings)`
    : 'None';
  return `${conquest.beatenCount}/${conquest.totalOpponents} clubs beaten, ${conquest.awayConqueredCount} away grounds conquered, Current Nemesis: ${nemesisText}, Streaks: ${conquest.longestUnbeatenStreak} unbeaten / ${conquest.longestWinlessStreak} winless.`;
}

export function formatSeasonRecapForAnalyst(report: SeasonRecapReport): string {
  if (!report.hasData) {
    return 'SEASON RECAP & AWARDS: No competitive matches logged yet.';
  }
  const sections: string[] = [`SEASON RECAP & AWARDS (${report.headline}):`];
  if (report.statsPending) {
    sections.push(
      'SEASON STATS PENDING (Fast Sync): Season match records, appearances, minutes, and player grades await a Full Sync.',
    );
  }
  if (report.awards.length > 0) {
    sections.push(
      ...report.awards.map(
        (a) =>
          `- ${a.title}: ${a.winnerName}${a.position ? ` (${a.position})` : ''} — ${a.statHighlight}`,
      ),
    );
  }

  const comparison = report.formationComparison;
  if (comparison && comparison.rankings.length > 0) {
    const top = comparison.rankings[0];
    const active = comparison.rankings.find((r) => r.isActiveTactic);
    const deltaLabel =
      top.formation === comparison.activeFormation
        ? 'matches active tactic'
        : `${top.deltaVsActive >= 0 ? '+' : ''}${top.deltaVsActive} pts vs active ${comparison.activeFormation}`;
    sections.push(
      `BEST XI FORMATION COMPARISON (${comparison.rankings.length} presets): Optimal ${top.formation} (${top.totalScore} pts, ${deltaLabel})${active ? `; Active ${active.formation} (${active.totalScore} pts)` : ''}.`,
    );
  }

  const squadGrades = report.squadGrades ?? [];
  if (squadGrades.length > 0) {
    const topGraded = squadGrades
      .slice(0, 5)
      .map(
        (p) =>
          `${p.name} (${p.position}, ${p.grade} ${p.score}/100, ${p.rating !== null ? p.rating.toFixed(2) : '--'} avg, ${p.goals}G/${p.assists}A)`,
      )
      .join('; ');
    sections.push(`SQUAD GRADES (${squadGrades.length} players, top 5): ${topGraded}.`);
  }

  const loanedOutGrades = report.loanedOutGrades ?? [];
  if (loanedOutGrades.length > 0) {
    const topLoanees = loanedOutGrades
      .slice(0, 4)
      .map(
        (l) =>
          `${l.name} (${l.position} at ${l.loanClub ?? 'Loan Club'}, ${l.grade} ${l.score}/100, ${l.rating !== null ? l.rating.toFixed(2) : '--'} avg, ${formatPlayedMinutes(l.minutes)})`,
      )
      .join('; ');
    sections.push(`LOANED-OUT PERFORMERS (${loanedOutGrades.length}): ${topLoanees}.`);
  }

  const mgr = report.managerReportCard;
  if (mgr && mgr.overallScore !== null && mgr.overallGrade !== null) {
    const subjectParts = mgr.subjects
      .filter((s) => s.available && s.score !== null && s.grade !== null)
      .map((s) => `${s.label} ${s.grade} (${s.score})`)
      .join(', ');
    sections.push(
      `MANAGER REPORT CARD: Overall ${mgr.overallGrade} (${mgr.overallScore}/100) · Archetype: ${mgr.fingerprint.archetype}${subjectParts ? ` — ${subjectParts}` : ''}.`,
    );
  }

  const conquestLine = formatConquestSummaryLine(report.conquestSummary);
  if (conquestLine) {
    sections.push(`OPPONENT CONQUEST & NEMESIS: ${conquestLine}`);
  }

  return sections.join('\n');
}

export function buildSeasonRecapPrompt(report: SeasonRecapReport): string {
  const awardsText = report.awards
    .map(
      (a) =>
        `${a.title}: ${a.winnerName}${a.position ? ` (${a.position})` : ''} (${a.statHighlight})`,
    )
    .join('; ');
  const parts: string[] = [
    `Write a sharp, magazine-style FM27 Season Review for ${report.clubName} as of ${report.saveDate}.`,
    `Headline: ${report.headline}`,
  ];
  if (report.statsPending) {
    parts.push(
      'Note: This save was loaded with Fast Sync, so competitive match records and player season grades await a Full Sync.',
    );
  }
  if (awardsText) {
    parts.push(`Awards: ${awardsText}.`);
  }
  const comparison = report.formationComparison;
  if (comparison && comparison.rankings.length > 0) {
    const top = comparison.rankings[0];
    parts.push(
      `Best XI Formation Leader: ${top.formation} (${top.totalScore} pts vs active ${comparison.activeFormation} ${top.deltaVsActive >= 0 ? '+' : ''}${top.deltaVsActive} pts).`,
    );
  }
  const squadGrades = report.squadGrades ?? [];
  if (squadGrades.length > 0) {
    const top3 = squadGrades
      .slice(0, 3)
      .map((p) => `${p.name} [${p.grade} ${p.score}]`)
      .join(', ');
    parts.push(`Top Graded Squad Players (${squadGrades.length} total): ${top3}.`);
  }
  const loanedOutGrades = report.loanedOutGrades ?? [];
  if (loanedOutGrades.length > 0) {
    const topLoanee = loanedOutGrades[0];
    parts.push(
      `Loaned-Out Standout (${loanedOutGrades.length} away): ${topLoanee.name} at ${topLoanee.loanClub ?? 'Loan Club'} [${topLoanee.grade} ${topLoanee.score}].`,
    );
  }
  const mgr = report.managerReportCard;
  if (mgr && mgr.overallScore !== null && mgr.overallGrade !== null) {
    parts.push(
      `Manager Report Card: ${mgr.overallGrade} (${mgr.overallScore}/100), Style Archetype: ${mgr.fingerprint.archetype}${mgr.strongest ? `, Strongest: ${mgr.strongest.label} (${mgr.strongest.score})` : ''}${mgr.weakest ? `, Weakest: ${mgr.weakest.label} (${mgr.weakest.score})` : ''}.`,
    );
  }
  const conquestLine = formatConquestSummaryLine(report.conquestSummary);
  if (conquestLine) {
    parts.push(`Opponent Conquest & Nemesis: ${conquestLine}`);
  }
  parts.push(
    'Give me: (1) The Story of the Season so far, (2) Standout Performers & Why They Fit Our System, (3) One Tactical or Recruitment Priority for the Next Window.',
  );
  return parts.join(' ');
}
