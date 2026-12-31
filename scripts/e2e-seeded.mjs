#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic seeded Chromium-over-CDP browser E2E gate for PR and release CI.
 * Runs without any external `.fm` save file by seeding the built-in campaign
 * fixture (`scripts/lib/campaign-seed.mjs`) into `localStorage` after bypassing
 * the VitePWA service worker and HTTP cache.
 *
 * Walks both desktop (`1440x900`, fine pointer + hover) and mobile (`390x844`,
 * coarse touch) viewports through:
 *   1. Clean onboarding empty state + served bundle verification
 *   2. Seeded campaign hydration (`Arsenal`, 14 players)
 *   3. Navigation and rendering across all six top-level tabs + fail-fast sub-tabs
 *   4. Interactive modal open/close (`PlayerDetailModal` on Squad, strict Escape close)
 *   5. State-mutating flows (stubbed Analyst chat reply + reload persistence,
 *      Shortlist target tracking + `localStorage` persistence after reload)
 *   6. Post-mutation campaign backup export, browser wipe, restore, and reload
 *      persistence (verifying Analyst transcript & pinned Benjamin Sesko survive)
 *   7. Error-recovery flows (corrupt backup JSON validation, Analyst API HTTP 500
 *      and scoped network failure fallback + Retry Live AI in-place recovery)
 *   8. Modular R420-R585 workflows (`scripts/lib/e2e-scenarios/`):
 *      - Multi-tab browser storage clear broadcast
 *      - Cross-tab concurrent edit conflict (`Load Latest` & `Keep Local`)
 *      - Demo Mode isolation & exit campaign rehydration
 *      - Save Chronicle chapter edit, Undo toast recovery & IndexedDB reload
 *      - Multi-cohort market scan filtering & Find Similar replacements drawer
 *      - FMF v8 set-piece routine pack import & audit drawer
 *      - `?share=` read-only link view & on-demand hub activation
 *      - `ShareReportModal` loading guards, injected-failure Retry, & link generation
 *      - Tactics pitch swap, IP/OOP role override confirm, reset undo toast & reload
 *      - Mentoring Editor group create/edit, R502 guardrails, unsaved-exit prompt & reload
 *      - `PersonalPlaybookManager` create, reload persistence, 2-tap delete & fallback
 *      - `CommandPaletteModal` Ctrl+K open, query filter, keyboard nav & Escape close
 *   9. Corrupt `localStorage` boot recovery + zero uncaught runtime/console/HTTP
 *      errors and zero `AppErrorBoundary` fallbacks
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  connect,
  currentBundle,
  ensureBrowser,
  SAVE_HYDRATED_MARKER_EXPR,
  TAB_TARGETS,
  waitForDownload,
  withExpectedErrors,
  withFetchStub,
} from './lib/browser.mjs';
import { buildBuiltinCampaignSeed } from './lib/campaign-seed.mjs';
import { HEADING_HIERARCHY_AUDIT_EXPR } from './lib/heading-hierarchy.mjs';
import {
  applyProfileEmulation,
  CHAT_STORAGE_KEY,
  EXPECTED_CLUB,
  EXPECTED_PLAYERS,
  hasErrorBoundary,
  openTransfersShortlistSubTab,
  readHydratedSummary,
  readShortlistTargetPinState,
  reloadAndWait,
  reloadAndWaitHydrated,
  resetBrowserState,
  SEEDED_HYDRATED_EXPR,
  SEEDED_SHORTLIST_TARGET,
  seedAndReload,
  selectSubTabDeterministic,
  selectTabDeterministic,
  STATE_KEY,
  TRACKED_TARGETS_KEY,
} from './lib/e2e-scenarios/helpers.mjs';
import { runBackupRestoreConfirmScenario } from './lib/e2e-scenarios/backup-restore-confirm.mjs';
import { runCancellableAiRequestsScenario } from './lib/e2e-scenarios/cancellable-ai-requests.mjs';
import { runCommandPaletteScenario } from './lib/e2e-scenarios/command-palette.mjs';
import { runCompanionCrossTabSyncScenario } from './lib/e2e-scenarios/companion-cross-tab-sync.mjs';
import { runCrossTabEditConflictScenario } from './lib/e2e-scenarios/cross-tab-edit-conflict.mjs';
import { runDecisionImpactScenario } from './lib/e2e-scenarios/decision-impact.mjs';
import { runDemoModeRehydrationScenario } from './lib/e2e-scenarios/demo-mode-rehydration.mjs';
import { runFastSyncRecoveryScenario } from './lib/e2e-scenarios/fast-sync-recovery.mjs';
import { runFinanceShortlistPlannerScenario } from './lib/e2e-scenarios/finance-shortlist-planner.mjs';
import { runFmDecodeCancellationScenario } from './lib/e2e-scenarios/fm-decode-cancellation.mjs';
import { runHubAuthAndDecodeRecoveryScenario } from './lib/e2e-scenarios/hub-auth-and-decode-recovery.mjs';
import { runLeagueRivalsProjectionsScenario } from './lib/e2e-scenarios/league-rivals-projections.mjs';
import { runMarketScanAndFindSimilarScenario } from './lib/e2e-scenarios/market-scan-find-similar.mjs';
import { runMentoringEditorScenario } from './lib/e2e-scenarios/mentoring-editor.mjs';
import { runMentoringMapMarketScenario } from './lib/e2e-scenarios/mentoring-map-market.mjs';
import { runMultiTabClearSyncScenario } from './lib/e2e-scenarios/multi-tab-clear-sync.mjs';
import { runOfflinePwaAndUpdateDeferralScenario } from './lib/e2e-scenarios/offline-pwa-and-update-deferral.mjs';
import { runPersonalPlaybookManagerScenario } from './lib/e2e-scenarios/personal-playbook-manager.mjs';
import { runPrivacyOptOutAndTelemetryScenario } from './lib/e2e-scenarios/privacy-opt-out-and-telemetry.mjs';
import { runRecapAndYouthRadarScenario } from './lib/e2e-scenarios/recap-and-youth-radar.mjs';
import { runRecapConquestRadarProgressionScenario } from './lib/e2e-scenarios/recap-conquest-radar-progression.mjs';
import { runSaveChronicleScenario } from './lib/e2e-scenarios/save-chronicle.mjs';
import { runSaveLibraryScenario } from './lib/e2e-scenarios/save-library.mjs';
import { runSetPieceImportAuditScenario } from './lib/e2e-scenarios/set-piece-import.mjs';
import { runShareLinkViewScenario } from './lib/e2e-scenarios/share-link-view.mjs';
import { runShareReportModalScenario } from './lib/e2e-scenarios/share-report-modal.mjs';
import { runShortlistPassportRecheckScenario } from './lib/e2e-scenarios/shortlist-passport-recheck.mjs';
import { runSquadAnalyticsWageValueScenario } from './lib/e2e-scenarios/squad-analytics-wage-value.mjs';
import { runStaffMarketScenario } from './lib/e2e-scenarios/staff-market.mjs';
import { runTacticsMutationsScenario } from './lib/e2e-scenarios/tactics-mutations.mjs';
import { runVirtualizedShortlistScenario } from './lib/e2e-scenarios/virtualized-shortlist.mjs';

