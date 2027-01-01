/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Low-priority two-tier idle warmup for offline shell and core workspace chunks (R871/R908).
 * Because lazy JS chunks are served from a Workbox CacheFirst runtime cache
 * instead of install-time precache, warming the pre-save landing shell + core overlays
 * and post-save workspace tabs/modals during browser idle time ensures offline readiness
 * without penalizing public share links or constrained networks.
 */

export interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

export type OfflineWarmupTier = 'shell' | 'workspace';

export type WarmupLifecycleState = 'idle' | 'waiting' | 'scheduled' | 'running' | 'completed';

export interface OfflineWorkspaceWarmupEnv {
  hasLoadedSave: boolean;
  tier?: OfflineWarmupTier;
  isShareRoute?: boolean;
  onLine?: boolean;
  connection?: NetworkInformationLike | null;
}

export interface OfflineShellWarmupEnv {
  hasLoadedSave?: boolean;
  isShareRoute?: boolean;
  onLine?: boolean;
  connection?: NetworkInformationLike | null;
}

export type ChunkLoader = () => Promise<unknown>;

export interface ScheduleOfflineWarmupOptions extends OfflineWorkspaceWarmupEnv {
  loaders?: readonly ChunkLoader[];
  loadersByTier?: Partial<Record<OfflineWarmupTier, readonly ChunkLoader[]>>;
  trackCompletion?: boolean;
  idleTimeoutMs?: number;
  fallbackDelayMs?: number;
  swControllerTimeoutMs?: number;
  force?: boolean;
}

const DEFAULT_SW_CONTROLLER_TIMEOUT_MS = 5000;

const tierStates: Record<OfflineWarmupTier, WarmupLifecycleState> = {
  shell: 'idle',
  workspace: 'idle',
};

const completedLoaderIndices: Record<OfflineWarmupTier, Set<number>> = {
  shell: new Set(),
  workspace: new Set(),
};

export function isShareRouteLocation(loc?: Pick<Location, 'pathname' | 'search'> | null): boolean {
  if (!loc) return false;
  if (typeof loc.pathname === 'string' && loc.pathname.startsWith('/share')) {
    return true;
  }
  if (typeof loc.search === 'string' && /(?:^|[?&])share=/.test(loc.search)) {
    return true;
  }
  return false;
}

export function readBrowserNetworkInformation(): NetworkInformationLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { connection?: NetworkInformationLike };
  return nav.connection ?? null;
}

export function shouldWarmupOfflineShell(env: OfflineShellWarmupEnv = {}): boolean {
  const shareRoute =
    env.isShareRoute ??
    (typeof window !== 'undefined' ? isShareRouteLocation(window.location) : false);
  if (shareRoute) return false;
  const onLine = env.onLine ?? (typeof navigator !== 'undefined' ? navigator.onLine : true);
  if (!onLine) return false;
  const connection =
    env.connection !== undefined ? env.connection : readBrowserNetworkInformation();
  if (connection?.saveData === true) return false;
  if (
    typeof connection?.effectiveType === 'string' &&
    /^(?:slow-)?2g$/i.test(connection.effectiveType.trim())
  ) {
    return false;
  }
  return true;
}

export function shouldWarmupOfflineWorkspace(env: OfflineWorkspaceWarmupEnv): boolean {
  if (!env.hasLoadedSave) return false;
  return shouldWarmupOfflineShell(env);
}

export function getOfflineShellWarmupLoaders(): readonly ChunkLoader[] {
  return [
    () => import('../components/AutoSyncWorkspace'),
    () => import('../components/shell/MobileClubHome'),
    () => import('../components/shell/AppOverlays'),
    () => import('../components/PwaStatusBanners'),
    () => import('../components/shell/SaveLibraryDrawer'),
    () => import('../components/BackupRestoreConfirmModal'),
    () => import('../hooks/backupTransferRuntime'),
    () => import('../components/MobileMoreSheet'),
    () => import('../hooks/fmSaveImportRuntime'),
    () => import('../components/FmUploadProgressCard'),
  ];
}

