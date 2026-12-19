/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight, zero-dependency pitch coordinates for FM27 formation presets.
 * Kept separate from bestXiSolver.ts so read-only shared tactic views never pull
 * fm27RoleMatcher.ts or fm27Roles.json into their chunk.
 */

export interface FormationSlotCoord {
  slotId: string;
  label: string;
  /** Pitch horizontal percentage (0 = left touchline, 100 = right touchline). */
  x: number;
  /** Pitch vertical percentage (0 = opposition goal, 100 = own goal). */
  y: number;
}

type PackedSlot = readonly [string, string, number, number];

const PACKED_FORMATIONS: Record<string, readonly PackedSlot[]> = {
  '4-3-3 DM Wide': [
    ['GK', 'GK', 50, 90],
    ['DR', 'RB', 87, 74],
    ['DCR', 'RCB', 63, 78],
    ['DCL', 'LCB', 37, 78],
    ['DL', 'LB', 13, 74],
    ['DM', 'DM', 50, 60],
    ['MCR', 'RCM', 68, 46],
    ['MCL', 'LCM', 32, 46],
    ['AMR', 'RW', 84, 27],
    ['AML', 'LW', 16, 27],
    ['ST', 'ST', 50, 13],
  ],
  '4-2-3-1 DM AM Wide': [
    ['GK', 'GK', 50, 90],
    ['DR', 'RB', 87, 74],
    ['DCR', 'RCB', 63, 78],
    ['DCL', 'LCB', 37, 78],
    ['DL', 'LB', 13, 74],
    ['DMR', 'RDM', 64, 58],
    ['DML', 'LDM', 36, 58],
    ['AMR', 'RW', 84, 33],
    ['AMC', 'AM', 50, 33],
    ['AML', 'LW', 16, 33],
    ['ST', 'ST', 50, 13],
  ],
  '4-4-2': [
    ['GK', 'GK', 50, 90],
    ['DR', 'RB', 87, 74],
    ['DCR', 'RCB', 63, 78],
    ['DCL', 'LCB', 37, 78],
    ['DL', 'LB', 13, 74],
    ['MR', 'RM', 87, 47],
    ['MCR', 'RCM', 63, 50],
    ['MCL', 'LCM', 37, 50],
    ['ML', 'LM', 13, 47],
    ['STR', 'RST', 64, 16],
    ['STL', 'LST', 36, 16],
  ],
  '3-4-2-1': [
    ['GK', 'GK', 50, 90],
    ['DCR', 'RCB', 77, 76],
    ['DC', 'CCB', 50, 79],
    ['DCL', 'LCB', 23, 76],
    ['WBR', 'RWB', 87, 52],
    ['MCR', 'RCM', 63, 55],
    ['MCL', 'LCM', 37, 55],
    ['WBL', 'LWB', 13, 52],
    ['AMCR', 'RAM', 67, 31],
    ['AMCL', 'LAM', 33, 31],
    ['ST', 'ST', 50, 13],
  ],
  '3-5-2': [
    ['GK', 'GK', 50, 90],
    ['DCR', 'RCB', 77, 76],
    ['DC', 'CCB', 50, 79],
    ['DCL', 'LCB', 23, 76],
    ['WBR', 'RWB', 87, 52],
    ['DM', 'DM', 50, 61],
    ['MCR', 'RCM', 67, 45],
    ['MCL', 'LCM', 33, 45],
    ['WBL', 'LWB', 13, 52],
    ['STR', 'RST', 64, 16],
    ['STL', 'LST', 36, 16],
  ],
  '3-4-3': [
    ['GK', 'GK', 50, 90],
    ['DCR', 'RCB', 77, 76],
    ['DC', 'CCB', 50, 79],
    ['DCL', 'LCB', 23, 76],
    ['WBR', 'RWB', 87, 52],
    ['MCR', 'RCM', 63, 54],
    ['MCL', 'LCM', 37, 54],
    ['WBL', 'LWB', 13, 52],
    ['AMR', 'RW', 84, 27],
    ['AML', 'LW', 16, 27],
    ['ST', 'ST', 50, 13],
  ],
  '4-4-2 Diamond Narrow': [
    ['GK', 'GK', 50, 90],
    ['DR', 'RB', 87, 74],
    ['DCR', 'RCB', 63, 78],
    ['DCL', 'LCB', 37, 78],
    ['DL', 'LB', 13, 74],
    ['DM', 'DM', 50, 61],
    ['MCR', 'RCM', 68, 47],
    ['MCL', 'LCM', 32, 47],
    ['AMC', 'AM', 50, 32],
    ['STR', 'RST', 64, 16],
    ['STL', 'LST', 36, 16],
  ],
};

export const FORMATION_SLOT_COORDS: Record<
  string,
  ReadonlyArray<FormationSlotCoord>
> = Object.fromEntries(
  Object.entries(PACKED_FORMATIONS).map(([formation, slots]) => [
    formation,
    slots.map(([slotId, label, x, y]) => ({ slotId, label, x, y })),
  ]),
);

const FALLBACK_BY_KEY = new Map<string, { x: number; y: number }>([['MC', { x: 50, y: 48 }]]);
for (const slots of Object.values(FORMATION_SLOT_COORDS)) {
  for (const s of slots) {
    if (!FALLBACK_BY_KEY.has(s.slotId)) FALLBACK_BY_KEY.set(s.slotId, { x: s.x, y: s.y });
    if (!FALLBACK_BY_KEY.has(s.label)) FALLBACK_BY_KEY.set(s.label, { x: s.x, y: s.y });
  }
}

const DEFAULT_FALLBACK_ORDER = FORMATION_SLOT_COORDS['4-3-3 DM Wide'];

/**
 * Resolves pitch `(x, y)` coordinates for a shared tactic slot by formation + slotId,
 * falling back to known FM27 slot IDs or index order so nodes never collide at (0, 0).
 */
export function resolveShareSlotCoords(
  formation: string,
  slotId: string,
  slotLabel: string,
  index: number,
): { x: number; y: number } {
  const idUpper = slotId.toUpperCase();
  const labelUpper = slotLabel.toUpperCase();
  const preset = FORMATION_SLOT_COORDS[formation];
  if (preset) {
    const byId = preset.find(
      (entry) => entry.slotId.toUpperCase() === idUpper || entry.label.toUpperCase() === labelUpper,
    );
    if (byId) return { x: byId.x, y: byId.y };
  }
  const byKnownId = FALLBACK_BY_KEY.get(idUpper) ?? FALLBACK_BY_KEY.get(labelUpper);
  if (byKnownId) return byKnownId;
  const fallback = DEFAULT_FALLBACK_ORDER[index % DEFAULT_FALLBACK_ORDER.length];
  return { x: fallback.x, y: fallback.y };
}
