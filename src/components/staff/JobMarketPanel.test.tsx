import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createComponentTestHarness, fireEvent, render } from '../../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
import { JobMarketPanel } from './JobMarketPanel';
import type { JobVacancyEntry } from '../../types/fmSave';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';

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
    const rowHeaders = Array.from(
      comparisonTable?.querySelectorAll('tbody tr th[scope="row"]') ?? [],
    );
    assert.deepEqual(
      rowHeaders.map((el) => el.textContent?.trim()),
      [
        'Reputation',
        'Balance',
        'Transfer Budget',
        'Wage Budget',
        'League Position',
        'Visible Squad Strength',
      ],
    );
    for (const th of rowHeaders) {
      assert.match(th.className, /\bfont-normal\b/);
      assert.match(th.className, /\btext-left\b/);
    }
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

    // Click Reset Filters -> clears search and resets filter to All Open
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Reset Filters' }));
    });
    assert.equal(view.queryByText('No open manager roles match your filters'), null);
    assert.ok(view.getByText('PSV Eindhoven'));
    assert.ok(view.getAllByText('Aston Villa').length >= 1);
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

  test('paginates desktop rows at 25 and mobile cards at 10, preserves selectedJob across paging, and resets on filter/sort/search', async () => {
    const manyJobs: JobVacancyEntry[] = Array.from({ length: 60 }, (_, idx) => ({
      clubUid: 5000 + idx,
      club: `Market Club ${String(idx + 1).padStart(2, '0')}`,
      league: idx % 2 === 0 ? 'Premier League' : 'La Liga',
      role: 'Manager',
      roleCode: 16,
      teamSlot: 0,
      leaguePosition: (idx % 18) + 1,
      advertisedDate: '2027-03-13',
      clubReputation: 9000 - idx * 20,
      reputationDelta: idx < 40 ? 400 - idx * 5 : -100,
      isStepUp: idx < 40,
      realismTier: idx < 40 ? 'Step-Up' : 'Realistic',
      balance: 50_000_000 - idx * 250_000,
      transferBudget: 20_000_000 - idx * 100_000,
      wageBudgetWeekly: 1_500_000,
      visibleSquadStrength: 14.0,
      verifiedOpenManager: true,
    }));

    const desktopView = render(
      <JobMarketPanel jobVacancies={manyJobs} currentClub={currentClub} />,
    );
    const getJobTableRowCount = () =>
      desktopView.container.querySelector('table')?.querySelectorAll('tbody tr').length ?? 0;
    assert.equal(getJobTableRowCount(), 25);
    assert.ok(desktopView.getByTestId('job-market-pagination'));
    assert.ok(desktopView.getByText('Showing 25 of 60 jobs'));

    // Expand to 50 rows and select a job from page 2 (Market Club 30)
    await act(async () => {
      fireEvent.click(desktopView.getByRole('button', { name: 'Show 25 more' }));
    });
    assert.equal(getJobTableRowCount(), 50);

    await act(async () => {
      fireEvent.click(desktopView.getByText('Market Club 30'));
    });
    assert.ok(
      desktopView.container
        .querySelector('aside[aria-label="Club comparison"]')
        ?.textContent?.includes('Market Club 30'),
    );

    // Changing sort resets window back to 25 while keeping selectedJob synced in full rows
    await act(async () => {
      fireEvent.change(desktopView.getByLabelText('Sort open manager jobs'), {
        target: { value: 'balance' },
      });
    });
    assert.equal(getJobTableRowCount(), 25);
    assert.ok(
      desktopView.container
        .querySelector('aside[aria-label="Club comparison"]')
        ?.textContent?.includes('Market Club 30'),
      'Expected Club Comparison to keep selectedJob synced against full filtered rows',
    );

    // Show all (60) renders all rows and hides pagination footer
    await act(async () => {
      fireEvent.click(desktopView.getByRole('button', { name: 'Show all (60)' }));
    });
    assert.equal(getJobTableRowCount(), 60);
    assert.equal(desktopView.queryByTestId('job-market-pagination'), null);

    // Deferred search narrows rows cleanly and resets pagination
    await act(async () => {
      fireEvent.change(desktopView.getByLabelText('Filter club or league'), {
        target: { value: 'Market Club 05' },
      });
    });
    assert.equal(getJobTableRowCount(), 1);
    assert.ok(desktopView.getAllByText('Market Club 05').length >= 1);
    desktopView.unmount();

    // Mobile: caps initial cards at MOBILE_LIST_PAGE_SIZE (10)
    harness.matchMedia.setMatches(() => true);
    const mobileView = render(
      <JobMarketPanel jobVacancies={manyJobs.slice(0, 25)} currentClub={currentClub} />,
    );
    const countMobileJobCards = () =>
      Array.from(mobileView.container.querySelectorAll('button[aria-pressed]')).filter((btn) =>
        btn.textContent?.includes('Market Club'),
      ).length;
    assert.equal(countMobileJobCards(), 10);
    assert.ok(mobileView.getByText('Showing 10 of 25 jobs'));

    await act(async () => {
      fireEvent.click(mobileView.getByRole('button', { name: 'Show 10 more' }));
    });
    assert.equal(countMobileJobCards(), 20);

    await act(async () => {
      fireEvent.click(mobileView.getByRole('button', { name: 'Show 5 more' }));
    });
    assert.equal(countMobileJobCards(), 25);
    assert.equal(mobileView.queryByTestId('job-market-pagination'), null);
  });

  test('emits job_market_filtered and job_market_vacancy_selected with no-op guards and zero club names', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_job_market' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const view = render(<JobMarketPanel jobVacancies={sampleJobs} currentClub={currentClub} />);

      // Zero events on initial mount or search keystrokes
      assert.equal(captured.length, 0);
      await act(async () => {
        fireEvent.change(view.getByLabelText('Filter club or league'), {
          target: { value: 'Aston' },
        });
      });
      assert.equal(captured.length, 0);
      await act(async () => {
        fireEvent.change(view.getByLabelText('Filter club or league'), {
          target: { value: '' },
        });
      });

      // Realism filter chip emits job_market_filtered once; repeat click is a no-op
      const stepUpBtn = view.getByText('Step-Up Only (2)');
      await act(async () => {
        fireEvent.click(stepUpBtn);
      });
      await act(async () => {
        fireEvent.click(stepUpBtn);
      });
      const filterEvents = captured.filter((e) => e.event === 'job_market_filtered');
      assert.equal(filterEvents.length, 1);
      assert.equal(filterEvents[0]?.properties?.control, 'realism');
      assert.equal(filterEvents[0]?.properties?.filter, 'step_up');

      // Sort select emits job_market_filtered with control='sort'
      const sortSelect = view.getByLabelText('Sort open manager jobs');
      await act(async () => {
        fireEvent.change(sortSelect, { target: { value: 'transferBudget' } });
      });
      assert.equal(
        captured.filter((e) => e.event === 'job_market_filtered').at(-1)?.properties?.sort_by,
        'transferBudget',
      );

      // Selecting a different desktop row emits job_market_vacancy_selected; re-clicking same row is a no-op
      const sociedadRow = view
        .getAllByText('Real Sociedad')
        .map((el) => el.closest('tr'))
        .find((row): row is HTMLTableRowElement => row !== null);
      assert.ok(sociedadRow);
      await act(async () => {
        fireEvent.click(sociedadRow);
      });
      await act(async () => {
        fireEvent.click(sociedadRow);
      });
      const selectEvents = captured.filter((e) => e.event === 'job_market_vacancy_selected');
      assert.equal(selectEvents.length, 1);
      assert.equal(selectEvents[0]?.properties?.surface, 'desktop_row');
      assert.equal(selectEvents[0]?.properties?.realism_tier, 'Stretch');
      assert.equal(selectEvents[0]?.properties?.is_step_up, true);

      // Zero club or league names in telemetry
      assert.doesNotMatch(
        JSON.stringify(captured),
        /Real Sociedad|Aston Villa|PSV|Premier League|La Liga/i,
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('WCAG 2.2 SC 4.1.3: persistent FilterResultsStatus stays quiet on mount and announces filter, search, sort, zero-match, and pagination updates across desktop and mobile', async () => {
    const pagedJobs: JobVacancyEntry[] = Array.from({ length: 28 }, (_, i) => ({
      clubUid: 6000 + i,
      club: `Club ${String(i + 1).padStart(2, '0')}`,
      league: i % 2 === 0 ? 'Premier League' : 'La Liga',
      role: 'Manager',
      roleCode: 16,
      teamSlot: 0,
      leaguePosition: (i % 18) + 1,
      advertisedDate: '2027-03-13',
      clubReputation: 7000 + i * 50,
      reputationDelta: i < 14 ? 200 : -50,
      isStepUp: i < 14,
      realismTier: i < 14 ? 'Step-Up' : 'Realistic',
      balance: 20_000_000 + i * 1_000_000,
      transferBudget: 10_000_000 + i * 500_000,
      wageBudgetWeekly: 500_000 + i * 10_000,
      visibleSquadStrength: 13.5,
      verifiedOpenManager: true,
    }));

    const view = render(<JobMarketPanel jobVacancies={pagedJobs} currentClub={currentClub} />);
    const statusRegion = view.getByTestId('job-market-filter-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.textContent, '', 'Live region must stay quiet on initial mount');

    // Pagination button stays outside live region and updates announcement
    const showMoreBtn = view.getByRole('button', { name: /Show 3 more/i });
    assert.equal(statusRegion.contains(showMoreBtn), false);
    await act(async () => {
      fireEvent.click(showMoreBtn);
    });
    assert.match(statusRegion.textContent ?? '', /28 open manager jobs shown/i);

    // Sort change resets window to 25 and announces new sort order
    await act(async () => {
      fireEvent.change(view.getByLabelText('Sort open manager jobs'), {
        target: { value: 'balance' },
      });
    });
    assert.match(
      statusRegion.textContent ?? '',
      /Showing 25 of 28 open manager jobs, sorted by Balance/i,
    );

    // Search yielding zero matches announces empty state and keeps Reset Filters outside live region
    await act(async () => {
      fireEvent.change(view.getByLabelText('Filter club or league'), {
        target: { value: 'NoSuchClubXYZ' },
      });
    });
    assert.equal(statusRegion.textContent, 'No open manager roles match your filters.');
    const resetBtn = view.getByRole('button', { name: 'Reset Filters' });
    assert.equal(statusRegion.contains(resetBtn), false);

    // Reset announces restored count
    await act(async () => {
      fireEvent.click(resetBtn);
    });
    assert.match(statusRegion.textContent ?? '', /Showing 25 of 28 open manager jobs/i);
    view.unmount();

    // Mobile card layout keeps quiet-on-mount live region and announces filter/pagination updates
    harness.matchMedia.setMatches(() => true);
    const mobileView = render(
      <JobMarketPanel jobVacancies={pagedJobs} currentClub={currentClub} />,
    );
    const mobileStatus = mobileView.getByTestId('job-market-filter-status');
    assert.equal(mobileStatus.getAttribute('role'), 'status');
    assert.equal(mobileStatus.textContent, '');
    await act(async () => {
      fireEvent.click(mobileView.getByRole('button', { name: /Show 10 more/i }));
    });
    assert.match(mobileStatus.textContent ?? '', /Showing 20 of 28 open manager jobs/i);
  });

  test('WCAG 2.2 SC 2.4.3: preserves focus when job-market-pagination Show more / Show all unmounts on desktop and mobile', () => {
    const makePagedJobs = (count: number): JobVacancyEntry[] =>
      Array.from({ length: count }, (_, i) => ({
        clubUid: 800 + i,
        club: `Vacancy Club ${i + 1}`,
        league: 'Premier League',
        role: 'Manager',
        roleCode: 16,
        teamSlot: 0,
        leaguePosition: (i % 18) + 1,
        advertisedDate: '2027-03-13',
        clubReputation: 9000 - i * 10,
        reputationDelta: 200 - i * 5,
        isStepUp: i < 10,
        realismTier: i < 10 ? 'Step-Up' : 'Realistic',
        balance: 30_000_000,
        transferBudget: 15_000_000,
        wageBudgetWeekly: 900_000,
        visibleSquadStrength: 13.5,
        verifiedOpenManager: true,
      }));

    // 1. Desktop: Show more (final page) hands focus to first newly revealed table row
    const desktopMore = render(
      <JobMarketPanel jobVacancies={makePagedJobs(28)} currentClub={currentClub} />,
    );
    const showMoreBtn = desktopMore.getByRole('button', { name: 'Show 3 more' });
    activateAndAssertFocusPreserved(showMoreBtn, {
      label: 'JobMarketPanel desktop Show more (final page)',
      expectTarget: (el) => el.textContent?.includes('Vacancy Club 26') ?? false,
      expectedDescription: 'first newly revealed desktop job row (Vacancy Club 26)',
    });
    assert.equal(desktopMore.queryByTestId('job-market-pagination') === null, true);
    desktopMore.unmount();

    // 2. Desktop: Show all hands focus to first newly revealed table row
    const desktopAll = render(
      <JobMarketPanel jobVacancies={makePagedJobs(55)} currentClub={currentClub} />,
    );
    const showAllBtn = desktopAll.getByRole('button', { name: 'Show all (55)' });
    activateAndAssertFocusPreserved(showAllBtn, {
      label: 'JobMarketPanel desktop Show all',
      expectTarget: (el) => el.textContent?.includes('Vacancy Club 26') ?? false,
      expectedDescription: 'first newly revealed desktop job row (Vacancy Club 26)',
    });
    assert.equal(desktopAll.queryByTestId('job-market-pagination') === null, true);
    desktopAll.unmount();

    // 3. Mobile: Show more (final page) hands focus to first newly revealed job card
    harness.matchMedia.setMatches(() => true);
    const mobileMore = render(
      <JobMarketPanel jobVacancies={makePagedJobs(15)} currentClub={currentClub} />,
    );
    const mobileShowMoreBtn = mobileMore.getByRole('button', { name: 'Show 5 more' });
    activateAndAssertFocusPreserved(mobileShowMoreBtn, {
      label: 'JobMarketPanel mobile Show more (final page)',
      expectTarget: (el) => el.textContent?.includes('Vacancy Club 11') ?? false,
      expectedDescription: 'first newly revealed mobile job card (Vacancy Club 11)',
    });
    assert.equal(mobileMore.queryByTestId('job-market-pagination') === null, true);
    mobileMore.unmount();
  });

  test('emits job_market_filtered with control reset preserving sort_by and post-reset result_count without club names', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_job_market_reset_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      const view = render(<JobMarketPanel jobVacancies={sampleJobs} currentClub={currentClub} />);

      // Change sort to balance, filter to Step-Up Only, and search for a nonexistent club
      await act(async () => {
        fireEvent.change(view.getByLabelText('Sort open manager jobs'), {
          target: { value: 'balance' },
        });
        fireEvent.click(view.getByText('Step-Up Only (2)'));
        fireEvent.change(view.getByLabelText('Filter club or league'), {
          target: { value: 'NoSuchClubXYZ' },
        });
      });

      assert.ok(view.getByText('No open manager roles match your filters'));

      await act(async () => {
        fireEvent.click(view.getByRole('button', { name: 'Reset Filters' }));
      });

      const resetEvents = captured
        .filter((e) => e.event === 'job_market_filtered' && e.properties?.control === 'reset')
        .map((e) => e.properties);
      assert.deepEqual(resetEvents, [
        {
          app_version: '1.0.0',
          control: 'reset',
          filter: 'all',
          sort_by: 'balance',
          has_search: false,
          result_count: sampleJobs.length,
        },
      ]);

      // Filter-only empty state (Rebuilding has 0 matches) -> reset emits control: 'reset'
      await act(async () => {
        fireEvent.click(view.getByRole('button', { name: /^Rebuilding\b/i }));
      });
      await act(async () => {
        fireEvent.click(view.getByRole('button', { name: 'Reset Filters' }));
      });
      const resetEventsAfter = captured
        .filter((e) => e.event === 'job_market_filtered' && e.properties?.control === 'reset')
        .map((e) => e.properties);
      assert.equal(resetEventsAfter.length, 2);
      assert.equal(resetEventsAfter[1]?.sort_by, 'balance');
      assert.equal(resetEventsAfter[1]?.result_count, sampleJobs.length);

      // Privacy check: zero club or search strings in captured payloads
      const serialized = JSON.stringify(captured);
      assert.equal(serialized.includes('NoSuchClubXYZ'), false);
      assert.equal(serialized.includes('Aston Villa'), false);
      assert.equal(serialized.includes('Real Sociedad'), false);
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('R940: emits analyst_handoff_clicked with job_market_overview and job_market_vacancy before onAskAnalyst without club PII', async () => {
    const callOrder: string[] = [];
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();

    await initTelemetry(
      { posthogKey: 'phc_r940_job_market_handoff_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            callOrder.push(`telemetry:${event}:${String(properties?.surface ?? '')}`);
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      const view = render(
        <JobMarketPanel
          jobVacancies={sampleJobs}
          currentClub={currentClub}
          onAskAnalyst={() => {
            callOrder.push('onAskAnalyst');
          }}
        />,
      );

      // Overview Ask Analyst button
      fireEvent.click(view.getByRole('button', { name: /^Ask Analyst$/i }));
      // Per-vacancy Ask Analyst button in detail drawer
      fireEvent.click(view.getByRole('button', { name: /^Ask Analyst About /i }));

      assert.deepEqual(callOrder, [
        'telemetry:analyst_handoff_clicked:job_market_overview',
        'onAskAnalyst',
        'telemetry:analyst_handoff_clicked:job_market_vacancy',
        'onAskAnalyst',
      ]);
      assert.deepEqual(captured, [
        {
          event: 'analyst_handoff_clicked',
          properties: {
            app_version: '1.0.0',
            surface: 'job_market_overview',
          },
        },
        {
          event: 'analyst_handoff_clicked',
          properties: {
            app_version: '1.0.0',
            surface: 'job_market_vacancy',
          },
        },
      ]);
      const serialized = JSON.stringify(captured);
      assert.equal(serialized.includes('Aston Villa'), false);
      assert.equal(serialized.includes('Real Sociedad'), false);
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('R976: renders Demo Mode empty state with Import .fm Save CTA calling onRequestImport without full_sync_cta_clicked', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();

    await initTelemetry(
      { posthogKey: 'phc_r976_job_market_demo_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      let importClicks = 0;
      let fullSyncClicks = 0;
      const view = render(
        <JobMarketPanel
          jobVacancies={[]}
          currentClub={currentClub}
          isDemoMode={true}
          onRequestImport={() => {
            importClicks += 1;
          }}
          onRequestFullSync={() => {
            fullSyncClicks += 1;
          }}
        />,
      );

      assert.ok(view.getByTestId('job-market-demo-notice'));
      assert.ok(view.getByText(/Sample Club Excludes Manager Job Vacancies/i));
      assert.equal(
        view.queryByText(
          /Every advertised first-team manager role in this save is currently filled/i,
        ) === null,
        true,
      );

      fireEvent.click(view.getByRole('button', { name: 'Import .fm Save' }));
      assert.equal(importClicks, 1);
      assert.equal(fullSyncClicks, 0);
      assert.equal(
        captured.some((e) => e.event === 'full_sync_cta_clicked'),
        false,
      );

      // Omits button cleanly when onRequestImport is undefined
      view.rerender(
        <JobMarketPanel jobVacancies={[]} currentClub={currentClub} isDemoMode={true} />,
      );
      assert.ok(view.getByTestId('job-market-demo-notice'));
      assert.equal(view.queryByRole('button', { name: 'Import .fm Save' }) === null, true);

      // Renders normal table if demo fixture includes vacancies
      view.rerender(
        <JobMarketPanel jobVacancies={sampleJobs} currentClub={currentClub} isDemoMode={true} />,
      );
      assert.equal(view.queryByTestId('job-market-demo-notice') === null, true);
      assert.ok(view.getByText('Verified Open First-Team Roles'));

      // Non-demo empty state remains unchanged
      view.rerender(
        <JobMarketPanel jobVacancies={[]} currentClub={currentClub} isDemoMode={false} />,
      );
      assert.ok(view.getByText(/No Verified Open First-Team Manager Jobs/i));
      assert.ok(
        view.getByText(
          /Every advertised first-team manager role in this save is currently filled/i,
        ),
      );
    } finally {
      resetTelemetryStateForTests();
    }
  });
});
