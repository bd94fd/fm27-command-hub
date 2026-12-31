/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Manager Report Card (6 subjects, 0–100 + S–F grades) and 6-axis Manager
 * Style Fingerprint selector (R799). Grounded strictly in visible decoded .fm
 * save data (zero raw CA/PA values, zero Python parser changes).
 */

import type { PlayerRecord } from '../types/fm27';
import type { ClubGovernanceState, DivisionBenchmarks, LeagueTableRow } from '../types/fmSave';
import { isAgeAtMost, readValidAge } from './ageValidity';
import { resolvePlayerContractMonthsLeft } from './contractExpiryHelper';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatOrdinal,
  formatPlayedMinutes,
  type CurrencySymbol,
} from './formatting';
import { isActiveClubPlayer, resolveClubWeeklyWageShare } from './loanSemantics';

export type ManagerGradeLetter = 'S' | 'A' | 'B' | 'C' | 'D' | 'F';

export function mapScoreToSeasonGrade(score: number): ManagerGradeLetter {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  if (clamped >= 88) return 'S';
  if (clamped >= 78) return 'A';
  if (clamped >= 68) return 'B';
  if (clamped >= 56) return 'C';
  if (clamped >= 44) return 'D';
  return 'F';
}

export type ManagerSubjectId =
  | 'results_vs_expectation'
  | 'youth_pathway'
  | 'loanees'
  | 'squad_rotation'
  | 'finances_and_wages'
  | 'recruitment_efficiency';

export interface ManagerSubjectGrade {
  id: ManagerSubjectId;
  label: string;
  weight: number;
  available: boolean;
  score: number | null;
  grade: ManagerGradeLetter | null;
  rationale: string;
}

export type ManagerFingerprintAxisId =
  | 'youth_recruitment'
  | 'signing_hit_rate'
  | 'squad_growth'
  | 'u21_minutes_share'
  | 'core_retention'
  | 'veteran_minutes_share';

export interface ManagerFingerprintAxis {
  id: ManagerFingerprintAxisId;
  label: string;
  shortLabel: string;
  value: number;
  pending?: boolean;
}

export type ManagerArchetypeLabel =
  | 'Academy Architect'
  | 'Win-Now Tactician'
  | 'Value Hunter'
  | 'Squad Stabilizer'
  | 'Balanced Builder';

export interface ManagerStyleFingerprint {
  archetype: ManagerArchetypeLabel;
  summary: string;
  axes: ManagerFingerprintAxis[];
  statsPending?: boolean;
}

export interface ManagerReportCard {
  statsPending: boolean;
  overallScore: number | null;
  overallGrade: ManagerGradeLetter | null;
  availableSubjectCount: number;
  totalSubjectCount: number;
  strongest: ManagerSubjectGrade | null;
  weakest: ManagerSubjectGrade | null;
  subjects: ManagerSubjectGrade[];
  fingerprint: ManagerStyleFingerprint;
}

export interface ManagerFinancesSnapshot {
  month?: string | null;
  balance?: number | null;
  wagePayrollWeekly?: number | null;
  wageBudgetWeekly?: number | null;
  transferBudgetRemaining?: number | null;
}

export interface ManagerLoaneeGradeInput {
  score: number;
  rating: number | null;
  minutes: number;
}

