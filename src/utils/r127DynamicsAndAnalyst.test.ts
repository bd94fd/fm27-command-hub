import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import { buildSquadTransferAudit } from './transferAudit';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';
import {
  buildReasoningDepthGuidance,
  buildTacticalChatSystemPrompt,
} from '../../server/prompts.ts';
import { AnalystComposer } from '../components/analyst/AnalystComposer';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    number: 11,
    name: 'Quinten Boudry',
    position: 'AML, WBL',
    apps: '9',
    minutes: 760,
    rating: 7.24,
    goals: 3,
    xG: 2.1,
    xGPer90: 0.25,
    assists: 4,
    xA: 2.8,
    xAPer90: 0.33,
    drbPer90: 2.2,
    prPassesPer90: 3.1,
    hdrPct: 42,
    intPer90: 1.1,
    tckPct: 68,
    personality: 'Determined',
    age: 27,
    ability: 3.0,
    potential: 3.0,
    expires: '30/06/2029',
    nation: 'BEL',
    wagePw: 410,
    status: 'Rotation',
    teamSlot: 0,
    ipRole: 'Winger',
    oopRole: 'Tracking Winger',
    notes: '',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 11,
      jumpingReach: 9,
      determination: 16,
      leadership: 15,
      passing: 12,
      finishing: 10,
      tackling: 10,
      firstTouch: 12,
      decisions: 12,
      workRate: 13,
      offTheBall: 13,
    },
    ...overrides,
  };
}

test('R127: In-form dressing-room leaders & active mentors are not flagged to sell purely on wage', () => {
  const saveDate = '03/10/2027';
  const starterLw = makePlayer({
    id: 'w1',
    name: 'Starter LW',
    position: 'AML',
    ability: 4.0,
    potential: 4.0,
    wagePw: 320,
    age: 23,
    rating: 7.05,
    minutes: 720,
  });
  const starterRw = makePlayer({
    id: 'w2',
    name: 'Starter RW',
    position: 'AMR',
    ability: 3.5,
    potential: 4.0,
    wagePw: 280,
    age: 22,
    rating: 7.0,
    minutes: 700,
  });
  // High-earning 27yo #3 winger who is in-form (7.24, 3G/4A) + active mentor + leader (Ldr 15)
  const boudry = makePlayer({
    id: 'boudry',
    name: 'Quinten Boudry',
    position: 'AML, WBL',
    ability: 3.0,
    potential: 3.0,
    wagePw: 450,
    age: 27,
    expires: '30/06/2029',
    rating: 7.24,
    goals: 3,
    assists: 4,
    minutes: 760,
  });
  // Out-of-form high-earning backup with weak personality & no leadership should STILL be Sell
  const coldBackup = makePlayer({
    id: 'cold',
    name: 'Cold Backup',
    position: 'AMR',
    ability: 2.5,
    potential: 2.5,
    wagePw: 460,
    age: 29,
    expires: '30/06/2029',
    personality: 'Casual',
    rating: 6.45,
    goals: 0,
    assists: 0,
    minutes: 90,
    attributes: {
      pace: 10,
      acceleration: 10,
      stamina: 9,
      jumpingReach: 8,
      determination: 7,
      leadership: 6,
      passing: 9,
      finishing: 8,
      tackling: 6,
      firstTouch: 9,
      decisions: 8,
      workRate: 7,
      offTheBall: 8,
    },
  });
  // Explicit In-Game Surplus player must STILL be Sell even with good form
  const inGameSurplus = makePlayer({
    id: 'surplus',
    name: 'Listed Surplus',
    position: 'AMR',
    ability: 3.0,
    potential: 3.0,
    wagePw: 420,
    age: 28,
    status: 'Surplus',
    rating: 7.2,
    minutes: 500,
  });

  const squad = [starterLw, starterRw, boudry, coldBackup, inGameSurplus];
  const audit = buildSquadTransferAudit(
    squad,
    saveDate,
    { balanceNum: -400_000, wagePayrollWeekly: 1930, wageBudgetWeekly: 1800 },
    null,
    {
      mentoringGroups: [{ members: ['Quinten Boudry', 'U21 Kid'] }],
      captainNames: ['Quinten Boudry'],
    },
  );

  const boudryAdvice = audit.playerAdvice.find((a) => a.player.id === 'boudry');
  const coldAdvice = audit.playerAdvice.find((a) => a.player.id === 'cold');
  const surplusAdvice = audit.playerAdvice.find((a) => a.player.id === 'surplus');

  assert.ok(boudryAdvice);
  assert.equal(
    boudryAdvice.verdict,
    'Hold',
    `In-form leader/mentor should be Hold, got ${boudryAdvice.verdict}`,
  );
  assert.ok(boudryAdvice.tags.includes('Captain / Leader'));
  assert.ok(boudryAdvice.tags.includes('Active Mentor'));
  assert.ok(boudryAdvice.tags.some((t) => t.startsWith('In-Form (7.24)')));
  assert.match(boudryAdvice.rationale, /dressing-room|leadership|mentoring/i);

  assert.ok(coldAdvice);
  assert.equal(coldAdvice.verdict, 'Sell / Transfer List');

  assert.ok(surplusAdvice);
  assert.equal(surplusAdvice.verdict, 'Sell / Transfer List');

  // When expiring inside 11 months, an in-form leader/primary backup should be Renew Now (not Let Expire)
  const expiringBoudry = { ...boudry, expires: '30/06/2028' };
  const expiringAudit = buildSquadTransferAudit(
    [starterLw, starterRw, expiringBoudry],
    saveDate,
    { balanceNum: -400_000, wagePayrollWeekly: 1050, wageBudgetWeekly: 1000 },
    null,
    {
      mentoringGroups: [{ members: ['Quinten Boudry'] }],
      captainNames: ['Quinten Boudry'],
    },
  );
  const expAdvice = expiringAudit.playerAdvice.find((a) => a.player.id === 'boudry');
  assert.equal(expAdvice?.verdict, 'Renew Now');
  assert.match(expAdvice?.rationale || '', /leadership|mentoring|season form/i);
});