export function getCoreOfflineWorkspaceLoaders(): readonly ChunkLoader[] {
  return [
    () => import('../components/SquadAnalyticsTable'),
    () => import('../components/TacticalWarRoom'),
    () => import('../components/PlayVsInstructionsCard'),
    () => import('../components/RecruitmentWorkspace'),
    () => import('../components/recruitment/ContractExpiryCentre'),
    () => import('../components/recruitment/ShortlistView'),
    () => import('./reportExport'),
    () => import('../components/MatchLogArchive'),
    () => import('../components/charts/WageValueAndPulseCharts'),
    () => import('../components/charts/RollingXgTrendChart'),
    () => import('../components/StaffDirectory'),
    () => import('./offlineBriefingAsync').then((m) => m.buildOfflineTacticalBriefingAsync),
    () =>
      import('./offlineBriefingAsync').then((m) => m.getOfflineBriefingDependencyLoaders()[0]?.()),
    () =>
      import('./offlineBriefingAsync').then((m) => m.getOfflineBriefingDependencyLoaders()[1]?.()),
    () =>
      import('./offlineBriefingAsync').then((m) => m.getOfflineBriefingDependencyLoaders()[2]?.()),
    () =>
      import('./offlineBriefingAsync').then((m) => m.getOfflineBriefingDependencyLoaders()[3]?.()),
    () =>
      import('./offlineBriefingAsync').then((m) => m.getOfflineBriefingDependencyLoaders()[4]?.()),
    () => import('../components/PlayerDetailModal'),
    () => import('./scoutTargetFromPlayer'),
    () => import('../components/player-detail/AttributesTab'),
    () => import('../components/StaffDetailModal'),
    () => import('../components/analyst/AnalystChatFeed'),
  ];
}

export function getOfflineWorkspaceWarmupState(
  tier: OfflineWarmupTier = 'workspace',
): WarmupLifecycleState {
  return tierStates[tier];
}

export function resetOfflineWorkspaceWarmupForTests(): void {
  tierStates.shell = 'idle';
  tierStates.workspace = 'idle';
  completedLoaderIndices.shell.clear();
  completedLoaderIndices.workspace.clear();
}

interface WarmupStep {
  tier: OfflineWarmupTier;
  loaderIndex: number;
  trackCompletion: boolean;
  load: ChunkLoader;
}

function isTierEligible(tier: OfflineWarmupTier, env: OfflineWorkspaceWarmupEnv): boolean {
  return tier === 'shell' ? shouldWarmupOfflineShell(env) : shouldWarmupOfflineWorkspace(env);
}

function resolveTargetTiers(options: ScheduleOfflineWarmupOptions): OfflineWarmupTier[] {
  if (options.tier) {
    return [options.tier];
  }
  if (options.loaders !== undefined) {
    return [options.hasLoadedSave ? 'workspace' : 'shell'];
  }
  return options.hasLoadedSave ? ['shell', 'workspace'] : ['shell'];
}

/**
 * Schedules a best-effort, two-tier idle warmup of offline shell and workspace chunks.
 * Waits for service worker control (with a bounded fallback timeout) before fetching
 * chunks, runs at most one loader per idle/timeout turn, and resets non-completed tier
 * state on cancellation or mid-pass eligibility loss so later retries succeed without force.
 */
