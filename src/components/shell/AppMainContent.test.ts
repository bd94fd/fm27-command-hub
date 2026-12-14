import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {
  AppMainContent,
  buildClubFinancialInput,
  buildRecruitmentLeagueContext,
  type AppMainContentProps,
} from './AppMainContent';
import { RecruitmentWorkspace } from '../RecruitmentWorkspace';
import { SquadAnalyticsTable } from '../SquadAnalyticsTable';
import type { PlayerRecord } from '../../types/fm27';
import type {
  ClubGovernanceState,
  RecruitmentTarget,
} from '../../types/fmSave';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import { computeCompetitiveSummary } from '../../utils/competitiveSummary';

type HookEntry = {
  kind: 'memo' | 'state' | 'ref' | 'callback' | 'effect' | 'deferred';
  value: unknown;
  deps?: ReadonlyArray<unknown> | null;
};

function depsEqual(
  prev: ReadonlyArray<unknown> | null | undefined,
  next: ReadonlyArray<unknown> | null | undefined
): boolean {
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

function createHookRunner<P>(
  component: (props: P) => React.ReactElement | null
): (props: P) => React.ReactElement | null {
  const hooks: HookEntry[] = [];
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: {
        H: Record<string, unknown> | null;
      };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  return (props: P): React.ReactElement | null => {
    let idx = 0;
    const prevDispatcher = internals.H;
    const dispatcher: Record<string, unknown> = {
      useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
        const i = idx++;
        if (!hooks[i]) {
          const val = typeof initial === 'function' ? (initial as () => T)() : initial;
          hooks[i] = { kind: 'state', value: val };
        }
        const setter = (next: T | ((prev: T) => T)) => {
          hooks[i].value =
            typeof next === 'function'
              ? (next as (prev: T) => T)(hooks[i].value as T)
              : next;
        };
        return [hooks[i].value as T, setter];
      },
      useMemo<T>(factory: () => T, deps?: ReadonlyArray<unknown> | null): T {
        const i = idx++;
        const prev = hooks[i];
        if (prev && depsEqual(prev.deps, deps)) {
          return prev.value as T;
        }
        const value = factory();
        hooks[i] = { kind: 'memo', value, deps: deps ? [...deps] : deps };
        return value;
      },
      useCallback<T extends (...args: never[]) => unknown>(
        cb: T,
        deps?: ReadonlyArray<unknown> | null
      ): T {
        const i = idx++;
        const prev = hooks[i];
        if (prev && depsEqual(prev.deps, deps)) {
          return prev.value as T;
        }
        hooks[i] = { kind: 'callback', value: cb, deps: deps ? [...deps] : deps };
        return cb;
      },
      useRef<T>(initial: T): { current: T } {
        const i = idx++;
        if (!hooks[i]) {
          hooks[i] = { kind: 'ref', value: { current: initial } };
        }
        return hooks[i].value as { current: T };
      },
      useEffect() {
        idx++;
      },
      useLayoutEffect() {
        idx++;
      },
      useDeferredValue<T>(value: T): T {
        const i = idx++;
        hooks[i] = { kind: 'deferred', value };
        return value;
      },
      useContext<T>(ctx: React.Context<T>): T {
        const val = (ctx as unknown as { _currentValue: T })._currentValue;
        if (val !== null && val !== undefined) return val;
        return {
          targets: [],
          toggle: () => 'added',
          remove: () => {},
          clear: () => {},
          isSelected: () => false,
          openCompare: () => {},
          closeCompare: () => {},
          isCompareOpen: false,
        } as unknown as T;
      },
    };

    internals.H = dispatcher;
    try {
      return component(props);
    } finally {
      internals.H = prevDispatcher;
    }
  };
}

function findElementProps(
  node: unknown,
  predicate: (props: Record<string, unknown>) => boolean
): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementProps(child, predicate);
      if (found) return found;
    }
    return null;
  }
  const el = node as { props?: Record<string, unknown> };
  if (el.props) {
    if (predicate(el.props)) return el.props;
    if ('children' in el.props) {
      return findElementProps(el.props.children, predicate);
    }
  }
  return null;
}

