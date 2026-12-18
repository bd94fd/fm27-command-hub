/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';
import type { LeagueTableRow, UpcomingFixtureRecord } from '../types/fmSave';
import { DOUBLE_GW_CONGESTION_DAYS } from '../data/fm27GuidanceRegistry';
import { parseFmDate } from './fmDate';
import { MISSING_VALUE } from './formatting';

export const FIXTURE_CONGESTION_DAYS = DOUBLE_GW_CONGESTION_DAYS;
export const MAX_FIXTURE_RUN_IN_ITEMS = 8;

export type FixtureDifficultyTier = 'Top 4' | 'Mid-Table' | 'Bottom 4' | 'Cup/Non-League';

export interface FixtureRunInStandingInput {
  competitionId?: number | null;
  competitionName?: string | null;
  totalTeams?: number | null;
  nextOpponentStanding?: {
    clubName: string;
    position: number;
    points: number;
    played: number;
    goalDiff: number;
  } | null;
  rows?: LeagueTableRow[] | null;
}

export interface FixtureRunInItem {
  index: number;
  dateIso: string | null;
  dateDmy: string | null;
  dateLabel: string;
  competitionId: number | null;
  competition: string;
  competitionShort: string;
  opponent: string;
  opponentClubUid: number | null;
  venue: 'H' | 'A';
  restDaysFromPrev: number | null;
  isCongested: boolean;
  opponentRank: number | null;
  opponentPoints: number | null;
  opponentPlayed: number | null;
  opponentGoalDiff: number | null;
  opponentPpg: number | null;
  difficultyTier: FixtureDifficultyTier;
}

