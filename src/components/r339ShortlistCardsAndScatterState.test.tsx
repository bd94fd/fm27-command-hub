/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentSquad } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { ShortlistView } from './recruitment/ShortlistView';
import { InteractiveScatterExplorer } from './charts/SquadScatterAndPlannerCharts';
import { SquadAnalyticsTable } from './SquadAnalyticsTable';
import { mergeRecruitmentTargets } from './shell/AppMainContent';
import { evaluateInGameShortlist } from '../utils/shortlistAdviceEngine';
import { buildSquadTransferAudit } from '../utils/transferAudit';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ShortlistRecord } from '../types/fm27';

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 901,
    name: 'Nico Williams',
    age: 24,
    nationality: 'ESP',
    primaryPosition: 'AM (RL)',
    secondaryPositions: ['ST'],
    currentClub: 'Athletic Club',
    personality: 'Balanced',
    currentWagePw: 180_000,
    transferValue: 49_000_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 30,
    expires: '30/06/2029',
    demandedWageEur: 220_000,
    shortlistOrigin: 'in_game_shortlist',
    attributes: {
      pace: 18,
      acceleration: 18,
      stamina: 15,
      dribbling: 17,
      offTheBall: 14,
      passing: 15,
      finishing: 14,
      decisions: 14,
      workRate: 14,
      firstTouch: 15,
    },
    ...overrides,
  };
}

