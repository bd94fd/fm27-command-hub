import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { StorageLike } from './browserStorage';
import {
  __resetFeedbackBusForTests,
  emitStorageQuotaWarning,
  formatStorageWriteWarning,
  STORAGE_WARNING_COOLDOWN_MS,
  subscribeFeedback,
  type FeedbackMessage,
} from './feedbackBus';
import {
  DEFAULT_PLAYBOOK_ID,
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  createBlankCustomPlaybook,
  writePersonalPlaybookStore,
} from './personalPlaybook';
import { SHORTLIST_AGENT_QUOTES_KEY, writeShortlistAgentQuotes } from './shortlistAgentQuotes';
import {
  CONTRACT_PLAN_STORAGE_KEY,
  clearContractPlan,
  writeContractDecision,
} from '../services/contractPlan';
import { FM27_CHAT_STORAGE_KEY, saveClubChatHistory } from '../services/chatStorage';
import { FM27_MATCHDAY_COMPANION_KEY, saveMatchdayCompanionState } from './matchdayCompanionState';
import { FM27_PROGRESSION_ARCHIVE_KEY, saveProgressionArchive } from './progressionDiff';
import { PLAN_STORAGE_KEY, savePlanMoves } from '../services/transferPlan';
import {
  COMPANION_STORE_REGISTRY,
  readCompanionStoresForBackup,
  replaceCompanionStores,
} from '../services/companionStores';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

