#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Accessibility audit for the FM27 Command Hub (roadmap R30). Runs axe-core
 * against the production build in a real browser, then exercises the keyboard
 * paths axe cannot check: focus visibility, focus order, focus trap and return
 * in the player sheet, Escape on the mobile More sheet, and live regions.
 *
 *   npm run build
 *   NODE_ENV=production PORT=12000 npm start
 *   npm run a11y:audit                  # first run only, fast
 *   npm run a11y:audit -- --save=...    # also audit every tab with a save
 *   npm run a11y:audit -- --json
 *
 * Automated tools catch roughly a third of real barriers. A clean run here is
 * not WCAG conformance; the manual checklist in docs/accessibility.md still has
 * to be walked with a real screen reader and a keyboard.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  applyProfileEmulation,
  clickTab,
  connect,
  ensureBrowser,
  FM_FILE_INPUT_SELECTOR,
  reloadAndWait,
  SAVE_HYDRATED_MARKER_EXPR,
  sleep,
  TAB_TARGETS,
} from './lib/browser.mjs';
import { AUDIT_NESTED_TABLISTS, AUDIT_URL_SUB_PANELS } from './lib/browser-audit-manifest.mjs';
import { buildBuiltinCampaignSeed } from './lib/campaign-seed.mjs';
import { HEADING_HIERARCHY_AUDIT_EXPR } from './lib/heading-hierarchy.mjs';

const AXE_PATH = resolve(process.cwd(), 'node_modules/axe-core/axe.min.js');
const TABS = Object.keys(TAB_TARGETS);

const VIEWPORTS = {
  mobile: {
    name: 'mobile',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  },
  desktop: {
    name: 'desktop',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    userAgent: null,
  },
};

function parseArgs(argv) {
  const args = {
    url: process.env.A11Y_URL || 'http://localhost:12000',
    cdp: process.env.CDP_URL || 'http://127.0.0.1:9222',
    save: null,
    seed: null,
    profiles: ['desktop', 'mobile'],
    out: '.playwright-mcp/r30-a11y',
    json: false,
    timeout: 300000,
  };
  for (const raw of argv.slice(2)) {
    const [key, value] = raw.split('=');
    if (key === '--url') args.url = value;
    else if (key === '--cdp') args.cdp = value;
    else if (key === '--save') args.save = value;
    else if (key === '--seed') args.seed = value;
    else if (key === '--profile')
      args.profiles = value === 'both' ? ['desktop', 'mobile'] : [value];
    else if (key === '--out') args.out = value;
    else if (key === '--timeout') args.timeout = Number(value);
    else if (key === '--json') args.json = true;
    else if (key === '--help') args.help = true;
    else throw new Error(`Unknown argument ${raw}`);
  }
  return args;
}

const AXE_OPTIONS = {
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
};

const AXE_HEADING_ORDER_OPTIONS = {
  runOnly: { type: 'rule', values: ['heading-order'] },
};

const MIN_TARGET_CSS_PX = 24;
const TARGET_SIZE_TOLERANCE_PX = 0.1;

/**
 * Checks WCAG 2.2 SC 2.5.8 Target Size (Minimum): every visible interactive
 * control must measure at least 24x24 CSS px unless an SC 2.5.8 exception
 * applies (visually hidden sr-only skip links, inline prose links, or native
 * checkboxes/radios wrapped in a passing <label>).
 */
async function runTargetSizeChecks(client, label, results) {
  const raw = await client.evaluate(`(() => {
    const MIN_PX = ${MIN_TARGET_CSS_PX - TARGET_SIZE_TOLERANCE_PX};
    const selector = [
      'a[href]',
      'button',
      'input:not([type="hidden"])',
      'select',
      'textarea',
      'summary',
      '[role="button"]',
      '[role="link"]',
      '[role="tab"]',
      '[role="menuitem"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="switch"]',
      '[role="combobox"]',
      '[role="slider"]',
    ].join(', ');

    const isVisuallyHidden = (el, style, rect) => {
      if (el.classList.contains('sr-only')) return true;
      if (
        rect.width <= 1 &&
        rect.height <= 1 &&
        (style.overflow === 'hidden' || style.clip !== 'auto' || style.clipPath !== 'none')
      ) {
        return true;
      }
      return false;
    };

    const isInlineProseLink = (el, style) => {
      if (el.tagName !== 'A' && el.getAttribute('role') !== 'link') return false;
      if (style.display !== 'inline') return false;
      const parent = el.parentElement;
      if (!parent) return false;
      const hasSiblingText = [...parent.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent || '').trim().length > 0,
      );
      if (hasSiblingText) return true;
      return /^(P|LI|DD|DT|BLOCKQUOTE|FIGCAPTION)$/.test(parent.tagName);
    };

    const hasPassingLabelWrapper = (el) => {
      if (el.tagName !== 'INPUT') return false;
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type !== 'checkbox' && type !== 'radio') return false;
      const labels = new Set();
      const closestLabel = el.closest('label');
      if (closestLabel) labels.add(closestLabel);
      if (el.labels) {
        for (const lbl of el.labels) labels.add(lbl);
      }
      for (const lbl of labels) {
        const lblRect = lbl.getBoundingClientRect();
        if (lblRect.width >= MIN_PX && lblRect.height >= MIN_PX) return true;
      }
      return false;
    };

    const candidates = [...document.querySelectorAll(selector)];
    const violations = [];
    let checked = 0;

    for (const el of candidates) {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      if (el.getClientRects().length === 0) continue;
      const style = getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) === 0
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (isVisuallyHidden(el, style, rect)) continue;
      if (isInlineProseLink(el, style)) continue;
      if (hasPassingLabelWrapper(el)) continue;

      checked += 1;
      if (rect.width < MIN_PX || rect.height < MIN_PX) {
        const name = (
          el.getAttribute('aria-label') ||
          el.getAttribute('title') ||
          el.textContent ||
          el.tagName
        )
          .replace(/\\s+/g, ' ')
          .trim()
          .slice(0, 50);
        violations.push({
          tag: el.tagName.toLowerCase(),
          name,
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      }
    }

    return JSON.stringify({ checked, violations });
  })()`);

  const { checked, violations } = JSON.parse(raw);
  if (violations.length > 0) {
    const sample = violations
      .slice(0, 5)
      .map((v) => `${v.tag}("${v.name}") ${v.width}x${v.height}px`)
      .join(', ');
    results.push({
      profile: label.profile,
      check: 'target-size: WCAG 2.2 SC 2.5.8 (>= 24x24px)',
      ok: false,
      detail: `${violations.length} undersized control(s) on ${label.screen} — ${sample}`,
    });
  } else {
    results.push({
      profile: label.profile,
      check: 'target-size: all visible controls >= 24x24px',
      ok: true,
      detail: `${label.screen} (${checked} controls)`,
    });
  }
  return violations;
}

/**
 * Checks WCAG 2.2 SC 1.3.1 / G141 heading outline: queries h1-h6 elements
 * exposed to assistive technology (excluding display:none, visibility:hidden,
 * and aria-hidden="true", while keeping sr-only headings) and verifies that no
 * exposed heading increases its level by more than 1 from the previous heading.
 */
async function runHeadingOutlineChecks(client, label, results) {
  const raw = await client.evaluate(HEADING_HIERARCHY_AUDIT_EXPR);

  const {
    headingCount: checked,
    levelJumpViolations: violations,
    visualInversions: sizeInversions,
    undersizedH2,
  } = JSON.parse(raw);
  if (violations.length > 0) {
    const sample = violations
      .slice(0, 5)
      .map((v) => `${v.from}("${v.fromText}") -> ${v.to}("${v.toText}")`)
      .join(', ');
    results.push({
      profile: label.profile,
      check: 'heading-outline: WCAG 2.2 SC 1.3.1 (no skipped heading levels)',
      ok: false,
      detail: `${violations.length} skipped heading transition(s) on ${label.screen} — ${sample}`,
    });
  } else {
    results.push({
      profile: label.profile,
      check: 'heading-outline: no skipped heading levels',
      ok: true,
      detail: `${label.screen} (${checked} headings)`,
    });
  }

  if (sizeInversions.length > 0) {
    const sample = sizeInversions
      .slice(0, 5)
      .map(
        (v) =>
          `${v.higherTag}(${v.higherSize}px "${v.higherText}") < ${v.lowerTag}(${v.lowerSize}px "${v.lowerText}")`,
      )
      .join(', ');
    results.push({
      profile: label.profile,
      check: 'heading-scale: monotonic visual font sizes (H1 >= H2 >= H3 >= H4)',
      ok: false,
      detail: `${sizeInversions.length} visual size inversion(s) on ${label.screen} — ${sample}`,
    });
  } else {
    results.push({
      profile: label.profile,
      check: 'heading-scale: monotonic visual font sizes',
      ok: true,
      detail: `${label.screen} (${checked} headings)`,
    });
  }
  if (undersizedH2.length > 0) {
    const sample = undersizedH2
      .slice(0, 5)
      .map((v) => `${v.tag}(${v.fontSize}px "${v.text}") < 14px`)
      .join(', ');
    results.push({
      profile: label.profile,
      check: 'heading-scale: h2 >= 14px body text',
      ok: false,
      detail: `${undersizedH2.length} undersized h2 heading(s) on ${label.screen} — ${sample}`,
    });
  }
  return violations;
}

