/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React, { createRef, useState } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
import { HubOnboardingCard } from './HubOnboardingCard';

describe('HubOnboardingCard interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('invokes import, sample club, file selection, decode target, and Fast Sync callbacks', () => {
    let importClicks = 0;
    let sampleClicks = 0;
    let fileChangeEvents = 0;
    const decodeTargets: Array<'local' | 'server'> = [];
    const fastSyncChanges: boolean[] = [];

    render(
      <HubOnboardingCard
        mobileHubView="chat"
        welcomeFileInputRef={createRef<HTMLInputElement>()}
        onWelcomeImportClick={() => {
          importClicks += 1;
        }}
        onFilesSelected={() => {
          fileChangeEvents += 1;
        }}
        decodeTarget="local"
        onChangeDecodeTarget={(target) => {
          decodeTargets.push(target);
        }}
        localDecodeLabel="On this device"
        isDeviceOnline
        serverDecodeAvailable
        fastSync={false}
        onToggleFastSync={(enabled) => {
          fastSyncChanges.push(enabled);
        }}
        onTrySampleClub={() => {
          sampleClicks += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Import .fm Save or Squad View' }));
    assert.equal(importClicks, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(sampleClicks, 1);

    const fileInput = screen.getByLabelText('Import .fm save file or squad view export');
    const csvFile = new harness.window.File(['Name,Age\nSam Peeters,22'], 'squad.csv', {
      type: 'text/csv',
    });
    fireEvent.change(fileInput, { target: { files: [csvFile] } });
    assert.equal(fileChangeEvents, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Server decoder' }));
    assert.deepEqual(decodeTargets, ['server']);
    assert.ok(screen.getByText('On this device (no upload) · Standard sync'));

    const fastSyncToggle = screen.getByLabelText(/Fast Sync/i);
    fireEvent.click(fastSyncToggle);
    assert.deepEqual(fastSyncChanges, [true]);
  });

  test('R640: HubOnboardingCard summary and helper copy distinguish server upload from on-device decode', () => {
    render(
      <HubOnboardingCard
        mobileHubView="chat"
        welcomeFileInputRef={createRef<HTMLInputElement>()}
        onWelcomeImportClick={() => {}}
        onFilesSelected={() => {}}
        decodeTarget="server"
        onChangeDecodeTarget={() => {}}
        localDecodeLabel="On this device"
        isDeviceOnline
        serverDecodeAvailable
        fastSync={false}
        onToggleFastSync={() => {}}
      />,
    );

    assert.ok(screen.getByText('Server decoder (uploads save) · Standard sync'));
    assert.ok(
      screen.getByText(/The file is uploaded, decoded on the server and deleted afterwards/i),
    );
  });

  test('shows offline decode warning and one-click switch when offline with server decoder selected', () => {
    const decodeTargets: Array<'local' | 'server'> = [];

    render(
      <HubOnboardingCard
        mobileHubView="chat"
        welcomeFileInputRef={createRef<HTMLInputElement>()}
        onWelcomeImportClick={() => {}}
        onFilesSelected={() => {}}
        decodeTarget="server"
        onChangeDecodeTarget={(target) => {
          decodeTargets.push(target);
        }}
        localDecodeLabel="On this phone"
        isDeviceOnline={false}
        serverDecodeAvailable={null}
        fastSync={false}
        onToggleFastSync={() => {}}
      />,
    );

    const warning = screen.getByRole('status');
    assert.ok(warning.textContent?.includes("You're offline"));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to On this phone' }));
    assert.deepEqual(decodeTargets, ['local']);
  });

  test('shows server-unavailable warning and auto-expands options on initial and async serverDecodeAvailable=false renders', () => {
    const decodeTargets: Array<'local' | 'server'> = [];

    const initialRender = render(
      <HubOnboardingCard
        mobileHubView="chat"
        welcomeFileInputRef={createRef<HTMLInputElement>()}
        onWelcomeImportClick={() => {}}
        onFilesSelected={() => {}}
        decodeTarget="server"
        onChangeDecodeTarget={(target) => {
          decodeTargets.push(target);
        }}
        localDecodeLabel="On this device"
        isDeviceOnline
        serverDecodeAvailable={false}
        fastSync
        onToggleFastSync={() => {}}
        onTrySampleClub={() => {}}
        isLoadingSampleClub
      />,
    );

    const loadingSampleBtn = screen.getByRole('button', { name: 'Loading Sample Club…' });
    assert.equal(loadingSampleBtn.hasAttribute('disabled'), true);
    assert.equal(loadingSampleBtn.getAttribute('aria-busy'), 'true');

    const initialOptionsDetails = screen
      .getByText('Import & privacy options')
      .closest('details') as HTMLDetailsElement | null;
    assert.ok(initialOptionsDetails);
    assert.equal(initialOptionsDetails.open, true);

    const warning = screen.getByRole('status');
    assert.ok(warning.textContent?.includes("Server decoder isn't available right now"));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to On this device' }));
    assert.deepEqual(decodeTargets, ['local']);
    initialRender.unmount();

    // Async probe resolving from null -> false while online with server target selected
    const asyncRender = render(
      <HubOnboardingCard
        mobileHubView="chat"
        welcomeFileInputRef={createRef<HTMLInputElement>()}
        onWelcomeImportClick={() => {}}
        onFilesSelected={() => {}}
        decodeTarget="server"
        onChangeDecodeTarget={() => {}}
        localDecodeLabel="On this device"
        isDeviceOnline
        serverDecodeAvailable={null}
        fastSync={false}
        onToggleFastSync={() => {}}
      />,
    );

    const asyncOptionsDetails = screen
      .getByText('Import & privacy options')
      .closest('details') as HTMLDetailsElement | null;
    assert.ok(asyncOptionsDetails);
    assert.equal(asyncOptionsDetails.open, false);

    asyncRender.rerender(
      <HubOnboardingCard
        mobileHubView="chat"
        welcomeFileInputRef={createRef<HTMLInputElement>()}
        onWelcomeImportClick={() => {}}
        onFilesSelected={() => {}}
        decodeTarget="server"
        onChangeDecodeTarget={() => {}}
        localDecodeLabel="On this device"
        isDeviceOnline
        serverDecodeAvailable={false}
        fastSync={false}
        onToggleFastSync={() => {}}
      />,
    );

    assert.equal(asyncOptionsDetails.open, true);
    assert.ok(
      screen.getByRole('status').textContent?.includes("Server decoder isn't available right now"),
    );
    asyncRender.unmount();
  });

  test('emits onboarding_help_interacted for all 7 controls and ignores automatic offline expansion and no-op decode clicks', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests, setUsageSignalsEnabled } =
      await import('../../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);

    try {
      await initTelemetry(
        { posthogKey: 'phc_onboarding_help_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const { container, rerender } = render(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={createRef<HTMLInputElement>()}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="local"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this device"
          isDeviceOnline
          serverDecodeAvailable
          fastSync={false}
          onToggleFastSync={() => {}}
          onboardingSurface="hub_onboarding_card"
          viewportClass="desktop"
        />,
      );

      const helpEvents = () => captured.filter((c) => c.event === 'onboarding_help_interacted');

      // 1. Open "Where is my save file?" guide
      const allDetails = Array.from(container.querySelectorAll('details'));
      const saveLocationDetails = allDetails[0];
      assert.ok(saveLocationDetails);
      saveLocationDetails.open = true;

      // 2. Open "How to export a squad view" guide
      const squadGuideDetails = container.querySelector(
        '#squad-view-export-guide',
      ) as HTMLDetailsElement;
      assert.ok(squadGuideDetails);
      squadGuideDetails.open = true;

      // 3. Click Download Starter CSV Template
      const starterLink = screen.getByRole('link', { name: /Download Starter CSV Template/i });
      starterLink.addEventListener('click', (e) => e.preventDefault());
      fireEvent.click(starterLink);

      // 4. Manually open Import & privacy options
      const optionsDetails = allDetails[2];
      assert.ok(optionsDetails);
      act(() => {
        optionsDetails.open = true;
      });

      // 5a. Clicking already-active decode target ('local') emits NO decode_target_changed
      fireEvent.click(screen.getByRole('button', { name: 'On this device' }));

      // 5b. Clicking inactive decode target ('server') emits decode_target_changed
      fireEvent.click(screen.getByRole('button', { name: 'Server decoder' }));

      // 6. Toggle Fast Sync
      fireEvent.click(screen.getByLabelText(/Fast Sync/i));

      // 7a. Re-render as online + server unavailable: automatic options expansion must NOT emit import_options_opened
      act(() => {
        optionsDetails.open = false;
      });
      rerender(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={createRef<HTMLInputElement>()}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="server"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this device"
          isDeviceOnline
          serverDecodeAvailable={false}
          fastSync={false}
          onToggleFastSync={() => {}}
          onboardingSurface="hub_onboarding_card"
          viewportClass="desktop"
        />,
      );
      assert.equal(optionsDetails.open, true);

      // 7b. Recover to healthy online, close options, then re-render as offline + server: automatic options expansion must NOT emit import_options_opened
      rerender(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={createRef<HTMLInputElement>()}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="server"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this device"
          isDeviceOnline
          serverDecodeAvailable
          fastSync={false}
          onToggleFastSync={() => {}}
          onboardingSurface="hub_onboarding_card"
          viewportClass="desktop"
        />,
      );
      act(() => {
        optionsDetails.open = false;
      });
      rerender(
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={createRef<HTMLInputElement>()}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget="server"
          onChangeDecodeTarget={() => {}}
          localDecodeLabel="On this device"
          isDeviceOnline={false}
          serverDecodeAvailable={null}
          fastSync={false}
          onToggleFastSync={() => {}}
          onboardingSurface="hub_onboarding_card"
          viewportClass="desktop"
        />,
      );
      assert.equal(optionsDetails.open, true);

      // Click server-warning fallback CTA
      fireEvent.click(screen.getByRole('button', { name: 'Switch to On this device' }));

      assert.deepEqual(
        helpEvents().map((e) => ({
          action: e.properties?.action,
          surface: e.properties?.surface,
          viewport_class: e.properties?.viewport_class,
          decode_target: e.properties?.decode_target,
          enabled: e.properties?.enabled,
        })),
        [
          {
            action: 'save_location_guide',
            surface: 'hub_onboarding_card',
            viewport_class: 'desktop',
            decode_target: undefined,
            enabled: undefined,
          },
          {
            action: 'squad_view_guide',
            surface: 'hub_onboarding_card',
            viewport_class: 'desktop',
            decode_target: undefined,
            enabled: undefined,
          },
          {
            action: 'starter_csv_download',
            surface: 'hub_onboarding_card',
            viewport_class: 'desktop',
            decode_target: undefined,
            enabled: undefined,
          },
          {
            action: 'import_options_opened',
            surface: 'hub_onboarding_card',
            viewport_class: 'desktop',
            decode_target: 'local',
            enabled: undefined,
          },
          {
            action: 'decode_target_changed',
            surface: 'hub_onboarding_card',
            viewport_class: 'desktop',
            decode_target: 'server',
            enabled: undefined,
          },
          {
            action: 'fast_sync_toggled',
            surface: 'hub_onboarding_card',
            viewport_class: 'desktop',
            decode_target: undefined,
            enabled: true,
          },
          {
            action: 'server_warning_fallback',
            surface: 'hub_onboarding_card',
            viewport_class: 'desktop',
            decode_target: 'local',
            enabled: undefined,
          },
        ],
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('WCAG 2.2 SC 2.4.3: Switch to on-device decoding hands focus to local decode button when warning banner unmounts', () => {
    const StatefulOnboarding: React.FC<{
      isDeviceOnline: boolean;
      serverDecodeAvailable: boolean | null;
    }> = ({ isDeviceOnline, serverDecodeAvailable }) => {
      const [decodeTarget, setDecodeTarget] = useState<'local' | 'server'>('server');
      return (
        <HubOnboardingCard
          mobileHubView="chat"
          welcomeFileInputRef={createRef<HTMLInputElement>()}
          onWelcomeImportClick={() => {}}
          onFilesSelected={() => {}}
          decodeTarget={decodeTarget}
          onChangeDecodeTarget={setDecodeTarget}
          localDecodeLabel="On this device"
          isDeviceOnline={isDeviceOnline}
          serverDecodeAvailable={serverDecodeAvailable}
          fastSync={false}
          onToggleFastSync={() => {}}
        />
      );
    };

    // 1. Offline warning banner
    const offlineRender = render(
      <StatefulOnboarding isDeviceOnline={false} serverDecodeAvailable={null} />,
    );
    const localBtnOffline = screen.getByRole('button', { name: 'On this device' });
    const switchBtnOffline = screen.getByRole('button', { name: 'Switch to On this device' });

    activateAndAssertFocusPreserved(switchBtnOffline, {
      label: 'Switch to On this device (offline warning)',
      expectTarget: (active) =>
        active === localBtnOffline && active.getAttribute('aria-pressed') === 'true',
      expectedDescription: 'local decode mode button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Switch to On this device' }), null);
    offlineRender.unmount();

    // 2. Server unavailable warning banner (auto-expanded without manual open)
    const unavailableRender = render(
      <StatefulOnboarding isDeviceOnline serverDecodeAvailable={false} />,
    );
    const optionsSummary = screen.getByText('Import & privacy options').closest('summary');
    assert.ok(optionsSummary);
    const optionsDetails = optionsSummary.closest('details') as HTMLDetailsElement;
    assert.equal(optionsDetails.open, true);
    const localBtnUnavailable = screen.getByRole('button', { name: 'On this device' });
    const switchBtnUnavailable = screen.getByRole('button', { name: 'Switch to On this device' });

    activateAndAssertFocusPreserved(switchBtnUnavailable, {
      label: 'Switch to On this device (server unavailable warning)',
      expectTarget: (active) =>
        active === localBtnUnavailable && active.getAttribute('aria-pressed') === 'true',
      expectedDescription: 'local decode mode button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Switch to On this device' }), null);
    unavailableRender.unmount();
  });
});