function makePlayer(id: string, name: string, position: string): PlayerRecord {
  return {
    id,
    name,
    number: 8,
    position,
    apps: '15',
    minutes: 1200,
    rating: 7.05,
    goals: 3,
    xG: 2.1,
    xGPer90: 0.16,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.11,
    drbPer90: 1.2,
    prPassesPer90: 4.5,
    hdrPct: 55,
    intPer90: 1.4,
    tckPct: 72,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2028',
    contractExpiryMonths: 17,
    nation: 'Belgium',
    wagePw: 600,
    status: 'Starter',
    teamSlot: 0,
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 11,
      determination: 15,
      passing: 14,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 12,
      marking: 11,
      positioning: 12,
      anticipation: 13,
      composure: 13,
      concentration: 12,
      crossing: 11,
      dribbling: 12,
      technique: 13,
      vision: 13,
      strength: 12,
      agility: 12,
      balance: 12,
      naturalFitness: 13,
      heading: 11,
      teamwork: 14,
      leadership: 12,
      reflexes: 10,
      handling: 10,
      aerialReach: 10,
      commandOfArea: 10,
      oneOnOnes: 10,
    },
  };
}

function makeTarget(uid: number, name: string, primaryPosition: string): RecruitmentTarget {
  return {
    uid,
    name,
    primaryPosition,
    age: 21,
    nationality: 'Belgium',
    currentClub: 'Free Agent',
    shortlistOrigin: 'in_game_shortlist',
    personality: 'Professional',
    preferredFoot: 'Right',
    currentWagePw: 0,
    transferValue: 0,
    transferValueState: 'zero',
    isFreeAgent: true,
    isLoanCandidate: false,
    contractExpiryMonths: 0,
    expires: 'Free',
    demandedWageEur: 320,
    scoutBadges: ['Consistent Performer'],
    traits: ['Plays One-Twos'],
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 12,
      determination: 15,
      passing: 14,
      finishing: 12,
      tackling: 13,
      firstTouch: 14,
      decisions: 13,
      workRate: 14,
      offTheBall: 13,
      marking: 12,
      positioning: 13,
      anticipation: 13,
      composure: 13,
      concentration: 13,
      crossing: 12,
      dribbling: 13,
      technique: 14,
      vision: 13,
      strength: 12,
      agility: 13,
      balance: 13,
      naturalFitness: 14,
      heading: 11,
      teamwork: 14,
      leadership: 12,
      reflexes: 10,
      handling: 10,
      aerialReach: 10,
      commandOfArea: 10,
      oneOnOnes: 10,
    },
  };
}

function makeHydratedSave(overrides?: Partial<HydratedSaveState>): HydratedSaveState {
  const base = {
    canonicalBalanceNum: 950000,
    balanceLabel: '€950k',
    wageComplianceLabel: '€10.5k / €14.0k',
    financialRunway: { monthlyBurnRate: -12000 },
    recruitmentTargets: [makeTarget(101, 'Lucas Janssens', 'CM')],
    competitionRules: {
      competitionName: 'Rules Competition',
      maxSquadSize: 25,
      minHomegrownClub: 4,
      minHomegrownNation: 8,
      maxForeignPlayers: null,
      matchdaySubsLimit: 5,
      u21Exempt: true,
    },
    divisionBenchmarks: {
      competitionName: 'Benchmark League',
      clubCount: 18,
    },
    governance: {
      boardObjectives: [{ target: 'Avoid relegation' }],
      captaincy: {
        captainName: 'Jan Peeters',
        viceCaptainName: 'Tom De Smet',
      },
    },
    loansOut: [],
    fastSync: false,
    decodedPayload: {
      meta: { clubName: 'RFC Liege' },
      finances: {
        balance: 900000,
        wagePayrollWeekly: 10500,
        wageBudgetWeekly: 14000,
        transferBudgetRemaining: 180000,
      },
      leagueStanding: {
        competitionName: 'Challenger Pro League',
        position: 4,
        totalTeams: 16,
        points: 34,
        played: 18,
      },
      transferWindows: { isOpen: true },
      mentoring: [{ name: 'Unit A', members: ['Jan Peeters'] }],
      activeTransferOffers: [],
      recruitmentTargets: [makeTarget(101, 'Lucas Janssens', 'CM')],
      upcomingFixtures: [],
      playedMatches: [],
    },
  };
  return { ...base, ...overrides } as unknown as HydratedSaveState;
}

