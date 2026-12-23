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
