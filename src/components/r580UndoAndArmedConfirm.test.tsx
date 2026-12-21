/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useState } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { createMemoryStorage } from '../utils/browserStorage';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';
import { RecruitmentWorkspace } from './RecruitmentWorkspace';
import { SquadTrainingView } from './squad/SquadTrainingView';
import { InteractivePitchBuilder } from './InteractivePitchBuilder';
import { TransferPlanSandbox } from './TransferPlanSandbox';
import { useCampaignState, type CampaignStateOwner } from '../hooks/useCampaignState';
import {
  readShortlistAgentQuotes,
  writeShortlistAgentQuotes,
  type ShortlistAgentQuoteMap,
} from '../utils/shortlistAgentQuotes';
import { loadPlanMoves, savePlanMoves } from '../services/transferPlan';
import { parseFm27TrainerSchedule } from '../utils/trainingPlanner';
import type { DeepTacticRecord, RecruitmentTarget } from '../types/fmSave';
import type {
  CustomTacticPreset,
  PersistedCustomSlot,
  PersistedImportedTrainingSchedule,
  PresetTeamInstructions,
} from '../services/fmStorage';
import type { PlanFinanceContext, PlanMove } from '../utils/transferPlan';

function makeRecruitmentTarget(): RecruitmentTarget {
  return {
    uid: 901,
    name: 'Sander Vermeulen',
    age: 22,
    nationality: 'Belgium',
    primaryPosition: 'ST (C)',
    secondaryPositions: ['AM (R)'],
    currentClub: 'Gent',
    personality: 'Professional',
    currentWagePw: 5_000,
    transferValue: 2_500_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    expires: '30/06/2028',
    demandedWageEur: 6_500,
    shortlistOrigin: 'in_game_shortlist',
    attributes: {
      finishing: 16,
      composure: 15,
      pace: 16,
      acceleration: 15,
      offTheBall: 15,
      decisions: 14,
      firstTouch: 15,
      dribbling: 14,
    },
  };
}