export interface FixtureRunInSummary {
  items: FixtureRunInItem[];
  congestedCount: number;
  hasCongestion: boolean;
  averageOpponentPpg: number | null;
  top4Count: number;
  cupOrNonLeagueCount: number;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MS_PER_DAY = 1000 * 60 * 60 * 24;

function parseFixtureTimestampMs(fixture: {
  dateIso?: string | null;
  dateDmy?: string | null;
}): number | null {
  const fromIso = parseFmDate(fixture?.dateIso, { allowBareYear: false });
  if (fromIso) return fromIso.getTime();
  const fromDmy = parseFmDate(fixture?.dateDmy, { allowBareYear: false });
  if (fromDmy) return fromDmy.getTime();
  return null;
}

function formatCompactFixtureDate(dateIso: string | null, dateDmy: string | null): string {
  const ts = parseFixtureTimestampMs({ dateIso, dateDmy });
  if (ts !== null) {
    const d = new Date(ts);
    const day = String(d.getUTCDate()).padStart(2, '0');
    const month = MONTH_SHORT[d.getUTCMonth()] ?? '';
    if (month) return `${day} ${month}`;
  }
  if (dateDmy && dateDmy.trim()) return dateDmy.trim();
  if (dateIso && dateIso.trim()) return dateIso.trim();
  return MISSING_VALUE;
}

export function abbreviateCompetitionName(competition: string): string {
  const trimmed = (competition || '').trim();
  if (!trimmed) return MISSING_VALUE;
  const lower = trimmed.toLowerCase();
  if (lower.includes('premier league')) return 'PL';
  if (lower.includes('champions league')) return 'UCL';
  if (lower.includes('europa conference') || lower.includes('conference league')) return 'UECL';
  if (lower.includes('europa league')) return 'UEL';
  if (lower.includes('fa cup')) return 'FAC';
  if (lower.includes('efl cup') || lower.includes('carabao') || lower.includes('league cup')) {
    return 'EFL';
  }
  if (lower.includes('friendly')) return 'FR';
  if (trimmed.length <= 6) return trimmed.toUpperCase();
  const words = trimmed.split(/\s+/).filter((w) => w.length > 0);
  if (words.length >= 2) {
    const initials = words
      .slice(0, 3)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('');
    if (initials.length >= 2) return initials;
  }
  return trimmed.slice(0, 6).toUpperCase();
}

function isCupOrNonLeagueCompetition(
  fixture: { competitionId?: number | null; competition?: string | null },
  standing: FixtureRunInStandingInput | null | undefined,
): boolean {
  const compName = (fixture.competition || '').trim().toLowerCase();
  if (
    /\b(cup|trophy|shield|friendly|friendlies|champions league|europa|conference league|super cup|play-?off)\b/.test(
      compName,
    )
  ) {
    return true;
  }
  if (
    standing?.competitionId != null &&
    fixture.competitionId != null &&
    standing.competitionId !== fixture.competitionId
  ) {
    return true;
  }
  const standingCompName = (standing?.competitionName || '').trim().toLowerCase();
  if (
    standingCompName &&
    compName &&
    compName !== standingCompName &&
    !compName.includes(standingCompName) &&
    !standingCompName.includes(compName)
  ) {
    return true;
  }
  return false;
}

function findMatchingLeagueRow(
  opponentName: string,
  opponentClubUid: number | null,
  rows: LeagueTableRow[] | null | undefined,
): LeagueTableRow | null {
  if (!rows || rows.length === 0) return null;
  if (opponentClubUid != null && opponentClubUid > 0) {
    const byUid = rows.find((r) => r.clubUid === opponentClubUid);
    if (byUid) return byUid;
  }
  const oppLower = opponentName.trim().toLowerCase();
  if (!oppLower) return null;
  const exact = rows.find((r) => r.clubName.trim().toLowerCase() === oppLower);
  if (exact) return exact;
  return (
    rows.find((r) => {
      const rowLower = r.clubName.trim().toLowerCase();
      return rowLower.includes(oppLower) || oppLower.includes(rowLower);
    }) ?? null
  );
}

/**
 * Pure shared selector converting up to 8 upcoming fixtures + league table rows
 * into an ordered run-in list with rest-day gaps, <= 4-day congestion flags,
 * opponent rank, PPG, and difficulty tier.
 */
export function buildFixtureRunInSummary(
  upcomingFixtures:
    | ReadonlyArray<
        Partial<UpcomingFixtureRecord> & {
          dateIso?: string | null;
          dateDmy?: string | null;
          opponent?: string | null;
          competition?: string | null;
          venue?: 'H' | 'A' | null;
        }
      >
    | null
    | undefined,
  leagueStanding?: FixtureRunInStandingInput | null,
  options?: { maxItems?: number },
): FixtureRunInSummary {
  const maxItems = Math.max(1, options?.maxItems ?? MAX_FIXTURE_RUN_IN_ITEMS);
  if (!upcomingFixtures || upcomingFixtures.length === 0) {
    return {
      items: [],
      congestedCount: 0,
      hasCongestion: false,
      averageOpponentPpg: null,
      top4Count: 0,
      cupOrNonLeagueCount: 0,
    };
  }

  const bounded = upcomingFixtures.slice(0, maxItems);
  const rows = leagueStanding?.rows ?? null;
  const totalTeams =
    (leagueStanding?.totalTeams && leagueStanding.totalTeams > 0
      ? leagueStanding.totalTeams
      : rows?.length) || 20;

  const items: FixtureRunInItem[] = [];
  let prevMs: number | null = null;
  let congestedCount = 0;
  let top4Count = 0;
  let cupOrNonLeagueCount = 0;
  let ppgSum = 0;
  let ppgCount = 0;

  for (let i = 0; i < bounded.length; i += 1) {
    const raw = bounded[i];
    const dateIso = raw?.dateIso?.trim() || null;
    const dateDmy = raw?.dateDmy?.trim() || null;
    const currentMs = parseFixtureTimestampMs({ dateIso, dateDmy });

    let restDaysFromPrev: number | null = null;
    if (prevMs !== null && currentMs !== null) {
      const diffMs = currentMs - prevMs;
      if (diffMs > 0) {
        restDaysFromPrev = Math.round(diffMs / MS_PER_DAY);
      }
    }
    prevMs = currentMs;

    const isCongested = restDaysFromPrev !== null && restDaysFromPrev <= FIXTURE_CONGESTION_DAYS;
    if (isCongested) congestedCount += 1;

    const opponent = (raw?.opponent || '').trim() || 'Opponent';
    const opponentClubUid = typeof raw?.opponentClubUid === 'number' ? raw.opponentClubUid : null;
    const competition = (raw?.competition || '').trim() || 'Fixture';
    const competitionId = typeof raw?.competitionId === 'number' ? raw.competitionId : null;
    const venue: 'H' | 'A' = raw?.venue === 'A' ? 'A' : 'H';

    const matchedRow = findMatchingLeagueRow(opponent, opponentClubUid, rows);
    const nextOppFallback =
      !matchedRow &&
      i === 0 &&
      leagueStanding?.nextOpponentStanding &&
      leagueStanding.nextOpponentStanding.clubName.trim().toLowerCase() === opponent.toLowerCase()
        ? leagueStanding.nextOpponentStanding
        : null;

    const opponentRank = matchedRow?.position ?? nextOppFallback?.position ?? null;
    const opponentPoints = matchedRow?.points ?? nextOppFallback?.points ?? null;
    const opponentPlayed = matchedRow?.played ?? nextOppFallback?.played ?? null;
    const opponentGoalDiff = matchedRow?.goalDifference ?? nextOppFallback?.goalDiff ?? null;
    const opponentPpg =
      opponentPoints !== null && opponentPlayed !== null && opponentPlayed > 0
        ? Math.round((opponentPoints / opponentPlayed) * 100) / 100
        : null;

    const isCupOrNonLeague =
      isCupOrNonLeagueCompetition({ competitionId, competition }, leagueStanding) ||
      opponentRank === null;

    let difficultyTier: FixtureDifficultyTier;
    if (isCupOrNonLeague) {
      difficultyTier = 'Cup/Non-League';
      cupOrNonLeagueCount += 1;
    } else if (opponentRank <= 4) {
      difficultyTier = 'Top 4';
      top4Count += 1;
    } else if (opponentRank > Math.max(4, totalTeams - 4)) {
      difficultyTier = 'Bottom 4';
    } else {
      difficultyTier = 'Mid-Table';
    }

    if (opponentPpg !== null) {
      ppgSum += opponentPpg;
      ppgCount += 1;
    }

    items.push({
      index: i,
      dateIso,
      dateDmy,
      dateLabel: formatCompactFixtureDate(dateIso, dateDmy),
      competitionId,
      competition,
      competitionShort: abbreviateCompetitionName(competition),
      opponent,
      opponentClubUid,
      venue,
      restDaysFromPrev,
      isCongested,
      opponentRank,
      opponentPoints,
      opponentPlayed,
      opponentGoalDiff,
      opponentPpg,
      difficultyTier,
    });
  }

  return {
    items,
    congestedCount,
    hasCongestion: congestedCount > 0,
    averageOpponentPpg: ppgCount > 0 ? Math.round((ppgSum / ppgCount) * 100) / 100 : null,
    top4Count,
    cupOrNonLeagueCount,
  };
}

export interface ManagedXiOutfieldAttributeGroups {
  pace: number | null;
  passing: number | null;
  defending: number | null;
  aerial: number | null;
  physical: number | null;
  mental: number | null;
  sampleSize: number;
}

/**
 * Computes the 6 visible 1-20 outfield attribute group averages for the managed
 * XI (excluding goalkeepers) using the exact same visible attribute groupings
 * as `public/fm-save-mapper.py` (`nextOpponentScout.outfieldAttributes`).
 * Returns `null` for any group with zero valid 1-20 values, and `null` overall
 * when all six groups are `null`.
 */
export function computeManagedXiOutfieldProfile(
  xiPlayers: ReadonlyArray<PlayerRecord>,
): ManagedXiOutfieldAttributeGroups | null {
  const outfield = xiPlayers.filter((p) => !(p.position || '').toUpperCase().includes('GK'));
  if (outfield.length === 0) return null;

  const avgGroup = (getter: (p: PlayerRecord) => Array<number | undefined>): number | null => {
    const vals: number[] = [];
    for (const player of outfield) {
      for (const v of getter(player)) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 20) {
          vals.push(v);
        }
      }
    }
    if (vals.length === 0) return null;
    const sum = vals.reduce((acc, v) => acc + v, 0);
    return Math.round((sum / vals.length) * 10) / 10;
  };

  const pace = avgGroup((p) => [p.attributes.pace, p.attributes.acceleration]);
  const passing = avgGroup((p) => [
    p.attributes.passing,
    p.attributes.vision,
    p.attributes.firstTouch,
    p.attributes.technique,
  ]);
  const defending = avgGroup((p) => [
    p.attributes.tackling,
    p.attributes.marking,
    p.attributes.positioning,
  ]);
  const aerial = avgGroup((p) => [
    p.attributes.jumpingReach,
    p.attributes.heading,
    p.attributes.bravery,
  ]);
  const physical = avgGroup((p) => [
    p.attributes.stamina,
    p.attributes.strength,
    p.attributes.balance,
    p.attributes.agility,
    p.attributes.naturalFitness,
  ]);
  const mental = avgGroup((p) => [
    p.attributes.decisions,
    p.attributes.anticipation,
    p.attributes.composure,
    p.attributes.concentration,
    p.attributes.workRate,
    p.attributes.teamwork,
  ]);

  if (
    pace === null &&
    passing === null &&
    defending === null &&
    aerial === null &&
    physical === null &&
    mental === null
  ) {
    return null;
  }

  return {
    pace,
    passing,
    defending,
    aerial,
    physical,
    mental,
    sampleSize: outfield.length,
  };
}
