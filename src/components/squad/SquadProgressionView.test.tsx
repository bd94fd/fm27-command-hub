/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { Profiler, useState } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { PlayerRecord } from '../../types/fm27';
import type { FormerPlayerRecord, RecruitmentTarget } from '../../types/fmSave';
import { buildProgressionSnapshot, computeProgressionDiff } from '../../utils/progressionDiff';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import { SquadProgressionView, type ProgressionDirectionFilter } from './SquadProgressionView';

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

  test('R783: never renders £300M capped valuation on worldwide U18 prospect cards even for legacy unnormalized entries', () => {
    const baseSquad = [makePlayer({ uid: 1001, name: 'Core Mid', age: 24 })];
    const baseSnap = buildProgressionSnapshot(
      '01 Feb 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-02-01T10:00:00Z',
      [
        {
          uid: 9000,
          name: 'Baseline Kid',
          age: 17,
          primaryPosition: 'MC',
          currentClub: 'Genk',
        } as RecruitmentTarget,
      ],
    );
    const latestSnap = buildProgressionSnapshot(
      '18 Mar 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-03-18T10:00:00Z',
      [
        {
          uid: 9000,
          name: 'Baseline Kid',
          age: 17,
          primaryPosition: 'MC',
          currentClub: 'Genk',
        } as RecruitmentTarget,
        {
          uid: 9001,
          name: 'Capped Kid',
          age: 16,
          primaryPosition: 'ST (C)',
          currentClub: 'Santos',
          nationality: 'Brazil',
          transferValue: 300_000_000,
          transferValueState: 'capped',
        } as RecruitmentTarget,
        {
          uid: 9002,
          name: 'Valued Kid',
          age: 16,
          primaryPosition: 'MC',
          currentClub: 'Ajax',
          nationality: 'Netherlands',
          transferValue: 2_000_000,
          transferValueState: 'ok',
        } as RecruitmentTarget,
      ],
    );
    const diff = computeProgressionDiff(baseSnap, latestSnap);
    // Inject a legacy capped raw transferValue directly into the diff entry to prove the UI guard itself blocks £300M
    const cappedEntry = diff.worldwideNewgenRadar.find((entry) => entry.uid === 9001);
    assert.ok(cappedEntry);
    cappedEntry.transferValue = 300_000_000;
    cappedEntry.transferValueState = 'capped';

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
        players={baseSquad}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Worldwide U18 \(2\)/i }));
    const cappedCard = screen.getByTestId('worldwide-u18-card-9001');
    const valuedCard = screen.getByTestId('worldwide-u18-card-9002');
    assert.doesNotMatch(cappedCard.textContent || '', /300M/i);
    assert.match(valuedCard.textContent || '', /£2\.00M/);
  });
});

