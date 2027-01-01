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
import type { ClubGovernanceState, FmExtractionManifest } from '../types/fmSave';
import { ClubGovernanceBanner } from './ClubGovernanceBanner';

function makeGovernance(overrides: Partial<ClubGovernanceState> = {}): ClubGovernanceState {
  return {
    managerContract: {
      managerName: 'Coach Test',
      available: true,
      wagePw: 2500,
      expires: '30/06/2028',
      contractExpiryMonths: 15,
    },
    boardConfidence: {
      available: true,
      grade: 'A-',
      score: 86,
      summary: 'Delighted with league position',
    },
    supporterConfidence: {
      available: true,
      grade: null,
      score: 79,
      summary: 'Backing attacking football',
    },
    boardObjectives: [
      {
        id: 'obj-1',
        category: 'competition',
        title: 'Finish in promotion playoffs',
        target: 'Top 4',
        importance: 'Required',
        source: 'save_binary',
      },
    ],
    clubPromises: [
      {
        id: 'pr-1',
        subject: 'Sign a new goalkeeper',
        targetName: 'Dressing Room',
        role: 'Starter',
        position: 'GK',
        summary: 'Improve goalkeeping depth',
        dueDate: '31/08/2027',
        status: 'active',
        source: 'save_binary',
      },
    ],
    boardRequests: [
      {
        id: 'req-1',
        kind: 'Training Facilities',
        status: 'in_progress',
      },
    ],
    pendingContractRenewals: [
      {
        id: 'ren-1',
        playerName: 'Sam Peeters',
        weeklyWage: 1800,
        proposedEnd: '30/06/2030',
      },
    ],
    agentContractDiscussions: [
      {
        id: 'ag-1',
        playerName: 'Kobe Wouters',
        weeklyWageMin: 2000,
        weeklyWageMax: 2400,
      },
    ],
    captaincy: {
      captainUid: 2003,
      captainName: 'Bram Maes',
      viceCaptainUid: 2006,
      viceCaptainName: 'Seppe Claes',
    },
    playerPromiseAudits: [
      {
        playerId: 'p-1',
        playerName: 'Sam Peeters',
        position: 'ST (C)',
        promisedPlayingTime: 'Star Player',
        expectedMinMinutesSharePct: 75,
        minutesPlayed: 180,
        actualMinutesSharePct: 14,
        status: 'breached',
        note: 'Well below promised minutes',
      },
      {
        playerId: 'p-2',
        playerName: 'Milo Vermeulen',
        position: 'M (C)',
        promisedPlayingTime: 'Regular Starter',
        expectedMinMinutesSharePct: 60,
        minutesPlayed: 520,
        actualMinutesSharePct: 45,
        status: 'at_risk',
        note: 'Slightly behind rotation target',
      },
      {
        playerId: 'p-3',
        playerName: 'Bram Maes',
        position: 'D (C)',
        promisedPlayingTime: 'Important Player',
        expectedMinMinutesSharePct: 70,
        minutesPlayed: 1120,
        actualMinutesSharePct: 92,
        status: 'on_track',
        note: 'Exceeding promised minutes',
      },
    ],
    seasonStatsAvailable: true,
    promisesAtRiskCount: 2,
    binaryProbedFields: [],
    unavailableNotes: [],
    ...overrides,
  };
}

function makeManifest(overrides: Partial<FmExtractionManifest> = {}): FmExtractionManifest {
  return {
    seniorSquad: 22,
    youthReserves: 4,
    totalPlayers: 26,
    playedMatches: 22,
    upcomingFixtures: 8,
    activeInjuries: 1,
    activeSuspensions: 0,
    playerMatchStats: 220,
    playerSeasonHistory: 26,
    teamMatchStats: 22,
    tactics: 3,
    tacticInstructionsCount: 19,
    squadPlannerSlots: 22,
    staff: 14,
    shortlistScouted: 9,
    setPieceRoutines: 4,
    mentoringGroups: 2,
    hasFinances: true,
    hasLeagueStanding: true,
    hasCaptaincy: true,
    scoutingKnowledgeStaffCount: 5,
    warningsCount: 0,
    fastSync: false,
    ...overrides,
  };
}

