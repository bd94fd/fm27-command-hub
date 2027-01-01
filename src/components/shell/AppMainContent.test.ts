import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { AppMainContent, type AppMainContentProps } from './AppMainContent';
import { RecruitmentWorkspace } from '../RecruitmentWorkspace';
import { SquadAnalyticsTable } from '../SquadAnalyticsTable';
import { EngineTab } from '../player-detail/EngineTab';
import type { PlayerRecord } from '../../types/fm27';
import type {
  ClubGovernanceState,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../../types/fmSave';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import { computeCompetitiveSummary } from '../../utils/competitiveSummary';
import { analyzePlayerCard } from '../../utils/playerCardAnalysis';
import {
  buildProgressionSnapshot,
  FM27_PROGRESSION_ARCHIVE_KEY,
} from '../../utils/progressionDiff';

interface MemoHookRecord {
  kind: 'memo';
  value: unknown;
  deps: readonly unknown[] | null;
  computeCount: number;
}

interface StateHookRecord {
  kind: 'state';
  value: unknown;
}

interface RefHookRecord {
  kind: 'ref';
  current: unknown;
}

interface CallbackHookRecord {
  kind: 'callback';
  fn: unknown;
  deps: readonly unknown[] | null;
}

interface EffectHookRecord {
  kind: 'effect';
  deps: readonly unknown[] | null;
  effect: () => void | (() => void);
  cleanup?: (() => void) | void;
  dirty: boolean;
}

type HookRecord =
  MemoHookRecord | StateHookRecord | RefHookRecord | CallbackHookRecord | EffectHookRecord;

interface ReactClientInternals {
  H: unknown;
}

interface ReactWithInternals {
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: ReactClientInternals;
}

function areDepsEqual(
  nextDeps: readonly unknown[] | null,
  prevDeps: readonly unknown[] | null,
): boolean {
  if (!nextDeps || !prevDeps || nextDeps.length !== prevDeps.length) {
    return false;
  }
  for (let i = 0; i < prevDeps.length; i += 1) {
    if (!Object.is(nextDeps[i], prevDeps[i])) {
      return false;
    }
  }
  return true;
}

const DEFAULT_COMPARE_CONTEXT = {
  targets: [],
  isOpen: false,
  setOpen: () => {},
  isInTray: () => false,
  toggle: () => 'added',
  remove: () => {},
  clear: () => {},
  isSelected: () => false,
  openCompare: () => {},
  closeCompare: () => {},
  isCompareOpen: false,
};

/**
 * Minimal stateful React 19 hook dispatcher for testing `useMemo` referential
 * stability across re-renders in Node without a DOM.
 */
type HarnessRenderable<P, R> =
  ((props: P) => R) | { readonly $$typeof: symbol; readonly type: (props: P) => R };

function unwrapRenderFn<P, R>(component: HarnessRenderable<P, R>): (props: P) => R {
  if (typeof component === 'function') return component;
  return component.type;
}

function createComponentHarness<P, R>(
  renderFn: HarnessRenderable<P, R>,
  options?: { contextFallback?: unknown },
) {
  const invoke = unwrapRenderFn(renderFn);
  const hooks: HookRecord[] = [];
  const internals = (React as unknown as ReactWithInternals)
    .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  return {
    hooks,
    render(props: P): R {
      let cursor = 0;
      const dispatcher = {
        useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
          const idx = cursor++;
          const existing = hooks[idx];
          if (!existing) {
            const value = typeof initial === 'function' ? (initial as () => T)() : initial;
            hooks[idx] = { kind: 'state', value };
          }
          const slot = hooks[idx] as StateHookRecord;
          const setter = (next: T | ((prev: T) => T)) => {
            slot.value =
              typeof next === 'function' ? (next as (prev: T) => T)(slot.value as T) : next;
          };
          return [slot.value as T, setter];
        },
        useMemo<T>(factory: () => T, deps?: readonly unknown[]): T {
          const idx = cursor++;
          const nextDeps = deps ? [...deps] : null;
          const existing = hooks[idx] as MemoHookRecord | undefined;
          if (existing && areDepsEqual(nextDeps, existing.deps)) {
            return existing.value as T;
          }
          const value = factory();
          hooks[idx] = {
            kind: 'memo',
            value,
            deps: nextDeps,
            computeCount: (existing?.computeCount ?? 0) + 1,
          };
          return value;
        },
        useCallback<T>(fn: T, deps?: readonly unknown[]): T {
          const idx = cursor++;
          const nextDeps = deps ? [...deps] : null;
          const existing = hooks[idx] as CallbackHookRecord | undefined;
          if (existing && areDepsEqual(nextDeps, existing.deps)) {
            return existing.fn as T;
          }
          hooks[idx] = { kind: 'callback', fn, deps: nextDeps };
          return fn;
        },
        useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
          const idx = cursor++;
          const nextDeps = deps ? [...deps] : null;
          const existing = hooks[idx] as EffectHookRecord | undefined;
          const dirty = !existing || !areDepsEqual(nextDeps, existing.deps);
          hooks[idx] = {
            kind: 'effect',
            deps: nextDeps,
            effect,
            cleanup: existing?.cleanup,
            dirty,
          };
        },
        useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
          const idx = cursor++;
          const nextDeps = deps ? [...deps] : null;
          const existing = hooks[idx] as EffectHookRecord | undefined;
          const dirty = !existing || !areDepsEqual(nextDeps, existing.deps);
          hooks[idx] = {
            kind: 'effect',
            deps: nextDeps,
            effect,
            cleanup: existing?.cleanup,
            dirty,
          };
        },
        useRef<T>(initial: T): { current: T } {
          const idx = cursor++;
          if (!hooks[idx]) {
            hooks[idx] = { kind: 'ref', current: initial };
          }
          return hooks[idx] as { current: T };
        },
        useDeferredValue<T>(value: T): T {
          return value;
        },
        useContext<T>(ctx: React.Context<T>): T {
          const current = (ctx as unknown as { _currentValue: T })._currentValue;
          if (current !== null && current !== undefined) {
            return current;
          }
          return (options?.contextFallback ?? DEFAULT_COMPARE_CONTEXT) as T;
        },
        useId(): string {
          return 'test-id';
        },
        useTransition(): [boolean, (cb: () => void) => void] {
          return [false, (cb) => cb()];
        },
        useSyncExternalStore<T>(
          _subscribe: (onStoreChange: () => void) => () => void,
          getSnapshot: () => T,
        ): T {
          return getSnapshot();
        },
      };

      const prevDispatcher = internals.H;
      internals.H = dispatcher;
      try {
        return invoke(props);
      } finally {
        internals.H = prevDispatcher;
      }
    },
    flushEffects(): void {
      for (const hook of hooks) {
        if (hook && hook.kind === 'effect' && hook.dirty) {
          if (typeof hook.cleanup === 'function') {
            hook.cleanup();
          }
          hook.dirty = false;
          hook.cleanup = hook.effect();
        }
      }
    },
    findMemo(predicate: (value: unknown) => boolean): MemoHookRecord | undefined {
      return hooks.find(
        (hook): hook is MemoHookRecord => hook.kind === 'memo' && predicate(hook.value),
      );
    },
  };
}

function findElementProps(
  node: unknown,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementProps(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    const el = node as ReactElement<Record<string, unknown>>;
    if (predicate(el)) {
      return el.props;
    }
    return findElementProps(el.props.children as ReactNode, predicate);
  }
  return null;
}

function isTransferAuditResult(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return Array.isArray(obj.playerAdvice) && typeof obj.squadTierCounts === 'object';
}

