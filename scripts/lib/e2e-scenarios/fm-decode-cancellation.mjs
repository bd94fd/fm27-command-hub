/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Mid-flight `.fm` save decode cancellation (R827/R892).
 * Uses CDP `withFetchStub` and deterministic deferred promise barriers to hold
 * synthetic `.fm` decodes in flight while verifying:
 *   1. Entering Demo Mode cancels the active decode and discards late payloads.
 *   2. Triggering Clear All Data cancels the active decode and leaves onboarding clean.
 *   3. Clicking Cancel in `FmUploadProgressCard` runs `onRollbackInterimSave('cancel')`
 *      and restores the previous club state without `AppErrorBoundary`.
 */

import { SAVE_HYDRATED_MARKER_EXPR, withExpectedErrors, withFetchStub } from '../browser.mjs';
import {
  EXPECTED_CLUB,
  EXPECTED_PLAYERS,
  hasErrorBoundary,
  readHydratedSummary,
  reloadAndWaitHydrated,
  resetBrowserState,
  SEEDED_HYDRATED_EXPR,
  seedAndReload,
  STATE_KEY,
} from './helpers.mjs';

const DECODE_TARGET_KEY = 'fm27_decode_target_v1';
const USAGE_SIGNALS_KEY = 'fm27_usage_signals_v1';
const VALID_FMF_HEADER = [0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04];
const CLEAR_MODAL_SELECTOR = 'div[role="dialog"][aria-labelledby="clear-saved-data-dialog-title"]';

function createDeferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function dispatchSyntheticFmFile(
  client,
  fileName,
  headerBytes = VALID_FMF_HEADER,
  totalLength = 4096,
) {
  return Boolean(
    await client.evaluate(`(() => {
      const input =
        document.getElementById('header-quick-fm-upload') ||
        document.querySelector('input[type="file"][accept*=".fm"]');
      if (!input) return false;
      const buf = new Uint8Array(${totalLength});
      const hdr = ${JSON.stringify(headerBytes)};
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

async function confirmClearSavedDataModal(client, profileName) {
  const modalReady = Boolean(
    await client
      .waitFor(
        `(() => {
          const dialog = document.querySelector(${JSON.stringify(CLEAR_MODAL_SELECTOR)});
          if (!dialog) return false;
          return [...dialog.querySelectorAll('button')].some(
            (b) => !b.disabled && /^Clear Saved Data$/i.test((b.textContent || '').trim()),
          );
        })()`,
        { timeout: 8000, interval: 100, label: `${profileName} ClearSavedDataModal` },
      )
      .catch(() => false),
  );
  if (!modalReady) return false;

  return Boolean(
    await client.evaluate(`(() => {
      const dialog = document.querySelector(${JSON.stringify(CLEAR_MODAL_SELECTOR)});
      if (!dialog) return false;
      const btn = [...dialog.querySelectorAll('button')].find(
        (b) => !b.disabled && /^Clear Saved Data$/i.test((b.textContent || '').trim()),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
}

async function triggerClearAllData(client, profileName) {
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
    if (!openedMenu) return false;

    const menuReady = Boolean(
      await client
        .waitFor(`Boolean(document.getElementById('desktop-header-overflow-menu'))`, {
          timeout: 8000,
          interval: 100,
          label: 'desktop overflow menu for decode cancel clear',
        })
        .catch(() => false),
    );
    if (!menuReady) return false;

    const clickedClear = Boolean(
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
    if (!clickedClear) return false;
    return confirmClearSavedDataModal(client, 'desktop');
  }

  const openedSheet = Boolean(
    await client.evaluate(`(() => {
      if (document.getElementById('mobile-more-sheet')) return true;
      const btn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (!btn || btn.getClientRects().length === 0) return false;
      btn.click();
      return true;
    })()`),
  );
  if (!openedSheet) return false;

  const sheetReady = Boolean(
    await client
      .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
        timeout: 8000,
        interval: 100,
        label: 'mobile More sheet for decode cancel clear',
      })
      .catch(() => false),
  );
  if (!sheetReady) return false;

  const clickedClear = Boolean(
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
  if (!clickedClear) return false;
  return confirmClearSavedDataModal(client, 'mobile');
}

export async function runFmDecodeCancellationScenario({ client, profile, args, seedJson, check }) {
  try {
    // -------------------------------------------------------------------------
    // Part 1: Entering Demo Mode while a `.fm` decode is in flight cancels the
    // run, ignores late decode responses, and keeps Demo Mode + stored Arsenal clean.
    // -------------------------------------------------------------------------
    await seedAndReload(client, seedJson, 'clean Arsenal seed before FM decode cancellation');
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'off'); localStorage.setItem(${JSON.stringify(DECODE_TARGET_KEY)}, 'server'); true;`,
    );
    await reloadAndWaitHydrated(client, 'hydration with server decode target for Demo Mode cancel');

    const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
    await client.navigate(journeyUrl, 0);
    const journeyReady = Boolean(
      await client
        .waitFor(
          `(() => {
            if (new URLSearchParams(location.search).get('panel') !== 'journey') return false;
            if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
            return [...document.querySelectorAll('main button')].some(
              (b) => !b.disabled && b.getClientRects().length > 0 && /Try Sample Club/i.test(b.textContent || ''),
            );
          })()`,
          { timeout: 15000, interval: 150, label: 'Journey panel Try Sample Club ready' },
        )
        .catch(() => false),
    );

    let demoInitHeld = false;
    let demoEntered = false;
    let demoLateIgnored = false;
    let demoStoredArsenalIntact = false;

    if (journeyReady) {
      const demoBarrier = createDeferred();
      const demoIntercepted = createDeferred();

      await withExpectedErrors(
        client,
        {
          http: /\/api\/fm27\/decode-save\/init/,
          console: /Failed to fetch|AbortError|503/i,
        },
        async () => {
          await withFetchStub(
            client,
            {
              patterns: [
                { urlPattern: '*api/fm27/decode-status*' },
                { urlPattern: '*api/fm27/decode-save/init*' },
              ],
              onRequest: async (params, controls) => {
                const reqUrl = String(params?.request?.url || '');
                if (reqUrl.includes('/api/fm27/decode-status')) {
                  await controls.fulfillJson(
                    { serverDecodeAvailable: true, activeUploads: 0 },
                    200,
                  );
                  return;
                }
                if (reqUrl.includes('/api/fm27/decode-save/init')) {
                  demoInitHeld = true;
                  demoIntercepted.resolve(true);
                  await demoBarrier.promise;
                  await controls.fulfillJson(
                    { error: 'Late decode response after Demo Mode switch' },
                    503,
                  );
                  return;
                }
                await controls.continueRequest();
              },
            },
            async () => {
              const dispatched = await dispatchSyntheticFmFile(client, 'r827_demo_cancel.fm');
              if (!dispatched) {
                demoBarrier.resolve(true);
                return;
              }
              await Promise.race([
                demoIntercepted.promise,
                new Promise((r) => setTimeout(r, 12000)),
              ]);
              if (!demoInitHeld) {
                demoBarrier.resolve(true);
                return;
              }

              // Uploading via #header-quick-fm-upload switches Hub to Analyst; switch to
              // Journey (same AutoSyncWorkspace instance) so Try Sample Club is clickable
              // while the decode stays in flight.
              if (profile.name === 'desktop') {
                await client.evaluate(`(() => {
                  const tab = [...document.querySelectorAll('main [role="tab"]')].find(
                    (el) => el.getClientRects().length > 0 && /Journey/i.test(el.textContent || ''),
                  );
                  if (tab) tab.click();
                })()`);
              } else {
                await client.evaluate(`(() => {
                  if (document.getElementById('mobile-more-sheet')) return true;
                  const btn = document.querySelector('button[aria-label="Open navigation menu"]');
                  if (!btn || btn.getClientRects().length === 0) return false;
                  btn.click();
                  return true;
                })()`);
                await client
                  .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
                    timeout: 8000,
                    interval: 100,
                    label: 'mobile More sheet for Journey switch during decode cancel',
                  })
                  .catch(() => false);
                await client.evaluate(`(() => {
                  const sheet = document.getElementById('mobile-more-sheet');
                  if (!sheet) return false;
                  const btn = [
                    ...sheet.querySelectorAll('section[aria-label="Club sections"] button, button'),
                  ].find((b) => /^\\s*Journey\\s*$/i.test((b.textContent || '').replace(/\\s+/g, ' ')));
                  if (!btn) return false;
                  btn.click();
                  return true;
                })()`);
              }

              // Click Try Sample Club while decode-save/init is still in flight
              const clickedDemo = Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const btn = [...document.querySelectorAll('main button')].find(
                        (b) => !b.disabled && b.getClientRects().length > 0 && /Try Sample Club/i.test(b.textContent || ''),
                      );
                      if (!btn) return false;
                      btn.click();
                      return true;
                    })()`,
                    {
                      timeout: 10000,
                      interval: 150,
                      label: 'Try Sample Club clickable during in-flight decode',
                    },
                  )
                  .catch(() => false),
              );

              demoEntered =
                clickedDemo &&
                Boolean(
                  await client
                    .waitFor(
                      `(() => {
                        const banner = [...document.querySelectorAll('[data-demo-mode-banner]')].find(
                          (el) => el.getClientRects().length > 0,
                        );
                        return Boolean(banner && /Demo Mode/i.test(banner.innerText || ''));
                      })()`,
                      {
                        timeout: 15000,
                        interval: 150,
                        label: 'Demo Mode active during decode cancel',
                      },
                    )
                    .catch(() => false),
                );

              // Release the late response after Demo Mode is active
              demoBarrier.resolve(true);
              await new Promise((r) => setTimeout(r, 450));

              const postState = await client.evaluate(`(() => {
                const banner = [...document.querySelectorAll('[data-demo-mode-banner]')].find(
                  (el) => el.getClientRects().length > 0,
                );
                const bodyText = (document.body?.innerText || '').replace(/\\s+/g, ' ');
                const hasLateError = /Late decode response after Demo Mode switch/i.test(bodyText);
                let storedClub = null;
                try {
                  const raw = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null');
                  storedClub = raw?.clubName || raw?.hydratedFmSave?.clubName || null;
                } catch {}
                return {
                  stillDemo: Boolean(banner && /Demo Mode/i.test(banner.innerText || '')),
                  hasLateError,
                  storedClub,
                };
              })()`);
              demoLateIgnored = Boolean(postState?.stillDemo && !postState?.hasLateError);
              demoStoredArsenalIntact = postState?.storedClub === EXPECTED_CLUB;
            },
          );
        },
      );
    }

    const demoBoundary = await hasErrorBoundary(client);
    check(
      'Entering Demo Mode during in-flight .fm decode cancels run and ignores late response',
      Boolean(
        demoInitHeld && demoEntered && demoLateIgnored && demoStoredArsenalIntact && !demoBoundary,
      ),
      demoBoundary
        ? 'AppErrorBoundary rendered'
        : `held=${demoInitHeld}, demoEntered=${demoEntered}, lateIgnored=${demoLateIgnored}, arsenalIntact=${demoStoredArsenalIntact}`,
    );

    // -------------------------------------------------------------------------
    // Part 2: Triggering Clear All Data during an in-flight `.fm` decode cancels
    // the run and leaves onboarding empty state clean when the late response lands.
    // -------------------------------------------------------------------------
    await seedAndReload(client, seedJson, 'clean Arsenal seed before Clear All Data decode cancel');
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'off'); localStorage.setItem(${JSON.stringify(DECODE_TARGET_KEY)}, 'server'); true;`,
    );
    await reloadAndWaitHydrated(
      client,
      'hydration with server decode target for Clear All Data cancel',
    );

    let clearInitHeld = false;
    let clearConfirmed = false;
    let clearOnboardingClean = false;

    const clearBarrier = createDeferred();
    const clearIntercepted = createDeferred();

    await withExpectedErrors(
      client,
      {
        http: /\/api\/fm27\/decode-save\/init/,
        console: /Failed to fetch|AbortError|503/i,
      },
      async () => {
        await withFetchStub(
          client,
          {
            patterns: [
              { urlPattern: '*api/fm27/decode-status*' },
              { urlPattern: '*api/fm27/decode-save/init*' },
            ],
            onRequest: async (params, controls) => {
              const reqUrl = String(params?.request?.url || '');
              if (reqUrl.includes('/api/fm27/decode-status')) {
                await controls.fulfillJson({ serverDecodeAvailable: true, activeUploads: 0 }, 200);
                return;
              }
              if (reqUrl.includes('/api/fm27/decode-save/init')) {
                clearInitHeld = true;
                clearIntercepted.resolve(true);
                await clearBarrier.promise;
                await controls.fulfillJson(
                  { error: 'Late decode response after Clear All Data' },
                  503,
                );
                return;
              }
              await controls.continueRequest();
            },
          },
          async () => {
            const dispatched = await dispatchSyntheticFmFile(client, 'r827_clear_cancel.fm');
            if (!dispatched) {
              clearBarrier.resolve(true);
              return;
            }
            await Promise.race([
              clearIntercepted.promise,
              new Promise((r) => setTimeout(r, 12000)),
            ]);
            if (!clearInitHeld) {
              clearBarrier.resolve(true);
              return;
            }

            clearConfirmed = await triggerClearAllData(client, profile.name);
            const reachedOnboarding =
              clearConfirmed &&
              Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const main = document.querySelector('main[data-active-tab]');
                      if (!main) return false;
                      const text = (main.innerText || '').replace(/\\s+/g, ' ');
                      return !Boolean(${SAVE_HYDRATED_MARKER_EXPR}) && /Start with your save file|\\.fm|Import|Squad View/i.test(text);
                    })()`,
                    {
                      timeout: 15000,
                      interval: 150,
                      label: 'empty onboarding after Clear All Data',
                    },
                  )
                  .catch(() => false),
              );

            clearBarrier.resolve(true);
            await new Promise((r) => setTimeout(r, 450));

            const postClear = await client.evaluate(`(() => {
              const bodyText = (document.body?.innerText || '').replace(/\\s+/g, ' ');
              return {
                hydrated: Boolean(${SAVE_HYDRATED_MARKER_EXPR}),
                hasStoredState: localStorage.getItem(${JSON.stringify(STATE_KEY)}) !== null,
                hasLateError: /Late decode response after Clear All Data/i.test(bodyText),
              };
            })()`);
            clearOnboardingClean = Boolean(
              reachedOnboarding &&
              !postClear?.hydrated &&
              !postClear?.hasStoredState &&
              !postClear?.hasLateError,
            );
          },
        );
      },
    );

    const clearBoundary = await hasErrorBoundary(client);
    check(
      'Clear All Data during in-flight .fm decode cancels run and keeps onboarding clean',
      Boolean(clearInitHeld && clearConfirmed && clearOnboardingClean && !clearBoundary),
      clearBoundary
        ? 'AppErrorBoundary rendered'
        : `held=${clearInitHeld}, confirmed=${clearConfirmed}, clean=${clearOnboardingClean}`,
    );

    // -------------------------------------------------------------------------
    // Part 3: Manual Cancel control triggers `onRollbackInterimSave('cancel')`
    // and restores the previous club state without AppErrorBoundary.
    // -------------------------------------------------------------------------
    await seedAndReload(client, seedJson, 'clean Arsenal seed before manual decode cancel');
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'off'); localStorage.setItem(${JSON.stringify(DECODE_TARGET_KEY)}, 'local'); true;`,
    );
    await reloadAndWaitHydrated(client, 'hydration with local decode target for manual cancel');

    // Ensure the Hub workspace is visible so FmUploadProgressCard mounts on-screen
    const hubAnalystUrl = new URL('?tab=sync&panel=analyst', args.url).toString();
    await client.navigate(hubAnalystUrl, 0);
    await client
      .waitFor(`Boolean(${SEEDED_HYDRATED_EXPR})`, {
        timeout: 15000,
        interval: 150,
        label: 'Hub Analyst hydrated before manual decode cancel',
      })
      .catch(() => false);

    const stallingWorkerScript = `
      self.addEventListener('message', (event) => {
        const msg = event.data || {};
        const requestId = msg.requestId;
        if (msg.type === 'warm') {
          self.postMessage({ type: 'warmed', requestId });
          return;
        }
        if (msg.type === 'parse_fm' || msg.type === 'parse') {
          self.postMessage({
            type: 'stage',
            stage: 'reading_save',
            step: 'R827-MANUAL-CANCEL-IN-FLIGHT',
            label: 'R827-MANUAL-CANCEL-IN-FLIGHT',
            progressPct: 30,
            requestId,
          });
        }
      });
    `;

    let progressCardShown = false;
    let manualCancelClicked = false;
    let progressDismissed = false;
    let clubRestoredCleanly = false;

    await withFetchStub(
      client,
      {
        patterns: [{ urlPattern: '*fm-save-worker.js*' }],
        onRequest: async (params, controls) => {
          const reqUrl = String(params?.request?.url || '');
          if (reqUrl.includes('fm-save-worker.js')) {
            await controls.fulfill({
              status: 200,
              body: stallingWorkerScript,
              headers: [{ name: 'Content-Type', value: 'application/javascript' }],
            });
            return;
          }
          await controls.continueRequest();
        },
      },
      async () => {
        const dispatched = await dispatchSyntheticFmFile(client, 'r827_manual_cancel.fm');
        if (!dispatched) return;

        progressCardShown = Boolean(
          await client
            .waitFor(
              `(() => {
                const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
                const hasStage = /R827-MANUAL-CANCEL-IN-FLIGHT/i.test(text);
                const hasCancel = [...document.querySelectorAll('main button')].some(
                  (b) => !b.disabled && b.getClientRects().length > 0 && /^Cancel$/i.test((b.textContent || '').trim()),
                );
                return hasStage && hasCancel;
              })()`,
              { timeout: 15000, interval: 150, label: 'FmUploadProgressCard with Cancel button' },
            )
            .catch(() => false),
        );

        if (progressCardShown) {
          manualCancelClicked = Boolean(
            await client.evaluate(`(() => {
              const btn = [...document.querySelectorAll('main button')].find(
                (b) => !b.disabled && b.getClientRects().length > 0 && /^Cancel$/i.test((b.textContent || '').trim()),
              );
              if (!btn) return false;
              btn.click();
              return true;
            })()`),
          );

          progressDismissed =
            manualCancelClicked &&
            Boolean(
              await client
                .waitFor(
                  `!(/R827-MANUAL-CANCEL-IN-FLIGHT/i.test((document.body?.innerText || '').replace(/\\s+/g, ' ')))`,
                  {
                    timeout: 10000,
                    interval: 150,
                    label: 'FmUploadProgressCard dismissed on Cancel',
                  },
                )
                .catch(() => false),
            );
        }
      },
    );

    if (progressDismissed) {
      const summary = await readHydratedSummary(client);
      clubRestoredCleanly = Boolean(
        summary?.hasClubText &&
        summary?.stored?.clubName === EXPECTED_CLUB &&
        summary?.stored?.players === EXPECTED_PLAYERS,
      );
    }

    const manualBoundary = await hasErrorBoundary(client);
    check(
      'Manual Cancel during in-flight .fm decode rolls back cleanly and preserves previous club state',
      Boolean(
        progressCardShown &&
        manualCancelClicked &&
        progressDismissed &&
        clubRestoredCleanly &&
        !manualBoundary,
      ),
      manualBoundary
        ? 'AppErrorBoundary rendered'
        : `card=${progressCardShown}, clicked=${manualCancelClicked}, dismissed=${progressDismissed}, clubRestored=${clubRestoredCleanly}`,
    );
  } finally {
    await resetBrowserState(client, args.url);
    await client
      .evaluate(`localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'off'); true;`)
      .catch(() => null);
    await seedAndReload(
      client,
      seedJson,
      're-seed clean Arsenal after FM decode cancellation scenario',
    );
  }
}
