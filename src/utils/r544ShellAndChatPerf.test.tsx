/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React, { Profiler, useCallback, useRef, useState } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { FeedbackToastHost } from '../components/FeedbackToast';
import { emitFeedback } from './feedbackBus';
import {
  __resetBackgroundSyncForTests,
  setBackgroundSyncStatus,
} from '../components/shell/backgroundSync';
import { BackgroundSyncPill } from '../components/shell/BackgroundSyncPill';
import { AppMainContent } from '../components/shell/AppMainContent';
import { AppOverlays } from '../components/shell/AppOverlays';
import { areAutoSyncWorkspacePropsEqual, AutoSyncWorkspace } from '../components/AutoSyncWorkspace';
import { StaffDirectory } from '../components/StaffDirectory';
import { SquadAnalyticsTable } from '../components/SquadAnalyticsTable';
import { RecruitmentWorkspace } from '../components/RecruitmentWorkspace';
import { TacticalWarRoom } from '../components/TacticalWarRoom';
import { MatchLogArchive } from '../components/MatchLogArchive';
import { CommandPaletteModal } from '../components/CommandPaletteModal';
import { AnalystComposer, type AnalystComposerHandle } from '../components/analyst/AnalystComposer';
import { AnalystChatFeed } from '../components/analyst/AnalystChatFeed';
import { NextMatchBriefingCard } from '../components/analyst/NextMatchBriefingCard';
import { FmUploadProgressCard } from '../components/FmUploadProgressCard';
import type { ChatTurnPayload } from '../services/chatStorage';
import type { NextMatchBriefing } from '../utils/nextMatchBriefing';

const REACT_MEMO_TYPE = Symbol.for('react.memo');

function isMemoComponent(component: unknown): boolean {
  return (
    typeof component === 'object' &&
    component !== null &&
    (component as { $$typeof?: symbol }).$$typeof === REACT_MEMO_TYPE
  );
}

function makeAssistantTurn(index: number): ChatTurnPayload {
  return {
    id: `turn-${index}`,
    role: 'assistant',
    analysisMarkdown: [
      `## Matchday ${index + 1} Tactical Review`,
      '',
      `We dominated midfield zones with **62% possession** and *high counter-pressing intensity* [Player #${index + 1}].`,
      '',
      '| Metric | Value |',
      '| --- | --- |',
      `| xG | ${(1.4 + (index % 5) * 0.2).toFixed(2)} |`,
      `| PPDA | ${(8.2 + (index % 3) * 0.5).toFixed(1)} |`,
      '',
      '- Push wing-backs higher on transitions',
      '- Rotate central midfield at 65 minutes',
    ].join('\n'),
    sourceCitations: [`Matchday ${index + 1} Analytics`, `Squad Snapshot #${index + 1}`],
    followUpQuestions: [`How should we adjust for Matchday ${index + 2}?`],
  };
}

