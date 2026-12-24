/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared pure helpers for Chromium (`scripts/device-matrix.mjs`) and WebKit
 * (`scripts/webkit-matrix.mjs`) device-matrix audits. Uses only standard JS so
 * unit tests and Chromium runs never require Playwright.
 */

export const MATRIX_TABS = [
  'Hub & Analyst',
  'Squad',
  'Tactics & Corners',
  'Transfers',
  'Matches',
  'Staff',
];

export const MIN_INPUT_FONT_PX = 16;

export const STATE_KEY = 'fm27_command_hub_state_v1';

/**
 * Parses CLI `--key` / `--key=value` flags against a per-script defaults map.
 * Rejects unknown flags so Chromium-only and WebKit-only option sets stay strict.
 */
export function parseMatrixArgs(argv, defaults) {
  const args = { ...defaults };
  for (const raw of argv.slice(2)) {
    const eqIndex = raw.indexOf('=');
    const rawKey = eqIndex === -1 ? raw : raw.slice(0, eqIndex);
    const value = eqIndex === -1 ? undefined : raw.slice(eqIndex + 1);
    const key = rawKey.replace(/^--/, '');
    if (!(key in args)) {
      throw new Error(`Unknown argument: ${raw}`);
    }
    if (typeof defaults[key] === 'boolean') {
      if (value !== undefined) {
        throw new Error(`Unknown argument: ${raw}`);
      }
      args[key] = true;
    } else if (value !== undefined) {
      args[key] = value;
    } else {
      throw new Error(`Unknown argument: ${raw}`);
    }
  }
  return args;
}

/**
 * Builds the canonical DOM layout/touch/zoom/clipped-text probe expression
 * executed in-page by both Chromium CDP and Playwright WebKit.
 */
export function buildDeviceMatrixProbe(minTapPx, minInputFontPx = MIN_INPUT_FONT_PX) {
  return `(() => {
  const MIN_TAP = ${Number(minTapPx)};
  const MIN_FONT = ${Number(minInputFontPx)};
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    if (rect.top > window.innerHeight || rect.bottom < 0) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    // Visually-hidden skip links and screen-reader text are not tappable.
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clip === 'rect(0, 0, 0, 0)') return false;
    if (rect.width <= 1 && rect.height <= 1 && style.position === 'absolute') return false;
    return true;
  };

  const small = [];
  for (const el of document.querySelectorAll('button, a[href], [role="button"], input:not([type="hidden"]), select, textarea')) {
    if (!visible(el)) continue;
    const label = el.closest('label');
    const target = label && visible(label) ? label : el;
    const rect = target.getBoundingClientRect();
    if (rect.height >= MIN_TAP) continue;
    small.push({
      height: Math.round(rect.height),
      label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40),
    });
  }

  // iOS zooms the page when a focused input is under 16px, so this is a real defect, not a preference.
  const zoomRisk = [...document.querySelectorAll('input:not([type="hidden"]), select, textarea')]
    .filter((el) => visible(el) && !['checkbox', 'radio', 'file'].includes(el.type))
    .map((el) => ({
      fontSize: parseFloat(getComputedStyle(el).fontSize),
      label: (el.getAttribute('aria-label') || el.placeholder || el.type || el.tagName).slice(0, 32),
    }))
    .filter((entry) => entry.fontSize < MIN_FONT);

  const clipped = [];
  for (const el of document.querySelectorAll('h1, h2, h3, p, span, td')) {
    if (!visible(el) || el.children.length > 0) continue;
    const style = getComputedStyle(el);
    if (style.textOverflow === 'ellipsis') continue; // truncation with an ellipsis is deliberate
    if (el.scrollWidth > el.clientWidth + 1 && style.overflowX !== 'visible') {
      clipped.push({ text: (el.textContent || '').trim().slice(0, 40), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
    }
  }

  return {
    viewportWidth: window.innerWidth,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    bodyOverflowX: document.body.scrollWidth - window.innerWidth,
    smallTargets: small.slice(0, 6),
    smallCount: small.length,
    zoomRiskInputs: zoomRisk.slice(0, 6),
    clippedText: clipped.slice(0, 4),
    rootFontSize: parseFloat(getComputedStyle(document.documentElement).fontSize),
    standalone: matchMedia('(display-mode: standalone)').matches,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
})()`;
}

const CLEAR_CACHES_EXPR = `(async () => {
  const registrations = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
  await Promise.all(registrations.map((registration) => registration.unregister()));
  const keys = (await caches?.keys?.()) ?? [];
  await Promise.all(keys.map((key) => caches.delete(key)));
  return true;
})()`;

/**
 * Unregisters service workers and deletes Cache Storage entries in the active
 * page context via an expression evaluator (`client.evaluate` or `(expr) => page.evaluate(expr)`).
 */
export async function clearBrowserCaches(evaluate) {
  try {
    return await evaluate(CLEAR_CACHES_EXPR);
  } catch {
    return null;
  }
}

/**
 * Formats per-tab layout, target-size, zoom-risk, clipped-text, and navigation
 * failure lines consistently across Chromium and WebKit device matrices.
 */
