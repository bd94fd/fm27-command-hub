/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React, { useState } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { CurrencyProvider } from '../../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import { createMemoryStorage } from '../../utils/browserStorage';
import { DEMO_SNAPSHOT_HISTORY_STORAGE_KEY } from '../../services/snapshotHistoryStorage';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type {
  ShortlistAuditSummary,
  ShortlistTargetAdvice,
} from '../../utils/shortlistAdviceEngine';
import {
  SHORTLIST_AGENT_QUOTES_KEY,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from '../../utils/shortlistAgentQuotesSchema';
import { buildProgressionSnapshot, saveProgressionArchive } from '../../utils/progressionDiff';
import { createSaveHistoryPoint } from '../../services/saveCache';
import { AgentQuoteEditorModal } from './AgentQuoteEditorModal';
import { ShortlistView } from './ShortlistView';
import { SaveSnapshotDiffPanel } from '../SaveSnapshotDiffPanel';

function makePlayer(uid: number, name: string): PlayerRecord {
  return {
    id: `p-${uid}`,
    uid,
    name,
    position: 'MC',
    number: 8,
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.15,
    assists: 2,
    xA: 1.8,
    xAPer90: 0.18,
    drbPer90: 1.1,
    prPassesPer90: 5.0,
    hdrPct: 50,
    intPer90: 1.4,
    tckPct: 72,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2029-06-30',
    contractExpiryMonths: 24,
    nation: 'England',
    wagePw: 12000,
    status: 'Starter',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Pressing Midfielder',
    notes: '',
    attributes: { pace: 13, passing: 14, vision: 14, stamina: 14 },
  };
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    age: 23,
    nationality: 'Portugal',
    primaryPosition: 'DC',
    currentClub: 'SL Benfica',
    currentWagePw: 12000,
    transferValue: 10_000_000,
    transferValueState: 'ok',
    demandedWageEur: 18000,
    contractExpiryMonths: 18,
    expires: '2029-06-30',
    isFreeAgent: false,
    personality: 'Resolute',
    secondaryPositions: [],
    attributes: { tackling: 15, marking: 15, composure: 14 },
    ...overrides,
  };
}

