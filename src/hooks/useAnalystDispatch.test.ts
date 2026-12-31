import assert from 'node:assert/strict';
import test from 'node:test';
import { useAnalystDispatch } from './useAnalystDispatch.ts';
import type {
  AnalystDispatchOptions,
  AnalystTurnStorageSnapshot,
  AttachedFmFile,
} from './useAnalystDispatch.ts';
import type { ChatTurnPayload } from '../services/chatStorage.ts';
import type { PlayerRecord } from '../types/fm27.ts';
import type { RecruitmentTarget } from '../types/fmSave.ts';
import { makeComponentSquad } from '../test/componentFixtures.ts';
import { createMemoryStorage } from '../utils/browserStorage.ts';
import { PERSONAL_PLAYBOOK_STORAGE_KEY } from '../utils/personalPlaybookMeta.ts';
import { MISSING_VALUE } from '../utils/displayValue.ts';
import type { HydratedSaveState } from '../utils/fmSaveHydrator.ts';
import { installFakeTimers } from '../testUtils/clientRecoveryTestHelpers.ts';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry.ts';
import { resetUsageSignalStateForTests } from '../utils/usageSignals.ts';

/**
 * The hook reads and writes state the workspace owns. These tests stand in for
 * that state and check the one thing the user can see leave the app: the prompt
 * handed to the analyst.
 */
function makeOptions(
  captured: ChatTurnPayload[],
  overrides: Partial<AnalystDispatchOptions> = {},
): AnalystDispatchOptions {
  return {
    analystAbortRef: { current: null },
    chatClubKeyRef: { current: 'club:kvv-zelzate' },
    currentSaveDate: '11/08/2027',
    matches: [],
    nextEventNum: 12,
    onAddMatch: () => {},
    players: [],
    reasoningMode: 'fast_lite',
    setChatError: () => {},
    setChatFallbackNotice: () => {},
    setDismissedPreFlightSignature: () => {},
    setIsSending: () => {},
    setPreFlightDispatchValidation: () => {},
    turns: [],
    updateTurnsForClub: (_key, action) => {
      const base: ChatTurnPayload[] = captured.slice();
      const next = typeof action === 'function' ? action(base) : action;
      captured.length = 0;
      captured.push(...next);
    },
    ...overrides,
  };
}

function makeHydratedSave(overrides: Partial<HydratedSaveState> = {}): HydratedSaveState {
  const base = {
    saveDateLabel: '11/08/2027',
    nextFixtureLabel: 'vs KAA Gent (3rd)',
    leagueStandingLabel: '3rd',
    wageComplianceLabel: '£11k/wk',
    balanceLabel: '£1.2M',
    changedPlayers: [],
    removedPlayers: [],
    newMatchesCount: 0,
    updatedSquad: [],
    updatedMatches: [],
    decodedPayload: {
      meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', clubUid: 42 },
      extractionWarnings: [],
    },
  };
  return { ...base, ...overrides } as unknown as HydratedSaveState;
}

function makeAttachedSave(): AttachedFmFile {
  return {
    id: 'fm-1',
    name: 'auto_save_v03_.fm',
    kind: 'FM_SAVE_DECODED',
    badgeLabel: 'Save',
    promptContext: 'decoded save context',
    hydratedSave: makeHydratedSave(),
  };
}

test('a typed prompt reaches the analyst exactly as the user wrote it', async () => {
  const captured: ChatTurnPayload[] = [];
  const dispatch = useAnalystDispatch(makeOptions(captured));

  await dispatch({
    promptText: '  Where am I weakest before the Gent game?  ',
    imagesToSend: [],
    fmFilesToSend: [],
  });

  const userTurn = captured.find((turn) => turn.role === 'user');
  assert.ok(userTurn, 'the user turn is written before the request');
  assert.equal(userTurn.userText, '  Where am I weakest before the Gent game?  ');
  assert.deepEqual(userTurn.imageNames, []);
  assert.match(userTurn.id, /^user-\d+$/);
});

test('no typed prompt falls back to the import sentence, naming every attached file', async () => {
  const captured: ChatTurnPayload[] = [];
  const dispatch = useAnalystDispatch(makeOptions(captured));

  await dispatch({
    promptText: '',
    imagesToSend: [{ base64: 'AAA', mimeType: 'image/png', name: 'squad.png' }],
    fmFilesToSend: [makeAttachedSave()],
  });

  const userTurn = captured.find((turn) => turn.role === 'user');
  assert.ok(userTurn);
  assert.equal(
    userTurn.userText,
    "Imported auto_save_v03_.fm, squad.png — analyse my squad, played results, league standing, finances, and injuries against Bobby Dean's Playbook v2.0, and give me a concise tactical & rotation plan from 11/08/2027 forward.",
  );
  assert.deepEqual(userTurn.imageNames, ['auto_save_v03_.fm', 'squad.png']);
});

test('the fallback sentence uses the save date the import reports, not the one on screen', async () => {
  const captured: ChatTurnPayload[] = [];
  const dispatch = useAnalystDispatch(makeOptions(captured));

  await dispatch({
    promptText: '',
    imagesToSend: [],
    fmFilesToSend: [
      {
        ...makeAttachedSave(),
        hydratedSave: makeHydratedSave({ saveDateLabel: '01/09/2027' }),
      },
    ],
  });

  const userTurn = captured.find((turn) => turn.role === 'user');
  assert.ok(userTurn);
  assert.match(userTurn.userText ?? '', /from 01\/09\/2027 forward\.$/);
});

test('an empty prompt with nothing attached still writes a turn and never leaves sending on', async () => {
  const captured: ChatTurnPayload[] = [];
  const sending: boolean[] = [];
  const dispatch = useAnalystDispatch(
    makeOptions(captured, { setIsSending: (value) => sending.push(Boolean(value)) }),
  );

  await dispatch({ promptText: '', imagesToSend: [], fmFilesToSend: [] });

  assert.ok(captured.some((turn) => turn.role === 'user'));
  assert.equal(sending[0], true);
  assert.equal(sending[sending.length - 1], false);
});

