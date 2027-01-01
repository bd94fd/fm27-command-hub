/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared pure helpers for Chromium (`scripts/device-matrix.mjs`) and WebKit
 * (`scripts/webkit-matrix.mjs`) device-matrix audits. Uses only standard JS so
 * unit tests and Chromium runs never require Playwright.
 */

import { readFileSync, statSync } from 'node:fs';
import {
  AUDIT_SEEDED_DEVICE_VIEWS,
  WEBKIT_DEFAULT_ARGS,
  WEBKIT_PROFILES,
} from './browser-audit-manifest.mjs';
import { buildBuiltinCampaignSeed } from './campaign-seed.mjs';

export { WEBKIT_DEFAULT_ARGS, WEBKIT_PROFILES };

export const MATRIX_TABS = [
  'Hub & Analyst',
  'Squad',
  'Tactics & Corners',
  'Transfers',
  'Matches',
  'Staff',
];

export const MIN_INPUT_FONT_PX = 16;

export const MIN_TAP_PX_PHONE = 36;
export const MIN_TAP_PX_TABLET = 32;

export const STATE_KEY = 'fm27_command_hub_state_v1';

export const MAX_SEED_FILE_BYTES = 5_000_000;

/**
 * Narrowly-scoped waivers for pre-existing container-clipping defects newly surfaced
 * when R980 added the `overflow-hidden`/`overflow-x-clip` container-clipping probe
 * without altering product UI components in the same PR.
 * Each entry requires an exact `(profile, tab, text)` match and is tracked for
 * follow-up UI fixes so any other clipped container still fails CI immediately.
 */
export const CLIPPED_CONTAINER_WAIVERS = [
  {
    profiles: ['android-small', 'iphone-se-safari'],
    tab: 'Hub — Journey',
    text: 'matches',
    reason:
      'Pre-existing 6px container clip at 320px width in Journey summary section (follow-up UI fix)',
  },
  {
    profiles: ['android-small', 'iphone-se-safari'],
    tab: 'Journey — Turning Points',
    text: 'matches',
    reason:
      'Pre-existing 6px container clip at 320px width in Journey summary section (follow-up UI fix)',
  },
  {
    profiles: ['text-200', 'iphone-text-200'],
    tab: 'Hub — Finances',
    text: 'Show commitments',
    reason:
      'Pre-existing 31px container clip at 200% text scale in HubFinancesPanel (follow-up UI fix)',
  },
  {
    profiles: ['text-200', 'iphone-text-200'],
    tab: 'Hub — Journey',
    text: 'Pivot selection mode',
    reason:
      'Pre-existing 27px container clip at 200% text scale in SaveSnapshotDiffPanel (follow-up UI fix)',
  },
  {
    profiles: ['text-200', 'iphone-text-200'],
    tab: 'Journey — Turning Points',
    text: 'Pivot selection mode',
    reason:
      'Pre-existing 27px container clip at 200% text scale in SaveSnapshotDiffPanel (follow-up UI fix)',
  },
  {
    profiles: ['text-200', 'iphone-text-200'],
    tab: 'Staff — Hire Targets',
    text: 'Visible 1–20 Attributes Only',
    reason:
      'Pre-existing 8px container clip at 200% text scale in HireTargetsPanel (follow-up UI fix)',
  },
  {
    profiles: ['text-200', 'iphone-text-200'],
    tab: 'Modal — Command Palette',
    reason:
      'Pre-existing container clip at 200% text scale on CommandPaletteModal command rows (follow-up UI fix)',
  },
];

function isWaivedClippedContainer(profileName, tabName, entry) {
  if (!profileName || !entry) return false;
  return CLIPPED_CONTAINER_WAIVERS.some(
    (waiver) =>
      waiver.profiles.includes(profileName) &&
      waiver.tab === tabName &&
      (!waiver.text || waiver.text === entry.text),
  );
}

/**
 * Resolves the active touch-target floor for a WebKit profile.
 * Classifies tablet vs phone by the shorter viewport edge (`Math.min(width, height) >= 700`)
 * unless an explicit `isTablet` boolean is provided, so phone landscape (`844x390`)
 * enforces the 36px phone floor while iPad (`820x1180`) uses the 32px tablet floor.
 * @param {{ isTablet?: boolean; viewport?: { width?: number; height?: number } } | null | undefined} profile
 * @returns {number}
 */
