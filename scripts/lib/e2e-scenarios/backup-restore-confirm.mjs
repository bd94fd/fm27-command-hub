/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: BackupRestoreConfirmModal overwrite confirmation paths
 * for both an active saved campaign (`Replace active campaign?`, Cancel, Export
 * Current Backup First, Replace Active Save) and Demo Mode while a saved
 * campaign exists on device (`Replace saved campaign on this device?`,
 * Replace Saved Campaign exits Demo Mode and replaces saved campaign).
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitForDownload } from '../browser.mjs';
import {
  EXPECTED_CLUB,
  hasErrorBoundary,
  readHydratedSummary,
  seedAndReload,
  SEEDED_HYDRATED_EXPR,
} from './helpers.mjs';

const INCOMING_CLUB = 'Aston Villa';

function buildIncomingBackupJson(seedJson) {
  const base = JSON.parse(seedJson);
  const incomingState = {
    ...base,
    clubName: INCOMING_CLUB,
    saveDate: '2026-11-20',
    leagueStandingSub: '4th · 24 pts (7W 3D 2L)',
    hydratedFmSave: {
      ...base.hydratedFmSave,
      clubName: INCOMING_CLUB,
      saveDate: '2026-11-20',
      decodedPayload: {
        ...base.hydratedFmSave.decodedPayload,
        meta: {
          ...base.hydratedFmSave.decodedPayload.meta,
          clubName: INCOMING_CLUB,
          saveName: 'AstonVilla_2026_11_20.fm',
          gameDateIso: '2026-11-20',
        },
      },
    },
  };
  return JSON.stringify(incomingState, null, 2);
}

