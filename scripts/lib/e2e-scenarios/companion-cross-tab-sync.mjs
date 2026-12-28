/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Companion store cross-tab sync & deferred backup-restore
 * notifications across two live Chromium tabs (R826/R892).
 *   1. Dismissing a Manager Action Radar alert in Tab A updates Tab B live via
 *      `BroadcastChannel` / `storage` events without a manual reload.
 *   2. Confirming a v3 backup restore in Tab A carrying `radarDismissals`,
 *      `mentoringPlan`, and `shortlistAgentQuotes` propagates both primary
 *      campaign and companion stores to Tab B atomically after commit finishes.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyProfileEmulation,
  hasErrorBoundary,
  resetBrowserState,
  SEEDED_HYDRATED_EXPR,
  seedAndReload,
} from './helpers.mjs';

const RADAR_DISMISSALS_KEY = 'fm27_manager_action_radar_dismissals_v1';
const MENTORING_PLAN_KEY = 'fm27_mentoring_plan_v1';
const SHORTLIST_QUOTES_KEY = 'fm27_shortlist_agent_quotes_v1';
const USAGE_SIGNALS_KEY = 'fm27_usage_signals_v1';
const RESTORED_CLUB = 'Aston Villa';
const RESTORED_SAVE_DATE = '2026-11-20';
const RESTORED_RADAR_ALERT_ID = 'r892-e2e-restored-dismissal';
const RESTORED_MENTORING_LABEL = 'R892 Leadership Group';
const RESTORED_QUOTE_NOTE = 'R892 cross-tab agent quote';

function buildCompanionRestoreBackupJson(seedJson) {
  const base = JSON.parse(seedJson);
  const incomingState = {
    ...base,
    clubName: RESTORED_CLUB,
    saveDate: RESTORED_SAVE_DATE,
    leagueStandingSub: '3rd · 26 pts (8W 2D 2L)',
    hydratedFmSave: {
      ...base.hydratedFmSave,
      clubName: RESTORED_CLUB,
      saveDate: RESTORED_SAVE_DATE,
      decodedPayload: {
        ...base.hydratedFmSave.decodedPayload,
        meta: {
          ...base.hydratedFmSave.decodedPayload.meta,
          clubName: RESTORED_CLUB,
          saveName: 'AstonVilla_2026_11_20.fm',
          gameDateIso: RESTORED_SAVE_DATE,
        },
      },
    },
    backupFormatVersion: 3,
    exportedAt: '2026-11-20T12:00:00.000Z',
    trackedScoutTargets: [],
    saveHistory: [],
    chronicleChapters: [],
    companionStores: {
      radarDismissals: {
        v: 1,
        clubs: {
          'aston villa': {
            saveDate: RESTORED_SAVE_DATE,
            alertIds: [RESTORED_RADAR_ALERT_ID],
          },
        },
      },
      mentoringPlan: {
        v: 1,
        clubs: {
          'aston villa': {
            groups: [
              {
                id: 'r892-mentoring-group-1',
                label: RESTORED_MENTORING_LABEL,
                mentorIds: ['1'],
                menteeIds: ['2'],
                applied: true,
              },
            ],
            updatedAt: '2026-11-20T12:00:00.000Z',
          },
        },
      },
      shortlistAgentQuotes: {
        990001: {
          targetUid: 990001,
          interest: 'interested',
          dealType: 'permanent',
          quotedWagePw: 85000,
          quotedFee: 25000000,
          notes: RESTORED_QUOTE_NOTE,
          updatedAt: '2026-11-20T12:00:00.000Z',
        },
      },
    },
  };
  return JSON.stringify(incomingState, null, 2);
}

