import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COMPANION_STORE_REGISTRY,
  clearAllCompanionStores,
  normalizeCompanionStoresBackup,
  readCompanionStoresForBackup,
  readCurrentCompanionStoresSummary,
  replaceCompanionStores,
  summarizeCompanionStores,
  type CompanionStoresBackup,
} from './companionStores.ts';
import { FM27_CHAT_STORAGE_KEY, sanitizePersistedTurn } from './chatStorage.ts';
import {
  BUILT_IN_PLAYBOOK_IDS,
  BUILT_IN_PLAYBOOK_TEMPLATES,
  PERSONAL_PLAYBOOK_STORAGE_KEY,
} from '../utils/personalPlaybook.ts';
import { PLAN_STORAGE_KEY } from './transferPlan.ts';
import { CONTRACT_PLAN_STORAGE_KEY } from './contractPlan.ts';
import { SHORTLIST_AGENT_QUOTES_KEY } from '../utils/shortlistAgentQuotes.ts';
import { DNA_STORAGE_KEY } from '../utils/clubDnaEngine.ts';
import { FM27_PROGRESSION_ARCHIVE_KEY } from '../utils/progressionDiff.ts';
import { FM27_MATCHDAY_COMPANION_KEY } from '../utils/matchdayCompanionState.ts';
import {
  SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
  loadShortlistFilterPresets,
} from '../utils/shortlistFilterPresets.ts';
import { FM27_IMPORTED_SCOUTING_TARGETS_KEY } from './fmStorage.ts';
import { MENTORING_PLAN_STORAGE_KEY } from './mentoringPlan.ts';
import {
  TACTIC_ROLE_OVERRIDES_STORAGE_KEY,
  loadTacticRoleOverrides,
} from '../utils/fm27TacticRoleInference.ts';
import {
  COLUMN_PREFS_STORAGE_KEY,
  SQUAD_COLUMNS,
  SQUAD_COLUMN_IDS,
  SQUAD_VIEW_PRESETS,
  SQUAD_VIEW_PRESET_IDS,
  loadPersistedSquadColumns,
} from '../utils/squadViewHelpers.ts';
import {
  FM27_DICTIONARY_STORAGE_KEY,
  createSeedFm27BinaryDictionary,
  loadFm27BinaryDictionary,
} from '../utils/fm27BinaryDictionary.ts';
import { ROLE_WEIGHT_PROFILES_STORAGE_KEY } from '../utils/roleWeightProfilesSchema.ts';
import {
  FM27_RADAR_DISMISSALS_KEY,
  subscribeRadarDismissalsUpdates,
} from '../utils/managerActionRadarDismissalsSchema.ts';
import { SAVED_MATCH_TABLES_KEY } from '../utils/savedMatchTablesSchema.ts';
import { CORE_RESET_STORAGE_KEYS, clearCoreLocalStorageFallback } from './fmStorage.ts';
import { DEVICE_LOCAL_RESET_STORAGE_KEYS } from './storageKeyRegistry.ts';
import { subscribeGovernanceStoreUpdates } from '../utils/governanceStoreSync.ts';
import {
  activateDemoSessionStorage,
  createMemoryStorage as createDemoMemoryStorage,
  deactivateDemoSessionStorage,
  type StorageLike,
} from '../utils/browserStorage.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function makeFullCompanionPayload(): CompanionStoresBackup {
  return {
    chatHistory: {
      version: 1,
      clubs: {
        'club:bristol-city': {
          clubKey: 'club:bristol-city',
          updatedAt: '2027-02-14T12:00:00.000Z',
          turns: [
            { id: 't1', role: 'user', userText: 'How is our midfield?' },
            { id: 't2', role: 'assistant', analysisMarkdown: 'Solid double pivot.' },
          ],
        },
      },
    },
    personalPlaybook: {
      activePlaybookId: 'custom-press',
      customPlaybooks: [
        {
          id: 'custom-press',
          name: 'High Press 4-3-3',
          subtitle: 'Custom pressing blueprint',
          source: 'custom',
          preferredShape: '4-3-3 DM Wide',
          playingStyle: 'Front-foot counter-press',
          clubAims: 'Promotion',
          recruitmentPhilosophy: 'U23 athletes',
          nonNegotiables: ['Always keep a 3-man rest defence'],
          rules: [
            {
              id: 'r1',
              tag: 'PRESS',
              title: 'Trap wide',
              summary: 'Force build-up to the touchline',
            },
          ],
          updatedAt: '2027-02-14',
        },
      ],
    },
    transferPlan: {
      version: 1,
      moves: [
        {
          id: 'move-1',
          kind: 'sign',
          playerId: null,
          playerName: 'Alex Scott',
          position: 'MID',
          age: 23,
          wagePw: 18000,
          fee: 4500000,
          note: 'Priority CM',
        },
      ],
    },
    contractPlan: {
      v: 1,
      clubs: {
        'club:bristol-city': {
          'player:101': 'renew',
          'player:102': 'sell',
        },
      },
    },
    shortlistAgentQuotes: {
      '555': {
        targetUid: 555,
        interest: 'interested',
        dealType: 'permanent',
        quotedWagePw: 12000,
        quotedFee: 1500000,
        notes: 'Keen to join',
        updatedAt: '2027-02-14',
      },
    },
    clubDnaWeights: {
      physicalIntensity: 40,
      technicalSecurity: 30,
      tacticalDiscipline: 20,
      aerialDominance: 10,
    },
    progressionArchive: [
      {
        saveDate: '14/02/2027',
        clubName: 'Bristol City',
        capturedAt: '2027-02-14T12:00:00.000Z',
        players: {},
      },
    ],
    matchdayCompanion: {
      checkedByFixture: {
        '14/02/2027::Leeds United': { 'pre-match-1': true },
      },
      fixtureOrder: ['14/02/2027::Leeds United'],
      wakeLockEnabled: true,
    },
    shortlistFilterPresets: [
      {
        id: 'sl-preset-1',
        name: 'U23 Ball-Playing CM',
        tierFilter: 'ACTIONABLE',
        posFilter: 'CM',
        ranges: {
          age: { min: 18, max: 23 },
          wage: { min: null, max: 15000 },
          fee: { min: null, max: 5000000 },
          expiryMonths: { min: null, max: 18 },
        },
        ipRole: 'Deep-Lying Playmaker',
        oopRole: 'ALL',
        roleMatchMode: 'fit',
        roleFitMinPct: 75,
        attributeRules: [{ id: 'a1', key: 'attr_passing', min: 15, max: null }],
        createdAt: '2027-02-14T12:00:00.000Z',
      },
    ],
    importedScoutingTargets: [
      {
        uid: 9001,
        name: 'Nico Paz',
        age: 21,
        nationality: 'Argentina',
        primaryPosition: 'AM (C)',
        secondaryPositions: ['M (C)'],
        currentClub: 'Como',
        personality: 'Resolute',
        currentWagePw: 12000,
        transferValue: 8000000,
        transferValueState: 'ok',
        isFreeAgent: false,
        contractExpiryMonths: 24,
        expires: '30/06/2029',
        demandedWageEur: 14000,
        shortlistOrigin: 'scouting_view_import',
        attributes: { passing: 16, vision: 16 },
      },
    ],
    mentoringPlan: {
      v: 1,
      clubs: {
        'club:bristol-city': {
          groups: [
            {
              id: 'group-1',
              label: 'Attackers Unit',
              mentorIds: ['p-1'],
              menteeIds: ['p-2', 'p-3'],
              applied: true,
            },
          ],
          updatedAt: '2027-02-14T12:00:00.000Z',
        },
      },
    },
    tacticRoleOverrides: {
      bySlot: {
        'high_press#0::9': { ipRole: 'Shadow Striker', oopRole: 'Pressing Forward' },
      },
      byFingerprint: {
        'AMC::ip::fp-9': 'Shadow Striker',
      },
    },
    squadCustomColumns: {
      overview: ['pos', 'age', 'rating'],
    },
    binaryDictionary: {
      schemaVersion: 1,
      fmBuild: '27.2.1',
      updatedAtIso: '2027-02-14T12:00:00.000Z',
      roleMappings: {
        'ST::ip::r:abc': {
          key: 'ST::ip::r:abc',
          positionBucket: 'ST',
          phase: 'ip',
          roleBits: 'abc',
          trailBits: null,
          roleCoreSignature: 'r:abc',
          roleName: 'Channel Forward',
          provenance: 'user_confirmed',
          updatedAtIso: '2027-02-14T12:00:00.000Z',
        },
      },
      teamInstructionMappings: {},
      styleCodeMappings: {},
      playerInstructionMappings: {},
      governanceOffsetRules: {},
    },
    roleWeightProfiles: {
      version: 1,
      clubs: {
        'club:bristol-city': {
          activeProfileId: 'high-press-1',
          profiles: [
            {
              id: 'high-press-1',
              name: 'High-Press Meta',
              updatedAt: '2027-02-14T12:00:00.000Z',
              roles: {
                'in::Centre Forward': { pace: 5, acceleration: 4.5, finishing: 3 },
              },
            },
          ],
        },
      },
    },
    radarDismissals: {
      v: 1,
      clubs: {
        'club:bristol-city': {
          saveDate: '2027-02-14',
          alertIds: ['wage-cap', 'contracts'],
        },
      },
    },
    savedMatchTables: [
      {
        id: 'smt-1',
        name: 'Home League 4-3-3',
        season: '2026/27',
        competition: 'league',
        venue: 'H',
        formation: '4-3-3 DM Wide',
        opponent: null,
        createdAt: 1_700_000_000_000,
      },
    ],
  };
}

