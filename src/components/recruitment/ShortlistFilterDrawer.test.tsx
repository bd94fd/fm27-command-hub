/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { useState } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  within,
} from '../../test/domTestHarness';
import { COMPACT_SHELL_MEDIA_QUERY } from '../../utils/viewportBreakpoints';
import { ShortlistFilterDrawer } from './ShortlistFilterDrawer';
import type { ShortlistFilterPreset } from '../../utils/shortlistFilterPresets';
import type {
  ShortlistLoanRealismFilter,
  ShortlistNumericRangeFilters,
  ShortlistPreferredFootFilter,
  ShortlistSigningRealismFilter,
} from '../../utils/shortlistFilterEngine';
import type { AttributeFilterRule, RoleMatchMode } from '../../utils/playerFilterPredicates';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../../utils/usageSignals';

function makePreset(id: string, name: string): ShortlistFilterPreset {
  return {
    id,
    name,
    createdAt: '2027-03-01T10:00:00.000Z',
    ranges: {},
    preferredFoot: 'ALL',
    nationality: '',
    hasReleaseClause: false,
    ipRole: 'ALL',
    oopRole: 'ALL',
    roleMatchMode: 'fit',
    roleFitMinPct: 0,
    attributeRules: [],
  };
}

function ShortlistFilterDrawerHarness({
  initialPresets,
}: {
  initialPresets: ShortlistFilterPreset[];
}) {
  const [presets, setPresets] = useState<ShortlistFilterPreset[]>(initialPresets);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [numericRanges, setNumericRanges] = useState<ShortlistNumericRangeFilters>({});
  const [preferredFoot, setPreferredFoot] = useState<ShortlistPreferredFootFilter>('ALL');
  const [nationalityFilter, setNationalityFilter] = useState('');
  const [hasReleaseClauseOnly, setHasReleaseClauseOnly] = useState(false);
  const [ipRoleFilter, setIpRoleFilter] = useState('ALL');
  const [oopRoleFilter, setOopRoleFilter] = useState('ALL');
  const [roleMatchMode, setRoleMatchMode] = useState<RoleMatchMode>('fit');
  const [roleFitMinPct, setRoleFitMinPct] = useState(0);
  const [attributeRules, setAttributeRules] = useState<AttributeFilterRule[]>([]);

  return (
    <ShortlistFilterDrawer
      filtersOpen={true}
      numericRanges={numericRanges}
      setNumericRanges={setNumericRanges}
      preferredFoot={preferredFoot}
      setPreferredFoot={setPreferredFoot}
      nationalityFilter={nationalityFilter}
      setNationalityFilter={setNationalityFilter}
      hasReleaseClauseOnly={hasReleaseClauseOnly}
      setHasReleaseClauseOnly={setHasReleaseClauseOnly}
      ipRoleFilter={ipRoleFilter}
      setIpRoleFilter={setIpRoleFilter}
      oopRoleFilter={oopRoleFilter}
      setOopRoleFilter={setOopRoleFilter}
      roleMatchMode={roleMatchMode}
      setRoleMatchMode={setRoleMatchMode}
      roleFitMinPct={roleFitMinPct}
      setRoleFitMinPct={setRoleFitMinPct}
      attributeRules={attributeRules}
      setAttributeRules={setAttributeRules}
      presets={presets}
      activePresetId={activePresetId}
      onApplyPreset={(preset) => setActivePresetId(preset.id)}
      onSavePreset={(name) =>
        setPresets((prev) => [...prev, makePreset(`preset-${prev.length + 1}`, name)])
      }
      onRenamePreset={(id, nextName) =>
        setPresets((prev) => prev.map((p) => (p.id === id ? { ...p, name: nextName } : p)))
      }
      onDeletePreset={(id) => setPresets((prev) => prev.filter((p) => p.id !== id))}
      hasAnyActiveFilter={false}
      onResetFilters={() => {}}
    />
  );
}

