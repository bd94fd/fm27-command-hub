/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  advanceTacticsMountRequestId,
  defaultPanelForTab,
  hasExplicitNavigationTarget,
  isValidPanel,
  normalizeNavigationTarget,
  parseNavigationParams,
  resolveHubPanelForDiagnostics,
  type HubPanel,
  type MatchesFocusTarget,
  type MatchesPanel,
  type RecruitmentPanel,
  type SelectTabArgs,
  type SelectTabHandler,
  type SquadPanel,
  type StaffPanel,
  type TacticsPanel,
} from '../utils/navigationUrl';
import { parsePwaLaunchParams } from './usePwaLifecycle';
import { sectionHref, sectionLabel } from '../utils/sectionLabels';
import {
  browserViewStorage,
  readRecentViews,
  recordRecentView,
  writeRecentViews,
  type RecentView,
} from '../utils/viewPreferences';
import { useSectionHistory } from './useHistoryNavigation';

export type ActiveTab =
  'sync' | 'tactics' | 'squad' | 'recruitment' | 'staff' | 'setpieces' | 'matches';

export interface NavSection {
  tab: string;
  panel: string | null;
  mobileHome?: boolean;
}

/** Reads the tab and panels a cold start should open from `?tab=`, `?panel=` and PWA shortcuts. */
export function resolveInitialSection(
  search: string,
  developerDiagnosticsEnabled = false,
): {
  tab: ActiveTab;
  hubPanel: HubPanel;
  tacticsSubTab: TacticsPanel;
  recruitmentPanel: RecruitmentPanel;
  squadPanel: SquadPanel;
  matchesPanel: MatchesPanel;
  staffPanel: StaffPanel;
  explicitRecruitmentPanel: RecruitmentPanel | null;
  explicitSquadPanel: SquadPanel | null;
  explicitMatchesPanel: MatchesPanel | null;
  explicitStaffPanel: StaffPanel | null;
} {
  const nav = parseNavigationParams(search);
  const launchTab = parsePwaLaunchParams(search).initialTab as ActiveTab | null;
  const panel = nav.panel;
  const rawHubPanel = (panel && isValidPanel('sync', panel) ? panel : 'analyst') as HubPanel;
  const explicitRecruitmentPanel =
    nav.tab === 'recruitment' && panel && isValidPanel('recruitment', panel)
      ? (panel as RecruitmentPanel)
      : null;
  const explicitSquadPanel =
    nav.tab === 'squad' && panel && isValidPanel('squad', panel) ? (panel as SquadPanel) : null;
  const explicitMatchesPanel =
    nav.tab === 'matches' && panel && isValidPanel('matches', panel)
      ? (panel as MatchesPanel)
      : null;
  const explicitStaffPanel =
    nav.tab === 'staff' && panel && isValidPanel('staff', panel) ? (panel as StaffPanel) : null;
  return {
    tab: (nav.tab as ActiveTab | null) ?? launchTab ?? 'sync',
    hubPanel: resolveHubPanelForDiagnostics(rawHubPanel, developerDiagnosticsEnabled),
    tacticsSubTab: (panel && isValidPanel('tactics', panel) ? panel : 'pitch') as TacticsPanel,
    recruitmentPanel: explicitRecruitmentPanel ?? 'decisions',
    squadPanel: explicitSquadPanel ?? 'table',
    matchesPanel: explicitMatchesPanel ?? 'matches',
    staffPanel: explicitStaffPanel ?? 'directory',
    explicitRecruitmentPanel,
    explicitSquadPanel,
    explicitMatchesPanel,
    explicitStaffPanel,
  };
}

/** `?tab=setpieces` is an old link to a panel inside Tactics, not a tab of its own. */
export function resolveTabTarget(
  tab: ActiveTab,
  hubPanel: HubPanel,
  tacticsPanel?: TacticsPanel,
  recruitmentPanel?: RecruitmentPanel,
  squadPanel?: SquadPanel,
  matchesPanel?: MatchesPanel,
  staffPanel?: StaffPanel,
): NavSection {
  if (tab === 'setpieces') return { tab: 'tactics', panel: 'setpieces' };
  const panel =
    tab === 'sync'
      ? hubPanel
      : tab === 'tactics'
        ? tacticsPanel
        : tab === 'recruitment'
          ? recruitmentPanel
          : tab === 'squad'
            ? squadPanel
            : tab === 'matches'
              ? matchesPanel
              : tab === 'staff'
                ? staffPanel
                : null;
  return {
    tab,
    panel: panel && isValidPanel(tab, panel) ? panel : defaultPanelForTab(tab),
  };
}

