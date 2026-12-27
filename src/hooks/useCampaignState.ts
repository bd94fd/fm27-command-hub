/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { loadTrackedScoutTargets, type FmHubPersistedState } from '../services/fmStorage';
import { feedback } from '../utils/feedbackBus';
import { createLazyModuleLoader } from '../utils/lazyModuleCache';
import type {
  CustomSetPieceRoutinesByCategory,
  MatchLogEntry,
  PlayerRecord,
  RecruitmentCase,
  ShortlistRecord,
  StaffRecord,
} from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import {
  campaignFromBackup,
  campaignPersistSnapshot,
  clearedCampaignState,
  duplicateTacticPreset as duplicateTacticPresetHelper,
  initialCampaignState,
  renameTacticPreset as renameTacticPresetHelper,
  restorePersistedCampaign,
  selectTacticPresetState,
  setCustomSlotsForShape,
  syncActiveTacticPreset,
  updateTacticPresetInstructions as updateTacticPresetInstructionsHelper,
  type CampaignPersistSnapshot,
  type CampaignState,
  type RestorePersistedCampaignOptions,
} from '../utils/campaignState';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type {
  CustomTacticPreset,
  PersistedCustomSlot,
  PersistedCustomSlotsByShape,
  PersistedImportedTrainingSchedule,
  PresetTeamInstructions,
} from '../services/fmStorage';

export interface SandboxTacticDraft {
  activeShape: FormationPresetKey;
  customSlots: PersistedCustomSlot[];
  customSlotsByShape: PersistedCustomSlotsByShape;
  customTacticPresets: CustomTacticPreset[];
  activeTacticPresetId: string;
  editCount: number;
}

export interface CampaignStateOwner {
  campaign: CampaignState;
  snapshot: CampaignPersistSnapshot;
  sandboxDraftChangeCount: number;
  commitSandboxDraft: () => void;
  discardSandboxDraft: () => void;
  /** A snapshot read back from storage: a field it does not carry keeps what is on screen. */
  restoreSnapshot: (saved: FmHubPersistedState, options?: RestorePersistedCampaignOptions) => void;
  /** A backup file is a whole campaign, so it replaces the squad, tracked targets, and save outright. */
  restoreBackup: (imported: FmHubPersistedState, trackedTargets?: RecruitmentTarget[]) => void;
  enterDemoMode: (next: CampaignState) => void;
  exitDemoMode: () => void;
  clearCampaign: () => void;
  setIsDemoMode: Dispatch<SetStateAction<boolean>>;
  setPlayers: Dispatch<SetStateAction<PlayerRecord[]>>;
  setMatches: Dispatch<SetStateAction<MatchLogEntry[]>>;
  setStaff: Dispatch<SetStateAction<StaffRecord[]>>;
  setRecruitmentCases: Dispatch<SetStateAction<RecruitmentCase[]>>;
  setShortlists: Dispatch<SetStateAction<ShortlistRecord[]>>;
  setTrackedTargets: Dispatch<SetStateAction<RecruitmentTarget[]>>;
  setSaveDate: Dispatch<SetStateAction<string>>;
  setNextFixture: Dispatch<SetStateAction<string>>;
  setLeagueStandingSub: Dispatch<SetStateAction<string>>;
  setWageSpend: Dispatch<SetStateAction<string>>;
  setBalance: Dispatch<SetStateAction<string>>;
  setClubName: Dispatch<SetStateAction<string | undefined>>;
  setHydratedFmSave: Dispatch<SetStateAction<HydratedSaveState | null>>;
  setActiveShape: Dispatch<SetStateAction<FormationPresetKey>>;
  setCustomSlots: Dispatch<SetStateAction<PersistedCustomSlot[]>>;
  setCustomSlotsByShape: Dispatch<SetStateAction<PersistedCustomSlotsByShape>>;
  selectTacticPreset: (presetId: string) => void;
  renameTacticPreset: (presetId: string, nextName: string) => void;
  duplicateTacticPreset: (sourcePresetId: string, customName?: string) => void;
  updateTacticPresetInstructions: (
    presetId: string,
    update: { mentality?: string; teamInstructions?: PresetTeamInstructions },
  ) => void;
  setCustomSetPieceRoutines: Dispatch<SetStateAction<CustomSetPieceRoutinesByCategory | undefined>>;
  setImportedTrainingSchedule: Dispatch<SetStateAction<PersistedImportedTrainingSchedule | null>>;
  setApplyToAnalystOnly: Dispatch<SetStateAction<boolean>>;
}

