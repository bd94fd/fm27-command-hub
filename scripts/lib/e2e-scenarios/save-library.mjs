/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: R604 Save Library multi-career switching with reload
 * persistence, two-step per-save deletion, and Demo Mode read-only isolation.
 */

import { hasErrorBoundary, seedAndReload } from './helpers.mjs';

const SAVE_CACHE_DB_NAME = 'fm27_command_hub_save_cache_v1';
const SAVE_CACHE_DB_VERSION = 4;
const ARSENAL_KEY = 'r604-e2e-arsenal-2026-11-15';
const BRIGHTON_KEY = 'r604-e2e-brighton-2026-11-18';
const SECOND_CLUB = 'Brighton & Hove Albion';

function makeDecodedCareerPayload({
  clubUid,
  clubName,
  saveName,
  gameDateIso,
  gameDateDmy,
  players,
}) {
  return {
    meta: {
      game: 'FM27',
      build: '27.1.0',
      knownBuild: true,
      saveName,
      gameDateIso,
      gameDateDmy,
      clubUid,
      clubName,
      clubCountry: 'England',
      clubReputation: 8400,
      managerName: 'E2E Manager',
      balance: 68500000,
      fmsaveVersion: '0.24.0',
      fileName: saveName,
      fileSizeMb: 42.5,
      decodedAtIso: '2026-11-18T10:00:00.000Z',
    },
    clubUid,
    players: players.map((p) => ({
      uid: p.uid,
      name: p.name,
      position: p.position,
      age: p.age,
      nation: p.nation,
      abilityStars: 3.5,
      potentialStars: 4.0,
      personalityLabel: 'Fairly Professional',
      condition: 94,
      sharpness: 92,
      wagePw: p.wagePw,
      expires: '2028-06-30',
      onLoan: false,
      teamSlot: 0,
      apps: '10',
      goals: 2,
      assists: 1,
      attributes: {
        pace: 14,
        acceleration: 14,
        stamina: 15,
        passing: 14,
        tackling: 13,
        finishing: 13,
        decisions: 14,
        composure: 14,
        determination: 15,
        leadership: 12,
      },
    })),
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    leagueStanding: null,
    finances: {
      month: '2026-11',
      balance: 68500000,
      wagePayrollWeekly: 1450000,
      wageBudgetWeekly: 1750000,
      transferBudgetRemaining: 32000000,
    },
    activeInjuries: [],
    tactics: [],
    mentoring: [],
  };
}