export interface AppNavigation {
  activeTab: ActiveTab;
  hubPanel: HubPanel;
  tacticsSubTab: TacticsPanel;
  recruitmentSubTab: RecruitmentPanel;
  squadSubTab: SquadPanel;
  matchesSubTab: MatchesPanel;
  staffSubTab: StaffPanel;
  recruitmentPanelRequest: { view: RecruitmentPanel; requestId: number } | null;
  squadPanelRequest: { view: SquadPanel; requestId: number } | null;
  matchesPanelRequest: {
    view: MatchesPanel;
    requestId: number;
    focus?: MatchesFocusTarget;
  } | null;
  staffPanelRequest: { view: StaffPanel; requestId: number } | null;
  mobileHomeOpen: boolean;
  setMobileHomeOpen: React.Dispatch<React.SetStateAction<boolean>>;
  openMobileHome: () => void;
  navSection: NavSection;
  recentViews: RecentView[];
  setActiveTab: React.Dispatch<React.SetStateAction<ActiveTab>>;
  selectTab: SelectTabHandler;
  changeHubPanel: (panel: HubPanel) => void;
  changeTacticsSubTab: (panel: TacticsPanel) => void;
  changeRecruitmentSubTab: (panel: RecruitmentPanel) => void;
  changeSquadSubTab: (panel: SquadPanel) => void;
  changeMatchesSubTab: (panel: MatchesPanel) => void;
  changeStaffSubTab: (panel: StaffPanel) => void;
  openRecentView: (href: string) => void;
  clearSubPanelRequest: () => void;
  scrollToTop: () => void;
}

/**
 * Owns which section the app shows and keeps the URL, browser history and the
 * recent-views list in step with it. `isOverlayOpen` decides whether a tab
 * change replaces the overlay's history entry or stacks a new one.
 */
