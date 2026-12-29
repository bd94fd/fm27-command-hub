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
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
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

    assert.ok(screen.queryByTestId('worldwide-intake-wave-strip') === null);
    fireEvent.click(screen.getByRole('button', { name: /Worldwide U18 \(Needs newer save\)/i }));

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
    fireEvent.click(screen.getByRole('button', { name: 'Include Minor Shifts (±1)' }));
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

    // Initial mount keeps all live regions silent
    const statusRegions = screen.getAllByRole('status');
    assert.equal(statusRegions.length, 2);
    for (const region of statusRegions) {
      assert.equal(region.textContent?.trim(), '');
    }
    const statusRegion = statusRegions[0];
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

    // Click Show 36 More -> 72 cards with aligned rank labels + R841 focus handoff to newly revealed card #37
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show 36 More' }), {
      label: 'SquadProgressionView Show 36 More',
      expectTarget: (el) =>
        el.getAttribute('data-testid')?.startsWith('worldwide-u18-card-') ||
        Boolean(el.closest('[data-testid^="worldwide-u18-card-"]')),
      expectedDescription: 'first newly revealed Worldwide U18 card',
    });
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

    // Show All (500) expands all 500 cards + R841 focus handoff to newly revealed card #37
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show All (500)' }), {
      label: 'SquadProgressionView Show All (500)',
      expectTarget: (el) =>
        el.getAttribute('data-testid')?.startsWith('worldwide-u18-card-') ||
        Boolean(el.closest('[data-testid^="worldwide-u18-card-"]')),
      expectedDescription: 'first newly revealed Worldwide U18 card',
    });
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

    fireEvent.click(screen.getByRole('button', { name: 'Include Minor Shifts (±1)' }));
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

    fireEvent.click(screen.getByRole('button', { name: /Worldwide U18 \(Needs newer save\)/i }));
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

    // R821: Compact alert strip in ALL mode shows count, elapsed window, and Review Stalled U23 CTA without duplicating full rows
    const alertStrip = screen.getByRole('region', { name: 'Stalled U23 Prospects' });
    assert.match(alertStrip.textContent || '', /Stalled U23 Prospects/);
    assert.match(alertStrip.textContent || '', /106 days/);
    assert.equal(screen.queryByText('Loan Out'), null);

    // Clicking Review Stalled U23 switches to STALLED_U23 view, hides alert strip, and hands focus to Stalled U23 filter button
    const reviewBtn = screen.getByRole('button', { name: /Review Stalled U23/i });
    fireEvent.click(reviewBtn);

    const stalledToggle = screen.getByRole('button', { name: /Stalled U23 \(3\)/i });
    assert.equal(stalledToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(
      screen.queryByRole('region', { name: 'Stalled U23 Prospects' }),
      null,
      'Alert strip must hide when STALLED_U23 filter is active',
    );
    assert.equal(
      harness.document.activeElement,
      stalledToggle,
      'Review Stalled U23 should hand keyboard focus to the Stalled U23 filter button',
    );
    assert.match(container.textContent || '', /Showing 3 stalled U23 prospects\./);

    // R821: No-op toggles are hidden in STALLED_U23 mode and replaced by plain-text scope note
    assert.equal(screen.queryByRole('button', { name: 'Include Minor Shifts (±1)' }), null);
    assert.equal(screen.queryByRole('button', { name: /Include Departed/i }), null);
    assert.ok(screen.getByText('Visible U23 attributes & minutes only'));

    // Aligned 6-column desktop table renders each stalled prospect once with action tags and minutes
    const stalledTable = container.querySelector('[data-testid="stalled-u23-table"]');
    assert.ok(stalledTable, 'Expected aligned Stalled U23 table');
    assert.equal(screen.getAllByText('Callum Reid').length, 1);
    assert.ok(screen.getByText('Loan Out'));
    assert.ok(screen.getByText('Increase Minutes'));
    assert.ok(screen.getByText('Sell-High'));
    assert.ok(screen.getByText('64 mins'));

    // Click stalled player row in table -> triggers onSelectPlayer
    fireEvent.click(screen.getByRole('button', { name: /Callum Reid/i }));
    assert.equal(selected.length, 1);
    assert.equal(selected[0].uid, 92001);

    // Strictly zero raw CA/PA text in rendered DOM
    assert.doesNotMatch(
      container.textContent || '',
      /\b(Current Ability|Potential Ability|CA:|PA:)\b/i,
    );
  });

  test('R821: combines Mentoring Determination Jumps and Mentoring Progress inside one collapsible disclosure collapsed by default', () => {
    const mentor = makePlayer({
      uid: 92101,
      name: 'Senior Mentor',
      position: 'MC',
      age: 30,
      personality: 'Model Professional',
      attributes: {
        ...makePlayer({ uid: 1, name: 'x', position: 'MC', age: 20 }).attributes,
        determination: 18,
      },
    });
    const kidBase = makePlayer({
      uid: 92102,
      name: 'Academy Kid',
      position: 'MC',
      age: 18,
      personality: 'Balanced',
      attributes: {
        ...makePlayer({ uid: 2, name: 'y', position: 'MC', age: 18 }).attributes,
        determination: 10,
      },
    });
    const kidLatest = {
      ...kidBase,
      personality: 'Driven',
      attributes: { ...kidBase.attributes, determination: 13 },
    };
    const groups = [{ groupNumber: 1, label: 'Core', members: ['Senior Mentor', 'Academy Kid'] }];
    const baseSnap = buildProgressionSnapshot(
      '2026-08-01',
      'KVV Zelzate',
      [mentor, kidBase],
      '2026-08-01T00:00:00Z',
      undefined,
      groups,
    );
    const latestSnap = buildProgressionSnapshot(
      '2026-11-15',
      'KVV Zelzate',
      [mentor, kidLatest],
      '2026-11-15T00:00:00Z',
      undefined,
      groups,
    );
    const diff = computeProgressionDiff(baseSnap, latestSnap, { players: [mentor, kidLatest] });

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
        players={[mentor, kidLatest]}
      />,
    );

    const mentoringSection = screen.getByRole('region', {
      name: 'Mentoring and Personality Shifts',
    });
    assert.match(mentoringSection.textContent || '', /1 Det jump/);
    assert.match(mentoringSection.textContent || '', /\+3\.00 avg Det/);
    assert.match(mentoringSection.textContent || '', /1 personality shift/);
    assert.doesNotMatch(mentoringSection.textContent || '', /Mentoring Determination Jumps/i);

    const toggle = screen.getByRole('button', { name: /^Expand$/i });
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');

    fireEvent.click(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    const panelId = toggle.getAttribute('aria-controls');
    const panel = panelId ? harness.document.getElementById(panelId) : null;
    assert.ok(panel, 'Expected expanded mentoring panel');
    assert.match(panel.textContent || '', /Mentoring Determination Jumps/i);
    assert.match(panel.textContent || '', /Mentoring Progress & Personality Shifts/i);
    assert.match(panel.textContent || '', /Academy Kid/);

    fireEvent.click(screen.getByRole('button', { name: /^Hide$/i }));
    assert.equal(panelId ? harness.document.getElementById(panelId) : null, null);
  });

  test('R817: renders Recall / Review Loan action tag for stalled loaned-out U23 prospects', () => {
    const baseAttrs = {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      passing: 13,
      firstTouch: 13,
      decisions: 13,
    };
    const loanedOut = {
      ...makePlayer({
        uid: 92099,
        name: 'Samir Loaned',
        position: 'ST (C)',
        age: 19,
        ability: 2.0,
        potential: 3.5,
        minutes: 110,
        onLoan: true,
        attributes: baseAttrs,
      }),
      isLoanedOut: true,
    } as PlayerRecord;
    const baseSnap = buildProgressionSnapshot('2026-08-01', 'KVV Zelzate', [loanedOut]);
    const latestSnap = buildProgressionSnapshot('2026-11-15', 'KVV Zelzate', [loanedOut]);
    const diff = computeProgressionDiff(baseSnap, latestSnap, { players: [loanedOut] });

    render(
      <SquadProgressionView
        progressionArchive={[baseSnap, latestSnap]}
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
        players={[loanedOut]}
      />,
    );

    assert.ok(screen.getAllByText('Recall / Review Loan').length >= 1);
  });

  test('R832: adapts < 90 days Stalled U23 copy to archive span (no older baseline vs qualifying 90+ day baseline)', () => {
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
    const shortDiff = computeProgressionDiff(baseSnap, shortSnap, { players: [prospect] });

    const { container, rerender } = render(
      <SquadProgressionView
        progressionArchive={[baseSnap, shortSnap]}
        progressionDiff={shortDiff}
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

    // 2-save 31-day archive has no qualifying 90-day baseline -> instructs syncing a later save
    assert.match(container.textContent || '', /Only 31 in-game days elapsed/);
    assert.match(
      container.textContent || '',
      /Sync a later save once at least 90 in-game days have elapsed to flag stalled U23 prospects/,
    );
    assert.match(
      container.textContent || '',
      /Baseline interval is 31 days \(under 90 days\)\. Sync a later save once at least 90 in-game days have elapsed to inspect stalled U23 prospects\./,
    );
    assert.doesNotMatch(container.textContent || '', /older baseline snapshot/i);

    // 3-save archive spanning >= 90 days with a short selected baseline -> asks to pick an older baseline
    const midSnap = buildProgressionSnapshot(
      '2026-11-15',
      'KVV Zelzate',
      [prospect],
      '2026-11-15T10:00:00Z',
    );
    const latestSnap = buildProgressionSnapshot(
      '2026-12-01',
      'KVV Zelzate',
      [prospect],
      '2026-12-01T10:00:00Z',
    );
    const shortMidDiff = computeProgressionDiff(midSnap, latestSnap, { players: [prospect] });

    rerender(
      <SquadProgressionView
        progressionArchive={[baseSnap, midSnap, latestSnap]}
        progressionDiff={shortMidDiff}
        baselineIdx={1}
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

    assert.match(container.textContent || '', /Only 16 in-game days elapsed/);
    assert.match(
      container.textContent || '',
      /Select an older baseline snapshot spanning at least 90 days to flag stalled U23 prospects/,
    );
    assert.match(
      container.textContent || '',
      /Baseline interval is 16 days \(under 90 days\)\. Pick an older baseline snapshot to inspect stalled U23 prospects\./,
    );
  });
});

