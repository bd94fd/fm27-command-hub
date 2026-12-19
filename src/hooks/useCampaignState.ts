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
import { emitFeedback } from '../utils/feedbackBus';
import type {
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
  setImportedTrainingSchedule: Dispatch<SetStateAction<PersistedImportedTrainingSchedule | null>>;
  setApplyToAnalystOnly: Dispatch<SetStateAction<boolean>>;
}

/**
 * The campaign state owner. The squad, match log, staff, recruitment lists,
 * header labels and the decoded save change together, so one hook holds them
 * and offers three whole-campaign writes — restore a snapshot, restore a
 * backup, clear everything — instead of each caller setting fifteen fields.
 */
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
    void import('../services/crossTabSync').then(({ subscribeCrossTabStore }) => {
      if (!active) return;
      unsubscribe = subscribeCrossTabStore('trackedTargets', () => {
        if (campaignRef.current.isDemoMode) return;
        setTrackedTargets(loadTrackedScoutTargets());
        emitFeedback({ text: 'Shortlist updated from another tab.', tone: 'info' });
      });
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
  const [importedTrainingSchedule, setImportedTrainingSchedule] =
    useState<PersistedImportedTrainingSchedule | null>(opening.importedTrainingSchedule);
  const [applyToAnalystOnly, setApplyToAnalystOnlyRaw] = useState<boolean>(
    opening.applyToAnalystOnly,
  );
  const [sandboxDraft, setSandboxDraft] = useState<SandboxTacticDraft | null>(null);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(opening.isDemoMode);

  const effectiveActiveShape =
    applyToAnalystOnly && sandboxDraft ? sandboxDraft.activeShape : activeShape;
  const effectiveCustomSlots =
    applyToAnalystOnly && sandboxDraft ? sandboxDraft.customSlots : customSlots;
  const effectiveCustomSlotsByShape =
    applyToAnalystOnly && sandboxDraft ? sandboxDraft.customSlotsByShape : customSlotsByShape;
  const effectiveCustomTacticPresets =
    applyToAnalystOnly && sandboxDraft ? sandboxDraft.customTacticPresets : customTacticPresets;
  const effectiveActiveTacticPresetId =
    applyToAnalystOnly && sandboxDraft ? sandboxDraft.activeTacticPresetId : activeTacticPresetId;
  const sandboxDraftChangeCount = applyToAnalystOnly && sandboxDraft ? sandboxDraft.editCount : 0;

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
      importedTrainingSchedule,
      applyToAnalystOnly,
      isDemoMode,
    ],
  );

  // Committed tactical state ref for initializing/discarding sandbox drafts cleanly.
  const committedTacticsRef = useRef({
    activeShape,
    customSlots,
    customSlotsByShape,
    customTacticPresets,
    activeTacticPresetId,
  });
  committedTacticsRef.current = {
    activeShape,
    customSlots,
    customSlotsByShape,
    customTacticPresets,
    activeTacticPresetId,
  };

  const sandboxDraftRef = useRef(sandboxDraft);
  sandboxDraftRef.current = sandboxDraft;

  // The write callbacks are stable, so they read the newest campaign through a ref.
  const campaignRef = useRef(campaign);
  campaignRef.current = campaign;

  const buildSandboxBaseline = useCallback((): SandboxTacticDraft => {
    const committed = committedTacticsRef.current;
    return {
      activeShape: committed.activeShape,
      customSlots: committed.customSlots.map((s) => ({ ...s })),
      customSlotsByShape: Object.fromEntries(
        Object.entries(committed.customSlotsByShape).map(([k, v]) => [
          k,
          Array.isArray(v) ? v.map((s) => ({ ...s })) : [],
        ]),
      ) as PersistedCustomSlotsByShape,
      customTacticPresets: committed.customTacticPresets.map((p) => ({
        ...p,
        slots: p.slots.map((s) => ({ ...s })),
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

  const setApplyToAnalystOnly = useCallback<Dispatch<SetStateAction<boolean>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current.applyToAnalystOnly;
      const next =
        typeof nextOrUpdater === 'function' ? nextOrUpdater(current) : Boolean(nextOrUpdater);
      if (next === current) return;
      setApplyToAnalystOnlyRaw(next);
      if (next) {
        setSandboxDraft(buildSandboxBaseline());
      } else {
        setSandboxDraft(null);
      }
    },
    [buildSandboxBaseline],
  );

  const commitSandboxDraft = useCallback(() => {
    const draft = sandboxDraftRef.current;
    if (!draft) return;
    setActiveShapeRaw(draft.activeShape);
    setCustomSlotsRaw(draft.customSlots);
    setCustomSlotsByShapeRaw(draft.customSlotsByShape);
    setCustomTacticPresetsRaw(draft.customTacticPresets);
    setActiveTacticPresetIdRaw(draft.activeTacticPresetId);
    setSandboxDraft({
      ...draft,
      editCount: 0,
    });
  }, []);

  const discardSandboxDraft = useCallback(() => {
    if (!campaignRef.current.applyToAnalystOnly) {
      setSandboxDraft(null);
      return;
    }
    setSandboxDraft(buildSandboxBaseline());
  }, [buildSandboxBaseline]);

  const setClubName = useCallback<Dispatch<SetStateAction<string | undefined>>>((nextOrUpdater) => {
    const prevClub = campaignRef.current.clubName;
    const nextClub = typeof nextOrUpdater === 'function' ? nextOrUpdater(prevClub) : nextOrUpdater;
    setClubNameRaw(nextClub);
    if (prevClub && nextClub && prevClub !== nextClub) {
      setSandboxDraft(null);
      setApplyToAnalystOnlyRaw(false);
    }
  }, []);

  const setHydratedFmSave = useCallback<Dispatch<SetStateAction<HydratedSaveState | null>>>(
    (nextOrUpdater) => {
      const prevSave = campaignRef.current.hydratedFmSave;
      const nextSave =
        typeof nextOrUpdater === 'function' ? nextOrUpdater(prevSave) : nextOrUpdater;
      setHydratedFmSaveRaw(nextSave);
      if (nextSave !== prevSave && (nextSave !== null || prevSave !== null)) {
        setSandboxDraft(null);
        setApplyToAnalystOnlyRaw(false);
      }
    },
    [],
  );

  const setActiveShape = useCallback<Dispatch<SetStateAction<FormationPresetKey>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current;
      const nextShape =
        typeof nextOrUpdater === 'function' ? nextOrUpdater(current.activeShape) : nextOrUpdater;
      if (nextShape === current.activeShape) return;

      const updatedMap = setCustomSlotsForShape(
        current.customSlotsByShape,
        current.activeShape,
        current.customSlots,
      );
      const incomingSlots = updatedMap[nextShape] ?? [];

      if (current.applyToAnalystOnly) {
        setSandboxDraft((prevDraft) => {
          const base = prevDraft ?? buildSandboxBaseline();
          return {
            ...base,
            activeShape: nextShape,
            customSlots: incomingSlots,
            customSlotsByShape: updatedMap,
            customTacticPresets: syncActiveTacticPreset(
              base.customTacticPresets,
              base.activeTacticPresetId,
              nextShape,
              incomingSlots,
            ),
            editCount: base.editCount + 1,
          };
        });
        return;
      }

      setCustomSlotsByShapeRaw(updatedMap);
      setActiveShapeRaw(nextShape);
      setCustomSlotsRaw(incomingSlots);
      setCustomTacticPresetsRaw((prevPresets) =>
        syncActiveTacticPreset(prevPresets, current.activeTacticPresetId, nextShape, incomingSlots),
      );
    },
    [buildSandboxBaseline],
  );

  const setCustomSlots = useCallback<Dispatch<SetStateAction<PersistedCustomSlot[]>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current;
      const nextSlots =
        typeof nextOrUpdater === 'function' ? nextOrUpdater(current.customSlots) : nextOrUpdater;

      if (current.applyToAnalystOnly) {
        setSandboxDraft((prevDraft) => {
          const base = prevDraft ?? buildSandboxBaseline();
          return {
            ...base,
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
            editCount: base.editCount + 1,
          };
        });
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
    [buildSandboxBaseline],
  );

  const setCustomSlotsByShape = useCallback<Dispatch<SetStateAction<PersistedCustomSlotsByShape>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current;
      const nextMap =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(current.customSlotsByShape)
          : nextOrUpdater;
      if (current.applyToAnalystOnly) {
        setSandboxDraft((prevDraft) => {
          const base = prevDraft ?? buildSandboxBaseline();
          return {
            ...base,
            customSlotsByShape: nextMap,
            editCount: base.editCount + 1,
          };
        });
        return;
      }
      setCustomSlotsByShapeRaw(nextMap);
    },
    [buildSandboxBaseline],
  );

  const selectTacticPreset = useCallback(
    (presetId: string) => {
      const current = campaignRef.current;
      const next = selectTacticPresetState(current, presetId);
      if (current.applyToAnalystOnly) {
        setSandboxDraft((prevDraft) => {
          const base = prevDraft ?? buildSandboxBaseline();
          return {
            ...base,
            customTacticPresets: next.customTacticPresets,
            activeTacticPresetId: next.activeTacticPresetId,
            activeShape: next.activeShape,
            customSlots: next.customSlots,
            customSlotsByShape: next.customSlotsByShape,
          };
        });
        return;
      }
      setCustomTacticPresetsRaw(next.customTacticPresets);
      setActiveTacticPresetIdRaw(next.activeTacticPresetId);
      setActiveShapeRaw(next.activeShape);
      setCustomSlotsRaw(next.customSlots);
      setCustomSlotsByShapeRaw(next.customSlotsByShape);
    },
    [buildSandboxBaseline],
  );

  const renameTacticPreset = useCallback(
    (presetId: string, nextName: string) => {
      if (campaignRef.current.applyToAnalystOnly) {
        setSandboxDraft((prevDraft) => {
          const base = prevDraft ?? buildSandboxBaseline();
          return {
            ...base,
            customTacticPresets: renameTacticPresetHelper(
              base.customTacticPresets,
              presetId,
              nextName,
            ),
            editCount: base.editCount + 1,
          };
        });
        return;
      }
      setCustomTacticPresetsRaw((prevPresets) =>
        renameTacticPresetHelper(prevPresets, presetId, nextName),
      );
    },
    [buildSandboxBaseline],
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
        setSandboxDraft((prevDraft) => {
          const base = prevDraft ?? buildSandboxBaseline();
          return {
            ...base,
            customTacticPresets: nextPresets,
            activeTacticPresetId: created ? created.id : base.activeTacticPresetId,
            activeShape: created ? created.shape : base.activeShape,
            customSlots: created ? created.slots : base.customSlots,
            customSlotsByShape: created
              ? setCustomSlotsForShape(base.customSlotsByShape, created.shape, created.slots)
              : base.customSlotsByShape,
            editCount: base.editCount + 1,
          };
        });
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
    [buildSandboxBaseline],
  );

  const updateTacticPresetInstructions = useCallback(
    (
      presetId: string,
      update: { mentality?: string; teamInstructions?: PresetTeamInstructions },
    ) => {
      if (campaignRef.current.applyToAnalystOnly) {
        setSandboxDraft((prevDraft) => {
          const base = prevDraft ?? buildSandboxBaseline();
          return {
            ...base,
            customTacticPresets: updateTacticPresetInstructionsHelper(
              base.customTacticPresets,
              presetId,
              update,
            ),
            editCount: base.editCount + 1,
          };
        });
        return;
      }
      setCustomTacticPresetsRaw((prevPresets) =>
        updateTacticPresetInstructionsHelper(prevPresets, presetId, update),
      );
    },
    [buildSandboxBaseline],
  );

  const applyCampaign = useCallback((next: CampaignState) => {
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
    setActiveShapeRaw(next.activeShape);
    setCustomSlotsRaw(next.customSlots);
    setCustomSlotsByShapeRaw(next.customSlotsByShape);
    setCustomTacticPresetsRaw(next.customTacticPresets);
    setActiveTacticPresetIdRaw(next.activeTacticPresetId);
    setImportedTrainingSchedule(next.importedTrainingSchedule);
    setApplyToAnalystOnlyRaw(next.applyToAnalystOnly);
    setSandboxDraft(null);
    setIsDemoMode(next.isDemoMode);
  }, []);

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
    setImportedTrainingSchedule,
    setApplyToAnalystOnly,
  };
}
