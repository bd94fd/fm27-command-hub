/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  defaultPanelForTab,
  hasExplicitNavigationTarget,
  isValidPanel,
  parseNavigationParams,
  resolveHubPanelForDiagnostics,
  type HubPanel,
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
  | 'sync'
  | 'tactics'
  | 'squad'
  | 'recruitment'
  | 'staff'
  | 'setpieces'
  | 'matches';

export interface NavSection {
  tab: string;
  panel: string | null;
  mobileHome?: boolean;
}

/** Reads the tab and panels a cold start should open from `?tab=`, `?panel=` and PWA shortcuts. */
export function resolveInitialSection(
  search: string,
  developerDiagnosticsEnabled = false
): {
  tab: ActiveTab;
  hubPanel: HubPanel;
  tacticsSubTab: TacticsPanel;
} {
  const nav = parseNavigationParams(search);
  const launchTab = parsePwaLaunchParams(search).initialTab as ActiveTab | null;
  const panel = nav.panel;
  const rawHubPanel = (panel && isValidPanel('sync', panel) ? panel : 'analyst') as HubPanel;
  return {
    tab: (nav.tab as ActiveTab | null) ?? launchTab ?? 'sync',
    hubPanel: resolveHubPanelForDiagnostics(rawHubPanel, developerDiagnosticsEnabled),
    tacticsSubTab: (panel && isValidPanel('tactics', panel) ? panel : 'pitch') as TacticsPanel,
  };
}

/** `?tab=setpieces` is an old link to a panel inside Tactics, not a tab of its own. */
export function resolveTabTarget(
  tab: ActiveTab,
  hubPanel: HubPanel,
  tacticsPanel?: TacticsPanel
): NavSection {
  if (tab === 'setpieces') return { tab: 'tactics', panel: 'setpieces' };
  if (tab === 'tactics') {
    const resolvedPanel: TacticsPanel =
      tacticsPanel && isValidPanel('tactics', tacticsPanel) ? tacticsPanel : 'pitch';
    return { tab: 'tactics', panel: resolvedPanel };
  }
  if (tab === 'sync') return { tab: 'sync', panel: hubPanel };
  return { tab, panel: defaultPanelForTab(tab) };
}

