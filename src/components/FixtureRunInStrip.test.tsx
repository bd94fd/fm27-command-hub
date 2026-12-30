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
} from '../test/domTestHarness';
import { FixtureRunInStrip } from './FixtureRunInStrip';
import { buildFixtureRunInSummary, type FixtureRunInSummary } from '../utils/fixtureRunIn';

describe('R526 FixtureRunInStrip accessibility and list semantics', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders a keyboard-focusable scroll region wrapping a semantic ul/li list with sr-only rest-day text', () => {
    const summary = buildFixtureRunInSummary(
      [
        {
          dateIso: '2027-03-14',
          dateDmy: '14/03/2027',
          competitionId: 11,
          competition: 'Premier League',
          opponent: 'Arsenal',
          venue: 'A',
        },
        {
          dateIso: '2027-03-17',
          dateDmy: '17/03/2027',
          competitionId: 99,
          competition: 'FA Cup',
          opponent: 'Newcastle',
          venue: 'H',
        },
        {
          dateIso: '2027-03-22',
          dateDmy: '22/03/2027',
          competitionId: 11,
          competition: 'Premier League',
          opponent: 'Chelsea',
          venue: 'H',
        },
      ],
      {
        competitionId: 11,
        competitionName: 'Premier League',
        totalTeams: 20,
        rows: [
          {
            position: 1,
            clubName: 'Arsenal',
            clubUid: 102,
            played: 28,
            won: 20,
            drawn: 5,
            lost: 3,
            goalsFor: 60,
            goalsAgainst: 22,
            goalDifference: 38,
            points: 65,
            form: ['W', 'W', 'D', 'W', 'W'],
          },
          {
            position: 6,
            clubName: 'Chelsea',
            clubUid: 103,
            played: 28,
            won: 14,
            drawn: 7,
            lost: 7,
            goalsFor: 44,
            goalsAgainst: 31,
            goalDifference: 13,
            points: 49,
            form: ['W', 'L', 'W', 'D', 'W'],
          },
        ],
      },
    );

    const { container } = render(<FixtureRunInStrip summary={summary} />);

    // Focusable horizontal scroll region with swipe exclusion and inset focus outline
    const region = screen.getByRole('region', { name: 'Upcoming fixtures run-in' });
    assert.equal(region.getAttribute('tabindex'), '0');
    assert.equal(region.getAttribute('data-swipe-ignore'), 'true');
    assert.match(region.className, /\boverflow-x-auto\b/);
    assert.match(region.className, /\bpb-1\.5\b/);
    assert.match(region.className, /\bfocus-visible:outline-offset-\[-2px\]/);

    // Semantic ul/li structure with zero non-li direct children
    const list = region.querySelector('ul');
    assert.ok(list, 'Expected a semantic <ul> inside the scroll region');
    assert.match(list.className, /\blist-none\b/);
    const directChildren = Array.from<Element>(list.children);
    assert.equal(directChildren.length, 3);
    for (const child of directChildren) {
      assert.equal(child.tagName, 'LI');
    }

    // Inner cards retain data-testid and omit redundant role="listitem"
    for (let idx = 0; idx < 3; idx += 1) {
      const card = screen.getByTestId(`fixture-run-in-card-${idx}`);
      assert.equal(card.getAttribute('role'), null);
      assert.equal(card.closest('li'), directChildren[idx]);
    }
    assert.equal(container.querySelectorAll('[role="list"]').length, 0);
    assert.equal(container.querySelectorAll('[role="listitem"]').length, 0);

    // No generic roleless element carries aria-label
    const labelledElements = Array.from<Element>(container.querySelectorAll('[aria-label]'));
    assert.equal(labelledElements.length, 1);
    assert.equal(labelledElements[0], region);
    for (const el of labelledElements) {
      assert.ok(
        el.getAttribute('role'),
        `Element <${el.tagName.toLowerCase()}> with aria-label must have an explicit semantic role`,
      );
    }

    // First item has no connector or sr-only rest text
    assert.equal(directChildren[0].querySelector('.sr-only'), null);

    // Subsequent items hide decorative connector/badge and provide sr-only rest-day text
    const srOnlyTexts = Array.from<Element>(list.querySelectorAll('.sr-only')).map((el) =>
      (el.textContent ?? '').trim(),
    );
    assert.deepEqual(srOnlyTexts, ['3 days rest before Newcastle', '5 days rest before Chelsea']);

    const hiddenRestBadges = Array.from<Element>(
      list.querySelectorAll('span[aria-hidden="true"]'),
    ).map((el) => (el.textContent ?? '').trim());
    assert.deepEqual(hiddenRestBadges, ['3d rest', '5d']);

    const hiddenConnectorLines = list.querySelectorAll('div[aria-hidden="true"]');
    assert.equal(hiddenConnectorLines.length, 2);

    // Ensure sr-only spans cannot escape the horizontal scroll container and expand mobile viewport width
    assert.ok(region.classList.contains('relative'));
    assert.ok(region.classList.contains('min-w-0'));
    assert.ok(region.classList.contains('max-w-full'));
    for (const itemEl of directChildren) {
      assert.ok(itemEl.classList.contains('relative'));
    }
  });

  test('omits rest-day badge and sr-only text when restDaysFromPrev is null', () => {
    const summary: FixtureRunInSummary = {
      items: [
        {
          index: 0,
          dateIso: null,
          dateDmy: null,
          dateLabel: '--',
          competitionId: 11,
          competition: 'Premier League',
          competitionShort: 'PL',
          opponent: 'Arsenal',
          opponentClubUid: null,
          venue: 'H',
          restDaysFromPrev: null,
          isCongested: false,
          opponentRank: 2,
          opponentPoints: 60,
          opponentPlayed: 28,
          opponentGoalDiff: 30,
          opponentPpg: 2.14,
          difficultyTier: 'Top 4',
        },
        {
          index: 1,
          dateIso: null,
          dateDmy: null,
          dateLabel: '--',
          competitionId: 11,
          competition: 'Premier League',
          competitionShort: 'PL',
          opponent: 'Liverpool',
          opponentClubUid: null,
          venue: 'A',
          restDaysFromPrev: null,
          isCongested: false,
          opponentRank: 1,
          opponentPoints: 64,
          opponentPlayed: 28,
          opponentGoalDiff: 35,
          opponentPpg: 2.29,
          difficultyTier: 'Top 4',
        },
      ],
      congestedCount: 0,
      hasCongestion: false,
      averageOpponentPpg: 2.22,
      top4Count: 2,
      cupOrNonLeagueCount: 0,
    };

    const { container } = render(<FixtureRunInStrip summary={summary} compact />);

    assert.ok(screen.getByTestId('match-log-upcoming-run-in'));
    assert.equal(container.querySelectorAll('.sr-only').length, 0);
    assert.equal(container.querySelectorAll('span[aria-hidden="true"]').length, 0);
    assert.equal(container.querySelectorAll('div[aria-hidden="true"]').length, 1);
  });

  test('returns null when summary has no fixtures', () => {
    const emptySummary = buildFixtureRunInSummary([]);
    const { container } = render(<FixtureRunInStrip summary={emptySummary} />);
    assert.equal(container.innerHTML, '');
  });

  test('R909: collapsible mode defaults to a single-row summary strip with aria-expanded="false" and reveals cards on click', () => {
    const summary = buildFixtureRunInSummary(
      [
        {
          dateIso: '2027-03-14',
          dateDmy: '14/03/2027',
          competitionId: 11,
          competition: 'Premier League',
          opponent: 'Arsenal',
          venue: 'A',
        },
        {
          dateIso: '2027-03-17',
          dateDmy: '17/03/2027',
          competitionId: 99,
          competition: 'FA Cup',
          opponent: 'Newcastle',
          venue: 'H',
        },
      ],
      {
        competitionId: 11,
        competitionName: 'Premier League',
        totalTeams: 20,
        rows: [
          {
            position: 1,
            clubName: 'Arsenal',
            clubUid: 102,
            played: 28,
            won: 20,
            drawn: 5,
            lost: 3,
            goalsFor: 60,
            goalsAgainst: 22,
            goalDifference: 38,
            points: 65,
            form: ['W', 'W', 'D', 'W', 'W'],
          },
        ],
      },
    );

    render(<FixtureRunInStrip summary={summary} compact collapsible headingLevel={2} />);

    const section = screen.getByTestId('match-log-upcoming-run-in');
    assert.match(section.textContent ?? '', /Upcoming Run-In \(2\)/);
    assert.match(section.textContent ?? '', /Arsenal/);
    assert.match(section.textContent ?? '', /Newcastle/);
    assert.match(section.textContent ?? '', /Avg 2\.32 PPG/);
    assert.match(section.textContent ?? '', /1 Congested Turnaround/);
    assert.equal(screen.queryByTestId('fixture-run-in-card-0'), null);

    const toggle = screen.getByRole('button', { name: /Expand Run-In/i });
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');

    fireEvent.click(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.match(toggle.textContent ?? '', /Hide Run-In/);
    assert.ok(screen.getByTestId('fixture-run-in-card-0'));
    assert.ok(screen.getByTestId('fixture-run-in-card-1'));
  });

  test('bounds header flex groups for mobile reflow while scoping shrink-0 to desktop and keeping 44px toggle', () => {
    const summary = buildFixtureRunInSummary(
      [
        {
          dateIso: '2027-03-14',
          dateDmy: '14/03/2027',
          competitionId: 11,
          competition: 'Premier League',
          opponent: 'Arsenal',
          venue: 'A',
        },
        {
          dateIso: '2027-03-17',
          dateDmy: '17/03/2027',
          competitionId: 99,
          competition: 'FA Cup',
          opponent: 'Newcastle',
          venue: 'H',
        },
      ],
      {
        competitionId: 11,
        competitionName: 'Premier League',
        totalTeams: 20,
        rows: [
          {
            position: 1,
            clubName: 'Arsenal',
            clubUid: 102,
            played: 28,
            won: 20,
            drawn: 5,
            lost: 3,
            goalsFor: 60,
            goalsAgainst: 22,
            goalDifference: 38,
            points: 65,
            form: ['W', 'W', 'D', 'W', 'W'],
          },
        ],
      },
    );

    render(<FixtureRunInStrip summary={summary} compact collapsible headingLevel={2} />);

    const heading = screen.getByRole('heading', { name: /Upcoming Run-In \(2\)/ });
    const titleWrapper = heading.parentElement;
    assert.ok(titleWrapper, 'Expected title wrapper element around heading');
    const titleTokens = titleWrapper.className.split(/\s+/);
    assert.ok(titleTokens.includes('min-w-0'));
    assert.ok(titleTokens.includes('max-w-full'));
    assert.ok(titleTokens.includes('desktop-shell:shrink-0'));
    assert.ok(!titleTokens.includes('shrink-0'));

    const leftHeaderGroup = titleWrapper.parentElement;
    assert.ok(leftHeaderGroup, 'Expected left header group around title wrapper');
    const leftGroupTokens = leftHeaderGroup.className.split(/\s+/);
    assert.ok(leftGroupTokens.includes('min-w-0'));
    assert.ok(leftGroupTokens.includes('max-w-full'));

    const toggle = screen.getByRole('button', { name: /Expand Run-In/i });
    const toggleTokens = toggle.className.split(/\s+/);
    assert.ok(toggleTokens.includes('min-h-[44px]'));
    assert.ok(toggleTokens.includes('desktop-shell:min-h-[32px]'));
    assert.ok(toggleTokens.includes('max-w-full'));

    const badgeAndToggleGroup = toggle.parentElement;
    assert.ok(badgeAndToggleGroup, 'Expected badge and toggle container around DisclosureButton');
    const badgeGroupTokens = badgeAndToggleGroup.className.split(/\s+/);
    assert.ok(badgeGroupTokens.includes('flex-wrap'));
    assert.ok(badgeGroupTokens.includes('min-w-0'));
    assert.ok(badgeGroupTokens.includes('max-w-full'));
    assert.ok(badgeGroupTokens.includes('desktop-shell:shrink-0'));
    assert.ok(!badgeGroupTokens.includes('shrink-0'));
  });
});
