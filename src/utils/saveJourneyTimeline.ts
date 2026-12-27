/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Orders the save history of one club so the Journey report compares the newest
 * save with the one before it. Both the cold-start restore and the live import
 * path use this, so the two can never disagree about which save is "latest".
 */

import { parseFmDate } from './fmDate';

export interface SaveHistoryLike {
  clubName?: string;
  inGameDate?: string;
  capturedAt: string;
}

export interface JourneyPair<T extends SaveHistoryLike> {
  latest: T;
  previous: T;
  sameClub: T[];
}

/** Reads the in-game date via the canonical UTC parser, returning 0 when unparseable. */
export function parseSaveDateMs(raw: string | undefined): number {
  return parseFmDate(raw, { allowBareYear: false })?.getTime() ?? 0;
}

/**
 * Picks the two newest saves for one club: the named club when given, otherwise the
 * club that owns the newest history point.
 * Returns null when the club has fewer than two saves, because a Journey needs a
 * before and an after.
 */
export function selectJourneyPair<T extends SaveHistoryLike>(
  items: readonly T[],
  clubName?: string,
): JourneyPair<T> | null {
  if (items.length < 2) return null;
  const latestClub = (clubName ?? items[0].clubName ?? '').trim().toLowerCase();
  const sameClub = latestClub
    ? items.filter((i) => (i.clubName || '').trim().toLowerCase() === latestClub)
    : [...items];
  if (sameClub.length < 2) return null;

  const chronological = [...sameClub].sort((a, b) => {
    const da = parseSaveDateMs(a.inGameDate);
    const db = parseSaveDateMs(b.inGameDate);
    if (da !== db) return db - da;
    return b.capturedAt.localeCompare(a.capturedAt);
  });

  return { latest: chronological[0], previous: chronological[1], sameClub };
}

export interface CareerHistorySelection<T extends SaveHistoryLike> {
  /** Chronological snapshots (oldest -> newest) in the requested scope. */
  snapshots: T[];
  latest: T | null;
  previous: T | null;
  clubCount: number;
  isCrossClub: boolean;
}

/**
 * Selects chronological career history snapshots across all cached clubs (or a
 * single club when `includeAllClubs` is false). Unlike `selectJourneyPair`, a
 * single snapshot at a new club still surfaces prior club trajectory when
 * `includeAllClubs` is enabled.
 */
export function selectCareerHistory<T extends SaveHistoryLike>(
  items: readonly T[],
  options?: { clubName?: string; includeAllClubs?: boolean },
): CareerHistorySelection<T> {
  const includeAllClubs = options?.includeAllClubs ?? true;
  const targetClub = (options?.clubName ?? '').trim().toLowerCase();
  const filtered =
    !includeAllClubs && targetClub
      ? items.filter((i) => (i.clubName || '').trim().toLowerCase() === targetClub)
      : [...items];

  const snapshots = [...filtered].sort((a, b) => {
    const da = parseSaveDateMs(a.inGameDate);
    const db = parseSaveDateMs(b.inGameDate);
    if (da !== db) return da - db;
    return a.capturedAt.localeCompare(b.capturedAt);
  });

  const clubs = new Set(
    snapshots.map((s) => (s.clubName || '').trim().toLowerCase()).filter(Boolean),
  );
  const latest = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  const previous = snapshots.length > 1 ? snapshots[snapshots.length - 2] : null;
  return {
    snapshots,
    latest,
    previous,
    clubCount: clubs.size,
    isCrossClub: clubs.size > 1,
  };
}
