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
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatStarRating,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import { classifyMatchEntryBucket } from './matchScopeHelpers';

export interface SeasonRecapLeagueSnapshot {
  competitionName: string;
  position: number;
  played: number;
  points: number;
  goalDiff: number;
}

export interface SeasonRecapInput {
  clubName: string;
  saveDate: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  leagueStanding?: SeasonRecapLeagueSnapshot | null;
  bankBalance?: number | null;
  runwayLabel?: string | null;
  currencySymbol?: CurrencySymbol;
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

export interface SeasonRecapReport {
  clubName: string;
  saveDate: string;
  hasData: boolean;
  record: SeasonRecapRecord;
  leagueLine: string | null;
  financeLine: string | null;
  headline: string;
  awards: SeasonAwardCard[];
}

function parseScorePair(score: string): [number, number] | null {
  const m = (score || '').match(/(\d+)\s*[-–:]\s*(\d+)/);
  if (!m) return null;
  const a = Number.parseInt(m[1] ?? '', 10);
  const b = Number.parseInt(m[2] ?? '', 10);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return [a, b];
}

export function buildSeasonRecapReport(input: SeasonRecapInput): SeasonRecapReport {
  const clubName = input.clubName || 'Your Club';
  const saveDate = input.saveDate || '--';
  const competitive = input.matches.filter(
    (m) => classifyMatchEntryBucket(m, input.matches) !== 'friendly',
  );

  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let cleanSheets = 0;

  let biggestWin: {
    match: MatchLogEntry;
    margin: number;
    gf: number;
  } | null = null;

  for (const m of competitive) {
    if (m.result === 'W') wins++;
    else if (m.result === 'D') draws++;
    else if (m.result === 'L') losses++;

    const pair = parseScorePair(m.score);
    if (pair) {
      const [gf, ga] = pair;
      goalsFor += gf;
      goalsAgainst += ga;
      if (ga === 0) cleanSheets++;
      if (m.result === 'W') {
        const margin = gf - ga;
        if (
          !biggestWin ||
          margin > biggestWin.margin ||
          (margin === biggestWin.margin && m.venue === 'A' && biggestWin.match.venue === 'H') ||
          (margin === biggestWin.margin && gf > biggestWin.gf)
        ) {
          biggestWin = { match: m, margin, gf };
        }
      }
    }
  }

  const played = competitive.length;
  const ppg = played > 0 ? Math.round(((wins * 3 + draws) / played) * 100) / 100 : null;

  const minMinutesThreshold = played >= 6 ? 270 : 90;
  const ratedPlayers = input.players.filter(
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
      statHighlight: `${pots.rating.toFixed(2)} avg · ${pots.minutes} mins`,
      rationale: `${pots.name} (${pots.position}) leads the squad on competitive match rating with ${pots.goals}G / ${pots.assists}A.`,
      playerId: pots.id,
    });
  }

  // 2. Young Player of the Season (U21)
  const ypots = ratedPlayers
    .filter((p) => p.age <= 21)
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.minutes - a.minutes)[0];
  if (ypots && ypots.rating !== null) {
    awards.push({
      id: 'ypots',
      title: 'Young Player of the Season',
      winnerName: ypots.name,
      position: ypots.position,
      statHighlight: `${ypots.age}y · ${ypots.rating.toFixed(2)} avg`,
      rationale: `Standout U21 performer (${ypots.position}) logging ${ypots.minutes} minutes with ${formatStarRating(ypots.potential)} potential.`,
      playerId: ypots.id,
    });
  }

  // 3. Top Scorer (Golden Boot)
  const topScorer = input.players
    .filter((p) => p.goals >= 1)
    .sort((a, b) => b.goals - a.goals || a.minutes - b.minutes)[0];
  if (topScorer) {
    const xgPart = topScorer.xG > 0 ? ` (${topScorer.xG.toFixed(1)} xG)` : '';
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
  const clinical = input.players
    .filter((p) => p.goals >= 2 && p.xG > 0 && p.goals - p.xG >= 0.5)
    .sort((a, b) => b.goals - b.xG - (a.goals - a.xG))[0];
  if (clinical) {
    const diff = clinical.goals - clinical.xG;
    awards.push({
      id: 'clinical',
      title: 'Most Clinical Finisher',
      winnerName: clinical.name,
      position: clinical.position,
      statHighlight: `+${diff.toFixed(2)} over xG (${clinical.goals}G / ${clinical.xG.toFixed(1)} xG)`,
      rationale: `Outperforming expected goals by +${diff.toFixed(2)} — converting half-chances into points.`,
      playerId: clinical.id,
    });
  }

  // 5. Best Wage Value (strong rating on modest wage)
  const bestValue = ratedPlayers
    .filter((p) => (p.rating ?? 0) >= 6.8 && p.wagePw > 0)
    .sort((a, b) => {
      const scoreA = ((a.rating ?? 6.5) - 6.0) / Math.max(50, a.wagePw);
      const scoreB = ((b.rating ?? 6.5) - 6.0) / Math.max(50, b.wagePw);
      return scoreB - scoreA;
    })[0];
  if (bestValue && bestValue.rating !== null) {
    awards.push({
      id: 'best_value',
      title: 'Best Wage Value',
      winnerName: bestValue.name,
      position: bestValue.position,
      statHighlight: `${bestValue.rating.toFixed(2)} avg on ${formatWeeklyWage(bestValue.wagePw, input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL)}`,
      rationale: `Delivering strong output at ${formatWeeklyWage(bestValue.wagePw, input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL)} — high return per pound on payroll.`,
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
      statHighlight: `${bm.competition} · ${bm.date}`,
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

  const hasData = played > 0 || awards.length > 0;
  const headline = !hasData
    ? 'Import a .fm save with competitive matches played to generate your Season Recap & Awards.'
    : leagueLine
      ? `${clubName} sit ${leagueLine} with a ${wins}W-${draws}D-${losses}L competitive record (${ppg?.toFixed(2) ?? '--'} PPG).`
      : `${clubName} hold a ${wins}W-${draws}D-${losses}L competitive record across ${played} matches (${ppg?.toFixed(2) ?? '--'} PPG).`;

  return {
    clubName,
    saveDate,
    hasData,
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
  };
}

export function formatSeasonRecapForAnalyst(report: SeasonRecapReport): string {
  if (!report.hasData) {
    return 'SEASON RECAP & AWARDS: No competitive matches logged yet.';
  }
  const awardLines = report.awards.map(
    (a) =>
      `- ${a.title}: ${a.winnerName}${a.position ? ` (${a.position})` : ''} — ${a.statHighlight}`,
  );
  return `SEASON RECAP & AWARDS (${report.headline}):\n${awardLines.join('\n')}`;
}

export function buildSeasonRecapPrompt(report: SeasonRecapReport): string {
  const awardsText = report.awards
    .map(
      (a) =>
        `${a.title}: ${a.winnerName}${a.position ? ` (${a.position})` : ''} (${a.statHighlight})`,
    )
    .join('; ');
  return `Write a sharp, magazine-style FM27 Season Review for ${report.clubName} as of ${report.saveDate}. Headline: ${report.headline} Awards: ${awardsText}. Give me: (1) The Story of the Season so far, (2) Standout Performers & Why They Fit Our System, (3) One Tactical or Recruitment Priority for the Next Window.`;
}