function isShortlistAuditResult(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return Array.isArray(obj.items) && typeof obj.actionableCount === 'number';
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
    lastMatchTactic: null,
    squadPlanner: null,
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

function makeMinimalHydratedSave(overrides?: {
  transferBudgetRemaining?: number;
  leaguePosition?: number;
}): HydratedSaveState {
  return {
    canonicalBalanceNum: 2_500_000,
    balanceLabel: '€2.50M',
    wageComplianceLabel: '€85,000/w',
    financialRunway: {
      monthlyBurnRate: -40_000,
    },
    competitionRules: null,
    divisionBenchmarks: null,
    governance: {
      boardObjectives: [{ target: 'Top half finish' }],
      captaincy: { captainName: 'Jan Peeters', viceCaptainName: '' },
    },
    lastMatchTactic: null,
    squadPlanner: null,
    loansOut: null,
    fastSync: false,
    decodedPayload: {
      meta: { clubName: 'Test FC' },
      finances: {
        balance: 2_500_000,
        wagePayrollWeekly: 85_000,
        wageBudgetWeekly: 100_000,
        transferBudgetRemaining: overrides?.transferBudgetRemaining ?? 500_000,
      },
      leagueStanding: {
        competitionName: 'Premier Division',
        position: overrides?.leaguePosition ?? 4,
        totalTeams: 20,
        points: 22,
        played: 10,
      },
      transferWindows: { isOpen: true },
    },
  } as unknown as HydratedSaveState;
}

const NOOP = () => {};

function makeAppMainProps(overrides: Partial<AppMainContentProps> = {}): AppMainContentProps {
  const players = [
    makePlayer('p-1', 'Jan Peeters', 'CM'),
    makePlayer('p-2', 'Tom De Smet', 'CB'),
    makePlayer('p-3', 'Kobe Maes', 'GK'),
  ];
  return {
    activeTab: 'recruitment',
    mobileHomeOpen: false,
    isKeyboardOpen: false,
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
    summary: computeCompetitiveSummary([]),
    hasManualMatches: false,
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
    onSelectTab: NOOP,
    onOpenHome: NOOP,
    onOpenMobileSection: NOOP,
    onQuickSync: NOOP,
    onOpenKnowledgeBase: NOOP,
    onOpenShare: NOOP,
    onPanelChange: NOOP,
    onJourneyReportChange: NOOP,
    onUpdateSaveDate: NOOP,
    onClearPendingPrompt: NOOP,
    onClearExternalFmFile: NOOP,
    onSelectPlayer: NOOP,
    onSelectStaff: NOOP,
    onBusyStateChange: NOOP,
    onAddMatch: NOOP,
    onApplyPlayerUpdates: NOOP,
    onBulkMergePlayers: (() => ({
      updated: 0,
      added: 0,
      skipped: 0,
    })) as unknown as AppMainContentProps['onBulkMergePlayers'],
    onApplyDecodedFmSave: (() =>
      overrides.hydratedFmSave ?? null) as unknown as AppMainContentProps['onApplyDecodedFmSave'],
    onBackgroundSyncStatusChange: NOOP,
    onChangeShape: NOOP,
    onChangeCustomSlots: NOOP,
    onChangeApplyToAnalystOnly: NOOP,
    onSubTabChange: NOOP,
    onAskAnalystPrompt: NOOP,
    onOpenCalibrationLab: NOOP,
    onToggleTrackTarget: () => false,
    onAddCase: NOOP,
    onUpdateCase: NOOP,
    onDeleteCase: NOOP,
    onCreateShortlist: NOOP,
    onDeleteShortlist: NOOP,
    onRemoveFromShortlist: NOOP,
    ...overrides,
  };
}

test('AppMainContent passes live finances and leagueContext props for hydrated, null, zero-balance, missing-finances, and missing-standings saves', () => {
  const getRecruitmentProps = (overrides: Partial<AppMainContentProps>) => {
    const harness = createComponentHarness(AppMainContent);
    const tree = harness.render(
      makeAppMainProps({
        activeTab: 'recruitment',
        ...overrides,
      }),
    );
    const recProps = findElementProps(
      tree,
      (el) => 'scoutedTargets' in el.props && 'leagueContext' in el.props,
    );
    assert.ok(recProps, 'RecruitmentWorkspace props must be present');
    return recProps;
  };

  // Hydrated save: live finances omits currencySymbol; leagueContext reflects standing and governance
  const hydrated = makeHydratedSave();
  const hydratedRecProps = getRecruitmentProps({ hydratedFmSave: hydrated });
  assert.deepEqual(hydratedRecProps.finances, {
    balanceNum: 950000,
    wagePayrollWeekly: 10500,
    wageBudgetWeekly: 14000,
    transferBudgetRemaining: 180000,
    monthlyBurnRate: -12000,
  });
  assert.equal('currencySymbol' in (hydratedRecProps.finances as Record<string, unknown>), false);
  assert.deepEqual(hydratedRecProps.leagueContext, {
    competitionName: 'Challenger Pro League',
    leaguePosition: 4,
    totalClubs: 16,
    points: 34,
    played: 18,
    competitionRules: hydrated.competitionRules,
    transferWindowOpen: true,
    boardObjectiveSummary: 'Avoid relegation',
    mentoringGroups: hydrated.decodedPayload?.mentoring ?? null,
  });

  // Null save: exact nullability preserved (canonicalBalanceNum is undefined !== null -> null-filled finances)
  const nullSaveRecProps = getRecruitmentProps({ hydratedFmSave: null });
  assert.deepEqual(nullSaveRecProps.finances, {
    balanceNum: null,
    wagePayrollWeekly: null,
    wageBudgetWeekly: null,
    transferBudgetRemaining: null,
    monthlyBurnRate: null,
  });
  assert.deepEqual(nullSaveRecProps.leagueContext, {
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

  // Returns null finances when both decodedPayload.finances is missing and canonicalBalanceNum is null
  assert.ok(hydrated.decodedPayload);
  const missingBoth = makeHydratedSave({
    canonicalBalanceNum: null,
    decodedPayload: {
      ...hydrated.decodedPayload,
      finances: null,
    },
  });
  assert.equal(getRecruitmentProps({ hydratedFmSave: missingBoth }).finances, null);

  // Returns finances object with balanceNum 0 when finances is missing but canonicalBalanceNum is 0
  const zeroBalanceOnly = makeHydratedSave({
    canonicalBalanceNum: 0,
    financialRunway: null,
    decodedPayload: {
      ...hydrated.decodedPayload,
      finances: null,
    },
  });
  assert.deepEqual(getRecruitmentProps({ hydratedFmSave: zeroBalanceOnly }).finances, {
    balanceNum: 0,
    wagePayrollWeekly: null,
    wageBudgetWeekly: null,
    transferBudgetRemaining: null,
    monthlyBurnRate: null,
  });

  // Fallback chain when leagueStanding, transferWindows, and mentoring are absent
  const withoutStanding = makeHydratedSave({
    decodedPayload: {
      ...hydrated.decodedPayload,
      leagueStanding: null,
      transferWindows: null,
      mentoring: undefined,
    } as unknown as HydratedSaveState['decodedPayload'],
  });
  assert.deepEqual(getRecruitmentProps({ hydratedFmSave: withoutStanding }).leagueContext, {
    competitionName: 'Benchmark League',
    leaguePosition: null,
    totalClubs: 18,
    points: null,
    played: null,
    competitionRules: hydrated.competitionRules,
    transferWindowOpen: null,
    boardObjectiveSummary: 'Avoid relegation',
    mentoringGroups: null,
  });
});

test('AppMainContent memoizes finances and leagueContext across unrelated shell re-renders and updates on liveGovernance changes', () => {
  const shellHarness = createComponentHarness(AppMainContent);
  const hydratedFmSave = makeHydratedSave();

  const firstTree = shellHarness.render(
    makeAppMainProps({
      activeTab: 'recruitment',
      hydratedFmSave,
      isKeyboardOpen: false,
    }),
  );
  const secondTree = shellHarness.render(
    makeAppMainProps({
      activeTab: 'recruitment',
      hydratedFmSave,
      isKeyboardOpen: true,
    }),
  );

  const firstRecProps = findElementProps(
    firstTree,
    (el) => 'scoutedTargets' in el.props && 'leagueContext' in el.props,
  );
  const secondRecProps = findElementProps(
    secondTree,
    (el) => 'scoutedTargets' in el.props && 'leagueContext' in el.props,
  );
  assert.ok(firstRecProps && secondRecProps);
  assert.equal(
    Object.is(firstRecProps.finances, secondRecProps.finances),
    true,
    'finances reference must stay stable across unrelated shell updates',
  );
  assert.equal(
    Object.is(firstRecProps.leagueContext, secondRecProps.leagueContext),
    true,
    'leagueContext reference must stay stable across unrelated shell updates',
  );

  // Updating liveGovernance immediately updates leagueContext while keeping finances stable
  const nextGovernance = {
    boardObjectives: [{ target: 'Win the league' }],
  } as unknown as ClubGovernanceState;
  const thirdTree = shellHarness.render(
    makeAppMainProps({
      activeTab: 'recruitment',
      hydratedFmSave,
      liveGovernance: nextGovernance,
      isKeyboardOpen: false,
    }),
  );
  const thirdRecProps = findElementProps(
    thirdTree,
    (el) => 'scoutedTargets' in el.props && 'leagueContext' in el.props,
  );
  assert.ok(thirdRecProps);
  assert.equal(
    Object.is(firstRecProps.finances, thirdRecProps.finances),
    true,
    'finances reference should not change when only liveGovernance changes',
  );
  assert.equal(
    Object.is(firstRecProps.leagueContext, thirdRecProps.leagueContext),
    false,
    'leagueContext must recompute when liveGovernance changes',
  );
  assert.equal(
    (thirdRecProps.leagueContext as { boardObjectiveSummary: string | null }).boardObjectiveSummary,
    'Win the league',
  );
});

test('R228: AppMainContent defers AutoSyncWorkspace mount on non-sync tabs and keeps it mounted once opened', () => {
  const harness = createComponentHarness(AppMainContent);
  const findAutoSync = (tree: unknown) =>
    findElementProps(tree, (el) => 'pendingPrompt' in el.props && 'externalFmFile' in el.props);

  // 1. Landing on a non-sync tab without prompt or file skips mounting AutoSyncWorkspace.
  const initialTree = harness.render(makeAppMainProps({ activeTab: 'matches' }));
  assert.equal(findAutoSync(initialTree), null);

  // 2. Switching to Hub mounts AutoSyncWorkspace with isActive=true.
  const syncTree = harness.render(makeAppMainProps({ activeTab: 'sync' }));
  const syncProps = findAutoSync(syncTree);
  assert.ok(syncProps);
  assert.equal(syncProps.isActive, true);

  // 3. Switching away keeps AutoSyncWorkspace mounted (hidden) so Analyst chat history persists.
  const afterLeaveTree = harness.render(makeAppMainProps({ activeTab: 'tactics' }));
  const hiddenSyncProps = findAutoSync(afterLeaveTree);
  assert.ok(hiddenSyncProps);
  assert.equal(hiddenSyncProps.isActive, false);

  // 4. Supplying pendingAnalystPrompt on a non-sync tab mounts AutoSyncWorkspace immediately.
  const promptHarness = createComponentHarness(AppMainContent);
  const promptTree = promptHarness.render(
    makeAppMainProps({ activeTab: 'tactics', pendingAnalystPrompt: 'Review my press' }),
  );
  assert.ok(findAutoSync(promptTree));

  // 5. Supplying externalFmFile on a non-sync tab mounts AutoSyncWorkspace immediately.
  const fileHarness = createComponentHarness(AppMainContent);
  const fileTree = fileHarness.render(
    makeAppMainProps({
      activeTab: 'matches',
      externalFmFile: new File(['fm'], 'club.fm'),
    }),
  );
  assert.ok(findAutoSync(fileTree));
});

test('RecruitmentWorkspace and SquadAnalyticsTable do not recompute audits across unchanged re-renders', () => {
  const shellHarness = createComponentHarness(AppMainContent);
  const recruitmentHarness = createComponentHarness(RecruitmentWorkspace);
  const squadHarness = createComponentHarness(SquadAnalyticsTable);

  const hydratedFmSave = makeHydratedSave();
  const baseProps = makeAppMainProps({ hydratedFmSave });

  // Recruitment tab: 3 shell re-renders with unchanged save inputs
  const recShell1 = shellHarness.render({
    ...baseProps,
    activeTab: 'recruitment',
    isKeyboardOpen: false,
  });
  const recProps1 = findElementProps(
    recShell1,
    (el) => 'scoutedTargets' in el.props && 'leagueContext' in el.props,
  ) as unknown as ComponentProps<typeof RecruitmentWorkspace>;
  assert.ok(recProps1);
  const recTree1 = recruitmentHarness.render(recProps1);
  const decisions1 = findElementProps(
    recTree1,
    (el) => 'audit' in el.props && 'shortlistByBucketCode' in el.props,
  );
  assert.ok(decisions1);

  const recShell2 = shellHarness.render({
    ...baseProps,
    activeTab: 'recruitment',
    isKeyboardOpen: true,
  });
  const recProps2 = findElementProps(
    recShell2,
    (el) => 'scoutedTargets' in el.props && 'leagueContext' in el.props,
  ) as unknown as ComponentProps<typeof RecruitmentWorkspace>;
  assert.ok(recProps2);
  const recTree2 = recruitmentHarness.render(recProps2);
  const decisions2 = findElementProps(
    recTree2,
    (el) => 'audit' in el.props && 'shortlistByBucketCode' in el.props,
  );
  assert.ok(decisions2);

  // Even when a caller passes fresh wrapper objects with identical field values, audit & shortlistAudit stay stable
  const recTree3 = recruitmentHarness.render({
    ...recProps2,
    finances: recProps2.finances ? { ...recProps2.finances } : null,
    leagueContext: recProps2.leagueContext ? { ...recProps2.leagueContext } : undefined,
  });
  const decisions3 = findElementProps(
    recTree3,
    (el) => 'audit' in el.props && 'shortlistByBucketCode' in el.props,
  );
  assert.ok(decisions3);

  assert.equal(Object.is(decisions1.audit, decisions2.audit), true);
  assert.equal(Object.is(decisions1.audit, decisions3.audit), true);
  assert.equal(Object.is(decisions1.shortlistByBucketCode, decisions2.shortlistByBucketCode), true);
  assert.equal(Object.is(decisions1.shortlistByBucketCode, decisions3.shortlistByBucketCode), true);

  // Squad tab: re-renders with unchanged save inputs and cloned finances/governance wrappers
  const squadShell1 = shellHarness.render({
    ...baseProps,
    activeTab: 'squad',
    isKeyboardOpen: false,
  });
  const squadProps1 = findElementProps(
    squadShell1,
    (el) => 'mentoringGroups' in el.props && 'finances' in el.props,
  ) as unknown as ComponentProps<typeof SquadAnalyticsTable>;
  assert.ok(squadProps1);
  assert.equal(Array.isArray(squadProps1.recruitmentTargets), true);
  const squadShell1Repeat = shellHarness.render({
    ...baseProps,
    activeTab: 'squad',
    isKeyboardOpen: true,
  });
  const squadProps1Repeat = findElementProps(
    squadShell1Repeat,
    (el) => 'mentoringGroups' in el.props && 'finances' in el.props,
  ) as unknown as ComponentProps<typeof SquadAnalyticsTable>;
  assert.ok(squadProps1Repeat);
  assert.equal(
    Object.is(squadProps1.recruitmentTargets, squadProps1Repeat.recruitmentTargets),
    true,
    'recruitmentTargets reference must stay stable across unrelated shell re-renders',
  );
  const squadTree1 = squadHarness.render(squadProps1);
  const list1 = findElementProps(squadTree1, (el) => 'transferVerdictById' in el.props);
  assert.ok(list1);

  const squadTree2 = squadHarness.render({
    ...squadProps1,
    finances: squadProps1.finances ? { ...squadProps1.finances } : null,
    governance: squadProps1.governance
      ? {
          ...squadProps1.governance,
          captaincy: {
            captainName: 'Jan Peeters',
            captainUid: null,
            viceCaptainName: 'Tom De Smet',
            viceCaptainUid: null,
          },
        }
      : null,
  });
  const list2 = findElementProps(squadTree2, (el) => 'transferVerdictById' in el.props);
  assert.ok(list2);

  assert.equal(
    Object.is(list1.transferVerdictById, list2.transferVerdictById),
    true,
    'transferVerdictById must remain stable across unchanged finances and captaincy values',
  );
});

test('AppMainContent memoizes SquadAnalyticsTable props and gates hidden-view memos on default table mount', () => {
  const hydrated = makeMinimalHydratedSave();
  const baseProps = makeAppMainProps({
    activeTab: 'squad',
    hydratedFmSave: hydrated,
  });
  const shellHarness = createComponentHarness(AppMainContent);
  const squadHarness = createComponentHarness(SquadAnalyticsTable);

  const extractSquadProps = (tree: ReactNode) =>
    findElementProps(
      tree,
      (el) => 'mentoringGroups' in el.props && 'upcomingFixtures' in el.props,
    ) as unknown as ComponentProps<typeof SquadAnalyticsTable>;

  const findSubTabBarOnChange = (tree: unknown) => {
    const shellElProps = findElementProps(tree, (el) => 'header' in el.props);
    const subTabBarProps = findElementProps(
      shellElProps?.header,
      (el) => el.props.idPrefix === 'squad-views',
    );
    return subTabBarProps?.onChange as ((mode: string) => void) | undefined;
  };

  // Render 1 (default desktop table view + position sort): hidden-view audit must be skipped
  const squadProps1 = extractSquadProps(shellHarness.render(baseProps));
  assert.ok(squadProps1, 'expected SquadAnalyticsTable props in rendered tree');
  assert.equal(Object.isFrozen(squadProps1.mentoringGroups), true);
  assert.equal(Object.isFrozen(squadProps1.upcomingFixtures), true);
  const defaultTree = squadHarness.render(squadProps1);

  assert.equal(
    squadHarness.findMemo(isTransferAuditResult),
    undefined,
    'default desktop table mount must skip buildSquadTransferAudit',
  );
  const extraScoreMemoDefault = squadHarness.findMemo(
    (value) =>
      Boolean(value) &&
      typeof value === 'object' &&
      'roleFitById' in (value as Record<string, unknown>) &&
      'metaScoreById' in (value as Record<string, unknown>),
  );
  assert.ok(extraScoreMemoDefault, 'expected extraScoreMaps memo');
  const defaultMaps = extraScoreMemoDefault.value as {
    roleFitById: Map<string, number>;
    metaScoreById: Map<string, number>;
  };
  assert.equal(defaultMaps.roleFitById.size, 0);
  assert.equal(defaultMaps.metaScoreById.size, 0);

  // Switch to analytics view -> buildSquadTransferAudit activates
  const setViewMode = findSubTabBarOnChange(defaultTree);
  assert.ok(setViewMode, 'expected MobileSubTabBar onChange handler');
  setViewMode('analytics');
  squadHarness.render(squadProps1);

  const auditMemo1 = squadHarness.findMemo(isTransferAuditResult);
  assert.ok(auditMemo1, 'expected buildSquadTransferAudit useMemo once analytics view is active');
  const analyticsComputeCount = auditMemo1.computeCount;

  // Render 2: unrelated shell props change (keyboard, mobile home, swipe, prompt, nonce)
  const squadProps2 = extractSquadProps(
    shellHarness.render({
      ...baseProps,
      isKeyboardOpen: true,
      mobileHomeOpen: true,
      swipeTransition: { direction: 'next', nonce: 1 },
      pendingAnalystPrompt: 'Check depth',
      snapshotResetNonce: 2,
    }),
  );
  assert.equal(Object.is(squadProps1.finances, squadProps2.finances), true);
  assert.equal(Object.is(squadProps1.mentoringGroups, squadProps2.mentoringGroups), true);
  assert.equal(Object.is(squadProps1.upcomingFixtures, squadProps2.upcomingFixtures), true);

  squadHarness.render(squadProps2);
  const auditMemo2 = squadHarness.findMemo(isTransferAuditResult);
  assert.equal(
    auditMemo2?.computeCount,
    analyticsComputeCount,
    'buildSquadTransferAudit should not recompute when unrelated shell props change',
  );

  // Render 3: an actual finance field changes -> finances updates & audit recomputes
  const updatedHydrated = makeMinimalHydratedSave({
    transferBudgetRemaining: 900_000,
  });
  const squadProps3 = extractSquadProps(
    shellHarness.render({
      ...baseProps,
      hydratedFmSave: updatedHydrated,
    }),
  );
  assert.equal(Object.is(squadProps1.finances, squadProps3.finances), false);
  assert.equal(squadProps3.finances?.transferBudgetRemaining, 900_000);

  squadHarness.render(squadProps3);
  const auditMemo3 = squadHarness.findMemo(isTransferAuditResult);
  assert.equal(
    auditMemo3?.computeCount,
    analyticsComputeCount + 1,
    'buildSquadTransferAudit should recompute when a finance source field changes',
  );
});

async function withMockLocalStorage<T>(
  mockStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  },
  fn: () => T | Promise<T>,
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const hasWindow = typeof window !== 'undefined' && window !== null;
  const winRecord = hasWindow ? (window as unknown as Record<string, unknown>) : null;
  const originalGlobalStorage = g.localStorage;
  const originalWindowStorage = winRecord ? winRecord.localStorage : undefined;

  g.localStorage = mockStorage;
  if (winRecord) {
    winRecord.localStorage = mockStorage;
  }

  try {
    return await fn();
  } finally {
    if (originalGlobalStorage === undefined) {
      delete g.localStorage;
    } else {
      g.localStorage = originalGlobalStorage;
    }
    if (winRecord) {
      if (originalWindowStorage === undefined) {
        delete winRecord.localStorage;
      } else {
        winRecord.localStorage = originalWindowStorage;
      }
    }
  }
}

test('SquadAnalyticsTable gates progression archive, transfer audit, and sort score maps until requested', async () => {
  const storageMap = new Map<string, string>();
  let progressionReads = 0;
  const mockStorage = {
    getItem(key: string): string | null {
      if (key === FM27_PROGRESSION_ARCHIVE_KEY) {
        progressionReads += 1;
      }
      return storageMap.has(key) ? (storageMap.get(key) as string) : null;
    },
    setItem(key: string, value: string): void {
      storageMap.set(key, value);
    },
    removeItem(key: string): void {
      storageMap.delete(key);
    },
  };

  const p1 = { ...makePlayer('p-1', 'Jan Peeters', 'MC'), uid: 101 };
  const p2 = { ...makePlayer('p-2', 'Tom De Smet', 'DC'), uid: 102 };
  const snap1 = buildProgressionSnapshot(
    '2026-09-01',
    'RFC Liege',
    [p1, p2],
    '2026-09-01T00:00:00Z',
  );
  const snap2 = buildProgressionSnapshot(
    '2026-12-01',
    'RFC Liege',
    [{ ...p1, attributes: { ...p1.attributes, passing: 16 } }, p2],
    '2026-12-01T00:00:00Z',
  );
  storageMap.set(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([snap1, snap2]));

  await withMockLocalStorage(mockStorage, async () => {
    const squadHarness = createComponentHarness(SquadAnalyticsTable);
    const props: ComponentProps<typeof SquadAnalyticsTable> = {
      players: [p1, p2],
      clubName: 'RFC Liege',
      saveDate: '01/12/2026',
    };

    const findSubTabBarOnChange = (tree: unknown) => {
      const shellElProps = findElementProps(tree, (el) => 'header' in el.props);
      const subTabBarProps = findElementProps(
        shellElProps?.header,
        (el) => el.props.idPrefix === 'squad-views',
      );
      return subTabBarProps?.onChange as ((mode: string) => void) | undefined;
    };

    // 1. Default desktop table mount skips progression archive & transfer audit
    const tree1 = squadHarness.render(props);
    assert.equal(progressionReads, 0, 'default table mount must not load progression archive');
    assert.equal(squadHarness.findMemo(isTransferAuditResult), undefined);

    const listProps1 = findElementProps(
      tree1,
      (el) => 'setDisplayMode' in el.props && 'handleSortSelect' in el.props,
    );
    assert.ok(listProps1);
    assert.equal((listProps1.transferVerdictById as Map<string, unknown>).size, 0);

    // 2. Sorting by roleFit computes only roleFitById; sorting by metaScore computes only metaScoreById
    (listProps1.handleSortSelect as (key: string) => void)('roleFit');
    squadHarness.render(props);
    const roleFitMaps = squadHarness.findMemo(
      (value) =>
        Boolean(value) &&
        typeof value === 'object' &&
        'roleFitById' in (value as Record<string, unknown>),
    )?.value as { roleFitById: Map<string, number>; metaScoreById: Map<string, number> };
    assert.equal(roleFitMaps.roleFitById.size, 2);
    assert.equal(roleFitMaps.metaScoreById.size, 0);

    (listProps1.handleSortSelect as (key: string) => void)('metaScore');
    squadHarness.render(props);
    const metaMaps = squadHarness.findMemo(
      (value) =>
        Boolean(value) &&
        typeof value === 'object' &&
        'roleFitById' in (value as Record<string, unknown>),
    )?.value as { roleFitById: Map<string, number>; metaScoreById: Map<string, number> };
    assert.equal(metaMaps.roleFitById.size, 0);
    assert.equal(metaMaps.metaScoreById.size, 2);

    // 3. Switching displayMode to cards activates squadTransferAudit & transferVerdictById
    (listProps1.setDisplayMode as (mode: string) => void)('cards');
    const cardsTree = squadHarness.render(props);
    assert.ok(squadHarness.findMemo(isTransferAuditResult));
    const cardsListProps = findElementProps(cardsTree, (el) => 'transferVerdictById' in el.props);
    assert.ok(cardsListProps);
    assert.ok((cardsListProps.transferVerdictById as Map<string, unknown>).size > 0);
    assert.equal(progressionReads, 0, 'cards mode must still skip progression archive');

    // 4. Switching viewMode to progression defers archive load past paint, then computes progressionDiff
    const setViewMode = findSubTabBarOnChange(cardsTree);
    assert.ok(setViewMode);
    setViewMode('progression');
    squadHarness.render(props);
    assert.equal(progressionReads, 0, 'progression view must defer archive load past render');
    squadHarness.flushEffects();
    await Promise.resolve();
    const progTree = squadHarness.render(props);
    assert.equal(progressionReads, 1, 'progression view must load progression archive after paint');
    const progViewProps = findElementProps(
      progTree,
      (el) => 'progressionArchive' in el.props && 'progressionDiff' in el.props,
    );
    assert.ok(progViewProps);
    assert.equal((progViewProps.progressionArchive as unknown[]).length, 2);
    assert.ok(progViewProps.progressionDiff !== null);
  });
});

test('EngineTab memoizes progression series by player.uid across comparePlayerId and showMoreVisuals re-renders', async () => {
  const originalParse = JSON.parse;
  const storageMap = new Map<string, string>();
  let parseCount = 0;

  const p1 = { ...makePlayer('p-1', 'Jan Peeters', 'CM'), uid: 401 };
  const p2 = { ...makePlayer('p-2', 'Tom De Smet', 'CB'), uid: 402 };
  const snap1 = buildProgressionSnapshot(
    '2026-09-01',
    'RFC Liege',
    [p1, p2],
    '2026-09-01T00:00:00Z',
  );
  const snap2 = buildProgressionSnapshot(
    '2026-12-01',
    'RFC Liege',
    [
      { ...p1, attributes: { ...p1.attributes, pace: 15 } },
      { ...p2, attributes: { ...p2.attributes, tackling: 15 } },
    ],
    '2026-12-01T00:00:00Z',
  );
  storageMap.set(FM27_PROGRESSION_ARCHIVE_KEY, JSON.stringify([snap1, snap2]));

  const mockStorage = {
    getItem: (key: string) => (storageMap.has(key) ? (storageMap.get(key) as string) : null),
    setItem: (key: string, value: string) => storageMap.set(key, value),
    removeItem: (key: string) => storageMap.delete(key),
  };

  JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
    parseCount += 1;
    return originalParse(...args);
  }) as typeof JSON.parse;

  try {
    await withMockLocalStorage(mockStorage, async () => {
      const engineHarness = createComponentHarness((props: ComponentProps<typeof EngineTab>) =>
        EngineTab(props),
      );
      const analysis1 = analyzePlayerCard(p1, [p1, p2]);
      const baseEngineProps: ComponentProps<typeof EngineTab> = {
        player: p1,
        analysis: analysis1,
        squadPlayers: [p1, p2],
        divisionBenchmarks: null,
        effectiveIpRole: 'Central Midfielder',
        effectiveOopRole: 'Central Midfielder',
        highlightedPrimaryKeys: new Set(['passing', 'pace']),
        compareCandidates: [p2],
        comparePlayerId: '__NONE__',
        onComparePlayerChange: NOOP,
        resolvedComparePlayer: null,
      };

      engineHarness.render(baseEngineProps);
      assert.equal(parseCount, 0, 'EngineTab must defer progression archive parse past render');
      engineHarness.flushEffects();
      await Promise.resolve();
      const tree1 = engineHarness.render(baseEngineProps);
      const spark1 = findElementProps(
        tree1,
        (el) => 'points' in el.props && 'playerName' in el.props,
      );
      assert.ok(spark1);
      assert.equal((spark1.points as unknown[]).length, 2);
      assert.equal(parseCount, 1);

      // Re-render with different comparePlayerId
      const tree2 = engineHarness.render({
        ...baseEngineProps,
        comparePlayerId: p2.id,
        resolvedComparePlayer: p2,
      });
      const spark2 = findElementProps(
        tree2,
        (el) => 'points' in el.props && 'playerName' in el.props,
      );
      assert.ok(spark2);
      assert.equal(Object.is(spark1.points, spark2.points), true);
      assert.equal(parseCount, 1, 'changing comparePlayerId must not re-parse archive');

      // Toggle showMoreVisuals button
      const toggleBtn = findElementProps(
        tree2,
        (el) =>
          (typeof el.props['aria-expanded'] === 'boolean' ||
            typeof el.props.expanded === 'boolean') &&
          typeof el.props.onClick === 'function',
      );
      assert.ok(toggleBtn);
      (toggleBtn.onClick as () => void)();
      const tree3 = engineHarness.render({
        ...baseEngineProps,
        comparePlayerId: p2.id,
        resolvedComparePlayer: p2,
      });
      const spark3 = findElementProps(
        tree3,
        (el) => 'points' in el.props && 'playerName' in el.props,
      );
      assert.ok(spark3);
      assert.equal(Object.is(spark1.points, spark3.points), true);
      assert.equal(parseCount, 1, 'toggling showMoreVisuals must not re-parse archive');

      // Switching to another player.uid recomputes progression series while hitting WeakMap cache
      const analysis2 = analyzePlayerCard(p2, [p1, p2]);
      const tree4 = engineHarness.render({
        ...baseEngineProps,
        player: p2,
        analysis: analysis2,
      });
      const spark4 = findElementProps(
        tree4,
        (el) => 'points' in el.props && 'playerName' in el.props,
      );
      assert.ok(spark4);
      assert.equal(Object.is(spark1.points, spark4.points), false);
      assert.equal((spark4.points as unknown[]).length, 2);
      assert.equal(
        parseCount,
        1,
        'switching player should hit WeakMap archive cache without JSON.parse',
      );
    });
  } finally {
    JSON.parse = originalParse;
  }
});