test('R127: Analyst context strips 2Sen/3Ready shorthand and notes fmsave 0.18.0 future-transfer & captaincy scope', () => {
  const squad = [
    makePlayer({ id: 'gk1', name: 'Keeper One', position: 'GK', wagePw: 250 }),
    makePlayer({ id: 'cb1', name: 'Defender One', position: 'DC', wagePw: 300 }),
    makePlayer({ id: 'w1', name: 'Quinten Boudry', position: 'AML, WBL', wagePw: 410 }),
  ];

  const context = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '03/10/2027',
    nextFixture: '09/10/2027 vs Knokke (H)',
    leagueStandingSub: '#4 of 16',
    wageSpend: '£960 / £1,200 p/w',
    balance: '-£250K',
    players: squad,
    matches: [],
    hydratedFmSave: null,
    userQuery: 'Re-evaluate my squad now',
  });

  assert.doesNotMatch(
    context,
    /\d+Sen\/\d+Ready/,
    'Analyst context must not emit raw 2Sen/3Ready shorthand',
  );
  assert.match(context, /\d+ senior, \d+ ready/i);
  assert.match(context, /future contract records found in contract\.chain/i);
  assert.match(context, /unaccepted offers/i);
  assert.match(context, /captaincy armbands/i);
});

test('R127: Fast, Deep, and Max reasoning tiers receive differentiated depth guidance and player-by-player re-evaluation rules', () => {
  const fastGuidance = buildReasoningDepthGuidance('fast_lite');
  const deepGuidance = buildReasoningDepthGuidance('deep_high');
  const maxGuidance = buildReasoningDepthGuidance('max_xhigh');

  assert.match(fastGuidance, /FAST CO-PILOT.*150–250 words/);
  assert.match(deepGuidance, /DEEP ANALYST.*350–550 words/);
  assert.match(maxGuidance, /MAX SYNTHESIS.*650–950 words/);
  assert.notEqual(fastGuidance, deepGuidance);
  assert.notEqual(deepGuidance, maxGuidance);

  const maxPrompt = buildTacticalChatSystemPrompt({
    targetClub: 'KVV Zelzate',
    persona: 'chief_analyst',
    reasoningMode: 'max_xhigh',
  });
  assert.ok(maxPrompt.includes(maxGuidance));
  assert.match(maxPrompt, /Player-by-Player Squad Re-Evaluation Rule/);
  assert.match(maxPrompt, /NEVER echo internal context shorthand tokens/);
  assert.match(maxPrompt, /NEVER change a player's status to `Surplus`/);
});

test('R127: Mobile chat composer expands without single-line clipping and Jump to latest never floats over replies', () => {
  const composerHtml = renderToStaticMarkup(
    React.createElement(AnalystComposer, {
      messageInput: 'Re-evaluate my squad with Boudry as captain',
      onMessageInputChange: () => undefined,
      onSubmit: () => undefined,
      isSending: false,
      isDecoding: false,
      hasLoadedSave: true,
      decodeTarget: 'local',
      onDecodeTargetChange: () => undefined,
      fastSync: false,
      onFastSyncToggle: () => undefined,
      onFilesSelected: () => undefined,
      onPasteButtonClick: () => undefined,
      onTextareaPaste: () => undefined,
      syncStatusLabel: 'Ready',
      syncStatusWarning: false,
    }),
  );

  assert.ok(composerHtml.includes('rows="2"'), 'Mobile composer textarea should default to 2 rows');
  assert.ok(
    composerHtml.includes('max-h-32'),
    'Mobile composer textarea should cap auto-grow cleanly',
  );
  assert.ok(composerHtml.includes('overflow-y-auto'));

  const feedSrc = readFileSync('src/components/analyst/AnalystChatFeed.tsx', 'utf8');
  assert.ok(feedSrc.includes('Jump to latest'));
  assert.ok(
    !feedSrc.includes('pointer-events-none sticky bottom-2'),
    'Jump to latest pill must not float over replies with sticky bottom-2',
  );
});
