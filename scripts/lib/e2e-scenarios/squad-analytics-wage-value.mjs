/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R885):
 *  - Squad Analytics (`?tab=squad&panel=analytics`) WageValueChart across all four
 *    tabs (`Overpaid`, `Surplus Audit`, `Best Value`, `Heaviest Wages`) on desktop
 *    and mobile (selecting the Wage Value lens inside MobileViewLensPicker on compact
 *    viewports when needed).
 */

import { hasErrorBoundary, SEEDED_HYDRATED_EXPR } from './helpers.mjs';

const WAGE_VALUE_TABS = ['Overpaid', 'Surplus Audit', 'Best Value', 'Heaviest Wages'];

export async function runSquadAnalyticsWageValueScenario({ client, profile, args, check }) {
  const analyticsUrl = new URL('?tab=squad&panel=analytics', args.url).toString();
  await client.navigate(analyticsUrl, 0);

  const hydrated = Boolean(
    await client
      .waitFor(
        `(() => {
          const main = document.querySelector('main[data-active-tab="squad"]');
          return Boolean(main && Boolean(${SEEDED_HYDRATED_EXPR}));
        })()`,
        { timeout: 15000, interval: 200, label: 'R885 Squad Analytics hydrated' },
      )
      .catch(() => false),
  );

  let chartVisible = false;
  if (hydrated) {
    // On mobile compact viewports, SquadAnalyticsView uses MobileViewLensPicker to switch charts.
    // If the WageValueChart tablist isn't visible yet, cycle or open the lens picker to select Wage Value.
    chartVisible = Boolean(
      await client
        .waitFor(
          `(() => {
            const tl = document.querySelector('[role="tablist"][aria-label="Wage audit and value view"]');
            return Boolean(tl && tl.getClientRects().length > 0);
          })()`,
          { timeout: 2500, interval: 150, label: 'R885 WageValueChart initially visible' },
        )
        .catch(() => false),
    );

    if (!chartVisible) {
      // On mobile compact viewports, step through analytics views using the Next button
      // (adjacent to MobileViewLensPicker) until WageValueChart is mounted.
      for (let step = 0; step < 8 && !chartVisible; step += 1) {
        const stepped = Boolean(
          await client.evaluate(`(() => {
            const nextBtn = document.querySelector('button[aria-label="Next analytics view"]');
            if (!nextBtn || nextBtn.getClientRects().length === 0) return false;
            nextBtn.click();
            return true;
          })()`),
        );
        if (!stepped) break;
        chartVisible = Boolean(
          await client
            .waitFor(
              `(() => {
                const tl = document.querySelector('[role="tablist"][aria-label="Wage audit and value view"]');
                return Boolean(tl && tl.getClientRects().length > 0);
              })()`,
              {
                timeout: 1500,
                interval: 100,
                label: `R885 WageValueChart check step ${step + 1}`,
              },
            )
            .catch(() => false),
        );
      }
    }
  }

  const tabFailures = [];
  if (chartVisible) {
    for (const label of WAGE_VALUE_TABS) {
      const clicked = Boolean(
        await client.evaluate(`(() => {
          const tl = document.querySelector('[role="tablist"][aria-label="Wage audit and value view"]');
          if (!tl) return false;
          const target = ${JSON.stringify(label.toLowerCase())};
          const btn = [...tl.querySelectorAll('[role="tab"], button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              (b.innerText || b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase().startsWith(target),
          );
          if (!btn) return false;
          btn.scrollIntoView({ block: 'center' });
          btn.click();
          return true;
        })()`),
      );
      if (!clicked) {
        tabFailures.push(`${label}: tab not found`);
        continue;
      }

      const activeAndRendered = Boolean(
        await client
          .waitFor(
            `(() => {
              const tl = document.querySelector('[role="tablist"][aria-label="Wage audit and value view"]');
              if (!tl) return false;
              const target = ${JSON.stringify(label.toLowerCase())};
              const btn = [...tl.querySelectorAll('[role="tab"], button')].find((b) =>
                (b.innerText || b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase().startsWith(target),
              );
              const selected = btn?.getAttribute('aria-selected') === 'true';
              const card = tl.parentElement?.closest('.rounded-xl') || document.querySelector('main');
              const text = (card?.innerText || '').replace(/\\s+/g, ' ');
              return Boolean(selected && text.length > 80);
            })()`,
            { timeout: 8000, interval: 150, label: `R885 WageValueChart ${label} tab` },
          )
          .catch(() => false),
      );
      if (!activeAndRendered) {
        tabFailures.push(`${label}: panel did not activate`);
      }
    }
  }

  const boundary = await hasErrorBoundary(client);
  check(
    `R885 Squad Analytics WageValueChart exercises all four tabs (${profile.name})`,
    Boolean(hydrated && chartVisible && tabFailures.length === 0 && !boundary),
    boundary
      ? 'AppErrorBoundary rendered'
      : `hydrated=${hydrated}, chartVisible=${chartVisible}, tabFailures=${tabFailures.join('; ') || 'none'}`,
  );
}
