/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * One compare tray for the whole app, so a current squad member and a scouted
 * target can sit side by side in the same 3-slot comparison.
 */

import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  isTargetInCompareTray,
  normalizeCompareTrayEntries,
  toggleCompareTrayEntry,
  type CompareTrayToggleResult,
} from '../utils/compareTray';
import type { AnalyticsEventName, AnalyticsEventProperties } from '../utils/telemetry';
import { useWorkspaceSession } from './WorkspaceSessionContext';

function emitCompareTrayEvent<E extends AnalyticsEventName>(
  event: E,
  properties?: AnalyticsEventProperties[E],
): void {
  void import('../utils/telemetry').then(({ captureEvent }) => {
    captureEvent(event, properties);
  });
}

export interface CompareTrayActionsValue {
  setOpen: (open: boolean) => void;
  isInTray: (uid: number) => boolean;
  toggle: (target: RecruitmentTarget) => CompareTrayToggleResult;
  setTargets: (nextTargets: RecruitmentTarget[]) => void;
  openTargetComparison: (target: RecruitmentTarget) => void;
  clear: () => void;
}

export interface CompareTrayContextValue extends CompareTrayActionsValue {
  targets: RecruitmentTarget[];
  isOpen: boolean;
}

const CompareTrayActionsContext = createContext<CompareTrayActionsValue | null>(null);
const CompareTrayTargetsContext = createContext<RecruitmentTarget[] | null>(null);
const CompareTrayOpenContext = createContext<boolean | null>(null);

export const CompareTrayProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { clubKey, sessionResetNonce } = useWorkspaceSession();
  const [targets, setTargetsState] = useState<RecruitmentTarget[]>([]);
  const [isOpen, setOpenState] = useState(false);
  // Mirrors `targets` and `isOpen` so actions can read latest state synchronously.
  const targetsRef = useRef<RecruitmentTarget[]>(targets);
  const isOpenRef = useRef<boolean>(isOpen);
  const lastSessionKeyRef = useRef<string>(`${clubKey}::${sessionResetNonce}`);

  const setOpen = (open: boolean) => {
    if (open && !isOpenRef.current && targetsRef.current.length > 0) {
      emitCompareTrayEvent('compare_sheet_opened', {
        surface: 'compare_tray',
        player_count: targetsRef.current.length,
      });
    }
    isOpenRef.current = open;
    setOpenState(open);
  };

  const resetTray = () => {
    targetsRef.current = [];
    setTargetsState([]);
    setOpen(false);
  };

  const actionsValue = useMemo<CompareTrayActionsValue>(() => {
    const setTargets = (nextTargets: RecruitmentTarget[]) => {
      const normalized = normalizeCompareTrayEntries(nextTargets);
      targetsRef.current = normalized;
      setTargetsState(normalized);
      if (normalized.length === 0) {
        setOpen(false);
      }
    };
    return {
      setOpen,
      isInTray: (uid: number) => isTargetInCompareTray(targetsRef.current, uid),
      toggle: (target: RecruitmentTarget): CompareTrayToggleResult => {
        const outcome = toggleCompareTrayEntry(targetsRef.current, target);
        if (outcome.result === 'full') {
          emitCompareTrayEvent('compare_tray_full_rejected', {
            tray_count: targetsRef.current.length,
          });
          return 'full';
        }
        targetsRef.current = outcome.targets;
        setTargetsState(outcome.targets);
        if (outcome.result === 'added') {
          emitCompareTrayEvent('compare_tray_player_added', {
            tray_count: outcome.targets.length,
          });
        } else if (outcome.result === 'removed') {
          emitCompareTrayEvent('compare_tray_player_removed', {
            tray_count: outcome.targets.length,
          });
          if (outcome.targets.length === 0) {
            setOpen(false);
          }
        }
        return outcome.result;
      },
      setTargets,
      openTargetComparison: (target: RecruitmentTarget) => {
        setTargets([target]);
        setOpen(true);
      },
      clear: () => {
        const clearedCount = targetsRef.current.length;
        resetTray();
        if (clearedCount > 0) {
          emitCompareTrayEvent('compare_tray_cleared', {
            cleared_count: clearedCount,
          });
        }
      },
    };
  }, []);

  useEffect(() => {
    const nextSessionKey = `${clubKey}::${sessionResetNonce}`;
    if (lastSessionKeyRef.current !== nextSessionKey) {
      lastSessionKeyRef.current = nextSessionKey;
      resetTray();
    }
  }, [clubKey, sessionResetNonce]);

  return (
    <CompareTrayActionsContext value={actionsValue}>
      <CompareTrayTargetsContext value={targets}>
        <CompareTrayOpenContext value={isOpen}>{children}</CompareTrayOpenContext>
      </CompareTrayTargetsContext>
    </CompareTrayActionsContext>
  );
};

function requireTrayContext<T>(value: T | null, hookName: string): T {
  if (value === null) {
    throw new Error(`${hookName} must be used inside a CompareTrayProvider`);
  }
  return value;
}

export function useOptionalCompareTrayActions(): CompareTrayActionsValue | null {
  return useContext(CompareTrayActionsContext);
}

export function useCompareTrayActions(): CompareTrayActionsValue {
  return requireTrayContext(useContext(CompareTrayActionsContext), 'useCompareTrayActions');
}

export function useOptionalCompareTrayTargets(): RecruitmentTarget[] | null {
  return useContext(CompareTrayTargetsContext);
}

export function useCompareTrayTargets(): RecruitmentTarget[] {
  return requireTrayContext(useContext(CompareTrayTargetsContext), 'useCompareTrayTargets');
}

export function useCompareTrayOpen(): boolean {
  return requireTrayContext(useContext(CompareTrayOpenContext), 'useCompareTrayOpen');
}

export function useOptionalCompareTray(): CompareTrayContextValue | null {
  const actions = useContext(CompareTrayActionsContext);
  const targets = useContext(CompareTrayTargetsContext);
  const isOpen = useContext(CompareTrayOpenContext);
  return useMemo(() => {
    if (!actions || targets === null || isOpen === null) return null;
    return {
      targets,
      isOpen,
      ...actions,
    };
  }, [actions, targets, isOpen]);
}

export function useCompareTray(): CompareTrayContextValue {
  return requireTrayContext(useOptionalCompareTray(), 'useCompareTray');
}
