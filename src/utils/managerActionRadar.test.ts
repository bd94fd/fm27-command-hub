/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemoryStorage } from './browserStorage';
import type { HydratedSaveState } from './fmSaveHydrator';
import type { LoanWatchSummary } from './loanWatch';
import {
  buildManagerActionRadar,
  dismissRadarAlertForSave,
  FM27_RADAR_DISMISSALS_KEY,
  normalizeRadarClubKey,
  parseRadarDismissalsStore,
  RADAR_TIER_LABELS,
  readDismissedRadarAlertIds,
  readObservedMentoringGroupsForRadar,
  restoreDismissedRadarAlertsForSave,
} from './managerActionRadar';
import type { MentoringOptimizationPlan } from './mentoringOptimizer';
import type { DismissedTargetRecheckReport } from './progressionDiff';
import type { DeepJourneyReport } from '../services/saveCache';
import type { PlayerRecord, StaffRecord } from '../types/fm27';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    name: 'Test Player',
    position: 'CM',
    age: 24,
    nationality: 'England',
    squadGroup: 'Senior',
    status: 'Available',
    wage: '€20k p/w',
    expires: '30/06/2030',
    attributes: {
      pace: 14,
      acceleration: 14,
      determination: 14,
      passing: 14,
      vision: 14,
      decisions: 14,
    },
    ...overrides,
  } as PlayerRecord;
}

function makeStaff(overrides: Partial<StaffRecord> = {}): StaffRecord {
  return {
    id: 's-1',
    name: 'Coach One',
    role: 'Assistant Manager',
    age: 42,
    nationality: 'England',
    wage: '€5k p/w',
    expires: '30/06/2030',
    ...overrides,
  } as StaffRecord;
}

function makeHydrated(
  overrides: Partial<HydratedSaveState> = {},
  payloadOverrides: Record<string, unknown> = {},
): HydratedSaveState {
  const decodedPayload = {
    meta: {
      clubName: 'Brighton',
      saveDate: '2027-01-15',
      fastSync: false,
    },
    finances: {
      wagePayrollWeekly: 900_000,
      wageBudgetWeekly: 1_000_000,
    },
    mentoring: [],
    recruitmentTargets: [],
    ...payloadOverrides,
  };

  return {
    decodedPayload,
    balanceLabel: '€25M',
    wageComplianceLabel: '€900k / €1M',
    activeSuspensions: [],
    loansOut: [],
    financialRunway: null,
    governance: {
      clubPromises: [],
      playerPromiseAudits: [],
      pendingContractRenewals: [],
      agentContractDiscussions: [],
    },
    ...overrides,
  } as unknown as HydratedSaveState;
}

test('buildManagerActionRadar returns empty result when no save or club data is loaded', () => {
  const res = buildManagerActionRadar({
    hydrated: null,
    players: [],
    staff: [],
    saveDate: '--',
  });
  assert.deepEqual(res.alerts, []);
  assert.deepEqual(res.counts, { all: 0, actNow: 0, soon: 0, fyi: 0 });
  assert.equal(res.urgentCount, 0);
  assert.equal(res.sinceLabel, null);
  assert.equal(res.dismissedCount, 0);
  assert.equal(RADAR_TIER_LABELS.act_now, 'Act Now');
});

test('buildManagerActionRadar surfaces all 7 club risk domains sorted by tier and domain with zero CA/PA leakage', () => {
  const players: PlayerRecord[] = [
    makePlayer({ id: 'p1', name: 'Injured Star', status: 'Injured', expires: '30/06/2027' }),
    makePlayer({
      id: 'p2',
      name: 'Youth Prospect',
      age: 19,
      status: 'Youth',
      expires: '30/11/2027',
    }),
    makePlayer({
      id: 'p3',
      name: 'Bad Mentor',
      age: 29,
      personality: 'Temperamental',
      attributes: { determination: 6 },
    }),
    makePlayer({ id: 'p4', name: 'Good Youth', age: 18 }),
    makePlayer({ id: 'p5', name: 'Other Youth', age: 19 }),
  ];

  const staff: StaffRecord[] = [
    makeStaff({ id: 's1', name: 'Expiring Physio', role: 'Head Physio', expires: '30/06/2027' }),
  ];

  const hydrated = makeHydrated(
    {
      activeSuspensions: [{ playerName: 'Red Carded', matchesRemaining: 1 }] as never,
      loansOut: [
        {
          name: 'Loaned Striker',
          loanClub: 'Luton Town',
          minutes: 15,
          rating: 6.4,
          parentContractMonthsLeft: 6,
          loanMonthsLeft: 6,
        },
      ] as never,
      financialRunway: { status: 'Critical', runwayMonths: 4 } as never,
      governance: {
        clubPromises: [
          {
            id: 'cp-1',
            subject: 'Improve Goalkeeping Coaching',
            targetName: 'Board',
            status: 'at_risk',
            dueDate: '2027-01-25',
            source: 'board',
          },
        ],
        playerPromiseAudits: [
          {
            playerName: 'Unhappy Winger',
            promisedPlayingTime: 'Regular Starter',
            actualMinutesSharePct: 22,
            expectedMinMinutesSharePct: 60,
            status: 'breached',
          },
        ],
        pendingContractRenewals: [{ playerName: 'Midfielder' }],
        agentContractDiscussions: [{ playerName: 'Striker' }],
      } as never,
    },
    {
      finances: {
        wagePayrollWeekly: 1_150_000,
        wageBudgetWeekly: 1_000_000,
      } as never,
      mentoring: [
        {
          groupNumber: 1,
          label: 'Attack Unit',
          members: ['Bad Mentor', 'Good Youth', 'Other Youth'],
        },
      ] as never,
      recruitmentTargets: [
        {
          uid: 999,
          name: 'Reopened Target',
          isFreeAgent: true,
          contractExpiryMonths: 0,
        },
      ] as never,
    },
  );

  const latestJourneyReport = {
    fromDate: '2026-12-01',
    baseDiff: {
      kpiDeltas: {
        clubWagePayrollDeltaPw: 12_500,
      },
    },
  } as unknown as DeepJourneyReport;

  const res = buildManagerActionRadar({
    hydrated,
    players,
    staff,
    saveDate: '2027-01-15',
    latestJourneyReport,
    previousObservedMentoringGroups: [
      { groupNumber: 2, label: 'Defence Unit', members: ['Missing Captain', 'Missing CB'] },
    ],
    shortlistAgentQuotes: {
      '999': {
        targetUid: 999,
        dismissReason: 'too_expensive',
        interest: 'interested',
        quotedFee: 20_000_000,
      },
    } as never,
  });

  assert.equal(res.previousSaveDate, '2026-12-01');
  assert.equal(res.sinceLabel, 'Compared with 2026-12-01');
  assert.ok(res.counts.actNow >= 6);
  assert.ok(res.counts.soon >= 2);
  assert.ok(res.counts.fyi >= 2);
  assert.equal(res.counts.all, res.alerts.length);
  assert.equal(res.urgentCount, res.counts.actNow);

  // Verify tier sorting: all act_now precede soon, which precede fyi
  const tiers = res.alerts.map((a) => a.tier);
  const firstSoon = tiers.indexOf('soon');
  const firstFyi = tiers.indexOf('fyi');
  assert.ok(firstSoon > 0);
  assert.ok(firstFyi > firstSoon);
  assert.ok(tiers.slice(0, firstSoon).every((t) => t === 'act_now'));
  assert.ok(tiers.slice(firstSoon, firstFyi).every((t) => t === 'soon'));
  assert.ok(tiers.slice(firstFyi).every((t) => t === 'fyi'));

  // Verify all 7 domains represented
  const domains = new Set(res.alerts.map((a) => a.domain));
  for (const d of [
    'promises',
    'mentoring',
    'loans',
    'contracts',
    'finances',
    'shortlist',
    'squad_staff',
  ] as const) {
    assert.ok(domains.has(d), `Expected domain ${d}`);
  }

  // Verify wage-cap includes critical runway suffix
  const wageAlert = res.alerts.find((a) => a.id === 'wage-cap');
  assert.ok(wageAlert?.detail.includes('4m cash runway'));

  // Verify zero CA/PA or hidden attribute strings in any output
  for (const alert of res.alerts) {
    const combined = `${alert.title} ${alert.detail} ${alert.analystPrompt}`;
    assert.doesNotMatch(combined, /\b(?:CA|PA|current ability|potential ability)\b/i);
  }
});