/**
 * Checks WCAG 2.2 SC 2.5.3 Label in Name (Level A): every visible interactive
 * control with visible text whose accessible name is overridden via aria-label
 * or aria-labelledby must contain its normalized visible text within its
 * accessible name (excluding sr-only and aria-hidden="true" descendants).
 */
async function runLabelInNameChecks(client, label, results) {
  const raw = await client.evaluate(`(() => {
    const selector = [
      'button',
      'a[href]',
      '[role="button"]',
      '[role="link"]',
      '[role="tab"]',
      '[role="menuitem"]',
      '[role="switch"]',
      '[role="checkbox"]',
      '[role="radio"]',
      'summary',
    ].join(', ');

    const isElementHidden = (el) => {
      if (el.getAttribute('aria-hidden') === 'true') return true;
      if (el.classList.contains('sr-only')) return true;
      const style = getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) === 0
      ) {
        return true;
      }
      const rect = el.getBoundingClientRect();
      if (
        rect.width <= 1 &&
        rect.height <= 1 &&
        (style.overflow === 'hidden' || style.clip !== 'auto' || style.clipPath !== 'none')
      ) {
        return true;
      }
      if (el.getClientRects().length === 0) return true;
      return false;
    };

    const collectVisibleText = (root) => {
      const parts = [];
      const walk = (node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = (node.textContent || '').trim();
          if (text) parts.push(text);
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const el = node;
        const tag = el.tagName;
        if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return;
        if (el !== root && isElementHidden(el)) return;
        for (const child of el.childNodes) {
          walk(child);
        }
      };
      walk(root);
      return parts.join(' ').replace(/\\s+/g, ' ').trim();
    };

    const normalize = (value) =>
      String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9%]+/g, ' ')
        .replace(/\\s+/g, ' ')
        .trim();

    const getExplicitAccessibleName = (el) => {
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const text = labelledBy
          .split(/\\s+/)
          .map((id) => document.getElementById(id)?.textContent || '')
          .join(' ')
          .replace(/\\s+/g, ' ')
          .trim();
        if (text) return text;
      }
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
      return null;
    };

    const candidates = [...document.querySelectorAll(selector)];
    const violations = [];
    let checked = 0;

    for (const el of candidates) {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      if (el.closest('[aria-hidden="true"], [inert]')) continue;
      if (isElementHidden(el)) continue;

      const explicitName = getExplicitAccessibleName(el);
      if (!explicitName) continue;

      const visibleText = collectVisibleText(el);
      const normVisible = normalize(visibleText);
      if (!normVisible) continue;

      checked += 1;
      const normName = normalize(explicitName);
      const matches =
        normVisible.length === 1
          ? new RegExp('(?:^|\\\\s)' + normVisible + '(?:\\\\s|$)').test(normName)
          : normName.includes(normVisible);
      if (!matches) {
        violations.push({
          tag: el.tagName.toLowerCase(),
          visible: visibleText.slice(0, 60),
          accessibleName: explicitName.slice(0, 80),
        });
      }
    }

    return JSON.stringify({ checked, violations });
  })()`);

  const { checked, violations } = JSON.parse(raw);
  if (violations.length > 0) {
    const sample = violations
      .slice(0, 5)
      .map((v) => `${v.tag}(visible="${v.visible}" vs name="${v.accessibleName}")`)
      .join(', ');
    results.push({
      profile: label.profile,
      check: 'label-in-name: WCAG 2.2 SC 2.5.3',
      ok: false,
      detail: `${violations.length} mismatch(es) on ${label.screen} — ${sample}`,
    });
  } else {
    results.push({
      profile: label.profile,
      check: 'label-in-name: visible text matches accessible names',
      ok: true,
      detail: `${label.screen} (${checked} labeled controls)`,
    });
  }
  return violations;
}

/** Runs axe in the page (WCAG 2.2 A/AA + heading-order) and returns its violations. */
async function runAxe(client, label, results) {
  const raw = await client.evaluate(`(async () => {
    const wcagResult = await axe.run(document, ${JSON.stringify(AXE_OPTIONS)});
    const headingResult = await axe.run(document, ${JSON.stringify(AXE_HEADING_ORDER_OPTIONS)});
    const seen = new Set();
    const merged = [...wcagResult.violations, ...headingResult.violations].filter((v) => {
      if (seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    });
    return JSON.stringify(
      merged.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        nodes: violation.nodes.slice(0, 3).map((node) => ({
          target: (node.target || []).join(' '),
          html: (node.html || '').slice(0, 160),
          summary: (node.failureSummary || '').split('\\n').slice(0, 3).join(' ').slice(0, 240),
        })),
        count: violation.nodes.length,
      }))
    );
  })()`);
  const violations = JSON.parse(raw);
  for (const violation of violations) {
    results.push({
      profile: label.profile,
      check: `axe: ${violation.id} (${violation.impact})`,
      ok: false,
      detail: `${violation.count} element(s) on ${label.screen} — ${violation.nodes[0]?.target || ''} :: ${
        violation.nodes[0]?.summary || violation.help
      }`,
    });
  }
  if (violations.length === 0) {
    results.push({
      profile: label.profile,
      check: 'axe: no WCAG 2.2 A/AA violations',
      ok: true,
      detail: label.screen,
    });
  }
  return violations;
}

/** Structure and keyboard checks that axe does not cover. */
async function runKeyboardChecks(client, results, check, profileName) {
  const structure = await client.evaluate(`(() => {
    const focusables = [
      ...document.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ),
    ].filter((el) => el.getClientRects().length > 0);
    const positiveTabindex = [...document.querySelectorAll('[tabindex]')]
      .filter((el) => Number(el.getAttribute('tabindex')) > 0)
      .map((el) => el.outerHTML.slice(0, 80));
    const hiddenFocusable = [...document.querySelectorAll('[aria-hidden="true"]')].flatMap((hidden) =>
      [...hidden.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].map(
        (el) => el.outerHTML.slice(0, 80)
      )
    );
    const headings = [...document.querySelectorAll('h1, h2, h3')].map((h) => h.tagName);
    return {
      lang: document.documentElement.lang || '',
      h1Count: headings.filter((tag) => tag === 'H1').length,
      firstHeading: headings[0] || null,
      hasMain: Boolean(document.querySelector('main')),
      hasBanner: Boolean(document.querySelector('header, [role="banner"]')),
      navNames: [...document.querySelectorAll('nav')].map((n) => n.getAttribute('aria-label') || ''),
      liveRegions: document.querySelectorAll('[aria-live], [role="status"], [role="alert"]').length,
      focusableCount: focusables.length,
      positiveTabindex,
      hiddenFocusable,
    };
  })()`);

  check('the page declares a language', Boolean(structure.lang), structure.lang || 'missing');
  check('exactly one h1', structure.h1Count === 1, `${structure.h1Count} found`);
  check('a main landmark exists', structure.hasMain);
  check('a banner landmark exists', structure.hasBanner);
  check(
    'every nav landmark has an accessible name',
    structure.navNames.length > 0 && structure.navNames.every(Boolean),
    structure.navNames.map((name) => name || '(unnamed)').join(', '),
  );
  check(
    'no positive tabindex values',
    structure.positiveTabindex.length === 0,
    structure.positiveTabindex[0] || '',
  );
  check(
    'nothing focusable inside aria-hidden',
    structure.hiddenFocusable.length === 0,
    structure.hiddenFocusable[0] || '',
  );
  check(
    'at least one live region is mounted',
    structure.liveRegions > 0,
    `${structure.liveRegions} found`,
  );

  await runHeadingOutlineChecks(client, { profile: profileName, screen: 'first run' }, results);

  // Walk real tab stops: programmatic focus() does not trigger :focus-visible,
  // so the ring has to be measured after an actual Tab key press.
  const stops = [];
  await client.evaluate(
    `(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); return true; })()`,
  );
  for (let i = 0; i < 12; i += 1) {
    await client.pressTab();
    await sleep(80);
    const stop = await client.evaluate(`(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const style = getComputedStyle(el);
      const ring =
        (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) ||
        (style.boxShadow !== 'none' && style.boxShadow !== '');
      return {
        name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40),
        tag: el.tagName,
        ring,
      };
    })()`);
    if (stop) stops.push(stop);
  }
  const ringless = stops.filter((stop) => !stop.ring);
  check(
    'every keyboard stop shows a focus indicator',
    stops.length > 0 && ringless.length === 0,
    ringless.length
      ? `${ringless.length}/${stops.length} without a ring, e.g. "${ringless[0].name}"`
      : `${stops.length} stops`,
  );

  const skip = await client.evaluate(`(() => {
    const candidates = [...document.querySelectorAll('a[href^="#"], button')].slice(0, 6);
    const skip = candidates.find((el) => /skip/i.test(el.textContent || '') || /skip/i.test(el.getAttribute('aria-label') || ''));
    if (!skip) return null;
    skip.focus();
    const before = document.activeElement;
    skip.click();
    const target = document.getElementById((skip.getAttribute('href') || '').replace('#', ''));
    const after = document.activeElement;
    return {
      text: skip.textContent.trim().slice(0, 40),
      movedFocus: after !== before,
      targetExists: Boolean(target),
      activeTag: after?.tagName || null,
    };
  })()`);
  check(
    'a skip link jumps past the navigation',
    Boolean(skip && skip.targetExists && skip.movedFocus),
    skip ? `${skip.text} → ${skip.activeTag}` : 'no skip link found',
  );

  return structure;
}

