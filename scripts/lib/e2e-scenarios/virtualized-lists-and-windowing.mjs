/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R944 / R960 / R979):
 *   A. `SaveSnapshotDiffPanel` detail lists across all six detail tabs (`stats`, `risers`,
 *      `fallers`, `contracts`, `arrivals`, `departed` with multiple former-player statuses):
 *      long lists (> 15 items) virtualize (`snapshot-diff-virtual-list`) with height <= 448px
 *      (`min(60dvh, 28rem)`), positive non-clipped row visibility, scroll movement, and
 *      `scrollTop === 0` reset on tab/filter switches; short filtered lists (<= 15 items,
 *      such as individual former-player status chips) render in document flow
 *      (`snapshot-diff-flow-list`) without nested scrollbars.
 *   B. `KnowledgeBaseRolesTab` windowing: initial 20 `kb-role-card` out of 79,
 *      `kb-roles-pagination` expansion (`Show 20 More` -> 40, `Show All (79)` -> 79),
 *      and filter-driven reset on desktop and mobile.
 *   C. `LeagueReportPanel` Bargain Markets windowing: synthetic 32-league
 *      `crossLeagueValueIndex` clone (without mutating `buildBuiltinCampaignSeed()`),
 *      initial cap (25 desktop / 10 mobile), `bargain-markets-pagination` expansion,
 *      and filter-driven reset.
 */

import { withFetchStub } from '../browser.mjs';
import {
  clearSaveCacheDb,
  hasErrorBoundary,
  reloadAndWaitHydrated,
  SAVE_CACHE_DB_NAME,
  SAVE_CACHE_DB_VERSION,
  SAVE_CACHE_ONUPGRADENEEDED_EXPR,
  seedAndReload,
  SEEDED_HYDRATED_EXPR,
  selectSubTabDeterministic,
  selectTabDeterministic,
  setInputValue,
} from './helpers.mjs';

const DETAIL_TAB_MAX_HEIGHT_PX = 448;
const KB_TOTAL_ROLES = 79;
const KB_PAGE_SIZE = 20;
const BARGAIN_TOTAL_LEAGUES = 32;
const BARGAIN_DESKTOP_PAGE_SIZE = 25;
const BARGAIN_MOBILE_PAGE_SIZE = 10;

const POSITIONS = ['GK', 'D (C)', 'D (R)', 'D (L)', 'DM', 'M (C)', 'AM (R)', 'AM (L)', 'ST (C)'];

const FORMER_STATUSES = [
  'at_new_club',
  'at_new_club',
  'at_new_club',
  'at_new_club',
  'at_new_club',
  'at_new_club',
  'on_loan',
  'on_loan',
  'on_loan',
  'on_loan',
  'free_agent',
  'free_agent',
  'free_agent',
  'retired_or_removed',
  'retired_or_removed',
  'retired_or_removed',
];

const FORMER_CLUBS = [
  'Real Sociedad',
  'RB Leipzig',
  'Sporting CP',
  'Atalanta BC',
  'AS Monaco',
  'Ajax Amsterdam',
  'Sevilla FC',
  'FC Porto',
  'Bayer Leverkusen',
  'SL Benfica',
];

const SYNTHETIC_LEAGUE_NATIONS = [
  'England',
  'Netherlands',
  'Portugal',
  'Belgium',
  'Denmark',
  'Norway',
  'Sweden',
  'Croatia',
  'Serbia',
  'Poland',
  'Czechia',
  'Austria',
  'Switzerland',
  'Scotland',
  'Greece',
  'Turkey',
  'Ukraine',
  'Romania',
  'Hungary',
  'Slovakia',
  'Bulgaria',
  'Slovenia',
  'Finland',
  'Iceland',
  'Ireland',
  'Colombia',
  'Uruguay',
  'Chile',
  'Ecuador',
  'Japan',
  'South Korea',
  'Australia',
];