test('buildManagerActionRadar covers pre-computed mentoringPlan, loanWatch, dismissedTargetRecheck, and runway branches', () => {
  const mentoringPlan = {
    existingGroupAudits: [
      { label: 'Midfield Group', status: 'undersized', note: 'Only 2 players in group.' },
    ],
    lifecycleAlerts: [],
  } as unknown as MentoringOptimizationPlan;

  const loanWatch = {
    loansOut: [],
    loansIn: [
      {
        name: 'Bench Loanee',
        minutes: 30,
        statsPending: false,
        verdict: 'Underused — Cut?',
        urgent: false,
        contractExpiresWithLoan: true,
      },
    ],
  } as unknown as LoanWatchSummary;

  const dismissedTargetRecheck = {
    items: [
      { name: 'Cheap Striker', triggers: [{ label: 'fee dropped 35%' }] },
      { name: 'Second Target', triggers: [{ label: 'free agent' }] },
    ],
  } as unknown as DismissedTargetRecheckReport;

  const hydrated = makeHydrated(
    {
      financialRunway: { status: 'Warning', runwayMonths: 10 } as never,
      governance: {
        clubPromises: [
          {
            id: 'cp-2',
            subject: 'Play Attacking Football',
            status: 'at_risk',
            dueDate: '2027-02-20',
            source: 'board',
          },
          {
            id: 'cp-met',
            subject: 'Already Met',
            status: 'met',
            dueDate: '2027-01-20',
            source: 'board',
          },
        ],
        playerPromiseAudits: [
          {
            playerName: 'Squad Rotation CM',
            promisedPlayingTime: 'Squad Player',
            actualMinutesSharePct: 30,
            expectedMinMinutesSharePct: 40,
            status: 'at_risk',
          },
        ],
      } as never,
    },
    {
      finances: { wagePayrollWeekly: 800_000, wageBudgetWeekly: 1_000_000 } as never,
    },
  );

  const latestJourneyReport = {
    fromDate: '2026-11-10',
    baseDiff: { kpiDeltas: { totalWageDeltaPw: -15_000 } },
  } as unknown as DeepJourneyReport;

  const res = buildManagerActionRadar({
    hydrated,
    players: [makePlayer({ expires: '30/11/2027' })],
    staff: [makeStaff({ role: 'Assistant Manager' })],
    saveDate: '2027-01-15',
    latestJourneyReport,
    mentoringPlan,
    loanWatch,
    dismissedTargetRecheck,
  });

  assert.ok(res.alerts.some((a) => a.id === 'mentoring-group-risk' && a.tier === 'soon'));
  assert.ok(res.alerts.some((a) => a.id === 'loans-underused' && a.title === 'Underused Loan-In'));
  assert.ok(res.alerts.some((a) => a.id === 'loans-contract-risk'));
  assert.ok(res.alerts.some((a) => a.id === 'runway' && a.tier === 'soon'));
  assert.ok(res.alerts.some((a) => a.id === 'wage-cap-shift' && a.tier === 'fyi'));
  assert.ok(
    res.alerts.some((a) => a.id === 'shortlist-reopened' && a.detail.includes('(+1 more)')),
  );
  assert.ok(res.alerts.some((a) => a.id === 'promises-playing-time' && a.tier === 'soon'));
  assert.ok(res.alerts.some((a) => a.id === 'promises-club' && a.tier === 'soon'));
  assert.ok(res.alerts.some((a) => a.id === 'staff-plan' && a.tier === 'fyi'));
});

