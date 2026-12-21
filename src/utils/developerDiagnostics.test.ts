import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  activateDemoSessionStorage,
  createMemoryStorage as createDemoMemoryStorage,
  deactivateDemoSessionStorage,
} from './browserStorage';
import {
  DEVELOPER_DIAGNOSTICS_STORAGE_KEY,
  hasDeveloperDiagnosticsQueryParam,
  isDeveloperDiagnosticsEnabled,
  resetDeveloperDiagnosticsSessionForTests,
  setDeveloperDiagnosticsEnabled,
  subscribeDeveloperDiagnosticsPreference,
  type DeveloperDiagnosticsStorage,
} from './developerDiagnostics';
import { resolveHubPanelForDiagnostics } from './navigationUrl';
import { resolveInitialSection } from '../hooks/useAppNavigation';
import { buildTodayAdminTiles } from './mobileClubHomeSummary';
import { MOBILE_SECTION_DESTINATIONS, MOBILE_SECTION_ORDER } from './mobileSwipeNav';
import { ClubGovernanceBanner } from '../components/ClubGovernanceBanner';
import { MobileMoreSheet } from '../components/MobileMoreSheet';
import { CommandPaletteModal } from '../components/CommandPaletteModal';
import type { ClubGovernanceState, FmExtractionManifest } from '../types/fmSave';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function createMemoryStorage(initial: Record<string, string> = {}): DeveloperDiagnosticsStorage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test('R185: developerDiagnostics defaults to false, persists to localStorage, and supports ?dev=1 session override', () => {
  resetDeveloperDiagnosticsSessionForTests();
  const storage = createMemoryStorage();

  assert.equal(isDeveloperDiagnosticsEnabled(storage, ''), false);
  assert.equal(hasDeveloperDiagnosticsQueryParam(''), false);
  assert.equal(hasDeveloperDiagnosticsQueryParam('?dev=0'), false);
  assert.equal(hasDeveloperDiagnosticsQueryParam('?dev=1'), true);
  assert.equal(hasDeveloperDiagnosticsQueryParam('?tab=sync&dev=1'), true);

  // ?dev=1 enables for current session without mutating localStorage
  assert.equal(isDeveloperDiagnosticsEnabled(storage, '?dev=1'), true);
  assert.equal(storage.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY), null);

  // Explicit toggle off immediately overrides even if ?dev=1 is still in the URL
  setDeveloperDiagnosticsEnabled(false, storage);
  assert.equal(isDeveloperDiagnosticsEnabled(storage, '?dev=1'), false);
  assert.equal(storage.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY), 'off');

  // Explicit toggle on persists and notifies subscribers
  let notifications = 0;
  const unsub = subscribeDeveloperDiagnosticsPreference(() => {
    notifications += 1;
  });
  setDeveloperDiagnosticsEnabled(true, storage);
  assert.equal(isDeveloperDiagnosticsEnabled(storage, ''), true);
  assert.equal(storage.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY), 'on');
  assert.equal(notifications, 1);
  unsub();

  // Persisted 'on' survives a fresh session without ?dev=1
  resetDeveloperDiagnosticsSessionForTests();
  assert.equal(isDeveloperDiagnosticsEnabled(storage, ''), true);

  // Blocked storage falls back safely to false and respects in-memory toggle
  resetDeveloperDiagnosticsSessionForTests();
  const brokenStorage: DeveloperDiagnosticsStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(isDeveloperDiagnosticsEnabled(brokenStorage, ''), false);
  assert.equal(isDeveloperDiagnosticsEnabled(null, ''), false);
  setDeveloperDiagnosticsEnabled(true, brokenStorage);
  assert.equal(isDeveloperDiagnosticsEnabled(brokenStorage, ''), true);
  resetDeveloperDiagnosticsSessionForTests();
});

test('R185: ?tab=sync&panel=quality deep links redirect to analyst when Developer Mode is off and open quality when enabled', () => {
  assert.equal(resolveHubPanelForDiagnostics('quality', false), 'analyst');
  assert.equal(resolveHubPanelForDiagnostics('quality', true), 'quality');
  assert.equal(resolveHubPanelForDiagnostics('finances', false), 'finances');
  assert.equal(resolveHubPanelForDiagnostics('journey', false), 'journey');

  assert.deepEqual(resolveInitialSection('?tab=sync&panel=quality', false), {
    tab: 'sync',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });
  assert.deepEqual(resolveInitialSection('?tab=sync&panel=quality&dev=1', true), {
    tab: 'sync',
    hubPanel: 'quality',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });
});

