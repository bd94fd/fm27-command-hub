/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R767-R768):
 *  - R767: SeasonRecapAwardsCard switches cleanly across Overview & Awards,
 *    Best XI Lab, Squad Grades, and Loaned Out tabs (verifying populated
 *    loaned-out rows for Fabio Vieira & Reiss Nelson)
 *  - R768: SquadProgressionView Youth Intake & Newgen Radar switches between
 *    Managed Club and Worldwide U18, shows worldwide-intake-wave-strip,
 *    activates Filter U18, filters by position (DEF/MID/FWD), and shows the
 *    legacy fallback notice when worldwide intake data is absent
 */

import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitForDownload } from '../browser.mjs';
import { buildProgressionArchiveSeed } from '../campaign-seed.mjs';
import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  SEEDED_HYDRATED_EXPR,
} from './helpers.mjs';

const PROGRESSION_ARCHIVE_KEY = 'fm27_command_hub_progression_archive_v1';

async function clickRecapTab(client, patternSource, label) {
  const clicked = Boolean(
    await client.evaluate(`(() => {
      const re = new RegExp(${JSON.stringify(patternSource)}, 'i');
      const tab = [...document.querySelectorAll('main [role="tab"]')].find(
        (el) =>
          el.getClientRects().length > 0 &&
          re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!tab) return false;
      tab.click();
      return true;
    })()`),
  );
  if (!clicked) return false;
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const re = new RegExp(${JSON.stringify(patternSource)}, 'i');
          const tab = [...document.querySelectorAll('main [role="tab"]')].find(
            (el) =>
              el.getClientRects().length > 0 &&
              re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          return Boolean(tab && tab.getAttribute('aria-selected') === 'true');
        })()`,
        { timeout: 10000, interval: 150, label: `SeasonRecap tab ${label}` },
      )
      .catch(() => false),
  );
}

export async function runRecapAndYouthRadarScenario({ client, args, seedJson, check }) {
  try {
    // -------------------------------------------------------------------------
    // R767: All four core SeasonRecapAwardsCard tabs including populated Loaned Out
    // -------------------------------------------------------------------------
    const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
    await client.navigate(journeyUrl, 0);
    await client
      .waitFor(
        `(() => {
          const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
          return Boolean(${SEEDED_HYDRATED_EXPR}) && /Overview\\s*&\\s*Awards|Best XI Lab/i.test(text);
        })()`,
        { timeout: 15000, interval: 200, label: 'R767 SeasonRecapAwardsCard visible on Journey' },
      )
      .catch(() => false);

    const overviewTabOk = await clickRecapTab(
      client,
      'Overview\\s*&\\s*Awards',
      'Overview & Awards',
    );
    const overviewContentOk = Boolean(
      overviewTabOk &&
      (await client
        .waitFor(
          `(() => {
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return /Bukayo Saka|Kai Havertz|Martin Odegaard|Season Recap/i.test(text);
          })()`,
          { timeout: 8000, interval: 150, label: 'R767 Overview & Awards populated' },
        )
        .catch(() => false)),
    );

    const bestXiTabOk = await clickRecapTab(client, 'Best XI Lab', 'Best XI Lab');
    const bestXiContentOk = Boolean(
      bestXiTabOk &&
      (await client
        .waitFor(
          `(() => {
            const card = document.querySelector('[data-testid*="best-xi"], [aria-label="Best XI view mode"]');
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return Boolean(card && /David Raya|William Saliba|Bukayo Saka/i.test(text));
          })()`,
          { timeout: 8000, interval: 150, label: 'R767 Best XI Lab populated' },
        )
        .catch(() => false)),
    );

    const squadGradesTabOk = await clickRecapTab(client, 'Squad Grades', 'Squad Grades');
    const squadGradesContentOk = Boolean(
      squadGradesTabOk &&
      (await client
        .waitFor(
          `(() => {
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return /Bukayo Saka/i.test(text) && /Avg Rating|Score/i.test(text);
          })()`,
          { timeout: 8000, interval: 150, label: 'R767 Squad Grades populated' },
        )
        .catch(() => false)),
    );

    const loanedOutTabOk = await clickRecapTab(client, 'Loaned Out', 'Loaned Out');
    const loanedOutContentOk = Boolean(
      loanedOutTabOk &&
      (await client
        .waitFor(
          `(() => {
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return (
              text.includes('Fabio Vieira') &&
              text.includes('Reiss Nelson') &&
              !document.querySelector('[data-testid="season-recap-loans-empty"]')
            );
          })()`,
          { timeout: 8000, interval: 150, label: 'R767 Loaned Out populated rows' },
        )
        .catch(() => false)),
    );

    const r767Boundary = await hasErrorBoundary(client);
    check(
      'R767 SeasonRecapAwardsCard switches cleanly across Overview, Best XI Lab, Squad Grades, and populated Loaned Out tabs',
      Boolean(
        overviewContentOk &&
        bestXiContentOk &&
        squadGradesContentOk &&
        loanedOutContentOk &&
        !r767Boundary,
      ),
      r767Boundary
        ? 'AppErrorBoundary rendered'
        : `overview=${overviewContentOk}, bestXi=${bestXiContentOk}, grades=${squadGradesContentOk}, loans=${loanedOutContentOk}`,
    );

    // -------------------------------------------------------------------------
    // R884: Player Spotlight scope switching, Next/Previous stepping, and PNG download
    // -------------------------------------------------------------------------
    const spotlightDownloadDir = mkdtempSync(join(tmpdir(), 'fm27-e2e-spotlight-png-'));
    let spotlightTabOk = false;
    let spotlightStepOk = false;
    let spotlightLoanScopeOk = false;
    let spotlightPngOk = false;
    let spotlightPngBytes = 0;
    try {
      spotlightTabOk = await clickRecapTab(client, 'Player Spotlight', 'Player Spotlight');
      const spotlightMounted = Boolean(
        spotlightTabOk &&
        (await client
          .waitFor(
            `(() => {
              const panel = document.querySelector('[data-testid="season-recap-player-spotlight"]');
              const counter = document.querySelector('[data-testid="season-recap-spotlight-counter"]');
              return Boolean(
                panel &&
                panel.getClientRects().length > 0 &&
                /^1\\s+of\\s+\\d+$/i.test((counter?.textContent || '').trim()),
              );
            })()`,
            { timeout: 10000, interval: 150, label: 'R884 Player Spotlight mounted' },
          )
          .catch(() => false)),
      );

      if (spotlightMounted) {
        const initialPickerVal = String(
          (await client.evaluate(
            `document.getElementById('season-recap-spotlight-picker')?.value || ''`,
          )) || '',
        );

        await client.evaluate(`(() => {
          const panel = document.querySelector('[data-testid="season-recap-player-spotlight"]');
          if (!panel) return false;
          const nextBtn = [...panel.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /^Next$/i.test((b.textContent || '').trim()),
          );
          if (nextBtn) nextBtn.click();
          return Boolean(nextBtn);
        })()`);

        const steppedNext = Boolean(
          await client
            .waitFor(
              `(() => {
                const counter = (document.querySelector('[data-testid="season-recap-spotlight-counter"]')?.textContent || '').trim();
                const val = document.getElementById('season-recap-spotlight-picker')?.value || '';
                return /^2\\s+of\\s+\\d+$/i.test(counter) && val !== ${JSON.stringify(initialPickerVal)};
              })()`,
              { timeout: 8000, interval: 120, label: 'R884 Spotlight Next stepped to Player 2' },
            )
            .catch(() => false),
        );

        await client.evaluate(`(() => {
          const panel = document.querySelector('[data-testid="season-recap-player-spotlight"]');
          if (!panel) return false;
          const prevBtn = [...panel.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /^Previous$/i.test((b.textContent || '').trim()),
          );
          if (prevBtn) prevBtn.click();
          return Boolean(prevBtn);
        })()`);

        const steppedPrev =
          steppedNext &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const counter = (document.querySelector('[data-testid="season-recap-spotlight-counter"]')?.textContent || '').trim();
                  return /^1\\s+of\\s+\\d+$/i.test(counter);
                })()`,
                {
                  timeout: 8000,
                  interval: 120,
                  label: 'R884 Spotlight Previous returned to Player 1',
                },
              )
              .catch(() => false),
          );
        spotlightStepOk = steppedPrev;

        // Switch scope to Loaned Out and verify loaned-out player renders
        await client.evaluate(`(() => {
          const group = document.querySelector('[role="group"][aria-label="Spotlight player scope"]');
          if (!group) return false;
          const btn = [...group.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /Loaned Out/i.test(b.textContent || ''),
          );
          if (btn) btn.click();
          return Boolean(btn);
        })()`);

        spotlightLoanScopeOk = Boolean(
          await client
            .waitFor(
              `(() => {
                const panel = document.querySelector('[data-testid="season-recap-player-spotlight"]');
                const text = (panel?.innerText || '').replace(/\\s+/g, ' ');
                return /Fabio Vieira|Reiss Nelson/i.test(text);
              })()`,
              { timeout: 8000, interval: 150, label: 'R884 Spotlight Loaned Out scope populated' },
            )
            .catch(() => false),
        );

        // Switch back to Active Squad and verify Save Season Card PNG download
        await client.evaluate(`(() => {
          const group = document.querySelector('[role="group"][aria-label="Spotlight player scope"]');
          if (!group) return false;
          const btn = [...group.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /Active Squad/i.test(b.textContent || ''),
          );
          if (btn) btn.click();
          return Boolean(btn);
        })()`);
        await client
          .waitFor(
            `(() => {
              const counter = (document.querySelector('[data-testid="season-recap-spotlight-counter"]')?.textContent || '').trim();
              return /^1\\s+of\\s+\\d+$/i.test(counter);
            })()`,
            { timeout: 8000, interval: 150, label: 'R884 Spotlight Active Squad restored' },
          )
          .catch(() => false);

        await client.send('Page.setDownloadBehavior', {
          behavior: 'allow',
          downloadPath: spotlightDownloadDir,
        });
        const clickedPng = Boolean(
          await client.evaluate(`(() => {
            const panel = document.querySelector('[data-testid="season-recap-player-spotlight"]');
            if (!panel) return false;
            const btn = [...panel.querySelectorAll('button')].find(
              (b) => b.getClientRects().length > 0 && /Save Season Card PNG/i.test(b.textContent || ''),
            );
            if (!btn) return false;
            btn.scrollIntoView({ block: 'center' });
            btn.click();
            return true;
          })()`),
        );
        if (clickedPng) {
          const downloadedPath = await waitForDownload(spotlightDownloadDir, {
            timeout: 15000,
            interval: 200,
            extension: '.png',
            minBytes: 1024,
          }).catch(() => null);
          if (downloadedPath) {
            spotlightPngBytes = statSync(downloadedPath).size;
            spotlightPngOk = spotlightPngBytes >= 1024;
          }
        }
      }
    } finally {
      rmSync(spotlightDownloadDir, { recursive: true, force: true });
    }

    const r884Boundary = await hasErrorBoundary(client);
    check(
      'R884 Player Spotlight switches Active Squad/Loaned Out scopes, steps Next/Previous, and downloads a valid PNG card',
      Boolean(
        spotlightTabOk &&
        spotlightStepOk &&
        spotlightLoanScopeOk &&
        spotlightPngOk &&
        !r884Boundary,
      ),
      r884Boundary
        ? 'AppErrorBoundary rendered'
        : `tab=${spotlightTabOk}, step=${spotlightStepOk}, loanScope=${spotlightLoanScopeOk}, pngOk=${spotlightPngOk} (${spotlightPngBytes} bytes)`,
    );

    // -------------------------------------------------------------------------
    // R768: SquadProgressionView Worldwide U18 radar, wave strip, position filters & legacy fallback
    // -------------------------------------------------------------------------
    const worldwideArchive = buildProgressionArchiveSeed({
      includeWorldwideU18: true,
      includeStalledU23: true,
    });
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(PROGRESSION_ARCHIVE_KEY)}, ${JSON.stringify(worldwideArchive)}); true;`,
    );

    const progressionUrl = new URL('?tab=squad&panel=progression', args.url).toString();
    await client.navigate(progressionUrl, 0);
    await reloadAndWaitHydrated(client, 'Squad Progression hydrated with Worldwide U18 archive');

    const waveStripOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const strip = document.querySelector('[data-testid="worldwide-intake-wave-strip"]');
            return Boolean(strip && strip.getClientRects().length > 0);
          })()`,
          { timeout: 12000, interval: 200, label: 'R768 worldwide-intake-wave-strip visible' },
        )
        .catch(() => false),
    );

    // Click "Filter U18" from the wave alert strip (switches scope to Worldwide U18 / U18 filter)
    let filterU18Ok = false;
    let positionFilterOk = false;
    if (waveStripOk) {
      await client.evaluate(`(() => {
        const strip = document.querySelector('[data-testid="worldwide-intake-wave-strip"]');
        if (!strip) return false;
        const btn = [...strip.querySelectorAll('button')].find((b) =>
          /Filter U18|Worldwide U18/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (btn) btn.click();
        return Boolean(btn);
      })()`);

      filterU18Ok = Boolean(
        await client
          .waitFor(
            `(() => {
              const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
              return (
                text.includes('Mateo Silva') &&
                text.includes('Noah Lindqvist') &&
                text.includes('Kauan Costa')
              );
            })()`,
            { timeout: 10000, interval: 150, label: 'R768 Worldwide U18 arrivals rendered' },
          )
          .catch(() => false),
      );

      if (filterU18Ok) {
        // Filter by DEF position inside Youth intake position filter and confirm Mateo Silva stays while Kauan Costa (ST) is filtered out of the prospect list
        await client.evaluate(`(() => {
          const group =
            document.querySelector('[role="group"][aria-label="Youth intake position filter"]') ||
            document.querySelector('main');
          if (!group) return false;
          const btn = [...group.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /^DEF\\b/i.test((b.textContent || '').trim()),
          );
          if (btn) btn.click();
          return Boolean(btn);
        })()`);
        const defFiltered = Boolean(
          await client
            .waitFor(
              `(() => {
                const sec = document.querySelector('section[aria-label="Youth Intake and Newgen Radar"]');
                if (!sec) return false;
                const clone = sec.cloneNode(true);
                clone.querySelector('[data-testid="worldwide-intake-wave-strip"]')?.remove();
                const text = (clone.textContent || '').replace(/\\s+/g, ' ');
                return text.includes('Mateo Silva') && !text.includes('Kauan Costa');
              })()`,
              { timeout: 8000, interval: 150, label: 'R768 Worldwide U18 DEF filter active' },
            )
            .catch(() => false),
        );

        // Reset back to All positions
        await client.evaluate(`(() => {
          const group =
            document.querySelector('[role="group"][aria-label="Youth intake position filter"]') ||
            document.querySelector('main');
          if (!group) return false;
          const btn = [...group.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /^All\\b/i.test((b.textContent || '').trim()),
          );
          if (btn) btn.click();
          return Boolean(btn);
        })()`);
        positionFilterOk = defFiltered;
      }
    }

    // Now test legacy fallback notice when worldwideU18Intake is absent
    const legacyArchive = buildProgressionArchiveSeed({
      includeWorldwideU18: false,
      includeStalledU23: true,
    });
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(PROGRESSION_ARCHIVE_KEY)}, ${JSON.stringify(legacyArchive)}); true;`,
    );
    await reloadAndWaitHydrated(client, 'Squad Progression hydrated with legacy archive');

    await client
      .waitFor(
        `(() => {
          const group = document.querySelector('[role="group"][aria-label="Youth intake radar scope"]');
          if (!group) return false;
          const btn = [...group.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /Worldwide U18/i.test((b.textContent || '').trim()),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`,
        {
          timeout: 12000,
          interval: 150,
          label: 'R768 click Worldwide U18 scope on legacy archive',
        },
      )
      .catch(() => false);

    const legacyFallbackOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const el = document.querySelector('[data-testid="worldwide-intake-legacy-fallback"]');
            if (!el || el.getClientRects().length === 0) return false;
            return /Worldwide U18 tracking starts on your next save import/i.test(el.textContent || '');
          })()`,
          { timeout: 10000, interval: 150, label: 'R768 Worldwide U18 legacy fallback notice' },
        )
        .catch(() => false),
    );

    const r768Boundary = await hasErrorBoundary(client);
    check(
      'R768 SquadProgressionView Worldwide U18 wave strip, Filter U18, position filters, and legacy fallback work cleanly',
      Boolean(waveStripOk && filterU18Ok && positionFilterOk && legacyFallbackOk && !r768Boundary),
      r768Boundary
        ? 'AppErrorBoundary rendered'
        : `waveStrip=${waveStripOk}, filterU18=${filterU18Ok}, posFilter=${positionFilterOk}, legacyFallback=${legacyFallbackOk}`,
    );
  } finally {
    await client
      .evaluate(`localStorage.removeItem(${JSON.stringify(PROGRESSION_ARCHIVE_KEY)}); true;`)
      .catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after R767-R768 scenario');
  }
}
