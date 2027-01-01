/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { Suspense, useState } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import { makeComponentHydratedSave, makeComponentSquad } from '../test/componentFixtures';
import { measureAsyncWithGuardrail } from '../testUtils/timingGuardrail';
import { DECODE_TARGET_STORAGE_KEY } from '../utils/decodeTarget';
import {
  FM27_CHAT_STORAGE_KEY,
  resolveChatClubKey,
  saveClubChatHistory,
} from '../services/chatStorage';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { createMemoryStorage } from '../utils/browserStorage';
import type { HubPanel } from '../utils/navigationUrl';
import type { ParsedPlayerDelta } from '../utils/fmFileImporter';
import { buildClubFinancesPanel } from '../utils/clubFinances';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';
import {
  PROHIBITED_PLAYER_COPY_PATTERNS,
  SAVE_IMPORT_ERROR_COPY,
} from '../utils/playerCopyCatalog';
import { resetActivationFunnelStateForTests } from '../utils/activationFunnel';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { PRIVACY_COPY } from '../utils/privacyCopy';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { AutoSyncWorkspace } from './AutoSyncWorkspace';
import { FinanceScenarioPanel } from './FinanceScenarioPanel';
import { HubFinancesPanel } from './analyst/HubFinancesPanel';

describe('AutoSyncWorkspace interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('probes /api/fm27/decode-status on mount and surfaces server-unavailable warning when decodeTarget is server', async () => {
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: false });

    render(
      <AutoSyncWorkspace matches={[]} players={[]} currentSaveDate="--" onAddMatch={() => {}} />,
    );

    await waitFor(() => {
      assert.ok(
        harness.fetchStub.calls.some((call) => call.url.includes('/api/fm27/decode-status')),
      );
    });

    await waitFor(() => {
      const status = screen.getByRole('status');
      assert.ok(status.textContent?.includes("Server decoder isn't available right now"));
    });
  });

  test('R488: defaults clean first-time desktop load to On this device with zero warning banner when server decoding is unavailable', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: false });

    render(
      <AutoSyncWorkspace matches={[]} players={[]} currentSaveDate="--" onAddMatch={() => {}} />,
    );

    await waitFor(() => {
      assert.ok(
        harness.fetchStub.calls.some((call) => call.url.includes('/api/fm27/decode-status')),
      );
    });

    await waitFor(() => {
      const localBtn = screen.getByRole('button', { name: 'On this device' });
      assert.equal(localBtn.getAttribute('aria-pressed'), 'true');
    });

    assert.equal(screen.queryByRole('status'), null);
    assert.ok(screen.getByText('Ask your FM27 Tactical Analyst'));
  });

  test('handles structured squad CSV file selection and merges parsed players', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const mergedBatches: ParsedPlayerDelta[][] = [];

    render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        onAddMatch={() => {}}
        onBulkMergePlayers={(parsedPlayers) => {
          mergedBatches.push(parsedPlayers);
          return {
            updatedSquad: [],
            matchedCount: parsedPlayers.length,
            addedCount: parsedPlayers.length,
            replacedCount: 0,
            mode: 'initial',
            changedPlayers: parsedPlayers.map((p) => ({ name: p.name, changes: ['imported'] })),
          };
        }}
      />,
    );

    const fileInput = screen.getByLabelText('Import .fm save file or squad view export');
    const csvContent = [
      'Name,Position,Age,Wage,Pac,Acc,Fin,Pas',
      'Sam Peeters,ST (C),22,£1.2K p/w,16,15,15,13',
      'Kobe Wouters,M (C),24,£950 p/w,13,13,12,15',
    ].join('\n');
    const csvFile = new harness.window.File([csvContent], 'squad-view.csv', {
      type: 'text/csv',
    });

    fireEvent.change(fileInput, { target: { files: [csvFile] } });

    await waitFor(() => {
      assert.equal(mergedBatches.length, 1);
    });
    assert.equal(mergedBatches[0].length, 2);
    assert.equal(mergedBatches[0][0].name, 'Sam Peeters');
  });

  test('switches Hub sub-tabs and dispatches an Analyst prompt through stubbed fetch', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    harness.fetchStub.respondJson('/api/fm27/tactical-chat', {
      analysisMarkdown: '## Midfield Control\nKeep Seppe Claes anchoring the pivot.',
      immediateClicks: ['Tactics → Out of Possession → Mid Block'],
    });

    const panelChanges: HubPanel[] = [];
    const players = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: players });

    render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="analyst"
        developerDiagnosticsEnabled
        onPanelChange={(nextPanel) => {
          panelChanges.push(nextPanel);
        }}
        onAddMatch={() => {}}
      />,
    );

    // Switch Hub sub-tabs (Finances -> Data & Save -> Analyst)
    fireEvent.click(screen.getByRole('tab', { name: 'Finances' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Data & Save' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Analyst' }));
    assert.deepEqual(panelChanges, ['finances', 'quality', 'analyst']);

    // Type a prompt into the Analyst composer and submit
    const composer = screen.getByLabelText(
      'Message your FM27 Tactical Analyst',
    ) as HTMLTextAreaElement;
    fireEvent.change(composer, { target: { value: 'How should we set up against Lommel SK?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      assert.ok(
        harness.fetchStub.calls.some((call) => call.url.includes('/api/fm27/tactical-chat')),
      );
    });
    await waitFor(() => {
      assert.ok(screen.getByText(/Keep Seppe Claes anchoring the pivot/));
    });
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R329: hides Data & Save tab and cycles Analyst, Finances, and Journey via roving arrow keys when diagnostics are off', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const panelChanges: HubPanel[] = [];
    const players = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: players });

    render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="analyst"
        developerDiagnosticsEnabled={false}
        onPanelChange={(nextPanel) => {
          panelChanges.push(nextPanel);
        }}
        onAddMatch={() => {}}
      />,
    );

    const tabs = screen.getAllByRole('tab');
    assert.deepEqual(
      tabs.map((tab: HTMLElement) => tab.textContent?.trim()),
      ['Analyst', 'League', 'Finances', 'Journey'],
    );
    assert.equal(harness.document.getElementById('hub-tab-quality'), null);

    const analystTab = screen.getByRole('tab', { name: 'Analyst' });
    const leagueTab = screen.getByRole('tab', { name: 'League' });
    const financesTab = screen.getByRole('tab', { name: 'Finances' });
    const journeyTab = screen.getByRole('tab', { name: 'Journey' });

    assert.equal(analystTab.getAttribute('aria-controls'), 'hub-panel-analyst');
    assert.equal(
      harness.document.getElementById('hub-panel-analyst')?.getAttribute('aria-labelledby'),
      'hub-tab-analyst',
    );

    fireEvent.keyDown(analystTab, { key: 'ArrowRight' });
    await waitFor(() => {
      assert.equal(leagueTab.getAttribute('aria-selected'), 'true');
    });
    assert.equal(
      harness.document.getElementById('hub-panel-league')?.getAttribute('role'),
      'tabpanel',
    );
    assert.equal(
      harness.document.getElementById('hub-panel-league')?.getAttribute('aria-labelledby'),
      'hub-tab-league',
    );

    fireEvent.keyDown(leagueTab, { key: 'ArrowRight' });
    await waitFor(() => {
      assert.equal(financesTab.getAttribute('aria-selected'), 'true');
    });
    assert.equal(
      harness.document.getElementById('hub-panel-finances')?.getAttribute('role'),
      'tabpanel',
    );
    assert.equal(
      harness.document.getElementById('hub-panel-finances')?.getAttribute('aria-labelledby'),
      'hub-tab-finances',
    );

    fireEvent.keyDown(financesTab, { key: 'ArrowRight' });
    await waitFor(() => {
      assert.equal(journeyTab.getAttribute('aria-selected'), 'true');
    });
    assert.equal(
      harness.document.getElementById('hub-panel-journey')?.getAttribute('role'),
      'tabpanel',
    );

    // Wrapping ArrowRight from Journey returns directly to Analyst without bouncing through quality
    fireEvent.keyDown(journeyTab, { key: 'ArrowRight' });
    await waitFor(() => {
      assert.equal(analystTab.getAttribute('aria-selected'), 'true');
    });
    assert.deepEqual(panelChanges, ['league', 'finances', 'journey', 'analyst']);
    await act(async () => {
      await Promise.all([
        import('./LeagueReportPanel'),
        import('./analyst/HubFinancesPanel'),
        import('./SaveSnapshotDiffPanel'),
        import('./SeasonRecapAwardsCard'),
        import('./SaveChroniclePanel'),
      ]);
      await harness.flushMicrotasks(10);
    });
  });

  test('R329: renders Data & Save tab and binds #hub-panel-quality when developerDiagnosticsEnabled is true', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const players = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: players });

    render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="analyst"
        developerDiagnosticsEnabled
        onAddMatch={() => {}}
      />,
    );

    const qualityTab = harness.document.getElementById('hub-tab-quality');
    assert.ok(qualityTab, 'Expected #hub-tab-quality to render when diagnostics are enabled');
    assert.equal(qualityTab.getAttribute('aria-controls'), 'hub-panel-quality');

    fireEvent.click(qualityTab);
    await waitFor(() => {
      const qualityPanel = harness.document.getElementById('hub-panel-quality');
      assert.ok(qualityPanel, 'Expected #hub-panel-quality to mount when Data & Save is active');
      assert.equal(qualityPanel.getAttribute('role'), 'tabpanel');
      assert.equal(qualityPanel.getAttribute('aria-labelledby'), 'hub-tab-quality');
    });
    await act(async () => {
      await Promise.all([import('./DataQualityPanel'), import('./SaveCompatibilityPanel')]);
      await harness.flushMicrotasks(10);
    });
  });

  test('R334: omits pinned Hub export destination toggle and always routes structured views to managed squad', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const mergedBatches: ParsedPlayerDelta[][] = [];
    const shortlistImports: unknown[] = [];

    render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        onAddMatch={() => {}}
        onBulkMergePlayers={(parsedPlayers) => {
          mergedBatches.push(parsedPlayers);
          return {
            updatedSquad: [],
            matchedCount: parsedPlayers.length,
            addedCount: parsedPlayers.length,
            replacedCount: 0,
            mode: 'initial',
            changedPlayers: parsedPlayers.map((p) => ({ name: p.name, changes: ['imported'] })),
          };
        }}
        onImportScoutingTargets={(targets) => {
          shortlistImports.push(targets);
        }}
      />,
    );

    assert.equal(screen.queryByText(/HTML\/CSV\/RTF view import destination/i), null);
    assert.equal(screen.queryByRole('group', { name: 'Structured export destination' }), null);
    assert.equal(screen.queryByRole('button', { name: 'Recruitment Shortlist' }), null);

    const fileInput = screen.getByLabelText('Import .fm save file or squad view export');
    const csvContent = [
      'Name,Position,Age,Wage,Pac,Acc,Fin,Pas',
      'Sam Peeters,ST (C),22,£1.2K p/w,16,15,15,13',
    ].join('\n');
    const csvFile = new harness.window.File([csvContent], 'squad-view.csv', {
      type: 'text/csv',
    });

    fireEvent.change(fileInput, { target: { files: [csvFile] } });

    await waitFor(() => {
      assert.equal(mergedBatches.length, 1);
    });
    assert.equal(mergedBatches[0][0].name, 'Sam Peeters');
    assert.equal(shortlistImports.length, 0);
  });

  test('R334: ArrowLeft, Home, and End wrap across visible Hub tabs and turning diagnostics off returns from Data & Save to Analyst', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const players = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: players });

    const { rerender } = render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="analyst"
        developerDiagnosticsEnabled={false}
        onAddMatch={() => {}}
      />,
    );

    const analystTab = screen.getByRole('tab', { name: 'Analyst' });
    const journeyTab = screen.getByRole('tab', { name: 'Journey' });

    // ArrowLeft from Analyst wraps directly to Journey (skipping hidden Data & Save)
    fireEvent.keyDown(analystTab, { key: 'ArrowLeft' });
    await waitFor(() => {
      assert.equal(journeyTab.getAttribute('aria-selected'), 'true');
    });

    // Home jumps to Analyst; End jumps to Journey
    fireEvent.keyDown(journeyTab, { key: 'Home' });
    await waitFor(() => {
      assert.equal(analystTab.getAttribute('aria-selected'), 'true');
    });
    fireEvent.keyDown(analystTab, { key: 'End' });
    await waitFor(() => {
      assert.equal(journeyTab.getAttribute('aria-selected'), 'true');
    });

    // Enable Developer Mode, switch to Data & Save, then disable Developer Mode -> returns to Analyst
    rerender(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="analyst"
        developerDiagnosticsEnabled
        onAddMatch={() => {}}
      />,
    );

    const qualityTab = harness.document.getElementById('hub-tab-quality');
    assert.ok(qualityTab);
    fireEvent.click(qualityTab);
    await waitFor(() => {
      assert.ok(harness.document.getElementById('hub-panel-quality'));
    });

    rerender(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="analyst"
        developerDiagnosticsEnabled={false}
        onAddMatch={() => {}}
      />,
    );

    await waitFor(() => {
      assert.equal(harness.document.getElementById('hub-tab-quality'), null);
      assert.equal(harness.document.getElementById('hub-panel-quality'), null);
      assert.equal(
        screen.getByRole('tab', { name: 'Analyst' }).getAttribute('aria-selected'),
        'true',
      );
      assert.ok(harness.document.getElementById('hub-panel-analyst'));
    });
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R390: cold-start Finances shows no-save empty state with actions and does not stack HubOnboardingCard', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    let sampleClicks = 0;

    render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        hydratedFmSave={null}
        panel="finances"
        onTrySampleClub={() => {
          sampleClicks += 1;
        }}
        onAddMatch={() => {}}
      />,
    );

    assert.equal(harness.document.getElementById('mobile-onboarding-details'), null);
    assert.equal(harness.document.querySelector('[data-mobile-onboarding-banner="true"]'), null);
    assert.ok(
      screen.getByText(
        /Import a \.fm save file to inspect cash runway, weekly payroll, sponsorship deals, and board objectives\./,
      ),
    );
    assert.equal(screen.queryByText('Bank Balance'), null);
    assert.equal(screen.queryByText('Weekly Payroll Breakdown'), null);
    assert.equal(screen.queryByText('Sponsorship Deals'), null);

    assert.ok(screen.getByRole('button', { name: 'Import .fm Save' }));
    const sampleBtn = screen.getByRole('button', { name: 'Try Sample Club' });
    fireEvent.click(sampleBtn);
    assert.equal(sampleClicks, 1);
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R390: Squad View Finances distinguishes squad_view coverage from no save and omits placeholder tiles', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const players = makeComponentSquad();

    render(
      <AutoSyncWorkspace
        matches={[]}
        players={players}
        currentSaveDate="--"
        hydratedFmSave={null}
        panel="finances"
        onTrySampleClub={() => {}}
        onAddMatch={() => {}}
      />,
    );

    assert.equal(harness.document.getElementById('mobile-onboarding-details'), null);
    assert.ok(
      screen.getByText(
        /Your squad view is loaded, but wage compliance, cash runway projections, sponsorship deals, and board objectives require a full \.fm save\./,
      ),
    );
    assert.ok(screen.getByRole('button', { name: 'Import .fm Save' }));
    assert.ok(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(screen.queryByText('Bank Balance'), null);
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R390: full-save Finances mounts HubFinancesPanel with decoded figures', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const players = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: players });

    render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="finances"
        onAddMatch={() => {}}
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByText('Cash & Runway'));
      assert.ok(screen.getByText('Bank Balance'));
      assert.ok(screen.getByText('Weekly Payroll Breakdown'));
    });
    assert.equal(
      screen.queryByText(
        /Import a \.fm save file to inspect cash runway, weekly payroll, sponsorship deals/,
      ),
      null,
    );
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R390: HubFinancesPanel guards empty state without hydratedSave/data and preserves direct data callers', () => {
    const { rerender } = render(<HubFinancesPanel hydratedSave={null} players={[]} />);

    assert.ok(screen.getByText(/No decoded club finances yet/));
    assert.equal(screen.queryByText('Bank Balance'), null);
    assert.equal(screen.queryByText('Weekly Payroll Breakdown'), null);
    assert.equal(screen.queryByText('Sponsorship Deals'), null);

    const directData = buildClubFinancesPanel({
      financesBalance: 500_000,
      wageBudgetWeekly: 40_000,
      wagePayrollWeekly: 32_000,
      currencySymbol: '£',
      staff: [],
    });

    rerender(<HubFinancesPanel data={directData} players={[]} />);
    assert.equal(screen.queryByText(/No decoded club finances yet/), null);
    assert.ok(screen.getByText('Bank Balance'));
    assert.ok(screen.getByText('Weekly Payroll Breakdown'));
  });

  test('R390: FinanceScenarioPanel hides numeric inputs when projection is unavailable and renders them when available', () => {
    const { rerender } = render(
      <FinanceScenarioPanel
        balance={null}
        monthlyNet={null}
        monthlyBurnRate={null}
        wagePayrollWeekly={null}
        wageBudgetWeekly={null}
        currencySymbol="£"
        baselineRunwayMonths={null}
        baselineRunwayLabel="--"
      />,
    );

    assert.equal(harness.document.getElementById('scenario-wage'), null);
    assert.equal(harness.document.getElementById('scenario-sponsorship'), null);
    assert.equal(harness.document.getElementById('scenario-fee-out'), null);
    assert.equal(harness.document.getElementById('scenario-fee-in'), null);
    assert.ok(screen.getByText(/This save has no decoded/i));

    rerender(
      <FinanceScenarioPanel
        balance={500_000}
        monthlyNet={-25_000}
        monthlyBurnRate={25_000}
        wagePayrollWeekly={32_000}
        wageBudgetWeekly={40_000}
        currencySymbol="£"
        baselineRunwayMonths={20}
        baselineRunwayLabel="20 months"
      />,
    );

    assert.ok(harness.document.getElementById('scenario-wage'));
    assert.ok(harness.document.getElementById('scenario-sponsorship'));
    assert.ok(harness.document.getElementById('scenario-fee-out'));
    assert.ok(harness.document.getElementById('scenario-fee-in'));
  });

  test('R388: malformed 2,700-byte .fm upload renders a single inline onboarding alert with Choose another file, emits error toast, and skips server init', async () => {
    __resetFeedbackBusForTests();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
    try {
      harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
      harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });

      render(
        <AutoSyncWorkspace matches={[]} players={[]} currentSaveDate="--" onAddMatch={() => {}} />,
      );

      const fileInput = screen.getByLabelText(
        'Import .fm save file or squad view export',
      ) as HTMLInputElement;
      const malformedBytes = new TextEncoder()
        .encode('malformed-fm-save-content--'.repeat(100))
        .slice(0, 2700);
      const malformedFile = new harness.window.File([malformedBytes], 'broken.fm', {
        type: 'application/octet-stream',
      });

      await measureAsyncWithGuardrail({
        label: 'fast pre-validation rejection',
        budgetMs: 2000,
        run: async () => {
          fireEvent.change(fileInput, { target: { files: [malformedFile] } });
          await waitFor(() => {
            const alerts = screen.getAllByRole('alert');
            assert.equal(
              alerts.length,
              1,
              'Must render exactly one inline error alert without duplication',
            );
            assert.ok(alerts[0].textContent?.includes(SAVE_IMPORT_ERROR_COPY.not_fm_save));
          });
        },
      });
      assert.equal(
        harness.fetchStub.calls.some((c) => c.url.includes('/api/fm27/decode-save/init')),
        false,
        'Must not POST to /api/fm27/decode-save/init for malformed .fm files',
      );

      // Verify alert is positioned inside #mobile-onboarding-details (HubOnboardingCard)
      const onboardingWrapper = harness.document.getElementById('mobile-onboarding-details');
      const alertEl = screen.getByRole('alert');
      assert.ok(
        onboardingWrapper?.contains(alertEl),
        'Inline error alert must render inside HubOnboardingCard',
      );

      // Format errors show Choose another file and collapsed Technical details, never Decode on this device / Try Fast Sync
      const chooseBtn = screen.getByRole('button', { name: 'Choose another file' });
      assert.ok(chooseBtn);
      assert.equal(screen.queryByRole('button', { name: 'Decode on this device' }), null);
      assert.equal(screen.queryByRole('button', { name: 'Try Fast Sync' }), null);
      const techToggle = screen.getByRole('button', { name: 'Technical details' });
      assert.equal(techToggle.getAttribute('aria-expanded'), 'false');

      // Clicking Choose another file opens the file picker
      let filePickerClicks = 0;
      fileInput.click = () => {
        filePickerClicks += 1;
      };
      fireEvent.click(chooseBtn);
      assert.equal(filePickerClicks, 1);

      // Error toast emitted via feedbackBus
      assert.equal(feedbackMessages.at(-1)?.tone, 'error');
      assert.equal(feedbackMessages.at(-1)?.text, SAVE_IMPORT_ERROR_COPY.not_fm_save);

      // Dismissing clears the alert cleanly
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
      await waitFor(() => {
        assert.equal(screen.queryByRole('alert'), null);
      });
    } finally {
      unsubscribe();
      __resetFeedbackBusForTests();
    }
  });

  test('R388: valid .fm header hitting server HTTP 500 still offers Decode on this device and Retry import inside onboarding', async () => {
    __resetFeedbackBusForTests();
    try {
      harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
      harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
      harness.fetchStub.respondJson(
        '/api/fm27/decode-save/init',
        { error: 'Failed to initialize server upload (HTTP 500).' },
        { status: 500 },
      );

      render(
        <AutoSyncWorkspace matches={[]} players={[]} currentSaveDate="--" onAddMatch={() => {}} />,
      );

      const fileInput = screen.getByLabelText(
        'Import .fm save file or squad view export',
      ) as HTMLInputElement;
      const validHeader = new Uint8Array([
        0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00, 0x01, 0x02,
      ]);
      const validFile = new harness.window.File([validHeader], 'career.fm', {
        type: 'application/octet-stream',
      });

      fireEvent.change(fileInput, { target: { files: [validFile] } });

      await waitFor(() => {
        const alertEl = screen.getByRole('alert');
        assert.ok(alertEl.textContent?.includes(SAVE_IMPORT_ERROR_COPY.server_unreachable));
      });

      assert.ok(screen.getByRole('button', { name: 'Decode on this device' }));
      assert.ok(screen.getByRole('button', { name: 'Retry import' }));
      assert.equal(screen.queryByRole('button', { name: 'Choose another file' }), null);
    } finally {
      __resetFeedbackBusForTests();
    }
  });

  test('R410: handles drag-and-drop CSV ingestion (handleDropFiles) and handleRemoveFmFile with undo restoration', async () => {
    __resetFeedbackBusForTests();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
    const mergedBatches: ParsedPlayerDelta[][] = [];

    try {
      harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
      const players = makeComponentSquad();
      const hydrated = makeComponentHydratedSave({ updatedSquad: players });

      const { container } = render(
        <AutoSyncWorkspace
          matches={hydrated.updatedMatches}
          players={players}
          staff={hydrated.updatedStaff}
          currentSaveDate={hydrated.saveDateLabel}
          clubName={hydrated.decodedPayload?.meta.clubName}
          hydratedFmSave={hydrated}
          panel="analyst"
          onAddMatch={() => {}}
          onBulkMergePlayers={(parsedPlayers) => {
            mergedBatches.push(parsedPlayers);
            return {
              updatedSquad: players,
              matchedCount: parsedPlayers.length,
              addedCount: 0,
              replacedCount: 0,
              mode: 'merge',
              changedPlayers: parsedPlayers.map((p) => ({ name: p.name, changes: ['updated'] })),
            };
          }}
        />,
      );

      const dropZone = container.querySelector('[data-surface="elevated"]');
      assert.ok(dropZone, 'Expected workspace drop zone container');

      const csvContent = [
        'Name,Position,Age,Wage,Pac,Acc,Fin,Pas',
        'Sam Peeters,ST (C),22,£1.2K p/w,16,15,15,13',
      ].join('\n');
      const droppedFile = new harness.window.File([csvContent], 'squad-drop.csv', {
        type: 'text/csv',
      });

      fireEvent.dragOver(dropZone);
      fireEvent.dragLeave(dropZone);
      fireEvent.drop(dropZone, { dataTransfer: { files: [droppedFile] } });

      await waitFor(() => {
        assert.equal(mergedBatches.length, 1);
      });

      const removeBtn = await waitFor(() => screen.getByLabelText('Remove squad-drop.csv'));
      fireEvent.click(removeBtn);

      await waitFor(() => {
        assert.equal(screen.queryByLabelText('Remove squad-drop.csv'), null);
      });

      const undoMsg = [...feedbackMessages]
        .reverse()
        .find((m) => m.text.includes('Removed squad-drop.csv') && m.action);
      assert.ok(undoMsg?.action, 'Expected undo toast for removed FM file');
      await act(async () => {
        await undoMsg.action!.run();
      });

      await waitFor(() => {
        assert.ok(screen.getByLabelText('Remove squad-drop.csv'));
      });
    } finally {
      unsubscribe();
      __resetFeedbackBusForTests();
    }
  });

  test('R410: handles dropped screenshot attachment and handleRemoveImage with undo restoration', async () => {
    __resetFeedbackBusForTests();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
    const origFileReader = globalThis.FileReader;
    const origImage = globalThis.Image;

    class StubFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(): void {
        this.result = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ';
        queueMicrotask(() => {
          this.onload?.();
        });
      }
    }

    class StubImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => {
          this.onerror?.();
        });
      }
    }

    try {
      Object.defineProperty(globalThis, 'FileReader', {
        value: StubFileReader,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'Image', {
        value: StubImage,
        configurable: true,
        writable: true,
      });

      harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
      const players = makeComponentSquad();
      const hydrated = makeComponentHydratedSave({ updatedSquad: players });

      const { container } = render(
        <AutoSyncWorkspace
          matches={hydrated.updatedMatches}
          players={players}
          staff={hydrated.updatedStaff}
          currentSaveDate={hydrated.saveDateLabel}
          clubName={hydrated.decodedPayload?.meta.clubName}
          hydratedFmSave={hydrated}
          panel="analyst"
          onAddMatch={() => {}}
        />,
      );

      const dropZone = container.querySelector('[data-surface="elevated"]');
      assert.ok(dropZone);

      const pngFile = new harness.window.File([new Uint8Array([137, 80, 78, 71])], 'tactics.png', {
        type: 'image/png',
      });
      fireEvent.drop(dropZone, { dataTransfer: { files: [pngFile] } });

      const removeImgBtn = await waitFor(() => screen.getByLabelText('Remove tactics.png'));
      fireEvent.click(removeImgBtn);

      await waitFor(() => {
        assert.equal(screen.queryByLabelText('Remove tactics.png'), null);
      });

      const undoMsg = [...feedbackMessages]
        .reverse()
        .find((m) => m.text.includes('Removed tactics.png') && m.action);
      assert.ok(undoMsg?.action, 'Expected undo toast for removed screenshot');
      await act(async () => {
        await undoMsg.action!.run();
      });

      await waitFor(() => {
        assert.ok(screen.getByLabelText('Remove tactics.png'));
      });
    } finally {
      Object.defineProperty(globalThis, 'FileReader', {
        value: origFileReader,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'Image', {
        value: origImage,
        configurable: true,
        writable: true,
      });
      unsubscribe();
      __resetFeedbackBusForTests();
    }
  });

  test('R410: copies Analyst reply text via handleCopyText and surfaces clipboard failure error', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    harness.fetchStub.respondJson('/api/fm27/tactical-chat', {
      analysisMarkdown: '## Press Trap\nForce Lommel SK wide into the touchline.',
      immediateClicks: ['Tactics → Out of Possession → Trap Outside'],
    });

    const players = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: players });

    render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    const composer = screen.getByLabelText('Message your FM27 Tactical Analyst');
    fireEvent.change(composer, { target: { value: 'How do we trap Lommel SK wide?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      assert.ok(screen.getByText(/Force Lommel SK wide into the touchline/));
    });

    // Copy Analyst reply -> writes formatted markdown + immediate clicks to clipboard
    const copyReplyBtn = screen.getByTitle('Copy this Analyst reply');
    fireEvent.click(copyReplyBtn);

    await waitFor(() => {
      assert.equal(harness.clipboard.writtenTexts.length, 1);
    });
    assert.ok(
      harness.clipboard.writtenTexts[0].includes('Force Lommel SK wide into the touchline'),
    );
    assert.ok(
      harness.clipboard.writtenTexts[0].includes('Tactics → Out of Possession → Trap Outside'),
    );

    // Simulate clipboard failure on copying user message -> surfaces error message
    harness.clipboard.setFailNext(true);
    fireEvent.click(screen.getByLabelText('Copy message'));
    await waitFor(() => {
      assert.ok(screen.getByText('Could not copy to clipboard in this browser.'));
    });
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R410: recovers from failed server .fm import via Retry import and Decode on this device actions', async () => {
    __resetFeedbackBusForTests();
    try {
      harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
      harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
      harness.fetchStub.respondJson(
        '/api/fm27/decode-save/init',
        { error: 'Failed to initialize server upload (HTTP 500).' },
        { status: 500 },
      );

      render(
        <AutoSyncWorkspace matches={[]} players={[]} currentSaveDate="--" onAddMatch={() => {}} />,
      );

      const fileInput = screen.getByLabelText(
        'Import .fm save file or squad view export',
      ) as HTMLInputElement;
      const validHeader = new Uint8Array([
        0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00, 0x01, 0x02,
      ]);
      const validFile = new harness.window.File([validHeader], 'retry-career.fm', {
        type: 'application/octet-stream',
      });

      fireEvent.change(fileInput, { target: { files: [validFile] } });

      await waitFor(() => {
        assert.ok(screen.getByRole('button', { name: 'Retry import' }));
      });
      const initCallsBeforeRetry = harness.fetchStub.calls.filter((c) =>
        c.url.includes('/api/fm27/decode-save/init'),
      ).length;
      assert.equal(initCallsBeforeRetry, 1);

      // Click Retry import -> dispatches another server init request
      fireEvent.click(screen.getByRole('button', { name: 'Retry import' }));
      await waitFor(() => {
        const initCallsAfterRetry = harness.fetchStub.calls.filter((c) =>
          c.url.includes('/api/fm27/decode-save/init'),
        ).length;
        assert.equal(initCallsAfterRetry, 2);
      });

      // Click Decode on this device -> persists local decode target preference
      const decodeLocalBtn = await waitFor(() =>
        screen.getByRole('button', { name: 'Decode on this device' }),
      );
      fireEvent.click(decodeLocalBtn);
      await waitFor(() => {
        assert.equal(harness.window.localStorage.getItem(DECODE_TARGET_STORAGE_KEY), 'local');
      });
      await act(async () => {
        await harness.flushMicrotasks(10);
      });
    } finally {
      __resetFeedbackBusForTests();
    }
  });

  test('R437: wires Import and Try Sample Club CTAs in League empty state and omits Sample Club when undefined', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    let sampleCalls = 0;

    const { rerender } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        panel="league"
        onAddMatch={() => {}}
        onTrySampleClub={() => {
          sampleCalls += 1;
        }}
      />,
    );

    const importButtons = await screen.findAllByRole('button', { name: 'Import .fm Save' });
    assert.equal(importButtons.length, 2);

    const chatFileInput = harness.document.getElementById(
      'chat-multi-file-upload',
    ) as HTMLInputElement | null;
    assert.ok(chatFileInput);
    let fileInputClicks = 0;
    chatFileInput.addEventListener('click', () => {
      fileInputClicks += 1;
    });

    fireEvent.click(importButtons[0]);
    assert.equal(fileInputClicks, 1);

    const sampleButtons = screen.getAllByRole('button', { name: 'Try Sample Club' });
    assert.equal(sampleButtons.length, 2);
    fireEvent.click(sampleButtons[0]);
    assert.equal(sampleCalls, 1);

    // Demo Mode: omitting onTrySampleClub hides Try Sample Club
    rerender(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        panel="league"
        onAddMatch={() => {}}
      />,
    );
    assert.equal(screen.queryByRole('button', { name: 'Try Sample Club' }), null);
  });

  test('R437: toggles inline export guide fallback when onboarding is unmounted and resets on dismiss or new import', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const players = makeComponentSquad();

    render(
      <AutoSyncWorkspace
        matches={[]}
        players={players}
        currentSaveDate="14/03/2027"
        clubName="KVV Zelzate"
        panel="analyst"
        onAddMatch={() => {}}
        onBulkMergePlayers={(parsedPlayers) => ({
          updatedSquad: players,
          matchedCount: parsedPlayers.length,
          addedCount: 0,
          replacedCount: 0,
          mode: 'merge',
          changedPlayers: [],
        })}
      />,
    );

    // Onboarding card (and #squad-view-export-guide) is unmounted because players are loaded
    assert.equal(harness.document.getElementById('squad-view-export-guide'), null);

    // Upload a CSV with unrecognized columns to trigger the 0-player export error
    const fileInput = harness.document.getElementById('chat-multi-file-upload') as HTMLInputElement;
    assert.ok(fileInput);
    const badCsv = new harness.window.File(['Foo,Bar\n1,2\n'], 'bad-export.csv', {
      type: 'text/csv',
    });
    fireEvent.change(fileInput, { target: { files: [badCsv] } });

    const viewGuideBtn = await screen.findByRole('button', { name: 'View export guide' });
    assert.equal(harness.document.getElementById('inline-squad-view-export-guide'), null);

    // Clicking View export guide opens the inline fallback below InlineAiErrorBanner
    fireEvent.click(viewGuideBtn);
    const inlineGuide = harness.document.getElementById('inline-squad-view-export-guide');
    assert.ok(inlineGuide);
    assert.ok(screen.getByText('How to export a squad view'));
    const csvLink = screen.getByRole('link', { name: 'Download Starter CSV Template' });
    assert.equal(csvLink.getAttribute('href'), '/fm27-starter-squad-template.csv');

    // Clicking View export guide again toggles it closed, then re-open
    fireEvent.click(viewGuideBtn);
    assert.equal(harness.document.getElementById('inline-squad-view-export-guide'), null);
    fireEvent.click(viewGuideBtn);
    assert.ok(harness.document.getElementById('inline-squad-view-export-guide'));

    // Dismissing the error banner resets the inline guide
    fireEvent.click(screen.getByRole('button', { name: /Dismiss/i }));
    await waitFor(() => {
      assert.equal(harness.document.getElementById('inline-squad-view-export-guide'), null);
    });

    // Re-trigger error, open inline guide, and complete a valid CSV import -> resets inline guide
    fireEvent.change(fileInput, { target: { files: [badCsv] } });
    fireEvent.click(await screen.findByRole('button', { name: 'View export guide' }));
    assert.ok(harness.document.getElementById('inline-squad-view-export-guide'));

    const validCsv = new harness.window.File(
      ['Name,Position,Age,Wage,Pac,Acc,Fin,Pas\nSam Peeters,ST (C),22,£1.2K p/w,16,15,15,13\n'],
      'valid-squad.csv',
      { type: 'text/csv' },
    );
    fireEvent.change(fileInput, { target: { files: [validCsv] } });
    await waitFor(() => {
      assert.equal(harness.document.getElementById('inline-squad-view-export-guide'), null);
    });
  });

  test('R437: preserves #squad-view-export-guide open and scroll behavior when onboarding is mounted', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });

    render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    const onboardingGuide = harness.document.getElementById(
      'squad-view-export-guide',
    ) as HTMLDetailsElement | null;
    assert.ok(onboardingGuide);
    let scrolled = 0;
    onboardingGuide.scrollIntoView = () => {
      scrolled += 1;
    };

    const fileInput = screen.getByLabelText(
      'Import .fm save file or squad view export',
    ) as HTMLInputElement;
    const badCsv = new harness.window.File(['Foo,Bar\n1,2\n'], 'bad-onboarding.csv', {
      type: 'text/csv',
    });
    fireEvent.change(fileInput, { target: { files: [badCsv] } });

    const viewGuideBtn = await screen.findByRole('button', { name: 'View export guide' });
    fireEvent.click(viewGuideBtn);

    assert.equal(onboardingGuide.open, true);
    assert.equal(scrolled, 1);
    assert.equal(harness.document.getElementById('inline-squad-view-export-guide'), null);
  });

  test('R495: AutoSyncWorkspace gates onboarding_viewed until isColdStartHydrated becomes true', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r495_autosync_hydration_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      const { rerender, unmount } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          isColdStartHydrated={false}
          onAddMatch={() => {}}
        />,
      );
      await act(async () => {
        await harness.flushMicrotasks(5);
      });
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);

      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          isColdStartHydrated={true}
          onAddMatch={() => {}}
        />,
      );
      await waitFor(() => {
        assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 1);
      });
      unmount();
    } finally {
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R495: unsupported file drop and squad-view parse_error render actionable recovery CTAs with touch targets and plain copy, and clear on dismiss', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });

    render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    const fileInput = screen.getByLabelText(
      'Import .fm save file or squad view export',
    ) as HTMLInputElement;

    // 1. Unsupported file -> Choose another file CTA with >=44px mobile touch target and plain copy
    const unsupportedFile = new harness.window.File(['hello'], 'notes.pdf', {
      type: 'application/pdf',
    });
    fireEvent.change(fileInput, { target: { files: [unsupportedFile] } });

    const chooseBtn1 = await screen.findByRole('button', { name: 'Choose another file' });
    assert.ok(chooseBtn1.className.includes('min-h-[44px]'));
    const unsupportedAlert = screen.getByRole('alert');
    for (const { pattern } of PROHIBITED_PLAYER_COPY_PATTERNS) {
      assert.equal(pattern.test(unsupportedAlert.textContent ?? ''), false);
    }

    let pickerClicks = 0;
    fileInput.click = () => {
      pickerClicks += 1;
    };
    fireEvent.click(chooseBtn1);
    assert.equal(pickerClicks, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    await waitFor(() => {
      assert.equal(screen.queryByRole('alert'), null);
    });

    // 2. Squad-view parse_error -> Choose another file + View export guide CTAs with touch targets and wrapping
    const unreadableCsv = new harness.window.File(['x'], 'corrupt-view.csv', { type: 'text/csv' });
    Object.defineProperty(unreadableCsv, 'text', {
      value: async () => {
        throw new Error('Disk I/O failure');
      },
    });
    fireEvent.change(fileInput, { target: { files: [unreadableCsv] } });

    const chooseBtn2 = await screen.findByRole('button', { name: 'Choose another file' });
    const guideBtn = screen.getByRole('button', { name: 'View export guide' });
    assert.ok(chooseBtn2.className.includes('min-h-[44px]'));
    assert.ok(guideBtn.className.includes('min-h-[44px]'));
    assert.ok(guideBtn.className.includes('whitespace-normal'));
    const parseAlert = screen.getByRole('alert');
    for (const { pattern } of PROHIBITED_PLAYER_COPY_PATTERNS) {
      assert.equal(pattern.test(parseAlert.textContent ?? ''), false);
    }

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
    await waitFor(() => {
      assert.equal(screen.queryByRole('alert'), null);
    });
  });

  test('R503: Journey tab gates SaveChroniclePanel until a real save or sample club is loaded', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const squad = makeComponentSquad();
    const hydratedSave = makeComponentHydratedSave({ updatedSquad: squad });

    const { container, rerender } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        clubName="Awaiting .fm Save"
        currentSaveDate="--"
        panel="journey"
        onAddMatch={() => {}}
      />,
    );

    // Wait for Journey lazy panel to settle
    await waitFor(() => {
      assert.ok(container.querySelector('#hub-panel-journey'));
    });

    assert.equal(screen.queryByRole('button', { name: /Add Chapter/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Start First Chapter/i }), null);

    // Loading a real save restores SaveChroniclePanel
    rerender(
      <AutoSyncWorkspace
        matches={[]}
        players={squad}
        clubName="KVV Zelzate"
        currentSaveDate="11/08/2027"
        hydratedFmSave={hydratedSave}
        panel="journey"
        onAddMatch={() => {}}
      />,
    );

    await waitFor(() => {
      assert.ok(
        screen.queryByRole('button', { name: /Add Chapter/i }) ||
          screen.queryByRole('button', { name: /Start First Chapter/i }),
      );
    });
    await act(async () => {
      await Promise.all([
        import('./SaveSnapshotDiffPanel'),
        import('./SeasonRecapAwardsCard'),
        import('./SaveChroniclePanel'),
      ]);
      await harness.flushMicrotasks(10);
    });
  });

  test('R503: recoverable offline_fallback preserves payload with Retry Live AI + Dismiss; non-retryable hides Retry Live AI', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const squad = makeComponentSquad();
    const hydratedSave = makeComponentHydratedSave({ updatedSquad: squad });

    let tacticalChatCalls = 0;
    const tacticalChatBodies: Array<{
      message?: string;
      history?: Array<{ role: string; text: string }>;
    }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/fm27/tactical-chat')) {
        tacticalChatCalls += 1;
        if (typeof init?.body === 'string') {
          tacticalChatBodies.push(
            JSON.parse(init.body) as {
              message?: string;
              history?: Array<{ role: string; text: string }>;
            },
          );
        }
        if (tacticalChatCalls === 1) {
          return new Response(JSON.stringify({ error: 'Upstream 503' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (tacticalChatCalls === 2) {
          return new Response(
            JSON.stringify({
              screenDetected: 'Tactical Review',
              inGameDate: '11/08/2027',
              analysisMarkdown: 'Live AI recovered and reviewed your press.',
              immediateClicks: [],
              followUpQuestions: [],
              isMatchResult: false,
              chronicleTitle: 'Press Review',
              chronicleOutcomeMetric: 'Updated',
              playerUpdates: [],
              sourceCitations: ['Hub · Live Club Snapshot'],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ code: 'AI_KEY_MISSING', error: 'API key missing' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const { container } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          clubName="KVV Zelzate"
          currentSaveDate="11/08/2027"
          hydratedFmSave={hydratedSave}
          onAddMatch={() => {}}
        />,
      );

      const textarea = container.querySelector('#analyst-chat-input') as HTMLTextAreaElement;
      assert.ok(textarea);
      fireEvent.change(textarea, { target: { value: 'Check our high press shape' } });
      fireEvent.submit(textarea.closest('form')!);

      // Recoverable 503 fallback renders Retry Live AI + Dismiss buttons
      const retryBtn = await screen.findByRole('button', { name: /Retry Live AI/i });
      assert.ok(retryBtn.className.includes('min-h-[44px]'));
      assert.ok(screen.getByRole('button', { name: 'Dismiss fallback notice' }));

      // Clicking Retry Live AI re-dispatches and succeeds in place (one user turn + one live reply)
      fireEvent.click(retryBtn);
      await waitFor(() => {
        assert.equal(tacticalChatCalls, 2);
      });
      await waitFor(() => {
        assert.equal(screen.queryByRole('button', { name: /Retry Live AI/i }), null);
      });
      await screen.findByText(/Live AI recovered and reviewed your press\./);
      assert.equal(
        screen.getAllByText('Check our high press shape').length,
        1,
        'Retry Live AI must not append a duplicate user turn',
      );
      assert.equal(
        screen.getAllByText(/^Tactical Analyst/).length,
        1,
        'Retry Live AI must replace the offline briefing turn in place',
      );
      assert.deepEqual(
        tacticalChatBodies[1]?.history ?? [],
        [],
        'Retry Live AI must omit superseded turns from API history',
      );

      // Non-retryable AI_KEY_MISSING renders fallback notice WITHOUT Retry Live AI button
      fireEvent.change(textarea, { target: { value: 'Suggest a rotation plan' } });
      fireEvent.submit(textarea.closest('form')!);

      const dismissBtn = await screen.findByRole('button', { name: 'Dismiss fallback notice' });
      assert.equal(screen.queryByRole('button', { name: /Retry Live AI/i }), null);

      activateAndAssertFocusPreserved(dismissBtn, {
        label: 'AutoSyncWorkspace Dismiss fallback notice',
        expectTarget: (el) => el === textarea,
        expectedDescription: 'AnalystComposer textarea',
      });
      await waitFor(() => {
        assert.equal(screen.queryByRole('button', { name: 'Dismiss fallback notice' }), null);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('R503: hoisted InlineAiErrorBanner renders across non-Analyst Hub sub-tabs without duplicating in onboarding, and empty quality sub-tab offers Import .fm Save', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    __resetFeedbackBusForTests();
    const toasts: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => {
      toasts.push(msg);
    });

    try {
      const { container, rerender } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="finances"
          developerDiagnosticsEnabled
          onAddMatch={() => {}}
        />,
      );

      // Drop an unsupported file onto the workspace while on Finances sub-tab
      const dropZone = container.querySelector('[data-surface="elevated"]') as HTMLElement;
      assert.ok(dropZone);
      const badFile = new harness.window.File(['x'], 'notes.pdf', { type: 'application/pdf' });
      fireEvent.drop(dropZone, { dataTransfer: { files: [badFile] } });

      const alerts = await screen.findAllByRole('alert');
      assert.equal(alerts.length, 1);
      assert.match(alerts[0]?.textContent ?? '', /Unsupported file "notes\.pdf"/);
      assert.equal(toasts.at(-1)?.tone, 'error');

      // Switching back to Analyst onboarding must still render only a single alert (no duplication)
      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          developerDiagnosticsEnabled
          onAddMatch={() => {}}
        />,
      );
      assert.equal(screen.getAllByRole('alert').length, 1);

      // Dismiss and switch to quality sub-tab -> direct Import .fm Save button exists
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss alert' }));
      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="quality"
          developerDiagnosticsEnabled
          onAddMatch={() => {}}
        />,
      );

      const importBtn = await screen.findByRole('button', { name: 'Import .fm Save' });
      assert.ok(importBtn.className.includes('min-h-[44px]'));
    } finally {
      unsubscribe();
      __resetFeedbackBusForTests();
    }
  });

  test('R531: enforces 44px mobile touch targets with desktop-shell overrides on Analyst toolbar, cache-hit notice, and Calibration Lab buttons, plus desktop-shell MobileSectionBanner on secondary views', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    harness.fetchStub.respondJson('/api/fm27/tactical-chat', {
      analysisMarkdown: 'Keep the defensive line compact.',
      immediateClicks: [],
    });

    const players = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: players });
    const { container, rerender } = render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={players}
        staff={hydrated.updatedStaff}
        currentSaveDate={hydrated.saveDateLabel}
        clubName={hydrated.decodedPayload?.meta.clubName}
        hydratedFmSave={hydrated}
        panel="analyst"
        onAddMatch={() => {}}
        onOpenCalibrationLab={() => {}}
      />,
    );

    // Send one message so Copy Chat and Clear Chat / Confirm Clear / Cancel buttons mount
    const composer = screen.getByLabelText('Message your FM27 Tactical Analyst');
    fireEvent.change(composer, { target: { value: 'Check defensive line' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText(/Keep the defensive line compact/);

    const syncStatusBtn = screen.getByRole('button', { name: /^Sync Status/i });
    const copyChatBtn = screen.getByRole('button', { name: /Copy Chat/i });
    const clearChatBtn = screen.getByRole('button', { name: 'Clear Chat' });
    for (const btn of [syncStatusBtn, copyChatBtn, clearChatBtn]) {
      assert.ok(
        btn.classList.contains('min-h-[44px]'),
        `${btn.textContent} should have min-h-[44px]`,
      );
      assert.ok(
        btn.classList.contains('desktop-shell:min-h-[32px]'),
        `${btn.textContent} should have desktop-shell:min-h-[32px]`,
      );
    }

    fireEvent.click(clearChatBtn);
    const confirmClearBtn = screen.getByRole('button', { name: 'Confirm Clear' });
    const cancelClearBtn = screen.getByRole('button', { name: 'Cancel' });
    for (const btn of [confirmClearBtn, cancelClearBtn]) {
      assert.ok(
        btn.classList.contains('min-h-[44px]'),
        `${btn.textContent} should have min-h-[44px]`,
      );
      assert.ok(
        btn.classList.contains('desktop-shell:min-h-[32px]'),
        `${btn.textContent} should have desktop-shell:min-h-[32px]`,
      );
    }
    fireEvent.click(cancelClearBtn);

    // Switch to Diagnostics (quality) sub-tab -> Open Binary Calibration Lab + Back to Hub banner
    rerender(
      <AutoSyncWorkspace
        matches={[]}
        players={players}
        currentSaveDate="14/03/2027"
        clubName="KVV Zelzate"
        panel="quality"
        developerDiagnosticsEnabled
        onAddMatch={() => {}}
        onOpenCalibrationLab={() => {}}
        onOpenHome={() => {}}
      />,
    );

    const calibrationBtn = screen.getByRole('button', { name: /Open Binary Calibration Lab/i });
    assert.ok(calibrationBtn.classList.contains('min-h-[44px]'));
    assert.ok(calibrationBtn.classList.contains('desktop-shell:min-h-[36px]'));

    const backToHubBtn = screen.getByRole('button', { name: /Back to Hub/i });
    assert.ok(backToHubBtn.classList.contains('min-h-[44px]'));
    const bannerWrapper = backToHubBtn.closest('.border-b.surface-recessed');
    assert.ok(bannerWrapper);
    assert.ok(bannerWrapper.classList.contains('desktop-shell:hidden'));
    assert.equal(bannerWrapper.classList.contains('md:hidden'), false);

    // Verify cache-hit notice action classes directly from source for Re-decode fresh & Dismiss cache notice
    const fs = await import('node:fs');
    const path = await import('node:path');
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src/components/AutoSyncWorkspace.tsx'),
      'utf8',
    );
    assert.match(
      source,
      /inline-flex min-h-\[44px\] desktop-shell:min-h-\[36px\][\s\S]{0,450}Re-decode fresh/,
    );
    assert.match(
      source,
      /inline-flex min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[36px\] desktop-shell:min-w-\[36px\][\s\S]{0,300}aria-label="Dismiss cache notice"/,
    );

    // Prevent unused variable warning on container
    assert.ok(container.firstChild);
  });

  test('R551: unrelated chatError after offline_fallback or Clear Chat never shows stale Retry; snapshot reset and club switch clear retry state and fallback notices', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const squad = makeComponentSquad();
    const hydratedSave = makeComponentHydratedSave({ updatedSquad: squad });

    let tacticalChatCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/fm27/tactical-chat')) {
        tacticalChatCalls += 1;
        return new Response(JSON.stringify({ error: 'Upstream 503' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const { container, rerender } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          clubName="KVV Zelzate"
          currentSaveDate="11/08/2027"
          hydratedFmSave={hydratedSave}
          snapshotResetNonce={0}
          onAddMatch={() => {}}
        />,
      );

      const textarea = container.querySelector('#analyst-chat-input') as HTMLTextAreaElement;
      assert.ok(textarea);

      // 1. Trigger recoverable offline_fallback
      fireEvent.change(textarea, { target: { value: 'Audit our defensive line' } });
      fireEvent.submit(textarea.closest('form')!);
      await screen.findByRole('button', { name: /Retry Live AI/i });
      assert.equal(tacticalChatCalls, 1);

      // Trigger an unrelated chatError (empty submit) — must NOT bind Retry to old offline_fallback dispatch
      fireEvent.change(textarea, { target: { value: '' } });
      fireEvent.submit(textarea.closest('form')!);
      await screen.findByText(
        /Import your \.fm save file, attach a screenshot, or type a question first\./,
      );
      assert.equal(
        screen.queryByRole('button', { name: /^Retry$/ }),
        null,
        'Unrelated chatError after offline_fallback must not render a Retry button',
      );

      // 2. Confirm Clear Chat clears fallback notice and lastFailedDispatch
      fireEvent.click(screen.getByRole('button', { name: /^Clear Chat$/i }));
      fireEvent.click(screen.getByRole('button', { name: /^Confirm Clear$/i }));
      await waitFor(() => {
        assert.equal(screen.queryByRole('button', { name: /Retry Live AI/i }), null);
        assert.equal(screen.queryByRole('button', { name: 'Dismiss fallback notice' }), null);
      });

      // Another empty submit after Clear Chat still must not offer Retry
      fireEvent.submit(textarea.closest('form')!);
      await screen.findByText(
        /Import your \.fm save file, attach a screenshot, or type a question first\./,
      );
      assert.equal(screen.queryByRole('button', { name: /^Retry$/ }), null);

      // 3. Trigger another offline_fallback, then reset snapshot -> clears notice & Retry Live AI
      fireEvent.change(textarea, { target: { value: 'Review wing-back stamina' } });
      fireEvent.submit(textarea.closest('form')!);
      await screen.findByRole('button', { name: /Retry Live AI/i });

      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          clubName="KVV Zelzate"
          currentSaveDate="11/08/2027"
          hydratedFmSave={hydratedSave}
          snapshotResetNonce={1}
          onAddMatch={() => {}}
        />,
      );
      await waitFor(() => {
        assert.equal(screen.queryByRole('button', { name: /Retry Live AI/i }), null);
        assert.equal(screen.queryByRole('button', { name: 'Dismiss fallback notice' }), null);
      });

      // 4. Trigger another offline_fallback, then switch clubs in same session -> clears notice & Retry Live AI
      fireEvent.change(textarea, { target: { value: 'Check midfield depth' } });
      fireEvent.submit(textarea.closest('form')!);
      await screen.findByRole('button', { name: /Retry Live AI/i });

      const gentHydratedSave = makeComponentHydratedSave({
        updatedSquad: squad,
        ...(hydratedSave.decodedPayload
          ? {
              decodedPayload: {
                ...hydratedSave.decodedPayload,
                meta: {
                  ...hydratedSave.decodedPayload.meta,
                  clubName: 'KAA Gent',
                  clubUid: 99,
                },
              },
            }
          : {}),
      });
      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          clubName="KAA Gent"
          currentSaveDate="11/08/2027"
          hydratedFmSave={gentHydratedSave}
          snapshotResetNonce={1}
          onAddMatch={() => {}}
        />,
      );
      await waitFor(() => {
        assert.equal(screen.queryByRole('button', { name: /Retry Live AI/i }), null);
        assert.equal(screen.queryByRole('button', { name: 'Dismiss fallback notice' }), null);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('R564: tablet widths (768px, 820px, 1023px) show onboarding import errors when collapsed, move them into HubOnboardingCard on Guide expand without duplication, and keep non-Analyst MobileSectionBanner visible', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });

    for (const width of [768, 820, 1023]) {
      harness.matchMedia.setMatches((query) => {
        const maxWidthMatch = query.match(/max-width:\s*(\d+)px/);
        if (maxWidthMatch) return width <= Number(maxWidthMatch[1]);
        const minWidthMatch = query.match(/min-width:\s*(\d+)px/);
        if (minWidthMatch) return width >= Number(minWidthMatch[1]);
        return false;
      });

      const { unmount } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          onAddMatch={() => {}}
        />,
      );

      // Trigger a squad-view parse error during onboarding
      const fileInput = screen.getByLabelText('Import .fm save file or squad view export');
      const badCsv = new harness.window.File(['col1,col2\nfoo,bar'], 'empty-export.csv', {
        type: 'text/csv',
      });
      fireEvent.change(fileInput, { target: { files: [badCsv] } });

      // Collapsed compact banner shows exactly one alert banner with recovery controls
      await waitFor(() => {
        const alerts = screen.getAllByRole('alert');
        assert.equal(alerts.length, 1, `Expected 1 error banner at ${width}px when collapsed`);
      });
      const compactBanner = harness.document.querySelector(
        '[data-mobile-onboarding-banner="true"]',
      );
      assert.ok(compactBanner, `Expected compact onboarding banner at ${width}px`);
      assert.ok(
        compactBanner.querySelector('[role="alert"]'),
        `Expected InlineAiErrorBanner inside compact banner at ${width}px when collapsed`,
      );
      assert.ok(screen.getByRole('button', { name: 'View export guide' }));

      // Expanding Guide moves the single error banner into #mobile-onboarding-details without duplicating
      fireEvent.click(screen.getByRole('button', { name: 'Show save import guide' }));
      await waitFor(() => {
        const alerts = screen.getAllByRole('alert');
        assert.equal(alerts.length, 1, `Expected 1 error banner at ${width}px when expanded`);
        const details = harness.document.getElementById('mobile-onboarding-details');
        assert.ok(details?.querySelector('[role="alert"]'));
        assert.equal(compactBanner.querySelector('[role="alert"]'), null);
      });

      unmount();
    }

    // Non-Analyst sub-tab keeps MobileSectionBanner with desktop-shell:hidden (not md:hidden) and working back button
    harness.matchMedia.setMatches((query) => query.includes('max-width: 1023px'));
    let homeClicks = 0;
    const { unmount } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        panel="finances"
        onOpenHome={() => {
          homeClicks += 1;
        }}
        onAddMatch={() => {}}
      />,
    );

    const backBtn = screen.getByRole('button', { name: /Back to Hub/i });
    const bannerWrapper = backBtn.closest('div.desktop-shell\\:hidden');
    assert.ok(
      bannerWrapper,
      'Non-Analyst MobileSectionBanner wrapper must use desktop-shell:hidden',
    );
    fireEvent.click(backBtn);
    assert.equal(homeClicks, 1);
    unmount();
  });

  test('R564: passing externalFmFile from a non-Analyst Hub panel switches mobileHubView to chat (analyst) before processing', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const panelChanges: string[] = [];
    let clearedCount = 0;

    const { rerender, unmount } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        panel="finances"
        onPanelChange={(nextPanel) => {
          panelChanges.push(nextPanel);
        }}
        onClearExternalFmFile={() => {
          clearedCount += 1;
        }}
        onAddMatch={() => {}}
      />,
    );

    const csvFile = new harness.window.File(['Name,Age\nSam Peeters,22'], 'squad-quick.csv', {
      type: 'text/csv',
    });

    rerender(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        panel="finances"
        externalFmFile={csvFile}
        externalFmFileEntryPoint="quick_sync"
        onPanelChange={(nextPanel) => {
          panelChanges.push(nextPanel);
        }}
        onClearExternalFmFile={() => {
          clearedCount += 1;
        }}
        onAddMatch={() => {}}
      />,
    );

    await waitFor(() => {
      assert.equal(clearedCount, 1);
      assert.ok(
        panelChanges.includes('analyst'),
        `Expected panel switch to analyst, got: ${JSON.stringify(panelChanges)}`,
      );
    });
    unmount();
  });

  test('R564: AutoSyncWorkspace blocks onboarding_viewed while isLoadingSampleClub is true and renders skeleton while !isColdStartHydrated', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    harness.matchMedia.setMatches((query) => query.includes('max-width: 1023px'));
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r564_autosync_sample_gate' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      const { rerender, unmount } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          isColdStartHydrated={false}
          isLoadingSampleClub={true}
          onAddMatch={() => {}}
        />,
      );
      await act(async () => {
        await harness.flushMicrotasks(5);
      });
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);
      assert.equal(
        harness.document.querySelector('[data-mobile-onboarding-banner="true"]'),
        null,
        'Compact onboarding banner copy must not flash while hydration/sample load is pending',
      );
      assert.ok(screen.getAllByRole('status', { name: 'Loading Sample Club' }).length >= 1);

      // Even if isColdStartHydrated is true, isLoadingSampleClub=true still suppresses onboarding_viewed
      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          isColdStartHydrated={true}
          isLoadingSampleClub={true}
          onAddMatch={() => {}}
        />,
      );
      await act(async () => {
        await harness.flushMicrotasks(5);
      });
      assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 0);

      // Once sample load clears (e.g. failure recovery), onboarding_viewed fires once
      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          isColdStartHydrated={true}
          isLoadingSampleClub={false}
          onAddMatch={() => {}}
        />,
      );
      await waitFor(() => {
        assert.equal(captured.filter((e) => e.event === 'onboarding_viewed').length, 1);
      });
      unmount();
    } finally {
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R631: externalFmFileOptions forwards entryPoint, fastSyncOverride: false, forceRefresh: true, and isRetry: true into decode ingest', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    harness.window.localStorage.setItem('fm27_decode_target_v1', 'server');
    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const finishBodies: Array<Record<string, unknown>> = [];

    await initTelemetry(
      { posthogKey: 'phc_r631_autosync_retry_opts' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
      },
    );

    harness.fetchStub.setHandler((url, init) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/init')) {
        return new Response(
          JSON.stringify({ uploadId: 'u-r631', chunkSizeBytes: 2_097_152, receivedChunks: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/fm27/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/finish')) {
        const parsed =
          typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        finishBodies.push(parsed);
        return new Response(JSON.stringify({ jobId: 'j-r631' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/job/j-r631')) {
        return new Response(
          JSON.stringify({
            status: 'done',
            payload: {
              meta: {
                game: 'FM27',
                build: '27.2.1',
                knownBuild: true,
                saveName: 'retry.fm',
                gameDateIso: '2027-03-14',
                gameDateDmy: '14/03/2027',
                clubUid: 101,
                clubName: 'Retry FC',
                managerName: 'Coach',
                balance: 1_000_000,
                fmsaveVersion: '0.21.0',
                fastSync: false,
              },
              players: [{ uid: 1, name: 'Test Striker', position: 'ST' }],
              staff: [],
              playedMatches: [],
              upcomingFixtures: [],
              tactics: [],
              activeInjuries: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return undefined;
    });

    let clearedCount = 0;
    try {
      const { rerender, unmount } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          onClearExternalFmFile={() => {
            clearedCount += 1;
          }}
          onAddMatch={() => {}}
        />,
      );

      // Enable Fast Sync toggle in the UI before triggering external retry
      const fastSyncCheckbox = screen.queryByRole('checkbox', { name: /Fast Sync/i });
      if (fastSyncCheckbox && !(fastSyncCheckbox as HTMLInputElement).checked) {
        fireEvent.click(fastSyncCheckbox);
      }

      const fmFile = new harness.window.File(
        [new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00])],
        'partial-retry.fm',
        { type: 'application/octet-stream' },
      );

      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          currentSaveDate="--"
          panel="analyst"
          externalFmFile={fmFile}
          externalFmFileEntryPoint="partial_recovery_retry"
          externalFmFileOptions={{
            entryPoint: 'partial_recovery_retry',
            fastSyncOverride: false,
            forceRefresh: true,
            isRetry: true,
          }}
          onClearExternalFmFile={() => {
            clearedCount += 1;
          }}
          onAddMatch={() => {}}
        />,
      );

      await waitFor(() => {
        assert.equal(clearedCount, 1);
        assert.ok(finishBodies.length >= 1, 'Expected decode-save/finish request');
      });

      assert.equal(
        finishBodies[0].fastSync,
        false,
        'fastSyncOverride: false must force full decode on server finish',
      );
      const retryStarted = capturedEvents.find((e) => e.event === 'import_started');
      assert.deepEqual(retryStarted?.properties, {
        app_version: '1.0.0',
        entry_point: 'partial_recovery_retry',
        file_kind: 'fm_save',
        is_retry: true,
      });
      unmount();
    } finally {
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R640: new desktop session defaults to on-device decode even when server decode is available and persists explicit Server decoder opt-in', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });

    render(
      <AutoSyncWorkspace matches={[]} players={[]} currentSaveDate="--" onAddMatch={() => {}} />,
    );

    await waitFor(() => {
      assert.ok(
        harness.fetchStub.calls.some((call) => call.url.includes('/api/fm27/decode-status')),
      );
    });

    const localBtn = screen.getByRole('button', { name: 'On this device' });
    assert.equal(localBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByText('On this device (no upload) · Standard sync'));
    assert.equal(harness.window.localStorage.getItem(DECODE_TARGET_STORAGE_KEY), null);

    fireEvent.click(screen.getByRole('button', { name: 'Server decoder' }));
    assert.equal(harness.window.localStorage.getItem(DECODE_TARGET_STORAGE_KEY), 'server');
    assert.ok(screen.getByText('Server decoder (uploads save) · Standard sync'));
    assert.ok(
      screen.getByText(/The file is uploaded, decoded on the server and deleted afterwards/i),
    );
  });

  test('R758: both Re-import .fm Save controls render focusable buttons that trigger #chat-multi-file-upload', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: false });
    const squad = makeComponentSquad();

    const baseHydrated = makeComponentHydratedSave({ updatedSquad: squad });
    const hydrated = {
      ...baseHydrated,
      leagueRecordLabel: '',
      decodedPayload: baseHydrated.decodedPayload
        ? {
            ...baseHydrated.decodedPayload,
            leagueStanding: null,
            upcomingFixtures: [],
          }
        : undefined,
    };

    render(
      <AutoSyncWorkspace
        matches={[]}
        players={squad}
        currentSaveDate="--"
        clubName="Awaiting .fm Save"
        hydratedFmSave={hydrated}
        developerDiagnosticsEnabled
        onAddMatch={() => {}}
      />,
    );

    // Pre-flight warning banner renders a native focusable button after validation effect
    const bannerReimportBtn = await waitFor(() =>
      screen.getByRole('button', { name: /Re-import \.fm Save/i }),
    );
    assert.equal(bannerReimportBtn.tagName, 'BUTTON');
    bannerReimportBtn.focus();
    assert.equal(harness.document.activeElement, bannerReimportBtn);

    const fileInput = harness.document.getElementById(
      'chat-multi-file-upload',
    ) as HTMLInputElement | null;
    assert.ok(fileInput, 'Expected hidden #chat-multi-file-upload input');
    let inputClicks = 0;
    const origClick = fileInput.click.bind(fileInput);
    fileInput.click = () => {
      inputClicks += 1;
      origClick();
    };

    fireEvent.click(bannerReimportBtn);
    assert.equal(inputClicks, 1);

    // Open collapsible sync details panel and verify its Re-import .fm Save trigger is also a focusable button
    const syncStatusBtn = screen.getByRole('button', { name: /Sync Status · \d+ Missing/i });
    fireEvent.click(syncStatusBtn);

    const allReimportBtns = screen.getAllByRole('button', { name: /Re-import \.fm Save/i });
    assert.equal(allReimportBtns.length, 2);
    for (const btn of allReimportBtns) {
      assert.equal(btn.tagName, 'BUTTON');
    }
    allReimportBtns[1].focus();
    assert.equal(harness.document.activeElement, allReimportBtns[1]);
    fireEvent.click(allReimportBtns[1]);
    assert.equal(inputClicks, 2);
  });

  test('R663: exiting Demo Mode mid-flight aborts the request and writes zero Demo Mode turns to real localStorage', async () => {
    const demoStorage = createMemoryStorage();
    let abortedSignal: AbortSignal | undefined;
    let rejectFetch: ((err: unknown) => void) | null = null;

    harness.fetchStub.setHandler((url, init) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/tactical-chat')) {
        abortedSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          rejectFetch = reject;
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return undefined;
    });

    const { rerender, unmount } = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:demo-fc"
        sessionResetNonce={1}
        storage={demoStorage}
      >
        <AutoSyncWorkspace
          matches={[]}
          players={makeComponentSquad()}
          currentSaveDate="15/12/2026"
          clubName="Demo FC"
          isDemoMode={true}
          panel="analyst"
          onAddMatch={() => {}}
        />
      </WorkspaceSessionProvider>,
    );

    const textarea = screen.getByLabelText(
      'Message your FM27 Tactical Analyst',
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Demo pressing question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      assert.ok(abortedSignal, 'Expected in-flight tactical-chat request');
    });
    assert.equal(abortedSignal?.aborted, false);
    assert.equal(harness.window.localStorage.getItem(FM27_CHAT_STORAGE_KEY), null);

    // Exit Demo Mode mid-flight
    rerender(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:real-fc"
        sessionResetNonce={2}
        storage={harness.window.localStorage}
      >
        <AutoSyncWorkspace
          matches={[]}
          players={makeComponentSquad()}
          currentSaveDate="15/12/2026"
          clubName="Real FC"
          isDemoMode={false}
          panel="analyst"
          onAddMatch={() => {}}
        />
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.equal(abortedSignal?.aborted, true, 'Exiting Demo Mode must abort in-flight request');
    });
    assert.equal(rejectFetch !== null, true);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(
      harness.window.localStorage.getItem(FM27_CHAT_STORAGE_KEY),
      null,
      'Zero Demo Mode turns may be written to real localStorage after mid-flight exit',
    );
    assert.equal(textarea.value, '', 'Exited real workspace composer must stay clean');
    unmount();
  });

  test('R663: switching Club A to Club B mid-flight aborts Club A and leaves Club B composer, error, and retry state untouched while same-club cancel still restores draft', async () => {
    let latestSignal: AbortSignal | undefined;

    harness.fetchStub.setHandler((url, init) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/tactical-chat')) {
        latestSignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return undefined;
    });

    const { rerender, unmount } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={makeComponentSquad()}
        currentSaveDate="15/12/2026"
        clubName="Club Alpha"
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    const textarea = screen.getByLabelText(
      'Message your FM27 Tactical Analyst',
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Club Alpha tactical prompt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      assert.ok(latestSignal, 'Expected Club Alpha request in flight');
    });
    const clubASignal = latestSignal;

    // Switch to Club Beta mid-flight
    rerender(
      <AutoSyncWorkspace
        matches={[]}
        players={makeComponentSquad()}
        currentSaveDate="15/12/2026"
        clubName="Club Beta"
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    await waitFor(() => {
      assert.equal(clubASignal?.aborted, true, 'Switching clubs must abort Club Alpha request');
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(textarea.value, '', 'Club Beta composer must not receive Club Alpha draft');
    assert.equal(screen.queryByRole('button', { name: /Retry/i }), null);

    // Same-club manual cancel still restores the composer draft
    latestSignal = undefined;
    fireEvent.change(textarea, { target: { value: 'Club Beta draft to cancel' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      assert.ok(latestSignal, 'Expected Club Beta request in flight');
    });
    const cancelBtn = await screen.findByRole('button', { name: /Cancel/i });
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      assert.equal(textarea.value, 'Club Beta draft to cancel');
    });
    unmount();
  });

  test('R663: failed automatic .fm save briefing populates lastFailedDispatch and succeeds on one-click retry', async () => {
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    const hydratedFixture = makeComponentHydratedSave();
    let chatCalls = 0;

    harness.fetchStub.setHandler((url) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/init')) {
        return new Response(
          JSON.stringify({ uploadId: 'u-r662', chunkSizeBytes: 2_097_152, receivedChunks: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/fm27/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/finish')) {
        return new Response(JSON.stringify({ jobId: 'j-r662' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/job/j-r662')) {
        return new Response(
          JSON.stringify({
            status: 'done',
            payload: {
              ...hydratedFixture.decodedPayload,
              players: [{ uid: 1, name: 'Test Striker', position: 'ST', attributes: null }],
              staff: [],
              tactics: [],
              activeInjuries: [],
              mentoring: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/fm27/tactical-chat')) {
        chatCalls += 1;
        if (chatCalls === 1) {
          return new Response(JSON.stringify({ error: 'Invalid request payload' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            screenDetected: 'Tactical Audit',
            inGameDate: '14/03/2027',
            analysisMarkdown: 'Retry briefing succeeded cleanly.',
            immediateClicks: [],
            followUpQuestions: [],
            isMatchResult: false,
            sourceCitations: ['Hub · Live Club Snapshot'],
            playerUpdates: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return undefined;
    });

    const fmFile = new harness.window.File(
      [new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00])],
      'r662-auto.fm',
      { type: 'application/octet-stream' },
    );

    const { rerender, unmount } = render(
      <AutoSyncWorkspace
        matches={hydratedFixture.updatedMatches}
        players={hydratedFixture.updatedSquad}
        hydratedFmSave={hydratedFixture}
        currentSaveDate={hydratedFixture.saveDateLabel}
        clubName={hydratedFixture.decodedPayload?.meta.clubName}
        panel="analyst"
        onApplyDecodedFmSave={async () => hydratedFixture}
        onAddMatch={() => {}}
      />,
    );

    rerender(
      <AutoSyncWorkspace
        matches={hydratedFixture.updatedMatches}
        players={hydratedFixture.updatedSquad}
        hydratedFmSave={hydratedFixture}
        currentSaveDate={hydratedFixture.saveDateLabel}
        clubName={hydratedFixture.decodedPayload?.meta.clubName}
        panel="analyst"
        externalFmFile={fmFile}
        externalFmFileEntryPoint="file_ingest"
        onApplyDecodedFmSave={async () => hydratedFixture}
        onAddMatch={() => {}}
      />,
    );

    const runAuditBtn = await screen.findByRole('button', { name: 'Run Tactical Audit' });
    assert.equal(
      chatCalls,
      0,
      'Importing a .fm save must not auto-dispatch to tactical-chat before clicking Run Tactical Audit',
    );
    fireEvent.click(runAuditBtn);

    await waitFor(() => {
      assert.equal(
        chatCalls,
        1,
        'Expected user-triggered Tactical Audit to dispatch to tactical-chat',
      );
    });
    const retryBtn = await screen.findByRole('button', { name: /Retry/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      assert.equal(chatCalls, 2);
      assert.ok(screen.getByText(/Retry briefing succeeded cleanly\./i));
    });
    unmount();
  });

  test('R693: Demo-to-real .fm import commits initial AI Analyst briefing to live state and persistent storage via live refs', async () => {
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    const { createMemoryStorage } = await import('../utils/browserStorage');
    const { loadClubChatHistory, resolveChatClubKey } = await import('../services/chatStorage');

    const demoStorage = createMemoryStorage();
    const realStorage = createMemoryStorage();
    const hydratedFixture = makeComponentHydratedSave();
    const realClubName = hydratedFixture.decodedPayload?.meta.clubName || 'KVV Zelzate';
    const realClubKey = resolveChatClubKey(
      realClubName,
      hydratedFixture.decodedPayload?.meta.clubUid ?? null,
    );

    demoStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    realStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    let chatCalls = 0;
    harness.fetchStub.setHandler((url) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/init')) {
        return new Response(
          JSON.stringify({ uploadId: 'u-r693', chunkSizeBytes: 2_097_152, receivedChunks: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/fm27/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/finish')) {
        return new Response(JSON.stringify({ jobId: 'j-r693' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/job/j-r693')) {
        return new Response(
          JSON.stringify({
            status: 'done',
            payload: {
              ...hydratedFixture.decodedPayload,
              players: [{ uid: 1, name: 'Test Striker', position: 'ST', attributes: null }],
              staff: [],
              tactics: [],
              activeInjuries: [],
              mentoring: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/fm27/tactical-chat')) {
        chatCalls += 1;
        return new Response(
          JSON.stringify({
            screenDetected: 'Tactical Audit',
            inGameDate: '14/03/2027',
            analysisMarkdown: 'First real-save AI Analyst briefing persisted cleanly.',
            immediateClicks: [],
            followUpQuestions: [],
            isMatchResult: false,
            sourceCitations: ['Hub · Live Club Snapshot'],
            playerUpdates: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return undefined;
    });

    const fmFile = new harness.window.File(
      [new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00])],
      'r693-demo-exit.fm',
      { type: 'application/octet-stream' },
    );

    function DemoToRealShell({ file }: { file?: File | null }) {
      const [isDemo, setIsDemo] = useState(true);
      return (
        <WorkspaceSessionProvider
          isDemoMode={isDemo}
          clubKey={isDemo ? 'demo-club' : realClubKey}
          sessionResetNonce={isDemo ? 0 : 1}
          storage={isDemo ? demoStorage : realStorage}
        >
          <AutoSyncWorkspace
            isDemoMode={isDemo}
            matches={hydratedFixture.updatedMatches}
            players={hydratedFixture.updatedSquad}
            hydratedFmSave={hydratedFixture}
            currentSaveDate={hydratedFixture.saveDateLabel}
            clubName={isDemo ? 'Demo FC' : realClubName}
            panel="analyst"
            externalFmFile={file}
            externalFmFileEntryPoint="demo_banner"
            getLatestJourneyReportAsync={async () => {
              await new Promise((resolve) => setTimeout(resolve, 25));
              return null;
            }}
            onApplyDecodedFmSave={async () => {
              setIsDemo(false);
              return hydratedFixture;
            }}
            onAddMatch={() => {}}
          />
        </WorkspaceSessionProvider>
      );
    }

    const { rerender, unmount } = render(<DemoToRealShell file={null} />);
    rerender(<DemoToRealShell file={fmFile} />);

    const runAuditBtn = await screen.findByRole('button', { name: 'Run Tactical Audit' });
    assert.equal(
      chatCalls,
      0,
      'Importing a .fm save must not auto-dispatch before clicking Run Tactical Audit',
    );
    fireEvent.click(runAuditBtn);

    await waitFor(() => {
      assert.equal(chatCalls, 1, 'Expected user-triggered post-import briefing to dispatch');
      assert.ok(
        screen.getByText(/First real-save AI Analyst briefing persisted cleanly\./i),
        'Initial real-save briefing must commit to live chat UI',
      );
    });

    assert.equal(
      loadClubChatHistory(realClubKey, demoStorage).length,
      0,
      'Demo storage must not receive real-save briefing turns',
    );
    const persistedTurns = loadClubChatHistory(realClubKey, realStorage);
    assert.equal(
      persistedTurns.length,
      2,
      'Both user prompt and AI Analyst briefing must persist to real storage',
    );
    unmount();
  });

  test('R754: incrementing snapshotHistoryRevision keeps in-flight Analyst dispatch uninterrupted without clearing First Tasks dismissal', async () => {
    const squad = makeComponentSquad();
    const hydratedSave = makeComponentHydratedSave({ updatedSquad: squad });
    const originalFetch = globalThis.fetch;
    let resolveChatResponse!: (response: Response) => void;
    let wasAborted = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/fm27/tactical-chat')) {
        return new Promise<Response>((resolve, reject) => {
          resolveChatResponse = resolve;
          init?.signal?.addEventListener('abort', () => {
            wasAborted = true;
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const { container, rerender, unmount } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          clubName="KVV Zelzate"
          currentSaveDate="11/08/2027"
          hydratedFmSave={hydratedSave}
          snapshotResetNonce={1}
          snapshotHistoryRevision={0}
          onAddMatch={() => {}}
        />,
      );

      const textarea = container.querySelector('#analyst-chat-input') as HTMLTextAreaElement;
      assert.ok(textarea);

      // Start an Analyst dispatch immediately after save load
      fireEvent.change(textarea, { target: { value: 'Check pressing trap balance' } });
      fireEvent.submit(textarea.closest('form')!);
      await waitFor(() => {
        assert.ok(resolveChatResponse, 'Expected in-flight tactical-chat request');
      });

      // Background IndexedDB history persistence resolves -> increments snapshotHistoryRevision only
      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          clubName="KVV Zelzate"
          currentSaveDate="11/08/2027"
          hydratedFmSave={hydratedSave}
          snapshotResetNonce={1}
          snapshotHistoryRevision={1}
          onAddMatch={() => {}}
        />,
      );

      assert.equal(
        wasAborted,
        false,
        'snapshotHistoryRevision increment must not abort active Analyst dispatch',
      );

      resolveChatResponse(
        new Response(
          JSON.stringify({
            screenDetected: 'Tactical Audit',
            inGameDate: '11/08/2027',
            analysisMarkdown: 'Pressing trap balance looks solid across both flanks.',
            immediateClicks: [],
            followUpQuestions: [],
            isMatchResult: false,
            sourceCitations: ['Hub · Live Club Snapshot'],
            playerUpdates: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

      await waitFor(() => {
        assert.ok(
          screen.getByText(/Pressing trap balance looks solid across both flanks\./i),
          'In-flight Analyst reply must commit cleanly after snapshotHistoryRevision bump',
        );
      });

      unmount();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('R793: incrementing snapshotResetNonce remounts SeasonRecapAwardsCard and resets its local tab and filters', async () => {
    const squad = makeComponentSquad();
    const hydratedSave = makeComponentHydratedSave();

    const { rerender, unmount } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={squad}
        clubName="Club Alpha"
        currentSaveDate="11/08/2027"
        hydratedFmSave={hydratedSave}
        panel="journey"
        snapshotResetNonce={1}
        onAddMatch={() => {}}
      />,
    );

    // Wait for lazy SeasonRecapAwardsCard to mount on the default Overview / Best XI tab
    const squadGradesTab = await screen.findByRole(
      'tab',
      { name: /Squad Grades/i },
      { timeout: 5000 },
    );
    assert.equal(squadGradesTab.getAttribute('aria-selected'), 'false');

    // Switch to Squad Grades tab
    fireEvent.click(squadGradesTab);
    assert.equal(squadGradesTab.getAttribute('aria-selected'), 'true');

    // Simulate switching saves -> snapshotResetNonce increments
    rerender(
      <AutoSyncWorkspace
        matches={[]}
        players={squad}
        clubName="Club Beta"
        currentSaveDate="12/08/2027"
        hydratedFmSave={hydratedSave}
        panel="journey"
        snapshotResetNonce={2}
        onAddMatch={() => {}}
      />,
    );

    // SeasonRecapAwardsCard remounts back to its default tab
    await waitFor(
      () => {
        const refreshedTab = screen.getByRole('tab', { name: /Squad Grades/i });
        assert.equal(
          refreshedTab.getAttribute('aria-selected'),
          'false',
          'SeasonRecapAwardsCard must reset activeTab when snapshotResetNonce increments',
        );
      },
      { timeout: 5000 },
    );

    unmount();
  });

  test('R794: same-tab Demo Mode playbook switches refresh activePlaybookName while cross-tab playbook events remain ignored', async () => {
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    const { createMemoryStorage } = await import('../utils/browserStorage');
    const { writePersonalPlaybookStore } = await import('../utils/personalPlaybook');
    const { PERSONAL_PLAYBOOK_STORAGE_KEY } = await import('../utils/personalPlaybookMeta');
    const { resetCrossTabSyncForTests } = await import('../services/crossTabSync');
    resetCrossTabSyncForTests('tab-autosync-demo');

    const demoStorage = createMemoryStorage();
    const sentBodies: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/fm27/tactical-chat')) {
        sentBodies.push(typeof init?.body === 'string' ? init.body : '');
        return new Response(JSON.stringify({ reply: 'Noted.' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const { unmount } = render(
        <WorkspaceSessionProvider
          isDemoMode={true}
          clubKey="club:fc-northbridge"
          sessionResetNonce={1}
          storage={demoStorage}
        >
          <AutoSyncWorkspace
            matches={[]}
            players={[]}
            clubName="FC Northbridge"
            currentSaveDate="11/08/2027"
            isDemoMode={true}
            panel="analyst"
            onAddMatch={() => {}}
          />
        </WorkspaceSessionProvider>,
      );

      // 1. Same-tab playbook switch inside Demo Mode updates activePlaybookName immediately
      await act(async () => {
        writePersonalPlaybookStore(
          { activePlaybookId: 'high-press-youth', customPlaybooks: [] },
          demoStorage,
        );
        await harness.flushMicrotasks(8);
      });

      fireEvent.click(screen.getByRole('button', { name: /Dual-Phase 4-3-3/i }));
      await waitFor(() => {
        assert.equal(sentBodies.length, 1);
      });

      assert.match(
        sentBodies[0] ?? '',
        /High-Press Youth Developer/i,
        'Same-tab Demo Mode playbook switch must refresh activePlaybookName',
      );

      // 2. Cross-tab personalPlaybook event must be ignored while Demo Mode is active
      const peerPlaybookPayload = JSON.stringify({
        activePlaybookId: 'pragmatic-counter',
        customPlaybooks: [],
      });
      demoStorage.setItem(PERSONAL_PLAYBOOK_STORAGE_KEY, peerPlaybookPayload);
      await act(async () => {
        const StorageEventCtor = harness.window.StorageEvent;
        harness.window.dispatchEvent(
          new StorageEventCtor('storage', {
            key: PERSONAL_PLAYBOOK_STORAGE_KEY,
            newValue: peerPlaybookPayload,
          }),
        );
        await harness.flushMicrotasks(8);
      });

      fireEvent.click(screen.getByRole('button', { name: /Dual-Phase 4-3-3/i }));
      await waitFor(() => {
        assert.equal(sentBodies.length, 2);
      });

      assert.match(
        sentBodies[1] ?? '',
        /High-Press Youth Developer/i,
        'Cross-tab personalPlaybook event must not overwrite activePlaybookName during Demo Mode',
      );

      unmount();
    } finally {
      globalThis.fetch = originalFetch;
      resetCrossTabSyncForTests();
    }
  });

  test('R807: empty submit and blocked paste render dismissible composer notice without Choose another file even after an earlier import failure', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const squad = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: squad });

    const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
      harness.window.navigator,
      'clipboard',
    );
    Object.defineProperty(harness.window.navigator, 'clipboard', {
      configurable: true,
      value: {
        read: async () => {
          throw new Error('Clipboard permission denied');
        },
      },
    });

    try {
      render(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          hydratedFmSave={hydrated}
          clubName="KVV Zelzate"
          currentSaveDate="11/08/2027"
          onAddMatch={() => {}}
        />,
      );

      // 1. Trigger an earlier non-FM import failure that shows "Choose another file"
      const fileInput = document.getElementById('chat-multi-file-upload') as HTMLInputElement;
      assert.ok(fileInput);
      const unsupported = new File(['bad'], 'notes.pdf', { type: 'application/pdf' });
      fireEvent.change(fileInput, { target: { files: [unsupported] } });

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        assert.match(alert.textContent ?? '', /Unsupported file "notes\.pdf"/);
        assert.ok(screen.getByRole('button', { name: 'Choose another file' }));
      });

      // 2. Submit an empty prompt: banner switches to composer_notice with NO "Choose another file"
      const form = document.querySelector('form');
      assert.ok(form);
      fireEvent.submit(form);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        assert.match(
          alert.textContent ?? '',
          /Import your \.fm save file, attach a screenshot, or type a question first\./,
        );
      });
      assert.equal(screen.queryByRole('button', { name: 'Choose another file' }), null);
      assert.ok(screen.getByRole('button', { name: 'Dismiss alert' }));

      // 3. Trigger a blocked paste: banner still omits "Choose another file"
      const pasteBtn = screen.getByRole('button', { name: 'Paste text or screenshot' });
      fireEvent.click(pasteBtn);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        assert.match(alert.textContent ?? '', /Clipboard paste was blocked by the browser/);
      });
      assert.equal(screen.queryByRole('button', { name: 'Choose another file' }), null);
      assert.ok(screen.getByRole('button', { name: 'Dismiss alert' }));
    } finally {
      if (originalClipboardDescriptor) {
        Object.defineProperty(harness.window.navigator, 'clipboard', originalClipboardDescriptor);
      } else {
        Reflect.deleteProperty(harness.window.navigator, 'clipboard');
      }
    }
  });

  test('R807: offline server_unreachable FM import promotes Decode on this device as the sole primary CTA and switches to local decode on click', async () => {
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    const originalOnLineDescriptor = Object.getOwnPropertyDescriptor(
      harness.window.navigator,
      'onLine',
    );
    Object.defineProperty(harness.window.navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });

    try {
      render(
        <AutoSyncWorkspace matches={[]} players={[]} currentSaveDate="--" onAddMatch={() => {}} />,
      );

      const fileInput = screen.getByLabelText('Import .fm save file or squad view export');
      const fmFile = new File(
        [new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00]), 'synthetic'],
        'offline_club.fm',
        { type: 'application/octet-stream' },
      );
      fireEvent.change(fileInput, { target: { files: [fmFile] } });

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        assert.match(
          alert.textContent ?? '',
          /You're offline, so the server decoder can't be reached/,
        );
      });

      const decodeButtons = screen.getAllByRole('button', { name: 'Decode on this device' });
      assert.equal(
        decodeButtons.length,
        1,
        'Decode on this device should appear once as primary CTA with no duplicate secondary button',
      );
      assert.equal(
        screen.queryByRole('button', { name: 'Retry import' }),
        null,
        'Failing Retry import button must not appear while offline',
      );
      assert.equal(
        screen.queryByRole('button', { name: 'Try Fast Sync' }),
        null,
        'Dead-end Try Fast Sync button must not appear on offline server_unreachable alert',
      );

      fireEvent.click(decodeButtons[0]!);
      await waitFor(() => {
        assert.equal(harness.window.localStorage.getItem(DECODE_TARGET_STORAGE_KEY), 'local');
      });
    } finally {
      if (originalOnLineDescriptor) {
        Object.defineProperty(harness.window.navigator, 'onLine', originalOnLineDescriptor);
      } else {
        Reflect.deleteProperty(harness.window.navigator, 'onLine');
      }
    }
  });

  test('R807: initial null server probe does not flash Server Decoder Unavailable and validation warning uses plain English with diagnostic checklist gated', async () => {
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    const originalFetch = globalThis.fetch;
    // Keep /api/fm27/decode-status pending so serverDecodeAvailable stays null
    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/fm27/decode-status')) {
        return new Promise<Response>(() => {});
      }
      return originalFetch(input);
    }) as typeof fetch;

    try {
      const squad = makeComponentSquad();
      const hydrated = makeComponentHydratedSave({
        updatedSquad: squad,
        leagueStandingLabel: '--',
        nextFixtureLabel: '--',
      });
      // Strip decoded leagueStanding / upcomingFixtures to trigger missing-details validation
      const incompleteHydrated = {
        ...hydrated,
        leagueRecordLabel: '',
        decodedPayload: {
          ...hydrated.decodedPayload!,
          leagueStanding: null,
          upcomingFixtures: [],
        },
      };

      const { rerender } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          hydratedFmSave={hydrated}
          clubName="KVV Zelzate"
          currentSaveDate="11/08/2027"
          developerDiagnosticsEnabled={true}
          onAddMatch={() => {}}
        />,
      );

      // While probe is pending, neutral checking copy is shown instead of Server Decoder Unavailable
      await waitFor(() => {
        assert.ok(screen.getByText('Checking server decoder…'));
      });
      assert.equal(screen.queryByText('Server Decoder Unavailable'), null);

      // With developerDiagnosticsEnabled=false and missing save data, plain English is shown and checklist stays hidden
      rerender(
        <AutoSyncWorkspace
          matches={[]}
          players={squad}
          hydratedFmSave={incompleteHydrated}
          clubName="KVV Zelzate"
          currentSaveDate="11/08/2027"
          developerDiagnosticsEnabled={false}
          onAddMatch={() => {}}
        />,
      );

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        assert.match(alert.textContent ?? '', /Incomplete Save Data — Re-import Advised/);
        assert.match(alert.textContent ?? '', /Some club details were missing from your save/);
        assert.doesNotMatch(alert.textContent ?? '', /Pre-flight check|core field\(s\) missing/i);
      });

      assert.ok(screen.getByText(/Save incomplete: \d+ club detail/i));
      const statusToggle = screen.getByRole('button', {
        name: /Sync Status · \d+ Missing/i,
      });
      fireEvent.click(statusToggle);
      await waitFor(() => {
        assert.ok(screen.getByText(/Some club details could not be read from your save/));
      });
      assert.equal(screen.queryByText('Missing or failed extraction'), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('R807: HubJourneySubTab and HubLeagueSubTab forward hydrated and empty save props cleanly', async () => {
    const { HubJourneySubTab, HubLeagueSubTab } = await import('./analyst/HubJourneySubTab');
    const squad = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: squad });
    const navigated: string[] = [];
    const onNavigate = (...args: unknown[]) => {
      navigated.push(typeof args[0] === 'string' ? args[0] : 'descriptor');
    };

    const { rerender } = render(
      <Suspense fallback={<div>Loading…</div>}>
        <HubJourneySubTab
          clubName="Fallback Club"
          decodedSavePayload={hydrated.decodedPayload ?? null}
          hydratedFmSave={hydrated}
          liveGovernance={null}
          players={squad}
          matches={[]}
          hasLoadedSave={true}
          effectiveIsDemoMode={false}
          snapshotResetNonce={1}
          snapshotHistoryRevision={2}
          onAskAnalyst={() => {}}
          onNavigate={onNavigate}
          onRequestImport={() => {}}
        />
        <HubLeagueSubTab
          clubName="Fallback Club"
          decodedSavePayload={hydrated.decodedPayload ?? null}
          hydratedFmSave={hydrated}
          players={squad}
          customSlots={[
            { slotId: 'GK', playerId: squad[0]?.id ?? null, ipRole: 'GK', oopRole: 'GK' },
          ]}
          snapshotResetNonce={1}
          leagueRelegatedClubsCount={2}
          onNavigate={onNavigate}
          onAskAnalyst={() => {}}
          onRequestImport={() => {}}
        />
      </Suspense>,
    );

    await waitFor(() => {
      assert.equal(screen.queryByText('Loading…'), null);
    });

    rerender(
      <Suspense fallback={<div>Loading…</div>}>
        <HubJourneySubTab
          decodedSavePayload={null}
          hydratedFmSave={null}
          liveGovernance={null}
          players={[]}
          matches={[]}
          hasLoadedSave={false}
          effectiveIsDemoMode={true}
          snapshotResetNonce={0}
          snapshotHistoryRevision={0}
          onAskAnalyst={() => {}}
          onRequestImport={() => {}}
        />
        <HubLeagueSubTab
          decodedSavePayload={null}
          hydratedFmSave={null}
          players={[]}
          customSlots={[]}
          snapshotResetNonce={0}
          leagueRelegatedClubsCount={0}
          onAskAnalyst={() => {}}
          onRequestImport={() => {}}
        />
      </Suspense>,
    );

    await waitFor(() => {
      assert.equal(screen.queryByText('Loading…'), null);
    });
    assert.deepEqual(navigated, []);
  });

  test('R827: snapshotResetNonce context switch mid-decode cancels active .fm decode, clears upload progress and background status, and blocks late completion', async () => {
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');

    let releaseInit!: (res: Response) => void;
    const initDeferred = new Promise<Response>((resolve) => {
      releaseInit = resolve;
    });
    harness.fetchStub.setHandler((url) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/init')) {
        return initDeferred;
      }
      return undefined;
    });

    let importEpoch = 1;
    let applyCalls = 0;
    const backgroundStatuses: Array<unknown> = [];

    const { rerender } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        snapshotResetNonce={0}
        getImportEpoch={() => importEpoch}
        onAddMatch={() => {}}
        onBackgroundSyncStatusChange={(status) => {
          backgroundStatuses.push(status);
        }}
        onApplyDecodedFmSave={async () => {
          applyCalls += 1;
          return makeComponentHydratedSave();
        }}
      />,
    );

    const fileInput = screen.getByLabelText('Import .fm save file or squad view export');
    const fmFile = new harness.window.File(
      [new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00]), 'synthetic-save-data'],
      'mid_decode_switch.fm',
      { type: 'application/octet-stream' },
    );
    fireEvent.change(fileInput, { target: { files: [fmFile] } });

    await waitFor(() => {
      assert.ok(
        backgroundStatuses.some((s) => s !== null),
        'Expected active .fm decode to publish non-null background sync status',
      );
    });

    // Trigger workspace context switch (e.g. Demo Mode / Backup Restore / Clear Data)
    importEpoch = 2;
    rerender(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        currentSaveDate="--"
        snapshotResetNonce={1}
        isDemoMode={true}
        getImportEpoch={() => importEpoch}
        onAddMatch={() => {}}
        onBackgroundSyncStatusChange={(status) => {
          backgroundStatuses.push(status);
        }}
        onApplyDecodedFmSave={async () => {
          applyCalls += 1;
          return makeComponentHydratedSave();
        }}
      />,
    );

    await waitFor(() => {
      assert.equal(
        backgroundStatuses.at(-1),
        null,
        'Context switch must clear background sync status to null',
      );
      assert.equal(
        screen.queryByRole('button', { name: 'Cancel' }),
        null,
        'Upload progress card must be cleared after context-switch cancellation',
      );
    });

    // Release the stale server response after context switch -> must be ignored silently
    releaseInit(
      new Response(JSON.stringify({ error: 'Server error after switch' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.equal(applyCalls, 0, 'Cancelled decode must never apply after context switch');
    assert.equal(
      screen.queryByRole('alert'),
      null,
      'Cancelled decode must not surface stale error alerts in the switched workspace',
    );
  });

  test('R827: club switches, Demo Mode toggles, and snapshotResetNonce clear stale attachedFmFiles in AutoSyncWorkspace', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const squadA = makeComponentSquad();
    const hydratedA = makeComponentHydratedSave({
      updatedSquad: squadA,
    });
    const hydratedB = makeComponentHydratedSave({
      updatedSquad: squadA,
    });

    const { container, rerender } = render(
      <AutoSyncWorkspace
        matches={hydratedA.updatedMatches}
        players={squadA}
        clubName="Club Alpha"
        hydratedFmSave={hydratedA}
        currentSaveDate="01/08/2027"
        snapshotResetNonce={0}
        onAddMatch={() => {}}
        onBulkMergePlayers={() => ({
          updatedSquad: squadA,
          matchedCount: 1,
          addedCount: 0,
          replacedCount: 0,
          mode: 'merge',
          changedPlayers: [],
        })}
      />,
    );

    const attachCsv = (name: string) => {
      const dropZone = container.querySelector('[data-surface="elevated"]');
      assert.ok(dropZone, 'Expected workspace drop zone container');
      const csvFile = new harness.window.File(
        ['Name,Position,Age,Pas,Pac,Acc,Sta\nTest Player,MC,23,14,14,14,14'],
        name,
        { type: 'text/csv' },
      );
      fireEvent.drop(dropZone, { dataTransfer: { files: [csvFile] } });
    };

    attachCsv('alpha_squad.csv');
    await waitFor(() => {
      assert.ok(screen.getByLabelText('Remove alpha_squad.csv'));
    });

    // 1. Club switch clears stale attachedFmFiles
    rerender(
      <AutoSyncWorkspace
        matches={hydratedB.updatedMatches}
        players={squadA}
        clubName="Club Beta"
        hydratedFmSave={hydratedB}
        currentSaveDate="01/08/2027"
        snapshotResetNonce={0}
        onAddMatch={() => {}}
        onBulkMergePlayers={() => ({
          updatedSquad: squadA,
          matchedCount: 1,
          addedCount: 0,
          replacedCount: 0,
          mode: 'merge',
          changedPlayers: [],
        })}
      />,
    );
    await waitFor(() => {
      assert.equal(
        screen.queryByLabelText('Remove alpha_squad.csv'),
        null,
        'Switching clubs must clear stale attachedFmFiles',
      );
    });

    // 2. Demo Mode session switch clears stale attachedFmFiles
    attachCsv('beta_squad.csv');
    await waitFor(() => {
      assert.ok(screen.getByLabelText('Remove beta_squad.csv'));
    });

    rerender(
      <AutoSyncWorkspace
        matches={hydratedB.updatedMatches}
        players={squadA}
        clubName="Club Beta"
        hydratedFmSave={hydratedB}
        currentSaveDate="01/08/2027"
        snapshotResetNonce={0}
        isDemoMode={true}
        onAddMatch={() => {}}
        onBulkMergePlayers={() => ({
          updatedSquad: squadA,
          matchedCount: 1,
          addedCount: 0,
          replacedCount: 0,
          mode: 'merge',
          changedPlayers: [],
        })}
      />,
    );
    await waitFor(() => {
      assert.equal(
        screen.queryByLabelText('Remove beta_squad.csv'),
        null,
        'Entering Demo Mode must clear stale attachedFmFiles',
      );
    });

    // 3. snapshotResetNonce increment (e.g. restore backup / clear data) clears stale attachedFmFiles
    attachCsv('demo_squad.csv');
    await waitFor(() => {
      assert.ok(screen.getByLabelText('Remove demo_squad.csv'));
    });

    rerender(
      <AutoSyncWorkspace
        matches={hydratedB.updatedMatches}
        players={squadA}
        clubName="Club Beta"
        hydratedFmSave={hydratedB}
        currentSaveDate="01/08/2027"
        snapshotResetNonce={1}
        isDemoMode={true}
        onAddMatch={() => {}}
        onBulkMergePlayers={() => ({
          updatedSquad: squadA,
          matchedCount: 1,
          addedCount: 0,
          replacedCount: 0,
          mode: 'merge',
          changedPlayers: [],
        })}
      />,
    );
    await waitFor(() => {
      assert.equal(
        screen.queryByLabelText('Remove demo_squad.csv'),
        null,
        'Incrementing snapshotResetNonce must clear stale attachedFmFiles',
      );
    });
  });

  test('R828: handleCopyText surfaces composer notice without unhandled rejection when clipboard fails and openImportPicker guards local warmup', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    Object.defineProperty(harness.window.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('Clipboard unavailable');
        },
      },
    });
    harness.document.execCommand = () => false;

    saveClubChatHistory(
      resolveChatClubKey('Arsenal FC'),
      [
        {
          id: 'turn-1',
          role: 'assistant',
          analysisMarkdown: 'Press high on the right flank.',
        },
      ],
      harness.window.localStorage,
    );

    try {
      render(
        <AutoSyncWorkspace
          matches={[]}
          players={makeComponentSquad()}
          clubName="Arsenal FC"
          currentSaveDate="14/03/2027"
          onAddMatch={() => {}}
        />,
      );

      const copyChatBtn = await waitFor(() =>
        screen.getByRole('button', { name: /Copy (full )?chat/i }),
      );
      fireEvent.click(copyChatBtn);

      await waitFor(() => {
        assert.ok(screen.getByText(/Could not copy to clipboard in this browser/i));
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(unhandled.length, 0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('R869: renders inline quick-prompt cloud caption only when players are loaded and still submits chips immediately', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    harness.fetchStub.respondJson('/api/fm27/tactical-chat', {
      analysisMarkdown: 'Start high against Chelsea.',
      sourceCitations: ['Squad'],
    });

    const { rerender } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={[]}
        clubName="Arsenal FC"
        currentSaveDate="14/03/2027"
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    assert.ok(
      screen.getByText(PRIVACY_COPY.analystQuickPromptPreSaveCloudNotice),
      'Pre-save quick-prompt cloud caption must be visible when players is empty',
    );
    assert.ok(
      screen.queryByText(PRIVACY_COPY.analystQuickPromptCloudNotice) === null,
      'Loaded-save quick-prompt cloud caption must stay hidden when players is empty',
    );
    assert.ok(
      screen.getByText(PRIVACY_COPY.analystPreSaveCloudNotice),
      'Pre-save composer cloud notice must be visible when no save is loaded',
    );
    assert.ok(
      screen.queryByText(PRIVACY_COPY.analystCloudNotice) === null,
      'Loaded-save composer cloud notice must stay hidden when no save is loaded',
    );

    const squad = makeComponentSquad();
    rerender(
      <AutoSyncWorkspace
        matches={[]}
        players={squad}
        clubName="Arsenal FC"
        currentSaveDate="14/03/2027"
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    assert.ok(
      screen.queryByText(PRIVACY_COPY.analystQuickPromptPreSaveCloudNotice) === null,
      'Pre-save quick-prompt notice must switch to loaded-save notice once players load',
    );
    assert.ok(
      screen.getByText(PRIVACY_COPY.analystQuickPromptCloudNotice),
      'Expected quick-prompt cloud caption when players.length > 0',
    );
    assert.ok(
      screen.getByText(PRIVACY_COPY.analystCloudNotice),
      'Expected composer cloud notice when players.length > 0',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Next Match Plan' }));
    await waitFor(() => {
      assert.ok(
        harness.fetchStub.calls.some((call) => call.url.includes('/api/fm27/tactical-chat')),
        'Clicking a save-aware quick-prompt chip should submit immediately',
      );
    });
  });

  test('confirming Clear Chat during an active Analyst request aborts it without stale replies, restored drafts, or error banners on late success or failure', async () => {
    const squad = makeComponentSquad();

    // Case 1: Late success after Clear Chat must be aborted and never land in cleared chat
    let capturedSignal: AbortSignal | undefined;
    let resolveLateSuccess: ((res: Response) => void) | null = null;
    harness.fetchStub.reset();
    harness.fetchStub.setHandler((url, init) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!url.includes('/api/fm27/tactical-chat')) return undefined;
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve) => {
        resolveLateSuccess = resolve;
      });
    });

    const { unmount } = render(
      <AutoSyncWorkspace
        matches={[]}
        players={squad}
        clubName="Arsenal FC"
        currentSaveDate="14/03/2027"
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Check our midfield press' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      assert.ok(resolveLateSuccess, 'Expected in-flight tactical-chat request');
    });
    assert.equal(capturedSignal?.aborted, false);
    assert.equal(textarea.value, '', 'Composer should clear on submit');

    // Confirm Clear Chat while the request is still in-flight
    fireEvent.click(screen.getByRole('button', { name: /^Clear Chat$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Confirm Clear$/i }));

    assert.equal(
      capturedSignal?.aborted,
      true,
      'Confirming Clear Chat must abort the active Analyst AbortController',
    );

    // Resolve the superseded promise late with a 200 response
    await act(async () => {
      resolveLateSuccess?.(
        new Response(
          JSON.stringify({
            analysisMarkdown: 'Late orphaned reply that must never appear',
            sourceCitations: ['Squad'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await harness.flushMicrotasks(15);
    });

    assert.equal(
      screen.queryByText(/Late orphaned reply that must never appear/),
      null,
      'Late success after Clear Chat must not render in cleared chat',
    );
    assert.equal(
      textarea.value,
      '',
      'Cleared prompt must not be restored into composer after Clear Chat',
    );

    // Case 2: Late rejection/abort after Clear Chat must not restore draft or show error banner
    let rejectLateFailure: ((err: Error) => void) | null = null;
    harness.fetchStub.reset();
    harness.fetchStub.setHandler((url, init) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!url.includes('/api/fm27/tactical-chat')) return undefined;
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        rejectLateFailure = reject;
      });
    });

    fireEvent.change(textarea, { target: { value: 'Check wingback recovery runs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      assert.ok(rejectLateFailure, 'Expected second in-flight tactical-chat request');
    });

    fireEvent.click(screen.getByRole('button', { name: /^Clear Chat$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Confirm Clear$/i }));
    assert.equal(capturedSignal?.aborted, true);

    await act(async () => {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      rejectLateFailure?.(abortErr);
      await harness.flushMicrotasks(15);
    });

    assert.equal(
      textarea.value,
      '',
      'Superseded abort from Clear Chat must not restore draft into composer',
    );
    assert.equal(
      screen.queryByRole('alert'),
      null,
      'Superseded abort from Clear Chat must not render an error alert banner',
    );

    // Case 3: Manual Stop (handleCancelAnalyst) still restores composer draft
    let rejectManualStop: ((err: Error) => void) | null = null;
    harness.fetchStub.reset();
    harness.fetchStub.setHandler((url, init) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!url.includes('/api/fm27/tactical-chat')) return undefined;
      return new Promise<Response>((_resolve, reject) => {
        rejectManualStop = reject;
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    });

    fireEvent.change(textarea, { target: { value: 'Keep this draft on manual stop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      assert.ok(rejectManualStop, 'Expected third in-flight tactical-chat request');
    });

    const stopBtn = await screen.findByRole('button', { name: /^Cancel$/i });
    await act(async () => {
      fireEvent.click(stopBtn);
      await harness.flushMicrotasks(15);
    });

    await waitFor(() => {
      assert.equal(
        textarea.value,
        'Keep this draft on manual stop',
        'Manual Stop must continue to restore the composer draft',
      );
    });
    unmount();
  });

  test('shows fallback notice when clicking Paste without browser clipboard read APIs', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const origClipboardDesc = Object.getOwnPropertyDescriptor(
      harness.window.navigator,
      'clipboard',
    );
    Object.defineProperty(harness.window.navigator, 'clipboard', {
      value: {},
      configurable: true,
    });
    const origGlobalClipboardDesc = Object.getOwnPropertyDescriptor(
      globalThis.navigator,
      'clipboard',
    );
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: {},
      configurable: true,
    });

    try {
      const { unmount } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={makeComponentSquad()}
          clubName="Arsenal FC"
          currentSaveDate="14/03/2027"
          panel="analyst"
          onAddMatch={() => {}}
        />,
      );

      const attachTrigger = screen.getByRole('button', {
        name: 'Attach .fm save, squad view, image, or paste',
      });
      fireEvent.click(attachTrigger);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Paste text or screenshot' }));

      await waitFor(() => {
        assert.ok(
          screen.getByText(/Clipboard reading is unavailable in this browser/i),
          'Expected fallback notice when clipboard read/readText APIs are missing',
        );
      });
      unmount();
    } finally {
      if (origClipboardDesc) {
        Object.defineProperty(harness.window.navigator, 'clipboard', origClipboardDesc);
      } else {
        delete (harness.window.navigator as { clipboard?: unknown }).clipboard;
      }
      if (origGlobalClipboardDesc) {
        Object.defineProperty(globalThis.navigator, 'clipboard', origGlobalClipboardDesc);
      } else {
        delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
      }
    }
  });

  test('R872: unmounts chat panel off-tab while preserving unsent composer drafts and pendingPrompt values on return', async () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const squad = makeComponentSquad();
    const hydrated = makeComponentHydratedSave();
    let clearedPendingPromptCount = 0;

    const { rerender } = render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={squad}
        clubName="Arsenal FC"
        currentSaveDate={hydrated.saveDateLabel}
        hydratedFmSave={hydrated}
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Check our 62m pressing trigger' } });
    assert.equal(textarea.value, 'Check our 62m pressing trigger');

    // Switch away to League sub-tab -> Analyst chat panel and composer must unmount
    rerender(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={squad}
        clubName="Arsenal FC"
        currentSaveDate={hydrated.saveDateLabel}
        hydratedFmSave={hydrated}
        panel="league"
        onAddMatch={() => {}}
      />,
    );
    assert.equal(
      screen.queryByRole('textbox'),
      null,
      'AnalystComposer must unmount when switching off the Analyst chat sub-tab',
    );
    assert.equal(harness.document.getElementById('hub-panel-analyst'), null);

    // Return to Analyst sub-tab -> unsent draft is restored
    rerender(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={squad}
        clubName="Arsenal FC"
        currentSaveDate={hydrated.saveDateLabel}
        hydratedFmSave={hydrated}
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );
    const restoredTextarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    assert.equal(
      restoredTextarea.value,
      'Check our 62m pressing trigger',
      'Unsent composer draft must be preserved across off-tab unmount/remount',
    );

    // Switch back to League, then deliver a pendingPrompt -> switches to chat with pendingPrompt loaded
    rerender(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={squad}
        clubName="Arsenal FC"
        currentSaveDate={hydrated.saveDateLabel}
        hydratedFmSave={hydrated}
        panel="league"
        onAddMatch={() => {}}
      />,
    );
    assert.equal(screen.queryByRole('textbox'), null);

    rerender(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={squad}
        clubName="Arsenal FC"
        currentSaveDate={hydrated.saveDateLabel}
        hydratedFmSave={hydrated}
        panel="league"
        pendingPrompt="Review our away defensive transitions"
        onClearPendingPrompt={() => {
          clearedPendingPromptCount += 1;
        }}
        onAddMatch={() => {}}
      />,
    );

    await waitFor(() => {
      const promptTextarea = screen.getByRole('textbox') as HTMLTextAreaElement;
      assert.equal(promptTextarea.value, 'Review our away defensive transitions');
    });
    assert.equal(clearedPendingPromptCount, 1);
  });

  test('R875: mobile Analyst chat card expands without clipping, enforces 180px scroll body floor, and prevents banner heading crush', () => {
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    const squad = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: squad });

    const { container } = render(
      <AutoSyncWorkspace
        matches={hydrated.updatedMatches}
        players={squad}
        staff={hydrated.updatedStaff}
        clubName={hydrated.decodedPayload?.meta.clubName}
        currentSaveDate={hydrated.saveDateLabel}
        hydratedFmSave={hydrated}
        panel="analyst"
        onAddMatch={() => {}}
      />,
    );

    const chatCard = container.querySelector('[data-surface="elevated"]') as HTMLElement;
    assert.ok(chatCard, 'Expected elevated chat card');
    assert.match(chatCard.className, /\boverflow-x-clip\b/);
    assert.doesNotMatch(chatCard.className, /\boverflow-hidden\b/);
    assert.match(chatCard.className, /\bmin-h-fit\b/);

    const tabPanel = container.querySelector('[role="tabpanel"]') as HTMLElement;
    assert.ok(tabPanel, 'Expected analyst tabpanel');
    const scrollBody = tabPanel.firstElementChild as HTMLElement;
    assert.ok(scrollBody, 'Expected analyst scroll body');
    assert.match(scrollBody.className, /\bmin-h-\[180px\]/);
    assert.match(scrollBody.className, /\bdesktop-shell:min-h-0\b/);

    const banner = container.querySelector('[data-mobile-section-banner="true"]') as HTMLElement;
    assert.ok(banner, 'Expected MobileSectionBanner in mobile chat header');
    const leftHeadingGroup = banner.firstElementChild as HTMLElement;
    assert.ok(leftHeadingGroup, 'Expected MobileSectionBanner left heading group');
    assert.match(leftHeadingGroup.className, /\bmin-w-\[min\(100%,12rem\)\]/);
    assert.match(leftHeadingGroup.className, /\bmax-w-full\b/);
  });

  test('R888: catches fmSaveReader and reportDelivery dynamic import rejections cleanly without unhandled rejections', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'local');

    saveClubChatHistory(
      resolveChatClubKey('Arsenal FC'),
      [
        {
          id: 'turn-r888',
          role: 'assistant',
          analysisMarkdown: 'Compact mid-block against high wingers.',
        },
      ],
      harness.window.localStorage,
    );

    try {
      injectLazyModuleFault({
        kind: 'module',
        key: 'AutoSyncWorkspace:fmSaveReader',
        error: new Error('Offline fmSaveReader chunk failure'),
        times: 2,
      });
      injectLazyModuleFault({
        kind: 'module',
        key: 'AutoSyncWorkspace:reportDelivery',
        error: new Error('Offline reportDelivery chunk failure'),
        times: 1,
      });

      render(
        <AutoSyncWorkspace
          matches={[]}
          players={makeComponentSquad()}
          clubName="Arsenal FC"
          currentSaveDate="14/03/2027"
          onAddMatch={() => {}}
        />,
      );

      // 1. Trigger reportDelivery dynamic import rejection via Copy chat button
      const copyChatBtn = await waitFor(() =>
        screen.getByRole('button', { name: /Copy (full )?chat/i }),
      );
      fireEvent.click(copyChatBtn);
      await waitFor(() => {
        assert.ok(screen.getByText(/Could not copy to clipboard in this browser/i));
      });

      // 2. Trigger fmSaveReader dynamic import rejection via local import button
      const importBtn = screen.getByRole('button', { name: /Import \.fm/i });
      fireEvent.click(importBtn);

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      assert.deepEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      resetLazyModuleFaults();
    }
  });

  test('R888: FmUploadProgressCard chunk rejection triggers Save Upload Progress LazyBoundary and recovers on Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    const resolveInitRef: { current: ((res: Response) => void) | null } = { current: null };
    harness.fetchStub.setHandler((url) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/init')) {
        return new Promise<Response>((resolve) => {
          resolveInitRef.current = resolve;
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'FmUploadProgressCard',
        error: new Error('Simulated FmUploadProgressCard chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      const { unmount } = render(
        <AutoSyncWorkspace
          matches={[]}
          players={[]}
          clubName="Arsenal FC"
          currentSaveDate="14/03/2027"
          panel="analyst"
          onAddMatch={() => {}}
        />,
      );

      await waitFor(() => {
        assert.ok(
          harness.fetchStub.calls.some((call) => call.url.includes('/api/fm27/decode-status')),
        );
      });
      await act(async () => {
        await harness.flushMicrotasks(10);
      });

      const fileInput = screen.getByLabelText(
        'Import .fm save file or squad view export',
      ) as HTMLInputElement;
      const validHeader = new Uint8Array([
        0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00, 0x01, 0x02,
      ]);
      const fmFile = new harness.window.File([validHeader], 'r888-test.fm', {
        type: 'application/octet-stream',
      });

      fireEvent.change(fileInput, { target: { files: [fmFile] } });

      await waitFor(
        () => {
          assert.ok(screen.getByText(/Save Upload Progress encountered an unexpected data issue/i));
        },
        { timeout: 5000 },
      );

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(
            screen.queryByText(/Save Upload Progress encountered an unexpected data issue/i),
            null,
          );
          assert.ok(
            screen.getByRole('button', { name: /Cancel/i }),
            'Expected recovered FmUploadProgressCard with Cancel control',
          );
        },
        { timeout: 5000 },
      );

      unmount();
    } finally {
      resolveInitRef.current?.(
        new Response(JSON.stringify({ error: 'cancelled' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('R975: full .fm import stages decoded save without auto-dispatching to cloud AI and exposes user-triggered Run Tactical Audit / Run Journey Audit with cloud disclosure', async () => {
    harness.window.localStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'local');
    const squad = makeComponentSquad();
    const hydrated = makeComponentHydratedSave({ updatedSquad: squad });
    const decodedPayload = {
      ...hydrated.decodedPayload!,
      players: [{ uid: 1, name: 'Test Striker', position: 'ST', attributes: null }],
      staff: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
    };
    const tacticalChatRequests: Array<{ body: string }> = [];

    harness.fetchStub.setHandler((url, init) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/tactical-chat')) {
        tacticalChatRequests.push({
          body: typeof init?.body === 'string' ? init.body : '',
        });
        return new Response(
          JSON.stringify({
            analysisMarkdown: '## Tactical Audit\nSolid shape and healthy wage headroom.',
            immediateClicks: [],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }
      return undefined;
    });

    class FakeIngestWorker {
      private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

      addEventListener(type: string, listener: (event: unknown) => void): void {
        const set = this.listeners.get(type) ?? new Set();
        set.add(listener);
        this.listeners.set(type, set);
      }

      removeEventListener(type: string, listener: (event: unknown) => void): void {
        this.listeners.get(type)?.delete(listener);
      }

      postMessage(msg: Record<string, unknown>): void {
        if (msg.type === 'parse_fm') {
          const requestId = msg.requestId;
          queueMicrotask(() => {
            for (const listener of [...(this.listeners.get('message') ?? [])]) {
              listener({ data: { type: 'result', requestId, data: decodedPayload } });
            }
          });
        }
      }

      terminate(): void {}
    }

    const prevWorker = globalThis.Worker;
    const prevWindowWorker = (harness.window as unknown as { Worker?: typeof Worker }).Worker;
    globalThis.Worker = FakeIngestWorker as unknown as typeof Worker;
    (harness.window as unknown as { Worker?: typeof Worker }).Worker =
      FakeIngestWorker as unknown as typeof Worker;

    const makeValidFmSaveFile = (name: string) =>
      new harness.window.File(
        [new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00])],
        name,
        { type: 'application/octet-stream' },
      );

    try {
      const { rerender, unmount } = render(
        <AutoSyncWorkspace
          matches={hydrated.updatedMatches}
          players={squad}
          clubName={decodedPayload.meta.clubName}
          currentSaveDate={hydrated.saveDateLabel}
          hydratedFmSave={hydrated}
          panel="analyst"
          externalFmFile={makeValidFmSaveFile('arsenal-live.fm')}
          onApplyDecodedFmSave={async () => hydrated}
          onAddMatch={() => {}}
        />,
      );

      // 1. After import, staged save chip and Run Tactical Audit bar appear with cloud disclosure, and ZERO requests were sent to /api/fm27/tactical-chat
      await waitFor(() => {
        assert.ok(screen.getByTestId('staged-save-audit-bar'));
      });
      assert.equal(
        tacticalChatRequests.length,
        0,
        'Importing a .fm save must make zero automatic POST /api/fm27/tactical-chat requests',
      );
      const auditBar = screen.getByTestId('staged-save-audit-bar');
      assert.match(
        auditBar.textContent ?? '',
        /Sending a message shares a club save summary \(raw CA\/PA removed\) with cloud AI/,
      );
      const runAuditBtn = screen.getByRole('button', { name: 'Run Tactical Audit' });
      assert.ok(screen.getByText(/arsenal-live\.fm/));

      // 2. Clicking Run Tactical Audit dispatches the Tactical Audit prompt and clears the staged chip + bar
      fireEvent.click(runAuditBtn);
      await waitFor(() => {
        assert.equal(tacticalChatRequests.length, 1);
        assert.ok(screen.getByText(/Solid shape and healthy wage headroom\./i));
      });
      assert.match(tacticalChatRequests[0].body, /concise tactical audit/i);
      assert.equal(screen.queryByTestId('staged-save-audit-bar'), null);

      // 3. Re-importing with a prior journey checkpoint surfaces Run Journey Audit and dispatches the journey prompt
      const journeyReport = {
        clubName: decodedPayload.meta.clubName,
        fromDate: '01/11/2027',
        toDate: '22/11/2027',
        fromSeason: '2027/28',
        toSeason: '2027/28',
        sameSeason: true,
        baseDiff: {
          fromDate: '01/11/2027',
          toDate: '22/11/2027',
          totalTracked: 22,
          risers: [],
          fallers: [],
          newgens: [],
          departed: [],
          contractChanges: [],
          kpiDeltas: {
            fromSquadCount: 22,
            toSquadCount: 22,
            squadCountDelta: 0,
            fromAvgAbility: 3.1,
            toAvgAbility: 3.2,
            avgAbilityDelta: 0.1,
            fromTotalWagePw: 8800,
            toTotalWagePw: 9000,
            totalWageDeltaPw: 200,
            fromBalance: '+£300K',
            toBalance: '+£420K',
          },
        },
        timeline: [],
        competitionComparison: {
          from: null,
          to: null,
          league: { from: null, to: null },
          cup: { from: null, to: null },
          friendly: { from: null, to: null },
          competitive: { from: null, to: null },
        },
        improved: [],
        worsened: [],
        thingsToNote: [],
        playerStatDeltas: [],
        aiPayload: {},
      } as unknown as import('../services/saveCache').DeepJourneyReport;

      rerender(
        <AutoSyncWorkspace
          matches={hydrated.updatedMatches}
          players={squad}
          clubName={decodedPayload.meta.clubName}
          currentSaveDate={hydrated.saveDateLabel}
          hydratedFmSave={hydrated}
          panel="analyst"
          latestJourneyReport={journeyReport}
          getLatestJourneyReportAsync={async () => journeyReport}
          externalFmFile={makeValidFmSaveFile('arsenal-journey.fm')}
          onApplyDecodedFmSave={async () => hydrated}
          onAddMatch={() => {}}
        />,
      );

      await waitFor(() => {
        assert.ok(screen.getByRole('button', { name: 'Run Journey Audit' }));
      });
      assert.equal(tacticalChatRequests.length, 1);

      fireEvent.click(screen.getByRole('button', { name: 'Run Journey Audit' }));
      await waitFor(() => {
        assert.equal(tacticalChatRequests.length, 2);
      });
      assert.match(tacticalChatRequests[1].body, /Save-to-Save Career Journey/i);
      assert.equal(screen.queryByTestId('staged-save-audit-bar'), null);

      unmount();
    } finally {
      globalThis.Worker = prevWorker;
      (harness.window as unknown as { Worker?: typeof Worker }).Worker = prevWindowWorker;
    }
  });

  test('R959: injectLazyModuleFault covers all 11 untested AutoSyncWorkspace lazy panels with Reload View recovery', async () => {
    const origError = console.error;
    console.error = () => {};

    const cases: Array<{
      key: string;
      panel: HubPanel;
      scopeLabel: string;
      triggerChat?: boolean;
    }> = [
      {
        key: 'AutoSyncWorkspace:AnalystLevelPicker',
        panel: 'analyst',
        scopeLabel: 'Analyst Level',
      },
      {
        key: 'AutoSyncWorkspace:AnalystChatFeed',
        panel: 'analyst',
        scopeLabel: 'Analyst Chat Feed',
        triggerChat: true,
      },
      {
        key: 'AutoSyncWorkspace:ManagerActionRadarCard',
        panel: 'analyst',
        scopeLabel: 'Manager Action Radar',
      },
      {
        key: 'AutoSyncWorkspace:NextMatchBriefingCard',
        panel: 'analyst',
        scopeLabel: 'Next Match Briefing',
      },
      { key: 'AutoSyncWorkspace:HubLeagueSubTab', panel: 'league', scopeLabel: 'League Report' },
      { key: 'AutoSyncWorkspace:HubFinancesPanel', panel: 'finances', scopeLabel: 'Club Finances' },
      {
        key: 'AutoSyncWorkspace:ClubGovernanceBanner',
        panel: 'finances',
        scopeLabel: 'Club Governance',
      },
      {
        key: 'AutoSyncWorkspace:LiveFmSaveProofCard',
        panel: 'quality',
        scopeLabel: 'Save Verification',
      },
      {
        key: 'AutoSyncWorkspace:DataQualityPanel',
        panel: 'quality',
        scopeLabel: 'Save Diagnostics',
      },
      {
        key: 'AutoSyncWorkspace:SaveCompatibilityPanel',
        panel: 'quality',
        scopeLabel: 'Save Diagnostics',
      },
      { key: 'AutoSyncWorkspace:HubJourneySubTab', panel: 'journey', scopeLabel: 'Journey' },
    ];

    try {
      harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
      harness.fetchStub.respondJson('/api/fm27/tactical-chat', {
        analysisMarkdown: '## Tactical Note\nControl the half-spaces.',
        immediateClicks: [],
      });

      const players = makeComponentSquad();
      const baseHydrated = makeComponentHydratedSave({ updatedSquad: players });
      const basePayload = baseHydrated.decodedPayload!;
      const hydrated = {
        ...baseHydrated,
        decodedPayload: {
          ...basePayload,
          meta: {
            ...basePayload.meta,
            patchCompatibility: {
              ...(basePayload.meta.patchCompatibility ?? {}),
              detectedBuild: '27.2.1',
              status: 'supported' as const,
              summary: 'Verified FM27 27.2.1 save',
              notes: [],
            },
          },
          upcomingFixtures: basePayload.upcomingFixtures?.length
            ? basePayload.upcomingFixtures
            : [
                {
                  dateIso: '2027-03-20',
                  dateDmy: '20/03/2027',
                  opponent: 'KAA Gent',
                  venue: 'H' as const,
                  competition: 'First Division A',
                },
              ],
        },
      } as unknown as React.ComponentProps<typeof AutoSyncWorkspace>['hydratedFmSave'];
      const liveGovernance = (basePayload.governance ?? {
        boardObjectives: [],
        promises: [],
        clubCulture: [],
        supporterExpectations: [],
      }) as unknown as React.ComponentProps<typeof AutoSyncWorkspace>['liveGovernance'];

      for (const spec of cases) {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: spec.key,
          error: new Error(`Simulated ${spec.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        const view = render(
          <AutoSyncWorkspace
            matches={baseHydrated.updatedMatches}
            players={players}
            staff={baseHydrated.updatedStaff}
            currentSaveDate={baseHydrated.saveDateLabel}
            clubName={basePayload.meta.clubName}
            hydratedFmSave={hydrated}
            liveGovernance={
              spec.key === 'AutoSyncWorkspace:ClubGovernanceBanner' ? liveGovernance : null
            }
            panel={spec.panel}
            developerDiagnosticsEnabled
            onAddMatch={() => {}}
          />,
        );

        if (spec.triggerChat) {
          const input = screen.getByLabelText('Message your FM27 Tactical Analyst');
          await act(async () => {
            fireEvent.change(input, { target: { value: 'How should we press?' } });
          });
          fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
        }

        const fallbackPattern = new RegExp(
          `${spec.scopeLabel} encountered an unexpected data issue`,
          'i',
        );
        await waitFor(
          () => {
            assert.ok(
              screen.getAllByText(fallbackPattern).length >= 1,
              `Expected LazyBoundary fallback for ${spec.key}`,
            );
          },
          { timeout: 5000 },
        );

        clearFault();
        for (const reloadBtn of screen.getAllByRole('button', { name: 'Reload View' })) {
          fireEvent.click(reloadBtn);
        }

        await waitFor(
          () => {
            assert.equal(
              screen.queryByText(fallbackPattern),
              null,
              `Expected ${spec.key} to recover cleanly after Reload View`,
            );
          },
          { timeout: 5000 },
        );

        await act(async () => {
          view.unmount();
          await Promise.resolve();
        });
      }
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