test('COMPANION_STORE_REGISTRY matches all seventeen canonical localStorage keys', () => {
  assert.equal(COMPANION_STORE_REGISTRY.length, 17);
  const byId = Object.fromEntries(COMPANION_STORE_REGISTRY.map((e) => [e.id, e.storageKey]));
  assert.equal(byId.chatHistory, FM27_CHAT_STORAGE_KEY);
  assert.equal(byId.personalPlaybook, PERSONAL_PLAYBOOK_STORAGE_KEY);
  assert.equal(byId.transferPlan, PLAN_STORAGE_KEY);
  assert.equal(byId.contractPlan, CONTRACT_PLAN_STORAGE_KEY);
  assert.equal(byId.shortlistAgentQuotes, SHORTLIST_AGENT_QUOTES_KEY);
  assert.equal(byId.clubDnaWeights, DNA_STORAGE_KEY);
  assert.equal(byId.progressionArchive, FM27_PROGRESSION_ARCHIVE_KEY);
  assert.equal(byId.matchdayCompanion, FM27_MATCHDAY_COMPANION_KEY);
  assert.equal(byId.shortlistFilterPresets, SHORTLIST_FILTER_PRESETS_STORAGE_KEY);
  assert.equal(byId.importedScoutingTargets, FM27_IMPORTED_SCOUTING_TARGETS_KEY);
  assert.equal(byId.mentoringPlan, MENTORING_PLAN_STORAGE_KEY);
  assert.equal(byId.tacticRoleOverrides, TACTIC_ROLE_OVERRIDES_STORAGE_KEY);
  assert.equal(byId.squadCustomColumns, COLUMN_PREFS_STORAGE_KEY);
  assert.equal(byId.binaryDictionary, FM27_DICTIONARY_STORAGE_KEY);
  assert.equal(byId.roleWeightProfiles, ROLE_WEIGHT_PROFILES_STORAGE_KEY);
  assert.equal(byId.radarDismissals, FM27_RADAR_DISMISSALS_KEY);
  assert.equal(byId.savedMatchTables, SAVED_MATCH_TABLES_KEY);
});

test('normalizeCompanionStoresBackup validates all eight stores and strips malformed records', () => {
  const normalized = normalizeCompanionStoresBackup({
    ...makeFullCompanionPayload(),
    transferPlan: {
      version: 1,
      moves: [
        { id: 'ok', kind: 'sign', playerName: 'Valid Player', position: 'FWD', fee: -500 },
        { id: 'bad', kind: 'invalid', playerName: 'Dropped' },
      ],
    },
    clubDnaWeights: {
      physicalIntensity: 150,
      technicalSecurity: -10,
      tacticalDiscipline: 25,
      aerialDominance: 15,
    },
  });

  assert.equal(normalized.chatHistory?.clubs['club:bristol-city']?.turns.length, 2);
  assert.equal(normalized.personalPlaybook?.customPlaybooks.length, 1);
  assert.equal(normalized.transferPlan?.version, 1);
  if (normalized.transferPlan?.version === 1) {
    assert.equal(normalized.transferPlan.moves.length, 1);
    assert.equal(normalized.transferPlan.moves[0].fee, 500);
  }
  assert.equal(Object.keys(normalized.contractPlan?.clubs['club:bristol-city'] ?? {}).length, 2);
  assert.equal(normalized.shortlistAgentQuotes?.['555']?.quotedWagePw, 12000);
  assert.deepEqual(normalized.clubDnaWeights, {
    physicalIntensity: 100,
    technicalSecurity: 0,
    tacticalDiscipline: 25,
    aerialDominance: 15,
  });
  assert.equal(normalized.progressionArchive?.length, 1);
  assert.equal(normalized.matchdayCompanion?.fixtureOrder.length, 1);
  assert.equal(normalized.shortlistFilterPresets?.length, 1);
  assert.equal(normalized.importedScoutingTargets?.length, 1);
});

test('readCompanionStoresForBackup and summarizeCompanionStores compute accurate counts across all stores', () => {
  const storage = createMemoryStorage();
  const payload = makeFullCompanionPayload();
  assert.equal(replaceCompanionStores(payload, storage), true);

  const readBack = readCompanionStoresForBackup(storage);
  assert.deepEqual(Object.keys(readBack).sort(), [
    'binaryDictionary',
    'chatHistory',
    'clubDnaWeights',
    'contractPlan',
    'importedScoutingTargets',
    'matchdayCompanion',
    'mentoringPlan',
    'personalPlaybook',
    'progressionArchive',
    'radarDismissals',
    'roleWeightProfiles',
    'savedMatchTables',
    'shortlistAgentQuotes',
    'shortlistFilterPresets',
    'squadCustomColumns',
    'tacticRoleOverrides',
    'transferPlan',
  ]);

  const summary = summarizeCompanionStores(readBack);
  assert.deepEqual(summary, {
    transferPlanMoves: 1,
    contractDecisions: 2,
    customPlaybooks: 1,
    hasCustomDna: true,
    analystChatTurns: 2,
    agentQuotes: 1,
    progressionSnapshots: 1,
    matchdayChecklists: 1,
    shortlistFilterPresets: 1,
    importedScoutingTargets: 1,
    mentoringPlans: 1,
    tacticRoleOverrides: 2,
    squadCustomColumns: 1,
    binaryDictionaryMappings: 1,
    roleWeightProfiles: 1,
    savedMatchTables: 1,
  });
  assert.deepEqual(readCurrentCompanionStoresSummary(storage), summary);
  assert.equal(summarizeCompanionStores(undefined), undefined);
});

test('replaceCompanionStores clears all seventeen keys on undefined (legacy restore) and rolls back on mid-restore write failure', () => {
  const storage = createMemoryStorage();
  const initialPayload = makeFullCompanionPayload();
  assert.equal(replaceCompanionStores(initialPayload, storage), true);
  const beforeDump = storage.dump();
  assert.equal(Object.keys(beforeDump).length, 17);

  // Inject a mid-restore failure on the 4th key write
  let writeCount = 0;
  const failingStorage: StorageLike = {
    getItem: (k) => storage.getItem(k),
    removeItem: (k) => storage.removeItem(k),
    setItem: (k, v) => {
      writeCount += 1;
      if (writeCount === 4) {
        throw new Error('QuotaExceededError');
      }
      storage.setItem(k, v);
    },
  };
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const incoming: CompanionStoresBackup = {
      ...makeFullCompanionPayload(),
      clubDnaWeights: {
        physicalIntensity: 10,
        technicalSecurity: 10,
        tacticalDiscipline: 40,
        aerialDominance: 40,
      },
    };
    const ok = replaceCompanionStores(incoming, failingStorage);
    assert.equal(ok, false);
    // All 8 keys must be rolled back to their exact pre-restore values
    assert.deepEqual(storage.dump(), beforeDump);
  } finally {
    console.warn = originalWarn;
  }

  // Legacy restore (undefined) clears all 8 keys cleanly
  assert.equal(replaceCompanionStores(undefined, storage), true);
  assert.deepEqual(storage.dump(), {});
});

test('clearAllCompanionStores removes every registered companion key while preserving device-local preferences', () => {
  const devicePrefs: Record<string, string> = {
    fm27_view_prefs_v1: '{"theme":"dark"}',
    fm27_recent_views_v1: '["squad"]',
    'fm27-build-memory-v1': '{"schema":"fm27-build-memory/v1","profiles":{}}',
    fm27_usage_signals_v1: '{"count":3}',
    fm27_developer_diagnostics_v1: 'true',
    fm27_pwa_install_dismissed_v1: '1',
    fm27_decode_target_v1: 'device',
    fm27_hub_access_token_v1: 'secret-token',
  };
  const storage = createMemoryStorage(devicePrefs);
  assert.equal(replaceCompanionStores(makeFullCompanionPayload(), storage), true);
  assert.equal(Object.keys(storage.dump()).length, 25);

  assert.equal(clearAllCompanionStores(storage), true);

  for (const entry of COMPANION_STORE_REGISTRY) {
    assert.equal(
      storage.getItem(entry.storageKey),
      null,
      `Expected ${entry.storageKey} to be removed`,
    );
  }
  assert.deepEqual(storage.dump(), devicePrefs);

  // Removing fm27_binary_dictionary_v1 must fall back cleanly to the seed dictionary
  const fallbackDict = loadFm27BinaryDictionary(storage);
  const seedDict = createSeedFm27BinaryDictionary();
  assert.deepEqual(fallbackDict.roleMappings, seedDict.roleMappings);
  assert.deepEqual(fallbackDict.teamInstructionMappings, seedDict.teamInstructionMappings);
});