test('R651: ShortlistFilterDrawer retains keyboard focus across preset rename submit/cancel, delete neighbors, and save submit/cancel', () => {
  const harness = createComponentTestHarness();
  try {
    render(
      <ShortlistFilterDrawerHarness
        initialPresets={[
          makePreset('p-1', 'U23 Wingbacks'),
          makePreset('p-2', 'Bargain CBs'),
          makePreset('p-3', 'Free Agents'),
        ]}
      />,
    );

    // 1. Rename cancel returns focus to that preset row
    fireEvent.click(screen.getByRole('button', { name: 'Rename preset Bargain CBs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel rename preset' }));
    assert.notEqual(document.activeElement, document.body);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Bargain CBs' }));

    // 2. Rename submit returns focus to the renamed preset row
    fireEvent.click(screen.getByRole('button', { name: 'Rename preset Bargain CBs' }));
    const renameInput = screen.getByRole('textbox', { name: 'Rename filter preset' });
    fireEvent.change(renameInput, { target: { value: 'Ball-Playing CBs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rename preset' }));
    assert.notEqual(document.activeElement, document.body);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Ball-Playing CBs' }));

    // 3. Delete middle preset moves focus to the next surviving preset ("Free Agents")
    fireEvent.click(screen.getByRole('button', { name: 'Delete preset Ball-Playing CBs' }));
    assert.notEqual(document.activeElement, document.body);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Free Agents' }));

    // 4. Delete last preset moves focus to the previous surviving preset ("U23 Wingbacks")
    fireEvent.click(screen.getByRole('button', { name: 'Delete preset Free Agents' }));
    assert.notEqual(document.activeElement, document.body);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'U23 Wingbacks' }));

    // 5. Delete final preset moves focus to the "Save Preset" button
    fireEvent.click(screen.getByRole('button', { name: 'Delete preset U23 Wingbacks' }));
    assert.notEqual(document.activeElement, document.body);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Save Preset' }));

    // 6. Save cancel returns focus to "Save Preset" button
    fireEvent.click(screen.getByRole('button', { name: 'Save Preset' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel saving preset' }));
    assert.notEqual(document.activeElement, document.body);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Save Preset' }));

    // 7. Save submit returns focus to "Save Preset" button
    fireEvent.click(screen.getByRole('button', { name: 'Save Preset' }));
    const newNameInput = screen.getByRole('textbox', { name: 'New filter preset name' });
    fireEvent.change(newNameInput, { target: { value: 'Pressing Striker' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.notEqual(document.activeElement, document.body);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Save Preset' }));

    // 8. Applying a preset marks it active and filter inputs update state
    const createdPresetButton = screen.getByRole('button', { name: 'Pressing Striker' });
    fireEvent.click(createdPresetButton);
    assert.equal(createdPresetButton.getAttribute('aria-pressed'), 'true');
    fireEvent.change(screen.getByLabelText('Preferred Foot'), { target: { value: 'Left' } });
    fireEvent.change(screen.getByLabelText('Nationality filter'), { target: { value: 'Brazil' } });
  } finally {
    harness.cleanup();
  }
});

test('R672: ShortlistFilterDrawer emits shortlist_eligibility_filter_changed on real passport and U18 filter changes', async () => {
  const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
  const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');

  const harness = createComponentTestHarness({ width: 1280, height: 900 });
  const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();

  try {
    await initTelemetry(
      { posthogKey: 'phc_r671_eligibility_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const EligibilityHarness: React.FC = () => {
      const [passportFilter, setPassportFilter] = useState<
        'ALL' | 'DOMESTIC' | 'EU_EEA' | 'NON_EU' | 'NO_WORK_PERMIT'
      >('ALL');
      const [hideForeignU18, setHideForeignU18] = useState(false);

      return (
        <ShortlistFilterDrawer
          filtersOpen={true}
          numericRanges={{}}
          setNumericRanges={() => {}}
          preferredFoot="ALL"
          setPreferredFoot={() => {}}
          nationalityFilter=""
          setNationalityFilter={() => {}}
          hasReleaseClauseOnly={false}
          setHasReleaseClauseOnly={() => {}}
          ipRoleFilter="ALL"
          setIpRoleFilter={() => {}}
          oopRoleFilter="ALL"
          setOopRoleFilter={() => {}}
          roleMatchMode="fit"
          setRoleMatchMode={() => {}}
          roleFitMinPct={0}
          setRoleFitMinPct={() => {}}
          attributeRules={[]}
          setAttributeRules={() => {}}
          passportFilter={passportFilter}
          setPassportFilter={setPassportFilter}
          hideForeignU18={hideForeignU18}
          setHideForeignU18={setHideForeignU18}
          presets={[]}
          activePresetId={null}
          onApplyPreset={() => {}}
          onSavePreset={() => {}}
          onRenamePreset={() => {}}
          onDeletePreset={() => {}}
          hasAnyActiveFilter={false}
          onResetFilters={() => {}}
        />
      );
    };

    render(<EligibilityHarness />);

    // Initial mount emits nothing
    assert.equal(captured.length, 0);

    // Clicking already-active "All Passports" is a no-op
    fireEvent.click(screen.getByRole('button', { name: 'All Passports' }));
    assert.equal(captured.length, 0);

    // Selecting EU / EEA emits passport change; clicking again is a no-op
    fireEvent.click(screen.getByRole('button', { name: 'EU / EEA' }));
    fireEvent.click(screen.getByRole('button', { name: 'EU / EEA' }));

    // Toggling Hide Foreign U18 emits foreign_u18 change with current passport filter
    const u18Switch = screen.getByRole('switch', { name: /Hide Foreign U18/i });
    fireEvent.click(u18Switch);
    fireEvent.click(u18Switch);

    assert.deepEqual(captured, [
      {
        event: 'shortlist_eligibility_filter_changed',
        properties: {
          app_version: '1.0.0',
          filter_kind: 'passport',
          passport_filter: 'EU_EEA',
          hide_foreign_u18: false,
        },
      },
      {
        event: 'shortlist_eligibility_filter_changed',
        properties: {
          app_version: '1.0.0',
          filter_kind: 'foreign_u18',
          passport_filter: 'EU_EEA',
          hide_foreign_u18: true,
        },
      },
      {
        event: 'shortlist_eligibility_filter_changed',
        properties: {
          app_version: '1.0.0',
          filter_kind: 'foreign_u18',
          passport_filter: 'EU_EEA',
          hide_foreign_u18: false,
        },
      },
    ]);
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  }
});

test('R688/R710: ShortlistFilterDrawer enforces desktop modal semantics, focus trap, scoped Escape, and trigger focus restoration', () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });

  function ModalTriggerHarness() {
    const [open, setOpen] = useState(false);
    const [presets, setPresets] = useState<ShortlistFilterPreset[]>([
      makePreset('p-1', 'U23 Wingbacks'),
    ]);
    return (
      <div>
        <button type="button" onClick={() => setOpen(true)}>
          Open Shortlist Filters
        </button>
        <ShortlistFilterDrawer
          filtersOpen={open}
          onClose={() => setOpen(false)}
          numericRanges={{}}
          setNumericRanges={() => {}}
          preferredFoot="ALL"
          setPreferredFoot={() => {}}
          nationalityFilter=""
          setNationalityFilter={() => {}}
          hasReleaseClauseOnly={false}
          setHasReleaseClauseOnly={() => {}}
          ipRoleFilter="ALL"
          setIpRoleFilter={() => {}}
          oopRoleFilter="ALL"
          setOopRoleFilter={() => {}}
          roleMatchMode="fit"
          setRoleMatchMode={() => {}}
          roleFitMinPct={0}
          setRoleFitMinPct={() => {}}
          attributeRules={[]}
          setAttributeRules={() => {}}
          presets={presets}
          activePresetId={null}
          onApplyPreset={() => {}}
          onSavePreset={(name) =>
            setPresets((prev) => [...prev, makePreset(`p-${prev.length + 1}`, name)])
          }
          onRenamePreset={() => {}}
          onDeletePreset={() => {}}
          hasAnyActiveFilter={false}
          onResetFilters={() => {}}
        />
      </div>
    );
  }

  try {
    render(<ModalTriggerHarness />);
    const trigger = screen.getByRole('button', { name: 'Open Shortlist Filters' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Shortlist Filters' });
    assert.equal(dialog.id, 'shortlist-filter-drawer');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(dialog.getAttribute('aria-labelledby'), 'shortlist-filter-drawer-title');
    assert.equal(dialog.getAttribute('tabindex'), '-1');
    assert.match(dialog.className, /desktop-shell:fixed/);

    const closeBtn = screen.getByRole('button', { name: 'Close filter drawer' });
    assert.equal(
      document.activeElement,
      closeBtn,
      'Opening the desktop drawer must move focus to the first focusable control',
    );

    // Shift+Tab from first control wraps to last focusable control inside the dialog
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    assert.ok(
      dialog.contains(document.activeElement) && document.activeElement !== closeBtn,
      'Shift+Tab on first focusable control must wrap to last control inside dialog',
    );

    // Tab from last control wraps back to first focusable control
    fireEvent.keyDown(dialog, { key: 'Tab' });
    assert.equal(
      document.activeElement,
      closeBtn,
      'Tab on last focusable control must wrap to first control inside dialog',
    );

    // Escape cancels inline rename form first and restores focus to preset pill
    fireEvent.click(screen.getByRole('button', { name: 'Rename preset U23 Wingbacks' }));
    assert.ok(screen.getByRole('textbox', { name: 'Rename filter preset' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.ok(
      screen.getByRole('dialog', { name: 'Shortlist Filters' }),
      'Escape during inline rename must keep drawer open',
    );
    assert.equal(
      document.activeElement,
      screen.getByRole('button', { name: 'U23 Wingbacks' }),
      'Canceling inline rename via Escape must restore focus to preset pill',
    );

    // Escape cancels inline save preset form first and restores focus to Save Preset button
    fireEvent.click(screen.getByRole('button', { name: 'Save Preset' }));
    assert.ok(screen.getByRole('textbox', { name: 'New filter preset name' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.ok(
      screen.getByRole('dialog', { name: 'Shortlist Filters' }),
      'Escape during inline save must keep drawer open',
    );
    assert.equal(
      document.activeElement,
      screen.getByRole('button', { name: 'Save Preset' }),
      'Canceling inline save via Escape must restore focus to Save Preset button',
    );

    // Subsequent Escape closes the dialog and restores focus to trigger
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: 'Shortlist Filters' }), null);
    assert.equal(
      document.activeElement,
      trigger,
      'Closing the desktop drawer via Escape must restore focus to the trigger',
    );

    // Close button and backdrop click close directly
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Close filter drawer' }));
    assert.equal(screen.queryByRole('dialog', { name: 'Shortlist Filters' }), null);
    assert.equal(document.activeElement, trigger);

    fireEvent.click(trigger);
    fireEvent.click(screen.getByTestId('shortlist-filter-drawer-backdrop'));
    assert.equal(screen.queryByRole('dialog', { name: 'Shortlist Filters' }), null);
    assert.equal(document.activeElement, trigger);
  } finally {
    harness.cleanup();
  }
});

test('R710: ShortlistFilterDrawer keeps inline region semantics on compact viewports and cancels inline forms on Escape', () => {
  const harness = createComponentTestHarness({
    width: 390,
    height: 844,
    matchMedia: (query) => query === COMPACT_SHELL_MEDIA_QUERY,
  });
  let closeCalls = 0;

  try {
    render(
      <ShortlistFilterDrawer
        filtersOpen={true}
        onClose={() => {
          closeCalls += 1;
        }}
        numericRanges={{}}
        setNumericRanges={() => {}}
        preferredFoot="ALL"
        setPreferredFoot={() => {}}
        nationalityFilter=""
        setNationalityFilter={() => {}}
        hasReleaseClauseOnly={false}
        setHasReleaseClauseOnly={() => {}}
        ipRoleFilter="ALL"
        setIpRoleFilter={() => {}}
        oopRoleFilter="ALL"
        setOopRoleFilter={() => {}}
        roleMatchMode="fit"
        setRoleMatchMode={() => {}}
        roleFitMinPct={0}
        setRoleFitMinPct={() => {}}
        attributeRules={[]}
        setAttributeRules={() => {}}
        presets={[makePreset('p-1', 'Compact Preset')]}
        activePresetId={null}
        onApplyPreset={() => {}}
        onSavePreset={() => {}}
        onRenamePreset={() => {}}
        onDeletePreset={() => {}}
        hasAnyActiveFilter={false}
        onResetFilters={() => {}}
      />,
    );

    const region = screen.getByRole('region', { name: 'Shortlist filter drawer' });
    assert.equal(region.id, 'shortlist-filter-drawer');
    assert.equal(region.getAttribute('role'), null);
    assert.equal(region.getAttribute('aria-modal'), null);
    assert.equal(screen.queryByRole('dialog'), null);

    // Escape inside inline save form cancels the form without calling onClose
    fireEvent.click(screen.getByRole('button', { name: 'Save Preset' }));
    const saveInput = screen.getByRole('textbox', { name: 'New filter preset name' });
    fireEvent.keyDown(saveInput, { key: 'Escape' });
    assert.equal(closeCalls, 0);
    assert.equal(screen.queryByRole('textbox', { name: 'New filter preset name' }), null);
    assert.equal(document.activeElement, screen.getByRole('button', { name: 'Save Preset' }));
  } finally {
    harness.cleanup();
  }
});

test('R715 / R771: Hide Future Contract Entries defaults off (opt-in), toggles cleanly in ShortlistFilterDrawer, and supports hidden search match recovery', async () => {
  const {
    countHiddenSearchMatches,
    EMPTY_SHORTLIST_ADVANCED_FILTERS,
    matchesShortlistAdvancedFilters,
  } = await import('../../utils/shortlistFilterEngine');
  const { loadShortlistFilterPresets } = await import('../../utils/shortlistFilterPresets');

  // 1. Default filter state keeps future contract entries visible (opt-in hiding)
  assert.equal(EMPTY_SHORTLIST_ADVANCED_FILTERS.hideAgreedFutureTransfers, false);

  const makeAdvice = (
    overrides: Partial<import('../../types/fmSave').RecruitmentTarget>,
  ): import('../../utils/shortlistAdviceEngine').ShortlistTargetAdvice =>
    ({
      target: {
        uid: 1,
        name: 'Player',
        age: 20,
        primaryPosition: 'MC',
        positions: ['MC'],
        currentClub: 'Club',
        nationality: 'Croatia',
        ...overrides,
      },
      tier: 'fills_gap_now',
      tierLabel: 'Fills Gap',
      badgeTone: 'emerald',
      ipRoleFitPct: 80,
      oopRoleFitPct: 75,
      bestIpRole: 'Central Midfielder',
      bestOopRole: 'Central Midfielder',
      character: { personalityLabel: 'Balanced' },
      headline: 'Midfield prospect',
      budget: { dealRoute: 'transfer', feeLabel: '£1M' },
    }) as unknown as import('../../utils/shortlistAdviceEngine').ShortlistTargetAdvice;

  const agreedItem = makeAdvice({
    uid: 101,
    name: 'Luka Modric Jr',
    currentClub: 'Dinamo Zagreb',
    hasAgreedFutureTransfer: true,
    agreedTransferClub: 'Real Madrid',
    agreedTransferDate: '2027-07-01',
    agreedTransferType: 'permanent',
  });
  const openItem = makeAdvice({
    uid: 102,
    name: 'Luka Open',
    currentClub: 'Hajduk Split',
    hasAgreedFutureTransfer: false,
  });

  // Omitted or false filter never hides flagged targets; explicit true hides them
  assert.equal(
    matchesShortlistAdvancedFilters(agreedItem, {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      hideAgreedFutureTransfers: undefined,
    }),
    true,
  );
  assert.equal(
    matchesShortlistAdvancedFilters(agreedItem, {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      hideAgreedFutureTransfers: false,
    }),
    true,
  );
  assert.equal(
    matchesShortlistAdvancedFilters(agreedItem, {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      hideAgreedFutureTransfers: true,
    }),
    false,
  );
  assert.equal(
    matchesShortlistAdvancedFilters(openItem, {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      hideAgreedFutureTransfers: true,
    }),
    true,
  );

  // Hidden search match recovery counts future-contract targets matching the user's query when opt-in filter is on
  const hiddenSummary = countHiddenSearchMatches([agreedItem, openItem], 'Modric', {
    hideAgreedFutureTransfers: true,
    hideUnavailableOrDismissed: false,
    isUnavailableOrDismissed: () => false,
  });
  assert.equal(hiddenSummary.totalHiddenMatches, 1);
  assert.equal(hiddenSummary.agreedTransferMatches, 1);
  const emptyQuerySummary = countHiddenSearchMatches([agreedItem, openItem], '', {
    hideAgreedFutureTransfers: true,
    hideUnavailableOrDismissed: false,
    isUnavailableOrDismissed: () => false,
  });
  assert.equal(emptyQuerySummary.totalHiddenMatches, 0);

  // Legacy preset JSON omitting hideAgreedFutureTransfers defaults to false, while explicit true is preserved
  const legacyRaw = JSON.stringify([
    {
      id: 'legacy-1',
      name: 'Legacy Preset',
      tierFilter: 'ALL',
      posFilter: 'ALL',
      ranges: {},
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 0,
      attributeRules: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'opt-in-1',
      name: 'Opt-In Hide Preset',
      tierFilter: 'ALL',
      posFilter: 'ALL',
      ranges: {},
      hideAgreedFutureTransfers: true,
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 0,
      attributeRules: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  const legacyParsed = loadShortlistFilterPresets({
    getItem: () => legacyRaw,
  } as unknown as Storage);
  assert.equal(legacyParsed.length, 2);
  assert.equal(legacyParsed[0].hideAgreedFutureTransfers, false);
  assert.equal(legacyParsed[1].hideAgreedFutureTransfers, true);

  // 2. Drawer switch toggles Hide Future Contract Entries (defaults off)
  const harness = createComponentTestHarness({ width: 1280, height: 900 });
  try {
    let hideAgreed = false;
    const setHideAgreed: React.Dispatch<React.SetStateAction<boolean>> = (next) => {
      hideAgreed = typeof next === 'function' ? next(hideAgreed) : next;
    };
    const { rerender } = render(
      <ShortlistFilterDrawer
        filtersOpen={true}
        numericRanges={{}}
        setNumericRanges={() => {}}
        preferredFoot="ALL"
        setPreferredFoot={() => {}}
        nationalityFilter=""
        setNationalityFilter={() => {}}
        hasReleaseClauseOnly={false}
        setHasReleaseClauseOnly={() => {}}
        hideAgreedFutureTransfers={hideAgreed}
        setHideAgreedFutureTransfers={setHideAgreed}
        ipRoleFilter="ALL"
        setIpRoleFilter={() => {}}
        oopRoleFilter="ALL"
        setOopRoleFilter={() => {}}
        roleMatchMode="fit"
        setRoleMatchMode={() => {}}
        roleFitMinPct={0}
        setRoleFitMinPct={() => {}}
        attributeRules={[]}
        setAttributeRules={() => {}}
        presets={[]}
        activePresetId={null}
        onApplyPreset={() => {}}
        onSavePreset={() => {}}
        onRenamePreset={() => {}}
        onDeletePreset={() => {}}
        hasAnyActiveFilter={false}
        onResetFilters={() => {}}
      />,
    );

    const agreedSwitch = screen.getByRole('switch', { name: /Hide Future Contract Entries/i });
    assert.equal(agreedSwitch.getAttribute('aria-checked'), 'false');
    assert.match(agreedSwitch.getAttribute('title') ?? '', /unaccepted/i);
    fireEvent.click(agreedSwitch);
    assert.equal(hideAgreed, true);

    rerender(
      <ShortlistFilterDrawer
        filtersOpen={true}
        numericRanges={{}}
        setNumericRanges={() => {}}
        preferredFoot="ALL"
        setPreferredFoot={() => {}}
        nationalityFilter=""
        setNationalityFilter={() => {}}
        hasReleaseClauseOnly={false}
        setHasReleaseClauseOnly={() => {}}
        hideAgreedFutureTransfers={hideAgreed}
        setHideAgreedFutureTransfers={setHideAgreed}
        ipRoleFilter="ALL"
        setIpRoleFilter={() => {}}
        oopRoleFilter="ALL"
        setOopRoleFilter={() => {}}
        roleMatchMode="fit"
        setRoleMatchMode={() => {}}
        roleFitMinPct={0}
        setRoleFitMinPct={() => {}}
        attributeRules={[]}
        setAttributeRules={() => {}}
        presets={[]}
        activePresetId={null}
        onApplyPreset={() => {}}
        onSavePreset={() => {}}
        onRenamePreset={() => {}}
        onDeletePreset={() => {}}
        hasAnyActiveFilter={false}
        onResetFilters={() => {}}
      />,
    );
    assert.equal(
      screen
        .getByRole('switch', { name: /Hide Future Contract Entries/i })
        .getAttribute('aria-checked'),
      'true',
    );
  } finally {
    harness.cleanup();
  }
});

test('R744: ShortlistFilterDrawer caps numeric range and lower control grids at two columns on desktop (no lg:grid-cols-4)', () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });
  try {
    render(
      <ShortlistFilterDrawer
        filtersOpen={true}
        onClose={() => {}}
        numericRanges={{}}
        setNumericRanges={() => {}}
        preferredFoot="ALL"
        setPreferredFoot={() => {}}
        nationalityFilter=""
        setNationalityFilter={() => {}}
        hasReleaseClauseOnly={false}
        setHasReleaseClauseOnly={() => {}}
        ipRoleFilter="ALL"
        setIpRoleFilter={() => {}}
        oopRoleFilter="ALL"
        setOopRoleFilter={() => {}}
        roleMatchMode="fit"
        setRoleMatchMode={() => {}}
        roleFitMinPct={0}
        setRoleFitMinPct={() => {}}
        attributeRules={[]}
        setAttributeRules={() => {}}
        presets={[]}
        activePresetId={null}
        onApplyPreset={() => {}}
        onSavePreset={() => {}}
        onRenamePreset={() => {}}
        onDeletePreset={() => {}}
        hasAnyActiveFilter={false}
        onResetFilters={() => {}}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Shortlist Filters' });
    assert.doesNotMatch(
      dialog.innerHTML,
      /\blg:grid-cols-4\b/,
      'Desktop 460px ShortlistFilterDrawer must not apply lg:grid-cols-4 to inner grids',
    );

    const minAgeInput = screen.getByLabelText('Minimum Age');
    const numericRangeGrid = minAgeInput.closest('.grid');
    assert.ok(numericRangeGrid, 'Expected numeric range inputs inside a .grid container');
    assert.match(numericRangeGrid.className, /\bgrid-cols-1\b/);
    assert.match(numericRangeGrid.className, /\bsm:grid-cols-2\b/);
    assert.doesNotMatch(numericRangeGrid.className, /\blg:grid-cols-4\b/);

    const preferredFootSelect = screen.getByLabelText('Preferred Foot');
    const lowerControlGrid = preferredFootSelect.closest('.grid');
    assert.ok(lowerControlGrid, 'Expected Preferred Foot / Realism / Clause row inside a .grid');
    assert.notEqual(lowerControlGrid, numericRangeGrid);
    assert.match(lowerControlGrid.className, /\bgrid-cols-1\b/);
    assert.match(lowerControlGrid.className, /\bsm:grid-cols-2\b/);
    assert.doesNotMatch(lowerControlGrid.className, /\blg:grid-cols-4\b/);
  } finally {
    harness.cleanup();
  }
});

test('R797: ShortlistFilterDrawer emits telemetry for Signing Realism, Loan Realism, and Hide Future Contract Entries with no-op guards and opt-out', async () => {
  const harness = createComponentTestHarness({ width: 1280, height: 900 });
  const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();

  try {
    await initTelemetry(
      { posthogKey: 'phc_r797_shortlist_drawer_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const Wrapper = () => {
      const [signingRealism, setSigningRealism] = useState<ShortlistSigningRealismFilter>('ALL');
      const [loanRealism, setLoanRealism] = useState<ShortlistLoanRealismFilter>('ALL');
      const [hideAgreedFutureTransfers, setHideAgreedFutureTransfers] = useState(false);
      return (
        <ShortlistFilterDrawer
          filtersOpen={true}
          numericRanges={{}}
          setNumericRanges={() => {}}
          preferredFoot="ALL"
          setPreferredFoot={() => {}}
          nationalityFilter=""
          setNationalityFilter={() => {}}
          passportFilter="EU_EEA"
          setPassportFilter={() => {}}
          hideForeignU18={true}
          setHideForeignU18={() => {}}
          hideAgreedFutureTransfers={hideAgreedFutureTransfers}
          setHideAgreedFutureTransfers={setHideAgreedFutureTransfers}
          signingRealism={signingRealism}
          setSigningRealism={setSigningRealism}
          loanRealism={loanRealism}
          setLoanRealism={setLoanRealism}
          hasReleaseClauseOnly={false}
          setHasReleaseClauseOnly={() => {}}
          ipRoleFilter="ALL"
          setIpRoleFilter={() => {}}
          oopRoleFilter="ALL"
          setOopRoleFilter={() => {}}
          roleMatchMode="fit"
          setRoleMatchMode={() => {}}
          roleFitMinPct={0}
          setRoleFitMinPct={() => {}}
          attributeRules={[]}
          setAttributeRules={() => {}}
          presets={[]}
          activePresetId={null}
          onApplyPreset={() => {}}
          onSavePreset={() => {}}
          onRenamePreset={() => {}}
          onDeletePreset={() => {}}
          hasAnyActiveFilter={false}
          onResetFilters={() => {}}
        />
      );
    };

    render(<Wrapper />);

    const signingSelect = screen.getByLabelText('Signing Realism');
    const loanSelect = screen.getByLabelText('Loan Realism');
    const futureSwitch = screen.getByRole('switch', { name: /Hide Future Contract Entries/i });

    // No-op re-select does not emit
    fireEvent.change(signingSelect, { target: { value: 'ALL' } });
    fireEvent.change(loanSelect, { target: { value: 'ALL' } });
    assert.equal(captured.length, 0);

    // Changing Signing Realism emits with surface: drawer
    fireEvent.change(signingSelect, { target: { value: 'LIKELY' } });
    // Re-selecting same value does not emit again
    fireEvent.change(signingSelect, { target: { value: 'LIKELY' } });

    // Changing Loan Realism emits with surface: drawer
    fireEvent.change(loanSelect, { target: { value: 'REALISTIC_OR_STRETCH' } });
    fireEvent.change(loanSelect, { target: { value: 'REALISTIC_OR_STRETCH' } });

    // Toggling Hide Future Contract Entries emits shortlist_eligibility_filter_changed
    fireEvent.click(futureSwitch);

    assert.equal(captured.length, 3);
    assert.equal(captured[0].event, 'shortlist_realism_filter_changed');
    assert.equal(captured[0].properties?.filter_kind, 'signing');
    assert.equal(captured[0].properties?.filter_value, 'LIKELY');
    assert.equal(captured[0].properties?.surface, 'drawer');

    assert.equal(captured[1].event, 'shortlist_realism_filter_changed');
    assert.equal(captured[1].properties?.filter_kind, 'loan');
    assert.equal(captured[1].properties?.filter_value, 'REALISTIC_OR_STRETCH');
    assert.equal(captured[1].properties?.surface, 'drawer');

    assert.equal(captured[2].event, 'shortlist_eligibility_filter_changed');
    assert.equal(captured[2].properties?.filter_kind, 'future_contract');
    assert.equal(captured[2].properties?.passport_filter, 'EU_EEA');
    assert.equal(captured[2].properties?.hide_foreign_u18, true);
    assert.equal(captured[2].properties?.hide_future_contract, true);

    // Opt-out suppresses subsequent events
    setUsageSignalsEnabled(false);
    fireEvent.change(signingSelect, { target: { value: 'UNLIKELY' } });
    fireEvent.click(futureSwitch);
    assert.equal(captured.length, 3);
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  }
});

test('R805: ShortlistFilterDrawer shows Reset button when hideAgreedFutureTransfers is the only active filter', async () => {
  const { countActiveShortlistAdvancedFilters, EMPTY_SHORTLIST_ADVANCED_FILTERS } =
    await import('../../utils/shortlistFilterEngine');
  const harness = createComponentTestHarness({ width: 1280, height: 900 });
  try {
    let resetCalls = 0;
    const Wrapper: React.FC = () => {
      const [hideAgreedFutureTransfers, setHideAgreedFutureTransfers] = useState(false);
      const hasAnyActiveFilter =
        countActiveShortlistAdvancedFilters({
          ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
          hideAgreedFutureTransfers,
        }) > 0;

      return (
        <ShortlistFilterDrawer
          filtersOpen={true}
          numericRanges={{}}
          setNumericRanges={() => {}}
          preferredFoot="ALL"
          setPreferredFoot={() => {}}
          nationalityFilter=""
          setNationalityFilter={() => {}}
          hideAgreedFutureTransfers={hideAgreedFutureTransfers}
          setHideAgreedFutureTransfers={setHideAgreedFutureTransfers}
          hasReleaseClauseOnly={false}
          setHasReleaseClauseOnly={() => {}}
          ipRoleFilter="ALL"
          setIpRoleFilter={() => {}}
          oopRoleFilter="ALL"
          setOopRoleFilter={() => {}}
          roleMatchMode="fit"
          setRoleMatchMode={() => {}}
          roleFitMinPct={0}
          setRoleFitMinPct={() => {}}
          attributeRules={[]}
          setAttributeRules={() => {}}
          presets={[]}
          activePresetId={null}
          onApplyPreset={() => {}}
          onSavePreset={() => {}}
          onRenamePreset={() => {}}
          onDeletePreset={() => {}}
          hasAnyActiveFilter={hasAnyActiveFilter}
          onResetFilters={() => {
            resetCalls += 1;
            setHideAgreedFutureTransfers(false);
          }}
        />
      );
    };

    render(<Wrapper />);

    // Reset button hidden when no filters are active
    assert.ok(screen.queryByRole('button', { name: /^Reset$/i }) === null);

    // Enabling only Hide Future Contract Entries surfaces the Reset button
    const futureSwitch = screen.getByRole('switch', { name: /Hide Future Contract Entries/i });
    fireEvent.click(futureSwitch);
    assert.equal(futureSwitch.getAttribute('aria-checked'), 'true');
    const resetBtn = screen.getByRole('button', { name: /^Reset$/i });
    assert.ok(resetBtn);

    fireEvent.click(resetBtn);
    assert.equal(resetCalls, 1);
    assert.equal(futureSwitch.getAttribute('aria-checked'), 'false');
    assert.ok(screen.queryByRole('button', { name: /^Reset$/i }) === null);
  } finally {
    harness.cleanup();
  }
});

test('R953: ShortlistFilterDrawer renders Recommendation Tier chips when provided and toggles tierFilter with aria-pressed', () => {
  const harness = createComponentTestHarness({ width: 1280, height: 900 });
  try {
    const Wrapper: React.FC = () => {
      const [tierFilter, setTierFilter] = useState<'ALL' | 'SIGN_NOW' | 'BOSMAN'>('ALL');
      return (
        <ShortlistFilterDrawer
          filtersOpen={true}
          numericRanges={{}}
          setNumericRanges={() => {}}
          preferredFoot="ALL"
          setPreferredFoot={() => {}}
          nationalityFilter=""
          setNationalityFilter={() => {}}
          hasReleaseClauseOnly={false}
          setHasReleaseClauseOnly={() => {}}
          ipRoleFilter="ALL"
          setIpRoleFilter={() => {}}
          oopRoleFilter="ALL"
          setOopRoleFilter={() => {}}
          roleMatchMode="fit"
          setRoleMatchMode={() => {}}
          roleFitMinPct={0}
          setRoleFitMinPct={() => {}}
          attributeRules={[]}
          setAttributeRules={() => {}}
          tierChips={[
            { id: 'ALL', label: 'All (10)' },
            { id: 'SIGN_NOW', label: 'Sign Now (3)' },
            { id: 'BOSMAN', label: 'Bosman ≤6m (2)' },
          ]}
          tierFilter={tierFilter}
          onTierFilterChange={(next) => setTierFilter(next as 'ALL' | 'SIGN_NOW' | 'BOSMAN')}
          presets={[]}
          activePresetId={null}
          onApplyPreset={() => {}}
          onSavePreset={() => {}}
          onRenamePreset={() => {}}
          onDeletePreset={() => {}}
          hasAnyActiveFilter={tierFilter !== 'ALL'}
          onResetFilters={() => setTierFilter('ALL')}
        />
      );
    };

    render(<Wrapper />);

    const tierGroup = screen.getByRole('group', {
      name: 'Filter shortlist by recommendation tier',
    });
    const allChip = within(tierGroup).getByRole('button', { name: 'All (10)' });
    const signNowChip = within(tierGroup).getByRole('button', { name: 'Sign Now (3)' });
    const bosmanChip = within(tierGroup).getByRole('button', { name: 'Bosman ≤6m (2)' });

    assert.equal(allChip.getAttribute('aria-pressed'), 'true');
    assert.equal(signNowChip.getAttribute('aria-pressed'), 'false');

    fireEvent.click(signNowChip);
    assert.equal(signNowChip.getAttribute('aria-pressed'), 'true');
    assert.equal(allChip.getAttribute('aria-pressed'), 'false');

    fireEvent.click(bosmanChip);
    assert.equal(bosmanChip.getAttribute('aria-pressed'), 'true');
    assert.equal(signNowChip.getAttribute('aria-pressed'), 'false');
  } finally {
    harness.cleanup();
  }
});
