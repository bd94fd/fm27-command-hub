/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selectors for Wave 9 mobile-first football analytics visuals (R85-R89).
 * Zero fake data, zero raw CA/PA, strict TypeScript, and shared formatters only.
 */

import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import { classifyMatchEntryBucket } from './matchScopeHelpers';

export type AnalyticsDeckTabId =
  | 'pitch'
  | 'finishing'
  | 'pressing'
  | 'age'
  | 'value'
  | 'radar'
  | 'scatter'
  | 'xg'
  | 'depth';

export interface AnalyticsDeckTabOption {
  id: AnalyticsDeckTabId;
  label: string;
  shortLabel: string;
}

export const ANALYTICS_DECK_TABS: readonly AnalyticsDeckTabOption[] = [
  { id: 'pitch', label: 'Pitch Zone Heatmap', shortLabel: 'Pitch Map' },
  { id: 'finishing', label: 'Finishing & Creativity', shortLabel: 'Finishing' },
  { id: 'pressing', label: 'Pressing Leaders', shortLabel: 'Pressing' },
  { id: 'age', label: 'Age & Minutes Curve', shortLabel: 'Age Curve' },
  { id: 'value', label: 'Wage Value-for-Money', shortLabel: 'Wage Value' },
  { id: 'radar', label: 'Radar & Pizza', shortLabel: 'Radar' },
  { id: 'scatter', label: 'Scatter Explorer', shortLabel: 'Scatter' },
  { id: 'xg', label: 'xG Momentum', shortLabel: 'xG Trend' },
  { id: 'depth', label: 'Depth & Planner', shortLabel: 'Depth' },
];

export function resolveInitialAnalyticsDeckTab(
  hasMatches: boolean
): AnalyticsDeckTabId {
  void hasMatches;
  return 'pitch';
}

export type PitchZoneCode =
  | 'LW'
  | 'ST'
  | 'RW'
  | 'AM'
  | 'CM'
  | 'DM'
  | 'LB'
  | 'CB'
  | 'RB'
  | 'GK';

export type PitchZoneHealth = 'strong' | 'adequate' | 'thin' | 'gap';

export interface PitchZoneSummary {
  code: PitchZoneCode;
  label: string;
  count: number;
  topStars: number | null;
  avgStars: number | null;
  health: PitchZoneHealth;
  players: PlayerRecord[];
}

const ZONE_DEFINITIONS: ReadonlyArray<{
  code: PitchZoneCode;
  label: string;
  match: RegExp;
}> = [
  { code: 'LW', label: 'Left Wing', match: /\b(?:AML|ML|LW)\b/i },
  { code: 'ST', label: 'Striker', match: /\b(?:ST|STC|CF)\b/i },
  { code: 'RW', label: 'Right Wing', match: /\b(?:AMR|MR|RW)\b/i },
  { code: 'AM', label: 'Attacking Mid', match: /\b(?:AMC|AM)\b/i },
  { code: 'CM', label: 'Central Mid', match: /\b(?:MC|CM)\b/i },
  { code: 'DM', label: 'Defensive Mid', match: /\b(?:DM|DMC)\b/i },
  { code: 'LB', label: 'Left Back', match: /\b(?:DL|WBL|LB)\b/i },
  { code: 'CB', label: 'Centre Back', match: /\b(?:DC|CB)\b/i },
  { code: 'RB', label: 'Right Back', match: /\b(?:DR|WBR|RB)\b/i },
  { code: 'GK', label: 'Goalkeeper', match: /\bGK\b/i },
];

function collectPlayerPositionTokens(player: PlayerRecord): string {
  const tokens = [player.position || ''];
  if (Array.isArray(player.secondaryPositions)) {
    tokens.push(...player.secondaryPositions);
  }
  return tokens.join(' ').replace(/[(),/]/g, ' ');
}

/**
 * Builds a 10-zone vertical pitch strength heatmap directly from decoded squad
 * players (zero fake data, zero raw CA/PA — relative stars and real depth only).
 */
