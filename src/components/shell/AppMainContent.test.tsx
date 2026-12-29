/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
} from '../../test/domTestHarness';
import {
  makeComponentHydratedSave,
  makeComponentMatch,
  makeComponentSquad,
  makeComponentStaff,
} from '../../test/componentFixtures';
import { AppMainContent, type AppMainContentProps } from './AppMainContent';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import { CurrencyProvider } from '../../context/CurrencyContext';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { computeCompetitiveSummary } from '../../utils/competitiveSummary';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';
import type { ActiveTab } from '../../hooks/useAppNavigation';

const NOOP = () => {};

function makeBaseMainProps(overrides: Partial<AppMainContentProps> = {}): AppMainContentProps {
  const players = makeComponentSquad();
  const staff = [makeComponentStaff()];
  const matches = [makeComponentMatch()];
  const hydrated = makeComponentHydratedSave({
    updatedSquad: players,
    updatedStaff: staff,
    updatedMatches: matches,
  });

  return {
    activeTab: 'sync',
    mobileHomeOpen: false,
    isKeyboardOpen: false,
    hydratedFmSave: hydrated,
    liveGovernance: null,
    liveLastMatchTactic: null,
    clubName: 'KVV Zelzate',
    managerName: 'Manager',
    saveDate: '14/03/2027',
    nextFixture: 'vs Lommel',
    leagueStandingSub: '4th · 34 pts',
    balance: '£2.4M',
    wageSpend: '£18.5K/wk',
    summary: computeCompetitiveSummary(matches),
    hasManualMatches: false,
    players,
    staff,
    matches,
    recruitmentCases: [],
    shortlists: [],
    trackedTargets: [],
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    applyToAnalystOnly: false,
    tacticsSubTab: 'pitch',
    dictionaryVersion: 1,
    hubPanel: 'analyst',
    latestJourneyReport: null,
    snapshotResetNonce: 0,
    pendingAnalystPrompt: null,
    externalFmFile: null,
    getLatestJourneyReportAsync: async () => null,
    onSelectTab: NOOP,
    onOpenHome: NOOP,
    onOpenMobileSection: NOOP,
    onQuickSync: NOOP,
    onOpenKnowledgeBase: NOOP,
    onOpenShare: NOOP,
    onPanelChange: NOOP,
    onJourneyReportChange: NOOP,
    onUpdateSaveDate: NOOP,
    onClearPendingPrompt: NOOP,
    onClearExternalFmFile: NOOP,
    onSelectPlayer: NOOP,
    onSelectStaff: NOOP,
    onBusyStateChange: NOOP,
    onAddMatch: NOOP,
    onApplyPlayerUpdates: NOOP,
    onBulkMergePlayers: (() => ({
      updated: 0,
      added: 0,
      skipped: 0,
    })) as unknown as AppMainContentProps['onBulkMergePlayers'],
    onApplyDecodedFmSave: (() =>
      overrides.hydratedFmSave ?? null) as unknown as AppMainContentProps['onApplyDecodedFmSave'],
    onBackgroundSyncStatusChange: NOOP,
    onChangeShape: NOOP,
    onChangeCustomSlots: NOOP,
    onChangeApplyToAnalystOnly: NOOP,
    onSubTabChange: NOOP,
    onAskAnalystPrompt: NOOP,
    onOpenCalibrationLab: NOOP,
    onToggleTrackTarget: () => false,
    onAddCase: NOOP,
    onUpdateCase: NOOP,
    onDeleteCase: NOOP,
    onCreateShortlist: NOOP,
    onDeleteShortlist: NOOP,
    onRemoveFromShortlist: NOOP,
    ...overrides,
  };
}

interface WorkspaceTabFaultCase {
  key: string;
  scopeLabel: string;
  activeTab: ActiveTab;
  mobileHomeOpen: boolean;
  viewport: { width: number; height: number };
}

