/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentSquad } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import type { ShortlistRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { buildContractExpiryCentre } from '../utils/contractExpiryCentre';
import type { RelegatedClubRaidsReport } from '../utils/relegatedClubRaids';
import type { ShortlistTargetAdvice } from '../utils/shortlistAdviceEngine';
import type { PlayerTransferAdvice } from '../utils/transferAudit';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import {
  registerUsageSignalTelemetrySink,
  resetUsageSignalStateForTests,
  setUsageSignalsEnabled,
} from '../utils/usageSignals';
import { BulkSelectionBar } from './BulkSelectionBar';
import { CommandPaletteModal } from './CommandPaletteModal';
import { MobileMoreSheet } from './MobileMoreSheet';
import { RelegatedClubRaidsTab } from './RelegatedClubRaidsTab';
import { ContractExpiryCentre } from './recruitment/ContractExpiryCentre';
import { SquadAdviceView } from './recruitment/SquadAdviceView';

type CapturedEvent = { event: string; properties?: Record<string, unknown> };

const SAMPLE_SHORTLISTS: ShortlistRecord[] = [
  {
    id: 'sl-1',
    name: 'Summer Strikers',
    description: 'Primary striker targets',
    playerIds: ['p-1'],
    createdAt: '2026-08-01T00:00:00Z',
  },
];

function makeAdviceItem(index: number): PlayerTransferAdvice {
  const verdicts = [
    'Sell / Transfer List',
    'Replace Before Selling',
    'Hold',
    'Loan Out',
    'Protect Youth Asset',
  ] as const;
  const verdict = verdicts[index % verdicts.length]!;
  return {
    player: {
      id: `adv-${index}`,
      uid: 3000 + index,
      name: `Advice Player ${index}`,
      position: 'ST (C)',
      age: 22 + (index % 8),
      ability: 3.5,
      potential: 4.0,
      wagePw: 1800 + index * 100,
      expires: '30/06/2027',
      nationality: 'BEL',
      contract: '2027',
      ipRole: 'Channel Forward',
      oopRole: 'Centre Forward',
      teamSlot: 'First Team',
      squadUnit: 'First Team',
    },
    verdict,
    squadStanding: 'Squad Player',
    contractMonthsLeft: 10,
    monthsLeft: 10,
    estimatedValueLabel: '£1.2M',
    tags: [],
    headline: 'Benchmark advice',
    rationale: 'Benchmark advice rationale',
    recommendedMove: 'Review options in window.',
    shortlistUpgrade:
      index === 0
        ? {
            target: {
              uid: 9101,
              name: 'Secret Upgrade Target',
              age: 21,
              nationality: 'BEL',
              primaryPosition: 'ST (C)',
              currentClub: 'KV Kortrijk',
              currentWagePw: 1500,
              demandedWageEur: 1400,
              contractExpiryMonths: 18,
              isFreeAgent: false,
            } as RecruitmentTarget,
            score: 88,
            feeLabel: '£800K',
            bestIpRole: 'Channel Forward',
            ipRoleFitPct: 84,
            wageDeltaPw: -300,
          }
        : undefined,
  } as unknown as PlayerTransferAdvice;
}

describe('R982 recruitment and navigation telemetry', () => {
  let harness: ComponentTestHarness;
  let captured: CapturedEvent[];

  beforeEach(async () => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    captured = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);
    await initTelemetry(
      { posthogKey: 'phc_r982_component_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('BulkSelectionBar emits bulk_selection_action with caller surface and bounded count across all actions with zero PII', () => {
    const view = render(
      <BulkSelectionBar
        surface="squad_list"
        selectedCount={650}
        onClear={() => {}}
        shortlists={SAMPLE_SHORTLISTS}
        onAddToShortlist={() => {}}
        onCreateShortlistAndAdd={() => {}}
        allSelectedPinned={false}
        onBulkPin={() => {}}
        onBulkUnpin={() => {}}
        onBulkRemoveFromList={() => {}}
        onBulkAddToCompare={() => {}}
        onExportSelectedCsv={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Add to Shortlist/i }));
    fireEvent.click(screen.getByRole('button', { name: /Summer Strikers/i }));

    fireEvent.click(screen.getByRole('button', { name: /Add to Shortlist/i }));
    const input = screen.getByLabelText('New shortlist name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Secret Winter Targets' } });
    fireEvent.submit(input.closest('form')!);

    fireEvent.click(screen.getByRole('button', { name: /Pin All/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Remove$/i }));
    fireEvent.click(screen.getByRole('button', { name: /\+ Compare/i }));
    fireEvent.click(screen.getByRole('button', { name: /Export Selected CSV/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Clear$/i }));

    view.rerender(
      <BulkSelectionBar
        surface="shortlist_custom"
        selectedCount={3}
        onClear={() => {}}
        allSelectedPinned={true}
        onBulkPin={() => {}}
        onBulkUnpin={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Unpin All/i }));

    const bulkEvents = captured.filter((e) => e.event === 'bulk_selection_action');
    assert.deepEqual(
      bulkEvents.map((e) => ({
        surface: e.properties?.surface,
        action: e.properties?.action,
        selected_count: e.properties?.selected_count,
      })),
      [
        { surface: 'squad_list', action: 'add_to_shortlist', selected_count: 500 },
        { surface: 'squad_list', action: 'create_shortlist_and_add', selected_count: 500 },
        { surface: 'squad_list', action: 'pin', selected_count: 500 },
        { surface: 'squad_list', action: 'remove', selected_count: 500 },
        { surface: 'squad_list', action: 'compare', selected_count: 500 },
        { surface: 'squad_list', action: 'export_csv', selected_count: 500 },
        { surface: 'squad_list', action: 'clear', selected_count: 500 },
        { surface: 'shortlist_custom', action: 'unpin', selected_count: 3 },
      ],
    );
    assert.equal(
      captured.some((e) => e.event === 'recruitment_targets_bulk_toggled'),
      false,
    );
    assert.doesNotMatch(JSON.stringify(captured), /Summer Strikers|Secret Winter Targets/i);
  });

  test('SquadAdviceView emits squad_advice_filtered (search transitions only) and squad_advice_action_clicked with zero PII', () => {
    const items = Array.from({ length: 28 }, (_, i) => makeAdviceItem(i));
    const counts = {
      'Protect Youth Asset': items.filter((x) => x.verdict === 'Protect Youth Asset').length,
      'Renew Now': 0,
      'Sell / Transfer List': items.filter((x) => x.verdict === 'Sell / Transfer List').length,
      'Replace Before Selling': items.filter((x) => x.verdict === 'Replace Before Selling').length,
      'Let Expire': 0,
      'Loan Out': items.filter((x) => x.verdict === 'Loan Out').length,
      Hold: items.filter((x) => x.verdict === 'Hold').length,
    };

    const Harness = () => {
      const [verdictFilter, setVerdictFilter] = useState<'ALL' | PlayerTransferAdvice['verdict']>(
        'ALL',
      );
      const [search, setSearch] = useState('');
      const filtered = items.filter((item) => {
        if (verdictFilter !== 'ALL' && item.verdict !== verdictFilter) return false;
        if (search.trim() && !item.player.name.toLowerCase().includes(search.toLowerCase())) {
          return false;
        }
        return true;
      });
      const shortlistBySquadPlayerId: Record<string, ShortlistTargetAdvice[]> = {
        'adv-0': [
          {
            target: {
              uid: 9101,
              name: 'Secret Upgrade Target',
              age: 21,
              nationality: 'BEL',
              primaryPosition: 'ST (C)',
              currentClub: 'KV Kortrijk',
              currentWagePw: 1500,
              demandedWageEur: 1400,
              contractExpiryMonths: 18,
              isFreeAgent: false,
            } as RecruitmentTarget,
            tier: 'direct_xi_upgrade',
            whyUpgradeOrHold: 'Stronger finishing and pace.',
            budget: { feeLabel: '£800K' },
          } as unknown as ShortlistTargetAdvice,
        ],
      };
      return (
        <CurrencyProvider currencySymbol="£">
          <SquadAdviceView
            scopedPlayerAdvice={items}
            scopedCountsByVerdict={counts}
            verdictFilter={verdictFilter}
            setVerdictFilter={setVerdictFilter}
            search={search}
            setSearch={setSearch}
            filteredAdvice={filtered}
            shortlistBySquadPlayerId={shortlistBySquadPlayerId}
            onSelectPlayer={() => {}}
            onOpenShortlistTarget={() => {}}
            onCompareShortlistTarget={() => {}}
          />
        </CurrencyProvider>
      );
    };

    render(<Harness />);

    fireEvent.click(screen.getByRole('button', { name: /Show All \(28\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Open Shortlist Profile/i }));
    fireEvent.click(screen.getByRole('button', { name: /Compare vs 0/i }));
    fireEvent.click(screen.getByText('Advice Player 0'));
    fireEvent.change(screen.getByLabelText('Sort squad transfer advice'), {
      target: { value: 'wage' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sort direction|Ascending|Descending/i }));
    fireEvent.click(screen.getByRole('button', { name: /Sell \(/i }));

    // Typing multiple characters emits search transition only once (empty -> non-empty)
    const searchInput = screen.getByLabelText('Filter squad transfer advice');
    fireEvent.change(searchInput, { target: { value: 'Z' } });
    fireEvent.change(searchInput, { target: { value: 'ZZZNoMatch' } });
    fireEvent.click(screen.getByRole('button', { name: /Reset Filters/i }));

    const filterEvents = captured.filter((e) => e.event === 'squad_advice_filtered');
    const actionEvents = captured.filter((e) => e.event === 'squad_advice_action_clicked');

    assert.deepEqual(
      filterEvents.map((e) => e.properties?.control),
      ['expand', 'sort_key', 'sort_dir', 'verdict', 'search', 'reset'],
    );
    assert.deepEqual(
      actionEvents.map((e) => e.properties?.action),
      ['open_shortlist_upgrade', 'compare_vs_starter', 'open_player'],
    );
    assert.doesNotMatch(
      JSON.stringify(captured),
      /Advice Player|Secret Upgrade Target|ZZZNoMatch/i,
    );
  });

  test('ContractExpiryCentre emits contract_expiry_filtered and contract_expiry_action_clicked with zero PII', () => {
    const squad = makeComponentSquad()
      .slice(0, 7)
      .map((p, idx) => ({
        ...p,
        id: `ce-p-${idx}`,
        name: `Expiring Player ${idx}`,
        expires: '31/12/2026',
      }));
    const advice = squad.map((player) => ({
      player,
      squadTier: 'senior',
      primaryBucketCode: 'ST',
      abilityReadinessTier: 'starter_level',
      abilityReadinessLabel: 'Starter',
      clubWidePositionRank: 1,
      verdict: 'Sell / Transfer List',
      priority: 'High',
      monthsLeft: 4,
      annualWage: 166_400,
      tags: [],
      headline: 'Sell now',
      rationale: 'Peak value window',
      recommendedMove: 'Sell or renew',
    })) as unknown as PlayerTransferAdvice[];

    const summary = buildContractExpiryCentre({
      players: advice,
      staff: [
        {
          id: 'ce-st-1',
          name: 'Expiring Coach',
          role: 'Coach',
          age: 44,
          nation: 'BEL',
          club: 'KVV Zelzate',
          wagePw: 900,
          expires: '31/12/2026',
          attributes: {},
        },
      ],
      saveDate: '01/07/2026',
      decisions: { 'player:ce-p-0': 'sell' },
    });

    render(
      <CurrencyProvider currencySymbol="£">
        <ContractExpiryCentre
          summary={summary}
          onSetDecision={() => {}}
          onClearAll={() => {}}
          onSelectPlayer={() => {}}
          onFindSimilar={() => {}}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Show all 8 expiring contracts/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Expiring Player 0' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Find similar replacements for Expiring Player 0' }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Show fewer/i }));
    fireEvent.click(screen.getByRole('button', { name: /Staff \(1\)/i }));
    fireEvent.change(screen.getByLabelText('Sort expiring contracts'), {
      target: { value: 'wage' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Sort direction|Toggle sort|Ascending|Descending/i }),
    );
    const searchInput = screen.getByLabelText('Search expiring contracts');
    fireEvent.change(searchInput, { target: { value: 'N' } });
    fireEvent.change(searchInput, { target: { value: 'NoSuchExpiringPerson' } });
    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));

    const filterEvents = captured.filter((e) => e.event === 'contract_expiry_filtered');
    const actionEvents = captured.filter((e) => e.event === 'contract_expiry_action_clicked');

    assert.deepEqual(
      filterEvents.map((e) => e.properties?.control),
      ['expand', 'expand', 'kind', 'sort_key', 'sort_dir', 'search', 'reset'],
    );
    assert.deepEqual(
      actionEvents.map((e) => e.properties?.action),
      ['open_player', 'find_similar'],
    );
    assert.doesNotMatch(
      JSON.stringify(captured),
      /Expiring Player|Expiring Coach|NoSuchExpiringPerson/i,
    );
  });

  test('RelegatedClubRaidsTab emits relegated_raids_action_clicked for inspect, track toggle, and club expansion', () => {
    const targets = Array.from({ length: 10 }, (_, idx) => ({
      uid: 7000 + idx,
      name: `Raid Target ${idx}`,
      age: 21,
      nationality: 'BEL',
      primaryPosition: 'CM',
      estimatedValueEur: 500_000,
      wagePw: 1200,
      contractEnd: '30/06/2027',
      raidScore: 80 - idx,
      raidReason: 'Relegated value',
      releaseClauseEur: 0,
      ability: 3.5,
      potential: 4.0,
      keyAttributes: [],
      attributes: {},
    }));
    const report: RelegatedClubRaidsReport = {
      available: true,
      fromDivisionName: 'Pro League',
      toDivisionName: 'Pro League',
      sameDivision: true,
      unavailableReason: null,
      relegatedClubs: [
        {
          clubName: 'Relegated Secret FC',
          clubUid: 88,
          previousPosition: 16,
          reputation: 4500,
          weeklyWageBill: 12000,
          targets:
            targets as unknown as RelegatedClubRaidsReport['relegatedClubs'][number]['targets'],
        },
      ],
      totalTargets: targets.length,
    };

    render(
      <RelegatedClubRaidsTab
        report={report}
        fromDate="01/05/2026"
        toDate="15/08/2026"
        currencySymbol="£"
        onOpenShortlistTarget={() => {}}
        onToggleTrackTarget={() => {}}
        trackedTargetUids={new Set()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Raid Target 0' }));
    fireEvent.click(screen.getAllByRole('button', { name: /^Track\b/i })[0]!);
    fireEvent.click(screen.getByRole('button', { name: /Show All \(10\)/i }));

    const raidEvents = captured.filter((e) => e.event === 'relegated_raids_action_clicked');
    assert.deepEqual(
      raidEvents.map((e) => ({
        action: e.properties?.action,
        tracked: e.properties?.tracked,
        expanded: e.properties?.expanded,
      })),
      [
        { action: 'inspect_target', tracked: undefined, expanded: undefined },
        { action: 'track_toggle', tracked: true, expanded: undefined },
        { action: 'toggle_club_expand', tracked: undefined, expanded: true },
      ],
    );
    assert.doesNotMatch(JSON.stringify(captured), /Raid Target|Relegated Secret FC/i);
  });

  test('CommandPaletteModal emits Conquest Dex destination_override, StrictMode-safe zero results, and dismissal once without duplicating after selection', () => {
    const featureOpens: string[] = [];
    const unregister = registerUsageSignalTelemetrySink((event, props) => {
      if (event === 'feature_opened' && typeof props.feature === 'string') {
        featureOpens.push(props.feature);
      }
    });

    try {
      // 1. Conquest Dex jump -> destination_override and NO dismissal event
      const firstView = render(
        <StrictMode>
          <CommandPaletteModal
            isOpen={true}
            onClose={() => {}}
            players={makeComponentSquad()}
            staff={[]}
            scoutTargets={[]}
            activeShape="4-3-3 DM Wide"
            onSelectTab={() => {}}
            onSelectPlayer={() => {}}
            onSelectStaff={() => {}}
            onChangeShape={() => {}}
            onOpenKnowledgeBase={() => {}}
            usageSignalsEnabled={true}
            onToggleUsageSignals={() => {}}
          />
        </StrictMode>,
      );

      assert.deepEqual(featureOpens, ['command_palette_open']);
      const searchInput = screen.getByRole('combobox');
      fireEvent.change(searchInput, { target: { value: 'conquest' } });
      fireEvent.keyDown(searchInput, { key: 'Enter' });

      const selectEvent = captured.find((e) => e.event === 'command_palette_item_selected');
      assert.equal(selectEvent?.properties?.destination_override, 'conquest_dex');
      assert.equal(
        captured.some((e) => e.event === 'command_palette_dismissed'),
        false,
      );
      firstView.unmount();

      // 2. Zero results (StrictMode-safe) + close_button dismissal
      captured.length = 0;
      const secondView = render(
        <StrictMode>
          <CommandPaletteModal
            isOpen={true}
            onClose={() => {}}
            players={makeComponentSquad()}
            staff={[]}
            scoutTargets={[]}
            activeShape="4-3-3 DM Wide"
            onSelectTab={() => {}}
            onSelectPlayer={() => {}}
            onSelectStaff={() => {}}
            onChangeShape={() => {}}
            onOpenKnowledgeBase={() => {}}
            usageSignalsEnabled={true}
            onToggleUsageSignals={() => {}}
          />
        </StrictMode>,
      );

      const input2 = screen.getByRole('combobox');
      fireEvent.change(input2, { target: { value: 'zzznomatch123' } });
      const zeroEvents = captured.filter((e) => e.event === 'command_palette_zero_results');
      assert.equal(zeroEvents.length, 1);
      assert.equal(zeroEvents[0]?.properties?.query_length_bucket, 'long');
      assert.equal(zeroEvents[0]?.properties?.has_loaded_save, true);

      fireEvent.click(screen.getByRole('button', { name: 'Close Command Palette' }));
      const dismissEvents = captured.filter((e) => e.event === 'command_palette_dismissed');
      assert.equal(dismissEvents.length, 1);
      assert.equal(dismissEvents[0]?.properties?.dismiss_method, 'close_button');
      assert.equal(dismissEvents[0]?.properties?.used_search, true);
      assert.equal(dismissEvents[0]?.properties?.had_zero_results, true);
      assert.doesNotMatch(JSON.stringify(captured), /zzznomatch123/i);
      secondView.unmount();

      // 3. Escape dismissal
      captured.length = 0;
      const thirdView = render(
        <CommandPaletteModal
          isOpen={true}
          onClose={() => {}}
          players={[]}
          staff={[]}
          scoutTargets={[]}
          activeShape="4-3-3 DM Wide"
          onSelectTab={() => {}}
          onSelectPlayer={() => {}}
          onSelectStaff={() => {}}
          onChangeShape={() => {}}
          onOpenKnowledgeBase={() => {}}
          usageSignalsEnabled={true}
          onToggleUsageSignals={() => {}}
        />,
      );
      fireEvent.keyDown(window, { key: 'Escape' });
      const escDismiss = captured.filter((e) => e.event === 'command_palette_dismissed');
      assert.equal(escDismiss.length, 1);
      assert.equal(escDismiss[0]?.properties?.dismiss_method, 'escape');
      assert.equal(escDismiss[0]?.properties?.used_search, false);
      assert.equal(escDismiss[0]?.properties?.query_length_bucket, 'empty');
      thirdView.unmount();
    } finally {
      unregister();
    }
  });

  test('MobileMoreSheet emits mobile_more_open, mobile_more_item_selected, mobile_more_dismissed, and emits zero events when disabling Usage Signals', () => {
    const featureOpens: string[] = [];
    const unregister = registerUsageSignalTelemetrySink((event, props) => {
      if (event === 'feature_opened' && typeof props.feature === 'string') {
        featureOpens.push(props.feature);
      }
    });

    const mobileMoreBaseProps = {
      isOpen: true,
      onClose: () => {},
      activeTab: 'sync' as const,
      onSelectSecondaryTab: () => {},
      onSelectAnyTab: () => {},
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => {},
      onOpenSaveLibrary: () => {},
      onExportBackup: () => {},
      onRequestRestore: () => {},
      onResetMemory: () => {},
      onPromptInstall: () => {},
      onApplyUpdate: () => {},
      usageSignalsEnabled: true,
      onToggleUsageSignals: () => {},
      matchesCount: 4,
      staffCount: 5,
      playersCount: 22,
      hasLoadedSave: true,
      hasBackupableData: true,
      isDemoMode: false,
      clubName: 'KVV Zelzate',
      saveDate: '01/07/2026',
      isOnline: true,
      isRestoredFromMemory: false,
      isInstalled: false,
      canPromptInstall: false,
      isIosSafari: false,
      updateAvailable: false,
    };

    try {
      // 1. Open + select navigation item -> mobile_more_open + mobile_more_item_selected, NO dismiss
      const view1 = render(
        <StrictMode>
          <MobileMoreSheet {...mobileMoreBaseProps} />
        </StrictMode>,
      );

      assert.deepEqual(featureOpens, ['mobile_more_open']);
      fireEvent.click(screen.getByRole('button', { name: /Staff/i }));
      const selectedEvents = captured.filter((e) => e.event === 'mobile_more_item_selected');
      assert.equal(selectedEvents.length, 1);
      assert.equal(selectedEvents[0]?.properties?.item_group, 'section');
      assert.equal(selectedEvents[0]?.properties?.item_id, 'staff');
      assert.equal(selectedEvents[0]?.properties?.is_active_section, false);
      assert.equal(
        captured.some((e) => e.event === 'mobile_more_dismissed'),
        false,
      );
      view1.unmount();

      // 2. Open + toggle Storage & Privacy + Escape dismiss -> had_interaction: true
      captured.length = 0;
      const view2 = render(<MobileMoreSheet {...mobileMoreBaseProps} />);
      fireEvent.click(screen.getByRole('button', { name: /Storage & Privacy/i }));
      fireEvent.keyDown(window, { key: 'Escape' });
      const dismiss2 = captured.find((e) => e.event === 'mobile_more_dismissed');
      assert.equal(dismiss2?.properties?.dismiss_method, 'escape');
      assert.equal(dismiss2?.properties?.had_interaction, true);
      view2.unmount();

      // 3. Disabling Usage Signals (on -> off) emits zero selection or dismiss events
      captured.length = 0;
      const view3 = render(<MobileMoreSheet {...mobileMoreBaseProps} />);
      fireEvent.click(screen.getByRole('button', { name: /Storage & Privacy/i }));
      captured.length = 0; // clear disclosure toggle event before clicking opt-out
      fireEvent.click(screen.getByRole('switch', { name: /Usage signals/i }));
      fireEvent.keyDown(window, { key: 'Escape' });
      assert.equal(captured.length, 0, 'Disabling Usage Signals must emit zero events');
      view3.unmount();
    } finally {
      unregister();
    }
  });
});
