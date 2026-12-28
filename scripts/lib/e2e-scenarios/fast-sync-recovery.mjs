/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Fast Sync partial-recovery states across
 * ClubBaselineStrip (desktop), MobileClubHome (mobile), HubFinancesPanel,
 * and ClubGovernanceBanner (suppressed playing-time promise breaches).
 */

import { buildFastSyncCampaignSeed } from '../campaign-seed.mjs';
import { hasErrorBoundary, seedAndReload, SEEDED_HYDRATED_EXPR } from './helpers.mjs';

export async function runFastSyncRecoveryScenario({ client, profile, args, seedJson, check }) {
  try {
    const fastSyncSeed = buildFastSyncCampaignSeed();
    await seedAndReload(client, fastSyncSeed, 'Fast Sync partial-recovery seed hydration');

    const homeUrl =
      profile.name === 'desktop'
        ? new URL('?tab=sync&panel=overview', args.url).toString()
        : new URL('/', args.url).toString();
    await client.navigate(homeUrl, 0);
    await client
      .waitFor(`Boolean(${SEEDED_HYDRATED_EXPR})`, {
        timeout: 15000,
        interval: 200,
        label: 'Fast Sync home/overview hydrated',
      })
      .catch(() => false);

    // 1. Desktop ClubBaselineStrip or Mobile MobileClubHome partial badge + Upgrade to Full Sync CTA
    const partialChromeOk = Boolean(
      await client
        .waitFor(
          profile.name === 'desktop'
            ? `(() => {
                const strip = document.querySelector('section[aria-label="Club context"]');
                if (!strip || strip.getClientRects().length === 0) return false;
                const text = (strip.innerText || '').replace(/\\s+/g, ' ');
                const hasBadge = /Fast Sync\\s*·\\s*Partial/i.test(text);
                const hasCta = [...strip.querySelectorAll('button')].some(
                  (b) => b.getClientRects().length > 0 && /Upgrade to Full Sync/i.test(b.textContent || ''),
                );
                return hasBadge && hasCta;
              })()`
            : `(() => {
                const home = document.querySelector('section[aria-label="Club Home"]');
                if (!home || home.getClientRects().length === 0) return false;
                const text = (home.innerText || '').replace(/\\s+/g, ' ');
                const hasBadge = /Fast Sync\\s*·\\s*Partial/i.test(text);
                const hasCta = [...home.querySelectorAll('button')].some(
                  (b) => b.getClientRects().length > 0 && /Upgrade to Full Sync/i.test(b.textContent || ''),
                );
                return hasBadge && hasCta;
              })()`,
          { timeout: 12000, interval: 150, label: `Fast Sync partial chrome (${profile.name})` },
        )
        .catch(() => false),
    );

    // 2. Navigate to Hub Finances panel where both ClubGovernanceBanner and HubFinancesPanel render
    const financesUrl = new URL('?tab=sync&panel=finances', args.url).toString();
    await client.navigate(financesUrl, 0);

    // 2a. ClubGovernanceBanner suppresses playing-time promise breaches when seasonStatsAvailable === false
    const governanceSuppressedOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            const hasPromises = /Playing-Time Promises/i.test(text);
            const hasUnverified = /Fast Sync\\s*·\\s*\\d+\\s*Tracked\\s*·\\s*Unverified/i.test(text);
            const hasSkippedNote = /Season minutes skipped by Fast Sync/i.test(text);
            const hasFalseBreach = /\\b[1-9]\\d*\\s+At Risk\\b/i.test(text);
            return hasPromises && hasUnverified && hasSkippedNote && !hasFalseBreach;
          })()`,
          {
            timeout: 12000,
            interval: 150,
            label: 'ClubGovernanceBanner Fast Sync unverified promises',
          },
        )
        .catch(() => false),
    );

    // 2b. HubFinancesPanel renders Fast Sync empty state + Run Full Sync CTA
    const financesEmptyStateOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const section = document.querySelector('section[aria-label="Club Finances"]');
            if (!section || section.getClientRects().length === 0) return false;
            const text = (section.innerText || '').replace(/\\s+/g, ' ');
            const hasEmptyCopy = /Fast Sync skipped bank balance/i.test(text);
            const hasCta = [...section.querySelectorAll('button')].some(
              (b) => b.getClientRects().length > 0 && /Run Full Sync/i.test(b.textContent || ''),
            );
            return hasEmptyCopy && hasCta;
          })()`,
          { timeout: 12000, interval: 150, label: 'HubFinancesPanel Fast Sync empty state & CTA' },
        )
        .catch(() => false),
    );

    const boundary = await hasErrorBoundary(client);
    check(
      'Fast Sync partial-recovery surfaces badges, Full Sync CTAs, finances empty state, and suppressed promise breaches',
      Boolean(partialChromeOk && governanceSuppressedOk && financesEmptyStateOk && !boundary),
      boundary
        ? 'AppErrorBoundary rendered'
        : `chrome=${partialChromeOk}, governanceSuppressed=${governanceSuppressedOk}, financesEmpty=${financesEmptyStateOk}`,
    );

    // 3. R806: Navigate to Hub Journey -> SeasonRecapAwardsCard and verify Fast Sync stat guards
    const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
    await client.navigate(journeyUrl, 0);
    await client
      .waitFor(
        `(() => {
          const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
          return Boolean(${SEEDED_HYDRATED_EXPR}) && /Season stats pending \\(Fast Sync\\)|Overview\\s*&\\s*Awards/i.test(text);
        })()`,
        { timeout: 15000, interval: 200, label: 'R806 SeasonRecapAwardsCard Fast Sync visible' },
      )
      .catch(() => false);

    const checkTabGuard = async (tabPattern, expectedGuardText, label) => {
      await client.evaluate(`(() => {
        const re = new RegExp(${JSON.stringify(tabPattern)}, 'i');
        const tab = [...document.querySelectorAll('main [role="tab"]')].find(
          (el) => el.getClientRects().length > 0 && re.test(el.textContent || ''),
        );
        if (tab) tab.click();
        return Boolean(tab);
      })()`);
      return Boolean(
        await client
          .waitFor(
            `(() => {
              const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
              return text.includes(${JSON.stringify(expectedGuardText)});
            })()`,
            { timeout: 10000, interval: 150, label },
          )
          .catch(() => false),
      );
    };

    const overviewGuarded = await checkTabGuard(
      'Overview\\s*&\\s*Awards',
      'Season stats pending (Fast Sync)',
      'R806 Overview Fast Sync guard',
    );
    const managerCardGuarded = await checkTabGuard(
      'Manager Card',
      'Manager grades pending (Fast Sync)',
      'R806 Manager Card Fast Sync guard',
    );
    const dataGraphicsGuarded = await checkTabGuard(
      'Data Graphics',
      'Match charts pending (Fast Sync)',
      'R806 Season Data Graphics Fast Sync guard',
    );
    const squadGradesGuarded = await checkTabGuard(
      'Squad Grades',
      'Squad season grades pending (Fast Sync)',
      'R806 Squad Grades Fast Sync guard',
    );
    const loanedOutGuarded = await checkTabGuard(
      'Loaned Out',
      'Loaned-out season stats pending (Fast Sync)',
      'R806 Loaned Out Fast Sync guard',
    );
    const r806Boundary = await hasErrorBoundary(client);

    check(
      'R806 SeasonRecapAwardsCard guards Fast Sync zero-stat Overview, Manager Card, Data Graphics, Squad Grades, and Loaned Out tabs',
      Boolean(
        overviewGuarded &&
        managerCardGuarded &&
        dataGraphicsGuarded &&
        squadGradesGuarded &&
        loanedOutGuarded &&
        !r806Boundary,
      ),
      r806Boundary
        ? 'AppErrorBoundary rendered'
        : `overview=${overviewGuarded}, manager=${managerCardGuarded}, charts=${dataGraphicsGuarded}, grades=${squadGradesGuarded}, loans=${loanedOutGuarded}`,
    );
  } finally {
    await seedAndReload(client, seedJson, 're-seed full Arsenal after Fast Sync recovery scenario');
  }
}
