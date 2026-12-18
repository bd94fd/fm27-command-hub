/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InteractivePitchBuilder } from '../components/InteractivePitchBuilder';
import { MatchdayCompanionView } from '../components/MatchdayCompanionView';
import { SquadTrainingView } from '../components/squad/SquadTrainingView';
import {
  buildFmStateBackupJson,
  commitFmStateBackup,
  parseFmStateBackupJson,
} from '../services/fmBackup';
import {
  loadPersistedFmState,
  migratePersistedState,
  savePersistedFmState,
  validateStateSchema,
  type FmHubPersistedState,
  type PersistedCustomSlot,
  type PersistedImportedTrainingSchedule,
} from '../services/fmStorage';
import type { PlayerRecord } from '../types/fm27';
import { solveBestXi } from './bestXiSolver';
import {
  campaignFromBackup,
  campaignPersistSnapshot,
  initialCampaignState,
  restorePersistedCampaign,
  setCustomSlotsForShape,
} from './campaignState';
import {
  FM27_MATCHDAY_COMPANION_KEY,
  buildMatchdayFixtureKey,
  loadMatchdayCompanionState,
  saveMatchdayCompanionState,
  toggleMatchdayChecklistItem,
} from './matchdayCompanionState';
import { parseFm27TrainerSchedule } from './trainingPlanner';

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  return {
    number: 9,
    position: 'ST (C)',
    apps: '10',
    minutes: 850,
    rating: 7.25,
    goals: 6,
    xG: 5.4,
    xGPer90: 0.57,
    assists: 2,
    xA: 1.9,
    xAPer90: 0.2,
    drbPer90: 1.4,
    prPassesPer90: 2.8,
    hdrPct: 55,
    intPer90: 0.6,
    tckPct: 72,
    personality: 'Fairly Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2029',
    nation: 'Belgium',
    wagePw: 1200,
    status: 'Starter',
    condition: 94,
    sharpness: 92,
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      determination: 15,
      passing: 13,
      finishing: 14,
      tackling: 11,
      firstTouch: 14,
      decisions: 14,
      workRate: 14,
      offTheBall: 14,
    },
    ipRole: 'Channel Forward',
    oopRole: 'Tracking Centre Forward',
    notes: '',
    ...overrides,
  };
}

function makeSquad(): PlayerRecord[] {
  return [
    makePlayer({ id: 'p1', name: 'Keeper One', position: 'GK' }),
    makePlayer({ id: 'p2', name: 'Defender One', position: 'D (C)' }),
    makePlayer({ id: 'p3', name: 'Defender Two', position: 'D (C)' }),
    makePlayer({ id: 'p4', name: 'Fullback Left', position: 'D/WB (L)' }),
    makePlayer({ id: 'p5', name: 'Fullback Right', position: 'D/WB (R)' }),
    makePlayer({ id: 'p6', name: 'Anchor Mid', position: 'DM, M (C)' }),
    makePlayer({ id: 'p7', name: 'Box Mid', position: 'M (C)' }),
    makePlayer({ id: 'p8', name: 'Playmaker Mid', position: 'M/AM (C)' }),
    makePlayer({ id: 'p9', name: 'Winger Left', position: 'AM (L)' }),
    makePlayer({ id: 'p10', name: 'Winger Right', position: 'AM (R)' }),
    makePlayer({ id: 'p11', name: 'Main Striker', position: 'ST (C)' }),
    makePlayer({ id: 'p12', name: 'Backup Striker', position: 'ST (C)', ability: 3.0 }),
  ];
}

function makeSampleTrainingSchedule(): PersistedImportedTrainingSchedule {
  const csv = [
    'Day,Session 1,Session 2,Session 3',
    'Mon,Tactical Shadow Play,Attacking Movement,Recovery',
    'Tue,High Pressing,Finishing,Rest',
    'Wed,Match Preview,Attacking Corners,Rest',
    'Thu,Matchday vs Dessel Sport,Rest,Rest',
    'Fri,Recovery,Match Review,Rest',
    'Sat,Ball Retention,Defensive Shape,Rest',
    'Sun,Rest,Rest,Rest',
  ].join('\n');
  const parsed = parseFm27TrainerSchedule(csv);
  assert.ok(parsed);
  return {
    days: parsed.days,
    sourceLabel: `${parsed.sourceLabel} (weekly.csv)`,
  };
}

