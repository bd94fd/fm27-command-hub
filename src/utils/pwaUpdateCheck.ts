/**
 * Decides when a running app should ask the browser for a newer service worker.
 *
 * The browser checks on navigation and on its own schedule, which is fine for a tab
 * that is opened and closed. An installed app on a phone is usually resumed from the
 * background instead, sometimes for days, so nothing asks for a new build and the
 * user keeps an old UI and an old decoder.
 */

export const FOREGROUND_UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
export const MANUAL_UPDATE_CHECK_TIMEOUT_MS = 8_000;

export interface ServiceWorkerLike {
  state: string;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface ServiceWorkerRegistrationLike<
  TWorker extends ServiceWorkerLike = ServiceWorkerLike,
> {
  waiting: TWorker | null;
  installing: TWorker | null;
  update: () => Promise<unknown>;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export type ManualUpdateCheckOutcome =
  'update-found' | 'installing' | 'up-to-date' | 'offline' | 'timed-out' | 'unavailable';

export type TimedPromiseResult<T> =
  | { status: 'resolved'; value: T }
  | { status: 'rejected'; error: unknown }
  | { status: 'timed-out' };

/**
 * Races a browser Service Worker promise against a clean timeout so a stalled
 * `reg.update()` or `getRegistration()` call on mobile Chrome can never leave
 * the UI spinning forever.
 */
export async function racePromiseWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number = MANUAL_UPDATE_CHECK_TIMEOUT_MS,
): Promise<TimedPromiseResult<T>> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const safeTimeoutMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : MANUAL_UPDATE_CHECK_TIMEOUT_MS;

  try {
    return await new Promise<TimedPromiseResult<T>>((resolve) => {
      let settled = false;
      const finish = (result: TimedPromiseResult<T>) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      timer = setTimeout(() => {
        finish({ status: 'timed-out' });
      }, safeTimeoutMs);

      promise.then(
        (value) => finish({ status: 'resolved', value }),
        (error) => finish({ status: 'rejected', error }),
      );
    });
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

/**
 * Test and diagnostic override. A live browser test cannot wait five minutes, so it
 * sets `window.__FM27_PWA_UPDATE_INTERVAL_MS__ = 0` to check on every foreground visit.
 * Anything that is not a non-negative finite number is ignored.
 */
export function resolveForegroundUpdateIntervalMs(
  override: unknown = (globalThis as { __FM27_PWA_UPDATE_INTERVAL_MS__?: unknown })
    .__FM27_PWA_UPDATE_INTERVAL_MS__,
): number {
  return typeof override === 'number' && Number.isFinite(override) && override >= 0
    ? override
    : FOREGROUND_UPDATE_CHECK_INTERVAL_MS;
}

export function isUpdateCheckDue(
  lastCheckMs: number,
  nowMs: number,
  intervalMs: number = FOREGROUND_UPDATE_CHECK_INTERVAL_MS,
): boolean {
  if (!Number.isFinite(lastCheckMs)) return true;
  const elapsed = nowMs - lastCheckMs;
  // A clock that jumped backwards must not suppress checks indefinitely.
  return elapsed < 0 || elapsed >= intervalMs;
}

/**
 * Attaches update listeners to a ServiceWorkerRegistration without missing an
 * update that started installing before React mounted (`reg.installing` already
 * non-null after `updatefound` fired during page boot).
 */
export function bindRegistrationUpdateListeners<TWorker extends ServiceWorkerLike>(
  reg: ServiceWorkerRegistrationLike<TWorker>,
  getHasController: () => boolean,
  onWaiting: (worker: TWorker) => void,
): () => void {
  let trackedInstalling: TWorker | null = null;

  const handleStateChange = () => {
    if (trackedInstalling && trackedInstalling.state === 'installed' && getHasController()) {
      onWaiting(trackedInstalling);
    }
  };

  const trackInstalling = (worker: TWorker | null) => {
    if (!worker || worker === trackedInstalling) return;
    trackedInstalling?.removeEventListener('statechange', handleStateChange);
    trackedInstalling = worker;
    if (worker.state === 'installed' && getHasController()) {
      onWaiting(worker);
      return;
    }
    worker.addEventListener('statechange', handleStateChange);
  };

  const handleUpdateFound = () => {
    trackInstalling(reg.installing);
  };

  if (reg.waiting && getHasController()) {
    onWaiting(reg.waiting);
  }
  if (reg.installing) {
    trackInstalling(reg.installing);
  }

  reg.addEventListener('updatefound', handleUpdateFound);

  return () => {
    reg.removeEventListener('updatefound', handleUpdateFound);
    trackedInstalling?.removeEventListener('statechange', handleStateChange);
    trackedInstalling = null;
  };
}

/**
 * Triggers an immediate Service Worker update check (bypassing the foreground
 * throttle) with a bounded timeout so mobile browsers never spin indefinitely.
 */
export async function checkRegistrationForUpdateNow<TWorker extends ServiceWorkerLike>(
  reg: ServiceWorkerRegistrationLike<TWorker> | null,
  getHasController: () => boolean,
  onWaiting: (worker: TWorker) => void,
  isOnline: boolean,
  timeoutMs: number = MANUAL_UPDATE_CHECK_TIMEOUT_MS,
): Promise<ManualUpdateCheckOutcome> {
  if (!isOnline) {
    return 'offline';
  }
  if (!reg) {
    return 'unavailable';
  }
  // If a newer worker is already downloaded and waiting, surface it right away
  // without waiting for another network round-trip.
  if (reg.waiting && getHasController()) {
    onWaiting(reg.waiting);
    return 'update-found';
  }

  let updatePromise: Promise<unknown>;
  try {
    updatePromise = Promise.resolve(reg.update());
  } catch {
    return 'offline';
  }

  const updateResult = await racePromiseWithTimeout(updatePromise, timeoutMs);

  if (reg.waiting && getHasController()) {
    onWaiting(reg.waiting);
    return 'update-found';
  }
  if (reg.installing && getHasController()) {
    if (reg.installing.state === 'installed') {
      onWaiting(reg.installing);
      return 'update-found';
    }
    return 'installing';
  }
  if (updateResult.status === 'timed-out') {
    return 'timed-out';
  }
  if (updateResult.status === 'rejected') {
    return 'offline';
  }
  return 'up-to-date';
}

export function formatManualUpdateCheckToast(outcome: ManualUpdateCheckOutcome): string {
  switch (outcome) {
    case 'update-found':
      return 'New version found — tap Apply App Update to refresh.';
    case 'installing':
      return 'Downloading update — Apply App Update will appear when ready.';
    case 'up-to-date':
      return 'You are already on the latest version.';
    case 'offline':
      return 'Offline — reconnect to check for updates.';
    case 'timed-out':
      return 'Update check timed out — try again or refresh the page.';
    case 'unavailable':
      return 'Update check is not available in this browser.';
  }
}
