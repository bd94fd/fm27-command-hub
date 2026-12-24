/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared cross-tab synchronization coordinator for primary campaign state,
 * tracked scout targets, and all eight companion stores.
 *
 * Uses BroadcastChannel for instant metadata-only invalidations and falls back
 * seamlessly to native `window` `storage` events when BroadcastChannel is
 * unavailable. Keeps zero heavy runtime imports so fmStorage.ts and
 * companionStores.ts stay within startup bundle budgets.
 */

import { resolvePersistentBrowserStorage } from '../utils/browserStorage';
import type { CompanionStoreId } from './companionStores';

export type IndexedDbCrossTabStoreId = 'snapshotHistory' | 'chronicleChapters';

export type CrossTabStoreId =
  'campaign' | 'trackedTargets' | CompanionStoreId | IndexedDbCrossTabStoreId;

export type CrossTabSyncAction = 'update' | 'clear' | 'rollback';

export interface CrossTabSyncMessage {
  storeId: CrossTabStoreId;
  revision: number;
  sourceTabId: string;
  syncedAt: string;
  action?: CrossTabSyncAction;
}

export const CROSS_TAB_CHANNEL_NAME = 'fm27_command_hub_cross_tab_sync_v1';

/**
 * Canonical storage-key to storeId mapping covering primary campaign state,
 * tracked scout targets, and all ten stores in COMPANION_STORE_REGISTRY.
 */
export const CROSS_TAB_STORAGE_KEY_TO_STORE_ID: Readonly<Record<string, CrossTabStoreId>> = {
  fm27_command_hub_state_v1: 'campaign',
  fm27_command_hub_tracked_targets_v1: 'trackedTargets',
  fm27_command_hub_chat_history_v1: 'chatHistory',
  fm27_personal_playbook_v1: 'personalPlaybook',
  fm27_command_hub_transfer_plan_v1: 'transferPlan',
  fm27_contract_plan_v1: 'contractPlan',
  fm27_shortlist_agent_quotes_v1: 'shortlistAgentQuotes',
  fm27_club_dna_weights_v3: 'clubDnaWeights',
  fm27_command_hub_progression_archive_v1: 'progressionArchive',
  fm27_command_hub_matchday_companion_v1: 'matchdayCompanion',
  fm27_shortlist_filter_presets_v1: 'shortlistFilterPresets',
  fm27_imported_scouting_targets_v1: 'importedScoutingTargets',
  fm27_mentoring_plan_v1: 'mentoringPlan',
  fm27_tactic_role_overrides_v1: 'tacticRoleOverrides',
  fm27_squad_custom_columns_v1: 'squadCustomColumns',
  fm27_binary_dictionary_v1: 'binaryDictionary',
  fm27_role_weight_profiles_v1: 'roleWeightProfiles',
};

export const CROSS_TAB_IDB_BEACON_KEYS: Readonly<Record<IndexedDbCrossTabStoreId, string>> = {
  snapshotHistory: 'fm27_cross_tab_beacon_snapshot_history_v1',
  chronicleChapters: 'fm27_cross_tab_beacon_chronicle_chapters_v1',
};

export const CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY = 'fm27_cross_tab_beacon_campaign_rollback_v1';

const CROSS_TAB_BEACON_KEY_TO_STORE_ID: Readonly<Record<string, IndexedDbCrossTabStoreId>> = {
  [CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory]: 'snapshotHistory',
  [CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters]: 'chronicleChapters',
};

const LOCAL_STORAGE_STORE_IDS = new Set<string>(Object.values(CROSS_TAB_STORAGE_KEY_TO_STORE_ID));

const VALID_STORE_IDS = new Set<string>([
  ...LOCAL_STORAGE_STORE_IDS,
  'snapshotHistory',
  'chronicleChapters',
]);

function isIndexedDbStoreId(storeId: CrossTabStoreId): storeId is IndexedDbCrossTabStoreId {
  return storeId === 'snapshotHistory' || storeId === 'chronicleChapters';
}