const AXE_PATH = resolve(process.cwd(), 'node_modules/axe-core/axe.min.js');

const TABS = [
  { label: 'Hub', expected: /Command Hub|Club KPIs|Arsenal|Analyst/i },
  { label: 'Squad', expected: /Squad|David Raya|William Saliba|Bukayo Saka/i },
  { label: 'Tactics', expected: /Tactics|4-3-3|Pitch|Formation|XI/i },
  { label: 'Transfers', expected: /Transfer|Shortlist|Squad Audit|Contracts/i },
  { label: 'Matches', expected: /Match|Chelsea|Inter Milan|Liverpool/i },
  { label: 'Staff', expected: /Staff|Albert Stuivenberg|Nicolas Jover/i },
];

const PROFILES = {
  desktop: {
    name: 'desktop',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    mobile: false,
    touch: false,
    userAgent: null,
    mediaFeatures: [
      { name: 'pointer', value: 'fine' },
      { name: 'hover', value: 'hover' },
      { name: 'any-pointer', value: 'fine' },
      { name: 'any-hover', value: 'hover' },
    ],
  },
  mobile: {
    name: 'mobile',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    mobile: true,
    touch: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    mediaFeatures: [
      { name: 'pointer', value: 'coarse' },
      { name: 'hover', value: 'none' },
      { name: 'any-pointer', value: 'coarse' },
      { name: 'any-hover', value: 'none' },
    ],
  },
};

function parseArgs(argv) {
  const args = {
    url: process.env.E2E_URL || 'http://127.0.0.1:12000',
    cdp: process.env.CDP_URL || 'http://127.0.0.1:9222',
    profiles: ['desktop', 'mobile'],
    screenshotDir: null,
    json: false,
    help: false,
  };
  for (const raw of argv.slice(2)) {
    const eq = raw.indexOf('=');
    const key = eq === -1 ? raw : raw.slice(0, eq);
    const value = eq === -1 ? undefined : raw.slice(eq + 1);
    if (key === '--url' && value) args.url = value;
    else if (key === '--cdp' && value) args.cdp = value;
    else if (key === '--profile' && value) {
      args.profiles = value === 'both' ? ['desktop', 'mobile'] : [value];
    } else if (key === '--screenshot-dir' && value) args.screenshotDir = value;
    else if (key === '--json') args.json = true;
    else if (key === '--help' || key === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${raw}`);
  }
  return args;
}

async function captureScreenshot(client, dir, filename) {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const shot = await client.send('Page.captureScreenshot', { format: 'png' });
  const data = shot.result?.data;
  if (data) {
    writeFileSync(join(dir, filename), Buffer.from(data, 'base64'));
  }
}

async function waitForAnalystComposer(client, timeout = 20000) {
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const box = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          const button = document.querySelector('button[aria-label="Send message"]');
          return Boolean(box && button && !button.disabled);
        })()`,
        { timeout, interval: 150, label: 'Analyst composer ready' },
      )
      .catch(() => false),
  );
}

async function sendAnalystPrompt(client, message, timeout = 20000) {
  const ready = await waitForAnalystComposer(client, timeout);
  if (!ready) return false;
  const typed = Boolean(
    await client
      .evaluate(
        `(() => {
          const box = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          if (!box) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
          if (!setter) return false;
          setter.call(box, ${JSON.stringify(message)});
          box.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`,
      )
      .catch(() => false),
  );
  if (!typed) return false;
  const valueCommitted = Boolean(
    await client
      .waitFor(
        `(() => {
          const box = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          const button = document.querySelector('button[aria-label="Send message"]');
          return Boolean(box && box.value === ${JSON.stringify(message)} && button && !button.disabled);
        })()`,
        { timeout: 5000, interval: 50, label: 'Analyst prompt value committed' },
      )
      .catch(() => false),
  );
  if (!valueCommitted) return false;
  return Boolean(
    await client
      .evaluate(
        `(() => {
          const button = document.querySelector('button[aria-label="Send message"]');
          if (!button || button.disabled) return false;
          button.click();
          return true;
        })()`,
      )
      .catch(() => false),
  );
}

async function checkHeadingHierarchy(client, axeSource, screenLabel, check) {
  const hasAxe = Boolean(await client.evaluate(`Boolean(window.axe)`));
  if (!hasAxe) {
    await client.evaluate(axeSource);
  }
  const axeRaw = await client.evaluate(`(async () => {
    const axeRes = await axe.run(document, {
      runOnly: { type: 'rule', values: ['heading-order'] },
    });
    const axeViolations = axeRes.violations.flatMap((v) =>
      v.nodes.slice(0, 3).map((n) => (n.target || []).join(' ') + ': ' + (n.html || '').slice(0, 80)),
    );
    return JSON.stringify({ axeViolations });
  })()`);
  const headingRaw = await client.evaluate(HEADING_HIERARCHY_AUDIT_EXPR);
  const { axeViolations } = JSON.parse(axeRaw);
  const { headingCount, visualInversions, undersizedH2 } = JSON.parse(headingRaw);
  const sizeInversions = [
    ...visualInversions.map(
      (v) =>
        `${v.higherTag}(${v.higherSize.toFixed(1)}px "${v.higherText}") < ${v.lowerTag}(${v.lowerSize.toFixed(1)}px "${v.lowerText}")`,
    ),
    ...undersizedH2.map((h) => `${h.tag}(${h.fontSize.toFixed(1)}px "${h.text}") < 14px`),
  ];
  const ok = axeViolations.length === 0 && sizeInversions.length === 0;
  const detail = ok
    ? `${headingCount} headings`
    : [...axeViolations, ...sizeInversions].slice(0, 3).join(' | ');
  check(`heading-order & monotonic scale on ${screenLabel}`, ok, detail);
}

