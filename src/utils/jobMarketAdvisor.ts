/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selectors for the Career Job Market Advisor (R523 Part A).
 * Works exclusively on verified visible attributes, club reputation, and finances —
 * strictly zero raw CA/PA values.
 */

import type { PlayerRecord } from '../types/fm27';
import type { JobRealismTier, JobVacancyEntry } from '../types/fmSave';
import {
  isVerifiedOpenManagerVacancy,
  normalizeJobVacancy,
  normalizePositiveClubReputation,
} from './jobVacancies';
import { formatCompactCurrency, MISSING_VALUE, type CurrencySymbol } from './formatting';
import { isActiveClubPlayer } from './loanSemantics';

export type JobMarketFilter = 'all' | 'step_up' | JobRealismTier;
export type JobMarketSortKey =
  'reputation' | 'balance' | 'transferBudget' | 'squadStrength' | 'advertisedDate';

export interface CurrentClubComparisonContext {
  clubName: string;
  reputation: number | null;
  balance: number | null;
  transferBudget: number | null;
  wageBudgetWeekly: number | null;
  leaguePosition: number | null;
  visibleSquadStrength: number | null;
}

export const JOB_MARKET_SORT_OPTIONS: ReadonlyArray<{
  id: JobMarketSortKey;
  label: string;
}> = [
  { id: 'reputation', label: 'Reputation · High to Low' },
  { id: 'balance', label: 'Balance · High to Low' },
  { id: 'transferBudget', label: 'Transfer Budget · High to Low' },
  { id: 'squadStrength', label: 'Squad Strength · High to Low' },
  { id: 'advertisedDate', label: 'Advertised · Most Recent' },
];

const OUTFIELD_VISIBLE_KEYS: ReadonlyArray<keyof PlayerRecord['attributes']> = [
  'pace',
  'acceleration',
  'passing',
  'vision',
  'firstTouch',
  'technique',
  'tackling',
  'marking',
  'positioning',
  'jumpingReach',
  'heading',
  'bravery',
  'stamina',
  'strength',
  'balance',
  'agility',
  'naturalFitness',
  'decisions',
  'anticipation',
  'composure',
  'concentration',
  'workRate',
  'teamwork',
];

/**
 * Computes the managed club's top-11 outfield visible attribute average on a 1–20 scale.
 * Never reads or references raw CA or PA.
 */
export function computeManagedClubSquadStrength(
  players: readonly PlayerRecord[] | undefined,
): number | null {
  if (!players || players.length === 0) return null;
  const scores: number[] = [];
  for (const player of players) {
    if (!isActiveClubPlayer(player)) continue;
    if (player.teamSlot !== undefined && player.teamSlot !== 0) continue;
    if (player.position.toUpperCase().includes('GK')) continue;
    const attrs = player.attributes;
    if (!attrs) continue;
    let sum = 0;
    let count = 0;
    for (const key of OUTFIELD_VISIBLE_KEYS) {
      const val = attrs[key];
      if (typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 20) {
        sum += val;
        count += 1;
      }
    }
    if (count > 0) {
      scores.push(sum / count);
    }
  }
  if (scores.length === 0) return null;
  scores.sort((a, b) => b - a);
  const top = scores.slice(0, 11);
  return Math.round((top.reduce((acc, v) => acc + v, 0) / top.length) * 10) / 10;
}

export function extractVerifiedManagerJobs(
  vacancies: readonly JobVacancyEntry[] | undefined,
  currentClubReputation?: number | null,
): JobVacancyEntry[] {
  if (!vacancies || vacancies.length === 0) return [];
  const normalizedClubReputation =
    currentClubReputation === undefined
      ? undefined
      : normalizePositiveClubReputation(currentClubReputation);
  return vacancies
    .map((v, index) => normalizeJobVacancy(v, index, normalizedClubReputation))
    .filter((v) => isVerifiedOpenManagerVacancy(v));
}

