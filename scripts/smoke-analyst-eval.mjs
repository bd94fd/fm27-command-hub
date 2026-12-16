#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Offline Promptfoo smoke check for the AI Analyst evaluation contract.
 * Starts a local HTTP mock /api/fm27/tactical-chat server, runs Promptfoo
 * against evals/analyst/promptfooconfig.yaml and evals/analyst/fm27-provider.mjs
 * with zero GEMINI_API_KEY and zero outbound network calls, verifies Fast sends
 * fast_lite and Deep sends deep_high, verifies empty analysisMarkdown fails the
 * length check, and verifies missing analysisMarkdown returns an error.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import Fm27AnalystProvider, { VALID_REASONING_MODES } from '../evals/analyst/fm27-provider.mjs';

const REPO_ROOT = process.cwd();
const PROMPTFOO_CONFIG = path.join(REPO_ROOT, 'evals/analyst/promptfooconfig.yaml');
const PROMPTFOO_BIN = path.join(
  REPO_ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'promptfoo.cmd' : 'promptfoo',
);

function buildTacticalChatPayload(analysisMarkdown) {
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

function runPromptfooEval(baseUrl, outputFile) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      PROMPTFOO_BIN,
      [
        'eval',
        '-c',
        PROMPTFOO_CONFIG,
        '--filter-range',
        '1:2',
        '--no-cache',
        '--no-write',
        '--no-table',
        '--no-share',
        '--max-concurrency',
        '2',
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
              'René Vanden Borre is your strongest goalkeeper right now at 4.0★ for KVV Zelzate. Keep him starting in league matches to anchor build-up play while managing the overdrawn -£631K balance and £8.66K/wk wage bill.',
            ),
          ),
        );
      } else if (mockMode === 'empty_markdown') {
        res.end(JSON.stringify(buildTacticalChatPayload('')));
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

    // 1. Valid TACTICAL_CHAT_SCHEMA payload: Fast sends fast_lite, Deep sends deep_high, both pass.
    const validOutput = path.join(tmpDir, 'valid-results.json');
    const validRun = await runPromptfooEval(baseUrl, validOutput);
    if (validRun.status !== 0) {
      throw new Error(
        `Offline Promptfoo valid smoke run failed (exit ${validRun.status}):\n${validRun.stdout}\n${validRun.stderr}`,
      );
    }

    const validModes = new Set(recordedRequests.map((r) => r.reasoningMode));
    assert.ok(
      validModes.has('fast_lite'),
      `Expected Fast provider to send fast_lite, got: ${[...validModes].join(', ')}`,
    );
    assert.ok(
      validModes.has('deep_high'),
      `Expected Deep provider to send deep_high, got: ${[...validModes].join(', ')}`,
    );
    assert.equal(
      recordedRequests.length,
      2,
      `Expected 2 requests (Fast + Deep), got ${recordedRequests.length}`,
    );

    const validJson = JSON.parse(readFileSync(validOutput, 'utf8'));
    const validStats = validJson?.results?.stats || {};
    assert.equal(validStats.successes, 2, `Expected 2 passes, got ${JSON.stringify(validStats)}`);
    assert.equal(validStats.failures, 0, `Expected 0 failures, got ${JSON.stringify(validStats)}`);
    assert.equal(validStats.errors, 0, `Expected 0 errors, got ${JSON.stringify(validStats)}`);

    const providerLabels = (validJson?.results?.prompts || []).map((p) => p?.provider);
    assert.ok(
      providerLabels.some((label) => typeof label === 'string' && label.includes('Fast')),
      `Expected a Fast provider label in Promptfoo results, got: ${JSON.stringify(providerLabels)}`,
    );
    assert.ok(
      providerLabels.some((label) => typeof label === 'string' && label.includes('Deep')),
      `Expected a Deep provider label in Promptfoo results, got: ${JSON.stringify(providerLabels)}`,
    );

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
      2,
      `Expected 2 failures for empty analysisMarkdown, got ${JSON.stringify(emptyStats)}`,
    );

    // 3. Missing analysisMarkdown must return a provider error rather than stringified JSON.
    mockMode = 'missing_markdown';
    const prevUrl = process.env.FM27_EVAL_URL;
    process.env.FM27_EVAL_URL = baseUrl;
    try {
      const provider = new Fm27AnalystProvider({ config: { mode: 'fast_lite' } });
      const missingRes = await provider.callApi('Who is my strongest goalkeeper right now?');
      assert.equal('output' in missingRes, false);
      assert.match(String(missingRes.error), /analysisMarkdown/);
    } finally {
      if (prevUrl === undefined) delete process.env.FM27_EVAL_URL;
      else process.env.FM27_EVAL_URL = prevUrl;
    }

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(
      `ok: analyst eval offline smoke passed in ${elapsedSec}s (fast_lite + deep_high verified, empty analysisMarkdown rejected, missing analysisMarkdown errored)`,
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
