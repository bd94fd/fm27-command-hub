/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveDevicePreferenceStorage } from '../utils/browserStorage';
import { useIsMobileViewport } from './useIsMobileViewport';
import { requestPersistentStorageOnce } from '../utils/persistentStorage';
import { captureEvent } from '../utils/telemetry';
import {
  bindRegistrationUpdateListeners,
  checkRegistrationForUpdateNow,
  isUpdateCheckDue,
  MANUAL_UPDATE_CHECK_TIMEOUT_MS,
  racePromiseWithTimeout,
  resolveForegroundUpdateIntervalMs,
  type ManualUpdateCheckOutcome,
} from '../utils/pwaUpdateCheck';

export const PWA_INSTALL_DISMISSED_KEY = 'fm27_pwa_install_dismissed_v1';

export type PwaLaunchTab = 'sync' | 'tactics' | 'squad' | 'recruitment' | 'staff' | 'matches';

export interface PwaLaunchParams {
  initialTab: PwaLaunchTab | null;
  shouldPromptSync: boolean;
  isFileOpenAction: boolean;
}

interface BeforeInstallPromptEventLike extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface LaunchParamsLike {
  files?: Array<{
    getFile?: () => Promise<File>;
  }>;
}

interface LaunchQueueLike {
  setConsumer: (consumer: (launchParams: LaunchParamsLike) => void) => void;
}

const VALID_LAUNCH_TABS = new Set<PwaLaunchTab>([
  'sync',
  'tactics',
  'squad',
  'recruitment',
  'staff',
  'matches',
]);

/**
 * Parses Android PWA shortcut URLs (`/?tab=tactics`, `/?action=sync`, `/?action=open-fm`).
 */
export function parsePwaLaunchParams(search: string): PwaLaunchParams {
  if (!search) {
    return { initialTab: null, shouldPromptSync: false, isFileOpenAction: false };
  }
  const params = new URLSearchParams(search);
  const rawTab = (params.get('tab') || '').trim().toLowerCase();
  const rawAction = (params.get('action') || '').trim().toLowerCase();

  const initialTab = VALID_LAUNCH_TABS.has(rawTab as PwaLaunchTab)
    ? (rawTab as PwaLaunchTab)
    : rawAction === 'sync' || rawAction === 'open-fm'
      ? 'sync'
      : null;

  return {
    initialTab,
    shouldPromptSync: rawAction === 'sync',
    isFileOpenAction: rawAction === 'open-fm',
  };
}

/**
 * Detects iOS Safari (where `beforeinstallprompt` is unsupported and a 2-step Share tip helps).
 */
export function isIosSafariUserAgent(userAgent: string): boolean {
  const ua = userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  if (!isIos) return false;
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return /Safari/i.test(ua) && !isOtherIosBrowser;
}

export type ControllerChangeAction = 'ignore' | 'reload' | 'prompt-reload';

/**
 * Decides how to react when a Service Worker takes control of the page:
 * - Ignore first-visit claims (`hadController === false`) and duplicate events while reloading.
 * - Reload only the tab that explicitly requested the update (`applyUpdate`).
 * - Prompt sibling tabs to reload when idle instead of aborting active work mid-session.
 */
export function resolveControllerChangeAction(options: {
  hadController: boolean;
  updateRequested: boolean;
  isReloading: boolean;
}): ControllerChangeAction {
  if (options.isReloading || !options.hadController) {
    return 'ignore';
  }
  return options.updateRequested ? 'reload' : 'prompt-reload';
}

/**
 * Never interrupt an active .fm upload/decode or AI response with an update banner.
 */
export function shouldShowUpdatePrompt(
  updateAvailable: boolean,
  updateDismissed: boolean,
  isBusy: boolean,
): boolean {
  return updateAvailable && !updateDismissed && !isBusy;
}

/**
 * Shows the floating mobile install banner on compact viewports for Android Chrome
 * (native prompt) or iOS Safari (manual tip) only when not already installed and not dismissed.
 */
export function shouldShowInstallBanner(options: {
  isInstalled: boolean;
  dismissed: boolean;
  hasNativePrompt: boolean;
  isIosSafari: boolean;
  isCompactViewport: boolean;
}): boolean {
  if (!options.isCompactViewport || options.isInstalled || options.dismissed) return false;
  return options.hasNativePrompt || options.isIosSafari;
}

function detectStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  const mediaStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return Boolean(mediaStandalone || nav.standalone);
}

