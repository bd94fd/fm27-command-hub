/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveWorkspaceAlertBannerConfig,
  type FailedFmImportState,
  type FailedNonFmImportState,
  type WorkspaceAlert,
} from './workspaceAlerts.ts';

function makeFile(name: string): File {
  return new File(['synthetic'], name, { type: 'application/octet-stream' });
}

test('R807: resolveWorkspaceAlertBannerConfig returns null when alert is null', () => {
  assert.equal(
    resolveWorkspaceAlertBannerConfig(null, {
      isDeviceOnline: true,
      canRetryFailedDispatch: true,
      hasWarningAttachedFmExport: true,
    }),
    null,
  );
});

test('R807: composer_notice omits primaryAction, secondaryAction, and technicalDetail even if retry or warning flags are set', () => {
  const alert: WorkspaceAlert = {
    kind: 'composer_notice',
    message: 'Could not copy to clipboard in this browser.',
  };

  const config = resolveWorkspaceAlertBannerConfig(alert, {
    isDeviceOnline: false,
    canRetryFailedDispatch: true,
    hasWarningAttachedFmExport: true,
  });

  assert.deepEqual(config, {
    message: 'Could not copy to clipboard in this browser.',
  });
});

test('R807: analyst_dispatch attaches Retry only when canRetryFailedDispatch is true', () => {
  const alert: WorkspaceAlert = {
    kind: 'analyst_dispatch',
    message: 'Analyst request timed out.',
  };

  const retryable = resolveWorkspaceAlertBannerConfig(alert, {
    isDeviceOnline: true,
    canRetryFailedDispatch: true,
    hasWarningAttachedFmExport: true,
  });
  assert.deepEqual(retryable, {
    message: 'Analyst request timed out.',
    primaryAction: { kind: 'retry_analyst_dispatch', label: 'Retry' },
  });

  const nonRetryable = resolveWorkspaceAlertBannerConfig(alert, {
    isDeviceOnline: true,
    canRetryFailedDispatch: false,
  });
  assert.deepEqual(nonRetryable, {
    message: 'Analyst request timed out.',
  });
});

test('R807: non_fm_import resolves same-file retry, file picker, and export guide actions', () => {
  const file = makeFile('squad.csv');
  const retryableFailure: FailedNonFmImportState = {
    kind: 'shortlist_quota',
    file,
    exportDestination: 'recruitment_shortlist',
    showExportGuide: false,
    canRetrySameFile: true,
  };

  const retryConfig = resolveWorkspaceAlertBannerConfig(
    { kind: 'non_fm_import', message: 'Storage full', failure: retryableFailure },
    { isDeviceOnline: true, canRetryFailedDispatch: false },
  );
  assert.deepEqual(retryConfig, {
    message: 'Storage full',
    primaryAction: {
      kind: 'retry_non_fm_import',
      label: 'Retry import',
      file,
      exportDestination: 'recruitment_shortlist',
    },
    secondaryAction: {
      kind: 'choose_another_file',
      label: 'Choose another file',
    },
  });

  const formatFailure: FailedNonFmImportState = {
    kind: 'squad_view_format',
    file,
    showExportGuide: true,
    canRetrySameFile: false,
  };
  const guideConfig = resolveWorkspaceAlertBannerConfig(
    { kind: 'non_fm_import', message: 'Missing columns', failure: formatFailure },
    { isDeviceOnline: true, canRetryFailedDispatch: false },
  );
  assert.deepEqual(guideConfig, {
    message: 'Missing columns',
    primaryAction: { kind: 'choose_another_file', label: 'Choose another file' },
    secondaryAction: { kind: 'view_export_guide', label: 'View export guide' },
  });

  const unsupportedFailure: FailedNonFmImportState = {
    kind: 'unsupported_file',
    file: makeFile('notes.pdf'),
    showExportGuide: false,
    canRetrySameFile: false,
  };
  const plainConfig = resolveWorkspaceAlertBannerConfig(
    { kind: 'non_fm_import', message: 'Unsupported file', failure: unsupportedFailure },
    { isDeviceOnline: true, canRetryFailedDispatch: false, hasWarningAttachedFmExport: false },
  );
  assert.deepEqual(plainConfig, {
    message: 'Unsupported file',
    primaryAction: { kind: 'choose_another_file', label: 'Choose another file' },
  });
});

