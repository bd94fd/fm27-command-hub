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
  } finally {
    await seedAndReload(client, seedJson, 're-seed full Arsenal after Fast Sync recovery scenario');
  }
}
