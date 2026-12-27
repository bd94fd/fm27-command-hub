/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-loaded PostHog privacy denylist and `before_send` event filter.
 * Dynamically imported only when PostHog is configured and usage signals are
 * enabled, mirroring `sentryScrubber.ts` so privacy filter tables stay off
 * the Hub boot bundle.
 */

import { sanitizeErrorPath } from './errorRedaction';
import type { PostHogEventLike, PostHogInitOptions } from './telemetry';

const splitPipe = (list: string): readonly string[] => list.split('|');

const POSTHOG_STRIPPED_METADATA_LIST = splitPipe(
  '$raw_user_agent|$device_model|$device_id|$session_id|$window_id|$ip|$timezone|$timezone_offset|$browser_language|$browser_language_prefix|$referrer|$referring_domain|$session_entry_referrer|$session_entry_referring_domain|$initial_referrer|$initial_referring_domain',
);

export const POSTHOG_PROPERTY_DENYLIST: readonly string[] = [
  ...POSTHOG_STRIPPED_METADATA_LIST,
  ...splitPipe(
    '$browser_version|$os_version|$screen_height|$screen_width|$viewport_height|$viewport_width|$device_type',
  ),
  ...splitPipe(
    'city_name|country_name|country_code|continent_name|continent_code|postal_code|latitude|longitude|time_zone|subdivision_1_code|subdivision_1_name|subdivision_2_code|subdivision_2_name|accuracy_radius',
  ).map((key) => `$geoip_${key}`),
];

const POSTHOG_STRIPPED_METADATA_KEYS = new Set<string>(POSTHOG_STRIPPED_METADATA_LIST);

const POSTHOG_URL_PROPERTY_KEYS = new Set([
  '$current_url',
  '$session_entry_url',
  '$initial_current_url',
]);
const POSTHOG_DYNAMIC_URL_KEY_PATTERN = /(?:url|referrer)/i;

export function createPostHogPrivacyFilter(
  isTelemetryBlocked: () => boolean,
): <T extends PostHogEventLike>(event: T) => T | null {
  return function filterPostHogEventForPrivacy<T extends PostHogEventLike>(event: T): T | null {
    try {
      if (isTelemetryBlocked()) return null;
      if (!event || typeof event !== 'object') return event;
      if (event.event === '$exception') return null;
      const props = event.properties;
      const nextProps: Record<string, unknown> = {};

      if (props && typeof props === 'object') {
        for (const [key, value] of Object.entries(props)) {
          if (
            POSTHOG_STRIPPED_METADATA_KEYS.has(key) ||
            (key.startsWith('$geoip_') && key !== '$geoip_disable')
          ) {
            continue;
          }
          if (typeof value === 'string') {
            const shouldSanitize =
              POSTHOG_URL_PROPERTY_KEYS.has(key) ||
              (POSTHOG_DYNAMIC_URL_KEY_PATTERN.test(key) &&
                (value.includes('?') || value.includes('#')));
            if (shouldSanitize) {
              nextProps[key] = sanitizeErrorPath(value, 300, '');
              continue;
            }
          }
          nextProps[key] = value;
        }
      }

      nextProps.$geoip_disable = true;
      return {
        ...event,
        properties: nextProps,
      };
    } catch {
      return null;
    }
  };
}

export function buildPostHogPrivacyInitOptions(
  isTelemetryBlocked: () => boolean,
): Pick<
  PostHogInitOptions,
  | 'capture_performance'
  | 'enable_heatmaps'
  | 'disable_session_recording'
  | 'disable_external_dependency_loading'
  | 'advanced_disable_flags'
  | 'advanced_disable_feature_flags'
  | 'advanced_disable_decide'
  | 'capture_exceptions'
  | 'property_denylist'
  | 'before_send'
> {
  return {
    capture_performance: false,
    enable_heatmaps: false,
    disable_session_recording: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    advanced_disable_feature_flags: true,
    advanced_disable_decide: true,
    capture_exceptions: false,
    property_denylist: [...POSTHOG_PROPERTY_DENYLIST],
    before_send: createPostHogPrivacyFilter(isTelemetryBlocked),
  };
}