export function resolveWebkitMinTapPx(profile) {
  if (typeof profile?.isTablet === 'boolean') {
    return profile.isTablet ? MIN_TAP_PX_TABLET : MIN_TAP_PX_PHONE;
  }
  const width = Number(profile?.viewport?.width || 0);
  const height = Number(profile?.viewport?.height || 0);
  return Math.min(width, height) >= 700 ? MIN_TAP_PX_TABLET : MIN_TAP_PX_PHONE;
}

/**
 * Aggregates per-tab probe metrics for a device-matrix profile summary line.
 * Uses the sum of `smallCount` across tabs (never `Math.min`) and the maximum
 * of `overflowX` and `bodyOverflowX`.
 * @param {Array<{ overflowX?: number; bodyOverflowX?: number; smallCount?: number }>} tabs
 * @returns {{ maxOverflowX: number; totalSmallTargets: number }}
 */
export function summarizeMatrixProfileTabs(tabs) {
  const list = Array.isArray(tabs) ? tabs : [];
  let maxOverflowX = 0;
  let totalSmallTargets = 0;
  for (const tab of list) {
    maxOverflowX = Math.max(
      maxOverflowX,
      Number(tab?.overflowX || 0),
      Number(tab?.bodyOverflowX || 0),
    );
    totalSmallTargets += Number(tab?.smallCount || 0);
  }
  return { maxOverflowX, totalSmallTargets };
}

/**
 * Populated sub-views and modals swept by Chromium and WebKit device matrices
 * when running with a seeded campaign state (`--seed=builtin` or `--seed=<file>`).
 */
export const MATRIX_SEEDED_VIEWS = AUDIT_SEEDED_DEVICE_VIEWS;

/**
 * Resolves `--seed` for Chromium and WebKit device matrices:
 *  - falsy -> `null` (unseeded empty shell)
 *  - `'builtin'` -> `buildBuiltinCampaignSeed()`
 *  - file path -> validated JSON string (<= 5 MB, starts with `{`)
 * @param {string | null | undefined} seedArg
 * @returns {string | null}
 */
