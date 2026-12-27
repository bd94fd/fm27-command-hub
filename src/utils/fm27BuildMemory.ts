import type { PatchCompatibilitySectionStatus } from '../types/fmSave';
import type { PatchDiagnosticPayload } from './fm27PatchDiagnostics';
import { resolveBrowserStorage, writeJsonStorage } from './browserStorage';
import { emitStorageQuotaWarning } from './feedbackBus';

export const FM27_BUILD_MEMORY_STORAGE_KEY = 'fm27-build-memory-v1';
export const MAX_FM27_BUILD_PROFILES = 32;
const SCHEMA = 'fm27-build-memory/v1' as const;

export interface BuildMemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Fm27BuildSectionMemory {
  id: string;
  label: string;
  status: PatchCompatibilitySectionStatus;
  fallbacks: number;
  lastSeenIso: string;
}

export interface Fm27BuildProfile {
  build: string;
  fmsaveVersion: string;
  layoutStatus: string;
  layoutBase: string | null;
  firstSeenIso: string;
  lastSeenIso: string;
  seenCount: number;
  cleanCount: number;
  patchedCount: number;
  fallbackCount: number;
  unavailableCount: number;
  sections: Record<string, Fm27BuildSectionMemory>;
}

export interface Fm27BuildMemory {
  schema: 'fm27-build-memory/v1';
  profiles: Record<string, Fm27BuildProfile>;
}

function emptyMemory(): Fm27BuildMemory {
  return { schema: SCHEMA, profiles: {} };
}

function resolveTarget(storage: BuildMemoryStorage | null | undefined): BuildMemoryStorage | null {
  return storage === undefined ? resolveBrowserStorage() : storage;
}

const ZERO_COUNTS: Record<PatchCompatibilitySectionStatus, number> = {
  clean: 0,
  patched: 0,
  fallback: 0,
  unavailable: 0,
};
const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v < Infinity;
const isSafeKey = (k: unknown): k is string =>
  isStr(k) && Boolean(k) && k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
const isStatus = (v: unknown): v is PatchCompatibilitySectionStatus =>
  isStr(v) && Object.hasOwn(ZERO_COUNTS, v);
const cmpIso = (a: unknown, b: unknown): number => {
  const as = isStr(a) ? a : '';
  const bs = isStr(b) ? b : '';
  return (Date.parse(as) || 0) - (Date.parse(bs) || 0) || (as < bs ? -1 : as > bs ? 1 : 0);
};

function isLookupProfile(v: unknown): v is Record<string, unknown> & {
  build: string;
  lastSeenIso: string;
} {
  return isObj(v) && isStr(v.build) && Boolean(v.build) && isStr(v.lastSeenIso);
}

export function buildMemoryKey(build: string, fmsaveVersion: string): string {
  return `${build || 'unknown'}::${fmsaveVersion || 'unknown'}`;
}

export function loadFm27BuildMemory(
  storage: BuildMemoryStorage | null | undefined = undefined,
): Fm27BuildMemory {
  const target = resolveTarget(storage);
  if (!target) return emptyMemory();
  try {
    const raw = target.getItem(FM27_BUILD_MEMORY_STORAGE_KEY);
    if (!raw) return emptyMemory();
    const parsed: unknown = JSON.parse(raw);
    if (!isObj(parsed) || parsed.schema !== SCHEMA || !isObj(parsed.profiles)) {
      return emptyMemory();
    }
    const profiles: Record<string, Fm27BuildProfile> = {};
    for (const k of Object.keys(parsed.profiles)) {
      const v = parsed.profiles[k];
      if (
        isSafeKey(k) &&
        isLookupProfile(v) &&
        v.lastSeenIso &&
        isStr(v.fmsaveVersion) &&
        isStr(v.layoutStatus) &&
        (v.layoutBase === null || isStr(v.layoutBase)) &&
        isStr(v.firstSeenIso) &&
        v.firstSeenIso &&
        isNum(v.seenCount) &&
        isNum(v.cleanCount) &&
        isNum(v.patchedCount) &&
        isNum(v.fallbackCount) &&
        isNum(v.unavailableCount)
      ) {
        const sections: Record<string, Fm27BuildSectionMemory> = {};
        if (isObj(v.sections)) {
          for (const sk of Object.keys(v.sections)) {
            const sv = v.sections[sk];
            if (
              isSafeKey(sk) &&
              isObj(sv) &&
              isSafeKey(sv.id) &&
              isStr(sv.label) &&
              isStatus(sv.status) &&
              isNum(sv.fallbacks) &&
              isStr(sv.lastSeenIso)
            ) {
              sections[sk] = {
                id: sv.id,
                label: sv.label,
                status: sv.status,
                fallbacks: sv.fallbacks,
                lastSeenIso: sv.lastSeenIso,
              };
            }
          }
        }
        profiles[k] = {
          build: v.build,
          fmsaveVersion: v.fmsaveVersion,
          layoutStatus: v.layoutStatus,
          layoutBase: v.layoutBase,
          firstSeenIso: v.firstSeenIso,
          lastSeenIso: v.lastSeenIso,
          seenCount: v.seenCount,
          cleanCount: v.cleanCount,
          patchedCount: v.patchedCount,
          fallbackCount: v.fallbackCount,
          unavailableCount: v.unavailableCount,
          sections,
        };
      }
    }
    return { schema: SCHEMA, profiles };
  } catch {
    return emptyMemory();
  }
}

