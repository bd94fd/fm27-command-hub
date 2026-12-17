/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import type { PlayerRecord, ShortlistRecord } from '../types/fm27';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { PlayerDetailModal } from './PlayerDetailModal';

function renderWithProviders(ui: React.ReactElement) {
  return render(<CompareTrayProvider>{ui}</CompareTrayProvider>);
}

describe('PlayerDetailModal interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when player is null', () => {
    const { container } = renderWithProviders(
      <PlayerDetailModal
        player={null}
        shortlists={[]}
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('renders overview, attaches ResizeObserver, switches tabs via click and keyboard, and updates role selectors', async () => {
    const squad = makeComponentSquad();
    const striker = squad.find((p) => p.id === 'st-1') ?? makeComponentPlayer();

    const { unmount } = renderWithProviders(
      <PlayerDetailModal
        player={striker}
        squadPlayers={squad}
        shortlists={[]}
        isManagedClubPlayer
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    // Modal opens and attaches ResizeObserver to tab strip
    assert.ok(screen.getByRole('dialog', { name: `Player profile for ${striker.name}` }));
    assert.ok(harness.resizeObserver.observed.length > 0);
    harness.resizeObserver.trigger();

    // Overview tab is active by default
    const overviewTab = screen.getByRole('tab', { name: /Overview/i });
    const attributesTab = screen.getByRole('tab', { name: /Attributes|Attrs/i });
    const rolesTab = screen.getByRole('tab', { name: /Roles/i });
    const contractTab = screen.getByRole('tab', { name: /Contract/i });
    assert.equal(overviewTab.getAttribute('aria-selected'), 'true');

    // Keyboard roving navigation moves to Attributes tab and loads lazy AttributesTab
    fireEvent.keyDown(overviewTab, { key: 'ArrowRight' });
    assert.equal(attributesTab.getAttribute('aria-selected'), 'true');

    // Wait for lazy AttributesTab to mount and verify IP/OOP role select controls work
    const selects = await waitFor(() => {
      const found = harness.document.querySelectorAll('select');
      assert.ok(found.length >= 2);
      return found;
    });
    const ipSelect = selects[0] as HTMLSelectElement;
    if (ipSelect.options.length > 1) {
      const nextRole = ipSelect.options[1].value;
      fireEvent.change(ipSelect, { target: { value: nextRole } });
      assert.equal(ipSelect.value, nextRole);
    }

    // Clicking Roles & Pitch and Stats & Contract switches tabs cleanly
    fireEvent.click(rolesTab);
    assert.equal(rolesTab.getAttribute('aria-selected'), 'true');
    await waitFor(() => {
      assert.ok(screen.getByRole('tabpanel'));
    });

    fireEvent.click(contractTab);
    assert.equal(contractTab.getAttribute('aria-selected'), 'true');

    // Unmount disconnects ResizeObserver cleanly
    unmount();
    assert.ok(harness.resizeObserver.disconnectCount >= 1);
  });

  test('handles shortlist add, target tracking, recruitment case, and close callbacks', () => {
    const player = makeComponentPlayer({ id: 'target-1', name: 'Lucas De Bruyn' });
    const shortlists: ShortlistRecord[] = [
      {
        id: 'sl-1',
        name: 'Summer Strikers',
        description: 'Primary striker targets',
        createdAt: '2027-03-01',
        playerIds: [],
      },
      {
        id: 'sl-2',
        name: 'Loan Targets',
        description: 'Short-term loan cover',
        createdAt: '2027-03-02',
        playerIds: [],
      },
    ];
    const addedShortlistCalls: Array<{ shortlistId: string; playerId: string }> = [];
    const trackedPlayers: PlayerRecord[] = [];
    const recruitmentCases: PlayerRecord[] = [];
    let closeCalls = 0;

    const { rerender } = renderWithProviders(
      <PlayerDetailModal
        player={player}
        squadPlayers={[player]}
        shortlists={shortlists}
        isManagedClubPlayer={false}
        isTracked={false}
        onClose={() => {
          closeCalls += 1;
        }}
        onAddRecruitment={(p) => {
          recruitmentCases.push(p);
        }}
        onToggleTrack={(p) => {
          trackedPlayers.push(p);
        }}
        onAddToShortlist={(shortlistId, playerId) => {
          addedShortlistCalls.push({ shortlistId, playerId });
        }}
      />,
    );

    // Click shortlist add button (PlayerQuickActionBar renders in both desktop/mobile slots, pick first)
    const addShortlistBtns = screen.getAllByRole('button', { name: /Shortlist/i });
    fireEvent.click(addShortlistBtns[0]);
    assert.deepEqual(addedShortlistCalls, [{ shortlistId: 'sl-1', playerId: 'target-1' }]);

    // Track target button invokes onToggleTrack when provided
    const trackBtns = screen.getAllByRole('button', { name: /Track/i });
    fireEvent.click(trackBtns[0]);
    assert.equal(trackedPlayers.length, 1);
    assert.equal(trackedPlayers[0].id, 'target-1');

    // When onToggleTrack is omitted, the same action button falls back to onAddRecruitment
    rerender(
      <CompareTrayProvider>
        <PlayerDetailModal
          player={player}
          squadPlayers={[player]}
          shortlists={shortlists}
          isManagedClubPlayer={false}
          isTracked={false}
          onClose={() => {
            closeCalls += 1;
          }}
          onAddRecruitment={(p) => {
            recruitmentCases.push(p);
          }}
          onAddToShortlist={(shortlistId, playerId) => {
            addedShortlistCalls.push({ shortlistId, playerId });
          }}
        />
      </CompareTrayProvider>,
    );
    const recruitBtns = screen.getAllByRole('button', { name: /Track/i });
    fireEvent.click(recruitBtns[0]);
    assert.equal(recruitmentCases.length, 1);
    assert.equal(recruitmentCases[0].id, 'target-1');

    // Close modal button
    fireEvent.click(screen.getByRole('button', { name: 'Close player modal' }));
    assert.equal(closeCalls, 1);
  });
});
