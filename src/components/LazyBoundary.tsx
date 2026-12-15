/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense } from 'react';
import { AppErrorBoundary } from './AppErrorBoundary';
import {
  OverlaySheetSkeleton,
  type OverlaySheetSkeletonSize,
} from './WorkspaceSkeletons';

export interface LazyBoundaryProps {
  children: React.ReactNode;
  fallback: React.ReactNode;
  scopeLabel: string;
  mode?: 'inline' | 'overlay';
  onClose?: () => void;
  onResetTab?: () => void;
}

/**
 * Pairs a scoped AppErrorBoundary with a geometry-matched Suspense fallback
 * so lazy chunks never render a blank void or crash the outer app shell.
 */
export const LazyBoundary: React.FC<LazyBoundaryProps> = ({
  children,
  fallback,
  scopeLabel,
  mode = 'inline',
  onClose,
  onResetTab,
}) => (
  <AppErrorBoundary
    scopeLabel={scopeLabel}
    mode={mode}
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
  fallback?: React.ReactNode;
}

/**
 * Convenience LazyBoundary variant for floating modals, sheets, and drawers.
 * Renders a dismissible recovery dialog over a dimmed backdrop on error and
 * an OverlaySheetSkeleton while the lazy chunk loads.
 */
export const OverlayBoundary: React.FC<OverlayBoundaryProps> = ({
  children,
  scopeLabel,
  onClose,
  size = 'md',
  fallback,
}) => (
  <LazyBoundary
    scopeLabel={scopeLabel}
    mode="overlay"
    onClose={onClose}
    fallback={fallback ?? <OverlaySheetSkeleton label={scopeLabel} size={size} />}
  >
    {children}
  </LazyBoundary>
);