test('AppMainContent memoizes RecruitmentWorkspace props so buildSquadTransferAudit and evaluateInGameShortlist do not recompute on unrelated shell re-renders', () => {
  const hydrated = makeMinimalHydratedSave();
  const baseProps = makeAppMainProps({
    activeTab: 'recruitment',
    hydratedFmSave: hydrated,
  });
  const shellHarness = createComponentHarness(AppMainContent);
  const recruitmentHarness = createComponentHarness(RecruitmentWorkspace);

  const extractRecruitmentProps = (tree: ReactNode) =>
    findElementProps(
      tree,
      (el) => 'leagueContext' in el.props && 'scoutedTargets' in el.props,
    ) as unknown as ComponentProps<typeof RecruitmentWorkspace>;

  // Render 1
  const recProps1 = extractRecruitmentProps(shellHarness.render(baseProps));
  assert.ok(recProps1, 'expected RecruitmentWorkspace props in rendered tree');
  assert.equal(Object.isFrozen(recProps1.activeTransferOffers), true);
  assert.equal(Object.isFrozen(recProps1.scoutedTargets), true);
  recruitmentHarness.render(recProps1);

  const auditMemo1 = recruitmentHarness.findMemo(isTransferAuditResult);
  const shortlistMemo1 = recruitmentHarness.findMemo(isShortlistAuditResult);
  assert.ok(auditMemo1, 'expected buildSquadTransferAudit useMemo in RecruitmentWorkspace');
  assert.ok(shortlistMemo1, 'expected evaluateInGameShortlist useMemo in RecruitmentWorkspace');
  assert.equal(auditMemo1.computeCount, 1);
  assert.equal(shortlistMemo1.computeCount, 1);

  // Render 2: unrelated shell props change
  const recProps2 = extractRecruitmentProps(
    shellHarness.render({
      ...baseProps,
      isKeyboardOpen: true,
      mobileHomeOpen: true,
      swipeTransition: { direction: 'prev', nonce: 3 },
      pendingAnalystPrompt: 'Review wages',
      snapshotResetNonce: 5,
    }),
  );
  assert.equal(Object.is(recProps1.finances, recProps2.finances), true);
  assert.equal(Object.is(recProps1.leagueContext, recProps2.leagueContext), true);
  assert.equal(Object.is(recProps1.activeTransferOffers, recProps2.activeTransferOffers), true);
  assert.equal(Object.is(recProps1.scoutedTargets, recProps2.scoutedTargets), true);

  recruitmentHarness.render(recProps2);
  const auditMemo2 = recruitmentHarness.findMemo(isTransferAuditResult);
  const shortlistMemo2 = recruitmentHarness.findMemo(isShortlistAuditResult);
  assert.equal(
    auditMemo2?.computeCount,
    1,
    'buildSquadTransferAudit should not recompute when unrelated shell props change',
  );
  assert.equal(
    shortlistMemo2?.computeCount,
    1,
    'evaluateInGameShortlist should not recompute when unrelated shell props change',
  );

  // Render 3: leagueContext source field changes -> leagueContext updates & downstream memos recompute
  const updatedHydrated = makeMinimalHydratedSave({ leaguePosition: 2 });
  const recProps3 = extractRecruitmentProps(
    shellHarness.render({
      ...baseProps,
      hydratedFmSave: updatedHydrated,
    }),
  );
  assert.equal(Object.is(recProps1.finances, recProps3.finances), true);
  assert.equal(Object.is(recProps1.leagueContext, recProps3.leagueContext), false);
  assert.equal(recProps3.leagueContext?.leaguePosition, 2);

  recruitmentHarness.render(recProps3);
  const auditMemo3 = recruitmentHarness.findMemo(isTransferAuditResult);
  const shortlistMemo3 = recruitmentHarness.findMemo(isShortlistAuditResult);
  assert.equal(auditMemo3?.computeCount, 2);
  assert.equal(shortlistMemo3?.computeCount, 2);
});

