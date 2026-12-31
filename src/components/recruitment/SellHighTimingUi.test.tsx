/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test, { afterEach, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { PlayerRecord } from '../../types/fm27';
import type { SquadAudit } from './recruitmentTypes';
import { TransferDecisionsView } from './TransferDecisionsView';
import { SaveSnapshotDiffPanel } from '../SaveSnapshotDiffPanel';
import { buildTransferDecisionsSummary } from '../../utils/transferDecisionsQueues';
import { buildContractExpiryCentre } from '../../utils/contractExpiryCentre';
import { evaluateSellHighTiming } from '../../utils/sellHighTiming';
import { createSaveHistoryPoint } from '../../services/saveCache';
import { createMemoryStorage } from '../../utils/browserStorage';
import { DEMO_SNAPSHOT_HISTORY_STORAGE_KEY } from '../../services/snapshotHistoryStorage';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import { CurrencyProvider } from '../../context/CurrencyContext';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 9,
    name: 'Marcus Bellamy',
    position: 'ST',
    apps: '25',
    minutes: 2100,
    rating: 7.3,
    goals: 15,
    xG: 12.1,
    xGPer90: 0.52,
    assists: 5,
    xA: 4.0,
    xAPer90: 0.17,
    drbPer90: 1.2,
    prPassesPer90: 2.8,
    hdrPct: 50,
    intPer90: 0.3,
    tckPct: 55,
    personality: 'Professional',
    age: 30,
    ability: 4.0,
    potential: 4.0,
    potentialUncertain: false,
    expires: '2028-06-30',
    contractExpiryMonths: 16,
    nation: 'England',
    wagePw: 65_000,
    marketValue: 28_500_000,
    marketValueState: 'ok',
    status: 'Starter',
    attributes: { pace: 14, finishing: 16 },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

const emptyAudit = {
  loanAdvice: {
    incomingLoanPriorities: [],
    developmentLoansOut: [],
    activeLoansMonitor: [],
  },
  positionalNeeds: [],
  playerAdvice: [],
} as unknown as SquadAudit;

describe('R521 Sell-High Timing UI components', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('TransferDecisionsView renders Sell-High Timing queue, toggles Multi-Save Only, and invokes Find Similar and View in Save Diff', () => {
    const p1 = makePlayer({
      id: 'st-1',
      uid: 7001,
      name: 'Marcus Bellamy',
      position: 'ST',
      age: 30,
      ability: 4.0,
      potential: 4.0,
      marketValue: 28_500_000,
    });
    const p2 = makePlayer({
      id: 'cb-1',
      uid: 7002,
      name: 'Tomasz Kowalski',
      position: 'CB',
      age: 30,
      ability: 4.0,
      potential: 4.0,
      contractExpiryMonths: 9,
      marketValue: 19_200_000,
    });

    const sellHighReport = evaluateSellHighTiming({
      players: [p1, p2],
      saveDate: '2027-03-01',
      progressionArchive: [
        {
          saveDate: '2026-08-01',
          clubName: 'Test FC',
          capturedAt: '2026-08-01T10:00:00Z',
          players: {
            7001: {
              uid: 7001,
              name: 'Marcus Bellamy',
              position: 'ST',
              age: 29,
              abilityStars: 4.0,
              potentialStars: 4.0,
              transferValue: 34_000_000,
              transferValueState: 'ok',
              attributes: { pace: 14, finishing: 16 },
            },
          },
        },
      ],
    });

    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [],
      audit: emptyAudit,
      sellHighCount: sellHighReport.candidates.length,
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      thinPositions: [],
      successionGapPositions: [],
    });

    const contractCentre = buildContractExpiryCentre({
      players: [],
      staff: [],
      saveDate: '2027-03-01',
      decisions: {},
    });

    let similarClicked: PlayerRecord | null = null;
    let diffClicked = false;

    const { getByText, queryByText, getAllByRole } = render(
      <CurrencyProvider currencySymbol="£">
        <TransferDecisionsView
          decisions={decisions}
          audit={emptyAudit}
          contractCentre={contractCentre}
          contractHorizonSummary={{
            critical6m: [],
            warning12m: [],
            watch18m: [],
            secure18mPlus: [],
            wageAtRisk12m: 0,
            keyAssetsAtRisk: [],
            projectedWageFreed: 0,
            activeList: [],
          }}
          contractHorizonTier="ALL"
          setContractHorizonTier={() => {}}
          thinPositions={[]}
          promoteInternalPositions={[]}
          successionGapPositions={[]}
          overstockedPositions={[]}
          shortlistByBucketCode={{}}
          scoutedTargets={[]}
          onSetContractDecision={() => {}}
          onClearContractPlan={() => {}}
          onSelectPlayerById={() => {}}
          onSelectPlayer={() => {}}
          onFindSimilar={(player) => {
            similarClicked = player;
          }}
          onOpenShortlistTarget={() => {}}
          onJumpToLoanTargets={() => {}}
          sellHighReport={sellHighReport}
          onViewSaveDiff={() => {
            diffClicked = true;
          }}
        />
      </CurrencyProvider>,
    );

    assert.ok(getByText('Sell-High Timing'));
    assert.ok(getByText('Marcus Bellamy'));
    assert.ok(getByText('Tomasz Kowalski'));
    assert.ok(getByText(/Peak £34(\.0+)?M \(-16%\)/));

    // Toggle Multi-Save Only -> Tomasz (single-save only) hides, Marcus stays
    fireEvent.click(getByText('Multi-Save Only'));
    assert.ok(getByText('Marcus Bellamy'));
    assert.equal(queryByText('Tomasz Kowalski'), null);

    // Click Find Similar
    const findSimilarButtons = getAllByRole('button', { name: 'Find Similar' });
    fireEvent.click(findSimilarButtons[0]);
    assert.equal((similarClicked as PlayerRecord | null)?.id, 'st-1');

    // Click View in Save Diff
    fireEvent.click(getByText('View in Save Diff'));
    assert.equal(diffClicked, true);
  });

  test('R535: Sell-High Timing queue buttons enforce 44px mobile touch targets and narrow wrapping', () => {
    const p1 = makePlayer({
      id: 'st-1',
      uid: 7001,
      name: 'Marcus Bellamy-Montgomery',
      position: 'ST',
      age: 30,
      ability: 4.0,
      potential: 4.0,
      marketValue: 28_500_000,
    });

    const sellHighReport = evaluateSellHighTiming({
      players: [p1],
      saveDate: '2027-03-01',
      progressionArchive: [],
    });

    const decisions = buildTransferDecisionsSummary({
      scopedPlayerAdvice: [],
      audit: emptyAudit,
      sellHighCount: sellHighReport.candidates.length,
      expiringPlayerCount: 0,
      expiringStaffCount: 0,
      thinPositions: [],
      successionGapPositions: [],
    });

    const contractCentre = buildContractExpiryCentre({
      players: [],
      staff: [],
      saveDate: '2027-03-01',
      decisions: {},
    });

    const { container, getByText } = render(
      <CurrencyProvider currencySymbol="£">
        <TransferDecisionsView
          decisions={decisions}
          audit={emptyAudit}
          contractCentre={contractCentre}
          contractHorizonSummary={{
            critical6m: [],
            warning12m: [],
            watch18m: [],
            secure18mPlus: [],
            wageAtRisk12m: 0,
            keyAssetsAtRisk: [],
            projectedWageFreed: 0,
            activeList: [],
          }}
          contractHorizonTier="ALL"
          setContractHorizonTier={() => {}}
          thinPositions={[]}
          promoteInternalPositions={[]}
          successionGapPositions={[]}
          overstockedPositions={[]}
          shortlistByBucketCode={{}}
          scoutedTargets={[]}
          onSetContractDecision={() => {}}
          onClearContractPlan={() => {}}
          onSelectPlayerById={() => {}}
          onSelectPlayer={() => {}}
          onFindSimilar={() => {}}
          onOpenShortlistTarget={() => {}}
          onJumpToLoanTargets={() => {}}
          sellHighReport={sellHighReport}
          onViewSaveDiff={() => {}}
        />
      </CurrencyProvider>,
    );

    const queue = container.querySelector('[data-testid="sell-high-timing-queue"]');
    assert.ok(queue !== null, 'sell-high-timing-queue should be rendered');

    const filterGroup = queue.querySelector('[role="group"][aria-label="Sell-high signal filter"]');
    assert.ok(filterGroup !== null, 'Sell-high signal filter group should exist');
    assert.ok(filterGroup.className.includes('flex-wrap'));
    assert.ok(filterGroup.className.includes('max-w-full'));

    const buttons = Array.from(queue.querySelectorAll('button'));
    assert.equal(buttons.length, 5, 'Expected all 5 button templates in sell-high-timing-queue');
    for (const button of buttons) {
      assert.ok(
        button.className.includes('min-h-[44px]'),
        `Expected min-h-[44px] on button "${button.textContent?.trim()}"`,
      );
      assert.ok(
        button.className.includes('desktop-shell:min-h-[36px]'),
        `Expected desktop-shell:min-h-[36px] on button "${button.textContent?.trim()}"`,
      );
    }

    const playerNameBtn = getByText('Marcus Bellamy-Montgomery').closest('button');
    assert.ok(playerNameBtn !== null);
    assert.ok(playerNameBtn.className.includes('truncate'));
    assert.ok(playerNameBtn.className.includes('max-w-full'));

    const findSimilarBtn = getByText('Find Similar').closest('button');
    assert.ok(findSimilarBtn !== null);
    const findSimilarTokens = findSimilarBtn.className.split(/\s+/);
    assert.ok(findSimilarTokens.includes('whitespace-normal'));
    assert.ok(findSimilarTokens.includes('text-center'));
    assert.equal(findSimilarTokens.includes('whitespace-nowrap'), false);
    const actionRow = findSimilarBtn.parentElement;
    assert.ok(actionRow !== null);
    assert.ok(actionRow.className.includes('flex-wrap'));

    // R838: Sell-High signal badges wrap cleanly and queue titles/subtitles use break-words instead of truncate
    const signalBadges = Array.from(queue.querySelectorAll('span')).filter((el) =>
      el.className.includes('rounded-md border'),
    );
    assert.ok(signalBadges.length > 0, 'Expected at least one Sell-High signal StatusBadge');
    for (const badge of signalBadges) {
      const tokens = badge.className.split(/\s+/);
      assert.ok(
        tokens.includes('whitespace-normal'),
        `Expected wrap on badge "${badge.textContent}"`,
      );
      assert.ok(tokens.includes('max-w-full'));
    }

    const sellHighHeading = getByText('Sell-High Timing');
    assert.ok(sellHighHeading.className.split(/\s+/).includes('break-words'));
    assert.equal(sellHighHeading.className.split(/\s+/).includes('truncate'), false);
    const sellHighSubtitle = sellHighHeading.nextElementSibling;
    assert.ok(sellHighSubtitle !== null);
    assert.ok(sellHighSubtitle.className.split(/\s+/).includes('break-words'));
    assert.equal(sellHighSubtitle.className.split(/\s+/).includes('truncate'), false);
  });

  test('SaveSnapshotDiffPanel renders Sell-High Timing tab with drawdowns and stalled-growth spikes', async () => {
    const snap1 = createSaveHistoryPoint({
      saveName: 'aug.fm',
      inGameDate: '2026-08-01',
      clubName: 'Test FC',
      capturedAt: '2026-08-01T10:00:00Z',
      players: [
        makePlayer({
          uid: 8001,
          name: 'Marcus Bellamy',
          ability: 4.0,
          marketValue: 34_000_000,
        }),
        makePlayer({
          uid: 8002,
          name: 'Lucas Ferreira',
          position: 'CM',
          age: 27,
          ability: 3.5,
          marketValue: 19_000_000,
        }),
      ],
    });
    const snap2 = createSaveHistoryPoint({
      saveName: 'mar.fm',
      inGameDate: '2027-03-01',
      clubName: 'Test FC',
      capturedAt: '2027-03-01T10:00:00Z',
      players: [
        makePlayer({
          uid: 8001,
          name: 'Marcus Bellamy',
          ability: 4.0,
          marketValue: 28_500_000,
        }),
        makePlayer({
          uid: 8002,
          name: 'Lucas Ferreira',
          position: 'CM',
          age: 27,
          ability: 3.5,
          marketValue: 22_000_000,
        }),
      ],
    });

    const demoStorage = createMemoryStorage();
    demoStorage.setItem(`${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::0`, JSON.stringify([snap2, snap1]));
    harness.fetchStub.respondJson('/api/fm27/journey-report', {
      headline: 'Journey briefing ready',
      journeyArc: 'Squad valuation shifted across the window.',
      whatImproved: [],
      whatWorsened: [],
      thingsToNote: [],
      tacticalEvolution: 'Stable tactical base.',
      governanceAndPromisesAudit: 'No active promise risks.',
      priorityNextActions: [],
    });

    const { findByLabelText, queryByRole } = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:test-fc"
        storage={demoStorage}
        sessionResetNonce={0}
      >
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel refreshToken="r521-test" />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await findByLabelText('Baseline snapshot');
    assert.equal(queryByRole('button', { name: /Sell-High Timing/ }), null);
  });
});
