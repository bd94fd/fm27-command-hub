/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createRef } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { ChatTurnPayload } from '../../services/chatStorage';
import { AnalystChatFeed } from './AnalystChatFeed';

const SAMPLE_TURNS: ChatTurnPayload[] = [
  {
    id: 'turn-1',
    role: 'user',
    userText: 'How should we set up against a high press?',
  },
  {
    id: 'turn-2',
    role: 'assistant',
    analysisMarkdown: [
      '## Tactical Adjustments',
      '- Drop the DM into a **Half Back** role',
      '  - Supports centre-backs during first-phase build-up',
      '  - Opens passing lane to the right wing-back',
      '- Keep the striker on the shoulder',
      '',
      '1. Lower tempo slightly in the opening 15 minutes',
      '2. Target the space behind their aggressive full-backs',
    ].join('\n'),
  },
];

describe('AnalystChatFeed accessibility and semantic list rendering (R320)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders scroll container with role="log", aria-live="polite", aria-relevant="additions text", and aria-atomic="false"', () => {
    render(
      <AnalystChatFeed
        turns={SAMPLE_TURNS}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const logRegion = screen.getByRole('log');
    assert.equal(logRegion.getAttribute('aria-live'), 'polite');
    assert.equal(logRegion.getAttribute('aria-relevant'), 'additions text');
    assert.equal(logRegion.getAttribute('aria-atomic'), 'false');
  });

  test('mounts persistent StatusBanner live region for loading state and keeps Cancel outside the live status body', () => {
    let cancelClicks = 0;
    const { rerender } = render(
      <AnalystChatFeed
        turns={SAMPLE_TURNS}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {
          cancelClicks += 1;
        }}
      />,
    );

    // Persistent role="status" container is mounted before loading begins
    const idleStatus = screen.getByRole('status');
    assert.equal(idleStatus.getAttribute('aria-live'), 'polite');
    assert.equal(idleStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(idleStatus.textContent?.trim(), '');
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);

    // When sending starts, status message populates inside role="status" and Cancel stays outside
    rerender(
      <AnalystChatFeed
        turns={SAMPLE_TURNS}
        isSending={true}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {
          cancelClicks += 1;
        }}
      />,
    );

    const activeStatus = screen.getByRole('status');
    assert.match(activeStatus.textContent ?? '', /Analysing your club & preparing tactical advice/);
    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    assert.equal(
      activeStatus.contains(cancelButton),
      false,
      'Cancel button must stay outside the aria-atomic="true" status body',
    );
    fireEvent.click(cancelButton);
    assert.equal(cancelClicks, 1);
  });

  test('renders markdown bullet and numbered blocks as semantic <ul>, nested <ul>, <ol>, and <li> elements', () => {
    const { container } = render(
      <AnalystChatFeed
        turns={SAMPLE_TURNS}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const lists = container.querySelectorAll('ul');
    assert.equal(lists.length, 2, 'Expected outer <ul> and nested <ul> for indented sub-bullets');

    const outerUl = lists[0];
    const outerDirectItems = Array.from(outerUl.children).filter((el) => el.tagName === 'LI');
    assert.equal(outerDirectItems.length, 2);
    assert.match(outerDirectItems[0].textContent ?? '', /Drop the DM into a Half Back role/);
    assert.match(outerDirectItems[1].textContent ?? '', /Keep the striker on the shoulder/);

    // Nested <ul> is inside the first <li>
    const nestedUl = outerDirectItems[0].querySelector('ul');
    assert.ok(nestedUl, 'Nested <ul> must be a child of its parent <li>');
    const nestedItems = Array.from(nestedUl.children).filter((el) => el.tagName === 'LI');
    assert.equal(nestedItems.length, 2);
    assert.match(nestedItems[0].textContent ?? '', /Supports centre-backs/);
    assert.match(nestedItems[1].textContent ?? '', /Opens passing lane/);

    // Numbered list renders as semantic <ol> with <li> items
    const orderedLists = container.querySelectorAll('ol');
    assert.equal(orderedLists.length, 1);
    const orderedItems = Array.from(orderedLists[0].children).filter((el) => el.tagName === 'LI');
    assert.equal(orderedItems.length, 2);
    assert.match(orderedItems[0].textContent ?? '', /Lower tempo slightly/);
    assert.match(orderedItems[1].textContent ?? '', /Target the space behind/);
  });

  test('R492: fallback accuracy check validates immediateClicks and followUpQuestions when turn.accuracyWarnings is absent', () => {
    const turnsWithLeakyClick: ChatTurnPayload[] = [
      {
        id: 'turn-r492',
        role: 'assistant',
        analysisMarkdown: 'Keep a compact 4-3-3 shape and rotate tired wide players.',
        immediateClicks: ['Switch the midfielder to a Mezzala in possession.'],
        followUpQuestions: ['Should we check his CA 145 before renewing?'],
      },
    ];
    render(
      <AnalystChatFeed
        turns={turnsWithLeakyClick}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const notice = screen.getByText(/Notice:/);
    assert.match(notice.textContent ?? '', /Mezzala/);
    assert.match(notice.textContent ?? '', /raw numeric CA\/PA/);
  });
});
