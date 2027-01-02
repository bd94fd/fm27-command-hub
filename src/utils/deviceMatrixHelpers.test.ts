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
  CLIPPED_CONTAINER_WAIVERS,
  MATRIX_SEEDED_VIEWS,
  MATRIX_TABS,
  MAX_SEED_FILE_BYTES,
  MIN_INPUT_FONT_PX,
  MIN_TAP_PX_PHONE,
  MIN_TAP_PX_TABLET,
  STATE_KEY,
  WEBKIT_DEFAULT_ARGS,
  WEBKIT_PROFILES,
  buildDeviceMatrixProbe,
  clearBrowserCaches,
  collectTabFailures,
  parseMatrixArgs,
  resolveMatrixSeed,
  resolveWebkitMinTapPx,
  summarizeMatrixProfileTabs,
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

  test('R891/R917/R980: MATRIX_SEEDED_VIEWS covers all 29 populated sub-views, nested tabs, and overlays with zero duplicates and collectTabFailures uses per-view openError', () => {
    const labels = MATRIX_SEEDED_VIEWS.map((view) => view.label);
    assert.equal(labels.length, 29);
    assert.equal(new Set(labels).size, 29, 'Expected unique labels in MATRIX_SEEDED_VIEWS');
    for (const expected of [
      'Hub — Finances',
      'League — Standings',
      'League — Player Leaders',
      'Hub — Journey',
      'Journey — Turning Points',
      'Squad — Analytics',
      'Squad — Compare',
      'Squad — Progression',
      'Squad — Training',
      'Squad — Medical',
      'Tactics — Match Prep',
      'Tactics — Set Pieces',
      'Transfers — Shortlist',
      'Transfers — Depth Audit',
      'Transfers — Relegated Raids',
      'Transfers — Contract Horizon',
      'Matches — Trends & xG',
      'Staff — Matrix',
      'Staff — Org Chart',
      'Staff — Job Market',
      'Staff — Hire Targets',
      'Overlay — Squad Filter Drawer',
      'Overlay — Shortlist Filter Drawer',
      'Modal — Share Report',
      'Modal — Command Palette',
      'Drawer — Save Library',
      'Modal — Scout Target Detail',
      'Modal — Scout Target Detail (Attributes)',
      'Modal — Scout Target Detail (Compare)',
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

  test('R980: resolveWebkitMinTapPx enforces 36px phone floor on iphone-landscape-safari and 32px on ipad-safari', () => {
    assert.equal(MIN_TAP_PX_PHONE, 36);
    assert.equal(MIN_TAP_PX_TABLET, 32);

    const landscape = WEBKIT_PROFILES.find((p) => p.name === 'iphone-landscape-safari');
    const ipad = WEBKIT_PROFILES.find((p) => p.name === 'ipad-safari');
    const iphone = WEBKIT_PROFILES.find((p) => p.name === 'iphone-safari');
    assert.equal(resolveWebkitMinTapPx(landscape), 36);
    assert.equal(resolveWebkitMinTapPx(ipad), 32);
    assert.equal(resolveWebkitMinTapPx(iphone), 36);
    assert.equal(
      resolveWebkitMinTapPx({ isTablet: true, viewport: { width: 390, height: 844 } }),
      32,
    );
    assert.equal(
      resolveWebkitMinTapPx({ isTablet: false, viewport: { width: 820, height: 1180 } }),
      36,
    );
  });

  test('R980: summarizeMatrixProfileTabs sums smallCount across tabs and includes bodyOverflowX', () => {
    const summary = summarizeMatrixProfileTabs([
      { overflowX: 0, bodyOverflowX: 0, smallCount: 0 },
      { overflowX: 0, bodyOverflowX: 14, smallCount: 4 },
      { overflowX: 6, bodyOverflowX: 0, smallCount: 2 },
    ]);
    assert.deepEqual(summary, { maxOverflowX: 14, totalSmallTargets: 6 });

    const clean = summarizeMatrixProfileTabs([
      { overflowX: 0, bodyOverflowX: 0, smallCount: 0 },
      { overflowX: 0, bodyOverflowX: 0, smallCount: 0 },
    ]);
    assert.deepEqual(clean, { maxOverflowX: 0, totalSmallTargets: 0 });
  });

  test('R980: collectTabFailures fails on bodyOverflowX, reports widthxheight small targets, and flags clippedContainers', () => {
    const failures = collectTabFailures(
      [
        {
          tab: 'Squad — Compare',
          opened: true,
          overflowX: 0,
          bodyOverflowX: 18,
          smallCount: 1,
          smallTargets: [{ label: 'Pin', width: 20, height: 40 }],
          zoomRiskInputs: [],
          clippedText: [],
          clippedContainers: [{ tag: 'section', overflowPx: 24, text: 'Card overflow content' }],
        },
      ],
      { minTapPx: 36 },
    );
    assert.deepEqual(failures, [
      'Squad — Compare: horizontal overflow 18px (body)',
      'Squad — Compare: 1 target(s) under 36px (e.g. "Pin" 20x40px)',
      'Squad — Compare: clipped container <section> "Card overflow content" (24px overflow)',
    ]);

    // R985 cleared all temporary container-clipping waivers so every profile enforces 0 clips
    assert.deepEqual(CLIPPED_CONTAINER_WAIVERS, []);
    const unwaivedOnText200 = collectTabFailures(
      [
        {
          tab: 'Hub — Finances',
          opened: true,
          overflowX: 0,
          bodyOverflowX: 0,
          smallCount: 0,
          smallTargets: [],
          zoomRiskInputs: [],
          clippedText: [],
          clippedContainers: [{ tag: 'div', overflowPx: 31, text: 'Show commitments' }],
        },
      ],
      { minTapPx: 36, profile: 'text-200' },
    );
    assert.deepEqual(unwaivedOnText200, [
      'Hub — Finances: clipped container <div> "Show commitments" (31px overflow)',
    ]);

    const unwaivedOnOtherProfile = collectTabFailures(
      [
        {
          tab: 'Hub — Finances',
          opened: true,
          overflowX: 0,
          bodyOverflowX: 0,
          smallCount: 0,
          smallTargets: [],
          zoomRiskInputs: [],
          clippedText: [],
          clippedContainers: [{ tag: 'div', overflowPx: 31, text: 'Show commitments' }],
        },
      ],
      { minTapPx: 36, profile: 'android-chrome' },
    );
    assert.deepEqual(unwaivedOnOtherProfile, [
      'Hub — Finances: clipped container <div> "Show commitments" (31px overflow)',
    ]);
  });

  test('R980: buildDeviceMatrixProbe detects narrow buttons, clipped button text, and clipped containers while respecting ellipsis and scroll containers', async () => {
    const { Window } = await import('happy-dom');
    const win = new Window({ url: 'http://localhost:12000/' });
    try {
      const doc = win.document;
      doc.body.innerHTML = `
        <button id="narrow-btn">Go</button>
        <button id="ok-btn">Continue</button>
        <button id="clipped-btn" style="overflow-x: hidden;">Very long button label</button>
        <button id="ellipsis-btn" style="overflow-x: hidden; text-overflow: ellipsis;">Deliberately truncated</button>
        <section id="clip-box" style="overflow-x: clip;">
          <div id="clip-child">Clipped child text</div>
        </section>
        <div id="hidden-box" style="overflow-x: hidden;">
          <div id="scroll-wrapper" style="overflow-x: auto;">
            <div id="scroll-child">Scrollable table content</div>
          </div>
        </div>
      `;

      const setRect = (
        el: object,
        rect: { left: number; top: number; width: number; height: number },
      ) => {
        Object.defineProperty(el, 'getBoundingClientRect', {
          configurable: true,
          value: () => ({
            ...rect,
            right: rect.left + rect.width,
            bottom: rect.top + rect.height,
            x: rect.left,
            y: rect.top,
            toJSON: () => ({}),
          }),
        });
      };
      const setWidths = (el: object, clientWidth: number, scrollWidth: number) => {
        Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth });
        Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth });
      };

      const narrowBtn = doc.getElementById('narrow-btn')!;
      const okBtn = doc.getElementById('ok-btn')!;
      const clippedBtn = doc.getElementById('clipped-btn')!;
      const ellipsisBtn = doc.getElementById('ellipsis-btn')!;
      const clipBox = doc.getElementById('clip-box')!;
      const clipChild = doc.getElementById('clip-child')!;
      const hiddenBox = doc.getElementById('hidden-box')!;
      const scrollWrapper = doc.getElementById('scroll-wrapper')!;
      const scrollChild = doc.getElementById('scroll-child')!;

      setRect(narrowBtn, { left: 0, top: 0, width: 20, height: 40 });
      setWidths(narrowBtn, 20, 20);
      setRect(okBtn, { left: 0, top: 50, width: 80, height: 40 });
      setWidths(okBtn, 80, 80);
      setRect(clippedBtn, { left: 0, top: 100, width: 60, height: 40 });
      setWidths(clippedBtn, 60, 140);
      setRect(ellipsisBtn, { left: 0, top: 150, width: 60, height: 40 });
      setWidths(ellipsisBtn, 60, 140);

      setRect(clipBox, { left: 0, top: 200, width: 200, height: 80 });
      setWidths(clipBox, 200, 260);
      setRect(clipChild, { left: 0, top: 200, width: 260, height: 40 });
      setWidths(clipChild, 260, 260);

      setRect(hiddenBox, { left: 0, top: 300, width: 200, height: 80 });
      setWidths(hiddenBox, 200, 200);
      setRect(scrollWrapper, { left: 0, top: 300, width: 200, height: 80 });
      setWidths(scrollWrapper, 200, 420);
      setRect(scrollChild, { left: 0, top: 300, width: 420, height: 40 });
      setWidths(scrollChild, 420, 420);

      const getStyle = (el: { getAttribute?: (name: string) => string | null }) => {
        const inlineStyle = el.getAttribute?.('style') || '';
        const overflowMatch = inlineStyle.match(/overflow-x:\s*([a-z-]+)/i);
        const textOverflowMatch = inlineStyle.match(/text-overflow:\s*([a-z-]+)/i);
        return {
          visibility: 'visible',
          display: 'block',
          opacity: '1',
          clip: 'auto',
          clipPath: 'none',
          position: 'static',
          overflowX: overflowMatch ? overflowMatch[1].toLowerCase() : 'visible',
          textOverflow: textOverflowMatch ? textOverflowMatch[1].toLowerCase() : 'clip',
          borderLeftWidth: '0px',
          borderRightWidth: '0px',
          pointerEvents: 'auto',
          fontSize: '16px',
        };
      };

      const probeFn = new Function(
        'window',
        'document',
        'getComputedStyle',
        'matchMedia',
        `return ${buildDeviceMatrixProbe(36, 16)};`,
      );
      const result = probeFn(win, doc, getStyle, () => ({ matches: false })) as {
        smallTargets: Array<{ width: number; height: number; label: string }>;
        smallCount: number;
        clippedText: Array<{ text: string; scrollWidth: number; clientWidth: number }>;
        clippedContainers: Array<{ tag: string; overflowPx: number; text: string }>;
      };

      assert.equal(result.smallCount, 1);
      assert.deepEqual(result.smallTargets, [{ width: 20, height: 40, label: 'Go' }]);

      assert.equal(result.clippedText.length, 1);
      assert.equal(result.clippedText[0].text, 'Very long button label');

      assert.equal(result.clippedContainers.length, 1);
      assert.equal(result.clippedContainers[0].tag, 'section');
      assert.equal(result.clippedContainers[0].text, 'Clipped child text');
      assert.equal(result.clippedContainers[0].overflowPx, 60);
    } finally {
      await win.happyDOM.close();
    }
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