function makeAppMainProps(
  overrides: Partial<AppMainContentProps> = {}
): AppMainContentProps {
  const noop = () => {};
  const players = [
    makePlayer('p-1', 'Jan Peeters', 'CM'),
    makePlayer('p-2', 'Tom De Smet', 'CB'),
    makePlayer('p-3', 'Kobe Maes', 'GK'),
  ];
  return {
    activeTab: 'recruitment',
    mobileHomeOpen: false,
    isKeyboardOpen: false,
    backgroundSyncStatus: null,
    hydratedFmSave: makeHydratedSave(),
    liveGovernance: null,
    liveLastMatchTactic: null,
    clubName: 'RFC Liege',
    managerName: 'Manager',
    saveDate: '15/01/2027',
    nextFixture: 'vs Lommel',
    leagueStandingSub: '4th · 34 pts',
    balance: '€950k',
    wageSpend: '€10.5k/w',
    playerBasicWeekly: 10500,
    summary: computeCompetitiveSummary([]),
    hasManualMatches: false,
    manualMatchCount: 0,
    isRestoredFromMemory: false,
    showMobileDetails: false,
    players,
    staff: [],
    matches: [],
    recruitmentCases: [],
    shortlists: [],
    trackedTargets: [],
    activeShape: '4-2-3-1' as AppMainContentProps['activeShape'],
    customSlots: [],
    applyToAnalystOnly: false,
    tacticsSubTab: 'pitch',
    dictionaryVersion: 1,
    hubPanel: 'analyst',
    latestJourneyReport: null,
    snapshotResetNonce: 0,
    pendingAnalystPrompt: null,
    externalFmFile: null,
    getLatestJourneyReportAsync: async () => null,
    onSelectTab: noop,
    onOpenHome: noop,
    onOpenMobileSection: noop,
    onQuickSync: noop,
    onOpenKnowledgeBase: noop,
    onOpenShare: noop,
    onPanelChange: noop,
    onJourneyReportChange: noop,
    onUpdateSaveDate: noop,
    onClearPendingPrompt: noop,
    onClearExternalFmFile: noop,
    onToggleMobileDetails: noop,
    onSelectPlayer: noop,
    onSelectStaff: noop,
    onBusyStateChange: noop,
    onAddMatch: noop,
    onApplyPlayerUpdates: noop,
    onBulkMergePlayers: noop as unknown as AppMainContentProps['onBulkMergePlayers'],
    onApplyDecodedFmSave: noop as unknown as AppMainContentProps['onApplyDecodedFmSave'],
    onBackgroundSyncStatusChange: noop,
    onChangeShape: noop,
    onChangeCustomSlots: noop,
    onChangeApplyToAnalystOnly: noop,
    onSubTabChange: noop,
    onAskAnalystPrompt: noop,
    onOpenCalibrationLab: noop,
    onToggleTrackTarget: () => false,
    onAddCase: noop,
    onUpdateCase: noop,
    onDeleteCase: noop,
    onCreateShortlist: noop,
    onDeleteShortlist: noop,
    onRemoveFromShortlist: noop,
    ...overrides,
  };
}

test('buildClubFinancialInput matches prior output for hydrated, null, and missing-finances saves', () => {
  const hydrated = makeHydratedSave();
  assert.deepEqual(buildClubFinancialInput(hydrated), {
    balanceNum: 950000,
    wagePayrollWeekly: 10500,
    wageBudgetWeekly: 14000,
    transferBudgetRemaining: 180000,
    monthlyBurnRate: -12000,
  });

  // Exact nullability behavior when hydratedFmSave is null (undefined !== null -> null-filled object)
  assert.deepEqual(buildClubFinancialInput(null), {
    balanceNum: null,
    wagePayrollWeekly: null,
    wageBudgetWeekly: null,
    transferBudgetRemaining: null,
    monthlyBurnRate: null,
  });

  // Returns null when both decodedPayload.finances is missing and canonicalBalanceNum is null
  const missingBoth = makeHydratedSave({
    canonicalBalanceNum: null,
    decodedPayload: {
      ...hydrated.decodedPayload,
      finances: null,
    },
  });
  assert.equal(buildClubFinancialInput(missingBoth), null);

  // Returns object when finances is missing but canonicalBalanceNum is 0
  const zeroBalanceOnly = makeHydratedSave({
    canonicalBalanceNum: 0,
    financialRunway: null,
    decodedPayload: {
      ...hydrated.decodedPayload,
      finances: null,
    },
  });
  assert.deepEqual(buildClubFinancialInput(zeroBalanceOnly), {
    balanceNum: 0,
    wagePayrollWeekly: null,
    wageBudgetWeekly: null,
    transferBudgetRemaining: null,
    monthlyBurnRate: null,
  });
});

