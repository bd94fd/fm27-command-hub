import { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App, { preloadCommandHubApp } from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import { GatedSpeedInsights } from './components/GatedSpeedInsights.tsx';
import { parseShareToken } from './hooks/useShareSummary.ts';
import { isBenignResizeObserverError } from './utils/resizeObserverNoise.ts';
import './index.css';

export function installDeferredGlobalErrorReporting(): void {
  if (typeof window === 'undefined') return;

  let installed = false;
  const forwardOnce = (scope: string, error: unknown) => {
    void Promise.all([import('./utils/errorReport.ts'), import('./utils/telemetry.ts')]).then(
      ([
        { buildErrorReport, installGlobalErrorReporting, rememberLastErrorReport, sendErrorReport },
        { captureException },
      ]) => {
        if (!installed) {
          installed = true;
          window.removeEventListener('error', onError);
          window.removeEventListener('unhandledrejection', onUnhandledRejection);
          installGlobalErrorReporting();
        }
        const report = buildErrorReport({ error, scope });
        rememberLastErrorReport(report);
        console.warn(`[FM27 ${scope}]`, report.error.message);
        void sendErrorReport(report);
        captureException(error, { scope });
      },
    );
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
}

const initialShareActive = Boolean(
  typeof window !== 'undefined' && parseShareToken(window.location.search),
);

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