describe('ClubGovernanceBanner interactive disclosures and variants', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when governance is null or undefined', async () => {
    const { container } = render(<ClubGovernanceBanner governance={null} />);
    assert.equal(container.innerHTML, '');
    await harness.flushMicrotasks(5);
  });

  test('toggles showPromises and showAudit, fires onAskAnalyst, and renders breached/at-risk audits', async () => {
    const prompts: string[] = [];

    render(
      <ClubGovernanceBanner
        governance={makeGovernance()}
        extractionManifest={makeManifest()}
        developerDiagnosticsEnabled={true}
        onAskAnalyst={(prompt) => prompts.push(prompt)}
      />,
    );

    // Header & KPI strip
    assert.ok(screen.getByText('Coach Test'));
    assert.ok(screen.getByText('A-'));
    assert.ok(screen.getByText('79/100'));
    assert.ok(screen.getByText('2 At Risk'));
    assert.ok(screen.getByText(/Flagged: Sam Peeters, Milo Vermeulen/));
    assert.ok(screen.getByText('Finish in promotion playoffs'));
    assert.ok(screen.getByText(/Sign a new goalkeeper/));

    // Ask Analyst button
    fireEvent.click(screen.getByRole('button', { name: 'Audit Governance in Analyst' }));
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /Audit my manager contract/i);

    // Toggle Squad Playing-Time Audits (showPromises)
    const promisesBtn = screen.getByRole('button', { name: /Squad Playing-Time Audits \(3\)/ });
    assert.equal(promisesBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText('Breached'), null);

    fireEvent.click(promisesBtn);
    assert.equal(promisesBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText('Breached'));
    assert.ok(screen.getByText('At Risk'));
    assert.ok(screen.getByText('On Track'));
    assert.ok(screen.getByText(/180m \(14% share\)/));

    fireEvent.click(promisesBtn);
    assert.equal(promisesBtn.getAttribute('aria-expanded'), 'false');

    // Toggle .fm Extraction Coverage (showAudit)
    const auditBtn = screen.getByRole('button', { name: /Show \.fm Extraction Coverage/ });
    assert.equal(auditBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText('Squad: 26'), null);

    fireEvent.click(auditBtn);
    assert.equal(auditBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText('Squad: 26'));
    assert.ok(screen.getByText('Matches: 22'));
    assert.ok(screen.getByText(/Tactics: 3 \(19 instr\)/));
    assert.ok(screen.getByText('Captaincy: Decoded'));

    fireEvent.click(screen.getByRole('button', { name: /Hide \.fm Extraction Coverage/ }));
    assert.equal(screen.queryByText('Squad: 26'), null);
    await harness.flushMicrotasks(5);
  });

  test('handles unavailable ratings, all-on-track promises, and hides developer diagnostics when disabled', async () => {
    const governance = makeGovernance({
      managerContract: {
        managerName: 'Coach Test',
        available: false,
        wagePw: null,
        expires: null,
        contractExpiryMonths: null,
      },
      boardConfidence: {
        available: false,
        grade: null,
        score: null,
        summary: null,
      },
      supporterConfidence: {
        available: false,
        grade: null,
        score: null,
        summary: null,
      },
      boardObjectives: [],
      clubPromises: [],
      boardRequests: [],
      pendingContractRenewals: [],
      agentContractDiscussions: [],
      captaincy: null,
      playerPromiseAudits: [
        {
          playerId: 'p-10',
          playerName: 'Bram Maes',
          position: 'D (C)',
          promisedPlayingTime: 'Important Player',
          expectedMinMinutesSharePct: 70,
          minutesPlayed: 1100,
          actualMinutesSharePct: 90,
          status: 'met',
          note: 'Promise met',
        },
      ],
    });

    render(
      <ClubGovernanceBanner
        governance={governance}
        extractionManifest={makeManifest({ hasCaptaincy: false })}
        developerDiagnosticsEnabled={false}
      />,
    );

    assert.ok(screen.getByText('Contract wage/expiry not exposed in this FM27 save'));
    assert.equal(screen.getAllByText('Not exposed in this FM27 save').length, 2);
    assert.equal(screen.getAllByText('Not recorded in this save').length, 2);
    assert.ok(screen.getByText('0 At Risk'));
    assert.ok(screen.getByText('All tracked squad promises currently on track'));
    assert.equal(screen.queryByRole('button', { name: /Extraction Coverage/ }), null);
    assert.equal(screen.queryByRole('button', { name: 'Audit Governance in Analyst' }), null);
    await harness.flushMicrotasks(5);
  });

  test('R639: renders neutral Fast Sync state when seasonStatsAvailable is false and keeps unverified promises expandable', async () => {
    const governance = makeGovernance({
      seasonStatsAvailable: false,
      clubPromises: [],
      promisesAtRiskCount: 0,
      playerPromiseAudits: [
        {
          playerId: 'p-1',
          playerName: 'Sam Peeters',
          position: 'ST (C)',
          promisedPlayingTime: 'Star Player',
          expectedMinMinutesSharePct: 68,
          minutesPlayed: 0,
          actualMinutesSharePct: 0,
          status: 'unverified',
          note: 'Fast Sync skipped season stats — run Full Sync to verify Star Player promise',
        },
      ],
    });

    render(<ClubGovernanceBanner governance={governance} />);

    assert.ok(screen.getByText('Fast Sync'));
    assert.ok(screen.getByText(/1 Tracked · Unverified/));
    assert.ok(screen.getByText(/Season minutes skipped by Fast Sync/i));
    assert.equal(screen.queryByText(/At Risk/), null);

    fireEvent.click(screen.getByRole('button', { name: /Squad Playing-Time Audits \(1\)/ }));
    assert.ok(screen.getByText('Sam Peeters'));
    assert.ok(screen.getByText('Unverified'));
    assert.ok(screen.getByText('Full Sync required'));
    await harness.flushMicrotasks(5);
  });

  test('R696: wires PartialSaveNotice Full Sync CTA and clickable promise audit rows', async () => {
    let fullSyncCalls = 0;
    const selectedIds: string[] = [];
    const governance = makeGovernance({
      seasonStatsAvailable: false,
      promisesAtRiskCount: 0,
      playerPromiseAudits: [
        {
          playerId: 'p-1',
          playerName: 'Sam Peeters',
          position: 'ST (C)',
          promisedPlayingTime: 'Star Player',
          expectedMinMinutesSharePct: 68,
          minutesPlayed: 0,
          actualMinutesSharePct: 0,
          status: 'unverified',
          note: 'Fast Sync skipped season stats — run Full Sync to verify Star Player promise',
        },
      ],
    });

    render(
      <ClubGovernanceBanner
        governance={governance}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
        onSelectPlayer={(id) => selectedIds.push(id)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: /Squad Playing-Time Audits \(1\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Sam Peeters' }));
    assert.deepEqual(selectedIds, ['p-1']);
    await harness.flushMicrotasks(5);
  });

  test('R639: renders pre-season awaiting-matches copy when zero promises are at risk or on track', async () => {
    const governance = makeGovernance({
      seasonStatsAvailable: true,
      clubPromises: [],
      promisesAtRiskCount: 0,
      playerPromiseAudits: [
        {
          playerId: 'p-1',
          playerName: 'Sam Peeters',
          position: 'ST (C)',
          promisedPlayingTime: 'Star Player',
          expectedMinMinutesSharePct: 68,
          minutesPlayed: 0,
          actualMinutesSharePct: 0,
          status: 'preseason',
          note: 'Pre-season (0 comp GP) — Star Player promise active',
        },
      ],
    });

    render(<ClubGovernanceBanner governance={governance} />);

    assert.ok(screen.getByText('Pre-season'));
    assert.ok(screen.getByText('Tracked promises await competitive matches'));
    assert.equal(screen.queryByText('All tracked squad promises currently on track'), null);
    await harness.flushMicrotasks(5);
  });

  test('R716: renders captaincy succession risk badge and top recommended successor in Club Leadership', async () => {
    const governance = makeGovernance();
    const players = [
      {
        id: 'p-cap',
        uid: 2003,
        number: 4,
        name: 'Bram Maes',
        age: 34,
        position: 'D (C)',
        ability: 3.5,
        potential: 3.5,
        wagePw: 5000,
        expires: '30/06/2027',
        contractExpiryMonths: 4,
        marketValue: 500000,
        nation: 'Belgium',
        personality: 'Resolute',
        status: 'Starter' as const,
        ipRole: 'Ball Playing Defender',
        oopRole: 'Centre-Back',
        condition: 95,
        morale: 'Good',
        apps: '28',
        minutes: 2400,
        goals: 1,
        xG: 0.8,
        xGPer90: 0.03,
        assists: 1,
        xA: 0.5,
        xAPer90: 0.02,
        drbPer90: 0.2,
        prPassesPer90: 3.0,
        hdrPct: 75,
        intPer90: 2.0,
        tckPct: 80,
        rating: 7.1,
        notes: '',
        isCaptain: true,
        attributes: { leadership: 16, determination: 15, teamwork: 15 },
      },
      {
        id: 'p-next',
        uid: 2010,
        number: 8,
        name: 'Jonas De Vries',
        age: 26,
        position: 'M (C)',
        ability: 4.0,
        potential: 4.0,
        wagePw: 6000,
        expires: '30/06/2030',
        contractExpiryMonths: 36,
        marketValue: 2000000,
        nation: 'Belgium',
        personality: 'Model Professional',
        status: 'Starter' as const,
        ipRole: 'Central Midfielder',
        oopRole: 'Central Midfielder',
        condition: 96,
        morale: 'Superb',
        apps: '30',
        minutes: 2500,
        goals: 5,
        xG: 4.0,
        xGPer90: 0.14,
        assists: 6,
        xA: 5.0,
        xAPer90: 0.18,
        drbPer90: 1.0,
        prPassesPer90: 5.5,
        hdrPct: 60,
        intPer90: 1.5,
        tckPct: 74,
        rating: 7.35,
        notes: '',
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      },
    ];

    render(
      <ClubGovernanceBanner governance={governance} players={players} saveDate="15/02/2027" />,
    );

    assert.ok(screen.getByTestId('governance-club-leadership-card'));
    assert.ok(screen.getByText(/succession alert/i));
    assert.ok(screen.getByText(/Jonas De Vries/));
    await harness.flushMicrotasks(5);
  });

  test('R740: emits full_sync_cta_clicked with source club_governance when Run Full Sync is clicked', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r740_club_governance_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      let fullSyncCalls = 0;
      const governance = makeGovernance({
        seasonStatsAvailable: false,
        promisesAtRiskCount: 0,
        playerPromiseAudits: [],
      });

      render(
        <ClubGovernanceBanner
          governance={governance}
          onRequestFullSync={() => {
            fullSyncCalls += 1;
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
      assert.equal(fullSyncCalls, 1);
      assert.deepEqual(captured, [
        {
          event: 'full_sync_cta_clicked',
          properties: {
            app_version: '1.0.0',
            source: 'club_governance',
          },
        },
      ]);
      await harness.flushMicrotasks(5);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R748: governance KPI strip stacks in 1 column on mobile via gridClassName and wraps without truncate', async () => {
    const governance = makeGovernance({
      seasonStatsAvailable: true,
      promisesAtRiskCount: 0,
      playerPromiseAudits: [],
    });

    const { container } = render(<ClubGovernanceBanner governance={governance} />);
    const dl = container.querySelector('dl[aria-label="Club governance summary"]');
    assert.ok(dl, 'Expected Club governance summary <dl> strip');
    const dlClass = dl.getAttribute('class') ?? '';
    assert.match(dlClass, /\bgrid-cols-1\b/);
    assert.match(dlClass, /\bsm:grid-cols-2\b/);
    assert.match(dlClass, /\blg:grid-cols-4\b/);
    assert.doesNotMatch(dlClass, /\bgrid-cols-2\b(?![\w-])(?<!sm:grid-cols-2)/);

    const cells = Array.from(dl.querySelectorAll('dt, dd'));
    assert.ok(cells.length >= 8, 'Expected dt and dd nodes in governance KPI strip');
    for (const cell of cells) {
      const cls = cell.getAttribute('class') ?? '';
      assert.match(cls, /\bbreak-words\b/);
      assert.doesNotMatch(cls, /\btruncate\b/);
    }
    await harness.flushMicrotasks(5);
  });

  test('R759: wires onSelectPlayer to leadership concerns and top successor, and expands board targets and active promises via DisclosureButton', async () => {
    const selectedIds: string[] = [];
    const manyObjectives = Array.from({ length: 7 }, (_, i) => ({
      id: `obj-${i + 1}`,
      category: 'competition' as const,
      title: `Board Target ${i + 1}`,
      target: `Top ${i + 2}`,
      importance: 'Required',
      source: 'save_binary' as const,
    }));
    const manyPromises = Array.from({ length: 6 }, (_, i) => ({
      id: `pr-${i + 1}`,
      subject: `Club Promise ${i + 1}`,
      targetName: 'Dressing Room',
      role: 'Starter',
      position: 'MC',
      summary: `Promise summary ${i + 1}`,
      dueDate: '31/08/2027',
      status: 'active' as const,
      source: 'save_binary' as const,
    }));

    const governance = makeGovernance({
      boardObjectives: manyObjectives,
      clubPromises: manyPromises,
    });

    const squadPlayers = [
      {
        id: 'cap-1',
        uid: 2003,
        name: 'Bram Maes',
        number: 4,
        position: 'D (C)',
        age: 34,
        ability: 3.5,
        potential: 3.5,
        wagePw: 8_000,
        expires: '30/06/2027',
        contractExpiryMonths: 4,
        nation: 'Belgium',
        personality: 'Model Professional',
        status: 'Starter' as const,
        squadUnit: 'First Team' as const,
        isCaptain: true,
        rating: 7.1,
        apps: '18',
        minutes: 1620,
        goals: 1,
        assists: 0,
        xG: 0.8,
        xGPer90: 0.04,
        xA: 0.3,
        xAPer90: 0.02,
        drbPer90: 0.2,
        prPassesPer90: 4.1,
        hdrPct: 72,
        intPer90: 1.8,
        tckPct: 80,
        attributes: { leadership: 17, determination: 16, teamwork: 16 },
        ipRole: 'Centre-Back',
        oopRole: 'Centre-Back',
        notes: '',
      },
      {
        id: 'succ-1',
        uid: 2010,
        name: 'Future Skipper',
        number: 6,
        position: 'M (C)',
        age: 25,
        ability: 3.5,
        potential: 4.0,
        wagePw: 9_000,
        expires: '30/06/2030',
        contractExpiryMonths: 36,
        nation: 'Belgium',
        personality: 'Model Citizen',
        status: 'Starter' as const,
        squadUnit: 'First Team' as const,
        rating: 7.2,
        apps: '20',
        minutes: 1750,
        goals: 3,
        assists: 5,
        xG: 2.1,
        xGPer90: 0.11,
        xA: 3.4,
        xAPer90: 0.18,
        drbPer90: 0.9,
        prPassesPer90: 6.2,
        hdrPct: 58,
        intPer90: 1.5,
        tckPct: 78,
        attributes: { leadership: 18, determination: 17, teamwork: 17 },
        ipRole: 'Central Midfielder',
        oopRole: 'Central Midfielder',
        notes: '',
      },
    ];

    render(
      <ClubGovernanceBanner
        governance={governance}
        players={squadPlayers}
        saveDate="15/02/2027"
        onSelectPlayer={(playerId) => selectedIds.push(playerId)}
      />,
    );

    // 1. Leadership concern and top successor invoke onSelectPlayer
    fireEvent.click(screen.getByRole('button', { name: /Bram Maes/i }));
    fireEvent.click(screen.getByRole('button', { name: /Future Skipper/i }));
    assert.deepEqual(selectedIds, ['cap-1', 'succ-1']);

    // 2. Board targets: 5 visible initially, DisclosureButton expands to all 7
    assert.ok(screen.getByText('Board Target 5'));
    assert.equal(screen.queryByText('Board Target 6'), null);
    fireEvent.click(screen.getByRole('button', { name: /Show all targets \(7\)/i }));
    assert.ok(screen.getByText('Board Target 7'));
    fireEvent.click(screen.getByRole('button', { name: /Show fewer targets/i }));
    assert.equal(screen.queryByText('Board Target 7'), null);

    // 3. Active promises: 5 visible initially, DisclosureButton expands to all 6
    assert.ok(screen.getByText(/Club Promise 5/));
    assert.equal(screen.queryByText(/Club Promise 6/), null);
    fireEvent.click(screen.getByRole('button', { name: /Show all promises \(6\)/i }));
    assert.ok(screen.getByText(/Club Promise 6/));
    fireEvent.click(screen.getByRole('button', { name: /Show fewer promises/i }));
    assert.equal(screen.queryByText(/Club Promise 6/), null);

    await harness.flushMicrotasks(5);
  });

  test('renders safely when partial or Fast Sync persisted governance omits managerContract and nested arrays', async () => {
    const partialGovernance = {
      boardConfidence: {
        available: true,
        grade: 'B+',
        score: 78,
        summary: 'Pleased with league position',
      },
      playerPromiseAudits: [
        {
          playerId: '',
          playerName: 'Bukayo Saka',
          position: 'AM (R)',
          promisedPlayingTime: 'Star Player',
          expectedMinMinutesSharePct: 70,
          minutesPlayed: 0,
          actualMinutesSharePct: 0,
          status: 'unverified',
          note: 'Unverified — season minutes skipped by Fast Sync.',
        },
      ],
      seasonStatsAvailable: false,
    } as unknown as ClubGovernanceState;

    render(<ClubGovernanceBanner governance={partialGovernance} />);

    assert.ok(screen.getByText('Manager'));
    assert.ok(screen.getByText(/Contract wage\/expiry not exposed in this FM27 save/i));
    assert.ok(screen.getByText('B+'));
    assert.ok(screen.getByText('Not exposed in this FM27 save'));
    assert.ok(screen.getByText(/Season minutes skipped by Fast Sync/i));

    fireEvent.click(screen.getByRole('button', { name: /Squad Playing-Time Audits \(1\)/i }));
    assert.ok(screen.getByText('Bukayo Saka'));
    assert.ok(screen.getByText('Full Sync required'));

    await harness.flushMicrotasks(5);
  });

  test('renders safely when all nested governance fields are omitted', async () => {
    const emptyGovernance = {} as unknown as ClubGovernanceState;

    render(<ClubGovernanceBanner governance={emptyGovernance} />);

    assert.ok(screen.getByText('Manager'));
    assert.equal(screen.getAllByText('Not exposed in this FM27 save').length, 2);
    assert.ok(screen.getByText(/Pre-season/i));

    await harness.flushMicrotasks(5);
  });

  test('R819: top-aligns governance sub-cards and spans odd trailing cards across both md columns', async () => {
    // 3 sub-cards (Club Leadership, Board Targets & Rules, Active Promises) -> trailing card spans md:col-span-2
    const oddGovernance = makeGovernance({
      boardRequests: [],
      pendingContractRenewals: [],
      agentContractDiscussions: [],
    });
    const { rerender } = render(<ClubGovernanceBanner governance={oddGovernance} />);

    const grid = screen.getByTestId('governance-subcards-grid');
    assert.ok(grid.classList.contains('items-start'));
    const leadershipCard = screen.getByTestId('governance-club-leadership-card');
    assert.equal(leadershipCard.classList.contains('md:col-span-2'), false);
    const promisesCard = screen.getByTestId('governance-active-promises-card');
    assert.ok(promisesCard.classList.contains('md:col-span-2'));

    // 2 sub-cards (Club Leadership, Board Targets & Rules) -> even count, no md:col-span-2
    const evenGovernance = makeGovernance({
      clubPromises: [],
      boardRequests: [],
      pendingContractRenewals: [],
      agentContractDiscussions: [],
    });
    rerender(<ClubGovernanceBanner governance={evenGovernance} />);
    assert.equal(
      screen.getByTestId('governance-club-leadership-card').classList.contains('md:col-span-2'),
      false,
    );
    await harness.flushMicrotasks(5);
  });

  test('R870: one-shot promises_playing_time focus expands audits, scrolls into view, consumes once, and allows manual collapse', async () => {
    const governance = makeGovernance();
    const scrollCalls: ScrollIntoViewOptions[] = [];
    const consumed: number[] = [];

    const origScrollIntoView = harness.window.HTMLElement.prototype.scrollIntoView;
    harness.window.HTMLElement.prototype.scrollIntoView = function (
      arg?: boolean | ScrollIntoViewOptions,
    ) {
      scrollCalls.push(typeof arg === 'object' && arg ? arg : {});
    };

    try {
      const { rerender } = render(
        <ClubGovernanceBanner
          governance={governance}
          focusRequest={{ section: 'promises_playing_time', requestId: 1 }}
          onConsumeFocusRequest={(id) => consumed.push(id)}
        />,
      );

      // Expanded immediately and consumed once
      const toggleBtn = screen.getByRole('button', { name: /Squad Playing-Time Audits \(3\)/i });
      assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
      assert.ok(screen.getByText('Sam Peeters'));
      assert.deepEqual(consumed, [1]);
      assert.equal(scrollCalls.length, 1);
      assert.deepEqual(scrollCalls[0], { behavior: 'smooth', block: 'start' });

      // Manual collapse stays collapsed even if parent re-renders with the same requestId
      fireEvent.click(toggleBtn);
      assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
      rerender(
        <ClubGovernanceBanner
          governance={governance}
          focusRequest={{ section: 'promises_playing_time', requestId: 1 }}
          onConsumeFocusRequest={(id) => consumed.push(id)}
        />,
      );
      assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
      assert.deepEqual(consumed, [1]);
      assert.equal(scrollCalls.length, 1);
    } finally {
      harness.window.HTMLElement.prototype.scrollIntoView = origScrollIntoView;
    }
    await harness.flushMicrotasks(5);
  });

  test('R870: one-shot promises_club focus expands >5 club promises and uses instant scroll under prefers-reduced-motion', async () => {
    const sevenPromises = Array.from({ length: 7 }, (_, i) => ({
      id: `pr-${i + 1}`,
      subject: `Club Promise ${i + 1}`,
      targetName: 'Board',
      role: '',
      position: '',
      summary: `Summary ${i + 1}`,
      dueDate: '31/08/2027',
      status: 'active' as const,
      source: 'save_binary' as const,
    }));
    const governance = makeGovernance({ clubPromises: sevenPromises });
    const scrollCalls: ScrollIntoViewOptions[] = [];
    const consumed: number[] = [];

    const origMatchMedia = harness.window.matchMedia;
    const origScrollIntoView = harness.window.HTMLElement.prototype.scrollIntoView;
    harness.window.matchMedia = ((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof harness.window.matchMedia;
    harness.window.HTMLElement.prototype.scrollIntoView = function (
      arg?: boolean | ScrollIntoViewOptions,
    ) {
      scrollCalls.push(typeof arg === 'object' && arg ? arg : {});
    };

    try {
      render(
        <ClubGovernanceBanner
          governance={governance}
          focusRequest={{ section: 'promises_club', requestId: 4 }}
          onConsumeFocusRequest={(id) => consumed.push(id)}
        />,
      );

      assert.ok(screen.getByText(/Club Promise 7/));
      assert.deepEqual(consumed, [4]);
      assert.equal(scrollCalls.length, 1);
      assert.deepEqual(scrollCalls[0], { behavior: 'instant', block: 'start' });

      // Manual collapse to 5 items works after consumption
      fireEvent.click(screen.getByRole('button', { name: /Show fewer promises/i }));
      assert.ok(screen.queryByText(/Club Promise 7/) === null);
    } finally {
      harness.window.matchMedia = origMatchMedia;
      harness.window.HTMLElement.prototype.scrollIntoView = origScrollIntoView;
    }
    await harness.flushMicrotasks(5);
  });

  test('R940: emits analyst_handoff_clicked with surface club_governance before onAskAnalyst', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const callOrder: string[] = [];
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r940_club_governance_handoff_test' },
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

      render(
        <ClubGovernanceBanner
          governance={makeGovernance()}
          onAskAnalyst={() => {
            callOrder.push('onAskAnalyst');
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Audit Governance in Analyst' }));
      assert.deepEqual(callOrder, ['telemetry:analyst_handoff_clicked', 'onAskAnalyst']);
      assert.deepEqual(captured, [
        {
          event: 'analyst_handoff_clicked',
          properties: {
            app_version: '1.0.0',
            surface: 'club_governance',
          },
        },
      ]);
      await harness.flushMicrotasks(5);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R974: player promise audit list exposes tabIndex={0}, role="region", and aria-label even without onSelectPlayer', () => {
    render(<ClubGovernanceBanner governance={makeGovernance()} />);

    const toggleBtn = screen.getByRole('button', { name: /Squad Playing-Time Audits/i });
    fireEvent.click(toggleBtn);

    const auditRegion = screen.getByRole('region', { name: 'Player promise audit list' });
    assert.equal(auditRegion.getAttribute('tabindex'), '0');
    assert.ok(auditRegion.className.includes('focus-visible:outline-offset-[-2px]'));
    assert.ok(auditRegion.textContent?.includes('Sam Peeters'));
  });
});
