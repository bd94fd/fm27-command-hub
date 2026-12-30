/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { ScrollableTableRegion } from './ScrollableTableRegion';

export interface DataTableColumn<T> {
  id: string;
  header: React.ReactNode;
  align?: 'left' | 'right';
  /** Defaults to true when align === 'right'. Applies font-mono tabular-nums text-right. */
  numeric?: boolean;
  /** Marks this column as the semantic row header (<th scope="row">) for WCAG 2.2 SC 1.3.1. */
  rowHeader?: boolean;
  /** Pins this column to the left edge during horizontal scroll (corner cell gets z-30). */
  stickyLeft?: boolean;
  /** Optional breakpoint at which left-pinning activates (defaults to 'always'). */
  stickyLeftBreakpoint?: 'always' | 'sm';
  /** Optional Tailwind left-offset class when multiple columns are sticky-left (defaults to 'left-0'). */
  stickyLeftClassName?: string;
  headerTitle?: string;
  ariaSort?: 'ascending' | 'descending' | 'none';
  headerClassName?: string;
  cellClassName?: string | ((row: T, index: number) => string);
  render: (row: T, index: number) => React.ReactNode;
}

export interface DataTableProps<T> {
  label: string;
  caption?: string;
  columns: ReadonlyArray<DataTableColumn<T>>;
  rows: ReadonlyArray<T>;
  getRowKey: (row: T, index: number) => React.Key;
  onRowClick?: (row: T, index: number) => void;
  onRowKeyDown?: (event: React.KeyboardEvent<HTMLTableRowElement>, row: T, index: number) => void;
  rowClassName?: string | ((row: T, index: number) => string);
  getRowRef?: (row: T, index: number) => React.Ref<HTMLTableRowElement> | undefined;
  rowTabIndex?: number;
  rowAriaHasPopup?: React.AriaAttributes['aria-haspopup'];
  rowAriaCurrent?:
    | React.AriaAttributes['aria-current']
    | ((row: T, index: number) => React.AriaAttributes['aria-current'] | undefined);
  containerClassName?: string;
  tableClassName?: string;
  theadClassName?: string;
  tbodyClassName?: string;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  onScroll?: React.UIEventHandler<HTMLDivElement>;
  /** Set true when already wrapped in a custom scroll region (e.g. SquadDataTable). */
  bare?: boolean;
  dense?: boolean;
}

