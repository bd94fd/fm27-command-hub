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
  usageSignalsSubline: 'Section and feature names only',
  sentLabel: 'Sent:',
  sentSummary:
    'section views, feature counts, coarse return buckets, app version, page speed metrics, and redacted error reports (cookieless, memory-only; plus optional analytics when configured).',
  neverSentLabel: 'Never sent:',
  neverSentSummary:
    '.fm save files, club or player names, wages, prompts, cookies, or device IDs in usage signals or error reports. AI Analyst prompts and optional Server Decode uploads are sent only when you run them.',
  browserOptOutPassiveNote:
    'Automatically paused when browser Do Not Track or Global Privacy Control is active.',
  browserOptOutActiveNote:
    'Paused because browser Do Not Track or Global Privacy Control is active.',
  commandPaletteOnSubtitle:
    'Background usage signals, page speed, and redacted error reports only (cookieless, memory-only; AI Analyst & Server Decode send only on your action). Tap to turn off.',
  commandPaletteOffSubtitle:
    'Background usage signals, page speed, and automatic error reports are off on this device. Tap to turn on.',
  commandPaletteBrowserOptOutSubtitle:
    'Background signals and automatic error reports are paused by browser Do Not Track or Global Privacy Control.',
} as const;
