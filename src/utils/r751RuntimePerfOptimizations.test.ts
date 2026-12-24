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
import { loadPersistedClubDnaWeights } from './clubDnaEngine';
import { buildOfflineTacticalBriefing } from './offlineBriefingEngine';
import {
  resolveOverlayPlayerBucket,
  resolveOverlayTargetBucket,
  scopeOverlayCandidateTargets,
} from './overlayShortlistScope';
import { classifyExactPositionSlot } from './recruitmentHelpers';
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
      '',
    ]) {
      assert.equal(
        resolveOverlayTargetBucket(pos),
        mapExactSlotToBucketCode(classifyExactPositionSlot(pos)),
        `Expected target bucket parity for "${pos}"`,
      );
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

    // 4. FindSimilarReplacementsDrawer -> GK-only for GK, outfield-only for outfield
    const gkSimilarScoped = scopeOverlayCandidateTargets({
      candidateTargets: targets,
      selectedPlayer: null,
      findSimilarPlayer: gkPlayer,
      selectedShortlistTarget: null,
      compareReplacement: null,
    });
    assert.ok(gkSimilarScoped.length > 0);
    assert.ok(gkSimilarScoped.every((t) => t.primaryPosition === 'GK'));

    const outfieldSimilarScoped = scopeOverlayCandidateTargets({
      candidateTargets: targets,
      selectedPlayer: null,
      findSimilarPlayer: stPlayer,
      selectedShortlistTarget: null,
      compareReplacement: null,
    });
    assert.ok(outfieldSimilarScoped.length > 0);
    assert.ok(outfieldSimilarScoped.every((t) => t.primaryPosition !== 'GK'));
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

  test('useOverlayShortlistAudit removes liveGovernance and keeps lazy dynamic import boundary intact', () => {
    const hookSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useOverlayShortlistAudit.ts'),
      'utf8',
    );
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/CommandHubApp.tsx'), 'utf8');
    assert.doesNotMatch(hookSource, /\bliveGovernance\b/);
    assert.doesNotMatch(appSource, /useOverlayShortlistAudit\(\{[^}]*liveGovernance/);
    assert.match(hookSource, /import\('\.\.\/utils\/shortlistAdviceEngine'\)/);
    assert.match(hookSource, /import\('\.\.\/utils\/transferAudit'\)/);
    assert.doesNotMatch(appSource, /from\s+['"]\.\/utils\/transferAudit['"]/);
  });
});
