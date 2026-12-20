/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: PersonalPlaybookManager create, activate, reload
 * persistence, 2-tap delete cancel/confirm, and fallback to default template (R585).
 */

import { hasErrorBoundary, reloadAndWaitHydrated, seedAndReload } from './helpers.mjs';

async function openPersonalPlaybookManager(client, profileName) {
  await client.send('Page.bringToFront').catch(() => undefined);
  await client.evaluate(`window.scrollTo(0, 0)`).catch(() => null);

  if (profileName === 'desktop') {
    const clickedKb = Boolean(
      await client.evaluate(`(() => {
        const btn = document.querySelector('button[aria-label^="FM27 KB:"]');
        if (!btn || btn.getClientRects().length === 0) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!clickedKb) return false;
  } else {
    const openedSheet = Boolean(
      await client.evaluate(`(() => {
        if (document.getElementById('mobile-more-sheet')) return true;
        const btn = document.querySelector('button[aria-label="Open navigation menu"]');
        if (!btn || btn.getClientRects().length === 0) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!openedSheet) return false;

    const sheetReady = Boolean(
      await client
        .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
          timeout: 8000,
          interval: 100,
          label: 'mobile More sheet for KnowledgeBasePanel',
        })
        .catch(() => false),
    );
    if (!sheetReady) return false;

    const clickedKb = Boolean(
      await client.evaluate(`(() => {
        const sheet = document.getElementById('mobile-more-sheet');
        if (!sheet) return false;
        const btn = [...sheet.querySelectorAll('button')].find((b) =>
          /FM27 KB|Knowledge Base/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );
    if (!clickedKb) return false;
  }

  // Wait for KnowledgeBasePanel modal and click the "Playbook" tab
  const playbookTabReady = Boolean(
    await client
      .waitFor(
        `(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog) return false;
          return [...dialog.querySelectorAll('button')].some((b) =>
            /^Playbook$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
        })()`,
        { timeout: 12000, interval: 150, label: 'KnowledgeBasePanel Playbook tab visible' },
      )
      .catch(() => false),
  );
  if (!playbookTabReady) return false;

  await client.evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const tab = dialog
      ? [...dialog.querySelectorAll('button')].find((b) =>
          /^Playbook$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        )
      : null;
    if (tab) tab.click();
  })()`);

  return Boolean(
    await client
      .waitFor(`Boolean(document.querySelector('[data-testid="personal-playbook-manager"]'))`, {
        timeout: 10000,
        interval: 150,
        label: 'PersonalPlaybookManager mounted',
      })
      .catch(() => false),
  );
}

async function readActivePlaybookHeading(client) {
  return String(
    (await client.evaluate(`(() => {
      const root = document.querySelector('[data-testid="personal-playbook-manager"]');
      const h3 = root?.querySelector('h3');
      return (h3?.textContent || '').replace(/\\s+/g, ' ').trim();
    })()`)) || '',
  );
}

export async function runPersonalPlaybookManagerScenario({ client, profile, seedJson, check }) {
  const customName = `R585 High Press Blueprint (${profile.name})`;
  try {
    await seedAndReload(
      client,
      seedJson,
      'clean Arsenal seed before PersonalPlaybookManager scenario',
    );
    const opened = await openPersonalPlaybookManager(client, profile.name);

    let defaultHeading = '';
    let createdAndActivated = false;
    let persistedAfterReload = false;
    let deleteCancelKeptCustom = false;
    let deleteConfirmFellBackToDefault = false;

    if (opened) {
      defaultHeading = await readActivePlaybookHeading(client);

      // 1. Click "New Custom" -> fill Playbook Name -> submit "Save & Activate Playbook"
      await client.evaluate(`(() => {
        const root = document.querySelector('[data-testid="personal-playbook-manager"]');
        const btn = root
          ? [...root.querySelectorAll('button')].find((b) =>
              /New Custom/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            )
          : null;
        if (btn) btn.click();
      })()`);

      const formReady = Boolean(
        await client
          .waitFor(
            `Boolean(document.querySelector('[data-testid="personal-playbook-manager"] form input[required]'))`,
            { timeout: 8000, interval: 100, label: 'PersonalPlaybookManager create form' },
          )
          .catch(() => false),
      );

      if (formReady) {
        await client.evaluate(`(() => {
          const input = document.querySelector('[data-testid="personal-playbook-manager"] form input[required]');
          if (!input) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          input.focus();
          if (setter) setter.call(input, ${JSON.stringify(customName)});
          else input.value = ${JSON.stringify(customName)};
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          const submit = document.querySelector('[data-testid="personal-playbook-manager"] form button[type="submit"]');
          if (submit) submit.click();
          return true;
        })()`);

        createdAndActivated = Boolean(
          await client
            .waitFor(
              `(() => {
                const root = document.querySelector('[data-testid="personal-playbook-manager"]');
                const h3 = root?.querySelector('h3');
                return Boolean(h3 && (h3.textContent || '').trim() === ${JSON.stringify(customName)});
              })()`,
              { timeout: 8000, interval: 150, label: 'Custom playbook created and activated' },
            )
            .catch(() => false),
        );
      }

      // 2. Reload page, re-open Playbook tab, verify custom playbook persists as active
      if (createdAndActivated) {
        await reloadAndWaitHydrated(client, 'Playbook reload persistence hydration');
        const reopened = await openPersonalPlaybookManager(client, profile.name);
        if (reopened) {
          persistedAfterReload = Boolean(
            await client
              .waitFor(
                `(() => {
                  const root = document.querySelector('[data-testid="personal-playbook-manager"]');
                  const h3 = root?.querySelector('h3');
                  return Boolean(h3 && (h3.textContent || '').trim() === ${JSON.stringify(customName)});
                })()`,
                { timeout: 10000, interval: 150, label: 'Custom playbook active after reload' },
              )
              .catch(() => false),
          );
        }
      }

      // 3. 2-tap delete cancel -> verify custom playbook stays active
      if (persistedAfterReload) {
        await client.evaluate(`(() => {
          const root = document.querySelector('[data-testid="personal-playbook-manager"]');
          const delBtn = root
            ? [...root.querySelectorAll('button')].find(
                (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Delete',
              )
            : null;
          if (delBtn) delBtn.click();
        })()`);

        const armed = Boolean(
          await client
            .waitFor(
              `(() => {
                const root = document.querySelector('[data-testid="personal-playbook-manager"]');
                if (!root) return false;
                const texts = [...root.querySelectorAll('button')].map((b) =>
                  (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                );
                return texts.includes('Tap Again to Delete') && texts.includes('Cancel');
              })()`,
              { timeout: 6000, interval: 100, label: '2-tap delete armed state' },
            )
            .catch(() => false),
        );

        if (armed) {
          await client.evaluate(`(() => {
            const root = document.querySelector('[data-testid="personal-playbook-manager"]');
            const cancelBtn = root
              ? [...root.querySelectorAll('button')].find(
                  (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Cancel',
                )
              : null;
            if (cancelBtn) cancelBtn.click();
          })()`);

          deleteCancelKeptCustom = Boolean(
            await client
              .waitFor(
                `(() => {
                  const root = document.querySelector('[data-testid="personal-playbook-manager"]');
                  if (!root) return false;
                  const h3 = root.querySelector('h3');
                  const hasDelete = [...root.querySelectorAll('button')].some(
                    (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Delete',
                  );
                  return hasDelete && Boolean(h3 && (h3.textContent || '').trim() === ${JSON.stringify(customName)});
                })()`,
                {
                  timeout: 6000,
                  interval: 100,
                  label: 'Cancel disarms 2-tap delete and keeps custom playbook',
                },
              )
              .catch(() => false),
          );
        }
      }

      // 4. 2-tap delete confirm -> verify fallback to default template
      if (deleteCancelKeptCustom) {
        await client.evaluate(`(() => {
          const root = document.querySelector('[data-testid="personal-playbook-manager"]');
          const delBtn = root
            ? [...root.querySelectorAll('button')].find(
                (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Delete',
              )
            : null;
          if (delBtn) delBtn.click();
        })()`);

        const rearmed = Boolean(
          await client
            .waitFor(
              `(() => {
                const root = document.querySelector('[data-testid="personal-playbook-manager"]');
                if (!root) return false;
                return [...root.querySelectorAll('button')].some(
                  (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Tap Again to Delete',
                );
              })()`,
              { timeout: 6000, interval: 100, label: '2-tap delete re-armed for confirm' },
            )
            .catch(() => false),
        );

        if (rearmed) {
          await client.evaluate(`(() => {
            const root = document.querySelector('[data-testid="personal-playbook-manager"]');
            const confirmBtn = root
              ? [...root.querySelectorAll('button')].find(
                  (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim() === 'Tap Again to Delete',
                )
              : null;
            if (confirmBtn) confirmBtn.click();
          })()`);

          deleteConfirmFellBackToDefault = Boolean(
            await client
              .waitFor(
                `(() => {
                  const root = document.querySelector('[data-testid="personal-playbook-manager"]');
                  if (!root) return false;
                  const h3 = root.querySelector('h3');
                  const heading = (h3?.textContent || '').replace(/\\s+/g, ' ').trim();
                  const stillListed = (root.innerText || '').includes(${JSON.stringify(customName)});
                  return !stillListed && heading.length > 0 && heading === ${JSON.stringify(defaultHeading)};
                })()`,
                {
                  timeout: 8000,
                  interval: 150,
                  label: 'Confirmed delete falls back to default template',
                },
              )
              .catch(() => false),
          );
        }
      }
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'PersonalPlaybookManager creates, persists across reload, cancels/confirms 2-tap delete, and falls back to default template',
      Boolean(
        opened &&
        createdAndActivated &&
        persistedAfterReload &&
        deleteCancelKeptCustom &&
        deleteConfirmFellBackToDefault &&
        !boundary,
      ),
      `opened=${opened}, created=${createdAndActivated}, reloadPersist=${persistedAfterReload}, deleteCancel=${deleteCancelKeptCustom}, deleteFallback=${deleteConfirmFellBackToDefault}`,
    );
  } finally {
    await client
      .evaluate(
        `(() => {
        try {
          for (const k of Object.keys(localStorage)) {
            if (/playbook/i.test(k)) localStorage.removeItem(k);
          }
        } catch {}
      })()`,
      )
      .catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after PersonalPlaybookManager scenario');
  }
}
