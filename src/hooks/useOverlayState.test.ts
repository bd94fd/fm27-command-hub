import assert from 'node:assert/strict';
import test from 'node:test';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import type { PlayerRecord, StaffRecord } from '../types/fm27.ts';
import { isAnyOverlayOpen, useOverlayState } from './useOverlayState.ts';

test('useOverlayState initializes closed, manages all overlay flags, and closes all overlays together', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);
  const { result, unmount, act } = renderHook(() => useOverlayState(), { env });

  assert.equal(result.current.anyOverlayOpen, false);
  assert.equal(result.current.shareModalInitialKind, 'squad');
  assert.equal(result.current.calibrationLabTab, 'roles');
  assert.equal(result.current.knowledgeBaseQuery, '');

  act(() => {
    result.current.openCalibrationLab('instructions');
  });
  assert.equal(result.current.calibrationLabOpen, true);
  assert.equal(result.current.calibrationLabTab, 'instructions');
  assert.equal(result.current.anyOverlayOpen, true);

  act(() => {
    result.current.openKnowledgeBase('pressing');
  });
  assert.equal(result.current.showKnowledgeBase, true);
  assert.equal(result.current.knowledgeBaseQuery, 'pressing');

  act(() => {
    // Non-string query falls back to empty string
    result.current.openKnowledgeBase(123 as unknown as string);
  });
  assert.equal(result.current.knowledgeBaseQuery, '');

  act(() => {
    result.current.openShareModal('tactics');
    result.current.setShowMoreSheet(true);
    result.current.setShowCommandPalette(true);
    result.current.setSelectedPlayer({ id: 'p1', name: 'Test Player' } as unknown as PlayerRecord);
    result.current.setSelectedStaff({ id: 's1', name: 'Test Coach' } as unknown as StaffRecord);
  });
  assert.equal(result.current.showShareModal, true);
  assert.equal(result.current.shareModalInitialKind, 'tactics');
  assert.equal(result.current.showMoreSheet, true);
  assert.equal(result.current.showCommandPalette, true);
  assert.equal(result.current.anyOverlayOpen, true);

  act(() => {
    result.current.closeAll();
  });
  assert.equal(result.current.anyOverlayOpen, false);
  assert.equal(result.current.showMoreSheet, false);
  assert.equal(result.current.showShareModal, false);
  assert.equal(result.current.showKnowledgeBase, false);
  assert.equal(result.current.showCommandPalette, false);
  assert.equal(result.current.calibrationLabOpen, false);
  assert.equal(result.current.selectedPlayer, null);
  assert.equal(result.current.selectedStaff, null);

  // Default parameter branches
  act(() => {
    result.current.openCalibrationLab();
    result.current.openKnowledgeBase();
    result.current.openShareModal();
  });
  assert.equal(result.current.calibrationLabTab, 'roles');
  assert.equal(result.current.shareModalInitialKind, 'squad');
  assert.equal(result.current.knowledgeBaseQuery, '');

  unmount();
  await env.flushMicrotasks(4);
});

test('useOverlayState toggles Command Palette on Cmd+K / Ctrl+K and removes listener on unmount', (t) => {
  const { result, unmount, act, env } = renderHook(() => useOverlayState());
  t.after(unmount);

  const plainK = new env.window.KeyboardEvent('keydown', { key: 'k', cancelable: true });
  act(() => {
    env.window.dispatchEvent(plainK);
  });
  assert.equal(result.current.showCommandPalette, false);
  assert.equal(plainK.defaultPrevented, false);

  const cmdK = new env.window.KeyboardEvent('keydown', {
    key: 'K',
    metaKey: true,
    cancelable: true,
  });
  act(() => {
    env.window.dispatchEvent(cmdK);
  });
  assert.equal(result.current.showCommandPalette, true);
  assert.equal(cmdK.defaultPrevented, true);

  const ctrlK = new env.window.KeyboardEvent('keydown', {
    key: 'k',
    ctrlKey: true,
    cancelable: true,
  });
  act(() => {
    env.window.dispatchEvent(ctrlK);
  });
  assert.equal(result.current.showCommandPalette, false);
  assert.equal(ctrlK.defaultPrevented, true);

  // After unmount, keydown listener is cleaned up
  unmount();
  const afterUnmount = new env.window.KeyboardEvent('keydown', {
    key: 'k',
    metaKey: true,
    cancelable: true,
  });
  env.window.dispatchEvent(afterUnmount);
  assert.equal(afterUnmount.defaultPrevented, false);
});

test('useOverlayState binds useSheetHistory for More, Knowledge Base, and Calibration Lab sheets', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);
  const { result, unmount, act } = renderHook(() => useOverlayState(), { env });

  act(() => {
    result.current.setShowMoreSheet(true);
  });
  assert.equal(result.current.showMoreSheet, true);
  assert.ok(
    typeof (env.window.history.state as Record<string, unknown> | null)?.__fm27Sheet === 'string',
  );

  act(() => {
    env.window.dispatchEvent(new env.window.PopStateEvent('popstate', { state: {} }));
  });
  assert.equal(result.current.showMoreSheet, false);

  act(() => {
    result.current.openKnowledgeBase('roles');
  });
  assert.equal(result.current.showKnowledgeBase, true);

  act(() => {
    env.window.dispatchEvent(new env.window.PopStateEvent('popstate', { state: {} }));
  });
  assert.equal(result.current.showKnowledgeBase, false);

  act(() => {
    result.current.openCalibrationLab('roles');
  });
  assert.equal(result.current.calibrationLabOpen, true);

  act(() => {
    env.window.dispatchEvent(new env.window.PopStateEvent('popstate', { state: {} }));
  });
  assert.equal(result.current.calibrationLabOpen, false);

  unmount();
  await env.flushMicrotasks(4);
});