test('clearAllCompanionStores handles null storage and continues clearing remaining keys on error', () => {
  assert.equal(clearAllCompanionStores(null), true);

  const storage = createMemoryStorage();
  assert.equal(replaceCompanionStores(makeFullCompanionPayload(), storage), true);

  const failingKey = COMPANION_STORE_REGISTRY[2].storageKey;
  const flakyStorage: StorageLike = {
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => storage.setItem(key, value),
    removeItem: (key) => {
      if (key === failingKey) {
        throw new Error('SecurityError');
      }
      storage.removeItem(key);
    },
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(clearAllCompanionStores(flakyStorage), false);
  } finally {
    console.warn = originalWarn;
  }

  // The failing key remains, while all other 7 keys were still cleared
  assert.deepEqual(Object.keys(storage.dump()), [failingKey]);
});

test('R310: readCompanionStoresForBackup handles null storage, corrupt JSON, and throwing getItem safely', () => {
  assert.deepEqual(readCompanionStoresForBackup(null), {});

  const storage = createMemoryStorage({
    [FM27_CHAT_STORAGE_KEY]: '{not valid json',
    [DNA_STORAGE_KEY]: JSON.stringify({
      physicalIntensity: 45,
      technicalSecurity: 25,
      tacticalDiscipline: 20,
      aerialDominance: 10,
    }),
  });
  const throwingStorage: StorageLike = {
    getItem: (key) => {
      if (key === PLAN_STORAGE_KEY) {
        throw new Error('SecurityError');
      }
      return storage.getItem(key);
    },
    setItem: (k, v) => storage.setItem(k, v),
    removeItem: (k) => storage.removeItem(k),
  };

  const result = readCompanionStoresForBackup(throwingStorage);
  assert.equal(result.chatHistory, undefined);
  assert.equal(result.transferPlan, undefined);
  assert.equal(result.clubDnaWeights?.physicalIntensity, 45);
});

test('R310: replaceCompanionStores handles null storage, pre-restore getItem throws, and rollback setItem/removeItem throws', () => {
  assert.equal(replaceCompanionStores(makeFullCompanionPayload(), null), false);

  // Pre-restore getItem throw aborts before any writes
  let writeAttempted = false;
  const unreadableStorage: StorageLike = {
    getItem: () => {
      throw new Error('Storage blocked');
    },
    setItem: () => {
      writeAttempted = true;
    },
    removeItem: () => {
      writeAttempted = true;
    },
  };
  assert.equal(replaceCompanionStores(makeFullCompanionPayload(), unreadableStorage), false);
  assert.equal(writeAttempted, false);

  // Mid-restore write failure where rollback setItem and removeItem also throw
  const existing = createMemoryStorage({
    [FM27_CHAT_STORAGE_KEY]: JSON.stringify(makeFullCompanionPayload().chatHistory),
  });
  let setCalls = 0;
  const brokenRollbackStorage: StorageLike = {
    getItem: (k) => existing.getItem(k),
    setItem: () => {
      setCalls += 1;
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('RemoveBlocked');
    },
  };
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(replaceCompanionStores(makeFullCompanionPayload(), brokenRollbackStorage), false);
    assert.ok(setCalls >= 2, 'Expected initial failing setItem plus rollback setItem attempt');
  } finally {
    console.warn = originalWarn;
  }
});

