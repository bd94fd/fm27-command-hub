/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import {
  cleanJsonDownloads,
  createNetworkRequestTracker,
  validateJsonBackupFile,
  waitForJsonDownload,
} from '../scripts/lib/browser.mjs';
import {
  classifyMatrixHttpErrors,
  evaluateSmokeAnalystAnswer,
  recordRequiredCheck,
  reportMatrixResults,
} from '../scripts/lib/device-matrix-helpers.mjs';
import {
  reloadAndWait,
  reloadAndWaitHydrated,
  SEEDED_HYDRATED_EXPR,
} from '../scripts/lib/e2e-scenarios/helpers.mjs';

describe('browser-gate shared helpers (R773)', () => {
  test('reportMatrixResults sets exitCode=1 on profile failure in both --json and text modes while printing valid JSON', () => {
    const failingProfiles = [
      { profile: 'desktop-chrome', failures: [] },
      { profile: 'android-chrome', failures: ['Squad: horizontal overflow 12px'] },
    ];

    const jsonLines: string[] = [];
    let jsonExitCode = -1;
    const jsonSummary = reportMatrixResults(failingProfiles, {
      json: true,
      formatJsonPayload: (profiles) => ({ engine: 'webkit', profiles }),
      log: (line) => jsonLines.push(line),
      setExitCode: (code) => {
        jsonExitCode = code;
      },
    });

    assert.equal(jsonExitCode, 1);
    assert.deepEqual(jsonSummary, { exitCode: 1, failedCount: 1, totalCount: 2 });
    assert.equal(jsonLines.length, 1);
    const parsed = JSON.parse(jsonLines[0]) as {
      engine: string;
      profiles: Array<{ profile: string; failures: string[] }>;
    };
    assert.equal(parsed.engine, 'webkit');
    assert.equal(parsed.profiles.length, 2);
    assert.deepEqual(parsed.profiles[1].failures, ['Squad: horizontal overflow 12px']);

    const passingProfiles = [{ profile: 'desktop-chrome', failures: [] }];
    let passExitCode = -1;
    const passSummary = reportMatrixResults(passingProfiles, {
      json: true,
      log: () => {},
      setExitCode: (code) => {
        passExitCode = code;
      },
    });
    assert.equal(passExitCode, 0);
    assert.deepEqual(passSummary, { exitCode: 0, failedCount: 0, totalCount: 1 });

    const textLines: string[] = [];
    let textExitCode = -1;
    reportMatrixResults(failingProfiles, {
      json: false,
      formatTextLines: (entries, failed) => [`FAIL ${failed.length}/${entries.length}`],
      log: (line) => textLines.push(line),
      setExitCode: (code) => {
        textExitCode = code;
      },
    });
    assert.equal(textExitCode, 1);
    assert.deepEqual(textLines, ['FAIL 1/2']);
  });

  test('classifyMatrixHttpErrors moves /api/fm27/ errors to unexercised ONLY when body matches GEMINI_API_KEY', () => {
    const result = classifyMatrixHttpErrors([
      {
        status: 503,
        url: 'http://localhost:12000/api/fm27/tactical-chat',
        line: '503 http://localhost:12000/api/fm27/tactical-chat',
        body: JSON.stringify({ error: 'Missing GEMINI_API_KEY environment variable' }),
      },
      {
        status: 500,
        url: 'http://localhost:12000/api/fm27/tactical-chat',
        line: '500 http://localhost:12000/api/fm27/tactical-chat',
        body: JSON.stringify({ error: 'Internal server error: unhandled crash' }),
      },
      {
        status: 404,
        url: 'http://localhost:12000/api/fm27/decode-status',
        line: '404 http://localhost:12000/api/fm27/decode-status',
        body: '',
      },
      '502 http://localhost:12000/api/fm27/usage',
    ]);

    assert.deepEqual(result.unexercised, ['503 http://localhost:12000/api/fm27/tactical-chat']);
    assert.deepEqual(result.httpErrors, [
      '500 http://localhost:12000/api/fm27/tactical-chat',
      '404 http://localhost:12000/api/fm27/decode-status',
      '502 http://localhost:12000/api/fm27/usage',
    ]);
  });

  test('evaluateSmokeAnalystAnswer fails on HTTP status alone without visible answer or fallback notice', () => {
    const silentHttpError = evaluateSmokeAnalystAnswer({
      settled: true,
      postAnswerText: 'Question asked',
      baselineTextLen: 14,
      chatStatus: [500],
    });
    assert.equal(silentHttpError.passed, false);
    assert.match(silentHttpError.detail, /chat API 500/);
    assert.match(silentHttpError.detail, /no visible Analyst answer or fallback notice/);

    const unsettled = evaluateSmokeAnalystAnswer({
      settled: false,
      postAnswerText: 'Offline briefing generated locally using your saved club data.',
      baselineTextLen: 0,
      chatStatus: [503],
    });
    assert.equal(unsettled.passed, false);

    const plainFallback = evaluateSmokeAnalystAnswer({
      settled: true,
      postAnswerText: 'Analyst unavailable — answered locally using your saved club data.',
      baselineTextLen: 200,
      chatStatus: [503],
    });
    assert.equal(plainFallback.passed, true);
    assert.equal(plainFallback.hasFallbackNotice, true);

    const visibleReply = evaluateSmokeAnalystAnswer({
      settled: true,
      postAnswerText: 'x'.repeat(180),
      baselineTextLen: 100,
      chatStatus: [200],
    });
    assert.equal(visibleReply.passed, true);
    assert.equal(visibleReply.hasVisibleReply, true);
  });

  test('recordRequiredCheck reports explicit failing checks when selectors or storage are missing', () => {
    const recorded: Array<{ name: string; pass: boolean; detail: string }> = [];
    const check = (name: string, pass: boolean, detail = '') => {
      recorded.push({ name, pass, detail });
    };

    const failed = recordRequiredCheck(
      check,
      'Squad — Analytics sub-tab opens',
      false,
      'sub-tab selector not found',
    );
    const passed = recordRequiredCheck(check, 'players reach the stored state', true, '28 players');

    assert.equal(failed, false);
    assert.equal(passed, true);
    assert.deepEqual(recorded, [
      {
        name: 'Squad — Analytics sub-tab opens',
        pass: false,
        detail: 'sub-tab selector not found',
      },
      { name: 'players reach the stored state', pass: true, detail: '28 players' },
    ]);
  });

  test('cleanJsonDownloads, validateJsonBackupFile, and waitForJsonDownload reject stale/invalid files and accept valid backups', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'fm27-backup-gate-'));
    try {
      const stalePath = join(tempDir, 'stale-backup.json');
      const partialPath = join(tempDir, 'pending.json.crdownload');
      const keepPath = join(tempDir, 'notes.txt');
      writeFileSync(stalePath, JSON.stringify({ players: [{ name: 'Old Player' }] }));
      writeFileSync(partialPath, 'partial');
      writeFileSync(keepPath, 'keep');

      cleanJsonDownloads(tempDir);
      assert.equal(existsSync(stalePath), false);
      assert.equal(existsSync(partialPath), false);
      assert.equal(existsSync(keepPath), true);

      const corruptPath = join(tempDir, 'corrupt.json');
      writeFileSync(corruptPath, '{not-valid-json');
      const corruptResult = validateJsonBackupFile(corruptPath);
      assert.equal(corruptResult.valid, false);
      assert.match(corruptResult.error || '', /not valid JSON/i);

      const emptySquadPath = join(tempDir, 'empty-squad.json');
      writeFileSync(emptySquadPath, JSON.stringify({ clubName: 'Empty FC', players: [] }));
      const emptySquadResult = validateJsonBackupFile(emptySquadPath);
      assert.equal(emptySquadResult.valid, false);
      assert.match(emptySquadResult.error || '', /does not contain any squad players/i);

      cleanJsonDownloads(tempDir);
      await assert.rejects(
        () => waitForJsonDownload(tempDir, { timeout: 120, interval: 25 }),
        /No \.json backup download appeared/i,
      );

      // Re-seed stale file to verify trigger cleans it before waiting for the fresh export
      writeFileSync(stalePath, JSON.stringify({ players: [{ name: 'Stale Player' }] }));
      const freshPath = join(tempDir, 'fresh-backup.json');
      const downloaded = await waitForJsonDownload(tempDir, {
        timeout: 1500,
        interval: 20,
        minBytes: 20,
        trigger: () => {
          assert.equal(existsSync(stalePath), false, 'stale backup must be cleaned before export');
          setTimeout(() => {
            writeFileSync(
              freshPath,
              JSON.stringify({
                clubName: 'KVV Zelzate',
                players: [
                  { name: 'Alex Mercer', position: 'ST' },
                  { name: 'Bram Maes', position: 'D (C)' },
                ],
              }),
            );
          }, 30);
        },
      });

      assert.equal(downloaded.valid, true);
      assert.equal(downloaded.path, freshPath);
      assert.equal(downloaded.playerCount, 2);
      assert.ok(downloaded.size >= 20);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

function findExecutableRawPageReloadCalls(source: string): string[] {
  // Strip block comments and line comments so documentation references never trigger false positives.
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const matches: string[] = [];
  const callRe = /(?:\.\s*send|\bsend)\s*\(\s*['"`]Page\.reload['"`]/g;
  for (const match of withoutComments.matchAll(callRe)) {
    matches.push(match[0]);
  }
  return matches;
}

describe('R889 reload sentinel helper, static Page.reload guard, and outbound CDP request capture', () => {
  test('reloadAndWait sets sentinel, sends Page.reload with ignoreCache, and gates waitFor on !window.__fm27ReloadPending', async () => {
    const calls: Array<{ fn: string; args: unknown[] }> = [];
    const mockClient = {
      evaluate: async (expr: string) => {
        calls.push({ fn: 'evaluate', args: [expr] });
        return true;
      },
      send: async (method: string, params?: Record<string, unknown>) => {
        calls.push({ fn: 'send', args: [method, params] });
        return {};
      },
      waitFor: async (
        expr: string,
        opts: { timeout?: number; interval?: number; label?: string },
      ) => {
        calls.push({ fn: 'waitFor', args: [expr, opts] });
        return 'hydrated';
      },
    };

    const result = await reloadAndWait(mockClient, 'Boolean(document.body)', {
      label: 'custom reload check',
    });

    assert.equal(result, 'hydrated');
    assert.equal(calls.length, 3);
    assert.equal(calls[0].fn, 'evaluate');
    assert.match(String(calls[0].args[0]), /window\.__fm27ReloadPending\s*=\s*true/);
    assert.deepEqual(calls[1], {
      fn: 'send',
      args: ['Page.reload', { ignoreCache: true }],
    });
    assert.deepEqual(calls[2], {
      fn: 'waitFor',
      args: [
        '!window.__fm27ReloadPending && Boolean(Boolean(document.body))',
        { timeout: 20000, interval: 200, label: 'custom reload check' },
      ],
    });
  });

  test('reloadAndWait tolerates pre-reload evaluate rejection and reloadAndWaitHydrated delegates with SEEDED_HYDRATED_EXPR', async () => {
    const calls: Array<{ fn: string; args: unknown[] }> = [];
    const mockClient = {
      evaluate: async () => {
        calls.push({ fn: 'evaluate', args: [] });
        throw new Error('navigation already in progress');
      },
      send: async (method: string, params?: Record<string, unknown>) => {
        calls.push({ fn: 'send', args: [method, params] });
        return {};
      },
      waitFor: async (
        expr: string,
        opts: { timeout?: number; interval?: number; label?: string },
      ) => {
        calls.push({ fn: 'waitFor', args: [expr, opts] });
        return 1;
      },
    };

    await reloadAndWaitHydrated(mockClient, 'post-chat reload hydration');

    assert.equal(calls.length, 3);
    assert.deepEqual(calls[1], {
      fn: 'send',
      args: ['Page.reload', { ignoreCache: true }],
    });
    assert.deepEqual(calls[2], {
      fn: 'waitFor',
      args: [
        `!window.__fm27ReloadPending && Boolean(${SEEDED_HYDRATED_EXPR})`,
        { timeout: 20000, interval: 200, label: 'post-chat reload hydration' },
      ],
    });
  });

  test('static contract guard bans executable raw Page.reload calls in seeded E2E scripts outside helpers.mjs', () => {
    // Verify scanner catches executable calls and ignores comments / check description strings
    assert.equal(
      findExecutableRawPageReloadCalls("await client.send('Page.reload', { ignoreCache: true });")
        .length,
      1,
    );
    assert.equal(
      findExecutableRawPageReloadCalls(
        `/* docs: Page.reload */\n// Verify Page.reload restores state\ncheck('Page.reload preserves ?tab=staff&panel=matrix', true);`,
      ).length,
      0,
    );

    const repoRoot = resolve(import.meta.dirname, '..');
    const scenariosDir = join(repoRoot, 'scripts', 'lib', 'e2e-scenarios');
    const scenarioFiles = readdirSync(scenariosDir)
      .filter((name) => name.endsWith('.mjs') && name !== 'helpers.mjs')
      .map((name) => join(scenariosDir, name));
    const scannedFiles = [join(repoRoot, 'scripts', 'e2e-seeded.mjs'), ...scenarioFiles];

    const violations: string[] = [];
    for (const filePath of scannedFiles) {
      const source = readFileSync(filePath, 'utf8');
      const rawCalls = findExecutableRawPageReloadCalls(source);
      if (rawCalls.length > 0) {
        violations.push(`${filePath}: ${rawCalls.join(', ')}`);
      }
    }

    assert.deepEqual(
      violations,
      [],
      'Use reloadAndWait or reloadAndWaitHydrated from scripts/lib/e2e-scenarios/helpers.mjs instead of raw Page.reload',
    );
  });

  test('createNetworkRequestTracker records every outbound requestWillBeSent and loadingFailed while keeping requests backward-compatible', () => {
    const tracker = createNetworkRequestTracker();

    tracker.onRequestWillBeSent({
      requestId: 'req-1',
      request: { url: 'http://localhost:12000/assets/index.js', method: 'GET' },
      type: 'Script',
    });
    tracker.onResponseReceived({
      requestId: 'req-1',
      response: { url: 'http://localhost:12000/assets/index.js', status: 200 },
    });

    // Aborted / unreachable third-party beacon never emits Network.responseReceived
    tracker.onRequestWillBeSent({
      requestId: 'req-2',
      request: { url: 'https://eu.i.posthog.com/e/', method: 'POST' },
      type: 'Fetch',
    });
    tracker.onLoadingFailed({
      requestId: 'req-2',
      errorText: 'net::ERR_NAME_NOT_RESOLVED',
      canceled: false,
    });

    assert.deepEqual(tracker.requests, [
      { url: 'http://localhost:12000/assets/index.js', status: 200 },
    ]);
    assert.equal(tracker.outboundRequests.length, 2);
    assert.deepEqual(tracker.outboundRequests[0], {
      requestId: 'req-1',
      url: 'http://localhost:12000/assets/index.js',
      method: 'GET',
      type: 'Script',
      status: 200,
      failed: false,
      errorText: null,
      canceled: false,
    });
    assert.deepEqual(tracker.outboundRequests[1], {
      requestId: 'req-2',
      url: 'https://eu.i.posthog.com/e/',
      method: 'POST',
      type: 'Fetch',
      status: null,
      failed: true,
      errorText: 'net::ERR_NAME_NOT_RESOLVED',
      canceled: false,
    });
  });
});
