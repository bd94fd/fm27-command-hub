/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R774):
 *   A. HubAccessModal 401 unlock flow (Escape dismissal, rejected-token alert,
 *      valid token retry + localStorage persistence + 200 replay)
 *   B. `x-fm27-session-id` header scoping strictly to `/api/fm27/tactical-chat`,
 *      `/api/fm27/match-debrief`, and `/api/fm27/journey-report` (absent on
 *      non-AI routes such as `/api/fm27/decode-status` and `/api/fm27/decode-save/init`)
 *   C. Invalid `.fm` file pre-validation rejection copy without AppErrorBoundary
 *   D. Online HTTP `503` on `/api/fm27/decode-save/init` falling back cleanly to
 *      the local browser worker (`/fm-save-worker.js`) without AppErrorBoundary
 */

import { withExpectedErrors, withFetchStub } from '../browser.mjs';
import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  selectSubTabDeterministic,
  selectTabDeterministic,
} from './helpers.mjs';

const HUB_TOKEN_KEY = 'fm27_hub_access_token_v1';
const USAGE_SIGNALS_KEY = 'fm27_usage_signals_v1';
const DECODE_TARGET_KEY = 'fm27_decode_target_v1';
const VALID_HUB_TOKEN = 'r774-valid-hub-token';
const SAVE_CACHE_DB_NAME = 'fm27_command_hub_save_cache_v1';
const SAVE_CACHE_DB_VERSION = 4;

function normalizeHeaders(rawHeaders) {
  const out = {};
  if (!rawHeaders || typeof rawHeaders !== 'object') return out;
  for (const [k, v] of Object.entries(rawHeaders)) {
    out[String(k).toLowerCase()] = String(v);
  }
  return out;
}

async function seedTwoJourneySnapshots(client, seedJson) {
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
      cacheKey: 'r774-e2e-arsenal-sep',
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
      cacheKey: 'r774-e2e-arsenal-nov',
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

async function openAnalystView(client, profile, args) {
  if (profile.name === 'desktop') {
    const onHub = await selectTabDeterministic(client, 'Hub');
    if (!onHub) return false;
    await selectSubTabDeterministic(client, 'Analyst', 'Hub Analyst').catch(() => false);
  } else {
    const analystUrl = new URL('?tab=sync&panel=analyst', args.url).toString();
    await client.navigate(analystUrl, 0);
  }
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const ta = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          return Boolean(ta && !ta.disabled && ta.getClientRects().length > 0);
        })()`,
        { timeout: 15000, interval: 150, label: 'Analyst composer textarea ready' },
      )
      .catch(() => false),
  );
}

async function sendAnalystPrompt(client, prompt) {
  const typed = Boolean(
    await client.evaluate(`(() => {
      const ta = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
      if (!ta || ta.disabled) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(ta, ${JSON.stringify(prompt)});
      else ta.value = ${JSON.stringify(prompt)};
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`),
  );
  if (!typed) return false;
  const readyToClick = Boolean(
    await client
      .waitFor(
        `(() => {
          const ta = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          const btn = document.querySelector('button[aria-label="Send message"]');
          return Boolean(ta && ta.value === ${JSON.stringify(prompt)} && btn && !btn.disabled);
        })()`,
        { timeout: 5000, interval: 50, label: 'Analyst send button enabled' },
      )
      .catch(() => false),
  );
  if (!readyToClick) return false;
  return Boolean(
    await client.evaluate(`(() => {
      const btn = document.querySelector('button[aria-label="Send message"]');
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    })()`),
  );
}

async function waitForUnlockModal(client, open, label) {
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const dialog = document.querySelector('[role="dialog"][aria-labelledby="hub-access-modal-title"]');
          return ${open ? 'Boolean(dialog && dialog.getClientRects().length > 0)' : '!dialog'};
        })()`,
        { timeout: 12000, interval: 100, label },
      )
      .catch(() => false),
  );
}

async function submitUnlockToken(client, tokenValue) {
  return Boolean(
    await client.evaluate(`(() => {
      const input = document.getElementById('hub-access-token-input');
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(input, ${JSON.stringify(tokenValue)});
      else input.value = ${JSON.stringify(tokenValue)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const form = input.closest('form');
      if (!form) return false;
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn && !submitBtn.disabled) {
        submitBtn.click();
        return true;
      }
      form.requestSubmit();
      return true;
    })()`),
  );
}

