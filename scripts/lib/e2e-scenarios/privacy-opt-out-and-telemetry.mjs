/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Real UI privacy opt-out, persistence across reload,
 * header/usage-signal enforcement via CDP Fetch interception, and R905
 * sub-tab/section telemetry deduplication.
 *
 * IMPORTANT: Never uses `localStorage.setItem('fm27_usage_signals_v1', ...)` to
 * simulate user clicks — every opt-out and opt-in transition clicks the real
 * desktop (`#desktop-privacy-popover`) or mobile (`MobileMoreSheet`) switch.
 */

import { withFetchStub } from '../browser.mjs';
import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  SEEDED_HYDRATED_EXPR,
  selectSubTabDeterministic,
  selectTabDeterministic,
} from './helpers.mjs';

const USAGE_PREFERENCE_KEY = 'fm27_usage_signals_v1';
const RETURN_SIGNALS_KEY = 'fm27_return_signals_v1';

async function openPrivacyControls(client, profile) {
  if (profile.name === 'desktop') {
    const clicked = Boolean(
      await client.evaluate(`(() => {
        const trigger = [...document.querySelectorAll('header button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            (/Privacy & usage signals/i.test(b.getAttribute('aria-label') || '') ||
              /^Privacy$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim())),
        );
        if (!trigger) return false;
        if (trigger.getAttribute('aria-expanded') !== 'true') {
          trigger.click();
        }
        return true;
      })()`),
    );
    if (!clicked) return false;
    return Boolean(
      await client
        .waitFor(
          `(() => {
            const pop = document.getElementById('desktop-privacy-popover');
            if (!pop || pop.getClientRects().length === 0) return false;
            const usageSwitch = pop.querySelector('button[role="switch"][aria-label="Usage signals"]');
            const devSwitch = pop.querySelector('button[role="switch"][aria-label="Developer diagnostics"]');
            return Boolean(usageSwitch && devSwitch);
          })()`,
          {
            timeout: 12000,
            interval: 150,
            label: 'desktop #desktop-privacy-popover and lazy DesktopPrivacyDiagnostics',
          },
        )
        .catch(() => false),
    );
  }

  // Mobile: open MobileMoreSheet via header/bottom-nav More/Menu button
  const openedMore = Boolean(
    await client.evaluate(`(() => {
      if (document.querySelector('#mobile-more-sheet button[role="switch"]')) return true;
      const direct = document.querySelector(
        'button[aria-controls="mobile-more-sheet"], button[aria-label="Open navigation menu"]',
      );
      if (direct && direct.getClientRects().length > 0) {
        direct.click();
        return true;
      }
      const btn = [...document.querySelectorAll('nav button, button')].find(
        (b) =>
          b.getClientRects().length > 0 &&
          (/^More$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()) ||
            /More menu|More tools|Open more|Open navigation/i.test(b.getAttribute('aria-label') || '')),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
  if (!openedMore) return false;
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog || dialog.getClientRects().length === 0) return false;
          const sw = [...dialog.querySelectorAll('button[role="switch"]')].find((b) =>
            /Usage signals/i.test((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')),
          );
          return Boolean(sw && sw.getClientRects().length > 0);
        })()`,
        {
          timeout: 12000,
          interval: 150,
          label: 'MobileMoreSheet Usage signals switch',
        },
      )
      .catch(() => false),
  );
}

async function closePrivacyControls(client, profile) {
  await client.pressEscape();
  const selector = profile.name === 'desktop' ? '#desktop-privacy-popover' : '[role="dialog"]';
  await client
    .waitFor(`!document.querySelector(${JSON.stringify(selector)})`, {
      timeout: 6000,
      interval: 100,
      label: `close privacy controls (${profile.name})`,
    })
    .catch(() => false);
}

async function readUsageSwitchState(client, profile) {
  return client.evaluate(`(() => {
    const scope =
      ${JSON.stringify(profile.name)} === 'desktop'
        ? document.getElementById('desktop-privacy-popover')
        : document.querySelector('[role="dialog"]');
    if (!scope) return null;
    const sw = [...scope.querySelectorAll('button[role="switch"]')].find((b) =>
      /Usage signals/i.test((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')),
    );
    if (!sw) return null;
    return {
      checked: sw.getAttribute('aria-checked') === 'true',
      disabled: Boolean(sw.disabled),
      text: (sw.innerText || sw.textContent || '').replace(/\\s+/g, ' ').trim(),
    };
  })()`);
}

