/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact borderless / hairline-divided metric strip (R192).
 * Replaces ad-hoc 4-card nested KPI boxes with a single scan-friendly row or
 * recessed rail list without box-in-box borders.
 */

import React from 'react';

export interface InlineMetricItem {
  readonly id: string;
  readonly label: React.ReactNode;
  readonly value: React.ReactNode;
  readonly sublabel?: React.ReactNode;
  readonly className?: string;
  readonly valueClassName?: string;
  readonly sublabelClassName?: string;
  readonly valueTitle?: string;
  readonly sublabelTitle?: string;
}

export interface InlineMetricStripProps {
  items: readonly InlineMetricItem[];
  layout?: 'horizontal' | 'stacked';
  size?: 'summary' | 'compact';
  ariaLabel?: string;
  className?: string;
  gridClassName?: string;
}

const VALUE_SIZE_CLASSES: Record<'summary' | 'compact', string> = {
  summary: 'type-kpi-value',
  compact: 'font-mono text-sm sm:text-base font-bold tabular-nums leading-tight',
};

function hasSublabel(sublabel: React.ReactNode): boolean {
  return (
    sublabel !== undefined && sublabel !== null && typeof sublabel !== 'boolean' && sublabel !== ''
  );
}

function resolveAutoTitle(content: React.ReactNode, override?: string): string | undefined {
  if (override !== undefined) return override;
  if (typeof content === 'string') return content.length > 0 ? content : undefined;
  if (typeof content === 'number') return String(content);
  return undefined;
}

export const InlineMetricStrip: React.FC<InlineMetricStripProps> = ({
  items,
  layout = 'horizontal',
  size = 'compact',
  ariaLabel,
  className = '',
  gridClassName = 'grid-cols-2 sm:grid-cols-4',
}) => {
  if (items.length === 0) return null;

  const valueScaleClass = VALUE_SIZE_CLASSES[size];

  if (layout === 'stacked') {
    return (
      <dl
        aria-label={ariaLabel}
        className={`divide-y divide-slate-200/80 dark:divide-slate-800/80 ${className}`.trim()}
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={`py-2 first:pt-0 last:pb-0 min-w-0 ${item.className ?? ''}`.trim()}
          >
            <dt className="type-label text-slate-500 dark:text-slate-400">{item.label}</dt>
            <dd
              title={resolveAutoTitle(item.value, item.valueTitle)}
              className={`mt-0.5 ${valueScaleClass} break-words ${
                item.valueClassName ?? 'text-slate-900 dark:text-white'
              }`}
            >
              {item.value}
            </dd>
            {hasSublabel(item.sublabel) && (
              <dd
                title={resolveAutoTitle(item.sublabel, item.sublabelTitle)}
                className={`mt-0.5 type-meta leading-snug break-words ${
                  item.sublabelClassName ?? 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.sublabel}
              </dd>
            )}
          </div>
        ))}
      </dl>
    );
  }

  return (
    <dl
      aria-label={ariaLabel}
      className={`grid ${gridClassName} gap-x-4 gap-y-2 py-1.5 border-y border-slate-200/80 dark:border-slate-800/80 ${className}`.trim()}
    >
      {items.map((item) => (
        <div key={item.id} className={`min-w-0 ${item.className ?? ''}`.trim()}>
          <dt
            title={resolveAutoTitle(item.label)}
            className="type-label text-slate-500 dark:text-slate-400 break-words"
          >
            {item.label}
          </dt>
          <dd
            title={resolveAutoTitle(item.value, item.valueTitle)}
            className={`mt-0.5 ${valueScaleClass} break-words ${
              item.valueClassName ?? 'text-slate-900 dark:text-white'
            }`}
          >
            {item.value}
          </dd>
          {hasSublabel(item.sublabel) && (
            <dd
              title={resolveAutoTitle(item.sublabel, item.sublabelTitle)}
              className={`mt-0.5 type-meta leading-snug break-words ${
                item.sublabelClassName ?? 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {item.sublabel}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
};