function withMockLocalStorage(fn: (store: Map<string, string>) => Promise<void> | void) {
  const store = new Map<string, string>();
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    },
  };
  const restore = () => {
    if (hadWindow) {
      (globalThis as unknown as { window: unknown }).window = prevWindow;
    } else {
      delete (globalThis as unknown as { window?: unknown }).window;
    }
  };
  try {
    const result = fn(store);
    if (result && typeof (result as Promise<void>).then === 'function') {
      return (result as Promise<void>).finally(restore);
    }
    restore();
  } catch (err) {
    restore();
    throw err;
  }
}

test('R196: setCustomSlotsForShape and campaignState keep customSlots synced with customSlotsByShape[activeShape]', () => {
  const slots433: PersistedCustomSlot[] = [
    { slotId: 'ST', playerId: 'p12', ipRole: 'Poacher', oopRole: 'Tracking Centre Forward' },
  ];
  const slots4231: PersistedCustomSlot[] = [
    {
      slotId: 'AMC',
      playerId: 'p8',
      ipRole: 'Advanced Playmaker',
      oopRole: 'Tracking Attacking Midfielder',
    },
  ];

  let map = setCustomSlotsForShape({}, '4-3-3 DM Wide', slots433);
  map = setCustomSlotsForShape(map, '4-2-3-1 DM AM Wide', slots4231);
  assert.deepEqual(map['4-3-3 DM Wide'], slots433);
  assert.deepEqual(map['4-2-3-1 DM AM Wide'], slots4231);

  // Clearing a shape omits the empty key to keep persisted payloads compact
  const pruned = setCustomSlotsForShape(map, '4-2-3-1 DM AM Wide', []);
  assert.equal('4-2-3-1 DM AM Wide' in pruned, false);
  assert.deepEqual(pruned['4-3-3 DM Wide'], slots433);

  const schedule = makeSampleTrainingSchedule();
  const base = initialCampaignState();
  const persisted = campaignPersistSnapshot({
    ...base,
    activeShape: '4-2-3-1 DM AM Wide',
    customSlots: slots4231,
    customSlotsByShape: map,
    importedTrainingSchedule: schedule,
  });

  assert.deepEqual(persisted.customSlotsByShape['4-3-3 DM Wide'], slots433);
  assert.deepEqual(persisted.customSlotsByShape['4-2-3-1 DM AM Wide'], slots4231);
  assert.deepEqual(persisted.importedTrainingSchedule, schedule);

  const restored = restorePersistedCampaign(base, {
    ...persisted,
    version: 1,
    lastSyncedAt: '2027-09-20T10:00:00.000Z',
  });
  assert.equal(restored.activeShape, '4-2-3-1 DM AM Wide');
  assert.deepEqual(restored.customSlots, slots4231);
  assert.deepEqual(restored.customSlotsByShape['4-3-3 DM Wide'], slots433);
  assert.deepEqual(restored.importedTrainingSchedule, schedule);

  const fromBackup = campaignFromBackup(
    {
      ...persisted,
      version: 1,
      lastSyncedAt: '2027-09-20T10:00:00.000Z',
    },
    base,
  );
  assert.deepEqual(fromBackup.customSlotsByShape['4-3-3 DM Wide'], slots433);
  assert.deepEqual(fromBackup.importedTrainingSchedule, schedule);
});

