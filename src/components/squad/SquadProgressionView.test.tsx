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
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import { buildProgressionSnapshot, computeProgressionDiff } from '../../utils/progressionDiff';
import { SquadProgressionView } from './SquadProgressionView';

let harness: ComponentTestHarness;

function makePlayer(
  overrides: Partial<PlayerRecord> & { uid: number; name: string },
): PlayerRecord {
  return {
    id: `p-${overrides.uid}`,
    number: 10,
    position: 'MC',
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 1,
    xG: 1.0,
    xGPer90: 0.1,
    assists: 2,
    xA: 1.2,
    xAPer90: 0.12,
    drbPer90: 1.0,
    prPassesPer90: 4.5,
    hdrPct: 50,
    intPer90: 1.1,
    tckPct: 72,
    personality: 'Balanced',
    age: 22,
    ability: 3.0,
    potential: 4.0,
    expires: '2029-06-30',
    nation: 'Belgium',
    wagePw: 500,
    status: 'Starter',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 11,
      determination: 14,
      passing: 13,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 12,
    },
    ipRole: 'CM(s)',
    oopRole: 'CM',
    notes: '',
    ...overrides,
  };
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    age: 16,
    nationality: 'Brazil',
    primaryPosition: 'ST (C)',
    currentClub: 'Santos',
    isFreeAgent: false,
    contractExpiryMonths: 24,
    demandedWageEur: 400,
    transferValue: 950_000,
    transferValueState: 'ok',
    attributes: {
      pace: 16,
      acceleration: 16,
      agility: 15,
      jumpingReach: 13,
      stamina: 14,
      strength: 12,
      balance: 14,
      anticipation: 14,
      concentration: 13,
      decisions: 14,
      determination: 17,
      offTheBall: 15,
      workRate: 15,
      dribbling: 15,
      finishing: 15,
      firstTouch: 14,
      passing: 13,
      technique: 14,
      composure: 14,
    },
    ...overrides,
  };
}

