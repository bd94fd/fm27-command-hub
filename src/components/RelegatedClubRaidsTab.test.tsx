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
import type { RecruitmentTarget, RivalPlayerSummary } from '../types/fmSave';
import type { RelegatedClubRaidEntry, RelegatedClubRaidsReport } from '../utils/relegatedClubRaids';
import { RelegatedClubRaidsTab } from './RelegatedClubRaidsTab';

function makeRaidPlayer(index: number): RivalPlayerSummary {
  return {
    uid: 5000 + index,
    name: `Raid Player ${index}`,
    age: 20 + (index % 7),
    position: index % 2 === 0 ? 'ST (C)' : 'D (C)',
    positionGroup: index % 2 === 0 ? 'FWD' : 'DEF',
    wagePw: 1200 + index * 100,
    marketValue: 150000 + index * 25000,
    contractEnd: '30/06/2028',
    keyAttributes: [{ key: 'pace', label: 'Pac', value: 15 }],
  };
}

function makeReport(targetCount: number): RelegatedClubRaidsReport {
  const club: RelegatedClubRaidEntry = {
    clubUid: 77,
    clubName: 'SV Roeselare',
    previousPosition: 16,
    reputation: 4800,
    weeklyWageBill: 14000,
    targets: Array.from({ length: targetCount }, (_, i) => makeRaidPlayer(i + 1)),
  };
  return {
    available: true,
    sameDivision: false,
    unavailableReason: null,
    fromDivisionName: 'Challenger Pro League',
    toDivisionName: 'Challenger Pro League',
    relegatedClubs: [club],
    totalTargets: targetCount,
  };
}