function makeSavedTactic(squad: ReturnType<typeof makeComponentSquad>): DeepTacticRecord {
  return {
    index: 0,
    name: 'Zelzate High Press',
    styleName: 'Gegenpress',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-3-3 DM Wide',
    teamInstructions: {
      inPossession: ['Shorter Passing', 'Higher Tempo'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press'],
    },
    slots: squad.slice(0, 11).map((player, idx) => ({
      slotIndex: idx,
      position: idx === 0 ? 'GK' : idx <= 4 ? 'DC' : idx <= 7 ? 'MC' : 'STC',
      playerName: player.name,
      inPossessionRole: idx === 0 ? 'No-Nonsense Goalkeeper' : 'Central Midfielder',
      outOfPossessionRole: idx === 0 ? 'Line-Holding Keeper' : 'Central Midfielder',
    })),
  };
}

function makePlanFinance(): PlanFinanceContext {
  return {
    balance: 12_000_000,
    monthlyNet: -250_000,
    monthlyBurnRate: 250_000,
    wagePayrollWeekly: 180_000,
    wageBudgetWeekly: 250_000,
    currencySymbol: '£',
    baselineRunwayMonths: 48,
    baselineRunwayLabel: '48 months',
  };
}

function makeSeedMoves(): PlanMove[] {
  return [
    {
      id: 'move-1',
      kind: 'sign',
      playerId: null,
      playerName: 'Koen Peeters',
      position: 'MID',
      age: null,
      wagePw: 12_000,
      fee: 1_500_000,
      note: null,
    },
    {
      id: 'move-2',
      kind: 'sign',
      playerId: null,
      playerName: 'Milo Novak',
      position: 'FWD',
      age: null,
      wagePw: 18_000,
      fee: 2_200_000,
      note: null,
    },
  ];
}

describe('R580: Standardized undo toasts and armed-confirm guardrails across workspaces', () => {
  let harness: ComponentTestHarness;
  let messages: FeedbackMessage[];
  let unsubscribe: () => void;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    __resetFeedbackBusForTests();
    messages = [];
    unsubscribe = subscribeFeedback((msg) => {
      messages.push(msg);
    });
  });

  afterEach(() => {
    unsubscribe();
    __resetFeedbackBusForTests();
    harness.cleanup();
  });

  test('RecruitmentWorkspace: clearing an agent quote via AgentQuoteEditorModal emits idempotent feedback.undo and restores state + storage', async () => {
    await import('./recruitment/ShortlistView');
    await import('./recruitment/AgentQuoteEditorModal');
    const storage = createMemoryStorage();
    const target = makeRecruitmentTarget();
    const initialQuotes: ShortlistAgentQuoteMap = {
      [String(target.uid)]: {
        targetUid: target.uid,
        interest: 'interested',
        dealType: 'permanent',
        quotedWagePw: 7_500,
        quotedFee: 2_000_000,
        notes: 'Agent says open to move',
        updatedAt: '2026-11-10T10:00:00.000Z',
      },
    };
    writeShortlistAgentQuotes(initialQuotes, storage);

    render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        storage={storage}
        clubKey="club:test-club"
        sessionResetNonce={0}
      >
        <CurrencyProvider currencySymbol="£">
          <CompareTrayProvider>
            <RecruitmentWorkspace
              players={makeComponentSquad()}
              cases={[]}
              shortlists={[]}
              saveDate="15/02/2027"
              scoutedTargets={[target]}
              onAddCase={() => undefined}
              onUpdateCase={() => undefined}
              onDeleteCase={() => undefined}
              onCreateShortlist={() => undefined}
              onDeleteShortlist={() => undefined}
              onRemoveFromShortlist={() => undefined}
              onSelectPlayer={() => undefined}
            />
          </CompareTrayProvider>
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Shortlist/i }));
    });

    const logQuoteBtn = await screen.findByRole(
      'button',
      { name: /Edit Quote/i },
      { timeout: 3000 },
    );
    await act(async () => {
      fireEvent.click(logQuoteBtn);
    });

    const clearBtn = await screen.findByRole('button', { name: /^Clear$/i }, { timeout: 3000 });
    fireEvent.click(clearBtn);

    assert.equal(readShortlistAgentQuotes(storage)[String(target.uid)], undefined);

    const undoMsg = [...messages].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(undoMsg?.action, 'Expected feedback.undo toast after clearing agent quote');
    assert.match(undoMsg.text, /Cleared agent quote/i);

    await act(async () => {
      await undoMsg.action?.run();
      // Second call must be an idempotent no-op
      await undoMsg.action?.run();
    });

    const restored = readShortlistAgentQuotes(storage)[String(target.uid)];
    assert.ok(restored, 'Expected agent quote to be restored in sessionStorage');
    assert.equal(restored.quotedWagePw, 7_500);
    assert.equal(restored.quotedFee, 2_000_000);
    assert.equal(restored.notes, 'Agent says open to move');
  });

  test('SquadTrainingView: Reset Auto emits idempotent feedback.undo and restores the imported 7-day schedule', async () => {
    const csv = [
      'Day,Session 1,Session 2,Session 3',
      'Mon,Tactical Shadow Play,Attacking Movement,Recovery',
      'Tue,High Pressing,Finishing,Rest',
      'Wed,Match Preview,Attacking Corners,Rest',
      'Thu,Matchday vs Test FC,Rest,Rest',
      'Fri,Recovery,Match Review,Rest',
      'Sat,Ball Retention,Defensive Shape,Rest',
      'Sun,Rest,Rest,Rest',
    ].join('\n');
    const parsed = parseFm27TrainerSchedule(csv);
    assert.ok(parsed !== null);
    const initialSchedule: PersistedImportedTrainingSchedule = {
      days: parsed.days,
      sourceLabel: `${parsed.sourceLabel} (weekly.csv)`,
    };

    const history: Array<PersistedImportedTrainingSchedule | null> = [];
    function Harness() {
      const [schedule, setSchedule] = useState<PersistedImportedTrainingSchedule | null>(
        initialSchedule,
      );
      return (
        <SquadTrainingView
          players={[makeComponentPlayer({ id: 'p-1', name: 'Test Player', position: 'MC' })]}
          saveDate="15/02/2027"
          upcomingFixtures={[]}
          importedSchedule={schedule}
          onChangeImportedSchedule={(next) => {
            history.push(next);
            setSchedule(next);
          }}
        />
      );
    }

    render(<Harness />);

    const resetAutoBtn = screen.getByRole('button', { name: /Reset Auto/i });
    fireEvent.click(resetAutoBtn);

    assert.equal(history.length, 1);
    assert.equal(history[0], null);
    assert.equal(screen.queryByRole('button', { name: /Reset Auto/i }), null);

    const undoMsg = [...messages].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(undoMsg?.action, 'Expected feedback.undo toast after Reset Auto');

    await act(async () => {
      await undoMsg.action?.run();
      await undoMsg.action?.run();
    });

    assert.equal(history.length, 2, 'Expected idempotent undo to restore once');
    assert.equal(history[1]?.sourceLabel, initialSchedule.sourceLabel);
    assert.equal(history[1]?.days.length, 7);
    assert.ok(screen.getByRole('button', { name: /Reset Auto/i }));
  });

  test('InteractivePitchBuilder: Copy Save to Preset and Apply Best XI emit idempotent feedback.undo restoring prior state', async () => {
    const squad = makeComponentSquad();
    const savedTactic = makeSavedTactic(squad);
    const priorCustomSlots: PersistedCustomSlot[] = [
      { slotId: 'gk', ipRole: 'Sweeper Keeper', oopRole: 'Sweeper Keeper', playerId: squad[0].id },
    ];

    let latestSlots: PersistedCustomSlot[] = [];
    let latestPresets: CustomTacticPreset[] = [];

    function PitchHarness({ initialSlots }: { initialSlots: PersistedCustomSlot[] }) {
      const [slots, setSlots] = useState<PersistedCustomSlot[]>(initialSlots);
      const [presets, setPresets] = useState<CustomTacticPreset[]>([
        {
          id: 'home',
          name: 'Home 4-3-3',
          shape: '4-3-3 DM Wide',
          slots: initialSlots,
          mentality: 'Cautious',
          teamInstructions: {
            inPossession: ['Play Out of Defence'],
            inTransition: ['Hold Shape'],
            outOfPossession: ['Mid Block'],
          },
        },
      ]);
      latestSlots = slots;
      latestPresets = presets;

      return (
        <InteractivePitchBuilder
          players={squad}
          activeShape="4-3-3 DM Wide"
          customSlots={slots}
          customTacticPresets={presets}
          activeTacticPresetId="home"
          savedTactics={[savedTactic]}
          applyToAnalystOnly={false}
          onChangeShape={() => undefined}
          onChangeCustomSlots={(next) => {
            setSlots(next);
          }}
          onChangeApplyToAnalystOnly={() => undefined}
          onUpdateTacticPresetInstructions={(presetId, update) => {
            setPresets((prev) =>
              prev.map((preset) =>
                preset.id === presetId
                  ? {
                      ...preset,
                      mentality: update.mentality,
                      teamInstructions: update.teamInstructions as
                        PresetTeamInstructions | undefined,
                    }
                  : preset,
              ),
            );
          }}
        />
      );
    }

    // 1. Copy Save to Preset -> Undo restores prior mentality, team instructions, and empty custom slots
    const copyView = render(<PitchHarness initialSlots={[]} />);
    const instructionsPanel = screen.getByTestId('team-instructions-editor');
    fireEvent.click(
      within(instructionsPanel).getByRole('button', { name: 'Copy to Preset to Edit' }),
    );

    assert.equal(latestPresets[0].mentality, 'Positive');
    assert.equal(latestSlots.length, 11);

    const copyUndo = [...messages].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(copyUndo?.action, 'Expected feedback.undo after Copy to Preset to Edit');

    await act(async () => {
      await copyUndo.action?.run();
      await copyUndo.action?.run();
    });

    assert.equal(latestPresets[0].mentality, 'Cautious');
    assert.deepEqual(latestPresets[0].teamInstructions?.inPossession, ['Play Out of Defence']);
    assert.equal(latestSlots.length, 0);
    copyView.unmount();

    // 2. Apply Best XI to Custom -> Undo restores prior custom slots
    messages.length = 0;
    render(<PitchHarness initialSlots={priorCustomSlots} />);
    fireEvent.click(screen.getByRole('button', { name: 'Best XI' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply Best XI to Custom' }));

    assert.equal(latestSlots.length, 11);
    const bestXiUndo = [...messages].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(bestXiUndo?.action, 'Expected feedback.undo after Apply Best XI to Custom');

    await act(async () => {
      await bestXiUndo.action?.run();
      await bestXiUndo.action?.run();
    });

    assert.equal(latestSlots.length, 1);
    assert.equal(latestSlots[0].slotId, 'gk');
    assert.equal(latestSlots[0].ipRole, 'Sweeper Keeper');
  });

  test('InteractivePitchBuilder + useCampaignState: Discard Draft uses armed-confirm guardrail and discardSandboxDraft is recoverable via feedback.undo', async () => {
    const squad = makeComponentSquad();
    const ownerBox: { current: CampaignStateOwner | null } = { current: null };

    function SandboxHarness() {
      const owner = useCampaignState();
      ownerBox.current = owner;
      return (
        <InteractivePitchBuilder
          players={squad}
          activeShape={owner.campaign.activeShape}
          customSlots={owner.campaign.customSlots}
          customTacticPresets={owner.campaign.customTacticPresets}
          activeTacticPresetId={owner.campaign.activeTacticPresetId}
          applyToAnalystOnly={owner.campaign.applyToAnalystOnly}
          sandboxDraftChangeCount={owner.sandboxDraftChangeCount}
          onCommitSandboxDraft={owner.commitSandboxDraft}
          onDiscardSandboxDraft={owner.discardSandboxDraft}
          onChangeShape={owner.setActiveShape}
          onChangeCustomSlots={owner.setCustomSlots}
          onChangeApplyToAnalystOnly={owner.setApplyToAnalystOnly}
        />
      );
    }

    render(<SandboxHarness />);

    act(() => {
      ownerBox.current?.setApplyToAnalystOnly(true);
    });
    act(() => {
      ownerBox.current?.setActiveShape('4-2-3-1 DM AM Wide');
    });

    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);
    assert.equal(ownerBox.current?.campaign.activeShape, '4-2-3-1 DM AM Wide');

    const bar = screen.getByTestId('sandbox-draft-bar');
    // Arm Discard Draft, then Cancel -> draft stays intact
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard Draft' }));
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);
    fireEvent.click(within(bar).getByRole('button', { name: 'Cancel' }));
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);

    // Arm Discard Draft, then Escape -> draft stays intact
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard Draft' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);

    // Arm Discard Draft, then Confirm Discard -> draft resets and emits feedback.undo
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard Draft' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Confirm Discard' }));
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 0);

    const discardUndo = [...messages].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(discardUndo?.action, 'Expected feedback.undo toast after discarding sandbox draft');

    await act(async () => {
      await discardUndo.action?.run();
      await discardUndo.action?.run();
    });

    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);
    assert.equal(ownerBox.current?.campaign.activeShape, '4-2-3-1 DM AM Wide');

    // R643: Unchecking Analyst Sandbox Only with dirty edits arms inline confirmation
    const toggleGuardrail = screen.getByTestId('sandbox-toggle-guardrail');
    const sandboxCheckbox = within(toggleGuardrail).getByRole('checkbox', {
      name: /Analyst Sandbox Only/i,
    }) as HTMLInputElement;
    assert.equal(sandboxCheckbox.checked, true);

    // Uncheck -> arms Discard & Exit / Cancel without discarding yet
    fireEvent.click(sandboxCheckbox);
    assert.equal(ownerBox.current?.campaign.applyToAnalystOnly, true);
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);
    assert.ok(within(toggleGuardrail).getByRole('button', { name: 'Discard & Exit' }));
    assert.ok(within(toggleGuardrail).getByRole('button', { name: 'Cancel' }));

    // Cancel keeps sandbox active and edits intact
    fireEvent.click(within(toggleGuardrail).getByRole('button', { name: 'Cancel' }));
    assert.equal(within(toggleGuardrail).queryByRole('button', { name: 'Discard & Exit' }), null);
    assert.equal(ownerBox.current?.campaign.applyToAnalystOnly, true);
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);

    // Escape cancels armed exit confirmation without discarding edits
    fireEvent.click(sandboxCheckbox);
    assert.ok(within(toggleGuardrail).getByRole('button', { name: 'Discard & Exit' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(within(toggleGuardrail).queryByRole('button', { name: 'Discard & Exit' }), null);
    assert.equal(ownerBox.current?.campaign.applyToAnalystOnly, true);
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);

    // Confirm Discard & Exit clears sandbox draft and emits idempotent feedback.undo
    messages.length = 0;
    fireEvent.click(sandboxCheckbox);
    fireEvent.click(within(toggleGuardrail).getByRole('button', { name: 'Discard & Exit' }));
    assert.equal(ownerBox.current?.campaign.applyToAnalystOnly, false);
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 0);
    assert.equal(ownerBox.current?.campaign.activeShape, '4-3-3 DM Wide');

    const exitUndo = [...messages].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(exitUndo?.action, 'Expected feedback.undo toast after dirty sandbox exit');

    await act(async () => {
      await exitUndo.action?.run();
      await exitUndo.action?.run();
    });
    assert.equal(ownerBox.current?.campaign.applyToAnalystOnly, true);
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 1);
    assert.equal(ownerBox.current?.campaign.activeShape, '4-2-3-1 DM AM Wide');

    // Armed exit confirmation auto-disarms silently when edit count drops to 0 (e.g. Commit)
    fireEvent.click(sandboxCheckbox);
    assert.ok(within(toggleGuardrail).getByRole('button', { name: 'Discard & Exit' }));
    act(() => {
      ownerBox.current?.commitSandboxDraft();
    });
    assert.equal(ownerBox.current?.sandboxDraftChangeCount, 0);
    assert.equal(within(toggleGuardrail).queryByRole('button', { name: 'Discard & Exit' }), null);

    // Clean single-click exit when edit count is 0 skips confirmation and undo toast
    messages.length = 0;
    fireEvent.click(sandboxCheckbox);
    assert.equal(within(toggleGuardrail).queryByRole('button', { name: 'Discard & Exit' }), null);
    assert.equal(ownerBox.current?.campaign.applyToAnalystOnly, false);
    assert.equal(
      messages.some((m) => m.action?.label === 'Undo'),
      false,
      'Clean sandbox exit with 0 edits must not emit an Undo toast',
    );
  });

  test('TransferPlanSandbox: removeMove and armed-confirm Clear plan both emit idempotent feedback.undo restoring state + storage', async () => {
    const storage = createMemoryStorage();
    const clubKey = 'club:zelzate';
    savePlanMoves(makeSeedMoves(), clubKey, storage);

    render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        storage={storage}
        clubKey={clubKey}
        sessionResetNonce={0}
      >
        <CurrencyProvider currencySymbol="£">
          <TransferPlanSandbox squad={makeComponentSquad()} finance={makePlanFinance()} />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    assert.ok(screen.getByText(/Koen Peeters/));
    assert.ok(screen.getByText(/Milo Novak/));

    // 1. Remove a single planned move -> feedback.undo restores it in state and storage
    fireEvent.click(screen.getByRole('button', { name: /Remove .*Koen Peeters/i }));
    assert.equal(screen.queryByText(/Koen Peeters/), null);
    assert.equal(loadPlanMoves(clubKey, storage).length, 1);

    const removeUndo = [...messages].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(removeUndo?.action, 'Expected feedback.undo after removing transfer move');
    assert.match(removeUndo.text, /Removed Koen Peeters/i);

    await act(async () => {
      await removeUndo.action?.run();
      await removeUndo.action?.run();
    });

    assert.ok(screen.getByText(/Koen Peeters/));
    const restoredAfterRemove = loadPlanMoves(clubKey, storage);
    assert.equal(restoredAfterRemove.length, 2);
    assert.equal(restoredAfterRemove[0].playerName, 'Koen Peeters');

    // 2. Clear plan -> armed confirm with Cancel & Escape, then Confirm -> feedback.undo restores full plan
    messages.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Clear plan' }));
    assert.ok(screen.getByRole('button', { name: 'Confirm clear' }));
    assert.ok(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(loadPlanMoves(clubKey, storage).length, 2);

    fireEvent.click(screen.getByRole('button', { name: 'Clear plan' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(loadPlanMoves(clubKey, storage).length, 2);

    fireEvent.click(screen.getByRole('button', { name: 'Clear plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm clear' }));
    assert.equal(loadPlanMoves(clubKey, storage).length, 0);
    assert.equal(screen.queryByText(/Koen Peeters/), null);

    const clearUndo = [...messages].reverse().find((m) => m.action?.label === 'Undo');
    assert.ok(clearUndo?.action, 'Expected feedback.undo after confirming Clear plan');

    await act(async () => {
      await clearUndo.action?.run();
      await clearUndo.action?.run();
    });

    assert.ok(screen.getByText(/Koen Peeters/));
    assert.ok(screen.getByText(/Milo Novak/));
    assert.equal(loadPlanMoves(clubKey, storage).length, 2);
  });
});