export function saveFm27BuildMemory(
  memory: Fm27BuildMemory,
  storage: BuildMemoryStorage | null | undefined = undefined,
): boolean {
  const target = resolveTarget(storage);
  const result = writeJsonStorage(FM27_BUILD_MEMORY_STORAGE_KEY, memory, target);
  if (!result.ok) {
    emitStorageQuotaWarning({
      storeKey: FM27_BUILD_MEMORY_STORAGE_KEY,
      featureLabel: 'FM27 build memory',
      quotaExceeded: result.quotaExceeded,
    });
  }
  return result.ok;
}

export function clearFm27BuildMemory(
  storage: BuildMemoryStorage | null | undefined = undefined,
): boolean {
  const target = resolveTarget(storage);
  if (!target) return false;
  try {
    target.removeItem(FM27_BUILD_MEMORY_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function getFm27BuildProfile(
  build: string,
  fmsaveVersion = 'unknown',
  storage: BuildMemoryStorage | null | undefined = undefined,
): Fm27BuildProfile | null {
  if (!build) return null;
  const { profiles } = loadFm27BuildMemory(storage);
  const exact = profiles[buildMemoryKey(build, fmsaveVersion)];
  if (isLookupProfile(exact)) return exact;

  const sameBuildKeys = Object.keys(profiles)
    .filter((k) => isLookupProfile(profiles[k]) && profiles[k].build === build)
    .sort(
      (ka, kb) => cmpIso(profiles[kb].lastSeenIso, profiles[ka].lastSeenIso) || (ka < kb ? -1 : 1),
    );
  return profiles[sameBuildKeys[0]] ?? null;
}

export function recordFm27BuildRun(
  payload: PatchDiagnosticPayload | null | undefined,
  storage: BuildMemoryStorage | null | undefined = undefined,
): Fm27BuildProfile | null {
  const meta = payload?.meta ?? {};
  const compat = meta.patchCompatibility ?? null;
  if (!compat?.detectedBuild) return null;

  const build = compat.detectedBuild;
  const fmsaveVersion = meta.fmsaveVersion || 'unknown';
  const key = buildMemoryKey(build, fmsaveVersion);
  const memory = loadFm27BuildMemory(storage);
  const existing = memory.profiles[key] ?? null;
  const now = new Date().toISOString();

  const currentSections = Array.isArray(compat.sections) ? compat.sections : [];
  const sections: Record<string, Fm27BuildSectionMemory> = {
    ...(existing?.sections ?? {}),
  };
  const counts = { ...ZERO_COUNTS };
  for (const section of currentSections) {
    if (!isSafeKey(section.id) || !isStatus(section.status)) continue;
    counts[section.status] += 1;
    sections[section.id] = {
      id: section.id,
      label: section.label,
      status: section.status,
      fallbacks: section.fallbacks ?? 0,
      lastSeenIso: now,
    };
  }

  const profile: Fm27BuildProfile = {
    build,
    fmsaveVersion,
    layoutStatus: compat.layoutStatus,
    layoutBase: compat.layoutBase,
    firstSeenIso: existing?.firstSeenIso ?? now,
    lastSeenIso: now,
    seenCount: (existing?.seenCount ?? 0) + 1,
    cleanCount: counts.clean,
    patchedCount: counts.patched,
    fallbackCount: counts.fallback,
    unavailableCount: counts.unavailable,
    sections,
  };
  memory.profiles[key] = profile;
  const keys = Object.keys(memory.profiles);
  if (keys.length > MAX_FM27_BUILD_PROFILES) {
    keys.sort(
      (ka, kb) =>
        cmpIso(memory.profiles[ka].lastSeenIso, memory.profiles[kb].lastSeenIso) ||
        (ka === key ? 1 : kb === key ? -1 : ka < kb ? -1 : 1),
    );
    for (let i = 0; i < keys.length - MAX_FM27_BUILD_PROFILES; i += 1) {
      delete memory.profiles[keys[i]];
    }
  }
  saveFm27BuildMemory(memory, storage);
  return profile;
}
