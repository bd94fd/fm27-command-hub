/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import type { PlayerRecord } from '../types/fm27';
import type { SolvedSlot } from '../utils/bestXiSolver';
import { subscribeFeedback, type FeedbackMessage } from '../utils/feedbackBus';
import { MatchdayCompanionView } from './MatchdayCompanionView';

interface FakeSentinel {
  released: boolean;
  releaseCalls: number;
  release: () => Promise<void>;
  addEventListener: (type: string, listener: () => void) => void;
  emitRelease: () => void;
}

function createFakeSentinel(options: { failRelease?: boolean } = {}): FakeSentinel {
  const listeners = new Set<() => void>();
  const sentinel: FakeSentinel = {
    released: false,
    releaseCalls: 0,
    release: async () => {
      sentinel.releaseCalls += 1;
      if (options.failRelease) {
        throw new Error('release failed');
      }
      sentinel.released = true;
    },
    addEventListener: (type, listener) => {
      if (type === 'release') listeners.add(listener);
    },
    emitRelease: () => {
      sentinel.released = true;
      for (const listener of listeners) {
        listener();
      }
    },
  };
  return sentinel;
}

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 9,
    name: 'Sam Peeters',
    age: 24,
    position: 'ST (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 8500,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.2,
    apps: '20',
    minutes: 1700,
    goals: 10,
    assists: 4,
    xG: 8.5,
    xGPer90: 0.45,
    xA: 3.0,
    xAPer90: 0.16,
    drbPer90: 1.5,
    prPassesPer90: 2.0,
    hdrPct: 60,
    intPer90: 0.5,
    tckPct: 65,
    attributes: {
      pace: 15,
      acceleration: 15,
      jumpingReach: 16,
      heading: 15,
      corners: 13,
      passing: 13,
      composure: 15,
      finishing: 14,
      stamina: 14,
      naturalFitness: 13,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

function makeSlot(overrides: Partial<SolvedSlot> = {}): SolvedSlot {
  return {
    slotId: 'ST',
    label: 'ST',
    positionGroup: 'Striker',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    player: makePlayer(),
    ipFitPct: 86,
    oopFitPct: 82,
    combinedFitPct: 84,
    isOutOfPosition: false,
    ...overrides,
  } as SolvedSlot;
}

describe('MatchdayCompanionView wake-lock, checklist, and fallback flows', () => {
  let harness: ComponentTestHarness;
  let origWakeLockDesc: PropertyDescriptor | undefined;
  let origVisibilityDesc: PropertyDescriptor | undefined;
  let feedbackEvents: FeedbackMessage[];
  let unsubscribeFeedback: () => void;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
    origWakeLockDesc = Object.getOwnPropertyDescriptor(harness.window.navigator, 'wakeLock');
    origVisibilityDesc = Object.getOwnPropertyDescriptor(harness.document, 'visibilityState');
    feedbackEvents = [];
    unsubscribeFeedback = subscribeFeedback((msg) => {
      feedbackEvents.push(msg);
    });
  });

  afterEach(() => {
    unsubscribeFeedback();
    if (origWakeLockDesc) {
      Object.defineProperty(harness.window.navigator, 'wakeLock', origWakeLockDesc);
    } else {
      delete (harness.window.navigator as unknown as Record<string, unknown>).wakeLock;
    }
    if (origVisibilityDesc) {
      Object.defineProperty(harness.document, 'visibilityState', origVisibilityDesc);
    } else {
      delete (harness.document as unknown as Record<string, unknown>).visibilityState;
    }
    harness.cleanup();
  });

  test('manages navigator.wakeLock acquire, release event, visibilitychange re-acquisition, rejection, and unmount cleanup', async () => {
    const sentinels: FakeSentinel[] = [];
    let shouldReject = false;
    let requestCalls = 0;

    Object.defineProperty(harness.window.navigator, 'wakeLock', {
      configurable: true,
      writable: true,
      value: {
        request: async () => {
          requestCalls += 1;
          if (shouldReject) {
            throw new Error('NotAllowedError');
          }
          const s = createFakeSentinel({ failRelease: sentinels.length === 1 });
          sentinels.push(s);
          return s;
        },
      },
    });

    const slots: SolvedSlot[] = [
      makeSlot({
        slotId: 'GK',
        label: 'GK',
        positionGroup: 'Goalkeeper',
        player: makePlayer({
          id: 'gk',
          name: 'Tom Keeper',
          position: 'GK',
          attributes: { stamina: 11 },
        }),
      }),
      makeSlot({
        slotId: 'ST',
        label: 'ST',
        positionGroup: 'Striker',
        player: makePlayer({
          id: 'st',
          name: 'Sam Striker',
          position: 'ST (C)',
          scoutBadges: ['Injury-Prone'],
          attributes: {
            stamina: 9,
            naturalFitness: 9,
            jumpingReach: 16,
            heading: 15,
            pace: 16,
            acceleration: 15,
          },
        }),
      }),
      makeSlot({
        slotId: 'LW',
        label: 'LW',
        positionGroup: 'Winger',
        player: makePlayer({
          id: 'lw',
          name: 'Max Winger',
          position: 'AM (L)',
          attributes: {
            stamina: 12,
            naturalFitness: 11,
            jumpingReach: 12,
            heading: 11,
            pace: 17,
            acceleration: 17,
            corners: 15,
          },
        }),
      }),
      makeSlot({
        slotId: 'CM',
        label: 'CM',
        positionGroup: 'Midfielder',
        player: makePlayer({
          id: 'cm',
          name: 'Ben Mid',
          position: 'M (C)',
          attributes: { stamina: 15, naturalFitness: 14, passing: 15 },
        }),
      }),
    ];

    const view = render(
      <MatchdayCompanionView
        clubName="KVV Zelzate"
        nextFixture="vs Lokeren (H)"
        activeShape="4-3-3 DM Wide"
        slots={slots}
        allPlayers={slots.map((s) => s.player!)}
      />,
    );

    const wakeBtn = screen.getByRole('button', { name: /Keep Screen Awake/i }) as HTMLButtonElement;
    assert.equal(wakeBtn.disabled, false);

    // 1. Toggle ON -> acquires wake lock
    fireEvent.click(wakeBtn);
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: /Screen Awake: ON/i }));
    });
    assert.ok(requestCalls >= 1);
    assert.ok(sentinels.length >= 1);

    // 2. OS releases active sentinel -> transitions to Standby
    const activeAfterOn = sentinels.at(-1)!;
    act(() => {
      activeAfterOn.emitRelease();
    });
    assert.ok(screen.getByRole('button', { name: /Screen Awake: Standby/i }));

    // 3. visibilitychange to visible re-acquires sentinel
    const countBeforeVisible = sentinels.length;
    Object.defineProperty(harness.document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    act(() => {
      harness.document.dispatchEvent(new harness.window.Event('visibilitychange'));
    });
    await waitFor(() => {
      assert.ok(sentinels.length > countBeforeVisible);
      assert.ok(screen.getByRole('button', { name: /Screen Awake: ON/i }));
    });

    // 4. Toggle OFF -> calls sentinel.release() (swallowing release errors cleanly)
    const activeBeforeOff = sentinels.at(-1)!;
    fireEvent.click(screen.getByRole('button', { name: /Screen Awake: ON/i }));
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: /Keep Screen Awake/i }));
    });
    assert.equal(activeBeforeOff.releaseCalls, 1);

    // 5. Toggle ON when wakeLock.request rejects -> stays in Standby
    shouldReject = true;
    fireEvent.click(screen.getByRole('button', { name: /Keep Screen Awake/i }));
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: /Screen Awake: Standby/i }));
    });

    // 6. Re-enable with working sentinel and unmount -> releases sentinel on cleanup
    shouldReject = false;
    fireEvent.click(screen.getByRole('button', { name: /Screen Awake: Standby/i }));
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: /Keep Screen Awake/i }));
    });
    const countBeforeReenable = sentinels.length;
    fireEvent.click(screen.getByRole('button', { name: /Keep Screen Awake/i }));
    await waitFor(() => {
      assert.ok(sentinels.length > countBeforeReenable);
      assert.ok(screen.getByRole('button', { name: /Screen Awake: ON/i }));
    });

    const activeBeforeUnmount = sentinels.at(-1)!;
    view.unmount();
    assert.equal(activeBeforeUnmount.releaseCalls, 1);
  });

  test('handles unsupported wake lock, empty-outfield fallbacks, checklist toggling, and undoable reset', () => {
    delete (harness.window.navigator as unknown as Record<string, unknown>).wakeLock;

    const emptySlots: SolvedSlot[] = [
      makeSlot({
        slotId: 'GK',
        label: 'GK',
        positionGroup: 'Goalkeeper',
        player: null,
      }),
    ];

    const { rerender } = render(
      <MatchdayCompanionView
        clubName="--"
        nextFixture=""
        activeShape="4-3-3 DM Wide"
        slots={emptySlots}
        allPlayers={[]}
      />,
    );

    // Unsupported wake lock button is disabled
    const wakeBtn = screen.getByRole('button', { name: /Keep Screen Awake/i }) as HTMLButtonElement;
    assert.equal(wakeBtn.disabled, true);

    // Empty-outfield fallbacks
    assert.ok(screen.getByText(/Managed Club/));
    assert.ok(screen.getByText('Unassigned'));
    assert.ok(screen.getByText(/2 lowest-stamina wide\/CM runners/));
    assert.ok(screen.getByText(/1–2 fresh closers/));
    assert.ok(screen.getAllByText('--').length >= 3);

    // Uncontrolled checklist toggle + reset with undo
    const checkboxes = screen.getAllByRole('checkbox');
    assert.equal(checkboxes.length, 5);
    assert.equal(checkboxes[0]!.getAttribute('aria-checked'), 'false');

    // Reset with 0 checked items is a no-op
    fireEvent.click(screen.getByRole('button', { name: 'Reset Match Checklist' }));
    assert.equal(feedbackEvents.length, 0);

    // Check first item, then reset, then trigger undo callback
    fireEvent.click(checkboxes[0]!);
    assert.equal(checkboxes[0]!.getAttribute('aria-checked'), 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Reset Match Checklist' }));
    assert.equal(checkboxes[0]!.getAttribute('aria-checked'), 'false');
    const undoMsg = feedbackEvents.at(-1);
    assert.ok(undoMsg?.action?.run, 'Expected undoable reset feedback');

    act(() => {
      void undoMsg.action?.run();
      // Calling twice is idempotent
      void undoMsg.action?.run();
    });
    assert.equal(checkboxes[0]!.getAttribute('aria-checked'), 'true');

    // Controlled checklist callbacks
    const toggled: string[] = [];
    let resetCalls = 0;
    rerender(
      <MatchdayCompanionView
        clubName="KVV Zelzate"
        nextFixture="vs Gent (A)"
        activeShape="4-3-3 DM Wide"
        slots={emptySlots}
        allPlayers={[]}
        checkedItems={{ kickoff: true }}
        onToggleCheckItem={(id) => toggled.push(id)}
        onResetChecklist={() => {
          resetCalls += 1;
        }}
      />,
    );

    fireEvent.click(screen.getAllByRole('checkbox')[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Match Checklist' }));
    assert.deepEqual(toggled, ['kickoff']);
    assert.equal(resetCalls, 1);
  });

  test('R874: wraps header, player card, set-piece, and checklist rows and enables wrapping on StatusBadges without shrink-0', () => {
    const slot = makeSlot({
      ipRole: 'Complete Forward',
      oopRole: 'Splitting Outlet Centre Forward',
      player: makePlayer({ name: 'Very Long Striker Name For Reflow' }),
    });

    render(
      <MatchdayCompanionView
        clubName="KVV Zelzate"
        nextFixture="vs Club Brugge (H)"
        activeShape="4-3-3 DM Wide"
        slots={[slot]}
        allPlayers={[slot.player!]}
      />,
    );

    // Header formation badge and its flex row
    const shapeBadge = screen.getByText('4-3-3 DM Wide');
    assert.match(shapeBadge.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(shapeBadge.className, /\bwhitespace-nowrap\b/);
    const titleRow = shapeBadge.parentElement;
    assert.ok(titleRow, 'Expected title + formation row');
    assert.match(titleRow.className, /\bflex-wrap\b/);
    assert.match(titleRow.className, /\bmin-w-0\b/);

    // Durability badge wraps without shrink-0 inside a flex-wrap min-w-0 row
    const durBadge = screen.getByTitle('Stamina & Natural Fitness (Durability)');
    assert.match(durBadge.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(durBadge.className, /\bwhitespace-nowrap\b/);
    assert.doesNotMatch(durBadge.className, /\bshrink-0\b/);
    const cardHeaderRow = durBadge.parentElement;
    assert.ok(cardHeaderRow, 'Expected player card header row');
    assert.match(cardHeaderRow.className, /\bflex-wrap\b/);
    assert.match(cardHeaderRow.className, /\bmin-w-0\b/);

    // IP / OOP role badges wrap cleanly
    const ipBadge = screen.getByText('IP: Complete Forward');
    const oopBadge = screen.getByText('OOP: Splitting Outlet Centre Forward');
    assert.match(ipBadge.className, /\bwhitespace-normal\b/);
    assert.match(oopBadge.className, /\bwhitespace-normal\b/);

    // Set-piece assignment rows and checklist header wrap cleanly
    const nearPostRow = screen.getByText('Near-Post Aerial Flick:').parentElement;
    assert.ok(nearPostRow);
    assert.match(nearPostRow.className, /\bflex-wrap\b/);
    assert.match(nearPostRow.className, /\bmin-w-0\b/);

    const checklistHeaderRow = screen.getByText('Select to check off in-game').parentElement;
    assert.ok(checklistHeaderRow);
    assert.match(checklistHeaderRow.className, /\bflex-wrap\b/);
    assert.match(checklistHeaderRow.className, /\bmin-w-0\b/);
  });
});
