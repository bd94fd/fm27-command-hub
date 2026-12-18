/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Save Chronicle chapter edit, undo toast recovery,
 * and IndexedDB persistence across a full page reload (R454/R465).
 */

import { hasErrorBoundary, SEEDED_HYDRATED_EXPR, setInputValue } from './helpers.mjs';

export async function runSaveChronicleScenario({ client, profile, args, check }) {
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
    await client.send('Page.reload', { ignoreCache: true });
    await client.waitFor(SEEDED_HYDRATED_EXPR, {
      timeout: 20000,
      interval: 200,
      label: 'hydration after Save Chronicle reload',
    });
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
}
