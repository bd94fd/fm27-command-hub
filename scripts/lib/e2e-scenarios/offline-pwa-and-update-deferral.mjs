/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Offline PWA shell/precaching, offline Analyst briefing
 * (R831), offline Fast Sync local-decode retry (R832), and busy-state PWA
 * update deferral (R828/R892).
 *
 * Runs with Service Worker and Cache Storage temporarily enabled via
 * `withServiceWorkerEnabled`, and guarantees full cleanup of SW registrations,
 * Cache Storage, online network emulation, and clean Arsenal seed in `finally`.
 */

import { withExpectedErrors, withFetchStub } from '../browser.mjs';
import {
  hasErrorBoundary,
  OFFLINE_NETWORK,
  ONLINE_NETWORK,
  reloadAndWaitHydrated,
  resetBrowserState,
  seedAndReload,
  selectSubTabDeterministic,
  selectTabDeterministic,
  withServiceWorkerEnabled,
} from './helpers.mjs';

const DECODE_TARGET_KEY = 'fm27_decode_target_v1';
const USAGE_SIGNALS_KEY = 'fm27_usage_signals_v1';
const VALID_FMF_HEADER = [0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04];

async function dispatchSyntheticFmFile(client, fileName, totalLength = 4096) {
  return Boolean(
    await client.evaluate(`(() => {
      const input =
        document.getElementById('header-quick-fm-upload') ||
        document.querySelector('input[type="file"][accept*=".fm"]');
      if (!input) return false;
      const buf = new Uint8Array(${totalLength});
      const hdr = ${JSON.stringify(VALID_FMF_HEADER)};
      for (let i = 0; i < hdr.length && i < buf.length; i++) buf[i] = hdr[i];
      const file = new File([buf], ${JSON.stringify(fileName)}, { type: 'application/octet-stream' });
      const dt = new DataTransfer();
      dt.items.add(file);
      Object.defineProperty(input, 'files', { value: dt.files, configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`),
  );
}

/**
 * Installs a scoped `window.Worker` override for `/fm-save-worker.js` URLs so
 * local-decode E2E checks remain deterministic even while the active Service
 * Worker serves precached `/fm-save-worker.js` directly from Cache Storage.
 */
async function withMockFmWorker(client, mode, fn) {
  await client.evaluate(`(() => {
    if (!window.__fm27OrigWorker) {
      window.__fm27OrigWorker = window.Worker;
    }
    const OrigWorker = window.__fm27OrigWorker;
    const mode = ${JSON.stringify(mode)};
    class MockFmSaveWorker {
      constructor(url, opts) {
        const href = String(url || '');
        if (!href.includes('fm-save-worker.js')) {
          return new OrigWorker(url, opts);
        }
        this._listeners = new Map();
        this._terminated = false;
      }
      addEventListener(type, listener) {
        if (!this._listeners.has(type)) this._listeners.set(type, new Set());
        this._listeners.get(type).add(listener);
      }
      removeEventListener(type, listener) {
        this._listeners.get(type)?.delete(listener);
      }
      _emit(data) {
        if (this._terminated) return;
        const evt = { data };
        if (typeof this.onmessage === 'function') this.onmessage(evt);
        const set = this._listeners.get('message');
        if (set) {
          for (const fn of [...set]) {
            try { fn(evt); } catch {}
          }
        }
      }
      postMessage(msg) {
        if (this._terminated || !msg) return;
        const requestId = msg.requestId;
        if (msg.type === 'warmup' || msg.type === 'warm') {
          setTimeout(() => this._emit({ type: 'warmed', requestId }), 10);
          return;
        }
        if (msg.type === 'parse_fm' || msg.type === 'parse') {
          if (mode === 'offline_fast_sync_retry') {
            if (msg.fastSync) {
              setTimeout(() => {
                this._emit({
                  type: 'stage',
                  stage: 'fast_sync_local',
                  step: 'R832-OFFLINE-FAST-SYNC-LOCAL-OK',
                  label: 'R832-OFFLINE-FAST-SYNC-LOCAL-OK',
                  progressPct: 40,
                  requestId,
                });
              }, 20);
              setTimeout(() => {
                this._emit({
                  type: 'error',
                  errorCode: 'parse_error',
                  message: 'R832-OFFLINE-FAST-SYNC-LOCAL-OK: local fast sync ran offline',
                  requestId,
                });
              }, 320);
            } else {
              setTimeout(() => {
                this._emit({
                  type: 'error',
                  errorCode: 'parse_error',
                  message: 'Synthetic local decode failure to surface Try Fast Sync',
                  requestId,
                });
              }, 30);
            }
            return;
          }
          if (mode === 'hold_busy') {
            setTimeout(() => {
              this._emit({
                type: 'stage',
                stage: 'reading_save',
                step: 'R828-BUSY-UPDATE-DEFERRAL',
                label: 'R828-BUSY-UPDATE-DEFERRAL',
                progressPct: 35,
                requestId,
              });
            }, 20);
          }
        }
      }
      terminate() {
        this._terminated = true;
        this._listeners.clear();
      }
    }
    window.Worker = MockFmSaveWorker;
    return true;
  })()`);

  try {
    return await fn();
  } finally {
    await client
      .evaluate(
        `(() => {
        if (window.__fm27OrigWorker) {
          window.Worker = window.__fm27OrigWorker;
          delete window.__fm27OrigWorker;
        }
        return true;
      })()`,
      )
      .catch(() => null);
  }
}