describe('R768: SquadProgressionView Worldwide U18 Youth Intake Radar', () => {
  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders wave alert strip, switches between Managed Club and Worldwide U18 scopes, filters by position, and contains zero raw CA/PA', () => {
    const baseSquad = [makePlayer({ uid: 1001, name: 'Core Mid', age: 24 })];
    const academyNewgen = makePlayer({
      uid: 1002,
      name: 'Bram De Vries',
      age: 16,
      position: 'DC',
    });
    const latestSquad = [...baseSquad, academyNewgen];

    const baseSnap = buildProgressionSnapshot(
      '15 Feb 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-02-15T10:00:00Z',
      [makeTarget({ uid: 7000, name: 'Already Known U18', currentClub: 'Genk' })],
    );

    const latestSnap = buildProgressionSnapshot(
      '18 Mar 2028',
      'KVV Zelzate',
      latestSquad,
      '2028-03-18T10:00:00Z',
      [
        makeTarget({ uid: 7000, name: 'Already Known U18', currentClub: 'Genk' }),
        makeTarget({
          uid: 7001,
          name: 'Mateus Silva',
          primaryPosition: 'ST (C)',
          currentClub: 'Santos',
          nationality: 'Brazil',
          age: 16,
          attributes: {
            pace: 17,
            acceleration: 17,
            agility: 16,
            jumpingReach: 14,
            stamina: 15,
            strength: 13,
            balance: 15,
            anticipation: 15,
            concentration: 14,
            decisions: 15,
            determination: 17,
            offTheBall: 16,
            workRate: 15,
            dribbling: 16,
            finishing: 16,
            firstTouch: 15,
            passing: 14,
            technique: 15,
            composure: 15,
          },
        }),
        makeTarget({
          uid: 7002,
          name: 'Noah Mensah',
          primaryPosition: 'D (C)',
          currentClub: 'Ajax',
          nationality: 'Netherlands',
          age: 17,
        }),
        makeTarget({
          uid: 7003,
          name: 'Liam OConnor',
          primaryPosition: 'GK',
          currentClub: 'Celtic',
          nationality: 'Scotland',
          age: 17,
          attributes: {
            reflexes: 13,
            handling: 13,
            aerialReach: 13,
            oneOnOnes: 12,
            commandOfArea: 12,
            agility: 13,
            anticipation: 13,
            concentration: 12,
            decisions: 12,
            positioning: 13,
            determination: 15,
            pace: 11,
            acceleration: 11,
          },
        }),
      ],
    );

    const diff = computeProgressionDiff(baseSnap, latestSnap);

    render(
      <SquadProgressionView
        progressionArchive={[baseSnap, latestSnap]}
        progressionDiff={diff}
        baselineIdx={0}
        setBaselineIdx={() => {}}
        confirmClearProgression={false}
        handleClearProgressionSnapshots={() => {}}
        progressionDirection="ALL"
        setProgressionDirection={() => {}}
        showMinorProgressionShifts={false}
        setShowMinorProgressionShifts={() => {}}
        expandedMinorUids={{}}
        setExpandedMinorUids={() => {}}
        players={latestSquad}
      />,
    );

    // Wave alert strip is visible even in Managed Club default scope
    const waveStrip = screen.getByTestId('worldwide-intake-wave-strip');
    assert.match(waveStrip.textContent || '', /3 new U18 prospects/i);
    assert.match(waveStrip.textContent || '', /across 3 clubs/i);
    assert.match(waveStrip.textContent || '', /Mateus Silva/i);

    // Managed Club arrival visible by default
    assert.match(document.body.textContent || '', /Bram De Vries/i);

    // Click quick Filter U18 action on the wave strip to switch to Worldwide U18
    fireEvent.click(screen.getByRole('button', { name: 'Filter U18' }));

    assert.ok(screen.getByTestId('worldwide-u18-card-7001'));
    assert.ok(screen.getByTestId('worldwide-u18-card-7002'));
    assert.ok(screen.getByTestId('worldwide-u18-card-7003'));

    // Filter to GK only
    fireEvent.click(screen.getByRole('button', { name: 'GK' }));
    assert.equal(screen.queryByTestId('worldwide-u18-card-7001'), null);
    assert.equal(screen.queryByTestId('worldwide-u18-card-7002'), null);
    assert.ok(screen.getByTestId('worldwide-u18-card-7003'));

    // Filter to MID (0 matches) -> shows empty state with Show All Positions reset
    fireEvent.click(screen.getByRole('button', { name: 'MID' }));
    assert.match(document.body.textContent || '', /No worldwide U18 prospects match the MID/i);
    fireEvent.click(screen.getByRole('button', { name: 'Show All Positions' }));
    assert.ok(screen.getByTestId('worldwide-u18-card-7001'));

    // Switch back to Managed Club via scope toggle
    fireEvent.click(screen.getByRole('button', { name: /Managed Club \(1\)/i }));
    assert.match(document.body.textContent || '', /Bram De Vries/i);

    // Strictly zero raw CA/PA labels anywhere in DOM
    assert.doesNotMatch(
      document.body.textContent || '',
      /\b(currentAbility|potentialAbility|CA\s*\d|PA\s*\d)\b/i,
    );
  });

  test('renders clean legacy archive fallback when snapshots predate worldwideU18Intake', () => {
    const baseSquad = [makePlayer({ uid: 1001, name: 'Core Mid', age: 24 })];
    const newLocal = makePlayer({ uid: 1002, name: 'Local Youth', age: 17, position: 'ST (C)' });
    const legacyBase = buildProgressionSnapshot(
      '01 Jan 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-01-01T10:00:00Z',
    );
    const legacyLatest = buildProgressionSnapshot(
      '01 Feb 2028',
      'KVV Zelzate',
      [...baseSquad, newLocal],
      '2028-02-01T10:00:00Z',
    );
    const diff = computeProgressionDiff(legacyBase, legacyLatest);

    render(
      <SquadProgressionView
        progressionArchive={[legacyBase, legacyLatest]}
        progressionDiff={diff}
        baselineIdx={0}
        setBaselineIdx={() => {}}
        confirmClearProgression={false}
        handleClearProgressionSnapshots={() => {}}
        progressionDirection="ALL"
        setProgressionDirection={() => {}}
        showMinorProgressionShifts={false}
        setShowMinorProgressionShifts={() => {}}
        expandedMinorUids={{}}
        setExpandedMinorUids={() => {}}
        players={[...baseSquad, newLocal]}
      />,
    );

    assert.equal(screen.queryByTestId('worldwide-intake-wave-strip'), null);
    fireEvent.click(screen.getByRole('button', { name: /Worldwide U18 \(Legacy\)/i }));

    const fallback = screen.getByTestId('worldwide-intake-legacy-fallback');
    assert.match(fallback.textContent || '', /next save import/i);

    fireEvent.click(screen.getByRole('button', { name: /Back to Managed Club/i }));
    assert.match(document.body.textContent || '', /Local Youth/i);
  });
});
