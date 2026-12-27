/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical semantic status badge primitive (R236).
 * Backed by STATUS_TONE_CLASSES in src/design/statusTokens.ts with locked
 * rounded-md geometry, 12px semantic typography, and full-opacity text.
 */

import React from 'react';
import {
  getStatusBadgeClass,
  getStatusInteractiveBadgeClass,
  type SemanticTone,
} from '../../design/statusTokens';

export type StatusBadgeSize = 'xs' | 'sm';

export interface StatusBadgeProps {
  tone: SemanticTone;
  children: React.ReactNode;
  size?: StatusBadgeSize;
  interactive?: boolean;
  /** Opt-in live region semantics (role="status", aria-live="polite", aria-atomic="true"). */
  live?: boolean;
  /** Allow badge label text to wrap on narrow or zoomed viewports (defaults to true). */
  wrap?: boolean;
  icon?: React.ReactNode;
  title?: string;
  ariaLabel?: string;
  className?: string;
  'data-testid'?: string;
}

const SIZE_CLASSES: Readonly<Record<StatusBadgeSize, string>> = {
  xs: 'px-1.5 py-0.5 type-meta font-bold',
  sm: 'px-2 py-0.5 text-xs font-semibold',
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone,
  children,
  size = 'xs',
  interactive = false,
  live = false,
  wrap = true,
  icon,
  title,
  ariaLabel,
  className = '',
  'data-testid': dataTestId,
}) => {
  const toneClass = interactive ? getStatusInteractiveBadgeClass(tone) : getStatusBadgeClass(tone);
  const wrapClass = wrap
    ? 'whitespace-normal break-words max-w-full text-left'
    : 'whitespace-nowrap';
  return (
    <span
      data-testid={dataTestId}
      title={title}
      aria-label={ariaLabel}
      role={live ? 'status' : undefined}
      aria-live={live ? 'polite' : undefined}
      aria-atomic={live ? 'true' : undefined}
      className={`inline-flex items-center gap-1 rounded-md border ${wrapClass} ${SIZE_CLASSES[size]} ${toneClass} ${className}`.trim()}
    >
      {icon ? (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
};
