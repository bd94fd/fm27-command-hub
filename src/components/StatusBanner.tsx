/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export type StatusBannerSeverity = 'error' | 'warning' | 'status' | 'success';

export interface StatusBannerLiveProps {
  role: 'alert' | 'status';
  'aria-live': 'assertive' | 'polite';
  'aria-atomic': 'true';
}

/**
 * Maps banner severity to explicit WCAG 2.2 SC 4.1.3 live region attributes:
 * - error / warning -> role="alert", aria-live="assertive", aria-atomic="true" (ARIA19)
 * - status / success -> role="status", aria-live="polite", aria-atomic="true" (ARIA22)
 */
export function getStatusBannerLiveProps(severity: StatusBannerSeverity): StatusBannerLiveProps {
  if (severity === 'error' || severity === 'warning') {
    return {
      role: 'alert',
      'aria-live': 'assertive',
      'aria-atomic': 'true',
    };
  }
  return {
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  };
}

export interface StatusBannerProps {
  /** Optional DOM id forwarded to the live-region element for aria-describedby association. */
  id?: string;
  /** Determines ARIA live region semantics (assertive alert vs polite status). */
  severity: StatusBannerSeverity;
  /** Primary status or error message text/content. */
  message?: React.ReactNode;
  /** Optional body content (used when message is not passed). */
  children?: React.ReactNode;
  /** Optional decorative leading icon (automatically marked aria-hidden="true"). */
  icon?: React.ReactNode;
  /**
   * Optional trailing action controls (e.g. Retry, Re-decode, Dismiss).
   * Rendered outside the live region body so button labels do not bloat
   * aria-atomic="true" screen reader announcements.
   */
  actions?: React.ReactNode;
  /**
   * When true, keeps the live region container mounted in the DOM even when
   * empty so transient auto-dismissing messages (e.g. 4000ms notices) announce
   * reliably across VoiceOver, NVDA, and JAWS.
   */
  persistent?: boolean;
  /** Outer wrapper class names (preserves existing layout, theme contrast, and spacing). */
  className?: string;
  /** Class names for the live-region message body container when actions are present. */
  bodyClassName?: string;
  /** Class names for the trailing actions container. */
  actionsClassName?: string;
  /** Semantic container element when rendering without trailing actions (defaults to "div"). */
  as?: 'div' | 'p';
}

/**
 * Shared dynamic status and error banner primitive enforcing WCAG 2.2 SC 4.1.3
 * live region contracts without ever moving keyboard focus.
 */
export const StatusBanner: React.FC<StatusBannerProps> = ({
  id,
  severity,
  message,
  children,
  icon,
  actions,
  persistent = false,
  className = '',
  bodyClassName = 'flex items-center gap-2 min-w-0 flex-1',
  actionsClassName = 'flex items-center gap-1.5 shrink-0',
  as = 'div',
}) => {
  const content = message ?? children;
  const hasContent =
    content !== null &&
    content !== undefined &&
    content !== false &&
    (typeof content !== 'string' || content.trim().length > 0);

  const liveProps = getStatusBannerLiveProps(severity);

  const renderedIcon = icon ? (
    <span aria-hidden="true" className="shrink-0 inline-flex items-center">
      {icon}
    </span>
  ) : null;

  if (persistent) {
    if (actions) {
      return (
        <div className={hasContent ? className || undefined : undefined}>
          <div id={id} {...liveProps} className={hasContent ? bodyClassName : undefined}>
            {hasContent ? (
              <>
                {renderedIcon}
                {content}
              </>
            ) : null}
          </div>
          {hasContent && <div className={actionsClassName}>{actions}</div>}
        </div>
      );
    }

    const Tag = as;
    return (
      <Tag id={id} {...liveProps} className={hasContent ? className || undefined : undefined}>
        {hasContent ? (
          <>
            {renderedIcon}
            {content}
          </>
        ) : null}
      </Tag>
    );
  }

  if (!hasContent) return null;

  if (actions) {
    return (
      <div className={className || undefined}>
        <div id={id} {...liveProps} className={bodyClassName}>
          {renderedIcon}
          {content}
        </div>
        <div className={actionsClassName}>{actions}</div>
      </div>
    );
  }

  const Tag = as;
  return (
    <Tag id={id} {...liveProps} className={className || undefined}>
      {renderedIcon}
      {content}
    </Tag>
  );
};
