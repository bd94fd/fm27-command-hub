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

const TITLE_WORD_SPLIT_RE = /[\s'’.-]+/;
const PALETTE_TITLE_COLLATOR = new Intl.Collator();

const normalise = (value: string) => value.toLowerCase().trim();

export interface PreparedPaletteEntry<T extends RankableItem = RankableItem> {
  item: T;
  title: string;
  titleWords: readonly string[];
  titleLength: number;
  subtitle: string;
  category: string;
  rawCategory: string;
  keywords: readonly string[];
  hiddenWhenEmpty: boolean;
}

export interface PreparedPaletteIndex<T extends RankableItem = RankableItem> {
  entries: readonly PreparedPaletteEntry<T>[];
}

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
 * Pre-normalizes palette item fields and splits title words once per item array
 * so repeated keystrokes do not allocate regex matches or lowercase strings.
 */
export function preparePaletteIndex<T extends RankableItem>(
  items: readonly T[],
): PreparedPaletteIndex<T> {
  const entries: PreparedPaletteEntry<T>[] = new Array(items.length);
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const title = normalise(item.title);
    const rawKeywords = item.keywords;
    let keywords: string[] = [];
    if (rawKeywords && rawKeywords.length > 0) {
      keywords = [];
      for (let j = 0; j < rawKeywords.length; j += 1) {
        const kw = normalise(rawKeywords[j]);
        if (kw) keywords.push(kw);
      }
    }
    entries[i] = {
      item,
      title,
      titleWords: title.split(TITLE_WORD_SPLIT_RE),
      titleLength: item.title.length,
      subtitle: normalise(item.subtitle ?? ''),
      category: normalise(item.category),
      rawCategory: item.category,
      keywords,
      hiddenWhenEmpty: item.hiddenWhenEmpty === true,
    };
  }
  return { entries };
}

function scorePreparedPaletteEntry<T extends RankableItem>(
  entry: PreparedPaletteEntry<T>,
  normalizedQuery: string,
): number {
  if (!normalizedQuery) return 0;
  const { title, titleWords, subtitle, category, keywords } = entry;

  if (title === normalizedQuery) return 120;
  if (title.startsWith(normalizedQuery)) return 100;
  for (let i = 0; i < titleWords.length; i += 1) {
    if (titleWords[i].startsWith(normalizedQuery)) return 80;
  }
  for (let i = 0; i < keywords.length; i += 1) {
    if (keywords[i] === normalizedQuery) return 70;
  }
  if (title.includes(normalizedQuery)) return 60;
  for (let i = 0; i < keywords.length; i += 1) {
    if (keywords[i].startsWith(normalizedQuery)) return 55;
  }
  for (let i = 0; i < keywords.length; i += 1) {
    if (keywords[i].includes(normalizedQuery)) return 40;
  }
  if (subtitle.includes(normalizedQuery)) return 30;
  if (category.includes(normalizedQuery)) return 15;
  return 0;
}

interface ScoredPreparedCandidate<T extends RankableItem> {
  entry: PreparedPaletteEntry<T>;
  score: number;
  index: number;
}

function compareScoredCandidates<T extends RankableItem>(
  a: ScoredPreparedCandidate<T>,
  b: ScoredPreparedCandidate<T>,
): number {
  return (
    b.score - a.score ||
    a.entry.titleLength - b.entry.titleLength ||
    PALETTE_TITLE_COLLATOR.compare(a.entry.item.title, b.entry.item.title) ||
    a.index - b.index
  );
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
  if (title.split(TITLE_WORD_SPLIT_RE).some((word) => word.startsWith(q))) return 80;
  if (keywords.some((kw) => kw === q)) return 70;
  if (title.includes(q)) return 60;
  if (keywords.some((kw) => kw.startsWith(q))) return 55;
  if (keywords.some((kw) => kw.includes(q))) return 40;
  if (subtitle.includes(q)) return 30;
  if (category.includes(q)) return 15;
  return 0;
}

/**
 * Ranks items from a pre-indexed palette using bounded per-category top-K
 * insertion and a shared Intl.Collator, preserving exact ordering parity with
 * full-array sorting.
 */
export function rankPreparedPaletteItems<T extends RankableItem>(
  index: PreparedPaletteIndex<T>,
  query: string,
  options: RankOptions = {},
): T[] {
  const { emptyLimit, totalLimit, perCategoryLimit } = { ...DEFAULTS, ...options };
  const q = normalise(query);
  if (!q) {
    if (emptyLimit <= 0) return [];
    const out: T[] = [];
    const { entries } = index;
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (entry.hiddenWhenEmpty) continue;
      out.push(entry.item);
      if (out.length >= emptyLimit) break;
    }
    return out;
  }

  const bucketCap = Math.min(perCategoryLimit, totalLimit);
  if (bucketCap <= 0 || totalLimit <= 0) return [];

  const buckets = new Map<string, ScoredPreparedCandidate<T>[]>();
  const { entries } = index;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const score = scorePreparedPaletteEntry(entry, q);
    if (score === 0) continue;

    const candidate: ScoredPreparedCandidate<T> = { entry, score, index: i };
    let bucket = buckets.get(entry.rawCategory);
    if (!bucket) {
      bucket = [candidate];
      buckets.set(entry.rawCategory, bucket);
      continue;
    }

    if (
      bucket.length >= bucketCap &&
      compareScoredCandidates(candidate, bucket[bucket.length - 1]) >= 0
    ) {
      continue;
    }

    let insertAt = bucket.length;
    while (insertAt > 0 && compareScoredCandidates(candidate, bucket[insertAt - 1]) < 0) {
      insertAt -= 1;
    }
    bucket.splice(insertAt, 0, candidate);
    if (bucket.length > bucketCap) {
      bucket.pop();
    }
  }

  const merged: ScoredPreparedCandidate<T>[] = [];
  for (const bucket of buckets.values()) {
    for (let i = 0; i < bucket.length; i += 1) {
      merged.push(bucket[i]);
    }
  }
  merged.sort(compareScoredCandidates);

  const count = Math.min(totalLimit, merged.length);
  const out: T[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    out[i] = merged[i].entry.item;
  }
  return out;
}

export function rankPaletteItems<T extends RankableItem>(
  items: readonly T[],
  query: string,
  options: RankOptions = {},
): T[] {
  const { emptyLimit } = { ...DEFAULTS, ...options };
  const q = normalise(query);
  if (!q) return items.filter((item) => !item.hiddenWhenEmpty).slice(0, emptyLimit);
  return rankPreparedPaletteItems(preparePaletteIndex(items), q, options);
}
