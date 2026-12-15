import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import {installGlobalErrorReporting} from './utils/errorReport.ts';
import {initClientTelemetry} from './utils/telemetry.ts';
import {installUsageSignalLifecycle} from './utils/usageSignals.ts';
import './index.css';

installGlobalErrorReporting();
installUsageSignalLifecycle();
void initClientTelemetry();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary scopeLabel="FM27 Command Hub Shell">
    <App />
    <Analytics />
    <SpeedInsights />
  </AppErrorBoundary>
);
