import { SpeedInsights } from '@vercel/speed-insights/react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import { installGlobalErrorReporting } from './utils/errorReport.ts';
import { initClientTelemetry } from './utils/telemetry.ts';
import { installUsageSignalLifecycle } from './utils/usageSignals.ts';
import './index.css';

installGlobalErrorReporting();
installUsageSignalLifecycle();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary scopeLabel="FM27 Command Hub Shell">
    <App />
    <SpeedInsights />
  </AppErrorBoundary>,
);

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

scheduleDeferredClientTelemetry();
