import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { AppMainContent, type AppMainContentProps } from './AppMainContent.tsx';
import { SquadAnalyticsTable } from '../SquadAnalyticsTable.tsx';
import { RecruitmentWorkspace } from '../RecruitmentWorkspace.tsx';
import type { PlayerRecord } from '../../types/fm27';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';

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
}

type HookRecord =
  | MemoHookRecord
  | StateHookRecord
  | RefHookRecord
  | CallbackHookRecord
  | EffectHookRecord;

interface ReactClientInternals {
  H: unknown;
}

interface ReactWithInternals {
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: ReactClientInternals;
}

function areDepsEqual(
  nextDeps: readonly unknown[] | null,
  prevDeps: readonly unknown[] | null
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

/**
 * Minimal stateful React 19 hook dispatcher for testing `useMemo` referential
 * stability across re-renders in Node without a DOM.
 */
function createComponentHarness<P, R>(
  renderFn: (props: P) => R,
  options?: { contextFallback?: unknown }
) {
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
            const value =
              typeof initial === 'function' ? (initial as () => T)() : initial;
            hooks[idx] = { kind: 'state', value };
          }
          const slot = hooks[idx] as StateHookRecord;
          const setter = (next: T | ((prev: T) => T)) => {
            slot.value =
              typeof next === 'function'
                ? (next as (prev: T) => T)(slot.value as T)
                : next;
          };
          return [slot.value as T, setter];
        },
        useMemo<T>(factory: () => T, deps?: readonly unknown[]): T {
          const idx = cursor++;
          const nextDeps = deps ?? null;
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
          const nextDeps = deps ?? null;
          const existing = hooks[idx] as CallbackHookRecord | undefined;
          if (existing && areDepsEqual(nextDeps, existing.deps)) {
            return existing.fn as T;
          }
          hooks[idx] = { kind: 'callback', fn, deps: nextDeps };
          return fn;
        },
        useEffect(_effect: () => void, deps?: readonly unknown[]): void {
          const idx = cursor++;
          hooks[idx] = { kind: 'effect', deps: deps ?? null };
        },
        useLayoutEffect(_effect: () => void, deps?: readonly unknown[]): void {
          const idx = cursor++;
          hooks[idx] = { kind: 'effect', deps: deps ?? null };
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
          if (current === null && options?.contextFallback !== undefined) {
            return options.contextFallback as T;
          }
          return current;
        },
        useId(): string {
          return 'test-id';
        },
        useTransition(): [boolean, (cb: () => void) => void] {
          return [false, (cb) => cb()];
        },
      };

      const prevDispatcher = internals.H;
      internals.H = dispatcher;
      try {
        return renderFn(props);
      } finally {
        internals.H = prevDispatcher;
      }
    },
    findMemo(predicate: (value: unknown) => boolean): MemoHookRecord | undefined {
      return hooks.find(
        (hook): hook is MemoHookRecord =>
          hook.kind === 'memo' && predicate(hook.value)
      );
    },
  };
}

