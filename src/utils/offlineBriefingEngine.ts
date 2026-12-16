import { MatchLogEntry, PlayerRecord } from '../types/fm27';
import {
  CustomSlotOverride,
  FormationPresetKey,
  isSuspensionActiveForCompetition,
  solveBestXi,
} from './bestXiSolver';
import { buildSquadTransferAudit } from './transferAudit';
import { buildDynamicSetPieceRoutines, computeCompetitiveSummary } from './fmSyncEngine';
import type { HydratedSaveState } from './fmSaveHydrator';
import {
  deriveFootballSeasonLabel,
  extractMatchSeasons,
  formatBucketCompactSummary,
  summarizeMatchesByScope,
} from './matchScopeHelpers';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
} from './clubGovernanceAndTactics';
import { loadTacticRoleOverrides } from './fm27TacticRoleInference';
import { loadFm27BinaryDictionary } from './fm27BinaryDictionary';
import {
  FM27_KNOWLEDGE_BASE,
  searchFm27KnowledgeBase,
  type Fm27KnowledgeEntry,
} from '../data/fm27KnowledgeBase';
import { FM27_GUIDANCE_REGISTRY } from '../data/fm27GuidanceRegistry';
import { checkFm27ResponseWarnings } from './fm27AccuracyCheck';
import { formatStarRating } from './formatting';
import { resolveSaveCompatibility } from './fm27SaveCompatibility';
import { filterKnowledgeEntriesForGrounding } from './knowledgeGrounding';
import { VERIFICATION_TIER_META } from './metricExplainers';

export type OfflineBriefingIntent =
  | 'tactics_and_xi'
  | 'contracts_and_transfers'
  | 'injuries_and_availability'
  | 'set_pieces'
  | 'form_and_finances'
  | 'playbook_guide'
  | 'full_briefing';

export interface OfflineBriefingInput {
  clubName: string;
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  hydratedFmSave?: HydratedSaveState | null;
  userQuery?: string;
  activeShape?: FormationPresetKey;
  customSlots?: CustomSlotOverride[];
  fallbackReason?: string;
}

export interface OfflineBriefingResponse {
  screenDetected: string;
  inGameDate: string;
  analysisMarkdown: string;
  immediateClicks: string[];
  followUpQuestions: string[];
  sourceCitations: string[];
  chronicleTitle: string;
  chronicleOutcomeMetric: string;
}

function sanitizeFallbackReason(reason?: string): string {
  const trimmed = (reason || '').trim().replace(/\.+$/, '');
  if (!trimmed) return '';
  if (
    /zero-api-key|api\s*key|gemini_api_key|static\s+(?:preview|host)|http\s+\d{3}|network\s+error/i.test(
      trimmed,
    )
  ) {
    return 'Live AI Analyst is unavailable right now';
  }
  return trimmed;
}

function extractSafePlaybookFacts(entry: Fm27KnowledgeEntry): string[] {
  const safeFacts = entry.keyFacts.filter((fact) => checkFm27ResponseWarnings(fact).passed);
  if (safeFacts.length > 0) return safeFacts.slice(0, 3);
  return checkFm27ResponseWarnings(entry.summary).passed ? [entry.summary] : [];
}

function resolveActiveSaveBuild(hydratedFmSave?: HydratedSaveState | null): string | null {
  const meta = hydratedFmSave?.decodedPayload?.meta;
  if (!meta) return null;
  return resolveSaveCompatibility(meta).build;
}

function searchGroundedKnowledgeEntries(
  query: string,
  limit: number,
  activeBuild: string | null = null,
): Fm27KnowledgeEntry[] {
  const raw = searchFm27KnowledgeBase(query, FM27_KNOWLEDGE_BASE.length);
  return filterKnowledgeEntriesForGrounding(raw, { activeBuild }).slice(0, Math.max(1, limit));
}

function formatKnowledgeCitation(entry: Fm27KnowledgeEntry): string {
  const tierLabel = VERIFICATION_TIER_META[entry.verificationTier].label;
  return `${tierLabel} · ${entry.category} (verified ${entry.lastVerifiedBuild})`;
}

/**
 * Classifies a manager's question so offline replies lead with the exact topic
 * requested instead of always printing a fixed 5-section dump.
 */
