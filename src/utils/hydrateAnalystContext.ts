/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FM27_GUIDANCE_REGISTRY } from '../data/fm27GuidanceRegistry';
import { isSuspensionActiveForCompetition } from './suspensionHelpers';
import { buildSaveDataQualityReport, formatSaveDataQualityForAnalyst } from './saveDataQuality';
import { normalizeJobVacancy, normalizePositiveClubReputation } from './jobVacancies';
import { buildSponsorshipPanelRows, filterUsableSponsorshipDeals } from './clubFinances';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatMonthlyMoney,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { formatAge, formatNation } from './displayValue';
import { formatAnalystMatchOutcomeSuffix } from './matchScopeHelpers';
import { formatContractClauseSummary } from './contractClauseFormat';
import { formatClubFacilitiesSummary } from './clubGovernanceAndTactics';
import { formatMatchPrepContextForAnalyst } from './fixtureRunIn';
import { scrubRawCaPaTokens } from './caPaPrivacy';
import {
  formatFinancialRunwayMonthsLabel,
  formatOptionalShortlistWage,
} from './analystContextGuards';
import type {
  ActiveSuspensionRecord,
  CompetitionRegistrationRules,
  FinancialRunway,
  RecruitmentTarget,
} from '../types/fmSave';
import type { PlayerRecord } from '../types/fm27';
import type { DecodedFmSavePayload } from './fmSaveHydrator';

export interface AnalystSaveContextInput {
  decoded: DecodedFmSavePayload;
  saveDateLabel: string;
  nextFixtureLabel: string | null;
  leagueStandingLabel: string | null;
  wageComplianceLabel: string | null;
  balanceLabel: string | null;
  financialRunway: FinancialRunway | null;
  changedPlayers: Array<{ name: string; changes: string[] }>;
  removedPlayers: PlayerRecord[];
  newlyAddedCount: number;
  recruitmentTargets: RecruitmentTarget[];
  suspensions: ActiveSuspensionRecord[];
  currencySymbol?: CurrencySymbol;
}

/**
 * Competition rules arrive as a loose record from the reader; normalise them once
 * so the prompt and the hydrated payload show the same numbers.
 */
export function resolveCompetitionRules(
  decoded: Pick<DecodedFmSavePayload, 'competitionRules' | 'leagueStanding'>,
): CompetitionRegistrationRules | null {
  const rawRules = decoded.competitionRules as Partial<CompetitionRegistrationRules> | undefined;
  if (
    !rawRules ||
    (!rawRules.competitionName &&
      rawRules.maxSquadSize === undefined &&
      rawRules.matchdaySubsLimit === undefined)
  ) {
    return null;
  }
  const num = (value: unknown): number | null => (typeof value === 'number' ? value : null);
  return {
    competitionName:
      typeof rawRules.competitionName === 'string'
        ? rawRules.competitionName
        : decoded.leagueStanding?.competitionName || null,
    maxSquadSize: num(rawRules.maxSquadSize),
    minHomegrownClub: num(rawRules.minHomegrownClub),
    minHomegrownNation: num(rawRules.minHomegrownNation),
    maxForeignPlayers: num(rawRules.maxForeignPlayers),
    u21Exempt: typeof rawRules.u21Exempt === 'boolean' ? rawRules.u21Exempt : null,
    matchdaySubsLimit: num(rawRules.matchdaySubsLimit),
    fixturesPerClub: num(rawRules.fixturesPerClub),
    promotionPlaces: num(rawRules.promotionPlaces),
    playoffPlaces: num(rawRules.playoffPlaces),
    relegationPlaces: num(rawRules.relegationPlaces),
    prizeMoney: num(rawRules.prizeMoney),
    rounds: num(rawRules.rounds),
  };
}

/**
 * Reader warnings plus the sponsorship date-reversal note, deduplicated so the
 * same line never appears twice in the prompt.
 */
