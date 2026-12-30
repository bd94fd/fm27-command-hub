/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createComponentTestHarness, fireEvent, render, screen } from '../test/domTestHarness';
import { PwaStatusBanners } from './PwaStatusBanners';

function noop() {}

test('PwaStatusBanners renders nothing when online and no banners are active', () => {
  const harness = createComponentTestHarness();
  try {
    const { container } = render(
      <PwaStatusBanners
        isOnline={true}
        clubName="KVV Zelzate"
        hasLoadedSave={true}
        showUpdateBanner={false}
        onApplyUpdate={noop}
        onDismissUpdate={noop}
        showInstallBanner={false}
        canPromptInstall={false}
        isIosSafari={false}
        onPromptInstall={noop}
        onDismissInstall={noop}
      />,
    );
    assert.equal(container.innerHTML, '');
  } finally {
    harness.cleanup();
  }
});

test('PwaStatusBanners covers partial recovery, cross-tab conflict, storage warning, offline, update, and install branches', () => {
  const harness = createComponentTestHarness();
  try {
    let restored = 0;
    let retried = 0;
    let confirmed = 0;
    let loadedLatest = 0;
    let keptLocal = 0;
    let exported = 0;
    let dismissedStorage = 0;
    let appliedUpdate = 0;
    let dismissedUpdate = 0;
    let promptedInstall = 0;
    let dismissedInstall = 0;

    const { rerender } = render(
      <PwaStatusBanners
        isOnline={false}
        clubName="KVV Zelzate"
        saveDate="3 Oct 2027"
        hasLoadedSave={true}
        showStorageWarning={true}
        onExportBackup={() => {
          exported += 1;
        }}
        onDismissStorageWarning={() => {
          dismissedStorage += 1;
        }}
        showCrossTabConflict={true}
        crossTabConflictReason="newer_revision"
        onLoadLatestTabState={() => {
          loadedLatest += 1;
        }}
        onKeepLocalTabState={() => {
          keptLocal += 1;
        }}
        recoveryPreview={{
          checkpointStage: 'stage_2_club_core',
          file: null,
          previousClubName: 'FC Ghent',
        }}
        onRestorePartialRecovery={() => {
          restored += 1;
        }}
        onRetryPartialRecovery={() => {
          retried += 1;
        }}
        onConfirmPartialRecovery={() => {
          confirmed += 1;
        }}
        showUpdateBanner={true}
        onApplyUpdate={() => {
          appliedUpdate += 1;
        }}
        onDismissUpdate={() => {
          dismissedUpdate += 1;
        }}
        showInstallBanner={true}
        canPromptInstall={true}
        isIosSafari={false}
        onPromptInstall={() => {
          promptedInstall += 1;
        }}
        onDismissInstall={() => {
          dismissedInstall += 1;
        }}
      />,
    );

    assert.ok(screen.getByTestId('partial-recovery-banner'));
    fireEvent.click(screen.getByRole('button', { name: 'Restore FC Ghent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry Full Decode' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep Partial Club' }));
    assert.equal(restored, 1);
    assert.equal(retried, 1);
    assert.equal(confirmed, 1);

    assert.ok(screen.getByText(/another tab saved newer changes/i));
    fireEvent.click(screen.getByRole('button', { name: 'Load Latest' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep Local' }));
    assert.equal(loadedLatest, 1);
    assert.equal(keptLocal, 1);

    assert.ok(screen.getByTestId('storage-warning-banner'));
    fireEvent.click(screen.getByRole('button', { name: 'Export Backup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss warning banner' }));
    assert.equal(exported, 1);
    assert.equal(dismissedStorage, 1);

    assert.ok(screen.getByText(/last updated in game on 2027-10-03/i));

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss update notice' }));
    assert.equal(appliedUpdate, 1);
    assert.equal(dismissedUpdate, 1);

    assert.ok(screen.getByText(/Full-screen offline access and home-screen shortcuts/i));
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss install prompt' }));
    assert.equal(promptedInstall, 1);
    assert.equal(dismissedInstall, 1);

    // Alternate branches: discard partial (no previousClubName), storage_cleared conflict,
    // offline without saveDate, iOS Safari install tip
    rerender(
      <PwaStatusBanners
        isOnline={false}
        clubName="KVV Zelzate"
        hasLoadedSave={true}
        showCrossTabConflict={true}
        crossTabConflictReason="storage_cleared"
        recoveryPreview={{
          checkpointStage: 'stage_3_players',
          file: null,
          previousClubName: null,
        }}
        onRestorePartialRecovery={noop}
        showUpdateBanner={false}
        onApplyUpdate={noop}
        onDismissUpdate={noop}
        showInstallBanner={true}
        canPromptInstall={false}
        isIosSafari={true}
        onPromptInstall={noop}
        onDismissInstall={noop}
      />,
    );

    assert.ok(screen.getByRole('button', { name: 'Discard Partial' }));
    assert.ok(screen.getByText(/saved data was cleared in another tab/i));
    assert.ok(screen.getByText(/showing the KVV Zelzate save stored on this device\./i));
    assert.ok(screen.getByText(/Tap Share in Safari/i));

    // Offline without loaded save + non-iOS fallback install tip
    rerender(
      <PwaStatusBanners
        isOnline={false}
        clubName="KVV Zelzate"
        hasLoadedSave={false}
        showUpdateBanner={false}
        onApplyUpdate={noop}
        onDismissUpdate={noop}
        showInstallBanner={true}
        canPromptInstall={false}
        isIosSafari={false}
        onPromptInstall={noop}
        onDismissInstall={noop}
      />,
    );

    assert.ok(screen.getByText(/no internet connection detected/i));
    assert.ok(screen.getByText(/Add to your home screen for offline access/i));
  } finally {
    harness.cleanup();
  }
});
