/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useEffect, useState } from 'react';
import { useShareSummary } from './hooks/useShareSummary';
import { LazyBoundary } from './components/LazyBoundary';
import { createLazyModuleLoader, createRetryableLazy } from './utils/lazyModuleCache';

const SharedReportView = createRetryableLazy(
  () => import('./components/SharedReportView').then((m) => ({ default: m.SharedReportView })),
  'App:SharedReportView',
);

const COMMAND_HUB_APP_LOADER_KEY = 'App:CommandHubApp';
const defaultLoadCommandHubApp = () => import('./CommandHubApp');
let commandHubLoader = createLazyModuleLoader(defaultLoadCommandHubApp, COMMAND_HUB_APP_LOADER_KEY);

export function preloadCommandHubApp(): Promise<typeof import('./CommandHubApp')> {
  return commandHubLoader.load();
}

export function setCommandHubAppLoaderForTests(
  loader?: () => Promise<typeof import('./CommandHubApp')>,
): void {
  commandHubLoader = createLazyModuleLoader(
    loader ?? defaultLoadCommandHubApp,
    COMMAND_HUB_APP_LOADER_KEY,
  );
}

function createLazyCommandHubApp() {
  const CommandHubApp = lazy(() => preloadCommandHubApp());
  return CommandHubApp;
}

export interface AppProps {
  onEnterHub?: () => void;
}

function HubBootFallback() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="Loading FM27 Command Hub"
      className="min-h-[100dvh] bg-slate-950 text-slate-100 flex items-center justify-center px-4 py-8"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900/70 p-6 space-y-3">
        <div className="h-4 w-44 rounded-md bg-slate-800 animate-pulse motion-reduce:animate-none" />
        <div className="h-3 w-64 max-w-full rounded-md bg-slate-800/70 animate-pulse motion-reduce:animate-none" />
        <span className="sr-only">Loading FM27 Command Hub...</span>
      </div>
    </main>
  );
}

export default function App({ onEnterHub }: AppProps = {}) {
  const {
    shareToken,
    shareEntryIntent,
    openOwnHub,
    trySampleClubFromShare,
    consumeShareEntryIntent,
  } = useShareSummary();
  const [hubRuntimeReady, setHubRuntimeReady] = useState(!shareToken);
  const [CommandHubApp] = useState(createLazyCommandHubApp);

  useEffect(() => {
    if (!shareToken) {
      void preloadCommandHubApp().catch(() => {});
      onEnterHub?.();
      setHubRuntimeReady(true);
    }
  }, [onEnterHub, shareToken]);

  if (shareToken) {
    return (
      <LazyBoundary
        scopeLabel="Shared Report"
        onClose={openOwnHub}
        fallback={
          <main className="min-h-[100dvh] bg-slate-950 text-slate-100 flex items-center justify-center px-4 py-8">
            <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
              Loading shared report…
            </div>
          </main>
        }
      >
        <SharedReportView
          rawToken={shareToken}
          onOpenOwnHub={openOwnHub}
          onTrySampleClub={trySampleClubFromShare}
        />
      </LazyBoundary>
    );
  }

  return (
    <Suspense fallback={<HubBootFallback />}>
      <CommandHubApp
        shareEntryIntent={hubRuntimeReady ? shareEntryIntent : null}
        onConsumeShareEntryIntent={consumeShareEntryIntent}
      />
    </Suspense>
  );
}
