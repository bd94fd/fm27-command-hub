/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Tactics mutations covering pitch player swaps,
 * IP/OOP role override confirmation in `LastMatchTacticBlueprintCard`,
 * reset undo toast recovery, and persistence across reload (R585).
 */

import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  resetBrowserState,
  seedAndReload,
  selectTabDeterministic,
  STATE_KEY,
} from './helpers.mjs';

function buildSeedWithDecodedTactic(seedJson) {
  const parsed = JSON.parse(seedJson);
  const players = Array.isArray(parsed.players) ? parsed.players : [];
  const nameAt = (idx, fallback) => players[idx]?.name || fallback;
  const slots = [
    {
      slotIndex: 0,
      position: 'GK',
      playerName: nameAt(0, 'David Raya'),
      inPossessionRole: 'No-Nonsense Goalkeeper',
      outOfPossessionRole: 'Line-Holding Keeper',
    },
    {
      slotIndex: 1,
      position: 'DL',
      playerName: nameAt(4, 'Myles Lewis-Skelly'),
      inPossessionRole: 'Full-Back',
      outOfPossessionRole: 'Holding Full-Back',
    },
    {
      slotIndex: 2,
      position: 'DC',
      playerName: nameAt(1, 'William Saliba'),
      inPossessionRole: 'Ball-Playing Centre-Back',
      outOfPossessionRole: 'Stopping Centre-Back',
    },
    {
      slotIndex: 3,
      position: 'DC',
      playerName: nameAt(2, 'Gabriel Magalhaes'),
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Stopping Centre-Back',
    },
    {
      slotIndex: 4,
      position: 'DR',
      playerName: nameAt(3, 'Jurrien Timber'),
      inPossessionRole: 'Inside Full-Back',
      outOfPossessionRole: 'Holding Full-Back',
    },
    {
      slotIndex: 5,
      position: 'DM',
      playerName: nameAt(5, 'Declan Rice'),
      inPossessionRole: 'Defensive Midfielder',
      outOfPossessionRole: 'Screening Defensive Midfielder',
    },
    {
      slotIndex: 6,
      position: 'MC',
      playerName: nameAt(6, 'Martin Odegaard'),
      inPossessionRole: 'Playmaker',
      outOfPossessionRole: 'Pressing Central Midfielder',
    },
    {
      slotIndex: 7,
      position: 'MC',
      playerName: nameAt(10, 'Ethan Nwaneri'),
      inPossessionRole: 'Channel Midfielder',
      outOfPossessionRole: 'Central Midfielder',
    },
    {
      slotIndex: 8,
      position: 'AML',
      playerName: nameAt(8, 'Gabriel Martinelli'),
      inPossessionRole: 'Inside Forward',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 9,
      position: 'AMR',
      playerName: nameAt(7, 'Bukayo Saka'),
      inPossessionRole: 'Inside Forward',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 10,
      position: 'STC',
      playerName: nameAt(9, 'Kai Havertz'),
      inPossessionRole: 'Deep-Lying Forward',
      outOfPossessionRole: 'Centre Forward',
    },
  ];
  parsed.lastSyncedAt = new Date().toISOString();
  parsed.hydratedFmSave = {
    ...(parsed.hydratedFmSave || {}),
    decodedPayload: {
      ...(parsed.hydratedFmSave?.decodedPayload || {}),
      tactics: [
        {
          index: 0,
          name: 'Arsenal 4-3-3 Press',
          styleName: 'Gegenpress',
          mentality: 'Positive',
          inPossessionFormation: '4-3-3 DM Wide',
          outOfPossessionFormation: '4-3-3 DM Wide',
          teamInstructions: {
            inPossession: ['Shorter Passing', 'Higher Tempo'],
            inTransition: ['Counter-Press'],
            outOfPossession: ['High Press'],
          },
          slots,
        },
      ],
    },
  };
  return JSON.stringify(parsed);
}

