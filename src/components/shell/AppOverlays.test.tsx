/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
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
import type { StaffRecord } from '../../types/fm27';
import type { AppOverlaysProps } from './AppOverlays';
import { AppOverlays } from './AppOverlays';
import { FeedbackToastHost } from '../FeedbackToast';
import { emitFeedback } from '../../utils/feedbackBus';
import { PLAYER_COPY } from '../../utils/playerCopyCatalog';
import { CANONICAL_LABELS } from '../../utils/sectionLabels';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { getModalStackDepth } from '../../hooks/useModalDialog';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';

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
    showMoreSheet: false,
    showShareModal: false,
    showKnowledgeBase: false,
    showCommandPalette: false,
    calibrationLabOpen: false,
    calibrationLabTab: 'roles',
    selectedPlayer: null,
    selectedStaff: null,
    confirmResetPending: false,
    isRestoredFromMemory: false,
    pwa: {
      isOnline: true,
      isInstalled: false,
      canPromptInstall: true,
      isIosSafari: false,
      showInstallBanner: false,
      showUpdateBanner: false,
      updateAvailable: false,
      isUpdateDeferred: false,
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
    onExportBackup: () => {},
    onRequestRestore: () => {},
    onClearMemory: () => {},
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
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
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
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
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
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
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

    // 3b. StaffDetailModal with external market candidate falls back to staffMarket and respects selectedStaffList
    const marketFirst = {
      ...makeComponentStaff({
        id: 'mkt-a',
        name: 'Marco Market',
        club: 'Free Agent',
        wagePw: null,
        expires: '',
      }),
      availability: 'free_agent' as const,
      contractExpiryMonths: null,
    };
    const marketSecond = {
      ...makeComponentStaff({
        id: 'mkt-b',
        name: 'Elena Market',
        club: 'Club Brugge',
        wagePw: 900,
        expires: '30/06/2027',
      }),
      availability: 'expiring' as const,
      contractExpiryMonths: 4,
    };
    const marketSelected: Array<StaffRecord | null> = [];
    rerender(
      <CompareTrayProvider>
        <AppOverlays
          {...makeBaseOverlayProps({
            selectedStaff: marketFirst,
            hydratedFmSave: {
              decodedPayload: {
                staffMarket: [marketFirst, marketSecond],
              },
            } as unknown as AppOverlaysProps['hydratedFmSave'],
            onSetSelectedStaff: (s) => marketSelected.push(s),
          })}
        />
      </CompareTrayProvider>,
    );
    await waitFor(() => {
      assert.ok(screen.getByRole('heading', { name: 'Marco Market' }));
      assert.ok(screen.getByRole('button', { name: 'Next staff member' }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next staff member' }));
    assert.equal(marketSelected[0]?.id, 'mkt-b');

    // Explicitly passed selectedStaffList takes precedence over staffMarket
    const scopedSelected: Array<StaffRecord | null> = [];
    const marketThird = {
      ...makeComponentStaff({
        id: 'mkt-c',
        name: 'Luca Scoped',
        club: 'Free Agent',
        wagePw: null,
        expires: '',
      }),
      availability: 'free_agent' as const,
      contractExpiryMonths: null,
    };
    rerender(
      <CompareTrayProvider>
        <AppOverlays
          {...makeBaseOverlayProps({
            selectedStaff: marketFirst,
            selectedStaffList: [marketFirst, marketThird],
            hydratedFmSave: {
              decodedPayload: {
                staffMarket: [marketFirst, marketSecond],
              },
            } as unknown as AppOverlaysProps['hydratedFmSave'],
            onSetSelectedStaff: (s) => scopedSelected.push(s),
          })}
        />
      </CompareTrayProvider>,
    );
    await waitFor(() => {
      assert.ok(screen.getByRole('button', { name: 'Next staff member' }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next staff member' }));
    assert.equal(scopedSelected[0]?.id, 'mkt-c');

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
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R500: elevates ScoutTargetDetailModal and ReplacementCompareOverlay above FindSimilarReplacementsDrawer (z-[60] < z-[65] < z-[70] toast) with stacked Escape dismissal and replacement copy', async () => {
    const departingPlayer = makeComponentPlayer({
      id: 'rotation-mc-1',
      uid: 7771,
      name: 'Kobe Vermeulen',
      position: 'MC',
      status: 'Rotation',
    });
    const candidateTarget = {
      uid: 8801,
      name: 'Lukas Bergstrom',
      age: 24,
      nationality: 'Sweden',
      primaryPosition: 'MC',
      currentClub: 'Malmo FF',
      isFreeAgent: false,
      contractExpiryMonths: 14,
      demandedWageEur: 42_000,
      attributes: {
        vision: 16,
        passing: 15,
        workRate: 16,
        stamina: 15,
        decisions: 15,
        pace: 13,
      },
    };
    const olderCandidateTarget = {
      uid: 8802,
      name: 'Tomasz Zielinski',
      age: 30,
      nationality: 'Poland',
      primaryPosition: 'MC',
      currentClub: 'Lech Poznan',
      isFreeAgent: false,
      contractExpiryMonths: 10,
      demandedWageEur: 65_000,
      attributes: {
        vision: 15,
        passing: 15,
        workRate: 14,
        stamina: 14,
        decisions: 15,
        pace: 11,
      },
    };

    let drawerCloseCalls = 0;
    let profileCloseCalls = 0;
    let compareCloseCalls = 0;
    const openedProfileUids: number[] = [];

    const sharedProps = makeBaseOverlayProps({
      findSimilarPlayer: departingPlayer,
      similarCandidates: [candidateTarget, olderCandidateTarget],
      onCloseFindSimilar: () => {
        drawerCloseCalls += 1;
      },
      onOpenShortlistTarget: (target) => {
        openedProfileUids.push(target.uid);
      },
      onCloseShortlistTarget: () => {
        profileCloseCalls += 1;
      },
      onCompareReplacement: () => {},
      onCloseCompareReplacement: () => {
        compareCloseCalls += 1;
      },
    });

    // 1. Mount FindSimilarReplacementsDrawer and pick U26 Succession filter
    const { rerender } = render(
      <>
        <FeedbackToastHost />
        <AppOverlays {...sharedProps} />
      </>,
    );

    act(() => {
      emitFeedback({ text: 'Tracked Lukas Bergstrom', tone: 'success' });
    });

    await waitFor(() => {
      assert.ok(screen.getByTestId('find-similar-drawer'));
      assert.equal(getModalStackDepth(), 1);
    });

    const drawerBackdrop = screen.getByTestId('find-similar-drawer').parentElement as HTMLElement;
    assert.ok(drawerBackdrop.className.includes('z-[60]'));

    const toastContainer = screen
      .getByText('Tracked Lukas Bergstrom')
      .closest('.fixed') as HTMLElement;
    assert.ok(toastContainer.className.includes('z-[70]'));

    const u26Chip = screen.getByRole('button', { name: 'U26 Succession' });
    fireEvent.click(u26Chip);
    assert.equal(u26Chip.getAttribute('aria-pressed'), 'true');
    assert.equal(screen.queryByText('Tomasz Zielinski'), null);

    // 2. Open ScoutTargetDetailModal while drawer stays mounted -> renders at z-[65]
    rerender(
      <>
        <FeedbackToastHost />
        <AppOverlays {...sharedProps} selectedShortlistTarget={candidateTarget} />
      </>,
    );

    await waitFor(() => {
      assert.ok(
        screen.getByRole('dialog', { name: 'Shortlist player profile for Lukas Bergstrom' }),
      );
      assert.equal(getModalStackDepth(), 2);
    });

    const profileDialog = screen.getByRole('dialog', {
      name: 'Shortlist player profile for Lukas Bergstrom',
    });
    assert.ok(profileDialog.className.includes('z-[65]'));

    // Pressing Escape closes only the topmost profile modal, not the drawer beneath
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(profileCloseCalls, 1);
    assert.equal(drawerCloseCalls, 0);

    // Unmount profile modal -> drawer remains mounted with U26 filter intact and focus inside drawer
    rerender(
      <>
        <FeedbackToastHost />
        <AppOverlays {...sharedProps} selectedShortlistTarget={null} />
      </>,
    );
    await waitFor(() => {
      assert.equal(getModalStackDepth(), 1);
    });
    assert.equal(
      screen.getByRole('button', { name: 'U26 Succession' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.ok(screen.getByTestId('find-similar-drawer').contains(harness.document.activeElement));

    // 3. Open ReplacementCompareOverlay while drawer stays mounted -> renders at z-[65] with departing-player copy
    rerender(
      <>
        <FeedbackToastHost />
        <AppOverlays
          {...sharedProps}
          compareReplacement={{ target: candidateTarget, departingPlayer }}
        />
      </>,
    );

    await waitFor(() => {
      assert.ok(
        screen.getByRole('dialog', {
          name: 'Compare replacement Lukas Bergstrom against departing player Kobe Vermeulen',
        }),
      );
      assert.equal(getModalStackDepth(), 2);
    });

    const compareDialog = screen.getByRole('dialog', {
      name: 'Compare replacement Lukas Bergstrom against departing player Kobe Vermeulen',
    });
    assert.ok(compareDialog.className.includes('z-[65]'));
    assert.ok(screen.getByText('Replacement Compare vs Departing Player'));
    assert.equal(screen.queryByText('1-Tap Compare vs Current Senior Starter'), null);

    // Pressing Escape closes only the compare overlay
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(compareCloseCalls, 1);
    assert.equal(drawerCloseCalls, 0);

    // Clicking Open Full Card closes compare and requests opening the target profile
    const compareCloseBeforeFullCard = compareCloseCalls;
    fireEvent.click(screen.getByRole('button', { name: 'Open Full Card' }));
    assert.ok(compareCloseCalls > compareCloseBeforeFullCard);
    assert.deepEqual(openedProfileUids, [8801]);

    // Transition from compare -> profile while drawer remains active underneath
    rerender(
      <>
        <FeedbackToastHost />
        <AppOverlays
          {...sharedProps}
          compareReplacement={null}
          selectedShortlistTarget={candidateTarget}
        />
      </>,
    );
    await waitFor(() => {
      assert.ok(
        screen.getByRole('dialog', { name: 'Shortlist player profile for Lukas Bergstrom' }),
      );
      assert.equal(getModalStackDepth(), 2);
    });
    const transitionedProfileDialog = screen.getByRole('dialog', {
      name: 'Shortlist player profile for Lukas Bergstrom',
    });
    assert.ok(transitionedProfileDialog.className.includes('z-[65]'));
    assert.ok(screen.getByTestId('find-similar-drawer'));

    // 4. Standalone ScoutTargetDetailModal without drawer keeps default z-50
    rerender(
      <>
        <FeedbackToastHost />
        <AppOverlays
          {...sharedProps}
          findSimilarPlayer={null}
          compareReplacement={null}
          selectedShortlistTarget={candidateTarget}
        />
      </>,
    );
    await waitFor(() => {
      assert.ok(
        screen.getByRole('dialog', { name: 'Shortlist player profile for Lukas Bergstrom' }),
      );
    });
    const standaloneProfileDialog = screen.getByRole('dialog', {
      name: 'Shortlist player profile for Lukas Bergstrom',
    });
    assert.ok(standaloneProfileDialog.className.includes('z-50'));
    assert.equal(standaloneProfileDialog.className.includes('z-[65]'), false);

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('runs shortlist audit for recruitment overlays, skips it for non-recruitment overlays, and honors explicit overrides', async () => {
    const { CurrencyProvider } = await import('../../context/CurrencyContext');
    const { WorkspaceSessionProvider } = await import('../../context/WorkspaceSessionContext');
    const { createMemoryStorage } = await import('../../utils/browserStorage');
    const demoStorage = createMemoryStorage();
    const target = {
      uid: 9901,
      name: 'Mateo Silva',
      age: 22,
      nationality: 'Belgium',
      primaryPosition: 'ST',
      currentClub: 'KRC Genk',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      demandedWageEur: 4500,
      attributes: {
        pace: 15,
        acceleration: 15,
        finishing: 14,
        offTheBall: 14,
        composure: 13,
        decisions: 13,
        stamina: 14,
        workRate: 14,
        jumpingReach: 12,
        heading: 12,
        firstTouch: 13,
        dribbling: 13,
        passing: 12,
        technique: 13,
      },
    };

    const baseProps = makeBaseOverlayProps({
      similarCandidates: [target],
    });

    // 1. Non-recruitment overlay (CommandPaletteModal) must not trigger shortlist audit
    const { rerender } = render(
      <WorkspaceSessionProvider
        isDemoMode
        clubKey="club:kvv-zelzate"
        sessionResetNonce={0}
        storage={demoStorage}
      >
        <CurrencyProvider currencySymbol="€">
          <AppOverlays {...baseProps} showCommandPalette />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('dialog', { name: 'Quick-Jump Command Palette' }));
    });
    assert.equal(
      screen.queryByRole('dialog', { name: 'Shortlist player profile for Mateo Silva' }),
      null,
    );

    // 2. Recruitment overlay without overrides computes shortlist audit inside AppOverlays
    rerender(
      <WorkspaceSessionProvider
        isDemoMode
        clubKey="club:kvv-zelzate"
        sessionResetNonce={0}
        storage={demoStorage}
      >
        <CurrencyProvider currencySymbol="€">
          <AppOverlays
            {...baseProps}
            showCommandPalette={false}
            selectedShortlistTarget={target}
            onCloseShortlistTarget={() => {}}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await waitFor(
      () => {
        assert.ok(screen.getByRole('dialog', { name: 'Shortlist player profile for Mateo Silva' }));
        assert.ok(screen.getByText(/Verdict|Shortlist Fit|Transfer Verdict|Scout/i));
      },
      { timeout: 4000 },
    );

    // 3. Explicit shortlistAdviceByUid override is honored directly without overwriting
    const [{ evaluateInGameShortlist }, { buildSquadTransferAudit }] = await Promise.all([
      import('../../utils/shortlistAdviceEngine'),
      import('../../utils/transferAudit'),
    ]);
    const audit = buildSquadTransferAudit(baseProps.players, baseProps.saveDate, undefined, null);
    const baselineAudit = evaluateInGameShortlist({
      shortlistTargets: [target],
      squadPlayers: baseProps.players,
      audit,
    });
    const baselineAdvice = baselineAudit.items[0];
    assert.ok(baselineAdvice, 'Expected baseline advice item for override test');
    const explicitAdvice = {
      ...baselineAdvice,
      howFitsNow: 'Explicit override rationale for unit verification',
    };
    const overrideMap = new Map([[target.uid, explicitAdvice]]);

    rerender(
      <WorkspaceSessionProvider
        isDemoMode
        clubKey="club:kvv-zelzate"
        sessionResetNonce={0}
        storage={demoStorage}
      >
        <CurrencyProvider currencySymbol="€">
          <AppOverlays
            {...baseProps}
            showCommandPalette={false}
            selectedShortlistTarget={target}
            shortlistAdviceByUid={overrideMap}
            onCloseShortlistTarget={() => {}}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/Explicit override rationale for unit verification/));
    });

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('injectLazyModuleFault verifies OverlayBoundary fallback, Close Overlay dismiss, and Reload View recovery for all 14 lazy overlays', async () => {
    const originalConsoleError = console.error;
    console.error = () => {};

    const samplePlayer = makeComponentPlayer({ id: 'p-overlay-1', name: 'Jules Van Damme' });
    const sampleStaff = makeComponentStaff({ id: 's-overlay-1', name: 'Pieter De Smet' });
    const sampleTarget = {
      uid: 91001,
      name: 'Lucas Vermeeren',
      age: 20,
      club: 'Antwerp',
      nationality: 'Belgium',
      position: 'CM',
      primaryPosition: 'CM',
      positions: ['CM', 'DM'],
      isFreeAgent: false,
      askingPriceRaw: '€4.5M',
      askingPriceNum: 4_500_000,
      wageRaw: '€12K/wk',
      wageNum: 12_000,
      demandedWageEur: 12_000,
      contractExpiry: '2029-06-30',
      contractExpiryMonths: 27,
      attributes: samplePlayer.attributes,
      source: 'shortlist' as const,
    };

    interface OverlayFaultCase {
      key: string;
      scopeLabel: string;
      buildProps: (onCloseSpy: () => void) => Partial<AppOverlaysProps>;
    }

    const overlayCases: OverlayFaultCase[] = [
      {
        key: 'AppOverlays:BackupRestoreConfirmModal',
        scopeLabel: 'Backup Restore Confirmation',
        buildProps: (onClose) => ({
          pendingBackupRestore: makePendingBackupRestore(),
          onConfirmBackupRestore: () => {},
          onCancelBackupRestore: onClose,
        }),
      },
      {
        key: 'AppOverlays:ClearSavedDataModal',
        scopeLabel: 'Clear Saved Data Confirmation',
        buildProps: (onClose) => ({
          confirmResetPending: true,
          isDemoMode: false,
          onCancelResetMemory: onClose,
        }),
      },
      {
        key: 'AppOverlays:HubAccessModal',
        scopeLabel: 'Unlock Protected Hub',
        buildProps: (onClose) => ({
          showHubAccessModal: true,
          onSubmitHubAccessToken: () => {},
          onCancelHubAccessModal: onClose,
        }),
      },
      {
        key: 'AppOverlays:MobileMoreSheet',
        scopeLabel: 'Quick Switcher',
        buildProps: (onClose) => ({
          showMoreSheet: true,
          onSetMoreOpen: (open) => {
            if (!open) onClose();
          },
        }),
      },
      {
        key: 'AppOverlays:ShareReportModal',
        scopeLabel: 'Share & Export',
        buildProps: (onClose) => ({
          showShareModal: true,
          onSetShareOpen: (open) => {
            if (!open) onClose();
          },
        }),
      },
      {
        key: 'AppOverlays:PlayerDetailModal',
        scopeLabel: 'Player Profile',
        buildProps: (onClose) => ({
          selectedPlayer: samplePlayer,
          shortlistUpgrades: [],
          onSetSelectedPlayer: (player) => {
            if (player === null) onClose();
          },
        }),
      },
      {
        key: 'AppOverlays:StaffDetailModal',
        scopeLabel: 'Staff Profile',
        buildProps: (onClose) => ({
          selectedStaff: sampleStaff,
          onSetSelectedStaff: (staff) => {
            if (staff === null) onClose();
          },
        }),
      },
      {
        key: 'AppOverlays:KnowledgeBasePanel',
        scopeLabel: 'FM27 Knowledge Base',
        buildProps: (onClose) => ({
          showKnowledgeBase: true,
          onSetKnowledgeBaseOpen: (open) => {
            if (!open) onClose();
          },
        }),
      },
      {
        key: 'AppOverlays:CommandPaletteModal',
        scopeLabel: 'Command Palette',
        buildProps: (onClose) => ({
          showCommandPalette: true,
          onSetCommandPaletteOpen: (open) => {
            if (!open) onClose();
          },
        }),
      },
      {
        key: 'AppOverlays:Fm27BinaryCalibrationLab',
        scopeLabel: 'Binary Calibration Lab',
        buildProps: (onClose) => ({
          developerDiagnosticsEnabled: true,
          calibrationLabOpen: true,
          onSetCalibrationLabOpen: (open) => {
            if (!open) onClose();
          },
        }),
      },
      {
        key: 'AppOverlays:FindSimilarReplacementsDrawer',
        scopeLabel: 'Find Similar Replacements',
        buildProps: (onClose) => ({
          findSimilarPlayer: samplePlayer,
          similarCandidates: [sampleTarget],
          shortlistAdviceByUid: new Map(),
          onCloseFindSimilar: onClose,
          onOpenShortlistTarget: () => {},
        }),
      },
      {
        key: 'AppOverlays:ScoutTargetDetailModal',
        scopeLabel: 'Scouted Target Profile',
        buildProps: (onClose) => ({
          selectedShortlistTarget: sampleTarget,
          shortlistAdviceByUid: new Map(),
          onCloseShortlistTarget: onClose,
        }),
      },
      {
        key: 'AppOverlays:ReplacementCompareOverlay',
        scopeLabel: 'Compare Replacement',
        buildProps: (onClose) => ({
          compareReplacement: { target: sampleTarget, departingPlayer: samplePlayer },
          shortlistAdviceByUid: new Map(),
          onCloseCompareReplacement: onClose,
          onOpenShortlistTarget: () => {},
        }),
      },
      {
        key: 'AppOverlays:SaveLibraryDrawer',
        scopeLabel: 'Save Library',
        buildProps: (onClose) => ({
          showSaveLibrary: true,
          saveLibraryEntries: [],
          onSetSaveLibraryOpen: (open) => {
            if (!open) onClose();
          },
          onOpenSaveLibraryEntry: () => {},
          onDeleteSaveLibraryEntry: () => {},
          onImportNewSave: () => {},
        }),
      },
    ];

    assert.equal(overlayCases.length, 14);

    try {
      for (const overlayCase of overlayCases) {
        let closeCalls = 0;
        const onClose = () => {
          closeCalls += 1;
        };
        const props = makeBaseOverlayProps(overlayCase.buildProps(onClose));

        // 1. Reject chunk -> OverlayBoundary catches and Close Overlay invokes close callback
        const disposeDismissFault = injectLazyModuleFault({
          kind: 'component',
          key: overlayCase.key,
          error: new Error(`Simulated chunk failure for ${overlayCase.key}`),
          times: Infinity,
        });

        const firstRender = render(
          <CompareTrayProvider>
            <AppOverlays {...props} />
          </CompareTrayProvider>,
        );

        await waitFor(
          () => {
            assert.ok(
              screen.getByText(`${overlayCase.scopeLabel} could not load`),
              `Expected OverlayBoundary fallback for ${overlayCase.key}`,
            );
          },
          { timeout: 4000 },
        );

        fireEvent.click(screen.getByRole('button', { name: 'Close Overlay' }));
        assert.equal(closeCalls, 1, `Expected Close Overlay to dismiss ${overlayCase.key}`);
        disposeDismissFault();
        firstRender.unmount();

        // 2. Reject chunk -> clicking Reload View retries and mounts the real overlay cleanly
        const disposeRetryFault = injectLazyModuleFault({
          kind: 'component',
          key: overlayCase.key,
          error: new Error(`Simulated retry failure for ${overlayCase.key}`),
          times: Infinity,
        });

        const secondRender = render(
          <CompareTrayProvider>
            <AppOverlays {...props} />
          </CompareTrayProvider>,
        );

        await waitFor(
          () => {
            assert.ok(
              screen.getByText(`${overlayCase.scopeLabel} could not load`),
              `Expected retry fallback for ${overlayCase.key}`,
            );
          },
          { timeout: 4000 },
        );

        disposeRetryFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(
          () => {
            assert.equal(
              screen.queryByText(`${overlayCase.scopeLabel} could not load`) === null,
              true,
              `Expected ${overlayCase.key} error fallback to clear after Reload View`,
            );
            assert.ok(
              screen.getByRole('dialog'),
              `Expected recovered dialog to mount for ${overlayCase.key}`,
            );
          },
          { timeout: 4000 },
        );

        await act(async () => {
          await harness.flushMicrotasks(10);
        });
        secondRender.unmount();
      }
    } finally {
      resetLazyModuleFaults();
      console.error = originalConsoleError;
    }
  });
});
