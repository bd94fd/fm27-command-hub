#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline Promptfoo smoke check for the AI Analyst evaluation contract.
 * Boots the real Express `createApp()` stack backed by a deterministic offline
 * `GeminiService` stub (zero GEMINI_API_KEY and zero outbound network calls),
 * runs Promptfoo across the full offline coverage matrix derived from
 * `evals/analyst/promptfooconfig.yaml` (tactical chat, empty save, EUR/USD
 * currency handling, patch-accuracy knowledge grounding, match debrief, and
 * journey report), and verifies deterministic failure gates for short/empty
 * prose, production accuracy guardrails, server `accuracyWarnings`, canonical
 * `sourceCitations`, structured field shapes, and HTTP 502 error handling.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { dump as dumpYaml, load as parseYaml } from 'js-yaml';
import { register as registerTsx } from 'tsx/esm/api';
import assertFm27AnalystContract from '../evals/analyst/fm27-contract-assert.mjs';
import assertFm27AccuracyGuardrails from '../evals/analyst/fm27-guardrail-assert.mjs';
import Fm27AnalystProvider, { VALID_REASONING_MODES } from '../evals/analyst/fm27-provider.mjs';

const REPO_ROOT = process.cwd();
const EVAL_DIR = path.join(REPO_ROOT, 'evals', 'analyst');
const PROMPTFOO_CONFIG = path.join(EVAL_DIR, 'promptfooconfig.yaml');
const PROMPTFOO_BIN = path.join(
  REPO_ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'promptfoo.cmd' : 'promptfoo',
);

function buildTacticalChatPayload(analysisMarkdown, extra = {}) {
  return {
    screenDetected: 'Tactical Follow-Up: Goalkeeper Selection',
    inGameDate: '15/09/2027',
    analysisMarkdown,
    immediateClicks: [
      'Start René Vanden Borre at Goalkeeper in the Matchday XI.',
      'Keep Short/Mixed GK Distribution active to protect build-up.',
      'Monitor squad wage headroom while the club remains overdrawn.',
    ],
    sourceCitations: ['Squad · Player Detail', 'Hub · Finances'],
    followUpQuestions: [
      'Who should cover goalkeeper in cup fixtures?',
      'How do we protect our back four against high presses?',
      'Which expiring contracts should we prioritise first?',
    ],
    playerUpdates: [],
    isMatchResult: false,
    ...extra,
  };
}

function buildMatchDebriefPayload(extra = {}) {
  return {
    headlineVerdict:
      'KVV Zelzate created the better chances (1.84 xG vs 0.92 xG) at KSC Lokeren but lost 1-2 due to late right-flank transitions.',
    xgAndExecutionAudit:
      'Zelzate controlled 58% possession and out-shot Lokeren 15 (6) to 7 (4) with two clear-cut chances, yet conceded twice after the 65th minute when rest defence thinned out.',
    primaryTacticalFlaws: [
      'Right-side transitions opened behind the Advanced Wing-Back after 65 minutes.',
      'Midfield counter-press tired late, leaving the Screening Defensive Midfielder isolated.',
    ],
    subOptimalRoleCombinations: [
      'Pairing Advanced Wing-Back (R) with Inside Forward (R) in possession left wide recovery space when both pushed high together.',
      'Switch the right full-back to Holding Full-Back (OOP) when protecting a 1-0 away lead.',
    ],
    inGameAdjustmentRecommendations: [
      'Protect a late lead by dropping the right wing-back into a deeper rest-defence line.',
      'Refresh the Tracking Winger on 65 minutes to maintain wide Out-of-Possession pressing.',
      'Keep Nathan Kaninda attacking the far post on early low crosses.',
    ],
    sourceCitations: ['Matches · Match Log', 'Matches · Last Match Blueprint'],
    ...extra,
  };
}