test('R310: normalizeCompanionStoresBackup sanitizes malformed records and edge branches across all ten stores', () => {
  assert.deepEqual(normalizeCompanionStoresBackup(null), {});
  assert.deepEqual(normalizeCompanionStoresBackup([]), {});
  assert.deepEqual(summarizeCompanionStores({}), {
    transferPlanMoves: 0,
    contractDecisions: 0,
    customPlaybooks: 0,
    hasCustomDna: false,
    analystChatTurns: 0,
    agentQuotes: 0,
    progressionSnapshots: 0,
    matchdayChecklists: 0,
    shortlistFilterPresets: 0,
    importedScoutingTargets: 0,
    mentoringPlans: 0,
    tacticRoleOverrides: 0,
    squadCustomColumns: 0,
    binaryDictionaryMappings: 0,
    roleWeightProfiles: 0,
    savedMatchTables: 0,
  });

  // 1. chatHistory: non-record, invalid turns, all optional turn fields, >8 clubs cap, missing updatedAt
  const manyClubs: Record<string, unknown> = {
    '': { updatedAt: '2027-01-01', turns: [{ id: 'x', role: 'user' }] },
    'club:not-object': 'invalid',
    'club:no-turns': { updatedAt: '2027-01-01', turns: 'nope' },
    'club:all-bad-turns': {
      updatedAt: '2027-01-01',
      turns: [null, { id: '', role: 'user' }, { id: 't', role: 'system' }],
    },
  };
  for (let i = 0; i < 10; i += 1) {
    manyClubs[`club:${i}`] = {
      updatedAt: i === 0 ? '' : `2027-01-${String(i + 10).padStart(2, '0')}T00:00:00.000Z`,
      turns: [
        {
          id: `t-${i}`,
          role: i % 2 === 0 ? 'user' : 'assistant',
          userText: 'hi',
          imageNames: ['a.png', '', 123, 'b.png'],
          screenDetected: 'Squad',
          inGameDate: '14/03/2027',
          analysisMarkdown: 'ok',
          immediateClicks: ['Click 1', ''],
          followUpQuestions: ['Next?'],
          sourceCitations: ['KB'],
          chronicleTitle: 'Title',
          chronicleOutcomeMetric: 'Win',
          eventNumber: i === 0 ? Number.NaN : i,
          playerUpdatesApplied: ['Updated 1'],
          accuracyWarnings: ['Warn 1'],
        },
      ],
    };
  }
  const chatNorm = normalizeCompanionStoresBackup({ chatHistory: { clubs: manyClubs } });
  assert.equal(Object.keys(chatNorm.chatHistory?.clubs ?? {}).length, 8);
  assert.equal(normalizeCompanionStoresBackup({ chatHistory: 'bad' }).chatHistory, undefined);
  assert.equal(
    normalizeCompanionStoresBackup({ chatHistory: { clubs: {} } }).chatHistory,
    undefined,
  );

  // 2. personalPlaybook: malformed rules, >12 playbooks cap, non-default built-in activePlaybookId, default-only returns undefined
  const manyPlaybooks = Array.from({ length: 14 }, (_, i) => ({
    id: `pb-${i}`,
    name: `Playbook ${i}`,
    nonNegotiables: i === 0 ? 'not-array' : ['Rule A', '', 42],
    rules:
      i === 0
        ? 'not-array'
        : [
            null,
            { title: '', summary: '' },
            { title: 'Only Title', section: 'Press', inGameSetting: 'Much More Often' },
            { summary: 'Only Summary' },
          ],
  }));
  const pbNorm = normalizeCompanionStoresBackup({
    personalPlaybook: {
      activePlaybookId: 'unknown-id',
      customPlaybooks: [null, { id: '', name: 'No ID' }, ...manyPlaybooks],
    },
  });
  assert.equal(pbNorm.personalPlaybook?.customPlaybooks.length, 12);
  assert.equal(pbNorm.personalPlaybook?.activePlaybookId, 'bobby-playbook-v2');
  assert.equal(pbNorm.personalPlaybook?.customPlaybooks[1].rules[0].summary, 'Only Title');
  assert.equal(pbNorm.personalPlaybook?.customPlaybooks[1].rules[1].title, 'Custom Rule');
  assert.equal(
    normalizeCompanionStoresBackup({
      personalPlaybook: { activePlaybookId: 'bobby-playbook-v2', customPlaybooks: [] },
    }).personalPlaybook,
    undefined,
  );
  assert.equal(
    normalizeCompanionStoresBackup({
      personalPlaybook: { activePlaybookId: 'high-press-youth', customPlaybooks: [] },
    }).personalPlaybook?.activePlaybookId,
    'high-press-youth',
  );
  assert.equal(
    normalizeCompanionStoresBackup({ personalPlaybook: 'bad' }).personalPlaybook,
    undefined,
  );

  // 3. transferPlan: legacy array format, invalid moves, position fallback, missing id/note/playerId
  const tpNorm = normalizeCompanionStoresBackup({
    transferPlan: [
      null,
      { kind: 'bad', playerName: 'X' },
      { kind: 'sign', playerName: '   ' },
      {
        kind: 'wage',
        playerName: 'Midfielder',
        playerId: ' p-9 ',
        position: 'INVALID',
        age: Number.NaN,
        wagePw: 5000,
        fee: 'bad',
        note: '  ',
      },
    ],
  });
  assert.equal(tpNorm.transferPlan?.version, 1);
  if (tpNorm.transferPlan?.version === 1) {
    assert.equal(tpNorm.transferPlan.moves.length, 1);
    assert.equal(tpNorm.transferPlan.moves[0].id, 'plan-restored-4');
    assert.equal(tpNorm.transferPlan.moves[0].position, 'MID');
    assert.equal(tpNorm.transferPlan.moves[0].playerId, 'p-9');
    assert.equal(tpNorm.transferPlan.moves[0].age, null);
    assert.equal(tpNorm.transferPlan.moves[0].note, null);
  }
  const tpV2Norm = normalizeCompanionStoresBackup({
    transferPlan: {
      version: 2,
      clubs: {
        'club:alpha': [
          { id: 'a1', kind: 'sign', playerName: 'Alpha Striker', position: 'FWD', fee: 1000 },
        ],
        'club:beta': [
          { id: 'b1', kind: 'sell', playerName: 'Beta Winger', position: 'MID', fee: 2000 },
        ],
        'club:empty': [{ kind: 'invalid', playerName: 'Dropped' }],
      },
    },
  });
  assert.equal(tpV2Norm.transferPlan?.version, 2);
  if (tpV2Norm.transferPlan?.version === 2) {
    assert.deepEqual(Object.keys(tpV2Norm.transferPlan.clubs), ['club:alpha', 'club:beta']);
    assert.equal(tpV2Norm.transferPlan.clubs['club:alpha']?.[0]?.playerName, 'Alpha Striker');
    assert.equal(tpV2Norm.transferPlan.clubs['club:beta']?.[0]?.playerName, 'Beta Winger');
  }
  assert.equal(summarizeCompanionStores(tpV2Norm)?.transferPlanMoves, 2);
  assert.equal(
    normalizeCompanionStoresBackup({ transferPlan: { moves: [] } }).transferPlan,
    undefined,
  );
  assert.equal(normalizeCompanionStoresBackup({ transferPlan: 'bad' }).transferPlan, undefined);

  // 4. contractPlan: >12 clubs cap, invalid keys/decisions, empty clubs
  const cpClubs: Record<string, unknown> = {
    '': { 'player:1': 'renew' },
    ['x'.repeat(81)]: { 'player:1': 'renew' },
    'club:bad-val': 'not-an-object',
    'club:bad-entries': {
      'invalid-key': 'renew',
      'player:1': 'invalid-decision',
      'player:2': 123,
    },
  };
  for (let i = 0; i < 14; i += 1) {
    cpClubs[`club:${i}`] = { [`player:${i}`]: 'sell' };
  }
  const cpNorm = normalizeCompanionStoresBackup({ contractPlan: { clubs: cpClubs } });
  assert.equal(Object.keys(cpNorm.contractPlan?.clubs ?? {}).length, 12);
  assert.equal(normalizeCompanionStoresBackup({ contractPlan: 'bad' }).contractPlan, undefined);
  assert.equal(
    normalizeCompanionStoresBackup({ contractPlan: { clubs: {} } }).contractPlan,
    undefined,
  );

  // 5. shortlistAgentQuotes: invalid entries, negative/NaN numbers, blank notes/updatedAt
  const quotesNorm = normalizeCompanionStoresBackup({
    shortlistAgentQuotes: {
      bad0: null,
      bad1: { targetUid: -5, interest: 'interested', dealType: 'free' },
      bad2: { targetUid: 10, interest: 'nope', dealType: 'free' },
      bad3: { targetUid: 10, interest: 'interested', dealType: 'nope' },
      ok: {
        targetUid: 77.4,
        interest: 'unsure',
        dealType: 'loan_1yr',
        quotedWagePw: -100,
        quotedFee: Number.NaN,
        notes: '   ',
        updatedAt: '',
      },
    },
  });
  assert.equal(quotesNorm.shortlistAgentQuotes?.['77']?.quotedWagePw, null);
  assert.equal(quotesNorm.shortlistAgentQuotes?.['77']?.quotedFee, null);
  assert.equal(quotesNorm.shortlistAgentQuotes?.['77']?.notes, undefined);
  assert.equal(
    normalizeCompanionStoresBackup({ shortlistAgentQuotes: 'bad' }).shortlistAgentQuotes,
    undefined,
  );
  assert.equal(
    normalizeCompanionStoresBackup({ shortlistAgentQuotes: {} }).shortlistAgentQuotes,
    undefined,
  );

  // 6. clubDnaWeights: non-record, no numeric fields, default DNA check
  assert.equal(normalizeCompanionStoresBackup({ clubDnaWeights: 'bad' }).clubDnaWeights, undefined);
  assert.equal(
    normalizeCompanionStoresBackup({ clubDnaWeights: { physicalIntensity: '35' } }).clubDnaWeights,
    undefined,
  );
  const partialDna = normalizeCompanionStoresBackup({
    clubDnaWeights: { physicalIntensity: 35, technicalSecurity: Number.NaN },
  });
  assert.equal(summarizeCompanionStores(partialDna)?.hasCustomDna, false);

  // 7. progressionArchive: non-array, malformed items
  assert.equal(
    normalizeCompanionStoresBackup({ progressionArchive: 'bad' }).progressionArchive,
    undefined,
  );
  assert.equal(
    normalizeCompanionStoresBackup({
      progressionArchive: [
        null,
        { saveDate: 123, players: {} },
        { saveDate: '01/01/2027', players: null },
      ],
    }).progressionArchive,
    undefined,
  );

  // 8. matchdayCompanion: non-record, omitted fixtureOrder, >5 cap, wakeLock-only, all-empty
  assert.equal(
    normalizeCompanionStoresBackup({ matchdayCompanion: 'bad' }).matchdayCompanion,
    undefined,
  );
  assert.equal(
    normalizeCompanionStoresBackup({
      matchdayCompanion: {
        checkedByFixture: { f1: 'bad', f2: { a: false } },
        fixtureOrder: [123, 'missing'],
        wakeLockEnabled: false,
      },
    }).matchdayCompanion,
    undefined,
  );
  const wakeOnly = normalizeCompanionStoresBackup({
    matchdayCompanion: { wakeLockEnabled: true },
  });
  assert.deepEqual(wakeOnly.matchdayCompanion, {
    checkedByFixture: {},
    fixtureOrder: [],
    wakeLockEnabled: true,
  });
  const autoOrder = normalizeCompanionStoresBackup({
    matchdayCompanion: {
      checkedByFixture: {
        f1: { a: true },
        f2: { a: true },
        f3: { a: true },
        f4: { a: true },
        f5: { a: true },
        f6: { a: true },
      },
      wakeLockEnabled: false,
    },
  });
  assert.equal(autoOrder.matchdayCompanion?.fixtureOrder.length, 5);
  assert.deepEqual(autoOrder.matchdayCompanion?.fixtureOrder, ['f2', 'f3', 'f4', 'f5', 'f6']);
});

test('R331: normalizeCompanionStoresBackup drops staff sell contract decisions during backup import', () => {
  const normalized = normalizeCompanionStoresBackup({
    contractPlan: {
      v: 1,
      clubs: {
        'club:bristol-city': {
          'player:101': 'sell',
          'staff:201': 'sell',
          'staff:202': 'renew',
          'staff:203': 'release',
        },
        'club:staff-sell-only': {
          'staff:301': 'sell',
        },
      },
    },
  });

  assert.deepEqual(normalized.contractPlan, {
    v: 1,
    clubs: {
      'club:bristol-city': {
        'player:101': 'sell',
        'staff:202': 'renew',
        'staff:203': 'release',
      },
    },
  });

  const onlyStaffSell = normalizeCompanionStoresBackup({
    contractPlan: {
      v: 1,
      clubs: {
        'club:bristol-city': {
          'staff:201': 'sell',
        },
      },
    },
  });
  assert.equal(onlyStaffSell.contractPlan, undefined);
});

test('R344: normalizeCompanionStoresBackup cleans sourceCitations identically to sanitizePersistedTurn', () => {
  const rawTurn = {
    id: 'turn-citations-1',
    role: 'assistant' as const,
    analysisMarkdown: 'Midfield shape analysis.',
    sourceCitations: [
      '[ Hub · Finances ]',
      '[Squad · Roster]',
      '  Hub · Finances  ',
      '  ',
      '[]',
      '[  Matches · Match Log  ]',
      'Squad · Roster',
      123,
    ],
  };

  const runtimeTurn = sanitizePersistedTurn(rawTurn);
  const backup = normalizeCompanionStoresBackup({
    chatHistory: {
      version: 1,
      clubs: {
        'club:bristol-city': {
          clubKey: 'club:bristol-city',
          updatedAt: '2027-03-01T12:00:00.000Z',
          turns: [rawTurn],
        },
      },
    },
  });

  const backupTurn = backup.chatHistory?.clubs['club:bristol-city']?.turns[0];
  assert.deepEqual(backupTurn?.sourceCitations, [
    'Hub · Finances',
    'Squad · Roster',
    'Matches · Match Log',
  ]);
  assert.deepEqual(backupTurn, runtimeTurn);
});

test('R344: BUILT_IN_PLAYBOOK_IDS matches BUILT_IN_PLAYBOOK_TEMPLATES in exact order', () => {
  assert.deepEqual(
    BUILT_IN_PLAYBOOK_IDS,
    BUILT_IN_PLAYBOOK_TEMPLATES.map((template) => template.id),
  );
});

