/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import {
  makeComponentHydratedSave,
  makeComponentMatch,
  makeComponentPlayer,
  makeComponentSquad,
  makeComponentStaff,
} from '../../test/componentFixtures';
import type { PendingBackupRestore } from '../../hooks/useBackupTransfer';
import type { AppOverlaysProps } from './AppOverlays';
import { AppOverlays } from './AppOverlays';
import { PLAYER_COPY } from '../../utils/playerCopyCatalog';
import { CANONICAL_LABELS } from '../../utils/sectionLabels';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { getModalStackDepth } from '../../hooks/useModalDialog';

function makeBaseOverlayProps(overrides: Partial<AppOverlaysProps> = {}): AppOverlaysProps {
  const players = makeComponentSquad();
  const staff = [makeComponentStaff()];
  const matches = [makeComponentMatch()];
  const hydrated = makeComponentHydratedSave({
    updatedSquad: players,
    updatedStaff: staff,
    updatedMatches: matches,
  });

  return {
    activeTab: 'sync',
    mobileHomeOpen: false,
    hubPanel: 'analyst',
    isKeyboardOpen: false,
    showMoreSheet: false,
    showShareModal: false,
    showKnowledgeBase: false,
    showCommandPalette: false,
    calibrationLabOpen: false,
    calibrationLabTab: 'roles',
    selectedPlayer: null,
    selectedStaff: null,
    feedbackMessage: null,
    confirmResetPending: false,
    isRestoredFromMemory: false,
    backgroundSyncStatus: null,
    pwa: {
      isOnline: true,
      isInstalled: false,
      canPromptInstall: true,
      isIosSafari: false,
      showInstallBanner: false,
      showUpdateBanner: false,
      updateAvailable: false,
      isCheckingForUpdate: false,
      promptInstall: async () => 'accepted',
      applyUpdate: () => {},
      checkForUpdate: async () => 'up-to-date',
      dismissInstallBanner: () => {},
      dismissUpdateBanner: () => {},
      launchedFmFile: null,
      clearLaunchedFmFile: () => {},
    },
    hydratedFmSave: hydrated,
    liveGovernance: null,
    liveLastMatchTactic: null,
    players,
    staff,
    matches,
    shortlists: [],
    trackedTargets: [],
    clubName: 'KVV Zelzate',
    saveDate: '14/03/2027',
    balanceLabel: '£2.4M',
    wageSpendLabel: '£18.5K/wk',
    activeShape: '4-3-3 DM Wide',
    recentViews: [],
    hasLoadedSave: true,
    hasBackupableData: true,
    usageSignalsEnabled: false,
    onToggleUsageSignals: () => {},
    developerDiagnosticsEnabled: false,
    onToggleDeveloperDiagnostics: () => {},
    onSetMoreOpen: () => {},
    onSetShareOpen: () => {},
    onSetKnowledgeBaseOpen: () => {},
    onSetCommandPaletteOpen: () => {},
    onSetCalibrationLabOpen: () => {},
    onSetSelectedPlayer: () => {},
    onSetSelectedStaff: () => {},
    onSelectTab: () => {},
    onOpenMobileHome: () => {},
    onOpenMobileSection: () => {},
    onScrollToTop: () => {},
    onExportBackup: () => {},
    onRequestRestore: () => {},
    onClearMemory: () => {},
    onDismissToast: () => {},
    onToast: () => {},
    onTrackPlayer: () => {},
    onToggleTrack: () => {},
    onAddToShortlist: () => {},
    onOpenRecentView: () => {},
    onChangeShape: () => {},
    onDictionaryChanged: () => {},
    ...overrides,
  };
}

