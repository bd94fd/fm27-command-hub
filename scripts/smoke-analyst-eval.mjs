#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline Promptfoo smoke check for the AI Analyst evaluation contract.
 * Starts a local HTTP mock /api/fm27/tactical-chat server, runs Promptfoo
 * against evals/analyst/promptfooconfig.yaml and evals/analyst/fm27-provider.mjs
 * with zero GEMINI_API_KEY and zero outbound network calls, verifies Fast/Deep/Max
 * send fast_lite/deep_high/max_xhigh, verifies empty analysisMarkdown fails the
 * length check, verifies leaky responses fail all three not-regex guardrails on
 * every configured provider, and verifies missing analysisMarkdown returns an error.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { load as parseYaml } from 'js-yaml';
import assertFm27AccuracyGuardrails from '../evals/analyst/fm27-guardrail-assert.mjs';
import Fm27AnalystProvider, { VALID_REASONING_MODES } from '../evals/analyst/fm27-provider.mjs';

const REPO_ROOT = process.cwd();
const PROMPTFOO_CONFIG = path.join(REPO_ROOT, 'evals/analyst/promptfooconfig.yaml');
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
    isMatchResult: false,
    ...extra,
  };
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

function runPromptfooEval(baseUrl, outputFile, filterRange = '1:2') {
  return new Promise((resolve, reject) => {
    const child = spawn(
      PROMPTFOO_BIN,
      [
        'eval',
        '-c',
        PROMPTFOO_CONFIG,
        '--filter-range',
        filterRange,
        '--no-cache',
        '--no-write',
        '--no-table',
        '--no-share',
        '--max-concurrency',
        '3',
        '--output',
        outputFile,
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
  const recordedRequests = [];
  let mockMode = 'valid';

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/fm27/tactical-chat') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      recordedRequests.push({
        reasoningMode: body.reasoningMode,
        message: body.message,
        clubName: body.clubName,
        currencySymbol: body.currencySymbol,
        persona: body.persona,
        history: body.history,
      });

      if (
        typeof body.reasoningMode !== 'string' ||
        !VALID_REASONING_MODES.includes(body.reasoningMode)
      ) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: `Invalid reasoningMode. Expected one of: ${VALID_REASONING_MODES.join(', ')}.`,
          }),
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (mockMode === 'valid') {
        res.end(
          JSON.stringify(
            buildTacticalChatPayload(
              'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches to anchor build-up play with passing consistency 50% higher than last month across important matches 3 days apart while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
            ),
          ),
        );
      } else if (mockMode === 'empty_markdown') {
        res.end(JSON.stringify(buildTacticalChatPayload('')));
      } else if (mockMode === 'leaky_markdown') {
        res.end(
          JSON.stringify(
            buildTacticalChatPayload(
              'René Vanden Borre is your strongest goalkeeper right now, and you should play Nathan Kaninda as a Mezzala on Defend with Current Ability: 145 and adaptability 16 to dominate midfield.',
            ),
          ),
        );
      } else if (mockMode === 'server_warnings') {
        res.end(
          JSON.stringify(
            buildTacticalChatPayload(
              'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches to anchor build-up play while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
              {
                accuracyWarnings: [
                  'Conflated FM27 phase in playerUpdates for Nathan Kaninda: ipRole "Tracking Winger" is an Out-of-Possession (OOP) role, not an In-Possession (IP) role.',
                ],
              },
            ),
          ),
        );
      } else {
        res.end(JSON.stringify({ reply: 'legacy reply without analysisMarkdown' }));
      }
    });
  });

  try {
    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const expectedProviderCount = VALID_REASONING_MODES.length;

    // 1. Valid buildTacticalChatSchema() payload with clean percentages/time-unit prose & lowercase "anchor":
    //    Fast, Deep, and Max send canonical modes and all pass.
    const validOutput = path.join(tmpDir, 'valid-results.json');
    const validRun = await runPromptfooEval(baseUrl, validOutput);
    if (validRun.status !== 0) {
      throw new Error(
        `Offline Promptfoo valid smoke run failed (exit ${validRun.status}):\n${validRun.stdout}\n${validRun.stderr}`,
      );
    }

    const validModes = new Set(recordedRequests.map((r) => r.reasoningMode));
    for (const expectedMode of VALID_REASONING_MODES) {
      assert.ok(
        validModes.has(expectedMode),
        `Expected configured provider to send ${expectedMode}, got: ${[...validModes].join(', ')}`,
      );
    }
    assert.equal(
      recordedRequests.length,
      expectedProviderCount,
      `Expected ${expectedProviderCount} requests (Fast + Deep + Max), got ${recordedRequests.length}`,
    );

    const validJson = JSON.parse(readFileSync(validOutput, 'utf8'));
    const validStats = validJson?.results?.stats || {};
    assert.equal(
      validStats.successes,
      expectedProviderCount,
      `Expected ${expectedProviderCount} passes, got ${JSON.stringify(validStats)}`,
    );
    assert.equal(validStats.failures, 0, `Expected 0 failures, got ${JSON.stringify(validStats)}`);
    assert.equal(validStats.errors, 0, `Expected 0 errors, got ${JSON.stringify(validStats)}`);

    const providerLabels = (validJson?.results?.prompts || []).map((p) => p?.provider);
    for (const labelToken of ['Fast', 'Deep', 'Max']) {
      assert.ok(
        providerLabels.some((label) => typeof label === 'string' && label.includes(labelToken)),
        `Expected a ${labelToken} provider label in Promptfoo results, got: ${JSON.stringify(providerLabels)}`,
      );
    }

    // 2. Empty analysisMarkdown must fail the promptfooconfig length check (>= 80 chars).
    recordedRequests.length = 0;
    mockMode = 'empty_markdown';
    const emptyOutput = path.join(tmpDir, 'empty-results.json');
    const emptyRun = await runPromptfooEval(baseUrl, emptyOutput);
    assert.notEqual(
      emptyRun.status,
      0,
      'Expected Promptfoo eval to fail when analysisMarkdown is empty',
    );
    const emptyJson = JSON.parse(readFileSync(emptyOutput, 'utf8'));
    const emptyStats = emptyJson?.results?.stats || {};
    assert.equal(
      emptyStats.successes,
      0,
      `Expected 0 passes for empty analysisMarkdown, got ${JSON.stringify(emptyStats)}`,
    );
    assert.equal(
      emptyStats.failures,
      expectedProviderCount,
      `Expected ${expectedProviderCount} failures for empty analysisMarkdown, got ${JSON.stringify(emptyStats)}`,
    );

    // 3. Leaky response containing Mezzala, legacy duty, Current Ability: 145, and adaptability 16
    //    must fail the shared JS guardrail assertion on every provider.
    recordedRequests.length = 0;
    mockMode = 'leaky_markdown';
    const leakyOutput = path.join(tmpDir, 'leaky-results.json');
    const leakyRun = await runPromptfooEval(baseUrl, leakyOutput);
    assert.notEqual(
      leakyRun.status,
      0,
      'Expected Promptfoo eval to exit non-zero on leaky response',
    );
    const leakyJson = JSON.parse(readFileSync(leakyOutput, 'utf8'));
    const leakyStats = leakyJson?.results?.stats || {};
    assert.equal(
      leakyStats.successes,
      0,
      `Expected 0 passes for leaky response, got ${JSON.stringify(leakyStats)}`,
    );
    assert.equal(
      leakyStats.failures,
      expectedProviderCount,
      `Expected ${expectedProviderCount} failures for leaky response, got ${JSON.stringify(leakyStats)}`,
    );
    const leakyResults = leakyJson?.results?.results || [];
    assert.equal(
      leakyResults.length,
      expectedProviderCount,
      `Expected ${expectedProviderCount} provider results for leaky response, got ${leakyResults.length}`,
    );
    for (const entry of leakyResults) {
      assert.equal(entry?.success, false, 'Expected leaky provider result to fail');
      const failedGuardrail = (entry?.gradingResult?.componentResults || []).find(
        (component) =>
          component?.pass === false &&
          typeof component?.reason === 'string' &&
          component.reason.includes('FM27 accuracy guardrail violations'),
      );
      assert.ok(
        failedGuardrail,
        `Expected shared FM27 accuracy guardrail assertion to fail for leaky response on ${entry?.provider?.label || entry?.provider?.id || 'provider'}`,
      );
      assert.match(failedGuardrail.reason, /Mezzala/);
      assert.match(failedGuardrail.reason, /legacy FM24 duty/);
      assert.match(failedGuardrail.reason, /raw numeric CA\/PA/);
      assert.match(failedGuardrail.reason, /hidden attribute/);
    }

    // 4. Non-empty metadata.accuracyWarnings from server must fail the default assertion even on clean prose.
    recordedRequests.length = 0;
    mockMode = 'server_warnings';
    const warningsOutput = path.join(tmpDir, 'warnings-results.json');
    const warningsRun = await runPromptfooEval(baseUrl, warningsOutput);
    assert.notEqual(
      warningsRun.status,
      0,
      'Expected Promptfoo eval to exit non-zero when metadata.accuracyWarnings is non-empty',
    );
    const warningsJson = JSON.parse(readFileSync(warningsOutput, 'utf8'));
    const warningsResults = warningsJson?.results?.results || [];
    assert.equal(warningsResults.length, expectedProviderCount);
    for (const entry of warningsResults) {
      assert.equal(entry?.success, false);
      const failedMetaCheck = (entry?.gradingResult?.componentResults || []).find(
        (component) =>
          component?.pass === false &&
          typeof component?.reason === 'string' &&
          component.reason.includes('Server attached accuracyWarnings'),
      );
      assert.ok(
        failedMetaCheck,
        'Expected metadata.accuracyWarnings default assertion to fail when server warnings are present',
      );
    }

    // 5. Verify EUR/USD currencySymbol forwarding from promptfooconfig.yaml cases and missing analysisMarkdown handling.
    const parsedConfig = parseYaml(readFileSync(PROMPTFOO_CONFIG, 'utf8'));
    const tests = Array.isArray(parsedConfig?.tests) ? parsedConfig.tests : [];
    const freiburgCase = tests.find((t) => t?.vars?.clubName === 'SC Freiburg');
    const seattleCase = tests.find((t) => t?.vars?.clubName === 'Seattle Sounders FC');
    assert.equal(freiburgCase?.vars?.currencySymbol, '€');
    assert.equal(seattleCase?.vars?.currencySymbol, '$');

    const prevUrl = process.env.FM27_EVAL_URL;
    process.env.FM27_EVAL_URL = baseUrl;
    try {
      const provider = new Fm27AnalystProvider({ config: { mode: 'fast_lite' } });
      recordedRequests.length = 0;
      mockMode = 'valid';
      await provider.callApi(freiburgCase.vars.question, { vars: freiburgCase.vars });
      await provider.callApi(seattleCase.vars.question, { vars: seattleCase.vars });
      assert.equal(recordedRequests[0].currencySymbol, '€');
      assert.equal(recordedRequests[1].currencySymbol, '$');

      mockMode = 'missing_markdown';
      const missingRes = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in missingRes, false);
      assert.match(String(missingRes.error), /analysisMarkdown/);
    } finally {
      if (prevUrl === undefined) delete process.env.FM27_EVAL_URL;
      else process.env.FM27_EVAL_URL = prevUrl;
    }

    // 6. Direct offline parity verification of shared guardrail helper across all 13 hidden attributes,
    //    CA/PA variants, retired duties, currency checks, and valid prose.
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
      'His CA is 145 and PA -8.5.',
      'Play him on Defend at DM.',
      'Consistency: 14',
      'Important Matches = 16',
      'Big Matches: 15',
      'Injury Proneness is 15',
      'Ambition of 17',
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

    const currencyMismatch = assertFm27AccuracyGuardrails('SC Freiburg has £14.2M in the bank.', {
      vars: { currencySymbol: '€' },
    });
    assert.equal(currencyMismatch.pass, false);
    assert.match(currencyMismatch.reason, /foreign currency symbol/i);

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(
      `ok: analyst eval offline smoke passed in ${elapsedSec}s (fast_lite + deep_high + max_xhigh verified, EUR/USD currencySymbol forwarding, shared production guardrails across all 13 hidden attributes + CA/PA + duties, metadata.accuracyWarnings gating, and missing analysisMarkdown error handling)`,
    );
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