test('R426: existing v3 backups omitting tacticRoleOverrides, squadCustomColumns, and binaryDictionary restore cleanly', () => {
  const storage = createMemoryStorage();
  assert.equal(replaceCompanionStores(makeFullCompanionPayload(), storage), true);
  assert.ok(storage.getItem(TACTIC_ROLE_OVERRIDES_STORAGE_KEY));
  assert.ok(storage.getItem(COLUMN_PREFS_STORAGE_KEY));
  assert.ok(storage.getItem(FM27_DICTIONARY_STORAGE_KEY));

  // Simulate an older v3 backup that only has the original 11 companion stores
  const {
    tacticRoleOverrides: _t,
    squadCustomColumns: _s,
    binaryDictionary: _b,
    ...legacyV3Stores
  } = makeFullCompanionPayload();
  const normalized = normalizeCompanionStoresBackup(legacyV3Stores);
  assert.equal(normalized.tacticRoleOverrides, undefined);
  assert.equal(normalized.squadCustomColumns, undefined);
  assert.equal(normalized.binaryDictionary, undefined);
  assert.equal(replaceCompanionStores(normalized, storage), true);
  assert.equal(storage.getItem(TACTIC_ROLE_OVERRIDES_STORAGE_KEY), null);
  assert.equal(storage.getItem(COLUMN_PREFS_STORAGE_KEY), null);
  assert.equal(storage.getItem(FM27_DICTIONARY_STORAGE_KEY), null);
  // Seed dictionary fallback works cleanly after restoring a backup without binaryDictionary
  assert.deepEqual(
    loadFm27BinaryDictionary(storage).roleMappings,
    createSeedFm27BinaryDictionary().roleMappings,
  );
});

test('R426: normalizeCompanionStoresBackup sanitizes malformed tacticRoleOverrides, squadCustomColumns, and binaryDictionary', () => {
  const normalized = normalizeCompanionStoresBackup({
    tacticRoleOverrides: {
      bySlot: {
        '': { ipRole: 'Ignored' },
        'bad-val': null,
        'empty-val': { ipRole: '   ' },
        'tactic#0::1': { ipRole: '  Wing-Back  ', oopRole: 42 },
      },
      byFingerprint: {
        '': 'Ignored',
        'DR::ip::fp1': '  Wing-Back  ',
        'DR::oop::fp2': '',
      },
    },
    squadCustomColumns: {
      overview: ['pos', '', 123, 'rating'],
      unknownPreset: ['pos'],
      stats: [],
    },
    binaryDictionary: {
      schemaVersion: 1,
      fmBuild: '27.2.1',
      updatedAtIso: '2027-02-14T12:00:00.000Z',
      roleMappings: {
        '': { key: 'bad' },
        invalid: 'not-object',
        'MC::ip::r:1': { key: 'MC::ip::r:1', roleName: 'Box-to-Box Midfielder' },
      },
      teamInstructionMappings: 'bad',
    },
  });

  assert.deepEqual(normalized.tacticRoleOverrides, {
    bySlot: { 'tactic#0::1': { ipRole: 'Wing-Back' } },
    byFingerprint: { 'DR::ip::fp1': 'Wing-Back' },
  });
  assert.deepEqual(normalized.squadCustomColumns, {
    overview: ['pos', 'rating'],
  });
  assert.equal(Object.keys(normalized.binaryDictionary?.roleMappings ?? {}).length, 1);
  assert.equal(
    normalizeCompanionStoresBackup({
      binaryDictionary: createSeedFm27BinaryDictionary(),
    }).binaryDictionary,
    undefined,
  );
});

test('R459: SQUAD_COLUMN_IDS and SQUAD_VIEW_PRESET_IDS stay in exact parity with squadViewHelpers', () => {
  assert.deepEqual([...SQUAD_COLUMN_IDS], Object.keys(SQUAD_COLUMNS));
  assert.deepEqual(
    [...SQUAD_VIEW_PRESET_IDS],
    SQUAD_VIEW_PRESETS.map((preset) => preset.id),
  );
});

test('R459: live loaders and normalizeCompanionStoresBackup produce identical output for all four extracted stores', () => {
  const longText = 'x'.repeat(120);
  const rawShortlistPresets = [
    ...Array.from({ length: 55 }, (_, idx) => ({
      id: idx === 0 ? `  ${longText}  ` : `preset-${idx}`,
      name: idx === 0 ? `  ${longText}  ` : `Preset ${idx}`,
      tierFilter: idx === 0 ? '  PRIORITY  ' : '   ',
      posFilter: idx === 0 ? '  DM  ' : '',
      ranges: {
        age: { min: 18, max: Number.NaN },
        wage: { min: 'bad', max: 25000 },
        heightCm: { min: 180, max: 198 },
      },
      preferredFoot: idx === 0 ? 'Left' : 'INVALID',
      nationality: idx === 0 ? `  ${'France'.repeat(15)}  ` : 42,
      hasReleaseClause: idx === 0,
      ipRole: idx === 0 ? `  ${longText}  ` : '   ',
      oopRole: idx === 0 ? '  Holding Midfielder  ' : null,
      roleMatchMode: idx === 0 ? 'assigned' : 'unknown',
      roleFitMinPct: idx === 0 ? 150 : -5,
      attributeRules: Array.from({ length: 35 }, (__, ruleIdx) => ({
        id: ruleIdx === 0 ? `  ${longText}  ` : '',
        key: ruleIdx === 1 ? 'invalid_key' : 'attr_passing',
        min: 12,
        max: Number.POSITIVE_INFINITY,
      })),
      createdAt: '2027-02-14T12:00:00.000Z',
    })),
    { id: '   ', name: 'Dropped' },
    null,
  ];

  const rawSquadColumns = {
    overview: ['pos', 'not_a_real_column', '', 123, 'rating'],
    unknownPreset: ['pos', 'age'],
    stats: ['fakeCol'],
    contracts: ['wage', 'expiry'],
  };

  const rawTacticRoleOverrides = {
    bySlot: {
      '': { ipRole: 'Ignored' },
      'bad-val': null,
      'empty-val': { ipRole: '   ', oopRole: '' },
      'tactic#0::1': { ipRole: `  ${longText}  `, oopRole: 42 },
      'tactic#0::2': { oopRole: '  Holding Midfielder  ' },
    },
    byFingerprint: {
      '': 'Ignored',
      'DR::ip::fp1': `  ${longText}  `,
      'DR::oop::fp2': '   ',
      'MC::ip::fp3': 99,
    },
  };

  const rawBinaryDictionary = {
    schemaVersion: 1,
    fmBuild: '  27.3.0  ',
    updatedAtIso: '  2027-03-01T09:00:00.000Z  ',
    roleMappings: {
      '': { key: 'bad' },
      invalid: 'not-object',
      'MC::ip::r:blank-role': { key: 'MC::ip::r:blank-role', roleName: '   ' },
      'MC::ip::r:blank-key': { key: '', roleName: 'Missing Key' },
      'MC::ip::r:1': { key: 'MC::ip::r:1', roleName: 'Box-to-Box Midfielder' },
    },
    teamInstructionMappings: 'bad',
    styleCodeMappings: {
      '1': { styleCode: 1, styleName: 'Gegenpress' },
      badArr: [],
    },
  };

  const storage = createMemoryStorage({
    [SHORTLIST_FILTER_PRESETS_STORAGE_KEY]: JSON.stringify(rawShortlistPresets),
    [COLUMN_PREFS_STORAGE_KEY]: JSON.stringify(rawSquadColumns),
    [TACTIC_ROLE_OVERRIDES_STORAGE_KEY]: JSON.stringify(rawTacticRoleOverrides),
    [FM27_DICTIONARY_STORAGE_KEY]: JSON.stringify(rawBinaryDictionary),
  });

  const backup = normalizeCompanionStoresBackup({
    shortlistFilterPresets: rawShortlistPresets,
    squadCustomColumns: rawSquadColumns,
    tacticRoleOverrides: rawTacticRoleOverrides,
    binaryDictionary: rawBinaryDictionary,
  });

  const liveShortlistPresets = loadShortlistFilterPresets(storage);
  assert.deepEqual(backup.shortlistFilterPresets, liveShortlistPresets);
  assert.equal(liveShortlistPresets.length, 50);
  assert.equal(liveShortlistPresets[0].id.length, 80);
  assert.equal(liveShortlistPresets[0].name.length, 80);
  assert.equal(liveShortlistPresets[0].attributeRules.length, 30);

  const liveSquadColumns = loadPersistedSquadColumns(storage);
  assert.deepEqual(backup.squadCustomColumns, liveSquadColumns);
  assert.deepEqual(liveSquadColumns, {
    overview: ['pos', 'rating'],
    contracts: ['wage', 'expiry'],
  });

  const liveOverrides = loadTacticRoleOverrides(storage);
  assert.deepEqual(backup.tacticRoleOverrides, liveOverrides);
  assert.equal(liveOverrides.bySlot['tactic#0::1']?.ipRole?.length, 80);
  assert.equal(liveOverrides.byFingerprint['DR::ip::fp1']?.length, 80);

  const liveDict = loadFm27BinaryDictionary(storage);
  assert.deepEqual(backup.binaryDictionary, liveDict);
  assert.equal(liveDict.fmBuild, '27.3.0');
  assert.equal(liveDict.updatedAtIso, '2027-03-01T09:00:00.000Z');
  assert.deepEqual(Object.keys(liveDict.roleMappings), ['MC::ip::r:1']);
  assert.deepEqual(Object.keys(liveDict.styleCodeMappings), ['1']);
});

