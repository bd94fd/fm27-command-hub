/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Chromium E2E scenario (R961): verifies four browser-level reliability
 * and recovery safeguards across desktop (`1440x900`) and mobile (`390x844`):
 *   1. Demo Mode crash isolation (`AppErrorBoundaryFallback` renders
 *      `Exit Demo Mode & Reload` instead of `Reset Local Cache & Reload`, and
 *      rehydrates the original seeded Arsenal campaign intact).
 *   2. Offline storage reset fallback (when dynamic import of
 *      `clearAllDataRuntime` fails offline, `useClearAllData` sweeps all 30
 *      registered keys in `CORE_RESET_STORAGE_KEYS` and clears IndexedDB).
 *   3. Real `pagehide` unload persistence (a Tactics formation change triggers
 *      a real page reload before the 180ms autosave debounce expires, and the
 *      synchronous `pagehide` flush preserves the new formation across reload).
 *   4. IndexedDB `QuotaExceededError` eviction retry (evicts older cached saves
 *      from `fm27_command_hub_save_cache_v1` and completes the campaign write
 *      on retry cleanly).
 *
 * Restores online network state, clears fault overrides and synthetic cache
 * entries, and re-seeds the clean baseline Arsenal campaign in `finally`.
 */

import { SAVE_HYDRATED_MARKER_EXPR, withExpectedErrors, withFetchStub } from '../browser.mjs';
import {
  CLEAR_MODAL_SELECTOR,
  clearSaveCacheDb,
  confirmClearSavedDataModal,
  EXPECTED_CLUB,
  EXPECTED_PLAYERS,
  hasErrorBoundary,
  OFFLINE_NETWORK,
  readHydratedSummary,
  reloadAndWait,
  reloadAndWaitHydrated,
  resetBrowserState,
  restoreDefaultNetworkEmulation,
  SAVE_CACHE_DB_NAME,
  SAVE_CACHE_DB_VERSION,
  SAVE_CACHE_ONUPGRADENEEDED_EXPR,
  SEEDED_HYDRATED_EXPR,
  seedAndReload,
  selectTabDeterministic,
  STATE_KEY,
} from './helpers.mjs';

/**
 * Canonical 30-key registry mirroring `CORE_RESET_STORAGE_KEYS` in
 * `src/services/storageKeyRegistry.ts`.
 */
const CORE_RESET_STORAGE_KEYS = [
  'fm27_command_hub_state_v1',
  'fm27_command_hub_state_meta_v1',
  'fm27_command_hub_prev_snapshot_v1',
  'fm27_command_hub_tracked_targets_v1',
  'fm27_command_hub_chat_history_v1',
  'fm27_personal_playbook_v1',
  'fm27_command_hub_transfer_plan_v1',
  'fm27_contract_plan_v1',
  'fm27_shortlist_agent_quotes_v1',
  'fm27_club_dna_weights_v3',
  'fm27_command_hub_progression_archive_v1',
  'fm27_command_hub_matchday_companion_v1',
  'fm27_shortlist_filter_presets_v1',
  'fm27_imported_scouting_targets_v1',
  'fm27_mentoring_plan_v1',
  'fm27_tactic_role_overrides_v1',
  'fm27_squad_custom_columns_v1',
  'fm27_binary_dictionary_v1',
  'fm27_role_weight_profiles_v1',
  'fm27_manager_action_radar_dismissals_v1',
  'fm27_saved_match_tables_v1',
  'fm27_view_prefs_v1',
  'fm27_recent_views_v1',
  'fm27_first_tasks_dismissed_v1',
  'fm27_decode_target_v1',
  'fm27-build-memory-v1',
  'fm27_cross_tab_beacon_snapshot_history_v1',
  'fm27_cross_tab_beacon_chronicle_chapters_v1',
  'fm27_cross_tab_beacon_save_library_v1',
  'fm27_cross_tab_beacon_campaign_rollback_v1',
];

