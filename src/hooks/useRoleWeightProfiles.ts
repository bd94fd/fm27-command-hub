/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared React hook for per-save custom role attribute weight profiles with
 * cross-tab sync and Demo Mode storage isolation via WorkspaceSessionContext.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import type { StorageLike } from '../utils/browserStorage';
import { emitStorageQuotaWarning, feedback } from '../utils/feedbackBus';
import {
  captureEvent,
  reportStorageWriteFailure,
  type RoleWeightImportSourceValue,
} from '../utils/telemetry';
import {
  buildRoleWeightKey,
  type RoleAttributeWeightMap,
  type RoleWeightOverridesMap,
  type RoleWeightPhaseKey,
} from '../utils/roleAttributeFit';
import {
  DEFAULT_ROLE_WEIGHT_PROFILE_ID,
  getActiveRoleWeightMapForClub,
  getClubRoleWeightState,
  MAX_ROLE_WEIGHT_PROFILES_PER_CLUB,
  normalizeRoleAttributeWeightMap,
  parseImportedRoleWeightProfileJson,
  readRoleWeightProfilesStore,
  ROLE_WEIGHT_PROFILES_STORAGE_KEY,
  subscribeRoleWeightProfilesUpdates,
  writeRoleWeightProfilesStore,
  type RoleWeightImportResult,
  type RoleWeightProfile,
  type StoredRoleWeightProfiles,
} from '../utils/roleWeightProfilesSchema';

export interface UseRoleWeightProfilesResult {
  profiles: readonly RoleWeightProfile[];
  activeProfileId: string;
  activeProfile: RoleWeightProfile | null;
  activeRoleWeights: RoleWeightOverridesMap;
  hasAnyCustomWeights: boolean;
  selectProfile: (profileId: string) => void;
  createProfile: (
    name: string,
    seedRoles?: Record<string, RoleAttributeWeightMap>,
  ) => RoleWeightProfile;
  deleteProfile: (profileId: string) => void;
  saveRoleWeights: (
    phase: RoleWeightPhaseKey,
    roleName: string,
    weights: RoleAttributeWeightMap,
    profileNameIfDefault?: string,
  ) => void;
  resetRoleWeights: (phase: RoleWeightPhaseKey, roleName: string) => void;
  resetAllRoles: () => void;
  importProfileJson: (
    rawJson: string,
    source?: RoleWeightImportSourceValue,
  ) => RoleWeightImportResult;
}

