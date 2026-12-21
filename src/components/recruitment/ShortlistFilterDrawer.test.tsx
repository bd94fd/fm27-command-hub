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