function readDismissedFlag(): boolean {
  const storage = resolveDevicePreferenceStorage();
  if (!storage) return false;
  try {
    return storage.getItem(PWA_INSTALL_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export interface RegisterAppServiceWorkerOptions {
  isProd?: boolean;
  serviceWorker?: Pick<ServiceWorkerContainer, 'register'> | null;
}

/**
 * Registers `/sw.js` in production builds and silently swallows browser/crawler
 * rejections (`SecurityError`, `InvalidStateError`, generic `Error: Rejected`)
 * so restricted environments never emit unhandled rejections or Sentry noise.
 */
export async function registerAppServiceWorker(
  options: RegisterAppServiceWorkerOptions = {},
): Promise<ServiceWorkerRegistration | null> {
  const isProd =
    options.isProd ?? Boolean((import.meta as ImportMeta & { env?: { PROD?: boolean } }).env?.PROD);
  if (!isProd) return null;

  const sw =
    options.serviceWorker !== undefined
      ? options.serviceWorker
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null;

  if (!sw || typeof sw.register !== 'function') return null;

  try {
    return await sw.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export interface PwaLifecycleState {
  isOnline: boolean;
  isInstalled: boolean;
  isIosSafari: boolean;
  canPromptInstall: boolean;
  showInstallBanner: boolean;
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  dismissInstallBanner: () => void;
  updateAvailable: boolean;
  isUpdateDeferred: boolean;
  showUpdateBanner: boolean;
  isCheckingForUpdate: boolean;
  applyUpdate: () => void;
  checkForUpdate: () => Promise<ManualUpdateCheckOutcome>;
  dismissUpdateBanner: () => void;
  launchedFmFile: File | null;
  clearLaunchedFmFile: () => void;
}

export function usePwaLifecycle(options?: {
  isBusy?: boolean;
  registerServiceWorker?: () => Promise<ServiceWorkerRegistration | null>;
}): PwaLifecycleState {
  const isBusy = Boolean(options?.isBusy);
  const isBusyRef = useRef<boolean>(isBusy);
  isBusyRef.current = isBusy;
  const registerServiceWorkerRef = useRef(
    options?.registerServiceWorker ?? registerAppServiceWorker,
  );
  registerServiceWorkerRef.current = options?.registerServiceWorker ?? registerAppServiceWorker;
  const isCompactViewport = useIsMobileViewport('compact');

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandaloneMode());
  const [installDismissed, setInstallDismissed] = useState<boolean>(() => readDismissedFlag());
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEventLike | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState<boolean>(false);
  const [updateDismissed, setUpdateDismissed] = useState<boolean>(false);
  const [isCheckingForUpdate, setIsCheckingForUpdate] = useState<boolean>(false);
  const [launchedFmFile, setLaunchedFmFile] = useState<File | null>(null);

  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const attachRegistrationRef = useRef<
    ((reg: ServiceWorkerRegistration | undefined) => void) | null
  >(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const updateRequestedRef = useRef<boolean>(false);
  const reloadingRef = useRef<boolean>(false);
  const lastUpdateCheckAtRef = useRef<number>(Number.POSITIVE_INFINITY);

  const isIosSafari =
    typeof navigator !== 'undefined' ? isIosSafariUserAgent(navigator.userAgent || '') : false;

  // 1. Online / offline tracking
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // 2. Native Android Chrome install prompt + standalone detection
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEventLike);
      captureEvent('pwa_install_prompt_available');
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      captureEvent('pwa_app_installed');
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };
    mediaQuery?.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery?.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  // 2b. Request persistent storage once per session when installed or running standalone
  useEffect(() => {
    if (!isInstalled) return;
    void requestPersistentStorageOnce();
  }, [isInstalled]);

  // 3. Safe Service Worker update detection (never auto-reloads mid-session)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    let cancelled = false;
    let hadController = Boolean(navigator.serviceWorker.controller);
    let unbindRegistration: (() => void) | null = null;

    const markWaiting = (worker: ServiceWorker | null) => {
      if (cancelled || !worker) return;
      waitingWorkerRef.current = worker;
      setUpdateAvailable(true);
      setUpdateDismissed(false);
    };

    const handleControllerChange = () => {
      const action = resolveControllerChangeAction({
        hadController,
        updateRequested: updateRequestedRef.current,
        isReloading: reloadingRef.current,
      });
      if (!hadController) {
        hadController = true;
      }
      if (action === 'ignore') return;
      if (action === 'reload') {
        reloadingRef.current = true;
        window.location.reload();
        return;
      }
      if (cancelled) return;
      waitingWorkerRef.current = null;
      setUpdateAvailable(true);
      setUpdateDismissed(false);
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
      const reg = registrationRef.current;
      if (!reg) return;
      const now = Date.now();
      if (
        !isUpdateCheckDue(lastUpdateCheckAtRef.current, now, resolveForegroundUpdateIntervalMs())
      ) {
        return;
      }
      lastUpdateCheckAtRef.current = now;
      void reg.update().catch(() => {
        // Offline or the host refused the check; the next foreground visit retries.
      });
    };

    document.addEventListener('visibilitychange', checkForUpdateOnForeground);

    const attachRegistration = (reg: ServiceWorkerRegistration | undefined) => {
      if (cancelled || !reg) return;
      registrationRef.current = reg;
      // The browser already checked during this load, so wait a full interval before
      // asking again. A waiting or already-installing worker still prompts now.
      lastUpdateCheckAtRef.current = Date.now();
      unbindRegistration?.();
      unbindRegistration = bindRegistrationUpdateListeners(
        reg,
        () => Boolean(navigator.serviceWorker.controller),
        (worker) => markWaiting(worker),
      );
    };
    attachRegistrationRef.current = attachRegistration;

    void registerServiceWorkerRef
      .current()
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
      attachRegistrationRef.current = null;
      document.removeEventListener('visibilitychange', checkForUpdateOnForeground);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      unbindRegistration?.();
      unbindRegistration = null;
    };
  }, []);

  // 4. Chrome/Android PWA file_handlers (`window.launchQueue`) for .fm files
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const win = window as Window & { launchQueue?: LaunchQueueLike };
    if (!win.launchQueue?.setConsumer) return;

    win.launchQueue.setConsumer((launchParams) => {
      const firstHandle = launchParams?.files?.[0];
      if (!firstHandle?.getFile) return;
      void firstHandle
        .getFile()
        .then((file) => {
          if (file && file.name.toLowerCase().endsWith('.fm')) {
            setLaunchedFmFile(file);
          }
        })
        .catch(() => {
          // Ignore unreadable handle
        });
    });
  }, []);

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      captureEvent('pwa_install_prompt_outcome', { outcome: choice.outcome });
      return choice.outcome;
    } catch {
      captureEvent('pwa_install_prompt_outcome', { outcome: 'unavailable' });
      return 'unavailable';
    }
  }, [deferredPrompt]);

  const dismissInstallBanner = useCallback(() => {
    setInstallDismissed(true);
    captureEvent('pwa_install_banner_dismissed');
    try {
      resolveDevicePreferenceStorage()?.setItem(PWA_INSTALL_DISMISSED_KEY, '1');
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const applyUpdate = useCallback(() => {
    if (isBusyRef.current) return;
    const waiting = waitingWorkerRef.current;
    if (waiting && waiting.state === 'installed') {
      updateRequestedRef.current = true;
      try {
        waiting.postMessage({ type: 'SKIP_WAITING' });
        return;
      } catch {
        updateRequestedRef.current = false;
      }
    }
    if (typeof window !== 'undefined' && !reloadingRef.current) {
      reloadingRef.current = true;
      window.location.reload();
    }
  }, []);

  const checkForUpdate = useCallback(async (): Promise<ManualUpdateCheckOutcome> => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return 'unavailable';
    }
    setIsCheckingForUpdate(true);
    try {
      let reg = registrationRef.current;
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
          attachRegistrationRef.current?.(reg);
          registrationRef.current = reg;
        }
      }
      lastUpdateCheckAtRef.current = Date.now();
      return await checkRegistrationForUpdateNow(
        reg,
        () => Boolean(navigator.serviceWorker.controller),
        (worker) => {
          waitingWorkerRef.current = worker;
          setUpdateAvailable(true);
          setUpdateDismissed(false);
        },
        navigator.onLine !== false,
        MANUAL_UPDATE_CHECK_TIMEOUT_MS,
      );
    } finally {
      setIsCheckingForUpdate(false);
    }
  }, []);

  const dismissUpdateBanner = useCallback(() => {
    setUpdateDismissed(true);
  }, []);

  const clearLaunchedFmFile = useCallback(() => {
    setLaunchedFmFile(null);
  }, []);

  const isUpdateDeferred = updateAvailable && isBusy;
  const showUpdateBanner = shouldShowUpdatePrompt(updateAvailable, updateDismissed, isBusy);
  const showInstallBanner = shouldShowInstallBanner({
    isInstalled,
    dismissed: installDismissed,
    hasNativePrompt: Boolean(deferredPrompt),
    isIosSafari,
    isCompactViewport,
  });

  return {
    isOnline,
    isInstalled,
    isIosSafari,
    canPromptInstall: Boolean(deferredPrompt),
    showInstallBanner,
    promptInstall,
    dismissInstallBanner,
    updateAvailable,
    isUpdateDeferred,
    showUpdateBanner,
    isCheckingForUpdate,
    applyUpdate,
    checkForUpdate,
    dismissUpdateBanner,
    launchedFmFile,
    clearLaunchedFmFile,
  };
}
