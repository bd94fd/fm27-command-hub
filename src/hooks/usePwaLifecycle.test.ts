import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import { COMPACT_SHELL_MEDIA_QUERY } from '../utils/viewportBreakpoints.ts';
import {
  activateDemoSessionStorage,
  createMemoryStorage,
  deactivateDemoSessionStorage,
} from '../utils/browserStorage.ts';
import {
  PWA_INSTALL_DISMISSED_KEY,
  isIosSafariUserAgent,
  parsePwaLaunchParams,
  registerAppServiceWorker,
  resolveControllerChangeAction,
  shouldShowInstallBanner,
  shouldShowUpdatePrompt,
  usePwaLifecycle,
} from './usePwaLifecycle.ts';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry.ts';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../utils/usageSignals.ts';

test('parsePwaLaunchParams parses Android PWA shortcuts and open-fm actions', () => {
  assert.deepEqual(parsePwaLaunchParams(''), {
    initialTab: null,
    shouldPromptSync: false,
    isFileOpenAction: false,
  });

  assert.deepEqual(parsePwaLaunchParams('?tab=tactics'), {
    initialTab: 'tactics',
    shouldPromptSync: false,
    isFileOpenAction: false,
  });

  assert.deepEqual(parsePwaLaunchParams('?tab=SQUAD'), {
    initialTab: 'squad',
    shouldPromptSync: false,
    isFileOpenAction: false,
  });

  assert.deepEqual(parsePwaLaunchParams('?action=sync'), {
    initialTab: 'sync',
    shouldPromptSync: true,
    isFileOpenAction: false,
  });

  assert.deepEqual(parsePwaLaunchParams('?action=open-fm'), {
    initialTab: 'sync',
    shouldPromptSync: false,
    isFileOpenAction: true,
  });

  assert.deepEqual(parsePwaLaunchParams('?tab=invalid-tab'), {
    initialTab: null,
    shouldPromptSync: false,
    isFileOpenAction: false,
  });
});

test('shouldShowUpdatePrompt defers while uploading or chatting', () => {
  assert.equal(shouldShowUpdatePrompt(true, false, false), true);
  assert.equal(shouldShowUpdatePrompt(true, false, true), false);
  assert.equal(shouldShowUpdatePrompt(true, true, false), false);
  assert.equal(shouldShowUpdatePrompt(false, false, false), false);
});

test('resolveControllerChangeAction ignores first-visit claims, reloads only the requesting tab, prompts sibling tabs, and suppresses duplicate events', () => {
  // First-visit claim (no prior controller): ignore even if updateRequested were true
  assert.equal(
    resolveControllerChangeAction({
      hadController: false,
      updateRequested: false,
      isReloading: false,
    }),
    'ignore',
  );
  assert.equal(
    resolveControllerChangeAction({
      hadController: false,
      updateRequested: true,
      isReloading: false,
    }),
    'ignore',
  );

  // Explicit update in this tab with a prior controller: reload
  assert.equal(
    resolveControllerChangeAction({
      hadController: true,
      updateRequested: true,
      isReloading: false,
    }),
    'reload',
  );

  // Sibling tab activated the waiting worker: prompt when idle instead of force-reloading
  assert.equal(
    resolveControllerChangeAction({
      hadController: true,
      updateRequested: false,
      isReloading: false,
    }),
    'prompt-reload',
  );

  // Duplicate controllerchange while already reloading: ignore
  assert.equal(
    resolveControllerChangeAction({
      hadController: true,
      updateRequested: true,
      isReloading: true,
    }),
    'ignore',
  );
  assert.equal(
    resolveControllerChangeAction({
      hadController: true,
      updateRequested: false,
      isReloading: true,
    }),
    'ignore',
  );
});