async function seedTwoCareersInIndexedDb(client) {
  const arsenalPayload = makeDecodedCareerPayload({
    clubUid: 602,
    clubName: 'Arsenal',
    saveName: 'Arsenal_2026_11_15.fm',
    gameDateIso: '2026-11-15',
    gameDateDmy: '15/11/2026',
    players: [
      { uid: 7001, name: 'David Raya', position: 'GK', age: 30, nation: 'Spain', wagePw: 110000 },
      {
        uid: 7002,
        name: 'William Saliba',
        position: 'D (C)',
        age: 25,
        nation: 'France',
        wagePw: 190000,
      },
      {
        uid: 7003,
        name: 'Bukayo Saka',
        position: 'AM (R)',
        age: 25,
        nation: 'England',
        wagePw: 260000,
      },
    ],
  });

  const brightonPayload = makeDecodedCareerPayload({
    clubUid: 618,
    clubName: SECOND_CLUB,
    saveName: 'Brighton_2026_11_18.fm',
    gameDateIso: '2026-11-18',
    gameDateDmy: '18/11/2026',
    players: [
      {
        uid: 8001,
        name: 'Bart Verbruggen',
        position: 'GK',
        age: 24,
        nation: 'Netherlands',
        wagePw: 65000,
      },
      {
        uid: 8002,
        name: 'Lewis Dunk',
        position: 'D (C)',
        age: 34,
        nation: 'England',
        wagePw: 85000,
      },
      {
        uid: 8003,
        name: 'Kaoru Mitoma',
        position: 'AM (L)',
        age: 29,
        nation: 'Japan',
        wagePw: 95000,
      },
      {
        uid: 8004,
        name: 'Carlos Baleba',
        position: 'DM',
        age: 22,
        nation: 'Cameroon',
        wagePw: 70000,
      },
    ],
  });

  const libraryEntries = [
    {
      id: ARSENAL_KEY,
      cacheKey: ARSENAL_KEY,
      clubName: 'Arsenal',
      divisionName: 'Premier League',
      inGameDate: '2026-11-15',
      saveFileName: 'Arsenal_2026_11_15.fm',
      fileSizeBytes: 44564480,
      syncMode: 'full',
      lastOpenedAt: '2026-11-18T11:00:00.000Z',
      cachedAt: '2026-11-18T11:00:00.000Z',
    },
    {
      id: BRIGHTON_KEY,
      cacheKey: BRIGHTON_KEY,
      clubName: SECOND_CLUB,
      divisionName: 'Premier League',
      inGameDate: '2026-11-18',
      saveFileName: 'Brighton_2026_11_18.fm',
      fileSizeBytes: 39845888,
      syncMode: 'full',
      lastOpenedAt: '2026-11-18T10:30:00.000Z',
      cachedAt: '2026-11-18T10:30:00.000Z',
    },
  ];

  const records = [
    { key: ARSENAL_KEY, cachedAt: '2026-11-18T11:00:00.000Z', payload: arsenalPayload },
    { key: BRIGHTON_KEY, cachedAt: '2026-11-18T10:30:00.000Z', payload: brightonPayload },
  ];

  return Boolean(
    await client.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)}, ${SAVE_CACHE_DB_VERSION});
        req.onupgradeneeded = () => {
          const d = req.result;
          const tx = req.transaction;
          const ensure = (name, idx, path) => {
            const store = d.objectStoreNames.contains(name) ? tx.objectStore(name) : d.createObjectStore(name);
            if (!store.indexNames.contains(idx)) store.createIndex(idx, path, { unique: false });
          };
          ensure('parsed_saves', 'by_cached_at', 'cachedAt');
          ensure('snapshot_history', 'by_captured_at', 'capturedAt');
          ensure('chronicle_chapters', 'by_club_scope', 'clubScope');
          ensure('save_library_index', 'by_last_opened_at', 'lastOpenedAt');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['parsed_saves', 'save_library_index'], 'readwrite');
        const parsedStore = tx.objectStore('parsed_saves');
        const indexStore = tx.objectStore('save_library_index');
        parsedStore.clear();
        indexStore.clear();
        for (const rec of ${JSON.stringify(records)}) {
          parsedStore.put(rec, rec.key);
        }
        for (const entry of ${JSON.stringify(libraryEntries)}) {
          indexStore.put(entry, entry.cacheKey);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      db.close();
      return true;
    })()`),
  );
}

async function clearSaveLibraryStores(client) {
  await client
    .evaluate(
      `(async () => {
      const db = await new Promise((resolve) => {
        const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)});
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
      if (!db) return false;
      const stores = ['parsed_saves', 'save_library_index'].filter((s) =>
        db.objectStoreNames.contains(s),
      );
      if (stores.length > 0) {
        await new Promise((resolve) => {
          const tx = db.transaction(stores, 'readwrite');
          for (const s of stores) tx.objectStore(s).clear();
          tx.oncomplete = tx.onerror = tx.onabort = () => resolve(true);
        });
      }
      db.close();
      return true;
    })()`,
    )
    .catch(() => null);
}

async function openSaveLibraryDrawer(client, profileName) {
  if (profileName === 'desktop') {
    const clicked = Boolean(
      await client.evaluate(`(() => {
        const btn = document.querySelector('header button[aria-label*="open Save Library"]');
        if (!btn || btn.getClientRects().length === 0) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!clicked) return false;
  } else {
    const openedMore = Boolean(
      await client.evaluate(`(() => {
        if (document.getElementById('mobile-more-sheet')) return true;
        const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
        if (menuBtn && menuBtn.getClientRects().length > 0) {
          menuBtn.click();
          return true;
        }
        return false;
      })()`),
    );
    if (!openedMore) return false;
    const sheetReady = Boolean(
      await client
        .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
          timeout: 8000,
          interval: 100,
          label: 'mobile More sheet for Save Library',
        })
        .catch(() => false),
    );
    if (!sheetReady) return false;
    const clickedLib = Boolean(
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        const btn = sheet
          ? [...sheet.querySelectorAll('button')].find((b) =>
              /Save Library/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            )
          : null;
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!clickedLib) return false;
  }

  return Boolean(
    await client
      .waitFor(
        `(() => {
          const drawer = document.getElementById('save-library-drawer');
          return Boolean(drawer && !/Loading saved careers/i.test(drawer.innerText || ''));
        })()`,
        { timeout: 12000, interval: 150, label: 'SaveLibraryDrawer rendered' },
      )
      .catch(() => false),
  );
}

