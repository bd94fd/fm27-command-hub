/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared deterministic helpers for `scripts/e2e-seeded.mjs` and its modular
 * R420-R473 workflow scenarios under `scripts/lib/e2e-scenarios/`.
 */

import { SAVE_HYDRATED_MARKER_EXPR, TAB_TARGETS } from '../browser.mjs';

export const STATE_KEY = 'fm27_command_hub_state_v1';
export const CHAT_STORAGE_KEY = 'fm27_command_hub_chat_history_v1';
export const TRACKED_TARGETS_KEY = 'fm27_command_hub_tracked_targets_v1';
export const EXPECTED_CLUB = 'Arsenal';
export const EXPECTED_PLAYERS = 14;
export const SEEDED_SHORTLIST_TARGET = 'Benjamin Sesko';

export const SEEDED_HYDRATED_EXPR = `(() => {
  const base = Number(${SAVE_HYDRATED_MARKER_EXPR}) || 0;
  if (base > 0) return base;
  const text = ((document.querySelector('header')?.innerText || '') + ' ' + (document.querySelector('main')?.innerText || '')).replace(/\\s+/g, ' ');
  if (text.includes(${JSON.stringify(EXPECTED_CLUB)}) && !/Awaiting \\.fm Save/i.test(text)) {
    return 1;
  }
  return 0;
})()`;

export async function hasErrorBoundary(client) {
  return Boolean(
    await client.evaluate(`(() => {
      const text = document.body?.innerText || '';
      if (/encountered an unexpected data issue/i.test(text)) return true;
      const alerts = [...document.querySelectorAll('[role="alert"]')];
      return alerts.some((el) => /Reload View|Copy Error Report/i.test(el.innerText || ''));
    })()`),
  );
}

export const OFFLINE_NETWORK = {
  offline: true,
  latency: 0,
  downloadThroughput: 0,
  uploadThroughput: 0,
};

export const ONLINE_NETWORK = {
  offline: false,
  latency: 0,
  downloadThroughput: -1,
  uploadThroughput: -1,
};

export async function enableServiceWorkerAndCache(client) {
  await client.send('Network.emulateNetworkConditions', ONLINE_NETWORK);
  await client.send('Network.setBypassServiceWorker', { bypass: false });
  await client.send('Network.setCacheDisabled', { cacheDisabled: false });
}

export async function restoreDefaultNetworkEmulation(client) {
  await client.send('Network.emulateNetworkConditions', ONLINE_NETWORK).catch(() => null);
  await client.send('Network.setBypassServiceWorker', { bypass: true }).catch(() => null);
  await client.send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => null);
}

export async function withServiceWorkerEnabled(client, fn) {
  await enableServiceWorkerAndCache(client);
  try {
    return await fn();
  } finally {
    await client.send('Network.emulateNetworkConditions', ONLINE_NETWORK).catch(() => null);
    await client
      .evaluate(
        `(async () => {
          try {
            const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
            await Promise.all(regs.map((r) => r.unregister()));
          } catch {}
          try {
            const keys = (await caches?.keys?.()) ?? [];
            await Promise.all(keys.map((k) => caches.delete(k)));
          } catch {}
          return true;
        })()`,
      )
      .catch(() => null);
    await restoreDefaultNetworkEmulation(client);
  }
}

export async function applyProfileEmulation(client, profile) {
  await client.send('Network.setBypassServiceWorker', { bypass: true });
  await client.send('Network.setCacheDisabled', { cacheDisabled: true });
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: profile.viewport.width,
    height: profile.viewport.height,
    deviceScaleFactor: profile.deviceScaleFactor,
    mobile: profile.mobile,
  });
  await client.send('Emulation.setEmulatedMedia', { features: profile.mediaFeatures });
  await client.send('Emulation.setTouchEmulationEnabled', {
    enabled: profile.touch,
    maxTouchPoints: profile.touch ? 5 : 0,
  });
  if (profile.userAgent) {
    await client.send('Emulation.setUserAgentOverride', { userAgent: profile.userAgent });
  }
}