export function collectTabFailures(
  tabs,
  { minTapPx, minInputFontPx = MIN_INPUT_FONT_PX, unopenedMessage = 'tab could not be opened' },
) {
  const failures = [];
  for (const tab of tabs) {
    const floor = typeof minTapPx === 'function' ? minTapPx(tab) : minTapPx;
    if (tab.overflowX > 0) {
      failures.push(`${tab.tab}: horizontal overflow ${tab.overflowX}px`);
    }
    if (tab.smallCount > 0) {
      const worst = tab.smallTargets?.[0];
      const worstDetail = worst ? ` (e.g. "${worst.label}" ${worst.height}px)` : '';
      failures.push(`${tab.tab}: ${tab.smallCount} target(s) under ${floor}px${worstDetail}`);
    }
    if (tab.zoomRiskInputs?.length > 0) {
      failures.push(
        `${tab.tab}: input under ${minInputFontPx}px zooms on focus (${tab.zoomRiskInputs[0].fontSize}px)`,
      );
    }
    if (tab.clippedText?.length > 0) {
      failures.push(`${tab.tab}: clipped text "${tab.clippedText[0].text}"`);
    }
    if (!tab.opened) {
      const detail =
        typeof unopenedMessage === 'function' ? unopenedMessage(tab.tab) : unopenedMessage;
      failures.push(`${tab.tab}: ${detail}`);
    }
  }
  return failures;
}

export const GEMINI_API_KEY_ERROR_RE = /GEMINI_API_KEY/i;

/**
 * Classifies failing HTTP responses for Chromium and WebKit device matrices.
 * Only responses whose captured body explicitly indicates a missing
 * `GEMINI_API_KEY` are moved into `unexercised`; every other HTTP error
 * (including non-key `/api/fm27/` failures or evicted/empty bodies) remains a
 * real failure in `httpErrors`.
 * @param {Array<string | { status?: number; url?: string; line?: string; body?: string }>} entries
 * @param {{ maxEntries?: number }} [options]
 * @returns {{ unexercised: string[]; httpErrors: string[] }}
 */
export function classifyMatrixHttpErrors(entries, { maxEntries = 5 } = {}) {
  const unexercised = [];
  const httpErrors = [];
  for (const item of entries || []) {
    const isString = typeof item === 'string';
    const line = isString
      ? item
      : item?.line || `${item?.status ?? ''} ${String(item?.url || '').slice(0, 140)}`.trim();
    if (!line) continue;
    const body = isString ? '' : String(item?.body || '');
    if (GEMINI_API_KEY_ERROR_RE.test(body)) {
      unexercised.push(line);
    } else {
      httpErrors.push(line);
    }
  }
  return {
    unexercised: [...new Set(unexercised)].slice(0, maxEntries),
    httpErrors: [...new Set(httpErrors)].slice(0, maxEntries),
  };
}

/**
 * Reports Chromium or WebKit device-matrix results and computes `process.exitCode`
 * before branching between `--json` and text output so failing `--json` runs
 * always exit with code `1` while still printing valid JSON.
 * @template {{ failures?: string[] }} T
 * @param {T[]} results
 * @param {{
 *   json?: boolean;
 *   formatJsonPayload?: (profiles: T[]) => unknown;
 *   formatTextLines?: (entries: T[], failed: T[]) => string[];
 *   log?: (line: string) => void;
 *   setExitCode?: (code: number) => void;
 * }} [options]
 * @returns {{ exitCode: number; failedCount: number; totalCount: number }}
 */
export function reportMatrixResults(
  results,
  {
    json = false,
    formatJsonPayload = (profiles) => ({ profiles }),
    formatTextLines = () => [],
    log = console.log,
    setExitCode = (code) => {
      process.exitCode = code;
    },
  } = {},
) {
  const failed = results.filter((entry) => (entry.failures?.length ?? 0) > 0);
  const exitCode = failed.length === 0 ? 0 : 1;
  setExitCode(exitCode);

  if (json) {
    log(JSON.stringify(formatJsonPayload(results), null, 2));
  } else {
    for (const line of formatTextLines(results, failed)) {
      log(line);
    }
  }

  return {
    exitCode,
    failedCount: failed.length,
    totalCount: results.length,
  };
}

export const ANALYST_FALLBACK_NOTICE_RE =
  /offline briefing|answered locally|Analyst unavailable|GEMINI_API_KEY|failed/i;

/**
 * Evaluates whether the smoke-test Analyst turn produced a visible answer or a
 * plain-English fallback notice. An HTTP status alone (`chatStatus.length > 0`)
 * is never sufficient when nothing rendered in the transcript.
 * @param {{
 *   settled: unknown;
 *   postAnswerText?: string;
 *   baselineTextLen?: number;
 *   chatStatus?: number[];
 * }} params
 * @returns {{ passed: boolean; hasFallbackNotice: boolean; hasVisibleReply: boolean; detail: string }}
 */
export function evaluateSmokeAnalystAnswer({
  settled,
  postAnswerText = '',
  baselineTextLen = 0,
  chatStatus = [],
}) {
  const text = String(postAnswerText || '');
  const baseline = Number(baselineTextLen || 0);
  const hasFallbackNotice = ANALYST_FALLBACK_NOTICE_RE.test(text);
  const hasVisibleReply = text.length > baseline + 40;
  const passed = Boolean(settled && (hasFallbackNotice || hasVisibleReply));
  const statusDetail = chatStatus.length
    ? `chat API ${chatStatus.join(',')}`
    : 'no chat request seen';
  const detail = passed
    ? statusDetail
    : `${statusDetail}; no visible Analyst answer or fallback notice rendered`;
  return { passed, hasFallbackNotice, hasVisibleReply, detail };
}

/**
 * Records a required browser-gate check so missing selectors, unopened sheets,
 * or absent persistence never silently skip without failing the run.
 * @param {(name: string, pass: boolean, detail?: string) => void} check
 * @param {string} name
 * @param {unknown} condition
 * @param {string} [detail]
 * @returns {boolean}
 */
export function recordRequiredCheck(check, name, condition, detail = '') {
  const ok = Boolean(condition);
  check(name, ok, detail);
  return ok;
}
