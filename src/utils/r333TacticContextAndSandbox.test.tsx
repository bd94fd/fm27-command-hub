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
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentMatch, makeComponentSquad } from '../test/componentFixtures';
import { InteractivePitchBuilder } from '../components/InteractivePitchBuilder';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';
import { buildOfflineTacticalBriefing } from './offlineBriefingEngine';
import type { DeepTacticRecord } from '../types/fmSave';
import type { CustomTacticPreset, PersistedCustomSlot } from '../services/fmStorage';

function makeSavedTactic(squad: ReturnType<typeof makeComponentSquad>): DeepTacticRecord {
  return {
    index: 0,
    name: 'Arsenal 4-3-3 Control',
    styleName: 'Control Possession',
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
        inPossessionRole: 'Channel Forward',
        outOfPossessionRole: 'Central Outlet Centre Forward',
      },
    ],
  };
}

describe('R333: Unified active tactic context, sandbox draft bar, and compact desktop layout', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('save mode shows read-only save mentality & instructions, hides PitchInspectStrip on lg+, and places View Card & Cover in Slot Editor header', () => {
    const squad = makeComponentSquad();
    const savedTactic = makeSavedTactic(squad);
    const copiedUpdates: Array<{ presetId: string; mentality?: string }> = [];
    const copiedSlotsCalls: PersistedCustomSlot[][] = [];
    let selectedPlayerName: string | null = null;

    render(
      <InteractivePitchBuilder
        players={squad}
        savedTactics={[savedTactic]}
        activeShape="4-3-3 DM Wide"
        customSlots={[]}
        customTacticPresets={[
          { id: 'home', name: 'Home', shape: '4-3-3 DM Wide', slots: [] },
          { id: 'away', name: 'Away', shape: '4-3-3 DM Wide', slots: [] },
        ]}
        activeTacticPresetId="home"
        applyToAnalystOnly={false}
        onChangeShape={() => undefined}
        onChangeCustomSlots={(next) => {
          copiedSlotsCalls.push(next);
        }}
        onChangeApplyToAnalystOnly={() => undefined}
        onUpdateTacticPresetInstructions={(presetId, update) => {
          copiedUpdates.push({ presetId, mentality: update.mentality });
        }}
        onSelectPlayer={(p) => {
          selectedPlayerName = p.name;
        }}
      />,
    );

    // 1. Save mode renders read-only Team Instructions with decoded save mentality & instructions
    const instructionsPanel = screen.getByTestId('team-instructions-editor');
    assert.ok(within(instructionsPanel).getByText('Team Instructions · Save Tactic (Read-Only)'));
    assert.equal(
      within(instructionsPanel).getByTestId('save-mode-mentality-pill').textContent,
      'Mentality: Positive',
    );
    const shorterPassingBtn = within(instructionsPanel).getByRole('button', {
      name: 'Shorter Passing',
    }) as HTMLButtonElement;
    assert.equal(shorterPassingBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(shorterPassingBtn.disabled, true);

    // 2. PitchInspectStrip is hidden on lg+ desktop viewports
    const inspectStrip = screen.getByTestId('pitch-inspect-strip');
    assert.match(inspectStrip.className, /\blg:hidden\b/);

    // 3. View Card & Cover buttons exist in the right-column Slot Editor header
    const viewCardButtons = screen.getAllByRole('button', { name: 'View Card' });
    assert.ok(viewCardButtons.length >= 1);
    fireEvent.click(viewCardButtons[viewCardButtons.length - 1]);
    assert.ok(selectedPlayerName !== null);

    const coverButtons = screen.getAllByRole('button', { name: /^Cover \(\d+\)$/ });
    assert.ok(coverButtons.length >= 1);

    // 4. Clicking Copy to Preset to Edit copies save instructions & slots into the active preset
    const copyBtn = within(instructionsPanel).getByRole('button', {
      name: 'Copy to Preset to Edit',
    });
    fireEvent.click(copyBtn);
    assert.equal(copiedUpdates.length, 1);
    assert.equal(copiedUpdates[0].presetId, 'home');
    assert.equal(copiedUpdates[0].mentality, 'Positive');
    assert.equal(copiedSlotsCalls.length, 1);
    assert.equal(copiedSlotsCalls[0].length, 11);
  });

  test('renders compact amber Sandbox Draft bar with change count, Commit to Preset, and Discard Draft when applyToAnalystOnly is enabled', () => {
    const squad = makeComponentSquad();
    let commitCalls = 0;
    let discardCalls = 0;

    render(
      <InteractivePitchBuilder
        players={squad}
        activeShape="4-3-3 DM Wide"
        customSlots={[]}
        customTacticPresets={[{ id: 'home', name: 'Home', shape: '4-3-3 DM Wide', slots: [] }]}
        activeTacticPresetId="home"
        applyToAnalystOnly={true}
        sandboxDraftChangeCount={2}
        onCommitSandboxDraft={() => {
          commitCalls += 1;
        }}
        onDiscardSandboxDraft={() => {
          discardCalls += 1;
        }}
        onChangeShape={() => undefined}
        onChangeCustomSlots={() => undefined}
        onChangeApplyToAnalystOnly={() => undefined}
      />,
    );

    const bar = screen.getByTestId('sandbox-draft-bar');
    assert.match(bar.textContent ?? '', /Sandbox Draft Active · 2 unsaved edits \(Analyst-only\)/);

    fireEvent.click(within(bar).getByRole('button', { name: 'Commit to Preset' }));
    assert.equal(commitCalls, 1);

    fireEvent.click(within(bar).getByRole('button', { name: 'Discard Draft' }));
    assert.equal(discardCalls, 0);
    fireEvent.click(within(bar).getByRole('button', { name: 'Confirm Discard' }));
    assert.equal(discardCalls, 1);
  });

  test('live Analyst context and offline briefing engine both include active Pitch XI preset mentality and team instructions', () => {
    const squad = makeComponentSquad();
    const matches = [makeComponentMatch()];
    const presets: CustomTacticPreset[] = [
      {
        id: 'home',
        name: 'Home',
        shape: '4-3-3 DM Wide',
        slots: [],
        mentality: 'Attacking',
        teamInstructions: {
          inPossession: ['Shorter Passing', 'Higher Tempo'],
          inTransition: ['Counter-Press'],
          outOfPossession: ['High Press'],
        },
      },
    ];

    const liveContext = buildLiveTacticalAnalystContext({
      clubName: 'Arsenal',
      managerName: 'Mikel Arteta',
      saveDate: '2026-11-15',
      nextFixture: 'Nottingham Forest (H)',
      leagueStandingSub: '1st · 31 pts',
      wageSpend: '£3.25M/wk',
      balance: '£85M',
      players: squad,
      matches,
      hydratedFmSave: null,
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      customTacticPresets: presets,
      activeTacticPresetId: 'home',
      applyToAnalystOnly: true,
    });

    assert.match(
      liveContext,
      /Active Pitch XI Preset \(Home · Sandbox Draft\): Mentality Attacking/,
    );
    assert.match(liveContext, /IP\[Shorter Passing, Higher Tempo\]/);
    assert.match(liveContext, /Trans\[Counter-Press\]/);
    assert.match(liveContext, /OOP\[High Press\]/);

    const offlineBriefing = buildOfflineTacticalBriefing({
      clubName: 'Arsenal',
      saveDate: '2026-11-15',
      nextFixture: 'Nottingham Forest (H)',
      leagueStandingSub: '1st · 31 pts',
      wageSpend: '£3.25M/wk',
      balance: '£85M',
      players: squad,
      matches,
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      customTacticPresets: presets,
      activeTacticPresetId: 'home',
      applyToAnalystOnly: true,
      userQuery: 'Review my tactic and starting XI',
    });

    assert.match(
      offlineBriefing.analysisMarkdown,
      /Active Pitch XI Preset \(Home · Sandbox Draft\):/,
    );
    assert.match(offlineBriefing.analysisMarkdown, /Mentality Attacking/);
    assert.match(offlineBriefing.analysisMarkdown, /Shorter Passing, Higher Tempo/);
    assert.match(offlineBriefing.analysisMarkdown, /Counter-Press/);
    assert.match(offlineBriefing.analysisMarkdown, /High Press/);
  });
});