export function classifyOfflineBriefingIntent(
  userQuery?: string,
  activeBuild: string | null = null,
): OfflineBriefingIntent {
  const q = (userQuery || '').trim().toLowerCase();
  if (!q) return 'full_briefing';
  if (
    /^imported\s+.+analyse my squad/i.test(q) ||
    /\b(full\s+briefing|full\s+overview|overall\s+summary|audit\s+everything)\b/i.test(q)
  ) {
    return 'full_briefing';
  }

  // Playbook / FM27 rules / tactical guides
  if (
    /\b(playbook|bobby\s+dean|62m|75m|sub(?:stitution)?\s*(?:script|window)|patch\s*27|tactical\s+effectiveness|mentoring|counter(?:ing)?\s+(?:a\s+)?\d-\d-\d|how\s+(?:does|do)\b|explain\s+how\b|fm27\s+(?:rule|guide|mechanic|meta|attribute))\b/i.test(
      q,
    )
  ) {
    return 'playbook_guide';
  }

  // Set pieces
  if (
    /\b(set[- ]?pieces?|corners?|free[- ]?kicks?|penalt(?:y|ies)|throw[- ]?ins?|aerial\s+threat|near\s+post|inswing|takers?)\b/i.test(
      q,
    )
  ) {
    return 'set_pieces';
  }

  // Lineup / Best XI requests take priority even when mentioning "without injured or suspended players"
  if (
    /\b(best\s*xi|starting\s*xi|strongest\s+(?:ip\/oop\s+)?(?:xi|lineup|line-up)|who\s+should\s+start|lineup|line-up)\b/i.test(
      q,
    )
  ) {
    return 'tactics_and_xi';
  }

  // Injuries & availability
  if (
    /\b(injur(?:y|ies|ed)|suspend(?:ed|s)?|suspensions?|ban(?:s|ned)?|availab(?:le|ility)|fitness|medical|fatigue|concussion|recovery|double[- ]?gw|rotation\s+risk)\b/i.test(
      q,
    )
  ) {
    return 'injuries_and_availability';
  }

  // Contracts & transfers
  if (
    /\b(contracts?|expir(?:ing|es|y)|renew(?:al|s)?|release|sell|surplus|transfer(?:s|\s+list)?|loan(?:s|\s+out)?|shortlist|recruit(?:ment|ing)?|promote\s+youth)\b/i.test(
      q,
    )
  ) {
    return 'contracts_and_transfers';
  }

  // Form & finances
  if (
    /\b(financ(?:e|es|ial)|balance|wage(?:s|\s+spend|\s+budget)?|budget|runway|burn\s+rate|\bscr\b|form|results?|standing|league\s+table|points|\bxg\b|record|promise(?:s)?|board)\b/i.test(
      q,
    )
  ) {
    return 'form_and_finances';
  }

  // Broader tactics & role questions
  if (
    /\b(tactics?|tactical|\bxi\b|formation|4-3-3|4-2-3-1|3-5-2|4-4-2|ip\/oop|dual[- ]?phase|roles?|weak\s*spots?|pitch|flank|midfield|defence|defense|striker|goalkeeper|wing(?:er|back))\b/i.test(
      q,
    )
  ) {
    return 'tactics_and_xi';
  }

  if (searchGroundedKnowledgeEntries(q, 1, activeBuild).length > 0) {
    return 'playbook_guide';
  }

  return 'full_briefing';
}

function buildPlaybookOnlyBriefing(
  query: string,
  saveDate: string,
  fallbackReason?: string,
  activeBuild: string | null = null,
): OfflineBriefingResponse | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  let entries = searchGroundedKnowledgeEntries(trimmed, 3, activeBuild);
  if (
    entries.length === 0 &&
    classifyOfflineBriefingIntent(trimmed, activeBuild) === 'playbook_guide'
  ) {
    entries = searchGroundedKnowledgeEntries('dual phase tactics', 2, activeBuild);
  }
  if (entries.length === 0) return null;

  const primary = entries[0];
  const safeReason = sanitizeFallbackReason(fallbackReason);
  const lines: string[] = [];
  lines.push(`### ${primary.title}`);
  if (safeReason) {
    lines.push(`> *Local Tactical Briefing — ${safeReason}.*`);
  }
  lines.push('');

  for (const entry of entries) {
    const facts = extractSafePlaybookFacts(entry);
    if (entries.length > 1 && entry.id !== primary.id) {
      lines.push(`#### ${entry.title}`);
    }
    for (const fact of facts) {
      lines.push(`- ${fact}`);
    }
    lines.push('');
  }

  lines.push(
    "Import your `.fm` save file anytime to apply this guidance to your club's real squad and numbers.",
  );

  const citations = Array.from(new Set(entries.map(formatKnowledgeCitation)));

  return {
    screenDetected: `Local Briefing — ${primary.category}`,
    inGameDate: saveDate,
    analysisMarkdown: lines.join('\n').trim(),
    immediateClicks: [
      'Open Tactics to test your IP / OOP role pairings',
      'Import your .fm save to match your players to these roles',
    ],
    followUpQuestions: [
      'How does Tactical Effectiveness work in FM27?',
      'Show corner routine roles',
    ],
    sourceCitations: citations,
    chronicleTitle: `Local Playbook — ${primary.category}`,
    chronicleOutcomeMetric: 'Local Playbook',
  };
}