function makeAdvice(target: RecruitmentTarget): ShortlistTargetAdvice {
  return {
    target,
    syntheticPlayer: makePlayer(target.uid, target.name),
    bucketCode: 'CB',
    exactSlot: 'DC',
    tier: 'direct_xi_upgrade',
    tierLabel: 'Direct XI Upgrade',
    badgeTone: 'emerald',
    priorityScore: 88,
    isActionable: true,
    bestIpRole: 'Ball-Playing Defender',
    bestOopRole: 'Covering Centre-Back',
    ipRoleFitPct: 88,
    oopRoleFitPct: 84,
    dnaFitPct: 85,
    archetypeName: 'Composed Defender',
    archetypeScore: 85,
    targetIncumbent: null,
    incumbentRoleLabel: 'First-Team Starter',
    comparison: null,
    footballDelta: 5,
    budget: {
      passesBudgetGate: true,
      dealRoute: target.isFreeAgent ? 'free_agent' : 'cash_fee',
      estimatedFee: target.isFreeAgent ? 0 : (target.transferValue ?? 0),
      feeLabel: target.isFreeAgent ? 'Free' : '£10M',
      expectedWagePw: 18000,
      netWeeklyWageDelta: 0,
      budgetSummary: 'Within budget',
      whenViableNote: null,
    },
    character: {
      modifier: 2,
      personalityLabel: 'Resolute',
      positiveSignals: ['Resolute'],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: 'Immediate upgrade at centre-back',
    howFitsNow: 'Immediate upgrade at centre-back.',
    howFitsFuture: 'Prime years ahead.',
    whyUpgradeOrHold: 'Strong defensive profile.',
    dealStructureAdvice: 'Fits budget.',
  };
}

function makeAudit(targets: RecruitmentTarget[]): ShortlistAuditSummary {
  const items = targets.map(makeAdvice);
  return {
    items,
    byBucketCode: { GK: [], RB: [], CB: items, LB: [], DM: [], CM: [], AM: [], W: [], ST: [] },
    bySquadPlayerId: {},
    directUpgrades: items,
    gapFillersNow: [],
    cheaperBackups: [],
    futureSuccessors: [],
    budgetBlocked: [],
    belowLevel: [],
    actionableCount: items.length,
    loanViableTargets: [],
  };
}

describe('R602: ShortlistView Worth Another Try banner & SaveSnapshotDiffPanel Reopened Targets callout', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(async () => {
    await harness.cleanup();
  });

  test('ShortlistView hides banner when zero dismissed targets qualify and renders collapsible banner with Restore and Keep Hidden actions when reopened', async () => {
    const t1 = makeTarget({ uid: 201, name: 'Tomas Araujo', isFreeAgent: true, currentClub: '' });
    const t2 = makeTarget({
      uid: 202,
      name: 'Assan Ouedraogo',
      currentClub: 'RB Leipzig',
      contractExpiryMonths: 5,
      expires: '2028-06-30',
    });
    const activeTarget = makeTarget({ uid: 299, name: 'Antonio Silva', currentClub: 'SL Benfica' });

    const s1 = buildProgressionSnapshot(
      '2027-08-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-08-01T10:00:00Z',
      [
        makeTarget({ uid: 201, name: 'Tomas Araujo', isFreeAgent: false }),
        makeTarget({
          uid: 202,
          name: 'Assan Ouedraogo',
          currentClub: 'RB Leipzig',
          contractExpiryMonths: 11,
          expires: '2028-06-30',
        }),
      ],
      undefined,
      { wageBudgetWeekly: 150_000 },
    );
    const s2 = buildProgressionSnapshot(
      '2028-01-15',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2028-01-15T10:00:00Z',
      [t1, t2],
      undefined,
      { wageBudgetWeekly: 171_000 },
    );
    saveProgressionArchive([s1, s2]);

    const initialQuotes: ShortlistAgentQuoteMap = {
      '201': {
        targetUid: 201,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 22_000,
        quotedFee: 15_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
        dismissedWageBudgetWeekly: 150_000,
      },
      '202': {
        targetUid: 202,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 24_000,
        quotedFee: 18_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
        dismissedWageBudgetWeekly: 150_000,
      },
    };

    const Wrapper: React.FC = () => {
      const [quotes, setQuotes] = useState<ShortlistAgentQuoteMap>(initialQuotes);
      return (
        <CurrencyProvider currencySymbol="£">
          <ShortlistView
            shortlistAudit={makeAudit([t1, t2, activeTarget])}
            trackedTargets={[]}
            players={[makePlayer(1, 'Lewis Dunk')]}
            clubName="Brighton"
            saveDate="2028-01-15"
            wageBudgetWeekly={171_000}
            agentQuotes={quotes}
            onSaveAgentQuote={(q: ShortlistAgentQuote) =>
              setQuotes((prev) => ({ ...prev, [String(q.targetUid)]: q }))
            }
            onClearAgentQuote={(uid: number) =>
              setQuotes((prev) => {
                const next = { ...prev };
                delete next[String(uid)];
                return next;
              })
            }
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CurrencyProvider>
      );
    };

    render(<Wrapper />);
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });

    // R688: Banner renders collapsed by default as a compact summary strip with count and wage cap badge
    assert.ok(screen.getByText('Worth Another Try (2)'));
    assert.ok(screen.getByText(/Suggested Wage Cap:/));
    assert.equal(screen.queryByText('Now Free Agent'), null);
    assert.equal(screen.queryByText('Bosman ≤6m'), null);

    // Expand reveals rows, Collapse hides them again, Expand restores them
    fireEvent.click(screen.getByLabelText('Expand Worth Another Try banner'));
    assert.ok(screen.getByText('Now Free Agent'));
    assert.ok(screen.getByText('Bosman ≤6m'));

    // R811: Player summary button in Worth Another Try enforces 44px mobile touch height and wrapping badges
    const recheckPlayerBtn = screen.getByRole('button', { name: /Tomas Araujo/i });
    const recheckBtnTokens = recheckPlayerBtn.className.split(/\s+/);
    assert.ok(recheckBtnTokens.includes('min-h-[44px]'));
    assert.ok(recheckBtnTokens.includes('desktop-shell:min-h-[36px]'));
    assert.ok(recheckBtnTokens.includes('inline-flex'));
    assert.ok(recheckBtnTokens.includes('items-center'));
    assert.ok(recheckBtnTokens.includes('py-2'));
    const freeAgentBadge = screen.getByText('Now Free Agent');
    assert.ok(freeAgentBadge.className.split(/\s+/).includes('whitespace-normal'));

    const toggleBtn = screen.getByLabelText('Collapse Worth Another Try banner');
    fireEvent.click(toggleBtn);
    assert.equal(screen.queryByText('Now Free Agent'), null);
    fireEvent.click(screen.getByLabelText('Expand Worth Another Try banner'));
    assert.ok(screen.getByText('Now Free Agent'));

    // Clicking Restore on first row removes dismissal -> count drops to 1
    const restoreButtons = screen.getAllByText('Restore');
    fireEvent.click(restoreButtons[0]!);
    assert.ok(screen.getByText('Worth Another Try (1)'));

    // Clicking Keep Hidden on remaining row updates baseline -> banner hides completely
    fireEvent.click(screen.getByText('Keep Hidden'));
    assert.equal(screen.queryByText(/Worth Another Try/), null);
  });

  test('ShortlistView auto-clears dismissed target who joined squad and renders standalone adaptive wage ceiling when 0 reopened', () => {
    const activeTarget = makeTarget({ uid: 299, name: 'Antonio Silva' });
    const clearedUids: number[] = [];

    const quotes: ShortlistAgentQuoteMap = {
      '501': {
        targetUid: 501,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 20_000,
        quotedFee: 10_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedSaveDate: '2027-08-01',
      },
      '502': {
        targetUid: 502,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 22_000,
        quotedFee: 11_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedSaveDate: '2027-08-01',
      },
      '503': {
        targetUid: 503,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 24_000,
        quotedFee: 12_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedSaveDate: '2027-08-01',
      },
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={makeAudit([activeTarget])}
          trackedTargets={[]}
          players={[makePlayer(501, 'Luka Sucic')]}
          clubName="Brighton"
          saveDate="2027-08-01"
          wageBudgetWeekly={200_000}
          agentQuotes={quotes}
          onClearAgentQuote={(uid: number) => clearedUids.push(uid)}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    assert.deepEqual(clearedUids, [501]);
    assert.equal(screen.queryByText(/Worth Another Try/), null);
    assert.ok(screen.getByText(/Suggested Wage Cap:/));
  });

  test('AgentQuoteEditorModal records dismissedSaveDate, dismissedClubName, and dismissedWageBudgetWeekly on dismissal', () => {
    const saved: ShortlistAgentQuote[] = [];
    const target = makeTarget({ uid: 701, name: 'Test Target' });

    render(
      <CurrencyProvider currencySymbol="£">
        <AgentQuoteEditorModal
          target={target}
          existingQuote={null}
          saveDate="2027-08-15"
          clubName="Brighton"
          wageBudgetWeekly={160_000}
          onClose={() => {}}
          onSave={(q) => saved.push(q)}
          onClear={() => {}}
        />
      </CurrencyProvider>,
    );

    // Choose Not Interested (which opens dismissal picker with default 'unwilling') and submit
    fireEvent.click(screen.getByText('Not Interested'));
    fireEvent.click(screen.getByText('Save Quote'));

    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.dismissReason, 'unwilling');
    assert.equal(saved[0]?.dismissedSaveDate, '2027-08-15');
    assert.equal(saved[0]?.dismissedClubName, 'Brighton');
    assert.equal(saved[0]?.dismissedWageBudgetWeekly, 160_000);
  });

  test('SaveSnapshotDiffPanel renders Reopened Targets callout in Summary tab for the selected save pair', async () => {
    const demoStorage = createMemoryStorage();
    const baseProg = buildProgressionSnapshot(
      '2027-08-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-08-01T10:00:00Z',
      [makeTarget({ uid: 201, name: 'Tomas Araujo', isFreeAgent: false })],
      undefined,
      { wageBudgetWeekly: 150_000 },
    );
    const latestProg = buildProgressionSnapshot(
      '2028-01-15',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2028-01-15T10:00:00Z',
      [makeTarget({ uid: 201, name: 'Tomas Araujo', isFreeAgent: true, currentClub: '' })],
      undefined,
      { wageBudgetWeekly: 171_000 },
    );
    saveProgressionArchive([baseProg, latestProg], demoStorage);

    demoStorage.setItem(
      SHORTLIST_AGENT_QUOTES_KEY,
      JSON.stringify({
        '201': {
          targetUid: 201,
          interest: 'unsure',
          dealType: 'permanent',
          quotedWagePw: 22_000,
          quotedFee: 15_000_000,
          updatedAt: '2027-08-01',
          dismissReason: 'too_expensive',
          dismissedAt: '2027-08-01',
          dismissedSaveDate: '2027-08-01',
          dismissedWageBudgetWeekly: 150_000,
        },
      }),
    );

    const snap1 = createSaveHistoryPoint({
      saveName: 'brighton-aug.fm',
      inGameDate: '2027-08-01',
      clubName: 'Brighton',
      capturedAt: '2027-08-01T10:00:00Z',
      wageBudgetWeekly: 150_000,
      players: [makePlayer(1, 'Lewis Dunk')],
    });
    const snap2 = createSaveHistoryPoint({
      saveName: 'brighton-jan.fm',
      inGameDate: '2028-01-15',
      clubName: 'Brighton',
      capturedAt: '2028-01-15T10:00:00Z',
      wageBudgetWeekly: 171_000,
      players: [makePlayer(1, 'Lewis Dunk')],
    });
    demoStorage.setItem(`${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`, JSON.stringify([snap2, snap1]));
    harness.fetchStub.respondJson('/api/fm27/journey-report', {
      headline: 'Journey briefing ready',
      journeyArc: 'Window reopened a dismissed target.',
      whatImproved: [],
      whatWorsened: [],
      thingsToNote: [],
      tacticalEvolution: 'Stable tactical base.',
      governanceAndPromisesAudit: 'No active promise risks.',
      priorityNextActions: [],
    });

    let openedShortlistCount = 0;
    const { findByLabelText, getByText, queryByText, getByRole, rerender } = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:brighton"
        storage={demoStorage}
        sessionResetNonce={0}
      >
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel
            refreshToken="r602-test"
            initialTab="summary"
            onOpenShortlist={() => {
              openedShortlistCount += 1;
            }}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await findByLabelText('Baseline snapshot');
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(getByText('Reopened Targets (1)'));
    assert.ok(getByText(/Tomas Araujo/));
    assert.ok(getByText('Now Free Agent'));

    // R696: Open Shortlist button + Restore & Keep Hidden actions
    fireEvent.click(getByRole('button', { name: /Open Shortlist/i }));
    assert.equal(openedShortlistCount, 1);

    fireEvent.click(getByRole('button', { name: 'Restore Tomas Araujo' }));
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(6);
    });
    assert.equal(queryByText('Reopened Targets (1)'), null);
    const persistedAfterRestore = JSON.parse(
      demoStorage.getItem(SHORTLIST_AGENT_QUOTES_KEY) ?? '{}',
    );
    assert.equal(persistedAfterRestore['201']?.dismissReason, undefined);

    // Re-seed dismissed quote and test Keep Hidden
    demoStorage.setItem(
      SHORTLIST_AGENT_QUOTES_KEY,
      JSON.stringify({
        '201': {
          targetUid: 201,
          interest: 'unsure',
          dealType: 'permanent',
          quotedWagePw: 22_000,
          quotedFee: 15_000_000,
          updatedAt: '2027-08-01',
          dismissReason: 'too_expensive',
          dismissedAt: '2027-08-01',
          dismissedSaveDate: '2027-08-01',
          dismissedWageBudgetWeekly: 150_000,
        },
      }),
    );
    rerender(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:brighton"
        storage={demoStorage}
        sessionResetNonce={0}
      >
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel
            refreshToken="r696-keep-hidden"
            initialTab="summary"
            onOpenShortlist={() => {
              openedShortlistCount += 1;
            }}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(6);
    });
    fireEvent.click(getByRole('button', { name: 'Keep Hidden for Tomas Araujo' }));
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(6);
    });
    const persistedAfterHide = JSON.parse(demoStorage.getItem(SHORTLIST_AGENT_QUOTES_KEY) ?? '{}');
    assert.equal(persistedAfterHide['201']?.dismissedSaveDate, '2028-01-15');
  });

  test('R672: emits journey_reopened_targets_shown once per unique snapshot pair and does not duplicate on re-renders', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r671_reopened_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const demoStorage = createMemoryStorage();
      const baseProg = buildProgressionSnapshot(
        '2027-08-01',
        'Brighton',
        [makePlayer(1, 'Lewis Dunk')],
        '2027-08-01T10:00:00Z',
        [makeTarget({ uid: 201, name: 'Tomas Araujo', isFreeAgent: false })],
        undefined,
        { wageBudgetWeekly: 150_000 },
      );
      const latestProg = buildProgressionSnapshot(
        '2028-01-15',
        'Brighton',
        [makePlayer(1, 'Lewis Dunk')],
        '2028-01-15T10:00:00Z',
        [makeTarget({ uid: 201, name: 'Tomas Araujo', isFreeAgent: true, currentClub: '' })],
        undefined,
        { wageBudgetWeekly: 171_000 },
      );
      saveProgressionArchive([baseProg, latestProg], demoStorage);

      demoStorage.setItem(
        SHORTLIST_AGENT_QUOTES_KEY,
        JSON.stringify({
          '201': {
            targetUid: 201,
            interest: 'unsure',
            dealType: 'permanent',
            quotedWagePw: 22_000,
            quotedFee: 15_000_000,
            updatedAt: '2027-08-01',
            dismissReason: 'too_expensive',
            dismissedAt: '2027-08-01',
            dismissedSaveDate: '2027-08-01',
            dismissedWageBudgetWeekly: 150_000,
          },
        }),
      );

      const snap1 = createSaveHistoryPoint({
        saveName: 'brighton-aug.fm',
        inGameDate: '2027-08-01',
        clubName: 'Brighton',
        capturedAt: '2027-08-01T10:00:00Z',
        wageBudgetWeekly: 150_000,
        players: [makePlayer(1, 'Lewis Dunk')],
      });
      const snap2 = createSaveHistoryPoint({
        saveName: 'brighton-jan.fm',
        inGameDate: '2028-01-15',
        clubName: 'Brighton',
        capturedAt: '2028-01-15T10:00:00Z',
        wageBudgetWeekly: 171_000,
        players: [makePlayer(1, 'Lewis Dunk')],
      });
      demoStorage.setItem(
        `${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`,
        JSON.stringify([snap2, snap1]),
      );
      harness.fetchStub.respondJson('/api/fm27/journey-report', {
        headline: 'Journey briefing ready',
        journeyArc: 'Window reopened a dismissed target.',
        whatImproved: [],
        whatWorsened: [],
        thingsToNote: [],
        tacticalEvolution: 'Stable tactical base.',
        governanceAndPromisesAudit: 'No active promise risks.',
        priorityNextActions: [],
      });

      const { findByLabelText, rerender } = render(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:brighton"
          storage={demoStorage}
          sessionResetNonce={0}
        >
          <CurrencyProvider currencySymbol="£">
            <SaveSnapshotDiffPanel refreshToken="r671-pass-1" initialTab="summary" />
          </CurrencyProvider>
        </WorkspaceSessionProvider>,
      );

      await findByLabelText('Baseline snapshot');
      await act(async () => {
        harness.animationFrame.flush();
        await harness.flushMicrotasks(4);
      });

      // Re-render with same snapshot pair should not duplicate journey_reopened_targets_shown
      rerender(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:brighton"
          storage={demoStorage}
          sessionResetNonce={0}
        >
          <CurrencyProvider currencySymbol="£">
            <SaveSnapshotDiffPanel refreshToken="r671-pass-1" initialTab="summary" />
          </CurrencyProvider>
        </WorkspaceSessionProvider>,
      );

      const reopenedEvents = captured.filter((e) => e.event === 'journey_reopened_targets_shown');
      assert.deepEqual(reopenedEvents, [
        {
          event: 'journey_reopened_targets_shown',
          properties: { app_version: '1.0.0', reopened_count: 1, signed_count: 0 },
        },
      ]);
      assert.doesNotMatch(JSON.stringify(reopenedEvents), /Tomas Araujo|Brighton|brighton-aug/);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
