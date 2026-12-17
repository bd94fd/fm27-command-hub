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
import { makeComponentMatch, makeComponentSquad } from '../test/componentFixtures';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import type { CustomTacticPreset } from '../services/fmStorage';
import { TacticalWarRoom, type TacticsSubTab } from './TacticalWarRoom';

describe('TacticalWarRoom interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders empty state panel when squad is empty and invokes import/sample callbacks', () => {
    let importCalls = 0;
    let sampleCalls = 0;

    render(
      <TacticalWarRoom
        players={[]}
        saveDate="--"
        nextFixture="--"
        clubName="Awaiting .fm Save"
        onRequestImport={() => {
          importCalls += 1;
        }}
        onTrySampleClub={() => {
          sampleCalls += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Import|Open Hub/i }));
    assert.equal(importCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(sampleCalls, 1);
  });

  test('switches formation presets, custom tactic presets, sub-tabs, export tactic, and Touchline View checklist', async () => {
    const squad = makeComponentSquad();
    const matches = [makeComponentMatch()];
    const shapeChanges: FormationPresetKey[] = [];
    const presetChanges: string[] = [];
    const subTabChanges: TacticsSubTab[] = [];
    let exportCalls = 0;

    const customPresets: CustomTacticPreset[] = [
      { id: 'home', name: 'Home', shape: '4-3-3 DM Wide', slots: [] },
      { id: 'away', name: 'Away', shape: '4-2-3-1 DM AM Wide', slots: [] },
    ];

    render(
      <TacticalWarRoom
        players={squad}
        matches={matches}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        activeShape="4-3-3 DM Wide"
        customTacticPresets={customPresets}
        activeTacticPresetId="home"
        onChangeShape={(shape) => {
          shapeChanges.push(shape);
        }}
        onSelectTacticPreset={(id) => {
          presetChanges.push(id);
        }}
        onSubTabChange={(tab) => {
          subTabChanges.push(tab);
        }}
        onOpenShareTactics={() => {
          exportCalls += 1;
        }}
      />,
    );

    // Formation preset select triggers onChangeShape
    const formationSelect = screen.getAllByLabelText(
      'Formation preset shape',
    )[0] as HTMLSelectElement;
    fireEvent.change(formationSelect, { target: { value: '4-2-3-1 DM AM Wide' } });
    assert.deepEqual(shapeChanges, ['4-2-3-1 DM AM Wide']);

    // Named tactic preset switcher triggers onSelectTacticPreset
    const awayPresetBtn = screen.getAllByRole('button', { name: 'Away' })[0];
    fireEvent.click(awayPresetBtn);
    assert.deepEqual(presetChanges, ['away']);

    // Export Tactic CTA triggers onOpenShareTactics
    fireEvent.click(screen.getAllByRole('button', { name: 'Export Tactic' })[0]);
    assert.equal(exportCalls, 1);

    // Switch to Match Prep sub-tab and enable Touchline View (Matchday Companion)
    fireEvent.click(screen.getByRole('tab', { name: 'Match Prep' }));
    assert.deepEqual(subTabChanges, ['prep']);

    const touchlineBtn = screen.getByRole('button', { name: 'Touchline View' });
    fireEvent.click(touchlineBtn);
    assert.ok(screen.getByRole('button', { name: 'Back to Matchday Prep' }));

    // Wait for lazy MatchdayCompanionView to render its checklist checkboxes
    await waitFor(() => {
      const checkboxes = screen.getAllByRole('checkbox');
      assert.ok(checkboxes.length > 0);
    });
    const firstChecklistBox = screen.getAllByRole('checkbox')[0] as HTMLInputElement;
    const wasChecked = firstChecklistBox.checked;
    fireEvent.click(firstChecklistBox);
    assert.equal(firstChecklistBox.checked, !wasChecked);

    // Switch to Set Pieces sub-tab and wait for lazy panel to settle
    fireEvent.click(screen.getByRole('tab', { name: 'Set Pieces' }));
    assert.deepEqual(subTabChanges, ['prep', 'setpieces']);
    await waitFor(
      () => {
        assert.ok(screen.getAllByText(/Set Pieces|Corner|Free Kick/i).length > 0);
      },
      { timeout: 3000 },
    );
  });

  test('renders Set Pieces sub-tab with h1 landmark when hydratedFmSave has no decodedPayload', async () => {
    const squad = makeComponentSquad();
    const seededSaveWithoutDecodedPayload = {
      fastSync: false,
      decodedPayload: undefined,
    } as unknown as React.ComponentProps<typeof TacticalWarRoom>['hydratedFmSave'];

    render(
      <TacticalWarRoom
        players={squad}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        hydratedFmSave={seededSaveWithoutDecodedPayload}
        initialSubTab="setpieces"
      />,
    );

    const heading = screen.getByRole('heading', { level: 1 });
    assert.equal(heading.textContent, 'Tactics: Set Pieces');

    await waitFor(
      () => {
        assert.ok(screen.getAllByText(/Top Aerial Threats|Corner|Free Kick/i).length > 0);
      },
      { timeout: 3000 },
    );
    assert.equal(screen.queryByRole('alert'), null);
  });
});
