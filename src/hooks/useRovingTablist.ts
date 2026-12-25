/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useId, useRef } from 'react';
import type React from 'react';

export type TablistActivationMode = 'automatic' | 'manual';

export interface TabElementIds {
  tabId: string;
  panelId: string;
}

export interface TabPanelAriaProps {
  role: 'tabpanel';
  id: string;
  'aria-labelledby': string;
}

export interface TablistAriaProps {
  role: 'tablist';
  'aria-label': string;
}

export interface TabButtonAriaProps {
  ref: (element: HTMLButtonElement | null) => void;
  id: string;
  type: 'button';
  role: 'tab';
  'aria-selected': boolean;
  'aria-controls': string;
  tabIndex: 0 | -1;
  onClick: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
}

export interface UseRovingTablistOptions<T extends string = string> {
  items: readonly T[];
  activeId: T;
  onChange: (id: T) => void;
  ariaLabel: string;
  /** Optional deterministic prefix so split parent-child components share matching tab/panel IDs. */
  idPrefix?: string;
  /**
   * 'automatic' (default): ArrowLeft/ArrowRight/Home/End move focus and activate the tab.
   * 'manual': Arrow keys move focus only; Enter or Space activates the focused tab.
   */
  activationMode?: TablistActivationMode;
}

export interface UseRovingTablistResult<T extends string = string> {
  idPrefix: string;
  getTablistProps: () => TablistAriaProps;
  getTabProps: (id: T, index: number) => TabButtonAriaProps;
  getPanelProps: (id: T) => TabPanelAriaProps;
  focusTab: (id: T) => boolean;
}

interface FocusableTabElement {
  focus: () => void;
}

interface TabKeyDownEventLike {
  key: string;
  preventDefault: () => void;
}

/** Normalises an ID segment so generated tab/panel IDs are valid HTML and CSS identifiers. */
export function sanitizeTabIdSegment(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'item';
}

/** Builds deterministic tab and panel IDs from a shared prefix and tab item ID. */
export function buildTabElementIds(prefix: string, id: string): TabElementIds {
  const safePrefix = sanitizeTabIdSegment(prefix);
  const safeId = sanitizeTabIdSegment(id);
  return {
    tabId: `${safePrefix}-tab-${safeId}`,
    panelId: `${safePrefix}-panel-${safeId}`,
  };
}

/**
 * Pure helper for split parent-child tablists: computes `role="tabpanel"`, `id`,
 * and `aria-labelledby` matching a child tablist that received the same `idPrefix`.
 */
export function getTabPanelProps(prefix: string, id: string): TabPanelAriaProps {
  const { tabId, panelId } = buildTabElementIds(prefix, id);
  return {
    role: 'tabpanel',
    id: panelId,
    'aria-labelledby': tabId,
  };
}

/** Resolves the next focused tab index with circular wrapping for horizontal tablists. */
export function resolveRovingTabIndex(
  currentIndex: number,
  key: string,
  count: number,
): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowRight') return (currentIndex + 1) % count;
  if (key === 'ArrowLeft') return (currentIndex - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export interface RovingTablistControllerOptions<T extends string = string> {
  items: readonly T[];
  activeId: T;
  ariaLabel: string;
  idPrefix: string;
  activationMode: TablistActivationMode;
  onChange: (id: T) => void;
  tabRefs: Array<FocusableTabElement | null>;
}

/**
 * Pure controller backing `useRovingTablist`, separated so keyboard navigation,
 * roving tabIndex, and ID generation are directly unit-testable in Node.
 */
export function createRovingTablistController<T extends string = string>({
  items,
  activeId,
  ariaLabel,
  idPrefix,
  activationMode,
  onChange,
  tabRefs,
}: RovingTablistControllerOptions<T>): UseRovingTablistResult<T> {
  const hasActiveMatch = items.includes(activeId);

  const getTablistProps = (): TablistAriaProps => ({
    role: 'tablist',
    'aria-label': ariaLabel,
  });

  const handleKeyDown = (id: T, index: number, event: TabKeyDownEventLike): void => {
    if (activationMode === 'manual' && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      if (id !== activeId) {
        onChange(id);
      }
      return;
    }

    const nextIndex = resolveRovingTabIndex(index, event.key, items.length);
    if (nextIndex === null) return;

    event.preventDefault();
    tabRefs[nextIndex]?.focus();

    if (activationMode === 'automatic') {
      const nextId = items[nextIndex];
      if (nextId !== undefined && nextId !== activeId) {
        onChange(nextId);
      }
    }
  };

  const getTabProps = (id: T, index: number): TabButtonAriaProps => {
    const isActive = id === activeId;
    const isTabStop = isActive || (!hasActiveMatch && index === 0);
    const { tabId, panelId } = buildTabElementIds(idPrefix, id);

    return {
      ref: (element: HTMLButtonElement | null) => {
        tabRefs[index] = element;
      },
      id: tabId,
      type: 'button',
      role: 'tab',
      'aria-selected': isActive,
      'aria-controls': panelId,
      tabIndex: isTabStop ? 0 : -1,
      onClick: () => onChange(id),
      onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => handleKeyDown(id, index, event),
    };
  };

  const getPanelProps = (id: T): TabPanelAriaProps => getTabPanelProps(idPrefix, id);

  const focusTab = (id: T): boolean => {
    const target = tabRefs[items.indexOf(id)];
    const dom = target as Partial<HTMLButtonElement> | null | undefined;
    if (
      !dom ||
      typeof dom.focus !== 'function' ||
      dom.isConnected === false ||
      dom.disabled ||
      dom.hidden ||
      dom.getAttribute?.('aria-disabled') === 'true'
    ) {
      return false;
    }
    dom.focus();
    return true;
  };

  return {
    idPrefix: sanitizeTabIdSegment(idPrefix),
    getTablistProps,
    getTabProps,
    getPanelProps,
    focusTab,
  };
}

/**
 * Shared WAI-ARIA APG horizontal tablist contract:
 * - Roving `tabIndex` (`0` on active tab, `-1` on inactive tabs)
 * - Circular `ArrowLeft` / `ArrowRight` / `Home` / `End` focus & selection
 * - Deterministic `aria-controls` / `role="tabpanel"` / `aria-labelledby` wiring
 */
export function useRovingTablist<T extends string = string>({
  items,
  activeId,
  onChange,
  ariaLabel,
  idPrefix,
  activationMode = 'automatic',
}: UseRovingTablistOptions<T>): UseRovingTablistResult<T> {
  const reactId = useId();
  const resolvedPrefix = sanitizeTabIdSegment(idPrefix ?? `tablist-${reactId}`);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  if (tabRefs.current.length > items.length) {
    tabRefs.current.length = items.length;
  }

  return createRovingTablistController({
    items,
    activeId,
    ariaLabel,
    idPrefix: resolvedPrefix,
    activationMode,
    onChange: (nextId: T) => onChangeRef.current(nextId),
    tabRefs: tabRefs.current,
  });
}
