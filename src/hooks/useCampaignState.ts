/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { loadTrackedScoutTargets, type FmHubPersistedState } from '../services/fmStorage';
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
  initialCampaignState,
  restorePersistedCampaign,
  setCustomSlotsForShape,
  type CampaignPersistSnapshot,
  type CampaignState,
} from '../utils/campaignState';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type {
  PersistedCustomSlot,
  PersistedCustomSlotsByShape,
  PersistedImportedTrainingSchedule,
} from '../services/fmStorage';

export interface CampaignStateOwner {
  campaign: CampaignState;
  snapshot: CampaignPersistSnapshot;
  /** A snapshot read back from storage: a field it does not carry keeps what is on screen. */
  restoreSnapshot: (saved: FmHubPersistedState) => void;
  /** A backup file is a whole campaign, so it replaces the squad, tracked targets, and save outright. */
  restoreBackup: (imported: FmHubPersistedState, trackedTargets?: RecruitmentTarget[]) => void;
  clearCampaign: () => void;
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
  const [saveDate, setSaveDate] = useState<string>(opening.saveDate);
  const [nextFixture, setNextFixture] = useState<string>(opening.nextFixture);
  const [leagueStandingSub, setLeagueStandingSub] = useState<string>(opening.leagueStandingSub);
  const [wageSpend, setWageSpend] = useState<string>(opening.wageSpend);
  const [balance, setBalance] = useState<string>(opening.balance);
  const [clubName, setClubName] = useState<string | undefined>(opening.clubName);
  const [hydratedFmSave, setHydratedFmSave] = useState<HydratedSaveState | null>(
    opening.hydratedFmSave,
  );
  const [activeShape, setActiveShapeRaw] = useState<FormationPresetKey>(opening.activeShape);
  const [customSlots, setCustomSlotsRaw] = useState<PersistedCustomSlot[]>(opening.customSlots);
  const [customSlotsByShape, setCustomSlotsByShape] = useState<PersistedCustomSlotsByShape>(
    opening.customSlotsByShape,
  );
  const [importedTrainingSchedule, setImportedTrainingSchedule] =
    useState<PersistedImportedTrainingSchedule | null>(opening.importedTrainingSchedule);
  const [applyToAnalystOnly, setApplyToAnalystOnly] = useState<boolean>(opening.applyToAnalystOnly);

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
      activeShape,
      customSlots,
      customSlotsByShape,
      importedTrainingSchedule,
      applyToAnalystOnly,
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
      activeShape,
      customSlots,
      customSlotsByShape,
      importedTrainingSchedule,
      applyToAnalystOnly,
    ],
  );

  // The write callbacks are stable, so they read the newest campaign through a ref.
  const campaignRef = useRef(campaign);
  campaignRef.current = campaign;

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

      setCustomSlotsByShape(updatedMap);
      setActiveShapeRaw(nextShape);
      setCustomSlotsRaw(incomingSlots);
    },
    [],
  );

  const setCustomSlots = useCallback<Dispatch<SetStateAction<PersistedCustomSlot[]>>>(
    (nextOrUpdater) => {
      const current = campaignRef.current;
      const nextSlots =
        typeof nextOrUpdater === 'function' ? nextOrUpdater(current.customSlots) : nextOrUpdater;
      setCustomSlotsRaw(nextSlots);
      setCustomSlotsByShape((prevMap) =>
        setCustomSlotsForShape(prevMap, current.activeShape, nextSlots),
      );
    },
    [],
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
    setClubName(next.clubName);
    setHydratedFmSave(next.hydratedFmSave);
    setActiveShapeRaw(next.activeShape);
    setCustomSlotsRaw(next.customSlots);
    setCustomSlotsByShape(next.customSlotsByShape);
    setImportedTrainingSchedule(next.importedTrainingSchedule);
    setApplyToAnalystOnly(next.applyToAnalystOnly);
  }, []);

  const restoreSnapshot = useCallback(
    (saved: FmHubPersistedState) => {
      applyCampaign(restorePersistedCampaign(campaignRef.current, saved));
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
        importedTrainingSchedule,
        applyToAnalystOnly,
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
      importedTrainingSchedule,
      applyToAnalystOnly,
    ],
  );

  return {
    campaign,
    snapshot,
    restoreSnapshot,
    restoreBackup,
    clearCampaign,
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
    setImportedTrainingSchedule,
    setApplyToAnalystOnly,
  };
}
