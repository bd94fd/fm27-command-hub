/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: `?share=` read-only link view in `SharedReportView`
 * without prematurely activating the hub runtime, followed by on-demand hub
 * activation (R242/R453/R497).
 */

import { applyProfileEmulation, hasErrorBoundary, SEEDED_HYDRATED_EXPR } from './helpers.mjs';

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

export async function runShareLinkViewScenario({ client, profile, args, check }) {
  const token = buildValidClubShareToken();
  const shareUrl = new URL(`/?share=${token}`, args.url).toString();
  let shareTab = null;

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

    const prematureHubRequests = shareTab.requests.filter((req) =>
      /CommandHubApp|\/api\/fm27\//i.test(req.url || ''),
    );

    let activatedHubOnDemand = false;
    let shareParamStripped = false;
    if (shareRendered && !hasHubShellDuringShare && prematureHubRequests.length === 0) {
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
      '?share= renders isolated read-only report without hub runtime and activates hub on demand',
      Boolean(
        shareRendered &&
        !hasHubShellDuringShare &&
        prematureHubRequests.length === 0 &&
        activatedHubOnDemand &&
        shareParamStripped &&
        !shareBoundary &&
        shareErrorsClean,
      ),
      !shareErrorsClean
        ? `shareTab errors: console=${shareTab.consoleErrors.length}, http=${shareTab.httpErrors.length}`
        : `rendered=${shareRendered}, hubShellEarly=${hasHubShellDuringShare}, prematureReqs=${prematureHubRequests.length}, activated=${activatedHubOnDemand}, stripped=${shareParamStripped}`,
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

    const prematureDemoHubRequests = demoShareTab.requests.filter((req) =>
      /CommandHubApp|\/api\/fm27\//i.test(req.url || ''),
    );

    const demoShareBoundary = await hasErrorBoundary(demoShareTab);
    const demoShareErrorsClean =
      demoShareTab.consoleErrors.length === 0 && demoShareTab.httpErrors.length === 0;

    check(
      '?share= Demo Mode link renders shared-demo-badge without activating the full hub runtime',
      Boolean(
        demoBadgeRendered &&
        !hasHubShellDuringDemoShare &&
        prematureDemoHubRequests.length === 0 &&
        !demoShareBoundary &&
        demoShareErrorsClean,
      ),
      !demoShareErrorsClean
        ? `demoShareTab errors: console=${demoShareTab.consoleErrors.length}, http=${demoShareTab.httpErrors.length}`
        : `badge=${demoBadgeRendered}, hubShellEarly=${hasHubShellDuringDemoShare}, prematureReqs=${prematureDemoHubRequests.length}`,
    );
  } finally {
    if (demoShareTab) {
      demoShareTab.close();
    }
  }
}
