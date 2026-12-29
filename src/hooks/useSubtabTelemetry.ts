/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import {
  captureEvent,
  registerTelemetryTestResetHook,
  type WorkspaceSubtabValue,
  type WorkspaceSubtabWorkspaceValue,
} from '../utils/telemetry';

import {
  advanceTacticsMountRequestId,
  getTacticsMountRequestKey,
  resetTacticsMountRequestIdForTests,
} from '../utils/navigationUrl';

export { advanceTacticsMountRequestId, getTacticsMountRequestKey };

const UNTRACKED = Symbol('untracked');
const MAX_EMITTED_MOUNT_KEYS = 256;
const emittedMountRequestKeys = new Set<string>();

function recordEmittedMountRequestKey(key: string): void {
  if (emittedMountRequestKeys.has(key)) return;
  if (emittedMountRequestKeys.size >= MAX_EMITTED_MOUNT_KEYS) {
    const oldest = emittedMountRequestKeys.values().next().value;
    if (oldest !== undefined) {
      emittedMountRequestKeys.delete(oldest);
    }
  }
  emittedMountRequestKeys.add(key);
}

export function resetSubtabTelemetryForTests(): void {
  emittedMountRequestKeys.clear();
  resetTacticsMountRequestIdForTests();
}

registerTelemetryTestResetHook(resetSubtabTelemetryForTests);

export type UseSubtabTelemetryOptions<T extends string> =
  | {
      workspace: WorkspaceSubtabWorkspaceValue;
      activeSubtab: T & WorkspaceSubtabValue;
      emitOnMount?: boolean;
      mountRequestKey?: string | null;
      emit?: undefined;
    }
  | {
      workspace?: undefined;
      activeSubtab: T;
      emitOnMount?: boolean;
      mountRequestKey?: string | null;
      emit: (subtab: T) => void;
    };

/**
 * Tracks workspace sub-tab views inside a StrictMode-safe `useEffect` guarded
 * by a ref (never inside a React state updater).
 *
 * When `emitOnMount` is `true` (e.g. explicit `externalViewRequest`,
 * `externalShortlistDrilldown`, or non-default `initialSubTab`), the initial
 * sub-tab emits once on mount. When `mountRequestKey` is supplied, emitted
 * keys are tracked in a bounded module-level registry so remounting a
 * workspace with the same request key emits at most once. Otherwise the ref is
 * seeded with the initial sub-tab so default workspace mounts stay silent.
 */
export function useSubtabTelemetry<T extends string>(options: UseSubtabTelemetryOptions<T>): void {
  const { activeSubtab, emitOnMount = false, mountRequestKey = null } = options;
  const shouldEmitOnMount =
    emitOnMount && (!mountRequestKey || !emittedMountRequestKeys.has(mountRequestKey));
  const lastTrackedRef = useRef<T | typeof UNTRACKED>(shouldEmitOnMount ? UNTRACKED : activeSubtab);
  const emitSubtab =
    options.emit ??
    ((subtab: T) => {
      captureEvent('workspace_subtab_viewed', {
        workspace: options.workspace,
        subtab: subtab as WorkspaceSubtabValue,
      });
    });
  const emitRef = useRef(emitSubtab);
  emitRef.current = emitSubtab;

  useEffect(() => {
    if (lastTrackedRef.current === activeSubtab) return;
    if (
      lastTrackedRef.current === UNTRACKED &&
      mountRequestKey &&
      emittedMountRequestKeys.has(mountRequestKey)
    ) {
      lastTrackedRef.current = activeSubtab;
      return;
    }
    if (mountRequestKey) {
      recordEmittedMountRequestKey(mountRequestKey);
    }
    lastTrackedRef.current = activeSubtab;
    emitRef.current(activeSubtab);
  }, [activeSubtab, mountRequestKey]);
}
