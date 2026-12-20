import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27.ts';
import { VERIFIED_FM27_PATCH } from '../data/fm27PatchVersion.ts';
import { buildAiResearchContextBlock } from './fmfShortlistExporter.ts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 77701,
    number: 10,
    name: 'De Bruyne, Kevin "Jr"',
    age: 20,
    position: 'MC',
    positionRatings: { MC: 20 },
    ability: 3.5,
    potential: 4.5,
    wagePw: 1200,
    expires: '30/06/2029',
    marketValue: 450_000,
    nation: 'Belgium',
    personality: 'Model Citizen',
    status: 'Starter',
    ipRole: 'Playmaking Midfielder',
    oopRole: 'Pressing Central Midfielder',
    condition: 95,
    morale: 'Good',
    apps: '10',
    minutes: 900,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.18,
    assists: 5,
    xA: 4.4,
    xAPer90: 0.44,
    drbPer90: 2.2,
    prPassesPer90: 6.5,
    hdrPct: 40,
    intPer90: 1.4,
    tckPct: 72,
    rating: 7.4,
    notes: '',
    attributes: {
      pace: 15,
      acceleration: 15,
      jumpingReach: 12,
      dribbling: 15,
      passing: 16,
      vision: 16,
      firstTouch: 15,
      decisions: 15,
      determination: 15,
      finishing: 13,
      tackling: 12,
      offTheBall: 14,
      workRate: 14,
      stamina: 15,
    },
    ...overrides,
  };
}

test('buildAiResearchContextBlock respects empty-state rule and never leaks raw CA/PA', () => {
  const emptyBlock = buildAiResearchContextBlock({ clubName: 'KVV Zelzate', players: [] });
  assert.match(emptyBlock, /Awaiting \.fm Save/);

  const populated = buildAiResearchContextBlock({
    clubName: 'KVV Zelzate',
    players: [makePlayer()],
    effectivenessFactors: [
      {
        id: 't1',
        area: 'Tactical Understanding',
        label: 'Transition Structure',
        score: 45,
        recommendedSession: 'Transition Press',
      },
    ],
  });
  assert.match(populated, /Top Squad Meta Scores/);
  assert.match(populated, /Community Benchmark/);
  assert.ok(populated.includes(`unverified on FM27 ${VERIFIED_FM27_PATCH}`));
  assert.doesNotMatch(populated, /27\.1\.x/);
  assert.match(populated, /Pot = Personal Heuristic/);
  assert.match(populated, /Tactical Effectiveness Priority Training/);
  assert.match(populated, /\[High\] Tactical Understanding/);
  assert.equal(/\bCA\s*\d+|\bPA\s*\d+/i.test(populated), false);
  assert.doesNotMatch(populated, /\b(?:CA|PA)\b/);
});

test('R607: buildAiResearchContextBlock excludes trialists from Top Squad Meta Scores and active pool count', () => {
  const trialistSuperstar = makePlayer({
    id: 'trial-1',
    name: 'Trialist Superstar',
    position: 'ST',
    onTrial: true,
    attributes: {
      pace: 20,
      acceleration: 20,
      jumpingReach: 19,
      dribbling: 19,
      passing: 18,
      vision: 18,
      firstTouch: 19,
      decisions: 19,
      determination: 19,
      finishing: 20,
      tackling: 12,
      offTheBall: 20,
      workRate: 18,
      stamina: 19,
    },
  });
  const activeMid = makePlayer({ id: 'act-1', name: 'Active Midfielder', onTrial: false });
  const incomingLoan = makePlayer({
    id: 'loan-1',
    name: 'Incoming Loanee',
    onLoan: true,
    onTrial: false,
  });

  const block = buildAiResearchContextBlock({
    clubName: 'KVV Zelzate',
    players: [trialistSuperstar, activeMid, incomingLoan],
  });

  assert.equal(block.includes('Trialist Superstar'), false);
  assert.ok(block.includes('Active Midfielder'));
  assert.ok(block.includes('Incoming Loanee'));
  assert.ok(block.includes('ranked across all 2 players in the pool'));

  const trialistsOnly = buildAiResearchContextBlock({
    clubName: 'KVV Zelzate',
    players: [trialistSuperstar],
  });
  assert.match(trialistsOnly, /Awaiting \.fm Save/);
});
