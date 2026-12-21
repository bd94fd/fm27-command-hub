/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reactive reader for the opt-in Developer Diagnostics preference so leaf
 * components (MetricInfoPopover, MetaRatingBadge, etc.) update live when
 * diagnostics mode is toggled without prop-drilling.
 */

import { useSyncExternalStore } from 'react';
import {
  isDeveloperDiagnosticsEnabled,
  subscribeDeveloperDiagnosticsPreference,
} from '../utils/developerDiagnostics';

const getSnapshot = (): boolean => isDeveloperDiagnosticsEnabled();
const getServerSnapshot = (): boolean => false;

export function useDeveloperDiagnostics(): boolean {
  return useSyncExternalStore(
    subscribeDeveloperDiagnosticsPreference,
    getSnapshot,
    getServerSnapshot,
  );
}