export type CrossTabSyncListener = (message: CrossTabSyncMessage) => void;

export type CrossTabSyncPhase = 'pre-dispatch' | 'default';

interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  unref?: () => void;
  addEventListener?: (type: 'message', listener: (event: MessageEvent) => void) => void;
  removeEventListener?: (type: 'message', listener: (event: MessageEvent) => void) => void;
  onmessage: ((event: MessageEvent) => void) | null;
}

type BroadcastChannelCtor = new (name: string) => BroadcastChannelLike;

let tabId: string | null = null;
let activeChannel: BroadcastChannelLike | null = null;
let activeChannelCtor: BroadcastChannelCtor | null = null;
let attachedStorageWindow: Window | null = null;
let rollbackBeaconSeq = 0;

const preDispatchListeners = new Map<CrossTabStoreId, Set<CrossTabSyncListener>>();
const storeListeners = new Map<CrossTabStoreId, Set<CrossTabSyncListener>>();
const localRevisionByStore = new Map<CrossTabStoreId, number>();
const lastDeliveredKeyByStore = new Map<CrossTabStoreId, string>();
const lastChannelDeliveryAtByStore = new Map<CrossTabStoreId, number>();
const lastChannelClearAtByStore = new Map<CrossTabStoreId, number>();

function generateTabId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `tab-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall back to timestamp + random suffix
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Returns the stable unique identifier for this browser tab instance. */
export function getCrossTabId(): string {
  if (!tabId) {
    tabId = generateTabId();
  }
  return tabId;
}

export function resolveStoreIdForStorageKey(key: string | null): CrossTabStoreId | null {
  if (!key) return null;
  return CROSS_TAB_STORAGE_KEY_TO_STORE_ID[key] ?? null;
}

function resolveBroadcastChannelCtor(): BroadcastChannelCtor | null {
  try {
    if (
      typeof window !== 'undefined' &&
      'BroadcastChannel' in window &&
      typeof window.BroadcastChannel === 'function'
    ) {
      return window.BroadcastChannel as unknown as BroadcastChannelCtor;
    }
  } catch {
    // Restricted browser contexts may throw when accessing BroadcastChannel
  }
  return null;
}

function toRevision(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
}

function parseSyncMessage(raw: unknown): CrossTabSyncMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Partial<CrossTabSyncMessage>;
  if (typeof candidate.storeId !== 'string' || !VALID_STORE_IDS.has(candidate.storeId)) {
    return null;
  }
  if (typeof candidate.sourceTabId !== 'string' || !candidate.sourceTabId.trim()) {
    return null;
  }
  const parsed: CrossTabSyncMessage = {
    storeId: candidate.storeId as CrossTabStoreId,
    revision: toRevision(candidate.revision),
    sourceTabId: candidate.sourceTabId,
    syncedAt:
      typeof candidate.syncedAt === 'string' && candidate.syncedAt
        ? candidate.syncedAt
        : new Date().toISOString(),
  };
  if (candidate.action === 'clear' || candidate.action === 'rollback') {
    parsed.action = candidate.action;
  }
  return parsed;
}

function hasAnyListeners(): boolean {
  for (const set of preDispatchListeners.values()) {
    if (set.size > 0) return true;
  }
  for (const set of storeListeners.values()) {
    if (set.size > 0) return true;
  }
  return false;
}

function dispatchExternalMessage(message: CrossTabSyncMessage): void {
  if (message.sourceTabId === getCrossTabId()) {
    return;
  }

  const prevRev = localRevisionByStore.get(message.storeId) ?? 0;
  if (message.action === 'clear') {
    localRevisionByStore.set(message.storeId, 0);
    lastDeliveredKeyByStore.delete(message.storeId);
  } else if (message.action === 'rollback' || message.revision > prevRev) {
    localRevisionByStore.set(message.storeId, message.revision);
  }

  // Deduplicate when both BroadcastChannel and window `storage` fire for the same write.
  const dedupeKey =
    message.action === 'rollback'
      ? `rollback:${message.revision}:${message.syncedAt}`
      : message.revision > 0
        ? `${message.revision}:${message.syncedAt}`
        : null;
  if (dedupeKey) {
    const lastDeliveredKey = lastDeliveredKeyByStore.get(message.storeId);
    if (
      lastDeliveredKey === dedupeKey ||
      (message.action !== 'rollback' && lastDeliveredKey === `rollback:${dedupeKey}`)
    ) {
      return;
    }
    lastDeliveredKeyByStore.set(message.storeId, dedupeKey);
  }

  const preListeners = preDispatchListeners.get(message.storeId);
  if (preListeners) {
    for (const listener of [...preListeners]) {
      try {
        listener(message);
      } catch (err) {
        console.warn(`Cross-tab pre-dispatch listener failed for "${message.storeId}":`, err);
      }
    }
  }

  const listeners = storeListeners.get(message.storeId);
  if (!listeners) return;
  for (const listener of [...listeners]) {
    try {
      listener(message);
    } catch (err) {
      console.warn(`Cross-tab listener failed for "${message.storeId}":`, err);
    }
  }
}

function handleChannelMessage(event: MessageEvent): void {
  const parsed = parseSyncMessage(event.data);
  if (parsed) {
    const now = Date.now();
    lastChannelDeliveryAtByStore.set(parsed.storeId, now);
    if (parsed.action === 'clear') {
      lastChannelClearAtByStore.set(parsed.storeId, now);
    }
    dispatchExternalMessage(parsed);
  }
}

const FM27_STORAGE_META_KEY = 'fm27_command_hub_state_meta_v1';

function parseCampaignMetadataFromStorageValue(rawValue: string | null): {
  revision: number;
  syncedAt: string;
} {
  const fallbackSyncedAt = new Date().toISOString();
  if (!rawValue) return { revision: 0, syncedAt: fallbackSyncedAt };
  try {
    const storage = resolvePersistentBrowserStorage();
    const metaRaw = storage ? storage.getItem(FM27_STORAGE_META_KEY) : null;
    if (metaRaw) {
      const meta = JSON.parse(metaRaw) as {
        syncRevision?: unknown;
        lastSyncedAt?: unknown;
        payloadLength?: unknown;
      } | null;
      if (
        meta &&
        typeof meta === 'object' &&
        !Array.isArray(meta) &&
        typeof meta.payloadLength === 'number' &&
        meta.payloadLength === rawValue.length &&
        typeof meta.syncRevision === 'number' &&
        Number.isInteger(meta.syncRevision) &&
        meta.syncRevision >= 0
      ) {
        return {
          revision: meta.syncRevision,
          syncedAt:
            typeof meta.lastSyncedAt === 'string' && meta.lastSyncedAt
              ? meta.lastSyncedAt
              : fallbackSyncedAt,
        };
      }
    }
  } catch {
    // Fall back to parsing rawValue if companion metadata is unavailable or malformed.
  }
  try {
    const parsed = JSON.parse(rawValue) as { syncRevision?: unknown; lastSyncedAt?: unknown };
    return {
      revision: toRevision(parsed?.syncRevision),
      syncedAt:
        typeof parsed?.lastSyncedAt === 'string' && parsed.lastSyncedAt
          ? parsed.lastSyncedAt
          : fallbackSyncedAt,
    };
  } catch {
    return { revision: 0, syncedAt: fallbackSyncedAt };
  }
}

function handleWindowStorageEvent(event: StorageEvent): void {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const wasRecent = (map: Map<CrossTabStoreId, number>, id: CrossTabStoreId) => {
    const lastAt = map.get(id);
    return lastAt !== undefined && now - lastAt < 100;
  };
  const dispatchClear = (storeId: CrossTabStoreId) =>
    dispatchExternalMessage({
      storeId,
      revision: 0,
      sourceTabId: 'storage-event',
      syncedAt: nowIso,
      action: 'clear',
    });

  if (event.key === null) {
    const activeStoreIds = new Set<CrossTabStoreId>([
      ...preDispatchListeners.keys(),
      ...storeListeners.keys(),
    ]);
    for (const storeId of activeStoreIds) {
      if (LOCAL_STORAGE_STORE_IDS.has(storeId) && !wasRecent(lastChannelClearAtByStore, storeId)) {
        dispatchClear(storeId);
      }
    }
    return;
  }

  if (event.key === CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY) {
    if (!event.newValue) return;
    try {
      const parsed = parseSyncMessage(JSON.parse(event.newValue));
      if (parsed && parsed.storeId === 'campaign') {
        dispatchExternalMessage(parsed);
      }
    } catch {
      // Ignore malformed beacon payloads
    }
    return;
  }

  const beaconStoreId = CROSS_TAB_BEACON_KEY_TO_STORE_ID[event.key];
  if (beaconStoreId) {
    if (!event.newValue || wasRecent(lastChannelDeliveryAtByStore, beaconStoreId)) return;
    try {
      const parsed = parseSyncMessage(JSON.parse(event.newValue));
      if (parsed && parsed.storeId === beaconStoreId) {
        dispatchExternalMessage(parsed);
      }
    } catch {
      // Ignore malformed beacon payloads
    }
    return;
  }

  const storeId = resolveStoreIdForStorageKey(event.key);
  if (!storeId) return;

  if (storeId === 'campaign') {
    if (event.newValue === null) {
      if (!wasRecent(lastChannelClearAtByStore, storeId)) dispatchClear(storeId);
      return;
    }
    const meta = parseCampaignMetadataFromStorageValue(event.newValue);
    if (meta.revision === 0 && wasRecent(lastChannelDeliveryAtByStore, storeId)) return;
    const prevRev = localRevisionByStore.get('campaign') ?? 0;
    const isDownwardRollback = meta.revision > 0 && prevRev > 0 && meta.revision < prevRev;
    dispatchExternalMessage({
      storeId,
      sourceTabId: 'storage-event',
      ...meta,
      ...(isDownwardRollback ? { action: 'rollback' as const } : {}),
    });
    return;
  }

  if (event.newValue === null) {
    if (!wasRecent(lastChannelClearAtByStore, storeId)) dispatchClear(storeId);
    return;
  }
  if (wasRecent(lastChannelDeliveryAtByStore, storeId)) return;

  dispatchExternalMessage({
    storeId,
    revision: (localRevisionByStore.get(storeId) ?? 0) + 1,
    sourceTabId: 'storage-event',
    syncedAt: nowIso,
  });
}

function closeActiveChannel(): void {
  if (activeChannel) {
    try {
      activeChannel.onmessage = null;
      activeChannel.close();
    } catch {
      // Ignore channel close failures
    }
  }
  activeChannel = null;
  activeChannelCtor = null;
}

function ensureChannel(): BroadcastChannelLike | null {
  const Ctor = resolveBroadcastChannelCtor();
  if (!Ctor) {
    closeActiveChannel();
    return null;
  }
  if (activeChannel && activeChannelCtor === Ctor) {
    return activeChannel;
  }
  closeActiveChannel();
  try {
    const channel = new Ctor(CROSS_TAB_CHANNEL_NAME);
    channel.onmessage = handleChannelMessage;
    channel.unref?.();
    activeChannel = channel;
    activeChannelCtor = Ctor;
    return channel;
  } catch {
    activeChannel = null;
    activeChannelCtor = null;
    return null;
  }
}

function detachStorageListener(): void {
  if (attachedStorageWindow && typeof attachedStorageWindow.removeEventListener === 'function') {
    try {
      attachedStorageWindow.removeEventListener('storage', handleWindowStorageEvent);
    } catch {
      // Ignore teardown errors
    }
  }
  attachedStorageWindow = null;
}

function ensureTransportAttached(): void {
  ensureChannel();
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    if (attachedStorageWindow !== window) {
      detachStorageListener();
      window.addEventListener('storage', handleWindowStorageEvent);
      attachedStorageWindow = window;
    }
  } else {
    detachStorageListener();
  }
}

function maybeTeardownTransport(): void {
  if (!hasAnyListeners()) {
    detachStorageListener();
    closeActiveChannel();
  }
}

/**
 * Broadcasts a lightweight metadata-only invalidation message to other open tabs.
 * Never includes full campaign snapshots or companion payloads.
 */
export function publishCrossTabUpdate(
  storeId: CrossTabStoreId,
  options?: { revision?: number; syncedAt?: string; action?: CrossTabSyncAction },
): CrossTabSyncMessage {
  const isClear = options?.action === 'clear';
  const isRollback = options?.action === 'rollback';
  const prevRev = localRevisionByStore.get(storeId) ?? 0;
  const revision =
    isClear || isRollback
      ? toRevision(options?.revision, 0)
      : toRevision(options?.revision, prevRev + 1);

  if (isClear) {
    localRevisionByStore.set(storeId, 0);
  } else if (isRollback || revision > prevRev) {
    localRevisionByStore.set(storeId, revision);
  }

  const message: CrossTabSyncMessage = {
    storeId,
    revision,
    sourceTabId: getCrossTabId(),
    syncedAt: options?.syncedAt ?? new Date().toISOString(),
    ...(isClear ? { action: 'clear' as const } : isRollback ? { action: 'rollback' as const } : {}),
  };

  let postedViaChannel = false;
  const hadListeners = hasAnyListeners();
  const channel = ensureChannel();
  if (channel) {
    try {
      channel.postMessage(message);
      postedViaChannel = true;
    } catch {
      // Evict dead/closed channel and immediately reopen for active subscribers.
      closeActiveChannel();
      if (hasAnyListeners()) {
        ensureChannel();
      }
      // Native `storage` event or beacon notifies other tabs.
    } finally {
      if (!hadListeners) {
        closeActiveChannel();
      }
    }
  }

  if (
    !postedViaChannel &&
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
  ) {
    if (isIndexedDbStoreId(storeId)) {
      try {
        resolvePersistentBrowserStorage()?.setItem(
          CROSS_TAB_IDB_BEACON_KEYS[storeId],
          JSON.stringify(message),
        );
      } catch {
        // Best-effort beacon write; never fail IndexedDB callers on storage errors.
      }
    } else if (storeId === 'campaign' && isRollback) {
      try {
        resolvePersistentBrowserStorage()?.setItem(
          CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY,
          JSON.stringify({ ...message, beaconSeq: ++rollbackBeaconSeq }),
        );
      } catch {
        // Best-effort beacon write; never fail rollback callers on storage errors.
      }
    }
  }

  return message;
}

/**
 * Subscribes to external cross-tab invalidations for a single store.
 * Same-tab broadcasts are automatically ignored.
 */
export function subscribeCrossTabStore(
  storeId: CrossTabStoreId,
  listener: CrossTabSyncListener,
  options?: { phase?: CrossTabSyncPhase },
): () => void {
  const registry = options?.phase === 'pre-dispatch' ? preDispatchListeners : storeListeners;
  let set = registry.get(storeId);
  if (!set) {
    set = new Set<CrossTabSyncListener>();
    registry.set(storeId, set);
  }
  set.add(listener);
  ensureTransportAttached();

  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      registry.delete(storeId);
    }
    maybeTeardownTransport();
  };
}

/** Resets coordinator state and detaches listeners/channels for deterministic unit tests. */
export function resetCrossTabSyncForTests(nextTabId?: string): void {
  for (const collection of [
    preDispatchListeners,
    storeListeners,
    localRevisionByStore,
    lastDeliveredKeyByStore,
    lastChannelDeliveryAtByStore,
    lastChannelClearAtByStore,
  ]) {
    collection.clear();
  }
  detachStorageListener();
  closeActiveChannel();
  rollbackBeaconSeq = 0;
  tabId = nextTabId ?? null;
}