test('isAnyOverlayOpen returns true iff at least one overlay flag is set', () => {
  const base = {
    showMoreSheet: false,
    showShareModal: false,
    showCommandPalette: false,
    showKnowledgeBase: false,
    calibrationLabOpen: false,
    hasSelectedPlayer: false,
    hasSelectedStaff: false,
  };
  assert.equal(isAnyOverlayOpen(base), false);
  assert.equal(isAnyOverlayOpen({ ...base, hasSelectedStaff: true }), true);
  assert.equal(isAnyOverlayOpen({ ...base, showShareModal: true }), true);
});

test('R793: resetSaveBoundOverlays clears all save-bound entity overlays while keeping Save Library and shell sheets open', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);
  const { result, unmount, act } = renderHook(() => useOverlayState(), { env });

  const player = { id: 'p1', name: 'Demo Striker' } as unknown as PlayerRecord;
  const staff = { id: 's1', name: 'Demo Coach' } as unknown as StaffRecord;
  const target = { uid: 77, name: 'Demo Target' } as unknown as NonNullable<
    typeof result.current.selectedShortlistTarget
  >;

  act(() => {
    result.current.setShowSaveLibrary(true);
    result.current.setShowMoreSheet(true);
    result.current.openKnowledgeBase('pressing');
    result.current.setShowCommandPalette(true);
    result.current.openShareModal('tactics');
    result.current.openCalibrationLab('instructions');
    result.current.setSelectedPlayer(player);
    result.current.setSelectedStaff(staff);
    result.current.setFindSimilarPlayer(player);
    result.current.setSelectedShortlistTarget(target);
    result.current.setCompareReplacement({ target, departingPlayer: player });
  });

  act(() => {
    result.current.resetSaveBoundOverlays();
  });

  // All 7 save-bound overlays are cleared
  assert.equal(result.current.selectedPlayer, null);
  assert.equal(result.current.selectedStaff, null);
  assert.equal(result.current.findSimilarPlayer, null);
  assert.equal(result.current.selectedShortlistTarget, null);
  assert.equal(result.current.compareReplacement, null);
  assert.equal(result.current.showShareModal, false);
  assert.equal(result.current.calibrationLabOpen, false);

  // Shell sheets (especially Save Library for active-save deletion) stay open
  assert.equal(result.current.showSaveLibrary, true);
  assert.equal(result.current.showMoreSheet, true);
  assert.equal(result.current.showKnowledgeBase, true);
  assert.equal(result.current.showCommandPalette, true);
  assert.equal(result.current.anyOverlayOpen, true);

  // Back-button history sync still closes Save Library cleanly afterward
  act(() => {
    env.window.dispatchEvent(new env.window.PopStateEvent('popstate', { state: {} }));
  });
  assert.equal(result.current.showSaveLibrary, false);

  unmount();
  await env.flushMicrotasks(4);
});

test('setSelectedStaff preserves active external candidate list during in-list switching and resets on club switch or close', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);
  const { result, unmount, act } = renderHook(() => useOverlayState(), { env });

  const marketA = { id: 'mkt-1', name: 'Market Coach A' } as unknown as StaffRecord;
  const marketB = { id: 'mkt-2', name: 'Market Coach B' } as unknown as StaffRecord;
  const clubCoach = { id: 'club-1', name: 'Club Coach' } as unknown as StaffRecord;
  const filteredMarket = [marketA, marketB];

  act(() => {
    result.current.setSelectedStaff(marketA, filteredMarket);
  });
  assert.equal(result.current.selectedStaff?.id, 'mkt-1');
  assert.deepEqual(result.current.selectedStaffList, filteredMarket);

  // Switching via switcher bar (1-arg call) keeps the active filtered list
  act(() => {
    result.current.setSelectedStaff(marketB);
  });
  assert.equal(result.current.selectedStaff?.id, 'mkt-2');
  assert.deepEqual(result.current.selectedStaffList, filteredMarket);

  // Opening a club staff member outside the filtered list clears selectedStaffList
  act(() => {
    result.current.setSelectedStaff(clubCoach);
  });
  assert.equal(result.current.selectedStaff?.id, 'club-1');
  assert.equal(result.current.selectedStaffList, null);

  // Closing modal clears both selectedStaff and selectedStaffList
  act(() => {
    result.current.setSelectedStaff(marketA, filteredMarket);
  });
  act(() => {
    result.current.setSelectedStaff(null);
  });
  assert.equal(result.current.selectedStaff, null);
  assert.equal(result.current.selectedStaffList, null);

  unmount();
  await env.flushMicrotasks(4);
});
