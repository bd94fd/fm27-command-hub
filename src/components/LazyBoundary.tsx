/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense } from 'react';
import { AppErrorBoundary } from './AppErrorBoundary';

export type OverlaySheetSkeletonSize = 'compact' | 'md' | 'lg' | 'drawer' | 'palette';

const PULSE = 'animate-pulse motion-reduce:animate-none';

function CompactOverlayFallback({
  label,
  size = 'md',
  zIndexClass = 'z-50',
}: {
  label: string;
  size?: OverlaySheetSkeletonSize;
  zIndexClass?: string;
}) {
  const isDrawer = size === 'drawer';
  const isPalette = size === 'palette';

  const containerClass = isDrawer
    ? `fixed inset-0 ${zIndexClass} flex justify-end bg-black/75 backdrop-blur-sm`
    : isPalette
      ? `fixed inset-0 ${zIndexClass} flex items-end sm:items-start sm:pt-16 md:pt-20 justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4`
      : `fixed inset-0 ${zIndexClass} flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4`;

  const surfaceWidthClass = isDrawer
    ? 'w-full max-w-xl h-full rounded-none sm:rounded-l-2xl border-l'
    : size === 'compact'
      ? 'w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border-t sm:border'
      : size === 'lg'
        ? 'w-full sm:max-w-4xl rounded-t-2xl sm:rounded-2xl border-t sm:border'
        : 'w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl border-t sm:border';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Loading ${label}`}
      className={containerClass}
    >
      <span className="sr-only">Loading {label}...</span>
      <div
        className={`${surfaceWidthClass} border-slate-700/90 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] p-4 sm:p-5 space-y-3`}
      >
        <div className={`h-4 w-44 max-w-full rounded-md bg-slate-800 ${PULSE}`} />
        <div className={`h-3 w-64 max-w-full rounded-md bg-slate-800/70 ${PULSE}`} />
        <div className={`h-24 rounded-xl border border-slate-800 surface-recessed ${PULSE}`} />
      </div>
    </div>
  );
}

export function InlineLazyFallback({ label, tall = false }: { label: string; tall?: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Loading ${label}`}
      className="space-y-3 py-2"
    >
      <span className="sr-only">Loading {label}...</span>
      <div className={`h-4 w-40 rounded-md bg-slate-800 ${PULSE}`} />
      <div
        className={`${tall ? 'h-56' : 'h-24'} w-full rounded-xl border border-slate-800 surface-recessed ${PULSE}`}
      />
    </div>
  );
}

export interface LazyBoundaryProps {
  children: React.ReactNode;
  fallback: React.ReactNode;
  scopeLabel: string;
  mode?: 'inline' | 'overlay';
  headingLevel?: 1 | 2;
  onClose?: () => void;
  onResetTab?: () => void;
}

/**
 * Pairs a scoped AppErrorBoundary with a Suspense fallback
 * so lazy chunks never render a blank void or crash the outer app shell.
 */
export const LazyBoundary: React.FC<LazyBoundaryProps> = ({
  children,
  fallback,
  scopeLabel,
  mode = 'inline',
  headingLevel,
  onClose,
  onResetTab,
}) => (
  <AppErrorBoundary
    scopeLabel={scopeLabel}
    mode={mode}
    headingLevel={headingLevel}
    onClose={onClose}
    onResetTab={onResetTab}
  >
    <Suspense fallback={fallback}>{children}</Suspense>
  </AppErrorBoundary>
);

export interface OverlayBoundaryProps {
  children: React.ReactNode;
  scopeLabel: string;
  onClose: () => void;
  size?: OverlaySheetSkeletonSize;
  zIndexClass?: string;
  fallback?: React.ReactNode;
}

/**
 * Convenience LazyBoundary variant for floating modals, sheets, and drawers.
 * Renders a dismissible recovery dialog over a dimmed backdrop on error and
 * a compact generic overlay fallback while the lazy chunk loads.
 */
export const OverlayBoundary: React.FC<OverlayBoundaryProps> = ({
  children,
  scopeLabel,
  onClose,
  size = 'md',
  zIndexClass,
  fallback,
}) => (
  <LazyBoundary
    scopeLabel={scopeLabel}
    mode="overlay"
    onClose={onClose}
    fallback={
      fallback ?? (
        <CompactOverlayFallback label={scopeLabel} size={size} zIndexClass={zIndexClass} />
      )
    }
  >
    {children}
  </LazyBoundary>
);