export function DataTable<T>({
  label,
  caption,
  columns,
  rows,
  getRowKey,
  onRowClick,
  onRowKeyDown,
  rowClassName,
  getRowRef,
  rowTabIndex,
  rowAriaHasPopup,
  rowAriaCurrent,
  containerClassName = 'overflow-x-auto overflow-y-auto max-h-[70vh]',
  tableClassName = 'w-full text-left text-xs border-collapse',
  theadClassName = 'sticky top-0 z-20 bg-slate-900/95 backdrop-blur-xs type-label text-slate-400 border-b border-slate-800',
  tbodyClassName = 'divide-y divide-slate-800/80',
  scrollContainerRef,
  onScroll,
  bare = false,
  dense = false,
}: DataTableProps<T>) {
  const padClass = dense ? 'px-2 py-1.5' : 'px-3 py-2';
  const headPadClass = dense ? 'px-2 py-2' : 'px-3 py-2';
  const theadRef = useRef<HTMLTableSectionElement | null>(null);
  const [measuredTheadHeight, setMeasuredTheadHeight] = useState<number>(0);

  useEffect(() => {
    const theadEl = theadRef.current;
    if (!theadEl) return;
    const measureHeight = () => {
      const nextHeight = Math.ceil(theadEl.getBoundingClientRect().height);
      if (nextHeight > 0) {
        setMeasuredTheadHeight((prev) => (prev === nextHeight ? prev : nextHeight));
      }
    };
    measureHeight();
    if (typeof ResizeObserver === 'undefined') return;
    let frameId: number | null = null;
    const scheduleMeasure = () => {
      if (frameId !== null) return;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        frameId = window.requestAnimationFrame(() => {
          frameId = null;
          measureHeight();
        });
        return;
      }
      measureHeight();
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(theadEl);
    return () => {
      if (
        frameId !== null &&
        typeof window !== 'undefined' &&
        typeof window.cancelAnimationFrame === 'function'
      ) {
        window.cancelAnimationFrame(frameId);
        frameId = null;
      }
      observer.disconnect();
    };
  }, [columns.length, dense]);

  const hasScrollPaddingTop = /\bscroll-pt-/.test(containerClassName);
  const resolvedContainerClassName = hasScrollPaddingTop
    ? containerClassName
    : `${containerClassName} ${dense ? 'scroll-pt-10' : 'scroll-pt-12'}`.trim();
  const scrollPaddingStyle: React.CSSProperties | undefined =
    measuredTheadHeight > 0 ? { scrollPaddingTop: `${measuredTheadHeight + 4}px` } : undefined;

  const resolvedCaption = (caption ?? label).trim();

  const tableEl = (
    <table className={tableClassName}>
      {resolvedCaption && <caption className="sr-only">{resolvedCaption}</caption>}
      <thead ref={theadRef} className={theadClassName}>
        <tr>
          {columns.map((col) => {
            const isRight = col.align === 'right';
            const stickyCls = col.stickyLeft
              ? col.stickyLeftBreakpoint === 'sm'
                ? `sticky top-0 ${col.stickyLeftClassName ?? 'sm:left-0'} z-20 sm:z-30 bg-slate-900/95`
                : col.stickyLeftClassName
                  ? `sticky top-0 ${col.stickyLeftClassName} z-30 bg-slate-900/95`
                  : 'sticky top-0 left-0 z-30 bg-slate-900/95'
              : 'sticky top-0 z-20 bg-slate-900/95';
            return (
              <th
                key={col.id}
                scope="col"
                title={col.headerTitle}
                aria-sort={col.ariaSort}
                className={`${headPadClass} font-semibold whitespace-nowrap ${
                  isRight ? 'text-right' : 'text-left'
                } ${stickyCls} ${col.headerClassName ?? ''}`.trim()}
              >
                {col.header}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody className={tbodyClassName}>
        {rows.map((row, rowIndex) => {
          const resolvedRowCls =
            typeof rowClassName === 'function' ? rowClassName(row, rowIndex) : (rowClassName ?? '');
          const resolvedRowAriaCurrent =
            typeof rowAriaCurrent === 'function' ? rowAriaCurrent(row, rowIndex) : rowAriaCurrent;
          return (
            <tr
              key={getRowKey(row, rowIndex)}
              ref={getRowRef ? getRowRef(row, rowIndex) : undefined}
              tabIndex={rowTabIndex}
              aria-haspopup={rowAriaHasPopup}
              aria-current={resolvedRowAriaCurrent}
              onClick={onRowClick ? () => onRowClick(row, rowIndex) : undefined}
              onKeyDown={onRowKeyDown ? (e) => onRowKeyDown(e, row, rowIndex) : undefined}
              className={resolvedRowCls || undefined}
            >
              {columns.map((col) => {
                const isRight = col.align === 'right';
                const isNumeric = col.numeric ?? isRight;
                const resolvedCellCls =
                  typeof col.cellClassName === 'function'
                    ? col.cellClassName(row, rowIndex)
                    : (col.cellClassName ?? '');
                const stickyCellCls = col.stickyLeft
                  ? `${
                      col.stickyLeftBreakpoint === 'sm'
                        ? `sm:sticky ${col.stickyLeftClassName ?? 'sm:left-0'} sm:z-10`
                        : `sticky ${col.stickyLeftClassName ?? 'left-0'} z-10`
                    }${resolvedCellCls.includes('bg-') ? '' : ' bg-slate-900'}`
                  : '';
                const cellCls = `${padClass} ${isRight ? 'text-right' : 'text-left'} ${
                  col.rowHeader ? 'font-normal' : ''
                } ${isNumeric ? 'font-mono tabular-nums' : ''} ${stickyCellCls} ${resolvedCellCls}`.trim();
                if (col.rowHeader) {
                  return (
                    <th key={col.id} scope="row" className={cellCls}>
                      {col.render(row, rowIndex)}
                    </th>
                  );
                }
                return (
                  <td key={col.id} className={cellCls}>
                    {col.render(row, rowIndex)}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  if (bare) {
    return (
      <div
        ref={scrollContainerRef}
        onScroll={onScroll}
        className={resolvedContainerClassName}
        style={scrollPaddingStyle}
      >
        {tableEl}
      </div>
    );
  }

  return (
    <ScrollableTableRegion
      label={label}
      className={resolvedContainerClassName}
      style={scrollPaddingStyle}
    >
      {tableEl}
    </ScrollableTableRegion>
  );
}
