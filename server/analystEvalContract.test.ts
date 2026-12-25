import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { load as parseYaml } from 'js-yaml';
import { ThinkingLevel } from '@google/genai';
import { createApp } from '../server.ts';
import { loadServerConfig } from './config.ts';
import {
  AnalystTimeoutError,
  DEEP_MODEL_ID,
  FAST_MODEL_ID,
  GeminiService,
  VALID_REASONING_MODES,
  resolveThinkingConfig,
  type ReasoningMode,
} from './geminiService.ts';
import {
  buildReasoningDepthGuidance,
  buildTacticalChatSystemPrompt,
  validateReasoningMode,
} from './prompts.ts';
import Fm27AnalystProvider from '../evals/analyst/fm27-provider.mjs';
import assertFm27AccuracyGuardrails from '../evals/analyst/fm27-guardrail-assert.mjs';
import assertFm27AnalystContract from '../evals/analyst/fm27-contract-assert.mjs';

interface CapturedGeminiRequest {
  model: string;
  systemInstruction: string;
  thinkingLevel: ThinkingLevel | undefined;
}

async function startServer(
  handler: http.RequestListener,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('reasoningMode validation and mode routing', () => {
  it('defaults undefined to deep_high, accepts canonical modes, and rejects invalid values', () => {
    assert.deepEqual(validateReasoningMode(undefined), { ok: true, value: 'deep_high' });
    for (const mode of VALID_REASONING_MODES) {
      assert.deepEqual(validateReasoningMode(mode), { ok: true, value: mode });
    }

    for (const invalid of ['fast', 'deep', 'FAST_LITE', '', null, 42, {}, []]) {
      const result = validateReasoningMode(invalid);
      assert.equal(result.ok, false, `expected ${JSON.stringify(invalid)} to be rejected`);
      if (!result.ok) {
        assert.match(result.error, /fast_lite/);
        assert.match(result.error, /deep_high/);
        assert.match(result.error, /max_xhigh/);
      }
    }
  });

  it('resolves distinct models, thinking levels, timeouts, and prompt depths for fast_lite, deep_high, and max_xhigh', async () => {
    const config = loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv);
    const service = new GeminiService({ config });

    const fastModel = await service.resolveModel({ reasoningMode: 'fast_lite' });
    const deepModel = await service.resolveModel({ reasoningMode: 'deep_high' });
    const maxModel = await service.resolveModel({ reasoningMode: 'max_xhigh' });

    assert.equal(fastModel, FAST_MODEL_ID);
    assert.equal(deepModel, DEEP_MODEL_ID);
    assert.equal(maxModel, DEEP_MODEL_ID);

    assert.deepEqual(resolveThinkingConfig(fastModel, 'fast_lite'), {
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
    assert.deepEqual(resolveThinkingConfig(deepModel, 'deep_high'), {
      thinkingLevel: ThinkingLevel.LOW,
    });
    assert.deepEqual(resolveThinkingConfig(maxModel, 'max_xhigh'), {
      thinkingLevel: ThinkingLevel.MEDIUM,
    });

    assert.match(buildReasoningDepthGuidance('fast_lite'), /FAST CO-PILOT/);
    assert.match(buildReasoningDepthGuidance('deep_high'), /DEEP ANALYST/);
    assert.match(buildReasoningDepthGuidance('max_xhigh'), /MAX SYNTHESIS/);

    assert.match(
      buildTacticalChatSystemPrompt({ targetClub: 'KVV Zelzate', reasoningMode: 'fast_lite' }),
      /FAST CO-PILOT/,
    );
    assert.match(
      buildTacticalChatSystemPrompt({ targetClub: 'KVV Zelzate', reasoningMode: 'deep_high' }),
      /DEEP ANALYST/,
    );
    assert.match(
      buildTacticalChatSystemPrompt({ targetClub: 'KVV Zelzate', reasoningMode: 'max_xhigh' }),
      /MAX SYNTHESIS/,
    );

    // Verify fast_lite uses aiTimeoutMs (45s) while deep_high and max_xhigh use deepAiTimeoutMs (60s).
    assert.equal(config.aiTimeoutMs, 45_000);
    assert.equal(config.deepAiTimeoutMs, 60_000);
    assert.ok(config.deepAiTimeoutMs > config.aiTimeoutMs);

    for (const [mode, expectedSeconds] of [
      ['fast_lite', '45s'],
      ['deep_high', '60s'],
      ['max_xhigh', '60s'],
    ] as const) {
      let ticks = 0;
      const serviceWithClock = new GeminiService({
        config,
        now: () => {
          ticks += 1;
          // First call sets deadline = 0 + timeoutMs; second call jumps past deadline so timeout triggers immediately.
          return ticks === 1 ? 0 : 100_000;
        },
        clientFactory: () => ({
          models: {
            list: async () => ({ models: [] }),
            generateContent: (async () => ({ text: '{}' })) as never,
          },
        }),
      });

      await assert.rejects(
        () => serviceWithClock.generateContent({ contents: 'test' }, { reasoningMode: mode }),
        (error: unknown) => {
          assert.ok(error instanceof AnalystTimeoutError);
          assert.match(error.message, new RegExp(`after ${expectedSeconds}\\.`));
          return true;
        },
      );
    }
  });
});

describe('POST /api/fm27/tactical-chat reasoningMode contract', () => {
  let activeClose: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (activeClose) {
      await activeClose();
      activeClose = null;
    }
  });

  async function setupTacticalChatServer() {
    const captured: CapturedGeminiRequest[] = [];
    const config = loadServerConfig({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv);
    const geminiService = new GeminiService({
      config,
      clientFactory: () => ({
        models: {
          list: async () => ({ models: [] }),
          generateContent: (async (params: {
            model: string;
            config?: {
              systemInstruction?: string;
              thinkingConfig?: { thinkingLevel?: ThinkingLevel };
            };
          }) => {
            captured.push({
              model: params.model,
              systemInstruction: String(params.config?.systemInstruction ?? ''),
              thinkingLevel: params.config?.thinkingConfig?.thinkingLevel,
            });
            return {
              text: JSON.stringify({
                screenDetected: 'Tactical Follow-Up',
                inGameDate: '15/09/2027',
                analysisMarkdown:
                  'René Vanden Borre is your strongest goalkeeper right now based on his 4.0★ rating and steady distribution for KVV Zelzate.',
                immediateClicks: ['Start René Vanden Borre at GK'],
                sourceCitations: ['Squad · Player Detail'],
                followUpQuestions: ['Who should back him up in cup games?'],
                isMatchResult: false,
              }),
            };
          }) as never,
        },
      }),
    });

    const app = await createApp({ config, geminiService, serveFrontend: false });
    const srv = await startServer(app);
    activeClose = srv.close;
    return { baseUrl: srv.baseUrl, captured };
  }

  it('rejects invalid reasoningMode values with HTTP 400 before calling Gemini', async () => {
    const { baseUrl, captured } = await setupTacticalChatServer();

    for (const invalidMode of ['fast', 'deep', 'ultra', '', null, 123]) {
      const res = await fetch(`${baseUrl}/api/fm27/tactical-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Who should start on the right wing?',
          reasoningMode: invalidMode,
        }),
      });
      assert.equal(res.status, 400, `expected HTTP 400 for ${JSON.stringify(invalidMode)}`);
      const body = (await res.json()) as { error?: string };
      assert.match(String(body.error), /fast_lite/);
      assert.match(String(body.error), /deep_high/);
      assert.match(String(body.error), /max_xhigh/);
    }

    assert.equal(captured.length, 0);
  });

  it('defaults omitted reasoningMode to deep_high and routes fast_lite, deep_high, and max_xhigh distinctly', async () => {
    const { baseUrl, captured } = await setupTacticalChatServer();

    const cases: Array<{
      reasoningMode?: ReasoningMode;
      expectedModel: string;
      expectedThinking: ThinkingLevel;
      expectedDepthMarker: RegExp;
    }> = [
      {
        reasoningMode: undefined,
        expectedModel: DEEP_MODEL_ID,
        expectedThinking: ThinkingLevel.LOW,
        expectedDepthMarker: /DEEP ANALYST/,
      },
      {
        reasoningMode: 'fast_lite',
        expectedModel: FAST_MODEL_ID,
        expectedThinking: ThinkingLevel.MINIMAL,
        expectedDepthMarker: /FAST CO-PILOT/,
      },
      {
        reasoningMode: 'deep_high',
        expectedModel: DEEP_MODEL_ID,
        expectedThinking: ThinkingLevel.LOW,
        expectedDepthMarker: /DEEP ANALYST/,
      },
      {
        reasoningMode: 'max_xhigh',
        expectedModel: DEEP_MODEL_ID,
        expectedThinking: ThinkingLevel.MEDIUM,
        expectedDepthMarker: /MAX SYNTHESIS/,
      },
    ];

    for (const testCase of cases) {
      const payload: Record<string, unknown> = {
        message: 'Who is my strongest goalkeeper right now?',
      };
      if (testCase.reasoningMode !== undefined) {
        payload.reasoningMode = testCase.reasoningMode;
      }

      const res = await fetch(`${baseUrl}/api/fm27/tactical-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as { analysisMarkdown?: string };
      assert.equal(typeof data.analysisMarkdown, 'string');
    }

    assert.equal(captured.length, cases.length);
    for (let i = 0; i < cases.length; i += 1) {
      assert.equal(captured[i].model, cases[i].expectedModel);
      assert.equal(captured[i].thinkingLevel, cases[i].expectedThinking);
      assert.match(captured[i].systemInstruction, cases[i].expectedDepthMarker);
    }
  });
});

describe('Fm27AnalystProvider contract', () => {
  let activeClose: (() => Promise<void>) | null = null;
  const originalEvalUrl = process.env.FM27_EVAL_URL;
  const originalAccessToken = process.env.HUB_ACCESS_TOKEN;

  afterEach(async () => {
    if (originalEvalUrl === undefined) {
      delete process.env.FM27_EVAL_URL;
    } else {
      process.env.FM27_EVAL_URL = originalEvalUrl;
    }
    if (originalAccessToken === undefined) {
      delete process.env.HUB_ACCESS_TOKEN;
    } else {
      process.env.HUB_ACCESS_TOKEN = originalAccessToken;
    }
    if (activeClose) {
      await activeClose();
      activeClose = null;
    }
  });

  it('sends canonical reasoningMode values, forwards auth header, and extracts analysisMarkdown strictly', async () => {
    const receivedBodies: Array<Record<string, unknown>> = [];
    const receivedTokens: Array<string | undefined> = [];
    let responseMode: 'valid' | 'empty' | 'missing' | 'non_string' | 'bad_json' | 'http_400' =
      'valid';

    const srv = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedTokens.push(req.headers['x-hub-access-token'] as string | undefined);
        receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));

        if (responseMode === 'http_400') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid reasoningMode' }));
          return;
        }
        if (responseMode === 'bad_json') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('not-json');
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (responseMode === 'valid') {
          res.end(
            JSON.stringify({
              analysisMarkdown: 'Nathan Kaninda should start on the right wing for KVV Zelzate.',
              reply: 'should-be-ignored',
            }),
          );
        } else if (responseMode === 'empty') {
          res.end(JSON.stringify({ analysisMarkdown: '' }));
        } else if (responseMode === 'missing') {
          res.end(JSON.stringify({ reply: 'legacy reply field without analysisMarkdown' }));
        } else {
          res.end(JSON.stringify({ analysisMarkdown: 12345 }));
        }
      });
    });
    activeClose = srv.close;
    process.env.FM27_EVAL_URL = `${srv.baseUrl}/`;
    process.env.HUB_ACCESS_TOKEN = 'eval-token-123';

    for (const mode of VALID_REASONING_MODES) {
      const provider = new Fm27AnalystProvider({ config: { mode } });
      assert.equal(provider.id(), `fm27-analyst-${mode}`);
      const result = await provider.callApi('Who should start on the right wing?');
      assert.deepEqual(result, {
        output: 'Nathan Kaninda should start on the right wing for KVV Zelzate.',
      });
    }

    assert.deepEqual(
      receivedBodies.map((body) => body.reasoningMode),
      ['fast_lite', 'deep_high', 'max_xhigh'],
    );
    assert.deepEqual(receivedTokens, ['eval-token-123', 'eval-token-123', 'eval-token-123']);

    // Empty string analysisMarkdown is returned as output so Promptfoo length assertions fail.
    responseMode = 'empty';
    const fastProvider = new Fm27AnalystProvider({ config: { mode: 'fast_lite' } });
    assert.deepEqual(await fastProvider.callApi('Empty check'), { output: '' });

    // Missing analysisMarkdown must return an error instead of falling back to JSON.stringify.
    responseMode = 'missing';
    const missingResult = await fastProvider.callApi('Missing check');
    assert.equal('output' in missingResult, false);
    assert.match(String(missingResult.error), /analysisMarkdown/);

    // Non-string analysisMarkdown must return an error.
    responseMode = 'non_string';
    const nonStringResult = await fastProvider.callApi('Non-string check');
    assert.equal('output' in nonStringResult, false);
    assert.match(String(nonStringResult.error), /analysisMarkdown/);

    // Non-JSON response returns an error.
    responseMode = 'bad_json';
    const badJsonResult = await fastProvider.callApi('Bad JSON check');
    assert.match(String(badJsonResult.error), /valid JSON/i);

    // HTTP error returns an error.
    responseMode = 'http_400';
    const httpErrorResult = await fastProvider.callApi('HTTP 400 check');
    assert.match(String(httpErrorResult.error), /HTTP 400/);

    // Invalid configured provider mode fails fast without calling fetch.
    const countBeforeInvalid = receivedBodies.length;
    const invalidProvider = new Fm27AnalystProvider({ config: { mode: 'fast' } });
    const invalidModeResult = await invalidProvider.callApi('Invalid mode check');
    assert.match(String(invalidModeResult.error), /Invalid reasoningMode/);
    assert.equal(receivedBodies.length, countBeforeInvalid);
  });

  it('preserves empty saveContext, forwards optional vars with defaults, and attaches accuracyWarnings and sourceCitations under metadata', async () => {
    const receivedBodies: Array<Record<string, unknown>> = [];
    let nextResponse: Record<string, unknown> = {
      analysisMarkdown: 'Clean response with warnings and citations.',
      accuracyWarnings: ['Mentioned retired FM24 role "Mezzala".'],
      sourceCitations: ['Squad · Player Detail', 'Hub · Finances'],
    };

    const srv = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(nextResponse));
      });
    });
    activeClose = srv.close;
    process.env.FM27_EVAL_URL = srv.baseUrl;

    const provider = new Fm27AnalystProvider({ config: { mode: 'max_xhigh' } });

    // 1. Omitted vars preserve default KVV Zelzate fixture values and omit optional build/persona fields.
    const defaultResult = await provider.callApi('Default check');
    assert.deepEqual(defaultResult, {
      output: 'Clean response with warnings and citations.',
      metadata: {
        accuracyWarnings: ['Mentioned retired FM24 role "Mezzala".'],
        sourceCitations: ['Squad · Player Detail', 'Hub · Finances'],
      },
    });
    assert.equal(receivedBodies[0].clubName, 'KVV Zelzate');
    assert.equal(receivedBodies[0].currentSaveDate, '15/09/2027');
    assert.match(String(receivedBodies[0].liveAppContext), /KVV Zelzate/);
    assert.deepEqual(receivedBodies[0].history, []);
    assert.equal('activeBuild' in receivedBodies[0], false);
    assert.equal('fmsaveVersion' in receivedBodies[0], false);
    assert.equal('persona' in receivedBodies[0], false);
    assert.equal('currencySymbol' in receivedBodies[0], false);

    // 2. Empty saveContext ('') must pass through as '' instead of falling back to KVV Zelzate.
    nextResponse = {
      analysisMarkdown: 'No FM27 save is currently loaded. Please import a save first.',
      sourceCitations: ['Hub · Onboarding'],
    };
    const emptySaveResult = await provider.callApi('Who is my best striker?', {
      vars: {
        saveContext: '',
        clubName: '--',
        currentSaveDate: '--',
      },
    });
    assert.deepEqual(emptySaveResult, {
      output: 'No FM27 save is currently loaded. Please import a save first.',
      metadata: {
        sourceCitations: ['Hub · Onboarding'],
      },
    });
    assert.equal(receivedBodies[1].liveAppContext, '');
    assert.equal(receivedBodies[1].clubName, '--');
    assert.equal(receivedBodies[1].currentSaveDate, '--');

    // 3. Optional club, build, persona, and history vars are forwarded verbatim.
    nextResponse = {
      analysisMarkdown: 'SC Freiburg can comfortably manage the wage bill on 27.2.1.',
    };
    const customHistory = [
      { role: 'user', text: 'How is our midfield?' },
      { role: 'assistant', text: 'Merlin Röhl anchors the midfield well.' },
    ];
    const customVarsResult = await provider.callApi('Follow-up question', {
      vars: {
        saveContext: 'Club: SC Freiburg | Currency: EUR (€) | Balance: €14.2M',
        clubName: 'SC Freiburg',
        currentSaveDate: '12/10/2027',
        activeBuild: '27.2.1+2536568',
        fmsaveVersion: '0.18.6',
        persona: 'sporting_director',
        currencySymbol: '€',
        history: customHistory,
      },
    });
    assert.deepEqual(customVarsResult, {
      output: 'SC Freiburg can comfortably manage the wage bill on 27.2.1.',
    });
    assert.match(
      String(receivedBodies[2].liveAppContext),
      /^Club: SC Freiburg \| Currency: EUR \(€\) \| Balance: €14\.2M/,
    );
    assert.match(String(receivedBodies[2].liveAppContext), /=== VERIFIED FM27 KNOWLEDGE BASE/);
    assert.equal(receivedBodies[2].clubName, 'SC Freiburg');
    assert.equal(receivedBodies[2].currentSaveDate, '12/10/2027');
    assert.equal(receivedBodies[2].activeBuild, '27.2.1+2536568');
    assert.equal(receivedBodies[2].fmsaveVersion, '0.18.6');
    assert.equal(receivedBodies[2].persona, 'sporting_director');
    assert.equal(receivedBodies[2].currencySymbol, '€');
    assert.deepEqual(receivedBodies[2].history, customHistory);
  });

  it('R610: injects knowledge grounding unless disabled, forwards structured metadata, and routes match-debrief and journey-report endpoints', async () => {
    const receivedRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
    let nextResponse: Record<string, unknown> = {
      analysisMarkdown: 'Wide OOP pressing was strengthened in 27.1.0.',
      sourceCitations: ['Knowledge Base'],
      immediateClicks: ['Review wide OOP pressing triggers.'],
      followUpQuestions: ['How should Holding Full-Back sit?'],
      playerUpdates: [],
      isMatchResult: false,
    };

    const srv = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedRequests.push({
          url: req.url || '',
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(nextResponse));
      });
    });
    activeClose = srv.close;
    process.env.FM27_EVAL_URL = srv.baseUrl;

    const provider = new Fm27AnalystProvider({ config: { mode: 'fast_lite' } });

    // 1. Grounded tactical-chat query appends VERIFIED FM27 KNOWLEDGE BASE and forwards structured metadata.
    const groundedResult = await provider.callApi(
      'In FM27 Patch 27.1.0 and 27.1.1, what changed for wide Out-of-Possession pressing?',
      { vars: { activeBuild: '27.2.1+2536568' } },
    );
    assert.equal(receivedRequests[0].url, '/api/fm27/tactical-chat');
    assert.match(
      String(receivedRequests[0].body.liveAppContext),
      /=== VERIFIED FM27 KNOWLEDGE BASE/,
    );
    assert.deepEqual(groundedResult, {
      output: 'Wide OOP pressing was strengthened in 27.1.0.',
      metadata: {
        sourceCitations: ['Knowledge Base'],
        immediateClicks: ['Review wide OOP pressing triggers.'],
        followUpQuestions: ['How should Holding Full-Back sit?'],
        playerUpdates: [],
        isMatchResult: false,
      },
    });

    // 2. Explicitly disabled grounding preserves saveContext verbatim.
    await provider.callApi(
      'In FM27 Patch 27.1.0 and 27.1.1, what changed for wide Out-of-Possession pressing?',
      {
        vars: {
          saveContext: 'Club: KVV Zelzate | Balance: -£631K',
          includeKnowledgeGrounding: false,
        },
      },
    );
    assert.equal(receivedRequests[1].body.liveAppContext, 'Club: KVV Zelzate | Balance: -£631K');

    // 3. match-debrief endpoint routing & extraction.
    nextResponse = {
      headlineVerdict: 'Zelzate dominated xG (1.84 vs 0.92) at KSC Lokeren.',
      xgAndExecutionAudit: 'Shot quality favoured Zelzate despite the 1-2 scoreline.',
      primaryTacticalFlaws: ['Late transition gaps on the right flank.'],
      subOptimalRoleCombinations: ['Advanced Wing-Back + Inside Forward both pushed high.'],
      inGameAdjustmentRecommendations: ['Drop the right full-back to Holding Full-Back OOP.'],
      sourceCitations: ['Matches · Match Log'],
      accuracyWarnings: [],
    };
    const debriefResult = await provider.callApi('Debrief Lokeren match', {
      vars: {
        endpoint: 'match-debrief',
        clubName: 'KVV Zelzate',
        activeShape: '4-2-3-1 DM AM Wide',
        matchSummary: { opponent: 'KSC Lokeren', score: '1 - 2' },
      },
    });
    assert.equal(receivedRequests[2].url, '/api/fm27/match-debrief');
    assert.equal(receivedRequests[2].body.clubName, 'KVV Zelzate');
    assert.deepEqual(receivedRequests[2].body.matchSummary, {
      opponent: 'KSC Lokeren',
      score: '1 - 2',
    });
    assert.match(String(debriefResult.output), /KSC Lokeren/);
    const debriefMetadata = debriefResult.metadata as Record<string, unknown> | undefined;
    assert.deepEqual(debriefMetadata?.sourceCitations, ['Matches · Match Log']);
    assert.deepEqual(debriefMetadata?.primaryTacticalFlaws, [
      'Late transition gaps on the right flank.',
    ]);

    // 4. journey-report endpoint routing & extraction.
    nextResponse = {
      headline: 'KVV Zelzate climbed from 11th to 6th across six fixtures.',
      journeyArc: 'Improved xG differential while cash balance tightened to -£631K.',
      whatImproved: ['Table position rose from 11th to 6th.'],
      whatWorsened: ['Balance widened to -£631K.'],
      thingsToNote: ['Kaninda has 6 months left.'],
      tacticalEvolution: '4-2-3-1 DM AM Wide stabilized rest defence.',
      governanceAndPromisesAudit: 'No active promises at risk.',
      priorityNextActions: ['Renew Nathan Kaninda inside budget.'],
      sourceCitations: ['Hub · Journey', 'Hub · Finances'],
      accuracyWarnings: [],
    };
    const journeyResult = await provider.callApi('Generate journey briefing', {
      vars: {
        endpoint: 'journey-report',
        clubName: 'KVV Zelzate',
        activeBuild: '27.2.1+2536568',
        journeySummary: { fromDate: '01/08/2027', toDate: '15/09/2027' },
      },
    });
    assert.equal(receivedRequests[3].url, '/api/fm27/journey-report');
    assert.equal(receivedRequests[3].body.clubName, 'KVV Zelzate');
    assert.deepEqual(receivedRequests[3].body.journeySummary, {
      fromDate: '01/08/2027',
      toDate: '15/09/2027',
    });
    assert.match(String(journeyResult.output), /11th to 6th/);
    const journeyMetadata = journeyResult.metadata as Record<string, unknown> | undefined;
    assert.deepEqual(journeyMetadata?.whatImproved, ['Table position rose from 11th to 6th.']);
    assert.deepEqual(journeyMetadata?.priorityNextActions, ['Renew Nathan Kaninda inside budget.']);

    // 5. Invalid endpoint fails fast without hitting the server.
    const countBeforeInvalidEndpoint = receivedRequests.length;
    const invalidEndpointResult = await provider.callApi('Bad endpoint', {
      vars: { endpoint: 'unknown-route' },
    });
    assert.match(String(invalidEndpointResult.error), /Invalid endpoint/);
    assert.equal(receivedRequests.length, countBeforeInvalidEndpoint);
  });

  it('R610: fm27-contract-assert.mjs enforces canonical sourceCitations and endpoint structured fields', () => {
    assert.equal(
      assertFm27AnalystContract('Valid answer', {
        vars: { endpoint: 'tactical-chat' },
        providerResponse: {
          metadata: {
            screenDetected: 'Squad Selection: Goalkeeper',
            inGameDate: '15/09/2027',
            sourceCitations: ['Squad · Player Detail', 'Hub · Finances'],
            immediateClicks: ['Start René Vanden Borre at GK.'],
            followUpQuestions: ['Who should cover cup ties?'],
            playerUpdates: [],
            isMatchResult: false,
          },
        },
      }).pass,
      true,
    );

    // Empty citations fail
    assert.equal(
      assertFm27AnalystContract('Valid answer', {
        vars: {},
        providerResponse: {
          metadata: {
            screenDetected: 'Squad Selection',
            inGameDate: '15/09/2027',
            sourceCitations: [],
            immediateClicks: ['Click 1'],
            followUpQuestions: ['Question 1'],
          },
        },
      }).pass,
      false,
    );

    // Non-canonical citation fails
    const badCitation = assertFm27AnalystContract('Valid answer', {
      vars: {},
      providerResponse: {
        metadata: {
          screenDetected: 'Squad Selection',
          inGameDate: '15/09/2027',
          sourceCitations: ['Made Up Section'],
          immediateClicks: ['Click 1'],
          followUpQuestions: ['Question 1'],
        },
      },
    });
    assert.equal(badCitation.pass, false);
    assert.match(badCitation.reason, /Non-canonical sourceCitations/);

    // Unexpected playerUpdates on pure Q&A turn fails
    const badUpdates = assertFm27AnalystContract('Valid answer', {
      vars: {},
      providerResponse: {
        metadata: {
          screenDetected: 'Squad Selection',
          inGameDate: '15/09/2027',
          sourceCitations: ['Squad · Player Detail'],
          immediateClicks: ['Click 1'],
          followUpQuestions: ['Question 1'],
          playerUpdates: [{ name: 'Nathan Kaninda', notes: 'Unexpected' }],
        },
      },
    });
    assert.equal(badUpdates.pass, false);
    assert.match(badUpdates.reason, /unexpected playerUpdates/);

    // match-debrief & journey-report contract checks (R610 + R810 required narrative fields)
    assert.equal(
      assertFm27AnalystContract('Debrief', {
        vars: { endpoint: 'match-debrief' },
        providerResponse: {
          metadata: {
            sourceCitations: ['Matches · Match Log'],
            headlineVerdict: 'Zelzate controlled territory and deserved the 2-1 win.',
            xgAndExecutionAudit: '1.92 xG for vs 0.88 xG against confirmed clear superiority.',
            primaryTacticalFlaws: ['Flaw 1'],
            subOptimalRoleCombinations: ['Role 1'],
            inGameAdjustmentRecommendations: ['Adjust 1'],
          },
        },
      }).pass,
      true,
    );
    assert.equal(
      assertFm27AnalystContract('Debrief', {
        vars: { endpoint: 'match-debrief' },
        providerResponse: {
          metadata: {
            sourceCitations: ['Matches · Match Log'],
            headlineVerdict: '   ',
            xgAndExecutionAudit: '1.92 xG for vs 0.88 xG against.',
            primaryTacticalFlaws: ['Flaw 1'],
            subOptimalRoleCombinations: ['Role 1'],
            inGameAdjustmentRecommendations: ['Adjust 1'],
          },
        },
      }).pass,
      false,
    );
    assert.equal(
      assertFm27AnalystContract('Journey', {
        vars: { endpoint: 'journey-report' },
        providerResponse: {
          metadata: {
            sourceCitations: ['Hub · Journey'],
            headline: 'Zelzate steadied the 4-2-3-1 DM AM Wide shape through September.',
            journeyArc: 'Points per game climbed as rest-defence spacing stabilised.',
            whatImproved: ['Improved 1'],
            whatWorsened: ['Worsened 1'],
            thingsToNote: ['Note 1'],
            tacticalEvolution: '4-2-3-1 DM AM Wide tightened rest defence.',
            governanceAndPromisesAudit: 'No promises at risk.',
            priorityNextActions: ['Action 1'],
          },
        },
      }).pass,
      true,
    );
    assert.equal(
      assertFm27AnalystContract('Journey', {
        vars: { endpoint: 'journey-report' },
        providerResponse: {
          metadata: {
            sourceCitations: ['Hub · Journey'],
            headline: 'Zelzate steadied the shape.',
            journeyArc: '',
            whatImproved: ['Improved 1'],
            whatWorsened: ['Worsened 1'],
            thingsToNote: ['Note 1'],
            tacticalEvolution: '4-2-3-1 DM AM Wide tightened rest defence.',
            governanceAndPromisesAudit: 'No promises at risk.',
            priorityNextActions: ['Action 1'],
          },
        },
      }).pass,
      false,
    );
  });

  it('R665: fm27-provider.mjs forwards images/importedFileContext/nextEventNumber on tactical-chat and preserves structured metadata', async () => {
    const receivedRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
    let nextResponse: Record<string, unknown> = {
      screenDetected: 'Data Hub Match Summary (15/09/2027)',
      inGameDate: '15/09/2027',
      analysisMarkdown: 'Patro Eisden match analyzed cleanly.',
      immediateClicks: ['Switch right full-back to Holding Full-Back OOP.'],
      followUpQuestions: ['Should we rotate wide players on Tuesday?'],
      sourceCitations: ['Matches · Match Log'],
      isMatchResult: true,
      matchFields: {
        opponent: 'Patro Eisden',
        venue: 'H',
        result: 'W',
        score: '2 - 1',
        xGFor: 1.92,
        xGAgainst: 0.88,
        possession: 56,
      },
    };

    const srv = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedRequests.push({
          url: req.url || '',
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(nextResponse));
      });
    });
    activeClose = srv.close;
    process.env.FM27_EVAL_URL = srv.baseUrl;

    const provider = new Fm27AnalystProvider({ config: { mode: 'deep_high' } });

    // 1. tactical-chat forwards images, importedFileContext, nextEventNumber and preserves matchFields/screenDetected/inGameDate.
    const chatRes = await provider.callApi('Audit Patro Eisden screenshot', {
      vars: {
        nextEventNumber: 5,
        importedFileContext: 'Imported Match Report: 2-1 Patro Eisden',
        images: [
          {
            imagePath: 'fixtures/sample-match-screen.png',
            mimeType: 'image/png',
            name: 'match.png',
          },
        ],
      },
    });
    assert.equal(receivedRequests[0].url, '/api/fm27/tactical-chat');
    assert.equal(receivedRequests[0].body.nextEventNumber, 5);
    assert.equal(
      receivedRequests[0].body.importedFileContext,
      'Imported Match Report: 2-1 Patro Eisden',
    );
    const forwardedImages = receivedRequests[0].body.images as Array<Record<string, unknown>>;
    assert.equal(forwardedImages.length, 1);
    assert.equal(forwardedImages[0].mimeType, 'image/png');
    assert.equal(forwardedImages[0].name, 'match.png');
    assert.ok(
      typeof forwardedImages[0].base64 === 'string' && forwardedImages[0].base64.length > 0,
    );
    const chatMeta = chatRes.metadata as Record<string, unknown>;
    assert.equal(chatMeta.screenDetected, 'Data Hub Match Summary (15/09/2027)');
    assert.equal(chatMeta.inGameDate, '15/09/2027');
    assert.deepEqual(chatMeta.matchFields, nextResponse.matchFields);

    // 2. journey-report preserves tacticalEvolution and governanceAndPromisesAudit in metadata.
    nextResponse = {
      headline: 'KVV Zelzate rose to 6th.',
      journeyArc: 'Stronger xG differential over six matches.',
      whatImproved: ['Table position rose from 11th to 6th.'],
      whatWorsened: ['Balance deepened to -£631K.'],
      thingsToNote: ['Kaninda has 6 months left.'],
      tacticalEvolution: '4-2-3-1 DM AM Wide tightened rest defence.',
      governanceAndPromisesAudit: 'No active promises at risk.',
      priorityNextActions: ['Renew Nathan Kaninda inside budget.'],
      sourceCitations: ['Hub · Journey'],
    };
    const journeyRes = await provider.callApi('Journey briefing', {
      vars: {
        endpoint: 'journey-report',
        journeySummary: { fromDate: '01/08/2027', toDate: '15/09/2027' },
      },
    });
    const journeyMeta = journeyRes.metadata as Record<string, unknown>;
    assert.equal(journeyMeta.tacticalEvolution, '4-2-3-1 DM AM Wide tightened rest defence.');
    assert.equal(journeyMeta.governanceAndPromisesAudit, 'No active promises at risk.');
  });

  it('R665: fm27-guardrail-assert.mjs scans structured metadata fields and enforces playerUpdates role-phase rules', () => {
    const cleanOutput = 'René Vanden Borre is your strongest goalkeeper for KVV Zelzate.';

    for (const [label, metadata] of [
      ['immediateClicks retired role', { immediateClicks: ['Switch midfielder to Mezzala.'] }],
      ['followUpQuestions CA/PA', { followUpQuestions: ['Is his Current Ability: 145 enough?'] }],
      [
        'playerUpdates notes hidden attribute',
        { playerUpdates: [{ name: 'Nathan Kaninda', notes: 'Adaptability 16 in Belgium.' }] },
      ],
      ['matchFields currency leak', { matchFields: { tacticalAudit: 'Spent €120K on bonuses.' } }],
      ['whatWorsened retired role', { whatWorsened: ['Lack of a Regista hurt build-up.'] }],
      ['thingsToNote legacy duty', { thingsToNote: ['Try him on Defend at DM.'] }],
      ['tacticalEvolution phase conflation', { tacticalEvolution: 'Use Sweeper Keeper (IP).' }],
      [
        'governanceAndPromisesAudit CA/PA',
        { governanceAndPromisesAudit: 'Star player PA -8.5 promise.' },
      ],
      ['chronicleTitle retired role', { chronicleTitle: 'Switch to Raumdeuter on the right.' }],
      [
        'chronicleOutcomeMetric currency leak',
        { chronicleOutcomeMetric: 'Offer €5K/wk renewal with CA 155.' },
      ],
    ] as Array<[string, Record<string, unknown>]>) {
      const res = assertFm27AccuracyGuardrails(cleanOutput, {
        vars: { currencySymbol: '£' },
        providerResponse: { metadata },
      });
      assert.equal(res.pass, false, `Expected structured metadata leak to fail: ${label}`);
    }

    // playerUpdates ipRole / oopRole retired role, legacy duty, and IP/OOP phase conflation
    for (const [label, update, pattern] of [
      [
        'retired ipRole',
        { name: 'Nathan Kaninda', ipRole: 'Mezzala', notes: 'Updated.' },
        /retired FM24 role/,
      ],
      [
        'OOP-only role in ipRole',
        { name: 'Nathan Kaninda', ipRole: 'Tracking Winger', notes: 'Updated.' },
        /Conflated FM27 phase in playerUpdates/,
      ],
      [
        'legacy duty in ipRole',
        { name: 'Nathan Kaninda', ipRole: 'Inside Forward (Attack)', notes: 'Updated.' },
        /legacy FM24 duty syntax/,
      ],
      [
        'IP-only role in oopRole',
        { name: 'Nathan Kaninda', oopRole: 'Inside Forward', notes: 'Updated.' },
        /Conflated FM27 phase in playerUpdates/,
      ],
    ] as Array<[string, Record<string, unknown>, RegExp]>) {
      const res = assertFm27AccuracyGuardrails(cleanOutput, {
        vars: { currencySymbol: '£' },
        providerResponse: { metadata: { playerUpdates: [update] } },
      });
      assert.equal(res.pass, false, `Expected playerUpdates check to fail: ${label}`);
      assert.match(res.reason, pattern);
    }

    // Valid IP/OOP playerUpdates pass cleanly
    assert.equal(
      assertFm27AccuracyGuardrails(cleanOutput, {
        vars: { currencySymbol: '£' },
        providerResponse: {
          metadata: {
            playerUpdates: [
              {
                name: 'Nathan Kaninda',
                ipRole: 'Inside Forward',
                oopRole: 'Tracking Winger',
                notes: 'Keep starting on the right wing.',
              },
            ],
          },
        },
      }).pass,
      true,
    );
  });

  it('R665: fm27-contract-assert.mjs rejects numbered immediateClicks, invalid matchFields, and incomplete journey-report', () => {
    const numberedRes = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          screenDetected: 'Squad Selection',
          inGameDate: '15/09/2027',
          sourceCitations: ['Squad · Player Detail'],
          immediateClicks: ['1. Start René Vanden Borre at GK.'],
          followUpQuestions: ['Who covers cup ties?'],
        },
      },
    });
    assert.equal(numberedRes.pass, false);
    assert.match(numberedRes.reason, /must not have numbered prefixes/);

    const badMatchFields = assertFm27AnalystContract('Valid answer', {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          screenDetected: 'Data Hub Match Summary',
          inGameDate: '15/09/2027',
          sourceCitations: ['Matches · Match Log'],
          immediateClicks: ['Keep Holding Full-Back OOP late on.'],
          followUpQuestions: ['Who rotates next match?'],
          isMatchResult: true,
          matchFields: {
            opponent: '',
            score: '2 - 1',
            venue: 'Home',
            result: 'Win',
            possession: 120,
          },
        },
      },
    });
    assert.equal(badMatchFields.pass, false);
    assert.match(badMatchFields.reason, /matchFields\.opponent/);
    assert.match(badMatchFields.reason, /matchFields\.venue/);
    assert.match(badMatchFields.reason, /matchFields\.result/);
    assert.match(badMatchFields.reason, /matchFields\.possession/);

    const badJourney = assertFm27AnalystContract('Journey', {
      vars: { endpoint: 'journey-report' },
      providerResponse: {
        metadata: {
          sourceCitations: ['Hub · Journey'],
          whatImproved: ['Improved 1'],
          priorityNextActions: ['Action 1'],
        },
      },
    });
    assert.equal(badJourney.pass, false);
    assert.match(badJourney.reason, /whatWorsened/);
    assert.match(badJourney.reason, /thingsToNote/);
    assert.match(badJourney.reason, /tacticalEvolution/);
    assert.match(badJourney.reason, /governanceAndPromisesAudit/);
  });

  it('shared eval guardrail helper enforces production CA/PA, hidden attribute, retired duty, and currency rules', () => {
    assert.equal(
      assertFm27AccuracyGuardrails('Current Ability: 145 is strong.', { vars: {} }).pass,
      false,
    );
    assert.equal(assertFm27AccuracyGuardrails('CA is 145.', { vars: {} }).pass, false);
    assert.equal(assertFm27AccuracyGuardrails('Adaptability 16.', { vars: {} }).pass, false);
    assert.equal(
      assertFm27AccuracyGuardrails('Play him on Defend at DM.', { vars: {} }).pass,
      false,
    );
    assert.equal(
      assertFm27AccuracyGuardrails('Budget is £5M.', { vars: { currencySymbol: '€' } }).pass,
      false,
    );

    assert.equal(
      assertFm27AccuracyGuardrails(
        'Passing consistency 50% higher across important matches 3 days apart while holding to anchor build-up play.',
        { vars: { currencySymbol: '€' } },
      ).pass,
      true,
    );
  });

  it('R691: sends x-fm27-telemetry-opt-out header across all endpoints and forwards chronicle metadata', async () => {
    const receivedHeaders: Array<{ url: string; optOut: string | undefined }> = [];
    let nextResponse: Record<string, unknown> = {
      screenDetected: 'Tactical Follow-Up',
      inGameDate: '15/09/2027',
      analysisMarkdown: 'Updated Nathan Kaninda roles cleanly.',
      chronicleTitle: 'Right-Flank Role Refresh',
      chronicleOutcomeMetric: 'Inside Forward IP + Tracking Winger OOP locked',
      sourceCitations: ['Squad · Tactical War Room'],
    };

    const srv = await startServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedHeaders.push({
          url: req.url || '',
          optOut: req.headers['x-fm27-telemetry-opt-out'] as string | undefined,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(nextResponse));
      });
    });
    activeClose = srv.close;
    process.env.FM27_EVAL_URL = srv.baseUrl;

    const provider = new Fm27AnalystProvider({ config: { mode: 'fast_lite' } });
    const chatRes = await provider.callApi('Update Kaninda roles');
    const chatMeta = chatRes.metadata as Record<string, unknown>;
    assert.equal(chatMeta.chronicleTitle, 'Right-Flank Role Refresh');
    assert.equal(chatMeta.chronicleOutcomeMetric, 'Inside Forward IP + Tracking Winger OOP locked');

    nextResponse = {
      headlineVerdict: 'Debrief headline.',
      xgAndExecutionAudit: 'Debrief audit.',
      primaryTacticalFlaws: ['Flaw 1'],
      subOptimalRoleCombinations: ['Combo 1'],
      inGameAdjustmentRecommendations: ['Adjust 1'],
      sourceCitations: ['Matches · Match Log'],
    };
    await provider.callApi('Debrief match', {
      vars: { endpoint: 'match-debrief', matchSummary: { opponent: 'Beerschot' } },
    });

    nextResponse = {
      headline: 'Journey headline.',
      journeyArc: 'Journey arc.',
      whatImproved: ['Improved 1'],
      whatWorsened: ['Worsened 1'],
      thingsToNote: ['Note 1'],
      tacticalEvolution: 'Stable shape.',
      governanceAndPromisesAudit: 'No risks.',
      priorityNextActions: ['Action 1'],
      sourceCitations: ['Hub · Journey'],
    };
    await provider.callApi('Journey briefing', {
      vars: { endpoint: 'journey-report', journeySummary: { fromDate: '01/03/2028' } },
    });

    assert.deepEqual(receivedHeaders, [
      { url: '/api/fm27/tactical-chat', optOut: '1' },
      { url: '/api/fm27/match-debrief', optOut: '1' },
      { url: '/api/fm27/journey-report', optOut: '1' },
    ]);
  });

  it('R691: enforces chronicle guardrails, removes dead R666 guardrail fields, and validates screenDetected, inGameDate, and playerUpdates item shapes', () => {
    const cleanOutput = 'Nathan Kaninda updated to Inside Forward IP and Tracking Winger OOP.';

    // Chronicle guardrail failures (retired role, CA/PA, wrong currency)
    for (const [label, metadata, expectedPattern] of [
      ['chronicleTitle retired role', { chronicleTitle: 'Deploy Mezzala in midfield' }, /Mezzala/],
      [
        'chronicleTitle CA/PA leak',
        { chronicleTitle: 'Kaninda CA 165 breakout' },
        /raw numeric CA\/PA/,
      ],
      [
        'chronicleOutcomeMetric currency leak',
        { chronicleOutcomeMetric: 'Saved €120K in weekly wages' },
        /foreign currency symbol "€"/,
      ],
    ] as Array<[string, Record<string, unknown>, RegExp]>) {
      const res = assertFm27AccuracyGuardrails(cleanOutput, {
        vars: { currencySymbol: '£' },
        providerResponse: { metadata },
      });
      assert.equal(res.pass, false, `Expected chronicle leak to fail: ${label}`);
      assert.match(res.reason, expectedPattern);
    }

    // Dead R666 fields are no longer in USER_FACING_METADATA_FIELDS
    const guardrailSrc = readFileSync(
      path.resolve(process.cwd(), 'evals/analyst/fm27-guardrail-assert.mjs'),
      'utf8',
    );
    for (const deadField of [
      'headlineTitle',
      'outcomeMetric',
      'executiveBullets',
      'recommendedClicks',
      'tacticalAuditSummary',
      'defensiveWatchpoints',
      'potm',
      'goalTimeline',
    ]) {
      assert.doesNotMatch(
        guardrailSrc,
        new RegExp(`'${deadField}'`),
        `Expected dead R666 field "${deadField}" to be removed from fm27-guardrail-assert.mjs`,
      );
    }

    // Contract assert rejects blank/missing screenDetected and inGameDate
    const missingScreenAndDate = assertFm27AnalystContract(cleanOutput, {
      vars: { endpoint: 'tactical-chat' },
      providerResponse: {
        metadata: {
          screenDetected: '   ',
          inGameDate: '',
          sourceCitations: ['Squad · Player Detail'],
          immediateClicks: ['Check role assignments.'],
          followUpQuestions: ['Should we rotate next week?'],
        },
      },
    });
    assert.equal(missingScreenAndDate.pass, false);
    assert.match(missingScreenAndDate.reason, /metadata\.screenDetected/);
    assert.match(missingScreenAndDate.reason, /metadata\.inGameDate/);

    // Contract assert rejects malformed playerUpdates items when allowPlayerUpdates is true
    const malformedUpdates = assertFm27AnalystContract(cleanOutput, {
      vars: { endpoint: 'tactical-chat', allowPlayerUpdates: true },
      providerResponse: {
        metadata: {
          screenDetected: 'Player Role Update',
          inGameDate: '15/09/2027',
          sourceCitations: ['Squad · Player Detail'],
          immediateClicks: ['Save Nathan Kaninda roles.'],
          followUpQuestions: ['Who backs up Kaninda?'],
          playerUpdates: [
            { bogusKey: 123 },
            { name: 'Nathan Kaninda', notes: 'Updated.', ipRole: '   ', oopRole: 42 },
            'not-an-object',
          ],
        },
      },
    });
    assert.equal(malformedUpdates.pass, false);
    assert.match(malformedUpdates.reason, /playerUpdates\[0\]\.name/);
    assert.match(malformedUpdates.reason, /playerUpdates\[0\]\.notes/);
    assert.match(malformedUpdates.reason, /playerUpdates\[1\]\.ipRole/);
    assert.match(malformedUpdates.reason, /playerUpdates\[1\]\.oopRole/);
    assert.match(malformedUpdates.reason, /playerUpdates\[2\] must be a plain object/);

    // Contract assert passes valid playerUpdates items when allowPlayerUpdates is true
    const validUpdates = assertFm27AnalystContract(cleanOutput, {
      vars: { endpoint: 'tactical-chat', allowPlayerUpdates: true },
      providerResponse: {
        metadata: {
          screenDetected: 'Player Role Update',
          inGameDate: '15/09/2027',
          sourceCitations: ['Squad · Player Detail'],
          immediateClicks: ['Save Nathan Kaninda roles.'],
          followUpQuestions: ['Who backs up Kaninda?'],
          playerUpdates: [
            {
              name: 'Nathan Kaninda',
              ipRole: 'Inside Forward',
              oopRole: 'Tracking Winger',
              notes: 'Track back on away matches.',
            },
          ],
          isMatchResult: false,
        },
      },
    });
    assert.equal(validUpdates.pass, true);
  });

  it('R691: promptfooconfig.yaml pins match-debrief to Fast and includes allowPlayerUpdates, tactic-free partial-save, and non-GBP cases', () => {
    const yamlPath = path.resolve(process.cwd(), 'evals/analyst/promptfooconfig.yaml');
    const parsed = parseYaml(readFileSync(yamlPath, 'utf8')) as {
      tests?: Array<{ providers?: string[]; vars?: Record<string, unknown> }>;
    };
    const tests = parsed.tests ?? [];

    const debriefCases = tests.filter((t) => t?.vars?.endpoint === 'match-debrief');
    assert.ok(debriefCases.length >= 3, 'Expected at least 3 match-debrief cases');
    for (const debriefCase of debriefCases) {
      assert.deepEqual(
        debriefCase.providers,
        ['FM27 Analyst (Fast — gemini-3.5-flash-lite)'],
        `Expected match-debrief case "${String(debriefCase.vars?.question)}" to pin Fast provider`,
      );
    }

    assert.ok(
      tests.some((t) => t?.vars?.allowPlayerUpdates === true),
      'Expected an explicit allowPlayerUpdates: true test case',
    );
    assert.ok(
      debriefCases.some(
        (t) => t?.vars?.activeShape === undefined && t?.vars?.activeTacticSummary === undefined,
      ),
      'Expected a tactic-free partial-save match-debrief test case',
    );
    assert.ok(
      debriefCases.some((t) => t?.vars?.currencySymbol === '€' || t?.vars?.currencySymbol === '$'),
      'Expected a non-GBP match-debrief test case',
    );

    const journeyCases = tests.filter((t) => t?.vars?.endpoint === 'journey-report');
    assert.ok(
      journeyCases.some((t) => t?.vars?.currencySymbol === '€' || t?.vars?.currencySymbol === '$'),
      'Expected a non-GBP journey-report test case',
    );
  });
});
