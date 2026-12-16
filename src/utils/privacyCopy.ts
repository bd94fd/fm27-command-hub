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
    'section views, feature counts, app version, and optional cookieless analytics or error reports when configured (memory-only).',
  neverSentLabel: 'Never sent:',
  neverSentSummary: '.fm save files, club or player names, wages, prompts, cookies, or device IDs.',
  browserOptOutPassiveNote:
    'Automatically paused when browser Do Not Track or Global Privacy Control is active.',
  browserOptOutActiveNote:
    'Paused because browser Do Not Track or Global Privacy Control is active.',
  commandPaletteOnSubtitle:
    'Section views, feature counts, and app version only (cookieless, memory-only). Tap to turn usage signals off.',
  commandPaletteOffSubtitle: 'Usage signals are off on this device. Tap to turn them on.',
  commandPaletteBrowserOptOutSubtitle: 'Paused by browser Do Not Track or Global Privacy Control.',
} as const;