test('R487: replaceCompanionStores two-phase rollback under 1000-char quota restores Campaign A without mixed Campaign B keys', () => {
  const MAX_QUOTA_CHARS = 1000;
  const backing = new Map<string, string>();
  const totalChars = () => {
    let sum = 0;
    for (const [k, v] of backing.entries()) {
      sum += k.length + v.length;
    }
    return sum;
  };
  const quotaStorage: StorageLike = {
    getItem: (k) => backing.get(k) ?? null,
    removeItem: (k) => {
      backing.delete(k);
    },
    setItem: (k, v) => {
      const prevLen = backing.has(k) ? k.length + (backing.get(k)?.length ?? 0) : 0;
      const nextTotal = totalChars() - prevLen + k.length + v.length;
      if (nextTotal > MAX_QUOTA_CHARS) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      backing.set(k, v);
    },
  };

  // Seed Campaign A with chatHistory and contractPlan (no personalPlaybook).
  const basePayload = makeFullCompanionPayload();
  const campaignAChat = {
    version: 1 as const,
    clubs: {
      'club:alpha': {
        clubKey: 'club:alpha',
        updatedAt: '2026-12-17T08:00:00.000Z',
        turns: [
          {
            id: 'a-1',
            role: 'user' as const,
            userText: 'Campaign A tactical note '.padEnd(180, 'A'),
          },
        ],
      },
    },
  };
  const campaignAContract = basePayload.contractPlan!;
  assert.equal(
    replaceCompanionStores(
      { chatHistory: campaignAChat, contractPlan: campaignAContract },
      quotaStorage,
      { silentCrossTab: true },
    ),
    true,
  );
  const initialDump = Object.fromEntries(backing.entries());
  assert.ok(totalChars() < MAX_QUOTA_CHARS);

  // Incoming Campaign B writes a larger chatHistory + brand-new personalPlaybook,
  // then overflows the 1000-char quota when writing transferPlan.
  const campaignBChat = {
    version: 1 as const,
    clubs: {
      'club:beta': {
        clubKey: 'club:beta',
        updatedAt: '2026-12-17T11:00:00.000Z',
        turns: [
          {
            id: 'b-1',
            role: 'user' as const,
            userText: 'Campaign B incoming chat '.padEnd(260, 'B'),
          },
        ],
      },
    },
  };
  const campaignBPlaybook = {
    activePlaybookId: 'pb-b',
    customPlaybooks: [
      {
        ...basePayload.personalPlaybook!.customPlaybooks[0],
        id: 'pb-b',
        name: 'Campaign B Playbook',
        subtitle: 'Press high '.padEnd(120, 'P'),
      },
    ],
  };
  const campaignBTransfer = {
    version: 1 as const,
    moves: [
      {
        id: 'mv-b',
        kind: 'sign' as const,
        playerId: null,
        playerName: 'Oversized Transfer Target '.padEnd(320, 'T'),
        position: 'MID' as const,
        age: 23,
        wagePw: 18000,
        fee: 4500000,
        note: 'Priority CM',
      },
    ],
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const ok = replaceCompanionStores(
      {
        chatHistory: campaignBChat,
        personalPlaybook: campaignBPlaybook,
        transferPlan: campaignBTransfer,
      },
      quotaStorage,
      { silentCrossTab: true },
    );
    assert.equal(ok, false);
  } finally {
    console.warn = originalWarn;
  }

  // Campaign B personalPlaybook must be removed and Campaign A chatHistory + contractPlan fully restored.
  assert.deepEqual(Object.fromEntries(backing.entries()), initialDump);
  assert.equal(backing.has('fm27_personal_playbook_v1'), false);
});

