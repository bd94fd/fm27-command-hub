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
  waitFor,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import { CurrencyProvider } from '../context/CurrencyContext';
import type { PlayerRecord } from '../types/fm27';
import type {
  CompetitionRegistrationRules,
  DivisionBenchmarks,
  LeagueTableRow,
  RecruitmentTarget,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { LeagueReportPanel } from './LeagueReportPanel';
import { ClubBaselineStrip } from './shell/ClubBaselineStrip';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../utils/usageSignals';

function makePlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 1,
    apps: '12',
    minutes: 1080,
    rating: 7.1,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.15,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.12,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 55,
    intPer90: 1.2,
    tckPct: 72,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2028',
    nation: 'ENG',
    wagePw: 15_000,
    status: 'Starter',
    squadUnit: 'First Team',
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      reflexes: 15,
      handling: 14,
      decisions: 14,
      tackling: 15,
      jumpingReach: 14,
      pace: 13,
      passing: 15,
      stamina: 15,
      finishing: 15,
      acceleration: 14,
    },
    ...overrides,
  };
}

function make16ClubRows(): LeagueTableRow[] {
  const names = [
    'Albion Rovers',
    'Kingsport United',
    'FC Northbridge',
    'Harbor City',
    'Westvale Athletic',
    'St. Jude Wanderers',
    'Redbridge Town',
    'Oakfield FC',
    'Castleton Borough',
    'Brampton County',
    'Easton Villa',
    'Moorland Rangers',
    'Southport Albion',
    'Blackwood Athletic',
    'Thornton United',
    'Millbrook FC',
  ];
  return names.map((clubName, idx) => {
    const pos = idx + 1;
    const pts = Math.max(6, 30 - idx * 2);
    const gf = Math.max(8, 26 - idx);
    const ga = 10 + idx;
    return {
      position: pos,
      clubUid: 100 + pos,
      clubName,
      played: 12,
      won: Math.max(1, 9 - Math.floor(idx / 2)),
      drawn: 2,
      lost: Math.min(9, 1 + Math.floor(idx / 2)),
      goalsFor: gf,
      goalsAgainst: ga,
      goalDifference: gf - ga,
      points: pts,
      form: ['W', 'W', 'D', 'L', 'W'],
    };
  });
}

const SAMPLE_BENCHMARKS: DivisionBenchmarks = {
  competitionName: 'Premier Division',
  scope: 'division',
  clubCount: 16,
  byPositionGroup: {
    GK: {
      sampleSize: 42,
      medianWeeklyWage: 14_200,
      medianAttributes: { reflexes: 13.8, handling: 13.5, decisions: 13.0 },
    },
    DEF: {
      sampleSize: 138,
      medianWeeklyWage: 16_000,
      medianAttributes: { tackling: 13.9, jumpingReach: 13.6, pace: 13.8 },
    },
    MID: {
      sampleSize: 156,
      medianWeeklyWage: 18_500,
      medianAttributes: { passing: 13.7, stamina: 14.1, decisions: 13.4 },
    },
    FWD: {
      sampleSize: 94,
      medianWeeklyWage: 20_500,
      medianAttributes: { finishing: 13.6, pace: 14.2, acceleration: 14.0 },
    },
  },
};

const SAMPLE_RULES: CompetitionRegistrationRules = {
  competitionName: 'Premier Division',
  maxSquadSize: 25,
  minHomegrownClub: 4,
  minHomegrownNation: 8,
  maxForeignPlayers: null,
  u21Exempt: true,
  matchdaySubsLimit: 5,
  promotionPlaces: 2,
  playoffPlaces: 4,
  relegationPlaces: 3,
};

