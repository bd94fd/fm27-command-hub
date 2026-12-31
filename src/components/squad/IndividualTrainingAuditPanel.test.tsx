/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
import { makeComponentPlayer } from '../../test/componentFixtures';
import type { PlayerRecord } from '../../types/fm27';
import { SquadTrainingView } from './SquadTrainingView';
import { IndividualTrainingAuditPanel } from './IndividualTrainingAuditPanel';
import { OverviewTab } from '../player-detail/OverviewTab';
import { PlayerDetailModal } from '../PlayerDetailModal';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { analyzePlayerCard } from '../../utils/playerCardAnalysis';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../../utils/usageSignals';

function makeAuditSquad(): PlayerRecord[] {
  return [
    makeComponentPlayer({
      id: 'p-rashford',
      uid: 101,
      name: 'Marcus Rashford',
      position: 'STC',
      ipRole: 'Inside Forward',
      age: 27,
      status: 'Injured',
      squadUnit: 'First Team',
      individualTrainingIntensity: 'double',
      weakerFootTraining: true,
      traits: ['Shoots From Distance'],
      attributes: {
        finishing: 16,
        composure: 15,
        firstTouch: 11,
        decisions: 12,
        longShots: 10,
        technique: 14,
        naturalFitness: 9,
        pace: 17,
        acceleration: 17,
        stamina: 13,
        offTheBall: 15,
        dribbling: 15,
      },
    }),
    makeComponentPlayer({
      id: 'p-modric',
      uid: 102,
      name: 'Luka Modric',
      position: 'MC',
      ipRole: 'Deep-Lying Playmaker',
      age: 33,
      status: 'Starter',
      squadUnit: 'First Team',
      individualTrainingIntensity: 'double',
      traits: [],
      attributes: {
        passing: 17,
        decisions: 16,
        composure: 16,
        vision: 16,
        technique: 16,
        firstTouch: 16,
        stamina: 10,
        pace: 9,
        naturalFitness: 10,
      },
    }),
    makeComponentPlayer({
      id: 'p-youth',
      uid: 103,
      name: 'Kobbie Mainoo',
      position: 'MC',
      ipRole: 'Central Midfielder',
      age: 19,
      status: 'Youth',
      squadUnit: 'U21',
      individualTrainingIntensity: 'normal',
      traits: [],
      attributes: {
        passing: 14,
        decisions: 13,
        composure: 14,
        firstTouch: 14,
        stamina: 14,
        naturalFitness: 16,
      },
    }),
  ];
}

