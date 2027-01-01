/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { CompareTrayProvider, useCompareTray } from '../context/CompareTrayContext';
import { createMemoryStorage, type StorageLike } from '../utils/browserStorage';
import {
  FM27_PROGRESSION_ARCHIVE_KEY,
  buildProgressionSnapshot,
  saveProgressionArchive,
} from '../utils/progressionDiff';
import { buildCompareTargetFromSquadPlayer } from '../utils/recruitmentHelpers';
import { DEMO_SNAPSHOT_HISTORY_STORAGE_KEY } from '../services/snapshotHistoryStorage';
import { createSaveHistoryPoint } from '../services/saveCache';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import type { PlayerRecord, RecruitmentCase, ShortlistRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { RecruitmentWorkspace } from './RecruitmentWorkspace';

function makeScoutedTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 8801,
    name: 'Matteo Rossi',
    age: 21,
    nationality: 'Italy',
    primaryPosition: 'ST (C)',
    positions: ['ST (C)'],
    currentClub: 'Brescia',
    expires: '30/06/2027',
    contractExpiryMonths: 3,
    isFreeAgent: false,
    isLoanCandidate: true,
    demandedWageEur: 950,
    transferValue: 350_000,
    abilityStars: 4.0,
    potentialStars: 4.5,
    personality: 'Resolute',
    attributes: {
      ...makeComponentPlayer().attributes,
      pace: 17,
      finishing: 16,
      offTheBall: 16,
    },
    ...overrides,
  } as RecruitmentTarget;
}

interface WrapperOptions {
  players?: PlayerRecord[];
  scoutedTargets?: RecruitmentTarget[];
  trackedTargets?: RecruitmentTarget[];
  cases?: RecruitmentCase[];
  shortlists?: ShortlistRecord[];
  finances?: React.ComponentProps<typeof RecruitmentWorkspace>['finances'];
  fastSync?: boolean;
  storage?: StorageLike;
  isDemoMode?: boolean;
  externalViewRequest?: {
    view: 'decisions' | 'shortlist' | 'audit' | 'raids';
    requestId: number;
  } | null;
  externalShortlistDrilldown?: React.ComponentProps<
    typeof RecruitmentWorkspace
  >['externalShortlistDrilldown'];
  onConsumeShortlistDrilldown?: (requestId: number) => void;
  onViewChange?: (view: 'decisions' | 'shortlist' | 'audit' | 'raids') => void;
  onRequestImport?: () => void;
  onTrySampleClub?: () => void;
  onViewSaveDiff?: () => void;
  onOpenFinances?: () => void;
  onAddCase?: (entry: Omit<RecruitmentCase, 'id' | 'updatedAt'>) => void;
  onToggleTrackTarget?: (target: RecruitmentTarget) => boolean;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onAskAnalyst?: (prompt: string) => void;
}

function renderWorkspace(opts: WrapperOptions = {}) {
  const storage = opts.storage ?? createMemoryStorage();
  return render(
    <CurrencyProvider currencySymbol="£">
      <WorkspaceSessionProvider
        isDemoMode={opts.isDemoMode ?? false}
        clubKey="club:kvv-zelzate"
        sessionResetNonce={0}
        storage={storage}
      >
        <CompareTrayProvider>
          <RecruitmentWorkspace
            players={opts.players ?? makeComponentSquad()}
            cases={opts.cases ?? []}
            shortlists={opts.shortlists ?? []}
            saveDate="14/03/2027"
            clubName="KVV Zelzate"
            scoutedTargets={opts.scoutedTargets ?? []}
            trackedTargets={opts.trackedTargets}
            fastSync={opts.fastSync}
            externalViewRequest={opts.externalViewRequest ?? null}
            onViewChange={opts.onViewChange}
            externalShortlistDrilldown={opts.externalShortlistDrilldown ?? null}
            onConsumeShortlistDrilldown={opts.onConsumeShortlistDrilldown}
            onRequestImport={opts.onRequestImport}
            onTrySampleClub={opts.onTrySampleClub}
            onAddCase={opts.onAddCase ?? (() => {})}
            onUpdateCase={() => {}}
            onDeleteCase={() => {}}
            onCreateShortlist={() => {}}
            onDeleteShortlist={() => {}}
            onRemoveFromShortlist={() => {}}
            onToggleTrackTarget={opts.onToggleTrackTarget}
            onSelectPlayer={opts.onSelectPlayer ?? (() => {})}
            onOpenShortlistTarget={opts.onOpenShortlistTarget}
            onViewSaveDiff={opts.onViewSaveDiff}
            onOpenFinances={opts.onOpenFinances}
            onAskAnalyst={opts.onAskAnalyst}
            finances={
              opts.finances ?? {
                balanceNum: 2_400_000,
                wagePayrollWeekly: 14_000,
                wageBudgetWeekly: 20_000,
                transferBudgetRemaining: 1_200_000,
              }
            }
            leagueContext={{
              competitionName: 'Challenger Pro League',
              leaguePosition: 2,
              totalClubs: 16,
            }}
          />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>
    </CurrencyProvider>,
  );
}

