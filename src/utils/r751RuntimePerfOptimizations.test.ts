/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { makeComponentHydratedSave, makeComponentSquad } from '../test/componentFixtures';
import type { PlayerRecord } from '../types/fm27';
import type { ClubGovernanceState, RecruitmentTarget } from '../types/fmSave';
import {
  BOARD_PROMISES_NONE_LABEL,
  OFF_SEASON_NO_FIXTURES_LABEL,
  PRE_SEASON_STANDING_LABEL,
  runPreFlightAnalystValidation,
  validateStructuralPreFlightAnalystState,
} from './analystPayload';
import {
  evaluatePlayerClubDna,
  evaluatePlayerClubDnaScore,
  loadPersistedClubDnaWeights,
} from './clubDnaEngine';
import { evaluateDualPhaseRoles } from './dualPhaseRoleEngine';
import { evaluateTargetEligibility, prepareFifaEligibilityContext } from './fifaEligibility';
import { buildOfflineTacticalBriefing } from './offlineBriefingEngine';
import {
  resolveOverlayPlayerBucket,
  resolveOverlayTargetBucket,
  scopeOverlayCandidateTargets,
} from './overlayShortlistScope';
import { buildScoutTargetPlayerRecord, classifyExactPositionSlot } from './recruitmentHelpers';
import {
  evaluateInGameShortlist,
  hasWarmShortlistEvaluationCache,
  mapExactSlotToBucketCode,
} from './shortlistAdviceEngine';
import { applyAgentQuotesToTargets, stabilizeQuotedTargets } from './shortlistAgentQuotes';
import {
  buildCompactShortlistSummaryBlock,
  SHORTLIST_FAST_PATH_TARGET_LIMIT,
} from './shortlistAnalystContext';
import {
  attachBidRealismToShortlistAudit,
  attachBidRealismToShortlistAuditAsync,
  evaluateLoanTermsRealism,
} from './shortlistBidRealism';
import {
  evaluateAndEnrichAnalystShortlist,
  evaluateAndEnrichAnalystShortlistAsync,
} from './analystRecruitmentHelpers';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';
import {
  buildSquadTransferAudit,
  buildTransferAuditLeagueContext,
  resolvePrimaryPositionBucket,
} from './transferAudit';

const POSITION_CYCLE = [
  'GK',
  'D (R)',
  'D (C)',
  'D (L)',
  'DM',
  'M (C)',
  'AM (C)',
  'AM (RL)',
  'ST (C)',
];

function makeTargets(count: number, startUid = 50_000): RecruitmentTarget[] {
  const baseAttrs = makeComponentSquad()[0].attributes;
  return Array.from({ length: count }, (_, idx) => {
    const pos = POSITION_CYCLE[idx % POSITION_CYCLE.length];
    return {
      uid: startUid + idx,
      name: `Shortlist Target ${idx + 1}`,
      age: 20 + (idx % 9),
      nationality: 'Belgium',
      primaryPosition: pos,
      currentClub: `Club ${idx % 12}`,
      currentWagePw: 800 + (idx % 6) * 250,
      transferValue: 150_000 + (idx % 8) * 75_000,
      transferValueState: 'ok',
      expires: '30/06/2028',
      isFreeAgent: idx % 7 === 0,
      contractExpiryMonths: 14,
      demandedWageEur: 900 + (idx % 6) * 250,
      personality: 'Resolute',
      attributes: {
        ...baseAttrs,
        pace: 10 + (idx % 8),
        stamina: 11 + (idx % 7),
        tackling: 10 + (idx % 7),
        passing: 10 + (idx % 8),
        decisions: 11 + (idx % 7),
      },
    };
  });
}

function makeGovernance(overrides: Partial<ClubGovernanceState> = {}): ClubGovernanceState {
  return {
    managerContract: {
      available: false,
      managerName: 'Coach',
      expires: null,
      jobSecurity: null,
    },
    boardObjectives: [],
    clubPromises: [],
    playerPromiseAudits: [],
    boardConfidence: { available: false, grade: null, summary: null },
    supporterConfidence: { available: false, grade: null, summary: null },
    promisesAtRiskCount: 0,
    seasonStatsAvailable: false,
    binaryProbedFields: [],
    unavailableNotes: [],
    ...overrides,
  };
}

function makeMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('R751 Optimization 1: Gate shortlist evaluation by query intent and share audit cache', () => {
  test('skips evaluateInGameShortlist on non-shortlist query with >40 targets and emits compact P1 block with bids & briefs', () => {
    const players = makeComponentSquad();
    const targets = makeTargets(SHORTLIST_FAST_PATH_TARGET_LIMIT + 20, 60_000);
    const baseSave = makeComponentHydratedSave({ updatedSquad: players });
    const hydratedFmSave = {
      ...baseSave,
      recruitmentTargets: targets,
      decodedPayload: {
        ...baseSave.decodedPayload!,
        recruitmentTargets: targets,
        activeTransferOffers: [
          {
            id: 1,
            playerUid: 60_001,
            playerName: 'Shortlist Target 2',
            fromClub: 'KVV Zelzate',
            toClub: 'Club 1',
            fee: 225_000,
            status: 'Offer Accepted',
            direction: 'incoming' as const,
          },
        ],
      },
    };

    const storage = makeMemoryStorage({
      fm27_shortlist_agent_quotes_v1: JSON.stringify({
        '60000': {
          targetUid: 60_000,
          dealType: 'permanent',
          quotedFee: 200_000,
          quotedWagePw: 1_200,
          interest: 'not_interested',
          updatedAt: '2026-12-23T00:00:00Z',
        },
      }),
    });

    const context = buildLiveTacticalAnalystContext({
      clubName: 'KVV Zelzate',
      managerName: 'Coach',
      saveDate: '14/03/2027',
      nextFixture: 'Rival FC (H)',
      leagueStandingSub: '#2 · 45 pts',
      wageSpend: '€18K / €22K',
      balance: '€1.2M',
      players,
      matches: [],
      hydratedFmSave,
      recruitmentCases: [
        {
          id: 'case-1',
          playerName: 'Shortlist Target 2',
          position: 'D (R)',
          age: 22,
          currentClub: 'Club 1',
          estimatedFee: '€225K',
          estimatedWagePw: 1100,
          expiresOn: '30/06/2028',
          stage: 'Scouted',
          interest: 'Interested',
          targetIpRole: 'Full-Back',
          targetOopRole: 'Holding Full-Back',
          notes: '',
          updatedAt: '2026-12-23',
        },
      ],
      userQuery: 'Who should start at right back against Rival FC?',
      recentHistory: [],
      storage,
    });

    // Must emit compact P1 header, active/excluded counts, prompt note, briefs, and transfer bids
    assert.match(context, /MANAGER'S IN-GAME FM27 SHORTLIST \(60 PLAYERS · 59 ACTIVE\)/);
    assert.match(context, /ask about the shortlist for full rankings/);
    assert.match(context, /1 shortlisted target excluded as Not Interested\/Dismissed/);
    assert.match(context, /Active Recruitment Briefs: D \(R\)\[Scouted\]: Shortlist Target 2/);
    assert.match(context, /Active Transfer Bids:/);

    // Confirm shortlist cache was NOT populated by the non-shortlist query
    const audit = buildSquadTransferAudit(
      players,
      '14/03/2027',
      {
        balanceNum:
          hydratedFmSave.canonicalBalanceNum ??
          hydratedFmSave.decodedPayload.finances?.balance ??
          null,
        wagePayrollWeekly: hydratedFmSave.decodedPayload.finances?.wagePayrollWeekly ?? null,
        wageBudgetWeekly: hydratedFmSave.decodedPayload.finances?.wageBudgetWeekly ?? null,
        transferBudgetRemaining:
          hydratedFmSave.decodedPayload.finances?.transferBudgetRemaining ?? null,
        balanceLabel: hydratedFmSave.balanceLabel || '€1.2M',
        wageSpendLabel: hydratedFmSave.wageComplianceLabel || '€18K / €22K',
        currencySymbol: '€',
        monthlyBurnRate: hydratedFmSave.financialRunway?.monthlyBurnRate ?? null,
      },
      hydratedFmSave.divisionBenchmarks ?? null,
      buildTransferAuditLeagueContext(hydratedFmSave),
    );
    assert.equal(
      hasWarmShortlistEvaluationCache({
        shortlistTargets: targets.slice(1),
        squadPlayers: players,
        audit,
        divisionBenchmarks: hydratedFmSave.divisionBenchmarks ?? null,
        lastMatchTactic: hydratedFmSave.lastMatchTactic ?? null,
        clubDnaWeights: loadPersistedClubDnaWeights(storage),
        transferBudgetRemaining:
          hydratedFmSave.decodedPayload.finances?.transferBudgetRemaining ?? null,
        managedClubCountry: hydratedFmSave.clubCountry ?? null,
        gameDateIso: hydratedFmSave.decodedPayload.meta?.gameDateIso ?? null,
      }),
      false,
    );

    // Focused recruitment query DOES evaluate and warm the cache, returning P0 shortlist rankings
    const focusedContext = buildLiveTacticalAnalystContext({
      clubName: 'KVV Zelzate',
      managerName: 'Coach',
      saveDate: '14/03/2027',
      nextFixture: 'Rival FC (H)',
      leagueStandingSub: '#2 · 45 pts',
      wageSpend: '€18K / €22K',
      balance: '€1.2M',
      players,
      matches: [],
      hydratedFmSave,
      recruitmentCases: [],
      userQuery: 'Who should I sign from my shortlist?',
      recentHistory: [],
      storage,
    });
    assert.match(focusedContext, /BUDGET-READY/);
    assert.match(focusedContext, /Attr key: P=Pace/);
  });

  test('buildCompactShortlistSummaryBlock formats singular/plural counts cleanly', () => {
    const [single] = makeTargets(1, 61_000);
    const block = buildCompactShortlistSummaryBlock({
      shortlistTargets: [single],
      recruitmentCases: [],
    });
    assert.equal(block.tier, 'P1');
    assert.match(block.fullText, /1 PLAYERS · 1 ACTIVE/);
    assert.match(block.fullText, /1 active shortlist player available/);
    assert.equal(block.compactText, undefined);
  });

  test('shared buildTransferAuditLeagueContext hits TRANSFER_AUDIT_CACHE and SHORTLIST_EVAL_CACHE across live & offline paths', () => {
    const players = makeComponentSquad();
    const targets = makeTargets(18, 62_000);
    const baseSave = makeComponentHydratedSave({ updatedSquad: players });
    const governance = makeGovernance({
      boardObjectives: [
        {
          id: 'obj-1',
          category: 'competition',
          title: 'League Finish',
          target: 'Finish Top Half',
          importance: 'Required',
          status: 'on_track',
          source: 'save_binary',
        },
      ],
      captaincy: {
        captainUid: Number(players[0].id) || 1,
        captainName: players[0].name,
        viceCaptainUid: Number(players[1].id) || 2,
        viceCaptainName: players[1].name,
      },
    });
    const hydratedFmSave = {
      ...baseSave,
      recruitmentTargets: targets,
      governance,
      decodedPayload: {
        ...baseSave.decodedPayload!,
        recruitmentTargets: targets,
        mentoring: [
          { groupNumber: 1, label: 'Group 1', members: [players[0].name, players[2].name] },
        ],
      },
    };

    const leagueCtx = buildTransferAuditLeagueContext(hydratedFmSave);
    assert.equal(leagueCtx.boardObjectiveSummary, 'Finish Top Half');
    assert.deepEqual(leagueCtx.captainNames, [players[0].name, players[1].name]);
    assert.equal(leagueCtx.mentoringGroups?.length, 1);

    const finances = {
      balanceNum:
        hydratedFmSave.canonicalBalanceNum ??
        hydratedFmSave.decodedPayload.finances?.balance ??
        null,
      wagePayrollWeekly: hydratedFmSave.decodedPayload.finances?.wagePayrollWeekly ?? null,
      wageBudgetWeekly: hydratedFmSave.decodedPayload.finances?.wageBudgetWeekly ?? null,
      transferBudgetRemaining:
        hydratedFmSave.decodedPayload.finances?.transferBudgetRemaining ?? null,
      balanceLabel: hydratedFmSave.balanceLabel || '€1.2M',
      wageSpendLabel: hydratedFmSave.wageComplianceLabel || '€18K / €22K',
      currencySymbol: '€' as const,
      monthlyBurnRate: hydratedFmSave.financialRunway?.monthlyBurnRate ?? null,
    };

    const auditA = buildSquadTransferAudit(
      players,
      '14/03/2027',
      finances,
      hydratedFmSave.divisionBenchmarks ?? null,
      buildTransferAuditLeagueContext(hydratedFmSave),
    );
    const auditB = buildSquadTransferAudit(
      players,
      '14/03/2027',
      finances,
      hydratedFmSave.divisionBenchmarks ?? null,
      buildTransferAuditLeagueContext(hydratedFmSave),
    );
    assert.equal(auditA, auditB);

    // Warm via live context (<=40 targets evaluates automatically), then verify SHORTLIST_EVAL_CACHE is warm
    buildLiveTacticalAnalystContext({
      clubName: 'KVV Zelzate',
      managerName: 'Coach',
      saveDate: '14/03/2027',
      nextFixture: 'Rival FC (H)',
      leagueStandingSub: '#2 · 45 pts',
      wageSpend: '€18K / €22K',
      balance: '€1.2M',
      players,
      matches: [],
      hydratedFmSave,
      liveLastMatchTactic: hydratedFmSave.lastMatchTactic ?? null,
      userQuery: 'Shortlist targets please',
      recentHistory: [],
    });

    assert.equal(
      hasWarmShortlistEvaluationCache({
        shortlistTargets: targets,
        squadPlayers: players,
        audit: auditA,
        divisionBenchmarks: hydratedFmSave.divisionBenchmarks ?? null,
        lastMatchTactic: hydratedFmSave.lastMatchTactic ?? null,
        clubDnaWeights: loadPersistedClubDnaWeights(undefined),
        transferBudgetRemaining:
          hydratedFmSave.decodedPayload.finances?.transferBudgetRemaining ?? null,
        managedClubCountry: hydratedFmSave.clubCountry ?? null,
        gameDateIso: hydratedFmSave.decodedPayload.meta?.gameDateIso ?? null,
      }),
      true,
    );
  });

  test('offline single-position query pre-filters cold shortlist with exact top-6 parity and falls back when bucket is empty', () => {
    const players = makeComponentSquad();
    const targets = makeTargets(90, 63_000);
    const baseSave = makeComponentHydratedSave({ updatedSquad: players });
    const hydratedFmSave = {
      ...baseSave,
      recruitmentTargets: targets,
      decodedPayload: {
        ...baseSave.decodedPayload!,
        recruitmentTargets: targets,
      },
    };

    // Cold single-position RB briefing (pre-filtered)
    const coldRbBriefing = buildOfflineTacticalBriefing({
      userQuery: 'Need a backup RB on my shortlist',
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      nextFixture: 'Rival FC (H)',
      leagueStandingSub: '#2 · 45 pts',
      wageSpend: '€18K / €22K',
      balance: '€1.2M',
      players,
      matches: [],
      hydratedFmSave,
      liveLastMatchTactic: hydratedFmSave.lastMatchTactic ?? null,
    });
    assert.match(
      coldRbBriefing.analysisMarkdown,
      /90 tracked targets · Filtered for \*\*RB\*\* \(10 matches:/,
    );

    // Compare against full-pool ranking for RB using the identical audit finances
    const f = hydratedFmSave.decodedPayload.finances;
    const audit = buildSquadTransferAudit(
      players,
      '14/03/2027',
      {
        balanceNum: hydratedFmSave.canonicalBalanceNum ?? f?.balance ?? null,
        wagePayrollWeekly: f?.wagePayrollWeekly ?? null,
        wageBudgetWeekly: f?.wageBudgetWeekly ?? null,
        transferBudgetRemaining: f?.transferBudgetRemaining ?? null,
        balanceLabel: hydratedFmSave.balanceLabel || '€1.2M',
        wageSpendLabel: hydratedFmSave.wageComplianceLabel || '€18K / €22K',
        currencySymbol: '€',
        monthlyBurnRate: hydratedFmSave.financialRunway?.monthlyBurnRate ?? null,
      },
      hydratedFmSave.divisionBenchmarks ?? null,
      buildTransferAuditLeagueContext(hydratedFmSave),
    );
    const fullEval = evaluateInGameShortlist({
      shortlistTargets: targets,
      squadPlayers: players,
      audit,
      divisionBenchmarks: hydratedFmSave.divisionBenchmarks ?? null,
      lastMatchTactic: hydratedFmSave.lastMatchTactic ?? null,
      clubDnaWeights: loadPersistedClubDnaWeights(undefined),
      transferBudgetRemaining: f?.transferBudgetRemaining ?? null,
      managedClubCountry: hydratedFmSave.clubCountry ?? null,
      gameDateIso: hydratedFmSave.decodedPayload.meta?.gameDateIso ?? null,
    });
    const expectedTop6RbNames = fullEval.items
      .filter((item) => item.bucketCode === 'RB')
      .sort((a, b) => b.priorityScore - a.priorityScore)
      .slice(0, 6)
      .map((item) => item.target.name);
    for (const name of expectedTop6RbNames) {
      assert.ok(
        coldRbBriefing.analysisMarkdown.includes(`**${name}**`),
        `Expected top-6 RB target ${name} in cold pre-filtered offline briefing`,
      );
    }

    // Empty-bucket fallback: remove all GKs and ask for a GK on shortlist
    const nonGkTargets = targets.filter((t) => t.primaryPosition !== 'GK');
    const noGkSave = {
      ...baseSave,
      recruitmentTargets: nonGkTargets,
      decodedPayload: {
        ...baseSave.decodedPayload!,
        recruitmentTargets: nonGkTargets,
      },
    };
    const fallbackBriefing = buildOfflineTacticalBriefing({
      userQuery: 'Need a goalkeeper on my shortlist',
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      nextFixture: 'Rival FC (H)',
      leagueStandingSub: '#2 · 45 pts',
      wageSpend: '€18K / €22K',
      balance: '€1.2M',
      players,
      matches: [],
      hydratedFmSave: noGkSave,
      liveLastMatchTactic: noGkSave.lastMatchTactic ?? null,
    });
    assert.match(
      fallbackBriefing.analysisMarkdown,
      /No exact \*\*GK\*\* matches on shortlist \(showing top overall targets\)/,
    );
  });
});

describe('R751 Optimization 2: Lightweight structural pre-flight validation for Hub status', () => {
  test('matches runPreFlightAnalystValidation outcomes across complete, pre-season, off-season, missing fields, and empty squad', () => {
    const players = makeComponentSquad();
    const baseSave = makeComponentHydratedSave({ updatedSquad: players });
    const completeGovernance = makeGovernance({
      boardObjectives: [
        {
          id: 'obj-2',
          category: 'competition',
          title: 'League Finish',
          target: 'Avoid Relegation',
          importance: 'Required',
          status: 'on_track',
          source: 'save_binary',
        },
      ],
    });
    const completeSave = {
      ...baseSave,
      leagueRecordLabel: '#3 · 42 pts (22 GP)',
      governance: completeGovernance,
      decodedPayload: {
        ...baseSave.decodedPayload!,
        leagueStanding: {
          competitionName: 'National Division 1',
          position: 3,
          played: 22,
          won: 12,
          drawn: 6,
          lost: 4,
          points: 42,
          goalsFor: 35,
          goalsAgainst: 20,
          goalDiff: 15,
          totalTeams: 16,
          nextOpponentStanding: null,
          top5: [],
        },
        upcomingFixtures: [
          {
            dateIso: '2027-03-21',
            dateDmy: '21/03/2027',
            opponent: 'Rival FC',
            venue: 'H' as const,
            competition: 'National Division 1',
          },
        ],
      },
    };

    // 1. Complete save -> valid, all 4 fields present
    const structuralComplete = validateStructuralPreFlightAnalystState({
      nextFixture: 'Rival FC (H)',
      leagueStandingSub: '#3 · 42 pts',
      players,
      hydratedFmSave: completeSave,
      liveGovernance: completeGovernance,
      liveLastMatchTactic: completeSave.lastMatchTactic ?? null,
    });
    const fullComplete = runPreFlightAnalystValidation({
      clubName: 'KVV Zelzate',
      managerName: 'Coach',
      saveDate: '14/03/2027',
      nextFixture: 'Rival FC (H)',
      leagueStandingSub: '#3 · 42 pts',
      wageSpend: '€18K / €22K',
      balance: '€1.2M',
      players,
      matches: [],
      hydratedFmSave: completeSave,
      liveGovernance: completeGovernance,
      liveLastMatchTactic: completeSave.lastMatchTactic ?? null,
    }).validation;
    assert.equal(structuralComplete.valid, true);
    assert.equal(structuralComplete.valid, fullComplete.valid);
    assert.deepEqual(structuralComplete.missingFields, fullComplete.missingFields);
    assert.equal(structuralComplete.fields.boardPromises.present, true);

    // 2. Pre-season 0GP + off-season empty fixtures + no board promises -> valid & informational
    const emptyGov = makeGovernance();
    const preSeasonSave = {
      ...completeSave,
      leagueRecordLabel: '0GP (0W-0D-0L, 0Pts) · --',
      governance: emptyGov,
      decodedPayload: {
        ...completeSave.decodedPayload,
        leagueStanding: {
          ...completeSave.decodedPayload.leagueStanding,
          played: 0,
          points: 0,
          won: 0,
          drawn: 0,
          lost: 0,
          goalsFor: 0,
          goalsAgainst: 0,
          goalDiff: 0,
        },
        upcomingFixtures: [],
      },
    };
    const structuralPreSeason = validateStructuralPreFlightAnalystState({
      nextFixture: '--',
      leagueStandingSub: '--',
      players,
      hydratedFmSave: preSeasonSave,
      liveGovernance: emptyGov,
      liveLastMatchTactic: preSeasonSave.lastMatchTactic ?? null,
    });
    assert.equal(structuralPreSeason.valid, true);
    assert.equal(structuralPreSeason.needsReimport, false);
    assert.equal(structuralPreSeason.fields.clubStanding.informational, true);
    assert.equal(structuralPreSeason.fields.clubStanding.detail, PRE_SEASON_STANDING_LABEL);
    assert.equal(structuralPreSeason.fields.nextOpponent.informational, true);
    assert.equal(structuralPreSeason.fields.nextOpponent.detail, OFF_SEASON_NO_FIXTURES_LABEL);
    assert.equal(structuralPreSeason.fields.boardPromises.informational, true);
    assert.equal(structuralPreSeason.fields.boardPromises.detail, BOARD_PROMISES_NONE_LABEL);

    // 3. Missing standing, missing next opponent, empty squad -> fails all 3 core fields
    const brokenDecoded = { ...baseSave.decodedPayload! };
    delete (brokenDecoded as Partial<typeof brokenDecoded>).leagueStanding;
    delete (brokenDecoded as Partial<typeof brokenDecoded>).upcomingFixtures;
    const brokenSave = {
      ...baseSave,
      leagueRecordLabel: '--',
      governance: null,
      decodedPayload: brokenDecoded,
    };
    const structuralBroken = validateStructuralPreFlightAnalystState({
      nextFixture: 'Awaiting fixture',
      leagueStandingSub: '-- · --',
      players: [],
      hydratedFmSave: brokenSave,
      liveGovernance: null,
      liveLastMatchTactic: null,
    });
    assert.equal(structuralBroken.valid, false);
    assert.equal(structuralBroken.needsReimport, true);
    assert.deepEqual(structuralBroken.missingFields, [
      'clubStanding',
      'nextOpponent',
      'squadRoleFits',
    ]);
  });

  test('AutoSyncWorkspace uses validateStructuralPreFlightAnalystState and excludes unrelated state dependencies', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AutoSyncWorkspace.tsx'),
      'utf8',
    );
    const effectMatch = source.match(
      /validateStructuralPreFlightAnalystState[\s\S]*?\},\s*\[([\s\S]*?)\]\);/,
    );
    assert.ok(
      effectMatch,
      'Expected Hub pre-flight effect to call validateStructuralPreFlightAnalystState',
    );
    const depsBlock = effectMatch[1];
    for (const forbiddenDep of [
      'staff',
      'trackedTargets',
      'recruitmentCases',
      'matches',
      'wageSpend',
      'balance',
      'customTacticPresets',
    ]) {
      assert.doesNotMatch(
        depsBlock,
        new RegExp(`\\b${forbiddenDep}\\b`),
        `Hub pre-flight useEffect must not depend on unrelated state "${forbiddenDep}"`,
      );
    }
  });
});

