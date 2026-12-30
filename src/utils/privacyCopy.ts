/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared plain-language privacy disclosure copy used across the desktop header
 * Privacy popover, MobileMoreSheet, and CommandPaletteModal so every surface
 * matches actual runtime telemetry behavior.
 */

export const PRIVACY_COPY = {
  title: 'Privacy & usage signals',
  usageSignalsLabel: 'Usage signals',
  usageSignalsSubline: 'Allow-listed usage, speed, and redacted errors',
  sentLabel: 'Sent:',
  sentSummary:
    'section views, feature counts, coarse return buckets (computed from local visit dates and sync count while enabled, deleted immediately on opt-out), app version, page speed metrics, and redacted automatic error reports (cookieless, with an anonymous tab-scoped sessionStorage distinct ID when optional analytics are configured).',
  neverSentLabel: 'Never sent:',
  neverSentSummary:
    '.fm save files, club or player names, wages, prompts, cookies, GeoIP location, device IDs, device models, browser user-agent strings, or client timestamps in automatic usage signals or error reports. AI Analyst sends prompts and a loaded club save summary (raw CA/PA removed), and Server Decode uploads, only when run.',
  analystCloudNotice:
    'Sending a message shares a club save summary (raw CA/PA removed) with cloud AI; .fm file decode stays on-device.',
  analystCloudServerDecodeNotice:
    'Sending a message shares a club save summary (raw CA/PA removed) with cloud AI; Server decoder uploads .fm files for server decoding and deletes them afterwards.',
  analystQuickPromptCloudNotice:
    'Quick prompts share a club save summary (raw CA/PA removed) with cloud AI.',
  browserOptOutPassiveNote:
    'Automatically paused (and local return-bucket dates cleared) when browser Do Not Track or Global Privacy Control is active.',
  browserOptOutActiveNote:
    'Paused because browser Do Not Track or Global Privacy Control is active; local return-bucket dates are cleared.',
  commandPaletteOnSubtitle:
    'Cookieless usage signals, local return buckets, page speed, and redacted error reports (AI Analyst sends prompts and a loaded club save summary (raw CA/PA removed), and Server Decode uploads, only when run). Select to turn off.',
  commandPaletteOffSubtitle:
    'Usage signals, page speed, and automatic error reports are off on this device, and local return-bucket dates are cleared. Select to turn on.',
  commandPaletteBrowserOptOutSubtitle:
    'Usage signals and automatic error reports are paused by browser Do Not Track or GPC, and local return-bucket dates are cleared.',
} as const;

export function getAnalystCloudNotice(decodeTarget: 'local' | 'server'): string {
  return decodeTarget === 'server'
    ? PRIVACY_COPY.analystCloudServerDecodeNotice
    : PRIVACY_COPY.analystCloudNotice;
}
