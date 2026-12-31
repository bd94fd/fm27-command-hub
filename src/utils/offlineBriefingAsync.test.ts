import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27.ts';
import type { HydratedSaveState } from './fmSaveHydrator.ts';
import {
  buildOfflineTacticalBriefingAsync,
  getOfflineBriefingDependencyLoaders,
  type OfflineBriefingInput,
  type OfflineBriefingModuleLoaders,
} from './offlineBriefingAsync.ts';
import { buildOfflineTacticalBriefing } from './offlineBriefingEngine.ts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 9,
    name: 'Alex Morgan',
    position: 'ST (C)',
    apps: '12',
    minutes: 980,
    rating: 7.2,
    goals: 8,
    xG: 7.1,
    xGPer90: 0.65,
    assists: 3,
    xA: 2.4,
    xAPer90: 0.22,
    drbPer90: 1.8,
    prPassesPer90: 3.1,
    hdrPct: 54,
    intPer90: 0.4,
    tckPct: 68,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    condition: 96,
    sharpness: 92,
    expires: '30/6/2028',
    nation: 'ENG',
    wagePw: 10000,
    marketValue: 5000000,
    morale: 'Good',
    status: 'Starter',
    attributes: {
      finishing: 15,
      composure: 14,
      pace: 15,
      acceleration: 15,
      jumpingReach: 13,
      heading: 13,
      crossing: 12,
      corners: 11,
      freeKicks: 12,
      penalties: 14,
      longThrows: 10,
      marking: 8,
      tackling: 8,
      positioning: 10,
      strength: 13,
      stamina: 14,
      naturalFitness: 14,
      decisions: 13,
      workRate: 14,
      teamwork: 13,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

function makeStaff(overrides: Partial<StaffRecord> = {}): StaffRecord {
  return {
    id: 's-1',
    uid: 2001,
    name: 'Sam Coach',
    role: 'Coach',
    age: 41,
    nation: 'ENG',
    club: 'Test FC',
    wagePw: 2000,
    expires: '30/6/2028',
    attributes: {
      attacking: 14,
      defending: 13,
      tactical: 14,
      technical: 14,
      mental: 13,
      determination: 15,
      authority: 14,
      motivating: 14,
      working_with_youngsters: 12,
    },
    ...overrides,
  };
}

function makeBaseInput(overrides: Partial<OfflineBriefingInput> = {}): OfflineBriefingInput {
  const players: PlayerRecord[] = [
    makePlayer({ id: 'gk-1', uid: 1000, name: 'Jordan Keeper', position: 'GK' }),
    makePlayer({ id: 'dc-1', uid: 1001, name: 'Liam Center', position: 'D (C)' }),
    makePlayer({ id: 'st-1', uid: 1002, name: 'Alex Striker', position: 'ST (C)' }),
  ];
  const matches: MatchLogEntry[] = [];
  const hydratedFmSave = {
    decodedPayload: {
      meta: {
        gameVersion: '27.2.1',
        buildNumber: 2536568,
      },
    },
  } as unknown as HydratedSaveState;

  return {
    clubName: 'Test FC',
    saveDate: '10/10/2027',
    nextFixture: 'vs Rival FC (H)',
    leagueStandingSub: '4th in Premier Division',
    wageSpend: '£50K/wk',
    balance: '£12M',
    players,
    matches,
    staff: [makeStaff()],
    hydratedFmSave,
    ...overrides,
  };
}

const ALL_REJECTING_LOADERS: OfflineBriefingModuleLoaders = {
  loadSaveCompatibility: () => Promise.reject(new Error('offline chunk fetch failed')),
  loadKnowledgeBase: () => Promise.reject(new Error('offline chunk fetch failed')),
  loadKnowledgeGrounding: () => Promise.reject(new Error('offline chunk fetch failed')),
  loadSyncEngine: () => Promise.reject(new Error('offline chunk fetch failed')),
  loadStaffActionPlan: () => Promise.reject(new Error('offline chunk fetch failed')),
  loadStaffRatings: () => Promise.reject(new Error('offline chunk fetch failed')),
  loadSquadMedicalFitness: () => Promise.reject(new Error('offline chunk fetch failed')),
};

test('getOfflineBriefingDependencyLoaders exports lazy loaders for knowledge base, grounding, sync engine, and medical fitness that all settle', async () => {
  const loaders = getOfflineBriefingDependencyLoaders();
  assert.equal(loaders.length, 4);
  const sources = loaders.map((load) => load.toString()).join('\n');
  assert.match(sources, /fm27KnowledgeBase/);
  assert.match(sources, /knowledgeGrounding/);
  assert.match(sources, /fmSyncEngine/);
  assert.match(sources, /squadMedicalFitness/);
  const settled = await Promise.allSettled(loaders.map((load) => load()));
  assert.ok(settled.every((result) => result.status === 'fulfilled'));
});

test('buildOfflineTacticalBriefingAsync degrades cleanly when dynamic chunk loaders reject across full_briefing, set_pieces, playbook_guide, staff_review, and no-save queries', async () => {
  const cases: Array<{ label: string; input: OfflineBriefingInput; expectedText: RegExp }> = [
    {
      label: 'full_briefing',
      input: makeBaseInput({ userQuery: 'Give me a full club briefing' }),
      expectedText: /Test FC/,
    },
    {
      label: 'set_pieces',
      input: makeBaseInput({ userQuery: 'Build our corner and set piece plan' }),
      expectedText: /Set Piece|Corner/i,
    },
    {
      label: 'playbook_guide',
      input: makeBaseInput({
        userQuery: 'How does FM27 dual-phase out of possession pressing work?',
      }),
      expectedText: /FM27|Test FC/i,
    },
    {
      label: 'staff_review',
      input: makeBaseInput({ userQuery: 'Review my backroom staff and coaches' }),
      expectedText: /Backroom Staff \(1 staff loaded\)/,
    },
    {
      label: 'no_save',
      input: makeBaseInput({
        players: [],
        staff: [],
        hydratedFmSave: null,
        userQuery: 'Explain FM27 IP and OOP roles',
      }),
      expectedText: /FM27|save/i,
    },
  ];

  for (const testCase of cases) {
    const response = await buildOfflineTacticalBriefingAsync(testCase.input, {
      moduleLoaders: ALL_REJECTING_LOADERS,
    });
    assert.ok(response, `${testCase.label} should return a briefing response`);
    assert.ok(
      response.analysisMarkdown.trim().length > 0,
      `${testCase.label} should return non-empty analysisMarkdown`,
    );
    assert.match(response.analysisMarkdown, testCase.expectedText);
  }
});

test('buildOfflineTacticalBriefingAsync still returns null when AbortSignal is aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  const response = await buildOfflineTacticalBriefingAsync(
    makeBaseInput({ userQuery: 'Give me a full club briefing' }),
    {
      signal: controller.signal,
      moduleLoaders: ALL_REJECTING_LOADERS,
    },
  );
  assert.equal(response, null);
});