function buildSyntheticTwoSnapshots(seedJson, cacheKeyPrefix = 'r960-vlist-arsenal') {
  const parsed = JSON.parse(seedJson);
  const matches = Array.isArray(parsed.matches) ? parsed.matches : [];

  const prevPlayers = [];
  const currPlayers = [];

  // 16 risers: also have match stat deltas + contract changes (>= 14 in stats, risers, contracts)
  for (let i = 1; i <= 16; i += 1) {
    const uid = 960100 + i;
    const position = POSITIONS[i % POSITIONS.length];
    const name = `Riser Player ${String(i).padStart(2, '0')}`;
    prevPlayers.push({
      uid,
      name,
      position,
      age: 20 + (i % 6),
      ability: 3.0,
      potential: 4.0,
      marketValue: 18_000_000 + i * 500_000,
      wagePw: 55_000 + i * 2_000,
      expires: '2028-06-30',
      apps: '6',
      minutes: 450 + i * 10,
      goals: 1 + (i % 3),
      assists: 1 + (i % 2),
      rating: 6.85,
      condition: 94,
      sharpness: 92,
    });
    currPlayers.push({
      uid,
      name,
      position,
      age: 20 + (i % 6),
      ability: 3.6 + (i % 4) * 0.1,
      potential: 4.3,
      marketValue: 24_000_000 + i * 650_000,
      wagePw: 72_000 + i * 2_500,
      expires: '2030-06-30',
      apps: '14',
      minutes: 1080 + i * 15,
      goals: 4 + (i % 4),
      assists: 3 + (i % 3),
      rating: 7.25 + (i % 3) * 0.05,
      condition: 95,
      sharpness: 96,
    });
  }

  // 16 fallers: ability drops (> 15 virtualization threshold)
  for (let i = 1; i <= 16; i += 1) {
    const uid = 960200 + i;
    const position = POSITIONS[(i + 2) % POSITIONS.length];
    const name = `Faller Veteran ${String(i).padStart(2, '0')}`;
    prevPlayers.push({
      uid,
      name,
      position,
      age: 29 + (i % 5),
      ability: 3.8,
      potential: 3.8,
      marketValue: 16_000_000 + i * 400_000,
      wagePw: 95_000 + i * 1_500,
      expires: '2027-06-30',
      apps: '5',
      minutes: 360,
      goals: 1,
      assists: 0,
      rating: 7.05,
      condition: 90,
      sharpness: 90,
    });
    currPlayers.push({
      uid,
      name,
      position,
      age: 29 + (i % 5),
      ability: 3.2 - (i % 3) * 0.1,
      potential: 3.3,
      marketValue: 11_000_000 + i * 300_000,
      wagePw: 95_000 + i * 1_500,
      expires: '2027-06-30',
      apps: '7',
      minutes: 420,
      goals: 1,
      assists: 0,
      rating: 6.75,
      condition: 88,
      sharpness: 88,
    });
  }

  // 16 arrivals: present only in current snapshot (> 15 virtualization threshold)
  for (let i = 1; i <= 16; i += 1) {
    const uid = 960300 + i;
    const position = POSITIONS[(i + 4) % POSITIONS.length];
    currPlayers.push({
      uid,
      name: `Arrival Prospect ${String(i).padStart(2, '0')}`,
      position,
      age: 17 + (i % 4),
      ability: 2.5 + (i % 3) * 0.2,
      potential: 4.5,
      marketValue: 5_500_000 + i * 350_000,
      wagePw: 18_000 + i * 1_000,
      expires: '2030-06-30',
      apps: '3',
      minutes: 210,
      goals: 1,
      assists: 1,
      rating: 7.0,
      condition: 95,
      sharpness: 93,
    });
  }

  // 16 departed / former players: present only in previous snapshot, tracked in curr.formerPlayers
  const formerPlayers = [];
  for (let i = 1; i <= FORMER_STATUSES.length; i += 1) {
    const uid = 960400 + i;
    const position = POSITIONS[(i + 1) % POSITIONS.length];
    const name = `Departed Graduate ${String(i).padStart(2, '0')}`;
    const status = FORMER_STATUSES[i - 1];
    const club = FORMER_CLUBS[(i - 1) % FORMER_CLUBS.length];
    prevPlayers.push({
      uid,
      name,
      position,
      age: 22 + (i % 8),
      ability: 3.1,
      potential: 3.5,
      marketValue: 12_000_000 + i * 250_000,
      wagePw: 48_000 + i * 1_500,
      expires: '2027-06-30',
      apps: '4',
      minutes: 260,
      goals: 0,
      assists: 1,
      rating: 6.8,
      condition: 92,
      sharpness: 90,
    });
    if (status !== 'retired_or_removed') {
      formerPlayers.push({
        uid,
        name,
        position,
        age: 22 + (i % 8),
        ability: 3.2,
        marketValue: status === 'free_agent' ? 0 : 13_500_000 + i * 250_000,
        wagePw: status === 'free_agent' ? 0 : 52_000 + i * 1_500,
        status,
        currentClub: status === 'free_agent' ? null : club,
        onLoan: status === 'on_loan',
        parentClub: status === 'on_loan' ? 'Arsenal' : null,
        isFreeAgent: status === 'free_agent',
        seasonStats: {
          appearances: 8 + (i % 5),
          starts: 6 + (i % 4),
          subApps: 2,
          minutes: 560 + i * 20,
          goals: i % 4,
          assists: (i + 1) % 3,
          averageRating: 6.9 + (i % 4) * 0.1,
        },
      });
    }
  }

  return [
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
      players: prevPlayers,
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
      players: currPlayers,
      formerPlayers,
      matches,
    },
  ];
}

