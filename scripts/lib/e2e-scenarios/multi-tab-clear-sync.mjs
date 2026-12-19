/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Multi-tab browser storage clear broadcast (R426/R487).
 * Verifies that triggering 2-tap browser storage clear in Tab A broadcasts
 * across tabs and resets Tab B to clean onboarding without errors.
 */

import { SAVE_HYDRATED_MARKER_EXPR } from '../browser.mjs';
import {
  applyProfileEmulation,
  hasErrorBoundary,
  SEEDED_HYDRATED_EXPR,
  seedAndReload,
} from './helpers.mjs';

const ONBOARDING_READY_EXPR = `(() => {
  const main = document.querySelector('main[data-active-tab]');
  if (!main) return false;
  const text = (main.innerText || '').replace(/\\s+/g, ' ');
  return !Boolean(${SAVE_HYDRATED_MARKER_EXPR}) && /Start with your save file|\\.fm|Import|Squad View/i.test(text);
})()`;

async function triggerBrowserStorageClear(client, profileName) {
  await client.send('Page.bringToFront').catch(() => undefined);
  await client.evaluate(`window.scrollTo(0, 0)`).catch(() => null);

  if (profileName === 'desktop') {
    const openedMenu = Boolean(
      await client.evaluate(`(() => {
        const trigger = document.querySelector('button[aria-label="More actions"]');
        if (!trigger || trigger.getClientRects().length === 0) return false;
        trigger.click();
        return true;
      })()`),
    );
    if (!openedMenu) return { ok: false, detail: 'desktop More actions trigger not found' };

    const menuReady = Boolean(
      await client
        .waitFor(`Boolean(document.getElementById('desktop-header-overflow-menu'))`, {
          timeout: 8000,
          interval: 100,
          label: 'desktop overflow menu for storage clear',
        })
        .catch(() => false),
    );
    if (!menuReady) return { ok: false, detail: 'desktop overflow menu did not open' };

    const armed = Boolean(
      await client.evaluate(`(() => {
        const menu = document.getElementById('desktop-header-overflow-menu');
        if (!menu) return false;
        const btn = [...menu.querySelectorAll('button[role="menuitem"]')].find((b) =>
          /Reset: clear saved memory|^Reset$/i.test(
            (b.getAttribute('aria-label') || b.textContent || '').trim(),
          ),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!armed) return { ok: false, detail: 'desktop Reset menuitem not found' };

    const confirmReady = Boolean(
      await client
        .waitFor(
          `(() => {
            const menu = document.getElementById('desktop-header-overflow-menu');
            if (!menu) return false;
            return [...menu.querySelectorAll('button[role="menuitem"]')].some((b) =>
              /Confirm Reset/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
            );
          })()`,
          { timeout: 6000, interval: 100, label: 'desktop Confirm Reset button' },
        )
        .catch(() => false),
    );
    if (!confirmReady) return { ok: false, detail: 'desktop Confirm Reset did not arm' };

    const confirmed = Boolean(
      await client.evaluate(`(() => {
        const menu = document.getElementById('desktop-header-overflow-menu');
        if (!menu) return false;
        const btn = [...menu.querySelectorAll('button[role="menuitem"]')].find((b) =>
          /Confirm Reset/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
    return {
      ok: confirmed,
      detail: confirmed ? 'desktop 2-tap clear triggered' : 'confirm click failed',
    };
  }

  // Mobile profile: open MobileMoreSheet and trigger 2-tap Clear Saved Data
  const openedSheet = Boolean(
    await client.evaluate(`(() => {
      if (document.getElementById('mobile-more-sheet')) return true;
      const btn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (!btn || btn.getClientRects().length === 0) return false;
      btn.click();
      return true;
    })()`),
  );
  if (!openedSheet) return { ok: false, detail: 'mobile More sheet trigger not found' };

  const sheetReady = Boolean(
    await client
      .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
        timeout: 8000,
        interval: 100,
        label: 'mobile More sheet for storage clear',
      })
      .catch(() => false),
  );
  if (!sheetReady) return { ok: false, detail: 'mobile More sheet did not open' };

  const armed = Boolean(
    await client.evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      if (!sheet) return false;
      const btn = [...sheet.querySelectorAll('button')].find((b) =>
        /Clear saved phone data|Clear Saved Data/i.test((b.textContent || '').replace(/\\s+/g, ' ')),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
  if (!armed) return { ok: false, detail: 'mobile Clear Saved Data button not found' };

  const confirmReady = Boolean(
    await client
      .waitFor(
        `(() => {
          const sheet = document.getElementById('mobile-more-sheet');
          if (!sheet) return false;
          return [...sheet.querySelectorAll('button')].some((b) =>
            /Wipes saved squad|Tap Again|Confirm/i.test((b.textContent || '').replace(/\\s+/g, ' ')),
          );
        })()`,
        { timeout: 6000, interval: 100, label: 'mobile Confirm Clear Saved Data button' },
      )
      .catch(() => false),
  );
  if (!confirmReady) {
    const diag = await client
      .evaluate(
        `(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        if (!sheet) return 'sheet=closed';
        const btns = [...sheet.querySelectorAll('button')]
          .map((b) => (b.innerText || b.textContent || '').replace(/\\s+/g, ' ').trim())
          .filter((t) => /Clear|Tap|Cancel|Reset/i.test(t));
        return 'sheet=open btns=' + JSON.stringify(btns);
      })()`,
      )
      .catch(() => 'diag=err');
    return { ok: false, detail: `mobile Clear Saved Data did not arm (${diag})` };
  }

  const confirmed = Boolean(
    await client.evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      if (!sheet) return false;
      const btn = [...sheet.querySelectorAll('button')].find((b) =>
        /Wipes saved squad|Tap Again|Confirm/i.test((b.textContent || '').replace(/\\s+/g, ' ')),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
  return {
    ok: confirmed,
    detail: confirmed ? 'mobile 2-tap clear triggered' : 'confirm click failed',
  };
}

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