describe('R339: 2-column stacked shortlist cards and unified scatter state', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('ShortlistView renders 2-column desktop grids (3 columns only at 2xl), stacked verdict headers, and no .fm backticks', () => {
    const squad = makeComponentSquad();
    const target = makeTarget();
    const finances = {
      balance: 2_000_000,
      wageBudgetWeekly: 40_000,
      wagePayrollWeekly: 38_000,
      transferBudgetRemaining: 1_000_000,
      currencySymbol: '£' as const,
    };
    const audit = buildSquadTransferAudit(squad, '2026-11-15', finances);
    const shortlistAudit = evaluateInGameShortlist({
      shortlistTargets: [target],
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: finances.transferBudgetRemaining,
    });

    const customShortlists: ShortlistRecord[] = [
      {
        id: 'sl-custom',
        name: 'Summer Targets',
        description: 'Priority wingers',
        playerIds: [String(target.uid), squad[0].id],
        createdAt: '2026-11-15T10:00:00.000Z',
      },
    ];

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={shortlistAudit}
            players={squad}
            shortlists={customShortlists}
            trackedTargets={[]}
            compareTrayTargets={[]}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // 1. Subtitle explanation inside MetricInfoPopover has no literal backticks around .fm
    const infoTrigger = screen.getByRole('button', { name: 'About Your In-Game FM27 Shortlist' });
    fireEvent.click(infoTrigger);
    const subtitleText =
      (document.querySelector('[role="dialog"]')?.textContent ?? '') +
      (container.textContent ?? '');
    assert.ok(subtitleText.includes('Pulled strictly from your .fm save shortlist'));
    assert.ok(!subtitleText.includes('`.fm`'));
    fireEvent.click(infoTrigger);

    // 2. Main shortlist card grid uses 2 columns on md/lg/xl and 3 columns only at 2xl
    const mainCard = screen.getByRole('button', { name: 'Nico Williams' }).closest('article');
    assert.ok(mainCard, 'expected main shortlist card article');
    const mainGrid = mainCard.parentElement;
    assert.ok(mainGrid?.className.includes('md:grid-cols-2'));
    assert.ok(mainGrid?.className.includes('2xl:grid-cols-3'));
    assert.ok(!mainGrid?.className.includes('lg:grid-cols-3'));

    // 3. Stacked header: checkbox + player name sit in a flex row above the verdict badge row
    const headerStack = mainCard.firstElementChild;
    assert.ok(headerStack?.className.includes('space-y-1.5'));
    assert.equal(headerStack?.children.length, 2);
    assert.ok(headerStack?.children[0]?.textContent?.includes('Nico Williams'));
    assert.ok(headerStack?.children[1]?.textContent?.includes(shortlistAudit.items[0].tierLabel));

    // 4. Custom shortlist card grid also uses md:grid-cols-2 2xl:grid-cols-3 and stacked headers
    fireEvent.click(screen.getByRole('button', { name: /Summer Targets/i }));
    const customCard = screen.getByRole('button', { name: 'Nico Williams' }).closest('article');
    assert.ok(customCard, 'expected custom shortlist card article');
    const customGrid = customCard.parentElement;
    assert.ok(customGrid?.className.includes('md:grid-cols-2'));
    assert.ok(customGrid?.className.includes('2xl:grid-cols-3'));
    assert.ok(!customGrid?.className.includes('lg:grid-cols-3'));
    assert.ok(customCard.firstElementChild?.className.includes('space-y-1.5'));

    // 5. Empty state copy has no literal backticks around .fm
    const emptyShortlistAudit = evaluateInGameShortlist({
      shortlistTargets: [],
      squadPlayers: squad,
      audit,
    });
    const { container: emptyContainer } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={emptyShortlistAudit}
            players={squad}
            shortlists={[]}
            trackedTargets={[]}
            compareTrayTargets={[]}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );
    const emptyText = emptyContainer.textContent ?? '';
    assert.ok(emptyText.includes('updated .fm file in the Hub tab'));
    assert.ok(!emptyText.includes('`.fm`'));
  });

  test('mergeRecruitmentTargets unifies tracked, hydrated, and imported scouting targets by numeric uid and normalized lowercase name', () => {
    const tracked = makeTarget({ uid: 101, name: 'Nico Williams', currentClub: 'Tracked Club' });
    const hydratedDupUid = makeTarget({ uid: 101, name: 'N. Williams', currentClub: 'Dup UID' });
    const hydratedUnique = makeTarget({
      uid: 202,
      name: 'Benjamin Sesko',
      currentClub: 'RB Leipzig',
    });
    const importedDupName = makeTarget({
      uid: 999901,
      name: '  benjamin sesko ',
      shortlistOrigin: 'scouting_view_import',
    });
    const importedUnique = makeTarget({
      uid: 999902,
      name: 'Martin Zubimendi',
      primaryPosition: 'DM',
      currentClub: 'Real Sociedad',
      shortlistOrigin: 'scouting_view_import',
    });

    const merged = mergeRecruitmentTargets(
      [tracked],
      [hydratedDupUid, hydratedUnique],
      [importedDupName, importedUnique],
    );

    assert.deepEqual(
      merged.map((t) => t.name),
      ['Nico Williams', 'Benjamin Sesko', 'Martin Zubimendi'],
    );
    assert.equal(merged[0].currentClub, 'Tracked Club');

    // Guardrail: AppMainContent passes shortlistOverlayTargets (merging tracked, hydrated, imported)
    // to SquadAnalyticsTable so imported scouting targets show immediately in the scatter overlay.
    const appMainSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/shell/AppMainContent.tsx'),
      'utf8',
    );
    assert.match(
      appMainSrc,
      /mergeRecruitmentTargets\(\s*trackedTargets,\s*hydratedRecruitmentTargets,\s*importedScoutingTargets,\s*\)/,
    );
  });

  test('InteractiveScatterExplorer shows FilteredEmptyState with active filters and working Reset Filters in both Chart and List modes', () => {
    const outfieldOnlySquad = makeComponentSquad().filter((p) => !p.position.includes('GK'));
    const importedTarget = makeTarget({
      uid: 888,
      name: 'Imported Winger',
      primaryPosition: 'AM (R)',
      shortlistOrigin: 'scouting_view_import',
    });

    render(
      <CurrencyProvider currencySymbol="£">
        <InteractiveScatterExplorer
          players={outfieldOnlySquad}
          recruitmentTargets={[importedTarget]}
        />
      </CurrencyProvider>,
    );

    // Imported target count appears immediately on the overlay button
    const overlayBtn = screen.getByRole('button', { name: /Overlay Shortlist Targets \(1\)/i });
    assert.equal(overlayBtn.hasAttribute('disabled'), false);

    // Enable overlay and choose match-only axis -> existing non-blocking notice remains visible
    fireEvent.click(overlayBtn);
    const xSelect = screen.getByLabelText('Select X axis metric') as HTMLSelectElement;
    fireEvent.change(xSelect, { target: { value: 'xGPer90' } });
    assert.ok(
      screen.getByText(/Shortlist targets are hidden on/i),
      'match-only axis notice must remain intact',
    );

    // Filter to GK (zero matches in outfield-only squad) -> FilteredEmptyState in Chart mode
    fireEvent.click(screen.getByRole('button', { name: 'GK' }));
    const chartEmpty = screen.getByTestId('filtered-empty-state');
    assert.ok(chartEmpty.textContent?.includes('No players match the current scatter filters'));
    assert.ok(chartEmpty.textContent?.includes('Position: GK'));
    assert.ok(screen.getByRole('button', { name: 'Reset Filters' }));

    // Switch to Ranked List mode -> FilteredEmptyState also appears in List mode
    fireEvent.click(screen.getByRole('tab', { name: /Ranked List/i }));
    const listEmpty = screen.getByTestId('filtered-empty-state');
    assert.ok(listEmpty.textContent?.includes('No players match the current scatter filters'));
    assert.ok(listEmpty.textContent?.includes('Position: GK'));

    // Click Reset Filters -> restores default axes/position and shows players again
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    assert.equal(screen.queryByTestId('filtered-empty-state'), null);
    assert.equal(
      (screen.getByLabelText('Select X axis metric') as HTMLSelectElement).value,
      'pace',
    );
    assert.equal(
      (screen.getByLabelText('Select Y axis metric') as HTMLSelectElement).value,
      'stamina',
    );
  });

  test('SquadAnalyticsTable preserves scatter state across sub-tab switches and resets on snapshotResetNonce change', async () => {
    const squad = makeComponentSquad();
    const target = makeTarget({ uid: 777, name: 'Overlay Target', primaryPosition: 'ST' });

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadAnalyticsTable
            players={squad}
            recruitmentTargets={[target]}
            snapshotResetNonce={0}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Switch to Analytics sub-tab
    fireEvent.click(screen.getByRole('tab', { name: /Analytics/i }));
    await waitFor(() => {
      assert.ok(screen.getByLabelText('Select X axis metric'));
    });

    // Mutate all 5 lifted scatter state fields
    fireEvent.change(screen.getByLabelText('Select X axis metric'), {
      target: { value: 'passing' },
    });
    fireEvent.change(screen.getByLabelText('Select Y axis metric'), {
      target: { value: 'decisions' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'MID' }));
    fireEvent.click(screen.getByRole('button', { name: /Overlay Shortlist Targets/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Starters' }));

    // Switch away to Players (table) and Compare, then back to Analytics
    fireEvent.click(screen.getByRole('tab', { name: /Players/i }));
    assert.equal(screen.queryByLabelText('Select X axis metric'), null);

    fireEvent.click(screen.getByRole('tab', { name: /Compare/i }));
    fireEvent.click(screen.getByRole('tab', { name: /Analytics/i }));

    await waitFor(() => {
      assert.ok(screen.getByLabelText('Select X axis metric'));
    });

    // All 5 lifted state fields persist
    assert.equal(
      (screen.getByLabelText('Select X axis metric') as HTMLSelectElement).value,
      'passing',
    );
    assert.equal(
      (screen.getByLabelText('Select Y axis metric') as HTMLSelectElement).value,
      'decisions',
    );
    assert.equal(
      screen
        .getByRole('button', { name: /Overlay Shortlist Targets/i })
        .getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      screen.getByRole('button', { name: 'Starters' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.ok(screen.getByRole('button', { name: 'MID' }).className.includes('bg-emerald-500/20'));

    // Increment snapshotResetNonce (simulating a new save load) -> scatter state resets to defaults
    rerender(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadAnalyticsTable
            players={squad}
            recruitmentTargets={[target]}
            snapshotResetNonce={1}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    await waitFor(() => {
      assert.equal(
        (screen.getByLabelText('Select X axis metric') as HTMLSelectElement).value,
        'pace',
      );
    });
    assert.equal(
      (screen.getByLabelText('Select Y axis metric') as HTMLSelectElement).value,
      'stamina',
    );
    assert.equal(
      screen
        .getByRole('button', { name: /Overlay Shortlist Targets/i })
        .getAttribute('aria-pressed'),
      'false',
    );
    assert.equal(
      screen.getByRole('button', { name: 'Squad Avg' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.ok(screen.getByRole('button', { name: 'ALL' }).className.includes('bg-emerald-500/20'));
  });

  test('R695: remounting SquadAnalyticsTable on key={snapshotResetNonce} resets search and filters while preserving saved squadView preference', async () => {
    const squad = makeComponentSquad();
    const target = makeTarget({ uid: 778, name: 'Overlay Target 2', primaryPosition: 'ST' });

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadAnalyticsTable
            key={0}
            players={squad}
            recruitmentTargets={[target]}
            snapshotResetNonce={0}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Enter search text on Players tab
    const searchInput = screen.getByPlaceholderText(/Search player/i) as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'ZZZ-NO-MATCH' } });
    assert.equal(searchInput.value, 'ZZZ-NO-MATCH');

    // Switch to Analytics tab (persists squadView='analytics' in browserViewStorage)
    fireEvent.click(screen.getByRole('tab', { name: /Analytics/i }));
    await waitFor(() => {
      assert.ok(screen.getByLabelText('Select X axis metric'));
    });
    fireEvent.change(screen.getByLabelText('Select X axis metric'), {
      target: { value: 'passing' },
    });

    // Remount with incremented key (simulating AppMainContent key={snapshotResetNonce})
    rerender(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadAnalyticsTable
            key={1}
            players={squad}
            recruitmentTargets={[target]}
            snapshotResetNonce={1}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Durable squadView ('analytics') is preserved while scatterState resets to default
    await waitFor(() => {
      assert.equal(
        (screen.getByLabelText('Select X axis metric') as HTMLSelectElement).value,
        'pace',
      );
    });

    // Switch back to Players tab and confirm search input was reset
    fireEvent.click(screen.getByRole('tab', { name: /Players/i }));
    const resetSearch = screen.getByPlaceholderText(/Search player/i) as HTMLInputElement;
    assert.equal(resetSearch.value, '');
  });
});