function generateProfileId(): string {
  return `rwp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function withClubState(
  prev: StoredRoleWeightProfiles,
  clubKey: string,
  nextClub: { activeProfileId: string; profiles: RoleWeightProfile[] },
): StoredRoleWeightProfiles {
  return {
    ...prev,
    clubs: { ...prev.clubs, [clubKey]: nextClub },
  };
}

export function useRoleWeightProfiles(
  overrideClubKey?: string,
  overrideStorage?: StorageLike | null,
): UseRoleWeightProfilesResult {
  const session = useWorkspaceSession();
  const clubKey = (overrideClubKey ?? session?.clubKey ?? '').trim() || 'general';
  const storage = overrideStorage !== undefined ? overrideStorage : (session?.storage ?? null);

  const [store, setStore] = useState<StoredRoleWeightProfiles>(() =>
    readRoleWeightProfilesStore(storage),
  );
  const storeRef = useRef<StoredRoleWeightProfiles>(store);
  const isCommittingRef = useRef(false);

  // Re-hydrate when club, storage adapter, or session reset nonce changes
  useEffect(() => {
    const hydrated = readRoleWeightProfilesStore(storage);
    storeRef.current = hydrated;
    setStore(hydrated);
  }, [storage, clubKey, session.sessionResetNonce]);

  // Subscribe to same-tab (storage-scoped) and cross-tab invalidations
  useEffect(() => {
    return subscribeRoleWeightProfilesUpdates(() => {
      if (isCommittingRef.current) return;
      const hydrated = readRoleWeightProfilesStore(storage);
      storeRef.current = hydrated;
      setStore(hydrated);
    }, storage);
  }, [storage]);

  const commitStore = useCallback(
    (
      updater: (prev: StoredRoleWeightProfiles) => StoredRoleWeightProfiles,
      operation: 'put' | 'delete' = 'put',
      stage = 'save_profiles',
    ): boolean => {
      const prev = storeRef.current;
      const next = updater(prev);
      if (next === prev) return false;
      isCommittingRef.current = true;
      let result;
      try {
        result = writeRoleWeightProfilesStore(next, storage);
      } finally {
        isCommittingRef.current = false;
      }
      if (!result.ok) {
        emitStorageQuotaWarning({
          storeKey: ROLE_WEIGHT_PROFILES_STORAGE_KEY,
          featureLabel: 'Role weight profiles',
          quotaExceeded: result.quotaExceeded,
        });
        reportStorageWriteFailure('role_weight_profiles', stage, operation);
        return false;
      }
      storeRef.current = next;
      setStore(next);
      return true;
    },
    [storage],
  );

  const clubState = useMemo(() => getClubRoleWeightState(store, clubKey), [store, clubKey]);

  const activeProfile = useMemo(
    () =>
      clubState.activeProfileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID
        ? null
        : (clubState.profiles.find((p) => p.id === clubState.activeProfileId) ?? null),
    [clubState],
  );

  const activeRoleWeights = useMemo(
    () => getActiveRoleWeightMapForClub(store, clubKey),
    [store, clubKey],
  );

  const hasAnyCustomWeights = Object.keys(activeRoleWeights).length > 0;

  const selectProfile = useCallback(
    (profileId: string) => {
      let profileCount = 0;
      const changed = commitStore(
        (prev) => {
          const cur = getClubRoleWeightState(prev, clubKey);
          const valid =
            profileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID ||
            cur.profiles.some((p) => p.id === profileId);
          if (!valid || cur.activeProfileId === profileId) return prev;
          profileCount = cur.profiles.length;
          return withClubState(prev, clubKey, { ...cur, activeProfileId: profileId });
        },
        'put',
        'select_profile',
      );
      if (changed) {
        captureEvent('role_weight_profile_selected', {
          is_default: profileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID,
          profile_count: profileCount,
        });
      }
    },
    [clubKey, commitStore],
  );

  const insertProfile = useCallback(
    (
      name: string,
      seedRoles: Record<string, RoleAttributeWeightMap> | undefined,
      stage: string,
    ): { created: RoleWeightProfile; profileCount: number; committed: boolean } => {
      const created: RoleWeightProfile = {
        id: generateProfileId(),
        name: name.trim() || 'Custom Weights',
        updatedAt: new Date().toISOString(),
        roles: seedRoles ? { ...seedRoles } : {},
      };
      let profileCount = 1;
      const committed = commitStore(
        (prev) => {
          const cur = getClubRoleWeightState(prev, clubKey);
          const nextProfiles = [...cur.profiles, created].slice(-MAX_ROLE_WEIGHT_PROFILES_PER_CLUB);
          profileCount = nextProfiles.length;
          return withClubState(prev, clubKey, {
            activeProfileId: created.id,
            profiles: nextProfiles,
          });
        },
        'put',
        stage,
      );
      return { created, profileCount, committed };
    },
    [clubKey, commitStore],
  );

  const createProfile = useCallback(
    (name: string, seedRoles?: Record<string, RoleAttributeWeightMap>): RoleWeightProfile => {
      const { created, profileCount, committed } = insertProfile(name, seedRoles, 'create_profile');
      if (committed) {
        captureEvent('role_weight_profile_created', { profile_count: profileCount });
      }
      return created;
    },
    [insertProfile],
  );

  const saveRoleWeights = useCallback(
    (
      phase: RoleWeightPhaseKey,
      roleName: string,
      weights: RoleAttributeWeightMap,
      profileNameIfDefault = 'Custom Weights',
    ) => {
      const roleKey = buildRoleWeightKey(phase, roleName);
      const normalized = normalizeRoleAttributeWeightMap(weights);
      const now = new Date().toISOString();
      let autoCreatedProfile = false;

      const changed = commitStore(
        (prev) => {
          const cur = getClubRoleWeightState(prev, clubKey);
          let targetId = cur.activeProfileId;
          let profiles = [...cur.profiles];

          if (
            targetId === DEFAULT_ROLE_WEIGHT_PROFILE_ID ||
            !profiles.some((p) => p.id === targetId)
          ) {
            if (!normalized) return prev;
            autoCreatedProfile = true;
            const newProfile: RoleWeightProfile = {
              id: generateProfileId(),
              name: profileNameIfDefault,
              updatedAt: now,
              roles: { [roleKey]: normalized },
            };
            profiles = [...profiles, newProfile].slice(-MAX_ROLE_WEIGHT_PROFILES_PER_CLUB);
            targetId = newProfile.id;
          } else {
            profiles = profiles.map((p) => {
              if (p.id !== targetId) return p;
              const nextRoles = { ...p.roles };
              if (normalized) {
                nextRoles[roleKey] = normalized;
              } else {
                delete nextRoles[roleKey];
              }
              return { ...p, updatedAt: now, roles: nextRoles };
            });
          }

          return withClubState(prev, clubKey, { activeProfileId: targetId, profiles });
        },
        'put',
        'save_role_weights',
      );
      if (changed) {
        captureEvent('role_weight_profile_saved', {
          phase,
          modified_attribute_count: normalized ? Object.keys(normalized).length : 0,
          auto_created_profile: autoCreatedProfile,
        });
      }
    },
    [clubKey, commitStore],
  );

  const resetRoleWeights = useCallback(
    (phase: RoleWeightPhaseKey, roleName: string) => {
      const roleKey = buildRoleWeightKey(phase, roleName);
      const now = new Date().toISOString();
      const snapshot: {
        profileId: string | null;
        weights: RoleAttributeWeightMap | null;
      } = {
        profileId: null,
        weights: null,
      };
      const changed = commitStore(
        (prev) => {
          const cur = getClubRoleWeightState(prev, clubKey);
          if (cur.activeProfileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID) return prev;
          const activeProfile = cur.profiles.find((p) => p.id === cur.activeProfileId);
          if (!activeProfile || !Object.hasOwn(activeProfile.roles, roleKey)) {
            return prev;
          }
          snapshot.profileId = activeProfile.id;
          snapshot.weights = { ...activeProfile.roles[roleKey] };
          const profiles = cur.profiles.map((p) => {
            if (p.id !== cur.activeProfileId) return p;
            const nextRoles = { ...p.roles };
            delete nextRoles[roleKey];
            return { ...p, updatedAt: now, roles: nextRoles };
          });
          return withClubState(prev, clubKey, { ...cur, profiles });
        },
        'put',
        'reset_role_weights',
      );
      if (changed) {
        captureEvent('role_weight_profile_reset', { scope: 'role', phase });
        if (snapshot.profileId && snapshot.weights) {
          const targetProfileId = snapshot.profileId;
          const restoredWeights = snapshot.weights;
          feedback.undo(`Reset ${roleName} weights to default 3:1`, () => {
            const restoredAt = new Date().toISOString();
            commitStore(
              (prev) => {
                const cur = getClubRoleWeightState(prev, clubKey);
                if (!cur.profiles.some((p) => p.id === targetProfileId)) return prev;
                const profiles = cur.profiles.map((p) =>
                  p.id === targetProfileId
                    ? {
                        ...p,
                        updatedAt: restoredAt,
                        roles: {
                          ...p.roles,
                          [roleKey]: { ...restoredWeights },
                        },
                      }
                    : p,
                );
                return withClubState(prev, clubKey, { ...cur, profiles });
              },
              'put',
              'undo_reset_role_weights',
            );
          });
        }
      }
    },
    [clubKey, commitStore],
  );

  const resetAllRoles = useCallback(() => {
    const now = new Date().toISOString();
    const changed = commitStore(
      (prev) => {
        const cur = getClubRoleWeightState(prev, clubKey);
        if (cur.activeProfileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID) return prev;
        const profiles = cur.profiles.map((p) =>
          p.id === cur.activeProfileId ? { ...p, updatedAt: now, roles: {} } : p,
        );
        return withClubState(prev, clubKey, { ...cur, profiles });
      },
      'put',
      'reset_all_roles',
    );
    if (changed) {
      captureEvent('role_weight_profile_reset', { scope: 'all_roles' });
    }
  }, [clubKey, commitStore]);

  const deleteProfile = useCallback(
    (profileId: string) => {
      if (profileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID) return;
      let remainingCount = 0;
      const changed = commitStore(
        (prev) => {
          const cur = getClubRoleWeightState(prev, clubKey);
          const remaining = cur.profiles.filter((p) => p.id !== profileId);
          if (remaining.length === cur.profiles.length) return prev;
          remainingCount = remaining.length;
          const nextActive =
            cur.activeProfileId === profileId
              ? (remaining[0]?.id ?? DEFAULT_ROLE_WEIGHT_PROFILE_ID)
              : cur.activeProfileId;
          return withClubState(prev, clubKey, { activeProfileId: nextActive, profiles: remaining });
        },
        'delete',
        'delete_profile',
      );
      if (changed) {
        captureEvent('role_weight_profile_deleted', { remaining_count: remainingCount });
      }
    },
    [clubKey, commitStore],
  );

  const importProfileJson = useCallback(
    (rawJson: string, source: RoleWeightImportSourceValue = 'paste'): RoleWeightImportResult => {
      const parsed = parseImportedRoleWeightProfileJson(rawJson);
      if (!parsed.ok) {
        captureEvent('role_weight_profile_import_failed', { source, reason: 'parse_error' });
        return parsed;
      }
      const { committed } = insertProfile(
        parsed.profile.name,
        parsed.profile.roles,
        'import_profile',
      );
      if (!committed) {
        return {
          ok: false,
          error:
            'Imported profile could not be saved because browser storage is full or unavailable.',
        };
      }
      captureEvent('role_weight_profile_imported', {
        source,
        role_count: Object.keys(parsed.profile.roles).length,
      });
      return parsed;
    },
    [insertProfile],
  );

  return {
    profiles: clubState.profiles,
    activeProfileId: clubState.activeProfileId,
    activeProfile,
    activeRoleWeights,
    hasAnyCustomWeights,
    selectProfile,
    createProfile,
    deleteProfile,
    saveRoleWeights,
    resetRoleWeights,
    resetAllRoles,
    importProfileJson,
  };
}