export function collectExtractionWarnings(
  decoded: Pick<DecodedFmSavePayload, 'extractionWarnings' | 'warnings' | 'sponsorships'>,
): string[] {
  const reordered = (Array.isArray(decoded.sponsorships) ? decoded.sponsorships : []).filter(
    (deal) => (deal as { dates_reordered?: boolean } | null)?.dates_reordered === true,
  );
  const sponsorshipWarnings =
    reordered.length > 0
      ? [
          `sponsorships: fmsave reversed the stored dates of ${reordered.length} ended FM27 contract(s) using the financial term — start and end are swapped for those rows, so read the dates with that in mind`,
        ]
      : [];
  return Array.from(
    new Set([
      ...(Array.isArray(decoded.extractionWarnings) ? decoded.extractionWarnings : []),
      ...(Array.isArray(decoded.warnings) ? decoded.warnings : []),
      ...sponsorshipWarnings,
    ]),
  );
}

/**
 * The block the Tactical Analyst reads about a freshly imported save. It carries
 * match results, availability and club context, never raw CA/PA.
 */
export function buildAnalystSaveContext({
  decoded,
  saveDateLabel,
  nextFixtureLabel,
  leagueStandingLabel,
  wageComplianceLabel,
  balanceLabel,
  financialRunway,
  changedPlayers,
  removedPlayers,
  newlyAddedCount,
  recruitmentTargets,
  suspensions: activeSuspensionsList,
  currencySymbol: explicitCurrencySymbol,
}: AnalystSaveContextInput): string {
  const currencySymbol =
    explicitCurrencySymbol ??
    resolveCurrencySymbol(balanceLabel, wageComplianceLabel) ??
    DEFAULT_CURRENCY_SYMBOL;
  const upcomingFixtures = Array.isArray(decoded.upcomingFixtures) ? decoded.upcomingFixtures : [];
  const playedMatches = Array.isArray(decoded.playedMatches) ? decoded.playedMatches : [];
  const activeInjuries = Array.isArray(decoded.activeInjuries) ? decoded.activeInjuries : [];
  const mentoring = Array.isArray(decoded.mentoring) ? decoded.mentoring : [];
  const decodedPlayers = Array.isArray(decoded.players) ? decoded.players : [];
  const meta = decoded.meta ?? ({} as Partial<DecodedFmSavePayload['meta']>);
  const safeSuspensions = Array.isArray(activeSuspensionsList) ? activeSuspensionsList : [];
  const safeChangedPlayers = Array.isArray(changedPlayers) ? changedPlayers : [];
  const safeRemovedPlayers = Array.isArray(removedPlayers) ? removedPlayers : [];
  const safeRecruitmentTargets = Array.isArray(recruitmentTargets) ? recruitmentTargets : [];
  const nextFixtureCompetition = upcomingFixtures[0]?.competition || null;

  const playedLines = playedMatches
    .map((m) => {
      const outcomeSuffix = formatAnalystMatchOutcomeSuffix({
        competition: m.competition,
        date: m.dateDmy || m.dateIso || '',
        result: m.result,
        wentToExtraTime: m.wentToExtraTime,
      });
      const xgAgainstLabel =
        typeof m.xGAgainst === 'number' && Number.isFinite(m.xGAgainst)
          ? m.xGAgainst.toFixed(2)
          : '?';
      return (
        `- ${m.dateDmy || m.dateIso} [${m.competition}] vs ${m.opponent} (${m.venue}): ${m.result} ${m.score}${outcomeSuffix}` +
        (typeof m.xGFor === 'number' && Number.isFinite(m.xGFor)
          ? ` | xG ${m.xGFor.toFixed(2)} - ${xgAgainstLabel} | Poss ${m.possession ?? '?'}% | Shots ${m.shotsFor ?? '?'} vs ${m.shotsAgainst ?? '?'} | CCC ${m.cccFor ?? '?'}-${m.cccAgainst ?? '?'}`
          : '')
      );
    })
    .join('\n');

  const upcomingLines = upcomingFixtures
    .map(
      (f) =>
        `- ${f.dateDmy || f.dateIso}: [${f.competition}] vs ${f.opponent} (${f.venue === 'H' ? 'Home' : 'Away'})`,
    )
    .join('\n');

  const injuryLines =
    activeInjuries.length > 0
      ? activeInjuries
          .map(
            (i) =>
              `- ${i.playerName || 'Player'}: ${i.typeName} (${i.severity || i.kind}, ${
                i.expectedReturn ? `expected return ${i.expectedReturn}` : i.date || 'active'
              })`,
          )
          .join('\n')
      : '- No active injuries reported in save.';

  const suspensionLines =
    safeSuspensions.length > 0
      ? safeSuspensions
          .map((b) => {
            const blocksNext = isSuspensionActiveForCompetition(b, nextFixtureCompetition);
            return blocksNext
              ? `- ${b.playerName}: BANNED FOR NEXT MATCH (${b.matchesRemaining}m remaining · ${b.competitionName} [${b.scope}] · ${b.reason}) — DO NOT SELECT AS STARTER`
              : `- ${b.playerName}: OTHER-COMPETITION BAN ONLY (${b.matchesRemaining}m in ${b.competitionName} [${b.scope}] · ${b.reason}) — AVAILABLE FOR NEXT MATCH (${nextFixtureCompetition})`;
          })
          .join('\n')
      : '- No active disciplinary suspensions.';

  const mentoringLines =
    mentoring.length > 0
      ? mentoring
          .map((m) => `- ${m.label}: ${(Array.isArray(m.members) ? m.members : []).join(', ')}`)
          .join('\n')
      : '- No mentoring groups returned by reader.';

  const diffLines =
    safeChangedPlayers.length > 0
      ? safeChangedPlayers
          .slice(0, 20)
          .map((c) => `- ${c.name}: ${c.changes.join(', ')}`)
          .join('\n')
      : '- Baseline synced directly from .fm save.';

  const runwayLine = financialRunway
    ? `Financial Runway: ${financialRunway.status} (${formatFinancialRunwayMonthsLabel(financialRunway.runwayMonths, 'long')} · Monthly Burn: ${formatMonthlyMoney(financialRunway.monthlyBurnRate, currencySymbol)})`
    : '';

  const facilitiesLine = decoded.facilities
    ? `Club Facilities: ${formatClubFacilitiesSummary(decoded.facilities)}`
    : '';

  const normalizedClubReputation = normalizePositiveClubReputation(decoded.meta?.clubReputation);
  const normalizedVacancies = (decoded.jobVacancies ?? []).map((v, index) =>
    normalizeJobVacancy(v, index, normalizedClubReputation),
  );
  const verifiedManagerVacancies = normalizedVacancies.filter(
    (v) => v.verifiedOpenManager === true || (v.roleCode === 16 && v.teamSlot === 0),
  );
  const formatCompactBudget = (amount: number | null | undefined): string | null => {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
    const abs = Math.abs(amount);
    const sign = amount < 0 ? '-' : '';
    if (abs >= 1_000_000) return `${sign}${currencySymbol}${(abs / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${sign}${currencySymbol}${Math.round(abs / 1_000)}K`;
    return `${sign}${currencySymbol}${Math.round(abs)}`;
  };
  const vacanciesLine =
    verifiedManagerVacancies.length > 0
      ? `Verified Open First-Team Manager Jobs (${verifiedManagerVacancies.length}): ${verifiedManagerVacancies
          .slice(0, 8)
          .map((v) => {
            const parts: string[] = [v.club || 'Club'];
            if (typeof v.clubReputation === 'number') {
              const deltaStr =
                typeof v.reputationDelta === 'number'
                  ? ` (${v.reputationDelta >= 0 ? '+' : ''}${v.reputationDelta})`
                  : '';
              parts.push(`Rep ${v.clubReputation.toLocaleString()}${deltaStr}`);
            }
            const budgetStr = formatCompactBudget(v.transferBudget);
            if (budgetStr) parts.push(`Budget ${budgetStr}`);
            const balStr = formatCompactBudget(v.balance);
            if (balStr) parts.push(`Bal ${balStr}`);
            if (v.realismTier) parts.push(v.realismTier);
            return parts.join(' · ');
          })
          .join('; ')}`
      : normalizedVacancies.length > 0
        ? `Job Centre Vacancies (${normalizedVacancies.length}; feed may include filled roles): ${normalizedVacancies
            .slice(0, 8)
            .map((v) => `${v.role || 'Staff'} at ${v.club || 'Club'}`)
            .join(', ')}`
        : '';

  const sponsorshipRows = buildSponsorshipPanelRows(
    filterUsableSponsorshipDeals(decoded.sponsorships) ?? [],
    currencySymbol,
  );
  const sponsorshipLine =
    sponsorshipRows.length > 0
      ? `Sponsorship Deals (${sponsorshipRows.length}): ${sponsorshipRows
          .slice(0, 8)
          .map(
            (row) =>
              `${row.name} ${row.annualValueLabel === '--' ? '--' : `${row.annualValueLabel}/yr`}`,
          )
          .join(', ')}`
      : '';

  const typedRules = resolveCompetitionRules(decoded);
  const rulesSummaryParts: string[] = [];
  if (typedRules?.maxSquadSize) rulesSummaryParts.push(`Max Squad ${typedRules.maxSquadSize}`);
  if (typedRules?.minHomegrownClub)
    rulesSummaryParts.push(`Min HGC ${typedRules.minHomegrownClub}`);
  if (typedRules?.minHomegrownNation)
    rulesSummaryParts.push(`Min HGN ${typedRules.minHomegrownNation}`);
  if (typedRules?.maxForeignPlayers)
    rulesSummaryParts.push(`Max Foreign ${typedRules.maxForeignPlayers}`);
  if (typedRules?.u21Exempt !== null && typedRules?.u21Exempt !== undefined) {
    rulesSummaryParts.push(`U21 Exempt: ${typedRules.u21Exempt ? 'Yes' : 'No'}`);
  }
  if (typedRules?.matchdaySubsLimit)
    rulesSummaryParts.push(`Subs Limit ${typedRules.matchdaySubsLimit}`);
  const rulesLine =
    rulesSummaryParts.length > 0
      ? `Registration & Competition Rules (${typedRules?.competitionName || 'League'}): ${rulesSummaryParts.join(' · ')}`
      : '';

  const leagueCompetitionName =
    typeof decoded.leagueStanding?.competitionName === 'string'
      ? decoded.leagueStanding.competitionName.trim()
      : '';
  const fullTableLines =
    decoded.leagueStanding?.rows && decoded.leagueStanding.rows.length > 0
      ? `\n=== FULL DOMESTIC LEAGUE TABLE (${leagueCompetitionName || 'League'}) ===\n${decoded.leagueStanding.rows
          .map(
            (r) =>
              `#${r.position} ${r.clubName} (${r.played}P ${r.won}W-${r.drawn}D-${r.lost}L, ${r.goalDifference >= 0 ? '+' : ''}${r.goalDifference}GD, ${r.points}Pts${r.form && r.form.length > 0 ? `, Form ${r.form.join('')}` : ''})`,
          )
          .join('\n')}\n`
      : '';

  const targetsSummary =
    safeRecruitmentTargets.length > 0
      ? `\n=== MANAGER'S IN-GAME FM27 SHORTLIST (${safeRecruitmentTargets.length} PLAYERS) ===\n${safeRecruitmentTargets
          .slice(0, 12)
          .map((t) => {
            const expiresTrimmed = typeof t.expires === 'string' ? t.expires.trim() : '';
            const expiryLabel = expiresTrimmed
              ? expiresTrimmed
              : typeof t.contractExpiryMonths === 'number' &&
                  Number.isFinite(t.contractExpiryMonths)
                ? `<=${t.contractExpiryMonths}m`
                : '';
            const clubStr = t.isFreeAgent
              ? 'Free Agent'
              : `${t.currentClub || 'Club'}${expiryLabel ? ` (Exp ${expiryLabel})` : ''}`;
            const valStr =
              typeof t.transferValue === 'number' &&
              t.transferValue > 0 &&
              t.transferValueState !== 'capped'
                ? ` · Val ${currencySymbol}${t.transferValue.toLocaleString()}`
                : '';
            const persStr = t.personality ? ` · ${t.personality}` : '';
            const rawWagePw =
              typeof t.currentWagePw === 'number' &&
              Number.isFinite(t.currentWagePw) &&
              t.currentWagePw > 0
                ? t.currentWagePw
                : t.demandedWageEur;
            const wageLabel = formatOptionalShortlistWage(rawWagePw, currencySymbol, {
              locale: true,
              prefix: 'Wage ~',
              fallback: '',
            });
            const wageStr = wageLabel ? ` · ${wageLabel}` : '';
            return `- ${t.name} (${t.primaryPosition}, Age ${formatAge(t.age)}, ${formatNation(t.nationality)}): ${clubStr}${valStr}${wageStr}${persStr}`;
          })
          .join('\n')}\n`
      : '';

  const mergedWarnings = collectExtractionWarnings(decoded);

  // Contract clauses are not part of the canonical squad profile line, so they travel here — only
  // for players that actually carry one, which keeps this a clause appendix rather than a second
  // squad table.
  const contractClauseLines = decodedPlayers
    .map((p) => {
      const cd = p.contractDetails;
      if (!cd) return null;
      const parts: string[] = [];
      if (cd.promisedPlayingTime) parts.push(`PT: ${cd.promisedPlayingTime}`);
      if (cd.optionalExtensionYears && cd.optionalExtensionYears > 0) {
        parts.push(`Club Opt +${cd.optionalExtensionYears}y`);
      }
      for (const rc of cd.releaseClauses || []) {
        parts.push(`${rc.type} ${formatClubMoney(rc.amount, currencySymbol)}`);
      }
      for (const oc of cd.otherClauses || []) {
        parts.push(formatContractClauseSummary(oc, currencySymbol));
      }
      return parts.length > 0 ? `- ${p.name}: ${parts.join(' · ')}` : null;
    })
    .filter((line): line is string => Boolean(line));

  const contractClauseBlock =
    contractClauseLines.length > 0
      ? `=== CONTRACT CLAUSES IN SAVE (${contractClauseLines.length} PLAYERS) ===\n${contractClauseLines.join('\n')}\n\n`
      : '';

  const usedFastSync = Boolean(decoded.fastSync ?? meta.fastSync ?? false);

  const matchPrepSummary = formatMatchPrepContextForAnalyst({
    upcomingFixtures,
    leagueStanding: decoded.leagueStanding ?? null,
    nextOpponentScout: decoded.nextOpponentScout ?? null,
    managedXiPlayers: null,
    isFastSync: usedFastSync,
  });
  const matchPrepBlock = matchPrepSummary ? `\n${matchPrepSummary.compactText}\n` : '';

  const dataQualityBlock = formatSaveDataQualityForAnalyst(buildSaveDataQualityReport(decoded));

  return scrubRawCaPaTokens(`[LIVE FULL .FM SAVE DECODED VIA FMSAVE ${meta.fmsaveVersion || 'unknown'} — PASS 0 & PASS 1 TIER-1 REAL IN-GAME DATA${usedFastSync ? ' · FAST SYNC MODE' : ''}]