describe('R696 RelegatedClubRaidsTab player actions and expand toggle', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders Inspect and Track actions per row and resolves shortlist overlay matches', () => {
    const inspected: RecruitmentTarget[] = [];
    const toggled: RecruitmentTarget[] = [];
    const overlayTarget: RecruitmentTarget = {
      uid: 5001,
      name: 'Raid Player 1',
      age: 21,
      nationality: 'BEL',
      primaryPosition: 'D (C)',
      currentClub: 'SV Roeselare',
      shortlistOrigin: 'in_game_shortlist',
      currentWagePw: 1300,
      transferValue: 175000,
      isFreeAgent: false,
      contractExpiryMonths: 14,
      demandedWageEur: 1300,
      attributes: { pace: 15 },
    };

    render(
      <RelegatedClubRaidsTab
        report={makeReport(2)}
        fromDate="01/05/2026"
        toDate="15/08/2026"
        currencySymbol="£"
        trackedTargetUids={new Set([5002])}
        shortlistOverlayTargets={[overlayTarget]}
        onOpenShortlistTarget={(t) => inspected.push(t)}
        onToggleTrackTarget={(t) => toggled.push(t)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Inspect Raid Player 1' }));
    assert.equal(inspected.length, 1);
    assert.equal(inspected[0], overlayTarget);

    const trackBtn1 = screen.getByRole('button', { name: 'Track Raid Player 1' });
    assert.equal(trackBtn1.getAttribute('aria-pressed'), 'false');
    fireEvent.click(trackBtn1);
    assert.equal(toggled.length, 1);
    assert.equal(toggled[0].uid, 5001);

    const untrackBtn2 = screen.getByRole('button', { name: 'Stop tracking Raid Player 2' });
    assert.equal(untrackBtn2.getAttribute('aria-pressed'), 'true');

    // Non-overlay target anchors contractExpiryMonths to toDate (15/08/2026 -> 30/06/2028 = 23m)
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Raid Player 2' }));
    assert.equal(inspected.length, 2);
    assert.equal(inspected[1]!.uid, 5002);
    assert.equal(inspected[1]!.contractExpiryMonths, 23);
  });

  test('replaces silent 8-row slice with count notice and Show All / Show Top 8 toggle', () => {
    render(
      <RelegatedClubRaidsTab
        report={makeReport(10)}
        fromDate="01/05/2026"
        toDate="15/08/2026"
        currencySymbol="£"
      />,
    );

    assert.ok(screen.getByText('Showing 8 of 10 targets for SV Roeselare'));
    assert.ok(screen.getByText('Raid Player 8'));
    assert.equal(screen.queryByText('Raid Player 9'), null);
    assert.equal(screen.queryByText('Raid Player 10'), null);

    const expandBtn = screen.getByRole('button', { name: /Show All \(10\)/i });
    assert.equal(expandBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(expandBtn);

    assert.ok(screen.getByText('Raid Player 9'));
    assert.ok(screen.getByText('Raid Player 10'));
    assert.ok(screen.getByText('Showing 10 of 10 targets for SV Roeselare'));

    const collapseBtn = screen.getByRole('button', { name: /Show Top 8/i });
    assert.equal(collapseBtn.getAttribute('aria-expanded'), 'true');
    fireEvent.click(collapseBtn);
    assert.equal(screen.queryByText('Raid Player 9'), null);
  });

  test('renders unavailable, zero-clubs, empty-roster states and triggers Scout Raid Targets', () => {
    const view = render(
      <RelegatedClubRaidsTab
        report={{
          available: false,
          sameDivision: false,
          unavailableReason: 'Snapshots are from different divisions.',
          fromDivisionName: null,
          toDivisionName: null,
          relegatedClubs: [],
          totalTargets: 0,
        }}
        fromDate="01/05/2026"
        toDate="15/08/2026"
        currencySymbol="£"
      />,
    );
    assert.ok(screen.getByText('Relegated Club Raids unavailable for this pair'));
    assert.ok(screen.getByText('Snapshots are from different divisions.'));

    view.rerender(
      <RelegatedClubRaidsTab
        report={{
          available: true,
          sameDivision: true,
          unavailableReason: null,
          fromDivisionName: 'Challenger Pro League',
          toDivisionName: 'Challenger Pro League',
          relegatedClubs: [],
          totalTargets: 0,
        }}
        fromDate="01/05/2026"
        toDate="15/08/2026"
        currencySymbol="£"
      />,
    );
    assert.ok(
      screen.getByText(/No relegated clubs detected between 01\/05\/2026 and 15\/08\/2026/),
    );

    const scoutedClubs: RelegatedClubRaidEntry[] = [];
    const inspected: RecruitmentTarget[] = [];
    const emptyAndBareReport: RelegatedClubRaidsReport = {
      available: true,
      sameDivision: false,
      unavailableReason: null,
      fromDivisionName: 'Challenger Pro League',
      toDivisionName: 'Challenger Pro League',
      relegatedClubs: [
        {
          clubUid: 78,
          clubName: 'KFC Dessel',
          previousPosition: 15,
          reputation: 4100,
          weeklyWageBill: 9000,
          targets: [],
        },
        {
          clubUid: 79,
          clubName: 'SK Deinze',
          previousPosition: 16,
          reputation: 4500,
          weeklyWageBill: 12000,
          targets: [
            {
              uid: 5999,
              name: 'Bare Raid Target',
              age: null,
              position: 'GK',
              positionGroup: 'GK',
              abilityStars: 3,
              wagePw: 0,
              marketValue: 0,
              contractEnd: null,
              keyAttributes: [],
            },
          ],
        },
      ],
      totalTargets: 1,
    };

    view.rerender(
      <RelegatedClubRaidsTab
        report={emptyAndBareReport}
        fromDate="01/05/2026"
        toDate="15/08/2026"
        currencySymbol="£"
        onAskAnalystClub={(club) => scoutedClubs.push(club)}
        onOpenShortlistTarget={(t) => inspected.push(t)}
      />,
    );

    assert.ok(
      screen.getByText('No cached rival roster stored for KFC Dessel in the earlier snapshot.'),
    );
    const scoutBtns = screen.getAllByRole('button', { name: /Scout Raid Targets/i });
    assert.equal(scoutBtns.length, 2);
    fireEvent.click(scoutBtns[0]!);
    assert.equal(scoutedClubs.length, 1);
    assert.equal(scoutedClubs[0]!.clubName, 'KFC Dessel');

    const bareTargetBtn = screen.getByRole('button', { name: 'Bare Raid Target' });
    const rowHeader = bareTargetBtn.closest('th[scope="row"]');
    assert.ok(rowHeader, 'Expected player name cell to be a <th scope="row">');
    assert.match(rowHeader.className, /\bfont-normal\b/);
    assert.match(rowHeader.className, /\btext-left\b/);
    fireEvent.click(bareTargetBtn);
    assert.equal(inspected.length, 1);
    assert.equal(inspected[0]!.uid, 5999);
    assert.equal(inspected[0]!.contractExpiryMonths, 0);
  });
});
