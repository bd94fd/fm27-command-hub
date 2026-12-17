import { useCallback, useState } from 'react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import { parseShareToken } from './hooks/useShareSummary.ts';
import { installGlobalErrorReporting } from './utils/errorReport.ts';
import { initClientTelemetry, installUsageSignalTelemetryBridge } from './utils/telemetry.ts';
import { installUsageSignalLifecycle } from './utils/usageSignals.ts';
import './index.css';

installGlobalErrorReporting();

const initialShareActive = Boolean(
  typeof window !== 'undefined' && parseShareToken(window.location.search),
);

let hubRuntimeActivated = false;

function RootEntry() {
  const [hubEntered, setHubEntered] = useState(!initialShareActive);
  const handleEnterHub = useCallback(() => {
    setHubEntered(true);
    activateHubRuntime();
  }, []);

  return (
    <AppErrorBoundary scopeLabel="FM27 Command Hub Shell" headingLevel={1}>
      <App onEnterHub={handleEnterHub} />
      {hubEntered && <SpeedInsights />}
    </AppErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(<RootEntry />);

function scheduleDeferredClientTelemetry(): void {
  const startTelemetry = () => {
    void initClientTelemetry();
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

function activateHubRuntime(): void {
  if (hubRuntimeActivated) return;
  hubRuntimeActivated = true;
  installUsageSignalLifecycle();
  installUsageSignalTelemetryBridge();
  scheduleDeferredClientTelemetry();
}

if (!initialShareActive) {
  activateHubRuntime();
}