export function scheduleOfflineWorkspaceWarmup(options: ScheduleOfflineWarmupOptions): () => void {
  const requestedTiers = resolveTargetTiers(options);
  const ownedTiers: OfflineWarmupTier[] = [];

  for (const tier of requestedTiers) {
    if (!isTierEligible(tier, options)) continue;
    if (!options.force && tierStates[tier] !== 'idle') continue;
    ownedTiers.push(tier);
  }

  if (ownedTiers.length === 0) {
    return () => {};
  }

  const steps: WarmupStep[] = [];
  const remainingCountByTier: Record<OfflineWarmupTier, number> = {
    shell: 0,
    workspace: 0,
  };
  const hasFailureByTier: Record<OfflineWarmupTier, boolean> = {
    shell: false,
    workspace: false,
  };

  for (const tier of ownedTiers) {
    const customTierLoaders = options.loadersByTier?.[tier];
    const useCustomLoaders = options.loaders !== undefined || customTierLoaders !== undefined;
    const trackCompletion = options.trackCompletion ?? !useCustomLoaders;
    if (options.force && trackCompletion) {
      completedLoaderIndices[tier].clear();
    }
    const tierLoaders =
      customTierLoaders ??
      (options.loaders !== undefined
        ? options.loaders
        : tier === 'shell'
          ? getOfflineShellWarmupLoaders()
          : getCoreOfflineWorkspaceLoaders());

    for (let i = 0; i < tierLoaders.length; i += 1) {
      if (trackCompletion && completedLoaderIndices[tier].has(i)) {
        continue;
      }
      steps.push({
        tier,
        loaderIndex: i,
        trackCompletion,
        load: tierLoaders[i],
      });
      remainingCountByTier[tier] += 1;
    }

    if (remainingCountByTier[tier] === 0) {
      tierStates[tier] = 'completed';
    }
  }

  const activeTiers = ownedTiers.filter((tier) => remainingCountByTier[tier] > 0);
  if (activeTiers.length === 0) {
    return () => {};
  }

  let cancelled = false;
  let nextIndex = 0;
  let idleHandle: number | null = null;
  let timerHandle: ReturnType<typeof setTimeout> | null = null;
  let swFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let swCleanup: (() => void) | null = null;

  const setActiveTiersState = (state: WarmupLifecycleState) => {
    for (const tier of activeTiers) {
      if (remainingCountByTier[tier] > 0) {
        tierStates[tier] = state;
      }
    }
  };

  const idleWindow =
    typeof window !== 'undefined'
      ? (window as Window & {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
          cancelIdleCallback?: (id: number) => void;
        })
      : null;

  const clearSwWait = () => {
    if (swFallbackTimer !== null) {
      clearTimeout(swFallbackTimer);
      swFallbackTimer = null;
    }
    if (swCleanup !== null) {
      const cleanup = swCleanup;
      swCleanup = null;
      cleanup();
    }
  };

  const clearScheduled = () => {
    clearSwWait();
    if (idleHandle !== null && idleWindow && typeof idleWindow.cancelIdleCallback === 'function') {
      idleWindow.cancelIdleCallback(idleHandle);
      idleHandle = null;
    }
    if (timerHandle !== null) {
      clearTimeout(timerHandle);
      timerHandle = null;
    }
  };

  const abortToIdle = () => {
    clearScheduled();
    setActiveTiersState('idle');
  };

  const runNextStep = () => {
    idleHandle = null;
    timerHandle = null;
    if (cancelled) return;
    if (nextIndex >= steps.length) {
      setActiveTiersState('completed');
      return;
    }

    const step = steps[nextIndex];
    if (!isTierEligible(step.tier, options)) {
      abortToIdle();
      return;
    }

    nextIndex += 1;
    tierStates[step.tier] = 'running';

    let succeeded = false;
    void Promise.resolve()
      .then(() => step.load())
      .then(() => {
        succeeded = true;
      })
      .catch(() => {
        // Best-effort warmup; ignore transient network or chunk errors.
        hasFailureByTier[step.tier] = true;
      })
      .finally(() => {
        if (succeeded && step.trackCompletion) {
          completedLoaderIndices[step.tier].add(step.loaderIndex);
        }
        if (cancelled) return;
        remainingCountByTier[step.tier] -= 1;
        if (remainingCountByTier[step.tier] <= 0) {
          tierStates[step.tier] = hasFailureByTier[step.tier] ? 'idle' : 'completed';
        }
        if (nextIndex >= steps.length) {
          return;
        }
        scheduleNextTurn();
      });
  };

  const scheduleNextTurn = () => {
    if (cancelled || nextIndex >= steps.length) {
      return;
    }
    const nextStep = steps[nextIndex];
    if (!isTierEligible(nextStep.tier, options)) {
      abortToIdle();
      return;
    }

    setActiveTiersState('scheduled');
    if (idleWindow && typeof idleWindow.requestIdleCallback === 'function') {
      idleHandle = idleWindow.requestIdleCallback(runNextStep, {
        timeout: options.idleTimeoutMs ?? 4000,
      });
    } else {
      timerHandle = setTimeout(runNextStep, options.fallbackDelayMs ?? 1500);
    }
  };

  const serviceWorker = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
  if (
    serviceWorker &&
    !serviceWorker.controller &&
    typeof serviceWorker.addEventListener === 'function'
  ) {
    setActiveTiersState('waiting');
    const proceed = () => {
      clearSwWait();
      if (cancelled) return;
      scheduleNextTurn();
    };
    const onControllerChange = () => {
      proceed();
    };
    swCleanup = () => {
      serviceWorker.removeEventListener?.('controllerchange', onControllerChange);
    };
    swFallbackTimer = setTimeout(
      proceed,
      options.swControllerTimeoutMs ?? DEFAULT_SW_CONTROLLER_TIMEOUT_MS,
    );
    serviceWorker.addEventListener('controllerchange', onControllerChange, { once: true });
  } else {
    scheduleNextTurn();
  }

  return () => {
    cancelled = true;
    abortToIdle();
  };
}
