/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: `?share=` read-only link view in `SharedReportView`
 * without prematurely activating the hub runtime, followed by on-demand hub
 * activation (R242/R453/R497).
 */

import { applyProfileEmulation, hasErrorBoundary, SEEDED_HYDRATED_EXPR } from './helpers.mjs';

function buildValidClubShareToken() {
  const payload = {
    v: 1,
    club: 'Arsenal Shared Preview',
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
}
