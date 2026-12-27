/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R466 unit tests:
 * - Part A: WCAG 2.2 SC 2.5.3 Label in Name across CompareTrayToggle,
 *   MatchdayXgPulseRibbon, SharedTacticsPitchView, AnalystChatFeed, and
 *   InteractivePitchBuilder, plus assertLabelInName helper coverage.
 * - Part B: WCAG 2.2 SC 4.1.3 Status Messages across StatusBadge (opt-in live),
 *   SaveChroniclePanel, CompareTrayToggle, PlayerDetailModal, AutoSyncWorkspace,
 *   and persistent FeedbackToast live region.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createRef } from 'react';
import {
  act,
  assertLabelInName,
  createComponentTestHarness,
  fireEvent,
  getAccessibleName,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { ChatTurnPayload } from '../services/chatStorage';
import type { ShareV2TacticsPayload } from '../utils/shareSummary';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { CompareTrayToggle } from './CompareTrayToggle';
import { MatchdayXgPulseRibbon } from './charts/WageValueAndPulseCharts';
import { SharedTacticsPitchView } from './share/SharedTacticsPitchView';
import { AnalystChatFeed } from './analyst/AnalystChatFeed';
import { InteractivePitchBuilder } from './InteractivePitchBuilder';
import { StatusBadge } from './ui/StatusBadge';
import { FeedbackToast } from './FeedbackToast';
import { PlayerDetailModal } from './PlayerDetailModal';
import { AutoSyncWorkspace } from './AutoSyncWorkspace';
import {
  __resetFeedbackBusForTests,
  feedback,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: 'm1',
    eventNumber: 1,
    date: '15/09/2026',
    opponent: 'West Ham',
    venue: 'H',
    competition: 'Premier League',
    score: '2-1',
    result: 'W',
    xGFor: 2.15,
    xGAgainst: 0.9,
    possession: 58,
    shotsFor: '16 (7)',
    shotsAgainst: '8 (3)',
    cccFor: 3,
    cccAgainst: 1,
    passCompletion: 86,
    goalTimeline: '',
    potm: 'Jude Bellingham',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

describe('R466 Part A: Label in Name (WCAG 2.2 SC 2.5.3)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    __resetFeedbackBusForTests();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
    __resetFeedbackBusForTests();
  });

  test('assertLabelInName passes on matching labels and fails when aria-label omits visible text', () => {
    render(
      <div>
        <button type="button" data-testid="good-sr">
          <span>In Compare</span>
          <span className="sr-only"> — remove Jude Bellingham from the compare tray</span>
        </button>
        <button type="button" data-testid="good-single" aria-label="W — West Ham 2-1">
          W
        </button>
        <button
          type="button"
          data-testid="bad-mismatch"
          aria-label="Remove Jude Bellingham from the compare tray"
        >
          In Compare
        </button>
        <button type="button" data-testid="bad-single" aria-label="West Ham 2-1, xG diff +1.25">
          W
        </button>
      </div>,
    );

    const goodSr = assertLabelInName(screen.getByTestId('good-sr'), { requirePrefix: true });
    assert.equal(goodSr.visibleText, 'In Compare');
    assert.match(goodSr.accessibleName, /^In Compare/);

    const goodSingle = assertLabelInName(screen.getByTestId('good-single'), {
      requirePrefix: true,
    });
    assert.equal(goodSingle.visibleText, 'W');

    assert.throws(
      () => assertLabelInName(screen.getByTestId('bad-mismatch')),
      /Label in Name violation/,
    );
    assert.throws(
      () => assertLabelInName(screen.getByTestId('bad-single')),
      /Label in Name violation/,
    );
  });

  test('CompareTrayToggle keeps visible text at start of accessible name across + Compare, In Compare, and Tray full states, and keeps descriptive aria-label when iconOnly', () => {
    const players: PlayerRecord[] = [
      makeComponentPlayer({ id: 'p1', uid: 101, name: 'Jude Bellingham' }),
      makeComponentPlayer({ id: 'p2', uid: 102, name: 'Bukayo Saka' }),
      makeComponentPlayer({ id: 'p3', uid: 103, name: 'Declan Rice' }),
      makeComponentPlayer({ id: 'p4', uid: 104, name: 'Cole Palmer' }),
    ];

    render(
      <CompareTrayProvider>
        <div>
          {players.map((p) => (
            <div key={p.id} data-testid={`row-${p.id}`}>
              <CompareTrayToggle player={p} />
            </div>
          ))}
          <div data-testid="icon-only-row">
            <CompareTrayToggle player={players[3]} iconOnly />
          </div>
        </div>
      </CompareTrayProvider>,
    );

    const btn1 = screen.getByTestId('row-p1').querySelector('button')!;
    const btn2 = screen.getByTestId('row-p2').querySelector('button')!;
    const btn3 = screen.getByTestId('row-p3').querySelector('button')!;
    const btn4 = screen.getByTestId('row-p4').querySelector('button')!;
    const iconOnlyBtn = screen.getByTestId('icon-only-row').querySelector('button')!;

    // Default "+ Compare" state
    const initialCheck = assertLabelInName(btn1, { requirePrefix: true });
    assert.equal(initialCheck.visibleText, '+ Compare');
    assert.match(initialCheck.accessibleName, /Jude Bellingham/);

    // Icon-only retains explicit descriptive aria-label
    assert.equal(iconOnlyBtn.getAttribute('aria-label'), 'Add Cole Palmer to the compare tray');

    // Toggle first 3 players into tray -> "In Compare"
    fireEvent.click(btn1);
    const inTrayCheck = assertLabelInName(btn1, { requirePrefix: true });
    assert.equal(inTrayCheck.visibleText, 'In Compare');
    assert.match(inTrayCheck.accessibleName, /remove Jude Bellingham/i);

    fireEvent.click(btn2);
    fireEvent.click(btn3);

    // 4th player triggers "Tray full"
    fireEvent.click(btn4);
    const fullCheck = assertLabelInName(btn4, { requirePrefix: true });
    assert.equal(fullCheck.visibleText, 'Tray full');
    assert.match(fullCheck.accessibleName, /Cole Palmer/);
  });

  test('MatchdayXgPulseRibbon buttons include visible W/D/L result at the start of their accessible names', () => {
    const matches: MatchLogEntry[] = [
      makeMatch({
        id: 'm1',
        eventNumber: 1,
        opponent: 'West Ham',
        score: '2-1',
        result: 'W',
        xGFor: 2.1,
        xGAgainst: 0.8,
      }),
      makeMatch({
        id: 'm2',
        eventNumber: 2,
        opponent: 'Arsenal',
        score: '1-1',
        result: 'D',
        xGFor: 1.2,
        xGAgainst: 1.2,
      }),
      makeMatch({
        id: 'm3',
        eventNumber: 3,
        opponent: 'Liverpool',
        score: '0-2',
        result: 'L',
        xGFor: 0.7,
        xGAgainst: 2.4,
      }),
    ];

    const { container } = render(<MatchdayXgPulseRibbon matches={matches} />);
    const buttons = Array.from(container.querySelectorAll('button'));
    assert.equal(buttons.length, 3);

    for (const btn of buttons) {
      const result = assertLabelInName(btn, { requirePrefix: true });
      assert.match(result.accessibleName, /xG diff/);
    }
    assert.match(getAccessibleName(buttons[0]), /^W — West Ham 2-1, xG diff \+1\.30$/);
    assert.match(getAccessibleName(buttons[1]), /^D — Arsenal 1-1, xG diff \+0\.00$/);
    assert.match(getAccessibleName(buttons[2]), /^L — Liverpool 0-2, xG diff -1\.70$/);
  });

  test('SharedTacticsPitchView slot buttons keep visible text in accessible name across all phases and include full player and role context without duplicating single-word names', () => {
    const payload: ShareV2TacticsPayload = {
      v: 2,
      mode: 'tactics',
      club: 'Test FC',
      saveDate: '15/09/2026',
      created: '2026-09-15',
      f: '4-3-3 DM Wide',
      p: 'High Press 4-3-3',
      m: 'Positive',
      rd: 82,
      af: 86,
      slots: [
        {
          id: 'st-c',
          l: 'ST',
          n: 'Jude Bellingham',
          ip: 'Advanced Forward',
          oop: 'Pressing Forward',
          f: 89,
          if: 91,
          of: 87,
          s: 4.5,
        },
        {
          id: 'dm-c',
          l: 'DM',
          n: 'Rodri',
          ip: 'Deep-Lying Playmaker',
          oop: 'Anchor',
          f: 92,
          if: 93,
          of: 90,
          s: 5.0,
        },
      ],
      ti: { ip: [], oop: [], tr: [] },
    };

    render(<SharedTacticsPitchView payload={payload} onOpenOwnHub={() => {}} />);

    for (const tabLabel of ['Dual-Phase', 'In-Possession', 'Out-of-Possession']) {
      fireEvent.click(screen.getByRole('tab', { name: tabLabel }));

      const stBtn = screen.getByTestId('shared-pitch-slot-st-c');
      const stRes = assertLabelInName(stBtn, { requirePrefix: true });
      assert.match(stRes.accessibleName, /J\. Bellingham/);
      assert.match(stRes.accessibleName, /Jude Bellingham/);
      assert.match(stRes.accessibleName, /In-Possession Advanced Forward/);
      assert.match(stRes.accessibleName, /Out-of-Possession Pressing Forward/);

      const dmBtn = screen.getByTestId('shared-pitch-slot-dm-c');
      const dmRes = assertLabelInName(dmBtn, { requirePrefix: true });
      // Single-word name "Rodri" should not be repeated in sr-only suffix
      assert.equal(dmRes.accessibleName.match(/Rodri/g)?.length, 1);
      assert.match(dmRes.accessibleName, /In-Possession Deep-Lying Playmaker/);
      assert.match(dmRes.accessibleName, /Out-of-Possession Anchor/);
    }
  });

  test('AnalystChatFeed copy buttons keep Copy / Copied at the start of their accessible names across states', () => {
    const turns: ChatTurnPayload[] = [
      { id: 'u1', role: 'user', userText: 'How do we counter a back three?' },
      { id: 'a1', role: 'assistant', analysisMarkdown: 'Stretch their wing-backs wide.' },
    ];

    const { rerender } = render(
      <AnalystChatFeed
        turns={turns}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const userCopyBtn = screen.getByLabelText('Copy message');
    assertLabelInName(userCopyBtn, { requirePrefix: true });
    const assistantCopyBtn = screen.getByTitle('Copy this Analyst reply');
    assertLabelInName(assistantCopyBtn, { requirePrefix: true });

    // Switch user turn to Copied
    rerender(
      <AnalystChatFeed
        turns={turns}
        isSending={false}
        copiedId="u1"
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const copiedUserBtn = screen.getByLabelText('Copied message');
    const copiedRes = assertLabelInName(copiedUserBtn, { requirePrefix: true });
    assert.equal(copiedRes.visibleText, 'Copied');
    assert.equal(copiedRes.accessibleName, 'Copied message');

    // Switch assistant turn to Copied
    rerender(
      <AnalystChatFeed
        turns={turns}
        isSending={false}
        copiedId="a1"
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const copiedAssistantBtn = screen.getByTitle('Copy this Analyst reply');
    const copiedAssistantRes = assertLabelInName(copiedAssistantBtn, { requirePrefix: true });
    assert.equal(copiedAssistantRes.visibleText, 'Copied');
  });

  test('InteractivePitchBuilder swap-mode target tiles preserve visible slot text and include full player name and swap instruction in accessible name', () => {
    const players = makeComponentSquad();
    render(
      <InteractivePitchBuilder
        players={players}
        activeShape="4-3-3 DM Wide"
        customSlots={[]}
        applyToAnalystOnly={false}
        onChangeShape={() => {}}
        onChangeCustomSlots={() => {}}
        onChangeApplyToAnalystOnly={() => {}}
      />,
    );

    // Enable swap mode
    const swapToggle = Array.from(harness.document.querySelectorAll('button')).find((b) =>
      /Swap/i.test(b.textContent || ''),
    );
    assert.ok(swapToggle, 'Expected a Swap mode toggle button');
    fireEvent.click(swapToggle);

    const pitchTiles = Array.from(
      harness.document.querySelectorAll('button[data-pitch-slot-id]'),
    ) as HTMLButtonElement[];
    assert.ok(pitchTiles.length >= 2, 'Expected at least 2 pitch slot tiles');

    // Select first tile as swap source
    fireEvent.click(pitchTiles[0]);

    // Every non-source tile must pass Label in Name with visible text at the start and include swap instruction
    for (const tile of pitchTiles.slice(1)) {
      const res = assertLabelInName(tile, { requirePrefix: true });
      assert.match(res.accessibleName, /Swap with /);
    }
  });
});

describe('R466 Part B: Inline status updates screen reader announcements (WCAG 2.2 SC 4.1.3)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    __resetFeedbackBusForTests();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
    __resetFeedbackBusForTests();
  });

  test('StatusBadge omits live attributes by default, renders sr-only text for static ariaLabel, and preserves role="status" + aria-label when live is true', () => {
    render(
      <div>
        <StatusBadge tone="neutral" data-testid="static-badge">
          Static
        </StatusBadge>
        <StatusBadge
          tone="critical"
          ariaLabel="Suspended for 2 matches"
          title="Red card suspension"
          data-testid="static-labeled-badge"
        >
          Banned (2m)
        </StatusBadge>
        <StatusBadge tone="positive" live data-testid="live-badge">
          Saved
        </StatusBadge>
        <StatusBadge
          tone="positive"
          live
          ariaLabel="Save status: Saved"
          data-testid="live-labeled-badge"
        >
          Saved
        </StatusBadge>
      </div>,
    );

    const staticBadge = screen.getByTestId('static-badge');
    assert.equal(staticBadge.getAttribute('role'), null);
    assert.equal(staticBadge.getAttribute('aria-live'), null);
    assert.equal(staticBadge.getAttribute('aria-atomic'), null);
    assert.equal(staticBadge.getAttribute('aria-label'), null);
    assert.equal(staticBadge.querySelector('.sr-only'), null);

    const staticLabeled = screen.getByTestId('static-labeled-badge');
    assert.equal(staticLabeled.getAttribute('role'), null);
    assert.equal(staticLabeled.getAttribute('aria-live'), null);
    assert.equal(staticLabeled.getAttribute('aria-atomic'), null);
    assert.equal(staticLabeled.getAttribute('aria-label'), null);
    assert.equal(staticLabeled.getAttribute('title'), 'Red card suspension');
    assert.equal(staticLabeled.querySelector('[aria-hidden="true"]')?.textContent, 'Banned (2m)');
    assert.equal(staticLabeled.querySelector('.sr-only')?.textContent, 'Suspended for 2 matches');

    const liveBadge = screen.getByTestId('live-badge');
    assert.equal(liveBadge.getAttribute('role'), 'status');
    assert.equal(liveBadge.getAttribute('aria-live'), 'polite');
    assert.equal(liveBadge.getAttribute('aria-atomic'), 'true');

    const liveLabeled = screen.getByTestId('live-labeled-badge');
    assert.equal(liveLabeled.getAttribute('role'), 'status');
    assert.equal(liveLabeled.getAttribute('aria-live'), 'polite');
    assert.equal(liveLabeled.getAttribute('aria-atomic'), 'true');
    assert.equal(liveLabeled.getAttribute('aria-label'), 'Save status: Saved');
    assert.equal(liveLabeled.querySelector('.sr-only'), null);
  });

  test('CompareTrayToggle emits feedback.info when compare tray is full in both default and iconOnly modes', () => {
    const received: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => received.push(msg));
    try {
      const players: PlayerRecord[] = [
        makeComponentPlayer({ id: 'p1', uid: 201, name: 'Player One' }),
        makeComponentPlayer({ id: 'p2', uid: 202, name: 'Player Two' }),
        makeComponentPlayer({ id: 'p3', uid: 203, name: 'Player Three' }),
        makeComponentPlayer({ id: 'p4', uid: 204, name: 'Player Four' }),
      ];

      render(
        <CompareTrayProvider>
          <div>
            {players.map((p) => (
              <div key={p.id} data-testid={`tray-${p.id}`}>
                <CompareTrayToggle player={p} />
              </div>
            ))}
            <div data-testid="tray-icon-only">
              <CompareTrayToggle player={players[3]} iconOnly />
            </div>
          </div>
        </CompareTrayProvider>,
      );

      fireEvent.click(screen.getByTestId('tray-p1').querySelector('button')!);
      fireEvent.click(screen.getByTestId('tray-p2').querySelector('button')!);
      fireEvent.click(screen.getByTestId('tray-p3').querySelector('button')!);
      assert.equal(received.length, 0);

      // 4th player in default mode
      fireEvent.click(screen.getByTestId('tray-p4').querySelector('button')!);
      assert.equal(received.length, 1);
      assert.equal(received[0].tone, 'info');
      assert.match(received[0].text, /3 players/i);

      // 4th player in iconOnly mode
      fireEvent.click(screen.getByTestId('tray-icon-only').querySelector('button')!);
      assert.equal(received.length, 2);
      assert.equal(received[1].tone, 'info');
      assert.match(received[1].text, /3 players/i);
    } finally {
      unsubscribe();
    }
  });

  test('PlayerDetailModal emits feedback.error when PNG export fails and feedback.success when PNG export succeeds', async () => {
    const received: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => received.push(msg));
    const player = makeComponentPlayer({ id: 'exp-1', name: 'Jude Bellingham' });

    const canvasProto = harness.window.HTMLCanvasElement.prototype;
    const origGetContext = canvasProto.getContext;
    const origToDataURL = canvasProto.toDataURL;

    try {
      render(
        <CompareTrayProvider>
          <PlayerDetailModal
            player={player}
            squadPlayers={[player]}
            shortlists={[]}
            isManagedClubPlayer
            onClose={() => {}}
            onAddRecruitment={() => {}}
            onAddToShortlist={() => {}}
          />
        </CompareTrayProvider>,
      );

      const exportBtn = screen.getAllByTitle('Export 1-Click Shareable FM27 Player Card (PNG)')[0];

      // 1. Failure path: canvas 2D context returns null
      Object.defineProperty(canvasProto, 'getContext', {
        value: () => null,
        configurable: true,
        writable: true,
      });
      fireEvent.click(exportBtn);

      await waitFor(() => {
        assert.equal(received.length, 1);
      });
      assert.equal(received[0].tone, 'error');
      assert.match(received[0].text, /Could not export player card PNG for Jude Bellingham/);

      // 2. Success path: stub 2D canvas context & toDataURL
      const noop = () => {};
      const stubCtx = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        fillRect: noop,
        strokeRect: noop,
        fillText: noop,
        beginPath: noop,
        moveTo: noop,
        lineTo: noop,
        stroke: noop,
        createLinearGradient: () => ({ addColorStop: noop }),
      };
      Object.defineProperty(canvasProto, 'getContext', {
        value: () => stubCtx,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(canvasProto, 'toDataURL', {
        value: () => 'data:image/png;base64,iVBORw0KGgo=',
        configurable: true,
        writable: true,
      });

      fireEvent.click(exportBtn);

      await waitFor(() => {
        assert.equal(received.length, 2);
      });
      assert.equal(received[1].tone, 'success');
      assert.match(received[1].text, /Exported player card PNG for Jude Bellingham/);
      assert.ok(screen.getAllByText('PNG Exported').length >= 1);
    } finally {
      Object.defineProperty(canvasProto, 'getContext', {
        value: origGetContext,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(canvasProto, 'toDataURL', {
        value: origToDataURL,
        configurable: true,
        writable: true,
      });
      unsubscribe();
    }
  });

  test('AutoSyncWorkspace emits feedback.success when copying user or assistant chat messages without moving focus', async () => {
    const received: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => received.push(msg));
    try {
      harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
      harness.fetchStub.respondJson('/api/fm27/tactical-chat', {
        analysisMarkdown: 'Press their left-back aggressively.',
        immediateClicks: ['Tactics -> Out of Possession -> Trigger Press'],
      });

      render(
        <AutoSyncWorkspace
          matches={[]}
          players={[makeComponentPlayer()]}
          currentSaveDate="15/09/2026"
          panel="analyst"
          onAddMatch={() => {}}
        />,
      );

      const input = screen.getByLabelText('Message your FM27 Tactical Analyst');
      fireEvent.change(input, { target: { value: 'How do we press their back four?' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

      await waitFor(
        () => {
          assert.ok(screen.getByTitle('Copy this Analyst reply'));
        },
        { timeout: 4000 },
      );

      // Copy assistant reply
      const copyReplyBtn = screen.getByTitle('Copy this Analyst reply');
      copyReplyBtn.focus();
      fireEvent.click(copyReplyBtn);

      await waitFor(() => {
        assert.ok(received.some((m) => m.tone === 'success' && /Copied message/i.test(m.text)));
      });
      assert.equal(harness.document.activeElement, copyReplyBtn);

      // Copy user message
      const copyUserBtn = screen.getByLabelText('Copy message');
      copyUserBtn.focus();
      fireEvent.click(copyUserBtn);

      await waitFor(() => {
        assert.equal(
          received.filter((m) => m.tone === 'success' && /Copied message/i.test(m.text)).length,
          2,
        );
      });
      assert.equal(harness.document.activeElement, copyUserBtn);
    } finally {
      unsubscribe();
    }
  });

  test('FeedbackToast keeps its live region mounted when empty and announces status and alert transitions without stealing focus', () => {
    const focusAnchor = harness.document.createElement('button');
    focusAnchor.textContent = 'Keep focus';
    harness.document.body.appendChild(focusAnchor);
    focusAnchor.focus();

    const { rerender } = render(<FeedbackToast message={null} onDismiss={() => {}} />);

    // Live region container stays mounted in DOM even when message is null
    const emptyRegion = screen.getByRole('status');
    assert.equal(emptyRegion.getAttribute('aria-live'), 'polite');
    assert.equal(emptyRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(emptyRegion.textContent?.trim(), '');
    assert.equal(harness.document.activeElement, focusAnchor);

    // Polite success message populates the already-mounted live region without moving focus
    const successMsg = feedback.success('Copied message to clipboard.');
    rerender(<FeedbackToast message={successMsg} onDismiss={() => {}} />);
    const politeRegion = screen.getByRole('status');
    assert.equal(politeRegion, emptyRegion);
    assert.match(politeRegion.textContent ?? '', /Copied message to clipboard\./);
    assert.equal(harness.document.activeElement, focusAnchor);

    // Assertive error message switches role to alert and aria-live to assertive without moving focus
    const errorMsg = feedback.error('Could not export player card PNG.');
    rerender(<FeedbackToast message={errorMsg} onDismiss={() => {}} />);
    const alertRegion = screen.getByRole('alert');
    assert.equal(alertRegion, emptyRegion);
    assert.equal(alertRegion.getAttribute('aria-live'), 'assertive');
    assert.match(alertRegion.textContent ?? '', /Could not export player card PNG\./);
    assert.equal(harness.document.activeElement, focusAnchor);

    act(() => {
      focusAnchor.remove();
    });
  });
});
