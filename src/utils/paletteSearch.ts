/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Ranking for the command palette. Kept pure so the behaviour a person feels when
 * they type a name can be tested without a browser.
 */

import type { PlayerRecord, StaffRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  EXPIRING_CONTRACT_WINDOW_MONTHS,
  resolvePlayerContractMonthsLeft,
} from './contractExpiryHelper';
import { classifyStaffRoleDepartment, staffContractDaysRemaining } from './staffContractHelpers';

export interface RankableItem {
  title: string;
  subtitle?: string;
  category: string;
  /** Optional status or domain keywords (e.g. trial, expiring, surplus, injured, suspended, free). */
  keywords?: readonly string[];
  /** When true, omit this item from the default list shown before a query is typed. */
  hiddenWhenEmpty?: boolean;
}

export interface RankOptions {
  /** Items shown when nothing is typed. */
  emptyLimit?: number;
  /** Items shown once a query is typed. */
  totalLimit?: number;
  /** Cap per category, so one long list cannot hide the others. */
  perCategoryLimit?: number;
}

const DEFAULTS = {
  emptyLimit: 28,
  totalLimit: 30,
  perCategoryLimit: 6,
};

const normalise = (value: string) => value.toLowerCase().trim();

export interface PlayerSearchStatus {
  keywords: string[];
  statusLabels: string[];
}

/**
 * Indexes live FM27 player status keywords (trial, expiring, surplus, injured,
 * suspended, free, loan) so Quick Search finds matching players straight away.
 */
export function buildPlayerSearchStatus(
  player: Pick<
    PlayerRecord,
    | 'status'
    | 'onTrial'
    | 'onLoan'
    | 'expires'
    | 'contractExpiryMonths'
    | 'contractDetails'
    | 'activeSuspensions'
  >,
  saveDate?: string | null,
): PlayerSearchStatus {
  const keywords: string[] = [];
  const statusLabels: string[] = [];

  if (player.onTrial === true) {
    keywords.push('trial', 'on trial', 'trialist', 'free', 'unattached');
    statusLabels.push('On Trial');
  } else {
    const monthsLeft = resolvePlayerContractMonthsLeft(player, saveDate);
    if (monthsLeft !== null && monthsLeft <= EXPIRING_CONTRACT_WINDOW_MONTHS) {
      keywords.push('expiring', 'expiring contract', 'contract');
      statusLabels.push('Expiring');
    }
  }

  if (
    player.status === 'Surplus' ||
    /surplus/i.test(player.contractDetails?.promisedPlayingTime || '')
  ) {
    keywords.push('surplus', 'surplus to requirements', 'transfer listed');
    statusLabels.push('Surplus');
  }

  if (player.status === 'Injured') {
    keywords.push('injured', 'injury', 'unavailable');
    statusLabels.push('Injured');
  }

  if (Array.isArray(player.activeSuspensions) && player.activeSuspensions.length > 0) {
    keywords.push('suspended', 'suspension', 'banned', 'unavailable');
    statusLabels.push('Suspended');
  }

  if (player.onLoan === true) {
    keywords.push('loan', 'on loan', 'loanee');
    statusLabels.push('On Loan');
  }

  return { keywords, statusLabels };
}

export function buildStaffSearchKeywords(
  member: Pick<StaffRecord, 'expires' | 'role' | 'secondaryJob'>,
  saveDate?: string | null,
): string[] {
  const keywords: string[] = [classifyStaffRoleDepartment(member.role)];
  const daysLeft = staffContractDaysRemaining(member.expires, saveDate ?? undefined);
  if (daysLeft !== null && daysLeft <= 365) {
    keywords.push('expiring', 'expiring contract', 'contract');
  }
  return keywords;
}

export function buildScoutTargetSearchKeywords(
  target: Pick<RecruitmentTarget, 'isFreeAgent' | 'isLoanCandidate' | 'contractExpiryMonths'>,
): string[] {
  const keywords: string[] = [];
  if (target.isFreeAgent) {
    keywords.push('free', 'free agent', 'unattached');
  } else if (
    typeof target.contractExpiryMonths === 'number' &&
    Number.isFinite(target.contractExpiryMonths) &&
    target.contractExpiryMonths > 0 &&
    target.contractExpiryMonths <= EXPIRING_CONTRACT_WINDOW_MONTHS
  ) {
    keywords.push('expiring', 'pre-contract', 'bosman', 'contract');
  }
  if (target.isLoanCandidate) {
    keywords.push('loan', 'loan target');
  }
  return keywords;
}

/**
 * Higher is better. A name that starts with the query outranks a command whose
 * description happens to contain it, while exact status keywords rank cleanly
 * ahead of incidental subtitle matches.
 */
export function scorePaletteItem(item: RankableItem, query: string): number {
  const q = normalise(query);
  if (!q) return 0;
  const title = normalise(item.title);
  const subtitle = normalise(item.subtitle ?? '');
  const category = normalise(item.category);
  const keywords = (item.keywords ?? []).map(normalise).filter(Boolean);

  if (title === q) return 120;
  if (title.startsWith(q)) return 100;
  if (title.split(/[\s'’.-]+/).some((word) => word.startsWith(q))) return 80;
  if (keywords.some((kw) => kw === q)) return 70;
  if (title.includes(q)) return 60;
  if (keywords.some((kw) => kw.startsWith(q))) return 55;
  if (keywords.some((kw) => kw.includes(q))) return 40;
  if (subtitle.includes(q)) return 30;
  if (category.includes(q)) return 15;
  return 0;
}

export function rankPaletteItems<T extends RankableItem>(
  items: T[],
  query: string,
  options: RankOptions = {},
): T[] {
  const { emptyLimit, totalLimit, perCategoryLimit } = { ...DEFAULTS, ...options };
  const q = normalise(query);
  if (!q) return items.filter((item) => !item.hiddenWhenEmpty).slice(0, emptyLimit);

  const scored = items
    .map((item) => ({ item, score: scorePaletteItem(item, q) }))
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.item.title.length - b.item.title.length ||
        a.item.title.localeCompare(b.item.title),
    );

  const perCategory = new Map<string, number>();
  const out: T[] = [];
  for (const { item } of scored) {
    const used = perCategory.get(item.category) ?? 0;
    if (used >= perCategoryLimit) continue;
    perCategory.set(item.category, used + 1);
    out.push(item);
    if (out.length >= totalLimit) break;
  }
  return out;
}