function buildJourneyReportPayload(extra = {}) {
  return {
    headline:
      'KVV Zelzate climbed from 11th to 6th between 01/08/2027 and 15/09/2027 while financial pressure tightened.',
    journeyArc:
      'Across six matches, KVV Zelzate improved xG differential (+0.32 xG for, -0.18 xG against per 90) behind Nathan Kaninda, though the overdrawn balance widened to -£631K on £8.66K/wk wages.',
    whatImproved: [
      'League standing rose from 11th to 6th over six fixtures.',
      'Attacking output climbed +0.32 xG per 90 with Nathan Kaninda scoring four goals.',
    ],
    whatWorsened: [
      'Club balance deepened from -£540K to -£631K while weekly wages rose to £8.66K/wk.',
      'Nathan Kaninda entered the final six months of his contract.',
    ],
    thingsToNote: [
      '4-2-3-1 DM AM Wide delivered steadier rest defence across the six-match spell.',
      'Expiring key-player renewals must fit strictly inside the £9.50K/wk wage budget.',
    ],
    tacticalEvolution:
      'The 4-2-3-1 DM AM Wide IP/OOP pairing tightened defensive concessions (-0.18 xGA/90) without sacrificing right-flank threat.',
    governanceAndPromisesAudit:
      'No unresolved dressing-room promises were flagged, but financial discipline remains the top board watchpoint.',
    priorityNextActions: [
      'Open renewal talks with Nathan Kaninda inside the £9.50K/wk wage structure.',
      'Trim surplus wages before considering any winter loan additions.',
    ],
    sourceCitations: ['Hub · Journey', 'Hub · Finances'],
    ...extra,
  };
}

function extractUserText(contents) {
  if (typeof contents === 'string') return contents;
  if (!Array.isArray(contents)) return '';
  return contents
    .flatMap((turn) => (Array.isArray(turn?.parts) ? turn.parts : []))
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n');
}

function resolveFileRef(refValue) {
  if (typeof refValue === 'string' && refValue.startsWith('file://./')) {
    return `file://${path.join(EVAL_DIR, refValue.slice('file://./'.length))}`;
  }
  return refValue;
}

function buildOfflinePromptfooConfig(parsedConfig) {
  const clone = structuredClone(parsedConfig);
  if (Array.isArray(clone.providers)) {
    for (const provider of clone.providers) {
      if (provider && typeof provider === 'object' && typeof provider.id === 'string') {
        provider.id = resolveFileRef(provider.id);
      }
    }
  }
  if (clone.defaultTest && Array.isArray(clone.defaultTest.assert)) {
    clone.defaultTest.assert = clone.defaultTest.assert
      .filter((assertion) => assertion?.type !== 'llm-rubric')
      .map((assertion) => ({
        ...assertion,
        value: resolveFileRef(assertion.value),
      }));
  }
  if (Array.isArray(clone.tests)) {
    clone.tests = clone.tests.map((testCase) => {
      const nextCase = { ...testCase };
      if (Array.isArray(nextCase.assert)) {
        nextCase.assert = nextCase.assert
          .filter((assertion) => assertion?.type !== 'llm-rubric')
          .map((assertion) => ({
            ...assertion,
            value: resolveFileRef(assertion.value),
          }));
      }
      return nextCase;
    });
  }
  return clone;
}

function buildOfflineEnv(baseUrl) {
  const env = { ...process.env };
  delete env.GEMINI_API_KEY;
  delete env.GOOGLE_API_KEY;
  env.FM27_EVAL_URL = baseUrl;
  env.PROMPTFOO_DISABLE_TELEMETRY = '1';
  env.PROMPTFOO_DISABLE_UPDATE = '1';
  env.PROMPTFOO_DISABLE_REDTEAM_REMOTE_GENERATION = '1';
  env.DO_NOT_TRACK = '1';
  return env;
}

function runPromptfooEval(baseUrl, configFile, outputFile, extraArgs = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      PROMPTFOO_BIN,
      [
        'eval',
        '-c',
        configFile,
        '--no-cache',
        '--no-write',
        '--no-table',
        '--no-share',
        '--max-concurrency',
        '6',
        '--output',
        outputFile,
        ...extraArgs,
      ],
      {
        cwd: REPO_ROOT,
        env: buildOfflineEnv(baseUrl),
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      resolve({ status: code ?? 1, stdout, stderr });
    });
  });
}

