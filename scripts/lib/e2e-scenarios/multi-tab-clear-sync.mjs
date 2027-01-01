/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Multi-tab browser storage clear broadcast (R426/R487).
 * Verifies that triggering 2-tap browser storage clear in Tab A broadcasts
 * across tabs and resets Tab B to clean onboarding without errors.
 */

import { applyProfileEmulation, SAVE_HYDRATED_MARKER_EXPR } from '../browser.mjs';
import {
  hasErrorBoundary,
  SEEDED_HYDRATED_EXPR,
  seedAndReload,
  triggerBrowserStorageClear,
} from './helpers.mjs';

const ONBOARDING_READY_EXPR = `(() => {
  const main = document.querySelector('main[data-active-tab]');
  if (!main) return false;
  const text = (main.innerText || '').replace(/\\s+/g, ' ');
  return !Boolean(${SAVE_HYDRATED_MARKER_EXPR}) && /Start with your save file|\\.fm|Import|Squad View/i.test(text);
})()`;

export async function runMultiTabClearSyncScenario({ client, profile, args, seedJson, check }) {
  let tabB = null;
  try {
    tabB = await client.openTab('about:blank');
    await tabB.send('Page.enable');
    await tabB.send('Runtime.enable');
    await tabB.send('Network.enable');
    await tabB.send('DOM.enable');
    await applyProfileEmulation(tabB, profile);
    await tabB.navigate(args.url, 0);

    const tabBHydrated = Boolean(
      await tabB
        .waitFor(SEEDED_HYDRATED_EXPR, {
          timeout: 20000,
          interval: 200,
          label: 'Tab B seeded Arsenal hydration',
        })
        .catch(() => false),
    );

    const clearResult = tabBHydrated
      ? await triggerBrowserStorageClear(client, profile.name)
      : { ok: false, detail: 'Tab B failed to hydrate seeded Arsenal' };

    const tabAReset = clearResult.ok
      ? Boolean(
          await client
            .waitFor(ONBOARDING_READY_EXPR, {
              timeout: 15000,
              interval: 200,
              label: 'Tab A reset to onboarding',
            })
            .catch(() => false),
        )
      : false;

    if (tabAReset) {
      await tabB.send('Page.bringToFront').catch(() => undefined);
    }

    const tabBReset = tabAReset
      ? Boolean(
          await tabB
            .waitFor(ONBOARDING_READY_EXPR, {
              timeout: 15000,
              interval: 200,
              label: 'Tab B cross-tab clear reset to onboarding',
            })
            .catch(() => false),
        )
      : false;

    const tabABoundary = await hasErrorBoundary(client);
    const tabBBoundary = await hasErrorBoundary(tabB);
    const tabBErrorsClean = tabB.consoleErrors.length === 0 && tabB.httpErrors.length === 0;

    check(
      'multi-tab browser storage clear in Tab A broadcasts and resets Tab B to onboarding',
      Boolean(
        tabBHydrated &&
        clearResult.ok &&
        tabAReset &&
        tabBReset &&
        !tabABoundary &&
        !tabBBoundary &&
        tabBErrorsClean,
      ),
      !tabBErrorsClean
        ? `Tab B errors: console=${tabB.consoleErrors.length}, http=${tabB.httpErrors.length}`
        : `tabBHydrated=${tabBHydrated}, tabAReset=${tabAReset}, tabBReset=${tabBReset} (${clearResult.detail})`,
    );
  } finally {
    if (tabB) {
      tabB.close();
    }
    // Re-seed Arsenal so subsequent scenarios start from a clean seeded campaign
    await seedAndReload(client, seedJson, 're-seed Arsenal after multi-tab clear scenario');
  }
}
