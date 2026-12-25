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
} from '../test/domTestHarness';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { PlayerQuickActionBar } from './PlayerModalMobileStrip';
import type { PlayerRecord, ShortlistRecord } from '../types/fm27';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1,
    number: 8,
    name: 'Koji Tanaka',
    age: 23,
    position: 'M (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 18000,
    expires: '30/06/2029',
    nation: 'Japan',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.35,
    apps: '24',
    minutes: 1980,
    goals: 5,
    assists: 7,
    xG: 4.1,
    xGPer90: 0.19,
    xA: 6.2,
    xAPer90: 0.28,
    drbPer90: 1.4,
    prPassesPer90: 5.1,
    hdrPct: 52,
    intPer90: 1.5,
    tckPct: 74,
    attributes: {},
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

describe('PlayerQuickActionBar', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('exercises track, shortlist, find-similar, and feedback branches', () => {
    const shortlists: ShortlistRecord[] = [
      {
        id: 'sl-1',
        name: 'Summer Targets',
        description: '',
        createdAt: '2027-06-01',
        playerIds: [],
      },
      { id: 'sl-2', name: 'Loan Watch', description: '', createdAt: '2027-06-01', playerIds: [] },
    ];

    let trackedCalls = 0;
    let recruitmentCalls = 0;
    let findSimilarCalls = 0;
    let selectedShortlist = '';
    let shortlistAddCalls = 0;

    const { rerender } = render(
      <CompareTrayProvider>
        <PlayerQuickActionBar
          player={makePlayer()}
          isManagedClubPlayer={false}
          isTracked={false}
          shortlists={shortlists}
          selectedShortlistId=""
          onSelectShortlistId={(id) => {
            selectedShortlist = id;
          }}
          exportFeedback="Exported!"
          shortlistFeedback="Added"
          onExportPng={() => {}}
          onFindSimilar={() => {
            findSimilarCalls += 1;
          }}
          onToggleTrack={() => {
            trackedCalls += 1;
          }}
          onAddRecruitment={() => {
            recruitmentCalls += 1;
          }}
          onShortlistAdd={() => {
            shortlistAddCalls += 1;
          }}
        />
      </CompareTrayProvider>,
    );

    assert.ok(screen.getByText('Exported!'));
    assert.ok(screen.getByText('Added'));

    fireEvent.click(screen.getByRole('button', { name: /Find Similar/i }));
    const trackButton = screen.getByRole('button', { name: /\+ Track/i });
    assert.equal(trackButton.getAttribute('aria-pressed'), 'false');
    assert.equal(trackButton.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
    fireEvent.click(trackButton);
    fireEvent.click(screen.getByRole('button', { name: /Added/i }));
    assert.equal(findSimilarCalls, 1);
    assert.equal(trackedCalls, 1);
    assert.equal(shortlistAddCalls, 1);

    fireEvent.change(screen.getByLabelText('Select shortlist'), { target: { value: 'sl-2' } });
    assert.equal(selectedShortlist, 'sl-2');

    rerender(
      <CompareTrayProvider>
        <PlayerQuickActionBar
          player={makePlayer()}
          isManagedClubPlayer={false}
          isTracked={true}
          shortlists={shortlists}
          selectedShortlistId="sl-2"
          onSelectShortlistId={() => {}}
          exportFeedback={null}
          shortlistFeedback={null}
          onExportPng={() => {}}
          onAddRecruitment={() => {
            recruitmentCalls += 1;
          }}
          onShortlistAdd={() => {}}
        />
      </CompareTrayProvider>,
    );

    const trackedButton = screen.getByRole('button', { name: /Tracked/i });
    assert.equal(trackedButton.getAttribute('aria-pressed'), 'true');
    assert.equal(trackedButton.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
    fireEvent.click(trackedButton);
    assert.equal(recruitmentCalls, 1);
  });
});