export async function resetBrowserState(client, url) {
  await client.navigate(url, 0);
  await client.waitFor(`document.readyState !== 'loading'`, {
    timeout: 20000,
    interval: 150,
    label: 'initial document ready before reset',
  });
  await client
    .evaluate(
      `(async () => {
        try { localStorage.clear(); sessionStorage.clear(); } catch {}
        try {
          const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
          await Promise.all(regs.map((r) => r.unregister()));
        } catch {}
        try {
          const keys = (await caches?.keys?.()) ?? [];
          await Promise.all(keys.map((k) => caches.delete(k)));
        } catch {}
        try {
          const dbs = (await indexedDB.databases?.()) ?? [];
          await Promise.all(
            dbs.map(
              (dbInfo) =>
                new Promise((done) => {
                  const req = indexedDB.open(dbInfo.name);
                  req.onerror = req.onblocked = () => done();
                  req.onsuccess = () => {
                    const db = req.result;
                    const stores = [...db.objectStoreNames];
                    if (stores.length === 0) {
                      db.close();
                      done();
                      return;
                    }
                    const tx = db.transaction(stores, 'readwrite');
                    for (const store of stores) tx.objectStore(store).clear();
                    tx.oncomplete = tx.onerror = tx.onabort = () => {
                      db.close();
                      done();
                    };
                  };
                }),
            ),
          );
        } catch {}
        return true;
      })()`,
    )
    .catch(() => null);
  await reloadAndWait(
    client,
    `(() => {
      const main = document.querySelector('main[data-active-tab]');
      if (!main) return false;
      const text = (main.innerText || '').replace(/\\s+/g, ' ');
      return !Boolean(${SAVE_HYDRATED_MARKER_EXPR}) && /Start with your save file|\\.fm|Import|Squad View/i.test(text);
    })()`,
    {
      timeout: 20000,
      interval: 200,
      label: 'onboarding empty state after reset',
    },
  );
}

export async function seedAndReload(client, seedJson, label = 'seeded campaign hydration') {
  await client.evaluate(
    `(async () => {
        try {
          await new Promise((done) => {
            const req = indexedDB.open('fm27_command_hub_idb');
            req.onerror = req.onblocked = () => done();
            req.onsuccess = () => {
              const db = req.result;
              const stores = [...db.objectStoreNames];
              if (stores.length === 0) {
                db.close();
                done();
                return;
              }
              const tx = db.transaction(stores, 'readwrite');
              for (const store of stores) tx.objectStore(store).clear();
              tx.oncomplete = tx.onerror = tx.onabort = () => {
                db.close();
                done();
              };
            };
          });
        } catch {}
        localStorage.setItem(${JSON.stringify(STATE_KEY)}, ${JSON.stringify(seedJson)});
        return true;
      })()`,
  );
  await reloadAndWaitHydrated(client, label);
}

export async function reloadAndWait(
  client,
  predicateExpr,
  { timeout = 20000, interval = 200, label = 'post-reload readiness', ignoreCache = true } = {},
) {
  await client.evaluate(`window.__fm27ReloadPending = true; true;`).catch(() => null);
  await client.send('Page.reload', { ignoreCache });
  return client.waitFor(`!window.__fm27ReloadPending && Boolean(${predicateExpr})`, {
    timeout,
    interval,
    label,
  });
}

export async function reloadAndWaitHydrated(
  client,
  label = 'seeded campaign reload hydration',
  { ignoreCache = true } = {},
) {
  return reloadAndWait(client, SEEDED_HYDRATED_EXPR, {
    timeout: 20000,
    interval: 200,
    label,
    ignoreCache,
  });
}

export async function readHydratedSummary(client) {
  return client.evaluate(`(() => {
    const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
    const headerText = (document.querySelector('header')?.innerText || '').replace(/\\s+/g, ' ');
    let stored = null;
    try {
      const parsed = JSON.parse(localStorage.getItem(${JSON.stringify(STATE_KEY)}) || 'null');
      if (parsed) {
        stored = {
          clubName: parsed.clubName || parsed.hydratedFmSave?.clubName || null,
          players: Array.isArray(parsed.players) ? parsed.players.length : 0,
          matches: Array.isArray(parsed.matches) ? parsed.matches.length : 0,
          staff: Array.isArray(parsed.staff) ? parsed.staff.length : 0,
        };
      }
    } catch {}
    return {
      hydratedMarker: Number(${SEEDED_HYDRATED_EXPR}) || 0,
      hasClubText: ${JSON.stringify(EXPECTED_CLUB)} && (mainText.includes(${JSON.stringify(EXPECTED_CLUB)}) || headerText.includes(${JSON.stringify(EXPECTED_CLUB)})),
      stored,
    };
  })()`);
}

/**
 * Deterministically clicks a top-level section tab (desktop rail, mobile strip,
 * mobile header Ask button, or mobile More sheet) and waits until
 * `main[data-active-tab]` matches the target tab key.
 */
