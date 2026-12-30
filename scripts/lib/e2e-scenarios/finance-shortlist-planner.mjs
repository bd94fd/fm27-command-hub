/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R764-R766):
 *  - R764: Post-Deal Transfer & Wage Budget 3-stage ledger and commitments table
 *    in HubFinancesPanel (`agreedIncomingDeals` + `activeTransferOffers`)
 *  - R765: Loan Realism filter in ShortlistFilterDrawer narrowing shortlist targets
 *    across Realistic, Realistic + Stretch, Hide Unavailable, and All states
 *  - R766: WindowTransferPlannerPanel plan expansion, Send plan to Finance Sandbox
 *    export (`window-plan-export-btn`), live confirmation (`window-plan-export-status`),
 *    and exported moves visibility inside Hub Finances -> Finance Sandbox
 */

import {
  hasErrorBoundary,
  openTransfersShortlistSubTab,
  seedAndReload,
  SEEDED_HYDRATED_EXPR,
  selectSubTabDeterministic,
  selectTabDeterministic,
} from './helpers.mjs';

const TRANSFER_PLAN_KEY = 'fm27_command_hub_transfer_plan_v1';

async function openShortlistFilterDrawer(client) {
  const alreadyOpen = Boolean(
    await client.evaluate(`(() => {
      const sel = [...document.querySelectorAll('select[aria-label="Loan Realism"]')].find(
        (el) => el.getClientRects().length > 0,
      );
      return Boolean(sel);
    })()`),
  );
  if (alreadyOpen) return true;
  await client.evaluate(`(() => {
    const main = document.querySelector('main');
    if (!main) return false;
    const btn = [...main.querySelectorAll('button')].find((b) => {
      if (b.getClientRects().length === 0) return false;
      const t = (b.textContent || '').replace(/\\s+/g, ' ').trim();
      const aria = (b.getAttribute('aria-label') || '').trim();
      return /^Filters\\b/i.test(t) || /^Filters\\b/i.test(aria);
    });
    if (btn) btn.click();
    return Boolean(btn);
  })()`);
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const sel = [...document.querySelectorAll('select[aria-label="Loan Realism"]')].find(
            (el) => el.getClientRects().length > 0,
          );
          return Boolean(sel);
        })()`,
        {
          timeout: 10000,
          interval: 150,
          label: 'ShortlistFilterDrawer Loan Realism selector',
        },
      )
      .catch(() => false),
  );
}

async function setSelectValue(client, selector, value) {
  return Boolean(
    await client.evaluate(`(() => {
      const sel = [...document.querySelectorAll(${JSON.stringify(selector)})].find(
        (el) => el.getClientRects().length > 0,
      );
      if (!sel) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(sel, ${JSON.stringify(value)});
      else sel.value = ${JSON.stringify(value)};
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return sel.value === ${JSON.stringify(value)};
    })()`),
  );
}

async function countVisibleShortlistCards(client) {
  return Number(
    await client.evaluate(`(() => {
      const names = [
        'Benjamin Sesko',
        'Martin Zubimendi',
        'Estevao Willian',
        'Jonathan David',
        'Jeremie Frimpong',
        'Exequiel Palacios',
      ];
      const text = [...document.querySelectorAll('main article')]
        .filter(
          (el) =>
            el.getClientRects().length > 0 &&
            Boolean(el.querySelector('input[type="checkbox"][aria-label^="Select "]')),
        )
        .map((el) => el.textContent || '')
        .join(' ');
      return names.filter((n) => text.includes(n)).length;
    })()`),
  );
}

export async function runFinanceShortlistPlannerScenario({ client, args, seedJson, check }) {
  try {
    // -------------------------------------------------------------------------
    // R764: Post-Deal Transfer & Wage Budget ledger in HubFinancesPanel
    // -------------------------------------------------------------------------
    const financesUrl = new URL('?tab=sync&panel=finances', args.url).toString();
    await client.navigate(financesUrl, 0);
    await client
      .waitFor(`Boolean(${SEEDED_HYDRATED_EXPR})`, {
        timeout: 15000,
        interval: 200,
        label: 'Hub Finances hydrated for R764',
      })
      .catch(() => false);

    const stagesReady = Boolean(
      await client
        .waitFor(
          `(() => {
            const el = document.querySelector('[data-testid="post-deal-budget-ledger"]');
            if (!el || el.getClientRects().length === 0) return false;
            const text = (el.textContent || '').replace(/\\s+/g, ' ');
            return (
              /1\\.\\s*Monthly Record/i.test(text) &&
              /2\\.\\s*After Settled & Agreed/i.test(text) &&
              /3\\.\\s*If Pending Bids Complete/i.test(text)
            );
          })()`,
          {
            timeout: 15000,
            interval: 200,
            label: 'R764 post-deal-budget-ledger 3 stages visible',
          },
        )
        .catch(() => false),
    );

    if (stagesReady) {
      // Expand Active & Post-Cutoff Commitments disclosure if collapsed
      await client.evaluate(`(() => {
        const el = document.querySelector('[data-testid="post-deal-budget-ledger"]');
        const btn = el?.querySelector('button[aria-expanded="false"]');
        if (btn) btn.click();
        return Boolean(btn);
      })()`);
    }

    const dealsReady = Boolean(
      stagesReady &&
      (await client
        .waitFor(
          `(() => {
            const el = document.querySelector('[data-testid="post-deal-budget-ledger"]');
            if (!el) return false;
            const text = (el.textContent || '').replace(/\\s+/g, ' ');
            return (
              text.includes('Nico Williams') &&
              text.includes('Marc Guehi') &&
              text.includes('Oleksandr Zinchenko')
            );
          })()`,
          {
            timeout: 10000,
            interval: 150,
            label: 'R764 post-deal-budget-ledger commitments rows visible',
          },
        )
        .catch(() => false)),
    );

    const r764Boundary = await hasErrorBoundary(client);
    check(
      'R764 Post-Deal Transfer & Wage Budget ledger renders 3 stages with agreed deals and active offers',
      Boolean(stagesReady && dealsReady && !r764Boundary),
      r764Boundary ? 'AppErrorBoundary rendered' : `stages=${stagesReady}, deals=${dealsReady}`,
    );

    // -------------------------------------------------------------------------
    // R765: Loan Realism filter in ShortlistFilterDrawer
    // -------------------------------------------------------------------------
    const onShortlist = await openTransfersShortlistSubTab(client);
    let loanRealismOk = false;
    let loanRealismDetail = `onShortlist=${onShortlist}`;
    if (onShortlist) {
      // Default In-Game Shortlist (3) spans Realistic (Martin Zubimendi), Stretch (Estevao Willian),
      // and Unavailable (Benjamin Sesko).
      const baselineCount = await countVisibleShortlistCards(client);
      const drawerOpen = await openShortlistFilterDrawer(client);
      if (drawerOpen) {
        await setSelectValue(client, 'select[aria-label="Loan Realism"]', 'REALISTIC');
        const realisticOk = Boolean(
          await client
            .waitFor(
              `(() => {
                const text = [...document.querySelectorAll('main article')]
                  .filter(
                    (el) =>
                      el.getClientRects().length > 0 &&
                      Boolean(el.querySelector('input[type="checkbox"][aria-label^="Select "]')),
                  )
                  .map((el) => el.textContent || '')
                  .join(' ');
                return (
                  text.includes('Martin Zubimendi') &&
                  !text.includes('Benjamin Sesko') &&
                  !text.includes('Estevao Willian')
                );
              })()`,
              { timeout: 8000, interval: 150, label: 'R765 Loan Realism REALISTIC narrowing' },
            )
            .catch(() => false),
        );
        const realisticCount = await countVisibleShortlistCards(client);

        await setSelectValue(client, 'select[aria-label="Loan Realism"]', 'REALISTIC_OR_STRETCH');
        const stretchOk = Boolean(
          await client
            .waitFor(
              `(() => {
                const text = [...document.querySelectorAll('main article')]
                  .filter(
                    (el) =>
                      el.getClientRects().length > 0 &&
                      Boolean(el.querySelector('input[type="checkbox"][aria-label^="Select "]')),
                  )
                  .map((el) => el.textContent || '')
                  .join(' ');
                return (
                  text.includes('Martin Zubimendi') &&
                  text.includes('Estevao Willian') &&
                  !text.includes('Benjamin Sesko')
                );
              })()`,
              {
                timeout: 8000,
                interval: 150,
                label: 'R765 Loan Realism REALISTIC_OR_STRETCH includes Stretch',
              },
            )
            .catch(() => false),
        );
        const stretchCount = await countVisibleShortlistCards(client);

        await setSelectValue(client, 'select[aria-label="Loan Realism"]', 'ALL');
        const restoredOk = Boolean(
          await client
            .waitFor(
              `(() => {
                const text = [...document.querySelectorAll('main article')]
                  .filter(
                    (el) =>
                      el.getClientRects().length > 0 &&
                      Boolean(el.querySelector('input[type="checkbox"][aria-label^="Select "]')),
                  )
                  .map((el) => el.textContent || '')
                  .join(' ');
                return (
                  text.includes('Benjamin Sesko') &&
                  text.includes('Martin Zubimendi') &&
                  text.includes('Estevao Willian')
                );
              })()`,
              { timeout: 8000, interval: 150, label: 'R765 Loan Realism restored to ALL' },
            )
            .catch(() => false),
        );

        loanRealismOk = Boolean(
          realisticOk &&
          stretchOk &&
          restoredOk &&
          realisticCount >= 1 &&
          stretchCount > realisticCount &&
          baselineCount >= stretchCount,
        );
        loanRealismDetail = `baseline=${baselineCount}, realistic=${realisticCount}, stretch=${stretchCount}, restored=${restoredOk}`;
      } else {
        loanRealismDetail = 'ShortlistFilterDrawer did not open';
      }
    }
    const r765Boundary = await hasErrorBoundary(client);
    check(
      'R765 Loan Realism filter narrows shortlist targets across Realistic, Stretch, and All verdicts',
      Boolean(loanRealismOk && !r765Boundary),
      r765Boundary ? 'AppErrorBoundary rendered' : loanRealismDetail,
    );

    // -------------------------------------------------------------------------
    // R766: WindowTransferPlannerPanel export to Finance Sandbox
    // -------------------------------------------------------------------------
    await client.evaluate(`localStorage.removeItem(${JSON.stringify(TRANSFER_PLAN_KEY)}); true;`);
    const onTransfers = await selectTabDeterministic(client, 'Transfers');
    const onDecisions = onTransfers
      ? await selectSubTabDeterministic(
          client,
          'Transfer Decisions|Decisions',
          'Transfer Decisions',
        )
      : false;

    let plannerExportOk = false;
    let plannerDetail = `onTransfers=${onTransfers}, onDecisions=${onDecisions}`;
    if (onDecisions) {
      const toggleReady = Boolean(
        await client
          .waitFor(`Boolean(document.querySelector('[data-testid="window-plan-toggle-btn"]'))`, {
            timeout: 12000,
            interval: 150,
            label: 'R766 WindowTransferPlannerPanel toggle button',
          })
          .catch(() => false),
      );
      if (toggleReady) {
        // Expand planner if collapsed
        await client.evaluate(`(() => {
          const btn = document.querySelector('[data-testid="window-plan-toggle-btn"]');
          if (btn && btn.getAttribute('aria-expanded') !== 'true') btn.click();
          return true;
        })()`);

        const exportBtnReady = Boolean(
          await client
            .waitFor(
              `(() => {
                const btn = document.querySelector('[data-testid="window-plan-export-btn"]');
                return Boolean(btn && !btn.disabled && btn.getClientRects().length > 0);
              })()`,
              { timeout: 12000, interval: 150, label: 'R766 window-plan-export-btn enabled' },
            )
            .catch(() => false),
        );

        if (exportBtnReady) {
          await client.evaluate(`(() => {
            const btn = document.querySelector('[data-testid="window-plan-export-btn"]');
            if (btn) btn.click();
            return true;
          })()`);

          const statusText = await client
            .waitFor(
              `(() => {
                const el = document.querySelector('[data-testid="window-plan-export-status"]');
                if (!el) return null;
                const text = (el.innerText || '').replace(/\\s+/g, ' ').trim();
                return text.length > 0 ? text : null;
              })()`,
              { timeout: 10000, interval: 150, label: 'R766 window-plan-export-status visible' },
            )
            .catch(() => null);

          // Click window-plan-open-finances-btn to navigate to Hub Finances and confirm Finance Sandbox reflects exported moves
          const clickedOpenFinances = Boolean(
            await client
              .waitFor(
                `(() => {
                  const btn = document.querySelector('[data-testid="window-plan-open-finances-btn"]');
                  if (!btn || btn.getClientRects().length === 0) return false;
                  btn.scrollIntoView({ block: 'center' });
                  btn.click();
                  return true;
                })()`,
                {
                  timeout: 8000,
                  interval: 120,
                  label: 'R766 window-plan-open-finances-btn clicked',
                },
              )
              .catch(() => false),
          );
          const sandboxVisible =
            clickedOpenFinances &&
            Boolean(
              await client
                .waitFor(
                  `(() => {
                    const params = new URLSearchParams(window.location.search);
                    const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                    const stored = localStorage.getItem(${JSON.stringify(TRANSFER_PLAN_KEY)}) || '';
                    return (
                      params.get('tab') === 'sync' &&
                      params.get('panel') === 'finances' &&
                      /What if|Finance Sandbox|Transfer Plan/i.test(text) &&
                      stored.length > 20
                    );
                  })()`,
                  {
                    timeout: 12000,
                    interval: 200,
                    label: 'R766 Finance Sandbox shows exported window plan after CTA navigation',
                  },
                )
                .catch(() => false),
            );

          plannerExportOk = Boolean(statusText && clickedOpenFinances && sandboxVisible);
          plannerDetail = `status=${Boolean(statusText)}, openFinancesBtn=${clickedOpenFinances}, sandboxVisible=${sandboxVisible}`;
        } else {
          plannerDetail = 'window-plan-export-btn not enabled';
        }
      } else {
        plannerDetail = 'window-plan-toggle-btn not found';
      }
    }

    const r766Boundary = await hasErrorBoundary(client);
    check(
      'R766 WindowTransferPlannerPanel exports transfer plan with live confirmation and Finance Sandbox persistence',
      Boolean(plannerExportOk && !r766Boundary),
      r766Boundary ? 'AppErrorBoundary rendered' : plannerDetail,
    );
  } finally {
    await client
      .evaluate(`localStorage.removeItem(${JSON.stringify(TRANSFER_PLAN_KEY)}); true;`)
      .catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after R764-R766 scenario');
  }
}