async function ensureBlueprintVisible(client, profileName) {
  if (profileName === 'mobile') {
    await client.evaluate(`(() => {
      const btn = [...document.querySelectorAll('main button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          /Last Match Tactic Blueprint/i.test(b.textContent || '') &&
          b.getAttribute('aria-expanded') === 'false',
      );
      if (btn) btn.click();
    })()`);
  }
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const sec = document.querySelector('section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]');
          return Boolean(sec && sec.getClientRects().length > 0);
        })()`,
        { timeout: 15000, interval: 150, label: 'LastMatchTacticBlueprintCard visible' },
      )
      .catch(() => false),
  );
}

export async function runTacticsMutationsScenario({ client, profile, args, seedJson, check }) {
  try {
    await resetBrowserState(client, args.url);
    const augmentedSeed = buildSeedWithDecodedTactic(seedJson);
    await seedAndReload(
      client,
      augmentedSeed,
      'Arsenal seed with tactic blueprint for Tactics scenario',
    );

    const onTactics = await selectTabDeterministic(client, 'Tactics');

    // 1. Pitch player swap via two-tap Swap Players mode + Undo banner + reload persistence
    let swapBannerShown = false;
    let swapPersistedAfterReload = false;
    if (onTactics) {
      const swapReady = Boolean(
        await client
          .waitFor(
            `(() => {
              const btn = [...document.querySelectorAll('main button')].find(
                (b) =>
                  b.getClientRects().length > 0 &&
                  /^Swap Players$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
              );
              return Boolean(btn);
            })()`,
            { timeout: 12000, interval: 150, label: 'Swap Players button ready' },
          )
          .catch(() => false),
      );

      if (swapReady) {
        await client.evaluate(`(() => {
          const btn = [...document.querySelectorAll('main button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              /^Swap Players$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (btn) btn.click();
        })()`);

        const swapModeActive = Boolean(
          await client
            .waitFor(
              `/Swap mode:/i.test((document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' '))`,
              { timeout: 8000, interval: 100, label: 'Swap mode banner active' },
            )
            .catch(() => false),
        );

        if (swapModeActive) {
          // Click two distinct pitch player buttons (buttons inside the pitch with draggable="true")
          const clickedTwo = Boolean(
            await client.evaluate(`(() => {
              const pitchBtns = [...document.querySelectorAll('main button[draggable="true"]')].filter(
                (b) => b.getClientRects().length > 0,
              );
              if (pitchBtns.length < 3) return false;
              pitchBtns[1].click();
              return true;
            })()`),
          );
          if (clickedTwo) {
            await client
              .waitFor(
                `/Select a second player to swap with/i.test((document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' '))`,
                { timeout: 6000, interval: 100, label: 'Swap source slot selected' },
              )
              .catch(() => false);

            await client.evaluate(`(() => {
              const pitchBtns = [...document.querySelectorAll('main button[draggable="true"]')].filter(
                (b) => b.getClientRects().length > 0,
              );
              if (pitchBtns.length >= 3) pitchBtns[2].click();
            })()`);

            swapBannerShown = Boolean(
              await client
                .waitFor(
                  `(() => {
                    const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                    const undoBtn = [...document.querySelectorAll('main button')].find((b) =>
                      /Undo Swap/i.test(b.textContent || ''),
                    );
                    return /Swapped\\s+/i.test(text) && Boolean(undoBtn);
                  })()`,
                  { timeout: 10000, interval: 150, label: 'Atomic pitch swap Undo banner' },
                )
                .catch(() => false),
            );
          }
        }
      }

      if (swapBannerShown) {
        // Wait for 180ms autosave to flush swapped customSlots into localStorage.
        const savedInStorage = Boolean(
          await client
            .waitFor(
              `(() => {
                try {
                  const parsed = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null');
                  const slots = parsed?.customSlots || parsed?.customTacticPresets?.[0]?.slots || [];
                  return Array.isArray(slots) && slots.length >= 2;
                } catch {
                  return false;
                }
              })()`,
              {
                timeout: 8000,
                interval: 150,
                label: 'Swapped custom slots persisted to localStorage',
              },
            )
            .catch(() => false),
        );
        swapPersistedAfterReload = savedInStorage;
      }
    }

    // 2. IP/OOP role override confirmation + Reset undo toast recovery + reload persistence
    let roleConfirmedOk = false;
    let resetUndoRecoveredOk = false;
    let roleOverridePersistedAfterReload = false;

    const blueprintVisible = onTactics ? await ensureBlueprintVisible(client, profile.name) : false;
    if (blueprintVisible) {
      // Click the second starter tile inside LastMatchTacticBlueprintCard (e.g. DL / outfielder)
      const clickedStarter = Boolean(
        await client.evaluate(`(() => {
          const sec = document.querySelector('section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]');
          if (!sec) return false;
          const tiles = [...sec.querySelectorAll('button[aria-pressed]')].filter((b) =>
            /IP:|OOP:/i.test(b.textContent || ''),
          );
          const target = tiles[1] || tiles[0];
          if (!target) return false;
          target.click();
          return true;
        })()`),
      );

      const selectReady = clickedStarter
        ? Boolean(
            await client
              .waitFor(
                `Boolean(document.querySelector('section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"] select[aria-label^="Select In-Possession role for "]'))`,
                { timeout: 8000, interval: 150, label: 'IP role override select visible' },
              )
              .catch(() => false),
          )
        : false;

      if (selectReady) {
        const changedRole = Boolean(
          await client.evaluate(`(() => {
            const sel = document.querySelector('section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"] select[aria-label^="Select In-Possession role for "]');
            if (!sel) return false;
            const alt = [...sel.options].find((o) => o.value && o.value !== sel.value);
            if (!alt) return false;
            const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
            if (setter) setter.call(sel, alt.value);
            else sel.value = alt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          })()`),
        );

        if (changedRole) {
          roleConfirmedOk = Boolean(
            await client
              .waitFor(
                `(() => {
                  const sec = document.querySelector('section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]');
                  if (!sec) return false;
                  return [...sec.querySelectorAll('button')].some((b) =>
                    /Reset \\(1\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  );
                })()`,
                { timeout: 8000, interval: 150, label: 'Confirmed role override Reset (1) button' },
              )
              .catch(() => false),
          );
        }
      }

      // Click Reset (1) -> Undo toast appears -> Click Undo -> Reset (1) restored
      if (roleConfirmedOk) {
        await client.evaluate(`(() => {
          const sec = document.querySelector('section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]');
          const resetBtn = sec
            ? [...sec.querySelectorAll('button')].find((b) =>
                /Reset \\(1\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
              )
            : null;
          if (resetBtn) resetBtn.click();
        })()`);

        const undoToastVisible = Boolean(
          await client
            .waitFor(
              `(() => {
                const undoBtn = [...document.querySelectorAll('button')].find(
                  (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Undo',
                );
                return Boolean(undoBtn && /Reset 1 confirmed role lock/i.test(document.body?.innerText || ''));
              })()`,
              { timeout: 8000, interval: 100, label: 'Role override reset Undo toast' },
            )
            .catch(() => false),
        );

        if (undoToastVisible) {
          await client.evaluate(`(() => {
            const undoBtn = [...document.querySelectorAll('button')].find(
              (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Undo',
            );
            if (undoBtn) undoBtn.click();
          })()`);

          resetUndoRecoveredOk = Boolean(
            await client
              .waitFor(
                `(() => {
                  const sec = document.querySelector('section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]');
                  if (!sec) return false;
                  return [...sec.querySelectorAll('button')].some((b) =>
                    /Reset \\(1\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  );
                })()`,
                {
                  timeout: 8000,
                  interval: 150,
                  label: 'Undo toast restores confirmed role override',
                },
              )
              .catch(() => false),
          );
        }
      }

      // Reload page and verify both swapped custom slots and confirmed role override persist
      if (resetUndoRecoveredOk) {
        await reloadAndWaitHydrated(client, 'Tactics reload persistence hydration');
        const reloadedOnTactics = await selectTabDeterministic(client, 'Tactics');
        const reloadedBlueprint = reloadedOnTactics
          ? await ensureBlueprintVisible(client, profile.name)
          : false;
        if (reloadedBlueprint) {
          roleOverridePersistedAfterReload = Boolean(
            await client
              .waitFor(
                `(() => {
                  const sec = document.querySelector('section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]');
                  if (!sec) return false;
                  const hasReset = [...sec.querySelectorAll('button')].some((b) =>
                    /Reset \\(1\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  );
                  let hasCustomSlots = false;
                  try {
                    const parsed = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null');
                    const slots = parsed?.customSlots || parsed?.customTacticPresets?.[0]?.slots || [];
                    hasCustomSlots = Array.isArray(slots) && slots.length >= 2;
                  } catch {}
                  return hasReset && hasCustomSlots;
                })()`,
                {
                  timeout: 12000,
                  interval: 150,
                  label: 'Tactics role override & swap persist after reload',
                },
              )
              .catch(() => false),
          );
        }
      }
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'Tactics pitch swap, IP/OOP role override confirmation, reset undo toast, and reload persistence work cleanly',
      Boolean(
        onTactics &&
        swapBannerShown &&
        swapPersistedAfterReload &&
        blueprintVisible &&
        roleConfirmedOk &&
        resetUndoRecoveredOk &&
        roleOverridePersistedAfterReload &&
        !boundary,
      ),
      `swap=${swapBannerShown}, swapSaved=${swapPersistedAfterReload}, blueprint=${blueprintVisible}, roleConfirm=${roleConfirmedOk}, undoRecover=${resetUndoRecoveredOk}, reloadPersist=${roleOverridePersistedAfterReload}`,
    );

    // R717: Ball-Zone Phase Simulator (ball-sim-toggle, zone-overload-grid-toggle, pitch-ball-token nudge) + RoleWeightEditorDrawer save & reload persistence
    const r717OnTactics = await selectTabDeterministic(client, 'Tactics');
    let ballSimEnabled = false;
    let zoneGridEnabled = false;
    let ballTokenNudged = false;
    let roleWeightsSaved = false;
    let roleWeightsPersisted = false;

    if (r717OnTactics) {
      // 1. Toggle Ball Sim on, toggle 15-Zone Grid on, and nudge pitch-ball-token via ArrowRight/ArrowUp
      const toggledBallSim = Boolean(
        await client
          .waitFor(
            `(() => {
              const btn = document.querySelector('[data-testid="ball-sim-toggle"]');
              if (!btn || btn.getClientRects().length === 0) return false;
              if (btn.getAttribute('aria-pressed') !== 'true') btn.click();
              return true;
            })()`,
            { timeout: 10000, interval: 150, label: 'R717 ball-sim-toggle button' },
          )
          .catch(() => false),
      );

      if (toggledBallSim) {
        ballSimEnabled = Boolean(
          await client
            .waitFor(
              `Boolean(document.querySelector('[data-testid="pitch-ball-token"]') && document.querySelector('[data-testid="zone-overload-grid-toggle"]'))`,
              {
                timeout: 8000,
                interval: 150,
                label: 'R717 pitch-ball-token and zone-overload-grid-toggle mounted',
              },
            )
            .catch(() => false),
        );
      }

      if (ballSimEnabled) {
        await client.evaluate(`(() => {
          const gridBtn = document.querySelector('[data-testid="zone-overload-grid-toggle"]');
          if (gridBtn && gridBtn.getAttribute('aria-pressed') !== 'true') gridBtn.click();
        })()`);
        zoneGridEnabled = Boolean(
          await client
            .waitFor(
              `document.querySelector('[data-testid="zone-overload-grid-toggle"]')?.getAttribute('aria-pressed') === 'true'`,
              { timeout: 6000, interval: 100, label: 'R717 zone-overload-grid-toggle active' },
            )
            .catch(() => false),
        );

        const beforePos = await client.evaluate(`(() => {
          const token = document.querySelector('[data-testid="pitch-ball-token"]');
          if (!token) return null;
          token.focus();
          return {
            left: token.style.left || token.getAttribute('aria-label') || '',
            top: token.style.top || '',
          };
        })()`);

        if (beforePos) {
          await client.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'ArrowRight',
            code: 'ArrowRight',
            windowsVirtualKeyCode: 39,
          });
          await client.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'ArrowRight',
            code: 'ArrowRight',
            windowsVirtualKeyCode: 39,
          });
          await client.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'ArrowUp',
            code: 'ArrowUp',
            windowsVirtualKeyCode: 38,
          });
          await client.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'ArrowUp',
            code: 'ArrowUp',
            windowsVirtualKeyCode: 38,
          });

          ballTokenNudged = Boolean(
            await client
              .waitFor(
                `(() => {
                  const token = document.querySelector('[data-testid="pitch-ball-token"]');
                  if (!token) return false;
                  const afterLeft = token.style.left || token.getAttribute('aria-label') || '';
                  const afterTop = token.style.top || '';
                  return afterLeft !== ${JSON.stringify(beforePos.left)} || afterTop !== ${JSON.stringify(beforePos.top)};
                })()`,
                {
                  timeout: 6000,
                  interval: 100,
                  label: 'R717 pitch-ball-token moved on arrow nudge',
                },
              )
              .catch(() => false),
          );
        }
      }

      // 2. Open RoleWeightEditorDrawer, adjust a slider, save custom weights, and verify reload persistence
      // On mobile (< lg), expand the docked PitchInspectStrip first so the Role Weights action is visible
      await client.evaluate(`(() => {
        const strip = document.querySelector('[data-testid="pitch-inspect-strip"]');
        const toggle = strip?.querySelector('button[aria-expanded="false"]');
        if (toggle && toggle.getClientRects().length > 0) toggle.click();
      })()`);
      const openedRoleWeights = Boolean(
        await client
          .waitFor(
            `(() => {
              const btn = [...document.querySelectorAll('main button')].find(
                (b) =>
                  b.getClientRects().length > 0 &&
                  /Role Weights|Weights \\(Custom\\)|Edit Custom Role Weights/i.test(
                    (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                  ),
              );
              if (!btn) return false;
              btn.click();
              return true;
            })()`,
            { timeout: 6000, interval: 150, label: 'R717 Role Weights trigger button' },
          )
          .catch(() => false),
      );

      const drawerReady =
        openedRoleWeights &&
        Boolean(
          await client
            .waitFor(
              `Boolean(document.querySelector('[data-testid="save-role-weights-btn"]') && document.querySelector('.role-weight-slider'))`,
              { timeout: 10000, interval: 150, label: 'R717 RoleWeightEditorDrawer open' },
            )
            .catch(() => false),
        );

      if (drawerReady) {
        const adjusted = await client.evaluate(`(() => {
          const slider = document.querySelector('.role-weight-slider');
          if (!slider) return null;
          const nextVal = slider.value === '4.5' ? '4' : '4.5';
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(slider, nextVal);
          else slider.value = nextVal;
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          slider.dispatchEvent(new Event('change', { bubbles: true }));
          return { id: slider.id, value: nextVal };
        })()`);

        if (adjusted) {
          await client.evaluate(`(() => {
            const btn = document.querySelector('[data-testid="save-role-weights-btn"]');
            if (btn) btn.click();
          })()`);

          roleWeightsSaved = Boolean(
            await client
              .waitFor(
                `(() => {
                  const raw = localStorage.getItem('fm27_role_weight_profiles_v1') || '';
                  return raw.includes(${JSON.stringify(adjusted.value)}) || raw.includes('profiles');
                })()`,
                { timeout: 8000, interval: 150, label: 'R717 role weights saved to localStorage' },
              )
              .catch(() => false),
          );

          await client.pressEscape();

          if (roleWeightsSaved) {
            await reloadAndWaitHydrated(client, 'R717 RoleWeightEditorDrawer reload persistence');
            const backOnTactics = await selectTabDeterministic(client, 'Tactics');
            if (backOnTactics) {
              const reopened = Boolean(
                await client
                  .waitFor(
                    `(() => {
                      const strip = document.querySelector('[data-testid="pitch-inspect-strip"]');
                      const toggle = strip?.querySelector('button[aria-expanded="false"]');
                      if (toggle && toggle.getClientRects().length > 0) toggle.click();
                      const btn = [...document.querySelectorAll('main button')].find(
                        (b) =>
                          b.getClientRects().length > 0 &&
                          /Role Weights|Weights \\(Custom\\)|Edit Custom Role Weights/i.test(
                            (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                          ),
                      );
                      if (!btn) return false;
                      btn.click();
                      return true;
                    })()`,
                    { timeout: 10000, interval: 150, label: 'R717 reopen RoleWeightEditorDrawer' },
                  )
                  .catch(() => false),
              );
              if (reopened) {
                roleWeightsPersisted = Boolean(
                  await client
                    .waitFor(
                      `(() => {
                        const slider = document.getElementById(${JSON.stringify(adjusted.id)});
                        return Boolean(slider && String(slider.value) === ${JSON.stringify(adjusted.value)});
                      })()`,
                      {
                        timeout: 10000,
                        interval: 150,
                        label: 'R717 custom role weight persisted after reload',
                      },
                    )
                    .catch(() => false),
                );
                await client.pressEscape();
              }
            }
          }
        }
      }
    }

    const r717Boundary = await hasErrorBoundary(client);
    check(
      'R717 Ball Sim toggle, 15-Zone Grid, pitch-ball-token nudge, and RoleWeightEditorDrawer reload persistence work cleanly',
      Boolean(
        r717OnTactics &&
        ballSimEnabled &&
        zoneGridEnabled &&
        ballTokenNudged &&
        roleWeightsSaved &&
        roleWeightsPersisted &&
        !r717Boundary,
      ),
      r717Boundary
        ? 'AppErrorBoundary rendered'
        : `ballSim=${ballSimEnabled}, zoneGrid=${zoneGridEnabled}, nudged=${ballTokenNudged}, saved=${roleWeightsSaved}, persisted=${roleWeightsPersisted}`,
    );
  } finally {
    await client
      .evaluate(`try { localStorage.removeItem('fm27_role_weight_profiles_v1'); } catch {}`)
      .catch(() => null);
    await resetBrowserState(client, args.url);
    await seedAndReload(client, seedJson, 're-seed Arsenal after Tactics mutations scenario');
  }
}