describe('R544: Shell transient state isolation and workspace memoization', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    __resetBackgroundSyncForTests();
  });

  afterEach(() => {
    __resetBackgroundSyncForTests();
    harness.cleanup();
  });

  test('shell containers, workspace roots, and analyst leaves are wrapped in React.memo', () => {
    const memoizedComponents: Array<[string, unknown]> = [
      ['AppMainContent', AppMainContent],
      ['AppOverlays', AppOverlays],
      ['BackgroundSyncPill', BackgroundSyncPill],
      ['FeedbackToastHost', FeedbackToastHost],
      ['AutoSyncWorkspace', AutoSyncWorkspace],
      ['StaffDirectory', StaffDirectory],
      ['SquadAnalyticsTable', SquadAnalyticsTable],
      ['RecruitmentWorkspace', RecruitmentWorkspace],
      ['TacticalWarRoom', TacticalWarRoom],
      ['MatchLogArchive', MatchLogArchive],
      ['CommandPaletteModal', CommandPaletteModal],
      ['AnalystComposer', AnalystComposer],
      ['AnalystChatFeed', AnalystChatFeed],
      ['NextMatchBriefingCard', NextMatchBriefingCard],
      ['FmUploadProgressCard', FmUploadProgressCard],
    ];

    for (const [name, comp] of memoizedComponents) {
      assert.equal(isMemoComponent(comp), true, `${name} should be wrapped in React.memo`);
    }
  });

  test('FeedbackToastHost emits and dismisses toasts without re-rendering sibling memoized workspaces', () => {
    let siblingRenders = 0;
    const SiblingWorkspace = React.memo(function SiblingWorkspace({ label }: { label: string }) {
      siblingRenders += 1;
      return <div data-testid="sibling-workspace">{label}</div>;
    });

    const view = render(
      <div>
        <SiblingWorkspace label="Squad Analytics" />
        <FeedbackToastHost />
      </div>,
    );

    assert.equal(siblingRenders, 1);
    assert.equal(view.container.querySelector('[role="status"]')?.textContent, '');

    act(() => {
      emitFeedback({ text: 'Saved tactic preset', tone: 'success' });
    });

    assert.equal(siblingRenders, 1, 'toast emission must not re-render sibling workspace');
    assert.match(view.container.textContent ?? '', /Saved tactic preset/);

    const dismissButton = view.container.querySelector(
      'button[aria-label="Dismiss message"]',
    ) as HTMLButtonElement | null;
    assert.ok(dismissButton, 'expected dismiss button on FeedbackToastHost');

    act(() => {
      fireEvent.click(dismissButton);
    });

    assert.equal(siblingRenders, 1, 'toast dismissal must not re-render sibling workspace');
    assert.equal(view.container.querySelector('[role="status"]')?.textContent, '');
  });

  test('BackgroundSyncPill updates from external store without re-rendering sibling memoized workspaces', () => {
    let siblingRenders = 0;
    const SiblingWorkspace = React.memo(function SiblingWorkspace({ label }: { label: string }) {
      siblingRenders += 1;
      return <div data-testid="sibling-workspace">{label}</div>;
    });

    let openedSync = 0;
    const view = render(
      <div>
        <SiblingWorkspace label="Recruitment" />
        <BackgroundSyncPill
          onOpenSync={() => {
            openedSync += 1;
          }}
        />
      </div>,
    );

    assert.equal(siblingRenders, 1);
    assert.doesNotMatch(view.container.textContent ?? '', /View Sync/);

    act(() => {
      setBackgroundSyncStatus({
        label: 'Extracting squad attributes (42%)',
        clubCoreReady: false,
        paused: false,
      });
    });

    assert.equal(siblingRenders, 1, 'background sync update must not re-render sibling workspace');
    assert.match(view.container.textContent ?? '', /Extracting squad attributes \(42%\)/);

    act(() => {
      setBackgroundSyncStatus({
        label: 'Finalising club history (88%)',
        clubCoreReady: true,
        paused: false,
      });
    });

    assert.equal(siblingRenders, 1, 'subsequent sync ticks must not re-render sibling workspace');
    assert.match(
      view.container.textContent ?? '',
      /Club core live — finishing in background: Finalising club history \(88%\)/,
    );

    act(() => {
      setBackgroundSyncStatus({
        label: 'Paused while tab hidden (88%)',
        clubCoreReady: false,
        paused: true,
      });
    });

    const resumeButton = view.container.querySelector('button');
    assert.ok(resumeButton, 'expected Resume button on paused BackgroundSyncPill');
    assert.equal(resumeButton.textContent?.trim(), 'Resume');
    act(() => {
      fireEvent.click(resumeButton);
    });
    assert.equal(openedSync, 1);

    act(() => {
      setBackgroundSyncStatus(null);
    });

    assert.equal(siblingRenders, 1);
    assert.doesNotMatch(view.container.textContent ?? '', /View Sync/);
  });

  test('areAutoSyncWorkspacePropsEqual skips hidden-tab reconciliation except for high-priority triggers', () => {
    const baseProps = {
      isActive: false,
      clubName: 'Arsenal',
      players: [],
      matches: [],
      pendingPrompt: null,
      externalFmFile: null,
      snapshotResetNonce: 1,
      isDemoMode: false,
    } as unknown as React.ComponentProps<typeof AutoSyncWorkspace>;

    // Unrelated prop updates while hidden -> skip reconciliation
    assert.equal(
      areAutoSyncWorkspacePropsEqual(baseProps, {
        ...baseProps,
        clubName: 'Updated Club',
        players: [{ id: 'p1' } as never],
      }),
      true,
    );

    // High-priority updates while hidden -> reconcile
    assert.equal(
      areAutoSyncWorkspacePropsEqual(baseProps, {
        ...baseProps,
        pendingPrompt: 'Review my press',
      }),
      false,
    );
    assert.equal(
      areAutoSyncWorkspacePropsEqual(baseProps, {
        ...baseProps,
        snapshotResetNonce: 2,
      }),
      false,
    );
    assert.equal(
      areAutoSyncWorkspacePropsEqual(baseProps, {
        ...baseProps,
        isDemoMode: true,
      }),
      false,
    );

    // Switching back to active tab -> reconcile with fresh props
    assert.equal(
      areAutoSyncWorkspacePropsEqual(baseProps, {
        ...baseProps,
        isActive: true,
      }),
      false,
    );
  });
});

