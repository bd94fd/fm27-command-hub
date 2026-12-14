import assert from 'node:assert/strict';
import test from 'node:test';
import React, { useMemo, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../../types/fm27.ts';
import type { ClubGovernanceState, RecruitmentTarget } from '../../types/fmSave.ts';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator.ts';
import { buildSquadTransferAudit } from '../../utils/transferAudit.ts';
import { evaluateInGameShortlist } from '../../utils/shortlistAdviceEngine.ts';
import {
  useMemoizedWorkspaceProps,
  type MemoizedWorkspaceProps,
} from './AppMainContent.tsx';

function makeTestPlayer(id: string, position: string): PlayerRecord {
  return {
    id,
    uid: 1001,
    number: 9,
    name: 'Test Player',
    age: 23,
    position,
    ability: 3.5,
    potential: 4.0,
    wagePw: 600,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    condition: 95,
    morale: 'Good',
    apps: '10',
    minutes: 850,
    goals: 5,
    xG: 4.5,
    xGPer90: 0.48,
    assists: 2,
    xA: 1.8,
    xAPer90: 0.19,
    drbPer90: 1.5,
    prPassesPer90: 3.2,
    hdrPct: 50,
    intPer90: 0.8,
    tckPct: 60,
    rating: 7.1,
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      determination: 14,
      passing: 13,
      finishing: 14,
      tackling: 10,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 14,
    },
  };
}

function makeTestTarget(): RecruitmentTarget {
  return {
    uid: 9001,
    name: 'Target Striker',
    primaryPosition: 'STC',
    age: 21,
    nationality: 'Belgium',
    currentClub: 'Free Agent',
    shortlistOrigin: 'in_game_shortlist',
    personality: 'Professional',
    preferredFoot: 'Right',
    currentWagePw: 0,
    transferValue: 0,
    transferValueState: 'zero',
    isFreeAgent: true,
    contractExpiryMonths: 0,
    demandedWageEur: 450,
    scoutBadges: [],
    traits: [],
    attributes: {
      pace: 15,
      acceleration: 15,
      finishing: 15,
      offTheBall: 15,
      composure: 14,
      anticipation: 14,
      firstTouch: 14,
      workRate: 14,
      stamina: 14,
      determination: 15,
    },
  };
}

function makeHydratedSave(): HydratedSaveState {
  return {
    canonicalBalanceNum: 450_000,
    financialRunway: { monthlyBurnRate: -12_000 },
    divisionBenchmarks: { competitionName: 'Challenger Pro League', clubCount: 16 },
    competitionRules: null,
    governance: {
      boardObjectives: [{ target: 'Avoid Relegation' }],
    },
    decodedPayload: {
      finances: {
        balance: 450_000,
        wagePayrollWeekly: 18_000,
        wageBudgetWeekly: 22_000,
        transferBudgetRemaining: 120_000,
      },
      leagueStanding: {
        competitionName: 'Challenger Pro League',
        position: 5,
        totalTeams: 16,
        points: 24,
        played: 14,
      },
      transferWindows: { isOpen: true },
    },
  } as unknown as HydratedSaveState;
}

test('useMemoizedWorkspaceProps keeps finances, leagueContext, and empty fallback arrays referentially stable across unrelated shell re-renders', () => {
  const hydrated = makeHydratedSave();
  const players = [makeTestPlayer('p1', 'STC')];
  const shortlistTargets = [makeTestTarget()];

  const captured: MemoizedWorkspaceProps[] = [];
  let auditComputeCount = 0;
  let shortlistComputeCount = 0;
  let renderCount = 0;

  function Harness() {
    const [unrelatedTick, setUnrelatedTick] = useState(0);
    renderCount += 1;

    const memoProps = useMemoizedWorkspaceProps(hydrated, null);
    captured.push(memoProps);

    const audit = useMemo(() => {
      auditComputeCount += 1;
      return buildSquadTransferAudit(
        players,
        '01/12/2027',
        memoProps.finances ?? undefined,
        undefined,
        memoProps.leagueContext
      );
    }, [memoProps.finances, memoProps.leagueContext]);

    const shortlist = useMemo(() => {
      shortlistComputeCount += 1;
      return evaluateInGameShortlist({
        shortlistTargets,
        squadPlayers: players,
        audit,
        transferBudgetRemaining: memoProps.finances?.transferBudgetRemaining ?? null,
      });
    }, [audit, memoProps.finances?.transferBudgetRemaining]);

    if (unrelatedTick < 2) {
      setUnrelatedTick(unrelatedTick + 1);
    }

    return React.createElement(
      'div',
      null,
      `${unrelatedTick}:${shortlist.items.length}:${memoProps.scoutedTargets.length}`
    );
  }

  const html = renderToStaticMarkup(React.createElement(Harness));
  assert.match(html, /2:1:0/);
  assert.equal(renderCount, 3, 'Harness should re-render when unrelated shell state ticks');
  assert.equal(captured.length, 3);

  // Referential identity must be preserved across all unrelated re-renders
  assert.strictEqual(captured[0].finances, captured[1].finances);
  assert.strictEqual(captured[1].finances, captured[2].finances);
  assert.strictEqual(captured[0].leagueContext, captured[1].leagueContext);
  assert.strictEqual(captured[1].leagueContext, captured[2].leagueContext);
  assert.strictEqual(captured[0].mentoringGroups, captured[2].mentoringGroups);
  assert.strictEqual(captured[0].upcomingFixtures, captured[2].upcomingFixtures);
  assert.strictEqual(captured[0].activeTransferOffers, captured[2].activeTransferOffers);
  assert.strictEqual(captured[0].scoutedTargets, captured[2].scoutedTargets);

  // Fallback empty arrays must be frozen module constants
  assert.equal(Object.isFrozen(captured[0].mentoringGroups), true);
  assert.equal(Object.isFrozen(captured[0].upcomingFixtures), true);
  assert.equal(Object.isFrozen(captured[0].activeTransferOffers), true);
  assert.equal(Object.isFrozen(captured[0].scoutedTargets), true);

  // Heavy downstream useMemo hooks must only compute once across unrelated shell updates
  assert.equal(auditComputeCount, 1);
  assert.equal(shortlistComputeCount, 1);
});

test('useMemoizedWorkspaceProps updates leagueContext when liveGovernance objective changes', () => {
  const hydrated = makeHydratedSave();
  const captured: MemoizedWorkspaceProps[] = [];

  function Harness() {
    const [gov, setGov] = useState<ClubGovernanceState | null>(null);
    const memoProps = useMemoizedWorkspaceProps(hydrated, gov);
    captured.push(memoProps);

    if (gov === null) {
      setGov({
        boardObjectives: [{ target: 'Win Promotion' }],
      } as unknown as ClubGovernanceState);
    }

    return React.createElement('div', null, memoProps.leagueContext.boardObjectiveSummary ?? '');
  }

  const html = renderToStaticMarkup(React.createElement(Harness));
  assert.match(html, /Win Promotion/);
  assert.equal(captured.length, 2);
  assert.strictEqual(captured[0].finances, captured[1].finances);
  assert.notStrictEqual(captured[0].leagueContext, captured[1].leagueContext);
  assert.equal(captured[0].leagueContext.boardObjectiveSummary, 'Avoid Relegation');
  assert.equal(captured[1].leagueContext.boardObjectiveSummary, 'Win Promotion');
});