test('cancelling an in-flight turn returns aborted outcome and removes the pending user turn', async () => {
  const captured: ChatTurnPayload[] = [];
  const analystAbortRef: { current: AbortController | null } = { current: null };
  const originalFetch = globalThis.fetch;

  globalThis.fetch = ((_input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      signal?.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
      queueMicrotask(() => analystAbortRef.current?.abort());
    })) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(makeOptions(captured, { analystAbortRef }));
    const outcome = await dispatch({
      promptText: 'How do we counter a 3-5-2 wing-back system?',
      imagesToSend: [{ base64: 'AAA', mimeType: 'image/png', name: 'tactical-shape.png' }],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'aborted');
    assert.deepEqual(captured, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('non-recoverable HTTP 400 error removes user turn, sets plain-language chatError, and returns failed outcome with preserved FM_EXPORT merge result', async () => {
  const captured: ChatTurnPayload[] = [];
  const state = { chatError: null as string | null };
  let mergeCallCount = 0;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: 'Prompt rejected for test validation.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        setChatError: (value) => {
          state.chatError = typeof value === 'function' ? value(state.chatError) : value;
        },
        onBulkMergePlayers: () => {
          mergeCallCount += 1;
          return {
            updatedSquad: [],
            matchedCount: 1,
            addedCount: 0,
            replacedCount: 0,
            mode: 'merge',
            changedPlayers: [{ name: 'J. Smith', changes: ['Morale: Good -> Superb'] }],
          };
        },
      }),
    );

    const exportFile: AttachedFmFile = {
      id: 'exp-1',
      name: 'squad.html',
      kind: 'FM_EXPORT',
      badgeLabel: 'squad.html',
      promptContext: 'export context',
      parsedExport: {
        parsedPlayers: [{ name: 'J. Smith' }],
        detectedDate: '12/08/2027',
        summary: '1 player',
      } as unknown as NonNullable<AttachedFmFile['parsedExport']>,
    };

    const firstOutcome = await dispatch({
      promptText: 'Audit my midfield rotation',
      imagesToSend: [],
      fmFilesToSend: [exportFile],
    });

    assert.equal(firstOutcome.status, 'failed');
    assert.equal(mergeCallCount, 1);
    assert.deepEqual(captured, []);
    assert.ok(
      state.chatError !== null && /Prompt rejected for test validation\./.test(state.chatError),
    );
    assert.ok(
      firstOutcome.fmFiles[0]?.initialMergeResult,
      'merge result is preserved on restored attachment',
    );

    // Retrying with the restored attachment must not re-run onBulkMergePlayers.
    const retryOutcome = await dispatch({
      promptText: 'Audit my midfield rotation',
      imagesToSend: [],
      fmFilesToSend: firstOutcome.fmFiles,
    });
    assert.equal(retryOutcome.status, 'failed');
    assert.equal(mergeCallCount, 1, 'retrying restored FM_EXPORT must not duplicate squad merge');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('structured AI_KEY_MISSING response triggers offline briefing fallback without exposing GEMINI_API_KEY', async () => {
  const captured: ChatTurnPayload[] = [];
  const state = {
    fallbackNotice: null as string | null,
    chatError: null as string | null,
  };
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        code: 'AI_KEY_MISSING',
        error: 'Live AI briefings are unavailable on this server right now.',
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      },
    )) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        setChatFallbackNotice: (value) => {
          state.fallbackNotice = typeof value === 'function' ? value(state.fallbackNotice) : value;
        },
        setChatError: (value) => {
          state.chatError = typeof value === 'function' ? value(state.chatError) : value;
        },
      }),
    );

    const outcome = await dispatch({
      promptText: 'Who should start up front?',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'offline_fallback');
    assert.equal(state.chatError, null);
    assert.ok(state.fallbackNotice !== null && !state.fallbackNotice.includes('GEMINI_API_KEY'));
    assert.equal(captured.length, 2, 'keeps user turn + offline assistant turn');
    assert.equal(captured[1]?.role, 'assistant');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R220: screenshot match logging populates formation only when parsed from analyst response', async () => {
  const captured: ChatTurnPayload[] = [];
  const addedMatches: import('../types/fm27.ts').MatchLogEntry[] = [];
  const originalFetch = globalThis.fetch;

  const responses = [
    {
      screenDetected: 'Match Result',
      inGameDate: '15/09/2027',
      analysisMarkdown: 'Strong win.',
      immediateClicks: [],
      followUpQuestions: [],
      isMatchResult: true,
      chronicleTitle: 'vs RWDM',
      chronicleOutcomeMetric: 'W 2-1',
      playerUpdates: [],
      matchFields: {
        opponent: 'RWDM',
        score: '2 - 1',
        competition: 'Challenger Pro League',
        venue: 'H',
        result: 'W',
        formation: '4-3-3 DM Wide',
        xGFor: 2.14,
        xGAgainst: 0.85,
        possession: 58,
        passCompletion: 87,
        shotsFor: '16',
        shotsAgainst: '7',
        cccFor: 2,
        cccAgainst: 0,
        goalTimeline: '12m, 64m',
        potm: 'Test Player',
        defensiveWatchpoints: 'None',
        tacticalAudit: 'Controlled transitions',
      },
      sourceCitations: [],
    },
    {
      screenDetected: 'Match Result',
      inGameDate: '22/09/2027',
      analysisMarkdown: 'Tight draw.',
      immediateClicks: [],
      followUpQuestions: [],
      isMatchResult: true,
      chronicleTitle: 'vs Lommel SK',
      chronicleOutcomeMetric: 'D 1-1',
      playerUpdates: [],
      matchFields: {
        opponent: 'Lommel SK',
        score: '1 - 1',
        competition: 'Challenger Pro League',
        venue: 'A',
        result: 'D',
        xGFor: 1.1,
        xGAgainst: 1.0,
        possession: 51,
        passCompletion: 82,
        shotsFor: '11',
        shotsAgainst: '9',
        cccFor: 1,
        cccAgainst: 1,
        goalTimeline: '30m',
        potm: 'Test Player',
        defensiveWatchpoints: 'None',
        tacticalAudit: 'Even match',
      },
      sourceCitations: [],
    },
  ];
  let callIdx = 0;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify(responses[callIdx++]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        clubName: 'KVV Zelzate',
        onAddMatch: (match) => {
          addedMatches.push(match);
        },
      }),
    );

    await dispatch({
      promptText: 'Log this match',
      imagesToSend: [{ base64: 'AAA', mimeType: 'image/png', name: 'match1.png' }],
      fmFilesToSend: [],
    });
    await dispatch({
      promptText: 'Log this second match',
      imagesToSend: [{ base64: 'BBB', mimeType: 'image/png', name: 'match2.png' }],
      fmFilesToSend: [],
    });

    assert.equal(addedMatches.length, 2);
    assert.equal(addedMatches[0].formation, '4-3-3 DM Wide');
    assert.equal('formation' in addedMatches[1], false);
    assert.equal(addedMatches[1].formation, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R244: fallback notices stay plain-language across 404, missing-key, 429, 503, 504, and offline failures', async () => {
  const forbidden = /\bHTTP\b|Network error|API key|static preview|Zero-API-Key|GEMINI_API_KEY/i;
  const originalFetch = globalThis.fetch;

  const scenarios: Array<{
    name: string;
    mockFetch: () => Promise<Response>;
  }> = [
    {
      name: 'HTTP 404 static host',
      mockFetch: async () => new Response('Not Found', { status: 404 }),
    },
    {
      name: 'missing API key',
      mockFetch: async () =>
        new Response(
          JSON.stringify({
            code: 'AI_KEY_MISSING',
            error: 'GEMINI_API_KEY is not configured',
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } },
        ),
    },
    {
      name: 'HTTP 429 rate limit',
      mockFetch: async () =>
        new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }),
    },
    {
      name: 'HTTP 503 overload',
      mockFetch: async () =>
        new Response(JSON.stringify({ error: 'Service unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
    },
    {
      name: 'HTTP 504 timeout',
      mockFetch: async () => new Response('', { status: 504 }),
    },
    {
      name: 'network offline failure',
      mockFetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    },
  ];

  try {
    for (const scenario of scenarios) {
      const captured: ChatTurnPayload[] = [];
      const notices: string[] = [];
      globalThis.fetch = scenario.mockFetch as typeof fetch;

      const dispatch = useAnalystDispatch(
        makeOptions(captured, {
          setChatFallbackNotice: (value) => {
            const next = typeof value === 'function' ? value(notices.at(-1) ?? null) : value;
            if (next) notices.push(next);
          },
        }),
      );

      const outcome = await dispatch({
        promptText: 'Explain how Dual-Phase 4-3-3 tactics work in FM27',
        imagesToSend: [],
        fmFilesToSend: [],
      });

      assert.equal(outcome.status, 'offline_fallback', `${scenario.name} should fall back locally`);
      assert.ok(notices.length > 0, `${scenario.name} should set a fallback notice`);
      for (const notice of notices) {
        assert.doesNotMatch(
          notice,
          forbidden,
          `${scenario.name} leaked jargon in notice: "${notice}"`,
        );
      }
      const assistantTurn = captured.find((t) => t.role === 'assistant');
      assert.ok(assistantTurn, `${scenario.name} should append a local assistant turn`);
      assert.doesNotMatch(
        assistantTurn.analysisMarkdown ?? '',
        forbidden,
        `${scenario.name} leaked jargon in offline reply`,
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R279: chat match logging uses MISSING_VALUE instead of literal U+2014 when optional fields are absent', async () => {
  const captured: ChatTurnPayload[] = [];
  const addedMatches: import('../types/fm27.ts').MatchLogEntry[] = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        screenDetected: 'Match Result',
        inGameDate: '29/09/2027',
        analysisMarkdown: 'Compact away draw.',
        immediateClicks: [],
        followUpQuestions: [],
        isMatchResult: true,
        chronicleTitle: 'vs Deinze',
        chronicleOutcomeMetric: 'D 0-0',
        playerUpdates: [],
        matchFields: {
          opponent: 'Deinze',
          score: '0 - 0',
          competition: 'Challenger Pro League',
          venue: 'A',
          result: 'D',
          xGFor: 0.72,
          xGAgainst: 0.65,
          possession: 49,
          passCompletion: 81,
          shotsFor: null,
          shotsAgainst: null,
          cccFor: 0,
          cccAgainst: 0,
          goalTimeline: null,
          potm: null,
          defensiveWatchpoints: null,
          tacticalAudit: 'Controlled block',
        },
        sourceCitations: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        clubName: 'KVV Zelzate',
        onAddMatch: (match) => {
          addedMatches.push(match);
        },
      }),
    );

    await dispatch({
      promptText: 'Log this match',
      imagesToSend: [{ base64: 'AAA', mimeType: 'image/png', name: 'match.png' }],
      fmFilesToSend: [],
    });

    assert.equal(addedMatches.length, 1);
    assert.equal(addedMatches[0].shotsFor, MISSING_VALUE);
    assert.equal(addedMatches[0].shotsAgainst, MISSING_VALUE);
    assert.equal(addedMatches[0].potm, MISSING_VALUE);
    assert.equal(addedMatches[0].defensiveWatchpoints, MISSING_VALUE);
    assert.notEqual(addedMatches[0].shotsFor, '—');
    assert.notEqual(addedMatches[0].potm, '—');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R287: offline fallback forwards staff, recruitmentCases, trackedTargets, liveGovernance, and liveLastMatchTactic', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;

  const basePlayer = {
    id: 'st-1',
    number: 9,
    name: 'Mbey Epolo',
    position: 'ST',
    apps: '12',
    minutes: 1000,
    rating: 7.3,
    goals: 7,
    xG: 5.5,
    xGPer90: 0.5,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.14,
    drbPer90: 1.2,
    prPassesPer90: 2.1,
    hdrPct: 50,
    intPer90: 0.5,
    tckPct: 60,
    personality: 'Professional',
    age: 23,
    ability: 4.0,
    potential: 4.5,
    expires: '2027-06-30',
    nation: 'BEL',
    wagePw: 1200,
    status: 'Starter' as const,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 13,
      determination: 14,
      passing: 12,
      finishing: 15,
      tackling: 8,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 15,
    },
    ipRole: 'Channel Forward',
    oopRole: 'Centre Forward',
    notes: '',
  };

  try {
    // 1. Shortlist + recruitmentCases forwarded
    const shortlistCaptured: ChatTurnPayload[] = [];
    const shortlistDispatch = useAnalystDispatch(
      makeOptions(shortlistCaptured, {
        clubName: 'KVV Zelzate',
        players: [basePlayer],
        trackedTargets: [
          {
            uid: 501,
            name: 'Niels Shortlist',
            primaryPosition: 'MC',
            secondaryPositions: [],
            age: 21,
            nationality: 'BEL',
            currentClub: 'Free Agent',
            isFreeAgent: true,
            currentWagePw: 400,
            demandedWageEur: 400,
            transferValue: 0,
            expires: '2027-06-30',
            contractExpiryMonths: 0,
            personality: 'Professional',
            attributes: { stamina: 16, pace: 14, passing: 13, workRate: 15 },
          },
        ],
        recruitmentCases: [
          {
            id: 'rc-1',
            playerName: 'Niels Shortlist',
            position: 'MC',
            age: 21,
            currentClub: 'Free Agent',
            targetIpRole: 'Central Midfielder',
            targetOopRole: 'Central Midfielder',
            interest: 'Interested',
            stage: 'Agent Enquiry',
            estimatedFee: 'Free',
            estimatedWagePw: 450,
            expiresOn: '2027-06-30',
            notes: '',
            updatedAt: '2027-08-11',
          },
        ],
      }),
    );

    const shortlistOutcome = await shortlistDispatch({
      promptText: 'Who on my shortlist has high stamina?',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(shortlistOutcome.status, 'offline_fallback');
    const shortlistReply = shortlistCaptured.find((t) => t.role === 'assistant');
    assert.match(shortlistReply?.analysisMarkdown ?? '', /Niels Shortlist/);
    assert.match(shortlistReply?.analysisMarkdown ?? '', /Active Recruitment Cases/);

    // 2. Staff forwarded
    const staffCaptured: ChatTurnPayload[] = [];
    const staffDispatch = useAnalystDispatch(
      makeOptions(staffCaptured, {
        clubName: 'KVV Zelzate',
        players: [basePlayer],
        staff: [
          {
            id: 'stf-1',
            name: 'Pieter Backroom',
            role: 'Coach',
            age: 40,
            nation: 'BEL',
            club: 'KVV Zelzate',
            wagePw: 500,
            expires: '2027-09-30',
            attributes: {
              attacking: 12,
              defending: 12,
              fitness: 10,
              goalkeeping: 5,
              mental: 11,
              possession: 12,
              set_pieces: 10,
              tactical: 12,
              technical: 11,
              working_with_youngsters: 12,
              adaptability: 10,
              authority: 12,
              determination: 13,
              judging_player_ability: 11,
              judging_player_potential: 11,
              judging_staff_ability: 10,
              man_management: 11,
              motivating: 12,
              negotiating: 8,
              physiotherapy: 4,
              sports_science: 4,
              tactical_knowledge: 12,
              analysing_data: 10,
            },
          },
        ],
      }),
    );
    const staffOutcome = await staffDispatch({
      promptText: 'Review my backroom coaching staff',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(staffOutcome.status, 'offline_fallback');
    const staffReply = staffCaptured.find((t) => t.role === 'assistant');
    assert.match(staffReply?.analysisMarkdown ?? '', /Pieter Backroom/);

    // 3. liveGovernance + liveLastMatchTactic forwarded
    const overviewCaptured: ChatTurnPayload[] = [];
    const overviewDispatch = useAnalystDispatch(
      makeOptions(overviewCaptured, {
        clubName: 'KVV Zelzate',
        players: [basePlayer],
        liveLastMatchTactic: {
          source: 'active_save_tactic',
          tacticName: 'Live Custom Press',
          inPossessionFormation: '4-3-3 DM Wide',
          outOfPossessionFormation: '4-4-2 Mid Block',
          mentality: 'Positive',
          styleName: 'Gegenpress',
          teamInstructions: {},
          starters: [],
          substitutes: [],
          hasDecodedInstructions: false,
          tacticalEffectivenessScore: 84,
          tacticalEffectivenessNotes: [],
        } as never,
        liveGovernance: {
          managerContract: { available: false },
          boardConfidence: { available: false, label: 'Not exposed' },
          supporterConfidence: { available: false, label: 'Not exposed' },
          boardObjectives: [],
          clubPromises: [],
          playerPromiseAudits: [
            {
              playerName: 'Mbey Epolo',
              promisedPlayingTime: 'Star Player',
              actualMinutesSharePct: 40,
              status: 'at_risk',
            },
          ],
          promisesAtRiskCount: 1,
          binaryProbedFields: [],
          unavailableNotes: [],
        } as never,
      }),
    );
    const overviewOutcome = await overviewDispatch({
      promptText: 'How are our finances and league standing?',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(overviewOutcome.status, 'offline_fallback');
    const overviewReply = overviewCaptured.find((t) => t.role === 'assistant');
    assert.match(overviewReply?.analysisMarkdown ?? '', /Live Custom Press/);
    assert.match(overviewReply?.analysisMarkdown ?? '', /Playing-Time Promise Risks/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R332: partial save with undefined decodedPayload and omitted match xG completes Analyst context assembly without throwing', async () => {
  const captured: ChatTurnPayload[] = [];
  const state = { chatError: null as string | null };
  const originalFetch = globalThis.fetch;
  let capturedBody = '';

  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    capturedBody = typeof init?.body === 'string' ? init.body : '';
    return new Response(
      JSON.stringify({
        screenDetected: 'Next Match Plan',
        inGameDate: '11/08/2027',
        analysisMarkdown: 'Compact 4-3-3 match plan ready.',
        immediateClicks: [],
        followUpQuestions: [],
        isMatchResult: false,
        playerUpdates: [],
        sourceCitations: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const partialSave = makeHydratedSave({ decodedPayload: undefined });
    const partialAttached: AttachedFmFile = {
      ...makeAttachedSave(),
      hydratedSave: makeHydratedSave({ decodedPayload: undefined }),
    };
    const partialMatch = {
      id: 'm-missing-xg',
      eventNumber: 1,
      date: '2027-08-08',
      competition: 'Challenger Pro League',
      opponent: 'Lommel SK',
      venue: 'H' as const,
      result: 'W' as const,
      score: '2-0',
      possession: 55,
      shotsFor: 12 as unknown as string,
      shotsAgainst: 5 as unknown as string,
      cccFor: 2,
      cccAgainst: 0,
      passCompletion: 83,
      goalTimeline: '',
      potm: 'Test Player',
      defensiveWatchpoints: '',
      tacticalAudit: '',
    } as unknown as import('../types/fm27.ts').MatchLogEntry;

    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        clubName: 'KVV Zelzate',
        managerName: 'Bobby Dean',
        hydratedFmSave: partialSave,
        matches: [partialMatch],
        setChatError: (value) => {
          state.chatError = typeof value === 'function' ? value(state.chatError) : value;
        },
      }),
    );

    const outcome = await dispatch({
      promptText: 'Give me the Next Match Plan and Squad & Wage Audit',
      imagesToSend: [],
      fmFilesToSend: [partialAttached],
    });

    assert.equal(outcome.status, 'completed');
    assert.equal(state.chatError, null);
    assert.ok(capturedBody.includes('KVV Zelzate'));
    assert.ok(captured.some((t) => t.role === 'assistant'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R332: unexpected runtime TypeError inside useAnalystDispatch falls back to Offline Briefing and never leaks raw TypeError text', async () => {
  const captured: ChatTurnPayload[] = [];
  const state = {
    chatError: null as string | null,
    fallbackNotice: null as string | null,
  };

  const dispatch = useAnalystDispatch(
    makeOptions(captured, {
      clubName: 'KVV Zelzate',
      hydratedFmSave: makeHydratedSave(),
      setPreFlightDispatchValidation: () => {
        throw new TypeError("Cannot read properties of undefined (reading 'toFixed')");
      },
      setChatError: (value) => {
        state.chatError = typeof value === 'function' ? value(state.chatError) : value;
      },
      setChatFallbackNotice: (value) => {
        state.fallbackNotice = typeof value === 'function' ? value(state.fallbackNotice) : value;
      },
    }),
  );

  const outcome = await dispatch({
    promptText: 'Build my Next Match Plan',
    imagesToSend: [],
    fmFilesToSend: [],
  });

  assert.equal(outcome.status, 'offline_fallback');
  assert.equal(state.chatError, null);
  assert.ok(state.fallbackNotice !== null);
  assert.doesNotMatch(state.fallbackNotice, /Cannot read properties|TypeError|toFixed/i);
  assert.ok(captured.some((t) => t.role === 'assistant'));

  // If the fallback itself also throws a secondary runtime error, surface a plain-language message
  const failingCaptured: ChatTurnPayload[] = [];
  const failingState = {
    chatError: null as string | null,
    fallbackNotice: null as string | null,
  };
  let turnUpdateCalls = 0;
  const failingDispatch = useAnalystDispatch(
    makeOptions(failingCaptured, {
      clubName: 'KVV Zelzate',
      hydratedFmSave: makeHydratedSave(),
      setPreFlightDispatchValidation: () => {
        throw new TypeError("Cannot read properties of undefined (reading 'meta')");
      },
      updateTurnsForClub: (_key, action) => {
        turnUpdateCalls += 1;
        if (turnUpdateCalls === 2) {
          throw new TypeError("Cannot read properties of undefined (reading 'push')");
        }
        const base: ChatTurnPayload[] = failingCaptured.slice();
        const next = typeof action === 'function' ? action(base) : action;
        failingCaptured.length = 0;
        failingCaptured.push(...next);
      },
      setChatError: (value) => {
        failingState.chatError =
          typeof value === 'function' ? value(failingState.chatError) : value;
      },
      setChatFallbackNotice: (value) => {
        failingState.fallbackNotice =
          typeof value === 'function' ? value(failingState.fallbackNotice) : value;
      },
    }),
  );

  const secondaryOutcome = await failingDispatch({
    promptText: 'Build my Next Match Plan',
    imagesToSend: [],
    fmFilesToSend: [],
  });

  assert.equal(secondaryOutcome.status, 'failed');
  assert.equal(failingState.fallbackNotice, null);
  assert.equal(failingState.chatError, 'Live AI Analyst could not complete this request.');
  assert.doesNotMatch(failingState.chatError, /Cannot read properties|TypeError/i);
});

test('R386: useAnalystDispatch forwards selectedSavedTacticIndex to live tactical context and offline briefing fallback', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const makeMultiTacticSave = () =>
    makeHydratedSave({
      decodedPayload: {
        meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', clubUid: 42 },
        extractionWarnings: [],
        tactics: [
          {
            index: 0,
            name: 'Slot 1 Home Press',
            inPossessionFormation: '4-3-3 DM Wide',
            outOfPossessionFormation: '4-4-2',
            mentality: 'Positive',
            styleName: 'Gegenpress',
            teamInstructions: {
              inPossession: ['Play Out of Defence'],
              inTransition: [],
              outOfPossession: [],
            },
            slots: [],
          },
          {
            index: 1,
            name: 'Slot 2 Away Counter',
            inPossessionFormation: '4-2-3-1 DM AM Wide',
            outOfPossessionFormation: '4-4-1-1',
            mentality: 'Balanced',
            styleName: 'Fluid Counter-Attack',
            teamInstructions: {
              inPossession: ['Pass Into Space'],
              inTransition: [],
              outOfPossession: [],
            },
            slots: [],
          },
          {
            index: 2,
            name: 'Slot 3 Hold Lead',
            inPossessionFormation: '3-4-2-1 DM',
            outOfPossessionFormation: '5-4-1',
            mentality: 'Cautious',
            styleName: 'Park the Bus',
            teamInstructions: {
              inPossession: ['Waste Time'],
              inTransition: [],
              outOfPossession: [],
            },
            slots: [],
          },
        ],
      } as never,
    });

  // 1. Live dispatch forwards selectedSavedTacticIndex = 1 (Slot 2/3) into liveAppContext
  let capturedLiveContext = '';
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { liveAppContext?: string };
    capturedLiveContext = body.liveAppContext ?? '';
    return new Response(
      JSON.stringify({
        screenDetected: 'Tactics',
        inGameDate: '11/08/2027',
        analysisMarkdown: 'Audited slot 2.',
        immediateClicks: [],
        followUpQuestions: [],
        sourceCitations: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const liveTurns: ChatTurnPayload[] = [];
  const liveDispatch = useAnalystDispatch(
    makeOptions(liveTurns, {
      clubName: 'KVV Zelzate',
      hydratedFmSave: makeMultiTacticSave(),
      selectedSavedTacticIndex: 1,
    }),
  );

  const liveOutcome = await liveDispatch({
    promptText: 'Audit my selected tactic',
    imagesToSend: [],
    fmFilesToSend: [],
  });

  assert.equal(liveOutcome.status, 'completed');
  assert.ok(
    capturedLiveContext.includes(
      'LAST GAME / ACTIVE SAVE TACTIC BLUEPRINT (Slot 2 Away Counter) [Slot 2/3]',
    ),
    'Live dispatch must inject selected slot 2 tactic header',
  );
  assert.ok(capturedLiveContext.includes('IP 4-2-3-1 DM AM Wide / OOP 4-4-1-1'));

  // 2. Offline fallback forwards selectedSavedTacticIndex = 2 (Slot 3/3) into buildOfflineTacticalBriefing
  globalThis.fetch = (async () => {
    throw new Error('Network offline');
  }) as typeof fetch;

  const offlineTurns: ChatTurnPayload[] = [];
  const offlineDispatch = useAnalystDispatch(
    makeOptions(offlineTurns, {
      clubName: 'KVV Zelzate',
      players: [
        {
          id: 'p-1',
          name: 'Mbey Epolo',
          position: 'ST',
          age: 23,
          ability: 3.5,
          potential: 4,
          status: 'Starter',
          ipRole: 'Channel Forward',
          oopRole: 'Central Outlet Centre Forward',
          wagePw: 1200,
          expires: '2028-06-30',
          goals: 8,
          assists: 2,
          xG: 6.5,
          xA: 1.8,
          rating: 7.2,
          apps: 12,
          minutes: 1000,
          attributes: {},
          positionRatings: { ST: 20 },
        } as never,
      ],
      hydratedFmSave: makeMultiTacticSave(),
      selectedSavedTacticIndex: 2,
    }),
  );

  const offlineOutcome = await offlineDispatch({
    promptText: 'Review my tactic formation',
    imagesToSend: [],
    fmFilesToSend: [],
  });

  assert.equal(offlineOutcome.status, 'offline_fallback');
  const assistantTurn = offlineTurns.find((turn) => turn.role === 'assistant');
  assert.ok(assistantTurn?.analysisMarkdown);
  assert.match(
    assistantTurn.analysisMarkdown,
    /Active Save Tactic \(Slot 3 Hold Lead · Slot 3\/3\)/,
  );
  assert.match(assistantTurn.analysisMarkdown, /IP 3-4-2-1 DM \/ OOP 5-4-1/);
});

test('R411: concurrent dispatch aborts prior in-flight AbortController, removes stale user turn, and completes second request', async () => {
  const captured: ChatTurnPayload[] = [];
  const analystAbortRef: { current: AbortController | null } = { current: null };
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  let firstSignalAborted = false;

  globalThis.fetch = ((_input: unknown, init?: RequestInit) => {
    fetchCount += 1;
    const callIdx = fetchCount;
    if (callIdx === 1) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            firstSignalAborted = true;
            reject(new DOMException('Superseded', 'AbortError'));
          },
          { once: true },
        );
      });
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          screenDetected: 'Tactics',
          inGameDate: '11/08/2027',
          analysisMarkdown: 'Second request answered cleanly.',
          immediateClicks: ['Check press trap'],
          followUpQuestions: ['Review set pieces?'],
          sourceCitations: ['Live Squad'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
  }) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(makeOptions(captured, { analystAbortRef }));

    const firstPromise = dispatch({
      promptText: 'First stale tactical question',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    // Wait a tick so the first request reaches fetch before dispatching the second
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fetchCount, 1);

    const secondPromise = dispatch({
      promptText: 'Second superseding tactical question',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    const [firstOutcome, secondOutcome] = await Promise.all([firstPromise, secondPromise]);
    assert.equal(firstSignalAborted, true, 'second dispatch must abort first AbortController');
    assert.equal(firstOutcome.status, 'aborted');
    assert.equal(secondOutcome.status, 'completed');

    assert.equal(
      captured.some((t) => t.userText === 'First stale tactical question'),
      false,
      'aborted first user turn must be removed',
    );
    assert.equal(
      captured.some((t) => t.userText === 'Second superseding tactical question'),
      true,
      'second user turn must remain in history',
    );
    assert.equal(
      captured.some(
        (t) => t.role === 'assistant' && t.analysisMarkdown === 'Second request answered cleanly.',
      ),
      true,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R411: aborting during same-mode (900ms) and deep-to-fast (600ms) retry backoff cancels cleanly without issuing retry fetch', async () => {
  const originalFetch = globalThis.fetch;

  // 1. Abort during 900ms same-mode backoff after HTTP 502
  {
    const captured: ChatTurnPayload[] = [];
    const analystAbortRef: { current: AbortController | null } = { current: null };
    const notices: Array<string | null> = [];
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response('Bad Gateway', {
        status: 502,
        headers: { 'Content-Type': 'text/plain' },
      });
    }) as typeof fetch;

    const fakeTimers = installFakeTimers();
    try {
      const dispatch = useAnalystDispatch(
        makeOptions(captured, {
          analystAbortRef,
          setChatFallbackNotice: (value) => {
            notices.push(typeof value === 'function' ? value(null) : value);
          },
        }),
      );

      const outcomePromise = dispatch({
        promptText: 'Audit pressing triggers',
        imagesToSend: [],
        fmFilesToSend: [],
      });

      // Let async dynamic imports & first fetch settle so the 900ms backoff timer is scheduled
      for (let i = 0; i < 20 && fakeTimers.activeCount() === 0; i += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      assert.equal(fetchCalls, 1);
      assert.equal(
        fakeTimers.timers.some((t) => t.delayMs === 900 && !t.fired),
        true,
      );

      // Abort while waiting in 900ms backoff, then fire timer
      analystAbortRef.current?.abort();
      assert.equal(fakeTimers.fireByDelay(900), 1);

      const outcome = await outcomePromise;
      assert.equal(outcome.status, 'aborted');
      assert.equal(fetchCalls, 1, 'must not issue second fetch after abort during 900ms backoff');
      assert.deepEqual(captured, []);
      assert.equal(notices[notices.length - 1], null);
    } finally {
      fakeTimers.restore();
      globalThis.fetch = originalFetch;
    }
  }

  // 2. Abort during 600ms deep-to-fast backoff after HTTP 504 on deep_high
  {
    const captured: ChatTurnPayload[] = [];
    const analystAbortRef: { current: AbortController | null } = { current: null };
    const notices: Array<string | null> = [];
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: 'Gateway timeout' }), {
        status: 504,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const fakeTimers = installFakeTimers();
    try {
      const dispatch = useAnalystDispatch(
        makeOptions(captured, {
          analystAbortRef,
          reasoningMode: 'deep_high',
          setChatFallbackNotice: (value) => {
            notices.push(typeof value === 'function' ? value(null) : value);
          },
        }),
      );

      const outcomePromise = dispatch({
        promptText: 'Deep audit my recruitment gaps',
        imagesToSend: [],
        fmFilesToSend: [],
      });

      for (let i = 0; i < 20 && fakeTimers.activeCount() === 0; i += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      assert.equal(fetchCalls, 1);
      assert.equal(
        fakeTimers.timers.some((t) => t.delayMs === 600 && !t.fired),
        true,
      );
      assert.ok(
        notices.some((n) => typeof n === 'string' && n.length > 0),
        'retrying_fast notice must be set before 600ms backoff',
      );

      analystAbortRef.current?.abort();
      assert.equal(fakeTimers.fireByDelay(600), 1);

      const outcome = await outcomePromise;
      assert.equal(outcome.status, 'aborted');
      assert.equal(
        fetchCalls,
        1,
        'must not issue fast_lite retry fetch after abort during 600ms backoff',
      );
      assert.deepEqual(captured, []);
      assert.equal(notices[notices.length - 1], null);
    } finally {
      fakeTimers.restore();
      globalThis.fetch = originalFetch;
    }
  }
});

test('R411: appendOfflineBriefing assembles full assistant turn on HTTP 404 and HTTP 503 recoverable failures', async () => {
  const originalFetch = globalThis.fetch;

  for (const status of [404, 503] as const) {
    const captured: ChatTurnPayload[] = [];
    const notices: Array<string | null> = [];
    const errors: Array<string | null> = [];

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: status === 404 ? 'Route not found' : 'Model busy' }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const dispatch = useAnalystDispatch(
        makeOptions(captured, {
          clubName: 'KVV Zelzate',
          nextEventNum: 19,
          hydratedFmSave: makeHydratedSave(),
          setChatFallbackNotice: (value) => {
            notices.push(typeof value === 'function' ? value(null) : value);
          },
          setChatError: (value) => {
            errors.push(typeof value === 'function' ? value(null) : value);
          },
        }),
      );

      const outcome = await dispatch({
        promptText: 'Summarise my squad depth and next fixture',
        imagesToSend: [],
        fmFilesToSend: [],
      });

      assert.equal(outcome.status, 'offline_fallback');
      assert.equal(errors[errors.length - 1], null);
      assert.ok(
        notices.some((n) => typeof n === 'string' && n.length > 0),
        `HTTP ${status} must emit a fallback notice`,
      );

      const offlineTurn = captured.find((t) => t.role === 'assistant');
      assert.ok(offlineTurn, `HTTP ${status} must append an offline assistant turn`);
      assert.match(offlineTurn.id, /^assistant-offline-\d+$/);
      assert.equal(offlineTurn.eventNumber, 19);
      assert.deepEqual(offlineTurn.playerUpdatesApplied, []);
      assert.ok(
        typeof offlineTurn.analysisMarkdown === 'string' && offlineTurn.analysisMarkdown.length > 0,
      );
      assert.ok(Array.isArray(offlineTurn.immediateClicks));
      assert.ok(Array.isArray(offlineTurn.followUpQuestions));
      assert.ok(Array.isArray(offlineTurn.sourceCitations));
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
});

test('R440: AI Analyst emits safe telemetry for abort, hard failure, fast_lite downgrade, and offline fallback with zero PII', async () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storageMap = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageMap.set(key, value);
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
    },
    configurable: true,
    writable: true,
  });
  const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];

  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();
  await initTelemetry(
    { posthogKey: 'phc_r440_analyst_test' },
    {
      loadPostHog: async () => ({
        init: () => {},
        capture: (event, properties) => {
          events.push({ event, properties });
        },
      }),
    },
  );

  try {
    // 1. User abort during initial request
    const abortRef: { current: AbortController | null } = { current: null };
    globalThis.fetch = ((_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
        queueMicrotask(() => abortRef.current?.abort());
      })) as typeof fetch;

    const dispatchAbort = useAnalystDispatch(
      makeOptions([], { analystAbortRef: abortRef, reasoningMode: 'deep_high' }),
    );
    const abortOutcome = await dispatchAbort({
      promptText: 'Secret prompt mentioning KVV Zelzate and Brian Brobbey',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(abortOutcome.status, 'aborted');
    assert.ok(
      events.some(
        (e) =>
          e.event === 'analyst_request_aborted' &&
          e.properties?.reasoning_mode === 'deep_high' &&
          e.properties?.stage === 'initial',
      ),
    );

    // 2. Non-recoverable HTTP 400 hard failure
    events.length = 0;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Raw server error about KVV Zelzate' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const dispatchFail = useAnalystDispatch(makeOptions([], { reasoningMode: 'fast_lite' }));
    const failOutcome = await dispatchFail({
      promptText: 'Secret tactical prompt',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(failOutcome.status, 'failed');
    assert.ok(
      events.some(
        (e) =>
          e.event === 'analyst_request_failed' &&
          e.properties?.reasoning_mode === 'fast_lite' &&
          e.properties?.reason === 'http_error' &&
          e.properties?.http_status === 400 &&
          e.properties?.after_fast_retry === false,
      ),
    );

    // 3. HTTP 404 offline fallback
    events.length = 0;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const dispatchOffline = useAnalystDispatch(
      makeOptions([], {
        reasoningMode: 'fast_lite',
        clubName: 'KVV Zelzate',
        hydratedFmSave: makeHydratedSave(),
      }),
    );
    const offlineOutcome = await dispatchOffline({
      promptText: 'Give me a squad review',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(offlineOutcome.status, 'offline_fallback');
    assert.ok(
      events.some(
        (e) =>
          e.event === 'analyst_offline_fallback' &&
          e.properties?.reasoning_mode === 'fast_lite' &&
          e.properties?.reason === 'endpoint_not_found' &&
          e.properties?.http_status === 404 &&
          e.properties?.after_fast_retry === false,
      ),
    );

    // 4. Deep mode downgrades to fast_lite after recoverable 500 error and succeeds
    events.length = 0;
    const fakeTimers = installFakeTimers();
    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(JSON.stringify({ error: 'Upstream timeout for KVV Zelzate' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          analysisMarkdown: 'Fast lite answer',
          immediateClicks: [],
          followUpQuestions: [],
          playerUpdates: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const dispatchDowngrade = useAnalystDispatch(makeOptions([], { reasoningMode: 'deep_high' }));
      const promise = dispatchDowngrade({
        promptText: 'Deep analysis for KVV Zelzate',
        imagesToSend: [],
        fmFilesToSend: [],
      });
      for (let i = 0; i < 20 && fakeTimers.activeCount() === 0; i += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      fakeTimers.fireByDelay(600);
      const downgradeOutcome = await promise;
      assert.equal(downgradeOutcome.status, 'completed');
      assert.ok(
        events.some(
          (e) =>
            e.event === 'analyst_mode_downgraded' &&
            e.properties?.from_mode === 'deep_high' &&
            e.properties?.to_mode === 'fast_lite' &&
            e.properties?.reason === 'server_error' &&
            e.properties?.http_status === 500 &&
            e.properties?.succeeded === true,
        ),
      );
    } finally {
      fakeTimers.restore();
    }

    // Zero PII, club names, player names, or raw error text in any emitted payload
    const serialized = JSON.stringify(events);
    assert.doesNotMatch(serialized, /Zelzate|Brobbey|Secret|Upstream timeout|Raw server error/i);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  }
});

test('R443: offline failover forwards attachedImageCount and priorTurnsForHistory to fallback notice and offline briefing', async () => {
  const originalFetch = globalThis.fetch;

  const squadPlayer = {
    id: 'gk-1',
    number: 1,
    name: 'Jan Keeper',
    position: 'GK',
    apps: '12',
    minutes: 1080,
    rating: 7.2,
    goals: 0,
    xG: 0,
    xGPer90: 0,
    assists: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 1.2,
    hdrPct: 60,
    intPer90: 0.4,
    tckPct: 50,
    personality: 'Professional',
    age: 26,
    ability: 3.5,
    potential: 3.5,
    expires: '2027-12-31',
    contractExpiryMonths: 4,
    nation: 'BEL',
    wagePw: 1100,
    status: 'Starter' as const,
    attributes: {
      pace: 12,
      acceleration: 12,
      stamina: 13,
      jumpingReach: 14,
      determination: 14,
      passing: 12,
      finishing: 5,
      tackling: 8,
      firstTouch: 11,
      decisions: 13,
      workRate: 13,
      offTheBall: 10,
    },
    ipRole: 'Goalkeeper',
    oopRole: 'Goalkeeper',
    notes: '',
  };

  try {
    // 1. HTTP 404 failover with attached screenshot: banner warns + offline reply returns screenshot notice
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const captured404: ChatTurnPayload[] = [];
    let notice404: string | null = null;
    const dispatch404 = useAnalystDispatch(
      makeOptions(captured404, {
        clubName: 'KVV Zelzate',
        players: [squadPlayer],
        hydratedFmSave: makeHydratedSave(),
        setChatFallbackNotice: (value) => {
          notice404 = typeof value === 'function' ? value(notice404) : value;
        },
      }),
    );

    const outcome404 = await dispatch404({
      promptText: 'Analyse this screenshot',
      imagesToSend: [{ base64: 'AAA', mimeType: 'image/png', name: 'match.png' }],
      fmFilesToSend: [],
    });

    assert.equal(outcome404.status, 'offline_fallback');
    assert.ok(notice404);
    assert.match(notice404, /Attached screenshot cannot be inspected offline\./);
    const assistant404 = captured404.find((t) => t.role === 'assistant');
    assert.ok(assistant404);
    assert.equal(assistant404.screenDetected, 'Offline Briefing — Screenshot Unavailable Offline');
    assert.match(
      assistant404.analysisMarkdown ?? '',
      /cannot be inspected while Live AI Analyst is offline/i,
    );

    // 2. HTTP 503 failover with short follow-up "Names?" inherits prior turn topic from turns
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Overloaded' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const priorTurns: ChatTurnPayload[] = [
      {
        id: 'u-prev',
        role: 'user',
        userText: 'How do I handle expiring contracts?',
      },
      {
        id: 'a-prev',
        role: 'assistant',
        screenDetected: 'Local Briefing — Contracts & Transfers',
        analysisMarkdown: '### KVV Zelzate — Contract, Loan & Transfer Audit',
      },
    ];
    const captured503: ChatTurnPayload[] = [...priorTurns];
    let notice503: string | null = null;
    const dispatch503 = useAnalystDispatch(
      makeOptions(captured503, {
        clubName: 'KVV Zelzate',
        players: [squadPlayer],
        turns: priorTurns,
        hydratedFmSave: makeHydratedSave(),
        setChatFallbackNotice: (value) => {
          notice503 = typeof value === 'function' ? value(notice503) : value;
        },
      }),
    );

    const outcome503 = await dispatch503({
      promptText: 'Names?',
      imagesToSend: [
        { base64: 'AAA', mimeType: 'image/png', name: 'shot1.png' },
        { base64: 'BBB', mimeType: 'image/png', name: 'shot2.png' },
      ],
      fmFilesToSend: [],
    });

    assert.equal(outcome503.status, 'offline_fallback');
    assert.ok(notice503);
    assert.match(notice503, /Attached screenshots \(2\) cannot be inspected offline\./);
    const assistant503 = captured503[captured503.length - 1];
    assert.equal(assistant503.role, 'assistant');
    assert.match(assistant503.screenDetected ?? '', /Contracts & Transfers/);
    assert.match(assistant503.analysisMarkdown ?? '', /Jan Keeper/);
    assert.match(
      assistant503.analysisMarkdown ?? '',
      /2 attached screenshots cannot be inspected offline/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R444: useAnalystDispatch awaits onApplyPlayerUpdates and reports only matched squad names', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          screenDetected: 'Match Summary',
          inGameDate: '15/08/2027',
          analysisMarkdown: 'Strong win away from home.',
          immediateClicks: [],
          followUpQuestions: [],
          isMatchResult: false,
          chronicleTitle: 'Away Win',
          chronicleOutcomeMetric: '2-0 W',
          sourceCitations: [],
          playerUpdates: [
            { name: 'Nathan Kaninda', notes: 'Scored the opener', goalsAdded: 1 },
            { name: 'Unmatched Ghost', notes: 'Not in squad', goalsAdded: 1 },
          ],
          matchFields: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const captured: ChatTurnPayload[] = [];
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        clubName: 'KVV Zelzate',
        onApplyPlayerUpdates: async (updates) =>
          updates.filter((u) => u.name === 'Nathan Kaninda').map((u) => u.name),
      }),
    );

    const outcome = await dispatch({
      promptText: 'Log the match performance',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'completed');
    const assistantTurn = captured.find((t) => t.role === 'assistant');
    assert.ok(assistantTurn);
    assert.deepEqual(assistantTurn.playerUpdatesApplied, ['Nathan Kaninda']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R445: useAnalystDispatch sends resolved currencySymbol in /api/fm27/tactical-chat POST payload for EUR, USD, and default GBP saves', async () => {
  const originalFetch = globalThis.fetch;
  const sentPayloads: Array<Record<string, unknown>> = [];
  try {
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (typeof init?.body === 'string') {
        sentPayloads.push(JSON.parse(init.body) as Record<string, unknown>);
      }
      return new Response(
        JSON.stringify({
          analysisMarkdown: 'Grounded response.',
          immediateClicks: [],
          followUpQuestions: [],
          playerUpdates: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    for (const [balance, wageSpend, expected] of [
      ['-€631K', '€8.66K/wk', '€'],
      ['$450K', '$12.5K/wk', '$'],
      ['--', '--', '£'],
    ] as const) {
      const dispatch = useAnalystDispatch(
        makeOptions([], {
          balance,
          wageSpend,
        }),
      );
      const outcome = await dispatch({
        promptText: 'Review our wage structure',
        imagesToSend: [],
        fmFilesToSend: [],
      });
      assert.equal(outcome.status, 'completed');
      assert.equal(sentPayloads[sentPayloads.length - 1]?.currencySymbol, expected);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R446: useAnalystDispatch sends activeBuild and fmsaveVersion when exposed by loaded save and omits unknown values', async () => {
  const originalFetch = globalThis.fetch;
  const sentPayloads: Array<Record<string, unknown>> = [];
  try {
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (typeof init?.body === 'string') {
        sentPayloads.push(JSON.parse(init.body) as Record<string, unknown>);
      }
      return new Response(
        JSON.stringify({
          analysisMarkdown: 'Grounded response.',
          immediateClicks: [],
          followUpQuestions: [],
          playerUpdates: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const hydratedWithBuild = makeHydratedSave({
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          clubUid: 42,
          build: '27.2.0',
          fmsaveVersion: '0.18.6',
          patchCompatibility: { detectedBuild: '27.2.1+2511875' },
        },
        extractionWarnings: [],
      } as unknown as HydratedSaveState['decodedPayload'],
    });

    const dispatchWithBuild = useAnalystDispatch(
      makeOptions([], {
        hydratedFmSave: hydratedWithBuild,
      }),
    );
    const res1 = await dispatchWithBuild({
      promptText: 'Check role balance',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(res1.status, 'completed');
    assert.equal(sentPayloads[0]?.activeBuild, '27.2.1+2511875');
    assert.equal(sentPayloads[0]?.fmsaveVersion, '0.18.6');

    const hydratedUnknown = makeHydratedSave({
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          clubUid: 42,
          build: 'unknown',
          fmsaveVersion: 'unknown',
        },
        extractionWarnings: [],
      } as unknown as HydratedSaveState['decodedPayload'],
    });
    const dispatchUnknown = useAnalystDispatch(
      makeOptions([], {
        hydratedFmSave: hydratedUnknown,
      }),
    );
    const res2 = await dispatchUnknown({
      promptText: 'Check role balance again',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(res2.status, 'completed');
    assert.equal('activeBuild' in (sentPayloads[1] ?? {}), false);
    assert.equal('fmsaveVersion' in (sentPayloads[1] ?? {}), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R493: offline failover turns forward accuracyWarnings onto ChatTurnPayload when legacy FM24 roles appear', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    const capturedWithLegacyRole: ChatTurnPayload[] = [];
    const dispatchWithLegacy = useAnalystDispatch(
      makeOptions(capturedWithLegacyRole, {
        players: [
          {
            id: 'mc-legacy',
            number: 8,
            name: 'Legacy Midfielder',
            position: 'MC',
            apps: '10',
            minutes: 900,
            rating: 7.2,
            goals: 2,
            xG: 1.5,
            xGPer90: 0.15,
            assists: 3,
            xA: 2.1,
            xAPer90: 0.21,
            drbPer90: 1.2,
            prPassesPer90: 4.0,
            hdrPct: 48,
            intPer90: 1.4,
            tckPct: 72,
            personality: 'Professional',
            age: 24,
            ability: 3.5,
            potential: 4.0,
            expires: '2028-06-30',
            nation: 'BEL',
            wagePw: 1200,
            status: 'Starter',
            attributes: {
              pace: 14,
              acceleration: 14,
              stamina: 15,
              passing: 14,
              decisions: 14,
              workRate: 15,
            },
            ipRole: 'Mezzala',
            oopRole: 'Central Midfielder',
            notes: '',
          },
        ],
      }),
    );

    const outcome = await dispatchWithLegacy({
      promptText: 'Evaluate Legacy Midfielder',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(outcome.status, 'offline_fallback');

    const offlineTurn = capturedWithLegacyRole.find((t) => t.role === 'assistant');
    assert.ok(offlineTurn, 'expected offline assistant turn');
    assert.ok(
      Array.isArray(offlineTurn.accuracyWarnings) && offlineTurn.accuracyWarnings.length > 0,
      'expected offlineTurn.accuracyWarnings to be forwarded',
    );
    assert.ok(
      offlineTurn.accuracyWarnings.some((w) => /Mezzala/i.test(w)),
      `expected Mezzala warning on offlineTurn, got: ${JSON.stringify(offlineTurn.accuracyWarnings)}`,
    );

    // Clean squad without legacy roles should omit accuracyWarnings
    const capturedClean: ChatTurnPayload[] = [];
    const dispatchClean = useAnalystDispatch(makeOptions(capturedClean));
    const cleanOutcome = await dispatchClean({
      promptText: 'Explain how Dual-Phase IP/OOP tactics work in FM27',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(cleanOutcome.status, 'offline_fallback');
    const cleanTurn = capturedClean.find((t) => t.role === 'assistant');
    assert.ok(cleanTurn, 'expected clean offline assistant turn');
    assert.equal(cleanTurn.accuracyWarnings, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R503: offline_fallback sets canRetryLive true on recoverable errors and false on missing key or 404, preserving fmFiles', async () => {
  const originalFetch = globalThis.fetch;
  const attachedSave = makeAttachedSave();

  try {
    // 1. Recoverable HTTP 429 -> canRetryLive: true, fmFiles preserved
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const captured429: ChatTurnPayload[] = [];
    const dispatch429 = useAnalystDispatch(makeOptions(captured429));
    const outcome429 = await dispatch429({
      promptText: 'Analyse our midfield pressing',
      imagesToSend: [{ base64: 'AAA', mimeType: 'image/png', name: 'tactics.png' }],
      fmFilesToSend: [attachedSave],
    });
    assert.equal(outcome429.status, 'offline_fallback');
    if (outcome429.status === 'offline_fallback') {
      assert.equal(outcome429.canRetryLive, true);
      assert.equal(outcome429.fmFiles.length, 1);
      assert.equal(outcome429.fmFiles[0]?.name, attachedSave.name);
    }

    // 2. Recoverable network error -> canRetryLive: true
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    const capturedNet: ChatTurnPayload[] = [];
    const dispatchNet = useAnalystDispatch(makeOptions(capturedNet));
    const outcomeNet = await dispatchNet({
      promptText: 'Check squad injuries',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(outcomeNet.status, 'offline_fallback');
    if (outcomeNet.status === 'offline_fallback') {
      assert.equal(outcomeNet.canRetryLive, true);
      assert.equal(outcomeNet.fmFiles.length, 0);
    }

    // 3. Non-retryable AI_KEY_MISSING -> canRetryLive: false
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'AI_KEY_MISSING', error: 'API key missing' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const capturedMissingKey: ChatTurnPayload[] = [];
    const dispatchMissingKey = useAnalystDispatch(makeOptions(capturedMissingKey));
    const outcomeMissingKey = await dispatchMissingKey({
      promptText: 'Suggest corner routines',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(outcomeMissingKey.status, 'offline_fallback');
    if (outcomeMissingKey.status === 'offline_fallback') {
      assert.equal(outcomeMissingKey.canRetryLive, false);
    }

    // 4. Non-retryable HTTP 404 -> canRetryLive: false
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const captured404: ChatTurnPayload[] = [];
    const dispatch404 = useAnalystDispatch(makeOptions(captured404));
    const outcome404 = await dispatch404({
      promptText: 'Review wingers',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(outcome404.status, 'offline_fallback');
    if (outcome404.status === 'offline_fallback') {
      assert.equal(outcome404.canRetryLive, false);
      assert.ok(outcome404.userTurnId);
      assert.ok(outcome404.offlineTurnId);
      assert.ok(outcome404.targetClubKey);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R551: replaceTurnIds skips duplicate user turn, omits superseded turns from API history, replaces offline turn in place, and preserves turns on abort or non-recoverable failure', async () => {
  const originalFetch = globalThis.fetch;
  const capturedBodies: Array<{ message?: string; history?: string }> = [];

  try {
    // Seed an earlier completed exchange plus an offline fallback exchange
    const priorExchange: ChatTurnPayload[] = [
      { id: 'user-earlier', role: 'user', userText: 'Earlier tactical question' },
      {
        id: 'assistant-earlier',
        role: 'assistant',
        analysisMarkdown: 'Earlier live tactical reply.',
      },
    ];
    const turns: ChatTurnPayload[] = [...priorExchange];

    // Step 1: Initial dispatch hits recoverable 503 -> returns userTurnId, offlineTurnId, targetClubKey
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Upstream 503' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const firstDispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'KVV Zelzate',
        turns,
      }),
    );
    const firstOutcome = await firstDispatch({
      promptText: 'Check our high press shape',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(firstOutcome.status, 'offline_fallback');
    if (firstOutcome.status !== 'offline_fallback') return;
    assert.equal(firstOutcome.canRetryLive, true);
    assert.equal(firstOutcome.targetClubKey, 'club:kvv-zelzate');
    assert.equal(turns.length, 4);
    assert.equal(turns[2].id, firstOutcome.userTurnId);
    assert.equal(turns[3].id, firstOutcome.offlineTurnId);

    // Step 2: Retrying and aborting preserves both original userTurn and offlineTurn
    const analystAbortRef: { current: AbortController | null } = { current: null };
    globalThis.fetch = ((_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
        queueMicrotask(() => analystAbortRef.current?.abort());
      })) as typeof fetch;

    const abortDispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'KVV Zelzate',
        turns: turns.slice(),
        analystAbortRef,
      }),
    );
    const abortOutcome = await abortDispatch({
      promptText: 'Check our high press shape',
      imagesToSend: [],
      fmFilesToSend: [],
      replaceTurnIds: {
        userTurnId: firstOutcome.userTurnId,
        offlineTurnId: firstOutcome.offlineTurnId,
      },
    });
    assert.equal(abortOutcome.status, 'aborted');
    assert.equal(turns.length, 4, 'aborting retry must preserve both original turns');
    assert.equal(turns[2].id, firstOutcome.userTurnId);
    assert.equal(turns[3].id, firstOutcome.offlineTurnId);

    // Step 3: Retrying and hitting non-recoverable 400 also preserves both original turns
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Bad request' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const failDispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'KVV Zelzate',
        turns: turns.slice(),
      }),
    );
    const failOutcome = await failDispatch({
      promptText: 'Check our high press shape',
      imagesToSend: [],
      fmFilesToSend: [],
      replaceTurnIds: {
        userTurnId: firstOutcome.userTurnId,
        offlineTurnId: firstOutcome.offlineTurnId,
      },
    });
    assert.equal(failOutcome.status, 'failed');
    assert.equal(turns.length, 4, 'non-recoverable failure on retry must preserve original turns');
    assert.equal(turns[2].id, firstOutcome.userTurnId);
    assert.equal(turns[3].id, firstOutcome.offlineTurnId);

    // Step 4: Repeated recoverable 503 replaces offlineTurnId in place without duplicating userTurn
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Still 503' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const repeatFallbackDispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'KVV Zelzate',
        turns: turns.slice(),
      }),
    );
    const repeatOutcome = await repeatFallbackDispatch({
      promptText: 'Check our high press shape',
      imagesToSend: [],
      fmFilesToSend: [],
      replaceTurnIds: {
        userTurnId: firstOutcome.userTurnId,
        offlineTurnId: firstOutcome.offlineTurnId,
      },
    });
    assert.equal(repeatOutcome.status, 'offline_fallback');
    if (repeatOutcome.status !== 'offline_fallback') return;
    assert.equal(repeatOutcome.userTurnId, firstOutcome.userTurnId);
    assert.equal(turns.length, 4, 'repeated fallback replaces offline turn in place');
    assert.equal(turns[2].id, firstOutcome.userTurnId);
    assert.equal(turns[3].id, repeatOutcome.offlineTurnId);

    // Step 5: Live success replaces offlineTurnId in place and excludes superseded turns from API history
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      if (typeof init?.body === 'string') {
        capturedBodies.push(JSON.parse(init.body) as { message?: string; history?: string });
      }
      return new Response(
        JSON.stringify({
          screenDetected: 'Tactical Review',
          inGameDate: '11/08/2027',
          analysisMarkdown: 'Live AI recovered and reviewed your press.',
          immediateClicks: ['Keep wingers compact ([Matches · Last Match Blueprint]).'],
          followUpQuestions: [],
          isMatchResult: false,
          chronicleTitle: 'Press Review',
          chronicleOutcomeMetric: 'Updated',
          playerUpdates: [],
          sourceCitations: ['Hub · Live Club Snapshot'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const liveDispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'KVV Zelzate',
        turns: turns.slice(),
      }),
    );
    const liveOutcome = await liveDispatch({
      promptText: 'Check our high press shape',
      imagesToSend: [],
      fmFilesToSend: [],
      replaceTurnIds: {
        userTurnId: repeatOutcome.userTurnId,
        offlineTurnId: repeatOutcome.offlineTurnId,
      },
    });

    assert.equal(liveOutcome.status, 'completed');
    assert.equal(turns.length, 4, 'live success keeps single user turn and replaces offline turn');
    assert.equal(turns[2].id, firstOutcome.userTurnId);
    assert.equal(turns[3].role, 'assistant');
    assert.equal(turns[3].analysisMarkdown, 'Live AI recovered and reviewed your press.');
    assert.deepEqual(turns[3].sourceCitations, [
      'Hub · Live Club Snapshot',
      'Matches · Last Match Blueprint',
    ]);

    assert.equal(capturedBodies.length, 1);
    assert.deepEqual(capturedBodies[0].history, [
      { role: 'user', text: 'Earlier tactical question' },
      { role: 'assistant', text: 'Earlier live tactical reply.' },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R554: deduplicates client role repair warnings against server accuracyWarnings per player and field while keeping unmatched client repairs', async () => {
  const turns: ChatTurnPayload[] = [];
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        screenDetected: 'Squad Update',
        inGameDate: '15/09/2027',
        analysisMarkdown: 'Updated tactical roles using Fluid Counter-Attack.',
        immediateClicks: ['Review squad roles before kick-off.'],
        followUpQuestions: ['Should we rotate at full-back?'],
        isMatchResult: false,
        chronicleTitle: 'Squad Update',
        chronicleOutcomeMetric: 'Updated',
        playerUpdates: [
          {
            name: 'Nathan Kaninda',
            ipRole: 'Mezzala',
            oopRole: 'Inside Forward',
            notes: 'Role test',
          },
          {
            name: 'Liam De Vos',
            ipRole: 'Tracking Winger',
            oopRole: 'Enganche',
            notes: 'Second player role test',
          },
        ],
        accuracyWarnings: [
          'Structured playerUpdates ipRole for Nathan Kaninda used retired FM24 role "Mezzala" — use an authentic FM27 IP role instead.',
          'Conflated FM27 phase in playerUpdates for Nathan Kaninda: oopRole "Inside Forward" is an In-Possession (IP) role, not an Out-of-Possession (OOP) role.',
          'Conflated FM27 phase in playerUpdates for Liam De Vos: ipRole "Tracking Winger" is an Out-of-Possession (OOP) role, not an In-Possession (IP) role.',
        ],
        sourceCitations: ['Squad · Roster'],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(makeOptions(turns));
    const outcome = await dispatch({
      promptText: 'Update roles for our counter-attack setup',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'completed');
    const assistantTurn = turns.find((turn) => turn.role === 'assistant');
    assert.ok(assistantTurn);
    const warnings = assistantTurn.accuracyWarnings ?? [];

    // 3 server-reported invalid fields + 1 server-missed client repair (Liam De Vos oopRole Enganche) = 4 total
    assert.equal(
      warnings.length,
      4,
      `Expected 4 deduplicated warnings, got ${warnings.length}: ${JSON.stringify(warnings)}`,
    );
    assert.equal(warnings.filter((w) => /Mezzala/i.test(w)).length, 1);
    assert.equal(warnings.filter((w) => /Inside Forward/i.test(w)).length, 1);
    assert.equal(warnings.filter((w) => /Tracking Winger/i.test(w)).length, 1);
    assert.equal(
      warnings.filter((w) => /dropped retired FM24 oopRole "Enganche" for Liam De Vos/i.test(w))
        .length,
      1,
    );
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test('R566: useAnalystDispatch emits is_retry and prompt_source on analyst_prompt_submitted without free text', async () => {
  const captured: ChatTurnPayload[] = [];
  const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storageMap = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageMap.set(key, String(value));
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
      clear: () => {
        storageMap.clear();
      },
      key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
      get length() {
        return storageMap.size;
      },
    } satisfies Storage,
  });

  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();

  await initTelemetry(
    { posthogKey: 'phc_r566_dispatch_key' },
    {
      loadPostHog: async () => ({
        init: () => {},
        capture: (event, properties) => {
          posthogCalls.push({ event, properties });
        },
      }),
    },
  );

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        screenDetected: 'Briefing',
        inGameDate: '15/09/2027',
        analysisMarkdown: 'Compact tactical summary.',
        immediateClicks: [],
        followUpQuestions: [],
        isMatchResult: false,
        chronicleTitle: 'Briefing',
        chronicleOutcomeMetric: 'Done',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(makeOptions(captured));
    await dispatch({
      promptText: 'Check my wing-back depth before Gent',
      imagesToSend: [],
      fmFilesToSend: [],
      isRetry: true,
      promptSource: 'journey_handoff',
    });

    const submitted = posthogCalls.find((c) => c.event === 'analyst_prompt_submitted');
    assert.ok(submitted, 'expected analyst_prompt_submitted event');
    assert.deepEqual(submitted.properties, {
      app_version: '1.0.0',
      reasoning_mode: 'fast_lite',
      image_count: 0,
      fm_file_count: 0,
      is_fm_save_import: false,
      is_journey_comparison: false,
      is_retry: true,
      prompt_source: 'journey_handoff',
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  }
});

test('R608: overlapping dispatches keep isSending true, mark superseded abort, preserve active notice, and assign unique turn IDs', async () => {
  const originalFetch = globalThis.fetch;
  const captured: ChatTurnPayload[] = [];
  const sendingStates: boolean[] = [];
  const fallbackNotices: Array<string | null> = [];
  const analystAbortRef: { current: AbortController | null } = { current: null };
  let fetchCount = 0;
  let markFirstFetchStarted: (() => void) | null = null;
  const firstFetchStarted = new Promise<void>((resolve) => {
    markFirstFetchStarted = resolve;
  });
  let markSecondFetchStarted: ((resolveFetch: (res: Response) => void) => void) | null = null;
  const secondFetchReady = new Promise<(res: Response) => void>((resolve) => {
    markSecondFetchStarted = resolve;
  });

  globalThis.fetch = ((_url: unknown, init?: RequestInit) => {
    fetchCount += 1;
    const callNum = fetchCount;
    const signal = init?.signal;
    return new Promise<Response>((resolve, reject) => {
      if (callNum === 1) {
        markFirstFetchStarted?.();
        const onAbort = () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });
        return;
      }
      markSecondFetchStarted?.(resolve);
    });
  }) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        clubName: 'KVV Zelzate',
        analystAbortRef,
        setIsSending: (value) => {
          const next = typeof value === 'function' ? value(sendingStates.at(-1) ?? false) : value;
          sendingStates.push(next);
        },
        setChatFallbackNotice: (value) => {
          const next = typeof value === 'function' ? value(fallbackNotices.at(-1) ?? null) : value;
          fallbackNotices.push(next);
        },
      }),
    );

    const firstPromise = dispatch({
      promptText: 'First prompt',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    await firstFetchStarted;

    const secondPromise = dispatch({
      promptText: 'Second prompt',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    // Simulate active notice set by request 2 before request 1's abort settles
    fallbackNotices.push('Active notice from request 2');

    const firstOutcome = await firstPromise;
    assert.equal(firstOutcome.status, 'aborted');
    if (firstOutcome.status === 'aborted') {
      assert.equal(firstOutcome.superseded, true);
    }

    // Request 1 must NOT have flipped isSending to false or cleared request 2's notice
    assert.equal(sendingStates.at(-1), true);
    assert.equal(fallbackNotices.at(-1), 'Active notice from request 2');
    // Request 1's user turn was rolled back, leaving request 2's user turn intact
    assert.deepEqual(
      captured.map((t) => t.userText),
      ['Second prompt'],
    );

    // Complete request 2
    const resolveSecondFetch = await secondFetchReady;
    resolveSecondFetch(
      new Response(
        JSON.stringify({
          screenDetected: 'Tactical Follow-Up',
          inGameDate: '16/09/2027',
          analysisMarkdown: 'Second answer.',
          immediateClicks: [],
          followUpQuestions: [],
          isMatchResult: false,
          chronicleTitle: 'Second',
          chronicleOutcomeMetric: 'Done',
          sourceCitations: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const secondOutcome = await secondPromise;
    assert.equal(secondOutcome.status, 'completed');
    assert.equal(sendingStates.at(-1), false);
    assert.equal(analystAbortRef.current, null);
    assert.equal(captured.length, 2);
    assert.notEqual(captured[0].id, captured[1].id);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R608: user-initiated abort marks superseded false, clears fallback notice, and resets isSending', async () => {
  const originalFetch = globalThis.fetch;
  const captured: ChatTurnPayload[] = [];
  const sendingStates: boolean[] = [];
  const fallbackNotices: Array<string | null> = [];
  const analystAbortRef: { current: AbortController | null } = { current: null };

  globalThis.fetch = ((_url: unknown, init?: RequestInit) => {
    const signal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      const onAbort = () => {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        clubName: 'KVV Zelzate',
        analystAbortRef,
        setIsSending: (value) => {
          const next = typeof value === 'function' ? value(sendingStates.at(-1) ?? false) : value;
          sendingStates.push(next);
        },
        setChatFallbackNotice: (value) => {
          const next = typeof value === 'function' ? value(fallbackNotices.at(-1) ?? null) : value;
          fallbackNotices.push(next);
        },
      }),
    );

    const pending = dispatch({
      promptText: 'Cancel me',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    // User-initiated cancel aborts without replacing analystAbortRef.current
    analystAbortRef.current?.abort();

    const outcome = await pending;
    assert.equal(outcome.status, 'aborted');
    if (outcome.status === 'aborted') {
      assert.equal(outcome.superseded, false);
    }
    assert.equal(sendingStates.at(-1), false);
    assert.equal(fallbackNotices.at(-1), null);
    assert.equal(analystAbortRef.current, null);
    assert.deepEqual(captured, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R608: mid-flight club switch skips club mutations while preserving reply in originating club history', async () => {
  const originalFetch = globalThis.fetch;
  const turnsByClub = new Map<string, ChatTurnPayload[]>();
  const chatClubKeyRef = { current: 'club:club-a' };
  const updatedDates: string[] = [];
  let appliedPlayersCalls = 0;
  let addedMatchesCalls = 0;

  globalThis.fetch = (async () => {
    // Switch active club mid-flight before the response resolves
    chatClubKeyRef.current = 'club:club-b';
    return new Response(
      JSON.stringify({
        screenDetected: 'Match Summary',
        inGameDate: '20/09/2027',
        analysisMarkdown: 'Club A reply.',
        immediateClicks: [],
        followUpQuestions: [],
        isMatchResult: true,
        chronicleTitle: 'Club A Win',
        chronicleOutcomeMetric: '2-0 W',
        sourceCitations: [],
        playerUpdates: [{ name: 'Player A', notes: 'Great match', rating: 8.1 }],
        matchFields: {
          opponent: 'Rival FC',
          score: '2-0',
          venue: 'H',
          result: 'W',
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(
      makeOptions([], {
        clubName: 'Club A',
        chatClubKeyRef,
        onUpdateSaveDate: (d) => updatedDates.push(d),
        onApplyPlayerUpdates: async () => {
          appliedPlayersCalls += 1;
          return ['Player A'];
        },
        onAddMatch: () => {
          addedMatchesCalls += 1;
        },
        updateTurnsForClub: (targetKey, action) => {
          const prev = turnsByClub.get(targetKey) ?? [];
          const next = typeof action === 'function' ? action(prev) : action;
          turnsByClub.set(targetKey, next);
        },
      }),
    );

    const outcome = await dispatch({
      promptText: 'Log Club A match',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'completed');
    assert.deepEqual(updatedDates, []);
    assert.equal(appliedPlayersCalls, 0);
    assert.equal(addedMatchesCalls, 0);
    // Reply is still saved to Club A's history, not Club B's
    const clubATurns = turnsByClub.get('club:club-a') ?? [];
    assert.equal(clubATurns.length, 2);
    assert.equal(clubATurns[1].analysisMarkdown, 'Club A reply.');
    assert.equal(turnsByClub.has('club:club-b'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R608: club switch or abort during await onApplyPlayerUpdates skips onAddMatch and respects abort rollback', async () => {
  const originalFetch = globalThis.fetch;

  const makeMatchResponse = () =>
    new Response(
      JSON.stringify({
        screenDetected: 'Match Summary',
        inGameDate: '21/09/2027',
        analysisMarkdown: 'Post-match summary.',
        immediateClicks: [],
        followUpQuestions: [],
        isMatchResult: true,
        chronicleTitle: 'Match',
        chronicleOutcomeMetric: '1-0 W',
        sourceCitations: [],
        playerUpdates: [{ name: 'Nathan Kaninda', notes: 'Winner', goalsAdded: 1 }],
        matchFields: {
          opponent: 'Gent',
          score: '1-0',
          venue: 'H',
          result: 'W',
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  try {
    // 1. Club switch while awaiting onApplyPlayerUpdates: skip onAddMatch, keep assistant turn under originating club
    globalThis.fetch = (async () => makeMatchResponse()) as typeof fetch;
    const switchedClubTurns: ChatTurnPayload[] = [];
    const switchClubKeyRef = { current: 'club:kvv-zelzate' };
    let switchAddedMatches = 0;

    const dispatchSwitch = useAnalystDispatch(
      makeOptions(switchedClubTurns, {
        clubName: 'KVV Zelzate',
        chatClubKeyRef: switchClubKeyRef,
        onApplyPlayerUpdates: async () => {
          switchClubKeyRef.current = 'club:feyenoord';
          return ['Nathan Kaninda'];
        },
        onAddMatch: () => {
          switchAddedMatches += 1;
        },
      }),
    );

    const switchOutcome = await dispatchSwitch({
      promptText: 'Apply updates and match',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(switchOutcome.status, 'completed');
    assert.equal(switchAddedMatches, 0);
    assert.equal(switchedClubTurns.filter((t) => t.role === 'assistant').length, 1);

    // 2. Abort while awaiting onApplyPlayerUpdates: skip onAddMatch AND skip committing assistant turn
    globalThis.fetch = (async () => makeMatchResponse()) as typeof fetch;
    const abortedTurns: ChatTurnPayload[] = [];
    const abortRef: { current: AbortController | null } = { current: null };
    let abortAddedMatches = 0;

    const dispatchAbort = useAnalystDispatch(
      makeOptions(abortedTurns, {
        clubName: 'KVV Zelzate',
        analystAbortRef: abortRef,
        onApplyPlayerUpdates: async () => {
          abortRef.current?.abort();
          return ['Nathan Kaninda'];
        },
        onAddMatch: () => {
          abortAddedMatches += 1;
        },
      }),
    );

    const abortOutcome = await dispatchAbort({
      promptText: 'Abort mid-apply',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(abortOutcome.status, 'aborted');
    if (abortOutcome.status === 'aborted') {
      assert.equal(abortOutcome.superseded, false);
    }
    assert.equal(abortAddedMatches, 0);
    assert.deepEqual(abortedTurns, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R608: deduplicates server legacy FM24 duty warnings against client legacy-duty drop issues', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  console.warn = () => {};

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        screenDetected: 'Tactical Audit',
        inGameDate: '22/09/2027',
        analysisMarkdown: 'Updated wing-back instructions.',
        immediateClicks: [],
        followUpQuestions: [],
        isMatchResult: false,
        chronicleTitle: 'Audit',
        chronicleOutcomeMetric: 'Updated',
        sourceCitations: [],
        accuracyWarnings: [
          'Structured playerUpdates ipRole for Nathan Kaninda used legacy FM24 duty syntax "Inside Wing-Back (Support)" — FM27 uses separate IP and OOP roles without duties.',
        ],
        playerUpdates: [
          {
            name: 'Nathan Kaninda',
            notes: 'Server already warned on ipRole; client catches unwarned oopRole',
            ipRole: 'Inside Wing-Back (Support)',
            oopRole: 'Holding Wing-Back - Defend',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;

  try {
    const turns: ChatTurnPayload[] = [];
    const dispatch = useAnalystDispatch(makeOptions(turns, { clubName: 'KVV Zelzate' }));
    const outcome = await dispatch({
      promptText: 'Audit wing-back roles',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'completed');
    const assistantTurn = turns.find((t) => t.role === 'assistant');
    assert.ok(assistantTurn);
    const warnings = assistantTurn.accuracyWarnings ?? [];
    assert.equal(
      warnings.length,
      2,
      `Expected 2 deduplicated warnings (1 server ipRole + 1 client oopRole), got: ${JSON.stringify(warnings)}`,
    );
    assert.equal(warnings.filter((w) => /Inside Wing-Back \(Support\)/i.test(w)).length, 1);
    assert.equal(
      warnings.filter((w) =>
        /dropped legacy FM24 duty oopRole "Holding Wing-Back - Defend" for Nathan Kaninda/i.test(w),
      ).length,
      1,
    );
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});

test('R632: routes .fm save imports to fast_lite, keeps follow-ups on deep_high, and emits duration_ms + fallback_used on analyst_response_received', async () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storageMap = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageMap.set(key, String(value));
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
      clear: () => {
        storageMap.clear();
      },
      key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
      get length() {
        return storageMap.size;
      },
    } satisfies Storage,
  });

  const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const requestBodies: Array<Record<string, unknown>> = [];

  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();
  await initTelemetry(
    { posthogKey: 'phc_r632_dispatch_key' },
    {
      loadPostHog: async () => ({
        init: () => {},
        capture: (event, properties) => {
          capturedEvents.push({ event, properties });
        },
      }),
    },
  );

  const okResponseBody = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      screenDetected: 'Tactical Audit',
      inGameDate: '22/09/2027',
      analysisMarkdown: 'Fast tactical briefing ready.',
      immediateClicks: [],
      followUpQuestions: [],
      isMatchResult: false,
      chronicleTitle: 'Audit',
      chronicleOutcomeMetric: 'Updated',
      sourceCitations: [],
      playerUpdates: [],
      ...extra,
    });

  try {
    // 1. Initial .fm save import routes to fast_lite by default and sends isFmSaveImport: true
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      requestBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(okResponseBody(), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const turns1: ChatTurnPayload[] = [];
    const dispatch1 = useAnalystDispatch(
      makeOptions(turns1, { reasoningMode: 'deep_high', clubName: 'KVV Zelzate' }),
    );
    const saveImportOutcome = await dispatch1({
      promptText: 'Audit newly imported save',
      imagesToSend: [],
      fmFilesToSend: [makeAttachedSave()],
    });
    assert.equal(saveImportOutcome.status, 'completed');
    assert.equal(requestBodies[0].reasoningMode, 'fast_lite');
    assert.equal(requestBodies[0].isFmSaveImport, true);
    const recv1 = capturedEvents.find((e) => e.event === 'analyst_response_received');
    assert.ok(recv1, 'Expected analyst_response_received after save-import briefing');
    assert.equal(recv1.properties?.reasoning_mode, 'fast_lite');
    assert.equal(recv1.properties?.fallback_used, false);
    assert.equal(Number.isInteger(recv1.properties?.duration_ms), true);
    assert.ok((recv1.properties?.duration_ms as number) >= 0);

    // 2. Follow-up question after import uses deep_high and reports server-side failoverUsed: true
    capturedEvents.length = 0;
    requestBodies.length = 0;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      requestBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(okResponseBody({ failoverUsed: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const turns2: ChatTurnPayload[] = [];
    const dispatch2 = useAnalystDispatch(
      makeOptions(turns2, { reasoningMode: 'deep_high', clubName: 'KVV Zelzate' }),
    );
    const followUpOutcome = await dispatch2({
      promptText: 'How should we press in the second half?',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(followUpOutcome.status, 'completed');
    assert.equal(requestBodies[0].reasoningMode, 'deep_high');
    assert.equal(requestBodies[0].isFmSaveImport, undefined);
    const recv2 = capturedEvents.find((e) => e.event === 'analyst_response_received');
    assert.ok(recv2, 'Expected analyst_response_received after server failover');
    assert.equal(recv2.properties?.reasoning_mode, 'deep_high');
    assert.equal(recv2.properties?.fallback_used, true);
    assert.equal(Number.isInteger(recv2.properties?.duration_ms), true);

    // 3. Client-side fast failover (504 on deep_high -> fast_lite succeeds) emits fallback_used: true
    capturedEvents.length = 0;
    requestBodies.length = 0;
    const originalSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => originalSetTimeout(fn, delay === 600 ? 1 : delay, ...args)) as typeof setTimeout;
    try {
      let calls = 0;
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        calls += 1;
        requestBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        if (calls === 1) {
          return new Response(JSON.stringify({ error: 'Gateway timeout' }), {
            status: 504,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(okResponseBody(), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      const turns3: ChatTurnPayload[] = [];
      const dispatch3 = useAnalystDispatch(
        makeOptions(turns3, { reasoningMode: 'deep_high', clubName: 'KVV Zelzate' }),
      );
      const clientFailoverOutcome = await dispatch3({
        promptText: 'Deep save audit with explicit override',
        imagesToSend: [],
        fmFilesToSend: [makeAttachedSave()],
        reasoningModeOverride: 'deep_high',
      });
      assert.equal(clientFailoverOutcome.status, 'completed');
      assert.deepEqual(
        requestBodies.map((b) => b.reasoningMode),
        ['deep_high', 'fast_lite'],
      );
      assert.equal(requestBodies[0].isFmSaveImport, true);
      const recv3 = capturedEvents.find((e) => e.event === 'analyst_response_received');
      assert.ok(recv3, 'Expected analyst_response_received after client fast failover');
      assert.equal(recv3.properties?.fallback_used, true);
      assert.equal(Number.isInteger(recv3.properties?.duration_ms), true);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  }
});

test('R663: Demo Mode playbook lookups use sessionStorage instead of window.localStorage and pass immutable storage snapshots to updateTurnsForClub', async () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const realStorage = createMemoryStorage();
  realStorage.setItem(
    PERSONAL_PLAYBOOK_STORAGE_KEY,
    JSON.stringify({
      activePlaybookId: 'real-custom-playbook',
      customPlaybooks: [{ id: 'real-custom-playbook', name: 'Real Secret Playbook' }],
    }),
  );
  const demoStorage = createMemoryStorage();
  demoStorage.setItem(
    PERSONAL_PLAYBOOK_STORAGE_KEY,
    JSON.stringify({
      activePlaybookId: 'high-press-youth',
      customPlaybooks: [],
    }),
  );

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: realStorage,
  });

  const capturedBodies: Array<Record<string, unknown>> = [];
  const addedMatches: Array<{ tacticalAudit?: string }> = [];
  const snapshots: Array<AnalystTurnStorageSnapshot | undefined> = [];

  try {
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          screenDetected: 'Match Summary',
          inGameDate: '15/12/2026',
          analysisMarkdown: 'Strong pressing display.',
          immediateClicks: [],
          followUpQuestions: [],
          isMatchResult: true,
          matchFields: {
            opponent: 'RSC Anderlecht',
            venue: 'H',
            result: 'W',
            score: '2-0',
            xGFor: 2.1,
            xGAgainst: 0.6,
            possession: 58,
            passCompletion: 86,
            cccFor: 3,
            cccAgainst: 1,
          },
          chronicleTitle: 'Home Win',
          chronicleOutcomeMetric: '',
          sourceCitations: ['Matches · Match Log'],
          playerUpdates: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const turns: ChatTurnPayload[] = [];
    const dispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'Demo FC',
        chatClubKeyRef: { current: 'club:demo-fc' },
        isDemoMode: true,
        sessionStorage: demoStorage,
        onAddMatch: (match) => {
          addedMatches.push(match);
        },
        updateTurnsForClub: (_key, action, snapshot) => {
          snapshots.push(snapshot);
          const base = turns.slice();
          const next = typeof action === 'function' ? action(base) : action;
          turns.length = 0;
          turns.push(...next);
        },
      }),
    );

    const outcome = await dispatch({
      promptText: '',
      imagesToSend: [{ base64: 'abc', mimeType: 'image/png', name: 'match.png' }],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'completed');
    assert.match(String(capturedBodies[0].message), /High-Press Youth Developer/);
    assert.doesNotMatch(String(capturedBodies[0].message), /Real Secret Playbook/);
    assert.equal(addedMatches.length, 1);
    assert.equal(addedMatches[0].tacticalAudit, 'Audited against High-Press Youth Developer');
    assert.ok(snapshots.length >= 2);
    for (const snap of snapshots) {
      assert.ok(snap);
      assert.equal(Object.isFrozen(snap), true);
      assert.equal(snap.storage, demoStorage);
      assert.equal(snap.isDemoMode, true);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }
});

test('R663: rejects HTTP 200 payload with blank analysisMarkdown, rolls back user turn, and returns retryable failure', async () => {
  const originalFetch = globalThis.fetch;
  const errors: Array<string | null> = [];
  const turns: ChatTurnPayload[] = [];

  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          screenDetected: 'Tactical Audit',
          inGameDate: '15/12/2026',
          analysisMarkdown: '   \n\t  ',
          immediateClicks: [],
          followUpQuestions: [],
          isMatchResult: false,
          sourceCitations: [],
          playerUpdates: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as typeof fetch;

    const dispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'KVV Zelzate',
        setChatError: (value) => {
          errors.push(typeof value === 'function' ? value(null) : value);
        },
      }),
    );

    const outcome = await dispatch({
      promptText: 'Audit our midfield pressing',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'failed');
    assert.equal(
      turns.length,
      0,
      'User turn must be rolled back and no blank assistant turn added',
    );
    assert.ok(errors.some((e) => typeof e === 'string' && /no usable answer/i.test(e)));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R663: aborting while appendOfflineBriefing awaits offlineBriefingEngine skips committing offline turn and rolls back user turn', async () => {
  const originalFetch = globalThis.fetch;
  const analystAbortRef: { current: AbortController | null } = { current: null };
  const turns: ChatTurnPayload[] = [];

  try {
    globalThis.fetch = (async () => {
      queueMicrotask(() => {
        analystAbortRef.current?.abort();
      });
      return new Response(JSON.stringify({ error: 'Not Found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const dispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'KVV Zelzate',
        analystAbortRef,
      }),
    );

    const outcome = await dispatch({
      promptText: 'Give me an offline tactical audit',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'aborted');
    assert.equal(
      turns.length,
      0,
      'Aborted offline fallback must not commit offline turn or keep user turn',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R663: rejects non-calendar inGameDate placeholders before calling onUpdateSaveDate while accepting valid dates', async () => {
  const originalFetch = globalThis.fetch;
  const updatedDates: string[] = [];

  try {
    const runWithDate = async (inGameDate: string) => {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            screenDetected: 'Tactical Audit',
            inGameDate,
            analysisMarkdown: 'Compact 4-3-3 mid-block recommended.',
            immediateClicks: [],
            followUpQuestions: [],
            isMatchResult: false,
            sourceCitations: ['Hub · Live Club Snapshot'],
            playerUpdates: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as typeof fetch;

      const turns: ChatTurnPayload[] = [];
      const dispatch = useAnalystDispatch(
        makeOptions(turns, {
          clubName: 'KVV Zelzate',
          currentSaveDate: '11/08/2027',
          onUpdateSaveDate: (d) => {
            updatedDates.push(d);
          },
        }),
      );
      const outcome = await dispatch({
        promptText: 'Check save date handling',
        imagesToSend: [],
        fmFilesToSend: [],
      });
      assert.equal(outcome.status, 'completed');
      return turns[turns.length - 1];
    };

    const unknownTurn = await runWithDate('Unknown');
    const dashTurn = await runWithDate('--');
    const invalidTurn = await runWithDate('31/02/2027');
    const validTurn = await runWithDate('15/12/2026');

    assert.deepEqual(updatedDates, ['15/12/2026']);
    assert.equal(unknownTurn.inGameDate, '11/08/2027');
    assert.equal(dashTurn.inGameDate, '11/08/2027');
    assert.equal(invalidTurn.inGameDate, '11/08/2027');
    assert.equal(validTurn.inGameDate, '15/12/2026');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R693: useAnalystDispatch resolves live sessionStorageRef and isDemoModeRef when Demo Mode exits before dispatch', async () => {
  const { createMemoryStorage } = await import('../utils/browserStorage.ts');
  const { PERSONAL_PLAYBOOK_STORAGE_KEY } = await import('../utils/personalPlaybookMeta.ts');
  const { saveClubChatHistory, resolveChatClubKey } = await import('../services/chatStorage.ts');

  const originalFetch = globalThis.fetch;
  const demoStorage = createMemoryStorage();
  const realStorage = createMemoryStorage();

  demoStorage.setItem(
    PERSONAL_PLAYBOOK_STORAGE_KEY,
    JSON.stringify({ activePlaybookId: 'high-press-youth', customPlaybooks: [] }),
  );
  realStorage.setItem(
    PERSONAL_PLAYBOOK_STORAGE_KEY,
    JSON.stringify({ activePlaybookId: 'pragmatic-counter', customPlaybooks: [] }),
  );

  const clubKey = resolveChatClubKey('KVV Zelzate', null);
  saveClubChatHistory(
    clubKey,
    [
      {
        id: 'real-prior-1',
        role: 'user',
        userText: 'Prior real-career tactical question',
        imageNames: [],
      },
    ],
    realStorage,
  );

  const capturedSnapshots: Array<{ storage: unknown; isDemoMode: boolean }> = [];
  const capturedBodies: Array<Record<string, unknown>> = [];

  try {
    globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(
        JSON.stringify({
          screenDetected: 'Tactical Audit',
          inGameDate: '14/03/2027',
          analysisMarkdown: 'Real career briefing committed cleanly.',
          immediateClicks: [],
          followUpQuestions: [],
          isMatchResult: false,
          sourceCitations: ['Hub · Live Club Snapshot'],
          playerUpdates: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const sessionStorageRef: { current: typeof demoStorage } = { current: demoStorage };
    const isDemoModeRef = { current: true };
    const demoRenderTurns: ChatTurnPayload[] = [
      { id: 'demo-turn-1', role: 'user', userText: 'Demo turn that must not leak', imageNames: [] },
    ];
    const committedTurns: ChatTurnPayload[] = [];

    // Create dispatch closure while still in Demo Mode
    const dispatch = useAnalystDispatch(
      makeOptions(committedTurns, {
        clubName: 'KVV Zelzate',
        isDemoMode: true,
        isDemoModeRef,
        sessionStorage: demoStorage,
        sessionStorageRef,
        turns: demoRenderTurns,
        updateTurnsForClub: (_key, action, snapshot) => {
          if (snapshot) {
            capturedSnapshots.push({
              storage: snapshot.storage,
              isDemoMode: snapshot.isDemoMode,
            });
          }
          const next = typeof action === 'function' ? action(committedTurns) : action;
          committedTurns.splice(0, committedTurns.length, ...next);
        },
      }),
    );

    // Simulate Demo Mode exiting before the post-import dispatch fires
    sessionStorageRef.current = realStorage;
    isDemoModeRef.current = false;

    const outcome = await dispatch({
      promptText: '',
      imagesToSend: [],
      fmFilesToSend: [
        {
          id: 'fm-1',
          name: 'zelzate.fm',
          kind: 'FM_SAVE_DECODED',
          badgeLabel: 'zelzate.fm',
          promptContext: 'decoded',
        },
      ],
    });

    assert.equal(outcome.status, 'completed');
    assert.ok(capturedSnapshots.length >= 2);
    for (const snap of capturedSnapshots) {
      assert.equal(snap.storage, realStorage, 'snapshot must use live real storage');
      assert.equal(snap.isDemoMode, false, 'snapshot must reflect live isDemoMode=false');
    }
    assert.match(
      String(capturedBodies[0]?.message ?? ''),
      /Pragmatic Low-Block Counter/,
      'auto prompt must read playbook from live real storage',
    );
    assert.match(
      JSON.stringify(capturedBodies[0]?.history ?? []),
      /Prior real-career tactical question/,
      'prior history must reload from live real storage instead of render-captured Demo turns',
    );
    assert.doesNotMatch(
      JSON.stringify(capturedBodies[0]?.history ?? []),
      /Demo turn that must not leak/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R742: useAnalystDispatch preserves dismissedPreFlightSignature when failure signature is unchanged and resets when signature changes', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        screenDetected: 'Hub',
        inGameDate: '15/09/2027',
        analysisMarkdown: 'Hold shape.',
        immediateClicks: [],
        followUpQuestions: [],
        isMatchResult: false,
        chronicleTitle: '',
        chronicleOutcomeMetric: '',
        playerUpdates: [],
        matchFields: null,
        sourceCitations: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  try {
    const captured: ChatTurnPayload[] = [];
    const hydratedWithUnmappedFixture = makeHydratedSave({
      saveDateLabel: '15/09/2027',
      nextFixtureLabel: '--',
      leagueStandingLabel: '#6 · 9 pts (5 GP)',
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          managerName: 'Bobby Dean',
          clubUid: 42,
          gameDateIso: '2027-09-15',
          gameDateDmy: '15/09/2027',
        },
        extractionWarnings: [],
        leagueStanding: {
          position: 6,
          played: 5,
          won: 3,
          drawn: 0,
          lost: 2,
          goalsFor: 7,
          goalsAgainst: 5,
          goalDiff: 2,
          points: 9,
          teamCount: 16,
        },
        upcomingFixtures: [
          {
            dateIso: '2027-09-18',
            dateDmy: '18/09/2027',
            opponent: 'KAA Gent',
            venue: 'A',
            competition: 'League',
          },
        ],
      } as never,
    });

    // Failure signature for missing nextOpponent + squadRoleFits (0 players) on 15/09/2027
    let dismissedSignature: string | null = 'nextOpponent,squadRoleFits:15/09/2027:0';
    const setDismissedPreFlightSignature: React.Dispatch<React.SetStateAction<string | null>> = (
      action,
    ) => {
      dismissedSignature = typeof action === 'function' ? action(dismissedSignature) : action;
    };

    const dispatchSame = useAnalystDispatch(
      makeOptions(captured, {
        currentSaveDate: '15/09/2027',
        nextFixture: '--',
        leagueStandingSub: '#6 of 16 (9 Pts)',
        hydratedFmSave: hydratedWithUnmappedFixture,
        setDismissedPreFlightSignature,
      }),
    );

    const out1 = await dispatchSame({
      promptText: 'First follow-up after dismissing banner',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(out1.status, 'completed');
    assert.equal(
      dismissedSignature,
      'nextOpponent,squadRoleFits:15/09/2027:0',
      'Dismissed pre-flight signature must persist when failure signature is unchanged',
    );

    // When the save date changes, the failure signature changes so dismissal resets to null
    const dispatchChangedDate = useAnalystDispatch(
      makeOptions(captured, {
        currentSaveDate: '22/09/2027',
        nextFixture: '--',
        leagueStandingSub: '#6 of 16 (9 Pts)',
        hydratedFmSave: hydratedWithUnmappedFixture,
        setDismissedPreFlightSignature,
      }),
    );

    const out2 = await dispatchChangedDate({
      promptText: 'Turn on new save date',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(out2.status, 'completed');
    assert.equal(
      dismissedSignature,
      null,
      'Dismissed pre-flight signature must reset when failure signature changes',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R756: short-circuits offline dispatch directly to offline briefing across fast_lite, deep_high, and max_xhigh with zero fetch calls or retry delays', async () => {
  const originalFetch = globalThis.fetch;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const timers = installFakeTimers();
  const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const storageMap = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageMap.set(key, value);
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
    },
    configurable: true,
    writable: true,
  });
  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();

  try {
    await initTelemetry(
      { posthogKey: 'phc_r756_offline_short_circuit' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
      },
    );

    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
      writable: true,
    });

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called while offline');
    }) as typeof globalThis.fetch;

    for (const mode of ['fast_lite', 'deep_high', 'max_xhigh'] as const) {
      const captured: ChatTurnPayload[] = [];
      const notices: Array<string | null> = [];
      const sending: boolean[] = [];

      const dispatch = useAnalystDispatch(
        makeOptions(captured, {
          reasoningMode: mode,
          setChatFallbackNotice: (value) => {
            notices.push(typeof value === 'function' ? value(null) : value);
          },
          setIsSending: (value) => sending.push(Boolean(value)),
        }),
      );

      const outcome = await dispatch({
        promptText: `Offline check in ${mode}`,
        imagesToSend: [],
        fmFilesToSend: [],
      });

      assert.equal(outcome.status, 'offline_fallback');
      assert.equal(outcome.canRetryLive, true);
      assert.equal(fetchCalls, 0, `Expected 0 fetch calls in ${mode} while offline`);
      assert.equal(timers.activeCount(), 0, `Expected 0 retry timers in ${mode} while offline`);
      assert.equal(sending[0], true);
      assert.equal(sending[sending.length - 1], false);
      assert.ok(
        captured.some((t) => t.role === 'assistant' && t.id.startsWith('assistant-offline-')),
        `Expected offline assistant briefing turn in ${mode}`,
      );
      assert.ok(
        notices.some((n) => typeof n === 'string' && /You appear to be offline/i.test(n)),
        `Expected offline fallback notice in ${mode}, got: ${JSON.stringify(notices)}`,
      );
      assert.ok(
        capturedEvents.some(
          (e) =>
            e.event === 'analyst_offline_fallback' &&
            e.properties?.reasoning_mode === mode &&
            e.properties?.reason === 'network' &&
            e.properties?.http_status === 0 &&
            e.properties?.after_fast_retry === false,
        ),
        `Expected analyst_offline_fallback telemetry in ${mode}`,
      );
    }
    assert.equal(
      capturedEvents.some((e) => e.event === 'analyst_mode_downgraded'),
      false,
      'Must never emit analyst_mode_downgraded when short-circuiting offline',
    );
  } finally {
    timers.restore();
    globalThis.fetch = originalFetch;
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  }
});

test('R756: mid-request disconnect skips same-mode 900ms retry, 600ms Fast retry, and analyst_mode_downgraded', async () => {
  const originalFetch = globalThis.fetch;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const timers = installFakeTimers();
  const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const storageMap = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageMap.set(key, value);
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
    },
    configurable: true,
    writable: true,
  });
  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();

  try {
    await initTelemetry(
      { posthogKey: 'phc_r756_mid_request_disconnect' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
      },
    );

    const mockNavigator = { onLine: true };
    Object.defineProperty(globalThis, 'navigator', {
      value: mockNavigator,
      configurable: true,
      writable: true,
    });

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      // Simulate connection dropping mid-request before rejection
      mockNavigator.onLine = false;
      throw new TypeError('Failed to fetch');
    }) as typeof globalThis.fetch;

    const captured: ChatTurnPayload[] = [];
    const notices: Array<string | null> = [];
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        reasoningMode: 'deep_high',
        setChatFallbackNotice: (value) => {
          notices.push(typeof value === 'function' ? value(null) : value);
        },
      }),
    );

    const outcome = await dispatch({
      promptText: 'Deep analysis interrupted by tunnel drop',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'offline_fallback');
    assert.equal(outcome.canRetryLive, true);
    assert.equal(fetchCalls, 1, 'Mid-request disconnect must not run 2nd or 3rd retry fetches');
    assert.equal(timers.activeCount(), 0, 'Mid-request disconnect must not schedule retry timers');
    assert.equal(
      notices.some((n) => typeof n === 'string' && /Retrying with Fast/i.test(n)),
      false,
      'Must not show retrying_fast notice on mid-request disconnect',
    );
    assert.equal(
      capturedEvents.some((e) => e.event === 'analyst_mode_downgraded'),
      false,
      'Must not emit analyst_mode_downgraded on mid-request disconnect',
    );
    assert.ok(
      capturedEvents.some(
        (e) =>
          e.event === 'analyst_offline_fallback' &&
          e.properties?.reason === 'network' &&
          e.properties?.after_fast_retry === false,
      ),
    );
  } finally {
    timers.restore();
    globalThis.fetch = originalFetch;
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  }
});

test('R795: postTacticalChat enforces 70s deep and 55s fast per-attempt timeouts and keeps user cancellation separate', async () => {
  const originalFetch = globalThis.fetch;
  const timers = installFakeTimers();

  try {
    const seenModes: string[] = [];
    const seenSignals: AbortSignal[] = [];

    globalThis.fetch = (async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { reasoningMode?: string };
      seenModes.push(body.reasoningMode ?? 'unknown');
      const signal = init?.signal as AbortSignal;
      seenSignals.push(signal);

      if (seenModes.length === 1) {
        // Hang the deep_high attempt until client timeout aborts it
        return await new Promise<Response>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }
      // Fast fallback succeeds cleanly
      return new Response(
        JSON.stringify({
          analysisMarkdown: 'Fast fallback response after deep client timeout.',
          actionableTweaks: ['Drop defensive line one notch'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof globalThis.fetch;

    const captured: ChatTurnPayload[] = [];
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        reasoningMode: 'deep_high',
      }),
    );

    const outcomePromise = dispatch({
      promptText: 'Deep tactical audit on stalled socket',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    // Wait for async dynamic imports & first fetch to register its 70_000 ms timer
    for (let i = 0; i < 25 && seenModes.length === 0; i += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    assert.equal(seenModes[0], 'deep_high');
    assert.equal(
      timers.timers.some((t) => !t.cleared && t.delayMs === 70_000),
      true,
      'Expected 70_000 ms client timeout timer for deep_high attempt',
    );

    // Fire the 70s timer -> triggers 408 ApiResponseError -> schedules 600ms deep-to-fast backoff
    timers.fireByDelay(70_000);
    for (
      let i = 0;
      i < 25 && !timers.timers.some((t) => !t.cleared && !t.fired && t.delayMs === 600);
      i += 1
    ) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    timers.fireByDelay(600);
    const outcome = await outcomePromise;

    assert.equal(outcome.status, 'completed');
    assert.deepEqual(seenModes, ['deep_high', 'fast_lite']);
    assert.equal(seenSignals[0]?.aborted, true);
    assert.equal(
      timers.timers.some((t) => t.delayMs === 55_000 && t.cleared),
      true,
      'Expected 55_000 ms client timeout timer for fast_lite attempt to be cleared on settlement',
    );
    assert.equal(
      timers.activeCount(),
      0,
      'All attempt timeout timers must be cleared after completion',
    );

    // User cancellation via analystAbortRef must abort immediately without triggering timeout fallback
    const analystAbortRef: { current: AbortController | null } = { current: null };
    let cancelFetchCount = 0;
    globalThis.fetch = (async (_input, init) => {
      cancelFetchCount += 1;
      const signal = init?.signal as AbortSignal;
      return await new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    }) as typeof globalThis.fetch;

    const cancelDispatch = useAnalystDispatch(
      makeOptions([], {
        reasoningMode: 'fast_lite',
        analystAbortRef,
      }),
    );

    const cancelPromise = cancelDispatch({
      promptText: 'Cancel me manually',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    for (let i = 0; i < 25 && cancelFetchCount === 0; i += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    analystAbortRef.current?.abort();
    const cancelOutcome = await cancelPromise;
    assert.equal(cancelOutcome.status, 'aborted');
    assert.equal(cancelFetchCount, 1);
    assert.equal(timers.activeCount(), 0);
  } finally {
    timers.restore();
    globalThis.fetch = originalFetch;
  }
});

test('R809: appendOfflineBriefing forwards importedScoutingTargets and priorSnapshots in both device-offline and live-fallback flows', async () => {
  const originalFetch = globalThis.fetch;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const importedTarget: RecruitmentTarget = {
    uid: 77809,
    name: 'Imported Offline Winger',
    age: 22,
    nationality: 'England',
    primaryPosition: 'AML',
    currentClub: 'Burnley',
    transferValue: 300_000,
    currentWagePw: 3_000,
    demandedWageEur: 3_000,
    contractExpiryMonths: 22,
    isFreeAgent: false,
    personality: 'Resolute',
    attributes: {
      pace: 16,
      acceleration: 15,
      stamina: 15,
      jumpingReach: 10,
      passing: 14,
      finishing: 13,
      tackling: 9,
      decisions: 14,
      workRate: 15,
    },
  };

  try {
    // 1. Device-offline path forwards importedScoutingTargets (no network calls)
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
      writable: true,
    });
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('Should not call fetch when offline');
    }) as typeof globalThis.fetch;

    const squadPlayer: PlayerRecord = {
      ...makeComponentSquad()[0],
      id: 'p1',
      name: 'Existing Winger',
      age: 30,
      position: 'AML',
      positionRatings: { AML: 20 },
      ability: 2.5,
      potential: 2.5,
      wagePw: 4000,
      marketValue: 250_000,
      attributes: {
        pace: 12,
        acceleration: 12,
        stamina: 12,
        passing: 12,
        finishing: 11,
        tackling: 10,
        decisions: 12,
        workRate: 12,
      },
      expires: '30/06/2028',
      status: 'Starter',
      morale: 'Good',
      apps: '10',
      goals: 1,
      assists: 1,
      xG: 1.0,
      xA: 1.0,
      rating: 6.8,
      ipRole: 'Wide Forward',
      oopRole: 'Tracking Winger',
      notes: '',
      squadUnit: 'First Team',
    };

    const offlineTurns: ChatTurnPayload[] = [];
    const offlineDispatch = useAnalystDispatch(
      makeOptions(offlineTurns, {
        players: [squadPlayer],
        importedScoutingTargets: [importedTarget],
        isDemoMode: true,
      }),
    );
    const offlineOutcome = await offlineDispatch({
      promptText: 'Show my shortlist targets',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(offlineOutcome.status, 'offline_fallback');
    assert.equal(fetchCalls, 0);
    const offlineAssistant = offlineTurns.find((t) => t.role === 'assistant');
    assert.ok(offlineAssistant);
    assert.match(offlineAssistant.analysisMarkdown ?? '', /Imported Offline Winger/);

    // 2. Live-fallback path (AI_KEY_MISSING) reuses priorSnapshots and forwards importedScoutingTargets
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true,
      writable: true,
    });
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          code: 'AI_KEY_MISSING',
          error: 'Live AI briefings are unavailable on this server right now.',
        }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        },
      )) as typeof globalThis.fetch;

    const fallbackTurns: ChatTurnPayload[] = [];
    const fallbackDispatch = useAnalystDispatch(
      makeOptions(fallbackTurns, {
        players: [squadPlayer],
        importedScoutingTargets: [importedTarget],
        isDemoMode: true,
      }),
    );
    const fallbackOutcome = await fallbackDispatch({
      promptText: 'Show my shortlist targets',
      imagesToSend: [],
      fmFilesToSend: [],
    });
    assert.equal(fallbackOutcome.status, 'offline_fallback');
    const fallbackAssistant = fallbackTurns.find((t) => t.role === 'assistant');
    assert.ok(fallbackAssistant);
    assert.match(fallbackAssistant.analysisMarkdown ?? '', /Imported Offline Winger/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  }
});

test('R831: offline dispatch lazily computes season_recap via seasonRecapAwards without static import', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false },
    configurable: true,
    writable: true,
  });

  try {
    const turns: ChatTurnPayload[] = [];
    const squadPlayer = {
      id: 'r831-dispatch-p1',
      number: 9,
      name: 'Koen Striker',
      position: 'ST',
      apps: '20',
      minutes: 1720,
      rating: 7.42,
      goals: 15,
      xG: 12.4,
      xGPer90: 0.65,
      assists: 4,
      xA: 3.1,
      xAPer90: 0.16,
      drbPer90: 1.8,
      prPassesPer90: 2.1,
      hdrPct: 60,
      intPer90: 0.4,
      tckPct: 50,
      personality: 'Professional',
      age: 23,
      ability: 4.0,
      potential: 4.5,
      expires: '2028-06-30',
      nation: 'BEL',
      wagePw: 1800,
      status: 'Starter' as const,
      ipRole: 'Channel Forward',
      oopRole: 'Tracking Centre Forward',
      notes: '',
      attributes: { pace: 15, finishing: 15, stamina: 14 },
    };
    const seasonMatch = {
      id: 'r831-dispatch-m1',
      eventNumber: 1,
      date: '2027-02-15',
      competition: 'Challenger Pro League',
      opponent: 'Lommel SK',
      venue: 'H' as const,
      result: 'W' as const,
      score: '3-1',
      xGFor: 2.4,
      xGAgainst: 0.8,
      possession: 58,
      shotsFor: '16 (7)',
      shotsAgainst: '7 (2)',
      cccFor: 3,
      cccAgainst: 1,
      passCompletion: 85,
      goalTimeline: "15' Koen Striker",
      potm: 'Koen Striker',
      defensiveWatchpoints: '',
      tacticalAudit: '',
    };

    const dispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'KVV Zelzate',
        players: [squadPlayer],
        matches: [seasonMatch],
        hydratedFmSave: makeHydratedSave(),
        isDemoMode: true,
      }),
    );

    const outcome = await dispatch({
      promptText: 'Give me our season awards and Player of the Season recap',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'offline_fallback');
    const assistant = turns.find((t) => t.role === 'assistant');
    assert.ok(assistant);
    assert.equal(assistant.screenDetected, 'Local Briefing — Season Recap & Awards');
    assert.match(assistant.analysisMarkdown ?? '', /SEASON RECAP & AWARDS/);
    assert.match(assistant.analysisMarkdown ?? '', /Koen Striker/);
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  }
});

test('R864: forwards detected export currencySymbol to tactical-chat and liveAppContext on same-turn and value-only imports', async () => {
  const originalFetch = globalThis.fetch;
  const capturedPayloads: Array<Record<string, unknown>> = [];
  globalThis.fetch = (async (_url, init) => {
    capturedPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        screenDetected: 'Squad Overview',
        inGameDate: '15/09/2027',
        analysisMarkdown: 'SC Freiburg squad evaluated in €.',
        immediateClicks: [],
        followUpQuestions: [],
        sourceCitations: ['Hub · Club Snapshot'],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const { parseFmStructuredExport, mergeParsedPlayersIntoSquad } =
      await import('../utils/fmFileImporter.ts');
    const eurValueOnlyCsv = [
      'Name,Club,Pos,Age,Transfer Value,Pac,Sta,Pas',
      'Lukas Weber,SC Freiburg,ST (C),24,€8.5M,15,14,13',
      'Jonas Brandt,SC Freiburg,M (C),26,€6.0M,13,15,16',
    ].join('\n');
    const parsedExport = parseFmStructuredExport(eurValueOnlyCsv, 'freiburg-values.csv');
    const merged = mergeParsedPlayersIntoSquad([], parsedExport.parsedPlayers);

    const turns: ChatTurnPayload[] = [];
    const dispatch = useAnalystDispatch(
      makeOptions(turns, {
        clubName: 'SC Freiburg',
        balance: '--',
        wageSpend: '--',
        players: merged.updatedSquad,
        hydratedFmSave: null,
        isDemoMode: true,
      }),
    );

    const outcome = await dispatch({
      promptText: 'Audit my squad values and wage profile',
      imagesToSend: [],
      fmFilesToSend: [
        {
          id: 'exp-r864-eur',
          name: 'freiburg-values.csv',
          kind: 'FM_EXPORT',
          badgeLabel: 'freiburg-values.csv (2 players)',
          promptContext: parsedExport.promptContext,
          parsedExport,
        },
      ],
    });

    assert.equal(outcome.status, 'completed');
    assert.equal(capturedPayloads.length, 1);
    assert.equal(capturedPayloads[0].currencySymbol, '€');
    const liveAppContext = String(capturedPayloads[0].liveAppContext ?? '');
    assert.ok(
      !liveAppContext.includes('£'),
      'liveAppContext must not fall back to £ for EUR value-only export',
    );

    // Same-turn EUR export with wages while React state balance/wageSpend are still '--'
    const eurWageHtml = [
      '<table>',
      '  <tr><th>Name</th><th>Club</th><th>Pos</th><th>Age</th><th>Wage</th><th>Pac</th><th>Sta</th><th>Pas</th></tr>',
      '  <tr><td>Lukas Weber</td><td>SC Freiburg</td><td>ST (C)</td><td>24</td><td>€25,000 p/w</td><td>15</td><td>14</td><td>13</td></tr>',
      '</table>',
    ].join('\n');
    const parsedWageExport = parseFmStructuredExport(eurWageHtml, 'freiburg-wages.html');
    const wageMerged = mergeParsedPlayersIntoSquad([], parsedWageExport.parsedPlayers);
    const wageDispatch = useAnalystDispatch(
      makeOptions([], {
        clubName: 'SC Freiburg',
        balance: '--',
        wageSpend: '--',
        players: wageMerged.updatedSquad,
        hydratedFmSave: null,
        isDemoMode: true,
      }),
    );
    const wageOutcome = await wageDispatch({
      promptText: 'Audit my squad wages',
      imagesToSend: [],
      fmFilesToSend: [
        {
          id: 'exp-r864-eur-wage',
          name: 'freiburg-wages.html',
          kind: 'FM_EXPORT',
          badgeLabel: 'freiburg-wages.html (1 player)',
          promptContext: parsedWageExport.promptContext,
          parsedExport: parsedWageExport,
        },
      ],
    });
    assert.equal(wageOutcome.status, 'completed');
    assert.equal(capturedPayloads.length, 2);
    assert.equal(capturedPayloads[1].currencySymbol, '€');
    const wageLiveAppContext = String(capturedPayloads[1].liveAppContext ?? '');
    assert.ok(wageLiveAppContext.includes('€'), 'liveAppContext must emit € for EUR wage export');
    assert.ok(
      !wageLiveAppContext.includes('£'),
      'liveAppContext must not leak £ for EUR wage export',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R864: offline Season Recap forwards Euro and Dollar save currency into buildSeasonRecapReport with zero currency mismatch warnings', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false },
    configurable: true,
  });

  try {
    for (const { symbol, balanceLabel, wageLabel } of [
      { symbol: '€' as const, balanceLabel: '€1.85M', wageLabel: '€12.0K/wk' },
      { symbol: '$' as const, balanceLabel: '$2.40M', wageLabel: '$18.5K/wk' },
    ]) {
      const turns: ChatTurnPayload[] = [];
      const squadPlayer = {
        id: `r864-p1-${symbol}`,
        uid: 44101,
        number: 9,
        name: 'Koen Striker',
        position: 'ST (C)',
        apps: '20',
        minutes: 1800,
        rating: 7.52,
        goals: 16,
        xG: 13.4,
        xGPer90: 0.67,
        assists: 5,
        xA: 4.1,
        xAPer90: 0.2,
        drbPer90: 1.8,
        prPassesPer90: 2.1,
        hdrPct: 60,
        intPer90: 0.4,
        tckPct: 50,
        personality: 'Professional',
        age: 24,
        ability: 4.0,
        potential: 4.5,
        expires: '2028-06-30',
        nation: 'BEL',
        wagePw: 12000,
        status: 'Starter' as const,
        ipRole: 'Channel Forward',
        oopRole: 'Tracking Centre Forward',
        notes: '',
        attributes: { pace: 15, finishing: 15, stamina: 14 },
      };
      const seasonMatch = {
        id: `r864-m1-${symbol}`,
        eventNumber: 1,
        date: '2027-02-15',
        competition: 'League',
        opponent: 'Rival FC',
        venue: 'H' as const,
        result: 'W' as const,
        score: '3-1',
        xGFor: 2.4,
        xGAgainst: 0.8,
        possession: 58,
        shotsFor: '16 (7)',
        shotsAgainst: '7 (2)',
        cccFor: 3,
        cccAgainst: 1,
        passCompletion: 85,
        goalTimeline: "15' Koen Striker",
        potm: 'Koen Striker',
        defensiveWatchpoints: '',
        tacticalAudit: '',
      };

      const baseHydrated = makeHydratedSave();
      const hydrated = {
        ...baseHydrated,
        balanceLabel,
        wageComplianceLabel: wageLabel,
        decodedPayload: {
          ...baseHydrated.decodedPayload!,
          finances: {
            month: '2027-02',
            balance: 1_850_000,
            wagePayrollWeekly: 12_000,
            wageBudgetWeekly: 20_000,
            transferBudgetRemaining: 400_000,
          },
        },
      };

      const dispatch = useAnalystDispatch(
        makeOptions(turns, {
          clubName: 'KVV Zelzate',
          balance: balanceLabel,
          wageSpend: wageLabel,
          players: [squadPlayer],
          matches: [seasonMatch],
          hydratedFmSave: hydrated,
          isDemoMode: true,
        }),
      );

      const outcome = await dispatch({
        promptText: 'Give me our season awards and Player of the Season recap',
        imagesToSend: [],
        fmFilesToSend: [],
      });

      assert.equal(outcome.status, 'offline_fallback');
      const assistant = turns.find((t) => t.role === 'assistant');
      assert.ok(assistant);
      assert.equal(assistant.screenDetected, 'Local Briefing — Season Recap & Awards');
      assert.ok(
        (assistant.analysisMarkdown ?? '').includes(symbol),
        `Offline Season Recap must format currency values in ${symbol}`,
      );
      assert.ok(
        !(assistant.analysisMarkdown ?? '').includes('£'),
        `Offline Season Recap on ${symbol} save must not leak £`,
      );
      assert.equal(
        assistant.accuracyWarnings?.length ?? 0,
        0,
        `Offline Season Recap on ${symbol} save must emit zero accuracyWarnings`,
      );
    }
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  }
});

test('FM_EXPORT merged squad is used in live context, offline briefing, pre-merged updates, multi-export and .fm precedence, and empty-squad fallback', async () => {
  const originalFetch = globalThis.fetch;
  const baseSquad = makeComponentSquad();
  const exportStriker: PlayerRecord = {
    ...baseSquad[0],
    id: 'exp-striker-1',
    name: 'Mikel Oyarzabal',
    position: 'ST',
    goals: 14,
    apps: '18',
    rating: 7.42,
    teamSlot: 0,
    onTrial: false,
  };
  const updatedStriker: PlayerRecord = {
    ...exportStriker,
    goals: 21,
    apps: '24',
    rating: 7.68,
  };
  const newSigning: PlayerRecord = {
    ...baseSquad[1],
    id: 'exp-signing-2',
    name: 'Luka Sucic',
    position: 'MC',
    goals: 5,
    assists: 7,
    apps: '15',
    rating: 7.35,
    teamSlot: 0,
    onTrial: false,
  };
  const saveOnlyPlayer: PlayerRecord = {
    ...baseSquad[2],
    id: 'save-only-3',
    name: 'Binary Save Keeper',
    position: 'GK',
    teamSlot: 0,
    onTrial: false,
  };

  try {
    // 1. Fresh live import via onBulkMergePlayers + detectedClubName fallback
    let capturedRequestBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedRequestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          screenDetected: 'Squad Overview',
          analysisMarkdown: 'Mikel Oyarzabal leads the line with 14 goals.',
          suggestedActions: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const freshLiveTurns: ChatTurnPayload[] = [];
    const freshLiveDispatch = useAnalystDispatch(
      makeOptions(freshLiveTurns, {
        players: [],
        clubName: '--',
        isDemoMode: true,
        onBulkMergePlayers: () => ({
          updatedSquad: [exportStriker, ...baseSquad.slice(1)],
          matchedCount: 1,
          addedCount: 1,
          replacedCount: 0,
          mode: 'merge',
          changedPlayers: [{ name: exportStriker.name, changes: ['Added to squad'] }],
        }),
      }),
    );

    const freshExportFile: AttachedFmFile = {
      id: 'exp-fresh',
      name: 'real-sociedad-squad.html',
      kind: 'FM_EXPORT',
      badgeLabel: 'real-sociedad-squad.html',
      promptContext: 'Squad export: Mikel Oyarzabal',
      parsedExport: {
        parsedPlayers: [{ name: exportStriker.name }],
        detectedDate: '15/09/2027',
        detectedClubName: 'Real Sociedad',
        summary: '1 player',
      } as unknown as NonNullable<AttachedFmFile['parsedExport']>,
    };

    const freshLiveOutcome = await freshLiveDispatch({
      promptText: 'Review my imported squad',
      imagesToSend: [],
      fmFilesToSend: [freshExportFile],
    });
    assert.equal(freshLiveOutcome.status, 'completed');
    assert.ok(capturedRequestBody, 'Expected live request payload');
    const freshLiveCtx = String(capturedRequestBody['liveAppContext'] ?? '');
    assert.equal(
      freshLiveCtx.includes('AWAITING .FM SAVE OR EXPORT IMPORT'),
      false,
      'Fresh FM_EXPORT import must not emit awaiting-save banner',
    );
    assert.ok(
      freshLiveCtx.includes('Mikel Oyarzabal'),
      'Fresh FM_EXPORT import must include merged players in liveAppContext',
    );
    assert.equal(
      capturedRequestBody['clubName'],
      'Real Sociedad',
      'Fresh FM_EXPORT import must fall back to detectedClubName when clubName is unknown',
    );

    // 2. Fresh offline fallback uses merged export squad instead of awaiting-save placeholder
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'AI_KEY_MISSING', error: 'No API key' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const freshOfflineTurns: ChatTurnPayload[] = [];
    const freshOfflineDispatch = useAnalystDispatch(
      makeOptions(freshOfflineTurns, {
        players: [],
        clubName: '--',
        isDemoMode: true,
        onBulkMergePlayers: () => ({
          updatedSquad: [exportStriker, ...baseSquad.slice(1)],
          matchedCount: 1,
          addedCount: 1,
          replacedCount: 0,
          mode: 'merge',
          changedPlayers: [{ name: exportStriker.name, changes: ['Added to squad'] }],
        }),
      }),
    );

    const freshOfflineOutcome = await freshOfflineDispatch({
      promptText: 'Review my squad',
      imagesToSend: [],
      fmFilesToSend: [freshExportFile],
    });
    assert.equal(freshOfflineOutcome.status, 'offline_fallback');
    const offlineAssistant = freshOfflineTurns.find((t) => t.role === 'assistant');
    assert.ok(offlineAssistant);
    assert.ok(
      (offlineAssistant.analysisMarkdown ?? '').includes('Mikel Oyarzabal') ||
        (offlineAssistant.analysisMarkdown ?? '').includes('Real Sociedad'),
      'Offline briefing on fresh FM_EXPORT must be grounded in merged squad',
    );
    assert.equal(
      (offlineAssistant.analysisMarkdown ?? '').includes('No `.fm` save or squad export loaded'),
      false,
      'Offline briefing on fresh FM_EXPORT must not show awaiting-save placeholder',
    );

    // 3. Existing-squad pre-merged update (initialMergeResult without onBulkMergePlayers)
    capturedRequestBody = null;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedRequestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          screenDetected: 'Squad Overview',
          analysisMarkdown: 'Updated squad reviewed.',
          suggestedActions: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const preMergedTurns: ChatTurnPayload[] = [];
    const preMergedDispatch = useAnalystDispatch(
      makeOptions(preMergedTurns, {
        players: [exportStriker, ...baseSquad.slice(1)],
        clubName: 'Real Sociedad',
        isDemoMode: true,
        // onBulkMergePlayers intentionally omitted
      }),
    );

    const preMergedExport: AttachedFmFile = {
      id: 'exp-premerged',
      name: 'squad-update.html',
      kind: 'FM_EXPORT',
      badgeLabel: 'squad-update.html',
      promptContext: 'Updated squad export',
      parsedExport: {
        parsedPlayers: [{ name: updatedStriker.name }, { name: newSigning.name }],
        detectedDate: '20/10/2027',
        summary: '2 players',
      } as unknown as NonNullable<AttachedFmFile['parsedExport']>,
      initialMergeResult: {
        updatedSquad: [updatedStriker, newSigning, ...baseSquad.slice(2)],
        matchedCount: 1,
        addedCount: 1,
        replacedCount: 0,
        mode: 'merge',
        changedPlayers: [{ name: updatedStriker.name, changes: ['Goals: 14 -> 21'] }],
      },
    };

    const preMergedOutcome = await preMergedDispatch({
      promptText: 'Who are my top scorers and new signings?',
      imagesToSend: [],
      fmFilesToSend: [preMergedExport],
    });
    assert.equal(preMergedOutcome.status, 'completed');
    const preMergedCtx = String(capturedRequestBody?.['liveAppContext'] ?? '');
    assert.ok(
      preMergedCtx.includes('Luka Sucic'),
      'Pre-merged FM_EXPORT must surface newly added player in liveAppContext',
    );
    assert.ok(
      preMergedCtx.includes('21') && preMergedCtx.includes('Mikel Oyarzabal'),
      'Pre-merged FM_EXPORT must surface updated stats in liveAppContext',
    );

    // 4. Multi-export merge & .fm + FM_EXPORT attachment-order precedence
    capturedRequestBody = null;
    const multiTurns: ChatTurnPayload[] = [];
    const multiDispatch = useAnalystDispatch(
      makeOptions(multiTurns, {
        players: [],
        clubName: 'Real Sociedad',
        isDemoMode: true,
      }),
    );

    const firstExport: AttachedFmFile = {
      ...preMergedExport,
      id: 'exp-first',
      initialMergeResult: {
        updatedSquad: [exportStriker, ...baseSquad.slice(1)],
        matchedCount: 1,
        addedCount: 0,
        replacedCount: 0,
        mode: 'merge',
        changedPlayers: [],
      },
    };

    // Two FM_EXPORT attachments -> second non-empty updatedSquad wins
    await multiDispatch({
      promptText: 'Compare two exports',
      imagesToSend: [],
      fmFilesToSend: [firstExport, preMergedExport],
    });
    const multiExportCtx = String(capturedRequestBody?.['liveAppContext'] ?? '');
    assert.ok(
      multiExportCtx.includes('Luka Sucic'),
      'When two FM_EXPORT files are attached, the last non-empty updatedSquad must win',
    );

    const binarySaveAttachment: AttachedFmFile = {
      id: 'fm-save-order',
      name: 'save.fm',
      kind: 'FM_SAVE_DECODED',
      badgeLabel: 'save.fm',
      promptContext: 'binary save',
      hydratedSave: makeHydratedSave({
        updatedSquad: [saveOnlyPlayer, ...baseSquad.slice(1)],
      }),
    };

    // .fm followed by FM_EXPORT -> FM_EXPORT wins
    capturedRequestBody = null;
    await multiDispatch({
      promptText: 'Compare attached files',
      imagesToSend: [],
      fmFilesToSend: [binarySaveAttachment, preMergedExport],
    });
    const exportLastCtx = String(capturedRequestBody?.['liveAppContext'] ?? '');
    assert.ok(
      exportLastCtx.includes('Luka Sucic'),
      'When FM_EXPORT follows .fm save, FM_EXPORT updatedSquad must win',
    );
    assert.equal(exportLastCtx.includes('Binary Save Keeper'), false);

    // FM_EXPORT followed by .fm -> .fm wins
    capturedRequestBody = null;
    await multiDispatch({
      promptText: 'Compare attached files reversed',
      imagesToSend: [],
      fmFilesToSend: [preMergedExport, binarySaveAttachment],
    });
    const saveLastCtx = String(capturedRequestBody?.['liveAppContext'] ?? '');
    assert.ok(
      saveLastCtx.includes('Binary Save Keeper'),
      'When .fm save follows FM_EXPORT, .fm updatedSquad must win',
    );

    // 5. Empty updatedSquad: [] falls back safely to existing players prop
    capturedRequestBody = null;
    const emptyFallbackTurns: ChatTurnPayload[] = [];
    const emptyFallbackDispatch = useAnalystDispatch(
      makeOptions(emptyFallbackTurns, {
        players: [exportStriker, ...baseSquad.slice(1)],
        clubName: 'Real Sociedad',
        isDemoMode: true,
      }),
    );
    const emptyStubExport: AttachedFmFile = {
      ...preMergedExport,
      id: 'exp-empty-stub',
      initialMergeResult: {
        updatedSquad: [],
        matchedCount: 1,
        addedCount: 0,
        replacedCount: 0,
        mode: 'merge',
        changedPlayers: [],
      },
    };
    await emptyFallbackDispatch({
      promptText: 'Audit squad with empty merge stub',
      imagesToSend: [],
      fmFilesToSend: [emptyStubExport],
    });
    const emptyFallbackCtx = String(capturedRequestBody?.['liveAppContext'] ?? '');
    assert.ok(
      emptyFallbackCtx.includes('Mikel Oyarzabal'),
      'Empty updatedSquad stub must fall back safely to existing players prop',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('pre-fetch abort during buildLiveTacticalAnalystContextAsync returns aborted without calling fetch', async () => {
  const captured: ChatTurnPayload[] = [];
  const analystAbortRef: { current: AbortController | null } = { current: null };
  let fetchCalled = false;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const dispatch = useAnalystDispatch(
      makeOptions(captured, {
        analystAbortRef,
        players: makeComponentSquad(),
        setIsSending: (sending) => {
          if (sending) {
            // Abort right as dispatch enters pre-fetch context building
            queueMicrotask(() => analystAbortRef.current?.abort());
          }
        },
      }),
    );

    const outcome = await dispatch({
      promptText: 'Audit my midfield press and rotation plan',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(outcome.status, 'aborted');
    assert.equal(fetchCalled, false, 'fetch must not be called when aborted before live request');
    assert.deepEqual(captured, [], 'pending user turn must be removed on pre-fetch abort');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('offline fallback abort during buildOfflineTacticalBriefingAsync returns null and aborts cleanly', async () => {
  const captured: ChatTurnPayload[] = [];
  const analystAbortRef: { current: AbortController | null } = { current: null };
  const originalFetch = globalThis.fetch;
  const navDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  // Case 1: Abort triggered synchronously during fallback notice before buildOfflineTacticalBriefingAsync
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false },
    configurable: true,
  });

  try {
    const dispatchImmediateAbort = useAnalystDispatch(
      makeOptions(captured, {
        analystAbortRef,
        players: makeComponentSquad(),
        hydratedFmSave: makeHydratedSave(),
        setChatFallbackNotice: (notice) => {
          if (notice) {
            analystAbortRef.current?.abort();
          }
        },
      }),
    );

    const immediateOutcome = await dispatchImmediateAbort({
      promptText: 'Give me an offline tactical briefing',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(immediateOutcome.status, 'aborted');
    assert.deepEqual(
      captured,
      [],
      'no user or offline assistant turn should remain after offline fallback abort',
    );

    // Case 2: Abort triggered mid-slice inside buildOfflineTacticalBriefingAsync after async import yield
    const capturedMidSlice: ChatTurnPayload[] = [];
    const dispatchMidSliceAbort = useAnalystDispatch(
      makeOptions(capturedMidSlice, {
        analystAbortRef,
        players: makeComponentSquad(),
        hydratedFmSave: makeHydratedSave(),
        setChatFallbackNotice: (notice) => {
          if (notice) {
            const controller = analystAbortRef.current;
            queueMicrotask(() => controller?.abort());
          }
        },
      }),
    );

    const midSliceOutcome = await dispatchMidSliceAbort({
      promptText: 'Review my season recap offline',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(midSliceOutcome.status, 'aborted');
    assert.deepEqual(
      capturedMidSlice,
      [],
      'mid-slice abort during buildOfflineTacticalBriefingAsync must clean up pending turns',
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (navDescriptor) Object.defineProperty(globalThis, 'navigator', navDescriptor);
    else delete (globalThis as { navigator?: Navigator }).navigator;
  }
});

test('commitAssistantTurn ignores superseded or aborted requests so cleared chat never receives stale replies', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const turns: ChatTurnPayload[] = [];
    const analystAbortRef: { current: AbortController | null } = { current: null };

    // Simulate a live response that resolves, while analystAbortRef is nulled + aborted (as in Clear Chat)
    // right before commitAssistantTurn executes during response body reading.
    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => {
          const controller = analystAbortRef.current;
          analystAbortRef.current = null;
          turns.length = 0;
          controller?.abort();
          return JSON.stringify({
            analysisMarkdown: 'Stale reply that must never land after Clear Chat.',
            sourceCitations: ['Squad'],
          });
        },
      }) as unknown as Response) as typeof globalThis.fetch;

    const dispatch = useAnalystDispatch(
      makeOptions(turns, {
        analystAbortRef,
        players: makeComponentSquad(),
        hydratedFmSave: makeHydratedSave(),
      }),
    );

    const outcome = await dispatch({
      promptText: 'Analyse our midfield pressing triggers',
      imagesToSend: [],
      fmFilesToSend: [],
    });

    assert.equal(
      turns.some((t) => t.role === 'assistant'),
      false,
      'commitAssistantTurn must not append assistant turn after request is superseded/aborted',
    );
    assert.deepEqual(turns, [], 'Cleared chat turns must remain empty');
    assert.ok(outcome.status === 'completed' || outcome.status === 'aborted');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
