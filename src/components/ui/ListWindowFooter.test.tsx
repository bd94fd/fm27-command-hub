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
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { ListWindowFooter } from './ListWindowFooter';

describe('R956: ListWindowFooter', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders nothing when totalCount <= visibleCount', () => {
    const equalRender = render(
      <ListWindowFooter
        visibleCount={12}
        totalCount={12}
        pageSize={10}
        itemLabel="players"
        onShowMore={() => {}}
        onShowAll={() => {}}
      />,
    );
    assert.equal(equalRender.container.innerHTML, '');
    equalRender.unmount();

    const overRender = render(
      <ListWindowFooter
        visibleCount={15}
        totalCount={12}
        pageSize={10}
        itemLabel="players"
        onShowMore={() => {}}
        onShowAll={() => {}}
      />,
    );
    assert.equal(overRender.container.innerHTML, '');
  });

  test('shows exact remaining count and hides Show all on the final partial page', () => {
    let showMoreCalls = 0;
    let showAllCalls = 0;
    render(
      <ListWindowFooter
        visibleCount={25}
        totalCount={40}
        pageSize={35}
        itemLabel="players"
        onShowMore={() => {
          showMoreCalls += 1;
        }}
        onShowAll={() => {
          showAllCalls += 1;
        }}
      />,
    );

    assert.ok(screen.getByText('Showing 25 of 40 players'));
    assert.equal(screen.queryByRole('button', { name: /Show all/i }), null);

    const showMoreBtn = screen.getByRole('button', { name: 'Show 15 more' });
    assert.match(showMoreBtn.className, /min-h-\[44px\]/);
    assert.match(showMoreBtn.className, /desktop-shell:min-h-\[36px\]/);
    assert.match(showMoreBtn.className, /focus-visible:ring-2/);
    assert.match(showMoreBtn.className, /focus-visible:ring-emerald-500/);

    fireEvent.click(showMoreBtn);
    assert.equal(showMoreCalls, 1);
    assert.equal(showAllCalls, 0);
  });

  test('shows both Show {pageSize} more and Show all ({totalCount}) when remaining exceeds pageSize', () => {
    let showMoreCalls = 0;
    let showAllCalls = 0;
    render(
      <ListWindowFooter
        visibleCount={25}
        totalCount={90}
        pageSize={35}
        itemLabel="players"
        testId="squad-pagination"
        className="pt-2 border-t border-slate-800"
        onShowMore={() => {
          showMoreCalls += 1;
        }}
        onShowAll={() => {
          showAllCalls += 1;
        }}
      />,
    );

    const footer = screen.getByTestId('squad-pagination');
    assert.match(footer.className, /flex flex-wrap items-center justify-between gap-2/);
    assert.match(footer.className, /pt-2 border-t border-slate-800/);
    assert.ok(screen.getByText('Showing 25 of 90 players'));

    const showMoreBtn = screen.getByRole('button', { name: 'Show 35 more' });
    const showAllBtn = screen.getByRole('button', { name: 'Show all (90)' });
    assert.match(showAllBtn.className, /min-h-\[44px\]/);
    assert.match(showAllBtn.className, /desktop-shell:min-h-\[36px\]/);
    assert.match(showAllBtn.className, /focus-visible:ring-2/);
    assert.match(showAllBtn.className, /focus-visible:ring-emerald-500/);

    fireEvent.click(showMoreBtn);
    assert.equal(showMoreCalls, 1);
    assert.equal(showAllCalls, 0);

    fireEvent.click(showAllBtn);
    assert.equal(showMoreCalls, 1);
    assert.equal(showAllCalls, 1);
  });

  test('hides Show all when remaining equals pageSize exactly', () => {
    render(
      <ListWindowFooter
        visibleCount={30}
        totalCount={60}
        pageSize={30}
        itemLabel="matches in this chart list"
        onShowMore={() => {}}
        onShowAll={() => {}}
      />,
    );

    assert.ok(screen.getByText('Showing 30 of 60 matches in this chart list'));
    assert.ok(screen.getByRole('button', { name: 'Show 30 more' }));
    assert.equal(screen.queryByRole('button', { name: /Show all/i }), null);
  });
});