async function openClearSavedDataModalOnly(client, profileName) {
  await client.send('Page.bringToFront').catch(() => undefined);
  await client.evaluate(`window.scrollTo(0, 0)`).catch(() => null);

  if (profileName === 'desktop') {
    const openedMenu = Boolean(
      await client
        .waitFor(
          `(() => {
            const trigger = document.querySelector('button[aria-label="More actions"]');
            if (!trigger || trigger.getClientRects().length === 0) return false;
            trigger.click();
            return true;
          })()`,
          { timeout: 8000, interval: 100, label: 'desktop More actions button' },
        )
        .catch(() => false),
    );
    if (!openedMenu) return { ok: false, step: 'openedMenu' };

    const menuReady = Boolean(
      await client
        .waitFor(`Boolean(document.getElementById('desktop-header-overflow-menu'))`, {
          timeout: 8000,
          interval: 100,
          label: 'desktop overflow menu before offline clear',
        })
        .catch(() => false),
    );
    if (!menuReady) return { ok: false, step: 'menuReady' };

    const clicked = Boolean(
      await client.evaluate(`(() => {
        const menu = document.getElementById('desktop-header-overflow-menu');
        if (!menu) return false;
        const btn = [...menu.querySelectorAll('button[role="menuitem"]')].find((b) =>
          /Clear Saved Data/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!clicked) return { ok: false, step: 'clickedMenuItem' };
  } else {
    const openedSheet = Boolean(
      await client
        .waitFor(
          `(() => {
            if (document.getElementById('mobile-more-sheet')) return true;
            const btn = document.querySelector('button[aria-label="Open navigation menu"]');
            if (!btn || btn.getClientRects().length === 0) return false;
            btn.click();
            return true;
          })()`,
          { timeout: 8000, interval: 100, label: 'mobile navigation menu button' },
        )
        .catch(() => false),
    );
    if (!openedSheet) return { ok: false, step: 'openedSheet' };

    const sheetReady = Boolean(
      await client
        .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
          timeout: 8000,
          interval: 100,
          label: 'mobile More sheet before offline clear',
        })
        .catch(() => false),
    );
    if (!sheetReady) return { ok: false, step: 'sheetReady' };

    const expandedPrivacy = Boolean(
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        if (!sheet) return false;
        const alreadyVisible = [...sheet.querySelectorAll('button')].some(
          (b) =>
            b.getClientRects().length > 0 &&
            /Clear Saved Data/i.test((b.textContent || '').trim()),
        );
        if (alreadyVisible) return true;
        const disclosure = [...sheet.querySelectorAll('button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            /Storage & Privacy/i.test((b.textContent || '').trim()),
        );
        if (!disclosure) return false;
        disclosure.click();
        return true;
      })()`),
    );
    if (!expandedPrivacy) return { ok: false, step: 'expandedPrivacy' };

    const clearBtnReady = Boolean(
      await client
        .waitFor(
          `(() => {
            const sheet = document.getElementById('mobile-more-sheet');
            if (!sheet) return false;
            return [...sheet.querySelectorAll('button')].some(
              (b) =>
                b.getClientRects().length > 0 &&
                /Clear Saved Data/i.test((b.textContent || '').trim()),
            );
          })()`,
          { timeout: 8000, interval: 100, label: 'mobile Clear Saved Data button' },
        )
        .catch(() => false),
    );
    if (!clearBtnReady) return { ok: false, step: 'clearBtnReady' };

    const clicked = Boolean(
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        if (!sheet) return false;
        const btn = [...sheet.querySelectorAll('button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            /Clear Saved Data/i.test((b.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!clicked) return { ok: false, step: 'clickedMobileClear' };
  }

  const dialogReady = Boolean(
    await client
      .waitFor(
        `(() => {
          const dialog = document.querySelector(${JSON.stringify(CLEAR_MODAL_SELECTOR)});
          if (!dialog) return false;
          return [...dialog.querySelectorAll('button')].some(
            (b) => !b.disabled && /^Clear Saved Data$/i.test((b.textContent || '').trim()),
          );
        })()`,
        { timeout: 10000, interval: 100, label: `${profileName} ClearSavedDataModal open` },
      )
      .catch(() => false),
  );
  return { ok: dialogReady, step: dialogReady ? 'ok' : 'dialogReady' };
}

async function readIdbHubStateCountAndShape(client) {
  return client.evaluate(`(async () => {
    try {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('fm27_command_hub_idb');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (!db.objectStoreNames.contains('hub_state')) {
        db.close();
        return { count: 0, activeShape: null };
      }
      const res = await new Promise((resolve, reject) => {
        const tx = db.transaction('hub_state', 'readonly');
        const store = tx.objectStore('hub_state');
        const countReq = store.count();
        const getReq = store.get(${JSON.stringify(STATE_KEY)});
        tx.oncomplete = () =>
          resolve({
            count: countReq.result || 0,
            activeShape: getReq.result?.activeShape || null,
          });
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      db.close();
      return res;
    } catch {
      return { count: -1, activeShape: null };
    }
  })()`);
}

export async function runCrashOfflineUnloadQuotaRecoveryScenario({
  client,
  profile,
  args,
  seedJson,
  check,
}) {
  try {
    // -------------------------------------------------------------------------
    // 1. Demo Mode crash isolation
    // -------------------------------------------------------------------------
    await seedAndReload(client, seedJson, 'baseline seed before Demo Mode crash isolation');

    const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
    await client.navigate(journeyUrl, 0);

    const clickedTrySample = Boolean(
      await client
        .waitFor(
          `(() => {
            if (new URLSearchParams(location.search).get('panel') !== 'journey') return false;
            if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
            const btn = [...document.querySelectorAll('main button')].find(
              (b) =>
                !b.disabled &&
                b.getClientRects().length > 0 &&
                /Try Sample Club/i.test(b.textContent || ''),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`,
          {
            timeout: 15000,
            interval: 150,
            label: 'Try Sample Club button for Demo Mode crash test',
          },
        )
        .catch(() => false),
    );

    const demoBannerVisible =
      clickedTrySample &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const banner = [...document.querySelectorAll('[data-demo-mode-banner]')].find(
                (el) => el.getClientRects().length > 0,
              );
              return Boolean(banner && /Demo Mode/i.test(banner.innerText || ''));
            })()`,
            { timeout: 15000, interval: 150, label: 'Demo Mode banner active before crash' },
          )
          .catch(() => false),
      );

    let demoFallbackHasExitBtn = false;
    let demoFallbackHidesResetBtn = false;
    let demoFallbackCopyOk = false;
    let demoInterceptedCount = 0;

    if (demoBannerVisible) {
      await withExpectedErrors(
        client,
        {
          console:
            /E2E_DEMO_CRASH_INJECTED|Failed to fetch dynamically imported module|ChunkLoadError|StaffDirectory|error boundary|The above error occurred|ERR_FAILED|TypeError/i,
          http: /StaffDirectory|ERR_FAILED|500/i,
          allowUncaught: true,
        },
        async () => {
          await client.send('Network.setBypassServiceWorker', { bypass: true }).catch(() => {});
          await client.send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
          await withFetchStub(
            client,
            {
              urlPattern: '*StaffDirectory-*.js*',
              status: 200,
              body: "throw new Error('E2E_DEMO_CRASH_INJECTED');",
              headers: [{ name: 'Content-Type', value: 'application/javascript' }],
            },
            async (stub) => {
              await selectTabDeterministic(client, 'Staff').catch(() => false);

              const fallbackState = await client
                .waitFor(
                  `(() => {
                    const buttons = [...document.querySelectorAll('main button')].map((b) =>
                      (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                    );
                    return buttons.some((t) => /Exit Demo Mode & Reload/i.test(t));
                  })()`,
                  {
                    timeout: 15000,
                    interval: 150,
                    label: 'AppErrorBoundaryFallback Exit Demo Mode & Reload',
                  },
                )
                .then(() =>
                  client.evaluate(`(() => {
                    const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                    const buttons = [...document.querySelectorAll('main button')].map((b) =>
                      (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                    );
                    return {
                      hasExitBtn: buttons.some((t) => /Exit Demo Mode & Reload/i.test(t)),
                      hasResetBtn: buttons.some((t) => /Reset Local Cache & Reload/i.test(t)),
                      hasDemoCopy: /Demo Mode is active/i.test(mainText),
                    };
                  })()`),
                )
                .catch(() => null);

              demoInterceptedCount = stub.intercepted.length;
              demoFallbackHasExitBtn = Boolean(fallbackState?.hasExitBtn);
              demoFallbackHidesResetBtn = fallbackState ? !fallbackState.hasResetBtn : false;
              demoFallbackCopyOk = Boolean(fallbackState?.hasDemoCopy);
            },
          );
        },
      );
    }

    let arsenalRehydratedAfterDemoCrash = false;
    if (demoFallbackHasExitBtn) {
      await client.evaluate(`(() => {
        const btn = [...document.querySelectorAll('main button')].find((b) =>
          /Exit Demo Mode & Reload/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (btn) btn.click();
      })()`);

      await client
        .waitFor(
          `(() => {
            const hasBanner = [...document.querySelectorAll('[data-demo-mode-banner]')].some(
              (el) => el.getClientRects().length > 0,
            );
            return !hasBanner && Boolean(${SEEDED_HYDRATED_EXPR});
          })()`,
          {
            timeout: 20000,
            interval: 200,
            label: 'Arsenal rehydrated after Exit Demo Mode & Reload',
          },
        )
        .catch(() => false);

      const summary = await readHydratedSummary(client);
      const boundaryAfterExit = await hasErrorBoundary(client);
      arsenalRehydratedAfterDemoCrash = Boolean(
        summary?.hasClubText &&
        summary?.stored?.clubName === EXPECTED_CLUB &&
        summary?.stored?.players === EXPECTED_PLAYERS &&
        !boundaryAfterExit,
      );
    }

    check(
      'Demo Mode crash isolation shows Exit Demo Mode & Reload and rehydrates Arsenal intact',
      Boolean(
        demoBannerVisible &&
        demoFallbackHasExitBtn &&
        demoFallbackHidesResetBtn &&
        demoFallbackCopyOk &&
        arsenalRehydratedAfterDemoCrash,
      ),
      `demoBanner=${demoBannerVisible}, intercepted=${demoInterceptedCount}, exitBtn=${demoFallbackHasExitBtn}, hidesReset=${demoFallbackHidesResetBtn}, copy=${demoFallbackCopyOk}, rehydrated=${arsenalRehydratedAfterDemoCrash}`,
    );

    // -------------------------------------------------------------------------
    // 2. Offline storage reset fallback (all 30 registered localStorage keys + IDB)
    // -------------------------------------------------------------------------
    await client.evaluate(`(() => { try { sessionStorage.clear(); } catch {} })()`);
    await client.navigate(args.url, 1000);
    await seedAndReload(client, seedJson, 'fresh module graph before offline reset fallback');

    // Populate all 30 canonical CORE_RESET_STORAGE_KEYS (keeping valid Arsenal state in STATE_KEY)
    const seededKeysCount = await client.evaluate(`(() => {
      const keys = ${JSON.stringify(CORE_RESET_STORAGE_KEYS)};
      for (const k of keys) {
        if (k === ${JSON.stringify(STATE_KEY)}) continue;
        localStorage.setItem(k, JSON.stringify({ seededBy: 'r961-offline-reset-e2e', key: k }));
      }
      return keys.filter((k) => localStorage.getItem(k) !== null).length;
    })()`);

    // Open ClearSavedDataModal while online so the modal UI chunk is already loaded;
    // `clearAllDataRuntime` is ONLY dynamically imported after clicking Confirm.
    const modalOpenRes = await openClearSavedDataModalOnly(client, profile.name);
    const modalOpenedOnline = Boolean(modalOpenRes?.ok);

    let offlineClearRemainingKeysList = [...CORE_RESET_STORAGE_KEYS];
    let offlineIdbCount = -1;
    let offlineClearedState = false;
    let offlineOnboardingVisible = false;

    if (modalOpenedOnline) {
      await withExpectedErrors(
        client,
        {
          console:
            /Failed to fetch dynamically imported module|ERR_INTERNET_DISCONNECTED|ChunkLoadError|clearAllDataRuntime|AppErrorBoundaryFallback|TypeError/i,
          http: /ERR_INTERNET_DISCONNECTED|clearAllDataRuntime|AppErrorBoundaryFallback|\.js/i,
          allowUncaught: false,
        },
        async () => {
          try {
            await client.send('Network.emulateNetworkConditions', OFFLINE_NETWORK);
            await client.send('Network.setBypassServiceWorker', { bypass: true });
            await client.send('Network.setCacheDisabled', { cacheDisabled: true });

            const confirmed = await confirmClearSavedDataModal(client, profile.name);
            if (confirmed.ok) {
              offlineClearedState = Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const keys = ${JSON.stringify(CORE_RESET_STORAGE_KEYS)};
                      return keys.filter((k) => localStorage.getItem(k) !== null).length === 0;
                    })()`,
                    {
                      timeout: 15000,
                      interval: 150,
                      label: 'offline fallback cleared all 30 localStorage keys',
                    },
                  )
                  .catch(() => false),
              );

              offlineClearRemainingKeysList = await client.evaluate(`(() => {
                const keys = ${JSON.stringify(CORE_RESET_STORAGE_KEYS)};
                return keys.filter((k) => localStorage.getItem(k) !== null);
              })()`);

              await client
                .waitFor(
                  `(async () => {
                    const count = await new Promise((resolve) => {
                      const req = indexedDB.open('fm27_command_hub_idb');
                      req.onerror = () => resolve(-1);
                      req.onsuccess = () => {
                        const db = req.result;
                        if (!db.objectStoreNames.contains('hub_state')) {
                          db.close();
                          resolve(0);
                          return;
                        }
                        const tx = db.transaction('hub_state', 'readonly');
                        const countReq = tx.objectStore('hub_state').count();
                        tx.oncomplete = () => {
                          db.close();
                          resolve(countReq.result || 0);
                        };
                        tx.onerror = tx.onabort = () => {
                          db.close();
                          resolve(-1);
                        };
                      };
                    });
                    return count === 0;
                  })()`,
                  { timeout: 10000, interval: 150, label: 'offline fallback cleared IndexedDB' },
                )
                .catch(() => false);

              const idbAfter = await readIdbHubStateCountAndShape(client);
              offlineIdbCount = idbAfter?.count ?? -1;
            }
          } finally {
            await restoreDefaultNetworkEmulation(client);
          }
        },
      );

      if (offlineClearedState) {
        offlineOnboardingVisible = Boolean(
          await reloadAndWait(
            client,
            `(() => {
              const main = document.querySelector('main[data-active-tab]');
              if (!main) return false;
              const text = (main.innerText || '').replace(/\\s+/g, ' ');
              return (
                !Boolean(${SAVE_HYDRATED_MARKER_EXPR}) &&
                /Start with your save file|\\.fm|Import|Squad View/i.test(text)
              );
            })()`,
            {
              timeout: 15000,
              interval: 150,
              label: 'onboarding empty state after offline reset reload',
            },
          ).catch(() => false),
        );
      }
    }

    const offlineResetBoundary = await hasErrorBoundary(client);
    check(
      'offline Clear Saved Data fallback wipes all 30 registered localStorage keys and IndexedDB',
      Boolean(
        seededKeysCount === 30 &&
        modalOpenedOnline &&
        offlineClearedState &&
        offlineOnboardingVisible &&
        offlineClearRemainingKeysList.length === 0 &&
        offlineIdbCount === 0 &&
        !offlineResetBoundary,
      ),
      offlineResetBoundary
        ? 'AppErrorBoundary rendered'
        : `seededKeys=${seededKeysCount}, modalOpen=${modalOpenedOnline}(${modalOpenRes?.step}), clearedOffline=${offlineClearedState}, onboarding=${offlineOnboardingVisible}, remainingKeys=${offlineClearRemainingKeysList.length > 0 ? offlineClearRemainingKeysList.join(',') : '0'}, idbCount=${offlineIdbCount}`,
    );

    // -------------------------------------------------------------------------
    // 3. Real pagehide unload persistence (< 180ms autosave debounce window)
    // -------------------------------------------------------------------------
    await seedAndReload(client, seedJson, 'fresh Arsenal seed before pagehide unload test');

    const onTacticsForUnload = await selectTabDeterministic(client, 'Tactics');

    const unloadSelectReady =
      onTacticsForUnload &&
      Boolean(
        await client
          .waitFor(
            `Boolean(document.querySelector('select[aria-label="Formation preset shape"]'))`,
            { timeout: 15000, interval: 150, label: 'Formation preset shape select on Tactics' },
          )
          .catch(() => false),
      );

    let unloadTargetShape = null;
    let unloadBeforePagehideLocal = null;
    let unloadAfterPagehideLocal = null;
    let unloadTriggered = false;
    if (unloadSelectReady) {
      // Pick a real formation preset option distinct from the current value, wait 50ms
      // (confirming the 180ms debounce timer has NOT written yet), dispatch a real
      // `PageTransitionEvent('pagehide')`, verify immediate flush before 180ms, and
      // reload to confirm full hydration persistence.
      const unloadRes = await client.evaluate(`(async () => {
        const select = document.querySelector('select[aria-label="Formation preset shape"]');
        if (!select) return null;
        const current = select.value;
        const alt = [...select.options].find((o) => o.value && o.value !== current)?.value || null;
        if (!alt) return null;
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
        if (!setter) return null;
        setter.call(select, alt);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 50));
        const beforeLocal = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null')?.activeShape || null;
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
        await new Promise((r) => setTimeout(r, 60));
        const afterLocal = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null')?.activeShape || null;
        return { alt, current, beforeLocal, afterLocal };
      })()`);
      unloadTargetShape = unloadRes?.alt || null;
      unloadBeforePagehideLocal = unloadRes?.beforeLocal || null;
      unloadAfterPagehideLocal = unloadRes?.afterLocal || null;
      unloadTriggered = Boolean(
        unloadTargetShape &&
        unloadBeforePagehideLocal !== unloadTargetShape &&
        unloadAfterPagehideLocal === unloadTargetShape,
      );
    }

    let unloadPersistedShape = null;
    if (unloadTriggered) {
      await reloadAndWaitHydrated(client, 'reload after pagehide unload flush');

      // Re-open Tactics and verify the UI select also hydrated with the new formation
      const onTacticsAfterUnload = await selectTabDeterministic(client, 'Tactics');
      if (onTacticsAfterUnload) {
        await client
          .waitFor(
            `Boolean(document.querySelector('select[aria-label="Formation preset shape"]'))`,
            { timeout: 12000, interval: 150, label: 'Formation select after pagehide reload' },
          )
          .catch(() => false);
      }

      const idbState = await readIdbHubStateCountAndShape(client);
      const uiAndLocal = await client.evaluate(`(() => {
        const uiShape =
          document.querySelector('select[aria-label="Formation preset shape"]')?.value || null;
        let localShape = null;
        try {
          localShape = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null')?.activeShape || null;
        } catch {}
        return { uiShape, localShape };
      })()`);
      unloadPersistedShape = {
        uiShape: uiAndLocal?.uiShape || null,
        localShape: uiAndLocal?.localShape || null,
        idbShape: idbState?.activeShape || null,
      };
    }

    const unloadBoundary = await hasErrorBoundary(client);
    check(
      'real pagehide unload flush persists formation change before 180ms debounce expires',
      Boolean(
        unloadTriggered &&
        unloadPersistedShape?.localShape === unloadTargetShape &&
        unloadPersistedShape?.idbShape === unloadTargetShape &&
        unloadPersistedShape?.uiShape === unloadTargetShape &&
        !unloadBoundary,
      ),
      unloadBoundary
        ? 'AppErrorBoundary rendered'
        : `triggered=${unloadTriggered}, target=${unloadTargetShape}, beforePh=${unloadBeforePagehideLocal}, afterPh=${unloadAfterPagehideLocal}, ui=${unloadPersistedShape?.uiShape}, local=${unloadPersistedShape?.localShape}, idb=${unloadPersistedShape?.idbShape}`,
    );

    // -------------------------------------------------------------------------
    // 4. IndexedDB QuotaExceededError cache eviction retry
    // -------------------------------------------------------------------------
    await seedAndReload(client, seedJson, 'fresh Arsenal seed before IDB quota eviction retry');

    // Seed two older cached saves into `fm27_command_hub_save_cache_v1` (`parsed_saves`)
    const seededOldCaches = Boolean(
      await client.evaluate(`(async () => {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)}, ${SAVE_CACHE_DB_VERSION});
          req.onupgradeneeded = ${SAVE_CACHE_ONUPGRADENEEDED_EXPR};
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        await new Promise((resolve, reject) => {
          const tx = db.transaction(['parsed_saves'], 'readwrite');
          const store = tx.objectStore('parsed_saves');
          store.clear();
          store.put(
            { key: 'old-cache-1', cachedAt: '2026-09-01T00:00:00.000Z', payload: { clubName: 'Old Save 1' } },
            'old-cache-1',
          );
          store.put(
            { key: 'old-cache-2', cachedAt: '2026-10-01T00:00:00.000Z', payload: { clubName: 'Old Save 2' } },
            'old-cache-2',
          );
          tx.oncomplete = () => resolve(true);
          tx.onerror = tx.onabort = () => reject(tx.error);
        });
        db.close();
        return true;
      })()`),
    );

    const onTacticsForQuota = await selectTabDeterministic(client, 'Tactics');

    const quotaSelectReady =
      seededOldCaches &&
      onTacticsForQuota &&
      Boolean(
        await client
          .waitFor(
            `Boolean(document.querySelector('select[aria-label="Formation preset shape"]'))`,
            {
              timeout: 15000,
              interval: 150,
              label: 'Formation preset shape select for quota retry',
            },
          )
          .catch(() => false),
      );

    let quotaTargetShape = null;
    let quotaFaultInstalled = false;
    if (quotaSelectReady) {
      // Install a one-shot QuotaExceededError on the first readwrite transaction against
      // `fm27_command_hub_idb`, then trigger a real formation edit so `fmStorage.ts` catches
      // `QuotaExceededError`, evicts `parsed_saves`, and retries cleanly.
      const picked = await client.evaluate(`(() => {
        const select = document.querySelector('select[aria-label="Formation preset shape"]');
        if (!select) return null;
        const current = select.value;
        const alt = [...select.options].find((o) => o.value && o.value !== current)?.value || null;
        if (!alt) return null;

        const origTx = IDBDatabase.prototype.transaction;
        window.__e2eQuotaFaultCount = 0;
        IDBDatabase.prototype.transaction = function (storeNames, mode, ...rest) {
          if (
            this.name === 'fm27_command_hub_idb' &&
            mode === 'readwrite' &&
            window.__e2eQuotaFaultCount === 0
          ) {
            window.__e2eQuotaFaultCount += 1;
            IDBDatabase.prototype.transaction = origTx;
            throw new DOMException('Simulated quota exceeded', 'QuotaExceededError');
          }
          return origTx.call(this, storeNames, mode, ...rest);
        };

        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
        if (!setter) {
          IDBDatabase.prototype.transaction = origTx;
          return null;
        }
        setter.call(select, alt);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return alt;
      })()`);
      quotaTargetShape = picked || null;
      quotaFaultInstalled = Boolean(quotaTargetShape);
    }

    let quotaRetryOutcome = null;
    if (quotaFaultInstalled) {
      const retrySettled = Boolean(
        await client
          .waitFor(
            `(() => {
              return window.__e2eQuotaFaultCount === 1;
            })()`,
            {
              timeout: 10000,
              interval: 100,
              label: 'QuotaExceededError fault intercepted on hub_state transaction',
            },
          )
          .catch(() => false),
      );

      if (retrySettled) {
        await client
          .waitFor(
            `(async () => {
              const idb = await new Promise((resolve) => {
                const req = indexedDB.open('fm27_command_hub_idb');
                req.onerror = () => resolve(null);
                req.onsuccess = () => {
                  const db = req.result;
                  const tx = db.transaction('hub_state', 'readonly');
                  const getReq = tx.objectStore('hub_state').get(${JSON.stringify(STATE_KEY)});
                  tx.oncomplete = () => {
                    db.close();
                    resolve(getReq.result?.activeShape || null);
                  };
                  tx.onerror = tx.onabort = () => {
                    db.close();
                    resolve(null);
                  };
                };
              });
              return idb === ${JSON.stringify(quotaTargetShape)};
            })()`,
            { timeout: 12000, interval: 150, label: 'IDB retry write committed new formation' },
          )
          .catch(() => false);

        const cacheCountAfter = await client.evaluate(`(async () => {
          const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)}, ${SAVE_CACHE_DB_VERSION});
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          const count = await new Promise((resolve, reject) => {
            const tx = db.transaction(['parsed_saves'], 'readonly');
            const req = tx.objectStore('parsed_saves').count();
            tx.oncomplete = () => resolve(req.result || 0);
            tx.onerror = tx.onabort = () => reject(tx.error);
          });
          db.close();
          return count;
        })()`);

        const idbAfterRetry = await readIdbHubStateCountAndShape(client);
        const faultCount = await client.evaluate(`Number(window.__e2eQuotaFaultCount || 0)`);

        await reloadAndWaitHydrated(client, 'reload after IDB quota eviction retry');
        const idbAfterReload = await readIdbHubStateCountAndShape(client);

        quotaRetryOutcome = {
          faultCount,
          cacheCountAfter,
          idbShapeAfterRetry: idbAfterRetry?.activeShape || null,
          idbShapeAfterReload: idbAfterReload?.activeShape || null,
        };
      }
    }

    const quotaBoundary = await hasErrorBoundary(client);
    check(
      'IndexedDB QuotaExceededError evicts cached saves and completes campaign write on retry',
      Boolean(
        quotaFaultInstalled &&
        quotaRetryOutcome?.faultCount === 1 &&
        quotaRetryOutcome?.cacheCountAfter === 0 &&
        quotaRetryOutcome?.idbShapeAfterRetry === quotaTargetShape &&
        quotaRetryOutcome?.idbShapeAfterReload === quotaTargetShape &&
        !quotaBoundary,
      ),
      quotaBoundary
        ? 'AppErrorBoundary rendered'
        : `target=${quotaTargetShape}, faults=${quotaRetryOutcome?.faultCount}, cachedLeft=${quotaRetryOutcome?.cacheCountAfter}, retryShape=${quotaRetryOutcome?.idbShapeAfterRetry}, reloadShape=${quotaRetryOutcome?.idbShapeAfterReload}`,
    );
  } finally {
    await restoreDefaultNetworkEmulation(client);
    await clearSaveCacheDb(client);
    await resetBrowserState(client, args.url);
    await seedAndReload(
      client,
      seedJson,
      'restore clean Arsenal baseline after crash/offline/unload/quota recovery scenario',
    );
  }
}
