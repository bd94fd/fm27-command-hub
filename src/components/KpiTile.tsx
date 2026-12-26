/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export type KpiTileSize = 'primary' | 'compact';

export interface KpiStripProps {
  columns?: 2 | 3 | 4;
  className?: string;
  children: React.ReactNode;
}

const STRIP_COLS: Record<2 | 3 | 4, string> = {
  2: 'grid-cols-1 @[15em]:grid-cols-2',
  3: 'grid-cols-1 @[15em]:grid-cols-2 @[36em]:grid-cols-3',
  4: 'grid-cols-1 @[15em]:grid-cols-2 @[48em]:grid-cols-4',
};

export const KpiStrip: React.FC<KpiStripProps> = ({ columns = 4, className = '', children }) => (
  <div className="@container">
    <div className={`grid ${STRIP_COLS[columns]} gap-2 sm:gap-2.5 ${className}`.trim()}>
      {children}
    </div>
  </div>
);

export interface KpiTileProps {
  label: React.ReactNode;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  size?: KpiTileSize;
  valueTitle?: string;
  valueClassName?: string;
  sublabelClassName?: string;
  className?: string;
}

const VALUE_SCALE: Record<KpiTileSize, string> = {
  primary: 'text-base sm:text-xl',
  compact: 'text-sm sm:text-base',
};

export const KpiTile: React.FC<KpiTileProps> = ({
  label,
  value,
  sublabel,
  icon,
  badge,
  size = 'primary',
  valueTitle,
  valueClassName = 'text-slate-900 dark:text-white',
  sublabelClassName = 'text-slate-500 dark:text-slate-400',
  className = '',
}) => (
  <div
    className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5 sm:p-3.5 min-w-0 flex flex-col justify-between ${className}`.trim()}
  >
    <div className="flex items-center justify-between gap-1.5 min-w-0">
      <div className="flex items-center gap-1.5 min-w-0 flex-1 type-label text-slate-500 dark:text-slate-400 leading-tight">
        {icon && <span className="shrink-0">{icon}</span>}
        <span
          className="whitespace-normal break-words sm:truncate"
          title={typeof label === 'string' ? label : undefined}
        >
          {label}
        </span>
      </div>
      {badge && <div className="shrink-0 flex items-center">{badge}</div>}
    </div>
    <div
      title={valueTitle}
      className={`mt-1 font-mono tabular-nums font-bold leading-tight break-words ${VALUE_SCALE[size]} ${valueClassName}`.trim()}
    >
      {value}
    </div>
    {sublabel !== undefined && sublabel !== null && (
      <div className={`mt-1 type-meta leading-snug break-words ${sublabelClassName}`.trim()}>
        {sublabel}
      </div>
    )}
  </div>
);
