/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: MentoringOptimizerCard group create/edit, R502
 * validation guardrails, unsaved-exit prompt, save, and reload persistence (R585).
 */

import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  selectSubTabDeterministic,
  selectTabDeterministic,
} from './helpers.mjs';

const CARD_SELECTOR = 'section[aria-label="FM27 Mentoring Group Optimiser"]';

async function openMentoringCard(client, profileName) {
  const onSquad = await selectTabDeterministic(client, 'Squad');
  if (!onSquad) return false;
  const onTraining = await selectSubTabDeterministic(
    client,
    'Training|Mentoring',
    'Squad Training',
  );
  if (!onTraining) return false;

  const cardMounted = Boolean(
    await client
      .waitFor(`Boolean(document.querySelector(${JSON.stringify(CARD_SELECTOR)}))`, {
        timeout: 15000,
        interval: 150,
        label: 'MentoringOptimizerCard mounted',
      })
      .catch(() => false),
  );
  if (!cardMounted) return false;

  if (profileName === 'mobile') {
    await client.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
      if (!card) return;
      const detailsBtn = [...card.querySelectorAll('button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          b.getAttribute('aria-expanded') === 'false' &&
          /Details/i.test(b.textContent || ''),
      );
      if (detailsBtn) detailsBtn.click();
    })()`);
  }
  return true;
}

export async function runMentoringEditorScenario({ client, profile, seedJson, check }) {
  const customGroupName = `R585 Leadership Trio (${profile.name})`;
  try {
    await seedAndReload(client, seedJson, 'clean Arsenal seed before Mentoring Editor scenario');
    const cardReady = await openMentoringCard(client, profile.name);

    let enteredEditAndCreated = false;
    let r502GuardrailShown = false;
    let unsavedExitPromptShown = false;
    let savedCustomPlan = false;
    let persistedAfterReload = false;

    if (cardReady) {
      // 1. Enter edit mode (either "Create custom group" when 0 groups or "Edit groups" + "Add group")
      const modeAction = await client.evaluate(`(() => {
        const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
        if (!card) return 'none';
        const createFirst = [...card.querySelectorAll('button')].find((b) =>
          /Create custom group/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (createFirst) {
          createFirst.click();
          return 'created-first';
        }
        const editBtn = [...card.querySelectorAll('button')].find((b) =>
          /^Edit groups$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (!editBtn) return 'none';
        editBtn.click();
        return 'entered-edit';
      })()`);

      if (modeAction === 'entered-edit') {
        const addBtnReady = Boolean(
          await client
            .waitFor(
              `(() => {
                const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
                if (!card) return false;
                return [...card.querySelectorAll('button')].some((b) =>
                  /^Add group$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
              })()`,
              { timeout: 8000, interval: 100, label: 'Add group button ready in Mentoring Editor' },
            )
            .catch(() => false),
        );
        if (addBtnReady) {
          await client.evaluate(`(() => {
            const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
            const btn = card
              ? [...card.querySelectorAll('button')].find((b) =>
                  /^Add group$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                )
              : null;
            if (btn) btn.click();
          })()`);
        }
      }

      // Wait for at least one editable group name input
      enteredEditAndCreated = Boolean(
        await client
          .waitFor(
            `(() => {
              const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
              if (!card) return false;
              const inputs = [...card.querySelectorAll('input[aria-label^="Group "][aria-label$=" name"]')];
              return inputs.length > 0;
            })()`,
            { timeout: 10000, interval: 150, label: 'Mentoring group name input visible' },
          )
          .catch(() => false),
      );

      // 2. Rename the newest group and verify R502 validation guardrail (undersized / missing mentor/mentee warning)
      if (enteredEditAndCreated) {
        await client.evaluate(`(() => {
          const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
          const inputs = card
            ? [...card.querySelectorAll('input[aria-label^="Group "][aria-label$=" name"]')]
            : [];
          const target = inputs[inputs.length - 1];
          if (!target) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          target.focus();
          if (setter) setter.call(target, ${JSON.stringify(customGroupName)});
          else target.value = ${JSON.stringify(customGroupName)};
          target.dispatchEvent(new Event('input', { bubbles: true }));
          target.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`);

        r502GuardrailShown = Boolean(
          await client
            .waitFor(
              `(() => {
                const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
                if (!card) return false;
                const text = (card.innerText || '').replace(/\\s+/g, ' ');
                const statusNodes = [...card.querySelectorAll('[role="status"]')];
                const hasWarning = statusNodes.some((n) =>
                  /at least 3|Undersized|mentor|prospect|mentee/i.test(n.textContent || ''),
                );
                return hasWarning && /Unsaved changes/i.test(text);
              })()`,
              {
                timeout: 8000,
                interval: 150,
                label: 'R502 validation guardrail & Unsaved changes badge',
              },
            )
            .catch(() => false),
        );

        // Assign up to 3 unassigned players into the new group if available in Unassigned Pool
        await client.evaluate(`(() => {
          const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
          if (!card) return;
          const assignSelects = [...card.querySelectorAll('select[aria-label^="Assign "]')];
          for (const sel of assignSelects.slice(0, 3)) {
            const targetOpt = [...sel.options].find((o) =>
              (o.textContent || '').includes(${JSON.stringify(customGroupName)}),
            );
            if (targetOpt && targetOpt.value) {
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (setter) setter.call(sel, targetOpt.value);
              else sel.value = targetOpt.value;
              sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }
        })()`);

        // 3. Click "Done editing" while unsaved -> verify unsaved-exit prompt appears, then click "Keep editing"
        await client.evaluate(`(() => {
          const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
          const doneBtn = card
            ? [...card.querySelectorAll('button')].find((b) =>
                /^Done editing$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
              )
            : null;
          if (doneBtn) doneBtn.click();
        })()`);

        unsavedExitPromptShown = Boolean(
          await client
            .waitFor(
              `(() => {
                const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
                if (!card) return false;
                const text = (card.innerText || '').replace(/\\s+/g, ' ');
                const hasPrompt = /You have unsaved mentoring edits/i.test(text);
                const hasKeep = [...card.querySelectorAll('button')].some((b) =>
                  /^Keep editing$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                return hasPrompt && hasKeep;
              })()`,
              { timeout: 8000, interval: 100, label: 'Mentoring unsaved-exit prompt visible' },
            )
            .catch(() => false),
        );

        if (unsavedExitPromptShown) {
          await client.evaluate(`(() => {
            const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
            const keepBtn = card
              ? [...card.querySelectorAll('button')].find((b) =>
                  /^Keep editing$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                )
              : null;
            if (keepBtn) keepBtn.click();
          })()`);

          // 4. Click "Save my plan" and verify Custom Plan Saved badge
          await client.evaluate(`(() => {
            const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
            const saveBtn = card
              ? [...card.querySelectorAll('button')].find((b) =>
                  /^Save my plan$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                )
              : null;
            if (saveBtn) saveBtn.click();
          })()`);

          savedCustomPlan = Boolean(
            await client
              .waitFor(
                `(() => {
                  const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
                  if (!card) return false;
                  const text = (card.innerText || '').replace(/\\s+/g, ' ');
                  return /Custom Plan Saved/i.test(text) && !/Unsaved changes/i.test(text);
                })()`,
                { timeout: 8000, interval: 150, label: 'Mentoring custom plan saved' },
              )
              .catch(() => false),
          );
        }

        // 5. Reload and verify persistence across reload
        if (savedCustomPlan) {
          await reloadAndWaitHydrated(client, 'Mentoring reload persistence hydration');
          const reopened = await openMentoringCard(client, profile.name);
          if (reopened) {
            persistedAfterReload = Boolean(
              await client
                .waitFor(
                  `(() => {
                    const card = document.querySelector(${JSON.stringify(CARD_SELECTOR)});
                    if (!card) return false;
                    const text = (card.innerText || '').replace(/\\s+/g, ' ');
                    return /Custom Plan Saved/i.test(text) && text.includes(${JSON.stringify(customGroupName)});
                  })()`,
                  {
                    timeout: 12000,
                    interval: 150,
                    label: 'Saved mentoring group persists after reload',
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
      'Mentoring Editor enforces R502 guardrails, unsaved-exit prompt, save, and reload persistence',
      Boolean(
        cardReady &&
        enteredEditAndCreated &&
        r502GuardrailShown &&
        unsavedExitPromptShown &&
        savedCustomPlan &&
        persistedAfterReload &&
        !boundary,
      ),
      `card=${cardReady}, created=${enteredEditAndCreated}, r502=${r502GuardrailShown}, unsavedPrompt=${unsavedExitPromptShown}, saved=${savedCustomPlan}, persisted=${persistedAfterReload}`,
    );
  } finally {
    await client
      .evaluate(
        `(() => {
        try {
          for (const k of Object.keys(localStorage)) {
            if (/mentoring/i.test(k)) localStorage.removeItem(k);
          }
        } catch {}
      })()`,
      )
      .catch(() => null);
    await seedAndReload(client, seedJson, 're-seed Arsenal after Mentoring Editor scenario');
  }
}
