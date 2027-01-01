/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R582 regression tests:
 * 1. Shared workspace recruitment dossier state (agentQuotes + clubDnaWeights)
 *    between WorkspaceSessionProvider, RecruitmentWorkspace, and global AppOverlays
 *    ScoutTargetDetailModal (single modal mount + required props + Ask Analyst handoff).
 * 2. Command Palette merged scout targets opening directly into ScoutTargetDetailModal,
 *    typed sub-tab routing across Hub/Tactics/Recruitment/Squad, preference override on
 *    explicit navigation, and split Set Pieces vs Squad Training destinations.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import {
  RecruitmentDossierProvider,
  useWorkspaceRecruitmentDossier,
} from '../context/RecruitmentDossierContext';
import { useRecruitmentDossierState } from '../hooks/useRecruitmentDossierState';
import { useAppNavigation, type AppNavigation } from '../hooks/useAppNavigation';
import type { RecruitmentTarget } from '../types/fmSave';
import { createMemoryStorage } from '../utils/browserStorage';
import { DEFAULT_CLUB_DNA_WEIGHTS } from '../utils/clubDnaWeightsSchema';
import { FORMATION_PRESET_KEYS } from '../utils/formationPresetKeys';
import { subscribeFeedback, type FeedbackMessage } from '../utils/feedbackBus';
import {
  normalizeNavigationTarget,
  type NavigationDescriptor,
  type SelectTabHandler,
} from '../utils/navigationUrl';
import { rankPaletteItems } from '../utils/paletteSearch';
import type { ShortlistAgentQuote } from '../utils/shortlistAgentQuotes';
import { buildCommandPaletteNavItems, CommandPaletteModal } from './CommandPaletteModal';
import { ScoutTargetDetailModal } from './ScoutTargetDetailModal';
import { SquadAnalyticsTable } from './SquadAnalyticsTable';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function makeScoutTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 8801,
    name: 'Tomasz Kowalski',
    age: 22,
    nationality: 'Poland',
    currentClub: 'Lech Poznan',
    primaryPosition: 'ST (C)',
    positionRatings: { 'ST (C)': 20, 'AM (R)': 15 },
    isFreeAgent: false,
    contractExpiryMonths: 14,
    currentWagePw: 1800,
    demandedWageEur: 2200,
    expires: '2028-06-30',
    personality: 'Resolute',
    shortlistOrigin: 'in_game_shortlist',
    attributes: {
      pace: 15,
      acceleration: 15,
      finishing: 15,
      composure: 14,
      offTheBall: 15,
      firstTouch: 14,
      determination: 15,
      workRate: 14,
      stamina: 14,
    },
    ...overrides,
  };
}

describe('R582: Shared recruitment dossier state & single global ScoutTargetDetailModal', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('shared WorkspaceSessionProvider dossier state propagates agent quotes and Club DNA weights to ScoutTargetDetailModal with undoable clear', () => {
    const storage = createMemoryStorage();
    const target = makeScoutTarget();
    const squad = makeComponentSquad();
    const analystPrompts: string[] = [];
    const feedbackEvents: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((event) => feedbackEvents.push(event));

    let closeCount = 0;

    function SharedHarness() {
      const dossier = useRecruitmentDossierState({
        storage,
        isDemoMode: false,
        sessionResetNonce: 0,
      });

      return (
        <CurrencyProvider currencySymbol="£">
          <WorkspaceSessionProvider
            storage={storage}
            isDemoMode={false}
            sessionResetNonce={0}
            clubKey="test-club"
          >
            <RecruitmentDossierProvider value={dossier}>
              <DossierMutatorAndModal />
            </RecruitmentDossierProvider>
          </WorkspaceSessionProvider>
        </CurrencyProvider>
      );
    }

    function DossierMutatorAndModal() {
      const { agentQuotes, clubDnaWeights, saveAgentQuote, clearAgentQuote, setClubDnaWeights } =
        useWorkspaceRecruitmentDossier();

      return (
        <div>
          <button
            type="button"
            onClick={() =>
              saveAgentQuote({
                targetUid: target.uid,
                dealType: 'permanent',
                interest: 'interested',
                quotedWagePw: 2400,
                quotedFee: 450_000,
                notes: 'Keen on first-team role',
                updatedAt: '2027-04-01T10:00:00.000Z',
              } satisfies ShortlistAgentQuote)
            }
          >
            Save Quote
          </button>
          <button type="button" onClick={() => clearAgentQuote(target.uid, target.name)}>
            Clear Quote
          </button>
          <button
            type="button"
            onClick={() =>
              setClubDnaWeights({
                physicalIntensity: 45,
                technicalSecurity: 25,
                tacticalDiscipline: 20,
                aerialDominance: 10,
              })
            }
          >
            Update DNA
          </button>
          <span data-testid="dna-physical">{clubDnaWeights.physicalIntensity}</span>
          <ScoutTargetDetailModal
            target={target}
            agentQuote={agentQuotes[target.uid] ?? null}
            clubDnaWeights={clubDnaWeights}
            squadPlayers={squad}
            isTracked
            onToggleTrack={() => {}}
            onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
            onClose={() => {
              closeCount += 1;
            }}
          />
        </div>
      );
    }

    try {
      render(<SharedHarness />);

      // Initially default DNA weights
      assert.equal(
        screen.getByTestId('dna-physical').textContent,
        String(DEFAULT_CLUB_DNA_WEIGHTS.physicalIntensity),
      );

      // Mutate quote & DNA through shared context -> ScoutTargetDetailModal immediately sees them
      fireEvent.click(screen.getByRole('button', { name: 'Save Quote' }));
      fireEvent.click(screen.getByRole('button', { name: 'Update DNA' }));

      assert.equal(screen.getByTestId('dna-physical').textContent, '45');

      // Ask Analyst includes verified quote details and closes the modal
      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst About Kowalski/i }));
      assert.equal(closeCount, 1);
      assert.equal(analystPrompts.length, 1);
      assert.match(analystPrompts[0], /VERIFIED/);
      assert.match(analystPrompts[0], /Keen on first-team role/);

      // Clearing quote emits an undoable toast that restores the quote idempotently
      fireEvent.click(screen.getByRole('button', { name: 'Clear Quote' }));
      const undoEvent = feedbackEvents.find((e) => e.action?.label === 'Undo');
      assert.ok(undoEvent?.action, 'Expected Undo feedback event after clearing quote');

      act(() => {
        undoEvent.action?.run();
      });

      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst About Kowalski/i }));
      assert.equal(analystPrompts.length, 2);
      assert.match(analystPrompts[1], /VERIFIED/);
    } finally {
      unsubscribe();
    }
  });

  test('RecruitmentWorkspace delegates dossier opening globally without mounting a duplicate ScoutTargetDetailModal', () => {
    const recruitmentSrc = readSrc('src/components/RecruitmentWorkspace.tsx');
    const overlaysSrc = readSrc('src/components/shell/AppOverlays.tsx');

    assert.doesNotMatch(recruitmentSrc, /ScoutTargetDetailModal/);
    assert.match(recruitmentSrc, /useWorkspaceRecruitmentDossier/);
    assert.match(overlaysSrc, /const ScoutTargetDetailModal = createRetryableLazy\(/);
    assert.match(overlaysSrc, /useWorkspaceRecruitmentDossier/);
  });
});

