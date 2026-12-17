import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPrimaryMobileSectionId,
  MOBILE_PRIMARY_SECTION_ORDER,
  MOBILE_SECONDARY_SECTION_ORDER,
  MOBILE_SECTION_DESTINATIONS,
  MOBILE_SECTION_ORDER,
  classifyHorizontalSwipe,
  computeCenterScrollLeft,
  computeScrollHeaderHidden,
  resolveActiveMobileSectionId,
  stepMobileSection,
  stepOrderedTab,
} from './mobileSwipeNav';

test('R185: 5-tab mobile top strip promotes Tactics alongside Hub, Matches, Squad, and Transfers with canonical labels', () => {
  assert.deepEqual(MOBILE_PRIMARY_SECTION_ORDER, [
    'hub',
    'tactics',
    'matches',
    'squad',
    'transfers',
  ]);
  assert.deepEqual(MOBILE_SECONDARY_SECTION_ORDER, [
    'analyst',
    'league',
    'staff',
    'finances',
    'journey',
  ]);
  assert.deepEqual(MOBILE_SECTION_ORDER, [
    'hub',
    'tactics',
    'matches',
    'squad',
    'transfers',
    'analyst',
    'league',
    'staff',
    'finances',
    'journey',
  ]);
  for (const id of MOBILE_SECTION_ORDER) {
    assert.equal(MOBILE_SECTION_DESTINATIONS[id].id, id);
  }
  assert.equal(MOBILE_SECTION_DESTINATIONS.hub.label, 'Hub');
  assert.equal(MOBILE_SECTION_DESTINATIONS.tactics.label, 'Tactics');
  assert.equal(MOBILE_SECTION_DESTINATIONS.tactics.tab, 'tactics');
  assert.equal(MOBILE_SECTION_DESTINATIONS.matches.label, 'Matches');
  assert.equal(isPrimaryMobileSectionId('hub'), true);
  assert.equal(isPrimaryMobileSectionId('tactics'), true);
  assert.equal(isPrimaryMobileSectionId('matches'), true);
  assert.equal(isPrimaryMobileSectionId('analyst'), false);
});

test('R185: resolveActiveMobileSectionId maps all app states cleanly across Hub, Tactics, Matches, Analyst, and Hub panels', () => {
  assert.equal(resolveActiveMobileSectionId(true, 'squad', 'analyst'), 'hub');
  assert.equal(resolveActiveMobileSectionId(false, 'sync', 'analyst'), 'analyst');
  assert.equal(resolveActiveMobileSectionId(false, 'sync', 'quality'), 'analyst');
  assert.equal(resolveActiveMobileSectionId(false, 'sync', 'finances'), 'finances');
  assert.equal(resolveActiveMobileSectionId(false, 'sync', 'journey'), 'journey');
  assert.equal(resolveActiveMobileSectionId(false, 'matches', 'analyst'), 'matches');
  assert.equal(resolveActiveMobileSectionId(false, 'tactics', 'analyst'), 'tactics');
  assert.equal(resolveActiveMobileSectionId(false, 'setpieces', 'analyst'), 'tactics');
  assert.equal(resolveActiveMobileSectionId(false, 'squad', 'analyst'), 'squad');
  assert.equal(resolveActiveMobileSectionId(false, 'recruitment', 'analyst'), 'transfers');
  assert.equal(resolveActiveMobileSectionId(false, 'staff', 'analyst'), 'staff');
});

test('R185: stepMobileSection glides across the 5 primary tabs and returns null on Analyst and admin pages', () => {
  assert.equal(stepMobileSection('hub', 'prev'), null);
  assert.equal(stepMobileSection('hub', 'next'), 'tactics');
  assert.equal(stepMobileSection('tactics', 'prev'), 'hub');
  assert.equal(stepMobileSection('tactics', 'next'), 'matches');
  assert.equal(stepMobileSection('matches', 'prev'), 'tactics');
  assert.equal(stepMobileSection('matches', 'next'), 'squad');
  assert.equal(stepMobileSection('squad', 'next'), 'transfers');
  assert.equal(stepMobileSection('transfers', 'next'), null);
  assert.equal(stepMobileSection('analyst', 'next'), null);
  assert.equal(stepMobileSection('finances', 'next'), null);
  assert.equal(stepMobileSection('journey', 'prev'), null);
});

test('R118: stepOrderedTab steps inner tabs and returns null at boundaries or unknown tab', () => {
  const squadTabs = ['table', 'analytics', 'compare', 'progression'] as const;
  assert.equal(stepOrderedTab(squadTabs, 'table', 'prev'), null);
  assert.equal(stepOrderedTab(squadTabs, 'table', 'next'), 'analytics');
  assert.equal(stepOrderedTab(squadTabs, 'progression', 'next'), null);
  assert.equal(stepOrderedTab(squadTabs, 'progression', 'prev'), 'compare');
  assert.equal(stepOrderedTab(squadTabs, 'unknown' as 'table', 'next'), null);
});

