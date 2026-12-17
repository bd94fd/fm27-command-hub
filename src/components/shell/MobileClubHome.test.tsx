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
import {
  makeComponentHydratedSave,
  makeComponentMatch,
  makeComponentSquad,
  makeComponentStaff,
} from '../../test/componentFixtures';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HubPanel } from '../../utils/navigationUrl';
import type { PlayerRecord } from '../../types/fm27';
import { MobileClubHome } from './MobileClubHome';

describe('MobileClubHome interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders no-save onboarding state and triggers quick sync and sample club callbacks', () => {
    let quickSyncCalls = 0;
    let sampleClubCalls = 0;

    render(
      <MobileClubHome
        clubName="Awaiting .fm Save"
        saveDate="--"
        hasSave={false}
        hydrated={null}
        players={[]}
        matches={[]}
        staff={[]}
        leagueRecordLabel="--"
        leagueStandingSub="--"
        nextFixture="--"
        balance="--"
        wageSpend="--"
        activeShape="4-3-3 DM Wide"
        onOpenSection={() => {}}
        onSelectPlayer={() => {}}
        onAskAnalystPrompt={() => {}}
        onQuickSync={() => {
          quickSyncCalls += 1;
        }}
        onTrySampleClub={() => {
          sampleClubCalls += 1;
        }}
        onOpenKnowledgeBase={() => {}}
        onOpenShare={() => {}}
      />,
    );

    assert.ok(screen.getByText('Awaiting .fm Save'));
    fireEvent.click(screen.getByRole('button', { name: 'Sync .fm Save' }));
    assert.equal(quickSyncCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(sampleClubCalls, 1);
  });

  test('renders live club briefing and invokes navigation, player, match plan, KB, and share callbacks', () => {
    const openedSections: Array<{ tab: ActiveTab; panel?: HubPanel }> = [];
    const selectedPlayers: PlayerRecord[] = [];
    const analystPrompts: string[] = [];
    let kbCalls = 0;
    let shareCalls = 0;

    const players = makeComponentSquad();
    const matches = [makeComponentMatch()];
    const staff = [makeComponentStaff()];
    const hydrated = makeComponentHydratedSave({
      updatedSquad: players,
      updatedMatches: matches,
      updatedStaff: staff,
    });

    render(
      <MobileClubHome
        clubName="KVV Zelzate"
        saveDate="14/03/2027"
        hasSave
        hydrated={hydrated}
        players={players}
        matches={matches}
        staff={staff}
        leagueRecordLabel="2nd · 48 pts"
        leagueStandingSub="Challenger Pro League"
        nextFixture="vs Lommel SK (H)"
        balance="£2.4M"
        wageSpend="£18.5K/wk (£22K budget)"
        activeShape="4-3-3 DM Wide"
        onOpenSection={(tab, hubPanel) => {
          openedSections.push({ tab, panel: hubPanel });
        }}
        onSelectPlayer={(player) => {
          selectedPlayers.push(player);
        }}
        onAskAnalystPrompt={(prompt) => {
          analystPrompts.push(prompt);
        }}
        onQuickSync={() => {}}
        onOpenKnowledgeBase={() => {
          kbCalls += 1;
        }}
        onOpenShare={() => {
          shareCalls += 1;
        }}
      />,
    );

    assert.ok(screen.getByText('KVV Zelzate'));
    assert.ok(screen.getByText('£18.5K/wk'));
    assert.ok(screen.getByText('(£22K budget)'));

    // Primary snapshot navigation buttons
    fireEvent.click(screen.getByRole('button', { name: 'Ask Analyst' }));
    fireEvent.click(screen.getByRole('button', { name: /Standing/i }));
    fireEvent.click(screen.getByRole('button', { name: /Active Tactic/i }));
    fireEvent.click(screen.getByRole('button', { name: /Balance/i }));

    assert.deepEqual(openedSections.slice(0, 4), [
      { tab: 'sync', panel: 'analyst' },
      { tab: 'matches', panel: undefined },
      { tab: 'tactics', panel: undefined },
      { tab: 'sync', panel: 'finances' },
    ]);

    // Next Match -> Match Plan prompt
    fireEvent.click(screen.getByRole('button', { name: 'Match Plan' }));
    assert.equal(analystPrompts.length, 1);
    assert.ok(analystPrompts[0].includes('Lommel SK'));

    // Top Form -> select player + Full Squad navigation
    fireEvent.click(screen.getByRole('button', { name: /Sam Peeters/i }));
    assert.equal(selectedPlayers.length, 1);
    assert.equal(selectedPlayers[0].name, 'Sam Peeters');

    fireEvent.click(screen.getByRole('button', { name: /Full Squad/i }));
    assert.deepEqual(openedSections[openedSections.length - 1], {
      tab: 'squad',
      panel: undefined,
    });

    // Quick tools: Knowledge Base & Share
    fireEvent.click(screen.getByRole('button', { name: /FM27 KB/i }));
    assert.equal(kbCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: /Share/i }));
    assert.equal(shareCalls, 1);
  });
});
