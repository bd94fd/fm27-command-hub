/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic client-side Poisson goal model, 4,000-run seeded Monte Carlo
 * domestic league table simulator, and matchday trajectory series builder (R603).
 *
 * Strictly read-only with zero raw CA/PA values: all ratings are derived solely
 * from visible match results, goals, and league standings.
 */

import type {
  CompetitionRegistrationRules,
  DivisionFixture,
  LeagueTableRow,
  UpcomingFixtureRecord,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import { resolveStandingsZone, type StandingsZone } from './standingsZone';
import { formatOrdinal } from './formatting';
import { isValidPlayedFixture, type ValidPlayedFixture } from './playedFixtureGuard';
import { clampFinite, normalizeNameKey as normalizeName } from './valueGuards';

export { formatOrdinal };

const MAX_POISSON_GOALS = 8;
const DEFAULT_ITERATIONS = 4000;
const PRIOR_MATCHES = 3;

export interface ClubGoalStrength {
  readonly clubUid: number;
  readonly attack: number;
  readonly defense: number;
  readonly played: number;
}

export interface LeagueGoalModel {
  readonly clubs: ReadonlyMap<number, ClubGoalStrength>;
  readonly avgHomeGoals: number;
  readonly avgAwayGoals: number;
  readonly homeAdvantage: number;
  readonly source: 'fixtures' | 'table_fallback';
}

export interface PoissonScoreline {
  readonly homeGoals: number;
  readonly awayGoals: number;
  readonly managedGoals: number;
  readonly opponentGoals: number;
  readonly label: string;
  readonly probability: number;
  readonly probabilityPct: number;
}

export interface PoissonMatchOdds {
  readonly managedClubName: string;
  readonly opponentName: string;
  readonly competitionName: string;
  readonly isHome: boolean;
  readonly winPct: number;
  readonly drawPct: number;
  readonly lossPct: number;
  readonly managedXg: number;
  readonly opponentXg: number;
  readonly homeXg: number;
  readonly awayXg: number;
  readonly topScorelines: readonly PoissonScoreline[];
  readonly source: 'fixtures' | 'table_fallback';
}

export interface ProjectionZoneConfig {
  readonly topZoneLabel: string;
  readonly topZonePlaces: number;
  readonly hasPromotionPlaces: boolean;
  readonly hasPlayoffs: boolean;
  readonly playoffStart: number;
  readonly playoffEnd: number;
  readonly relegationStart: number;
  readonly relegationPlaces: number;
  readonly totalTeams: number;
}

export interface ProjectedClubRow {
  readonly clubUid: number;
  readonly clubName: string;
  readonly currentPosition: number;
  readonly played: number;
  readonly currentPoints: number;
  readonly currentGd: number;
  readonly projectedPoints: number;
  readonly p10Position: number;
  readonly p90Position: number;
  readonly finishRangeLabel: string;
  readonly titlePct: number;
  readonly topZonePct: number;
  readonly playoffPct: number;
  readonly relegationPct: number;
  readonly isManagedClub: boolean;
  readonly isNextOpponent: boolean;
  readonly zone: StandingsZone;
}

export interface LeagueProjectionResult {
  readonly hasFullSchedule: boolean;
  readonly iterations: number;
  readonly remainingFixturesCount: number;
  readonly playedFixturesCount: number;
  readonly malformedPlayedFixturesCount?: number;
  readonly seedKey: string;
  readonly zoneConfig: ProjectionZoneConfig;
  readonly rows: readonly ProjectedClubRow[];
}

export interface TrajectoryPoint {
  readonly matchday: number;
  readonly points: number;
  readonly position: number;
}

export interface TrajectoryClubSeries {
  readonly clubUid: number;
  readonly clubName: string;
  readonly currentPoints: number;
  readonly currentPosition: number;
  readonly projectedPoints: number | null;
  readonly isManagedClub: boolean;
  readonly isNextOpponent: boolean;
  readonly points: readonly TrajectoryPoint[];
}

export interface SeasonTrajectoryResult {
  readonly hasFullSchedule: boolean;
  readonly currentMatchday: number;
  readonly totalMatchdays: number;
  readonly totalTeams: number;
  readonly series: readonly TrajectoryClubSeries[];
}

export interface StandingsRaceClubEntry {
  readonly clubUid: number;
  readonly clubName: string;
  readonly rank: number;
  readonly points: number;
  readonly goalDifference: number;
  readonly rankDelta5: number;
  readonly zone: StandingsZone;
  readonly isManagedClub: boolean;
  readonly isNextOpponent: boolean;
}

export interface StandingsRaceZoneCutline {
  readonly afterRank: number;
  readonly zone: 'promotion' | 'playoff' | 'relegation';
  readonly label: string;
}

export interface StandingsRaceFrame {
  readonly matchday: number;
  readonly leaderPoints: number;
  readonly entries: readonly StandingsRaceClubEntry[];
}

export interface StandingsRaceResult {
  readonly hasFullSchedule: boolean;
  readonly currentMatchday: number;
  readonly totalMatchdays: number;
  readonly totalTeams: number;
  readonly managedClubUid: number | null;
  readonly nextOpponentUid: number | null;
  readonly nextOpponentName: string | null;
  readonly cutlines: readonly StandingsRaceZoneCutline[];
  readonly frames: readonly StandingsRaceFrame[];
}

export const ELO_BASE_RATING = 1500;
export const ELO_HOME_ADVANTAGE = 60;
export const ELO_K_FACTOR = 24;
export const ELO_MIN_MATCHES = 5;

export interface EloTrajectoryPoint {
  readonly matchday: number;
  readonly rating: number;
  readonly rawRating: number;
  readonly delta: number;
}

export interface EloClubSeries {
  readonly clubUid: number;
  readonly clubName: string;
  readonly currentRating: number;
  readonly currentDelta: number;
  readonly playedCount: number;
  readonly isManagedClub: boolean;
  readonly isNextOpponent: boolean;
  readonly points: readonly EloTrajectoryPoint[];
}

export interface LeagueEloSeriesResult {
  readonly hasFullSchedule: boolean;
  readonly hasEnoughMatches: boolean;
  readonly managedPlayedCount: number;
  readonly minMatchesRequired: number;
  readonly currentMatchday: number;
  readonly totalMatchdays: number;
  readonly totalTeams: number;
  readonly minRating: number;
  readonly maxRating: number;
  readonly series: readonly EloClubSeries[];
}

function resolveRowUid(row: LeagueTableRow, index: number): number {
  return typeof row.clubUid === 'number' && Number.isFinite(row.clubUid) && row.clubUid > 0
    ? row.clubUid
    : -(index + 1);
}

/** Deterministic FNV-1a 32-bit hash for PRNG seeding. */
function hashSeedKey(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Computes normalized Poisson probabilities P(X = k) for k = 0..MAX_POISSON_GOALS. */
function buildPoissonPmf(lambda: number): Float64Array {
  const pmf = new Float64Array(MAX_POISSON_GOALS + 1);
  const safeLambda = clampFinite(lambda, 0.05, 6.0);
  let prob = Math.exp(-safeLambda);
  let sum = 0;
  for (let k = 0; k <= MAX_POISSON_GOALS; k += 1) {
    if (k > 0) {
      prob = (prob * safeLambda) / k;
    }
    pmf[k] = prob;
    sum += prob;
  }
  if (sum > 0) {
    const inv = 1 / sum;
    for (let k = 0; k <= MAX_POISSON_GOALS; k += 1) {
      pmf[k] *= inv;
    }
  } else {
    pmf[0] = 1;
  }
  return pmf;
}

function buildPoissonCdf(lambda: number): Float64Array {
  const pmf = buildPoissonPmf(lambda);
  const cdf = new Float64Array(MAX_POISSON_GOALS + 1);
  let acc = 0;
  for (let k = 0; k <= MAX_POISSON_GOALS; k += 1) {
    acc += pmf[k];
    cdf[k] = acc;
  }
  cdf[MAX_POISSON_GOALS] = 1;
  return cdf;
}

/** Largest-remainder rounding so three probabilities always sum to exactly 100. */
function roundPercentagesTo100(p1: number, p2: number, p3: number): [number, number, number] {
  const raw = [p1 * 100, p2 * 100, p3 * 100];
  const floors = raw.map((v) => Math.floor(v));
  let remainder = 100 - (floors[0] + floors[1] + floors[2]);
  const order = [0, 1, 2].sort((a, b) => raw[b] - floors[b] - (raw[a] - floors[a]));
  for (let i = 0; i < remainder; i += 1) {
    floors[order[i % 3]] += 1;
  }
  return [floors[0], floors[1], floors[2]];
}

/**
 * Fits a regularized Poisson attack/defense goal model from played domestic fixtures,
 * falling back to league table goal averages when match logs are incomplete.
 */
export function fitGoalModel(
  rows: readonly LeagueTableRow[],
  fixtures?: readonly DivisionFixture[] | null,
): LeagueGoalModel {
  const clubs = new Map<number, ClubGoalStrength>();
  const validUids = new Set<number>();
  for (let i = 0; i < rows.length; i += 1) {
    validUids.add(resolveRowUid(rows[i], i));
  }

  const playedFixtures = (fixtures ?? []).filter(
    (fx): fx is ValidPlayedFixture =>
      isValidPlayedFixture(fx) && validUids.has(fx.homeClubUid) && validUids.has(fx.awayClubUid),
  );

  const minPlayedForFixtureFit = Math.max(4, Math.floor(rows.length / 2));

  if (playedFixtures.length >= minPlayedForFixtureFit) {
    let totalHomeGoals = 0;
    let totalAwayGoals = 0;
    const matchCount = new Map<number, number>();
    for (const fx of playedFixtures) {
      totalHomeGoals += fx.homeGoals;
      totalAwayGoals += fx.awayGoals;
      matchCount.set(fx.homeClubUid, (matchCount.get(fx.homeClubUid) ?? 0) + 1);
      matchCount.set(fx.awayClubUid, (matchCount.get(fx.awayClubUid) ?? 0) + 1);
    }
    const avgHomeGoals = clampFinite(totalHomeGoals / playedFixtures.length, 0.6, 2.8);
    const avgAwayGoals = clampFinite(totalAwayGoals / playedFixtures.length, 0.45, 2.4);
    const homeAdvantage = clampFinite(avgHomeGoals / avgAwayGoals, 0.85, 1.6);

    const attack = new Map<number, number>();
    const defense = new Map<number, number>();
    for (const uid of validUids) {
      attack.set(uid, 1);
      defense.set(uid, 1);
    }

    // Iterative proportional fitting with shrinkage toward 1.0
    for (let iter = 0; iter < 6; iter += 1) {
      const scored = new Map<number, number>();
      const expectedScored = new Map<number, number>();
      const conceded = new Map<number, number>();
      const expectedConceded = new Map<number, number>();

      for (const fx of playedFixtures) {
        const hUid = fx.homeClubUid;
        const aUid = fx.awayClubUid;
        const hAtt = attack.get(hUid) ?? 1;
        const hDef = defense.get(hUid) ?? 1;
        const aAtt = attack.get(aUid) ?? 1;
        const aDef = defense.get(aUid) ?? 1;

        scored.set(hUid, (scored.get(hUid) ?? 0) + fx.homeGoals!);
        expectedScored.set(hUid, (expectedScored.get(hUid) ?? 0) + avgHomeGoals * aDef);
        conceded.set(hUid, (conceded.get(hUid) ?? 0) + fx.awayGoals!);
        expectedConceded.set(hUid, (expectedConceded.get(hUid) ?? 0) + avgAwayGoals * aAtt);

        scored.set(aUid, (scored.get(aUid) ?? 0) + fx.awayGoals!);
        expectedScored.set(aUid, (expectedScored.get(aUid) ?? 0) + avgAwayGoals * hDef);
        conceded.set(aUid, (conceded.get(aUid) ?? 0) + fx.homeGoals!);
        expectedConceded.set(aUid, (expectedConceded.get(aUid) ?? 0) + avgHomeGoals * hAtt);
      }

      const priorGoals = PRIOR_MATCHES * ((avgHomeGoals + avgAwayGoals) / 2);
      let attSum = 0;
      let defSum = 0;
      for (const uid of validUids) {
        const nextAtt = clampFinite(
          ((scored.get(uid) ?? 0) + priorGoals) / ((expectedScored.get(uid) ?? 0) + priorGoals),
          0.4,
          2.2,
        );
        const nextDef = clampFinite(
          ((conceded.get(uid) ?? 0) + priorGoals) / ((expectedConceded.get(uid) ?? 0) + priorGoals),
          0.4,
          2.2,
        );
        attack.set(uid, nextAtt);
        defense.set(uid, nextDef);
        attSum += nextAtt;
        defSum += nextDef;
      }

      // Re-center mean attack & defense to 1.0
      if (validUids.size > 0) {
        const attMean = attSum / validUids.size;
        const defMean = defSum / validUids.size;
        for (const uid of validUids) {
          attack.set(uid, clampFinite((attack.get(uid) ?? 1) / attMean, 0.4, 2.2));
          defense.set(uid, clampFinite((defense.get(uid) ?? 1) / defMean, 0.4, 2.2));
        }
      }
    }

    for (const uid of validUids) {
      clubs.set(uid, {
        clubUid: uid,
        attack: attack.get(uid) ?? 1,
        defense: defense.get(uid) ?? 1,
        played: matchCount.get(uid) ?? 0,
      });
    }

    return {
      clubs,
      avgHomeGoals,
      avgAwayGoals,
      homeAdvantage,
      source: 'fixtures',
    };
  }

  // Fallback: calibrate directly from visible league table goal rates
  let totalGoalsFor = 0;
  let totalPlayed = 0;
  for (const row of rows) {
    if (row.played > 0) {
      totalGoalsFor += Math.max(0, row.goalsFor);
      totalPlayed += row.played;
    }
  }
  const avgGoalsPerTeamMatch =
    totalPlayed > 0 ? clampFinite(totalGoalsFor / totalPlayed, 0.7, 2.4) : 1.3;
  const homeAdvantage = 1.15;
  const avgHomeGoals = clampFinite(avgGoalsPerTeamMatch * 1.07, 0.7, 2.6);
  const avgAwayGoals = clampFinite(avgGoalsPerTeamMatch * 0.93, 0.55, 2.2);

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const uid = resolveRowUid(row, i);
    const played = Math.max(0, row.played);
    const gf = Math.max(0, row.goalsFor);
    const ga = Math.max(0, row.goalsAgainst);
    const att = clampFinite(
      (gf + PRIOR_MATCHES * avgGoalsPerTeamMatch) /
        ((played + PRIOR_MATCHES) * avgGoalsPerTeamMatch),
      0.45,
      2.0,
    );
    const def = clampFinite(
      (ga + PRIOR_MATCHES * avgGoalsPerTeamMatch) /
        ((played + PRIOR_MATCHES) * avgGoalsPerTeamMatch),
      0.45,
      2.0,
    );
    clubs.set(uid, { clubUid: uid, attack: att, defense: def, played });
  }

  return {
    clubs,
    avgHomeGoals,
    avgAwayGoals,
    homeAdvantage,
    source: 'table_fallback',
  };
}

/** Computes expected goals (lambda) for a home vs away matchup. */
export function computeFixtureLambdas(
  model: LeagueGoalModel,
  homeClubUid: number,
  awayClubUid: number,
): { homeLambda: number; awayLambda: number } {
  const home = model.clubs.get(homeClubUid);
  const away = model.clubs.get(awayClubUid);
  const homeLambda = clampFinite(
    model.avgHomeGoals * (home?.attack ?? 1) * (away?.defense ?? 1),
    0.15,
    4.5,
  );
  const awayLambda = clampFinite(
    model.avgAwayGoals * (away?.attack ?? 1) * (home?.defense ?? 1),
    0.15,
    4.5,
  );
  return { homeLambda, awayLambda };
}

/** Computes exact Poisson W/D/L probabilities and top 3 scorelines from two lambdas. */
export function computePoissonOutcome(params: {
  homeLambda: number;
  awayLambda: number;
  isManagedHome: boolean;
  managedClubName: string;
  opponentName: string;
  competitionName: string;
  source: 'fixtures' | 'table_fallback';
}): PoissonMatchOdds {
  const {
    homeLambda,
    awayLambda,
    isManagedHome,
    managedClubName,
    opponentName,
    competitionName,
    source,
  } = params;
  const homePmf = buildPoissonPmf(homeLambda);
  const awayPmf = buildPoissonPmf(awayLambda);

  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  const scorelines: PoissonScoreline[] = [];

  for (let h = 0; h <= MAX_POISSON_GOALS; h += 1) {
    for (let a = 0; a <= MAX_POISSON_GOALS; a += 1) {
      const p = homePmf[h] * awayPmf[a];
      if (h > a) homeWin += p;
      else if (h === a) draw += p;
      else awayWin += p;

      const managedGoals = isManagedHome ? h : a;
      const opponentGoals = isManagedHome ? a : h;
      scorelines.push({
        homeGoals: h,
        awayGoals: a,
        managedGoals,
        opponentGoals,
        label: `${managedGoals}-${opponentGoals}`,
        probability: p,
        probabilityPct: Math.round(p * 100),
      });
    }
  }

  const winProb = isManagedHome ? homeWin : awayWin;
  const lossProb = isManagedHome ? awayWin : homeWin;
  const [winPct, drawPct, lossPct] = roundPercentagesTo100(winProb, draw, lossProb);

  scorelines.sort((a, b) => b.probability - a.probability);
  const topScorelines = scorelines.slice(0, 3);

  const homeXg = Number(homeLambda.toFixed(2));
  const awayXg = Number(awayLambda.toFixed(2));

  return {
    managedClubName,
    opponentName,
    competitionName,
    isHome: isManagedHome,
    winPct,
    drawPct,
    lossPct,
    managedXg: isManagedHome ? homeXg : awayXg,
    opponentXg: isManagedHome ? awayXg : homeXg,
    homeXg,
    awayXg,
    topScorelines,
    source,
  };
}

function findClubRowIndex(
  rows: readonly LeagueTableRow[],
  clubUid: number | null | undefined,
  clubName: string | null | undefined,
): number {
  if (typeof clubUid === 'number' && Number.isFinite(clubUid) && clubUid > 0) {
    const byUid = rows.findIndex((r) => r.clubUid === clubUid);
    if (byUid >= 0) return byUid;
  }
  const target = normalizeName(clubName);
  if (!target) return -1;
  const exact = rows.findIndex((r) => normalizeName(r.clubName) === target);
  if (exact >= 0) return exact;
  return rows.findIndex((r) => {
    const rowNorm = normalizeName(r.clubName);
    if (!rowNorm) return false;
    return rowNorm.includes(target) || target.includes(rowNorm);
  });
}

/**
 * Computes pre-match Poisson W/D/L odds, expected goals, and top 3 scorelines
 * for the managed club's next domestic league fixture.
 */
export function computeNextMatchPoissonOdds(params: {
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  upcomingFixtures: readonly UpcomingFixtureRecord[] | null | undefined;
  clubName?: string | null;
  clubUid?: number | null;
}): PoissonMatchOdds | null {
  const { leagueStanding, upcomingFixtures, clubName, clubUid } = params;
  const nextFixture = upcomingFixtures?.[0];
  const rows = leagueStanding?.rows;
  if (!nextFixture || !rows || rows.length < 2) return null;

  // Verify next fixture is a domestic league match (not a cup/European tie unless opponent is in table and comp matches)
  const leagueCompId = leagueStanding.competitionId ?? null;
  const fxCompId = nextFixture.competitionId ?? null;
  const leagueCompNorm = normalizeName(leagueStanding.competitionName);
  const fxCompNorm = normalizeName(nextFixture.competition);

  if (
    leagueCompId !== null &&
    fxCompId !== null &&
    leagueCompId > 0 &&
    fxCompId > 0 &&
    leagueCompId !== fxCompId
  ) {
    return null;
  }
  if (
    leagueCompNorm &&
    fxCompNorm &&
    leagueCompNorm !== fxCompNorm &&
    !fxCompNorm.includes(leagueCompNorm) &&
    !leagueCompNorm.includes(fxCompNorm) &&
    /(cup|trophy|shield|champions|europa|conference|friendly)/i.test(fxCompNorm)
  ) {
    return null;
  }

  const oppIdx = findClubRowIndex(rows, nextFixture.opponentClubUid ?? null, nextFixture.opponent);
  if (oppIdx < 0) return null;

  let myIdx = findClubRowIndex(rows, clubUid, clubName);
  if (myIdx < 0 && typeof leagueStanding.position === 'number') {
    myIdx = rows.findIndex((r) => r.position === leagueStanding.position);
  }
  if (myIdx < 0 || myIdx === oppIdx) return null;

  const myRow = rows[myIdx];
  const oppRow = rows[oppIdx];
  const myUid = resolveRowUid(myRow, myIdx);
  const oppUid = resolveRowUid(oppRow, oppIdx);
  const isManagedHome = nextFixture.venue !== 'A';

  const model = fitGoalModel(rows, leagueStanding.fixtures);
  const { homeLambda, awayLambda } = computeFixtureLambdas(
    model,
    isManagedHome ? myUid : oppUid,
    isManagedHome ? oppUid : myUid,
  );

  return computePoissonOutcome({
    homeLambda,
    awayLambda,
    isManagedHome,
    managedClubName: myRow.clubName,
    opponentName: oppRow.clubName,
    competitionName: leagueStanding.competitionName || nextFixture.competition || 'Domestic League',
    source: model.source,
  });
}

/** Resolves table projection zone thresholds aligned to competitionRules. */
export function resolveProjectionZoneConfig(
  totalTeams: number,
  competitionRules?: CompetitionRegistrationRules | null,
): ProjectionZoneConfig {
  const safeTeams = Math.max(0, totalTeams);
  const rawPromo =
    typeof competitionRules?.promotionPlaces === 'number' && competitionRules.promotionPlaces > 0
      ? Math.min(safeTeams, competitionRules.promotionPlaces)
      : 0;
  const hasPromotionPlaces = rawPromo > 0;
  const topZonePlaces = hasPromotionPlaces
    ? rawPromo
    : safeTeams >= 12
      ? 4
      : Math.min(2, safeTeams);
  const topZoneLabel = hasPromotionPlaces ? 'Promo %' : safeTeams >= 12 ? 'Top 4 %' : 'Top 2 %';

  const playoffAnchor = topZonePlaces;
  const playoffPlaces =
    typeof competitionRules?.playoffPlaces === 'number' &&
    Number.isFinite(competitionRules.playoffPlaces) &&
    competitionRules.playoffPlaces > 0
      ? Math.min(Math.max(0, safeTeams - playoffAnchor), Math.trunc(competitionRules.playoffPlaces))
      : 0;
  const hasPlayoffs = playoffPlaces > 0;
  const playoffStart = playoffAnchor + 1;
  const playoffEnd = playoffAnchor + playoffPlaces;

  const hasExplicitRelegation =
    typeof competitionRules?.relegationPlaces === 'number' &&
    Number.isFinite(competitionRules.relegationPlaces) &&
    competitionRules.relegationPlaces >= 0;
  const rawReleg = hasExplicitRelegation
    ? Math.min(safeTeams, Math.trunc(competitionRules.relegationPlaces!))
    : safeTeams >= 12
      ? 3
      : Math.min(2, Math.floor(safeTeams / 4));
  const relegationStart = rawReleg > 0 ? Math.max(1, safeTeams - rawReleg + 1) : safeTeams + 1;

  return {
    topZoneLabel,
    topZonePlaces,
    hasPromotionPlaces,
    hasPlayoffs,
    playoffStart,
    playoffEnd,
    relegationStart,
    relegationPlaces: rawReleg,
    totalTeams: safeTeams,
  };
}

function classifyProjectedZone(position: number, zoneConfig: ProjectionZoneConfig): StandingsZone {
  if (zoneConfig.topZonePlaces > 0 && position <= zoneConfig.topZonePlaces) return 'promotion';
  if (
    zoneConfig.hasPlayoffs &&
    position >= zoneConfig.playoffStart &&
    position <= zoneConfig.playoffEnd
  ) {
    return 'playoff';
  }
  if (zoneConfig.relegationPlaces > 0 && position >= zoneConfig.relegationStart) {
    return 'relegation';
  }
  return 'none';
}

const PROJECTION_CACHE_MAX_ENTRIES = 4;
const DEFAULT_ASYNC_SLICE_ITERATIONS = 500;

export interface SimulateLeagueProjectionsParams {
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  competitionRules?: CompetitionRegistrationRules | null;
  clubName?: string | null;
  clubUid?: number | null;
  nextOpponentName?: string | null;
  saveDate?: string | null;
  iterations?: number;
}

export interface SimulateLeagueProjectionsAsyncParams extends SimulateLeagueProjectionsParams {
  signal?: AbortSignal;
  sliceSize?: number;
  onProgress?: (
    preview: LeagueProjectionResult,
    completedIterations: number,
    totalIterations: number,
  ) => void;
}

interface RefCacheEntry {
  readonly rowsRef: LeagueTableRow[] | undefined;
  readonly fixturesRef: DivisionFixture[] | undefined;
  readonly rulesRef: CompetitionRegistrationRules | null;
  readonly cacheKey: string;
  readonly result: LeagueProjectionResult;
}

const projectionResultCache = new Map<string, LeagueProjectionResult>();
const projectionRefCache = new WeakMap<
  NonNullable<DecodedFmSavePayload['leagueStanding']>,
  Map<string, RefCacheEntry>
>();

function buildRefScalarKey(
  clubName: string | null,
  clubUid: number | null,
  nextOpponentName: string | null,
  saveDate: string | null,
  runCount: number,
  competitionRules: CompetitionRegistrationRules | null,
): string {
  const rulesSig = competitionRules
    ? `${competitionRules.promotionPlaces ?? ''}:${competitionRules.playoffPlaces ?? ''}:${competitionRules.relegationPlaces ?? ''}:${competitionRules.fixturesPerClub ?? ''}`
    : '';
  return `${clubName ?? ''}|${clubUid ?? ''}|${nextOpponentName ?? ''}|${saveDate ?? ''}|${runCount}|${rulesSig}`;
}

function readRefCachedProjection(
  leagueStanding: NonNullable<DecodedFmSavePayload['leagueStanding']>,
  scalarKey: string,
  competitionRules: CompetitionRegistrationRules | null,
): LeagueProjectionResult | undefined {
  const map = projectionRefCache.get(leagueStanding);
  if (!map) return undefined;
  const entry = map.get(scalarKey);
  if (
    !entry ||
    entry.rowsRef !== leagueStanding.rows ||
    entry.fixturesRef !== leagueStanding.fixtures ||
    entry.rulesRef !== competitionRules
  ) {
    return undefined;
  }
  map.delete(scalarKey);
  map.set(scalarKey, entry);
  // Keep string LRU recency synchronized with WeakMap hits
  readCachedProjection(entry.cacheKey);
  return entry.result;
}

function lruSet<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > PROJECTION_CACHE_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function writeRefCachedProjection(
  leagueStanding: NonNullable<DecodedFmSavePayload['leagueStanding']>,
  scalarKey: string,
  competitionRules: CompetitionRegistrationRules | null,
  cacheKey: string,
  result: LeagueProjectionResult,
): void {
  let map = projectionRefCache.get(leagueStanding);
  if (!map) {
    map = new Map<string, RefCacheEntry>();
    projectionRefCache.set(leagueStanding, map);
  }
  lruSet(map, scalarKey, {
    rowsRef: leagueStanding.rows,
    fixturesRef: leagueStanding.fixtures,
    rulesRef: competitionRules,
    cacheKey,
    result,
  });
}

function readCachedProjection(key: string): LeagueProjectionResult | undefined {
  const cached = projectionResultCache.get(key);
  if (!cached) return undefined;
  projectionResultCache.delete(key);
  projectionResultCache.set(key, cached);
  return cached;
}

function writeCachedProjection(key: string, result: LeagueProjectionResult): void {
  lruSet(projectionResultCache, key, result);
}

/**
 * Checks the WeakMap reference cache for a previously computed league projection
 * without building signature strings or running any simulation iterations (R825).
 */
export function getCachedLeagueProjections(
  params: SimulateLeagueProjectionsParams,
): LeagueProjectionResult | null {
  const {
    leagueStanding,
    competitionRules = null,
    clubName = null,
    clubUid = null,
    nextOpponentName = null,
    saveDate = null,
    iterations = DEFAULT_ITERATIONS,
  } = params;
  if (!leagueStanding) return null;
  const runCount = Math.max(1, Math.trunc(iterations));
  const scalarKey = buildRefScalarKey(
    clubName,
    clubUid,
    nextOpponentName,
    saveDate,
    runCount,
    competitionRules,
  );
  return readRefCachedProjection(leagueStanding, scalarKey, competitionRules) ?? null;
}

interface LeagueProjectionRunner {
  readonly fixtureCount: number;
  readonly runCount: number;
  readonly step: (sliceRuns: number) => number;
  readonly build: (completedRuns: number) => LeagueProjectionResult;
  readonly commit: (result: LeagueProjectionResult) => void;
}

type PreparedProjectionLookup =
  | { readonly kind: 'immediate'; readonly result: LeagueProjectionResult }
  | { readonly kind: 'ready'; readonly runner: LeagueProjectionRunner };

function samplePoissonCdfAt(u: number, cdfBuf: Float64Array, off: number): number {
  if (u <= cdfBuf[off]) return 0;
  if (u <= cdfBuf[off + 1]) return 1;
  if (u <= cdfBuf[off + 2]) return 2;
  for (let k = 3; k < MAX_POISSON_GOALS; k += 1) {
    if (u <= cdfBuf[off + k]) return k;
  }
  return MAX_POISSON_GOALS;
}

function emptyProjectionResult(
  iterations: number,
  zoneConfig: ProjectionZoneConfig,
  playedFixturesCount = 0,
  malformedPlayedFixturesCount = 0,
): PreparedProjectionLookup {
  return {
    kind: 'immediate',
    result: {
      hasFullSchedule: false,
      iterations,
      remainingFixturesCount: 0,
      playedFixturesCount,
      malformedPlayedFixturesCount,
      seedKey: '',
      zoneConfig,
      rows: [],
    },
  };
}

function prepareLeagueProjectionRunner(
  params: SimulateLeagueProjectionsParams,
): PreparedProjectionLookup {
  const {
    leagueStanding,
    competitionRules = null,
    clubName = null,
    clubUid = null,
    nextOpponentName = null,
    saveDate = null,
    iterations = DEFAULT_ITERATIONS,
  } = params;

  const runCount = Math.max(1, Math.trunc(iterations));
  const refScalarKey = leagueStanding
    ? buildRefScalarKey(clubName, clubUid, nextOpponentName, saveDate, runCount, competitionRules)
    : '';
  if (leagueStanding) {
    const refCached = readRefCachedProjection(leagueStanding, refScalarKey, competitionRules);
    if (refCached) return { kind: 'immediate', result: refCached };
  }

  const rows = leagueStanding?.rows ?? [];
  const totalTeams = rows.length;
  const zoneConfig = resolveProjectionZoneConfig(totalTeams, competitionRules);
  const fixtures = leagueStanding?.fixtures ?? [];
  if (!leagueStanding || totalTeams < 2 || fixtures.length === 0) {
    return emptyProjectionResult(iterations, zoneConfig);
  }

  const uidToIndex = new Map<number, number>();
  const resolvedUids = new Float64Array(totalTeams);
  for (let i = 0; i < totalTeams; i += 1) {
    const uid = resolveRowUid(rows[i], i);
    resolvedUids[i] = uid;
    uidToIndex.set(uid, i);
  }

  const playedFixtures: DivisionFixture[] = [];
  const playedByClub = new Int32Array(totalTeams);
  let malformedPlayedFixturesCount = 0;
  const remainingIndices: Array<{ homeIdx: number; awayIdx: number }> = [];
  for (const fx of fixtures) {
    const hIdx = uidToIndex.get(fx.homeClubUid);
    const aIdx = uidToIndex.get(fx.awayClubUid);
    if (hIdx === undefined || aIdx === undefined || hIdx === aIdx) continue;
    if (isValidPlayedFixture(fx)) {
      playedFixtures.push(fx);
      playedByClub[hIdx] += 1;
      playedByClub[aIdx] += 1;
    } else if (fx.played === false) {
      remainingIndices.push({ homeIdx: hIdx, awayIdx: aIdx });
    } else if (fx.played === true) {
      malformedPlayedFixturesCount += 1;
      playedByClub[hIdx] += 1;
      playedByClub[aIdx] += 1;
    }
  }

  if (remainingIndices.length === 0) {
    const expectedFixturesPerClub =
      typeof competitionRules?.fixturesPerClub === 'number' &&
      Number.isFinite(competitionRules.fixturesPerClub) &&
      competitionRules.fixturesPerClub > 0
        ? Math.trunc(competitionRules.fixturesPerClub)
        : (totalTeams - 1) * 2;
    const isCompletedSeason =
      playedFixtures.length + malformedPlayedFixturesCount > 0 &&
      rows.every(
        (row, idx) =>
          row.played >= expectedFixturesPerClub && playedByClub[idx] >= expectedFixturesPerClub,
      );
    if (!isCompletedSeason) {
      return emptyProjectionResult(
        iterations,
        zoneConfig,
        playedFixtures.length,
        malformedPlayedFixturesCount,
      );
    }
  }

  const tableSig = rows
    .map((r) => `${r.clubUid ?? r.position}:${r.played}:${r.points}:${r.goalDifference}`)
    .join('|');
  const seedKey = `${saveDate ?? 'nodate'}::${leagueStanding.competitionId ?? 0}::${totalTeams}::${remainingIndices.length}::${tableSig}`;
  const rowsExtraSig = rows.map((r) => `${r.clubName}:${r.goalsFor}`).join('|');
  const playedSig = playedFixtures
    .map((fx) => `${fx.homeClubUid}-${fx.awayClubUid}:${fx.homeGoals ?? ''}x${fx.awayGoals ?? ''}`)
    .join('|');
  const remainingSig = remainingIndices.map((fx) => `${fx.homeIdx}-${fx.awayIdx}`).join('|');
  const zoneSig = `${zoneConfig.topZonePlaces}:${zoneConfig.topZoneLabel}:${zoneConfig.hasPlayoffs ? 1 : 0}:${zoneConfig.playoffStart}:${zoneConfig.playoffEnd}:${zoneConfig.relegationPlaces}:${zoneConfig.relegationStart}`;
  const cacheKey = `${seedKey}||${zoneSig}||${clubName ?? ''}||${clubUid ?? ''}||${nextOpponentName ?? ''}||${runCount}||${rowsExtraSig}||${playedSig}||${remainingSig}||${malformedPlayedFixturesCount}`;

  const cached = readCachedProjection(cacheKey);
  if (cached) {
    writeRefCachedProjection(leagueStanding, refScalarKey, competitionRules, cacheKey, cached);
    return { kind: 'immediate', result: cached };
  }

  const model = fitGoalModel(rows, fixtures);
  const fixtureCount = remainingIndices.length;
  const homeIdxArr = new Int32Array(fixtureCount);
  const awayIdxArr = new Int32Array(fixtureCount);
  const homeCdfBuf = new Float64Array(fixtureCount * MAX_POISSON_GOALS);
  const awayCdfBuf = new Float64Array(fixtureCount * MAX_POISSON_GOALS);

  for (let f = 0, cdfOff = 0; f < fixtureCount; f += 1, cdfOff += MAX_POISSON_GOALS) {
    const { homeIdx, awayIdx } = remainingIndices[f];
    homeIdxArr[f] = homeIdx;
    awayIdxArr[f] = awayIdx;
    const { homeLambda, awayLambda } = computeFixtureLambdas(
      model,
      resolvedUids[homeIdx],
      resolvedUids[awayIdx],
    );
    const hCdf = buildPoissonCdf(homeLambda);
    const aCdf = buildPoissonCdf(awayLambda);
    for (let k = 0; k < MAX_POISSON_GOALS; k += 1) {
      homeCdfBuf[cdfOff + k] = hCdf[k];
      awayCdfBuf[cdfOff + k] = aCdf[k];
    }
  }

  const basePts = new Int32Array(totalTeams);
  const baseGd = new Int32Array(totalTeams);
  const baseGf = new Int32Array(totalTeams);
  const order = new Int32Array(totalTeams);
  for (let i = 0; i < totalTeams; i += 1) {
    basePts[i] = rows[i].points;
    baseGd[i] = rows[i].goalDifference;
    baseGf[i] = rows[i].goalsFor;
    order[i] = i;
  }

  const totalPointsAcc = new Float64Array(totalTeams);
  const finishCounts = new Uint32Array(totalTeams * totalTeams);
  const titleCounts = new Uint32Array(totalTeams);
  const topZoneCounts = new Uint32Array(totalTeams);
  const playoffCounts = new Uint32Array(totalTeams);
  const relegationCounts = new Uint32Array(totalTeams);
  const simPts = new Int32Array(totalTeams);
  const simGd = new Int32Array(totalTeams);
  const simGf = new Int32Array(totalTeams);
  const {
    topZonePlaces,
    hasPlayoffs,
    playoffStart,
    playoffEnd,
    relegationPlaces,
    relegationStart,
  } = zoneConfig;
  let rngState = hashSeedKey(seedKey) >>> 0;
  let completedRuns = 0;

  const step = (sliceRuns: number): number => {
    for (let run = 0; run < sliceRuns; run += 1) {
      simPts.set(basePts);
      simGd.set(baseGd);
      simGf.set(baseGf);

      for (let f = 0, cdfOff = 0; f < fixtureCount; f += 1, cdfOff += MAX_POISSON_GOALS) {
        rngState = (rngState + 0x6d2b79f5) | 0;
        let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        const hg = samplePoissonCdfAt(((t ^ (t >>> 14)) >>> 0) / 4294967296, homeCdfBuf, cdfOff);

        rngState = (rngState + 0x6d2b79f5) | 0;
        t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        const ag = samplePoissonCdfAt(((t ^ (t >>> 14)) >>> 0) / 4294967296, awayCdfBuf, cdfOff);

        const h = homeIdxArr[f];
        const a = awayIdxArr[f];
        simGf[h] += hg;
        simGf[a] += ag;
        simGd[h] += hg - ag;
        simGd[a] += ag - hg;
        if (hg > ag) simPts[h] += 3;
        else if (hg < ag) simPts[a] += 3;
        else {
          simPts[h] += 1;
          simPts[a] += 1;
        }
      }

      for (let i = 1; i < totalTeams; i += 1) {
        const key = order[i];
        const keyPts = simPts[key];
        const keyGd = simGd[key];
        const keyGf = simGf[key];
        const keyUid = resolvedUids[key];
        let j = i - 1;
        while (j >= 0) {
          const cur = order[j];
          const dp = simPts[cur] - keyPts;
          if (dp > 0) break;
          if (dp === 0) {
            const dgd = simGd[cur] - keyGd;
            if (dgd > 0) break;
            if (dgd === 0) {
              const dgf = simGf[cur] - keyGf;
              if (dgf > 0) break;
              if (dgf === 0 && resolvedUids[cur] <= keyUid) break;
            }
          }
          order[j + 1] = cur;
          j -= 1;
        }
        order[j + 1] = key;
      }

      for (let rank = 0; rank < totalTeams; rank += 1) {
        const clubIdx = order[rank];
        const pos = rank + 1;
        totalPointsAcc[clubIdx] += simPts[clubIdx];
        finishCounts[clubIdx * totalTeams + rank] += 1;
        if (pos === 1) titleCounts[clubIdx] += 1;
        if (topZonePlaces > 0 && pos <= topZonePlaces) topZoneCounts[clubIdx] += 1;
        if (hasPlayoffs && pos >= playoffStart && pos <= playoffEnd) playoffCounts[clubIdx] += 1;
        if (relegationPlaces > 0 && pos >= relegationStart) relegationCounts[clubIdx] += 1;
      }
    }
    completedRuns += sliceRuns;
    return completedRuns;
  };

  const build = (runs: number): LeagueProjectionResult => {
    const managedIdx = findClubRowIndex(rows, clubUid, clubName);
    const oppIdx = nextOpponentName ? findClubRowIndex(rows, null, nextOpponentName) : -1;
    const p10Target = Math.ceil(runs * 0.1);
    const p90Target = Math.ceil(runs * 0.9);

    const projectedRows: ProjectedClubRow[] = rows.map((row, idx) => {
      let cumulative = 0;
      let p10 = 1;
      let p90 = totalTeams;
      let foundP10 = false;
      const baseOffset = idx * totalTeams;
      for (let rank = 0; rank < totalTeams; rank += 1) {
        cumulative += finishCounts[baseOffset + rank];
        if (!foundP10 && cumulative >= p10Target) {
          p10 = rank + 1;
          foundP10 = true;
        }
        if (cumulative >= p90Target) {
          p90 = rank + 1;
          break;
        }
      }
      return {
        clubUid: resolvedUids[idx],
        clubName: row.clubName,
        currentPosition: row.position,
        played: row.played,
        currentPoints: row.points,
        currentGd: row.goalDifference,
        projectedPoints: Number((totalPointsAcc[idx] / runs).toFixed(1)),
        p10Position: p10,
        p90Position: p90,
        finishRangeLabel:
          p10 === p90 ? formatOrdinal(p10) : `${formatOrdinal(p10)}–${formatOrdinal(p90)}`,
        titlePct: Math.round((titleCounts[idx] / runs) * 100),
        topZonePct: Math.round((topZoneCounts[idx] / runs) * 100),
        playoffPct: Math.round((playoffCounts[idx] / runs) * 100),
        relegationPct: Math.round((relegationCounts[idx] / runs) * 100),
        isManagedClub: idx === managedIdx,
        isNextOpponent: idx === oppIdx && idx !== managedIdx,
        zone: 'none',
      };
    });

    const sortedProjectedRows = projectedRows
      .sort((a, b) =>
        b.projectedPoints !== a.projectedPoints
          ? b.projectedPoints - a.projectedPoints
          : a.currentPosition - b.currentPosition,
      )
      .map((row, idx) => ({ ...row, zone: classifyProjectedZone(idx + 1, zoneConfig) }));

    return {
      hasFullSchedule: true,
      iterations: runs,
      remainingFixturesCount: remainingIndices.length,
      playedFixturesCount: playedFixtures.length,
      malformedPlayedFixturesCount,
      seedKey,
      zoneConfig,
      rows: sortedProjectedRows,
    };
  };

  const commit = (result: LeagueProjectionResult): void => {
    writeCachedProjection(cacheKey, result);
    writeRefCachedProjection(leagueStanding, refScalarKey, competitionRules, cacheKey, result);
  };

  return { kind: 'ready', runner: { fixtureCount, runCount, step, build, commit } };
}

function yieldProjectionSlice(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Runs a deterministic 4,000-iteration seeded Monte Carlo simulation of all
 * remaining domestic league fixtures, returning projected points, 10th–90th
 * percentile finish bands, and zone probabilities.
 */
export function simulateLeagueProjections(
  params: SimulateLeagueProjectionsParams,
): LeagueProjectionResult {
  const prepared = prepareLeagueProjectionRunner(params);
  if (prepared.kind === 'immediate') return prepared.result;
  const { runner } = prepared;
  runner.step(runner.runCount);
  const result = runner.build(runner.runCount);
  runner.commit(result);
  return result;
}

/**
 * Cancellable, time-sliced async driver for Monte Carlo league projections (R825).
 * Runs iterations in 250–1,000 run slices, yielding between slices so the league
 * report panel stays responsive at 60 fps and optionally emits an early preview.
 */
export async function simulateLeagueProjectionsAsync(
  params: SimulateLeagueProjectionsAsyncParams,
): Promise<LeagueProjectionResult | null> {
  const { signal, sliceSize, onProgress } = params;
  if (signal?.aborted) return null;

  const prepared = prepareLeagueProjectionRunner(params);
  if (prepared.kind === 'immediate') return signal?.aborted ? null : prepared.result;

  const { runner } = prepared;
  const defaultSlice =
    runner.fixtureCount > 320
      ? Math.min(250, DEFAULT_ASYNC_SLICE_ITERATIONS)
      : DEFAULT_ASYNC_SLICE_ITERATIONS;
  const safeSliceSize = Math.max(100, Math.min(1000, Math.trunc(sliceSize ?? defaultSlice)));
  let completed = 0;
  let previewEmitted = false;

  while (completed < runner.runCount) {
    if (signal?.aborted) return null;
    completed = runner.step(Math.min(safeSliceSize, runner.runCount - completed));
    if (completed < runner.runCount) {
      if (!previewEmitted && onProgress && !signal?.aborted) {
        previewEmitted = true;
        onProgress(runner.build(completed), completed, runner.runCount);
      }
      await yieldProjectionSlice();
      if (signal?.aborted) return null;
    }
  }

  if (signal?.aborted) return null;
  const result = runner.build(runner.runCount);
  runner.commit(result);
  return result;
}

interface MatchdayStandingsHistory {
  readonly rows: readonly LeagueTableRow[];
  readonly totalTeams: number;
  readonly totalMatchdays: number;
  readonly currentMatchday: number;
  readonly resolvedUids: readonly number[];
  readonly uidToIndex: ReadonlyMap<number, number>;
  readonly playedFixtures: readonly ValidPlayedFixture[];
  readonly clubMatchPoints: ReadonlyArray<ReadonlyArray<{ pts: number; gd: number; gf: number }>>;
}

function computeMatchdayStandingsHistory(
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined,
  competitionRules: CompetitionRegistrationRules | null,
): MatchdayStandingsHistory | null {
  const rows = leagueStanding?.rows ?? [];
  const totalTeams = rows.length;
  const ruleFixturesPerClub =
    typeof competitionRules?.fixturesPerClub === 'number' &&
    Number.isFinite(competitionRules.fixturesPerClub) &&
    competitionRules.fixturesPerClub > 0
      ? Math.trunc(competitionRules.fixturesPerClub)
      : null;
  const fallbackMatchdays = totalTeams >= 2 ? (totalTeams - 1) * 2 : 0;
  let totalMatchdays = ruleFixturesPerClub ?? fallbackMatchdays;

  if (totalTeams < 2 || !leagueStanding?.fixtures?.length) {
    return null;
  }

  const uidToIndex = new Map<number, number>();
  const resolvedUids: number[] = [];
  for (let i = 0; i < totalTeams; i += 1) {
    const uid = resolveRowUid(rows[i], i);
    resolvedUids.push(uid);
    uidToIndex.set(uid, i);
  }

  if (ruleFixturesPerClub === null) {
    const scheduledByClub = new Int32Array(totalTeams);
    let maxScheduledPerClub = 0;
    for (const fx of leagueStanding.fixtures) {
      const hIdx = uidToIndex.get(fx.homeClubUid);
      const aIdx = uidToIndex.get(fx.awayClubUid);
      if (hIdx === undefined || aIdx === undefined || hIdx === aIdx) continue;
      scheduledByClub[hIdx] += 1;
      scheduledByClub[aIdx] += 1;
      if (scheduledByClub[hIdx] > maxScheduledPerClub) {
        maxScheduledPerClub = scheduledByClub[hIdx];
      }
      if (scheduledByClub[aIdx] > maxScheduledPerClub) {
        maxScheduledPerClub = scheduledByClub[aIdx];
      }
    }
    if (maxScheduledPerClub > 0) {
      totalMatchdays = maxScheduledPerClub;
    }
  }

  const playedFixtures = leagueStanding.fixtures
    .filter(
      (fx): fx is ValidPlayedFixture =>
        isValidPlayedFixture(fx) &&
        uidToIndex.has(fx.homeClubUid) &&
        uidToIndex.has(fx.awayClubUid),
    )
    .sort((a, b) => (a.dateIso ?? '9999-12-31').localeCompare(b.dateIso ?? '9999-12-31'));

  if (playedFixtures.length === 0) {
    return null;
  }

  // Record cumulative stats after each club's Nth played match
  const clubMatchPoints: Array<Array<{ pts: number; gd: number; gf: number }>> = Array.from(
    { length: totalTeams },
    () => [],
  );
  const runningPts = new Int32Array(totalTeams);
  const runningGd = new Int32Array(totalTeams);
  const runningGf = new Int32Array(totalTeams);

  for (const fx of playedFixtures) {
    const h = uidToIndex.get(fx.homeClubUid)!;
    const a = uidToIndex.get(fx.awayClubUid)!;
    const hg = fx.homeGoals;
    const ag = fx.awayGoals;
    runningGf[h] += hg;
    runningGf[a] += ag;
    runningGd[h] += hg - ag;
    runningGd[a] += ag - hg;
    if (hg > ag) runningPts[h] += 3;
    else if (hg < ag) runningPts[a] += 3;
    else {
      runningPts[h] += 1;
      runningPts[a] += 1;
    }
    clubMatchPoints[h].push({ pts: runningPts[h], gd: runningGd[h], gf: runningGf[h] });
    clubMatchPoints[a].push({ pts: runningPts[a], gd: runningGd[a], gf: runningGf[a] });
  }

  // Apply official points deductions/adjustments so cumulative points match row.points
  for (let i = 0; i < totalTeams; i += 1) {
    const history = clubMatchPoints[i];
    if (history.length > 0 && history.length === rows[i].played) {
      const pointsOffset = rows[i].points - runningPts[i];
      if (pointsOffset !== 0) {
        for (let m = 0; m < history.length; m += 1) {
          history[m].pts += pointsOffset;
        }
      }
    }
  }

  let currentMatchday = 0;
  for (let i = 0; i < totalTeams; i += 1) {
    if (clubMatchPoints[i].length > currentMatchday) {
      currentMatchday = clubMatchPoints[i].length;
    }
  }
  if (currentMatchday === 0) {
    return null;
  }

  return {
    rows,
    totalTeams,
    totalMatchdays: Math.max(totalMatchdays, currentMatchday),
    currentMatchday,
    resolvedUids,
    uidToIndex,
    playedFixtures,
    clubMatchPoints,
  };
}

function resolveFallbackTotalMatchdays(
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined,
  competitionRules: CompetitionRegistrationRules | null,
): { totalTeams: number; totalMatchdays: number } {
  const totalTeams = leagueStanding?.rows?.length ?? 0;
  const ruleFixturesPerClub =
    typeof competitionRules?.fixturesPerClub === 'number' &&
    Number.isFinite(competitionRules.fixturesPerClub) &&
    competitionRules.fixturesPerClub > 0
      ? Math.trunc(competitionRules.fixturesPerClub)
      : null;
  const fallbackMatchdays = totalTeams >= 2 ? (totalTeams - 1) * 2 : 0;
  return {
    totalTeams,
    totalMatchdays: ruleFixturesPerClub ?? fallbackMatchdays,
  };
}

/**
 * Builds chronological cumulative Points Race and Matchday Position series
 * from played domestic division fixtures for interactive SVG charting.
 */
export function buildSeasonTrajectory(params: {
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  competitionRules?: CompetitionRegistrationRules | null;
  clubName?: string | null;
  clubUid?: number | null;
  nextOpponentName?: string | null;
  projection?: LeagueProjectionResult | null;
  maxSeries?: number;
}): SeasonTrajectoryResult {
  const {
    leagueStanding,
    competitionRules = null,
    clubName = null,
    clubUid = null,
    nextOpponentName = null,
    projection = null,
    maxSeries = 6,
  } = params;

  const history = computeMatchdayStandingsHistory(leagueStanding, competitionRules);
  if (!history) {
    const fallback = resolveFallbackTotalMatchdays(leagueStanding, competitionRules);
    return {
      hasFullSchedule: false,
      currentMatchday: 0,
      totalMatchdays: fallback.totalMatchdays,
      totalTeams: fallback.totalTeams,
      series: [],
    };
  }

  const { rows, totalTeams, totalMatchdays, currentMatchday, resolvedUids, clubMatchPoints } =
    history;

  // Compute matchday-by-matchday ranks across all clubs
  const trajectories: TrajectoryPoint[][] = Array.from({ length: totalTeams }, () => []);
  const order = Array.from({ length: totalTeams }, (_, idx) => idx);

  for (let md = 1; md <= currentMatchday; md += 1) {
    const snapshot = (idx: number) => {
      const list = clubMatchPoints[idx];
      if (list.length === 0) return { pts: 0, gd: 0, gf: 0 };
      return list[Math.min(md, list.length) - 1];
    };
    order.sort((a, b) => {
      const sa = snapshot(a);
      const sb = snapshot(b);
      if (sb.pts !== sa.pts) return sb.pts - sa.pts;
      if (sb.gd !== sa.gd) return sb.gd - sa.gd;
      if (sb.gf !== sa.gf) return sb.gf - sa.gf;
      return resolvedUids[a] - resolvedUids[b];
    });
    for (let rank = 0; rank < totalTeams; rank += 1) {
      const idx = order[rank];
      if (md <= clubMatchPoints[idx].length) {
        trajectories[idx].push({
          matchday: md,
          points: clubMatchPoints[idx][md - 1].pts,
          position: rank + 1,
        });
      }
    }
  }

  const managedIdx = findClubRowIndex(rows, clubUid, clubName);
  const oppIdx = nextOpponentName ? findClubRowIndex(rows, null, nextOpponentName) : -1;
  const projByUid = new Map<number, number>();
  if (projection?.hasFullSchedule) {
    for (const p of projection.rows) {
      projByUid.set(p.clubUid, p.projectedPoints);
    }
  }

  // Pick managed club, next opponent, and top-ranked clubs up to maxSeries
  const selectedIndices: number[] = [];
  const addIdx = (idx: number) => {
    if (
      idx >= 0 &&
      idx < totalTeams &&
      !selectedIndices.includes(idx) &&
      trajectories[idx].length > 0
    ) {
      selectedIndices.push(idx);
    }
  };
  addIdx(managedIdx);
  addIdx(oppIdx);
  const byPos = rows.map((r, idx) => ({ idx, pos: r.position })).sort((a, b) => a.pos - b.pos);
  for (const item of byPos) {
    if (selectedIndices.length >= maxSeries) break;
    addIdx(item.idx);
  }

  const series: TrajectoryClubSeries[] = selectedIndices.map((idx) => {
    const row = rows[idx];
    const uid = resolvedUids[idx];
    return {
      clubUid: uid,
      clubName: row.clubName,
      currentPoints: row.points,
      currentPosition: row.position,
      projectedPoints: projByUid.get(uid) ?? null,
      isManagedClub: idx === managedIdx,
      isNextOpponent: idx === oppIdx && idx !== managedIdx,
      points: trajectories[idx],
    };
  });

  return {
    hasFullSchedule: true,
    currentMatchday,
    totalMatchdays,
    totalTeams,
    series,
  };
}

function buildRaceZoneCutlines(
  totalTeams: number,
  competitionRules: CompetitionRegistrationRules | null,
): StandingsRaceZoneCutline[] {
  if (!competitionRules || totalTeams < 2) return [];
  const promo =
    typeof competitionRules.promotionPlaces === 'number' && competitionRules.promotionPlaces > 0
      ? Math.trunc(competitionRules.promotionPlaces)
      : 0;
  const playoff =
    typeof competitionRules.playoffPlaces === 'number' && competitionRules.playoffPlaces > 0
      ? Math.trunc(competitionRules.playoffPlaces)
      : 0;
  const releg =
    typeof competitionRules.relegationPlaces === 'number' && competitionRules.relegationPlaces > 0
      ? Math.trunc(competitionRules.relegationPlaces)
      : 0;

  const cutlines: StandingsRaceZoneCutline[] = [];
  if (promo > 0 && promo < totalTeams) {
    cutlines.push({
      afterRank: promo,
      zone: 'promotion',
      label: `Promotion (1${promo > 1 ? `–${promo}` : ''})`,
    });
  }
  if (playoff > 0 && promo + playoff < totalTeams) {
    const poStart = promo + 1;
    const poEnd = promo + playoff;
    cutlines.push({
      afterRank: poEnd,
      zone: 'playoff',
      label: `Playoffs (${poStart}${poEnd > poStart ? `–${poEnd}` : ''})`,
    });
  }
  if (releg > 0 && releg < totalTeams) {
    const relegStart = totalTeams - releg + 1;
    const afterRank = relegStart - 1;
    if (afterRank > 0 && !cutlines.some((c) => c.afterRank === afterRank)) {
      cutlines.push({
        afterRank,
        zone: 'relegation',
        label: `Relegation (${relegStart}${totalTeams > relegStart ? `–${totalTeams}` : ''})`,
      });
    }
  }
  return cutlines;
}

/**
 * Builds per-matchday ranked standings frames for the interactive Standings Race
 * replay (R950), reusing the exact matchday accumulation and official point
 * deduction math from `buildSeasonTrajectory`.
 */
export function buildStandingsRaceFrames(params: {
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  competitionRules?: CompetitionRegistrationRules | null;
  clubName?: string | null;
  clubUid?: number | null;
  nextOpponentName?: string | null;
}): StandingsRaceResult {
  const {
    leagueStanding,
    competitionRules = null,
    clubName = null,
    clubUid = null,
    nextOpponentName = null,
  } = params;

  const history = computeMatchdayStandingsHistory(leagueStanding, competitionRules);
  if (!history) {
    const fallback = resolveFallbackTotalMatchdays(leagueStanding, competitionRules);
    return {
      hasFullSchedule: false,
      currentMatchday: 0,
      totalMatchdays: fallback.totalMatchdays,
      totalTeams: fallback.totalTeams,
      managedClubUid: null,
      nextOpponentUid: null,
      nextOpponentName: nextOpponentName ?? null,
      cutlines: [],
      frames: [],
    };
  }

  const { rows, totalTeams, totalMatchdays, currentMatchday, resolvedUids, clubMatchPoints } =
    history;

  const managedIdx = findClubRowIndex(rows, clubUid, clubName);
  const oppIdx = nextOpponentName ? findClubRowIndex(rows, null, nextOpponentName) : -1;
  const cutlines = buildRaceZoneCutlines(totalTeams, competitionRules);

  const rankHistoryByClub: number[][] = Array.from({ length: totalTeams }, () => []);
  const order = Array.from({ length: totalTeams }, (_, idx) => idx);
  const frames: StandingsRaceFrame[] = [];

  for (let md = 1; md <= currentMatchday; md += 1) {
    const snapshot = (idx: number) => {
      const list = clubMatchPoints[idx];
      if (list.length === 0) return { pts: 0, gd: 0, gf: 0 };
      return list[Math.min(md, list.length) - 1];
    };

    order.sort((a, b) => {
      const sa = snapshot(a);
      const sb = snapshot(b);
      if (sb.pts !== sa.pts) return sb.pts - sa.pts;
      if (sb.gd !== sa.gd) return sb.gd - sa.gd;
      if (sb.gf !== sa.gf) return sb.gf - sa.gf;
      return resolvedUids[a] - resolvedUids[b];
    });

    const compareIdx = Math.max(0, md - 6);
    const entries: StandingsRaceClubEntry[] = [];
    let leaderPoints = 0;

    for (let pos = 0; pos < totalTeams; pos += 1) {
      const idx = order[pos];
      const rank = pos + 1;
      rankHistoryByClub[idx].push(rank);
      const snap = snapshot(idx);
      if (pos === 0) {
        leaderPoints = snap.pts;
      }
      const prevRank = md === 1 ? rank : (rankHistoryByClub[idx][compareIdx] ?? rank);
      const rankDelta5 = prevRank - rank;
      entries.push({
        clubUid: resolvedUids[idx],
        clubName: rows[idx].clubName,
        rank,
        points: snap.pts,
        goalDifference: snap.gd,
        rankDelta5,
        zone: resolveStandingsZone(rank, totalTeams, competitionRules),
        isManagedClub: idx === managedIdx,
        isNextOpponent: idx === oppIdx && idx !== managedIdx,
      });
    }

    frames.push({
      matchday: md,
      leaderPoints,
      entries,
    });
  }

  return {
    hasFullSchedule: true,
    currentMatchday,
    totalMatchdays,
    totalTeams,
    managedClubUid: managedIdx >= 0 ? resolvedUids[managedIdx] : null,
    nextOpponentUid: oppIdx >= 0 && oppIdx !== managedIdx ? resolvedUids[oppIdx] : null,
    nextOpponentName:
      oppIdx >= 0 && oppIdx !== managedIdx ? rows[oppIdx].clubName : (nextOpponentName ?? null),
    cutlines,
    frames,
  };
}

/**
 * Builds deterministic domestic league Elo Power Rating series from played
 * fixtures in `leagueStanding.fixtures` (R950).
 *
 * Uses BASE=1500, HOME=60, K=24, capped goal-margin multiplier
 * `1 + 0.08 * min(3, max(0, |gd| - 1))`, and requires at least 5 played
 * domestic matches for the managed club.
 */
export function buildLeagueEloSeries(params: {
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  competitionRules?: CompetitionRegistrationRules | null;
  clubName?: string | null;
  clubUid?: number | null;
  nextOpponentName?: string | null;
  maxSeries?: number;
}): LeagueEloSeriesResult {
  const {
    leagueStanding,
    competitionRules = null,
    clubName = null,
    clubUid = null,
    nextOpponentName = null,
    maxSeries = 6,
  } = params;

  const history = computeMatchdayStandingsHistory(leagueStanding, competitionRules);
  if (!history) {
    const fallback = resolveFallbackTotalMatchdays(leagueStanding, competitionRules);
    return {
      hasFullSchedule: false,
      hasEnoughMatches: false,
      managedPlayedCount: 0,
      minMatchesRequired: ELO_MIN_MATCHES,
      currentMatchday: 0,
      totalMatchdays: fallback.totalMatchdays,
      totalTeams: fallback.totalTeams,
      minRating: ELO_BASE_RATING - 50,
      maxRating: ELO_BASE_RATING + 50,
      series: [],
    };
  }

  const {
    rows,
    totalTeams,
    totalMatchdays,
    currentMatchday,
    resolvedUids,
    uidToIndex,
    playedFixtures,
  } = history;

  const ratings = new Float64Array(totalTeams);
  ratings.fill(ELO_BASE_RATING);
  const clubPoints: EloTrajectoryPoint[][] = Array.from({ length: totalTeams }, () => []);

  for (const fx of playedFixtures) {
    const h = uidToIndex.get(fx.homeClubUid)!;
    const a = uidToIndex.get(fx.awayClubUid)!;
    const hg = fx.homeGoals;
    const ag = fx.awayGoals;

    const rHome = ratings[h];
    const rAway = ratings[a];
    const expectedHome = 1 / (1 + 10 ** ((rAway - (rHome + ELO_HOME_ADVANTAGE)) / 400));
    const actualHome = hg > ag ? 1 : hg < ag ? 0 : 0.5;
    const goalDiff = Math.abs(hg - ag);
    const marginMult = 1 + 0.08 * Math.min(3, Math.max(0, goalDiff - 1));
    const deltaHome = ELO_K_FACTOR * marginMult * (actualHome - expectedHome);

    ratings[h] = rHome + deltaHome;
    ratings[a] = rAway - deltaHome;

    clubPoints[h].push({
      matchday: clubPoints[h].length + 1,
      rating: Math.round(ratings[h]),
      rawRating: ratings[h],
      delta: Math.round(deltaHome),
    });
    clubPoints[a].push({
      matchday: clubPoints[a].length + 1,
      rating: Math.round(ratings[a]),
      rawRating: ratings[a],
      delta: Math.round(-deltaHome),
    });
  }

  const managedIdx = findClubRowIndex(rows, clubUid, clubName);
  const oppIdx = nextOpponentName ? findClubRowIndex(rows, null, nextOpponentName) : -1;
  const managedPlayedCount = managedIdx >= 0 ? clubPoints[managedIdx].length : currentMatchday;
  const hasEnoughMatches = managedPlayedCount >= ELO_MIN_MATCHES;

  const selectedIndices: number[] = [];
  const addIdx = (idx: number) => {
    if (
      idx >= 0 &&
      idx < totalTeams &&
      !selectedIndices.includes(idx) &&
      clubPoints[idx].length > 0
    ) {
      selectedIndices.push(idx);
    }
  };
  addIdx(managedIdx);
  addIdx(oppIdx);
  const byPos = rows.map((r, idx) => ({ idx, pos: r.position })).sort((a, b) => a.pos - b.pos);
  for (const item of byPos) {
    if (selectedIndices.length >= maxSeries) break;
    addIdx(item.idx);
  }

  let minRating = ELO_BASE_RATING;
  let maxRating = ELO_BASE_RATING;
  const series: EloClubSeries[] = selectedIndices.map((idx) => {
    const pts = clubPoints[idx];
    for (const pt of pts) {
      if (pt.rating < minRating) minRating = pt.rating;
      if (pt.rating > maxRating) maxRating = pt.rating;
    }
    const last = pts[pts.length - 1];
    return {
      clubUid: resolvedUids[idx],
      clubName: rows[idx].clubName,
      currentRating: last ? last.rating : ELO_BASE_RATING,
      currentDelta: last ? last.delta : 0,
      playedCount: pts.length,
      isManagedClub: idx === managedIdx,
      isNextOpponent: idx === oppIdx && idx !== managedIdx,
      points: pts,
    };
  });

  return {
    hasFullSchedule: true,
    hasEnoughMatches,
    managedPlayedCount,
    minMatchesRequired: ELO_MIN_MATCHES,
    currentMatchday,
    totalMatchdays,
    totalTeams,
    minRating,
    maxRating,
    series,
  };
}
