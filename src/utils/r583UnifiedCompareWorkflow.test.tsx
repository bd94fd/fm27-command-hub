/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R583 regression tests:
 * - Syncing SquadCompareView with CompareTrayContext (read, edit, add/remove 3rd, empty fallback)
 * - Hiding floating SelectionCompareDock when Squad -> Compare is active
 * - Mixing scouted shortlist targets with squad players across SelectionCompareDock & SquadCompareView
 * - Routing Shortlist VS Starter through SelectionCompareDock with shortlist verdict context
 * - Session-reset / club-switch cleanup with zero stale slots
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ShortlistTargetAdvice } from './shortlistAdviceEngine';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { CurrencyProvider } from '../context/CurrencyContext';
import { CompareTrayProvider, useCompareTray } from '../context/CompareTrayContext';
import { SquadCompareView } from '../components/squad/SquadCompareView';
import { SquadAnalyticsTable } from '../components/SquadAnalyticsTable';
import { SelectionCompareDock } from '../components/recruitment/SelectionCompareDock';
import { buildCompareTargetFromSquadPlayer } from './recruitmentHelpers';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 9,
    name: 'Bram Peeters',
    position: 'ST (C)',
    apps: '20 (0)',
    minutes: 1750,
    rating: 7.25,
    goals: 14,
    xG: 11.8,
    xGPer90: 0.61,
    assists: 4,
    xA: 3.1,
    xAPer90: 0.16,
    drbPer90: 1.9,
    prPassesPer90: 2.8,
    hdrPct: 54,
    intPer90: 0.4,
    tckPct: 60,
    personality: 'Professional',
    age: 24,
    ability: 4.0,
    potential: 4.5,
    expires: '30/06/2028',
    nation: 'Belgium',
    wagePw: 850,
    status: 'Starter',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 13,
      passing: 12,
      firstTouch: 14,
      finishing: 16,
      tackling: 6,
      decisions: 14,
      determination: 16,
      workRate: 15,
      offTheBall: 16,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

function makeShortlistTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9001,
    name: 'Lukas De Vries',
    age: 21,
    nationality: 'Netherlands',
    primaryPosition: 'ST (C)',
    currentClub: 'AZ Alkmaar',
    isFreeAgent: false,
    contractExpiryMonths: 14,
    currentWagePw: 700,
    demandedWageEur: 700,
    attributes: {
      pace: 17,
      acceleration: 16,
      stamina: 15,
      jumpingReach: 12,
      passing: 13,
      firstTouch: 15,
      finishing: 17,
      tackling: 7,
      decisions: 15,
      determination: 15,
      workRate: 16,
      offTheBall: 17,
    },
    ...overrides,
  };
}

function makeShortlistAdvice(
  target: RecruitmentTarget,
  incumbent: PlayerRecord,
): ShortlistTargetAdvice {
  return {
    target,
    tier: 'direct_xi_upgrade',
    tierLabel: 'Direct XI Upgrade',
    bucketCode: 'ST',
    bestIpRole: 'Advanced Forward',
    bestOopRole: 'Pressing Forward',
    ipRoleFitPct: 86,
    oopRoleFitPct: 81,
    footballDelta: 6,
    targetIncumbent: incumbent,
    headline: 'Immediate upgrade at striker',
    whyUpgradeOrHold: 'Faster and sharper finisher than current starter on lower wages.',
    budget: {
      passesBudgetGate: true,
      feeLabel: '£1.2M est.',
      expectedWagePw: 700,
      wageCapPw: 1200,
      feeCapEur: 2000000,
      isFreeOrBosman: false,
      isLoan: false,
      summary: 'Within budget',
    },
    character: {
      personalityLabel: 'Model Citizen',
      isPositive: true,
      isRisk: false,
      determination: 15,
    },
  } as unknown as ShortlistTargetAdvice;
}