test('shouldShowInstallBanner respects compact viewport, installed state, dismissal, and platform capability', () => {
  assert.equal(
    shouldShowInstallBanner({
      isInstalled: false,
      dismissed: false,
      hasNativePrompt: true,
      isIosSafari: false,
      isCompactViewport: true,
    }),
    true,
  );

  assert.equal(
    shouldShowInstallBanner({
      isInstalled: false,
      dismissed: false,
      hasNativePrompt: true,
      isIosSafari: false,
      isCompactViewport: false,
    }),
    false,
  );

  assert.equal(
    shouldShowInstallBanner({
      isInstalled: false,
      dismissed: false,
      hasNativePrompt: false,
      isIosSafari: true,
      isCompactViewport: false,
    }),
    false,
  );

  assert.equal(
    shouldShowInstallBanner({
      isInstalled: true,
      dismissed: false,
      hasNativePrompt: true,
      isIosSafari: false,
      isCompactViewport: true,
    }),
    false,
  );

  assert.equal(
    shouldShowInstallBanner({
      isInstalled: false,
      dismissed: true,
      hasNativePrompt: true,
      isIosSafari: false,
      isCompactViewport: true,
    }),
    false,
  );

  assert.equal(
    shouldShowInstallBanner({
      isInstalled: false,
      dismissed: false,
      hasNativePrompt: false,
      isIosSafari: true,
      isCompactViewport: true,
    }),
    true,
  );

  assert.equal(
    shouldShowInstallBanner({
      isInstalled: false,
      dismissed: false,
      hasNativePrompt: false,
      isIosSafari: false,
      isCompactViewport: true,
    }),
    false,
  );
});

test('isIosSafariUserAgent matches iPhone Safari and excludes Android Chrome / Chrome on iOS', () => {
  assert.equal(
    isIosSafariUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    ),
    true,
  );
  assert.equal(
    isIosSafariUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1',
    ),
    false,
  );
  assert.equal(
    isIosSafariUserAgent(
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    ),
    false,
  );
});

test('R263: usePwaLifecycle requests persistent storage once per session when installed or standalone activates', () => {
  const hookSrc = readFileSync(new URL('./usePwaLifecycle.ts', import.meta.url), 'utf8');
  assert.match(
    hookSrc,
    /import \{ requestPersistentStorageOnce \} from '\.\.\/utils\/persistentStorage';/,
  );
  assert.match(
    hookSrc,
    /useEffect\(\(\) => \{\s*if \(!isInstalled\) return;\s*void requestPersistentStorageOnce\(\);\s*\}, \[isInstalled\]\);/,
  );
});

test('runtime: usePwaLifecycle tracks online/offline, compact viewport gating, install prompts, dismissal persistence, and standalone media changes', async (t) => {
  const env = createDomTestEnv({ onLine: true });
  t.after(env.cleanup);

  // Start on a desktop viewport (COMPACT_SHELL_MEDIA_QUERY does not match)
  const mq = env.stubMatchMedia(() => false);

  const { result, unmount, act } = renderHook(() => usePwaLifecycle(), { env });
  t.after(unmount);

  assert.equal(result.current.isOnline, true);
  assert.equal(result.current.isInstalled, false);
  assert.equal(result.current.canPromptInstall, false);
  assert.equal(result.current.showInstallBanner, false);
  assert.equal(await result.current.promptInstall(), 'unavailable');

  // Online/offline listeners
  act(() => {
    env.window.dispatchEvent(new env.window.Event('offline'));
  });
  assert.equal(result.current.isOnline, false);

  act(() => {
    env.window.dispatchEvent(new env.window.Event('online'));
  });
  assert.equal(result.current.isOnline, true);

  // beforeinstallprompt on desktop keeps canPromptInstall true while suppressing showInstallBanner
  let promptCalls = 0;
  const bipEvent = new env.window.Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  };
  bipEvent.prompt = async () => {
    promptCalls += 1;
  };
  bipEvent.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });

  act(() => {
    env.window.dispatchEvent(bipEvent);
  });
  assert.equal(bipEvent.defaultPrevented, true);
  assert.equal(result.current.canPromptInstall, true);
  assert.equal(result.current.showInstallBanner, false);

  // Resizing below 1024px (compact viewport) reactively reveals showInstallBanner
  act(() => {
    mq.setMatches((query) => query === COMPACT_SHELL_MEDIA_QUERY);
    mq.triggerChange(COMPACT_SHELL_MEDIA_QUERY, true);
  });
  assert.equal(result.current.canPromptInstall, true);
  assert.equal(result.current.showInstallBanner, true);

  // Returning to desktop hides the floating banner while keeping canPromptInstall true
  act(() => {
    mq.setMatches(() => false);
    mq.triggerChange(COMPACT_SHELL_MEDIA_QUERY, false);
  });
  assert.equal(result.current.canPromptInstall, true);
  assert.equal(result.current.showInstallBanner, false);

  // Switch back to compact viewport to verify promptInstall + dismissal persistence
  act(() => {
    mq.setMatches((query) => query === COMPACT_SHELL_MEDIA_QUERY);
    mq.triggerChange(COMPACT_SHELL_MEDIA_QUERY, true);
  });
  assert.equal(result.current.showInstallBanner, true);

  const dismissedOutcome = await act(async () => result.current.promptInstall());
  assert.equal(dismissedOutcome, 'dismissed');
  assert.equal(promptCalls, 1);
  assert.equal(result.current.canPromptInstall, false);

  // dismissInstallBanner persists flag to localStorage
  act(() => {
    result.current.dismissInstallBanner();
  });
  assert.equal(env.window.localStorage.getItem(PWA_INSTALL_DISMISSED_KEY), '1');
  assert.equal(result.current.showInstallBanner, false);

  // Accepted install prompt marks installed
  const acceptedEvent = new env.window.Event('beforeinstallprompt', {
    cancelable: true,
  }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  };
  acceptedEvent.prompt = async () => {};
  acceptedEvent.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });

  act(() => {
    env.window.dispatchEvent(acceptedEvent);
  });
  const acceptedOutcome = await act(async () => result.current.promptInstall());
  assert.equal(acceptedOutcome, 'accepted');
  assert.equal(result.current.isInstalled, true);

  // Standalone display-mode change event also sets isInstalled
  unmount();
  const env2 = createDomTestEnv({ onLine: true });
  t.after(env2.cleanup);
  const mq2 = env2.stubMatchMedia((query) => query === COMPACT_SHELL_MEDIA_QUERY);
  const second = renderHook(() => usePwaLifecycle(), { env: env2 });
  t.after(second.unmount);

  assert.equal(second.result.current.isInstalled, false);
  second.act(() => {
    mq2.triggerChange('(display-mode: standalone)', true);
  });
  assert.equal(second.result.current.isInstalled, true);
});

