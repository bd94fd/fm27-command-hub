/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Defense-in-depth Sentry event scrubber loaded lazily alongside @sentry/react
 * so unconfigured or opted-out sessions pay zero initial bundle cost.
 */

import { isShareLinkSession } from '../hooks/useShareSummary.ts';
import {
  redactFallbackSentrySpan,
  scrubSentryEvent,
  scrubSentrySpan,
} from './sentryEventScrubber.ts';
import { isUsageSignalsEnabled } from './usageSignals';

export function scrubSentryEventForPrivacy<T>(event: T): T | null {
  try {
    if (!isUsageSignalsEnabled() || isShareLinkSession()) return null;
    return scrubSentryEvent(event);
  } catch {
    return null;
  }
}

export function scrubSentrySpanForPrivacy<T>(span: T): T {
  try {
    if (!isUsageSignalsEnabled() || isShareLinkSession()) {
      return redactFallbackSentrySpan(span);
    }
    return scrubSentrySpan(span);
  } catch {
    return redactFallbackSentrySpan(span);
  }
}