async function waitForConfirmModal(client, expectedHeadingRe) {
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const title = document.getElementById('backup-restore-dialog-title');
          return Boolean(title && ${expectedHeadingRe.toString()}.test(title.textContent || ''));
        })()`,
        {
          timeout: 12000,
          interval: 150,
          label: `BackupRestoreConfirmModal (${expectedHeadingRe})`,
        },
      )
      .catch(() => false),
  );
}

async function clickModalButton(client, labelRe) {
  return Boolean(
    await client.evaluate(`(() => {
      const dialog = document.getElementById('backup-restore-dialog-title')?.closest('[role="dialog"]');
      if (!dialog) return false;
      const btn = [...dialog.querySelectorAll('button')].find(
        (b) => !b.disabled && ${labelRe.toString()}.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
}

export async function runBackupRestoreConfirmScenario({ client, args, seedJson, check }) {
  const workDir = mkdtempSync(join(tmpdir(), 'fm27-e2e-backup-confirm-'));
  const exportDir = mkdtempSync(join(tmpdir(), 'fm27-e2e-backup-export-first-'));
  const incomingPath = join(workDir, 'aston-villa-backup.json');
  writeFileSync(incomingPath, buildIncomingBackupJson(seedJson), 'utf8');

  try {
    await seedAndReload(client, seedJson, 'clean Arsenal seed before BackupRestoreConfirmModal');

    // 1. Upload backup while active Arsenal campaign exists -> assert "Replace active campaign?"
    await client.setFileInput('input[accept=".json"]', incomingPath);
    const activeModalShown = await waitForConfirmModal(client, /Replace active campaign\?/i);

    // 2. Click Cancel -> modal closes and Arsenal stays active
    let cancelPreservedActive = false;
    if (activeModalShown) {
      const clickedCancel = await clickModalButton(client, /^Cancel$/i);
      const closed =
        clickedCancel &&
        Boolean(
          await client
            .waitFor(`!document.getElementById('backup-restore-dialog-title')`, {
              timeout: 8000,
              interval: 100,
              label: 'BackupRestoreConfirmModal closed on Cancel',
            })
            .catch(() => false),
        );
      if (closed) {
        const afterCancel = await readHydratedSummary(client);
        cancelPreservedActive = afterCancel.stored?.clubName === EXPECTED_CLUB;
      }
    }

    // 3. Re-upload backup -> test "Export Current Backup First", then confirm "Replace Active Save"
    let exportFirstOk = false;
    let activeReplaceOk = false;
    if (cancelPreservedActive) {
      await client.setFileInput('input[accept=".json"]', incomingPath);
      const reopened = await waitForConfirmModal(client, /Replace active campaign\?/i);
      if (reopened) {
        await client.send('Page.setDownloadBehavior', {
          behavior: 'allow',
          downloadPath: exportDir,
        });
        const clickedExport = await clickModalButton(client, /Export Current Backup First/i);
        if (clickedExport) {
          try {
            const exportedPath = await waitForDownload(exportDir, {
              timeout: 15000,
              extension: '.json',
              minBytes: 256,
            });
            const parsed = JSON.parse(readFileSync(exportedPath, 'utf8'));
            exportFirstOk = parsed?.clubName === EXPECTED_CLUB;
          } catch {
            exportFirstOk = false;
          }
        }

        const clickedConfirm = await clickModalButton(client, /Replace Active Save/i);
        if (clickedConfirm) {
          activeReplaceOk = Boolean(
            await client
              .waitFor(
                `(() => {
                  const closed = !document.getElementById('backup-restore-dialog-title');
                  const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
                  return closed && text.includes(${JSON.stringify(INCOMING_CLUB)});
                })()`,
                {
                  timeout: 15000,
                  interval: 200,
                  label: 'Replace Active Save restored Aston Villa',
                },
              )
              .catch(() => false),
          );
        }
      }
    }

    const activeBoundary = await hasErrorBoundary(client);
    check(
      'BackupRestoreConfirmModal guards active campaign overwrite (Cancel, Export First, Replace Active Save)',
      Boolean(
        activeModalShown &&
        cancelPreservedActive &&
        exportFirstOk &&
        activeReplaceOk &&
        !activeBoundary,
      ),
      activeBoundary
        ? 'AppErrorBoundary rendered'
        : `modal=${activeModalShown}, cancelPreserved=${cancelPreservedActive}, exportFirst=${exportFirstOk}, replaced=${activeReplaceOk}`,
    );

    // 4. Demo Mode overwrite path while a saved Arsenal campaign exists on this device
    await seedAndReload(client, seedJson, 're-seed Arsenal before Demo Mode backup overwrite');
    const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
    await client.navigate(journeyUrl, 0);

    const enteredDemo = Boolean(
      await client
        .waitFor(
          `(() => {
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
          {
            timeout: 15000,
            interval: 200,
            label: 'Try Sample Club for Demo Mode backup overwrite',
          },
        )
        .catch(() => false),
    );
    const demoBannerActive =
      enteredDemo &&
      Boolean(
        await client
          .waitFor(
            `[...document.querySelectorAll('[data-demo-mode-banner]')].some((el) => el.getClientRects().length > 0)`,
            {
              timeout: 12000,
              interval: 150,
              label: 'Demo Mode banner active before backup upload',
            },
          )
          .catch(() => false),
      );

    let demoModalShown = false;
    let demoReplaceExitedAndRestored = false;
    if (demoBannerActive) {
      await client.setFileInput('input[accept=".json"]', incomingPath);
      demoModalShown = await waitForConfirmModal(
        client,
        /Replace saved campaign on this device\?/i,
      );
      if (demoModalShown) {
        const clickedReplaceSaved = await clickModalButton(client, /Replace Saved Campaign/i);
        if (clickedReplaceSaved) {
          demoReplaceExitedAndRestored = Boolean(
            await client
              .waitFor(
                `(() => {
                  const closed = !document.getElementById('backup-restore-dialog-title');
                  const demoVisible = [...document.querySelectorAll('[data-demo-mode-banner]')].some(
                    (el) => el.getClientRects().length > 0,
                  );
                  const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
                  return closed && !demoVisible && text.includes(${JSON.stringify(INCOMING_CLUB)});
                })()`,
                {
                  timeout: 15000,
                  interval: 200,
                  label: 'Replace Saved Campaign exited Demo Mode and restored Aston Villa',
                },
              )
              .catch(() => false),
          );
        }
      }
    }

    const demoBoundary = await hasErrorBoundary(client);
    check(
      'BackupRestoreConfirmModal guards Demo Mode device-campaign overwrite and exits Demo Mode on confirm',
      Boolean(demoBannerActive && demoModalShown && demoReplaceExitedAndRestored && !demoBoundary),
      demoBoundary
        ? 'AppErrorBoundary rendered'
        : `demoActive=${demoBannerActive}, modal=${demoModalShown}, replacedAndExited=${demoReplaceExitedAndRestored}`,
    );
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
      rmSync(exportDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
    await seedAndReload(client, seedJson, 're-seed Arsenal after BackupRestoreConfirmModal');
  }
}
