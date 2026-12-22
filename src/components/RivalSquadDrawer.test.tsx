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
import type { DivisionClubSummary, RecruitmentTarget } from '../types/fmSave';
import { RivalSquadDrawer } from './RivalSquadDrawer';

const RIVAL_CLUB: DivisionClubSummary = {
  clubUid: 88,
  clubName: 'KSC Lokeren',
  reputation: 5100,
  squadValue: 1200000,
  weeklyWageBill: 18500,
  avgAge: 24.5,
  playerCount: 2,
  roster: [
    {
      uid: 7001,
      name: 'Joris Peeters',
      age: 23,
      position: 'D (C)',
      positionGroup: 'DEF',
      wagePw: 1800,
      marketValue: 320000,
      contractEnd: '30/06/2028',
      keyAttributes: [{ key: 'tackling', label: 'Tck', value: 14 }],
    },
    {
      uid: 7002,
      name: 'Niels Vermeer',
      age: 26,
      position: 'ST (C)',
      positionGroup: 'FWD',
      wagePw: 2400,
      marketValue: 550000,
      contractEnd: '30/06/2027',
      keyAttributes: [{ key: 'finishing', label: 'Fin', value: 15 }],
    },
  ],
};

describe('R696 RivalSquadDrawer player actions and FilteredEmptyState', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders Inspect and Track actions per row and invokes callbacks', () => {
    const inspected: RecruitmentTarget[] = [];
    const toggled: RecruitmentTarget[] = [];

    render(
      <RivalSquadDrawer
        rival={RIVAL_CLUB}
        currencySymbol="£"
        onClose={() => {}}
        trackedTargets={[
          {
            uid: 7002,
            name: 'Niels Vermeer',
            age: 26,
            nationality: 'BEL',
            primaryPosition: 'ST (C)',
            shortlistOrigin: 'manual_tracked',
            currentWagePw: 2400,
            transferValue: 550000,
            isFreeAgent: false,
            contractExpiryMonths: 12,
            demandedWageEur: 2400,
            attributes: {},
          },
        ]}
        onOpenShortlistTarget={(t) => inspected.push(t)}
        onToggleTrackTarget={(t) => toggled.push(t)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Inspect Joris Peeters' }));
    assert.equal(inspected.length, 1);
    assert.equal(inspected[0].uid, 7001);
    assert.equal(inspected[0].currentClub, 'KSC Lokeren');

    const trackBtn = screen.getByRole('button', { name: 'Track Joris Peeters' });
    assert.equal(trackBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(trackBtn);
    assert.equal(toggled.length, 1);
    assert.equal(toggled[0].uid, 7001);

    const trackingBtn = screen.getByRole('button', { name: 'Stop tracking Niels Vermeer' });
    assert.equal(trackingBtn.getAttribute('aria-pressed'), 'true');
  });

  test('renders compact FilteredEmptyState with active badges and Reset Filters recovery', () => {
    render(<RivalSquadDrawer rival={RIVAL_CLUB} currencySymbol="£" onClose={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: 'GK' }));
    fireEvent.change(screen.getByLabelText('Filter KSC Lokeren players'), {
      target: { value: 'NobodyHere' },
    });

    assert.ok(screen.getByTestId('filtered-empty-state'));
    assert.ok(screen.getByText('No matching rival players'));
    assert.ok(screen.getByRole('button', { name: /Remove Position: GK filter/i }));
    assert.ok(screen.getByRole('button', { name: /Remove Search: "NobodyHere" filter/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    assert.equal(screen.queryByTestId('filtered-empty-state'), null);
    assert.ok(screen.getByText('Joris Peeters'));
    assert.ok(screen.getByText('Niels Vermeer'));
  });
});