async function openAnalystSurface(client, profile) {
  const onHub = await selectTabDeterministic(client, 'Hub');
  if (!onHub) return false;
  if (profile.name === 'desktop') {
    await selectSubTabDeterministic(client, 'Analyst', 'Hub Analyst').catch(() => false);
  }
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const ta = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          return Boolean(ta && !ta.disabled && ta.getClientRects().length > 0);
        })()`,
        { timeout: 15000, interval: 150, label: 'Analyst textarea ready' },
      )
      .catch(() => false),
  );
}

async function readUpdateControlState(client, profileName) {
  if (profileName === 'desktop') {
    const opened = Boolean(
      await client.evaluate(`(() => {
        if (document.getElementById('desktop-header-overflow-menu')) return true;
        const trigger = document.querySelector('button[aria-label="More actions"]');
        if (!trigger || trigger.getClientRects().length === 0) return false;
        trigger.click();
        return true;
      })()`),
    );
    if (!opened) return { found: false, label: '', disabled: false };
    const menuReady = Boolean(
      await client
        .waitFor(`Boolean(document.getElementById('desktop-header-overflow-menu'))`, {
          timeout: 8000,
          interval: 100,
          label: 'desktop overflow menu for PWA update check',
        })
        .catch(() => false),
    );
    if (!menuReady) return { found: false, label: '', disabled: false };
    const state = await client.evaluate(`(() => {
      const menu = document.getElementById('desktop-header-overflow-menu');
      if (!menu) return { found: false, label: '', disabled: false };
      const btn = [...menu.querySelectorAll('button[role="menuitem"]')].find((b) =>
        /Update Waiting|Apply App Update/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return { found: false, label: '', disabled: false };
      return {
        found: true,
        label: (btn.textContent || '').replace(/\\s+/g, ' ').trim(),
        disabled: Boolean(btn.disabled),
      };
    })()`);
    await client
      .evaluate(
        `(() => {
        const trigger = document.querySelector('button[aria-label="More actions"]');
        if (document.getElementById('desktop-header-overflow-menu') && trigger) trigger.click();
        return true;
      })()`,
      )
      .catch(() => null);
    return state || { found: false, label: '', disabled: false };
  }

  // Mobile profile: inspect MobileMoreSheet
  const opened = Boolean(
    await client.evaluate(`(() => {
      if (document.getElementById('mobile-more-sheet')) return true;
      const btn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (!btn || btn.getClientRects().length === 0) return false;
      btn.click();
      return true;
    })()`),
  );
  if (!opened) return { found: false, label: '', disabled: false };
  const sheetReady = Boolean(
    await client
      .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
        timeout: 8000,
        interval: 100,
        label: 'mobile More sheet for PWA update check',
      })
      .catch(() => false),
  );
  if (!sheetReady) return { found: false, label: '', disabled: false };
  const state = await client.evaluate(`(() => {
    const sheet = document.getElementById('mobile-more-sheet');
    if (!sheet) return { found: false, label: '', disabled: false };
    const btn = [...sheet.querySelectorAll('button')].find((b) =>
      /Update Waiting|Apply App Update/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
    );
    if (!btn) return { found: false, label: '', disabled: false };
    return {
      found: true,
      label: (btn.textContent || '').replace(/\\s+/g, ' ').trim(),
      disabled: Boolean(btn.disabled),
    };
  })()`);
  await client
    .evaluate(
      `(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      if (!sheet) return true;
      const closeBtn = sheet.querySelector('button[aria-label="Close navigation menu"]');
      if (closeBtn) closeBtn.click();
      return true;
    })()`,
    )
    .catch(() => null);
  await client
    .waitFor(`!document.getElementById('mobile-more-sheet')`, {
      timeout: 5000,
      interval: 100,
      label: 'mobile More sheet closed',
    })
    .catch(() => false);
  return state || { found: false, label: '', disabled: false };
}

export async function runOfflinePwaAndUpdateDeferralScenario({
  client,
  profile,
  args,
  seedJson,
  check,
}) {
  try {
    await withServiceWorkerEnabled(client, async () => {
      // -----------------------------------------------------------------------
      // Part 1: Register and activate `/sw.js`, fill Workbox precache, and
      // confirm page control before going offline.
      // -----------------------------------------------------------------------
      await seedAndReload(client, seedJson, 'clean Arsenal seed before offline PWA scenario');
      await client.evaluate(
        `localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'off'); true;`,
      );
      await reloadAndWaitHydrated(client, 'reload with Service Worker enabled', {
        ignoreCache: false,
      });

      const swActive = Boolean(
        await client
          .waitFor(
            `(async () => {
              const reg = await navigator.serviceWorker?.getRegistration?.();
              return Boolean(reg?.active);
            })()`,
            { timeout: 20000, interval: 250, label: 'Service Worker active registration' },
          )
          .catch(() => false),
      );

      const precacheInfo = await client
        .waitFor(
          `(async () => {
            const name = (await caches?.keys?.() ?? []).find((n) => /precache/i.test(n));
            if (!name) return false;
            const count = (await (await caches.open(name)).keys()).length;
            return count >= 20 ? { name, count } : false;
          })()`,
          { timeout: 45000, interval: 500, label: 'Workbox precache entries populated' },
        )
        .catch(() => null);

      await reloadAndWaitHydrated(client, 'controlled reload after SW activation', {
        ignoreCache: false,
      });
      const swControlled = Boolean(
        await client.evaluate(`Boolean(navigator.serviceWorker?.controller)`),
      );

      check(
        'Service Worker activates, populates Workbox precache, and controls the page',
        Boolean(swActive && precacheInfo && swControlled),
        `active=${swActive}, precache=${precacheInfo?.count ?? 0}, controlled=${swControlled}`,
      );

      // -----------------------------------------------------------------------
      // Part 2: Offline reload from SW precache, offline banner + save age,
      // cached tab navigation, and R831 offline Analyst briefing.
      // -----------------------------------------------------------------------
      let offlineShellOk = false;
      let offlineBannerOk = false;
      let offlineTabsOk = false;
      let offlineAnalystOk = false;
      let offlineAnalystDetail = '';

      await withExpectedErrors(
        client,
        {
          console:
            /Failed to fetch|ERR_INTERNET_DISCONNECTED|NetworkError|ERR_FAILED|offline|TypeError/i,
          http: /.*/,
        },
        async () => {
          await client.send('Network.emulateNetworkConditions', OFFLINE_NETWORK);
          const isOffline = Boolean(
            await client
              .waitFor(`navigator.onLine === false`, {
                timeout: 10000,
                interval: 150,
                label: 'browser reports navigator.onLine === false',
              })
              .catch(() => false),
          );

          if (isOffline) {
            await reloadAndWaitHydrated(client, 'offline PWA reload from precache', {
              ignoreCache: false,
            });
            const shellInfo = await client.evaluate(`(() => {
              const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
              return {
                hasMain: Boolean(document.querySelector('main[data-active-tab]')),
                hasOfflineBanner: /Offline mode/i.test(text),
                hasFreshness: /last updated in game on/i.test(text),
              };
            })()`);
            offlineShellOk = Boolean(shellInfo?.hasMain);
            offlineBannerOk = Boolean(shellInfo?.hasOfflineBanner && shellInfo?.hasFreshness);

            // Navigate cached tabs offline
            const squadOk = await selectTabDeterministic(client, 'Squad');
            const tacticsOk = await selectTabDeterministic(client, 'Tactics');
            const transfersOk = await selectTabDeterministic(client, 'Transfers');
            const matchesOk = await selectTabDeterministic(client, 'Matches');
            const staffOk = await selectTabDeterministic(client, 'Staff');
            offlineTabsOk = Boolean(squadOk && tacticsOk && transfersOk && matchesOk && staffOk);

            // R831: Offline Analyst briefing with plain-English local answer
            const analystReady = await openAnalystSurface(client, profile);
            if (analystReady) {
              const sent = Boolean(
                await client.evaluate(`(() => {
                  const box = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
                  if (!box) return false;
                  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
                  if (setter) setter.call(box, 'What should I do about our wage bill?');
                  else box.value = 'What should I do about our wage bill?';
                  box.dispatchEvent(new Event('input', { bubbles: true }));
                  return true;
                })()`),
              );
              const clicked =
                sent &&
                Boolean(
                  await client
                    .waitFor(
                      `(() => {
                        const btn = document.querySelector('button[aria-label="Send message"]');
                        if (!btn || btn.disabled) return false;
                        btn.click();
                        return true;
                      })()`,
                      { timeout: 8000, interval: 100, label: 'Send offline Analyst prompt' },
                    )
                    .catch(() => false),
                );
              const answered =
                clicked &&
                Boolean(
                  await client
                    .waitFor(
                      `(() => {
                        const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                        const notices = [...document.querySelectorAll('[role="status"], [role="alert"]')]
                          .map((el) => (el.innerText || '').replace(/\\s+/g, ' '))
                          .join(' ');
                        const hasLocalReply =
                          /offline briefing|answered locally using your saved club data/i.test(mainText) ||
                          (/answered locally using your saved club data/i.test(notices) &&
                            /Immediate In-Game Actions|Grounded in/i.test(mainText));
                        const hasFetchJargon = /failed to fetch/i.test(notices);
                        return hasLocalReply && !hasFetchJargon;
                      })()`,
                      { timeout: 25000, interval: 250, label: 'offline Analyst briefing reply' },
                    )
                    .catch(() => false),
                );
              offlineAnalystOk = answered;
              offlineAnalystDetail = `ready=${analystReady}, sent=${sent}, clicked=${clicked}, answered=${answered}`;
            } else {
              offlineAnalystDetail = 'Analyst composer not ready offline';
            }

            // -----------------------------------------------------------------
            // Part 3: R832 offline Fast Sync retry forces local decoding and
            // avoids uploading to an unreachable server.
            // -----------------------------------------------------------------
            let fastSyncButtonShown = false;
            let fastSyncForcedLocal = false;
            let serverUploadAttempted = false;

            await withFetchStub(
              client,
              {
                patterns: [{ urlPattern: '*api/fm27/decode-save/init*' }],
                onRequest: async (_params, controls) => {
                  serverUploadAttempted = true;
                  await controls.fail('InternetDisconnected');
                },
              },
              async () => {
                await withMockFmWorker(client, 'offline_fast_sync_retry', async () => {
                  await client.evaluate(
                    `localStorage.setItem(${JSON.stringify(DECODE_TARGET_KEY)}, 'local'); true;`,
                  );
                  const dispatched = await dispatchSyntheticFmFile(client, 'r832_offline_retry.fm');
                  if (!dispatched) return;

                  fastSyncButtonShown = Boolean(
                    await client
                      .waitFor(
                        `(() => {
                          return [...document.querySelectorAll('main button')].some(
                            (b) => !b.disabled && b.getClientRects().length > 0 && /Try Fast Sync/i.test(b.textContent || ''),
                          );
                        })()`,
                        {
                          timeout: 15000,
                          interval: 150,
                          label: 'Try Fast Sync retry CTA visible offline',
                        },
                      )
                      .catch(() => false),
                  );

                  if (fastSyncButtonShown) {
                    // Switch stored target to 'server' right before clicking Try Fast Sync
                    // so we prove R832 explicitly forces local decoding while offline.
                    await client.evaluate(
                      `localStorage.setItem(${JSON.stringify(DECODE_TARGET_KEY)}, 'server'); true;`,
                    );
                    const clickedFastSync = Boolean(
                      await client.evaluate(`(() => {
                        const btn = [...document.querySelectorAll('main button')].find(
                          (b) => !b.disabled && b.getClientRects().length > 0 && /Try Fast Sync/i.test(b.textContent || ''),
                        );
                        if (!btn) return false;
                        btn.click();
                        return true;
                      })()`),
                    );
                    fastSyncForcedLocal =
                      clickedFastSync &&
                      Boolean(
                        await client
                          .waitFor(
                            `(() => {
                              const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
                              return /R832-OFFLINE-FAST-SYNC-LOCAL-OK/i.test(text) && localStorage.getItem(${JSON.stringify(DECODE_TARGET_KEY)}) === 'local';
                            })()`,
                            {
                              timeout: 15000,
                              interval: 150,
                              label: 'Offline Try Fast Sync forced local decode',
                            },
                          )
                          .catch(() => false),
                      );
                  }
                });
              },
            );

            const offlineBoundary = await hasErrorBoundary(client);
            check(
              'Offline PWA serves precached shell, offline banner with save age, cached tabs, and local Analyst briefing',
              Boolean(
                offlineShellOk &&
                offlineBannerOk &&
                offlineTabsOk &&
                offlineAnalystOk &&
                !offlineBoundary,
              ),
              offlineBoundary
                ? 'AppErrorBoundary rendered'
                : `shell=${offlineShellOk}, banner=${offlineBannerOk}, tabs=${offlineTabsOk}, analyst=${offlineAnalystOk} (${offlineAnalystDetail})`,
            );

            check(
              'Offline Fast Sync retry forces local decoding and avoids server upload',
              Boolean(
                fastSyncButtonShown &&
                fastSyncForcedLocal &&
                !serverUploadAttempted &&
                !offlineBoundary,
              ),
              offlineBoundary
                ? 'AppErrorBoundary rendered'
                : `cta=${fastSyncButtonShown}, forcedLocal=${fastSyncForcedLocal}, serverAttempted=${serverUploadAttempted}`,
            );
          } else {
            check(
              'Offline PWA serves precached shell, offline banner with save age, cached tabs, and local Analyst briefing',
              false,
              'navigator.onLine did not transition to false',
            );
            check(
              'Offline Fast Sync retry forces local decoding and avoids server upload',
              false,
              'navigator.onLine did not transition to false',
            );
          }

          await client.send('Network.emulateNetworkConditions', ONLINE_NETWORK);
        },
      );

      // -----------------------------------------------------------------------
      // Part 4: R828 busy-state PWA update deferral.
      // Hold `isPwaBusy` true via an in-flight `.fm` decode while a Service
      // Worker update arrives on a controlled page; verify `Update Waiting…`
      // is disabled while busy and enables as `Apply App Update` once idle.
      // -----------------------------------------------------------------------
      const backOnline = Boolean(
        await client
          .waitFor(`navigator.onLine === true`, {
            timeout: 10000,
            interval: 150,
            label: 'browser back online for update deferral check',
          })
          .catch(() => false),
      );

      let busyDeferredOk = false;
      let idleEnabledOk = false;
      let deferralDetail = '';

      if (backOnline) {
        await openAnalystSurface(client, profile);
        await client.evaluate(
          `localStorage.setItem(${JSON.stringify(DECODE_TARGET_KEY)}, 'local'); true;`,
        );

        await withMockFmWorker(client, 'hold_busy', async () => {
          // 1. Start in-flight local decode so `isPwaBusy` becomes true
          const dispatched = await dispatchSyntheticFmFile(client, 'r828_busy_deferral.fm');
          const decodeBusy =
            dispatched &&
            Boolean(
              await client
                .waitFor(
                  `/R828-BUSY-UPDATE-DEFERRAL/i.test((document.body?.innerText || '').replace(/\\s+/g, ' '))`,
                  {
                    timeout: 15000,
                    interval: 150,
                    label: 'in-flight decode holding isPwaBusy true',
                  },
                )
                .catch(() => false),
            );

          if (decodeBusy) {
            // 2. Signal an incoming Service Worker update on the controlled page
            // via `controllerchange`, exercising `usePwaLifecycle`'s prompt-reload
            // updateAvailable path while `isBusy` is true.
            await client.evaluate(`(() => {
              navigator.serviceWorker?.dispatchEvent?.(new Event('controllerchange'));
              return true;
            })()`);
            await new Promise((r) => setTimeout(r, 250));

            const busyState = await readUpdateControlState(client, profile.name);
            const bannerDeferredWhileBusy = Boolean(
              await client.evaluate(`(() => {
                const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
                return !/A new version of FM27 Command Hub is ready/i.test(text);
              })()`),
            );
            busyDeferredOk = Boolean(
              busyState.found &&
              /Update Waiting/i.test(busyState.label) &&
              busyState.disabled &&
              bannerDeferredWhileBusy,
            );

            // 3. Cancel active decode so `isPwaBusy` clears to false
            const cancelled = Boolean(
              await client.evaluate(`(() => {
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) => !b.disabled && b.getClientRects().length > 0 && /^Cancel$/i.test((b.textContent || '').trim()),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`),
            );
            const busyCleared =
              cancelled &&
              Boolean(
                await client
                  .waitFor(
                    `!(/R828-BUSY-UPDATE-DEFERRAL/i.test((document.body?.innerText || '').replace(/\\s+/g, ' ')))`,
                    { timeout: 10000, interval: 150, label: 'decode busy state cleared' },
                  )
                  .catch(() => false),
              );

            if (busyCleared) {
              await new Promise((r) => setTimeout(r, 200));
              const idleState = await readUpdateControlState(client, profile.name);
              idleEnabledOk = Boolean(
                idleState.found && /Apply App Update/i.test(idleState.label) && !idleState.disabled,
              );
              deferralDetail = `busy=${busyState.label}(disabled=${busyState.disabled}), bannerDeferred=${bannerDeferredWhileBusy}, idle=${idleState.label}(disabled=${idleState.disabled})`;
            } else {
              deferralDetail = `busy=${busyState.label}(disabled=${busyState.disabled}), cancelled=${cancelled}, busyCleared=${busyCleared}`;
            }
          } else {
            deferralDetail = `dispatched=${dispatched}, decodeBusy=${decodeBusy}`;
          }
        });
      } else {
        deferralDetail = 'browser did not return online';
      }

      const updateBoundary = await hasErrorBoundary(client);
      check(
        'Waiting PWA update defers as disabled Update Waiting… while busy and enables Apply App Update once idle',
        Boolean(busyDeferredOk && idleEnabledOk && !updateBoundary),
        updateBoundary ? 'AppErrorBoundary rendered' : deferralDetail,
      );
    });
  } finally {
    await resetBrowserState(client, args.url);
    await client
      .evaluate(`localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'off'); true;`)
      .catch(() => null);
    await seedAndReload(client, seedJson, 're-seed clean Arsenal after offline PWA scenario');
  }
}
