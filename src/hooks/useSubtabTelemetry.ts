/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import {
  captureEvent,
  type WorkspaceSubtabValue,
  type WorkspaceSubtabWorkspaceValue,
} from '../utils/telemetry';

const UNTRACKED = Symbol('untracked');

export type UseSubtabTelemetryOptions<T extends string> =
  | {
      workspace: WorkspaceSubtabWorkspaceValue;
      activeSubtab: T & WorkspaceSubtabValue;
      emitOnMount?: boolean;
      emit?: undefined;
    }
  | {
      workspace?: undefined;
      activeSubtab: T;
      emitOnMount?: boolean;
      emit: (subtab: T) => void;
    };

/**
 * Tracks workspace sub-tab views inside a StrictMode-safe `useEffect` guarded
 * by a ref (never inside a React state updater).
 *
 * When `emitOnMount` is `true` (e.g. explicit `externalViewRequest`,
 * `externalShortlistDrilldown`, or non-default `initialSubTab`), the initial
 * sub-tab emits once on mount. Otherwise the ref is seeded with the initial
 * sub-tab so default workspace mounts stay silent.
 */
export function useSubtabTelemetry<T extends string>(options: UseSubtabTelemetryOptions<T>): void {
  const { activeSubtab, emitOnMount = false } = options;
  const lastTrackedRef = useRef<T | typeof UNTRACKED>(emitOnMount ? UNTRACKED : activeSubtab);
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
    lastTrackedRef.current = activeSubtab;
    emitRef.current(activeSubtab);
  }, [activeSubtab]);
}
