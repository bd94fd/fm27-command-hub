/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular E2E scenario (R915 / R961): exercises three lazy-loaded read-only
 * features end-to-end across desktop and mobile profiles:
 *   1. Squad Medical & Fitness (`?tab=squad&panel=medical`) with enriched
 *      medical fixture data (active injuries, suspensions, low condition, low
 *      sharpness), `First Team` <-> `Full Pool` scope toggling, `PlayerDetailModal`
 *      drilldown + Escape close, and zero `localStorage` mutation.
 *   2. League Match Evidence Tray (`?tab=sync&panel=league`) standings stat-cell
 *      drilldown, filter pill switching (`W`, `GF`, `L` empty state, `All`), and
 *      close button unmount.
 *   3. Season Turning Points (`?tab=sync&panel=journey` -> `Turning Points` tab)
 *      ranked card render, counterfactual outcome flip + summary update, `Reset flips`,
 *      and zero `localStorage` mutation.
 *
 * Restores the clean baseline `seedJson` in `finally` without mutating
 * `buildBuiltinCampaignSeed()`.
 */

import { buildMedicalFitnessCampaignSeed } from '../campaign-seed.mjs';
import {
  hasErrorBoundary,
  reloadAndWaitHydrated,
  seedAndReload,
  selectSubTabDeterministic,
} from './helpers.mjs';

async function readLocalStorageSnapshot(client) {
  return client.evaluate(`(() => {
    const entries = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k !== null) entries.push([k, localStorage.getItem(k)]);
    }
    entries.sort((a, b) => a[0].localeCompare(b[0]));
    return JSON.stringify(entries);
  })()`);
}