test('R357: AppMainContent memoizes merged scoutedTargets with importedScoutingTargets across unrelated shell renders and recomputes on target changes', () => {
  const hydratedTarget = makeTarget(101, 'Lucas Janssens', 'CM');
  const hydrated = makeHydratedSave({
    recruitmentTargets: [hydratedTarget],
  });
  const importedDuplicate = makeTarget(901, '  lucas janssens  ', 'CM');
  const importedUnique1 = makeTarget(902, 'Matteo Rossi', 'ST');
  const importedUnique2 = makeTarget(903, 'Koji Tanaka', 'DM');
  const importedList1 = [importedDuplicate, importedUnique1];

  const baseProps = makeAppMainProps({
    activeTab: 'recruitment',
    hydratedFmSave: hydrated,
    importedScoutingTargets: importedList1,
  });

  const shellHarness = createComponentHarness(AppMainContent);
  const recruitmentHarness = createComponentHarness(RecruitmentWorkspace);

  const extractRecruitmentProps = (tree: ReactNode) =>
    findElementProps(
      tree,
      (el) => 'leagueContext' in el.props && 'scoutedTargets' in el.props,
    ) as unknown as ComponentProps<typeof RecruitmentWorkspace>;

  // Render 1: hydrated + non-duplicate imported target
  const recProps1 = extractRecruitmentProps(shellHarness.render(baseProps));
  assert.ok(recProps1, 'expected RecruitmentWorkspace props in rendered tree');
  assert.deepEqual(
    recProps1.scoutedTargets?.map((t) => t.name),
    ['Lucas Janssens', 'Matteo Rossi'],
    'should deduplicate case-insensitively and preserve target order',
  );
  recruitmentHarness.render(recProps1);
  const shortlistMemo1 = recruitmentHarness.findMemo(isShortlistAuditResult);
  assert.ok(shortlistMemo1, 'expected evaluateInGameShortlist useMemo in RecruitmentWorkspace');
  assert.equal(shortlistMemo1.computeCount, 1);

  // Render 2: unrelated shell props change -> scoutedTargets keeps Object.is identity and shortlist does not recompute
  const recProps2 = extractRecruitmentProps(
    shellHarness.render({
      ...baseProps,
      isKeyboardOpen: true,
      mobileHomeOpen: true,
      swipeTransition: { direction: 'next', nonce: 7 },
      pendingAnalystPrompt: 'Check shortlist budget',
      snapshotResetNonce: 9,
    }),
  );
  assert.equal(
    Object.is(recProps1.scoutedTargets, recProps2.scoutedTargets),
    true,
    'scoutedTargets must keep Object.is identity across unrelated shell renders',
  );
  recruitmentHarness.render(recProps2);
  const shortlistMemo2 = recruitmentHarness.findMemo(isShortlistAuditResult);
  assert.equal(
    shortlistMemo2?.computeCount,
    1,
    'evaluateInGameShortlist must not recompute on unrelated shell renders with imported targets',
  );

  // Render 3: updating importedScoutingTargets produces a new scoutedTargets reference and recomputes once
  const importedList2 = [importedUnique1, importedUnique2];
  const recProps3 = extractRecruitmentProps(
    shellHarness.render({
      ...baseProps,
      importedScoutingTargets: importedList2,
    }),
  );
  assert.equal(Object.is(recProps1.scoutedTargets, recProps3.scoutedTargets), false);
  assert.deepEqual(
    recProps3.scoutedTargets?.map((t) => t.name),
    ['Lucas Janssens', 'Matteo Rossi', 'Koji Tanaka'],
  );
  recruitmentHarness.render(recProps3);
  const shortlistMemo3 = recruitmentHarness.findMemo(isShortlistAuditResult);
  assert.equal(shortlistMemo3?.computeCount, 2);

  // Render 4: duplicate-only importedScoutingTargets returns hydratedRecruitmentTargets directly
  const recProps4 = extractRecruitmentProps(
    shellHarness.render({
      ...baseProps,
      importedScoutingTargets: [importedDuplicate],
    }),
  );
  assert.equal(
    Object.is(recProps4.scoutedTargets, hydrated.recruitmentTargets),
    true,
    'duplicate-only imported targets should return hydratedRecruitmentTargets directly',
  );

  // Render 5: updating hydratedFmSave.recruitmentTargets produces a new scoutedTargets reference and recomputes
  const updatedHydratedTargets = [hydratedTarget, makeTarget(102, 'Sander Vermeulen', 'CB')];
  const updatedHydrated = makeHydratedSave({
    recruitmentTargets: updatedHydratedTargets,
  });
  const recProps5 = extractRecruitmentProps(
    shellHarness.render({
      ...baseProps,
      hydratedFmSave: updatedHydrated,
      importedScoutingTargets: importedList1,
    }),
  );
  assert.equal(Object.is(recProps3.scoutedTargets, recProps5.scoutedTargets), false);
  assert.deepEqual(
    recProps5.scoutedTargets?.map((t) => t.name),
    ['Lucas Janssens', 'Sander Vermeulen', 'Matteo Rossi'],
  );
  recruitmentHarness.render(recProps5);
  const shortlistMemo5 = recruitmentHarness.findMemo(isShortlistAuditResult);
  assert.equal(shortlistMemo5?.computeCount, 3);
});