test('buildRecruitmentLeagueContext matches prior output and applies liveGovernance overrides', () => {
  const hydrated = makeHydratedSave();
  const baseContext = buildRecruitmentLeagueContext(hydrated, null);
  assert.deepEqual(baseContext, {
    competitionName: 'Challenger Pro League',
    leaguePosition: 4,
    totalClubs: 16,
    points: 34,
    played: 18,
    competitionRules: hydrated.competitionRules,
    transferWindowOpen: true,
    boardObjectiveSummary: 'Avoid relegation',
    mentoringGroups: hydrated.decodedPayload.mentoring,
  });

  // liveGovernance overrides boardObjectives without a new hydratedFmSave reference
  const liveGov = {
    boardObjectives: [{ target: 'Qualify for promotion play-offs' }],
  } as unknown as ClubGovernanceState;
  const overridden = buildRecruitmentLeagueContext(hydrated, liveGov);
  assert.equal(overridden.boardObjectiveSummary, 'Qualify for promotion play-offs');

  // Fallback chain when leagueStanding is absent
  const withoutStanding = makeHydratedSave({
    decodedPayload: {
      ...hydrated.decodedPayload,
      leagueStanding: null,
      transferWindows: null,
      mentoring: undefined,
    } as unknown as HydratedSaveState['decodedPayload'],
  });
  const fallbackContext = buildRecruitmentLeagueContext(withoutStanding, null);
  assert.equal(fallbackContext.competitionName, 'Benchmark League');
  assert.equal(fallbackContext.totalClubs, 18);
  assert.equal(fallbackContext.transferWindowOpen, null);
  assert.equal(fallbackContext.mentoringGroups, null);

  // Null save returns null-filled league context
  assert.deepEqual(buildRecruitmentLeagueContext(null, null), {
    competitionName: null,
    leaguePosition: null,
    totalClubs: null,
    points: null,
    played: null,
    competitionRules: null,
    transferWindowOpen: null,
    boardObjectiveSummary: null,
    mentoringGroups: null,
  });
});

test('AppMainContent memoizes finances and leagueContext across unrelated shell re-renders and updates on liveGovernance changes', () => {
  const renderShell = createHookRunner(AppMainContent);
  const hydratedFmSave = makeHydratedSave();

  const firstTree = renderShell(
    makeAppMainProps({ activeTab: 'recruitment', hydratedFmSave, showMobileDetails: false })
  );
  const secondTree = renderShell(
    makeAppMainProps({ activeTab: 'recruitment', hydratedFmSave, showMobileDetails: true })
  );

  const firstRecProps = findElementProps(
    firstTree,
    (p) => 'scoutedTargets' in p && 'leagueContext' in p
  );
  const secondRecProps = findElementProps(
    secondTree,
    (p) => 'scoutedTargets' in p && 'leagueContext' in p
  );
  assert.ok(firstRecProps && secondRecProps);
  assert.equal(
    Object.is(firstRecProps.finances, secondRecProps.finances),
    true,
    'finances reference must stay stable across unrelated shell updates'
  );
  assert.equal(
    Object.is(firstRecProps.leagueContext, secondRecProps.leagueContext),
    true,
    'leagueContext reference must stay stable across unrelated shell updates'
  );

  // Updating liveGovernance immediately updates leagueContext while keeping finances stable
  const nextGovernance = {
    boardObjectives: [{ target: 'Win the league' }],
  } as unknown as ClubGovernanceState;
  const thirdTree = renderShell(
    makeAppMainProps({
      activeTab: 'recruitment',
      hydratedFmSave,
      liveGovernance: nextGovernance,
      showMobileDetails: false,
    })
  );
  const thirdRecProps = findElementProps(
    thirdTree,
    (p) => 'scoutedTargets' in p && 'leagueContext' in p
  );
  assert.ok(thirdRecProps);
  assert.equal(
    Object.is(firstRecProps.finances, thirdRecProps.finances),
    true,
    'finances reference should not change when only liveGovernance changes'
  );
  assert.equal(
    Object.is(firstRecProps.leagueContext, thirdRecProps.leagueContext),
    false,
    'leagueContext must recompute when liveGovernance changes'
  );
  assert.equal(
    (thirdRecProps.leagueContext as { boardObjectiveSummary: string | null }).boardObjectiveSummary,
    'Win the league'
  );
});