export function buildPitchZoneHeatmap(
  players: readonly PlayerRecord[]
): PitchZoneSummary[] {
  return ZONE_DEFINITIONS.map((zone) => {
    const matched = players
      .filter((p) => zone.match.test(collectPlayerPositionTokens(p)))
      .sort((a, b) => (b.ability || 0) - (a.ability || 0));

    const rated = matched.filter(
      (p) => typeof p.ability === 'number' && Number.isFinite(p.ability) && p.ability > 0
    );
    const topStars =
      rated.length > 0 ? Number(Math.max(...rated.map((p) => p.ability)).toFixed(1)) : null;
    const avgStars =
      rated.length > 0
        ? Number(
            (rated.reduce((sum, p) => sum + p.ability, 0) / rated.length).toFixed(1)
          )
        : null;

    let health: PitchZoneHealth = 'gap';
    if (matched.length === 0) {
      health = 'gap';
    } else if (matched.length >= 2 && (topStars ?? 0) >= 3.0) {
      health = 'strong';
    } else if (matched.length >= 2 || (topStars ?? 0) >= 3.0) {
      health = 'adequate';
    } else {
      health = 'thin';
    }

    return {
      code: zone.code,
      label: zone.label,
      count: matched.length,
      topStars,
      avgStars,
      health,
      players: matched,
    };
  });
}

export type FinishingDumbbellMode = 'goals' | 'assists';
export type FinishingDumbbellTrend = 'hot' | 'cold' | 'par';

export interface FinishingDumbbellRow {
  player: PlayerRecord;
  actual: number;
  expected: number;
  delta: number;
  trend: FinishingDumbbellTrend;
}

/**
 * Builds ranked expected-vs-actual rows for Goals vs xG or Assists vs xA (R87).
 * Returns an empty list when no player has recorded real output or xG/xA yet.
 */
export function buildFinishingDumbbellRows(
  players: readonly PlayerRecord[],
  mode: FinishingDumbbellMode,
  limit = 10
): FinishingDumbbellRow[] {
  const rows: FinishingDumbbellRow[] = [];

  for (const player of players) {
    const rawActual = mode === 'goals' ? player.goals : player.assists;
    const rawExpected = mode === 'goals' ? player.xG : player.xA;
    const actual = typeof rawActual === 'number' && Number.isFinite(rawActual) ? Math.max(0, rawActual) : 0;
    const expected =
      typeof rawExpected === 'number' && Number.isFinite(rawExpected)
        ? Number(Math.max(0, rawExpected).toFixed(2))
        : 0;

    if (actual <= 0 && expected <= 0) continue;

    const delta = Number((actual - expected).toFixed(2));
    const trend: FinishingDumbbellTrend =
      delta >= 0.35 ? 'hot' : delta <= -0.35 ? 'cold' : 'par';

    rows.push({
      player,
      actual,
      expected,
      delta,
      trend,
    });
  }

  rows.sort((a, b) => {
    const peakDiff = Math.max(b.actual, b.expected) - Math.max(a.actual, a.expected);
    if (peakDiff !== 0) return peakDiff;
    const absDeltaDiff = Math.abs(b.delta) - Math.abs(a.delta);
    if (absDeltaDiff !== 0) return absDeltaDiff;
    return a.player.name.localeCompare(b.player.name);
  });

  return rows.slice(0, Math.max(1, limit));
}

export type AgeBandId = 'developing' | 'rising' | 'peak' | 'veteran';

export interface AgeMinutesBand {
  id: AgeBandId;
  label: string;
  rangeLabel: string;
  count: number;
  totalMinutes: number;
  minutesSharePct: number;
  squadSharePct: number;
  players: PlayerRecord[];
}

export interface AgeMinutesProfile {
  totalPlayers: number;
  totalMinutes: number;
  averageAge: number | null;
  verdict: string;
  bands: AgeMinutesBand[];
}

const AGE_BAND_META: ReadonlyArray<{
  id: AgeBandId;
  label: string;
  rangeLabel: string;
  matches: (age: number) => boolean;
}> = [
  { id: 'developing', label: 'Developing', rangeLabel: '16–20', matches: (a) => a <= 20 },
  { id: 'rising', label: 'Rising', rangeLabel: '21–24', matches: (a) => a >= 21 && a <= 24 },
  { id: 'peak', label: 'Peak Window', rangeLabel: '25–28', matches: (a) => a >= 25 && a <= 28 },
  { id: 'veteran', label: 'Veteran', rangeLabel: '29+', matches: (a) => a >= 29 },
];