test('R357: AppMainContent passes frozen EMPTY_ARRAY for undefined jobVacancies and memoizes activeTacticSummary', () => {
  const hydrated = makeHydratedSave();
  const staffHarness = createComponentHarness(AppMainContent);

  const extractStaffProps = (tree: ReactNode) =>
    findElementProps(tree, (el) => 'jobVacancies' in el.props && 'onSelectStaff' in el.props);

  const staffBaseProps = makeAppMainProps({
    activeTab: 'staff',
    hydratedFmSave: hydrated,
  });

  const staffProps1 = extractStaffProps(staffHarness.render(staffBaseProps));
  assert.ok(staffProps1, 'expected StaffDirectory props in rendered tree');
  assert.equal(Array.isArray(staffProps1.jobVacancies), true);
  assert.equal((staffProps1.jobVacancies as unknown[]).length, 0);
  assert.equal(Object.isFrozen(staffProps1.jobVacancies), true);

  const staffProps2 = extractStaffProps(
    staffHarness.render({
      ...staffBaseProps,
      isKeyboardOpen: true,
      mobileHomeOpen: true,
      snapshotResetNonce: 4,
    }),
  );
  assert.ok(staffProps2);
  assert.equal(
    Object.is(staffProps1.jobVacancies, staffProps2.jobVacancies),
    true,
    'undefined jobVacancies must reuse frozen EMPTY_ARRAY across unrelated shell renders',
  );

  // MatchLogArchive activeTacticSummary memoization
  const liveTactic: LastMatchTacticBlueprint = {
    tacticName: 'Vertical Press',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3',
    outOfPossessionFormation: '4-4-2',
    starters: [
      {
        position: 'AM (R)',
        outOfPossessionPosition: 'MR',
        inPossessionRole: 'Inside Forward',
        outOfPossessionRole: 'Tracking Winger',
      },
    ],
    teamInstructions: {
      inPossession: ['Shorter Passing', 'raw_flag_1'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press', 'Counter-Press'],
    },
  } as unknown as LastMatchTacticBlueprint;

  const matchesHarness = createComponentHarness(AppMainContent);
  const extractMatchesProps = (tree: ReactNode) =>
    findElementProps(
      tree,
      (el) => 'activeTacticSummary' in el.props && 'liveLeagueRecord' in el.props,
    );

  const matchesBaseProps = makeAppMainProps({
    activeTab: 'matches',
    hydratedFmSave: hydrated,
    liveLastMatchTactic: liveTactic,
  });

  const matchesProps1 = extractMatchesProps(matchesHarness.render(matchesBaseProps));
  assert.ok(matchesProps1, 'expected MatchLogArchive props in rendered tree');
  assert.equal(
    matchesProps1.activeTacticSummary,
    'Vertical Press (Positive, IP 4-3-3 / OOP 4-4-2): AM (R)->MR (Inside Forward IP / Tracking Winger OOP) | TI: Shorter Passing, Counter-Press, High Press',
  );
  const tacticMemo1 = matchesHarness.findMemo(
    (v) => typeof v === 'string' && v.startsWith('Vertical Press ('),
  );
  assert.ok(tacticMemo1, 'expected activeTacticSummary useMemo in AppMainContent');
  assert.equal(tacticMemo1.computeCount, 1);

  // Unrelated shell re-render must not recompute activeTacticSummary
  const matchesProps2 = extractMatchesProps(
    matchesHarness.render({
      ...matchesBaseProps,
      isKeyboardOpen: true,
      swipeTransition: { direction: 'prev', nonce: 2 },
      snapshotResetNonce: 11,
    }),
  );
  assert.equal(matchesProps2?.activeTacticSummary, matchesProps1.activeTacticSummary);
  assert.equal(
    tacticMemo1.computeCount,
    1,
    'activeTacticSummary should not recompute on unrelated shell renders',
  );

  // Switching to customSlots recomputes activeTacticSummary
  const matchesProps3 = extractMatchesProps(
    matchesHarness.render({
      ...matchesBaseProps,
      liveLastMatchTactic: null,
      customSlots: [
        { slotId: 'ST', ipRole: 'Channel Forward', oopRole: 'Pressing Forward' },
      ] as unknown as AppMainContentProps['customSlots'],
    }),
  );
  assert.equal(
    matchesProps3?.activeTacticSummary,
    '4-2-3-1: ST (Channel Forward IP / Pressing Forward OOP)',
  );
  const tacticMemo3 = matchesHarness.findMemo(
    (v) => typeof v === 'string' && v.startsWith('4-2-3-1: ST'),
  );
  assert.equal(tacticMemo3?.computeCount, 2);

  // R446: Omitting both liveLastMatchTactic and customSlots returns null instead of fabricating 4-3-3 roles
  const matchesProps4 = extractMatchesProps(
    matchesHarness.render({
      ...matchesBaseProps,
      liveLastMatchTactic: null,
      customSlots: [],
      activeShape: '4-3-3 DM Wide',
      hydratedFmSave: {
        ...matchesBaseProps.hydratedFmSave,
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            build: '27.2.1+2511875',
          },
          leagueStanding: {
            competitionName: 'Eerste Nationale',
            position: 4,
            totalTeams: 16,
            points: 22,
            played: 12,
          },
          tactics: [],
        },
      } as unknown as AppMainContentProps['hydratedFmSave'],
      players: [
        {
          id: 'p1',
          name: 'Starter One',
          position: 'MC',
          age: 24,
          ability: 3.5,
          potential: 4.0,
          status: 'Starter',
        },
        {
          id: 'p2',
          name: 'Injured Two',
          position: 'DC',
          age: 28,
          ability: 3.0,
          potential: 3.0,
          status: 'Injured',
        },
      ] as unknown as AppMainContentProps['players'],
    }),
  );
  assert.equal(matchesProps4?.activeTacticSummary, null);
  assert.equal(matchesProps4?.activeShape, undefined);
  assert.equal(matchesProps4?.activeBuild, '27.2.1+2511875');
  assert.match(String(matchesProps4?.divisionLevel ?? ''), /Eerste Nationale \(4\/16\)/);
  assert.match(
    String(matchesProps4?.squadProfileSummary ?? ''),
    /2 squad players, avg age 26\.0, avg 3\.3★, 1 injured/,
  );
  assert.match(String(matchesProps4?.activePlaybookRules ?? ''), /\[ACTIVE MANAGER PLAYBOOK:/);
});

