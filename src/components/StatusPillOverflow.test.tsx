/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import type { PrioritizedStatusPill } from '../design/statusTokens';
import { StatusPillOverflow } from './StatusPillOverflow';

const SAMPLE_PILLS: readonly PrioritizedStatusPill[] = [
  {
    id: 'p1',
    label: 'INJ',
    compactLabel: 'I',
    ariaLabel: 'Currently injured',
    tone: 'critical',
    priority: 10,
  },
  {
    id: 'p2',
    label: 'Key Starter',
    ariaLabel: 'Key Starter',
    tone: 'positive',
    priority: 20,
  },
  {
    id: 'p3',
    label: 'Expiring',
    ariaLabel: 'Contract expires in 4 months',
    tone: 'warning',
    priority: 30,
  },
  {
    id: 'p4',
    label: 'Loan',
    ariaLabel: 'On loan from Brugge',
    detailLabel: 'Loan status',
    detailValue: 'On loan from Brugge',
    tone: 'info',
    priority: 40,
  },
];

describe('StatusPillOverflow interactive portals and layouts', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when pills and slots are empty', () => {
    const { container } = render(<StatusPillOverflow pills={[]} maxVisible={2} />);
    assert.equal(container.innerHTML, '');
  });

  test('opens desktop dialog portal on trigger click, stops propagation, and restores focus on close', () => {
    let parentClicks = 0;

    render(
      <div onClick={() => (parentClicks += 1)}>
        <StatusPillOverflow
          pills={SAMPLE_PILLS}
          maxVisible={2}
          size="sm"
          popoverAriaLabel="Sam Peeters status tags"
          leadingSlot={<span>Leading</span>}
          trailingSlot={<span>Trailing</span>}
        />
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Show 2 more status tags' });
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');

    fireEvent.click(trigger);
    assert.equal(parentClicks, 0, 'Trigger click must stopPropagation');
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');

    const dialog = screen.getByRole('dialog', { name: 'Sam Peeters status tags' });
    assert.ok(within(dialog).getByText('Loan status:'));
    assert.ok(within(dialog).getByText('On loan from Brugge'));
    assert.ok(within(dialog).getAllByText('Contract expires in 4 months').length >= 1);

    // Clicking inside the dialog should not bubble to parent
    fireEvent.click(dialog);
    assert.equal(parentClicks, 0);

    // Close button closes dialog and restores focus to trigger
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close Sam Peeters status tags' }));
    assert.equal(screen.queryByRole('dialog', { name: 'Sam Peeters status tags' }), null);
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(harness.document.activeElement, trigger);
  });

  test('renders narrow-viewport MobileSheetFrame portal and mobileTwoRow layout', () => {
    harness.cleanup();
    harness = createComponentTestHarness({
      width: 390,
      height: 844,
      matchMedia: (query) => query.includes('max-width'),
    });

    let parentClicks = 0;
    render(
      <div onClick={() => (parentClicks += 1)}>
        <StatusPillOverflow
          pills={SAMPLE_PILLS}
          maxVisible={3}
          mobileMaxVisible={1}
          mobileTwoRow
          desktopSingleRow
          popoverAriaLabel="Mobile status tags"
          leadingSlot={<span>Lead</span>}
          trailingSlot={<span>Trail</span>}
        />
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Show 3 more status tags' });
    fireEvent.click(trigger);
    assert.equal(parentClicks, 0);

    const sheet = screen.getByRole('dialog', { name: 'Mobile status tags' });
    assert.ok(within(sheet).getByText('On loan from Brugge'));

    fireEvent.click(sheet);
    assert.equal(parentClicks, 0);

    fireEvent.click(within(sheet).getByRole('button', { name: 'Close Mobile status tags' }));
    assert.equal(screen.queryByRole('dialog', { name: 'Mobile status tags' }), null);
  });

  test('allows the first mobileTwoRow pill row to wrap at 200% text scale while keeping sm:contents on desktop', () => {
    const { container } = render(
      <StatusPillOverflow
        pills={SAMPLE_PILLS}
        maxVisible={3}
        mobileMaxVisible={2}
        mobileTwoRow
        desktopSingleRow
        popoverAriaLabel="Mobile wrapping status tags"
        leadingSlot={<span data-testid="leading-pill">AM (R)</span>}
        trailingSlot={<span data-testid="trailing-pill">Meta 15.7</span>}
      />,
    );

    const leadingEl = screen.getByTestId('leading-pill');
    const firstRow = leadingEl.parentElement;
    assert.ok(firstRow, 'Expected first mobile row wrapper around leadingSlot');
    const firstRowTokens = firstRow.className.split(/\s+/);
    assert.ok(firstRowTokens.includes('flex-wrap'), 'First mobile row must wrap');
    assert.ok(firstRowTokens.includes('sm:contents'), 'First mobile row must preserve sm:contents');
    assert.ok(!firstRowTokens.includes('flex-nowrap'), 'First mobile row must not use flex-nowrap');
    assert.ok(
      !firstRowTokens.includes('overflow-hidden'),
      'First mobile row must not clip pills with overflow-hidden',
    );

    const outer = container.firstElementChild as HTMLElement | null;
    assert.ok(outer?.className.includes('sm:flex-nowrap'), 'desktopSingleRow stays preserved');
    const outerTokens = outer?.className.split(/\s+/) ?? [];
    assert.ok(
      outerTokens.includes('max-w-full'),
      'mobileTwoRow outer container must include max-w-full',
    );
    assert.ok(outerTokens.includes('min-w-0'), 'mobileTwoRow outer container must include min-w-0');
    assert.ok(firstRowTokens.includes('max-w-full'), 'First mobile row must include max-w-full');
    assert.ok(firstRowTokens.includes('min-w-0'), 'First mobile row must include min-w-0');
  });

  test('bounds default strip containers with max-w-full min-w-0 and allows wrapping on visible and overflow pills', () => {
    const longPills: readonly PrioritizedStatusPill[] = [
      {
        id: 'promote',
        label: 'Promote to Backup (Raheem Sterling, Leandro Trossard)',
        compactLabel: 'Promote to Backup',
        ariaLabel: 'Promote to Backup (Raheem Sterling, Leandro Trossard)',
        title: 'Promote to Backup (Raheem Sterling, Leandro Trossard)',
        tone: 'positive',
        priority: 10,
      },
      {
        id: 'surplus',
        label: 'Surplus To Requirements',
        ariaLabel: 'Surplus To Requirements',
        tone: 'neutral',
        priority: 20,
      },
    ];

    const { container } = render(
      <StatusPillOverflow pills={longPills} maxVisible={1} popoverAriaLabel="Long status tags" />,
    );

    const outer = container.firstElementChild as HTMLElement | null;
    const outerTokens = outer?.className.split(/\s+/) ?? [];
    assert.ok(
      outerTokens.includes('max-w-full'),
      'Default strip container must include max-w-full',
    );
    assert.ok(outerTokens.includes('min-w-0'), 'Default strip container must include min-w-0');

    const visiblePill = outer?.querySelector(
      'span[title="Promote to Backup (Raheem Sterling, Leandro Trossard)"]',
    ) as HTMLElement | null;
    assert.ok(visiblePill, 'Expected visible pill with full title preserved');
    const visiblePillTokens = visiblePill.className.split(/\s+/);
    assert.ok(visiblePillTokens.includes('max-w-full'));
    assert.ok(visiblePillTokens.includes('whitespace-normal'));
    assert.ok(visiblePillTokens.includes('break-words'));
    assert.ok(visiblePillTokens.includes('leading-snug'));
    assert.ok(visiblePillTokens.includes('sm:whitespace-nowrap'));
    assert.ok(!visiblePillTokens.includes('whitespace-nowrap'));

    fireEvent.click(screen.getByRole('button', { name: 'Show 1 more status tag' }));
    const dialog = screen.getByRole('dialog', { name: 'Long status tags' });
    const overflowPill = within(dialog).getByText('Surplus To Requirements');
    const overflowPillTokens = overflowPill.className.split(/\s+/);
    assert.ok(overflowPillTokens.includes('max-w-full'));
    assert.ok(overflowPillTokens.includes('whitespace-normal'));
    assert.ok(overflowPillTokens.includes('break-words'));
    assert.ok(overflowPillTokens.includes('leading-snug'));
    assert.ok(!overflowPillTokens.includes('whitespace-nowrap'));

    const overflowRow = overflowPill.parentElement;
    assert.ok(overflowRow, 'Expected overflow pill row wrapper');
    assert.ok(
      overflowRow.className.split(/\s+/).includes('flex-wrap'),
      'Overflow pill row wrapper must include flex-wrap',
    );
  });
});
