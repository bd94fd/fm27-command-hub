/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure rolling 5-match competitive xG & tactical trendline selector (R116).
 * Strictly scopes to competitive (League + Cup) fixtures via classifyMatchEntryBucket,
 * excludes friendlies and missing xG rows, and feeds both RollingXgTrendChart and
 * the live AI Analyst context from one source of truth.
 */

import type { MatchLogEntry } from '../types/fm27';
import { formatSignedDecimal } from './formatting';
import { classifyMatchEntryBucket, sortMatchesChronologically } from './matchScopeHelpers';

export type RollingXgDirection = 'improving' | 'steady' | 'declining';

export interface RollingXgTrendPoint {
  index: number;
  match: MatchLogEntry;
  matchXgFor: number;
  matchXgAgainst: number;
  rollingXgFor: number;
  rollingXgAgainst: number;
  rollingXgDiff: number;
  windowCount: number;
  shortLabel: string;
}

export interface RollingXgTrendModel {
  windowSize: number;
  totalCompetitiveWithXg: number;
  hasEnoughData: boolean;
  minMatchesRequired: number;
  points: RollingXgTrendPoint[];
  latest: RollingXgTrendPoint | null;
  attackDelta: number;
  defenceDelta: number;
  netDelta: number;
  direction: RollingXgDirection;
  verdict: string;
}

export const MIN_ROLLING_XG_MATCHES = 3;

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function buildShortOpponentLabel(opponent: string): string {
  const cleaned = String(opponent || '').trim();
  if (!cleaned) return 'OPP';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 6);
  const meaningful = words.find((w) => w.length >= 3 && !/^(fc|kvv|kvc|sv|as|sc)$/i.test(w));
  return (meaningful || words[words.length - 1]).slice(0, 6);
}

function describeTrendVerdict(
  latest: RollingXgTrendPoint,
  attackDelta: number,
  defenceDelta: number,
  netDelta: number,
  windowSize: number,
): { direction: RollingXgDirection; verdict: string } {
  const attackNote =
    attackDelta >= 0.15
      ? `Chance creation rising (${formatSignedDecimal(attackDelta, 2)})`
      : attackDelta <= -0.15
        ? `Chance creation dipping (${formatSignedDecimal(attackDelta, 2)})`
        : 'Chance creation steady';

  const defenceNote =
    defenceDelta <= -0.15
      ? `rest defence tightening (${formatSignedDecimal(defenceDelta, 2)} xGA)`
      : defenceDelta >= 0.15
        ? `rest defence leaking (${formatSignedDecimal(defenceDelta, 2)} xGA)`
        : 'rest defence steady';

  const direction: RollingXgDirection =
    netDelta >= 0.2 ? 'improving' : netDelta <= -0.2 ? 'declining' : 'steady';

  const windowLabel =
    latest.windowCount >= windowSize ? `${windowSize}-match` : `${latest.windowCount}-match`;

  return {
    direction,
    verdict: `${windowLabel} avg ${latest.rollingXgFor.toFixed(2)} xG vs ${latest.rollingXgAgainst.toFixed(2)} xGA (${formatSignedDecimal(latest.rollingXgDiff, 2)}) — ${attackNote}; ${defenceNote}.`,
  };
}

export interface BuildRollingXgTrendOptions {
  includeFriendlies?: boolean;
}

export function buildRollingXgTrend(
  matches: readonly MatchLogEntry[],
  windowSize = 5,
  options?: BuildRollingXgTrendOptions,
): RollingXgTrendModel {
  const safeWindow = Math.max(2, Math.round(windowSize));
  const includeFriendlies = options?.includeFriendlies ?? false;
  const eligible = sortMatchesChronologically(
    matches.filter((m) => {
      if (!includeFriendlies) {
        const bucket = classifyMatchEntryBucket(m, matches);
        if (bucket !== 'league' && bucket !== 'cup') return false;
      }
      return (
        typeof m.xGFor === 'number' &&
        Number.isFinite(m.xGFor) &&
        typeof m.xGAgainst === 'number' &&
        Number.isFinite(m.xGAgainst)
      );
    }),
  );

  if (eligible.length < MIN_ROLLING_XG_MATCHES) {
    return {
      windowSize: safeWindow,
      totalCompetitiveWithXg: eligible.length,
      hasEnoughData: false,
      minMatchesRequired: MIN_ROLLING_XG_MATCHES,
      points: [],
      latest: null,
      attackDelta: 0,
      defenceDelta: 0,
      netDelta: 0,
      direction: 'steady',
      verdict: includeFriendlies
        ? `Play at least ${MIN_ROLLING_XG_MATCHES} matches with decoded xG in this scope to plot the rolling ${safeWindow}-match trendline.`
        : `Play at least ${MIN_ROLLING_XG_MATCHES} competitive matches with decoded xG to plot the rolling ${safeWindow}-match trendline.`,
    };
  }

  const points: RollingXgTrendPoint[] = eligible.map((match, idx) => {
    const start = Math.max(0, idx - safeWindow + 1);
    const slice = eligible.slice(start, idx + 1);
    const sumFor = slice.reduce((acc, m) => acc + (m.xGFor as number), 0);
    const sumAgainst = slice.reduce((acc, m) => acc + (m.xGAgainst as number), 0);
    const rollingXgFor = round2(sumFor / slice.length);
    const rollingXgAgainst = round2(sumAgainst / slice.length);
    const rollingXgDiff = round2(rollingXgFor - rollingXgAgainst);

    return {
      index: idx,
      match,
      matchXgFor: round2(match.xGFor as number),
      matchXgAgainst: round2(match.xGAgainst as number),
      rollingXgFor,
      rollingXgAgainst,
      rollingXgDiff,
      windowCount: slice.length,
      shortLabel: buildShortOpponentLabel(match.opponent),
    };
  });

  const latest = points[points.length - 1];
  const baselineIndex =
    points.length > safeWindow ? Math.min(safeWindow - 1, points.length - 2) : 0;
  const baseline = points[baselineIndex];

  const attackDelta = round2(latest.rollingXgFor - baseline.rollingXgFor);
  const defenceDelta = round2(latest.rollingXgAgainst - baseline.rollingXgAgainst);
  const netDelta = round2(latest.rollingXgDiff - baseline.rollingXgDiff);

  const { direction, verdict } = describeTrendVerdict(
    latest,
    attackDelta,
    defenceDelta,
    netDelta,
    safeWindow,
  );

  return {
    windowSize: safeWindow,
    totalCompetitiveWithXg: eligible.length,
    hasEnoughData: true,
    minMatchesRequired: MIN_ROLLING_XG_MATCHES,
    points,
    latest,
    attackDelta,
    defenceDelta,
    netDelta,
    direction,
    verdict,
  };
}

export function formatRollingXgTrendSummary(
  matches: readonly MatchLogEntry[],
  windowSize = 5,
): string | null {
  const model = buildRollingXgTrend(matches, windowSize);
  if (!model.hasEnoughData || !model.latest) return null;
  return `Rolling xG Trend: ${model.verdict}`;
}
