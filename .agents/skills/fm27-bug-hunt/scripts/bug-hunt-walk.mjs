#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Repeatable real-save bug walk for FM27 Command Hub (R55 / R59 / R65).
 * Clears browser storage from the browser side, verifies clean first-run boot,
 * imports a real .fm save, walks all six sections and core overlays, and
 * records console errors, failed HTTP requests, and broken UI states.
 *
 * Usage:
 *   npm run build
 *   NODE_ENV=production PORT=12000 npm start
 *   npm run bug:hunt -- --save=.agents_tmp/uploads/auto_save.fm
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  clickTab,
  connect,
  fetchJson,
  FM_FILE_INPUT_SELECTOR,
  SAVE_HYDRATED_MARKER_EXPR,
  sleep,
  startBrowser,
  TAB_TARGETS,
} from '../../../../scripts/lib/browser.mjs';

const TABS = Object.keys(TAB_TARGETS);
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function parseArgs(argv) {
  const parseViewportItem = (item) => {
    const [w, h] = item.trim().toLowerCase().split('x').map(Number);
    if (!w || !h) throw new Error(`Invalid viewport: ${item}`);
    return { name: `${w}x${h}`, width: w, height: h, mobile: w <= 600 };
  };
  const args = {
    url: process.env.BUG_HUNT_URL || 'http://localhost:12000',
    cdp: process.env.CDP_URL || 'http://127.0.0.1:9222',
    save: null,
    viewport: { name: '390x844', width: 390, height: 844, mobile: true },
    viewports: [{ name: '390x844', width: 390, height: 844, mobile: true }],
    out: '.agents_tmp/bug-hunt',
    json: false,
    timeout: 420000,
    help: false,
  };
  for (const raw of argv.slice(2)) {
    const eq = raw.indexOf('=');
    const key = eq === -1 ? raw : raw.slice(0, eq);
    const value = eq === -1 ? undefined : raw.slice(eq + 1);
    if (key === '--url' && value) args.url = value;
    else if (key === '--cdp' && value) args.cdp = value;
    else if (key === '--save' && value) args.save = value;
    else if (key === '--out' && value) args.out = value;
    else if (key === '--timeout' && value) args.timeout = Number(value);
    else if (key === '--viewports' && value) {
      args.viewports = value.split(',').map(parseViewportItem);
      args.viewport = args.viewports[0];
    } else if (key === '--viewport' && value) {
      args.viewport = parseViewportItem(value);
      args.viewports = [args.viewport];
    } else if (key === '--json') args.json = true;
    else if (key === '--help' || key === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${raw}`);
  }
  return args;
}

function resolveChromeBinary() {
  if (process.env.CHROME_BIN) return;
  for (const candidate of ['chromium', 'google-chrome', 'chromium-browser']) {
    try {
      const found = execFileSync('which', [candidate], { encoding: 'utf8' }).trim();
      if (found) {
        process.env.CHROME_BIN = found;
        return;
      }
    } catch {
      // try next candidate
    }
  }
}

function findNewestSave(explicitPath) {
  if (explicitPath) {
    const abs = resolve(explicitPath);
    if (!existsSync(abs)) throw new Error(`Save file not found: ${abs}`);
    return abs;
  }
  const dir = resolve('.agents_tmp/uploads');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.fm'))
    .map((f) => {
      const full = join(dir, f);
      return { full, mtime: statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return files[0]?.full ?? null;
}

async function ensureBrowser(cdp) {
  try {
    await fetchJson(`${cdp}/json/version`);
    return null;
  } catch {
    resolveChromeBinary();
    return startBrowser(cdp);
  }
}

async function clearBrowserState(client, origin) {
  await client.send('Network.enable');
  await client.send('Network.setCacheDisabled', { cacheDisabled: true });
  await client.send('Storage.clearDataForOrigin', {
    origin,
    storageTypes: 'all',
  });
}

async function applyViewport(client, vp) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: vp.mobile ? 2 : 1,
    mobile: vp.mobile,
  });
  await client.send('Emulation.setTouchEmulationEnabled', {
    enabled: vp.mobile,
    maxTouchPoints: vp.mobile ? 5 : 1,
  });
  if (vp.mobile) {
    await client.send('Network.setUserAgentOverride', { userAgent: MOBILE_UA });
  }
}

const INSPECT_SURFACE_EXPRESSION = `(() => {
  const main = document.querySelector('main');
  const text = (main?.innerText || document.body?.innerText || '').trim();
  const compact = text.replace(/\\s+/g, ' ');
  const brokenTokens = [];
  if (/\\bNaN\\b/.test(compact)) brokenTokens.push('NaN');
  if (/\\bundefined\\b/.test(compact)) brokenTokens.push('undefined');
  if (/\\[object Object\\]/.test(compact)) brokenTokens.push('[object Object]');
  if (/something went wrong|unexpected error|error boundary/i.test(compact)) {
    brokenTokens.push('error-boundary');
  }
  const hasMain = Boolean(main);
  const textLength = compact.length;
  const heading = (main?.querySelector('h1, h2')?.textContent || '').trim().slice(0, 80);
  return {
    hasMain,
    textLength,
    emptySurface: textLength < 20,
    heading,
    brokenTokens,
  };
})()`;

function snapshotDelta(client, consoleStart, httpStart) {
  return {
    consoleErrors: client.consoleErrors.slice(consoleStart),
    httpErrors: client.httpErrors.slice(httpStart),
  };
}

async function runStep(client, name, action) {
  const consoleStart = client.consoleErrors.length;
  const httpStart = client.httpErrors.length;
  let error = null;
  let details = {};
  try {
    details = (await action()) || {};
  } catch (err) {
    error = err?.message || String(err);
  }
  const delta = snapshotDelta(client, consoleStart, httpStart);
  const surface = await client.evaluate(INSPECT_SURFACE_EXPRESSION).catch(() => ({
    hasMain: false,
    textLength: 0,
    emptySurface: true,
    heading: '',
    brokenTokens: ['inspect-failed'],
  }));

  const issues = [];
  if (error) issues.push({ severity: 'P0', kind: 'step-error', detail: error });
  for (const ce of delta.consoleErrors) {
    issues.push({ severity: 'P0', kind: 'console-error', detail: ce });
  }
  for (const he of delta.httpErrors) {
    issues.push({ severity: 'P1', kind: 'http-error', detail: he });
  }
  if (surface.emptySurface) {
    issues.push({
      severity: 'P0',
      kind: 'empty-surface',
      detail: 'Main surface rendered < 20 chars',
    });
  }
  for (const tok of surface.brokenTokens) {
    issues.push({
      severity: tok === 'error-boundary' ? 'P0' : 'P1',
      kind: 'broken-token',
      detail: `Rendered "${tok}" in visible UI`,
    });
  }

  return {
    step: name,
    ok: issues.length === 0,
    details,
    surface: {
      heading: surface.heading,
      textLength: surface.textLength,
    },
    issues,
  };
}

function renderMarkdown(report) {
  const lines = [
    `# FM27 Bug Hunt Walk`,
    ``,
    `- Generated: ${report.generatedAt}`,
    `- URL: ${report.url}`,
    `- Viewport: ${report.viewport.name}`,
    `- Save: ${report.save.name} (${report.save.sizeMB} MB)`,
    `- Result: **${report.summary.totalIssues === 0 ? 'CLEAN' : `${report.summary.totalIssues} ISSUE(S)`}** (P0: ${report.summary.p0}, P1: ${report.summary.p1}, P2: ${report.summary.p2})`,
    ``,
    `| Step | Status | Heading | Issues |`,
    `| --- | --- | --- | --- |`,
  ];
  for (const s of report.steps) {
    const issueText = s.issues.length
      ? s.issues.map((i) => `[${i.severity}] ${i.kind}: ${i.detail}`).join('; ')
      : 'None';
    lines.push(
      `| ${s.step} | ${s.ok ? 'PASS' : 'FAIL'} | ${s.surface.heading || '-'} | ${issueText} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: node bug-hunt-walk.mjs [--url=http://localhost:12000] [--save=path.fm] [--viewport=390x844] [--out=.agents_tmp/bug-hunt] [--json]',
    );
    return;
  }

  const savePath = findNewestSave(args.save);
  if (!savePath) {
    throw new Error(
      'No .fm save found. Pass --save=<path> or place a real save in .agents_tmp/uploads/.',
    );
  }
  const saveStat = statSync(savePath);
  const stopBrowser = await ensureBrowser(args.cdp);
  let client;

  try {
    client = await connect(args.cdp);
    const origin = new URL(args.url).origin;
    const viewportReports = [];

    for (const vp of args.viewports) {
      await clearBrowserState(client, origin);
      await applyViewport(client, vp);

      const steps = [];

      // 1. Clean first-run boot
      steps.push(
        await runStep(client, 'First-run boot (clean storage)', async () => {
          await client.navigate(args.url, 2000);
          const hasInput = await client.waitFor(
            `Boolean(document.querySelector(${JSON.stringify(FM_FILE_INPUT_SELECTOR)}))`,
            { timeout: 15000, label: '.fm file input' },
          );
          return { hasFileInput: Boolean(hasInput) };
        }),
      );

      // 2. Real .fm save import
      steps.push(
        await runStep(client, 'Import real .fm save', async () => {
          const started = Date.now();
          await client.setFileInput(FM_FILE_INPUT_SELECTOR, savePath);
          const hydratedCount = await client.waitFor(SAVE_HYDRATED_MARKER_EXPR, {
            timeout: args.timeout,
            interval: 1500,
            label: 'real save hydration',
          });
          // Wait for background Stage 4/4 sync pill to finish if still decoding
          await client
            .waitFor(
              `(() => {
                const body = (document.body?.innerText || '').replace(/\\s+/g, ' ');
                return !/Stage \\d\\/4|Finishing background decode|Loading fixtures/i.test(body);
              })()`,
              { timeout: 180000, interval: 2000, label: 'background decode completion' },
            )
            .catch(() => null);
          await sleep(1000);
          return { hydratedCount, importSeconds: Math.round((Date.now() - started) / 1000) };
        }),
      );

      // 3. Walk all 6 sections
      for (const tabLabel of TABS) {
        steps.push(
          await runStep(client, `Section: ${tabLabel}`, async () => {
            const switched = await clickTab(client.evaluate, sleep, tabLabel);
            if (!switched) throw new Error(`Failed to switch to section ${tabLabel}`);
            await sleep(500);
            return { switched };
          }),
        );
      }

      // 4. Walk core overlays: Menu / More sheet
      steps.push(
        await runStep(client, 'Overlay: Menu / More sheet', async () => {
          const opened = await client.evaluate(`(() => {
            const menuBtn = document.querySelector(
              'button[aria-controls="mobile-more-sheet"], button[aria-label="Open navigation menu"]',
            );
            if (menuBtn && menuBtn.getClientRects().length > 0) {
              menuBtn.click();
              return true;
            }
            const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
            const btn = nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More') : null;
            if (!btn) return false;
            btn.click();
            return true;
          })()`);
          if (opened) {
            await sleep(500);
            await client.pressEscape();
            await sleep(300);
          }
          return { opened };
        }),
      );

      // 5. Walk core overlays: Share & Export modal (header button on desktop or MobileMoreSheet on mobile)
      steps.push(
        await runStep(client, 'Overlay: Share & Export', async () => {
          const triggerMode = await client.evaluate(`(() => {
            const btn = [...document.querySelectorAll('button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                (/share/i.test(b.getAttribute('aria-label') || '') ||
                  /^Share$/i.test(b.textContent.trim())),
            );
            if (btn) {
              btn.click();
              return 'direct';
            }
            const menuBtn = document.querySelector(
              'button[aria-controls="mobile-more-sheet"], button[aria-label="Open navigation menu"]',
            );
            if (menuBtn && menuBtn.getClientRects().length > 0) {
              menuBtn.click();
              return 'opened-sheet';
            }
            return '';
          })()`);
          let opened = triggerMode === 'direct';
          if (triggerMode === 'opened-sheet') {
            await sleep(450);
            opened = Boolean(
              await client.evaluate(`(() => {
                const sheet = document.getElementById('mobile-more-sheet');
                if (!sheet) return false;
                const btn = [...sheet.querySelectorAll('button')].find((b) => /Share/i.test(b.textContent || ''));
                if (!btn) return false;
                btn.click();
                return true;
              })()`),
            );
          }
          if (opened) {
            await sleep(600);
            await client.pressEscape();
            await sleep(300);
          }
          return { opened };
        }),
      );

      // 6. Walk core overlays: Player Detail modal (from Squad)
      steps.push(
        await runStep(client, 'Overlay: Player Detail', async () => {
          await clickTab(client.evaluate, sleep, 'Squad');
          await sleep(500);
          const opened = await client.evaluate(`(() => {
            const main = document.querySelector('main');
            if (!main) return false;
            const rowBtn = [...main.querySelectorAll('button, tr[tabindex="0"], [role="button"]')].find(
              (el) =>
                el.getClientRects().length > 0 &&
                /★/.test(el.textContent || '') &&
                !/show all|show more|filter|sort|compare|export/i.test(el.textContent || ''),
            );
            if (!rowBtn) return false;
            rowBtn.click();
            return true;
          })()`);
          if (opened) {
            await sleep(700);
            await client.pressEscape();
            await sleep(300);
          }
          return { opened };
        }),
      );

      const allIssues = steps.flatMap((s) => s.issues);
      viewportReports.push({
        viewport: vp,
        summary: {
          stepsRun: steps.length,
          stepsPassed: steps.filter((s) => s.ok).length,
          totalIssues: allIssues.length,
          p0: allIssues.filter((i) => i.severity === 'P0').length,
          p1: allIssues.filter((i) => i.severity === 'P1').length,
          p2: allIssues.filter((i) => i.severity === 'P2').length,
        },
        steps,
      });
    }

    const combinedSteps = viewportReports.flatMap((r) =>
      r.steps.map((s) => ({ ...s, step: `[${r.viewport.name}] ${s.step}` })),
    );
    const allIssues = combinedSteps.flatMap((s) => s.issues);
    const report = {
      generatedAt: new Date().toISOString(),
      url: args.url,
      viewport: viewportReports[0].viewport,
      viewports: viewportReports,
      save: {
        name: basename(savePath),
        sizeMB: Number((saveStat.size / (1024 * 1024)).toFixed(1)),
      },
      summary: {
        stepsRun: combinedSteps.length,
        stepsPassed: combinedSteps.filter((s) => s.ok).length,
        totalIssues: allIssues.length,
        p0: allIssues.filter((i) => i.severity === 'P0').length,
        p1: allIssues.filter((i) => i.severity === 'P1').length,
        p2: allIssues.filter((i) => i.severity === 'P2').length,
      },
      steps: combinedSteps,
    };

    const outDir = resolve(args.out);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    const markdown = renderMarkdown(report);
    writeFileSync(join(outDir, 'report.md'), `${markdown}\n`);

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(markdown);
      console.log(
        `Saved report to ${join(outDir, 'report.json')} and ${join(outDir, 'report.md')}`,
      );
    }
  } finally {
    client?.close();
    stopBrowser?.();
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
