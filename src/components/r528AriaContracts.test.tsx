/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R528 regression suite: WCAG 2.2 Level A ARIA contracts across 10 components:
 *  - SC 2.5.3 Label in Name on InteractivePitchBuilder opponent shape ToggleButton
 *  - SC 4.1.2 Zero roleless <div>/<span> with aria-label (semantic landmarks + sr-only badges)
 *  - SC 4.1.2 Zero dangling aria-controls on collapsed/expanded DisclosureButton triggers
 *  - SC 1.3.1 / 4.1.2 Zero dangling aria-describedby and proper hint linkage in TransferPlanSandbox
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  assertLabelInName,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import {
  makeComponentHydratedSave,
  makeComponentMatch,
  makeComponentPlayer,
  makeComponentSquad,
  makeComponentStaff,
} from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { InteractivePitchBuilder } from './InteractivePitchBuilder';
import { MentoringOptimizerCard } from './MentoringOptimizerCard';
import { MobileClubHome } from './shell/MobileClubHome';
import { SquadDataTable } from './squad/SquadDataTable';
import { StatusPillOverflow } from './StatusPillOverflow';
import { DataQualityPanel } from './DataQualityPanel';
import { MatchLogCard } from './MatchLogCard';
import { AnalystComposer } from './analyst/AnalystComposer';
import { AppHeader } from './shell/AppHeader';
import { TransferPlanSandbox } from './TransferPlanSandbox';
import { buildEnrichedSquadRows, SQUAD_VIEW_PRESETS } from '../utils/squadViewHelpers';
import type { SaveDataQualityReport } from '../utils/saveDataQuality';
import type { PrioritizedStatusPill } from '../design/statusTokens';

function assertNoDanglingAriaControls(doc: Document, label: string): void {
  const els = Array.from(doc.querySelectorAll('[aria-controls]'));
  for (const el of els) {
    const raw = (el.getAttribute('aria-controls') || '').trim();
    if (!raw) continue;
    for (const id of raw.split(/\s+/)) {
      assert.ok(
        doc.getElementById(id) !== null,
        `${label}: aria-controls="${id}" on <${el.tagName.toLowerCase()}> must reference a mounted element`,
      );
    }
  }
}

function assertNoDanglingAriaDescribedBy(doc: Document, label: string): void {
  const els = Array.from(doc.querySelectorAll('[aria-describedby]'));
  for (const el of els) {
    const raw = (el.getAttribute('aria-describedby') || '').trim();
    if (!raw) continue;
    for (const id of raw.split(/\s+/)) {
      assert.ok(
        doc.getElementById(id) !== null,
        `${label}: aria-describedby="${id}" on <${el.tagName.toLowerCase()}> must reference a mounted element`,
      );
    }
  }
}

function assertNoRolelessLabeledGeneric(doc: Document, label: string): void {
  const generics = Array.from(doc.querySelectorAll('div[aria-label], span[aria-label]'));
  for (const el of generics) {
    const role = (el.getAttribute('role') || '').trim();
    assert.ok(
      role.length > 0,
      `${label}: <${el.tagName.toLowerCase()} aria-label="${el.getAttribute('aria-label')}"> must declare an explicit semantic role`,
    );
  }
}

