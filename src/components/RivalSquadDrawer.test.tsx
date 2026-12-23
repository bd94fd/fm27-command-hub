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
import type { NormalizedStandingRow } from '../utils/divisionComparison';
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
        saveDate="15/01/2027"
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
    assert.equal(inspected[0].contractExpiryMonths, 18);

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

  test('renders Next Opponent, agreed deals banner, Ask Analyst, Relegated Raids footer, and close paths', () => {
    let closeCount = 0;
    let analystCalls = 0;
    let raidsCalls = 0;
    const inspected: RecruitmentTarget[] = [];

    const rivalWithMissingFields: DivisionClubSummary = {
      ...RIVAL_CLUB,
      roster: [
        ...RIVAL_CLUB.roster,
        {
          uid: 7003,
          name: 'Tom Bare',
          age: null,
          position: 'GK',
          positionGroup: 'GK',
          abilityStars: 3.5,
          wagePw: 0,
          marketValue: 0,
          contractEnd: null,
          keyAttributes: [],
        },
      ],
    };

    const { container } = render(
      <RivalSquadDrawer
        rival={rivalWithMissingFields}
        standing={
          {
            position: 2,
            clubName: 'KSC Lokeren',
            played: 10,
            won: 7,
            drawn: 2,
            lost: 1,
            goalsFor: 20,
            goalsAgainst: 8,
            goalDifference: 12,
            points: 23,
            isNextOpponent: true,
          } as NormalizedStandingRow
        }
        agreedDeals={[
          {
            playerUid: 9001,
            playerName: 'Lukas Transfer',
            fromClub: 'KSC Lokeren',
            dealType: 'transfer',
            weeklyWage: 1900,
            transferDate: '01/07/2027',
          },
        ]}
        currencySymbol="£"
        onClose={() => {
          closeCount += 1;
        }}
        onAskAnalyst={() => {
          analystCalls += 1;
        }}
        onOpenRelegatedRaids={() => {
          raidsCalls += 1;
        }}
        relegatedClubsCount={2}
        onOpenShortlistTarget={(t) => inspected.push(t)}
      />,
    );

    assert.ok(screen.getByText('Next Opponent'));
    assert.ok(screen.getByText(/Agreed incoming from KSC Lokeren:/));
    assert.ok(screen.getByText(/Lukas Transfer \(transfer/));

    // Clicking player name link opens shortlist target (omitted saveDate yields -1 sentinel)
    fireEvent.click(screen.getByRole('button', { name: 'Joris Peeters' }));
    assert.equal(inspected.length, 1);
    assert.equal(inspected[0].contractExpiryMonths, -1);

    // Ask Analyst handoff
    fireEvent.click(screen.getByRole('button', { name: /Ask Analyst/i }));
    assert.equal(analystCalls, 1);

    // Relegated Club Raids footer
    fireEvent.click(
      screen.getByRole('button', {
        name: /Relegated Club Raids \(2 clubs detected in last save diff\)/i,
      }),
    );
    assert.equal(raidsCalls, 1);

    // Close button + backdrop click + Escape key
    fireEvent.click(screen.getByRole('button', { name: 'Close KSC Lokeren squad drawer' }));
    const backdrop = container.querySelector('[aria-hidden="true"]');
    assert.ok(backdrop);
    fireEvent.click(backdrop);
    fireEvent.keyDown(document, { key: 'Escape' });
    assert.ok(closeCount >= 3);
  });
});
