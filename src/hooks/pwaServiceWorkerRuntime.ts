/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R989: Lazy Service Worker registration, update detection, and manual
 * update-check runtime for `usePwaLifecycle`. Loaded asynchronously only when
 * `navigator.serviceWorker` is available so cold-start `CommandHubApp` boot
 * stays lean.
 */

import {
  bindRegistrationUpdateListeners,
  checkRegistrationForUpdateNow,
  isUpdateCheckDue,
  MANUAL_UPDATE_CHECK_TIMEOUT_MS,
  racePromiseWithTimeout,
  resolveForegroundUpdateIntervalMs,
  type ManualUpdateCheckOutcome,
} from '../utils/pwaUpdateCheck';
import type { resolveControllerChangeAction as ResolveControllerChangeActionFn } from './usePwaLifecycle';

export interface PwaServiceWorkerLifecycleContext {
  registerServiceWorker: () => Promise<ServiceWorkerRegistration | null | undefined>;
  resolveControllerChangeAction: typeof ResolveControllerChangeActionFn;
  registrationRef: { current: ServiceWorkerRegistration | null };
  waitingWorkerRef: { current: ServiceWorker | null };
  updateRequestedRef: { current: boolean };
  reloadingRef: { current: boolean };
  lastUpdateCheckAtRef: { current: number };
  attachRegistrationRef: { current: ((reg: ServiceWorkerRegistration | undefined) => void) | null };
  onUpdateAvailable: () => void;
}

export function attachServiceWorkerLifecycle(ctx: PwaServiceWorkerLifecycleContext): () => void {
  let cancelled = false;
  let hadController = Boolean(navigator.serviceWorker.controller);
  let unbindRegistration: (() => void) | null = null;

  const markWaiting = (worker: ServiceWorker | null) => {
    if (cancelled || !worker) return;
    ctx.waitingWorkerRef.current = worker;
    ctx.onUpdateAvailable();
  };

  const handleControllerChange = () => {
    const action = ctx.resolveControllerChangeAction({
      hadController,
      updateRequested: ctx.updateRequestedRef.current,
      isReloading: ctx.reloadingRef.current,
    });
    if (!hadController) {
      hadController = true;
    }
    if (action === 'ignore') return;
    if (action === 'reload') {
      ctx.reloadingRef.current = true;
      window.location.reload();
      return;
    }
    if (cancelled) return;
    ctx.waitingWorkerRef.current = null;
    ctx.onUpdateAvailable();
  };

  navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

  const checkForUpdateOnForeground = () => {
    if (cancelled) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    const reg = ctx.registrationRef.current;
    if (!reg) return;
    const now = Date.now();
    if (
      !isUpdateCheckDue(ctx.lastUpdateCheckAtRef.current, now, resolveForegroundUpdateIntervalMs())
    ) {
      return;
    }
    ctx.lastUpdateCheckAtRef.current = now;
    void reg.update().catch(() => {
      // Offline or the host refused the check; the next foreground visit retries.
    });
  };

  document.addEventListener('visibilitychange', checkForUpdateOnForeground);

  const attachRegistration = (reg: ServiceWorkerRegistration | undefined) => {
    if (cancelled || !reg) return;
    ctx.registrationRef.current = reg;
    // The browser already checked during this load, so wait a full interval before
    // asking again. A waiting or already-installing worker still prompts now.
    ctx.lastUpdateCheckAtRef.current = Date.now();
    unbindRegistration?.();
    unbindRegistration = bindRegistrationUpdateListeners(
      reg,
      () => Boolean(navigator.serviceWorker.controller),
      (worker) => markWaiting(worker),
    );
  };
  ctx.attachRegistrationRef.current = attachRegistration;

  void ctx
    .registerServiceWorker()
    .then((registered) => {
      if (cancelled) return;
      if (registered) {
        attachRegistration(registered);
        return;
      }
      return navigator.serviceWorker.getRegistration().then((reg) => {
        if (cancelled) return;
        if (reg) {
          attachRegistration(reg);
        } else {
          return navigator.serviceWorker.ready.then((readyReg) => {
            if (cancelled) return;
            attachRegistration(readyReg);
          });
        }
      });
    })
    .catch(() => {
      // Best-effort SW registration & update hook
    });

  return () => {
    cancelled = true;
    ctx.attachRegistrationRef.current = null;
    document.removeEventListener('visibilitychange', checkForUpdateOnForeground);
    navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    unbindRegistration?.();
    unbindRegistration = null;
  };
}

export async function runManualServiceWorkerUpdateCheck(ctx: {
  registrationRef: { current: ServiceWorkerRegistration | null };
  waitingWorkerRef: { current: ServiceWorker | null };
  lastUpdateCheckAtRef: { current: number };
  attachRegistrationRef: { current: ((reg: ServiceWorkerRegistration | undefined) => void) | null };
  onUpdateAvailable: () => void;
}): Promise<ManualUpdateCheckOutcome> {
  let reg = ctx.registrationRef.current;
  if (!reg) {
    const lookup = await racePromiseWithTimeout(
      navigator.serviceWorker.getRegistration(),
      MANUAL_UPDATE_CHECK_TIMEOUT_MS,
    );
    if (lookup.status === 'timed-out') {
      return 'timed-out';
    }
    if (lookup.status === 'resolved' && lookup.value) {
      reg = lookup.value;
      ctx.attachRegistrationRef.current?.(reg);
      ctx.registrationRef.current = reg;
    }
  }
  ctx.lastUpdateCheckAtRef.current = Date.now();
  return await checkRegistrationForUpdateNow(
    reg,
    () => Boolean(navigator.serviceWorker.controller),
    (worker) => {
      ctx.waitingWorkerRef.current = worker;
      ctx.onUpdateAvailable();
    },
    navigator.onLine !== false,
    MANUAL_UPDATE_CHECK_TIMEOUT_MS,
  );
}
