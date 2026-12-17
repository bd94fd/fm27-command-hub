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
import { CANONICAL_LABELS } from './sectionLabels';

export type SwipeDirection = 'next' | 'prev';

/**
 * 5-tab everyday mobile bar:
 * Hub · Tactics · Matches · Squad · Transfers fit cleanly at 390px without scrolling,
 * while AI Analyst lives 1 tap away as the header Ask button on every screen.
 */
export const MOBILE_PRIMARY_SECTION_ORDER = [
  'hub',
  'tactics',
  'matches',
  'squad',
  'transfers',
] as const;

/**
 * AI Analyst (1 tap in top header) plus club administration sections
 * kept 1 tap away via live Hub cards and the Menu drawer (R135/R192/R193).
 */
export const MOBILE_SECONDARY_SECTION_ORDER = [
  'analyst',
  'league',
  'staff',
  'finances',
  'journey',
] as const;

/**
 * Full 10-section mobile quick-jump order (5 everyday + Analyst + League + 3 club admin)
 * rendered inside MobileMoreSheet while keeping the 5-tab primary bar unchanged.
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
  hub: { id: 'hub', label: CANONICAL_LABELS.hub, isHome: true },
  tactics: { id: 'tactics', label: CANONICAL_LABELS.tactics, tab: 'tactics' },
  matches: { id: 'matches', label: CANONICAL_LABELS.matches, tab: 'matches' },
  squad: { id: 'squad', label: CANONICAL_LABELS.squad, tab: 'squad' },
  transfers: { id: 'transfers', label: CANONICAL_LABELS.transfers, tab: 'recruitment' },
  analyst: { id: 'analyst', label: CANONICAL_LABELS.analyst, tab: 'sync', hubPanel: 'analyst' },
  league: { id: 'league', label: CANONICAL_LABELS.league, tab: 'sync', hubPanel: 'league' },
  staff: { id: 'staff', label: CANONICAL_LABELS.staff, tab: 'staff' },
  finances: { id: 'finances', label: CANONICAL_LABELS.finances, tab: 'sync', hubPanel: 'finances' },
  journey: { id: 'journey', label: CANONICAL_LABELS.journey, tab: 'sync', hubPanel: 'journey' },
};

export function isPrimaryMobileSectionId(id: MobileSectionId): id is MobilePrimarySectionId {
  return (MOBILE_PRIMARY_SECTION_ORDER as readonly string[]).includes(id);
}

/** Maps current app state to the active section ID across primary & menu sections. */
export function resolveActiveMobileSectionId(
  mobileHomeOpen: boolean,
  activeTab: ActiveTab,
  hubPanel: HubPanel,
): MobileSectionId {
  if (mobileHomeOpen) return 'hub';
  if (activeTab === 'sync') {
    if (hubPanel === 'league') return 'league';
    if (hubPanel === 'finances') return 'finances';
    if (hubPanel === 'journey') return 'journey';
    return 'analyst';
  }
  if (activeTab === 'tactics' || activeTab === 'setpieces') {
    return 'tactics';
  }
  if (activeTab === 'matches') {
    return 'matches';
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
  direction: SwipeDirection,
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
  direction: SwipeDirection,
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
export function classifyHorizontalSwipe(input: HorizontalSwipeInput): SwipeDirection | null {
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
 * Computes whether the mobile sticky header should hide on scroll-down,
 * collapse while the virtual keyboard is open (unless an overlay is active),
 * or reveal on scroll-up for maximum reading space.
 */
export function computeScrollHeaderHidden(input: ScrollHeaderStateInput): boolean {
  const { scrollY, prevScrollY, currentlyHidden, isOverlayOpen, isKeyboardOpen } = input;
  if (isOverlayOpen) return false;
  if (isKeyboardOpen) return true;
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
  maxScrollLeft: number,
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