/**
 * Groups the real squad into four football age bands with minutes share and a
 * plain-English balance verdict (R88). Zero fake data.
 */
export function buildAgeMinutesProfile(
  players: readonly PlayerRecord[]
): AgeMinutesProfile {
  const validPlayers = players.filter(
    (p) => typeof p.age === 'number' && Number.isFinite(p.age) && p.age > 0
  );

  const totalPlayers = validPlayers.length;
  const totalMinutes = validPlayers.reduce(
    (sum, p) => sum + (typeof p.minutes === 'number' && Number.isFinite(p.minutes) ? Math.max(0, p.minutes) : 0),
    0
  );
  const averageAge =
    totalPlayers > 0
      ? Number(
          (validPlayers.reduce((sum, p) => sum + p.age, 0) / totalPlayers).toFixed(1)
        )
      : null;

  const bands: AgeMinutesBand[] = AGE_BAND_META.map((meta) => {
    const matched = validPlayers
      .filter((p) => meta.matches(p.age))
      .sort((a, b) => {
        const minDiff = (b.minutes || 0) - (a.minutes || 0);
        if (minDiff !== 0) return minDiff;
        const starDiff = (b.ability || 0) - (a.ability || 0);
        if (starDiff !== 0) return starDiff;
        return a.name.localeCompare(b.name);
      });

    const bandMinutes = matched.reduce(
      (sum, p) => sum + (typeof p.minutes === 'number' && Number.isFinite(p.minutes) ? Math.max(0, p.minutes) : 0),
      0
    );

    return {
      id: meta.id,
      label: meta.label,
      rangeLabel: meta.rangeLabel,
      count: matched.length,
      totalMinutes: Math.round(bandMinutes),
      minutesSharePct: totalMinutes > 0 ? Math.round((bandMinutes / totalMinutes) * 100) : 0,
      squadSharePct: totalPlayers > 0 ? Math.round((matched.length / totalPlayers) * 100) : 0,
      players: matched,
    };
  });

  const byId = new Map(bands.map((b) => [b.id, b]));
  const peakShare = byId.get('peak')?.minutesSharePct ?? 0;
  const veteranShare = byId.get('veteran')?.minutesSharePct ?? 0;
  const youthShare =
    (byId.get('developing')?.minutesSharePct ?? 0) +
    (byId.get('rising')?.minutesSharePct ?? 0);

  let verdict: string;
  if (totalPlayers === 0) {
    verdict = 'Load a real FM27 save to see your squad age profile and minutes balance.';
  } else if (totalMinutes === 0) {
    const peakCount = byId.get('peak')?.count ?? 0;
    const vetCount = byId.get('veteran')?.count ?? 0;
    verdict = `Pre-season squad mix: ${peakCount} peak-age players (25–28) and ${vetCount} veterans (29+). Minutes share populates after matchday 1.`;
  } else if (veteranShare >= 40) {
    verdict = `Ageing minutes load: ${veteranShare}% of minutes are going to 29+ players. Plan succession early so pace and legs do not drop off next season.`;
  } else if (youthShare >= 55) {
    verdict = `Youth-driven minutes: ${youthShare}% of minutes are going to under-25s. High upside and resale value, though composure can wobble in big games.`;
  } else if (peakShare >= 35) {
    verdict = `Well-balanced peak core: ${peakShare}% of minutes sit in the 25–28 prime window, backed by ${youthShare}% from under-25s.`;
  } else {
    verdict = `Evenly spread minutes across age bands (${youthShare}% under-25, ${peakShare}% peak 25–28, ${veteranShare}% 29+).`;
  }

  return {
    totalPlayers,
    totalMinutes: Math.round(totalMinutes),
    averageAge,
    verdict,
    bands,
  };
}

export type WageValueTier = 'bargain' | 'fair' | 'heavy';

export interface WageValueRow {
  player: PlayerRecord;
  wagePw: number;
  impactMetric: number;
  impactLabel: string;
  valueScore: number;
  tier: WageValueTier;
}

/**
 * Ranks squad players by impact per £100/wk (R89).
 * Strictly excludes players with missing or £0 wages (zero counts as missing)
 * and uses real season avg rating (falling back to relative star rating).
 */
