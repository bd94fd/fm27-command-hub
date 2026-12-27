/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { makeComponentPlayer } from '../../test/componentFixtures';
import {
  buildEnrichedSquadRows,
  type EnrichedSquadRow,
  type SquadColumnId,
} from '../../utils/squadViewHelpers';
import { MISSING_VALUE } from '../../utils/formatting';
import { durabilityBadgeClass, physicalTierClass, renderColumnValue } from './squadBadges';

function makeEnrichedRow(
  playerOverrides: Parameters<typeof makeComponentPlayer>[0] = {},
  rowOverrides: Partial<EnrichedSquadRow> = {},
): EnrichedSquadRow {
  const player = makeComponentPlayer(playerOverrides);
  const [base] = buildEnrichedSquadRows([player]);
  return {
    ...base,
    ...rowOverrides,
  };
}

describe('R591 squadBadges behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('durabilityBadgeClass and physicalTierClass map every tier cleanly', () => {
    for (const tier of ['Ironman', 'Reliable', 'Manage Load', 'Fragile', 'Unrated'] as const) {
      assert.ok(durabilityBadgeClass(tier).length > 0, `Expected class for ${tier}`);
    }

    assert.equal(physicalTierClass('Elite'), 'text-emerald-400');
    assert.equal(physicalTierClass('Strong'), 'text-sky-400');
    assert.equal(physicalTierClass('Average'), 'text-slate-300');
    assert.equal(physicalTierClass('Below Par'), 'text-amber-400');
    assert.equal(physicalTierClass('Unrated'), 'text-slate-400');
  });

  test('renders every availability state: banned, cup ban, injured, on loan, on trial, and available', () => {
    const bannedRow = makeEnrichedRow(
      {},
      { isBanned: true, activeBanMatches: 2, activeBanTooltip: 'Red card suspension' },
    );
    const { rerender, container } = render(<>{renderColumnValue(bannedRow, 'availability')}</>);
    const bannedVisual = screen.getByText('Banned (2m)');
    assert.equal(bannedVisual.getAttribute('aria-hidden'), 'true');
    const bannedSr = screen.getByText('Suspended for 2 matches');
    assert.ok(bannedSr.className.includes('sr-only'));
    const bannedRoot = bannedSr.parentElement;
    assert.equal(bannedRoot?.getAttribute('title'), 'Red card suspension');
    assert.equal(bannedRoot?.getAttribute('aria-label'), null);
    assert.equal(bannedRoot?.getAttribute('role'), null);
    assert.equal(container.querySelector('[aria-label]'), null);

    const cupBanRow = makeEnrichedRow(
      {},
      {
        isBanned: false,
        hasOtherCompBan: true,
        activeBanMatches: 1,
        otherCompBanLabel: 'Croky Cup',
        activeBanTooltip: '',
      },
    );
    rerender(<>{renderColumnValue(cupBanRow, 'availability')}</>);
    assert.equal(screen.getByText('Croky Cup (1m)').getAttribute('aria-hidden'), 'true');
    assert.ok(
      screen
        .getByText('Other-competition ban only — eligible for next match')
        .className.includes('sr-only'),
    );
    assert.equal(container.querySelector('[aria-label]'), null);

    const defaultCupBanRow = makeEnrichedRow(
      {},
      {
        isBanned: false,
        hasOtherCompBan: true,
        activeBanMatches: 1,
        otherCompBanLabel: '',
        activeBanTooltip: 'Cup suspension',
      },
    );
    rerender(<>{renderColumnValue(defaultCupBanRow, 'availability')}</>);
    assert.equal(screen.getByText('Cup Ban (1m)').getAttribute('aria-hidden'), 'true');
    assert.ok(screen.getByText('Cup suspension').className.includes('sr-only'));
    assert.equal(container.querySelector('[aria-label]'), null);

    const injuredRow = makeEnrichedRow({}, { isBanned: false, isInjured: true });
    rerender(<>{renderColumnValue(injuredRow, 'availability')}</>);
    const injuredSr = screen.getByText('Currently injured');
    assert.ok(injuredSr.className.includes('sr-only'));
    assert.equal(container.querySelector('[aria-label]'), null);

    const loanRow = makeEnrichedRow({ onLoan: true }, { isBanned: false, isInjured: false });
    rerender(<>{renderColumnValue(loanRow, 'availability')}</>);
    const loanSr = screen.getByText('On loan');
    assert.ok(loanSr.className.includes('sr-only'));
    assert.equal(container.querySelector('[aria-label]'), null);

    const trialRow = makeEnrichedRow({ onTrial: true }, { isBanned: false, isInjured: false });
    rerender(<>{renderColumnValue(trialRow, 'availability')}</>);
    const trialSr = screen.getByText('On trial');
    assert.ok(trialSr.className.includes('sr-only'));
    assert.equal(container.querySelector('[aria-label]'), null);

    const availRow = makeEnrichedRow({}, { isBanned: false, isInjured: false });
    rerender(<>{renderColumnValue(availRow, 'availability')}</>);
    assert.ok(screen.getByText('Available'));
    assert.equal(container.querySelector('[aria-label]'), null);
  });

  test('renders scout badges (empty, Injury-Prone critical, capped at 2) and condition/sharpness formatting', () => {
    const noBadgesRow = makeEnrichedRow({ scoutBadges: [] });
    const { rerender, container } = render(<>{renderColumnValue(noBadgesRow, 'badges')}</>);
    assert.equal(container.textContent, MISSING_VALUE);

    const withBadgesRow = makeEnrichedRow({
      scoutBadges: ['Injury-Prone', 'Big-Game Player', 'Consistent Performer'],
    });
    rerender(<>{renderColumnValue(withBadgesRow, 'badges')}</>);
    assert.ok(screen.getByText('Injury-Prone'));
    assert.ok(screen.getByText('Big-Game Player'));
    assert.equal(screen.queryByText('Consistent Performer'), null);

    const missingCondRow = makeEnrichedRow({
      condition: Number.NaN,
      sharpness: undefined,
    });
    rerender(<>{renderColumnValue(missingCondRow, 'condSharp')}</>);
    assert.equal(container.textContent, MISSING_VALUE);

    const validCondRow = makeEnrichedRow({ condition: 94.6, sharpness: 88.2 });
    rerender(<>{renderColumnValue(validCondRow, 'condSharp')}</>);
    assert.equal(container.textContent, '95% / 88%');
  });

  test('renders last-5 form trends, DNA fit tiers, capped market value, and GK vs outfielder techKey', () => {
    const noFormRow = makeEnrichedRow({ last5Form: undefined });
    const { rerender, container } = render(<>{renderColumnValue(noFormRow, 'last5')}</>);
    assert.equal(container.textContent, MISSING_VALUE);

    rerender(
      <>
        {renderColumnValue(
          makeEnrichedRow({
            last5Form: { averageRating: 7.62, trend: 'improving', recentRatings: [7.5, 7.7] },
          }),
          'last5',
        )}
      </>,
    );
    assert.equal(container.textContent, '7.62 ↗');

    rerender(
      <>
        {renderColumnValue(
          makeEnrichedRow({
            last5Form: { averageRating: 6.4, trend: 'declining', recentRatings: [6.8, 6.0] },
          }),
          'last5',
        )}
      </>,
    );
    assert.equal(container.textContent, '6.40 ↘');

    rerender(
      <>
        {renderColumnValue(
          makeEnrichedRow({
            last5Form: { averageRating: 7.0, trend: 'stable', recentRatings: [7.0, 7.0] },
          }),
          'last5',
        )}
      </>,
    );
    assert.equal(container.textContent, '7.00 →');

    // DNA fit thresholds: null, >=75, 60-74, <60
    for (const [dnaFitPct, expectedText, expectedClass] of [
      [null, '--', 'text-slate-400'],
      [81, '81%', 'text-emerald-400'],
      [66, '66%', 'text-sky-400'],
      [48, '48%', 'text-slate-400'],
    ] as const) {
      rerender(<>{renderColumnValue(makeEnrichedRow({}, { dnaFitPct }), 'dna')}</>);
      const el = screen.getByText(expectedText);
      assert.match(el.className, new RegExp(expectedClass));
    }

    // Capped vs normal market value
    rerender(<>{renderColumnValue(makeEnrichedRow({ marketValueCapped: true }), 'value', '€')}</>);
    assert.ok(screen.getByText('Not for sale'));

    rerender(
      <>
        {renderColumnValue(
          makeEnrichedRow({ marketValue: 1_250_000, marketValueCapped: false }),
          'value',
          '€',
        )}
      </>,
    );
    assert.match(container.textContent || '', /€1\.25M|€1\.3M/);

    // GK vs outfielder techKey
    const gkRow = makeEnrichedRow(
      {
        position: 'GK',
        attributes: {
          ...makeComponentPlayer().attributes,
          reflexes: 16,
          handling: 15,
          commandOfArea: 14,
          aerialReach: 13,
        },
      },
      { isGoalkeeper: true },
    );
    rerender(<>{renderColumnValue(gkRow, 'techKey')}</>);
    assert.equal(container.textContent, 'GK 16/15/14/13');

    const outfieldRow = makeEnrichedRow({}, { isGoalkeeper: false });
    rerender(<>{renderColumnValue(outfieldRow, 'techKey')}</>);
    assert.equal(container.textContent, '13/14/15/8');
  });

  test('renders remaining columns and missing-data fallbacks cleanly', () => {
    const baseRow = makeEnrichedRow();
    const richRow = makeEnrichedRow(
      {
        heightCm: 184,
        preferredFoot: 'Right',
        prPassesPer90: 3.4,
        hdrPct: 60,
        tckPct: 72,
      },
      {
        hasPlayed: true,
        optYears: 1,
        development: {
          ...baseRow.development,
          stage: 'High-Upside Prospect',
        },
      },
    );

    const sparseRow = makeEnrichedRow(
      {
        position: '',
        ipRole: '',
        oopRole: '',
        preferredFoot: undefined,
        morale: '',
        rating: 0,
        heightCm: undefined,
        attributes: {},
      },
      {
        hasPlayed: false,
        expiryYear: '',
        optYears: 0,
        durability: {
          ...richRow.durability,
          stamina: null,
          naturalFitness: null,
        },
        physical: {
          ...richRow.physical,
          score: null,
          speedIndex: null,
          aerialIndex: null,
        },
      },
    );

    const columns: SquadColumnId[] = [
      'pos',
      'age',
      'stars',
      'roles',
      'durability',
      'staminaFit',
      'foot',
      'morale',
      'apps',
      'rating',
      'goalsXg',
      'assistsXa',
      'prPasses',
      'duels',
      'engine',
      'physCore',
      'speedJump',
      'heightFoot',
      'mentalKey',
      'wage',
      'expiry',
      'renewalRisk',
      'status',
      'devStage',
    ];

    const { rerender, container } = render(
      <div>
        {columns.map((col) => (
          <div key={col} data-testid={`rich-${col}`}>
            {renderColumnValue(richRow, col, '£')}
          </div>
        ))}
      </div>,
    );

    assert.equal(screen.getByTestId('rich-devStage').textContent, 'Prospect');
    assert.match(screen.getByTestId('rich-expiry').textContent || '', /\+1y/);
    assert.equal(screen.getByTestId('rich-heightFoot').textContent, '184cm · R');
    assert.equal(screen.getByTestId('rich-prPasses').textContent, '3.40');
    assert.equal(screen.getByTestId('rich-duels').textContent, '60% / 72%');

    rerender(
      <div>
        {columns.map((col) => (
          <div key={col} data-testid={`sparse-${col}`}>
            {renderColumnValue(sparseRow, col, '£')}
          </div>
        ))}
      </div>,
    );

    assert.equal(screen.getByTestId('sparse-pos').textContent, MISSING_VALUE);
    assert.equal(screen.getByTestId('sparse-apps').textContent, MISSING_VALUE);
    assert.equal(screen.getByTestId('sparse-rating').textContent, MISSING_VALUE);
    assert.equal(screen.getByTestId('sparse-goalsXg').textContent, MISSING_VALUE);
    assert.equal(screen.getByTestId('sparse-assistsXa').textContent, MISSING_VALUE);
    assert.equal(screen.getByTestId('sparse-prPasses').textContent, MISSING_VALUE);
    assert.equal(screen.getByTestId('sparse-duels').textContent, MISSING_VALUE);
    assert.ok(container.textContent?.includes(MISSING_VALUE));
  });
});