async function dispatchSyntheticFmFile(client, fileName, headerBytes, totalLength) {
  return Boolean(
    await client.evaluate(`(() => {
      const input = document.getElementById('header-quick-fm-upload');
      if (!input) return false;
      const buf = new Uint8Array(${totalLength});
      const hdr = ${JSON.stringify(headerBytes)};
      for (let i = 0; i < hdr.length && i < buf.length; i++) buf[i] = hdr[i];
      const file = new File([buf], ${JSON.stringify(fileName)}, { type: 'application/octet-stream' });
      const dt = new DataTransfer();
      dt.items.add(file);
      Object.defineProperty(input, 'files', { value: dt.files, configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`),
  );
}

export async function runHubAuthAndDecodeRecoveryScenario({
  client,
  profile,
  args,
  seedJson,
  check,
}) {
  try {
    await client.navigate(args.url, 0);
    await seedAndReload(client, seedJson, 'clean Arsenal seed before Hub Auth & Decode Recovery');
    await seedTwoJourneySnapshots(client, seedJson);
    // Clear any stored hub token, opt in to usage signals so x-fm27-session-id is sent on AI routes,
    // and select server decode target so Part D exercises the online 503 -> browser worker fallback.
    await client.evaluate(`(() => {
      localStorage.removeItem(${JSON.stringify(HUB_TOKEN_KEY)});
      localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'on');
      localStorage.setItem(${JSON.stringify(DECODE_TARGET_KEY)}, 'server');
      return true;
    })()`);
    await reloadAndWaitHydrated(client, 'hydration with usage signals enabled and no hub token');

    // -------------------------------------------------------------------------
    // Part A + B: HubAccessModal 401 unlock, Escape dismissal, rejected token
    // alert + retry, and x-fm27-session-id scoping across AI vs non-AI routes
    // -------------------------------------------------------------------------
    const capturedRequests = [];
    const unlockedMarker = `R774-UNLOCKED-OK-${profile.name}`;
    const debriefMarker = `R774-DEBRIEF-SESSION-${profile.name}`;
    const journeyMarker = `R774-JOURNEY-SESSION-${profile.name}`;

    let escapeDismissOk = false;
    let rejectedAlertOk = false;
    let unlockReplayOk = false;
    let storedTokenOk = false;
    let debriefTriggered = false;
    let journeyTriggered = false;

    await withExpectedErrors(
      client,
      { http: /\/api\/fm27\/(?:tactical-chat|match-debrief|journey-report|decode-status)/ },
      async () => {
        await withFetchStub(
          client,
          {
            patterns: [{ urlPattern: '*api/fm27/*' }],
            onRequest: async (params, controls) => {
              const reqUrl = String(params?.request?.url || '');
              let pathname = reqUrl;
              try {
                pathname = new URL(reqUrl).pathname;
              } catch {
                // keep raw url
              }
              const headers = normalizeHeaders(params?.request?.headers);
              capturedRequests.push({ pathname, headers });

              if (pathname === '/api/fm27/tactical-chat') {
                if (headers['x-hub-access-token'] !== VALID_HUB_TOKEN) {
                  await controls.fulfillJson({ error: 'Hub access token required.' }, 401);
                  return;
                }
                await controls.fulfillJson(
                  {
                    analysisMarkdown: `## ${unlockedMarker}\n\nProtected Hub unlocked and request replayed.`,
                    sourceCitations: [],
                  },
                  200,
                );
                return;
              }

              if (pathname === '/api/fm27/match-debrief') {
                await controls.fulfillJson(
                  {
                    headlineVerdict: `${debriefMarker}: Debrief session header verified.`,
                    xgAndExecutionAudit: 'Shot quality stayed disciplined.',
                    primaryTacticalFlaws: ['Minor transition gap on right flank.'],
                    subOptimalRoleCombinations: ['Overlap timing compressed half-space.'],
                    inGameAdjustmentRecommendations: ['Drop full-back into rest defence.'],
                  },
                  200,
                );
                return;
              }

              if (pathname === '/api/fm27/journey-report') {
                await controls.fulfillJson(
                  {
                    briefing: {
                      headline: `${journeyMarker}: Journey session header verified.`,
                      journeyArc: 'Consistent title pace across snapshots.',
                      whatImproved: ['Points per game rose.'],
                      whatWorsened: ['Minor wage creep.'],
                      thingsToNote: ['Squad depth steady.'],
                      tacticalEvolution: '4-3-3 DM Wide remained balanced.',
                      governanceAndPromisesAudit: 'Zero promises at risk.',
                      priorityNextActions: ['Rotate wingers for midweek fixture.'],
                    },
                  },
                  200,
                );
                return;
              }

              if (pathname === '/api/fm27/decode-status') {
                await controls.fulfillJson({ serverDecodeAvailable: true, activeUploads: 0 }, 200);
                return;
              }

              await controls.fulfillJson({ ok: true }, 200);
            },
          },
          async () => {
            const analystReady = await openAnalystView(client, profile, args);
            if (!analystReady) return;

            // Step A1: Trigger 401 -> HubAccessModal opens -> Escape dismisses cleanly
            await sendAnalystPrompt(
              client,
              `R774 escape dismiss check (${profile.name}): review pressing shape.`,
            );
            const openedFirst = await waitForUnlockModal(
              client,
              true,
              'HubAccessModal opens on 401',
            );
            if (openedFirst) {
              await client.evaluate(`(() => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                return true;
              })()`);
              escapeDismissOk = await waitForUnlockModal(
                client,
                false,
                'HubAccessModal closes on Escape',
              );
            }

            // Wait for composer to become ready again after cancelled 401
            await client
              .waitFor(
                `(() => {
                  const ta = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
                  return Boolean(ta && !ta.disabled);
                })()`,
                { timeout: 10000, interval: 150, label: 'Analyst composer ready after Escape' },
              )
              .catch(() => false);

            // Step A2: Re-trigger 401 -> submit wrong token -> hubAuthFetch records lastSubmissionRejected=true ->
            // next 401 opens modal with rejected-token alert -> submit valid token -> 200 replay + localStorage persistence
            await sendAnalystPrompt(
              client,
              `R774 wrong token check (${profile.name}): review midfield balance.`,
            );
            const openedSecond = await waitForUnlockModal(
              client,
              true,
              'HubAccessModal re-opens on second 401',
            );
            if (openedSecond) {
              await submitUnlockToken(client, 'wrong-r774-token');
              // Modal closes after the rejected retry completes; wait for composer to be ready for retry
              await waitForUnlockModal(client, false, 'HubAccessModal closes after rejected token');
              await client
                .waitFor(
                  `(() => {
                    const ta = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
                    return Boolean(ta && !ta.disabled);
                  })()`,
                  {
                    timeout: 10000,
                    interval: 150,
                    label: 'Analyst composer ready after wrong token',
                  },
                )
                .catch(() => false);

              // Trigger third 401 -> modal opens with rejectedPreviousToken=true alert banner
              await sendAnalystPrompt(
                client,
                `R774 valid token unlock (${profile.name}): review pressing traps.`,
              );
              const openedThird = await waitForUnlockModal(
                client,
                true,
                'HubAccessModal opens with rejected-token alert',
              );
              if (openedThird) {
                rejectedAlertOk = Boolean(
                  await client
                    .waitFor(
                      `(() => {
                        const dialog = document.querySelector('[role="dialog"][aria-labelledby="hub-access-modal-title"]');
                        if (!dialog) return false;
                        const alert = dialog.querySelector('[role="alert"]');
                        return Boolean(alert && /not accepted/i.test(alert.textContent || ''));
                      })()`,
                      { timeout: 10000, interval: 100, label: 'Rejected hub token alert rendered' },
                    )
                    .catch(() => false),
                );
              }

              if (rejectedAlertOk) {
                await submitUnlockToken(client, VALID_HUB_TOKEN);
                const modalClosed = await waitForUnlockModal(
                  client,
                  false,
                  'HubAccessModal closes after valid token',
                );
                const replyRendered = Boolean(
                  await client
                    .waitFor(
                      `(() => {
                        const feed = document.querySelector('[role="log"][aria-label="Tactical Analyst conversation"]');
                        return Boolean(feed && (feed.innerText || '').includes(${JSON.stringify(unlockedMarker)}));
                      })()`,
                      {
                        timeout: 12000,
                        interval: 150,
                        label: 'Unlocked Analyst 200 reply rendered',
                      },
                    )
                    .catch(() => false),
                );
                const storedToken = await client.evaluate(
                  `localStorage.getItem(${JSON.stringify(HUB_TOKEN_KEY)})`,
                );
                storedTokenOk = storedToken === VALID_HUB_TOKEN;
                unlockReplayOk = Boolean(modalClosed && replyRendered && storedTokenOk);
              }
            }

            // Step B1: Trigger /api/fm27/match-debrief on Matches tab
            const onMatches = await selectTabDeterministic(client, 'Matches');
            if (onMatches) {
              const openedDebrief = Boolean(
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
              if (openedDebrief) {
                const deepBtnReady = Boolean(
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
                if (deepBtnReady) {
                  await client.evaluate(`(() => {
                    const main = document.querySelector('main');
                    const btn = [...(main?.querySelectorAll('button') || [])].find(
                      (b) =>
                        b.getClientRects().length > 0 &&
                        /Deep AI Debrief/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                    );
                    if (btn) btn.click();
                    return Boolean(btn);
                  })()`);
                  debriefTriggered = Boolean(
                    await client
                      .waitFor(
                        `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(debriefMarker)})`,
                        { timeout: 12000, interval: 150, label: 'Match debrief 200 rendered' },
                      )
                      .catch(() => false),
                  );
                }
              }
            }

            // Step B2: Trigger /api/fm27/journey-report on Hub Journey panel WITHOUT full page reload
            // so the in-memory ephemeral tab session ID remains identical across all 3 AI routes.
            if (profile.name === 'desktop') {
              await selectTabDeterministic(client, 'Hub');
              await selectSubTabDeterministic(client, 'Journey', 'Hub Journey');
            } else {
              // Open CommandPaletteModal via Ctrl+K and jump to Save Journey in-app without page reload
              await client.evaluate(`(() => {
                document.dispatchEvent(
                  new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }),
                );
                return true;
              })()`);
              const paletteInputReady = Boolean(
                await client
                  .waitFor(
                    `Boolean(document.querySelector('[role="dialog"] input[type="search"], [role="dialog"] input[placeholder*="Search" i]'))`,
                    {
                      timeout: 6000,
                      interval: 100,
                      label: 'CommandPaletteModal search input ready',
                    },
                  )
                  .catch(() => false),
              );
              if (paletteInputReady) {
                await client.evaluate(`(() => {
                  const input = document.querySelector(
                    '[role="dialog"] input[type="search"], [role="dialog"] input[placeholder*="Search" i]',
                  );
                  if (!input) return false;
                  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                  if (setter) setter.call(input, 'Journey');
                  else input.value = 'Journey';
                  input.dispatchEvent(new Event('input', { bubbles: true }));
                  return true;
                })()`);
                await client
                  .waitFor(
                    `(() => {
                      const opt = [...document.querySelectorAll('[role="dialog"] [role="option"], [role="dialog"] button')].find(
                        (el) => /Journey/i.test(el.textContent || ''),
                      );
                      if (!opt) return false;
                      opt.click();
                      return true;
                    })()`,
                    {
                      timeout: 6000,
                      interval: 100,
                      label: 'Select Journey in CommandPaletteModal',
                    },
                  )
                  .catch(() => false);
              }
            }
            const journeyPanelReady = Boolean(
              await client
                .waitFor(
                  `(document.querySelector('main')?.innerText || '').includes('AI Career Journey Narrative')`,
                  { timeout: 12000, interval: 150, label: 'Journey panel ready' },
                )
                .catch(() => false),
            );
            if (journeyPanelReady) {
              // Auto-trigger may fire immediately; otherwise click Generate/Refresh button.
              journeyTriggered = Boolean(
                await client
                  .waitFor(
                    `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(journeyMarker)})`,
                    { timeout: 6000, interval: 150, label: 'Journey report auto-rendered' },
                  )
                  .catch(() => false),
              );
              if (!journeyTriggered) {
                await client.evaluate(`(() => {
                  const main = document.querySelector('main');
                  const btn = [...(main?.querySelectorAll('button') || [])].find(
                    (b) =>
                      !b.disabled &&
                      b.getClientRects().length > 0 &&
                      /Generate.*Journey|Refresh.*Journey|AI Journey/i.test(
                        (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                      ),
                  );
                  if (btn) btn.click();
                  return Boolean(btn);
                })()`);
                journeyTriggered = Boolean(
                  await client
                    .waitFor(
                      `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(journeyMarker)})`,
                      {
                        timeout: 12000,
                        interval: 150,
                        label: 'Journey report rendered after click',
                      },
                    )
                    .catch(() => false),
                );
              }
            }
          },
        );
      },
    );

    const chatReqs = capturedRequests.filter((r) => r.pathname === '/api/fm27/tactical-chat');
    const debriefReqs = capturedRequests.filter((r) => r.pathname === '/api/fm27/match-debrief');
    const journeyReqs = capturedRequests.filter((r) => r.pathname === '/api/fm27/journey-report');
    const chatSessionId = chatReqs.at(-1)?.headers['x-fm27-session-id'] || '';
    const debriefSessionId = debriefReqs.at(-1)?.headers['x-fm27-session-id'] || '';
    const journeySessionId = journeyReqs.at(-1)?.headers['x-fm27-session-id'] || '';
    const allThreeSessionIdsPresent = Boolean(
      chatSessionId && debriefSessionId && journeySessionId,
    );
    const allThreeSessionIdsConsistent =
      allThreeSessionIdsPresent &&
      chatSessionId === debriefSessionId &&
      chatSessionId === journeySessionId;
    const authBoundary = await hasErrorBoundary(client);

    check(
      'HubAccessModal handles 401 Escape dismissal, rejected-token alert, and valid-token replay with localStorage persistence',
      Boolean(escapeDismissOk && rejectedAlertOk && unlockReplayOk && !authBoundary),
      authBoundary
        ? 'AppErrorBoundary rendered'
        : `escape=${escapeDismissOk}, rejectedAlert=${rejectedAlertOk}, replay=${unlockReplayOk}, stored=${storedTokenOk}`,
    );

    // -------------------------------------------------------------------------
    // Part C: Invalid `.fm` file rejection copy
    // -------------------------------------------------------------------------
    await openAnalystView(client, profile, args);
    const invalidDispatched = await dispatchSyntheticFmFile(
      client,
      'corrupt_r774_invalid.fm',
      [0xde, 0xad, 0xbe, 0xef, 0x00, 0x00, 0x00, 0x00],
      2700,
    );
    const invalidCopyShown = Boolean(
      invalidDispatched &&
      (await client
        .waitFor(
          `(() => {
              const text = (document.body.innerText || '').replace(/\\s+/g, ' ');
              return /doesn.?t look like a valid Football Manager|not a valid.*\\.fm|couldn.?t read that save/i.test(text);
            })()`,
          { timeout: 10000, interval: 150, label: 'Invalid .fm rejection copy visible' },
        )
        .catch(() => false)),
    );
    const invalidBoundary = await hasErrorBoundary(client);
    check(
      'Invalid .fm file surfaces plain-English rejection copy without AppErrorBoundary',
      Boolean(invalidDispatched && invalidCopyShown && !invalidBoundary),
      invalidBoundary
        ? 'AppErrorBoundary rendered'
        : `dispatched=${invalidDispatched}, copyShown=${invalidCopyShown}`,
    );

    // -------------------------------------------------------------------------
    // Part D: Online HTTP 503 on /api/fm27/decode-save/init falls back cleanly
    // to the local browser worker AND omits x-fm27-session-id on non-AI routes
    // -------------------------------------------------------------------------
    let decodeStatusReq = null;
    let decodeInitReq = null;
    let workerFetched = false;
    let fallbackReached = false;

    const mockWorkerScript = `
      self.addEventListener('message', (event) => {
        const msg = event.data || {};
        const requestId = msg.requestId;
        if (msg.type === 'warm') {
          self.postMessage({ type: 'warmed', requestId });
          return;
        }
        if (msg.type === 'parse_fm' || msg.type === 'parse') {
          self.postMessage({
            type: 'stage',
            stage: 'browser_fallback',
            step: 'R774-BROWSER-WORKER-FALLBACK-OK',
            label: 'R774-BROWSER-WORKER-FALLBACK-OK',
            progressPct: 25,
            requestId,
          });
          setTimeout(() => {
            self.postMessage({
              type: 'error',
              errorCode: 'parse_error',
              message: 'R774-BROWSER-WORKER-FALLBACK-OK: synthetic save reached local worker',
              requestId,
            });
          }, 800);
        }
      });
    `;

    await withExpectedErrors(client, { http: /\/api\/fm27\/decode-save\/init/ }, async () => {
      await withFetchStub(
        client,
        {
          patterns: [
            { urlPattern: '*api/fm27/decode-status*' },
            { urlPattern: '*api/fm27/decode-save/init*' },
            { urlPattern: '*fm-save-worker.js*' },
          ],
          onRequest: async (params, controls) => {
            const reqUrl = String(params?.request?.url || '');
            let pathname = reqUrl;
            try {
              pathname = new URL(reqUrl).pathname;
            } catch {
              // keep raw
            }
            const headers = normalizeHeaders(params?.request?.headers);
            if (pathname.includes('/api/fm27/decode-status')) {
              decodeStatusReq = { pathname, headers };
              await controls.fulfillJson({ serverDecodeAvailable: true, activeUploads: 0 }, 200);
              return;
            }
            if (pathname.includes('/api/fm27/decode-save/init')) {
              decodeInitReq = { pathname, headers };
              await controls.fulfillJson(
                { error: 'Server save decoder temporarily unavailable (503).' },
                503,
              );
              return;
            }
            if (pathname.includes('fm-save-worker.js')) {
              workerFetched = true;
              await controls.fulfill({
                status: 200,
                body: mockWorkerScript,
                headers: [{ name: 'Content-Type', value: 'application/javascript' }],
              });
              return;
            }
            await controls.continueRequest();
          },
        },
        async () => {
          // Valid FM26/FM27 FMF container header (`0x02 0x01 f m f .`) so prevalidation passes
          const validHeaderDispatched = await dispatchSyntheticFmFile(
            client,
            'arsenal_r774_503_fallback.fm',
            [0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04],
            4096,
          );
          if (!validHeaderDispatched) return;
          fallbackReached = Boolean(
            await client
              .waitFor(
                `(() => {
                    const text = (document.body.innerText || '').replace(/\\s+/g, ' ');
                    return /R774-BROWSER-WORKER-FALLBACK-OK|browser decoder|Switching to local/i.test(text);
                  })()`,
                { timeout: 15000, interval: 150, label: '503 fallback to browser worker reached' },
              )
              .catch(() => false),
          );
        },
      );
    });

    const nonAiRoutesOmitSessionHeader = Boolean(
      decodeInitReq &&
      !decodeInitReq.headers['x-fm27-session-id'] &&
      (!decodeStatusReq || !decodeStatusReq.headers['x-fm27-session-id']),
    );
    const fallbackBoundary = await hasErrorBoundary(client);

    check(
      'x-fm27-session-id is scoped strictly to tactical-chat, match-debrief, and journey-report and omitted on decode routes',
      Boolean(
        debriefTriggered &&
        journeyTriggered &&
        allThreeSessionIdsConsistent &&
        nonAiRoutesOmitSessionHeader,
      ),
      `chat=${Boolean(chatSessionId)}, debrief=${debriefTriggered}/${Boolean(debriefSessionId)}, journey=${journeyTriggered}/${Boolean(journeySessionId)}, consistent=${allThreeSessionIdsConsistent}, nonAiClean=${nonAiRoutesOmitSessionHeader}`,
    );

    check(
      'Online HTTP 503 on /api/fm27/decode-save/init falls back cleanly to browser worker without AppErrorBoundary',
      Boolean(decodeInitReq && workerFetched && fallbackReached && !fallbackBoundary),
      fallbackBoundary
        ? 'AppErrorBoundary rendered'
        : `init503=${Boolean(decodeInitReq)}, workerFetched=${workerFetched}, fallbackReached=${fallbackReached}`,
    );

    // -------------------------------------------------------------------------
    // Part E (R807): Offline server_unreachable FM import promotes
    // `Decode on this device` as the sole primary CTA (no Retry import or
    // duplicate secondary button)
    // -------------------------------------------------------------------------
    let r807OfflineOk = false;
    let r807Detail = '';
    try {
      await withFetchStub(
        client,
        {
          patterns: [{ urlPattern: '*api/fm27/decode-status*' }],
          onRequest: async (_params, controls) => {
            await controls.fulfillJson({ serverDecodeAvailable: true, activeUploads: 0 }, 200);
          },
        },
        async () => {
          await client.evaluate(
            `localStorage.setItem(${JSON.stringify(DECODE_TARGET_KEY)}, 'server'); true;`,
          );
          await reloadAndWaitHydrated(client, 'R807 hydrated with server decode target');
          await openAnalystView(client, profile, args);
        },
      );
      await client.send('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      });
      await client.evaluate(`window.dispatchEvent(new Event('offline')); true;`);
      await client
        .waitFor(`navigator.onLine === false`, {
          timeout: 5000,
          interval: 100,
          label: 'R807 browser offline emulation active',
        })
        .catch(() => false);

      const offlineDispatched = await dispatchSyntheticFmFile(
        client,
        'arsenal_r807_offline.fm',
        [0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04],
        4096,
      );

      const bannerCheck = offlineDispatched
        ? await client
            .waitFor(
              `(() => {
                const alerts = [...document.querySelectorAll('[role="alert"]')];
                const alertEl = alerts.find((el) =>
                  /server decoder can.?t be reached/i.test(el.textContent || ''),
                );
                if (!alertEl) return null;
                // StatusBanner renders trailing action buttons outside the aria-atomic="true"
                // live region on alertEl.parentElement.
                const container = alertEl.parentElement || alertEl;
                const btns = [...container.querySelectorAll('button')].map((b) =>
                  (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                );
                const decodeBtns = btns.filter((t) => /^Decode on this device$/i.test(t));
                const hasRetryImport = btns.some((t) => /^Retry import$/i.test(t));
                const hasTryFastSync = btns.some((t) => /^Try Fast Sync$/i.test(t));
                return {
                  decodeCount: decodeBtns.length,
                  hasRetryImport,
                  hasTryFastSync,
                  btns,
                };
              })()`,
              {
                timeout: 10000,
                interval: 150,
                label: 'R807 offline Decode on this device primary CTA banner',
              },
            )
            .catch(() => null)
        : null;

      const r807Boundary = await hasErrorBoundary(client);
      r807OfflineOk = Boolean(
        bannerCheck &&
        bannerCheck.decodeCount === 1 &&
        !bannerCheck.hasRetryImport &&
        !bannerCheck.hasTryFastSync &&
        !r807Boundary,
      );
      r807Detail = r807Boundary
        ? 'AppErrorBoundary rendered'
        : bannerCheck
          ? `decodeCount=${bannerCheck.decodeCount}, retryImport=${bannerCheck.hasRetryImport}, tryFastSync=${bannerCheck.hasTryFastSync}`
          : `dispatched=${offlineDispatched}, banner=null`;
    } finally {
      await client
        .send('Network.emulateNetworkConditions', {
          offline: false,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1,
        })
        .catch(() => null);
      await client.evaluate(`window.dispatchEvent(new Event('online')); true;`).catch(() => null);
    }

    check(
      'R807 Offline server_unreachable FM import promotes Decode on this device as sole primary CTA without duplicate secondary CTAs',
      r807OfflineOk,
      r807Detail,
    );
  } finally {
    await client
      .evaluate(
        `(() => {
        localStorage.removeItem(${JSON.stringify(HUB_TOKEN_KEY)});
        localStorage.removeItem(${JSON.stringify(USAGE_SIGNALS_KEY)});
        localStorage.removeItem(${JSON.stringify(DECODE_TARGET_KEY)});
        return true;
      })()`,
      )
      .catch(() => null);
    await clearSaveCacheDb(client);
    await client.navigate(args.url, 0).catch(() => null);
    await seedAndReload(
      client,
      seedJson,
      're-seed full Arsenal after Hub Auth & Decode Recovery scenario',
    );
  }
}