test('RecruitmentWorkspace and SquadAnalyticsTable do not recompute audits across unchanged re-renders', () => {
  const renderShell = createHookRunner(AppMainContent);
  const renderRecruitment = createHookRunner(
    RecruitmentWorkspace as unknown as (props: Record<string, unknown>) => React.ReactElement | null
  );
  const renderSquad = createHookRunner(
    SquadAnalyticsTable as unknown as (props: Record<string, unknown>) => React.ReactElement | null
  );

  const hydratedFmSave = makeHydratedSave();
  const baseProps = makeAppMainProps({ hydratedFmSave });

  // Recruitment tab: 3 shell re-renders with unchanged save inputs
  const recShell1 = renderShell({ ...baseProps, activeTab: 'recruitment', showMobileDetails: false });
  const recProps1 = findElementProps(recShell1, (p) => 'scoutedTargets' in p && 'leagueContext' in p);
  assert.ok(recProps1);
  const recTree1 = renderRecruitment(recProps1);
  const decisions1 = findElementProps(recTree1, (p) => 'audit' in p && 'shortlistByBucketCode' in p);
  assert.ok(decisions1);

  const recShell2 = renderShell({ ...baseProps, activeTab: 'recruitment', showMobileDetails: true });
  const recProps2 = findElementProps(recShell2, (p) => 'scoutedTargets' in p && 'leagueContext' in p);
  assert.ok(recProps2);
  const recTree2 = renderRecruitment(recProps2);
  const decisions2 = findElementProps(recTree2, (p) => 'audit' in p && 'shortlistByBucketCode' in p);
  assert.ok(decisions2);

  // Even when a caller passes fresh wrapper objects with identical field values, audit & shortlistAudit stay stable
  const recTree3 = renderRecruitment({
    ...recProps2,
    finances: { ...(recProps2.finances as Record<string, unknown>) },
    leagueContext: { ...(recProps2.leagueContext as Record<string, unknown>) },
  });
  const decisions3 = findElementProps(recTree3, (p) => 'audit' in p && 'shortlistByBucketCode' in p);
  assert.ok(decisions3);

  assert.equal(Object.is(decisions1.audit, decisions2.audit), true);
  assert.equal(Object.is(decisions1.audit, decisions3.audit), true);
  assert.equal(
    Object.is(decisions1.shortlistByBucketCode, decisions2.shortlistByBucketCode),
    true
  );
  assert.equal(
    Object.is(decisions1.shortlistByBucketCode, decisions3.shortlistByBucketCode),
    true
  );

  // Squad tab: re-renders with unchanged save inputs and cloned finances/governance wrappers
  const squadShell1 = renderShell({ ...baseProps, activeTab: 'squad', showMobileDetails: false });
  const squadProps1 = findElementProps(squadShell1, (p) => 'mentoringGroups' in p && 'finances' in p);
  assert.ok(squadProps1);
  const squadTree1 = renderSquad(squadProps1);
  const list1 = findElementProps(squadTree1, (p) => 'transferVerdictById' in p);
  assert.ok(list1);

  const squadTree2 = renderSquad({
    ...squadProps1,
    finances: { ...(squadProps1.finances as Record<string, unknown>) },
    governance: {
      ...(squadProps1.governance as Record<string, unknown>),
      captaincy: {
        captainName: 'Jan Peeters',
        viceCaptainName: 'Tom De Smet',
      },
    },
  });
  const list2 = findElementProps(squadTree2, (p) => 'transferVerdictById' in p);
  assert.ok(list2);

  assert.equal(
    Object.is(list1.transferVerdictById, list2.transferVerdictById),
    true,
    'transferVerdictById must remain stable across unchanged finances and captaincy values'
  );
});
