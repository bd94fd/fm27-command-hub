/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef } from 'react';
import type { DeepJourneyReport } from '../services/saveCache';
import type { DecodedFmSavePayload, HydratedSaveState } from '../utils/fmSaveHydrator';
import type {
  FmSaveImport,
  FmSaveImportControllerOverrides,
  FmSaveImportDeps,
  InterimRollbackReason,
  PreSyncBaseline,
} from './fmSaveImportRuntime';

export type {
  FmSaveImport,
  FmSaveImportControllerOverrides,
  FmSaveImportDeps,
  InterimRollbackReason,
  PreSyncBaseline,
};

/**
 * Turns a decoded .fm payload into app state.
 * Defers loading the save-import controller runtime until a save is decoded.
 */
export function useFmSaveImport(deps: FmSaveImportDeps): FmSaveImport {
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const preSyncBaselineRef = useRef<PreSyncBaseline | null>(null);
  const ownJourneyPromiseRef = useRef<Promise<DeepJourneyReport | null> | null>(null);
  const latestJourneyPromiseRef = deps.journeyPromiseRef ?? ownJourneyPromiseRef;
  const importEpochRef = useRef(0);
  const controllerRef = useRef<FmSaveImport | null>(null);
  const controllerPromiseRef = useRef<Promise<FmSaveImport> | null>(null);

  const ensureController = useCallback(() => {
    if (controllerRef.current) {
      return Promise.resolve(controllerRef.current);
    }
    if (!controllerPromiseRef.current) {
      controllerPromiseRef.current = import('./fmSaveImportRuntime').then(
        ({ createFmSaveImportController }) => {
          const controller = createFmSaveImportController(
            depsRef,
            preSyncBaselineRef,
            latestJourneyPromiseRef,
            importEpochRef,
          );
          controllerRef.current = controller;
          return controller;
        },
      );
    }
    return controllerPromiseRef.current;
  }, [latestJourneyPromiseRef]);

  const applyDecodedSave = useCallback(
    async (
      decoded: DecodedFmSavePayload,
      options?: { isInterimCheckpoint?: boolean; benchmarkId?: string },
    ): Promise<HydratedSaveState> => {
      const controller = await ensureController();
      return controller.applyDecodedSave(decoded, options);
    },
    [ensureController],
  );

  const rollbackInterimSave = useCallback((reason: InterimRollbackReason = 'cancel'): boolean => {
    if (controllerRef.current) {
      return controllerRef.current.rollbackInterimSave(reason);
    }
    importEpochRef.current += 1;
    return false;
  }, []);

  return {
    applyDecodedSave,
    rollbackInterimSave,
    preSyncBaselineRef,
    latestJourneyPromiseRef,
  };
}