async function openHubRadarSurface(client, profile, args) {
  const targetUrl =
    profile.name === 'desktop'
      ? new URL('?tab=sync&panel=overview', args.url).toString()
      : new URL('/', args.url).toString();
  const radarSelector =
    profile.name === 'desktop'
      ? '[data-testid="manager-action-radar-card"]'
      : '[data-testid="mobile-action-radar"]';
  await client.navigate(targetUrl, 0);
  const mounted = Boolean(
    await client
      .waitFor(
        `Boolean(${SEEDED_HYDRATED_EXPR}) && Boolean(document.querySelector(${JSON.stringify(radarSelector)}))`,
        {
          timeout: 18000,
          interval: 150,
          label: `Manager Action Radar container (${profile.name})`,
        },
      )
      .catch(() => false),
  );
  if (!mounted) return false;

  if (profile.name === 'desktop') {
    await client.evaluate(`(() => {
      const card = document.querySelector('[data-testid="manager-action-radar-card"]');
      if (!card) return;
      const expandBtn = [...card.querySelectorAll('button[aria-expanded="false"]')][0];
      if (expandBtn) expandBtn.click();
    })()`);
  }

  return Boolean(
    await client
      .waitFor(
        `(() => {
          const root = document.querySelector(${JSON.stringify(radarSelector)});
          if (!root) return false;
          const btn = root.querySelector('button[aria-label^="Dismiss "]');
          return Boolean(btn && btn.getClientRects().length > 0);
        })()`,
        {
          timeout: 12000,
          interval: 150,
          label: `Manager Action Radar dismiss button (${profile.name})`,
        },
      )
      .catch(() => false),
  );
}