describe('R751 Optimization 3: Overlay target scoping and quoted target identity stabilization', () => {
  test('resolveOverlayPlayerBucket matches resolvePrimaryPositionBucket across compound positions and positionRatings', () => {
    const samplePositions = [
      'GK',
      'D (R)',
      'D/WB (R)',
      'D (RLC)',
      'D/WB (L)',
      'DM, M (C)',
      'M/AM (RL)',
      'AM (RLC)',
      'AM (C), ST (C)',
      'ST (C)',
    ];
    const template = makeComponentSquad()[0];
    for (const position of samplePositions) {
      const player: PlayerRecord = { ...template, position, positionRatings: undefined };
      assert.equal(
        resolveOverlayPlayerBucket(player),
        resolvePrimaryPositionBucket(player),
        `Expected bucket parity for "${position}"`,
      );
    }

    const versatileWithFam: PlayerRecord = {
      ...template,
      position: 'D (RLC)',
      positionRatings: { dc: 20, dr: 12, dl: 10 },
    };
    assert.equal(
      resolveOverlayPlayerBucket(versatileWithFam),
      resolvePrimaryPositionBucket(versatileWithFam),
    );
  });

  test('resolveOverlayTargetBucket matches mapExactSlotToBucketCode(classifyExactPositionSlot(...))', () => {
    for (const pos of [
      'GK',
      'D (R)',
      'WB (R)',
      'D (C)',
      'D (L)',
      'DM',
      'M (C)',
      'AM (C)',
      'AM (L)',
      'AM (R)',
      'ST (C)',
      'LB',
      'LWB',
      'RB',
      'RWB',
      'LW',
      'LWF',
      'LM',
      'RW',
      'RWF',
      'RM',
      'lb',
      'Rwb',
      'lwf',
      'rm',
      '',
    ]) {
      assert.equal(
        resolveOverlayTargetBucket(pos),
        mapExactSlotToBucketCode(classifyExactPositionSlot(pos)),
        `Expected target bucket parity for "${pos}"`,
      );
    }

    assert.equal(resolveOverlayTargetBucket('LB'), 'LB');
    assert.equal(resolveOverlayTargetBucket('LWB'), 'LB');
    assert.equal(resolveOverlayTargetBucket('RB'), 'RB');
    assert.equal(resolveOverlayTargetBucket('RWB'), 'RB');
    for (const wide of ['LW', 'LWF', 'LM', 'RW', 'RWF', 'RM']) {
      assert.equal(resolveOverlayTargetBucket(wide), 'W', `Expected W bucket for "${wide}"`);
    }
  });

  test('scopes ScoutTargetDetailModal to 1 target, PlayerDetailModal to bucket with exact bySquadPlayerId parity, and findSimilarPlayer by GK group', () => {
    const players = makeComponentSquad();
    const targets = makeTargets(90, 64_000);
    const stPlayer = players.find((p) => resolvePrimaryPositionBucket(p) === 'ST') ?? players[0];
    const gkPlayer = players.find((p) => resolvePrimaryPositionBucket(p) === 'GK') ?? players[0];

    // 1. ScoutTargetDetailModal -> 1 target
    const singleScoped = scopeOverlayCandidateTargets({
      candidateTargets: targets,
      selectedPlayer: null,
      findSimilarPlayer: null,
      selectedShortlistTarget: targets[17],
      compareReplacement: null,
    });
    assert.equal(singleScoped.length, 1);
    assert.equal(singleScoped[0], targets[17]);

    // 2. ReplacementCompareOverlay -> 1 target
    const compareScoped = scopeOverlayCandidateTargets({
      candidateTargets: targets,
      selectedPlayer: null,
      findSimilarPlayer: null,
      selectedShortlistTarget: null,
      compareReplacement: { target: targets[22], departingPlayer: stPlayer },
    });
    assert.equal(compareScoped.length, 1);
    assert.equal(compareScoped[0], targets[22]);

    // 3. PlayerDetailModal -> only matching bucket, exact same shortlistUpgrades as full-pool evaluation
    const playerScoped = scopeOverlayCandidateTargets({
      candidateTargets: targets,
      selectedPlayer: stPlayer,
      findSimilarPlayer: null,
      selectedShortlistTarget: null,
      compareReplacement: null,
    });
    assert.ok(playerScoped.length > 0 && playerScoped.length < targets.length);
    const audit = buildSquadTransferAudit(players, '14/03/2027');
    const fullSummary = evaluateInGameShortlist({
      shortlistTargets: targets,
      squadPlayers: players,
      audit,
    });
    const scopedSummary = evaluateInGameShortlist({
      shortlistTargets: playerScoped,
      squadPlayers: players,
      audit,
    });
    assert.deepEqual(
      (scopedSummary.bySquadPlayerId[stPlayer.id] ?? []).map((i) => ({
        uid: i.target.uid,
        tier: i.tier,
        score: i.priorityScore,
      })),
      (fullSummary.bySquadPlayerId[stPlayer.id] ?? []).map((i) => ({
        uid: i.target.uid,
        tier: i.tier,
        score: i.priorityScore,
      })),
    );

    // 4. FindSimilarReplacementsDrawer -> GK-only for GK, position-group narrowed + secondary-position inclusive for outfield (R790)
    const gkSimilarScoped = scopeOverlayCandidateTargets({
      candidateTargets: targets,
      selectedPlayer: null,
      findSimilarPlayer: gkPlayer,
      selectedShortlistTarget: null,
      compareReplacement: null,
    });
    assert.ok(gkSimilarScoped.length > 0);
    assert.ok(gkSimilarScoped.every((t) => t.primaryPosition === 'GK'));

    const secondaryStTarget: RecruitmentTarget = {
      ...targets[5],
      uid: 79_999,
      primaryPosition: 'M (C)',
      secondaryPositions: ['ST (C)'],
    };
    const targetsWithSecondary = [...targets, secondaryStTarget];
    const outfieldSimilarScoped = scopeOverlayCandidateTargets({
      candidateTargets: targetsWithSecondary,
      selectedPlayer: null,
      findSimilarPlayer: stPlayer,
      selectedShortlistTarget: null,
      compareReplacement: null,
    });
    assert.ok(outfieldSimilarScoped.length > 0);
    assert.ok(outfieldSimilarScoped.every((t) => t.primaryPosition !== 'GK'));
    assert.ok(
      outfieldSimilarScoped.length < targets.length * 0.5,
      `Expected R790 outfield Find Similar scoping to narrow below 50% of 9-position pool, got ${outfieldSimilarScoped.length}/${targets.length}`,
    );
    assert.ok(
      outfieldSimilarScoped.some((t) => t.uid === secondaryStTarget.uid),
      'Expected outfield Find Similar scoping to preserve targets matching via secondaryPositions',
    );
  });

  test('stabilizeQuotedTargets preserves object references across repeated applyAgentQuotesToTargets runs', () => {
    const baseTargets = makeTargets(3, 65_000);
    const cache = new WeakMap<RecruitmentTarget, RecruitmentTarget>();
    const quotes = {
      '65000': {
        targetUid: 65_000,
        dealType: 'permanent' as const,
        quotedFee: 100_000,
        quotedWagePw: 1_900,
        interest: 'interested' as const,
        updatedAt: '2026-12-23T00:00:00Z',
      },
    };
    const first = stabilizeQuotedTargets(
      baseTargets,
      applyAgentQuotesToTargets(baseTargets, quotes),
      cache,
    );
    const second = stabilizeQuotedTargets(
      baseTargets,
      applyAgentQuotesToTargets(baseTargets, { '65000': { ...quotes['65000'] } }),
      cache,
    );
    assert.equal(second[0], first[0]);
    assert.equal(second[1], baseTargets[1]);
    assert.equal(second[2], baseTargets[2]);
  });

  test('useOverlayShortlistAudit lives in lazy AppOverlays without liveGovernance and keeps lazy dynamic import boundary intact', () => {
    const hookSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useOverlayShortlistAudit.ts'),
      'utf8',
    );
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/CommandHubApp.tsx'), 'utf8');
    const overlaysSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/shell/AppOverlays.tsx'),
      'utf8',
    );
    assert.doesNotMatch(hookSource, /\bliveGovernance\b/);
    assert.doesNotMatch(appSource, /from\s+['"]\.\/hooks\/useOverlayShortlistAudit['"]/);
    assert.doesNotMatch(appSource, /from\s+['"]\.\/utils\/overlayShortlistScope['"]/);
    assert.match(overlaysSource, /useOverlayShortlistAudit\(\{/);
    assert.doesNotMatch(overlaysSource, /useOverlayShortlistAudit\(\{[^}]*liveGovernance/);
    assert.match(hookSource, /import\('\.\.\/utils\/shortlistAdviceEngine'\)/);
    assert.match(hookSource, /import\('\.\.\/utils\/transferAudit'\)/);
    assert.doesNotMatch(appSource, /from\s+['"]\.\/utils\/transferAudit['"]/);
  });
});

describe('R790: shortlist static cache, hot scoring parity, and deferred loan realism', () => {
  test('hot-path scoring helpers preserve exact parity across all 9 position buckets', () => {
    const targets = makeTargets(POSITION_CYCLE.length, 90_000);
    const prepared = prepareFifaEligibilityContext({
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    });

    for (let i = 0; i < targets.length; i++) {
      const target: RecruitmentTarget = {
        ...targets[i],
        age: i === 0 ? 17 : 20 + i,
        nationality: i % 3 === 0 ? 'England' : i % 3 === 1 ? 'France' : 'Brazil / Spain',
        currentClub: i === 0 ? 'Santos' : `Club ${i}`,
      };
      const synthetic = buildScoutTargetPlayerRecord(target);

      const dualTop1 = evaluateDualPhaseRoles(synthetic, 1);
      const dualTop3 = evaluateDualPhaseRoles(synthetic, 3);
      assert.deepEqual(dualTop1.bestInPossession, dualTop3.bestInPossession);
      assert.deepEqual(dualTop1.bestOutOfPossession, dualTop3.bestOutOfPossession);

      const dnaScore = evaluatePlayerClubDnaScore(target.primaryPosition, synthetic.attributes);
      const dnaFull = evaluatePlayerClubDna(target.primaryPosition, synthetic.attributes);
      assert.equal(dnaScore, dnaFull.overallDnaScore);

      const eligWithPrepared = evaluateTargetEligibility(target, prepared);
      const eligWithoutPrepared = evaluateTargetEligibility(target, {
        managedClubCountry: 'England',
        gameDateIso: '2026-07-15',
      });
      assert.deepEqual(eligWithPrepared, eligWithoutPrepared);
    }
  });

  test('static target profile cache reuses football profile across transferBudgetRemaining changes without re-reading attributes', () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-07-15');
    const rawTargets = makeTargets(9, 91_000);

    let attributeGetterReads = 0;
    const instrumentedTargets = rawTargets.map((target) => {
      const attrs = target.attributes;
      const clone: RecruitmentTarget = { ...target };
      Object.defineProperty(clone, 'attributes', {
        enumerable: true,
        configurable: true,
        get() {
          attributeGetterReads += 1;
          return attrs;
        },
      });
      return clone;
    });

    assert.equal(
      hasWarmShortlistEvaluationCache({
        shortlistTargets: instrumentedTargets,
        squadPlayers: squad,
        audit,
        transferBudgetRemaining: 25_000_000,
        managedClubCountry: 'England',
        gameDateIso: '2026-07-15',
      }),
      false,
    );

    const first = evaluateInGameShortlist({
      shortlistTargets: instrumentedTargets,
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 25_000_000,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    });
    assert.equal(first.items.length, 9);
    const readsAfterCold = attributeGetterReads;
    assert.ok(readsAfterCold > 0, 'Expected cold evaluation to read target attributes');

    assert.equal(
      hasWarmShortlistEvaluationCache({
        shortlistTargets: instrumentedTargets,
        squadPlayers: squad,
        audit,
        transferBudgetRemaining: 25_000_000,
        managedClubCountry: 'England',
        gameDateIso: '2026-07-15',
      }),
      true,
    );

    // 1-unit transferBudgetRemaining change must miss the budget cache initially,
    // but reuse the static football profile + squad match without re-reading target.attributes.
    assert.equal(
      hasWarmShortlistEvaluationCache({
        shortlistTargets: instrumentedTargets,
        squadPlayers: squad,
        audit,
        transferBudgetRemaining: 24_999_999,
        managedClubCountry: 'England',
        gameDateIso: '2026-07-15',
      }),
      false,
    );

    const second = evaluateInGameShortlist({
      shortlistTargets: instrumentedTargets,
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 24_999_999,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    });
    assert.equal(second.items.length, 9);
    assert.equal(
      attributeGetterReads,
      readsAfterCold,
      'Expected static target profile cache to avoid re-reading target.attributes on 1-unit budget change',
    );
    assert.equal(
      hasWarmShortlistEvaluationCache({
        shortlistTargets: instrumentedTargets,
        squadPlayers: squad,
        audit,
        transferBudgetRemaining: 24_999_999,
        managedClubCountry: 'England',
        gameDateIso: '2026-07-15',
      }),
      true,
    );
  });

  test('attachBidRealismToShortlistAudit defers loanRealism for non-loan targets and computes identically on demand', () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-07-15');
    const baseTargets = makeTargets(4, 92_000);
    let permSquadStatusReads = 0;
    let loanSquadStatusReads = 0;
    const permTarget: RecruitmentTarget = {
      ...baseTargets[0],
      isFreeAgent: false,
      isLoanCandidate: false,
    };
    const loanTarget: RecruitmentTarget = {
      ...baseTargets[2],
      isFreeAgent: false,
      isLoanCandidate: true,
    };
    const targets: RecruitmentTarget[] = [
      permTarget,
      { ...baseTargets[1], isFreeAgent: true, isLoanCandidate: false },
      loanTarget,
    ];

    const summary = evaluateInGameShortlist({
      shortlistTargets: targets,
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 25_000_000,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    });

    // Instrument squadStatus after base shortlist evaluation so only evaluateLoanTermsRealism reads it
    Object.defineProperty(permTarget, 'squadStatus', {
      configurable: true,
      enumerable: true,
      get() {
        permSquadStatusReads += 1;
        return 'Squad Player';
      },
    });
    Object.defineProperty(loanTarget, 'squadStatus', {
      configurable: true,
      enumerable: true,
      get() {
        loanSquadStatusReads += 1;
        return 'Fringe Player';
      },
    });

    const enriched = attachBidRealismToShortlistAudit(summary, {
      audit,
      transferBudgetRemaining: 25_000_000,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
      managedClubReputation: 150,
    });

    const permBase = summary.items.find((i) => i.target.uid === targets[0].uid)!;
    const permEnriched = enriched.items.find((i) => i.target.uid === targets[0].uid)!;
    const freeEnriched = enriched.items.find((i) => i.target.uid === targets[1].uid)!;
    const loanEnriched = enriched.items.find((i) => i.target.uid === targets[2].uid)!;

    // Shared prototype getter instead of per-item Object.defineProperty cloning
    const proto = Object.getPrototypeOf(permEnriched) as object;
    assert.equal(Object.getPrototypeOf(loanEnriched), proto);
    assert.equal(typeof Object.getOwnPropertyDescriptor(proto, 'loanRealism')?.get, 'function');
    assert.equal(
      permSquadStatusReads,
      0,
      'Expected non-loan target to defer loanRealism evaluation until accessed',
    );
    assert.ok(
      loanSquadStatusReads > 0,
      'Expected loan candidate to evaluate loanRealism eagerly during attachBidRealismToShortlistAudit',
    );
    assert.equal(freeEnriched.loanRealism, undefined);
    assert.equal(permBase.loanRealism, undefined, 'Base item must not be mutated in place');

    const expectedPermLoan = evaluateLoanTermsRealism(permBase, {
      firstTeamStarterFloor: audit.tierBenchmarks?.firstTeamStarterFloor ?? 3.0,
      firstTeamRotationFloor: audit.tierBenchmarks?.firstTeamRotationFloor ?? 2.5,
    });
    const firstRead = permEnriched.loanRealism;
    const secondRead = permEnriched.loanRealism;
    assert.deepEqual(firstRead, expectedPermLoan);
    assert.equal(firstRead, secondRead, 'Expected deferred loanRealism getter to memoize result');
    assert.ok(JSON.parse(JSON.stringify(permEnriched)).bidEstimate);
  });

  test('R873: shared prototype wrapper attaches bid realism to 5,000 targets in well under 50ms (cold and pending-bid update)', () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-07-15', {
      balanceNum: 80_000_000,
      transferBudgetRemaining: 40_000_000,
      wageBudgetWeekly: 900_000,
      wagePayrollWeekly: 450_000,
    });
    const baseTargets = makeTargets(25, 95_000);
    const smallSummary = evaluateInGameShortlist({
      shortlistTargets: baseTargets,
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 40_000_000,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    });

    // Build a 5,000-item audit summary with distinct item objects (simulating 5,000 shortlist targets)
    const fiveThousandItems = Array.from({ length: 5_000 }, (_, idx) => {
      const template = smallSummary.items[idx % smallSummary.items.length]!;
      return Object.defineProperties(
        Object.create(Object.prototype),
        Object.getOwnPropertyDescriptors(template),
      ) as (typeof smallSummary.items)[number];
    });
    const largeSummary = {
      ...smallSummary,
      items: fiveThousandItems,
      directUpgrades: fiveThousandItems.slice(0, 50),
      gapFillersNow: [],
      cheaperBackups: [],
      futureSuccessors: [],
      budgetBlocked: [],
      belowLevel: [],
      bySquadPlayerId: {},
      byBucketCode: smallSummary.byBucketCode,
      loanViableTargets: [],
    };

    // Warm up JIT on small summary
    attachBidRealismToShortlistAudit(smallSummary, {
      audit,
      transferBudgetRemaining: 40_000_000,
      managedClubReputation: 7000,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    });

    const t0 = performance.now();
    const coldEnriched = attachBidRealismToShortlistAudit(largeSummary, {
      audit,
      transferBudgetRemaining: 40_000_000,
      managedClubReputation: 7000,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    });
    const coldMs = performance.now() - t0;

    const t1 = performance.now();
    const pendingUpdateEnriched = attachBidRealismToShortlistAudit(largeSummary, {
      audit,
      transferBudgetRemaining: 40_000_000,
      pendingBidsTransferBudgetRemaining: 32_500_000,
      managedClubReputation: 7000,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    });
    const updateMs = performance.now() - t1;

    assert.equal(coldEnriched.items.length, 5_000);
    assert.equal(pendingUpdateEnriched.items.length, 5_000);
    assert.ok(
      coldMs < 50,
      `Expected cold attachBidRealismToShortlistAudit(5,000) < 50ms, got ${coldMs.toFixed(2)}ms`,
    );
    assert.ok(
      updateMs < 50,
      `Expected pending-bid-update attachBidRealismToShortlistAudit(5,000) < 50ms, got ${updateMs.toFixed(2)}ms`,
    );
  });

  test('R873: evaluateAndEnrichAnalystShortlistAsync yields macrotasks on 1,500 cold targets and cancels mid-flight on AbortSignal', async () => {
    const squad = makeComponentSquad();
    const audit = buildSquadTransferAudit(squad, '2026-07-15', {
      balanceNum: 50_000_000,
      transferBudgetRemaining: 25_000_000,
      wageBudgetWeekly: 800_000,
      wagePayrollWeekly: 400_000,
    });
    const targets = makeTargets(1_500, 96_000);
    const evalInput = {
      shortlistTargets: targets,
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 25_000_000,
      managedClubReputation: 7000,
      managedClubCountry: 'England',
      gameDateIso: '2026-07-15',
    };

    let macrotaskTicks = 0;
    let running = true;
    const scheduleTick = () => {
      if (!running) return;
      setTimeout(() => {
        if (!running) return;
        macrotaskTicks += 1;
        scheduleTick();
      }, 0);
    };
    scheduleTick();
    const asyncSummary = await evaluateAndEnrichAnalystShortlistAsync(evalInput, {
      sliceBudgetMs: 8,
    });
    running = false;

    assert.ok(asyncSummary);
    assert.equal(asyncSummary.items.length, 1_500);
    assert.ok(
      macrotaskTicks >= 1,
      `Expected at least 1 macrotask yield during 1,500-target async evaluation, got ${macrotaskTicks}`,
    );

    const syncSummary = evaluateAndEnrichAnalystShortlist(evalInput);
    assert.equal(asyncSummary.items.length, syncSummary.items.length);
    assert.equal(asyncSummary.actionableCount, syncSummary.actionableCount);
    assert.equal(asyncSummary.items[0]!.target.uid, syncSummary.items[0]!.target.uid);
    assert.deepEqual(asyncSummary.items[0]!.bidEstimate, syncSummary.items[0]!.bidEstimate);

    // Mid-flight AbortSignal cancellation during cold async evaluation
    const coldAbortTargets = makeTargets(1_200, 98_500);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 0);
    const abortedResult = await evaluateAndEnrichAnalystShortlistAsync(
      {
        ...evalInput,
        shortlistTargets: coldAbortTargets,
      },
      { signal: controller.signal, sliceBudgetMs: 4 },
    );
    assert.equal(abortedResult, null);

    // Direct attachBidRealismToShortlistAuditAsync abort test on large summary
    const abortedBidController = new AbortController();
    abortedBidController.abort();
    const abortedBid = await attachBidRealismToShortlistAuditAsync(
      asyncSummary,
      { audit, transferBudgetRemaining: 12_000_000 },
      { signal: abortedBidController.signal },
    );
    assert.equal(abortedBid, null);
  });
});

describe('R971: cold shortlist evaluation equivalence across position, rating, and attribute edge cases', () => {
  test('matches reference DualPhasePlayerProfile and ShortlistTargetAdvice across legacy strikers, mixed-case ratings, blank attributes, and compound positions', () => {
    const squad = makeComponentSquad();
    const baseAttrs = squad[0].attributes;
    const audit = buildSquadTransferAudit(squad, '14/03/2027', {
      balanceNum: 2_000_000,
      wagePayrollWeekly: 18_000,
      wageBudgetWeekly: 25_000,
      transferBudgetRemaining: 750_000,
      balanceLabel: '€2.0M',
      wageSpendLabel: '€18K / €25K',
      currencySymbol: '€',
      monthlyBurnRate: null,
    });
    const clubDnaWeights = loadPersistedClubDnaWeights();

    const edgeTargets: RecruitmentTarget[] = [
      {
        uid: 97_101,
        name: 'Legacy Primary Striker',
        age: 22,
        nationality: 'Belgium',
        primaryPosition: 'ST (C)',
        positionRatings: { AML: 17 },
        currentClub: 'Club A',
        currentWagePw: 900,
        transferValue: 200_000,
        transferValueState: 'ok',
        expires: '30/06/2028',
        isFreeAgent: false,
        contractExpiryMonths: 14,
        demandedWageEur: 1000,
        personality: 'Resolute',
        attributes: { ...baseAttrs, finishing: 16, offTheBall: 15, pace: 16, composure: 14 },
      },
      {
        uid: 97_102,
        name: 'Secondary Striker Winger',
        age: 21,
        nationality: 'France',
        primaryPosition: 'AM (L)',
        secondaryPositions: ['ST (C)'],
        positionRatings: { AML: 19 },
        currentClub: 'Club B',
        currentWagePw: 850,
        transferValue: 180_000,
        transferValueState: 'ok',
        expires: '30/06/2028',
        isFreeAgent: false,
        contractExpiryMonths: 12,
        demandedWageEur: 950,
        personality: 'Driven',
        attributes: { ...baseAttrs, pace: 17, acceleration: 16, dribbling: 15, finishing: 14 },
      },
      {
        uid: 97_103,
        name: 'Mixed Case Ratings Defender',
        age: 24,
        nationality: 'Netherlands',
        primaryPosition: '  d/wb (r) ',
        positionRatings: { ' dR ': 18, ' wbr ': 16, st: 10 },
        currentClub: 'Club C',
        currentWagePw: 1100,
        transferValue: 250_000,
        transferValueState: 'ok',
        expires: '30/06/2029',
        isFreeAgent: false,
        contractExpiryMonths: 24,
        demandedWageEur: 1200,
        personality: 'Professional',
        attributes: { ...baseAttrs, tackling: 15, stamina: 16, pace: 15, crossing: 14 },
      },
      {
        uid: 97_104,
        name: 'Blank Attributes Prospect',
        age: 19,
        nationality: 'Belgium',
        primaryPosition: 'M/AM (RLC)',
        positionRatings: null,
        currentClub: 'Club D',
        currentWagePw: 300,
        transferValue: 50_000,
        transferValueState: 'ok',
        expires: '30/06/2028',
        isFreeAgent: true,
        contractExpiryMonths: 0,
        demandedWageEur: 350,
        personality: 'Balanced',
        attributes: {},
      },
      {
        uid: 97_105,
        name: 'Compound Position Midfielder',
        age: 25,
        nationality: 'Germany',
        primaryPosition: 'DM, M/AM (C)',
        secondaryPositions: ['D (C)'],
        positionRatings: undefined,
        currentClub: 'Club E',
        currentWagePw: 1300,
        transferValue: 300_000,
        transferValueState: 'ok',
        expires: '30/06/2028',
        isFreeAgent: false,
        contractExpiryMonths: 15,
        demandedWageEur: 1400,
        personality: 'Model Citizen',
        attributes: { ...baseAttrs, passing: 16, decisions: 15, vision: 15, workRate: 15 },
      },
    ];

    const snapshotsBefore = edgeTargets.map((t) => JSON.stringify(t));

    const summary = evaluateInGameShortlist({
      shortlistTargets: edgeTargets,
      squadPlayers: squad,
      audit,
      clubDnaWeights,
      transferBudgetRemaining: 750_000,
      managedClubCountry: 'Belgium',
      gameDateIso: '2027-03-14',
    });

    assert.equal(summary.items.length, edgeTargets.length);

    // Verify zero mutation of caller-owned RecruitmentTarget instances
    edgeTargets.forEach((t, idx) => {
      assert.equal(JSON.stringify(t), snapshotsBefore[idx]);
    });

    // Verify every evaluated target's dual-phase role fit matches standalone unthreaded reference
    for (const item of summary.items) {
      const refSynthetic = buildScoutTargetPlayerRecord(item.target);
      const refDual = evaluateDualPhaseRoles(refSynthetic, 1);
      if (refDual.bestInPossession?.name) {
        assert.equal(item.bestIpRole, refDual.bestInPossession.name);
        assert.equal(item.ipRoleFitPct, refDual.bestInPossession.fit);
      }
      if (refDual.bestOutOfPossession?.name) {
        assert.equal(item.bestOopRole, refDual.bestOutOfPossession.name);
        assert.equal(item.oopRoleFitPct, refDual.bestOutOfPossession.fit);
      }
      assert.equal(item.exactSlot, classifyExactPositionSlot(item.target.primaryPosition));
    }
  });
});
