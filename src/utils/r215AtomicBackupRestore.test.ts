import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (relPath: string) => readFileSync(new URL(relPath, import.meta.url), 'utf8');

test('R215: App.tsx performs atomic overlay cleanup, trackedTargets + journey hydration, nonce bump, and storage warning on backup import', () => {
  const app = read('../App.tsx');

  // Destructures closeAll and invokes it in onImport
  assert.match(app, /\bcloseAll\b/);
  assert.match(app, /onImport:\s*\(result\)\s*=>\s*\{[\s\S]*?closeAll\(\);/);

  // Passes restored trackedScoutTargets into restoreBackup
  assert.match(app, /restoreBackup\(result\.state,\s*result\.trackedScoutTargets\)/);

  // Increments snapshotResetNonce and clears/rebuilds journey report from restored saveHistory
  assert.match(
    app,
    /onImport:\s*\(result\)\s*=>\s*\{[\s\S]*?setSnapshotResetNonce\(\(nonce\)\s*=>\s*nonce \+ 1\)/,
  );
  assert.match(app, /onImport:\s*\(result\)\s*=>\s*\{[\s\S]*?clearJourneyReport\(\)/);
  assert.match(app, /result\.saveHistory\.length >= 2/);
  assert.match(app, /selectJourneyPair\(restoredHistory\)/);
  assert.match(app, /buildDeepJourneyReport\(/);

  // Handles persisted true vs false without showing a clean success toast on storage failure
  assert.match(app, /if \(result\.persisted\)/);
  assert.match(app, /setIsRestoredFromMemory\(false\);\s*setStorageWarningOpen\(true\);/);
  assert.match(app, /getBackupImportErrorMessage\('storage_write_failed'\)/);
  assert.match(
    app,
    /onImportFailed:\s*\(reason\)\s*=>\s*emitFeedback\(\{\s*text:\s*getBackupImportErrorMessage\(reason\),\s*tone:\s*'error'\s*\}\)/,
  );

  // Passes pauseAutosave, cancelPendingRestore, resumeAutosave to useBackupTransfer
  assert.match(app, /pauseAutosave:\s*persistence\.pauseAutosave/);
  assert.match(app, /cancelPendingRestore:\s*persistence\.cancelPendingRestore/);
  assert.match(app, /resumeAutosave:\s*persistence\.resumeAutosave/);
});

test('R215: AppOverlays lazy-loads BackupRestoreConfirmModal and AppHeader + MobileMoreSheet expose aria-busy during restore', () => {
  const overlays = read('../components/shell/AppOverlays.tsx');
  assert.match(overlays, /const BackupRestoreConfirmModal = lazy\(/);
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
