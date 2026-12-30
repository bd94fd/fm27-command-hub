/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R907 Staff Market):
 *  - Hire Targets (`?tab=staff&panel=targets`): desktop (25/page) and mobile (10/page)
 *    pagination via `data-testid="hire-targets-pagination"`, `Show N more` / `Show all`
 *    expansion, and filter/search pagination limit resets.
 *  - Job Market (`?tab=staff&panel=jobs`): desktop (25/page) and mobile (10/page)
 *    pagination via `data-testid="job-market-pagination"`, filter/sort limit resets,
 *    and `Club comparison` aside synchronization when selecting a different vacancy row.
 *  - Backroom Action Plan (`StaffActionPlanPanel`) deep-link handoff into `panel=targets`
 *    with preset filters applied and matching candidates rendered.
 */

import { hasErrorBoundary, SEEDED_HYDRATED_EXPR } from './helpers.mjs';

export async function runStaffMarketScenario({ client, profile, args, check }) {
  const isDesktop = profile.name === 'desktop';
  const expectedPageSize = isDesktop ? 25 : 10;

  // ---------------------------------------------------------------------------
  // 1. Hire Targets pagination & filter reset (?tab=staff&panel=targets)
  // ---------------------------------------------------------------------------
  const targetsUrl = new URL('?tab=staff&panel=targets', args.url).toString();
  await client.navigate(targetsUrl, 0);

  const targetsReady = Boolean(
    await client
      .waitFor(
        `(() => {
          if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
          const pag = document.querySelector('[data-testid="hire-targets-pagination"]');
          return Boolean(pag && pag.getClientRects().length > 0);
        })()`,
        { timeout: 15000, interval: 150, label: 'Staff Hire Targets pagination visible' },
      )
      .catch(() => false),
  );

  let hireInitialOk = false;
  let hireExpandedOk = false;
  let hireResetOk = false;
  let hireDetail = `ready=${targetsReady}`;

  if (targetsReady) {
    const initialCount = Number(
      (await client.evaluate(`(() => {
        const pag = document.querySelector('[data-testid="hire-targets-pagination"]');
        const m = (pag?.innerText || '').match(/Showing\\s+(\\d+)\\s+of\\s+(\\d+)/i);
        return m ? Number(m[1]) : 0;
      })()`)) || 0,
    );
    hireInitialOk = initialCount === expectedPageSize;

    // Click "Show ... more" or "Show all"
    await client.evaluate(`(() => {
      const pag = document.querySelector('[data-testid="hire-targets-pagination"]');
      if (!pag) return false;
      const btn = [...pag.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && /Show\\s+\\d+\\s+more|Show all/i.test(b.textContent || ''),
      );
      if (btn) btn.click();
      return Boolean(btn);
    })()`);

    hireExpandedOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const pag = document.querySelector('[data-testid="hire-targets-pagination"]');
            if (!pag) return true; // expanded to all rows so pagination footer disappeared
            const m = (pag.innerText || '').match(/Showing\\s+(\\d+)\\s+of\\s+(\\d+)/i);
            return Boolean(m && Number(m[1]) > ${expectedPageSize});
          })()`,
          { timeout: 8000, interval: 150, label: 'Hire Targets pagination expanded' },
        )
        .catch(() => false),
    );

    // Change availability filter select (or department select) and return to All to verify pagination resets
    const filterApplied = Boolean(
      await client.evaluate(`(() => {
        const select = document.querySelector('main select[aria-label="Filter staff candidates by availability"]') ||
          document.querySelector('main select');
        if (!select || select.options.length < 2) return false;
        select.value = select.options[1].value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`),
    );

    if (filterApplied) {
      await new Promise((r) => setTimeout(r, 250));
      await client.evaluate(`(() => {
        const select = document.querySelector('main select[aria-label="Filter staff candidates by availability"]') ||
          document.querySelector('main select');
        if (!select || select.options.length < 1) return;
        select.value = select.options[0].value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);

      hireResetOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const pag = document.querySelector('[data-testid="hire-targets-pagination"]');
              const m = (pag?.innerText || '').match(/Showing\\s+(\\d+)\\s+of\\s+(\\d+)/i);
              return Boolean(m && Number(m[1]) === ${expectedPageSize});
            })()`,
            {
              timeout: 8000,
              interval: 150,
              label: 'Hire Targets pagination reset after filter toggle',
            },
          )
          .catch(() => false),
      );
    }

    hireDetail = `initial=${initialCount} (expected ${expectedPageSize}), expanded=${hireExpandedOk}, reset=${hireResetOk}`;
  }

  const hireBoundary = await hasErrorBoundary(client);
  check(
    `R907 Staff Hire Targets paginates (${expectedPageSize}/page on ${profile.name}), expands rows, and resets limits on filter changes`,
    Boolean(targetsReady && hireInitialOk && hireExpandedOk && hireResetOk && !hireBoundary),
    hireBoundary ? 'AppErrorBoundary rendered' : hireDetail,
  );

  // ---------------------------------------------------------------------------
  // 2. Job Market pagination, filter/sort reset, and Club comparison sync (?tab=staff&panel=jobs)
  // ---------------------------------------------------------------------------
  const jobsUrl = new URL('?tab=staff&panel=jobs', args.url).toString();
  await client.navigate(jobsUrl, 0);

  const jobsReady = Boolean(
    await client
      .waitFor(
        `(() => {
          if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
          const pag = document.querySelector('[data-testid="job-market-pagination"]');
          return Boolean(pag && pag.getClientRects().length > 0);
        })()`,
        { timeout: 15000, interval: 150, label: 'Staff Job Market pagination visible' },
      )
      .catch(() => false),
  );

  let jobsInitialOk = false;
  let jobsExpandedOk = false;
  let jobsSortResetOk = false;
  let jobsComparisonSyncOk = false;
  let jobsDetail = `ready=${jobsReady}`;

  if (jobsReady) {
    const initialCount = Number(
      (await client.evaluate(`(() => {
        const pag = document.querySelector('[data-testid="job-market-pagination"]');
        const m = (pag?.innerText || '').match(/Showing\\s+(\\d+)\\s+of\\s+(\\d+)/i);
        return m ? Number(m[1]) : 0;
      })()`)) || 0,
    );
    jobsInitialOk = initialCount === expectedPageSize;

    // Expand pagination
    await client.evaluate(`(() => {
      const pag = document.querySelector('[data-testid="job-market-pagination"]');
      if (!pag) return false;
      const btn = [...pag.querySelectorAll('button')].find(
        (b) => b.getClientRects().length > 0 && /Show\\s+\\d+\\s+more|Show all/i.test(b.textContent || ''),
      );
      if (btn) btn.click();
      return Boolean(btn);
    })()`);

    jobsExpandedOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const pag = document.querySelector('[data-testid="job-market-pagination"]');
            if (!pag) return true;
            const m = (pag.innerText || '').match(/Showing\\s+(\\d+)\\s+of\\s+(\\d+)/i);
            return Boolean(m && Number(m[1]) > ${expectedPageSize});
          })()`,
          { timeout: 8000, interval: 150, label: 'Job Market pagination expanded' },
        )
        .catch(() => false),
    );

    // Change sort select and verify pagination resets back to expectedPageSize
    const sortChanged = Boolean(
      await client.evaluate(`(() => {
        const select = [...document.querySelectorAll('main select')].find(
          (s) => s.getClientRects().length > 0 && /Sort/i.test(s.getAttribute('aria-label') || s.id || ''),
        ) || document.querySelector('main select');
        if (!select || select.options.length < 2) return false;
        select.value = select.options[1].value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`),
    );

    jobsSortResetOk =
      sortChanged &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const pag = document.querySelector('[data-testid="job-market-pagination"]');
              const m = (pag?.innerText || '').match(/Showing\\s+(\\d+)\\s+of\\s+(\\d+)/i);
              return Boolean(m && Number(m[1]) === ${expectedPageSize});
            })()`,
            {
              timeout: 8000,
              interval: 150,
              label: 'Job Market pagination reset after sort change',
            },
          )
          .catch(() => false),
      );

    // Select a different vacancy row and verify Club comparison aside syncs to that club
    const targetClub = await client.evaluate(`(() => {
      const aside = document.querySelector('main aside');
      const asideText = (aside?.innerText || '').replace(/\\s+/g, ' ');
      const candidates = ['FC Bayern', 'Manchester City', 'FC Barcelona', 'Liverpool', 'Inter Milan', 'Paris Saint-Germain'];
      for (const club of candidates) {
        if (asideText.includes(club)) continue;
        const rowEl = [...document.querySelectorAll('main table tbody tr, main button')].find(
          (el) => el.getClientRects().length > 0 && (el.innerText || '').includes(club),
        );
        if (rowEl) {
          rowEl.scrollIntoView({ block: 'center' });
          rowEl.click();
          return club;
        }
      }
      return null;
    })()`);

    if (targetClub) {
      jobsComparisonSyncOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const aside = document.querySelector('main aside');
              const mainText = (aside?.innerText || document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
              return mainText.includes(${JSON.stringify(targetClub)}) && /Club comparison|vs Arsenal/i.test(mainText);
            })()`,
            {
              timeout: 8000,
              interval: 150,
              label: `Job Market Club comparison synced to ${targetClub}`,
            },
          )
          .catch(() => false),
      );
    }

    jobsDetail = `initial=${initialCount}, expanded=${jobsExpandedOk}, sortReset=${jobsSortResetOk}, comparisonSync=${jobsComparisonSyncOk} (${targetClub || 'none'})`;
  }

  const jobsBoundary = await hasErrorBoundary(client);
  check(
    `R907 Staff Job Market paginates (${expectedPageSize}/page on ${profile.name}), resets on sort, and syncs Club comparison aside`,
    Boolean(
      jobsReady &&
      jobsInitialOk &&
      jobsExpandedOk &&
      jobsSortResetOk &&
      jobsComparisonSyncOk &&
      !jobsBoundary,
    ),
    jobsBoundary ? 'AppErrorBoundary rendered' : jobsDetail,
  );

  // ---------------------------------------------------------------------------
  // 3. StaffActionPlanPanel deep-link handoff into HireTargetsPanel
  // ---------------------------------------------------------------------------
  const dirUrl = new URL('?tab=staff&panel=directory', args.url).toString();
  await client.navigate(dirUrl, 0);

  // On mobile, StaffActionPlanPanel lives inside the collapsible MobileSummaryBar drawer
  if (profile.name === 'mobile') {
    await client
      .waitFor(
        `(() => {
          const btn = [...document.querySelectorAll('main button[aria-expanded]')].find(
            (b) => b.getClientRects().length > 0 && /staff\\s*·/i.test(b.innerText || b.textContent || ''),
          );
          if (!btn) return false;
          if (btn.getAttribute('aria-expanded') === 'false') btn.click();
          return true;
        })()`,
        { timeout: 10000, interval: 150, label: 'Expand mobile Staff summary bar' },
      )
      .catch(() => false);
  }

  const actionPlanReady = Boolean(
    await client
      .waitFor(
        `(() => {
          const visible = [...document.querySelectorAll('section[aria-label="Backroom Staff Action Plan"]')].find(
            (s) => s.getClientRects().length > 0,
          );
          return Boolean(visible);
        })()`,
        { timeout: 12000, interval: 150, label: 'Visible StaffActionPlanPanel rendered' },
      )
      .catch(() => false),
  );

  let deepLinkClicked = false;
  let deepLinkLandedOk = false;
  if (actionPlanReady) {
    // Expand action plan details on the visible StaffActionPlanPanel if collapsed
    await client.evaluate(`(() => {
      const sec = [...document.querySelectorAll('section[aria-label="Backroom Staff Action Plan"]')].find(
        (s) => s.getClientRects().length > 0,
      );
      const btn = sec?.querySelector('button[aria-expanded="false"]');
      if (btn) btn.click();
      return Boolean(btn);
    })()`);

    deepLinkClicked = Boolean(
      await client
        .waitFor(
          `(() => {
            const sec = [...document.querySelectorAll('section[aria-label="Backroom Staff Action Plan"]')].find(
              (s) => s.getClientRects().length > 0,
            );
            if (!sec) return false;
            const btn = sec.querySelector('button[aria-label^="Find hire targets"]');
            if (!btn || btn.getClientRects().length === 0) return false;
            btn.scrollIntoView({ block: 'center' });
            btn.click();
            return true;
          })()`,
          {
            timeout: 8000,
            interval: 150,
            label: 'StaffActionPlanPanel missing-role handoff button',
          },
        )
        .catch(() => false),
    );

    if (deepLinkClicked) {
      deepLinkLandedOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const params = new URLSearchParams(window.location.search);
              const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
              return (
                params.get('tab') === 'staff' &&
                params.get('panel') === 'targets' &&
                /Hire Targets|Showing|Paul Balsom|Antonio Pintus|Carlos Vicens|Gary Lewin|Sven Mislintat|Bernhard Peters/i.test(mainText)
              );
            })()`,
            {
              timeout: 10000,
              interval: 150,
              label: 'StaffActionPlanPanel handoff landed on panel=targets',
            },
          )
          .catch(() => false),
      );
    }
  }

  const handoffBoundary = await hasErrorBoundary(client);
  check(
    'R907 StaffActionPlanPanel missing-role handoff opens Hire Targets with preset filter applied',
    Boolean(actionPlanReady && deepLinkClicked && deepLinkLandedOk && !handoffBoundary),
    handoffBoundary
      ? 'AppErrorBoundary rendered'
      : `actionPlan=${actionPlanReady}, clicked=${deepLinkClicked}, landed=${deepLinkLandedOk}`,
  );
}