test('R118: classifyHorizontalSwipe enforces edge-back guard, distance, dominance, and duration', () => {
  // Clean swipe left -> next
  assert.equal(
    classifyHorizontalSwipe({
      startX: 280,
      endX: 160,
      startY: 300,
      endY: 312,
      durationMs: 220,
      viewportWidth: 390,
    }),
    'next',
  );

  // Clean swipe right -> prev
  assert.equal(
    classifyHorizontalSwipe({
      startX: 120,
      endX: 240,
      startY: 300,
      endY: 290,
      durationMs: 180,
      viewportWidth: 390,
    }),
    'prev',
  );

  // Edge-back guard on left edge (< 24px)
  assert.equal(
    classifyHorizontalSwipe({
      startX: 14,
      endX: 180,
      startY: 300,
      endY: 300,
      durationMs: 180,
      viewportWidth: 390,
    }),
    null,
  );

  // Edge-back guard on right edge (> viewportWidth - 24px)
  assert.equal(
    classifyHorizontalSwipe({
      startX: 375,
      endX: 200,
      startY: 300,
      endY: 300,
      durationMs: 180,
      viewportWidth: 390,
    }),
    null,
  );

  // Too short (< 56px)
  assert.equal(
    classifyHorizontalSwipe({
      startX: 200,
      endX: 155,
      startY: 300,
      endY: 300,
      durationMs: 180,
      viewportWidth: 390,
    }),
    null,
  );

  // Vertical scroll dominates -> rejected
  assert.equal(
    classifyHorizontalSwipe({
      startX: 200,
      endX: 120,
      startY: 300,
      endY: 420,
      durationMs: 200,
      viewportWidth: 390,
    }),
    null,
  );

  // Slow drag (> 700ms) -> rejected
  assert.equal(
    classifyHorizontalSwipe({
      startX: 260,
      endX: 100,
      startY: 300,
      endY: 300,
      durationMs: 850,
      viewportWidth: 390,
    }),
    null,
  );

  // Invalid inputs -> rejected
  assert.equal(
    classifyHorizontalSwipe({
      startX: Number.NaN,
      endX: 100,
      startY: 300,
      endY: 300,
      durationMs: 100,
      viewportWidth: 390,
    }),
    null,
  );
});

test('R118 + R189: computeScrollHeaderHidden hides on scroll-down or open keyboard, and reveals on scroll-up, top, or overlay', () => {
  // At top of page -> always visible when keyboard is closed
  assert.equal(
    computeScrollHeaderHidden({
      scrollY: 20,
      prevScrollY: 0,
      currentlyHidden: true,
      isOverlayOpen: false,
      isKeyboardOpen: false,
    }),
    false,
  );

  // Scrolling down past 64px -> hide
  assert.equal(
    computeScrollHeaderHidden({
      scrollY: 140,
      prevScrollY: 100,
      currentlyHidden: false,
      isOverlayOpen: false,
      isKeyboardOpen: false,
    }),
    true,
  );

  // Small scroll jitter preserves current state
  assert.equal(
    computeScrollHeaderHidden({
      scrollY: 144,
      prevScrollY: 140,
      currentlyHidden: true,
      isOverlayOpen: false,
      isKeyboardOpen: false,
    }),
    true,
  );

  // Scrolling up -> reveal immediately
  assert.equal(
    computeScrollHeaderHidden({
      scrollY: 125,
      prevScrollY: 140,
      currentlyHidden: true,
      isOverlayOpen: false,
      isKeyboardOpen: false,
    }),
    false,
  );

  // Overlay open -> force visible even if keyboard is open
  assert.equal(
    computeScrollHeaderHidden({
      scrollY: 400,
      prevScrollY: 300,
      currentlyHidden: true,
      isOverlayOpen: true,
      isKeyboardOpen: false,
    }),
    false,
  );
  assert.equal(
    computeScrollHeaderHidden({
      scrollY: 0,
      prevScrollY: 0,
      currentlyHidden: false,
      isOverlayOpen: true,
      isKeyboardOpen: true,
    }),
    false,
  );

  // Virtual keyboard open with no overlay -> hide header even at top of page
  assert.equal(
    computeScrollHeaderHidden({
      scrollY: 0,
      prevScrollY: 0,
      currentlyHidden: false,
      isOverlayOpen: false,
      isKeyboardOpen: true,
    }),
    true,
  );
  assert.equal(
    computeScrollHeaderHidden({
      scrollY: 400,
      prevScrollY: 300,
      currentlyHidden: false,
      isOverlayOpen: false,
      isKeyboardOpen: true,
    }),
    true,
  );
});

test('R118: computeCenterScrollLeft centres active pill and clamps within bounds', () => {
  // Middle item: container 390, item at x=300 width=80 -> centre = 340 - 195 = 145
  assert.equal(computeCenterScrollLeft(390, 300, 80, 400), 145);
  // First item clamps to 0
  assert.equal(computeCenterScrollLeft(390, 10, 60, 400), 0);
  // Last item clamps to maxScrollLeft
  assert.equal(computeCenterScrollLeft(390, 720, 80, 400), 400);
  // Non-scrollable container returns 0
  assert.equal(computeCenterScrollLeft(390, 100, 80, 0), 0);
});