function createQuotaThrowingStorage(): StorageLike {
  return {
    getItem: () => null,
    setItem: () => {
      const err = new Error('Storage quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: () => {},
  };
}

test('emitStorageQuotaWarning deduplicates repeated warnings per storeKey within cooldown and re-emits after cooldown', () => {
  __resetFeedbackBusForTests();
  const seen: FeedbackMessage[] = [];
  const off = subscribeFeedback((msg) => seen.push(msg));
  try {
    const first = emitStorageQuotaWarning({
      storeKey: CONTRACT_PLAN_STORAGE_KEY,
      featureLabel: 'Contract decisions',
      quotaExceeded: true,
      now: 1000,
    });
    const duplicate = emitStorageQuotaWarning({
      storeKey: CONTRACT_PLAN_STORAGE_KEY,
      featureLabel: 'Contract decisions',
      quotaExceeded: true,
      now: 1000 + STORAGE_WARNING_COOLDOWN_MS - 1,
    });
    const otherStore = emitStorageQuotaWarning({
      storeKey: FM27_CHAT_STORAGE_KEY,
      featureLabel: 'Analyst chat history',
      quotaExceeded: true,
      now: 2000,
    });
    const afterCooldown = emitStorageQuotaWarning({
      storeKey: CONTRACT_PLAN_STORAGE_KEY,
      featureLabel: 'Contract decisions',
      quotaExceeded: true,
      now: 1000 + STORAGE_WARNING_COOLDOWN_MS,
    });

    assert.ok(first);
    assert.equal(first.tone, 'error');
    assert.match(first.text, /Contract decisions/);
    assert.match(first.text, /will not persist after reload/i);
    assert.equal(duplicate, null);
    assert.ok(otherStore);
    assert.match(otherStore.text, /Analyst chat history/);
    assert.ok(afterCooldown);
    assert.equal(seen.length, 3);
  } finally {
    off();
    __resetFeedbackBusForTests();
  }
});

test('formatStorageWriteWarning adapts wording for quota vs unavailable vs unknown failures', () => {
  assert.equal(
    formatStorageWriteWarning('Transfer plan', { quotaExceeded: true }),
    'Transfer plan could not be saved because browser storage is full. Changes will not persist after reload.',
  );
  assert.equal(
    formatStorageWriteWarning('Transfer plan', { quotaExceeded: false }),
    'Transfer plan could not be saved because browser storage is unavailable. Changes will not persist after reload.',
  );
  assert.equal(
    formatStorageWriteWarning('Transfer plan'),
    'Transfer plan could not be saved because browser storage is full or unavailable. Changes will not persist after reload.',
  );
});

test('all seven writable companion stores report failure cleanly without throwing on QuotaExceededError', () => {
  const quotaStorage = createQuotaThrowingStorage();
  __resetFeedbackBusForTests();
  const seen: FeedbackMessage[] = [];
  const off = subscribeFeedback((msg) => seen.push(msg));

  try {
    // 1. Personal playbook
    const playbookResult = writePersonalPlaybookStore(
      { activePlaybookId: DEFAULT_PLAYBOOK_ID, customPlaybooks: [] },
      quotaStorage,
    );
    assert.equal(playbookResult.ok, false);
    assert.equal(playbookResult.quotaExceeded, true);
    emitStorageQuotaWarning({
      storeKey: PERSONAL_PLAYBOOK_STORAGE_KEY,
      featureLabel: 'Personal playbooks',
      quotaExceeded: playbookResult.quotaExceeded,
    });

    // 2. Shortlist agent quotes
    const quotesResult = writeShortlistAgentQuotes({}, quotaStorage);
    assert.equal(quotesResult.ok, false);
    assert.equal(quotesResult.quotaExceeded, true);
    emitStorageQuotaWarning({
      storeKey: SHORTLIST_AGENT_QUOTES_KEY,
      featureLabel: 'Shortlist agent quotes',
      quotaExceeded: quotesResult.quotaExceeded,
    });

    // 3. Contract plan (decision + single-write clear)
    const contractResult = writeContractDecision(
      quotaStorage,
      'club:kvv-zelzate',
      'player:p1',
      'renew',
    );
    assert.equal(contractResult.ok, false);
    assert.equal(contractResult.quotaExceeded, true);
    const clearResult = clearContractPlan(quotaStorage, 'club:kvv-zelzate');
    assert.equal(clearResult.ok, false);
    assert.equal(clearResult.quotaExceeded, true);
    emitStorageQuotaWarning({
      storeKey: CONTRACT_PLAN_STORAGE_KEY,
      featureLabel: 'Contract decisions',
      quotaExceeded: contractResult.quotaExceeded,
    });
    // Second warning in same cooldown window is suppressed
    emitStorageQuotaWarning({
      storeKey: CONTRACT_PLAN_STORAGE_KEY,
      featureLabel: 'Contract decisions',
      quotaExceeded: clearResult.quotaExceeded,
    });

    // 4. Analyst chat history
    const chatSaved = saveClubChatHistory(
      'club:kvv-zelzate',
      [{ id: 't1', role: 'user', userText: 'Tactics check' }],
      quotaStorage,
    );
    assert.equal(chatSaved, false);
    emitStorageQuotaWarning({
      storeKey: FM27_CHAT_STORAGE_KEY,
      featureLabel: 'Analyst chat history',
    });

    // 5. Matchday companion state
    const matchdaySaved = saveMatchdayCompanionState(
      {
        checkedByFixture: { '2026-10-01::Home': { warm_up: true } },
        fixtureOrder: ['2026-10-01::Home'],
        wakeLockEnabled: true,
      },
      quotaStorage,
    );
    assert.equal(matchdaySaved, false);
    emitStorageQuotaWarning({
      storeKey: FM27_MATCHDAY_COMPANION_KEY,
      featureLabel: 'Matchday companion',
    });

    // 6. Progression archive
    const progressionResult = saveProgressionArchive(
      [
        {
          saveDate: '2026-10-01',
          clubName: 'KVV Zelzate',
          capturedAt: '2026-10-01T12:00:00.000Z',
          players: {},
        },
      ],
      quotaStorage,
    );
    assert.equal(progressionResult.ok, false);
    assert.equal(progressionResult.saved, false);
    assert.equal(progressionResult.quotaExceeded, true);
    emitStorageQuotaWarning({
      storeKey: FM27_PROGRESSION_ARCHIVE_KEY,
      featureLabel: 'Progression archive',
      quotaExceeded: progressionResult.quotaExceeded,
    });

    // 7. Transfer plan
    const transferSaved = savePlanMoves(
      [
        {
          id: 'plan-1',
          kind: 'sign',
          playerId: null,
          playerName: 'Test Striker',
          position: 'FWD',
          age: 22,
          fee: 100000,
          wagePw: 2500,
          note: null,
        },
      ],
      quotaStorage,
    );
    assert.equal(transferSaved, false);
    emitStorageQuotaWarning({
      storeKey: PLAN_STORAGE_KEY,
      featureLabel: 'Transfer plan',
    });

    // Seven distinct stores -> exactly 7 deduplicated user-visible error toasts
    assert.equal(seen.length, 7);
    assert.ok(seen.every((m) => m.tone === 'error'));
  } finally {
    off();
    __resetFeedbackBusForTests();
  }
});

test('all companion UI callers check write results and emit deduplicated warnings', () => {
  const playbookManager = read('src/components/playbook/PersonalPlaybookManager.tsx');
  assert.match(
    playbookManager,
    /const result = writePersonalPlaybookStore\(next(?:,\s*sessionStorage)?\);/,
  );
  assert.match(playbookManager, /if \(!result\.ok\)\s*\{[\s\S]*?emitStorageQuotaWarning\(/);

  const recruitment = read('src/components/RecruitmentWorkspace.tsx');
  assert.match(
    recruitment,
    /const result = writeContractDecision\(planStorage, planClubKey, rowKey, decision\);/,
  );
  assert.match(recruitment, /setContractDecisions\(result\.plan\);/);
  assert.match(recruitment, /const result = clearContractPlan\(planStorage, planClubKey\);/);
  assert.doesNotMatch(
    recruitment,
    /for \(const rowKey of Object\.keys\(contractDecisions\)\)/,
    'RecruitmentWorkspace must use single-write clearContractPlan instead of looping per row',
  );
  assert.match(
    recruitment,
    /const result = writeShortlistAgentQuotes\(next(?:,\s*sessionStorage)?\);/,
  );
  const recruitmentWarnings = recruitment.match(/emitStorageQuotaWarning\(/g) ?? [];
  assert.equal(recruitmentWarnings.length, 4);

  const autoSync = read('src/components/AutoSyncWorkspace.tsx');
  assert.match(
    autoSync,
    /const saved = saveClubChatHistory\(targetClubKey, nextTurns(?:,\s*activeStorage)?\);/,
  );
  assert.match(autoSync, /if \(!saved\)\s*\{[\s\S]*?emitStorageQuotaWarning\(/);

  const warRoom = read('src/components/TacticalWarRoom.tsx');
  const warRoomWarnings = warRoom.match(/emitStorageQuotaWarning\(/g) ?? [];
  assert.equal(warRoomWarnings.length, 4);

  const saveImport = read('src/hooks/fmSaveImportRuntime.ts');
  const importWarnings = saveImport.match(/emitStorageQuotaWarning\(/g) ?? [];
  assert.equal(importWarnings.length, 2);

  const transferSandbox = read('src/components/TransferPlanSandbox.tsx');
  assert.match(transferSandbox, /formatStorageWriteWarning\('Transfer plan'\)/);
});

test('companionStores preserves synchronous backup and restore parity across all eleven stores', () => {
  assert.equal(COMPANION_STORE_REGISTRY.length, 11);
  const values = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };

  const customPlaybook = {
    ...createBlankCustomPlaybook(),
    id: 'custom-1',
    name: 'High Press',
    clubAims: 'Win possession high',
    nonNegotiables: ['Press immediately'],
  };
  writePersonalPlaybookStore(
    {
      activePlaybookId: customPlaybook.id,
      customPlaybooks: [customPlaybook],
    },
    storage,
  );
  writeContractDecision(storage, 'club:test', 'player:1', 'renew');
  savePlanMoves(
    [
      {
        id: 'm1',
        kind: 'sign',
        playerId: null,
        playerName: 'Winger',
        position: 'FWD',
        age: 21,
        fee: 50000,
        wagePw: 1500,
        note: null,
      },
    ],
    storage,
  );

  const captured = readCompanionStoresForBackup(storage);
  assert.ok(captured.personalPlaybook);
  assert.ok(captured.contractPlan);
  assert.ok(captured.transferPlan);

  values.clear();
  assert.equal(replaceCompanionStores(captured, storage), true);
  assert.ok(values.has(PERSONAL_PLAYBOOK_STORAGE_KEY));
  assert.ok(values.has(CONTRACT_PLAN_STORAGE_KEY));
  assert.ok(values.has(PLAN_STORAGE_KEY));
});