export function filterAndSortManagerJobs(
  jobs: readonly JobVacancyEntry[],
  options: {
    filter: JobMarketFilter;
    search: string;
    sortBy: JobMarketSortKey;
  },
): JobVacancyEntry[] {
  const q = options.search.trim().toLowerCase();
  const filtered = jobs.filter((job) => {
    if (options.filter === 'step_up') {
      if (job.isStepUp !== true) return false;
    } else if (options.filter !== 'all') {
      if (job.realismTier !== options.filter) return false;
    }
    if (!q) return true;
    const club = (job.club ?? '').toLowerCase();
    const league = (job.league ?? '').toLowerCase();
    return club.includes(q) || league.includes(q);
  });

  const numOrNegInf = (val: number | null | undefined): number =>
    typeof val === 'number' && Number.isFinite(val) ? val : Number.NEGATIVE_INFINITY;

  return [...filtered].sort((a, b) => {
    switch (options.sortBy) {
      case 'balance':
        return (
          numOrNegInf(b.balance) - numOrNegInf(a.balance) ||
          numOrNegInf(b.clubReputation) - numOrNegInf(a.clubReputation)
        );
      case 'transferBudget':
        return (
          numOrNegInf(b.transferBudget) - numOrNegInf(a.transferBudget) ||
          numOrNegInf(b.clubReputation) - numOrNegInf(a.clubReputation)
        );
      case 'squadStrength':
        return (
          numOrNegInf(b.visibleSquadStrength) - numOrNegInf(a.visibleSquadStrength) ||
          numOrNegInf(b.clubReputation) - numOrNegInf(a.clubReputation)
        );
      case 'advertisedDate':
        return (b.advertisedDate ?? '').localeCompare(a.advertisedDate ?? '');
      case 'reputation':
      default:
        return (
          numOrNegInf(b.clubReputation) - numOrNegInf(a.clubReputation) ||
          (a.club ?? '').localeCompare(b.club ?? '')
        );
    }
  });
}

export function countJobMarketFilters(jobs: readonly JobVacancyEntry[]): {
  all: number;
  stepUp: number;
  realistic: number;
  stretch: number;
  rebuilding: number;
} {
  let stepUp = 0;
  let realistic = 0;
  let stretch = 0;
  let rebuilding = 0;
  for (const job of jobs) {
    if (job.isStepUp === true) stepUp += 1;
    if (job.realismTier === 'Realistic') realistic += 1;
    else if (job.realismTier === 'Stretch') stretch += 1;
    else if (job.realismTier === 'Rebuilding') rebuilding += 1;
  }
  return { all: jobs.length, stepUp, realistic, stretch, rebuilding };
}

export function formatOrdinalPosition(pos: number | null | undefined): string {
  if (typeof pos !== 'number' || !Number.isFinite(pos) || pos <= 0) return MISSING_VALUE;
  const mod100 = pos % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${pos}th`;
  const mod10 = pos % 10;
  if (mod10 === 1) return `${pos}st`;
  if (mod10 === 2) return `${pos}nd`;
  if (mod10 === 3) return `${pos}rd`;
  return `${pos}th`;
}

export function formatJobMoney(
  amount: number | null | undefined,
  currencySymbol: CurrencySymbol,
): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return MISSING_VALUE;
  return formatCompactCurrency(amount, currencySymbol);
}

export function buildJobMarketAnalystPrompt(
  selected: JobVacancyEntry | null,
  shortlist: readonly JobVacancyEntry[],
  currentClub: CurrentClubComparisonContext,
  currencySymbol: CurrencySymbol,
): string {
  if (selected) {
    const repPart =
      typeof selected.clubReputation === 'number'
        ? `reputation ${selected.clubReputation.toLocaleString()}${
            typeof selected.reputationDelta === 'number'
              ? ` (${selected.reputationDelta >= 0 ? '+' : ''}${selected.reputationDelta} vs ${currentClub.clubName})`
              : ''
          }`
        : 'reputation unknown';
    const finPart = `balance ${formatJobMoney(selected.balance, currencySymbol)}, transfer budget ${formatJobMoney(selected.transferBudget, currencySymbol)}`;
    const squadPart =
      typeof selected.visibleSquadStrength === 'number'
        ? `visible squad strength ${selected.visibleSquadStrength.toFixed(1)}/20`
        : 'visible squad strength unavailable';
    return `Evaluate the verified open first-team manager role at ${selected.club} (${selected.league ?? 'league unknown'}, ${repPart}, ${finPart}, ${squadPart}) compared with staying at ${currentClub.clubName}. Should I apply now or wait for a better career move?`;
  }
  const topList = shortlist
    .slice(0, 5)
    .map((job) => {
      const rep =
        typeof job.clubReputation === 'number' ? `Rep ${job.clubReputation.toLocaleString()}` : '';
      const bud =
        typeof job.transferBudget === 'number'
          ? `Budget ${formatJobMoney(job.transferBudget, currencySymbol)}`
          : '';
      return [job.club, rep, bud, job.realismTier].filter(Boolean).join(' · ');
    })
    .join('; ');
  return `Compare my current role at ${currentClub.clubName} against these verified open first-team manager jobs (${topList || 'none listed'}) and advise which step-up or realistic move makes the most sense for my career.`;
}
