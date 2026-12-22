/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPETITIVE_MATCH_LOGS } from '../data/matchAndTacticsData';
import { EMPTY_CLUB_META, SQUAD_PLAYERS } from '../data/squadData';
import type { FmHubPersistedState } from '../services/fmStorage';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { HydratedSaveState } from './fmSaveHydrator';
import {
  campaignFromBackup,
  campaignPersistSnapshot,
  clearedCampaignState,
  duplicateTacticPreset,
  initialCampaignState,
  renameTacticPreset,
  restorePersistedCampaign,
  selectTacticPresetState,
  syncActiveTacticPreset,
  updateTacticPresetInstructions,
  type CampaignState,
} from './campaignState';
import { MAX_CUSTOM_TACTIC_PRESETS } from '../services/fmStorage';

const player = (uid: string, name: string): PlayerRecord =>
  ({ uid, name, position: 'MC' }) as unknown as PlayerRecord;

const match = (opponent: string): MatchLogEntry =>
  ({ id: `m-${opponent}`, opponent }) as unknown as MatchLogEntry;

const staffRow = (uid: string): StaffRecord =>
  ({ uid, name: 'Alex Example' }) as unknown as StaffRecord;

const save = (clubName: string): HydratedSaveState =>
  ({ decodedPayload: { meta: { clubName } } }) as unknown as HydratedSaveState;

function campaign(patch: Partial<CampaignState> = {}): CampaignState {
  return {
    ...initialCampaignState(),
    players: [player('1', 'One')],
    matches: [match('Alpha')],
    staff: [staffRow('s1')],
    recruitmentCases: [],
    shortlists: [],
    trackedTargets: [],
    saveDate: '11/08/2027',
    nextFixture: 'vs Beta (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£12K',
    balance: '£1.2M',
    hydratedFmSave: save('Northbridge FC'),
    activeShape: '4-2-3-1 DM AM Wide',
    customSlots: [],
    applyToAnalystOnly: true,
    ...patch,
  };
}

function snapshot(patch: Partial<FmHubPersistedState> = {}): FmHubPersistedState {
  return {
    version: 2,
    lastSyncedAt: '2027-08-11T10:00:00.000Z',
    saveDate: '01/09/2027',
    nextFixture: 'vs Gamma (A)',
    leagueStandingSub: '1st',
    wageSpend: '£20K',
    balance: '£2.4M',
    players: [player('2', 'Two'), player('3', 'Three')],
    matches: [match('Delta')],
    staff: [staffRow('s2')],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: save('Riverside FC'),
    activeShape: '4-4-2',
    customSlots: [],
    applyToAnalystOnly: false,
    ...patch,
  } as FmHubPersistedState;
}

test('the opening state is the demo data, with no save attached', () => {
  const opening = initialCampaignState();
  assert.deepEqual(opening.players, SQUAD_PLAYERS);
  assert.deepEqual(opening.matches, COMPETITIVE_MATCH_LOGS);
  assert.deepEqual(opening.staff, []);
  assert.equal(opening.hydratedFmSave, null);
  assert.equal(opening.saveDate, EMPTY_CLUB_META.saveDate);
  assert.equal(opening.leagueStandingSub, '--');
  assert.equal(opening.activeShape, '4-3-3 DM Wide');
});

test('a cleared campaign keeps no squad, no matches and no save', () => {
  const cleared = clearedCampaignState();
  assert.deepEqual(cleared.players, []);
  assert.deepEqual(cleared.matches, []);
  assert.deepEqual(cleared.staff, []);
  assert.equal(cleared.hydratedFmSave, null);
  assert.equal(cleared.applyToAnalystOnly, false);
  assert.deepEqual(cleared.customSlots, []);
});

test('a stored snapshot replaces every field it carries', () => {
  const restored = restorePersistedCampaign(campaign(), snapshot());
  assert.deepEqual(
    restored.players.map((p) => p.uid),
    ['2', '3'],
  );
  assert.deepEqual(
    restored.matches.map((m) => m.opponent),
    ['Delta'],
  );
  assert.equal(restored.staff.length, 1);
  assert.equal(restored.saveDate, '01/09/2027');
  assert.equal(restored.nextFixture, 'vs Gamma (A)');
  assert.equal(restored.leagueStandingSub, '1st');
  assert.equal(restored.wageSpend, '£20K');
  assert.equal(restored.balance, '£2.4M');
  assert.equal(restored.activeShape, '4-4-2');
  assert.equal(restored.applyToAnalystOnly, false);
});

