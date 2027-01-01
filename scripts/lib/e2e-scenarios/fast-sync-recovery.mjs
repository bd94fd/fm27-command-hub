/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario: Fast Sync partial-recovery states across
 * ClubBaselineStrip (desktop), MobileClubHome (mobile), HubFinancesPanel,
 * and ClubGovernanceBanner (suppressed playing-time promise breaches).
 */

import { applyProfileEmulation } from '../browser.mjs';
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
    const spotlightGuarded = await checkTabGuard(
      'Player Spotlight',
      'Player spotlight stats pending (Fast Sync)',
      'R884 Player Spotlight Fast Sync guard',
    );
    const spotlightTestIdPresent = Boolean(
      spotlightGuarded &&
      (await client.evaluate(
        `Boolean(document.querySelector('[data-testid="season-recap-spotlight-fast-sync-notice"]'))`,
      )),
    );
    const r806Boundary = await hasErrorBoundary(client);

    check(
      'R806 & R884 SeasonRecapAwardsCard guards Fast Sync zero-stat Overview, Manager Card, Data Graphics, Squad Grades, Loaned Out, and Player Spotlight tabs',
      Boolean(
        overviewGuarded &&
        managerCardGuarded &&
        dataGraphicsGuarded &&
        squadGradesGuarded &&
        loanedOutGuarded &&
        spotlightGuarded &&
        spotlightTestIdPresent &&
        !r806Boundary,
      ),
      r806Boundary
        ? 'AppErrorBoundary rendered'
        : `overview=${overviewGuarded}, manager=${managerCardGuarded}, charts=${dataGraphicsGuarded}, grades=${squadGradesGuarded}, loans=${loanedOutGuarded}, spotlight=${spotlightGuarded}, spotlightTestId=${spotlightTestIdPresent}`,
    );

    // 4. Additional Fast Sync notices: SquadAnalyticsView, PlayVsInstructionsCard, ShareReportModal, SharedReportView
    const squadAnalyticsUrl = new URL('?tab=squad&panel=analytics', args.url).toString();
    await client.navigate(squadAnalyticsUrl, 0);
    const squadAnalyticsNoticeOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const text = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return /Fast Sync/i.test(text) && /Full Sync/i.test(text);
          })()`,
          { timeout: 12000, interval: 150, label: 'SquadAnalyticsView Fast Sync notice' },
        )
        .catch(() => false),
    );

    const tacticsUrl = new URL('?tab=tactics&panel=pitch', args.url).toString();
    await client.navigate(tacticsUrl, 0);
    // On mobile, PlayVsInstructionsCard is inside a collapsible disclosure button
    await client
      .waitFor(
        `(() => {
          const existing = document.querySelector('[data-testid="play-vs-instructions-fast-sync-notice"]');
          if (existing && existing.getClientRects().length > 0) return true;
          const toggle = [...document.querySelectorAll('main button')].find(
            (b) =>
              b.getClientRects().length > 0 &&
              /Play vs Instructions/i.test(b.innerText || b.textContent || '') &&
              /\\bView\\b/i.test(b.innerText || b.textContent || ''),
          );
          if (toggle) {
            toggle.scrollIntoView({ block: 'center' });
            toggle.click();
            return true;
          }
          return false;
        })()`,
        {
          timeout: 10000,
          interval: 150,
          label: 'PlayVsInstructionsCard ready or expanded on mobile',
        },
      )
      .catch(() => false);
    const playVsInstructionsNoticeOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const el = document.querySelector('[data-testid="play-vs-instructions-fast-sync-notice"]');
            return Boolean(el && el.getClientRects().length > 0);
          })()`,
          {
            timeout: 12000,
            interval: 150,
            label: 'PlayVsInstructionsCard Fast Sync notice',
          },
        )
        .catch(() => false),
    );

    // ShareReportModal Fast Sync notice
    const openedShareModal = Boolean(
      await client.evaluate(`(async () => {
        const direct = [...document.querySelectorAll('button')].find(
          (b) => b.getClientRects().length > 0 && /Share and export/i.test(b.getAttribute('aria-label') || ''),
        );
        if (direct) {
          direct.click();
          return true;
        }
        const overflowBtn = [...document.querySelectorAll('header button')].find(
          (b) => b.getClientRects().length > 0 && /More actions/i.test(b.getAttribute('aria-label') || ''),
        );
        if (overflowBtn) {
          overflowBtn.click();
          await new Promise((r) => setTimeout(r, 250));
          const menu = document.getElementById('desktop-header-overflow-menu') || document;
          const item = [...menu.querySelectorAll('[role="menuitem"], button')].find(
            (b) => b.getClientRects().length > 0 && /Share/i.test((b.textContent || '') + (b.getAttribute('aria-label') || '')),
          );
          if (item) {
            item.click();
            return true;
          }
        }
        const menuBtn = document.querySelector('button[aria-label="Open navigation menu"]');
        const nav = document.querySelector('nav[aria-label="Mobile navigation"]');
        const more =
          (menuBtn && menuBtn.getClientRects().length > 0 ? menuBtn : null) ||
          (nav ? [...nav.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'More') : null);
        if (more) {
          more.click();
          await new Promise((r) => setTimeout(r, 350));
          const sheet = document.getElementById('mobile-more-sheet') || document;
          const item = [...sheet.querySelectorAll('button')].find(
            (b) => b.getClientRects().length > 0 && /Share/i.test((b.textContent || '') + (b.getAttribute('aria-label') || '')),
          );
          if (item) {
            item.click();
            return true;
          }
        }
        return false;
      })()`),
    );
    let shareModalNoticeOk = false;
    if (openedShareModal) {
      shareModalNoticeOk = Boolean(
        await client
          .waitFor(
            `(() => {
              const el = document.querySelector('[data-testid="share-fast-sync-notice"]');
              return Boolean(el && el.getClientRects().length > 0);
            })()`,
            { timeout: 10000, interval: 150, label: 'ShareReportModal Fast Sync notice' },
          )
          .catch(() => false),
      );
      await client.pressEscape();
      await client
        .waitFor(`!document.querySelector('[role="dialog"][aria-modal="true"]')`, {
          timeout: 6000,
          interval: 100,
          label: 'ShareReportModal closed',
        })
        .catch(() => false);
    }

    // SharedReportView Fast Sync badge via v2 club share token with fastSync: true
    let sharedBadgeOk = false;
    let fastShareTab = null;
    try {
      const fastSharePayload = {
        v: 2,
        mode: 'club',
        fastSync: true,
        club: 'Arsenal Fast Sync',
        saveDate: '2026-11-15',
        squad: 14,
        staff: 0,
        wageBillPw: null,
        wageBudgetPw: null,
        balance: null,
        runway: '--',
        currency: '£',
        top: [{ n: 'Bukayo Saka', p: 'AM (R)', r: '4.5' }],
        created: '2026-11-15',
      };
      const fastToken = Buffer.from(JSON.stringify(fastSharePayload), 'utf8').toString('base64url');
      const fastShareUrl = new URL(`/?share=${fastToken}`, args.url).toString();
      fastShareTab = await client.openTab('about:blank');
      await fastShareTab.send('Page.enable');
      await fastShareTab.send('Runtime.enable');
      await fastShareTab.send('Network.enable');
      await fastShareTab.send('DOM.enable');
      await applyProfileEmulation(fastShareTab, profile);
      await fastShareTab.navigate(fastShareUrl, 0);
      sharedBadgeOk = Boolean(
        await fastShareTab
          .waitFor(
            `(() => {
              const badge = document.querySelector('[data-testid="shared-fast-sync-badge"]');
              return Boolean(badge && badge.getClientRects().length > 0);
            })()`,
            { timeout: 12000, interval: 150, label: 'SharedReportView Fast Sync badge' },
          )
          .catch(() => false),
      );
    } finally {
      if (fastShareTab) {
        try {
          fastShareTab.close();
        } catch {
          // Best-effort secondary tab cleanup
        }
      }
    }

    const extraNoticesBoundary = await hasErrorBoundary(client);
    check(
      'Fast Sync notices render across SquadAnalyticsView, PlayVsInstructionsCard, ShareReportModal, and SharedReportView',
      Boolean(
        squadAnalyticsNoticeOk &&
        playVsInstructionsNoticeOk &&
        shareModalNoticeOk &&
        sharedBadgeOk &&
        !extraNoticesBoundary,
      ),
      extraNoticesBoundary
        ? 'AppErrorBoundary rendered'
        : `squadAnalytics=${squadAnalyticsNoticeOk}, playVsInstructions=${playVsInstructionsNoticeOk}, shareModal=${shareModalNoticeOk}, sharedBadge=${sharedBadgeOk}`,
    );

    // 5. R930: Partial-save indicators and Run Full Sync CTAs across Match Prep,
    // Action Radar, Squad Training, and Individual Training Audit
    const r930CleanFastSync = (() => {
      const parsed = JSON.parse(fastSyncSeed);
      parsed.players = (parsed.players || []).map((p) => ({
        ...p,
        condition: 96,
        sharpness: 96,
        expires: '2029-06-30',
        contract: '30/6/2029',
        morale: 'Superb',
      }));
      parsed.shortlistTargets = [];
      if (parsed.hydratedFmSave) {
        parsed.hydratedFmSave.upcomingFixtures = [];
        parsed.hydratedFmSave.activeInjuries = [];
        parsed.hydratedFmSave.activeSuspensions = [];
        parsed.hydratedFmSave.loansOut = [];
        parsed.hydratedFmSave.mentoringGroups = [];
        parsed.hydratedFmSave.nextOpponentScout = {
          opponentName: 'Chelsea',
          truncated: true,
          absences: [],
        };
        if (parsed.hydratedFmSave.governance) {
          parsed.hydratedFmSave.governance.clubPromises = [];
          parsed.hydratedFmSave.governance.playerPromiseAudits = [];
        }
        if (parsed.hydratedFmSave.decodedPayload) {
          parsed.hydratedFmSave.decodedPayload.upcomingFixtures = [];
          parsed.hydratedFmSave.decodedPayload.activeInjuries = [];
          parsed.hydratedFmSave.decodedPayload.activeSuspensions = [];
          parsed.hydratedFmSave.decodedPayload.loansOut = [];
          parsed.hydratedFmSave.decodedPayload.mentoringGroups = [];
          parsed.hydratedFmSave.decodedPayload.nextOpponentScout = {
            opponentName: 'Chelsea',
            truncated: true,
            absences: [],
          };
        }
      }
      return JSON.stringify(parsed);
    })();

    await seedAndReload(client, r930CleanFastSync, 'R930 clean Fast Sync partial-save seed');

    // 5a. Match Prep (?tab=tactics&panel=prep): opponent-scout-truncated-badge + xi-readiness-fast-sync + Run Full Sync
    const prepUrl = new URL('?tab=tactics&panel=prep', args.url).toString();
    await client.navigate(prepUrl, 0);
    const matchPrepCleanOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const scoutBadge = document.querySelector('[data-testid="opponent-scout-truncated-badge"]');
            const xiReadiness = document.querySelector('[data-testid="xi-readiness-fast-sync"]');
            if (!scoutBadge || scoutBadge.getClientRects().length === 0) return false;
            if (!xiReadiness || xiReadiness.getClientRects().length === 0) return false;
            const hasCta = [...xiReadiness.querySelectorAll('button')].some(
              (b) => b.getClientRects().length > 0 && /Run Full Sync/i.test(b.textContent || ''),
            );
            return hasCta;
          })()`,
          { timeout: 15000, interval: 150, label: 'R930 MatchPrepCard clean Fast Sync indicators' },
        )
        .catch(() => false),
    );

    // 5b. Action Radar (?tab=sync&panel=analyst): radar-coverage-badge + radar-recovery-action
    const analystUrl = new URL('?tab=sync&panel=analyst', args.url).toString();
    await client.navigate(analystUrl, 0);
    const radarCoverageOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const badge = document.querySelector('[data-testid="radar-coverage-badge"]');
            const recovery = document.querySelector('[data-testid="radar-recovery-action"]');
            if (!badge || badge.getClientRects().length === 0) return false;
            if (!recovery || recovery.getClientRects().length === 0) return false;
            return /Run Full Sync/i.test(recovery.textContent || '');
          })()`,
          {
            timeout: 15000,
            interval: 150,
            label: 'R930 ManagerActionRadarCard Fast Sync coverage',
          },
        )
        .catch(() => false),
    );

    // 5c. Squad & Individual Training (?tab=squad&panel=training): training-planner-fallback-badge + Run Full Sync + individual-training-coverage-note
    const trainingUrl = new URL('?tab=squad&panel=training', args.url).toString();
    await client.navigate(trainingUrl, 0);
    const squadTrainingOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const badge = document.querySelector('[data-testid="training-planner-fallback-badge"]');
            const notice = document.querySelector('[data-testid="squad-training-partial-save-notice"]');
            if (!badge || badge.getClientRects().length === 0) return false;
            if (!notice || notice.getClientRects().length === 0) return false;
            return [...notice.querySelectorAll('button')].some(
              (b) => b.getClientRects().length > 0 && /Run Full Sync/i.test(b.textContent || ''),
            );
          })()`,
          { timeout: 15000, interval: 150, label: 'R930 SquadTrainingView fallback badge & CTA' },
        )
        .catch(() => false),
    );

    // Switch to Individual Focus & Traits sub-tab (desktop segmented button or mobile MobileViewLensPicker)
    const switchedToIndividual =
      squadTrainingOk &&
      (profile.name === 'desktop'
        ? Boolean(
            await client.evaluate(`(() => {
              const group = document.querySelector('[role="group"][aria-label="Squad Training Views"]');
              const btn = group
                ? [...group.querySelectorAll('button')].find(
                    (b) => b.getClientRects().length > 0 && /Individual/i.test(b.textContent || ''),
                  )
                : null;
              if (!btn) return false;
              btn.click();
              return true;
            })()`),
          )
        : Boolean(
            await (async () => {
              const openedPicker = Boolean(
                await client.evaluate(`(() => {
                  const main = document.querySelector('main');
                  const btn = main
                    ? [...main.querySelectorAll('button')].find(
                        (b) =>
                          b.getClientRects().length > 0 &&
                          /View/i.test(b.textContent || '') &&
                          /Team Schedule|Training/i.test(b.textContent || ''),
                      )
                    : null;
                  if (!btn) return false;
                  btn.click();
                  return true;
                })()`),
              );
              if (!openedPicker) return false;
              const pickerReady = Boolean(
                await client
                  .waitFor(`Boolean(document.querySelector('[role="dialog"]'))`, {
                    timeout: 6000,
                    interval: 100,
                    label: 'Squad Training mobile view picker dialog',
                  })
                  .catch(() => false),
              );
              if (!pickerReady) return false;
              return Boolean(
                await client.evaluate(`(() => {
                  const dialog = document.querySelector('[role="dialog"]');
                  const opt = dialog
                    ? [...dialog.querySelectorAll('button')].find((b) =>
                        /Individual/i.test(b.textContent || ''),
                      )
                    : null;
                  if (!opt) return false;
                  opt.click();
                  return true;
                })()`),
              );
            })(),
          ));

    const individualNoteOk =
      switchedToIndividual &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const note = document.querySelector('[data-testid="individual-training-coverage-note"]');
              return Boolean(note && note.getClientRects().length > 0);
            })()`,
            {
              timeout: 12000,
              interval: 150,
              label: 'R930 IndividualTrainingAuditPanel coverage note',
            },
          )
          .catch(() => false),
      );

    // 5d. Match Prep with XI warning active: assert xi-warnings-fast-sync-caveat
    const r930WarningFastSync = (() => {
      const parsed = JSON.parse(r930CleanFastSync);
      parsed.players = (parsed.players || []).map((p) => ({
        ...p,
        sharpness: 52,
      }));
      return JSON.stringify(parsed);
    })();
    await seedAndReload(client, r930WarningFastSync, 'R930 Fast Sync XI warning caveat seed');
    await client.navigate(prepUrl, 0);
    const xiWarningsCaveatOk = Boolean(
      await client
        .waitFor(
          `(() => {
            const caveat = document.querySelector('[data-testid="xi-warnings-fast-sync-caveat"]');
            return Boolean(caveat && caveat.getClientRects().length > 0);
          })()`,
          {
            timeout: 15000,
            interval: 150,
            label: 'R930 MatchPrepCard xi-warnings-fast-sync-caveat',
          },
        )
        .catch(() => false),
    );

    const r930Boundary = await hasErrorBoundary(client);
    check(
      'R930 Fast Sync partial-save indicators and recovery CTAs render across Match Prep, Action Radar, and Squad/Individual Training',
      Boolean(
        matchPrepCleanOk &&
        radarCoverageOk &&
        squadTrainingOk &&
        individualNoteOk &&
        xiWarningsCaveatOk &&
        !r930Boundary,
      ),
      r930Boundary
        ? 'AppErrorBoundary rendered'
        : `matchPrepClean=${matchPrepCleanOk}, radar=${radarCoverageOk}, squadTraining=${squadTrainingOk}, individualNote=${individualNoteOk}, xiCaveat=${xiWarningsCaveatOk}`,
    );
  } finally {
    await seedAndReload(client, seedJson, 're-seed full Arsenal after Fast Sync recovery scenario');
  }
}