async function runProfile(client, profile, args, seedJson, bundleName, axeSource, results) {
  const started = Date.now();
  const consoleBaseline = client.consoleErrors.length;
  const httpBaseline = client.httpErrors.length;
  const downloadDir = mkdtempSync(join(tmpdir(), `fm27-e2e-${profile.name}-`));

  const check = (name, ok, detail = '') => {
    results.push({ profile: profile.name, name, ok, detail });
    const mark = ok ? 'ok  ' : 'FAIL';
    console.log(`  ${mark} ${name}${detail ? ` — ${detail}` : ''}`);
    return ok;
  };

  try {
    await client.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
      eventsEnabled: true,
    });
    await applyProfileEmulation(client, profile);

    // 1. Onboarding empty state
    await resetBrowserState(client, args.url);
    const onboarding = await client.evaluate(`(() => {
      const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
      const scripts = [...document.querySelectorAll('script[src]')].map((s) => s.getAttribute('src')).join(' ');
      return {
        hasShell: Boolean(document.querySelector('main[data-active-tab]')),
        alreadyHydrated: Boolean(${SAVE_HYDRATED_MARKER_EXPR}),
        mentionsImport: /Start with your save file|\\.fm|Import|Squad View/i.test(text),
        scripts,
      };
    })()`);
    const onboardingBoundary = await hasErrorBoundary(client);
    check(
      'onboarding empty state renders cleanly without hydrated save',
      Boolean(
        onboarding?.hasShell &&
        !onboarding.alreadyHydrated &&
        onboarding.mentionsImport &&
        !onboardingBoundary,
      ),
      onboardingBoundary ? 'AppErrorBoundary rendered' : '',
    );
    if (bundleName) {
      check(
        'browser loaded current production bundle',
        Boolean(onboarding?.scripts && onboarding.scripts.includes(bundleName)),
        bundleName,
      );
    }

    // 2. Seed deterministic campaign state and hydrate
    await seedAndReload(client, seedJson, 'seeded campaign hydration');
    const hydrated = await readHydratedSummary(client);
    const hydratedBoundary = await hasErrorBoundary(client);
    check(
      'seeded campaign hydrates Arsenal with 14 players',
      Boolean(
        hydrated.hydratedMarker > 0 &&
        hydrated.hasClubText &&
        hydrated.stored?.clubName === EXPECTED_CLUB &&
        hydrated.stored?.players === EXPECTED_PLAYERS &&
        !hydratedBoundary,
      ),
      `${hydrated.stored?.clubName || 'none'} · ${hydrated.stored?.players || 0} players`,
    );
    await captureScreenshot(client, args.screenshotDir, `e2e-${profile.name}-hub.png`);

    if (profile.name === 'desktop') {
      await client.evaluate(`(() => {
        const ev = new Event('beforeinstallprompt', { cancelable: true });
        ev.prompt = () => Promise.resolve();
        ev.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      })()`);
      const desktopInstallMenu = await client.evaluate(`(() => {
        const trigger = document.querySelector('button[aria-label="More actions"]');
        if (!trigger) return { hasTrigger: false };
        trigger.click();
        return { hasTrigger: true };
      })()`);
      let hasInstallMenuItem = false;
      if (desktopInstallMenu?.hasTrigger) {
        hasInstallMenuItem = Boolean(
          await client
            .waitFor(
              `(() => {
                const menu = document.getElementById('desktop-header-overflow-menu');
                if (!menu) return false;
                const items = [...menu.querySelectorAll('[role="menuitem"]')];
                return items.some((el) => /Install App/i.test(el.textContent || ''));
              })()`,
              { timeout: 6000, interval: 100, label: 'desktop Install App menuitem' },
            )
            .catch(() => false),
        );
        await client.evaluate(`(() => {
          const trigger = document.querySelector('button[aria-label="More actions"]');
          if (trigger && document.getElementById('desktop-header-overflow-menu')) trigger.click();
        })()`);
        await client
          .waitFor(`!document.getElementById('desktop-header-overflow-menu')`, {
            timeout: 5000,
            interval: 100,
            label: 'desktop overflow menu closed',
          })
          .catch(() => false);
      }
      check(
        'desktop header overflow menu exposes Install App after beforeinstallprompt',
        hasInstallMenuItem,
        hasInstallMenuItem ? 'Install App menuitem present' : 'Install App menuitem missing',
      );
    }

    // 3. Navigate all six top-level tabs
    const desktopInstallBannerLeaks = [];
    for (const tab of TABS) {
      const opened = await selectTabDeterministic(client, tab.label);
      if (!opened) {
        check(`tab ${tab.label} opens and renders`, false, 'selectTabDeterministic returned false');
        continue;
      }
      const tabState = await client.evaluate(`(() => {
        const main = document.querySelector('main[data-active-tab]');
        const text = (main?.innerText || '').replace(/\\s+/g, ' ').trim();
        const installBanner = document.querySelector('[aria-label="Install FM27 Command Hub"]');
        const installBannerVisible = Boolean(
          installBanner &&
            installBanner.getClientRects().length > 0 &&
            window.getComputedStyle(installBanner).display !== 'none',
        );
        return {
          activeTab: main?.getAttribute('data-active-tab') || null,
          textLen: text.length,
          text,
          installBannerVisible,
        };
      })()`);
      if (profile.name === 'desktop' && tabState.installBannerVisible) {
        desktopInstallBannerLeaks.push(tab.label);
      }
      const boundary = await hasErrorBoundary(client);
      const expectedTabKey = TAB_TARGETS[tab.label].tab;
      const ok = Boolean(
        tabState.activeTab === expectedTabKey &&
        tabState.textLen > 120 &&
        tab.expected.test(tabState.text) &&
        !boundary,
      );
      check(
        `tab ${tab.label} opens and renders`,
        ok,
        boundary
          ? 'AppErrorBoundary rendered'
          : `${tabState.activeTab} · ${tabState.textLen} chars`,
      );
      if (ok) {
        await checkHeadingHierarchy(client, axeSource, tab.label, check);
      }
    }

    // 3b. Seeded sub-views heading-order & monotonic scale gate across all 6 tabs
    for (const urlSubView of [
      {
        label: 'Hub — Finances',
        query: '?tab=sync&panel=finances',
        expectedTab: 'sync',
        expectedPanel: 'finances',
      },
      {
        label: 'Hub — Journey',
        query: '?tab=sync&panel=journey',
        expectedTab: 'sync',
        expectedPanel: 'journey',
      },
      {
        label: 'Tactics — Match Prep',
        query: '?tab=tactics&panel=prep',
        expectedTab: 'tactics',
        expectedPanel: 'prep',
      },
      {
        label: 'Tactics — Set Pieces',
        query: '?tab=tactics&panel=setpieces',
        expectedTab: 'tactics',
        expectedPanel: 'setpieces',
      },
      {
        label: 'Squad — Analytics',
        query: '?tab=squad&panel=analytics',
        expectedTab: 'squad',
        expectedPanel: 'analytics',
      },
      {
        label: 'Squad — Compare',
        query: '?tab=squad&panel=compare',
        expectedTab: 'squad',
        expectedPanel: 'compare',
      },
      {
        label: 'Recruitment — Shortlist',
        query: '?tab=recruitment&panel=shortlist',
        expectedTab: 'recruitment',
        expectedPanel: 'shortlist',
      },
      {
        label: 'Recruitment — Depth Audit',
        query: '?tab=recruitment&panel=audit',
        expectedTab: 'recruitment',
        expectedPanel: 'audit',
      },
      {
        label: 'Matches — Trends',
        query: '?tab=matches&panel=trends',
        expectedTab: 'matches',
        expectedPanel: 'trends',
      },
      {
        label: 'Staff — Matrix',
        query: '?tab=staff&panel=matrix',
        expectedTab: 'staff',
        expectedPanel: 'matrix',
      },
      {
        label: 'Staff — Org Chart',
        query: '?tab=staff&panel=chart',
        expectedTab: 'staff',
        expectedPanel: 'chart',
      },
      {
        label: 'Staff — Hire Targets',
        query: '?tab=staff&panel=targets',
        expectedTab: 'staff',
        expectedPanel: 'targets',
      },
      {
        label: 'Staff — Job Market',
        query: '?tab=staff&panel=jobs',
        expectedTab: 'staff',
        expectedPanel: 'jobs',
      },
    ]) {
      const targetUrl = new URL(urlSubView.query, args.url).toString();
      await client.navigate(targetUrl, 0);
      await client.waitFor(
        `(() => {
          const main = document.querySelector('main[data-active-tab]');
          const params = new URLSearchParams(window.location.search);
          return (
            main?.getAttribute('data-active-tab') === ${JSON.stringify(urlSubView.expectedTab)} &&
            params.get('panel') === ${JSON.stringify(urlSubView.expectedPanel)} &&
            (main?.innerText || '').trim().length > 100
          );
        })()`,
        { timeout: 15000, interval: 150, label: urlSubView.label },
      );
      await checkHeadingHierarchy(client, axeSource, urlSubView.label, check);
    }

    // Fail fast if Squad tab or any Squad sub-tab fails to switch
    const openedSquadForSubTabs = await selectTabDeterministic(client, 'Squad');
    if (!openedSquadForSubTabs) {
      check(
        'Squad sub-tabs switch and pass heading-order check',
        false,
        'could not open Squad tab',
      );
    } else {
      for (const subTab of ['Analytics', 'Compare', 'Training', 'Progress']) {
        const switched = await selectSubTabDeterministic(
          client,
          `^${subTab}$`,
          `Squad — ${subTab}`,
        );
        if (!switched) {
          check(
            `heading-order & monotonic scale on Squad — ${subTab}`,
            false,
            `Squad sub-tab "${subTab}" failed to switch`,
          );
        } else {
          await checkHeadingHierarchy(client, axeSource, `Squad — ${subTab}`, check);
        }
      }
      const returnedToPlayers = await selectSubTabDeterministic(
        client,
        '^Players$',
        'Squad — Players',
      );
      if (!returnedToPlayers) {
        check('Squad returns to Players sub-tab', false, 'Players sub-tab failed to switch');
      }
    }

    // Fail fast if Staff tab or any Staff sub-tab fails to switch
    const openedStaffForSubTabs = await selectTabDeterministic(client, 'Staff');
    if (!openedStaffForSubTabs) {
      check(
        'Staff sub-tabs switch and pass heading-order check',
        false,
        'could not open Staff tab',
      );
    } else {
      for (const subTab of [
        { label: 'Matrix', re: '^(Training & Dept Matrix|Matrix)$' },
        { label: 'Org Chart', re: '^Org Chart$' },
        { label: 'Hire Targets', re: '^Hire Targets' },
        { label: 'Job Market', re: '^Job Market' },
      ]) {
        const switched = await selectSubTabDeterministic(
          client,
          subTab.re,
          `Staff — ${subTab.label}`,
        );
        if (!switched) {
          check(
            `heading-order & monotonic scale on Staff — ${subTab.label}`,
            false,
            `Staff sub-tab "${subTab.label}" failed to switch`,
          );
        } else {
          await checkHeadingHierarchy(client, axeSource, `Staff — ${subTab.label}`, check);
        }
      }
    }

    if (profile.name === 'desktop') {
      check(
        'desktop profile hides floating PWA install banner across populated tabs after beforeinstallprompt',
        desktopInstallBannerLeaks.length === 0,
        desktopInstallBannerLeaks.length === 0
          ? 'hidden on all 6 tabs'
          : `visible on: ${desktopInstallBannerLeaks.join(', ')}`,
      );
    }

    // 4. Interactive modal flow: open PlayerDetailModal on Squad and require Escape to close
    const onSquad = await selectTabDeterministic(client, 'Squad');
    let modalOpened = false;
    let modalClosedByEscape = false;
    let modalDetail = '';
    if (onSquad) {
      await client
        .waitFor(
          `(() => {
            const scope = document.querySelector('main') || document;
            return /David Raya|William Saliba|Bukayo Saka/i.test(scope.innerText || '');
          })()`,
          { timeout: 10000, interval: 150, label: 'Squad player rows ready' },
        )
        .catch(() => false);
      const clickedPlayer = await client.evaluate(`(() => {
        const scope = document.querySelector('main') || document;
        const buttons = [...scope.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
        const target = buttons.find((b) => /David Raya|William Saliba|Bukayo Saka/i.test(b.textContent || ''));
        if (target) {
          target.click();
          return target.textContent.trim().slice(0, 40);
        }
        const rows = [...scope.querySelectorAll('tr, [role="button"]')].filter((el) => el.getClientRects().length > 0);
        const row = rows.find((el) => /David Raya|William Saliba|Bukayo Saka/i.test(el.textContent || ''));
        if (row) {
          row.click();
          return (row.textContent || '').trim().slice(0, 40);
        }
        return '';
      })()`);
      if (clickedPlayer) {
        modalOpened = Boolean(
          await client
            .waitFor(
              `(() => {
                const dialog = document.querySelector('[role="dialog"]');
                return Boolean(dialog && /David Raya|William Saliba|Bukayo Saka/i.test(dialog.innerText || ''));
              })()`,
              { timeout: 10000, interval: 150, label: 'PlayerDetailModal dialog' },
            )
            .catch(() => false),
        );
        const modalBoundary = await hasErrorBoundary(client);
        if (modalBoundary) modalOpened = false;
        if (modalOpened) {
          await captureScreenshot(
            client,
            args.screenshotDir,
            `e2e-${profile.name}-player-modal.png`,
          );
          await checkHeadingHierarchy(client, axeSource, 'PlayerDetailModal (Overview)', check);
          for (const modalTab of [
            { label: 'Attributes', re: '^(Attributes|Attrs)$' },
            { label: 'Roles & Pitch', re: '^(Roles & Pitch|Roles)$' },
            { label: 'Engine & Charts', re: '^(Engine & Charts|Charts)$' },
            { label: 'Stats & Contract', re: '^(Stats & Contract|Contract)$' },
          ]) {
            const tabClicked = Boolean(
              await client.evaluate(`(() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return false;
                const re = new RegExp(${JSON.stringify(modalTab.re)}, 'i');
                const btn = [...dialog.querySelectorAll('button[role="tab"], button')].find((b) =>
                  re.test((b.innerText || b.textContent || '').trim()),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`),
            );
            const tabSwitched =
              tabClicked &&
              Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const dialog = document.querySelector('[role="dialog"]');
                      if (!dialog) return false;
                      const re = new RegExp(${JSON.stringify(modalTab.re)}, 'i');
                      const btn = [...dialog.querySelectorAll('button[role="tab"]')].find((b) =>
                        re.test((b.innerText || b.textContent || '').trim()),
                      );
                      return btn ? btn.getAttribute('aria-selected') === 'true' : true;
                    })()`,
                    {
                      timeout: 8000,
                      interval: 100,
                      label: `PlayerDetailModal tab ${modalTab.label}`,
                    },
                  )
                  .catch(() => false),
              );
            if (!tabSwitched) {
              check(
                `heading-order & monotonic scale on PlayerDetailModal (${modalTab.label})`,
                false,
                `PlayerDetailModal tab "${modalTab.label}" failed to switch`,
              );
            } else {
              await checkHeadingHierarchy(
                client,
                axeSource,
                `PlayerDetailModal (${modalTab.label})`,
                check,
              );
            }
          }

          // Strict Escape dismissal (no silent Close button fallback)
          await client.pressEscape();
          modalClosedByEscape = Boolean(
            await client
              .waitFor(`!document.querySelector('[role="dialog"]')`, {
                timeout: 6000,
                interval: 100,
                label: 'PlayerDetailModal closed via Escape',
              })
              .catch(() => false),
          );
        }
        modalDetail = clickedPlayer;
      } else {
        modalDetail = 'no clickable player row found';
      }
    } else {
      modalDetail = 'could not return to Squad tab';
    }
    check(
      'PlayerDetailModal opens and closes cleanly via Escape',
      modalOpened && modalClosedByEscape,
      `${modalDetail} (opened=${modalOpened}, closedByEscape=${modalClosedByEscape})`,
    );

    // 5. State-mutating flows (executed BEFORE backup export/restore):
    //    Analyst chat stubbed reply + Shortlist target tracking
    const analystStubMarker = `SEEDED-STUB-ANALYST-${profile.name.toUpperCase()}`;
    const onHubForChat = await selectTabDeterministic(client, 'Hub');
    let chatStubOk = false;
    let chatStubDetail = '';
    if (onHubForChat) {
      await withFetchStub(
        client,
        {
          urlPattern: '*tactical-chat*',
          status: 200,
          json: {
            analysisMarkdown: `## ${analystStubMarker}\n\nRotate Bukayo Saka after 65 minutes and protect William Saliba ahead of Nottingham Forest.`,
            sourceCitations: [],
          },
        },
        async (stub) => {
          const sent = await sendAnalystPrompt(
            client,
            `Seeded E2E (${profile.name}): who should we rotate for Nottingham Forest?`,
          );
          if (!sent) {
            chatStubDetail = 'Analyst composer was not ready';
            return;
          }
          const rendered = Boolean(
            await client
              .waitFor(
                `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(analystStubMarker)})`,
                { timeout: 15000, interval: 150, label: 'stubbed Analyst reply' },
              )
              .catch(() => false),
          );
          const composerSettled = await waitForAnalystComposer(client, 15000);
          const chatBoundary = await hasErrorBoundary(client);
          chatStubOk = Boolean(
            rendered && composerSettled && stub.intercepted.length >= 1 && !chatBoundary,
          );
          chatStubDetail = chatBoundary
            ? 'AppErrorBoundary rendered'
            : `${stub.intercepted.length} intercepted · marker=${rendered}`;
        },
      );
    } else {
      chatStubDetail = 'could not open Hub tab';
    }
    check(
      'Analyst chat submits prompt and renders stubbed 200 JSON reply',
      chatStubOk,
      chatStubDetail,
    );

    let chatPersistedOk = false;
    let chatPersistedDetail = '';
    if (chatStubOk) {
      await client
        .waitFor(
          `(localStorage.getItem(${JSON.stringify(CHAT_STORAGE_KEY)}) || '').includes(${JSON.stringify(analystStubMarker)})`,
          { timeout: 8000, interval: 100, label: 'Analyst chat localStorage flush before reload' },
        )
        .catch(() => false);
      await reloadAndWaitHydrated(client, 'post-chat reload hydration');
      await selectTabDeterministic(client, 'Hub');
      const persistedInUi = Boolean(
        await client
          .waitFor(
            `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(analystStubMarker)})`,
            { timeout: 15000, interval: 150, label: 'persisted Analyst transcript after reload' },
          )
          .catch(() => false),
      );
      const persistedInStorage = Boolean(
        await client.evaluate(
          `(localStorage.getItem(${JSON.stringify(CHAT_STORAGE_KEY)}) || '').includes(${JSON.stringify(analystStubMarker)})`,
        ),
      );
      const reloadChatBoundary = await hasErrorBoundary(client);
      chatPersistedOk = Boolean(persistedInUi && persistedInStorage && !reloadChatBoundary);
      chatPersistedDetail = reloadChatBoundary
        ? 'AppErrorBoundary rendered'
        : `ui=${persistedInUi}, storage=${persistedInStorage}`;
    } else {
      chatPersistedDetail = 'skipped — stubbed Analyst reply failed';
    }
    check(
      'Analyst chat transcript persists across full page reload',
      chatPersistedOk,
      chatPersistedDetail,
    );

    const shortlistOpened = await openTransfersShortlistSubTab(client);
    let shortlistPinOk = false;
    let shortlistPinDetail = '';
    if (shortlistOpened) {
      const clickedPin = Boolean(
        await client.evaluate(`(() => {
          const articles = [...document.querySelectorAll('main article')];
          const card = articles.find((el) =>
            (el.innerText || '').includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)}),
          );
          if (!card) return false;
          const btn = [...card.querySelectorAll('button')].find((b) =>
            /★\\s*Pin(?:ned)?/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );
      if (clickedPin) {
        await client
          .waitFor(
            `(() => {
              const raw = localStorage.getItem(${JSON.stringify(TRACKED_TARGETS_KEY)}) || '';
              if (!raw.includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)})) return false;
              const articles = [...document.querySelectorAll('main article')];
              const card = articles.find((el) =>
                (el.innerText || '').includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)}),
              );
              if (!card) return false;
              return [...card.querySelectorAll('button')].some((b) =>
                /Pinned/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
              );
            })()`,
            { timeout: 10000, interval: 150, label: 'tracked target UI and storage persistence' },
          )
          .catch(() => false);
        const pinState = await readShortlistTargetPinState(client, SEEDED_SHORTLIST_TARGET);
        const shortlistBoundary = await hasErrorBoundary(client);
        shortlistPinOk = Boolean(
          pinState?.isPinnedInUi && pinState?.isPinnedInStorage && !shortlistBoundary,
        );
        shortlistPinDetail = shortlistBoundary
          ? 'AppErrorBoundary rendered'
          : `${SEEDED_SHORTLIST_TARGET} · ui="${pinState?.buttonText || 'missing'}" · stored=${pinState?.storedCount ?? 0}`;
      } else {
        shortlistPinDetail = `Pin button not found for ${SEEDED_SHORTLIST_TARGET}`;
      }
    } else {
      shortlistPinDetail = 'could not open Transfers Shortlist sub-tab';
    }
    check(
      'Shortlist target tracking pins Benjamin Sesko and persists to localStorage',
      shortlistPinOk,
      shortlistPinDetail,
    );

    let shortlistReloadOk = false;
    let shortlistReloadDetail = '';
    if (shortlistPinOk) {
      await reloadAndWaitHydrated(client, 'post-shortlist reload hydration');
      const reopenedShortlist = await openTransfersShortlistSubTab(client);
      const reloadedPinState = reopenedShortlist
        ? await readShortlistTargetPinState(client, SEEDED_SHORTLIST_TARGET)
        : null;
      const shortlistReloadBoundary = await hasErrorBoundary(client);
      shortlistReloadOk = Boolean(
        reopenedShortlist &&
        reloadedPinState?.isPinnedInUi &&
        reloadedPinState?.isPinnedInStorage &&
        !shortlistReloadBoundary,
      );
      shortlistReloadDetail = shortlistReloadBoundary
        ? 'AppErrorBoundary rendered'
        : `${SEEDED_SHORTLIST_TARGET} · ui="${reloadedPinState?.buttonText || 'missing'}" · stored=${reloadedPinState?.storedCount ?? 0}`;
    } else {
      shortlistReloadDetail = 'skipped — initial Shortlist pin failed';
    }
    check(
      'Shortlist tracked target persists across full page reload',
      shortlistReloadOk,
      shortlistReloadDetail,
    );

    // 6. Post-mutation backup export, wipe, restore, and reload persistence
    await selectTabDeterministic(client, 'Hub');
    const exportMode = await client.evaluate(`(() => {
      const direct = [...document.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && (b.getAttribute('aria-label') || '').includes('Export campaign snapshot'),
      );
      if (direct) {
        direct.click();
        return 'direct';
      }
      const moreActions = document.querySelector('button[aria-label="More actions"]');
      if (moreActions && moreActions.getClientRects().length > 0) {
        moreActions.click();
        return 'opened-desktop-menu';
      }
      const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.click();
        return 'opened-sheet';
      }
      return '';
    })()`);
    let exported = exportMode === 'direct';
    if (exportMode === 'opened-desktop-menu') {
      const menuReady = Boolean(
        await client
          .waitFor(`Boolean(document.getElementById('desktop-header-overflow-menu'))`, {
            timeout: 8000,
            interval: 100,
            label: 'desktop overflow menu for backup export',
          })
          .catch(() => false),
      );
      exported =
        menuReady &&
        Boolean(
          await client.evaluate(`(() => {
            const menu = document.getElementById('desktop-header-overflow-menu');
            if (!menu) return false;
            const btn = [...menu.querySelectorAll('button')].find(
              (b) => (b.getAttribute('aria-label') || '').includes('Export campaign snapshot') || /Backup/i.test(b.textContent || ''),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`),
        );
    } else if (exportMode === 'opened-sheet') {
      const sheetReady = Boolean(
        await client
          .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
            timeout: 8000,
            interval: 100,
            label: 'mobile More sheet for backup export',
          })
          .catch(() => false),
      );
      exported =
        sheetReady &&
        Boolean(
          await client.evaluate(`(() => {
            const sheet = document.getElementById('mobile-more-sheet');
            if (!sheet) return false;
            const btn = [...sheet.querySelectorAll('button')].find((b) => /Export JSON Backup|Backup/i.test(b.textContent || ''));
            if (!btn) return false;
            btn.click();
            return true;
          })()`),
        );
    }
    let backupPath = null;
    let backupValid = false;
    if (exported) {
      try {
        backupPath = await waitForDownload(downloadDir, {
          timeout: 30000,
          extension: '.json',
          minBytes: 512,
        });
        const parsed = JSON.parse(readFileSync(backupPath, 'utf8'));
        const playerCount = Array.isArray(parsed?.players) ? parsed.players.length : 0;
        backupValid = playerCount === EXPECTED_PLAYERS;
        check(
          'post-mutation campaign backup exports valid JSON snapshot',
          backupValid,
          `${basename(backupPath)} · ${playerCount} players`,
        );
      } catch (error) {
        check('post-mutation campaign backup exports valid JSON snapshot', false, error.message);
      }
    } else {
      check(
        'post-mutation campaign backup exports valid JSON snapshot',
        false,
        'Backup control not found',
      );
    }

    if (backupPath && backupValid) {
      await resetBrowserState(client, args.url);
      const cleared = await client.evaluate(`!Boolean(${SAVE_HYDRATED_MARKER_EXPR})`);
      check('wiping storage returns to empty onboarding state', cleared);

      await client.setFileInput('input[accept=".json"]', backupPath);
      const restored = await client
        .waitFor(
          `(() => {
            const hasState = Boolean(${SEEDED_HYDRATED_EXPR});
            const hasToast = /Restored campaign snapshot/i.test(document.body.innerText || '');
            const hasChat = (localStorage.getItem(${JSON.stringify(CHAT_STORAGE_KEY)}) || '').includes(${JSON.stringify(analystStubMarker)});
            const hasTarget = (localStorage.getItem(${JSON.stringify(TRACKED_TARGETS_KEY)}) || '').includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)});
            return hasState && hasToast && hasChat && hasTarget;
          })()`,
          { timeout: 20000, interval: 200, label: 'post-mutation backup restore hydration' },
        )
        .catch(() => false);
      const afterRestore = await readHydratedSummary(client);
      const restoreBoundary = await hasErrorBoundary(client);
      check(
        'restoring backup rehydrates campaign state, Analyst transcript, and pinned target',
        Boolean(
          restored &&
          afterRestore.stored?.players === EXPECTED_PLAYERS &&
          afterRestore.stored?.clubName === EXPECTED_CLUB &&
          !restoreBoundary,
        ),
        `${afterRestore.stored?.clubName || 'none'} · ${afterRestore.stored?.players || 0} players · mutationsRestored=${Boolean(restored)}`,
      );

      // Wait for primary state key to be persisted before full reload
      await client
        .waitFor(
          `(() => {
            try {
              const parsed = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null');
              return parsed?.clubName === ${JSON.stringify(EXPECTED_CLUB)} && parsed?.players?.length === ${EXPECTED_PLAYERS};
            } catch {
              return false;
            }
          })()`,
          { timeout: 10000, interval: 150, label: 'persisted state flush before reload' },
        )
        .catch(() => false);

      await reloadAndWaitHydrated(client, 'post-restore reload hydration');
      await selectTabDeterministic(client, 'Hub');
      const restoredChatInUi = Boolean(
        await client
          .waitFor(
            `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(analystStubMarker)})`,
            {
              timeout: 15000,
              interval: 150,
              label: 'restored Analyst transcript in UI after reload',
            },
          )
          .catch(() => false),
      );
      const reopenedShortlistAfterRestore = await openTransfersShortlistSubTab(client);
      const restoredPinAfterReload = reopenedShortlistAfterRestore
        ? await readShortlistTargetPinState(client, SEEDED_SHORTLIST_TARGET)
        : null;
      const afterReload = await readHydratedSummary(client);
      const reloadBoundary = await hasErrorBoundary(client);
      check(
        'restored campaign, Analyst reply, and pinned Benjamin Sesko persist across full page reload',
        Boolean(
          afterReload.hydratedMarker > 0 &&
          afterReload.stored?.players === EXPECTED_PLAYERS &&
          afterReload.stored?.clubName === EXPECTED_CLUB &&
          restoredChatInUi &&
          restoredPinAfterReload?.isPinnedInUi &&
          restoredPinAfterReload?.isPinnedInStorage &&
          !reloadBoundary,
        ),
        `${afterReload.stored?.clubName || 'none'} · ${afterReload.stored?.players || 0} players · chatUi=${restoredChatInUi} · pinnedUi=${Boolean(restoredPinAfterReload?.isPinnedInUi)}`,
      );
    } else {
      check('wiping storage returns to empty onboarding state', false, 'skipped — no backup file');
      check(
        'restoring backup rehydrates campaign state, Analyst transcript, and pinned target',
        false,
        'skipped — no backup file',
      );
      check(
        'restored campaign, Analyst reply, and pinned Benjamin Sesko persist across full page reload',
        false,
        'skipped — no backup file',
      );
    }

    // 7. Error-recovery flows: corrupt backup JSON, Analyst 500 + scoped network failure + recovery
    const corruptBackupPath = join(downloadDir, 'corrupt-backup.json');
    writeFileSync(corruptBackupPath, '{not valid json', 'utf8');
    await selectTabDeterministic(client, 'Hub');
    await client.setFileInput('input[accept=".json"]', corruptBackupPath);
    const corruptBackupErrorShown = Boolean(
      await client
        .waitFor(`/not valid JSON/i.test(document.body?.innerText || '')`, {
          timeout: 10000,
          interval: 150,
          label: 'corrupt backup validation message',
        })
        .catch(() => false),
    );
    const afterCorruptBackup = await readHydratedSummary(client);
    const corruptBackupBoundary = await hasErrorBoundary(client);
    check(
      'corrupt backup JSON upload shows validation error without losing Arsenal state',
      Boolean(
        corruptBackupErrorShown &&
        afterCorruptBackup.hydratedMarker > 0 &&
        afterCorruptBackup.stored?.clubName === EXPECTED_CLUB &&
        afterCorruptBackup.stored?.players === EXPECTED_PLAYERS &&
        !corruptBackupBoundary,
      ),
      corruptBackupBoundary
        ? 'AppErrorBoundary rendered'
        : `errorShown=${corruptBackupErrorShown} · ${afterCorruptBackup.stored?.clubName || 'none'} · ${afterCorruptBackup.stored?.players || 0} players`,
    );

    // 7b. Analyst API HTTP 500 -> graceful fallback
    let analyst500Ok = false;
    let analyst500Detail = '';
    await withExpectedErrors(client, { http: /^500\s+.*tactical-chat/ }, async (errScope) => {
      await withFetchStub(
        client,
        {
          urlPattern: '*tactical-chat*',
          status: 500,
          json: { error: 'Injected E2E HTTP 500 failure' },
        },
        async (stub) => {
          const prompt500 = `Seeded E2E HTTP 500 (${profile.name}): summarize match prep risks.`;
          const sent = await sendAnalystPrompt(client, prompt500);
          if (!sent) {
            analyst500Detail = 'Analyst composer was not ready';
            return;
          }
          const fallbackShown = Boolean(
            await client
              .waitFor(
                `(() => {
                  const feed = document.querySelector('[role="log"][aria-label="Tactical Analyst conversation"]');
                  if (!feed) return false;
                  const turns = [...feed.children];
                  const promptIdx = turns.findLastIndex((el) =>
                    (el.innerText || '').includes(${JSON.stringify(prompt500)}),
                  );
                  if (promptIdx === -1) return false;
                  const newText = turns
                    .slice(promptIdx + 1)
                    .map((el) => el.innerText || '')
                    .join(' ')
                    .replace(/\\s+/g, ' ');
                  return /Answered locally|unavailable right now|could not complete/i.test(newText);
                })()`,
                { timeout: 20000, interval: 150, label: 'Analyst HTTP 500 fallback notice' },
              )
              .catch(() => false),
          );
          const composerReady = await waitForAnalystComposer(client, 15000);
          const boundary = await hasErrorBoundary(client);
          analyst500Ok = Boolean(
            fallbackShown &&
            composerReady &&
            stub.intercepted.length >= 1 &&
            errScope.matchedHttp.length >= 1 &&
            !boundary,
          );
          analyst500Detail = boundary
            ? 'AppErrorBoundary rendered'
            : `fallback=${fallbackShown}, intercepted=${stub.intercepted.length}, scoped500=${errScope.matchedHttp.length}`;
        },
      );
    });
    check(
      'Analyst API HTTP 500 falls back cleanly without AppErrorBoundary',
      analyst500Ok,
      analyst500Detail,
    );

    // 7c. Analyst API failed network request -> graceful fallback (strictly scoped to new turns after Step 7c prompt)
    let analystNetFailOk = false;
    let analystNetFailDetail = '';
    await withExpectedErrors(client, { http: /tactical-chat/ }, async () => {
      await withFetchStub(
        client,
        {
          urlPattern: '*tactical-chat*',
          failReason: 'Failed',
        },
        async (stub) => {
          const promptNetFail = `Seeded E2E network failure (${profile.name}): highlight set-piece threats.`;
          const sent = await sendAnalystPrompt(client, promptNetFail);
          if (!sent) {
            analystNetFailDetail = 'Analyst composer was not ready';
            return;
          }
          const fallbackShown = Boolean(
            await client
              .waitFor(
                `(() => {
                  const feed = document.querySelector('[role="log"][aria-label="Tactical Analyst conversation"]');
                  if (!feed) return false;
                  const turns = [...feed.children];
                  const promptIdx = turns.findLastIndex((el) =>
                    (el.innerText || '').includes(${JSON.stringify(promptNetFail)}),
                  );
                  if (promptIdx === -1) return false;
                  const newTurns = turns.slice(promptIdx + 1);
                  if (newTurns.length === 0) return false;
                  const newText = newTurns
                    .map((el) => el.innerText || '')
                    .join(' ')
                    .replace(/\\s+/g, ' ');
                  return /Could not reach Live AI Analyst|Answered locally|offline|unavailable right now/i.test(newText);
                })()`,
                {
                  timeout: 20000,
                  interval: 150,
                  label: 'new Analyst turn after Step 7c network failure',
                },
              )
              .catch(() => false),
          );
          const composerReady = await waitForAnalystComposer(client, 15000);
          const boundary = await hasErrorBoundary(client);
          analystNetFailOk = Boolean(
            fallbackShown && composerReady && stub.intercepted.length >= 1 && !boundary,
          );
          analystNetFailDetail = boundary
            ? 'AppErrorBoundary rendered'
            : `fallback=${fallbackShown}, intercepted=${stub.intercepted.length}`;
        },
      );
    });
    check(
      'Analyst API failed network request falls back cleanly without AppErrorBoundary',
      analystNetFailOk,
      analystNetFailDetail,
    );

    // 7d. Clicking `Retry Live AI` on the failed Step 7c turn replaces the fallback state in place
    const recoveryMarker = `SEEDED-RETRY-LIVE-AI-${profile.name.toUpperCase()}`;
    let analystRecoveryOk = false;
    let analystRecoveryDetail = '';
    await withFetchStub(
      client,
      {
        urlPattern: '*tactical-chat*',
        status: 200,
        json: {
          analysisMarkdown: `## ${recoveryMarker}\n\nLive Analyst recovered cleanly via Retry Live AI.`,
          sourceCitations: [],
        },
      },
      async (stub) => {
        const retryBtnReady = Boolean(
          await client
            .waitFor(
              `(() => {
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) =>
                    !b.disabled &&
                    b.getClientRects().length > 0 &&
                    /Retry Live AI/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                return Boolean(btn);
              })()`,
              { timeout: 10000, interval: 150, label: 'Retry Live AI button on failed turn' },
            )
            .catch(() => false),
        );
        if (!retryBtnReady) {
          analystRecoveryDetail = 'Retry Live AI button was not rendered after Step 7c failure';
          return;
        }
        const clickedRetry = Boolean(
          await client.evaluate(`(() => {
            const btn = [...document.querySelectorAll('main button')].find(
              (b) =>
                !b.disabled &&
                b.getClientRects().length > 0 &&
                /Retry Live AI/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`),
        );
        if (!clickedRetry) {
          analystRecoveryDetail = 'Failed to click Retry Live AI button';
          return;
        }
        const recovered = Boolean(
          await client
            .waitFor(
              `(() => {
                const feed = document.querySelector('[role="log"][aria-label="Tactical Analyst conversation"]');
                if (!feed) return false;
                const hasReply = (feed.innerText || '').includes(${JSON.stringify(recoveryMarker)});
                const retryStillVisible = [...document.querySelectorAll('main button')].some((b) =>
                  /Retry Live AI/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                return hasReply && !retryStillVisible;
              })()`,
              {
                timeout: 15000,
                interval: 150,
                label: 'Retry Live AI replaces fallback state with live 200 reply',
              },
            )
            .catch(() => false),
        );
        const composerReady = await waitForAnalystComposer(client, 15000);
        const boundary = await hasErrorBoundary(client);
        analystRecoveryOk = Boolean(
          recovered && composerReady && stub.intercepted.length >= 1 && !boundary,
        );
        analystRecoveryDetail = boundary
          ? 'AppErrorBoundary rendered'
          : `recovered=${recovered}, intercepted=${stub.intercepted.length}`;
      },
    );
    check(
      'Retry Live AI button on failed turn replaces fallback state with live 200 reply',
      analystRecoveryOk,
      analystRecoveryDetail,
    );

    // 8. Modular R420-R605 & recovery workflow scenarios
    const scenarioCtx = { client, profile, args, seedJson, check };
    await runMultiTabClearSyncScenario(scenarioCtx);
    await runCrossTabEditConflictScenario(scenarioCtx);
    await runDemoModeRehydrationScenario(scenarioCtx);
    await runSaveChronicleScenario(scenarioCtx);
    await runDecisionImpactScenario(scenarioCtx);
    await runMarketScanAndFindSimilarScenario(scenarioCtx);
    await runSetPieceImportAuditScenario(scenarioCtx);
    await runShareLinkViewScenario(scenarioCtx);
    await runShareReportModalScenario(scenarioCtx);
    await runTacticsMutationsScenario(scenarioCtx);
    await runMentoringEditorScenario(scenarioCtx);
    await runPersonalPlaybookManagerScenario(scenarioCtx);
    await runCommandPaletteScenario(scenarioCtx);
    await runSaveLibraryScenario(scenarioCtx);
    await runLeagueRivalsProjectionsScenario(scenarioCtx);
    await runMentoringMapMarketScenario(scenarioCtx);
    await runShortlistPassportRecheckScenario(scenarioCtx);
    await runBackupRestoreConfirmScenario(scenarioCtx);
    await runFastSyncRecoveryScenario(scenarioCtx);
    await runVirtualizedShortlistScenario(scenarioCtx);
    await runCancellableAiRequestsScenario(scenarioCtx);
    await runHubAuthAndDecodeRecoveryScenario(scenarioCtx);
    await runFinanceShortlistPlannerScenario(scenarioCtx);
    await runRecapAndYouthRadarScenario(scenarioCtx);
    await runRecapConquestRadarProgressionScenario(scenarioCtx);
    await runFmDecodeCancellationScenario(scenarioCtx);
    await runCompanionCrossTabSyncScenario(scenarioCtx);
    await runSquadAnalyticsWageValueScenario(scenarioCtx);
    await runStaffMarketScenario(scenarioCtx);
    await runPrivacyOptOutAndTelemetryScenario(scenarioCtx);
    await runOfflinePwaAndUpdateDeferralScenario(scenarioCtx);

    // 9. Corrupt localStorage state boots cleanly to empty onboarding
    await resetBrowserState(client, args.url);
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(STATE_KEY)}, '{corrupt-seeded-e2e-json'); true;`,
    );
    await reloadAndWait(
      client,
      `(() => {
        const main = document.querySelector('main[data-active-tab]');
        if (!main) return false;
        const text = (main.innerText || '').replace(/\\s+/g, ' ');
        return !Boolean(${SAVE_HYDRATED_MARKER_EXPR}) && /Start with your save file|\\.fm|Import|Squad View/i.test(text);
      })()`,
      {
        timeout: 20000,
        interval: 200,
        label: 'onboarding empty state after corrupt localStorage reload',
      },
    );
    const corruptBoot = await client.evaluate(`(() => {
      const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
      return {
        hasShell: Boolean(document.querySelector('main[data-active-tab]')),
        alreadyHydrated: Boolean(${SAVE_HYDRATED_MARKER_EXPR}),
        mentionsImport: /Start with your save file|\\.fm|Import|Squad View/i.test(text),
      };
    })()`);
    const corruptBootBoundary = await hasErrorBoundary(client);
    check(
      'corrupt localStorage state recovers cleanly to empty onboarding',
      Boolean(
        corruptBoot?.hasShell &&
        !corruptBoot.alreadyHydrated &&
        corruptBoot.mentionsImport &&
        !corruptBootBoundary,
      ),
      corruptBootBoundary
        ? 'AppErrorBoundary rendered'
        : `shell=${Boolean(corruptBoot?.hasShell)}, hydrated=${Boolean(corruptBoot?.alreadyHydrated)}`,
    );

    // 10. Zero console/runtime errors and zero HTTP >= 400 errors
    const newConsoleErrors = client.consoleErrors.slice(consoleBaseline);
    const newHttpErrors = client.httpErrors.slice(httpBaseline);
    check(
      'zero uncaught runtime or console errors',
      newConsoleErrors.length === 0,
      newConsoleErrors.slice(0, 3).join(' | '),
    );
    check(
      'zero HTTP >= 400 errors',
      newHttpErrors.length === 0,
      newHttpErrors.slice(0, 3).join(' | '),
    );
  } finally {
    try {
      rmSync(downloadDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  }

  console.log(`  done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: npm run e2e:seeded -- [--url=http://127.0.0.1:12000] [--cdp=http://127.0.0.1:9222] [--profile=desktop|mobile|both] [--screenshot-dir=/tmp/shots] [--json]',
    );
    return;
  }

  const seedJson = buildBuiltinCampaignSeed();
  const axeSource = readFileSync(AXE_PATH, 'utf8');
  const bundleName = await currentBundle(args.url);
  if (!bundleName) {
    throw new Error(`Could not reach app at ${args.url}. Start the production server first.`);
  }

  const stopBrowser = await ensureBrowser(args.cdp);

  const results = [];
  const client = await connect(args.cdp);
  try {
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    await client.send('Network.enable');
    await client.send('DOM.enable');

    for (const name of args.profiles) {
      const profile = PROFILES[name];
      if (!profile) throw new Error(`Unknown profile: ${name}`);
      console.log(`\n${profile.name} (${profile.viewport.width}x${profile.viewport.height})`);
      await runProfile(client, profile, args, seedJson, bundleName, axeSource, results);
    }
  } finally {
    client.close();
    stopBrowser();
  }

  const failures = results.filter((entry) => !entry.ok);
  if (args.json) {
    console.log(JSON.stringify({ url: args.url, bundle: bundleName, results }, null, 2));
  }
  console.log('');
  if (failures.length === 0) {
    console.log(
      `PASS: ${results.length} seeded E2E checks clean across ${args.profiles.join(', ')}`,
    );
    process.exit(0);
  }
  console.error(`FAIL: ${failures.length} of ${results.length} seeded E2E checks failed`);
  for (const failure of failures) {
    console.error(`  - [${failure.profile}] ${failure.name}: ${failure.detail}`);
  }
  process.exit(1);
}

main().catch((error) => {
  console.error(error?.message || String(error));
  process.exit(1);
});
