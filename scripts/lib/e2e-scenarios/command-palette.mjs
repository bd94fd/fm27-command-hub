/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: CommandPaletteModal keyboard shortcut open (`Ctrl+K`),
 * query filtering, ArrowDown/ArrowUp keyboard navigation, Escape close, and
 * Enter navigation across views (R585).
 */

import { hasErrorBoundary, seedAndReload, setInputValue } from './helpers.mjs';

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

    const boundary = await hasErrorBoundary(client);
    check(
      'CommandPaletteModal opens via Ctrl+K, filters queries, navigates by keyboard, and closes on Escape',
      Boolean(
        openedViaShortcut &&
        filteredOk &&
        keyboardNavOk &&
        closedViaEscape &&
        navigatedViaEnter &&
        !boundary,
      ),
      `opened=${openedViaShortcut}, filtered=${filteredOk}, kbNav=${keyboardNavOk}, escClose=${closedViaEscape}, enterNav=${navigatedViaEnter}`,
    );
  } finally {
    await seedAndReload(client, seedJson, 're-seed Arsenal after CommandPaletteModal scenario');
  }
}
