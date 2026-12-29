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
import { makeComponentSquad } from '../../test/componentFixtures';
import {
  buildClubFinancesPanel,
  buildFinancesPanelFromSave,
  type ClubFinancesPanelData,
} from '../../utils/clubFinances';
import { buildPostDealBudgetLedger } from '../../utils/postDealBudgetLedger';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import { HubFinancesPanel } from './HubFinancesPanel';

function makeEmptyHydratedSave(overrides: Partial<HydratedSaveState> = {}): HydratedSaveState {
  return {
    fastSync: true,
    decodedPayload: {
      fastSync: true,
      meta: {
        clubName: 'KVV Zelzate',
        gameDateDmy: '14/03/2027',
        fastSync: true,
      },
      finances: {
        balance: null,
        wagePayrollWeekly: null,
        wageBudgetWeekly: null,
        transferBudgetRemaining: null,
        scoutingBudget: null,
      },
      monthlyFinances: [],
      sponsorships: [],
    },
    balanceLabel: '--',
    wageComplianceLabel: '--',
    ...overrides,
  } as unknown as HydratedSaveState;
}

function makeBaseFinancesData(): ClubFinancesPanelData {
  return buildFinancesPanelFromSave({
    hydratedSave: null,
    players: [],
    staff: [],
    balanceLabel: null,
    wageSpendLabel: null,
    currencySymbol: '£',
  });
}

