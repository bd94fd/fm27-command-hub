import { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App, { preloadCommandHubApp } from './App.tsx';
import { AppErrorBoundary, sendInlineFallbackErrorReport } from './components/AppErrorBoundary.tsx';
import { GatedSpeedInsights } from './components/GatedSpeedInsights.tsx';
import { isShareLinkSession } from './hooks/useShareSummary.ts';
import { isBenignResizeObserverError } from './utils/resizeObserverNoise.ts';
import './index.css';

export interface DeferredErrorReportingLoaders {
  loadErrorReport?: () => Promise<typeof import('./utils/errorReport.ts')>;
  loadTelemetry?: () => Promise<
    Pick<typeof import('./utils/telemetry.ts'), 'captureException'> &
      Partial<
        Pick<typeof import('./utils/telemetry.ts'), 'captureEvent' | 'classifyClientErrorKind'>
      >
  >;
}

export function installDeferredGlobalErrorReporting(
  loaders?: DeferredErrorReportingLoaders,
): () => void {
  if (typeof window === 'undefined') return () => {};

  const loadErrorReport = loaders?.loadErrorReport ?? (() => import('./utils/errorReport.ts'));
  let installed = false;
  let loading = false;
  let teardownGlobal: (() => void) | null = null;
  const pendingErrors: Array<{ scope: string; error: unknown }> = [];

  const forwardOnce = (scope: string, error: unknown) => {
    if (installed) return;
    pendingErrors.push({ scope, error });
    if (loading) return;
    loading = true;
    void loadErrorReport()
      .then(({ installGlobalErrorReporting }) => {
        if (installed) return;
        installed = true;
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onUnhandledRejection);
        const drained = pendingErrors.splice(0);
        teardownGlobal = installGlobalErrorReporting({
          initialErrors: drained,
          ...(loaders?.loadTelemetry ? { loadTelemetry: loaders.loadTelemetry } : {}),
        });
      })
      .catch((loadError) => {
        loading = false;
        const drained = pendingErrors.splice(0);
        const first = drained[0];
        sendInlineFallbackErrorReport({
          error: first?.error ?? loadError,
          scope: first?.scope ?? 'window.error',
          context: {
            component: 'DeferredGlobalErrorReporting',
            stage: 'error_report_chunk_load_failed',
          },
        });
      });
  };

  const onError = (event: ErrorEvent) => {
    const error = event.error ?? event.message;
    if (isBenignResizeObserverError(error) || isBenignResizeObserverError(event.message)) {
      return;
    }
    forwardOnce('window.error', error);
  };
  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    forwardOnce('unhandledrejection', event.reason);
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);

  return () => {
    installed = true;
    pendingErrors.length = 0;
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    teardownGlobal?.();
    teardownGlobal = null;
  };
}

const initialShareActive = isShareLinkSession();

if (!initialShareActive) {
  void preloadCommandHubApp().catch(() => {});
}

let hubRuntimeActivated = false;

export function RootEntry() {
  const [hubEntered, setHubEntered] = useState(!initialShareActive);
  const handleEnterHub = useCallback(() => {
    setHubEntered(true);
    activateHubRuntime();
  }, []);

  return (
    <AppErrorBoundary scopeLabel="FM27 Command Hub Shell" headingLevel={1}>
      <App onEnterHub={handleEnterHub} />
      {hubEntered && <GatedSpeedInsights />}
    </AppErrorBoundary>
  );
}

const rootElement = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (rootElement) {
  createRoot(rootElement).render(<RootEntry />);
}

export function scheduleDeferredClientTelemetry(): void {
  const startTelemetry = () => {
    void import('./utils/telemetry.ts').then(({ initClientTelemetry }) => initClientTelemetry());
  };
  const scheduleIdle = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(startTelemetry, { timeout: 2000 });
    } else {
      window.setTimeout(startTelemetry, 2000);
    }
  };
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      scheduleIdle();
    });
  } else {
    scheduleIdle();
  }
}

export function activateHubRuntime(): void {
  if (hubRuntimeActivated) return;
  hubRuntimeActivated = true;
  installDeferredGlobalErrorReporting();
  void preloadCommandHubApp().catch(() => {});
  void Promise.all([import('./utils/usageSignals.ts'), import('./utils/telemetry.ts')]).then(
    ([{ installUsageSignalLifecycle }, { installUsageSignalTelemetryBridge }]) => {
      installUsageSignalLifecycle();
      installUsageSignalTelemetryBridge();
      scheduleDeferredClientTelemetry();
    },
  );
}

if (!initialShareActive) {
  activateHubRuntime();
}
