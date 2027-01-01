/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: `?share=` read-only link view in `SharedReportView`
 * without prematurely activating the hub runtime or emitting telemetry/storage
 * writes across valid, Demo Mode, and invalid share tokens, followed by
 * on-demand hub activation (R242/R453/R497/R889).
 */

import { applyProfileEmulation } from '../browser.mjs';
import { hasErrorBoundary, SEEDED_HYDRATED_EXPR } from './helpers.mjs';

const FORBIDDEN_SHARE_OUTBOUND_RE =
  /CommandHubApp|\/api\/fm27\/|posthog|sentry|\/_vercel\/speed-insights|speed-insights|hub-shared-storage|lazy-error-recovery/i;

const FORBIDDEN_ANALYTICS_STORAGE_KEY_EXPR = `(key) =>
  key === 'fm27_return_signals_v1' ||
  key === 'fm27_session_started_v1' ||
  key.startsWith('ph_') ||
  key.startsWith('__ph_')`;

function buildValidClubShareToken({ demo = false } = {}) {
  const payload = {
    v: demo ? 2 : 1,
    ...(demo ? { mode: 'club', demo: true } : {}),
    club: demo ? 'Sample Club FC' : 'Arsenal Shared Preview',
    saveDate: '2026-11-15',
    squad: 14,
    staff: 6,
    wageBillPw: 3250000,
    wageBudgetPw: 3460000,
    balance: 112400000,
    runway: 'Healthy',
    currency: '£',
    top: [
      { n: 'Bukayo Saka', p: 'AM (R)', r: '4.5' },
      { n: 'William Saliba', p: 'D (C)', r: '4.5' },
    ],
    created: '2026-11-15',
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function buildValidTacticsShareToken() {
  const payload = {
    v: 2,
    mode: 'tactics',
    club: 'Arsenal Tactics Share',
    saveDate: '2026-11-15',
    created: '2026-11-15',
    f: '4-3-3 DM Wide',
    p: 'Home Control',
    m: 'Positive',
    rds: '2-3 Rest-Defence',
    rd: 84,
    af: 88,
    ti: {
      ip: ['Shorter Passing', 'Work Ball Into Box'],
      tr: ['Counter-Press'],
      oop: ['High Press'],
    },
    slots: [
      {
        id: 'GK',
        l: 'GK',
        n: 'David Raya',
        ip: 'Sweeper Keeper',
        oop: 'Sweeper Keeper',
        f: 91,
        s: 4.0,
      },
      {
        id: 'DCR',
        l: 'RCB',
        n: 'William Saliba',
        ip: 'Ball-Playing Defender',
        oop: 'Central Defender',
        f: 94,
        s: 4.5,
      },
      {
        id: 'DM',
        l: 'DM',
        n: 'Declan Rice',
        ip: 'Defensive Midfielder',
        oop: 'Anchor',
        f: 93,
        s: 4.5,
      },
      {
        id: 'AMR',
        l: 'RW',
        n: 'Bukayo Saka',
        ip: 'Inside Forward',
        oop: 'Winger',
        f: 95,
        s: 4.5,
      },
    ],
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function buildValidShortlistShareToken() {
  const payload = {
    v: 2,
    mode: 'shortlist',
    club: 'Arsenal Shortlist Share',
    saveDate: '2026-11-15',
    created: '2026-11-15',
    name: 'Winter Striker Targets',
    desc: 'Visible-only recruitment shortlist without raw CA/PA.',
    total: 2,
    currency: '£',
    targets: [
      {
        n: 'Benjamin Sesko',
        p: 'ST',
        a: 23,
        cl: 'RB Leipzig',
        t: 'Priority',
        r: 'Advanced Forward',
        f: 89,
        fe: '£58M',
        co: '2029',
      },
      {
        n: 'Martin Zubimendi',
        p: 'DM',
        a: 27,
        cl: 'Real Sociedad',
        t: 'Strong Fit',
        r: 'Deep-Lying Playmaker',
        f: 91,
        fe: '£51M',
        co: '2027',
      },
    ],
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function findForbiddenOutboundRequests(tab) {
  const attempts = Array.isArray(tab.outboundRequests) ? tab.outboundRequests : tab.requests;
  return attempts.filter((req) => FORBIDDEN_SHARE_OUTBOUND_RE.test(req.url || ''));
}

async function clearPreexistingAnalyticsKeys(client) {
  // Wait briefly for any in-flight Hub boot effect on the background `client` tab
  // (e.g., right after `seedAndReload`) to finish writing `fm27_return_signals_v1`
  // before removing preexisting analytics keys from shared `localStorage`.
  await client
    .waitFor(`sessionStorage.getItem('fm27_session_started_v1') === '1'`, {
      timeout: 2000,
      interval: 50,
      label: 'background hub session_started settle before share-link isolation check',
    })
    .catch(() => false);
  await client
    .evaluate(
      `(() => {
      const isForbidden = ${FORBIDDEN_ANALYTICS_STORAGE_KEY_EXPR};
      try {
        const keys = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i);
          if (key && isForbidden(key)) keys.push(key);
        }
        for (const key of keys) localStorage.removeItem(key);
      } catch {}
      return true;
    })()`,
    )
    .catch(() => null);
}

async function findForbiddenStorageKeys(tab) {
  const found = await tab.evaluate(`(() => {
    const isForbidden = ${FORBIDDEN_ANALYTICS_STORAGE_KEY_EXPR};
    const matches = [];
    for (const [label, store] of [
      ['localStorage', localStorage],
      ['sessionStorage', sessionStorage],
    ]) {
      try {
        for (let i = 0; i < store.length; i += 1) {
          const key = store.key(i);
          if (key && isForbidden(key)) {
            matches.push(label + ':' + key);
          }
        }
      } catch {}
    }
    return matches;
  })()`);
  return Array.isArray(found) ? found : [];
}

export async function runShareLinkViewScenario({ client, profile, args, check }) {
  const token = buildValidClubShareToken();
  const shareUrl = new URL(`/?share=${token}`, args.url).toString();
  let shareTab = null;

  await clearPreexistingAnalyticsKeys(client);

  try {
    shareTab = await client.openTab('about:blank');
    await shareTab.send('Page.enable');
    await shareTab.send('Runtime.enable');
    await shareTab.send('Network.enable');
    await shareTab.send('DOM.enable');
    await applyProfileEmulation(shareTab, profile);

    await shareTab.navigate(shareUrl, 0);

    const shareRendered = Boolean(
      await shareTab
        .waitFor(
          `(() => {
            const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
            const badge = document.querySelector('[data-testid="shared-currency-badge"]');
            return (
              /Shared report\\s*·\\s*read only/i.test(text) &&
              text.includes('Arsenal Shared Preview') &&
              Boolean(badge && /GBP/i.test(badge.textContent || ''))
            );
          })()`,
          { timeout: 15000, interval: 150, label: 'SharedReportView read-only render' },
        )
        .catch(() => false),
    );

    const hasHubShellDuringShare = Boolean(
      await shareTab.evaluate(`Boolean(document.querySelector('main[data-active-tab]'))`),
    );

    const forbiddenOutboundBeforeHub = findForbiddenOutboundRequests(shareTab);
    const forbiddenStorageBeforeHub = await findForbiddenStorageKeys(shareTab);

    let activatedHubOnDemand = false;
    let shareParamStripped = false;
    if (
      shareRendered &&
      !hasHubShellDuringShare &&
      forbiddenOutboundBeforeHub.length === 0 &&
      forbiddenStorageBeforeHub.length === 0
    ) {
      const clickedOpenHub = Boolean(
        await shareTab.evaluate(`(() => {
          const btn = [...document.querySelectorAll('button')].find((b) =>
            /Open FM27 Command Hub/i.test(b.textContent || ''),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );

      if (clickedOpenHub) {
        activatedHubOnDemand = Boolean(
          await shareTab
            .waitFor(
              `(() => {
                const hasShell = Boolean(document.querySelector('main[data-active-tab]'));
                return hasShell && Boolean(${SEEDED_HYDRATED_EXPR});
              })()`,
              {
                timeout: 20000,
                interval: 200,
                label: 'on-demand hub activation from ?share= link',
              },
            )
            .catch(() => false),
        );
        shareParamStripped = Boolean(
          await shareTab.evaluate(`!window.location.search.includes('share=')`),
        );
      }
    }

    const shareBoundary = await hasErrorBoundary(shareTab);
    const shareErrorsClean =
      shareTab.consoleErrors.length === 0 && shareTab.httpErrors.length === 0;

    check(
      '?share= renders isolated read-only report without hub runtime, telemetry requests, or analytics storage and activates hub on demand',
      Boolean(
        shareRendered &&
        !hasHubShellDuringShare &&
        forbiddenOutboundBeforeHub.length === 0 &&
        forbiddenStorageBeforeHub.length === 0 &&
        activatedHubOnDemand &&
        shareParamStripped &&
        !shareBoundary &&
        shareErrorsClean,
      ),
      !shareErrorsClean
        ? `shareTab errors: console=${shareTab.consoleErrors.length}, http=${shareTab.httpErrors.length}`
        : `rendered=${shareRendered}, hubShellEarly=${hasHubShellDuringShare}, forbiddenOutbound=${forbiddenOutboundBeforeHub.map((r) => r.url).join(',') || 'none'}, forbiddenStorage=${forbiddenStorageBeforeHub.join(',') || 'none'}, activated=${activatedHubOnDemand}, stripped=${shareParamStripped}`,
    );
  } finally {
    if (shareTab) {
      shareTab.close();
    }
  }

  // Also verify a Demo Mode share link renders shared-demo-badge without activating hub runtime
  const demoToken = buildValidClubShareToken({ demo: true });
  const demoShareUrl = new URL(`/?share=${demoToken}`, args.url).toString();
  let demoShareTab = null;

  await clearPreexistingAnalyticsKeys(client);

  try {
    demoShareTab = await client.openTab('about:blank');
    await demoShareTab.send('Page.enable');
    await demoShareTab.send('Runtime.enable');
    await demoShareTab.send('Network.enable');
    await demoShareTab.send('DOM.enable');
    await applyProfileEmulation(demoShareTab, profile);

    await demoShareTab.navigate(demoShareUrl, 0);

    const demoBadgeRendered = Boolean(
      await demoShareTab
        .waitFor(
          `(() => {
            const badge = document.querySelector('[data-testid="shared-demo-badge"]');
            const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
            return Boolean(
              badge &&
              badge.getClientRects().length > 0 &&
              /Demo Mode\\s*·\\s*Sample club/i.test(badge.textContent || '') &&
              text.includes('Sample Club FC'),
            );
          })()`,
          { timeout: 15000, interval: 150, label: 'SharedReportView shared-demo-badge render' },
        )
        .catch(() => false),
    );

    const hasHubShellDuringDemoShare = Boolean(
      await demoShareTab.evaluate(`Boolean(document.querySelector('main[data-active-tab]'))`),
    );

    const forbiddenDemoOutbound = findForbiddenOutboundRequests(demoShareTab);
    const forbiddenDemoStorage = await findForbiddenStorageKeys(demoShareTab);

    const demoShareBoundary = await hasErrorBoundary(demoShareTab);
    const demoShareErrorsClean =
      demoShareTab.consoleErrors.length === 0 && demoShareTab.httpErrors.length === 0;

    check(
      '?share= Demo Mode link renders shared-demo-badge without activating hub runtime, telemetry requests, or analytics storage',
      Boolean(
        demoBadgeRendered &&
        !hasHubShellDuringDemoShare &&
        forbiddenDemoOutbound.length === 0 &&
        forbiddenDemoStorage.length === 0 &&
        !demoShareBoundary &&
        demoShareErrorsClean,
      ),
      !demoShareErrorsClean
        ? `demoShareTab errors: console=${demoShareTab.consoleErrors.length}, http=${demoShareTab.httpErrors.length}`
        : `badge=${demoBadgeRendered}, hubShellEarly=${hasHubShellDuringDemoShare}, forbiddenOutbound=${forbiddenDemoOutbound.map((r) => r.url).join(',') || 'none'}, forbiddenStorage=${forbiddenDemoStorage.join(',') || 'none'}`,
    );
  } finally {
    if (demoShareTab) {
      demoShareTab.close();
    }
  }

  // Also verify an invalid/corrupt ?share= token renders the invalid-link screen
  // with zero hub shell, console/HTTP errors, forbidden outbound requests, or analytics storage writes
  const invalidShareUrl = new URL('/?share=corrupt_truncated_token_r889', args.url).toString();
  let invalidShareTab = null;

  await clearPreexistingAnalyticsKeys(client);

  try {
    invalidShareTab = await client.openTab('about:blank');
    await invalidShareTab.send('Page.enable');
    await invalidShareTab.send('Runtime.enable');
    await invalidShareTab.send('Network.enable');
    await invalidShareTab.send('DOM.enable');
    await applyProfileEmulation(invalidShareTab, profile);

    await invalidShareTab.navigate(invalidShareUrl, 0);

    const invalidRendered = Boolean(
      await invalidShareTab
        .waitFor(
          `(() => {
            const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
            const hasHeading = /This link is not valid/i.test(text);
            const hasOpenHub = [...document.querySelectorAll('button')].some((b) =>
              /Open FM27 Command Hub/i.test(b.textContent || ''),
            );
            return hasHeading && hasOpenHub;
          })()`,
          { timeout: 15000, interval: 150, label: 'SharedReportView invalid-link render' },
        )
        .catch(() => false),
    );

    const hasHubShellDuringInvalidShare = Boolean(
      await invalidShareTab.evaluate(`Boolean(document.querySelector('main[data-active-tab]'))`),
    );

    const forbiddenInvalidOutbound = findForbiddenOutboundRequests(invalidShareTab);
    const forbiddenInvalidStorage = await findForbiddenStorageKeys(invalidShareTab);

    const invalidShareBoundary = await hasErrorBoundary(invalidShareTab);
    const invalidShareErrorsClean =
      invalidShareTab.consoleErrors.length === 0 && invalidShareTab.httpErrors.length === 0;

    check(
      '?share= invalid token renders invalid-link screen without hub runtime, telemetry requests, or analytics storage',
      Boolean(
        invalidRendered &&
        !hasHubShellDuringInvalidShare &&
        forbiddenInvalidOutbound.length === 0 &&
        forbiddenInvalidStorage.length === 0 &&
        !invalidShareBoundary &&
        invalidShareErrorsClean,
      ),
      !invalidShareErrorsClean
        ? `invalidShareTab errors: console=${invalidShareTab.consoleErrors.length}, http=${invalidShareTab.httpErrors.length}`
        : `rendered=${invalidRendered}, hubShellEarly=${hasHubShellDuringInvalidShare}, forbiddenOutbound=${forbiddenInvalidOutbound.map((r) => r.url).join(',') || 'none'}, forbiddenStorage=${forbiddenInvalidStorage.join(',') || 'none'}`,
    );
  } finally {
    if (invalidShareTab) {
      invalidShareTab.close();
    }
  }

  // Verify v2 tactics share link renders SharedTacticsPitchView without hub shell,
  // forbidden outbound requests, or analytics storage writes
  const tacticsToken = buildValidTacticsShareToken();
  const tacticsShareUrl = new URL(`/?share=${tacticsToken}`, args.url).toString();
  let tacticsShareTab = null;

  await clearPreexistingAnalyticsKeys(client);

  try {
    tacticsShareTab = await client.openTab('about:blank');
    await tacticsShareTab.send('Page.enable');
    await tacticsShareTab.send('Runtime.enable');
    await tacticsShareTab.send('Network.enable');
    await tacticsShareTab.send('DOM.enable');
    await applyProfileEmulation(tacticsShareTab, profile);

    await tacticsShareTab.navigate(tacticsShareUrl, 0);

    const tacticsRendered = Boolean(
      await tacticsShareTab
        .waitFor(
          `(() => {
            const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
            const rdBadge = document.querySelector('[data-testid="shared-rest-defense-badge"]');
            return (
              text.includes('Arsenal Tactics Share') &&
              /Tactic link/i.test(text) &&
              text.includes('4-3-3 DM Wide') &&
              Boolean(rdBadge && /Rest-Defence\\s+84\\/100/i.test(rdBadge.textContent || ''))
            );
          })()`,
          { timeout: 15000, interval: 150, label: 'SharedTacticsPitchView read-only render' },
        )
        .catch(() => false),
    );

    const hasHubShellDuringTactics = Boolean(
      await tacticsShareTab.evaluate(`Boolean(document.querySelector('main[data-active-tab]'))`),
    );
    const forbiddenTacticsOutbound = findForbiddenOutboundRequests(tacticsShareTab);
    const forbiddenTacticsStorage = await findForbiddenStorageKeys(tacticsShareTab);
    const tacticsBoundary = await hasErrorBoundary(tacticsShareTab);
    const tacticsErrorsClean =
      tacticsShareTab.consoleErrors.length === 0 && tacticsShareTab.httpErrors.length === 0;

    check(
      '?share= v2 tactics link renders SharedTacticsPitchView without hub runtime, telemetry requests, or analytics storage',
      Boolean(
        tacticsRendered &&
        !hasHubShellDuringTactics &&
        forbiddenTacticsOutbound.length === 0 &&
        forbiddenTacticsStorage.length === 0 &&
        !tacticsBoundary &&
        tacticsErrorsClean,
      ),
      !tacticsErrorsClean
        ? `tacticsShareTab errors: console=${tacticsShareTab.consoleErrors.length}, http=${tacticsShareTab.httpErrors.length}`
        : `rendered=${tacticsRendered}, hubShellEarly=${hasHubShellDuringTactics}, forbiddenOutbound=${forbiddenTacticsOutbound.map((r) => r.url).join(',') || 'none'}, forbiddenStorage=${forbiddenTacticsStorage.join(',') || 'none'}`,
    );
  } finally {
    if (tacticsShareTab) {
      tacticsShareTab.close();
    }
  }

  // Verify v2 shortlist share link renders SharedShortlistView without hub shell,
  // forbidden outbound requests, or analytics storage writes
  const shortlistToken = buildValidShortlistShareToken();
  const shortlistShareUrl = new URL(`/?share=${shortlistToken}`, args.url).toString();
  let shortlistShareTab = null;

  await clearPreexistingAnalyticsKeys(client);

  try {
    shortlistShareTab = await client.openTab('about:blank');
    await shortlistShareTab.send('Page.enable');
    await shortlistShareTab.send('Runtime.enable');
    await shortlistShareTab.send('Network.enable');
    await shortlistShareTab.send('DOM.enable');
    await applyProfileEmulation(shortlistShareTab, profile);

    await shortlistShareTab.navigate(shortlistShareUrl, 0);

    const shortlistRendered = Boolean(
      await shortlistShareTab
        .waitFor(
          `(() => {
            const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
            return (
              text.includes('Arsenal Shortlist Share') &&
              /Shortlist link/i.test(text) &&
              text.includes('Winter Striker Targets') &&
              text.includes('Benjamin Sesko') &&
              text.includes('Martin Zubimendi')
            );
          })()`,
          { timeout: 15000, interval: 150, label: 'SharedShortlistView read-only render' },
        )
        .catch(() => false),
    );

    const hasHubShellDuringShortlist = Boolean(
      await shortlistShareTab.evaluate(`Boolean(document.querySelector('main[data-active-tab]'))`),
    );
    const forbiddenShortlistOutbound = findForbiddenOutboundRequests(shortlistShareTab);
    const forbiddenShortlistStorage = await findForbiddenStorageKeys(shortlistShareTab);
    const shortlistBoundary = await hasErrorBoundary(shortlistShareTab);
    const shortlistErrorsClean =
      shortlistShareTab.consoleErrors.length === 0 && shortlistShareTab.httpErrors.length === 0;

    check(
      '?share= v2 shortlist link renders SharedShortlistView without hub runtime, telemetry requests, or analytics storage',
      Boolean(
        shortlistRendered &&
        !hasHubShellDuringShortlist &&
        forbiddenShortlistOutbound.length === 0 &&
        forbiddenShortlistStorage.length === 0 &&
        !shortlistBoundary &&
        shortlistErrorsClean,
      ),
      !shortlistErrorsClean
        ? `shortlistShareTab errors: console=${shortlistShareTab.consoleErrors.length}, http=${shortlistShareTab.httpErrors.length}`
        : `rendered=${shortlistRendered}, hubShellEarly=${hasHubShellDuringShortlist}, forbiddenOutbound=${forbiddenShortlistOutbound.map((r) => r.url).join(',') || 'none'}, forbiddenStorage=${forbiddenShortlistStorage.join(',') || 'none'}`,
    );
  } finally {
    if (shortlistShareTab) {
      shortlistShareTab.close();
    }
  }
}