test('buildManagerActionRadar handles mentoringPlan lifecycle alerts, inline undersized/aging mentors, and Fast Sync loan skip', () => {
  // 1. Fast Sync skips zeroed loan stats cleanly
  const fastHydrated = makeHydrated(
    {
      fastSync: true,
      loansOut: [{ name: 'Zeroed Loanee', loanClub: 'Derby', minutes: 0, rating: null }] as never,
    },
    {
      mentoring: [
        { groupNumber: 1, label: 'Tiny Group', members: ['Senior One', 'Youth One'] },
      ] as never,
      recruitmentTargets: [
        {
          uid: 10,
          name: 'Discount CB',
          isFreeAgent: false,
          transferValue: 5_000_000,
          contractExpiryMonths: 24,
        },
        {
          uid: 11,
          name: 'Bosman GK',
          isFreeAgent: false,
          transferValue: 12_000_000,
          contractExpiryMonths: 5,
        },
      ] as never,
    },
  );
  const fastRes = buildManagerActionRadar({
    hydrated: fastHydrated,
    players: [
      makePlayer({ name: 'Senior One', age: 28 }),
      makePlayer({ name: 'Youth One', age: 18 }),
    ],
    staff: [],
    saveDate: '2027-01-15',
    shortlistAgentQuotes: {
      '10': { targetUid: 10, interest: 'not_interested', quotedFee: 10_000_000 },
      '11': {
        targetUid: 11,
        dismissReason: 'wages',
        interest: 'interested',
        quotedFee: 12_000_000,
      },
    } as never,
  });
  assert.equal(fastRes.isPartialSync, true);
  assert.equal(
    fastRes.alerts.some((a) => a.id === 'loans-underused'),
    false,
  );
  assert.ok(
    fastRes.alerts.some(
      (a) => a.id === 'mentoring-group-risk' && a.detail.includes('only 2 players'),
    ),
  );
  assert.ok(
    fastRes.alerts.some(
      (a) => a.id === 'shortlist-reopened' && a.detail.includes('valuation dropped 50%'),
    ),
  );

  // 2. Inline aging/expiring mentor succession
  const agingRes = buildManagerActionRadar({
    hydrated: makeHydrated(
      {},
      {
        mentoring: [
          { groupNumber: 1, label: 'Core', members: ['Veteran', 'Kid A', 'Kid B'] },
        ] as never,
      },
    ),
    players: [
      makePlayer({ name: 'Veteran', age: 34 }),
      makePlayer({ name: 'Kid A', age: 18 }),
      makePlayer({ name: 'Kid B', age: 19 }),
    ],
    staff: [],
    saveDate: '2027-01-15',
  });
  assert.ok(agingRes.alerts.some((a) => a.id === 'mentoring-succession'));

  // 3. Broken mentoring member (partial group loss) + mentoringPlan dropped/slip/succession branches
  const brokenRes = buildManagerActionRadar({
    hydrated: makeHydrated(
      {},
      { mentoring: [{ groupNumber: 1, label: 'Core', members: ['Veteran', 'Kid A'] }] as never },
    ),
    players: [],
    staff: [],
    saveDate: '2027-01-15',
    previousObservedMentoringGroups: [
      { groupNumber: 1, label: 'Core', members: ['Veteran', 'Kid A', 'Sold Kid'] },
    ],
  });
  assert.ok(
    brokenRes.alerts.some((a) => a.id === 'mentoring-broken' && a.detail.includes('Sold Kid')),
  );

  const droppedPlanRes = buildManagerActionRadar({
    hydrated: makeHydrated(),
    players: [],
    staff: [],
    saveDate: '2027-01-15',
    mentoringPlan: {
      existingGroupAudits: [],
      lifecycleAlerts: [
        { kind: 'dropped_from_group', name: 'Left Winger', previousGroupLabel: 'Wing Unit' },
      ],
    } as unknown as MentoringOptimizationPlan,
  });
  assert.ok(droppedPlanRes.alerts.some((a) => a.id === 'mentoring-broken'));

  const slipPlanRes = buildManagerActionRadar({
    hydrated: makeHydrated(),
    players: [],
    staff: [],
    saveDate: '2027-01-15',
    mentoringPlan: {
      existingGroupAudits: [
        { label: 'Unit 2', status: 'det_slip_risk', note: 'Determination gap' },
      ],
      lifecycleAlerts: [],
    } as unknown as MentoringOptimizationPlan,
  });
  assert.ok(slipPlanRes.alerts.some((a) => a.id === 'mentoring-group-risk'));

  const succPlanRes = buildManagerActionRadar({
    hydrated: makeHydrated(),
    players: [],
    staff: [],
    saveDate: '2027-01-15',
    mentoringPlan: {
      existingGroupAudits: [],
      lifecycleAlerts: [
        { kind: 'mentor_succession', name: 'Old Captain', summary: 'Retiring soon' },
      ],
    } as unknown as MentoringOptimizationPlan,
  });
  assert.ok(succPlanRes.alerts.some((a) => a.id === 'mentoring-succession'));
});