export async function selectTabDeterministic(client, label, timeout = 15000) {
  const target = TAB_TARGETS[label];
  if (!target) throw new Error(`No navigation target for tab ${label}`);

  await client.evaluate(`window.scrollTo(0, 0)`).catch(() => null);

  const clickMode =
    target.nav || target.mobileNav || target.mobileHeaderAria
      ? await client.evaluate(`(() => {
          const mobileStrip = [...document.querySelectorAll('nav[aria-label="Mobile sections"]')].find(
            (n) => n.getClientRects().length > 0,
          );
          if (mobileStrip) {
            const headerAria = ${JSON.stringify(target.mobileHeaderAria || '')};
            if (headerAria) {
              const headerBtn = document.querySelector('button[aria-label="' + headerAria + '"]');
              if (headerBtn && headerBtn.getClientRects().length > 0) {
                headerBtn.click();
                return 'mobile-header';
              }
            }
            const mLabel = ${JSON.stringify(target.mobileNav || target.nav || target.sheet)};
            const buttons = [...mobileStrip.querySelectorAll('button')];
            const button =
              buttons.find((b) => b.textContent.trim() === mLabel) ||
              buttons.find((b) => b.textContent.trim().startsWith(mLabel));
            if (button) {
              button.click();
              return 'mobile-strip';
            }
          }
          const nav = [
            ...document.querySelectorAll(
              'nav[aria-label="Mobile navigation"], nav[aria-label="Primary sections"]',
            ),
          ].find((n) => n.getClientRects().length > 0);
          if (!nav) return '';
          const navLabel = ${JSON.stringify(target.nav || target.sheet)};
          const buttons = [...nav.querySelectorAll('button')];
          const button =
            buttons.find((b) => b.textContent.trim() === navLabel) ||
            buttons.find((b) => b.textContent.trim().startsWith(navLabel));
          if (!button) return '';
          button.click();
          return 'desktop-nav';
        })()`)
      : '';

  if (!clickMode) {
    const sheetLabel = target.sheet || target.nav;
    const opened = await client.evaluate(`(() => {
      if (document.getElementById('mobile-more-sheet')) return true;
      const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
      if (menuBtn && menuBtn.getClientRects().length > 0) {
        menuBtn.click();
        return true;
      }
      const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
      const more = nav
        ? [...nav.querySelectorAll('button')].find((b) => b.textContent.trim() === 'More')
        : null;
      if (!more) return false;
      more.click();
      return true;
    })()`);
    if (!opened) return false;

    const sheetReady = Boolean(
      await client
        .waitFor(`Boolean(document.getElementById('mobile-more-sheet'))`, {
          timeout: 8000,
          interval: 100,
          label: 'mobile More sheet',
        })
        .catch(() => false),
    );
    if (!sheetReady) return false;

    const picked = await client.evaluate(`(() => {
      const sheet = document.getElementById('mobile-more-sheet');
      if (!sheet) return false;
      const button = [...sheet.querySelectorAll('button')].find((b) =>
        b.textContent.trim().startsWith(${JSON.stringify(sheetLabel)}),
      );
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!picked) return false;
  }

  return Boolean(
    await client
      .waitFor(
        `(() => {
          const main = document.querySelector('main[data-active-tab]');
          if (!main) return false;
          if (main.getAttribute('data-active-tab') !== ${JSON.stringify(target.tab)}) return false;
          const text = (main.innerText || '').replace(/\\s+/g, ' ').trim();
          if (text.length <= 100) return false;
          if (/^Loading\\b|Loading\\s+[A-Za-z ]+(?:\\.\\.\\.|…)/i.test(text)) return false;
          return true;
        })()`,
        { timeout, interval: 150, label: `tab ${label} (${target.tab})` },
      )
      .catch(() => false),
  );
}

/**
 * Waits for a visible `main [role="tab"]` matching `patternSource` to mount,
 * clicks it, and waits until that tab reports `aria-selected="true"`.
 */
export async function selectSubTabDeterministic(client, patternSource, label, timeout = 12000) {
  const ready = Boolean(
    await client
      .waitFor(
        `(() => {
          const re = new RegExp(${JSON.stringify(patternSource)}, 'i');
          return [...document.querySelectorAll('main [role="tab"]')].some(
            (el) =>
              el.getClientRects().length > 0 &&
              re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
        })()`,
        { timeout, interval: 150, label: `sub-tab button ${label}` },
      )
      .catch(() => false),
  );
  if (!ready) return false;
  const clicked = Boolean(
    await client.evaluate(`(() => {
      const re = new RegExp(${JSON.stringify(patternSource)}, 'i');
      const btn = [...document.querySelectorAll('main [role="tab"]')].find(
        (el) =>
          el.getClientRects().length > 0 &&
          re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
  );
  if (!clicked) return false;
  return Boolean(
    await client
      .waitFor(
        `(() => {
          const re = new RegExp(${JSON.stringify(patternSource)}, 'i');
          const btn = [...document.querySelectorAll('main [role="tab"]')].find(
            (el) =>
              el.getClientRects().length > 0 &&
              re.test((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (!btn || btn.getAttribute('aria-selected') !== 'true') return false;
          const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ').trim();
          return !/^Loading\\b|Loading\\s+[A-Za-z ]+(?:\\.\\.\\.|…)/i.test(text);
        })()`,
        { timeout, interval: 150, label: `sub-tab ${label} selected` },
      )
      .catch(() => false),
  );
}

export async function openTransfersShortlistSubTab(client) {
  const onTransfers = await selectTabDeterministic(client, 'Transfers');
  if (!onTransfers) return false;
  const switched = await selectSubTabDeterministic(client, '^Shortlist', 'Transfers Shortlist');
  if (!switched) return false;
  return Boolean(
    await client
      .waitFor(
        `(document.querySelector('main')?.innerText || '').includes(${JSON.stringify(SEEDED_SHORTLIST_TARGET)})`,
        { timeout: 15000, interval: 200, label: `Shortlist target ${SEEDED_SHORTLIST_TARGET}` },
      )
      .catch(() => false),
  );
}

export async function readShortlistTargetPinState(client, targetName) {
  return client.evaluate(`(() => {
    const articles = [...document.querySelectorAll('main article')];
    const card = articles.find((el) => (el.innerText || '').includes(${JSON.stringify(targetName)}));
    let buttonText = '';
    if (card) {
      const btn = [...card.querySelectorAll('button')].find((b) =>
        /★\\s*Pin(?:ned)?/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
      );
      buttonText = (btn?.textContent || '').replace(/\\s+/g, ' ').trim();
    }
    let storedNames = [];
    try {
      const raw = JSON.parse(localStorage.getItem(${JSON.stringify(TRACKED_TARGETS_KEY)}) || '[]');
      if (Array.isArray(raw)) {
        storedNames = raw
          .map((item) => (item && typeof item.name === 'string' ? item.name : ''))
          .filter(Boolean);
      }
    } catch {}
    return {
      foundCard: Boolean(card),
      buttonText,
      isPinnedInUi: /Pinned/i.test(buttonText),
      isPinnedInStorage: storedNames.includes(${JSON.stringify(targetName)}),
      storedCount: storedNames.length,
    };
  })()`);
}

export const SAVE_CACHE_DB_NAME = 'fm27_command_hub_save_cache_v1';
export const SAVE_CACHE_DB_VERSION = 4;

export const SAVE_CACHE_ONUPGRADENEEDED_EXPR = `(event) => {
  const d = event.target.result;
  const tx = event.target.transaction;
  const ensure = (name, idx, path) => {
    const store = d.objectStoreNames.contains(name)
      ? tx.objectStore(name)
      : d.createObjectStore(name);
    if (!store.indexNames.contains(idx)) store.createIndex(idx, path, { unique: false });
  };
  ensure('parsed_saves', 'by_cached_at', 'cachedAt');
  ensure('snapshot_history', 'by_captured_at', 'capturedAt');
  ensure('chronicle_chapters', 'by_club_scope', 'clubScope');
  ensure('save_library_index', 'by_last_opened_at', 'lastOpenedAt');
}`;

export async function seedTwoJourneySnapshotsInIndexedDb(
  client,
  seedJson,
  cacheKeyPrefix = 'r726-e2e-arsenal',
) {
  const parsed = JSON.parse(seedJson);
  const players = Array.isArray(parsed.players) ? parsed.players : [];
  const matches = Array.isArray(parsed.matches) ? parsed.matches : [];
  const basePlayers = players.map((p) => ({
    uid: p.uid ?? p.id,
    name: p.name,
    position: p.position || 'MC',
    age: p.age ?? 24,
    apps: String(Math.max(1, Number.parseInt(String(p.apps ?? '6'), 10) - 4)),
    goals: Math.max(0, (Number(p.goals) || 0) - 1),
    assists: Math.max(0, (Number(p.assists) || 0) - 1),
    avgRating: Math.max(6.4, Number(p.avgRating || 7.0) - 0.15),
    wagePw: Number(p.wagePw) || 85000,
    condition: 94,
    sharpness: 92,
  }));
  const latestPlayers = players.map((p) => ({
    uid: p.uid ?? p.id,
    name: p.name,
    position: p.position || 'MC',
    age: p.age ?? 24,
    apps: String(p.apps ?? '10'),
    goals: Number(p.goals) || 1,
    assists: Number(p.assists) || 1,
    avgRating: Number(p.avgRating || 7.2),
    wagePw: Number(p.wagePw) || 85000,
    condition: 95,
    sharpness: 95,
  }));

  const snapshots = [
    {
      cacheKey: `${cacheKeyPrefix}-sep`,
      saveName: 'Arsenal_2026_09_15.fm',
      inGameDate: '2026-09-15',
      seasonLabel: '2026/27',
      clubName: 'Arsenal',
      capturedAt: '2026-09-15T10:00:00.000Z',
      balance: '£64.0M',
      balanceNum: 64000000,
      monthlyBurnRate: -1200000,
      wagePayrollWeekly: 1480000,
      wageBudgetWeekly: 1750000,
      leaguePosition: 3,
      played: 6,
      won: 4,
      drawn: 1,
      lost: 1,
      points: 13,
      goalsFor: 12,
      goalsAgainst: 5,
      xgFor: 10.8,
      xgAgainst: 4.9,
      tacticName: 'Control Possession 4-3-3',
      tacticFormation: '4-3-3 DM Wide',
      tacticMentality: 'Positive',
      activeInjuriesCount: 2,
      activeSuspensionsCount: 0,
      promisesAtRiskCount: 1,
      managerExpires: '2028-06-30',
      players: basePlayers,
      matches: matches.slice(0, Math.max(1, Math.floor(matches.length / 2))),
    },
    {
      cacheKey: `${cacheKeyPrefix}-nov`,
      saveName: 'Arsenal_2026_11_15.fm',
      inGameDate: '2026-11-15',
      seasonLabel: '2026/27',
      clubName: 'Arsenal',
      capturedAt: '2026-11-15T10:00:00.000Z',
      balance: '£68.5M',
      balanceNum: 68500000,
      monthlyBurnRate: -850000,
      wagePayrollWeekly: 1495000,
      wageBudgetWeekly: 1750000,
      leaguePosition: 1,
      played: 12,
      won: 9,
      drawn: 2,
      lost: 1,
      points: 29,
      goalsFor: 27,
      goalsAgainst: 9,
      xgFor: 24.6,
      xgAgainst: 8.7,
      tacticName: 'Control Possession 4-3-3',
      tacticFormation: '4-3-3 DM Wide',
      tacticMentality: 'Positive',
      activeInjuriesCount: 1,
      activeSuspensionsCount: 0,
      promisesAtRiskCount: 0,
      managerExpires: '2028-06-30',
      players: latestPlayers,
      matches,
    },
  ];

  return Boolean(
    await client.evaluate(`(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)}, ${SAVE_CACHE_DB_VERSION});
        req.onupgradeneeded = ${SAVE_CACHE_ONUPGRADENEEDED_EXPR};
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['parsed_saves', 'snapshot_history'], 'readwrite');
        tx.objectStore('parsed_saves').clear();
        const histStore = tx.objectStore('snapshot_history');
        histStore.clear();
        for (const snap of ${JSON.stringify(snapshots)}) {
          histStore.put(snap, snap.cacheKey);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      db.close();
      return true;
    })()`),
  );
}

export async function clearSaveCacheDb(client) {
  await client
    .evaluate(
      `(async () => {
      try {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open(${JSON.stringify(SAVE_CACHE_DB_NAME)}, ${SAVE_CACHE_DB_VERSION});
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const stores = [...db.objectStoreNames];
        if (stores.length > 0) {
          await new Promise((resolve) => {
            const tx = db.transaction(stores, 'readwrite');
            for (const s of stores) tx.objectStore(s).clear();
            tx.oncomplete = tx.onerror = tx.onabort = () => resolve(true);
          });
        }
        db.close();
      } catch {}
      return true;
    })()`,
    )
    .catch(() => null);
}

export const MENTORING_CARD_SELECTOR = 'section[aria-label="FM27 Mentoring Group Optimiser"]';

export async function openMentoringCard(
  client,
  profileName,
  label = 'MentoringOptimizerCard mounted',
) {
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
      .waitFor(`Boolean(document.querySelector(${JSON.stringify(MENTORING_CARD_SELECTOR)}))`, {
        timeout: 15000,
        interval: 150,
        label,
      })
      .catch(() => false),
  );
  if (!cardMounted) return false;

  if (profileName === 'mobile') {
    await client.evaluate(`(() => {
      const card = document.querySelector(${JSON.stringify(MENTORING_CARD_SELECTOR)});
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

export async function setInputValue(client, selector, value) {
  return Boolean(
    await client.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (!setter) return false;
      el.focus();
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value === ${JSON.stringify(value)};
    })()`),
  );
}
