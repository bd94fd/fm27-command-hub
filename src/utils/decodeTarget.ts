import { resolveBrowserStorage, type StorageLike } from './browserStorage';

export type DecodeTarget = 'local' | 'server';

export const DECODE_TARGET_STORAGE_KEY = 'fm27_decode_target_v1';

export function clearDecodeTarget(
  storage: Pick<StorageLike, 'removeItem'> | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(DECODE_TARGET_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function isMobileUserAgent(userAgent: string | undefined | null): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent || '');
}

export function defaultDecodeTarget(isMobile: boolean): DecodeTarget {
  return isMobile ? 'local' : 'server';
}

export function isExplicitDecodeTarget(storedValue: unknown): storedValue is DecodeTarget {
  return storedValue === 'local' || storedValue === 'server';
}

export function readStoredDecodeTarget(
  storage: Pick<StorageLike, 'getItem'> | null = resolveBrowserStorage(),
): DecodeTarget | null {
  if (!storage) return null;
  try {
    const stored = storage.getItem(DECODE_TARGET_STORAGE_KEY);
    return isExplicitDecodeTarget(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function writeStoredDecodeTarget(
  target: DecodeTarget,
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(DECODE_TARGET_STORAGE_KEY, target);
    return true;
  } catch {
    return false;
  }
}

export function resolveDecodeTargetState(
  storedValue: unknown,
  isMobile: boolean,
): { target: DecodeTarget; isExplicit: boolean } {
  if (isExplicitDecodeTarget(storedValue)) {
    return { target: storedValue, isExplicit: true };
  }
  return { target: defaultDecodeTarget(isMobile), isExplicit: false };
}

export function resolveDecodeTarget(storedValue: unknown, isMobile: boolean): DecodeTarget {
  return resolveDecodeTargetState(storedValue, isMobile).target;
}

export type DecoderPrewarmMode = 'none' | 'cache_only' | 'resident';

export function resolveDecoderPrewarmMode(params: {
  target: DecodeTarget;
  online: boolean;
  saveData?: boolean;
  effectiveType?: string;
  deviceMemoryGb?: number;
}): DecoderPrewarmMode {
  if (!params.online || params.saveData) return 'none';
  if (params.effectiveType === 'slow-2g' || params.effectiveType === '2g') {
    return 'none';
  }
  if (typeof params.deviceMemoryGb === 'number' && params.deviceMemoryGb < 4) {
    return 'cache_only';
  }
  if (params.target === 'server') {
    return 'cache_only';
  }
  return 'resident';
}

export function shouldPrewarmLocalDecoder(params: {
  target: DecodeTarget;
  online: boolean;
  saveData?: boolean;
  effectiveType?: string;
  deviceMemoryGb?: number;
}): boolean {
  return resolveDecoderPrewarmMode(params) !== 'none';
}
