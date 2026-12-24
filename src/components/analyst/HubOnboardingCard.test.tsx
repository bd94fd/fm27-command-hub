/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React, { createRef } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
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

  test('shows server-unavailable warning when online and serverDecodeAvailable is false', () => {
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

    const warning = screen.getByRole('status');
    assert.ok(warning.textContent?.includes("Server decoder isn't available right now"));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to On this device' }));
    assert.deepEqual(decodeTargets, ['local']);
  });
});