describe('R806: SquadProgressionView Worldwide U18 actions, Import Save CTAs, and plain-English copy', () => {
  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('wires Inspect and Track buttons on Worldwide U18 cards using matched recruitment target or visible-only fallback', () => {
    const baseSquad = [makePlayer({ uid: 1001, name: 'Core Mid', age: 24 })];
    const baseSnap = buildProgressionSnapshot(
      '01 Feb 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-02-01T10:00:00Z',
      [
        {
          uid: 9500,
          name: 'Baseline Kid',
          age: 17,
          primaryPosition: 'MC',
          currentClub: 'Genk',
        } as RecruitmentTarget,
      ],
    );
    const matchedTarget = {
      uid: 9601,
      name: 'Bram De Vries',
      age: 16,
      primaryPosition: 'ST (C)',
      position: 'ST (C)',
      currentClub: 'Anderlecht',
      nationality: 'Belgium',
      marketValue: 450_000,
      isFreeAgent: false,
      contractExpiryMonths: 24,
      demandedWageEur: 1200,
      attributes: {},
      metaScore: 76,
      clubDnaFit: 84,
      determination: 16,
      physicalScore: 72,
    } as unknown as RecruitmentTarget;
    const fallbackTarget = {
      uid: 9602,
      name: 'Sander Peeters',
      age: 16,
      primaryPosition: 'DC',
      currentClub: 'Club Brugge',
      nationality: 'Belgium',
      marketValue: 300_000,
      isFreeAgent: false,
      contractExpiryMonths: 24,
      demandedWageEur: null,
      attributes: {},
      metaScore: 71,
      clubDnaFit: 79,
      determination: 15,
      physicalScore: 70,
    } as unknown as RecruitmentTarget;

    const latestSnap = buildProgressionSnapshot(
      '15 Mar 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-03-15T10:00:00Z',
      [matchedTarget, fallbackTarget],
    );
    const diff = computeProgressionDiff(baseSnap, latestSnap);

    const inspected: RecruitmentTarget[] = [];
    const toggled: RecruitmentTarget[] = [];

    const Controlled = () => {
      const [tracked, setTracked] = useState<RecruitmentTarget[]>([]);
      return (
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
          recruitmentTargets={[matchedTarget]}
          trackedTargets={tracked}
          onOpenShortlistTarget={(t) => inspected.push(t)}
          onToggleTrackTarget={(t) => {
            toggled.push(t);
            setTracked((prev) =>
              prev.some((p) => p.uid === t.uid)
                ? prev.filter((p) => p.uid !== t.uid)
                : [...prev, t],
            );
          }}
        />
      );
    };

    render(<Controlled />);

    fireEvent.click(screen.getByRole('button', { name: /Worldwide U18/i }));

    // Matched target Inspect passes the full recruitmentTargets entry
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Bram De Vries' }));
    assert.equal(inspected.length, 1);
    assert.strictEqual(inspected[0], matchedTarget);

    // Fallback target Inspect builds a visible-only RecruitmentTarget with zero raw CA/PA
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Sander Peeters' }));
    assert.equal(inspected.length, 2);
    assert.equal(inspected[1].uid, 9602);
    assert.equal(inspected[1].name, 'Sander Peeters');
    assert.equal(inspected[1].currentClub, 'Club Brugge');
    assert.ok(
      !('ca' in inspected[1]) &&
        !('pa' in inspected[1]) &&
        !('currentAbility' in inspected[1]) &&
        !('potentialAbility' in inspected[1]),
    );

    // Track toggles aria-pressed cleanly while keeping a constant accessible name (WCAG 2.2 SC 4.1.2 / 2.5.3)
    const trackBtn = screen.getByRole('button', { name: 'Track Bram De Vries' });
    assert.equal(trackBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(trackBtn.textContent, 'Track');
    fireEvent.click(trackBtn);
    assert.equal(toggled.length, 1);
    assert.strictEqual(toggled[0], matchedTarget);
    const trackingBtn = screen.getByRole('button', { name: 'Track Bram De Vries' });
    assert.equal(trackingBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(trackingBtn.textContent, 'Track');
  });

  test('renders Import Save CTA in < 2 snapshots empty state and Worldwide U18 older-snapshot fallback with zero internal jargon', () => {
    let importClicks = 0;
    const baseSquad = [makePlayer({ uid: 1001, name: 'Core Mid', age: 24 })];
    const snap1 = buildProgressionSnapshot(
      '01 Feb 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-02-01T10:00:00Z',
    );

    // 1. < 2 snapshots empty state
    const { container, rerender } = render(
      <SquadProgressionView
        progressionArchive={[snap1]}
        progressionDiff={null}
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
        onRequestImport={() => {
          importClicks += 1;
        }}
      />,
    );

    assert.doesNotMatch(
      container.textContent || '',
      /player UIDs|compact worldwide U18 intake index|\bLegacy\b/i,
    );
    fireEvent.click(screen.getByRole('button', { name: /Import Save/i }));
    assert.equal(importClicks, 1);

    // 2. Worldwide U18 older-snapshot fallback
    const newLocal = makePlayer({ uid: 1002, name: 'Academy Kid', age: 16 });
    const snap2 = buildProgressionSnapshot(
      '15 Mar 2028',
      'KVV Zelzate',
      [...baseSquad, newLocal],
      '2028-03-15T10:00:00Z',
    );
    const diff = computeProgressionDiff(snap1, snap2);

    rerender(
      <SquadProgressionView
        progressionArchive={[snap1, snap2]}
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
        onRequestImport={() => {
          importClicks += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Worldwide U18 \(Needs newer save\)/i }));
    const fallback = screen.getByTestId('worldwide-intake-legacy-fallback');
    assert.doesNotMatch(
      fallback.textContent || '',
      /player UIDs|compact worldwide U18 intake index|\bLegacy\b/i,
    );
    fireEvent.click(within(fallback).getByRole('button', { name: /Import Save/i }));
    assert.equal(importClicks, 2);
  });
});

describe('R814: SquadProgressionView FilterResultsStatus, grouping, card semantics, and focus handoff', () => {
  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('mounts quiet FilterResultsStatus, updates on direction/departed/minor-shift/baseline changes, groups direction toggles, and renders non-interactive cards when unselectable', () => {
    const riserBase = makePlayer({
      uid: 94001,
      name: 'Riser Active',
      position: 'MC',
      attributes: {
        pace: 12,
        acceleration: 12,
        stamina: 12,
        jumpingReach: 11,
        determination: 13,
        passing: 12,
        finishing: 10,
        tackling: 11,
        firstTouch: 12,
        decisions: 12,
        workRate: 12,
        offTheBall: 12,
      },
    });
    const riserLatest = makePlayer({
      uid: 94001,
      name: 'Riser Active',
      position: 'MC',
      attributes: {
        pace: 14,
        acceleration: 12,
        stamina: 12,
        jumpingReach: 11,
        determination: 13,
        passing: 14,
        finishing: 10,
        tackling: 11,
        firstTouch: 12,
        decisions: 12,
        workRate: 12,
        offTheBall: 12,
      },
    });
    const minorOnlyBase = makePlayer({
      uid: 94002,
      name: 'Minor Shift Player',
      position: 'DC',
      attributes: {
        pace: 12,
        acceleration: 12,
        stamina: 12,
        jumpingReach: 12,
        determination: 12,
        passing: 12,
        finishing: 10,
        tackling: 12,
        firstTouch: 12,
        decisions: 12,
        workRate: 12,
        offTheBall: 11,
      },
    });
    const minorOnlyLatest = makePlayer({
      uid: 94002,
      name: 'Minor Shift Player',
      position: 'DC',
      attributes: {
        pace: 12,
        acceleration: 12,
        stamina: 12,
        jumpingReach: 12,
        determination: 12,
        passing: 12,
        finishing: 11,
        tackling: 12,
        firstTouch: 12,
        decisions: 12,
        workRate: 12,
        offTheBall: 11,
      },
    });
    const departedBase = makePlayer({
      uid: 94003,
      name: 'Departed Striker',
      position: 'ST (C)',
    });
    const intakeNewgen = makePlayer({
      uid: 94004,
      name: 'Academy Mid',
      age: 16,
      position: 'MC',
    });

    const formerRecords: FormerPlayerRecord[] = [
      {
        uid: 94003,
        name: 'Departed Striker',
        position: 'ST (C)',
        age: 24,
        status: 'at_new_club',
        currentClub: 'Gent',
        attributes: {
          pace: 15,
          acceleration: 13,
          stamina: 13,
          jumpingReach: 11,
          determination: 14,
          passing: 13,
          finishing: 13,
          tackling: 12,
          firstTouch: 13,
          decisions: 13,
          workRate: 13,
          offTheBall: 12,
        },
      },
    ];

    const snap0 = buildProgressionSnapshot(
      '01 Sep 2027',
      'KVV Zelzate',
      [riserBase, minorOnlyBase, departedBase],
      '2027-09-01T10:00:00Z',
    );
    const snap1 = buildProgressionSnapshot(
      '01 Nov 2027',
      'KVV Zelzate',
      [riserLatest, minorOnlyBase, departedBase],
      '2027-11-01T10:00:00Z',
    );
    const snap2 = buildProgressionSnapshot(
      '01 Feb 2028',
      'KVV Zelzate',
      [riserLatest, minorOnlyLatest, intakeNewgen],
      '2028-02-01T10:00:00Z',
      [],
      undefined,
      null,
      formerRecords,
    );

    const archive = [snap0, snap1, snap2];
    const selectedPlayers: PlayerRecord[] = [];
    const currentSquad = [riserLatest, minorOnlyLatest, intakeNewgen];

    const Controlled: React.FC<{ readOnly?: boolean }> = ({ readOnly = false }) => {
      const [baselineIdx, setBaselineIdx] = useState(0);
      const [direction, setDirection] = useState<ProgressionDirectionFilter>('ALL');
      const [showMinor, setShowMinor] = useState(false);
      const [expanded, setExpanded] = useState<Record<number, boolean>>({});
      const diff = computeProgressionDiff(archive[baselineIdx], snap2, { players: currentSquad });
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
          players={currentSquad}
          onSelectPlayer={readOnly ? undefined : (p) => selectedPlayers.push(p)}
        />
      );
    };

    const view = render(<Controlled />);

    // 1. Direction toggle wrapper exposes role="group" + aria-label="Progression direction filter"
    const dirGroup = screen.getByRole('group', { name: 'Progression direction filter' });
    assert.ok(within(dirGroup).getByRole('button', { name: 'All Players' }));
    assert.ok(within(dirGroup).getByRole('button', { name: 'Net Risers' }));
    assert.ok(within(dirGroup).getByRole('button', { name: 'Net Decliners' }));

    // 2. FilterResultsStatus is mounted and quiet on initial render
    const filterStatus = screen.getByTestId('squad-progression-filter-status');
    assert.equal(filterStatus.getAttribute('role'), 'status');
    assert.equal(filterStatus.getAttribute('aria-live'), 'polite');
    assert.equal(filterStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(filterStatus.textContent?.trim(), '');

    // 3. Selectable active player card & managed intake card render native buttons
    const activeCardBtn = screen.getByRole('button', { name: /Riser Active/i });
    fireEvent.click(activeCardBtn);
    assert.equal(selectedPlayers.length, 1);
    assert.equal(selectedPlayers[0].uid, 94001);

    const managedIntakeBtn = screen.getByRole('button', { name: /Academy Mid/i });
    fireEvent.click(managedIntakeBtn);
    assert.equal(selectedPlayers.length, 2);
    assert.equal(selectedPlayers[1].uid, 94004);

    // 4. Toggling Include Departed updates FilterResultsStatus and renders departed card as non-interactive (no button)
    fireEvent.click(screen.getByRole('button', { name: /Include Departed \(1\)/i }));
    assert.match(filterStatus.textContent ?? '', /Showing 2 of 3 players with progression shifts/i);
    assert.ok(screen.getByText('Departed Striker'));
    assert.equal(screen.queryByRole('button', { name: /Departed Striker/i }), null);

    // 5. Toggling Net Decliners announces empty-state text via FilterResultsStatus
    fireEvent.click(within(dirGroup).getByRole('button', { name: 'Net Decliners' }));
    assert.match(
      filterStatus.textContent ?? '',
      /No players match this filter with meaningful shifts/i,
    );

    // 6. Toggling showMinorProgressionShifts updates FilterResultsStatus
    fireEvent.click(within(dirGroup).getByRole('button', { name: 'All Players' }));
    fireEvent.click(screen.getByRole('button', { name: 'Include Minor Shifts (±1)' }));
    assert.match(filterStatus.textContent ?? '', /Showing 3 of 3 players with progression shifts/i);

    // 7. Changing baseline snapshot updates FilterResultsStatus changeKey & message
    const baselineSelect = screen.getByLabelText('Baseline snapshot');
    fireEvent.change(baselineSelect, { target: { value: '1' } });
    assert.match(filterStatus.textContent ?? '', /Showing 2 of 2 players with progression shifts/i);

    // 8. Read-only view (onSelectPlayer omitted) renders zero buttons for progression or managed intake cards
    view.rerender(<Controlled readOnly />);
    assert.equal(screen.queryByRole('button', { name: /Riser Active/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Academy Mid/i }), null);
    assert.ok(screen.getByText(/#1 Academy Mid/));
  });

  test('hands off keyboard focus to surviving toggles when Filter U18, Back to Managed Club, or Show All Positions unmount', () => {
    const baseSquad = [makePlayer({ uid: 95001, name: 'Core Mid', age: 24 })];
    const academyDef = makePlayer({
      uid: 95002,
      name: 'Academy Defender',
      age: 16,
      position: 'DC',
    });
    const latestSquad = [...baseSquad, academyDef];

    // Scenario A: Worldwide U18 available -> Filter U18 focuses Worldwide U18 toggle; Show All Positions (both scopes) focuses All toggle
    const baseSnap = buildProgressionSnapshot(
      '15 Feb 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-02-15T10:00:00Z',
      [makeTarget({ uid: 95100, name: 'Known U18', primaryPosition: 'MC' })],
    );
    const latestSnap = buildProgressionSnapshot(
      '18 Mar 2028',
      'KVV Zelzate',
      latestSquad,
      '2028-03-18T10:00:00Z',
      [
        makeTarget({ uid: 95100, name: 'Known U18', primaryPosition: 'MC' }),
        makeTarget({ uid: 95101, name: 'Worldwide Forward', primaryPosition: 'ST (C)' }),
      ],
    );
    const diffWithWorldwide = computeProgressionDiff(baseSnap, latestSnap);

    const view = render(
      <SquadProgressionView
        progressionArchive={[baseSnap, latestSnap]}
        progressionDiff={diffWithWorldwide}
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

    const posGroup = screen.getByRole('group', { name: 'Youth intake position filter' });
    const allPosToggle = within(posGroup).getByRole('button', { name: 'All' });
    const scopeGroup = screen.getByRole('group', { name: 'Youth intake radar scope' });
    const worldwideToggle = within(scopeGroup).getByRole('button', { name: /Worldwide U18/i });

    // Managed Club empty position filter -> Show All Positions restores focus to All toggle
    fireEvent.click(within(posGroup).getByRole('button', { name: 'GK' }));
    const managedResetBtn = screen.getByRole('button', { name: 'Show All Positions' });
    managedResetBtn.focus();
    fireEvent.click(managedResetBtn);
    assert.equal(document.activeElement, allPosToggle);

    // Filter U18 CTA -> switches to Worldwide U18 and moves focus to Worldwide U18 toggle
    const filterU18Btn = screen.getByRole('button', { name: 'Filter U18' });
    filterU18Btn.focus();
    fireEvent.click(filterU18Btn);
    assert.equal(worldwideToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(document.activeElement, worldwideToggle);

    // Worldwide U18 empty position filter -> Show All Positions restores focus to All toggle
    fireEvent.click(within(posGroup).getByRole('button', { name: 'GK' }));
    const worldwideResetBtn = screen.getByRole('button', { name: 'Show All Positions' });
    worldwideResetBtn.focus();
    fireEvent.click(worldwideResetBtn);
    assert.equal(document.activeElement, allPosToggle);

    // Scenario B: Legacy snapshots without worldwide index -> Back to Managed Club focuses Managed Club toggle
    const legacyBase = buildProgressionSnapshot(
      '01 Jan 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-01-01T10:00:00Z',
    );
    const legacyLatest = buildProgressionSnapshot(
      '01 Feb 2028',
      'KVV Zelzate',
      latestSquad,
      '2028-02-01T10:00:00Z',
    );
    const legacyDiff = computeProgressionDiff(legacyBase, legacyLatest);

    view.rerender(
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
        players={latestSquad}
      />,
    );

    const managedToggle = within(scopeGroup).getByRole('button', { name: /Managed Club/i });
    const backBtn = screen.getByRole('button', { name: /Back to Managed Club/i });
    backBtn.focus();
    fireEvent.click(backBtn);
    assert.equal(managedToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(document.activeElement, managedToggle);
  });

  test('R838: wraps Stalled U23 and youth intake StatusBadges and uses responsive auto-fit metric grids with min-w-0', () => {
    const stalledLoaneeBase = {
      ...makePlayer({
        uid: 98381,
        name: 'Aleksandar Petrovic-Kovacevic',
        position: 'DC',
        age: 20,
        ability: 2.5,
        potential: 4.5,
        minutes: 145,
        onLoan: true,
        attributes: {
          pace: 13,
          acceleration: 13,
          stamina: 13,
          jumpingReach: 13,
          determination: 13,
          passing: 12,
          finishing: 10,
          tackling: 13,
          firstTouch: 12,
          decisions: 12,
          workRate: 12,
          offTheBall: 12,
        },
      }),
      isLoanedOut: true,
    } as PlayerRecord;
    const stalledLoaneeLatest = {
      ...stalledLoaneeBase,
      attributes: {
        ...stalledLoaneeBase.attributes,
        pace: 11,
        acceleration: 11,
        stamina: 11,
        jumpingReach: 11,
        tackling: 11,
      },
    } as PlayerRecord;
    const managedArrival = makePlayer({
      uid: 98382,
      name: 'Bram Academy',
      position: 'DC',
      age: 16,
      ability: 2.0,
      potential: 4.5,
    });

    const worldwideTarget = {
      uid: 98383,
      name: 'Luka Wonderkid',
      age: 16,
      primaryPosition: 'DC',
      currentClub: 'Club Brugge',
      nationality: 'Belgium',
      marketValue: 300_000,
      isFreeAgent: false,
      contractExpiryMonths: 24,
      demandedWageEur: null,
      attributes: {},
      metaScore: 14.2,
      clubDnaFit: 66,
      determination: 15,
      physicalScore: 76,
    } as unknown as RecruitmentTarget;

    const baselineTarget = {
      uid: 98380,
      name: 'Existing Youth',
      age: 17,
      primaryPosition: 'MC',
      currentClub: 'Genk',
      nationality: 'Belgium',
      marketValue: 200_000,
      isFreeAgent: false,
      contractExpiryMonths: 24,
      demandedWageEur: null,
      attributes: {},
      metaScore: 12.0,
      clubDnaFit: 60,
      determination: 13,
      physicalScore: 68,
    } as unknown as RecruitmentTarget;

    const snap1 = buildProgressionSnapshot(
      '01 Aug 2027',
      'KVV Zelzate',
      [stalledLoaneeBase],
      '2027-08-01T10:00:00Z',
      [baselineTarget],
    );
    const snap2 = buildProgressionSnapshot(
      '01 Dec 2027',
      'KVV Zelzate',
      [stalledLoaneeLatest, managedArrival],
      '2027-12-01T10:00:00Z',
      [baselineTarget, worldwideTarget],
    );
    const diff = computeProgressionDiff(snap1, snap2, {
      players: [stalledLoaneeLatest, managedArrival],
    });

    render(
      <SquadProgressionView
        progressionArchive={[snap1, snap2]}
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
        players={[stalledLoaneeLatest, managedArrival]}
      />,
    );

    const stalledTable = screen.getByTestId('stalled-u23-table');
    const onLoanBadge = within(stalledTable).getByText('On Loan');
    assert.ok(onLoanBadge.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(onLoanBadge.className.split(/\s+/).includes('max-w-full'));

    const actionBadge = within(stalledTable).getByText('Recall / Review Loan');
    const actionTokens = actionBadge.className.split(/\s+/);
    assert.ok(actionTokens.includes('whitespace-normal'));
    assert.ok(actionTokens.includes('max-w-full'));
    assert.ok(actionTokens.includes('text-left'));

    const attrValue = within(stalledTable).getByText('-10');
    const metricCell = attrValue.parentElement;
    assert.ok(metricCell !== null);
    assert.ok(metricCell.className.split(/\s+/).includes('min-w-0'));
    assert.ok(metricCell.className.split(/\s+/).includes('break-words'));

    const metricGrid = metricCell.parentElement;
    assert.ok(metricGrid !== null);
    const gridTokens = metricGrid.className.split(/\s+/);
    assert.ok(gridTokens.includes('grid-cols-[repeat(auto-fit,minmax(min(100%,5rem),1fr))]'));
    assert.equal(gridTokens.includes('grid-cols-3'), false);

    // Managed Club Arrival card has min-w-0 and DNA Fit & Phys badges wrap cleanly
    const managedCard = screen.getByText(/Bram Academy/i).closest('article');
    assert.ok(managedCard !== null);
    assert.ok(managedCard.className.split(/\s+/).includes('min-w-0'));
    const managedDnaBadge = within(managedCard).getByText(/DNA Fit/i);
    assert.ok(managedDnaBadge.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(managedDnaBadge.className.split(/\s+/).includes('max-w-full'));
    const managedPhysBadge = within(managedCard).getByText(/Phys \d+\/100/i);
    assert.ok(managedPhysBadge.className.split(/\s+/).includes('whitespace-normal'));

    // Switch to Worldwide U18 scope -> card has min-w-0 and Meta/DNA Fit/Phys badges wrap
    const scopeGroup = screen.getByRole('group', { name: 'Youth intake radar scope' });
    fireEvent.click(within(scopeGroup).getByRole('button', { name: /Worldwide U18/i }));
    const worldwideCard = screen.getByTestId('worldwide-u18-card-98383');
    assert.ok(worldwideCard.className.split(/\s+/).includes('min-w-0'));
    const metaBadge = within(worldwideCard).getByText(/Meta/i);
    assert.ok(metaBadge.className.split(/\s+/).includes('whitespace-normal'));
    const worldwideDnaBadge = within(worldwideCard).getByText(/DNA Fit/i);
    assert.ok(worldwideDnaBadge.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(worldwideDnaBadge.className.split(/\s+/).includes('max-w-full'));
  });

  test('windows progression cards to 24 initially, expands via Show More / Show All with focus handoff, and resets on diff or filter changes', () => {
    const baseSquad: PlayerRecord[] = Array.from({ length: 60 }, (_, idx) =>
      makePlayer({
        uid: 80_001 + idx,
        name: `Progression Player ${idx + 1}`,
        position: 'MC',
        age: 22,
        attributes: {
          passing: 11,
          vision: 11,
          technique: 11,
          longThrows: 11,
        },
      }),
    );
    const latestSquad: PlayerRecord[] = baseSquad.slice(0, 56).map((player, idx) => ({
      ...player,
      attributes: {
        ...player.attributes,
        // Even indices rise (+2), odd indices fall (-2); last 6 have minor +1 non-key shift only
        ...(idx >= 50 ? { longThrows: 12 } : { passing: idx % 2 === 0 ? 13 : 9 }),
      },
    }));

    const formerPlayers = baseSquad.slice(56).map((player) => ({
      uid: player.uid as number,
      name: player.name,
      position: player.position,
      age: player.age,
      status: 'at_new_club' as const,
      currentClub: 'Gent',
      attributes: {
        passing: 13,
      },
    }));

    const baseSnap = buildProgressionSnapshot(
      '01 Jan 2028',
      'KVV Zelzate',
      baseSquad,
      '2028-01-01T10:00:00Z',
    );
    const latestSnap = buildProgressionSnapshot(
      '01 Mar 2028',
      'KVV Zelzate',
      latestSquad,
      '2028-03-01T10:00:00Z',
      undefined,
      undefined,
      null,
      formerPlayers,
    );
    const diffA = computeProgressionDiff(baseSnap, latestSnap);
    const diffB = computeProgressionDiff(baseSnap, latestSnap);
    assert.ok(diffA && diffB);
    assert.equal(diffA.playerSummaries.length, 56);

    const commits: Array<{ phase: string }> = [];
    const onRender = (_id: string, phase: 'mount' | 'update' | 'nested-update') => {
      commits.push({ phase });
    };
    const selected: PlayerRecord[] = [];

    const renderView = (
      overrides: Partial<React.ComponentProps<typeof SquadProgressionView>> = {},
    ) => (
      <Profiler id="squad-progression-cards" onRender={onRender}>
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
          onSelectPlayer={(p) => selected.push(p)}
          {...overrides}
        />
      </Profiler>
    );

    const view = render(renderView());

    // 50 meaningful-shift players initially capped to 24 cards
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 24);
    const pagination = screen.getByTestId('progression-cards-pagination');
    assert.match(pagination.textContent ?? '', /Showing 24 of 50 players/);
    assert.ok(within(pagination).getByRole('button', { name: 'Show 24 More' }));
    assert.ok(within(pagination).getByRole('button', { name: 'Show All (50)' }));

    // Show 24 More -> 48 cards and hands focus to newly revealed player #25
    activateAndAssertFocusPreserved(
      within(pagination).getByRole('button', { name: 'Show 24 More' }),
      {
        label: 'SquadProgressionView Show 24 More',
        expectTarget: (el) =>
          el.getAttribute('data-testid')?.startsWith('progression-player-card-') ||
          Boolean(el.closest('[data-testid^="progression-player-card-"]')),
        expectedDescription: 'first newly revealed progression card or header button',
      },
    );
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 48);
    assert.ok(screen.getByRole('button', { name: 'Show 2 More' }));
    assert.equal(screen.queryByRole('button', { name: /Show All \(/i }), null);

    // Final batch unmounts pagination bar and preserves focus on newly revealed player #49
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show 2 More' }), {
      label: 'SquadProgressionView final batch Show 2 More',
      expectTarget: (el) =>
        el.getAttribute('data-testid')?.startsWith('progression-player-card-') ||
        Boolean(el.closest('[data-testid^="progression-player-card-"]')),
      expectedDescription: 'first newly revealed progression card when pagination unmounts',
    });
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 50);
    assert.equal(screen.queryByTestId('progression-cards-pagination'), null);

    // Changing progressionDirection resets window to 24 immediately
    view.rerender(renderView({ progressionDirection: 'RISERS' }));
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 24);
    assert.ok(screen.getByRole('button', { name: 'Show 1 More' }));

    // Show All expands all 50 back under ALL and hands focus to newly revealed card
    view.rerender(renderView({ progressionDirection: 'ALL' }));
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 24);
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show All (50)' }), {
      label: 'SquadProgressionView Show All (50)',
      expectTarget: (el) =>
        el.getAttribute('data-testid')?.startsWith('progression-player-card-') ||
        Boolean(el.closest('[data-testid^="progression-player-card-"]')),
      expectedDescription: 'first newly revealed progression card on Show All',
    });
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 50);

    // Changing showMinorProgressionShifts resets window to 24 immediately
    view.rerender(renderView({ showMinorProgressionShifts: true }));
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 24);
    assert.ok(screen.getByRole('button', { name: 'Show All (56)' }));

    // Expand then toggle Include Departed -> resets to 24 immediately
    fireEvent.click(screen.getByRole('button', { name: 'Show All (56)' }));
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 56);
    fireEvent.click(screen.getByRole('button', { name: /Include Departed/i }));
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 24);

    // Expand then change progressionDiff prop -> resets to 24 in a single render
    fireEvent.click(screen.getByRole('button', { name: /Show All \(/i }));
    assert.ok(document.querySelectorAll('[data-testid^="progression-player-card-"]').length > 24);
    commits.length = 0;
    view.rerender(renderView({ progressionDiff: diffB, showMinorProgressionShifts: true }));
    assert.equal(commits.length, 1);
    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 24);
  });

  test('hides progression card pagination footer when filtered summaries fit within one page', () => {
    const baseSquad = [
      makePlayer({ uid: 81_001, name: 'Small Squad Player', attributes: { passing: 10 } }),
    ];
    const latestSquad = [
      makePlayer({ uid: 81_001, name: 'Small Squad Player', attributes: { passing: 13 } }),
    ];
    const baseSnap = buildProgressionSnapshot('01 Jan 2028', 'KVV Zelzate', baseSquad);
    const latestSnap = buildProgressionSnapshot('01 Mar 2028', 'KVV Zelzate', latestSquad);
    const diff = computeProgressionDiff(baseSnap, latestSnap);
    assert.ok(diff);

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

    assert.equal(document.querySelectorAll('[data-testid^="progression-player-card-"]').length, 1);
    assert.equal(screen.queryByTestId('progression-cards-pagination'), null);
  });
});