async function clickUsageSignalsSwitch(client, profile) {
  return Boolean(
    await client.evaluate(`(() => {
      const scope =
        ${JSON.stringify(profile.name)} === 'desktop'
          ? document.getElementById('desktop-privacy-popover')
          : document.querySelector('[role="dialog"]');
      if (!scope) return false;
      const sw = [...scope.querySelectorAll('button[role="switch"]')].find((b) =>
        /Usage signals/i.test((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')),
      );
      if (!sw || sw.disabled) return false;
      sw.click();
      return true;
    })()`),
  );
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers || typeof headers !== 'object') return null;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return String(v);
  }
  return null;
}

async function sendAnalystProbe(client, promptText) {
  const ready = Boolean(
    await client
      .waitFor(
        `(() => {
          const input = document.querySelector(
            'textarea[aria-label="Message your FM27 Tactical Analyst"]',
          );
          const button = document.querySelector('button[aria-label="Send message"]');
          return Boolean(input && button && !input.disabled);
        })()`,
        {
          timeout: 15000,
          interval: 150,
          label: 'Analyst composer ready for telemetry header probe',
        },
      )
      .catch(() => false),
  );
  if (!ready) return false;

  const typed = Boolean(
    await client.evaluate(`(() => {
      const input = document.querySelector(
        'textarea[aria-label="Message your FM27 Tactical Analyst"]',
      );
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (!setter) return false;
      input.focus();
      setter.call(input, ${JSON.stringify(promptText)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`),
  );
  if (!typed) return false;

  return Boolean(
    await client
      .waitFor(
        `(() => {
          const btn = document.querySelector('button[aria-label="Send message"]');
          if (!btn || btn.disabled) return false;
          btn.click();
          return true;
        })()`,
        { timeout: 6000, interval: 100, label: 'Send Analyst header probe' },
      )
      .catch(() => false),
  );
}

