/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared workspace view-shell primitive (R192).
 * Enforces a compact single-row header strip, an optional borderless toolbar
 * row, an elevated primary content canvas, and an optional recessed desktop
 * summary rail that collapses or stacks below 1024px without horizontal overflow.
 */

import React from 'react';

export interface WorkspaceViewShellProps {
  /** Single-row header strip: title, scope switcher, and MobileSubTabBar. */
  header: React.ReactNode;
  /** Optional classes applied to the header strip wrapper (e.g. "hidden desktop-shell:block"). */
  headerClassName?: string;
  /** Optional compact single-row toolbar placed directly above the primary canvas. */
  toolbar?: React.ReactNode;
  /** Primary elevated workspace content (table, pitch canvas, expiring contracts, etc.). */
  children: React.ReactNode;
  /** Optional desktop right-hand summary rail (recessed surface). */
  rail?: React.ReactNode;
  /** Accessible landmark label for the optional side summary rail. */
  railLabel?: string;
  /** Optional classes applied to the recessed side summary rail (e.g. "hidden lg:block"). */
  railClassName?: string;
  /** Optional wrapper classes for the outer shell. */
  className?: string;
  /** Optional classes applied to the elevated primary content surface. */
  contentClassName?: string;
  /** When true, omits the default elevated box wrapper around children (useful for full-bleed canvases). */
  bareContent?: boolean;
}

export interface WorkspaceHeaderRowProps {
  /** Left-side heading, badges, or scope controls. */
  leading: React.ReactNode;
  /** Right-side sub-tab bar and optional trailing actions. */
  trailing?: React.ReactNode;
  /** Optional extra classes on the outer header row container. */
  className?: string;
  /** Optional extra classes on the leading cluster wrapper. */
  leadingClassName?: string;
  /** Optional extra classes on the trailing cluster wrapper. */
  trailingClassName?: string;
}

export const WorkspaceHeaderRow: React.FC<WorkspaceHeaderRowProps> = ({
  leading,
  trailing,
  className = '',
  leadingClassName = '',
  trailingClassName = '',
}) => (
  <div
    className={`flex flex-col desktop-shell:flex-row desktop-shell:items-center desktop-shell:justify-between gap-2 min-w-0 ${className}`.trim()}
  >
    <div className={`flex flex-wrap items-center gap-2 min-w-0 ${leadingClassName}`.trim()}>
      {leading}
    </div>
    {trailing && (
      <div
        className={`flex flex-wrap items-center gap-2 min-w-0 desktop-shell:shrink-0 desktop-shell:justify-end ${trailingClassName}`.trim()}
      >
        {trailing}
      </div>
    )}
  </div>
);

export const WorkspaceViewShell: React.FC<WorkspaceViewShellProps> = ({
  header,
  headerClassName = '',
  toolbar,
  children,
  rail,
  railLabel = 'Workspace summary',
  railClassName = '',
  className = '',
  contentClassName = '',
  bareContent = false,
}) => {
  const hasRail = rail !== undefined && rail !== null && rail !== false;

  const primarySurface = bareContent ? (
    <div className={`min-w-0 ${contentClassName}`.trim()}>{children}</div>
  ) : (
    <div
      data-surface="elevated"
      className={`min-w-0 surface-elevated rounded-xl border ${contentClassName}`.trim()}
    >
      {children}
    </div>
  );

  return (
    <div
      data-view-shell="workspace"
      className={`space-y-2.5 sm:space-y-3 min-w-0 ${className}`.trim()}
    >
      <div
        data-surface="strip"
        className={`surface-strip pb-2 sm:pb-2.5 min-w-0 ${headerClassName}`.trim()}
      >
        {header}
      </div>

      {toolbar && (
        <div data-surface="strip" className="surface-strip pb-2 min-w-0">
          {toolbar}
        </div>
      )}

      {hasRail ? (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_312px] xl:grid-cols-[minmax(0,1fr)_336px] gap-3 items-start min-w-0">
          {primarySurface}
          <aside
            aria-label={railLabel}
            data-surface="recessed"
            className={`min-w-0 surface-recessed rounded-xl border p-3 sm:p-3.5 space-y-3 ${railClassName}`.trim()}
          >
            {rail}
          </aside>
        </div>
      ) : (
        primarySurface
      )}
    </div>
  );
};
