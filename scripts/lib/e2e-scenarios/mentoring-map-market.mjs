/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: R605 MentoringInfluenceMap chart-to-list switching &
 * node inspection, plus MentoringMarketFinder budget filtering & target tracking.
 */

import {
  hasErrorBoundary,
  seedAndReload,
  selectSubTabDeterministic,
  selectTabDeterministic,
  TRACKED_TARGETS_KEY,
} from './helpers.mjs';

const CARD_SELECTOR = 'section[aria-label="FM27 Mentoring Group Optimiser"]';

async function openMentoringCardExpanded(client, profileName) {
  const onSquad = await selectTabDeterministic(client, 'Squad');
  if (!onSquad) return false;
  const onTraining = await selectSubTabDeterministic(
    client,
    'Training|Mentoring',
    'Squad Training',
  );
  if (!onTraining) return false;

  const cardMounted = Boolean(
    await client
      .waitFor(`Boolean(document.querySelector(${JSON.stringify(CARD_SELECTOR)}))`, {
        timeout: 15000,
        interval: 150,
        label: 'MentoringOptimizerCard mounted for R605',
      })
      .catch(() => false),
  );
  if (!cardMounted) return false;

  if (profileName === 'mobile') {
    await client.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
      if (!card) return;
      const detailsBtn = [...card.querySelectorAll('button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          b.getAttribute('aria-expanded') === 'false' &&
          /Details/i.test(b.textContent || ''),
      );
      if (detailsBtn) detailsBtn.click();
    })()`);
  }
  return true;
}

export async function runMentoringMapMarketScenario({ client, profile, seedJson, check }) {
  try {
    await seedAndReload(
      client,
      seedJson,
      'clean Arsenal seed before Mentoring Map & Market scenario',
    );
    const cardReady = await openMentoringCardExpanded(client, profile.name);

    let mapChartReady = false;
    let nodeInspected = false;
    let switchedToList = false;
    let marketCardsReady = false;
    let budgetFiltered = false;
    let targetTracked = false;

    if (cardReady) {
      // 1. MentoringInfluenceMap: ensure Chart view is active, inspect a player node, then switch to Ranked List
      await client.evaluate(`(() => {
        const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
        if (!card) return;
        const chartBtn = [...card.querySelectorAll('button')].find(
          (b) => /^Chart$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (chartBtn && chartBtn.getAttribute('aria-pressed') !== 'true') {
          chartBtn.click();
        }
      })()`);

      mapChartReady = Boolean(
        await client
          .waitFor(
            `(() => {
              const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
              if (!card) return false;
              const svg = card.querySelector('svg[aria-label*="Squad Influence vs Personality"]');
              return Boolean(svg && svg.querySelectorAll('[role="button"]').length > 0);
            })()`,
            { timeout: 10000, interval: 150, label: 'MentoringInfluenceMap SVG nodes rendered' },
          )
          .catch(() => false),
      );

      if (mapChartReady) {
        const clickedDot = Boolean(
          await client.evaluate(`(() => {
            const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
            const svg = card?.querySelector('svg[aria-label*="Squad Influence vs Personality"]');
            const dot = svg?.querySelector('[role="button"]');
            if (!dot) return false;
            dot.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            return true;
          })()`),
        );
        if (clickedDot) {
          nodeInspected = Boolean(
            await client
              .waitFor(
                `(() => {
                  const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
                  if (!card) return false;
                  const text = (card.innerText || '').replace(/\\s+/g, ' ');
                  return /Influence\\s*\\d+\\s*\\/\\s*100|Personality\\s*\\d+\\s*\\/\\s*100|Good Mentor|High-Influence Risk|Prospect/i.test(text);
                })()`,
                {
                  timeout: 8000,
                  interval: 150,
                  label: 'MentoringInfluenceMap inspected node panel',
                },
              )
              .catch(() => false),
          );
        }

        const clickedList = Boolean(
          await client.evaluate(`(() => {
            const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
            if (!card) return false;
            const listBtn =
              card.querySelector('button[id="mentoring-influence-map-tab-list"]') ||
              [...card.querySelectorAll('button')].find((b) =>
                /^(Ranked List|List)\\b/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
              );
            if (!listBtn) return false;
            listBtn.click();
            return true;
          })()`),
        );
        if (clickedList) {
          switchedToList = Boolean(
            await client
              .waitFor(
                `(() => {
                  const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
                  if (!card) return false;
                  const table = card.querySelector('table');
                  return Boolean(table && table.querySelectorAll('tbody tr').length > 0);
                })()`,
                {
                  timeout: 8000,
                  interval: 150,
                  label: 'MentoringInfluenceMap ranked list rendered',
                },
              )
              .catch(() => false),
          );
        }
      }

      // 2. MentoringMarketFinder: verify cards render, filter by Max Fee, reset, and Track Target
      marketCardsReady = Boolean(
        await client
          .waitFor(`document.querySelectorAll('[data-testid="mentor-market-card"]').length > 0`, {
            timeout: 10000,
            interval: 150,
            label: 'MentoringMarketFinder cards rendered',
          })
          .catch(() => false),
      );

      if (marketCardsReady) {
        const beforeCount = Number(
          await client.evaluate(
            `document.querySelectorAll('[data-testid="mentor-market-card"]').length`,
          ),
        );
        const setTightFee = Boolean(
          await client.evaluate(`(() => {
            const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
            if (!card) return false;
            const feeInput = [...card.querySelectorAll('input[type="number"]')].find((inp) =>
              /Max Fee/i.test(inp.closest('label')?.innerText || ''),
            );
            if (!feeInput) return false;
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            feeInput.focus();
            if (setter) setter.call(feeInput, '1000000');
            else feeInput.value = '1000000';
            feeInput.dispatchEvent(new Event('input', { bubbles: true }));
            feeInput.dispatchEvent(new Event('change', { bubbles: true }));
            feeInput.blur();
            return true;
          })()`),
        );
        if (setTightFee) {
          const filteredOut = Boolean(
            await client
              .waitFor(
                `(() => {
                  const count = document.querySelectorAll('[data-testid="mentor-market-card"]').length;
                  const status = document.querySelector('[data-testid="mentor-market-filter-status"]');
                  return count < ${beforeCount} || Boolean(status && /0 mentor|No external mentors/i.test(document.querySelector(${JSON.stringify(CARD_SELECTOR)})?.innerText || ''));
                })()`,
                {
                  timeout: 8000,
                  interval: 150,
                  label: 'MentoringMarketFinder tight Max Fee filter applied',
                },
              )
              .catch(() => false),
          );
          if (filteredOut) {
            await client.evaluate(`(() => {
              const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
              const resetBtn = card
                ? [...card.querySelectorAll('button')].find((b) =>
                    /Clear filters|Reset filters/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  )
                : null;
              if (resetBtn) resetBtn.click();
            })()`);
            budgetFiltered = Boolean(
              await client
                .waitFor(
                  `document.querySelectorAll('[data-testid="mentor-market-card"]').length > 0`,
                  { timeout: 8000, interval: 150, label: 'MentoringMarketFinder filters cleared' },
                )
                .catch(() => false),
            );
          }
        }

        // Click Track Target on the first mentor card
        const clickedTrack = Boolean(
          await client.evaluate(`(() => {
            const firstCard = document.querySelector('[data-testid="mentor-market-card"]');
            const btn = firstCard
              ? [...firstCard.querySelectorAll('button')].find((b) =>
                  b.hasAttribute('aria-pressed'),
                )
              : null;
            if (!btn) return false;
            btn.click();
            return true;
          })()`),
        );
        if (clickedTrack) {
          targetTracked = Boolean(
            await client
              .waitFor(
                `(() => {
                  const firstCard = document.querySelector('[data-testid="mentor-market-card"]');
                  const btn = firstCard
                    ? [...firstCard.querySelectorAll('button')].find((b) =>
                        b.hasAttribute('aria-pressed'),
                      )
                    : null;
                  return btn?.getAttribute('aria-pressed') === 'true';
                })()`,
                { timeout: 8000, interval: 150, label: 'MentoringMarketFinder target tracked' },
              )
              .catch(() => false),
          );
        }
      }
    }

    let captaincyPanelOk = false;
    let captaincyDetail = '';
    if (cardReady) {
      const capState = await client
        .waitFor(
          `(() => {
            const panel = document.querySelector('[data-testid="captaincy-audit-panel"]');
            if (!panel || panel.getClientRects().length === 0) return false;
            const text = (panel.innerText || '').replace(/\\s+/g, ' ');
            return /Martin Odegaard/i.test(text) && /Declan Rice/i.test(text) && /Captaincy/i.test(text);
          })()`,
          {
            timeout: 10000,
            interval: 150,
            label: 'CaptaincyAuditPanel populated with Odegaard and Rice',
          },
        )
        .catch(() => false);
      captaincyPanelOk = Boolean(capState);
      captaincyDetail = `captaincyPanel=${captaincyPanelOk}`;
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'R605 & R716 Mentoring Influence Map, Mentor Market Finder, and CaptaincyAuditPanel render populated holders & candidates',
      Boolean(
        cardReady &&
        mapChartReady &&
        nodeInspected &&
        switchedToList &&
        marketCardsReady &&
        budgetFiltered &&
        targetTracked &&
        captaincyPanelOk &&
        !boundary,
      ),
      boundary
        ? 'AppErrorBoundary rendered'
        : `card=${cardReady}, map=${mapChartReady}, inspected=${nodeInspected}, list=${switchedToList}, market=${marketCardsReady}, filtered=${budgetFiltered}, tracked=${targetTracked}, ${captaincyDetail}`,
    );
  } finally {
    await client
      .evaluate(`try { localStorage.removeItem(${JSON.stringify(TRACKED_TARGETS_KEY)}); } catch {}`)
      .catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after Mentoring Map & Market scenario');
  }
}