describe('R578 HubFinancesPanel gating, neutral nulls, and sandbox baselines', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders the empty state when hydratedSave is a Fast Sync / partial save with no decoded finances', () => {
    const squad = makeComponentSquad().map((player) => ({ ...player, wage: '--' }));
    render(<HubFinancesPanel hydratedSave={makeEmptyHydratedSave()} players={squad} />);

    assert.ok(screen.getByText(/No decoded club finances yet/i));
    assert.equal(screen.queryByText('Cash & Runway'), null);
    assert.equal(screen.queryByText('Bank Balance'), null);
  });

  test('styles null cash KPI tiles in neutral slate when weekly payroll is decoded without cash figures', () => {
    const base = makeBaseFinancesData();
    const partialData: ClubFinancesPanelData = {
      ...base,
      payroll: {
        ...base.payroll,
        wagePayrollWeekly: 12500,
        wageBudgetWeekly: 15000,
        wageHeadroomWeekly: 2500,
        wageSeverity: 'under',
        wageComplianceLabel: '£12,500 / £15,000/wk',
        clubPayrollLabel: '£12,500/wk',
        wageBudgetLabel: '£15,000/wk',
        wageHeadroomLabel: '£2,500/wk under budget',
      },
    };

    render(<HubFinancesPanel data={partialData} players={makeComponentSquad()} />);

    const bankTile = screen.getByText('Bank Balance').closest('[class*="rounded-"]');
    const netTile = screen.getByText('Latest Monthly Net').closest('[class*="rounded-"]');
    const runwayTile = screen.getByText('Financial Runway').closest('[class*="rounded-"]');

    for (const [name, tile] of [
      ['Bank Balance', bankTile],
      ['Latest Monthly Net', netTile],
      ['Financial Runway', runwayTile],
    ] as const) {
      assert.ok(tile, `${name} tile should render`);
      const valueEl = tile.querySelector('.font-mono');
      assert.ok(valueEl, `${name} value element should render`);
      assert.equal(valueEl.textContent, '--');
      assert.match(
        valueEl.className,
        /text-slate-400/,
        `${name} missing value must use neutral slate`,
      );
      assert.doesNotMatch(
        valueEl.className,
        /text-emerald-/,
        `${name} missing value must not use healthy emerald green`,
      );
    }
  });

  test('gates FinanceScenarioPanel and TransferPlanSandbox when no cash or player payroll baselines exist', () => {
    const base = makeBaseFinancesData();
    const sponsorshipOnlyData: ClubFinancesPanelData = {
      ...base,
      sponsorships: [
        {
          name: 'Main Kit Sponsor',
          type: 'Kit',
          annualValueLabel: '£250K',
          start: '2026',
          expires: '2028',
          datesReordered: false,
        },
      ],
    };

    render(<HubFinancesPanel data={sponsorshipOnlyData} players={makeComponentSquad()} />);

    assert.ok(screen.getByText('Main Kit Sponsor'));
    assert.ok(screen.getByText(/Import a full \.fm save with decoded cash or payroll baselines/i));
    assert.equal(screen.queryByText(/What-If Finance Simulator/i), null);
    assert.equal(screen.queryByText(/Transfer Plan Sandbox/i), null);
  });

  test('mounts financial modeling sandboxes and uses semantic colors when real baselines are decoded', () => {
    const base = makeBaseFinancesData();
    const fullData: ClubFinancesPanelData = {
      ...base,
      cash: {
        ...base.cash,
        balanceAmount: 1_500_000,
        balanceLabel: '£1.50M',
        isInDebt: false,
        monthlyNetAmount: -45_000,
        monthlyNetLabel: '-£45K',
        monthlyBurnRate: 45_000,
        runwayMonths: 33,
        runwayLabel: '33 months',
        runwayStatus: 'Healthy',
      },
      payroll: {
        ...base.payroll,
        wagePayrollWeekly: 14_000,
        wageBudgetWeekly: 16_000,
        wageHeadroomWeekly: 2_000,
        wageSeverity: 'under',
        wageComplianceLabel: '£14,000 / £16,000/wk',
        clubPayrollLabel: '£14,000/wk',
        wageBudgetLabel: '£16,000/wk',
        wageHeadroomLabel: '£2,000/wk under budget',
      },
    };

    render(<HubFinancesPanel data={fullData} players={makeComponentSquad()} />);

    assert.equal(
      screen.queryByText(/Import a full \.fm save with decoded cash or payroll baselines/i),
      null,
    );
    assert.match(screen.getAllByText('£1.50M')[0].className, /text-emerald-300/);
    assert.match(screen.getAllByText('-£45K')[0].className, /text-rose-300/);
    assert.match(screen.getAllByText('33 months')[0].className, /text-emerald-300/);
  });

  test('R639: empty state distinguishes Fast Sync from missing save data and invokes recovery button', () => {
    const emptySquad = makeComponentSquad().map((player) => ({ ...player, wage: '--' }));
    let clicks = 0;
    const onRequestFullSync = () => {
      clicks += 1;
    };

    const { rerender } = render(
      <HubFinancesPanel
        hydratedSave={makeEmptyHydratedSave()}
        players={emptySquad}
        isFastSync={true}
        onRequestFullSync={onRequestFullSync}
      />,
    );
    assert.ok(screen.getByText(/Fast Sync skipped bank balance/i));
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(clicks, 1);

    rerender(
      <HubFinancesPanel
        hydratedSave={null}
        players={emptySquad}
        isFastSync={false}
        onRequestFullSync={onRequestFullSync}
      />,
    );
    assert.ok(screen.getByText(/Import a full \.fm save to inspect bank balance/i));
    fireEvent.click(screen.getByRole('button', { name: 'Import .fm Save' }));
    assert.equal(clicks, 2);
  });

  test('R649: Dates reordered sponsorship badge opens accessible MetricInfoPopover without title and restores focus on Escape', () => {
    const base = makeBaseFinancesData();
    const reorderedData: ClubFinancesPanelData = {
      ...base,
      sponsorships: [
        {
          name: 'Legacy Sleeve Sponsor',
          type: 'Sleeve',
          annualValueLabel: '£120K',
          start: '2024',
          expires: '2026',
          datesReordered: true,
        },
      ],
    };

    render(<HubFinancesPanel data={reorderedData} players={makeComponentSquad()} />);

    const badgeButton = screen.getByRole('button', {
      name: 'Explain dates reordered for Legacy Sleeve Sponsor',
    });
    assert.equal(badgeButton.getAttribute('title'), null);
    assert.equal(badgeButton.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(badgeButton.getAttribute('aria-expanded'), 'false');
    assert.match(badgeButton.textContent ?? '', /Dates reordered/);

    fireEvent.click(badgeButton);
    assert.equal(badgeButton.getAttribute('aria-expanded'), 'true');
    const dialog = screen.getByRole('dialog', { name: 'Dates reordered' });
    assert.match(
      dialog.textContent ?? '',
      /The save file stored this ended contract's start and end dates in reverse order\./,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: 'Dates reordered' }), null);
    assert.equal(badgeButton.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, badgeButton);
  });

  test('R649: Dates reordered sponsorship badge opens MobileSheetFrame on narrow viewports', () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });

    const base = makeBaseFinancesData();
    const reorderedData: ClubFinancesPanelData = {
      ...base,
      sponsorships: [
        {
          name: 'Legacy Sleeve Sponsor',
          type: 'Sleeve',
          annualValueLabel: '£120K',
          start: '2024',
          expires: '2026',
          datesReordered: true,
        },
      ],
    };

    render(<HubFinancesPanel data={reorderedData} players={makeComponentSquad()} />);

    const badgeButton = screen.getByRole('button', {
      name: 'Explain dates reordered for Legacy Sleeve Sponsor',
    });
    fireEvent.click(badgeButton);
    const sheet = screen.getByRole('dialog', { name: 'Dates reordered' });
    assert.match(
      sheet.textContent ?? '',
      /The save file stored this ended contract's start and end dates in reverse order\./,
    );
  });

  test('R695: remounts FinanceScenarioPanel when snapshotResetNonce increments so scenario deltas clear', () => {
    const base = makeBaseFinancesData();
    const clubAData: ClubFinancesPanelData = {
      ...base,
      cash: {
        ...base.cash,
        balanceAmount: 2_000_000,
        monthlyNetAmount: -50_000,
        monthlyBurnRate: 50_000,
        runwayMonths: 40,
        runwayLabel: '40 months',
      },
      payroll: {
        ...base.payroll,
        wagePayrollWeekly: 20_000,
        wageBudgetWeekly: 25_000,
        wageHeadroomWeekly: 5_000,
      },
    };
    const clubBData: ClubFinancesPanelData = {
      ...base,
      cash: {
        ...base.cash,
        balanceAmount: 500_000,
        monthlyNetAmount: -25_000,
        monthlyBurnRate: 25_000,
        runwayMonths: 20,
        runwayLabel: '20 months',
      },
      payroll: {
        ...base.payroll,
        wagePayrollWeekly: 8_000,
        wageBudgetWeekly: 10_000,
        wageHeadroomWeekly: 2_000,
      },
    };

    const { rerender } = render(
      <HubFinancesPanel data={clubAData} players={makeComponentSquad()} snapshotResetNonce={0} />,
    );

    // Enter a wage delta in FinanceScenarioPanel
    const wageDeltaInput = screen.getByLabelText(/Weekly wage change/i) as HTMLInputElement;
    fireEvent.change(wageDeltaInput, { target: { value: '5000' } });
    assert.equal(wageDeltaInput.value, '5000');

    // Switch saves (increment snapshotResetNonce) -> FinanceScenarioPanel remounts cleanly
    rerender(
      <HubFinancesPanel data={clubBData} players={makeComponentSquad()} snapshotResetNonce={1} />,
    );

    const freshWageDeltaInput = screen.getByLabelText(/Weekly wage change/i) as HTMLInputElement;
    assert.equal(freshWageDeltaInput.value, '');
  });

  test('R696: wires PartialSaveNotice CTA to onRequestFullSync when finances are partial or empty', () => {
    let importCalls = 0;
    const base = makeBaseFinancesData();
    const sponsorshipOnlyData: ClubFinancesPanelData = {
      ...base,
      sponsorships: [
        {
          name: 'Main Kit Sponsor',
          type: 'Kit',
          annualValueLabel: '£250K',
          start: '2026',
          expires: '2028',
          datesReordered: false,
        },
      ],
    };
    render(
      <HubFinancesPanel
        data={sponsorshipOnlyData}
        players={makeComponentSquad()}
        isFastSync
        onRequestFullSync={() => {
          importCalls += 1;
        }}
      />,
    );

    const buttons = screen.getAllByRole('button', { name: 'Run Full Sync' });
    assert.ok(buttons.length >= 1);
    fireEvent.click(buttons[0]);
    assert.equal(importCalls, 1);
  });

  test('R764: renders Post-Deal Budget Ledger three-stage strip, expandable commitments table, and no-prior-snapshot note', () => {
    const base = makeBaseFinancesData();
    const squad = makeComponentSquad();
    const ledger = buildPostDealBudgetLedger({
      transferBudgetRemaining: 14_500_000,
      wagePayrollWeekly: 100_000,
      wageBudgetWeekly: 142_000,
      players: squad,
      saveDate: '15/08/2027',
      agreedDeals: [
        {
          playerUid: 901,
          playerName: 'Agreed Winger',
          position: 'AML',
          age: 22,
          fromClub: 'PSV',
          dealType: 'transfer',
          transferDate: '2028-01-01',
          weeklyWage: 20_000,
          transferFee: 3_300_000,
        },
      ],
      activeTransferOffers: [
        {
          id: 1,
          direction: 'incoming',
          playerUid: 902,
          playerName: 'Pending Striker',
          otherClubName: 'FC Porto',
          fee: 4_500_000,
          installmentsTotal: 1_500_000,
          appearanceFeesTotal: 600_000,
          status: 'Pending',
        },
      ],
      priorSnapshots: [],
      currencySymbol: '£',
    });
    const populatedData: ClubFinancesPanelData = {
      ...base,
      cash: {
        ...base.cash,
        balanceAmount: 22_000_000,
      },
      payroll: {
        ...base.payroll,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 142_000,
        wageHeadroomWeekly: 42_000,
      },
      postDealBudgetLedger: ledger,
    };

    render(
      <HubFinancesPanel
        data={populatedData}
        players={squad}
        saveDate="15/08/2027"
        priorSnapshots={[]}
      />,
    );

    const ledgerSection = screen.getByTestId('post-deal-budget-ledger');
    assert.ok(ledgerSection);
    assert.ok(screen.getAllByText(/Post-Deal Transfer & Wage Budget/i).length >= 1);
    assert.ok(screen.getAllByText(/Monthly Record/i).length >= 1);
    assert.ok(screen.getAllByText(/After Settled & Agreed/i).length >= 1);
    assert.ok(screen.getAllByText(/If Pending Bids Complete/i).length >= 1);
    assert.ok(screen.getAllByText(/No prior snapshot/i).length >= 1);

    // Toggle expandable commitments table (starts expanded on initial render when <=5 items or toggleable)
    const toggleButton = screen.getByRole('button', { name: /(Show|Hide) commitments/i });
    const initiallyExpanded = toggleButton.getAttribute('aria-expanded') === 'true';
    if (!initiallyExpanded) {
      fireEvent.click(toggleButton);
      assert.equal(toggleButton.getAttribute('aria-expanded'), 'true');
    }
    assert.ok(screen.getByText('Agreed Winger'));
    assert.ok(screen.getByText('Pending Striker'));
    fireEvent.click(toggleButton);
    assert.equal(toggleButton.getAttribute('aria-expanded'), 'false');
  });

  test('R812: wraps weekly wage compliance badge, stacks KpiStrip at 200% zoom, and wraps KPI labels and commitments heading', () => {
    const base = makeBaseFinancesData();
    const squad = makeComponentSquad();
    const ledger = buildPostDealBudgetLedger({
      transferBudgetRemaining: 14_000_000,
      wagePayrollWeekly: 100_000,
      wageBudgetWeekly: 142_000,
      players: squad,
      saveDate: '15/08/2027',
      agreedDeals: [
        {
          playerUid: 901,
          playerName: 'Agreed Winger',
          position: 'AML',
          age: 22,
          fromClub: 'PSV',
          dealType: 'transfer',
          transferDate: '2028-01-01',
          weeklyWage: 20_000,
          transferFee: 3_300_000,
        },
      ],
      activeTransferOffers: [],
      priorSnapshots: [],
      currencySymbol: '£',
    });
    const fullData: ClubFinancesPanelData = {
      ...base,
      cash: {
        ...base.cash,
        balanceAmount: 22_000_000,
        balanceLabel: '£22.00M',
        monthlyNetAmount: -120_000,
        monthlyNetLabel: '-£120K',
        runwayMonths: 18,
        runwayLabel: '18 months',
        runwayStatus: 'Healthy',
      },
      payroll: {
        ...base.payroll,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 142_000,
        wageHeadroomWeekly: 42_000,
        wageSeverity: 'under',
        wageComplianceLabel: '£100,000 / £142,000/wk (Under budget)',
      },
      postDealBudgetLedger: ledger,
    };

    render(<HubFinancesPanel data={fullData} players={squad} saveDate="15/08/2027" />);

    const wageBadge = screen.getByText('£100,000 / £142,000/wk (Under budget)');
    assert.ok(wageBadge.classList.contains('whitespace-normal'));
    assert.ok(wageBadge.classList.contains('break-words'));
    assert.ok(wageBadge.classList.contains('max-w-full'));

    const bankLabel = screen.getByText('Bank Balance');
    assert.ok(bankLabel.classList.contains('break-words'));

    const kpiStrip = bankLabel.closest('.grid');
    assert.ok(kpiStrip);
    assert.ok(kpiStrip.parentElement?.classList.contains('@container'));
    assert.ok(kpiStrip.classList.contains('grid-cols-1'));
    assert.ok(kpiStrip.classList.contains('@[15em]:grid-cols-2'));

    const runwayTile = screen.getByText('Financial Runway').closest('[class*="rounded-xl"]');
    assert.ok(runwayTile);
    assert.ok(runwayTile.classList.contains('@[15em]:col-span-2'));
    assert.ok(runwayTile.classList.contains('@[36em]:col-span-1'));
    assert.equal(runwayTile.classList.contains('col-span-2'), false);
    assert.equal(runwayTile.classList.contains('sm:col-span-1'), false);

    assert.ok(kpiStrip.classList.contains('@[36em]:grid-cols-3'));
    assert.equal(kpiStrip.classList.contains('sm:grid-cols-3'), false);

    const commitmentsHeading = screen.getByText(/Active & Post-Cutoff Commitments \(1\)/);
    assert.ok(commitmentsHeading.classList.contains('min-w-0'));
    assert.ok(commitmentsHeading.classList.contains('break-words'));
  });

  test('R819: defaults commitments collapsed and standardizes ledger and commitments disclosure buttons', () => {
    const squad = makeComponentSquad();
    const ledger = buildPostDealBudgetLedger({
      transferBudgetRemaining: 14_000_000,
      wagePayrollWeekly: 100_000,
      wageBudgetWeekly: 142_000,
      players: squad,
      saveDate: '15/08/2027',
      agreedDeals: [
        {
          playerUid: 901,
          playerName: 'Agreed Winger',
          position: 'AML',
          age: 22,
          fromClub: 'PSV',
          dealType: 'transfer',
          transferDate: '2028-01-01',
          weeklyWage: 20_000,
          transferFee: 3_300_000,
        },
      ],
      activeTransferOffers: [],
      priorSnapshots: [],
      currencySymbol: '£',
    });
    const fullData: ClubFinancesPanelData = {
      ...buildClubFinancesPanel({
        financesBalance: 22_000_000,
        wagePayrollWeekly: 100_000,
        wageBudgetWeekly: 142_000,
        currencySymbol: '£',
        monthlyFinances: [
          { month: '2027-07', balance: 21_500_000, wageSpend: 420_000, netCashflow: -100_000 },
          { month: '2027-08', balance: 22_000_000, wageSpend: 430_000, netCashflow: 500_000 },
        ],
      }),
      postDealBudgetLedger: ledger,
    };

    render(<HubFinancesPanel data={fullData} players={squad} saveDate="15/08/2027" />);

    const commitmentsBtn = screen.getByRole('button', { name: /Show commitments/i });
    assert.equal(commitmentsBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText('Agreed Winger'), null);

    const ledgerBtn = screen.getByRole('button', { name: /Show 2-month ledger/i });
    assert.equal(ledgerBtn.getAttribute('aria-expanded'), 'false');

    for (const btn of [commitmentsBtn, ledgerBtn]) {
      assert.ok(btn.classList.contains('py-1.5'));
      assert.ok(btn.classList.contains('min-h-11'));
      assert.ok(btn.classList.contains('desktop-shell:min-h-[36px]'));
      assert.ok(btn.classList.contains('focus-visible:ring-emerald-500'));
    }

    fireEvent.click(commitmentsBtn);
    assert.equal(commitmentsBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText('Agreed Winger'));
  });

  test('R910: adapts Cash & Runway grid to 4 columns for 4 tiles and balanced 6-track @container grid for 5 tiles', () => {
    const squad = makeComponentSquad();

    // 4 visible tiles: Bank Balance + Latest Monthly Net + 2-Mo Avg Net + Financial Runway
    const fourTileData = buildClubFinancesPanel({
      financesBalance: 22_000_000,
      wagePayrollWeekly: 100_000,
      wageBudgetWeekly: 142_000,
      currencySymbol: '£',
      monthlyFinances: [
        { month: '2027-07', balance: 21_500_000, wageSpend: 420_000, netCashflow: 500_000 },
        { month: '2027-08', balance: 22_000_000, wageSpend: 430_000, netCashflow: 500_000 },
      ],
    });
    const firstRender = render(
      <HubFinancesPanel data={fourTileData} players={squad} saveDate="15/08/2027" />,
    );
    const fourGrid = screen.getByText('Bank Balance').closest('.grid');
    assert.ok(fourGrid);
    assert.ok(fourGrid.parentElement?.classList.contains('@container'));
    assert.ok(fourGrid.classList.contains('grid-cols-1'));
    assert.ok(fourGrid.classList.contains('@[15em]:grid-cols-2'));
    assert.ok(fourGrid.classList.contains('@[48em]:grid-cols-4'));
    assert.equal(fourGrid.classList.contains('@[36em]:grid-cols-3'), false);
    const fourRunwayTile = screen.getByText('Financial Runway').closest('[class*="rounded-xl"]');
    assert.ok(fourRunwayTile);
    assert.equal(fourRunwayTile.classList.contains('@[15em]:col-span-2'), false);
    firstRender.unmount();

    // 5 visible tiles: adds Scouting Budget -> 6-track @container grid (3x2 on row 1, 2x3 on row 2)
    const fiveTileData: ClubFinancesPanelData = {
      ...fourTileData,
      cash: {
        ...fourTileData.cash,
        scoutingBudgetRemaining: 1_200_000,
        scoutingBudgetLabel: '£1.20M',
      },
    };
    render(<HubFinancesPanel data={fiveTileData} players={squad} saveDate="15/08/2027" />);
    const fiveGrid = screen.getByText('Bank Balance').closest('.grid');
    assert.ok(fiveGrid);
    assert.ok(fiveGrid.parentElement?.classList.contains('@container'));
    assert.ok(fiveGrid.classList.contains('grid-cols-1'));
    assert.ok(fiveGrid.classList.contains('@[15em]:grid-cols-2'));
    assert.ok(fiveGrid.classList.contains('@[48em]:grid-cols-6'));

    const bankTile = screen.getByText('Bank Balance').closest('[class*="rounded-xl"]');
    const netTile = screen.getByText('Latest Monthly Net').closest('[class*="rounded-xl"]');
    const avgTile = screen.getByText('2-Mo Avg Net').closest('[class*="rounded-xl"]');
    const runwayTile = screen.getByText('Financial Runway').closest('[class*="rounded-xl"]');
    const scoutingTile = screen.getByText('Scouting Budget').closest('[class*="rounded-xl"]');
    assert.ok(bankTile?.classList.contains('@[48em]:col-span-2'));
    assert.ok(netTile?.classList.contains('@[48em]:col-span-2'));
    assert.ok(avgTile?.classList.contains('@[48em]:col-span-2'));
    assert.ok(runwayTile?.classList.contains('@[48em]:col-span-3'));
    assert.ok(scoutingTile?.classList.contains('@[15em]:col-span-2'));
    assert.ok(scoutingTile?.classList.contains('@[48em]:col-span-3'));
  });
});