function stubMobileViewportMedia(harness: ComponentTestHarness, matchesMobile: boolean): void {
  harness.window.matchMedia = ((query: string) => ({
    matches: matchesMobile && query.includes('max-width: 767px'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof harness.window.matchMedia;
}

describe('SquadTrainingView Individual Focus & Traits tab and OverviewTab sync (R519)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('defaults to Team Schedule & Mentoring and switches to Individual Focus & Traits with filters and row activation', async () => {
    const players = makeAuditSquad();
    const selected: PlayerRecord[] = [];

    render(
      <SquadTrainingView
        players={players}
        saveDate="15/02/2027"
        upcomingFixtures={[]}
        activeInjuries={[
          {
            playerUid: 101,
            playerName: 'Marcus Rashford',
            typeName: 'Ankle sprain',
            date: null,
            severity: 'Moderate',
            cause: null,
            kind: 'injury',
          },
        ]}
        onSelectPlayer={(p) => selected.push(p)}
      />,
    );

    // Default view is Team Schedule & Mentoring
    const viewSwitcher = screen.getByRole('group', { name: 'Squad Training Views' });
    const teamBtn = within(viewSwitcher).getByRole('button', {
      name: 'Team Schedule & Mentoring',
    });
    const individualBtn = within(viewSwitcher).getByRole('button', {
      name: 'Individual Focus & Traits',
    });
    assert.equal(teamBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(individualBtn.getAttribute('aria-pressed'), 'false');
    assert.ok(screen.getByText(/7-Day Training Planner/i));

    // Summary strip displays live counts
    assert.ok(screen.getByText(/2 Intensity Alerts/i));
    assert.ok(screen.getByText(/3 Players Audited/i));

    // Switch to Individual Focus & Traits view
    fireEvent.click(individualBtn);
    assert.equal(individualBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(teamBtn.getAttribute('aria-pressed'), 'false');

    const table = await waitFor(() => screen.getByRole('table'));
    assert.ok(within(table).getByText('Marcus Rashford'));
    assert.ok(within(table).getByText('Luka Modric'));
    assert.ok(within(table).getByText('Kobbie Mainoo'));
    assert.ok(within(table).getByText('Double intensity · Weaker foot'));
    assert.ok(within(table).getByText('Lower to Half · Injured'));
    assert.ok(within(table).getByText('Lower to Normal · Age 33'));
    assert.ok(within(table).getByText('+ Places Shots'));
    assert.ok(within(table).getByText('- Shoots From Distance'));

    // Toggle Flagged Only
    const flaggedBtn = screen.getByRole('button', { name: /Flagged Only/i });
    fireEvent.click(flaggedBtn);
    assert.equal(flaggedBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(within(table).getByText('Marcus Rashford'));
    assert.ok(within(table).getByText('Luka Modric'));
    assert.equal(within(table).queryByText('Kobbie Mainoo'), null);

    // Filter to U21 / Youth while Flagged Only is active -> empty filter state + Reset filters
    fireEvent.click(screen.getByRole('button', { name: 'U21 / Youth' }));
    assert.ok(screen.getByText(/No players match the current audit filters/i));
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    assert.ok(within(screen.getByRole('table')).getByText('Kobbie Mainoo'));

    // Search by trait
    const searchInput = screen.getByLabelText('Search player, focus, or trait');
    fireEvent.change(searchInput, { target: { value: 'Places Shots' } });
    assert.ok(within(screen.getByRole('table')).getByText('Marcus Rashford'));
    assert.equal(within(screen.getByRole('table')).queryByText('Kobbie Mainoo'), null);

    // Desktop <tr> preserves native row + 6 cell semantics; Player cell button fires once and row click fires once
    const filteredTable = screen.getByRole('table');
    const bodyRows = within(filteredTable)
      .getAllByRole('row')
      .filter((tr) => tr.closest('tbody') !== null);
    assert.equal(bodyRows.length, 1);
    assert.equal(bodyRows[0].getAttribute('role'), null);
    assert.equal(bodyRows[0].getAttribute('tabindex'), null);
    assert.equal(bodyRows[0].getAttribute('aria-label'), null);
    const rowHeader = within(bodyRows[0]).getByRole('rowheader');
    assert.equal(rowHeader.tagName, 'TH');
    assert.equal(rowHeader.getAttribute('scope'), 'row');
    assert.match(rowHeader.className, /\bfont-normal\b/);
    assert.match(rowHeader.className, /\btext-left\b/);
    const cells = within(bodyRows[0]).getAllByRole('cell');
    assert.equal(cells.length, 5);

    const playerBtn = within(rowHeader).getByRole('button', {
      name: /Marcus Rashford.*inspect individual training details/i,
    });
    fireEvent.click(playerBtn);
    assert.equal(selected.length, 1, 'Player button click must stop propagation and fire once');
    assert.equal(selected[0].id, 'p-rashford');

    // Clicking a non-button cell background still triggers row selection once
    fireEvent.click(cells[0]);
    assert.equal(selected.length, 2);
    assert.equal(selected[1].id, 'p-rashford');

    // Clicking an intensity or trait popover pill inside the row does not fire row selection
    const intensityPill = within(cells[2]).getByRole('button', {
      name: /Explain Marcus Rashford intensity audit: Lower to Half · Injured/i,
    });
    assert.equal(intensityPill.getAttribute('title'), null);
    fireEvent.click(intensityPill);
    assert.equal(selected.length, 2, 'Opening intensity popover must not fire onSelectPlayer');
    const intensityDialog = screen.getByRole('dialog', {
      name: /Marcus Rashford — Lower to Half · Injured/i,
    });
    assert.match(intensityDialog.textContent ?? '', /injured/i);
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(
      screen.queryByRole('dialog', { name: /Marcus Rashford — Lower to Half · Injured/i }),
      null,
    );
    assert.equal(document.activeElement, intensityPill);
  });

  test('R649: omits Player button and row click handler when onSelectPlayer is not provided', () => {
    const players = makeAuditSquad();
    render(<IndividualTrainingAuditPanel players={players} activeInjuries={[]} />);

    const table = screen.getByRole('table');
    const bodyRows = within(table)
      .getAllByRole('row')
      .filter((tr) => tr.closest('tbody') !== null);
    assert.equal(bodyRows.length, 3);
    const firstRowHeader = within(bodyRows[0]).getByRole('rowheader');
    assert.equal(firstRowHeader.getAttribute('scope'), 'row');
    const firstRowCells = within(bodyRows[0]).getAllByRole('cell');
    assert.equal(firstRowCells.length, 5);
    assert.equal(within(firstRowHeader).queryByRole('button'), null);
    assert.ok(within(firstRowHeader).getByText('Marcus Rashford'));
  });

  test('R649: OverviewTab training popovers open without native title and Escape closes only the popover inside PlayerDetailModal', () => {
    const players = makeAuditSquad();
    const rashford = players[0];
    let modalClosed = 0;

    render(
      <CompareTrayProvider>
        <PlayerDetailModal
          player={rashford}
          squadPlayers={players}
          activeInjuries={[
            {
              playerUid: 101,
              playerName: 'Marcus Rashford',
              typeName: 'Ankle sprain',
            },
          ]}
          shortlists={[]}
          isManagedClubPlayer
          onClose={() => {
            modalClosed += 1;
          }}
          onAddRecruitment={() => undefined}
          onAddToShortlist={() => undefined}
        />
      </CompareTrayProvider>,
    );

    const modalDialog = screen.getByRole('dialog', {
      name: 'Player profile for Marcus Rashford',
    });
    const mismatchBtn = within(modalDialog).getByRole('button', {
      name: /Explain intensity mismatch: Lower to Half · Injured/i,
    });
    assert.equal(mismatchBtn.getAttribute('title'), null);
    fireEvent.click(mismatchBtn);

    const popoverDialog = screen.getByRole('dialog', { name: 'Lower to Half · Injured' });
    assert.match(popoverDialog.textContent ?? '', /injured/i);

    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: 'Lower to Half · Injured' }), null);
    assert.equal(modalClosed, 0, 'Escape on popover must not close PlayerDetailModal');
    assert.ok(screen.getByRole('dialog', { name: 'Player profile for Marcus Rashford' }));
    assert.equal(document.activeElement, mismatchBtn);

    const learnBtn = within(modalDialog).getByRole('button', {
      name: /Explain learn trait Places Shots/i,
    });
    assert.equal(learnBtn.getAttribute('title'), null);
    fireEvent.click(learnBtn);
    assert.ok(screen.getByRole('dialog', { name: 'Learn: Places Shots' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: 'Learn: Places Shots' }), null);
    assert.equal(modalClosed, 0);
    assert.equal(document.activeElement, learnBtn);
  });

  test('OverviewTab renders synced intensity alert and trait recommendations inside Development & Training card', () => {
    const players = makeAuditSquad();
    const rashford = players[0];
    const analysis = analyzePlayerCard(rashford, players, null, undefined, '15/02/2027', [
      { playerUid: 101, playerName: 'Marcus Rashford', typeName: 'Ankle sprain' },
    ]);

    render(
      <OverviewTab
        player={rashford}
        analysis={analysis}
        cardIntel={null}
        shortlistUpgrades={[]}
        onClose={() => undefined}
      />,
    );

    assert.ok(screen.getByText(/Development & Training/i));
    assert.ok(screen.getByText(/Live Plan: Double intensity · Weaker foot/i));
    assert.ok(screen.getByText('Lower to Half · Injured'));
    assert.ok(screen.getByText('+ Places Shots'));
    assert.ok(screen.getByText('- Shoots From Distance'));
  });

  test('R535: Squad Unit Filter buttons enforce 44px minimum width and height on mobile', async () => {
    const players = makeAuditSquad();

    const { container } = render(
      <SquadTrainingView
        players={players}
        saveDate="15/02/2027"
        upcomingFixtures={[]}
        activeInjuries={[]}
      />,
    );

    const viewSwitcher = screen.getByRole('group', { name: 'Squad Training Views' });
    const individualBtn = within(viewSwitcher).getByRole('button', {
      name: 'Individual Focus & Traits',
    });
    fireEvent.click(individualBtn);

    const filterGroup = await waitFor(() => {
      const el = container.querySelector('[role="group"][aria-label="Squad Unit Filter"]');
      assert.ok(el !== null, 'Squad Unit Filter group should render');
      return el;
    });

    const unitButtons = Array.from(filterGroup.querySelectorAll('button'));
    assert.equal(unitButtons.length, 3);
    for (const button of unitButtons) {
      assert.ok(
        button.className.includes('min-h-[44px]'),
        `Expected min-h-[44px] on unit button "${button.textContent?.trim()}"`,
      );
      assert.ok(
        button.className.includes('min-w-[44px]'),
        `Expected min-w-[44px] on unit button "${button.textContent?.trim()}"`,
      );
      assert.ok(
        button.className.includes('desktop-shell:min-h-[36px]'),
        `Expected desktop-shell:min-h-[36px] on unit button "${button.textContent?.trim()}"`,
      );
    }
  });

  test('R593: caps desktop inline trait pills to 2 with +N more tooltip chip while keeping all pills on mobile cards', async () => {
    const richTraitPlayer = makeComponentPlayer({
      id: 'p-traits',
      uid: 201,
      name: 'Bukayo Saka',
      position: 'AMR',
      ipRole: 'Inside Forward',
      age: 24,
      status: 'Starter',
      squadUnit: 'First Team',
      individualTrainingIntensity: 'normal',
      traits: ['Shoots From Distance', 'Dwells On Ball'],
      attributes: {
        finishing: 16,
        composure: 16,
        passing: 16,
        vision: 16,
        technique: 17,
        firstTouch: 16,
        decisions: 15,
        longShots: 9,
        pace: 17,
        acceleration: 17,
        dribbling: 17,
        offTheBall: 16,
        flair: 16,
        stamina: 15,
        naturalFitness: 15,
      },
    });

    const { container } = render(
      <SquadTrainingView
        players={[richTraitPlayer]}
        saveDate="15/02/2027"
        upcomingFixtures={[]}
        activeInjuries={[]}
      />,
    );

    const viewSwitcher = screen.getByRole('group', { name: 'Squad Training Views' });
    fireEvent.click(
      within(viewSwitcher).getByRole('button', { name: 'Individual Focus & Traits' }),
    );

    const table = await waitFor(() => screen.getByRole('table'));
    const traitCell = table.querySelector('tbody tr td:last-child');
    assert.ok(traitCell !== null, 'Desktop trait cell should render');

    const overflowBtn = within(traitCell as HTMLElement).getByRole('button', {
      name: /Show \d+ more trait recommendations for Bukayo Saka/i,
    });
    assert.match(overflowBtn.textContent ?? '', /^\+\d+ more$/);
    assert.equal(overflowBtn.getAttribute('title'), null);

    // Desktop row should render exactly 2 inline trait pill buttons + 1 overflow button = 3 buttons
    const desktopTraitButtons = traitCell.querySelectorAll('button');
    assert.equal(desktopTraitButtons.length, 3);
    for (const btn of desktopTraitButtons) {
      assert.equal(btn.getAttribute('title'), null);
    }

    // Opening +N more reveals the hidden traits and rationales in a dialog and restores focus on Escape
    fireEvent.click(overflowBtn);
    const overflowDialog = screen.getByRole('dialog', {
      name: /Additional traits for Bukayo Saka/i,
    });
    assert.ok((overflowDialog.textContent ?? '').length > 0);
    assert.ok(overflowDialog.querySelectorAll('li').length >= 1);
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(
      screen.queryByRole('dialog', { name: /Additional traits for Bukayo Saka/i }),
      null,
    );
    assert.equal(document.activeElement, overflowBtn);

    // R646: zero rounded-full semantic status pills on desktop
    const desktopRoundedFullBadges = Array.from(
      container.querySelectorAll('span.rounded-full, button.rounded-full'),
    ).filter((el) => el.textContent && el.textContent.trim().length > 0);
    assert.deepEqual(
      desktopRoundedFullBadges.map((el) => el.textContent?.trim()),
      [],
      'Expected 0 rounded-full text status pills in IndividualTrainingAuditPanel desktop view; use rounded-md pills',
    );

    // Switch to mobile viewport: mobile card keeps all trait pills as accessible buttons without +N more truncation
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });
    stubMobileViewportMedia(harness, true);
    const mobileView = render(
      <IndividualTrainingAuditPanel players={[richTraitPlayer]} activeInjuries={[]} />,
    );
    const mobileCardsContainer = screen.getByTestId('individual-training-audit-mobile-cards');
    assert.equal(within(mobileCardsContainer).queryByText(/^\+\d+ more$/), null);
    const mobileTraitButtons = Array.from(
      mobileCardsContainer.querySelectorAll('button') as Iterable<HTMLButtonElement>,
    ).filter((btn) => /^[+-]\s/.test(btn.textContent?.trim() ?? ''));
    assert.ok(mobileTraitButtons.length >= 3, 'Mobile card should expose all trait pill buttons');
    for (const btn of mobileTraitButtons) {
      assert.equal(btn.getAttribute('title'), null);
    }

    const mobileRoundedFullBadges = Array.from(
      mobileView.container.querySelectorAll('span.rounded-full, button.rounded-full'),
    ).filter((el) => el.textContent && el.textContent.trim().length > 0);
    assert.deepEqual(
      mobileRoundedFullBadges.map((el) => el.textContent?.trim()),
      [],
      'Expected 0 rounded-full text status pills in IndividualTrainingAuditPanel mobile view; use rounded-md pills',
    );
  });

  test('R649: mobile stacked cards open intensity and trait popovers in MobileSheetFrame', () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });
    stubMobileViewportMedia(harness, true);

    const players = makeAuditSquad();
    render(
      <IndividualTrainingAuditPanel
        players={[players[0]]}
        activeInjuries={[
          {
            playerUid: 101,
            playerName: 'Marcus Rashford',
            typeName: 'Ankle sprain',
          },
        ]}
      />,
    );

    const mobileCards = screen.getByTestId('individual-training-audit-mobile-cards');
    assert.ok(mobileCards !== null);

    const mobileIntensityBtn = within(mobileCards).getByRole('button', {
      name: /Explain Marcus Rashford intensity audit: Lower to Half · Injured/i,
    });
    assert.equal(mobileIntensityBtn.getAttribute('title'), null);
    fireEvent.click(mobileIntensityBtn);
    const sheet = screen.getByRole('dialog', {
      name: /Marcus Rashford — Lower to Half · Injured/i,
    });
    assert.match(sheet.textContent ?? '', /injured/i);
  });

  test('R762: mounts persistent quiet FilterResultsStatus live region and updates on unit, flagged, and search filters without nesting Reset filters', () => {
    const players = makeAuditSquad();
    render(<IndividualTrainingAuditPanel players={players} activeInjuries={[]} />);

    const statusRegion = screen.getByTestId('individual-training-audit-filter-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.textContent, '', 'Live region must stay quiet on initial mount');

    // Switch squad unit filter -> announces updated count
    const unitGroup = screen.getByRole('group', { name: 'Squad Unit Filter' });
    fireEvent.click(within(unitGroup).getByRole('button', { name: 'U21 / Youth' }));
    assert.match(
      statusRegion.textContent ?? '',
      /^\d+ players? match the current audit filters\.$/,
    );

    // Toggle Flagged Only -> updates announcement
    fireEvent.click(screen.getByRole('button', { name: 'Flagged Only' }));
    assert.ok((statusRegion.textContent ?? '').length > 0);

    // Search with zero matches -> announces zero-match message and keeps Reset filters outside live region
    const searchInput = screen.getByLabelText('Search player, focus, or trait');
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-such-player' } });
    assert.equal(statusRegion.textContent, '0 players match the current audit filters.');

    const resetBtn = screen.getByRole('button', { name: 'Reset filters' });
    assert.equal(
      statusRegion.contains(resetBtn),
      false,
      'Reset filters button must stay outside FilterResultsStatus',
    );
    assert.equal(
      statusRegion.querySelectorAll('button').length,
      0,
      'No interactive buttons may sit inside role="status"',
    );

    // Clicking Reset filters restores full squad and updates announcement
    fireEvent.click(resetBtn);
    assert.match(
      statusRegion.textContent ?? '',
      new RegExp(`^${players.length} players match the current audit filters\\.$`),
    );
  });

  test('R812: enforces 44px landscape touch targets on table player buttons and wraps Squad Unit Filter at 200% zoom', () => {
    const players = makeAuditSquad();
    render(
      <IndividualTrainingAuditPanel
        players={players}
        activeInjuries={[]}
        onSelectPlayer={() => {}}
      />,
    );

    const unitGroup = screen.getByRole('group', { name: 'Squad Unit Filter' });
    assert.match(unitGroup.className, /\bflex-wrap\b/);
    assert.match(unitGroup.className, /\bmax-w-full\b/);
    assert.ok(unitGroup.parentElement);
    assert.match(unitGroup.parentElement.className, /\bmin-w-0\b/);
    assert.match(unitGroup.parentElement.className, /\bmax-w-full\b/);

    const table = screen.getByRole('table');
    const playerBtns = within(table)
      .getAllByRole('button')
      .filter((btn) => (btn.textContent ?? '').includes('inspect individual training details'));
    assert.equal(playerBtns.length, players.length);
    for (const btn of playerBtns) {
      assert.ok(btn.classList.contains('min-h-[44px]'));
      assert.ok(btn.classList.contains('desktop-shell:min-h-[36px]'));
      assert.ok(btn.classList.contains('py-1'));
    }
  });

  test('R849: emits training_audit_filtered across unit, flagged_only, boolean search transitions (no raw query or keystroke floods), reset, and respects opt-out', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    try {
      await initTelemetry(
        { posthogKey: 'phc_r849_training_audit' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const players = makeAuditSquad();
      render(
        <IndividualTrainingAuditPanel
          players={players}
          activeInjuries={[]}
          onSelectPlayer={() => {}}
        />,
      );

      // Unit switch
      fireEvent.click(screen.getByRole('button', { name: 'U21 / Youth' }));
      // Flagged Only toggle
      fireEvent.click(screen.getByRole('button', { name: 'Flagged Only' }));
      // Search presence transitions: multiple keystrokes emit only once for non-empty, once for clear
      const searchInput = screen.getByLabelText('Search player, focus, or trait');
      fireEvent.change(searchInput, { target: { value: 'R' } });
      fireEvent.change(searchInput, { target: { value: 'Rashford' } });
      fireEvent.change(searchInput, { target: { value: 'zzzz-no-match' } });
      // Reset filters button (visible because 0 matches)
      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
      // Clear search transition from non-empty back to empty
      fireEvent.change(searchInput, { target: { value: 'Modric' } });
      fireEvent.change(searchInput, { target: { value: '' } });

      assert.deepEqual(
        captured.map((entry) => ({ event: entry.event, props: entry.properties })),
        [
          {
            event: 'training_audit_filtered',
            props: {
              control: 'unit',
              unit: 'u21',
              flagged_only: false,
              has_search: false,
              result_count: 1,
              app_version: '1.0.0',
            },
          },
          {
            event: 'training_audit_filtered',
            props: {
              control: 'flagged_only',
              unit: 'u21',
              flagged_only: true,
              has_search: false,
              result_count: 0,
              app_version: '1.0.0',
            },
          },
          {
            event: 'training_audit_filtered',
            props: {
              control: 'search',
              unit: 'u21',
              flagged_only: true,
              has_search: true,
              result_count: 0,
              app_version: '1.0.0',
            },
          },
          {
            event: 'training_audit_filtered',
            props: {
              control: 'reset',
              unit: 'all',
              flagged_only: false,
              has_search: false,
              result_count: 3,
              app_version: '1.0.0',
            },
          },
          {
            event: 'training_audit_filtered',
            props: {
              control: 'search',
              unit: 'all',
              flagged_only: false,
              has_search: true,
              result_count: 1,
              app_version: '1.0.0',
            },
          },
          {
            event: 'training_audit_filtered',
            props: {
              control: 'search',
              unit: 'all',
              flagged_only: false,
              has_search: false,
              result_count: 3,
              app_version: '1.0.0',
            },
          },
        ],
      );
      assert.equal(JSON.stringify(captured).includes('Rashford'), false);
      assert.equal(JSON.stringify(captured).includes('Modric'), false);

      // Opt-out suppresses events
      captured.length = 0;
      setUsageSignalsEnabled(false);
      fireEvent.click(screen.getByRole('button', { name: 'First Team' }));
      assert.equal(captured.length, 0);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R880 WCAG 2.2 SC 2.4.3: empty-state Reset filters hands focus back to the search input', () => {
    const players = makeAuditSquad();
    render(<IndividualTrainingAuditPanel players={players} activeInjuries={[]} />);

    const searchInput = screen.getByLabelText('Search player, focus, or trait') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-player-match' } });

    const resetBtn = screen.getByRole('button', { name: 'Reset filters' });
    activateAndAssertFocusPreserved(resetBtn, {
      label: 'activating IndividualTrainingAuditPanel Reset filters',
      expectTarget: (el) => el === searchInput,
      expectedDescription: 'individual training audit search input',
    });
    assert.equal(searchInput.value, '');
  });

  test('mounts only the active responsive tree across desktop and mobile viewports', () => {
    const players = makeAuditSquad();
    render(<IndividualTrainingAuditPanel players={players} activeInjuries={[]} />);

    assert.ok(screen.getByTestId('individual-training-audit-desktop-table'));
    assert.equal(screen.queryByTestId('individual-training-audit-mobile-cards'), null);

    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });
    stubMobileViewportMedia(harness, true);
    render(<IndividualTrainingAuditPanel players={players} activeInjuries={[]} />);

    assert.ok(screen.getByTestId('individual-training-audit-mobile-cards'));
    assert.equal(screen.queryByTestId('individual-training-audit-desktop-table'), null);
    assert.equal(screen.queryByRole('table'), null);
  });

  test('windows desktop rows to 25 and mobile cards to 10 with Show more / Show all, 44px targets, and filter resets', () => {
    const largeSquad: PlayerRecord[] = Array.from({ length: 60 }, (_, idx) =>
      makeComponentPlayer({
        id: `p-audit-${idx + 1}`,
        uid: 5001 + idx,
        name: `Audit Player ${idx + 1}`,
        position: 'MC',
        ipRole: 'Central Midfielder',
        age: idx < 35 ? 24 : 19,
        status: idx < 35 ? 'Starter' : 'Youth',
        squadUnit: idx < 35 ? 'First Team' : 'U21',
        individualTrainingIntensity: idx % 2 === 0 ? 'double' : 'normal',
        attributes: {
          passing: 14,
          decisions: 13,
          composure: 14,
          firstTouch: 14,
          stamina: 14,
          naturalFitness: idx % 2 === 0 ? 8 : 15,
        },
      }),
    );

    // Desktop viewport: capped at 25 rows initially
    render(<IndividualTrainingAuditPanel players={largeSquad} activeInjuries={[]} />);

    const getDesktopRowCount = () =>
      screen.getByTestId('individual-training-audit-desktop-table').querySelectorAll('tbody tr')
        .length;

    assert.equal(getDesktopRowCount(), 25);
    const pagination = screen.getByTestId('individual-training-audit-pagination');
    assert.match(pagination.textContent ?? '', /Showing 25 of 60 players/);
    const showMoreBtn = within(pagination).getByRole('button', { name: 'Show 25 more' });
    const showAllBtn = within(pagination).getByRole('button', { name: 'Show all (60)' });
    for (const btn of [showMoreBtn, showAllBtn]) {
      assert.ok(btn.className.includes('min-h-[44px]'));
      assert.ok(btn.className.includes('desktop-shell:min-h-[36px]'));
    }

    // Expand one page -> 50 rows, remaining 10 hides Show all
    fireEvent.click(showMoreBtn);
    assert.equal(getDesktopRowCount(), 50);
    assert.ok(screen.getByRole('button', { name: 'Show 10 more' }));
    assert.equal(screen.queryByRole('button', { name: /Show all \(/i }), null);

    // Changing unit filter resets window to 25 and FilterResultsStatus announces full match count (35)
    const unitGroup = screen.getByRole('group', { name: 'Squad Unit Filter' });
    fireEvent.click(within(unitGroup).getByRole('button', { name: 'First Team' }));
    assert.equal(getDesktopRowCount(), 25);
    assert.equal(
      screen.getByTestId('individual-training-audit-filter-status').textContent,
      '35 players match the current audit filters.',
    );

    // Show all expands all 35 rows and hides pagination
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    assert.equal(getDesktopRowCount(), 35);
    assert.equal(screen.queryByTestId('individual-training-audit-pagination'), null);

    // Search query change resets window back to 25 when switched back to All
    fireEvent.click(within(unitGroup).getByRole('button', { name: 'All' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show all (60)' }));
    assert.equal(getDesktopRowCount(), 60);
    const searchInput = screen.getByLabelText('Search player, focus, or trait');
    fireEvent.change(searchInput, { target: { value: 'Audit Player' } });
    assert.equal(getDesktopRowCount(), 25);

    // Mobile viewport: capped at MOBILE_LIST_PAGE_SIZE (10) cards
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });
    stubMobileViewportMedia(harness, true);
    render(<IndividualTrainingAuditPanel players={largeSquad.slice(0, 25)} activeInjuries={[]} />);

    const getMobileCardCount = () =>
      screen.getByTestId('individual-training-audit-mobile-cards').children.length;
    assert.equal(getMobileCardCount(), 10);
    const mobilePagination = screen.getByTestId('individual-training-audit-pagination');
    assert.match(mobilePagination.textContent ?? '', /Showing 10 of 25 players/);
    fireEvent.click(within(mobilePagination).getByRole('button', { name: 'Show 10 more' }));
    assert.equal(getMobileCardCount(), 20);
    fireEvent.click(screen.getByRole('button', { name: 'Show 5 more' }));
    assert.equal(getMobileCardCount(), 25);
    assert.equal(screen.queryByTestId('individual-training-audit-pagination'), null);
  });

  test('WCAG 2.2 SC 2.5.3: desktop row buttons preserve visible position, name, and role in accessible name without aria-label override', () => {
    const players = makeAuditSquad();
    render(
      <IndividualTrainingAuditPanel
        players={players}
        activeInjuries={[]}
        onSelectPlayer={() => {}}
      />,
    );

    const table = screen.getByRole('table');
    const bodyRows = within(table)
      .getAllByRole('row')
      .filter((tr) => tr.closest('tbody') !== null);
    assert.equal(bodyRows.length, players.length);

    for (const tr of bodyRows) {
      const playerCell = within(tr).getByRole('rowheader');
      const playerBtn = within(playerCell).getByRole('button');
      assert.equal(
        playerBtn.getAttribute('aria-label'),
        null,
        'Desktop row button must not override visible text with aria-label',
      );
      const srOnly = playerBtn.querySelector('.sr-only');
      assert.ok(srOnly, 'Expected trailing .sr-only action context inside desktop row button');
      assert.equal(srOnly.textContent, ', inspect individual training details');

      const visibleParts = Array.from(playerBtn.querySelectorAll('span:not(.sr-only), div'))
        .filter((el) => el.children.length === 0)
        .map((el) => (el.textContent ?? '').trim())
        .filter(Boolean);
      assert.equal(visibleParts.length, 3, 'Expected visible position code, player name, and role');
      const fullName = (playerBtn.textContent ?? '').replace(/\s+/g, ' ').trim();
      const expectedPrefix = visibleParts.join('');
      assert.ok(
        fullName.replace(/\s+/g, '').startsWith(expectedPrefix.replace(/\s+/g, '')),
        `Expected accessible name "${fullName}" to start with visible label "${visibleParts.join(' ')}"`,
      );
      assert.ok(fullName.endsWith(', inspect individual training details'));
    }
  });

  test('WCAG 2.2 SC 2.4.3: desktop and mobile pagination hand focus to first newly revealed player button or search-input fallback', () => {
    const makeLargeSquad = (count: number): PlayerRecord[] =>
      Array.from({ length: count }, (_, idx) =>
        makeComponentPlayer({
          id: `focus-p-${idx + 1}`,
          uid: 4000 + idx,
          name: `Focus Player ${String(idx + 1).padStart(2, '0')}`,
          position: 'MC',
          ipRole: 'Central Midfielder',
          age: 24,
          status: 'Starter',
          squadUnit: 'First Team',
          individualTrainingIntensity: 'normal',
          traits: [],
          attributes: {
            passing: 14,
            decisions: 14,
            composure: 14,
            firstTouch: 14,
            stamina: 14,
            naturalFitness: 14,
          },
        }),
      );

    // 1. Desktop with onSelectPlayer: Show more (final page) and Show all focus first newly revealed player button
    const squad60 = makeLargeSquad(60);
    const desktopAllRender = render(
      <IndividualTrainingAuditPanel
        players={squad60}
        activeInjuries={[]}
        onSelectPlayer={() => {}}
      />,
    );

    const getDesktopPlayerButtons = () =>
      Array.from(
        screen.getByTestId('individual-training-audit-desktop-table').querySelectorAll('tbody tr'),
      ).map((tr) => within(within(tr as HTMLElement).getByRole('rowheader')).getByRole('button'));

    const showAllDesktopBtn = screen.getByRole('button', { name: 'Show all (60)' });
    activateAndAssertFocusPreserved(showAllDesktopBtn, {
      label: 'desktop Show all in IndividualTrainingAuditPanel',
      expectTarget: (active) => active === getDesktopPlayerButtons()[25],
      expectedDescription: 'first newly revealed desktop player button (row 26)',
    });
    assert.equal(screen.queryByTestId('individual-training-audit-pagination'), null);
    desktopAllRender.unmount();

    const squad30 = makeLargeSquad(30);
    const desktopFinalRender = render(
      <IndividualTrainingAuditPanel
        players={squad30}
        activeInjuries={[]}
        onSelectPlayer={() => {}}
      />,
    );
    const showFinalDesktopBtn = screen.getByRole('button', { name: 'Show 5 more' });
    activateAndAssertFocusPreserved(showFinalDesktopBtn, {
      label: 'desktop final Show more in IndividualTrainingAuditPanel',
      expectTarget: (active) => active === getDesktopPlayerButtons()[25],
      expectedDescription: 'first newly revealed desktop player button (row 26)',
    });
    assert.equal(screen.queryByTestId('individual-training-audit-pagination'), null);
    desktopFinalRender.unmount();

    // 2. Desktop without onSelectPlayer: falls back to search-input
    const desktopStaticRender = render(
      <IndividualTrainingAuditPanel players={squad30} activeInjuries={[]} />,
    );
    const desktopSearchInput = screen.getByLabelText('Search player, focus, or trait');
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show 5 more' }), {
      label: 'desktop final Show more without onSelectPlayer',
      expectTarget: (active) => active === desktopSearchInput,
      expectedDescription: 'search input fallback',
    });
    desktopStaticRender.unmount();

    // 3. Mobile with onSelectPlayer: Show all and final Show more focus first newly revealed mobile card button
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });
    stubMobileViewportMedia(harness, true);

    const squad25 = makeLargeSquad(25);
    const mobileAllRender = render(
      <IndividualTrainingAuditPanel
        players={squad25}
        activeInjuries={[]}
        onSelectPlayer={() => {}}
      />,
    );
    const getMobileCardButtons = () =>
      Array.from(screen.getByTestId('individual-training-audit-mobile-cards').children).map(
        (card) => (card as HTMLElement).querySelector('button') as HTMLButtonElement,
      );

    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show all (25)' }), {
      label: 'mobile Show all in IndividualTrainingAuditPanel',
      expectTarget: (active) => active === getMobileCardButtons()[10],
      expectedDescription: 'first newly revealed mobile player card button (card 11)',
    });
    assert.equal(screen.queryByTestId('individual-training-audit-pagination'), null);
    mobileAllRender.unmount();

    const squad15 = makeLargeSquad(15);
    const mobileFinalRender = render(
      <IndividualTrainingAuditPanel
        players={squad15}
        activeInjuries={[]}
        onSelectPlayer={() => {}}
      />,
    );
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show 5 more' }), {
      label: 'mobile final Show more in IndividualTrainingAuditPanel',
      expectTarget: (active) => active === getMobileCardButtons()[10],
      expectedDescription: 'first newly revealed mobile player card button (card 11)',
    });
    assert.equal(screen.queryByTestId('individual-training-audit-pagination'), null);
    mobileFinalRender.unmount();

    // 4. Mobile without onSelectPlayer: disabled mobile card button is skipped, falls back to search-input
    render(<IndividualTrainingAuditPanel players={squad15} activeInjuries={[]} />);
    const mobileSearchInput = screen.getByLabelText('Search player, focus, or trait');
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show 5 more' }), {
      label: 'mobile final Show more without onSelectPlayer',
      expectTarget: (active) => active === mobileSearchInput,
      expectedDescription: 'search input fallback',
    });
  });

  test('displays partial-coverage note and adapts Flagged Only empty state on Fast Sync and Squad View imports', () => {
    const cleanPlayer = makeComponentPlayer({
      id: 'audit-clean-1',
      name: 'Clean Starter',
      position: 'MC',
      status: 'Starter',
    });

    // 1. Fast Sync
    const { rerender } = render(
      <IndividualTrainingAuditPanel
        players={[cleanPlayer]}
        activeInjuries={[]}
        isFastSync
        importCoverage="full_save"
      />,
    );
    assert.ok(
      screen
        .getByTestId('individual-training-coverage-note')
        .textContent?.includes('Fast Sync skips global injuries'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Flagged Only' }));
    assert.equal(
      screen.queryByText(
        'No players in this unit currently have an unsafe training intensity mismatch.',
      ),
      null,
    );
    assert.ok(screen.getByText(/global injuries were skipped/i));

    // 2. Squad View
    rerender(
      <IndividualTrainingAuditPanel
        players={[cleanPlayer]}
        activeInjuries={[]}
        isFastSync={false}
        importCoverage="squad_view"
      />,
    );
    assert.ok(
      screen
        .getByTestId('individual-training-coverage-note')
        .textContent?.includes('Squad View omits active injuries'),
    );
    assert.equal(
      screen.queryByText(
        'No players in this unit currently have an unsafe training intensity mismatch.',
      ),
      null,
    );
    assert.ok(
      screen.getByText(
        /require active injuries and live training intensities from a full \.fm save/i,
      ),
    );

    // 3. Full save -> no coverage note, standard Flagged Only empty state
    rerender(
      <IndividualTrainingAuditPanel
        players={[cleanPlayer]}
        activeInjuries={[]}
        isFastSync={false}
        importCoverage="full_save"
      />,
    );
    assert.equal(screen.queryByTestId('individual-training-coverage-note'), null);
    assert.ok(
      screen.getByText(
        'No players in this unit currently have an unsafe training intensity mismatch.',
      ),
    );
  });
});