test('R642: AppMainContent passes onOpenRelegatedRaids to AutoSyncWorkspace and routes to Transfers Relegated Raids', () => {
  const calls: unknown[][] = [];
  const onSelectTab = ((...args: unknown[]) => {
    calls.push(args);
  }) as AppMainContentProps['onSelectTab'];
  const baseProps = makeAppMainProps({
    activeTab: 'sync',
    hydratedFmSave: makeMinimalHydratedSave(),
    onSelectTab,
  });
  const shellHarness = createComponentHarness(AppMainContent);
  const tree = shellHarness.render(baseProps);
  const autoSyncProps = findElementProps(
    tree,
    (el) =>
      'onOpenRelegatedRaids' in el.props && typeof el.props.onOpenRelegatedRaids === 'function',
  );
  assert.ok(autoSyncProps, 'expected AutoSyncWorkspace props with onOpenRelegatedRaids');
  (autoSyncProps.onOpenRelegatedRaids as () => void)();
  assert.deepEqual(calls, [['recruitment', 'raids']]);
});

test('R695: AppMainContent keys SquadAnalyticsTable, StaffDirectory, and MatchLogArchive on snapshotResetNonce', () => {
  const findElement = (
    node: ReactNode,
    predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  ): ReactElement<Record<string, unknown>> | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findElement(child, predicate);
        if (hit) return hit;
      }
      return null;
    }
    const el = node as ReactElement<Record<string, unknown>>;
    if (el.props && typeof el.props === 'object') {
      if (predicate(el)) return el;
      if ('children' in el.props) {
        return findElement(el.props.children as ReactNode, predicate);
      }
    }
    return null;
  };

  for (const [tab, propMarker] of [
    ['squad', 'onAddPlayersToShortlist'],
    ['staff', 'onSelectStaff'],
    ['matches', 'onUpdateMatch'],
  ] as const) {
    const shellHarness = createComponentHarness(AppMainContent);
    const tree = shellHarness.render(
      makeAppMainProps({
        activeTab: tab,
        snapshotResetNonce: 7,
        hydratedFmSave: makeMinimalHydratedSave(),
      }),
    );
    const el = findElement(tree, (candidate) => propMarker in candidate.props);
    assert.ok(el, `Expected element with ${propMarker} on tab ${tab}`);
    assert.equal(el.key, '7', `Expected key="7" on ${tab} workspace element`);
  }
});