export async function runMedicalDrilldownTurningPointsScenario({
  client,
  profile,
  args,
  seedJson,
  check,
}) {
  const medicalSeedJson = buildMedicalFitnessCampaignSeed();

  try {
    // 1. Seed enriched medical fixture data without mutating buildBuiltinCampaignSeed()
    await seedAndReload(client, medicalSeedJson, 'medical fitness enriched seed hydration');

    const medicalUrl = new URL('?tab=squad&panel=medical', args.url).toString();
    await client.navigate(medicalUrl, 0);

    const medicalMounted = Boolean(
      await client
        .waitFor(
          `(() => {
            const main = document.querySelector('main[data-active-tab="squad"]');
            const status = document.querySelector('[data-testid="squad-medical-scope-status"]');
            const text = (main?.innerText || '').replace(/\\s+/g, ' ');
            return Boolean(
              main &&
                status &&
                /Active Injuries & Return Timeline/i.test(text) &&
                /Active Suspensions/i.test(text) &&
                /Low Condition/i.test(text) &&
                /Low Match Sharpness/i.test(text),
            );
          })()`,
          { timeout: 15000, interval: 150, label: 'SquadMedicalFitnessView mounted' },
        )
        .catch(() => false),
    );

    const storageBeforeMedical = await readLocalStorageSnapshot(client);

    const initialMedicalState = await client.evaluate(`(() => {
      const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
      const statusText = (
        document.querySelector('[data-testid="squad-medical-scope-status"]')?.textContent || ''
      ).replace(/\\s+/g, ' ').trim();
      return {
        statusText,
        hasFirstTeamInjury: mainText.includes('Myles Lewis-Skelly'),
        hasReserveInjury: mainText.includes('Oleksandr Zinchenko'),
        hasSuspension: mainText.includes('Jurrien Timber'),
        hasLowCondition: mainText.includes('Kai Havertz'),
        hasLowSharpness: mainText.includes('Ayden Heaven'),
      };
    })()`);

    // Toggle First Team -> Full Pool and confirm reserve injury appears
    const toggledFullPool = Boolean(
      await client.evaluate(`(() => {
        const group = document.querySelector('[role="group"][aria-label="Squad medical scope"]');
        if (!group) return false;
        const btn = [...group.querySelectorAll('button')].find(
          (b) => /^Full Pool$/i.test((b.textContent || '').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );

    const fullPoolState = toggledFullPool
      ? await client
          .waitFor(
            `(() => {
              const statusText = (
                document.querySelector('[data-testid="squad-medical-scope-status"]')?.textContent || ''
              ).replace(/\\s+/g, ' ').trim();
              const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
              return (
                /^Full Pool:/i.test(statusText) &&
                statusText.includes('2 Injured') &&
                mainText.includes('Oleksandr Zinchenko')
              );
            })()`,
            { timeout: 10000, interval: 150, label: 'SquadMedicalFitnessView Full Pool scope' },
          )
          .then(() => true)
          .catch(() => false)
      : false;

    // Toggle back to First Team
    await client.evaluate(`(() => {
      const group = document.querySelector('[role="group"][aria-label="Squad medical scope"]');
      const btn = group
        ? [...group.querySelectorAll('button')].find(
            (b) => /^First Team$/i.test((b.textContent || '').trim()),
          )
        : null;
      if (btn) btn.click();
    })()`);

    const backToFirstTeam = Boolean(
      await client
        .waitFor(
          `(() => {
            const statusText = (
              document.querySelector('[data-testid="squad-medical-scope-status"]')?.textContent || ''
            ).replace(/\\s+/g, ' ').trim();
            return /^First Team:/i.test(statusText) && statusText.includes('1 Injured');
          })()`,
          { timeout: 10000, interval: 150, label: 'SquadMedicalFitnessView First Team restored' },
        )
        .catch(() => false),
    );

    // Click a medical row to open PlayerDetailModal, then close with Escape
    const clickedMedicalRow = Boolean(
      await client.evaluate(`(() => {
        const main = document.querySelector('main');
        if (!main) return false;
        const btn = [...main.querySelectorAll('button')].find(
          (b) =>
            b.getClientRects().length > 0 &&
            (b.innerText || '').includes('Myles Lewis-Skelly'),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    );

    const medicalModalOpened =
      clickedMedicalRow &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const dialog = document.querySelector('[role="dialog"]');
              return Boolean(dialog && (dialog.innerText || '').includes('Myles Lewis-Skelly'));
            })()`,
            { timeout: 10000, interval: 150, label: 'PlayerDetailModal opened from medical row' },
          )
          .catch(() => false),
      );

    let medicalModalClosedByEscape = false;
    if (medicalModalOpened) {
      await client.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
        nativeVirtualKeyCode: 27,
      });
      await client.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
        nativeVirtualKeyCode: 27,
      });
      medicalModalClosedByEscape = Boolean(
        await client
          .waitFor(`!document.querySelector('[role="dialog"]')`, {
            timeout: 8000,
            interval: 100,
            label: 'PlayerDetailModal closed by Escape',
          })
          .catch(() => false),
      );
    }

    const storageAfterMedical = await readLocalStorageSnapshot(client);
    const medicalBoundary = await hasErrorBoundary(client);

    // Toggle to Full Pool and reload to verify scope is strictly ephemeral
    await client.evaluate(`(() => {
      const group = document.querySelector('[role="group"][aria-label="Squad medical scope"]');
      const btn = group
        ? [...group.querySelectorAll('button')].find(
            (b) => /^Full Pool$/i.test((b.textContent || '').trim()),
          )
        : null;
      if (btn) btn.click();
    })()`);
    await reloadAndWaitHydrated(client, 'medical ephemeral scope reload');
    const medicalScopeResetAfterReload = Boolean(
      await client
        .waitFor(
          `(() => {
            const group = document.querySelector('[role="group"][aria-label="Squad medical scope"]');
            if (!group) return false;
            const firstTeamBtn = [...group.querySelectorAll('button')].find(
              (b) => /^First Team$/i.test((b.textContent || '').trim()),
            );
            const mainText = (document.querySelector('main')?.innerText || '').replace(/\\s+/g, ' ');
            return Boolean(
              firstTeamBtn &&
              firstTeamBtn.getAttribute('aria-pressed') === 'true' &&
              mainText.includes('Myles Lewis-Skelly') &&
              !mainText.includes('Oleksandr Zinchenko'),
            );
          })()`,
          { timeout: 12000, interval: 150, label: 'Medical scope reset to First Team on reload' },
        )
        .catch(() => false),
    );

    const medicalOk = Boolean(
      medicalMounted &&
      initialMedicalState?.hasFirstTeamInjury &&
      !initialMedicalState?.hasReserveInjury &&
      initialMedicalState?.hasSuspension &&
      initialMedicalState?.hasLowCondition &&
      initialMedicalState?.hasLowSharpness &&
      fullPoolState &&
      backToFirstTeam &&
      medicalModalOpened &&
      medicalModalClosedByEscape &&
      storageBeforeMedical === storageAfterMedical &&
      medicalScopeResetAfterReload &&
      !medicalBoundary,
    );
    check(
      'Squad Medical & Fitness renders populated cards, toggles scope ephemerally, and opens PlayerDetailModal',
      medicalOk,
      medicalBoundary
        ? 'AppErrorBoundary rendered'
        : `mounted=${medicalMounted}, firstTeam=${Boolean(initialMedicalState?.hasFirstTeamInjury)}, susp=${Boolean(initialMedicalState?.hasSuspension)}, lowCond=${Boolean(initialMedicalState?.hasLowCondition)}, lowSharp=${Boolean(initialMedicalState?.hasLowSharpness)}, fullPool=${fullPoolState}, modal=${medicalModalOpened}/${medicalModalClosedByEscape}, storageUnchanged=${storageBeforeMedical === storageAfterMedical}, resetOnReload=${medicalScopeResetAfterReload}`,
    );

    // 2. League Match Evidence Tray (?tab=sync&panel=league)
    const leagueUrl = new URL('?tab=sync&panel=league', args.url).toString();
    await client.navigate(leagueUrl, 0);

    const clickedArsenalWinsCell = Boolean(
      await client
        .waitFor(
          `(() => {
            const main = document.querySelector('main[data-active-tab="sync"]');
            if (!main) return false;
            const btn = [...main.querySelectorAll('button')].find(
              (b) =>
                b.getClientRects().length > 0 &&
                /Wins for Arsenal/i.test(b.getAttribute('aria-label') || ''),
            );
            if (!btn) return false;
            btn.click();
            return true;
          })()`,
          { timeout: 15000, interval: 150, label: 'Arsenal Wins standings cell button' },
        )
        .catch(() => false),
    );

    const trayMounted =
      clickedArsenalWinsCell &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const tray = document.querySelector('[data-testid="league-match-evidence-tray"]');
              return Boolean(tray && tray.querySelectorAll('tbody tr').length > 0);
            })()`,
            { timeout: 15000, interval: 150, label: 'LeagueMatchEvidenceTray mounted with rows' },
          )
          .catch(() => false),
      );

    const readTrayState = () =>
      client.evaluate(`(() => {
        const tray = document.querySelector('[data-testid="league-match-evidence-tray"]');
        if (!tray) return null;
        const rows = tray.querySelectorAll('tbody tr').length;
        const text = (tray.innerText || '').replace(/\\s+/g, ' ').trim();
        const pressedLabel = (
          tray.querySelector('button[aria-pressed="true"]')?.textContent || ''
        ).replace(/\\s+/g, ' ').trim();
        return { rows, text, pressedLabel };
      })()`);

    const clickTrayFilter = (shortLabel) =>
      client.evaluate(`(() => {
        const tray = document.querySelector('[data-testid="league-match-evidence-tray"]');
        if (!tray) return false;
        const group = tray.querySelector('[role="group"][aria-label="Filter match evidence"]');
        if (!group) return false;
        const re = new RegExp('^' + ${JSON.stringify(shortLabel)} + '\\\\s*\\\\(', 'i');
        const btn = [...group.querySelectorAll('button')].find((b) =>
          re.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        if (!btn) return false;
        btn.click();
        return true;
      })()`);

    const winsState = trayMounted ? await readTrayState() : null;

    let gfState = null;
    if (trayMounted && (await clickTrayFilter('GF'))) {
      await client
        .waitFor(
          `(() => {
            const tray = document.querySelector('[data-testid="league-match-evidence-tray"]');
            const pressed = tray?.querySelector('button[aria-pressed="true"]')?.textContent || '';
            return /^GF\\s*\\(/i.test(pressed.trim());
          })()`,
          { timeout: 8000, interval: 100, label: 'LeagueMatchEvidenceTray GF filter active' },
        )
        .catch(() => false);
      gfState = await readTrayState();
    }

    let lossState = null;
    if (trayMounted && (await clickTrayFilter('L'))) {
      await client
        .waitFor(
          `(() => {
            const tray = document.querySelector('[data-testid="league-match-evidence-tray"]');
            const pressed = tray?.querySelector('button[aria-pressed="true"]')?.textContent || '';
            return /^L\\s*\\(/i.test(pressed.trim());
          })()`,
          { timeout: 8000, interval: 100, label: 'LeagueMatchEvidenceTray L filter active' },
        )
        .catch(() => false);
      lossState = await readTrayState();
    }

    let allState = null;
    if (trayMounted && (await clickTrayFilter('All'))) {
      await client
        .waitFor(
          `(() => {
            const tray = document.querySelector('[data-testid="league-match-evidence-tray"]');
            const pressed = tray?.querySelector('button[aria-pressed="true"]')?.textContent || '';
            return /^All\\s*\\(/i.test(pressed.trim());
          })()`,
          { timeout: 8000, interval: 100, label: 'LeagueMatchEvidenceTray All filter active' },
        )
        .catch(() => false);
      allState = await readTrayState();
    }

    const clickedCloseTray =
      trayMounted &&
      Boolean(
        await client.evaluate(`(() => {
          const btn = document.querySelector('[data-testid="close-match-evidence-btn"]');
          if (!btn) return false;
          btn.click();
          return true;
        })()`),
      );

    const trayClosed =
      clickedCloseTray &&
      Boolean(
        await client
          .waitFor(`!document.querySelector('[data-testid="league-match-evidence-tray"]')`, {
            timeout: 8000,
            interval: 100,
            label: 'LeagueMatchEvidenceTray unmounted after close',
          })
          .catch(() => false),
      );

    const leagueBoundary = await hasErrorBoundary(client);
    const leagueOk = Boolean(
      trayMounted &&
      winsState?.rows >= 1 &&
      /^W\s*\(/i.test(winsState?.pressedLabel || '') &&
      gfState?.rows >= 1 &&
      /\d+\s*GF/i.test(gfState?.text || '') &&
      lossState?.rows === 0 &&
      /No played league matches found for Arsenal under Losses/i.test(lossState?.text || '') &&
      allState?.rows >= winsState.rows &&
      trayClosed &&
      !leagueBoundary,
    );
    check(
      'League Match Evidence Tray drills into standings, filters W/GF/L/All accurately, and closes cleanly',
      leagueOk,
      leagueBoundary
        ? 'AppErrorBoundary rendered'
        : `mounted=${trayMounted}, W=${winsState?.rows}, GF=${gfState?.rows}, L=${lossState?.rows}, All=${allState?.rows}, closed=${trayClosed}`,
    );

    // 3. Season Turning Points (?tab=sync&panel=journey -> Turning Points)
    const journeyUrl = new URL('?tab=sync&panel=journey', args.url).toString();
    await client.navigate(journeyUrl, 0);

    const switchedTurningPoints = await selectSubTabDeterministic(
      client,
      '^Turning Points$',
      'Season Recap — Turning Points',
      15000,
    );

    const turningPointsMounted =
      switchedTurningPoints &&
      Boolean(
        await client
          .waitFor(
            `(() => {
              const panel = document.querySelector('[data-testid="season-recap-turning-points-panel"]');
              const summary = document.querySelector('[data-testid="turning-points-counterfactual-summary"]');
              const cards = document.querySelectorAll('[data-testid^="turning-point-card-"]');
              return Boolean(panel && summary && cards.length >= 1);
            })()`,
            { timeout: 15000, interval: 150, label: 'SeasonTurningPointsPanel mounted' },
          )
          .catch(() => false),
      );

    const storageBeforeTurningPoints = await readLocalStorageSnapshot(client);

    const readTurningPointsState = () =>
      client.evaluate(`(() => {
        const panel = document.querySelector('[data-testid="season-recap-turning-points-panel"]');
        const summary = document.querySelector('[data-testid="turning-points-counterfactual-summary"]');
        if (!panel || !summary) return null;
        const cards = panel.querySelectorAll('[data-testid^="turning-point-card-"]').length;
        const resetBtn = [...panel.querySelectorAll('button')].find((b) =>
          /Reset flips/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
        );
        return {
          cards,
          summaryText: (summary.innerText || '').replace(/\\s+/g, ' ').trim(),
          resetDisabled: Boolean(resetBtn?.disabled),
          hasFlippedBadge: /\\b1 flip\\b/i.test((panel.innerText || '').replace(/\\s+/g, ' ')),
        };
      })()`);

    const beforeFlip = turningPointsMounted ? await readTurningPointsState() : null;

    // Flip outcome on ranked card #1 by clicking an unselected outcome toggle (prefer Loss)
    const flippedOutcome =
      turningPointsMounted &&
      Boolean(
        await client.evaluate(`(() => {
          const card = document.querySelector('[data-testid="turning-point-card-1"]');
          if (!card) return false;
          const unselected = [...card.querySelectorAll('button[aria-pressed="false"]')];
          const target =
            unselected.find((b) => /^Loss$/i.test((b.textContent || '').trim())) || unselected[0];
          if (!target) return false;
          target.click();
          return true;
        })()`),
      );

    const afterFlip =
      flippedOutcome &&
      (await client
        .waitFor(
          `(() => {
            const summary = document.querySelector('[data-testid="turning-points-counterfactual-summary"]');
            const text = (summary?.innerText || '').replace(/\\s+/g, ' ').trim();
            return Boolean(text && text !== ${JSON.stringify(beforeFlip?.summaryText || '')});
          })()`,
          { timeout: 8000, interval: 100, label: 'Turning Points counterfactual summary updated' },
        )
        .then(() => readTurningPointsState())
        .catch(() => null));

    const clickedResetFlips =
      Boolean(afterFlip) &&
      Boolean(
        await client.evaluate(`(() => {
          const panel = document.querySelector('[data-testid="season-recap-turning-points-panel"]');
          if (!panel) return false;
          const resetBtn = [...panel.querySelectorAll('button')].find(
            (b) => !b.disabled && /Reset flips/i.test((b.textContent || '').replace(/\\s+/g, ' ').trim()),
          );
          if (!resetBtn) return false;
          resetBtn.click();
          return true;
        })()`),
      );

    const afterReset =
      clickedResetFlips &&
      (await client
        .waitFor(
          `(() => {
            const summary = document.querySelector('[data-testid="turning-points-counterfactual-summary"]');
            const text = (summary?.innerText || '').replace(/\\s+/g, ' ').trim();
            return text === ${JSON.stringify(beforeFlip?.summaryText || '')};
          })()`,
          { timeout: 8000, interval: 100, label: 'Turning Points reset flips restored summary' },
        )
        .then(() => readTurningPointsState())
        .catch(() => null));

    const storageAfterTurningPoints = await readLocalStorageSnapshot(client);
    const turningPointsBoundary = await hasErrorBoundary(client);

    const turningPointsOk = Boolean(
      turningPointsMounted &&
      beforeFlip?.cards >= 1 &&
      beforeFlip?.resetDisabled === true &&
      afterFlip &&
      afterFlip.summaryText !== beforeFlip.summaryText &&
      afterFlip.resetDisabled === false &&
      afterFlip.hasFlippedBadge &&
      afterReset &&
      afterReset.summaryText === beforeFlip.summaryText &&
      afterReset.resetDisabled === true &&
      storageBeforeTurningPoints === storageAfterTurningPoints &&
      !turningPointsBoundary,
    );
    check(
      'Season Turning Points ranks matches, simulates counterfactual flips, resets cleanly, and stays read-only',
      turningPointsOk,
      turningPointsBoundary
        ? 'AppErrorBoundary rendered'
        : `profile=${profile.name}, mounted=${turningPointsMounted}, cards=${beforeFlip?.cards}, flipped=${Boolean(afterFlip)}, reset=${Boolean(afterReset)}, storageUnchanged=${storageBeforeTurningPoints === storageAfterTurningPoints}`,
    );
  } finally {
    await seedAndReload(
      client,
      seedJson,
      'restore baseline Arsenal seed after medical/drilldown/turning-points scenario',
    );
  }
}
