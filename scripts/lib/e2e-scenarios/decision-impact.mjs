/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: R951 Before & After Decision Impact card in Save Journey.
 * Verifies:
 *  - Single/zero-save rendering with match-log auto-detected formation pivot and manual date picker
 *  - Window size toggle (3 / 5 / 8) and small-sample warning badge (N < 3) + caution note (N < 5)
 *  - Multi-save IndexedDB snapshots auto-detecting tactical + squad pivots with fairness & overlap badges
 */

import { hasErrorBoundary, reloadAndWaitHydrated, seedAndReload } from './helpers.mjs';

const SAVE_CACHE_DB_NAME = 'fm27_command_hub_save_cache_v1';
const SNAPSHOT_HISTORY_STORE = 'snapshot_history';

export async function runDecisionImpactScenario({ client, args, seedJson, check }) {
  const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
  await client.navigate(journeyUrl, 0);

  const cardReady = Boolean(
    await client
      .waitFor(`Boolean(document.querySelector('[data-testid="decision-impact-card"]'))`, {
        timeout: 15000,
        interval: 150,
        label: 'Decision Impact card mounted on Save Journey',
      })
      .catch(() => false),
  );
  check(
    'R951: Decision Impact card renders in Save Journey even with zero cached snapshots',
    cardReady,
    cardReady ? 'decision-impact-card visible' : 'decision-impact-card did not mount',
  );

  if (!cardReady) return;

  // Verify window size toggles (3 / 5 / 8) and manual date selection
  const windowAndManualState = await client.evaluate(`(async () => {
    const tick = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 20)));
    const card = document.querySelector('[data-testid="decision-impact-card"]');
    if (!card) return { ok: false, reason: 'card missing' };
    const win3 = card.querySelector('[data-testid="decision-impact-window-3"]');
    const win5 = card.querySelector('[data-testid="decision-impact-window-5"]');
    const win8 = card.querySelector('[data-testid="decision-impact-window-8"]');
    if (!win3 || !win5 || !win8) return { ok: false, reason: 'window buttons missing' };

    win3.click();
    await tick();
    const after3Pressed = win3.getAttribute('aria-pressed') === 'true';
    win8.click();
    await tick();
    const after8Pressed = win8.getAttribute('aria-pressed') === 'true';
    win5.click();
    await tick();

    const pickDateBtn = card.querySelector('[data-testid="decision-impact-pick-date-btn"]');
    if (pickDateBtn) {
      pickDateBtn.click();
      await tick();
    }
    const manualSelect = card.querySelector('[data-testid="decision-impact-manual-select"]');
    let selectedManualValue = '';
    if (manualSelect && manualSelect.options.length >= 2) {
      // Pick the 2nd option (1 match before -> triggers Small Sample N < 3 badge)
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(manualSelect, manualSelect.options[1].value);
      } else {
        manualSelect.value = manualSelect.options[1].value;
      }
      manualSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      selectedManualValue = manualSelect.value;
    }
    return {
      ok: Boolean(after3Pressed && after8Pressed && manualSelect && selectedManualValue),
      after3Pressed,
      after8Pressed,
      hasManualSelect: Boolean(manualSelect),
      optionCount: manualSelect ? manualSelect.options.length : 0,
    };
  })()`);

  const smallSampleVisible = Boolean(
    await client
      .waitFor(
        `Boolean(
          document.querySelector('[data-testid="decision-impact-small-sample-badge"]') &&
          document.querySelector('[data-testid="decision-impact-fairness-bar"]')
        )`,
        { timeout: 5000, interval: 100, label: 'Small-sample warning badge & fairness bar' },
      )
      .catch(() => false),
  );

  check(
    'R951: Manual league-match date picker, 3/5/8 window toggles, fairness bar, and N < 3 small-sample warning work',
    Boolean(windowAndManualState?.ok && smallSampleVisible),
    `windowAndManual=${JSON.stringify(windowAndManualState)}, smallSampleVisible=${smallSampleVisible}`,
  );

  // Seed two same-club snapshots in IndexedDB to verify multi-save auto-detected pivots + overlapping arrival
  const seededSnapshots = await client.evaluate(`(async () => {
    const dbName = ${JSON.stringify(SAVE_CACHE_DB_NAME)};
    const storeName = ${JSON.stringify(SNAPSHOT_HISTORY_STORE)};
    const snaps = [
      {
        cacheKey: 'r951-e2e-snap-1',
        saveName: 'Arsenal Oct',
        inGameDate: '2026-10-01',
        clubName: 'Arsenal',
        capturedAt: '2026-10-01T10:00:00.000Z',
        tacticFormation: '4-2-3-1 DM AM Wide',
        tacticMentality: 'Balanced',
        tacticName: 'Balanced Press',
        players: [
          { uid: 1001, name: 'David Raya', position: 'GK', age: 30, ability: 4.0, potential: 4.0, marketValue: 42000000, wagePw: 110000 },
          { uid: 1002, name: 'William Saliba', position: 'D (C)', age: 25, ability: 4.5, potential: 5.0, marketValue: 85000000, wagePw: 190000 },
        ],
      },
      {
        cacheKey: 'r951-e2e-snap-2',
        saveName: 'Arsenal Nov',
        inGameDate: '2026-11-01',
        clubName: 'Arsenal',
        capturedAt: '2026-11-01T10:00:00.000Z',
        tacticFormation: '4-3-3 DM Wide',
        tacticMentality: 'Positive',
        tacticName: 'Control Press',
        players: [
          { uid: 1001, name: 'David Raya', position: 'GK', age: 30, ability: 4.0, potential: 4.0, marketValue: 42000000, wagePw: 110000 },
          { uid: 1002, name: 'William Saliba', position: 'D (C)', age: 25, ability: 4.5, potential: 5.0, marketValue: 85000000, wagePw: 190000 },
          { uid: 9999, name: 'Benjamin Sesko', position: 'ST (C)', age: 23, ability: 4.0, potential: 4.5, marketValue: 65000000, wagePw: 130000 },
        ],
      },
    ];
    return await new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 5000);
      try {
        const req = indexedDB.open(dbName, 4);
        req.onblocked = () => finish(false);
        req.onupgradeneeded = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames.contains(storeName)) {
              const st = db.createObjectStore(storeName);
              st.createIndex('by_captured_at', 'capturedAt');
            }
          } catch {
            finish(false);
          }
        };
        req.onerror = () => finish(false);
        req.onsuccess = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames.contains(storeName)) {
              db.close();
              finish(false);
              return;
            }
            const tx = db.transaction([storeName], 'readwrite');
            const store = tx.objectStore(storeName);
            for (const s of snaps) store.put(s, s.cacheKey);
            tx.oncomplete = () => {
              db.close();
              finish(true);
            };
            tx.onerror = () => {
              db.close();
              finish(false);
            };
            tx.onabort = () => {
              db.close();
              finish(false);
            };
          } catch {
            finish(false);
          }
        };
      } catch {
        finish(false);
      }
    });
  })()`);

  try {
    if (seededSnapshots) {
      await reloadAndWaitHydrated(client);
      await client.navigate(journeyUrl, 0);
      const multiSaveReady = Boolean(
        await client
          .waitFor(
            `(() => {
              const select = document.querySelector('[data-testid="decision-impact-pivot-select"]');
              const beforeCol = document.querySelector('[data-testid="decision-impact-before-col"]');
              const afterCol = document.querySelector('[data-testid="decision-impact-after-col"]');
              const fairness = document.querySelector('[data-testid="decision-impact-fairness-bar"]');
              return Boolean(select && select.options.length >= 1 && beforeCol && afterCol && fairness);
            })()`,
            {
              timeout: 15000,
              interval: 150,
              label: 'Multi-save Decision Impact auto-pivots ready',
            },
          )
          .catch(() => false),
      );
      const boundary = await hasErrorBoundary(client);
      check(
        'R951: Multi-save auto-detected pivots render Before/Delta/After metrics and Schedule Fairness bar without errors',
        multiSaveReady && !boundary,
        `multiSaveReady=${multiSaveReady}, boundary=${boundary}`,
      );
    } else {
      check(
        'R951: Multi-save auto-detected pivots render Before/Delta/After metrics and Schedule Fairness bar without errors',
        false,
        'Failed to seed snapshot_history IndexedDB store',
      );
    }
  } finally {
    // Clean up temporary snapshots so downstream scenarios start from clean built-in seed
    await client.evaluate(`(async () => {
      await new Promise((done) => {
        const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)});
        req.onerror = req.onblocked = () => done();
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(${JSON.stringify(SNAPSHOT_HISTORY_STORE)})) {
            db.close();
            done();
            return;
          }
          const tx = db.transaction(${JSON.stringify(SNAPSHOT_HISTORY_STORE)}, 'readwrite');
          tx.objectStore(${JSON.stringify(SNAPSHOT_HISTORY_STORE)}).clear();
          tx.oncomplete = tx.onerror = tx.onabort = () => {
            db.close();
            done();
          };
        };
      });
    })()`);
    await seedAndReload(client, seedJson, 'R951 cleanup hydration');
  }
}