async function auditKnowledgeBaseDrawer(client, audit, check) {
  const opened = await client.evaluate(`(async () => {
    const findVisible = (selector, textRe) =>
      [...document.querySelectorAll(selector)].find(
        (el) => el.getClientRects().length > 0 && (!textRe || textRe.test(el.textContent || '')),
      );
    let trigger =
      findVisible('button[aria-label^="FM27 KB"]') ||
      findVisible('button', /FM27 Knowledge Base/i);
    if (!trigger) {
      const moreBtn = findVisible('button[aria-label="Open navigation menu"]');
      if (moreBtn) {
        moreBtn.click();
        for (let i = 0; i < 20; i += 1) {
          const sheet = document.getElementById('mobile-more-sheet');
          if (sheet) {
            trigger = [...sheet.querySelectorAll('button')].find((b) =>
              /FM27\\s+(?:KB|Knowledge Base)/i.test(b.textContent || ''),
            );
            if (trigger) break;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    }
    if (!trigger) return false;
    trigger.click();
    return true;
  })()`);

  if (!opened) {
    check('Knowledge Base drawer opens', false, 'no Knowledge Base trigger button found');
    return;
  }

  const mounted = await client
    .waitFor(
      `Boolean(document.querySelector('[role="dialog"][aria-label="FM27 verified knowledge base"]'))`,
      {
        timeout: 8000,
        interval: 200,
        label: 'Knowledge Base drawer',
      },
    )
    .catch(() => false);

  check('Knowledge Base drawer opens', Boolean(mounted));
  if (!mounted) return;

  await sleep(300);
  await audit('Knowledge Base drawer (mechanics)');

  const switchedToRoles = await client.evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"][aria-label="FM27 verified knowledge base"]');
    if (!dialog) return false;
    const btn = [...dialog.querySelectorAll('button')].find((b) =>
      /^Roles\\s*\\(/i.test((b.textContent || '').trim()),
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  if (switchedToRoles) {
    await sleep(350);
    await audit('Knowledge Base drawer (roles)');
  }

  await client.evaluate(`(() => {
    const closeBtn = document.querySelector('button[aria-label="Close knowledge base"]');
    if (closeBtn) closeBtn.click();
    return Boolean(closeBtn);
  })()`);
  await sleep(400);
}

async function auditCalibrationLab(client, audit, check, { required = true } = {}) {
  const opened = await client.evaluate(`(async () => {
    const findTrigger = () =>
      [...document.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && /Open Binary Calibration Lab/i.test(b.textContent || ''),
      );
    let trigger = findTrigger();
    if (!trigger) {
      const dataBtn = [...document.querySelectorAll('main button')].find(
        (b) => b.getClientRects().length > 0 && /^(Data|Data & Save)$/i.test((b.textContent || '').trim()),
      );
      if (dataBtn) {
        dataBtn.click();
        await new Promise((r) => setTimeout(r, 400));
        trigger = findTrigger();
      }
    }
    if (!trigger) {
      const sheet = document.getElementById('mobile-more-sheet');
      if (sheet) {
        trigger = [...sheet.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /Binary Calibration Lab/i.test(b.textContent || ''),
        );
      }
    }
    if (!trigger) return false;
    trigger.click();
    return true;
  })()`);

  if (!opened) {
    if (required) {
      check('Calibration Lab opens', false, 'Open Binary Calibration Lab button not found');
    }
    return;
  }

  const closeSelector =
    'button[aria-label="Close Tactic Role Calibration"], button[aria-label="Close Calibration Lab"]';
  const mounted = await client
    .waitFor(`Boolean(document.querySelector(${JSON.stringify(closeSelector)}))`, {
      timeout: 8000,
      interval: 200,
      label: 'Calibration Lab modal',
    })
    .catch(() => false);

  check('Calibration Lab opens', Boolean(mounted));
  if (!mounted) return;

  const subTabs = [
    { id: 'instructions', label: 'Team & Player Instructions' },
    { id: 'diff', label: 'Compare Saves' },
    { id: 'governance', label: 'Club Rules' },
  ];

  for (const subTab of subTabs) {
    const clicked = await client.evaluate(`(() => {
      const closeBtn = document.querySelector(${JSON.stringify(closeSelector)});
      const modal = closeBtn?.closest('[role="dialog"]') || closeBtn?.closest('div.fixed') || document;
      const btn = [...modal.querySelectorAll('button')].find((b) =>
        (b.textContent || '').includes(${JSON.stringify(subTab.label)}),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    check(`Calibration Lab ${subTab.id} sub-tab opens`, Boolean(clicked));
    if (clicked) {
      await sleep(500);
      await audit(`Calibration Lab (${subTab.id})`);
    }
  }

  await client.evaluate(`(() => {
    const closeBtn = document.querySelector(${JSON.stringify(closeSelector)});
    if (closeBtn) closeBtn.click();
    return Boolean(closeBtn);
  })()`);
  await sleep(400);
}

async function runFirstRunChecks(client, browserSend, profile, args, axeSource, results) {
  const check = (name, ok, detail = '') => {
    results.push({ profile: profile.name, check: name, ok, detail });
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    return ok;
  };
  const audit = async (screen) => {
    const label = { profile: profile.name, screen };
    if (!(await client.evaluate(`typeof window.axe !== 'undefined'`))) {
      await client.evaluate(axeSource);
    }
    await runAxe(client, label, results);
    await runTargetSizeChecks(client, label, results);
    await runLabelInNameChecks(client, label, results);
    console.log(`  axe + target-size + label-in-name ${screen}: done`);
  };
  await applyProfileEmulation(browserSend, profile);
  await client.navigate(args.url, 3000);
  await client.evaluate(axeSource);
  await audit('first run');
  await runKeyboardChecks(client, results, check, profile.name);
  await auditKnowledgeBaseDrawer(client, audit, check);
  await auditCalibrationLab(client, audit, check, { required: false });
}

async function runLoadedSaveChecks(
  client,
  browserSend,
  profile,
  args,
  axeSource,
  savePath,
  results,
  { shouldImportSave },
) {
  const started = Date.now();
  const check = (name, ok, detail = '') => {
    results.push({ profile: profile.name, check: name, ok, detail });
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    return ok;
  };
  const audit = async (screen) => {
    const label = { profile: profile.name, screen };
    if (!(await client.evaluate(`typeof window.axe !== 'undefined'`))) {
      await client.evaluate(axeSource);
    }
    await runAxe(client, label, results);
    await runTargetSizeChecks(client, label, results);
    await runHeadingOutlineChecks(client, label, results);
    await runLabelInNameChecks(client, label, results);
    console.log(`  axe + target-size + heading-outline + label-in-name ${screen}: done`);
  };

  await applyProfileEmulation(browserSend, profile);
  await client.navigate(args.url, 2500);

  if (shouldImportSave) {
    if (args.seed) {
      const seedPayload =
        args.seed === 'builtin' ? buildBuiltinCampaignSeed() : readFileSync(args.seed, 'utf8');
      await client.evaluate(`(() => {
        localStorage.removeItem('fm27_developer_diagnostics_v1');
        localStorage.setItem('fm27_command_hub_state_v1', ${JSON.stringify(seedPayload)});
        return true;
      })()`);
      await reloadAndWait(client, SAVE_HYDRATED_MARKER_EXPR, {
        timeout: args.timeout,
        interval: 400,
        label: 'the squad after seed reload',
      }).catch(() => null);
    } else {
      await client.evaluate(`(() => {
        localStorage.removeItem('fm27_developer_diagnostics_v1');
        return true;
      })()`);
      await client.setFileInput(FM_FILE_INPUT_SELECTOR, savePath);
      await client
        .waitFor(SAVE_HYDRATED_MARKER_EXPR, {
          timeout: args.timeout,
          interval: 1500,
          label: 'the squad after import',
        })
        .catch(() => null);
    }
    // Allow debounced localStorage snapshot flush before subsequent viewports reload from storage.
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const stored = await client.evaluate(
        `Boolean(localStorage.getItem('fm27_command_hub_state_v1'))`,
      );
      if (stored) break;
      await sleep(200);
    }
  } else {
    await client.evaluate(`(() => {
      localStorage.removeItem('fm27_developer_diagnostics_v1');
      return true;
    })()`);
    await reloadAndWait(client, SAVE_HYDRATED_MARKER_EXPR, {
      timeout: 90000,
      interval: 400,
      label: 'hydrated save from storage',
    }).catch(() => null);
  }

  const loaded = Boolean(await client.evaluate(SAVE_HYDRATED_MARKER_EXPR));
  if (!loaded) {
    const visible = await client.evaluate(
      `(document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 300)`,
    );
    console.log(`  save did not load; the page shows: ${visible}`);
  }
  check('save loaded for the tab audits', loaded);
  await client.evaluate(axeSource);

  for (const tab of TABS) {
    const opened = await clickTab(client.evaluate, sleep, tab);
    if (!opened) {
      check(`${tab} opens`, false, 'navigation did not reach the section');
      continue;
    }
    await audit(tab);
  }

  // Audit Tactics Match Prep and Set Pieces sub-views directly
  const matchPrepUrl = new URL('?tab=tactics&panel=prep', args.url).toString();
  await client.navigate(matchPrepUrl, 1500);
  await client.evaluate(axeSource);
  await audit('tactics — Match Prep');

  const setPiecesUrl = new URL('?tab=tactics&panel=setpieces', args.url).toString();
  await client.navigate(setPiecesUrl, 1500);
  await client.evaluate(axeSource);
  await audit('setpieces');

  // Audit the Club Finances view and expand the monthly cashflow ledger table if collapsed
  const financesUrl = new URL('?tab=sync&panel=finances', args.url).toString();
  await client.navigate(financesUrl, 1500);
  await client.evaluate(axeSource);
  const expandedLedger = await client.evaluate(`(() => {
    const scope = document.querySelector('main') || document;
    const toggle = [...scope.querySelectorAll('button[aria-expanded="false"]')].find((b) =>
      /Show\\s+\\d+-month ledger/i.test((b.textContent || '').trim()),
    );
    if (!toggle) return false;
    toggle.click();
    return true;
  })()`);
  check('Finances cashflow ledger expands', Boolean(expandedLedger), profile.name);
  if (expandedLedger) {
    await sleep(400);
  }
  await audit('finances');

  // Audit Hub League (sync/league) including Player Leaders, Bargain Markets, and static StatusBadge semantics
  const leagueUrl = new URL('?tab=sync&panel=league', args.url).toString();
  await client.navigate(leagueUrl, 1500);
  await client.evaluate(axeSource);
  await audit('hub — League (Standings)');
  for (const mode of AUDIT_NESTED_TABLISTS.leagueViewModes.filter(
    (m) => m.id === 'player_leaders' || m.id === 'bargain_markets',
  )) {
    const modeClicked = await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          (b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase() === ${JSON.stringify(mode.label.toLowerCase())},
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`);
    check(`Hub League — ${mode.label} mode opens`, Boolean(modeClicked), profile.name);
    if (modeClicked) {
      await sleep(500);
      await audit(`hub — League (${mode.label})`);
      if (mode.id === 'bargain_markets') {
        const staticBadgeCheck = await client.evaluate(`(() => {
          const badge = [...document.querySelectorAll('main span')].find(
            (el) => el.getClientRects().length > 0 && (el.textContent || '').trim() === 'Your League',
          );
          if (!badge) return { found: false, isStatic: true };
          return {
            found: true,
            isStatic: !badge.hasAttribute('role') && !badge.hasAttribute('aria-live'),
          };
        })()`);
        check(
          'static StatusBadge omits live-region attributes',
          staticBadgeCheck.isStatic,
          staticBadgeCheck.found ? 'Your League badge verified static' : 'badge not rendered',
        );
      }
    }
  }

  // Audit Hub Journey sub-view and all SeasonRecapAwardsCard tabs (including Turning Points)
  const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
  await client.navigate(journeyUrl, 1500);
  await client.evaluate(axeSource);
  await audit('hub — Journey (Overview & Awards)');
  const recapTabs = AUDIT_NESTED_TABLISTS.seasonRecapTabs.filter((tab) => tab.id !== 'overview');
  for (const recapTab of recapTabs) {
    const clicked = await client.evaluate(`(() => {
      const byId = document.getElementById(${JSON.stringify(`season-recap-tab-${recapTab.id}`)});
      const tablist = document.querySelector('main [role="tablist"][aria-label="Season recap sections"]');
      const btn =
        (byId && byId.getClientRects().length > 0 ? byId : null) ||
        (tablist
          ? [...tablist.querySelectorAll('[role="tab"]')].find(
              (el) =>
                el.getClientRects().length > 0 &&
                (el.textContent || '').trim().toLowerCase().startsWith(${JSON.stringify(recapTab.label.toLowerCase())}),
            )
          : null);
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`);
    const selected = clicked
      ? await client
          .waitFor(
            `(() => {
              const byId = document.getElementById(${JSON.stringify(`season-recap-tab-${recapTab.id}`)});
              const tablist = document.querySelector('main [role="tablist"][aria-label="Season recap sections"]');
              const btn =
                (byId && byId.getClientRects().length > 0 ? byId : null) ||
                (tablist
                  ? [...tablist.querySelectorAll('[role="tab"]')].find(
                      (el) =>
                        el.getClientRects().length > 0 &&
                        (el.textContent || '').trim().toLowerCase().startsWith(${JSON.stringify(recapTab.label.toLowerCase())}),
                    )
                  : null);
              return Boolean(btn && btn.getAttribute('aria-selected') === 'true');
            })()`,
            {
              timeout: 5000,
              interval: 100,
              label: `SeasonRecapAwardsCard ${recapTab.label} aria-selected`,
            },
          )
          .catch(() => false)
      : false;
    check(`SeasonRecapAwardsCard — ${recapTab.label} tab opens`, Boolean(selected), profile.name);
    if (selected) {
      await sleep(350);
      await audit(`hub — Journey (${recapTab.label})`);
    }
  }

  // Audit Transfers sub-views (Shortlist, Squad Audit, Relegated Raids)
  const transfersOpenedForSubTabs = await clickTab(client.evaluate, sleep, 'Transfers');
  if (!transfersOpenedForSubTabs) {
    check('Transfers tab opens for sub-tab audit', false, 'navigation did not reach Transfers');
  } else {
    for (const subTab of [
      { label: 'Shortlist', re: '^Shortlist\\b' },
      { label: 'Squad Audit', re: '^Squad Audit\\b' },
      { label: 'Relegated Raids', re: '^Relegated Raids\\b' },
    ]) {
      const switched = await client.evaluate(`(() => {
        const re = new RegExp(${JSON.stringify(subTab.re)}, 'i');
        const btn = [...document.querySelectorAll('main [role="tab"]')].find(
          (el) =>
            el.getClientRects().length > 0 &&
            re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (!btn) return false;
        btn.scrollIntoView({ block: 'center' });
        btn.click();
        return true;
      })()`);
      check(`Transfers — ${subTab.label} sub-tab opens`, Boolean(switched), profile.name);
      if (switched) {
        await sleep(500);
        await audit(`Transfers — ${subTab.label}`);
      }
    }
  }

  // Audit OpponentConquestDexPanel expanded state on Matches
  const matchesOpenedForDex = await clickTab(client.evaluate, sleep, 'Matches');
  if (!matchesOpenedForDex) {
    check('Matches tab opens for OpponentConquestDexPanel audit', false, profile.name);
  } else {
    await sleep(400);
    const dexExpanded = await client.evaluate(`(() => {
      const desktopToggle = document.querySelector('main [data-purpose="desktop-drawer-toggle-conquest-dex"]');
      if (desktopToggle && desktopToggle.getClientRects().length > 0) {
        if (desktopToggle.getAttribute('aria-expanded') !== 'true') {
          desktopToggle.scrollIntoView({ block: 'center' });
          desktopToggle.click();
        }
        return true;
      }
      const panel = document.querySelector('main section[data-purpose="opponent-conquest-dex"]');
      if (!panel) return false;
      const toggle = [...panel.querySelectorAll('button[aria-expanded]')].find(
        (b) => b.getClientRects().length > 0 && /Conquest Dex/i.test(b.textContent || ''),
      );
      if (!toggle) return false;
      if (toggle.getAttribute('aria-expanded') !== 'true') {
        toggle.scrollIntoView({ block: 'center' });
        toggle.click();
      }
      return true;
    })()`);
    check('OpponentConquestDexPanel expands', Boolean(dexExpanded), profile.name);
    if (dexExpanded) {
      await sleep(400);
      await audit('Matches — OpponentConquestDexPanel');
    }

    // Audit SavedMatchTablesBar and verify polite live-region announcement on save mutation
    const savedBarReady = await client.evaluate(`(async () => {
      const desktopToggle = document.querySelector('main [data-purpose="desktop-drawer-toggle-saved-tables"]');
      if (desktopToggle && desktopToggle.getClientRects().length > 0 && desktopToggle.getAttribute('aria-expanded') !== 'true') {
        desktopToggle.scrollIntoView({ block: 'center' });
        desktopToggle.click();
        await new Promise((r) => setTimeout(r, 250));
      }
      const bar = document.querySelector('main [data-purpose="saved-record-tables-bar"]');
      if (!bar) return false;
      const saveBtn = [...bar.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && /Save Current View/i.test(b.textContent || ''),
      );
      if (!saveBtn) return false;
      saveBtn.scrollIntoView({ block: 'center' });
      saveBtn.click();
      return true;
    })()`);
    check('SavedMatchTablesBar create form opens', Boolean(savedBarReady), profile.name);
    if (savedBarReady) {
      await sleep(300);
      await audit('Matches — SavedMatchTablesBar');
      const liveAnnouncement = await client.evaluate(`(async () => {
        const bar = document.querySelector('main [data-purpose="saved-record-tables-bar"]');
        if (!bar) return '';
        const form = bar.querySelector('form');
        const submitBtn = form ? [...form.querySelectorAll('button[type="submit"]')][0] : null;
        if (!submitBtn) return '';
        submitBtn.click();
        await new Promise((r) => setTimeout(r, 250));
        const live = bar.querySelector('[data-testid="saved-match-tables-action-status"][role="status"][aria-live="polite"]');
        return (live?.textContent || '').trim();
      })()`);
      check(
        'SavedMatchTablesBar polite live region announces saved record table',
        /Saved record table/i.test(liveAnnouncement),
        liveAnnouncement || 'empty live region',
      );
    }

    // Audit Matches — Trends & xG (matches/trends)
    const trendsUrl = new URL('?tab=matches&panel=trends', args.url).toString();
    await client.navigate(trendsUrl, 1500);
    await client.evaluate(axeSource);
    await audit('Matches — Trends & xG');
  }

  // Audit Squad sub-views (Analytics, Compare, Training, Progress, Medical)
  const squadOpenedForSubTabs = await clickTab(client.evaluate, sleep, 'Squad');
  if (!squadOpenedForSubTabs) {
    check('Squad tab opens for sub-tab audit', false, 'navigation did not reach Squad');
  } else {
    for (const subTab of ['Analytics', 'Compare', 'Training', 'Progress', 'Medical']) {
      const switched = await client.evaluate(`(() => {
        const btn = [...document.querySelectorAll('main [role="tab"]')].find(
          (el) => el.getClientRects().length > 0 && (el.textContent || '').trim() === ${JSON.stringify(subTab)},
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (switched) {
        await sleep(500);
        await audit(`Squad — ${subTab}`);
      } else {
        check(`Squad — ${subTab} sub-tab opens`, false, 'sub-tab selector not found');
      }
    }
  }

  // Audit Staff sub-views (Matrix, Org Chart, Job Market, Hire Targets)
  const staffOpenedForSubTabs = await clickTab(client.evaluate, sleep, 'Staff');
  if (!staffOpenedForSubTabs) {
    check('Staff tab opens for sub-tab audit', false, 'navigation did not reach Staff');
  } else {
    for (const subTab of [
      { label: 'Matrix', re: '^(Training & Dept Matrix|Matrix)$' },
      { label: 'Org Chart', re: '^Org Chart$' },
      { label: 'Job Market', re: '^Job Market\\b' },
      { label: 'Hire Targets', re: '^Hire Targets\\b' },
    ]) {
      const switched = await client.evaluate(`(() => {
        const re = new RegExp(${JSON.stringify(subTab.re)}, 'i');
        const btn = [...document.querySelectorAll('main [role="tab"]')].find(
          (el) => el.getClientRects().length > 0 && re.test((el.innerText || el.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (switched) {
        await sleep(500);
        await audit(`Staff — ${subTab.label}`);
      } else {
        check(`Staff — ${subTab.label} sub-tab opens`, false, 'sub-tab selector not found');
      }
    }
  }

  // The mobile menu drawer (aria-controls="mobile-more-sheet"); audit it while open.
  if (profile.name === 'mobile') {
    const morePressed = await client.evaluate(`(() => {
      const more = document.querySelector('button[aria-label="Open navigation menu"]');
      if (!more) return false;
      more.focus();
      more.click();
      return true;
    })()`);
    await sleep(800);
    check('the More button opens the sheet', morePressed);
    const focusInSheet = await client.evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      return Boolean(sheet && sheet.contains(document.activeElement));
    })()`);
    check('opening the More sheet moves focus inside it', focusInSheet);
    await audit('More sheet');

    const sheetOpen = await client.evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      return sheet ? sheet.getClientRects().length > 0 : false;
    })()`);
    if (sheetOpen) {
      await client.pressEscape();
      await sleep(500);
      const closed = await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        const hidden = !sheet || sheet.getClientRects().length === 0;
        const active = document.activeElement;
        return {
          hidden,
          focusText: (active?.textContent || '').trim().slice(0, 30),
          focusTag: active?.tagName || '',
          focusLabel: active?.getAttribute?.('aria-label') || '',
          focusControls: active?.getAttribute?.('aria-controls') || '',
          moreButtonExists: Boolean(
            document.querySelector('button[aria-label="Open navigation menu"]'),
          ),
        };
      })()`);
      check(
        'Escape closes the More sheet and focus returns to More',
        closed.hidden &&
          closed.focusLabel === 'Open navigation menu' &&
          closed.focusControls === '',
        `sheet ${closed.hidden ? 'closed' : 'still open'}, focus ${closed.focusTag}${
          closed.focusLabel ? `[aria-label="${closed.focusLabel}"]` : ''
        }${
          closed.focusControls ? `[aria-controls=${closed.focusControls}]` : ''
        }, More button ${closed.moreButtonExists ? 'present' : 'missing'}`,
      );
    } else {
      check(
        'Escape closes the More sheet and focus returns to More',
        false,
        'mobile More sheet did not open',
      );
    }
  }

  // The player sheet: focus must move inside, stay inside, and come back.
  await clickTab(client.evaluate, sleep, 'Squad');
  await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button[role="tab"], main button')].find(
      (b) => b.getClientRects().length > 0 && /^(Players|Roster)$/i.test((b.innerText || b.textContent || '').trim()),
    );
    if (btn) btn.click();
  })()`);
  await sleep(450);
  const opened = await client.evaluate(`(() => {
    // Desktop table row button/row or mobile squad card carrying a star rating.
    const tableBtn = [...document.querySelectorAll('main tbody button')].find(
      (b) => b.getClientRects().length > 0 && (b.textContent || '').trim().length > 2,
    );
    const tableRow = [...document.querySelectorAll('main tbody tr')].find(
      (tr) => tr.getClientRects().length > 0 && (tr.textContent || '').trim().length > 2,
    );
    const cardRows = [...document.querySelectorAll('main button')].filter(
      (b) => b.getClientRects().length > 0 && /★/.test(b.textContent || ''),
    );
    const target =
      tableBtn ||
      tableRow ||
      cardRows.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
    if (!target) return false;
    target.focus?.();
    target.click();
    return true;
  })()`);
  await sleep(1200);
  const dialog = await client.evaluate(`(() => {
    const surface = document.querySelector('[role="dialog"][aria-modal="true"]');
    if (!surface) return null;
    const focusables = [...surface.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(
      (el) => el.getClientRects().length > 0 && !el.disabled
    );
    return {
      name: surface.getAttribute('aria-label') || surface.getAttribute('aria-labelledby') || '(unnamed)',
      focusInside: surface.contains(document.activeElement),
      focusableCount: focusables.length,
    };
  })()`);

  if (opened && dialog) {
    check(
      'the player sheet is a named dialog',
      dialog.name !== '(unnamed)',
      String(dialog.name).slice(0, 40),
    );
    check('opening the player sheet moves focus inside it', dialog.focusInside);
    await audit('player sheet');

    for (const modalTab of [
      { label: 'Attributes', re: '^(Attributes|Attrs)$' },
      { label: 'Roles & Pitch', re: '^(Roles & Pitch|Roles)$' },
      { label: 'Engine & Charts', re: '^(Engine & Charts|Charts)$' },
      { label: 'Stats & Contract', re: '^(Stats & Contract|Contract)$' },
    ]) {
      const tabOpened = await client.evaluate(`(() => {
        const surface = document.querySelector('[role="dialog"][aria-modal="true"]');
        if (!surface) return false;
        const re = new RegExp(${JSON.stringify(modalTab.re)}, 'i');
        const btn = [...surface.querySelectorAll('button[role="tab"], button')].find((b) =>
          re.test((b.innerText || b.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (tabOpened) {
        await sleep(600);
        await audit(`player sheet (${modalTab.label} tab)`);
      } else {
        check(`player sheet (${modalTab.label} tab) opens`, false, 'modal tab selector not found');
      }
    }

    const trapped = await client.evaluate(`(async () => {
      const surface = document.querySelector('[role="dialog"][aria-modal="true"]');
      const focusables = () => [...surface.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => el.getClientRects().length > 0 && !el.disabled);
      const list = focusables();
      if (list.length === 0) return { trapped: false, reason: 'no focusable controls' };
      list[list.length - 1].focus();
      return { trapped: surface.contains(document.activeElement), count: list.length };
    })()`);
    await client.pressTab();
    const stillInside = await client.evaluate(
      `(() => { const s = document.querySelector('[role="dialog"][aria-modal="true"]'); return Boolean(s && s.contains(document.activeElement)); })()`,
    );
    check(
      'tabbing forward never leaves the player sheet',
      Boolean(trapped.trapped) && Boolean(stillInside),
    );

    await client.pressEscape();
    await sleep(600);
    const closed = await client.evaluate(`(() => ({
      gone: !document.querySelector('[role="dialog"][aria-modal="true"]'),
      focusInMain: Boolean(document.querySelector('main')?.contains(document.activeElement)),
      activeText: (document.activeElement?.textContent || document.activeElement?.tagName || '').trim().slice(0, 40),
    }))()`);
    check(
      'Escape closes the player sheet and returns focus',
      closed.gone && closed.focusInMain,
      `focus on "${closed.activeText}"`,
    );
  } else if (opened) {
    check(
      'a player sheet opens as a dialog',
      false,
      'no aria-modal dialog found after clicking a squad row',
    );
  } else {
    check(
      'a player sheet opens as a dialog',
      false,
      'no clickable squad row found to open player sheet',
    );
  }

  await auditKnowledgeBaseDrawer(client, audit, check);

  if (profile.name === 'desktop') {
    const privacyOpened = await client.evaluate(`(() => {
      const btn = document.querySelector('button[aria-label="Privacy & usage signals"]');
      if (!btn || btn.getClientRects().length === 0) return false;
      btn.focus();
      btn.click();
      return true;
    })()`);
    const privacyReady = privacyOpened
      ? await client
          .waitFor(
            `Boolean(document.querySelector('#desktop-privacy-popover[role="dialog"] button[role="switch"][aria-label="Developer diagnostics"]'))`,
            { timeout: 8000, interval: 150, label: 'desktop Privacy popover' },
          )
          .catch(() => false)
      : false;
    check('desktop Privacy popover opens', Boolean(privacyReady));
    if (privacyReady) {
      await audit('desktop Privacy popover');
      await client.evaluate(`(() => {
        const toggle = document.querySelector('#desktop-privacy-popover button[role="switch"][aria-label="Developer diagnostics"]');
        if (!toggle) return false;
        if (toggle.getAttribute('aria-checked') !== 'true') {
          toggle.click();
        }
        return true;
      })()`);
      await sleep(300);
      const desktopDiagOn = await client.evaluate(`(() => {
        const toggle = document.querySelector('#desktop-privacy-popover button[role="switch"][aria-label="Developer diagnostics"]');
        return Boolean(toggle && toggle.getAttribute('aria-checked') === 'true');
      })()`);
      check('desktop Developer diagnostics enables via Privacy popover', desktopDiagOn);
      await client.pressEscape();
      await sleep(350);
    }
    await clickTab(client.evaluate, sleep, 'Hub & Analyst');
  } else {
    const moreOpened = await client.evaluate(`(() => {
      const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.focus();
        menuBtn.click();
        return true;
      }
      const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
      const more = nav ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More') : null;
      if (!more) return false;
      more.focus();
      more.click();
      return true;
    })()`);
    await sleep(600);
    if (moreOpened) {
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        if (!sheet) return false;
        const btn = [...sheet.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /Storage & Privacy/i.test(b.textContent || ''),
        );
        if (btn && btn.getAttribute('aria-expanded') !== 'true') {
          btn.click();
        }
        return Boolean(btn);
      })()`);
      await sleep(350);
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        if (!sheet) return false;
        const toggle = [...sheet.querySelectorAll('button[role="switch"]')].find(
          (b) => b.getClientRects().length > 0 && /Developer diagnostics/i.test(b.textContent || ''),
        );
        if (toggle && toggle.getAttribute('aria-checked') !== 'true') {
          toggle.click();
        }
        return Boolean(toggle);
      })()`);
      await sleep(350);
      const mobileDiagOn = await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        const toggle = sheet
          ? [...sheet.querySelectorAll('button[role="switch"]')].find(
              (b) => b.getClientRects().length > 0 && /Developer diagnostics/i.test(b.textContent || ''),
            )
          : null;
        return Boolean(toggle && toggle.getAttribute('aria-checked') === 'true');
      })()`);
      check('mobile Developer diagnostics enables via More sheet', mobileDiagOn);
      await client.pressEscape();
      await sleep(350);
    } else {
      check(
        'mobile Developer diagnostics enables via More sheet',
        false,
        'mobile More sheet button not found',
      );
    }
  }

  // Audit gated Hub Diagnostics (sync/quality) now that Developer diagnostics is enabled
  const qualityPanel = AUDIT_URL_SUB_PANELS.find((p) => p.key === 'sync/quality');
  if (qualityPanel) {
    const qualityUrl = new URL(
      `?tab=${qualityPanel.tab}&panel=${qualityPanel.panel}`,
      args.url,
    ).toString();
    await client.navigate(qualityUrl, 1500);
    await client.evaluate(axeSource);
    await audit(qualityPanel.label);
  }

  async function auditSevenInteractiveOverlays(client, profile, audit, check) {
    // 1. SquadFilterDrawer (Squad tab -> Filters button)
    await clickTab(client.evaluate, sleep, 'Squad');
    await sleep(700);
    const squadFilterOpened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) =>
        b.getClientRects().length > 0 &&
        /^Filters\\b/i.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim()),
    );
    if (!btn) return false;
    if (btn.getAttribute('aria-expanded') !== 'true') btn.click();
    return true;
  })()`);
    const squadFilterReady = squadFilterOpened
      ? await client
          .waitFor(
            `Boolean(document.querySelector('[role="group"][aria-label="Position group filter"]'))`,
            { timeout: 8000, interval: 150, label: 'SquadFilterDrawer expanded' },
          )
          .catch(() => false)
      : false;
    check('SquadFilterDrawer opens', Boolean(squadFilterReady));
    if (squadFilterReady) {
      await audit('SquadFilterDrawer');
      await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /^Filters\\b/i.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (btn && btn.getAttribute('aria-expanded') === 'true') btn.click();
    })()`);
      await sleep(300);
    }

    // 2. FormationFitRetrainingDrawer, RoleWeightEditorDrawer, PitchPositionCoverSheet, QuickCompareSheet (Tactics tab)
    await clickTab(client.evaluate, sleep, 'Tactics');
    await sleep(900);

    // 2a. FormationFitRetrainingDrawer
    const fitDrawerOpened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.getClientRects().length > 0 && /Fit & Retraining/i.test(b.textContent || ''),
    );
    if (!btn) return false;
    if (btn.getAttribute('aria-expanded') !== 'true') btn.click();
    return true;
  })()`);
    const fitDrawerReady = fitDrawerOpened
      ? await client
          .waitFor(
            `Boolean(document.querySelector('section[aria-label="Formation Fit and Retraining"]'))`,
            { timeout: 10000, interval: 150, label: 'FormationFitRetrainingDrawer expanded' },
          )
          .catch(() => false)
      : false;
    check('FormationFitRetrainingDrawer opens', Boolean(fitDrawerReady));
    if (fitDrawerReady) {
      await audit('FormationFitRetrainingDrawer');
      await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) => b.getClientRects().length > 0 && /Fit & Retraining/i.test(b.textContent || ''),
      );
      if (btn && btn.getAttribute('aria-expanded') === 'true') btn.click();
    })()`);
      await sleep(300);
    }

    // Ensure mobile PitchInspectStrip is expanded so Role Weights & Cover actions are visible on 390x844
    await client.evaluate(`(() => {
      const strip = document.querySelector('[data-testid="pitch-inspect-strip"]');
      const toggle = strip?.querySelector('button[aria-expanded="false"]');
      if (toggle && toggle.getClientRects().length > 0) toggle.click();
    })()`);
    await sleep(350);

    // 2b. RoleWeightEditorDrawer
    const roleWeightOpened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) =>
        b.getClientRects().length > 0 &&
        /Role Weights|Weights \\(Custom\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
    const roleWeightReady = roleWeightOpened
      ? await client
          .waitFor(
            `Boolean(document.querySelector('[role="dialog"][aria-modal="true"] [data-testid="save-role-weights-btn"]'))`,
            { timeout: 10000, interval: 150, label: 'RoleWeightEditorDrawer dialog' },
          )
          .catch(() => false)
      : false;
    check('RoleWeightEditorDrawer opens', Boolean(roleWeightReady));
    if (roleWeightReady) {
      await audit('RoleWeightEditorDrawer');
      await client.pressEscape();
      await sleep(400);
    }

    // 2c. PitchPositionCoverSheet & nested 2d. QuickCompareSheet
    const coverOpened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.getClientRects().length > 0 && /Position Cover|Cover/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
    const coverReady = coverOpened
      ? await client
          .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
            timeout: 10000,
            interval: 150,
            label: 'PitchPositionCoverSheet dialog',
          })
          .catch(() => false)
      : false;
    check('PitchPositionCoverSheet opens', Boolean(coverReady));
    if (coverReady) {
      await audit('PitchPositionCoverSheet');

      // Open QuickCompareSheet from inside PitchPositionCoverSheet ("VS Starter" or "VS")
      const qcOpened = await client.evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      if (!dialog) return false;
      const btn = [...dialog.querySelectorAll('button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          (/^VS Starter\\b|^VS$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()) ||
            /compare/i.test(b.getAttribute('aria-label') || '')),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
      const qcReady = qcOpened
        ? await client
            .waitFor(
              `document.querySelectorAll('[role="dialog"][aria-modal="true"]').length >= 2`,
              { timeout: 10000, interval: 150, label: 'QuickCompareSheet nested dialog' },
            )
            .catch(() => false)
        : false;
      check('QuickCompareSheet opens', Boolean(qcReady));
      if (qcReady) {
        await audit('QuickCompareSheet');
        await client.pressEscape();
        await sleep(400);
      }

      await client.pressEscape();
      await sleep(400);
    }

    // 3. StaffDetailModal (Staff tab -> first staff row/card)
    await clickTab(client.evaluate, sleep, 'Staff');
    await sleep(900);
    const staffOpened = await client.evaluate(`(() => {
    const row = [...document.querySelectorAll('main tbody tr[tabindex="0"]')].find(
      (r) => r.getClientRects().length > 0,
    );
    if (row) {
      row.click();
      return true;
    }
    const btn = [...document.querySelectorAll('main button')].find(
      (b) =>
        b.getClientRects().length > 0 &&
        /Albert Stuivenberg|Nicolas Jover|Inaki Cana|Carlos Cuesta/i.test(b.textContent || ''),
    );
    if (btn) {
      btn.click();
      return true;
    }
    return false;
  })()`);
    const staffReady = staffOpened
      ? await client
          .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
            timeout: 10000,
            interval: 150,
            label: 'StaffDetailModal dialog',
          })
          .catch(() => false)
      : false;
    check('StaffDetailModal opens', Boolean(staffReady));
    if (staffReady) {
      await audit('StaffDetailModal');
      await client.pressEscape();
      await sleep(400);
    }

    // 4. AgentQuoteEditorModal (Transfers -> Shortlist -> Quote button)
    await clickTab(client.evaluate, sleep, 'Transfers');
    await sleep(800);
    await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button, main [role="tab"]')].find(
      (b) => b.getClientRects().length > 0 && /Shortlist/i.test((b.textContent || '').trim()),
    );
    if (btn) btn.click();
  })()`);
    await sleep(700);
    const quoteOpened = await client.evaluate(`(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) =>
        b.getClientRects().length > 0 &&
        (/Log agent quote for|Edit Quote for/i.test(b.getAttribute('aria-label') || '') ||
          /^(Quote|Edit Quote)$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim())),
    );
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
    const quoteReady = quoteOpened
      ? await client
          .waitFor(
            `Boolean(document.querySelector('[role="dialog"][aria-modal="true"][aria-label*="Agent Quote" i]'))`,
            { timeout: 10000, interval: 150, label: 'AgentQuoteEditorModal dialog' },
          )
          .catch(() => false)
      : false;
    check('AgentQuoteEditorModal opens', Boolean(quoteReady), profile.name);
    if (quoteReady) {
      await audit('AgentQuoteEditorModal');
      await client.pressEscape();
      await sleep(400);
    }

    // 5. ScoutTargetDetailModal (Transfers -> Shortlist -> first shortlist target card)
    const dossierOpened = await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main h3 button')].find(
        (b) => b.getClientRects().length > 0 && (b.textContent || '').trim().length > 0,
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`);
    const dossierReady = dossierOpened
      ? await client
          .waitFor(
            `Boolean(document.querySelector('[role="dialog"][aria-modal="true"][aria-label*="Shortlist player profile" i]'))`,
            { timeout: 10000, interval: 150, label: 'ScoutTargetDetailModal dialog' },
          )
          .catch(() => false)
      : false;
    check('ScoutTargetDetailModal opens', Boolean(dossierReady), profile.name);
    if (dossierReady) {
      for (const tab of [
        { id: 'fit', label: 'Fit' },
        { id: 'attributes', label: 'Attributes' },
        { id: 'compare', label: 'Compare' },
      ]) {
        const tabSwitched = await client.evaluate(`(() => {
          const dialog = document.querySelector('[role="dialog"][aria-modal="true"][aria-label*="Shortlist player profile" i]');
          if (!dialog) return false;
          const byId = dialog.querySelector(${JSON.stringify(`#scout-dossier-tab-${tab.id}`)});
          const btn =
            (byId && byId.getClientRects().length > 0 ? byId : null) ||
            [...dialog.querySelectorAll('[role="tab"]')].find(
              (el) =>
                el.getClientRects().length > 0 &&
                (el.textContent || '').trim().toLowerCase().includes(${JSON.stringify(tab.label.toLowerCase())}),
            );
          if (!btn) return false;
          btn.click();
          return true;
        })()`);
        check(
          `ScoutTargetDetailModal — ${tab.label} tab opens`,
          Boolean(tabSwitched),
          profile.name,
        );
        if (tabSwitched) {
          await sleep(300);
          await audit(`ScoutTargetDetailModal — ${tab.label}`);
        }
      }
      await client.pressEscape();
      await sleep(400);
      const dossierClosed = await client.evaluate(
        `!document.querySelector('[role="dialog"][aria-modal="true"][aria-label*="Shortlist player profile" i]')`,
      );
      check('ScoutTargetDetailModal closes on Escape', Boolean(dossierClosed), profile.name);
    }

    // 6. ShortlistFilterDrawer (Transfers -> Shortlist -> Filters button)
    const shortlistFilterOpened = await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /^Filters\\b/i.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      if (btn.getAttribute('aria-expanded') !== 'true') btn.click();
      return true;
    })()`);
    const shortlistFilterReady = shortlistFilterOpened
      ? await client
          .waitFor(
            `Boolean(document.querySelector('[role="dialog"][aria-modal="true"], main [aria-label*="Shortlist filters" i], main button[aria-expanded="true"]'))`,
            { timeout: 8000, interval: 150, label: 'ShortlistFilterDrawer opened' },
          )
          .catch(() => false)
      : false;
    check('ShortlistFilterDrawer opens', Boolean(shortlistFilterReady), profile.name);
    if (shortlistFilterReady) {
      await sleep(300);
      await audit('ShortlistFilterDrawer');
      await client.pressEscape();
      await sleep(350);
    }

    // 7. RivalSquadDrawer (Hub -> League -> first rival club button)
    await client.navigate(new URL('?tab=sync&panel=league', args.url).toString(), 1500);
    await client.evaluate(axeSource);
    const rivalOpened = await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main table tbody button, main button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /Manchester City|Liverpool|Chelsea|Tottenham|Newcastle/i.test((b.textContent || '').trim()),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    const rivalReady = rivalOpened
      ? await client
          .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
            timeout: 8000,
            interval: 150,
            label: 'RivalSquadDrawer dialog',
          })
          .catch(() => false)
      : false;
    check('RivalSquadDrawer opens', Boolean(rivalReady), profile.name);
    if (rivalReady) {
      await audit('RivalSquadDrawer');
      await client.pressEscape();
      await sleep(350);
    }

    // 8. SaveLibraryDrawer (header club button on desktop or More sheet on mobile)
    const saveLibOpened = await client.evaluate(`(async () => {
      const direct = [...document.querySelectorAll('header button')].find(
        (b) => b.getClientRects().length > 0 && /Save Library/i.test(b.getAttribute('aria-label') || b.textContent || ''),
      );
      if (direct) {
        direct.click();
        return true;
      }
      const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.click();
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
    })()`);
    const saveLibReady = saveLibOpened
      ? await client
          .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
            timeout: 8000,
            interval: 150,
            label: 'SaveLibraryDrawer dialog',
          })
          .catch(() => false)
      : false;
    check('SaveLibraryDrawer opens', Boolean(saveLibReady), profile.name);
    if (saveLibReady) {
      await sleep(350);
      await audit('SaveLibraryDrawer');
      await client.pressEscape();
      await sleep(350);
    }

    // 9. ShareReportModal
    const shareOpened = await client.evaluate(`(async () => {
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
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.click();
        await new Promise((r) => setTimeout(r, 400));
        const sheet = document.getElementById('mobile-more-sheet') || document;
        const item = [...sheet.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /Share/i.test((b.textContent || '') + (b.getAttribute('aria-label') || '')),
        );
        if (item) {
          item.click();
          return true;
        }
      }
      return false;
    })()`);
    const shareReady = shareOpened
      ? await client
          .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
            timeout: 8000,
            interval: 150,
            label: 'ShareReportModal dialog',
          })
          .catch(() => false)
      : false;
    check('ShareReportModal opens', Boolean(shareReady), profile.name);
    if (shareReady) {
      await audit('ShareReportModal');
      await client.pressEscape();
      await sleep(350);
    }

    // 10. CommandPaletteModal
    await client.evaluate(
      `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); return true; })()`,
    );
    const paletteReady = await client
      .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
        timeout: 8000,
        interval: 150,
        label: 'CommandPaletteModal dialog',
      })
      .catch(() => false);
    check('CommandPaletteModal opens', Boolean(paletteReady), profile.name);
    if (paletteReady) {
      await audit('CommandPaletteModal');
      await client.pressEscape();
      await sleep(350);
    }

    // 11. SelectionCompareDock (Transfers -> Shortlist -> add 2 targets to Compare Tray -> Compare)
    await clickTab(client.evaluate, sleep, 'Transfers');
    await sleep(700);
    await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button, main [role="tab"]')].find(
        (b) => b.getClientRects().length > 0 && /Shortlist/i.test((b.textContent || '').trim()),
      );
      if (btn) btn.click();
    })()`);
    await sleep(700);
    const compareDockOpened = await client.evaluate(`(async () => {
      const trayButtons = [...document.querySelectorAll('main button')].filter(
        (b) => b.getClientRects().length > 0 && /\\+\\s*Tray|^Tray$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (trayButtons.length < 2) return false;
      trayButtons[0].click();
      await new Promise((r) => setTimeout(r, 200));
      trayButtons[1].click();
      await new Promise((r) => setTimeout(r, 450));
      const openBtn = [...document.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && /^Compare\\s*\\(\\d+\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (openBtn) openBtn.click();
      return Boolean(openBtn);
    })()`);
    const compareDockReady = compareDockOpened
      ? await client
          .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
            timeout: 8000,
            interval: 150,
            label: 'SelectionCompareDock dialog',
          })
          .catch(() => false)
      : false;
    check('SelectionCompareDock opens', Boolean(compareDockReady), profile.name);
    if (compareDockReady) {
      await audit('SelectionCompareDock');
      await client.pressEscape();
      await sleep(350);
      await client.evaluate(`(() => {
        const clearBtn = [...document.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /^Clear\\b/i.test((b.textContent || '').trim()),
        );
        if (clearBtn) clearBtn.click();
      })()`);
      await sleep(200);
    }

    // 12. FindSimilarReplacementsDrawer & nested 13. ReplacementCompareOverlay (Squad -> outfield player -> Find Similar -> Compare)
    await clickTab(client.evaluate, sleep, 'Squad');
    await sleep(700);
    const directFindSimilarClicked = await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button[aria-label*="Find similar replacements for" i]')].find(
        (b) => b.getClientRects().length > 0 && !/David Raya/i.test(b.getAttribute('aria-label') || ''),
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })()`);
    let playerModalForSimilarReady = false;
    let findSimilarOpened = Boolean(directFindSimilarClicked);
    if (!findSimilarOpened) {
      const playerOpenedForSimilar = await client.evaluate(`(() => {
        const target = [...document.querySelectorAll('main tbody tr[tabindex="0"], main button[aria-label*="Inspect " i], main button')].find((el) => {
          if (el.getClientRects().length === 0) return false;
          return /Declan Rice|Bukayo Saka|Kai Havertz|Martin Odegaard|William Saliba|Gabriel Martinelli/i.test(el.textContent || '');
        });
        if (!target) return false;
        target.scrollIntoView({ block: 'center' });
        target.click();
        return true;
      })()`);
      playerModalForSimilarReady = playerOpenedForSimilar
        ? await client
            .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
              timeout: 8000,
              interval: 150,
              label: 'PlayerDetailModal for Find Similar',
            })
            .catch(() => false)
        : false;
      findSimilarOpened = playerModalForSimilarReady
        ? await client.evaluate(`(() => {
            const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
            if (!dialog) return false;
            const btn = [...dialog.querySelectorAll('button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                (/Find Similar/i.test((b.textContent || '').trim()) ||
                  /Find similar/i.test(b.getAttribute('aria-label') || '')),
            );
            if (!btn) return false;
            btn.scrollIntoView({ block: 'center' });
            btn.click();
            return true;
          })()`)
        : false;
    }
    const findSimilarReady = findSimilarOpened
      ? await client
          .waitFor(`Boolean(document.querySelector('[data-testid="find-similar-drawer"]'))`, {
            timeout: 8000,
            interval: 150,
            label: 'FindSimilarReplacementsDrawer dialog',
          })
          .catch(() => false)
      : false;
    check('FindSimilarReplacementsDrawer opens', Boolean(findSimilarReady), profile.name);
    if (findSimilarReady) {
      await sleep(300);
      await audit('FindSimilarReplacementsDrawer');
      const replaceCompareOpened = await client.evaluate(`(() => {
        const drawer = document.querySelector('[data-testid="find-similar-drawer"]');
        if (!drawer) return false;
        const btn = [...drawer.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /^Compare\\b/i.test((b.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.scrollIntoView({ block: 'center' });
        btn.click();
        return true;
      })()`);
      const replaceCompareReady = replaceCompareOpened
        ? await client
            .waitFor(
              `[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some((d) => /Compare replacement|Replacement Compare vs Departing Player/i.test((d.getAttribute('aria-label') || '') + ' ' + (d.textContent || '')))`,
              {
                timeout: 8000,
                interval: 150,
                label: 'ReplacementCompareOverlay dialog',
              },
            )
            .catch(() => false)
        : false;
      check('ReplacementCompareOverlay opens', Boolean(replaceCompareReady), profile.name);
      if (replaceCompareReady) {
        await sleep(300);
        await audit('ReplacementCompareOverlay');
        await client.pressEscape();
        await sleep(350);
      }
      await client.pressEscape();
      await sleep(350);
    }
    if (playerModalForSimilarReady) {
      await client.pressEscape();
      await sleep(300);
    }

    // 14. SetPieceImportAuditDrawer (Tactics -> Set Pieces -> attach .fmf file)
    await client.navigate(new URL('?tab=tactics&panel=setpieces', args.url).toString(), 1500);
    await client.evaluate(axeSource);
    const tmpFmfDir = mkdtempSync(join(tmpdir(), 'fm27-fmf-audit-'));
    try {
      const sampleFmfPath = join(tmpFmfDir, 'audit-sample.fmf');
      writeFileSync(sampleFmfPath, 'invalid-fmf-sample-for-audit-drawer');
      const hasFmfInput = await client.evaluate(
        `Boolean(document.querySelector('main input[type="file"][accept*=".fmf" i]'))`,
      );
      if (hasFmfInput) {
        await client.setFileInput('main input[type="file"][accept*=".fmf" i]', sampleFmfPath);
      }
      const spAuditReady = hasFmfInput
        ? await client
            .waitFor(`Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))`, {
              timeout: 8000,
              interval: 150,
              label: 'SetPieceImportAuditDrawer dialog',
            })
            .catch(() => false)
        : false;
      check('SetPieceImportAuditDrawer opens', Boolean(spAuditReady), profile.name);
      if (spAuditReady) {
        await audit('SetPieceImportAuditDrawer');
        await client.pressEscape();
        await sleep(350);
      }
    } finally {
      rmSync(tmpFmfDir, { recursive: true, force: true });
    }
  }

  await auditCalibrationLab(client, audit, check, { required: true });
  await auditSevenInteractiveOverlays(client, profile, audit, check);

  console.log(`  ${profile.name} done in ${Math.round((Date.now() - started) / 1000)}s`);
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: npm run a11y:audit -- [--save=path.fm] [--profile=desktop|mobile|both] [--url=...] [--json]',
    );
    return;
  }

  let axeSource;
  try {
    axeSource = readFileSync(AXE_PATH, 'utf8');
  } catch {
    console.error(`axe-core not found at ${AXE_PATH}. Run npm install.`);
    process.exit(2);
  }

  const stopBrowser = await ensureBrowser(args.cdp);

  const results = [];
  const client = await connect(args.cdp);
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');

    // Clear from the browser side once so first-run landmark checks run on empty storage
    // before the real .fm save is imported once and shared across subsequent profiles.
    await client.navigate('about:blank', 500).catch(() => null);
    await client
      .send('Storage.clearDataForOrigin', {
        origin: new URL(args.url).origin,
        storageTypes: 'all',
      })
      .catch(() => null);

    for (const name of args.profiles) {
      const profile = VIEWPORTS[name];
      if (!profile) throw new Error(`Unknown profile ${name}`);
      console.log(`\n${name} ${profile.viewport.width}x${profile.viewport.height} (first run)`);
      await runFirstRunChecks(client, client.send, profile, args, axeSource, results);
    }

    if (!args.save && !args.seed) {
      console.log('  save audits skipped (no --save or --seed)');
    } else {
      for (let idx = 0; idx < args.profiles.length; idx += 1) {
        const name = args.profiles[idx];
        const profile = VIEWPORTS[name];
        console.log(
          `\n${name} ${profile.viewport.width}x${profile.viewport.height} (${args.seed ? 'seeded state' : 'loaded save'})`,
        );
        await runLoadedSaveChecks(
          client,
          client.send,
          profile,
          args,
          axeSource,
          args.save,
          results,
          {
            shouldImportSave: idx === 0,
          },
        );
      }
    }
  } finally {
    client.close();
    stopBrowser();
  }

  const failures = results.filter((result) => !result.ok);
  if (args.json) console.log(JSON.stringify({ results }, null, 2));

  const byImpact = new Map();
  for (const failure of failures) {
    const key = failure.check.replace(/\s.*$/, '');
    byImpact.set(key, (byImpact.get(key) || 0) + 1);
  }
  console.log('');
  if (failures.length === 0) {
    console.log(
      `PASS: ${results.length} accessibility checks clean across ${args.profiles.join(', ')}`,
    );
  } else {
    console.log(`FAIL: ${failures.length} of ${results.length} checks failed`);
    for (const [rule, count] of byImpact) console.log(`  - ${rule}: ${count}`);
    for (const failure of failures.slice(0, 40)) {
      console.log(`  * [${failure.profile}] ${failure.check} — ${failure.detail}`);
    }
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