test('per-save dismissal store persists across reloads, resets on newer saveDate, and restores cleanly', () => {
  const storage = createMemoryStorage();
  const clubKey = normalizeRadarClubKey('Brighton & Hove Albion');
  assert.equal(clubKey, 'club:brighton-hove-albion');
  assert.equal(normalizeRadarClubKey(''), 'club:default');

  // Dismiss two alerts on save 1
  const after1 = dismissRadarAlertForSave(clubKey, '2027-01-15', 'wage-cap', storage);
  assert.deepEqual([...after1], ['wage-cap']);
  const after2 = dismissRadarAlertForSave(clubKey, '15/01/2027', 'contracts', storage);
  assert.deepEqual([...after2], ['wage-cap', 'contracts']);

  // Reloading same saveDate preserves dismissals
  const readSame = readDismissedRadarAlertIds(clubKey, '2027-01-15', storage);
  assert.equal(readSame.has('wage-cap'), true);
  assert.equal(readSame.has('contracts'), true);

  // Selector respects dismissedAlertIds and increments dismissedCount
  const radar = buildManagerActionRadar({
    hydrated: makeHydrated(
      {},
      { finances: { wagePayrollWeekly: 1_200_000, wageBudgetWeekly: 1_000_000 } as never },
    ),
    players: [makePlayer({ expires: '30/06/2027' })],
    staff: [],
    saveDate: '2027-01-15',
    dismissedAlertIds: readSame,
  });
  assert.equal(radar.alerts.length, 0);
  assert.equal(radar.dismissedCount, 2);

  // Loading a newer saveDate automatically resets dismissals
  const readNewer = readDismissedRadarAlertIds(clubKey, '2027-02-01', storage);
  assert.equal(readNewer.size, 0);

  // Restoring clears storage entry
  const restored = restoreDismissedRadarAlertsForSave(clubKey, '2027-01-15', storage);
  assert.equal(restored.size, 0);
  assert.equal(readDismissedRadarAlertIds(clubKey, '2027-01-15', storage).size, 0);

  // Corrupt JSON fails safely
  storage.setItem(FM27_RADAR_DISMISSALS_KEY, '{broken');
  assert.deepEqual(parseRadarDismissalsStore(storage.getItem(FM27_RADAR_DISMISSALS_KEY)), {
    v: 1,
    clubs: {},
  });
});

test('R832: both promise radar alerts route to Hub Finances with Open Promises CTA', () => {
  const hydrated = makeHydrated({
    governance: {
      clubPromises: [
        {
          id: 'cp-1',
          subject: 'Improve Attacking Coaching',
          targetName: 'Board',
          status: 'breached',
          dueDate: '2027-01-20',
          source: 'board',
        },
      ],
      playerPromiseAudits: [
        {
          playerName: 'Star Winger',
          promisedPlayingTime: 'Star Player',
          actualMinutesSharePct: 30,
          expectedMinMinutesSharePct: 75,
          status: 'breached',
        },
      ],
      pendingContractRenewals: [],
      agentContractDiscussions: [],
    } as never,
  });

  const radar = buildManagerActionRadar({
    hydrated,
    players: [],
    staff: [],
    saveDate: '2027-01-15',
  });

  const playingTimeAlert = radar.alerts.find((a) => a.id === 'promises-playing-time');
  const clubPromiseAlert = radar.alerts.find((a) => a.id === 'promises-club');
  assert.ok(playingTimeAlert);
  assert.ok(clubPromiseAlert);
  for (const alert of [playingTimeAlert, clubPromiseAlert]) {
    assert.deepEqual(alert.target, { tab: 'sync', panel: 'finances' });
    assert.equal(alert.tab, 'sync');
    assert.equal(alert.hubPanel, 'finances');
    assert.equal(alert.ctaLabel, 'Open Promises');
  }
});

test('R832: undated imports support dismiss and restore and clear on club switch or dated save', () => {
  const storage = createMemoryStorage();
  const brighton = normalizeRadarClubKey('Brighton');
  const arsenal = normalizeRadarClubKey('Arsenal');

  const after1 = dismissRadarAlertForSave(brighton, '--', 'wage-cap', storage);
  assert.deepEqual([...after1], ['wage-cap']);
  const after2 = dismissRadarAlertForSave(brighton, '   ', 'contracts', storage);
  assert.deepEqual([...after2], ['wage-cap', 'contracts']);

  const readUndated = readDismissedRadarAlertIds(brighton, '--', storage);
  assert.equal(readUndated.has('wage-cap'), true);
  assert.equal(readUndated.has('contracts'), true);

  // Switching clubs isolates undated dismissals
  assert.equal(readDismissedRadarAlertIds(arsenal, '--', storage).size, 0);

  // Loading a dated save resets undated dismissals cleanly
  assert.equal(readDismissedRadarAlertIds(brighton, '2027-01-15', storage).size, 0);

  // Restoring clears undated dismissals
  const restored = restoreDismissedRadarAlertsForSave(brighton, '--', storage);
  assert.equal(restored.size, 0);
  assert.equal(readDismissedRadarAlertIds(brighton, '--', storage).size, 0);
});

test('readObservedMentoringGroupsForRadar reads valid snapshots and ignores corrupt storage', () => {
  const storage = createMemoryStorage();
  const clubKey = normalizeRadarClubKey('Brighton');
  storage.setItem(
    'fm27_mentoring_plan_v1',
    JSON.stringify({
      v: 1,
      clubs: {
        [clubKey]: {
          lastObservedActiveGroups: [
            { groupNumber: 1, label: 'Core Unit', members: ['Alice', 'Bob', 'Charlie'] },
            { groupNumber: 0, label: '', members: ['Dave'] },
            { members: [] },
          ],
        },
      },
    }),
  );

  const groups = readObservedMentoringGroupsForRadar(clubKey, storage);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.label, 'Core Unit');
  assert.equal(groups[1]?.label, 'Group 2');

  storage.setItem('fm27_mentoring_plan_v1', 'not-json');
  assert.deepEqual(readObservedMentoringGroupsForRadar(clubKey, storage), []);
});

