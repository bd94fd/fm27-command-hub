/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helpers for R118 swipe-first mobile navigation, matchday-first section
 * ordering, two-level inner-tab stepping, auto-hiding mobile header, and
 * auto-centring horizontal tab strips.
 */

import type { ActiveTab } from '../hooks/useAppNavigation';
import type { HubPanel } from './navigationUrl';

export type SwipeDirection = 'next' | 'prev';

/**
 * Calm 4-world everyday mobile bar (R135):
 * Today · Matchday · Squad · Transfers fit generously without scrolling,
 * while AI Analyst lives 1 tap away as the header Ask button on every screen.
 */
export const MOBILE_PRIMARY_SECTION_ORDER = [
  'home',
  'matchday',
  'squad',
  'transfers',
] as const;

/**
 * AI Analyst (1 tap in top header) plus club administration and diagnostic
 * sections kept 1 tap away via live Today cards and the Menu drawer (R135).
 */
export const MOBILE_SECONDARY_SECTION_ORDER = [
  'analyst',
  'staff',
  'finances',
  'journey',
  'diagnostics',
] as const;

/**
 * Full 9-section mobile quick-jump order (4 everyday + Analyst + 4 club admin/tools)
 * rendered as a tidy 3x3 grid inside MobileMoreSheet.
 */
export const MOBILE_SECTION_ORDER = [
  ...MOBILE_PRIMARY_SECTION_ORDER,
  ...MOBILE_SECONDARY_SECTION_ORDER,
] as const;

export type MobilePrimarySectionId = (typeof MOBILE_PRIMARY_SECTION_ORDER)[number];
export type MobileSectionId = (typeof MOBILE_SECTION_ORDER)[number];

export interface MobileSectionDestination {
  id: MobileSectionId;
  label: string;
  isHome?: boolean;
  tab?: ActiveTab;
  hubPanel?: HubPanel;
}

export const MOBILE_SECTION_DESTINATIONS: Readonly<
  Record<MobileSectionId, MobileSectionDestination>
> = {
  home: { id: 'home', label: 'Today', isHome: true },
  matchday: { id: 'matchday', label: 'Matchday', tab: 'matches' },
  squad: { id: 'squad', label: 'Squad', tab: 'squad' },
  transfers: { id: 'transfers', label: 'Transfers', tab: 'recruitment' },
  analyst: { id: 'analyst', label: 'Analyst', tab: 'sync', hubPanel: 'analyst' },
  staff: { id: 'staff', label: 'Staff', tab: 'staff' },
  finances: { id: 'finances', label: 'Finances', tab: 'sync', hubPanel: 'finances' },
  journey: { id: 'journey', label: 'Journey', tab: 'sync', hubPanel: 'journey' },
  diagnostics: {
    id: 'diagnostics',
    label: 'Save Diagnostics',
    tab: 'sync',
    hubPanel: 'quality',
  },
};

export function isPrimaryMobileSectionId(
  id: MobileSectionId
): id is MobilePrimarySectionId {
  return (MOBILE_PRIMARY_SECTION_ORDER as readonly string[]).includes(id);
}

/** Maps current app state to the active section ID across primary & menu sections. */
export function resolveActiveMobileSectionId(
  mobileHomeOpen: boolean,
  activeTab: ActiveTab,
  hubPanel: HubPanel
): MobileSectionId {
  if (mobileHomeOpen) return 'home';
  if (activeTab === 'sync') {
    if (hubPanel === 'finances') return 'finances';
    if (hubPanel === 'journey') return 'journey';
    if (hubPanel === 'quality') return 'diagnostics';
    return 'analyst';
  }
  if (activeTab === 'matches' || activeTab === 'tactics' || activeTab === 'setpieces') {
    return 'matchday';
  }
  if (activeTab === 'squad') return 'squad';
  if (activeTab === 'recruitment') return 'transfers';
  return 'staff';
}

/**
 * Steps one item forward or backward in any ordered tab list, stopping cleanly
 * at both ends (returns `null` at the boundary).
 */
export function stepOrderedTab<T extends string>(
  tabs: readonly T[],
  current: T,
  direction: SwipeDirection
): T | null {
  const index = tabs.indexOf(current);
  if (index === -1) return null;
  const nextIndex = direction === 'next' ? index + 1 : index - 1;
  if (nextIndex < 0 || nextIndex >= tabs.length) return null;
  return tabs[nextIndex];
}

/**
 * Steps one section left or right across the 5 everyday mobile tabs.
 * Stops cleanly at `home` (left) and `transfers` (right), and returns `null`
 * on secondary menu pages so admin screens never jump unexpectedly.
 */
