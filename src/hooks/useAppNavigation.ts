/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  defaultPanelForTab,
  hasExplicitNavigationTarget,
  isValidPanel,
  normalizeNavigationTarget,
  parseNavigationParams,
  resolveHubPanelForDiagnostics,
  type HubPanel,
  type RecruitmentPanel,
  type SelectTabArgs,
  type SelectTabHandler,
  type SquadPanel,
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
  explicitRecruitmentPanel: RecruitmentPanel | null;
  explicitSquadPanel: SquadPanel | null;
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
  return {
    tab: (nav.tab as ActiveTab | null) ?? launchTab ?? 'sync',
    hubPanel: resolveHubPanelForDiagnostics(rawHubPanel, developerDiagnosticsEnabled),
    tacticsSubTab: (panel && isValidPanel('tactics', panel) ? panel : 'pitch') as TacticsPanel,
    recruitmentPanel: explicitRecruitmentPanel ?? 'decisions',
    squadPanel: explicitSquadPanel ?? 'table',
    explicitRecruitmentPanel,
    explicitSquadPanel,
  };
}

/** `?tab=setpieces` is an old link to a panel inside Tactics, not a tab of its own. */
export function resolveTabTarget(
  tab: ActiveTab,
  hubPanel: HubPanel,
  tacticsPanel?: TacticsPanel,
  recruitmentPanel?: RecruitmentPanel,
  squadPanel?: SquadPanel,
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
  recruitmentPanelRequest: { view: RecruitmentPanel; requestId: number } | null;
  squadPanelRequest: { view: SquadPanel; requestId: number } | null;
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
  openRecentView: (href: string) => void;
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
  const recruitmentSubTabRef = useRef<RecruitmentPanel>(initial.recruitmentPanel);
  recruitmentSubTabRef.current = recruitmentSubTab;
  const squadSubTabRef = useRef<SquadPanel>(initial.squadPanel);
  squadSubTabRef.current = squadSubTab;
  const [subPanelRequest, setSubPanelRequest] = useState<
    | { tab: 'recruitment'; view: RecruitmentPanel; requestId: number }
    | { tab: 'squad'; view: SquadPanel; requestId: number }
    | null
  >(() =>
    initial.explicitRecruitmentPanel
      ? { tab: 'recruitment', view: initial.explicitRecruitmentPanel, requestId: 1 }
      : initial.explicitSquadPanel
        ? { tab: 'squad', view: initial.explicitSquadPanel, requestId: 1 }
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
                : defaultPanelForTab(activeTab),
      mobileHome: mobileHomeOpen,
    }),
    [activeTab, hubPanel, mobileHomeOpen, recruitmentSubTab, squadSubTab, tacticsSubTab],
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

  const syncSubPanel = useCallback((tab: 'recruitment' | 'squad', panel: string | null) => {
    const view = panel && isValidPanel(tab, panel) ? panel : defaultPanelForTab(tab)!;
    if (tab === 'recruitment') {
      recruitmentSubTabRef.current = view as RecruitmentPanel;
      setRecruitmentSubTabState(view as RecruitmentPanel);
    } else {
      squadSubTabRef.current = view as SquadPanel;
      setSquadSubTabState(view as SquadPanel);
    }
    setSubPanelRequest(
      (prev) =>
        ({
          tab,
          view,
          requestId: (prev?.requestId ?? 0) + 1,
        }) as
          | { tab: 'recruitment'; view: RecruitmentPanel; requestId: number }
          | { tab: 'squad'; view: SquadPanel; requestId: number },
    );
  }, []);

  const applySection = useCallback(
    (tab: ActiveTab, panel: string | null, mobileHome?: boolean) => {
      setActiveTab(tab);
      if (tab === 'sync' && panel)
        setHubPanelState(
          resolveHubPanelForDiagnostics(panel as HubPanel, developerDiagnosticsEnabled),
        );
      if (tab === 'tactics' && panel) setTacticsSubTabState(panel as TacticsPanel);
      if (tab === 'recruitment' || tab === 'squad') syncSubPanel(tab, panel);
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
      if ((descriptor.tab === 'recruitment' || descriptor.tab === 'squad') && descriptor.panel) {
        syncSubPanel(descriptor.tab, descriptor.panel);
      }
      const target: NavSection = {
        ...resolveTabTarget(
          tab,
          nextHubPanel,
          nextTacticsPanel,
          recruitmentSubTabRef.current,
          squadSubTabRef.current,
        ),
        mobileHome: false,
      };
      if (tab === 'setpieces') {
        setTacticsSubTabState('setpieces');
      } else if (tab === 'tactics') {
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
      scrollToTop();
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
      setMobileHomeOpen(false);
      setSquadSubTabState(panel);
      pushSection({ tab: 'squad', panel, mobileHome: false });
    },
    [pushSection],
  );

  return {
    activeTab,
    hubPanel,
    tacticsSubTab,
    recruitmentSubTab,
    squadSubTab,
    recruitmentPanelRequest,
    squadPanelRequest,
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
    openRecentView,
    scrollToTop,
  };
}