test('runtime: usePwaLifecycle handles service worker update detection, applyUpdate, checkForUpdate, controllerchange, and launchQueue', async (t) => {
  const env = createDomTestEnv({ onLine: true });
  t.after(env.cleanup);

  const launchQueue = env.stubLaunchQueue();

  const postedMessages: unknown[] = [];
  const waitingWorker = Object.assign(new env.window.EventTarget(), {
    state: 'installed',
    postMessage: (msg: unknown) => {
      postedMessages.push(msg);
    },
  }) as unknown as ServiceWorker;

  const activeController = Object.assign(new env.window.EventTarget(), {
    state: 'activated',
  }) as unknown as ServiceWorker;

  let updateCalls = 0;
  const registration = Object.assign(new env.window.EventTarget(), {
    waiting: waitingWorker,
    installing: null,
    update: async () => {
      updateCalls += 1;
    },
  }) as unknown as ServiceWorkerRegistration;

  const sw = env.stubServiceWorker({
    controller: activeController,
    registration,
  });

  // Allow immediate foreground check
  const prevInterval = (globalThis as { __FM27_PWA_UPDATE_INTERVAL_MS__?: unknown })
    .__FM27_PWA_UPDATE_INTERVAL_MS__;
  (globalThis as { __FM27_PWA_UPDATE_INTERVAL_MS__?: unknown }).__FM27_PWA_UPDATE_INTERVAL_MS__ = 0;
  t.after(() => {
    if (prevInterval === undefined) {
      delete (globalThis as { __FM27_PWA_UPDATE_INTERVAL_MS__?: unknown })
        .__FM27_PWA_UPDATE_INTERVAL_MS__;
    } else {
      (
        globalThis as { __FM27_PWA_UPDATE_INTERVAL_MS__?: unknown }
      ).__FM27_PWA_UPDATE_INTERVAL_MS__ = prevInterval;
    }
  });

  let reloadCalls = 0;
  Object.defineProperty(env.window.location, 'reload', {
    value: () => {
      reloadCalls += 1;
    },
    configurable: true,
    writable: true,
  });

  const { result, unmount, act } = renderHook(() => usePwaLifecycle({ isBusy: false }), { env });
  t.after(unmount);

  // Wait for getRegistration() promise to attach registration and surface waiting worker
  await act(async () => {
    await env.flushMicrotasks(8);
  });
  assert.equal(result.current.updateAvailable, true);
  assert.equal(result.current.showUpdateBanner, true);

  // dismissUpdateBanner hides banner until another update/controllerchange
  act(() => {
    result.current.dismissUpdateBanner();
  });
  assert.equal(result.current.showUpdateBanner, false);

  // Sibling tab controllerchange re-prompts update banner instead of reloading
  act(() => {
    sw.dispatchControllerChange();
  });
  assert.equal(result.current.updateAvailable, true);
  assert.equal(result.current.showUpdateBanner, true);
  assert.equal(reloadCalls, 0);

  // Foreground visibilitychange triggers reg.update()
  Object.defineProperty(env.document, 'visibilityState', {
    value: 'visible',
    configurable: true,
  });
  act(() => {
    env.document.dispatchEvent(new env.window.Event('visibilitychange'));
  });
  assert.equal(updateCalls, 1);

  // checkForUpdate surfaces waiting worker immediately
  const manualFound = await act(async () => result.current.checkForUpdate());
  assert.equal(manualFound, 'update-found');

  // applyUpdate posts SKIP_WAITING to waiting worker; subsequent controllerchange reloads
  act(() => {
    result.current.applyUpdate();
  });
  assert.deepEqual(postedMessages, [{ type: 'SKIP_WAITING' }]);
  assert.equal(reloadCalls, 0);

  act(() => {
    sw.dispatchControllerChange();
  });
  assert.equal(reloadCalls, 1);

  // launchQueue ignores non-.fm files and accepts .fm files
  const txtFile = new env.window.File(['note'], 'notes.txt', { type: 'text/plain' });
  const fmFile = new env.window.File(['save'], 'derby_2027.fm', {
    type: 'application/octet-stream',
  });

  await act(async () => {
    launchQueue.dispatchFiles([{ getFile: async () => txtFile }]);
    await env.flushMicrotasks(6);
  });
  assert.equal(result.current.launchedFmFile, null);

  await act(async () => {
    launchQueue.dispatchFiles([{ getFile: async () => fmFile }]);
    await env.flushMicrotasks(6);
  });
  const launched = result.current.launchedFmFile as File | null;
  assert.equal(launched?.name, 'derby_2027.fm');

  act(() => {
    result.current.clearLaunchedFmFile();
  });
  assert.equal(result.current.launchedFmFile, null);
});

