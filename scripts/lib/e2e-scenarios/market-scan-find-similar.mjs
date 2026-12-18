/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Multi-cohort market scan filtering and Find Similar
 * replacements drawer across seeded targets (R450/R451).
 */

import {
  hasErrorBoundary,
  openTransfersShortlistSubTab,
  selectTabDeterministic,
} from './helpers.mjs';

const MARKET_COHORTS = [
  { label: 'Expiring', expectedPlayer: 'Jonathan David', re: '^Expiring\\s*\\([1-9]\\d*\\)' },
  {
    label: 'Release Clauses',
    expectedPlayer: 'Jeremie Frimpong',
    re: '^Release Clauses\\s*\\([1-9]\\d*\\)',
  },
  {
    label: 'Surplus / League Pool',
    expectedPlayer: 'Exequiel Palacios',
    re: '^Surplus / League Pool\\s*\\([1-9]\\d*\\)',
  },
];

export async function runMarketScanAndFindSimilarScenario({ client, check }) {
  const shortlistOpened = await openTransfersShortlistSubTab(client);
  const cohortFailures = [];

  if (!shortlistOpened) {
    cohortFailures.push('could not open Transfers Shortlist');
  } else {
    for (const cohort of MARKET_COHORTS) {
      const clicked = Boolean(
        await client.evaluate(`(() => {
          const region = document.querySelector('[role="region"][aria-label="Shortlist switcher"]');
          if (!region) return false;
          const re = new RegExp(${JSON.stringify(cohort.re)}, 'i');
          const btn = [...region.querySelectorAll('button')].find((b) =>
            re.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );
      if (!clicked) {
        cohortFailures.push(`${cohort.label}: button missing or 0 count`);
        continue;
      }
      const rendered = Boolean(
        await client
          .waitFor(
            `(() => {
              const region = document.querySelector('[role="region"][aria-label="Shortlist switcher"]');
              const re = new RegExp(${JSON.stringify(cohort.re)}, 'i');
              const btn = region
                ? [...region.querySelectorAll('button')].find((b) =>
                    re.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  )
                : null;
              const pressed = btn?.getAttribute('aria-pressed') === 'true';
              const mainText = document.querySelector('main')?.innerText || '';
              return Boolean(pressed && mainText.includes(${JSON.stringify(cohort.expectedPlayer)}));
            })()`,
            { timeout: 10000, interval: 150, label: `market scan cohort ${cohort.label}` },
          )
          .catch(() => false),
      );
      if (!rendered) {
        cohortFailures.push(`${cohort.label}: ${cohort.expectedPlayer} not rendered`);
      }
    }
  }

  const cohortBoundary = await hasErrorBoundary(client);
  check(
    'multi-cohort market scan filters expiring, release_clause, and surplus_pool targets',
    cohortFailures.length === 0 && !cohortBoundary,
    cohortBoundary
      ? 'AppErrorBoundary rendered'
      : cohortFailures.length === 0
        ? 'Expiring, Release Clauses, Surplus / League Pool verified'
        : cohortFailures.join(' | '),
  );

  // Open Find Similar replacements drawer from Squad -> PlayerDetailModal
  const onSquad = await selectTabDeterministic(client, 'Squad');
  let drawerOpened = false;
  let candidateCount = 0;
  let filterToggled = false;
  let drawerClosed = false;

  if (onSquad) {
    await client
      .waitFor(
        `(() => {
          const scope = document.querySelector('main') || document;
          return /Bukayo Saka|William Saliba|Kai Havertz/i.test(scope.innerText || '');
        })()`,
        { timeout: 10000, interval: 150, label: 'Squad outfield rows ready for Find Similar' },
      )
      .catch(() => false);
    const clickedOutfield = Boolean(
      await client.evaluate(`(() => {
        const scope = document.querySelector('main') || document;
        const buttons = [...scope.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
        const target = buttons.find((b) => /Bukayo Saka|William Saliba|Kai Havertz/i.test(b.textContent || ''));
        if (target) {
          target.click();
          return true;
        }
        const rows = [...scope.querySelectorAll('tr, [role="button"]')].filter((el) => el.getClientRects().length > 0);
        const row = rows.find((el) => /Bukayo Saka|William Saliba|Kai Havertz/i.test(el.textContent || ''));
        if (row) {
          row.click();
          return true;
        }
        return false;
      })()`),
    );

    const modalReady =
      clickedOutfield &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const dialog = document.querySelector('[role="dialog"]');
              if (!dialog) return false;
              return [...dialog.querySelectorAll('button')].some(
                (b) => b.getClientRects().length > 0 && /Find Similar/i.test(b.textContent || ''),
              );
            })()`,
            { timeout: 10000, interval: 150, label: 'PlayerDetailModal Find Similar button' },
          )
          .catch(() => false),
      );

    if (modalReady) {
      await client.evaluate(`(() => {
        const dialog = document.querySelector('[role="dialog"]');
        const btn = dialog
          ? [...dialog.querySelectorAll('button')].find(
              (b) => b.getClientRects().length > 0 && /Find Similar/i.test(b.textContent || ''),
            )
          : null;
        if (btn) btn.click();
      })()`);

      drawerOpened = Boolean(
        await client
          .waitFor(
            `(() => {
              const drawer = document.querySelector('[data-testid="find-similar-drawer"]');
              if (!drawer) return false;
              return drawer.querySelectorAll('[data-testid^="similar-candidate-"]').length > 0;
            })()`,
            { timeout: 10000, interval: 150, label: 'FindSimilarReplacementsDrawer candidates' },
          )
          .catch(() => false),
      );

      if (drawerOpened) {
        candidateCount = Number(
          await client.evaluate(
            `document.querySelectorAll('[data-testid="find-similar-drawer"] [data-testid^="similar-candidate-"]').length`,
          ),
        );

        // Toggle Budget-Ready and back to All Candidates
        await client.evaluate(`(() => {
          const drawer = document.querySelector('[data-testid="find-similar-drawer"]');
          const btn = drawer
            ? [...drawer.querySelectorAll('button')].find((b) => /Budget-Ready/i.test(b.textContent || ''))
            : null;
          if (btn) btn.click();
        })()`);
        const budgetPressed = Boolean(
          await client
            .waitFor(
              `(() => {
                const drawer = document.querySelector('[data-testid="find-similar-drawer"]');
                const btn = drawer
                  ? [...drawer.querySelectorAll('button')].find((b) => /Budget-Ready/i.test(b.textContent || ''))
                  : null;
                return btn?.getAttribute('aria-pressed') === 'true';
              })()`,
              { timeout: 5000, interval: 100, label: 'Find Similar Budget-Ready filter active' },
            )
            .catch(() => false),
        );

        await client.evaluate(`(() => {
          const drawer = document.querySelector('[data-testid="find-similar-drawer"]');
          const btn = drawer
            ? [...drawer.querySelectorAll('button')].find((b) => /All Candidates/i.test(b.textContent || ''))
            : null;
          if (btn) btn.click();
        })()`);
        const allPressed = Boolean(
          await client
            .waitFor(
              `(() => {
                const drawer = document.querySelector('[data-testid="find-similar-drawer"]');
                const btn = drawer
                  ? [...drawer.querySelectorAll('button')].find((b) => /All Candidates/i.test(b.textContent || ''))
                  : null;
                return btn?.getAttribute('aria-pressed') === 'true';
              })()`,
              { timeout: 5000, interval: 100, label: 'Find Similar All Candidates filter active' },
            )
            .catch(() => false),
        );
        filterToggled = budgetPressed && allPressed;

        await client.pressEscape();
        drawerClosed = Boolean(
          await client
            .waitFor(`!document.querySelector('[data-testid="find-similar-drawer"]')`, {
              timeout: 8000,
              interval: 100,
              label: 'FindSimilarReplacementsDrawer closed on Escape',
            })
            .catch(() => false),
        );

        // Close underlying PlayerDetailModal if still open
        if (await client.evaluate(`Boolean(document.querySelector('[role="dialog"]'))`)) {
          await client.pressEscape();
          await client
            .waitFor(`!document.querySelector('[role="dialog"]')`, {
              timeout: 8000,
              interval: 100,
              label: 'PlayerDetailModal closed after Find Similar',
            })
            .catch(() => false);
        }
      }
    }
  }

  const drawerBoundary = await hasErrorBoundary(client);
  check(
    'Find Similar replacements drawer ranks seeded candidates, filters, and closes via Escape',
    Boolean(drawerOpened && candidateCount > 0 && filterToggled && drawerClosed && !drawerBoundary),
    drawerBoundary
      ? 'AppErrorBoundary rendered'
      : `opened=${drawerOpened}, candidates=${candidateCount}, filterToggled=${filterToggled}, closed=${drawerClosed}`,
  );
}