export function buildWageValueRows(
  players: readonly PlayerRecord[]
): WageValueRow[] {
  const scored: Array<Omit<WageValueRow, 'tier'>> = [];

  for (const player of players) {
    if (player.onTrial) continue;
    const wagePw = player.wagePw;
    if (typeof wagePw !== 'number' || !Number.isFinite(wagePw) || wagePw <= 0) {
      continue;
    }

    const hasRealRating =
      typeof player.rating === 'number' && Number.isFinite(player.rating) && player.rating > 0;
    const hasPlayedMinutes =
      typeof player.minutes === 'number' && Number.isFinite(player.minutes) && player.minutes > 0;

    // Exclude unplayed youth-allowance contracts (e.g. £12/wk academy kids with 0 apps)
    // whose tiny weekly allowance artificially inflates impact-per-£100 above senior players.
    if (!hasRealRating && ((player.teamSlot !== undefined && player.teamSlot > 0) || (wagePw <= 50 && !hasPlayedMinutes))) {
      continue;
    }

    let impactMetric = 0;
    let impactLabel = '';
    if (hasRealRating) {
      impactMetric = player.rating as number;
      impactLabel = `${(player.rating as number).toFixed(2)} avg`;
    } else if (typeof player.ability === 'number' && Number.isFinite(player.ability) && player.ability > 0) {
      impactMetric = player.ability * 1.5;
      impactLabel = `${player.ability.toFixed(1)}★`;
    } else {
      continue;
    }

    const valueScore = Number((impactMetric / (wagePw / 100)).toFixed(2));
    scored.push({
      player,
      wagePw,
      impactMetric,
      impactLabel,
      valueScore,
    });
  }

  if (scored.length === 0) return [];

  const sortedScores = scored.map((r) => r.valueScore).sort((a, b) => a - b);
  const mid = Math.floor(sortedScores.length / 2);
  const median =
    sortedScores.length % 2 === 0
      ? (sortedScores[mid - 1] + sortedScores[mid]) / 2
      : sortedScores[mid];

  return scored
    .map((row): WageValueRow => {
      let tier: WageValueTier = 'fair';
      if (row.valueScore >= median * 1.25) {
        tier = 'bargain';
      } else if (row.valueScore <= median * 0.7) {
        tier = 'heavy';
      }
      return { ...row, tier };
    })
    .sort((a, b) => {
      if (b.valueScore !== a.valueScore) return b.valueScore - a.valueScore;
      return a.player.name.localeCompare(b.player.name);
    });
}

export type MatchdayXgDominance = 'dominated' | 'even' | 'outplayed';

export interface MatchdayXgPulseItem {
  match: MatchLogEntry;
  xGFor: number;
  xGAgainst: number;
  xgDiff: number;
  dominance: MatchdayXgDominance;
}

/**
 * Builds a compact diverging Matchday xG Pulse across recent competitive
 * (League + Cup) fixtures only (R89). Friendlies are always excluded.
 */
export function buildMatchdayXgPulse(
  matches: readonly MatchLogEntry[],
  limit = 10
): MatchdayXgPulseItem[] {
  const competitive = matches.filter((m) => {
    const bucket = classifyMatchEntryBucket(m, matches);
    if (bucket !== 'league' && bucket !== 'cup') return false;
    return (
      typeof m.xGFor === 'number' &&
      Number.isFinite(m.xGFor) &&
      typeof m.xGAgainst === 'number' &&
      Number.isFinite(m.xGAgainst)
    );
  });

  if (competitive.length === 0) return [];

  const recent = competitive.slice(-Math.max(1, limit));

  return recent.map((match) => {
    const xGFor = Number((match.xGFor as number).toFixed(2));
    const xGAgainst = Number((match.xGAgainst as number).toFixed(2));
    const xgDiff = Number((xGFor - xGAgainst).toFixed(2));
    const dominance: MatchdayXgDominance =
      xgDiff >= 0.35 ? 'dominated' : xgDiff <= -0.35 ? 'outplayed' : 'even';

    return {
      match,
      xGFor,
      xGAgainst,
      xgDiff,
      dominance,
    };
  });
}
