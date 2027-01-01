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
  clearSaveCacheDb,
  createDeferred,
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  seedTwoJourneySnapshotsInIndexedDb,
  selectSubTabDeterministic,
  selectTabDeterministic,
  sendAnalystPrompt,
} from './helpers.mjs';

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

    const snapshotsSeeded = await seedTwoJourneySnapshotsInIndexedDb(
      client,
      seedJson,
      'r726-e2e-arsenal',
    );
    if (snapshotsSeeded) {
      // Reload once so the module-level saveCache snapshot history cache reads the newly seeded IDB entries.
      await reloadAndWaitHydrated(client, 'hydration after seeding Journey snapshots in IndexedDB');
      const firstJourneyStarted = createDeferred();
      const releaseFirstJourney = createDeferred();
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
              await client.evaluate(`(() => {
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) =>
                    !b.disabled &&
                    b.getClientRects().length > 0 &&
                    /Generate AI Briefing/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                if (btn) btn.click();
              })()`);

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

    // -------------------------------------------------------------------------
    // Part C: Clear Chat mid-flight /api/fm27/tactical-chat abort + 200 recovery
    // -------------------------------------------------------------------------
    const chatConsoleBaseline = client.consoleErrors.length;
    const chatStalePrompt = `R960-STALE-PROMPT-${profile.name}`;
    const chatRecoveryMarker = `R960-CHAT-RECOVERY-OK-${profile.name}`;
    let chatFirstIntercepted = false;
    let chatClearedMidFlight = false;
    let chatAbortedCleanly = false;
    let chatRecoveryRendered = false;

    if (profile.name === 'desktop') {
      const onHub = await selectTabDeterministic(client, 'Hub');
      if (onHub) {
        await selectSubTabDeterministic(client, 'Analyst', 'Hub Analyst').catch(() => false);
      }
    } else {
      const analystUrl = new URL('?tab=sync&panel=analyst', args.url).toString();
      await client.navigate(analystUrl, 0);
    }
    await client
      .waitFor(
        `(() => {
          const ta = document.querySelector('textarea[aria-label="Message your FM27 Tactical Analyst"]');
          return Boolean(ta && !ta.disabled && ta.getClientRects().length > 0);
        })()`,
        { timeout: 15000, interval: 150, label: 'Analyst composer ready before Clear Chat abort' },
      )
      .catch(() => false);

    const firstChatStarted = createDeferred();
    const releaseFirstChat = createDeferred();
    let chatReqCount = 0;

    await withFetchStub(
      client,
      {
        patterns: [{ urlPattern: '*api/fm27/tactical-chat*' }],
        onRequest: async (_params, controls) => {
          chatReqCount += 1;
          if (chatReqCount === 1) {
            firstChatStarted.resolve();
            await releaseFirstChat.promise;
            await controls.fail('Aborted');
            return;
          }
          await controls.fulfillJson(
            {
              analysisMarkdown: `## ${chatRecoveryMarker}\n\nTactical chat recovered cleanly after Clear Chat.`,
              sourceCitations: [],
            },
            200,
          );
        },
      },
      async () => {
        try {
          const sentFirst = await sendAnalystPrompt(client, chatStalePrompt);
          if (sentFirst) {
            const raceResult = await Promise.race([
              firstChatStarted.promise.then(() => 'intercepted'),
              new Promise((resolve) => setTimeout(() => resolve('timeout'), 10000)),
            ]);
            chatFirstIntercepted = raceResult === 'intercepted';
          }

          if (chatFirstIntercepted) {
            if (profile.name === 'mobile') {
              await client.evaluate(`(() => {
                const toolsBtn = document.querySelector('button[aria-label="Chat tools and sync status"]');
                if (toolsBtn && toolsBtn.getClientRects().length > 0 && toolsBtn.getAttribute('aria-expanded') !== 'true') {
                  toolsBtn.click();
                }
              })()`);
              await client
                .waitFor(
                  `[...document.querySelectorAll('main button')].some((b) => b.getClientRects().length > 0 && /^Clear Chat$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()))`,
                  { timeout: 6000, interval: 100, label: 'Mobile Clear Chat button visible' },
                )
                .catch(() => false);
            }
            const armedClear = Boolean(
              await client.evaluate(`(() => {
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) =>
                    b.getClientRects().length > 0 &&
                    /^Clear Chat$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`),
            );
            const confirmReady =
              armedClear &&
              Boolean(
                await client
                  .waitFor(
                    `[...document.querySelectorAll('main button')].some((b) => b.getClientRects().length > 0 && /^Confirm Clear$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()))`,
                    { timeout: 6000, interval: 100, label: 'Confirm Clear button visible' },
                  )
                  .catch(() => false),
              );
            if (confirmReady) {
              chatClearedMidFlight = Boolean(
                await client.evaluate(`(() => {
                  const btn = [...document.querySelectorAll('main button')].find(
                    (b) =>
                      b.getClientRects().length > 0 &&
                      /^Confirm Clear$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  );
                  if (!btn) return false;
                  btn.click();
                  return true;
                })()`),
              );
            }
          }

          releaseFirstChat.resolve();

          if (chatClearedMidFlight) {
            const feedEmpty = Boolean(
              await client
                .waitFor(
                  `!(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(chatStalePrompt)})`,
                  { timeout: 8000, interval: 100, label: 'Chat feed cleared after Confirm Clear' },
                )
                .catch(() => false),
            );
            const hasErrBanner = await hasInlineAiErrorBanner(client);
            const newConsole = client.consoleErrors.slice(chatConsoleBaseline);
            const hasAbortConsoleErr = newConsole.some((msg) => /AbortError|aborted/i.test(msg));
            chatAbortedCleanly = Boolean(feedEmpty && !hasErrBanner && !hasAbortConsoleErr);

            if (chatAbortedCleanly) {
              const sentSecond = await sendAnalystPrompt(
                client,
                'Confirm post-clear tactical chat recovery',
              );
              if (sentSecond) {
                chatRecoveryRendered = Boolean(
                  await client
                    .waitFor(
                      `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(chatRecoveryMarker)})`,
                      {
                        timeout: 12000,
                        interval: 150,
                        label: 'Tactical chat HTTP 200 recovery after Clear Chat',
                      },
                    )
                    .catch(() => false),
                );
              }
            }
          }
        } finally {
          releaseFirstChat.resolve();
        }
      },
    );

    const chatBoundary = await hasErrorBoundary(client);
    const chatConsoleErrors = client.consoleErrors.slice(chatConsoleBaseline);
    check(
      'Clear Chat aborts mid-flight /api/fm27/tactical-chat without AbortError or stale turns and recovers on HTTP 200',
      Boolean(
        chatFirstIntercepted &&
        chatClearedMidFlight &&
        chatAbortedCleanly &&
        chatRecoveryRendered &&
        chatConsoleErrors.length === 0 &&
        !chatBoundary,
      ),
      `intercepted=${chatFirstIntercepted}, cleared=${chatClearedMidFlight}, cleanAbort=${chatAbortedCleanly}, recovered=${chatRecoveryRendered}, consoleErrs=${chatConsoleErrors.length}`,
    );
  } finally {
    await clearSaveCacheDb(client);
    await client.navigate(args.url, 0).catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after Cancellable AI scenario');
  }
}
