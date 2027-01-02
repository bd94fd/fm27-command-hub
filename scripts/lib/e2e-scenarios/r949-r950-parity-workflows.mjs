/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R986): seeded Chromium coverage for the R949/R950
 * companion workflows across desktop and mobile profiles:
 *  - Standings Race Replay (`[data-testid="standings-race-replay"]`) in League Report -> Season Charts
 *  - Elo Power Rating (`[data-testid="elo-baseline-1500"]`) in `LeagueTrajectoryChart`
 *  - Match of the Season (`[data-testid="match-of-the-season-badge"]`) in Match Log -> Season Recap Overview + reload persistence
 *  - Match Prep Rematch Memory (`[data-testid="match-prep-rematch-memory"]`) after saving a per-match manager note for the upcoming opponent
 */

import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  SEEDED_HYDRATED_EXPR,
  setInputValue,
  STATE_KEY,
} from './helpers.mjs';

async function clickModeButton(client, groupAriaLabel, buttonText) {
  return Boolean(
    await client.evaluate(`(() => {
      const group = document.querySelector(${JSON.stringify(`[role="group"][aria-label="${groupAriaLabel}"]`)});
      if (!group) return false;
      const btn = [...group.querySelectorAll('button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          (b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase() === ${JSON.stringify(buttonText.toLowerCase())},
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
}

export async function runR949R950ParityWorkflowsScenario({
  client,
  profile,
  args,
  seedJson,
  check,
}) {
  try {
    // Enrich a scenario-local clone of the built-in seed with:
    //  - 2 earlier played Premier League matchdays (5 total >= ELO_MIN_MATCHES) so Elo Power Rating renders its full SVG + 1500 baseline
    //  - 1 prior played match vs upcoming opponent Nottingham Forest so Match Log -> Tactics Match Prep Rematch Memory can be exercised end-to-end
    const parsedSeed = JSON.parse(seedJson);
    const extraLeagueFixtures = [
      {
        homeClubUid: 602,
        awayClubUid: 679,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2026-10-12',
        played: true,
      },
      {
        homeClubUid: 676,
        awayClubUid: 603,
        homeGoals: 3,
        awayGoals: 0,
        dateIso: '2026-10-12',
        played: true,
      },
      {
        homeClubUid: 630,
        awayClubUid: 692,
        homeGoals: 1,
        awayGoals: 1,
        dateIso: '2026-10-13',
        played: true,
      },
      {
        homeClubUid: 692,
        awayClubUid: 602,
        homeGoals: 0,
        awayGoals: 2,
        dateIso: '2026-10-19',
        played: true,
      },
      {
        homeClubUid: 679,
        awayClubUid: 676,
        homeGoals: 1,
        awayGoals: 1,
        dateIso: '2026-10-19',
        played: true,
      },
      {
        homeClubUid: 603,
        awayClubUid: 630,
        homeGoals: 1,
        awayGoals: 2,
        dateIso: '2026-10-20',
        played: true,
      },
    ];
    if (Array.isArray(parsedSeed?.hydratedFmSave?.decodedPayload?.leagueStanding?.fixtures)) {
      parsedSeed.hydratedFmSave.decodedPayload.leagueStanding.fixtures = [
        ...extraLeagueFixtures,
        ...parsedSeed.hydratedFmSave.decodedPayload.leagueStanding.fixtures,
      ];
    }
    if (Array.isArray(parsedSeed?.hydratedFmSave?.leagueStanding?.fixtures)) {
      parsedSeed.hydratedFmSave.leagueStanding.fixtures = [
        ...extraLeagueFixtures,
        ...parsedSeed.hydratedFmSave.leagueStanding.fixtures,
      ];
    }
    const scenarioMatches = Array.isArray(parsedSeed.matches) ? [...parsedSeed.matches] : [];
    scenarioMatches.unshift({
      id: 'm-r986-rematch-forest',
      date: '2026-10-19',
      opponent: 'Nottingham Forest',
      competition: 'Premier League',
      venue: 'A',
      score: '2-0',
      result: 'W',
      xGFor: 1.95,
      xGAgainst: 0.62,
      shotsFor: '14',
      shotsAgainst: '7',
      possession: 61,
      passCompletion: 88,
      formation: '4-3-3 DM Wide',
    });
    const scenarioSeedJson = JSON.stringify({
      ...parsedSeed,
      matches: scenarioMatches,
    });
    await seedAndReload(client, scenarioSeedJson, 'R986 scenario seed hydration');

    // -------------------------------------------------------------------------
    // 1. Standings Race Replay in League Report -> Season Charts
    // -------------------------------------------------------------------------
    const leagueUrl = new URL('?tab=sync&panel=league', args.url).toString();
    await client.navigate(leagueUrl, 0);

    const leagueReady = Boolean(
      await client
        .waitFor(
          `(() => {
            if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
            const group = document.querySelector('[role="group"][aria-label="Standings table view mode"]');
            return Boolean(group && group.getClientRects().length > 0);
          })()`,
          { timeout: 15000, interval: 150, label: 'R986 LeagueReportPanel ready' },
        )
        .catch(() => false),
    );

    let raceOk = false;
    let raceDetail = 'LeagueReportPanel did not mount';

    if (leagueReady) {
      const openedSeasonCharts = await clickModeButton(
        client,
        'Standings table view mode',
        'Season Charts',
      );
      const chartModeGroupReady =
        openedSeasonCharts &&
        Boolean(
          await client
            .waitFor(
              `Boolean(document.querySelector('[role="group"][aria-label="Season trajectory chart mode"]'))`,
              { timeout: 10000, interval: 150, label: 'R986 Season trajectory chart mode group' },
            )
            .catch(() => false),
        );

      const clickedStandingsRace =
        chartModeGroupReady &&
        (await clickModeButton(client, 'Season trajectory chart mode', 'Standings Race'));

      const raceMounted =
        clickedStandingsRace &&
        Boolean(
          await client
            .waitFor(
              `(() => {
                const root = document.querySelector('[data-testid="standings-race-replay"]');
                const bars = document.querySelector('[data-testid="standings-race-bars"]');
                const heading = document.querySelector('[data-testid="standings-race-heading"]');
                if (!root || !bars || !heading) return false;
                const barsText = (bars.innerText || '').replace(/\\s+/g, ' ');
                return /Arsenal/i.test(barsText) && /pts/i.test(barsText);
              })()`,
              { timeout: 15000, interval: 150, label: 'R986 StandingsRaceReplay mounted' },
            )
            .catch(() => false),
        );

      if (raceMounted) {
        const raceState = await client.evaluate(`(async () => {
          const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
          const root = document.querySelector('[data-testid="standings-race-replay"]');
          if (!root) return { ok: false, reason: 'root missing' };

          const readHeading = () =>
            (root.querySelector('[data-testid="standings-race-heading"]')?.textContent || '')
              .replace(/\\s+/g, ' ')
              .trim();
          const slider = root.querySelector('input[type="range"][aria-label="Matchday scrubber"]');
          const prevBtn = root.querySelector('button[aria-label="Previous matchday"]');
          const nextBtn = root.querySelector('button[aria-label="Next matchday"]');
          if (!slider || !prevBtn || !nextBtn) {
            return { ok: false, reason: 'replay controls missing' };
          }

          const initialHeading = readHeading();
          const initialMd = Number(slider.value);

          // Step back one matchday
          prevBtn.click();
          await tick();
          const afterPrevMd = Number(slider.value);
          const afterPrevHeading = readHeading();

          // Step forward back to initial matchday
          nextBtn.click();
          await tick();
          const afterNextMd = Number(slider.value);

          // Scrub slider to Matchday 1
          const valueSetter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            'value',
          )?.set;
          if (valueSetter) {
            valueSetter.call(slider, '1');
          } else {
            slider.value = '1';
          }
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          slider.dispatchEvent(new Event('change', { bubbles: true }));
          await tick();
          const afterScrubMd = Number(slider.value);
          const afterScrubHeading = readHeading();

          // Toggle playback speed (2x) and focus mode (Top 10)
          const speed2x = [...root.querySelectorAll('[role="group"][aria-label="Playback speed"] button')].find(
            (b) => (b.textContent || '').trim() === '2x',
          );
          if (speed2x) {
            speed2x.click();
            await tick();
          }
          const speed2xPressed = speed2x?.getAttribute('aria-pressed') === 'true';

          const top10Btn = [...root.querySelectorAll('[role="group"][aria-label="Standings race focus"] button')].find(
            (b) => /Top 10/i.test(b.textContent || ''),
          );
          if (top10Btn) {
            top10Btn.click();
            await tick();
          }
          const top10Pressed = top10Btn?.getAttribute('aria-pressed') === 'true';

          // Start and immediately pause playback so no timers remain running
          const playBtn = [...root.querySelectorAll('button')].find((b) =>
            /^Play$/i.test((b.textContent || '').trim()),
          );
          let toggledPause = false;
          if (playBtn) {
            playBtn.click();
            await tick();
            const pauseBtn = [...root.querySelectorAll('button')].find((b) =>
              /^Pause$/i.test((b.textContent || '').trim()),
            );
            toggledPause = Boolean(pauseBtn);
            if (pauseBtn) {
              pauseBtn.click();
              await tick();
            }
          }

          const barsText = (
            root.querySelector('[data-testid="standings-race-bars"]')?.innerText || ''
          ).replace(/\\s+/g, ' ');
          const hasSeededClubs =
            /Arsenal/i.test(barsText) && /Liverpool|Manchester City|Nottingham Forest/i.test(barsText);

          return {
            ok: Boolean(
              initialMd >= 2 &&
                afterPrevMd === initialMd - 1 &&
                afterNextMd === initialMd &&
                afterScrubMd === 1 &&
                /Matchday 1 of/i.test(afterScrubHeading) &&
                speed2xPressed &&
                top10Pressed &&
                toggledPause &&
                hasSeededClubs,
            ),
            initialHeading,
            initialMd,
            afterPrevMd,
            afterPrevHeading,
            afterNextMd,
            afterScrubMd,
            afterScrubHeading,
            speed2xPressed,
            top10Pressed,
            toggledPause,
            hasSeededClubs,
          };
        })()`);

        const boundary = await hasErrorBoundary(client);
        raceOk = Boolean(raceState?.ok && !boundary);
        raceDetail = boundary
          ? 'AppErrorBoundary rendered'
          : `md=${raceState?.initialMd}->${raceState?.afterPrevMd}->${raceState?.afterNextMd}, scrub=${raceState?.afterScrubMd}, 2x=${raceState?.speed2xPressed}, top10=${raceState?.top10Pressed}, playPause=${raceState?.toggledPause}`;
      } else {
        raceDetail = `openedSeasonCharts=${openedSeasonCharts}, chartModeGroupReady=${chartModeGroupReady}, clickedStandingsRace=${clickedStandingsRace}, raceMounted=${raceMounted}`;
      }
    }

    check(
      'R949/R950: Standings Race Replay renders seeded clubs and updates matchday via scrubber and playback controls',
      raceOk,
      raceDetail,
    );

    // -------------------------------------------------------------------------
    // 2. Elo Power Rating in LeagueTrajectoryChart
    // -------------------------------------------------------------------------
    let eloOk = false;
    let eloDetail = 'Elo Power Rating mode button not available';

    if (leagueReady) {
      const clickedElo = await clickModeButton(
        client,
        'Season trajectory chart mode',
        'Elo Power Rating',
      );
      const eloMounted =
        clickedElo &&
        Boolean(
          await client
            .waitFor(
              `(() => {
                const chart = document.querySelector('[data-testid="league-trajectory-chart"]');
                const baseline = document.querySelector('[data-testid="elo-baseline-1500"]');
                const tooltip = document.querySelector('[data-testid="trajectory-tooltip"]');
                if (!chart || !baseline || !tooltip) return false;
                const tooltipText = (tooltip.innerText || '').replace(/\\s+/g, ' ');
                return /Arsenal/i.test(tooltipText) && /\\b1[3-7]\\d\\d\\b/.test(tooltipText);
              })()`,
              { timeout: 10000, interval: 150, label: 'R986 Elo Power Rating chart mounted' },
            )
            .catch(() => false),
        );

      if (eloMounted) {
        const eloState = await client.evaluate(`(async () => {
          const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
          const chart = document.querySelector('[data-testid="league-trajectory-chart"]');
          const baseline = document.querySelector('[data-testid="elo-baseline-1500"]');
          const tooltip = document.querySelector('[data-testid="trajectory-tooltip"]');
          if (!chart || !baseline || !tooltip) return { ok: false, reason: 'missing Elo elements' };

          const readMd = () => {
            const m = (tooltip.innerText || '').match(/Matchday\\s+(\\d+)/i);
            return m ? Number(m[1]) : null;
          };

          const initialMd = readMd();
          const prevBtn = chart.querySelector('button[aria-label="Previous matchday"]');
          const nextBtn = chart.querySelector('button[aria-label="Next matchday"]');
          if (!prevBtn || !nextBtn || !initialMd || initialMd < 2) {
            return { ok: false, reason: 'stepper or initialMd unavailable', initialMd };
          }

          prevBtn.click();
          await tick();
          const afterPrevMd = readMd();

          nextBtn.click();
          await tick();
          const afterNextMd = readMd();

          const chartText = (chart.innerText || '').replace(/\\s+/g, ' ');
          const hasBaselineLegend = /1500 league baseline/i.test(chartText);
          const tooltipText = (tooltip.innerText || '').replace(/\\s+/g, ' ');

          return {
            ok: Boolean(
              afterPrevMd === initialMd - 1 &&
                afterNextMd === initialMd &&
                hasBaselineLegend &&
                /Arsenal/i.test(tooltipText),
            ),
            initialMd,
            afterPrevMd,
            afterNextMd,
            hasBaselineLegend,
            tooltipPreview: tooltipText.slice(0, 90),
          };
        })()`);

        const boundary = await hasErrorBoundary(client);
        eloOk = Boolean(eloState?.ok && !boundary);
        eloDetail = boundary
          ? 'AppErrorBoundary rendered'
          : `md=${eloState?.initialMd}->${eloState?.afterPrevMd}->${eloState?.afterNextMd}, baselineLegend=${eloState?.hasBaselineLegend}`;
      } else {
        eloDetail = `clickedElo=${clickedElo}, eloMounted=${eloMounted}`;
      }
    }

    check(
      'R949/R950: Elo Power Rating renders 1500 baseline, seeded club ratings, and interactive matchday focus',
      eloOk,
      eloDetail,
    );

    // -------------------------------------------------------------------------
    // 3. Match of the Season: pin in Match Log -> verify Season Recap Overview + reload
    // -------------------------------------------------------------------------
    const matchesUrl = new URL('?tab=matches&panel=matches', args.url).toString();
    await client.navigate(matchesUrl, 0);

    const matchLogReady = Boolean(
      await client
        .waitFor(
          `(() => {
            if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
            const toggles = [...document.querySelectorAll('[data-purpose="match-of-the-season-toggle"]')].filter(
              (el) => el.getClientRects().length > 0,
            );
            return toggles.length > 0 && /vs Chelsea/i.test(document.querySelector('main')?.innerText || '');
          })()`,
          { timeout: 15000, interval: 150, label: 'R986 Match Log cards ready' },
        )
        .catch(() => false),
    );

    let motsOk = false;
    let motsDetail = 'Match Log did not mount';

    if (matchLogReady) {
      const pinnedChelsea = Boolean(
        await client.evaluate(`(() => {
          const cards = [...document.querySelectorAll('[data-testid="match-log-card-save-status"]')]
            .map((el) => el.parentElement)
            .filter(Boolean);
          const chelseaCard = cards.find((c) => /vs Chelsea/i.test(c.innerText || ''));
          if (!chelseaCard) return false;
          const toggle = [...chelseaCard.querySelectorAll('[data-purpose="match-of-the-season-toggle"]')].find(
            (b) => b.getClientRects().length > 0,
          );
          if (!toggle) return false;
          toggle.click();
          return true;
        })()`),
      );

      const badgeVisible =
        pinnedChelsea &&
        Boolean(
          await client
            .waitFor(
              `(() => {
                const badge = document.querySelector('[data-testid="match-of-the-season-badge"]');
                const stored = localStorage.getItem(${JSON.stringify(STATE_KEY)}) || '';
                return Boolean(badge && stored.includes('"isMatchOfTheSeason":true'));
              })()`,
              {
                timeout: 10000,
                interval: 150,
                label: 'R986 Match of the Season badge & storage flush',
              },
            )
            .catch(() => false),
        );

      // Navigate to Season Recap Overview and verify spotlight reflects Chelsea 2-1
      const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
      let spotlightBeforeReload = false;
      let spotlightAfterReload = false;

      if (badgeVisible) {
        await client.navigate(journeyUrl, 0);
        spotlightBeforeReload = Boolean(
          await client
            .waitFor(
              `(() => {
                if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
                const el = document.querySelector('[data-purpose="season-recap-match-of-the-season"]');
                if (!el) return false;
                const text = (el.innerText || '').replace(/\\s+/g, ' ');
                return /Chelsea/i.test(text) && /2-1/.test(text) && /Pinned from Match Log/i.test(text);
              })()`,
              {
                timeout: 15000,
                interval: 150,
                label: 'R986 Season Recap Match of the Season card',
              },
            )
            .catch(() => false),
        );

        // Reload page and confirm persistence
        if (spotlightBeforeReload) {
          await reloadAndWaitHydrated(client, 'R986 post-pin reload hydration');
          await client.navigate(journeyUrl, 0);
          spotlightAfterReload = Boolean(
            await client
              .waitFor(
                `(() => {
                  const el = document.querySelector('[data-purpose="season-recap-match-of-the-season"]');
                  if (!el) return false;
                  const text = (el.innerText || '').replace(/\\s+/g, ' ');
                  return /Chelsea/i.test(text) && /2-1/.test(text);
                })()`,
                {
                  timeout: 15000,
                  interval: 150,
                  label: 'R986 Season Recap Match of the Season persisted after reload',
                },
              )
              .catch(() => false),
          );
        }
      }

      const boundary = await hasErrorBoundary(client);
      motsOk = Boolean(
        pinnedChelsea && badgeVisible && spotlightBeforeReload && spotlightAfterReload && !boundary,
      );
      motsDetail = boundary
        ? 'AppErrorBoundary rendered'
        : `pinned=${pinnedChelsea}, badge=${badgeVisible}, recap=${spotlightBeforeReload}, afterReload=${spotlightAfterReload}`;
    }

    check(
      'R949/R950: Match of the Season pin badge syncs to Season Recap spotlight and persists across reload',
      motsOk,
      motsDetail,
    );

    // -------------------------------------------------------------------------
    // 4. Match Prep Rematch Memory: save manager note for upcoming opponent -> Tactics Match Prep
    // -------------------------------------------------------------------------
    await client.navigate(matchesUrl, 0);
    const forestCardReady = Boolean(
      await client
        .waitFor(
          `(() => {
            if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
            const cards = [...document.querySelectorAll('[data-testid="match-log-card-save-status"]')]
              .map((el) => el.parentElement)
              .filter(Boolean);
            return cards.some((c) => /vs Nottingham Forest/i.test(c.innerText || ''));
          })()`,
          { timeout: 15000, interval: 150, label: 'R986 Nottingham Forest match card ready' },
        )
        .catch(() => false),
    );

    const rematchNoteText = `R986-${profile.name}: Press their back three early and attack the far post.`;
    let rematchOk = false;
    let rematchDetail = 'Nottingham Forest match card did not render';

    if (forestCardReady) {
      const openedNoteForm = Boolean(
        await client.evaluate(`(() => {
          const cards = [...document.querySelectorAll('[data-testid="match-log-card-save-status"]')]
            .map((el) => el.parentElement)
            .filter(Boolean);
          const card = cards.find((c) => /vs Nottingham Forest/i.test(c.innerText || ''));
          if (!card) return false;
          const strip = card.querySelector('[data-purpose="manager-note-strip"]');
          const addBtn = strip
            ? [...strip.querySelectorAll('button')].find((b) =>
                /Add Note|Edit Note/i.test(b.textContent || ''),
              )
            : null;
          if (!addBtn) return false;
          addBtn.click();
          return true;
        })()`),
      );

      const noteInputReady =
        openedNoteForm &&
        Boolean(
          await client
            .waitFor(
              `Boolean(document.querySelector('[data-purpose="inline-manager-note-form"] input[aria-label="Manager Note"]'))`,
              { timeout: 8000, interval: 100, label: 'R986 inline manager note input ready' },
            )
            .catch(() => false),
        );

      let noteSaved = false;
      if (noteInputReady) {
        const typed = await setInputValue(
          client,
          '[data-purpose="inline-manager-note-form"] input[aria-label="Manager Note"]',
          rematchNoteText,
        );
        const submitted =
          typed &&
          Boolean(
            await client.evaluate(`(() => {
              const form = document.querySelector('[data-purpose="inline-manager-note-form"]');
              if (!form) return false;
              const saveBtn = form.querySelector('button[type="submit"]');
              if (!saveBtn) return false;
              saveBtn.click();
              return true;
            })()`),
          );
        noteSaved =
          submitted &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const stored = localStorage.getItem(${JSON.stringify(STATE_KEY)}) || '';
                  const stripTexts = [...document.querySelectorAll('[data-purpose="manager-note-strip"]')]
                    .map((el) => el.innerText || '')
                    .join(' ');
                  return (
                    stored.includes(${JSON.stringify(rematchNoteText)}) &&
                    stripTexts.includes(${JSON.stringify(rematchNoteText)})
                  );
                })()`,
                { timeout: 10000, interval: 150, label: 'R986 manager note saved & persisted' },
              )
              .catch(() => false),
          );
      }

      let bannerRendered = false;
      if (noteSaved) {
        const prepUrl = new URL('?tab=tactics&panel=prep', args.url).toString();
        await client.navigate(prepUrl, 0);
        bannerRendered = Boolean(
          await client
            .waitFor(
              `(() => {
                if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
                const banner = document.querySelector('[data-testid="match-prep-rematch-memory"]');
                if (!banner) return false;
                const text = (banner.innerText || '').replace(/\\s+/g, ' ');
                return (
                  /Rematch Memory/i.test(text) &&
                  /W\\s*2-0/.test(text) &&
                  text.includes(${JSON.stringify(rematchNoteText)})
                );
              })()`,
              {
                timeout: 15000,
                interval: 150,
                label: 'R986 Match Prep Rematch Memory banner rendered',
              },
            )
            .catch(() => false),
        );
      }

      const boundary = await hasErrorBoundary(client);
      rematchOk = Boolean(
        openedNoteForm && noteInputReady && noteSaved && bannerRendered && !boundary,
      );
      rematchDetail = boundary
        ? 'AppErrorBoundary rendered'
        : `opened=${openedNoteForm}, input=${noteInputReady}, saved=${noteSaved}, banner=${bannerRendered}`;
    }

    check(
      'R949/R950: Match Log manager note surfaces in Tactics Match Prep Rematch Memory banner',
      rematchOk,
      rematchDetail,
    );
  } finally {
    // Restore default built-in seed so downstream scenarios start from clean state
    await seedAndReload(client, seedJson, 'R986 cleanup hydration');
  }
}
