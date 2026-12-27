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
import { AnalystChatFeed, buildMarkdownTableLabel } from './AnalystChatFeed';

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

  test('R551: strips citations from immediateClicks and followUpQuestions, filters empty items, preserves citations in footer, and renders # heading as h2 with bold-italic', () => {
    const askedPrompts: string[] = [];
    const turnsWithCitations: ChatTurnPayload[] = [
      {
        id: 'turn-r551',
        role: 'assistant',
        analysisMarkdown: [
          '# Matchday Verdict [Hub · Live Club Snapshot]',
          'Prioritise ***high-tempo transitions*** with `4-3-3 * DM`.',
        ].join('\n'),
        immediateClicks: [
          '1. Drop wingers to Tracking Winger ([Matches · Last Match Blueprint]).',
          '([Hub · Finances])',
        ],
        followUpQuestions: [
          'How should we rotate midfielders [Squad · Roster]?',
          '[Knowledge Base]',
        ],
        sourceCitations: ['Hub · Live Club Snapshot'],
      },
    ];

    const { container } = render(
      <AnalystChatFeed
        turns={turnsWithCitations}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={(prompt) => {
          askedPrompts.push(prompt);
        }}
        onCancel={() => {}}
      />,
    );

    // Single-hash heading renders as h2, never h1
    assert.equal(container.querySelectorAll('h1').length, 0);
    const h2 = container.querySelector('h2');
    assert.ok(h2);
    assert.equal(h2.textContent, 'Matchday Verdict');

    // Bold-italic renders nested <strong><em> and code span stays intact
    const boldItalic = container.querySelector('strong > em');
    assert.ok(boldItalic);
    assert.equal(boldItalic.textContent, 'high-tempo transitions');
    const codeEl = container.querySelector('code');
    assert.ok(codeEl);
    assert.equal(codeEl.textContent, '4-3-3 * DM');

    // Immediate clicks strip citations and omit citation-only entries
    const clickItems = container.querySelectorAll('ol li');
    assert.equal(clickItems.length, 1);
    assert.equal(clickItems[0].textContent, 'Drop wingers to Tracking Winger.');

    // Follow-up buttons strip citations, omit empty entries, and pass clean prompt to onAsk
    const followUpBtn = screen.getByRole('button', {
      name: 'How should we rotate midfielders?',
    });
    assert.equal(screen.queryByRole('button', { name: /Knowledge Base/ }), null);
    fireEvent.click(followUpBtn);
    assert.deepEqual(askedPrompts, ['How should we rotate midfielders?']);

    // Grounded-in footer preserves citations extracted from immediateClicks and followUpQuestions
    assert.ok(screen.getByText('Hub · Live Club Snapshot'));
    assert.ok(screen.getByText('Matches · Last Match Blueprint'));
    assert.ok(screen.getByText('Hub · Finances'));
    assert.ok(screen.getByText('Squad · Roster'));
    assert.ok(screen.getByText('Knowledge Base'));
  });

  test('R554: client fallback validation flags foreign currency when expectedCurrencySymbol is provided', () => {
    const cachedEuroTurn: ChatTurnPayload[] = [
      {
        id: 'turn-r554',
        role: 'assistant',
        analysisMarkdown: 'The club has €1.2M available for winter signings.',
      },
    ];

    const { rerender } = render(
      <AnalystChatFeed
        turns={cachedEuroTurn}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        expectedCurrencySymbol="£"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const notice = screen.getByText(/Notice:/);
    assert.match(notice.textContent ?? '', /foreign currency symbol "€"/);
    assert.match(notice.textContent ?? '', /active save currency is "£"/);

    // Matching currency symbol produces no foreign-currency warning
    rerender(
      <AnalystChatFeed
        turns={cachedEuroTurn}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        expectedCurrencySymbol="€"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    assert.equal(screen.queryByText(/Notice:/), null);
  });

  test('R609: renders fenced code blocks as scrollable pre/code and formats inline markdown in Immediate In-Game Actions', () => {
    const r609Turns: ChatTurnPayload[] = [
      {
        id: 'turn-r609',
        role: 'assistant',
        analysisMarkdown: [
          'Compare 4* starter vs 3* backup before switching.',
          '```text',
          '      ST',
          '  LW      RW',
          '```',
        ].join('\n'),
        immediateClicks: [
          '1. Set **Janssens** to `Tracking Winger` against *overlapping* full-backs [Matches · Last Match Blueprint]',
        ],
      },
    ];

    const { container } = render(
      <AnalystChatFeed
        turns={r609Turns}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const pre = container.querySelector('pre');
    assert.ok(pre, 'expected fenced code block to render inside <pre>');
    assert.match(pre.className, /overflow-x-auto/);
    assert.match(pre.className, /font-mono/);
    const code = pre.querySelector('code');
    assert.equal(code?.textContent, '      ST\n  LW      RW');

    const actionItem = container.querySelector('ol li');
    assert.ok(actionItem, 'expected Immediate In-Game Actions list item');
    assert.equal(actionItem.querySelector('strong')?.textContent, 'Janssens');
    assert.equal(actionItem.querySelector('code')?.textContent, 'Tracking Winger');
    assert.equal(actionItem.querySelector('em')?.textContent, 'overlapping');
    assert.equal(
      actionItem.textContent,
      'Set Janssens to Tracking Winger against overlapping full-backs',
    );
  });

  test('R810: merges client fallback prose/click/follow-up warnings when turn.accuracyWarnings already has a role-repair notice and deduplicates identical warnings', () => {
    const roleRepairNotice =
      'Dropped retired FM24 ipRole "Mezzala (Attack)" for Nathan Kaninda before applying squad updates.';
    const duplicateRetiredRoleWarning =
      'Mentioned retired FM24 role "Mezzala" — FM27 replaced legacy roles with separate In-Possession (IP) and Out-of-Possession (OOP) roles.';
    const turnsWithExistingWarnings: ChatTurnPayload[] = [
      {
        id: 'turn-r810',
        role: 'assistant',
        analysisMarkdown: 'Use a Mezzala in midfield and budget €500K for a winter signing.',
        immediateClicks: ['Check striker with CA 155 before extending his deal.'],
        followUpQuestions: ['Should we switch to a Trequartista next match?'],
        accuracyWarnings: [roleRepairNotice, duplicateRetiredRoleWarning],
      },
    ];

    render(
      <AnalystChatFeed
        turns={turnsWithExistingWarnings}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        expectedCurrencySymbol="£"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const notice = screen.getByText(/Notice:/);
    const noticeText = notice.textContent ?? '';
    assert.match(noticeText, /Dropped retired FM24 ipRole "Mezzala \(Attack\)"/);
    assert.match(noticeText, /Trequartista/);
    assert.match(noticeText, /raw numeric CA\/PA/);
    assert.match(noticeText, /foreign currency symbol "€"/);

    // Identical warning string from server/existing list and client check must appear only once
    const occurrences = noticeText.split(duplicateRetiredRoleWarning).length - 1;
    assert.equal(occurrences, 1, 'Expected duplicate accuracy warning to be deduplicated');
  });

  test('R830: renders nested bullets and nested numbers inside a single <ol>, <del> for strikethrough, and safe external links', () => {
    const richTurns: ChatTurnPayload[] = [
      {
        id: 'turn-r830-md',
        role: 'assistant',
        analysisMarkdown: [
          'Drop ~~legacy Mezzala~~ and read [FM27 Tactics](https://example.com/tactics) (not [Bad](javascript:alert(1))).',
          '',
          '1. Press high with *italic **bold** italic* timing',
          '  - Trigger on back-passes',
          '  - Lock the near touchline',
          '2. Manage rest defence using `expected_goals_for`',
          '  1. Keep DM central',
          '  2. Tuck weak-side full-back',
          '3. Close out the final 15 minutes',
        ].join('\n'),
      },
    ];

    const { container } = render(
      <AnalystChatFeed
        turns={richTurns}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const delEl = container.querySelector('del');
    assert.equal(delEl?.textContent, 'legacy Mezzala');

    const links = container.querySelectorAll('a');
    assert.equal(links.length, 1, 'Only safe https links should render as <a>');
    assert.equal(links[0].getAttribute('href'), 'https://example.com/tactics');
    assert.equal(links[0].getAttribute('target'), '_blank');
    assert.equal(links[0].getAttribute('rel'), 'noopener noreferrer');
    assert.match(container.textContent ?? '', /\[Bad\]\(javascript:alert\(1\)\)/);

    const topLevelOls = Array.from(container.querySelectorAll('ol')).filter(
      (ol) => !ol.parentElement?.closest('ol'),
    );
    assert.equal(topLevelOls.length, 1, 'Expected one outer <ol> containing nested child lists');
    const topItems = Array.from(topLevelOls[0].children).filter((el) => el.tagName === 'LI');
    assert.equal(topItems.length, 3);
    assert.ok(topItems[0].querySelector('ul'), 'First numbered item should contain nested <ul>');
    assert.ok(topItems[1].querySelector('ol'), 'Second numbered item should contain nested <ol>');
    assert.equal(topItems[2].getAttribute('value'), '3');
  });

  test('R865: renders nested formatting inside <del> and <a>, supports titled links and asymmetric triple emphasis, and flattens table labels', () => {
    const richTurns: ChatTurnPayload[] = [
      {
        id: 'turn-r865-md',
        role: 'assistant',
        analysisMarkdown:
          'Drop ~~**Mezzala**~~, open [**FM27 Guide**](https://example.com/guide "FM27 Title"), and read ***bold** and italic* plus ***italic* and bold**.',
      },
    ];

    const { container } = render(
      <AnalystChatFeed
        turns={richTurns}
        isSending={false}
        copiedId={null}
        displayManagerLabel="Manager"
        feedEndRef={createRef<HTMLDivElement>()}
        onCopyTurn={() => {}}
        onAsk={() => {}}
        onCancel={() => {}}
      />,
    );

    const delStrong = container.querySelector('del strong');
    assert.equal(delStrong?.textContent, 'Mezzala');

    const link = container.querySelector('a');
    assert.ok(link, 'Expected titled link to render as <a>');
    assert.equal(link.getAttribute('href'), 'https://example.com/guide');
    assert.equal(link.getAttribute('title'), 'FM27 Title');
    assert.equal(link.querySelector('strong')?.textContent, 'FM27 Guide');

    const renderedText = container.textContent ?? '';
    assert.equal(renderedText.includes('*'), false, 'Expected zero stray asterisks');
    assert.equal(renderedText.includes('~~'), false, 'Expected zero raw strikethrough markers');
    assert.equal(renderedText.includes('https://'), false, 'Expected zero leaked URLs');

    assert.equal(
      buildMarkdownTableLabel([
        '[**Role**](https://example.com/roles "FM27 Roles")',
        '~~**Legacy**~~',
        '***Fit** Score*',
      ]),
      'Role, Legacy, Fit Score',
    );
  });
});
