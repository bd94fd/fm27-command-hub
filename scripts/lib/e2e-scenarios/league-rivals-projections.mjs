/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: R596 & R603 LeagueReportPanel five view modes,
 * RivalSquadDrawer open/close, PoissonMatchOddsBlock, and LeagueTrajectoryChart.
 */

import { hasErrorBoundary, SEEDED_HYDRATED_EXPR } from './helpers.mjs';

const VIEW_MODES = [
  { label: 'Standings', expectedText: /Liverpool|Manchester City|Nottingham Forest/i },
  { label: 'Finances', expectedText: /Liverpool|Wages|Value|Rep/i },
  { label: 'All', expectedText: /Liverpool|Manchester City/i },
  { label: 'Projections', expectedText: /Projected|Title|Arsenal/i },
  { label: 'Season Charts', expectTrajectoryChart: true },
];

export async function runLeagueRivalsProjectionsScenario({ client, args, check }) {
  const leagueUrl = new URL('?tab=sync&panel=league', args.url).toString();
  await client.navigate(leagueUrl, 0);

  const panelReady = Boolean(
    await client
      .waitFor(
        `(() => {
          if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
          const group = document.querySelector('[role="group"][aria-label="Standings table view mode"]');
          if (!group || group.getClientRects().length === 0) return false;
          const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
          return /Premier League/i.test(mainText);
        })()`,
        { timeout: 15000, interval: 200, label: 'LeagueReportPanel rendered' },
      )
      .catch(() => false),
  );

  const modeFailures = [];
  let trajectoryChartRendered = false;
  let rivalDrawerOpened = false;
  let rivalDrawerClosed = false;
  let poissonOddsRendered = false;

  if (panelReady) {
    for (const mode of VIEW_MODES) {
      const clicked = Boolean(
        await client.evaluate(`(() => {
          const group = document.querySelector('[role="group"][aria-label="Standings table view mode"]');
          if (!group) return false;
          const btn = [...group.querySelectorAll('button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              (b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase() === ${JSON.stringify(mode.label.toLowerCase())},
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );
      if (!clicked) {
        modeFailures.push(`${mode.label}: button missing`);
        continue;
      }

      if (mode.expectTrajectoryChart) {
        trajectoryChartRendered = Boolean(
          await client
            .waitFor(
              `(() => {
                const chart = document.querySelector('[data-testid="league-trajectory-chart"]');
                return Boolean(chart && chart.querySelector('svg'));
              })()`,
              { timeout: 10000, interval: 150, label: 'LeagueTrajectoryChart rendered' },
            )
            .catch(() => false),
        );
        if (!trajectoryChartRendered) {
          modeFailures.push(`${mode.label}: LeagueTrajectoryChart missing`);
        }
      } else {
        const rendered = Boolean(
          await client
            .waitFor(
              `(() => {
                const group = document.querySelector('[role="group"][aria-label="Standings table view mode"]');
                const btn = group
                  ? [...group.querySelectorAll('button')].find(
                      (b) =>
                        (b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase() === ${JSON.stringify(mode.label.toLowerCase())},
                    )
                  : null;
                const active = btn?.getAttribute('aria-pressed') === 'true' || btn?.getAttribute('aria-selected') === 'true';
                const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                return Boolean(active && ${mode.expectedText.toString()}.test(text));
              })()`,
              { timeout: 10000, interval: 150, label: `LeagueReportPanel ${mode.label} view` },
            )
            .catch(() => false),
        );
        if (!rendered) {
          modeFailures.push(`${mode.label}: content not rendered`);
        }
      }
    }

    // Switch back to Standings and open RivalSquadDrawer on Liverpool or Nottingham Forest
    await client.evaluate(`(() => {
      const group = document.querySelector('[role="group"][aria-label="Standings table view mode"]');
      const btn = group
        ? [...group.querySelectorAll('button')].find(
            (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Standings',
          )
        : null;
      if (btn) btn.click();
    })()`);

    const clickedRival = Boolean(
      await client
        .waitFor(
          `(() => {
            const btn = [...document.querySelectorAll('main button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                /Liverpool|Nottingham Forest/i.test((b.textContent || '').trim()),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`,
          { timeout: 8000, interval: 150, label: 'Rival club button in LeagueReportPanel' },
        )
        .catch(() => false),
    );

    if (clickedRival) {
      rivalDrawerOpened = Boolean(
        await client
          .waitFor(
            `(() => {
              const title = document.getElementById('rival-squad-drawer-title');
              const header = document.querySelector('[data-testid="rival-squad-drawer-header"]');
              const dialog = header?.closest('[role="dialog"]');
              const text = (dialog?.innerText || '').replace(/\\s+/g, ' ');
              return Boolean(
                title &&
                /Liverpool|Nottingham Forest/i.test(title.textContent || '') &&
                /Virgil van Dijk|Alexis Mac Allister|Morgan Gibbs-White|Murillo/i.test(text),
              );
            })()`,
            { timeout: 12000, interval: 150, label: 'RivalSquadDrawer populated' },
          )
          .catch(() => false),
      );

      if (rivalDrawerOpened) {
        await client.pressEscape();
        rivalDrawerClosed = Boolean(
          await client
            .waitFor(`!document.getElementById('rival-squad-drawer-title')`, {
              timeout: 8000,
              interval: 100,
              label: 'RivalSquadDrawer closed via Escape',
            })
            .catch(() => false),
        );
      }
    }
  }

  // Verify PoissonMatchOddsBlock renders on Hub Overview or Matches tab
  const overviewUrl = new URL('?tab=sync&panel=overview', args.url).toString();
  await client.navigate(overviewUrl, 0);
  poissonOddsRendered = Boolean(
    await client
      .waitFor(
        `(() => {
          const el = document.querySelector('[data-testid="poisson-match-odds"]');
          return Boolean(el && el.getClientRects().length > 0 && /%/.test(el.innerText || ''));
        })()`,
        { timeout: 10000, interval: 150, label: 'PoissonMatchOddsBlock on Hub overview' },
      )
      .catch(() => false),
  );

  if (!poissonOddsRendered) {
    const matchesUrl = new URL('?tab=matches', args.url).toString();
    await client.navigate(matchesUrl, 0);
    poissonOddsRendered = Boolean(
      await client
        .waitFor(
          `(() => {
            const el = document.querySelector('[data-testid="poisson-match-odds"]');
            return Boolean(el && el.getClientRects().length > 0 && /%/.test(el.innerText || ''));
          })()`,
          { timeout: 10000, interval: 150, label: 'PoissonMatchOddsBlock on Matches' },
        )
        .catch(() => false),
    );
  }

  const boundary = await hasErrorBoundary(client);
  check(
    'R596 & R603 League Report toggles all five views, opens/closes RivalSquadDrawer, and renders Poisson odds & trajectory chart',
    Boolean(
      panelReady &&
      modeFailures.length === 0 &&
      trajectoryChartRendered &&
      rivalDrawerOpened &&
      rivalDrawerClosed &&
      poissonOddsRendered &&
      !boundary,
    ),
    boundary
      ? 'AppErrorBoundary rendered'
      : `panel=${panelReady}, modeFailures=${modeFailures.join('; ') || 'none'}, trajectory=${trajectoryChartRendered}, rivalOpen=${rivalDrawerOpened}, rivalClose=${rivalDrawerClosed}, poisson=${poissonOddsRendered}`,
  );
}