const WORKSPACE_TAB_FAULT_CASES: readonly WorkspaceTabFaultCase[] = [
  {
    key: 'AppMainContent:MobileClubHome',
    scopeLabel: 'Club Home',
    activeTab: 'sync',
    mobileHomeOpen: true,
    viewport: { width: 390, height: 844 },
  },
  {
    key: 'AppMainContent:AutoSyncWorkspace',
    scopeLabel: 'Hub & AI Analyst',
    activeTab: 'sync',
    mobileHomeOpen: false,
    viewport: { width: 1280, height: 800 },
  },
  {
    key: 'AppMainContent:TacticalWarRoom',
    scopeLabel: 'Tactical War Room',
    activeTab: 'tactics',
    mobileHomeOpen: false,
    viewport: { width: 1280, height: 800 },
  },
  {
    key: 'AppMainContent:SquadAnalyticsTable',
    scopeLabel: 'Squad Analytics',
    activeTab: 'squad',
    mobileHomeOpen: false,
    viewport: { width: 1280, height: 800 },
  },
  {
    key: 'AppMainContent:RecruitmentWorkspace',
    scopeLabel: 'Transfers & Recruitment Audit',
    activeTab: 'recruitment',
    mobileHomeOpen: false,
    viewport: { width: 1280, height: 800 },
  },
  {
    key: 'AppMainContent:StaffDirectory',
    scopeLabel: 'Staff Directory',
    activeTab: 'staff',
    mobileHomeOpen: false,
    viewport: { width: 1280, height: 800 },
  },
  {
    key: 'AppMainContent:MatchLogArchive',
    scopeLabel: 'Match Log Archive',
    activeTab: 'matches',
    mobileHomeOpen: false,
    viewport: { width: 1280, height: 800 },
  },
];

describe('AppMainContent lazy chunk fault boundaries', () => {
  for (const spec of WORKSPACE_TAB_FAULT_CASES) {
    test(`injectLazyModuleFault catches ${spec.key} and recovers via Reload View`, async () => {
      const harness = createComponentTestHarness({
        ...spec.viewport,
        matchMedia: spec.mobileHomeOpen ? () => true : () => false,
      });
      const originalConsoleError = console.error;
      console.error = () => {};

      let unmount: (() => void) | null = null;
      try {
        const disposeFault = injectLazyModuleFault({
          kind: 'component',
          key: spec.key,
          error: new Error(`Simulated chunk load failure for ${spec.key}`),
          times: Infinity,
        });

        const props = makeBaseMainProps({
          activeTab: spec.activeTab,
          mobileHomeOpen: spec.mobileHomeOpen,
        });

        const rendered = render(
          <WorkspaceSessionProvider isDemoMode={false} clubKey="kvv-zelzate" sessionResetNonce={0}>
            <CurrencyProvider currencySymbol="£">
              <CompareTrayProvider>
                <AppMainContent {...props} />
              </CompareTrayProvider>
            </CurrencyProvider>
          </WorkspaceSessionProvider>,
        );
        unmount = rendered.unmount;

        const alert = await screen.findByRole('alert', undefined, { timeout: 5000 });
        assert.match(
          alert.textContent ?? '',
          new RegExp(`${spec.scopeLabel} encountered an unexpected data issue`),
          `Expected AppErrorBoundary fallback for ${spec.key}`,
        );
        const heading = alert.querySelector('h1');
        assert.equal(
          heading !== null,
          true,
          `Expected headingLevel=1 in AppErrorBoundary for ${spec.key}`,
        );

        disposeFault();

        const reloadBtn = await screen.findByRole(
          'button',
          { name: /Reload View/i },
          { timeout: 5000 },
        );
        await act(async () => {
          fireEvent.click(reloadBtn);
        });

        await waitFor(
          () => {
            assert.equal(
              screen.queryByRole('alert') === null,
              true,
              `Expected ${spec.key} to recover cleanly after Reload View`,
            );
          },
          { timeout: 10000 },
        );

        await act(async () => {
          await Promise.resolve();
        });
      } finally {
        if (unmount) {
          await act(async () => {
            unmount?.();
            await Promise.resolve();
          });
        }
        resetLazyModuleFaults();
        console.error = originalConsoleError;
        harness.cleanup();
      }
    });
  }
});
