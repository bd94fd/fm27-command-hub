/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Low-priority post-import idle warmup for core offline workspace chunks (R871).
 * Because lazy JS chunks are served from a Workbox CacheFirst runtime cache
 * instead of install-time precache, warming up core workspace tabs and offline
 * engines during browser idle time after a save loads ensures offline readiness
 * without penalizing first-visit landing pages or public share links.
 */

export interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

export interface OfflineWorkspaceWarmupEnv {
  hasLoadedSave: boolean;
  isShareRoute?: boolean;
  onLine?: boolean;
  connection?: NetworkInformationLike | null;
}

export type ChunkLoader = () => Promise<unknown>;

export interface ScheduleOfflineWarmupOptions extends OfflineWorkspaceWarmupEnv {
  loaders?: readonly ChunkLoader[];
  idleTimeoutMs?: number;
  fallbackDelayMs?: number;
  force?: boolean;
}

let warmupStarted = false;
let warmupCompleted = false;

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

export function shouldWarmupOfflineWorkspace(env: OfflineWorkspaceWarmupEnv): boolean {
  if (!env.hasLoadedSave) return false;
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

export function getCoreOfflineWorkspaceLoaders(): readonly ChunkLoader[] {
  return [
    () => import('../components/SquadAnalyticsTable'),
    () => import('../components/TacticalWarRoom'),
    () => import('../components/RecruitmentWorkspace'),
    () => import('../components/MatchLogArchive'),
    () => import('../components/StaffDirectory'),
    () => import('./offlineBriefingEngine'),
  ];
}

export function resetOfflineWorkspaceWarmupForTests(): void {
  warmupStarted = false;
  warmupCompleted = false;
}

/**
 * Schedules a one-shot, best-effort idle warmup of core offline workspace chunks.
 * Runs at most one loader per idle/timeout turn and rechecks network eligibility
 * before scheduling or invoking each step.
 * Returns a cancel callback safe to invoke from a React effect cleanup.
 */
export function scheduleOfflineWorkspaceWarmup(options: ScheduleOfflineWarmupOptions): () => void {
  if (!options.force && warmupStarted) {
    return () => {};
  }
  if (!shouldWarmupOfflineWorkspace(options)) {
    return () => {};
  }

  warmupStarted = true;
  let cancelled = false;
  let finished = false;
  let nextIndex = 0;
  let idleHandle: number | null = null;
  let timerHandle: ReturnType<typeof setTimeout> | null = null;

  const loaders = options.loaders ?? getCoreOfflineWorkspaceLoaders();
  if (loaders.length === 0) {
    finished = true;
    warmupCompleted = true;
    return () => {};
  }

  const idleWindow =
    typeof window !== 'undefined'
      ? (window as Window & {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
          cancelIdleCallback?: (id: number) => void;
        })
      : null;

  const clearScheduled = () => {
    if (idleHandle !== null && idleWindow && typeof idleWindow.cancelIdleCallback === 'function') {
      idleWindow.cancelIdleCallback(idleHandle);
      idleHandle = null;
    }
    if (timerHandle !== null) {
      clearTimeout(timerHandle);
      timerHandle = null;
    }
  };

  const runNextStep = () => {
    idleHandle = null;
    timerHandle = null;
    if (cancelled || !shouldWarmupOfflineWorkspace(options)) {
      return;
    }
    if (nextIndex >= loaders.length) {
      finished = true;
      warmupCompleted = true;
      return;
    }

    const load = loaders[nextIndex];
    nextIndex += 1;

    void Promise.resolve()
      .then(() => load())
      .catch(() => {
        // Best-effort warmup; ignore transient network or chunk errors.
      })
      .finally(() => {
        if (cancelled) return;
        if (nextIndex >= loaders.length) {
          finished = true;
          warmupCompleted = true;
          return;
        }
        scheduleNextTurn();
      });
  };

  const scheduleNextTurn = () => {
    if (cancelled || nextIndex >= loaders.length) {
      return;
    }
    if (!shouldWarmupOfflineWorkspace(options)) {
      return;
    }

    if (idleWindow && typeof idleWindow.requestIdleCallback === 'function') {
      idleHandle = idleWindow.requestIdleCallback(runNextStep, {
        timeout: options.idleTimeoutMs ?? 4000,
      });
    } else {
      timerHandle = setTimeout(runNextStep, options.fallbackDelayMs ?? 1500);
    }
  };

  scheduleNextTurn();

  return () => {
    cancelled = true;
    clearScheduled();
    if (!finished && !warmupCompleted) {
      warmupStarted = false;
    }
  };
}
