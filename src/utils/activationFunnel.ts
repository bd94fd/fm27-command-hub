/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Centralized, memory-only activation funnel tracking helpers.
 * Owns session-level deduplication for `onboarding_viewed` and allow-listed
 * enum validation for `import_started`. Never writes to cookies or
 * localStorage, checks `isUsageSignalsEnabled()` on every call, and resets
 * immediately when usage signals are toggled off.
 */

import { captureEvent } from './telemetry';
import { isUsageSignalsEnabled, subscribeUsageSignalsPreference } from './usageSignals';

export type ImportEntryPoint =
  | 'file_ingest'
  | 'onboarding'
  | 'quick_sync'
  | 'finances_empty_state'
  | 'league_empty_state'
  | 'journey_empty_state'
  | 'chat_upload'
  | 'drag_drop'
  | 'paste'
  | 'pwa_launch';

export type SupportedImportFileKind = 'fm_save' | 'squad_view';

export type OnboardingSurface =
  | 'hub_onboarding_card'
  | 'mobile_club_home'
  | 'mobile_onboarding_banner'
  | 'mobile_onboarding_guide'
  | 'non_hub_empty_state';

export type ViewportClass = 'mobile' | 'desktop';

export type OnboardingDecodeTarget = 'local' | 'server';

export type ShareConversionMode = 'club' | 'tactics' | 'shortlist';
export type ShareConversionAction = 'open_hub' | 'try_sample_club';

const ALLOWED_SHARE_CONVERSION_MODES: ReadonlySet<ShareConversionMode> = new Set([
  'club',
  'tactics',
  'shortlist',
]);

const ALLOWED_SHARE_CONVERSION_ACTIONS: ReadonlySet<ShareConversionAction> = new Set([
  'open_hub',
  'try_sample_club',
]);

const ALLOWED_IMPORT_ENTRY_POINTS: ReadonlySet<ImportEntryPoint> = new Set([
  'file_ingest',
  'onboarding',
  'quick_sync',
  'finances_empty_state',
  'league_empty_state',
  'journey_empty_state',
  'chat_upload',
  'drag_drop',
  'paste',
  'pwa_launch',
]);

const ALLOWED_ONBOARDING_SURFACES: ReadonlySet<OnboardingSurface> = new Set([
  'hub_onboarding_card',
  'mobile_club_home',
  'mobile_onboarding_banner',
  'mobile_onboarding_guide',
  'non_hub_empty_state',
]);

let onboardingViewedInSession = false;
let unsubscribePreferenceListener: (() => void) | null = null;

function ensurePreferenceSubscription(): void {
  if (unsubscribePreferenceListener) return;
  unsubscribePreferenceListener = subscribeUsageSignalsPreference(() => {
    if (!isUsageSignalsEnabled()) {
      onboardingViewedInSession = false;
    }
  });
}

export function resolveImportEntryPoint(value?: unknown): ImportEntryPoint {
  return typeof value === 'string' && ALLOWED_IMPORT_ENTRY_POINTS.has(value as ImportEntryPoint)
    ? (value as ImportEntryPoint)
    : 'file_ingest';
}

export interface TrackImportStartedOptions {
  fileKind: unknown;
  entryPoint?: unknown;
  isRetry?: boolean;
}

/**
 * Emits `import_started` for supported import file kinds (`fm_save` and
 * `squad_view`) with allow-listed `entry_point`, `file_kind`, and `is_retry`
 * properties only. Excludes `image` and `unsupported` files.
 */
export function trackImportStarted(options: TrackImportStartedOptions): boolean {
  if (!isUsageSignalsEnabled()) return false;
  if (options.fileKind !== 'fm_save' && options.fileKind !== 'squad_view') return false;
  captureEvent('import_started', {
    entry_point: resolveImportEntryPoint(options.entryPoint),
    file_kind: options.fileKind,
    is_retry: Boolean(options.isRetry),
  });
  return true;
}

export interface TrackOnboardingViewedOptions {
  surface: OnboardingSurface;
  viewportClass: ViewportClass;
  decodeTarget?: OnboardingDecodeTarget;
}

/**
 * Emits `onboarding_viewed` at most once per memory session from a visible
 * empty-state onboarding surface, tagged with allow-listed `surface` and
 * `viewport_class` enums (and optional `decode_target` enum).
 */
export function trackOnboardingViewed(options: TrackOnboardingViewedOptions): boolean {
  if (!isUsageSignalsEnabled()) {
    onboardingViewedInSession = false;
    return false;
  }
  ensurePreferenceSubscription();
  if (onboardingViewedInSession) return false;
  if (!ALLOWED_ONBOARDING_SURFACES.has(options.surface)) return false;
  if (options.viewportClass !== 'mobile' && options.viewportClass !== 'desktop') return false;

  onboardingViewedInSession = true;
  captureEvent('onboarding_viewed', {
    surface: options.surface,
    viewport_class: options.viewportClass,
    ...(options.decodeTarget === 'local' || options.decodeTarget === 'server'
      ? { decode_target: options.decodeTarget }
      : {}),
  });
  return true;
}

export interface TrackShareLinkConvertedOptions {
  mode: unknown;
  action: unknown;
}

/**
 * Emits `share_link_converted` with strictly allow-listed `mode` and `action`
 * enums after leaving read-only share mode. Checks `isUsageSignalsEnabled()` on
 * every call and never emits free text, club names, or share tokens.
 */
export function trackShareLinkConverted(options: TrackShareLinkConvertedOptions): boolean {
  if (!isUsageSignalsEnabled()) return false;
  if (
    typeof options.mode !== 'string' ||
    !ALLOWED_SHARE_CONVERSION_MODES.has(options.mode as ShareConversionMode)
  ) {
    return false;
  }
  if (
    typeof options.action !== 'string' ||
    !ALLOWED_SHARE_CONVERSION_ACTIONS.has(options.action as ShareConversionAction)
  ) {
    return false;
  }
  captureEvent('share_link_converted', {
    mode: options.mode as ShareConversionMode,
    action: options.action as ShareConversionAction,
  });
  return true;
}

export function hasTrackedOnboardingViewedInSession(): boolean {
  return onboardingViewedInSession;
}

export function resetActivationFunnelStateForTests(): void {
  onboardingViewedInSession = false;
  unsubscribePreferenceListener?.();
  unsubscribePreferenceListener = null;
}
