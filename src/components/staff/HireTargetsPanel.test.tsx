import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, createComponentTestHarness, fireEvent, render } from '../../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
import { HireTargetsPanel, type HireTargetDeepLink } from './HireTargetsPanel';
import { StaffDirectory } from '../StaffDirectory';
import type { StaffAttributes, StaffRecord } from '../../types/fm27';
import type { StaffMarketCandidate } from '../../types/fmSave';

function makeAttrs(overrides: Partial<StaffAttributes> = {}): StaffAttributes {
  return {
    attacking: 10,
    defending: 10,
    fitness: 10,
    goalkeeping: 5,
    mental: 12,
    possession: 10,
    set_pieces: 10,
    tactical: 10,
    technical: 10,
    working_with_youngsters: 12,
    adaptability: 12,
    authority: 15,
    determination: 16,
    judging_player_ability: 10,
    judging_player_potential: 10,
    judging_staff_ability: 10,
    man_management: 13,
    motivating: 15,
    negotiating: 10,
    physiotherapy: 5,
    sports_science: 5,
    tactical_knowledge: 12,
    analysing_data: 10,
    ...overrides,
  };
}

const candidates: StaffMarketCandidate[] = [
  {
    id: 'mkt-1',
    uid: 101,
    name: 'Marco Setpiece',
    role: 'Set Piece Coach',
    age: 41,
    nation: 'ITA',
    club: 'Free Agent',
    availability: 'free_agent',
    contractExpiryMonths: null,
    marketCohort: 'coaching',
    wagePw: null,
    expires: 'Free Agent',
    jobRatings: {
      set_piece_coach: 19,
      coach: 16,
      fitness_coach: 4,
      goalkeeping_coach: 1,
      loan_manager: 5,
      physio: 1,
      sports_scientist: 2,
    },
    attributes: makeAttrs({ set_pieces: 19, tactical: 16, attacking: 15, defending: 17 }),
  },
  {
    id: 'mkt-2',
    uid: 102,
    name: 'Elena Scout',
    role: 'Scout',
    age: 35,
    nation: 'ESP',
    club: 'Club Brugge',
    availability: 'expiring',
    contractExpiryMonths: 3,
    marketCohort: 'scouting',
    wagePw: 850,
    expires: '30/06/2027',
    jobRatings: {
      scout: 20,
      fitness_coach: 1,
      goalkeeping_coach: 1,
      set_piece_coach: 2,
      loan_manager: 6,
      physio: 1,
      sports_scientist: 1,
    },
    attributes: makeAttrs({
      judging_player_ability: 18,
      judging_player_potential: 19,
      adaptability: 16,
    }),
  },
];

