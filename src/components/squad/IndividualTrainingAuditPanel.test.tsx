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
import { makeComponentPlayer } from '../../test/componentFixtures';
import type { PlayerRecord } from '../../types/fm27';
import { SquadTrainingView } from './SquadTrainingView';
import { OverviewTab } from '../player-detail/OverviewTab';
import { analyzePlayerCard } from '../../utils/playerCardAnalysis';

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

    // Clicking and keyboard-activating a row invokes onSelectPlayer
    const rashfordRow = screen.getByRole('button', {
      name: /Inspect Marcus Rashford individual training details/i,
    });
    fireEvent.click(rashfordRow);
    fireEvent.keyDown(rashfordRow, { key: 'Enter' });
    assert.equal(selected.length, 2);
    assert.equal(selected[0].id, 'p-rashford');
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

    const overflowChip = within(traitCell as HTMLElement).getByText(/^\+\d+ more$/);
    const chipTitle = overflowChip.getAttribute('title') ?? '';
    assert.ok(chipTitle.length > 0, 'Expected +N more chip to include hidden trait tooltip');

    // Desktop row should render exactly 2 inline trait pills + 1 overflow chip = 3 spans
    const desktopSpans = traitCell.querySelectorAll('span');
    assert.equal(desktopSpans.length, 3);

    // Mobile card keeps all trait pills without +N more truncation
    const mobileCardsContainer = container.querySelector('.md\\:hidden.space-y-3');
    assert.ok(mobileCardsContainer !== null, 'Mobile stacked cards container should render');
    assert.equal(within(mobileCardsContainer as HTMLElement).queryByText(/^\+\d+ more$/), null);

    // R646: zero rounded-full semantic status pills on desktop or mobile (all traits/intensity use rounded-md StatusBadge)
    const roundedFullBadges = Array.from(container.querySelectorAll('span.rounded-full')).filter(
      (el) => el.textContent && el.textContent.trim().length > 0,
    );
    assert.deepEqual(
      roundedFullBadges.map((el) => el.textContent?.trim()),
      [],
      'Expected 0 rounded-full text status pills in IndividualTrainingAuditPanel; use <StatusBadge> (rounded-md)',
    );
  });
});