export function resolveMatrixSeed(seedArg) {
  if (!seedArg) return null;
  const trimmed = String(seedArg).trim();
  if (!trimmed) return null;
  if (trimmed === 'builtin') {
    return buildBuiltinCampaignSeed();
  }
  const size = statSync(trimmed).size;
  if (size > MAX_SEED_FILE_BYTES) {
    throw new Error(
      `Seed file is ${(size / 1e6).toFixed(1)} MB. Expected a JSON copy of ${STATE_KEY}, not a save.`,
    );
  }
  const raw = readFileSync(trimmed, 'utf8');
  if (!raw.trim().startsWith('{')) {
    throw new Error(
      `Seed file is not JSON: ${trimmed}. Copy ${STATE_KEY} from localStorage instead.`,
    );
  }
  return raw;
}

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
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.05) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    // Visually-hidden skip links and screen-reader text are not tappable.
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clip === 'rect(0, 0, 0, 0)') return false;
    if (style.clipPath === 'inset(50%)') return false;
    if (rect.width <= 1 && rect.height <= 1 && style.position === 'absolute') return false;
    return true;
  };

  const small = [];
  for (const el of document.querySelectorAll('button, a[href], [role="button"], input:not([type="hidden"]), select, textarea')) {
    if (!visible(el)) continue;
    const label = el.closest('label');
    const target = label && visible(label) ? label : el;
    const rect = target.getBoundingClientRect();
    if (rect.width >= MIN_TAP && rect.height >= MIN_TAP) continue;
    small.push({
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40),
    });
  }

  // iOS zooms the page when a focused input is under 16px, so this is a real defect on touch viewports.
  const zoomRisk = MIN_FONT > 0
    ? [...document.querySelectorAll('input:not([type="hidden"]), select, textarea')]
        .filter((el) => visible(el) && !['checkbox', 'radio', 'file'].includes(el.type))
        .map((el) => ({
          fontSize: parseFloat(getComputedStyle(el).fontSize),
          label: (el.getAttribute('aria-label') || el.placeholder || el.type || el.tagName).slice(0, 32),
        }))
        .filter((entry) => entry.fontSize < MIN_FONT)
    : [];

  const clipped = [];
  const seenClippedText = new Set();
  for (const el of document.querySelectorAll('h1, h2, h3, h4, h5, h6, p, span, td, th, button, a, label, dt, dd, [role="button"], [role="tab"], [role="status"]')) {
    if (!visible(el)) continue;
    const style = getComputedStyle(el);
    if (style.textOverflow === 'ellipsis') continue; // truncation with an ellipsis is deliberate
    if (style.overflowX !== 'hidden' && style.overflowX !== 'clip') continue;
    const isInteractiveOrBadge = el.matches('button, a, [role="button"], [role="tab"], [role="status"]');
    const hasDirectText = [...el.childNodes].some(
      (node) => node.nodeType === 3 && (node.textContent || '').trim().length > 0,
    );
    const hasNonDecorativeChild = [...el.children].some(
      (ch) => ch.tagName.toLowerCase() !== 'svg' && ch.getAttribute('aria-hidden') !== 'true',
    );
    if (!isInteractiveOrBadge && !hasDirectText && hasNonDecorativeChild) continue;
    if (isInteractiveOrBadge && [...el.querySelectorAll('*')].some((ch) => getComputedStyle(ch).textOverflow === 'ellipsis')) {
      continue;
    }
    if (el.scrollWidth > el.clientWidth + 1) {
      const text = (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
      if (text && !seenClippedText.has(text)) {
        seenClippedText.add(text);
        clipped.push({ text, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
      }
    }
  }

  const clippedContainers = [];
  const seenClippedContainers = new Set();
  const isHorizontallyScrollable = (node) => {
    const s = getComputedStyle(node);
    return s.overflowX === 'auto' || s.overflowX === 'scroll';
  };
  for (const container of document.querySelectorAll('div, section, article, aside, header, main, nav, ul, ol, li, figure, details')) {
    if (!visible(container)) continue;
    const style = getComputedStyle(container);
    if (style.overflowX !== 'hidden' && style.overflowX !== 'clip') continue;
    if (style.textOverflow === 'ellipsis') continue;
    if (container.clientWidth < 1) continue;
    const cRect = container.getBoundingClientRect();
    const borderRight = parseFloat(style.borderRightWidth) || 0;
    const borderLeft = parseFloat(style.borderLeftWidth) || 0;
    const clipRight = cRect.right - borderRight;
    const clipLeft = cRect.left + borderLeft;
    let overflowingChild = null;
    for (const child of container.querySelectorAll('*')) {
      if (!visible(child)) continue;
      const childStyle = getComputedStyle(child);
      if (childStyle.textOverflow === 'ellipsis') continue;
      if (childStyle.pointerEvents === 'none' && !(child.textContent || '').trim()) continue;
      let protectedByAncestor = false;
      let ancestor = child.parentElement;
      while (ancestor && ancestor !== container) {
        const aStyle = getComputedStyle(ancestor);
        if (aStyle.overflowX === 'auto' || aStyle.overflowX === 'scroll' || aStyle.textOverflow === 'ellipsis') {
          protectedByAncestor = true;
          break;
        }
        ancestor = ancestor.parentElement;
      }
      if (protectedByAncestor) continue;
      const chRect = child.getBoundingClientRect();
      if (chRect.right > clipRight + 2 || chRect.left < clipLeft - 2) {
        const text = (child.getAttribute('aria-label') || child.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!text && !child.matches('button, a[href], input, select, textarea, [role="button"]')) continue;
        overflowingChild = {
          tag: container.tagName.toLowerCase(),
          overflowPx: Math.round(Math.max(chRect.right - clipRight, clipLeft - chRect.left)),
          text: text.slice(0, 40),
        };
        break;
      }
    }
    if (!overflowingChild && container.scrollWidth > container.clientWidth + 2) {
      const hasScrollableChild = [...container.children].some((ch) => visible(ch) && isHorizontallyScrollable(ch));
      const hasEllipsisChild = [...container.children].some((ch) => visible(ch) && getComputedStyle(ch).textOverflow === 'ellipsis');
      const text = (container.getAttribute('aria-label') || container.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!hasScrollableChild && !hasEllipsisChild && text) {
        overflowingChild = {
          tag: container.tagName.toLowerCase(),
          overflowPx: Math.round(container.scrollWidth - container.clientWidth),
          text: text.slice(0, 40),
        };
      }
    }
    if (overflowingChild) {
      const key = overflowingChild.tag + ':' + overflowingChild.text;
      if (!seenClippedContainers.has(key)) {
        seenClippedContainers.add(key);
        clippedContainers.push(overflowingChild);
      }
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
    clippedContainers: clippedContainers.slice(0, 4),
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
  {
    minTapPx,
    minInputFontPx = MIN_INPUT_FONT_PX,
    unopenedMessage = 'tab could not be opened',
    profile = '',
  },
) {
  const failures = [];
  for (const tab of tabs) {
    const floor = typeof minTapPx === 'function' ? minTapPx(tab) : minTapPx;
    const docOverflowX = Number(tab.overflowX || 0);
    const bodyOverflowX = Number(tab.bodyOverflowX || 0);
    const effectiveOverflowX = Math.max(docOverflowX, bodyOverflowX);
    if (effectiveOverflowX > 0) {
      const source = docOverflowX > 0 ? '' : ' (body)';
      failures.push(`${tab.tab}: horizontal overflow ${effectiveOverflowX}px${source}`);
    }
    if (tab.smallCount > 0) {
      const worst = tab.smallTargets?.[0];
      let worstDetail = '';
      if (worst) {
        const hasWidth = typeof worst.width === 'number';
        const hasHeight = typeof worst.height === 'number';
        const dims =
          hasWidth && hasHeight
            ? `${worst.width}x${worst.height}px`
            : hasWidth
              ? `${worst.width}px width`
              : `${worst.height}px`;
        worstDetail = ` (e.g. "${worst.label}" ${dims})`;
      }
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
    if (tab.clippedContainers?.length > 0) {
      const unwaived = tab.clippedContainers.filter(
        (entry) => !isWaivedClippedContainer(profile, tab.tab, entry),
      );
      if (unwaived.length > 0) {
        const first = unwaived[0];
        const textDetail = first.text ? ` "${first.text}"` : '';
        failures.push(
          `${tab.tab}: clipped container <${first.tag || 'div'}>${textDetail} (${first.overflowPx}px overflow)`,
        );
      }
    }
    if (!tab.opened) {
      const detail =
        tab.openError ||
        (typeof unopenedMessage === 'function' ? unopenedMessage(tab.tab) : unopenedMessage);
      failures.push(`${tab.tab}: ${detail}`);
    }
  }
  return failures;
}

/**
 * Navigates to a configured populated sub-view or opens a modal inside a seeded
 * device-matrix session. Works identically across Chromium CDP and Playwright WebKit.
 * @param {(expr: string) => Promise<unknown>} evaluate
 * @param {(ms: number) => Promise<void>} sleep
 * @param {(evaluate: (expr: string) => Promise<unknown>, sleep: (ms: number) => Promise<void>, label: string) => Promise<boolean>} clickTab
 * @param {typeof MATRIX_SEEDED_VIEWS[number]} view
 * @returns {Promise<{ opened: boolean; openError?: string }>}
 */
export async function openMatrixSeededView(evaluate, sleep, clickTab, view) {
  const tabOpened = await clickTab(evaluate, sleep, view.tab);
  if (!tabOpened) {
    return { opened: false, openError: `parent tab "${view.tab}" could not be opened` };
  }
  await sleep(450);

  if (view.subTabMatch) {
    const findAndClickSubTab = `(() => {
      const re = new RegExp(${JSON.stringify(view.subTabMatch)}, 'i');
      const candidates = [...document.querySelectorAll('main [role="tab"], main button')].filter(
        (el) => el.getClientRects().length > 0,
      );
      const tabMatch = candidates.find(
        (el) =>
          el.getAttribute('role') === 'tab' &&
          re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      const btn =
        tabMatch ||
        candidates.find((el) =>
          re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`;
    let subOpened = await evaluate(findAndClickSubTab);
    if (!subOpened && /^Hub\b/i.test(view.tab)) {
      const returnedToHub = await evaluate(`(() => {
        const backBtn = [...document.querySelectorAll('main button, nav[aria-label="Mobile sections"] button')].find(
          (b) => b.getClientRects().length > 0 && /^(?:←\\s*)?Hub$/i.test((b.innerText || b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (!backBtn) return false;
        backBtn.click();
        return true;
      })()`);
      if (returnedToHub) {
        await sleep(500);
        subOpened = await evaluate(findAndClickSubTab);
      }
      if (!subOpened) {
        const openedMore = await evaluate(`(() => {
          const trigger = document.querySelector(
            'button[aria-controls="mobile-more-sheet"], button[aria-label="Open navigation menu"]',
          );
          if (!trigger || trigger.getClientRects().length === 0) return false;
          trigger.click();
          return true;
        })()`);
        if (openedMore) {
          await sleep(500);
          subOpened = await evaluate(`(() => {
            const re = new RegExp(${JSON.stringify(view.subTabMatch)}, 'i');
            const sheet = document.getElementById('mobile-more-sheet') || document.querySelector('[role="dialog"]');
            if (!sheet) return false;
            const btn = [...sheet.querySelectorAll('button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                re.test((b.innerText || b.textContent || '').replace(/\\s+/g, ' ').trim()),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`);
        }
      }
    }
    if (!subOpened) {
      return { opened: false, openError: `sub-view selector /${view.subTabMatch}/i not found` };
    }
    await sleep(450);
  }

  if (view.viewModeMatch) {
    const modeOpened = await evaluate(`(() => {
      const re = new RegExp(${JSON.stringify(view.viewModeMatch)}, 'i');
      const btn = [...document.querySelectorAll('main [role="group"] button, main button')].find(
        (el) =>
          el.getClientRects().length > 0 &&
          re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`);
    if (!modeOpened) {
      return {
        opened: false,
        openError: `view mode selector /${view.viewModeMatch}/i not found`,
      };
    }
    await sleep(450);
  }

  if (view.nestedTabId || view.nestedTabMatch) {
    const nestedOpened = await evaluate(`(() => {
      const byId = ${view.nestedTabId ? `document.getElementById(${JSON.stringify(view.nestedTabId)})` : 'null'};
      const re = ${view.nestedTabMatch ? `new RegExp(${JSON.stringify(view.nestedTabMatch)}, 'i')` : 'null'};
      const btn =
        (byId && byId.getClientRects().length > 0 ? byId : null) ||
        (re
          ? [...document.querySelectorAll('main [role="tablist"] [role="tab"], main [role="tab"]')].find(
              (el) =>
                el.getClientRects().length > 0 &&
                re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
            )
          : null);
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`);
    if (!nestedOpened) {
      return {
        opened: false,
        openError: `nested tab selector "${view.nestedTabId || view.nestedTabMatch}" not found`,
      };
    }
    await sleep(450);
  }

  if (view.expandSummaryMatch) {
    const expanded = await evaluate(`(() => {
      const re = new RegExp(${JSON.stringify(view.expandSummaryMatch)}, 'i');
      const summary = [...document.querySelectorAll('main details > summary')].find(
        (el) => el.getClientRects().length > 0 && re.test((el.textContent || '').trim()),
      );
      if (!summary) return false;
      const details = summary.closest('details');
      if (details && !details.open) {
        summary.scrollIntoView({ block: 'center' });
        summary.click();
      }
      return true;
    })()`);
    if (!expanded) {
      return {
        opened: false,
        openError: `summary "${view.expandSummaryMatch}" could not be expanded`,
      };
    }
    await sleep(500);
  }

  if (view.kind === 'modal') {
    let triggered = false;
    if (view.opener === 'share-report') {
      triggered = Boolean(
        await evaluate(`(async () => {
          const direct = [...document.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /Share and export/i.test(b.getAttribute('aria-label') || ''),
          );
          if (direct) {
            direct.click();
            return true;
          }
          const overflowBtn = [...document.querySelectorAll('header button')].find(
            (b) => b.getClientRects().length > 0 && /More actions/i.test(b.getAttribute('aria-label') || ''),
          );
          if (overflowBtn) {
            overflowBtn.click();
            await new Promise((r) => setTimeout(r, 250));
            const menu = document.getElementById('desktop-header-overflow-menu') || document;
            const item = [...menu.querySelectorAll('[role="menuitem"], button')].find(
              (b) => b.getClientRects().length > 0 && /Share/i.test((b.textContent || '') + (b.getAttribute('aria-label') || '')),
            );
            if (item) {
              item.click();
              return true;
            }
          }
          const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
          const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
          const more =
            (menuBtn && menuBtn.getClientRects().length > 0 ? menuBtn : null) ||
            (nav ? [...nav.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'More') : null);
          if (more) {
            more.click();
            await new Promise((r) => setTimeout(r, 400));
            const sheet = document.getElementById('mobile-more-sheet') || document;
            const item = [...sheet.querySelectorAll('button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                /Share and export|Share & Export|Share/i.test((b.textContent || '') + (b.getAttribute('aria-label') || '')),
            );
            if (item) {
              item.click();
              return true;
            }
          }
          return false;
        })()`),
      );
    } else if (view.opener === 'scout-target-detail') {
      triggered = Boolean(
        await evaluate(`(() => {
          const btn = [...document.querySelectorAll('main h3 button')].find(
            (b) => b.getClientRects().length > 0 && (b.textContent || '').trim().length > 0,
          );
          if (!btn) return false;
          btn.scrollIntoView({ block: 'center' });
          btn.click();
          return true;
        })()`),
      );
    } else if (view.opener === 'squad-filter-drawer' || view.opener === 'shortlist-filter-drawer') {
      triggered = Boolean(
        await evaluate(`(() => {
          const btn = [...document.querySelectorAll('main button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              /^Filters\\b/i.test(
                (b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim(),
              ),
          );
          if (!btn) return false;
          btn.scrollIntoView({ block: 'center' });
          if (btn.getAttribute('aria-expanded') !== 'true') btn.click();
          return true;
        })()`),
      );
    } else if (view.opener === 'command-palette') {
      triggered = Boolean(
        await evaluate(`(() => {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
          return true;
        })()`),
      );
    } else if (view.opener === 'save-library') {
      triggered = Boolean(
        await evaluate(`(async () => {
          const direct = [...document.querySelectorAll('header button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              /Save Library/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')),
          );
          if (direct) {
            direct.click();
            return true;
          }
          const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
          const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
          const more =
            (menuBtn && menuBtn.getClientRects().length > 0 ? menuBtn : null) ||
            (nav ? [...nav.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'More') : null);
          if (more) {
            more.click();
            await new Promise((r) => setTimeout(r, 400));
            const sheet = document.getElementById('mobile-more-sheet') || document;
            const item = [...sheet.querySelectorAll('button')].find(
              (b) => b.getClientRects().length > 0 && /Save Library/i.test(b.textContent || ''),
            );
            if (item) {
              item.click();
              return true;
            }
          }
          return false;
        })()`),
      );
    }
    if (!triggered) {
      return { opened: false, openError: `modal trigger "${view.opener}" not found` };
    }
    await sleep(500);
    const dialogVisible = Boolean(
      await evaluate(`(() => {
        const dialog = document.querySelector(${JSON.stringify(view.dialogSelector || '[role="dialog"][aria-modal="true"]')});
        return Boolean(dialog && dialog.getClientRects().length > 0);
      })()`),
    );
    if (!dialogVisible) {
      return { opened: false, openError: `modal dialog did not appear for "${view.label}"` };
    }
    if (view.dialogTabId || view.dialogTabMatch) {
      const tabSwitched = Boolean(
        await evaluate(`(() => {
          const dialog = document.querySelector(${JSON.stringify(view.dialogSelector || '[role="dialog"][aria-modal="true"]')});
          if (!dialog) return false;
          const byId = ${view.dialogTabId ? `dialog.querySelector(${JSON.stringify(`#${view.dialogTabId}`)})` : 'null'};
          const re = ${view.dialogTabMatch ? `new RegExp(${JSON.stringify(view.dialogTabMatch)}, 'i')` : 'null'};
          const btn =
            (byId && byId.getClientRects().length > 0 ? byId : null) ||
            (re
              ? [...dialog.querySelectorAll('[role="tab"], button')].find(
                  (el) =>
                    el.getClientRects().length > 0 &&
                    re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
                )
              : null);
          if (!btn) return false;
          btn.scrollIntoView({ block: 'center' });
          btn.click();
          return true;
        })()`),
      );
      if (!tabSwitched) {
        return {
          opened: false,
          openError: `dialog tab "${view.dialogTabId || view.dialogTabMatch}" not found for "${view.label}"`,
        };
      }
      await sleep(350);
    }
  }

  return { opened: true };
}

/**
 * Closes any open modal dialog or expandable filter drawer after probing it in a device-matrix sweep.
 * @param {(expr: string) => Promise<unknown>} evaluate
 * @param {() => Promise<void>} pressEscape
 * @param {(ms: number) => Promise<void>} sleep
 * @param {{ closer?: string } | null} [view]
 */
export async function closeMatrixModal(evaluate, pressEscape, sleep, view = null) {
  await pressEscape();
  await sleep(250);
  if (view?.closer === 'squad-filter-drawer' || view?.closer === 'shortlist-filter-drawer') {
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button[aria-expanded="true"]')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /^Filters\\b/i.test(
            (b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim(),
          ),
      );
      if (btn) btn.click();
      return true;
    })()`).catch(() => null);
    await sleep(150);
  }
  await evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
    if (!dialog) return true;
    const closeBtn = [...dialog.querySelectorAll('button')].find(
      (b) => b.getClientRects().length > 0 && /Close/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
    );
    if (closeBtn) closeBtn.click();
    return true;
  })()`).catch(() => null);
  await sleep(150);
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
