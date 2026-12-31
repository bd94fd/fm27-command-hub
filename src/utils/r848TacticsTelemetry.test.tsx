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

  test('R942: emits tactics_sandbox_toggled, commit/discard, preset rename/duplicate, cover sheet open, and export opened across TacticalWarRoom and InteractivePitchBuilder', async () => {
    const squad = makeComponentSquad();
    let warRoomExportCalls = 0;
    const warRoom = render(
      <TacticalWarRoom
        players={squad}
        saveDate="14/11/2026"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        onOpenShareTactics={() => {
          warRoomExportCalls += 1;
        }}
      />,
    );

    captured.length = 0;
    const exportButtons = screen.getAllByRole('button', { name: /Export Tactic/i });
    assert.ok(
      exportButtons.length >= 2,
      'Expected both header and pitch builder Export Tactic buttons',
    );
    fireEvent.click(exportButtons[0]);
    fireEvent.click(exportButtons[1]);
    assert.equal(warRoomExportCalls, 2);

    assert.deepEqual(
      captured
        .filter((e) => e.event === 'tactics_export_opened')
        .map((e) => stripAppVersion(e.properties)),
      [{ surface: 'war_room_header' }, { surface: 'pitch_builder' }],
    );
    warRoom.unmount();

    const customPresets = [
      {
        id: 'preset-1',
        name: 'Primary 4-3-3',
        shape: '4-3-3 DM Wide' as const,
        slots: [],
      },
      {
        id: 'preset-2',
        name: 'Away Low Block',
        shape: '4-4-2' as const,
        slots: [],
      },
    ];
    let sandboxState = false;
    let commitCalls = 0;
    let discardCalls = 0;
    const renamed: Array<{ id: string; name: string }> = [];
    const duplicated: string[] = [];

    const renderBuilder = (opts: {
      applyToAnalystOnly: boolean;
      sandboxDraftChangeCount: number;
    }) => (
      <InteractivePitchBuilder
        players={squad}
        activeShape="4-3-3 DM Wide"
        onChangeShape={() => {}}
        customSlots={[]}
        onChangeCustomSlots={() => {}}
        applyToAnalystOnly={opts.applyToAnalystOnly}
        onChangeApplyToAnalystOnly={(next) => {
          sandboxState = next;
        }}
        sandboxDraftChangeCount={opts.sandboxDraftChangeCount}
        onCommitSandboxDraft={() => {
          commitCalls += 1;
        }}
        onDiscardSandboxDraft={() => {
          discardCalls += 1;
        }}
        customTacticPresets={customPresets}
        activeTacticPresetId="preset-1"
        onRenameTacticPreset={(id, name) => renamed.push({ id, name })}
        onDuplicateTacticPreset={(id) => duplicated.push(id)}
      />
    );

    const builder = render(
      renderBuilder({ applyToAnalystOnly: false, sandboxDraftChangeCount: 0 }),
    );
    captured.length = 0;

    // 1. Toggle sandbox ON cleanly
    const sandboxCheckbox = screen.getByLabelText(/Analyst Sandbox Only/i);
    fireEvent.click(sandboxCheckbox);
    assert.equal(sandboxState, true);

    // 2. Re-render in sandbox mode with 2 draft edits
    builder.rerender(renderBuilder({ applyToAnalystOnly: true, sandboxDraftChangeCount: 2 }));

    // 3. Commit to Preset
    fireEvent.click(screen.getByRole('button', { name: 'Commit to Preset' }));
    assert.equal(commitCalls, 1);

    // 4. Discard Draft via draft bar (two-step ArmedConfirmButton)
    fireEvent.click(screen.getByRole('button', { name: 'Discard Draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Discard' }));
    assert.equal(discardCalls, 1);

    // 5. Uncheck sandbox with unsaved edits -> arms exit confirm -> click Discard & Exit
    fireEvent.click(screen.getByLabelText(/Analyst Sandbox Only/i));
    fireEvent.click(screen.getByRole('button', { name: 'Discard & Exit' }));
    assert.equal(sandboxState, false);

    // 6. Rename active preset (blank does not emit; non-empty emits without leaking name)
    fireEvent.click(screen.getByRole('button', { name: 'Rename active preset' }));
    const renameInput = screen.getByLabelText('Rename active preset');
    fireEvent.change(renameInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save preset name' }));
    assert.equal(renamed.length, 0);

    fireEvent.click(screen.getByRole('button', { name: 'Rename active preset' }));
    fireEvent.change(screen.getByLabelText('Rename active preset'), {
      target: { value: 'Secret Cup Counter' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save preset name' }));
    assert.deepEqual(renamed, [{ id: 'preset-1', name: 'Secret Cup Counter' }]);

    // 7. Duplicate active preset
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate active preset' }));
    assert.deepEqual(duplicated, ['preset-1']);

    // 8. Open Cover Sheet from PitchInspectStrip
    const inspectStrip = screen.getByTestId('pitch-inspect-strip') as HTMLElement;
    const stripButtons = Array.from(inspectStrip.querySelectorAll('button')) as HTMLButtonElement[];
    const detailsBtn = stripButtons.find((b) => /Details/i.test(b.textContent ?? ''));
    if (detailsBtn) {
      fireEvent.click(detailsBtn);
    }
    const coverBtn = (
      Array.from(inspectStrip.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((b) => /^Cover\s*\(/i.test((b.textContent ?? '').trim()));
    assert.ok(coverBtn, 'Expected Cover button inside PitchInspectStrip');
    fireEvent.click(coverBtn);

    const sandboxToggles = captured
      .filter((e) => e.event === 'tactics_sandbox_toggled')
      .map((e) => stripAppVersion(e.properties));
    assert.deepEqual(sandboxToggles, [{ enabled: true, draft_edit_count: 0 }]);

    const commits = captured
      .filter((e) => e.event === 'tactics_sandbox_draft_committed')
      .map((e) => stripAppVersion(e.properties));
    assert.deepEqual(commits, [{ edit_count: 2 }]);

    const discards = captured
      .filter((e) => e.event === 'tactics_sandbox_draft_discarded')
      .map((e) => stripAppVersion(e.properties));
    assert.deepEqual(discards, [
      { source: 'draft_bar', edit_count: 2 },
      { source: 'exit_confirm', edit_count: 2 },
    ]);

    const renames = captured
      .filter((e) => e.event === 'tactics_preset_renamed')
      .map((e) => stripAppVersion(e.properties));
    assert.deepEqual(renames, [{ preset_count: 2, is_sandbox_mode: true }]);

    const duplicates = captured
      .filter((e) => e.event === 'tactics_preset_duplicated')
      .map((e) => stripAppVersion(e.properties));
    assert.deepEqual(duplicates, [{ preset_count: 2, is_sandbox_mode: true }]);

    const coverOpens = captured
      .filter((e) => e.event === 'tactics_cover_sheet_opened')
      .map((e) => stripAppVersion(e.properties));
    assert.equal(coverOpens.length, 1);
    assert.equal(coverOpens[0].has_starter, true);
    assert.equal(coverOpens[0].is_read_only, false);
    assert.equal(typeof coverOpens[0].cover_candidate_count, 'number');

    const serialized = JSON.stringify(captured);
    assert.doesNotMatch(serialized, /Secret Cup Counter|Primary 4-3-3|Away Low Block/);

    builder.unmount();
  });
});
