/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Mid-flight AI request cancellation via
 * `useCancellableAiRequest` on `/api/fm27/match-debrief` (`MatchLogArchive`)
 * and `/api/fm27/journey-report` (`SaveSnapshotDiffPanel`) using CDP
 * `withFetchStub` and deterministic promise barriers (R726).
 */

import { withFetchStub } from '../browser.mjs';
import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  selectSubTabDeterministic,
  selectTabDeterministic,
} from './helpers.mjs';

const SAVE_CACHE_DB_NAME = 'fm27_command_hub_save_cache_v1';
const SAVE_CACHE_DB_VERSION = 4;

function createDeferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function seedTwoJourneySnapshotsInIndexedDb(client, seedJson) {
  const parsed = JSON.parse(seedJson);
  const players = Array.isArray(parsed.players) ? parsed.players : [];
  const matches = Array.isArray(parsed.matches) ? parsed.matches : [];
  const basePlayers = players.map((p) => ({
    uid: p.uid ?? p.id,
    name: p.name,
    position: p.position || 'MC',
    age: p.age ?? 24,
    apps: String(Math.max(1, Number.parseInt(String(p.apps ?? '6'), 10) - 4)),
    goals: Math.max(0, (Number(p.goals) || 0) - 1),
    assists: Math.max(0, (Number(p.assists) || 0) - 1),
    avgRating: Math.max(6.4, Number(p.avgRating || 7.0) - 0.15),
    wagePw: Number(p.wagePw) || 85000,
    condition: 94,
    sharpness: 92,
  }));
  const latestPlayers = players.map((p) => ({
    uid: p.uid ?? p.id,
    name: p.name,
    position: p.position || 'MC',
    age: p.age ?? 24,
    apps: String(p.apps ?? '10'),
    goals: Number(p.goals) || 1,
    assists: Number(p.assists) || 1,
    avgRating: Number(p.avgRating || 7.2),
    wagePw: Number(p.wagePw) || 85000,
    condition: 95,
    sharpness: 95,
  }));

  const snapshots = [
    {
      cacheKey: 'r726-e2e-arsenal-sep',
      saveName: 'Arsenal_2026_09_15.fm',
      inGameDate: '2026-09-15',
      seasonLabel: '2026/27',
      clubName: 'Arsenal',
      capturedAt: '2026-09-15T10:00:00.000Z',
      balance: '£64.0M',
      balanceNum: 64000000,
      monthlyBurnRate: -1200000,
      wagePayrollWeekly: 1480000,
      wageBudgetWeekly: 1750000,
      leaguePosition: 3,
      played: 6,
      won: 4,
      drawn: 1,
      lost: 1,
      points: 13,
      goalsFor: 12,
      goalsAgainst: 5,
      xgFor: 10.8,
      xgAgainst: 4.9,
      tacticName: 'Control Possession 4-3-3',
      tacticFormation: '4-3-3 DM Wide',
      tacticMentality: 'Positive',
      activeInjuriesCount: 2,
      activeSuspensionsCount: 0,
      promisesAtRiskCount: 1,
      managerExpires: '2028-06-30',
      players: basePlayers,
      matches: matches.slice(0, Math.max(1, Math.floor(matches.length / 2))),
    },
    {
      cacheKey: 'r726-e2e-arsenal-nov',
      saveName: 'Arsenal_2026_11_15.fm',
      inGameDate: '2026-11-15',
      seasonLabel: '2026/27',
      clubName: 'Arsenal',
      capturedAt: '2026-11-15T10:00:00.000Z',
      balance: '£68.5M',
      balanceNum: 68500000,
      monthlyBurnRate: -850000,
      wagePayrollWeekly: 1495000,
      wageBudgetWeekly: 1750000,
      leaguePosition: 1,
      played: 12,
      won: 9,
      drawn: 2,
      lost: 1,
      points: 29,
      goalsFor: 27,
      goalsAgainst: 9,
      xgFor: 24.6,
      xgAgainst: 8.7,
      tacticName: 'Control Possession 4-3-3',
      tacticFormation: '4-3-3 DM Wide',
      tacticMentality: 'Positive',
      activeInjuriesCount: 1,
      activeSuspensionsCount: 0,
      promisesAtRiskCount: 0,
      managerExpires: '2028-06-30',
      players: latestPlayers,
      matches,
    },
  ];

  return Boolean(
    await client.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)}, ${SAVE_CACHE_DB_VERSION});
        req.onupgradeneeded = () => {
          const d = req.result;
          const tx = req.transaction;
          const ensure = (name, idx, path) => {
            const store = d.objectStoreNames.contains(name)
              ? tx.objectStore(name)
              : d.createObjectStore(name);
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
        const tx = db.transaction(['parsed_saves', 'snapshot_history'], 'readwrite');
        tx.objectStore('parsed_saves').clear();
        const histStore = tx.objectStore('snapshot_history');
        histStore.clear();
        for (const snap of ${JSON.stringify(snapshots)}) {
          histStore.put(snap, snap.cacheKey);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      db.close();
      return true;
    })()`),
  );
}

async function clearSaveCacheDb(client) {
  await client
    .evaluate(
      `(async () => {
      try {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)}, ${SAVE_CACHE_DB_VERSION});
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const stores = [...db.objectStoreNames];
        if (stores.length > 0) {
          await new Promise((resolve) => {
            const tx = db.transaction(stores, 'readwrite');
            for (const s of stores) tx.objectStore(s).clear();
            tx.oncomplete = tx.onerror = tx.onabort = () => resolve(true);
          });
        }
        db.close();
      } catch {}
      return true;
    })()`,
    )
    .catch(() => null);
}

async function openFirstMatchDebrief(client) {
  const clicked = Boolean(
    await client.evaluate(`(() => {
      const main = document.querySelector('main');
      if (!main) return false;
      const btn = [...main.querySelectorAll('button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /^(Post-Match Debrief|Debrief)$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
  if (!clicked) return false;

  return Boolean(
    await client
      .waitFor(
        `(() => {
          const main = document.querySelector('main');
          if (!main) return false;
          return [...main.querySelectorAll('button')].some(
            (b) =>
              b.getClientRects().length > 0 &&
              /Deep AI Debrief/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
        })()`,
        { timeout: 10000, interval: 150, label: 'Deep AI Debrief button visible' },
      )
      .catch(() => false),
  );
}

async function hasInlineAiErrorBanner(client) {
  return Boolean(
    await client.evaluate(`(() => {
      const alerts = [...document.querySelectorAll('main [role="alert"]')];
      return alerts.some((el) =>
        /could not complete|unavailable|failed|error|retry|AbortError/i.test(
          (el.innerText || '').replace(/\\s+/g, ' '),
        ),
      );
    })()`),
  );
}

export async function runCancellableAiRequestsScenario({ client, profile, args, seedJson, check }) {
  try {
    await seedAndReload(client, seedJson, 'clean Arsenal seed before Cancellable AI scenario');

    // -------------------------------------------------------------------------
    // Part A: /api/fm27/match-debrief mid-flight abort on unmount + 200 recovery
    // -------------------------------------------------------------------------
    const debriefConsoleBaseline = client.consoleErrors.length;
    const debriefStaleMarker = `R726-STALE-DEBRIEF-${profile.name}`;
    const debriefRecoveryMarker = `R726-DEBRIEF-RECOVERY-OK-${profile.name}`;
    let debriefFirstIntercepted = false;
    let debriefAbortedCleanly = false;
    let debriefRecoveryRendered = false;

    const onMatches = await selectTabDeterministic(client, 'Matches');
    const debriefOpened = onMatches && (await openFirstMatchDebrief(client));

    if (debriefOpened) {
      const firstReqStarted = createDeferred();
      const releaseFirstReq = createDeferred();
      let requestCount = 0;

      await withFetchStub(
        client,
        {
          urlPattern: '*api/fm27/match-debrief*',
          onRequest: async (_params, controls) => {
            requestCount += 1;
            if (requestCount === 1) {
              firstReqStarted.resolve();
              await releaseFirstReq.promise;
              // Abort cleanly after the component has already unmounted.
              await controls.fail('Aborted');
              return;
            }
            await controls.fulfillJson(
              {
                headlineVerdict: `${debriefRecoveryMarker}: Controlled half-space progression secured the result.`,
                xgAndExecutionAudit:
                  'Shot quality stayed disciplined with sustained central box entries.',
                primaryTacticalFlaws: [
                  'Right-side rest defence left brief transition lanes after minute 65.',
                ],
                subOptimalRoleCombinations: [
                  'Overlap timing occasionally compressed the right half-space.',
                ],
                inGameAdjustmentRecommendations: [
                  'Hold the weak-side full-back deeper once protecting a one-goal lead.',
                ],
              },
              200,
            );
          },
        },
        async () => {
          try {
            const clickedDeep = Boolean(
              await client.evaluate(`(() => {
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) =>
                    !b.disabled &&
                    b.getClientRects().length > 0 &&
                    /Deep AI Debrief/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`),
            );

            if (clickedDeep) {
              const raceResult = await Promise.race([
                firstReqStarted.promise.then(() => 'intercepted'),
                new Promise((resolve) => setTimeout(() => resolve('timeout'), 10000)),
              ]);
              debriefFirstIntercepted = raceResult === 'intercepted';
            }

            // Trigger unmount of MatchLogArchive while /api/fm27/match-debrief is held mid-flight.
            const switchedAway =
              debriefFirstIntercepted && (await selectTabDeterministic(client, 'Squad'));
            releaseFirstReq.resolve();

            if (switchedAway) {
              const returnedToMatches = await selectTabDeterministic(client, 'Matches');
              const reopenedDebrief = returnedToMatches && (await openFirstMatchDebrief(client));
              const hasErrBanner = await hasInlineAiErrorBanner(client);
              const hasStaleText = Boolean(
                await client.evaluate(
                  `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(debriefStaleMarker)})`,
                ),
              );
              const newConsole = client.consoleErrors.slice(debriefConsoleBaseline);
              const hasAbortConsoleErr = newConsole.some((msg) => /AbortError|aborted/i.test(msg));
              debriefAbortedCleanly = Boolean(
                reopenedDebrief && !hasErrBanner && !hasStaleText && !hasAbortConsoleErr,
              );

              if (debriefAbortedCleanly) {
                const clickedSecond = Boolean(
                  await client.evaluate(`(() => {
                    const btn = [...document.querySelectorAll('main button')].find(
                      (b) =>
                        !b.disabled &&
                        b.getClientRects().length > 0 &&
                        /Deep AI Debrief/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                    );
                    if (!btn) return false;
                    btn.click();
                    return true;
                  })()`),
                );
                if (clickedSecond) {
                  debriefRecoveryRendered = Boolean(
                    await client
                      .waitFor(
                        `(() => {
                          const text = document.querySelector('main')?.innerText || '';
                          return text.includes(${JSON.stringify(debriefRecoveryMarker)});
                        })()`,
                        {
                          timeout: 12000,
                          interval: 150,
                          label: 'Match debrief HTTP 200 recovery renders cleanly',
                        },
                      )
                      .catch(() => false),
                  );
                }
              }
            }
          } finally {
            releaseFirstReq.resolve();
          }
        },
      );
    }

    const debriefBoundary = await hasErrorBoundary(client);
    const debriefConsoleErrors = client.consoleErrors.slice(debriefConsoleBaseline);
    check(
      'MatchLogArchive aborts mid-flight /api/fm27/match-debrief on unmount without AbortError or stale banners and recovers on HTTP 200',
      Boolean(
        debriefOpened &&
        debriefFirstIntercepted &&
        debriefAbortedCleanly &&
        debriefRecoveryRendered &&
        debriefConsoleErrors.length === 0 &&
        !debriefBoundary,
      ),
      `opened=${debriefOpened}, intercepted=${debriefFirstIntercepted}, cleanAbort=${debriefAbortedCleanly}, recovered=${debriefRecoveryRendered}, consoleErrs=${debriefConsoleErrors.length}`,
    );

    // -------------------------------------------------------------------------
    // Part B: /api/fm27/journey-report mid-flight abort on unmount + 200 recovery
    // -------------------------------------------------------------------------
    const journeyConsoleBaseline = client.consoleErrors.length;
    const journeyRecoveryMarker = `R726-JOURNEY-RECOVERY-OK-${profile.name}`;
    let journeyFirstIntercepted = false;
    let journeyAbortedCleanly = false;
    let journeyRecoveryRendered = false;

    const snapshotsSeeded = await seedTwoJourneySnapshotsInIndexedDb(client, seedJson);
    if (snapshotsSeeded) {
      // Reload once so the module-level saveCache snapshot history cache reads the newly seeded IDB entries.
      await reloadAndWaitHydrated(client, 'hydration after seeding Journey snapshots in IndexedDB');
      const firstJourneyStarted = createDeferred();
      const releaseFirstJourney = createDeferred();
      const secondJourneyStarted = createDeferred();
      let journeyReqCount = 0;

      const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
      const openHubJourneyPanel = async () => {
        if (profile.name === 'desktop') {
          const onHub = await selectTabDeterministic(client, 'Hub');
          if (!onHub) return false;
          const onJourneySubTab = await selectSubTabDeterministic(client, 'Journey', 'Hub Journey');
          if (!onJourneySubTab) return false;
        } else {
          await client.navigate(journeyUrl, 0);
        }
        return Boolean(
          await client
            .waitFor(
              `(document.querySelector('main')?.innerText || '').includes('AI Career Journey Narrative')`,
              {
                timeout: 15000,
                interval: 150,
                label: 'SaveSnapshotDiffPanel AI Career Journey Narrative ready',
              },
            )
            .catch(() => false),
        );
      };

      await withFetchStub(
        client,
        {
          urlPattern: '*api/fm27/journey-report*',
          onRequest: async (_params, controls) => {
            journeyReqCount += 1;
            if (journeyReqCount === 1) {
              firstJourneyStarted.resolve();
              await releaseFirstJourney.promise;
              await controls.fail('Aborted');
              return;
            }
            secondJourneyStarted.resolve();
            await controls.fulfillJson(
              {
                briefing: {
                  headline: `${journeyRecoveryMarker}: Arsenal surged from 3rd to 1st with tighter defensive control.`,
                  journeyArc:
                    'Across two months the squad turned steady possession into league-leading points per match.',
                  whatImproved: ['League points climbed from 13 to 29 with +18 goal difference.'],
                  whatWorsened: ['Weekly wage payroll edged upward slightly during the run-in.'],
                  thingsToNote: ['Injury load fell from 2 active injuries down to 1.'],
                  tacticalEvolution:
                    '4-3-3 DM Wide maintained high xG output while tightening xGA.',
                  governanceAndPromisesAudit:
                    'Zero promises remain at risk entering the winter fixture block.',
                  priorityNextActions: [
                    'Rotate wide forwards ahead of consecutive league and cup fixtures.',
                  ],
                },
              },
              200,
            );
          },
        },
        async () => {
          try {
            const journeyPanelReady = await openHubJourneyPanel();

            if (journeyPanelReady) {
              // Auto-trigger fires on uncached pair; fall back to manual click if needed.
              const maybeAuto = await Promise.race([
                firstJourneyStarted.promise.then(() => 'auto'),
                new Promise((resolve) => setTimeout(() => resolve('manual'), 2500)),
              ]);
              if (maybeAuto === 'manual') {
                await client.evaluate(`(() => {
                  const btn = [...document.querySelectorAll('main button')].find(
                    (b) =>
                      !b.disabled &&
                      b.getClientRects().length > 0 &&
                      /Generate AI Briefing/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  );
                  if (btn) btn.click();
                })()`);
              }

              const interceptResult = await Promise.race([
                firstJourneyStarted.promise.then(() => 'intercepted'),
                new Promise((resolve) => setTimeout(() => resolve('timeout'), 10000)),
              ]);
              journeyFirstIntercepted = interceptResult === 'intercepted';
            }

            // Unmount SaveSnapshotDiffPanel while /api/fm27/journey-report is held mid-flight.
            const switchedAway =
              journeyFirstIntercepted && (await selectTabDeterministic(client, 'Squad'));
            releaseFirstJourney.resolve();

            if (switchedAway) {
              const returnedJourneyReady = await openHubJourneyPanel();
              const hasErrBanner = await hasInlineAiErrorBanner(client);
              const newConsole = client.consoleErrors.slice(journeyConsoleBaseline);
              const hasAbortConsoleErr = newConsole.some((msg) => /AbortError|aborted/i.test(msg));
              journeyAbortedCleanly = Boolean(
                returnedJourneyReady && !hasErrBanner && !hasAbortConsoleErr,
              );

              if (journeyAbortedCleanly) {
                const secondAuto = await Promise.race([
                  secondJourneyStarted.promise.then(() => 'auto'),
                  new Promise((resolve) => setTimeout(() => resolve('manual'), 2500)),
                ]);
                if (secondAuto === 'manual') {
                  await client.evaluate(`(() => {
                    const btn = [...document.querySelectorAll('main button')].find(
                      (b) =>
                        !b.disabled &&
                        b.getClientRects().length > 0 &&
                        /Generate AI Briefing|Refresh Briefing/i.test(
                          (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                        ),
                    );
                    if (btn) btn.click();
                  })()`);
                }

                journeyRecoveryRendered = Boolean(
                  await client
                    .waitFor(
                      `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(journeyRecoveryMarker)})`,
                      {
                        timeout: 15000,
                        interval: 150,
                        label: 'Journey report HTTP 200 recovery renders cleanly',
                      },
                    )
                    .catch(() => false),
                );
              }
            }
          } finally {
            releaseFirstJourney.resolve();
          }
        },
      );
    }

    const journeyBoundary = await hasErrorBoundary(client);
    const journeyConsoleErrors = client.consoleErrors.slice(journeyConsoleBaseline);
    check(
      'SaveSnapshotDiffPanel aborts mid-flight /api/fm27/journey-report on unmount without AbortError or stale banners and recovers on HTTP 200',
      Boolean(
        snapshotsSeeded &&
        journeyFirstIntercepted &&
        journeyAbortedCleanly &&
        journeyRecoveryRendered &&
        journeyConsoleErrors.length === 0 &&
        !journeyBoundary,
      ),
      `seeded=${snapshotsSeeded}, intercepted=${journeyFirstIntercepted}, cleanAbort=${journeyAbortedCleanly}, recovered=${journeyRecoveryRendered}, consoleErrs=${journeyConsoleErrors.length}`,
    );
  } finally {
    await clearSaveCacheDb(client);
    await client.navigate(args.url, 0).catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after Cancellable AI scenario');
  }
}
