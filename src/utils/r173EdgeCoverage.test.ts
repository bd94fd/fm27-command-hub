import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FM27_CHAT_STORAGE_KEY,
  clearAllChatHistory,
  clearClubChatHistory,
  listStoredChatClubs,
  loadClubChatHistory,
  resolveChatClubKey,
  sanitizePersistedTurn,
  saveClubChatHistory,
  type StorageLike,
} from '../services/chatStorage';
import {
  SHORTLIST_AGENT_QUOTES_KEY,
  applyAgentQuotesToTargets,
  formatAgentQuoteBadge,
  formatAgentQuotesForAnalyst,
  getAgentQuoteForTarget,
  readShortlistAgentQuotes,
  removeShortlistAgentQuote,
  upsertShortlistAgentQuote,
  writeShortlistAgentQuotes,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from './shortlistAgentQuotes';
import { buildPlayerRoleChartProfile, resolveRoleKeySliceKeys } from './playerRoleChartProfile';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';

function createMemoryStorage(overrides: Partial<StorageLike> = {}): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    ...overrides,
  };
}

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    name: 'Test Player',
    position: 'MC',
    age: 24,
    nationality: 'BEL',
    personality: 'Professional',
    preferredFoot: 'Right',
    wage: '£1,000 p/w',
    contractExpiry: '30/06/2028',
    apps: '0',
    minutes: 0,
    goals: 0,
    assists: 0,
    rating: 0,
    verdict: 'CORE',
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Central Midfielder',
    attributes: {
      passing: 14,
      decisions: 13,
      workRate: 15,
      stamina: 14,
      finishing: 12,
      offTheBall: 13,
      pace: 14,
      firstTouch: 13,
      tackling: 12,
      positioning: 13,
      jumpingReach: 11,
      reflexes: 15,
      handling: 14,
      aerialReach: 13,
      oneOnOnes: 12,
    },
    ...overrides,
  } as PlayerRecord;
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 501,
    name: 'Scout Target',
    age: 22,
    primaryPosition: 'ST',
    positions: ['ST'],
    currentClub: 'KRC Genk',
    nationality: 'BEL',
    transferValue: 250000,
    transferValueState: 'ok',
    demandedWageEur: 1200,
    isFreeAgent: false,
    isLoanCandidate: false,
    ...overrides,
  } as RecruitmentTarget;
}

