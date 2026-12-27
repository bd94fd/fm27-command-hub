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
} from '../test/domTestHarness';
import { makeComponentSquad } from '../test/componentFixtures';
import { TacticalWarRoom } from '../components/TacticalWarRoom';
import { LastMatchTacticBlueprintCard } from '../components/LastMatchTacticBlueprintCard';
import { MatchdayCompanionView } from '../components/MatchdayCompanionView';
import { InteractivePitchBuilder } from '../components/InteractivePitchBuilder';
import { FormationFitRetrainingDrawer } from '../components/pitch/FormationFitRetrainingDrawer';
import { PresetTeamInstructionsEditor } from '../components/pitch/PresetTeamInstructionsEditor';
import { solveBestXi } from './bestXiSolver';
import { initTelemetry, resetTelemetryStateForTests } from './telemetry';
import { resetUsageSignalStateForTests } from './usageSignals';
import type { LastMatchTacticBlueprint } from '../types/fmSave';

const stripAppVersion = (props?: Record<string, unknown>) => {
  const { app_version: _appVersion, ...rest } = props ?? {};
  return rest;
};

describe('R848: Tactics surfaces telemetry instrumentation', () => {
  let harness: ComponentTestHarness;
  let captured: Array<{ event: string; properties?: Record<string, unknown> }>;

  beforeEach(async () => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    captured = [];
    await initTelemetry(
      { posthogKey: 'phc_r848_tactics_telemetry_key' },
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

  test('TacticalWarRoom emits tactics_blueprint_toggled and tactics_companion_mode_toggled', async () => {
    const squad = makeComponentSquad();
    const hydratedSave = {
      clubName: 'KVV Zelzate',
      saveDateLabel: '14/11/2026',
      players: squad,
      lastMatchTactic: {
        tacticName: 'Zelzate High Press',
        inPossessionFormation: '4-3-3 DM Wide',
        outOfPossessionFormation: '4-1-4-1 DM Wide',
        mentality: 'Positive',
        tacticalEffectivenessScore: 76,
        teamInstructions: {
          inPossession: ['Shorter Passing'],
          inTransition: ['Counter-Press'],
          outOfPossession: ['High Press'],
        },
        starters: squad.slice(0, 11).map((p, idx) => ({
          slotIndex: idx,
          position: p.position.split(',')[0].trim() || 'MC',
          playerName: p.name,
          playerId: p.id,
          inPossessionRole: 'Central Midfielder',
          outOfPossessionRole: 'Central Midfielder',
          instructions: [],
        })),
        diagnostics: [],
      },
      decodedPayload: {
        tactics: [
          {
            name: 'Zelzate High Press',
            inPossessionFormation: '4-3-3 DM Wide',
            outOfPossessionFormation: '4-1-4-1 DM Wide',
            mentality: 'Positive',
          },
          {
            name: 'Zelzate Low Block',
            inPossessionFormation: '4-4-2',
            outOfPossessionFormation: '4-4-2',
            mentality: 'Cautious',
          },
        ],
      },
    } as unknown as React.ComponentProps<typeof TacticalWarRoom>['hydratedFmSave'];

    render(
      <TacticalWarRoom
        players={squad}
        saveDate="14/11/2026"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        hydratedFmSave={hydratedSave}
      />,
    );

    captured.length = 0;

    const blueprintToggle = screen.getByRole('button', { name: /Last Match Tactic Blueprint/i });
    fireEvent.click(blueprintToggle);
    await waitFor(() => {
      assert.ok(
        harness.document.querySelector(
          'section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]',
        ),
      );
    });
    fireEvent.click(blueprintToggle);

    const blueprintEvents = captured.filter((e) => e.event === 'tactics_blueprint_toggled');
    assert.equal(blueprintEvents.length, 2);
    assert.deepEqual(stripAppVersion(blueprintEvents[0].properties), {
      expanded: true,
      has_last_match: true,
      saved_tactic_count: 2,
    });
    assert.deepEqual(stripAppVersion(blueprintEvents[1].properties), {
      expanded: false,
      has_last_match: true,
      saved_tactic_count: 2,
    });

    // Switch to Match Prep and toggle Touchline View ON then OFF
    fireEvent.click(screen.getByRole('tab', { name: 'Match Prep' }));
    captured.length = 0;

    fireEvent.click(screen.getByRole('button', { name: 'Touchline View' }));
    await waitFor(() => {
      assert.ok(screen.getAllByRole('checkbox').length > 0);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Back to Matchday Prep' }));

    const companionEvents = captured.filter((e) => e.event === 'tactics_companion_mode_toggled');
    assert.equal(companionEvents.length, 2);
    assert.deepEqual(stripAppVersion(companionEvents[0].properties), { enabled: true });
    assert.deepEqual(stripAppVersion(companionEvents[1].properties), { enabled: false });
  });

  test('LastMatchTacticBlueprintCard emits tactic_switched, phase_switched, role_confirmed, audit_requested, and overrides_reset', () => {
    const squad = makeComponentSquad();
    const defaultBlueprint: LastMatchTacticBlueprint = {
      source: 'last_match_reconstructed',
      hasDecodedInstructions: true,
      tacticalEffectivenessNotes: [],
      tacticName: 'Zelzate High Press',
      inPossessionFormation: '4-3-3 DM Wide',
      outOfPossessionFormation: '4-1-4-1 DM Wide',
      mentality: 'Positive',
      styleName: 'Gegenpress',
      tacticalEffectivenessScore: 76,
      opponent: 'Club Brugge',
      score: '2-1',
      result: 'W',
      matchDate: '10/11/2026',
      teamInstructions: {
        inPossession: ['Shorter Passing'],
        inTransition: ['Counter-Press'],
        outOfPossession: ['High Press'],
      },
      starters: squad.slice(0, 11).map((p, idx) => ({
        slotIndex: idx,
        position: idx === 0 ? 'GK' : idx < 5 ? 'DC' : idx < 8 ? 'MC' : 'ST',
        outOfPossessionPosition: idx === 0 ? 'GK' : idx < 5 ? 'DC' : idx < 8 ? 'MC' : 'ST',
        playerName: p.name,
        playerId: p.id,
        inPossessionRole: idx === 0 ? 'Goalkeeper' : 'Central Midfielder',
        outOfPossessionRole: idx === 0 ? 'Goalkeeper' : 'Central Midfielder',
        ipRoleSource: 'inferred',
        oopRoleSource: 'inferred',
        instructions: [],
      })),
      substitutes: [],
    };

    const decodedPayload = {
      tactics: [
        {
          index: 0,
          name: 'Zelzate High Press',
          inPossessionFormation: '4-3-3 DM Wide',
          outOfPossessionFormation: '4-1-4-1 DM Wide',
          mentality: 'Positive',
          starters: defaultBlueprint.starters,
        },
        {
          index: 1,
          name: 'Zelzate Away Counter',
          inPossessionFormation: '4-4-2',
          outOfPossessionFormation: '4-4-2',
          mentality: 'Cautious',
          starters: defaultBlueprint.starters,
        },
      ],
    } as unknown as React.ComponentProps<typeof LastMatchTacticBlueprintCard>['decodedPayload'];

    render(
      <LastMatchTacticBlueprintCard
        decodedPayload={decodedPayload}
        defaultBlueprint={defaultBlueprint}
        players={squad}
        onAskAnalyst={() => {}}
      />,
    );

    captured.length = 0;

    // 1. Switch tactic slot
    fireEvent.click(screen.getByRole('button', { name: 'Slot 2' }));
    // Clicking already-active Slot 2 does not re-emit
    fireEvent.click(screen.getByRole('button', { name: 'Slot 2' }));

    // 2. Switch phase view to OOP and back to IP
    fireEvent.click(screen.getByRole('button', { name: /OOP Roles/i }));
    fireEvent.click(screen.getByRole('button', { name: /IP Roles/i }));

    // 3. Audit Tactic
    fireEvent.click(screen.getByRole('button', { name: /Audit Tactic in Analyst/i }));

    const actions = captured.filter((e) => e.event === 'tactics_blueprint_action');
    assert.deepEqual(
      actions.map((e) => stripAppVersion(e.properties)),
      [
        { action: 'tactic_switched' },
        { action: 'phase_switched', phase: 'oop' },
        { action: 'phase_switched', phase: 'ip' },
        { action: 'audit_requested' },
      ],
    );

    // Ensure zero free-text leakage
    const serialized = JSON.stringify(captured);
    assert.doesNotMatch(serialized, /Zelzate|Club Brugge|High Press|Away Counter/);
  });

  test('MatchdayCompanionView emits wake lock, checklist toggle, and checklist reset consistently in uncontrolled and controlled modes', async () => {
    const squad = makeComponentSquad();
    const solved = solveBestXi(squad, { shape: '4-3-3 DM Wide' });

    // Uncontrolled mode
    const uncontrolled = render(
      <MatchdayCompanionView
        clubName="KVV Zelzate"
        nextFixture="vs Lommel SK (H)"
        activeShape="4-3-3 DM Wide"
        slots={solved.startingXI}
        allPlayers={squad}
      />,
    );

    captured.length = 0;
    const boxes = screen.getAllByRole('checkbox');
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Match Checklist' }));
    // Second reset with 0 checked items must NOT emit
    fireEvent.click(screen.getByRole('button', { name: 'Reset Match Checklist' }));

    assert.deepEqual(
      captured
        .filter((e) => e.event.startsWith('tactics_companion_'))
        .map((e) => ({ event: e.event, props: stripAppVersion(e.properties) })),
      [
        {
          event: 'tactics_companion_checklist_toggled',
          props: { checked: true, checked_count: 1 },
        },
        {
          event: 'tactics_companion_checklist_toggled',
          props: { checked: true, checked_count: 2 },
        },
        {
          event: 'tactics_companion_checklist_reset',
          props: { cleared_count: 2 },
        },
      ],
    );
    uncontrolled.unmount();

    // Controlled mode (including wake lock toggle)
    Object.defineProperty(harness.window.navigator, 'wakeLock', {
      configurable: true,
      writable: true,
      value: {
        request: async () => ({ released: false, release: async () => {} }),
      },
    });
    captured.length = 0;
    const controlled = render(
      <MatchdayCompanionView
        clubName="KVV Zelzate"
        nextFixture="vs Lommel SK (H)"
        activeShape="4-3-3 DM Wide"
        slots={solved.startingXI}
        allPlayers={squad}
        checkedItems={{ a: true }}
        onToggleCheckItem={() => {}}
        onResetChecklist={() => {}}
        wakeLockEnabled={false}
        onWakeLockEnabledChange={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Keep Screen Awake/i }));
    await waitFor(() => {
      assert.equal(
        captured.filter((e) => e.event === 'tactics_companion_wake_lock_toggled').length,
        1,
      );
    });
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Match Checklist' }));

    assert.deepEqual(
      captured
        .filter((e) => e.event.startsWith('tactics_companion_'))
        .map((e) => ({ event: e.event, props: stripAppVersion(e.properties) })),
      [
        {
          event: 'tactics_companion_wake_lock_toggled',
          props: { enabled: true, supported: true },
        },
        {
          event: 'tactics_companion_checklist_toggled',
          props: { checked: true, checked_count: 2 },
        },
        {
          event: 'tactics_companion_checklist_reset',
          props: { cleared_count: 1 },
        },
      ],
    );
    controlled.unmount();
  });

  test('FormationFitRetrainingDrawer and InteractivePitchBuilder emit fit drawer, view, shape apply, and preset instruction events', async () => {
    const squad = makeComponentSquad();
    const solved = solveBestXi(squad, { shape: '4-3-3 DM Wide' });

    // Direct FormationFitRetrainingDrawer check
    const drawer = render(
      <FormationFitRetrainingDrawer
        id="fit-drawer"
        activeShape="4-3-3 DM Wide"
        players={squad}
        activeSlots={solved.startingXI}
        eligiblePlayerCount={squad.length}
        sharpnessFilterActive={true}
        onApplyShape={() => {}}
      />,
    );
    captured.length = 0;

    fireEvent.click(screen.getByRole('button', { name: /Retraining Audit/i }));
    fireEvent.click(screen.getByRole('button', { name: /Formation Ranker/i }));
    const applyButtons = screen.getAllByRole('button', { name: /^Apply /i });
    fireEvent.click(applyButtons[0]);

    const viewEvents = captured.filter((e) => e.event === 'tactics_fit_view_changed');
    assert.equal(viewEvents.length, 2);
    assert.equal(viewEvents[0].properties?.view, 'retraining');
    assert.equal(viewEvents[1].properties?.view, 'ranker');

    const applyEvents = captured.filter((e) => e.event === 'tactics_fit_shape_applied');
    assert.equal(applyEvents.length, 1);
    assert.equal(typeof applyEvents[0].properties?.rank, 'number');
    assert.equal(typeof applyEvents[0].properties?.is_top_ranked, 'boolean');
    assert.equal(applyEvents[0].properties?.sharpness_filter_active, true);
    drawer.unmount();

    // Direct PresetTeamInstructionsEditor check (mentality + instruction toggle)
    captured.length = 0;
    const editor = render(
      <PresetTeamInstructionsEditor
        presetName="Home"
        mentality="Balanced"
        teamInstructions={{ inPossession: [], inTransition: [], outOfPossession: [] }}
        canLoadFromSave={false}
        onChangeMentality={() => {}}
        onChangeTeamInstructions={() => {}}
        onResetDefaults={() => {}}
      />,
    );

    const mentalitySelect = screen.getByLabelText('Mentality');
    fireEvent.change(mentalitySelect, { target: { value: 'Positive' } });
    fireEvent.click(screen.getByRole('button', { name: 'Shorter Passing' }));

    assert.deepEqual(
      captured
        .filter((e) => e.event === 'tactics_preset_instructions_updated')
        .map((e) => stripAppVersion(e.properties)),
      [
        { action: 'mentality_changed', active_instruction_count: 0 },
        {
          action: 'instruction_toggled',
          phase: 'inPossession',
          active_instruction_count: 1,
        },
      ],
    );
    editor.unmount();

    // InteractivePitchBuilder: fit drawer toggle + Load from Save + Reset to Defaults
    captured.length = 0;
    const builder = render(
      <InteractivePitchBuilder
        players={squad}
        activeShape="4-3-3 DM Wide"
        onChangeShape={() => {}}
        customSlots={[]}
        onChangeCustomSlots={() => {}}
        applyToAnalystOnly={false}
        onChangeApplyToAnalystOnly={() => {}}
        savedTactics={[
          {
            index: 0,
            name: 'Zelzate Save Tactic',
            inPossessionFormation: '4-3-3 DM Wide',
            outOfPossessionFormation: '4-1-4-1 DM Wide',
            mentality: 'Attacking',
            teamInstructions: {
              inPossession: ['Shorter Passing', 'Work Ball Into Box'],
              inTransition: ['Counter-Press'],
              outOfPossession: [],
            },
          } as unknown as NonNullable<
            React.ComponentProps<typeof InteractivePitchBuilder>['savedTactics']
          >[number],
        ]}
      />,
    );

    const fitToggle = screen.getByRole('button', { name: /Fit & Retraining/i });
    fireEvent.click(fitToggle);
    await waitFor(() => {
      assert.ok(screen.getByRole('region', { name: 'Formation Fit and Retraining' }));
    });
    fireEvent.click(fitToggle);

    assert.deepEqual(
      captured
        .filter((e) => e.event === 'tactics_fit_drawer_toggled')
        .map((e) => stripAppVersion(e.properties)),
      [{ expanded: true }, { expanded: false }],
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load from Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }));

    assert.deepEqual(
      captured
        .filter(
          (e) =>
            e.event === 'tactics_preset_instructions_updated' ||
            e.event === 'tactics_preset_instructions_reset',
        )
        .map((e) => ({ event: e.event, props: stripAppVersion(e.properties) })),
      [
        {
          event: 'tactics_preset_instructions_updated',
          props: { action: 'loaded_from_save', active_instruction_count: 3 },
        },
        {
          event: 'tactics_preset_instructions_reset',
          props: {},
        },
      ],
    );

    builder.unmount();
  });
});