export function useAppNavigation(
  isOverlayOpen: () => boolean,
  developerDiagnosticsEnabled = false,
): AppNavigation {
  const [initial] = useState(() =>
    resolveInitialSection(
      typeof window === 'undefined' ? '' : window.location.search,
      developerDiagnosticsEnabled,
    ),
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>(initial.tab);
  const [hubPanel, setHubPanelState] = useState<HubPanel>(initial.hubPanel);
  const [tacticsSubTab, setTacticsSubTabState] = useState<TacticsPanel>(initial.tacticsSubTab);
  const [recruitmentSubTab, setRecruitmentSubTabState] = useState<RecruitmentPanel>(
    initial.recruitmentPanel,
  );
  const [squadSubTab, setSquadSubTabState] = useState<SquadPanel>(initial.squadPanel);
  const [matchesSubTab, setMatchesSubTabState] = useState<MatchesPanel>(initial.matchesPanel);
  const [staffSubTab, setStaffSubTabState] = useState<StaffPanel>(initial.staffPanel);
  const recruitmentSubTabRef = useRef<RecruitmentPanel>(initial.recruitmentPanel);
  recruitmentSubTabRef.current = recruitmentSubTab;
  const squadSubTabRef = useRef<SquadPanel>(initial.squadPanel);
  squadSubTabRef.current = squadSubTab;
  const matchesSubTabRef = useRef<MatchesPanel>(initial.matchesPanel);
  matchesSubTabRef.current = matchesSubTab;
  const staffSubTabRef = useRef<StaffPanel>(initial.staffPanel);
  staffSubTabRef.current = staffSubTab;
  const hasInitialSubPanelRequest = Boolean(
    initial.explicitRecruitmentPanel ||
    initial.explicitSquadPanel ||
    initial.explicitMatchesPanel ||
    initial.explicitStaffPanel,
  );
  const nextSubPanelRequestIdRef = useRef<number>(hasInitialSubPanelRequest ? 1 : 0);
  const [subPanelRequest, setSubPanelRequest] = useState<
    | { tab: 'recruitment'; view: RecruitmentPanel; requestId: number }
    | { tab: 'squad'; view: SquadPanel; requestId: number }
    | { tab: 'matches'; view: MatchesPanel; requestId: number; focus?: MatchesFocusTarget }
    | { tab: 'staff'; view: StaffPanel; requestId: number }
    | null
  >(() =>
    initial.explicitRecruitmentPanel
      ? { tab: 'recruitment', view: initial.explicitRecruitmentPanel, requestId: 1 }
      : initial.explicitSquadPanel
        ? { tab: 'squad', view: initial.explicitSquadPanel, requestId: 1 }
        : initial.explicitMatchesPanel
          ? { tab: 'matches', view: initial.explicitMatchesPanel, requestId: 1 }
          : initial.explicitStaffPanel
            ? { tab: 'staff', view: initial.explicitStaffPanel, requestId: 1 }
            : null,
  );
  const recruitmentPanelRequest =
    subPanelRequest?.tab === 'recruitment'
      ? { view: subPanelRequest.view, requestId: subPanelRequest.requestId }
      : null;
  const squadPanelRequest =
    subPanelRequest?.tab === 'squad'
      ? { view: subPanelRequest.view, requestId: subPanelRequest.requestId }
      : null;
  const matchesPanelRequest =
    subPanelRequest?.tab === 'matches'
      ? {
          view: subPanelRequest.view,
          requestId: subPanelRequest.requestId,
          ...(subPanelRequest.focus ? { focus: subPanelRequest.focus } : {}),
        }
      : null;
  const staffPanelRequest =
    subPanelRequest?.tab === 'staff'
      ? { view: subPanelRequest.view, requestId: subPanelRequest.requestId }
      : null;
  const [mobileHomeOpen, setMobileHomeOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : !hasExplicitNavigationTarget(window.location.search),
  );
  const [recentViews, setRecentViews] = useState<RecentView[]>(() =>
    readRecentViews(browserViewStorage()),
  );

  const overlayRef = useRef(isOverlayOpen);
  overlayRef.current = isOverlayOpen;

  const scrollToTop = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const navSection = useMemo<NavSection>(
    () => ({
      tab: activeTab as string,
      panel:
        activeTab === 'sync'
          ? hubPanel
          : activeTab === 'tactics'
            ? tacticsSubTab
            : activeTab === 'recruitment'
              ? recruitmentSubTab
              : activeTab === 'squad'
                ? squadSubTab
                : activeTab === 'matches'
                  ? matchesSubTab
                  : activeTab === 'staff'
                    ? staffSubTab
                    : defaultPanelForTab(activeTab),
      mobileHome: mobileHomeOpen,
    }),
    [
      activeTab,
      hubPanel,
      matchesSubTab,
      mobileHomeOpen,
      recruitmentSubTab,
      squadSubTab,
      staffSubTab,
      tacticsSubTab,
    ],
  );

  useEffect(() => {
    const href = sectionHref(navSection.tab, navSection.panel);
    setRecentViews((prev) => {
      if (prev[0]?.href === href) return prev;
      const next = recordRecentView(prev, {
        href,
        label: sectionLabel(navSection.tab, navSection.panel),
      });
      writeRecentViews(browserViewStorage(), next);
      return next;
    });
  }, [navSection.tab, navSection.panel]);

  const syncSubPanel = useCallback(
    (
      tab: 'recruitment' | 'squad' | 'matches' | 'staff',
      panel: string | null,
      focus?: MatchesFocusTarget,
    ) => {
      const view = panel && isValidPanel(tab, panel) ? panel : defaultPanelForTab(tab)!;
      if (tab === 'recruitment') {
        recruitmentSubTabRef.current = view as RecruitmentPanel;
        setRecruitmentSubTabState(view as RecruitmentPanel);
      } else if (tab === 'squad') {
        squadSubTabRef.current = view as SquadPanel;
        setSquadSubTabState(view as SquadPanel);
      } else if (tab === 'matches') {
        matchesSubTabRef.current = view as MatchesPanel;
        setMatchesSubTabState(view as MatchesPanel);
      } else {
        staffSubTabRef.current = view as StaffPanel;
        setStaffSubTabState(view as StaffPanel);
      }
      const requestId = nextSubPanelRequestIdRef.current + 1;
      nextSubPanelRequestIdRef.current = requestId;
      setSubPanelRequest({
        tab,
        view,
        requestId,
        ...(tab === 'matches' && focus ? { focus } : {}),
      } as
        | { tab: 'recruitment'; view: RecruitmentPanel; requestId: number }
        | { tab: 'squad'; view: SquadPanel; requestId: number }
        | { tab: 'matches'; view: MatchesPanel; requestId: number; focus?: MatchesFocusTarget }
        | { tab: 'staff'; view: StaffPanel; requestId: number });
    },
    [],
  );

  const applySection = useCallback(
    (tab: ActiveTab, panel: string | null, mobileHome?: boolean) => {
      setActiveTab(tab);
      if (tab === 'sync' && panel)
        setHubPanelState(
          resolveHubPanelForDiagnostics(panel as HubPanel, developerDiagnosticsEnabled),
        );
      if (tab === 'tactics' && panel && panel !== 'pitch') {
        advanceTacticsMountRequestId();
      }
      if (tab === 'tactics' && panel) setTacticsSubTabState(panel as TacticsPanel);
      if (tab === 'recruitment' || tab === 'squad' || tab === 'matches' || tab === 'staff') {
        syncSubPanel(tab, panel);
      } else {
        setSubPanelRequest(null);
      }
      if (typeof mobileHome === 'boolean') setMobileHomeOpen(mobileHome);
      scrollToTop();
    },
    [developerDiagnosticsEnabled, scrollToTop, syncSubPanel],
  );

  const { pushSection, replaceSection } = useSectionHistory(navSection, (next) =>
    applySection(next.tab as ActiveTab, next.panel, next.mobileHome),
  );

  useEffect(() => {
    if (!developerDiagnosticsEnabled && hubPanel === 'quality') {
      setHubPanelState('analyst');
      if (activeTab === 'sync') {
        replaceSection({ tab: 'sync', panel: 'analyst', mobileHome: mobileHomeOpen });
      }
    }
  }, [activeTab, developerDiagnosticsEnabled, hubPanel, mobileHomeOpen, replaceSection]);

  const selectTab = useCallback<SelectTabHandler>(
    (...args: SelectTabArgs) => {
      const descriptor = normalizeNavigationTarget(...args);
      const tab: ActiveTab = descriptor.tab;
      const overrideHubPanel = descriptor.tab === 'sync' ? descriptor.panel : undefined;
      const overrideTacticsPanel = descriptor.tab === 'tactics' ? descriptor.panel : undefined;
      const requestedHubPanel: HubPanel =
        tab === 'sync' && overrideHubPanel && isValidPanel('sync', overrideHubPanel)
          ? overrideHubPanel
          : hubPanel;
      const nextHubPanel = resolveHubPanelForDiagnostics(
        requestedHubPanel,
        developerDiagnosticsEnabled,
      );
      if (tab === 'sync' && (requestedHubPanel !== hubPanel || nextHubPanel !== hubPanel)) {
        setHubPanelState(nextHubPanel);
      }
      const nextTacticsPanel: TacticsPanel =
        tab === 'tactics' && overrideTacticsPanel && isValidPanel('tactics', overrideTacticsPanel)
          ? overrideTacticsPanel
          : 'pitch';
      if (descriptor.tab === 'matches' && (descriptor.panel || descriptor.focus)) {
        syncSubPanel('matches', descriptor.panel ?? 'matches', descriptor.focus);
      } else if (
        (descriptor.tab === 'recruitment' ||
          descriptor.tab === 'squad' ||
          descriptor.tab === 'staff') &&
        descriptor.panel
      ) {
        syncSubPanel(descriptor.tab, descriptor.panel);
      } else {
        setSubPanelRequest(null);
      }
      const target: NavSection = {
        ...resolveTabTarget(
          tab,
          nextHubPanel,
          nextTacticsPanel,
          recruitmentSubTabRef.current,
          squadSubTabRef.current,
          matchesSubTabRef.current,
          staffSubTabRef.current,
        ),
        mobileHome: false,
      };
      if (tab === 'setpieces') {
        advanceTacticsMountRequestId();
        setTacticsSubTabState('setpieces');
      } else if (tab === 'tactics') {
        if (nextTacticsPanel !== 'pitch') {
          advanceTacticsMountRequestId();
        }
        setTacticsSubTabState(nextTacticsPanel);
      }
      setMobileHomeOpen(false);
      // A tab chosen while an overlay is open replaces that overlay's history entry
      // instead of stacking a stale entry behind the new tab.
      if (overlayRef.current()) {
        replaceSection(target);
      } else {
        pushSection(target);
      }
      setActiveTab(target.tab as ActiveTab);
      if (!(descriptor.tab === 'matches' && descriptor.focus === 'conquest-dex')) {
        scrollToTop();
      }
    },
    [developerDiagnosticsEnabled, hubPanel, pushSection, replaceSection, scrollToTop, syncSubPanel],
  );

  const openMobileHome = useCallback(() => {
    setMobileHomeOpen(true);
    pushSection({
      tab: navSection.tab,
      panel: navSection.panel,
      mobileHome: true,
    });
    scrollToTop();
  }, [navSection.panel, navSection.tab, pushSection, scrollToTop]);

  const openRecentView = useCallback(
    (href: string) => {
      const { tab, panel } = parseNavigationParams(href);
      if (!tab) return;
      const nextTab = tab as ActiveTab;
      const resolvedPanel =
        nextTab === 'sync' && panel
          ? resolveHubPanelForDiagnostics(panel as HubPanel, developerDiagnosticsEnabled)
          : panel;
      applySection(nextTab, resolvedPanel, false);
      pushSection({
        tab: nextTab,
        panel: resolvedPanel ?? defaultPanelForTab(nextTab),
        mobileHome: false,
      });
    },
    [applySection, developerDiagnosticsEnabled, pushSection],
  );

  const changeHubPanel = useCallback(
    (requestedPanel: HubPanel) => {
      const panel = resolveHubPanelForDiagnostics(requestedPanel, developerDiagnosticsEnabled);
      setMobileHomeOpen(false);
      setHubPanelState(panel);
      pushSection({ tab: 'sync', panel });
    },
    [developerDiagnosticsEnabled, pushSection],
  );

  const changeTacticsSubTab = useCallback(
    (panel: TacticsPanel) => {
      setMobileHomeOpen(false);
      setTacticsSubTabState(panel);
      pushSection({ tab: 'tactics', panel });
    },
    [pushSection],
  );

  const changeRecruitmentSubTab = useCallback(
    (panel: RecruitmentPanel) => {
      if (!isValidPanel('recruitment', panel) || recruitmentSubTabRef.current === panel) return;
      recruitmentSubTabRef.current = panel;
      setSubPanelRequest(null);
      setMobileHomeOpen(false);
      setRecruitmentSubTabState(panel);
      pushSection({ tab: 'recruitment', panel, mobileHome: false });
    },
    [pushSection],
  );

  const changeSquadSubTab = useCallback(
    (panel: SquadPanel) => {
      if (!isValidPanel('squad', panel) || squadSubTabRef.current === panel) return;
      squadSubTabRef.current = panel;
      setSubPanelRequest(null);
      setMobileHomeOpen(false);
      setSquadSubTabState(panel);
      pushSection({ tab: 'squad', panel, mobileHome: false });
    },
    [pushSection],
  );

  const changeMatchesSubTab = useCallback(
    (panel: MatchesPanel) => {
      if (!isValidPanel('matches', panel) || matchesSubTabRef.current === panel) return;
      matchesSubTabRef.current = panel;
      setSubPanelRequest(null);
      setMobileHomeOpen(false);
      setMatchesSubTabState(panel);
      pushSection({ tab: 'matches', panel, mobileHome: false });
    },
    [pushSection],
  );

  const changeStaffSubTab = useCallback(
    (panel: StaffPanel) => {
      if (!isValidPanel('staff', panel) || staffSubTabRef.current === panel) return;
      staffSubTabRef.current = panel;
      setSubPanelRequest(null);
      setMobileHomeOpen(false);
      setStaffSubTabState(panel);
      pushSection({ tab: 'staff', panel, mobileHome: false });
    },
    [pushSection],
  );

  const clearSubPanelRequest = useCallback(() => {
    setSubPanelRequest(null);
  }, []);

  return {
    activeTab,
    hubPanel,
    tacticsSubTab,
    recruitmentSubTab,
    squadSubTab,
    matchesSubTab,
    staffSubTab,
    recruitmentPanelRequest,
    squadPanelRequest,
    matchesPanelRequest,
    staffPanelRequest,
    mobileHomeOpen,
    setMobileHomeOpen,
    openMobileHome,
    navSection,
    recentViews,
    setActiveTab,
    selectTab,
    changeHubPanel,
    changeTacticsSubTab,
    changeRecruitmentSubTab,
    changeSquadSubTab,
    changeMatchesSubTab,
    changeStaffSubTab,
    openRecentView,
    clearSubPanelRequest,
    scrollToTop,
  };
}
