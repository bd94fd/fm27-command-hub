/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Component,
  type ContextType,
  type ErrorInfo,
  Fragment,
  type ReactNode,
  Suspense,
  useId,
  useRef,
} from 'react';
import {
  getActivePersistenceResetControls,
  PersistenceResetControlContext,
} from '../context/PersistenceResetControlContext';
import { useModalDialog } from '../hooks/useModalDialog';
import { isDemoSessionStorageActive } from '../utils/demoSessionScope';
import type { ErrorReport } from '../utils/errorReport';
import { trapTabKey } from '../utils/focusTrap';
import { createRetryableLazy } from '../utils/lazyModuleCache';

const noop = () => {};

const defaultLoadErrorFallback = () => import('./AppErrorBoundaryFallback');
const LazyAppErrorBoundaryFallback = createRetryableLazy(
  defaultLoadErrorFallback,
  'AppErrorBoundary:AppErrorBoundaryFallback',
);

export interface AppErrorBoundaryProps {
  children: ReactNode;
  scopeLabel?: string;
  mode?: 'inline' | 'overlay';
  headingLevel?: 1 | 2;
  onClose?: () => void;
  onResetTab?: () => void;
  onPauseAutosave?: () => void;
  onCancelPendingRestore?: () => void;
  /** Optional test hook to simulate offline failure when loading the lazy recovery chunk. */
  fallbackComponent?: React.ComponentType<
    import('./AppErrorBoundaryFallback').AppErrorBoundaryFallbackProps
  >;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  lastReport: ErrorReport | null;
  isDemoMode: boolean;
  retryCount: number;
}

const IDLE_ERROR_STATE: Omit<AppErrorBoundaryState, 'retryCount'> = {
  hasError: false,
  errorMessage: '',
  lastReport: null,
  isDemoMode: false,
};

function MinimalErrorFallback({
  label,
  mode,
  headingLevel,
  errorMessage,
  offlineFallback,
  onRetry,
  onClose,
}: {
  label: string;
  mode: 'inline' | 'overlay';
  headingLevel: 1 | 2;
  errorMessage: string;
  offlineFallback?: boolean;
  onRetry: () => void;
  onClose?: () => void;
}) {
  const titleId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  useModalDialog({
    isOpen: mode === 'overlay',
    onClose: onClose ?? noop,
    surfaceRef,
    rootRef,
    disableEscape: !onClose,
  });

  const HeadingTag = headingLevel === 1 ? 'h1' : 'h2';
  const titleText =
    mode === 'overlay'
      ? `${label} could not load`
      : `${label} encountered an unexpected data issue`;

  const card = (
    <div
      role={mode === 'overlay' ? undefined : 'alert'}
      className="rounded-2xl border border-rose-500/40 bg-slate-900/95 p-5 sm:p-6 text-slate-100 shadow-xl space-y-3 max-w-xl mx-auto my-6 w-full"
    >
      <HeadingTag id={titleId} className="text-base font-bold text-white tracking-tight">
        {titleText}
      </HeadingTag>
      <p className="text-xs text-slate-300 leading-relaxed">
        Your original <code className="font-mono text-emerald-300">.fm</code> save file on disk is
        untouched.
        {offlineFallback
          ? ' Recovery tools could not load while offline; reload the view or refresh the page.'
          : ' Loading recovery controls…'}
      </p>
      {offlineFallback && errorMessage && (
        <div className="rounded-xl border border-slate-800 surface-recessed px-3 py-2 font-mono text-xs text-rose-300 break-words">
          {errorMessage}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={onRetry}
          className="min-h-[44px] inline-flex items-center rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 px-3.5 py-2 text-xs font-semibold text-emerald-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          Reload View
        </button>
        {offlineFallback && (
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') window.location.reload();
            }}
            className="min-h-[44px] inline-flex items-center rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Reload Page
          </button>
        )}
        {mode === 'overlay' && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="ml-auto min-h-[44px] px-3.5 py-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/70 text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Close Overlay
          </button>
        )}
      </div>
    </div>
  );

  if (mode === 'overlay') {
    return (
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
        onClick={() => onClose?.()}
      >
        <div
          ref={surfaceRef}
          tabIndex={-1}
          className="w-full max-w-lg focus:outline-none"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => trapTabKey(e, surfaceRef.current, document.activeElement)}
        >
          {card}
        </div>
      </div>
    );
  }

  return card;
}

class FallbackChunkErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  public override state = { failed: false };

  public static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  public override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  public static override contextType = PersistenceResetControlContext;
  declare public context: ContextType<typeof PersistenceResetControlContext>;

  public override state: AppErrorBoundaryState = {
    ...IDLE_ERROR_STATE,
    retryCount: 0,
  };

  public static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      ...IDLE_ERROR_STATE,
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error occurred.',
      isDemoMode: isDemoSessionStorageActive(),
    };
  }

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const scopeLabel = this.props.scopeLabel;
    const mode = this.props.mode;
    console.error(`[FM27 ErrorBoundary${scopeLabel ? ` - ${scopeLabel}` : ''}]`, error, errorInfo);
    void defaultLoadErrorFallback()
      .then(({ reportBoundaryCrash }) => {
        const report = reportBoundaryCrash(error, errorInfo, { scopeLabel, mode });
        this.setState({ lastReport: report });
      })
      .catch(() => {
        // Offline chunk load failure must never break error boundary recovery.
      });
  }

  private handleRetry = (): void => {
    this.setState((prev) => ({
      ...IDLE_ERROR_STATE,
      retryCount: prev.retryCount + 1,
    }));
    this.props.onResetTab?.();
  };

  private handleClose = (): void => {
    this.setState(IDLE_ERROR_STATE);
    this.props.onClose?.();
  };

  private handleResetComplete = (): void => {
    this.setState(IDLE_ERROR_STATE);
  };

  private handlePauseAutosave = (): void => {
    const callback =
      this.props.onPauseAutosave ??
      this.context?.pauseAutosave ??
      getActivePersistenceResetControls()?.pauseAutosave;
    callback?.();
  };

  private handleCancelPendingRestore = (): void => {
    const callback =
      this.props.onCancelPendingRestore ??
      this.context?.cancelPendingRestore ??
      getActivePersistenceResetControls()?.cancelPendingRestore;
    callback?.();
  };

  public override render(): ReactNode {
    if (!this.state.hasError) {
      return <Fragment key={this.state.retryCount}>{this.props.children}</Fragment>;
    }

    const label = this.props.scopeLabel || 'Command Hub Workspace';
    const mode = this.props.mode || 'inline';
    const headingLevel = this.props.headingLevel ?? 2;
    const onClose = this.props.onClose ? this.handleClose : undefined;
    const FallbackView = this.props.fallbackComponent ?? LazyAppErrorBoundaryFallback;

    const offlineInlineFallback = (
      <MinimalErrorFallback
        label={label}
        mode={mode}
        headingLevel={headingLevel}
        errorMessage={this.state.errorMessage}
        offlineFallback
        onRetry={this.handleRetry}
        onClose={onClose}
      />
    );

    return (
      <FallbackChunkErrorBoundary fallback={offlineInlineFallback}>
        <Suspense
          fallback={
            <MinimalErrorFallback
              label={label}
              mode={mode}
              headingLevel={headingLevel}
              errorMessage={this.state.errorMessage}
              onRetry={this.handleRetry}
              onClose={onClose}
            />
          }
        >
          <FallbackView
            label={label}
            mode={mode}
            headingLevel={headingLevel}
            errorMessage={this.state.errorMessage}
            lastReport={this.state.lastReport}
            isDemoMode={this.state.isDemoMode}
            onRetry={this.handleRetry}
            onClose={onClose}
            onPauseAutosave={this.handlePauseAutosave}
            onCancelPendingRestore={this.handleCancelPendingRestore}
            onResetComplete={this.handleResetComplete}
          />
        </Suspense>
      </FallbackChunkErrorBoundary>
    );
  }
}
