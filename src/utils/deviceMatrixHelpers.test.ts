/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import {
  MATRIX_SEEDED_VIEWS,
  MATRIX_TABS,
  MAX_SEED_FILE_BYTES,
  MIN_INPUT_FONT_PX,
  STATE_KEY,
  buildDeviceMatrixProbe,
  clearBrowserCaches,
  collectTabFailures,
  parseMatrixArgs,
  resolveMatrixSeed,
} from '../../scripts/lib/device-matrix-helpers.mjs';

describe('device-matrix-helpers (R729)', () => {
  test('exports canonical constants', () => {
    assert.deepEqual(MATRIX_TABS, [
      'Hub & Analyst',
      'Squad',
      'Tactics & Corners',
      'Transfers',
      'Matches',
      'Staff',
    ]);
    assert.equal(MIN_INPUT_FONT_PX, 16);
    assert.equal(STATE_KEY, 'fm27_command_hub_state_v1');
  });

  test('parseMatrixArgs parses valid flags and rejects unknown or malformed flags per script defaults', () => {
    const chromiumDefaults = {
      url: 'http://localhost:12000',
      cdp: 'http://127.0.0.1:9222',
      json: false,
      only: null,
      seed: null,
      screenshots: null,
    };
    const parsed = parseMatrixArgs(
      [
        'node',
        'device-matrix.mjs',
        '--json',
        '--only=android-chrome',
        '--url=http://127.0.0.1:8080/?a=1',
        '--seed=state.json',
      ],
      chromiumDefaults,
    );
    assert.deepEqual(parsed, {
      url: 'http://127.0.0.1:8080/?a=1',
      cdp: 'http://127.0.0.1:9222',
      json: true,
      only: 'android-chrome',
      seed: 'state.json',
      screenshots: null,
    });
    // Defaults object must not be mutated
    assert.equal(chromiumDefaults.json, false);

    const webkitDefaults = {
      url: 'http://localhost:12000',
      json: false,
      seed: null,
      screenshots: null,
    };
    assert.throws(
      () => parseMatrixArgs(['node', 'webkit-matrix.mjs', '--only=iphone-safari'], webkitDefaults),
      /Unknown argument: --only=iphone-safari/,
    );
    assert.throws(
      () => parseMatrixArgs(['node', 'webkit-matrix.mjs', '--seed'], webkitDefaults),
      /Unknown argument: --seed/,
    );
    assert.throws(
      () => parseMatrixArgs(['node', 'webkit-matrix.mjs', '--json=true'], webkitDefaults),
      /Unknown argument: --json=true/,
    );
  });

  test('buildDeviceMatrixProbe embeds thresholds, opacity guard, and clippedText audit', () => {
    const probe = buildDeviceMatrixProbe(36);
    assert.match(probe, /const MIN_TAP = 36;/);
    assert.match(probe, /const MIN_FONT = 16;/);
    assert.match(probe, /Number\(style\.opacity\) < 0\.05/);
    assert.match(probe, /clippedText: clipped\.slice\(0, 4\)/);

    const customProbe = buildDeviceMatrixProbe(24, 18);
    assert.match(customProbe, /const MIN_TAP = 24;/);
    assert.match(customProbe, /const MIN_FONT = 18;/);
  });

  test('clearBrowserCaches invokes evaluator with SW unregister + Cache Storage delete and swallows errors', async () => {
    let capturedExpr = '';
    const okResult = await clearBrowserCaches(async (expr: string) => {
      capturedExpr = expr;
      return true;
    });
    assert.equal(okResult, true);
    assert.match(capturedExpr, /navigator\.serviceWorker\?\.getRegistrations/);
    assert.match(capturedExpr, /caches\?\.keys/);

    const errResult = await clearBrowserCaches(async () => {
      throw new Error('detached frame');
    });
    assert.equal(errResult, null);
  });

  test('collectTabFailures reports overflow, small targets, zoom risk, clipped text, and unopened tabs', () => {
    const clean = collectTabFailures(
      [
        {
          tab: 'Hub & Analyst',
          opened: true,
          overflowX: 0,
          smallCount: 0,
          smallTargets: [],
          zoomRiskInputs: [],
          clippedText: [],
        },
      ],
      { minTapPx: 36 },
    );
    assert.deepEqual(clean, []);

    const failures = collectTabFailures(
      [
        {
          tab: 'Squad',
          opened: false,
          overflowX: 12,
          smallCount: 2,
          smallTargets: [{ label: 'Filter', height: 28 }],
          zoomRiskInputs: [{ fontSize: 14, label: 'Search' }],
          clippedText: [{ text: 'Truncated heading', scrollWidth: 200, clientWidth: 120 }],
        },
      ],
      {
        minTapPx: 36,
        unopenedMessage: 'navigation did not reach that tab',
      },
    );
    assert.deepEqual(failures, [
      'Squad: horizontal overflow 12px',
      'Squad: 2 target(s) under 36px (e.g. "Filter" 28px)',
      'Squad: input under 16px zooms on focus (14px)',
      'Squad: clipped text "Truncated heading"',
      'Squad: navigation did not reach that tab',
    ]);
  });

  test('R891: resolveMatrixSeed resolves builtin seed, validates JSON files, and rejects invalid inputs', () => {
    assert.equal(resolveMatrixSeed(null), null);
    assert.equal(resolveMatrixSeed(''), null);

    const builtinRaw = resolveMatrixSeed('builtin');
    assert.equal(typeof builtinRaw, 'string');
    const parsed = JSON.parse(builtinRaw!) as { clubName?: string };
    assert.equal(parsed.clubName, 'Arsenal');

    const tmp = mkdtempSync(join(tmpdir(), 'fm27-matrix-seed-'));
    try {
      const validFile = join(tmp, 'valid.json');
      writeFileSync(validFile, '{"clubName":"Test FC"}', 'utf8');
      assert.equal(resolveMatrixSeed(validFile), '{"clubName":"Test FC"}');

      const badJsonFile = join(tmp, 'bad.txt');
      writeFileSync(badJsonFile, 'not-json', 'utf8');
      assert.throws(() => resolveMatrixSeed(badJsonFile), /Seed file is not JSON/);

      const oversizedFile = join(tmp, 'oversized.json');
      writeFileSync(oversizedFile, `{${' '.repeat(MAX_SEED_FILE_BYTES + 10)}}`, 'utf8');
      assert.throws(() => resolveMatrixSeed(oversizedFile), /Expected a JSON copy/);

      assert.throws(() => resolveMatrixSeed(join(tmp, 'missing.json')), /ENOENT/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('R891: buildDeviceMatrixProbe audits full scrolled document without vertical viewport cutoff', () => {
    const probe = buildDeviceMatrixProbe(36);
    assert.doesNotMatch(probe, /rect\.top\s*>\s*window\.innerHeight/);
    assert.doesNotMatch(probe, /rect\.bottom\s*<\s*0/);
    // Preserves hidden, opacity, aria-hidden, sr-only clip, and ellipsis guards
    assert.match(probe, /style\.visibility === 'hidden'/);
    assert.match(probe, /style\.display === 'none'/);
    assert.match(probe, /el\.closest\('\[aria-hidden="true"\]'\)/);
    assert.match(probe, /style\.clip === 'rect\(0px, 0px, 0px, 0px\)'/);
    assert.match(probe, /style\.textOverflow === 'ellipsis'/);
  });

  test('R891: MATRIX_SEEDED_VIEWS covers populated sub-views and modals and collectTabFailures uses per-view openError', () => {
    const labels = MATRIX_SEEDED_VIEWS.map((view) => view.label);
    assert.ok(labels.includes('Hub — Finances'));
    assert.ok(labels.includes('League — Player Leaders'));
    assert.ok(labels.includes('Squad — Analytics'));
    assert.ok(labels.includes('Squad — Progression'));
    assert.ok(labels.includes('Squad — Training'));
    assert.ok(labels.includes('Tactics — Match Prep'));
    assert.ok(labels.includes('Transfers — Shortlist'));
    assert.ok(labels.includes('Transfers — Contract Horizon'));
    assert.ok(labels.includes('Modal — Share Report'));
    assert.ok(labels.includes('Modal — Scout Target Detail'));

    const failures = collectTabFailures(
      [
        {
          tab: 'Modal — Scout Target Detail',
          opened: false,
          openError: 'modal trigger "scout-target-detail" not found',
          overflowX: 0,
          smallCount: 0,
          smallTargets: [],
          zoomRiskInputs: [],
          clippedText: [],
        },
      ],
      { minTapPx: 36 },
    );
    assert.deepEqual(failures, [
      'Modal — Scout Target Detail: modal trigger "scout-target-detail" not found',
    ]);
  });
});
