import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createComponentTestHarness, fireEvent, render } from '../../test/domTestHarness';
import { JobMarketPanel } from './JobMarketPanel';
import type { JobVacancyEntry } from '../../types/fmSave';

const sampleJobs: JobVacancyEntry[] = [
  {
    clubUid: 401,
    club: 'Real Sociedad',
    league: 'La Liga',
    role: 'Manager',
    roleCode: 16,
    teamSlot: 0,
    leaguePosition: 7,
    advertisedDate: '2027-03-13',
    clubReputation: 8240,
    reputationDelta: 710,
    isStepUp: true,
    realismTier: 'Stretch',
    balance: 48_500_000,
    transferBudget: 22_000_000,
    wageBudgetWeekly: 1_800_000,
    visibleSquadStrength: 14.5,
    verifiedOpenManager: true,
  },
  {
    clubUid: 400,
    club: 'Aston Villa',
    league: 'Premier League',
    role: 'Manager',
    roleCode: 16,
    teamSlot: 0,
    leaguePosition: 8,
    advertisedDate: '2027-03-12',
    clubReputation: 8150,
    reputationDelta: 620,
    isStepUp: true,
    realismTier: 'Step-Up',
    balance: 64_200_000,
    transferBudget: 35_000_000,
    wageBudgetWeekly: 2_400_000,
    visibleSquadStrength: 14.2,
    verifiedOpenManager: true,
  },
  {
    clubUid: 402,
    club: 'PSV Eindhoven',
    league: 'Eredivisie',
    role: 'Manager',
    roleCode: 16,
    teamSlot: 0,
    leaguePosition: 2,
    advertisedDate: '2027-03-08',
    clubReputation: 7510,
    reputationDelta: -20,
    isStepUp: false,
    realismTier: 'Realistic',
    balance: 38_000_000,
    transferBudget: 16_500_000,
    wageBudgetWeekly: 1_100_000,
    visibleSquadStrength: 13.3,
    verifiedOpenManager: true,
  },
];

const currentClub = {
  clubName: 'KVV Zelzate',
  reputation: 7530,
  balance: 28_500_000,
  transferBudget: 11_200_000,
  wageBudgetWeekly: 1_300_000,
  leaguePosition: 6,
  visibleSquadStrength: 13.4,
};

describe('JobMarketPanel', () => {
  let harness: ReturnType<typeof createComponentTestHarness>;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders verified open manager table, Step-Up Only filter, Club Comparison, and Ask Analyst handoff', async () => {
    const prompts: string[] = [];
    const view = render(
      <JobMarketPanel
        jobVacancies={sampleJobs}
        currentClub={currentClub}
        onAskAnalyst={(p) => prompts.push(p)}
      />,
    );

    assert.ok(view.getByText('Verified Open First-Team Roles'));
    assert.ok(
      view.container.querySelector('section[aria-label="Career Job Market Advisor"]'),
      'Expected Career Job Market Advisor to render as a <section> landmark',
    );
    const currentRowsInitial = view.container.querySelectorAll('tbody tr[aria-current="true"]');
    assert.equal(currentRowsInitial.length, 1);
    assert.ok(
      currentRowsInitial[0].textContent?.includes('Real Sociedad'),
      'Expected initial selected row to carry aria-current="true"',
    );
    const comparisonTable = view.container.querySelector(
      'aside[aria-label="Club comparison"] table',
    );
    assert.ok(comparisonTable?.querySelector('caption.sr-only'));
    assert.equal(comparisonTable?.querySelectorAll('thead th[scope="col"]').length, 3);
    assert.ok(view.getAllByText('Real Sociedad').length >= 1);
    assert.ok(view.getByText('Aston Villa'));
    assert.ok(view.getByText('PSV Eindhoven'));

    // Toggle Step-Up Only -> hides PSV Eindhoven (delta -20)
    await act(async () => {
      fireEvent.click(view.getByText('Step-Up Only (2)'));
    });
    assert.equal(view.queryByText('PSV Eindhoven'), null);
    assert.ok(view.getByText('Aston Villa'));

    // Click Aston Villa row -> updates comparison panel, aria-current, & Ask Analyst button
    await act(async () => {
      fireEvent.click(view.getByText('Aston Villa'));
    });
    const currentRowsAfter = view.container.querySelectorAll('tbody tr[aria-current="true"]');
    assert.equal(currentRowsAfter.length, 1);
    assert.ok(currentRowsAfter[0].textContent?.includes('Aston Villa'));
    const askClubBtn = view.getByText('Ask Analyst About Aston Villa');
    await act(async () => {
      fireEvent.click(askClubBtn);
    });
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /Aston Villa/);

    // Sort by Balance and search
    await act(async () => {
      fireEvent.change(view.getByLabelText('Sort open manager jobs'), {
        target: { value: 'balance' },
      });
      fireEvent.change(view.getByLabelText('Filter club or league'), {
        target: { value: 'NonexistentClub' },
      });
    });
    assert.ok(view.getByText('No open manager roles match your filters'));
  });

  test('renders mobile cards cleanly when viewport is compact', async () => {
    harness.matchMedia.setMatches(() => true);
    const view = render(<JobMarketPanel jobVacancies={sampleJobs} currentClub={currentClub} />);
    assert.ok(view.getAllByText('Real Sociedad').length >= 1);
    assert.ok(view.getByText('Verified open first-team role · No active manager in save'));

    const pressedCards = view.container.querySelectorAll('button[aria-pressed="true"]');
    assert.ok(
      Array.from(pressedCards).some((btn) => btn.textContent?.includes('Real Sociedad')),
      'Expected active mobile job card to expose aria-pressed="true"',
    );
    const unpressedAstonVilla = Array.from(
      view.container.querySelectorAll('button[aria-pressed="false"]'),
    ).find((btn) => btn.textContent?.includes('Aston Villa'));
    assert.ok(
      unpressedAstonVilla,
      'Expected unselected mobile job card to expose aria-pressed="false"',
    );

    await act(async () => {
      fireEvent.click(unpressedAstonVilla);
    });
    assert.equal(unpressedAstonVilla.getAttribute('aria-pressed'), 'true');
  });

  test('renders informative Fast Sync and empty states', async () => {
    let importRequested = false;
    const fastView = render(
      <JobMarketPanel
        jobVacancies={[]}
        currentClub={currentClub}
        isFastSync
        onRequestImport={() => {
          importRequested = true;
        }}
      />,
    );
    assert.ok(fastView.getByText('Full Sync Required for Career Job Market'));
    await act(async () => {
      fireEvent.click(fastView.getByText('Run Full Sync'));
    });
    assert.equal(importRequested, true);
    fastView.unmount();

    const emptyView = render(
      <JobMarketPanel jobVacancies={[]} currentClub={currentClub} isFastSync={false} />,
    );
    assert.ok(emptyView.getByText('No Verified Open First-Team Manager Jobs'));
  });
});