describe('R374 LeagueReportPanel & ClubBaselineStrip integration', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders 16-club sortable standings, splits, zones, highlights, and benchmark toggle', () => {
    const rows = make16ClubRows();
    const leagueStanding: DecodedFmSavePayload['leagueStanding'] = {
      competitionName: 'Premier Division',
      position: 3,
      totalTeams: 16,
      played: 12,
      won: 8,
      drawn: 1,
      lost: 3,
      goalsFor: 23,
      goalsAgainst: 12,
      goalDiff: 11,
      points: 25,
      homeSplit: {
        played: 6,
        won: 5,
        drawn: 1,
        lost: 0,
        goalsFor: 14,
        goalsAgainst: 4,
        points: 16,
      },
      awaySplit: { played: 6, won: 3, drawn: 0, lost: 3, goalsFor: 9, goalsAgainst: 8, points: 9 },
      nextOpponentStanding: {
        clubName: 'Westvale Athletic',
        position: 5,
        points: 22,
        played: 12,
        goalDiff: 7,
      },
      top5: [],
      rows,
    };

    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk1',
        name: 'First GK',
        position: 'GK',
        wagePw: 22_000,
        attributes: { reflexes: 16, handling: 15, decisions: 14 },
      }),
      makePlayer({
        id: 'gk2',
        name: 'Backup GK',
        position: 'GK',
        status: 'Rotation',
        wagePw: 11_000,
        attributes: { reflexes: 12, handling: 12, decisions: 12 },
      }),
      makePlayer({
        id: 'def1',
        name: 'Lead CB',
        position: 'DC',
        wagePw: 19_000,
        attributes: { tackling: 15, jumpingReach: 15, pace: 13 },
      }),
      makePlayer({
        id: 'mid1',
        name: 'Lead CM',
        position: 'MC',
        wagePw: 21_400,
        attributes: { passing: 15, stamina: 15, decisions: 14 },
      }),
      makePlayer({
        id: 'fwd1',
        name: 'Lead ST',
        position: 'ST',
        wagePw: 24_000,
        attributes: { finishing: 15, pace: 14, acceleration: 14 },
      }),
    ];

    const analystPrompts: string[] = [];

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          clubUid={103}
          players={players}
          leagueStanding={leagueStanding}
          divisionBenchmarks={SAMPLE_BENCHMARKS}
          upcomingFixtures={[
            {
              dateIso: '2026-11-21',
              dateDmy: '21/11/2026',
              competition: 'Premier Division',
              opponent: 'Westvale Athletic',
              venue: 'H',
            },
          ]}
          competitionRules={SAMPLE_RULES}
          startingXiIds={['gk1', 'def1', 'mid1', 'fwd1']}
          onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        />
      </CurrencyProvider>,
    );

    // Table heading, splits, and zone legend (R688: compact heading + subtitle)
    assert.ok(screen.getByRole('heading', { name: 'Premier Division' }));
    assert.ok(screen.getByText('16 Teams'));
    assert.ok(screen.getByRole('heading', { name: 'Squad Benchmarks' }));
    assert.ok(screen.getByText('Home Split'));
    assert.ok(screen.getByText('Away Split'));
    assert.ok(screen.getByText('Promotion (1–2)'));
    assert.ok(screen.getByText('Playoffs (3–6)'));
    assert.ok(screen.getByText('Relegation (14–16)'));

    // All 16 clubs rendered
    const tableRows = screen.getAllByRole('row');
    assert.equal(tableRows.length, 17); // 1 header + 16 club rows
    assert.ok(screen.getByText('FC Northbridge'));
    assert.ok(screen.getByText('Next Opponent'));

    // R953: full-width desktop layout on Standings with 2-column Squad Benchmarks below
    const standingsSection = screen.getByRole('region', { name: 'League standings' });
    assert.ok(standingsSection.className.includes('lg:col-span-12'));
    const benchmarksSection = screen.getByRole('region', {
      name: 'Squad versus division benchmarks',
    });
    assert.ok(benchmarksSection.parentElement?.className.includes('lg:col-span-12'));

    // R748: Squad Benchmarks position-group headers and attribute rows wrap safely without fixed w-11 clipping
    const benchmarkCards = Array.from(
      benchmarksSection.querySelectorAll('[data-surface="elevated"]'),
    ) as Element[];
    assert.ok(benchmarkCards.length > 0, 'Expected at least one Squad Benchmarks position card');
    for (const card of benchmarkCards) {
      const headerLeft = card.querySelector('.border-b > div:first-child');
      assert.ok(headerLeft, 'Expected position-group header container');
      assert.ok(headerLeft.className.includes('flex-wrap'));
      assert.ok(headerLeft.className.includes('min-w-0'));
    }
    const fixedDeltaSpans = benchmarksSection.querySelectorAll('.w-11');
    assert.equal(fixedDeltaSpans.length, 0, 'Squad Benchmarks deltas should not use fixed w-11');
    const flexDeltaSpans = benchmarksSection.querySelectorAll('[class*="min-w-[2.75rem]"]');
    assert.ok(
      flexDeltaSpans.length > 0,
      'Expected min-w-[2.75rem] on Squad Benchmarks delta spans',
    );

    const viewModeGroup = screen.getByRole('group', { name: 'Standings table view mode' });
    assert.ok(viewModeGroup);
    assert.equal(
      screen.getByRole('button', { name: 'Standings' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(screen.queryByRole('button', { name: 'Rep' }), null);
    assert.equal(screen.queryByRole('button', { name: 'Value' }), null);
    assert.equal(screen.queryByRole('button', { name: 'Wages' }), null);
    assert.equal(screen.queryByRole('button', { name: 'Avg Age' }), null);

    // Default Standings mode shows 11 sortable headers + Form
    const standingsSortLabels = [
      'Pos',
      'Club',
      'GP',
      'W',
      'D',
      'L',
      'GF',
      'GA',
      'GD',
      'Pts',
      'PPG',
    ];
    for (const label of standingsSortLabels) {
      const sortBtn = screen.getByRole('button', { name: label });
      const tokens = sortBtn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'), `Sort button "${label}" missing min-h-[44px]`);
      assert.ok(tokens.includes('min-w-[44px]'), `Sort button "${label}" missing min-w-[44px]`);
      assert.ok(
        tokens.includes('desktop-shell:min-h-[24px]'),
        `Sort button "${label}" missing desktop-shell:min-h-[24px]`,
      );
      assert.ok(
        tokens.includes('desktop-shell:min-w-[24px]'),
        `Sort button "${label}" missing desktop-shell:min-w-[24px]`,
      );
      if (label !== 'Pos' && label !== 'Club') {
        assert.ok(tokens.includes('justify-end'), `Sort button "${label}" missing justify-end`);
        assert.ok(tokens.includes('ml-auto'), `Sort button "${label}" missing ml-auto`);
      }
    }

    // Switching to Finances shows Pos, Club, Pts, Rep, Value, Wages, Avg Age, Form
    fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
    assert.equal(
      screen.getByRole('button', { name: 'Finances' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(screen.queryByRole('button', { name: 'GP' }), null);
    assert.ok(screen.getByRole('button', { name: 'Pts' }));
    for (const label of ['Rep', 'Value', 'Wages', 'Avg Age']) {
      const sortBtn = screen.getByRole('button', { name: label });
      const tokens = sortBtn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'), `Sort button "${label}" missing min-h-[44px]`);
      assert.ok(tokens.includes('justify-end'), `Sort button "${label}" missing justify-end`);
      assert.ok(tokens.includes('ml-auto'), `Sort button "${label}" missing ml-auto`);
    }

    // Switching to All shows all 16 columns and pins Pos + Club on the left
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    assert.equal(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed'), 'true');
    assert.equal(screen.getAllByRole('columnheader').length, 16);
    const posHeader = screen.getByRole('columnheader', { name: 'Pos' });
    const clubHeader = screen.getByRole('columnheader', { name: 'Club' });
    assert.ok(posHeader.className.includes('sticky'));
    assert.ok(posHeader.className.includes('left-0'));
    assert.ok(clubHeader.className.includes('sticky'));
    assert.ok(clubHeader.className.includes('left-16'));

    // Return to Standings view and sort by Club descending
    fireEvent.click(screen.getByRole('button', { name: 'Standings' }));
    const clubSortBtn = screen.getByRole('button', { name: 'Club' });
    fireEvent.click(clubSortBtn); // asc
    fireEvent.click(clubSortBtn); // desc
    const sortedBodyRows = screen.getAllByRole('row').slice(1);
    assert.match(sortedBodyRows[0].textContent ?? '', /Westvale Athletic/);

    // Squad comparison scope group wraps cleanly on narrow viewports
    const scopeGroup = screen.getByRole('group', { name: 'Squad comparison scope' });
    const scopeGroupTokens = scopeGroup.className.split(/\s+/);
    assert.ok(scopeGroupTokens.includes('flex-wrap'));
    assert.ok(scopeGroupTokens.includes('max-w-full'));
    for (const label of ['First Team', 'Starting XI']) {
      const btnTokens = screen.getByRole('button', { name: label }).className.split(/\s+/);
      assert.ok(btnTokens.includes('min-h-[44px]'));
      assert.ok(btnTokens.includes('desktop-shell:min-h-[36px]'));
      assert.ok(btnTokens.includes('desktop-shell:whitespace-nowrap'));
      assert.ok(!btnTokens.includes('whitespace-nowrap'));
    }

    // First Team vs Starting XI toggle updates GK Reflexes average (14.0 -> 16.0)
    assert.equal(screen.queryByText('16.0'), null);
    assert.ok(screen.getAllByText('14.0').length >= 1);
    const xiButton = screen.getByRole('button', { name: 'Starting XI' });
    fireEvent.click(xiButton);
    assert.equal(xiButton.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByText('16.0'));

    // Ask Analyst handoff
    fireEvent.click(screen.getByRole('button', { name: 'Ask Analyst' }));
    assert.equal(analystPrompts.length, 1);
    assert.match(analystPrompts[0], /FC Northbridge/);
    assert.match(analystPrompts[0], /Starting XI/);

    // Plain player sample wording (no "(n=...)" statistical jargon)
    assert.ok(screen.getByText('(1 vs 42 players)'));
    assert.equal(screen.queryByText(/\(n=/), null);
  });

  test('falls back to top5 when rows is absent and renders graceful empty states when null', () => {
    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={{
            competitionName: 'Premier Division',
            position: 3,
            totalTeams: 16,
            played: 12,
            won: 8,
            drawn: 1,
            lost: 3,
            goalsFor: 23,
            goalsAgainst: 12,
            goalDiff: 11,
            points: 25,
            nextOpponentStanding: null,
            top5: [
              { pos: 1, club: 'Albion Rovers', played: 12, pts: 29, gd: 16 },
              { pos: 3, club: 'FC Northbridge', played: 12, pts: 25, gd: 11 },
            ],
          }}
          divisionBenchmarks={null}
        />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText(/Showing top-5 standings snapshot/));
    assert.ok(screen.getByText('Albion Rovers'));
    assert.ok(screen.getByText('Division benchmarks unavailable'));

    rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
        />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('No domestic standings loaded'));
    assert.ok(screen.getByText('Division benchmarks unavailable'));
    assert.ok(screen.getByText(/require an imported \.fm save/i));
    assert.equal(screen.queryByText(/decoded \.fm save/i), null);
  });

  test('R457: disables scope toggle when benchmarks are null and guards Ask Analyst based on standings/benchmark context', () => {
    const analystPrompts: string[] = [];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
          onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        />
      </CurrencyProvider>,
    );

    const firstTeamBtn = screen.getByRole('button', { name: 'First Team' }) as HTMLButtonElement;
    const startingXiBtn = screen.getByRole('button', { name: 'Starting XI' }) as HTMLButtonElement;
    const askAnalystBtn = screen.getByRole('button', { name: 'Ask Analyst' }) as HTMLButtonElement;

    assert.equal(firstTeamBtn.disabled, true);
    assert.equal(startingXiBtn.disabled, true);
    assert.equal(askAnalystBtn.disabled, true);
    assert.ok(firstTeamBtn.title.length > 0);
    assert.ok(startingXiBtn.title.length > 0);
    assert.ok(askAnalystBtn.title.length > 0);

    fireEvent.click(askAnalystBtn);
    assert.equal(analystPrompts.length, 0);

    // R688: When top-5 standings exist without benchmarks, scope toggle AND Ask Analyst stay disabled with secondary styling
    rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={{
            competitionName: 'Premier Division',
            position: 3,
            totalTeams: 16,
            played: 12,
            won: 8,
            drawn: 1,
            lost: 3,
            goalsFor: 23,
            goalsAgainst: 12,
            goalDiff: 11,
            points: 25,
            nextOpponentStanding: null,
            top5: [
              { pos: 1, club: 'Albion Rovers', played: 12, pts: 29, gd: 16 },
              { pos: 3, club: 'FC Northbridge', played: 12, pts: 25, gd: 11 },
            ],
          }}
          divisionBenchmarks={null}
          onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        />
      </CurrencyProvider>,
    );

    assert.equal(
      (screen.getByRole('button', { name: 'First Team' }) as HTMLButtonElement).disabled,
      true,
    );
    assert.equal(
      (screen.getByRole('button', { name: 'Starting XI' }) as HTMLButtonElement).disabled,
      true,
    );
    const disabledAskBtn = screen.getByRole('button', { name: 'Ask Analyst' }) as HTMLButtonElement;
    assert.equal(disabledAskBtn.disabled, true);
    assert.doesNotMatch(disabledAskBtn.className, /bg-emerald-/);
    fireEvent.click(disabledAskBtn);
    assert.equal(analystPrompts.length, 0);
  });

  test('R437: renders Import and Try Sample Club CTAs in both empty cards and omits Sample Club when undefined', () => {
    let importCalls = 0;
    let sampleCalls = 0;

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
          onRequestImport={() => {
            importCalls += 1;
          }}
          onTrySampleClub={() => {
            sampleCalls += 1;
          }}
        />
      </CurrencyProvider>,
    );

    const importButtons = screen.getAllByRole('button', { name: 'Import .fm Save' });
    const sampleButtons = screen.getAllByRole('button', { name: 'Try Sample Club' });
    assert.equal(importButtons.length, 2);
    assert.equal(sampleButtons.length, 2);

    fireEvent.click(importButtons[0]);
    fireEvent.click(importButtons[1]);
    assert.equal(importCalls, 2);

    fireEvent.click(sampleButtons[0]);
    fireEvent.click(sampleButtons[1]);
    assert.equal(sampleCalls, 2);

    // Loading state disables Try Sample Club buttons
    rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
          onRequestImport={() => {
            importCalls += 1;
          }}
          onTrySampleClub={() => {
            sampleCalls += 1;
          }}
          isLoadingSampleClub
        />
      </CurrencyProvider>,
    );
    const loadingButtons = screen.getAllByRole('button', { name: 'Loading…' });
    assert.equal(loadingButtons.length, 2);
    for (const btn of loadingButtons) {
      assert.equal((btn as HTMLButtonElement).disabled, true);
      assert.equal(btn.getAttribute('aria-busy'), 'true');
    }

    // Demo Mode: omitting onTrySampleClub hides Try Sample Club while preserving Import
    rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
          onRequestImport={() => {
            importCalls += 1;
          }}
        />
      </CurrencyProvider>,
    );
    assert.equal(screen.getAllByRole('button', { name: 'Import .fm Save' }).length, 2);
    assert.equal(screen.queryByRole('button', { name: /Try Sample Club|Loading…/ }), null);
  });

  test('ClubBaselineStrip league summary button triggers onOpenLeagueReport', () => {
    let opened = 0;
    render(
      <CurrencyProvider currencySymbol="£">
        <ClubBaselineStrip
          activeTab="sync"
          hubPanel="analyst"
          clubName="FC Northbridge"
          hydrated={null}
          hasSave
          saveDate="14 Nov 2026"
          nextFixture="vs Westvale Athletic (H)"
          wageSpend="£180K/wk"
          summary={{
            played: 12,
            wins: 8,
            draws: 1,
            losses: 3,
            points: 25,
            totalXgFor: 20.1,
            totalXgAgainst: 11.4,
            xgMatchesCount: 12,
            xgDiff: 8.7,
            avgPossession: 56.4,
          }}
          leagueStandingSub="#3 of 16 · 25 Pts"
          hasManualMatches={false}
          onOpenLeagueReport={() => {
            opened += 1;
          }}
        />
      </CurrencyProvider>,
    );

    const leagueButton = screen.getByRole('button', { name: /League:/ });
    fireEvent.click(leagueButton);
    assert.equal(opened, 1);
  });

  test('R463: renders non-color zone badges, accessible zone labels, Your Club badge, and 24px minimum sort header targets', () => {
    const rows = make16ClubRows();
    const leagueStanding: DecodedFmSavePayload['leagueStanding'] = {
      competitionName: 'Premier Division',
      position: 3,
      totalTeams: 16,
      played: 12,
      won: 8,
      drawn: 1,
      lost: 3,
      goalsFor: 23,
      goalsAgainst: 12,
      goalDiff: 11,
      points: 25,
      nextOpponentStanding: {
        clubName: 'Westvale Athletic',
        position: 5,
        points: 22,
        played: 12,
        goalDiff: 7,
      },
      top5: [],
      rows,
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          clubUid={103}
          players={[]}
          leagueStanding={leagueStanding}
          divisionBenchmarks={null}
          competitionRules={SAMPLE_RULES}
        />
      </CurrencyProvider>,
    );

    // Zone legend shows matching P, PO, R badges alongside range text
    const promoLegend = screen.getByText('Promotion (1–2)').parentElement;
    const playoffLegend = screen.getByText('Playoffs (3–6)').parentElement;
    const relegLegend = screen.getByText('Relegation (14–16)').parentElement;
    assert.equal(promoLegend?.querySelector('[aria-hidden="true"]')?.textContent, 'P');
    assert.equal(playoffLegend?.querySelector('[aria-hidden="true"]')?.textContent, 'PO');
    assert.equal(relegLegend?.querySelector('[aria-hidden="true"]')?.textContent, 'R');

    const bodyRows = screen.getAllByRole('row').slice(1);
    assert.equal(bodyRows.length, 16);

    // Promotion rows (pos 1-2): visible aria-hidden P badge + sr-only Promotion label
    for (const row of bodyRows.slice(0, 2)) {
      const posCell = row.querySelector('td');
      assert.equal(posCell?.querySelector('[aria-hidden="true"]')?.textContent, 'P');
      assert.equal(posCell?.querySelector('.sr-only')?.textContent, 'Promotion');
    }

    // Playoff rows (pos 3-6): visible aria-hidden PO badge + sr-only Playoffs label
    for (const row of bodyRows.slice(2, 6)) {
      const posCell = row.querySelector('td');
      assert.equal(posCell?.querySelector('[aria-hidden="true"]')?.textContent, 'PO');
      assert.equal(posCell?.querySelector('.sr-only')?.textContent, 'Playoffs');
    }

    // Mid-table "none" rows (pos 7-13): no zone badge and no sr-only zone label
    for (const row of bodyRows.slice(6, 13)) {
      const posCell = row.querySelector('td');
      assert.equal(posCell?.querySelector('[aria-hidden="true"]'), null);
      assert.equal(posCell?.querySelector('.sr-only'), null);
    }

    // Relegation rows (pos 14-16): visible aria-hidden R badge + sr-only Relegation label
    for (const row of bodyRows.slice(13, 16)) {
      const posCell = row.querySelector('td');
      assert.equal(posCell?.querySelector('[aria-hidden="true"]')?.textContent, 'R');
      assert.equal(posCell?.querySelector('.sr-only')?.textContent, 'Relegation');
    }

    // Managed club row renders "Your Club" badge; non-managed rows do not
    assert.equal(screen.getAllByText('Your Club').length, 1);
    assert.match(bodyRows[2].textContent ?? '', /FC Northbridge.*Your Club/);
    assert.doesNotMatch(bodyRows[0].textContent ?? '', /Your Club/);

    // All 11 sortable header buttons enforce 24x24px minimum target size classes
    const expectedSortLabels = ['Pos', 'Club', 'GP', 'W', 'D', 'L', 'GF', 'GA', 'GD', 'Pts', 'PPG'];
    for (const label of expectedSortLabels) {
      const btn = screen.getByRole('button', { name: label });
      assert.ok(
        btn.className.includes('min-h-[24px]'),
        `Sort button "${label}" missing min-h-[24px]`,
      );
      assert.ok(
        btn.className.includes('min-w-[24px]'),
        `Sort button "${label}" missing min-w-[24px]`,
      );
    }

    // Existing sort behavior still works after target-size expansion
    fireEvent.click(screen.getByRole('button', { name: 'Pts' }));
    const ptsSortedRows = screen.getAllByRole('row').slice(1);
    assert.match(ptsSortedRows[0].textContent ?? '', /Albion Rovers/);
    fireEvent.click(screen.getByRole('button', { name: 'Pts' }));
    const ptsAscRows = screen.getAllByRole('row').slice(1);
    assert.match(ptsAscRows[0].textContent ?? '', /Southport Albion/);
  });

  test('R524: renders rival financial columns, Agreed Incoming Deals strip, and opens RivalSquadDrawer on club click', async () => {
    const rows = make16ClubRows().slice(0, 4);
    const leagueStanding: DecodedFmSavePayload['leagueStanding'] = {
      competitionName: 'Premier Division',
      position: 3,
      totalTeams: 4,
      played: 12,
      won: 8,
      drawn: 1,
      lost: 3,
      goalsFor: 23,
      goalsAgainst: 12,
      goalDiff: 11,
      points: 25,
      nextOpponentStanding: null,
      top5: [],
      rows,
    };

    const benchmarksWithClubs: DivisionBenchmarks = {
      ...SAMPLE_BENCHMARKS,
      clubSummaries: [
        {
          clubUid: 101,
          clubName: 'Albion Rovers',
          reputation: 7400,
          squadValue: 22_000_000,
          weeklyWageBill: 180_000,
          avgAge: 25.4,
          playerCount: 24,
          roster: [
            {
              uid: 1001,
              name: 'Callum Ward',
              position: 'ST',
              positionGroup: 'FWD',
              age: 24,
              wagePw: 18_000,
              contractEnd: '2029-06-30',
              marketValue: 3_500_000,
              abilityStars: 4.0,
              keyAttributes: [
                { key: 'finishing', label: 'Finishing', value: 16 },
                { key: 'pace', label: 'Pace', value: 15 },
              ],
            },
            {
              uid: 1002,
              name: 'Samir Haddad',
              position: 'DC',
              positionGroup: 'DEF',
              age: 27,
              wagePw: 14_000,
              contractEnd: '2028-06-30',
              marketValue: 2_100_000,
              abilityStars: 3.5,
              keyAttributes: [{ key: 'tackling', label: 'Tackling', value: 15 }],
            },
          ],
        },
        {
          clubUid: 102,
          clubName: 'Kingsport United',
          reputation: 6800,
          squadValue: 14_000_000,
          weeklyWageBill: 110_000,
          avgAge: 23.1,
          playerCount: 22,
          roster: [],
        },
      ],
    };

    const analystPrompts: string[] = [];
    let raidOpens = 0;

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          clubUid={103}
          players={[makePlayer({ id: 'p1', name: 'Lead CM', position: 'MC', wagePw: 12_000 })]}
          leagueStanding={leagueStanding}
          divisionBenchmarks={benchmarksWithClubs}
          competitionRules={SAMPLE_RULES}
          agreedDeals={[
            {
              playerUid: 501,
              playerName: 'Jonas Lindholm',
              position: 'ST',
              age: 22,
              fromClub: 'Aarhus GF',
              dealType: 'transfer',
              transferDate: '2028-07-01',
              weeklyWage: 4_500,
              transferFee: 850_000,
            },
          ]}
          wagePayrollWeekly={90_000}
          wageBudgetWeekly={100_000}
          saveDate="2028-04-15"
          relegatedClubsCount={2}
          onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
          onOpenRelegatedRaids={() => {
            raidOpens += 1;
          }}
        />
      </CurrencyProvider>,
    );

    // Future Incoming Contracts (unconfirmed) strip renders
    assert.ok(screen.getByText(/Future Incoming Contracts \(unconfirmed\):/));
    assert.ok(screen.getByText(/1 player/));
    assert.ok(screen.getByText(/Projected Wage Room/));

    // Switch to Finances mode to verify financial columns render and sort
    fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
    assert.ok(screen.getByRole('button', { name: 'Rep' }));
    assert.ok(screen.getByRole('button', { name: 'Value' }));
    assert.ok(screen.getByRole('button', { name: 'Wages' }));
    assert.ok(screen.getByRole('button', { name: 'Avg Age' }));

    fireEvent.click(screen.getByRole('button', { name: 'Rep' }));
    assert.match(screen.getAllByRole('row')[1].textContent ?? '', /Albion Rovers/);

    // Click Albion Rovers to open lazy-loaded slide-over RivalSquadDrawer dialog
    const rivalDrilldownBtn = screen.getByRole('button', {
      name: /Inspect Albion Rovers rival squad/,
    });
    const rivalDrilldownTokens = rivalDrilldownBtn.className.split(/\s+/);
    assert.ok(rivalDrilldownTokens.includes('min-h-[44px]'));
    assert.ok(rivalDrilldownTokens.includes('desktop-shell:min-h-[36px]'));

    const stripRaidBtn = screen.getByRole('button', { name: 'Relegated Club Raids (2)' });
    const stripRaidTokens = stripRaidBtn.className.split(/\s+/);
    assert.ok(stripRaidTokens.includes('min-h-[44px]'));
    assert.ok(stripRaidTokens.includes('desktop-shell:min-h-[36px]'));

    rivalDrilldownBtn.focus();
    fireEvent.click(rivalDrilldownBtn);

    const dialog = await screen.findByRole('dialog', { name: /Albion Rovers · Rival Squad/ });
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.ok(dialog.className.includes('sm:w-[760px]'));
    assert.ok(dialog.className.includes('lg:w-[820px]'));
    assert.ok(dialog.className.includes('sm:max-w-[92vw]'));

    // R678: Pinned top bar holds only the club heading and 44px close button; secondary controls and footer scroll with roster
    const pinnedHeader = dialog.querySelector(
      '[data-testid="rival-squad-drawer-header"]',
    ) as HTMLElement | null;
    assert.ok(pinnedHeader, 'Expected pinned rival-squad-drawer-header');
    assert.ok(pinnedHeader.className.includes('short-viewport:py-1'));
    assert.equal(
      pinnedHeader.querySelectorAll('button').length,
      1,
      'Pinned top bar must contain only the close button',
    );
    const scrollBody = dialog.querySelector(
      '[data-scrollable-sheet-body="true"]',
    ) as HTMLElement | null;
    assert.ok(scrollBody, 'Expected data-scrollable-sheet-body scroll container');
    assert.ok(scrollBody.className.includes('min-h-0'));
    assert.ok(scrollBody.className.includes('overflow-y-auto'));
    assert.equal(
      scrollBody.contains(
        screen.getByRole('group', { name: 'Filter rival squad by position group' }),
      ),
      true,
      'Position filters must live inside the scrollable body',
    );
    assert.equal(
      scrollBody.contains(screen.getByRole('textbox')),
      true,
      'Search input must live inside the scrollable body',
    );
    assert.ok(screen.getByText('Callum Ward'));
    assert.ok(screen.getByText('Samir Haddad'));
    assert.ok(screen.getByText(/Finishing 16/));

    // R596: Escape closes RivalSquadDrawer and restores focus to the triggering club button
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: /Albion Rovers · Rival Squad/ }), null);
    assert.equal(document.activeElement, rivalDrilldownBtn);

    // Re-open and verify backdrop click dismisses drawer
    fireEvent.click(rivalDrilldownBtn);
    const reopenedDialog = await screen.findByRole('dialog', {
      name: /Albion Rovers · Rival Squad/,
    });
    const backdrop = reopenedDialog.parentElement?.querySelector('[aria-hidden="true"]') as
      HTMLElement | null | undefined;
    assert.ok(backdrop, 'Expected backdrop element behind slide-over dialog');
    fireEvent.click(backdrop);
    assert.equal(screen.queryByRole('dialog', { name: /Albion Rovers · Rival Squad/ }), null);

    // Re-open for filter, search, secondary CTA, and close button checks
    fireEvent.click(rivalDrilldownBtn);
    const activeDialog = await screen.findByRole('dialog', {
      name: /Albion Rovers · Rival Squad/,
    });

    // R532: RivalSquadDrawer position filter group wraps and uses 44x44px mobile touch targets
    const posFilterGroup = screen.getByRole('group', {
      name: 'Filter rival squad by position group',
    });
    const posGroupTokens = posFilterGroup.className.split(/\s+/);
    assert.ok(posGroupTokens.includes('flex-wrap'));
    assert.ok(posGroupTokens.includes('max-w-full'));
    for (const pos of ['ALL', 'GK', 'DEF', 'MID', 'FWD']) {
      const posBtnTokens = screen.getByRole('button', { name: pos }).className.split(/\s+/);
      assert.ok(
        posBtnTokens.includes('min-h-[44px]'),
        `Position button "${pos}" missing 44px min-h`,
      );
      assert.ok(
        posBtnTokens.includes('min-w-[44px]'),
        `Position button "${pos}" missing 44px min-w`,
      );
      assert.ok(
        posBtnTokens.includes('desktop-shell:min-h-[36px]'),
        `Position button "${pos}" missing desktop-shell:min-h-[36px]`,
      );
      assert.ok(
        posBtnTokens.includes('desktop-shell:min-w-[36px]'),
        `Position button "${pos}" missing desktop-shell:min-w-[36px]`,
      );
    }

    // Filter by DEF hides Callum Ward and keeps Samir Haddad
    fireEvent.click(screen.getByRole('button', { name: 'DEF' }));
    assert.equal(screen.queryByText('Callum Ward'), null);
    assert.ok(screen.getByText('Samir Haddad'));

    // Search filter works and uses 44px mobile touch target
    fireEvent.click(screen.getByRole('button', { name: 'ALL' }));
    const searchInput = screen.getByRole('textbox');
    const searchTokens = searchInput.className.split(/\s+/);
    assert.ok(searchTokens.includes('min-h-[44px]'));
    assert.ok(searchTokens.includes('desktop-shell:min-h-[36px]'));
    fireEvent.change(searchInput, { target: { value: 'Callum' } });
    assert.ok(screen.getByText('Callum Ward'));
    assert.equal(screen.queryByText('Samir Haddad'), null);

    // R596: Ask Analyst button inside drawer uses secondary styling (not solid emerald PrimaryButton)
    const drawerAskBtn = (
      Array.from(activeDialog.querySelectorAll('button')) as HTMLElement[]
    ).find((btn) => /Ask Analyst/.test(btn.textContent ?? ''));
    assert.ok(drawerAskBtn, 'Expected Ask Analyst button inside rival drawer');
    assert.ok(
      !drawerAskBtn.className.includes('bg-emerald-'),
      'Drawer Ask Analyst button should use secondary styling, not solid emerald',
    );
    fireEvent.click(drawerAskBtn);
    assert.equal(analystPrompts.length, 1);
    assert.match(analystPrompts[0], /Albion Rovers/);

    // Tab key inside dialog is handled by trapTabKey without throwing
    fireEvent.keyDown(activeDialog, { key: 'Tab' });

    // Relegated Club Raids link fires callback and uses 44px mobile touch target
    const raidLinks = screen.getAllByRole('button', { name: /Relegated Club Raids/ });
    assert.equal(raidLinks.length, 2);
    for (const raidLink of raidLinks) {
      const raidTokens = raidLink.className.split(/\s+/);
      assert.ok(raidTokens.includes('min-h-[44px]'));
      assert.ok(raidTokens.includes('desktop-shell:min-h-[36px]'));
    }
    // Clicking the standings header button keeps callback working
    fireEvent.click(raidLinks[0]);
    assert.equal(raidOpens, 1);
    // Clicking the drawer footer button fires callback and closes the drawer cleanly
    fireEvent.click(raidLinks[1]);
    assert.equal(raidOpens, 2);
    assert.equal(screen.queryByRole('dialog', { name: /Albion Rovers · Rival Squad/ }), null);
  });

  test('R672: emits league_report_view_changed on real view mode changes and league_rival_drawer_opened only when opening RivalSquadDrawer', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r671_league_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const rows = make16ClubRows();
      const leagueStanding: DecodedFmSavePayload['leagueStanding'] = {
        competitionName: 'Premier Division',
        position: 3,
        totalTeams: 16,
        played: 12,
        won: 8,
        drawn: 1,
        lost: 3,
        goalsFor: 23,
        goalsAgainst: 12,
        goalDiff: 11,
        points: 25,
        nextOpponentStanding: {
          clubName: 'Westvale Athletic',
          position: 5,
          points: 22,
          played: 12,
          goalDiff: 7,
        },
        top5: [],
        rows,
      };

      const benchmarksWithRivals: DivisionBenchmarks = {
        ...SAMPLE_BENCHMARKS,
        clubSummaries: [
          {
            clubUid: 101,
            clubName: 'Albion Rovers',
            reputation: 7400,
            squadValue: 22_000_000,
            weeklyWageBill: 180_000,
            avgAge: 25.4,
            playerCount: 24,
            roster: [
              {
                uid: 9001,
                name: 'Rival Striker',
                position: 'ST',
                positionGroup: 'FWD',
                age: 25,
                wagePw: 20_000,
                contractEnd: '2029-06-30',
                marketValue: 5_000_000,
                abilityStars: 3.5,
                keyAttributes: [{ key: 'finishing', label: 'Finishing', value: 15 }],
              },
            ],
          },
          {
            clubUid: 105,
            clubName: 'Westvale Athletic',
            reputation: 7100,
            squadValue: 18_000_000,
            weeklyWageBill: 150_000,
            avgAge: 26.1,
            playerCount: 23,
            roster: [
              {
                uid: 9002,
                name: 'Next Opp Midfielder',
                position: 'MC',
                positionGroup: 'MID',
                age: 26,
                wagePw: 18_000,
                contractEnd: '2029-06-30',
                marketValue: 4_000_000,
                abilityStars: 3.5,
                keyAttributes: [{ key: 'passing', label: 'Passing', value: 15 }],
              },
            ],
          },
        ],
      };

      render(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="FC Northbridge"
            clubUid={103}
            players={[makePlayer({ id: 'gk1', name: 'First GK', position: 'GK' })]}
            leagueStanding={leagueStanding}
            divisionBenchmarks={benchmarksWithRivals}
            competitionRules={SAMPLE_RULES}
          />
        </CurrencyProvider>,
      );

      // Initial mount emits nothing
      assert.equal(captured.length, 0);

      // Clicking already-active Standings view mode is a no-op
      fireEvent.click(screen.getByRole('button', { name: 'Standings' }));
      assert.equal(captured.length, 0);

      // Switching to Finances and Projections emits once per transition
      fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
      fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
      fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
      fireEvent.click(screen.getByRole('button', { name: 'Standings' }));

      // Open non-next-opponent rival drawer, then click again to close (should not emit on close)
      const albionBtn = screen.getByRole('button', { name: /Inspect Albion Rovers rival squad/i });
      fireEvent.click(albionBtn);
      fireEvent.click(albionBtn);

      // Open next-opponent rival drawer
      const westvaleBtn = screen.getByRole('button', {
        name: /Inspect Westvale Athletic rival squad/i,
      });
      fireEvent.click(westvaleBtn);

      assert.deepEqual(captured, [
        {
          event: 'league_report_view_changed',
          properties: { app_version: '1.0.0', view_mode: 'finances' },
        },
        {
          event: 'league_report_view_changed',
          properties: { app_version: '1.0.0', view_mode: 'projections' },
        },
        {
          event: 'league_report_view_changed',
          properties: { app_version: '1.0.0', view_mode: 'standings' },
        },
        {
          event: 'league_rival_drawer_opened',
          properties: { app_version: '1.0.0', is_next_opponent: false },
        },
        {
          event: 'league_rival_drawer_opened',
          properties: { app_version: '1.0.0', is_next_opponent: true },
        },
      ]);
      assert.doesNotMatch(JSON.stringify(captured), /Albion Rovers|Westvale Athletic|Northbridge/);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('defers Monte Carlo projections and trajectory until Projections or Charts view opens', () => {
    const rows = make16ClubRows();
    const fixtures: NonNullable<DecodedFmSavePayload['leagueStanding']>['fixtures'] = [];
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const played = j - i <= 2;
        fixtures.push({
          homeClubUid: rows[i].clubUid!,
          awayClubUid: rows[j].clubUid!,
          homeGoals: played ? 2 : null,
          awayGoals: played ? 1 : null,
          dateIso: played ? '2027-01-10' : '2027-03-10',
          played,
        });
        fixtures.push({
          homeClubUid: rows[j].clubUid!,
          awayClubUid: rows[i].clubUid!,
          homeGoals: null,
          awayGoals: null,
          dateIso: '2027-04-10',
          played: false,
        });
      }
    }

    let fixturesReadCount = 0;
    const standingWithSpy: NonNullable<DecodedFmSavePayload['leagueStanding']> = {
      competitionName: 'Premier Division',
      competitionId: 77,
      totalTeams: rows.length,
      position: 3,
      played: 12,
      won: 7,
      drawn: 2,
      lost: 3,
      goalsFor: 24,
      goalsAgainst: 12,
      goalDiff: 12,
      points: 23,
      nextOpponentStanding: null,
      top5: [],
      rows,
      get fixtures() {
        fixturesReadCount += 1;
        return fixtures;
      },
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          players={[]}
          leagueStanding={standingWithSpy}
          divisionBenchmarks={SAMPLE_BENCHMARKS}
          clubName="FC Northbridge"
          clubUid={103}
          saveDate="2027-02-01"
        />
      </CurrencyProvider>,
    );

    // Default 'standings' view reads fixtures once for stat-cell match-evidence availability,
    // while skipping both simulateLeagueProjections and buildSeasonTrajectory.
    const readsAfterStandingsMount = fixturesReadCount;
    assert.equal(
      readsAfterStandingsMount,
      1,
      'standings mount should read fixtures once for match-evidence availability only',
    );
    assert.equal(screen.queryByTestId('league-projections-table'), null);
    assert.equal(screen.queryByTestId('league-trajectory-chart'), null);

    // Switching to 'finances' and 'all' still skips simulation
    fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
    assert.equal(
      fixturesReadCount,
      readsAfterStandingsMount,
      'finances view must not run projections',
    );

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    assert.equal(
      fixturesReadCount,
      readsAfterStandingsMount,
      'all-columns view must not run projections',
    );

    // Switching to 'projections' runs simulateLeagueProjections and renders the table
    fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
    assert.ok(fixturesReadCount > readsAfterStandingsMount, 'projections view must run simulation');
    const readsAfterProjections = fixturesReadCount;
    assert.ok(screen.getByTestId('league-projections-table'));

    // Switching to 'charts' runs buildSeasonTrajectory and renders the trajectory chart
    fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
    assert.ok(
      fixturesReadCount > readsAfterProjections,
      'charts view must compute season trajectory',
    );
    assert.ok(screen.getByTestId('league-trajectory-chart'));
  });

  test('R688: scopes zone legend, Home/Away splits, and Agreed Incoming Deals strip to table modes and uses neutral secondary fallback Import CTAs', () => {
    const standing: NonNullable<DecodedFmSavePayload['leagueStanding']> = {
      competitionName: 'Premier Division',
      position: 3,
      totalTeams: 16,
      played: 12,
      won: 8,
      drawn: 1,
      lost: 3,
      goalsFor: 23,
      goalsAgainst: 12,
      goalDiff: 11,
      points: 25,
      homeSplit: {
        played: 6,
        won: 5,
        drawn: 1,
        lost: 0,
        goalsFor: 14,
        goalsAgainst: 4,
        points: 16,
      },
      awaySplit: { played: 6, won: 3, drawn: 0, lost: 3, goalsFor: 9, goalsAgainst: 8, points: 9 },
      nextOpponentStanding: null,
      top5: [],
      rows: [
        {
          position: 1,
          clubUid: 101,
          clubName: 'Albion Rovers',
          played: 12,
          won: 9,
          drawn: 2,
          lost: 1,
          goalsFor: 26,
          goalsAgainst: 10,
          goalDifference: 16,
          points: 29,
          form: ['W', 'W', 'D', 'W', 'W'],
        },
        {
          position: 3,
          clubUid: 103,
          clubName: 'FC Northbridge',
          played: 12,
          won: 8,
          drawn: 1,
          lost: 3,
          goalsFor: 23,
          goalsAgainst: 12,
          goalDifference: 11,
          points: 25,
          form: ['W', 'L', 'W', 'D', 'W'],
        },
      ],
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[makePlayer({ id: 'gk1', name: 'First GK', position: 'GK', wagePw: 22_000 })]}
          leagueStanding={standing}
          divisionBenchmarks={null}
          competitionRules={SAMPLE_RULES}
          agreedDeals={[
            {
              playerUid: 901,
              playerName: 'Incoming Striker',
              position: 'ST',
              age: 22,
              fromClub: 'Rival FC',
              transferDate: '2027-07-01',
              weeklyWage: 5_000,
              transferFee: 1_000_000,
              dealType: 'transfer',
            },
          ]}
          wageBudgetWeekly={100_000}
          wagePayrollWeekly={80_000}
          onRequestImport={() => {}}
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    // Table mode ('standings'): zone legend, Home/Away splits, and Future Incoming Contracts bar render
    assert.ok(screen.getByText('Home Split'));
    assert.ok(screen.getByText('Promotion (1–2)'));
    assert.ok(screen.getByText(/Future Incoming Contracts \(unconfirmed\):/));

    // Fallback Import .fm Save button in benchmark card uses neutral secondary styling (not solid emerald)
    const importButtons = screen.getAllByRole('button', { name: 'Import .fm Save' });
    assert.ok(importButtons.length >= 1);
    for (const btn of importButtons) {
      assert.doesNotMatch(btn.className, /bg-emerald-/);
    }

    // Switching to 'projections' hides table-only strips
    fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
    assert.equal(screen.queryByText('Home Split'), null);
    assert.equal(screen.queryByText('Promotion (1–2)'), null);
    assert.equal(screen.queryByText(/Future Incoming Contracts \(unconfirmed\):/), null);

    // Switching to 'charts' also hides table-only strips
    fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
    assert.equal(screen.queryByText('Home Split'), null);
    assert.equal(screen.queryByText('Promotion (1–2)'), null);
    assert.equal(screen.queryByText(/Future Incoming Contracts \(unconfirmed\):/), null);

    // Switching back to 'finances' restores table-only strips
    fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
    assert.ok(screen.getByText('Home Split'));
    assert.ok(screen.getByText('Promotion (1–2)'));
    assert.ok(screen.getByText(/Future Incoming Contracts \(unconfirmed\):/));
  });

  test('R715: Bargain Markets mode ranks leagues cheapest first, filters by position & nation, and hands off visible-only prompt to Analyst', () => {
    const analystPrompts: string[] = [];
    const crossLeagueValueIndex = {
      minPricedPlayers: 30,
      totalQualifyingLeagues: 3,
      totalPricedPlayers: 165,
      managedCompetitionId: 100,
      leagues: [
        {
          competitionId: 200,
          competitionName: 'Superliga',
          nationName: 'Denmark',
          isManagedLeague: false,
          pricedPlayers: 55,
          medianValueRatio: 75_000,
          medianTransferValue: 900_000,
          medianWeeklyWage: 4_500,
          byPositionGroup: {
            GK: {
              pricedPlayers: 6,
              medianValueRatio: 60_000,
              medianTransferValue: 720_000,
              medianWeeklyWage: 3_500,
            },
            DEF: {
              pricedPlayers: 18,
              medianValueRatio: 70_000,
              medianTransferValue: 840_000,
              medianWeeklyWage: 4_200,
            },
            MID: {
              pricedPlayers: 20,
              medianValueRatio: 78_000,
              medianTransferValue: 950_000,
              medianWeeklyWage: 4_800,
            },
            FWD: {
              pricedPlayers: 11,
              medianValueRatio: 92_000,
              medianTransferValue: 1_150_000,
              medianWeeklyWage: 5_200,
            },
          },
        },
        {
          competitionId: 300,
          competitionName: 'Eredivisie',
          nationName: 'Netherlands',
          isManagedLeague: false,
          pricedPlayers: 60,
          medianValueRatio: 160_000,
          medianTransferValue: 2_100_000,
          medianWeeklyWage: 11_000,
          byPositionGroup: {
            MID: {
              pricedPlayers: 22,
              medianValueRatio: 155_000,
              medianTransferValue: 2_000_000,
              medianWeeklyWage: 10_500,
            },
          },
        },
        {
          competitionId: 100,
          competitionName: 'Premier Division',
          nationName: 'England',
          isManagedLeague: true,
          pricedPlayers: 50,
          medianValueRatio: 300_000,
          medianTransferValue: 4_500_000,
          medianWeeklyWage: 30_000,
          byPositionGroup: {
            MID: {
              pricedPlayers: 18,
              medianValueRatio: 310_000,
              medianTransferValue: 4_600_000,
              medianWeeklyWage: 31_000,
            },
          },
        },
      ],
    };

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
          crossLeagueValueIndex={crossLeagueValueIndex}
          onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Bargain Markets' }));
    const bargainTable = screen.getByTestId('bargain-markets-table');
    assert.ok(bargainTable);
    assert.ok(screen.getByText('Your League'));
    const comparisonCard = screen.getByTestId('bargain-market-comparison');
    assert.ok(comparisonCard);

    // R748: Bargain Markets sort headers meet 44px mobile touch targets with focus-visible rings
    for (const sortLabel of ['League', 'Value Index', 'Med Fee', 'Med Wage', 'Sample']) {
      const sortBtn = screen.getByRole('button', { name: sortLabel });
      const tokens = sortBtn.className.split(/\s+/);
      assert.ok(
        tokens.includes('min-h-[44px]'),
        `Bargain sort "${sortLabel}" missing min-h-[44px]`,
      );
      assert.ok(
        tokens.includes('min-w-[44px]'),
        `Bargain sort "${sortLabel}" missing min-w-[44px]`,
      );
      assert.ok(
        tokens.includes('desktop-shell:min-h-[24px]'),
        `Bargain sort "${sortLabel}" missing desktop-shell:min-h-[24px]`,
      );
      assert.ok(
        tokens.includes('desktop-shell:min-w-[24px]'),
        `Bargain sort "${sortLabel}" missing desktop-shell:min-w-[24px]`,
      );
      assert.ok(
        tokens.includes('focus-visible:ring-2') &&
          tokens.includes('focus-visible:ring-emerald-500'),
        `Bargain sort "${sortLabel}" missing focus-visible emerald ring`,
      );
    }

    // R748: Bargain Markets league row buttons meet 44px mobile touch targets
    const superligaRowBtn = bargainTable.querySelector('tbody button');
    assert.ok(superligaRowBtn, 'Expected league selection button in Bargain Markets table');
    const rowTokens = superligaRowBtn.className.split(/\s+/);
    assert.ok(rowTokens.includes('min-h-[44px]'));
    assert.ok(rowTokens.includes('desktop-shell:min-h-[36px]'));
    assert.ok(rowTokens.includes('flex-col'));
    assert.ok(rowTokens.includes('justify-center'));

    // R748: Comparison card header, metric rows, and auto-fit position breakdown wrap safely
    const headerRow = comparisonCard.querySelector('.flex-wrap.items-start.justify-between');
    assert.ok(headerRow, 'Expected flex-wrap on comparison card header row');
    const deltaSpan = screen.getByText(/-75% vs your division/);
    assert.ok(deltaSpan.className.includes('min-w-0'));
    assert.ok(deltaSpan.className.includes('break-words'));
    assert.ok(deltaSpan.parentElement?.className.includes('flex-wrap'));
    const posGrid = comparisonCard.querySelector(
      '[class*="grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))]"]',
    );
    assert.ok(posGrid, 'Expected rem-based auto-fit grid for position-group breakdown');
    assert.equal(comparisonCard.querySelector('.grid-cols-2'), null);
    const posCells = Array.from(posGrid.children) as Element[];
    assert.equal(posCells.length, 4);
    for (const cell of posCells) {
      assert.ok(cell.className.includes('min-w-0'));
      const labelRow = cell.firstElementChild;
      assert.ok(labelRow?.className.includes('flex-wrap'));
      assert.ok(labelRow?.className.includes('gap-x-2'));
    }

    // Superliga is cheapest and auto-selected in comparison card
    assert.ok(screen.getAllByText('Superliga').length >= 2);
    assert.ok(deltaSpan);

    // R762: League row buttons expose aria-pressed and FilterResultsStatus stays quiet on initial mount
    const initialRowButtons = Array.from(
      bargainTable.querySelectorAll('tbody button'),
    ) as HTMLButtonElement[];
    assert.equal(initialRowButtons.length, 3);
    assert.equal(initialRowButtons[0]!.getAttribute('aria-pressed'), 'true');
    assert.equal(initialRowButtons[1]!.getAttribute('aria-pressed'), 'false');
    assert.equal(initialRowButtons[2]!.getAttribute('aria-pressed'), 'false');

    const bargainStatus = screen.getByTestId('bargain-markets-filter-status');
    assert.equal(bargainStatus.getAttribute('role'), 'status');
    assert.equal(bargainStatus.getAttribute('aria-live'), 'polite');
    assert.equal(bargainStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(
      bargainStatus.textContent,
      '',
      'Bargain Markets live region must stay quiet on mount',
    );

    // Clicking another league row moves aria-pressed="true"
    fireEvent.click(initialRowButtons[1]!);
    assert.equal(initialRowButtons[0]!.getAttribute('aria-pressed'), 'false');
    assert.equal(initialRowButtons[1]!.getAttribute('aria-pressed'), 'true');

    // Position filter narrows to MID -> updates live region
    fireEvent.click(screen.getByRole('button', { name: 'MID' }));
    assert.ok(screen.getAllByText('MID').length >= 1);
    assert.equal(bargainStatus.textContent, '3 qualifying leagues shown.');

    // Nation search filters to Netherlands -> updates live region and keeps selected row pressed
    const searchInput = screen.getByRole('searchbox', { name: 'Filter leagues or nations' });
    fireEvent.change(searchInput, { target: { value: 'Netherlands' } });
    assert.ok(screen.getAllByText('Eredivisie').length >= 1);
    assert.equal(screen.queryByText('Denmark'), null);
    assert.equal(bargainStatus.textContent, '1 qualifying league shown.');
    const filteredRowButtons = Array.from(
      screen.getByTestId('bargain-markets-table').querySelectorAll('tbody button'),
    ) as HTMLButtonElement[];
    assert.equal(filteredRowButtons.length, 1);
    assert.equal(filteredRowButtons[0]!.getAttribute('aria-pressed'), 'true');

    // Ask Analyst handoff produces a visible-attribute scouting prompt without raw CA/PA
    fireEvent.click(screen.getByRole('button', { name: 'Ask Analyst' }));
    assert.equal(analystPrompts.length, 1);
    assert.match(analystPrompts[0], /Eredivisie/);
    assert.match(analystPrompts[0], /visible FM27 attributes/i);
    assert.doesNotMatch(analystPrompts[0], /\bCA\b|\bPA\b/);

    // Zero-match query updates live region and keeps Clear filters button outside the live region
    fireEvent.change(searchInput, { target: { value: 'Atlantis' } });
    assert.equal(bargainStatus.textContent, 'No qualifying leagues match the current filters.');
    const clearBtn = screen.getByRole('button', { name: 'Clear filters' });
    assert.equal(bargainStatus.contains(clearBtn), false);
    assert.equal(bargainStatus.querySelectorAll('button').length, 0);

    // Single-league / missing index renders graceful fallback
    rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
          crossLeagueValueIndex={null}
        />
      </CurrencyProvider>,
    );
    assert.ok(screen.getByTestId('bargain-markets-fallback'));
  });

  test('R759: renders PartialSaveNotice on all 3 Fast Sync fallbacks and omits empty quotes + offers Clear filters in Bargain Markets empty state', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r759_league_report' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      let fullSyncClicks = 0;
      const { rerender } = render(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="FC Northbridge"
            players={[]}
            leagueStanding={null}
            divisionBenchmarks={null}
            crossLeagueValueIndex={null}
            onRequestFullSync={() => {
              fullSyncClicks += 1;
            }}
          />
        </CurrencyProvider>,
      );

      // 1. Season Projections fallback
      fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
      assert.ok(screen.getByTestId('league-projections-fallback'));
      fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
      assert.equal(fullSyncClicks, 1);

      // 2. League Charts fallback
      fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
      assert.ok(screen.getByTestId('league-charts-fallback'));
      fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
      assert.equal(fullSyncClicks, 2);

      // 3. Bargain Markets fallback
      fireEvent.click(screen.getByRole('button', { name: 'Bargain Markets' }));
      assert.ok(screen.getByTestId('bargain-markets-fallback'));
      fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
      assert.equal(fullSyncClicks, 3);

      const fullSyncEvents = captured.filter((item) => item.event === 'full_sync_cta_clicked');
      assert.equal(fullSyncEvents.length, 3);
      for (const item of fullSyncEvents) {
        assert.deepEqual(item, {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'league_report' },
        });
      }

      // 4. Bargain Markets empty state with blank query omits empty quotes and Clear filters resets
      rerender(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="FC Northbridge"
            players={[]}
            leagueStanding={null}
            divisionBenchmarks={null}
            crossLeagueValueIndex={{
              minPricedPlayers: 30,
              totalQualifyingLeagues: 2,
              totalPricedPlayers: 115,
              managedCompetitionId: 100,
              leagues: [
                {
                  competitionId: 100,
                  competitionName: 'Premier Division',
                  nationName: 'England',
                  isManagedLeague: true,
                  pricedPlayers: 60,
                  medianValueRatio: 300_000,
                  medianTransferValue: 4_000_000,
                  medianWeeklyWage: 25_000,
                  byPositionGroup: {
                    DEF: {
                      pricedPlayers: 18,
                      medianValueRatio: 280_000,
                      medianTransferValue: 3_600_000,
                      medianWeeklyWage: 22_000,
                    },
                  },
                },
                {
                  competitionId: 200,
                  competitionName: 'Superliga',
                  nationName: 'Denmark',
                  isManagedLeague: false,
                  pricedPlayers: 55,
                  medianValueRatio: 75_000,
                  medianTransferValue: 900_000,
                  medianWeeklyWage: 4_500,
                  byPositionGroup: {
                    DEF: {
                      pricedPlayers: 18,
                      medianValueRatio: 70_000,
                      medianTransferValue: 840_000,
                      medianWeeklyWage: 4_200,
                    },
                  },
                },
              ],
            }}
          />
        </CurrencyProvider>,
      );

      // Select GK filter where no league has GK breakdown data, with blank search query
      fireEvent.click(screen.getByRole('button', { name: 'GK' }));
      const emptyState = screen.getByTestId('bargain-markets-empty');
      assert.ok(emptyState.textContent?.includes('No qualifying leagues match GK.'));
      assert.equal(emptyState.textContent?.includes('“”'), false);
      assert.equal(emptyState.textContent?.includes('""'), false);

      const clearBtn = screen.getByRole('button', { name: 'Clear filters' });
      assert.ok(clearBtn.className.includes('min-h-[44px]'));
      fireEvent.click(clearBtn);
      assert.equal(screen.queryByTestId('bargain-markets-empty'), null);
      assert.ok(screen.getAllByText('Superliga').length >= 1);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R825: switching to Projections never flashes league-projections-fallback and rapid tab-switching cancels cleanly', async () => {
    const clubNames = [
      'Arsenal',
      'Liverpool',
      'Man City',
      'Chelsea',
      'Aston Villa',
      'Newcastle',
      'Tottenham',
      'Brighton',
      'Fulham',
      'Brentford',
      'Everton',
      'Wolves',
      'Crystal Palace',
      'West Ham',
    ];
    const uids = clubNames.map((_, i) => 5100 + i);
    const fixtures = [];
    for (let h = 0; h < clubNames.length; h += 1) {
      for (let a = 0; a < clubNames.length; a += 1) {
        if (h === a) continue;
        const played = h < a;
        fixtures.push({
          homeClubUid: uids[h],
          awayClubUid: uids[a],
          homeGoals: played ? 2 : null,
          awayGoals: played ? 1 : null,
          dateIso: '2027-04-01',
          played,
        });
      }
    }
    const rows = clubNames.map((clubName, idx) => ({
      position: idx + 1,
      clubUid: uids[idx],
      clubName,
      played: 5,
      won: 3,
      drawn: 1,
      lost: 1,
      goalsFor: 9,
      goalsAgainst: 5,
      goalDifference: 4,
      points: 10,
      form: ['W', 'W', 'D', 'W', 'L'],
    }));
    const standing: NonNullable<DecodedFmSavePayload['leagueStanding']> = {
      competitionId: 11,
      competitionName: 'Premier League',
      position: 1,
      totalTeams: clubNames.length,
      played: 5,
      won: 3,
      drawn: 1,
      lost: 1,
      goalsFor: 9,
      goalsAgainst: 5,
      goalDiff: 4,
      points: 10,
      homeSplit: null,
      awaySplit: null,
      nextOpponentStanding: null,
      top5: [],
      rows,
      fixtures,
    };
    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={[makePlayer({ id: 'gk1', name: 'First GK', position: 'GK', wagePw: 22_000 })]}
          leagueStanding={standing}
          divisionBenchmarks={null}
          competitionRules={SAMPLE_RULES}
          wageBudgetWeekly={250_000}
          wagePayrollWeekly={180_000}
          saveDate="2027-04-21"
          onRequestImport={() => {}}
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    // Rapid switch: Standings -> Projections -> Standings -> Projections
    fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
    assert.equal(
      screen.queryByTestId('league-projections-fallback'),
      null,
      'Must never flash league-projections-fallback while projections compute',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Standings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
    assert.equal(screen.queryByTestId('league-projections-fallback'), null);

    // Wait deterministically for async 4,000-iteration refinement to settle
    await waitFor(() => {
      assert.ok(screen.getByTestId('league-projections-table'));
      assert.equal(screen.queryByTestId('league-projections-fallback'), null);
    });
  });

  test('R843: separates title/subtitle block from view-mode strip, removes truncate on Bargain Markets subtitle, and exposes title tooltips', () => {
    const rows = make16ClubRows();
    const standing: NonNullable<DecodedFmSavePayload['leagueStanding']> = {
      competitionId: 11,
      competitionName: 'Premier Division Championship',
      position: 3,
      totalTeams: 16,
      played: 12,
      won: 8,
      drawn: 1,
      lost: 3,
      goalsFor: 23,
      goalsAgainst: 12,
      goalDiff: 11,
      points: 25,
      homeSplit: null,
      awaySplit: null,
      nextOpponentStanding: null,
      top5: [],
      rows,
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[makePlayer({ id: 'gk1', name: 'First GK', position: 'GK', wagePw: 12_000 })]}
          leagueStanding={standing}
          divisionBenchmarks={SAMPLE_BENCHMARKS}
          competitionRules={SAMPLE_RULES}
          crossLeagueValueIndex={{
            minPricedPlayers: 30,
            totalQualifyingLeagues: 4,
            totalPricedPlayers: 1420,
            leagues: [
              {
                competitionId: 11,
                competitionName: 'Premier Division Championship',
                nationName: 'England',
                isManagedLeague: true,
                pricedPlayers: 420,
                medianValueRatio: 220_000,
                medianTransferValue: 3_100_000,
                medianWeeklyWage: 18_000,
                byPositionGroup: {},
              },
              {
                competitionId: 200,
                competitionName: 'Superliga',
                nationName: 'Denmark',
                isManagedLeague: false,
                pricedPlayers: 320,
                medianValueRatio: 75_000,
                medianTransferValue: 900_000,
                medianWeeklyWage: 4_500,
                byPositionGroup: {},
              },
            ],
          }}
          wageBudgetWeekly={250_000}
          wagePayrollWeekly={180_000}
          saveDate="2027-04-21"
          onRequestImport={() => {}}
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Premier Division Championship',
    });
    assert.equal(heading.getAttribute('title'), 'Premier Division Championship');

    // Header wrapper separates title/subtitle block from the view-mode toggle strip vertically
    const toggleGroup = screen.getByRole('group', { name: 'Standings table view mode' });
    const headerWrapper = toggleGroup.parentElement;
    assert.ok(headerWrapper);
    assert.ok(
      headerWrapper.className.includes('space-y-2'),
      'Header wrapper should stack title/subtitle above view-mode strip',
    );
    assert.ok(!headerWrapper.className.includes('justify-between'));

    // Projections mode: heading and subtitle have title attributes
    fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
    const projHeading = screen.getByRole('heading', { level: 2, name: 'Projections' });
    assert.equal(projHeading.getAttribute('title'), 'Projections');
    const projSubtitle = screen.getByText(/Premier Division Championship · 16 Teams/);
    assert.equal(projSubtitle.getAttribute('title'), projSubtitle.textContent);

    // Season Trajectory (charts) mode: heading and subtitle have title attributes
    fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
    const chartsHeading = screen.getByRole('heading', { level: 2, name: 'Season Trajectory' });
    assert.equal(chartsHeading.getAttribute('title'), 'Season Trajectory');
    const chartsSubtitle = chartsHeading.nextElementSibling as HTMLElement | null;
    assert.ok(chartsSubtitle);
    assert.equal(chartsSubtitle.textContent, 'Premier Division Championship');
    assert.equal(chartsSubtitle.getAttribute('title'), 'Premier Division Championship');

    // Bargain Markets mode: heading has title, subtitle has title and NO truncate class
    fireEvent.click(screen.getByRole('button', { name: 'Bargain Markets' }));
    const bmHeading = screen.getByRole('heading', { level: 2, name: 'Bargain Markets' });
    assert.equal(bmHeading.getAttribute('title'), 'Bargain Markets');
    const bmSubtitle = screen.getByText('4 qualifying leagues · 1,420 priced players');
    assert.equal(bmSubtitle.getAttribute('title'), '4 qualifying leagues · 1,420 priced players');
    assert.ok(
      !bmSubtitle.className.split(/\s+/).includes('truncate'),
      'Bargain Markets subtitle must not apply truncate so it renders unclipped across lg:col-span-8',
    );
  });

  test('R880 WCAG 2.2 SC 2.4.3: Bargain Markets empty-state Clear filters restores focus to the search input', () => {
    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          clubUid={103}
          players={[makePlayer({ id: 'p1', name: 'Lead CM', position: 'MC', wagePw: 12_000 })]}
          leagueStanding={{
            competitionName: 'Premier Division',
            position: 3,
            totalTeams: 4,
            played: 12,
            won: 8,
            drawn: 1,
            lost: 3,
            goalsFor: 23,
            goalsAgainst: 12,
            goalDiff: 11,
            points: 25,
            nextOpponentStanding: null,
            top5: [],
            rows: make16ClubRows().slice(0, 4),
          }}
          divisionBenchmarks={SAMPLE_BENCHMARKS}
          crossLeagueValueIndex={{
            minPricedPlayers: 30,
            totalQualifyingLeagues: 2,
            totalPricedPlayers: 700,
            leagues: [
              {
                competitionId: 1,
                competitionName: 'Premier Division',
                nationName: 'England',
                isManagedLeague: true,
                pricedPlayers: 380,
                medianValueRatio: 200_000,
                medianTransferValue: 2_500_000,
                medianWeeklyWage: 18_000,
                byPositionGroup: {},
              },
              {
                competitionId: 2,
                competitionName: 'Superliga',
                nationName: 'Denmark',
                isManagedLeague: false,
                pricedPlayers: 320,
                medianValueRatio: 75_000,
                medianTransferValue: 900_000,
                medianWeeklyWage: 4_500,
                byPositionGroup: {},
              },
            ],
          }}
          wageBudgetWeekly={250_000}
          wagePayrollWeekly={180_000}
          saveDate="2027-04-21"
          onRequestImport={() => {}}
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Bargain Markets' }));
    const searchInput = screen.getByLabelText('Filter leagues or nations') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-league-match' } });

    const clearFiltersBtn = screen.getByRole('button', { name: 'Clear filters' });
    activateAndAssertFocusPreserved(clearFiltersBtn, {
      label: 'activating Bargain Markets Clear filters',
      expectTarget: (el) => el === searchInput,
      expectedDescription: 'Bargain Markets league/nation search input',
    });
    assert.equal(searchInput.value, '');
  });

  test('R881: Player Leaders view merges own-club and external players, filters by scope/position/minutes, switches metrics, and supports one-click drilldown', async () => {
    const selectedPlayers: PlayerRecord[] = [];
    const openedTargets: RecruitmentTarget[] = [];

    const ownStriker = makePlayer({
      id: 'own-saka',
      uid: 9001,
      name: 'Bukayo Saka',
      position: 'ST',
      minutes: 1890,
      rating: 7.64,
      goals: 13,
      xG: 8.8,
      assists: 7,
      intPer90: 0.9,
    });
    const ownDefender = makePlayer({
      id: 'own-saliba',
      uid: 9002,
      name: 'William Saliba',
      position: 'DC',
      minutes: 1800,
      rating: 7.42,
      goals: 2,
      xG: 1.5,
      assists: 1,
      intPer90: 2.8,
    });
    const ownLowMin = makePlayer({
      id: 'own-youth',
      uid: 9003,
      name: 'Youth Prospect',
      position: 'MC',
      minutes: 180,
      rating: 6.9,
      goals: 0,
      xG: 0.2,
      assists: 0,
      intPer90: 1.1,
    });

    const dupOwnAsExternal: RecruitmentTarget = {
      uid: 9001,
      name: 'Bukayo Saka (Dup)',
      age: 23,
      nationality: 'ENG',
      primaryPosition: 'ST',
      currentClub: 'Arsenal',
      isFreeAgent: false,
      contractExpiryMonths: 36,
      demandedWageEur: 200_000,
      attributes: { finishing: 16 },
      seasonStats: {
        minutes: 1890,
        starts: 21,
        subApps: 0,
        averageRating: 7.64,
        goals: 13,
        expectedGoals: 8.8,
        assists: 7,
        expectedAssists: 5.5,
        keyPasses: 50,
        tacklesCompleted: 20,
        interceptions: 15,
        goalsPer90: 0.62,
        assistsPer90: 0.33,
        xGPer90: 0.42,
        xAPer90: 0.26,
        keyPassesPer90: 2.38,
        tacklesIntPer90: 1.67,
        goalsMinusXg: 4.2,
        assistsMinusXa: 1.5,
        leaguePeerMedianRating: 7.1,
        ratingVsLeaguePeer: 0.54,
      },
    };

    const extStriker: RecruitmentTarget = {
      uid: 9101,
      name: 'Bryan Mbeumo',
      age: 25,
      nationality: 'CMR',
      primaryPosition: 'ST',
      currentClub: 'Brentford',
      clubCountry: 'England',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      demandedWageEur: 90_000,
      attributes: { finishing: 15 },
      seasonStats: {
        minutes: 1980,
        starts: 22,
        subApps: 0,
        averageRating: 7.58,
        goals: 14,
        expectedGoals: 9.4,
        assists: 5,
        expectedAssists: 4.1,
        keyPasses: 42,
        tacklesCompleted: 18,
        interceptions: 14,
        goalsPer90: 0.64,
        assistsPer90: 0.23,
        xGPer90: 0.43,
        xAPer90: 0.19,
        keyPassesPer90: 1.91,
        tacklesIntPer90: 1.45,
        goalsMinusXg: 4.6,
        assistsMinusXa: 0.9,
        leaguePeerMedianRating: 7.06,
        ratingVsLeaguePeer: 0.52,
      },
    };

    const extMidfielder: RecruitmentTarget = {
      uid: 9102,
      name: 'Cole Palmer',
      age: 22,
      nationality: 'ENG',
      primaryPosition: 'AMC',
      currentClub: 'Chelsea',
      clubCountry: 'England',
      isFreeAgent: false,
      contractExpiryMonths: 48,
      demandedWageEur: 140_000,
      attributes: { passing: 17 },
      seasonStats: {
        minutes: 1920,
        starts: 22,
        subApps: 0,
        averageRating: 7.72,
        goals: 14,
        expectedGoals: 10.6,
        assists: 9,
        expectedAssists: 7.4,
        keyPasses: 68,
        tacklesCompleted: 16,
        interceptions: 12,
        goalsPer90: 0.66,
        assistsPer90: 0.42,
        xGPer90: 0.5,
        xAPer90: 0.35,
        keyPassesPer90: 3.19,
        tacklesIntPer90: 1.31,
        goalsMinusXg: 3.4,
        assistsMinusXa: 1.6,
        leaguePeerMedianRating: 7.28,
        ratingVsLeaguePeer: 0.44,
      },
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={[ownStriker, ownDefender, ownLowMin]}
          leagueStanding={{
            competitionName: 'Premier League',
            position: 2,
            totalTeams: 20,
            played: 22,
            won: 14,
            drawn: 5,
            lost: 3,
            goalsFor: 44,
            goalsAgainst: 20,
            goalDiff: 24,
            points: 47,
            nextOpponentStanding: null,
            top5: [],
            rows: make16ClubRows().slice(0, 4),
          }}
          divisionBenchmarks={SAMPLE_BENCHMARKS}
          shortlistOverlayTargets={[dupOwnAsExternal, extStriker, extMidfielder]}
          onSelectPlayer={(player) => selectedPlayers.push(player)}
          onOpenShortlistTarget={(target) => openedTargets.push(target)}
        />
      </CurrencyProvider>,
    );

    // Switch to Player Leaders view mode
    fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));

    await waitFor(() => {
      assert.ok(screen.getByTestId('player-leaders-panel'));
      assert.ok(screen.getByTestId('player-leaders-table'));
      assert.ok(screen.getByTestId('player-leaders-summary-card'));
    });

    // Deduplication: Bukayo Saka appears once as My Club, never as "(Dup)"
    assert.ok(screen.queryByText('Bukayo Saka (Dup)') === null);
    assert.ok(screen.getByText('Bryan Mbeumo'));
    assert.ok(screen.getByText('Cole Palmer'));
    // Youth Prospect (180') is filtered out by default Min 450'
    assert.ok(screen.queryByText('Youth Prospect') === null);

    // Own-club row highlight & Top 10 summary card
    const summaryCard = screen.getByTestId('player-leaders-summary-card');
    assert.match(summaryCard.textContent ?? '', /2 of 4/);
    assert.match(summaryCard.textContent ?? '', /50% share/);

    // Clicking own-club player triggers onSelectPlayer
    fireEvent.click(screen.getByRole('button', { name: 'Bukayo Saka' }));
    assert.equal(selectedPlayers.length, 1);
    assert.equal(selectedPlayers[0].id, 'own-saka');

    // Clicking external player triggers onOpenShortlistTarget
    fireEvent.click(screen.getByRole('button', { name: 'Bryan Mbeumo' }));
    assert.equal(openedTargets.length, 1);
    assert.equal(openedTargets[0].uid, 9101);

    // Clicking own-club row inside Top 10 summary card also triggers onSelectPlayer
    fireEvent.click(screen.getByRole('button', { name: /#2 Bukayo Saka/ }));
    assert.equal(selectedPlayers.length, 2);

    // Switch scope to My Club -> external players disappear, summary stays constant (2 of 4 · 50% share)
    fireEvent.click(screen.getByRole('button', { name: 'My Club' }));
    assert.ok(screen.queryByText('Bryan Mbeumo') === null);
    assert.ok(screen.getByText('William Saliba'));
    assert.match(summaryCard.textContent ?? '', /2 of 4/);
    assert.match(summaryCard.textContent ?? '', /50% share/);
    assert.match(summaryCard.textContent ?? '', /all loaded players/i);
    const summaryPlayerSpan = summaryCard.querySelector('span[title^="#"]');
    assert.ok(summaryPlayerSpan, 'Expected summary card player row with title tooltip');
    assert.equal(summaryPlayerSpan.getAttribute('title'), summaryPlayerSpan.textContent?.trim());

    // Switch scope to External -> own-club players disappear from table, summary stays constant (2 of 4 · 50% share)
    fireEvent.click(screen.getByRole('button', { name: 'External' }));
    assert.ok(screen.queryByText('William Saliba') === null);
    assert.ok(screen.getByText('Cole Palmer'));
    assert.match(summaryCard.textContent ?? '', /2 of 4/);
    assert.match(summaryCard.textContent ?? '', /50% share/);

    // Switch back to Everyone & filter position to MID + switch to KP/90 (Key Passes/90)
    fireEvent.click(screen.getByRole('button', { name: 'Everyone' }));
    fireEvent.click(screen.getByRole('button', { name: 'MID' }));
    const kpPill = screen.getByRole('button', { name: 'KP/90' });
    assert.equal(kpPill.getAttribute('title'), 'Key Passes/90');
    assert.ok(kpPill.classList.contains('px-2'));
    assert.ok(kpPill.classList.contains('min-h-[44px]'));
    assert.ok(kpPill.classList.contains('desktop-shell:min-h-[36px]'));
    fireEvent.click(kpPill);
    assert.ok(screen.getByText('Cole Palmer'));
    assert.ok(screen.queryByText('Bryan Mbeumo') === null);

    // Truncated club name in table exposes title tooltip
    const chelseaClubSpan = screen.getByText('Chelsea');
    assert.equal(chelseaClubSpan.getAttribute('title'), 'Chelsea');

    // Change minimum minutes to 0 -> Youth Prospect appears with missing KP/90 (--)
    const minMinutesSelect = screen.getByLabelText('Minimum minutes') as HTMLSelectElement;
    fireEvent.change(minMinutesSelect, { target: { value: '0' } });
    assert.ok(screen.getByText('Youth Prospect'));

    // Empty filter state -> GK has 0 matching players, Reset filters restores Everyone / All / 0'
    fireEvent.click(screen.getByRole('button', { name: 'GK' }));
    assert.ok(screen.getByTestId('player-leaders-empty'));
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    assert.ok(screen.getByTestId('player-leaders-table'));
    assert.ok(screen.getByText('Bryan Mbeumo'));

    // Switch through remaining metric presets to verify sorting, rendering, and tooltips
    const expectedMetricPills: ReadonlyArray<[string, string]> = [
      ['Goals', 'Top Scorers'],
      ['G/90', 'Goals/90'],
      ['A/90', 'Assists/90'],
      ['vs Peers', 'Peer-Adjusted Rating'],
      ['Rating', 'Average Rating'],
      ['Def/90', 'Defensive Output'],
    ];
    for (const [pillText, fullLabel] of expectedMetricPills) {
      const btn = screen.getByRole('button', { name: pillText });
      assert.equal(btn.getAttribute('title'), fullLabel);
      fireEvent.click(btn);
    }
    assert.ok(screen.getByTestId('player-leaders-table'));
  });

  test('R881: Player Leaders renders graceful empty state when no players or external targets are loaded', async () => {
    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
          shortlistOverlayTargets={[]}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));
    await waitFor(() => {
      assert.ok(screen.getByTestId('player-leaders-no-data'));
      assert.ok(screen.getByText('No player statistics loaded'));
    });
  });

  test('Player Leaders renders Fast Sync card when minutes are 0 and inline external notice without 100% share on own-club-only saves', async () => {
    let fullSyncCalls = 0;
    const zeroMinSquad: PlayerRecord[] = [
      {
        id: 'fs-saka',
        uid: 8001,
        number: 7,
        name: 'Bukayo Saka',
        position: 'AMR',
        apps: '0',
        minutes: 0,
        rating: null,
        goals: 0,
        xG: 0,
        xGPer90: 0,
        assists: 0,
        xA: 0,
        xAPer90: 0,
        drbPer90: 0,
        prPassesPer90: 0,
        hdrPct: 0,
        intPer90: 0,
        tckPct: 0,
        personality: 'Model Citizen',
        age: 24,
        ability: 4.5,
        potential: 5.0,
        expires: '2029',
        nation: 'ENG',
        wagePw: 200_000,
        status: 'Starter',
        squadUnit: 'First Team',
        ipRole: 'Inside Forward',
        oopRole: 'Tracking Winger',
        notes: '',
        attributes: { finishing: 16 },
      },
    ];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={zeroMinSquad}
          leagueStanding={null}
          divisionBenchmarks={null}
          shortlistOverlayTargets={[]}
          isFastSync
          onRequestFullSync={() => {
            fullSyncCalls += 1;
          }}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));

    const fastSyncCard = await screen.findByTestId('player-leaders-fast-sync-notice');
    assert.ok(screen.queryByTestId('player-leaders-summary-card') === null);
    assert.ok(screen.queryByTestId('player-leaders-empty') === null);
    fireEvent.click(within(fastSyncCard).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 1);

    // Partial save (Fast Sync): own-club minutes > 0, no external targets loaded
    const ownWithMinutes: PlayerRecord[] = [
      {
        ...zeroMinSquad[0],
        apps: '18',
        minutes: 1500,
        rating: 7.55,
        goals: 12,
        xG: 8.5,
      },
    ];
    rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={ownWithMinutes}
          leagueStanding={null}
          divisionBenchmarks={null}
          shortlistOverlayTargets={[]}
          isFastSync
          onRequestFullSync={() => {
            fullSyncCalls += 1;
          }}
        />
      </CurrencyProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByTestId('player-leaders-table'));
      assert.ok(screen.getByTestId('player-leaders-external-sync-notice'));
      assert.ok(screen.getByTestId('player-leaders-summary-card'));
    });

    const externalNotice = screen.getByTestId('player-leaders-external-sync-notice');
    assert.ok(
      externalNotice.className.split(/\s+/).includes('lg:hidden'),
      'Left-column Fast Sync external notice should hide at lg: to avoid desktop duplication',
    );
    fireEvent.click(within(externalNotice).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 2);

    const summaryCard = screen.getByTestId('player-leaders-summary-card');
    const summaryNotice = within(summaryCard).getByTestId('player-leaders-summary-external-notice');
    assert.ok(summaryNotice);
    assert.ok(
      !summaryNotice.className.split(/\s+/).includes('lg:hidden'),
      'Right-column summary external notice should remain visible on desktop',
    );
    assert.doesNotMatch(summaryCard.textContent ?? '', /100% share/i);
    fireEvent.click(within(summaryCard).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 3);
  });

  test('Player Leaders gates Full Sync CTA off for pre-season Full Sync and Demo Mode / missing external peers', async () => {
    let fullSyncCalls = 0;
    const zeroMinSquad: PlayerRecord[] = [
      {
        id: 'p-pre',
        number: 9,
        name: 'Preseason Striker',
        age: 22,
        position: 'ST (C)',
        ability: 3.5,
        potential: 4.5,
        wagePw: 3000,
        expires: '30/06/2029',
        status: 'Starter',
        apps: '0',
        minutes: 0,
        rating: 0,
        goals: 0,
        xG: 0,
        xGPer90: 0,
        assists: 0,
        xA: 0,
        xAPer90: 0,
        drbPer90: 0,
        prPassesPer90: 0,
        hdrPct: 0,
        intPer90: 0,
        tckPct: 0,
        personality: 'Balanced',
        nation: 'ENG',
        squadUnit: 'First Team',
        ipRole: 'Advanced Forward',
        oopRole: 'Pressing Forward',
        notes: '',
        attributes: { finishing: 15 },
      },
    ];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={zeroMinSquad}
          leagueStanding={null}
          divisionBenchmarks={null}
          shortlistOverlayTargets={[]}
          isFastSync={false}
          onRequestFullSync={() => {
            fullSyncCalls += 1;
          }}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));

    const preseasonCard = await screen.findByTestId('player-leaders-preseason-notice');
    assert.equal(screen.queryByTestId('player-leaders-fast-sync-notice'), null);
    assert.match(preseasonCard.textContent ?? '', /No competitive season minutes yet/i);
    assert.equal(
      within(preseasonCard).queryByRole('button', { name: /Run Full Sync/i }),
      null,
      'Pre-season Full Sync notice should not show a Run Full Sync CTA',
    );

    // Demo Mode / Full Sync without external peers (omitted isFastSync defaults to false)
    const ownWithMinutes: PlayerRecord[] = [
      {
        ...zeroMinSquad[0],
        apps: '12',
        minutes: 1080,
        rating: 7.4,
        goals: 8,
        xG: 6.2,
      },
    ];
    rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={ownWithMinutes}
          leagueStanding={null}
          divisionBenchmarks={null}
          shortlistOverlayTargets={[]}
          onRequestFullSync={() => {
            fullSyncCalls += 1;
          }}
        />
      </CurrencyProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByTestId('player-leaders-table'));
      assert.ok(screen.getByTestId('player-leaders-external-sync-notice'));
      assert.ok(screen.getByTestId('player-leaders-summary-card'));
    });

    const externalNotice = screen.getByTestId('player-leaders-external-sync-notice');
    assert.ok(
      externalNotice.className.split(/\s+/).includes('lg:hidden'),
      'Left-column Demo Mode external notice should hide at lg: to avoid desktop duplication',
    );
    assert.match(externalNotice.textContent ?? '', /Demo Mode/i);
    assert.equal(
      within(externalNotice).queryByRole('button', { name: /Run Full Sync/i }),
      null,
      'Non-Fast Sync external notice should not show a Run Full Sync CTA',
    );

    const summaryCard = screen.getByTestId('player-leaders-summary-card');
    const summaryNotice = within(summaryCard).getByTestId('player-leaders-summary-external-notice');
    assert.ok(
      !summaryNotice.className.split(/\s+/).includes('lg:hidden'),
      'Right-column summary Demo Mode notice should remain visible on desktop',
    );
    assert.match(summaryNotice.textContent ?? '', /Demo Mode/i);
    assert.equal(
      within(summaryCard).queryByRole('button', { name: /Run Full Sync/i }),
      null,
      'Non-Fast Sync summary notice should not show a Run Full Sync CTA',
    );
    assert.equal(fullSyncCalls, 0);

    // R946: Scope and position filter buttons unify on rounded-lg
    const scopeGroup = screen.getByRole('group', { name: 'Player leaders scope' });
    for (const btn of within(scopeGroup).getAllByRole('button')) {
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('rounded-lg'), 'Scope button should use rounded-lg');
      assert.ok(!tokens.includes('rounded-md'), 'Scope button should not use rounded-md');
    }
    const posGroup = screen.getByRole('group', { name: 'Player leaders position filter' });
    for (const btn of within(posGroup).getAllByRole('button')) {
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('rounded-lg'), 'Position button should use rounded-lg');
      assert.ok(!tokens.includes('rounded-full'), 'Position button should not use rounded-full');
    }
  });

  test('R888: RivalSquadDrawer chunk rejection triggers OverlayBoundary, Close Overlay clears selectedRivalKey, and Reload View recovers', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const rows = make16ClubRows().slice(0, 4);
      const leagueStanding: DecodedFmSavePayload['leagueStanding'] = {
        competitionName: 'Premier Division',
        position: 3,
        totalTeams: 4,
        played: 12,
        won: 8,
        drawn: 1,
        lost: 3,
        goalsFor: 23,
        goalsAgainst: 12,
        goalDiff: 11,
        points: 25,
        nextOpponentStanding: null,
        top5: [],
        rows,
      };
      const benchmarksWithClubs: DivisionBenchmarks = {
        ...SAMPLE_BENCHMARKS,
        clubSummaries: [
          {
            clubUid: 101,
            clubName: 'Albion Rovers',
            reputation: 7400,
            squadValue: 22_000_000,
            weeklyWageBill: 180_000,
            avgAge: 25.4,
            playerCount: 24,
            roster: [
              {
                uid: 7001,
                name: 'Callum Mercer',
                position: 'DC',
                positionGroup: 'DEF',
                age: 24,
                wagePw: 14_000,
                contractEnd: '2028-06-30',
                marketValue: 2_100_000,
                abilityStars: 3.5,
                keyAttributes: [{ key: 'tackling', label: 'Tackling', value: 15 }],
              },
            ],
          },
        ],
      };

      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'RivalSquadDrawer',
        error: new Error('Simulated RivalSquadDrawer chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="FC Northbridge"
            clubUid={103}
            players={[makePlayer({ id: 'p1', name: 'Lead CM', position: 'MC', wagePw: 12_000 })]}
            leagueStanding={leagueStanding}
            divisionBenchmarks={benchmarksWithClubs}
            saveDate="2028-04-15"
          />
        </CurrencyProvider>,
      );

      // Open Albion Rovers rival drawer -> OverlayBoundary catches chunk rejection
      const inspectBtn = screen.getByRole('button', {
        name: /Inspect Albion Rovers rival squad/,
      });
      fireEvent.click(inspectBtn);

      await waitFor(() => {
        const dialog = screen.getByRole('dialog');
        assert.match(dialog.textContent ?? '', /Rival Squad could not load/i);
      });

      // Clicking Close Overlay clears selectedRivalKey and unmounts the dialog
      fireEvent.click(screen.getByRole('button', { name: 'Close Overlay' }));
      await waitFor(() => {
        assert.equal(screen.queryByRole('dialog'), null);
      });

      // Re-opening Albion Rovers triggers the overlay again; clearing fault + Reload View recovers
      fireEvent.click(inspectBtn);
      await waitFor(() => {
        const dialog = screen.getByRole('dialog');
        assert.match(dialog.textContent ?? '', /Rival Squad could not load/i);
      });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(() => {
        assert.equal(screen.queryByText(/Rival Squad could not load/i), null);
        assert.ok(screen.getByText('Callum Mercer'));
      });
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('Player Leaders paginates at 50 rows, expands via Show more/Show all, resets on filter change, and keeps summary card synced to full ranking', async () => {
    const ownPlayers: PlayerRecord[] = Array.from({ length: 4 }, (_, idx) =>
      makePlayer({
        id: `own-leader-${idx + 1}`,
        uid: 7000 + idx,
        name: `Own Star ${idx + 1}`,
        position: 'ST',
        minutes: 1500,
        goals: 20 - idx,
        xG: 10,
        rating: 7.8 - idx * 0.05,
      }),
    );

    const externalTargets: RecruitmentTarget[] = Array.from({ length: 120 }, (_, idx) => ({
      uid: 8000 + idx,
      name: `League Target ${String(idx + 1).padStart(3, '0')}`,
      age: 24,
      nationality: 'ENG',
      primaryPosition: idx % 2 === 0 ? 'ST' : 'MC',
      currentClub: `Rival ${idx + 1}`,
      clubCountry: 'England',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      demandedWageEur: 20_000,
      attributes: { finishing: 14 },
      seasonStats: {
        minutes: 1400,
        starts: 16,
        subApps: 0,
        averageRating: 7.5 - idx * 0.005,
        goals: Math.max(1, 18 - Math.floor(idx / 8)),
        expectedGoals: 8.0,
        assists: 4,
        expectedAssists: 3.0,
        keyPasses: 20,
        tacklesCompleted: 15,
        interceptions: 15,
        goalsPer90: 0.5,
        assistsPer90: 0.2,
        xGPer90: 0.3,
        xAPer90: 0.2,
        keyPassesPer90: 1.5,
        tacklesIntPer90: 2.0,
        goalsMinusXg: 6.0 - idx * 0.05,
        assistsMinusXa: 1.0,
        leaguePeerMedianRating: 7.0,
        ratingVsLeaguePeer: 0.4 - idx * 0.005,
      },
    }));

    render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={ownPlayers}
          leagueStanding={null}
          divisionBenchmarks={null}
          shortlistOverlayTargets={externalTargets}
        />
      </CurrencyProvider>,
    );

    // Off-tab: Player Leaders views are not mounted initially
    assert.equal(screen.queryByTestId('player-leaders-panel'), null);
    assert.equal(screen.queryByTestId('player-leaders-summary-card'), null);

    fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));

    await waitFor(() => {
      assert.ok(screen.getByTestId('player-leaders-table'));
      assert.ok(screen.getByTestId('player-leaders-summary-card'));
    });

    const tableContainer = screen.getByTestId('player-leaders-table');
    // Initially capped at 50 rows out of 124 total matching players
    assert.equal(tableContainer.querySelectorAll('tbody tr').length, 50);
    assert.ok(screen.getByTestId('player-leaders-pagination'));
    assert.ok(screen.getByText('Showing 50 of 124 matching players'));

    // Summary card reflects full ranked Top 10 (all 4 own players have G-xG 10..7 > max external 6.0)
    const summaryCard = screen.getByTestId('player-leaders-summary-card');
    assert.match(summaryCard.textContent ?? '', /4 of 10/);
    assert.match(summaryCard.textContent ?? '', /40% share/);

    // Show 50 more -> 100 rows
    fireEvent.click(screen.getByRole('button', { name: 'Show 50 more' }));
    assert.equal(tableContainer.querySelectorAll('tbody tr').length, 100);
    assert.ok(screen.getByText('Showing 100 of 124 matching players'));

    // Filter change (metric preset) resets visible window back to 50
    fireEvent.click(screen.getByRole('button', { name: 'Goals' }));
    assert.equal(tableContainer.querySelectorAll('tbody tr').length, 50);

    // Show all (124) expands all rows and hides pagination footer
    fireEvent.click(screen.getByRole('button', { name: 'Show all (124)' }));
    assert.equal(tableContainer.querySelectorAll('tbody tr').length, 124);
    assert.equal(screen.queryByTestId('player-leaders-pagination'), null);
  });

  test('Player Leaders emits view_mode, filter, reset, and drill-down telemetry without PII and honors opt-out', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_player_leaders_panel_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const ownStriker = makePlayer({
      id: 'pl-own-1',
      name: 'Oliver Grant',
      position: 'ST',
      minutes: 1080,
      goals: 12,
      xG: 8.5,
      rating: 7.45,
    });
    const externalTarget: RecruitmentTarget = {
      uid: 9101,
      name: 'Mateo Silva',
      age: 23,
      nationality: 'ESP',
      primaryPosition: 'ST',
      currentClub: 'Kingsport United',
      clubCountry: 'England',
      isFreeAgent: false,
      contractExpiryMonths: 36,
      demandedWageEur: 45_000,
      attributes: { finishing: 16 },
      seasonStats: {
        minutes: 990,
        starts: 11,
        subApps: 0,
        averageRating: 7.38,
        goals: 10,
        expectedGoals: 7.2,
        assists: 2,
        expectedAssists: 1.8,
        keyPasses: 18,
        tacklesCompleted: 8,
        interceptions: 4,
        goalsPer90: 0.91,
        assistsPer90: 0.18,
        xGPer90: 0.65,
        xAPer90: 0.16,
        keyPassesPer90: 1.64,
        tacklesIntPer90: 1.09,
        goalsMinusXg: 2.8,
        assistsMinusXa: 0.2,
        leaguePeerMedianRating: 7.05,
        ratingVsLeaguePeer: 0.33,
      },
    };

    const selectedPlayers: string[] = [];
    const openedTargets: string[] = [];

    try {
      render(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="Albion Rovers"
            players={[ownStriker]}
            shortlistOverlayTargets={[externalTarget]}
            leagueStanding={{
              competitionName: 'Premier League',
              position: 2,
              totalTeams: 16,
              played: 22,
              won: 14,
              drawn: 5,
              lost: 3,
              goalsFor: 44,
              goalsAgainst: 20,
              goalDiff: 24,
              points: 47,
              nextOpponentStanding: null,
              top5: [],
              rows: make16ClubRows().slice(0, 4),
            }}
            divisionBenchmarks={SAMPLE_BENCHMARKS}
            onSelectPlayer={(player) => selectedPlayers.push(player.id)}
            onOpenShortlistTarget={(target) => openedTargets.push(target.name)}
          />
        </CurrencyProvider>,
      );

      // 1. Mode switch emits league_report_view_changed with view_mode: 'player_leaders'
      fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));
      await waitFor(() => {
        assert.ok(screen.getByTestId('player-leaders-table'));
        assert.ok(screen.getByTestId('player-leaders-summary-card'));
      });
      assert.ok(
        captured.some(
          (entry) =>
            entry.event === 'league_report_view_changed' &&
            entry.properties?.view_mode === 'player_leaders',
        ),
      );

      // 2. Scope, position, min_minutes, and metric filter changes emit league_player_leaders_filtered
      fireEvent.click(screen.getByRole('button', { name: 'External' }));
      fireEvent.click(screen.getByRole('button', { name: 'FWD' }));
      fireEvent.change(screen.getByLabelText('Minimum minutes'), { target: { value: '270' } });
      fireEvent.click(screen.getByRole('button', { name: 'Goals' }));

      const filterEvents = captured.filter(
        (entry) => entry.event === 'league_player_leaders_filtered',
      );
      assert.deepEqual(
        filterEvents.map((entry) => entry.properties?.control),
        ['scope', 'position', 'min_minutes', 'metric'],
      );
      assert.equal(filterEvents[0].properties?.scope, 'external');
      assert.equal(filterEvents[0].properties?.result_count, 1);
      assert.equal(filterEvents[1].properties?.position, 'FWD');
      assert.equal(filterEvents[2].properties?.min_minutes, 270);
      assert.equal(filterEvents[3].properties?.metric, 'top_scorers');

      // 3. Table row drilldown for external target
      const table = screen.getByTestId('player-leaders-table');
      const externalButton = Array.from(
        table.querySelectorAll('button') as Iterable<HTMLButtonElement>,
      ).find((btn) => btn.textContent?.includes('Mateo Silva'));
      assert.ok(externalButton);
      fireEvent.click(externalButton);
      assert.deepEqual(openedTargets, ['Mateo Silva']);

      // 4. Switch to empty result (GK) and click Reset filters
      fireEvent.click(screen.getByRole('button', { name: 'GK' }));
      await waitFor(() => {
        assert.ok(screen.getByTestId('player-leaders-empty'));
      });
      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
      await waitFor(() => {
        assert.ok(screen.getByTestId('player-leaders-table'));
      });

      const resetEvent = captured
        .filter((entry) => entry.event === 'league_player_leaders_filtered')
        .at(-1);
      assert.equal(resetEvent?.properties?.control, 'reset');
      assert.equal(resetEvent?.properties?.scope, 'everyone');
      assert.equal(resetEvent?.properties?.position, 'ALL');
      assert.equal(resetEvent?.properties?.min_minutes, 0);
      assert.equal(resetEvent?.properties?.result_count, 2);

      // 5. Table row drilldown for own-club player and summary card drilldown
      const ownTableButton = Array.from(
        screen
          .getByTestId('player-leaders-table')
          .querySelectorAll('button') as Iterable<HTMLButtonElement>,
      ).find((btn) => btn.textContent?.includes('Oliver Grant'));
      assert.ok(ownTableButton);
      fireEvent.click(ownTableButton);

      const summaryCardButton = Array.from(
        screen
          .getByTestId('player-leaders-summary-card')
          .querySelectorAll('button') as Iterable<HTMLButtonElement>,
      ).find((btn) => btn.textContent?.includes('Oliver Grant'));
      assert.ok(summaryCardButton);
      fireEvent.click(summaryCardButton);
      assert.deepEqual(selectedPlayers, ['pl-own-1', 'pl-own-1']);

      const drilldowns = captured.filter(
        (entry) => entry.event === 'league_player_leaders_drilldown',
      );
      assert.deepEqual(
        drilldowns.map((entry) => ({
          surface: entry.properties?.surface,
          source: entry.properties?.source,
          metric: entry.properties?.metric,
        })),
        [
          { surface: 'table_row', source: 'external', metric: 'top_scorers' },
          { surface: 'table_row', source: 'my_club', metric: 'top_scorers' },
          { surface: 'summary_card', source: 'my_club', metric: 'top_scorers' },
        ],
      );

      // Verify zero PII leaked into captured properties
      const serialized = JSON.stringify(captured);
      assert.equal(serialized.includes('Oliver Grant'), false);
      assert.equal(serialized.includes('Mateo Silva'), false);
      assert.equal(serialized.includes('Albion Rovers'), false);

      // 6. Opt-out suppresses subsequent Player Leaders telemetry
      const countBeforeOptOut = captured.length;
      setUsageSignalsEnabled(false);
      fireEvent.click(screen.getByRole('button', { name: 'My Club' }));
      fireEvent.click(summaryCardButton);
      assert.equal(captured.length, countBeforeOptOut);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('Player Leaders emits no filter telemetry on initial mount or dataset reload, and emits immediately when Reset matches current defaults', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);
    await initTelemetry(
      { posthogKey: 'phc_test_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const strikerA = makePlayer({
      id: 'pl-reload-1',
      name: 'Oliver Grant',
      position: 'ST',
      minutes: 1200,
      goals: 12,
      assists: 4,
      rating: 7.42,
    });
    const strikerB = makePlayer({
      id: 'pl-reload-2',
      name: 'Liam Reid',
      position: 'ST',
      minutes: 900,
      goals: 7,
      assists: 2,
      rating: 7.15,
    });

    const leagueStanding = {
      competitionName: 'Premier League',
      position: 2,
      totalTeams: 16,
      played: 22,
      won: 14,
      drawn: 5,
      lost: 3,
      goalsFor: 44,
      goalsAgainst: 20,
      goalDiff: 24,
      points: 47,
      nextOpponentStanding: null,
      top5: [],
      rows: make16ClubRows().slice(0, 4),
    };

    try {
      const view = render(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="Albion Rovers"
            players={[strikerA]}
            leagueStanding={leagueStanding}
            divisionBenchmarks={SAMPLE_BENCHMARKS}
          />
        </CurrencyProvider>,
      );

      // Switch to Player Leaders (initial mount of LeaguePlayerLeadersView)
      fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));
      await waitFor(() => {
        assert.ok(screen.getByTestId('player-leaders-table'));
      });
      assert.equal(
        captured.filter((entry) => entry.event === 'league_player_leaders_filtered').length,
        0,
        'Initial mount of Player Leaders must not emit league_player_leaders_filtered',
      );

      // Dataset reload (players array changes without any filter click) emits no filter telemetry
      view.rerender(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="Albion Rovers"
            players={[strikerA, strikerB]}
            leagueStanding={leagueStanding}
            divisionBenchmarks={SAMPLE_BENCHMARKS}
          />
        </CurrencyProvider>,
      );
      await waitFor(() => {
        assert.ok(within(screen.getByTestId('player-leaders-table')).getByText('Liam Reid'));
      });
      assert.equal(
        captured.filter((entry) => entry.event === 'league_player_leaders_filtered').length,
        0,
        'Dataset reload without filter interaction must not emit league_player_leaders_filtered',
      );

      // Clicking Reset filters when already at defaults emits telemetry immediately with result.rows.length
      view.unmount();
      const { LeaguePlayerLeadersView } = await import('./LeaguePlayerLeadersView');
      let resetCalls = 0;
      render(
        <LeaguePlayerLeadersView
          players={[strikerA]}
          clubName="Albion Rovers"
          competitionName="Premier League"
          scope="everyone"
          positionGroup="ALL"
          minMinutes={0}
          metric="average_rating"
          result={{
            rows: [],
            totalCandidates: 1,
            ownClubTotal: 1,
            externalTotal: 0,
            hasSeasonStats: true,
            hasExternalComparison: false,
            summary: {
              topWindowSize: 0,
              ownClubInTopCount: 0,
              ownClubTopSharePct: 0,
              ownClubTopRows: [],
            },
          }}
          onScopeChange={() => {}}
          onPositionGroupChange={() => {}}
          onMinMinutesChange={() => {}}
          onMetricChange={() => {}}
          onResetFilters={() => {
            resetCalls += 1;
          }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
      assert.equal(resetCalls, 1);
      const resetEvents = captured.filter(
        (entry) => entry.event === 'league_player_leaders_filtered',
      );
      assert.equal(resetEvents.length, 1);
      assert.deepEqual(resetEvents[0].properties, {
        control: 'reset',
        scope: 'everyone',
        position: 'ALL',
        min_minutes: 0,
        metric: 'average_rating',
        result_count: 0,
        app_version: '1.0.0',
      });
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('WCAG 2.2 SC 2.4.3: LeaguePlayerLeadersView preserves focus on Show more, Show all, and Reset filters', async () => {
    const { LeaguePlayerLeadersView } = await import('./LeaguePlayerLeadersView');
    const makeLeaderPlayers = (count: number) =>
      Array.from({ length: count }, (_, idx) =>
        makePlayer({
          id: `leader-p-${idx + 1}`,
          uid: 5000 + idx,
          name: `Leader Player ${idx + 1}`,
          position: 'STC',
          minutes: 1200,
          rating: Number((9.5 - idx * 0.02).toFixed(2)),
          goals: Math.max(1, 30 - Math.floor(idx / 4)),
        }),
      );

    // 1. Show more (final page) unmounts pagination and hands focus to first newly revealed row action
    const players53 = makeLeaderPlayers(53);
    const viewMore = render(
      <LeaguePlayerLeadersView
        players={players53}
        clubName="Albion Rovers"
        competitionName="Premier Division"
        scope="everyone"
        positionGroup="ALL"
        minMinutes={0}
        metric="average_rating"
        onScopeChange={() => {}}
        onPositionGroupChange={() => {}}
        onMinMinutesChange={() => {}}
        onMetricChange={() => {}}
        onResetFilters={() => {}}
        onSelectPlayer={() => {}}
      />,
    );

    const showMoreBtn = screen.getByRole('button', { name: 'Show 3 more' });
    activateAndAssertFocusPreserved(showMoreBtn, {
      label: 'LeaguePlayerLeadersView Show more (final page)',
      expectTarget: (el) => el.textContent?.includes('Leader Player 51') ?? false,
      expectedDescription: 'first newly revealed leader row action (Leader Player 51)',
    });
    assert.equal(screen.queryByRole('button', { name: 'Show 3 more' }) === null, true);
    viewMore.unmount();

    // 2. Show all unmounts pagination and hands focus to first newly revealed row action
    const players105 = makeLeaderPlayers(105);
    const viewAll = render(
      <LeaguePlayerLeadersView
        players={players105}
        clubName="Albion Rovers"
        competitionName="Premier Division"
        scope="everyone"
        positionGroup="ALL"
        minMinutes={0}
        metric="average_rating"
        onScopeChange={() => {}}
        onPositionGroupChange={() => {}}
        onMinMinutesChange={() => {}}
        onMetricChange={() => {}}
        onResetFilters={() => {}}
        onSelectPlayer={() => {}}
      />,
    );

    const showAllBtn = screen.getByRole('button', { name: 'Show all (105)' });
    activateAndAssertFocusPreserved(showAllBtn, {
      label: 'LeaguePlayerLeadersView Show all',
      expectTarget: (el) => el.textContent?.includes('Leader Player 51') ?? false,
      expectedDescription: 'first newly revealed leader row action (Leader Player 51)',
    });
    assert.equal(screen.queryByRole('button', { name: 'Show all (105)' }) === null, true);
    viewAll.unmount();

    // 3. Reset filters in empty state hands focus to scope control instead of document.body
    let resetClicked = false;
    const viewEmpty = render(
      <LeaguePlayerLeadersView
        players={[players53[0]!]}
        clubName="Albion Rovers"
        competitionName="Premier Division"
        scope="my_club"
        positionGroup="GK"
        minMinutes={900}
        metric="average_rating"
        result={{
          rows: [],
          totalCandidates: 1,
          ownClubTotal: 1,
          externalTotal: 0,
          hasSeasonStats: true,
          hasExternalComparison: false,
          summary: {
            topWindowSize: 0,
            ownClubInTopCount: 0,
            ownClubTopSharePct: 0,
            ownClubTopRows: [],
          },
        }}
        onScopeChange={() => {}}
        onPositionGroupChange={() => {}}
        onMinMinutesChange={() => {}}
        onMetricChange={() => {}}
        onResetFilters={() => {
          resetClicked = true;
        }}
      />,
    );

    const resetBtn = screen.getByRole('button', { name: 'Reset filters' });
    activateAndAssertFocusPreserved(resetBtn, {
      label: 'LeaguePlayerLeadersView Reset filters',
      expectTarget: (el) => el.textContent?.includes('Everyone') ?? false,
      expectedDescription: 'Everyone scope button',
    });
    assert.equal(resetClicked, true);
    viewEmpty.unmount();
  });

  test('inline match-evidence tray opens from W/D/L/GF/GA cells, switches filters, dismisses cleanly, and preserves rival drawer', async () => {
    const rows = make16ClubRows().slice(0, 4);
    // Make row 1 (Kingsport United, uid 102) have 0 draws so we also verify zero-count stays static
    rows[1] = {
      ...rows[1]!,
      won: 2,
      drawn: 0,
      lost: 1,
      goalsFor: 5,
      goalsAgainst: 4,
      goalDifference: 1,
    };
    // Add a row with clubUid: null to verify null-UID rows stay static
    rows.push({
      position: 5,
      clubUid: null,
      clubName: 'Unlinked FC',
      played: 3,
      won: 1,
      drawn: 1,
      lost: 1,
      goalsFor: 3,
      goalsAgainst: 3,
      goalDifference: 0,
      points: 4,
      form: ['W', 'D', 'L'],
    });

    const fixtures = [
      {
        homeClubUid: 101,
        awayClubUid: 102,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2026-12-14',
        played: true,
      },
      {
        homeClubUid: 102,
        awayClubUid: 103,
        homeGoals: 3,
        awayGoals: 1,
        dateIso: '2026-12-07',
        played: true,
      },
      {
        homeClubUid: 104,
        awayClubUid: 102,
        homeGoals: 1,
        awayGoals: 1,
        dateIso: '2026-11-28',
        played: true,
      },
      {
        homeClubUid: 101,
        awayClubUid: 103,
        homeGoals: 0,
        awayGoals: 0,
        dateIso: '2026-11-20',
        played: true,
      },
      // Unplayed future fixture
      {
        homeClubUid: 102,
        awayClubUid: 101,
        homeGoals: null,
        awayGoals: null,
        dateIso: '2026-12-28',
        played: false,
      },
    ];

    const benchmarksWithRival: DivisionBenchmarks = {
      ...SAMPLE_BENCHMARKS,
      clubSummaries: [
        {
          clubUid: 102,
          clubName: 'Kingsport United',
          reputation: 7500,
          squadValue: 80_000_000,
          weeklyWageBill: 450_000,
          avgAge: 25.1,
          playerCount: 1,
          roster: [
            {
              uid: 9001,
              name: 'Rival Striker',
              position: 'ST (C)',
              positionGroup: 'FWD',
              age: 24,
              wagePw: 35_000,
              contractEnd: '2028-06-30',
              keyAttributes: [{ key: 'finishing', label: 'Finishing', value: 16 }],
            },
          ],
        },
      ],
    };

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Albion Rovers"
          clubUid={101}
          players={[makePlayer({ id: 'p1', name: 'Test GK', position: 'GK' })]}
          leagueStanding={{
            competitionName: 'Premier Division',
            position: 1,
            totalTeams: 5,
            played: 12,
            won: 9,
            drawn: 2,
            lost: 1,
            goalsFor: 26,
            goalsAgainst: 10,
            goalDiff: 16,
            points: 29,
            nextOpponentStanding: null,
            top5: [],
            rows,
            fixtures,
          }}
          divisionBenchmarks={benchmarksWithRival}
          competitionRules={SAMPLE_RULES}
        />
      </CurrencyProvider>,
    );

    // Zero-count stat (Kingsport United 0 draws) and null-UID row (Unlinked FC) must NOT be buttons
    assert.equal(
      screen.queryByRole('button', { name: /draws for Kingsport United/i }) === null,
      true,
    );
    assert.equal(screen.queryByRole('button', { name: /Unlinked FC/i }) === null, true);

    // Click Kingsport United's GA cell (4 goals against)
    const gaBtn = screen.getByRole('button', { name: '4 goals against for Kingsport United' });
    assert.equal(gaBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(gaBtn);

    const tray = await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
    assert.equal(gaBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(
      within(tray).getByRole('heading', {
        name: /Kingsport United · Goals Against \(4 in 3 matches\)/,
      }),
    );
    assert.ok(within(tray).getByText('14 Dec'));
    assert.ok(within(tray).getByText('Albion Rovers'));
    assert.ok(within(tray).getByText('2\u20131'));

    // Switch filter pills inside the tray without closing (All, GF, L, W)
    fireEvent.click(within(tray).getByRole('button', { name: 'All (3)' }));
    assert.ok(within(tray).getByRole('heading', { name: /Kingsport United · All Matches \(3\)/ }));

    fireEvent.click(within(tray).getByRole('button', { name: 'GF (5)' }));
    assert.ok(
      within(tray).getByRole('heading', {
        name: /Kingsport United · Goals For \(5 in 3 matches\)/,
      }),
    );

    fireEvent.click(within(tray).getByRole('button', { name: 'L (1)' }));
    assert.ok(within(tray).getByRole('heading', { name: /Kingsport United · Losses \(1\)/ }));

    const winsPill = within(tray).getByRole('button', { name: 'W (1)' });
    fireEvent.click(winsPill);
    assert.equal(winsPill.getAttribute('aria-pressed'), 'true');
    assert.ok(within(tray).getByRole('heading', { name: /Kingsport United · Wins \(1\)/ }));
    assert.ok(within(tray).getByText('FC Northbridge'));
    assert.equal(within(tray).queryByText('Albion Rovers') === null, true);

    // Switch to another club's stat cell in place (Albion Rovers draws)
    const albionDrawBtn = screen.getByRole('button', { name: '2 draws for Albion Rovers' });
    fireEvent.click(albionDrawBtn);
    assert.equal(albionDrawBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(within(tray).getByRole('heading', { name: /Albion Rovers · Draws \(1\)/ }));

    // Empty filter inside tray (Albion Rovers has 0 losses in fixtures)
    fireEvent.click(within(tray).getByRole('button', { name: 'L (0)' }));
    assert.ok(
      within(tray).getByText(/No played league matches found for Albion Rovers under Losses\./),
    );

    // Click Albion Rovers draws again so it's active, then click once more to toggle closed
    fireEvent.click(albionDrawBtn);
    assert.equal(albionDrawBtn.getAttribute('aria-pressed'), 'true');
    fireEvent.click(albionDrawBtn);
    assert.equal(screen.queryByTestId('league-match-evidence-tray') === null, true);
    assert.equal(albionDrawBtn.getAttribute('aria-pressed'), 'false');

    // Reopen and close via Escape key
    fireEvent.click(gaBtn);
    await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByTestId('league-match-evidence-tray') === null, true);

    // Reopen and close via tray close button
    fireEvent.click(gaBtn);
    const trayReopened = await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
    fireEvent.click(within(trayReopened).getByTestId('close-match-evidence-btn'));
    assert.equal(screen.queryByTestId('league-match-evidence-tray') === null, true);

    // Reopen, switch viewMode to 'All' (stays open), then to 'Finances' (dismisses)
    fireEvent.click(gaBtn);
    await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    assert.equal(screen.queryByTestId('league-match-evidence-tray') !== null, true);
    fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
    assert.equal(screen.queryByTestId('league-match-evidence-tray') === null, true);

    // Switch back to Standings and confirm rival club-name button still opens RivalSquadDrawer
    fireEvent.click(screen.getByRole('button', { name: 'Standings' }));
    const rivalBtn = screen.getByRole('button', { name: 'Inspect Kingsport United rival squad' });
    fireEvent.click(rivalBtn);
    await waitFor(() => screen.getByText('Rival Striker'));

    view.unmount();
  });

  test('scrolls evidence tray into view on stat-cell activation (smooth vs reduced-motion), wraps heading on mobile, and pins Club column in Standings mode', async () => {
    const rows = [
      ...make16ClubRows().slice(0, 3),
      {
        position: 4,
        clubUid: 104,
        clubName: 'Wolverhampton Wanderers',
        played: 12,
        won: 5,
        drawn: 2,
        lost: 5,
        goalsFor: 16,
        goalsAgainst: 20,
        goalDifference: -4,
        points: 17,
        form: ['L', 'W', 'D', 'L', 'W'],
      },
    ];
    const fixtures = [
      {
        homeClubUid: 101,
        awayClubUid: 104,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2026-12-14',
        played: true,
      },
      {
        homeClubUid: 104,
        awayClubUid: 102,
        homeGoals: 1,
        awayGoals: 3,
        dateIso: '2026-12-07',
        played: true,
      },
    ];

    const scrollCalls: Array<{
      arg: ScrollIntoViewOptions | boolean | undefined;
      testId: string | null;
    }> = [];
    const htmlProto = harness.window.HTMLElement.prototype;
    const hadOwnScrollIntoView = Object.prototype.hasOwnProperty.call(htmlProto, 'scrollIntoView');
    const origScrollIntoView = htmlProto.scrollIntoView;
    const origMatchMedia = window.matchMedia;
    let reducedMotion = false;

    htmlProto.scrollIntoView = function (this: HTMLElement, arg?: ScrollIntoViewOptions | boolean) {
      scrollCalls.push({ arg, testId: this.getAttribute('data-testid') });
    };
    window.matchMedia = ((query: string) =>
      ({
        matches: query === '(prefers-reduced-motion: reduce)' ? reducedMotion : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia;

    try {
      const view = render(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="Albion Rovers"
            clubUid={101}
            players={[makePlayer({ id: 'p1', name: 'Test GK', position: 'GK' })]}
            leagueStanding={{
              competitionName: 'Premier Division',
              position: 1,
              totalTeams: 4,
              played: 12,
              won: 9,
              drawn: 2,
              lost: 1,
              goalsFor: 26,
              goalsAgainst: 10,
              goalDiff: 16,
              points: 29,
              nextOpponentStanding: null,
              top5: [],
              rows,
              fixtures,
            }}
            divisionBenchmarks={SAMPLE_BENCHMARKS}
            competitionRules={SAMPLE_RULES}
          />
        </CurrencyProvider>,
      );

      // Standings mode pins Club with left-0, responsive mobile width, mobile right border, and opaque bg-slate-900
      const standingsClubHeader = screen.getByRole('columnheader', { name: 'Club' });
      const standingsHeaderTokens = standingsClubHeader.className.split(/\s+/);
      assert.ok(standingsHeaderTokens.includes('sticky'));
      assert.ok(standingsHeaderTokens.includes('left-0'));
      assert.ok(!standingsHeaderTokens.includes('sm:left-16'));
      assert.ok(standingsHeaderTokens.includes('w-[min(10rem,48vw)]'));
      assert.ok(standingsHeaderTokens.includes('min-w-[min(8.25rem,46vw)]'));
      assert.ok(standingsHeaderTokens.includes('max-w-[48vw]'));
      assert.ok(!standingsHeaderTokens.includes('w-[132px]'));
      assert.ok(standingsHeaderTokens.includes('sm:w-auto'));
      assert.ok(standingsHeaderTokens.includes('sm:min-w-0'));
      assert.ok(standingsHeaderTokens.includes('sm:max-w-none'));
      assert.ok(standingsHeaderTokens.includes('border-r'));
      assert.ok(standingsHeaderTokens.includes('border-slate-800'));
      assert.ok(standingsHeaderTokens.includes('sm:border-r-0'));

      const firstBodyRow = screen.getAllByRole('row')[1];
      const standingsClubCell = firstBodyRow.querySelector('th[scope="row"]') as HTMLElement | null;
      assert.ok(standingsClubCell, 'Expected Club cell to render as <th scope="row">');
      const standingsCellTokens = standingsClubCell.className.split(/\s+/);
      assert.ok(standingsCellTokens.includes('sticky'));
      assert.ok(standingsCellTokens.includes('left-0'));
      assert.ok(standingsCellTokens.includes('bg-slate-900'));
      assert.ok(standingsCellTokens.includes('w-[min(10rem,48vw)]'));
      assert.ok(!standingsCellTokens.includes('w-[132px]'));
      assert.ok(standingsCellTokens.includes('border-r'));
      assert.ok(standingsCellTokens.includes('border-slate-800'));
      assert.ok(standingsCellTokens.includes('sm:border-r-0'));
      const standingsInnerFlex = standingsClubCell.firstElementChild as HTMLElement | null;
      assert.ok(standingsInnerFlex);
      const standingsInnerTokens = standingsInnerFlex.className.split(/\s+/);
      assert.ok(standingsInnerTokens.includes('flex-wrap'));
      assert.ok(standingsInnerTokens.includes('sm:flex-nowrap'));
      assert.ok(standingsInnerTokens.includes('w-full'));
      assert.ok(standingsInnerTokens.includes('max-w-full'));
      assert.ok(!standingsInnerTokens.includes('max-w-[116px]'));
      const yourClubBadgeSpan = within(standingsClubCell).getByText('Your Club');
      assert.ok(yourClubBadgeSpan.className.split(/\s+/).includes('sr-only'));
      assert.ok(yourClubBadgeSpan.className.split(/\s+/).includes('2xl:not-sr-only'));
      assert.equal(yourClubBadgeSpan.parentElement?.getAttribute('title'), 'Your Club');
      const compactYouSpan = within(standingsClubCell).getByText('You');
      assert.ok(compactYouSpan.className.split(/\s+/).includes('2xl:hidden'));
      assert.equal(compactYouSpan.getAttribute('aria-hidden'), 'true');

      // Activating a stat cell scrolls the scroll-mt-20 wrapper once the lazy tray mounts
      const wolvesGaBtn = screen.getByRole('button', {
        name: '20 goals against for Wolverhampton Wanderers',
      });
      fireEvent.click(wolvesGaBtn);

      const container = screen.getByTestId('league-match-evidence-container');
      assert.ok(container.className.split(/\s+/).includes('scroll-mt-20'));

      const tray = await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
      await waitFor(() => {
        assert.equal(scrollCalls.length, 1);
      });
      assert.equal(scrollCalls[0].testId, 'league-match-evidence-container');
      assert.deepEqual(scrollCalls[0].arg, { behavior: 'smooth', block: 'start' });

      // R946: Match evidence table region caps vertical height and pins thead
      const evidenceTable = within(tray).getByRole('table');
      const evidenceScroller = evidenceTable.parentElement;
      assert.ok(evidenceScroller, 'Expected ScrollableTableRegion wrapper around evidence table');
      const scrollerTokens = evidenceScroller.className.split(/\s+/);
      assert.ok(scrollerTokens.includes('max-h-[420px]'));
      assert.ok(scrollerTokens.includes('overflow-y-auto'));
      assert.ok(scrollerTokens.includes('overflow-x-auto'));
      const evidenceThead = evidenceTable.querySelector('thead');
      assert.ok(evidenceThead, 'Expected thead in match evidence table');
      const theadTokens = evidenceThead.className.split(/\s+/);
      assert.ok(theadTokens.includes('sticky'));
      assert.ok(theadTokens.includes('top-0'));
      assert.ok(theadTokens.includes('z-10'));
      assert.ok(theadTokens.includes('bg-slate-900/95'));
      assert.ok(theadTokens.includes('backdrop-blur-xs'));
      const heading = within(tray).getByRole('heading', {
        name: /Wolverhampton Wanderers · Goals Against/,
      });
      const headingTokens = heading.className.split(/\s+/);
      assert.ok(headingTokens.includes('whitespace-normal'));
      assert.ok(headingTokens.includes('break-words'));
      assert.ok(headingTokens.includes('leading-snug'));
      assert.ok(headingTokens.includes('sm:truncate'));
      assert.ok(!headingTokens.includes('truncate'));

      const headingWrapper = heading.parentElement;
      assert.ok(headingWrapper);
      assert.ok(headingWrapper.className.split(/\s+/).includes('items-start'));
      const accentBar = headingWrapper.querySelector('span[aria-hidden="true"]');
      assert.ok(accentBar);
      assert.ok(accentBar.className.split(/\s+/).includes('mt-0.5'));

      // Clicking internal filter pills does NOT re-scroll
      fireEvent.click(within(tray).getByRole('button', { name: 'All (2)' }));
      assert.equal(scrollCalls.length, 1);
      fireEvent.click(within(tray).getByRole('button', { name: 'GF (2)' }));
      assert.equal(scrollCalls.length, 1);

      // Under prefers-reduced-motion: reduce, switching to another stat cell scrolls with behavior: 'auto'
      reducedMotion = true;
      const albionWonBtn = screen.getByRole('button', { name: '9 wins for Albion Rovers' });
      fireEvent.click(albionWonBtn);
      assert.equal(scrollCalls.length, 2);
      assert.deepEqual(scrollCalls[1].arg, { behavior: 'auto', block: 'start' });

      // Toggling the active stat cell closed does NOT trigger another scroll
      fireEvent.click(albionWonBtn);
      assert.equal(screen.queryByTestId('league-match-evidence-tray'), null);
      assert.equal(scrollCalls.length, 2);

      // Close button restores focus to triggering stat cell
      fireEvent.click(wolvesGaBtn);
      const trayAfterReopen = await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
      assert.equal(scrollCalls.length, 3);
      fireEvent.click(within(trayAfterReopen).getByTestId('close-match-evidence-btn'));
      assert.equal(screen.queryByTestId('league-match-evidence-tray'), null);
      await waitFor(() => {
        assert.equal(document.activeElement, wolvesGaBtn);
      });

      // Escape key also restores focus to triggering stat cell
      fireEvent.click(albionWonBtn);
      await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
      fireEvent.keyDown(window, { key: 'Escape' });
      assert.equal(screen.queryByTestId('league-match-evidence-tray'), null);
      await waitFor(() => {
        assert.equal(document.activeElement, albionWonBtn);
      });

      // Switching to All mode preserves dual-sticky Pos + Club (left-0 sm:left-16) and responsive wrapping cell
      fireEvent.click(screen.getByRole('button', { name: 'All' }));
      const allClubHeader = screen.getByRole('columnheader', { name: 'Club' });
      const allHeaderTokens = allClubHeader.className.split(/\s+/);
      assert.ok(allHeaderTokens.includes('sticky'));
      assert.ok(allHeaderTokens.includes('left-0'));
      assert.ok(allHeaderTokens.includes('sm:left-16'));
      assert.ok(allHeaderTokens.includes('w-[min(10rem,48vw)]'));
      assert.ok(!allHeaderTokens.includes('w-[132px]'));
      assert.ok(!allHeaderTokens.includes('sm:border-r-0'));
      const allFirstBodyRow = screen.getAllByRole('row')[1];
      const allClubCell = allFirstBodyRow.querySelector('th[scope="row"]') as HTMLElement | null;
      assert.ok(allClubCell);
      const allInnerFlex = allClubCell.firstElementChild as HTMLElement | null;
      assert.ok(allInnerFlex);
      assert.ok(allInnerFlex.className.split(/\s+/).includes('flex-wrap'));
      assert.ok(allInnerFlex.className.split(/\s+/).includes('max-w-full'));

      // Switching to Finances keeps Club non-sticky
      fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
      const financesClubHeader = screen.getByRole('columnheader', { name: 'Club' });
      const financesHeaderTokens = financesClubHeader.className.split(/\s+/);
      assert.ok(!financesHeaderTokens.includes('left-0'));
      assert.ok(!financesHeaderTokens.includes('w-[min(10rem,48vw)]'));

      view.unmount();
    } finally {
      if (hadOwnScrollIntoView) {
        htmlProto.scrollIntoView = origScrollIntoView;
      } else {
        delete (htmlProto as { scrollIntoView?: unknown }).scrollIntoView;
      }
      window.matchMedia = origMatchMedia;
    }
  });

  test('W/D/L/GF/GA cells stay plain static text when leagueStanding.fixtures is missing or empty', () => {
    const rows = make16ClubRows().slice(0, 3);
    const view = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Albion Rovers"
          clubUid={101}
          players={[makePlayer({ id: 'p1', name: 'Test GK', position: 'GK' })]}
          leagueStanding={{
            competitionName: 'Premier Division',
            position: 1,
            totalTeams: 3,
            played: 12,
            won: 9,
            drawn: 2,
            lost: 1,
            goalsFor: 26,
            goalsAgainst: 10,
            goalDiff: 16,
            points: 29,
            nextOpponentStanding: null,
            top5: [],
            rows,
            fixtures: [],
          }}
          divisionBenchmarks={SAMPLE_BENCHMARKS}
          competitionRules={SAMPLE_RULES}
        />
      </CurrencyProvider>,
    );

    assert.equal(
      screen.queryByRole('button', { name: /(wins|draws|losses|goals for|goals against) for/i }) ===
        null,
      true,
    );
    view.unmount();
  });

  test('R919: excludes clubs with only negative-score sentinel fixtures from clickable match-evidence cells while keeping 0-0 clubs clickable', () => {
    const rows = make16ClubRows().slice(0, 4);
    const view = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Albion Rovers"
          clubUid={101}
          players={[makePlayer({ id: 'p1', name: 'Test GK', position: 'GK' })]}
          leagueStanding={{
            competitionName: 'Premier Division',
            position: 1,
            totalTeams: 4,
            played: 12,
            won: 9,
            drawn: 2,
            lost: 1,
            goalsFor: 26,
            goalsAgainst: 10,
            goalDiff: 16,
            points: 29,
            nextOpponentStanding: null,
            top5: [],
            rows,
            fixtures: [
              // Valid 0-0 draw between Albion Rovers (101) and Kingsport United (102)
              {
                homeClubUid: 101,
                awayClubUid: 102,
                homeGoals: 0,
                awayGoals: 0,
                dateIso: '2026-12-10',
                played: true,
              },
              // Negative sentinel fixture between FC Northbridge (103) and Portside Athletic (104)
              {
                homeClubUid: 103,
                awayClubUid: 104,
                homeGoals: -1,
                awayGoals: -1,
                dateIso: '2026-12-11',
                played: true,
              },
            ],
          }}
          divisionBenchmarks={SAMPLE_BENCHMARKS}
          competitionRules={SAMPLE_RULES}
        />
      </CurrencyProvider>,
    );

    // Clubs 101 & 102 have a valid 0-0 fixture -> stat cells are interactive buttons
    assert.ok(screen.getByRole('button', { name: /wins for Albion Rovers/i }));
    assert.ok(screen.getByRole('button', { name: /wins for Kingsport United/i }));

    // Clubs 103 & 104 only appear in a negative-score sentinel fixture -> stat cells stay static
    assert.equal(
      screen.queryByRole('button', {
        name: /(wins|draws|losses|goals for|goals against) for FC Northbridge/i,
      }) === null,
      true,
    );
    assert.equal(
      screen.queryByRole('button', {
        name: /(wins|draws|losses|goals for|goals against) for Portside Athletic/i,
      }) === null,
      true,
    );

    view.unmount();
  });

  test('R941: emits league_match_evidence_interacted on open, switch, filter, and close without no-ops, auto-clears, or PII', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_r941_match_evidence_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const rows: LeagueTableRow[] = [
        {
          position: 1,
          clubUid: 101,
          clubName: 'Albion Rovers',
          played: 3,
          won: 2,
          drawn: 1,
          lost: 0,
          goalsFor: 6,
          goalsAgainst: 2,
          goalDifference: 4,
          points: 7,
          form: ['W', 'D', 'W'],
        },
        {
          position: 2,
          clubUid: 102,
          clubName: 'Kingsport United',
          played: 3,
          won: 1,
          drawn: 1,
          lost: 1,
          goalsFor: 4,
          goalsAgainst: 4,
          goalDifference: 0,
          points: 4,
          form: ['L', 'D', 'W'],
        },
        {
          position: 3,
          clubUid: 103,
          clubName: 'FC Northbridge',
          played: 3,
          won: 1,
          drawn: 0,
          lost: 2,
          goalsFor: 3,
          goalsAgainst: 5,
          goalDifference: -2,
          points: 3,
          form: ['W', 'L', 'L'],
        },
      ];

      const view = render(
        <CurrencyProvider currencySymbol="£">
          <LeagueReportPanel
            clubName="Albion Rovers"
            clubUid={101}
            players={[makePlayer({ id: 'p1', name: 'Test GK', position: 'GK' })]}
            leagueStanding={{
              competitionName: 'Premier League',
              position: 1,
              totalTeams: 3,
              played: 3,
              won: 2,
              drawn: 1,
              lost: 0,
              goalsFor: 6,
              goalsAgainst: 2,
              goalDiff: 4,
              points: 7,
              nextOpponentStanding: {
                position: 2,
                clubName: 'Kingsport United',
                played: 3,
                points: 4,
                goalDiff: 0,
              },
              top5: [],
              rows,
              fixtures: [
                {
                  homeClubUid: 101,
                  awayClubUid: 102,
                  homeGoals: 2,
                  awayGoals: 1,
                  dateIso: '2026-12-10',
                  played: true,
                },
                {
                  homeClubUid: 102,
                  awayClubUid: 103,
                  homeGoals: 2,
                  awayGoals: 1,
                  dateIso: '2026-12-14',
                  played: true,
                },
                {
                  homeClubUid: 103,
                  awayClubUid: 101,
                  homeGoals: 1,
                  awayGoals: 2,
                  dateIso: '2026-12-18',
                  played: true,
                },
              ],
            }}
            divisionBenchmarks={SAMPLE_BENCHMARKS}
            competitionRules={SAMPLE_RULES}
          />
        </CurrencyProvider>,
      );

      const evidenceEvents = () =>
        captured.filter((entry) => entry.event === 'league_match_evidence_interacted');

      // 1. Open on managed club (Albion Rovers, club_role: 'managed')
      const managedWinsBtn = screen.getByRole('button', { name: '2 wins for Albion Rovers' });
      fireEvent.click(managedWinsBtn);
      const tray = await waitFor(() => screen.getByTestId('league-match-evidence-tray'));

      // 2. Click already-active W pill -> no-op (zero events)
      fireEvent.click(within(tray).getByRole('button', { name: /^W \(/ }));

      // 3. Switch filter pill inside tray to All -> filtered via tray_pill
      fireEvent.click(within(tray).getByRole('button', { name: /^All \(/ }));

      // 4. Switch to next opponent stat cell (Kingsport United, club_role: 'next_opponent')
      const nextOppGaBtn = screen.getByRole('button', {
        name: '4 goals against for Kingsport United',
      });
      fireEvent.click(nextOppGaBtn);

      // 5. Switch to other club stat cell (FC Northbridge, club_role: 'other')
      const otherGfBtn = screen.getByRole('button', { name: '3 goals for for FC Northbridge' });
      fireEvent.click(otherGfBtn);

      // 6. Toggle same stat cell closed -> closed via stat_cell
      fireEvent.click(otherGfBtn);
      assert.equal(screen.queryByTestId('league-match-evidence-tray') === null, true);

      // 7. Reopen and close via close button -> closed via close_button
      fireEvent.click(nextOppGaBtn);
      const trayReopened = await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
      fireEvent.click(within(trayReopened).getByTestId('close-match-evidence-btn'));
      assert.equal(screen.queryByTestId('league-match-evidence-tray') === null, true);

      // 8. Reopen and close via Escape key -> closed via escape_key
      fireEvent.click(managedWinsBtn);
      await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
      fireEvent.keyDown(window, { key: 'Escape' });
      assert.equal(screen.queryByTestId('league-match-evidence-tray') === null, true);

      // 9. Reopen and switch viewMode to Finances -> automatic clear emits ZERO match evidence events
      fireEvent.click(managedWinsBtn);
      await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
      const countBeforeAutoClear = evidenceEvents().length;
      fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
      assert.equal(screen.queryByTestId('league-match-evidence-tray') === null, true);
      assert.equal(evidenceEvents().length, countBeforeAutoClear);

      assert.deepEqual(
        evidenceEvents().map((entry) => entry.properties),
        [
          {
            app_version: '1.0.0',
            action: 'opened',
            filter: 'won',
            club_role: 'managed',
            source: 'stat_cell',
          },
          {
            app_version: '1.0.0',
            action: 'filtered',
            filter: 'all',
            club_role: 'managed',
            source: 'tray_pill',
          },
          {
            app_version: '1.0.0',
            action: 'switched',
            filter: 'goalsAgainst',
            club_role: 'next_opponent',
            source: 'stat_cell',
          },
          {
            app_version: '1.0.0',
            action: 'switched',
            filter: 'goalsFor',
            club_role: 'other',
            source: 'stat_cell',
          },
          {
            app_version: '1.0.0',
            action: 'closed',
            filter: 'goalsFor',
            club_role: 'other',
            source: 'stat_cell',
          },
          {
            app_version: '1.0.0',
            action: 'opened',
            filter: 'goalsAgainst',
            club_role: 'next_opponent',
            source: 'stat_cell',
          },
          {
            app_version: '1.0.0',
            action: 'closed',
            filter: 'goalsAgainst',
            club_role: 'next_opponent',
            source: 'close_button',
          },
          {
            app_version: '1.0.0',
            action: 'opened',
            filter: 'won',
            club_role: 'managed',
            source: 'stat_cell',
          },
          {
            app_version: '1.0.0',
            action: 'closed',
            filter: 'won',
            club_role: 'managed',
            source: 'escape_key',
          },
          {
            app_version: '1.0.0',
            action: 'opened',
            filter: 'won',
            club_role: 'managed',
            source: 'stat_cell',
          },
        ],
      );

      // Zero club, opponent, or player names in telemetry payloads
      const serialized = JSON.stringify(evidenceEvents());
      assert.equal(serialized.includes('Albion'), false);
      assert.equal(serialized.includes('Kingsport'), false);
      assert.equal(serialized.includes('Northbridge'), false);

      view.unmount();
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R944: sorting standings with LeagueMatchEvidenceTray open adds/removes 0 keydown listeners and skips tray re-renders', async () => {
    const { LeagueMatchEvidenceTray } = await import('./LeagueMatchEvidenceTray');
    type MemoComponentLike = {
      $$typeof?: symbol;
      type?: (props: Record<string, unknown>) => React.ReactNode;
    };
    const memoTray = LeagueMatchEvidenceTray as unknown as MemoComponentLike;
    assert.equal(memoTray.$$typeof, Symbol.for('react.memo'));
    const originalTrayFn = memoTray.type!;
    let trayRenderCount = 0;
    memoTray.type = (props: Record<string, unknown>) => {
      trayRenderCount += 1;
      return originalTrayFn(props);
    };

    const originalAdd = window.addEventListener.bind(window);
    const originalRemove = window.removeEventListener.bind(window);
    let keydownAdds = 0;
    let keydownRemoves = 0;
    let trackingListeners = false;

    window.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      if (trackingListeners && type === 'keydown') {
        keydownAdds += 1;
      }
      return originalAdd(type, listener, options);
    }) as typeof window.addEventListener;

    window.removeEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ) => {
      if (trackingListeners && type === 'keydown') {
        keydownRemoves += 1;
      }
      return originalRemove(type, listener, options);
    }) as typeof window.removeEventListener;

    try {
      const r944Rows = [
        {
          position: 1,
          clubUid: 101,
          clubName: 'Albion Rovers',
          played: 3,
          won: 2,
          drawn: 1,
          lost: 0,
          goalsFor: 6,
          goalsAgainst: 2,
          goalDifference: 4,
          points: 7,
          form: ['W', 'W', 'D'] as Array<'W' | 'D' | 'L'>,
        },
        {
          position: 2,
          clubUid: 102,
          clubName: 'Kingsport United',
          played: 3,
          won: 1,
          drawn: 1,
          lost: 1,
          goalsFor: 4,
          goalsAgainst: 4,
          goalDifference: 0,
          points: 4,
          form: ['L', 'W', 'D'] as Array<'W' | 'D' | 'L'>,
        },
        {
          position: 3,
          clubUid: 103,
          clubName: 'Northbridge City',
          played: 3,
          won: 1,
          drawn: 0,
          lost: 2,
          goalsFor: 3,
          goalsAgainst: 5,
          goalDifference: -2,
          points: 3,
          form: ['W', 'L', 'L'] as Array<'W' | 'D' | 'L'>,
        },
      ];
      const view = render(
        <CurrencyProvider currencySymbol="€">
          <LeagueReportPanel
            clubName="Albion Rovers"
            clubUid={101}
            players={[]}
            leagueStanding={{
              competitionName: 'Premier League',
              position: 1,
              totalTeams: 3,
              played: 3,
              won: 2,
              drawn: 1,
              lost: 0,
              goalsFor: 6,
              goalsAgainst: 2,
              goalDiff: 4,
              points: 7,
              top5: [],
              nextOpponentStanding: null,
              rows: r944Rows,
              fixtures: [
                {
                  homeClubUid: 101,
                  awayClubUid: 102,
                  homeGoals: 2,
                  awayGoals: 1,
                  dateIso: '2026-12-10',
                  played: true,
                },
                {
                  homeClubUid: 102,
                  awayClubUid: 103,
                  homeGoals: 2,
                  awayGoals: 1,
                  dateIso: '2026-12-14',
                  played: true,
                },
                {
                  homeClubUid: 103,
                  awayClubUid: 101,
                  homeGoals: 1,
                  awayGoals: 2,
                  dateIso: '2026-12-18',
                  played: true,
                },
              ],
            }}
            divisionBenchmarks={SAMPLE_BENCHMARKS}
            competitionRules={SAMPLE_RULES}
          />
        </CurrencyProvider>,
      );

      // Open the match evidence tray
      fireEvent.click(screen.getByRole('button', { name: '2 wins for Albion Rovers' }));
      await waitFor(() => screen.getByTestId('league-match-evidence-tray'));
      assert.equal(trayRenderCount, 1);

      // Start tracking keydown listener churn and re-renders during 10 standings sorts
      trackingListeners = true;
      const sortBtn = screen.getByRole('button', { name: 'Pts' });
      for (let i = 0; i < 10; i += 1) {
        fireEvent.click(sortBtn);
      }

      assert.equal(
        keydownAdds,
        0,
        `Expected 0 window keydown addEventListener calls during standings sorts, got ${keydownAdds}`,
      );
      assert.equal(
        keydownRemoves,
        0,
        `Expected 0 window keydown removeEventListener calls during standings sorts, got ${keydownRemoves}`,
      );
      assert.equal(
        trayRenderCount,
        1,
        `Expected LeagueMatchEvidenceTray to stay at 1 render during standings sorts, got ${trayRenderCount}`,
      );

      view.unmount();
    } finally {
      memoTray.type = originalTrayFn;
      window.addEventListener = originalAdd;
      window.removeEventListener = originalRemove;
    }
  });

  test('R944: Bargain Markets windows 80 leagues to initial page, expands with Show more / Show all, and resets on filter or query change', () => {
    harness.matchMedia.setMatches(() => false);
    const leagues = Array.from({ length: 80 }, (_, idx) => ({
      competitionId: 1000 + idx,
      competitionName:
        idx === 0 ? 'Managed Division' : `Scout League ${String(idx).padStart(2, '0')}`,
      nationName: idx % 2 === 0 ? 'Belgium' : 'Portugal',
      isManagedLeague: idx === 0,
      pricedPlayers: 120 + idx,
      medianValueRatio: 10_000 + idx * 500,
      medianTransferValue: 500_000 + idx * 25_000,
      medianWeeklyWage: 3_000 + idx * 100,
      byPositionGroup: {
        GK: {
          pricedPlayers: 15,
          medianValueRatio: 9_000 + idx * 400,
          medianTransferValue: 400_000 + idx * 10_000,
          medianWeeklyWage: 2_500 + idx * 50,
        },
        DEF: {
          pricedPlayers: 35,
          medianValueRatio: 10_000 + idx * 450,
          medianTransferValue: 450_000 + idx * 15_000,
          medianWeeklyWage: 2_800 + idx * 75,
        },
        MID: {
          pricedPlayers: 40,
          medianValueRatio: 11_000 + idx * 500,
          medianTransferValue: 550_000 + idx * 20_000,
          medianWeeklyWage: 3_200 + idx * 80,
        },
        FWD: {
          pricedPlayers: 30,
          medianValueRatio: 12_000 + idx * 550,
          medianTransferValue: 650_000 + idx * 25_000,
          medianWeeklyWage: 3_500 + idx * 90,
        },
      },
    }));

    const view = render(
      <CurrencyProvider currencySymbol="€">
        <LeagueReportPanel
          clubName="Albion Rovers"
          clubUid={101}
          players={[]}
          leagueStanding={{
            competitionName: 'Managed Division',
            position: 1,
            totalTeams: 2,
            played: 1,
            won: 1,
            drawn: 0,
            lost: 0,
            goalsFor: 2,
            goalsAgainst: 0,
            goalDiff: 2,
            points: 3,
            top5: [],
            nextOpponentStanding: null,
            rows: [
              {
                position: 1,
                clubUid: 101,
                clubName: 'Albion Rovers',
                played: 1,
                won: 1,
                drawn: 0,
                lost: 0,
                goalsFor: 2,
                goalsAgainst: 0,
                goalDifference: 2,
                points: 3,
                form: ['W'],
              },
            ],
          }}
          divisionBenchmarks={null}
          crossLeagueValueIndex={{
            managedCompetitionId: 1000,
            minPricedPlayers: 30,
            totalQualifyingLeagues: 80,
            totalPricedPlayers: 12_000,
            leagues,
          }}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Bargain Markets' }));
    const tableWrap = screen.getByTestId('bargain-markets-table');
    const getRowCount = () => tableWrap.querySelectorAll('tbody tr').length;

    // Initial desktop window shows 25 of 80 leagues
    assert.equal(getRowCount(), 25);
    assert.ok(screen.getByTestId('bargain-markets-pagination'));
    assert.ok(screen.getByText('Showing 25 of 80 qualifying leagues'));

    // Click "Show 25 more" -> 50 rows
    fireEvent.click(screen.getByRole('button', { name: 'Show 25 more' }));
    assert.equal(getRowCount(), 50);

    // Click "Show all (80)" -> 80 rows and footer disappears
    fireEvent.click(screen.getByRole('button', { name: 'Show all (80)' }));
    assert.equal(getRowCount(), 80);
    assert.equal(screen.queryByTestId('bargain-markets-pagination'), null);

    // Changing position filter resets window back to 25
    fireEvent.click(screen.getByRole('button', { name: 'DEF' }));
    assert.equal(getRowCount(), 25);

    // Expand again, then change search query -> resets window
    fireEvent.click(screen.getByRole('button', { name: 'Show 25 more' }));
    assert.equal(getRowCount(), 50);
    const searchInput = screen.getByRole('searchbox', { name: 'Filter leagues or nations' });
    fireEvent.change(searchInput, { target: { value: 'Belgium' } });
    // 40 Belgian leagues match, windowed back to 25
    assert.equal(getRowCount(), 25);
    assert.ok(screen.getByText('Showing 25 of 40 qualifying leagues'));

    view.unmount();
  });

  test('R946/R953: uses full-width lg:col-span-12 with 2-column Squad Benchmarks across non-Bargain-Markets tabs, keeps Bargain Markets 8/4 split, and merges split + incoming contract strip', () => {
    const rows = make16ClubRows();
    const leagueStanding: DecodedFmSavePayload['leagueStanding'] = {
      competitionName: 'Premier Division',
      position: 3,
      totalTeams: 16,
      played: 12,
      won: 8,
      drawn: 1,
      lost: 3,
      goalsFor: 23,
      goalsAgainst: 12,
      goalDiff: 11,
      points: 25,
      homeSplit: {
        played: 6,
        won: 5,
        drawn: 1,
        lost: 0,
        goalsFor: 14,
        goalsAgainst: 4,
        points: 16,
      },
      awaySplit: { played: 6, won: 3, drawn: 0, lost: 3, goalsFor: 9, goalsAgainst: 8, points: 9 },
      nextOpponentStanding: {
        clubName: 'Westvale Athletic',
        position: 5,
        points: 22,
        played: 12,
        goalDiff: 7,
      },
      top5: [],
      rows,
    };
    const players: PlayerRecord[] = [
      makePlayer({ id: 'gk1', name: 'Keeper One', position: 'GK' }),
      makePlayer({ id: 'df1', name: 'Defender One', position: 'D (C)' }),
      makePlayer({ id: 'mf1', name: 'Midfielder One', position: 'M (C)' }),
      makePlayer({ id: 'fw1', name: 'Striker One', position: 'ST (C)' }),
    ];
    const crossLeagueValueIndex: NonNullable<DecodedFmSavePayload['crossLeagueValueIndex']> = {
      minPricedPlayers: 30,
      totalQualifyingLeagues: 2,
      totalPricedPlayers: 120,
      managedCompetitionId: 100,
      leagues: [
        {
          competitionId: 100,
          competitionName: 'Premier Division',
          nationName: 'England',
          isManagedLeague: true,
          pricedPlayers: 60,
          medianValueRatio: 300_000,
          medianTransferValue: 4_000_000,
          medianWeeklyWage: 25_000,
          byPositionGroup: {},
        },
        {
          competitionId: 200,
          competitionName: 'Superliga',
          nationName: 'Denmark',
          isManagedLeague: false,
          pricedPlayers: 60,
          medianValueRatio: 150_000,
          medianTransferValue: 1_800_000,
          medianWeeklyWage: 12_000,
          byPositionGroup: {},
        },
      ],
    };

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={players}
          leagueStanding={leagueStanding}
          divisionBenchmarks={SAMPLE_BENCHMARKS}
          crossLeagueValueIndex={crossLeagueValueIndex}
          agreedDeals={[
            {
              playerUid: 999,
              playerName: 'Future Midfielder',
              position: 'M (C)',
              age: 22,
              fromClub: 'Ajax',
              dealType: 'transfer',
              transferDate: '2027-07-01',
              transferFee: 5_000_000,
              weeklyWage: 45_000,
            },
          ]}
        />
      </CurrencyProvider>,
    );

    const standingsSection = screen.getByRole('region', { name: 'League standings' });
    const assertFullWidthWith2ColBenchmarks = (label: string) => {
      const benchmarksSection = screen.getByRole('region', {
        name: 'Squad versus division benchmarks',
      });
      const benchmarksWrapper = benchmarksSection.parentElement;
      assert.ok(benchmarksWrapper, `Expected benchmarks wrapper on ${label}`);
      assert.ok(
        standingsSection.className.split(/\s+/).includes('lg:col-span-12'),
        `Expected lg:col-span-12 on ${label}`,
      );
      assert.ok(!standingsSection.className.split(/\s+/).includes('lg:col-span-8'));
      assert.ok(
        benchmarksWrapper.className.split(/\s+/).includes('lg:col-span-12'),
        `Expected benchmarks wrapper lg:col-span-12 on ${label}`,
      );
      const firstBenchmarkCard = benchmarksSection.querySelector('[data-surface="elevated"]');
      assert.ok(firstBenchmarkCard?.parentElement);
      const gridTokens = firstBenchmarkCard.parentElement.className.split(/\s+/);
      assert.ok(gridTokens.includes('grid'));
      assert.ok(gridTokens.includes('grid-cols-1'));
      assert.ok(gridTokens.includes('lg:grid-cols-2'));
      assert.ok(gridTokens.includes('gap-3'));
    };

    // Standings: full-width + 2-col Squad Benchmarks + merged summary strip
    assertFullWidthWith2ColBenchmarks('Standings');
    const summaryStrip = screen.getByTestId('league-report-summary-strip');
    assert.ok(within(summaryStrip).getByText('Home Split'));
    assert.ok(within(summaryStrip).getByText('Away Split'));
    assert.ok(within(summaryStrip).getByText(/Future Incoming Contracts \(unconfirmed\):/));

    // Standings compacts Your Club and Next Opponent badges below 2xl with sr-only labels and title tooltips
    const yourClubStandings = screen.getByText('Your Club');
    assert.ok(yourClubStandings.className.split(/\s+/).includes('sr-only'));
    assert.ok(yourClubStandings.className.split(/\s+/).includes('2xl:not-sr-only'));
    assert.equal(yourClubStandings.parentElement?.getAttribute('title'), 'Your Club');
    const nextOppStandings = screen.getByText('Next Opponent');
    assert.ok(nextOppStandings.className.split(/\s+/).includes('sr-only'));
    assert.ok(nextOppStandings.className.split(/\s+/).includes('2xl:not-sr-only'));
    assert.equal(nextOppStandings.parentElement?.getAttribute('title'), 'Next Opponent');

    // All view: full-width + 2-col Squad Benchmarks + sm:inline full labels
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    assertFullWidthWith2ColBenchmarks('All');
    const yourClubAll = screen.getByText('Your Club');
    assert.ok(yourClubAll.className.split(/\s+/).includes('hidden'));
    assert.ok(yourClubAll.className.split(/\s+/).includes('sm:inline'));
    assert.equal(yourClubAll.parentElement?.getAttribute('title'), null);
    const nextOppAll = screen.getByText('Next Opponent');
    assert.ok(nextOppAll.className.split(/\s+/).includes('hidden'));
    assert.ok(nextOppAll.className.split(/\s+/).includes('sm:inline'));
    assert.equal(nextOppAll.parentElement?.getAttribute('title'), null);

    // Finances, Projections, Season Charts, Player Leaders: all full-width + 2-col Squad Benchmarks
    fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
    assertFullWidthWith2ColBenchmarks('Finances');
    const yourClubFinances = screen.getByText('Your Club');
    assert.equal(yourClubFinances.className, '');

    fireEvent.click(screen.getByRole('button', { name: 'Projections' }));
    assertFullWidthWith2ColBenchmarks('Projections');

    fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
    assertFullWidthWith2ColBenchmarks('Season Charts');

    fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));
    assertFullWidthWith2ColBenchmarks('Player Leaders');

    // Bargain Markets with qualifying leagues retains contextual 8/4 split
    fireEvent.click(screen.getByRole('button', { name: 'Bargain Markets' }));
    assert.ok(standingsSection.className.split(/\s+/).includes('lg:col-span-8'));
    assert.ok(!standingsSection.className.split(/\s+/).includes('lg:col-span-12'));
    const marketComparison = screen.getByTestId('bargain-market-comparison');
    assert.ok(marketComparison.parentElement?.className.split(/\s+/).includes('lg:col-span-4'));

    view.unmount();
  });

  test('R959: injectLazyModuleFault covers LeaguePlayerLeadersView, PlayerLeadersSummaryCard, LeagueMatchEvidenceTray, and StandingsRaceReplay with Reload View recovery', async () => {
    const origError = console.error;
    console.error = () => {};

    const rows = make16ClubRows();
    const fixtures = [
      {
        homeClubUid: 101,
        awayClubUid: 102,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2026-12-10',
        played: true,
      },
      {
        homeClubUid: 102,
        awayClubUid: 103,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2026-12-14',
        played: true,
      },
      {
        homeClubUid: 103,
        awayClubUid: 101,
        homeGoals: 1,
        awayGoals: 2,
        dateIso: '2026-12-18',
        played: true,
      },
      {
        homeClubUid: 101,
        awayClubUid: 104,
        homeGoals: 3,
        awayGoals: 0,
        dateIso: '2026-12-22',
        played: true,
      },
      {
        homeClubUid: 104,
        awayClubUid: 102,
        homeGoals: 0,
        awayGoals: 1,
        dateIso: '2026-12-26',
        played: true,
      },
    ];
    const leagueStanding: DecodedFmSavePayload['leagueStanding'] = {
      competitionName: 'Premier Division',
      position: 3,
      totalTeams: 16,
      played: 12,
      won: 8,
      drawn: 1,
      lost: 3,
      goalsFor: 23,
      goalsAgainst: 12,
      goalDiff: 11,
      points: 25,
      homeSplit: {
        played: 6,
        won: 5,
        drawn: 1,
        lost: 0,
        goalsFor: 14,
        goalsAgainst: 4,
        points: 16,
      },
      awaySplit: {
        played: 6,
        won: 3,
        drawn: 0,
        lost: 3,
        goalsFor: 9,
        goalsAgainst: 8,
        points: 9,
      },
      top5: [],
      nextOpponentStanding: null,
      rows,
      fixtures,
    };
    const players: PlayerRecord[] = [
      makePlayer({ id: 'gk1', name: 'First GK', position: 'GK' }),
      makePlayer({ id: 'fwd1', name: 'Lead ST', position: 'ST' }),
    ];

    const cases: Array<{
      key: string;
      scopeLabel: string;
      trigger: () => Promise<void> | void;
    }> = [
      {
        key: 'LeagueReportPanel:LeaguePlayerLeadersView',
        scopeLabel: 'Player Leaders',
        trigger: () => {
          fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));
        },
      },
      {
        key: 'LeagueReportPanel:PlayerLeadersSummaryCard',
        scopeLabel: 'Player Leaders Summary',
        trigger: () => {
          fireEvent.click(screen.getByRole('button', { name: 'Player Leaders' }));
        },
      },
      {
        key: 'LeagueReportPanel:LeagueMatchEvidenceTray',
        scopeLabel: 'Match Evidence',
        trigger: () => {
          fireEvent.click(screen.getByRole('button', { name: /wins for Albion Rovers/i }));
        },
      },
      {
        key: 'LeagueReportPanel:StandingsRaceReplay',
        scopeLabel: 'Standings Race',
        trigger: async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
          const raceBtn = await screen.findByRole(
            'button',
            { name: /Standings Race/i },
            { timeout: 5000 },
          );
          fireEvent.click(raceBtn);
        },
      },
    ];

    try {
      for (const spec of cases) {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: spec.key,
          error: new Error(`Simulated ${spec.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        const view = render(
          <CurrencyProvider currencySymbol="£">
            <LeagueReportPanel
              clubName="FC Northbridge"
              players={players}
              leagueStanding={leagueStanding}
              divisionBenchmarks={SAMPLE_BENCHMARKS}
              competitionRules={SAMPLE_RULES}
            />
          </CurrencyProvider>,
        );

        await spec.trigger();

        const fallbackPattern = new RegExp(
          `${spec.scopeLabel} encountered an unexpected data issue`,
          'i',
        );
        await screen.findByText(fallbackPattern, undefined, { timeout: 5000 });

        clearFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(
          () => {
            assert.equal(
              screen.queryByText(fallbackPattern),
              null,
              `Expected ${spec.key} to recover cleanly after Reload View`,
            );
          },
          { timeout: 5000 },
        );

        view.unmount();
      }
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('R976: Season Charts branches cleanly across Fast Sync, Full Sync pre-season Matchday 0 (no Run Full Sync CTA), and unavailable schedule snapshots', () => {
    let fullSyncClicks = 0;
    const onRequestFullSync = () => {
      fullSyncClicks += 1;
    };

    // 1. Fast Sync save -> amber Full Sync required card with Run Full Sync CTA
    const view = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={null}
          divisionBenchmarks={null}
          crossLeagueValueIndex={null}
          isFastSync={true}
          onRequestFullSync={onRequestFullSync}
        />
      </CurrencyProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Season Charts' }));
    assert.ok(screen.getByTestId('league-charts-fallback'));
    assert.ok(screen.getByText(/Full Sync required for season trajectory charts/i));
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncClicks, 1);

    // 2. Full Sync pre-season save with unplayed fixtures -> slate Matchday 0 empty state with NO Run Full Sync CTA
    const basePreseasonStanding = {
      competitionName: 'Premier League',
      position: 1,
      totalTeams: 2,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDiff: 0,
      points: 0,
      homeSplit: { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 },
      awaySplit: { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 },
      top5: [],
      nextOpponentStanding: null,
    };
    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={{
            ...basePreseasonStanding,
            rows: [
              {
                clubUid: 1001,
                clubName: 'FC Northbridge',
                position: 1,
                played: 0,
                won: 0,
                drawn: 0,
                lost: 0,
                goalsFor: 0,
                goalsAgainst: 0,
                goalDifference: 0,
                points: 0,
                form: [],
              },
              {
                clubUid: 1002,
                clubName: 'Albion City',
                position: 2,
                played: 0,
                won: 0,
                drawn: 0,
                lost: 0,
                goalsFor: 0,
                goalsAgainst: 0,
                goalDifference: 0,
                points: 0,
                form: [],
              },
            ],
            fixtures: [
              {
                homeClubUid: 1001,
                awayClubUid: 1002,
                homeGoals: null,
                awayGoals: null,
                dateIso: '2026-08-15',
                played: false,
              },
            ],
          }}
          divisionBenchmarks={null}
          crossLeagueValueIndex={null}
          isFastSync={false}
          onRequestFullSync={onRequestFullSync}
        />
      </CurrencyProvider>,
    );
    assert.ok(screen.getByTestId('league-charts-fallback'));
    assert.ok(screen.getByText(/Pre-season schedule loaded \(Matchday 0\)/i));
    assert.equal(screen.queryByRole('button', { name: 'Run Full Sync' }) === null, true);

    // 3. Non-Fast Sync snapshot with missing fixtures -> amber unavailable schedule card with Run Full Sync CTA
    view.rerender(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="FC Northbridge"
          players={[]}
          leagueStanding={{
            ...basePreseasonStanding,
            totalTeams: 1,
            rows: [
              {
                clubUid: 1001,
                clubName: 'FC Northbridge',
                position: 1,
                played: 0,
                won: 0,
                drawn: 0,
                lost: 0,
                goalsFor: 0,
                goalsAgainst: 0,
                goalDifference: 0,
                points: 0,
                form: [],
              },
            ],
            fixtures: [],
          }}
          divisionBenchmarks={null}
          crossLeagueValueIndex={null}
          isFastSync={false}
          onRequestFullSync={onRequestFullSync}
        />
      </CurrencyProvider>,
    );
    assert.ok(screen.getByTestId('league-charts-fallback'));
    assert.ok(screen.getByText(/Domestic fixture schedule unavailable/i));
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncClicks, 2);
  });

  test('R979: sticky clubName cell preserves >= 44px rival buttons and You/Next badge wrapping in Standings and All views', () => {
    const rows = make16ClubRows().slice(0, 4);
    rows[0] = { ...rows[0], clubUid: 201, clubName: 'Arsenal' };
    rows[1] = { ...rows[1], clubUid: 202, clubName: 'Nottingham Forest' };

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <LeagueReportPanel
          clubName="Arsenal"
          players={[makePlayer({ id: 'p1', name: 'Bukayo Saka', position: 'AM (R)' })]}
          leagueStanding={{
            competitionName: 'Premier Division',
            position: 1,
            totalTeams: 4,
            played: 12,
            won: 9,
            drawn: 2,
            lost: 1,
            goalsFor: 26,
            goalsAgainst: 10,
            goalDiff: 16,
            points: 29,
            nextOpponentStanding: {
              clubName: 'Nottingham Forest',
              position: 2,
              points: 28,
              played: 12,
              goalDiff: 14,
            },
            top5: [],
            rows,
          }}
          divisionBenchmarks={{
            ...SAMPLE_BENCHMARKS,
            clubSummaries: [
              {
                clubUid: 202,
                clubName: 'Nottingham Forest',
                reputation: 7600,
                squadValue: 120_000_000,
                weeklyWageBill: 900_000,
                avgAge: 25.1,
                playerCount: 24,
                roster: [
                  {
                    uid: 5001,
                    name: 'Morgan Gibbs-White',
                    position: 'AM (C)',
                    positionGroup: 'MID',
                    age: 26,
                    wagePw: 80_000,
                    contractEnd: '2029-06-30',
                    marketValue: 45_000_000,
                    abilityStars: 4.0,
                    keyAttributes: [{ key: 'passing', label: 'Passing', value: 16 }],
                  },
                ],
              },
            ],
          }}
          competitionRules={SAMPLE_RULES}
        />
      </CurrencyProvider>,
    );

    const assertClubCellLayout = (modeLabel: string) => {
      const forestBtn = screen.getByRole('button', {
        name: 'Inspect Nottingham Forest rival squad',
      });
      const btnTokens = forestBtn.className.split(/\s+/);
      assert.ok(
        btnTokens.includes('min-w-[44px]'),
        `${modeLabel}: rival button needs min-w-[44px]`,
      );
      assert.ok(
        btnTokens.includes('min-h-[44px]'),
        `${modeLabel}: rival button needs min-h-[44px]`,
      );
      const primaryGroup = forestBtn.parentElement;
      assert.ok(primaryGroup);
      assert.ok(
        primaryGroup.className.split(/\s+/).includes('min-w-[4.5rem]'),
        `${modeLabel}: primary club row group needs min-w-[4.5rem]`,
      );
      const cellWrapper = primaryGroup.parentElement;
      assert.ok(cellWrapper);
      assert.ok(cellWrapper.className.split(/\s+/).includes('flex-wrap'));
      assert.ok(cellWrapper.className.split(/\s+/).includes('sm:flex-nowrap'));
      assert.ok(within(cellWrapper).getByText('Next'));
      assert.ok(within(cellWrapper).getByText('Next Opponent'));

      const arsenalCell = screen
        .getByText('Arsenal')
        .closest('th[scope="row"]') as HTMLElement | null;
      assert.ok(arsenalCell);
      assert.ok(within(arsenalCell).getByText('You'));
      assert.ok(within(arsenalCell).getByText('Your Club'));
    };

    assertClubCellLayout('Standings');
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    assertClubCellLayout('All');

    view.unmount();
  });
});