test('R196: fmStorage validates, migrates, and round-trips customSlotsByShape & importedTrainingSchedule while accepting v1/v2 backups', async () => {
  await withMockLocalStorage(async () => {
    const slots433: PersistedCustomSlot[] = [
      { slotId: 'ST', playerId: 'p12', ipRole: 'Poacher', oopRole: 'Tracking Centre Forward' },
    ];
    const slots4231: PersistedCustomSlot[] = [
      {
        slotId: 'AMC',
        playerId: 'p8',
        ipRole: 'Advanced Playmaker',
        oopRole: 'Tracking Attacking Midfielder',
      },
    ];
    const schedule = makeSampleTrainingSchedule();

    // 1. Legacy v1/v2 payload without customSlotsByShape or importedTrainingSchedule validates & migrates cleanly
    const legacyV1 = {
      version: 1,
      lastSyncedAt: '2027-09-18T10:00:00.000Z',
      saveDate: '18/09/2027',
      nextFixture: 'vs Dessel Sport',
      leagueStandingSub: '#3',
      wageSpend: '£10K',
      balance: '£500K',
      players: makeSquad().slice(0, 2),
      matches: [],
      hydratedFmSave: null,
      activeShape: '4-3-3 DM Wide',
      customSlots: slots433,
    };
    const v1Validation = validateStateSchema(legacyV1);
    assert.equal(v1Validation.valid, true);
    const migratedV1 = migratePersistedState(legacyV1);
    assert.ok(migratedV1);
    assert.deepEqual(migratedV1.customSlots, slots433);
    assert.deepEqual(migratedV1.customSlotsByShape?.['4-3-3 DM Wide'], slots433);
    assert.equal(migratedV1.importedTrainingSchedule, undefined);

    // 2. Invalid customSlotsByShape / importedTrainingSchedule fail schema validation
    assert.equal(
      validateStateSchema({
        ...legacyV1,
        customSlotsByShape: { 'Invalid-Shape': slots433 },
      }).valid,
      false,
    );
    assert.equal(
      validateStateSchema({
        ...legacyV1,
        importedTrainingSchedule: { sourceLabel: 'Bad', days: [] },
      }).valid,
      false,
    );

    // 3. Save, reload, and backup export/import round-trip preserves both per-formation drafts & training schedule
    const saved = await savePersistedFmState({
      saveDate: '20/09/2027',
      nextFixture: 'vs Dessel Sport',
      leagueStandingSub: '#2',
      wageSpend: '£10K',
      balance: '£500K',
      players: makeSquad(),
      matches: [],
      hydratedFmSave: null,
      activeShape: '4-2-3-1 DM AM Wide',
      customSlots: slots4231,
      customSlotsByShape: {
        '4-3-3 DM Wide': slots433,
        '4-2-3-1 DM AM Wide': slots4231,
      },
      importedTrainingSchedule: schedule,
      applyToAnalystOnly: false,
    });
    assert.equal(saved, true);

    const loaded = loadPersistedFmState();
    assert.ok(loaded);
    assert.equal(loaded.activeShape, '4-2-3-1 DM AM Wide');
    assert.deepEqual(loaded.customSlots, slots4231);
    assert.deepEqual(loaded.customSlotsByShape?.['4-3-3 DM Wide'], slots433);
    assert.deepEqual(loaded.customSlotsByShape?.['4-2-3-1 DM AM Wide'], slots4231);
    assert.equal(loaded.importedTrainingSchedule?.sourceLabel, schedule.sourceLabel);
    assert.equal(loaded.importedTrainingSchedule?.days.length, 7);

    const backupJson = buildFmStateBackupJson(loaded as FmHubPersistedState);
    const parsed = parseFmStateBackupJson(backupJson);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error('Expected backup parse to succeed');
    const committed = await commitFmStateBackup(parsed.backup);
    assert.equal(committed.ok, true);
    const imported = committed.state;
    assert.deepEqual(imported.customSlotsByShape?.['4-3-3 DM Wide'], slots433);
    assert.equal(imported.importedTrainingSchedule?.sourceLabel, schedule.sourceLabel);
  });
});