export async function runCompanionCrossTabSyncScenario({ client, profile, args, seedJson, check }) {
  const workDir = mkdtempSync(join(tmpdir(), 'fm27-e2e-companion-sync-'));
  const backupPath = join(workDir, 'aston-villa-companion-backup.json');
  writeFileSync(backupPath, buildCompanionRestoreBackupJson(seedJson), 'utf8');

  let tabB = null;
  const radarSelector =
    profile.name === 'desktop'
      ? '[data-testid="manager-action-radar-card"]'
      : '[data-testid="mobile-action-radar"]';
  try {
    await seedAndReload(client, seedJson, 'clean Arsenal seed before companion cross-tab sync');
    await client.evaluate(`(() => {
      localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'off');
      localStorage.removeItem(${JSON.stringify(RADAR_DISMISSALS_KEY)});
      return true;
    })()`);
    const tabARadarReady = await openHubRadarSurface(client, profile, args);

    tabB = await client.openTab('about:blank');
    await tabB.send('Page.enable');
    await tabB.send('Runtime.enable');
    await tabB.send('Network.enable');
    await tabB.send('DOM.enable');
    await applyProfileEmulation(tabB, profile);
    const tabBRadarReady = await openHubRadarSurface(tabB, profile, args);

    // Flush two macrotasks in both tabs so React passive `useEffect`
    // BroadcastChannel / storage listeners are guaranteed attached before Tab A acts.
    // (Avoid `requestAnimationFrame`, which Chromium pauses in hidden background tabs.)
    const flushEffectsExpr =
      'new Promise((resolve) => setTimeout(() => setTimeout(() => resolve(true), 0), 0))';
    await Promise.all([
      client.evaluate(flushEffectsExpr).catch(() => false),
      tabB.evaluate(flushEffectsExpr).catch(() => false),
    ]);
    await new Promise((r) => setTimeout(r, 300));

    // -------------------------------------------------------------------------
    // Part 1: Dismiss a Manager Action Radar alert in Tab A and verify live
    // propagation to Tab B without reloading Tab B.
    // -------------------------------------------------------------------------
    let dismissedAriaLabel = '';
    let tabADismissed = false;
    let tabBSyncedLive = false;
    let tabBDiag = '';

    if (tabARadarReady && tabBRadarReady) {
      await client.send('Page.bringToFront').catch(() => undefined);
      dismissedAriaLabel = String(
        (await client.evaluate(`(() => {
          const root = document.querySelector(${JSON.stringify(radarSelector)});
          if (!root) return '';
          const btn = [...root.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && (b.getAttribute('aria-label') || '').startsWith('Dismiss '),
          );
          if (!btn) return '';
          const label = btn.getAttribute('aria-label') || '';
          btn.click();
          return label;
        })()`)) || '',
      );

      if (dismissedAriaLabel) {
        tabADismissed = Boolean(
          await client
            .waitFor(
              `(() => {
                const root = document.querySelector(${JSON.stringify(radarSelector)});
                if (!root) return false;
                return ![...root.querySelectorAll('button')].some(
                  (b) => (b.getAttribute('aria-label') || '') === ${JSON.stringify(dismissedAriaLabel)},
                );
              })()`,
              { timeout: 10000, interval: 150, label: 'Tab A dismissed radar alert removed' },
            )
            .catch(() => false),
        );

        await tabB.send('Page.bringToFront').catch(() => undefined);
        tabBSyncedLive = Boolean(
          await tabB
            .waitFor(
              `(() => {
                const root = document.querySelector(${JSON.stringify(radarSelector)});
                if (!root) return false;
                const stillVisible = [...root.querySelectorAll('button')].some(
                  (b) => (b.getAttribute('aria-label') || '') === ${JSON.stringify(dismissedAriaLabel)},
                );
                if (stillVisible) return false;
                const text = (root.innerText || '').replace(/\\s+/g, ' ');
                const hasRestore = /Restore\\s+\\d+\\s+dismissed|Restore\\s+dismissed/i.test(text);
                let stored = null;
                try {
                  stored = JSON.parse(localStorage.getItem(${JSON.stringify(RADAR_DISMISSALS_KEY)}) || 'null');
                } catch {}
                const clubEntries = stored?.clubs ? Object.values(stored.clubs) : [];
                const hasStoredIds = clubEntries.some((entry) => Array.isArray(entry?.alertIds) && entry.alertIds.length > 0);
                return hasRestore && hasStoredIds;
              })()`,
              {
                timeout: 12000,
                interval: 150,
                label: 'Tab B live radarDismissals sync without reload',
              },
            )
            .catch(() => false),
        );
        if (!tabBSyncedLive) {
          tabBDiag = String(
            (await tabB
              .evaluate(
                `(() => {
                const root = document.querySelector(${JSON.stringify(radarSelector)});
                if (!root) return 'tabBRoot=missing';
                const stillVisible = [...root.querySelectorAll('button')].some(
                  (b) => (b.getAttribute('aria-label') || '') === ${JSON.stringify(dismissedAriaLabel)},
                );
                const text = (root.innerText || '').replace(/\\s+/g, ' ');
                const hasRestore = /Restore\\s+\\d+\\s+dismissed|Restore\\s+dismissed/i.test(text);
                let stored = null;
                try {
                  stored = JSON.parse(localStorage.getItem(${JSON.stringify(RADAR_DISMISSALS_KEY)}) || 'null');
                } catch {}
                const clubEntries = stored?.clubs ? Object.values(stored.clubs) : [];
                const hasStoredIds = clubEntries.some((entry) => Array.isArray(entry?.alertIds) && entry.alertIds.length > 0);
                return \`stillVisible=\${stillVisible}, hasRestore=\${hasRestore}, hasStoredIds=\${hasStoredIds}, vis=\${document.visibilityState}\`;
              })()`,
              )
              .catch(() => 'diag=error')) || '',
          );
        }
      }
    }

    const part1BoundaryA = await hasErrorBoundary(client);
    const part1BoundaryB = tabB ? await hasErrorBoundary(tabB) : false;
    check(
      'Dismissing a Manager Action Radar alert in Tab A syncs live to Tab B without reload',
      Boolean(
        tabARadarReady &&
        tabBRadarReady &&
        dismissedAriaLabel &&
        tabADismissed &&
        tabBSyncedLive &&
        !part1BoundaryA &&
        !part1BoundaryB,
      ),
      part1BoundaryA || part1BoundaryB
        ? 'AppErrorBoundary rendered'
        : `tabAReady=${tabARadarReady}, tabBReady=${tabBRadarReady}, dismissed=${Boolean(dismissedAriaLabel)}, tabADismissed=${tabADismissed}, tabBSynced=${tabBSyncedLive}${tabBDiag ? ` (${tabBDiag})` : ''}`,
    );

    // -------------------------------------------------------------------------
    // Part 2: Confirmed v3 backup restore in Tab A propagates primary campaign
    // AND companion stores (`radarDismissals`, `mentoringPlan`, `shortlistAgentQuotes`)
    // to Tab B atomically after `commitFmStateBackup` completes.
    // -------------------------------------------------------------------------
    let tabARestored = false;
    let tabBPrimaryAndCompanionSynced = false;

    if (tabB) {
      await client.send('Page.bringToFront').catch(() => undefined);
      await client.setFileInput('input[accept=".json"]', backupPath);

      const confirmModalReady = Boolean(
        await client
          .waitFor(
            `(() => {
              const title = document.getElementById('backup-restore-dialog-title');
              return Boolean(title && /Replace active campaign\\?/i.test(title.textContent || ''));
            })()`,
            { timeout: 12000, interval: 150, label: 'BackupRestoreConfirmModal open in Tab A' },
          )
          .catch(() => false),
      );

      if (confirmModalReady) {
        const clickedConfirm = Boolean(
          await client.evaluate(`(() => {
            const dialog = document.getElementById('backup-restore-dialog-title')?.closest('[role="dialog"]');
            if (!dialog) return false;
            const btn = [...dialog.querySelectorAll('button')].find(
              (b) => !b.disabled && /Replace Active Save/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`),
        );

        tabARestored =
          clickedConfirm &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const closed = !document.getElementById('backup-restore-dialog-title');
                  const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
                  return closed && text.includes(${JSON.stringify(RESTORED_CLUB)});
                })()`,
                { timeout: 15000, interval: 200, label: 'Tab A restored Aston Villa backup' },
              )
              .catch(() => false),
          );

        if (tabARestored) {
          await tabB.send('Page.bringToFront').catch(() => undefined);
          tabBPrimaryAndCompanionSynced = Boolean(
            await tabB
              .waitFor(
                `(() => {
                  const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
                  if (!text.includes(${JSON.stringify(RESTORED_CLUB)})) return false;
                  try {
                    const radar = JSON.parse(localStorage.getItem(${JSON.stringify(RADAR_DISMISSALS_KEY)}) || 'null');
                    const mentoring = JSON.parse(localStorage.getItem(${JSON.stringify(MENTORING_PLAN_KEY)}) || 'null');
                    const quotes = JSON.parse(localStorage.getItem(${JSON.stringify(SHORTLIST_QUOTES_KEY)}) || 'null');
                    const radarOk = Boolean(
                      radar?.clubs?.['aston villa']?.alertIds?.includes(${JSON.stringify(RESTORED_RADAR_ALERT_ID)}),
                    );
                    const mentoringOk = Boolean(
                      mentoring?.clubs?.['aston villa']?.groups?.some(
                        (g) => g?.label === ${JSON.stringify(RESTORED_MENTORING_LABEL)},
                      ),
                    );
                    const quotesOk = Boolean(
                      quotes?.['990001']?.notes === ${JSON.stringify(RESTORED_QUOTE_NOTE)},
                    );
                    return radarOk && mentoringOk && quotesOk;
                  } catch {
                    return false;
                  }
                })()`,
                {
                  timeout: 15000,
                  interval: 200,
                  label: 'Tab B synced Aston Villa campaign and companion stores after commit',
                },
              )
              .catch(() => false),
          );
        }
      }
    }

    const part2BoundaryA = await hasErrorBoundary(client);
    const part2BoundaryB = tabB ? await hasErrorBoundary(tabB) : false;
    check(
      'Confirmed v3 backup restore in Tab A atomically syncs campaign and companion stores to Tab B',
      Boolean(tabARestored && tabBPrimaryAndCompanionSynced && !part2BoundaryA && !part2BoundaryB),
      part2BoundaryA || part2BoundaryB
        ? 'AppErrorBoundary rendered'
        : `tabARestored=${tabARestored}, tabBSynced=${tabBPrimaryAndCompanionSynced}`,
    );
  } finally {
    if (tabB) {
      try {
        tabB.close();
      } catch {
        // Best-effort secondary tab cleanup
      }
    }
    await client.send('Page.bringToFront').catch(() => undefined);
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
    await resetBrowserState(client, args.url);
    await client
      .evaluate(`localStorage.setItem(${JSON.stringify(USAGE_SIGNALS_KEY)}, 'off'); true;`)
      .catch(() => null);
    await seedAndReload(
      client,
      seedJson,
      're-seed clean Arsenal after companion cross-tab sync scenario',
    );
  }
}
