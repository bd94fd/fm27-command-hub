/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: CommandPaletteModal keyboard shortcut open (`Ctrl+K`),
 * query filtering, ArrowDown/ArrowUp keyboard navigation, Escape close,
 * post-R641 sub-panel commands across Squad/Recruitment/Matches/Staff,
 * `?tab=`/`?panel=` URL sync, `Page.reload` persistence, browser Back/Forward
 * history navigation, and overlay modal/drawer commands (R585, R671, R726).
 */

import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  setInputValue,
} from './helpers.mjs';

async function pressKey(client, { key, code, windowsVirtualKeyCode, modifiers = 0 }) {
  await client.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key,
    code,
    windowsVirtualKeyCode,
    nativeVirtualKeyCode: windowsVirtualKeyCode,
    modifiers,
  });
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code,
    windowsVirtualKeyCode,
    nativeVirtualKeyCode: windowsVirtualKeyCode,
    modifiers,
  });
}

async function openPaletteViaShortcut(client) {
  await client.send('Page.bringToFront').catch(() => undefined);
  // Ensure focus is on body (not an input) before firing Ctrl+K (modifiers: 2 = Ctrl).
  await client.evaluate(`(() => {
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur?.();
    }
  })()`);
  await pressKey(client, {
    key: 'k',
    code: 'KeyK',
    windowsVirtualKeyCode: 75,
    modifiers: 2,
  });
  return Boolean(
    await client
      .waitFor(`Boolean(document.getElementById('command-palette-search'))`, {
        timeout: 10000,
        interval: 150,
        label: 'CommandPaletteModal opens via Ctrl+K',
      })
      .catch(() => false),
  );
}