async function closeSaveLibraryDrawer(client) {
  await client.evaluate(`(() => {
    const btn = document.querySelector('#save-library-drawer button[aria-label="Close Save Library"]');
    if (btn) btn.click();
  })()`);
  await client
    .waitFor(`!document.getElementById('save-library-drawer')`, {
      timeout: 8000,
      interval: 100,
      label: 'SaveLibraryDrawer closed',
    })
    .catch(() => false);
}

export async function runSaveLibraryScenario({ client, profile, args, seedJson, check }) {
  try {
    await seedAndReload(client, seedJson, 'clean Arsenal seed before Save Library scenario');
    const seededIdb = await seedTwoCareersInIndexedDb(client);

    let drawerOpenedWithTwo = false;
    let switchedToSecondCareer = false;
    let persistedAfterReload = false;
    let twoStepDeleteOk = false;
    let demoIsolationOk = false;

    if (seededIdb) {
      const opened = await openSaveLibraryDrawer(client, profile.name);
      if (opened) {
        const cardsCount = Number(
          await client.evaluate(
            `document.querySelectorAll('#save-library-drawer [data-save-library-card]').length`,
          ),
        );
        drawerOpenedWithTwo = cardsCount === 2;

        // Switch to Brighton & Hove Albion
        if (drawerOpenedWithTwo) {
          const clickedOpen = Boolean(
            await client.evaluate(`(() => {
              const btn = document.querySelector(
                '#save-library-drawer button[aria-label=${JSON.stringify(`Open ${SECOND_CLUB}`)}]',
              );
              if (!btn || btn.disabled) return false;
              btn.click();
              return true;
            })()`),
          );
          if (clickedOpen) {
            switchedToSecondCareer = Boolean(
              await client
                .waitFor(
                  `(() => {
                    const closed = !document.getElementById('save-library-drawer');
                    const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
                    return closed && text.includes(${JSON.stringify(SECOND_CLUB)});
                  })()`,
                  { timeout: 15000, interval: 200, label: 'switched active career to Brighton' },
                )
                .catch(() => false),
            );
          }
        }

        // Reload and verify Brighton persists
        if (switchedToSecondCareer) {
          await client
            .waitFor(
              `(() => {
                try {
                  const raw = localStorage.getItem('fm27_command_hub_state_v1') || '';
                  return raw.includes(${JSON.stringify(SECOND_CLUB)});
                } catch {
                  return false;
                }
              })()`,
              { timeout: 8000, interval: 150, label: 'switched career flushed to storage' },
            )
            .catch(() => false);
          await new Promise((r) => setTimeout(r, 500));
          await client.evaluate(`window.__fm27ReloadPending = true; true;`).catch(() => null);
          await client.send('Page.reload', { ignoreCache: true });
          persistedAfterReload = Boolean(
            await client
              .waitFor(
                `(() => {
                  if (window.__fm27ReloadPending) return false;
                  const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
                  return text.includes(${JSON.stringify(SECOND_CLUB)});
                })()`,
                { timeout: 20000, interval: 200, label: 'switched career persists after reload' },
              )
              .catch(() => false),
          );
        }

        // Two-step deletion of cached Arsenal career
        if (persistedAfterReload) {
          const reopened = await openSaveLibraryDrawer(client, profile.name);
          if (reopened) {
            const armed = Boolean(
              await client.evaluate(`(() => {
                const btn = document.querySelector('#save-library-drawer button[aria-label="Remove Arsenal"]');
                if (!btn || btn.disabled) return false;
                btn.click();
                return true;
              })()`),
            );
            const confirmVisible =
              armed &&
              Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const drawer = document.getElementById('save-library-drawer');
                      if (!drawer) return false;
                      return [...drawer.querySelectorAll('button')].some((b) =>
                        /Confirm Remove\\?/i.test(b.textContent || ''),
                      );
                    })()`,
                    {
                      timeout: 8000,
                      interval: 100,
                      label: 'Save Library two-step Confirm Remove?',
                    },
                  )
                  .catch(() => false),
              );
            if (confirmVisible) {
              await client.evaluate(`(() => {
                const drawer = document.getElementById('save-library-drawer');
                const btn = drawer
                  ? [...drawer.querySelectorAll('button')].find((b) =>
                      /Confirm Remove\\?/i.test(b.textContent || ''),
                    )
                  : null;
                if (btn) btn.click();
              })()`);
              twoStepDeleteOk = Boolean(
                await client
                  .waitFor(
                    `document.querySelectorAll('#save-library-drawer [data-save-library-card]').length === 1 && !document.querySelector('#save-library-drawer [data-save-library-card="${ARSENAL_KEY}"]')`,
                    { timeout: 10000, interval: 150, label: 'Arsenal removed from Save Library' },
                  )
                  .catch(() => false),
              );
            }
            await closeSaveLibraryDrawer(client);
          }
        }

        // Demo Mode isolation: enter Demo Mode, open Save Library, verify read-only notice & disabled actions
        if (twoStepDeleteOk) {
          const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
          await client.navigate(journeyUrl, 0);
          const enteredDemo = Boolean(
            await client
              .waitFor(
                `(() => {
                  const btn = [...document.querySelectorAll('main button')].find(
                    (b) =>
                      !b.disabled &&
                      b.getClientRects().length > 0 &&
                      /Try Sample Club/i.test(b.textContent || ''),
                  );
                  if (!btn) return false;
                  btn.click();
                  return true;
                })()`,
                {
                  timeout: 15000,
                  interval: 200,
                  label: 'Try Sample Club for Save Library Demo check',
                },
              )
              .catch(() => false),
          );
          const demoBannerUp =
            enteredDemo &&
            Boolean(
              await client
                .waitFor(
                  `[...document.querySelectorAll('[data-demo-mode-banner]')].some((el) => el.getClientRects().length > 0)`,
                  {
                    timeout: 12000,
                    interval: 150,
                    label: 'Demo Mode banner active for Save Library',
                  },
                )
                .catch(() => false),
            );
          if (demoBannerUp) {
            const openedInDemo = await openSaveLibraryDrawer(client, profile.name);
            if (openedInDemo) {
              const demoState = await client.evaluate(`(() => {
                const drawer = document.getElementById('save-library-drawer');
                if (!drawer) return null;
                const notice = drawer.querySelector('[data-testid="save-library-demo-notice"]');
                const removeBtn = drawer.querySelector(
                  'button[aria-label=${JSON.stringify(`Remove ${SECOND_CLUB}`)}]',
                );
                const openBtn = drawer.querySelector(
                  'button[aria-label=${JSON.stringify(`Open ${SECOND_CLUB}`)}]',
                );
                const exitBtn = [...drawer.querySelectorAll('button')].find((b) =>
                  /Exit Demo Mode/i.test(b.textContent || ''),
                );
                return {
                  hasNotice: Boolean(notice && notice.getClientRects().length > 0),
                  removeDisabled: Boolean(removeBtn?.disabled),
                  openDisabled: Boolean(openBtn?.disabled),
                  cardCount: drawer.querySelectorAll('[data-save-library-card]').length,
                  hasExit: Boolean(exitBtn),
                };
              })()`);
              if (
                demoState?.hasNotice &&
                demoState.removeDisabled &&
                demoState.openDisabled &&
                demoState.cardCount === 1 &&
                demoState.hasExit
              ) {
                await client.evaluate(`(() => {
                  const drawer = document.getElementById('save-library-drawer');
                  const exitBtn = drawer
                    ? [...drawer.querySelectorAll('button')].find((b) =>
                        /Exit Demo Mode/i.test(b.textContent || ''),
                      )
                    : null;
                  if (exitBtn) exitBtn.click();
                })()`);
                demoIsolationOk = Boolean(
                  await client
                    .waitFor(
                      `(() => {
                        const visibleBanner = [...document.querySelectorAll('[data-demo-mode-banner]')].some(
                          (el) => el.getClientRects().length > 0,
                        );
                        const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
                        return !visibleBanner && text.includes(${JSON.stringify(SECOND_CLUB)});
                      })()`,
                      { timeout: 15000, interval: 200, label: 'Demo exit preserves cached career' },
                    )
                    .catch(() => false),
                );
              } else {
                await closeSaveLibraryDrawer(client);
              }
            }
          }
        }
      }
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'R604 Save Library switches careers across reload, enforces two-step deletion, and isolates Demo Mode',
      Boolean(
        seededIdb &&
        drawerOpenedWithTwo &&
        switchedToSecondCareer &&
        persistedAfterReload &&
        twoStepDeleteOk &&
        demoIsolationOk &&
        !boundary,
      ),
      boundary
        ? 'AppErrorBoundary rendered'
        : `seeded=${seededIdb}, twoCards=${drawerOpenedWithTwo}, switched=${switchedToSecondCareer}, persisted=${persistedAfterReload}, deleted=${twoStepDeleteOk}, demoIsolated=${demoIsolationOk}`,
    );
  } finally {
    await clearSaveLibraryStores(client);
    await seedAndReload(client, seedJson, 're-seed Arsenal after Save Library scenario');
  }
}