describe('R583: Unified Compare Tray across Squad Compare and Shortlist', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('SquadCompareView falls back to default squad players when tray is empty without mutating the tray until edited', () => {
    const p1 = makePlayer({ id: 'p1', uid: 1001, name: 'Bram Peeters', position: 'ST (C)' });
    const p2 = makePlayer({
      id: 'p2',
      uid: 1002,
      name: 'Kobe Maes',
      position: 'ST (C)',
      wagePw: 620,
    });
    const p3 = makePlayer({
      id: 'p3',
      uid: 1003,
      name: 'Niels Janssens',
      position: 'D (C)',
      wagePw: 450,
    });

    function Harness() {
      const tray = useCompareTray();
      return (
        <div>
          <span data-testid="tray-uids">{tray.targets.map((t) => t.uid).join(',')}</span>
          <SquadCompareView players={[p1, p2, p3]} clubName="KVV Zelzate" />
        </div>
      );
    }

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:zelzate" sessionResetNonce={1}>
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <Harness />
          </CompareTrayProvider>
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // Tray stays empty on initial fallback render
    assert.equal(screen.getByTestId('tray-uids').textContent, '');
    assert.ok(screen.getByRole('button', { name: /Bram Peeters/ }));
    assert.ok(screen.getByRole('button', { name: /Kobe Maes/ }));

    // Adding a 3rd player writes all 3 slots into the shared Compare Tray
    fireEvent.click(screen.getByRole('button', { name: 'Add 3rd player to comparison' }));
    assert.equal(screen.getByTestId('tray-uids').textContent, '1001,1002,1003');
    assert.ok(screen.getByText('Compare Tray Synced (3/3)'));

    // Removing the 3rd player updates the shared Compare Tray immediately
    fireEvent.click(screen.getByRole('button', { name: 'Remove third player' }));
    assert.equal(screen.getByTestId('tray-uids').textContent, '1001,1002');
    assert.ok(screen.getByText('Compare Tray Synced (2/3)'));

    // Swapping Slot B via the picker sheet updates the shared Compare Tray immediately
    fireEvent.click(screen.getByRole('button', { name: /Kobe Maes/ }));
    const dialog = screen.getByRole('dialog', { name: 'Select Player B' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Niels Janssens/ }));
    assert.equal(screen.getByTestId('tray-uids').textContent, '1001,1003');
  });

  test('Pinning up to 3 players in CompareTray displays them in exact order in SquadCompareView and clears cleanly on club switch', async () => {
    const p1 = makePlayer({ id: 'p1', uid: 1001, name: 'Bram Peeters', position: 'ST (C)' });
    const p2 = makePlayer({ id: 'p2', uid: 1002, name: 'Kobe Maes', position: 'ST (C)' });
    const p3 = makePlayer({ id: 'p3', uid: 1003, name: 'Niels Janssens', position: 'D (C)' });

    function Harness({ players }: { players: PlayerRecord[] }) {
      const tray = useCompareTray();
      return (
        <div>
          <span data-testid="tray-uids">{tray.targets.map((t) => t.uid).join(',')}</span>
          <button
            type="button"
            onClick={() => {
              tray.toggle(buildCompareTargetFromSquadPlayer(p3, 'Zelzate'));
              tray.toggle(buildCompareTargetFromSquadPlayer(p1, 'Zelzate'));
              tray.toggle(buildCompareTargetFromSquadPlayer(p2, 'Zelzate'));
            }}
          >
            Pin Three
          </button>
          <SquadCompareView players={players} clubName="Zelzate" />
        </div>
      );
    }

    const { rerender } = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:zelzate" sessionResetNonce={1}>
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <Harness players={[p1, p2, p3]} />
          </CompareTrayProvider>
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pin Three' }));
    assert.equal(screen.getByTestId('tray-uids').textContent, '1003,1001,1002');
    assert.ok(screen.getByRole('button', { name: /Niels Janssens.*change Player A/ }));
    assert.ok(screen.getByRole('button', { name: /Bram Peeters.*change Player B/ }));
    assert.ok(screen.getByRole('button', { name: /Kobe Maes.*change Player C/ }));

    // Switching clubs resets CompareTray cleanly with no stale player slots
    const newP1 = makePlayer({ id: 'n1', uid: 2001, name: 'Bukayo Saka', position: 'AM (R)' });
    const newP2 = makePlayer({ id: 'n2', uid: 2002, name: 'Martin Odegaard', position: 'AM (C)' });

    rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:arsenal" sessionResetNonce={2}>
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <Harness players={[newP1, newP2]} />
          </CompareTrayProvider>
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await waitFor(
      () => {
        assert.equal(screen.getByTestId('tray-uids').textContent, '');
      },
      { timeout: 5000 },
    );
    assert.ok(screen.getByRole('button', { name: /Bukayo Saka.*change Player A/ }));
    assert.ok(screen.getByRole('button', { name: /Martin Odegaard.*change Player B/ }));
    assert.equal(screen.queryByRole('button', { name: /Niels Janssens/ }), null);
  });

  test('Mixing a scouted shortlist target and a squad player renders cleanly in SquadCompareView including Attributes table', () => {
    const squadPlayer = makePlayer({
      id: 'p1',
      uid: 1001,
      name: 'Bram Peeters',
      position: 'ST (C)',
    });
    const shortlistTarget = makeShortlistTarget({
      uid: 9001,
      name: 'Lukas De Vries',
      primaryPosition: 'ST (C)',
    });

    function Harness() {
      const tray = useCompareTray();
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              tray.toggle(shortlistTarget);
              tray.toggle(buildCompareTargetFromSquadPlayer(squadPlayer, 'Zelzate'));
            }}
          >
            Pin Mixed
          </button>
          <SquadCompareView players={[squadPlayer]} clubName="Zelzate" />
        </div>
      );
    }

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:zelzate" sessionResetNonce={1}>
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <Harness />
          </CompareTrayProvider>
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pin Mixed' }));

    assert.ok(screen.getByRole('button', { name: /Lukas De Vries.*Shortlist.*change Player A/ }));
    assert.ok(screen.getByRole('button', { name: /Bram Peeters.*change Player B/ }));

    // Switch to Attributes tab and verify full attribute table renders both players
    fireEvent.click(screen.getByRole('tab', { name: 'Attributes' }));
    const table = screen.getByRole('table', { name: 'Player attributes comparison' });
    const finishingRow = within(table).getByText('Finishing').closest('tr');
    assert.ok(finishingRow, 'Expected Finishing row in attributes table');
    assert.ok(within(finishingRow).getByText('17'));
    assert.ok(within(finishingRow).getByText('16'));
  });

  test('SquadAnalyticsTable hides floating SelectionCompareDock on Squad -> Compare and restores it on Players', async () => {
    const p1 = makePlayer({ id: 'p1', uid: 1001, name: 'Bram Peeters', position: 'ST (C)' });
    const p2 = makePlayer({ id: 'p2', uid: 1002, name: 'Kobe Maes', position: 'ST (C)' });

    function Harness() {
      const tray = useCompareTray();
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              tray.toggle(buildCompareTargetFromSquadPlayer(p1, 'Zelzate'));
              tray.toggle(buildCompareTargetFromSquadPlayer(p2, 'Zelzate'));
            }}
          >
            Seed Tray
          </button>
          <SquadAnalyticsTable players={[p1, p2]} clubName="Zelzate" onSelectPlayer={() => {}} />
        </div>
      );
    }

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:zelzate" sessionResetNonce={1}>
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <Harness />
          </CompareTrayProvider>
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));
    await waitFor(
      () => {
        assert.ok(screen.getByText('Compare Tray (2/3)'));
      },
      { timeout: 5000 },
    );

    // Switch to Squad -> Compare: floating dock should be hidden
    fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
    await waitFor(
      () => {
        assert.equal(screen.queryByText('Compare Tray (2/3)'), null);
      },
      { timeout: 5000 },
    );
    await waitFor(
      () => {
        assert.ok(screen.getByText('Compare Tray Synced (2/3)'));
      },
      { timeout: 5000 },
    );

    // Switch back to Squad -> Players: floating dock reappears with synced players
    fireEvent.click(screen.getByRole('tab', { name: 'Players' }));
    await waitFor(
      () => {
        assert.ok(screen.getByText('Compare Tray (2/3)'));
      },
      { timeout: 5000 },
    );
  });

  test('Shortlist VS Starter opens unified SelectionCompareDock sheet with starter pairing, 4 tabs, shortlist verdict context, and actions', () => {
    const starter = makePlayer({
      id: 'st-1',
      uid: 1001,
      name: 'Bram Peeters',
      position: 'ST (C)',
      wagePw: 850,
    });
    const target = makeShortlistTarget({
      uid: 9001,
      name: 'Lukas De Vries',
      primaryPosition: 'ST (C)',
      currentWagePw: 700,
      demandedWageEur: 700,
    });
    const unknownWageTarget = makeShortlistTarget({
      uid: 9002,
      name: 'Unknown Wage Striker',
      primaryPosition: 'ST (C)',
      currentWagePw: 0,
      demandedWageEur: 0,
    });
    const adviceMap = new Map<number, ShortlistTargetAdvice>([
      [target.uid, makeShortlistAdvice(target, starter)],
      [unknownWageTarget.uid, makeShortlistAdvice(unknownWageTarget, starter)],
    ]);

    let openedCardUid: number | null = null;
    let toggledTrackUid: number | null = null;

    function Harness() {
      const tray = useCompareTray();
      return (
        <div>
          <button type="button" onClick={() => tray.openTargetComparison(target)}>
            VS Starter Known
          </button>
          <button type="button" onClick={() => tray.openTargetComparison(unknownWageTarget)}>
            VS Starter Unknown Wage
          </button>
          <SelectionCompareDock
            auditPlayers={[starter]}
            shortlistAdviceByUid={adviceMap}
            trackedTargets={[]}
            onOpenTargetCard={(t) => {
              openedCardUid = t.uid;
            }}
            onToggleTrack={(t) => {
              toggledTrackUid = t.uid;
            }}
            onAskAnalyst={() => {}}
          />
        </div>
      );
    }

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:zelzate" sessionResetNonce={1}>
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <Harness />
          </CompareTrayProvider>
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'VS Starter Known' }));

    const sheet = screen.getByRole('dialog', { name: 'Multi-player comparison' });
    assert.ok(within(sheet).getByText('Lukas De Vries vs Bram Peeters'));
    assert.ok(within(sheet).getByRole('tab', { name: 'Head-to-Head' }));
    assert.ok(within(sheet).getByRole('tab', { name: 'Radar' }));
    assert.ok(within(sheet).getByRole('tab', { name: 'Pizza %' }));
    assert.ok(within(sheet).getByRole('tab', { name: 'Bars' }));

    // Shortlist verdict context + exact signed wage delta
    assert.ok(within(sheet).getByText('Deal / Budget Gate'));
    assert.ok(within(sheet).getByText('£1.2M est.'));
    assert.ok(
      within(sheet).getByText('Faster and sharper finisher than current starter on lower wages.'),
    );
    assert.ok(within(sheet).getByText('-£150/wk'));

    // Track and Open Full Card actions remain wired
    fireEvent.click(within(sheet).getByRole('button', { name: '+ Track' }));
    assert.equal(toggledTrackUid, 9001);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Open Full Card' }));
    assert.equal(openedCardUid, 9001);

    // Unknown target wage never displays fake savings
    fireEvent.click(screen.getByRole('button', { name: 'VS Starter Unknown Wage' }));
    const sheet2 = screen.getByRole('dialog', { name: 'Multi-player comparison' });
    assert.ok(within(sheet2).getByText('Wage gap unknown'));
  });

  test('RecruitmentWorkspace removes the duplicate CompareTargetModal path while AppOverlays keeps ReplacementCompareOverlay', () => {
    const recruitmentSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/RecruitmentWorkspace.tsx'),
      'utf8',
    );
    assert.doesNotMatch(recruitmentSrc, /CompareTargetModal/);
    assert.equal(
      fs.existsSync(
        path.resolve(process.cwd(), 'src/components/recruitment/CompareTargetModal.tsx'),
      ),
      false,
    );

    const overlaysSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/shell/AppOverlays.tsx'),
      'utf8',
    );
    assert.match(overlaysSrc, /ReplacementCompareOverlay/);
  });

  test('R880 WCAG 2.2 SC 2.4.3: Clear Tray, + 3rd, and Remove third player preserve keyboard focus', () => {
    const squad = [
      makePlayer({ id: 'p-1', uid: 1001, name: 'Bram Peeters' }),
      makePlayer({ id: 'p-2', uid: 1002, name: 'Joris Vermeulen' }),
      makePlayer({ id: 'p-3', uid: 1003, name: 'Niels De Smet' }),
    ];

    function SeededCompareHarness() {
      const { setTargets } = useCompareTray();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              setTargets([
                buildCompareTargetFromSquadPlayer(squad[0], 'KVV Zelzate'),
                buildCompareTargetFromSquadPlayer(squad[1], 'KVV Zelzate'),
              ])
            }
          >
            Seed Tray
          </button>
          <SquadCompareView players={squad} clubName="KVV Zelzate" />
        </div>
      );
    }

    render(
      <WorkspaceSessionProvider clubKey="kvv-zelzate" isDemoMode={false} sessionResetNonce={0}>
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <SeededCompareHarness />
          </CompareTrayProvider>
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // 1. Seed tray and click Clear Tray -> focuses Player A slot
    fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));
    const clearTrayBtn = screen.getByRole('button', { name: 'Clear Tray' });
    activateAndAssertFocusPreserved(clearTrayBtn, {
      label: 'activating Clear Tray',
      expectTarget: (el) => /change Player A/i.test(el.textContent ?? ''),
      expectedDescription: 'Player A comparison slot button',
    });

    // 2. Click + 3rd -> focuses Player C picker button
    const addThirdBtn = screen.getByRole('button', { name: 'Add 3rd player to comparison' });
    activateAndAssertFocusPreserved(addThirdBtn, {
      label: 'activating + 3rd player button',
      expectTarget: (el) => /change Player C/i.test(el.textContent ?? ''),
      expectedDescription: 'Player C picker button',
    });

    // 3. Click Remove third player -> restores focus to + 3rd button
    const removeThirdBtn = screen.getByRole('button', { name: 'Remove third player' });
    activateAndAssertFocusPreserved(removeThirdBtn, {
      label: 'activating Remove third player',
      expectTarget: (el) => el.getAttribute('aria-label') === 'Add 3rd player to comparison',
      expectedDescription: '+ 3rd player button',
    });
  });
});