Game: ${meta.game || 'FM27'} (Build ${meta.build || '--'}) | Save: ${meta.saveName || 'Unknown Save'}
EXACT CURRENT IN-GAME DATE: ${saveDateLabel}
Managed Club: ${meta.clubName || 'Managed Club'} (Manager: ${meta.managerName || 'Human Manager'})
${leagueStandingLabel ? `Live League Standing${leagueCompetitionName ? ` (${leagueCompetitionName})` : ''}: ${leagueStandingLabel}` : ''}
${decoded.leagueStanding?.nextOpponentStanding ? `Next Opponent Table Standing: ${decoded.leagueStanding.nextOpponentStanding.clubName} (#${decoded.leagueStanding.nextOpponentStanding.position}, ${decoded.leagueStanding.nextOpponentStanding.points} Pts, ${decoded.leagueStanding.nextOpponentStanding.goalDiff >= 0 ? '+' : ''}${decoded.leagueStanding.nextOpponentStanding.goalDiff} GD)` : ''}
${wageComplianceLabel ? `Live Finances: Balance ${balanceLabel} | Wages ${wageComplianceLabel}` : balanceLabel ? `Live Balance: ${balanceLabel}` : ''}
${runwayLine}
${facilitiesLine}
${sponsorshipLine}
${rulesLine}
${vacanciesLine}
${dataQualityBlock}
=== DIFFS AUTO-APPLIED TO SQUAD DATABASE (${safeChangedPlayers.length} PLAYERS UPDATED, ${safeRemovedPlayers.length} REMOVED, ${newlyAddedCount} NEW MATCHES LOGGED) ===
${diffLines}

