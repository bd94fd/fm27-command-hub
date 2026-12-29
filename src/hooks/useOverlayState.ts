/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import type { PlayerRecord, StaffRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { CalibrationLabTab } from '../components/Fm27BinaryCalibrationLab';
import type { ReportKind } from '../utils/reportExport';
import { useSheetHistory } from './useHistoryNavigation';

export interface ReplacementComparePair {
  target: RecruitmentTarget;
  departingPlayer: PlayerRecord;
}

export interface OverlayOpenFlags {
  showMoreSheet: boolean;
  showSaveLibrary?: boolean;
  showShareModal: boolean;
  showCommandPalette: boolean;
  showKnowledgeBase: boolean;
  calibrationLabOpen: boolean;
  hasSelectedPlayer: boolean;
  hasSelectedStaff: boolean;
  hasFindSimilarPlayer?: boolean;
  hasSelectedShortlistTarget?: boolean;
  hasCompareReplacement?: boolean;
}

export function isAnyOverlayOpen(flags: OverlayOpenFlags): boolean {
  return (
    flags.showMoreSheet ||
    Boolean(flags.showSaveLibrary) ||
    flags.showShareModal ||
    flags.showCommandPalette ||
    flags.showKnowledgeBase ||
    flags.calibrationLabOpen ||
    flags.hasSelectedPlayer ||
    flags.hasSelectedStaff ||
    Boolean(flags.hasFindSimilarPlayer) ||
    Boolean(flags.hasSelectedShortlistTarget) ||
    Boolean(flags.hasCompareReplacement)
  );
}

/**
 * Every surface that floats over the workspace, and the two global shortcuts
 * that open one. Kept in one place so the shell does not carry a dozen
 * booleans, and so "is anything open" cannot drift out of step with the list.
 */
export function useOverlayState() {
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [showSaveLibrary, setShowSaveLibrary] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareModalInitialKind, setShareModalInitialKind] = useState<ReportKind>('squad');
  const [showKnowledgeBase, setShowKnowledgeBase] = useState(false);
  const [knowledgeBaseQuery, setKnowledgeBaseQuery] = useState('');
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [calibrationLabOpen, setCalibrationLabOpen] = useState(false);
  const [calibrationLabTab, setCalibrationLabTab] = useState<CalibrationLabTab>('roles');
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerRecord | null>(null);
  const [selectedStaff, setSelectedStaffState] = useState<StaffRecord | null>(null);
  const [selectedStaffList, setSelectedStaffList] = useState<readonly StaffRecord[] | null>(null);
  const [findSimilarPlayer, setFindSimilarPlayer] = useState<PlayerRecord | null>(null);

  const setSelectedStaff = useCallback(
    (staff: StaffRecord | null, staffList?: readonly StaffRecord[]) => {
      setSelectedStaffState(staff);
      if (!staff) {
        setSelectedStaffList(null);
      } else if (staffList !== undefined) {
        setSelectedStaffList(staffList);
      } else {
        setSelectedStaffList((prev) =>
          prev && prev.some((member) => member.id === staff.id) ? prev : null,
        );
      }
    },
    [],
  );
  const [selectedShortlistTarget, setSelectedShortlistTarget] = useState<RecruitmentTarget | null>(
    null,
  );
  const [compareReplacement, setCompareReplacement] = useState<ReplacementComparePair | null>(null);

  // These do not use MobileSheetFrame, so the shell owns their Back entries.
  useSheetHistory(showMoreSheet, () => setShowMoreSheet(false));
  useSheetHistory(showSaveLibrary, () => setShowSaveLibrary(false));
  useSheetHistory(showKnowledgeBase, () => setShowKnowledgeBase(false));
  useSheetHistory(calibrationLabOpen, () => setCalibrationLabOpen(false));
  useSheetHistory(Boolean(findSimilarPlayer), () => setFindSimilarPlayer(null));

  const openCalibrationLab = useCallback((tab: CalibrationLabTab = 'roles') => {
    setCalibrationLabTab(tab);
    setCalibrationLabOpen(true);
  }, []);

  const openKnowledgeBase = useCallback((initialQuery = '') => {
    setKnowledgeBaseQuery(typeof initialQuery === 'string' ? initialQuery : '');
    setShowKnowledgeBase(true);
  }, []);

  const openShareModal = useCallback((kind: ReportKind = 'squad') => {
    setShareModalInitialKind(kind);
    setShowShareModal(true);
  }, []);

  const anyOverlayOpen = isAnyOverlayOpen({
    showMoreSheet,
    showSaveLibrary,
    showShareModal,
    showCommandPalette,
    showKnowledgeBase,
    calibrationLabOpen,
    hasSelectedPlayer: Boolean(selectedPlayer),
    hasSelectedStaff: Boolean(selectedStaff),
    hasFindSimilarPlayer: Boolean(findSimilarPlayer),
    hasSelectedShortlistTarget: Boolean(selectedShortlistTarget),
    hasCompareReplacement: Boolean(compareReplacement),
  });

  const resetSaveBoundOverlays = useCallback(() => {
    setSelectedPlayer(null);
    setSelectedStaff(null);
    setFindSimilarPlayer(null);
    setSelectedShortlistTarget(null);
    setCompareReplacement(null);
    setShowShareModal(false);
    setCalibrationLabOpen(false);
  }, []);

  const closeAll = useCallback(() => {
    setShowMoreSheet(false);
    setShowSaveLibrary(false);
    setShowShareModal(false);
    setShowKnowledgeBase(false);
    setShowCommandPalette(false);
    setCalibrationLabOpen(false);
    setSelectedPlayer(null);
    setSelectedStaff(null);
    setFindSimilarPlayer(null);
    setSelectedShortlistTarget(null);
    setCompareReplacement(null);
  }, []);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setShowCommandPalette((previous) => !previous);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  return {
    showMoreSheet,
    setShowMoreSheet,
    showSaveLibrary,
    setShowSaveLibrary,
    showShareModal,
    setShowShareModal,
    shareModalInitialKind,
    openShareModal,
    showKnowledgeBase,
    setShowKnowledgeBase,
    knowledgeBaseQuery,
    openKnowledgeBase,
    showCommandPalette,
    setShowCommandPalette,
    calibrationLabOpen,
    setCalibrationLabOpen,
    calibrationLabTab,
    openCalibrationLab,
    selectedPlayer,
    setSelectedPlayer,
    selectedStaff,
    selectedStaffList,
    setSelectedStaff,
    findSimilarPlayer,
    setFindSimilarPlayer,
    selectedShortlistTarget,
    setSelectedShortlistTarget,
    compareReplacement,
    setCompareReplacement,
    anyOverlayOpen,
    resetSaveBoundOverlays,
    closeAll,
  };
}