export async function runPrivacyOptOutAndTelemetryScenario({ client, profile, args, check }) {
  // Navigate to clean hydrated Hub root first
  await client.navigate(new URL('/', args.url).toString(), 0);
  await client
    .waitFor(`Boolean(${SEEDED_HYDRATED_EXPR})`, {
      timeout: 15000,
      interval: 150,
      label: 'Hub hydrated before privacy opt-out scenario',
    })
    .catch(() => false);

  // 1. Open real UI privacy controls (desktop popover + lazy DesktopPrivacyDiagnostics,
  // or mobile MobileMoreSheet) and toggle Usage signals OFF via the real UI switch.
  const openedInitial = await openPrivacyControls(client, profile);
  let initialState = openedInitial ? await readUsageSwitchState(client, profile) : null;

  // Ensure we start from ON (if a prior scenario left it OFF, toggle it ON via UI first)
  if (openedInitial && initialState && !initialState.checked) {
    await clickUsageSignalsSwitch(client, profile);
    await client
      .waitFor(`localStorage.getItem(${JSON.stringify(USAGE_PREFERENCE_KEY)}) === 'on'`, {
        timeout: 6000,
        interval: 100,
        label: 'Usage signals toggled ON via UI',
      })
      .catch(() => false);
    initialState = await readUsageSwitchState(client, profile);
  }

  const clickedOff =
    openedInitial && initialState?.checked ? await clickUsageSignalsSwitch(client, profile) : false;
  const offStatePersisted = Boolean(
    clickedOff &&
    (await client
      .waitFor(
        `(() => {
            const pref = localStorage.getItem(${JSON.stringify(USAGE_PREFERENCE_KEY)});
            const ret = localStorage.getItem(${JSON.stringify(RETURN_SIGNALS_KEY)});
            return pref === 'off' && ret === null;
          })()`,
        {
          timeout: 8000,
          interval: 100,
          label: 'Usage signals OFF persisted and return signals cleared',
        },
      )
      .catch(() => false)),
  );
  const offSwitchState = openedInitial ? await readUsageSwitchState(client, profile) : null;
  await closePrivacyControls(client, profile);

  // Reload and confirm opt-out persists across reloadAndWaitHydrated
  await reloadAndWaitHydrated(client, 'privacy opt-out persistence across reload');
  const reopenedAfterReload = await openPrivacyControls(client, profile);
  const afterReloadState = reopenedAfterReload ? await readUsageSwitchState(client, profile) : null;
  const mobileBadgeShowsOff =
    profile.name !== 'mobile' ||
    Boolean(afterReloadState && /\bOff\b/i.test(afterReloadState.text));
  await closePrivacyControls(client, profile);

  const toggleBoundary = await hasErrorBoundary(client);
  check(
    `Real UI privacy opt-out (${profile.name === 'desktop' ? '#desktop-privacy-popover + DesktopPrivacyDiagnostics' : 'MobileMoreSheet'}) persists across reload`,
    Boolean(
      openedInitial &&
      clickedOff &&
      offStatePersisted &&
      offSwitchState &&
      !offSwitchState.checked &&
      reopenedAfterReload &&
      afterReloadState &&
      !afterReloadState.checked &&
      mobileBadgeShowsOff &&
      !toggleBoundary,
    ),
    toggleBoundary
      ? 'AppErrorBoundary rendered'
      : `opened=${openedInitial}, clickedOff=${clickedOff}, persisted=${offStatePersisted}, afterReloadChecked=${afterReloadState?.checked}, mobileBadgeOk=${mobileBadgeShowsOff}`,
  );

  // 2. While opted out: intercept /api/fm27/* via withFetchStub, navigate tabs &
  // trigger an Analyst request, and assert:
  //   - x-fm27-telemetry-opt-out: 1 is sent
  //   - x-fm27-session-id is omitted
  //   - zero POST /api/fm27/usage requests are emitted
  const optedOutCaptured = {
    analystHeaders: [],
    usagePosts: 0,
  };

  await withFetchStub(
    client,
    {
      patterns: [{ urlPattern: '*/api/fm27/*' }],
      onRequest: async (params, controls) => {
        const url = params.request?.url || '';
        const method = (params.request?.method || 'GET').toUpperCase();
        if (url.includes('/api/fm27/usage') && method === 'POST') {
          optedOutCaptured.usagePosts += 1;
          await controls.fulfillJson({ ok: true }, 200);
          return;
        }
        if (url.includes('/api/fm27/tactical-chat')) {
          optedOutCaptured.analystHeaders.push(params.request?.headers || {});
          await controls.fulfillJson({ text: 'Privacy opt-out probe reply acknowledged.' }, 200);
          return;
        }
        await controls.continueRequest();
      },
    },
    async () => {
      await selectTabDeterministic(client, 'Squad');
      await selectTabDeterministic(client, 'Matches');
      // Dispatch pagehide/visibility flush attempt to verify queue stays empty while opted out
      await client.evaluate(`(() => {
        window.dispatchEvent(new Event('pagehide'));
        return true;
      })()`);
      await client.navigate(new URL('?tab=sync&panel=analyst', args.url).toString(), 0);
      await sendAnalystProbe(client, 'Privacy opt-out header verification probe');
      await client
        .waitFor(
          `(() => {
            const feed = document.querySelector('[role="log"][aria-label="Tactical Analyst conversation"]');
            return Boolean(feed && (feed.innerText || '').includes('Privacy opt-out probe reply acknowledged.'));
          })()`,
          { timeout: 12000, interval: 150, label: 'Analyst opt-out probe reply rendered' },
        )
        .catch(() => false);
    },
  );

  const optOutHeaderSent =
    optedOutCaptured.analystHeaders.length >= 1 &&
    optedOutCaptured.analystHeaders.every(
      (h) => getHeaderCaseInsensitive(h, 'x-fm27-telemetry-opt-out') === '1',
    );
  const optOutSessionOmitted =
    optedOutCaptured.analystHeaders.length >= 1 &&
    optedOutCaptured.analystHeaders.every(
      (h) => getHeaderCaseInsensitive(h, 'x-fm27-session-id') === null,
    );

  check(
    'Opted-out state sends x-fm27-telemetry-opt-out: 1, omits x-fm27-session-id, and emits zero POST /api/fm27/usage requests',
    Boolean(optOutHeaderSent && optOutSessionOmitted && optedOutCaptured.usagePosts === 0),
    `analystCalls=${optedOutCaptured.analystHeaders.length}, optOutHeader=${optOutHeaderSent}, sessionOmitted=${optOutSessionOmitted}, usagePosts=${optedOutCaptured.usagePosts}`,
  );

  // 3. Re-enable Usage signals via real UI switch and verify:
  //   - x-fm27-telemetry-opt-out is removed and x-fm27-session-id is restored on AI requests
  //   - POST /api/fm27/usage emits deduplicated section_view events (R905)
  const reopenedForOptIn = await openPrivacyControls(client, profile);
  const clickedOn = reopenedForOptIn ? await clickUsageSignalsSwitch(client, profile) : false;
  const onPersisted = Boolean(
    clickedOn &&
    (await client
      .waitFor(`localStorage.getItem(${JSON.stringify(USAGE_PREFERENCE_KEY)}) === 'on'`, {
        timeout: 6000,
        interval: 100,
        label: 'Usage signals ON persisted via UI',
      })
      .catch(() => false)),
  );
  await closePrivacyControls(client, profile);

  const optedInCaptured = {
    analystHeaders: [],
    usageEvents: [],
  };

  await withFetchStub(
    client,
    {
      patterns: [{ urlPattern: '*/api/fm27/*' }],
      onRequest: async (params, controls) => {
        const url = params.request?.url || '';
        const method = (params.request?.method || 'GET').toUpperCase();
        if (url.includes('/api/fm27/usage') && method === 'POST') {
          try {
            const parsed = JSON.parse(params.request?.postData || '{}');
            if (Array.isArray(parsed?.events)) {
              optedInCaptured.usageEvents.push(...parsed.events);
            }
          } catch {
            // ignore parse errors
          }
          await controls.fulfillJson({ ok: true }, 200);
          return;
        }
        if (url.includes('/api/fm27/tactical-chat')) {
          optedInCaptured.analystHeaders.push(params.request?.headers || {});
          await controls.fulfillJson({ text: 'Privacy opt-in probe reply acknowledged.' }, 200);
          return;
        }
        await controls.continueRequest();
      },
    },
    async () => {
      // Switch sections & sub-tabs, repeating Squad click to verify R905 deduplication
      await selectTabDeterministic(client, 'Squad');
      await selectSubTabDeterministic(client, '^Analytics$', 'Squad — Analytics');
      await selectSubTabDeterministic(client, '^Analytics$', 'Squad — Analytics duplicate click');
      await selectTabDeterministic(client, 'Matches');
      // Flush queued usage signals via pagehide event
      await client.evaluate(`(() => {
        window.dispatchEvent(new Event('pagehide'));
        return true;
      })()`);
      await client.navigate(new URL('?tab=sync&panel=analyst', args.url).toString(), 0);
      await sendAnalystProbe(client, 'Privacy opt-in header verification probe');
      await client
        .waitFor(
          `(() => {
            const feed = document.querySelector('[role="log"][aria-label="Tactical Analyst conversation"]');
            return Boolean(feed && (feed.innerText || '').includes('Privacy opt-in probe reply acknowledged.'));
          })()`,
          { timeout: 12000, interval: 150, label: 'Analyst opt-in probe reply rendered' },
        )
        .catch(() => false);
      await client.evaluate(`(() => {
        window.dispatchEvent(new Event('pagehide'));
        return true;
      })()`);
      await new Promise((r) => setTimeout(r, 400));
    },
  );

  const optInOptOutRemoved =
    optedInCaptured.analystHeaders.length >= 1 &&
    optedInCaptured.analystHeaders.every(
      (h) => getHeaderCaseInsensitive(h, 'x-fm27-telemetry-opt-out') === null,
    );
  const optInSessionRestored =
    optedInCaptured.analystHeaders.length >= 1 &&
    optedInCaptured.analystHeaders.every((h) => {
      const sid = getHeaderCaseInsensitive(h, 'x-fm27-session-id');
      return Boolean(sid && sid.trim().length >= 8);
    });

  // Verify no consecutive duplicate section_view events were emitted
  const sectionViews = optedInCaptured.usageEvents
    .filter((ev) => ev?.name === 'section_view')
    .map((ev) => ev.section);
  let hasConsecutiveDuplicateSection = false;
  for (let i = 1; i < sectionViews.length; i += 1) {
    if (sectionViews[i] === sectionViews[i - 1]) {
      hasConsecutiveDuplicateSection = true;
      break;
    }
  }
  const usageEmittedAndDeduped = sectionViews.length >= 1 && !hasConsecutiveDuplicateSection;
  const finalBoundary = await hasErrorBoundary(client);

  check(
    'Re-enabling Usage signals via UI restores x-fm27-session-id, removes opt-out header, and emits deduplicated telemetry',
    Boolean(
      reopenedForOptIn &&
      onPersisted &&
      optInOptOutRemoved &&
      optInSessionRestored &&
      usageEmittedAndDeduped &&
      !finalBoundary,
    ),
    finalBoundary
      ? 'AppErrorBoundary rendered'
      : `reopened=${reopenedForOptIn}, onPersisted=${onPersisted}, optOutRemoved=${optInOptOutRemoved}, sessionRestored=${optInSessionRestored}, sectionViews=${sectionViews.join(',') || 'none'}, consecutiveDup=${hasConsecutiveDuplicateSection}`,
  );
}
