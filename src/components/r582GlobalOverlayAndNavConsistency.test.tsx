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
import { makeComponentSquad } from '../test/componentFixtures';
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
import type { ShortlistAgentQuote } from '../utils/shortlistAgentQuotes';
import { buildCommandPaletteNavItems, CommandPaletteModal } from './CommandPaletteModal';
import { BackupRestoreConfirmModal } from './BackupRestoreConfirmModal';
import { HeadToHeadPanel } from './HeadToHeadPanel';
import { PlayerQuickActionBar } from './PlayerModalMobileStrip';
import { ScoutTargetDetailModal } from './ScoutTargetDetailModal';
import { SquadAnalyticsTable } from './SquadAnalyticsTable';
import { buildHeadToHeadComparison } from '../utils/headToHeadComparison';
import {
  createSnapshotHistoryStorageAdapter,
  DEMO_SNAPSHOT_HISTORY_STORAGE_KEY,
} from '../services/snapshotHistoryStorage';
import type { PendingBackupRestore } from '../hooks/useBackupTransfer';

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
    assert.match(overlaysSrc, /const ScoutTargetDetailModal = lazy\(/);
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

  test('buildCommandPaletteNavItems routes Contracts, Loans, Set Pieces, and Squad Training to exact sub-panels', () => {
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

    const contracts = items.find((i) => i.id === 'nav-contracts');
    const loans = items.find((i) => i.id === 'nav-loans');
    const setPieces = items.find((i) => i.id === 'nav-setpieces');
    const training = items.find((i) => i.id === 'nav-training');

    assert.ok(contracts);
    assert.ok(loans);
    assert.ok(setPieces);
    assert.ok(training);

    assert.equal(setPieces.title, 'Set Pieces');
    assert.doesNotMatch(setPieces.title, /Training/i);
    assert.equal(training.title, 'Squad Training & Mentoring');

    contracts.onSelect();
    loans.onSelect();
    setPieces.onSelect();
    training.onSelect();

    assert.deepEqual(calls, [
      { tab: 'recruitment', panel: 'decisions' },
      { tab: 'recruitment', panel: 'decisions' },
      { tab: 'tactics', panel: 'setpieces' },
      { tab: 'squad', panel: 'training' },
    ]);
    assert.equal(closedCount, 4);

    // TacticalWarRoom no longer renders stale "Set Pieces & Training" labels
    const tacticsSrc = readSrc('src/components/TacticalWarRoom.tsx');
    assert.doesNotMatch(tacticsSrc, /Set Pieces & Training/);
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

    // R592: hover & keyboard navigation + squad player click headroom
    fireEvent.change(searchInput, { target: { value: '' } });
    const options = screen.getAllByRole('option');
    assert.ok(options.length >= 2);
    fireEvent.mouseEnter(options[1]);
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    fireEvent.keyDown(searchInput, { key: 'ArrowUp' });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    assert.ok(closedCount >= 3);
  });

  test('R592: HeadToHeadPanel, PlayerQuickActionBar, BackupRestoreConfirmModal, and snapshotHistoryStorage interactive & edge-case headroom', async () => {
    const squad = makeComponentSquad();

    // 1. HeadToHeadPanel: clicking "Why" expands edge breakdown
    const h2hModel = buildHeadToHeadComparison(squad[0], squad[1], '£');
    const h2hView = render(<HeadToHeadPanel model={h2hModel} />);
    const whyBtn = h2hView.getByRole('button', { name: /Why/i });
    assert.equal(whyBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(whyBtn);
    assert.equal(whyBtn.getAttribute('aria-expanded'), 'true');
    h2hView.unmount();

    // 2. PlayerQuickActionBar: Find Similar button & shortlist select change
    let similarClicked = 0;
    let selectedList = 'sl-1';
    const stripView = render(
      <CompareTrayProvider>
        <PlayerQuickActionBar
          player={squad[0]}
          isManagedClubPlayer={false}
          isTracked={false}
          shortlists={[
            {
              id: 'sl-1',
              name: 'Main Targets',
              description: '',
              createdAt: '2026-10-01T00:00:00.000Z',
              playerIds: [],
            },
            {
              id: 'sl-2',
              name: 'Loan Watch',
              description: '',
              createdAt: '2026-10-01T00:00:00.000Z',
              playerIds: [],
            },
          ]}
          selectedShortlistId={selectedList}
          onSelectShortlistId={(id) => {
            selectedList = id;
          }}
          exportFeedback={null}
          shortlistFeedback={null}
          onExportPng={() => {}}
          onFindSimilar={() => {
            similarClicked += 1;
          }}
          onAddRecruitment={() => {}}
          onShortlistAdd={() => {}}
        />
      </CompareTrayProvider>,
    );
    fireEvent.click(stripView.getByRole('button', { name: /Find Similar/i }));
    fireEvent.change(stripView.getByLabelText('Select shortlist'), { target: { value: 'sl-2' } });
    assert.equal(similarClicked, 1);
    assert.equal(selectedList, 'sl-2');
    stripView.unmount();

    // 3. BackupRestoreConfirmModal: backdrop click & Tab key handler
    let cancelCount = 0;
    const pending: PendingBackupRestore = {
      backup: {
        state: {
          version: 1,
          lastSyncedAt: '2027-03-02T12:00:00.000Z',
          saveDate: '02/03/2027',
          nextFixture: 'Bayern',
          leagueStandingSub: '#1',
          wageSpend: '£2.1M',
          balance: '£64.0M',
          clubName: 'Dortmund',
          players: [],
          matches: [],
          hydratedFmSave: null,
        },
        trackedScoutTargets: [],
        saveHistory: [],
      },
      currentSummary: {
        clubName: 'Arsenal',
        saveDate: '14 Oct 2026',
        playerCount: 25,
        matchCount: 10,
        trackedTargetsCount: 3,
        saveHistoryCount: 2,
      },
      incomingSummary: {
        clubName: 'Dortmund',
        saveDate: '02 Mar 2027',
        playerCount: 28,
        matchCount: 20,
        trackedTargetsCount: 5,
        saveHistoryCount: 4,
      },
    };
    const modalView = render(
      <BackupRestoreConfirmModal
        pending={pending}
        isRestoring={false}
        isExporting={false}
        onConfirm={() => {}}
        onExportFirst={() => {}}
        onCancel={() => {
          cancelCount += 1;
        }}
      />,
    );
    const dialog = modalView.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Tab' });
    fireEvent.click(dialog.parentElement as HTMLElement);
    assert.equal(cancelCount, 1);
    modalView.unmount();

    // 4. snapshotHistoryStorage: null storage fallback, non-array/bad JSON, and throwing setItem
    const fallbackAdapter = createSnapshotHistoryStorageAdapter({
      isDemoMode: true,
      storage: null,
    });
    assert.deepEqual(await fallbackAdapter.listSaveHistoryPoints(), []);

    const customStorage = createMemoryStorage();
    customStorage.setItem(DEMO_SNAPSHOT_HISTORY_STORAGE_KEY, '{"not":"array"}');
    const badJsonAdapter = createSnapshotHistoryStorageAdapter({
      isDemoMode: true,
      storage: customStorage,
    });
    assert.deepEqual(await badJsonAdapter.listSaveHistoryPoints(), []);
    customStorage.setItem(DEMO_SNAPSHOT_HISTORY_STORAGE_KEY, '{broken');
    assert.deepEqual(await badJsonAdapter.listSaveHistoryPoints(), []);

    const throwingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {},
    };
    const throwingAdapter = createSnapshotHistoryStorageAdapter({
      isDemoMode: true,
      storage: throwingStorage,
    });
    const ok = await throwingAdapter.putSaveHistoryPoint({
      cacheKey: 'k1',
      saveName: 'arsenal.fm',
      clubName: 'Arsenal',
      inGameDate: '01/10/2026',
      capturedAt: '2026-10-01T10:00:00.000Z',
      players: [],
    });
    assert.equal(ok, false);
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
      // @ts-expect-error pitch is not a valid SquadPanel
      selectTab('squad', 'pitch');
      // @ts-expect-error training is not a valid RecruitmentPanel
      selectTab('recruitment', 'training');
      // @ts-expect-error matches does not accept a sub-panel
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
});