async function selectPaletteCommand(client, { query, optionPattern, label }) {
  const opened = await openPaletteViaShortcut(client);
  if (!opened) return false;

  const typed = await setInputValue(client, '#command-palette-search', query);
  if (!typed) return false;

  const optionReady = Boolean(
    await client
      .waitFor(
        `(() => {
          const re = new RegExp(${JSON.stringify(optionPattern)}, 'i');
          const options = [...document.querySelectorAll('#command-palette-listbox [role="option"]')];
          return options.some((opt) => re.test((opt.textContent || '').replace(/\\s+/g, ' ').trim()));
        })()`,
        { timeout: 8000, interval: 100, label: `CommandPaletteModal option ${label}` },
      )
      .catch(() => false),
  );
  if (!optionReady) return false;

  const firstMatches = Boolean(
    await client.evaluate(`(() => {
      const re = new RegExp(${JSON.stringify(optionPattern)}, 'i');
      const first = document.querySelector('#command-palette-listbox [role="option"]');
      return Boolean(first && re.test((first.textContent || '').replace(/\\s+/g, ' ').trim()));
    })()`),
  );

  if (firstMatches) {
    await client.evaluate(`document.getElementById('command-palette-search')?.focus()`);
    await pressKey(client, { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  } else {
    const clicked = Boolean(
      await client.evaluate(`(() => {
        const re = new RegExp(${JSON.stringify(optionPattern)}, 'i');
        const opt = [...document.querySelectorAll('#command-palette-listbox [role="option"]')].find(
          (el) => re.test((el.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (!opt) return false;
        opt.click();
        return true;
      })()`),
    );
    if (!clicked) return false;
  }

  return Boolean(
    await client
      .waitFor(`!document.getElementById('command-palette-search')`, {
        timeout: 8000,
        interval: 100,
        label: `CommandPaletteModal closes after selecting ${label}`,
      })
      .catch(() => false),
  );
}

async function waitForUrlTabAndPanel(client, expectedTab, expectedPanel, label, timeout = 12000) {
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const params = new URLSearchParams(window.location.search);
          const tab = params.get('tab');
          const panel = params.get('panel');
          const main = document.querySelector('main[data-active-tab]');
          if (!main || main.getAttribute('data-active-tab') !== ${JSON.stringify(expectedTab)}) {
            return false;
          }
          if (tab !== ${JSON.stringify(expectedTab)}) return false;
          if (${JSON.stringify(expectedPanel)} && panel !== ${JSON.stringify(expectedPanel)}) {
            return false;
          }
          const text = (main.innerText || '').replace(/\\s+/g, ' ').trim();
          return text.length > 80 && !/^Loading\\b|Loading\\s+[A-Za-z ]+(?:\\.\\.\\.|…)/i.test(text);
        })()`,
        { timeout, interval: 150, label },
      )
      .catch(() => false),
  );
}

export async function runCommandPaletteScenario({ client, seedJson, check }) {
  try {
    await seedAndReload(client, seedJson, 'clean Arsenal seed before CommandPaletteModal scenario');

    // 1. Open via Ctrl+K keyboard shortcut.
    const openedViaShortcut = await openPaletteViaShortcut(client);

    // 2. Filter results by query (`Match`) and verify options narrow cleanly.
    let filteredOk = false;
    let keyboardNavOk = false;
    let closedViaEscape = false;
    let navigatedViaEnter = false;

    if (openedViaShortcut) {
      const typed = await setInputValue(client, '#command-palette-search', 'Match');
      if (typed) {
        filteredOk = Boolean(
          await client
            .waitFor(
              `(() => {
                const list = document.getElementById('command-palette-listbox');
                if (!list) return false;
                const options = [...list.querySelectorAll('[role="option"]')];
                return options.length > 0 && options.some((o) => /Match/i.test(o.textContent || ''));
              })()`,
              {
                timeout: 8000,
                interval: 100,
                label: 'CommandPaletteModal filters results for Match',
              },
            )
            .catch(() => false),
        );
      }

      // 3. Test ArrowDown keyboard navigation updates aria-activedescendant.
      if (filteredOk) {
        const beforeActive = await client.evaluate(
          `document.getElementById('command-palette-search')?.getAttribute('aria-activedescendant') || ''`,
        );
        const optionCount = Number(
          (await client.evaluate(
            `document.querySelectorAll('#command-palette-listbox [role="option"]').length`,
          )) || 0,
        );
        await client.evaluate(`document.getElementById('command-palette-search')?.focus()`);
        await pressKey(client, { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
        const afterDown = await client.evaluate(
          `document.getElementById('command-palette-search')?.getAttribute('aria-activedescendant') || ''`,
        );
        keyboardNavOk = Boolean(
          beforeActive &&
          afterDown &&
          (optionCount > 1 ? afterDown !== beforeActive : afterDown === beforeActive),
        );
      }

      // 4. Close cleanly with Escape.
      await pressKey(client, { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      closedViaEscape = Boolean(
        await client
          .waitFor(`!document.getElementById('command-palette-search')`, {
            timeout: 8000,
            interval: 100,
            label: 'CommandPaletteModal closes on Escape',
          })
          .catch(() => false),
      );

      // 5. Re-open with Ctrl+K, filter to "Staff Directory", press Enter, verify tab navigation.
      if (closedViaEscape) {
        const reopened = await openPaletteViaShortcut(client);
        if (reopened) {
          await setInputValue(client, '#command-palette-search', 'Staff Directory');
          const staffOptionReady = Boolean(
            await client
              .waitFor(
                `(() => {
                  const first = document.querySelector('#command-palette-listbox [role="option"]');
                  return Boolean(first && /Staff Directory/i.test(first.textContent || ''));
                })()`,
                {
                  timeout: 8000,
                  interval: 100,
                  label: 'CommandPaletteModal Staff Directory option',
                },
              )
              .catch(() => false),
          );
          if (staffOptionReady) {
            await client.evaluate(`document.getElementById('command-palette-search')?.focus()`);
            await pressKey(client, { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
            navigatedViaEnter = Boolean(
              await client
                .waitFor(
                  `(() => {
                    const modalClosed = !document.getElementById('command-palette-search');
                    const main = document.querySelector('main[data-active-tab]');
                    return modalClosed && Boolean(main && main.getAttribute('data-active-tab') === 'staff');
                  })()`,
                  {
                    timeout: 10000,
                    interval: 150,
                    label: 'CommandPaletteModal Enter navigates to Staff',
                  },
                )
                .catch(() => false),
            );
          }
        }
      }
    }

    const baseBoundary = await hasErrorBoundary(client);
    check(
      'CommandPaletteModal opens via Ctrl+K, filters queries, navigates by keyboard, and closes on Escape',
      Boolean(
        openedViaShortcut &&
        filteredOk &&
        keyboardNavOk &&
        closedViaEscape &&
        navigatedViaEnter &&
        !baseBoundary,
      ),
      `opened=${openedViaShortcut}, filtered=${filteredOk}, kbNav=${keyboardNavOk}, escClose=${closedViaEscape}, enterNav=${navigatedViaEnter}`,
    );

    // 6. Post-R641 sub-panel commands across Squad, Recruitment, Matches, and Staff
    //    with ?tab=/?panel= URL updates, Page.reload persistence, and Back/Forward history.
    const subPanelRoutes = [
      {
        query: 'Squad Analytics & Charts',
        optionPattern: 'Squad Analytics & Charts',
        tab: 'squad',
        panel: 'analytics',
        label: 'Squad Analytics',
      },
      {
        query: 'Squad Depth Audit',
        optionPattern: 'Squad Depth Audit',
        tab: 'recruitment',
        panel: 'audit',
        label: 'Recruitment Depth Audit',
      },
      {
        query: 'Match Trends & xG Momentum',
        optionPattern: 'Match Trends & xG Momentum',
        tab: 'matches',
        panel: 'trends',
        label: 'Matches Trends',
      },
      {
        query: 'Staff Training & Dept Matrix',
        optionPattern: 'Staff Training & Dept Matrix',
        tab: 'staff',
        panel: 'matrix',
        label: 'Staff Matrix',
      },
    ];

    const r901KeywordRoutes = [
      {
        query: 'action radar',
        optionPattern: 'Hub & AI Tactical Analyst',
        tab: 'sync',
        panel: 'analyst',
      },
      {
        query: 'budget ledger',
        optionPattern: 'Club Finances, Wages & Runway',
        tab: 'sync',
        panel: 'finances',
      },
      {
        query: 'player spotlight',
        optionPattern: 'Save-to-Save Journey & AI Briefing',
        tab: 'sync',
        panel: 'journey',
      },
      {
        query: 'window planner',
        optionPattern: 'Contracts & Loan Decisions',
        tab: 'recruitment',
        panel: 'decisions',
      },
      { query: 'loan realism', optionPattern: 'Shortlist', tab: 'recruitment', panel: 'shortlist' },
      { query: 'nemesis', optionPattern: 'Match Log Archive', tab: 'matches', panel: 'matches' },
      {
        query: 'conquest dex',
        optionPattern: 'Match Log Archive',
        tab: 'matches',
        panel: 'matches',
      },
    ];
    const r901Failures = [];
    for (const kw of r901KeywordRoutes) {
      const ok = await selectPaletteCommand(client, {
        query: kw.query,
        optionPattern: kw.optionPattern,
        label: `R901 keyword "${kw.query}"`,
      });
      const synced =
        ok &&
        (await waitForUrlTabAndPanel(
          client,
          kw.tab,
          kw.panel,
          `R901 "${kw.query}" -> ?tab=${kw.tab}&panel=${kw.panel}`,
        ));
      if (!synced) r901Failures.push(kw.query);
    }
    const conquestDexSectionVisible = Boolean(
      await client
        .waitFor(
          `(() => {
            const sec = document.querySelector('section[aria-label="Opponent Conquest Dex and Nemesis"]');
            return Boolean(sec && sec.getClientRects().length > 0);
          })()`,
          {
            timeout: 8000,
            interval: 150,
            label: 'R901 Conquest Dex section visible after palette jump',
          },
        )
        .catch(() => false),
    );
    const r901Boundary = await hasErrorBoundary(client);
    check(
      'R901 CommandPaletteModal resolves action radar, conquest dex, nemesis, budget ledger, player spotlight, window planner, and loan realism keywords',
      Boolean(r901Failures.length === 0 && conquestDexSectionVisible && !r901Boundary),
      r901Boundary
        ? 'AppErrorBoundary rendered'
        : `failedKeywords=${r901Failures.join(',') || 'none'}, conquestDexVisible=${conquestDexSectionVisible}`,
    );

    const routeResults = [];
    for (const route of subPanelRoutes) {
      const selected = await selectPaletteCommand(client, {
        query: route.query,
        optionPattern: route.optionPattern,
        label: route.label,
      });
      const synced =
        selected &&
        (await waitForUrlTabAndPanel(
          client,
          route.tab,
          route.panel,
          `${route.label} URL ?tab=${route.tab}&panel=${route.panel}`,
        ));
      routeResults.push({ label: route.label, ok: Boolean(selected && synced) });
    }
    const allSubPanelsOk = routeResults.every((r) => r.ok);

    // Verify Page.reload restores ?tab=staff&panel=matrix cleanly
    let reloadPersisted = false;
    if (allSubPanelsOk) {
      await reloadAndWaitHydrated(client, 'hydration after reload on ?tab=staff&panel=matrix');
      reloadPersisted = await waitForUrlTabAndPanel(
        client,
        'staff',
        'matrix',
        'Page.reload preserves ?tab=staff&panel=matrix',
      );
    }

    // Verify browser Back/Forward history across post-R641 sub-panels
    let backToMatchesOk = false;
    let backToRecruitmentOk = false;
    let forwardToMatchesOk = false;
    if (reloadPersisted) {
      await client.evaluate(`window.history.back(); true;`);
      backToMatchesOk = await waitForUrlTabAndPanel(
        client,
        'matches',
        'trends',
        'Browser Back restores ?tab=matches&panel=trends',
      );
      if (backToMatchesOk) {
        await client.evaluate(`window.history.back(); true;`);
        backToRecruitmentOk = await waitForUrlTabAndPanel(
          client,
          'recruitment',
          'audit',
          'Browser Back restores ?tab=recruitment&panel=audit',
        );
      }
      if (backToRecruitmentOk) {
        await client.evaluate(`window.history.forward(); true;`);
        forwardToMatchesOk = await waitForUrlTabAndPanel(
          client,
          'matches',
          'trends',
          'Browser Forward restores ?tab=matches&panel=trends',
        );
      }
    }

    const navBoundary = await hasErrorBoundary(client);
    check(
      'CommandPaletteModal post-R641 sub-panels sync ?tab=/?panel= URLs, persist across reload, and support Back/Forward history',
      Boolean(
        allSubPanelsOk &&
        reloadPersisted &&
        backToMatchesOk &&
        backToRecruitmentOk &&
        forwardToMatchesOk &&
        !navBoundary,
      ),
      `routes=${routeResults.map((r) => `${r.label}:${r.ok}`).join(',')}, reload=${reloadPersisted}, back1=${backToMatchesOk}, back2=${backToRecruitmentOk}, fwd=${forwardToMatchesOk}`,
    );

    // 7. Post-R641 overlay commands: Share & Export Report, Save Library, Knowledge Base.
    const overlaySpecs = [
      {
        query: 'Share & Export Report',
        optionPattern: 'Share & Export Report',
        openExpr: `Boolean(document.querySelector('section[aria-label="Choose a report"]'))`,
        label: 'Share & Export Report modal',
      },
      {
        query: 'Save Library',
        optionPattern: '^Save Library',
        openExpr: `Boolean(document.getElementById('save-library-drawer'))`,
        label: 'Save Library drawer',
      },
      {
        query: 'Verified Knowledge Base',
        optionPattern: 'Verified Knowledge Base',
        openExpr: `Boolean(document.querySelector('[role="dialog"][aria-label="FM27 verified knowledge base"]'))`,
        label: 'Knowledge Base modal',
      },
    ];

    const overlayResults = [];
    for (const overlay of overlaySpecs) {
      await client
        .waitFor(`!document.querySelector('[role="dialog"]')`, {
          timeout: 5000,
          interval: 100,
          label: `no open dialog before ${overlay.label}`,
        })
        .catch(() => false);
      const selected = await selectPaletteCommand(client, {
        query: overlay.query,
        optionPattern: overlay.optionPattern,
        label: overlay.label,
      });
      const opened =
        selected &&
        Boolean(
          await client
            .waitFor(overlay.openExpr, {
              timeout: 15000,
              interval: 150,
              label: `${overlay.label} opens from CommandPaletteModal`,
            })
            .catch(() => false),
        );
      let closed = false;
      if (opened) {
        await client
          .evaluate(
            `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
          )
          .catch(() => null);
        await pressKey(client, { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        closed = Boolean(
          await client
            .waitFor(`!(${overlay.openExpr})`, {
              timeout: 8000,
              interval: 100,
              label: `${overlay.label} closes on Escape`,
            })
            .catch(() => false),
        );
      }
      overlayResults.push({
        label: overlay.label,
        ok: Boolean(selected && opened && closed),
        detail: `sel=${selected},open=${opened},close=${closed}`,
      });
    }

    const overlayBoundary = await hasErrorBoundary(client);
    check(
      'CommandPaletteModal launches Share & Export Report, Save Library, and Knowledge Base overlays cleanly',
      Boolean(overlayResults.every((r) => r.ok) && !overlayBoundary),
      overlayResults.map((r) => `${r.label}:${r.ok}(${r.detail})`).join(', '),
    );

    // 8. Matchday Companion handoff into TacticalWarRoom companion mode
    await client
      .waitFor(`!document.querySelector('[role="dialog"]')`, {
        timeout: 5000,
        interval: 100,
        label: 'no open dialog before Matchday Companion command',
      })
      .catch(() => false);
    const companionSelected = await selectPaletteCommand(client, {
      query: 'Matchday Companion',
      optionPattern: '^Matchday Companion',
      label: 'Matchday Companion',
    });
    const companionActivated =
      companionSelected &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const main = document.querySelector('main[data-active-tab="tactics"]');
              if (!main) return false;
              const text = (main.innerText || '').replace(/\\s+/g, ' ');
              return /Matchday Touchline Companion/i.test(text);
            })()`,
            {
              timeout: 15000,
              interval: 150,
              label: 'TacticalWarRoom Matchday Companion mode activated',
            },
          )
          .catch(() => false),
      );
    const companionBoundary = await hasErrorBoundary(client);
    check(
      'CommandPaletteModal Matchday Companion activates TacticalWarRoom companion mode cleanly',
      Boolean(companionSelected && companionActivated && !companionBoundary),
      companionBoundary
        ? 'AppErrorBoundary rendered'
        : `selected=${companionSelected}, activated=${companionActivated}`,
    );
  } finally {
    await seedAndReload(client, seedJson, 're-seed Arsenal after CommandPaletteModal scenario');
  }
}
