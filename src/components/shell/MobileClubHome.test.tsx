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
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import {
  makeComponentHydratedSave,
  makeComponentMatch,
  makeComponentSquad,
  makeComponentStaff,
} from '../../test/componentFixtures';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HubPanel } from '../../utils/navigationUrl';
import type { PlayerRecord } from '../../types/fm27';
import { EMPTY_STATES } from '../../utils/emptyStateCopy';
import { resetActivationFunnelStateForTests } from '../../utils/activationFunnel';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import { HubOnboardingCard } from '../analyst/HubOnboardingCard';
import { EmptyStatePanel } from '../EmptyStatePanel';
import { MobileClubHome, resetMobileJourneyDiffCtaTrackingForTests } from './MobileClubHome';

describe('MobileClubHome interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
    resetMobileJourneyDiffCtaTrackingForTests();
  });

  afterEach(() => {
    resetMobileJourneyDiffCtaTrackingForTests();
    harness.cleanup();
  });

  test('renders no-save onboarding state with export guides, declutters placeholder tiles/share, and triggers quick sync, sample club, and playbook callbacks', () => {
    let quickSyncCalls = 0;
    let sampleClubCalls = 0;
    let kbCalls = 0;

    render(
      <MobileClubHome
        clubName="Awaiting .fm Save"
        saveDate="--"
        hasSave={false}
        hydrated={null}
        players={[]}
        matches={[]}
        staff={[]}
        leagueRecordLabel="--"
        leagueStandingSub="--"
        nextFixture="--"
        balance="--"
        wageSpend="--"
        activeShape="4-3-3 DM Wide"
        onOpenSection={() => {}}
        onSelectPlayer={() => {}}
        onAskAnalystPrompt={() => {}}
        onQuickSync={(entryPoint) => {
          quickSyncCalls += 1;
          assert.equal(entryPoint, 'onboarding');
        }}
        onTrySampleClub={() => {
          sampleClubCalls += 1;
        }}
        onOpenKnowledgeBase={() => {
          kbCalls += 1;
        }}
        onOpenShare={() => {}}
      />,
    );

    assert.ok(screen.getByText('Awaiting .fm Save'));
    assert.ok(screen.getByText(/\.fm save or exported squad view \(\.html, \.rtf, \.csv\)/i));
    assert.ok(screen.getByText(/FM27 Playbook below anytime/i));

    // Expandable save-location and squad-view export guides (shared onboardingCopy)
    assert.ok(screen.getByText('Where is my save file?'));
    assert.ok(screen.getByText('How to export a squad view'));
    assert.ok(screen.getByText('Download Starter CSV Template'));
    assert.ok(screen.getByText(/Documents → Sports Interactive → Football Manager 27 → games/));

    // Placeholder admin tiles and premature Share & Export button are hidden when hasSave=false
    assert.equal(screen.queryByText('Awaiting save'), null);
    assert.equal(screen.queryByRole('button', { name: /Finances/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Staff/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Journey/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Share & Export/i }), null);

    fireEvent.click(screen.getByRole('button', { name: 'Import .fm Save or Squad View' }));
    assert.equal(quickSyncCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(sampleClubCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: /FM27 Playbook/i }));
    assert.equal(kbCalls, 1);
  });

  test('renders live club briefing and invokes navigation, player, match plan, KB, and share callbacks', () => {
    const openedSections: Array<{ tab: ActiveTab; panel?: HubPanel }> = [];
    const selectedPlayers: PlayerRecord[] = [];
    const analystPrompts: string[] = [];
    let kbCalls = 0;
    let shareCalls = 0;

    const players = makeComponentSquad();
    const matches = [makeComponentMatch()];
    const staff = [makeComponentStaff()];
    const hydrated = makeComponentHydratedSave({
      updatedSquad: players,
      updatedMatches: matches,
      updatedStaff: staff,
    });

    render(
      <MobileClubHome
        clubName="KVV Zelzate"
        saveDate="14/03/2027"
        hasSave
        hydrated={hydrated}
        players={players}
        matches={matches}
        staff={staff}
        leagueRecordLabel="2nd · 48 pts"
        leagueStandingSub="Challenger Pro League"
        nextFixture="vs Lommel SK (H)"
        balance="£2.4M"
        wageSpend="£18.5K/wk (£22K budget)"
        activeShape="4-3-3 DM Wide"
        onOpenSection={(tab, hubPanel) => {
          openedSections.push({ tab, panel: hubPanel });
        }}
        onSelectPlayer={(player) => {
          selectedPlayers.push(player);
        }}
        onAskAnalystPrompt={(prompt) => {
          analystPrompts.push(prompt);
        }}
        onQuickSync={() => {}}
        onOpenKnowledgeBase={() => {
          kbCalls += 1;
        }}
        onOpenShare={() => {
          shareCalls += 1;
        }}
      />,
    );

    assert.ok(screen.getByText('KVV Zelzate'));
    assert.ok(screen.getByText('£18.5K/wk'));
    assert.ok(screen.getByText('(£22K budget)'));

    // Primary snapshot navigation buttons
    fireEvent.click(screen.getByRole('button', { name: 'Ask Analyst' }));
    fireEvent.click(screen.getByRole('button', { name: /Standing/i }));
    fireEvent.click(screen.getByRole('button', { name: /Active Tactic/i }));
    fireEvent.click(screen.getByRole('button', { name: /Balance/i }));

    assert.deepEqual(openedSections.slice(0, 4), [
      { tab: 'sync', panel: 'analyst' },
      { tab: 'matches', panel: undefined },
      { tab: 'tactics', panel: undefined },
      { tab: 'sync', panel: 'finances' },
    ]);

    // Next Match -> Match Plan prompt
    fireEvent.click(screen.getByRole('button', { name: 'Match Plan' }));
    assert.equal(analystPrompts.length, 1);
    assert.ok(analystPrompts[0].includes('Lommel SK'));

    // Top Form -> select player + Full Squad navigation
    fireEvent.click(screen.getByRole('button', { name: /Sam Peeters/i }));
    assert.equal(selectedPlayers.length, 1);
    assert.equal(selectedPlayers[0].name, 'Sam Peeters');

    fireEvent.click(screen.getByRole('button', { name: /Full Squad/i }));
    assert.deepEqual(openedSections[openedSections.length - 1], {
      tab: 'squad',
      panel: undefined,
    });

    // Live admin tiles (Finances, Staff, Journey, Analyst) render when hasSave=true
    const clubSections = screen.getByLabelText('Club sections');
    const clubSectionButtons = Array.from<Element>(clubSections.querySelectorAll('button')).map(
      (btn) => btn.textContent ?? '',
    );
    assert.ok(clubSectionButtons.some((text) => /Finances/i.test(text)));
    assert.ok(clubSectionButtons.some((text) => /Staff/i.test(text)));
    assert.ok(clubSectionButtons.some((text) => /Journey/i.test(text)));
    assert.ok(clubSectionButtons.some((text) => /AI Analyst/i.test(text)));

    // Quick tools: FM27 Playbook & Share
    fireEvent.click(screen.getByRole('button', { name: /FM27 Playbook/i }));
    assert.equal(kbCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: /Share & Export/i }));
    assert.equal(shareCalls, 1);
  });

  test('R438: hidden HubOnboardingCard emits no onboarding_viewed while MobileClubHome emits once and sub-tab switches do not re-emit', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r438_mobile_home_key' },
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
      // 1. Hidden HubOnboardingCard behind MobileClubHome emits zero onboarding_viewed events
      const hiddenCard = render(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={{ current: null }}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this phone"
          isDeviceOnline
          fastSync={false}
          onToggleFastSync={() => {}}
          isVisible={false}
          onboardingSurface="mobile_onboarding_guide"
          viewportClass="mobile"
        />,
      );
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);
      hiddenCard.unmount();

      // 2. Visible MobileClubHome with no save emits exactly one onboarding_viewed event
      const mobileHome = render(
        <MobileClubHome
          clubName="Awaiting .fm Save"
          saveDate="--"
          hasSave={false}
          hydrated={null}
          players={[]}
          matches={[]}
          staff={[]}
          leagueRecordLabel="--"
          leagueStandingSub="--"
          nextFixture="--"
          balance="--"
          wageSpend="--"
          activeShape="4-3-3 DM Wide"
          onOpenSection={() => {}}
          onSelectPlayer={() => {}}
          onAskAnalystPrompt={() => {}}
          onQuickSync={() => {}}
          onOpenKnowledgeBase={() => {}}
          onOpenShare={() => {}}
        />,
      );
      assert.deepEqual(captured, [
        {
          event: 'onboarding_viewed',
          properties: {
            app_version: '1.0.0',
            surface: 'mobile_club_home',
            viewport_class: 'mobile',
          },
        },
      ]);

      // Clicking Quick Sync without picking a file emits zero import_started events
      fireEvent.click(screen.getByRole('button', { name: 'Import .fm Save or Squad View' }));
      assert.equal(captured.filter((e) => e.event === 'import_started').length, 0);
      mobileHome.unmount();

      // 3. Switching sub-tabs / mounting visible HubOnboardingCard before import does not re-emit
      const card = render(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={{ current: null }}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this phone"
          isDeviceOnline
          fastSync={false}
          onToggleFastSync={() => {}}
          isVisible
          onboardingSurface="mobile_onboarding_guide"
          viewportClass="mobile"
        />,
      );
      card.rerender(
        <HubOnboardingCard
          mobileHubView="finances"
          welcomeFileInputRef={{ current: null }}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this phone"
          isDeviceOnline
          fastSync={false}
          onToggleFastSync={() => {}}
          isVisible
          onboardingSurface="mobile_onboarding_guide"
          viewportClass="mobile"
        />,
      );
      card.rerender(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={{ current: null }}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this phone"
          isDeviceOnline
          fastSync={false}
          onToggleFastSync={() => {}}
          isVisible
          onboardingSurface="mobile_onboarding_guide"
          viewportClass="mobile"
        />,
      );
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 1);
      card.unmount();
    } finally {
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R438: landing on a non-Hub tab with no save emits one visible onboarding_viewed event', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r438_non_hub_key' },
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
      const first = render(
        <EmptyStatePanel copy={EMPTY_STATES.squad} onRequestImport={() => {}} />,
      );
      await waitFor(() => {
        assert.equal(captured.length, 1);
      });
      first.unmount();
      // Switching to another non-Hub tab empty state does not double-emit
      const second = render(
        <EmptyStatePanel copy={EMPTY_STATES.tactics} onRequestImport={() => {}} />,
      );
      await Promise.resolve();
      second.unmount();

      assert.deepEqual(captured, [
        {
          event: 'onboarding_viewed',
          properties: {
            app_version: '1.0.0',
            surface: 'non_hub_empty_state',
            viewport_class: 'desktop',
          },
        },
      ]);
    } finally {
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R495: isColdStartHydrated={false} gates onboarding_viewed on MobileClubHome and HubOnboardingCard until hydration settles', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r495_hydration_gate_key' },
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
      // 1. MobileClubHome with isColdStartHydrated=false suppresses onboarding_viewed even while hasSave=false
      const mobileHome = render(
        <MobileClubHome
          clubName="Awaiting .fm Save"
          saveDate="--"
          hasSave={false}
          isColdStartHydrated={false}
          hydrated={null}
          players={[]}
          matches={[]}
          staff={[]}
          leagueRecordLabel="--"
          leagueStandingSub="--"
          nextFixture="--"
          balance="--"
          wageSpend="--"
          activeShape="4-3-3 DM Wide"
          onOpenSection={() => {}}
          onSelectPlayer={() => {}}
          onAskAnalystPrompt={() => {}}
          onQuickSync={() => {}}
          onOpenKnowledgeBase={() => {}}
          onOpenShare={() => {}}
        />,
      );
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);

      // When a persisted save restores before/as hydration finishes (hasSave=true), onboarding_viewed never fires
      mobileHome.rerender(
        <MobileClubHome
          clubName="KVV Zelzate"
          saveDate="14/03/2027"
          hasSave={true}
          isColdStartHydrated={true}
          hydrated={makeComponentHydratedSave()}
          players={makeComponentSquad()}
          matches={[makeComponentMatch()]}
          staff={[makeComponentStaff()]}
          leagueRecordLabel="2nd · 48 pts"
          leagueStandingSub="Challenger Pro League"
          nextFixture="vs Lommel SK (H)"
          balance="£2.4M"
          wageSpend="£18.5K/wk"
          activeShape="4-3-3 DM Wide"
          onOpenSection={() => {}}
          onSelectPlayer={() => {}}
          onAskAnalystPrompt={() => {}}
          onQuickSync={() => {}}
          onOpenKnowledgeBase={() => {}}
          onOpenShare={() => {}}
        />,
      );
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);
      mobileHome.unmount();

      // 2. HubOnboardingCard stays silent while isColdStartHydrated=false, then emits once when hydrated with no save
      const card = render(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={{ current: null }}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this phone"
          isDeviceOnline
          fastSync={false}
          onToggleFastSync={() => {}}
          isVisible
          isColdStartHydrated={false}
          onboardingSurface="mobile_onboarding_guide"
          viewportClass="mobile"
        />,
      );
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);

      card.rerender(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={{ current: null }}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this phone"
          isDeviceOnline
          fastSync={false}
          onToggleFastSync={() => {}}
          isVisible
          isColdStartHydrated={true}
          onboardingSurface="mobile_onboarding_guide"
          viewportClass="mobile"
        />,
      );
      assert.deepEqual(captured, [
        {
          event: 'onboarding_viewed',
          properties: {
            app_version: '1.0.0',
            surface: 'mobile_onboarding_guide',
            viewport_class: 'mobile',
            decode_target: 'local',
          },
        },
      ]);
      card.unmount();
    } finally {
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R564: EmptyStatePanel, HubOnboardingCard, and MobileClubHome gate onboarding_viewed on isColdStartHydrated and isLoadingSampleClub and render loading skeletons while pending', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r564_onboarding_gate_key' },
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
      // 1. EmptyStatePanel with isColdStartHydrated=false renders skeleton and emits zero events
      const emptyPanel = render(
        <EmptyStatePanel
          copy={EMPTY_STATES.tactics}
          onRequestImport={() => {}}
          onTrySampleClub={() => {}}
          isColdStartHydrated={false}
          isLoadingSampleClub={false}
        />,
      );
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);
      assert.ok(screen.getByRole('status', { name: 'Loading workspace' }));
      assert.equal(screen.queryByText(EMPTY_STATES.tactics.title), null);

      // With isLoadingSampleClub=true even after hydration, onboarding_viewed remains blocked
      emptyPanel.rerender(
        <EmptyStatePanel
          copy={EMPTY_STATES.tactics}
          onRequestImport={() => {}}
          onTrySampleClub={() => {}}
          isColdStartHydrated={true}
          isLoadingSampleClub={true}
        />,
      );
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);

      // Once hydrated and not loading sample club, emits once with surface non_hub_empty_state
      emptyPanel.rerender(
        <EmptyStatePanel
          copy={EMPTY_STATES.tactics}
          onRequestImport={() => {}}
          onTrySampleClub={() => {}}
          isColdStartHydrated={true}
          isLoadingSampleClub={false}
        />,
      );
      assert.deepEqual(captured, [
        {
          event: 'onboarding_viewed',
          properties: {
            app_version: '1.0.0',
            surface: 'non_hub_empty_state',
            viewport_class: 'desktop',
          },
        },
      ]);
      emptyPanel.unmount();

      // 2. MobileClubHome renders skeleton when !hasSave && !isColdStartHydrated and blocks telemetry while isLoadingSampleClub=true
      resetActivationFunnelStateForTests();
      captured.length = 0;
      const mobileHome = render(
        <MobileClubHome
          clubName="Awaiting .fm Save"
          saveDate="--"
          hasSave={false}
          isColdStartHydrated={false}
          isLoadingSampleClub={true}
          hydrated={null}
          players={[]}
          matches={[]}
          staff={[]}
          leagueRecordLabel="--"
          leagueStandingSub="--"
          nextFixture="--"
          balance="--"
          wageSpend="--"
          activeShape="4-3-3 DM Wide"
          onOpenSection={() => {}}
          onSelectPlayer={() => {}}
          onAskAnalystPrompt={() => {}}
          onQuickSync={() => {}}
          onOpenKnowledgeBase={() => {}}
          onOpenShare={() => {}}
        />,
      );
      assert.ok(screen.getByRole('status', { name: 'Loading Sample Club' }));
      assert.equal(screen.queryByText('Awaiting .fm Save'), null);
      assert.equal(captured.length, 0);

      mobileHome.rerender(
        <MobileClubHome
          clubName="Awaiting .fm Save"
          saveDate="--"
          hasSave={false}
          isColdStartHydrated={true}
          isLoadingSampleClub={true}
          hydrated={null}
          players={[]}
          matches={[]}
          staff={[]}
          leagueRecordLabel="--"
          leagueStandingSub="--"
          nextFixture="--"
          balance="--"
          wageSpend="--"
          activeShape="4-3-3 DM Wide"
          onOpenSection={() => {}}
          onSelectPlayer={() => {}}
          onAskAnalystPrompt={() => {}}
          onQuickSync={() => {}}
          onOpenKnowledgeBase={() => {}}
          onOpenShare={() => {}}
        />,
      );
      assert.equal(captured.length, 0);
      mobileHome.unmount();

      // 3. HubOnboardingCard renders skeleton when !isColdStartHydrated and blocks telemetry while isLoadingSampleClub=true
      const card = render(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={{ current: null }}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this device"
          isDeviceOnline
          fastSync={false}
          onToggleFastSync={() => {}}
          isVisible
          isColdStartHydrated={false}
          isLoadingSampleClub={true}
        />,
      );
      assert.ok(screen.getByRole('status', { name: 'Loading Sample Club' }));
      assert.equal(captured.length, 0);

      card.rerender(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={{ current: null }}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this device"
          isDeviceOnline
          fastSync={false}
          onToggleFastSync={() => {}}
          isVisible
          isColdStartHydrated={true}
          isLoadingSampleClub={true}
        />,
      );
      assert.equal(captured.length, 0);
      card.unmount();
    } finally {
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R801: renders shared tiered Action Radar with >4 alerts, Compared-with subtitle, onNavigate deep links, and per-save dismiss/restore', () => {
    const navigated: Array<{ tab: string; panel?: string }> = [];
    const baseHydrated = makeComponentHydratedSave();
    const richHydrated = {
      ...baseHydrated,
      activeSuspensions: [{ playerName: 'Red Carded', matchesRemaining: 1 }],
      loansOut: [
        {
          name: 'Loaned Striker',
          loanClub: 'Coventry',
          minutes: 12,
          rating: 6.2,
          parentContractMonthsLeft: 5,
          loanMonthsLeft: 5,
        },
      ],
      governance: {
        clubPromises: [
          {
            id: 'cp-1',
            subject: 'Improve Attacking Coaching',
            targetName: 'Board',
            status: 'breached',
            dueDate: '2027-01-20',
            source: 'board',
          },
        ],
        playerPromiseAudits: [
          {
            playerName: 'Star Winger',
            promisedPlayingTime: 'Star Player',
            actualMinutesSharePct: 25,
            expectedMinMinutesSharePct: 75,
            status: 'breached',
          },
        ],
        pendingContractRenewals: [{ playerName: 'Midfielder' }],
        agentContractDiscussions: [],
      },
      decodedPayload: {
        ...baseHydrated.decodedPayload,
        meta: {
          ...baseHydrated.decodedPayload?.meta,
          clubName: 'Brighton',
          saveDate: '2027-01-15',
        },
        finances: {
          ...baseHydrated.decodedPayload?.finances,
          wagePayrollWeekly: 1_250_000,
          wageBudgetWeekly: 1_000_000,
        },
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;

    const players = makeComponentSquad().map((p, i) =>
      i === 0 ? { ...p, status: 'Injured' as const, expires: '30/06/2027' } : p,
    );
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    render(
      <MobileClubHome
        clubName="Brighton"
        saveDate="2027-01-15"
        hasSave={true}
        hydrated={richHydrated}
        players={players}
        matches={[makeComponentMatch()]}
        staff={staff}
        latestJourneyReport={
          {
            fromDate: '2026-12-01',
            baseDiff: { kpiDeltas: { clubWagePayrollDeltaPw: 7_500 } },
          } as never
        }
        leagueRecordLabel="12-4-2"
        leagueStandingSub="2nd · 40 pts"
        nextFixture="vs Arsenal"
        balance="€25M"
        wageSpend="€1.25M"
        activeShape="4-3-3 DM Wide"
        onOpenSection={() => {}}
        onNavigate={(...args) => {
          const first = args[0];
          if (typeof first === 'object' && first !== null) {
            navigated.push(first);
          }
        }}
        onSelectPlayer={() => {}}
        onAskAnalystPrompt={() => {}}
        onQuickSync={() => {}}
        onTrySampleClub={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
      />,
    );

    assert.ok(screen.getByText('Action Radar'));
    assert.ok(screen.getByText('Compared with 2026-12-01'));
    assert.ok(screen.getByText(/\d+ Act Now/));

    // Expand beyond top-5 cap (no 4-item flat slice)
    fireEvent.click(screen.getByRole('button', { name: /Show \d+ more/i }));
    assert.ok(screen.getByText('Contract Negotiations'));

    // Deep-link navigation uses NavigationDescriptor
    fireEvent.click(screen.getByRole('button', { name: /Improve Attacking Coaching/i }));
    assert.deepEqual(navigated[0], { tab: 'sync', panel: 'finances' });

    // Dismiss & Restore on mobile
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
    assert.equal(screen.queryByRole('button', { name: /Improve Attacking Coaching/i }), null);
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 dismissed/i }));
    assert.ok(screen.getByRole('button', { name: /Improve Attacking Coaching/i }));
  });

  test('R837: emits mobile_home Action Radar telemetry for alert click, dismiss, restore, and show more/fewer', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r837_mobile_radar' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const base = makeComponentHydratedSave();
    const richHydrated = {
      ...base,
      activeSuspensions: [{ playerName: 'Suspended CM', matchesRemaining: 1 }],
      loansOut: [
        {
          name: 'Loaned Striker',
          loanClub: 'Coventry',
          minutes: 10,
          rating: 6.3,
          parentContractMonthsLeft: 5,
          loanMonthsLeft: 5,
        },
      ],
      governance: {
        clubPromises: [
          {
            id: 'cp-1',
            subject: 'Improve Attacking Coaching',
            targetName: 'Board',
            status: 'breached',
            dueDate: '2027-01-20',
            source: 'board',
          },
        ],
        playerPromiseAudits: [
          {
            playerName: 'Star Winger',
            promisedPlayingTime: 'Star Player',
            actualMinutesSharePct: 30,
            expectedMinMinutesSharePct: 75,
            status: 'breached',
          },
        ],
        pendingContractRenewals: [{ playerName: 'Midfielder' }],
        agentContractDiscussions: [],
      },
      decodedPayload: {
        ...base.decodedPayload,
        meta: { ...base.decodedPayload?.meta, clubName: 'Brighton', saveDate: '2027-01-15' },
        finances: {
          ...base.decodedPayload?.finances,
          wagePayrollWeekly: 1_250_000,
          wageBudgetWeekly: 1_000_000,
        },
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;

    const players = makeComponentSquad().map((p, i) =>
      i === 0 ? { ...p, status: 'Injured' as const, expires: '30/06/2027' } : p,
    );
    const staff = [makeComponentStaff({ expires: '30/05/2027' })];

    render(
      <MobileClubHome
        clubName="Brighton"
        saveDate="2027-01-15"
        hasSave={true}
        hydrated={richHydrated}
        players={players}
        matches={[makeComponentMatch()]}
        staff={staff}
        leagueRecordLabel="12-4-2"
        leagueStandingSub="2nd · 40 pts"
        nextFixture="vs Arsenal"
        balance="€25M"
        wageSpend="€1.25M"
        activeShape="4-3-3 DM Wide"
        onOpenSection={() => {}}
        onNavigate={() => {}}
        onSelectPlayer={() => {}}
        onAskAnalystPrompt={() => {}}
        onQuickSync={() => {}}
        onTrySampleClub={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
      />,
    );

    captured.length = 0;

    // 1. Show more & Show fewer
    fireEvent.click(screen.getByRole('button', { name: /Show \d+ more/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));

    // 2. Alert click
    fireEvent.click(screen.getByRole('button', { name: /Improve Attacking Coaching/i }));

    // 3. Dismiss & Restore
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Club Promise Urgent' }));
    fireEvent.click(screen.getByRole('button', { name: /Restore 1 dismissed/i }));

    const radarEvents = captured.filter((entry) => entry.event.startsWith('action_radar_'));
    assert.deepEqual(
      radarEvents.map((entry) => entry.event),
      [
        'action_radar_panel_toggled',
        'action_radar_panel_toggled',
        'action_radar_alert_clicked',
        'action_radar_alert_dismissed',
        'action_radar_dismissed_restored',
      ],
    );
    const stripAppVersion = (props?: Record<string, unknown>) => {
      const { app_version: _appVersion, ...rest } = props ?? {};
      return rest;
    };
    assert.deepEqual(stripAppVersion(radarEvents[0].properties), {
      surface: 'mobile_home',
      control: 'show_all_rows',
      expanded: true,
    });
    assert.deepEqual(stripAppVersion(radarEvents[1].properties), {
      surface: 'mobile_home',
      control: 'show_all_rows',
      expanded: false,
    });
    assert.deepEqual(stripAppVersion(radarEvents[2].properties), {
      surface: 'mobile_home',
      tier: 'act_now',
      domain: 'promises',
      target_tab: 'sync',
    });
    assert.equal(radarEvents[3].properties?.surface, 'mobile_home');
    assert.equal(radarEvents[3].properties?.tier, 'act_now');
    assert.equal(radarEvents[3].properties?.domain, 'promises');
    assert.equal(typeof radarEvents[3].properties?.remaining_count, 'number');
    assert.deepEqual(stripAppVersion(radarEvents[4].properties), {
      surface: 'mobile_home',
      restored_count: 1,
    });

    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  test('R848: deduplicates journey_diff_cta_shown across remounts by report key and unread-only fallback', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r848_mobile_home_test_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const baseProps = {
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      hasSave: true,
      hydrated: null,
      players: [],
      matches: [],
      staff: [],
      leagueRecordLabel: '2nd',
      leagueStandingSub: '48 pts',
      nextFixture: 'vs Lommel SK (H)',
      balance: '£2.4M',
      wageSpend: '£18.5K/wk',
      activeShape: '4-3-3 DM Wide',
      onOpenSection: () => {},
      onSelectPlayer: () => {},
      onAskAnalystPrompt: () => {},
      onQuickSync: () => {},
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => {},
    };

    const shownCount = () =>
      captured.filter((entry) => entry.event === 'journey_diff_cta_shown').length;

    // Unread-only fallback (no latestJourneyReport object) deduplicates across remounts
    const first = render(<MobileClubHome {...baseProps} hasUnreadJourneyDiff />);
    assert.equal(shownCount(), 1);
    first.unmount();

    const second = render(<MobileClubHome {...baseProps} hasUnreadJourneyDiff />);
    assert.equal(shownCount(), 1);
    second.unmount();

    // New save date changes the unread-only fallback key and emits once
    const third = render(
      <MobileClubHome {...baseProps} saveDate="28/03/2027" hasUnreadJourneyDiff />,
    );
    assert.equal(shownCount(), 2);
    third.unmount();

    // Concrete report key (with omitted clubName falling back to clubName prop) emits once across remounts
    const report = {
      fromDate: '14/03/2027',
      toDate: '28/03/2027',
    } as NonNullable<React.ComponentProps<typeof MobileClubHome>['latestJourneyReport']>;
    const fourth = render(
      <MobileClubHome
        {...baseProps}
        saveDate="28/03/2027"
        latestJourneyReport={report}
        hasUnreadJourneyDiff={false}
      />,
    );
    assert.equal(shownCount(), 3);
    fourth.unmount();

    const fifth = render(
      <MobileClubHome
        {...baseProps}
        saveDate="28/03/2027"
        latestJourneyReport={report}
        hasUnreadJourneyDiff={false}
      />,
    );
    assert.equal(shownCount(), 3);
    fifth.unmount();

    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  test('R870: MobileClubHome Action Radar forwards typed focusSection on promises, loans, and contracts', () => {
    const base = makeComponentHydratedSave();
    const hydrated = {
      ...base,
      loansOut: [
        {
          name: 'Loanee A',
          loanClub: 'Gent',
          minutes: 15,
          rating: 6.4,
          parentContractMonthsLeft: 18,
          loanMonthsLeft: 4,
        },
      ],
      governance: {
        ...base.governance,
        playerPromiseAudits: [
          {
            playerId: 'p-1',
            playerName: 'Sam Peeters',
            promisedPlayingTime: 'Star Player',
            actualMinutesSharePct: 14,
            expectedMinMinutesSharePct: 75,
            status: 'breached',
          },
        ],
        clubPromises: [
          {
            id: 'cp-1',
            subject: 'Improve Attacking Coaching',
            dueDate: '2027-01-20',
            status: 'at_risk',
            source: 'save_binary',
          },
        ],
      },
      decodedPayload: {
        ...base.decodedPayload,
        meta: { ...base.decodedPayload?.meta, clubName: 'Brighton', saveDate: '2027-01-15' },
        finances: {
          ...base.decodedPayload?.finances,
          wagePayrollWeekly: 1_250_000,
          wageBudgetWeekly: 1_000_000,
        },
      },
    } as unknown as ReturnType<typeof makeComponentHydratedSave>;

    const players = makeComponentSquad().map((p, i) =>
      i === 0 ? { ...p, expires: '30/06/2027' } : p,
    );
    const navigated: Array<{ target: unknown; focusSection: string | undefined }> = [];

    render(
      <MobileClubHome
        clubName="Brighton"
        saveDate="2027-01-15"
        hasSave={true}
        hydrated={hydrated}
        players={players}
        matches={[makeComponentMatch()]}
        staff={[]}
        leagueRecordLabel="12-4-2"
        leagueStandingSub="2nd · 40 pts"
        nextFixture="vs Arsenal"
        balance="€25M"
        wageSpend="€1.25M"
        activeShape="4-3-3 DM Wide"
        onOpenSection={() => {}}
        onNavigate={(target, focusSection) => {
          navigated.push({ target, focusSection });
        }}
        onSelectPlayer={() => {}}
        onAskAnalystPrompt={() => {}}
        onQuickSync={() => {}}
        onTrySampleClub={() => {}}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
      />,
    );

    const showMore = screen.queryByRole('button', { name: /Show \d+ more/i });
    if (showMore) fireEvent.click(showMore);

    const radarCard = screen.getByTestId('mobile-action-radar');
    const clickRadarRow = (pattern: RegExp) => {
      const buttons = Array.from(radarCard.querySelectorAll('button')) as HTMLButtonElement[];
      const target = buttons.find(
        (btn) =>
          !btn.getAttribute('aria-label')?.startsWith('Dismiss') &&
          pattern.test(btn.textContent ?? ''),
      );
      assert.ok(target, `Expected radar row matching ${pattern}`);
      fireEvent.click(target);
    };

    clickRadarRow(/Playing-Time Promise Breached/i);
    clickRadarRow(/Club Promise Urgent/i);
    clickRadarRow(/Barely-Playing Loanee/i);
    clickRadarRow(/Expiring Contracts/i);
    clickRadarRow(/Over Wage Budget/i);

    assert.deepEqual(navigated, [
      { target: { tab: 'sync', panel: 'finances' }, focusSection: 'promises_playing_time' },
      { target: { tab: 'sync', panel: 'finances' }, focusSection: 'promises_club' },
      { target: { tab: 'recruitment', panel: 'decisions' }, focusSection: 'decisions_loans' },
      { target: { tab: 'recruitment', panel: 'decisions' }, focusSection: 'decisions_expiring' },
      { target: { tab: 'sync', panel: 'finances' }, focusSection: undefined },
    ]);
  });
});