test('R807: fm_import promotes Decode on this device to primary CTA when offline server_unreachable with local fallback', () => {
  const file = makeFile('club.fm');
  const offlineFailure: FailedFmImportState = {
    file,
    decodeTarget: 'server',
    errorCode: 'server_unreachable',
    message: "You're offline, so the server decoder can't be reached.",
    fallbackModes: ['local'],
  };

  const offlineConfig = resolveWorkspaceAlertBannerConfig(
    { kind: 'fm_import', message: offlineFailure.message, failure: offlineFailure },
    { isDeviceOnline: false, canRetryFailedDispatch: false },
  );
  assert.deepEqual(offlineConfig, {
    message: offlineFailure.message,
    technicalDetail: undefined,
    primaryAction: {
      kind: 'decode_on_device',
      label: 'Decode on this device',
      file,
    },
  });

  // With fast_sync also available offline, Try Fast Sync stays secondary and Decode on this device is not duplicated
  const offlineWithFastSync = resolveWorkspaceAlertBannerConfig(
    {
      kind: 'fm_import',
      message: offlineFailure.message,
      failure: { ...offlineFailure, fallbackModes: ['local', 'fast_sync'] },
    },
    { isDeviceOnline: false, canRetryFailedDispatch: false },
  );
  assert.deepEqual(offlineWithFastSync, {
    message: offlineFailure.message,
    technicalDetail: undefined,
    primaryAction: {
      kind: 'decode_on_device',
      label: 'Decode on this device',
      file,
    },
    secondaryAction: {
      kind: 'try_fast_sync',
      label: 'Try Fast Sync',
      file,
    },
  });

  // Online server_unreachable keeps Retry import as primary and Decode on this device as secondary
  const onlineConfig = resolveWorkspaceAlertBannerConfig(
    { kind: 'fm_import', message: offlineFailure.message, failure: offlineFailure },
    { isDeviceOnline: true, canRetryFailedDispatch: false },
  );
  assert.deepEqual(onlineConfig, {
    message: offlineFailure.message,
    technicalDetail: undefined,
    primaryAction: {
      kind: 'retry_fm_import',
      label: 'Retry import',
      file,
    },
    secondaryAction: {
      kind: 'decode_on_device',
      label: 'Decode on this device',
      file,
    },
  });
});

test('R807: fm_import handles format errors, fast_sync fallback, and no-fallback errors', () => {
  const file = makeFile('bad.fm');
  const formatError: FailedFmImportState = {
    file,
    decodeTarget: 'local',
    errorCode: 'not_fm_save',
    message: 'Not a valid FM save.',
    technicalDetail: 'NotAFmSaveError',
    fallbackModes: [],
  };
  assert.deepEqual(
    resolveWorkspaceAlertBannerConfig(
      {
        kind: 'fm_import',
        message: formatError.message,
        technicalDetail: formatError.technicalDetail,
        failure: formatError,
      },
      { isDeviceOnline: true, canRetryFailedDispatch: false },
    ),
    {
      message: 'Not a valid FM save.',
      technicalDetail: 'NotAFmSaveError',
      primaryAction: { kind: 'choose_another_file', label: 'Choose another file' },
    },
  );

  const oomError: FailedFmImportState = {
    file,
    decodeTarget: 'local',
    errorCode: 'out_of_memory',
    message: 'Device ran out of memory.',
    fallbackModes: ['fast_sync'],
  };
  assert.deepEqual(
    resolveWorkspaceAlertBannerConfig(
      { kind: 'fm_import', message: oomError.message, failure: oomError },
      { isDeviceOnline: true, canRetryFailedDispatch: false },
    ),
    {
      message: 'Device ran out of memory.',
      technicalDetail: undefined,
      primaryAction: { kind: 'retry_fm_import', label: 'Retry import', file },
      secondaryAction: { kind: 'try_fast_sync', label: 'Try Fast Sync', file },
    },
  );

  const plainError: FailedFmImportState = {
    file,
    decodeTarget: 'local',
    errorCode: 'unknown_error',
    message: 'Could not read save.',
    fallbackModes: [],
  };
  assert.deepEqual(
    resolveWorkspaceAlertBannerConfig(
      { kind: 'fm_import', message: plainError.message, failure: plainError },
      { isDeviceOnline: true, canRetryFailedDispatch: false },
    ),
    {
      message: 'Could not read save.',
      technicalDetail: undefined,
      primaryAction: { kind: 'retry_fm_import', label: 'Retry import', file },
    },
  );
});
