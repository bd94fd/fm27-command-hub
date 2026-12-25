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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { FeedbackToast, FeedbackToastHost } from './FeedbackToast';
import {
  __resetFeedbackBusForTests,
  dismissUndoFeedback,
  feedback,
  getUndoSessionEpoch,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';
import { useWorkspaceSession, WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { createMemoryStorage } from '../utils/browserStorage';
import { useRecruitmentDossierState } from '../hooks/useRecruitmentDossierState';
import { SHORTLIST_AGENT_QUOTES_KEY } from '../utils/shortlistAgentQuotes';
import { TransferPlanSandbox } from './TransferPlanSandbox';
import { loadPlanMoves, savePlanMoves } from '../services/transferPlan';
import type { PlanFinanceContext } from '../utils/transferPlan';
import { MentoringOptimizerCard } from './MentoringOptimizerCard';
import {
  MENTORING_PLAN_STORAGE_KEY,
  normalizeMentoringClubKey,
  writeClubMentoringPlan,
} from '../services/mentoringPlan';
import type { PlayerRecord } from '../types/fm27';

interface ScheduledTimer {
  id: number;
  callback: () => void;
  delay: number;
  cleared: boolean;
}

describe('FeedbackToast persistent undo and dismissal behavior (R465)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    __resetFeedbackBusForTests();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
    __resetFeedbackBusForTests();
  });

  function installFakeWindowTimers() {
    const timers = new Map<number, ScheduledTimer>();
    let nextTimerId = 1;
    let currentTime = 1_000;

    const originalSetTimeout = window.setTimeout.bind(window);
    const originalClearTimeout = window.clearTimeout.bind(window);
    const originalDateNow = Date.now;

    Date.now = () => currentTime;
    window.setTimeout = ((callback: TimerHandler, delay?: number) => {
      const id = nextTimerId++;
      timers.set(id, {
        id,
        callback: typeof callback === 'function' ? () => callback() : () => {},
        delay: delay ?? 0,
        cleared: false,
      });
      return id;
    }) as typeof window.setTimeout;

    window.clearTimeout = ((id?: number) => {
      if (id !== undefined) {
        const entry = timers.get(id);
        if (entry) entry.cleared = true;
      }
    }) as typeof window.clearTimeout;

    return {
      timers,
      advanceBy(ms: number) {
        currentTime += ms;
        for (const entry of timers.values()) {
          if (!entry.cleared && entry.delay <= ms) {
            entry.cleared = true;
            entry.callback();
          }
        }
      },
      restore() {
        window.setTimeout = originalSetTimeout;
        window.clearTimeout = originalClearTimeout;
        Date.now = originalDateNow;
      },
    };
  }

  test('action toast persists past 10 seconds without scheduling a timer and ignores hover/focus pause-resume', () => {
    const fakeTimers = installFakeWindowTimers();
    try {
      const dismissedIds: number[] = [];
      const undoMessage = feedback.undo('Removed preset "U23 Midfielders"', () => {});
      assert.equal(undoMessage.durationMs, null);

      render(<FeedbackToast message={undoMessage} onDismiss={(id) => dismissedIds.push(id)} />);

      const toast = screen.getByRole('status');
      assert.ok(screen.getByText('Removed preset "U23 Midfielders"'));
      assert.equal(fakeTimers.timers.size, 0, 'Persistent action toast must not schedule a timer');

      // Hovering, focusing, and leaving must not start a timer or announce paused state
      fireEvent.pointerEnter(toast, { pointerType: 'mouse' });
      assert.equal(screen.queryByText('Message timer paused'), null);
      fireEvent.pointerLeave(toast, { pointerType: 'mouse' });
      fireEvent.focus(toast);
      assert.equal(screen.queryByText('Message timer paused'), null);
      fireEvent.blur(toast);
      assert.equal(
        fakeTimers.timers.size,
        0,
        'Resume must not start a timer when durationMs is null',
      );

      // Advance well past the former 10-second timeout
      act(() => {
        fakeTimers.advanceBy(30_000);
      });

      assert.deepEqual(dismissedIds, []);
      assert.ok(screen.getByRole('button', { name: 'Undo' }));
    } finally {
      fakeTimers.restore();
    }
  });

  test('action toast dismisses on Escape key press and stops listening once dismissed', () => {
    const dismissedIds: number[] = [];
    const undoMessage = feedback.undo('Deleted snapshot', () => {});

    const { rerender } = render(
      <FeedbackToast message={undoMessage} onDismiss={(id) => dismissedIds.push(id)} />,
    );

    // Non-Escape keys do not dismiss
    fireEvent.keyDown(window, { key: 'Enter' });
    assert.equal(dismissedIds.length, 0);

    // Escape dismisses the visible toast
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.deepEqual(dismissedIds, [undoMessage.id]);

    // Once unmounted/cleared, Escape no longer triggers dismissal
    rerender(<FeedbackToast message={null} onDismiss={(id) => dismissedIds.push(id)} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.deepEqual(dismissedIds, [undoMessage.id]);
  });

  test('action toast dismisses on Dismiss button click without running Undo', () => {
    const dismissedIds: number[] = [];
    let undoRuns = 0;
    const undoMessage = feedback.undo('Cleared checklist', () => {
      undoRuns += 1;
    });

    render(<FeedbackToast message={undoMessage} onDismiss={(id) => dismissedIds.push(id)} />);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));
    assert.deepEqual(dismissedIds, [undoMessage.id]);
    assert.equal(undoRuns, 0);
  });

  test('action toast dismisses and executes the action when Undo is clicked', async () => {
    const dismissedIds: number[] = [];
    let undoRuns = 0;
    const undoMessage = feedback.undo('Reset role overrides', () => {
      undoRuns += 1;
    });

    render(<FeedbackToast message={undoMessage} onDismiss={(id) => dismissedIds.push(id)} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    });

    assert.deepEqual(dismissedIds, [undoMessage.id]);
    assert.equal(undoRuns, 1);
  });

  test('non-actionable toast still auto-dismisses after its configured duration', () => {
    const fakeTimers = installFakeWindowTimers();
    try {
      const dismissedIds: number[] = [];
      const passiveMessage: FeedbackMessage = feedback.success('Backup exported');
      assert.equal(passiveMessage.durationMs, 5000);

      render(<FeedbackToast message={passiveMessage} onDismiss={(id) => dismissedIds.push(id)} />);

      assert.equal(fakeTimers.timers.size, 1);

      act(() => {
        fakeTimers.advanceBy(4999);
      });
      assert.deepEqual(dismissedIds, []);

      act(() => {
        fakeTimers.advanceBy(5000);
      });
      assert.deepEqual(dismissedIds, [passiveMessage.id]);
    } finally {
      fakeTimers.restore();
    }
  });

  test('R531/R707: rendered wrapper anchors mobile portrait toasts at bottom above --bottom-dock-offset alongside short-viewport and desktop-shell classes', () => {
    const undoMessage = feedback.undo('Removed preset "U23 Midfielders"', () => {});
    render(<FeedbackToast message={undoMessage} onDismiss={() => {}} />);

    const toastCard = screen.getByRole('status');
    const wrapper = toastCard.parentElement;
    assert.ok(wrapper);

    assert.ok(wrapper.classList.contains('top-auto'));
    assert.ok(
      wrapper.classList.contains(
        'bottom-[calc(max(var(--bottom-dock-offset,0px),env(safe-area-inset-bottom,0px))+0.75rem)]',
      ),
    );
    assert.ok(wrapper.classList.contains('transition-[bottom]'));
    assert.ok(wrapper.classList.contains('desktop-shell:top-auto'));
    assert.ok(
      wrapper.classList.contains(
        'desktop-shell:bottom-[calc(var(--bottom-dock-offset,0px)+3.75rem)]',
      ),
    );
    assert.ok(wrapper.classList.contains('short-viewport:top-auto'));
    assert.ok(
      wrapper.classList.contains(
        'short-viewport:bottom-[calc(max(var(--bottom-dock-offset,0px),env(safe-area-inset-bottom,0px))+0.75rem)]',
      ),
    );
    assert.ok(wrapper.classList.contains('short-viewport:justify-end'));
    assert.ok(wrapper.classList.contains('short-viewport:px-4'));
    assert.ok(toastCard.classList.contains('short-viewport:py-1.5'));

    const undoBtn = screen.getByRole('button', { name: 'Undo' });
    const dismissBtn = screen.getByRole('button', { name: 'Dismiss message' });
    assert.ok(undoBtn.classList.contains('min-h-[44px]'));
    assert.ok(dismissBtn.classList.contains('min-h-[44px]'));
    assert.ok(dismissBtn.classList.contains('min-w-[44px]'));
  });

  test('R793: FeedbackToastHost dismisses active undo toasts on session changes while preserving non-undo status toasts and blocking stale undo callbacks', async () => {
    let undoRuns = 0;

    const { rerender } = render(
      <WorkspaceSessionProvider isDemoMode={true} clubKey="club:demo-fc" sessionResetNonce={0}>
        <FeedbackToastHost />
      </WorkspaceSessionProvider>,
    );

    let capturedUndo: FeedbackMessage | null = null;
    act(() => {
      capturedUndo = feedback.undo('Deleted Demo shortlist', () => {
        undoRuns += 1;
      });
    });

    assert.ok(screen.getByText('Deleted Demo shortlist'));
    assert.ok(screen.getByRole('button', { name: 'Undo' }));
    const epochBefore = getUndoSessionEpoch();

    // Exiting Demo Mode bumps epoch and clears the undo toast immediately
    rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:demo-fc" sessionResetNonce={0}>
        <FeedbackToastHost />
      </WorkspaceSessionProvider>,
    );

    assert.equal(screen.queryByText('Deleted Demo shortlist'), null);
    assert.ok(getUndoSessionEpoch() > epochBefore);

    // Invoking the previously captured undo action is a no-op
    await act(async () => {
      await capturedUndo?.action?.run();
    });
    assert.equal(undoRuns, 0);

    // Non-undo status toasts are NOT dismissed by session transitions or dismissUndoFeedback
    act(() => {
      feedback.success('Loaded Real FC save');
    });
    assert.ok(screen.getByText('Loaded Real FC save'));

    act(() => {
      dismissUndoFeedback();
    });
    assert.ok(
      screen.getByText('Loaded Real FC save'),
      'Non-undo success toast must remain visible after undo dismissal',
    );

    // Switching clubKey or bumping sessionResetNonce also invalidates new undo toasts
    let clubAUndoRuns = 0;
    let clubAUndoMsg: FeedbackMessage | null = null;
    act(() => {
      clubAUndoMsg = feedback.undo('Deleted Club A item', () => {
        clubAUndoRuns += 1;
      });
    });
    assert.ok(screen.getByText('Deleted Club A item'));

    rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={0}>
        <FeedbackToastHost />
      </WorkspaceSessionProvider>,
    );
    assert.equal(screen.queryByText('Deleted Club A item'), null);
    await act(async () => {
      await clubAUndoMsg?.action?.run();
    });
    assert.equal(clubAUndoRuns, 0);

    let nonceUndoRuns = 0;
    let nonceUndoMsg: FeedbackMessage | null = null;
    act(() => {
      nonceUndoMsg = feedback.undo('Cleared Club B note', () => {
        nonceUndoRuns += 1;
      });
    });
    assert.ok(screen.getByText('Cleared Club B note'));

    rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:real-fc" sessionResetNonce={1}>
        <FeedbackToastHost />
      </WorkspaceSessionProvider>,
    );
    assert.equal(screen.queryByText('Cleared Club B note'), null);
    await act(async () => {
      await nonceUndoMsg?.action?.run();
    });
    assert.equal(nonceUndoRuns, 0);
  });

  test('R793: stale agent quote undo callback performs zero state or storage writes after session reset', async () => {
    const demoStorage = createMemoryStorage();
    const realStorage = createMemoryStorage();
    const emitted: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => emitted.push(msg));

    let latestHook!: ReturnType<typeof useRecruitmentDossierState>;
    function DossierHarness() {
      const session = useWorkspaceSession();
      latestHook = useRecruitmentDossierState(session);
      return null;
    }

    try {
      const { rerender } = render(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:demo"
          sessionResetNonce={0}
          storage={demoStorage}
        >
          <DossierHarness />
        </WorkspaceSessionProvider>,
      );

      act(() => {
        latestHook.saveAgentQuote({
          targetUid: 901,
          interest: 'interested',
          dealType: 'permanent',
          quotedWagePw: 4500,
          quotedFee: 250000,
          updatedAt: '2026-12-25',
        });
      });
      assert.ok(latestHook.agentQuotes['901']);

      act(() => {
        latestHook.clearAgentQuote(901, 'Demo Wonderkid');
      });
      assert.equal(latestHook.agentQuotes['901'], undefined);

      const undoMsg = [...emitted].reverse().find((m) => m.isUndo);
      assert.ok(undoMsg?.action?.run);

      // Exit Demo Mode -> switch to real session
      rerender(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:real"
          sessionResetNonce={1}
          storage={realStorage}
        >
          <DossierHarness />
        </WorkspaceSessionProvider>,
      );

      await act(async () => {
        await undoMsg.action?.run();
      });

      assert.equal(latestHook.agentQuotes['901'], undefined);
      assert.equal(realStorage.getItem(SHORTLIST_AGENT_QUOTES_KEY), null);
    } finally {
      unsubscribe();
    }
  });

  test('R793: stale transfer plan undo callback is a no-op after Demo Mode exit or session reset', async () => {
    const demoStorage = createMemoryStorage();
    const realStorage = createMemoryStorage();
    savePlanMoves(
      [
        {
          id: 'move-demo-1',
          kind: 'sign',
          playerId: null,
          playerName: 'Demo Signing',
          position: 'FWD',
          age: 22,
          wagePw: 2500,
          fee: 150000,
          note: null,
        },
      ],
      'club:demo',
      demoStorage,
    );

    const finance: PlanFinanceContext = {
      balance: 1_000_000,
      monthlyNet: 50_000,
      monthlyBurnRate: null,
      wagePayrollWeekly: 30_000,
      wageBudgetWeekly: 50_000,
      currencySymbol: '€',
      baselineRunwayMonths: 20,
      baselineRunwayLabel: '20m+',
    };

    const emitted: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => emitted.push(msg));

    try {
      const { rerender } = render(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:demo"
          sessionResetNonce={0}
          storage={demoStorage}
        >
          <TransferPlanSandbox squad={[]} finance={finance} />
        </WorkspaceSessionProvider>,
      );

      const clearBtn = screen.getByRole('button', { name: /Clear/i });
      fireEvent.click(clearBtn);
      const confirmClearBtn = screen.getByRole('button', { name: /Confirm clear/i });
      fireEvent.click(confirmClearBtn);
      assert.equal(loadPlanMoves('club:demo', demoStorage).length, 0);

      const undoMsg = [...emitted].reverse().find((m) => m.isUndo);
      assert.ok(undoMsg?.action?.run);

      rerender(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:demo"
          sessionResetNonce={1}
          storage={realStorage}
        >
          <TransferPlanSandbox squad={[]} finance={finance} />
        </WorkspaceSessionProvider>,
      );

      await act(async () => {
        await undoMsg.action?.run();
      });

      assert.equal(loadPlanMoves('club:demo', demoStorage).length, 0);
      assert.equal(loadPlanMoves('club:demo', realStorage).length, 0);
    } finally {
      unsubscribe();
    }
  });

  test('R793: mentoring reset undo performs zero writeClubMentoringPlan calls after switching clubs', async () => {
    const storage = createMemoryStorage();
    let setItemCalls = 0;
    const trackedStorage = {
      getItem: (key: string) => storage.getItem(key),
      setItem: (key: string, value: string) => {
        setItemCalls += 1;
        storage.setItem(key, value);
      },
      removeItem: (key: string) => storage.removeItem(key),
    };

    const makeMentoringPlayer = (
      id: string,
      name: string,
      age: number,
      position: string,
      personality: string,
      determination: number,
      leadership: number,
    ): PlayerRecord =>
      ({
        id,
        uid: Number(id.replace(/\D/g, '')) || 1,
        name,
        age,
        position,
        apps: '15',
        goals: 2,
        assists: 2,
        rating: 7.1,
        morale: 'Good',
        condition: 90,
        sharpness: 88,
        personality,
        attributes: {
          determination,
          leadership,
          workRate: 14,
          teamwork: 14,
          decisions: 13,
        },
      }) as unknown as PlayerRecord;

    const squad: PlayerRecord[] = [
      makeMentoringPlayer('p1', 'Veteran Mentor', 31, 'D (C)', 'Model Professional', 17, 16),
      makeMentoringPlayer('p2', 'Senior Guide', 29, 'D (C)', 'Resolute', 16, 15),
      makeMentoringPlayer('p3', 'Young Defender', 18, 'D (C)', 'Balanced', 11, 8),
      makeMentoringPlayer('p4', 'Academy Prospect', 19, 'M (C)', 'Fairly Ambitious', 12, 7),
    ];

    const alphaKey = normalizeMentoringClubKey('Alpha FC');
    writeClubMentoringPlan(trackedStorage, alphaKey, {
      updatedAt: '2026-12-25T00:00:00.000Z',
      groups: [
        {
          id: 'custom-1',
          label: 'Defenders',
          mentorIds: ['p1', 'p2'],
          menteeIds: ['p3'],
          applied: false,
        },
      ],
    });
    const writesBeforeReset = setItemCalls;

    const emitted: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => emitted.push(msg));

    try {
      const { rerender } = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:alpha"
          sessionResetNonce={0}
          storage={trackedStorage}
        >
          <MentoringOptimizerCard players={squad} clubName="Alpha FC" />
        </WorkspaceSessionProvider>,
      );

      // Enter edit mode, then click Reset to auto (two-step inline confirm)
      fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
      const resetBtn = screen.getByRole('button', { name: /Reset to auto/i });
      fireEvent.click(resetBtn);
      const confirmBtn = screen.getByRole('button', { name: /Confirm reset/i });
      fireEvent.click(confirmBtn);

      const undoMsg = [...emitted].reverse().find((m) => m.isUndo);
      assert.ok(undoMsg?.action?.run);
      const writesAfterReset = setItemCalls;
      assert.ok(writesAfterReset >= writesBeforeReset);

      // Switch to Club Beta
      rerender(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:beta"
          sessionResetNonce={1}
          storage={trackedStorage}
        >
          <MentoringOptimizerCard players={squad} clubName="Beta FC" />
        </WorkspaceSessionProvider>,
      );

      const writesBeforeStaleUndo = setItemCalls;
      await act(async () => {
        await undoMsg.action?.run();
      });

      assert.equal(
        setItemCalls,
        writesBeforeStaleUndo,
        'Stale mentoring undo must perform zero writes to targetStorage after club switch',
      );
      const storedRaw = trackedStorage.getItem(MENTORING_PLAN_STORAGE_KEY);
      assert.equal(
        storedRaw && JSON.parse(storedRaw).clubs?.[alphaKey],
        undefined,
        'Club Alpha mentoring plan must remain cleared after stale undo',
      );
    } finally {
      unsubscribe();
    }
  });
});