export interface ManagerReportCardInput {
  clubName: string;
  saveDate?: string | null;
  players: ReadonlyArray<PlayerRecord>;
  record: {
    played: number;
    wins: number;
    draws: number;
    losses: number;
    ppg: number | null;
  };
  leagueStanding?: {
    competitionName: string;
    position: number;
    totalTeams?: number;
    played: number;
    points: number;
    goalDiff: number;
    rows?: ReadonlyArray<LeagueTableRow>;
  } | null;
  finances?: ManagerFinancesSnapshot | null;
  bankBalance?: number | null;
  runwayLabel?: string | null;
  governance?: Partial<ClubGovernanceState> | null;
  divisionBenchmarks?: DivisionBenchmarks | null;
  loanedOutGrades?: ReadonlyArray<ManagerLoaneeGradeInput> | null;
  rawLoaneeCount?: number;
  isFastSync?: boolean;
  currencySymbol?: CurrencySymbol;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeClubKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function mapGovernanceLetterToScore(grade?: string | null): number | null {
  const g = (grade ?? '').trim().toUpperCase();
  if (!g) return null;
  if (g.startsWith('A+')) return 94;
  if (g.startsWith('A')) return 86;
  if (g.startsWith('B+')) return 78;
  if (g.startsWith('B')) return 72;
  if (g.startsWith('C+')) return 64;
  if (g.startsWith('C')) return 58;
  if (g.startsWith('D')) return 46;
  if (g.startsWith('E') || g.startsWith('F')) return 32;
  return null;
}

function findExpectedRankFromBenchmarks(
  clubName: string,
  divisionBenchmarks?: DivisionBenchmarks | null,
): { expectedRank: number; totalClubs: number } | null {
  const summaries = divisionBenchmarks?.clubSummaries;
  if (!Array.isArray(summaries) || summaries.length < 2) return null;
  const withRep = summaries.filter(
    (c) => typeof c.reputation === 'number' && Number.isFinite(c.reputation) && c.reputation > 0,
  );
  if (withRep.length < 2) return null;
  const sorted = [...withRep].sort(
    (a, b) => (b.reputation ?? 0) - (a.reputation ?? 0) || a.clubName.localeCompare(b.clubName),
  );
  const targetKey = normalizeClubKey(clubName);
  const idx = sorted.findIndex((c) => normalizeClubKey(c.clubName) === targetKey);
  if (idx < 0) return null;
  return { expectedRank: idx + 1, totalClubs: sorted.length };
}

function scoreResultsVsExpectation(input: ManagerReportCardInput): ManagerSubjectGrade {
  const weight = 0.28;
  const ls = input.leagueStanding;
  const ppg = input.record.ppg;
  const played = input.record.played;
  const boardConf = input.governance?.boardConfidence;
  const boardScore =
    boardConf?.available && typeof boardConf.score === 'number' && Number.isFinite(boardConf.score)
      ? clampScore(boardConf.score)
      : boardConf?.available
        ? mapGovernanceLetterToScore(boardConf.grade)
        : null;

  const competitiveStanding =
    ls &&
    typeof ls.played === 'number' &&
    Number.isFinite(ls.played) &&
    ls.played > 0 &&
    typeof ls.position === 'number' &&
    Number.isFinite(ls.position) &&
    ls.position > 0
      ? ls
      : null;

  if (played === 0 && !competitiveStanding && boardScore === null) {
    return {
      id: 'results_vs_expectation',
      label: 'Results vs Expectation',
      weight,
      available: false,
      score: null,
      grade: null,
      rationale: 'Play competitive matches or load league standings to grade results.',
    };
  }

  const benchmark = findExpectedRankFromBenchmarks(input.clubName, input.divisionBenchmarks);
  let rawScore = 62;
  let rationale = '';

  if (competitiveStanding && benchmark) {
    const delta = benchmark.expectedRank - competitiveStanding.position; // positive = above expectation
    const ppgBonus = ppg !== null ? (ppg - 1.45) * 14 : 0;
    rawScore = 70 + delta * 5.5 + ppgBonus;
    const deltaLabel =
      delta > 0
        ? `+${delta} spot${delta === 1 ? '' : 's'} above reputation forecast`
        : delta < 0
          ? `${delta} spot${Math.abs(delta) === 1 ? '' : 's'} below reputation forecast`
          : 'matching reputation forecast';
    rationale = `${formatOrdinal(competitiveStanding.position)} in ${competitiveStanding.competitionName}, ${deltaLabel}.`;
  } else if (competitiveStanding) {
    const totalTeams = Math.max(
      competitiveStanding.totalTeams ?? competitiveStanding.rows?.length ?? 20,
      competitiveStanding.position,
      2,
    );
    const pctFromTop = 1 - (competitiveStanding.position - 1) / Math.max(1, totalTeams - 1);
    const ppgScore = ppg !== null ? 32 + ppg * 28 : 55;
    rawScore = pctFromTop * 46 + ppgScore * 0.54;
    if (boardScore !== null) {
      rawScore = rawScore * 0.78 + boardScore * 0.22;
    }
    rationale = `${formatOrdinal(competitiveStanding.position)} in ${competitiveStanding.competitionName} (${competitiveStanding.points} pts${ppg !== null ? `, ${ppg.toFixed(2)} PPG` : ''}).`;
  } else if (ppg !== null) {
    rawScore = 30 + ppg * 30;
    if (boardScore !== null) {
      rawScore = rawScore * 0.75 + boardScore * 0.25;
    }
    rationale = `${input.record.wins}W-${input.record.draws}D-${input.record.losses}L competitive record (${ppg.toFixed(2)} PPG across ${played} matches).`;
  } else {
    rawScore = boardScore ?? 60;
    rationale = `Board confidence stands at ${boardConf?.grade ?? `${rawScore}/100`}.`;
  }

  const score = clampScore(rawScore);
  return {
    id: 'results_vs_expectation',
    label: 'Results vs Expectation',
    weight,
    available: true,
    score,
    grade: mapScoreToSeasonGrade(score),
    rationale,
  };
}

function scoreYouthPathway(
  activePlayers: ReadonlyArray<PlayerRecord>,
  isFastSync: boolean,
): ManagerSubjectGrade {
  const weight = 0.16;
  const totalMinutes = activePlayers.reduce(
    (sum, p) => sum + (typeof p.minutes === 'number' && Number.isFinite(p.minutes) ? p.minutes : 0),
    0,
  );
  if (totalMinutes <= 0) {
    return {
      id: 'youth_pathway',
      label: 'Youth Pathway',
      weight,
      available: false,
      score: null,
      grade: null,
      rationale: isFastSync
        ? 'Competitive squad minutes await a Full Sync.'
        : 'No competitive squad minutes recorded yet to evaluate U21 pathway.',
    };
  }

  const u21Players = activePlayers.filter((p) => isAgeAtMost(p.age, 21));
  const u21Minutes = u21Players.reduce(
    (sum, p) => sum + (typeof p.minutes === 'number' && Number.isFinite(p.minutes) ? p.minutes : 0),
    0,
  );
  const u21SharePct = (u21Minutes / totalMinutes) * 100;
  const ratedU21 = u21Players.filter(
    (p) =>
      typeof p.rating === 'number' && Number.isFinite(p.rating) && p.rating > 0 && p.minutes >= 90,
  );
  const avgU21Rating =
    ratedU21.length > 0
      ? ratedU21.reduce((sum, p) => sum + (p.rating ?? 0), 0) / ratedU21.length
      : null;

  // 0% share -> ~38, 15% -> ~68, 25% -> ~83, 35%+ -> ~95 (modulated by avg U21 rating)
  const shareComponent = Math.min(54, u21SharePct * 1.7);
  const ratingBonus = avgU21Rating !== null ? (avgU21Rating - 6.7) * 28 : 0;
  const score = clampScore(36 + shareComponent + ratingBonus);

  const shareRounded = Math.round(u21SharePct);
  const rationale =
    u21Minutes === 0
      ? '0% U21 competitive minutes share so far this season.'
      : avgU21Rating !== null
        ? `${shareRounded}% U21 minutes share across ${u21Players.filter((p) => p.minutes > 0).length} youth players (${avgU21Rating.toFixed(2)} avg rating).`
        : `${shareRounded}% U21 minutes share logged across ${u21Players.filter((p) => p.minutes > 0).length} youth players.`;

  return {
    id: 'youth_pathway',
    label: 'Youth Pathway',
    weight,
    available: true,
    score,
    grade: mapScoreToSeasonGrade(score),
    rationale,
  };
}

function scoreLoanees(
  loanedOutGrades?: ReadonlyArray<ManagerLoaneeGradeInput> | null,
  isFastSync = false,
  rawLoaneeCount = 0,
): ManagerSubjectGrade {
  const weight = 0.12;
  const loanees = Array.isArray(loanedOutGrades) ? loanedOutGrades : [];
  if (loanees.length === 0) {
    const rationale = isFastSync
      ? rawLoaneeCount > 0
        ? `${rawLoaneeCount} loaned-out player${rawLoaneeCount === 1 ? '' : 's'} detected — loanee season stats await a Full Sync.`
        : 'Loanee match records and ratings await a Full Sync.'
      : 'No club-owned players currently out on loan.';
    return {
      id: 'loanees',
      label: 'Loanees',
      weight,
      available: false,
      score: null,
      grade: null,
      rationale,
    };
  }

  const totalMinutes = loanees.reduce((sum, l) => sum + Math.max(0, l.minutes), 0);
  const meanScore = loanees.reduce((sum, l) => sum + l.score, 0) / loanees.length;
  const ratedLoanees = loanees.filter((l) => l.rating !== null && l.rating > 0);
  const avgRating =
    ratedLoanees.length > 0
      ? ratedLoanees.reduce((sum, l) => sum + (l.rating ?? 0), 0) / ratedLoanees.length
      : null;
  const activeCount = loanees.filter((l) => l.minutes >= 270).length;
  const activeBonus = (activeCount / loanees.length - 0.5) * 10;
  const score = clampScore(meanScore + activeBonus);

  const rationale =
    avgRating !== null
      ? `${loanees.length} loanee${loanees.length === 1 ? '' : 's'} averaged ${avgRating.toFixed(2)} rating across ${formatPlayedMinutes(totalMinutes)}.`
      : `${loanees.length} loanee${loanees.length === 1 ? '' : 's'} logged ${formatPlayedMinutes(totalMinutes)} with ${activeCount} getting regular football.`;

  return {
    id: 'loanees',
    label: 'Loanees',
    weight,
    available: true,
    score,
    grade: mapScoreToSeasonGrade(score),
    rationale,
  };
}

function scoreSquadRotation(
  activePlayers: ReadonlyArray<PlayerRecord>,
  isFastSync: boolean,
): ManagerSubjectGrade {
  const weight = 0.14;
  const withMinutes = activePlayers
    .filter((p) => typeof p.minutes === 'number' && Number.isFinite(p.minutes) && p.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);

  const totalMinutes = withMinutes.reduce((sum, p) => sum + p.minutes, 0);
  if (withMinutes.length < 11 || totalMinutes <= 0) {
    return {
      id: 'squad_rotation',
      label: 'Squad Rotation',
      weight,
      available: false,
      score: null,
      grade: null,
      rationale: isFastSync
        ? 'Squad rotation minutes await a Full Sync.'
        : 'Need at least 11 active players with competitive minutes to score rotation.',
    };
  }

  const top11Minutes = withMinutes.slice(0, 11).reduce((sum, p) => sum + p.minutes, 0);
  const top16 = withMinutes.slice(0, 16);
  const top16Minutes = top16.reduce((sum, p) => sum + p.minutes, 0);
  const top11SharePct = (top11Minutes / totalMinutes) * 100;

  // Measure spread across top 16 (coefficient of variation): lower spread = healthier rotation
  const meanTop16 = top16Minutes / top16.length;
  const variance = top16.reduce((sum, p) => sum + (p.minutes - meanTop16) ** 2, 0) / top16.length;
  const cv = meanTop16 > 0 ? Math.sqrt(variance) / meanTop16 : 1;

  // Ideal top-11 share is ~60–70%; >85% signals heavy overuse, <50% signals chaotic churn
  const idealShareDeviation = Math.abs(top11SharePct - 66);
  const shareScore = 94 - idealShareDeviation * 1.45;
  const cvBonus = (0.45 - cv) * 28;
  const score = clampScore(shareScore + cvBonus);

  const rationale = `Top 11 played ${Math.round(top11SharePct)}% of competitive minutes across ${withMinutes.length} used squad players.`;

  return {
    id: 'squad_rotation',
    label: 'Squad Rotation',
    weight,
    available: true,
    score,
    grade: mapScoreToSeasonGrade(score),
    rationale,
  };
}

function scoreFinancesAndWages(input: ManagerReportCardInput): ManagerSubjectGrade {
  const weight = 0.15;
  const wagePayroll =
    typeof input.finances?.wagePayrollWeekly === 'number' &&
    Number.isFinite(input.finances.wagePayrollWeekly) &&
    input.finances.wagePayrollWeekly >= 0
      ? input.finances.wagePayrollWeekly
      : null;
  const wageBudget =
    typeof input.finances?.wageBudgetWeekly === 'number' &&
    Number.isFinite(input.finances.wageBudgetWeekly) &&
    input.finances.wageBudgetWeekly > 0
      ? input.finances.wageBudgetWeekly
      : null;
  const balance =
    typeof input.finances?.balance === 'number' && Number.isFinite(input.finances.balance)
      ? input.finances.balance
      : typeof input.bankBalance === 'number' && Number.isFinite(input.bankBalance)
        ? input.bankBalance
        : null;
  const runwayLower = (input.runwayLabel ?? '').toLowerCase();
  const runwayState: 'healthy' | 'warning' | 'critical' | null = runwayLower.includes('healthy')
    ? 'healthy'
    : runwayLower.includes('warning')
      ? 'warning'
      : runwayLower.includes('critical')
        ? 'critical'
        : null;
  const hasWageRatio = wagePayroll !== null && wageBudget !== null;

  if (!hasWageRatio && balance === null && runwayState === null) {
    return {
      id: 'finances_and_wages',
      label: 'Finances & Wages',
      weight,
      available: false,
      score: null,
      grade: null,
      rationale: 'No decoded wage budget or club balance available for financial grading.',
    };
  }

  let rawScore = 72;
  const notes: string[] = [];

  if (hasWageRatio) {
    const usagePct = (wagePayroll / wageBudget) * 100;
    if (usagePct <= 85) {
      rawScore = 90 - Math.max(0, 50 - usagePct) * 0.15;
    } else if (usagePct <= 100) {
      rawScore = 90 - (usagePct - 85) * 1.1;
    } else {
      rawScore = 73 - (usagePct - 100) * 1.8;
    }
    notes.push(`${Math.round(usagePct)}% wage budget used`);
  }

  if (runwayState === 'healthy') {
    rawScore += 6;
    notes.push('healthy runway');
  } else if (runwayState === 'warning') {
    rawScore -= 10;
    notes.push('runway warning');
  } else if (runwayState === 'critical') {
    rawScore -= 24;
    notes.push('critical runway');
  }

  if (balance !== null) {
    if (balance < 0) {
      rawScore -= 16;
    } else if (balance > 0 && wageBudget === null) {
      rawScore += 8;
    }
    if (notes.length < 2) {
      const currency = input.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
      notes.push(`balance ${formatClubMoney(balance, currency)}`);
    }
  }

  const score = clampScore(rawScore);
  return {
    id: 'finances_and_wages',
    label: 'Finances & Wages',
    weight,
    available: true,
    score,
    grade: mapScoreToSeasonGrade(score),
    rationale: `${notes.join(', ').replace(/^./, (c) => c.toUpperCase())}.`,
  };
}

function scoreRecruitmentEfficiency(
  activePlayers: ReadonlyArray<PlayerRecord>,
  isFastSync: boolean,
): ManagerSubjectGrade {
  const weight = 0.15;
  const rated = activePlayers.filter(
    (p) =>
      typeof p.rating === 'number' && Number.isFinite(p.rating) && p.rating > 0 && p.minutes >= 180,
  );
  if (rated.length === 0) {
    return {
      id: 'recruitment_efficiency',
      label: 'Recruitment Efficiency',
      weight,
      available: false,
      score: null,
      grade: null,
      rationale: isFastSync
        ? 'Player match ratings await a Full Sync.'
        : 'Need rated active squad players (180+ mins) to evaluate recruitment efficiency.',
    };
  }

  const hits = rated.filter((p) => (p.rating ?? 0) >= 6.95);
  const hitRate = hits.length / rated.length;
  const avgRating = rated.reduce((sum, p) => sum + (p.rating ?? 0), 0) / rated.length;
  const avgStars =
    rated.reduce(
      (sum, p) =>
        sum + (typeof p.ability === 'number' && Number.isFinite(p.ability) ? p.ability : 0),
      0,
    ) / rated.length;

  // Reward high hit rate, strong average rating, and efficient wage distribution
  const wages = rated
    .map((p) => resolveClubWeeklyWageShare(p))
    .filter((w): w is number => w !== null && w > 0);
  const medianWage =
    wages.length > 0 ? [...wages].sort((a, b) => a - b)[Math.floor(wages.length / 2)] : null;
  const valueHits =
    medianWage !== null
      ? rated.filter((p) => {
          const w = resolveClubWeeklyWageShare(p);
          return (p.rating ?? 0) >= 7.0 && w !== null && w <= medianWage;
        }).length
      : 0;
  const valueBonus = medianWage !== null ? Math.min(8, (valueHits / rated.length) * 18) : 0;

  const rawScore =
    36 + hitRate * 38 + (avgRating - 6.75) * 32 + Math.min(6, avgStars * 1.4) + valueBonus;
  const score = clampScore(rawScore);

  const rationale = `${hits.length} of ${rated.length} regular players rated 6.95+ (${avgRating.toFixed(2)} squad avg).`;

  return {
    id: 'recruitment_efficiency',
    label: 'Recruitment Efficiency',
    weight,
    available: true,
    score,
    grade: mapScoreToSeasonGrade(score),
    rationale,
  };
}

function readFiniteMinutes(minutes: unknown): number {
  return typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
}

function buildManagerStyleFingerprint(
  activePlayers: ReadonlyArray<PlayerRecord>,
  subjects: ReadonlyArray<ManagerSubjectGrade>,
  saveDate?: string | null,
  isFastSync = false,
): ManagerStyleFingerprint {
  const totalMinutes = activePlayers.reduce((sum, p) => sum + readFiniteMinutes(p.minutes), 0);
  const u21Players = activePlayers.filter((p) => isAgeAtMost(p.age, 21));
  const u21Minutes = u21Players.reduce((sum, p) => sum + readFiniteMinutes(p.minutes), 0);
  const vetPlayers = activePlayers.filter((p) => {
    const age = readValidAge(p.age);
    return age !== null && age >= 28;
  });
  const vetMinutes = vetPlayers.reduce((sum, p) => sum + readFiniteMinutes(p.minutes), 0);

  // 1. Youth Recruitment: share of U23 players in the active squad (scaled so 50% -> ~90)
  const u23Count = activePlayers.filter((p) => isAgeAtMost(p.age, 23)).length;
  const youthRecruitment =
    activePlayers.length > 0 ? clampScore((u23Count / activePlayers.length) * 165) : 0;

  // 2. Signing Hit Rate: % of rated regular players (>= 180 mins) delivering >= 6.90 rating
  const ratedRegulars = activePlayers.filter(
    (p) =>
      typeof p.rating === 'number' &&
      Number.isFinite(p.rating) &&
      p.rating > 0 &&
      readFiniteMinutes(p.minutes) >= 180,
  );
  const hitCount = ratedRegulars.filter((p) => (p.rating ?? 0) >= 6.9).length;
  const signingHitRate =
    ratedRegulars.length > 0 ? clampScore((hitCount / ratedRegulars.length) * 100) : 0;

  // 3. Squad Growth: headroom (potential - ability stars) + U23 high-potential ratio
  const withStars = activePlayers.filter(
    (p) =>
      typeof p.ability === 'number' &&
      Number.isFinite(p.ability) &&
      p.ability > 0 &&
      typeof p.potential === 'number' &&
      Number.isFinite(p.potential) &&
      p.potential > 0,
  );
  const avgHeadroom =
    withStars.length > 0
      ? withStars.reduce((sum, p) => sum + Math.max(0, p.potential - p.ability), 0) /
        withStars.length
      : 0;
  const squadGrowth = withStars.length > 0 ? clampScore(32 + avgHeadroom * 52) : 0;

  // 4. U21 Minutes Share: scaled so 35% U21 minutes = 95
  const u21MinutesShare = totalMinutes > 0 ? clampScore((u21Minutes / totalMinutes) * 270) : 0;

  // 5. Core Retention: share of evaluable top-14 minute earners with >= 18 months contract left
  const corePlayers = [...activePlayers]
    .sort((a, b) => readFiniteMinutes(b.minutes) - readFiniteMinutes(a.minutes))
    .slice(0, Math.min(14, activePlayers.length));
  let evaluableCore = 0;
  let retainedCore = 0;
  for (const p of corePlayers) {
    if (p.onLoan) {
      evaluableCore += 1;
      continue;
    }
    const monthsLeft = resolvePlayerContractMonthsLeft(p, saveDate);
    if (monthsLeft === null) continue;
    evaluableCore += 1;
    if (monthsLeft >= 18) {
      retainedCore += 1;
    }
  }
  const coreRetention = evaluableCore > 0 ? clampScore((retainedCore / evaluableCore) * 100) : 0;

  // 6. Veteran Minutes Share: share of 28+ competitive minutes (scaled so 55% = 95)
  const veteranMinutesShare = totalMinutes > 0 ? clampScore((vetMinutes / totalMinutes) * 175) : 0;

  const axes: ManagerFingerprintAxis[] = [
    {
      id: 'youth_recruitment',
      label: 'Youth Recruitment',
      shortLabel: 'Youth Rec.',
      value: youthRecruitment,
    },
    {
      id: 'signing_hit_rate',
      label: 'Signing Hit Rate',
      shortLabel: 'Hit Rate',
      value: isFastSync ? 0 : signingHitRate,
      ...(isFastSync ? { pending: true } : {}),
    },
    { id: 'squad_growth', label: 'Squad Growth', shortLabel: 'Growth', value: squadGrowth },
    {
      id: 'u21_minutes_share',
      label: 'U21 Minutes Share',
      shortLabel: 'U21 Mins',
      value: isFastSync ? 0 : u21MinutesShare,
      ...(isFastSync ? { pending: true } : {}),
    },
    {
      id: 'core_retention',
      label: 'Core Retention',
      shortLabel: 'Retention',
      value: coreRetention,
    },
    {
      id: 'veteran_minutes_share',
      label: 'Veteran Minutes Share',
      shortLabel: 'Vet. Mins',
      value: isFastSync ? 0 : veteranMinutesShare,
      ...(isFastSync ? { pending: true } : {}),
    },
  ];

  if (isFastSync) {
    return {
      archetype: 'Balanced Builder',
      summary: 'Style fingerprint awaits match minutes and ratings from a Full Sync.',
      axes,
      statsPending: true,
    };
  }

  const financesScore = subjects.find((s) => s.id === 'finances_and_wages')?.score ?? null;
  const resultsScore = subjects.find((s) => s.id === 'results_vs_expectation')?.score ?? null;

  let archetype: ManagerArchetypeLabel = 'Balanced Builder';
  let summary = 'Balances competitive results, squad continuity, and measured youth integration.';

  if (u21MinutesShare >= 65 && (youthRecruitment >= 60 || squadGrowth >= 65)) {
    archetype = 'Academy Architect';
    summary =
      'Develops U21 talent with heavy competitive minutes while growing long-term squad value.';
  } else if (veteranMinutesShare >= 60 && (resultsScore === null || resultsScore >= 72)) {
    archetype = 'Win-Now Tactician';
    summary = 'Leans on experienced 28+ performers to maximize immediate competitive results.';
  } else if (signingHitRate >= 72 && (financesScore === null || financesScore >= 76)) {
    archetype = 'Value Hunter';
    summary = 'Extracts high matchday output from disciplined wage spend and high-hit recruitment.';
  } else if (coreRetention >= 75 && signingHitRate >= 65) {
    archetype = 'Squad Stabilizer';
    summary =
      'Protects a settled starting core on long-term contracts for steady season-on-season output.';
  }

  return { archetype, summary, axes };
}

export function buildManagerReportCard(input: ManagerReportCardInput): ManagerReportCard {
  const statsPending = Boolean(input.isFastSync);
  const activePlayers = input.players.filter((p) => isActiveClubPlayer(p));

  const subjects: ManagerSubjectGrade[] = [
    scoreResultsVsExpectation(input),
    scoreYouthPathway(activePlayers, statsPending),
    scoreLoanees(input.loanedOutGrades, statsPending, input.rawLoaneeCount ?? 0),
    scoreSquadRotation(activePlayers, statsPending),
    scoreFinancesAndWages(input),
    scoreRecruitmentEfficiency(activePlayers, statsPending),
  ];

  const availableSubjects = subjects.filter(
    (s): s is ManagerSubjectGrade & { score: number; grade: ManagerGradeLetter } =>
      s.available && s.score !== null && s.grade !== null,
  );

  const totalWeight = availableSubjects.reduce((sum, s) => sum + s.weight, 0);
  const overallScore =
    !statsPending && totalWeight > 0
      ? clampScore(availableSubjects.reduce((sum, s) => sum + s.score * s.weight, 0) / totalWeight)
      : null;
  const overallGrade = overallScore !== null ? mapScoreToSeasonGrade(overallScore) : null;

  const sortedByScore = statsPending
    ? []
    : [...availableSubjects].sort((a, b) => b.score - a.score || b.weight - a.weight);
  const strongest = sortedByScore[0] ?? null;
  const weakest = sortedByScore.length >= 2 ? sortedByScore[sortedByScore.length - 1] : null;

  const fingerprint = buildManagerStyleFingerprint(
    activePlayers,
    subjects,
    input.saveDate,
    statsPending,
  );

  return {
    statsPending,
    overallScore,
    overallGrade,
    availableSubjectCount: availableSubjects.length,
    totalSubjectCount: subjects.length,
    strongest,
    weakest,
    subjects,
    fingerprint,
  };
}