describe('R544: Analyst composer isolation, timer isolation, and memoized chat turns', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('typing 20 characters in AnalystComposer triggers 0 re-renders of parent, AnalystChatFeed (40 turns), and NextMatchBriefingCard', () => {
    const fortyTurns = Array.from({ length: 40 }, (_, i) => makeAssistantTurn(i));
    let parentRenders = 0;
    let feedRenders = 0;
    let briefingRenders = 0;
    let submittedText = '';
    const refHolder: { current: AnalystComposerHandle | null } = { current: null };

    const briefing: NextMatchBriefing = {
      opponentName: 'Chelsea',
      competition: 'Premier League',
      venueLabel: 'Home',
      dateLabel: '14 Mar 2027',
      opponentStandingLabel: '3rd · 58 pts',
      suggestedPrompt: 'Prepare a tactical briefing for Chelsea (H)',
    };

    function TestAnalystWorkspace() {
      parentRenders += 1;
      const composerRef = useRef<AnalystComposerHandle | null>(null);
      const feedEndRef = useRef<HTMLDivElement | null>(null);
      const [copiedId] = useState<string | null>(null);

      const handleCopyTurn = useCallback(() => {}, []);
      const handleAsk = useCallback(() => {}, []);
      const handleSubmit = useCallback((e?: React.SubmitEvent<HTMLFormElement>) => {
        e?.preventDefault();
        submittedText = composerRef.current?.getValue() ?? '';
      }, []);
      const handleCancel = useCallback(() => {}, []);
      const handlePaste = useCallback(() => {}, []);
      const handleFilesSelected = useCallback(() => {}, []);
      const handleDecodeTargetChange = useCallback(() => {}, []);
      const handleFastSyncToggle = useCallback(() => {}, []);

      refHolder.current = composerRef.current;

      return (
        <div>
          <Profiler
            id="briefing"
            onRender={() => {
              briefingRenders += 1;
            }}
          >
            <NextMatchBriefingCard briefing={briefing} onAskAnalyst={handleAsk} />
          </Profiler>

          <Profiler
            id="chat-feed"
            onRender={() => {
              feedRenders += 1;
            }}
          >
            <AnalystChatFeed
              turns={fortyTurns}
              isSending={false}
              copiedId={copiedId}
              displayManagerLabel="Mikel Arteta"
              feedEndRef={feedEndRef}
              onCopyTurn={handleCopyTurn}
              onAsk={handleAsk}
              onCancel={handleCancel}
            />
          </Profiler>

          <AnalystComposer
            composerRef={composerRef}
            onSubmit={handleSubmit}
            isSending={false}
            isDecoding={false}
            hasLoadedSave={true}
            decodeTarget="local"
            onDecodeTargetChange={handleDecodeTargetChange}
            fastSync={false}
            onFastSyncToggle={handleFastSyncToggle}
            onFilesSelected={handleFilesSelected}
            onPasteButtonClick={handlePaste}
            onTextareaPaste={handlePaste}
            syncStatusLabel="Synced"
            syncStatusWarning={false}
          />
        </div>
      );
    }

    const view = render(<TestAnalystWorkspace />);

    assert.equal(parentRenders, 1);
    assert.equal(feedRenders, 1);
    assert.equal(briefingRenders, 1);

    const textarea = view.container.querySelector(
      '#analyst-chat-input',
    ) as HTMLTextAreaElement | null;
    assert.ok(textarea, 'expected #analyst-chat-input textarea');

    const phrase = 'Press high vs 4-2-3-1';
    let current = '';
    const startMs = performance.now();
    for (const ch of phrase) {
      current += ch;
      act(() => {
        fireEvent.change(textarea, { target: { value: current } });
      });
    }
    const elapsedMs = performance.now() - startMs;

    assert.equal(textarea.value, phrase);
    assert.equal(parentRenders, 1, 'keystrokes must not re-render parent workspace');
    assert.equal(feedRenders, 1, 'keystrokes must not re-render 40-turn AnalystChatFeed');
    assert.equal(briefingRenders, 1, 'keystrokes must not re-render NextMatchBriefingCard');
    assert.ok(
      elapsedMs < 500,
      `20 sequential keystrokes should stay fast (took ${elapsedMs.toFixed(1)}ms)`,
    );

    // Submit form and verify submitted text matches current composer value
    const form = textarea.closest('form');
    assert.ok(form, 'expected enclosing form');
    act(() => {
      fireEvent.submit(form);
    });
    assert.equal(submittedText, phrase);
  });

  test('AnalystComposer imperative handle supports programmatic setValue, getValue, and clear', () => {
    const composerRef = React.createRef<AnalystComposerHandle>();
    const view = render(
      <AnalystComposer
        composerRef={composerRef}
        onSubmit={(e) => e?.preventDefault()}
        isSending={false}
        isDecoding={false}
        hasLoadedSave={true}
        decodeTarget="local"
        onDecodeTargetChange={() => {}}
        fastSync={false}
        onFastSyncToggle={() => {}}
        onFilesSelected={() => {}}
        onPasteButtonClick={() => {}}
        onTextareaPaste={() => {}}
        syncStatusLabel="Synced"
        syncStatusWarning={false}
      />,
    );

    const textarea = view.container.querySelector('#analyst-chat-input') as HTMLTextAreaElement;
    assert.equal(composerRef.current?.getValue(), '');

    act(() => {
      composerRef.current?.setValue('Audit my squad depth at RB');
    });
    assert.equal(composerRef.current?.getValue(), 'Audit my squad depth at RB');
    assert.equal(textarea.value, 'Audit my squad depth at RB');

    act(() => {
      composerRef.current?.clear();
    });
    assert.equal(composerRef.current?.getValue(), '');
    assert.equal(textarea.value, '');
  });

  test('FmUploadProgressCard isolates 1-second decode timer ticks from sibling AnalystChatFeed', () => {
    const turns = Array.from({ length: 6 }, (_, i) => makeAssistantTurn(i));
    let feedRenders = 0;

    // Intercept window.setInterval so we can deterministically fire ticks
    const scheduledCallbacks: Array<() => void> = [];
    const origSetInterval = window.setInterval;
    const origClearInterval = window.clearInterval;
    let clearedCount = 0;

    window.setInterval = ((cb: TimerHandler) => {
      if (typeof cb === 'function') {
        scheduledCallbacks.push(cb as () => void);
      }
      return scheduledCallbacks.length;
    }) as unknown as typeof window.setInterval;
    window.clearInterval = (() => {
      clearedCount += 1;
    }) as unknown as typeof window.clearInterval;

    try {
      const feedEndRef = React.createRef<HTMLDivElement>();
      const noop = () => {};

      const activeStage = {
        stage: 'parse' as const,
        label: 'Extracting squad records',
        percent: 50,
        detail: 'Reading player profiles',
      };

      const view = render(
        <div>
          <FmUploadProgressCard
            stage={activeStage}
            clubCoreReady={false}
            wakeLockActive={false}
            onCancel={noop}
          />
          <Profiler
            id="sibling-feed"
            onRender={() => {
              feedRenders += 1;
            }}
          >
            <AnalystChatFeed
              turns={turns}
              isSending={false}
              copiedId={null}
              displayManagerLabel="Mikel Arteta"
              feedEndRef={feedEndRef}
              onCopyTurn={noop}
              onAsk={noop}
              onCancel={noop}
            />
          </Profiler>
        </div>,
      );

      assert.equal(feedRenders, 1);
      assert.equal(scheduledCallbacks.length, 1, 'timer interval should be registered');

      // Fire 3 one-second ticks
      act(() => {
        scheduledCallbacks[0]();
        scheduledCallbacks[0]();
        scheduledCallbacks[0]();
      });

      assert.equal(feedRenders, 1, 'timer ticks must not re-render sibling AnalystChatFeed');
      assert.match(view.container.textContent ?? '', /3s/);

      // Pause stage -> interval should be cleared
      view.rerender(
        <div>
          <FmUploadProgressCard
            stage={{ ...activeStage, paused: true }}
            clubCoreReady={false}
            wakeLockActive={false}
            onCancel={noop}
          />
          <Profiler
            id="sibling-feed"
            onRender={() => {
              feedRenders += 1;
            }}
          >
            <AnalystChatFeed
              turns={turns}
              isSending={false}
              copiedId={null}
              displayManagerLabel="Mikel Arteta"
              feedEndRef={feedEndRef}
              onCopyTurn={noop}
              onAsk={noop}
              onCancel={noop}
            />
          </Profiler>
        </div>,
      );

      assert.ok(clearedCount >= 1, 'pausing decode should clear the 1-second interval');
    } finally {
      window.setInterval = origSetInterval;
      window.clearInterval = origClearInterval;
    }
  });
});
