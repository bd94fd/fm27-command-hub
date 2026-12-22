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
});