test('offline injuries_and_availability and training_focus wire medical timelines, load-risk starters, and exclude sharpness 0 sentinels', async () => {
  const medicalPlayers: PlayerRecord[] = [
    makePlayer({
      id: 'gk-1',
      uid: 1000,
      name: 'Jordan Keeper',
      position: 'GK',
      condition: 98,
      sharpness: 92,
    }),
    makePlayer({
      id: 'inj-1',
      uid: 1001,
      name: 'Tomas De Smet',
      position: 'ST (C)',
      status: 'Injured',
      condition: 70,
      sharpness: 50,
    }),
    makePlayer({
      id: 'sent-1',
      uid: 1002,
      name: 'Bram Peeters',
      position: 'M (C)',
      status: 'Starter',
      condition: 84,
      sharpness: 0, // Missing-sharpness sentinel — must never appear as 0%
      attributes: {
        ...makePlayer().attributes,
        stamina: 9,
        naturalFitness: 8,
      },
    }),
    makePlayer({
      id: 'low-sharp-1',
      uid: 1003,
      name: 'Lukas Vermeulen',
      position: 'D (C)',
      status: 'Rotation',
      condition: 95,
      sharpness: 55,
    }),
  ];

  const hydratedFmSave = {
    decodedPayload: {
      meta: {
        gameVersion: '27.2.1',
        buildNumber: 2536568,
        gameDateIso: '2027-11-01',
      },
      activeInjuries: [
        {
          playerUid: 1001,
          playerName: 'Tomas De Smet',
          typeName: 'Pulled Hamstring',
          severity: 'Moderate',
          cause: 'Match',
          expectedReturn: '2027-11-12',
        },
      ],
      activeSuspensions: [],
      upcomingFixtures: [
        { dateIso: '2027-11-05', opponent: 'Lokeren', venue: 'A', competition: 'League' },
        { dateIso: '2027-11-09', opponent: 'Deinze', venue: 'H', competition: 'League' },
        { dateIso: '2027-11-15', opponent: 'Gent', venue: 'H', competition: 'League' },
      ],
    },
  } as unknown as HydratedSaveState;

  const availInput = makeBaseInput({
    players: medicalPlayers,
    hydratedFmSave,
    userQuery: 'Who is injured and available for the next match?',
  });
  const availSync = buildOfflineTacticalBriefing(availInput);
  const availAsync = await buildOfflineTacticalBriefingAsync(availInput);
  assert.ok(availAsync);
  assert.equal(availAsync.analysisMarkdown, availSync.analysisMarkdown);
  assert.match(
    availAsync.analysisMarkdown,
    /Tomas De Smet \(Pulled Hamstring, Moderate, ret 2027-11-12, misses 2m, back vs Gent \(H\)\)/,
  );
  assert.match(
    availAsync.analysisMarkdown,
    /Low Condition \(< 90%\):.*Bram Peeters \(M \(C\), 84%\)/,
  );
  assert.match(
    availAsync.analysisMarkdown,
    /Low Sharpness Watch \(< 70%\):.*Lukas Vermeulen \(D \(C\), 55%\)/,
  );
  assert.match(
    availAsync.analysisMarkdown,
    /Load-Risk & Injury-Prone Starters:.*Bram Peeters \(M \(C\), Load Risk:/,
  );
  assert.equal(availAsync.analysisMarkdown.includes('Bram Peeters (M (C), 0%)'), false);

  const trainInput = makeBaseInput({
    players: medicalPlayers,
    hydratedFmSave,
    userQuery: 'What should our weekly training focus be?',
  });
  const trainSync = buildOfflineTacticalBriefing(trainInput);
  const trainAsync = await buildOfflineTacticalBriefingAsync(trainInput);
  assert.ok(trainAsync);
  assert.equal(trainAsync.analysisMarkdown, trainSync.analysisMarkdown);
  assert.match(
    trainAsync.analysisMarkdown,
    /Match Sharpness Watch \(< 70%\):\*\* Lukas Vermeulen \(55%\)/,
  );
  assert.equal(trainAsync.analysisMarkdown.includes('Bram Peeters (0%)'), false);
  assert.match(
    trainAsync.analysisMarkdown,
    /Load-Risk & Recovery Watch:.*Low Condition \(< 90%\): Bram Peeters \(84%\).*Load-Risk Starters: Bram Peeters \(Load Risk\)/,
  );

  // Even if dynamic medical chunk fails to load offline, sharpness 0 sentinel must never leak as 0%
  const fallbackTrain = await buildOfflineTacticalBriefingAsync(trainInput, {
    moduleLoaders: ALL_REJECTING_LOADERS,
  });
  assert.ok(fallbackTrain);
  assert.equal(fallbackTrain.analysisMarkdown.includes('Bram Peeters (0%)'), false);
});

test('offline briefings exclude loaned-out players and trialists and trust medical.injuredCount === 0', async () => {
  const activePositions = [
    'GK',
    'D (R)',
    'D (C)',
    'D (C)',
    'D (L)',
    'DM',
    'M (C)',
    'M (C)',
    'AM (R)',
    'AM (L)',
    'ST (C)',
  ];
  const activePlayers: PlayerRecord[] = activePositions.map((pos, idx) =>
    makePlayer({
      id: `act-${idx}`,
      uid: 3000 + idx,
      name: `Active Player ${idx + 1}`,
      position: pos,
      ability: 3.5,
      status: 'Starter',
      morale: 'Good',
      rawMorale: 14,
      isCaptain: idx === 2,
    }),
  );
  const explicitLoanedOut = {
    ...makePlayer({
      id: 'out-exp',
      uid: 3901,
      name: 'Loaned Out Captain',
      position: 'ST (C)',
      ability: 5.0,
      status: 'Injured',
      onLoan: true,
      isCaptain: true,
      morale: 'Abysmal',
      rawMorale: 3,
      activeSuspensions: [
        {
          playerUid: 3901,
          playerName: 'Loaned Out Captain',
          competitionName: 'League',
          matchesRemaining: 1,
          scope: 'league',
          reason: 'Red card',
        },
      ],
      attributes: {
        ...makePlayer().attributes,
        jumpingReach: 20,
        corners: 20,
        freeKicks: 20,
        penalties: 20,
      },
    }),
    isLoanedOut: true,
  } as PlayerRecord & { isLoanedOut?: boolean };
  const inferredAwayLoan = makePlayer({
    id: 'out-inf',
    uid: 3902,
    name: 'Inferred Away Loanee',
    position: 'M (C)',
    ability: 5.0,
    onLoan: true,
    ownerTeamType: 0,
    teamType: 2,
    morale: 'Poor',
    rawMorale: 5,
    isViceCaptain: true,
  });
  const injuredTrialist = makePlayer({
    id: 'tri-inj',
    uid: 3903,
    name: 'Injured Trialist',
    position: 'D (C)',
    ability: 4.5,
    status: 'Injured',
    onTrial: true,
    morale: 'Poor',
    rawMorale: 4,
    isViceCaptain: true,
  });

  const hydratedFmSave = {
    decodedPayload: {
      meta: { gameVersion: '27.2.1', buildNumber: 2536568, gameDateIso: '2027-11-01' },
      // Only loaned-out player is in decoded activeInjuries -> medical.injuredCount === 0!
      activeInjuries: [
        {
          playerUid: 3901,
          playerName: 'Loaned Out Captain',
          typeName: 'Twisted Ankle',
          severity: 'Minor',
          cause: 'Match',
          expectedReturn: '2027-11-10',
        },
      ],
      upcomingFixtures: [
        { dateIso: '2027-11-05', opponent: 'Rival FC', venue: 'H', competition: 'League' },
      ],
    },
    loansOut: [
      {
        name: 'Loaned Out Captain',
        club: 'Borrow FC',
        position: 'ST (C)',
        age: 23,
        ability: 5.0,
        potential: 5.0,
      },
    ],
  } as unknown as HydratedSaveState;

  const base = makeBaseInput({
    players: [...activePlayers, explicitLoanedOut, inferredAwayLoan, injuredTrialist],
    hydratedFmSave,
  });

  // 1. Availability: medical.injuredCount === 0 must be trusted (no fallback to loaned-out or injured trialist)
  const availRes = await buildOfflineTacticalBriefingAsync({
    ...base,
    userQuery: 'Who is injured or suspended for the next match?',
  });
  assert.ok(availRes);
  assert.match(availRes.analysisMarkdown, /Injuries \(0\):\*\* None reported/);
  assert.equal(availRes.analysisMarkdown.includes('Loaned Out Captain'), false);
  assert.equal(availRes.analysisMarkdown.includes('Inferred Away Loanee'), false);
  assert.equal(availRes.analysisMarkdown.includes('Injured Trialist'), false);

  // 2. Fallback availability when medical chunk fails must still exclude loaned-out & trialists
  const fallbackAvail = await buildOfflineTacticalBriefingAsync(
    {
      ...base,
      hydratedFmSave: {
        decodedPayload: {
          meta: { gameVersion: '27.2.1', buildNumber: 2536568, gameDateIso: '2027-11-01' },
          activeInjuries: [],
          upcomingFixtures: [
            { dateIso: '2027-11-05', opponent: 'Rival FC', venue: 'H', competition: 'League' },
          ],
        },
      } as unknown as HydratedSaveState,
      userQuery: 'Who is injured or suspended for the next match?',
    },
    { moduleLoaders: ALL_REJECTING_LOADERS },
  );
  assert.ok(fallbackAvail);
  assert.match(fallbackAvail.analysisMarkdown, /Injuries \(0\):\*\* None reported/);
  assert.equal(fallbackAvail.analysisMarkdown.includes('Loaned Out Captain'), false);
  assert.equal(fallbackAvail.analysisMarkdown.includes('Injured Trialist'), false);

  // 3. Morale & captaincy must exclude loaned-out & trialists
  const moraleRes = await buildOfflineTacticalBriefingAsync({
    ...base,
    userQuery: 'Check squad morale and dressing room leadership',
  });
  assert.ok(moraleRes);
  assert.equal(moraleRes.analysisMarkdown.includes('Loaned Out Captain'), false);
  assert.equal(moraleRes.analysisMarkdown.includes('Inferred Away Loanee'), false);
  assert.equal(moraleRes.analysisMarkdown.includes('Injured Trialist'), false);
  assert.ok(moraleRes.analysisMarkdown.includes('Active Player 3 (Captain)'));

  // 4. Best XI & Set Pieces must exclude loaned-out & trialists
  const xiRes = await buildOfflineTacticalBriefingAsync({
    ...base,
    userQuery: 'Pick our best XI and set piece takers',
  });
  assert.ok(xiRes);
  assert.equal(xiRes.analysisMarkdown.includes('Loaned Out Captain'), false);
  assert.equal(xiRes.analysisMarkdown.includes('Inferred Away Loanee'), false);
  assert.equal(xiRes.analysisMarkdown.includes('Injured Trialist'), false);

  // 5. Loan Watch still reports loaned-out players
  const loanWatchRes = await buildOfflineTacticalBriefingAsync({
    ...base,
    userQuery: 'Give me a loan watch update on our loaned out players',
  });
  assert.ok(loanWatchRes);
  assert.ok(loanWatchRes.analysisMarkdown.includes('Loaned Out Captain'));
});

test('async offline unmatched player_evaluation falls through with full_briefing deps and guards age, rating, away-loan, and wage headroom sentinels', async () => {
  const players: PlayerRecord[] = [
    makePlayer({
      id: 'gk-1',
      uid: 4001,
      name: 'Jordan Keeper',
      position: 'GK',
      condition: 82,
      sharpness: 60,
    }),
    makePlayer({
      id: 'st-zero',
      uid: 4002,
      name: 'Zero Sentinel',
      position: 'ST (C)',
      age: 0,
      rating: 0,
      onLoan: true,
      ownerTeamType: 0,
      teamType: 2,
    }),
    makePlayer({
      id: 'mc-1',
      uid: 4003,
      name: 'Sam Midfielder',
      position: 'M (C)',
      age: 22,
      rating: 7.4,
    }),
  ];

  const hydratedFmSave = {
    decodedPayload: {
      meta: { gameVersion: '27.2.1', buildNumber: 2536568, gameDateIso: '2027-11-01' },
      finances: {
        balance: 5_000_000,
        transferBudgetRemaining: 1_000_000,
        wageBudgetWeekly: -1,
        wagePayrollWeekly: 8_000,
      },
    },
  } as unknown as HydratedSaveState;

  // 1. Unmatched player_evaluation falls through to full_briefing with set-piece and medical readiness deps matching sync
  const unmatchedInput = makeBaseInput({
    players,
    hydratedFmSave,
    userQuery: 'Evaluate player Nonexistent Ghostname',
  });
  const unmatchedSync = buildOfflineTacticalBriefing(unmatchedInput);
  const unmatchedAsync = await buildOfflineTacticalBriefingAsync(unmatchedInput);
  assert.ok(unmatchedAsync);
  assert.equal(unmatchedAsync.analysisMarkdown, unmatchedSync.analysisMarkdown);
  assert.ok(
    unmatchedAsync.analysisMarkdown.includes('Set-Piece Specialists'),
    'Unmatched player_evaluation fallthrough must emit Set-Piece Specialists',
  );
  assert.ok(
    unmatchedAsync.analysisMarkdown.includes('Low Condition') ||
      unmatchedAsync.analysisMarkdown.includes('Low Sharpness'),
    'Unmatched player_evaluation fallthrough must emit medical readiness',
  );

  // 2. player_evaluation guards age <= 0 and rating <= 0 as -- and never mislabels inferred away loan as Incoming Loan
  const evalRes = await buildOfflineTacticalBriefingAsync(
    makeBaseInput({
      players,
      hydratedFmSave,
      userQuery: 'Compare Zero Sentinel and Sam Midfielder',
    }),
  );
  assert.ok(evalRes);
  assert.ok(
    evalRes.analysisMarkdown.includes('Age --'),
    `Expected Age -- for age 0 sentinel: ${evalRes.analysisMarkdown}`,
  );
  assert.equal(evalRes.analysisMarkdown.includes('Age 0'), false);
  assert.ok(
    evalRes.analysisMarkdown.includes('Avg Rating --'),
    `Expected Avg Rating -- for rating 0 sentinel: ${evalRes.analysisMarkdown}`,
  );
  assert.equal(evalRes.analysisMarkdown.includes('Avg Rating 0.00'), false);
  assert.equal(
    evalRes.analysisMarkdown.includes('Incoming Loan'),
    false,
    'Inferred away-loan player must not be labeled as Incoming Loan',
  );

  // 3. finances omits Weekly Wage Headroom when wageBudgetWeekly or wagePayrollWeekly is -1
  const finRes = await buildOfflineTacticalBriefingAsync(
    makeBaseInput({
      players,
      hydratedFmSave,
      userQuery: 'Review our club finances and wage budget',
    }),
  );
  assert.ok(finRes);
  assert.equal(
    finRes.analysisMarkdown.includes('Weekly Wage Headroom'),
    false,
    `Must omit Weekly Wage Headroom when wageBudgetWeekly is -1: ${finRes.analysisMarkdown}`,
  );
});