/**
 * Deterministic, 100% local FM27 Director of Football & Tactical Briefing engine.
 * Works fully offline, never fabricates data, and never exposes raw CA/PA.
 */
export function buildOfflineTacticalBriefing(input: OfflineBriefingInput): OfflineBriefingResponse {
  const club = input.clubName && input.clubName !== '--' ? input.clubName : 'Your Club';
  const saveDate = input.saveDate && input.saveDate !== '--' ? input.saveDate : '--';
  const activeBuild = resolveActiveSaveBuild(input.hydratedFmSave);
  const intent = classifyOfflineBriefingIntent(input.userQuery, activeBuild);

  // Zero fake/mock data guarantee: answer Playbook questions when asked, or return clean awaiting-save response.
  if (!input.players || input.players.length === 0) {
    const playbookReply = input.userQuery
      ? buildPlaybookOnlyBriefing(input.userQuery, saveDate, input.fallbackReason, activeBuild)
      : null;
    if (playbookReply) {
      return playbookReply;
    }

    return {
      screenDetected: 'Offline Briefing — Awaiting .fm Save',
      inGameDate: saveDate,
      analysisMarkdown: [
        '### Local Tactical Briefing',
        '',
        'No `.fm` save or squad export is loaded yet. Import your FM27 `.fm` save (or CSV/HTML export) above to unlock the full local Director of Football briefing, Dual-Phase IP/OOP Best XI solver, contract audit, and matchday prep.',
      ].join('\n'),
      immediateClicks: [
        'Drop your FM27 .fm save file into the Auto-Sync dropzone',
        'Or import a squad CSV/HTML view export for instant local analysis',
      ],
      followUpQuestions: [
        'Explain how Dual-Phase IP/OOP tactics work in FM27',
        'Run a local squad & contract audit after loading my save',
      ],
      sourceCitations: ['Hub · Auto-Sync'],
      chronicleTitle: 'Local Briefing — Awaiting .fm Save',
      chronicleOutcomeMetric: 'Offline',
    };
  }

  const hydrated = input.hydratedFmSave ?? null;
  const decoded = hydrated?.decodedPayload ?? null;
  const nextCompetitionName = decoded?.upcomingFixtures?.[0]?.competition ?? null;
  const activeSuspensions =
    hydrated?.activeSuspensions && hydrated.activeSuspensions.length > 0
      ? hydrated.activeSuspensions
      : input.players.flatMap((p) => p.activeSuspensions || []);

  // Match War Room & live Analyst: First-Team pool with injured & next-match-banned excluded
  const firstTeamPool = input.players.filter((p) => p.teamSlot === undefined || p.teamSlot === 0);
  const solverPool = firstTeamPool.length >= 11 ? firstTeamPool : input.players;

  const shape: FormationPresetKey = input.activeShape ?? '4-3-3 DM Wide';
  const bestXi = solveBestXi(solverPool, {
    shape,
    customSlots: input.customSlots,
    excludeInjured: true,
    excludeSuspended: true,
    activeSuspensions,
    nextCompetitionName,
  });

  // Match War Room & live Analyst: apply manual Pitch Builder playerId swaps on top of solved XI
  const effectiveStartingXi = bestXi.startingXI.map((slot) => {
    const override = input.customSlots?.find((c) => c.slotId === slot.slotId);
    if (!override?.playerId) return slot;
    const manualPlayer = input.players.find((p) => p.id === override.playerId);
    if (!manualPlayer) return slot;
    return {
      ...slot,
      player: manualPlayer,
      ipRole: override.ipRole || slot.ipRole,
      oopRole: override.oopRole || slot.oopRole,
    };
  });
  const setPiecePlan = buildDynamicSetPieceRoutines(input.players);

  const auditFinances =
    decoded?.finances || hydrated?.canonicalBalanceNum !== undefined
      ? {
          balanceNum: hydrated?.canonicalBalanceNum ?? decoded?.finances?.balance ?? null,
          wagePayrollWeekly: decoded?.finances?.wagePayrollWeekly ?? null,
          wageBudgetWeekly: decoded?.finances?.wageBudgetWeekly ?? null,
          transferBudgetRemaining: decoded?.finances?.transferBudgetRemaining ?? null,
          monthlyBurnRate: hydrated?.financialRunway?.monthlyBurnRate ?? null,
        }
      : undefined;

  const ls = decoded?.leagueStanding;
  const audit = buildSquadTransferAudit(
    input.players,
    saveDate,
    auditFinances,
    hydrated?.divisionBenchmarks ?? null,
    {
      competitionName:
        ls?.competitionName ??
        hydrated?.divisionBenchmarks?.competitionName ??
        hydrated?.competitionRules?.competitionName ??
        null,
      leaguePosition: ls?.position ?? null,
      totalClubs: ls?.totalTeams ?? hydrated?.divisionBenchmarks?.clubCount ?? null,
      points: ls?.points ?? null,
      played: ls?.played ?? null,
      competitionRules: hydrated?.competitionRules ?? null,
      transferWindowOpen:
        typeof decoded?.transferWindows?.isOpen === 'boolean'
          ? decoded.transferWindows.isOpen
          : null,
    },
  );

  const allMatches = input.matches || [];
  const { currentSeason } = extractMatchSeasons(allMatches, saveDate);
  const activeSeasonScope =
    currentSeason !== 'ALL' ? currentSeason : deriveFootballSeasonLabel(saveDate);
  const scopeBreakdown = summarizeMatchesByScope(
    allMatches,
    activeSeasonScope !== 'Unknown Season' ? activeSeasonScope : undefined,
  );
  const compSummary = computeCompetitiveSummary(allMatches, saveDate);

  const liveDict = loadFm27BinaryDictionary();
  const roleOverrides = loadTacticRoleOverrides();
  const lastTactic = decoded
    ? (buildLastMatchTacticBlueprint(decoded, input.players, 0, roleOverrides, liveDict) ??
      hydrated?.lastMatchTactic ??
      null)
    : (hydrated?.lastMatchTactic ?? null);
  const governance = decoded
    ? buildClubGovernanceState(decoded, input.players, liveDict)
    : (hydrated?.governance ?? null);

  const injuredLabels: string[] =
    decoded?.activeInjuries && decoded.activeInjuries.length > 0
      ? decoded.activeInjuries.slice(0, 5).map((i) => `${i.playerName || 'Player'} (${i.typeName})`)
      : input.players
          .filter((p) => p.status === 'Injured')
          .slice(0, 5)
          .map((p) => `${p.name} (${p.position})`);
  const injuredCount =
    decoded?.activeInjuries && decoded.activeInjuries.length > 0
      ? decoded.activeInjuries.length
      : input.players.filter((p) => p.status === 'Injured').length;
  const nextMatchBanned = input.players.filter((p) => {
    const pBans = activeSuspensions.filter(
      (b) =>
        (typeof p.uid === 'number' && b.playerUid === p.uid) ||
        (b.playerName && b.playerName.toLowerCase() === p.name.toLowerCase()),
    );
    return pBans.some((b) => isSuspensionActiveForCompetition(b, nextCompetitionName));
  });
  const otherCompBanned = input.players.filter((p) => {
    const pBans = activeSuspensions.filter(
      (b) =>
        (typeof p.uid === 'number' && b.playerUid === p.uid) ||
        (b.playerName && b.playerName.toLowerCase() === p.name.toLowerCase()),
    );
    return (
      pBans.length > 0 &&
      !pBans.some((b) => isSuspensionActiveForCompetition(b, nextCompetitionName))
    );
  });
  const expiringSoon = input.players
    .filter(
      (p) =>
        typeof p.contractExpiryMonths === 'number' &&
        p.contractExpiryMonths >= 0 &&
        p.contractExpiryMonths <= 6,
    )
    .sort((a, b) => (a.contractExpiryMonths ?? 99) - (b.contractExpiryMonths ?? 99));

  const weakSlots = effectiveStartingXi
    .filter((s) => !s.player || s.combinedFitPct < 60)
    .slice(0, 4);

  const sellCandidates = audit.playerAdvice.filter(
    (a) => a.verdict === 'Sell / Transfer List' || a.verdict === 'Let Expire',
  );
  const promoteYouth = audit.playerAdvice.filter((a) =>
    a.tags.some((t) => t.startsWith('Promote to Backup')),
  );
  const keepCount =
    (audit.countsByVerdict['Hold'] ?? 0) +
    (audit.countsByVerdict['Renew Now'] ?? 0) +
    (audit.countsByVerdict['Protect Youth Asset'] ?? 0);

  const safeFallbackReason = sanitizeFallbackReason(input.fallbackReason);
  const briefingSubtitle = safeFallbackReason
    ? `> *Local Tactical Briefing — ${safeFallbackReason}.*`
    : null;

  const snapshotLines: string[] = [
    `- **Save Date:** ${saveDate} | **Standing:** ${input.leagueStandingSub || '--'}`,
    `- **Finances:** Balance ${input.balance || '--'} | Wage Spend ${input.wageSpend || '--'}`,
  ];
  if (scopeBreakdown.competitive.played > 0) {
    const parts: string[] = [];
    if (scopeBreakdown.league.played > 0) {
      parts.push(`League: ${formatBucketCompactSummary(scopeBreakdown.league)}`);
    }
    if (scopeBreakdown.cup.played > 0) {
      parts.push(`Cup: ${formatBucketCompactSummary(scopeBreakdown.cup)}`);
    }
    if (scopeBreakdown.friendly.played > 0) {
      parts.push(`Friendlies (excluded): ${scopeBreakdown.friendly.played}GP`);
    }
    snapshotLines.push(
      `- **Competitive Record (${activeSeasonScope !== 'Unknown Season' ? activeSeasonScope : 'Current'}):** ${parts.join(' | ')}`,
    );
  } else if (compSummary.played > 0) {
    snapshotLines.push(
      `- **Competitive Record:** ${compSummary.wins}W-${compSummary.draws}D-${compSummary.losses}L (${compSummary.played} played, ${compSummary.points} pts, xG Diff ${compSummary.xgDiff >= 0 ? '+' : ''}${compSummary.xgDiff.toFixed(2)})`,
    );
  } else {
    snapshotLines.push('- **Competitive Record:** No competitive matches logged yet');
  }
  if (lastTactic) {
    snapshotLines.push(
      `- **Active Save Tactic (${lastTactic.tacticName}):** IP ${lastTactic.inPossessionFormation} / OOP ${lastTactic.outOfPossessionFormation} · ${lastTactic.mentality} (${lastTactic.styleName}) · Effectiveness ${lastTactic.tacticalEffectivenessScore}/100`,
    );
  }
  if (governance) {
    const atRisk = governance.playerPromiseAudits.filter(
      (a) => a.status === 'breached' || a.status === 'at_risk',
    );
    if (atRisk.length > 0) {
      snapshotLines.push(
        `- **Playing-Time Promise Risks (${atRisk.length}):** ${atRisk
          .slice(0, 4)
          .map(
            (a) => `${a.playerName} (${a.promisedPlayingTime}, ${a.actualMinutesSharePct}% mins)`,
          )
          .join(', ')}`,
      );
    }
  }

  const tacticsLines: string[] = [
    `- **Projected XI Role Fit:** ${Math.round(bestXi.averageFitPct)}/100 across ${effectiveStartingXi.filter((s) => s.player).length}/11 filled slots (First-Team fit & available)`,
  ];
  const xiLine = effectiveStartingXi
    .filter((s) => s.player)
    .map((s) => `${s.label}: ${s.player!.name} (${s.ipRole} / ${s.oopRole})`)
    .join(' · ');
  if (xiLine) {
    tacticsLines.push(`- **Starting XI:** ${xiLine}`);
  }
  if (weakSlots.length > 0) {
    tacticsLines.push('- **Positional Weak Spots:**');
    for (const slot of weakSlots) {
      if (!slot.player) {
        tacticsLines.push(
          `  - **${slot.label}** (${slot.ipRole} IP / ${slot.oopRole} OOP): Unfilled — recruitment priority`,
        );
      } else {
        tacticsLines.push(
          `  - **${slot.label}** (${slot.player.name}, ${formatStarRating(slot.player.ability)}): Fit ${Math.round(slot.combinedFitPct)}/100 for ${slot.ipRole} IP / ${slot.oopRole} OOP`,
        );
      }
    }
  } else {
    tacticsLines.push('- **Positional Weak Spots:** None — all 11 slots meet ≥ 60/100 role fit.');
  }

  const contractLines: string[] = [
    `- **Club & League Level Standard:** ${audit.leagueLevelCalibration.clubTierLabel} · Starter Floor ${audit.tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ (Key Attrs ≥ ${audit.leagueLevelCalibration.starterAttrBaseline}/20)`,
    `- **Squad Health:** ${keepCount} Core/Renew | ${sellCandidates.length} Sell/Release Candidates | ${audit.loanAdvice.developmentLoansOut.length} Dev Loans Out | ${expiringSoon.length} Expiring ≤ 6 Months`,
  ];
  for (const loanNote of audit.loanAdvice.strategyNotes.slice(0, 2)) {
    contractLines.push(`- **Loan Strategy:** ${loanNote}`);
  }
  if (expiringSoon.length > 0) {
    const topExpiring = expiringSoon
      .slice(0, 5)
      .map(
        (p) =>
          `${p.name} (${p.position}, ${formatStarRating(p.ability)}, ${p.contractExpiryMonths}m left)`,
      )
      .join(', ');
    contractLines.push(`- **Expiring Soon:** ${topExpiring}`);
  }
  if (sellCandidates.length > 0) {
    const topSell = sellCandidates
      .slice(0, 4)
      .map((c) => `${c.player.name} (${c.player.position}, ${c.headline})`)
      .join('; ');
    contractLines.push(`- **Wage / Surplus Review:** ${topSell}`);
  }
  if (promoteYouth.length > 0) {
    contractLines.push(
      `- **Promote to Backup (Do Not Loan Out):** ${promoteYouth
        .slice(0, 4)
        .map(
          (c) => `${c.player.name} (${c.player.position}, ${formatStarRating(c.player.ability)})`,
        )
        .join(', ')}`,
    );
  }

  const availabilityLines: string[] = [
    `- **Next Fixture:** ${input.nextFixture || '--'}${nextCompetitionName ? ` (${nextCompetitionName})` : ''}`,
    `- **Injuries (${injuredCount}):** ${
      injuredLabels.length > 0 ? injuredLabels.join(', ') : 'None reported'
    }`,
    `- **Suspended for Next Match (${nextMatchBanned.length}):** ${
      nextMatchBanned.length > 0
        ? nextMatchBanned
            .slice(0, 5)
            .map((p) => `${p.name} (${p.position})`)
            .join(', ')
        : 'None'
    }${
      otherCompBanned.length > 0
        ? ` | *Other-Comp Bans Only (Eligible Next Match): ${otherCompBanned
            .slice(0, 3)
            .map((p) => p.name)
            .join(', ')}*`
        : ''
    }`,
  ];

  const setPieceLines: string[] = [];
  if (setPiecePlan.aerialThreats.length > 0) {
    const aerialStr = setPiecePlan.aerialThreats
      .slice(0, 3)
      .map((a) => `${a.name} (JR ${a.jumpingReach})`)
      .join(', ');
    const ltStr = setPiecePlan.leftFootTakers
      .slice(0, 2)
      .map((t) => `${t.name} (Cor ${t.corners})`)
      .join(', ');
    const rtStr = setPiecePlan.rightFootTakers
      .slice(0, 2)
      .map((t) => `${t.name} (Cor ${t.corners})`)
      .join(', ');
    setPieceLines.push(
      `- **Set-Piece Specialists:** Aerial: ${aerialStr} | L-Foot: ${ltStr || '--'} | R-Foot: ${rtStr || '--'}`,
    );
  } else {
    setPieceLines.push(
      '- **Set-Piece Specialists:** No detailed Jumping Reach or Corner attributes detected yet.',
    );
  }

  const trainingLine =
    weakSlots.length > 0
      ? `- **Tactical Effectiveness Focus:** ${FM27_GUIDANCE_REGISTRY.tacticalEffectivenessFocus.shortDirective}`
      : `- **Recovery & Cohesion Focus:** ${FM27_GUIDANCE_REGISTRY.postMatchRecoveryBuffer.shortDirective}`;

  if (intent === 'tactics_and_xi') {
    const lines = [`### ${club} — Dual-Phase IP/OOP Best XI (${shape})`];
    if (briefingSubtitle) lines.push(briefingSubtitle);
    lines.push('', ...tacticsLines);
    if (lastTactic) {
      lines.push(
        `- **Active Save Tactic (${lastTactic.tacticName}):** IP ${lastTactic.inPossessionFormation} / OOP ${lastTactic.outOfPossessionFormation} · ${lastTactic.mentality} (${lastTactic.styleName}) · Effectiveness ${lastTactic.tacticalEffectivenessScore}/100`,
      );
    }
    lines.push(trainingLine);
    return {
      screenDetected: `Local Briefing — Tactics & XI (${shape})`,
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks: [
        weakSlots.length > 0
          ? `Inspect ${weakSlots[0].label} (${weakSlots[0].ipRole} IP / ${weakSlots[0].oopRole} OOP) in Tactical War Room`
          : 'Open Tactical War Room to review your IP/OOP Best XI for the next match',
        `Check availability ahead of ${input.nextFixture || 'the next fixture'}`,
      ],
      followUpQuestions: [
        'Who is injured or suspended for the next match?',
        'Who should take our corners and set pieces?',
      ],
      sourceCitations: ['Squad · Best XI', 'Tactics & Corners · Pitch XI'],
      chronicleTitle: `${club} Local Briefing — Tactics & XI`,
      chronicleOutcomeMetric: `XI Fit ${Math.round(bestXi.averageFitPct)}/100`,
    };
  }

  if (intent === 'contracts_and_transfers') {
    const lines = [
      `### ${club} — Contract, Loan & Transfer Audit (${audit.leagueLevelCalibration.standingContextLabel})`,
    ];
    if (briefingSubtitle) lines.push(briefingSubtitle);
    lines.push('', ...contractLines);
    const immediateClicks: string[] = [];
    if (expiringSoon.length > 0) {
      immediateClicks.push(
        `Review ${expiringSoon.length} expiring contract(s) (top priority: ${expiringSoon[0].name})`,
      );
    }
    if (sellCandidates.length > 0) {
      immediateClicks.push(
        `Audit ${sellCandidates.length} surplus/sell candidate(s) to free wage budget`,
      );
    }
    if (immediateClicks.length === 0) {
      immediateClicks.push('Open Transfers to review squad depth and contract horizons');
    }
    return {
      screenDetected: 'Local Briefing — Contracts & Transfers',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks,
      followUpQuestions: [
        'How are our finances and wage spend looking?',
        'Show my strongest IP/OOP lineup without injured or suspended players',
      ],
      sourceCitations: ['Transfers · Decisions', 'Squad · Roster'],
      chronicleTitle: `${club} Local Briefing — Contracts & Transfers`,
      chronicleOutcomeMetric: `${expiringSoon.length} Expiring`,
    };
  }

  if (intent === 'injuries_and_availability') {
    const lines = [`### ${club} — Availability & Next Match Prep`];
    if (briefingSubtitle) lines.push(briefingSubtitle);
    lines.push('', ...availabilityLines);
    lines.push(
      `- **Available XI Fit (${shape}):** ${Math.round(bestXi.averageFitPct)}/100 excluding injured and next-match suspended players.`,
    );
    return {
      screenDetected: 'Local Briefing — Injuries & Availability',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks: [
        'Verify your rotated XI in Tactical War Room before matchday',
        'Review player match load and recovery sessions ahead of the next fixture',
      ],
      followUpQuestions: [
        'Show my strongest IP/OOP lineup without injured or suspended players',
        'How do I manage double-gameweek fatigue and substitutions?',
      ],
      sourceCitations: ['Squad · Roster', 'Hub · Live Club Snapshot'],
      chronicleTitle: `${club} Local Briefing — Availability`,
      chronicleOutcomeMetric: `${injuredCount} Injured · ${nextMatchBanned.length} Banned`,
    };
  }

  if (intent === 'set_pieces') {
    const kbSetPieces = searchGroundedKnowledgeEntries('set pieces corners', 1, activeBuild)[0];
    const lines = [`### ${club} — Set-Piece Specialists & Routines`];
    if (briefingSubtitle) lines.push(briefingSubtitle);
    lines.push('', ...setPieceLines);
    if (kbSetPieces) {
      const tierLabel = VERIFICATION_TIER_META[kbSetPieces.verificationTier].label;
      for (const fact of extractSafePlaybookFacts(kbSetPieces).slice(0, 2)) {
        lines.push(`- **${tierLabel} (v${kbSetPieces.lastVerifiedBuild}):** ${fact}`);
      }
    }
    return {
      screenDetected: 'Local Briefing — Set Pieces',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks: [
        'Open Tactics & Corners → Set Pieces to assign inswinging corner takers',
        'Pair your top Jumping Reach targets at Near Post and central 6-yard zones',
      ],
      followUpQuestions: [
        'Show my strongest IP/OOP lineup without injured or suspended players',
        'Who is injured or suspended for the next match?',
      ],
      sourceCitations: [
        'Tactics & Corners · Set Pieces',
        ...(kbSetPieces ? [formatKnowledgeCitation(kbSetPieces)] : []),
      ],
      chronicleTitle: `${club} Local Briefing — Set Pieces`,
      chronicleOutcomeMetric: `${setPiecePlan.aerialThreats.length} Aerial Threats`,
    };
  }

  if (intent === 'form_and_finances') {
    const lines = [`### ${club} — Form, Standing & Finances Snapshot`];
    if (briefingSubtitle) lines.push(briefingSubtitle);
    lines.push('', ...snapshotLines);
    return {
      screenDetected: 'Local Briefing — Form & Finances',
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n'),
      immediateClicks: [
        'Open Hub → Finances to inspect wage room and financial runway',
        'Review recent competitive xG trends in Matches',
      ],
      followUpQuestions: [
        'Which expiring contracts should I renew vs. release?',
        'Show my strongest IP/OOP lineup without injured or suspended players',
      ],
      sourceCitations: ['Hub · Live Club Snapshot', 'Hub · Finances', 'Matches · Log'],
      chronicleTitle: `${club} Local Briefing — Form & Finances`,
      chronicleOutcomeMetric: input.leagueStandingSub || 'Updated',
    };
  }

  if (intent === 'playbook_guide') {
    const entries = searchGroundedKnowledgeEntries(
      input.userQuery || 'dual phase tactics',
      3,
      activeBuild,
    );
    const primary =
      entries[0] ?? searchGroundedKnowledgeEntries('dual phase tactics', 1, activeBuild)[0];
    const lines = [`### ${primary ? primary.title : 'FM27 Playbook Guidance'}`];
    if (briefingSubtitle) lines.push(briefingSubtitle);
    lines.push('');
    for (const entry of entries.slice(0, 2)) {
      if (entries.length > 1 && primary && entry.id !== primary.id) {
        lines.push(`#### ${entry.title}`);
      }
      for (const fact of extractSafePlaybookFacts(entry)) {
        lines.push(`- ${fact}`);
      }
      lines.push('');
    }
    lines.push(
      `**Applied to ${club}:** Current ${shape} projected XI fit is ${Math.round(bestXi.averageFitPct)}/100${lastTactic ? ` (active save tactic: ${lastTactic.tacticName}, effectiveness ${lastTactic.tacticalEffectivenessScore}/100)` : ''}.`,
    );
    const citations = Array.from(
      new Set([...entries.map(formatKnowledgeCitation), 'Squad · Best XI']),
    );
    return {
      screenDetected: `Local Briefing — ${primary ? primary.category : 'FM27 Playbook'}`,
      inGameDate: saveDate,
      analysisMarkdown: lines.join('\n').trim(),
      immediateClicks: [
        `Open Tactics to apply this Playbook rule to ${club}'s ${shape} setup`,
        weakSlots.length > 0
          ? `Inspect ${weakSlots[0].label} (${weakSlots[0].ipRole} IP / ${weakSlots[0].oopRole} OOP) in Tactical War Room`
          : 'Review Match Prep ahead of the next fixture',
      ],
      followUpQuestions: [
        'Show my strongest IP/OOP lineup without injured or suspended players',
        'Which expiring contracts should I renew vs. release?',
      ],
      sourceCitations: citations,
      chronicleTitle: `${club} Local Playbook Briefing`,
      chronicleOutcomeMetric: 'Local Playbook',
    };
  }

  // Full 5-section briefing (default when no specific intent is asked)
  const lines: string[] = [];
  lines.push(`### ${club} — Local Director of Football & Tactical Briefing`);
  if (briefingSubtitle) {
    lines.push(briefingSubtitle);
  }
  lines.push('');

  // 1. Club & Form Snapshot
  lines.push('#### 1. Club & Season Snapshot', ...snapshotLines, '');

  // 2. FM27 Dual-Phase IP/OOP Best XI & Weak Spots
  lines.push(`#### 2. FM27 Dual-Phase IP/OOP Best XI (${shape})`, ...tacticsLines, '');

  // 3. Contract, Loan & League-Calibrated Transfer Audit
  lines.push(
    `#### 3. Contract, Loan & Transfer Audit (${audit.leagueLevelCalibration.standingContextLabel})`,
    ...contractLines,
    '',
  );

  // 4. Availability, Set Pieces & Next Match Prep
  lines.push(
    '#### 4. Availability & Next Match Prep',
    ...availabilityLines,
    ...(setPiecePlan.aerialThreats.length > 0 ? setPieceLines : []),
    '',
  );

  // 5. FM27 Tactical Effectiveness Training Focus
  lines.push('#### 5. FM27 Tactical Effectiveness Weekly Focus', trainingLine);

  const immediateClicks: string[] = [];
  if (expiringSoon.length > 0) {
    immediateClicks.push(
      `Review ${expiringSoon.length} expiring contract(s) (top priority: ${expiringSoon[0].name})`,
    );
  }
  if (weakSlots.length > 0) {
    immediateClicks.push(
      `Inspect ${weakSlots[0].label} (${weakSlots[0].ipRole} IP / ${weakSlots[0].oopRole} OOP) in Tactical War Room`,
    );
  }
  if (sellCandidates.length > 0) {
    immediateClicks.push(
      `Audit ${sellCandidates.length} surplus/sell candidate(s) to free wage budget`,
    );
  }
  if (immediateClicks.length === 0) {
    immediateClicks.push('Open Tactical War Room to verify your IP/OOP Best XI for the next match');
  }

  return {
    screenDetected: 'Offline DoF & Tactical Briefing',
    inGameDate: saveDate,
    analysisMarkdown: lines.join('\n'),
    immediateClicks,
    followUpQuestions: [
      'Which expiring contracts should I renew vs. release?',
      'Show my strongest IP/OOP lineup without injured or suspended players',
    ],
    sourceCitations: [
      'Hub · Live Club Snapshot',
      'Squad · Roster',
      'Squad · Best XI',
      'Tactics & Corners · Set Pieces',
    ],
    chronicleTitle: `${club} Local Briefing`,
    chronicleOutcomeMetric: `XI Fit ${Math.round(bestXi.averageFitPct)}/100`,
  };
}
