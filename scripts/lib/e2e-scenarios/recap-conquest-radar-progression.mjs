/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R799-R802 & R805):
 *  - R799: SeasonRecapAwardsCard Manager Report Card (overall grade + Style Fingerprint)
 *    and Season Data Graphics (SVG charts)
 *  - R800: OpponentConquestDexPanel Nemesis spotlight (Bournemouth, 0W across 2 meetings)
 *    and interactive Nemesis filtering
 *  - R801: Manager Action Radar (desktop ManagerActionRadarCard / mobile MobileClubHome)
 *    alert dismiss persistence across reload and Restore action
 *  - R802: Stalled U23 Prospect Detector in SquadProgressionView (90+ day archive,
 *    alert strip, Review Stalled U23, stalled-u23-table rows)
 *  - R805: Shortlist Hide Future Contract Entries toggle (Exequiel Palacios) and
 *    currency switcher propagation
 */

import { buildProgressionArchiveSeed } from '../campaign-seed.mjs';
import {
  hasErrorBoundary,
  openTransfersShortlistSubTab,
  reloadAndWaitHydrated,
  seedAndReload,
  SEEDED_HYDRATED_EXPR,
} from './helpers.mjs';

const PROGRESSION_ARCHIVE_KEY = 'fm27_command_hub_progression_archive_v1';
const RADAR_DISMISSALS_KEY = 'fm27_manager_action_radar_dismissals_v1';
const SAVED_MATCH_TABLES_KEY = 'fm27_saved_match_tables_v1';