describe('R774: SquadProgressionView departed-player progression UI (R716)', () => {
  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  function StatefulSquadProgression({
    progressionArchive,
    progressionDiff,
    players,
  }: {
    progressionArchive: ReturnType<typeof buildProgressionSnapshot>[];
    progressionDiff: NonNullable<ReturnType<typeof computeProgressionDiff>>;
    players: PlayerRecord[];
  }) {
    const [baselineIdx, setBaselineIdx] = useState(0);
    const [progressionDirection, setProgressionDirection] =
      useState<ProgressionDirectionFilter>('ALL');
    const [showMinorProgressionShifts, setShowMinorProgressionShifts] = useState(false);
    const [expandedMinorUids, setExpandedMinorUids] = useState<Record<number, boolean>>({});
    return (
      <SquadProgressionView
        progressionArchive={progressionArchive}
        progressionDiff={progressionDiff}
        baselineIdx={baselineIdx}
        setBaselineIdx={setBaselineIdx}
        confirmClearProgression={false}
        handleClearProgressionSnapshots={() => {}}
        progressionDirection={progressionDirection}
        setProgressionDirection={setProgressionDirection}
        showMinorProgressionShifts={showMinorProgressionShifts}
        setShowMinorProgressionShifts={setShowMinorProgressionShifts}
        expandedMinorUids={expandedMinorUids}
        setExpandedMinorUids={setExpandedMinorUids}
        players={players}
      />
    );
  }

  test('toggles Include Departed (4), renders Left badge, all four former-player status labels, empty delta fallback, and interacts with RISERS, FALLERS, and showMinorProgressionShifts', () => {
    const baseCurrentRiser = makePlayer({
      uid: 2001,
      name: 'Current Riser',
      attributes: { pace: 13, passing: 13, finishing: 12, tackling: 12 },
    });
    const baseCurrentMinor = makePlayer({
      uid: 2002,
      name: 'Current Minor Only',
      position: 'DC',
      attributes: { finishing: 10, pace: 13, passing: 12, tackling: 14 },
    });
    const baseDepartedNewClub = makePlayer({
      uid: 2101,
      name: 'Alex Sold',
      position: 'ST (C)',
      age: 23,
      attributes: { pace: 13, finishing: 13, passing: 12 },
    });
    const baseDepartedLoan = makePlayer({
      uid: 2102,
      name: 'Bram Loaned',
      position: 'MC',
      age: 21,
      attributes: { pace: 14, passing: 14, finishing: 13 },
    });
    const baseDepartedFree = makePlayer({
      uid: 2103,
      name: 'Carl Released',
      position: 'DC',
      age: 29,
      attributes: { pace: 12, tackling: 14 },
    });
    const baseDepartedRetired = makePlayer({
      uid: 2104,
      name: 'Dirk Retired',
      position: 'GK',
      age: 35,
      attributes: { pace: 10, tackling: 10 },
    });

    const latestCurrentRiser = makePlayer({
      uid: 2001,
      name: 'Current Riser',
      attributes: { pace: 16, passing: 15, finishing: 12, tackling: 12 },
    });
    const latestCurrentMinor = makePlayer({
      uid: 2002,
      name: 'Current Minor Only',
      position: 'DC',
      // Only a non-key ±1 minor attribute shift for a DC
      attributes: { finishing: 11, pace: 13, passing: 12, tackling: 14 },
    });

    const formerPlayers: FormerPlayerRecord[] = [
      {
        uid: 2101,
        name: 'Alex Sold',
        position: 'ST (C)',
        age: 24,
        status: 'at_new_club',
        currentClub: 'Club Brugge',
        attributes: { pace: 16, finishing: 15, passing: 12 }, // net positive riser
      },
      {
        uid: 2102,
        name: 'Bram Loaned',
        position: 'MC',
        age: 22,
        status: 'on_loan',
        currentClub: 'KV Kortrijk',
        onLoan: true,
        parentClub: 'KVV Zelzate',
        attributes: { pace: 12, passing: 12, finishing: 13 }, // net negative faller
      },
      {
        uid: 2103,
        name: 'Carl Released',
        position: 'DC',
        age: 30,
        status: 'free_agent',
        isFreeAgent: true,
        attributes: { pace: 12, tackling: 14 }, // zero deltas -> empty fallback
      },
      {
        uid: 2104,
        name: 'Dirk Retired',
        position: 'GK',
        age: 36,
        status: 'retired_or_removed',
        attributes: { pace: 10, tackling: 10 }, // zero deltas -> empty fallback
      },
    ];

    const baseSnap = buildProgressionSnapshot(
      '01 Jan 2028',
      'KVV Zelzate',
      [
        baseCurrentRiser,
        baseCurrentMinor,
        baseDepartedNewClub,
        baseDepartedLoan,
        baseDepartedFree,
        baseDepartedRetired,
      ],
      '2028-01-01T10:00:00Z',
    );
    const latestSnap = buildProgressionSnapshot(
      '01 Jun 2028',
      'KVV Zelzate',
      [latestCurrentRiser, latestCurrentMinor],
      '2028-06-01T10:00:00Z',
      undefined,
      undefined,
      null,
      formerPlayers,
    );

    const diff = computeProgressionDiff(baseSnap, latestSnap);
    assert.ok(diff, 'Expected non-null progression diff');

    render(
      <StatefulSquadProgression
        progressionArchive={[baseSnap, latestSnap]}
        progressionDiff={diff}
        players={[latestCurrentRiser, latestCurrentMinor]}
      />,
    );

    // Initially Include Departed (4) is off -> departed players are hidden
    const includeDepartedBtn = screen.getByRole('button', { name: 'Include Departed (4)' });
    assert.equal(includeDepartedBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(screen.queryByText('Alex Sold'), null);
    assert.equal(screen.queryByText('Left'), null);

    // Current minor-only player is hidden while showMinorProgressionShifts is false
    assert.ok(screen.getByText('Current Riser'));
    assert.equal(screen.queryByText('Current Minor Only'), null);

    // Toggle Include Departed (4) on -> all 4 departed players + Left badges + 4 status labels + empty delta fallback appear
    fireEvent.click(includeDepartedBtn);
    assert.equal(includeDepartedBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(screen.getAllByText('Left').length, 4);

    const bodyText = document.body.textContent || '';
    assert.match(bodyText, /Now at Club Brugge/);
    assert.match(bodyText, /On Loan at KV Kortrijk/);
    assert.match(bodyText, /Free Agent/);
    assert.match(bodyText, /Retired \/ Removed/);
    assert.ok(
      screen.getAllByText('No visible attribute changes recorded since departure.').length >= 2,
      'Expected empty delta fallback text for departed players without visible attribute changes',
    );

    // RISERS filter keeps net-positive current & departed players, hides decliners and zero-delta departed players
    fireEvent.click(screen.getByRole('button', { name: 'Net Risers' }));
    assert.ok(screen.getByText('Current Riser'));
    assert.ok(screen.getByText('Alex Sold'));
    assert.equal(screen.queryByText('Bram Loaned'), null);
    assert.equal(screen.queryByText('Carl Released'), null);
    assert.equal(screen.queryByText('Dirk Retired'), null);

    // FALLERS filter keeps net-negative departed player and hides risers
    fireEvent.click(screen.getByRole('button', { name: 'Net Decliners' }));
    assert.ok(screen.getByText('Bram Loaned'));
    assert.equal(screen.queryByText('Current Riser'), null);
    assert.equal(screen.queryByText('Alex Sold'), null);

    // Back to All Players + enable showMinorProgressionShifts -> reveals Current Minor Only alongside departed players
    fireEvent.click(screen.getByRole('button', { name: 'All Players' }));
    fireEvent.click(screen.getByRole('button', { name: /Meaningful Shifts First/i }));
    assert.ok(screen.getByText('Current Minor Only'));
    assert.ok(screen.getByText('Alex Sold'));
    assert.ok(screen.getByText('Carl Released'));
  });

  test('R791: caps 500 Worldwide U18 prospects to 36 cards, supports Show 36 More / Show All, resets on filter/scope/diff change, and commits filter clicks in a single render', () => {
    const baseSquad = [makePlayer({ uid: 1001, name: 'Core Mid', age: 24 })];
    const latestSquad = [
      ...baseSquad,
      makePlayer({ uid: 1002, name: 'Academy Arrival', age: 16, position: 'MC' }),
    ];

    const positions = ['ST (C)', 'D (C)', 'MC', 'GK'] as const;
    const baseTargets: RecruitmentTarget[] = [
      makeTarget({ uid: 50_000, name: 'Existing Baseline U18', currentClub: 'Genk' }),
    ];
    const latestTargets: RecruitmentTarget[] = Array.from({ length: 500 }, (_, i) =>
      makeTarget({
        uid: 60_001 + i,
        name: `Prospect ${i + 1}`,
        primaryPosition: positions[i % positions.length],
        currentClub: `Club ${(i % 20) + 1}`,
        age: 16,
      }),
    );

    const baseSnap = buildProgressionSnapshot(
      '15 Feb 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-02-15T10:00:00Z',
      baseTargets,
    );
    const latestSnap = buildProgressionSnapshot(
      '18 Mar 2028',
      'KVV Zelzate',
      latestSquad,
      '2028-03-18T10:00:00Z',
      latestTargets,
    );
    const diffA = computeProgressionDiff(baseSnap, latestSnap);
    const diffB = computeProgressionDiff(baseSnap, latestSnap);
    assert.ok(diffA && diffB);
    assert.equal(diffA.worldwideNewgenRadar.length, 500);

    const commits: Array<{ phase: string }> = [];
    const onRender = (_id: string, phase: 'mount' | 'update' | 'nested-update') => {
      commits.push({ phase });
    };

    const view = render(
      <Profiler id="squad-progression" onRender={onRender}>
        <SquadProgressionView
          progressionArchive={[baseSnap, latestSnap]}
          progressionDiff={diffA}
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
        />
      </Profiler>,
    );

    // Initial mount keeps live region silent
    const statusRegion = screen.getByRole('status');
    assert.equal(statusRegion.textContent?.trim(), '');
    assert.equal(commits.length, 1);

    // Switch to Worldwide U18 in a single React commit and verify 36-card initial cap
    commits.length = 0;
    fireEvent.click(screen.getByRole('button', { name: /Worldwide U18 \(500\)/i }));
    assert.equal(
      commits.length,
      1,
      'Switching to Worldwide U18 must execute in a single React commit without trailing useEffect re-render',
    );
    assert.equal(
      statusRegion.textContent?.trim(),
      'Showing 500 of 500 worldwide U18 intake prospects.',
    );

    const initialCards = document.querySelectorAll('[data-testid^="worldwide-u18-card-"]');
    assert.equal(initialCards.length, 36);
    assert.match(document.body.textContent || '', /Showing 36 of 500 prospects/);
    assert.ok(screen.getByRole('button', { name: 'Show 36 More' }));
    assert.ok(screen.getByRole('button', { name: 'Show All (500)' }));

    // Click Show 36 More -> 72 cards with aligned rank labels
    fireEvent.click(screen.getByRole('button', { name: 'Show 36 More' }));
    const expandedCards = document.querySelectorAll('[data-testid^="worldwide-u18-card-"]');
    assert.equal(expandedCards.length, 72);
    assert.match(expandedCards[0].textContent || '', /^#1\b/);
    assert.match(expandedCards[36].textContent || '', /^#37\b/);
    assert.match(expandedCards[71].textContent || '', /^#72\b/);

    // Position filter click executes in 1 commit, updates live region, and resets visible cap to 36
    commits.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'GK' }));
    assert.equal(
      commits.length,
      1,
      'Clicking a position filter must execute in a single React commit',
    );
    assert.equal(
      statusRegion.textContent?.trim(),
      'Showing 125 of 500 worldwide U18 intake prospects for GK.',
    );
    assert.equal(document.querySelectorAll('[data-testid^="worldwide-u18-card-"]').length, 36);
    assert.ok(screen.getByRole('button', { name: 'Show All (125)' }));

    // Switching back to All starts at 36 (does not retain prior 72) and takes 1 commit
    commits.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    assert.equal(commits.length, 1);
    assert.equal(document.querySelectorAll('[data-testid^="worldwide-u18-card-"]').length, 36);

    // Show All (500) expands all 500 cards
    fireEvent.click(screen.getByRole('button', { name: 'Show All (500)' }));
    assert.equal(document.querySelectorAll('[data-testid^="worldwide-u18-card-"]').length, 500);
    assert.equal(screen.queryByRole('button', { name: /Show .* More/i }), null);

    // Changing progressionDiff prop resets visible cap back to 36 immediately
    view.rerender(
      <Profiler id="squad-progression" onRender={onRender}>
        <SquadProgressionView
          progressionArchive={[baseSnap, latestSnap]}
          progressionDiff={diffB}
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
        />
      </Profiler>,
    );
    assert.equal(document.querySelectorAll('[data-testid^="worldwide-u18-card-"]').length, 36);

    // Switching back to Managed Club executes in 1 commit with exact wording
    commits.length = 0;
    fireEvent.click(screen.getByRole('button', { name: /Managed Club \(1\)/i }));
    assert.equal(commits.length, 1);
    assert.equal(statusRegion.textContent?.trim(), 'Showing 1 of 1 managed club new arrivals.');
  });
});

describe('R798: SquadProgressionView Youth Intake Radar & progression control telemetry', () => {
  beforeEach(() => {
    harness = createComponentTestHarness();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('emits sanitized Youth Intake Radar scope, Filter U18 CTA, legacy fallback, position filter, and diff control events without duplicate no-ops', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r798_progression' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    const basePlayer = makePlayer({
      uid: 1001,
      name: 'Core Mid',
      age: 24,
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
    });
    const grownPlayer = makePlayer({
      uid: 1001,
      name: 'Core Mid',
      age: 24,
      attributes: {
        pace: 15,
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
    });
    const departedPlayer = makePlayer({ uid: 1009, name: 'Sold Striker', age: 27, position: 'ST' });
    const academyNewgen = makePlayer({
      uid: 1002,
      name: 'Bram De Vries',
      age: 16,
      position: 'DC',
    });

    const snap1 = buildProgressionSnapshot(
      '01 Jan 2028',
      'KVV Zelzate',
      [basePlayer, departedPlayer],
      '2028-01-01T10:00:00Z',
      [makeTarget({ uid: 7000, name: 'Already Known U18', currentClub: 'Genk' })],
    );
    const snap2 = buildProgressionSnapshot(
      '15 Feb 2028',
      'KVV Zelzate',
      [basePlayer, departedPlayer],
      '2028-02-15T10:00:00Z',
      [makeTarget({ uid: 7000, name: 'Already Known U18', currentClub: 'Genk' })],
    );
    const formerPlayers: FormerPlayerRecord[] = [
      {
        uid: 1009,
        name: 'Sold Striker',
        position: 'ST',
        age: 27,
        status: 'at_new_club',
        currentClub: 'Anderlecht',
        attributes: departedPlayer.attributes,
      },
    ];
    const snap3 = buildProgressionSnapshot(
      '18 Mar 2028',
      'KVV Zelzate',
      [grownPlayer, academyNewgen],
      '2028-03-18T10:00:00Z',
      [
        makeTarget({ uid: 7000, name: 'Already Known U18', currentClub: 'Genk' }),
        makeTarget({ uid: 7001, name: 'Mateus Silva', primaryPosition: 'ST (C)' }),
        makeTarget({ uid: 7002, name: 'Liam OConnor', primaryPosition: 'GK' }),
      ],
      undefined,
      null,
      formerPlayers,
    );

    const archive = [snap1, snap2, snap3];

    const ControlledView = () => {
      const [baselineIdx, setBaselineIdx] = useState(0);
      const [direction, setDirection] = useState<ProgressionDirectionFilter>('ALL');
      const [showMinor, setShowMinor] = useState(false);
      const [expanded, setExpanded] = useState<Record<number, boolean>>({});
      const diff = computeProgressionDiff(archive[baselineIdx], snap3);
      return (
        <SquadProgressionView
          progressionArchive={archive}
          progressionDiff={diff}
          baselineIdx={baselineIdx}
          setBaselineIdx={setBaselineIdx}
          confirmClearProgression={false}
          handleClearProgressionSnapshots={() => {}}
          progressionDirection={direction}
          setProgressionDirection={setDirection}
          showMinorProgressionShifts={showMinor}
          setShowMinorProgressionShifts={setShowMinor}
          expandedMinorUids={expanded}
          setExpandedMinorUids={setExpanded}
          players={[grownPlayer, academyNewgen]}
        />
      );
    };

    const view = render(<ControlledView />);

    // Initial render emits nothing
    assert.equal(events.length, 0);

    // No-op clicks on already active scope, position, direction, and baseline emit nothing
    fireEvent.click(screen.getByRole('button', { name: /Managed Club \(1\)/i }));
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.click(screen.getByRole('button', { name: 'All Players' }));
    const baselineSelect = screen.getByLabelText('Baseline snapshot') as HTMLSelectElement;
    fireEvent.change(baselineSelect, { target: { value: '0' } });
    assert.equal(events.length, 0);

    // Wave alert CTA ("Filter U18") -> youth_intake_radar_scope_changed
    fireEvent.click(screen.getByRole('button', { name: 'Filter U18' }));
    assert.deepEqual(events[events.length - 1], {
      event: 'youth_intake_radar_scope_changed',
      properties: {
        app_version: '1.0.0',
        scope: 'WORLDWIDE_U18',
        trigger: 'wave_alert_cta',
        worldwide_available: true,
        prospect_count: 2,
      },
    });

    // Position filter -> youth_intake_radar_filtered (and repeat click is no-op)
    const countBeforePos = events.length;
    fireEvent.click(screen.getByRole('button', { name: 'GK' }));
    fireEvent.click(screen.getByRole('button', { name: 'GK' }));
    assert.equal(events.length, countBeforePos + 1);
    assert.deepEqual(events[events.length - 1], {
      event: 'youth_intake_radar_filtered',
      properties: {
        app_version: '1.0.0',
        scope: 'WORLDWIDE_U18',
        position: 'GK',
        result_count: 1,
      },
    });

    // Scope toggle back to Managed Club -> scope_toggle
    fireEvent.click(screen.getByRole('button', { name: /Managed Club \(1\)/i }));
    assert.deepEqual(events[events.length - 1], {
      event: 'youth_intake_radar_scope_changed',
      properties: {
        app_version: '1.0.0',
        scope: 'MANAGED_CLUB',
        trigger: 'scope_toggle',
        worldwide_available: true,
        prospect_count: 1,
      },
    });

    // Progression diff controls: baseline, direction, departed, minor_shifts
    fireEvent.change(baselineSelect, { target: { value: '1' } });
    assert.deepEqual(events[events.length - 1], {
      event: 'squad_progression_controls_changed',
      properties: {
        app_version: '1.0.0',
        control: 'baseline',
        snapshot_count: 3,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Net Risers' }));
    assert.deepEqual(events[events.length - 1], {
      event: 'squad_progression_controls_changed',
      properties: {
        app_version: '1.0.0',
        control: 'direction',
        direction: 'RISERS',
        snapshot_count: 3,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Include Departed/i }));
    assert.deepEqual(events[events.length - 1], {
      event: 'squad_progression_controls_changed',
      properties: {
        app_version: '1.0.0',
        control: 'departed',
        enabled: true,
        snapshot_count: 3,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Meaningful Shifts First/i }));
    assert.deepEqual(events[events.length - 1], {
      event: 'squad_progression_controls_changed',
      properties: {
        app_version: '1.0.0',
        control: 'minor_shifts',
        enabled: true,
        snapshot_count: 3,
      },
    });

    view.unmount();

    // Legacy fallback flow emits worldwide_available: false and legacy_fallback_back
    const legacyBase = buildProgressionSnapshot(
      '01 Jan 2028',
      'KVV Zelzate',
      [basePlayer],
      '2028-01-01T10:00:00Z',
    );
    const legacyLatest = buildProgressionSnapshot(
      '01 Feb 2028',
      'KVV Zelzate',
      [grownPlayer, academyNewgen],
      '2028-02-01T10:00:00Z',
    );
    const legacyDiff = computeProgressionDiff(legacyBase, legacyLatest);
    const legacyCountStart = events.length;

    render(
      <SquadProgressionView
        progressionArchive={[legacyBase, legacyLatest]}
        progressionDiff={legacyDiff}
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
        players={[grownPlayer, academyNewgen]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Worldwide U18 \(Legacy\)/i }));
    assert.deepEqual(events[legacyCountStart], {
      event: 'youth_intake_radar_scope_changed',
      properties: {
        app_version: '1.0.0',
        scope: 'WORLDWIDE_U18',
        trigger: 'scope_toggle',
        worldwide_available: false,
        prospect_count: 0,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Back to Managed Club/i }));
    assert.deepEqual(events[legacyCountStart + 1], {
      event: 'youth_intake_radar_scope_changed',
      properties: {
        app_version: '1.0.0',
        scope: 'MANAGED_CLUB',
        trigger: 'legacy_fallback_back',
        worldwide_available: false,
        prospect_count: 1,
      },
    });

    // Strictly zero PII in captured events
    const serialized = JSON.stringify(events);
    assert.doesNotMatch(
      serialized,
      /KVV Zelzate|Core Mid|Bram De Vries|Mateus Silva|Liam OConnor|Sold Striker|Anderlecht|2028/,
    );
  });
});

describe('R802: SquadProgressionView Stalled U23 Prospects triage card and filter', () => {
  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders Stalled U23 triage card, filters grid via Stalled U23 toggle with live announcement, triggers onSelectPlayer, and omits raw CA/PA', () => {
    const callum = makePlayer({
      uid: 92001,
      name: 'Callum Reid',
      position: 'MC',
      age: 19,
      ability: 2.5,
      potential: 4.0,
      minutes: 64,
      squadUnit: 'U21',
      teamType: 10,
      onLoan: false,
    });
    const mateo = makePlayer({
      uid: 92002,
      name: 'Mateo Silva',
      position: 'AM (R)',
      age: 20,
      ability: 3.0,
      potential: 4.5,
      minutes: 112,
      squadUnit: 'First Team',
      teamType: 0,
      onLoan: false,
    });
    const lucasBase = makePlayer({
      uid: 92003,
      name: 'Lucas Meyer',
      position: 'DC',
      age: 22,
      ability: 2.5,
      potential: 3.0,
      minutes: 90,
      squadUnit: 'U21',
      teamType: 10,
      onLoan: false,
    });
    const lucasLatest = {
      ...lucasBase,
      attributes: { ...lucasBase.attributes, tackling: 11 },
    };

    const baseSnap = buildProgressionSnapshot(
      '2026-08-01',
      'KVV Zelzate',
      [callum, mateo, lucasBase],
      '2026-08-01T10:00:00Z',
    );
    const latestSnap = buildProgressionSnapshot(
      '2026-11-15',
      'KVV Zelzate',
      [callum, mateo, lucasLatest],
      '2026-11-15T10:00:00Z',
    );
    const currentPlayers = [callum, mateo, lucasLatest];
    const diff = computeProgressionDiff(baseSnap, latestSnap, { players: currentPlayers });
    const selected: PlayerRecord[] = [];

    const Controlled = () => {
      const [direction, setDirection] = useState<ProgressionDirectionFilter>('ALL');
      return (
        <SquadProgressionView
          progressionArchive={[baseSnap, latestSnap]}
          progressionDiff={diff}
          baselineIdx={0}
          setBaselineIdx={() => {}}
          confirmClearProgression={false}
          handleClearProgressionSnapshots={() => {}}
          progressionDirection={direction}
          setProgressionDirection={setDirection}
          showMinorProgressionShifts={false}
          setShowMinorProgressionShifts={() => {}}
          expandedMinorUids={{}}
          setExpandedMinorUids={() => {}}
          players={currentPlayers}
          onSelectPlayer={(p) => selected.push(p)}
        />
      );
    };

    const { container } = render(<Controlled />);

    // Triage card shows elapsed window, stalled rows, and action tags
    assert.ok(screen.getByRole('heading', { name: 'Stalled U23 Prospects' }));
    assert.match(container.textContent || '', /106 days/);
    assert.ok(screen.getByText('Loan Out'));
    assert.ok(screen.getByText('Increase Minutes'));
    assert.ok(screen.getByText('Sell-High'));
    assert.ok(screen.getByText('64 mins'));

    // Click stalled player row in triage card -> triggers onSelectPlayer
    fireEvent.click(screen.getByRole('button', { name: /Callum Reid/i }));
    assert.equal(selected.length, 1);
    assert.equal(selected[0].uid, 92001);

    // Toggle Stalled U23 filter -> isolates stalled prospect cards and updates polite live region
    const stalledToggle = screen.getByRole('button', { name: /Stalled U23 \(3\)/i });
    fireEvent.click(stalledToggle);
    assert.equal(stalledToggle.getAttribute('aria-pressed'), 'true');
    assert.match(container.textContent || '', /Showing 3 stalled U23 prospects\./);
    assert.ok(screen.getAllByText('Visible Attr Δ').length === 3);

    // Strictly zero raw CA/PA text in rendered DOM
    assert.doesNotMatch(
      container.textContent || '',
      /\b(Current Ability|Potential Ability|CA:|PA:)\b/i,
    );
  });

  test('renders calm < 90 days baseline guard notice when snapshots span fewer than 90 in-game days', () => {
    const prospect = makePlayer({
      uid: 92010,
      name: 'Young Prospect',
      position: 'MC',
      age: 19,
      ability: 2.5,
      potential: 4.0,
      minutes: 45,
      squadUnit: 'U21',
    });
    const baseSnap = buildProgressionSnapshot(
      '2026-08-01',
      'KVV Zelzate',
      [prospect],
      '2026-08-01T10:00:00Z',
    );
    const shortSnap = buildProgressionSnapshot(
      '2026-09-01',
      'KVV Zelzate',
      [prospect],
      '2026-09-01T10:00:00Z',
    );
    const diff = computeProgressionDiff(baseSnap, shortSnap, { players: [prospect] });

    const { container } = render(
      <SquadProgressionView
        progressionArchive={[baseSnap, shortSnap]}
        progressionDiff={diff}
        baselineIdx={0}
        setBaselineIdx={() => {}}
        confirmClearProgression={false}
        handleClearProgressionSnapshots={() => {}}
        progressionDirection="STALLED_U23"
        setProgressionDirection={() => {}}
        showMinorProgressionShifts={false}
        setShowMinorProgressionShifts={() => {}}
        expandedMinorUids={{}}
        setExpandedMinorUids={() => {}}
        players={[prospect]}
      />,
    );

    assert.match(container.textContent || '', /Only 31 in-game days elapsed/);
    assert.match(container.textContent || '', /at least 90 days/);
    assert.match(container.textContent || '', /Baseline interval is 31 days/);
  });
});