describe('R591 RecruitmentWorkspace behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    __resetFeedbackBusForTests();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders empty state when squad is empty and invokes import and sample-club actions', () => {
    let importCalls = 0;
    let sampleCalls = 0;

    renderWorkspace({
      players: [],
      scoutedTargets: [],
      onRequestImport: () => {
        importCalls += 1;
      },
      onTrySampleClub: () => {
        sampleCalls += 1;
      },
    });

    assert.ok(screen.getByText('No transfer advice yet'));

    const importBtn = screen.getByRole('button', { name: /Open Hub to import/i });
    fireEvent.click(importBtn);
    assert.equal(importCalls, 1);

    const sampleBtn = screen.getByRole('button', { name: /Try sample club/i });
    fireEvent.click(sampleBtn);
    assert.equal(sampleCalls, 1);
  });

  test('switches between Transfer Decisions, Shortlist, and Squad Audit tabs and filters squad advice', async () => {
    const target = makeScoutedTarget();
    const selectedPlayers: PlayerRecord[] = [];

    renderWorkspace({
      scoutedTargets: [target],
      onSelectPlayer: (p) => selectedPlayers.push(p),
    });

    // Starts on Decisions tab by default
    const decisionsTab = screen.getByRole('tab', { name: /Decisions/i });
    assert.equal(decisionsTab.getAttribute('aria-selected'), 'true');

    // Switch to Shortlist tab (lazy loaded)
    const shortlistTab = screen.getByRole('tab', { name: /Shortlist/i });
    fireEvent.click(shortlistTab);
    assert.equal(shortlistTab.getAttribute('aria-selected'), 'true');

    await waitFor(() => {
      assert.ok(screen.getByText('Matteo Rossi'));
    });

    // Switch to Squad Audit tab (lazy loaded)
    const auditTab = screen.getByRole('tab', { name: /Squad Audit/i });
    fireEvent.click(auditTab);
    assert.equal(auditTab.getAttribute('aria-selected'), 'true');

    const searchInput = await waitFor(() => screen.getByLabelText('Filter squad transfer advice'));
    fireEvent.change(searchInput, { target: { value: 'Sam Peeters' } });
    await waitFor(() => {
      assert.ok(screen.getAllByText(/Sam Peeters/i).length >= 1);
    });
  });

  test('handles target tracking (creating a case), compare tray docking, and Analyst shortlist comparison', async () => {
    const target1 = makeScoutedTarget({ uid: 8801, name: 'Matteo Rossi' });
    const target2 = makeScoutedTarget({
      uid: 8802,
      name: 'Luca Bianchi',
      primaryPosition: 'M (C)',
    });
    const addedCases: Array<Omit<RecruitmentCase, 'id' | 'updatedAt'>> = [];
    const openedCards: RecruitmentTarget[] = [];
    const analystPrompts: string[] = [];
    const messages: FeedbackMessage[] = [];
    const unsub = subscribeFeedback((m) => messages.push(m));

    try {
      renderWorkspace({
        scoutedTargets: [target1, target2],
        externalViewRequest: { view: 'shortlist', requestId: 1 },
        onAddCase: (entry) => addedCases.push(entry),
        onOpenShortlistTarget: (t) => openedCards.push(t),
        onAskAnalyst: (prompt) => analystPrompts.push(prompt),
      });

      await waitFor(() => {
        assert.ok(screen.getByText('Matteo Rossi'));
      });

      // Pin target -> pins target and creates RecruitmentCase via onAddCase
      const pinBtn = screen.getByRole('button', { name: 'Pin Matteo Rossi' });
      fireEvent.click(pinBtn);
      assert.equal(addedCases.length, 1);
      assert.equal(addedCases[0].playerName, 'Matteo Rossi');
      assert.ok(messages.some((m) => /Pinned Matteo Rossi/i.test(m.text)));

      // Unpin target
      fireEvent.click(screen.getByRole('button', { name: 'Pinned Matteo Rossi' }));
      assert.ok(messages.some((m) => /Unpinned Matteo Rossi/i.test(m.text)));

      // Add target to Compare Tray -> SelectionCompareDock renders dock bar
      const trayBtn = screen.getByRole('button', { name: 'Tray for Matteo Rossi' });
      fireEvent.click(trayBtn);
      await waitFor(() => {
        assert.ok(screen.getByLabelText('Player comparison dock'));
      });

      // Ask Analyst to compare shortlist
      const askAnalystBtn = screen.getByRole('button', { name: /Ask Analyst/i });
      fireEvent.click(askAnalystBtn);
      assert.equal(analystPrompts.length, 1);
      assert.match(analystPrompts[0], /Review my In-Game FM27 Shortlist/i);
      assert.match(analystPrompts[0], /Matteo Rossi/i);
    } finally {
      unsub();
    }
  });

  test('opens AgentQuoteEditorModal from Shortlist, saves a quote, and closes cleanly', async () => {
    const target = makeScoutedTarget({ uid: 8810, name: 'Jules Mercier' });

    renderWorkspace({
      scoutedTargets: [target],
      externalViewRequest: { view: 'shortlist', requestId: 1 },
    });

    await waitFor(() => {
      assert.ok(screen.getByText('Jules Mercier'));
    });

    const quoteBtn = screen.getByRole('button', { name: /Log Quote|Agent Quote/i });
    fireEvent.click(quoteBtn);

    await waitFor(() => {
      assert.ok(screen.getByRole('dialog'));
    });

    // Save quote modal
    const saveBtn = screen.getByRole('button', { name: /Save Quote/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      assert.equal(screen.queryByRole('dialog'), null);
    });
  });

  test('R642: externalViewRequest targeting raids renders relegated clubs, matching count, and dispatches Ask Analyst raid prompt', async () => {
    const storage = createMemoryStorage();
    const older = createSaveHistoryPoint({
      saveName: 'season1.fm',
      inGameDate: '2026-05-20',
      clubName: 'KVV Zelzate',
      capturedAt: '2026-05-20T10:00:00Z',
      players: makeComponentSquad(),
      divisionName: 'Premier Division',
      divisionClubs: [
        { clubUid: 101, clubName: 'KVV Zelzate', position: 4, reputation: 6200 },
        {
          clubUid: 102,
          clubName: 'Thornton United',
          position: 15,
          reputation: 5800,
          weeklyWageBill: 75_000,
          roster: [
            {
              uid: 901,
              name: 'Liam Carter',
              position: 'ST',
              positionGroup: 'FWD',
              age: 22,
              wagePw: 4200,
              contractEnd: '2029-06-30',
              marketValue: 450_000,
              abilityStars: 3.5,
              keyAttributes: [{ key: 'finishing', label: 'Finishing', value: 15 }],
            },
          ],
        },
        { clubUid: 103, clubName: 'Millbrook FC', position: 16, reputation: 5300 },
      ],
    });
    const newer = createSaveHistoryPoint({
      saveName: 'season2.fm',
      inGameDate: '2026-08-12',
      clubName: 'KVV Zelzate',
      capturedAt: '2026-08-12T10:00:00Z',
      players: makeComponentSquad(),
      divisionName: 'Premier Division',
      divisionClubs: [
        { clubUid: 101, clubName: 'KVV Zelzate', position: 2, reputation: 6400 },
        { clubUid: 201, clubName: 'Newcomer Athletic', position: 9, reputation: 5100 },
      ],
    });
    storage.setItem(`${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`, JSON.stringify([newer, older]));

    const analystPrompts: string[] = [];
    let journeyClicks = 0;

    renderWorkspace({
      storage,
      isDemoMode: true,
      externalViewRequest: { view: 'raids', requestId: 1 },
      onAskAnalyst: (prompt) => analystPrompts.push(prompt),
      onViewSaveDiff: () => {
        journeyClicks += 1;
      },
    });

    assert.ok(await screen.findByText('Thornton United'));
    assert.ok(screen.getByText('Millbrook FC'));
    assert.ok(screen.getByText('Liam Carter'));
    assert.ok(screen.getByRole('tab', { name: /Relegated Raids \(2\)/ }));

    const raidButtons = screen.getAllByRole('button', { name: /Scout Raid Targets/ });
    assert.ok(raidButtons.length >= 1);
    fireEvent.click(raidButtons[0]);

    await waitFor(() => {
      assert.equal(analystPrompts.length, 1);
    });
    assert.match(analystPrompts[0], /Thornton United|Millbrook FC/);

    fireEvent.click(screen.getByRole('button', { name: /Compare custom snapshots in Journey/i }));
    assert.equal(journeyClicks, 1);
  });

  test('R642: Relegated Club Raids view shows clear empty state with Journey link when fewer than two snapshots exist', async () => {
    const storage = createMemoryStorage();
    let journeyClicks = 0;

    renderWorkspace({
      storage,
      isDemoMode: true,
      externalViewRequest: { view: 'raids', requestId: 2 },
      onViewSaveDiff: () => {
        journeyClicks += 1;
      },
    });

    assert.ok(await screen.findByText(/Two same-division save snapshots are needed/i));
    fireEvent.click(screen.getByRole('button', { name: /Open Journey History/i }));
    assert.equal(journeyClicks, 1);
  });

  test('R672: emits workspace_subtab_viewed once per real Recruitment sub-tab transition and guards initial mount and no-op clicks', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r671_recruitment_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      renderWorkspace({ scoutedTargets: [makeScoutedTarget()] });

      // Initial mount on Decisions emits nothing
      assert.equal(captured.length, 0);

      // No-op click on active Decisions tab
      fireEvent.click(screen.getByRole('tab', { name: /Decisions/i }));
      assert.equal(captured.length, 0);

      // Real transitions across Shortlist, Squad Audit, and Relegated Raids
      fireEvent.click(screen.getByRole('tab', { name: /Shortlist/i }));
      fireEvent.click(screen.getByRole('tab', { name: /Shortlist/i }));
      fireEvent.click(screen.getByRole('tab', { name: /Squad Audit/i }));
      fireEvent.click(screen.getByRole('tab', { name: /Relegated Raids/i }));

      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'recruitment', subtab: 'shortlist' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'recruitment', subtab: 'audit' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'recruitment', subtab: 'raids' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R713: emits workspace_subtab_viewed once on mount for externalViewRequest and externalShortlistDrilldown', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r713_recruitment_deeplink_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const first = renderWorkspace({
        scoutedTargets: [makeScoutedTarget()],
        externalViewRequest: { view: 'raids', requestId: 1 },
      });
      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'recruitment', subtab: 'raids' },
        },
      ]);
      first.unmount();

      renderWorkspace({
        scoutedTargets: [makeScoutedTarget()],
        externalShortlistDrilldown: { tier: 'ALL', position: 'ST', requestId: 1 },
      });
      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'recruitment', subtab: 'raids' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'recruitment', subtab: 'shortlist' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R976: consumes externalShortlistDrilldown once, preserves applied slot filter when prop clears to null, and honors later externalViewRequest', () => {
    const consumedIds: number[] = [];
    const viewChanges: string[] = [];
    const target = makeScoutedTarget();
    const squad = makeComponentSquad();
    const storage = createMemoryStorage();

    const first = renderWorkspace({
      players: squad,
      storage,
      scoutedTargets: [target],
      externalShortlistDrilldown: {
        tier: 'ALL',
        position: 'ST',
        slotLabel: 'ST',
        ipRole: 'Advanced Forward',
        requestId: 7,
      },
      onConsumeShortlistDrilldown: (id) => consumedIds.push(id),
      onViewChange: (v) => viewChanges.push(v),
    });

    assert.deepEqual(consumedIds, [7]);
    assert.ok(viewChanges.includes('shortlist'));
    assert.equal(
      screen.getByRole('tab', { name: /Shortlist/i }).getAttribute('aria-selected'),
      'true',
    );

    // Clearing externalShortlistDrilldown to null after consumption must preserve the active shortlist view & filter
    first.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          sessionResetNonce={0}
          storage={storage}
        >
          <CompareTrayProvider>
            <RecruitmentWorkspace
              cases={[]}
              shortlists={[]}
              players={squad}
              saveDate="14/03/2027"
              clubName="KVV Zelzate"
              scoutedTargets={[target]}
              externalShortlistDrilldown={null}
              onConsumeShortlistDrilldown={(id) => consumedIds.push(id)}
              onViewChange={(v) => viewChanges.push(v)}
              onAddCase={() => {}}
              onUpdateCase={() => {}}
              onDeleteCase={() => {}}
              onCreateShortlist={() => {}}
              onDeleteShortlist={() => {}}
              onAddToShortlist={() => {}}
              onRemoveFromShortlist={() => {}}
              onSelectPlayer={() => {}}
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    assert.deepEqual(consumedIds, [7]);
    assert.equal(
      screen.getByRole('tab', { name: /Shortlist/i }).getAttribute('aria-selected'),
      'true',
    );

    // Rapid second drill-down with incremented requestId applies and consumes again
    first.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          sessionResetNonce={0}
          storage={storage}
        >
          <CompareTrayProvider>
            <RecruitmentWorkspace
              cases={[]}
              shortlists={[]}
              players={squad}
              saveDate="14/03/2027"
              clubName="KVV Zelzate"
              scoutedTargets={[target]}
              externalShortlistDrilldown={{
                tier: 'ALL',
                position: 'CM',
                slotLabel: 'CM',
                requestId: 8,
              }}
              onConsumeShortlistDrilldown={(id) => consumedIds.push(id)}
              onViewChange={(v) => viewChanges.push(v)}
              onAddCase={() => {}}
              onUpdateCase={() => {}}
              onDeleteCase={() => {}}
              onCreateShortlist={() => {}}
              onDeleteShortlist={() => {}}
              onAddToShortlist={() => {}}
              onRemoveFromShortlist={() => {}}
              onSelectPlayer={() => {}}
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    assert.deepEqual(consumedIds, [7, 8]);
    first.unmount();

    // Subsequent remount with consumed drill-down cleared to null honors externalViewRequest ('audit')
    renderWorkspace({
      players: squad,
      scoutedTargets: [target],
      externalShortlistDrilldown: null,
      externalViewRequest: { view: 'audit', requestId: 9 },
    });
    assert.equal(
      screen.getByRole('tab', { name: /Squad Audit/i }).getAttribute('aria-selected'),
      'true',
    );
  });

  test('R698: RecruitmentWorkspace defers progression archive load past paint and zero migrated views call loadProgressionArchive synchronously', async () => {
    for (const relPath of [
      'src/components/RecruitmentWorkspace.tsx',
      'src/components/recruitment/ShortlistView.tsx',
      'src/components/player-detail/EngineTab.tsx',
      'src/components/SquadAnalyticsTable.tsx',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      assert.doesNotMatch(
        src,
        /\bloadProgressionArchive\s*\(/,
        `${relPath} must use useDeferredProgressionArchive instead of calling loadProgressionArchive directly`,
      );
    }

    const players = makeComponentSquad();
    const backing = createMemoryStorage();
    saveProgressionArchive(
      [
        buildProgressionSnapshot('01/09/2026', 'KVV Zelzate', players, '2026-09-01T10:00:00Z'),
        buildProgressionSnapshot('01/03/2027', 'KVV Zelzate', players, '2027-03-01T10:00:00Z'),
      ],
      backing,
    );

    let progressionArchiveGets = 0;
    const spiedStorage: StorageLike = {
      getItem: (key) => {
        if (key === FM27_PROGRESSION_ARCHIVE_KEY) {
          progressionArchiveGets += 1;
        }
        return backing.getItem(key);
      },
      setItem: (key, value) => backing.setItem(key, value),
      removeItem: (key) => backing.removeItem(key),
    };

    renderWorkspace({ players, storage: spiedStorage });

    assert.equal(
      progressionArchiveGets,
      0,
      'RecruitmentWorkspace must not read progression archive synchronously before first paint',
    );
    assert.ok(
      harness.animationFrame.pendingCount() > 0,
      'Expected post-paint requestAnimationFrame callback for progression archive load',
    );

    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });

    assert.ok(
      progressionArchiveGets >= 1,
      'RecruitmentWorkspace should load progression archive after the post-paint frame flushes',
    );
  });

  test('R698/R785/R824: defers shortlistAudit on cold Decisions mount until planner or queues open and gates Raids until CompareTray or subtabs activate', async () => {
    const players = makeComponentSquad();
    let shortlistEvalReads = 0;
    const baseTarget = makeScoutedTarget({ uid: 9901, name: 'Gated Target' });
    const trackedAttributes = baseTarget.attributes;
    const spiedTarget: RecruitmentTarget = { ...baseTarget };
    Object.defineProperty(spiedTarget, 'attributes', {
      enumerable: true,
      configurable: true,
      get() {
        shortlistEvalReads += 1;
        return trackedAttributes;
      },
    });

    const storage = createMemoryStorage();

    // 1. Cold Decisions mount with lower queues and planner collapsed defers shortlist evaluation
    //    and shows squad gap count in collapsed WindowTransferPlannerPanel summary bar.
    const view = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          sessionResetNonce={0}
          storage={storage}
        >
          <CompareTrayProvider>
            <RecruitmentWorkspace
              players={players}
              cases={[]}
              shortlists={[]}
              saveDate="14/03/2027"
              clubName="KVV Zelzate"
              scoutedTargets={[spiedTarget]}
              finances={{
                balanceNum: 2_000_000,
                wagePayrollWeekly: 12_000,
                wageBudgetWeekly: 18_000,
                transferBudgetRemaining: 500_000,
              }}
              onAddCase={() => {}}
              onUpdateCase={() => {}}
              onDeleteCase={() => {}}
              onCreateShortlist={() => {}}
              onDeleteShortlist={() => {}}
              onRemoveFromShortlist={() => {}}
              onSelectPlayer={() => {}}
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.equal(
      shortlistEvalReads,
      0,
      'Cold Decisions mount with collapsed queues and planner must defer evaluateInGameShortlist',
    );
    assert.ok(
      view.getByTestId('window-plan-summary-bar'),
      'WindowTransferPlannerPanel should render its collapsed summary bar on initial load',
    );
    const collapsedFilledText = view.getByTestId('window-plan-filled-summary').textContent ?? '';
    assert.match(
      collapsedFilledText,
      /squad gap/i,
      'Collapsed summary bar should show squad gap count rather than 0/N slots filled before audit runs',
    );
    assert.doesNotMatch(collapsedFilledText, /0\/\d+\s+slot/i);

    // Expanding the planner immediately evaluates shortlist and shows the populated pick
    fireEvent.click(view.getByTestId('window-plan-toggle-btn'));
    assert.ok(
      shortlistEvalReads > 0,
      'Expanding WindowTransferPlannerPanel must evaluate shortlisted targets immediately',
    );
    assert.ok(
      view.getByText(/Picked: Gated Target/),
      'WindowTransferPlannerPanel must receive populated shortlist picks on expand',
    );

    view.unmount();

    // 2. Empty shortlist on Decisions short-circuits cleanly without errors
    const emptyDecisionsView = renderWorkspace({
      players,
      scoutedTargets: [],
      storage,
      externalViewRequest: { view: 'decisions', requestId: 1 },
    });
    assert.ok(emptyDecisionsView.getByTestId('window-transfer-planner'));
    emptyDecisionsView.unmount();

    // 3. Cold Raids mount stays gated during initial render and budget/tactic updates,
    //    and with a single squad player in CompareTray; adding a single shortlist target
    //    to CompareTray activates shortlist evaluation.
    shortlistEvalReads = 0;
    const squadCompareTarget = buildCompareTargetFromSquadPlayer(players[0]!);

    const TrayDriver: React.FC = () => {
      const tray = useCompareTray();
      return (
        <div>
          <button type="button" onClick={() => tray.toggle(squadCompareTarget)}>
            Add Squad Player To Tray
          </button>
          <button type="button" onClick={() => tray.clear()}>
            Clear Tray
          </button>
          <button type="button" onClick={() => tray.toggle(spiedTarget)}>
            Add Shortlist Target To Tray
          </button>
        </div>
      );
    };

    const raidsView = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          sessionResetNonce={0}
          storage={storage}
        >
          <CompareTrayProvider>
            <TrayDriver />
            <RecruitmentWorkspace
              players={players}
              cases={[]}
              shortlists={[]}
              saveDate="14/03/2027"
              clubName="KVV Zelzate"
              scoutedTargets={[spiedTarget]}
              finances={{
                balanceNum: 2_000_000,
                wagePayrollWeekly: 12_000,
                wageBudgetWeekly: 18_000,
                transferBudgetRemaining: 500_000,
              }}
              externalViewRequest={{ view: 'raids', requestId: 2 }}
              onAddCase={() => {}}
              onUpdateCase={() => {}}
              onDeleteCase={() => {}}
              onCreateShortlist={() => {}}
              onDeleteShortlist={() => {}}
              onRemoveFromShortlist={() => {}}
              onSelectPlayer={() => {}}
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.equal(shortlistEvalReads, 0, 'Cold Raids mount must not run evaluateInGameShortlist');

    // Updating transferBudgetRemaining / lastMatchTactic while gated on Raids -> still 0 evaluations
    raidsView.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          sessionResetNonce={0}
          storage={storage}
        >
          <CompareTrayProvider>
            <TrayDriver />
            <RecruitmentWorkspace
              players={players}
              cases={[]}
              shortlists={[]}
              saveDate="14/03/2027"
              clubName="KVV Zelzate"
              scoutedTargets={[spiedTarget]}
              finances={{
                balanceNum: 2_000_000,
                wagePayrollWeekly: 12_000,
                wageBudgetWeekly: 18_000,
                transferBudgetRemaining: 950_000,
              }}
              lastMatchTactic={{
                source: 'active_save_tactic',
                tacticName: 'Control 4-2-3-1',
                styleName: 'Control Possession',
                mentality: 'Positive',
                inPossessionFormation: '4-2-3-1',
                outOfPossessionFormation: '4-4-2',
                teamInstructions: {
                  inPossession: [],
                  inTransition: [],
                  outOfPossession: [],
                },
                starters: [],
                substitutes: [],
                hasDecodedInstructions: false,
                tacticalEffectivenessScore: 75,
                tacticalEffectivenessNotes: [],
              }}
              externalViewRequest={{ view: 'raids', requestId: 2 }}
              onAddCase={() => {}}
              onUpdateCase={() => {}}
              onDeleteCase={() => {}}
              onCreateShortlist={() => {}}
              onDeleteShortlist={() => {}}
              onRemoveFromShortlist={() => {}}
              onSelectPlayer={() => {}}
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.equal(
      shortlistEvalReads,
      0,
      'Updating budget or tactic while on Raids must not evaluate shortlist',
    );

    // Adding a squad player as sole compare tray item does not need shortlist audit
    fireEvent.click(screen.getByRole('button', { name: 'Add Squad Player To Tray' }));
    assert.equal(
      shortlistEvalReads,
      0,
      'Single squad player in compare tray must keep shortlist audit gated',
    );

    // Replacing with a single shortlist target activates shortlist audit
    fireEvent.click(screen.getByRole('button', { name: 'Clear Tray' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Shortlist Target To Tray' }));
    assert.ok(
      shortlistEvalReads > 0,
      'Single shortlist target in compare tray must enable shortlist evaluation',
    );

    // Switching to Shortlist and Squad Audit subviews also renders evaluated shortlist data
    fireEvent.click(screen.getByRole('button', { name: 'Clear Tray' }));
    shortlistEvalReads = 0;
    fireEvent.click(screen.getByRole('tab', { name: /Shortlist/i }));
    assert.ok(await screen.findByText('Gated Target'));
    assert.ok(shortlistEvalReads > 0, 'Switching to Shortlist tab must evaluate shortlist');

    raidsView.unmount();

    // 4. Cold Raids -> Squad Audit tab triggers shortlist evaluation
    shortlistEvalReads = 0;
    renderWorkspace({
      players,
      scoutedTargets: [spiedTarget],
      storage,
      externalViewRequest: { view: 'raids', requestId: 3 },
    });
    assert.equal(shortlistEvalReads, 0);
    fireEvent.click(screen.getByRole('tab', { name: /Squad Audit/i }));
    assert.ok(
      shortlistEvalReads > 0,
      'Switching from Raids to Squad Audit tab must trigger shortlist evaluation',
    );
  });

  test('R804: recomputes shortlistAudit when pendingBidsTransferBudgetRemaining changes via activeTransferOffers', () => {
    const players = makeComponentSquad();
    let budgetGateReads = 0;
    const baseTarget = makeScoutedTarget({
      uid: 9902,
      name: 'Pending Bid Target',
      transferValue: 1_500_000,
    });
    const spiedTarget: RecruitmentTarget = { ...baseTarget };
    Object.defineProperty(spiedTarget, 'transferValue', {
      enumerable: true,
      configurable: true,
      get() {
        budgetGateReads += 1;
        return 1_500_000;
      },
    });
    const stableTargets = [spiedTarget];

    const storage = createMemoryStorage();
    const sharedFinances = {
      balanceNum: 5_000_000,
      wagePayrollWeekly: 12_000,
      wageBudgetWeekly: 25_000,
      transferBudgetRemaining: 2_000_000,
    };

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          sessionResetNonce={0}
          storage={storage}
        >
          <CompareTrayProvider>
            <RecruitmentWorkspace
              players={players}
              cases={[]}
              shortlists={[]}
              saveDate="14/03/2027"
              clubName="KVV Zelzate"
              scoutedTargets={stableTargets}
              finances={sharedFinances}
              activeTransferOffers={[]}
              onAddCase={() => {}}
              onUpdateCase={() => {}}
              onDeleteCase={() => {}}
              onCreateShortlist={() => {}}
              onDeleteShortlist={() => {}}
              onRemoveFromShortlist={() => {}}
              onSelectPlayer={() => {}}
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.equal(
      budgetGateReads,
      0,
      'Cold Decisions mount with collapsed planner must defer shortlist evaluation',
    );
    fireEvent.click(view.getByTestId('window-plan-toggle-btn'));
    const initialReads = budgetGateReads;
    assert.ok(initialReads > 0, 'Expanding planner on Decisions should evaluate shortlist');

    // Re-render with an active incoming bid (same transferBudgetRemaining & stableTargets, different pendingBidsTransferBudgetRemaining)
    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:kvv-zelzate"
          sessionResetNonce={0}
          storage={storage}
        >
          <CompareTrayProvider>
            <RecruitmentWorkspace
              players={players}
              cases={[]}
              shortlists={[]}
              saveDate="14/03/2027"
              clubName="KVV Zelzate"
              scoutedTargets={stableTargets}
              finances={sharedFinances}
              activeTransferOffers={[
                {
                  id: 1,
                  playerName: 'Rival Midfielder',
                  direction: 'incoming',
                  fee: 1_500_000,
                  status: 'Pending',
                  otherClubName: 'Other FC',
                },
              ]}
              onAddCase={() => {}}
              onUpdateCase={() => {}}
              onDeleteCase={() => {}}
              onCreateShortlist={() => {}}
              onDeleteShortlist={() => {}}
              onRemoveFromShortlist={() => {}}
              onSelectPlayer={() => {}}
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.ok(
      budgetGateReads > initialReads,
      'Changing activeTransferOffers must invalidate shortlistAudit memo via pendingBidsTransferBudgetRemaining',
    );
  });

  test('R824: gates useRelegatedClubRaids until raids tab is active and evaluates shortlist on Auto-build from collapsed planner', async () => {
    const players = makeComponentSquad();
    const storage = createMemoryStorage();
    const older = createSaveHistoryPoint({
      saveName: 'season1.fm',
      inGameDate: '2026-05-20',
      clubName: 'KVV Zelzate',
      capturedAt: '2026-05-20T10:00:00Z',
      players,
      divisionName: 'Premier Division',
      divisionClubs: [
        { clubUid: 101, clubName: 'KVV Zelzate', position: 4, reputation: 6200 },
        { clubUid: 102, clubName: 'Thornton United', position: 15, reputation: 5800 },
      ],
    });
    const newer = createSaveHistoryPoint({
      saveName: 'season2.fm',
      inGameDate: '2026-08-12',
      clubName: 'KVV Zelzate',
      capturedAt: '2026-08-12T10:00:00Z',
      players,
      divisionName: 'Premier Division',
      divisionClubs: [
        { clubUid: 101, clubName: 'KVV Zelzate', position: 2, reputation: 6400 },
        { clubUid: 201, clubName: 'Newcomer Athletic', position: 9, reputation: 5100 },
      ],
    });
    storage.setItem(`${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`, JSON.stringify([newer, older]));

    const target = makeScoutedTarget({ uid: 9920, name: 'Auto Build Pick' });

    renderWorkspace({
      players,
      scoutedTargets: [target],
      storage,
      isDemoMode: true,
    });

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
    const raidsTabBefore = screen.getByRole('tab', { name: /Relegated Raids/i });
    assert.doesNotMatch(
      raidsTabBefore.textContent ?? '',
      /\(1\)/,
      'useRelegatedClubRaids must stay idle while viewing Decisions so no relegated count is computed eagerly',
    );

    // Clicking Auto-build while collapsed expands planner and populates the evaluated pick
    fireEvent.click(screen.getByTestId('window-plan-auto-build-btn'));
    assert.ok(
      screen.getByText(/Picked: Auto Build Pick/),
      'Auto-build from collapsed planner must evaluate shortlist and render populated pick',
    );

    // Switching to Relegated Raids activates the loader and surfaces Thornton United
    fireEvent.click(raidsTabBefore);
    assert.ok(await screen.findByText('Thornton United'));
    assert.ok(screen.getByRole('tab', { name: /Relegated Raids \(1\)/ }));
  });

  test('R805: Loan Strategy drilldown matches healthy-budget loan candidates and falls back to ALL on Fast Sync or zero realistic matches', async () => {
    const players = makeComponentSquad();
    const storage = createMemoryStorage();
    const healthyLoanCandidate = makeScoutedTarget({
      uid: 9910,
      name: 'Healthy Budget Loan Target',
      age: 20,
      primaryPosition: 'ST (C)',
      isFreeAgent: false,
      isLoanCandidate: true,
      squadStatus: 'Fringe Player',
      transferValue: 500_000,
    });
    const stretchLoanCandidate = makeScoutedTarget({
      uid: 9911,
      name: 'Unverified Stretch Loanee',
      age: 20,
      primaryPosition: 'ST (C)',
      isFreeAgent: false,
      isLoanCandidate: true,
      squadStatus: undefined,
      transferValue: 500_000,
    });

    // 1. Healthy budget save with a realistic loan candidate -> drilldown opens Shortlist with candidate visible (not zero rows)
    const healthyView = renderWorkspace({
      players,
      scoutedTargets: [healthyLoanCandidate],
      storage,
      finances: {
        balanceNum: 25_000_000,
        wagePayrollWeekly: 12_000,
        wageBudgetWeekly: 50_000,
        transferBudgetRemaining: 10_000_000,
      },
      externalViewRequest: { view: 'decisions', requestId: 10 },
    });

    // Open Loans queue accordion if collapsed, then click Shortlisted Loan Options CTA
    const loansToggle = screen.getByRole('button', { name: /Loan Decisions/i });
    if (loansToggle.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(loansToggle);
    }
    const headerCta = await screen.findByRole('button', { name: /Shortlisted Loan Options/i });
    assert.match(headerCta.textContent ?? '', /1 realistic \/ 1/i);
    fireEvent.click(headerCta);

    assert.ok(
      await screen.findByText('Healthy Budget Loan Target'),
      'Expected healthy-budget loan candidate to appear after Loan Strategy drilldown',
    );
    healthyView.unmount();

    // 2. Zero realistic matches (Stretch only) -> drilldown relaxes loanRealism to ALL so candidate is visible
    const stretchView = renderWorkspace({
      players,
      scoutedTargets: [stretchLoanCandidate],
      storage,
      finances: {
        balanceNum: 25_000_000,
        wagePayrollWeekly: 12_000,
        wageBudgetWeekly: 50_000,
        transferBudgetRemaining: 10_000_000,
      },
      externalViewRequest: { view: 'decisions', requestId: 11 },
    });

    const loansToggle2 = screen.getByRole('button', { name: /Loan Decisions/i });
    if (loansToggle2.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(loansToggle2);
    }
    const stretchCta = await screen.findByRole('button', { name: /Shortlisted Loan Options/i });
    assert.match(stretchCta.textContent ?? '', /0 realistic \/ 1/i);
    fireEvent.click(stretchCta);

    assert.ok(
      await screen.findByText('Unverified Stretch Loanee'),
      'Expected drilldown with 0 realistic matches to fall back to loanRealism ALL instead of zero rows',
    );
    stretchView.unmount();
  });

  test('R820: omits persistent Club Strategy right rail on Shortlist, opens on-demand Club Finances drawer, and keeps rail on other Transfers views', async () => {
    const storage = createMemoryStorage();
    const { container } = renderWorkspace({
      scoutedTargets: [makeScoutedTarget({ uid: 9911, name: 'R820 Full Width Target' })],
      storage,
      externalViewRequest: { view: 'decisions', requestId: 20 },
    });

    // Decisions tab renders the persistent right rail
    assert.ok(
      container.querySelector('aside[aria-label="Club Strategy and Finances"]'),
      'Expected persistent Club Strategy right rail on Decisions tab',
    );

    // Switch to Shortlist -> persistent right rail is omitted
    fireEvent.click(screen.getByRole('tab', { name: /Shortlist/i }));
    assert.ok(
      await screen.findByText('R820 Full Width Target'),
      'Expected ShortlistView to mount on Shortlist tab',
    );
    assert.ok(
      container.querySelector('aside[aria-label="Club Strategy and Finances"]') === null,
      'Expected persistent Club Strategy right rail to be omitted on Shortlist tab',
    );

    // Open on-demand Club Strategy & Finances drawer from Shortlist header
    const clubFinancesBtn = screen.getByRole('button', { name: /Club Finances/i });
    assert.equal(clubFinancesBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(clubFinancesBtn);
    assert.equal(clubFinancesBtn.getAttribute('aria-expanded'), 'true');
    const drawer = screen.getByTestId('shortlist-club-finances-drawer');
    assert.ok(drawer, 'Expected on-demand Club Strategy & Finances drawer to open');
    assert.ok(
      drawer.textContent?.includes('Bank Balance & Wage Cap'),
      'Expected drawer to render Club Strategy & Finances metrics',
    );

    // Close the drawer via its close button
    fireEvent.click(screen.getByRole('button', { name: 'Close Club Strategy & Finances' }));
    assert.ok(
      screen.queryByTestId('shortlist-club-finances-drawer') === null,
      'Expected Club Strategy & Finances drawer to close',
    );
    assert.equal(clubFinancesBtn.getAttribute('aria-expanded'), 'false');

    // Switching to Squad Audit and Relegated Raids restores the persistent right rail
    fireEvent.click(screen.getByRole('tab', { name: /Squad Audit/i }));
    assert.ok(
      container.querySelector('aside[aria-label="Club Strategy and Finances"]'),
      'Expected persistent Club Strategy right rail on Squad Audit tab',
    );

    fireEvent.click(screen.getByRole('tab', { name: /Relegated Raids/i }));
    assert.ok(
      container.querySelector('aside[aria-label="Club Strategy and Finances"]'),
      'Expected persistent Club Strategy right rail on Relegated Raids tab',
    );
  });

  test('R828/R888: RecruitmentWorkspace catches relegatedClubRaids dynamic import rejection at runtime and emits feedback.error toast', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    const storage = createMemoryStorage();
    const older = createSaveHistoryPoint({
      saveName: 'season1.fm',
      inGameDate: '2026-05-20',
      clubName: 'KVV Zelzate',
      capturedAt: '2026-05-20T10:00:00Z',
      players: makeComponentSquad(),
      divisionName: 'Premier Division',
      divisionClubs: [
        { clubUid: 101, clubName: 'KVV Zelzate', position: 4, reputation: 6200 },
        { clubUid: 102, clubName: 'Thornton United', position: 15, reputation: 5800 },
        { clubUid: 103, clubName: 'Millbrook FC', position: 16, reputation: 5300 },
      ],
    });
    const newer = createSaveHistoryPoint({
      saveName: 'season2.fm',
      inGameDate: '2026-08-12',
      clubName: 'KVV Zelzate',
      capturedAt: '2026-08-12T10:00:00Z',
      players: makeComponentSquad(),
      divisionName: 'Premier Division',
      divisionClubs: [
        { clubUid: 101, clubName: 'KVV Zelzate', position: 2, reputation: 6400 },
        { clubUid: 201, clubName: 'Newcomer Athletic', position: 9, reputation: 5100 },
      ],
    });
    storage.setItem(`${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`, JSON.stringify([newer, older]));

    const feedbackMessages: FeedbackMessage[] = [];
    const unsubFeedback = subscribeFeedback((m) => feedbackMessages.push(m));
    const analystPrompts: string[] = [];

    try {
      renderWorkspace({
        storage,
        isDemoMode: true,
        externalViewRequest: { view: 'raids', requestId: 888 },
        onAskAnalyst: (prompt) => analystPrompts.push(prompt),
      });

      assert.ok(await screen.findByText('Thornton United'));
      const raidButtons = screen.getAllByRole('button', { name: /Scout Raid Targets/ });
      assert.ok(raidButtons.length >= 1);

      injectLazyModuleFault({
        kind: 'module',
        key: 'RecruitmentWorkspace:relegatedClubRaids',
        error: new Error('Offline relegatedClubRaids chunk failure'),
        times: 1,
      });

      fireEvent.click(raidButtons[0]);

      await waitFor(() => {
        assert.ok(
          feedbackMessages.some(
            (m) =>
              m.tone === 'error' &&
              m.text.includes('Could not open relegated club briefing. Reload and try again.'),
          ),
          'Expected feedback.error toast when relegatedClubRaids dynamic import rejects',
        );
      });
      assert.equal(analystPrompts.length, 0);
      await harness.flushMicrotasks(10);
      assert.deepEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      unsubFeedback();
      resetLazyModuleFaults();
    }
  });

  test('R867: forwards onOpenFinances to WindowTransferPlannerPanel post-export banner and hides button when omitted or on storage warning', () => {
    const target = makeScoutedTarget({ uid: 9967, name: 'R867 Sandbox Striker' });
    let openFinancesCalls = 0;

    // 1. Positive export with onOpenFinances -> shows Open Finance Sandbox button and invokes callback
    const positiveView = renderWorkspace({
      scoutedTargets: [target],
      externalViewRequest: { view: 'decisions', requestId: 67 },
      onOpenFinances: () => {
        openFinancesCalls += 1;
      },
    });
    fireEvent.click(positiveView.getByTestId('window-plan-toggle-btn'));
    fireEvent.click(positiveView.getByTestId('window-plan-export-btn'));
    const positiveBanner = positiveView.getByTestId('window-plan-export-status');
    assert.match(positiveBanner.textContent ?? '', /Sent \d+ move/);
    const openBtn = positiveView.getByRole('button', { name: 'Open Finance Sandbox' });
    fireEvent.click(openBtn);
    assert.equal(openFinancesCalls, 1);
    positiveView.unmount();

    // 2. Omitted onOpenFinances -> hides Open Finance Sandbox button
    const omittedView = renderWorkspace({
      scoutedTargets: [target],
      externalViewRequest: { view: 'decisions', requestId: 68 },
    });
    fireEvent.click(omittedView.getByTestId('window-plan-toggle-btn'));
    fireEvent.click(omittedView.getByTestId('window-plan-export-btn'));
    assert.ok(omittedView.getByTestId('window-plan-export-status'));
    assert.equal(omittedView.queryByRole('button', { name: 'Open Finance Sandbox' }), null);
    omittedView.unmount();

    // 3. Storage failure warning -> hides Open Finance Sandbox button even when onOpenFinances is passed
    const throwingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    const warningView = renderWorkspace({
      scoutedTargets: [target],
      storage: throwingStorage,
      externalViewRequest: { view: 'decisions', requestId: 69 },
      onOpenFinances: () => {
        openFinancesCalls += 1;
      },
    });
    fireEvent.click(warningView.getByTestId('window-plan-toggle-btn'));
    fireEvent.click(warningView.getByTestId('window-plan-export-btn'));
    assert.ok(warningView.getByTestId('window-plan-export-status'));
    assert.equal(warningView.queryByRole('button', { name: 'Open Finance Sandbox' }), null);
    warningView.unmount();
  });

  test('R872: gates off-tab decisions memos on Shortlist view while preserving Decisions badge count', () => {
    const squad = makeComponentSquad();
    let loanOutClubReads = 0;
    const spiedLoanOut = {
      uid: 77701,
      name: 'Loaned Prospect',
      position: 'M (C)',
      age: 20,
      abilityStars: 3.0,
      potentialStars: 4.5,
      loanClub: 'Partner FC',
      loanClubUid: 9001,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 3,
    };
    Object.defineProperty(spiedLoanOut, 'loanClub', {
      enumerable: true,
      configurable: true,
      get() {
        loanOutClubReads += 1;
        return 'Partner FC';
      },
    });

    const storage = createMemoryStorage();
    const view = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:r872-loans"
          sessionResetNonce={0}
          storage={storage}
        >
          <CompareTrayProvider>
            <RecruitmentWorkspace
              players={squad}
              cases={[]}
              shortlists={[]}
              saveDate="14/03/2027"
              clubName="KVV Zelzate"
              loansOut={[
                spiedLoanOut as unknown as NonNullable<
                  React.ComponentProps<typeof RecruitmentWorkspace>['loansOut']
                >[number],
              ]}
              externalViewRequest={{ view: 'shortlist', requestId: 872 }}
              onAddCase={() => {}}
              onUpdateCase={() => {}}
              onDeleteCase={() => {}}
              onCreateShortlist={() => {}}
              onDeleteShortlist={() => {}}
              onRemoveFromShortlist={() => {}}
              onSelectPlayer={() => {}}
            />
          </CompareTrayProvider>
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Decisions badge still reflects the loaned-out player count without running buildLoanWatchSummary
    const decisionsTab = view.getByRole('tab', { name: /Decisions/i });
    assert.match(decisionsTab.textContent ?? '', /\d+/);
    assert.equal(
      loanOutClubReads,
      0,
      'Off-tab Shortlist view must skip buildLoanWatchSummary until Decisions opens',
    );

    // Switching to Decisions runs buildLoanWatchSummary
    fireEvent.click(decisionsTab);
    assert.ok(loanOutClubReads > 0, 'Switching to Decisions tab must evaluate loan watch');
    view.unmount();
  });

  test('R959: injectLazyModuleFault covers ShortlistView, SquadAdviceView, RelegatedClubRaidsTab, and AgentQuoteEditorModal with Reload View recovery', async () => {
    const origError = console.error;
    console.error = () => {};
    const target = makeScoutedTarget({ uid: 8810, name: 'Jules Mercier' });

    try {
      const inlineCases: Array<{
        key: string;
        view: 'shortlist' | 'audit' | 'raids';
        scopeLabel: string;
      }> = [
        {
          key: 'RecruitmentWorkspace:ShortlistView',
          view: 'shortlist',
          scopeLabel: 'Shortlist Hub',
        },
        {
          key: 'RecruitmentWorkspace:SquadAdviceView',
          view: 'audit',
          scopeLabel: 'Squad Audit',
        },
        {
          key: 'RecruitmentWorkspace:RelegatedClubRaidsTab',
          view: 'raids',
          scopeLabel: 'Relegated Club Raids',
        },
      ];

      for (const spec of inlineCases) {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: spec.key,
          error: new Error(`Simulated ${spec.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        const storage = createMemoryStorage();
        if (spec.view === 'raids') {
          const older = createSaveHistoryPoint({
            saveName: 'season1.fm',
            inGameDate: '2026-05-20',
            clubName: 'KVV Zelzate',
            capturedAt: '2026-05-20T10:00:00Z',
            players: makeComponentSquad(),
            divisionName: 'Premier Division',
            divisionClubs: [
              { clubUid: 101, clubName: 'KVV Zelzate', position: 4, reputation: 6200 },
              { clubUid: 102, clubName: 'Thornton United', position: 15, reputation: 5800 },
            ],
          });
          const newer = createSaveHistoryPoint({
            saveName: 'season2.fm',
            inGameDate: '2026-08-12',
            clubName: 'KVV Zelzate',
            capturedAt: '2026-08-12T10:00:00Z',
            players: makeComponentSquad(),
            divisionName: 'Premier Division',
            divisionClubs: [
              { clubUid: 101, clubName: 'KVV Zelzate', position: 2, reputation: 6400 },
              { clubUid: 201, clubName: 'Newcomer Athletic', position: 9, reputation: 5100 },
            ],
          });
          storage.setItem(
            `${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`,
            JSON.stringify([newer, older]),
          );
        }

        const view = renderWorkspace({
          storage,
          isDemoMode: spec.view === 'raids',
          scoutedTargets: [target],
          externalViewRequest: { view: spec.view, requestId: 959 },
        });

        const fallbackPattern = new RegExp(
          `${spec.scopeLabel} encountered an unexpected data issue`,
          'i',
        );
        await screen.findByText(fallbackPattern, undefined, { timeout: 5000 });

        clearFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(
          () => {
            assert.equal(
              screen.queryByText(fallbackPattern),
              null,
              `Expected ${spec.key} to recover cleanly after Reload View`,
            );
          },
          { timeout: 5000 },
        );

        view.unmount();
      }

      // AgentQuoteEditorModal (OverlayBoundary)
      const clearQuoteFault = injectLazyModuleFault({
        kind: 'component',
        key: 'RecruitmentWorkspace:AgentQuoteEditorModal',
        error: new Error('Simulated AgentQuoteEditorModal chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      const quoteView = renderWorkspace({
        scoutedTargets: [target],
        externalViewRequest: { view: 'shortlist', requestId: 960 },
      });

      await screen.findByText('Jules Mercier', undefined, { timeout: 5000 });
      fireEvent.click(screen.getByRole('button', { name: /Log Quote|Agent Quote/i }));

      await screen.findByText('Agent Quote Editor could not load', undefined, { timeout: 5000 });

      clearQuoteFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(screen.queryByText('Agent Quote Editor could not load'), null);
          assert.ok(screen.getByRole('button', { name: /Save Quote/i }));
        },
        { timeout: 5000 },
      );

      quoteView.unmount();
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