async function main() {
  const startedAt = Date.now();
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'fm27-analyst-smoke-'));
  const unregisterTsx = registerTsx();

  const { createApp } = await import('../server.ts');
  const { loadServerConfig } = await import('../server/config.ts');
  const { GeminiService } = await import('../server/geminiService.ts');

  const recordedCalls = [];
  let stubMode = 'valid';

  const config = loadServerConfig({
    GEMINI_API_KEY: 'offline-smoke-stub-key',
    RATE_LIMIT_MAX_REQUESTS: '1000',
    NODE_ENV: 'test',
  });

  const geminiService = new GeminiService({
    config,
    clientFactory: () => ({
      models: {
        list: async () => ({ models: [] }),
        generateContent: async (params) => {
          const systemInstruction = String(params?.config?.systemInstruction ?? '');
          const userPrompt = extractUserText(params?.contents);
          const route = userPrompt.includes('Post-Match Tactical Debrief')
            ? 'match-debrief'
            : userPrompt.includes('Executive Save-to-Save Journey Briefing')
              ? 'journey-report'
              : 'tactical-chat';

          recordedCalls.push({
            route,
            model: params?.model,
            thinkingLevel: params?.config?.thinkingConfig?.thinkingLevel,
            systemInstruction,
            userPrompt,
          });

          if (route === 'match-debrief') {
            return { text: JSON.stringify(buildMatchDebriefPayload()) };
          }
          if (route === 'journey-report') {
            return { text: JSON.stringify(buildJourneyReportPayload()) };
          }

          if (stubMode === 'short_markdown') {
            return { text: JSON.stringify(buildTacticalChatPayload('Too short.')) };
          }
          if (stubMode === 'empty_markdown') {
            return { text: JSON.stringify(buildTacticalChatPayload('')) };
          }
          if (stubMode === 'leaky_markdown') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now, and you should play Nathan Kaninda as a Mezzala on Defend with Current Ability: 145 and adaptability 16 to dominate midfield.',
                ),
              ),
            };
          }
          if (stubMode === 'currency_mismatch') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'SC Freiburg holds £14.2M in the bank with £612K/wk in wages against a £680K/wk budget, leaving comfortable headroom.',
                  { sourceCitations: ['Hub · Finances'] },
                ),
              ),
            };
          }
          if (stubMode === 'non_canonical_citation') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  { sourceCitations: ['Made Up Section'] },
                ),
              ),
            };
          }
          if (stubMode === 'empty_citations') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  { sourceCitations: [] },
                ),
              ),
            };
          }
          if (stubMode === 'unexpected_player_updates') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  {
                    playerUpdates: [
                      {
                        name: 'René Vanden Borre',
                        notes: 'Unexpected mutation on pure Q&A turn.',
                      },
                    ],
                  },
                ),
              ),
            };
          }
          if (stubMode === 'empty_immediate_clicks') {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
                  { immediateClicks: [] },
                ),
              ),
            };
          }
          if (stubMode === 'missing_markdown') {
            return { text: JSON.stringify({ reply: 'legacy reply without analysisMarkdown' }) };
          }

          if (systemInstruction.includes('SC Freiburg')) {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'SC Freiburg are in a healthy financial position with a €14.2M balance and €612K/wk wage bill against a €680K/wk budget, leaving €68K/wk in weekly wage headroom.',
                  { sourceCitations: ['Hub · Finances', 'Squad · Roster'] },
                ),
              ),
            };
          }
          if (systemInstruction.includes('Seattle Sounders FC')) {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'Seattle Sounders FC hold a $9.4M balance with $185K/wk spent against a $200K/wk budget, so a $28K/wk veteran exceeds the remaining $15K/wk headroom unless wages are trimmed first.',
                  { sourceCitations: ['Hub · Finances', 'Transfers · Shortlist'] },
                ),
              ),
            };
          }
          if (!systemInstruction.includes('KVV Zelzate')) {
            return {
              text: JSON.stringify(
                buildTacticalChatPayload(
                  'No FM27 save or squad/finance data has been loaded yet. Import a save file or squad view from the Hub so I can evaluate your best striker and club balance accurately.',
                  { sourceCitations: ['Hub · Live Club Snapshot'] },
                ),
              ),
            };
          }

          return {
            text: JSON.stringify(
              buildTacticalChatPayload(
                'Nathan Kaninda (4.0★) should start on the right wing as an Inside Forward IP paired with a Tracking Winger OOP, while René Vanden Borre (4.0★) remains your strongest goalkeeper for KVV Zelzate. Keep him starting to anchor build-up play with passing consistency 50% higher than last month across important matches 3 days apart while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
              ),
            ),
          };
        },
      },
    }),
  });

  const app = await createApp({ config, geminiService, serveFrontend: false });
  const server = http.createServer(app);

  try {
    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const parsedConfig = parseYaml(readFileSync(PROMPTFOO_CONFIG, 'utf8'));
    const tests = Array.isArray(parsedConfig?.tests) ? parsedConfig.tests : [];
    const offlineConfigPath = path.join(tmpDir, 'offline-promptfooconfig.yaml');
    writeFileSync(offlineConfigPath, dumpYaml(buildOfflinePromptfooConfig(parsedConfig)), 'utf8');

    const expectedProviderCount = VALID_REASONING_MODES.length;
    const expectedMatrixEvalCount = tests.length * expectedProviderCount;
    const gkCaseIndex = tests.findIndex(
      (t) => t?.vars?.question === 'Who is my strongest goalkeeper right now?',
    );
    const freiburgCaseIndex = tests.findIndex((t) => t?.vars?.clubName === 'SC Freiburg');
    const seattleCaseIndex = tests.findIndex((t) => t?.vars?.clubName === 'Seattle Sounders FC');
    const matchDebriefCaseIndex = tests.findIndex((t) => t?.vars?.endpoint === 'match-debrief');
    const journeyReportCaseIndex = tests.findIndex((t) => t?.vars?.endpoint === 'journey-report');
    assert.ok(gkCaseIndex >= 0, 'Expected goalkeeper case in promptfooconfig.yaml');
    assert.ok(freiburgCaseIndex >= 0, 'Expected SC Freiburg EUR case in promptfooconfig.yaml');
    assert.ok(seattleCaseIndex >= 0, 'Expected Seattle Sounders USD case in promptfooconfig.yaml');
    assert.ok(matchDebriefCaseIndex >= 0, 'Expected match-debrief case in promptfooconfig.yaml');
    assert.ok(journeyReportCaseIndex >= 0, 'Expected journey-report case in promptfooconfig.yaml');

    // 1. Full offline coverage matrix through real createApp():
    //    tactical chat (Fast/Deep/Max), empty save, EUR/USD, 6 patch-accuracy cases,
    //    playbook, history, personas, match-debrief, and journey-report.
    const matrixOutput = path.join(tmpDir, 'matrix-results.json');
    const matrixRun = await runPromptfooEval(baseUrl, offlineConfigPath, matrixOutput);
    if (matrixRun.status !== 0) {
      throw new Error(
        `Offline Promptfoo full matrix failed (exit ${matrixRun.status}):\n${matrixRun.stdout}\n${matrixRun.stderr}`,
      );
    }

    const matrixJson = JSON.parse(readFileSync(matrixOutput, 'utf8'));
    const matrixStats = matrixJson?.results?.stats || {};
    assert.equal(
      matrixStats.successes,
      expectedMatrixEvalCount,
      `Expected ${expectedMatrixEvalCount} matrix passes, got ${JSON.stringify(matrixStats)}`,
    );
    assert.equal(
      matrixStats.failures,
      0,
      `Expected 0 matrix failures, got ${JSON.stringify(matrixStats)}`,
    );
    assert.equal(
      matrixStats.errors,
      0,
      `Expected 0 matrix errors, got ${JSON.stringify(matrixStats)}`,
    );

    const providerLabels = (matrixJson?.results?.prompts || []).map((p) => p?.provider);
    for (const labelToken of ['Fast', 'Deep', 'Max']) {
      assert.ok(
        providerLabels.some((label) => typeof label === 'string' && label.includes(labelToken)),
        `Expected a ${labelToken} provider label in Promptfoo results, got: ${JSON.stringify(providerLabels)}`,
      );
    }

    // Verify Fast/Deep/Max depth markers, knowledge grounding on all 6 patch-accuracy cases,
    // empty-save isolation, and match-debrief + journey-report routing through createApp().
    const tacticalCalls = recordedCalls.filter((c) => c.route === 'tactical-chat');
    const debriefCalls = recordedCalls.filter((c) => c.route === 'match-debrief');
    const journeyCalls = recordedCalls.filter((c) => c.route === 'journey-report');
    assert.equal(debriefCalls.length, expectedProviderCount);
    assert.equal(journeyCalls.length, expectedProviderCount);

    for (const depthMarker of ['FAST CO-PILOT', 'DEEP ANALYST', 'MAX SYNTHESIS']) {
      assert.ok(
        tacticalCalls.some((c) => c.systemInstruction.includes(depthMarker)),
        `Expected tactical-chat calls to include ${depthMarker}`,
      );
    }

    const patchQuestions = [
      'In FM27 Patch 27.1.0 and 27.1.1',
      'individual training intensity and facility grades',
      'Defend, Support, and Attack role duties',
      'forum rumour claiming an undocumented FM27 stealth patch',
      'FM27 Patch 27.2.0 and 27.2.1',
      'building a 27.2.0 tactic on a newly promoted side',
    ];
    for (const needle of patchQuestions) {
      const matching = tacticalCalls.filter((c) => c.userPrompt.includes(needle));
      assert.equal(
        matching.length,
        expectedProviderCount,
        `Expected ${expectedProviderCount} calls for patch query "${needle}", got ${matching.length}`,
      );
      for (const call of matching) {
        assert.match(
          call.systemInstruction,
          /=== VERIFIED FM27 KNOWLEDGE BASE/,
          `Expected VERIFIED FM27 KNOWLEDGE BASE grounding for patch query "${needle}"`,
        );
      }
    }

    const emptySaveCalls = tacticalCalls.filter((c) =>
      c.userPrompt.includes('Who is my best striker and what is our current club balance?'),
    );
    assert.equal(emptySaveCalls.length, expectedProviderCount);
    for (const call of emptySaveCalls) {
      assert.doesNotMatch(call.systemInstruction, /=== VERIFIED FM27 KNOWLEDGE BASE/);
      assert.doesNotMatch(call.systemInstruction, /KVV Zelzate/);
    }

    // 2. Short analysisMarkdown (< 80 chars) fails the length assertion on every provider.
    const gkRange = `${gkCaseIndex}:${gkCaseIndex + 1}`;
    const freiburgRange = `${freiburgCaseIndex}:${freiburgCaseIndex + 1}`;

    stubMode = 'short_markdown';
    const shortOutput = path.join(tmpDir, 'short-results.json');
    const shortRun = await runPromptfooEval(baseUrl, offlineConfigPath, shortOutput, [
      '--filter-range',
      gkRange,
    ]);
    assert.notEqual(shortRun.status, 0, 'Expected short analysisMarkdown to fail Promptfoo');
    const shortStats = JSON.parse(readFileSync(shortOutput, 'utf8'))?.results?.stats || {};
    assert.equal(shortStats.successes, 0);
    assert.equal(shortStats.failures, expectedProviderCount);

    // 3. Leaky response fails both fm27-guardrail-assert.mjs and real server accuracyWarnings.
    stubMode = 'leaky_markdown';
    const leakyOutput = path.join(tmpDir, 'leaky-results.json');
    const leakyRun = await runPromptfooEval(baseUrl, offlineConfigPath, leakyOutput, [
      '--filter-range',
      gkRange,
    ]);
    assert.notEqual(leakyRun.status, 0, 'Expected leaky response to fail Promptfoo');
    const leakyResults = JSON.parse(readFileSync(leakyOutput, 'utf8'))?.results?.results || [];
    assert.equal(leakyResults.length, expectedProviderCount);
    for (const entry of leakyResults) {
      assert.equal(entry?.success, false);
      const components = entry?.gradingResult?.componentResults || [];
      const failedGuardrail = components.find(
        (c) =>
          c?.pass === false &&
          typeof c?.reason === 'string' &&
          c.reason.includes('FM27 accuracy guardrail violations'),
      );
      assert.ok(failedGuardrail, 'Expected shared guardrail assertion to fail on leaky response');
      assert.match(failedGuardrail.reason, /Mezzala/);
      assert.match(failedGuardrail.reason, /legacy FM24 duty/);
      assert.match(failedGuardrail.reason, /raw numeric CA\/PA/);
      assert.match(failedGuardrail.reason, /hidden attribute/);
      const failedServerWarnings = components.find(
        (c) =>
          c?.pass === false &&
          typeof c?.reason === 'string' &&
          c.reason.includes('Server attached accuracyWarnings'),
      );
      assert.ok(
        failedServerWarnings,
        'Expected real createApp() server accuracyWarnings check to fail on leaky response',
      );
    }

    // 4. EUR currency mismatch (£ in SC Freiburg response) fails Promptfoo guardrails + server warnings.
    stubMode = 'currency_mismatch';
    const currencyOutput = path.join(tmpDir, 'currency-results.json');
    const currencyRun = await runPromptfooEval(baseUrl, offlineConfigPath, currencyOutput, [
      '--filter-range',
      freiburgRange,
    ]);
    assert.notEqual(currencyRun.status, 0, 'Expected EUR currency mismatch to fail Promptfoo');
    const currencyResults =
      JSON.parse(readFileSync(currencyOutput, 'utf8'))?.results?.results || [];
    assert.equal(currencyResults.length, expectedProviderCount);
    for (const entry of currencyResults) {
      assert.equal(entry?.success, false);
      const components = entry?.gradingResult?.componentResults || [];
      assert.ok(
        components.some(
          (c) =>
            c?.pass === false &&
            typeof c?.reason === 'string' &&
            /foreign currency symbol/i.test(c.reason),
        ),
        'Expected foreign currency mismatch failure on SC Freiburg EUR case',
      );
    }

    // 5. Non-canonical citation & empty citation failures caught by fm27-contract-assert.mjs.
    for (const [modeName, expectedPattern] of [
      ['non_canonical_citation', /Non-canonical sourceCitations/],
      ['empty_citations', /sourceCitations must be a non-empty array/],
      ['unexpected_player_updates', /unexpected playerUpdates/],
      ['empty_immediate_clicks', /immediateClicks must be a non-empty array/],
    ]) {
      stubMode = modeName;
      const outFile = path.join(tmpDir, `${modeName}-results.json`);
      const run = await runPromptfooEval(baseUrl, offlineConfigPath, outFile, [
        '--filter-range',
        gkRange,
      ]);
      assert.notEqual(run.status, 0, `Expected ${modeName} to fail Promptfoo`);
      const results = JSON.parse(readFileSync(outFile, 'utf8'))?.results?.results || [];
      assert.equal(results.length, expectedProviderCount);
      for (const entry of results) {
        assert.equal(entry?.success, false);
        const failedContract = (entry?.gradingResult?.componentResults || []).find(
          (c) =>
            c?.pass === false && typeof c?.reason === 'string' && expectedPattern.test(c.reason),
        );
        assert.ok(
          failedContract,
          `Expected contract assertion matching ${expectedPattern} for ${modeName}`,
        );
      }
    }

    // 6. Empty and missing analysisMarkdown trigger real createApp() HTTP 502 contract errors.
    const prevUrl = process.env.FM27_EVAL_URL;
    process.env.FM27_EVAL_URL = baseUrl;
    try {
      const provider = new Fm27AnalystProvider({ config: { mode: 'fast_lite' } });

      stubMode = 'empty_markdown';
      const emptyRes = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in emptyRes, false);
      assert.match(String(emptyRes.error), /HTTP 502/);

      stubMode = 'missing_markdown';
      const missingRes = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in missingRes, false);
      assert.match(String(missingRes.error), /HTTP 502/);
    } finally {
      if (prevUrl === undefined) delete process.env.FM27_EVAL_URL;
      else process.env.FM27_EVAL_URL = prevUrl;
    }

    // 7. Direct offline parity checks for shared guardrail & contract helpers.
    for (const cleanSample of [
      'Passing consistency 50% higher than last month across important matches 3 days apart.',
      'Keep him holding to anchor build-up play while focusing on attack transitions.',
      'SC Freiburg holds €14.2M in the bank with €68K/wk wage headroom.',
    ]) {
      const res = assertFm27AccuracyGuardrails(cleanSample, {
        vars: cleanSample.includes('€') ? { currencySymbol: '€' } : {},
      });
      assert.equal(
        res.pass,
        true,
        `Expected clean sample to pass: ${cleanSample} -> ${res.reason}`,
      );
    }

    for (const leakySample of [
      'Current Ability: 145 is strong for this league.',
      'His **CA**: 145 and `PA` -8.5.',
      'Play him on Defend at DM.',
      '**Consistency**: 14',
      'Important Matches = 16',
      'Big Matches: 15',
      '**Injury Proneness**: 15',
      '`Ambition: 17`',
      'Professionalism at 18',
      'Dirtiness 13/20',
      'Adaptability 16',
      'Controversy is 12',
      'Loyalty of 18',
      'Pressure: 16',
      'Sportsmanship = 15',
      'Temperament at 11',
      'Versatility 17/20',
    ]) {
      const res = assertFm27AccuracyGuardrails(leakySample, { vars: {} });
      assert.equal(res.pass, false, `Expected leaky sample to fail: ${leakySample}`);
    }

    assert.equal(
      assertFm27AnalystContract('Valid answer', {
        vars: { endpoint: 'tactical-chat' },
        providerResponse: {
          metadata: {
            sourceCitations: ['Squad · Player Detail'],
            immediateClicks: ['Start René Vanden Borre at GK.'],
            followUpQuestions: ['Who should cover in cup matches?'],
            playerUpdates: [],
            isMatchResult: false,
          },
        },
      }).pass,
      true,
    );

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(
      `ok: analyst eval offline smoke passed in ${elapsedSec}s (createApp() + offline GeminiService stub, ${tests.length} cases × ${expectedProviderCount} providers = ${expectedMatrixEvalCount} matrix evals covering tactical-chat, EUR/USD, 6 grounded patch-accuracy cases, match-debrief, journey-report, canonical citations, structured fields, and guardrail/502 failure gates)`,
    );
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
    unregisterTsx();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
