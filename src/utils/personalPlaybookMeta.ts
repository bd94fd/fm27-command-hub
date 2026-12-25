/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight active-playbook metadata and subscription helpers for cold-start
 * Hub components and hooks. Intentionally avoids importing
 * `src/data/matchAndTacticsData.ts` or `src/utils/personalPlaybook.ts` so the
 * default Hub bundle stays decoupled from `shared-lazy-core-utils`.
 */

import { subscribeCrossTabStore } from '../services/crossTabSync';
import { resolveBrowserStorage } from './browserStorage';
import {
  DEFAULT_PLAYBOOK_ID,
  normalizePersonalPlaybookStore,
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  type PersonalPlaybookStore,
} from './personalPlaybookSchema';

export { DEFAULT_PLAYBOOK_ID, PERSONAL_PLAYBOOK_STORAGE_KEY };

export const PERSONAL_PLAYBOOK_UPDATED_EVENT = 'fm27:personal-playbook-updated';

export const BUILT_IN_PLAYBOOK_NAMES: Readonly<Record<string, string>> = {
  'bobby-playbook-v2': "Bobby Dean's Playbook v2.0",
  'high-press-youth': 'High-Press Youth Developer',
  'pragmatic-counter': 'Pragmatic Low-Block Counter',
  'possession-control': 'Positional Possession Control',
};

export interface ActivePlaybookMeta {
  id: string;
  name: string;
  source: 'template' | 'custom';
}

export function readPersonalPlaybookStore(
  storage: Pick<Storage, 'getItem'> | null = resolveBrowserStorage(),
): PersonalPlaybookStore {
  const fallback: PersonalPlaybookStore = {
    activePlaybookId: DEFAULT_PLAYBOOK_ID,
    customPlaybooks: [],
  };
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(PERSONAL_PLAYBOOK_STORAGE_KEY);
    if (!raw) return fallback;
    return normalizePersonalPlaybookStore(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

export type PersonalPlaybookUpdateSource = 'local' | 'cross-tab';

export function subscribePersonalPlaybookUpdates(
  listener: (source?: PersonalPlaybookUpdateSource) => void,
): () => void {
  const unsubCrossTab = subscribeCrossTabStore('personalPlaybook', () => listener('cross-tab'));
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return unsubCrossTab;
  }
  const onUpdate = () => listener('local');
  window.addEventListener(PERSONAL_PLAYBOOK_UPDATED_EVENT, onUpdate);
  return () => {
    window.removeEventListener(PERSONAL_PLAYBOOK_UPDATED_EVENT, onUpdate);
    unsubCrossTab();
  };
}

export function getActivePlaybookMeta(
  store: PersonalPlaybookStore = readPersonalPlaybookStore(),
): ActivePlaybookMeta {
  const custom = store.customPlaybooks.find((p) => p.id === store.activePlaybookId);
  if (custom) {
    return { id: custom.id, name: custom.name, source: 'custom' };
  }
  const builtInName = BUILT_IN_PLAYBOOK_NAMES[store.activePlaybookId];
  if (builtInName) {
    return { id: store.activePlaybookId, name: builtInName, source: 'template' };
  }
  return {
    id: DEFAULT_PLAYBOOK_ID,
    name: BUILT_IN_PLAYBOOK_NAMES[DEFAULT_PLAYBOOK_ID],
    source: 'template',
  };
}
