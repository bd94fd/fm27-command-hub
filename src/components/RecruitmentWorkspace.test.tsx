/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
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
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { createMemoryStorage, type StorageLike } from '../utils/browserStorage';
import { DEMO_SNAPSHOT_HISTORY_STORAGE_KEY } from '../services/snapshotHistoryStorage';
import { createSaveHistoryPoint } from '../services/saveCache';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';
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
  storage?: StorageLike;
  isDemoMode?: boolean;
  externalViewRequest?: {
    view: 'decisions' | 'shortlist' | 'audit' | 'raids';
    requestId: number;
  } | null;
  externalShortlistDrilldown?: { tier: string; position: string; requestId: number } | null;
  onRequestImport?: () => void;
  onTrySampleClub?: () => void;
  onViewSaveDiff?: () => void;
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
            externalViewRequest={opts.externalViewRequest ?? null}
            externalShortlistDrilldown={
              opts.externalShortlistDrilldown as
                | React.ComponentProps<typeof RecruitmentWorkspace>['externalShortlistDrilldown']
                | null
            }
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
            onAskAnalyst={opts.onAskAnalyst}
            finances={{
              balanceNum: 2_400_000,
              wagePayrollWeekly: 14_000,
              wageBudgetWeekly: 20_000,
              transferBudgetRemaining: 1_200_000,
            }}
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
      fireEvent.click(screen.getByRole('button', { name: 'Pin Matteo Rossi' }));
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

  test('R669: emits workspace_subtab_viewed once per real Recruitment sub-tab transition and guards initial mount and no-op clicks', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r669_recruitment_test' },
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
          properties: { workspace: 'recruitment', subtab: 'shortlist' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { workspace: 'recruitment', subtab: 'audit' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { workspace: 'recruitment', subtab: 'raids' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
