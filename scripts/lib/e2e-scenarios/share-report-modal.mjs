/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: ShareReportModal generation, per-report loading/error
 * guards, injected-failure retry recovery (R499), and opening the generated
 * `?share=` link in `SharedReportView` (R585).
 */

import { withExpectedErrors, withFetchStub } from '../browser.mjs';
import { applyProfileEmulation, hasErrorBoundary, seedAndReload } from './helpers.mjs';

async function openShareReportModal(client, profileName) {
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
          label: 'desktop overflow menu for ShareReportModal',
        })
        .catch(() => false),
    );
    if (!menuReady) return false;

    const clicked = Boolean(
      await client.evaluate(`(() => {
        const menu = document.getElementById('desktop-header-overflow-menu');
        if (!menu) return false;
        const btn = [...menu.querySelectorAll('button[role="menuitem"]')].find((b) =>
          /Share/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!clicked) return false;
  } else {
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
          label: 'mobile More sheet for ShareReportModal',
        })
        .catch(() => false),
    );
    if (!sheetReady) return false;

    const clicked = Boolean(
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        if (!sheet) return false;
        const btn = [...sheet.querySelectorAll('button')].find((b) =>
          /Share\\s*&\\s*Export|Share/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!clicked) return false;
  }

  return Boolean(
    await client
      .waitFor(
        `Boolean(document.querySelector('section[aria-label="Choose a report"]') && document.querySelector('section[aria-label="Export actions"]'))`,
        { timeout: 12000, interval: 150, label: 'ShareReportModal mounted' },
      )
      .catch(() => false),
  );
}

async function selectReportKind(client, labelRegexSource) {
  return Boolean(
    await client.evaluate(`(() => {
      const group = document.querySelector('[aria-label="Report to export"]');
      if (!group) return false;
      const re = new RegExp(${JSON.stringify(labelRegexSource)}, 'i');
      const btn = [...group.querySelectorAll('button')].find((b) =>
        re.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
}

export async function runShareReportModalScenario({ client, profile, seedJson, check }) {
  let shareTab = null;
  try {
    // Fresh reload guarantees lazy report chunks (e.g. shortlistShareBuilder) are not preloaded.
    await seedAndReload(client, seedJson, 'fresh Arsenal seed before ShareReportModal scenario');
    const modalOpened = await openShareReportModal(client, profile.name);

    let failureGuardOk = false;
    let retryRecoveredOk = false;
    let generatedShareUrl = '';
    let openedShareLinkOk = false;

    if (modalOpened) {
      // 1. Inject failure on `shortlistShareBuilder` dynamic chunk and switch to Shortlist report.
      await withExpectedErrors(
        client,
        {
          http: /shortlistShareBuilder/i,
          console: /shortlistShareBuilder|Failed to fetch dynamically imported module/i,
        },
        async () => {
          await withFetchStub(
            client,
            {
              urlPattern: '*shortlistShareBuilder*',
              failReason: 'Failed',
            },
            async () => {
              const switchedToShortlist = await selectReportKind(client, '^Shortlist$');
              if (!switchedToShortlist) return;
              failureGuardOk = Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const actions = document.querySelector('section[aria-label="Export actions"]');
                      if (!actions) return false;
                      const alert = actions.querySelector('[role="alert"]');
                      const retryBtn = [...actions.querySelectorAll('button')].find(
                        (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Retry',
                      );
                      const csvBtn = [...actions.querySelectorAll('button')].find((b) =>
                        /Download Shortlist CSV/i.test(b.textContent || ''),
                      );
                      return Boolean(
                        alert &&
                          /Could not load Shortlist report data/i.test(alert.textContent || '') &&
                          retryBtn &&
                          csvBtn &&
                          csvBtn.disabled,
                      );
                    })()`,
                    {
                      timeout: 12000,
                      interval: 150,
                      label: 'ShareReportModal Shortlist dependency error & disabled export guard',
                    },
                  )
                  .catch(() => false),
              );
            },
          );
        },
      );

      // 2. Stub removed: click Retry and verify Shortlist report recovers and enables exports.
      if (failureGuardOk) {
        const clickedRetry = Boolean(
          await client.evaluate(`(() => {
            const actions = document.querySelector('section[aria-label="Export actions"]');
            if (!actions) return false;
            const retryBtn = [...actions.querySelectorAll('button')].find(
              (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Retry',
            );
            if (!retryBtn) return false;
            retryBtn.click();
            return true;
          })()`),
        );
        if (clickedRetry) {
          retryRecoveredOk = Boolean(
            await client
              .waitFor(
                `(() => {
                  const actions = document.querySelector('section[aria-label="Export actions"]');
                  if (!actions) return false;
                  const alert = actions.querySelector('[role="alert"]');
                  const csvBtn = [...actions.querySelectorAll('button')].find((b) =>
                    /Download Shortlist CSV/i.test(b.textContent || ''),
                  );
                  return !alert && Boolean(csvBtn && !csvBtn.disabled);
                })()`,
                {
                  timeout: 15000,
                  interval: 150,
                  label: 'ShareReportModal Shortlist retry recovery',
                },
              )
              .catch(() => false),
          );
        }
      }

      // 3. Switch to Squad report (club summary link) and generate a `?share=` link.
      if (retryRecoveredOk) {
        const switchedToSquad = await selectReportKind(client, '^Squad$');
        if (switchedToSquad) {
          const shareLinkReady = Boolean(
            await client
              .waitFor(
                `(() => {
                  const actions = document.querySelector('section[aria-label="Export actions"]');
                  if (!actions) return false;
                  const shareBtn = [...actions.querySelectorAll('button')].find((b) =>
                    /Share club summary link|Share .* link|Copy.*Link/i.test(b.textContent || ''),
                  );
                  return Boolean(shareBtn && !shareBtn.disabled);
                })()`,
                {
                  timeout: 12000,
                  interval: 150,
                  label: 'ShareReportModal share link button enabled',
                },
              )
              .catch(() => false),
          );
          if (shareLinkReady) {
            await client.evaluate(`(() => {
              const actions = document.querySelector('section[aria-label="Export actions"]');
              const shareBtn = actions
                ? [...actions.querySelectorAll('button')].find((b) =>
                    /Share club summary link|Share .* link|Copy.*Link/i.test(b.textContent || ''),
                  )
                : null;
              if (shareBtn) shareBtn.click();
            })()`);

            const urlPopulated = Boolean(
              await client
                .waitFor(
                  `(() => {
                    const input = document.getElementById('share-link-url');
                    return Boolean(input && typeof input.value === 'string' && input.value.includes('?share='));
                  })()`,
                  {
                    timeout: 10000,
                    interval: 150,
                    label: 'ShareReportModal #share-link-url populated',
                  },
                )
                .catch(() => false),
            );
            if (urlPopulated) {
              generatedShareUrl = String(
                (await client.evaluate(`document.getElementById('share-link-url')?.value || ''`)) ||
                  '',
              );
            }
          }
        }
      }

      // 4. Open the generated `?share=` link in a new tab and verify SharedReportView renders.
      if (generatedShareUrl.includes('?share=')) {
        shareTab = await client.openTab('about:blank');
        await shareTab.send('Page.enable');
        await shareTab.send('Runtime.enable');
        await shareTab.send('Network.enable');
        await shareTab.send('DOM.enable');
        await applyProfileEmulation(shareTab, profile);
        await shareTab.navigate(generatedShareUrl, 0);

        const rendered = Boolean(
          await shareTab
            .waitFor(
              `(() => {
                const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
                return /Shared report\\s*·\\s*read only/i.test(text) && text.includes('Arsenal');
              })()`,
              {
                timeout: 15000,
                interval: 150,
                label: 'generated ?share= link renders SharedReportView',
              },
            )
            .catch(() => false),
        );
        const shareTabBoundary = await hasErrorBoundary(shareTab);
        const shareTabClean =
          shareTab.consoleErrors.length === 0 && shareTab.httpErrors.length === 0;
        openedShareLinkOk = Boolean(rendered && !shareTabBoundary && shareTabClean);
      }
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'ShareReportModal enforces loading guards, recovers via Retry after failure, and generates working ?share= link',
      Boolean(
        modalOpened &&
        failureGuardOk &&
        retryRecoveredOk &&
        generatedShareUrl.includes('?share=') &&
        openedShareLinkOk &&
        !boundary,
      ),
      `opened=${modalOpened}, failureGuard=${failureGuardOk}, retryRecovered=${retryRecoveredOk}, hasUrl=${generatedShareUrl.includes('?share=')}, openedLink=${openedShareLinkOk}`,
    );
  } finally {
    if (shareTab) {
      shareTab.close();
    }
    await seedAndReload(client, seedJson, 're-seed Arsenal after ShareReportModal scenario');
  }
}
