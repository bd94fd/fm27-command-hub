/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Virtualized Shortlist (>30 targets triggering
 * `WindowVirtualizer` after `Show All`), scroll-driven DOM recycling,
 * desktop `ShortlistDesktopRationale` `More`/`Less` toggle via shared
 * `ResizeObserver`, and sticky `BulkSelectionBar` + `SelectionCompareDock`
 * visibility without mutating `buildBuiltinCampaignSeed()` (R673, R726).
 */

import {
  hasErrorBoundary,
  seedAndReload,
  selectSubTabDeterministic,
  selectTabDeterministic,
} from './helpers.mjs';

const TARGET_COUNT = 40;
const VIRTUALIZE_THRESHOLD = 30;

const POSITIONS = [
  'ST (C)',
  'DM',
  'M (C)',
  'AM (R)',
  'AM (L)',
  'D (C)',
  'D (R)',
  'D (L)',
  'AM (C)',
  'WB (R)',
];

const CLUBS = [
  'RB Leipzig',
  'Real Sociedad',
  'Sporting CP',
  'SL Benfica',
  'Bayer Leverkusen',
  'AS Monaco',
  'Atalanta BC',
  'Ajax Amsterdam',
  'FC Porto',
  'PSV Eindhoven',
];

const NATIONS = [
  'England',
  'Spain',
  'France',
  'Portugal',
  'Germany',
  'Netherlands',
  'Italy',
  'Belgium',
  'Croatia',
  'Denmark',
];

const PERSONALITIES = [
  'Model Citizen',
  'Model Professional',
  'Resolute',
  'Driven',
  'Ambitious',
  'Professional',
];

function buildLargeShortlistSeed(seedJson) {
  const parsed = JSON.parse(seedJson);
  const templateAttrs = parsed.shortlistTargets?.[0]?.attributes ?? {
    corners: 13,
    crossing: 14,
    dribbling: 15,
    finishing: 15,
    firstTouch: 15,
    freeKickTaking: 12,
    heading: 14,
    longShots: 14,
    longThrows: 10,
    marking: 14,
    passing: 15,
    penaltyTaking: 13,
    tackling: 14,
    technique: 15,
    aggression: 14,
    anticipation: 15,
    bravery: 14,
    composure: 15,
    concentration: 15,
    decisions: 15,
    determination: 16,
    flair: 14,
    leadership: 14,
    offTheBall: 15,
    positioning: 14,
    teamwork: 15,
    vision: 15,
    workRate: 15,
    acceleration: 15,
    agility: 15,
    balance: 15,
    jumpingReach: 14,
    naturalFitness: 15,
    pace: 15,
    stamina: 16,
    strength: 15,
  };

  const targets = [];
  for (let i = 1; i <= TARGET_COUNT; i += 1) {
    const idx = i - 1;
    const position = POSITIONS[idx % POSITIONS.length];
    const club = CLUBS[idx % CLUBS.length];
    const nationality = NATIONS[idx % NATIONS.length];
    const personality = PERSONALITIES[idx % PERSONALITIES.length];
    const age = 20 + (idx % 8);
    const fee = 14_000_000 + (idx % 10) * 4_500_000;
    const wage = 55_000 + (idx % 8) * 12_000;
    const uid = 910_000 + i;
    const padded = String(i).padStart(2, '0');
    targets.push({
      id: `v-t-${padded}`,
      uid,
      name: `Scout Target ${padded}`,
      age,
      birthDate: `${2026 - age}-04-15`,
      nationality,
      secondNationality: null,
      personality,
      primaryPosition: position,
      currentClub: club,
      shortlistOrigin: 'in_game_shortlist',
      askingPrice: fee,
      transferValue: fee,
      estimatedWagePw: wage,
      currentWagePw: Math.round(wage * 0.8),
      demandedWageEur: wage,
      isFreeAgent: false,
      contractExpiryMonths: 14 + (idx % 24),
      expires: '2029-06-30',
      contractExpires: '2029-06-30',
      ability: 3.5 + (idx % 3) * 0.5,
      potential: 4.5 + (idx % 2) * 0.5,
      attributes: {
        ...templateAttrs,
        pace: 14 + (idx % 5),
        acceleration: 14 + ((idx + 1) % 5),
        passing: 14 + ((idx + 2) % 5),
        finishing: 13 + ((idx + 3) % 5),
        tackling: 13 + ((idx + 1) % 5),
        decisions: 14 + ((idx + 2) % 4),
        determination: 15 + (idx % 4),
      },
    });
  }

  parsed.shortlistTargets = targets;
  parsed.recruitmentTargets = targets;
  // R820: Full-width desktop Shortlist cards (~661px at 1440px viewport) fit ~215 chars in 2 lines.
  // Extend the synthetic LB incumbent name so top-sorted direct_xi_upgrade cards wrap to 3 lines
  // and exercise ShortlistDesktopRationale's More/Less ResizeObserver toggle.
  if (Array.isArray(parsed.players)) {
    parsed.players = parsed.players.map((p) =>
      p?.name === 'Myles Lewis-Skelly'
        ? { ...p, name: 'Myles Anthony Lewis-Skelly (First-Team LB)' }
        : p,
    );
  }
  if (parsed.hydratedFmSave) {
    parsed.hydratedFmSave.shortlistTargets = targets;
    parsed.hydratedFmSave.recruitmentTargets = targets;
  }
  return JSON.stringify(parsed);
}

