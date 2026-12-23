/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: R601 ShortlistFilterDrawer passportFilter &
 * hideForeignU18 controls and R602 dismissed target persistence & restore/recheck.
 */

import {
  hasErrorBoundary,
  openTransfersShortlistSubTab,
  reloadAndWaitHydrated,
  seedAndReload,
  SEEDED_SHORTLIST_TARGET,
  selectSubTabDeterministic,
  selectTabDeterministic,
} from './helpers.mjs';

const FOREIGN_U18_TARGET = 'Estevao Willian';

async function openShortlistFilterDrawer(client) {
  const alreadyOpen = Boolean(
    await client.evaluate(
      `Boolean(document.querySelector('[role="group"][aria-label="Passport eligibility"]'))`,
    ),
  );
  if (alreadyOpen) return true;

  const clicked = Boolean(
    await client.evaluate(`(() => {
      const main = document.querySelector('main') || document;
      const btn = [...main.querySelectorAll('button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /^Filters(\\s*\\(\\d+\\))?$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
  if (!clicked) return false;

  return Boolean(
    await client
      .waitFor(
        `Boolean(document.querySelector('[role="group"][aria-label="Passport eligibility"]'))`,
        { timeout: 10000, interval: 150, label: 'ShortlistFilterDrawer opened' },
      )
      .catch(() => false),
  );
}

async function closeShortlistFilterDrawerIfModal(client) {
  await client.evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"][aria-labelledby$="-title"]');
    if (!dialog) return;
    const closeBtn = [...dialog.querySelectorAll('button')].find((b) =>
      /Close|Done|Apply/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
    );
    if (closeBtn) closeBtn.click();
  })()`);
  await client
    .waitFor(`!document.querySelector('[role="dialog"]')`, {
      timeout: 5000,
      interval: 100,
      label: 'ShortlistFilterDrawer modal closed',
    })
    .catch(() => false);
}

export async function runShortlistPassportRecheckScenario({ client, seedJson, check }) {
  try {
    await seedAndReload(client, seedJson, 'clean Arsenal seed before Shortlist Passport & Recheck');
    const shortlistOpened = await openTransfersShortlistSubTab(client);

    let drawerOpened = false;
    let u18VisibleInitially = false;
    let u18ToggleWorked = false;
    let passportFiltersWorked = false;
    let dismissedTarget = false;
    let persistedDismissedAfterReload = false;
    let restoredDismissedTarget = false;
    let clickedDismissDiag = false;
    let pickedReasonDiag = false;

    const CARD_NAMES_EXPR = `[...document.querySelectorAll('main article h3')].map((h) => (h.textContent || '').replace(/\\s+/g, ' ').trim())`;

    if (shortlistOpened) {
      // Ensure All/In-game shortlist shows Estevao Willian initially
      u18VisibleInitially = Boolean(
        await client
          .waitFor(`${CARD_NAMES_EXPR}.includes(${JSON.stringify(FOREIGN_U18_TARGET)})`, {
            timeout: 10000,
            interval: 150,
            label: 'Foreign U18 target card initially visible',
          })
          .catch(() => false),
      );

      drawerOpened = await openShortlistFilterDrawer(client);

      if (drawerOpened && u18VisibleInitially) {
        // 1. Toggle hideForeignU18 switch ON then OFF
        const toggledOn = Boolean(
          await client.evaluate(`(() => {
            const sw = [...document.querySelectorAll('button[role="switch"]')].find((b) =>
              /Hide Foreign U18/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            );
            if (!sw) return false;
            sw.click();
            return true;
          })()`),
        );
        const hiddenWhenOn =
          toggledOn &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const sw = [...document.querySelectorAll('button[role="switch"]')].find((b) =>
                    /Hide Foreign U18/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  );
                  const names = ${CARD_NAMES_EXPR};
                  return sw?.getAttribute('aria-checked') === 'true' && !names.includes(${JSON.stringify(FOREIGN_U18_TARGET)});
                })()`,
                { timeout: 8000, interval: 150, label: 'Foreign U18 target hidden when switch ON' },
              )
              .catch(() => false),
          );

        if (toggledOn) {
          await client.evaluate(`(() => {
            const sw = [...document.querySelectorAll('button[role="switch"]')].find((b) =>
              /Hide Foreign U18/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            );
            if (sw && sw.getAttribute('aria-checked') === 'true') sw.click();
          })()`);
          if (hiddenWhenOn) {
            u18ToggleWorked = Boolean(
              await client
                .waitFor(
                  `(() => {
                    const sw = [...document.querySelectorAll('button[role="switch"]')].find((b) =>
                      /Hide Foreign U18/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                    );
                    const names = ${CARD_NAMES_EXPR};
                    return sw?.getAttribute('aria-checked') === 'false' && names.includes(${JSON.stringify(FOREIGN_U18_TARGET)});
                  })()`,
                  {
                    timeout: 8000,
                    interval: 150,
                    label: 'Foreign U18 target restored when switch OFF',
                  },
                )
                .catch(() => false),
            );
          }
        }

        // 2. Test passportFilter controls (Non-EU -> EU / EEA -> All Passports)
        const clickPassport = async (label) =>
          Boolean(
            await client.evaluate(`(() => {
              const grp = document.querySelector('[role="group"][aria-label="Passport eligibility"]');
              const btn = grp
                ? [...grp.querySelectorAll('button')].find(
                    (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === ${JSON.stringify(label)},
                  )
                : null;
              if (!btn) return false;
              btn.click();
              return true;
            })()`),
          );

        const nonEuClicked = await clickPassport('Non-EU');
        const nonEuOk =
          nonEuClicked &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const grp = document.querySelector('[role="group"][aria-label="Passport eligibility"]');
                  const btn = grp
                    ? [...grp.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Non-EU')
                    : null;
                  const names = ${CARD_NAMES_EXPR};
                  return btn?.getAttribute('aria-pressed') === 'true' && names.includes(${JSON.stringify(FOREIGN_U18_TARGET)}) && !names.includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)});
                })()`,
                { timeout: 8000, interval: 150, label: 'Non-EU passport filter applied' },
              )
              .catch(() => false),
          );

        const euClicked = nonEuOk && (await clickPassport('EU / EEA'));
        const euOk =
          euClicked &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const grp = document.querySelector('[role="group"][aria-label="Passport eligibility"]');
                  const btn = grp
                    ? [...grp.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'EU / EEA')
                    : null;
                  const names = ${CARD_NAMES_EXPR};
                  return btn?.getAttribute('aria-pressed') === 'true' && names.includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)}) && !names.includes(${JSON.stringify(FOREIGN_U18_TARGET)});
                })()`,
                { timeout: 8000, interval: 150, label: 'EU / EEA passport filter applied' },
              )
              .catch(() => false),
          );

        const allClicked = await clickPassport('All Passports');
        passportFiltersWorked =
          euOk &&
          allClicked &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const grp = document.querySelector('[role="group"][aria-label="Passport eligibility"]');
                  const btn = grp
                    ? [...grp.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'All Passports')
                    : null;
                  return btn?.getAttribute('aria-pressed') === 'true';
                })()`,
                { timeout: 8000, interval: 150, label: 'All Passports filter reset' },
              )
              .catch(() => false),
          );

        await closeShortlistFilterDrawerIfModal(client);
      }

      // 3. R602 Dismiss target, verify persistence across reload, then reveal Hidden & restore
      const clickedDismiss = Boolean(
        await client.evaluate(`(() => {
          const btn = document.querySelector(
            'button[aria-label=${JSON.stringify(`Dismiss ${SEEDED_SHORTLIST_TARGET} from active shortlist`)}]',
          );
          if (!btn || btn.getClientRects().length === 0) return false;
          btn.click();
          return true;
        })()`),
      );
      clickedDismissDiag = clickedDismiss;

      if (clickedDismiss) {
        const pickedReason = Boolean(
          await client
            .waitFor(
              `(() => {
                const menu = document.querySelector('[aria-label=${JSON.stringify(`Dismiss reason for ${SEEDED_SHORTLIST_TARGET}`)}]');
                if (!menu) return false;
                const reasonBtn = menu.querySelector('button');
                if (!reasonBtn) return false;
                reasonBtn.click();
                return true;
              })()`,
              { timeout: 8000, interval: 150, label: 'Dismiss reason selected for Benjamin Sesko' },
            )
            .catch(() => false),
        );
        pickedReasonDiag = pickedReason;

        if (pickedReason) {
          dismissedTarget = Boolean(
            await client
              .waitFor(`!${CARD_NAMES_EXPR}.includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)})`, {
                timeout: 10000,
                interval: 150,
                label: 'Dismissed target removed from active shortlist',
              })
              .catch(() => false),
          );
        }
      }

      if (dismissedTarget) {
        await reloadAndWaitHydrated(client, 'Shortlist dismissed target reload hydration');
        const onTransfersAfterReload = await selectTabDeterministic(client, 'Transfers');
        const reopened =
          onTransfersAfterReload &&
          (await selectSubTabDeterministic(
            client,
            '^Shortlist',
            'Transfers Shortlist after reload',
          ));
        if (reopened) {
          persistedDismissedAfterReload = Boolean(
            await client
              .waitFor(
                `(() => {
                  const names = ${CARD_NAMES_EXPR};
                  return names.includes('Martin Zubimendi') && !names.includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)});
                })()`,
                {
                  timeout: 10000,
                  interval: 150,
                  label: 'Dismissed target remains hidden after reload',
                },
              )
              .catch(() => false),
          );

          if (persistedDismissedAfterReload) {
            // Reveal hidden/dismissed targets and restore Benjamin Sesko
            const toggledHidden = Boolean(
              await client.evaluate(`(() => {
                const main = document.querySelector('main') || document;
                const btn = [...main.querySelectorAll('button')].find(
                  (b) =>
                    b.getClientRects().length > 0 &&
                    /Hidden|Dismissed/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`),
            );
            if (toggledHidden) {
              const clickedRestore = Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const main = document.querySelector('main') || document;
                      if (!(main.innerText || '').includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)})) return false;
                      const cards = [...main.querySelectorAll('article')];
                      const seskoCard = cards.find((c) => (c.innerText || '').includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)}));
                      const restoreBtn = seskoCard
                        ? [...seskoCard.querySelectorAll('button')].find((b) =>
                            /Restore/i.test(b.textContent || ''),
                          )
                        : null;
                      if (!restoreBtn) return false;
                      restoreBtn.click();
                      return true;
                    })()`,
                    { timeout: 10000, interval: 150, label: 'Restore dismissed Benjamin Sesko' },
                  )
                  .catch(() => false),
              );
              if (clickedRestore) {
                restoredDismissedTarget = Boolean(
                  await client
                    .waitFor(
                      `Boolean(document.querySelector('button[aria-label=${JSON.stringify(`Dismiss ${SEEDED_SHORTLIST_TARGET} from active shortlist`)}]'))`,
                      {
                        timeout: 10000,
                        interval: 150,
                        label: 'Benjamin Sesko restored to active shortlist',
                      },
                    )
                    .catch(() => false),
                );
              }
            }
          }
        }
      }
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'R601 & R602 Shortlist enforces passportFilter, hideForeignU18, and dismissed target persistence & restore across reload',
      Boolean(
        shortlistOpened &&
        drawerOpened &&
        u18ToggleWorked &&
        passportFiltersWorked &&
        dismissedTarget &&
        persistedDismissedAfterReload &&
        restoredDismissedTarget &&
        !boundary,
      ),
      boundary
        ? 'AppErrorBoundary rendered'
        : `opened=${shortlistOpened}, drawer=${drawerOpened}, u18Init=${u18VisibleInitially}, u18=${u18ToggleWorked}, passport=${passportFiltersWorked}, clickDismiss=${clickedDismissDiag}, pickReason=${pickedReasonDiag}, dismissed=${dismissedTarget}, persisted=${persistedDismissedAfterReload}, restored=${restoredDismissedTarget}`,
    );
  } finally {
    await client
      .evaluate(
        `(() => {
        try {
          for (const k of Object.keys(localStorage)) {
            if (/agent_quote|shortlist_filter/i.test(k)) localStorage.removeItem(k);
          }
        } catch {}
      })()`,
      )
      .catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after Shortlist Passport & Recheck');
  }
}
