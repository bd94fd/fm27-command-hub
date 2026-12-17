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
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentMatch, makeComponentSquad } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import { ShortlistView } from './recruitment/ShortlistView';
import { InteractivePitchBuilder } from './InteractivePitchBuilder';
import { LastMatchTacticBlueprintCard } from './LastMatchTacticBlueprintCard';
import { TacticalWarRoom } from './TacticalWarRoom';
import { MatchdayCompanionView } from './MatchdayCompanionView';
import {
  SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
  createShortlistFilterPreset,
  loadShortlistFilterPresets,
} from '../utils/shortlistFilterPresets';
import { evaluateInGameShortlist } from '../utils/shortlistAdviceEngine';
import { buildSquadTransferAudit } from '../utils/transferAudit';
import {
  buildTacticOverrideKey,
  loadTacticRoleOverrides,
  saveTacticRoleOverride,
} from '../utils/fm27TacticRoleInference';
import {
  FM27_MATCHDAY_COMPANION_KEY,
  buildMatchdayFixtureKey,
  loadMatchdayCompanionState,
} from '../utils/matchdayCompanionState';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  UNDO_DURATION_MS,
  type FeedbackMessage,
} from '../utils/feedbackBus';
import { solveBestXi } from '../utils/bestXiSolver';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import type { DeepTacticRecord, RecruitmentTarget } from '../types/fmSave';
import type { CustomTacticPreset, PresetTeamInstructions } from '../services/fmStorage';

function makeQuotaError(): Error {
  const err = new Error('Storage quota exceeded');
  err.name = 'QuotaExceededError';
  return err;
}

function makeTarget(): RecruitmentTarget {
  return {
    uid: 501,
    name: 'Luka Petkovic',
    age: 21,
    nationality: 'Croatia',
    primaryPosition: 'M (C)',
    secondaryPositions: ['DM'],
    currentClub: 'Dinamo',
    personality: 'Model Professional',
    currentWagePw: 8_000,
    transferValue: 4_000_000,
    transferValueState: 'ok',
    isFreeAgent: false,
    contractExpiryMonths: 14,
    expires: '30/06/2028',
    demandedWageEur: 9_000,
    shortlistOrigin: 'in_game_shortlist',
    attributes: {
      passing: 16,
      vision: 15,
      stamina: 15,
      pace: 14,
      decisions: 15,
      firstTouch: 15,
      technique: 15,
      workRate: 15,
    },
  };
}

function makeShortlistAudit() {
  const audit = buildSquadTransferAudit([], '14/02/2027');
  return evaluateInGameShortlist({
    shortlistTargets: [makeTarget()],
    squadPlayers: [],
    audit,
    divisionBenchmarks: null,
    lastMatchTactic: null,
    transferBudgetRemaining: 20_000_000,
  });
}