test('R173: useClearAllData dynamically imports chatStorage off the initial shell', () => {
  const src = readFileSync(new URL('../hooks/clearAllDataRuntime.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^import\s+\{[^}]*clearAllChatHistory/m);
  assert.match(src, /import\('\.\.\/services\/chatStorage'\)/);
});

test('R173: chatStorage handles placeholders, corrupt payloads, quota retry, and error edges', () => {
  assert.equal(resolveChatClubKey('KVV Zelzate'), 'club:kvv-zelzate');
  assert.equal(resolveChatClubKey('Standard Liège'), 'club:standard-liege');
  assert.equal(resolveChatClubKey('--', 42), 'club-uid:42');
  assert.equal(resolveChatClubKey('Awaiting .fm Save', null), 'general');
  assert.equal(resolveChatClubKey('!!!', undefined), 'general');

  assert.equal(sanitizePersistedTurn(null), null);
  assert.equal(sanitizePersistedTurn({ id: '', role: 'user' }), null);
  assert.equal(sanitizePersistedTurn({ id: 't1', role: 'system' }), null);
  const fullTurn = sanitizePersistedTurn({
    id: ' t1 ',
    role: 'assistant',
    userText: 'hi',
    imageNames: ['a.png', '', 123],
    screenDetected: 'Squad',
    inGameDate: '15/09/2027',
    analysisMarkdown: 'ok',
    immediateClicks: ['Sub ST'],
    followUpQuestions: ['Next?'],
    sourceCitations: ['Squad'],
    chronicleTitle: 'Matchday',
    chronicleOutcomeMetric: '2-0 W',
    eventNumber: 5,
    playerUpdatesApplied: ['Updated ST'],
  });
  assert.ok(fullTurn);
  assert.equal(fullTurn.id, 't1');
  assert.equal(fullTurn.eventNumber, 5);
  assert.deepEqual(fullTurn.imageNames, ['a.png']);

  // Null / empty / corrupt storage
  assert.deepEqual(loadClubChatHistory('', null), []);
  assert.deepEqual(loadClubChatHistory('club:a', null), []);
  assert.equal(saveClubChatHistory('', [], null), false);
  assert.equal(saveClubChatHistory('club:a', [{ id: '1', role: 'user' }], null), false);

  const corruptStorage = createMemoryStorage({
    getItem: () => '{not-valid-json',
  });
  assert.deepEqual(loadClubChatHistory('club:a', corruptStorage), []);

  const badShapeStorage = createMemoryStorage({
    getItem: () => JSON.stringify({ version: 1, clubs: null }),
  });
  assert.deepEqual(loadClubChatHistory('club:a', badShapeStorage), []);

  // Quota fallback succeeds on second write
  let setCalls = 0;
  const quotaStorage = createMemoryStorage({
    setItem: () => {
      setCalls += 1;
      if (setCalls === 1) throw new Error('QuotaExceededError');
    },
  });
  assert.equal(
    saveClubChatHistory('club:q', [{ id: '1', role: 'user', userText: 'hello' }], quotaStorage),
    true,
  );
  assert.equal(setCalls, 2);

  // Double quota failure returns false cleanly
  const alwaysThrowStorage = createMemoryStorage({
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('Blocked');
    },
  });
  assert.equal(
    saveClubChatHistory('club:x', [{ id: '1', role: 'user' }], alwaysThrowStorage),
    false,
  );
  assert.equal(saveClubChatHistory('club:x', [], alwaysThrowStorage), false);
  clearAllChatHistory(null);
  clearAllChatHistory(alwaysThrowStorage);

  // Normal round-trip, listStoredChatClubs, clearClubChatHistory
  const mem = createMemoryStorage();
  assert.equal(
    saveClubChatHistory('club:one', [{ id: '1', role: 'user', userText: 'a' }], mem),
    true,
  );
  assert.equal(listStoredChatClubs(mem).length, 1);
  clearClubChatHistory('', mem);
  clearClubChatHistory('club:missing', mem);
  clearClubChatHistory('club:one', mem);
  assert.equal(mem.getItem(FM27_CHAT_STORAGE_KEY), null);
});

test('R173: shortlistAgentQuotes covers parsing, badges, target overlays, and analyst formatting', () => {
  assert.deepEqual(readShortlistAgentQuotes(null), {});
  writeShortlistAgentQuotes({}, null);

  const badJson = createMemoryStorage({ getItem: () => 'not-json' });
  assert.deepEqual(readShortlistAgentQuotes(badJson), {});

  const arrayJson = createMemoryStorage({ getItem: () => '[]' });
  assert.deepEqual(readShortlistAgentQuotes(arrayJson), {});

  const mixedStorage = createMemoryStorage({
    getItem: () =>
      JSON.stringify({
        bad1: null,
        bad2: { targetUid: -1, interest: 'interested', dealType: 'free' },
        bad3: { targetUid: 10, interest: 'bogus', dealType: 'free' },
        bad4: { targetUid: 10, interest: 'interested', dealType: 'bogus' },
        good: {
          targetUid: 501,
          interest: 'unsure',
          dealType: 'loan_1yr',
          quotedWagePw: -5,
          quotedFee: 50000,
          notes: '  Wants game time  ',
          updatedAt: '2026-12-14',
        },
      }),
  });
  const loaded = readShortlistAgentQuotes(mixedStorage);
  assert.equal(loaded['501']?.quotedWagePw, null);
  assert.equal(loaded['501']?.quotedFee, 50000);
  assert.equal(loaded['501']?.notes, 'Wants game time');

  const throwingStorage = createMemoryStorage({
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  });
  writeShortlistAgentQuotes(loaded, throwingStorage);

  const goodStorage = createMemoryStorage();
  writeShortlistAgentQuotes(loaded, goodStorage);
  assert.ok(goodStorage.getItem(SHORTLIST_AGENT_QUOTES_KEY));

  const qFree: ShortlistAgentQuote = {
    targetUid: 501,
    interest: 'interested',
    dealType: 'free',
    quotedWagePw: 1500,
    quotedFee: null,
    updatedAt: '2026-12-14',
  };
  const qLoan: ShortlistAgentQuote = {
    targetUid: 502,
    interest: 'unsure',
    dealType: 'loan_1yr',
    quotedWagePw: null,
    quotedFee: 25000,
    notes: 'Option to buy',
    updatedAt: '2026-12-14',
  };
  const qPerm: ShortlistAgentQuote = {
    targetUid: 503,
    interest: 'interested',
    dealType: 'permanent',
    quotedWagePw: 2000,
    quotedFee: 0,
    updatedAt: '2026-12-14',
  };
  const qNo: ShortlistAgentQuote = {
    targetUid: 504,
    interest: 'not_interested',
    dealType: 'permanent',
    quotedWagePw: null,
    quotedFee: 100000,
    updatedAt: '2026-12-14',
  };

  assert.equal(formatAgentQuoteBadge(qNo).tone, 'rose');
  assert.match(formatAgentQuoteBadge(qFree).label, /Free/);
  assert.match(formatAgentQuoteBadge(qLoan).label, /1-Yr Loan/);
  assert.match(formatAgentQuoteBadge(qPerm).label, /Perm/);

  let quotes: ShortlistAgentQuoteMap = {};
  quotes = upsertShortlistAgentQuote(quotes, qFree);
  quotes = upsertShortlistAgentQuote(quotes, qLoan);
  quotes = upsertShortlistAgentQuote(quotes, qPerm);
  quotes = upsertShortlistAgentQuote(quotes, qNo);
  assert.equal(getAgentQuoteForTarget(quotes, 501)?.dealType, 'free');
  assert.equal(getAgentQuoteForTarget(quotes, 999), null);

  const targets = [
    makeTarget({ uid: 501, name: 'Free Striker' }),
    makeTarget({ uid: 502, name: 'Loan Winger' }),
    makeTarget({ uid: 503, name: 'Perm Mid' }),
    makeTarget({ uid: 505, name: 'Unquoted Defender' }),
  ];
  assert.equal(applyAgentQuotesToTargets(targets, {}).length, 4);
  const overlaid = applyAgentQuotesToTargets(targets, quotes);
  assert.equal(overlaid[0].isFreeAgent, true);
  assert.equal(overlaid[1].isLoanCandidate, true);
  assert.equal(overlaid[2].transferValueState, 'zero');
  assert.equal(overlaid[3].uid, 505);

  const analystText = formatAgentQuotesForAnalyst(targets, quotes, 130);
  assert.ok(analystText && analystText.endsWith('…'));
  assert.equal(formatAgentQuotesForAnalyst([], quotes), null);

  const afterRemove = removeShortlistAgentQuote(quotes, 501);
  assert.equal(afterRemove['501'], undefined);
});

test('R173: playerRoleChartProfile resolves all position groups and fallback profiles', () => {
  assert.deepEqual(resolveRoleKeySliceKeys('GK', 'Sweeper Keeper', ''), [
    'xGPreventedPer90',
    'savesPer90',
    'rating',
    'prPassesPer90',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('FWD', 'Pressing Forward', ''), [
    'xGPer90',
    'goalsPer90',
    'pressuresPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('FWD', 'Inside Forward', 'Tracking Winger'), [
    'xGPer90',
    'xAPer90',
    'drbPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('FWD', 'Poacher', ''), [
    'xGPer90',
    'goalsPer90',
    'xAPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('DEF', 'Attacking Wing-Back', ''), [
    'tckPct',
    'intPer90',
    'xAPer90',
    'pressuresPer90',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('DEF', 'Ball-Playing Defender', ''), [
    'tckPct',
    'intPer90',
    'prPassesPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('MID', 'Deep-Lying Playmaker', ''), [
    'xAPer90',
    'prPassesPer90',
    'drbPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('MID', 'Anchor', 'Defensive Midfielder'), [
    'prPassesPer90',
    'pressuresPer90',
    'intPer90',
    'tckPct',
  ]);

  for (const pos of ['GK', 'ST', 'DC', 'MC']) {
    const p = makePlayer({ position: pos, minutes: 0 });
    const profile = buildPlayerRoleChartProfile(p, [p], null, '', '');
    assert.equal(profile.mode, 'attributes_fallback');
    assert.ok(profile.strengths.length > 0);
  }
});

test('R175: all hidden file inputs declare id, name, and aria-label for Chrome a11y audits', () => {
  const files = [
    '../components/shell/AppHeader.tsx',
    '../components/analyst/HubOnboardingCard.tsx',
    '../components/analyst/AnalystComposer.tsx',
    '../components/Fm27BinaryCalibrationLab.tsx',
    '../components/calibration/CalibrationGovernanceTab.tsx',
  ];
  for (const relPath of files) {
    const src = readFileSync(new URL(relPath, import.meta.url), 'utf8');
    const fileInputs = src.match(/<input[\s\S]*?type="file"[\s\S]*?\/>/g) ?? [];
    assert.ok(fileInputs.length > 0, `Expected file input in ${relPath}`);
    for (const tag of fileInputs) {
      assert.match(tag, /\bid="[^"]+"/, `Missing id on file input in ${relPath}`);
      assert.match(tag, /\bname="[^"]+"/, `Missing name on file input in ${relPath}`);
      assert.match(tag, /\baria-label="[^"]+"/, `Missing aria-label on file input in ${relPath}`);
    }
  }
});