async function seedSyntheticSnapshotsInIndexedDb(client, snapshots) {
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

function buildLargeBargainMarketsSeed(seedJson) {
  const parsed = JSON.parse(seedJson);
  const leagues = [];
  for (let i = 0; i < BARGAIN_TOTAL_LEAGUES; i += 1) {
    const isManaged = i === 0;
    const nationName = SYNTHETIC_LEAGUE_NATIONS[i % SYNTHETIC_LEAGUE_NATIONS.length];
    const competitionId = isManaged ? 11 : 1000 + i;
    const competitionName = isManaged
      ? 'Premier League'
      : `${nationName} Premier Division ${String(i).padStart(2, '0')}`;
    const ratio = isManaged ? 1.0 : Number((0.26 + i * 0.022).toFixed(3));
    const baseValue = isManaged ? 26_500_000 : Math.round(2_800_000 + i * 520_000);
    const baseWage = isManaged ? 95_000 : Math.round(7_500 + i * 1_650);
    const pricedPlayers = isManaged ? 180 : 60 + (i % 5) * 12;

    leagues.push({
      competitionId,
      competitionName,
      nationName,
      isManagedLeague: isManaged,
      pricedPlayers,
      medianValueRatio: ratio,
      medianTransferValue: baseValue,
      medianWeeklyWage: baseWage,
      byPositionGroup: {
        GK: {
          pricedPlayers: Math.max(10, Math.round(pricedPlayers * 0.14)),
          medianValueRatio: Number((ratio * 0.94).toFixed(3)),
          medianTransferValue: Math.round(baseValue * 0.7),
          medianWeeklyWage: Math.round(baseWage * 0.78),
        },
        DEF: {
          pricedPlayers: Math.max(15, Math.round(pricedPlayers * 0.32)),
          medianValueRatio: Number((ratio * 0.98).toFixed(3)),
          medianTransferValue: Math.round(baseValue * 0.92),
          medianWeeklyWage: Math.round(baseWage * 0.92),
        },
        MID: {
          pricedPlayers: Math.max(15, Math.round(pricedPlayers * 0.3)),
          medianValueRatio: Number((ratio * 1.02).toFixed(3)),
          medianTransferValue: Math.round(baseValue * 1.05),
          medianWeeklyWage: Math.round(baseWage * 1.04),
        },
        FWD: {
          pricedPlayers: Math.max(12, Math.round(pricedPlayers * 0.24)),
          medianValueRatio: Number((ratio * 1.06).toFixed(3)),
          medianTransferValue: Math.round(baseValue * 1.18),
          medianWeeklyWage: Math.round(baseWage * 1.15),
        },
      },
    });
  }

  const crossLeagueValueIndex = {
    minPricedPlayers: 30,
    totalQualifyingLeagues: leagues.length,
    totalPricedPlayers: leagues.reduce((sum, l) => sum + l.pricedPlayers, 0),
    managedCompetitionId: 11,
    leagues,
  };

  if (parsed.hydratedFmSave) {
    parsed.hydratedFmSave.crossLeagueValueIndex = crossLeagueValueIndex;
    if (parsed.hydratedFmSave.decodedPayload) {
      parsed.hydratedFmSave.decodedPayload.crossLeagueValueIndex = crossLeagueValueIndex;
    }
  }
  return JSON.stringify(parsed);
}

async function openKnowledgeBaseRolesTab(client, profileName) {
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
          label: 'mobile More sheet for KnowledgeBasePanel Roles tab',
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

  const rolesTabReady = Boolean(
    await client
      .waitFor(
        `(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog) return false;
          return [...dialog.querySelectorAll('button')].some((b) =>
            /^Roles\\b/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
        })()`,
        { timeout: 12000, interval: 150, label: 'KnowledgeBasePanel Roles tab visible' },
      )
      .catch(() => false),
  );
  if (!rolesTabReady) return false;

  await client.evaluate(`(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const tab = dialog
      ? [...dialog.querySelectorAll('button')].find((b) =>
          /^Roles\\b/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        )
      : null;
    if (tab) tab.click();
  })()`);

  return Boolean(
    await client
      .waitFor(
        `document.querySelectorAll('[role="dialog"] [data-testid="kb-role-card"]').length > 0`,
        { timeout: 12000, interval: 150, label: 'KnowledgeBaseRolesTab role cards mounted' },
      )
      .catch(() => false),
  );
}

async function inspectVirtualListState(client) {
  return client.evaluate(`(() => {
    const list = document.querySelector('[data-testid="snapshot-diff-virtual-list"]');
    if (!list) return null;
    const listRect = list.getBoundingClientRect();
    const inner = list.firstElementChild;
    const rowNodes = inner ? [...inner.children] : [...list.children];
    const visibleRows = [];
    for (const row of rowNodes) {
      const r = row.getBoundingClientRect();
      if (r.height <= 0) continue;
      const overlapTop = Math.max(r.top, listRect.top);
      const overlapBottom = Math.min(r.bottom, listRect.bottom);
      const visibleHeight = overlapBottom - overlapTop;
      if (visibleHeight > 0) {
        visibleRows.push({
          height: Math.round(r.height),
          visibleHeight: Math.round(visibleHeight),
          text: (row.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
        });
      }
    }
    return {
      height: Math.round(listRect.height),
      scrollTop: Math.round(list.scrollTop),
      scrollHeight: Math.round(list.scrollHeight),
      clientHeight: Math.round(list.clientHeight),
      rowCount: rowNodes.length,
      visibleRowCount: visibleRows.length,
      allVisibleRowsPositive:
        visibleRows.length > 0 && visibleRows.every((r) => r.height > 0 && r.visibleHeight > 0),
      firstVisibleText: visibleRows[0]?.text || '',
    };
  })()`);
}

async function scrollVirtualList(client, targetScrollTop = 360) {
  await client
    .waitFor(
      `(() => {
        const list = document.querySelector('[data-testid="snapshot-diff-virtual-list"]');
        if (!list) return false;
        if (list.scrollHeight <= list.clientHeight) return false;
        if (list.scrollTop > 0) return true;
        list.scrollTop = ${targetScrollTop};
        list.dispatchEvent(new Event('scroll'));
        return false;
      })()`,
      { timeout: 6000, interval: 100, label: 'snapshot-diff-virtual-list scrolled' },
    )
    .catch(() => false);
  await client
    .evaluate(
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
    )
    .catch(() => null);
  return inspectVirtualListState(client);
}

export async function runVirtualizedListsAndWindowingScenario({
  client,
  profile,
  args,
  seedJson,
  check,
}) {
  try {
    // -------------------------------------------------------------------------
    // Part A: SaveSnapshotDiffPanel virtualized detail tabs (all 6 tabs)
    // -------------------------------------------------------------------------
    const syntheticSnapshots = buildSyntheticTwoSnapshots(seedJson, `r960-vlist-${profile.name}`);
    const snapshotsSeeded = await seedSyntheticSnapshotsInIndexedDb(client, syntheticSnapshots);
    await reloadAndWaitHydrated(
      client,
      'hydration after seeding R944 synthetic 2-snapshot IndexedDB fixture',
    );

    const tabSpecs = [
      { id: 'stats', pattern: '^Match Stat Deltas\\s*\\(' },
      { id: 'risers', pattern: '^Star Risers\\s*\\(' },
      { id: 'fallers', pattern: '^Star Fallers\\s*\\(' },
      { id: 'contracts', pattern: '^Contracts\\s*\\(' },
      { id: 'arrivals', pattern: '^Arrivals\\s*\\(' },
      { id: 'departed', pattern: '^Former Players\\s*\\(' },
    ];

    const tabResults = [];
    let formerFilterResetOk = false;
    let formerFilterDetail = '';

    await withFetchStub(
      client,
      {
        urlPattern: '*api/fm27/journey-report*',
        onRequest: async (_params, controls) => {
          await controls.fulfillJson({ briefing: { headline: 'R960 stubbed journey' } }, 200);
        },
      },
      async () => {
        const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
        if (profile.name === 'desktop') {
          const onHub = await selectTabDeterministic(client, 'Hub');
          if (onHub) {
            await selectSubTabDeterministic(client, 'Journey', 'Hub Journey');
          }
        } else {
          await client.navigate(journeyUrl, 0);
        }

        const diffReady = Boolean(
          await client
            .waitFor(
              `(() => {
                const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
                return /Match Stat Deltas\\s*\\(\\d+\\)/i.test(text) && /Former Players\\s*\\(\\d+\\)/i.test(text);
              })()`,
              {
                timeout: 15000,
                interval: 150,
                label: 'SaveSnapshotDiffPanel 6 detail tabs mounted',
              },
            )
            .catch(() => false),
        );

        if (diffReady) {
          for (let i = 0; i < tabSpecs.length; i += 1) {
            const spec = tabSpecs[i];
            const clicked = Boolean(
              await client.evaluate(`(() => {
                const re = new RegExp(${JSON.stringify(spec.pattern)}, 'i');
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) =>
                    b.getClientRects().length > 0 &&
                    re.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                if (!btn) return false;
                btn.scrollIntoView({ block: 'center' });
                btn.click();
                return true;
              })()`),
            );

            const mounted =
              clicked &&
              Boolean(
                await client
                  .waitFor(
                    `Boolean(document.querySelector('[data-testid="snapshot-diff-virtual-list"]'))`,
                    {
                      timeout: 8000,
                      interval: 100,
                      label: `snapshot-diff-virtual-list mounted for ${spec.id}`,
                    },
                  )
                  .catch(() => false),
              );

            await client
              .evaluate(
                `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
              )
              .catch(() => null);

            const initial = mounted ? await inspectVirtualListState(client) : null;
            const scrolled = initial ? await scrollVirtualList(client, 360) : null;

            const heightBounded = Boolean(
              initial && initial.height > 0 && initial.height <= DETAIL_TAB_MAX_HEIGHT_PX + 2,
            );
            const resetTopOk = Boolean(initial && initial.scrollTop === 0);
            const visibleOk = Boolean(initial && initial.allVisibleRowsPositive);
            const scrolledOk = Boolean(
              scrolled &&
              scrolled.scrollTop > 0 &&
              scrolled.allVisibleRowsPositive &&
              (scrolled.firstVisibleText !== initial.firstVisibleText ||
                scrolled.scrollHeight > scrolled.clientHeight),
            );

            tabResults.push({
              id: spec.id,
              ok: Boolean(
                clicked && mounted && heightBounded && resetTopOk && visibleOk && scrolledOk,
              ),
              detail: `h=${initial?.height ?? 'n/a'},top=${initial?.scrollTop ?? 'n/a'},vis=${initial?.visibleRowCount ?? 0},scrolledTop=${scrolled?.scrollTop ?? 'n/a'}`,
            });
          }

          // Former Players filter switches: <=15 filtered chips render as document-flow lists
          // (`snapshot-diff-flow-list`), and returning to All (16) re-mounts `snapshot-diff-virtual-list`
          // at `scrollTop === 0`.
          const inspectFlowListState = async () =>
            client.evaluate(`(() => {
              const flow = document.querySelector('[data-testid="snapshot-diff-flow-list"]');
              const vlist = document.querySelector('[data-testid="snapshot-diff-virtual-list"]');
              if (!flow) return null;
              const rows = [...flow.children].filter((el) => el.getBoundingClientRect().height > 0);
              return {
                hasVlist: Boolean(vlist),
                rowCount: rows.length,
                allVisibleRowsPositive: rows.length > 0,
              };
            })()`);

          const clickFormerChip = async (chipPattern, expectVirtualized = false) => {
            const clickedChip = Boolean(
              await client.evaluate(`(() => {
                const re = new RegExp(${JSON.stringify(chipPattern)}, 'i');
                const btn = [...document.querySelectorAll('main button')].find(
                  (b) =>
                    b.getClientRects().length > 0 &&
                    re.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                );
                if (!btn) return false;
                btn.click();
                return true;
              })()`),
            );
            if (!clickedChip) return null;
            await client
              .evaluate(
                `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`,
              )
              .catch(() => null);
            return expectVirtualized ? inspectVirtualListState(client) : inspectFlowListState();
          };

          const afterAtNewClub = await clickFormerChip('^At New Club\\s*\\(', false);
          const afterOnLoan = await clickFormerChip('^On Loan\\s*\\(', false);
          const afterFreeAgent = await clickFormerChip('^Free Agent\\s*\\(', false);
          const afterAll = await clickFormerChip('^All\\s*\\(', true);

          formerFilterResetOk = Boolean(
            afterAtNewClub &&
            !afterAtNewClub.hasVlist &&
            afterAtNewClub.allVisibleRowsPositive &&
            afterOnLoan &&
            !afterOnLoan.hasVlist &&
            afterOnLoan.allVisibleRowsPositive &&
            afterFreeAgent &&
            !afterFreeAgent.hasVlist &&
            afterFreeAgent.allVisibleRowsPositive &&
            afterAll &&
            afterAll.scrollTop === 0 &&
            afterAll.allVisibleRowsPositive,
          );
          formerFilterDetail = `atNewClubRows=${afterAtNewClub?.rowCount ?? 'n/a'},onLoanRows=${afterOnLoan?.rowCount ?? 'n/a'},freeRows=${afterFreeAgent?.rowCount ?? 'n/a'},allTop=${afterAll?.scrollTop ?? 'n/a'}`;
        }
      },
    );

    const diffBoundary = await hasErrorBoundary(client);
    check(
      'R944/R979 SaveSnapshotDiffPanel virtualizes >15 rows (<=448px), renders <=15 filtered lists in flow, and resets scrollTop on tab/filter switches',
      Boolean(
        snapshotsSeeded &&
        tabResults.length === tabSpecs.length &&
        tabResults.every((r) => r.ok) &&
        formerFilterResetOk &&
        !diffBoundary,
      ),
      diffBoundary
        ? 'AppErrorBoundary rendered'
        : `${tabResults.map((r) => `${r.id}:${r.ok}(${r.detail})`).join(', ')}; formerFilters=${formerFilterResetOk}(${formerFilterDetail})`,
    );

    // -------------------------------------------------------------------------
    // Part B: KnowledgeBaseRolesTab windowing (20 -> 40 -> 79 + filter reset)
    // -------------------------------------------------------------------------
    const kbOpened = await openKnowledgeBaseRolesTab(client, profile.name);
    let kbInitialCount = 0;
    let kbHasPagination = false;
    let kbAfterShowMore = 0;
    let kbAfterShowAll = 0;
    let kbPaginationHiddenAfterAll = false;
    let kbAfterPhaseFilter = 0;
    let kbPaginationRestoredAfterPhase = false;
    let kbAfterSearchCount = 0;

    if (kbOpened) {
      const readKbState = async () =>
        client.evaluate(`(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog) return { cards: 0, hasPagination: false, paginationText: '' };
          const cards = dialog.querySelectorAll('[data-testid="kb-role-card"]').length;
          const pag = dialog.querySelector('[data-testid="kb-roles-pagination"]');
          return {
            cards,
            hasPagination: Boolean(pag && pag.getClientRects().length > 0),
            paginationText: (pag?.innerText || '').replace(/\\s+/g, ' ').trim(),
          };
        })()`);

      const initialKb = await readKbState();
      kbInitialCount = initialKb.cards;
      kbHasPagination = initialKb.hasPagination;

      // Click "Show 20 More" / "Show 20 more"
      await client.evaluate(`(() => {
        const pag = document.querySelector('[role="dialog"] [data-testid="kb-roles-pagination"]');
        const btn = pag
          ? [...pag.querySelectorAll('button')].find((b) =>
              /^Show\\s+20\\s+more$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            )
          : null;
        if (btn) btn.click();
      })()`);
      await client
        .waitFor(
          `document.querySelectorAll('[role="dialog"] [data-testid="kb-role-card"]').length === ${KB_PAGE_SIZE * 2}`,
          { timeout: 6000, interval: 100, label: 'KB roles expanded to 40' },
        )
        .catch(() => false);
      kbAfterShowMore = (await readKbState()).cards;

      // Click "Show All (79)" / "Show all (79)"
      await client.evaluate(`(() => {
        const pag = document.querySelector('[role="dialog"] [data-testid="kb-roles-pagination"]');
        const btn = pag
          ? [...pag.querySelectorAll('button')].find((b) =>
              /^Show\\s+all\\s*\\(\\d+\\)$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            )
          : null;
        if (btn) btn.click();
      })()`);
      await client
        .waitFor(
          `document.querySelectorAll('[role="dialog"] [data-testid="kb-role-card"]').length === ${KB_TOTAL_ROLES}`,
          { timeout: 8000, interval: 100, label: 'KB roles expanded to 79' },
        )
        .catch(() => false);
      const allKb = await readKbState();
      kbAfterShowAll = allKb.cards;
      kbPaginationHiddenAfterAll = !allKb.hasPagination;

      // Click "In-Possession (40)" phase filter and assert reset back to 20
      await client.evaluate(`(() => {
        const dialog = document.querySelector('[role="dialog"]');
        const btn = dialog
          ? [...dialog.querySelectorAll('button')].find((b) =>
              /^In-Possession\\s*\\(/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            )
          : null;
        if (btn) btn.click();
      })()`);
      await client
        .waitFor(
          `document.querySelectorAll('[role="dialog"] [data-testid="kb-role-card"]').length === ${KB_PAGE_SIZE}`,
          { timeout: 6000, interval: 100, label: 'KB roles reset to 20 on phase filter' },
        )
        .catch(() => false);
      const phaseKb = await readKbState();
      kbAfterPhaseFilter = phaseKb.cards;
      kbPaginationRestoredAfterPhase = phaseKb.hasPagination;

      // Apply search filter inside Roles tab
      await setInputValue(
        client,
        '[role="dialog"] input[type="search"], [role="dialog"] input[type="text"]',
        'Striker',
      );
      await client
        .waitFor(
          `(() => {
            const count = document.querySelectorAll('[role="dialog"] [data-testid="kb-role-card"]').length;
            return count > 0 && count < ${KB_PAGE_SIZE};
          })()`,
          { timeout: 6000, interval: 100, label: 'KB roles narrowed by search filter' },
        )
        .catch(() => false);
      kbAfterSearchCount = (await readKbState()).cards;

      await client.pressEscape();
      await client
        .waitFor(`!document.querySelector('[role="dialog"]')`, {
          timeout: 6000,
          interval: 100,
          label: 'KnowledgeBasePanel modal closed',
        })
        .catch(() => false);
    }

    const kbBoundary = await hasErrorBoundary(client);
    check(
      'R944 KnowledgeBaseRolesTab caps initial cards at 20/79, expands via kb-roles-pagination, and resets on filter changes',
      Boolean(
        kbOpened &&
        kbInitialCount === KB_PAGE_SIZE &&
        kbHasPagination &&
        kbAfterShowMore === KB_PAGE_SIZE * 2 &&
        kbAfterShowAll === KB_TOTAL_ROLES &&
        kbPaginationHiddenAfterAll &&
        kbAfterPhaseFilter === KB_PAGE_SIZE &&
        kbPaginationRestoredAfterPhase &&
        kbAfterSearchCount > 0 &&
        kbAfterSearchCount < KB_PAGE_SIZE &&
        !kbBoundary,
      ),
      kbBoundary
        ? 'AppErrorBoundary rendered'
        : `opened=${kbOpened}, init=${kbInitialCount}, pag=${kbHasPagination}, more=${kbAfterShowMore}, all=${kbAfterShowAll}, hiddenAfterAll=${kbPaginationHiddenAfterAll}, phaseReset=${kbAfterPhaseFilter}/${kbPaginationRestoredAfterPhase}, search=${kbAfterSearchCount}`,
    );

    // -------------------------------------------------------------------------
    // Part C: LeagueReportPanel Bargain Markets windowing (32 leagues)
    // -------------------------------------------------------------------------
    const expectedPageSize =
      profile.name === 'mobile' ? BARGAIN_MOBILE_PAGE_SIZE : BARGAIN_DESKTOP_PAGE_SIZE;
    const largeBargainSeed = buildLargeBargainMarketsSeed(seedJson);
    await seedAndReload(client, largeBargainSeed, 'synthetic 32-league Bargain Markets seed');

    const leagueUrl = new URL('?tab=sync&panel=league', args.url).toString();
    await client.navigate(leagueUrl, 0);

    const leagueReady = Boolean(
      await client
        .waitFor(
          `(() => {
            if (!Boolean(${SEEDED_HYDRATED_EXPR})) return false;
            const group = document.querySelector('[role="group"][aria-label="Standings table view mode"]');
            return Boolean(group && group.getClientRects().length > 0);
          })()`,
          { timeout: 15000, interval: 200, label: 'LeagueReportPanel ready for Bargain Markets' },
        )
        .catch(() => false),
    );

    let bargainOpened = false;
    let bargainInitialRows = 0;
    let bargainHasPagination = false;
    let bargainExpandedStepOk = false;
    let bargainAllRows = 0;
    let bargainPaginationHiddenAfterAll = false;
    let bargainFilterResetRows = 0;
    let bargainPaginationRestoredAfterFilter = false;

    if (leagueReady) {
      await client.evaluate(`(() => {
        const group = document.querySelector('[role="group"][aria-label="Standings table view mode"]');
        const btn = group
          ? [...group.querySelectorAll('button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                (b.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase() === 'bargain markets',
            )
          : null;
        if (btn) btn.click();
      })()`);

      bargainOpened = Boolean(
        await client
          .waitFor(
            `Boolean(document.querySelector('[data-testid="bargain-markets-table"] tbody tr')) && Boolean(document.querySelector('[data-testid="bargain-markets-pagination"]'))`,
            { timeout: 12000, interval: 150, label: 'Bargain Markets table & pagination mounted' },
          )
          .catch(() => false),
      );

      const readBargainState = async () =>
        client.evaluate(`(() => {
          const rows = document.querySelectorAll('[data-testid="bargain-markets-table"] tbody tr').length;
          const pag = document.querySelector('[data-testid="bargain-markets-pagination"]');
          return {
            rows,
            hasPagination: Boolean(pag && pag.getClientRects().length > 0),
          };
        })()`);

      if (bargainOpened) {
        const initialBargain = await readBargainState();
        bargainInitialRows = initialBargain.rows;
        bargainHasPagination = initialBargain.hasPagination;

        const expectedAfterMore = Math.min(expectedPageSize * 2, BARGAIN_TOTAL_LEAGUES);
        await client.evaluate(`(() => {
          const pag = document.querySelector('[data-testid="bargain-markets-pagination"]');
          const btn = pag
            ? [...pag.querySelectorAll('button')].find((b) =>
                /^Show\\s+\\d+\\s+more$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
              )
            : null;
          if (btn) btn.click();
        })()`);
        await client
          .waitFor(
            `document.querySelectorAll('[data-testid="bargain-markets-table"] tbody tr').length === ${expectedAfterMore}`,
            {
              timeout: 6000,
              interval: 100,
              label: `Bargain Markets expanded to ${expectedAfterMore}`,
            },
          )
          .catch(() => false);
        const afterMore = await readBargainState();
        bargainExpandedStepOk = afterMore.rows === expectedAfterMore;

        if (afterMore.rows < BARGAIN_TOTAL_LEAGUES) {
          await client.evaluate(`(() => {
            const pag = document.querySelector('[data-testid="bargain-markets-pagination"]');
            const btn = pag
              ? [...pag.querySelectorAll('button')].find((b) =>
                  /^Show\\s+all\\s*\\(\\d+\\)$/i.test(
                    (b.textContent || '').replace(/\\s+/g, ' ').trim(),
                  ),
                )
              : null;
            if (btn) btn.click();
          })()`);
          await client
            .waitFor(
              `document.querySelectorAll('[data-testid="bargain-markets-table"] tbody tr').length === ${BARGAIN_TOTAL_LEAGUES}`,
              { timeout: 6000, interval: 100, label: 'Bargain Markets expanded to 32' },
            )
            .catch(() => false);
        }

        const afterAll = await readBargainState();
        bargainAllRows = afterAll.rows;
        bargainPaginationHiddenAfterAll = !afterAll.hasPagination;

        // Switch position filter to MID and assert visible window resets to expectedPageSize
        await client.evaluate(`(() => {
          const group = document.querySelector('[role="group"][aria-label="Bargain Markets position filter"]');
          const btn = group
            ? [...group.querySelectorAll('button')].find(
                (b) => (b.textContent || '').replace(/\\s+/g, ' ').trim().toUpperCase() === 'MID',
              )
            : null;
          if (btn) btn.click();
        })()`);
        await client
          .waitFor(
            `document.querySelectorAll('[data-testid="bargain-markets-table"] tbody tr').length === ${expectedPageSize}`,
            { timeout: 6000, interval: 100, label: 'Bargain Markets reset on MID filter' },
          )
          .catch(() => false);
        const afterFilter = await readBargainState();
        bargainFilterResetRows = afterFilter.rows;
        bargainPaginationRestoredAfterFilter = afterFilter.hasPagination;
      }
    }

    const bargainBoundary = await hasErrorBoundary(client);
    check(
      `R944 LeagueReportPanel Bargain Markets caps rows at ${expectedPageSize}/32 (${profile.name}), expands via bargain-markets-pagination, and resets on filter change`,
      Boolean(
        leagueReady &&
        bargainOpened &&
        bargainInitialRows === expectedPageSize &&
        bargainHasPagination &&
        bargainExpandedStepOk &&
        bargainAllRows === BARGAIN_TOTAL_LEAGUES &&
        bargainPaginationHiddenAfterAll &&
        bargainFilterResetRows === expectedPageSize &&
        bargainPaginationRestoredAfterFilter &&
        !bargainBoundary,
      ),
      bargainBoundary
        ? 'AppErrorBoundary rendered'
        : `ready=${leagueReady}, opened=${bargainOpened}, init=${bargainInitialRows}, pag=${bargainHasPagination}, moreOk=${bargainExpandedStepOk}, all=${bargainAllRows}, hiddenAfterAll=${bargainPaginationHiddenAfterAll}, filterReset=${bargainFilterResetRows}/${bargainPaginationRestoredAfterFilter}`,
    );
  } finally {
    await clearSaveCacheDb(client);
    await client.navigate(args.url, 0).catch(() => null);
    await seedAndReload(
      client,
      seedJson,
      're-seed baseline Arsenal after Virtualized Lists & Windowing scenario',
    );
  }
}