describe('R582: Command Palette scout targets & typed sub-tab routing', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('buildCommandPaletteNavItems routes Contracts & Loans, Shortlist, Depth Audit, League Report, Matchday Companion, Set Pieces, Squad Training, and Staff even when staffCount is 0', () => {
    const calls: NavigationDescriptor[] = [];
    let closedCount = 0;

    const onSelectTab: SelectTabHandler = (...args) => {
      calls.push(normalizeNavigationTarget(...args));
    };

    const items = buildCommandPaletteNavItems({
      playersCount: 25,
      staffCount: 0,
      scoutTargetsCount: 4,
      onSelectTab,
      onOpenKnowledgeBase: () => {},
      onClose: () => {
        closedCount += 1;
      },
    });

    const contractsLoans = items.find((i) => i.id === 'nav-contracts-loans');
    const shortlist = items.find((i) => i.id === 'nav-shortlist');
    const depthAudit = items.find((i) => i.id === 'nav-squad-depth-audit');
    const leagueReport = items.find((i) => i.id === 'nav-league');
    const matchdayCompanion = items.find((i) => i.id === 'nav-matchday-companion');
    const staff = items.find((i) => i.id === 'nav-staff');
    const setPieces = items.find((i) => i.id === 'nav-setpieces');
    const training = items.find((i) => i.id === 'nav-training');

    assert.ok(contractsLoans);
    assert.ok(shortlist);
    assert.ok(depthAudit);
    assert.ok(leagueReport);
    assert.ok(matchdayCompanion);
    assert.ok(staff);
    assert.ok(setPieces);
    assert.ok(training);
    assert.equal(
      items.find((i) => i.id === 'nav-contracts'),
      undefined,
    );
    assert.equal(
      items.find((i) => i.id === 'nav-loans'),
      undefined,
    );

    assert.equal(contractsLoans.title, 'Contracts & Loan Decisions');
    assert.equal(staff.title, 'Staff Directory');
    assert.equal(setPieces.title, 'Set Pieces');
    assert.doesNotMatch(setPieces.title, /Training/i);
    assert.equal(training.title, 'Squad Training & Mentoring');

    contractsLoans.onSelect();
    shortlist.onSelect();
    depthAudit.onSelect();
    leagueReport.onSelect();
    matchdayCompanion.onSelect();
    staff.onSelect();
    setPieces.onSelect();
    training.onSelect();

    assert.deepEqual(calls, [
      { tab: 'recruitment', panel: 'decisions' },
      { tab: 'recruitment', panel: 'shortlist' },
      { tab: 'recruitment', panel: 'audit' },
      { tab: 'sync', panel: 'league' },
      { tab: 'tactics', panel: 'prep' },
      { tab: 'staff', panel: 'directory' },
      { tab: 'tactics', panel: 'setpieces' },
      { tab: 'squad', panel: 'training' },
    ]);
    assert.equal(closedCount, 8);

    // TacticalWarRoom no longer renders stale "Set Pieces & Training" labels
    const tacticsSrc = readSrc('src/components/TacticalWarRoom.tsx');
    assert.doesNotMatch(tacticsSrc, /Set Pieces & Training/);
  });

  test('nav-matchday-companion invokes onOpenMatchdayCompanion when provided and falls back to tactics/prep when omitted', () => {
    const navCalls: NavigationDescriptor[] = [];
    let companionCalls = 0;
    let closedCount = 0;

    const onSelectTab: SelectTabHandler = (...args) => {
      navCalls.push(normalizeNavigationTarget(...args));
    };

    const items = buildCommandPaletteNavItems({
      playersCount: 25,
      staffCount: 5,
      scoutTargetsCount: 2,
      onSelectTab,
      onOpenMatchdayCompanion: () => {
        companionCalls += 1;
      },
      onOpenKnowledgeBase: () => {},
      onClose: () => {
        closedCount += 1;
      },
    });

    const matchdayCompanion = items.find((i) => i.id === 'nav-matchday-companion');
    assert.ok(matchdayCompanion);
    matchdayCompanion.onSelect();
    assert.equal(companionCalls, 1);
    assert.equal(closedCount, 1);
    assert.deepEqual(navCalls, []);

    render(
      <CommandPaletteModal
        isOpen
        onClose={() => {
          closedCount += 1;
        }}
        players={makeComponentSquad()}
        staff={[]}
        scoutTargets={[]}
        activeShape={FORMATION_PRESET_KEYS[0]}
        onSelectTab={onSelectTab}
        onOpenMatchdayCompanion={() => {
          companionCalls += 1;
        }}
        onSelectPlayer={() => {}}
        onSelectStaff={() => {}}
        onChangeShape={() => {}}
        onOpenKnowledgeBase={() => {}}
        usageSignalsEnabled={false}
        onToggleUsageSignals={() => {}}
      />,
    );

    fireEvent.click(screen.getByText('Matchday Companion'));
    assert.equal(companionCalls, 2);
    assert.equal(closedCount, 2);
    assert.deepEqual(navCalls, []);
  });

  test('R641: CommandPaletteModal hides Developer diagnostics on empty query when off, surfaces it on search, and shows it on empty query when enabled', () => {
    const baseProps = {
      isOpen: true,
      onClose: () => {},
      players: makeComponentSquad(),
      staff: [],
      scoutTargets: [],
      activeShape: FORMATION_PRESET_KEYS[0],
      onSelectTab: () => {},
      onSelectPlayer: () => {},
      onSelectStaff: () => {},
      onChangeShape: () => {},
      onOpenKnowledgeBase: () => {},
      usageSignalsEnabled: false,
      onToggleUsageSignals: () => {},
      onToggleDeveloperDiagnostics: () => {},
    };

    const { rerender } = render(
      <CommandPaletteModal {...baseProps} developerDiagnosticsEnabled={false} />,
    );

    assert.equal(screen.queryByText(/Developer diagnostics/i), null);
    assert.ok(screen.getByText('Staff Directory'));
    assert.ok(screen.getByText('League Report'));
    assert.ok(screen.getByText('Matchday Companion'));
    assert.ok(screen.getByText('Shortlist'));
    assert.ok(screen.getByText('Squad Depth Audit'));

    const searchInput = screen.getByRole('combobox');
    fireEvent.change(searchInput, { target: { value: 'diagnostics' } });
    assert.ok(screen.getByText('Developer diagnostics: Off'));

    fireEvent.change(searchInput, { target: { value: 'calibration' } });
    assert.ok(screen.getByText('Developer diagnostics: Off'));

    fireEvent.change(searchInput, { target: { value: '' } });
    assert.equal(screen.queryByText(/Developer diagnostics/i), null);

    rerender(<CommandPaletteModal {...baseProps} developerDiagnosticsEnabled={true} />);
    assert.ok(screen.getByText('Developer diagnostics: On'));
  });

  test('CommandPaletteModal opens scout targets directly via onOpenShortlistTarget and routes Formation Presets to tactics/pitch', () => {
    const target = makeScoutTarget({ uid: 9911, name: 'Lukas Novotny' });
    const openedTargets: RecruitmentTarget[] = [];
    const navCalls: NavigationDescriptor[] = [];
    let closedCount = 0;

    const onSelectTab: SelectTabHandler = (...args) => {
      navCalls.push(normalizeNavigationTarget(...args));
    };

    render(
      <CommandPaletteModal
        isOpen
        onClose={() => {
          closedCount += 1;
        }}
        players={makeComponentSquad()}
        staff={[]}
        scoutTargets={[target]}
        activeShape={FORMATION_PRESET_KEYS[0]}
        onSelectTab={onSelectTab}
        onSelectPlayer={() => {}}
        onSelectStaff={() => {}}
        onOpenShortlistTarget={(t) => openedTargets.push(t)}
        onChangeShape={() => {}}
        onOpenKnowledgeBase={() => {}}
        usageSignalsEnabled={false}
        onToggleUsageSignals={() => {}}
      />,
    );

    const searchInput = screen.getByRole('combobox');

    // Search for scout target -> clicking opens dossier directly via onOpenShortlistTarget
    fireEvent.change(searchInput, { target: { value: 'Novotny' } });
    fireEvent.click(screen.getByText('Lukas Novotny'));

    assert.equal(openedTargets.length, 1);
    assert.equal(openedTargets[0].uid, 9911);
    assert.equal(
      navCalls.length,
      0,
      'Opening a scout target should open the dossier directly without switching tabs',
    );
    assert.equal(closedCount, 1);

    // Search for a formation preset -> clicking routes to tactics/pitch
    fireEvent.change(searchInput, { target: { value: '4-3-3' } });
    fireEvent.click(screen.getByText(/4-3-3/));
    assert.deepEqual(navCalls, [{ tab: 'tactics', panel: 'pitch' }]);
    assert.equal(closedCount, 2);
  });

  test('useAppNavigation emits monotonic recruitmentPanelRequest and squadPanelRequest on explicit sub-tab navigation', () => {
    const navRef: { current: AppNavigation | null } = { current: null };

    function NavProbe() {
      navRef.current = useAppNavigation(() => false, false);
      return null;
    }

    render(<NavProbe />);
    assert.ok(navRef.current);

    act(() => {
      navRef.current!.selectTab('recruitment', 'decisions');
    });
    assert.equal(navRef.current!.activeTab, 'recruitment');
    assert.equal(navRef.current!.recruitmentPanelRequest?.view, 'decisions');
    const firstRecId = navRef.current!.recruitmentPanelRequest!.requestId;

    act(() => {
      navRef.current!.selectTab('squad', 'training');
    });
    assert.equal(navRef.current!.activeTab, 'squad');
    assert.equal(navRef.current!.squadPanelRequest?.view, 'training');
    const firstSquadId = navRef.current!.squadPanelRequest!.requestId;

    // Re-selecting the same panel bumps requestId so stored view preferences are overridden again
    act(() => {
      navRef.current!.selectTab('squad', 'training');
    });
    assert.ok(navRef.current!.squadPanelRequest!.requestId > firstSquadId);
    assert.ok(firstRecId >= 1);
  });

  test('SquadAnalyticsTable externalViewRequest overrides persisted squadView preference', () => {
    const storage = createMemoryStorage();
    storage.setItem('fm27_squad_view_mode', 'analytics');

    const squad = makeComponentSquad();
    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <WorkspaceSessionProvider
            storage={storage}
            isDemoMode={false}
            sessionResetNonce={0}
            clubKey="test-club"
          >
            <SquadAnalyticsTable
              players={squad}
              onSelectPlayer={() => {}}
              externalViewRequest={{ view: 'training', requestId: 1 }}
            />
          </WorkspaceSessionProvider>
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Training tab should be selected despite stored 'analytics' preference
    const trainingTab = screen.getByRole('tab', { name: /Training/i });
    assert.equal(trainingTab.getAttribute('aria-selected'), 'true');

    // Explicit request to 'table' overrides again when requestId increments
    rerender(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <WorkspaceSessionProvider
            storage={storage}
            isDemoMode={false}
            sessionResetNonce={0}
            clubKey="test-club"
          >
            <SquadAnalyticsTable
              players={squad}
              onSelectPlayer={() => {}}
              externalViewRequest={{ view: 'table', requestId: 2 }}
            />
          </WorkspaceSessionProvider>
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    const tableTab = screen.getByRole('tab', { name: /Players/i });
    assert.equal(tableTab.getAttribute('aria-selected'), 'true');
  });

  test('compile-time type guards reject mismatched tab/panel pairs and missing ScoutTargetDetailModal required props', () => {
    const verifySelectTab = (selectTab: SelectTabHandler) => {
      selectTab('sync', 'finances');
      selectTab('tactics', 'pitch');
      selectTab('recruitment', 'decisions');
      selectTab('squad', 'training');
      selectTab('matches', 'trends');
      selectTab('staff', 'targets');
      // @ts-expect-error pitch is not a valid SquadPanel
      selectTab('squad', 'pitch');
      // @ts-expect-error training is not a valid RecruitmentPanel
      selectTab('recruitment', 'training');
      // @ts-expect-error analyst is not a valid MatchesPanel
      selectTab('matches', 'analyst');
    };

    const verifyModalProps = () => {
      return (
        // @ts-expect-error agentQuote, clubDnaWeights, and onAskAnalyst are required
        <ScoutTargetDetailModal
          target={null}
          squadPlayers={[]}
          isTracked={false}
          onToggleTrack={() => {}}
          onClose={() => {}}
        />
      );
    };

    assert.equal(typeof verifySelectTab, 'function');
    assert.equal(typeof verifyModalProps, 'function');
  });

  test('R671: CommandPaletteModal exposes all 10 new sub-panels, 3 overlay actions, and gates Data & Save and Binary Calibration Lab on developerDiagnosticsEnabled', () => {
    const navCalls: NavigationDescriptor[] = [];
    const overlayCalls: string[] = [];
    let closedCount = 0;

    const onSelectTab: SelectTabHandler = (...args) => {
      navCalls.push(normalizeNavigationTarget(...args));
    };

    const itemsOff = buildCommandPaletteNavItems({
      playersCount: 25,
      staffCount: 8,
      scoutTargetsCount: 4,
      onSelectTab,
      onOpenKnowledgeBase: () => overlayCalls.push('kb'),
      onOpenShare: () => overlayCalls.push('share'),
      onOpenSaveLibrary: () => overlayCalls.push('saveLibrary'),
      developerDiagnosticsEnabled: false,
      onOpenCalibrationLab: (tab) => overlayCalls.push(`calibration:${tab ?? ''}`),
      onClose: () => {
        closedCount += 1;
      },
    });

    // Dev-gated items must be absent when developerDiagnosticsEnabled is false
    assert.equal(
      itemsOff.find((i) => i.id === 'nav-data-save'),
      undefined,
    );
    assert.equal(
      itemsOff.find((i) => i.id === 'nav-calibration-lab'),
      undefined,
    );

    // All 9 non-dev new sub-panels and 2 non-dev overlay actions are present and route accurately
    const expectedRoutes: Array<[string, NavigationDescriptor]> = [
      ['nav-relegated-raids', { tab: 'recruitment', panel: 'raids' }],
      ['nav-squad-analytics', { tab: 'squad', panel: 'analytics' }],
      ['nav-squad-compare', { tab: 'squad', panel: 'compare' }],
      ['nav-squad-progression', { tab: 'squad', panel: 'progression' }],
      ['nav-matches-trends', { tab: 'matches', panel: 'trends' }],
      ['nav-staff-matrix', { tab: 'staff', panel: 'matrix' }],
      ['nav-staff-chart', { tab: 'staff', panel: 'chart' }],
      ['nav-staff-jobs', { tab: 'staff', panel: 'jobs' }],
      ['nav-staff-targets', { tab: 'staff', panel: 'targets' }],
    ];
    for (const [id, expected] of expectedRoutes) {
      const item = itemsOff.find((i) => i.id === id);
      assert.ok(item, `Expected palette item ${id}`);
      navCalls.length = 0;
      item.onSelect();
      assert.deepEqual(navCalls, [expected]);
    }

    const shareItem = itemsOff.find((i) => i.id === 'nav-share-report');
    const saveLibItem = itemsOff.find((i) => i.id === 'nav-save-library');
    assert.ok(shareItem);
    assert.ok(saveLibItem);
    shareItem.onSelect();
    saveLibItem.onSelect();
    assert.deepEqual(overlayCalls, ['share', 'saveLibrary']);

    // When developerDiagnosticsEnabled is true, Data & Save and Binary Calibration Lab are included
    const itemsOn = buildCommandPaletteNavItems({
      playersCount: 25,
      staffCount: 8,
      scoutTargetsCount: 4,
      onSelectTab,
      onOpenKnowledgeBase: () => overlayCalls.push('kb'),
      onOpenShare: () => overlayCalls.push('share'),
      onOpenSaveLibrary: () => overlayCalls.push('saveLibrary'),
      developerDiagnosticsEnabled: true,
      onOpenCalibrationLab: (tab) => overlayCalls.push(`calibration:${tab ?? ''}`),
      onClose: () => {
        closedCount += 1;
      },
    });
    const dataSaveItem = itemsOn.find((i) => i.id === 'nav-data-save');
    const calibrationItem = itemsOn.find((i) => i.id === 'nav-calibration-lab');
    assert.ok(dataSaveItem);
    assert.ok(calibrationItem);
    navCalls.length = 0;
    overlayCalls.length = 0;
    dataSaveItem.onSelect();
    calibrationItem.onSelect();
    assert.deepEqual(navCalls, [{ tab: 'sync', panel: 'quality' }]);
    assert.deepEqual(overlayCalls, ['calibration:roles']);
    assert.equal(closedCount, 13);

    // Search integration inside CommandPaletteModal for keywords and dev gating
    const baseProps = {
      isOpen: true,
      onClose: () => {},
      players: makeComponentSquad(),
      staff: [],
      scoutTargets: [],
      activeShape: FORMATION_PRESET_KEYS[0],
      onSelectTab,
      onSelectPlayer: () => {},
      onSelectStaff: () => {},
      onChangeShape: () => {},
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => overlayCalls.push('modal-share'),
      onOpenSaveLibrary: () => overlayCalls.push('modal-save-library'),
      onOpenCalibrationLab: (tab?: 'roles' | 'instructions' | 'diff' | 'governance') =>
        overlayCalls.push(`modal-calibration:${tab ?? ''}`),
      usageSignalsEnabled: false,
      onToggleUsageSignals: () => {},
      onToggleDeveloperDiagnostics: () => {},
    };

    const { rerender } = render(
      <CommandPaletteModal {...baseProps} developerDiagnosticsEnabled={false} />,
    );
    const searchInput = screen.getByRole('combobox');

    fireEvent.change(searchInput, { target: { value: 'org chart' } });
    assert.ok(screen.getByText('Staff Org Chart'));

    fireEvent.change(searchInput, { target: { value: 'save library' } });
    assert.ok(screen.getByText('Save Library'));

    fireEvent.change(searchInput, { target: { value: 'raids' } });
    assert.ok(screen.getByText('Relegated Club Raids'));

    fireEvent.change(searchInput, { target: { value: 'calibration' } });
    assert.equal(screen.queryByText('Binary Calibration Lab'), null);
    assert.equal(screen.queryByText('Data & Save'), null);

    rerender(<CommandPaletteModal {...baseProps} developerDiagnosticsEnabled={true} />);
    fireEvent.change(searchInput, { target: { value: 'calibration' } });
    assert.ok(screen.getByText('Binary Calibration Lab'));

    fireEvent.change(searchInput, { target: { value: 'verification' } });
    assert.ok(screen.getByText('Data & Save'));
  });

  test('R713: CommandPaletteModal emits privacy-safe command_palette_item_selected for keyboard and pointer selections and skips when disabling Usage signals', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r713_command_palette_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const selectedPlayers: string[] = [];
      let selectedTabCalls = 0;
      let usageToggleCalls = 0;

      const squadPlayer = makeComponentPlayer({
        id: 'p-secret-99',
        name: 'Jan Peeters',
        position: 'ST',
      });

      const baseProps = {
        isOpen: true,
        onClose: () => {},
        players: [squadPlayer],
        staff: [],
        scoutTargets: [],
        activeShape: FORMATION_PRESET_KEYS[0],
        onSelectTab: () => {
          selectedTabCalls += 1;
        },
        onSelectPlayer: (player: { name: string }) => {
          selectedPlayers.push(player.name);
        },
        onSelectStaff: () => {},
        onChangeShape: () => {},
        onOpenKnowledgeBase: () => {},
        usageSignalsEnabled: true,
        onToggleUsageSignals: () => {
          usageToggleCalls += 1;
        },
      };

      const { unmount } = render(<CommandPaletteModal {...baseProps} />);
      const searchInput = screen.getByRole('combobox');

      // 1. Pointer selection from default list (empty query -> used_search: false)
      const options = screen.getAllByRole('option');
      assert.ok(options.length > 0);
      fireEvent.click(options[0]);
      assert.equal(selectedTabCalls, 1);

      // 2. Whitespace-only query keeps used_search: false
      fireEvent.change(searchInput, { target: { value: '   ' } });
      fireEvent.keyDown(searchInput, { key: 'Enter' });

      // 3. Search query + keyboard Enter selection on a Squad Player
      fireEvent.change(searchInput, { target: { value: 'Jan Peeters' } });
      fireEvent.keyDown(searchInput, { key: 'Enter' });
      assert.deepEqual(selectedPlayers, ['Jan Peeters']);

      // 4. Selecting settings-usage-signals while enabled disables Usage signals without emitting
      fireEvent.change(searchInput, { target: { value: 'Usage signals' } });
      fireEvent.keyDown(searchInput, { key: 'Enter' });
      assert.equal(usageToggleCalls, 1);

      unmount();

      const selectionEvents = captured.filter((c) => c.event === 'command_palette_item_selected');
      assert.deepEqual(selectionEvents, [
        {
          event: 'command_palette_item_selected',
          properties: {
            app_version: '1.0.0',
            category: 'navigation',
            input_method: 'pointer',
            used_search: false,
            result_index: 0,
          },
        },
        {
          event: 'command_palette_item_selected',
          properties: {
            app_version: '1.0.0',
            category: 'navigation',
            input_method: 'keyboard',
            used_search: false,
            result_index: 0,
          },
        },
        {
          event: 'command_palette_item_selected',
          properties: {
            app_version: '1.0.0',
            category: 'squad_player',
            input_method: 'keyboard',
            used_search: true,
            result_index: 0,
          },
        },
      ]);

      // Confirm zero leakage of query strings, player names, or IDs
      const serialized = JSON.stringify(selectionEvents);
      assert.equal(serialized.includes('Jan Peeters'), false);
      assert.equal(serialized.includes('p-secret-99'), false);
      assert.equal(serialized.includes('Usage signals'), false);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R731: all 6 primary CommandPaletteModal tab items emit explicit default panels and match R715-R718 keywords', () => {
    const calls: NavigationDescriptor[] = [];
    let closedCount = 0;

    const onSelectTab: SelectTabHandler = (...args) => {
      calls.push(normalizeNavigationTarget(...args));
    };

    const items = buildCommandPaletteNavItems({
      playersCount: 25,
      staffCount: 8,
      scoutTargetsCount: 4,
      onSelectTab,
      onOpenKnowledgeBase: () => {},
      onClose: () => {
        closedCount += 1;
      },
    });

    const primaryExpectations: Array<[string, NavigationDescriptor]> = [
      ['nav-sync', { tab: 'sync', panel: 'analyst' }],
      ['nav-squad', { tab: 'squad', panel: 'table' }],
      ['nav-tactics', { tab: 'tactics', panel: 'pitch' }],
      ['nav-recruitment', { tab: 'recruitment', panel: 'decisions' }],
      ['nav-staff', { tab: 'staff', panel: 'directory' }],
      ['nav-matches', { tab: 'matches', panel: 'matches' }],
    ];

    for (const [id, expected] of primaryExpectations) {
      const item = items.find((entry) => entry.id === id);
      assert.ok(item, `Expected primary palette item ${id}`);
      calls.length = 0;
      item.onSelect();
      assert.deepEqual(calls, [expected], `Expected ${id} to emit explicit default panel`);
    }
    assert.equal(closedCount, primaryExpectations.length);

    // Preserve hiddenWhenEmpty on nav-squad-progression
    const progressionItem = items.find((entry) => entry.id === 'nav-squad-progression');
    assert.ok(progressionItem);
    assert.equal(progressionItem.hiddenWhenEmpty, true);
    const emptyQueryIds = rankPaletteItems(items, '').map((entry) => entry.id);
    assert.equal(emptyQueryIds.includes('nav-squad-progression'), false);

    // Verify every R715-R718 keyword query surfaces the expected navigation item(s)
    const keywordExpectations: Array<[string, string[]]> = [
      ['bargain markets', ['nav-league']],
      ['best xi', ['nav-journey']],
      ['former players', ['nav-journey', 'nav-squad-progression']],
      ['captaincy', ['nav-training']],
      ['role weights', ['nav-tactics']],
      ['ball sim', ['nav-tactics']],
      ['phase simulator', ['nav-tactics']],
      ['rev-60', ['nav-setpieces']],
      ['variants', ['nav-setpieces']],
    ];

    for (const [query, expectedIds] of keywordExpectations) {
      const matchedIds = rankPaletteItems(items, query).map((entry) => entry.id);
      for (const expectedId of expectedIds) {
        assert.ok(
          matchedIds.includes(expectedId),
          `Expected query "${query}" to match "${expectedId}", got [${matchedIds.join(', ')}]`,
        );
      }
    }
  });

  test('R753: CommandPaletteModal ranks Squad Depth Audit first on typing and selects it on Enter for both normal and large saves', () => {
    const scenarios = [
      { label: 'normal save', scoutCount: 5 },
      { label: 'large save (>= 400 items)', scoutCount: 450 },
    ];

    for (const scenario of scenarios) {
      const navCalls: NavigationDescriptor[] = [];
      let closedCount = 0;
      const scoutTargets = Array.from({ length: scenario.scoutCount }, (_, idx) =>
        makeScoutTarget({ uid: 20000 + idx, name: `Scout Candidate ${idx}` }),
      );

      const { unmount } = render(
        <CommandPaletteModal
          isOpen
          onClose={() => {
            closedCount += 1;
          }}
          players={makeComponentSquad()}
          staff={[]}
          scoutTargets={scoutTargets}
          activeShape={FORMATION_PRESET_KEYS[0]}
          onSelectTab={(...args) => {
            navCalls.push(normalizeNavigationTarget(...args));
          }}
          onSelectPlayer={() => {}}
          onSelectStaff={() => {}}
          onChangeShape={() => {}}
          onOpenKnowledgeBase={() => {}}
          usageSignalsEnabled={false}
          onToggleUsageSignals={() => {}}
        />,
      );

      const searchInput = screen.getByRole('combobox');
      fireEvent.change(searchInput, { target: { value: 'Squad Depth Audit' } });

      const firstOption = screen.getAllByRole('option')[0];
      assert.match(
        firstOption.textContent ?? '',
        /Squad Depth Audit/i,
        `Expected Squad Depth Audit to be first option for ${scenario.label}`,
      );

      fireEvent.keyDown(searchInput, { key: 'Enter' });
      assert.deepEqual(
        navCalls,
        [{ tab: 'recruitment', panel: 'audit' }],
        `Expected Enter to route to recruitment/audit for ${scenario.label}`,
      );
      assert.equal(closedCount, 1);
      unmount();
    }
  });

  test('R901: buildCommandPaletteNavItems resolves all 11 audited R764-R842 queries and related keywords to their target panels', () => {
    const items = buildCommandPaletteNavItems({
      playersCount: 25,
      staffCount: 8,
      scoutTargetsCount: 4,
      onSelectTab: () => {},
      onOpenKnowledgeBase: () => {},
      onClose: () => {},
    });

    const queryExpectations: Array<[string, string]> = [
      // All 11 audited queries
      ['conquest', 'nav-matches'],
      ['nemesis', 'nav-matches'],
      ['action radar', 'nav-sync'],
      ['stalled', 'nav-squad-progression'],
      ['u23', 'nav-squad-progression'],
      ['window planner', 'nav-contracts-loans'],
      ['budget ledger', 'nav-finances'],
      ['loan realism', 'nav-shortlist'],
      ['youth intake', 'nav-squad-progression'],
      ['manager report card', 'nav-journey'],
      ['data graphics', 'nav-journey'],
      // Additional R764-R884 feature keywords
      ['post-deal', 'nav-finances'],
      ['season recap', 'nav-journey'],
      ['style fingerprint', 'nav-journey'],
      ['squad grades', 'nav-journey'],
      ['loaned out', 'nav-journey'],
      ['player spotlight', 'nav-journey'],
      ['last match blueprint', 'nav-tactics'],
      ['conquest dex', 'nav-matches'],
    ];

    for (const [query, expectedId] of queryExpectations) {
      const matchedIds = rankPaletteItems(items, query).map((entry) => entry.id);
      assert.ok(
        matchedIds.includes(expectedId),
        `Expected query "${query}" to match "${expectedId}", got [${matchedIds.join(', ')}]`,
      );
    }
  });

  test('WCAG 2.2 SC 4.1.3: CommandPaletteModal mounts persistent quiet-on-mount FilterResultsStatus for both non-zero and zero search results', async () => {
    render(
      <CommandPaletteModal
        isOpen={true}
        onClose={() => {}}
        players={[]}
        staff={[]}
        scoutTargets={[]}
        activeShape="4-3-3 DM Wide"
        onSelectTab={() => {}}
        onSelectPlayer={() => {}}
        onSelectStaff={() => {}}
        onChangeShape={() => {}}
        onOpenKnowledgeBase={() => {}}
        usageSignalsEnabled={false}
        onToggleUsageSignals={() => {}}
      />,
    );

    const statusRegion = screen.getByTestId('command-palette-results-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(
      statusRegion.textContent,
      '',
      'Command palette status must stay quiet on initial mount',
    );

    const searchInput = screen.getByLabelText('Search players, staff, tabs, or status');

    // Non-zero results query updates status region politely
    fireEvent.change(searchInput, { target: { value: 'Squad' } });
    assert.match(statusRegion.textContent ?? '', /\d+ results? shown\./);

    // Zero-result query updates the same persistent live region (no duplicate role="status")
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-palette-match' } });
    assert.equal(
      statusRegion.textContent,
      'No matching players, staff, formations, or tabs for "zzzz-no-palette-match".',
    );
    assert.equal(screen.getAllByRole('status').length, 1);
  });

  test('R901 & R948: CommandPaletteModal forwards conquest-dex focus when selecting Match Log Archive via conquest or nemesis query', () => {
    const selectedCalls: unknown[] = [];
    let closedCount = 0;

    render(
      <CommandPaletteModal
        isOpen={true}
        onClose={() => {
          closedCount += 1;
        }}
        players={[]}
        staff={[]}
        scoutTargets={[]}
        activeShape="4-3-3 DM Wide"
        onSelectTab={(...args) => {
          selectedCalls.push(args);
        }}
        onSelectPlayer={() => {}}
        onSelectStaff={() => {}}
        onChangeShape={() => {}}
        onOpenKnowledgeBase={() => {}}
        usageSignalsEnabled={false}
        onToggleUsageSignals={() => {}}
      />,
    );

    const searchInput = screen.getByLabelText('Search players, staff, tabs, or status');

    fireEvent.change(searchInput, { target: { value: 'conquest dex' } });
    fireEvent.click(screen.getByRole('option', { name: /Match Log Archive/i }));
    assert.deepEqual(selectedCalls[0], [
      { tab: 'matches', panel: 'matches', focus: 'conquest-dex' },
    ]);
    assert.equal(closedCount, 1);

    fireEvent.change(searchInput, { target: { value: 'Match Log Archive' } });
    fireEvent.click(screen.getByRole('option', { name: /Match Log Archive/i }));
    assert.deepEqual(selectedCalls[1], ['matches', 'matches']);
    assert.equal(closedCount, 2);
  });

  test('R964: buildCommandPaletteNavItems resolves all R881-R951 feature queries and elo to their target panels', () => {
    const items = buildCommandPaletteNavItems({
      playersCount: 25,
      staffCount: 8,
      scoutTargetsCount: 4,
      onSelectTab: () => {},
      onOpenKnowledgeBase: () => {},
      onClose: () => {},
    });

    const queryExpectations: Array<[string, string[]]> = [
      // R881-R915 feature queries
      ['player leaders', ['nav-league']],
      ['match evidence', ['nav-league']],
      ['evidence tray', ['nav-league']],
      ['record tables', ['nav-matches']],
      ['saved record tables', ['nav-matches']],
      ['manager notes', ['nav-matches']],
      ['turning points', ['nav-journey']],
      ['save chronicle', ['nav-journey']],
      ['road to here', ['nav-journey']],
      ['overpaid', ['nav-squad-analytics']],
      ['surplus audit', ['nav-squad-analytics']],
      ['backroom audit', ['nav-staff-matrix']],
      ['find upgrade', ['nav-staff-matrix']],
      // R949-R951 feature queries
      ['standings race', ['nav-league']],
      ['power rating', ['nav-league']],
      ['rematch', ['nav-matchday-companion']],
      ['rematch memory', ['nav-matchday-companion']],
      ['match of the season', ['nav-matches', 'nav-journey']],
      ['decision impact', ['nav-journey']],
      ['before and after', ['nav-journey']],
      ['before & after', ['nav-journey']],
      // Exact keyword hit for Elo Power Rating on League Report
      ['elo', ['nav-league']],
    ];

    for (const [query, expectedIds] of queryExpectations) {
      const matchedIds = rankPaletteItems(items, query).map((entry) => entry.id);
      for (const expectedId of expectedIds) {
        assert.ok(
          matchedIds.includes(expectedId),
          `Expected query "${query}" to match "${expectedId}", got [${matchedIds.join(', ')}]`,
        );
      }
    }

    // Confirm 'elo' ranks League Report first as an exact keyword match
    const eloTopMatch = rankPaletteItems(items, 'elo')[0];
    assert.equal(eloTopMatch?.id, 'nav-league');
  });
});
