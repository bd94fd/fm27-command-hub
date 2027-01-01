/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Cross-tab concurrent edit conflict resolution (R585).
 * Creates concurrent dirty campaign edits across Tab A and Tab B so
 * `cross-tab-conflict-banner` appears in Tab A, then verifies both `Load Latest`
 * and `Keep Local` recovery actions resume autosave cleanly.
 */

import { applyProfileEmulation } from '../browser.mjs';
import {
  hasErrorBoundary,
  SEEDED_HYDRATED_EXPR,
  seedAndReload,
  selectTabDeterministic,
  STATE_KEY,
} from './helpers.mjs';

const FORMATION_SELECT = 'select[aria-label="Formation preset shape"]';

async function waitForFormationSelect(client, label) {
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const sel = document.querySelector(${JSON.stringify(FORMATION_SELECT)});
          return Boolean(sel && sel.options && sel.options.length > 1);
        })()`,
        { timeout: 15000, interval: 150, label },
      )
      .catch(() => false),
  );
}

async function readActiveFormation(client) {
  return client.evaluate(`(() => {
    const sel = document.querySelector(${JSON.stringify(FORMATION_SELECT)});
    return sel ? sel.value : '';
  })()`);
}

async function selectFormationInUi(client, shape, { flushImmediately = false } = {}) {
  return Boolean(
    await client.evaluate(`(() => {
      const sel = document.querySelector(${JSON.stringify(FORMATION_SELECT)});
      if (!sel) return false;
      const hasOption = [...sel.options].some((o) => o.value === ${JSON.stringify(shape)});
      if (!hasOption) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(sel, ${JSON.stringify(shape)});
      else sel.value = ${JSON.stringify(shape)};
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      if (${JSON.stringify(flushImmediately)}) {
        window.dispatchEvent(new Event('pagehide'));
      }
      return sel.value === ${JSON.stringify(shape)};
    })()`),
  );
}

async function triggerConcurrentConflict(clientA, clientB, shapeA, shapeB) {
  // 1. Mark Tab A dirty via a real UI formation edit (starts 180ms autosave debounce).
  const editedA = await selectFormationInUi(clientA, shapeA, { flushImmediately: false });
  if (!editedA) return false;

  // 2. Immediately mutate Tab B and dispatch `pagehide` so Tab B commits the
  //    newer revision and broadcasts it while Tab A still holds unsaved edits.
  const editedB = await selectFormationInUi(clientB, shapeB, { flushImmediately: true });
  if (!editedB) return false;

  // 3. Bring Tab A to front and wait for `cross-tab-conflict-banner` with both actions.
  await clientA.send('Page.bringToFront').catch(() => undefined);
  return Boolean(
    await clientA
      .waitFor(
        `(() => {
          const banner = document.querySelector('[data-testid="cross-tab-conflict-banner"]');
          if (!banner) return false;
          const buttons = [...banner.querySelectorAll('button')].map((b) =>
            (b.textContent || '').replace(/\\s+/g, ' ').trim(),
          );
          return buttons.includes('Load Latest') && buttons.includes('Keep Local');
        })()`,
        { timeout: 12000, interval: 150, label: 'cross-tab-conflict-banner visible in Tab A' },
      )
      .catch(() => false),
  );
}

async function clickConflictAction(client, label) {
  return Boolean(
    await client.evaluate(`(() => {
      const banner = document.querySelector('[data-testid="cross-tab-conflict-banner"]');
      if (!banner) return false;
      const btn = [...banner.querySelectorAll('button')].find(
        (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === ${JSON.stringify(label)},
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
}

export async function runCrossTabEditConflictScenario({ client, profile, args, seedJson, check }) {
  let tabB = null;
  try {
    await seedAndReload(client, seedJson, 'clean Arsenal seed before cross-tab conflict scenario');
    const tabAOnTactics = await selectTabDeterministic(client, 'Tactics');
    const tabASelectReady = tabAOnTactics
      ? await waitForFormationSelect(client, 'Tab A formation selector')
      : false;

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
          label: 'Tab B seeded Arsenal hydration for conflict test',
        })
        .catch(() => false),
    );
    const tabBOnTactics = tabBHydrated ? await selectTabDeterministic(tabB, 'Tactics') : false;
    const tabBSelectReady = tabBOnTactics
      ? await waitForFormationSelect(tabB, 'Tab B formation selector')
      : false;

    // Allow lazy crossTabSync listeners in both tabs to attach cleanly.
    await new Promise((r) => setTimeout(r, 300));

    // Part 1: Verify `Load Latest` adopts Tab B's newer formation and clears the banner.
    let loadLatestConflictShown = false;
    let loadLatestResolved = false;
    let loadLatestShape = '';
    if (tabASelectReady && tabBSelectReady) {
      loadLatestConflictShown = await triggerConcurrentConflict(
        client,
        tabB,
        '3-4-2-1',
        '4-2-3-1 DM AM Wide',
      );
      if (loadLatestConflictShown) {
        const clicked = await clickConflictAction(client, 'Load Latest');
        if (clicked) {
          loadLatestResolved = Boolean(
            await client
              .waitFor(
                `(() => {
                  const banner = document.querySelector('[data-testid="cross-tab-conflict-banner"]');
                  const sel = document.querySelector(${JSON.stringify(FORMATION_SELECT)});
                  return !banner && Boolean(sel && sel.value === '4-2-3-1 DM AM Wide');
                })()`,
                { timeout: 12000, interval: 150, label: 'Load Latest resolves conflict in Tab A' },
              )
              .catch(() => false),
          );
          loadLatestShape = await readActiveFormation(client);
        }
      }
    }

    // Part 2: Verify `Keep Local` preserves Tab A's local edit, clears the banner,
    // and writes Tab A's formation back to storage.
    let keepLocalConflictShown = false;
    let keepLocalResolved = false;
    let keepLocalPersisted = false;
    if (loadLatestResolved) {
      // Allow autosave state to settle before triggering the second conflict.
      await new Promise((r) => setTimeout(r, 250));
      keepLocalConflictShown = await triggerConcurrentConflict(client, tabB, '3-4-2-1', '4-4-2');
      if (keepLocalConflictShown) {
        const clicked = await clickConflictAction(client, 'Keep Local');
        if (clicked) {
          keepLocalResolved = Boolean(
            await client
              .waitFor(
                `(() => {
                  const banner = document.querySelector('[data-testid="cross-tab-conflict-banner"]');
                  const sel = document.querySelector(${JSON.stringify(FORMATION_SELECT)});
                  let storedShape = '';
                  try {
                    const parsed = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null');
                    storedShape = parsed?.activeShape || '';
                  } catch {}
                  return !banner && Boolean(sel && sel.value === '3-4-2-1') && storedShape === '3-4-2-1';
                })()`,
                {
                  timeout: 12000,
                  interval: 150,
                  label: 'Keep Local resolves conflict and persists',
                },
              )
              .catch(() => false),
          );
          keepLocalPersisted = keepLocalResolved;
        }
      }
    }

    const tabABoundary = await hasErrorBoundary(client);
    const tabBBoundary = await hasErrorBoundary(tabB);
    const tabBErrorsClean = tabB.consoleErrors.length === 0 && tabB.httpErrors.length === 0;

    check(
      'cross-tab edit conflict banner resolves cleanly via both Load Latest and Keep Local',
      Boolean(
        tabASelectReady &&
        tabBSelectReady &&
        loadLatestConflictShown &&
        loadLatestResolved &&
        keepLocalConflictShown &&
        keepLocalResolved &&
        keepLocalPersisted &&
        !tabABoundary &&
        !tabBBoundary &&
        tabBErrorsClean,
      ),
      !tabBErrorsClean
        ? `Tab B errors: console=${tabB.consoleErrors.length}, http=${tabB.httpErrors.length}`
        : `loadLatest=(shown:${loadLatestConflictShown}, resolved:${loadLatestResolved}, shape:${loadLatestShape}), keepLocal=(shown:${keepLocalConflictShown}, resolved:${keepLocalResolved})`,
    );
  } finally {
    if (tabB) {
      tabB.close();
    }
    await seedAndReload(client, seedJson, 're-seed Arsenal after cross-tab edit conflict scenario');
  }
}
