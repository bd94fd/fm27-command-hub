/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, and pure normalizers
 * for the Personal Playbook store (`fm27_personal_playbook_v1`).
 * Shared between runtime storage (`personalPlaybook.ts`) and v3 campaign
 * backups (`companionStores.ts`) without pulling template data into backup chunks.
 */

export const PERSONAL_PLAYBOOK_STORAGE_KEY = 'fm27_personal_playbook_v1';
export const DEFAULT_PLAYBOOK_ID = 'bobby-playbook-v2';

export const BUILT_IN_PLAYBOOK_IDS: readonly string[] = [
  'bobby-playbook-v2',
  'high-press-youth',
  'pragmatic-counter',
  'possession-control',
] as const;

export const MAX_CUSTOM_PLAYBOOKS = 12;
export const MAX_PLAYBOOK_NON_NEGOTIABLES = 8;
export const MAX_PLAYBOOK_RULES = 12;

export interface PersonalPlaybookRule {
  id: string;
  section?: string;
  tag: string;
  title: string;
  summary: string;
  inGameSetting?: string;
}

export interface PersonalPlaybook {
  id: string;
  name: string;
  subtitle: string;
  source: 'template' | 'custom';
  preferredShape: string;
  playingStyle: string;
  clubAims: string;
  recruitmentPhilosophy: string;
  nonNegotiables: string[];
  rules: PersonalPlaybookRule[];
  updatedAt: string;
}

export interface PersonalPlaybookStore {
  activePlaybookId: string;
  customPlaybooks: PersonalPlaybook[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCleanString(value: unknown, fallback = '', maxLen = 400): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

export function normalizePlaybookRule(raw: unknown, idx: number): PersonalPlaybookRule | null {
  if (!isRecord(raw)) return null;
  const title = readCleanString(raw.title, '', 120);
  const summary = readCleanString(raw.summary, '', 400);
  if (!title && !summary) return null;
  return {
    id: readCleanString(raw.id, `rule-${idx + 1}`, 60),
    section: readCleanString(raw.section, '', 100) || undefined,
    tag: readCleanString(raw.tag, 'CUSTOM RULE', 32),
    title: title || 'Custom Rule',
    summary: summary || title,
    inGameSetting: readCleanString(raw.inGameSetting, '', 260) || undefined,
  };
}

export function normalizeCustomPlaybook(raw: unknown): PersonalPlaybook | null {
  if (!isRecord(raw)) return null;
  const id = readCleanString(raw.id, '', 64);
  const name = readCleanString(raw.name, '', 80);
  if (!id || !name) return null;

  const nonNegotiables = Array.isArray(raw.nonNegotiables)
    ? raw.nonNegotiables
        .map((item) => readCleanString(item, '', 180))
        .filter(Boolean)
        .slice(0, MAX_PLAYBOOK_NON_NEGOTIABLES)
    : [];

  const rules = Array.isArray(raw.rules)
    ? raw.rules
        .map((r, i) => normalizePlaybookRule(r, i))
        .filter((r): r is PersonalPlaybookRule => r !== null)
        .slice(0, MAX_PLAYBOOK_RULES)
    : [];

  return {
    id,
    name,
    subtitle: readCleanString(raw.subtitle, 'Custom manager playbook', 200),
    source: 'custom',
    preferredShape: readCleanString(raw.preferredShape, '4-3-3 DM Wide', 48),
    playingStyle: readCleanString(raw.playingStyle, '', 360),
    clubAims: readCleanString(raw.clubAims, '', 360),
    recruitmentPhilosophy: readCleanString(raw.recruitmentPhilosophy, '', 360),
    nonNegotiables,
    rules,
    updatedAt: readCleanString(raw.updatedAt, new Date().toISOString().slice(0, 10), 24),
  };
}

export function normalizePersonalPlaybookStore(raw: unknown): PersonalPlaybookStore {
  const fallback: PersonalPlaybookStore = {
    activePlaybookId: DEFAULT_PLAYBOOK_ID,
    customPlaybooks: [],
  };
  if (!isRecord(raw)) return fallback;

  const customPlaybooks = Array.isArray(raw.customPlaybooks)
    ? raw.customPlaybooks
        .map(normalizeCustomPlaybook)
        .filter((p): p is PersonalPlaybook => p !== null)
        .slice(0, MAX_CUSTOM_PLAYBOOKS)
    : [];

  const validIds = new Set<string>([...BUILT_IN_PLAYBOOK_IDS, ...customPlaybooks.map((c) => c.id)]);
  const requestedId = readCleanString(raw.activePlaybookId, DEFAULT_PLAYBOOK_ID, 64);
  const activePlaybookId = validIds.has(requestedId) ? requestedId : DEFAULT_PLAYBOOK_ID;

  return { activePlaybookId, customPlaybooks };
}