describe('HireTargetsPanel and StaffDirectory deep-links', () => {
  let harness: ReturnType<typeof createComponentTestHarness>;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('filters candidates by availability, role, min stars, and triggers onSelectStaff on click', async () => {
    const selected: Array<{ member: StaffRecord; list?: readonly StaffRecord[] }> = [];
    const view = render(
      <HireTargetsPanel
        candidates={candidates}
        onSelectStaff={(s, list) => selected.push({ member: s, list })}
      />,
    );

    assert.ok(view.getByText('Available Staff Market'));
    assert.equal(view.queryByText('Bounded Staff Market Pool'), null);
    assert.ok(view.getByText('Marco Setpiece'));
    assert.ok(view.getByText('Elena Scout'));

    await act(async () => {
      fireEvent.click(view.getByText('Free Agent (1)'));
    });
    assert.ok(view.getByText('Marco Setpiece'));
    assert.equal(view.queryByText('Elena Scout'), null);

    await act(async () => {
      fireEvent.click(view.getByText('Marco Setpiece'));
    });
    assert.equal(selected.length, 1);
    assert.equal(selected[0].member.name, 'Marco Setpiece');
    assert.deepEqual(
      selected[0].list?.map((c) => c.id),
      ['mkt-1'],
    );

    await act(async () => {
      fireEvent.change(view.getByLabelText('Search staff hire targets'), {
        target: { value: 'NobodyMatches' },
      });
    });
    assert.ok(view.getByText('No staff targets match these filters'));
    await act(async () => {
      fireEvent.click(view.getByText('Reset Filters'));
    });
    assert.ok(view.getByText('Elena Scout'));
  });

  test('renders mobile cards and Fast Sync / empty states cleanly', async () => {
    harness.matchMedia.setMatches(() => true);
    const mobileView = render(
      <HireTargetsPanel candidates={candidates} onSelectStaff={() => {}} />,
    );
    assert.ok(mobileView.getByText('Marco Setpiece'));
    mobileView.unmount();

    let requested = false;
    const fastView = render(
      <HireTargetsPanel
        candidates={[]}
        isFastSync
        onSelectStaff={() => {}}
        onRequestImport={() => {
          requested = true;
        }}
      />,
    );
    assert.ok(fastView.getByText('Full Sync Unlocks Free-Agent & Expiring Staff Targets'));
    await act(async () => {
      fireEvent.click(fastView.getByText('Run Full Sync'));
    });
    assert.equal(requested, true);
    fastView.unmount();

    let emptyImportCalls = 0;
    const emptyView = render(
      <HireTargetsPanel
        candidates={[]}
        isFastSync={false}
        onSelectStaff={() => {}}
        onRequestImport={() => {
          emptyImportCalls += 1;
        }}
      />,
    );
    assert.ok(emptyView.getByText('No Staff Market Candidates Cached'));
    assert.equal(emptyView.queryByText(/`\.fm`/), null);
    await act(async () => {
      fireEvent.click(emptyView.getByRole('button', { name: 'Run Full Sync' }));
    });
    assert.equal(emptyImportCalls, 1);
  });

  test('clicking a Missing Role in StaffActionPlanPanel switches StaffDirectory to Hire Targets with filter applied', async () => {
    const clubStaff: StaffRecord[] = [
      {
        id: 'mgr-1',
        name: 'Alex Manager',
        role: 'Manager',
        age: 42,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 500,
        expires: '30/06/2028',
        attributes: makeAttrs({ defending: 6, attacking: 6, tactical: 6, set_pieces: 5 }),
      },
    ];

    const view = render(
      <StaffDirectory
        staff={clubStaff}
        staffMarket={candidates}
        clubName="KVV Zelzate"
        saveDate="15/03/2027"
        onSelectStaff={() => {}}
      />,
    );

    // Expand Backroom Action Plan details
    const expandBtns = view.getAllByLabelText('Show action plan details');
    await act(async () => {
      fireEvent.click(expandBtns[0]);
    });

    // Click a Missing Role button (e.g. Set Piece Coach or Physio or Scout)
    const findBtns = view.container.querySelectorAll('button[aria-label^="Find hire targets for"]');
    assert.ok(findBtns.length > 0, 'Expected interactive Missing Role deep-link buttons');

    await act(async () => {
      fireEvent.click(findBtns[0]);
    });

    // Wait for lazy HireTargetsPanel to resolve
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.ok(view.getByText(/Action Plan Target:/));
  });

  test('filters by deferred search across multiple keystrokes and resets cleanly', async () => {
    const view = render(<HireTargetsPanel candidates={candidates} onSelectStaff={() => {}} />);

    const searchInput = view.getByLabelText('Search staff hire targets') as HTMLInputElement;

    for (const query of ['e', 'el', 'ele', 'elen', 'elena']) {
      await act(async () => {
        fireEvent.change(searchInput, { target: { value: query } });
      });
    }

    assert.equal(searchInput.value, 'elena');
    assert.ok(view.getByText('Elena Scout'));
    assert.equal(view.queryByText('Marco Setpiece'), null);

    // Non-matching search shows empty state with Reset Filters button
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'zzzzz' } });
    });
    assert.ok(view.getByText('No staff targets match these filters'));

    await act(async () => {
      fireEvent.click(view.getByText('Reset Filters'));
    });
    assert.equal(searchInput.value, '');
    assert.ok(view.getByText('Marco Setpiece'));
    assert.ok(view.getByText('Elena Scout'));
  });

  test('R711: persistent FilterResultsStatus stays quiet on initial mount, announces settled counts and zero-match states across desktop and mobile without wrapping Reset Filters', async () => {
    const view = render(<HireTargetsPanel candidates={candidates} onSelectStaff={() => {}} />);

    const statusRegion = view.getByTestId('hire-targets-filter-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.textContent, '');

    // Availability filter update announces settled count
    await act(async () => {
      fireEvent.click(view.getByText('Free Agent (1)'));
    });
    assert.equal(statusRegion.textContent, '1 staff target shown.');

    // Deferred search yielding zero matches announces zero-match notice and keeps Reset Filters outside live region
    const searchInput = view.getByLabelText('Search staff hire targets') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'NobodyMatches' } });
    });
    assert.equal(statusRegion.textContent, 'No staff targets match these filters.');
    const resetBtn = view.getByRole('button', { name: 'Reset Filters' });
    assert.equal(statusRegion.contains(resetBtn), false);

    // Resetting filters announces restored count
    await act(async () => {
      fireEvent.click(resetBtn);
    });
    assert.equal(statusRegion.textContent, '2 staff targets shown.');
    view.unmount();

    // Mobile card layout keeps the same quiet-on-mount persistent live region
    harness.matchMedia.setMatches(() => true);
    const mobileView = render(
      <HireTargetsPanel candidates={candidates} onSelectStaff={() => {}} />,
    );
    const mobileStatus = mobileView.getByTestId('hire-targets-filter-status');
    assert.equal(mobileStatus.getAttribute('role'), 'status');
    assert.equal(mobileStatus.textContent, '');
    await act(async () => {
      fireEvent.change(mobileView.getByLabelText('Search staff hire targets'), {
        target: { value: 'elena' },
      });
    });
    assert.equal(mobileStatus.textContent, '1 staff target shown.');
  });

  test('R877: maps staff star suitability badges to positive/info/neutral tones on both desktop and mobile', () => {
    const tieredCandidates: StaffMarketCandidate[] = [
      {
        id: 'elite-coach',
        name: 'Elite Coach',
        role: 'Coach',
        age: 40,
        nation: 'ESP',
        club: 'Free Agent',
        availability: 'free_agent',
        wagePw: 1200,
        expires: '--',
        attributes: makeAttrs({
          attacking: 20,
          tactical: 20,
          determination: 20,
          authority: 20,
          motivating: 20,
        }),
      },
      {
        id: 'strong-coach',
        name: 'Strong Coach',
        role: 'Coach',
        age: 38,
        nation: 'FRA',
        club: 'Free Agent',
        availability: 'free_agent',
        wagePw: 900,
        expires: '--',
        attributes: makeAttrs({
          attacking: 15,
          tactical: 15,
          determination: 15,
          authority: 15,
          motivating: 15,
        }),
      },
      {
        id: 'low-coach',
        name: 'Low Coach',
        role: 'Coach',
        age: 35,
        nation: 'BEL',
        club: 'Free Agent',
        availability: 'free_agent',
        wagePw: 400,
        expires: '--',
        attributes: makeAttrs({
          attacking: 6,
          tactical: 6,
          determination: 6,
          authority: 6,
          motivating: 6,
        }),
      },
    ];

    const desktopView = render(
      <HireTargetsPanel candidates={tieredCandidates} onSelectStaff={() => {}} />,
    );
    const desktopStarBadges = Array.from(desktopView.container.querySelectorAll('span')).filter(
      (el) => /^\d+\.\d★$/.test(el.textContent?.trim() ?? ''),
    );
    assert.ok(desktopStarBadges.some((el) => /emerald-/.test(el.className)));
    assert.ok(desktopStarBadges.some((el) => /sky-/.test(el.className)));
    assert.ok(desktopStarBadges.some((el) => /slate-/.test(el.className)));
    assert.equal(
      desktopStarBadges.some((el) => /amber-/.test(el.className)),
      false,
      'Rated staff star suitability badges must not use warning amber tone',
    );
    desktopView.unmount();

    harness.matchMedia.setMatches(() => true);
    const mobileView = render(
      <HireTargetsPanel candidates={tieredCandidates} onSelectStaff={() => {}} />,
    );
    const mobileStarBadges = Array.from(mobileView.container.querySelectorAll('span')).filter(
      (el) => /^\d+\.\d★$/.test(el.textContent?.trim() ?? ''),
    );
    assert.ok(mobileStarBadges.some((el) => /emerald-/.test(el.className)));
    assert.ok(mobileStarBadges.some((el) => /sky-/.test(el.className)));
    assert.ok(mobileStarBadges.some((el) => /slate-/.test(el.className)));
    assert.equal(
      mobileStarBadges.some((el) => /amber-/.test(el.className)),
      false,
      'Mobile staff star suitability badges must not use warning amber tone',
    );
  });

  test('R880 WCAG 2.2 SC 2.4.3: deep-link Clear filter and empty-state Reset Filters focus the search input', async () => {
    function StatefulHireTargets() {
      const [deepLink, setDeepLink] = useState<HireTargetDeepLink | null>({
        kind: 'missing_role',
        role: 'Set Piece Coach',
        department: 'Coaching',
        label: 'Set Piece Coach',
        nonce: 1,
      });
      return (
        <HireTargetsPanel
          candidates={candidates}
          deepLink={deepLink}
          onClearDeepLink={() => setDeepLink(null)}
          onSelectStaff={() => {}}
        />
      );
    }

    const view = render(<StatefulHireTargets />);
    const searchInput = view.getByLabelText('Search staff hire targets') as HTMLInputElement;

    // 1. Deep-link Clear filter unmounts banner and focuses search input
    const clearDeepLinkBtn = view.getByRole('button', { name: /Clear filter/i });
    activateAndAssertFocusPreserved(clearDeepLinkBtn, {
      label: 'clearing deep-link filter banner',
      expectTarget: (el) => el === searchInput,
      expectedDescription: 'staff hire targets search input',
    });
    assert.equal(view.queryByRole('button', { name: /Clear filter/i }), null);

    // 2. Empty-state Reset Filters unmounts empty state and focuses search input
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'zzzzz-no-match' } });
    });
    const resetBtn = view.getByRole('button', { name: 'Reset Filters' });
    activateAndAssertFocusPreserved(resetBtn, {
      label: 'activating empty-state Reset Filters',
      expectTarget: (el) => el === searchInput,
      expectedDescription: 'staff hire targets search input',
    });
    assert.equal(searchInput.value, '');
  });

  test('paginates desktop rows at 25 and mobile cards at 10 with Show more, Show all, and filter-change resets', async () => {
    const manyCandidates: StaffMarketCandidate[] = Array.from({ length: 60 }, (_, idx) => ({
      id: `mkt-bulk-${idx + 1}`,
      uid: 1000 + idx,
      name: `Coach Candidate ${String(idx + 1).padStart(2, '0')}`,
      role: 'Coach',
      age: 34 + (idx % 15),
      nation: 'ENG',
      club: idx % 2 === 0 ? 'Free Agent' : `Club ${idx + 1}`,
      availability: idx % 2 === 0 ? 'free_agent' : 'expiring',
      contractExpiryMonths: idx % 2 === 0 ? null : 4,
      marketCohort: 'coaching',
      wagePw: idx % 2 === 0 ? null : 1200,
      expires: idx % 2 === 0 ? 'Free Agent' : '30/06/2027',
      jobRatings: { coach: 18, fitness_coach: 10 },
      attributes: makeAttrs({
        attacking: 16,
        defending: 15,
        tactical: 16,
        technical: 16,
      }),
    }));

    // Desktop: caps initial table rows at 25
    const desktopView = render(
      <HireTargetsPanel candidates={manyCandidates} onSelectStaff={() => {}} />,
    );
    assert.equal(desktopView.container.querySelectorAll('tbody tr').length, 25);
    assert.ok(desktopView.getByTestId('hire-targets-pagination'));
    assert.ok(desktopView.getByText('Showing 25 of 60 targets'));

    // Show 25 more -> 50 rows
    await act(async () => {
      fireEvent.click(desktopView.getByRole('button', { name: 'Show 25 more' }));
    });
    assert.equal(desktopView.container.querySelectorAll('tbody tr').length, 50);

    // Filter change resets visible limit back to 25 (30 free agents -> capped at 25)
    await act(async () => {
      fireEvent.click(desktopView.getByText('Free Agent (30)'));
    });
    assert.equal(desktopView.container.querySelectorAll('tbody tr').length, 25);
    assert.ok(desktopView.getByText('Showing 25 of 30 targets'));

    // Show remaining 5 -> 30 rows and hides pagination footer
    await act(async () => {
      fireEvent.click(desktopView.getByRole('button', { name: 'Show 5 more' }));
    });
    assert.equal(desktopView.container.querySelectorAll('tbody tr').length, 30);
    assert.equal(desktopView.queryByTestId('hire-targets-pagination'), null);

    // Switch back to All (60) -> resets to 25, then Show all (60) expands all rows
    await act(async () => {
      fireEvent.click(desktopView.getByText('All (60)'));
    });
    assert.equal(desktopView.container.querySelectorAll('tbody tr').length, 25);
    await act(async () => {
      fireEvent.click(desktopView.getByRole('button', { name: 'Show all (60)' }));
    });
    assert.equal(desktopView.container.querySelectorAll('tbody tr').length, 60);
    assert.equal(desktopView.queryByTestId('hire-targets-pagination'), null);
    desktopView.unmount();

    // Mobile: caps initial cards at MOBILE_LIST_PAGE_SIZE (10)
    harness.matchMedia.setMatches(() => true);
    const mobileView = render(
      <HireTargetsPanel candidates={manyCandidates.slice(0, 25)} onSelectStaff={() => {}} />,
    );
    const countMobileCards = () =>
      Array.from(mobileView.container.querySelectorAll('button')).filter((btn) =>
        btn.textContent?.includes('Coach Candidate'),
      ).length;
    assert.equal(countMobileCards(), 10);
    assert.ok(mobileView.getByText('Showing 10 of 25 targets'));

    await act(async () => {
      fireEvent.click(mobileView.getByRole('button', { name: 'Show 10 more' }));
    });
    assert.equal(countMobileCards(), 20);

    // Search change resets mobile window and filters cleanly
    await act(async () => {
      fireEvent.change(mobileView.getByLabelText('Search staff hire targets'), {
        target: { value: 'Coach Candidate 0' },
      });
    });
    assert.equal(countMobileCards(), 9);
    assert.equal(mobileView.queryByTestId('hire-targets-pagination'), null);
  });

  test('emits staff_hire_targets_filtered on user filter/reset changes, skips deepLink and search keystrokes, and suppresses no-ops', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_hire_targets' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const view = render(
        <HireTargetsPanel
          candidates={candidates}
          deepLink={{
            kind: 'missing_role',
            role: 'Coach',
            department: 'Coaching',
            label: 'Coach',
            nonce: 1,
          }}
          onSelectStaff={() => {}}
        />,
      );

      // Programmatic deepLink on mount must not emit
      assert.equal(captured.length, 0);

      // Typing in search box must not emit
      await act(async () => {
        fireEvent.change(view.getByLabelText('Search staff hire targets'), {
          target: { value: 'Marco' },
        });
      });
      assert.equal(captured.length, 0);

      // Clicking Free Agent chip emits availability change; clicking again is a no-op
      const freeAgentBtn = view.getByText('Free Agent (1)');
      await act(async () => {
        fireEvent.click(freeAgentBtn);
      });
      await act(async () => {
        fireEvent.click(freeAgentBtn);
      });
      assert.equal(captured.length, 1);
      assert.equal(captured[0]?.event, 'staff_hire_targets_filtered');
      assert.equal(captured[0]?.properties?.control, 'availability');
      assert.equal(captured[0]?.properties?.availability, 'free_agent');
      assert.equal(captured[0]?.properties?.has_search, true);

      // Changing min stars select emits min_stars as string enum
      const minStarsSelect = view.getByLabelText('Filter by minimum star rating');
      await act(async () => {
        fireEvent.change(minStarsSelect, { target: { value: '3.5' } });
      });
      assert.equal(captured.length, 2);
      assert.equal(captured[1]?.properties?.control, 'min_stars');
      assert.equal(captured[1]?.properties?.min_stars, '3.5');

      // Zero staff names or search text in telemetry
      assert.doesNotMatch(JSON.stringify(captured), /Marco|Elena/i);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('WCAG 2.2 SC 2.4.3: preserves focus when hire-targets-pagination Show more / Show all unmounts on desktop and mobile', () => {
    const makePagedCandidates = (count: number): StaffMarketCandidate[] =>
      Array.from({ length: count }, (_, idx) => ({
        id: `paged-mkt-${idx + 1}`,
        uid: 3000 + idx,
        name: `Candidate Coach ${String(idx + 1).padStart(2, '0')}`,
        role: 'Coach',
        age: 38,
        nation: 'ENG',
        club: 'Free Agent',
        availability: 'free_agent',
        contractExpiryMonths: null,
        marketCohort: 'coaching',
        wagePw: null,
        expires: 'Free Agent',
        jobRatings: {
          coach: 18,
          fitness_coach: 10,
          goalkeeping_coach: 2,
          set_piece_coach: 10,
          loan_manager: 6,
          physio: 1,
          sports_scientist: 2,
        },
        attributes: makeAttrs({
          attacking: 16,
          defending: 15,
          tactical: 16,
          technical: 16,
          determination: 16,
          motivating: 16,
          authority: 16,
        }),
      }));

    // 1. Desktop: Show more (final page) hands focus to first newly revealed table row
    const desktopMore = render(
      <HireTargetsPanel candidates={makePagedCandidates(28)} onSelectStaff={() => {}} />,
    );
    const showMoreBtn = desktopMore.getByRole('button', { name: 'Show 3 more' });
    activateAndAssertFocusPreserved(showMoreBtn, {
      label: 'HireTargetsPanel desktop Show more (final page)',
      expectTarget: (el) => el.tagName === 'TR' && el.isConnected,
      expectedDescription: 'first newly revealed desktop candidate row',
    });
    assert.equal(desktopMore.queryByTestId('hire-targets-pagination') === null, true);
    desktopMore.unmount();

    // 2. Desktop: Show all hands focus to first newly revealed table row
    const desktopAll = render(
      <HireTargetsPanel candidates={makePagedCandidates(55)} onSelectStaff={() => {}} />,
    );
    const showAllBtn = desktopAll.getByRole('button', { name: 'Show all (55)' });
    activateAndAssertFocusPreserved(showAllBtn, {
      label: 'HireTargetsPanel desktop Show all',
      expectTarget: (el) => el.tagName === 'TR' && el.isConnected,
      expectedDescription: 'first newly revealed desktop candidate row',
    });
    assert.equal(desktopAll.queryByTestId('hire-targets-pagination') === null, true);
    desktopAll.unmount();

    // 3. Mobile: Show more (final page) hands focus to first newly revealed mobile card
    harness.matchMedia.setMatches(() => true);
    const mobileMore = render(
      <HireTargetsPanel candidates={makePagedCandidates(15)} onSelectStaff={() => {}} />,
    );
    const mobileShowMoreBtn = mobileMore.getByRole('button', { name: 'Show 5 more' });
    activateAndAssertFocusPreserved(mobileShowMoreBtn, {
      label: 'HireTargetsPanel mobile Show more (final page)',
      expectTarget: (el) => el.tagName === 'BUTTON' && el.isConnected,
      expectedDescription: 'first newly revealed mobile candidate card',
    });
    assert.equal(mobileMore.queryByTestId('hire-targets-pagination') === null, true);
    mobileMore.unmount();
  });

  test('R948: renders non-truncated compactAffinitySummary with whitespace-normal and full affinitySummary tooltip on desktop and compact summary on mobile', () => {
    const view = render(<HireTargetsPanel candidates={candidates} onSelectStaff={() => {}} />);

    const marcoCompact = 'Set 19 · Coach 16 · Loan 5 · Fit 4 · Sci 2 · GK 1 · Phy 1';
    const marcoFull = 'Fit 4/GK 1/Set 19/Loan 5/Phy 1/Sci 2/Coach 16';
    const affinitySpan = view.getByText(marcoCompact);
    assert.equal(affinitySpan.getAttribute('title'), marcoFull);

    const td = affinitySpan.closest('td');
    assert.ok(td, 'Expected affinity span inside a table cell');
    const tdTokens = td.className.split(/\s+/);
    assert.ok(tdTokens.includes('whitespace-normal'));
    assert.ok(tdTokens.includes('leading-snug'));
    assert.equal(tdTokens.includes('truncate'), false);
    assert.equal(tdTokens.includes('max-w-[260px]'), false);
    view.unmount();

    // Mobile card renders compactAffinitySummary
    harness.matchMedia.setMatches(() => true);
    const mobileView = render(
      <HireTargetsPanel candidates={candidates} onSelectStaff={() => {}} />,
    );
    assert.ok(mobileView.getByText(`Affinity: ${marcoCompact}`));
    mobileView.unmount();
  });

  test('R976: renders Demo Mode empty state with Import .fm Save CTA calling onRequestImport without full_sync_cta_clicked', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();

    await initTelemetry(
      { posthogKey: 'phc_r976_hire_targets_demo_test' },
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
        <HireTargetsPanel
          candidates={[]}
          isDemoMode={true}
          onSelectStaff={() => {}}
          onRequestImport={() => {
            importClicks += 1;
          }}
          onRequestFullSync={() => {
            fullSyncClicks += 1;
          }}
        />,
      );

      assert.ok(view.getByTestId('hire-targets-demo-notice'));
      assert.ok(view.getByText(/Sample Club Excludes Staff Market Listings/i));
      assert.equal(view.queryByRole('button', { name: 'Run Full Sync' }) === null, true);

      fireEvent.click(view.getByRole('button', { name: 'Import .fm Save' }));
      assert.equal(importClicks, 1);
      assert.equal(fullSyncClicks, 0);
      assert.equal(
        captured.some((e) => e.event === 'full_sync_cta_clicked'),
        false,
      );

      // Omits CTA cleanly when onRequestImport is undefined
      view.rerender(
        <HireTargetsPanel candidates={[]} isDemoMode={true} onSelectStaff={() => {}} />,
      );
      assert.ok(view.getByTestId('hire-targets-demo-notice'));
      assert.equal(view.queryByRole('button', { name: 'Import .fm Save' }) === null, true);

      // Renders normal list if demo fixture has candidates
      view.rerender(
        <HireTargetsPanel candidates={candidates} isDemoMode={true} onSelectStaff={() => {}} />,
      );
      assert.equal(view.queryByTestId('hire-targets-demo-notice') === null, true);
      assert.ok(view.getByText('Marco Setpiece'));

      // Non-demo empty state remains unchanged
      view.rerender(
        <HireTargetsPanel
          candidates={[]}
          isDemoMode={false}
          onSelectStaff={() => {}}
          onRequestFullSync={() => {
            fullSyncClicks += 1;
          }}
        />,
      );
      assert.ok(view.getByTestId('hire-targets-empty-notice'));
      fireEvent.click(view.getByRole('button', { name: 'Run Full Sync' }));
      assert.equal(fullSyncClicks, 1);
    } finally {
      resetTelemetryStateForTests();
    }
  });
});
