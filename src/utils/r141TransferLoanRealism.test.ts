import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { buildSquadTransferAudit } from './transferAudit';
import { evaluateInGameShortlist } from './shortlistAdviceEngine';
import { buildTacticalChatSystemPrompt } from '../../server/prompts';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function makeSquadPlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string },
): PlayerRecord {
  return {
    number: 10,
    position: 'AM (C)',
    apps: '9 (0)',
    minutes: 720,
    rating: 6.45,
    goals: 0,
    xG: 0.9,
    xGPer90: 0.11,
    assists: 0,
    xA: 0.6,
    xAPer90: 0.08,
    drbPer90: 0.9,
    prPassesPer90: 2.1,
    hdrPct: 40,
    intPer90: 0.2,
    tckPct: 55,
    personality: 'Balanced',
    age: 26,
    ability: 2.5,
    potential: 2.5,
    expires: '2028-06-30',
    nation: 'BEL',
    wagePw: 452,
    status: 'Surplus',
    ipRole: 'Free Role',
    oopRole: 'Tracking Attacking Midfielder',
    notes: '',
    attributes: {
      pace: 11,
      acceleration: 11,
      stamina: 11,
      jumpingReach: 10,
      determination: 11,
      passing: 11,
      finishing: 10,
      tackling: 7,
      firstTouch: 11,
      decisions: 11,
      workRate: 11,
      offTheBall: 11,
    },
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 8801,
    name: 'Hasan Bulut',
    currentClub: 'Oud-Heverlee Leuven',
    primaryPosition: 'AM (C)',
    age: 20,
    nationality: 'BEL',
    personality: 'Balanced',
    currentWagePw: 100,
    demandedWageEur: 0,
    transferValue: 180000,
    transferValueState: 'ok',
    isFreeAgent: false,
    isLoanCandidate: true,
    contractExpiryMonths: 32,
    expires: '2030-06-30',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 10,
      determination: 14,
      passing: 14,
      finishing: 13,
      tackling: 8,
      firstTouch: 14,
      decisions: 14,
      workRate: 14,
      offTheBall: 14,
    },
    ...overrides,
  };
}

test('R141: shortlistAdviceEngine never invents £0 Loan Path and protects Not For Sale status', () => {
  const squad = [makeSquadPlayer({ id: 'p1', name: 'Visar Shala', wagePw: 452 })];
  const audit = buildSquadTransferAudit(squad, '2027-10-05', {
    balanceNum: -910000,
    wagePayrollWeekly: 10095,
    wageBudgetWeekly: 10230,
    transferBudgetRemaining: 0,
  });

  const bulut = makeTarget();
  const notForSaleWonderkid = makeTarget({
    uid: 8802,
    name: 'Untouchable Wonderkid',
    transferValue: 300000000,
    transferValueState: 'capped',
    isLoanCandidate: true,
  });

  const result = evaluateInGameShortlist({
    shortlistTargets: [bulut, notForSaleWonderkid],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 0,
  });

  const bulutItem = result.items.find((i) => i.target.uid === 8801);
  assert.ok(bulutItem, 'Hasan Bulut should be evaluated');
  assert.doesNotMatch(bulutItem.budget.feeLabel, /£0 Loan Path/);
  assert.match(bulutItem.budget.feeLabel, /Loan Enquiry · 1-Yr Cover/);
  assert.match(bulutItem.budget.feeLabel, /terms unverified/i);
  assert.match(bulutItem.budget.budgetSummary, /1-season loan enquiry only/i);
  assert.match(bulutItem.budget.budgetSummary, /unverified/i);
  assert.match(bulutItem.dealStructureAdvice, /Ask Agent/i);

  const nfsItem = result.items.find((i) => i.target.uid === 8802);
  assert.ok(nfsItem, 'Not For Sale wonderkid should be evaluated');
  assert.equal(nfsItem.budget.dealRoute, 'not_for_sale');
  assert.equal(nfsItem.budget.feeLabel, 'Not For Sale');
  assert.equal(nfsItem.budget.passesBudgetGate, false);
});

test('R141: ScoutTargetDetailModal and server/prompts.ts enforce FM27 transfer/loan realism and Agent follow-up law', () => {
  const modalSrc = readFileSync(
    path.join(repoRoot, 'src/components/ScoutTargetDetailModal.tsx'),
    'utf8',
  );
  assert.match(modalSrc, /Current club wage/);
  assert.match(modalSrc, /demand unverified/);
  assert.match(modalSrc, /ask his agent in FM27/i);

  const mapperSrc = readFileSync(path.join(repoRoot, 'public/fm-save-mapper.py'), 'utf8');
  assert.match(
    mapperSrc,
    /est_demanded_wage = demanded_raw if \(demanded_raw and demanded_raw > 0\) else 0/,
  );

  const systemPrompt = buildTacticalChatSystemPrompt({
    targetClub: 'KVV Zelzate',
    reasoningMode: 'deep_high',
  });
  assert.match(systemPrompt, /Current Club Wage ≠ Demanded Wage/);
  assert.match(systemPrompt, /Loans Are 1-Season Stopgaps Only/);
  assert.match(systemPrompt, /Never Spend Unbanked Savings/);
  assert.match(systemPrompt, /Real FM27 In-Game Clicks Only/);
  assert.match(systemPrompt, /Proactive Agent Follow-Up Question/);
});