test('R196: InteractivePitchBuilder renders saved-draft badge, per-formation saved counts, Reset Slots button, and uses non-destructive Best XI & formation handlers', () => {
  const players = makeSquad();
  const slots433: PersistedCustomSlot[] = [
    { slotId: 'ST', playerId: 'p12', ipRole: 'Poacher', oopRole: 'Tracking Centre Forward' },
    { slotId: 'DM', playerId: 'p6', ipRole: 'Anchor', oopRole: 'Screening Defensive Midfielder' },
  ];
  const slots4231: PersistedCustomSlot[] = [
    {
      slotId: 'AMC',
      playerId: 'p8',
      ipRole: 'Advanced Playmaker',
      oopRole: 'Tracking Attacking Midfielder',
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(InteractivePitchBuilder, {
      players,
      activeShape: '4-3-3 DM Wide',
      customSlots: slots433,
      customSlotsByShape: {
        '4-3-3 DM Wide': slots433,
        '4-2-3-1 DM AM Wide': slots4231,
      },
      applyToAnalystOnly: false,
      onChangeShape: () => undefined,
      onChangeCustomSlots: () => undefined,
      onChangeApplyToAnalystOnly: () => undefined,
    }),
  );

  // Saved-draft badge in header strip
  assert.match(html, /2 Custom Slots Saved/);
  // Per-formation saved counts in formation selector
  assert.match(html, /4-3-3 DM Wide \(2 saved\)/);
  assert.match(html, /4-2-3-1 DM AM Wide \(1 saved\)/);
  // Explicit Reset Slots control
  assert.match(html, /Reset Slots/);
  // Custom XI mode button available when custom slots exist without saved tactic
  assert.match(html, /Custom XI/);

  // Verify source code invariants: no destructive onChangeCustomSlots([]) on formation switch,
  // non-destructive Best XI preview bar + Reset Undo banner, and zero blocking window.confirm modals
  const pitchSource = readFileSync(
    new URL('../components/InteractivePitchBuilder.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    pitchSource,
    /const handlePreviewBestXi = \(\) => \{\s*(?:captureEvent\('tactics_best_xi_previewed'\);\s*)?setLineupMode\('best'\);\s*\};/,
  );
  assert.match(pitchSource, /Apply Best XI to Custom/);
  assert.match(pitchSource, /Return to Custom XI/);
  assert.match(pitchSource, /handleUndoResetSlots/);
  assert.doesNotMatch(pitchSource, /window\.confirm/);
  assert.doesNotMatch(pitchSource, /onChangeShape\(nextShape\);\s*onChangeCustomSlots\(\[\]\)/);
});

test('R196: TacticalWarRoom locks inner-tab swipes in Touchline View, hides MatchdayCompanionView via CSS, and persists checklist/wake-lock per fixture', () => {
  const warRoomSource = readFileSync(
    new URL('../components/TacticalWarRoom.tsx', import.meta.url),
    'utf8',
  );

  // Swipe lock passes !companionMode as enabled flag to useInnerTabSwipe
  assert.match(
    warRoomSource,
    /useInnerTabSwipe\(\s*\['pitch', 'prep', 'setpieces'\] as const,[\s\S]*?!companionMode,?\s*\);/,
  );
  // MatchdayCompanionView is hidden via CSS rather than unmounted when companionMode is active
  assert.match(warRoomSource, /className=\{subTab === 'prep' \? 'space-y-4' : 'hidden'\}/);

  // localStorage persistence keyed by (saveDate, nextFixture)
  withMockLocalStorage((store) => {
    const keyA = buildMatchdayFixtureKey('18/09/2027', 'vs Dessel Sport');
    const keyB = buildMatchdayFixtureKey('25/09/2027', 'vs Patro Eisden');

    let state = loadMatchdayCompanionState();
    assert.deepEqual(state.checkedByFixture, {});
    assert.equal(state.wakeLockEnabled, false);

    state = toggleMatchdayChecklistItem(state, keyA, 'kickoff');
    state = toggleMatchdayChecklistItem(state, keyA, 'ht');
    state = { ...state, wakeLockEnabled: true };
    assert.equal(saveMatchdayCompanionState(state), true);
    assert.ok(store.has(FM27_MATCHDAY_COMPANION_KEY));

    const reloaded = loadMatchdayCompanionState();
    assert.equal(reloaded.wakeLockEnabled, true);
    assert.equal(reloaded.checkedByFixture[keyA]?.kickoff, true);
    assert.equal(reloaded.checkedByFixture[keyA]?.ht, true);
    assert.equal(reloaded.checkedByFixture[keyB], undefined);

    // Controlled MatchdayCompanionView renders checked items & wake lock state
    const players = makeSquad();
    const solved = solveBestXi(players, { shape: '4-3-3 DM Wide' });
    const companionHtml = renderToStaticMarkup(
      React.createElement(MatchdayCompanionView, {
        clubName: 'KVV Zelzate',
        nextFixture: 'vs Dessel Sport',
        activeShape: '4-3-3 DM Wide',
        slots: solved.startingXI,
        allPlayers: players,
        checkedItems: reloaded.checkedByFixture[keyA],
        onToggleCheckItem: () => undefined,
        wakeLockEnabled: reloaded.wakeLockEnabled,
        onWakeLockEnabledChange: () => undefined,
      }),
    );
    assert.match(companionHtml, /Matchday Touchline Companion/);
    assert.match(companionHtml, /Screen Awake: Standby/);
  });
});

test('R196: SquadTrainingView renders lifted custom schedule with Saved to Campaign badge', () => {
  const players = makeSquad();
  const schedule = makeSampleTrainingSchedule();

  const html = renderToStaticMarkup(
    React.createElement(SquadTrainingView, {
      players,
      saveDate: '20/09/2027',
      upcomingFixtures: [],
      importedSchedule: schedule,
      onChangeImportedSchedule: () => undefined,
    }),
  );

  assert.match(html, /Saved to Campaign/);
  assert.match(html, /Active Custom Schedule:/);
  assert.match(html, /weekly\.csv/);
  assert.match(html, /Reset Auto/);

  // Without a custom schedule, Saved to Campaign badge is not shown
  const autoHtml = renderToStaticMarkup(
    React.createElement(SquadTrainingView, {
      players,
      saveDate: '20/09/2027',
      upcomingFixtures: [],
      importedSchedule: null,
      onChangeImportedSchedule: () => undefined,
    }),
  );
  assert.doesNotMatch(autoHtml, /Saved to Campaign/);
});