test('a stored snapshot missing a field keeps what is on screen', () => {
  const current = campaign();
  const sparse = {
    version: 2,
    lastSyncedAt: '2027-08-11T10:00:00.000Z',
    players: [player('9', 'Nine')],
  } as unknown as FmHubPersistedState;
  const restored = restorePersistedCampaign(current, sparse);
  assert.deepEqual(
    restored.players.map((p) => p.uid),
    ['9'],
  );
  assert.equal(restored.matches, current.matches);
  assert.equal(restored.staff, current.staff);
  assert.equal(restored.saveDate, current.saveDate);
  assert.equal(restored.nextFixture, current.nextFixture);
  assert.equal(restored.leagueStandingSub, current.leagueStandingSub);
  assert.equal(restored.wageSpend, current.wageSpend);
  assert.equal(restored.balance, current.balance);
  assert.equal(restored.hydratedFmSave, current.hydratedFmSave);
  assert.equal(restored.activeShape, current.activeShape);
  assert.equal(restored.applyToAnalystOnly, current.applyToAnalystOnly);
});

test('a stored snapshot with no save does not blank the save on screen', () => {
  const current = campaign();
  const restored = restorePersistedCampaign(current, snapshot({ hydratedFmSave: null }));
  assert.equal(restored.hydratedFmSave, current.hydratedFmSave);
});

test('players and matches that are not arrays keep what is on screen', () => {
  const current = campaign();
  const broken = {
    version: 2,
    lastSyncedAt: '2027-08-11T10:00:00.000Z',
    players: 'nope',
    matches: { length: 3 },
  } as unknown as FmHubPersistedState;
  const restored = restorePersistedCampaign(current, broken);
  assert.equal(restored.players, current.players);
  assert.equal(restored.matches, current.matches);
});

test('a boolean false survives the restore', () => {
  const restored = restorePersistedCampaign(
    campaign({ applyToAnalystOnly: true }),
    snapshot({ applyToAnalystOnly: false }),
  );
  assert.equal(restored.applyToAnalystOnly, false);
});

test('a non-boolean applyToAnalystOnly keeps what is on screen', () => {
  const current = campaign({ applyToAnalystOnly: true });
  const restored = restorePersistedCampaign(current, {
    ...snapshot(),
    applyToAnalystOnly: 'yes',
  } as unknown as FmHubPersistedState);
  assert.equal(restored.applyToAnalystOnly, true);
});

test('fields the snapshot leaves alone keep their identity, so React can bail out', () => {
  const current = campaign();
  const restored = restorePersistedCampaign(current, {
    version: 2,
    lastSyncedAt: '2027-08-11T10:00:00.000Z',
    players: [player('9', 'Nine')],
  } as unknown as FmHubPersistedState);
  assert.equal(restored.staff, current.staff);
  assert.equal(restored.customSlots, current.customSlots);
});

test('the tracked targets are not part of a stored snapshot', () => {
  const tracked = [{ uid: 't1', name: 'Target' }] as unknown as CampaignState['trackedTargets'];
  const current = campaign({ trackedTargets: tracked });
  assert.equal(restorePersistedCampaign(current, snapshot()).trackedTargets, tracked);
  assert.equal(campaignFromBackup(snapshot(), current).trackedTargets, tracked);
});

