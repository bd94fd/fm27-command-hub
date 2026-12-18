/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: FMF v8 set-piece routine export/import and audit drawer
 * rendering in `SetPieceImportAuditDrawer` (R447/R498).
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitForDownload } from '../browser.mjs';
import { hasErrorBoundary } from './helpers.mjs';

export async function runSetPieceImportAuditScenario({ client, profile, args, check }) {
  const fmfDir = mkdtempSync(join(tmpdir(), `fm27-fmf-${profile.name}-`));
  try {
    await client.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: fmfDir,
      eventsEnabled: true,
    });

    const setPiecesUrl = new URL('?tab=tactics&panel=setpieces', args.url).toString();
    await client.navigate(setPiecesUrl, 0);

    const exportReady = Boolean(
      await client
        .waitFor(
          `(() => {
            const btn = [...document.querySelectorAll('main button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                /Export All Pack \\(\\.fmf\\)/i.test(b.textContent || ''),
            );
            return Boolean(btn);
          })()`,
          { timeout: 15000, interval: 200, label: 'Export All Pack (.fmf) button' },
        )
        .catch(() => false),
    );

    let fmfPath = null;
    if (exportReady) {
      await client.evaluate(`(() => {
        const btn = [...document.querySelectorAll('main button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            /Export All Pack \\(\\.fmf\\)/i.test(b.textContent || ''),
        );
        if (btn) btn.click();
      })()`);
      fmfPath = await waitForDownload(fmfDir, {
        timeout: 15000,
        interval: 200,
        extension: '.fmf',
        minBytes: 64,
      }).catch(() => null);
    }

    let auditOpened = false;
    let routineCount = 0;
    let switchedRoutine = false;
    let drawerClosed = false;

    if (fmfPath) {
      await client.setFileInput('input[aria-label="Import FM27 set-piece routine file"]', fmfPath);
      auditOpened = Boolean(
        await client
          .waitFor(
            `(() => {
              const dialog = document.querySelector('[role="dialog"][aria-labelledby="fmf-import-audit-title"]');
              if (!dialog) return false;
              const text = dialog.innerText || '';
              return /Imported Routine Audit/i.test(text) && /FM27 Routine Pack|FM27 Routine/i.test(text);
            })()`,
            { timeout: 15000, interval: 150, label: 'SetPieceImportAuditDrawer open' },
          )
          .catch(() => false),
      );

      if (auditOpened) {
        routineCount = Number(
          await client.evaluate(
            `document.querySelectorAll('[aria-label="Imported pack routines"] button').length`,
          ),
        );

        if (routineCount >= 2) {
          await client.evaluate(`(() => {
            const btns = [...document.querySelectorAll('[aria-label="Imported pack routines"] button')];
            if (btns[1]) btns[1].click();
          })()`);
          switchedRoutine = Boolean(
            await client
              .waitFor(
                `(() => {
                  const btns = [...document.querySelectorAll('[aria-label="Imported pack routines"] button')];
                  return btns[1]?.getAttribute('aria-pressed') === 'true';
                })()`,
                { timeout: 6000, interval: 100, label: 'second imported pack routine selected' },
              )
              .catch(() => false),
          );
        } else {
          switchedRoutine = routineCount === 1;
        }

        await client.pressEscape();
        drawerClosed = Boolean(
          await client
            .waitFor(
              `!document.querySelector('[role="dialog"][aria-labelledby="fmf-import-audit-title"]')`,
              { timeout: 8000, interval: 100, label: 'SetPieceImportAuditDrawer closed on Escape' },
            )
            .catch(() => false),
        );
      }
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'FMF v8 set-piece routine pack imports and renders audit drawer cleanly',
      Boolean(
        fmfPath && auditOpened && routineCount >= 2 && switchedRoutine && drawerClosed && !boundary,
      ),
      boundary
        ? 'AppErrorBoundary rendered'
        : `exported=${Boolean(fmfPath)}, auditOpened=${auditOpened}, routines=${routineCount}, switched=${switchedRoutine}, closed=${drawerClosed}`,
    );
  } finally {
    try {
      rmSync(fmfDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  }
}