describe('R528 ARIA contracts across 10 components', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('InteractivePitchBuilder: opponent shape ToggleButton satisfies Label in Name and mobile lens badge has zero roleless span aria-label', async () => {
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

    assertNoDanglingAriaControls(harness.document, 'InteractivePitchBuilder (initial)');
    assertNoRolelessLabeledGeneric(harness.document, 'InteractivePitchBuilder (initial)');

    // Mobile lens badges must use aria-hidden visual tokens + sr-only descriptions
    const pitchTiles = Array.from(
      harness.document.querySelectorAll('button[data-pitch-slot-id]'),
    ) as HTMLButtonElement[];
    assert.ok(pitchTiles.length >= 11, 'Expected 11 pitch slot tiles');
    assert.ok(
      pitchTiles.some((tile) => Boolean(tile.querySelector('span.sr-only'))),
      'Expected sr-only lens badge text inside pitch slot tiles',
    );

    // Open Opposition popover and check Label in Name in both unpressed and pressed states
    const oppTrigger = screen.getByRole('button', { name: /Opposition/i });
    assert.equal(oppTrigger.getAttribute('aria-controls'), null);
    fireEvent.click(oppTrigger);
    await waitFor(() => {
      assert.ok(screen.getByRole('region', { name: 'Opposition overlay controls' }));
    });
    assertNoDanglingAriaControls(harness.document, 'InteractivePitchBuilder (popover open)');

    const overlayToggle = screen.getByRole('button', { name: 'Show Overlay' });
    assert.equal(overlayToggle.getAttribute('aria-pressed'), 'false');
    const unpressedCheck = assertLabelInName(overlayToggle, { requirePrefix: true });

    fireEvent.click(overlayToggle);
    assert.equal(overlayToggle.getAttribute('aria-pressed'), 'true');
    const pressedCheck = assertLabelInName(overlayToggle, { requirePrefix: true });

    assert.equal(
      unpressedCheck.accessibleName,
      pressedCheck.accessibleName,
      'Opponent shape ToggleButton accessible name must remain stable across pressed states',
    );
  });

  test('MentoringOptimizerCard and MobileClubHome use semantic section/nav landmarks with zero roleless labeled divs', () => {
    const mentor = makeComponentPlayer({
      id: 'm-1',
      uid: 301,
      name: 'Veteran Captain',
      age: 34,
      position: 'MC',
      personality: 'Model Citizen',
      status: 'Starter',
      minutes: 2100,
      contractExpiryMonths: 4,
      attributes: { determination: 18, leadership: 17 },
    });
    const mentee1 = makeComponentPlayer({
      id: 'm-2',
      uid: 302,
      name: 'Young Prospect',
      age: 18,
      position: 'MC',
      ability: 2.0,
      potential: 4.5,
      personality: 'Balanced',
      status: 'Youth',
      minutes: 120,
      attributes: { determination: 14 },
    });
    const mentee2 = makeComponentPlayer({
      id: 'm-3',
      uid: 303,
      name: 'Second Prospect',
      age: 19,
      position: 'MC',
      ability: 2.0,
      potential: 4.0,
      personality: 'Balanced',
      status: 'Youth',
      minutes: 620,
      attributes: { determination: 14 },
    });

    const { unmount } = render(
      <MentoringOptimizerCard
        players={[mentor, mentee1, mentee2]}
        clubName="Arsenal"
        saveDate="01/03/2027"
      />,
    );

    assertNoRolelessLabeledGeneric(harness.document, 'MentoringOptimizerCard');
    const alertsSection = harness.document.querySelector('section[aria-label="Lifecycle Alerts"]');
    assert.ok(alertsSection !== null, 'Expected <section aria-label="Lifecycle Alerts">');
    unmount();

    const baseMobileProps = {
      clubName: 'Arsenal',
      saveDate: '01/03/2027',
      hydrated: makeComponentHydratedSave(),
      players: makeComponentSquad(),
      matches: [makeComponentMatch()],
      staff: [makeComponentStaff()],
      leagueRecordLabel: '1st · 62 pts',
      leagueStandingSub: 'W19 D5 L2',
      nextFixture: 'Chelsea (H)',
      balance: '£48.2M',
      wageSpend: '£2.4M/wk',
      activeShape: '4-3-3 DM Wide',
      onOpenSection: () => {},
      onSelectPlayer: () => {},
      onQuickSync: () => {},
      onLoadSampleClub: () => {},
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => {},
      onAskAnalystPrompt: () => {},
    };

    const resWithSave = render(<MobileClubHome {...baseMobileProps} hasSave />);
    assertNoRolelessLabeledGeneric(harness.document, 'MobileClubHome (hasSave)');
    assert.ok(
      harness.document.querySelector('nav[aria-label="Club sections"]') !== null,
      'Expected <nav aria-label="Club sections"> when hasSave is true',
    );
    resWithSave.unmount();

    render(<MobileClubHome {...baseMobileProps} hasSave={false} hydrated={null} players={[]} />);
    assertNoRolelessLabeledGeneric(harness.document, 'MobileClubHome (no save)');
    assert.ok(
      harness.document.querySelector('nav[aria-label="Club sections"]') !== null,
      'Expected <nav aria-label="Club sections"> when hasSave is false',
    );
  });

  test('SquadDataTable and StatusPillOverflow replace roleless span aria-label with aria-hidden tokens and sr-only text', async () => {
    const players = [
      makeComponentPlayer({
        id: 'ban-1',
        uid: 401,
        name: 'Banned Player',
      }),
      makeComponentPlayer({
        id: 'cup-ban-1',
        uid: 402,
        name: 'Cup Ban Player',
      }),
      makeComponentPlayer({
        id: 'inj-1',
        uid: 403,
        name: 'Injured Player',
        status: 'Injured',
      }),
      makeComponentPlayer({
        id: 'loan-1',
        uid: 404,
        name: 'Loan Player',
        onLoan: true,
      }),
      makeComponentPlayer({
        id: 'trial-1',
        uid: 405,
        name: 'Trial Player',
        onTrial: true,
      }),
    ];
    const rows = buildEnrichedSquadRows(players, undefined, 'Premier League').map((row) => {
      if (row.player.id === 'ban-1') {
        return { ...row, isBanned: true, activeBanMatches: 2, activeBanTooltip: 'Red card ban' };
      }
      if (row.player.id === 'cup-ban-1') {
        return {
          ...row,
          isBanned: false,
          hasOtherCompBan: true,
          activeBanMatches: 1,
          activeBanTooltip: 'FA Cup ban',
        };
      }
      if (row.player.id === 'inj-1') {
        return { ...row, isInjured: true };
      }
      return row;
    });

    const { unmount } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadDataTable
            activePreset={SQUAD_VIEW_PRESETS[0]}
            activeColumns={['pos', 'age']}
            sortBy="rating"
            sortDir="desc"
            handleHeaderSortClick={() => {}}
            visibleRows={rows}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    assertNoRolelessLabeledGeneric(harness.document, 'SquadDataTable');
    const srTexts = Array.from(harness.document.querySelectorAll('span.sr-only')).map((el) =>
      (el.textContent || '').trim(),
    );
    assert.ok(srTexts.some((t) => /Suspended for 2 matches/.test(t)));
    assert.ok(srTexts.some((t) => /Currently injured/.test(t)));
    assert.ok(srTexts.some((t) => /On loan/.test(t)));
    assert.ok(srTexts.some((t) => /On trial/.test(t)));
    unmount();

    const pills: PrioritizedStatusPill[] = [
      {
        id: 'p1',
        label: 'INJ',
        compactLabel: 'I',
        ariaLabel: 'Currently injured (3 weeks)',
        tone: 'critical',
        priority: 1,
      },
      {
        id: 'p2',
        label: 'BAN',
        ariaLabel: 'Suspended for 1 match',
        tone: 'warning',
        priority: 2,
      },
    ];
    render(<StatusPillOverflow pills={pills} maxVisible={1} />);
    assertNoRolelessLabeledGeneric(harness.document, 'StatusPillOverflow (collapsed)');
    assertNoDanglingAriaControls(harness.document, 'StatusPillOverflow (collapsed)');

    const moreBtn = screen.getByRole('button', { name: /Show 1 more status tag/i });
    fireEvent.click(moreBtn);
    await waitFor(() => {
      assert.equal(moreBtn.getAttribute('aria-expanded'), 'true');
    });
    assertNoRolelessLabeledGeneric(harness.document, 'StatusPillOverflow (expanded)');
    assertNoDanglingAriaControls(harness.document, 'StatusPillOverflow (expanded)');
  });

  test('DataQualityPanel, MatchLogCard (all 3 Edit triggers), AnalystComposer, and AppHeader emit zero dangling aria-controls', async () => {
    // 1. DataQualityPanel
    const report: SaveDataQualityReport = {
      scorePct: 92,
      checks: { passed: 19, missing: 6, total: 25 },
      coverage: { supplied: 19, partial: 0, missing: 6, total: 25 },
      decoderName: 'fmsave',
      decoderVersion: '0.20.0',
      saveDate: '01/03/2027',
      sections: [
        {
          id: 'squad',
          title: 'Squad',
          scorePct: 92,
          populatedCount: 25,
          totalCount: 25,
          gaps: [
            { key: 'g1', label: 'Gap 1', missing: 1, total: 25, severity: 'warn' },
            { key: 'g2', label: 'Gap 2', missing: 1, total: 25, severity: 'warn' },
            { key: 'g3', label: 'Gap 3', missing: 1, total: 25, severity: 'warn' },
            { key: 'g4', label: 'Gap 4', missing: 1, total: 25, severity: 'warn' },
            { key: 'g5', label: 'Gap 5', missing: 1, total: 25, severity: 'warn' },
            { key: 'g6', label: 'Gap 6', missing: 1, total: 25, severity: 'warn' },
          ],
        },
      ],
      missingSections: [],
      warnings: ['Minor warning'],
    } as unknown as SaveDataQualityReport;
    const dq = render(<DataQualityPanel report={report} />);
    const dqBtn = screen.getByRole('button', { name: /Show all data-quality details/i });
    assert.equal(dqBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(dqBtn.getAttribute('aria-controls'), null);
    assertNoDanglingAriaControls(harness.document, 'DataQualityPanel (collapsed)');
    fireEvent.click(dqBtn);
    assert.equal(dqBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(dqBtn.getAttribute('aria-controls'), 'hub-data-quality-details');
    assertNoDanglingAriaControls(harness.document, 'DataQualityPanel (expanded)');
    dq.unmount();

    // 2. MatchLogCard (with stats AND without stats -> covers all 3 Edit triggers)
    const matchWithStats = makeComponentMatch({ id: 'match-stats' });
    const matchNoStats = makeComponentMatch({
      id: 'match-nostats',
      xGFor: null,
      xGAgainst: null,
      possession: null,
      shotsFor: '',
      shotsAgainst: '',
      passCompletion: null,
    });
    for (const [label, match] of [
      ['MatchLogCard (with stats)', matchWithStats],
      ['MatchLogCard (no stats)', matchNoStats],
    ] as const) {
      const ml = render(
        <MatchLogCard
          match={match}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={() => {}}
        />,
      );
      assertNoDanglingAriaControls(harness.document, `${label} collapsed`);
      const editButtons = Array.from(harness.document.querySelectorAll('button')).filter(
        (b) => (b.textContent || '').trim() === 'Edit',
      );
      assert.ok(editButtons.length >= 2, `${label}: expected mobile and desktop Edit triggers`);
      for (const btn of editButtons) {
        assert.equal(btn.getAttribute('aria-expanded'), 'false');
        assert.equal(btn.getAttribute('aria-controls'), null);
      }
      fireEvent.click(editButtons[0]);
      assertNoDanglingAriaControls(harness.document, `${label} expanded`);
      assert.ok(
        harness.document.querySelector('form[data-purpose="inline-edit-panel"]') !== null,
        `${label}: expected inline edit form to mount`,
      );
      ml.unmount();
    }

    // 3. AnalystComposer (preserves ref forwarding + aria-haspopup="menu")
    const ac = render(
      <AnalystComposer
        messageInput=""
        onMessageInputChange={() => {}}
        onSubmit={() => {}}
        isSending={false}
        isDecoding={false}
        hasLoadedSave
        decodeTarget="local"
        onDecodeTargetChange={() => {}}
        fastSync={false}
        onFastSyncToggle={() => {}}
        onFilesSelected={() => {}}
        onPasteButtonClick={() => {}}
        onTextareaPaste={() => {}}
        syncStatusLabel="On-device Sync"
        syncStatusWarning={false}
      />,
    );
    const attachBtn = screen.getByRole('button', {
      name: 'Attach .fm save, squad view, image, or paste',
    });
    assert.equal(attachBtn.getAttribute('aria-haspopup'), 'menu');
    assert.equal(attachBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(attachBtn.getAttribute('aria-controls'), null);
    assertNoDanglingAriaControls(harness.document, 'AnalystComposer (collapsed)');
    fireEvent.click(attachBtn);
    assert.equal(attachBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(attachBtn.getAttribute('aria-controls'), 'analyst-composer-attach-menu');
    assertNoDanglingAriaControls(harness.document, 'AnalystComposer (expanded)');
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    await waitFor(() => {
      assert.equal(attachBtn.getAttribute('aria-expanded'), 'false');
    });
    assert.equal(attachBtn.getAttribute('aria-controls'), null);
    assert.ok(
      harness.document.activeElement === attachBtn,
      'Escape must restore focus to AnalystComposer DisclosureButton via forwarded ref',
    );
    ac.unmount();

    // 4. AppHeader (closed vs open)
    const noop = () => {};
    const emptyRef = { current: null };
    const baseHeaderProps = {
      clubName: 'Arsenal',
      activeTab: 'tactics' as const,
      mobileHomeOpen: false,
      hubPanel: 'analyst' as const,
      squadCount: 25,
      matchCount: 12,
      staffCount: 8,
      hasData: true,
      backgroundSync: null,
      quickFmInputRef: emptyRef,
      backupInputRef: emptyRef,
      onSelectTab: noop,
      onOpenHome: noop,
      onOpenMobileSection: noop,
      onToggleMenu: noop,
      onQuickSync: noop,
      onQuickFmPicked: noop,
      onImportBackup: noop,
      onOpenSearch: noop,
      onOpenKnowledgeBase: noop,
      onOpenShare: noop,
      onExportBackup: noop,
      onResetMemory: noop,
    };
    const closedHeader = render(<AppHeader {...baseHeaderProps} isMenuOpen={false} />);
    const closedMenuBtn = screen.getByRole('button', { name: 'Open navigation menu' });
    assert.equal(closedMenuBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(closedMenuBtn.getAttribute('aria-controls'), null);
    assertNoDanglingAriaControls(harness.document, 'AppHeader (closed)');
    closedHeader.unmount();

    render(<AppHeader {...baseHeaderProps} isMenuOpen />);
    const openMenuBtn = screen.getByRole('button', { name: 'Open navigation menu' });
    assert.equal(openMenuBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(openMenuBtn.getAttribute('aria-controls'), 'mobile-more-sheet');
  });

  test('TransferPlanSandbox links #plan-fee-hint and sets #plan-player aria-describedby only when a player is selected', () => {
    const squad = [
      makeComponentPlayer({
        id: 'tp-1',
        uid: 501,
        name: 'Bukayo Saka',
        position: 'AM (R)',
        wagePw: 295_000,
      }),
    ];
    const finance = {
      balance: 40_000_000,
      monthlyNet: 1_200_000,
      monthlyBurnRate: null,
      wagePayrollWeekly: 2_400_000,
      wageBudgetWeekly: 3_000_000,
      currencySymbol: '£',
      baselineRunwayMonths: null,
      baselineRunwayLabel: 'Positive',
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="arsenal"
          sessionResetNonce={0}
          storage={harness.window.localStorage}
        >
          <TransferPlanSandbox squad={squad} finance={finance} />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Default 'sign' mode: #plan-fee links plan-fee-hint
    const feeInputSign = harness.document.getElementById('plan-fee');
    assert.ok(feeInputSign !== null, 'Expected #plan-fee input in sign mode');
    assert.equal(feeInputSign.getAttribute('aria-describedby'), 'plan-fee-hint');
    assertNoDanglingAriaDescribedBy(harness.document, 'TransferPlanSandbox (sign)');

    // Switch to 'sell' mode: #plan-player has no selected player -> omits aria-describedby
    fireEvent.click(screen.getByRole('button', { name: 'Sell' }));
    const playerSelect = harness.document.getElementById('plan-player') as HTMLSelectElement | null;
    assert.ok(playerSelect !== null, 'Expected #plan-player select in sell mode');
    assert.equal(playerSelect.getAttribute('aria-describedby'), null);
    assert.equal(harness.document.getElementById('plan-player-hint'), null);
    const feeInputSell = harness.document.getElementById('plan-fee');
    assert.ok(feeInputSell !== null, 'Expected #plan-fee input in sell mode');
    assert.equal(feeInputSell.getAttribute('aria-describedby'), 'plan-fee-hint');
    assertNoDanglingAriaDescribedBy(harness.document, 'TransferPlanSandbox (sell, unselected)');

    // Select a player -> #plan-player-hint mounts and aria-describedby links to it
    fireEvent.change(playerSelect, { target: { value: 'tp-1' } });
    assert.equal(playerSelect.getAttribute('aria-describedby'), 'plan-player-hint');
    assert.ok(
      harness.document.getElementById('plan-player-hint') !== null,
      'Expected #plan-player-hint to mount when player is selected',
    );
    assertNoDanglingAriaDescribedBy(harness.document, 'TransferPlanSandbox (sell, selected)');
  });

  test('R732: DataQualityPanel renders Diagnostics as h2 and child sections as h3 (no heading skip)', () => {
    const report = {
      scorePct: 88,
      checks: { passed: 22, missing: 3, total: 25 },
      coverage: { supplied: 22, partial: 0, missing: 3, total: 25 },
      decoderName: 'fmsave',
      decoderVersion: '0.22.0',
      saveDate: '03/10/2027',
      sections: [
        {
          id: 'squad',
          title: 'Squad',
          scorePct: 88,
          populatedCount: 22,
          totalCount: 25,
          gaps: [
            { key: 'g1', label: 'Wage missing', missing: 1, total: 25, severity: 'warn' },
            { key: 'g2', label: 'Optional note', missing: 1, total: 25, severity: 'info' },
          ],
        },
      ],
      missingSections: [],
      warnings: ['Minor warning'],
    } as unknown as SaveDataQualityReport;

    render(<DataQualityPanel report={report} />);

    const cardHeading = harness.document.getElementById('hub-data-quality-heading');
    assert.ok(cardHeading, 'Expected #hub-data-quality-heading to render');
    assert.equal(cardHeading.tagName, 'H2');

    const gapsHeading = screen.getByText('Gaps to review');
    assert.equal(gapsHeading.tagName, 'H3');

    fireEvent.click(screen.getByRole('button', { name: /Show all data-quality details/i }));

    assert.equal(screen.getByText('Optional gaps').tagName, 'H3');
    assert.equal(screen.getByText('Reader notes').tagName, 'H3');
  });

  test('R732: CalibrationGovernanceTab scrollable Governance probes list is a keyboard-focusable named region', () => {
    const source = readFileSync(
      new URL('./calibration/CalibrationGovernanceTab.tsx', import.meta.url),
      'utf8',
    );
    assert.match(source, /role="region"/);
    assert.match(source, /aria-label="Governance probes"/);
    assert.match(source, /tabIndex=\{0\}/);
  });
});