test('R759: AppMainContent keys TacticalWarRoom and RecruitmentWorkspace on snapshotResetNonce and passes Fast Sync props to MatchLogArchive', () => {
  const findElement = (
    node: ReactNode,
    predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  ): ReactElement<Record<string, unknown>> | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findElement(child, predicate);
        if (hit) return hit;
      }
      return null;
    }
    const el = node as ReactElement<Record<string, unknown>>;
    if (el.props && typeof el.props === 'object') {
      if (predicate(el)) return el;
      if ('children' in el.props) {
        return findElement(el.props.children as ReactNode, predicate);
      }
    }
    return null;
  };

  for (const [tab, propMarker] of [
    ['tactics', 'activeShape'],
    ['recruitment', 'onToggleTrackTarget'],
  ] as const) {
    const shellHarness = createComponentHarness(AppMainContent);
    const tree = shellHarness.render(
      makeAppMainProps({
        activeTab: tab,
        snapshotResetNonce: 11,
        hydratedFmSave: makeMinimalHydratedSave(),
      }),
    );
    const el = findElement(tree, (candidate) => propMarker in candidate.props);
    assert.ok(el, `Expected element with ${propMarker} on tab ${tab}`);
    assert.equal(el.key, '11', `Expected key="11" on ${tab} workspace element`);
  }

  let fullSyncRequested = 0;
  const matchHarness = createComponentHarness(AppMainContent);
  const matchTree = matchHarness.render(
    makeAppMainProps({
      activeTab: 'matches',
      snapshotResetNonce: 11,
      hydratedFmSave: { ...makeMinimalHydratedSave(), fastSync: true },
      onRequestFullSync: () => {
        fullSyncRequested += 1;
      },
    }),
  );
  const matchLogEl = findElement(matchTree, (candidate) => 'onUpdateMatch' in candidate.props);
  assert.ok(matchLogEl, 'Expected MatchLogArchive element on matches tab');
  assert.equal(matchLogEl.props.isFastSync, true);
  assert.equal(typeof matchLogEl.props.onRequestFullSync, 'function');
  (matchLogEl.props.onRequestFullSync as () => void)();
  assert.equal(fullSyncRequested, 1);
});

test('R696: AppMainContent threads shortlist/rival/player callbacks and handleOpenShortlist to AutoSyncWorkspace', () => {
  const findElement = (
    node: ReactNode,
    predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  ): ReactElement<Record<string, unknown>> | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findElement(child, predicate);
        if (hit) return hit;
      }
      return null;
    }
    const el = node as ReactElement<Record<string, unknown>>;
    if (el.props && typeof el.props === 'object') {
      if (predicate(el)) return el;
      if ('children' in el.props) {
        return findElement(el.props.children as ReactNode, predicate);
      }
    }
    return null;
  };

  const tabCalls: unknown[][] = [];
  const shellHarness = createComponentHarness(AppMainContent);
  const tree = shellHarness.render(
    makeAppMainProps({
      activeTab: 'sync',
      hydratedFmSave: makeMinimalHydratedSave(),
      onSelectTab: (...args) => {
        tabCalls.push(args);
      },
    }),
  );
  const ws = findElement(tree, (candidate) => 'onOpenShortlist' in candidate.props);
  assert.ok(ws, 'Expected AutoSyncWorkspace element with onOpenShortlist prop');
  assert.equal(typeof ws.props.onOpenShortlist, 'function');
  (ws.props.onOpenShortlist as () => void)();
  assert.deepEqual(tabCalls, [['recruitment', 'shortlist']]);
});

