/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, useState } from 'react';
import type { DeepJourneyReport } from '../services/saveCache';
import type { DecodedFmSavePayload, HydratedSaveState } from '../utils/fmSaveHydrator';
import { createLazyModuleLoader } from '../utils/lazyModuleCache';
import type {
  ApplyDecodedSaveOptions,
  DeferredFmSaveTelemetry,
  FmSaveImport,
  FmSaveImportControllerOverrides,
  FmSaveImportDeps,
  InterimRollbackReason,
  PartialRecoveryPreview,
  PreSyncBaseline,
} from './fmSaveImportRuntime';

export type {
  ApplyDecodedSaveOptions,
  DeferredFmSaveTelemetry,
  FmSaveImport,
  FmSaveImportControllerOverrides,
  FmSaveImportDeps,
  InterimRollbackReason,
  PartialRecoveryPreview,
  PreSyncBaseline,
};

const defaultLoadFmSaveImportRuntime = () => import('./fmSaveImportRuntime');

export interface UseFmSaveImportOptions {
  /** Optional test hook to override lazy loading of the save-import runtime module. */
  loadRuntime?: () => Promise<typeof import('./fmSaveImportRuntime')>;
}

/**
 * Turns a decoded .fm payload into app state.
 * Defers loading the save-import controller runtime until a save is decoded.
 */
export function useFmSaveImport(
  deps: FmSaveImportDeps,
  options?: UseFmSaveImportOptions,
): FmSaveImport {
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const preSyncBaselineRef = useRef<PreSyncBaseline | null>(null);
  const ownJourneyPromiseRef = useRef<Promise<DeepJourneyReport | null> | null>(null);
  const latestJourneyPromiseRef = deps.journeyPromiseRef ?? ownJourneyPromiseRef;
  const importEpochRef = useRef(0);
  const controllerRef = useRef<FmSaveImport | null>(null);
  const loadRuntimeRef = useRef(options?.loadRuntime ?? defaultLoadFmSaveImportRuntime);
  loadRuntimeRef.current = options?.loadRuntime ?? defaultLoadFmSaveImportRuntime;

  const [controllerLoader] = useState(() =>
    createLazyModuleLoader(
      () =>
        loadRuntimeRef.current().then(({ createFmSaveImportController }) => {
          const controller = createFmSaveImportController(
            depsRef,
            preSyncBaselineRef,
            latestJourneyPromiseRef,
            importEpochRef,
          );
          controllerRef.current = controller;
          return controller;
        }),
      'useFmSaveImport:fmSaveImportRuntime',
    ),
  );

  const ensureController = useCallback(() => {
    if (controllerRef.current) {
      return Promise.resolve(controllerRef.current);
    }
    return controllerLoader.load();
  }, [controllerLoader]);

  const applyDecodedSave = useCallback(
    async (
      decoded: DecodedFmSavePayload,
      options?: ApplyDecodedSaveOptions,
    ): Promise<HydratedSaveState> => {
      const callEpoch = importEpochRef.current;
      const controller = await ensureController();
      return controller.applyDecodedSave(decoded, {
        ...options,
        expectedImportEpoch: options?.expectedImportEpoch ?? callEpoch,
      });
    },
    [ensureController],
  );

  const rollbackInterimSave = useCallback(
    (reason: InterimRollbackReason = 'cancel'): boolean =>
      controllerRef.current
        ? controllerRef.current.rollbackInterimSave(reason)
        : ((importEpochRef.current += 1), false),
    [],
  );

  const confirmPartialRecovery = useCallback(
    (): boolean =>
      controllerRef.current
        ? controllerRef.current.confirmPartialRecovery()
        : ((importEpochRef.current += 1), false),
    [],
  );

  const resetImportBaseline = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.resetImportBaseline();
      return;
    }
    importEpochRef.current += 1;
    preSyncBaselineRef.current = null;
    depsRef.current.onRecoveryPreviewChange?.(null);
  }, []);

  const getImportEpoch = useCallback(() => importEpochRef.current, []);

  return {
    applyDecodedSave,
    rollbackInterimSave,
    confirmPartialRecovery,
    resetImportBaseline,
    getImportEpoch,
    preSyncBaselineRef,
    latestJourneyPromiseRef,
  };
}