export function stepMobileSection(
  currentId: MobileSectionId,
  direction: SwipeDirection
): MobileSectionId | null {
  if (!isPrimaryMobileSectionId(currentId)) return null;
  return stepOrderedTab(MOBILE_PRIMARY_SECTION_ORDER, currentId, direction);
}

/** Guardrails for touch-swipe detection on mobile viewports. */
export const SWIPE_GUARDRAILS = {
  /** Ignore touches starting near the screen edge so OS Back/Forward still works. */
  edgeBackGuardPx: 24,
  /** Minimum horizontal travel before a gesture counts as a section swipe. */
  minDistancePx: 56,
  /** Horizontal motion must clearly dominate vertical scroll. */
  horizontalDominanceRatio: 1.4,
  /** Slow drags are treated as browsing, not an intentional flick. */
  maxDurationMs: 700,
} as const;

export interface HorizontalSwipeInput {
  startX: number;
  endX: number;
  startY: number;
  endY: number;
  durationMs: number;
  viewportWidth: number;
}

/**
 * Classifies a completed touch gesture as `'next'` (swiped left), `'prev'`
 * (swiped right), or `null` if it fails edge-back, distance, angle, or timing
 * guardrails.
 */
export function classifyHorizontalSwipe(
  input: HorizontalSwipeInput
): SwipeDirection | null {
  const { startX, endX, startY, endY, durationMs, viewportWidth } = input;
  if (
    !Number.isFinite(startX) ||
    !Number.isFinite(endX) ||
    !Number.isFinite(startY) ||
    !Number.isFinite(endY) ||
    !Number.isFinite(durationMs) ||
    !Number.isFinite(viewportWidth) ||
    viewportWidth <= 0
  ) {
    return null;
  }

  // Respect Android/iOS system edge-back gestures.
  if (
    startX < SWIPE_GUARDRAILS.edgeBackGuardPx ||
    startX > viewportWidth - SWIPE_GUARDRAILS.edgeBackGuardPx
  ) {
    return null;
  }

  if (durationMs < 0 || durationMs > SWIPE_GUARDRAILS.maxDurationMs) {
    return null;
  }

  const deltaX = endX - startX;
  const deltaY = endY - startY;
  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);

  if (absX < SWIPE_GUARDRAILS.minDistancePx) {
    return null;
  }

  if (absX < absY * SWIPE_GUARDRAILS.horizontalDominanceRatio) {
    return null;
  }

  return deltaX < 0 ? 'next' : 'prev';
}

export interface ScrollHeaderStateInput {
  scrollY: number;
  prevScrollY: number;
  currentlyHidden: boolean;
  isOverlayOpen: boolean;
  isKeyboardOpen: boolean;
}

/**
 * Computes whether the mobile sticky header should hide on scroll-down or
 * reveal on scroll-up for maximum reading space.
 */
export function computeScrollHeaderHidden(
  input: ScrollHeaderStateInput
): boolean {
  const { scrollY, prevScrollY, currentlyHidden, isOverlayOpen, isKeyboardOpen } = input;
  if (isOverlayOpen || isKeyboardOpen) return false;
  if (!Number.isFinite(scrollY) || scrollY <= 48) return false;

  const delta = scrollY - prevScrollY;
  if (delta >= 12 && scrollY > 64) {
    return true;
  }
  if (delta <= -8) {
    return false;
  }
  return currentlyHidden;
}

/**
 * Computes the clamped `scrollLeft` needed to centre an active tab pill inside
 * its horizontally scrollable strip.
 */
export function computeCenterScrollLeft(
  containerWidth: number,
  itemOffsetLeft: number,
  itemWidth: number,
  maxScrollLeft: number
): number {
  if (
    !Number.isFinite(containerWidth) ||
    !Number.isFinite(itemOffsetLeft) ||
    !Number.isFinite(itemWidth) ||
    !Number.isFinite(maxScrollLeft) ||
    maxScrollLeft <= 0
  ) {
    return 0;
  }
  const target = itemOffsetLeft + itemWidth / 2 - containerWidth / 2;
  return Math.max(0, Math.min(maxScrollLeft, Math.round(target)));
}

/** Custom DOM event used to give active inner sub-tabs first dibs on a swipe. */
export const MOBILE_INNER_SWIPE_EVENT = 'fm27:mobile-inner-swipe';

export interface MobileInnerSwipeDetail {
  direction: SwipeDirection;
  handled: boolean;
}