test('R185: ClubGovernanceBanner uses plain missing-data copy and hides extraction coverage toggle unless Developer Mode is enabled', () => {
  const governance: ClubGovernanceState = {
    managerContract: {
      available: true,
      managerName: 'Bobby Dean',
      wagePw: 2500,
      expires: '30/06/2028',
    },
    boardConfidence: { available: false, grade: null, score: null, summary: null },
    supporterConfidence: { available: false, grade: null, score: null, summary: null },
    boardObjectives: [],
    clubPromises: [],
    playerPromiseAudits: [],
    seasonStatsAvailable: true,
    promisesAtRiskCount: 0,
    binaryProbedFields: [],
    unavailableNotes: [],
  };
  const manifest: FmExtractionManifest = {
    seniorSquad: 22,
    youthReserves: 6,
    totalPlayers: 28,
    shortlistScouted: 9,
    staff: 12,
    playedMatches: 14,
    upcomingFixtures: 4,
    activeInjuries: 1,
    activeSuspensions: 0,
    playerMatchStats: 14,
    playerSeasonHistory: 28,
    teamMatchStats: 14,
    tactics: 3,
    hasFinances: true,
    hasLeagueStanding: true,
    warningsCount: 0,
    fastSync: false,
  };

  const defaultHtml = renderToStaticMarkup(
    React.createElement(ClubGovernanceBanner, {
      governance,
      extractionManifest: manifest,
      developerDiagnosticsEnabled: false,
    }),
  );
  assert.match(defaultHtml, /Not recorded in this save/);
  assert.doesNotMatch(defaultHtml, /Strict auto-extract mode/);
  assert.doesNotMatch(defaultHtml, /\.fm Extraction Coverage/);

  const devHtml = renderToStaticMarkup(
    React.createElement(ClubGovernanceBanner, {
      governance,
      extractionManifest: manifest,
      developerDiagnosticsEnabled: true,
    }),
  );
  assert.match(devHtml, /Show \.fm Extraction Coverage/);
});

test('R185: MobileMoreSheet renders Tactics in 3x3 Jump To grid and CommandPaletteModal exposes Developer diagnostics setting', () => {
  assert.equal(MOBILE_SECTION_ORDER.length, 10);
  assert.ok(MOBILE_SECTION_ORDER.includes('tactics'));
  assert.equal(MOBILE_SECTION_DESTINATIONS.tactics.tab, 'tactics');

  const moreHtml = renderToStaticMarkup(
    React.createElement(MobileMoreSheet, {
      isOpen: true,
      onClose: () => {},
      activeTab: 'sync',
      mobileHomeOpen: true,
      hubPanel: 'analyst',
      onSelectSecondaryTab: () => {},
      onOpenKnowledgeBase: () => {},
      matchesCount: 0,
      staffCount: 0,
      playersCount: 0,
      hasLoadedSave: false,
      hasBackupableData: false,
      usageSignalsEnabled: false,
      onToggleUsageSignals: () => {},
      developerDiagnosticsEnabled: false,
      onToggleDeveloperDiagnostics: () => {},
      clubName: 'Awaiting .fm Save',
      saveDate: '--',
      isOnline: true,
      isRestoredFromMemory: false,
      isInstalled: false,
      canPromptInstall: false,
      isIosSafari: false,
      updateAvailable: false,
      onPromptInstall: () => {},
      onApplyUpdate: () => {},
      onExportBackup: () => {},
      onOpenShare: () => {},
      onRequestRestore: () => {},
      onResetMemory: () => {},
    }),
  );
  assert.match(moreHtml, />Tactics</);
  assert.doesNotMatch(moreHtml, />Diagnostics</);
  assert.doesNotMatch(moreHtml, /Save Diagnostics/);

  const paletteOffHtml = renderToStaticMarkup(
    React.createElement(CommandPaletteModal, {
      isOpen: true,
      onClose: () => {},
      players: [],
      staff: [],
      scoutTargets: [],
      activeShape: '4-3-3 DM Wide',
      onSelectTab: () => {},
      onSelectPlayer: () => {},
      onSelectStaff: () => {},
      onChangeShape: () => {},
      onOpenKnowledgeBase: () => {},
      usageSignalsEnabled: false,
      onToggleUsageSignals: () => {},
      developerDiagnosticsEnabled: false,
      onToggleDeveloperDiagnostics: () => {},
    }),
  );
  // R641: Developer diagnostics: Off is hidden on empty query, while layout classes remain intact
  assert.doesNotMatch(paletteOffHtml, /Developer diagnostics: Off/);
  assert.match(paletteOffHtml, /sm:max-w-2xl/);
  assert.match(paletteOffHtml, /items-start/);
  assert.match(paletteOffHtml, /line-clamp-2/);

  const paletteOnHtml = renderToStaticMarkup(
    React.createElement(CommandPaletteModal, {
      isOpen: true,
      onClose: () => {},
      players: [],
      staff: [],
      scoutTargets: [],
      activeShape: '4-3-3 DM Wide',
      onSelectTab: () => {},
      onSelectPlayer: () => {},
      onSelectStaff: () => {},
      onChangeShape: () => {},
      onOpenKnowledgeBase: () => {},
      usageSignalsEnabled: false,
      onToggleUsageSignals: () => {},
      developerDiagnosticsEnabled: true,
      onToggleDeveloperDiagnostics: () => {},
    }),
  );
  assert.match(paletteOnHtml, /Developer diagnostics: On/);
  assert.match(paletteOnHtml, /title="Developer diagnostics: On"/);
  assert.match(
    paletteOnHtml,
    /title="Save verification, coverage, and calibration lab are shown\. Select to turn off\."/,
  );
});

