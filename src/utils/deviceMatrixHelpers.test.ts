/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import {
  AUDIT_URL_SUB_PANELS,
  BROWSER_AUDIT_MANIFEST,
  checkAuditManifestParity,
} from '../../scripts/lib/browser-audit-manifest.mjs';
import {
  MATRIX_SEEDED_VIEWS,
  MATRIX_TABS,
  MAX_SEED_FILE_BYTES,
  MIN_INPUT_FONT_PX,
  STATE_KEY,
  WEBKIT_DEFAULT_ARGS,
  WEBKIT_PROFILES,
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

    const parsedWebkit = parseMatrixArgs(
      ['node', 'webkit-matrix.mjs', '--only=iphone-landscape-safari', '--seed=builtin'],
      WEBKIT_DEFAULT_ARGS,
    );
    assert.deepEqual(parsedWebkit, {
      url: 'http://localhost:12000',
      json: false,
      only: 'iphone-landscape-safari',
      seed: 'builtin',
      screenshots: null,
    });
    assert.throws(
      () =>
        parseMatrixArgs(
          ['node', 'webkit-matrix.mjs', '--cdp=http://127.0.0.1:9222'],
          WEBKIT_DEFAULT_ARGS,
        ),
      /Unknown argument: --cdp=http:\/\/127\.0\.0\.1:9222/,
    );
    assert.throws(
      () => parseMatrixArgs(['node', 'webkit-matrix.mjs', '--seed'], WEBKIT_DEFAULT_ARGS),
      /Unknown argument: --seed/,
    );
    assert.throws(
      () => parseMatrixArgs(['node', 'webkit-matrix.mjs', '--json=true'], WEBKIT_DEFAULT_ARGS),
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

  test('R891/R917: MATRIX_SEEDED_VIEWS covers all 14 populated sub-views and modals with zero duplicates and collectTabFailures uses per-view openError', () => {
    const labels = MATRIX_SEEDED_VIEWS.map((view) => view.label);
    assert.equal(labels.length, 14);
    assert.equal(new Set(labels).size, 14, 'Expected unique labels in MATRIX_SEEDED_VIEWS');
    for (const expected of [
      'Hub — Finances',
      'League — Player Leaders',
      'Hub — Journey',
      'Squad — Analytics',
      'Squad — Progression',
      'Squad — Training',
      'Tactics — Match Prep',
      'Tactics — Set Pieces',
      'Transfers — Shortlist',
      'Transfers — Contract Horizon',
      'Matches — Trends & xG',
      'Staff — Matrix',
      'Modal — Share Report',
      'Modal — Scout Target Detail',
    ]) {
      assert.ok(labels.includes(expected), `Missing seeded view: ${expected}`);
    }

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

  test('R917: WEBKIT_PROFILES covers 6 Safari profiles including landscape, PWA standalone, and 200% text scaling', () => {
    const names = WEBKIT_PROFILES.map((p) => p.name);
    assert.deepEqual(names, [
      'iphone-safari',
      'iphone-se-safari',
      'ipad-safari',
      'iphone-landscape-safari',
      'iphone-pwa-standalone',
      'iphone-text-200',
    ]);
    const landscape = WEBKIT_PROFILES.find((p) => p.name === 'iphone-landscape-safari');
    assert.deepEqual(landscape?.viewport, { width: 844, height: 390 });
    const standalone = WEBKIT_PROFILES.find((p) => p.name === 'iphone-pwa-standalone');
    assert.equal(standalone?.standalone, true);
    const text200 = WEBKIT_PROFILES.find((p) => p.name === 'iphone-text-200');
    assert.equal(text200?.rootFontScale, 2);
  });

  test('R917: BROWSER_AUDIT_MANIFEST aligns with every URL-mapped sub-panel in docs/app-map.json', () => {
    const appMapPath = resolve(import.meta.dirname, '..', '..', 'docs', 'app-map.json');
    const appMap = JSON.parse(readFileSync(appMapPath, 'utf8'));
    assert.deepEqual(checkAuditManifestParity(appMap, BROWSER_AUDIT_MANIFEST), []);

    const missingPanelManifest = {
      ...BROWSER_AUDIT_MANIFEST,
      urlSubPanels: AUDIT_URL_SUB_PANELS.filter((entry) => entry.key !== 'sync/quality'),
    };
    const missingErrors = checkAuditManifestParity(appMap, missingPanelManifest);
    assert.equal(missingErrors.length, 1);
    assert.match(missingErrors[0], /missing URL sub-panels -> sync\/quality/);

    const stalePanelManifest = {
      ...BROWSER_AUDIT_MANIFEST,
      urlSubPanels: [
        ...AUDIT_URL_SUB_PANELS,
        { key: 'sync/legacy', tab: 'sync', panel: 'legacy', label: 'Legacy' },
      ],
    };
    const staleErrors = checkAuditManifestParity(appMap, stalePanelManifest);
    assert.equal(staleErrors.length, 1);
    assert.match(staleErrors[0], /stale URL sub-panels.*sync\/legacy/);
  });
});
