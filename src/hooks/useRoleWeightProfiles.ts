/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared React hook for per-save custom role attribute weight profiles with
 * cross-tab sync and Demo Mode storage isolation via WorkspaceSessionContext.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import type { StorageLike } from '../utils/browserStorage';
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
  importProfileJson: (rawJson: string) => RoleWeightImportResult;
}

function generateProfileId(): string {
  return `rwp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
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

  // Re-hydrate when club, storage adapter, or session reset nonce changes
  useEffect(() => {
    setStore(readRoleWeightProfilesStore(storage));
  }, [storage, clubKey, session.sessionResetNonce]);

  // Subscribe to cross-tab invalidations
  useEffect(() => {
    return subscribeCrossTabStore('roleWeightProfiles', () => {
      setStore(readRoleWeightProfilesStore(storage));
    });
  }, [storage]);

  const commitStore = useCallback(
    (updater: (prev: StoredRoleWeightProfiles) => StoredRoleWeightProfiles) => {
      setStore((prev) => {
        const next = updater(prev);
        writeRoleWeightProfilesStore(next, storage);
        return next;
      });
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
      commitStore((prev) => {
        const cur = getClubRoleWeightState(prev, clubKey);
        const valid =
          profileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID ||
          cur.profiles.some((p) => p.id === profileId);
        if (!valid || cur.activeProfileId === profileId) return prev;
        return {
          ...prev,
          clubs: {
            ...prev.clubs,
            [clubKey]: {
              ...cur,
              activeProfileId: profileId,
            },
          },
        };
      });
    },
    [clubKey, commitStore],
  );

  const createProfile = useCallback(
    (name: string, seedRoles?: Record<string, RoleAttributeWeightMap>): RoleWeightProfile => {
      const created: RoleWeightProfile = {
        id: generateProfileId(),
        name: name.trim() || 'Custom Weights',
        updatedAt: new Date().toISOString(),
        roles: seedRoles ? { ...seedRoles } : {},
      };
      commitStore((prev) => {
        const cur = getClubRoleWeightState(prev, clubKey);
        const nextProfiles = [...cur.profiles, created].slice(-MAX_ROLE_WEIGHT_PROFILES_PER_CLUB);
        return {
          ...prev,
          clubs: {
            ...prev.clubs,
            [clubKey]: {
              activeProfileId: created.id,
              profiles: nextProfiles,
            },
          },
        };
      });
      return created;
    },
    [clubKey, commitStore],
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

      commitStore((prev) => {
        const cur = getClubRoleWeightState(prev, clubKey);
        let targetId = cur.activeProfileId;
        let profiles = [...cur.profiles];

        if (
          targetId === DEFAULT_ROLE_WEIGHT_PROFILE_ID ||
          !profiles.some((p) => p.id === targetId)
        ) {
          if (!normalized) return prev;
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

        return {
          ...prev,
          clubs: {
            ...prev.clubs,
            [clubKey]: {
              activeProfileId: targetId,
              profiles,
            },
          },
        };
      });
    },
    [clubKey, commitStore],
  );

  const resetRoleWeights = useCallback(
    (phase: RoleWeightPhaseKey, roleName: string) => {
      const roleKey = buildRoleWeightKey(phase, roleName);
      const now = new Date().toISOString();
      commitStore((prev) => {
        const cur = getClubRoleWeightState(prev, clubKey);
        if (cur.activeProfileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID) return prev;
        const profiles = cur.profiles.map((p) => {
          if (p.id !== cur.activeProfileId) return p;
          const nextRoles = { ...p.roles };
          delete nextRoles[roleKey];
          return { ...p, updatedAt: now, roles: nextRoles };
        });
        return {
          ...prev,
          clubs: {
            ...prev.clubs,
            [clubKey]: {
              ...cur,
              profiles,
            },
          },
        };
      });
    },
    [clubKey, commitStore],
  );

  const resetAllRoles = useCallback(() => {
    const now = new Date().toISOString();
    commitStore((prev) => {
      const cur = getClubRoleWeightState(prev, clubKey);
      if (cur.activeProfileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID) return prev;
      const profiles = cur.profiles.map((p) =>
        p.id === cur.activeProfileId ? { ...p, updatedAt: now, roles: {} } : p,
      );
      return {
        ...prev,
        clubs: {
          ...prev.clubs,
          [clubKey]: {
            ...cur,
            profiles,
          },
        },
      };
    });
  }, [clubKey, commitStore]);

  const deleteProfile = useCallback(
    (profileId: string) => {
      if (profileId === DEFAULT_ROLE_WEIGHT_PROFILE_ID) return;
      commitStore((prev) => {
        const cur = getClubRoleWeightState(prev, clubKey);
        const remaining = cur.profiles.filter((p) => p.id !== profileId);
        const nextActive =
          cur.activeProfileId === profileId
            ? (remaining[0]?.id ?? DEFAULT_ROLE_WEIGHT_PROFILE_ID)
            : cur.activeProfileId;
        return {
          ...prev,
          clubs: {
            ...prev.clubs,
            [clubKey]: {
              activeProfileId: nextActive,
              profiles: remaining,
            },
          },
        };
      });
    },
    [clubKey, commitStore],
  );

  const importProfileJson = useCallback(
    (rawJson: string): RoleWeightImportResult => {
      const parsed = parseImportedRoleWeightProfileJson(rawJson);
      if (!parsed.ok) return parsed;
      createProfile(parsed.profile.name, parsed.profile.roles);
      return parsed;
    },
    [createProfile],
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
