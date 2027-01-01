/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { LeagueTableRow, NextOpponentScout, UpcomingFixtureRecord } from '../types/fmSave';
import { DOUBLE_GW_CONGESTION_DAYS } from '../data/fm27GuidanceRegistry';
import { scrubRawCaPaTokens } from './caPaPrivacy';
import { doesDateRangeSpanYears, formatDisplayDate, formatShortChartDate } from './dateFormat';
import { parseFmDate } from './fmDate';
import { MISSING_VALUE } from './formatting';
import { findRematchMemoryMatches, normalizeManagerNote } from './matchScopeHelpers';

export const FIXTURE_CONGESTION_DAYS = DOUBLE_GW_CONGESTION_DAYS;
export const MAX_FIXTURE_RUN_IN_ITEMS = 8;

export type FixtureDifficultyTier =
  'Top 4' | 'Mid-Table' | 'Bottom 4' | 'Cup/Non-League' | 'Unranked';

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
  const exact = rows.find((r) => {
    const rowLower = typeof r.clubName === 'string' ? r.clubName.trim().toLowerCase() : '';
    return rowLower.length > 0 && rowLower === oppLower;
  });
  if (exact) return exact;
  return (
    rows.find((r) => {
      const rowLower = typeof r.clubName === 'string' ? r.clubName.trim().toLowerCase() : '';
      return rowLower.length > 0 && (rowLower.includes(oppLower) || oppLower.includes(rowLower));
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
  const includeYear = doesDateRangeSpanYears(
    bounded.map((raw) => raw?.dateIso?.trim() || raw?.dateDmy?.trim() || ''),
  );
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

    const isCupOrNonLeague = isCupOrNonLeagueCompetition(
      { competitionId, competition },
      leagueStanding,
    );

    let difficultyTier: FixtureDifficultyTier;
    if (isCupOrNonLeague) {
      difficultyTier = 'Cup/Non-League';
      cupOrNonLeagueCount += 1;
    } else if (opponentRank === null) {
      difficultyTier = 'Unranked';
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

    const rawDateForLabel = dateIso || dateDmy || '';
    const dateLabel = rawDateForLabel
      ? formatShortChartDate(rawDateForLabel, includeYear) || MISSING_VALUE
      : MISSING_VALUE;

    items.push({
      index: i,
      dateIso,
      dateDmy,
      dateLabel,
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
  const outfield = xiPlayers.filter(
    (p) => Boolean(p?.attributes) && !(p.position || '').toUpperCase().includes('GK'),
  );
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

export interface MatchPrepAnalystInput {
  upcomingFixtures?: ReadonlyArray<
    Partial<UpcomingFixtureRecord> & {
      dateIso?: string | null;
      dateDmy?: string | null;
      opponent?: string | null;
      competition?: string | null;
      venue?: 'H' | 'A' | null;
    }
  > | null;
  leagueStanding?: FixtureRunInStandingInput | null;
  nextOpponentScout?: NextOpponentScout | null;
  managedXiPlayers?: ReadonlyArray<PlayerRecord> | null;
  matches?: ReadonlyArray<MatchLogEntry> | null;
  isFastSync?: boolean;
}

export interface MatchPrepAnalystFormatted {
  fullText: string;
  compactText: string;
  hasOpponentScout: boolean;
  hasRunIn: boolean;
}

const MATCH_PREP_QUERY_PATTERN =
  /\b(match\s*prep|next\s*(?:match|fixture|game|opponent)|opponent(?:\s*(?:scout|form|absences?|injur|susp|weakness|profile|report))?|opposition|run[- ]?in|fixture\s*(?:congestion|list|schedule|difficulty)|congest(?:ed|ion)|rest\s*days?|double\s*gameweek|rotation\s*plan|lineup\s*for\s*(?:the\s*)?next|prepare\s*for)\b/i;

/**
 * Returns true when the manager's query explicitly targets match preparation,
 * next-opponent scouting, or upcoming fixture congestion / run-in rotation.
 */
export function isMatchPrepQuery(userQuery?: string | null): boolean {
  const trimmed = (userQuery || '').trim();
  if (!trimmed) return false;
  return MATCH_PREP_QUERY_PATTERN.test(trimmed);
}

function toValidOutfieldAttr(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function formatOutfieldDelta(us: number | null, opp: number | null): string {
  const usValid = toValidOutfieldAttr(us);
  const oppValid = toValidOutfieldAttr(opp);
  if (usValid === null && oppValid === null) return MISSING_VALUE;
  if (usValid === null) return `${oppValid!.toFixed(1)}`;
  if (oppValid === null) return `${usValid.toFixed(1)} vs ${MISSING_VALUE}`;
  const diff = Math.round((usValid - oppValid) * 10) / 10;
  const sign = diff > 0 ? '+' : '';
  return `${usValid.toFixed(1)} vs ${oppValid.toFixed(1)} (${sign}${diff.toFixed(1)})`;
}

const OUTFIELD_GROUPS = [
  ['Pace', 'Pac', 'pace'],
  ['Passing', 'Pas', 'passing'],
  ['Defending', 'Def', 'defending'],
  ['Aerial', 'Aer', 'aerial'],
  ['Physical', 'Phy', 'physical'],
  ['Mental', 'Men', 'mental'],
] as const;

const REMATCH_NOTE_FULL_MAX_CHARS = 100;
const REMATCH_NOTE_COMPACT_MAX_CHARS = 72;

function sanitizeRematchManagerNote(note: string | null | undefined, maxChars: number): string {
  const normalized = normalizeManagerNote(note);
  if (!normalized) return '';
  const scrubbed = scrubRawCaPaTokens(normalized).replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  if (!scrubbed) return '';
  return scrubbed.length > maxChars ? `${scrubbed.slice(0, maxChars - 1).trimEnd()}…` : scrubbed;
}

/**
 * Shared formatter for live AI Analyst (`match_prep_context`) and save-import
 * hydrator (`buildAnalystSaveContext`). Formats decoded `nextOpponentScout`,
 * 6-group outfield profile comparison against the managed XI, and the 8-match
 * fixture run-in summary into full and compact variants without raw CA/PA.
 */
export function formatMatchPrepContextForAnalyst(
  input: MatchPrepAnalystInput,
): MatchPrepAnalystFormatted | null {
  const runIn = buildFixtureRunInSummary(input.upcomingFixtures, input.leagueStanding);
  const scout = input.nextOpponentScout ?? null;
  const hasRunIn = runIn.items.length > 0;
  const hasOpponentScout = Boolean(scout);
  if (!hasRunIn && !hasOpponentScout) return null;

  const resolvedOppName =
    scout?.clubName?.trim() ||
    runIn.items[0]?.opponent ||
    input.leagueStanding?.nextOpponentStanding?.clubName?.trim() ||
    '';
  const nextOppName = resolvedOppName || 'Next Opponent';
  const managedProfile =
    input.managedXiPlayers && input.managedXiPlayers.length > 0
      ? computeManagedXiOutfieldProfile(input.managedXiPlayers)
      : null;

  const fullLines = ['=== MATCH PREP: NEXT OPPONENT SCOUT & 8-MATCH RUN-IN ==='];
  const compactLines = ['=== MATCH PREP: OPPONENT & RUN-IN ==='];

  if (scout) {
    const last5 = scout.last5Results ?? [];
    const absences = Array.isArray(scout.absences) ? scout.absences : [];
    if (last5.length > 0) {
      const formStr = last5.map((r) => r.result).join('');
      const pts = last5.reduce((s, r) => s + (r.result === 'W' ? 3 : r.result === 'D' ? 1 : 0), 0);
      const maxPts = last5.length * 3;
      fullLines.push(
        `Opponent Last 5 (${nextOppName}): ${formStr} (${pts}/${maxPts} pts) | ${last5
          .slice(0, 5)
          .map((r) => `${r.result} ${r.score} vs ${r.opponent}(${r.venue})`)
          .join(', ')}`,
      );
      const absShort =
        absences.length > 0
          ? absences
              .slice(0, 3)
              .map(
                (a) => `${a.playerName}(${a.position},${a.kind === 'suspended' ? 'susp' : 'inj'})`,
              )
              .join(', ')
          : 'None';
      compactLines.push(
        `${nextOppName} Last 5: ${formStr} (${pts}/${maxPts}pts) | Absences (${absences.length}): ${absShort}`,
      );
    } else {
      fullLines.push(`Opponent Last 5 (${nextOppName}): No recent results decoded.`);
      compactLines.push(`${nextOppName}: No recent results | Absences: ${absences.length}`);
    }

    if (absences.length > 0) {
      const shown = absences.slice(0, 8).map((a) => {
        const ret = a.expectedReturn ? `, ret ${formatDisplayDate(a.expectedReturn)}` : '';
        const det = a.detail ? ` (${a.detail}${ret})` : ret ? ` (${ret.slice(2)})` : '';
        return `${a.playerName} [${a.position}, ${a.kind}]${det}`;
      });
      fullLines.push(
        `Opponent Absences (${absences.length}): ${shown.join(' | ')}${
          absences.length > shown.length ? ` (+${absences.length - shown.length} more)` : ''
        }`,
      );
    } else {
      fullLines.push(`Opponent Absences (${nextOppName}): None reported.`);
    }

    if (scout.outfieldAttributes) {
      const opp = scout.outfieldAttributes;
      if (managedProfile) {
        fullLines.push(
          `Outfield 6-Group Comparison (Us n=${managedProfile.sampleSize} vs ${nextOppName} n=${opp.sampleSize}): ${OUTFIELD_GROUPS.map(
            ([label, , key]) => `${label} ${formatOutfieldDelta(managedProfile[key], opp[key])}`,
          ).join(' | ')}`,
        );
        compactLines.push(
          `Outfield Us/Opp: ${OUTFIELD_GROUPS.map(([, short, key]) => {
            const us = toValidOutfieldAttr(managedProfile[key]);
            const oppVal = toValidOutfieldAttr(opp[key]);
            return `${short} ${us !== null ? us.toFixed(1) : MISSING_VALUE}/${oppVal !== null ? oppVal.toFixed(1) : MISSING_VALUE}`;
          }).join(' ')}`,
        );
      } else {
        fullLines.push(
          `Opponent Outfield 6-Group Profile (${nextOppName} n=${opp.sampleSize}): ${OUTFIELD_GROUPS.map(
            ([label, , key]) => {
              const oppVal = toValidOutfieldAttr(opp[key]);
              return `${label} ${oppVal !== null ? oppVal.toFixed(1) : MISSING_VALUE}`;
            },
          ).join(' | ')}`,
        );
        compactLines.push(
          `Opp Outfield: ${OUTFIELD_GROUPS.map(([, short, key]) => {
            const oppVal = toValidOutfieldAttr(opp[key]);
            return `${short} ${oppVal !== null ? oppVal.toFixed(1) : MISSING_VALUE}`;
          }).join(' ')}`,
        );
      }
    }
  } else if (input.isFastSync) {
    fullLines.push(
      `Opponent Scout (${nextOppName}): Unavailable in Fast Sync mode (run Full Sync for opponent last-5 form, absences, and 6-group outfield comparison).`,
    );
    compactLines.push(`Opponent Scout (${nextOppName}): Fast Sync (run Full Sync for scout).`);
  } else {
    fullLines.push(`Opponent Scout (${nextOppName}): Not decoded in save.`);
  }

  if (hasRunIn) {
    const overviewParts = [
      `Congested (<=${FIXTURE_CONGESTION_DAYS}d rest): ${runIn.congestedCount}`,
      `Top-4: ${runIn.top4Count}`,
      ...(runIn.cupOrNonLeagueCount > 0 ? [`Cup/Non-League: ${runIn.cupOrNonLeagueCount}`] : []),
      ...(runIn.averageOpponentPpg !== null
        ? [`Avg Opp PPG: ${runIn.averageOpponentPpg.toFixed(2)}`]
        : []),
    ];
    fullLines.push(`Run-In (${runIn.items.length} matches): ${overviewParts.join(' | ')}`);
    fullLines.push(
      `Schedule: ${runIn.items
        .map(
          (item) =>
            `${item.dateLabel} [${item.competitionShort}] ${item.opponent}(${item.venue}) ${item.difficultyTier}${item.opponentRank !== null ? ` #${item.opponentRank}` : ''}${item.restDaysFromPrev !== null ? ` (${item.restDaysFromPrev}d${item.isCongested ? ' congested' : ''})` : ''}`,
        )
        .join(' | ')}`,
    );
    compactLines.push(
      `Run-In (${runIn.items.length}m): ${runIn.congestedCount} congested (<=${FIXTURE_CONGESTION_DAYS}d), ${runIn.top4Count} Top-4${runIn.averageOpponentPpg !== null ? `, Avg Opp PPG ${runIn.averageOpponentPpg.toFixed(2)}` : ''}`,
    );
  }

  if (resolvedOppName && input.matches && input.matches.length > 0) {
    const rematchMatches = findRematchMemoryMatches(
      input.matches,
      resolvedOppName,
      runIn.items[0]?.dateIso || runIn.items[0]?.dateDmy || null,
    );
    const fullRematchEntries: string[] = [];
    let compactRematchEntry = '';
    for (const match of rematchMatches) {
      const fullNote = sanitizeRematchManagerNote(match.managerNote, REMATCH_NOTE_FULL_MAX_CHARS);
      if (!fullNote) continue;
      fullRematchEntries.push(`${match.date} (${match.venue}, ${match.score}): ${fullNote}`);
      if (!compactRematchEntry) {
        const compactNote = sanitizeRematchManagerNote(
          match.managerNote,
          REMATCH_NOTE_COMPACT_MAX_CHARS,
        );
        if (compactNote) {
          compactRematchEntry = `${match.date} (${match.venue}, ${match.score}): ${compactNote}`;
        }
      }
      if (fullRematchEntries.length >= 3) break;
    }
    if (fullRematchEntries.length > 0) {
      fullLines.push(
        `Rematch Memory (${fullRematchEntries.length} vs ${nextOppName}): ${fullRematchEntries.join(' | ')}`,
      );
    }
    if (compactRematchEntry) {
      compactLines.push(`Rematch Memory (${nextOppName}): ${compactRematchEntry}`);
    }
  }

  return {
    fullText: fullLines.join('\n'),
    compactText: compactLines.join('\n'),
    hasOpponentScout,
    hasRunIn,
  };
}