=== RECENT PLAYED MATCHES (NEWEST FIRST) ===
${playedLines || 'None found'}

=== UPCOMING SCHEDULE FROM CURRENT IN-GAME DATE (${saveDateLabel}) ===
${upcomingLines || 'None found'}
${matchPrepBlock}
=== ACTIVE INJURIES ===
${injuryLines}

=== ACTIVE SUSPENSIONS (DO NOT SELECT BANNED STARTERS) ===
${suspensionLines}

=== LIVE MENTORING GROUPS IN SAVE ===
${mentoringLines}
${fullTableLines}
=== SQUAD DATA — SEE THE CANONICAL SQUAD PROFILES BLOCK ===
Per-player squad detail is NOT repeated here. It is carried once, by the live app context block
"SQUAD PROFILES & SEASON STATS (X OF N FULL POOL)" — the same pool the Squad tab renders, with star
ratings, contract/wage, Best Fit %, season stats, attributes, badges, traits, Last-5 form, suspensions
and injuries. Always quote squad counts from that block (Full Pool + First Team), never from an
earlier import summary.

${contractClauseBlock}${targetsSummary}${mergedWarnings.length > 0 ? `\n=== READER NOTES (NON-FATAL) ===\n${mergedWarnings.map((w) => `- ${w}`).join('\n')}\n` : ''}
ANALYST MISSION FOR THIS .FM SAVE DROP:
1. Acknowledge the exact in-game date (${saveDateLabel}), league position, recent results (never fabricate match-level xG or possession if not present in the save — cite the exact player season xG/xA and fixture scorelines), financial runway, and finances directly from the .fm file.
2. Audit player performance, attribute changes, Last-5 form trends, Scout Report Badges, traits, fatigue/minutes load, contract clauses/extensions, injuries, and active suspensions. NEVER select a BANNED player as a starter, and NEVER cite raw hidden CA/PA or raw hidden attribute numbers.
3. Produce a **COMPLETE ACTION PLAN FROM ${saveDateLabel} FORWARD**:
   - Exact Starting XI + Bench + substitution plan for the very next fixture (${nextFixtureLabel || 'next scheduled match'}), obeying the manager's active playbook and club rules (grounded in the decoded Dual-Phase IP/OOP tactic and rest-defence balance; ${FM27_GUIDANCE_REGISTRY.doubleGameweekRotation.shortDirective}).
   - Multi-match rotation & training schedule plan across the upcoming fixtures listed above.
   - Wage/contract/recruitment/mentoring actions to click before hitting Continue.
4. Populate the active structured JSON fields (inGameDate="${saveDateLabel}", analysisMarkdown, immediateClicks, and followUpQuestions) so ${meta.managerName || 'the manager'} gets an immediately actionable save checkpoint in the Command Hub.`);
}
