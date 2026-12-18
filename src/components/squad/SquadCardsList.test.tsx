/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { makeComponentPlayer } from '../../test/componentFixtures';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import type { PlayerRecord } from '../../types/fm27';
import { buildEnrichedSquadRows } from '../../utils/squadViewHelpers';
import { SquadCardsList } from './SquadCardsList';

describe('SquadCardsList', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders desktop cards with status pills, capped value footer, selection checkboxes, and click handlers', () => {
    const bannedInjuredPlayer = makeComponentPlayer({
      id: 'p-banned',
      uid: 3001,
      number: 9,
      name: 'Sam Peeters',
      position: 'ST (C)',
      age: 23,
      status: 'Surplus',
      onLoan: true,
      onTrial: true,
      marketValue: 900_000,
      marketValueCapped: true,
      notes: 'Watch workload in cup tie',
      ipRole: 'Channel Forward',
      oopRole: 'Pressing Centre Forward',
      goals: 7,
      assists: 3,
      apps: '12',
      minutes: 980,
      expires: '30/06/2028',
      contractDetails: {
        promisedPlayingTime: '',
        releaseClauses: [],
        optionalExtensionYears: 2,
        bonuses: {},
        loanWageContributionPct: null,
      },
      activeSuspensions: [
        {
          playerUid: 3001,
          playerName: 'Sam Peeters',
          matchesRemaining: 2,
          competitionName: 'Challenger Pro League',
          scope: 'league',
          reason: 'Straight red card',
        },
      ],
    });

    const cupBanPlayer = makeComponentPlayer({
      id: 'p-cup',
      uid: 3002,
      number: 6,
      name: 'Seppe Claes',
      position: 'DM',
      age: 26,
      status: 'Starter',
      marketValue: 350_000,
      ipRole: 'Deep-Lying Playmaker',
      oopRole: '',
      goals: 0,
      assists: 0,
      apps: '10',
      minutes: 900,
      expires: '30/06/2029',
      contractDetails: {
        promisedPlayingTime: '',
        releaseClauses: [],
        optionalExtensionYears: 1,
        bonuses: {},
        loanWageContributionPct: null,
      },
      activeSuspensions: [
        {
          playerUid: 3002,
          playerName: 'Seppe Claes',
          matchesRemaining: 1,
          competitionName: 'Belgian Cup',
          scope: 'cup',
          reason: 'Yellow card accumulation',
        },
      ],
    });

    const players = [bannedInjuredPlayer, cupBanPlayer];
    const baseRows = buildEnrichedSquadRows(
      players,
      undefined,
      'Challenger Pro League',
      null,
      undefined,
      '14/03/2027',
    );
    const visibleRows = baseRows.map((row) =>
      row.player.id === 'p-banned'
        ? {
            ...row,
            isBanned: true,
            activeBanMatches: 2,
            activeBanTooltip: 'League red card ban',
            isInjured: true,
            optYears: 2,
            cleanNote: 'Watch workload in cup tie',
          }
        : {
            ...row,
            isBanned: false,
            hasOtherCompBan: true,
            activeBanMatches: 1,
            activeBanTooltip: 'Cup ban only',
            optYears: 1,
          },
    );

    const selectedPlayers: PlayerRecord[] = [];
    const toggledIds: string[] = [];

    render(
      <CompareTrayProvider>
        <SquadCardsList
          visibleRows={visibleRows}
          players={players}
          onSelectPlayer={(p) => selectedPlayers.push(p)}
          divisionBenchmarks={null}
          lastMatchTactic={null}
          governance={null}
          transferVerdictById={new Map([['p-banned', 'Sell / Transfer List']])}
          cardMetricColumns={['rating', 'wage']}
          activePresetId="overview"
          sortBy="rating"
          selectedIds={new Set(['p-banned'])}
          onToggleSelect={(id) => toggledIds.push(id)}
        />
      </CompareTrayProvider>,
    );

    // Header details, roles, notes, and capped value footer
    assert.ok(screen.getByText('Sam Peeters'));
    assert.ok(screen.getByText('#9'));
    assert.ok(screen.getByText('Channel Forward / Pressing Centre Forward'));
    assert.ok(screen.getByText('Watch workload in cup tie'));
    assert.ok(screen.getByText('Not for sale'));
    assert.ok(screen.getByText('Seppe Claes'));
    assert.ok(screen.getByText('Deep-Lying Playmaker'));

    // Priority-capped status pills show critical availability + "+N more" overflow trigger
    assert.ok(screen.getByText('BANNED (2m)'));
    assert.ok(screen.getByText('CUP BAN (1m)'));
    assert.equal(screen.getAllByText(/\+\d+ more/).length >= 1, true);

    // Selection checkboxes
    const samCheckbox = screen.getByLabelText('Select Sam Peeters') as HTMLInputElement;
    const seppeCheckbox = screen.getByLabelText('Select Seppe Claes') as HTMLInputElement;
    assert.equal(samCheckbox.checked, true);
    assert.equal(seppeCheckbox.checked, false);

    fireEvent.click(seppeCheckbox);
    assert.deepEqual(toggledIds, ['p-cup']);

    // Header button & footer button both invoke onSelectPlayer
    fireEvent.click(screen.getByText('Sam Peeters').closest('button')!);
    fireEvent.click(screen.getByText('Not for sale').closest('button')!);
    assert.deepEqual(
      selectedPlayers.map((p) => p.id),
      ['p-banned', 'p-banned'],
    );
  });

  test('renders compact mobile layout via WindowVirtualizer + MobilePlayerCard and wires selection/select callbacks', () => {
    harness.matchMedia.setMatches(() => true);

    const player = makeComponentPlayer({
      id: 'p-mob',
      uid: 4001,
      number: 10,
      name: 'Kobe Wouters',
      position: 'AM (C)',
      status: 'Starter',
      rating: 7.55,
    });
    const players = [player];
    const visibleRows = buildEnrichedSquadRows(
      players,
      undefined,
      null,
      null,
      undefined,
      '14/03/2027',
    );

    const selectedPlayers: PlayerRecord[] = [];
    const comparedPlayers: PlayerRecord[] = [];
    const toggledIds: string[] = [];

    render(
      <CompareTrayProvider>
        <SquadCardsList
          visibleRows={visibleRows}
          players={players}
          onSelectPlayer={(p) => selectedPlayers.push(p)}
          onComparePlayer={(p) => comparedPlayers.push(p)}
          divisionBenchmarks={null}
          lastMatchTactic={null}
          governance={null}
          transferVerdictById={new Map()}
          cardMetricColumns={['rating', 'apps', 'goalsXg', 'value', 'expiry']}
          activePresetId="overview"
          sortBy="rating"
          selectedIds={new Set()}
          onToggleSelect={(id) => toggledIds.push(id)}
        />
      </CompareTrayProvider>,
    );

    Object.defineProperty(harness.document.documentElement, 'clientHeight', {
      value: 800,
      configurable: true,
    });
    act(() => {
      harness.window.dispatchEvent(new harness.window.Event('resize'));
    });

    assert.ok(screen.getByText('Kobe Wouters'));

    // Toggle checkbox in MobilePlayerCard
    const checkbox = screen.getByLabelText('Select Kobe Wouters') as HTMLInputElement;
    fireEvent.click(checkbox);
    assert.deepEqual(toggledIds, ['p-mob']);

    // Click player name button to open detail
    fireEvent.click(screen.getByText('Kobe Wouters').closest('button')!);
    assert.deepEqual(
      selectedPlayers.map((p) => p.id),
      ['p-mob'],
    );
  });
});
