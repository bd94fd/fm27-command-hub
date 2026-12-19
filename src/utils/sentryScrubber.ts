/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Defense-in-depth Sentry event scrubber loaded lazily alongside @sentry/react
 * so unconfigured or opted-out sessions pay zero initial bundle cost.
 */

import { scrubSentryEvent } from './sentryEventScrubber.ts';
import { isUsageSignalsEnabled } from './usageSignals';

export function scrubSentryEventForPrivacy<T>(event: T): T | null {
  if (!isUsageSignalsEnabled()) return null;
  return scrubSentryEvent(event);
}