export async function runRecapConquestRadarProgressionScenario({
  client,
  profile,
  args,
  seedJson,
  check,
}) {
  try {
    // -------------------------------------------------------------------------
    // R799: Manager Report Card, Style Fingerprint, and Season Data Graphics SVGs
    // -------------------------------------------------------------------------
    const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
    await client.navigate(journeyUrl, 0);
    await client
      .waitFor(
        `(() => {
          const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
          return Boolean(${SEEDED_HYDRATED_EXPR}) && /Manager Card|Data Graphics/i.test(text);
        })()`,
        { timeout: 15000, interval: 200, label: 'R799 Season Recap tabs visible' },
      )
      .catch(() => false);

    await client.evaluate(`(() => {
      const tab = [...document.querySelectorAll('main [role="tab"]')].find(
        (el) => el.getClientRects().length > 0 && /Manager Card/i.test(el.textContent || ''),
      );
      if (tab) tab.click();
      return Boolean(tab);
    })()`);

    const managerCardOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return /Style Fingerprint|Manager Report Card|Overall Grade/i.test(text) && /Attack|Defence|Squad|Overall/i.test(text);
          })()`,
          { timeout: 10000, interval: 150, label: 'R799 Manager Card + Style Fingerprint' },
        )
        .catch(() => false),
    );

    await client.evaluate(`(() => {
      const tab = [...document.querySelectorAll('main [role="tab"]')].find(
        (el) => el.getClientRects().length > 0 && /Data Graphics/i.test(el.textContent || ''),
      );
      if (tab) tab.click();
      return Boolean(tab);
    })()`);

    const dataGraphicsOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const svgs = [...document.querySelectorAll('main svg')].filter(
              (s) => s.getClientRects().length > 0 && s.getBoundingClientRect().width >= 120,
            );
            return svgs.length >= 1;
          })()`,
          { timeout: 10000, interval: 150, label: 'R799 Season Data Graphics SVG charts' },
        )
        .catch(() => false),
    );

    const r799Boundary = await hasErrorBoundary(client);
    check(
      'R799 SeasonRecapAwardsCard renders Manager Report Card, Style Fingerprint, and Season Data Graphics SVGs',
      Boolean(managerCardOk && dataGraphicsOk && !r799Boundary),
      r799Boundary
        ? 'AppErrorBoundary rendered'
        : `managerCard=${managerCardOk}, dataGraphics=${dataGraphicsOk}`,
    );

    // -------------------------------------------------------------------------
    // R800: Opponent Conquest Dex & Nemesis spotlight (Bournemouth)
    // -------------------------------------------------------------------------
    const matchesUrl = new URL('?tab=matches', args.url).toString();
    await client.navigate(matchesUrl, 0);
    await client
      .waitFor(
        `Boolean(document.querySelector('[data-purpose="desktop-drawer-toggle-conquest-dex"]') || document.querySelector('section[aria-label="Opponent Conquest Dex and Nemesis"]'))`,
        { timeout: 15000, interval: 200, label: 'R800 Opponent Conquest Dex trigger or panel' },
      )
      .catch(() => false);

    // Expand Conquest Dex if collapsed (desktop command bar or mobile stacked panel)
    await client.evaluate(`(() => {
      const desktopToggle = document.querySelector('[data-purpose="desktop-drawer-toggle-conquest-dex"]');
      if (desktopToggle && desktopToggle.getClientRects().length > 0) {
        if (desktopToggle.getAttribute('aria-expanded') !== 'true') desktopToggle.click();
        return true;
      }
      const sec = document.querySelector('section[aria-label="Opponent Conquest Dex and Nemesis"]');
      if (!sec) return false;
      const btn = [...sec.querySelectorAll('button')].find((b) =>
        /Expand Conquest Dex/i.test(b.textContent || ''),
      );
      if (btn) btn.click();
      return true;
    })()`);

    const nemesisVisibleOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const btn = document.querySelector('[data-purpose="nemesis-spotlight"]');
            if (!btn || btn.getClientRects().length === 0) return false;
            return (btn.textContent || '').includes('Bournemouth');
          })()`,
          {
            timeout: 10000,
            interval: 150,
            label: 'R800 Nemesis Spotlight button shows Bournemouth',
          },
        )
        .catch(() => false),
    );

    let nemesisFilterOk = false;
    if (nemesisVisibleOk) {
      // Click the Nemesis Spotlight toggle button — MatchLogArchive collapses Conquest Dex and
      // renders [data-purpose="opponent-filter-active-bar"] for Bournemouth.
      await client.evaluate(`(() => {
        const btn = document.querySelector('[data-purpose="nemesis-spotlight"]');
        if (btn) btn.click();
        return Boolean(btn);
      })()`);
      nemesisFilterOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const bar = document.querySelector('[data-purpose="opponent-filter-active-bar"]');
              return Boolean(
                bar &&
                bar.getClientRects().length > 0 &&
                (bar.textContent || '').includes('Bournemouth'),
              );
            })()`,
            { timeout: 8000, interval: 150, label: 'R800 Nemesis opponent filter active bar' },
          )
          .catch(() => false),
      );
      // Clear the active opponent filter so later scenarios stay clean
      await client.evaluate(`(() => {
        const bar = document.querySelector('[data-purpose="opponent-filter-active-bar"]');
        const clearBtn = bar ? bar.querySelector('button') : null;
        if (clearBtn) clearBtn.click();
      })()`);
    }

    const r800Boundary = await hasErrorBoundary(client);
    check(
      'R800 Opponent Conquest Dex renders Nemesis spotlight for Bournemouth and filters cleanly',
      Boolean(nemesisVisibleOk && nemesisFilterOk && !r800Boundary),
      r800Boundary
        ? 'AppErrorBoundary rendered'
        : `nemesisVisible=${nemesisVisibleOk}, nemesisFilter=${nemesisFilterOk}`,
    );

    // -------------------------------------------------------------------------
    // R882: SavedMatchTablesBar (save, apply, rename, reload, delete) & inline managerNote reload persistence
    // -------------------------------------------------------------------------
    await client.evaluate(
      `localStorage.removeItem(${JSON.stringify(SAVED_MATCH_TABLES_KEY)}); true;`,
    );
    await client.evaluate(`(() => {
      const desktopToggle = document.querySelector('[data-purpose="desktop-drawer-toggle-saved-tables"]');
      if (desktopToggle && desktopToggle.getClientRects().length > 0 && desktopToggle.getAttribute('aria-expanded') !== 'true') {
        desktopToggle.click();
      }
      return true;
    })()`);
    const savedBarReady = Boolean(
      await client
        .waitFor(`Boolean(document.querySelector('[data-purpose="saved-record-tables-bar"]'))`, {
          timeout: 10000,
          interval: 150,
          label: 'R882 SavedMatchTablesBar visible',
        })
        .catch(() => false),
    );

    let r882TableSaved = false;
    let r882TableRenamed = false;
    let r882TablePersisted = false;
    let r882TableDeleted = false;
    let r882NotePersisted = false;
    if (savedBarReady) {
      // Save current view
      const openedCreate = Boolean(
        await client.evaluate(`(() => {
          const bar = document.querySelector('[data-purpose="saved-record-tables-bar"]');
          if (!bar) return false;
          const btn = [...bar.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /Save Current View/i.test(b.textContent || ''),
          );
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );
      if (openedCreate) {
        await client
          .waitFor(
            `Boolean(document.querySelector('form[data-purpose="save-record-table-form"]'))`,
            {
              timeout: 8000,
              interval: 120,
              label: 'R882 save-record-table-form visible',
            },
          )
          .catch(() => false);
        await client.evaluate(`(() => {
          const form = document.querySelector('form[data-purpose="save-record-table-form"]');
          const input = form?.querySelector('input[type="text"]');
          if (!form || !input) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(input, 'R882 E2E Table');
          else input.value = 'R882 E2E Table';
          input.dispatchEvent(new Event('input', { bubbles: true }));
          const submit = form.querySelector('button[type="submit"]');
          if (submit) submit.click();
          return true;
        })()`);
        r882TableSaved = Boolean(
          await client
            .waitFor(
              `(() => {
                const cards = [...document.querySelectorAll('[data-purpose="saved-record-table-card"]')];
                return cards.some((c) => (c.innerText || '').includes('R882 E2E Table'));
              })()`,
              { timeout: 8000, interval: 120, label: 'R882 saved table card rendered' },
            )
            .catch(() => false),
        );
      }

      if (r882TableSaved) {
        // Apply and rename the saved table
        await client.evaluate(`(() => {
          const card = [...document.querySelectorAll('[data-purpose="saved-record-table-card"]')].find(
            (c) => (c.innerText || '').includes('R882 E2E Table'),
          );
          if (!card) return false;
          const renameBtn = [...card.querySelectorAll('button')].find(
            (b) => /Rename/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
          );
          if (renameBtn) renameBtn.click();
          return Boolean(renameBtn);
        })()`);

        const renameInputReady = Boolean(
          await client
            .waitFor(
              `Boolean(document.querySelector('[data-purpose="saved-record-table-card"] input[type="text"]'))`,
              { timeout: 8000, interval: 120, label: 'R882 rename input visible' },
            )
            .catch(() => false),
        );
        if (renameInputReady) {
          await client.evaluate(`(() => {
            const input = document.querySelector('[data-purpose="saved-record-table-card"] input[type="text"]');
            const form = input?.closest('form');
            if (!input || !form) return false;
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            if (setter) setter.call(input, 'R882 Renamed Table');
            else input.value = 'R882 Renamed Table';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            const submit = form.querySelector('button[type="submit"]');
            if (submit) submit.click();
            return true;
          })()`);
          r882TableRenamed = Boolean(
            await client
              .waitFor(
                `(() => {
                  const cards = [...document.querySelectorAll('[data-purpose="saved-record-table-card"]')];
                  return cards.some((c) => (c.innerText || '').includes('R882 Renamed Table'));
                })()`,
                { timeout: 8000, interval: 120, label: 'R882 renamed table card visible' },
              )
              .catch(() => false),
          );
        }
      }

      // Add an inline managerNote on a match card
      const noteStripReady = Boolean(
        await client
          .waitFor(
            `(() => {
              const strip = document.querySelector('[data-purpose="manager-note-strip"]');
              if (strip && strip.getClientRects().length > 0) return true;
              const expandBtn = [...document.querySelectorAll('main button[aria-expanded="false"]')].find(
                (b) => b.getClientRects().length > 0 && /Bournemouth|Chelsea|Liverpool|Newcastle|Nottingham/i.test(b.textContent || ''),
              );
              if (expandBtn) expandBtn.click();
              return false;
            })()`,
            { timeout: 10000, interval: 150, label: 'R882 manager-note-strip visible' },
          )
          .catch(() => false),
      );
      if (noteStripReady) {
        await client.evaluate(`(() => {
          const strip = document.querySelector('[data-purpose="manager-note-strip"]');
          const btn = strip
            ? [...strip.querySelectorAll('button')].find((b) => /Add Note|Edit Note/i.test(b.textContent || ''))
            : null;
          if (btn) btn.click();
          return Boolean(btn);
        })()`);
        const noteFormReady = Boolean(
          await client
            .waitFor(
              `Boolean(document.querySelector('form[data-purpose="inline-manager-note-form"]'))`,
              {
                timeout: 8000,
                interval: 120,
                label: 'R882 inline-manager-note-form visible',
              },
            )
            .catch(() => false),
        );
        if (noteFormReady) {
          await client.evaluate(`(() => {
            const form = document.querySelector('form[data-purpose="inline-manager-note-form"]');
            const input = form?.querySelector('input[aria-label="Manager Note"]');
            if (!form || !input) return false;
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            if (setter) setter.call(input, 'R882 high-press tactical takeaway');
            else input.value = 'R882 high-press tactical takeaway';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            const submit = form.querySelector('button[type="submit"]');
            if (submit) submit.click();
            return true;
          })()`);
          await client
            .waitFor(
              `(() => {
                const strip = document.querySelector('[data-purpose="manager-note-strip"]');
                const stateRaw = localStorage.getItem('fm27_command_hub_state_v1') || '';
                return Boolean(
                  strip &&
                  (strip.innerText || '').includes('R882 high-press tactical takeaway') &&
                  stateRaw.includes('R882 high-press tactical takeaway'),
                );
              })()`,
              { timeout: 10000, interval: 150, label: 'R882 inline managerNote saved to storage' },
            )
            .catch(() => false);
        }
      }

      // Reload and confirm both saved table and managerNote persist across full page reload
      await reloadAndWaitHydrated(client, 'R882 reload persistence on Matches');
      await client.evaluate(`(() => {
        const desktopToggle = document.querySelector('[data-purpose="desktop-drawer-toggle-saved-tables"]');
        if (desktopToggle && desktopToggle.getClientRects().length > 0 && desktopToggle.getAttribute('aria-expanded') !== 'true') {
          desktopToggle.click();
        }
        return true;
      })()`);
      await client
        .waitFor(`Boolean(document.querySelector('[data-purpose="saved-record-tables-bar"]'))`, {
          timeout: 12000,
          interval: 150,
          label: 'R882 SavedMatchTablesBar remounted after reload',
        })
        .catch(() => false);

      r882TablePersisted = Boolean(
        await client
          .waitFor(
            `(() => {
              const stored = localStorage.getItem(${JSON.stringify(SAVED_MATCH_TABLES_KEY)}) || '';
              const cards = [...document.querySelectorAll('[data-purpose="saved-record-table-card"]')];
              return (
                stored.includes('R882 Renamed Table') &&
                cards.some((c) => (c.innerText || '').includes('R882 Renamed Table'))
              );
            })()`,
            { timeout: 10000, interval: 150, label: 'R882 saved table persisted after reload' },
          )
          .catch(() => false),
      );

      r882NotePersisted = Boolean(
        await client
          .waitFor(
            `(() => {
              const stateRaw = localStorage.getItem('fm27_command_hub_state_v1') || '';
              const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
              if (mainText.includes('R882 high-press tactical takeaway')) {
                return stateRaw.includes('R882 high-press tactical takeaway');
              }
              const expandBtn = [...document.querySelectorAll('main button[aria-expanded="false"]')].find(
                (b) => b.getClientRects().length > 0 && /Bournemouth|Chelsea|Liverpool|Newcastle|Nottingham/i.test(b.textContent || ''),
              );
              if (expandBtn) expandBtn.click();
              return false;
            })()`,
            { timeout: 10000, interval: 150, label: 'R882 managerNote persisted after reload' },
          )
          .catch(() => false),
      );

      // Delete the saved table via inline confirm and verify removal
      if (r882TablePersisted) {
        await client.evaluate(`(() => {
          const card = [...document.querySelectorAll('[data-purpose="saved-record-table-card"]')].find(
            (c) => (c.innerText || '').includes('R882 Renamed Table'),
          );
          if (!card) return false;
          const delBtn = [...card.querySelectorAll('button')].find(
            (b) => /Delete/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()),
          );
          if (delBtn) delBtn.click();
          return Boolean(delBtn);
        })()`);
        const armedConfirm = Boolean(
          await client
            .waitFor(
              `(() => {
                const btn = [...document.querySelectorAll('[data-purpose="saved-record-table-card"] button')].find(
                  (b) => b.getClientRects().length > 0 && /Confirm Delete/i.test(b.textContent || ''),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
              { timeout: 8000, interval: 120, label: 'R882 Confirm Delete saved table' },
            )
            .catch(() => false),
        );
        r882TableDeleted =
          armedConfirm &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const cards = [...document.querySelectorAll('[data-purpose="saved-record-table-card"]')];
                  return !cards.some((c) => (c.innerText || '').includes('R882 Renamed Table'));
                })()`,
                { timeout: 8000, interval: 120, label: 'R882 saved table removed after delete' },
              )
              .catch(() => false),
          );
      }
    }

    const r882Boundary = await hasErrorBoundary(client);
    check(
      'R882 SavedMatchTablesBar saves, renames, persists across reload, and deletes cleanly alongside inline managerNote reload persistence',
      Boolean(
        savedBarReady &&
        r882TableSaved &&
        r882TableRenamed &&
        r882TablePersisted &&
        r882TableDeleted &&
        r882NotePersisted &&
        !r882Boundary,
      ),
      r882Boundary
        ? 'AppErrorBoundary rendered'
        : `bar=${savedBarReady}, saved=${r882TableSaved}, renamed=${r882TableRenamed}, tablePersisted=${r882TablePersisted}, deleted=${r882TableDeleted}, notePersisted=${r882NotePersisted}`,
    );

    // -------------------------------------------------------------------------
    // R801: Since-Last-Save Manager Action Radar dismiss, reload persistence, and restore
    // -------------------------------------------------------------------------
    await client.evaluate(
      `localStorage.removeItem(${JSON.stringify(RADAR_DISMISSALS_KEY)}); true;`,
    );
    const radarUrl =
      profile.name === 'desktop'
        ? new URL('?tab=sync&panel=overview', args.url).toString()
        : new URL('/', args.url).toString();
    await client.navigate(radarUrl, 0);
    await reloadAndWaitHydrated(client, 'R801 Action Radar hydrated');

    const radarSelector =
      profile.name === 'desktop'
        ? '[data-testid="manager-action-radar-card"]'
        : '[data-testid="mobile-action-radar"]';

    const radarMounted = Boolean(
      await client
        .waitFor(`Boolean(document.querySelector(${JSON.stringify(radarSelector)}))`, {
          timeout: 12000,
          interval: 150,
          label: `R801 Action Radar mounted (${profile.name})`,
        })
        .catch(() => false),
    );

    let radarDismissRestoreOk = false;
    let radarDetail = `mounted=${radarMounted}`;
    if (radarMounted) {
      // On desktop, expand card if collapsed
      if (profile.name === 'desktop') {
        await client.evaluate(`(() => {
          const card = document.querySelector('[data-testid="manager-action-radar-card"]');
          if (!card) return;
          const expandBtn = [...card.querySelectorAll('button[aria-expanded="false"]')][0];
          if (expandBtn) expandBtn.click();
        })()`);
      }

      const dismissClicked = Boolean(
        await client
          .waitFor(
            `(() => {
              const root = document.querySelector(${JSON.stringify(radarSelector)});
              if (!root) return false;
              const btn = [...root.querySelectorAll('button[aria-label^="Dismiss "]')][0];
              if (!btn) return false;
              btn.click();
              return true;
            })()`,
            { timeout: 10000, interval: 150, label: 'R801 Dismiss alert button clicked' },
          )
          .catch(() => false),
      );

      const restoreAppeared = Boolean(
        dismissClicked &&
        (await client
          .waitFor(
            `(() => {
              const root = document.querySelector(${JSON.stringify(radarSelector)});
              return Boolean(root && /Restore\\s+\\d+\\s+dismissed/i.test(root.innerText || ''));
            })()`,
            { timeout: 8000, interval: 150, label: 'R801 Restore dismissed button appeared' },
          )
          .catch(() => false)),
      );

      // Reload and confirm dismissal persisted
      if (profile.name !== 'desktop') {
        await client.navigate(radarUrl, 0);
      }
      await reloadAndWaitHydrated(client, 'R801 reload after radar dismiss');
      await client
        .waitFor(`Boolean(document.querySelector(${JSON.stringify(radarSelector)}))`, {
          timeout: 12000,
          interval: 150,
          label: 'R801 Action Radar remounted after reload',
        })
        .catch(() => false);
      if (profile.name === 'desktop') {
        await client.evaluate(`(() => {
          const card = document.querySelector('[data-testid="manager-action-radar-card"]');
          const expandBtn = card ? [...card.querySelectorAll('button[aria-expanded="false"]')][0] : null;
          if (expandBtn) expandBtn.click();
        })()`);
      }
      const persistedAfterReload = Boolean(
        restoreAppeared &&
        (await client
          .waitFor(
            `(() => {
              const root = document.querySelector(${JSON.stringify(radarSelector)});
              return Boolean(root && /Restore\\s+\\d+\\s+dismissed/i.test(root.innerText || ''));
            })()`,
            { timeout: 10000, interval: 150, label: 'R801 dismissed state persisted after reload' },
          )
          .catch(() => false)),
      );

      // Click Restore and verify Restore button disappears
      let restoredOk = false;
      if (persistedAfterReload) {
        await client.evaluate(`(() => {
          const root = document.querySelector(${JSON.stringify(radarSelector)});
          if (!root) return false;
          const btn = [...root.querySelectorAll('button')].find((b) =>
            /Restore\\s+\\d+\\s+dismissed/i.test(b.textContent || ''),
          );
          if (btn) btn.click();
          return Boolean(btn);
        })()`);
        restoredOk = Boolean(
          await client
            .waitFor(
              `(() => {
                const root = document.querySelector(${JSON.stringify(radarSelector)});
                return Boolean(root && !/Restore\\s+\\d+\\s+dismissed/i.test(root.innerText || ''));
              })()`,
              { timeout: 8000, interval: 150, label: 'R801 dismissed alert restored' },
            )
            .catch(() => false),
        );
      }

      radarDismissRestoreOk = Boolean(
        dismissClicked && restoreAppeared && persistedAfterReload && restoredOk,
      );
      radarDetail = `dismiss=${dismissClicked}, restoreBtn=${restoreAppeared}, persisted=${persistedAfterReload}, restored=${restoredOk}`;

      // Click a ManagerActionRadarCard alert CTA and confirm cross-tab navigation + section focus
      if (restoredOk) {
        const beforeUrl = String((await client.evaluate(`window.location.href`)) || '');
        const beforeTab = String(
          (await client.evaluate(
            `document.querySelector('main[data-active-tab]')?.getAttribute('data-active-tab') || ''`,
          )) || '',
        );
        const ctaClicked = Boolean(
          await client.evaluate(`(() => {
            const root = document.querySelector(${JSON.stringify(radarSelector)});
            if (!root) return false;
            const cta = [...root.querySelectorAll('button')].find((b) => {
              if (b.getClientRects().length === 0) return false;
              const aria = b.getAttribute('aria-label') || '';
              const text = (b.textContent || '').replace(/\\s+/g, ' ').trim();
              if (/^Dismiss /i.test(aria) || /Restore\\s+\\d+\\s+dismissed/i.test(text)) return false;
              if (b.hasAttribute('aria-expanded') || b.hasAttribute('aria-pressed')) return false;
              return text.length > 0;
            });
            if (!cta) return false;
            cta.scrollIntoView({ block: 'center' });
            cta.click();
            return true;
          })()`),
        );
        const ctaNavigated =
          ctaClicked &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const main = document.querySelector('main[data-active-tab]');
                  const tab = main?.getAttribute('data-active-tab') || '';
                  const href = window.location.href;
                  return href !== ${JSON.stringify(beforeUrl)} || tab !== ${JSON.stringify(beforeTab)};
                })()`,
                { timeout: 10000, interval: 150, label: 'R801 Radar alert CTA navigated' },
              )
              .catch(() => false),
          );
        const ctaBoundary = await hasErrorBoundary(client);
        check(
          'R801 Manager Action Radar alert CTA navigates cleanly to target panel without errors',
          Boolean(ctaClicked && ctaNavigated && !ctaBoundary),
          ctaBoundary
            ? 'AppErrorBoundary rendered'
            : `ctaClicked=${ctaClicked}, ctaNavigated=${ctaNavigated}`,
        );
      }
    }

    const r801Boundary = await hasErrorBoundary(client);
    check(
      'R801 Manager Action Radar dismisses alerts, persists across reload, and restores cleanly',
      Boolean(radarDismissRestoreOk && !r801Boundary),
      r801Boundary ? 'AppErrorBoundary rendered' : radarDetail,
    );

    // -------------------------------------------------------------------------
    // R802: Stalled U23 Prospect Detector (90+ day progression archive)
    // -------------------------------------------------------------------------
    const stalledArchive = buildProgressionArchiveSeed({
      includeWorldwideU18: true,
      includeStalledU23: true,
    });
    await client.evaluate(
      `localStorage.setItem(${JSON.stringify(PROGRESSION_ARCHIVE_KEY)}, ${JSON.stringify(stalledArchive)}); true;`,
    );
    const progressionUrl = new URL('?tab=squad&panel=progression', args.url).toString();
    await client.navigate(progressionUrl, 0);
    await reloadAndWaitHydrated(client, 'R802 Squad Progression hydrated with 106-day archive');

    const stalledStripOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const strip = document.querySelector('[aria-label="Stalled U23 Prospects"]');
            if (!strip) return false;
            return /Review Stalled U23/i.test(strip.innerText || '');
          })()`,
          { timeout: 12000, interval: 150, label: 'R802 Stalled U23 alert strip visible' },
        )
        .catch(() => false),
    );

    let stalledTableOk = false;
    if (stalledStripOk) {
      await client.evaluate(`(() => {
        const strip = document.querySelector('[aria-label="Stalled U23 Prospects"]');
        const btn = [...(strip?.querySelectorAll('button') || [])].find((b) =>
          /Review Stalled U23/i.test(b.textContent || ''),
        );
        if (btn) btn.click();
        return Boolean(btn);
      })()`);
      stalledTableOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const tbl = document.querySelector('[data-testid="stalled-u23-table"]');
              if (!tbl) return false;
              return (tbl.innerText || '').includes('Ayden Heaven');
            })()`,
            { timeout: 10000, interval: 150, label: 'R802 stalled-u23-table renders Ayden Heaven' },
          )
          .catch(() => false),
      );
    }

    const r802Boundary = await hasErrorBoundary(client);
    check(
      'R802 Stalled U23 Prospect Detector surfaces alert strip and stalled-u23-table for 90+ day stalled U23 prospect',
      Boolean(stalledStripOk && stalledTableOk && !r802Boundary),
      r802Boundary
        ? 'AppErrorBoundary rendered'
        : `strip=${stalledStripOk}, table=${stalledTableOk}`,
    );

    // -------------------------------------------------------------------------
    // R805: Shortlist Hide Future Contract Entries sync and currency propagation
    // -------------------------------------------------------------------------
    const onShortlist = await openTransfersShortlistSubTab(client);
    let r805Ok = false;
    let r805Detail = `onShortlist=${onShortlist}`;
    if (onShortlist) {
      // Switch to Surplus / League Pool cohort so Exequiel Palacios (hasAgreedFutureTransfer) is visible
      await client.evaluate(`(() => {
        const switcher =
          document.querySelector('[role="region"][aria-label="Shortlist switcher"]') ||
          document.querySelector('main');
        const btn = [...(switcher?.querySelectorAll('button') || [])].find(
          (b) => b.getClientRects().length > 0 && /Surplus\\s*\\/\\s*League Pool/i.test(b.textContent || ''),
        );
        if (btn) btn.click();
      })()`);

      const palaciosInitiallyVisible = Boolean(
        await client
          .waitFor(
            `(document.querySelector('main')?.innerText || '').includes('Exequiel Palacios')`,
            { timeout: 8000, interval: 150, label: 'R805 Exequiel Palacios initially visible' },
          )
          .catch(() => false),
      );

      // Open filter drawer and toggle Hide Future Contract Entries (rendered in a portal outside <main>)
      await client.evaluate(`(() => {
        const main = document.querySelector('main');
        const btn = [...(main?.querySelectorAll('button') || [])].find(
          (b) =>
            b.getClientRects().length > 0 &&
            /^Filters\\b/i.test(
              (b.getAttribute('aria-label') || b.textContent || '').replace(/\\s+/g, ' ').trim(),
            ),
        );
        if (btn) btn.click();
      })()`);

      const futureToggleClicked = Boolean(
        await client
          .waitFor(
            `(() => {
              const sw = [...document.querySelectorAll('button[role="switch"]')].find((b) =>
                /Hide Future Contract Entries/i.test(
                  b.textContent || b.getAttribute('aria-label') || '',
                ),
              );
              if (!sw || sw.getClientRects().length === 0) return false;
              if (sw.getAttribute('aria-checked') !== 'true') sw.click();
              return true;
            })()`,
            { timeout: 10000, interval: 150, label: 'R805 Hide Future Contract Entries clicked' },
          )
          .catch(() => false),
      );

      const palaciosHidden = Boolean(
        futureToggleClicked &&
        (await client
          .waitFor(
            `![...document.querySelectorAll('main article')].some((el) => el.getClientRects().length > 0 && Boolean(el.querySelector('input[type="checkbox"][aria-label^="Select "]')) && (el.textContent || '').includes('Exequiel Palacios'))`,
            { timeout: 8000, interval: 150, label: 'R805 Exequiel Palacios hidden by toggle' },
          )
          .catch(() => false)),
      );

      // Toggle back off so Exequiel Palacios reappears
      if (palaciosHidden) {
        await client.evaluate(`(() => {
          const sw = [...document.querySelectorAll('button[role="switch"]')].find((b) =>
            /Hide Future Contract Entries/i.test(
              b.textContent || b.getAttribute('aria-label') || '',
            ),
          );
          if (sw && sw.getAttribute('aria-checked') === 'true') sw.click();
        })()`);
      }

      const palaciosRestored = Boolean(
        palaciosHidden &&
        (await client
          .waitFor(
            `[...document.querySelectorAll('main article')].some((el) => el.getClientRects().length > 0 && Boolean(el.querySelector('input[type="checkbox"][aria-label^="Select "]')) && (el.textContent || '').includes('Exequiel Palacios'))`,
            { timeout: 8000, interval: 150, label: 'R805 Exequiel Palacios restored' },
          )
          .catch(() => false)),
      );

      // Switch save currency to EUR (CurrencyContext is save-scoped via balance/wageSpend) and confirm € renders on shortlist
      const eurSeed = JSON.parse(seedJson);
      eurSeed.balance = '€112.4M';
      eurSeed.wageSpend = '€3.25M/wk';
      if (eurSeed.hydratedFmSave?.decodedPayload?.meta) {
        eurSeed.hydratedFmSave.decodedPayload.meta.balance = '€112.4M';
      }
      await seedAndReload(client, JSON.stringify(eurSeed), 'R805 reload with EUR save currency');
      const onShortlistEur = await openTransfersShortlistSubTab(client);
      const eurRendered = Boolean(
        onShortlistEur &&
        (await client
          .waitFor(`(document.querySelector('main')?.innerText || '').includes('€')`, {
            timeout: 10000,
            interval: 150,
            label: 'R805 EUR currency propagated to Shortlist',
          })
          .catch(() => false)),
      );

      r805Ok = Boolean(
        palaciosInitiallyVisible && palaciosHidden && palaciosRestored && eurRendered,
      );
      r805Detail = `initial=${palaciosInitiallyVisible}, hidden=${palaciosHidden}, restored=${palaciosRestored}, eur=${eurRendered}`;
    }

    const r805Boundary = await hasErrorBoundary(client);
    check(
      'R805 Shortlist syncs Hide Future Contract Entries filter and propagates currency across shortlist valuations',
      Boolean(r805Ok && !r805Boundary),
      r805Boundary ? 'AppErrorBoundary rendered' : r805Detail,
    );
  } finally {
    await client
      .evaluate(
        `(() => {
        localStorage.removeItem(${JSON.stringify(PROGRESSION_ARCHIVE_KEY)});
        localStorage.removeItem(${JSON.stringify(RADAR_DISMISSALS_KEY)});
        localStorage.removeItem(${JSON.stringify(SAVED_MATCH_TABLES_KEY)});
        return true;
      })()`,
      )
      .catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after R799-R805 scenario');
  }
}
