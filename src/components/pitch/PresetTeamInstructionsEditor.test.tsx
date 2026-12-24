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
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { PresetTeamInstructions } from '../../services/fmStorage';
import {
  DEFAULT_PRESET_MENTALITY,
  EMPTY_PRESET_TEAM_INSTRUCTIONS,
  getInstructionGroupsForPhase,
} from '../../utils/tacticalSynergyEngine';
import { PresetTeamInstructionsEditor } from './PresetTeamInstructionsEditor';

describe('PresetTeamInstructionsEditor interactive controls', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('handles mentality selection, instruction toggling, group expansion, Load from Save, and Reset to Defaults', () => {
    let mentality: string = DEFAULT_PRESET_MENTALITY;
    let instructions: PresetTeamInstructions = EMPTY_PRESET_TEAM_INSTRUCTIONS;
    let loadCalls = 0;
    let resetCalls = 0;

    // Pick a non-quick option to verify active-outside-quickOptions inclusion in compact mode
    const inPossGroups = getInstructionGroupsForPhase('inPossession');
    const allInPossQuick = new Set(
      inPossGroups.flatMap((g) => g.quickOptions.map((o) => o.toLowerCase())),
    );
    const nonQuickOption =
      inPossGroups.flatMap((g) => g.options).find((o) => !allInPossQuick.has(o.toLowerCase())) ??
      inPossGroups[0]!.options[0]!;
    const quickInPoss = inPossGroups[0]!.quickOptions[0]!;
    const quickTransition = getInstructionGroupsForPhase('inTransition')[0]!.quickOptions[0]!;
    const quickOop = getInstructionGroupsForPhase('outOfPossession')[0]!.quickOptions[0]!;

    const { rerender } = render(
      <PresetTeamInstructionsEditor
        presetName="Primary 4-3-3"
        mentality={mentality}
        teamInstructions={instructions}
        canLoadFromSave={false}
        onChangeMentality={(m) => {
          mentality = m;
        }}
        onChangeTeamInstructions={(next) => {
          instructions = next;
        }}
        onLoadFromSave={() => {
          loadCalls += 1;
        }}
        onResetDefaults={() => {
          resetCalls += 1;
        }}
      />,
    );

    // Initially Load from Save and Reset to Defaults are disabled
    assert.equal(
      (screen.getByRole('button', { name: 'Load from Save' }) as HTMLButtonElement).disabled,
      true,
    );
    assert.equal(
      (screen.getByRole('button', { name: 'Reset to Defaults' }) as HTMLButtonElement).disabled,
      true,
    );

    // Change mentality
    fireEvent.change(screen.getByLabelText('Mentality'), { target: { value: 'Attacking' } });
    assert.equal(mentality, 'Attacking');

    // Toggle quick chips in all 3 phases
    fireEvent.click(screen.getByRole('button', { name: quickInPoss }));
    assert.ok(instructions.inPossession.includes(quickInPoss));

    fireEvent.click(screen.getByRole('button', { name: quickTransition }));
    assert.ok(instructions.inTransition.includes(quickTransition));

    fireEvent.click(screen.getByRole('button', { name: quickOop }));
    assert.ok(instructions.outOfPossession.includes(quickOop));

    // Rerender with active non-quick instruction and canLoadFromSave enabled
    const populated: PresetTeamInstructions = {
      inPossession: [quickInPoss, nonQuickOption],
      inTransition: [quickTransition],
      outOfPossession: [quickOop],
    };
    rerender(
      <PresetTeamInstructionsEditor
        presetName="Primary 4-3-3"
        mentality="Attacking"
        teamInstructions={populated}
        canLoadFromSave={true}
        saveTacticLabel="4-3-3 DM Wide"
        onChangeMentality={(m) => {
          mentality = m;
        }}
        onChangeTeamInstructions={(next) => {
          instructions = next;
        }}
        onLoadFromSave={() => {
          loadCalls += 1;
        }}
        onResetDefaults={() => {
          resetCalls += 1;
        }}
      />,
    );

    // Active non-quick instruction is surfaced in compact mode
    assert.equal(
      screen.getByRole('button', { name: nonQuickOption }).getAttribute('aria-pressed'),
      'true',
    );

    // Load from Save and Reset to Defaults are enabled
    fireEvent.click(screen.getByRole('button', { name: 'Load from Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }));
    assert.equal(loadCalls, 1);
    assert.equal(resetCalls, 1);

    // Expand All FM27 Instructions and toggle back to Compact View
    const expandBtn = screen.getByRole('button', { name: /All FM27 Instructions/i });
    fireEvent.click(expandBtn);
    assert.equal(expandBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText(inPossGroups[0]!.label));

    // Clicking an instruction inside expanded view calls onChangeTeamInstructions
    fireEvent.click(screen.getByRole('button', { name: nonQuickOption }));
    assert.equal(instructions.inPossession.includes(nonQuickOption), false);

    fireEvent.click(screen.getByRole('button', { name: /Compact View/i }));
    assert.equal(
      screen.getByRole('button', { name: /All FM27 Instructions/i }).getAttribute('aria-expanded'),
      'false',
    );
  });

  test('read-only save tactic mode displays mentality pill, Copy to Preset CTA, and disables instruction chips', () => {
    let copyCalls = 0;
    let loadCalls = 0;
    let changeCalls = 0;

    const { rerender } = render(
      <PresetTeamInstructionsEditor
        presetName="Save Slot 1"
        mentality="Positive"
        teamInstructions={{
          inPossession: ['Play Out of Defence'],
          inTransition: [],
          outOfPossession: [],
        }}
        readOnly
        canLoadFromSave
        onChangeMentality={() => {}}
        onChangeTeamInstructions={() => {
          changeCalls += 1;
        }}
        onCopyToPreset={() => {
          copyCalls += 1;
        }}
        onLoadFromSave={() => {
          loadCalls += 1;
        }}
        onResetDefaults={() => {}}
      />,
    );

    assert.ok(screen.getByText('Team Instructions · Save Tactic (Read-Only)'));
    assert.equal(
      screen.getByTestId('save-mode-mentality-pill').textContent?.trim(),
      'Mentality: Positive',
    );

    const chip = screen.getByRole('button', { name: 'Play Out of Defence' }) as HTMLButtonElement;
    assert.equal(chip.disabled, true);
    fireEvent.click(chip);
    assert.equal(changeCalls, 0);

    fireEvent.click(screen.getByRole('button', { name: 'Copy to Preset to Edit' }));
    assert.equal(copyCalls, 1);

    // Fallback to onLoadFromSave when onCopyToPreset is omitted
    rerender(
      <PresetTeamInstructionsEditor
        presetName="Save Slot 1"
        readOnly
        canLoadFromSave
        onChangeMentality={() => {}}
        onChangeTeamInstructions={() => {}}
        onLoadFromSave={() => {
          loadCalls += 1;
        }}
        onResetDefaults={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy to Preset to Edit' }));
    assert.equal(loadCalls, 1);
  });
});
