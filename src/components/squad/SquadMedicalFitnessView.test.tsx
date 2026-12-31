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
import type { ActiveSuspensionRecord, UpcomingFixtureRecord } from '../../types/fmSave';
import type { DecodedActiveInjury } from '../../utils/squadMedicalFitness';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { SquadMedicalFitnessView } from './SquadMedicalFitnessView';

function makePlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 1,
    apps: '15',
    minutes: 1200,
    rating: 7.2,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.14,
    assists: 2,
    xA: 1.6,
    xAPer90: 0.12,
    drbPer90: 1.2,
    prPassesPer90: 4.5,
    hdrPct: 55,
    intPer90: 1.1,
    tckPct: 72,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    condition: 96,
    sharpness: 88,
    expires: '2029',
    nation: 'ENG',
    wagePw: 50_000,
    status: 'Starter',
    squadUnit: 'First Team',
    teamType: 0,
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      naturalFitness: 14,
      passing: 14,
      decisions: 14,
    },
    ...overrides,
  };
}

const FIXTURES: UpcomingFixtureRecord[] = [
  {
    dateIso: '2027-01-11',
    dateDmy: '11/01/2027',
    competition: 'Premier League',
    opponent: 'Everton',
    venue: 'A',
  },
  {
    dateIso: '2027-01-18',
    dateDmy: '18/01/2027',
    competition: 'Premier League',
    opponent: 'Brighton',
    venue: 'H',
  },
];

function readSummaryMetrics(): Record<string, string> {
  const list = document.querySelector('dl[aria-label="Squad medical summary"]');
  assert.ok(list, 'Expected Squad medical summary InlineMetricStrip <dl>');
  const result: Record<string, string> = {};
  for (const dt of list.querySelectorAll('dt')) {
    const label = (dt.textContent ?? '').trim();
    const dd = dt.nextElementSibling;
    result[label] = (dd?.textContent ?? '').trim();
  }
  return result;
}