/**
 * The campaign state owner. The squad, match log, staff, recruitment lists,
 * header labels and the decoded save change together, so one hook holds them
 * and offers three whole-campaign writes — restore a snapshot, restore a
 * backup, clear everything — instead of each caller setting fifteen fields.
 */
const resolveStateAction = <T>(next: SetStateAction<T>, prev: T): T =>
  typeof next === 'function' ? (next as (prev: T) => T)(prev) : next;

const cloneSlots = (slots: PersistedCustomSlot[]): PersistedCustomSlot[] =>
  slots.map((s) => ({ ...s }));

const crossTabSyncLoader = createLazyModuleLoader(
  () => import('../services/crossTabSync'),
  'useCampaignState:crossTabSync',
);

export function useCampaignState(): CampaignStateOwner {
  const [opening] = useState(initialCampaignState);
  const [players, setPlayers] = useState<PlayerRecord[]>(opening.players);
  const [matches, setMatches] = useState<MatchLogEntry[]>(opening.matches);
  const [staff, setStaff] = useState<StaffRecord[]>(opening.staff);
  const [recruitmentCases, setRecruitmentCases] = useState<RecruitmentCase[]>(
    opening.recruitmentCases,
  );
  const [shortlists, setShortlists] = useState<ShortlistRecord[]>(opening.shortlists);
  const [trackedTargets, setTrackedTargets] = useState<RecruitmentTarget[]>(() =>
    loadTrackedScoutTargets(),
  );

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;
    void crossTabSyncLoader
      .load()
      .then(({ subscribeCrossTabStore }) => {
        if (!active) return;
        unsubscribe = subscribeCrossTabStore('trackedTargets', () => {
          if (campaignRef.current.isDemoMode) return;
          setTrackedTargets(loadTrackedScoutTargets());
          feedback.info('Shortlist updated from another tab.');
        });
      })
      .catch(() => {
        // Non-fatal if cross-tab coordinator chunk fails to load
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
  const [saveDate, setSaveDate] = useState<string>(opening.saveDate);
  const [nextFixture, setNextFixture] = useState<string>(opening.nextFixture);
  const [leagueStandingSub, setLeagueStandingSub] = useState<string>(opening.leagueStandingSub);
  const [wageSpend, setWageSpend] = useState<string>(opening.wageSpend);
  const [balance, setBalance] = useState<string>(opening.balance);
  const [clubName, setClubNameRaw] = useState<string | undefined>(opening.clubName);
  const [hydratedFmSave, setHydratedFmSaveRaw] = useState<HydratedSaveState | null>(
    opening.hydratedFmSave,
  );
  const [activeShape, setActiveShapeRaw] = useState<FormationPresetKey>(opening.activeShape);
  const [customSlots, setCustomSlotsRaw] = useState<PersistedCustomSlot[]>(opening.customSlots);
  const [customSlotsByShape, setCustomSlotsByShapeRaw] = useState<PersistedCustomSlotsByShape>(
    opening.customSlotsByShape,
  );
  const [customTacticPresets, setCustomTacticPresetsRaw] = useState<CustomTacticPreset[]>(
    opening.customTacticPresets,
  );
  const [activeTacticPresetId, setActiveTacticPresetIdRaw] = useState<string>(
    opening.activeTacticPresetId,
  );
  const [customSetPieceRoutines, setCustomSetPieceRoutines] = useState<
    CustomSetPieceRoutinesByCategory | undefined
  >(opening.customSetPieceRoutines);
  const [importedTrainingSchedule, setImportedTrainingSchedule] =
    useState<PersistedImportedTrainingSchedule | null>(opening.importedTrainingSchedule);
  const [applyToAnalystOnly, setApplyToAnalystOnlyRaw] = useState<boolean>(
    opening.applyToAnalystOnly,
  );
  const [sandboxDraft, setSandboxDraft] = useState<SandboxTacticDraft | null>(null);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(opening.isDemoMode);

  const activeDraft = applyToAnalystOnly ? sandboxDraft : null;
  const effectiveActiveShape = activeDraft ? activeDraft.activeShape : activeShape;
  const effectiveCustomSlots = activeDraft ? activeDraft.customSlots : customSlots;
  const effectiveCustomSlotsByShape = activeDraft
    ? activeDraft.customSlotsByShape
    : customSlotsByShape;
  const effectiveCustomTacticPresets = activeDraft
    ? activeDraft.customTacticPresets
    : customTacticPresets;
  const effectiveActiveTacticPresetId = activeDraft
    ? activeDraft.activeTacticPresetId
    : activeTacticPresetId;
  const sandboxDraftChangeCount = activeDraft ? activeDraft.editCount : 0;

  const campaign = useMemo<CampaignState>(
    () => ({
      players,
      matches,
      staff,
      recruitmentCases,
      shortlists,
      trackedTargets,
      saveDate,
      nextFixture,
      leagueStandingSub,
      wageSpend,
      balance,
      clubName,
      hydratedFmSave,
      activeShape: effectiveActiveShape,
      customSlots: effectiveCustomSlots,
      customSlotsByShape: effectiveCustomSlotsByShape,
      customTacticPresets: effectiveCustomTacticPresets,
      activeTacticPresetId: effectiveActiveTacticPresetId,
      ...(customSetPieceRoutines ? { customSetPieceRoutines } : {}),
      importedTrainingSchedule,
      applyToAnalystOnly,
      isDemoMode,
    }),
    [
      players,
      matches,
      staff,
      recruitmentCases,
      shortlists,
      trackedTargets,
      saveDate,
      nextFixture,
      leagueStandingSub,
      wageSpend,
      balance,
      clubName,
      hydratedFmSave,
      effectiveActiveShape,
      effectiveCustomSlots,
      effectiveCustomSlotsByShape,
      effectiveCustomTacticPresets,
      effectiveActiveTacticPresetId,
      customSetPieceRoutines,
      importedTrainingSchedule,
      applyToAnalystOnly,
      isDemoMode,
    ],
  );

  // Committed tactical state ref for initializing/discarding sandbox drafts cleanly.
  const committedTactics = {
    activeShape,
    customSlots,
    customSlotsByShape,
    customTacticPresets,
    activeTacticPresetId,
  };
  const committedTacticsRef = useRef(committedTactics);
  committedTacticsRef.current = committedTactics;

  const sandboxDraftRef = useRef(sandboxDraft);
  sandboxDraftRef.current = sandboxDraft;

  // Monotonic epoch incremented on club switches, save loads, and full campaign
  // replacements so stale sandbox Undo toasts cannot restore an old club's draft.
  const sandboxContextEpochRef = useRef(0);

  // The write callbacks are stable, so they read the newest campaign through a ref.
  const campaignRef = useRef(campaign);
  campaignRef.current = campaign;

  const buildSandboxBaseline = useCallback((): SandboxTacticDraft => {
    const committed = committedTacticsRef.current;
    return {
      activeShape: committed.activeShape,
      customSlots: cloneSlots(committed.customSlots),
      customSlotsByShape: Object.fromEntries(
        Object.entries(committed.customSlotsByShape).map(([k, v]) => [
          k,
          Array.isArray(v) ? cloneSlots(v) : [],
        ]),
      ) as PersistedCustomSlotsByShape,
      customTacticPresets: committed.customTacticPresets.map((p) => ({
        ...p,
        slots: cloneSlots(p.slots),
        teamInstructions: p.teamInstructions
          ? {
              inPossession: [...p.teamInstructions.inPossession],
              inTransition: [...p.teamInstructions.inTransition],
              outOfPossession: [...p.teamInstructions.outOfPossession],
            }
          : undefined,
      })),
      activeTacticPresetId: committed.activeTacticPresetId,
      editCount: 0,
    };
  }, []);

  const applyTactics = useCallback(
    (
      tactics: Pick<
        CampaignState,
        | 'activeShape'
        | 'customSlots'
        | 'customSlotsByShape'
        | 'customTacticPresets'
        | 'activeTacticPresetId'
      >,
    ) => {
      setActiveShapeRaw(tactics.activeShape);
      setCustomSlotsRaw(tactics.customSlots);
      setCustomSlotsByShapeRaw(tactics.customSlotsByShape);
      setCustomTacticPresetsRaw(tactics.customTacticPresets);
      setActiveTacticPresetIdRaw(tactics.activeTacticPresetId);
    },
    [],
  );

  const patchSandboxDraft = useCallback(
    (updater: (base: SandboxTacticDraft) => Partial<SandboxTacticDraft>, countEdit = true) => {
      setSandboxDraft((prevDraft) => {
        const base = prevDraft ?? buildSandboxBaseline();
        return {
          ...base,
          ...updater(base),
          editCount: base.editCount + (countEdit ? 1 : 0),
        };
      });
    },
    [buildSandboxBaseline],
  );

  const setApplyToAnalystOnly = useCallback<Dispatch<SetStateAction<boolean>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current.applyToAnalystOnly;
      const next = Boolean(resolveStateAction(nextOrUpdater, current));
      if (next === current) return;
      if (!next) {
        const prior = sandboxDraftRef.current;
        setApplyToAnalystOnlyRaw(false);
        setSandboxDraft(null);
        if (prior && prior.editCount > 0) {
          const saved = structuredClone(prior);
          const expectedEpoch = sandboxContextEpochRef.current;
          const expectedClubName = campaignRef.current.clubName;
          const expectedSave = campaignRef.current.hydratedFmSave;
          feedback.undo(
            `Exited sandbox and discarded ${saved.editCount} draft ${saved.editCount === 1 ? 'edit' : 'edits'}`,
            () => {
              if (
                sandboxContextEpochRef.current !== expectedEpoch ||
                campaignRef.current.clubName !== expectedClubName ||
                campaignRef.current.hydratedFmSave !== expectedSave
              ) {
                return;
              }
              setApplyToAnalystOnlyRaw(true);
              setSandboxDraft(saved);
            },
          );
        }
        return;
      }
      setApplyToAnalystOnlyRaw(true);
      setSandboxDraft(buildSandboxBaseline());
    },
    [buildSandboxBaseline],
  );

  const commitSandboxDraft = useCallback(() => {
    const draft = sandboxDraftRef.current;
    if (!draft) return;
    applyTactics(draft);
    setSandboxDraft({ ...draft, editCount: 0 });
  }, [applyTactics]);

  const discardSandboxDraft = useCallback(() => {
    const active = campaignRef.current.applyToAnalystOnly;
    const prior = sandboxDraftRef.current;
    setSandboxDraft(active ? buildSandboxBaseline() : null);
    if (!active || !prior || prior.editCount === 0) return;
    const saved = structuredClone(prior);
    const expectedEpoch = sandboxContextEpochRef.current;
    const expectedClubName = campaignRef.current.clubName;
    const expectedSave = campaignRef.current.hydratedFmSave;
    feedback.undo(
      `Discarded ${saved.editCount} draft ${saved.editCount === 1 ? 'edit' : 'edits'}`,
      () => {
        if (
          sandboxContextEpochRef.current !== expectedEpoch ||
          campaignRef.current.clubName !== expectedClubName ||
          campaignRef.current.hydratedFmSave !== expectedSave
        ) {
          return;
        }
        setApplyToAnalystOnlyRaw(true);
        setSandboxDraft(saved);
      },
    );
  }, [buildSandboxBaseline]);

  const setClubName = useCallback<Dispatch<SetStateAction<string | undefined>>>((nextOrUpdater) => {
    const prevClub = campaignRef.current.clubName;
    const nextClub = resolveStateAction(nextOrUpdater, prevClub);
    setClubNameRaw(nextClub);
    if (prevClub && nextClub && prevClub !== nextClub) {
      sandboxContextEpochRef.current += 1;
      setSandboxDraft(null);
      setApplyToAnalystOnlyRaw(false);
    }
  }, []);

  const setHydratedFmSave = useCallback<Dispatch<SetStateAction<HydratedSaveState | null>>>(
    (nextOrUpdater) => {
      const prevSave = campaignRef.current.hydratedFmSave;
      const nextSave = resolveStateAction(nextOrUpdater, prevSave);
      setHydratedFmSaveRaw(nextSave);
      if (nextSave !== prevSave && (nextSave !== null || prevSave !== null)) {
        sandboxContextEpochRef.current += 1;
        setSandboxDraft(null);
        setApplyToAnalystOnlyRaw(false);
      }
    },
    [],
  );

  const setActiveShape = useCallback<Dispatch<SetStateAction<FormationPresetKey>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current;
      const nextShape = resolveStateAction(nextOrUpdater, current.activeShape);
      if (nextShape === current.activeShape) return;

      const updatedMap = setCustomSlotsForShape(
        current.customSlotsByShape,
        current.activeShape,
        current.customSlots,
      );
      const incomingSlots = updatedMap[nextShape] ?? [];

      if (current.applyToAnalystOnly) {
        patchSandboxDraft((base) => ({
          activeShape: nextShape,
          customSlots: incomingSlots,
          customSlotsByShape: updatedMap,
          customTacticPresets: syncActiveTacticPreset(
            base.customTacticPresets,
            base.activeTacticPresetId,
            nextShape,
            incomingSlots,
          ),
        }));
        return;
      }

      setCustomSlotsByShapeRaw(updatedMap);
      setActiveShapeRaw(nextShape);
      setCustomSlotsRaw(incomingSlots);
      setCustomTacticPresetsRaw((prevPresets) =>
        syncActiveTacticPreset(prevPresets, current.activeTacticPresetId, nextShape, incomingSlots),
      );
    },
    [patchSandboxDraft],
  );

  const setCustomSlots = useCallback<Dispatch<SetStateAction<PersistedCustomSlot[]>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current;
      const nextSlots = resolveStateAction(nextOrUpdater, current.customSlots);

      if (current.applyToAnalystOnly) {
        patchSandboxDraft((base) => ({
          customSlots: nextSlots,
          customSlotsByShape: setCustomSlotsForShape(
            base.customSlotsByShape,
            base.activeShape,
            nextSlots,
          ),
          customTacticPresets: syncActiveTacticPreset(
            base.customTacticPresets,
            base.activeTacticPresetId,
            base.activeShape,
            nextSlots,
          ),
        }));
        return;
      }

      setCustomSlotsRaw(nextSlots);
      setCustomSlotsByShapeRaw((prevMap) =>
        setCustomSlotsForShape(prevMap, current.activeShape, nextSlots),
      );
      setCustomTacticPresetsRaw((prevPresets) =>
        syncActiveTacticPreset(
          prevPresets,
          current.activeTacticPresetId,
          current.activeShape,
          nextSlots,
        ),
      );
    },
    [patchSandboxDraft],
  );

  const setCustomSlotsByShape = useCallback<Dispatch<SetStateAction<PersistedCustomSlotsByShape>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current;
      const nextMap = resolveStateAction(nextOrUpdater, current.customSlotsByShape);
      if (current.applyToAnalystOnly) {
        patchSandboxDraft(() => ({ customSlotsByShape: nextMap }));
        return;
      }
      setCustomSlotsByShapeRaw(nextMap);
    },
    [patchSandboxDraft],
  );

  const selectTacticPreset = useCallback(
    (presetId: string) => {
      const current = campaignRef.current;
      const next = selectTacticPresetState(current, presetId);
      if (current.applyToAnalystOnly) {
        patchSandboxDraft(() => next, false);
        return;
      }
      applyTactics(next);
    },
    [applyTactics, patchSandboxDraft],
  );

  const updatePresets = useCallback(
    (transform: (presets: CustomTacticPreset[]) => CustomTacticPreset[]) => {
      if (campaignRef.current.applyToAnalystOnly) {
        patchSandboxDraft((base) => ({
          customTacticPresets: transform(base.customTacticPresets),
        }));
        return;
      }
      setCustomTacticPresetsRaw(transform);
    },
    [patchSandboxDraft],
  );

  const renameTacticPreset = useCallback(
    (presetId: string, nextName: string) =>
      updatePresets((presets) => renameTacticPresetHelper(presets, presetId, nextName)),
    [updatePresets],
  );

  const duplicateTacticPreset = useCallback(
    (sourcePresetId: string, customName?: string) => {
      const current = campaignRef.current;
      const synced = syncActiveTacticPreset(
        current.customTacticPresets,
        current.activeTacticPresetId,
        current.activeShape,
        current.customSlots,
      );
      const { presets: nextPresets, created } = duplicateTacticPresetHelper(
        synced,
        sourcePresetId,
        customName,
      );
      if (current.applyToAnalystOnly) {
        patchSandboxDraft((base) => ({
          customTacticPresets: nextPresets,
          ...(created
            ? {
                activeTacticPresetId: created.id,
                activeShape: created.shape,
                customSlots: created.slots,
                customSlotsByShape: setCustomSlotsForShape(
                  base.customSlotsByShape,
                  created.shape,
                  created.slots,
                ),
              }
            : {}),
        }));
        return;
      }
      setCustomTacticPresetsRaw(nextPresets);
      if (created) {
        setActiveTacticPresetIdRaw(created.id);
        setActiveShapeRaw(created.shape);
        setCustomSlotsRaw(created.slots);
        setCustomSlotsByShapeRaw((prevMap) =>
          setCustomSlotsForShape(prevMap, created.shape, created.slots),
        );
      }
    },
    [patchSandboxDraft],
  );

  const updateTacticPresetInstructions = useCallback(
    (presetId: string, update: { mentality?: string; teamInstructions?: PresetTeamInstructions }) =>
      updatePresets((presets) => updateTacticPresetInstructionsHelper(presets, presetId, update)),
    [updatePresets],
  );

  const applyCampaign = useCallback(
    (next: CampaignState) => {
      sandboxContextEpochRef.current += 1;
      setPlayers(next.players);
      setMatches(next.matches);
      setStaff(next.staff);
      setRecruitmentCases(next.recruitmentCases);
      setShortlists(next.shortlists);
      setTrackedTargets(next.trackedTargets);
      setSaveDate(next.saveDate);
      setNextFixture(next.nextFixture);
      setLeagueStandingSub(next.leagueStandingSub);
      setWageSpend(next.wageSpend);
      setBalance(next.balance);
      setClubNameRaw(next.clubName);
      setHydratedFmSaveRaw(next.hydratedFmSave);
      applyTactics(next);
      setCustomSetPieceRoutines(next.customSetPieceRoutines);
      setImportedTrainingSchedule(next.importedTrainingSchedule);
      setApplyToAnalystOnlyRaw(next.applyToAnalystOnly);
      setSandboxDraft(null);
      setIsDemoMode(next.isDemoMode);
    },
    [applyTactics],
  );

  const restoreSnapshot = useCallback(
    (saved: FmHubPersistedState, options?: RestorePersistedCampaignOptions) => {
      applyCampaign(restorePersistedCampaign(campaignRef.current, saved, options));
    },
    [applyCampaign],
  );

  const restoreBackup = useCallback(
    (imported: FmHubPersistedState, restoredTrackedTargets?: RecruitmentTarget[]) => {
      applyCampaign(campaignFromBackup(imported, campaignRef.current, restoredTrackedTargets));
    },
    [applyCampaign],
  );

  const clearCampaign = useCallback(() => {
    applyCampaign(clearedCampaignState());
  }, [applyCampaign]);

  const enterDemoMode = applyCampaign;
  const exitDemoMode = clearCampaign;

  // Always bind persisted snapshot strictly to committed club state so sandbox edits never leak to storage.
  const snapshot = useMemo(
    () =>
      campaignPersistSnapshot({
        players,
        matches,
        staff,
        recruitmentCases,
        shortlists,
        saveDate,
        nextFixture,
        leagueStandingSub,
        wageSpend,
        balance,
        clubName,
        hydratedFmSave,
        activeShape,
        customSlots,
        customSlotsByShape,
        customTacticPresets,
        activeTacticPresetId,
        customSetPieceRoutines,
        importedTrainingSchedule,
        applyToAnalystOnly: false,
      }),
    [
      players,
      matches,
      staff,
      recruitmentCases,
      shortlists,
      saveDate,
      nextFixture,
      leagueStandingSub,
      wageSpend,
      balance,
      clubName,
      hydratedFmSave,
      activeShape,
      customSlots,
      customSlotsByShape,
      customTacticPresets,
      activeTacticPresetId,
      customSetPieceRoutines,
      importedTrainingSchedule,
    ],
  );

  return {
    campaign,
    snapshot,
    sandboxDraftChangeCount,
    commitSandboxDraft,
    discardSandboxDraft,
    restoreSnapshot,
    restoreBackup,
    enterDemoMode,
    exitDemoMode,
    clearCampaign,
    setIsDemoMode,
    setPlayers,
    setMatches,
    setStaff,
    setRecruitmentCases,
    setShortlists,
    setTrackedTargets,
    setSaveDate,
    setNextFixture,
    setLeagueStandingSub,
    setWageSpend,
    setBalance,
    setClubName,
    setHydratedFmSave,
    setActiveShape,
    setCustomSlots,
    setCustomSlotsByShape,
    selectTacticPreset,
    renameTacticPreset,
    duplicateTacticPreset,
    updateTacticPresetInstructions,
    setCustomSetPieceRoutines,
    setImportedTrainingSchedule,
    setApplyToAnalystOnly,
  };
}