const READ_VISIBLE_CARDS_EXPR = `(() => {
  const articles = [...document.querySelectorAll('main article')].filter(
    (el) => el.getClientRects().length > 0 && /Scout Target \\d+/.test(el.innerText || ''),
  );
  const names = articles
    .map((el) => {
      const m = (el.innerText || '').match(/Scout Target \\d+/);
      return m ? m[0] : '';
    })
    .filter(Boolean);
  return { count: articles.length, names };
})()`;

export async function runVirtualizedShortlistScenario({ client, profile, seedJson, check }) {
  const largeSeedJson = buildLargeShortlistSeed(seedJson);
  try {
    await seedAndReload(
      client,
      largeSeedJson,
      '40-target Arsenal seed before Virtualized Shortlist scenario',
    );

    const onTransfers = await selectTabDeterministic(client, 'Transfers');
    const onShortlist =
      onTransfers && (await selectSubTabDeterministic(client, '^Shortlist', 'Transfers Shortlist'));

    let initialWindowedOk = false;
    let showAllClicked = false;
    let virtualizedMounted = false;
    let recycledOnScroll = false;
    let rationaleToggleOk = profile.name !== 'desktop';
    let stickyDockOk = false;
    let stickyDiag = '';

    if (onShortlist) {
      // 1. Confirm initial progressive window renders <= threshold cards and shows "Show All (40)".
      initialWindowedOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const info = ${READ_VISIBLE_CARDS_EXPR};
              const showAll = [...document.querySelectorAll('main button')].find(
                (b) =>
                  b.getClientRects().length > 0 &&
                  /^Show All \\(${TARGET_COUNT}\\)$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
              );
              return info.count > 0 && info.count <= ${VIRTUALIZE_THRESHOLD} && Boolean(showAll);
            })()`,
            {
              timeout: 15000,
              interval: 150,
              label: 'Initial windowed shortlist with Show All (40)',
            },
          )
          .catch(() => false),
      );

      // 2. Click "Show All (40)" to cross SHORTLIST_VIRTUALIZE_THRESHOLD (30) and mount WindowVirtualizer.
      if (initialWindowedOk) {
        showAllClicked = Boolean(
          await client.evaluate(`(() => {
            const btn = [...document.querySelectorAll('main button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                /^Show All \\(${TARGET_COUNT}\\)$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`),
        );

        virtualizedMounted =
          showAllClicked &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const showAllStillPresent = [...document.querySelectorAll('main button')].some(
                    (b) => /^Show All \\(/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                  );
                  if (showAllStillPresent) return false;
                  const info = ${READ_VISIBLE_CARDS_EXPR};
                  return (
                    info.count > 0 &&
                    info.count < ${TARGET_COUNT} &&
                    document.documentElement.scrollHeight > window.innerHeight * 2
                  );
                })()`,
                {
                  timeout: 15000,
                  interval: 150,
                  label: 'WindowVirtualizer mounts with bounded DOM node count',
                },
              )
              .catch(() => false),
          );
      }

      // 3. Scroll down to verify WindowVirtualizer DOM recycling swaps mounted cards.
      if (virtualizedMounted) {
        const topSnapshot = await client.evaluate(READ_VISIBLE_CARDS_EXPR);
        const topNames = Array.isArray(topSnapshot?.names) ? topSnapshot.names : [];

        await client.evaluate(`(() => {
          const targetY = Math.round(document.documentElement.scrollHeight * 0.72);
          window.scrollTo(0, targetY);
          window.dispatchEvent(new Event('scroll'));
          return targetY;
        })()`);

        recycledOnScroll = Boolean(
          await client
            .waitFor(
              `(() => {
                const topSet = new Set(${JSON.stringify(topNames)});
                const info = ${READ_VISIBLE_CARDS_EXPR};
                if (info.count === 0 || info.count >= ${TARGET_COUNT}) return false;
                const hasNewTarget = info.names.some((name) => !topSet.has(name));
                const recycledEarlyTarget = [...topSet].some((name) => !info.names.includes(name));
                return hasNewTarget && recycledEarlyTarget;
              })()`,
              {
                timeout: 12000,
                interval: 150,
                label: 'WindowVirtualizer recycles DOM cards on scroll',
              },
            )
            .catch(() => false),
        );

        // Scroll back to top before rationale and sticky dock checks.
        await client.evaluate(`(() => {
          window.scrollTo(0, 0);
          window.dispatchEvent(new Event('scroll'));
          return true;
        })()`);
        await client
          .waitFor(
            `(() => {
              const info = ${READ_VISIBLE_CARDS_EXPR};
              return info.count > 0;
            })()`,
            {
              timeout: 10000,
              interval: 150,
              label: 'Virtualized cards visible after scroll to top',
            },
          )
          .catch(() => false);
      }

      // 4. Desktop-only: toggle More/Less on ShortlistDesktopRationale (shared ResizeObserver).
      if (virtualizedMounted && profile.name === 'desktop') {
        const moreReady = Boolean(
          await client
            .waitFor(
              `Boolean(document.querySelector('main button[aria-label^="More scouting rationale for "]'))`,
              {
                timeout: 10000,
                interval: 150,
                label: 'Desktop rationale More disclosure button',
              },
            )
            .catch(() => false),
        );

        if (moreReady) {
          const targetAria = await client.evaluate(`(() => {
            const btn = document.querySelector('main button[aria-label^="More scouting rationale for "]');
            if (!btn) return '';
            const label = btn.getAttribute('aria-label') || '';
            btn.click();
            return label;
          })()`);

          const lessAria = targetAria.replace(/^More /, 'Less ');
          const expandedOk =
            Boolean(targetAria) &&
            Boolean(
              await client
                .waitFor(
                  `(() => {
                    const btn = document.querySelector('main button[aria-label=' + ${JSON.stringify(JSON.stringify(lessAria))} + ']');
                    return Boolean(btn && btn.getAttribute('aria-expanded') === 'true');
                  })()`,
                  { timeout: 8000, interval: 100, label: 'Desktop rationale expanded to Less' },
                )
                .catch(() => false),
            );

          if (expandedOk) {
            await client.evaluate(`(() => {
              const btn = document.querySelector('main button[aria-label=' + ${JSON.stringify(JSON.stringify(lessAria))} + ']');
              if (btn) btn.click();
            })()`);
            rationaleToggleOk = Boolean(
              await client
                .waitFor(
                  `(() => {
                    const btn = document.querySelector('main button[aria-label=' + ${JSON.stringify(JSON.stringify(targetAria))} + ']');
                    return Boolean(btn && btn.getAttribute('aria-expanded') === 'false');
                  })()`,
                  {
                    timeout: 8000,
                    interval: 100,
                    label: 'Desktop rationale collapsed back to More',
                  },
                )
                .catch(() => false),
            );
          }
        }
      }

      // 5. Select 2 cards, verify sticky BulkSelectionBar & Compare Dock visibility.
      if (virtualizedMounted) {
        await client.evaluate(`(() => {
          const firstArticle = document.querySelector('main article');
          if (firstArticle) firstArticle.scrollIntoView({ block: 'start' });
          window.dispatchEvent(new Event('scroll'));
        })()`);
        await client
          .waitFor(
            `document.querySelectorAll('main input[type="checkbox"][aria-label^="Select "]').length >= 2`,
            {
              timeout: 10000,
              interval: 150,
              label: 'At least 2 shortlist selection checkboxes mounted',
            },
          )
          .catch(() => false);

        const selectedTwo = Boolean(
          await client.evaluate(`(() => {
            const boxes = [...document.querySelectorAll('main input[type="checkbox"][aria-label^="Select "]')].filter(
              (el) => el.getClientRects().length > 0 && !el.checked,
            );
            if (boxes.length < 2) return false;
            boxes[0].click();
            boxes[1].click();
            return true;
          })()`),
        );

        const bulkBarVisible =
          selectedTwo &&
          Boolean(
            await client
              .waitFor(
                `(() => {
                  const bar = document.querySelector('[role="region"][aria-label="Bulk selection actions"]');
                  if (!bar) return false;
                  const rect = bar.getBoundingClientRect();
                  return rect.width > 0 && rect.height > 0 && rect.bottom <= window.innerHeight + 2;
                })()`,
                { timeout: 10000, interval: 150, label: 'Sticky BulkSelectionBar visible' },
              )
              .catch(() => false),
          );

        let clickedAddCompare = false;
        if (bulkBarVisible) {
          clickedAddCompare = Boolean(
            await client.evaluate(`(() => {
              const bar = document.querySelector('[role="region"][aria-label="Bulk selection actions"]');
              if (!bar) return false;
              const btn = [...bar.querySelectorAll('button')].find(
                (b) =>
                  b.getClientRects().length > 0 &&
                  /\\+\\s*Compare/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
              );
              if (!btn) return false;
              btn.click();
              return true;
            })()`),
          );

          stickyDockOk =
            clickedAddCompare &&
            Boolean(
              await client
                .waitFor(
                  `(() => {
                    const bar = document.querySelector('[role="region"][aria-label="Bulk selection actions"]');
                    const compareBtn = [...document.querySelectorAll('button')].find(
                      (b) =>
                        b.getClientRects().length > 0 &&
                        /^Compare \\(\\d+\\)$/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
                    );
                    if (!bar || !compareBtn) return false;
                    const barRect = bar.getBoundingClientRect();
                    const dockRect = compareBtn.getBoundingClientRect();
                    return (
                      bar.getAttribute('data-stacked') === 'true' &&
                      barRect.width > 0 &&
                      barRect.top >= 0 &&
                      dockRect.width > 0 &&
                      dockRect.bottom <= window.innerHeight + 2
                    );
                  })()`,
                  {
                    timeout: 10000,
                    interval: 150,
                    label: 'BulkSelectionBar stacked cleanly above SelectionCompareDock',
                  },
                )
                .catch(() => false),
            );
        }
        stickyDiag = `sel2=${selectedTwo},bar=${bulkBarVisible},addCmp=${clickedAddCompare}`;
      }
    }

    const boundary = await hasErrorBoundary(client);
    check(
      'Virtualized Shortlist (>30 targets) mounts WindowVirtualizer after Show All, recycles DOM on scroll, toggles rationale, and shows sticky BulkSelectionBar + Compare Dock',
      Boolean(
        onShortlist &&
        initialWindowedOk &&
        showAllClicked &&
        virtualizedMounted &&
        recycledOnScroll &&
        rationaleToggleOk &&
        stickyDockOk &&
        !boundary,
      ),
      `opened=${onShortlist}, windowed=${initialWindowedOk}, showAll=${showAllClicked}, virtualized=${virtualizedMounted}, recycled=${recycledOnScroll}, rationale=${rationaleToggleOk}, stickyDock=${stickyDockOk} (${stickyDiag})`,
    );
  } finally {
    await seedAndReload(client, seedJson, 're-seed Arsenal after Virtualized Shortlist scenario');
  }
}