test('R756: AppMainContent wraps MobileClubHome inside a local AppErrorBoundary (scopeLabel="Club Home", headingLevel=1)', async () => {
  const { AppErrorBoundary } = await import('../AppErrorBoundary');
  const originalWindow = globalThis.window;
  const fakeWindow = {
    innerWidth: 390,
    matchMedia: () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(globalThis, 'window', {
    value: fakeWindow,
    configurable: true,
    writable: true,
  });

  try {
    const shellHarness = createComponentHarness(AppMainContent);
    const tree = shellHarness.render(
      makeAppMainProps({
        activeTab: 'sync',
        mobileHomeOpen: true,
        hydratedFmSave: makeMinimalHydratedSave(),
      }),
    );
    const boundaryProps = findElementProps(
      tree,
      (el) => el.type === AppErrorBoundary && el.props.scopeLabel === 'Club Home',
    );
    assert.ok(boundaryProps, 'Expected local AppErrorBoundary with scopeLabel="Club Home"');
    assert.equal(boundaryProps.headingLevel, 1);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('R867: AppMainContent passes memoized onOpenFinances to RecruitmentWorkspace and routes to Hub Finances', () => {
  const calls: unknown[][] = [];
  const onSelectTab = ((...args: unknown[]) => {
    calls.push(args);
  }) as AppMainContentProps['onSelectTab'];
  const baseProps = makeAppMainProps({
    activeTab: 'recruitment',
    hydratedFmSave: makeMinimalHydratedSave(),
    onSelectTab,
  });
  const shellHarness = createComponentHarness(AppMainContent);
  const tree1 = shellHarness.render(baseProps);
  const recProps1 = findElementProps(
    tree1,
    (el) => 'onOpenFinances' in el.props && typeof el.props.onOpenFinances === 'function',
  );
  assert.ok(recProps1, 'expected RecruitmentWorkspace props with onOpenFinances');
  (recProps1.onOpenFinances as () => void)();
  assert.deepEqual(calls, [['sync', 'finances']]);

  const tree2 = shellHarness.render({ ...baseProps, pendingAnalystPrompt: 'Check wages' });
  const recProps2 = findElementProps(
    tree2,
    (el) => 'onOpenFinances' in el.props && typeof el.props.onOpenFinances === 'function',
  );
  assert.equal(Object.is(recProps1.onOpenFinances, recProps2?.onOpenFinances), true);
});

test('R870: AppMainContent manages one-shot section focus handoff, consumption, and snapshotResetNonce invalidation', () => {
  const navCalls: unknown[][] = [];
  const onSelectTab = ((...args: unknown[]) => {
    navCalls.push(args);
  }) as AppMainContentProps['onSelectTab'];
  const baseProps = makeAppMainProps({
    activeTab: 'sync',
    hydratedFmSave: makeMinimalHydratedSave(),
    onSelectTab,
    snapshotResetNonce: 1,
  });

  const shellHarness = createComponentHarness(AppMainContent);
  const tree1 = shellHarness.render(baseProps);
  const syncProps1 = findElementProps(
    tree1,
    (el) => 'onRequestSectionFocus' in el.props && 'financesFocusRequest' in el.props,
  );
  assert.ok(syncProps1, 'Expected AutoSyncWorkspace props with section focus handoff');
  assert.equal(syncProps1.financesFocusRequest, null);

  // 1. Requesting a finances focus section yields requestId 1 and passes it to AutoSyncWorkspace
  (syncProps1.onRequestSectionFocus as (s: string | null) => void)('promises_playing_time');
  const tree2 = shellHarness.render(baseProps);
  const syncProps2 = findElementProps(
    tree2,
    (el) => 'onRequestSectionFocus' in el.props && 'financesFocusRequest' in el.props,
  );
  assert.ok(syncProps2);
  assert.deepEqual(syncProps2.financesFocusRequest, {
    section: 'promises_playing_time',
    requestId: 1,
  });

  // 2. Consuming requestId 1 clears pending focus so subsequent renders receive null
  (syncProps2.onConsumeFinancesFocus as (id: number) => void)(1);
  const tree3 = shellHarness.render(baseProps);
  const syncProps3 = findElementProps(
    tree3,
    (el) => 'onRequestSectionFocus' in el.props && 'financesFocusRequest' in el.props,
  );
  assert.ok(syncProps3);
  assert.equal(syncProps3.financesFocusRequest, null);

  // 3. Requesting a decisions focus section yields monotonic requestId 2 and routes to RecruitmentWorkspace
  (syncProps3.onRequestSectionFocus as (s: string | null) => void)('decisions_loans');
  const tree4 = shellHarness.render({ ...baseProps, activeTab: 'recruitment' });
  const recProps4 = findElementProps(
    tree4,
    (el) => 'externalDecisionsFocus' in el.props && 'onConsumeDecisionsFocus' in el.props,
  );
  assert.deepEqual(recProps4?.externalDecisionsFocus, {
    section: 'decisions_loans',
    requestId: 2,
  });

  // 4. Incrementing snapshotResetNonce invalidates the unconsumed request immediately
  const tree5 = shellHarness.render({
    ...baseProps,
    activeTab: 'recruitment',
    snapshotResetNonce: 2,
  });
  const recProps5 = findElementProps(
    tree5,
    (el) => 'externalDecisionsFocus' in el.props && 'onConsumeDecisionsFocus' in el.props,
  );
  assert.equal(recProps5?.externalDecisionsFocus, null);

  // 5. Passing null clears pending focus explicitly
  (syncProps3.onRequestSectionFocus as (s: string | null) => void)('promises_club');
  (syncProps3.onRequestSectionFocus as (s: string | null) => void)(null);
  const tree6 = shellHarness.render({ ...baseProps, snapshotResetNonce: 2 });
  const syncProps6 = findElementProps(
    tree6,
    (el) => 'onRequestSectionFocus' in el.props && 'financesFocusRequest' in el.props,
  );
  assert.equal(syncProps6?.financesFocusRequest, null);
  assert.equal(navCalls.length, 0);
});

test('R976: AppMainContent consumes pendingShortlistDrilldown by matching requestId, ignores stale IDs, clears on new non-shortlist navigation, and forwards isDemoMode to StaffDirectory', () => {
  const shellHarness = createComponentHarness(AppMainContent);
  const navCalls: unknown[][] = [];
  const onSelectTab = ((...args: unknown[]) => {
    navCalls.push(args);
  }) as AppMainContentProps['onSelectTab'];
  const baseProps = makeAppMainProps({
    activeTab: 'tactics',
    hydratedFmSave: makeMinimalHydratedSave(),
    snapshotResetNonce: 1,
    isDemoMode: true,
    onSelectTab,
  });

  // 1. Trigger Tactics -> Open Full Shortlist for slot
  const tacticsTree = shellHarness.render(baseProps);
  const tacticsProps = findElementProps(
    tacticsTree,
    (el) => typeof el.props.onOpenFullShortlistForSlot === 'function',
  );
  assert.ok(tacticsProps, 'Expected TacticalWarRoom with onOpenFullShortlistForSlot');
  (tacticsProps.onOpenFullShortlistForSlot as (slot: Record<string, unknown>) => void)({
    slotId: 'st-1',
    label: 'ST',
    positionGroup: 'ST',
    position: 'ST (C)',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
  });
  assert.deepEqual(navCalls, [['recruitment']]);

  // 2. RecruitmentWorkspace receives requestId 1 and onConsumeShortlistDrilldown
  const recTree1 = shellHarness.render({ ...baseProps, activeTab: 'recruitment' });
  const recProps1 = findElementProps(
    recTree1,
    (el) =>
      'externalShortlistDrilldown' in el.props &&
      typeof el.props.onConsumeShortlistDrilldown === 'function',
  );
  assert.ok(recProps1, 'Expected RecruitmentWorkspace with onConsumeShortlistDrilldown');
  assert.equal((recProps1.externalShortlistDrilldown as { requestId: number }).requestId, 1);

  // 3. Stale requestId consume call does NOT clear active drill-down
  (recProps1.onConsumeShortlistDrilldown as (id: number) => void)(999);
  const recTreeStale = shellHarness.render({ ...baseProps, activeTab: 'recruitment' });
  const recPropsStale = findElementProps(
    recTreeStale,
    (el) => 'externalShortlistDrilldown' in el.props,
  );
  assert.equal(
    (recPropsStale?.externalShortlistDrilldown as { requestId: number } | null | undefined)
      ?.requestId,
    1,
  );

  // 4. Matching requestId consume call clears pendingShortlistDrilldown
  (recProps1.onConsumeShortlistDrilldown as (id: number) => void)(1);
  const recTreeCleared = shellHarness.render({ ...baseProps, activeTab: 'recruitment' });
  const recPropsCleared = findElementProps(
    recTreeCleared,
    (el) => 'externalShortlistDrilldown' in el.props,
  );
  assert.equal(recPropsCleared?.externalShortlistDrilldown, null);

  // 5. Trigger a second drill-down (requestId 2), then navigate via a new non-shortlist recruitmentPanelRequest
  (tacticsProps.onOpenFullShortlistForSlot as (slot: Record<string, unknown>) => void)({
    slotId: 'st-2',
    label: 'ST',
    positionGroup: 'ST',
    position: 'ST (C)',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
  });
  const recTree2 = shellHarness.render({ ...baseProps, activeTab: 'recruitment' });
  const recProps2 = findElementProps(recTree2, (el) => 'externalShortlistDrilldown' in el.props);
  assert.equal(
    (recProps2?.externalShortlistDrilldown as { requestId: number } | null | undefined)?.requestId,
    2,
  );

  // New non-shortlist request clears pending drill-down immediately on that render
  const recTreeNonShortlist = shellHarness.render({
    ...baseProps,
    activeTab: 'recruitment',
    recruitmentPanelRequest: { view: 'audit', requestId: 5 },
  });
  const recPropsNonShortlist = findElementProps(
    recTreeNonShortlist,
    (el) => 'externalShortlistDrilldown' in el.props && 'externalViewRequest' in el.props,
  );
  assert.equal(recPropsNonShortlist?.externalShortlistDrilldown, null);
  assert.deepEqual(recPropsNonShortlist?.externalViewRequest, { view: 'audit', requestId: 5 });

  // 6. A subsequent Tactics drill-down (requestId 3) is NOT clobbered by the already-seen audit requestId 5
  (tacticsProps.onOpenFullShortlistForSlot as (slot: Record<string, unknown>) => void)({
    slotId: 'st-3',
    label: 'ST',
    positionGroup: 'ST',
    position: 'ST (C)',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
  });
  const recTree3 = shellHarness.render({
    ...baseProps,
    activeTab: 'recruitment',
    recruitmentPanelRequest: { view: 'audit', requestId: 5 },
  });
  const recProps3 = findElementProps(recTree3, (el) => 'externalShortlistDrilldown' in el.props);
  assert.equal(
    (recProps3?.externalShortlistDrilldown as { requestId: number } | null | undefined)?.requestId,
    3,
  );

  // 7. Staff tab receives isDemoMode={true}
  const staffTree = shellHarness.render({ ...baseProps, activeTab: 'staff', isDemoMode: true });
  const staffProps = findElementProps(
    staffTree,
    (el) => 'jobVacancies' in el.props && 'staffMarket' in el.props,
  );
  assert.ok(staffProps, 'Expected StaffDirectory element');
  assert.equal(staffProps.isDemoMode, true);
});