test('R794: clearAllCompanionStores and replaceCompanionStores suppress cross-tab broadcasts for Demo Mode memory storage and emit clear metadata for persistent storage', async () => {
  const { resetCrossTabSyncForTests } = await import('./crossTabSync');
  resetCrossTabSyncForTests('tab-companion-stores');

  const posted: Array<{ storeId?: string; action?: string; revision?: number }> = [];
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const fakeWindow = {
    BroadcastChannel: class FakeBroadcastChannel {
      name: string;
      constructor(name: string) {
        this.name = name;
      }
      postMessage(msg: { storeId?: string; action?: string; revision?: number }) {
        posted.push(msg);
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });

  try {
    // 1. Demo Mode memory storage must emit ZERO cross-tab broadcasts on replace or clear
    const demoStorage = createDemoMemoryStorage();
    assert.equal(replaceCompanionStores(makeFullCompanionPayload(), demoStorage), true);
    assert.equal(clearAllCompanionStores(demoStorage), true);
    assert.equal(
      posted.length,
      0,
      'Demo Mode memory storage must not broadcast cross-tab updates during replace or clear',
    );

    // 2. Persistent (non-memory) custom StorageLike broadcasts normally, and clearAllCompanionStores passes { action: "clear", revision: 0 }
    const persistentMap = new Map<string, string>();
    const persistentStorage: StorageLike = {
      getItem: (k) => persistentMap.get(k) ?? null,
      setItem: (k, v) => void persistentMap.set(k, v),
      removeItem: (k) => void persistentMap.delete(k),
    };
    assert.equal(replaceCompanionStores(makeFullCompanionPayload(), persistentStorage), true);
    assert.equal(posted.length, COMPANION_STORE_REGISTRY.length);
    assert.ok(posted.every((msg) => msg.action === undefined));

    posted.length = 0;
    assert.equal(clearAllCompanionStores(persistentStorage), true);
    assert.equal(posted.length, COMPANION_STORE_REGISTRY.length);
    for (const msg of posted) {
      assert.equal(msg.action, 'clear');
      assert.equal(msg.revision, 0);
    }
  } finally {
    resetCrossTabSyncForTests();
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('R826: replaceCompanionStores respects silentSameTab while preserving default and silentCrossTab notifications, and clearAllCompanionStores notifies radar subscribers', () => {
  const storage = createMemoryStorage();
  const governanceEvents: string[] = [];
  let radarEvents = 0;

  const unsubOverrides = subscribeGovernanceStoreUpdates(
    ['tacticRoleOverrides'],
    () => governanceEvents.push('tacticRoleOverrides'),
    storage,
  );
  const unsubDict = subscribeGovernanceStoreUpdates(
    ['binaryDictionary'],
    () => governanceEvents.push('binaryDictionary'),
    storage,
  );
  const unsubRadar = subscribeRadarDismissalsUpdates(() => {
    radarEvents += 1;
  }, storage);

  try {
    // 1. silentSameTab: true suppresses all same-tab governance & radar notifications
    assert.equal(
      replaceCompanionStores(makeFullCompanionPayload(), storage, {
        silentCrossTab: true,
        silentSameTab: true,
      }),
      true,
    );
    assert.deepEqual(governanceEvents, []);
    assert.equal(radarEvents, 0);

    // 2. silentCrossTab: true alone (default silentSameTab: false) still fires same-tab notifications
    assert.equal(
      replaceCompanionStores(makeFullCompanionPayload(), storage, {
        silentCrossTab: true,
      }),
      true,
    );
    assert.deepEqual(governanceEvents, ['tacticRoleOverrides', 'binaryDictionary']);
    assert.equal(radarEvents, 1);

    // 3. clearAllCompanionStores removes radarDismissals and notifies same-tab subscribers
    governanceEvents.length = 0;
    radarEvents = 0;
    assert.equal(clearAllCompanionStores(storage), true);
    assert.equal(storage.getItem(FM27_RADAR_DISMISSALS_KEY), null);
    assert.deepEqual(governanceEvents, ['tacticRoleOverrides', 'binaryDictionary']);
    assert.equal(radarEvents, 1);

    // 4. Older v3 backup without radarDismissals clears stale local dismissals
    storage.setItem(
      FM27_RADAR_DISMISSALS_KEY,
      JSON.stringify({ v: 1, clubs: { 'club:old': { saveDate: '2027-01-01', alertIds: ['a1'] } } }),
    );
    assert.equal(replaceCompanionStores({}, storage, { silentCrossTab: true }), true);
    assert.equal(storage.getItem(FM27_RADAR_DISMISSALS_KEY), null);
    assert.equal(radarEvents, 2);
  } finally {
    unsubOverrides();
    unsubDict();
    unsubRadar();
  }
});

test('R854: replaceCompanionStores and clearAllCompanionStores notify shortlistAgentQuotes and mentoringPlan same-tab subscribers with storage isolation', async () => {
  const { subscribeShortlistAgentQuotesUpdates } =
    await import('../utils/shortlistAgentQuotesSchema.ts');
  const { subscribeMentoringPlanUpdates } = await import('./mentoringPlan.ts');

  const persistentStorage = createMemoryStorage();
  const demoStorage = createDemoMemoryStorage();
  let persistentQuotes = 0;
  let persistentMentoring = 0;
  let demoQuotes = 0;
  let demoMentoring = 0;

  const unsubs = [
    subscribeShortlistAgentQuotesUpdates(() => {
      persistentQuotes += 1;
    }, persistentStorage),
    subscribeMentoringPlanUpdates(() => {
      persistentMentoring += 1;
    }, persistentStorage),
    subscribeShortlistAgentQuotesUpdates(() => {
      demoQuotes += 1;
    }, demoStorage),
    subscribeMentoringPlanUpdates(() => {
      demoMentoring += 1;
    }, demoStorage),
  ];

  try {
    // 1. silentSameTab suppresses notifications
    assert.equal(
      replaceCompanionStores(makeFullCompanionPayload(), persistentStorage, {
        silentCrossTab: true,
        silentSameTab: true,
      }),
      true,
    );
    assert.equal(persistentQuotes, 0);
    assert.equal(persistentMentoring, 0);

    // 2. Default replaceCompanionStores notifies persistent subscribers without leaking to Demo Mode
    assert.equal(
      replaceCompanionStores(makeFullCompanionPayload(), persistentStorage, {
        silentCrossTab: true,
      }),
      true,
    );
    assert.equal(persistentQuotes, 1);
    assert.equal(persistentMentoring, 1);
    assert.equal(demoQuotes, 0);
    assert.equal(demoMentoring, 0);

    // 3. clearAllCompanionStores notifies both stores on persistent storage
    assert.equal(clearAllCompanionStores(persistentStorage), true);
    assert.equal(persistentQuotes, 2);
    assert.equal(persistentMentoring, 2);
    assert.equal(demoQuotes, 0);
    assert.equal(demoMentoring, 0);

    // 4. Demo Mode replaceCompanionStores and clearAllCompanionStores stay isolated
    assert.equal(replaceCompanionStores(makeFullCompanionPayload(), demoStorage), true);
    assert.equal(clearAllCompanionStores(demoStorage), true);
    assert.equal(demoQuotes, 2);
    assert.equal(demoMentoring, 2);
    assert.equal(persistentQuotes, 2);
    assert.equal(persistentMentoring, 2);
  } finally {
    for (const unsub of unsubs) unsub();
  }
});

test('all nine companion store normalizers reject __proto__, constructor, and prototype keys without mutating prototypes', async () => {
  const { normalizeFm27BinaryDictionary } = await import('../utils/fm27BinaryDictionarySchema');
  const { normalizeRoleWeightProfilesStore } = await import('../utils/roleWeightProfilesSchema');
  const { normalizeMatchdayCompanionState } = await import('../utils/matchdayCompanionState');
  const { normalizeTacticRoleOverrides } = await import('../utils/tacticRoleOverridesSchema');
  const { normalizeRadarDismissalsStore } =
    await import('../utils/managerActionRadarDismissalsSchema');
  const { normalizeChatHistoryStore } = await import('./chatStorage');
  const { normalizeMentoringPlanStore } = await import('./mentoringPlan');
  const { normalizeContractPlan } = await import('./contractPlan');
  const { normalizeTransferPlanStore } = await import('./transferPlan');

  const assertCleanPlainMap = (map: Record<string, unknown>, label: string) => {
    assert.equal(
      Object.getPrototypeOf(map),
      Object.prototype,
      `${label} must preserve Object.prototype`,
    );
    assert.equal(Object.hasOwn(map, '__proto__'), false, `${label} must reject __proto__`);
    assert.equal(Object.hasOwn(map, 'constructor'), false, `${label} must reject constructor`);
    assert.equal(Object.hasOwn(map, 'prototype'), false, `${label} must reject prototype`);
  };

  // 1. fm27BinaryDictionarySchema
  const validRoleEntry = {
    key: 'ST::ip::r:1',
    roleName: 'Poacher',
    phase: 'in_possession',
    positionBucket: 'ST',
    rawCode: 'r:1',
    confidence: 'verified',
    source: 'user',
    updatedAtIso: '2027-01-01T00:00:00.000Z',
  };
  const dict = normalizeFm27BinaryDictionary(
    JSON.parse(
      JSON.stringify({
        schemaVersion: 1,
        roleMappings: {
          ['__proto__']: validRoleEntry,
          constructor: validRoleEntry,
          prototype: validRoleEntry,
          'ST::ip::r:1': validRoleEntry,
        },
      }).replace('"__proto__"', '"__proto__"'),
    ),
  );
  // Build raw JSON string explicitly so __proto__ is parsed as an own property
  const dictRaw = JSON.parse(
    `{"schemaVersion":1,"roleMappings":{"__proto__":${JSON.stringify(validRoleEntry)},"constructor":${JSON.stringify(validRoleEntry)},"prototype":${JSON.stringify(validRoleEntry)},"ST::ip::r:1":${JSON.stringify(validRoleEntry)}}}`,
  );
  const dictNorm = normalizeFm27BinaryDictionary(dictRaw);
  assertCleanPlainMap(dict.roleMappings, 'binaryDictionary.roleMappings');
  assertCleanPlainMap(dictNorm.roleMappings, 'binaryDictionary.roleMappings(raw)');
  assert.deepEqual(Object.keys(dictNorm.roleMappings), ['ST::ip::r:1']);

  // 2. roleWeightProfilesSchema (including whitespace-padded " __proto__ ")
  const validProfile = {
    id: 'p1',
    name: 'Pressing',
    updatedAt: '2027-01-01T00:00:00.000Z',
    roles: { 'in::Poacher': { finishing: 4 } },
  };
  const validClubProfiles = { activeProfileId: 'p1', profiles: [validProfile] };
  const roleWeights = normalizeRoleWeightProfilesStore(
    JSON.parse(
      `{"version":1,"clubs":{"__proto__":${JSON.stringify(validClubProfiles)}," __proto__ ":${JSON.stringify(validClubProfiles)},"constructor":${JSON.stringify(validClubProfiles)},"prototype":${JSON.stringify(validClubProfiles)},"club:arsenal":${JSON.stringify(validClubProfiles)}}}`,
    ),
  );
  assertCleanPlainMap(roleWeights.clubs, 'roleWeightProfiles.clubs');
  assert.deepEqual(Object.keys(roleWeights.clubs), ['club:arsenal']);

  // 3. matchdayCompanionState (checkedByFixture, itemId, and fixtureOrder)
  const matchday = normalizeMatchdayCompanionState(
    JSON.parse(
      '{"checkedByFixture":{"__proto__":{"item1":true},"constructor":{"item1":true},"prototype":{"item1":true},"01/01/2027::Rival":{"__proto__":true,"constructor":true,"prototype":true,"ok-item":true}},"fixtureOrder":["__proto__","constructor","prototype","toString","01/01/2027::Rival"],"wakeLockEnabled":true}',
    ),
  );
  assertCleanPlainMap(matchday.checkedByFixture, 'matchday.checkedByFixture');
  assert.deepEqual(matchday.fixtureOrder, ['01/01/2027::Rival']);
  assertCleanPlainMap(matchday.checkedByFixture['01/01/2027::Rival'], 'matchday.itemMap');
  assert.deepEqual(Object.keys(matchday.checkedByFixture['01/01/2027::Rival']), ['ok-item']);

  // 4. tacticRoleOverridesSchema
  const overrides = normalizeTacticRoleOverrides(
    JSON.parse(
      '{"bySlot":{"__proto__":{"ipRole":"Poacher"},"constructor":{"ipRole":"Poacher"},"prototype":{"ipRole":"Poacher"},"t1::0":{"ipRole":"Poacher"}},"byFingerprint":{"__proto__":"Poacher","constructor":"Poacher","prototype":"Poacher","ST::ip::fp1":"Poacher"}}',
    ),
  );
  assertCleanPlainMap(overrides.bySlot, 'tacticRoleOverrides.bySlot');
  assertCleanPlainMap(overrides.byFingerprint, 'tacticRoleOverrides.byFingerprint');
  assert.deepEqual(Object.keys(overrides.bySlot), ['t1::0']);
  assert.deepEqual(Object.keys(overrides.byFingerprint), ['ST::ip::fp1']);

  // 5. managerActionRadarDismissalsSchema
  const radar = normalizeRadarDismissalsStore(
    JSON.parse(
      '{"v":1,"clubs":{"__proto__":{"saveDate":"2027-01-01","alertIds":["a1"]},"constructor":{"saveDate":"2027-01-01","alertIds":["a1"]},"prototype":{"saveDate":"2027-01-01","alertIds":["a1"]},"club:arsenal":{"saveDate":"2027-01-01","alertIds":["a1"]}}}',
    ),
  );
  assertCleanPlainMap(radar.clubs, 'radarDismissals.clubs');
  assert.deepEqual(Object.keys(radar.clubs), ['club:arsenal']);

  // 6. chatStorage
  const validTurn = {
    id: 't1',
    role: 'user',
    content: 'Hello',
    timestamp: '2027-01-01T00:00:00.000Z',
  };
  const chatClub = { updatedAt: '2027-01-01T00:00:00.000Z', turns: [validTurn] };
  const chat = normalizeChatHistoryStore(
    JSON.parse(
      `{"version":1,"clubs":{"__proto__":${JSON.stringify(chatClub)},"constructor":${JSON.stringify(chatClub)},"prototype":${JSON.stringify(chatClub)},"club:arsenal":${JSON.stringify(chatClub)}}}`,
    ),
  );
  assertCleanPlainMap(chat.clubs, 'chatHistory.clubs');
  assert.deepEqual(Object.keys(chat.clubs), ['club:arsenal']);

  // 7. mentoringPlan
  const validMentoring = {
    updatedAt: '2027-01-01T00:00:00.000Z',
    groups: [
      {
        id: 'g1',
        name: 'Leaders',
        mentorIds: ['p1'],
        menteeIds: ['p2'],
        appliedInFm: false,
      },
    ],
  };
  const mentoring = normalizeMentoringPlanStore(
    JSON.parse(
      `{"v":1,"clubs":{"__proto__":${JSON.stringify(validMentoring)},"constructor":${JSON.stringify(validMentoring)},"prototype":${JSON.stringify(validMentoring)},"club:arsenal":${JSON.stringify(validMentoring)}}}`,
    ),
  );
  assertCleanPlainMap(mentoring.clubs, 'mentoringPlan.clubs');
  assert.deepEqual(Object.keys(mentoring.clubs), ['club:arsenal']);

  // 8. contractPlan
  const contract = normalizeContractPlan(
    JSON.parse(
      '{"v":1,"clubs":{"__proto__":{"player:1":"renew"},"constructor":{"player:1":"renew"},"prototype":{"player:1":"renew"},"club:arsenal":{"player:1":"renew"}}}',
    ),
  );
  assertCleanPlainMap(contract.clubs, 'contractPlan.clubs');
  assert.deepEqual(Object.keys(contract.clubs), ['club:arsenal']);

  // 9. transferPlan
  const validMove = {
    id: 'm1',
    kind: 'sign',
    playerId: '1',
    playerName: 'Striker',
    position: 'FWD',
    age: 22,
    wagePw: 10000,
    fee: 500000,
    note: '',
  };
  const transfer = normalizeTransferPlanStore(
    JSON.parse(
      `{"version":2,"clubs":{"__proto__":[${JSON.stringify(validMove)}],"constructor":[${JSON.stringify(validMove)}],"prototype":[${JSON.stringify(validMove)}],"club:arsenal":[${JSON.stringify(validMove)}]}}`,
    ),
  );
  assertCleanPlainMap(transfer.clubs, 'transferPlan.clubs');
  assert.deepEqual(Object.keys(transfer.clubs), ['club:arsenal']);
});

test('savedMatchTables participates in backup export, legacy v3 restore, clearAllCompanionStores, and fallback reset', () => {
  const storage = createMemoryStorage();
  const full = makeFullCompanionPayload();
  assert.equal(replaceCompanionStores(full, storage), true);
  assert.ok(storage.getItem(SAVED_MATCH_TABLES_KEY));

  // Legacy v3 backup omitting savedMatchTables normalizes cleanly and clears stale local tables
  const legacyPayload = { ...full };
  delete legacyPayload.savedMatchTables;
  const normalizedLegacy = normalizeCompanionStoresBackup(legacyPayload);
  assert.equal(normalizedLegacy.savedMatchTables, undefined);
  assert.equal(replaceCompanionStores(normalizedLegacy, storage), true);
  assert.equal(storage.getItem(SAVED_MATCH_TABLES_KEY), null);

  // Restore savedMatchTables and verify clearAllCompanionStores removes it
  assert.equal(replaceCompanionStores(full, storage), true);
  assert.ok(storage.getItem(SAVED_MATCH_TABLES_KEY));
  assert.equal(clearAllCompanionStores(storage), true);
  assert.equal(storage.getItem(SAVED_MATCH_TABLES_KEY), null);

  // Verify clearCoreLocalStorageFallback removes fm27_saved_match_tables_v1
  const prevWindow = globalThis.window;
  const fallbackStore = createMemoryStorage({
    [SAVED_MATCH_TABLES_KEY]: JSON.stringify(full.savedMatchTables),
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { localStorage: fallbackStore },
  });
  try {
    assert.equal(clearCoreLocalStorageFallback(), true);
    assert.equal(fallbackStore.getItem(SAVED_MATCH_TABLES_KEY), null);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: prevWindow,
      });
    }
  }
});

test('CORE_RESET_STORAGE_KEYS covers all 17 companion stores and all 5 device-local keys, and clearCoreLocalStorageFallback removes them while preserving global preferences', () => {
  const resetKeySet = new Set<string>(CORE_RESET_STORAGE_KEYS);
  assert.equal(COMPANION_STORE_REGISTRY.length, 17);
  assert.equal(DEVICE_LOCAL_RESET_STORAGE_KEYS.length, 5);

  for (const entry of COMPANION_STORE_REGISTRY) {
    assert.ok(
      resetKeySet.has(entry.storageKey),
      `Expected CORE_RESET_STORAGE_KEYS to include companion store key ${entry.storageKey} (${entry.id})`,
    );
  }
  for (const key of DEVICE_LOCAL_RESET_STORAGE_KEYS) {
    assert.ok(
      resetKeySet.has(key),
      `Expected CORE_RESET_STORAGE_KEYS to include device-local key ${key}`,
    );
  }

  const seededEntries: Record<string, string> = {};
  for (const entry of COMPANION_STORE_REGISTRY) {
    seededEntries[entry.storageKey] = JSON.stringify({ seeded: entry.id });
  }
  for (const key of DEVICE_LOCAL_RESET_STORAGE_KEYS) {
    seededEntries[key] = JSON.stringify({ seeded: key });
  }
  const globalPrefs: Record<string, string> = {
    fm27_usage_signals_v1: '{"enabled":true}',
    fm27_developer_diagnostics_v1: 'true',
    fm27_pwa_install_dismissed_v1: '1',
    fm27_hub_access_token_v1: 'keep-token',
  };
  const fallbackStore = createMemoryStorage({ ...seededEntries, ...globalPrefs });
  const prevWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { localStorage: fallbackStore },
  });
  try {
    assert.equal(clearCoreLocalStorageFallback(), true);
    for (const key of Object.keys(seededEntries)) {
      assert.equal(fallbackStore.getItem(key), null, `Expected ${key} to be cleared`);
    }
    for (const [key, value] of Object.entries(globalPrefs)) {
      assert.equal(fallbackStore.getItem(key), value, `Expected global pref ${key} to survive`);
    }
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: prevWindow,
      });
    }
  }
});

