/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: R596 & R603 LeagueReportPanel five view modes,
 * RivalSquadDrawer open/close, PoissonMatchOddsBlock, and LeagueTrajectoryChart.
 */

import {
  hasErrorBoundary,
  openTransfersShortlistSubTab,
  SEEDED_HYDRATED_EXPR,
  setInputValue,
} from './helpers.mjs';

const VIEW_MODES = [
  { label: 'Standings', expectedText: /Liverpool|Manchester City|Nottingham Forest/i },
  { label: 'Finances', expectedText: /Liverpool|Wages|Value|Rep/i },
  { label: 'All', expectedText: /Liverpool|Manchester City/i },
  { label: 'Projections', expectedText: /Projected|Title|Arsenal/i },
  { label: 'Season Charts', expectTrajectoryChart: true },
  {
    label: 'Bargain Markets',
    expectedText: /Eredivisie|Liga Portugal|Belgian Pro League|Your League/i,
  },
  {
    label: 'Player Leaders',
    expectedText: /Bukayo Saka|Benjamin Sesko|Martin Zubimendi/i,
  },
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
    'R596, R603, R715 & R881 League Report toggles all seven views (including Bargain Markets and Player Leaders), opens/closes RivalSquadDrawer, and renders Poisson odds & trajectory chart',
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

  // R881: Verify LeaguePlayerLeadersView club + external rows, scope/metric filtering, and external target profile
  let playerLeadersOk = false;
  let playerLeadersDetail = '';
  await client.navigate(leagueUrl, 0);
  const leadersTabClicked = Boolean(
    await client
      .waitFor(
        `(() => {
          const group = document.querySelector('[role="group"][aria-label="Standings table view mode"]');
          if (!group) return false;
          const btn = [...group.querySelectorAll('button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              (b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase() === 'player leaders',
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`,
        { timeout: 12000, interval: 150, label: 'R881 Player Leaders view button' },
      )
      .catch(() => false),
  );
  if (leadersTabClicked) {
    const bothRowsVisible = Boolean(
      await client
        .waitFor(
          `(() => {
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            const hasClub = /Bukayo Saka|Martin Odegaard|Declan Rice/i.test(text);
            const hasExternal = /Benjamin Sesko|Martin Zubimendi|Jonathan David|Jeremie Frimpong/i.test(text);
            return hasClub && hasExternal;
          })()`,
          { timeout: 10000, interval: 150, label: 'R881 Player Leaders club & external rows' },
        )
        .catch(() => false),
    );

    const switchedScope =
      bothRowsVisible &&
      Boolean(
        await client.evaluate(`(() => {
          const scopeGroup = document.querySelector('[role="group"][aria-label*="scope" i], [aria-label*="Player pool" i]');
          const scopeBtn = scopeGroup
            ? [...scopeGroup.querySelectorAll('button')].find(
                (b) => b.getClientRects().length > 0 && /External|Scouted|Targets/i.test(b.textContent || ''),
              )
            : [...document.querySelectorAll('main button')].find(
                (b) => b.getClientRects().length > 0 && /^(External|Shortlist|Scouted)$/i.test((b.textContent || '').trim()),
              );
          if (scopeBtn) {
            scopeBtn.click();
            return true;
          }
          const scopeSelect = document.querySelector('main select[aria-label*="scope" i]');
          if (scopeSelect && scopeSelect.options.length > 1) {
            scopeSelect.value = scopeSelect.options[scopeSelect.options.length - 1].value;
            scopeSelect.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }
          return false;
        })()`),
      );

    const externalOnlyVisible =
      switchedScope &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
              return /Benjamin Sesko|Martin Zubimendi|Jonathan David|Jeremie Frimpong/i.test(text);
            })()`,
            { timeout: 8000, interval: 150, label: 'R881 External player leaders visible' },
          )
          .catch(() => false),
      );

    const openedExternalProfile =
      externalOnlyVisible &&
      Boolean(
        await client.evaluate(`(() => {
          const btn = [...document.querySelectorAll('main button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              /Benjamin Sesko|Martin Zubimendi|Jonathan David|Jeremie Frimpong/i.test(b.textContent || ''),
          );
          if (!btn) return false;
          btn.scrollIntoView({ block: 'center' });
          btn.click();
          return true;
        })()`),
      );

    let profileModalOk = false;
    if (openedExternalProfile) {
      profileModalOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
              if (!dialog || dialog.getClientRects().length === 0) return false;
              return /Benjamin Sesko|Martin Zubimendi|Jonathan David|Jeremie Frimpong/i.test(dialog.innerText || '');
            })()`,
            { timeout: 10000, interval: 150, label: 'R881 External target profile dialog' },
          )
          .catch(() => false),
      );
      await client.pressEscape();
      await client
        .waitFor(`!document.querySelector('[role="dialog"][aria-modal="true"]')`, {
          timeout: 6000,
          interval: 100,
          label: 'R881 External target profile closed',
        })
        .catch(() => false);
    }

    const leadersBoundary = await hasErrorBoundary(client);
    playerLeadersOk = Boolean(
      bothRowsVisible && switchedScope && externalOnlyVisible && profileModalOk && !leadersBoundary,
    );
    playerLeadersDetail = leadersBoundary
      ? 'AppErrorBoundary rendered'
      : `bothRows=${bothRowsVisible}, switchedScope=${switchedScope}, externalOnly=${externalOnlyVisible}, profileModal=${profileModalOk}`;
  } else {
    playerLeadersDetail = 'Player Leaders button not found';
  }
  check(
    'R881 League Player Leaders renders Arsenal + external shortlistTargets rows, switches scope filter, and opens external target profile',
    playerLeadersOk,
    playerLeadersDetail,
  );

  // R715: Verify TeamType squad unit chips/options on Squad (First Team, Reserves, U21)
  let squadUnitsOk = false;
  let squadUnitsDetail = '';
  const squadTableUrl = new URL('?tab=squad&panel=table', args.url).toString();
  await client.navigate(squadTableUrl, 0);
  const onSquad = Boolean(
    await client
      .waitFor(
        `(() => {
          const group = document.querySelector('[role="group"][aria-label="Squad unit filter"]');
          const select = document.querySelector('select[aria-label="Filter squad unit"]');
          return Boolean(
            (group && group.getClientRects().length > 0) ||
            (select && select.getClientRects().length > 0),
          );
        })()`,
        { timeout: 10000, interval: 150, label: 'Squad TeamType unit filter ready' },
      )
      .catch(() => false),
  );
  if (onSquad) {
    const unitState = await client.evaluate(`(async () => {
      const select = document.querySelector('select[aria-label="Filter squad unit"]');
      const findChip = (re) =>
        [...document.querySelectorAll('main button')].find(
          (b) => b.getClientRects().length > 0 && re.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
      const selectUnit = (labelRe, optionValue) => {
        const chip = findChip(labelRe);
        if (chip) {
          chip.click();
          return true;
        }
        if (select && select.getClientRects().length > 0) {
          const opt = [...select.options].find(
            (o) => o.value === optionValue || labelRe.test(o.textContent || ''),
          );
          if (!opt) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
          if (setter) setter.call(select, opt.value);
          else select.value = opt.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }
        return false;
      };
      const waitText = async (re) => {
        for (let i = 0; i < 20; i += 1) {
          const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
          if (re.test(text)) return true;
          await new Promise((r) => setTimeout(r, 100));
        }
        return false;
      };
      const pickedU21 = selectUnit(/^U21\\b/i, 'UNIT:U21');
      const sawU21 = pickedU21 ? await waitText(/Oleksandr Zinchenko/i) : false;
      const pickedReserves = selectUnit(/^Reserves\\b/i, 'UNIT:Reserves');
      const sawReserves = pickedReserves ? await waitText(/Raheem Sterling/i) : false;
      selectUnit(/^All\\b/i, 'ALL');
      await waitText(/David Raya|Bukayo Saka/i);
      return { pickedU21, sawU21, pickedReserves, sawReserves };
    })()`);
    squadUnitsOk = Boolean(
      unitState?.pickedU21 &&
      unitState?.sawU21 &&
      unitState?.pickedReserves &&
      unitState?.sawReserves,
    );
    squadUnitsDetail = JSON.stringify(unitState);
  }
  const squadBoundary = await hasErrorBoundary(client);
  check(
    'R715 Squad TeamType unit chips filter Reserves and U21 players cleanly',
    Boolean(onSquad && squadUnitsOk && !squadBoundary),
    squadBoundary ? 'AppErrorBoundary rendered' : squadUnitsDetail || `onSquad=${onSquad}`,
  );

  // R715: Verify agreed-transfer filter & hidden-search recovery ("Show them") in ShortlistView
  let agreedFilterOk = false;
  let agreedFilterDetail = '';
  const onShortlist = await openTransfersShortlistSubTab(client);
  if (onShortlist) {
    // Switch to Surplus / League Pool cohort so Exequiel Palacios (hasAgreedFutureTransfer=true) is in scope
    await client
      .waitFor(
        `(() => {
          const region = document.querySelector('[role="region"][aria-label="Shortlist switcher"]');
          if (!region) return false;
          const btn = [...region.querySelectorAll('button')].find((b) =>
            /^Surplus \\/ League Pool\\b/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`,
        { timeout: 10000, interval: 150, label: 'Surplus / League Pool cohort button' },
      )
      .catch(() => false);

    const sawBadgeInitially = Boolean(
      await client
        .waitFor(
          `(() => {
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return /Exequiel Palacios/i.test(text) && /Future Contract Entry|Atletico Madrid/i.test(text);
          })()`,
          { timeout: 10000, interval: 150, label: 'Exequiel Palacios Future Contract Entry badge' },
        )
        .catch(() => false),
    );

    // Open ShortlistFilterDrawer and enable Hide Future Contract Entries
    let enabledHideFilter = false;
    if (sawBadgeInitially) {
      await client.evaluate(`(() => {
        const btn = [...document.querySelectorAll('main button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            /^Filters\\b/i.test(
              (b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim(),
            ),
        );
        if (btn) btn.click();
      })()`);

      enabledHideFilter = Boolean(
        await client
          .waitFor(
            `(() => {
              const sw = [...document.querySelectorAll('button[role="switch"]')].find((b) =>
                /Hide Future Contract Entries/i.test(b.textContent || b.getAttribute('aria-label') || ''),
              );
              if (!sw || sw.getClientRects().length === 0) return false;
              if (sw.getAttribute('aria-checked') !== 'true') sw.click();
              return true;
            })()`,
            { timeout: 8000, interval: 150, label: 'Hide Future Contract Entries switch' },
          )
          .catch(() => false),
      );

      // Close filter drawer
      await client.pressEscape();
    }

    // Search for Exequiel Palacios and verify hidden-search recovery banner ("Show them")
    let recoveryBannerShown = false;
    let recoveredTarget = false;
    if (enabledHideFilter) {
      const searchSelector =
        'main input[type="search"], main input[placeholder*="Search" i], main input[aria-label*="Search" i]';
      const typed = await setInputValue(client, searchSelector, 'Exequiel Palacios');
      if (typed) {
        recoveryBannerShown = Boolean(
          await client
            .waitFor(
              `(() => {
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) => b.getClientRects().length > 0 && /^Show them$/i.test((b.textContent || '').trim()),
                );
                return Boolean(btn);
              })()`,
              { timeout: 10000, interval: 150, label: 'Show them hidden-search recovery button' },
            )
            .catch(() => false),
        );

        if (recoveryBannerShown) {
          await client.evaluate(`(() => {
            const btn = [...document.querySelectorAll('main button')].find(
              (b) => b.getClientRects().length > 0 && /^Show them$/i.test((b.textContent || '').trim()),
            );
            if (btn) btn.click();
          })()`);

          recoveredTarget = Boolean(
            await client
              .waitFor(
                `(() => {
                  const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                  return /Exequiel Palacios/i.test(text) && !/Show them/i.test(text);
                })()`,
                {
                  timeout: 8000,
                  interval: 150,
                  label: 'Exequiel Palacios recovered via Show them',
                },
              )
              .catch(() => false),
          );
        }
        // Clear search input to leave clean UI state
        await setInputValue(client, searchSelector, '');
      }
    }

    agreedFilterOk = Boolean(
      sawBadgeInitially && enabledHideFilter && recoveryBannerShown && recoveredTarget,
    );
    agreedFilterDetail = `badge=${sawBadgeInitially}, hideSwitch=${enabledHideFilter}, recoveryBanner=${recoveryBannerShown}, recovered=${recoveredTarget}`;
  }
  const shortlistBoundary = await hasErrorBoundary(client);
  check(
    'R715 Shortlist agreed-transfer filter hides future-contract target and Show them recovers search match',
    Boolean(onShortlist && agreedFilterOk && !shortlistBoundary),
    shortlistBoundary
      ? 'AppErrorBoundary rendered'
      : agreedFilterDetail || `onShortlist=${onShortlist}`,
  );
}
