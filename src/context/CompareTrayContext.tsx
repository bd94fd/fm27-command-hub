/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * One compare tray for the whole app, so a current squad member and a scouted
 * target can sit side by side in the same 3-slot comparison.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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

export interface CompareTrayContextValue {
  targets: RecruitmentTarget[];
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  isInTray: (uid: number) => boolean;
  toggle: (target: RecruitmentTarget) => CompareTrayToggleResult;
  setTargets: (nextTargets: RecruitmentTarget[]) => void;
  openTargetComparison: (target: RecruitmentTarget) => void;
  clear: () => void;
}

const CompareTrayContext = createContext<CompareTrayContextValue | null>(null);

export const CompareTrayProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { clubKey, sessionResetNonce } = useWorkspaceSession();
  const [targets, setTargetsState] = useState<RecruitmentTarget[]>([]);
  const [isOpen, setOpen] = useState(false);
  // Mirrors `targets` so `toggle` can report the outcome synchronously.
  const targetsRef = useRef<RecruitmentTarget[]>(targets);
  const lastSessionKeyRef = useRef<string>(`${clubKey}::${sessionResetNonce}`);

  const toggle = useCallback((target: RecruitmentTarget): CompareTrayToggleResult => {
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
  }, []);

  const setTargets = useCallback((nextTargets: RecruitmentTarget[]) => {
    const normalized = normalizeCompareTrayEntries(nextTargets);
    targetsRef.current = normalized;
    setTargetsState(normalized);
    if (normalized.length === 0) {
      setOpen(false);
    }
  }, []);

  const openTargetComparison = useCallback(
    (target: RecruitmentTarget) => {
      setTargets([target]);
      setOpen(true);
    },
    [setTargets],
  );

  const resetTray = useCallback(() => {
    targetsRef.current = [];
    setTargetsState([]);
    setOpen(false);
  }, []);

  const clear = useCallback(() => {
    const clearedCount = targetsRef.current.length;
    resetTray();
    if (clearedCount > 0) {
      emitCompareTrayEvent('compare_tray_cleared', {
        cleared_count: clearedCount,
      });
    }
  }, [resetTray]);

  useEffect(() => {
    const nextSessionKey = `${clubKey}::${sessionResetNonce}`;
    if (lastSessionKeyRef.current !== nextSessionKey) {
      lastSessionKeyRef.current = nextSessionKey;
      resetTray();
    }
  }, [clubKey, sessionResetNonce, resetTray]);

  const value = useMemo<CompareTrayContextValue>(
    () => ({
      targets,
      isOpen,
      setOpen,
      isInTray: (uid: number) => isTargetInCompareTray(targets, uid),
      toggle,
      setTargets,
      openTargetComparison,
      clear,
    }),
    [targets, isOpen, toggle, setTargets, openTargetComparison, clear],
  );

  return <CompareTrayContext.Provider value={value}>{children}</CompareTrayContext.Provider>;
};

export function useOptionalCompareTray(): CompareTrayContextValue | null {
  return useContext(CompareTrayContext);
}

export function useCompareTray(): CompareTrayContextValue {
  const context = useContext(CompareTrayContext);
  if (!context) {
    throw new Error('useCompareTray must be used inside a CompareTrayProvider');
  }
  return context;
}