test('clearCoreLocalStorageFallback is a no-op returning true when Demo Mode is active or options.isDemoMode is true', () => {
  const persistentStore = createMemoryStorage({
    fm27_command_hub_state_v1: '{"club":"Real Club"}',
    fm27_command_hub_tracked_targets_v1: '[{"name":"Real Target"}]',
    [SAVED_MATCH_TABLES_KEY]: '[{"id":"t1"}]',
  });
  const prevWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { localStorage: persistentStore },
  });
  const demoToken = Symbol('demo-fallback-guard-test');
  try {
    // 1. Explicit { isDemoMode: true } leaves persistent localStorage untouched
    assert.equal(clearCoreLocalStorageFallback({ isDemoMode: true }), true);
    assert.equal(persistentStore.getItem('fm27_command_hub_state_v1'), '{"club":"Real Club"}');
    assert.equal(
      persistentStore.getItem('fm27_command_hub_tracked_targets_v1'),
      '[{"name":"Real Target"}]',
    );
    assert.equal(persistentStore.getItem(SAVED_MATCH_TABLES_KEY), '[{"id":"t1"}]');

    // 2. Active Demo Mode storage scope blocks clearCoreLocalStorageFallback() even with default args
    activateDemoSessionStorage(demoToken, createDemoMemoryStorage());
    assert.equal(clearCoreLocalStorageFallback(), true);
    assert.equal(clearCoreLocalStorageFallback({ isDemoMode: false }), true);
    assert.equal(persistentStore.getItem('fm27_command_hub_state_v1'), '{"club":"Real Club"}');
    assert.equal(
      persistentStore.getItem('fm27_command_hub_tracked_targets_v1'),
      '[{"name":"Real Target"}]',
    );
    assert.equal(persistentStore.getItem(SAVED_MATCH_TABLES_KEY), '[{"id":"t1"}]');
  } finally {
    deactivateDemoSessionStorage(demoToken);
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: prevWindow,
      });
    }
  }
});
