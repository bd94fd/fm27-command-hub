/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: `?share=` read-only link view in `SharedReportView`
 * without prematurely activating the hub runtime or emitting telemetry/storage
 * writes across valid, Demo Mode, and invalid share tokens, followed by
 * on-demand hub activation (R242/R453/R497/R889).
 */

import { applyProfileEmulation, hasErrorBoundary, SEEDED_HYDRATED_EXPR } from './helpers.mjs';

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
}
