/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Plain-language save validation and composer sync status copy shared by
 * `playerCopyCatalog.ts` and `analystPayload.ts` without pulling UI chunks
 * into the analyst context bundle.
 */
export const SAVE_VALIDATION_COPY = {
  warningTitle: 'Incomplete Save Data — Re-import Advised',
  summaryHeading: 'Save Data Check',
  allLoadedSummary: 'All club details loaded',
  missingDetailsSummary: 'Some club details could not be read from your save',
} as const;

export const COMPOSER_SYNC_STATUS_COPY = {
  syncingRemainingData: 'Syncing remaining save data…',
  checkingServer: 'Checking server decoder…',
  serverOffline: 'Server Decoder Offline',
  serverUnavailable: 'Server Decoder Unavailable',
  onDeviceSelected: 'On-device Sync Selected',
  serverReady: 'Server Upload Ready',
  fastSyncPrefix: 'Fast Sync Active',
  fullSyncReadyPrefix: 'Full Sync Ready',
} as const;

export function formatSaveValidationWarningMessage(missingLabels: readonly string[]): string {
  return `Some club details were missing from your save (${missingLabels.join(', ')}). Re-import your .fm file for complete Tactical Analyst advice.`;
}

export function formatComposerMissingDetailsStatus(missingCount: number): string {
  return `Save incomplete: ${missingCount} club ${missingCount === 1 ? 'detail' : 'details'} missing — re-import advised`;
}
