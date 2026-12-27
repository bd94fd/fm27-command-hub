import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolveClubChatHydration } from '../components/AutoSyncWorkspace';
import {
  clearAllChatHistory,
  FM27_CHAT_STORAGE_KEY,
  loadClubChatHistory,
  saveClubChatHistory,
  type ChatTurnPayload,
} from '../services/chatStorage';
import { replaceCompanionStores, type CompanionStoresBackup } from '../services/companionStores';
import type { StorageLike } from '../utils/browserStorage';

const read = (relPath: string) => readFileSync(new URL(relPath, import.meta.url), 'utf8');

function createTrackedMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  writes: Array<{ op: 'set' | 'remove'; key: string }>;
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  const writes: Array<{ op: 'set' | 'remove'; key: string }> = [];
  return {
    writes,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes.push({ op: 'set', key });
      map.set(key, value);
    },
    removeItem: (key: string) => {
      writes.push({ op: 'remove', key });
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function makeTurn(id: string, role: 'user' | 'assistant', text: string): ChatTurnPayload {
  return role === 'user' ? { id, role, userText: text } : { id, role, analysisMarkdown: text };
}

test('R215: App.tsx performs atomic overlay cleanup, trackedTargets + journey hydration, nonce bump, and storage warning on backup import', () => {
  const app = read('../CommandHubApp.tsx');

  // Destructures closeAll and invokes it in onImport
  assert.match(app, /\bcloseAll\b/);
  assert.match(app, /onImport:\s*\(result\)\s*=>\s*\{[\s\S]*?closeAll\(\);/);

  // Passes restored trackedScoutTargets into restoreBackup
  assert.match(app, /restoreBackup\(result\.state,\s*result\.trackedScoutTargets\)/);

  // Increments snapshotResetNonce and clears/rebuilds journey report from restored saveHistory
  assert.match(
    app,
    /const resetTransientWorkspaceState = useCallback\([\s\S]*?clearJourneyReport\(\);[\s\S]*?setSnapshotResetNonce\(\(nonce\)\s*=>\s*nonce \+ 1\)/,
  );
  assert.match(app, /onImport:\s*\(result\)\s*=>\s*\{[\s\S]*?resetTransientWorkspaceState\(\);/);
  assert.match(app, /result\.saveHistory\.length >= 2/);
  assert.match(app, /selectJourneyPair\(restoredHistory\)/);
  assert.match(app, /buildDeepJourneyReport\(/);

  // Handles persisted true vs false without showing a clean success toast on storage failure
  assert.match(app, /if \(!result\.ok \|\| !result\.persisted\)/);
  assert.match(app, /setStorageWarningOpen\(true\);/);
  assert.match(app, /getBackupImportErrorMessage\(result\.error \?\? 'storage_write_failed'\)/);
  assert.match(
    app,
    /onImportFailed:\s*\(reason\)\s*=>\s*\{[\s\S]*?if \(reason === 'storage_write_failed'\)\s*\{\s*setStorageWarningOpen\(true\);\s*\}[\s\S]*?emitFeedback\(\{\s*text:\s*getBackupImportErrorMessage\(reason\),\s*tone:\s*'error'\s*\}\);/,
  );

  // Passes pauseAutosave, cancelPendingRestore, resumeAutosave to useBackupTransfer
  assert.match(app, /pauseAutosave:\s*persistence\.pauseAutosave/);
  assert.match(app, /cancelPendingRestore:\s*persistence\.cancelPendingRestore/);
  assert.match(app, /resumeAutosave:\s*persistence\.resumeAutosave/);
});

test('R271: App.tsx gates restoreBackup, snapshotResetNonce, and clearJourneyReport behind commit success', () => {
  const app = read('../CommandHubApp.tsx');
  const onImportStart = app.indexOf('onImport: (result) => {');
  assert.ok(onImportStart > 0, 'Expected onImport callback in App.tsx');
  const onImportSlice = app.slice(onImportStart, onImportStart + 900);
  const guardIdx = onImportSlice.indexOf('if (!result.ok || !result.persisted)');
  const returnIdx = onImportSlice.indexOf('return;', guardIdx);
  const restoreIdx = onImportSlice.indexOf('restoreBackup(result.state');
  const resetHelperIdx = onImportSlice.indexOf('resetTransientWorkspaceState()');

  assert.ok(guardIdx > 0 && returnIdx > guardIdx, 'Expected early return guard in onImport');
  assert.ok(restoreIdx > returnIdx, 'restoreBackup must run only after commit-success guard');
  assert.ok(
    resetHelperIdx > returnIdx,
    'resetTransientWorkspaceState (snapshotResetNonce + clearJourneyReport) must run only after commit-success guard',
  );
});

test('R215: AppOverlays lazy-loads BackupRestoreConfirmModal and AppHeader + MobileMoreSheet expose aria-busy during restore', () => {
  const overlays = read('../components/shell/AppOverlays.tsx');
  assert.match(overlays, /const BackupRestoreConfirmModal = createRetryableLazy\(/);
  assert.match(overlays, /<BackupRestoreConfirmModal/);
  assert.match(overlays, /isImportingBackup=\{isImportingBackup\}/);

  const header = read('../components/shell/AppHeader.tsx');
  assert.match(header, /isImportingBackup\??:\s*boolean/);
  assert.match(header, /disabled=\{isImportingBackup\}/);
  assert.match(header, /aria-busy=\{isImportingBackup \|\| undefined\}/);

  const mobileSheet = read('../components/MobileMoreSheet.tsx');
  assert.match(mobileSheet, /isImportingBackup\??:\s*boolean/);
  assert.match(mobileSheet, /disabled=\{isImportingBackup\}/);
  assert.match(mobileSheet, /aria-busy=\{isImportingBackup \|\| undefined\}/);
});

test('R265: AutoSyncWorkspace rehydrates chat history on snapshotResetNonce without hydration write-back', () => {
  const autoSync = read('../components/AutoSyncWorkspace.tsx');

  // Rehydrates via resolveClubChatHydration / loadClubChatHistory instead of resetting turns: []
  assert.match(autoSync, /resolveClubChatHydration\(/);
  assert.doesNotMatch(
    autoSync,
    /setChatState\(\{\s*clubKey:\s*chatClubKey,\s*turns:\s*\[\]\s*\}\)/,
  );

  // Still resets transient chat UI notices and rehydrates checklist/decode target on snapshot reset
  assert.match(
    autoSync,
    /const clearChatDispatchNotices = \(\) => \{\s*setChatError\(null\);\s*setChatFallbackNotice\(null\);\s*setLastFailedDispatch\(null\);\s*\};/,
  );
  assert.match(
    autoSync,
    /if \(didResetSnapshot \|\| didSessionChange\)\s*\{[\s\S]*?if \(didResetSnapshot\)\s*\{[\s\S]*?lastSnapshotResetNonceRef\.current = snapshotResetNonce;[\s\S]*?\}[\s\S]*?syncSessionState\(\);[\s\S]*?setDismissedFirstTasks\(readFirstTasksDismissed\(\)\);[\s\S]*?resolveDecodeTargetState\(/,
  );

  // Does not keep a hydration persistence useEffect that writes chatState.turns back to localStorage
  assert.doesNotMatch(
    autoSync,
    /useEffect\(\(\)\s*=>\s*\{[\s\S]*?saveClubChatHistory\(chatClubKey,\s*chatState\.turns\);[\s\S]*?\},\s*\[chatClubKey,\s*chatState\.clubKey,\s*chatState\.turns\]\)/,
  );

  // Direct mutation persistence remains intact in updateTurnsForClub and handleConfirmClearChat
  assert.match(autoSync, /saveClubChatHistory\(targetClubKey,\s*nextTurns(?:,\s*activeStorage)?\)/);
  assert.match(
    autoSync,
    /handleConfirmClearChat\s*=\s*useCallback\(\(\)\s*=>\s*\{[\s\S]*?clearClubChatHistory\(chatClubKey(?:,\s*activeStorage)?\);[\s\S]*?setTurns\(\[\]\);/,
  );
});

test('R265: single-club v3 backup restore rehydrates active club chat turns on snapshotResetNonce without overwriting storage', () => {
  const storage = createTrackedMemoryStorage();
  const clubKey = 'club:bristol-city';
  const oldTurns = [makeTurn('old-1', 'user', 'Pre-restore question')];
  const restoredTurns = [
    makeTurn('r1', 'user', 'How is our double pivot holding up?'),
    makeTurn('r2', 'assistant', 'Strong ball progression through the left half-space.'),
  ];

  // Seed pre-restore chat history
  assert.equal(saveClubChatHistory(clubKey, oldTurns, storage), true);

  // Restore v3 backup containing updated chatHistory for the same active club
  const backupStores: CompanionStoresBackup = {
    chatHistory: {
      version: 1,
      clubs: {
        [clubKey]: {
          clubKey,
          updatedAt: '2027-02-14T12:00:00.000Z',
          turns: restoredTurns,
        },
      },
    },
  };
  assert.equal(replaceCompanionStores(backupStores, storage), true);
  const writesBeforeHydration = storage.writes.length;

  // snapshotResetNonce increments -> AutoSyncWorkspace rehydrates from storage
  const result = resolveClubChatHydration({
    currentClubKey: clubKey,
    chatClubKey: clubKey,
    snapshotResetNonce: 1,
    lastSnapshotResetNonce: 0,
    loadHistory: (key) => loadClubChatHistory(key, storage),
  });

  assert.equal(result.didResetSnapshot, true);
  assert.deepEqual(result.nextState, { clubKey, turns: restoredTurns });
  assert.equal(
    storage.writes.length,
    writesBeforeHydration,
    'Hydration on snapshotResetNonce must not write back to localStorage',
  );
  assert.deepEqual(loadClubChatHistory(clubKey, storage), restoredTurns);
});

test('R265: multi-club v3 backup restore rehydrates active club and preserves other clubs across club switches', () => {
  const storage = createTrackedMemoryStorage();
  const clubA = 'club:bristol-city';
  const clubB = 'club:kvv-zelzate';
  const clubATurns = [
    makeTurn('a1', 'user', 'Pressing trap vs 3-4-2-1?'),
    makeTurn('a2', 'assistant', 'Force play wide to the weaker wing-back.'),
  ];
  const clubBTurns = [
    makeTurn('b1', 'user', 'Who should start at DM?'),
    makeTurn('b2', 'assistant', 'Use the holding midfielder with higher Positioning.'),
  ];

  const backupStores: CompanionStoresBackup = {
    chatHistory: {
      version: 1,
      clubs: {
        [clubA]: {
          clubKey: clubA,
          updatedAt: '2027-02-14T12:00:00.000Z',
          turns: clubATurns,
        },
        [clubB]: {
          clubKey: clubB,
          updatedAt: '2027-02-15T12:00:00.000Z',
          turns: clubBTurns,
        },
      },
    },
  };

  assert.equal(replaceCompanionStores(backupStores, storage), true);
  const writesAfterRestore = storage.writes.length;

  // Restore lands on Club B while previously viewing Club A
  const onRestore = resolveClubChatHydration({
    currentClubKey: clubA,
    chatClubKey: clubB,
    snapshotResetNonce: 2,
    lastSnapshotResetNonce: 1,
    loadHistory: (key) => loadClubChatHistory(key, storage),
  });
  assert.equal(onRestore.didResetSnapshot, true);
  assert.deepEqual(onRestore.nextState, { clubKey: clubB, turns: clubBTurns });
  assert.equal(storage.writes.length, writesAfterRestore);

  // Switching to Club A later loads Club A's restored history without mutating storage
  const onSwitchToA = resolveClubChatHydration({
    currentClubKey: clubB,
    chatClubKey: clubA,
    snapshotResetNonce: 2,
    lastSnapshotResetNonce: 2,
    loadHistory: (key) => loadClubChatHistory(key, storage),
  });
  assert.equal(onSwitchToA.didResetSnapshot, false);
  assert.deepEqual(onSwitchToA.nextState, { clubKey: clubA, turns: clubATurns });
  assert.equal(storage.writes.length, writesAfterRestore);

  // Both clubs remain intact in storage
  assert.deepEqual(loadClubChatHistory(clubA, storage), clubATurns);
  assert.deepEqual(loadClubChatHistory(clubB, storage), clubBTurns);
});

test('R265: restoring a backup without chatHistory clears storage and rehydrates to empty turns', () => {
  const storage = createTrackedMemoryStorage();
  const clubKey = 'club:bristol-city';
  saveClubChatHistory(clubKey, [makeTurn('t1', 'user', 'Stale turn')], storage);
  assert.ok(storage.getItem(FM27_CHAT_STORAGE_KEY) !== null);

  // Legacy v1/v2 backup or v3 backup without chatHistory removes the chat storage key
  assert.equal(replaceCompanionStores(undefined, storage), true);
  assert.equal(storage.getItem(FM27_CHAT_STORAGE_KEY), null);

  const result = resolveClubChatHydration({
    currentClubKey: clubKey,
    chatClubKey: clubKey,
    snapshotResetNonce: 1,
    lastSnapshotResetNonce: 0,
    loadHistory: (key) => loadClubChatHistory(key, storage),
  });

  assert.equal(result.didResetSnapshot, true);
  assert.deepEqual(result.nextState, { clubKey, turns: [] });
});

test('R265: Clear All Data clears chat storage before snapshotResetNonce bump and rehydrates to empty', () => {
  const storage = createTrackedMemoryStorage();
  const clubKey = 'club:bristol-city';
  saveClubChatHistory(clubKey, [makeTurn('t1', 'user', 'Saved conversation')], storage);

  // Matches useClearAllData order: clearAllChatHistory() before onResetNonce()
  clearAllChatHistory(storage);
  assert.equal(storage.getItem(FM27_CHAT_STORAGE_KEY), null);

  const result = resolveClubChatHydration({
    currentClubKey: clubKey,
    chatClubKey: clubKey,
    snapshotResetNonce: 3,
    lastSnapshotResetNonce: 2,
    loadHistory: (key) => loadClubChatHistory(key, storage),
  });

  assert.equal(result.didResetSnapshot, true);
  assert.deepEqual(result.nextState, { clubKey, turns: [] });
});

test('R265: club switching hydrates target club turns and unchanged renders return a no-op', () => {
  const storage = createTrackedMemoryStorage();
  const clubA = 'club:alpha';
  const clubB = 'club:beta';
  const turnsA = [makeTurn('a1', 'user', 'Alpha note')];
  const turnsB = [makeTurn('b1', 'user', 'Beta note')];

  saveClubChatHistory(clubA, turnsA, storage);
  saveClubChatHistory(clubB, turnsB, storage);
  const writesBefore = storage.writes.length;

  // Same club and same nonce -> no-op
  const noOp = resolveClubChatHydration({
    currentClubKey: clubA,
    chatClubKey: clubA,
    snapshotResetNonce: 1,
    lastSnapshotResetNonce: 1,
    loadHistory: (key) => loadClubChatHistory(key, storage),
  });
  assert.deepEqual(noOp, { nextState: null, didResetSnapshot: false });

  // Switch from Club A to Club B -> hydrates Club B without writing back
  const switched = resolveClubChatHydration({
    currentClubKey: clubA,
    chatClubKey: clubB,
    snapshotResetNonce: 1,
    lastSnapshotResetNonce: 1,
    loadHistory: (key) => loadClubChatHistory(key, storage),
  });
  assert.equal(switched.didResetSnapshot, false);
  assert.deepEqual(switched.nextState, { clubKey: clubB, turns: turnsB });
  assert.equal(storage.writes.length, writesBefore);
});