describe('SquadMedicalFitnessView', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    harness.cleanup();
  });

  test('renders all five readiness sections, toggles scope ephemerally without localStorage writes, and wires row clicks to onSelectPlayer', () => {
    const saka = makePlayer({
      id: 'p-saka',
      uid: 101,
      name: 'Bukayo Saka',
      position: 'RW',
      status: 'Injured',
    });
    const rice = makePlayer({
      id: 'p-rice',
      uid: 102,
      name: 'Declan Rice',
      position: 'DM',
      status: 'Starter',
    });
    const tomiyasu = makePlayer({
      id: 'p-tomiyasu',
      uid: 103,
      name: 'Takehiro Tomiyasu',
      position: 'RB',
      status: 'Starter',
      scoutBadges: ['Injury-Prone'],
      attributes: { stamina: 9, naturalFitness: 8 },
    });
    const odegaard = makePlayer({
      id: 'p-odegaard',
      uid: 104,
      name: 'Martin Odegaard',
      position: 'CM',
      status: 'Starter',
      condition: 82,
      sharpness: 90,
    });
    const trossard = makePlayer({
      id: 'p-trossard',
      uid: 105,
      name: 'Leandro Trossard',
      position: 'LW',
      status: 'Rotation',
      condition: 94,
      sharpness: 54,
    });
    const youthReserve = makePlayer({
      id: 'p-u21',
      uid: 106,
      name: 'Myles Lewis-Skelly',
      position: 'LB',
      status: 'Youth',
      squadUnit: 'U21',
      teamType: 10,
      condition: 74,
      sharpness: 50,
    });

    const activeInjuries: DecodedActiveInjury[] = [
      {
        playerUid: 101,
        playerName: 'Bukayo Saka',
        typeName: 'Hamstring Strain',
        date: '05/01/2027',
        expectedReturn: '2027-01-18',
        severity: 'Moderate',
        cause: 'Match',
        kind: 'injury',
      },
    ];
    const activeSuspensions: ActiveSuspensionRecord[] = [
      {
        playerUid: 102,
        playerName: 'Declan Rice',
        matchesRemaining: 1,
        competitionName: 'Premier League',
        scope: 'league',
        reason: 'Yellow Card Accumulation',
      },
    ];

    const selected: PlayerRecord[] = [];
    const beforeStorageCount = window.localStorage.length;

    render(
      <SquadMedicalFitnessView
        players={[saka, rice, tomiyasu, odegaard, trossard, youthReserve]}
        activeInjuries={activeInjuries}
        activeSuspensions={activeSuspensions}
        upcomingFixtures={FIXTURES}
        onSelectPlayer={(player) => selected.push(player)}
      />,
    );

    // Summary strip reflects First Team scope by default
    assert.deepEqual(readSummaryMetrics(), {
      Injured: '1',
      Banned: '1',
      'Load Risk': '1',
      'Low Condition': '1',
      'Low Sharpness': '1',
    });

    // All 5 section headings present
    assert.ok(screen.getByRole('heading', { name: 'Active Injuries & Return Timeline' }));
    assert.ok(screen.getByRole('heading', { name: 'Active Suspensions' }));
    assert.ok(screen.getByRole('heading', { name: 'Injury-Prone Starters' }));
    assert.ok(screen.getByRole('heading', { name: 'Low Condition (< 90%)' }));
    assert.ok(screen.getByRole('heading', { name: 'Low Match Sharpness (< 70%)' }));

    // Injury return fixture chip & suspension badge
    assert.ok(screen.getByText('vs Brighton (H)'));
    assert.ok(screen.getByText('Banned (1m)'));

    // Youth player hidden in First Team scope
    assert.equal(screen.queryByText('Myles Lewis-Skelly'), null);

    // Switch to Full Pool via ToggleButton
    const fullPoolBtn = screen.getByRole('button', { name: 'Full Pool' });
    assert.equal(fullPoolBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(fullPoolBtn);
    assert.equal(fullPoolBtn.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(readSummaryMetrics(), {
      Injured: '1',
      Banned: '1',
      'Load Risk': '1',
      'Low Condition': '2',
      'Low Sharpness': '2',
    });
    assert.ok(screen.getAllByText('Myles Lewis-Skelly').length >= 1);

    // Zero new localStorage keys written
    assert.equal(window.localStorage.length, beforeStorageCount);

    // Clicking player rows across sections invokes onSelectPlayer
    fireEvent.click(screen.getByText('Bukayo Saka').closest('button')!);
    fireEvent.click(screen.getByText('Declan Rice').closest('button')!);
    fireEvent.click(screen.getByText('Takehiro Tomiyasu').closest('button')!);
    fireEvent.click(screen.getByText('Martin Odegaard').closest('button')!);
    fireEvent.click(screen.getByText('Leandro Trossard').closest('button')!);

    assert.deepEqual(
      selected.map((p) => p.id),
      ['p-saka', 'p-rice', 'p-tomiyasu', 'p-odegaard', 'p-trossard'],
    );
  });

  test('renders clean empty states when squad is fully fit and handles missing optional props', () => {
    const healthy = makePlayer({
      id: 'p-healthy',
      uid: 201,
      name: 'William Saliba',
      position: 'CB',
      condition: 98,
      sharpness: 92,
    });

    render(<SquadMedicalFitnessView players={[healthy]} />);

    assert.ok(screen.getByText('No active injuries in this scope.'));
    assert.ok(screen.getByText('No active suspensions in this scope.'));
    assert.ok(screen.getByText('No starters or rotation players flagged for injury load risk.'));
    assert.ok(screen.getByText('No available players below 90% condition.'));
    assert.ok(screen.getByText('No available players below 70% match sharpness.'));
  });

  test('renders major/minor/null injury severities, cup/continental/all-comps suspension scopes, and read-only rows when onSelectPlayer is omitted', () => {
    const p1 = makePlayer({
      id: 'p-1',
      uid: 301,
      name: 'Gabriel Magalhaes',
      position: 'CB',
      status: 'Injured',
    });
    const p2 = makePlayer({
      id: 'p-2',
      uid: 302,
      name: 'Jurrien Timber',
      position: 'RB',
      status: 'Injured',
    });
    const p3 = makePlayer({
      id: 'p-3',
      uid: 303,
      name: 'Kai Havertz',
      position: 'ST',
      status: 'Injured',
    });
    const p4 = makePlayer({
      id: 'p-4',
      uid: 304,
      name: 'Ben White',
      position: 'RB',
      status: 'Starter',
    });
    const p5 = makePlayer({
      id: 'p-5',
      uid: 305,
      name: 'David Raya',
      position: 'GK',
      status: 'Starter',
    });
    const p6 = makePlayer({
      id: 'p-6',
      uid: 306,
      name: 'Mikel Merino',
      position: 'CM',
      status: 'Starter',
    });

    const injuries: DecodedActiveInjury[] = [
      {
        playerUid: 301,
        playerName: 'Gabriel Magalhaes',
        typeName: 'ACL Tear',
        date: '01/01/2027',
        expectedReturn: '2027-02-15',
        severity: 'Major',
        cause: 'Training',
        kind: 'injury',
      },
      {
        playerUid: 302,
        playerName: 'Jurrien Timber',
        typeName: 'Dead Leg',
        date: '08/01/2027',
        expectedReturn: null,
        severity: 'Minor',
        cause: null,
        kind: 'injury',
      },
      {
        playerUid: 303,
        playerName: 'Kai Havertz',
        typeName: 'Knock',
        date: '09/01/2027',
        expectedReturn: null,
        severity: null,
        cause: null,
        kind: 'injury',
      },
    ];

    const suspensions: ActiveSuspensionRecord[] = [
      {
        playerUid: 304,
        playerName: 'Ben White',
        matchesRemaining: 2,
        competitionName: 'FA Cup',
        scope: 'cup',
        reason: 'Straight Red Card',
      },
      {
        playerUid: 305,
        playerName: 'David Raya',
        matchesRemaining: 3,
        competitionName: 'Champions League',
        scope: 'continental',
        reason: '',
      },
      {
        playerUid: 306,
        playerName: 'Mikel Merino',
        matchesRemaining: 4,
        competitionName: 'All Competitions',
        scope: 'all',
        reason: '',
      },
    ];

    render(
      <SquadMedicalFitnessView
        players={[p1, p2, p3, p4, p5, p6]}
        activeInjuries={injuries}
        activeSuspensions={suspensions}
        upcomingFixtures={FIXTURES}
      />,
    );

    assert.ok(screen.getByText('Major'));
    assert.ok(screen.getByText('Minor'));
    assert.ok(screen.getByText('Cup'));
    assert.ok(screen.getByText('Continental'));
    assert.ok(screen.getByText('All Comps'));
    assert.ok(screen.getByText('2 matches remaining'));
    assert.ok(screen.getByText('3 matches remaining'));
    // Rows render as read-only divs when onSelectPlayer is omitted
    assert.equal(screen.getByText('Gabriel Magalhaes').closest('button'), null);
    assert.equal(screen.getByText('Ben White').closest('button'), null);
  });

  test('renders no partial-save notice on full save with decoded fitness values', () => {
    const healthy = makePlayer({
      id: 'p-full',
      uid: 401,
      name: 'William Saliba',
      position: 'CB',
      condition: 97,
      sharpness: 91,
    });

    render(
      <SquadMedicalFitnessView players={[healthy]} isFastSync={false} importCoverage="full_save" />,
    );

    assert.equal(screen.queryByTestId('squad-medical-partial-save-notice'), null);
    assert.deepEqual(readSummaryMetrics(), {
      Injured: '0',
      Banned: '0',
      'Load Risk': '0',
      'Low Condition': '0',
      'Low Sharpness': '0',
    });
    assert.ok(screen.getByText('No active injuries in this scope.'));
    assert.ok(screen.getByText('No active suspensions in this scope.'));
    assert.ok(screen.getByText('No available players below 90% condition.'));
    assert.ok(screen.getByText('No available players below 70% match sharpness.'));
  });

  test('renders inline PartialSaveNotice on Fast Sync, triggers onRequestFullSync with squad_medical telemetry, and updates Active Injuries empty state', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_squad_medical_test_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    let fullSyncClicks = 0;
    const healthy = makePlayer({
      id: 'p-fast',
      uid: 402,
      name: 'Declan Rice',
      position: 'DM',
      condition: 95,
      sharpness: 86,
    });

    render(
      <SquadMedicalFitnessView
        players={[healthy]}
        isFastSync={true}
        importCoverage="full_save"
        onRequestFullSync={() => {
          fullSyncClicks += 1;
        }}
      />,
    );

    const notice = screen.getByTestId('squad-medical-partial-save-notice');
    assert.ok(notice);
    assert.ok(screen.getByText('Fast Sync skips global injuries'));
    assert.ok(
      screen.getByText(
        'No active injuries shown in Fast Sync. Fast Sync skips the global injury list, so run a Full Sync for complete injury coverage.',
      ),
    );
    assert.ok(screen.getByText('No active suspensions in this scope.'));

    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncClicks, 1);
    assert.deepEqual(posthogCalls, [
      {
        event: 'full_sync_cta_clicked',
        properties: { app_version: '1.0.0', source: 'squad_medical' },
      },
    ]);
  });

  test('renders inline PartialSaveNotice on Squad View import, keeps Injury-Prone Starters visible, and shows unavailable copy for missing fields', () => {
    let importClicks = 0;
    const injuryProneStarter = makePlayer({
      id: 'p-sv-1',
      uid: 403,
      name: 'Takehiro Tomiyasu',
      position: 'RB',
      status: 'Starter',
      condition: undefined,
      sharpness: undefined,
      scoutBadges: ['Injury-Prone'],
      attributes: { stamina: 9, naturalFitness: 8 },
    });

    render(
      <SquadMedicalFitnessView
        players={[injuryProneStarter]}
        importCoverage="squad_view"
        onRequestImport={() => {
          importClicks += 1;
        }}
      />,
    );

    assert.ok(screen.getByTestId('squad-medical-partial-save-notice'));
    assert.ok(screen.getByText('Partial medical coverage from Squad View import'));
    assert.deepEqual(readSummaryMetrics(), {
      Injured: '0',
      Banned: '0',
      'Load Risk': '1',
      'Low Condition': 'Unavailable',
      'Low Sharpness': 'Unavailable',
    });

    // Injury-Prone Starters remains visible
    assert.ok(screen.getByText('Takehiro Tomiyasu'));
    assert.equal(screen.getAllByText('Injury-Prone').length >= 1, true);

    // Unavailable empty states for injuries, suspensions, condition, and sharpness
    assert.ok(
      screen.getByText(
        'Squad View imports do not include active injury lists. Import a full .fm save to see injuries and return timelines.',
      ),
    );
    assert.ok(
      screen.getByText(
        'Squad View imports do not include active suspension lists. Import a full .fm save to see bans and competitions.',
      ),
    );
    assert.ok(
      screen.getByText(
        'Condition data is not included in Squad View imports. Import a full .fm save to monitor player condition.',
      ),
    );
    assert.ok(
      screen.getByText(
        'Match sharpness data is not included in Squad View imports. Import a full .fm save to monitor match sharpness.',
      ),
    );
    assert.equal(screen.getAllByText('Unavailable').length, 4);

    fireEvent.click(screen.getByRole('button', { name: 'Import Full Save' }));
    assert.equal(importClicks, 1);
  });

  test('shows unavailable summary labels and card copy on a full save lacking decoded condition or sharpness values', () => {
    const missingBoth = makePlayer({
      id: 'p-missing-both',
      uid: 404,
      name: 'David Raya',
      position: 'GK',
      condition: 0,
      sharpness: undefined,
    });

    const { rerender } = render(
      <SquadMedicalFitnessView
        players={[missingBoth]}
        isFastSync={false}
        importCoverage="full_save"
      />,
    );

    assert.equal(screen.queryByTestId('squad-medical-partial-save-notice'), null);
    assert.deepEqual(readSummaryMetrics(), {
      Injured: '0',
      Banned: '0',
      'Load Risk': '0',
      'Low Condition': 'Unavailable',
      'Low Sharpness': 'Unavailable',
    });
    assert.ok(screen.getByText('Condition data is unavailable in the current save.'));
    assert.ok(screen.getByText('Match sharpness data is unavailable in the current save.'));
    assert.equal(screen.queryByText('No available players below 90% condition.'), null);
    assert.equal(screen.queryByText('No available players below 70% match sharpness.'), null);

    // Partial fitness coverage: condition decoded, sharpness missing
    const conditionOnly = makePlayer({
      id: 'p-cond-only',
      uid: 405,
      name: 'Martin Odegaard',
      position: 'CM',
      condition: 94,
      sharpness: 0,
    });
    rerender(
      <SquadMedicalFitnessView
        players={[conditionOnly]}
        isFastSync={false}
        importCoverage="full_save"
      />,
    );

    assert.deepEqual(readSummaryMetrics(), {
      Injured: '0',
      Banned: '0',
      'Load Risk': '0',
      'Low Condition': '0',
      'Low Sharpness': 'Unavailable',
    });
    assert.ok(screen.getByText('No available players below 90% condition.'));
    assert.ok(screen.getByText('Match sharpness data is unavailable in the current save.'));
  });

  test('applies mobile reflow wrapping, omits -mx-2 on player buttons, and defaults StatusBadge to wrapping', () => {
    const injured = makePlayer({
      id: 'p-reflow-1',
      uid: 501,
      name: 'Pierre-Emerick Aubameyang',
      position: 'AM (RL) / ST (C)',
      status: 'Injured',
    });
    const banned = makePlayer({
      id: 'p-reflow-2',
      uid: 502,
      name: 'Bruno Guimaraes Rodriguez',
      position: 'DM / M (C)',
      status: 'Starter',
    });
    const loadRisk = makePlayer({
      id: 'p-reflow-3',
      uid: 503,
      name: 'Gabriel dos Santos Magalhaes',
      position: 'D (RLC) / DM',
      status: 'Starter',
      scoutBadges: ['Injury-Prone'],
      attributes: { stamina: 9, naturalFitness: 8 },
    });
    const lowCond = makePlayer({
      id: 'p-reflow-4',
      uid: 504,
      name: 'Alexander-Arnold Trent',
      position: 'D/WB (R) / DM',
      status: 'Starter',
      condition: 74,
      sharpness: 88,
    });
    const lowSharp = makePlayer({
      id: 'p-reflow-5',
      uid: 505,
      name: 'Konstantinos Mavropanos',
      position: 'GK / DC / DM',
      status: 'Rotation',
      condition: 94,
      sharpness: 52,
    });

    const longFixtures: UpcomingFixtureRecord[] = [
      {
        dateIso: '2027-01-18',
        dateDmy: '18/01/2027',
        competition: 'Champions League',
        opponent: 'Borussia Monchengladbach',
        venue: 'A',
      },
    ];

    render(
      <SquadMedicalFitnessView
        players={[injured, banned, loadRisk, lowCond, lowSharp]}
        activeInjuries={[
          {
            playerUid: 501,
            playerName: 'Pierre-Emerick Aubameyang',
            typeName: 'Torn Knee Ligaments',
            date: '05/01/2027',
            expectedReturn: '2027-01-18',
            severity: 'Major',
            cause: 'Training collision',
            kind: 'injury',
          },
        ]}
        activeSuspensions={[
          {
            playerUid: 502,
            playerName: 'Bruno Guimaraes Rodriguez',
            matchesRemaining: 2,
            competitionName: 'Premier League',
            scope: 'league',
            reason: 'Straight red card',
          },
        ]}
        upcomingFixtures={longFixtures}
        onSelectPlayer={() => {}}
      />,
    );

    // All 5 card headers wrap cleanly
    const headings = [
      'Active Injuries & Return Timeline',
      'Active Suspensions',
      'Injury-Prone Starters',
      'Low Condition (< 90%)',
      'Low Match Sharpness (< 70%)',
    ];
    for (const headingName of headings) {
      const heading = screen.getByRole('heading', { name: headingName });
      const headerRow = heading.closest('section')?.firstElementChild;
      assert.ok(headerRow, `expected header row for ${headingName}`);
      assert.match(headerRow.className, /\bflex-wrap\b/);
    }

    // All 5 interactive player buttons omit -mx-2 and preserve w-full px-2 min-h-[44px]
    const playerNames = [
      'Pierre-Emerick Aubameyang',
      'Bruno Guimaraes Rodriguez',
      'Gabriel dos Santos Magalhaes',
      'Alexander-Arnold Trent',
      'Konstantinos Mavropanos',
    ];
    for (const name of playerNames) {
      const nameEl = screen.getByText(name);
      assert.match(nameEl.className, /\bbreak-words\b/);
      assert.doesNotMatch(nameEl.className, /\btruncate\b/);

      const btn = nameEl.closest('button');
      assert.ok(btn, `expected interactive button for ${name}`);
      assert.doesNotMatch(btn.className, /-mx-2/);
      assert.match(btn.className, /\bw-full\b/);
      assert.match(btn.className, /\bpx-2\b/);
      assert.equal(btn.classList.contains('min-h-[44px]'), true);
    }

    // Active Suspensions and Injury-Prone Starters stack on mobile
    const suspensionBtn = screen.getByText('Bruno Guimaraes Rodriguez').closest('button')!;
    assert.match(suspensionBtn.className, /\bflex-col\b/);
    assert.match(suspensionBtn.className, /\bsm:flex-row\b/);

    const injuryProneBtn = screen.getByText('Gabriel dos Santos Magalhaes').closest('button')!;
    assert.match(injuryProneBtn.className, /\bflex-col\b/);
    assert.match(injuryProneBtn.className, /\bsm:flex-row\b/);

    // Low Match Sharpness row wraps cleanly
    const lowSharpBtn = screen.getByText('Konstantinos Mavropanos').closest('button')!;
    assert.match(lowSharpBtn.className, /\bflex-wrap\b/);

    // Return-fixture pill allows wrapping instead of whitespace-nowrap
    const returnPill = screen.getByText('vs Borussia Monchengladbach (A)');
    assert.doesNotMatch(returnPill.className, /\bwhitespace-nowrap\b/);
    assert.match(returnPill.className, /\bwhitespace-normal\b/);
    assert.match(returnPill.className, /\bbreak-words\b/);
    assert.match(returnPill.parentElement?.className || '', /\bmin-w-0\b/);
    assert.match(returnPill.parentElement?.className || '', /\bsm:shrink-0\b/);

    // Summary InlineMetricStrip uses rem-scaled auto-fit mobile grid while keeping sm:grid-cols-5
    const summaryStrip = document.querySelector('dl[aria-label="Squad medical summary"]');
    assert.ok(summaryStrip, 'expected Squad medical summary strip');
    assert.equal(
      summaryStrip.classList.contains('grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))]'),
      true,
    );
    assert.equal(summaryStrip.classList.contains('sm:grid-cols-5'), true);
    assert.equal(summaryStrip.classList.contains('grid-cols-2'), false);

    // StatusBadge instances (including Low Condition position badge) default to wrapping
    const badgeTexts = ['Major', 'Banned (2m)', 'Injury-Prone', 'D/WB (R) / DM', '52%'];
    for (const label of badgeTexts) {
      const badges = screen.getAllByText(label);
      const statusBadge = badges.find((el: HTMLElement) => el.className.includes('inline-flex'));
      assert.ok(statusBadge, `expected StatusBadge for ${label}`);
      assert.match(statusBadge.className, /\bwhitespace-normal\b/);
      assert.doesNotMatch(statusBadge.className, /\bwhitespace-nowrap\b/);
    }
  });

  test('WCAG 2.2 SC 4.1.3: mounts quiet-on-mount FilterResultsStatus, announces scope toggles including identical counts, and keeps controls outside role="status"', () => {
    const firstTeamPlayer = makePlayer({
      id: 'p-ft-1',
      uid: 401,
      name: 'Declan Rice',
      position: 'DM',
      condition: 80,
      sharpness: 92,
    });
    const youthPlayer = makePlayer({
      id: 'p-u21-1',
      uid: 402,
      name: 'Ethan Nwaneri',
      position: 'AM',
      status: 'Youth',
      squadUnit: 'U21',
      teamType: 10,
      condition: 75,
      sharpness: 60,
    });

    const beforeStorageCount = window.localStorage.length;
    const { rerender } = render(
      <SquadMedicalFitnessView players={[firstTeamPlayer, youthPlayer]} />,
    );

    const liveStatus = screen.getByTestId('squad-medical-scope-status');
    assert.equal(liveStatus.getAttribute('role'), 'status');
    assert.equal(liveStatus.getAttribute('aria-live'), 'polite');
    assert.equal(liveStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(liveStatus.textContent, '');

    // Visible summary strip remains free of live-region attributes to prevent duplicate announcements
    const visibleSummary = document.querySelector('dl[aria-label="Squad medical summary"]');
    assert.ok(visibleSummary);
    assert.equal(visibleSummary.getAttribute('role'), null);
    assert.equal(visibleSummary.getAttribute('aria-live'), null);
    assert.deepEqual(readSummaryMetrics(), {
      Injured: '0',
      Banned: '0',
      'Load Risk': '0',
      'Low Condition': '1',
      'Low Sharpness': '0',
    });

    // Interactive scope toggle buttons sit outside role="status"
    const firstTeamBtn = screen.getByRole('button', { name: 'First Team' });
    const fullPoolBtn = screen.getByRole('button', { name: 'Full Pool' });
    assert.equal(liveStatus.contains(firstTeamBtn), false);
    assert.equal(liveStatus.contains(fullPoolBtn), false);
    assert.equal(firstTeamBtn.closest('[role="status"]') === null, true);
    assert.equal(fullPoolBtn.closest('[role="status"]') === null, true);

    // Toggling to Full Pool announces updated scope and counts
    fireEvent.click(fullPoolBtn);
    assert.equal(
      liveStatus.textContent,
      'Full Pool: 0 Injured · 0 Banned · 0 Load Risk · 2 Low Condition · 1 Low Sharpness',
    );

    // Toggling back to First Team announces updated scope and counts
    fireEvent.click(firstTeamBtn);
    assert.equal(
      liveStatus.textContent,
      'First Team: 0 Injured · 0 Banned · 0 Load Risk · 1 Low Condition · 0 Low Sharpness',
    );

    // Identical counts across First Team and Full Pool still trigger scope announcements
    const healthyFirstTeam = makePlayer({
      id: 'p-healthy-ft',
      uid: 403,
      name: 'William Saliba',
      position: 'CB',
      condition: 98,
      sharpness: 95,
    });
    rerender(<SquadMedicalFitnessView players={[healthyFirstTeam]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Full Pool' }));
    assert.equal(
      liveStatus.textContent,
      'Full Pool: 0 Injured · 0 Banned · 0 Load Risk · 0 Low Condition · 0 Low Sharpness',
    );
    fireEvent.click(screen.getByRole('button', { name: 'First Team' }));
    assert.equal(
      liveStatus.textContent,
      'First Team: 0 Injured · 0 Banned · 0 Load Risk · 0 Low Condition · 0 Low Sharpness',
    );

    assert.equal(window.localStorage.length, beforeStorageCount);
  });

  test('R940: emits full_sync_cta_clicked on Squad View notice, squad_medical_scope_changed on scope switches (skipping no-ops), and squad_medical_player_selected across all 5 cards without PII', async () => {
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    const callOrder: string[] = [];
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r940_squad_medical_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              callOrder.push(`telemetry:${event}`);
              captured.push({ event, properties });
            },
          }),
        },
      );

      // 1. Squad View PartialSaveNotice CTA + partial-save scope toggle
      let importClicks = 0;
      const squadViewRender = render(
        <SquadMedicalFitnessView
          players={[makePlayer({ id: 'p-sv', uid: 501, name: 'Ben White', position: 'RB' })]}
          importCoverage="squad_view"
          onRequestImport={() => {
            importClicks += 1;
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Import Full Save' }));
      assert.equal(importClicks, 1);

      // No-op click on already-active First Team emits nothing
      fireEvent.click(screen.getByRole('button', { name: 'First Team' }));
      // Switching to Full Pool emits is_partial_save: true
      fireEvent.click(screen.getByRole('button', { name: 'Full Pool' }));
      // No-op click on already-active Full Pool emits nothing
      fireEvent.click(screen.getByRole('button', { name: 'Full Pool' }));

      assert.deepEqual(captured, [
        {
          event: 'full_sync_cta_clicked',
          properties: {
            app_version: '1.0.0',
            source: 'squad_medical',
          },
        },
        {
          event: 'squad_medical_scope_changed',
          properties: {
            app_version: '1.0.0',
            scope: 'full_pool',
            is_partial_save: true,
          },
        },
      ]);
      squadViewRender.unmount();

      // 2. Full-save scope switches & all 5 player drilldown cards
      captured.length = 0;
      callOrder.length = 0;

      const saka = makePlayer({
        id: 'p-saka',
        uid: 601,
        name: 'Bukayo Saka',
        position: 'RW',
        status: 'Injured',
      });
      const rice = makePlayer({
        id: 'p-rice',
        uid: 602,
        name: 'Declan Rice',
        position: 'DM',
        status: 'Starter',
      });
      const tomiyasu = makePlayer({
        id: 'p-tomiyasu',
        uid: 603,
        name: 'Takehiro Tomiyasu',
        position: 'RB',
        status: 'Starter',
        scoutBadges: ['Injury-Prone'],
        attributes: { stamina: 9, naturalFitness: 8 },
      });
      const odegaard = makePlayer({
        id: 'p-odegaard',
        uid: 604,
        name: 'Martin Odegaard',
        position: 'CM',
        status: 'Starter',
        condition: 82,
        sharpness: 90,
      });
      const trossard = makePlayer({
        id: 'p-trossard',
        uid: 605,
        name: 'Leandro Trossard',
        position: 'LW',
        status: 'Rotation',
        condition: 94,
        sharpness: 54,
      });

      const activeInjuries: DecodedActiveInjury[] = [
        {
          playerUid: 601,
          playerName: 'Bukayo Saka',
          typeName: 'Hamstring Strain',
          date: '05/01/2027',
          expectedReturn: '2027-01-18',
          severity: 'Moderate',
          cause: 'Match',
          kind: 'injury',
        },
      ];
      const activeSuspensions: ActiveSuspensionRecord[] = [
        {
          playerUid: 602,
          playerName: 'Declan Rice',
          matchesRemaining: 1,
          competitionName: 'Premier League',
          scope: 'league',
          reason: 'Yellow Card Accumulation',
        },
      ];

      render(
        <SquadMedicalFitnessView
          players={[saka, rice, tomiyasu, odegaard, trossard]}
          activeInjuries={activeInjuries}
          activeSuspensions={activeSuspensions}
          upcomingFixtures={FIXTURES}
          onSelectPlayer={(player) => {
            callOrder.push(`select:${player.id}`);
          }}
        />,
      );

      // Click all 5 cards in first_team scope
      fireEvent.click(screen.getByText('Bukayo Saka').closest('button')!);
      fireEvent.click(screen.getByText('Declan Rice').closest('button')!);
      fireEvent.click(screen.getByText('Takehiro Tomiyasu').closest('button')!);
      fireEvent.click(screen.getByText('Martin Odegaard').closest('button')!);
      fireEvent.click(screen.getByText('Leandro Trossard').closest('button')!);

      // Switch to full_pool (is_partial_save: false) then click one card to verify updated scope
      fireEvent.click(screen.getByRole('button', { name: 'Full Pool' }));
      fireEvent.click(screen.getByText('Bukayo Saka').closest('button')!);
      // Switch back to first_team
      fireEvent.click(screen.getByRole('button', { name: 'First Team' }));

      assert.deepEqual(callOrder, [
        'telemetry:squad_medical_player_selected',
        'select:p-saka',
        'telemetry:squad_medical_player_selected',
        'select:p-rice',
        'telemetry:squad_medical_player_selected',
        'select:p-tomiyasu',
        'telemetry:squad_medical_player_selected',
        'select:p-odegaard',
        'telemetry:squad_medical_player_selected',
        'select:p-trossard',
        'telemetry:squad_medical_scope_changed',
        'telemetry:squad_medical_player_selected',
        'select:p-saka',
        'telemetry:squad_medical_scope_changed',
      ]);

      assert.deepEqual(captured, [
        {
          event: 'squad_medical_player_selected',
          properties: { app_version: '1.0.0', card: 'active_injuries', scope: 'first_team' },
        },
        {
          event: 'squad_medical_player_selected',
          properties: { app_version: '1.0.0', card: 'active_suspensions', scope: 'first_team' },
        },
        {
          event: 'squad_medical_player_selected',
          properties: { app_version: '1.0.0', card: 'injury_prone_starters', scope: 'first_team' },
        },
        {
          event: 'squad_medical_player_selected',
          properties: { app_version: '1.0.0', card: 'low_condition', scope: 'first_team' },
        },
        {
          event: 'squad_medical_player_selected',
          properties: { app_version: '1.0.0', card: 'low_sharpness', scope: 'first_team' },
        },
        {
          event: 'squad_medical_scope_changed',
          properties: { app_version: '1.0.0', scope: 'full_pool', is_partial_save: false },
        },
        {
          event: 'squad_medical_player_selected',
          properties: { app_version: '1.0.0', card: 'active_injuries', scope: 'full_pool' },
        },
        {
          event: 'squad_medical_scope_changed',
          properties: { app_version: '1.0.0', scope: 'first_team', is_partial_save: false },
        },
      ]);

      const serialized = JSON.stringify(captured);
      assert.equal(serialized.includes('Bukayo'), false);
      assert.equal(serialized.includes('Hamstring'), false);
      assert.equal(serialized.includes('Premier League'), false);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