function findElementProps(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean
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

const SAMPLE_PLAYER: PlayerRecord = {
  id: 'p-1',
  uid: 1001,
  number: 9,
  name: 'Alex Striker',
  position: 'ST',
  apps: '10',
  minutes: 860,
  rating: 7.2,
  goals: 6,
  xG: 5.4,
  xGPer90: 0.56,
  assists: 2,
  xA: 1.8,
  xAPer90: 0.19,
  drbPer90: 1.5,
  prPassesPer90: 2.1,
  hdrPct: 48,
  intPer90: 0.4,
  tckPct: 60,
  personality: 'Driven',
  age: 23,
  ability: 3.5,
  potential: 4.0,
  expires: '30/06/2029',
  nation: 'ENG',
  wagePw: 12000,
  status: 'Starter',
  squadUnit: 'First Team',
  ipRole: 'Channel Forward',
  oopRole: 'Centre Forward',
  notes: '',
  attributes: {
    pace: 15,
    acceleration: 15,
    stamina: 14,
    strength: 13,
    workRate: 14,
    anticipation: 14,
    decisions: 13,
    positioning: 12,
    passing: 12,
    vision: 12,
    finishing: 15,
    dribbling: 14,
    tackling: 7,
    marking: 6,
    crossing: 10,
    firstTouch: 14,
    composure: 14,
    offTheBall: 15,
    jumpingReach: 13,
    agility: 14,
    balance: 13,
    concentration: 13,
    determination: 16,
    technique: 14,
    heading: 13,
    naturalFitness: 14,
  },
};

function makeHydratedSave(overrides?: {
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
      captaincy: { captainName: 'Alex Striker', viceCaptainName: '' },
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

function makeBaseShellProps(
  activeTab: AppMainContentProps['activeTab'],
  hydratedFmSave: HydratedSaveState | null
): AppMainContentProps {
  return {
    activeTab,
    mobileHomeOpen: false,
    isKeyboardOpen: false,
    backgroundSyncStatus: null,
    hydratedFmSave,
    liveGovernance: null,
    liveLastMatchTactic: null,
    clubName: 'Test FC',
    managerName: 'Coach',
    saveDate: '15/10/2027',
    nextFixture: 'vs Rival FC',
    leagueStandingSub: '4th · 22 pts',
    balance: '€2.50M',
    wageSpend: '€85,000/w',
    playerBasicWeekly: 85_000,
    summary: {
      played: 10,
      wins: 7,
      draws: 1,
      losses: 2,
      points: 22,
      goalsFor: 18,
      goalsAgainst: 8,
      goalDifference: 10,
      pointsPerGame: 2.2,
      cleanSheets: 4,
      recentForm: [],
    } as unknown as AppMainContentProps['summary'],
    hasManualMatches: false,
    manualMatchCount: 0,
    isRestoredFromMemory: false,
    showMobileDetails: false,
    players: [SAMPLE_PLAYER],
    staff: [],
    matches: [],
    recruitmentCases: [],
    shortlists: [],
    trackedTargets: [],
    activeShape: '4-3-3 DM Wide',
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
    onToggleMobileDetails: NOOP,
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
    onApplyDecodedFmSave: (() => hydratedFmSave) as unknown as AppMainContentProps['onApplyDecodedFmSave'],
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
  };
}

test('AppMainContent memoizes SquadAnalyticsTable props so buildSquadTransferAudit does not recompute on unrelated shell re-renders', () => {
  const hydrated = makeHydratedSave();
  const baseProps = makeBaseShellProps('squad', hydrated);
  const shellHarness = createComponentHarness(AppMainContent);
  const squadHarness = createComponentHarness((props: ComponentProps<typeof SquadAnalyticsTable>) =>
    SquadAnalyticsTable(props)
  );

  const extractSquadProps = (tree: ReactNode) =>
    findElementProps(
      tree,
      (el) => 'mentoringGroups' in el.props && 'upcomingFixtures' in el.props
    ) as unknown as ComponentProps<typeof SquadAnalyticsTable>;

  // Render 1
  const squadProps1 = extractSquadProps(shellHarness.render(baseProps));
  assert.ok(squadProps1, 'expected SquadAnalyticsTable props in rendered tree');
  assert.equal(Object.isFrozen(squadProps1.mentoringGroups), true);
  assert.equal(Object.isFrozen(squadProps1.upcomingFixtures), true);
  squadHarness.render(squadProps1);

  const auditMemo1 = squadHarness.findMemo(isTransferAuditResult);
  assert.ok(auditMemo1, 'expected buildSquadTransferAudit useMemo in SquadAnalyticsTable');
  assert.equal(auditMemo1.computeCount, 1);

  // Render 2: unrelated shell props change (keyboard, mobile details, swipe, prompt, nonce)
  const squadProps2 = extractSquadProps(
    shellHarness.render({
      ...baseProps,
      isKeyboardOpen: true,
      showMobileDetails: true,
      mobileHomeOpen: true,
      swipeTransition: { direction: 'next', nonce: 1 },
      pendingAnalystPrompt: 'Check depth',
      snapshotResetNonce: 2,
    })
  );
  assert.equal(Object.is(squadProps1.finances, squadProps2.finances), true);
  assert.equal(Object.is(squadProps1.mentoringGroups, squadProps2.mentoringGroups), true);
  assert.equal(Object.is(squadProps1.upcomingFixtures, squadProps2.upcomingFixtures), true);

  squadHarness.render(squadProps2);
  const auditMemo2 = squadHarness.findMemo(isTransferAuditResult);
  assert.equal(
    auditMemo2?.computeCount,
    1,
    'buildSquadTransferAudit should not recompute when unrelated shell props change'
  );

  // Render 3: an actual finance field changes -> finances updates & audit recomputes
  const updatedHydrated = makeHydratedSave({ transferBudgetRemaining: 900_000 });
  const squadProps3 = extractSquadProps(
    shellHarness.render({
      ...baseProps,
      hydratedFmSave: updatedHydrated,
    })
  );
  assert.equal(Object.is(squadProps1.finances, squadProps3.finances), false);
  assert.equal(squadProps3.finances?.transferBudgetRemaining, 900_000);

  squadHarness.render(squadProps3);
  const auditMemo3 = squadHarness.findMemo(isTransferAuditResult);
  assert.equal(
    auditMemo3?.computeCount,
    2,
    'buildSquadTransferAudit should recompute when a finance source field changes'
  );
});

test('AppMainContent memoizes RecruitmentWorkspace props so buildSquadTransferAudit and evaluateInGameShortlist do not recompute on unrelated shell re-renders', () => {
  const hydrated = makeHydratedSave();
  const baseProps = makeBaseShellProps('recruitment', hydrated);
  const shellHarness = createComponentHarness(AppMainContent);
  const recruitmentHarness = createComponentHarness(
    (props: ComponentProps<typeof RecruitmentWorkspace>) => RecruitmentWorkspace(props),
    {
      contextFallback: {
        targets: [],
        isOpen: false,
        setOpen: NOOP,
        isInTray: () => false,
        toggle: () => 'added',
        clear: NOOP,
      },
    }
  );

  const extractRecruitmentProps = (tree: ReactNode) =>
    findElementProps(
      tree,
      (el) => 'leagueContext' in el.props && 'scoutedTargets' in el.props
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
      showMobileDetails: true,
      mobileHomeOpen: true,
      swipeTransition: { direction: 'prev', nonce: 3 },
      backgroundSyncStatus: { phase: 'done', label: 'Synced' } as unknown as AppMainContentProps['backgroundSyncStatus'],
      pendingAnalystPrompt: 'Review wages',
      snapshotResetNonce: 5,
    })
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
    'buildSquadTransferAudit should not recompute when unrelated shell props change'
  );
  assert.equal(
    shortlistMemo2?.computeCount,
    1,
    'evaluateInGameShortlist should not recompute when unrelated shell props change'
  );

  // Render 3: leagueContext source field changes -> leagueContext updates & downstream memos recompute
  const updatedHydrated = makeHydratedSave({ leaguePosition: 2 });
  const recProps3 = extractRecruitmentProps(
    shellHarness.render({
      ...baseProps,
      hydratedFmSave: updatedHydrated,
    })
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
