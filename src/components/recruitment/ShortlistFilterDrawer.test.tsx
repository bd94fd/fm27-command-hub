/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { useState } from 'react';
import { createComponentTestHarness, fireEvent, render, screen } from '../../test/domTestHarness';
import { ShortlistFilterDrawer } from './ShortlistFilterDrawer';
import type { ShortlistFilterPreset } from '../../utils/shortlistFilterPresets';
import type {
  ShortlistNumericRangeFilters,
  ShortlistPreferredFootFilter,
} from '../../utils/shortlistFilterEngine';
import type { AttributeFilterRule, RoleMatchMode } from '../../utils/playerFilterPredicates';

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
          filter_kind: 'passport',
          passport_filter: 'EU_EEA',
          hide_foreign_u18: false,
        },
      },
      {
        event: 'shortlist_eligibility_filter_changed',
        properties: {
          filter_kind: 'foreign_u18',
          passport_filter: 'EU_EEA',
          hide_foreign_u18: true,
        },
      },
      {
        event: 'shortlist_eligibility_filter_changed',
        properties: {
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

test('R688: ShortlistFilterDrawer supports desktop slide-over close via Escape, backdrop click, and close button', () => {
  const harness = createComponentTestHarness({ width: 1280, height: 800 });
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

    const drawer = screen.getByRole('region', { name: 'Shortlist filter drawer' });
    assert.equal(drawer.id, 'shortlist-filter-drawer');
    assert.match(drawer.className, /desktop-shell:fixed/);

    fireEvent.click(screen.getByRole('button', { name: 'Close filter drawer' }));
    assert.equal(closeCalls, 1);

    fireEvent.click(screen.getByTestId('shortlist-filter-drawer-backdrop'));
    assert.equal(closeCalls, 2);

    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(closeCalls, 3);
  } finally {
    harness.cleanup();
  }
});