test('runtime: usePwaLifecycle checkForUpdate returns unavailable when serviceWorker is absent', async (t) => {
  const env = createDomTestEnv({ onLine: true });
  t.after(env.cleanup);

  const { result, unmount, act } = renderHook(() => usePwaLifecycle(), { env });
  t.after(unmount);

  const outcome = await act(async () => result.current.checkForUpdate());
  assert.equal(outcome, 'unavailable');
});

test('R495: usePwaLifecycle emits allow-listed PWA install lifecycle telemetry and honors usage-signals opt-out', async (t) => {
  const env = createDomTestEnv({ onLine: true });
  t.after(env.cleanup);

  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();
  setUsageSignalsEnabled(true, env.window.localStorage);

  const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  await initTelemetry(
    { posthogKey: 'phc_r495_pwa_hook' },
    {
      loadPostHog: async () => ({
        init: () => {},
        capture: (event, properties) => {
          captured.push({ event, properties });
        },
      }),
    },
  );
  t.after(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  const { result, unmount, act } = renderHook(() => usePwaLifecycle(), { env });
  t.after(unmount);

  const promptEvent = new env.window.Event('beforeinstallprompt');
  Object.assign(promptEvent, {
    prompt: async () => {},
    userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
  });

  act(() => {
    env.window.dispatchEvent(promptEvent);
  });
  await act(async () => {
    const outcome = await result.current.promptInstall();
    assert.equal(outcome, 'accepted');
  });
  act(() => {
    env.window.dispatchEvent(new env.window.Event('appinstalled'));
    result.current.dismissInstallBanner();
  });

  assert.deepEqual(captured, [
    { event: 'pwa_install_prompt_available', properties: { app_version: '1.0.0' } },
    {
      event: 'pwa_install_prompt_outcome',
      properties: { app_version: '1.0.0', outcome: 'accepted' },
    },
    { event: 'pwa_app_installed', properties: { app_version: '1.0.0' } },
    { event: 'pwa_install_banner_dismissed', properties: { app_version: '1.0.0' } },
  ]);

  // Opt-out suppresses subsequent PWA lifecycle events
  setUsageSignalsEnabled(false, env.window.localStorage);
  act(() => {
    env.window.dispatchEvent(promptEvent);
    env.window.dispatchEvent(new env.window.Event('appinstalled'));
    result.current.dismissInstallBanner();
  });
  assert.equal(captured.length, 4);
});

test('R626: usePwaLifecycle honors persisted fm27_pwa_install_dismissed_v1 during Demo Mode and persists in-demo dismissals', (t) => {
  const env = createDomTestEnv({
    onLine: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  t.after(env.cleanup);
  env.stubMatchMedia((query) => query === COMPACT_SHELL_MEDIA_QUERY);

  // 1. Pre-existing persistent dismissal stays honored during Demo Mode
  env.window.localStorage.setItem(PWA_INSTALL_DISMISSED_KEY, '1');
  const demoStorage = createMemoryStorage();
  const demoToken = Symbol('r626-pwa-dismissed-demo');
  activateDemoSessionStorage(demoToken, demoStorage);
  try {
    const first = renderHook(() => usePwaLifecycle(), { env });
    assert.equal(first.result.current.showInstallBanner, false);
    first.unmount();

    // 2. Clearing persistent dismissal shows banner in Demo Mode; dismissing writes to persistent storage
    env.window.localStorage.removeItem(PWA_INSTALL_DISMISSED_KEY);
    const second = renderHook(() => usePwaLifecycle(), { env });
    assert.equal(second.result.current.showInstallBanner, true);
    second.act(() => {
      second.result.current.dismissInstallBanner();
    });
    assert.equal(second.result.current.showInstallBanner, false);
    assert.equal(env.window.localStorage.getItem(PWA_INSTALL_DISMISSED_KEY), '1');
    assert.equal(demoStorage.getItem(PWA_INSTALL_DISMISSED_KEY), null);
    second.unmount();
  } finally {
    deactivateDemoSessionStorage(demoToken);
  }

  // 3. Dismissal made inside Demo Mode survives Demo Mode deactivation
  const afterDemo = renderHook(() => usePwaLifecycle(), { env });
  t.after(afterDemo.unmount);
  assert.equal(afterDemo.result.current.showInstallBanner, false);
  assert.equal(env.window.localStorage.getItem(PWA_INSTALL_DISMISSED_KEY), '1');
});

test('R630: registerAppServiceWorker skips non-prod/unsupported environments and swallows registration rejections without unhandledrejection or captureException', async (t) => {
  const env = createDomTestEnv({ onLine: true });
  t.after(env.cleanup);

  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();
  setUsageSignalsEnabled(true, env.window.localStorage);

  const sentryExceptions: unknown[] = [];
  await initTelemetry(
    { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
    {
      loadSentry: async () => ({
        init: () => {},
        captureException: (err) => {
          sentryExceptions.push(err);
        },
      }),
    },
  );
  t.after(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  const unhandledRejections: unknown[] = [];
  const onUnhandledRejection = (reason: unknown) => {
    unhandledRejections.push(reason);
  };
  process.on('unhandledRejection', onUnhandledRejection);
  t.after(() => {
    process.off('unhandledRejection', onUnhandledRejection);
  });

  const registerCalls: Array<{ scriptURL: string | URL; options?: RegistrationOptions }> = [];
  const mockReg = Object.assign(new env.window.EventTarget(), {
    waiting: null,
    installing: null,
    update: async () => {},
  }) as unknown as ServiceWorkerRegistration;

  // 1. Non-production mode skips registration completely
  assert.equal(
    await registerAppServiceWorker({
      isProd: false,
      serviceWorker: {
        register: async (scriptURL, options) => {
          registerCalls.push({ scriptURL, options });
          return mockReg;
        },
      },
    }),
    null,
  );
  assert.equal(registerCalls.length, 0);

  // 2. Missing register method returns null safely
  assert.equal(
    await registerAppServiceWorker({
      isProd: true,
      serviceWorker: null,
    }),
    null,
  );

  // 3. Expected rejections (SecurityError, InvalidStateError, generic Error: Rejected) resolve to null silently
  const securityError = Object.assign(new Error('The operation is insecure.'), {
    name: 'SecurityError',
  });
  const invalidStateError = Object.assign(new Error('Failed to register a ServiceWorker.'), {
    name: 'InvalidStateError',
  });
  const genericRejected = new Error('Rejected');

  for (const err of [securityError, invalidStateError, genericRejected]) {
    const result = await registerAppServiceWorker({
      isProd: true,
      serviceWorker: {
        register: async () => {
          throw err;
        },
      },
    });
    assert.equal(result, null);
  }

  // 4. Successful production registration calls register('/sw.js', { scope: '/' }) and returns the registration
  const registered = await registerAppServiceWorker({
    isProd: true,
    serviceWorker: {
      register: async (scriptURL, options) => {
        registerCalls.push({ scriptURL, options });
        return mockReg;
      },
    },
  });
  assert.equal(registered, mockReg);
  assert.deepEqual(registerCalls, [{ scriptURL: '/sw.js', options: { scope: '/' } }]);

  await env.flushMicrotasks(8);
  assert.deepEqual(unhandledRejections, []);
  assert.deepEqual(sentryExceptions, []);
});

test('R630: usePwaLifecycle handles rejected explicit registration safely and attaches update listeners when registration resolves', async (t) => {
  const env = createDomTestEnv({ onLine: true });
  t.after(env.cleanup);

  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();
  setUsageSignalsEnabled(true, env.window.localStorage);

  const sentryExceptions: unknown[] = [];
  await initTelemetry(
    { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
    {
      loadSentry: async () => ({
        init: () => {},
        captureException: (err) => {
          sentryExceptions.push(err);
        },
      }),
    },
  );
  t.after(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  const unhandledRejections: unknown[] = [];
  const onUnhandledRejection = (reason: unknown) => {
    unhandledRejections.push(reason);
  };
  process.on('unhandledRejection', onUnhandledRejection);
  t.after(() => {
    process.off('unhandledRejection', onUnhandledRejection);
  });

  const activeController = Object.assign(new env.window.EventTarget(), {
    state: 'activated',
  }) as unknown as ServiceWorker;
  const waitingWorker = Object.assign(new env.window.EventTarget(), {
    state: 'installed',
    postMessage: () => {},
  }) as unknown as ServiceWorker;

  const registration = Object.assign(new env.window.EventTarget(), {
    waiting: waitingWorker,
    installing: null,
    update: async () => {},
  }) as unknown as ServiceWorkerRegistration;

  // 1. Rejected register() resolves safely without unhandledrejection or captureException
  const swRejected = env.stubServiceWorker({
    controller: activeController,
    registration: undefined,
  });
  Object.assign(swRejected.serviceWorker, {
    register: async () => {
      throw new Error('Rejected');
    },
  });

  const rejectedHook = renderHook(
    () =>
      usePwaLifecycle({
        registerServiceWorker: () => registerAppServiceWorker({ isProd: true }),
      }),
    { env },
  );
  await rejectedHook.act(async () => {
    await env.flushMicrotasks(8);
  });
  assert.equal(rejectedHook.result.current.updateAvailable, false);
  rejectedHook.unmount();

  // 2. Resolved register() attaches update listeners and surfaces waiting worker
  const swResolved = env.stubServiceWorker({
    controller: activeController,
    registration: undefined,
  });
  const registerCalls: Array<{ scriptURL: string | URL; options?: RegistrationOptions }> = [];
  Object.assign(swResolved.serviceWorker, {
    register: async (scriptURL: string | URL, options?: RegistrationOptions) => {
      registerCalls.push({ scriptURL, options });
      return registration;
    },
  });

  const resolvedHook = renderHook(
    () =>
      usePwaLifecycle({
        registerServiceWorker: () => registerAppServiceWorker({ isProd: true }),
      }),
    { env },
  );
  t.after(resolvedHook.unmount);

  await resolvedHook.act(async () => {
    await env.flushMicrotasks(8);
  });
  assert.deepEqual(registerCalls, [{ scriptURL: '/sw.js', options: { scope: '/' } }]);
  assert.equal(resolvedHook.result.current.updateAvailable, true);
  assert.equal(resolvedHook.result.current.showUpdateBanner, true);
  assert.deepEqual(unhandledRejections, []);
  assert.deepEqual(sentryExceptions, []);
});

test('R654: foreground visibilitychange while offline does not burn update throttle and applyUpdate falls back to reload when postMessage throws', async (t) => {
  const env = createDomTestEnv({ onLine: false });
  t.after(env.cleanup);

  let updateCalls = 0;
  let reloadCalls = 0;
  const origLocation = env.window.location;
  Object.defineProperty(env.window, 'location', {
    configurable: true,
    value: {
      ...origLocation,
      reload: () => {
        reloadCalls += 1;
      },
    },
  });

  const activeController = Object.assign(new env.window.EventTarget(), {
    state: 'activated',
  }) as unknown as ServiceWorker;
  const waitingWorker = Object.assign(new env.window.EventTarget(), {
    state: 'installed',
    postMessage: () => {
      throw new Error('ServiceWorker postMessage failed');
    },
  }) as unknown as ServiceWorker;
  const registration = Object.assign(new env.window.EventTarget(), {
    waiting: waitingWorker,
    installing: null,
    update: async () => {
      updateCalls += 1;
    },
  }) as unknown as ServiceWorkerRegistration;

  env.stubServiceWorker({ controller: activeController, registration });

  const prevOverride = (globalThis as { __FM27_PWA_UPDATE_INTERVAL_MS__?: unknown })
    .__FM27_PWA_UPDATE_INTERVAL_MS__;
  (globalThis as { __FM27_PWA_UPDATE_INTERVAL_MS__?: unknown }).__FM27_PWA_UPDATE_INTERVAL_MS__ =
    60_000;
  t.after(() => {
    (globalThis as { __FM27_PWA_UPDATE_INTERVAL_MS__?: unknown }).__FM27_PWA_UPDATE_INTERVAL_MS__ =
      prevOverride;
  });

  const origDateNow = Date.now;
  let fakeNow = 1_000_000;
  Date.now = () => fakeNow;
  t.after(() => {
    Date.now = origDateNow;
  });

  const hook = renderHook(
    () =>
      usePwaLifecycle({
        registerServiceWorker: async () => registration,
      }),
    { env },
  );
  t.after(hook.unmount);

  await hook.act(async () => {
    await env.flushMicrotasks(8);
  });
  assert.equal(hook.result.current.updateAvailable, true);

  // Advance past the 60s interval while offline; visibilitychange must NOT call reg.update()
  fakeNow += 120_000;
  Object.defineProperty(env.document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  });
  await hook.act(async () => {
    env.document.dispatchEvent(new env.window.Event('visibilitychange'));
    await env.flushMicrotasks(4);
  });
  assert.equal(updateCalls, 0);

  // Now return online and resume immediately; because offline check did not burn the throttle,
  // reg.update() must fire right away.
  Object.defineProperty(env.window.navigator, 'onLine', {
    configurable: true,
    value: true,
  });
  await hook.act(async () => {
    env.document.dispatchEvent(new env.window.Event('visibilitychange'));
    await env.flushMicrotasks(4);
  });
  assert.equal(updateCalls, 1);

  // applyUpdate falls back to window.location.reload() when waiting.postMessage throws
  await hook.act(async () => {
    hook.result.current.applyUpdate();
  });
  assert.equal(reloadCalls, 1);
});

test('R828: usePwaLifecycle exposes isUpdateDeferred and blocks applyUpdate while busy until idle', async (t) => {
  const env = createDomTestEnv({ onLine: true });
  t.after(env.cleanup);

  let reloadCalls = 0;
  Object.defineProperty(env.window, 'location', {
    configurable: true,
    value: {
      search: '',
      reload: () => {
        reloadCalls += 1;
      },
    },
  });

  const postedMessages: unknown[] = [];
  const activeController = { state: 'activated' } as unknown as ServiceWorker;
  const waitingWorker = Object.assign(new env.window.EventTarget(), {
    state: 'installed',
    postMessage: (msg: unknown) => {
      postedMessages.push(msg);
    },
  }) as unknown as ServiceWorker;
  const registration = Object.assign(new env.window.EventTarget(), {
    waiting: waitingWorker,
    installing: null,
    update: async () => {},
  }) as unknown as ServiceWorkerRegistration;

  env.stubServiceWorker({ controller: activeController, registration });

  const hook = renderHook(
    (isBusy: boolean) =>
      usePwaLifecycle({
        isBusy,
        registerServiceWorker: async () => registration,
      }),
    { env, initialProps: true },
  );
  t.after(hook.unmount);

  await hook.act(async () => {
    await env.flushMicrotasks(8);
  });

  assert.equal(hook.result.current.updateAvailable, true);
  assert.equal(hook.result.current.isUpdateDeferred, true);
  assert.equal(hook.result.current.showUpdateBanner, false);

  // Calling applyUpdate while busy must be a safe no-op (no SKIP_WAITING, no reload)
  await hook.act(async () => {
    hook.result.current.applyUpdate();
  });
  assert.equal(postedMessages.length, 0);
  assert.equal(reloadCalls, 0);

  // Once idle, isUpdateDeferred clears, banner becomes eligible, and applyUpdate posts SKIP_WAITING
  await hook.act(async () => {
    hook.rerender(false);
  });
  assert.equal(hook.result.current.isUpdateDeferred, false);
  assert.equal(hook.result.current.showUpdateBanner, true);

  await hook.act(async () => {
    hook.result.current.applyUpdate();
  });
  assert.deepEqual(postedMessages, [{ type: 'SKIP_WAITING' }]);
  assert.equal(reloadCalls, 0);
});

test('R958: usePwaLifecycle handles storage errors, promptInstall failures/unavailable, display-mode changes, dismissUpdateBanner, and unreadable launchQueue files', async (t) => {
  const env = createDomTestEnv({ onLine: true });
  t.after(env.cleanup);

  // Throwing localStorage getItem/setItem must degrade cleanly
  const throwingStorage = {
    getItem: () => {
      throw new Error('storage read blocked');
    },
    setItem: () => {
      throw new Error('storage quota exceeded');
    },
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  };
  Object.defineProperty(env.window, 'localStorage', {
    configurable: true,
    value: throwingStorage,
  });

  // Track display-mode media query listener
  let displayModeListener: ((e: MediaQueryListEvent) => void) | null = null;
  const origMatchMedia = env.window.matchMedia;
  env.window.matchMedia = ((query: string) => {
    if (query === '(display-mode: standalone)') {
      return {
        matches: false,
        media: query,
        onchange: null,
        addEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => {
          displayModeListener = cb;
        },
        removeEventListener: () => {
          displayModeListener = null;
        },
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as unknown as MediaQueryList;
    }
    return origMatchMedia(query);
  }) as typeof env.window.matchMedia;

  // Stub launchQueue to test unreadable handle rejection & empty launchParams
  let launchConsumer:
    ((params: { files?: Array<{ getFile?: () => Promise<File> }> }) => void) | null = null;
  Object.defineProperty(env.window, 'launchQueue', {
    configurable: true,
    value: {
      setConsumer: (cb: (params: { files?: Array<{ getFile?: () => Promise<File> }> }) => void) => {
        launchConsumer = cb;
      },
    },
  });

  const hook = renderHook(() => usePwaLifecycle(), { env });
  t.after(hook.unmount);

  // promptInstall without deferredPrompt returns 'unavailable'
  assert.equal(await hook.act(async () => hook.result.current.promptInstall()), 'unavailable');

  // promptInstall throwing returns 'unavailable'
  const throwingPromptEvent = new env.window.Event('beforeinstallprompt');
  Object.assign(throwingPromptEvent, {
    prompt: async () => {
      throw new Error('prompt failed');
    },
    userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
  });
  hook.act(() => {
    env.window.dispatchEvent(throwingPromptEvent);
  });
  assert.equal(await hook.act(async () => hook.result.current.promptInstall()), 'unavailable');

  // dismissInstallBanner & dismissUpdateBanner do not throw even when storage throws
  hook.act(() => {
    hook.result.current.dismissInstallBanner();
    hook.result.current.dismissUpdateBanner();
  });

  // launchQueue empty files & rejecting getFile() are ignored safely
  await hook.act(async () => {
    launchConsumer?.({});
    launchConsumer?.({
      files: [
        {
          getFile: async () => {
            throw new Error('unreadable handle');
          },
        },
      ],
    });
    await env.flushMicrotasks(6);
  });
  assert.equal(hook.result.current.launchedFmFile, null);

  // display-mode media query change marks installed when matches === true
  assert.equal(hook.result.current.isInstalled, false);
  hook.act(() => {
    displayModeListener?.({ matches: false } as MediaQueryListEvent);
  });
  assert.equal(hook.result.current.isInstalled, false);
  hook.act(() => {
    displayModeListener?.({ matches: true } as MediaQueryListEvent);
  });
  assert.equal(hook.result.current.isInstalled, true);
});