export interface AppNavigation {
  activeTab: ActiveTab;
  hubPanel: HubPanel;
  tacticsSubTab: TacticsPanel;
  mobileHomeOpen: boolean;
  setMobileHomeOpen: React.Dispatch<React.SetStateAction<boolean>>;
  openMobileHome: () => void;
  navSection: NavSection;
  recentViews: RecentView[];
  setActiveTab: React.Dispatch<React.SetStateAction<ActiveTab>>;
  selectTab: (tab: ActiveTab, overridePanel?: HubPanel | TacticsPanel) => void;
  changeHubPanel: (panel: HubPanel) => void;
  changeTacticsSubTab: (panel: TacticsPanel) => void;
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
  developerDiagnosticsEnabled = false
): AppNavigation {
  const [initial] = useState(() =>
    resolveInitialSection(
      typeof window === 'undefined' ? '' : window.location.search,
      developerDiagnosticsEnabled
    )
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>(initial.tab);
  const [hubPanel, setHubPanelState] = useState<HubPanel>(initial.hubPanel);
  const [tacticsSubTab, setTacticsSubTabState] = useState<TacticsPanel>(
    initial.tacticsSubTab
  );
  const [mobileHomeOpen, setMobileHomeOpen] = useState<boolean>(() =>
    typeof window === 'undefined'
      ? true
      : !hasExplicitNavigationTarget(window.location.search)
  );
  const [recentViews, setRecentViews] = useState<RecentView[]>(() =>
    readRecentViews(browserViewStorage())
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
            : defaultPanelForTab(activeTab),
      mobileHome: mobileHomeOpen,
    }),
    [activeTab, hubPanel, mobileHomeOpen, tacticsSubTab]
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

  const applySection = useCallback(
    (tab: ActiveTab, panel: string | null, mobileHome?: boolean) => {
      setActiveTab(tab);
      if (tab === 'sync' && panel) setHubPanelState(resolveHubPanelForDiagnostics(panel as HubPanel, developerDiagnosticsEnabled));
      if (tab === 'tactics' && panel) setTacticsSubTabState(panel as TacticsPanel);
      if (typeof mobileHome === 'boolean') setMobileHomeOpen(mobileHome);
      scrollToTop();
    },
    [developerDiagnosticsEnabled, scrollToTop]
  );

  const { pushSection, replaceSection } = useSectionHistory(navSection, (next) =>
    applySection(next.tab as ActiveTab, next.panel, next.mobileHome)
  );

  useEffect(() => {
    if (!developerDiagnosticsEnabled && hubPanel === 'quality') {
      setHubPanelState('analyst');
      if (activeTab === 'sync') {
        replaceSection({ tab: 'sync', panel: 'analyst', mobileHome: mobileHomeOpen });
      }
    }
  }, [activeTab, developerDiagnosticsEnabled, hubPanel, mobileHomeOpen, replaceSection]);

  const selectTab = useCallback(
    (tab: ActiveTab, overridePanel?: HubPanel | TacticsPanel) => {
      const requestedHubPanel: HubPanel =
        tab === 'sync' && overridePanel && isValidPanel('sync', overridePanel)
          ? (overridePanel as HubPanel)
          : hubPanel;
      const nextHubPanel = resolveHubPanelForDiagnostics(
        requestedHubPanel,
        developerDiagnosticsEnabled
      );
      if (tab === 'sync' && (requestedHubPanel !== hubPanel || nextHubPanel !== hubPanel)) {
        setHubPanelState(nextHubPanel);
      }
      const nextTacticsPanel: TacticsPanel =
        tab === 'tactics' && overridePanel && isValidPanel('tactics', overridePanel)
          ? (overridePanel as TacticsPanel)
          : 'pitch';
      const target: NavSection = {
        ...resolveTabTarget(tab, nextHubPanel, nextTacticsPanel),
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
    [developerDiagnosticsEnabled, hubPanel, pushSection, replaceSection, scrollToTop]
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
      setMobileHomeOpen(false);
      setActiveTab(nextTab);
      if (nextTab === 'sync' && resolvedPanel) setHubPanelState(resolvedPanel as HubPanel);
      if (nextTab === 'tactics' && resolvedPanel) {
        setTacticsSubTabState(resolvedPanel as TacticsPanel);
      }
      pushSection({
        tab: nextTab,
        panel: resolvedPanel ?? defaultPanelForTab(nextTab),
        mobileHome: false,
      });
      scrollToTop();
    },
    [developerDiagnosticsEnabled, pushSection, scrollToTop]
  );

  const changeHubPanel = useCallback(
    (requestedPanel: HubPanel) => {
      const panel = resolveHubPanelForDiagnostics(
        requestedPanel,
        developerDiagnosticsEnabled
      );
      setMobileHomeOpen(false);
      setHubPanelState(panel);
      pushSection({ tab: 'sync', panel });
    },
    [developerDiagnosticsEnabled, pushSection]
  );

  const changeTacticsSubTab = useCallback(
    (panel: TacticsPanel) => {
      setMobileHomeOpen(false);
      setTacticsSubTabState(panel);
      pushSection({ tab: 'tactics', panel });
    },
    [pushSection]
  );

  return {
    activeTab,
    hubPanel,
    tacticsSubTab,
    mobileHomeOpen,
    setMobileHomeOpen,
    openMobileHome,
    navSection,
    recentViews,
    setActiveTab,
    selectTab,
    changeHubPanel,
    changeTacticsSubTab,
    openRecentView,
    scrollToTop,
  };
}
