/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Demo Mode entry, isolated mutations, and exit
 * rehydrating the original seeded Arsenal campaign intact (R424/R425/R486).
 */

import {
  EXPECTED_CLUB,
  EXPECTED_PLAYERS,
  hasErrorBoundary,
  readHydratedSummary,
  SEEDED_HYDRATED_EXPR,
  setInputValue,
} from './helpers.mjs';

export async function runDemoModeRehydrationScenario({ client, profile, args, check }) {
  const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
  await client.navigate(journeyUrl, 0);

  const sampleBtnReady = Boolean(
    await client
      .waitFor(
        `(() => {
          if (new URLSearchParams(location.search).get('panel') !== 'journey') return false;
          if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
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
        { timeout: 15000, interval: 200, label: 'Try Sample Club CTA on Journey panel' },
      )
      .catch(() => false),
  );

  let enteredDemo = false;
  let isolatedMutationOk = false;
  let storagePreservedArsenal = false;
  let exitedDemo = false;
  let rehydratedArsenal = false;
  let demoChapterLeaked = false;
  const demoChapterTitle = `DEMO-ISOLATED-${profile.name.toUpperCase()}`;

  if (sampleBtnReady) {
    enteredDemo = Boolean(
      await client
        .waitFor(
          `(() => {
            const banner = [...document.querySelectorAll('[data-demo-mode-banner]')].find(
              (el) => el.getClientRects().length > 0,
            );
            return Boolean(banner && /Demo Mode/i.test(banner.innerText || ''));
          })()`,
          { timeout: 15000, interval: 200, label: 'Demo Mode banner active' },
        )
        .catch(() => false),
    );
  }

  if (enteredDemo) {
    // Perform an isolated mutation inside Demo Mode (create & save a Chronicle chapter)
    const addedChapter = Boolean(
      await client
        .waitFor(
          `(() => {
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
          })()`,
          { timeout: 10000, interval: 200, label: 'Demo Mode Chronicle Add Chapter button' },
        )
        .catch(() => false),
    );

    const inputReady =
      addedChapter &&
      Boolean(
        await client
          .waitFor(`Boolean(document.getElementById('chronicle-chapter-title'))`, {
            timeout: 10000,
            interval: 150,
            label: 'Demo Mode Chronicle title input',
          })
          .catch(() => false),
      );

    if (inputReady) {
      const typed = await setInputValue(client, '#chronicle-chapter-title', demoChapterTitle);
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

        isolatedMutationOk = Boolean(
          await client
            .waitFor(
              `(() => {
                const timeline = document.querySelector('section[aria-label="Chapter timeline"]');
                return Boolean(timeline && (timeline.innerText || '').includes(${JSON.stringify(demoChapterTitle)}));
              })()`,
              { timeout: 10000, interval: 150, label: 'Demo Mode Chronicle mutation rendered' },
            )
            .catch(() => false),
        );
      }
    }

    const storedDuringDemo = await readHydratedSummary(client);
    storagePreservedArsenal = Boolean(
      storedDuringDemo.stored?.clubName === EXPECTED_CLUB &&
      storedDuringDemo.stored?.players === EXPECTED_PLAYERS,
    );

    // Exit Demo Mode
    const clickedExit = Boolean(
      await client.evaluate(`(() => {
        const banners = [...document.querySelectorAll('[data-demo-mode-banner]')].filter(
          (el) => el.getClientRects().length > 0,
        );
        for (const banner of banners) {
          const btn = [...banner.querySelectorAll('button')].find((b) =>
            /Exit Demo/i.test(b.textContent || ''),
          );
          if (btn) {
            btn.click();
            return true;
          }
        }
        return false;
      })()`),
    );

    if (clickedExit) {
      exitedDemo = Boolean(
        await client
          .waitFor(
            `(() => {
              const visibleBanner = [...document.querySelectorAll('[data-demo-mode-banner]')].some(
                (el) => el.getClientRects().length > 0,
              );
              return !visibleBanner && Boolean(${SEEDED_HYDRATED_EXPR});
            })()`,
            { timeout: 15000, interval: 200, label: 'Demo Mode exit and Arsenal rehydration' },
          )
          .catch(() => false),
      );
    }

    if (exitedDemo) {
      const afterExit = await readHydratedSummary(client);
      rehydratedArsenal = Boolean(
        afterExit.hydratedMarker > 0 &&
        afterExit.hasClubText &&
        afterExit.stored?.clubName === EXPECTED_CLUB &&
        afterExit.stored?.players === EXPECTED_PLAYERS,
      );

      // Confirm Demo Mode chapter did not leak into Arsenal's Chronicle
      await client
        .waitFor(
          `(() => {
            const section = document.querySelector('section[aria-label="Save Chronicle"]');
            return Boolean(section && !/Loading Save Chronicle/i.test(section.innerText || ''));
          })()`,
          { timeout: 10000, interval: 150, label: 'Arsenal Chronicle loaded after Demo exit' },
        )
        .catch(() => false);

      demoChapterLeaked = Boolean(
        await client.evaluate(`(() => {
          const section = document.querySelector('section[aria-label="Save Chronicle"]');
          return Boolean(section && (section.innerText || '').includes(${JSON.stringify(demoChapterTitle)}));
        })()`),
      );
    }
  }

  let diagDetail = '';
  if (!enteredDemo) {
    diagDetail = await client
      .evaluate(
        `(() => {
        const main = document.querySelector('main');
        const banners = [...document.querySelectorAll('[data-demo-mode-banner]')].map((el) => ({
          variant: el.getAttribute('data-demo-mode-banner'),
          rects: el.getClientRects().length,
          text: (el.innerText || '').replace(/\\s+/g, ' ').trim(),
        }));
        return 'sampleBtn=' + ${JSON.stringify(sampleBtnReady)} +
          ' tab=' + (main?.getAttribute('data-active-tab') || 'none') +
          ' banners=' + JSON.stringify(banners) +
          ' head=' + JSON.stringify((main?.innerText || '').replace(/\\s+/g, ' ').slice(0, 120));
      })()`,
      )
      .catch(() => '');
  }

  const boundary = await hasErrorBoundary(client);
  check(
    'Demo Mode isolates mutations and exit rehydrates seeded Arsenal campaign intact',
    Boolean(
      enteredDemo &&
      isolatedMutationOk &&
      storagePreservedArsenal &&
      exitedDemo &&
      rehydratedArsenal &&
      !demoChapterLeaked &&
      !boundary,
    ),
    boundary
      ? 'AppErrorBoundary rendered'
      : `entered=${enteredDemo}, mutated=${isolatedMutationOk}, storageIntact=${storagePreservedArsenal}, exited=${exitedDemo}, rehydrated=${rehydratedArsenal}, leaked=${demoChapterLeaked}${diagDetail ? ` (${diagDetail})` : ''}`,
  );
}
