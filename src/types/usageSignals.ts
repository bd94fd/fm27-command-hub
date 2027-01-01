/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The shared vocabulary for first-party usage signals. Both the browser and the
 * server validate against these lists, so an event can only name a section or
 * feature the app already knows. There is deliberately no field for a club,
 * player, save, prompt, file, device or session.
 */

export const USAGE_SIGNAL_VERSION = 1;

export const USAGE_SECTIONS = [
  'hub',
  'mobile_home',
  'squad',
  'tactics',
  'transfers',
  'matches',
  'staff',
  'setpieces',
] as const;

export type UsageSection = (typeof USAGE_SECTIONS)[number];

export const USAGE_FEATURES = [
  'analyst_prompt',
  'save_import',
  'squad_view_import',
  'backup_export',
  'backup_restore',
  'share_open',
  'knowledge_base_open',
  'command_palette_open',
  'calibration_open',
  'player_detail_open',
  'staff_detail_open',
  'scout_target_detail_open',
  'find_similar_replacements_open',
  'mobile_more_open',
] as const;

export type UsageFeature = (typeof USAGE_FEATURES)[number];

export const USAGE_TRANSPORTS = ['phone', 'server'] as const;

export type UsageTransport = (typeof USAGE_TRANSPORTS)[number];

export type UsageSignalName = 'section_view' | 'feature_open';

export interface UsageSignal {
  v: typeof USAGE_SIGNAL_VERSION;
  name: UsageSignalName;
  section?: UsageSection;
  feature?: UsageFeature;
  transport?: UsageTransport;
  appVersion: string;
}

export function isUsageSection(value: unknown): value is UsageSection {
  return typeof value === 'string' && (USAGE_SECTIONS as readonly string[]).includes(value);
}

export function isUsageFeature(value: unknown): value is UsageFeature {
  return typeof value === 'string' && (USAGE_FEATURES as readonly string[]).includes(value);
}

export function isUsageTransport(value: unknown): value is UsageTransport {
  return typeof value === 'string' && (USAGE_TRANSPORTS as readonly string[]).includes(value);
}
