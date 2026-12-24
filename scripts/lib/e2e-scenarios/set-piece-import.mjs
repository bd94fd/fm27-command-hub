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
import { hasErrorBoundary, seedAndReload, setInputValue } from './helpers.mjs';

export async function runSetPieceImportAuditScenario({ client, profile, args, seedJson, check }) {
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
    let loadedIntoEditor = false;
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

        // R718: Click "Load into Editor" inside SetPieceImportAuditDrawer
        loadedIntoEditor = Boolean(
          await client.evaluate(`(() => {
            const dialog = document.querySelector('[role="dialog"][aria-labelledby="fmf-import-audit-title"]');
            if (!dialog) return false;
            const btn = [...dialog.querySelectorAll('button')].find(
              (b) => b.getClientRects().length > 0 && /Load into Editor/i.test(b.textContent || ''),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`),
        );

        drawerClosed = Boolean(
          await client
            .waitFor(
              `!document.querySelector('[role="dialog"][aria-labelledby="fmf-import-audit-title"]')`,
              {
                timeout: 8000,
                interval: 100,
                label: 'SetPieceImportAuditDrawer closed after Load into Editor',
              },
            )
            .catch(() => false),
        );
        if (!drawerClosed) {
          await client.pressEscape();
          drawerClosed = Boolean(
            await client
              .waitFor(
                `!document.querySelector('[role="dialog"][aria-labelledby="fmf-import-audit-title"]')`,
                {
                  timeout: 6000,
                  interval: 100,
                  label: 'SetPieceImportAuditDrawer closed on Escape',
                },
              )
              .catch(() => false),
          );
        }
      }
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'FMF v8 set-piece routine pack imports, renders audit drawer, and loads into editor cleanly',
      Boolean(
        fmfPath &&
        auditOpened &&
        routineCount >= 2 &&
        switchedRoutine &&
        loadedIntoEditor &&
        drawerClosed &&
        !boundary,
      ),
      boundary
        ? 'AppErrorBoundary rendered'
        : `exported=${Boolean(fmfPath)}, auditOpened=${auditOpened}, routines=${routineCount}, switched=${switchedRoutine}, loaded=${loadedIntoEditor}, closed=${drawerClosed}`,
    );

    // R718: Multi-variant CRUD (clone, rename, edit, delete), 3-third Throw-ins controls, and Rev-60 export round-trip
    let clonedVariant = false;
    let renamedVariant = false;
    let deletedVariant = false;
    let throwInsToggled = false;
    let roundTripOk = false;

    if (loadedIntoEditor) {
      // 1. Clone active variant (note: Load into Editor may have brought count to 2/3, so clone to 3/3)
      const countBeforeClone = Number(
        await client.evaluate(`(() => {
          const btn = [...document.querySelectorAll('main button')].find((b) =>
            /\\+\\s*Clone\\s*\\(\\d+\\/3\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          const m = (btn?.textContent || '').match(/\\((\\d+)\\/3\\)/);
          return m ? Number(m[1]) : 0;
        })()`),
      );
      if (countBeforeClone > 0 && countBeforeClone < 3) {
        await client.evaluate(`(() => {
          const btn = [...document.querySelectorAll('main button')].find((b) =>
            /\\+\\s*Clone\\s*\\(\\d+\\/3\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (btn && !btn.disabled) btn.click();
        })()`);
        clonedVariant = Boolean(
          await client
            .waitFor(
              `(() => {
                const btn = [...document.querySelectorAll('main button')].find((b) =>
                  /\\+\\s*Clone\\s*\\(\\d+\\/3\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                const m = (btn?.textContent || '').match(/\\((\\d+)\\/3\\)/);
                return m ? Number(m[1]) === ${countBeforeClone + 1} : false;
              })()`,
              { timeout: 6000, interval: 100, label: 'R718 set-piece variant cloned' },
            )
            .catch(() => false),
        );
      } else if (countBeforeClone === 3) {
        clonedVariant = true;
      }

      // 2. Rename active variant and toggle frequency weight
      const customVariantName = `R718 Near-Post Overload (${profile.name})`;
      const nameInputId = await client.evaluate(`(() => {
        const label = [...document.querySelectorAll('main label')].find((l) =>
          /Variant Name/i.test(l.textContent || ''),
        );
        const inp = label?.htmlFor
          ? document.getElementById(label.htmlFor)
          : label?.querySelector('input') || document.querySelector('main input[type="text"]');
        if (!inp) return null;
        if (!inp.id) inp.id = 'r718-variant-name-input';
        return '#' + inp.id;
      })()`);
      if (nameInputId) {
        const typed = await setInputValue(client, nameInputId, customVariantName);
        if (typed) {
          renamedVariant = Boolean(
            await client
              .waitFor(
                `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(customVariantName)})`,
                { timeout: 6000, interval: 100, label: 'R718 renamed variant visible' },
              )
              .catch(() => false),
          );
        }
      }

      // 3. Delete the newly cloned/renamed variant via inline confirm ("Delete variant" -> "Confirm Delete")
      const countBeforeDelete = Number(
        await client.evaluate(`(() => {
          const btn = [...document.querySelectorAll('main button')].find((b) =>
            /\\+\\s*Clone\\s*\\(\\d+\\/3\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          const m = (btn?.textContent || '').match(/\\((\\d+)\\/3\\)/);
          return m ? Number(m[1]) : 0;
        })()`),
      );
      if (countBeforeDelete >= 2) {
        await client.evaluate(`(() => {
          const del = document.querySelector('main button[aria-label="Delete variant"]');
          if (del && !del.disabled) del.click();
        })()`);
        const armed = Boolean(
          await client
            .waitFor(
              `Boolean([...document.querySelectorAll('main button')].find((b) => b.getClientRects().length > 0 && /^Confirm Delete$/i.test((b.textContent || '').trim())))`,
              { timeout: 6000, interval: 100, label: 'R718 Confirm Delete armed' },
            )
            .catch(() => false),
        );
        if (armed) {
          await client.evaluate(`(() => {
            const confirmBtn = [...document.querySelectorAll('main button')].find(
              (b) => b.getClientRects().length > 0 && /^Confirm Delete$/i.test((b.textContent || '').trim()),
            );
            if (confirmBtn) confirmBtn.click();
          })()`);
          deletedVariant = Boolean(
            await client
              .waitFor(
                `(() => {
                  const btn = [...document.querySelectorAll('main button')].find((b) =>
                    /\\+\\s*Clone\\s*\\(\\d+\\/3\\)/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  );
                  const m = (btn?.textContent || '').match(/\\((\\d+)\\/3\\)/);
                  return m ? Number(m[1]) === ${countBeforeDelete - 1} : false;
                })()`,
                { timeout: 6000, interval: 100, label: 'R718 variant deleted' },
              )
              .catch(() => false),
          );
        }
      }

      // 4. Switch to Throw-ins category and toggle 3-third Throw-in style controls
      const switchedThrowIns = Boolean(
        await client.evaluate(`(async () => {
          const direct = [...document.querySelectorAll('main button')].find(
            (b) => b.getClientRects().length > 0 && /^Throw-ins\\b/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (direct) {
            direct.click();
            return true;
          }
          // Mobile picker sheet trigger
          const pickerBtn = [...document.querySelectorAll('main button')].find(
            (b) => b.getClientRects().length > 0 && /Corners|Free Kicks|Penalties|Throw-ins/i.test(b.textContent || '') && b.getAttribute('aria-haspopup'),
          );
          if (!pickerBtn) return false;
          pickerBtn.click();
          await new Promise((r) => setTimeout(r, 300));
          const option = [...document.querySelectorAll('[role="dialog"] button')].find(
            (b) => b.getClientRects().length > 0 && /Throw-ins/i.test(b.textContent || ''),
          );
          if (!option) return false;
          option.click();
          return true;
        })()`),
      );

      if (switchedThrowIns) {
        throwInsToggled = Boolean(
          await client
            .waitFor(
              `(() => {
                const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                if (!(/Defensive Third/i.test(text) && /Middle Third/i.test(text) && /Attacking Third/i.test(text))) {
                  return false;
                }
                const longBtn = [...document.querySelectorAll('main button')].find(
                  (b) =>
                    b.getClientRects().length > 0 &&
                    b.hasAttribute('aria-pressed') &&
                    /Long/i.test((b.textContent || '').trim()) &&
                    b.getAttribute('aria-pressed') !== 'true',
                );
                if (longBtn) longBtn.click();
                return true;
              })()`,
              { timeout: 10000, interval: 150, label: 'R718 3-third Throw-ins controls' },
            )
            .catch(() => false),
        );
      }

      // 5. Export customized Rev-60 pack and re-import to verify round-trip
      const roundTripDir = mkdtempSync(join(tmpdir(), `fm27-fmf-rt-${profile.name}-`));
      try {
        await client.send('Browser.setDownloadBehavior', {
          behavior: 'allow',
          downloadPath: roundTripDir,
          eventsEnabled: true,
        });
        await client.evaluate(`(() => {
          const btn = [...document.querySelectorAll('main button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              /Export All Pack \\(\\.fmf\\)/i.test(b.textContent || ''),
          );
          if (btn) btn.click();
        })()`);
        const rtPath = await waitForDownload(roundTripDir, {
          timeout: 15000,
          interval: 200,
          extension: '.fmf',
          minBytes: 64,
        }).catch(() => null);

        if (rtPath) {
          await client.setFileInput(
            'input[aria-label="Import FM27 set-piece routine file"]',
            rtPath,
          );
          roundTripOk = Boolean(
            await client
              .waitFor(
                `Boolean(document.querySelector('[role="dialog"][aria-labelledby="fmf-import-audit-title"]'))`,
                {
                  timeout: 12000,
                  interval: 150,
                  label: 'R718 customized Rev-60 round-trip audit drawer',
                },
              )
              .catch(() => false),
          );
          if (roundTripOk) {
            await client.pressEscape();
          }
        }
      } finally {
        try {
          rmSync(roundTripDir, { recursive: true, force: true });
        } catch {
          // Best-effort cleanup
        }
      }
    }

    const r718Boundary = await hasErrorBoundary(client);
    check(
      'R718 multi-variant set-piece clone/rename/delete, 3-third Throw-in controls, and Rev-60 export round-trip work cleanly',
      Boolean(
        loadedIntoEditor &&
        clonedVariant &&
        renamedVariant &&
        deletedVariant &&
        throwInsToggled &&
        roundTripOk &&
        !r718Boundary,
      ),
      r718Boundary
        ? 'AppErrorBoundary rendered'
        : `loaded=${loadedIntoEditor}, cloned=${clonedVariant}, renamed=${renamedVariant}, deleted=${deletedVariant}, throwIns=${throwInsToggled}, roundTrip=${roundTripOk}`,
    );
  } finally {
    try {
      rmSync(fmfDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
    await seedAndReload(client, seedJson, 're-seed Arsenal after Set Piece import & R718 scenario');
  }
}
