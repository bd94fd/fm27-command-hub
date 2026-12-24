/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import {
  cleanJsonDownloads,
  validateJsonBackupFile,
  waitForJsonDownload,
} from '../scripts/lib/browser.mjs';
import {
  classifyMatrixHttpErrors,
  evaluateSmokeAnalystAnswer,
  recordRequiredCheck,
  reportMatrixResults,
} from '../scripts/lib/device-matrix-helpers.mjs';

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