test('R246: Today mobile admin tiles show Analyst routing to sync/analyst without duplicating primary Tactics tab', () => {
  const tiles = buildTodayAdminTiles({
    hasSave: true,
    hydrated: {
      tacticHeadlineLabel: '4-3-3 DM Wide',
      tacticSubLabel: '11 starters · 0 injured',
    } as never,
    staff: [],
    matches: [],
    balance: '£1.2M',
  });
  const analystTile = tiles.find((tile) => tile.id === 'analyst');
  assert.ok(analystTile);
  assert.equal(analystTile.label, 'Analyst');
  assert.equal(analystTile.tab, 'sync');
  assert.equal(analystTile.hubPanel, 'analyst');
  assert.equal(analystTile.headline, 'AI Analyst');
  assert.equal(analystTile.sublabel, '4-3-3 DM Wide · Ask AI');
  assert.equal(
    tiles.some((tile) => tile.tab === 'tactics'),
    false,
  );
});

test('R185: diagnostic surfaces and calibration lab remain strictly gated behind developerDiagnosticsEnabled', () => {
  const mainContent = readSrc('src/components/shell/AppMainContent.tsx');
  const overlays = readSrc('src/components/shell/AppOverlays.tsx');
  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');
  const warRoom = readSrc('src/components/TacticalWarRoom.tsx');
  const moreSheet = readSrc('src/components/MobileMoreSheet.tsx');

  assert.match(mainContent, /onOpenDataAndSave=\{\s*developerDiagnosticsEnabled\s*\?/);
  assert.match(overlays, /developerDiagnosticsEnabled && calibrationLabOpen && \(/);
  assert.match(
    autoSync,
    /const showSyncStatusControl =\s*\(developerDiagnosticsEnabled \|\| hasPreFlightFailure\)/,
  );
  assert.match(autoSync, /\{developerDiagnosticsEnabled && mobileHubView === 'data' && \(/);
  assert.match(warRoom, /developerDiagnosticsEnabled \? onOpenCalibrationLab : undefined/);
  assert.match(moreSheet, /Developer diagnostics/);
  assert.match(moreSheet, /Show save verification cards and calibration lab/);
});

test('R626: developerDiagnostics persists across Demo Mode activation, in-demo updates, and deactivation', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const persistent = createMemoryStorage({ [DEVELOPER_DIAGNOSTICS_STORAGE_KEY]: 'on' });
  const demoStorage = createDemoMemoryStorage();
  const demoToken = Symbol('r626-dev-diagnostics-demo');

  Reflect.deleteProperty(globalThis, 'window');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: persistent,
  });
  resetDeveloperDiagnosticsSessionForTests();

  try {
    activateDemoSessionStorage(demoToken, demoStorage);
    try {
      // Persisted 'on' stays active after entering Demo Mode
      assert.equal(isDeveloperDiagnosticsEnabled(undefined, ''), true);

      // Toggling off during Demo Mode writes to persistent storage, not Demo Mode memory
      setDeveloperDiagnosticsEnabled(false);
      assert.equal(persistent.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY), 'off');
      assert.equal(demoStorage.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY), null);

      // Toggling back on during Demo Mode also persists to real storage
      setDeveloperDiagnosticsEnabled(true);
      assert.equal(persistent.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY), 'on');
      assert.equal(demoStorage.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY), null);
    } finally {
      deactivateDemoSessionStorage(demoToken);
    }

    // Fresh session after Demo Mode exit reads the persisted value
    resetDeveloperDiagnosticsSessionForTests();
    assert.equal(isDeveloperDiagnosticsEnabled(undefined, ''), true);
    assert.equal(persistent.getItem(DEVELOPER_DIAGNOSTICS_STORAGE_KEY), 'on');
  } finally {
    resetDeveloperDiagnosticsSessionForTests();
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});
