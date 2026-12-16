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
import { FM27_CHAT_STORAGE_KEY } from './chatStorage.ts';
import { PERSONAL_PLAYBOOK_STORAGE_KEY } from '../utils/personalPlaybook.ts';
import { PLAN_STORAGE_KEY } from './transferPlan.ts';
import { CONTRACT_PLAN_STORAGE_KEY } from './contractPlan.ts';
import { SHORTLIST_AGENT_QUOTES_KEY } from '../utils/shortlistAgentQuotes.ts';
import { DNA_STORAGE_KEY } from '../utils/clubDnaEngine.ts';
import { FM27_PROGRESSION_ARCHIVE_KEY } from '../utils/progressionDiff.ts';
import { FM27_MATCHDAY_COMPANION_KEY } from '../utils/matchdayCompanionState.ts';
import type { StorageLike } from '../utils/browserStorage.ts';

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
  };
}

test('COMPANION_STORE_REGISTRY matches all eight canonical localStorage keys', () => {
  assert.equal(COMPANION_STORE_REGISTRY.length, 8);
  const byId = Object.fromEntries(COMPANION_STORE_REGISTRY.map((e) => [e.id, e.storageKey]));
  assert.equal(byId.chatHistory, FM27_CHAT_STORAGE_KEY);
  assert.equal(byId.personalPlaybook, PERSONAL_PLAYBOOK_STORAGE_KEY);
  assert.equal(byId.transferPlan, PLAN_STORAGE_KEY);
  assert.equal(byId.contractPlan, CONTRACT_PLAN_STORAGE_KEY);
  assert.equal(byId.shortlistAgentQuotes, SHORTLIST_AGENT_QUOTES_KEY);
  assert.equal(byId.clubDnaWeights, DNA_STORAGE_KEY);
  assert.equal(byId.progressionArchive, FM27_PROGRESSION_ARCHIVE_KEY);
  assert.equal(byId.matchdayCompanion, FM27_MATCHDAY_COMPANION_KEY);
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
  assert.equal(normalized.transferPlan?.moves.length, 1);
  assert.equal(normalized.transferPlan?.moves[0].fee, 500);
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
});

test('readCompanionStoresForBackup and summarizeCompanionStores compute accurate counts across all stores', () => {
  const storage = createMemoryStorage();
  const payload = makeFullCompanionPayload();
  assert.equal(replaceCompanionStores(payload, storage), true);

  const readBack = readCompanionStoresForBackup(storage);
  assert.deepEqual(Object.keys(readBack).sort(), [
    'chatHistory',
    'clubDnaWeights',
    'contractPlan',
    'matchdayCompanion',
    'personalPlaybook',
    'progressionArchive',
    'shortlistAgentQuotes',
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
  });
  assert.deepEqual(readCurrentCompanionStoresSummary(storage), summary);
  assert.equal(summarizeCompanionStores(undefined), undefined);
});

test('replaceCompanionStores clears all eight keys on undefined (legacy restore) and rolls back on mid-restore write failure', () => {
  const storage = createMemoryStorage();
  const initialPayload = makeFullCompanionPayload();
  assert.equal(replaceCompanionStores(initialPayload, storage), true);
  const beforeDump = storage.dump();
  assert.equal(Object.keys(beforeDump).length, 8);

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

test('clearAllCompanionStores removes every registered companion key while preserving global preferences', () => {
  const globalPrefs: Record<string, string> = {
    fm27_view_prefs_v1: '{"theme":"dark"}',
    fm27_recent_views_v1: '["squad"]',
    fm27_squad_custom_columns_v1: '["age","wage"]',
    fm27_usage_signals_v1: '{"count":3}',
    fm27_developer_diagnostics_v1: 'true',
    fm27_pwa_install_dismissed_v1: '1',
    fm27_decode_target_v1: 'device',
    fm27_hub_access_token_v1: 'secret-token',
  };
  const storage = createMemoryStorage(globalPrefs);
  assert.equal(replaceCompanionStores(makeFullCompanionPayload(), storage), true);
  assert.equal(Object.keys(storage.dump()).length, 16);

  assert.equal(clearAllCompanionStores(storage), true);

  for (const entry of COMPANION_STORE_REGISTRY) {
    assert.equal(
      storage.getItem(entry.storageKey),
      null,
      `Expected ${entry.storageKey} to be removed`,
    );
  }
  assert.deepEqual(storage.dump(), globalPrefs);
});

test('clearAllCompanionStores handles null storage and continues clearing remaining keys on error', () => {
  assert.equal(clearAllCompanionStores(null), false);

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
