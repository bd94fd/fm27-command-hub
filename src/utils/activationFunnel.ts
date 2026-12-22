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

import { createLazySubscription } from './preferenceChannel';
import { ANALYTICS_EVENT_CATALOG, captureEvent, type AnalyticsPropertyRule } from './telemetry';
import { isUsageSignalsEnabled, subscribeUsageSignalsPreference } from './usageSignals';

export type ImportEntryPoint =
  | 'file_ingest'
  | 'onboarding'
  | 'quick_sync'
  | 'demo_banner'
  | 'save_library'
  | 'shortlist_view'
  | 'finances_empty_state'
  | 'league_empty_state'
  | 'journey_empty_state'
  | 'chat_upload'
  | 'drag_drop'
  | 'paste'
  | 'pwa_launch'
  | 'partial_recovery_retry';

export type SupportedImportFileKind = 'fm_save' | 'squad_view';
export type RejectedImportFileKind = 'fmf_archive' | 'backup_json' | 'image' | 'unsupported';
export type ImportFileKind = SupportedImportFileKind | RejectedImportFileKind;

const SQUAD_VIEW_EXT_RE = /\.(csv|html|htm|rtf|txt)$/;

export function classifyImportFileKind(file: Pick<File, 'name' | 'type'>): ImportFileKind {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.fm')) return 'fm_save';
  if (lower.endsWith('.json')) return 'backup_json';
  if (lower.endsWith('.fmf')) return 'fmf_archive';
  if (SQUAD_VIEW_EXT_RE.test(lower)) return 'squad_view';
  return file.type.startsWith('image/') ? 'image' : 'unsupported';
}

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

const isAllowedProp = (
  event: keyof typeof ANALYTICS_EVENT_CATALOG,
  prop: string,
  value: unknown,
): boolean => {
  const rule = (ANALYTICS_EVENT_CATALOG[event] as Record<string, AnalyticsPropertyRule>)[prop];
  return typeof value === 'string' && Array.isArray(rule) && rule.includes(value);
};

let onboardingViewedInSession = false;
const preferenceSubscription = createLazySubscription(() =>
  subscribeUsageSignalsPreference(() => {
    if (!isUsageSignalsEnabled()) {
      onboardingViewedInSession = false;
    }
  }),
);

export function resolveImportEntryPoint(value?: unknown): ImportEntryPoint {
  return isAllowedProp('import_started', 'entry_point', value)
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
  if (!isUsageSignalsEnabled() || !isAllowedProp('import_started', 'file_kind', options.fileKind)) {
    return false;
  }
  captureEvent('import_started', {
    entry_point: resolveImportEntryPoint(options.entryPoint),
    file_kind: options.fileKind as SupportedImportFileKind,
    is_retry: Boolean(options.isRetry),
  });
  return true;
}

export interface TrackImportFileRejectedOptions {
  fileKind: unknown;
  entryPoint?: unknown;
}

/**
 * Emits `import_file_rejected` for rejected non-FM file drops (`fmf_archive`,
 * `backup_json`, `image`, and `unsupported`) with strictly allow-listed
 * `file_kind` and normalized `entry_point` properties only.
 */
export function trackImportFileRejected(options: TrackImportFileRejectedOptions): boolean {
  if (
    !isUsageSignalsEnabled() ||
    !isAllowedProp('import_file_rejected', 'file_kind', options.fileKind)
  ) {
    return false;
  }
  captureEvent('import_file_rejected', {
    file_kind: options.fileKind as RejectedImportFileKind,
    entry_point: resolveImportEntryPoint(options.entryPoint),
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
  preferenceSubscription.ensure();
  if (
    onboardingViewedInSession ||
    !isAllowedProp('onboarding_viewed', 'surface', options.surface) ||
    !isAllowedProp('onboarding_viewed', 'viewport_class', options.viewportClass)
  ) {
    return false;
  }

  onboardingViewedInSession = true;
  captureEvent('onboarding_viewed', {
    surface: options.surface,
    viewport_class: options.viewportClass,
    ...(isAllowedProp('onboarding_viewed', 'decode_target', options.decodeTarget)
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
  if (
    !isUsageSignalsEnabled() ||
    !isAllowedProp('share_link_converted', 'mode', options.mode) ||
    !isAllowedProp('share_link_converted', 'action', options.action)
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
  preferenceSubscription.reset();
}