test('a backup file replaces the squad, the matches and the save outright', () => {
  const imported = campaignFromBackup(snapshot(), campaign());
  assert.deepEqual(
    imported.players.map((p) => p.uid),
    ['2', '3'],
  );
  assert.deepEqual(
    imported.matches.map((m) => m.opponent),
    ['Delta'],
  );
  assert.equal(imported.saveDate, '01/09/2027');
  assert.equal(imported.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Riverside FC');
});

test('a backup with no staff or recruitment lists clears them instead of keeping the old ones', () => {
  const current = campaign({ staff: [staffRow('old')] });
  const imported = campaignFromBackup(
    snapshot({ staff: undefined, recruitmentCases: undefined, shortlists: undefined }),
    current,
  );
  assert.deepEqual(imported.staff, []);
  assert.deepEqual(imported.recruitmentCases, []);
  assert.deepEqual(imported.shortlists, []);
});

test('a backup with no plan fields keeps the plan on screen', () => {
  const current = campaign({ activeShape: '3-4-2-1', customSlots: [] });
  const imported = campaignFromBackup(
    snapshot({ activeShape: undefined, customSlots: undefined, applyToAnalystOnly: undefined }),
    current,
  );
  assert.equal(imported.activeShape, '3-4-2-1');
  assert.deepEqual(imported.customSlots, []);
  assert.equal(imported.applyToAnalystOnly, false);
});

test('the persisted snapshot carries the club name from the save and no tracked targets', () => {
  const written = campaignPersistSnapshot(campaign());
  assert.equal(written.clubName, 'Northbridge FC');
  assert.equal(written.saveDate, '11/08/2027');
  assert.equal(written.players.length, 1);
  assert.equal('trackedTargets' in written, false);
});

test('campaignFromBackup replaces trackedTargets when restored targets are provided, including clearing to empty', () => {
  const oldTracked = [{ uid: 1, name: 'Old Target' }] as unknown as CampaignState['trackedTargets'];
  const nextTracked = [
    { uid: 2, name: 'New Target' },
  ] as unknown as CampaignState['trackedTargets'];
  const current = campaign({ trackedTargets: oldTracked });

  const replaced = campaignFromBackup(snapshot(), current, nextTracked);
  assert.deepEqual(replaced.trackedTargets, nextTracked);

  const cleared = campaignFromBackup(snapshot(), current, []);
  assert.deepEqual(cleared.trackedTargets, []);
});

test('a campaign with no save writes no club name', () => {
  const written = campaignPersistSnapshot(campaign({ hydratedFmSave: null }));
  assert.equal(written.clubName, undefined);
});

test('selectTacticPresetState syncs outgoing preset edits and loads target shape and slots', () => {
  const opening = initialCampaignState();
  assert.deepEqual(
    opening.customTacticPresets.map((p) => p.name),
    ['Home', 'Away', 'Hold Lead'],
  );
  assert.equal(opening.activeTacticPresetId, 'home');

  const homeSlots = [
    {
      slotId: 'ST',
      ipRole: 'Channel Forward',
      oopRole: 'Central Outlet Centre Forward',
      playerId: 'p-st',
    },
  ];
  const switchedToAway = selectTacticPresetState(
    {
      activeShape: '4-2-3-1 DM AM Wide',
      customSlots: homeSlots,
      customSlotsByShape: { '4-2-3-1 DM AM Wide': homeSlots },
      customTacticPresets: opening.customTacticPresets,
      activeTacticPresetId: 'home',
    },
    'away',
  );

  assert.equal(switchedToAway.activeTacticPresetId, 'away');
  assert.equal(switchedToAway.activeShape, '4-3-3 DM Wide');
  assert.deepEqual(switchedToAway.customSlots, []);
  const savedHome = switchedToAway.customTacticPresets.find((p) => p.id === 'home');
  assert.equal(savedHome?.shape, '4-2-3-1 DM AM Wide');
  assert.deepEqual(savedHome?.slots, homeSlots);

  const switchedBack = selectTacticPresetState(switchedToAway, 'home');
  assert.equal(switchedBack.activeTacticPresetId, 'home');
  assert.equal(switchedBack.activeShape, '4-2-3-1 DM AM Wide');
  assert.deepEqual(switchedBack.customSlots, homeSlots);
});

test('renameTacticPreset trims whitespace and ignores empty names', () => {
  const presets = initialCampaignState().customTacticPresets;
  const renamed = renameTacticPreset(presets, 'away', '  European   Away  ');
  assert.equal(renamed.find((p) => p.id === 'away')?.name, 'European Away');

  const unchanged = renameTacticPreset(renamed, 'away', '   ');
  assert.equal(unchanged.find((p) => p.id === 'away')?.name, 'European Away');
});

test('duplicateTacticPreset creates unique copies and respects MAX_CUSTOM_TACTIC_PRESETS', () => {
  let presets = initialCampaignState().customTacticPresets;
  const { presets: afterFirst, created: firstCopy } = duplicateTacticPreset(presets, 'home');
  assert.ok(firstCopy);
  assert.equal(firstCopy.name, 'Home Copy');
  assert.equal(afterFirst.length, presets.length + 1);

  presets = afterFirst;
  while (presets.length < MAX_CUSTOM_TACTIC_PRESETS) {
    const res = duplicateTacticPreset(presets, 'home');
    assert.ok(res.created);
    presets = res.presets;
  }
  const capped = duplicateTacticPreset(presets, 'home');
  assert.equal(capped.created, null);
  assert.equal(capped.presets.length, MAX_CUSTOM_TACTIC_PRESETS);

  const missing = duplicateTacticPreset(initialCampaignState().customTacticPresets, 'missing-id');
  assert.equal(missing.created, null);
});

test('syncActiveTacticPreset and campaignPersistSnapshot keep active preset in sync', () => {
  const opening = initialCampaignState();
  const customSlots = [
    { slotId: 'GK', ipRole: 'Goalkeeper', oopRole: 'Goalkeeper', playerId: 'p1' },
  ];
  const synced = syncActiveTacticPreset(opening.customTacticPresets, 'home', '4-4-2', customSlots);
  assert.equal(synced[0].shape, '4-4-2');
  assert.deepEqual(synced[0].slots, customSlots);

  const persisted = campaignPersistSnapshot(
    campaign({
      activeShape: '4-4-2',
      customSlots,
      customTacticPresets: opening.customTacticPresets,
      activeTacticPresetId: 'home',
    }),
  );
  assert.equal(persisted.activeTacticPresetId, 'home');
  assert.equal(persisted.customTacticPresets?.[0].shape, '4-4-2');
  assert.deepEqual(persisted.customTacticPresets?.[0].slots, customSlots);
});

test('restorePersistedCampaign preserves current activeTacticPresetId when saved presets omit it', () => {
  const opening = initialCampaignState();
  const current = campaign({
    customTacticPresets: opening.customTacticPresets,
    activeTacticPresetId: 'away',
  });
  const savedPresets = opening.customTacticPresets.map((preset) =>
    preset.id === 'away' ? { ...preset, name: 'Away Counter' } : preset,
  );

  const restored = restorePersistedCampaign(
    current,
    snapshot({
      customTacticPresets: savedPresets,
      activeTacticPresetId: undefined,
    }),
  );

  assert.equal(restored.activeTacticPresetId, 'away');
  assert.equal(
    restored.customTacticPresets.find((preset) => preset.id === 'away')?.name,
    'Away Counter',
  );

  const withoutSavedPresets = restorePersistedCampaign(
    current,
    snapshot({
      customTacticPresets: undefined,
      activeTacticPresetId: undefined,
    }),
  );
  assert.equal(withoutSavedPresets.customTacticPresets, current.customTacticPresets);
  assert.equal(withoutSavedPresets.activeTacticPresetId, 'away');
});

test('preset mentality and teamInstructions survive update, switch, sync, and duplicate with deep cloning', () => {
  const opening = initialCampaignState();
  const updated = updateTacticPresetInstructions(opening.customTacticPresets, 'home', {
    mentality: 'Positive',
    teamInstructions: {
      inPossession: ['Shorter Passing', 'Higher Tempo'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press', 'Higher Defensive Line'],
    },
  });

  const homePreset = updated.find((p) => p.id === 'home');
  assert.equal(homePreset?.mentality, 'Positive');
  assert.deepEqual(homePreset?.teamInstructions?.inPossession, ['Shorter Passing', 'Higher Tempo']);

  // Switching to Away and back to Home preserves Home's mentality and instructions
  const switchedToAway = selectTacticPresetState(
    {
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      customSlotsByShape: {},
      customTacticPresets: updated,
      activeTacticPresetId: 'home',
    },
    'away',
  );
  const switchedBack = selectTacticPresetState(switchedToAway, 'home');
  const homeAfterSwitch = switchedBack.customTacticPresets.find((p) => p.id === 'home');
  assert.equal(homeAfterSwitch?.mentality, 'Positive');
  assert.deepEqual(homeAfterSwitch?.teamInstructions?.outOfPossession, [
    'High Press',
    'Higher Defensive Line',
  ]);

  // Duplicating Home deep-copies mentality and teamInstructions without sharing array references
  const { presets: withCopy, created } = duplicateTacticPreset(
    switchedBack.customTacticPresets,
    'home',
    'Hold Lead Copy',
  );
  assert.ok(created);
  assert.equal(created.mentality, 'Positive');
  assert.deepEqual(created.teamInstructions, homeAfterSwitch?.teamInstructions);
  assert.notEqual(
    created.teamInstructions?.inPossession,
    homeAfterSwitch?.teamInstructions?.inPossession,
  );

  // Resetting a preset clears mentality and teamInstructions back to undefined
  const reset = updateTacticPresetInstructions(withCopy, created.id, {
    mentality: undefined,
    teamInstructions: undefined,
  });
  const resetCopy = reset.find((p) => p.id === created.id);
  assert.equal(resetCopy?.mentality, undefined);
  assert.equal(resetCopy?.teamInstructions, undefined);
});

test('R576: restorePersistedCampaign with replaceNullableFields clears hydratedFmSave and importedTrainingSchedule while protecting compacted shells', () => {
  const existingSchedule: NonNullable<CampaignState['importedTrainingSchedule']> = {
    sourceLabel: 'Preseason Week 1',
    days: [
      {
        dayIndex: 0,
        dayShort: 'Mon',
        dayFull: 'Monday',
        slots: [
          { label: 'General', category: 'tactics', intensity: 'medium' },
          { label: 'Attacking', category: 'attacking', intensity: 'medium' },
          { label: 'Rest', category: 'rest', intensity: 'rest' },
        ],
      },
    ],
  };
  const current = campaign({
    hydratedFmSave: save('Northbridge FC'),
    importedTrainingSchedule: existingSchedule,
  });

  // Authoritative replace mode clears both hydratedFmSave and importedTrainingSchedule when null/undefined
  const replaced = restorePersistedCampaign(
    current,
    snapshot({ hydratedFmSave: null, importedTrainingSchedule: null }),
    { replaceNullableFields: true },
  );
  assert.equal(replaced.hydratedFmSave, null);
  assert.equal(replaced.importedTrainingSchedule, null);

  const replacedUndefinedSchedule = restorePersistedCampaign(
    current,
    snapshot({ hydratedFmSave: null, importedTrainingSchedule: undefined }),
    { replaceNullableFields: true },
  );
  assert.equal(replacedUndefinedSchedule.hydratedFmSave, null);
  assert.equal(replacedUndefinedSchedule.importedTrainingSchedule, null);

  // Compacted localStorage shell with hydratedFmSave: null preserves current.hydratedFmSave
  const compacted = restorePersistedCampaign(
    current,
    snapshot({
      hydratedFmSave: null,
      localStorageCompacted: true,
      importedTrainingSchedule: null,
    }),
    { replaceNullableFields: true },
  );
  assert.equal(compacted.hydratedFmSave, current.hydratedFmSave);
  assert.equal(compacted.importedTrainingSchedule, null);
});

test('R718: customSetPieceRoutines round-trips through campaignPersistSnapshot, restorePersistedCampaign, and campaignFromBackup', () => {
  const customSetPieceRoutines = {
    attacking_corners: [
      {
        id: 'atk-corner-custom-1',
        category: 'attacking_corners' as const,
        phase: 'attacking' as const,
        hubGroup: 'corners' as const,
        name: 'Custom Corner Variant',
        delivery: 'Inswinger · Near Post · More Often',
        leftTaker: 'Taker L',
        rightTaker: 'Taker R',
        auditNote: 'Visible 1–20 only',
        frequencyWeight: 8 as const,
        assignments: [
          {
            code: 'A1',
            role: 'Aerial Threat #1',
            player: 'Target',
            instruction: 'Attack Near Post',
            groupId: 0,
            taskId: 4,
            backupTaskId: 6,
            backupInstruction: 'Attack Penalty Spot',
          },
        ],
      },
    ],
  };

  const withCustom = campaign({ customSetPieceRoutines });
  const persisted = campaignPersistSnapshot(withCustom);
  assert.deepEqual(persisted.customSetPieceRoutines, customSetPieceRoutines);

  const persistedSnapshot = snapshot({ customSetPieceRoutines: persisted.customSetPieceRoutines });
  const restored = restorePersistedCampaign(campaign(), persistedSnapshot, {
    replaceNullableFields: true,
  });
  assert.deepEqual(restored.customSetPieceRoutines, customSetPieceRoutines);

  const fromBackup = campaignFromBackup(persistedSnapshot, campaign());
  assert.deepEqual(fromBackup.customSetPieceRoutines, customSetPieceRoutines);

  // Authoritative replace clears customSetPieceRoutines when absent in persisted snapshot
  const cleared = restorePersistedCampaign(
    withCustom,
    snapshot({ customSetPieceRoutines: undefined }),
    {
      replaceNullableFields: true,
    },
  );
  assert.equal(cleared.customSetPieceRoutines, undefined);
});