test('R817: production fallback path (useManagerActionRadar shape) filters trialists, loaned-out injuries, zero-contract loanees, capped/same-save/signed shortlist targets, and catches 0m expiries', () => {
  // Exact production call shape: no precomputed loanWatch, mentoringPlan, or dismissedTargetRecheck
  const hydrated = makeHydrated(
    {
      loansOut: [
        {
          uid: 501,
          name: 'Undecoded Loanee',
          loanClub: 'Test FC',
          minutes: 450,
          rating: 7.0,
          loanMonthsLeft: 6,
          parentContractMonthsLeft: 0,
        },
        {
          uid: 502,
          name: 'Negative Loanee',
          loanClub: 'Test FC',
          minutes: 450,
          rating: 7.0,
          loanMonthsLeft: -1,
          parentContractMonthsLeft: 1,
        },
      ] as never,
    },
    {
      recruitmentTargets: [
        {
          uid: 601,
          name: 'Capped Target',
          transferValue: 1_000_000,
          transferValueState: 'capped',
          contractExpiryMonths: 24,
          isFreeAgent: false,
        },
        {
          uid: 602,
          name: 'Same-Save Target',
          transferValue: 5_000_000,
          transferValueState: 'ok',
          contractExpiryMonths: 3,
          isFreeAgent: false,
        },
        {
          uid: 603,
          name: 'Already Signed Target',
          transferValue: 2_000_000,
          transferValueState: 'ok',
          contractExpiryMonths: 2,
          isFreeAgent: true,
        },
        {
          uid: 604,
          name: 'Zero-Month Expiry Target',
          transferValue: 12_000_000,
          transferValueState: 'ok',
          contractExpiryMonths: 0,
          isFreeAgent: false,
        },
      ],
    },
  );

  const players: PlayerRecord[] = [
    makePlayer({
      id: 'p-trial',
      uid: 701,
      name: 'Injured Trialist',
      status: 'Injured',
      onTrial: true,
    }),
    {
      ...makePlayer({
        id: 'p-loaned-out',
        uid: 702,
        name: 'Injured Loaned Out',
        status: 'Injured',
        onLoan: true,
      }),
      isLoanedOut: true,
    } as PlayerRecord,
    makePlayer({ id: 'p-signed', uid: 603, name: 'Already Signed Target', status: 'Starter' }),
  ];

  const shortlistAgentQuotes = {
    601: {
      targetUid: 601,
      interest: 'interested' as const,
      dealType: 'permanent' as const,
      quotedWagePw: null,
      dismissReason: 'too_expensive' as const,
      quotedFee: 20_000_000,
      dismissedSaveDate: '2027-01-01',
      updatedAt: '2027-01-01T10:00:00Z',
    },
    602: {
      targetUid: 602,
      interest: 'interested' as const,
      dealType: 'permanent' as const,
      quotedWagePw: null,
      dismissReason: 'too_expensive' as const,
      quotedFee: 20_000_000,
      dismissedSaveDate: '2027-01-15',
      updatedAt: '2027-01-15T10:00:00Z',
    },
    603: {
      targetUid: 603,
      interest: 'interested' as const,
      dealType: 'permanent' as const,
      quotedWagePw: null,
      dismissReason: 'too_expensive' as const,
      quotedFee: 20_000_000,
      dismissedSaveDate: '2027-01-01',
      updatedAt: '2027-01-01T10:00:00Z',
    },
    604: {
      targetUid: 604,
      interest: 'interested' as const,
      dealType: 'permanent' as const,
      quotedWagePw: null,
      dismissReason: 'too_expensive' as const,
      quotedFee: 12_000_000,
      dismissedSaveDate: '2027-01-01',
      updatedAt: '2027-01-01T10:00:00Z',
    },
  };

  const radar = buildManagerActionRadar({
    hydrated,
    players,
    staff: [],
    saveDate: '2027-01-15',
    shortlistAgentQuotes,
  });

  // No Squad Availability alert for injured trialist or injured loaned-out player
  assert.equal(
    radar.alerts.some((a) => a.id === 'availability'),
    false,
  );

  // No Loan Contract Expiry Risk alert for parentContractMonthsLeft === 0 or negative loanMonthsLeft
  assert.equal(
    radar.alerts.some((a) => a.id === 'loans-contract-risk'),
    false,
  );

  // Target 604 (undecoded contractExpiryMonths: 0 with no expires date) must stay dismissed
  assert.equal(
    radar.alerts.some((a) => a.id === 'shortlist-reopened'),
    false,
    'Undecoded 0-month sentinel without expires date must not trigger shortlist-reopened',
  );

  // Decoded imminent 0-month target (parseable expires) and 1-6m target still trigger shortlist-reopened
  const hydratedWithRealExpiring = makeHydrated(
    {},
    {
      recruitmentTargets: [
        {
          uid: 605,
          name: 'Decoded Imminent Expiry Target',
          transferValue: 12_000_000,
          transferValueState: 'ok',
          contractExpiryMonths: 0,
          expires: '2027-02-01',
          isFreeAgent: false,
        },
        {
          uid: 606,
          name: 'Four-Month Expiry Target',
          transferValue: 10_000_000,
          transferValueState: 'ok',
          contractExpiryMonths: 4,
          isFreeAgent: false,
        },
      ],
    },
  );
  const realExpiringQuotes = {
    605: {
      targetUid: 605,
      interest: 'interested' as const,
      dealType: 'permanent' as const,
      quotedWagePw: null,
      dismissReason: 'too_expensive' as const,
      quotedFee: 12_000_000,
      dismissedSaveDate: '2027-01-01',
      updatedAt: '2027-01-01T10:00:00Z',
    },
    606: {
      targetUid: 606,
      interest: 'interested' as const,
      dealType: 'permanent' as const,
      quotedWagePw: null,
      dismissReason: 'too_expensive' as const,
      quotedFee: 10_000_000,
      dismissedSaveDate: '2027-01-01',
      updatedAt: '2027-01-01T10:00:00Z',
    },
  };
  const realExpiringRadar = buildManagerActionRadar({
    hydrated: hydratedWithRealExpiring,
    players: [],
    staff: [],
    saveDate: '2027-01-15',
    shortlistAgentQuotes: realExpiringQuotes,
  });
  const reopened = realExpiringRadar.alerts.find((a) => a.id === 'shortlist-reopened');
  assert.ok(reopened, 'Expected decoded imminent 0m and 4m targets to reopen alert');
  assert.match(reopened.detail, /Decoded Imminent Expiry Target/);
  assert.match(reopened.detail, /entered final 6m of contract/);
  assert.match(reopened.detail, /\+1 more/);

  // Genuine positive parentContractMonthsLeft <= loanMonthsLeft + 1 still alerts
  const hydratedWithRealRisk = makeHydrated({
    loansOut: [
      {
        uid: 503,
        name: 'Expiring Loanee',
        loanClub: 'Test FC',
        minutes: 450,
        rating: 7.0,
        loanMonthsLeft: 6,
        parentContractMonthsLeft: 6,
      },
    ] as never,
  });
  const riskRadar = buildManagerActionRadar({
    hydrated: hydratedWithRealRisk,
    players: [],
    staff: [],
    saveDate: '2027-01-15',
  });
  assert.equal(
    riskRadar.alerts.some((a) => a.id === 'loans-contract-risk'),
    true,
  );
});

