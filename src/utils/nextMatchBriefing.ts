/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selector for the Next-Match Opponent Briefing Card (R75).
 * Reads only decoded upcomingFixtures[0] and leagueStanding.nextOpponentStanding;
 * returns null when no real fixture is present (zero fake data).
 */

import type { DecodedFmSavePayload } from './fmSaveHydrator';
import { formatDisplayDate, formatOrdinal } from './formatting';

export interface NextMatchBriefing {
  opponentName: string;
  venueLabel: 'Home' | 'Away';
  competition: string;
  dateLabel: string;
  opponentStandingLabel: string | null;
  suggestedPrompt: string;
}

/** Builds a compact pre-match briefing from the decoded save payload. */
export function buildNextMatchBriefing(
  decoded: Pick<DecodedFmSavePayload, 'upcomingFixtures' | 'leagueStanding'> | null | undefined,
): NextMatchBriefing | null {
  const next = decoded?.upcomingFixtures?.[0];
  if (!next || !next.opponent || !next.opponent.trim()) return null;

  const opponentName = next.opponent.trim();
  const venueLabel: 'Home' | 'Away' = next.venue === 'A' ? 'Away' : 'Home';
  const competition = (next.competition || 'League').trim();
  const dateLabel = formatDisplayDate(next.dateIso || next.dateDmy);

  const standing = decoded?.leagueStanding?.nextOpponentStanding ?? null;
  let opponentStandingLabel: string | null = null;
  if (
    standing &&
    typeof standing.position === 'number' &&
    standing.position > 0 &&
    typeof standing.points === 'number'
  ) {
    const gd =
      typeof standing.goalDiff === 'number'
        ? ` · GD ${standing.goalDiff >= 0 ? '+' : ''}${standing.goalDiff}`
        : '';
    opponentStandingLabel = `${formatOrdinal(standing.position)} · ${standing.points} pts (${standing.played} played${gd})`;
  }

  const standingClause = opponentStandingLabel ? ` (${opponentStandingLabel})` : '';
  const suggestedPrompt = `Prepare a pre-match tactical plan for our upcoming ${venueLabel} match vs ${opponentName}${standingClause} in ${competition}: key FM27 IP/OOP tweaks, rest defence, and starting XI adjustments.`;

  return {
    opponentName,
    venueLabel,
    competition,
    dateLabel,
    opponentStandingLabel,
    suggestedPrompt,
  };
}