function makePendingBackupRestore(): PendingBackupRestore {
  return {
    backup: {
      state: {
        version: 1,
        lastSyncedAt: '2027-03-14T10:00:00.000Z',
        clubName: 'KVV Zelzate',
        saveDate: '14/03/2027',
        nextFixture: 'vs Lommel SK (H)',
        leagueStandingSub: '2nd · 48 pts',
        wageSpend: '£18.5K/wk',
        balance: '£2.4M',
        players: [],
        staff: [],
        matches: [],
        shortlists: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [],
      saveHistory: [],
      backupFormatVersion: 3,
      exportedAt: '2027-03-14T10:00:00.000Z',
    },
    currentSummary: {
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      playerCount: 11,
      matchCount: 1,
      trackedTargetsCount: 0,
      saveHistoryCount: 2,
    },
    incomingSummary: {
      clubName: 'KVV Zelzate Backup',
      saveDate: '10/03/2027',
      playerCount: 14,
      matchCount: 5,
      trackedTargetsCount: 3,
      saveHistoryCount: 4,
      backupFormatVersion: 3,
    },
  };
}

describe('AppOverlays lazy overlays and callbacks', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    harness.window.localStorage.clear();
  });

  afterEach(() => {
    harness.window.localStorage.clear();
    harness.cleanup();
  });

  test('renders FeedbackToast and invokes onDismissToast when dismissed', async () => {
    const dismissedIds: number[] = [];
    render(
      <AppOverlays
        {...makeBaseOverlayProps({
          feedbackMessage: {
            id: 77,
            text: 'Squad updated from save',
            tone: 'success',
            durationMs: 6000,
          },
          onDismissToast: (id) => dismissedIds.push(id),
        })}
      />,
    );

    assert.ok(screen.getByText('Squad updated from save'));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));
    assert.deepEqual(dismissedIds, [77]);
    await harness.flushMicrotasks(10);
  });

  test('mounts MobileMoreSheet and triggers PWA install, update check, apply update, share, and KB callbacks', async () => {
    const toasts: string[] = [];
    const moreOpenCalls: boolean[] = [];
    const shareOpenCalls: boolean[] = [];
    const kbOpenCalls: boolean[] = [];
    let installCalls = 0;
    let checkUpdateCalls = 0;
    let applyUpdateCalls = 0;

    const baseProps = makeBaseOverlayProps({
      showMoreSheet: true,
      onSetMoreOpen: (open) => moreOpenCalls.push(open),
      onSetShareOpen: (open) => shareOpenCalls.push(open),
      onSetKnowledgeBaseOpen: (open) => kbOpenCalls.push(open),
      onToast: (msg) => toasts.push(msg),
      pwa: {
        ...makeBaseOverlayProps().pwa,
        canPromptInstall: true,
        isInstalled: false,
        updateAvailable: false,
        promptInstall: async () => {
          installCalls += 1;
          return 'accepted';
        },
        checkForUpdate: async () => {
          checkUpdateCalls += 1;
          return 'up-to-date';
        },
        applyUpdate: () => {
          applyUpdateCalls += 1;
        },
      },
    });

    const { rerender } = render(<AppOverlays {...baseProps} />);

    // Await Suspense resolution for MobileMoreSheet
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Install App' }));
    });

    // Trigger PWA Install App
    fireEvent.click(screen.getByRole('button', { name: 'Install App' }));
    await waitFor(() => {
      assert.equal(installCalls, 1);
      assert.ok(toasts.includes('FM27 Hub installed to your home screen.'));
    });

    // Trigger Check for Updates
    fireEvent.click(screen.getByRole('button', { name: 'Check for Updates' }));
    await waitFor(() => {
      assert.equal(checkUpdateCalls, 1);
      assert.ok(toasts.length >= 2);
    });

    // Trigger Share & Export and Knowledge Base
    fireEvent.click(screen.getByRole('button', { name: 'Share & Export' }));
    assert.deepEqual(shareOpenCalls, [true]);

    fireEvent.click(screen.getByRole('button', { name: CANONICAL_LABELS.knowledgeBase }));
    assert.deepEqual(kbOpenCalls, [true]);

    // Rerender with updateAvailable: true and trigger Apply App Update
    rerender(
      <AppOverlays
        {...baseProps}
        pwa={{
          ...baseProps.pwa,
          updateAvailable: true,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Apply App Update/i }));
    assert.equal(applyUpdateCalls, 1);
    assert.ok(moreOpenCalls.includes(false));
    await harness.flushMicrotasks(10);
  });

  test('mounts BackupRestoreConfirmModal and triggers confirm, export-first, and cancel callbacks', async () => {
    let confirmCalls = 0;
    let cancelCalls = 0;
    let exportCalls = 0;

    render(
      <AppOverlays
        {...makeBaseOverlayProps({
          pendingBackupRestore: makePendingBackupRestore(),
          onConfirmBackupRestore: () => {
            confirmCalls += 1;
          },
          onCancelBackupRestore: () => {
            cancelCalls += 1;
          },
          onExportBackup: () => {
            exportCalls += 1;
          },
        })}
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Replace Active Save' }));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Export Current Backup First' }));
    assert.equal(exportCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Replace Active Save' }));
    assert.equal(confirmCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(cancelCalls, 1);
    await harness.flushMicrotasks(10);
  });

  test('mounts HubAccessModal and triggers token submit and cancel callbacks', async () => {
    const submittedTokens: string[] = [];
    let cancelCalls = 0;

    render(
      <AppOverlays
        {...makeBaseOverlayProps({
          showHubAccessModal: true,
          hubAccessModalRejected: true,
          onSubmitHubAccessToken: (token) => submittedTokens.push(token),
          onCancelHubAccessModal: () => {
            cancelCalls += 1;
          },
        })}
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByLabelText('Access token'));
    });

    assert.ok(screen.getByText(/That access token was not accepted/));
    fireEvent.change(screen.getByLabelText('Access token'), {
      target: { value: '  secret-hub-token  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock & Retry' }));
    assert.deepEqual(submittedTokens, ['secret-hub-token']);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(cancelCalls, 1);
    await harness.flushMicrotasks(10);
  });

  test('mounts lazy ShareReportModal, PlayerDetailModal, StaffDetailModal, KnowledgeBasePanel, CommandPaletteModal, and Fm27BinaryCalibrationLab and fires close callbacks', async () => {
    const shareClose: boolean[] = [];
    const kbClose: boolean[] = [];
    const paletteClose: boolean[] = [];
    const calClose: boolean[] = [];
    const playerSelected: Array<unknown> = [];
    const staffSelected: Array<unknown> = [];

    // 1. ShareReportModal
    const { rerender } = render(
      <CompareTrayProvider>
        <AppOverlays
          {...makeBaseOverlayProps({
            showShareModal: true,
            onSetShareOpen: (open) => shareClose.push(open),
          })}
        />
      </CompareTrayProvider>,
    );
    await waitFor(() => {
      assert.ok(screen.getByRole('dialog'));
      assert.equal(getModalStackDepth(), 1);
    });
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.deepEqual(shareClose, [false]);

    // 2. PlayerDetailModal
    rerender(
      <CompareTrayProvider>
        <AppOverlays
          {...makeBaseOverlayProps({
            selectedPlayer: makeComponentPlayer(),
            onSetSelectedPlayer: (p) => playerSelected.push(p),
          })}
        />
      </CompareTrayProvider>,
    );
    await waitFor(() => {
      assert.ok(screen.getByText('Sam Peeters'));
      assert.equal(getModalStackDepth(), 1);
    });
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.deepEqual(playerSelected, [null]);

    // 3. StaffDetailModal
    rerender(
      <CompareTrayProvider>
        <AppOverlays
          {...makeBaseOverlayProps({
            selectedStaff: makeComponentStaff(),
            onSetSelectedStaff: (s) => staffSelected.push(s),
          })}
        />
      </CompareTrayProvider>,
    );
    await waitFor(() => {
      assert.ok(screen.getByText('Pieter Van Dam'));
      assert.equal(getModalStackDepth(), 1);
    });
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.deepEqual(staffSelected, [null]);

    // 4. KnowledgeBasePanel
    rerender(
      <CompareTrayProvider>
        <AppOverlays
          {...makeBaseOverlayProps({
            showKnowledgeBase: true,
            onSetKnowledgeBaseOpen: (open) => kbClose.push(open),
          })}
        />
      </CompareTrayProvider>,
    );
    await waitFor(() => {
      assert.ok(screen.getByRole('dialog'));
      assert.equal(getModalStackDepth(), 1);
    });
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.deepEqual(kbClose, [false]);

    // 5. CommandPaletteModal
    rerender(
      <CompareTrayProvider>
        <AppOverlays
          {...makeBaseOverlayProps({
            showCommandPalette: true,
            onSetCommandPaletteOpen: (open) => paletteClose.push(open),
          })}
        />
      </CompareTrayProvider>,
    );
    await waitFor(() => {
      assert.ok(screen.getByRole('dialog'));
      assert.equal(getModalStackDepth(), 1);
    });
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.deepEqual(paletteClose, [false]);

    // 6. Fm27BinaryCalibrationLab (requires developerDiagnosticsEnabled: true)
    rerender(
      <CompareTrayProvider>
        <AppOverlays
          {...makeBaseOverlayProps({
            developerDiagnosticsEnabled: true,
            calibrationLabOpen: true,
            onSetCalibrationLabOpen: (open) => calClose.push(open),
          })}
        />
      </CompareTrayProvider>,
    );
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: PLAYER_COPY.calibration.closeAriaLabel }));
    });
    fireEvent.click(screen.getByRole('button', { name: PLAYER_COPY.calibration.closeAriaLabel }));
    assert.deepEqual(calClose, [false]);
    await harness.flushMicrotasks(10);
  });
});