test('R826: radar dismissal writers guard SecurityError/QuotaExceededError, emit quota warnings, isolate Demo Mode broadcasts, and notify same-tab subscribers', async () => {
  const {
    MAX_RADAR_DISMISSAL_CLUBS,
    MAX_RADAR_DISMISSAL_IDS,
    normalizeRadarDismissalsStore,
    notifyRadarDismissalsUpdated,
    subscribeRadarDismissalsUpdates,
  } = await import('./managerActionRadarDismissalsSchema');
  const { __resetFeedbackBusForTests, subscribeFeedback } = await import('./feedbackBus');
  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync');

  // 1. Pure normalizer caps clubs and alert IDs and strips malformed entries
  const oversizedClubs: Record<string, unknown> = {
    '': { saveDate: '2027-01-15', alertIds: ['a'] },
    'club:no-date': { saveDate: '  ', alertIds: ['a'] },
    'club:bad-entry': 'not-an-object',
    'club:bad-ids': { saveDate: '2027-01-15', alertIds: 'not-an-array' },
  };
  for (let i = 0; i < MAX_RADAR_DISMISSAL_CLUBS + 4; i += 1) {
    oversizedClubs[`club:c${i}`] = {
      saveDate: ' 2027-01-15 ',
      alertIds: Array.from({ length: MAX_RADAR_DISMISSAL_IDS + 5 }, (_, j) => `id-${j}`),
    };
  }
  const normalized = normalizeRadarDismissalsStore({ v: 1, clubs: oversizedClubs });
  assert.equal(Object.keys(normalized.clubs).length, MAX_RADAR_DISMISSAL_CLUBS);
  assert.equal(normalized.clubs['club:c0']?.saveDate, '2027-01-15');
  assert.equal(normalized.clubs['club:c0']?.alertIds.length, MAX_RADAR_DISMISSAL_IDS);
  assert.deepEqual(normalizeRadarDismissalsStore(null), { v: 1, clubs: {} });

  // 2. Same-tab pub/sub isolates storages, handles null storage, and cleans up on unsubscribe
  const storageA = createMemoryStorage();
  const storageB = createMemoryStorage();
  let callsA = 0;
  let callsB = 0;
  const unsubNull = subscribeRadarDismissalsUpdates(() => {
    callsA += 100;
  }, null);
  notifyRadarDismissalsUpdated(null);
  unsubNull();
  const unsubA = subscribeRadarDismissalsUpdates(() => {
    callsA += 1;
  }, storageA);
  const unsubB = subscribeRadarDismissalsUpdates(() => {
    callsB += 1;
  }, storageB);
  notifyRadarDismissalsUpdated(storageA);
  assert.equal(callsA, 1);
  assert.equal(callsB, 0);
  unsubA();
  notifyRadarDismissalsUpdated(storageA);
  assert.equal(callsA, 1);
  unsubB();

  // 3. Blocked getItem (SecurityError) and QuotaExceededError never throw and emit storage warnings
  const warnings: string[] = [];
  let unsubFeedback = () => {};
  const resetWarnings = () => {
    unsubFeedback();
    __resetFeedbackBusForTests();
    warnings.length = 0;
    unsubFeedback = subscribeFeedback((msg) => warnings.push(msg.text));
  };
  resetWarnings();

  const posted: Array<{ storeId?: string }> = [];
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      BroadcastChannel: class FakeBroadcastChannel {
        postMessage(msg: { storeId?: string }) {
          posted.push(msg);
        }
        addEventListener() {}
        removeEventListener() {}
        close() {}
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
  resetCrossTabSyncForTests('tab-radar-r826');

  try {
    const securityErrorStorage = {
      getItem: () => {
        const err = new Error('Blocked');
        err.name = 'SecurityError';
        throw err;
      },
      setItem: () => {},
    };
    const dismissedBlocked = dismissRadarAlertForSave(
      'club:brighton',
      '2027-01-15',
      'wage-cap',
      securityErrorStorage,
    );
    assert.deepEqual([...dismissedBlocked], ['wage-cap']);
    assert.equal(posted.length, 0);
    assert.ok(warnings.length >= 1);

    resetWarnings();
    const restoredBlocked = restoreDismissedRadarAlertsForSave(
      'club:brighton',
      '2027-01-15',
      securityErrorStorage,
    );
    assert.equal(restoredBlocked.size, 0);
    assert.equal(posted.length, 0);
    assert.ok(warnings.length >= 1);

    // QuotaExceededError on setItem does not throw, does not broadcast, and emits warning
    resetWarnings();
    const quotaBacking = new Map<string, string>([
      [
        FM27_RADAR_DISMISSALS_KEY,
        JSON.stringify({
          v: 1,
          clubs: { 'club:brighton': { saveDate: '2027-01-15', alertIds: ['contracts'] } },
        }),
      ],
    ]);
    const quotaStorage = {
      getItem: (k: string) => quotaBacking.get(k) ?? null,
      setItem: () => {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      },
    };
    const dismissedQuota = dismissRadarAlertForSave(
      'club:brighton',
      '2027-01-15',
      'wage-cap',
      quotaStorage,
    );
    assert.deepEqual([...dismissedQuota], ['contracts', 'wage-cap']);
    assert.equal(posted.length, 0);
    assert.ok(warnings.length >= 1);

    resetWarnings();
    const restoredQuota = restoreDismissedRadarAlertsForSave(
      'club:brighton',
      '2027-01-15',
      quotaStorage,
    );
    assert.equal(restoredQuota.size, 0);
    assert.equal(posted.length, 0);
    assert.ok(warnings.length >= 1);

    // Demo Mode memory storage writes succeed and notify same-tab, but NEVER broadcast cross-tab
    const demoStorage = createMemoryStorage();
    let demoSameTabCalls = 0;
    const unsubDemo = subscribeRadarDismissalsUpdates(() => {
      demoSameTabCalls += 1;
    }, demoStorage);
    dismissRadarAlertForSave('club:brighton', '2027-01-15', 'wage-cap', demoStorage);
    restoreDismissedRadarAlertsForSave('club:brighton', '2027-01-15', demoStorage);
    unsubDemo();
    assert.equal(demoSameTabCalls, 2);
    assert.equal(posted.length, 0);

    // Persistent (non-memory) storage writes notify same-tab AND publish cross-tab updates
    const persistentMap = new Map<string, string>();
    const persistentStorage = {
      getItem: (k: string) => persistentMap.get(k) ?? null,
      setItem: (k: string, v: string) => void persistentMap.set(k, v),
    };
    let persistentSameTabCalls = 0;
    const unsubPersistent = subscribeRadarDismissalsUpdates(() => {
      persistentSameTabCalls += 1;
    }, persistentStorage);
    dismissRadarAlertForSave('club:brighton', '2027-01-15', 'wage-cap', persistentStorage);
    restoreDismissedRadarAlertsForSave('club:brighton', '2027-01-15', persistentStorage);
    unsubPersistent();
    assert.equal(persistentSameTabCalls, 2);
    assert.deepEqual(
      posted.map((m) => m.storeId),
      ['radarDismissals', 'radarDismissals'],
    );
  } finally {
    unsubFeedback();
    __resetFeedbackBusForTests();
    resetCrossTabSyncForTests();
    if (prevWindow) {
      Object.defineProperty(globalThis, 'window', prevWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('R870: assigns focusSection only to promise, loan, and contract alerts', () => {
  const hydrated = makeHydrated(
    {
      governance: {
        playerPromiseAudits: [
          {
            playerId: 'p-1',
            playerName: 'Sam Peeters',
            position: 'ST',
            promisedPlayingTime: 'Star Player',
            minutesPlayed: 180,
            actualMinutesSharePct: 18,
            expectedMinMinutesSharePct: 75,
            status: 'breached',
            note: 'Below promised share',
          },
        ],
        clubPromises: [
          {
            id: 'cp-1',
            subject: 'Improve coaching staff',
            summary: 'Improve coaching staff',
            dueDate: '2027-01-20',
            status: 'at_risk',
            source: 'save_binary',
          },
        ],
        pendingContractRenewals: [{ id: 'ren-1', playerName: 'Midfielder' }],
        agentContractDiscussions: [],
      } as unknown as NonNullable<Parameters<typeof makeHydrated>[0]>['governance'],
      loansOut: [
        {
          uid: 901,
          name: 'Loanee A',
          position: 'CM',
          age: 20,
          abilityStars: 3,
          potentialStars: 4,
          loanClub: 'Gent',
          appearances: 2,
          minutes: 15,
          goals: 0,
          assists: 0,
          rating: 6.4,
          parentContractMonthsLeft: 4,
          loanMonthsLeft: 4,
          wageContributionPct: 50,
          optionFee: null,
          mandatoryFee: null,
          recallClause: true,
        },
      ] as unknown as NonNullable<Parameters<typeof makeHydrated>[0]>['loansOut'],
    },
    {
      finances: {
        wagePayrollWeekly: 1_250_000,
        wageBudgetWeekly: 1_000_000,
      },
      mentoring: [{ groupNumber: 1, label: 'Group 1', members: ['Mentor A'] }],
    },
  );
  const players = [
    makePlayer({
      id: 'p-exp',
      uid: 101,
      name: 'Expiring Starter',
      expires: '30/05/2027',
      status: 'Injured',
    }),
  ];
  const staff = [makeStaff({ expires: '30/05/2027' })];

  const radar = buildManagerActionRadar({
    hydrated,
    players,
    staff,
    saveDate: '2027-01-15',
  });

  const byId = new Map(radar.alerts.map((alert) => [alert.id, alert]));
  assert.equal(byId.get('promises-playing-time')?.focusSection, 'promises_playing_time');
  assert.equal(byId.get('promises-club')?.focusSection, 'promises_club');
  assert.equal(byId.get('loans-underused')?.focusSection, 'decisions_loans');
  assert.equal(byId.get('loans-contract-risk')?.focusSection, 'decisions_loans');
  assert.equal(byId.get('contracts')?.focusSection, 'decisions_expiring');
  assert.equal(byId.get('contract-talks')?.focusSection, 'decisions_expiring');

  for (const alert of radar.alerts) {
    if (
      alert.id !== 'promises-playing-time' &&
      alert.id !== 'promises-club' &&
      alert.id !== 'loans-underused' &&
      alert.id !== 'loans-contract-risk' &&
      alert.id !== 'contracts' &&
      alert.id !== 'contract-talks'
    ) {
      assert.equal(
        alert.focusSection,
        undefined,
        `Unexpected focusSection on non-targeted alert ${alert.id}`,
      );
    }
  }
});

test('routes Squad Availability alert to squad medical panel for injured, suspended, and combined cases', () => {
  const injuredPlayer = makePlayer({
    id: 'p-inj-1',
    uid: 901,
    name: 'Injured Starter',
    status: 'Injured',
  });
  const activeSuspension = {
    playerUid: 902,
    playerName: 'Banned Midfielder',
    matchesRemaining: 2,
    competitionName: 'Premier League',
    scope: 'league' as const,
    reason: 'Red Card',
  };

  const injuredOnlyRadar = buildManagerActionRadar({
    hydrated: makeHydrated(),
    players: [injuredPlayer],
    staff: [],
    saveDate: '2027-01-15',
  });
  const injuredAlert = injuredOnlyRadar.alerts.find((a) => a.id === 'availability');
  assert.ok(injuredAlert, 'Expected availability alert when a first-team player is injured');
  assert.equal(injuredAlert.tier, 'act_now');
  assert.deepEqual(injuredAlert.target, { tab: 'squad', panel: 'medical' });
  assert.equal(injuredAlert.tab, 'squad');
  assert.equal(injuredAlert.ctaLabel, 'Open Medical');
  assert.equal(injuredAlert.detail, '1 injured');

  const suspendedOnlyRadar = buildManagerActionRadar({
    hydrated: makeHydrated({ activeSuspensions: [activeSuspension] }),
    players: [makePlayer({ id: 'p-fit-1', uid: 902, name: 'Banned Midfielder' })],
    staff: [],
    saveDate: '2027-01-15',
  });
  const suspendedAlert = suspendedOnlyRadar.alerts.find((a) => a.id === 'availability');
  assert.ok(suspendedAlert, 'Expected availability alert when a player is suspended');
  assert.equal(suspendedAlert.tier, 'act_now');
  assert.deepEqual(suspendedAlert.target, { tab: 'squad', panel: 'medical' });
  assert.equal(suspendedAlert.tab, 'squad');
  assert.equal(suspendedAlert.ctaLabel, 'Open Medical');
  assert.equal(suspendedAlert.detail, '1 suspended');

  const combinedRadar = buildManagerActionRadar({
    hydrated: makeHydrated({ activeSuspensions: [activeSuspension] }),
    players: [injuredPlayer, makePlayer({ id: 'p-fit-2', uid: 902, name: 'Banned Midfielder' })],
    staff: [],
    saveDate: '2027-01-15',
  });
  const combinedAlert = combinedRadar.alerts.find((a) => a.id === 'availability');
  assert.ok(combinedAlert, 'Expected availability alert when players are injured and suspended');
  assert.equal(combinedAlert.tier, 'act_now');
  assert.deepEqual(combinedAlert.target, { tab: 'squad', panel: 'medical' });
  assert.equal(combinedAlert.tab, 'squad');
  assert.equal(combinedAlert.ctaLabel, 'Open Medical');
  assert.equal(combinedAlert.detail, '1 injured · 1 suspended');
});

test('buildManagerActionRadar computes typed coverage across empty, squad_view, fast_sync, and full modes', () => {
  const emptyRadar = buildManagerActionRadar({
    hydrated: null,
    players: [],
    staff: [],
    saveDate: '--',
  });
  assert.deepEqual(emptyRadar.coverage, {
    mode: 'empty',
    isComplete: false,
    skippedDomains: [],
    unverifiedPlayingTimePromiseCount: 0,
  });

  const squadViewRadar = buildManagerActionRadar({
    hydrated: null,
    players: [makePlayer({ id: 'sv-1', uid: 1001, name: 'Squad View Player' })],
    staff: [],
    saveDate: '2027-01-15',
  });
  assert.deepEqual(squadViewRadar.coverage, {
    mode: 'squad_view',
    isComplete: false,
    skippedDomains: ['promises', 'mentoring', 'loans', 'finances', 'shortlist'],
    unverifiedPlayingTimePromiseCount: 0,
  });
  assert.equal(squadViewRadar.isPartialSync, false);

  const fastSyncHydrated = makeHydrated({
    fastSync: true,
    governance: {
      clubPromises: [],
      playerPromiseAudits: [
        {
          playerId: 'unv-1',
          playerName: 'Unverified Starter',
          position: 'MC',
          promisedPlayingTime: 'Regular Starter',
          actualMinutesSharePct: 0,
          expectedMinMinutesSharePct: 60,
          minutesPlayed: 0,
          status: 'unverified',
          note: 'Fast Sync skipped season stats',
        },
        {
          playerId: 'unv-2',
          playerName: 'Unverified Star',
          position: 'ST',
          promisedPlayingTime: 'Star Player',
          actualMinutesSharePct: 0,
          expectedMinMinutesSharePct: 75,
          minutesPlayed: 0,
          status: 'unverified',
          note: 'Fast Sync skipped season stats',
        },
      ],
      pendingContractRenewals: [],
      agentContractDiscussions: [],
    } as unknown as HydratedSaveState['governance'],
  });
  const fastSyncRadar = buildManagerActionRadar({
    hydrated: fastSyncHydrated,
    players: [makePlayer({ id: 'fs-1', uid: 1002, name: 'Fast Sync Player' })],
    staff: [],
    saveDate: '2027-01-15',
  });
  assert.deepEqual(fastSyncRadar.coverage, {
    mode: 'fast_sync',
    isComplete: false,
    skippedDomains: ['promises', 'loans'],
    unverifiedPlayingTimePromiseCount: 2,
  });
  assert.equal(fastSyncRadar.isPartialSync, true);

  const fullHydrated = makeHydrated({ fastSync: false });
  const fullRadar = buildManagerActionRadar({
    hydrated: fullHydrated,
    players: [makePlayer({ id: 'full-1', uid: 1003, name: 'Full Save Player' })],
    staff: [],
    saveDate: '2027-01-15',
  });
  assert.deepEqual(fullRadar.coverage, {
    mode: 'full',
    isComplete: true,
    skippedDomains: [],
    unverifiedPlayingTimePromiseCount: 0,
  });
});
