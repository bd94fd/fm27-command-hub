/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Save Chronicle chapter edit, undo toast recovery,
 * and IndexedDB persistence across a full page reload (R454/R465).
 */

import { withFetchStub } from '../browser.mjs';
import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  SEEDED_HYDRATED_EXPR,
  setInputValue,
} from './helpers.mjs';

export async function runSaveChronicleScenario({ client, profile, args, seedJson, check }) {
  const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
  await client.navigate(journeyUrl, 0);

  const chronicleReady = Boolean(
    await client
      .waitFor(
        `(() => {
          const section = document.querySelector('section[aria-label="Save Chronicle"]');
          return Boolean(section && !/Loading Save Chronicle/i.test(section.innerText || ''));
        })()`,
        { timeout: 15000, interval: 200, label: 'Save Chronicle panel ready' },
      )
      .catch(() => false),
  );

  const chapterTitle = `R512 North London Run-In (${profile.name})`;
  let chapterSaved = false;
  let undoRecovered = false;
  let persistedAcrossReload = false;

  if (chronicleReady) {
    const added = Boolean(
      await client.evaluate(`(() => {
        const section = document.querySelector('section[aria-label="Save Chronicle"]');
        if (!section) return false;
        const btn = [...section.querySelectorAll('button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            /Start First Chapter|Add Chapter/i.test(b.textContent || ''),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );

    const editorReady =
      added &&
      Boolean(
        await client
          .waitFor(`Boolean(document.getElementById('chronicle-chapter-title'))`, {
            timeout: 10000,
            interval: 150,
            label: 'Save Chronicle chapter title editor',
          })
          .catch(() => false),
      );

    if (editorReady) {
      const typed = await setInputValue(client, '#chronicle-chapter-title', chapterTitle);
      if (typed) {
        await client.evaluate(`(() => {
          const section = document.querySelector('section[aria-label="Save Chronicle"]');
          const btn = section
            ? [...section.querySelectorAll('button')].find((b) =>
                /Save Chapter/i.test(b.textContent || ''),
              )
            : null;
          if (btn) btn.click();
        })()`);

        chapterSaved = Boolean(
          await client
            .waitFor(
              `(() => {
                const section = document.querySelector('section[aria-label="Save Chronicle"]');
                const timeline = document.querySelector('section[aria-label="Chapter timeline"]');
                if (!section || !timeline) return false;
                const hasTitle = (timeline.innerText || '').includes(${JSON.stringify(chapterTitle)});
                const hasSavedBadge = /\\bSaved\\b/.test(section.innerText || '') && !/\\bUnsaved\\b|\\bSaving/.test(section.innerText || '');
                return hasTitle && hasSavedBadge;
              })()`,
              { timeout: 10000, interval: 150, label: 'Save Chronicle chapter saved in IndexedDB' },
            )
            .catch(() => false),
        );
      }
    }
  }

  if (chapterSaved) {
    // Delete the chapter and recover via Undo toast
    const deleted = Boolean(
      await client.evaluate(`(() => {
        const timeline = document.querySelector('section[aria-label="Chapter timeline"]');
        if (!timeline) return false;
        const btn = [...timeline.querySelectorAll('button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            /^Delete\\b/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );

    const undoToastVisible =
      deleted &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const buttons = [...document.querySelectorAll('button')].filter(
                (b) => b.getClientRects().length > 0,
              );
              return buttons.some((b) => /^Undo$/i.test((b.textContent || '').trim()));
            })()`,
            { timeout: 10000, interval: 100, label: 'Save Chronicle Undo toast button' },
          )
          .catch(() => false),
      );

    if (undoToastVisible) {
      await client.evaluate(`(() => {
        const btn = [...document.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /^Undo$/i.test((b.textContent || '').trim()),
        );
        if (btn) btn.click();
      })()`);

      undoRecovered = Boolean(
        await client
          .waitFor(
            `(() => {
              const timeline = document.querySelector('section[aria-label="Chapter timeline"]');
              return Boolean(timeline && (timeline.innerText || '').includes(${JSON.stringify(chapterTitle)}));
            })()`,
            {
              timeout: 10000,
              interval: 150,
              label: 'Save Chronicle chapter restored by Undo toast',
            },
          )
          .catch(() => false),
      );
    }
  }

  if (undoRecovered) {
    // Reload the page and confirm IndexedDB persistence
    await reloadAndWaitHydrated(client, 'hydration after Save Chronicle reload');
    await client.navigate(journeyUrl, 0);
    persistedAcrossReload = Boolean(
      await client
        .waitFor(
          `(() => {
            const timeline = document.querySelector('section[aria-label="Chapter timeline"]');
            return Boolean(timeline && (timeline.innerText || '').includes(${JSON.stringify(chapterTitle)}));
          })()`,
          { timeout: 15000, interval: 200, label: 'Save Chronicle chapter persisted in IndexedDB' },
        )
        .catch(() => false),
    );
  }

  const boundary = await hasErrorBoundary(client);
  check(
    'Save Chronicle edits chapter, recovers via Undo toast, and persists in IndexedDB across reload',
    Boolean(chapterSaved && undoRecovered && persistedAcrossReload && !boundary),
    boundary
      ? 'AppErrorBoundary rendered'
      : `saved=${chapterSaved}, undoRecovered=${undoRecovered}, reloaded=${persistedAcrossReload}`,
  );

  // R716: BestXiPitchCard + SaveSnapshotDiffPanel Former Players + SquadProgressionView Include Departed
  let bestXiOk = false;
  let formerDiffOk = false;
  let formerDiffDetail = '';
  let progressionDepartedOk = false;
  let progressionDetail = '';
  try {
    // 1. Verify BestXiPitchCard renders in Season Recap Best XI Lab tab on Journey panel (already on journeyUrl)
    bestXiOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const bestXiTab = [...document.querySelectorAll('main [role="tab"], main button')].find(
              (b) => b.getClientRects().length > 0 && /Best XI Lab/i.test(b.textContent || ''),
            );
            if (bestXiTab && bestXiTab.getAttribute('aria-selected') !== 'true') {
              bestXiTab.click();
            }
            const card = document.querySelector('[data-testid*="best-xi"], [aria-label="Best XI view mode"]');
            const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return Boolean(
              card &&
              /David Raya|William Saliba|Martin Odegaard|Bukayo Saka/i.test(mainText),
            );
          })()`,
          { timeout: 12000, interval: 200, label: 'R716 BestXiPitchCard populated' },
        )
        .catch(() => false),
    );

    // 2. Seed two SaveHistoryPoint records into IDB (`snapshot_history`) + two ProgressionSnapshots into localStorage
    const parsedSeed = JSON.parse(seedJson);
    const formerPlayers = parsedSeed?.hydratedFmSave?.formerPlayers || [];
    const currentPlayers = (parsedSeed?.players || []).map((p, idx) => ({
      uid: p.uid || 1001 + idx,
      name: p.name,
      position: p.position,
      age: p.age,
      ability: p.ability,
      potential: p.potential,
      marketValue: 40000000,
      marketValueState: 'ok',
      wagePw: p.wagePw,
      expires: p.expires,
      rating: p.rating,
      goals: p.goals,
      assists: p.assists,
      minutes: p.minutes,
      teamType: p.teamType,
      ownerTeamType: p.ownerTeamType,
    }));
    const formerCompact = formerPlayers.map((fp) => ({
      uid: fp.uid,
      name: fp.name,
      position: fp.position,
      age: fp.age,
      ability: fp.ability || 3.5,
      potential: 4.0,
      marketValue: fp.marketValue ?? null,
      marketValueState: fp.marketValueState ?? 'ok',
      wagePw: fp.wagePw ?? 65000,
      rating: fp.seasonStats?.averageRating ?? null,
      goals: fp.seasonStats?.goals ?? 0,
      assists: fp.seasonStats?.assists ?? 0,
      minutes: fp.seasonStats?.minutes ?? 0,
      teamType: 0,
      ownerTeamType: 0,
    }));

    const previousClubPoint = {
      cacheKey: 'r883_seed_snap_sociedad',
      saveName: 'RealSociedad_2026_05_20.fm',
      inGameDate: '2026-05-20',
      seasonLabel: '2025/26',
      clubName: 'Real Sociedad',
      capturedAt: '2026-05-20T12:00:00.000Z',
      balance: '£64.2M',
      balanceNum: 64200000,
      wagePayrollWeekly: 1420000,
      wageBudgetWeekly: 1550000,
      transferBudgetRemaining: 28000000,
      leaguePosition: 4,
      played: 38,
      won: 20,
      drawn: 8,
      lost: 10,
      points: 68,
      players: currentPlayers.slice(0, 5),
    };
    const earlierPoint = {
      cacheKey: 'r716_seed_snap_1',
      saveName: 'Arsenal_2026_08_15.fm',
      inGameDate: '2026-08-15',
      seasonLabel: '2026/27',
      clubName: 'Arsenal',
      capturedAt: '2026-08-15T12:00:00.000Z',
      balance: '£108.0M',
      balanceNum: 108000000,
      wagePayrollWeekly: 3350000,
      wageBudgetWeekly: 3460000,
      transferBudgetRemaining: 62000000,
      leaguePosition: 2,
      played: 1,
      won: 1,
      drawn: 0,
      lost: 0,
      points: 3,
      players: [...currentPlayers, ...formerCompact],
    };
    const latestPoint = {
      cacheKey: 'r716_seed_snap_2',
      saveName: 'Arsenal_2026_11_15.fm',
      inGameDate: '2026-11-15',
      seasonLabel: '2026/27',
      clubName: 'Arsenal',
      capturedAt: '2026-11-15T12:00:00.000Z',
      balance: '£112.4M',
      balanceNum: 112400000,
      wagePayrollWeekly: 3250000,
      wageBudgetWeekly: 3460000,
      transferBudgetRemaining: 55000000,
      leaguePosition: 1,
      played: 12,
      won: 10,
      drawn: 1,
      lost: 1,
      points: 31,
      formerPlayers,
      players: currentPlayers,
    };

    const progEarlierPlayers = {};
    for (const [idx, p] of (parsedSeed?.players || []).slice(0, 6).entries()) {
      const uid = p.uid || 1001 + idx;
      progEarlierPlayers[uid] = {
        uid,
        name: p.name,
        position: p.position,
        age: p.age,
        abilityStars: p.ability,
        potentialStars: p.potential,
        attributes: { ...(p.attributes || {}), passing: 14, pace: 14, decisions: 14 },
      };
    }
    progEarlierPlayers[2001] = {
      uid: 2001,
      name: 'Emile Smith Rowe',
      position: 'AM (LC), M (C)',
      age: 26,
      abilityStars: 3.5,
      potentialStars: 4.0,
      attributes: { passing: 13, dribbling: 14, vision: 13, pace: 14, decisions: 13 },
    };
    const progEarlier = {
      capturedAt: '2026-08-15T12:00:00.000Z',
      saveDate: '2026-08-15',
      clubName: 'Arsenal',
      players: progEarlierPlayers,
    };
    const progLatestPlayers = {};
    for (const [idx, p] of (parsedSeed?.players || []).slice(0, 6).entries()) {
      const uid = p.uid || 1001 + idx;
      progLatestPlayers[uid] = {
        uid,
        name: p.name,
        position: p.position,
        age: p.age,
        abilityStars: p.ability,
        potentialStars: p.potential,
        attributes: { ...(p.attributes || {}), passing: 16, pace: 15, decisions: 16 },
      };
    }
    const progLatest = {
      capturedAt: '2026-11-15T12:00:00.000Z',
      saveDate: '2026-11-15',
      clubName: 'Arsenal',
      players: progLatestPlayers,
      formerPlayers: {
        2001: {
          uid: 2001,
          name: 'Emile Smith Rowe',
          position: 'AM (LC), M (C)',
          age: 26,
          status: 'at_new_club',
          currentClub: 'Fulham',
          onLoan: false,
          isFreeAgent: false,
          abilityStars: 3.5,
          attributes: { passing: 15, dribbling: 16, vision: 15, pace: 14, decisions: 15 },
        },
      },
    };

    await client.evaluate(`(async () => {
      localStorage.setItem(
        'fm27_command_hub_progression_archive_v1',
        JSON.stringify(${JSON.stringify([progEarlier, progLatest])}),
      );
      await new Promise((resolve) => {
        let settled = false;
        const finish = (v) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(v);
        };
        const timer = setTimeout(() => finish(false), 5000);
        try {
          const req = indexedDB.open('fm27_command_hub_save_cache_v1', 4);
          req.onblocked = () => finish(false);
          req.onupgradeneeded = () => {
            try {
              const db = req.result;
              if (!db.objectStoreNames.contains('snapshot_history')) {
                const st = db.createObjectStore('snapshot_history');
                st.createIndex('by_captured_at', 'capturedAt');
              }
            } catch {
              finish(false);
            }
          };
          req.onerror = () => finish(false);
          req.onsuccess = () => {
            try {
              const db = req.result;
              if (!db.objectStoreNames.contains('snapshot_history')) {
                db.close();
                finish(false);
                return;
              }
              const tx = db.transaction(['snapshot_history'], 'readwrite');
              const store = tx.objectStore('snapshot_history');
              store.put(${JSON.stringify(previousClubPoint)}, ${JSON.stringify(previousClubPoint.cacheKey)});
              store.put(${JSON.stringify(earlierPoint)}, ${JSON.stringify(earlierPoint.cacheKey)});
              store.put(${JSON.stringify(latestPoint)}, ${JSON.stringify(latestPoint.cacheKey)});
              tx.oncomplete = () => { db.close(); finish(true); };
              tx.onerror = () => { db.close(); finish(false); };
              tx.onabort = () => { db.close(); finish(false); };
            } catch {
              finish(false);
            }
          };
        } catch {
          finish(false);
        }
      });
      return true;
    })()`);

    // Reload onto Hub Journey panel with /api/fm27/journey-report stubbed to 200 so SaveSnapshotDiffPanel loads cleanly
    await withFetchStub(
      client,
      {
        urlPattern: '*/api/fm27/journey-report*',
        status: 200,
        body: JSON.stringify({
          briefing: {
            headline: 'R716 seeded journey comparison summary.',
            journeyArc: 'Arsenal sustained strong form across the two seeded snapshots.',
            whatImproved: ['Points climbed from 3 to 31.'],
            whatWorsened: ['Transfer budget edged down from £62M to £55M.'],
            thingsToNote: ['Former players tracked cleanly in snapshot diff.'],
            tacticalEvolution: '4-3-3 DM Wide remained steady.',
            governanceAndPromisesAudit: 'Zero promises at risk.',
            priorityNextActions: ['Monitor squad rotation ahead of winter fixtures.'],
          },
        }),
      },
      async () => {
        await reloadAndWaitHydrated(client, 'hydration after R716 snapshot history seed');

        const formerTabClicked = Boolean(
          await client
            .waitFor(
              `(() => {
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) => b.getClientRects().length > 0 && /Former Players\\s*\\(\\d+\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
              { timeout: 15000, interval: 200, label: 'SaveSnapshotDiffPanel Former Players tab' },
            )
            .catch(() => false),
        );

        if (formerTabClicked) {
          const formerState = await client
            .waitFor(
              `(() => {
                const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                const hasPlayers =
                  /Emile Smith Rowe/i.test(text) &&
                  /Fulham/i.test(text) &&
                  /Fabio Vieira/i.test(text) &&
                  /Eddie Nketiah/i.test(text);
                const hasFilters = /At New Club/i.test(text) && /On Loan/i.test(text) && /Free Agent/i.test(text);
                return hasPlayers && hasFilters;
              })()`,
              {
                timeout: 10000,
                interval: 150,
                label: 'SaveSnapshotDiffPanel Former Players content & filters',
              },
            )
            .catch(() => false);
          formerDiffOk = Boolean(formerState);
        }

        // R883: Verify SaveChroniclePanel multi-club All Clubs scope, Road to Here strip, spell filter, and Show all spells
        const allClubsClicked = Boolean(
          await client
            .waitFor(
              `(() => {
                const group = document.querySelector('[role="group"][aria-label="Chronicle scope"]');
                if (!group) return false;
                const btn = [...group.querySelectorAll('button')].find(
                  (b) => b.getClientRects().length > 0 && /All Clubs/i.test(b.textContent || ''),
                );
                if (!btn) return false;
                btn.scrollIntoView({ block: 'center' });
                btn.click();
                return true;
              })()`,
              { timeout: 12000, interval: 150, label: 'R883 All Clubs scope toggle' },
            )
            .catch(() => false),
        );

        let roadToHereOk = false;
        let spellFilterOk = false;
        let showAllSpellsOk = false;
        if (allClubsClicked) {
          roadToHereOk = Boolean(
            await client
              .waitFor(
                `(() => {
                  const spellsGroup = document.querySelector('[role="group"][aria-label="Career spells filter"]');
                  if (!spellsGroup || spellsGroup.getClientRects().length === 0) return false;
                  const text = (spellsGroup.innerText || '').replace(/\\s+/g, ' ');
                  const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                  return (
                    /Road to Here/i.test(mainText) &&
                    /Real Sociedad/i.test(text) &&
                    /Arsenal/i.test(text)
                  );
                })()`,
                { timeout: 10000, interval: 150, label: 'R883 Road to Here multi-club spells' },
              )
              .catch(() => false),
          );

          if (roadToHereOk) {
            const clickedSpell = Boolean(
              await client.evaluate(`(() => {
                const spellsGroup = document.querySelector('[role="group"][aria-label="Career spells filter"]');
                if (!spellsGroup) return false;
                const btn = [...spellsGroup.querySelectorAll('button')].find(
                  (b) => b.getClientRects().length > 0 && /Real Sociedad/i.test(b.textContent || ''),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`),
            );
            spellFilterOk =
              clickedSpell &&
              Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const resetBtn = [...document.querySelectorAll('main button')].find(
                        (b) => b.getClientRects().length > 0 && /Show all spells/i.test(b.textContent || ''),
                      );
                      return Boolean(resetBtn);
                    })()`,
                    { timeout: 8000, interval: 150, label: 'R883 Show all spells button appears' },
                  )
                  .catch(() => false),
              );

            if (spellFilterOk) {
              await client.evaluate(`(() => {
                const resetBtn = [...document.querySelectorAll('main button')].find(
                  (b) => b.getClientRects().length > 0 && /Show all spells/i.test(b.textContent || ''),
                );
                if (resetBtn) resetBtn.click();
              })()`);
              showAllSpellsOk = Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const resetBtn = [...document.querySelectorAll('main button')].find(
                        (b) => b.getClientRects().length > 0 && /Show all spells/i.test(b.textContent || ''),
                      );
                      return !resetBtn;
                    })()`,
                    { timeout: 8000, interval: 150, label: 'R883 Show all spells clears filter' },
                  )
                  .catch(() => false),
              );
            }
          }
        }
        const r883Boundary = await hasErrorBoundary(client);
        check(
          'R883 Save Chronicle All Clubs scope renders Road to Here multi-club spells, filters by spell, and resets via Show all spells',
          Boolean(
            allClubsClicked && roadToHereOk && spellFilterOk && showAllSpellsOk && !r883Boundary,
          ),
          r883Boundary
            ? 'AppErrorBoundary rendered'
            : `allClubs=${allClubsClicked}, roadToHere=${roadToHereOk}, spellFilter=${spellFilterOk}, showAll=${showAllSpellsOk}`,
        );
        formerDiffDetail = `tabClicked=${formerTabClicked}, content=${formerDiffOk}`;

        // Navigate away from Journey while /api/fm27/journey-report stub is still active,
        // and wait for the new Progression document to commit & hydrate so SaveSnapshotDiffPanel
        // is completely unmounted before Fetch.disable tears down interception.
        const progressionUrl = new URL('?tab=squad&panel=progression', args.url).toString();
        await client.navigate(progressionUrl, 0);
        await client.waitFor(
          `new URLSearchParams(location.search).get('panel') === 'progression' && Boolean(${SEEDED_HYDRATED_EXPR})`,
          {
            timeout: 20000,
            interval: 150,
            label: 'Squad Progression panel hydrated before disabling journey-report stub',
          },
        );
      },
    );

    // 3. On Squad Progression view, toggle Include Departed
    const toggledDeparted = Boolean(
      await client
        .waitFor(
          `(() => {
            const btn = [...document.querySelectorAll('main button')].find(
              (b) => b.getClientRects().length > 0 && /Include Departed\\s*\\(\\d+\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            );
            if (!btn) return false;
            if (btn.getAttribute('aria-pressed') !== 'true') btn.click();
            return true;
          })()`,
          { timeout: 15000, interval: 200, label: 'SquadProgressionView Include Departed toggle' },
        )
        .catch(() => false),
    );

    if (toggledDeparted) {
      progressionDepartedOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
              return /Emile Smith Rowe/i.test(text) && /\\bLeft\\b|Fulham/i.test(text);
            })()`,
            {
              timeout: 10000,
              interval: 150,
              label: 'SquadProgressionView departed player row rendered',
            },
          )
          .catch(() => false),
      );
    }
    progressionDetail = `toggled=${toggledDeparted}, rendered=${progressionDepartedOk}`;

    const r716Boundary = await hasErrorBoundary(client);
    check(
      'R716 BestXiPitchCard, SaveSnapshotDiffPanel Former Players tab, and SquadProgressionView Include Departed render populated diffs',
      Boolean(bestXiOk && formerDiffOk && progressionDepartedOk && !r716Boundary),
      r716Boundary
        ? 'AppErrorBoundary rendered'
        : `bestXi=${bestXiOk}, formerDiff=(${formerDiffDetail}), progression=(${progressionDetail})`,
    );
  } finally {
    await client
      .evaluate(
        `(async () => {
          const playersTab = [...document.querySelectorAll('main [role="tab"], main button')].find(
            (b) => b.getClientRects().length > 0 && /^Players$/i.test((b.textContent || '').trim()),
          );
          if (playersTab) playersTab.click();
          try { localStorage.removeItem('fm27_command_hub_progression_archive_v1'); } catch {}
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, 3000);
            try {
              const req = indexedDB.open('fm27_command_hub_save_cache_v1', 4);
              req.onsuccess = () => {
                try {
                  const db = req.result;
                  if (db.objectStoreNames.contains('snapshot_history')) {
                    const tx = db.transaction(['snapshot_history'], 'readwrite');
                    tx.objectStore('snapshot_history').delete('r716_seed_snap_1');
                    tx.objectStore('snapshot_history').delete('r716_seed_snap_2');
                    tx.oncomplete = () => { db.close(); clearTimeout(timer); resolve(true); };
                    tx.onerror = tx.onabort = () => { db.close(); clearTimeout(timer); resolve(false); };
                  } else {
                    db.close();
                    clearTimeout(timer);
                    resolve(false);
                  }
                } catch { clearTimeout(timer); resolve(false); }
              };
              req.onerror = req.onblocked = () => { clearTimeout(timer); resolve(false); };
            } catch { clearTimeout(timer); resolve(false); }
          });
        })()`,
      )
      .catch(() => null);
    await client.navigate(args.url, 0).catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after Save Chronicle & R716 scenario');
  }
}