function makeSavedTactic(squad: ReturnType<typeof makeComponentSquad>): DeepTacticRecord {
  return {
    index: 0,
    name: 'Zelzate 4-3-3 Press',
    styleName: 'Gegenpress',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-3-3 DM Wide',
    teamInstructions: {
      inPossession: ['Shorter Passing', 'Higher Tempo'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press'],
    },
    slots: [
      {
        slotIndex: 0,
        position: 'GK',
        playerName: squad[0]?.name,
        inPossessionRole: 'No-Nonsense Goalkeeper',
        outOfPossessionRole: 'Line-Holding Keeper',
      },
      {
        slotIndex: 1,
        position: 'DL',
        playerName: squad[1]?.name,
        inPossessionRole: 'Full-Back',
        outOfPossessionRole: 'Holding Full-Back',
      },
      {
        slotIndex: 2,
        position: 'DC',
        playerName: squad[2]?.name,
        inPossessionRole: 'Centre-Back',
        outOfPossessionRole: 'Stopping Centre-Back',
      },
      {
        slotIndex: 3,
        position: 'DC',
        playerName: squad[3]?.name,
        inPossessionRole: 'Ball-Playing Centre-Back',
        outOfPossessionRole: 'Covering Centre-Back',
      },
      {
        slotIndex: 4,
        position: 'DR',
        playerName: squad[4]?.name,
        inPossessionRole: 'Full-Back',
        outOfPossessionRole: 'Holding Full-Back',
      },
      {
        slotIndex: 5,
        position: 'DM',
        playerName: squad[5]?.name,
        inPossessionRole: 'Defensive Midfielder',
        outOfPossessionRole: 'Screening Defensive Midfielder',
      },
      {
        slotIndex: 6,
        position: 'MC',
        playerName: squad[6]?.name,
        inPossessionRole: 'Box-to-Box Midfielder',
        outOfPossessionRole: 'Pressing Central Midfielder',
      },
      {
        slotIndex: 7,
        position: 'MC',
        playerName: squad[7]?.name,
        inPossessionRole: 'Channel Midfielder',
        outOfPossessionRole: 'Pressing Central Midfielder',
      },
      {
        slotIndex: 8,
        position: 'AML',
        playerName: squad[8]?.name,
        inPossessionRole: 'Inside Forward',
        outOfPossessionRole: 'Tracking Winger',
      },
      {
        slotIndex: 9,
        position: 'AMR',
        playerName: squad[9]?.name,
        inPossessionRole: 'Winger',
        outOfPossessionRole: 'Tracking Winger',
      },
      {
        slotIndex: 10,
        position: 'ST',
        playerName: squad[10]?.name,
        inPossessionRole: 'Centre Forward',
        outOfPossessionRole: 'Central Outlet Centre Forward',
      },
    ],
  };
}

describe('R338 undo toasts for all four destructive actions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    __resetFeedbackBusForTests();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
    __resetFeedbackBusForTests();
  });

  test('ShortlistView handleDeletePreset emits 10s undo toast, restores preset + active state + storage, and surfaces quota warnings on restore failure', async () => {
    const seeded = createShortlistFilterPreset([], {
      name: 'U23 Midfielders',
      tierFilter: 'ACTIONABLE',
      posFilter: 'CM',
      ranges: {
        age: { min: 18, max: 23 },
        wage: { min: null, max: null },
        fee: { min: null, max: null },
        expiryMonths: { min: null, max: null },
      },
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 75,
      attributeRules: [],
    }).next;
    window.localStorage.setItem(SHORTLIST_FILTER_PRESETS_STORAGE_KEY, JSON.stringify(seeded));

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      render(
        <CurrencyProvider currencySymbol="£">
          <ShortlistView
            shortlistAudit={makeShortlistAudit()}
            trackedTargets={[]}
            initialFiltersOpen={true}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CurrencyProvider>,
      );

      // Apply the preset so activePresetId is set
      fireEvent.click(screen.getByRole('button', { name: 'U23 Midfielders' }));
      assert.equal(
        screen.getByRole('button', { name: 'U23 Midfielders' }).getAttribute('aria-pressed'),
        'true',
      );

      // Delete the preset in one click
      messages.length = 0;
      fireEvent.click(screen.getByLabelText('Delete preset U23 Midfielders'));

      assert.equal(screen.queryByRole('button', { name: 'U23 Midfielders' }), null);
      assert.equal(loadShortlistFilterPresets().length, 0);

      const undoMsg = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(undoMsg, 'Expected feedback.undo toast after deleting preset');
      assert.equal(undoMsg.durationMs, UNDO_DURATION_MS);
      assert.match(undoMsg.text, /U23 Midfielders/);

      // Trigger Undo twice quickly; preset, active selection, and storage must restore once
      await act(async () => {
        await undoMsg.action?.run();
        await undoMsg.action?.run();
      });

      const restoredBtn = screen.getByRole('button', { name: 'U23 Midfielders' });
      assert.equal(restoredBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(loadShortlistFilterPresets().length, 1);
      assert.equal(loadShortlistFilterPresets()[0]?.name, 'U23 Midfielders');

      // Delete again, then make storage throw QuotaExceededError during Undo restore
      messages.length = 0;
      fireEvent.click(screen.getByLabelText('Delete preset U23 Midfielders'));
      const secondUndo = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(secondUndo);

      const originalSetItem = window.localStorage.setItem.bind(window.localStorage);
      Object.defineProperty(window.localStorage, 'setItem', {
        configurable: true,
        writable: true,
        value: () => {
          throw makeQuotaError();
        },
      });

      try {
        messages.length = 0;
        await act(async () => {
          await secondUndo.action?.run();
        });
        assert.ok(screen.getByRole('button', { name: 'U23 Midfielders' }));
        assert.equal(
          messages.some(
            (m) =>
              m.tone === 'error' &&
              m.text.includes('Shortlist filter presets could not be saved') &&
              m.text.includes('browser storage is full'),
          ),
          true,
        );
      } finally {
        Object.defineProperty(window.localStorage, 'setItem', {
          configurable: true,
          writable: true,
          value: originalSetItem,
        });
      }
    } finally {
      unsubscribe();
    }
  });

  test('InteractivePitchBuilder Load from Save and Reset to Defaults emit undo toasts that restore prior mentality and instructions', async () => {
    const squad = makeComponentSquad();
    const savedTactic = makeSavedTactic(squad);

    function Harness() {
      const [presets, setPresets] = useState<CustomTacticPreset[]>([
        {
          id: 'home',
          name: 'Home',
          shape: '4-3-3 DM Wide',
          slots: [],
          mentality: 'Attacking',
          teamInstructions: {
            inPossession: ['More Direct Passing'],
            inTransition: ['Roll It Out'],
            outOfPossession: ['Prevent Short GK Distribution'],
          },
        },
        {
          id: 'away',
          name: 'Away',
          shape: '4-3-3 DM Wide',
          slots: [],
        },
      ]);
      const [activePresetId, setActivePresetId] = useState('home');

      return (
        <InteractivePitchBuilder
          players={squad}
          activeShape="4-3-3 DM Wide"
          onChangeShape={() => {}}
          customSlots={[
            {
              slotId: 'GK',
              ipRole: 'No-Nonsense Goalkeeper',
              oopRole: 'Line-Holding Keeper',
              playerId: squad[0]?.id ?? null,
            },
          ]}
          onChangeCustomSlots={() => {}}
          applyToAnalystOnly={false}
          onChangeApplyToAnalystOnly={() => {}}
          customTacticPresets={presets}
          activeTacticPresetId={activePresetId}
          onSelectTacticPreset={setActivePresetId}
          savedTactics={[savedTactic]}
          onUpdateTacticPresetInstructions={(
            presetId: string,
            update: { mentality?: string; teamInstructions?: PresetTeamInstructions },
          ) => {
            setPresets((prev) =>
              prev.map((preset) =>
                preset.id === presetId
                  ? {
                      ...preset,
                      mentality: update.mentality,
                      teamInstructions: update.teamInstructions,
                    }
                  : preset,
              ),
            );
          }}
        />
      );
    }

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      render(<Harness />);

      // Open Setup and switch out of read-only Save mode so editable instruction controls render
      fireEvent.click(screen.getByRole('button', { name: 'Setup' }));
      fireEvent.click(screen.getByRole('button', { name: 'Best XI' }));

      // Expand Team Instructions editor if collapsed
      const toggleBtn = screen.queryByRole('button', { name: /Team Instructions/i });
      if (toggleBtn && toggleBtn.getAttribute('aria-expanded') === 'false') {
        fireEvent.click(toggleBtn);
      }

      const loadBtn = screen.getByRole('button', { name: 'Load from Save' });
      const mentalitySelect = screen.getByLabelText('Mentality') as HTMLSelectElement;
      assert.equal(mentalitySelect.value, 'Attacking');

      // 1. Load from Save overwrites mentality & instructions and emits undo toast
      fireEvent.click(loadBtn);
      assert.equal((screen.getByLabelText('Mentality') as HTMLSelectElement).value, 'Positive');

      const loadUndo = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(loadUndo, 'Expected feedback.undo toast after Load from Save');
      assert.equal(loadUndo.durationMs, UNDO_DURATION_MS);

      await act(async () => {
        await loadUndo.action?.run();
        await loadUndo.action?.run();
      });

      assert.equal((screen.getByLabelText('Mentality') as HTMLSelectElement).value, 'Attacking');
      assert.equal(
        screen.getByRole('button', { name: 'More Direct Passing' }).getAttribute('aria-pressed'),
        'true',
      );

      // 2. Reset to Defaults clears mentality & instructions and emits undo toast
      messages.length = 0;
      fireEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }));
      assert.equal((screen.getByLabelText('Mentality') as HTMLSelectElement).value, 'Balanced');
      assert.equal(
        screen.getByRole('button', { name: 'More Direct Passing' }).getAttribute('aria-pressed'),
        'false',
      );

      const resetUndo = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(resetUndo, 'Expected feedback.undo toast after Reset to Defaults');
      assert.equal(resetUndo.durationMs, UNDO_DURATION_MS);

      await act(async () => {
        await resetUndo.action?.run();
      });

      assert.equal((screen.getByLabelText('Mentality') as HTMLSelectElement).value, 'Attacking');
      assert.equal(
        screen.getByRole('button', { name: 'More Direct Passing' }).getAttribute('aria-pressed'),
        'true',
      );
    } finally {
      unsubscribe();
    }
  });

  test('LastMatchTacticBlueprintCard handleResetOverrides emits undo toast, restores role locks + overrideNonce, and surfaces quota warnings on restore failure', async () => {
    const squad = makeComponentSquad();
    const savedTactic = makeSavedTactic(squad);
    const tacticKey = buildTacticOverrideKey(savedTactic.name, 0);

    saveTacticRoleOverride({
      tacticKey,
      slotIndex: 1,
      phase: 'ip',
      roleName: 'Wing-Back',
      positionCode: 'DL',
    });
    saveTacticRoleOverride({
      tacticKey,
      slotIndex: 4,
      phase: 'oop',
      roleName: 'Holding Full-Back',
      positionCode: 'DR',
    });

    const decodedPayload = {
      tactics: [savedTactic],
      players: [],
    } as unknown as DecodedFmSavePayload;

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      render(<LastMatchTacticBlueprintCard decodedPayload={decodedPayload} players={squad} />);

      // Reset (2) button should be visible for the 2 confirmed slots
      const resetBtn = screen.getByRole('button', { name: /Reset \(2\)/i });
      fireEvent.click(resetBtn);

      assert.equal(screen.queryByRole('button', { name: /Reset \(/i }), null);
      assert.equal(loadTacticRoleOverrides().bySlot[`${tacticKey}::1`], undefined);
      assert.equal(loadTacticRoleOverrides().bySlot[`${tacticKey}::4`], undefined);

      const undoMsg = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(undoMsg, 'Expected feedback.undo toast after resetting role locks');
      assert.equal(undoMsg.durationMs, UNDO_DURATION_MS);

      await act(async () => {
        await undoMsg.action?.run();
        await undoMsg.action?.run();
      });

      assert.ok(screen.getByRole('button', { name: /Reset \(2\)/i }));
      assert.equal(loadTacticRoleOverrides().bySlot[`${tacticKey}::1`]?.ipRole, 'Wing-Back');
      assert.equal(
        loadTacticRoleOverrides().bySlot[`${tacticKey}::4`]?.oopRole,
        'Holding Full-Back',
      );

      // Quota failure during Undo restore surfaces storage warning
      messages.length = 0;
      fireEvent.click(screen.getByRole('button', { name: /Reset \(2\)/i }));
      const secondUndo = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(secondUndo);

      const originalSetItem = window.localStorage.setItem.bind(window.localStorage);
      Object.defineProperty(window.localStorage, 'setItem', {
        configurable: true,
        writable: true,
        value: () => {
          throw makeQuotaError();
        },
      });
      try {
        messages.length = 0;
        await act(async () => {
          await secondUndo.action?.run();
        });
        assert.equal(
          messages.some(
            (m) =>
              m.tone === 'error' &&
              m.text.includes('Confirmed role locks could not be saved') &&
              m.text.includes('browser storage is full'),
          ),
          true,
        );
      } finally {
        Object.defineProperty(window.localStorage, 'setItem', {
          configurable: true,
          writable: true,
          value: originalSetItem,
        });
      }
    } finally {
      unsubscribe();
    }
  });

  test('TacticalWarRoom handleResetCompanionChecklist emits undo toast and restores checked items in state and storage', async () => {
    const squad = makeComponentSquad();
    const matches = [makeComponentMatch()];
    const saveDate = '14/03/2027';
    const nextFixture = 'vs Lommel SK (H)';
    const fixtureKey = buildMatchdayFixtureKey(saveDate, nextFixture);

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      render(
        <TacticalWarRoom
          players={squad}
          matches={matches}
          saveDate={saveDate}
          nextFixture={nextFixture}
          clubName="KVV Zelzate"
          activeShape="4-3-3 DM Wide"
        />,
      );

      fireEvent.click(screen.getByRole('tab', { name: 'Match Prep' }));
      fireEvent.click(screen.getByRole('button', { name: 'Touchline View' }));

      await waitFor(() => {
        assert.ok(screen.getByRole('button', { name: 'Reset Match Checklist' }));
      });

      const step1 = screen.getByRole('button', { name: /00' Kickoff/i });
      const step2 = screen.getByRole('button', { name: /62' Window 1/i });
      fireEvent.click(step1);
      fireEvent.click(step2);
      assert.match(step1.className, /border-emerald-500\/40/);
      assert.match(step2.className, /border-emerald-500\/40/);
      assert.equal(
        Object.keys(loadMatchdayCompanionState().checkedByFixture[fixtureKey] ?? {}).length,
        2,
      );

      messages.length = 0;
      fireEvent.click(screen.getByRole('button', { name: 'Reset Match Checklist' }));

      assert.doesNotMatch(step1.className, /border-emerald-500\/40/);
      assert.doesNotMatch(step2.className, /border-emerald-500\/40/);
      assert.equal(loadMatchdayCompanionState().checkedByFixture[fixtureKey], undefined);

      const undoMsg = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(undoMsg, 'Expected feedback.undo toast after resetting matchday checklist');
      assert.equal(undoMsg.durationMs, UNDO_DURATION_MS);

      await act(async () => {
        await undoMsg.action?.run();
        await undoMsg.action?.run();
      });

      assert.match(step1.className, /border-emerald-500\/40/);
      assert.match(step2.className, /border-emerald-500\/40/);
      assert.equal(
        Object.keys(loadMatchdayCompanionState().checkedByFixture[fixtureKey] ?? {}).length,
        2,
      );
      assert.ok(window.localStorage.getItem(FM27_MATCHDAY_COMPANION_KEY));
    } finally {
      unsubscribe();
    }
  });

  test('Standalone MatchdayCompanionView Reset Match Checklist emits undo toast and restores local checked items', async () => {
    const squad = makeComponentSquad();
    const solved = solveBestXi(squad, { shape: '4-3-3 DM Wide' });

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      render(
        <MatchdayCompanionView
          clubName="KVV Zelzate"
          nextFixture="vs Lommel SK (H)"
          activeShape="4-3-3 DM Wide"
          slots={solved.startingXI}
          allPlayers={squad}
        />,
      );

      const step1 = screen.getByRole('button', { name: /00' Kickoff/i });
      const step2 = screen.getByRole('button', { name: /62' Window 1/i });
      fireEvent.click(step1);
      fireEvent.click(step2);
      assert.match(step1.className, /border-emerald-500\/40/);
      assert.match(step2.className, /border-emerald-500\/40/);

      messages.length = 0;
      fireEvent.click(screen.getByRole('button', { name: 'Reset Match Checklist' }));

      assert.doesNotMatch(step1.className, /border-emerald-500\/40/);
      assert.doesNotMatch(step2.className, /border-emerald-500\/40/);

      const undoMsg = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(undoMsg, 'Expected feedback.undo toast in standalone MatchdayCompanionView');
      assert.equal(undoMsg.durationMs, UNDO_DURATION_MS);

      await act(async () => {
        await undoMsg.action?.run();
        await undoMsg.action?.run();
      });

      assert.match(step1.className, /border-emerald-500\/40/);
      assert.match(step2.className, /border-emerald-500\/40/);
    } finally {
      unsubscribe();
    }
  });
});
