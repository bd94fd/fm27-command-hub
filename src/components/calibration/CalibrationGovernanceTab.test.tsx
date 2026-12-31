/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import {
  FM27_DICTIONARY_SCHEMA_VERSION,
  countDictionaryMappings,
  loadFm27BinaryDictionary,
  saveFm27BinaryDictionary,
  type DictionaryMergePreview,
  type Fm27BinaryDictionary,
} from '../../utils/fm27BinaryDictionary';
import type { Fm27BuildProfile } from '../../utils/fm27BuildMemory';
import type { DecodedFmSavePayload } from '../../utils/fmSaveHydrator';
import {
  CalibrationGovernanceTab,
  type CalibrationGovernanceTabProps,
} from './CalibrationGovernanceTab';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import { createMemoryStorage } from '../../utils/browserStorage';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../../utils/feedbackBus';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';

function createEmptyDictionary(fmBuild: string): Fm27BinaryDictionary {
  return {
    schemaVersion: FM27_DICTIONARY_SCHEMA_VERSION,
    fmBuild,
    updatedAtIso: '2027-03-01T00:00:00.000Z',
    roleMappings: {},
    teamInstructionMappings: {},
    styleCodeMappings: {},
    playerInstructionMappings: {},
    governanceOffsetRules: {},
  };
}

function makePopulatedDict(): Fm27BinaryDictionary {
  const dict = createEmptyDictionary('27.1.0');
  dict.roleMappings['ST::ip::core-01'] = {
    key: 'ST::ip::core-01',
    positionBucket: 'ST',
    phase: 'ip',
    roleBits: '0011',
    trailBits: '01',
    roleCoreSignature: 'core-01',
    roleName: 'Channel Forward',
    provenance: 'user_confirmed',
    updatedAtIso: '2027-03-01T10:00:00.000Z',
  };
  dict.teamInstructionMappings['ti_4_2'] = {
    key: 'ti_4_2',
    byteIndex: 4,
    matchType: 'exact_value',
    matchValue: 2,
    phase: 'in_possession',
    category: 'Tempo',
    label: 'Higher Tempo',
    provenance: 'diff_calibrated',
    updatedAtIso: '2027-03-01T10:00:00.000Z',
  };
  dict.governanceOffsetRules['gov-rule-1'] = {
    id: 'gov-rule-1',
    targetField: 'board_confidence',
    section: 'club_governance',
    anchorLabel: 'board_header',
    relOffset: 12,
    encoding: 'u8_percent_0_100',
    provenance: 'user_confirmed',
    updatedAtIso: '2027-03-01T10:00:00.000Z',
  };
  return dict;
}

function makeDecodedPayload(): DecodedFmSavePayload {
  return {
    meta: {
      build: '27.1.0+1234',
      fmsaveVersion: '0.18.6',
      gameDate: '14/02/2027',
      patchCompatibility: {
        detectedBuild: '27.1.0+1234',
        isFm27: true,
        layoutStatus: 'known',
        layoutBase: '27.1.0',
        isUntestedBuild: false,
        runtimePatchesApplied: true,
        dynamicBuildRegistered: false,
        summary: '4/4 sections decoded (1 runtime patch, 1 fallback)',
        advisory: 'All primary club sections verified for Patch 27.1.0.',
        sections: [
          { id: 'players', label: 'Players', status: 'clean' },
          { id: 'tactics', label: 'Tactics', status: 'patched' },
          { id: 'finances', label: 'Finances', status: 'fallback', fallbacks: 2 },
          { id: 'promises', label: 'Promises', status: 'unavailable' },
        ],
      },
    },
    tactics: [],
    binaryForensics: {
      fmBuild: '27.1.0+1234',
      fmsaveVersion: '0.18.6',
      sections: [
        { name: 'club_finance', schema: 'v3', sizeBytes: 512 },
        { name: 'player_table', schema: 'v4', sizeBytes: 24_576 },
        { name: 'match_archive', schema: null, sizeBytes: 2_621_440 },
        { name: 'empty_blob', sizeBytes: undefined },
      ],
      governanceProbes: [
        {
          id: 'probe-1',
          section: 'club_governance',
          anchorLabel: 'board_header',
          anchorOffset: 4096,
          u8Values: [72, 0, 1, 88],
          candidateDates: [{ offset: 2, dmy: '30/06/2028' }],
        },
      ],
      promiseCandidates: [
        {
          id: 'prom-1',
          playerUid: 551,
          playerName: 'Sam Peeters',
          section: 'promises',
          anchorOffset: 8192,
          dueDateDmy: '30/06/2027',
          typeCode: 4,
          statusCode: 1,
        },
        {
          id: 'prom-2',
          playerUid: 999,
          section: 'promises',
          anchorOffset: 8220,
        },
      ],
      managerContractProbes: [],
    },
  } as unknown as DecodedFmSavePayload;
}

function makeBaseProps(
  overrides: Partial<CalibrationGovernanceTabProps> = {},
): CalibrationGovernanceTabProps {
  const dict = createEmptyDictionary('27.1.0');
  return {
    decodedPayload: null,
    dict,
    patchCompat: null,
    handoffVerdict: {
      headline: 'Clean decode',
      detail: 'No binary drift detected across core tables.',
    },
    buildProfile: null,
    priorBuildRuns: 0,
    mappingCounts: {
      roles: 0,
      teamInstructions: 0,
      styleCodes: 0,
      playerInstructions: 0,
      governanceRules: 0,
      total: 0,
    },
    jsonFileInputRef: React.createRef<HTMLInputElement | null>(),
    importJsonText: '',
    mergePreview: null,
    overwriteConflicts: false,
    onChangeOverwriteConflicts: () => {},
    onCopyPatchDiagnosticReport: () => {},
    onCopyAgentHandoff: () => {},
    onImportJsonPreview: () => {},
    onApplyImportMerge: () => {},
    onDownloadTextFile: () => {},
    onNotifySaved: () => {},
    onSetStatusNotice: () => {},
    ...overrides,
  };
}

describe('CalibrationGovernanceTab interactive DOM tests (R415)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    __resetFeedbackBusForTests();
  });

  afterEach(() => {
    __resetFeedbackBusForTests();
    harness.cleanup();
  });

  test('renders empty-state fallbacks and disables diagnostic copy buttons when no save is decoded', () => {
    render(<CalibrationGovernanceTab {...makeBaseProps()} />);

    assert.ok(screen.getByText(/No patch diagnostics yet/));
    assert.ok(screen.getByText(/Re-import your/));
    assert.ok(screen.getByText(/Anchored binary probes and player promise candidates appear here/));

    const copyReportBtn = screen.getByRole('button', {
      name: /Copy Patch Diagnostic Report/i,
    }) as HTMLButtonElement;
    const copyHandoffBtn = screen.getByRole('button', {
      name: /Copy Agent Handoff/i,
    }) as HTMLButtonElement;
    assert.equal(copyReportBtn.disabled, true);
    assert.equal(copyHandoffBtn.disabled, true);
    assert.equal(screen.queryByRole('button', { name: /Export Anonymized Probe/i }), null);

    const resetBtn = screen.getByRole('button', { name: /^Reset$/i }) as HTMLButtonElement;
    assert.equal(resetBtn.disabled, true, 'Reset must be disabled when dictionary is empty');
  });

  test('renders patch diagnostics, build memory, forensics tables, and fires copy + export callbacks', () => {
    const payload = makeDecodedPayload();
    const buildProfile: Fm27BuildProfile = {
      build: '27.1.0+1234',
      fmsaveVersion: '0.18.6',
      layoutStatus: 'known',
      layoutBase: '27.1.0',
      seenCount: 3,
      firstSeenIso: '2027-02-01T08:00:00.000Z',
      lastSeenIso: '2027-02-14T19:00:00.000Z',
      cleanCount: 1,
      patchedCount: 1,
      fallbackCount: 1,
      unavailableCount: 1,
      sections: {},
    };

    let copyDiagCalls = 0;
    let copyHandoffCalls = 0;
    const downloads: Array<{ filename: string; content: string }> = [];

    const { rerender } = render(
      <CalibrationGovernanceTab
        {...makeBaseProps({
          decodedPayload: payload,
          patchCompat: payload.meta.patchCompatibility ?? null,
          buildProfile,
          priorBuildRuns: 2,
          onCopyPatchDiagnosticReport: () => {
            copyDiagCalls += 1;
          },
          onCopyAgentHandoff: () => {
            copyHandoffCalls += 1;
          },
          onDownloadTextFile: (filename, content) => {
            downloads.push({ filename, content });
          },
        })}
      />,
    );

    assert.ok(screen.getByText(/Clean decode\./));
    assert.ok(screen.getByText(/Seen 3 times/));
    assert.ok(screen.getByText(/All primary club sections verified/));
    assert.ok(screen.getByText('club_finance'));
    assert.ok(screen.getByText('512 B'));
    assert.ok(screen.getByText('24.0 KB'));
    assert.ok(screen.getByText('2.50 MB'));
    assert.ok(screen.getByText('club_governance.board_header'));
    assert.ok(screen.getByText(/Dates: 30\/06\/2028/));
    assert.ok(screen.getByText(/Promise Candidate · Sam Peeters/));
    assert.ok(screen.getByText(/Promise Candidate · UID 999/));

    fireEvent.click(screen.getByRole('button', { name: /Copy Patch Diagnostic Report/i }));
    fireEvent.click(screen.getByRole('button', { name: /Copy Agent Handoff/i }));
    assert.equal(copyDiagCalls, 1);
    assert.equal(copyHandoffCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: /Export Anonymized Probe/i }));
    assert.equal(downloads.length, 1);
    assert.match(downloads[0].filename, /^fm27-anonymized-structure-probe-27\.1\.0\+1234\.json$/);
    const parsedProbe = JSON.parse(downloads[0].content) as { fmBuild: string };
    assert.equal(parsedProbe.fmBuild, '27.1.0+1234');

    // Also verify first-run build profile label when priorBuildRuns === 0
    rerender(
      <CalibrationGovernanceTab
        {...makeBaseProps({
          decodedPayload: payload,
          patchCompat: payload.meta.patchCompatibility ?? null,
          buildProfile,
          priorBuildRuns: 0,
        })}
      />,
    );
    assert.ok(screen.getByText(/First run for this build/));
  });

  test('handles JSON paste preview, file upload, invalid/valid merge previews, conflict toggle, and apply merge', async () => {
    const pastedInputs: string[] = [];
    const overwriteChanges: boolean[] = [];
    let applyMergeCalls = 0;

    const validPreview: DictionaryMergePreview = {
      valid: true,
      incoming: createEmptyDictionary('27.1.0'),
      stats: {
        newRoles: 2,
        newTeamInstructions: 1,
        newStyleCodes: 0,
        newPlayerInstructions: 3,
        newGovernanceRules: 1,
        conflicts: 2,
        conflictKeys: ['ST::ip::core-01', 'ti_4_2'],
      },
    };

    const { rerender } = render(
      <CalibrationGovernanceTab
        {...makeBaseProps({
          importJsonText: '',
          mergePreview: validPreview,
          overwriteConflicts: false,
          onImportJsonPreview: (raw) => pastedInputs.push(raw),
          onChangeOverwriteConflicts: (checked) => overwriteChanges.push(checked),
          onApplyImportMerge: () => {
            applyMergeCalls += 1;
          },
        })}
      />,
    );

    // Paste JSON into textarea
    const textarea = screen.getByLabelText('Paste calibration dictionary JSON');
    fireEvent.change(textarea, { target: { value: '{"schemaVersion":1}' } });
    assert.deepEqual(pastedInputs, ['{"schemaVersion":1}']);

    // Valid merge preview + conflict overwrite checkbox + Apply Merge button
    assert.ok(screen.getByText(/Ready to merge: \+2 roles/));
    assert.ok(screen.getByText(/2 conflict\(s\)/));

    const checkbox = screen.getByRole('checkbox', {
      name: /Overwrite existing conflicting rules/i,
    });
    fireEvent.click(checkbox);
    assert.deepEqual(overwriteChanges, [true]);

    fireEvent.click(screen.getByRole('button', { name: 'Apply Merge' }));
    assert.equal(applyMergeCalls, 1);

    // File input upload triggers onImportJsonPreview
    const fileInput = screen.getByLabelText('Import calibration dictionary JSON');
    const mockFile = new harness.window.File(['{"uploaded":true}'], 'dict.json', {
      type: 'application/json',
    });
    fireEvent.change(fileInput, { target: { files: [mockFile] } });
    await waitFor(() => {
      assert.equal(pastedInputs.length, 2);
      assert.equal(pastedInputs[1], '{"uploaded":true}');
    });

    // Invalid merge preview displays error banner
    rerender(
      <CalibrationGovernanceTab
        {...makeBaseProps({
          mergePreview: {
            valid: false,
            error: 'Missing schemaVersion',
            stats: {
              newRoles: 0,
              newTeamInstructions: 0,
              newStyleCodes: 0,
              newPlayerInstructions: 0,
              newGovernanceRules: 0,
              conflicts: 0,
              conflictKeys: [],
            },
          },
        })}
      />,
    );
    const invalidAlert = screen.getByRole('alert');
    assert.match(invalidAlert.textContent ?? '', /Invalid dictionary JSON: Missing schemaVersion/);
  });

  test('guards dictionary reset with inline confirm, Cancel/Escape disarm, resetKey disarm, and emits undo toasts for reset and per-rule deletes', () => {
    const storage = createMemoryStorage();
    const initialDict = saveFm27BinaryDictionary(makePopulatedDict(), storage);
    const savedCalls: Array<{ dict: Fm27BinaryDictionary; msg: string }> = [];
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubFeedback = subscribeFeedback((msg) => feedbackMessages.push(msg));

    try {
      const { rerender } = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:alpha"
          sessionResetNonce={0}
          storage={storage}
        >
          <CalibrationGovernanceTab
            {...makeBaseProps({
              dict: initialDict,
              mappingCounts: {
                roles: 1,
                teamInstructions: 1,
                styleCodes: 0,
                playerInstructions: 0,
                governanceRules: 1,
                total: 3,
              },
              onNotifySaved: (nextDict, msg) => savedCalls.push({ dict: nextDict, msg }),
            })}
          />
        </WorkspaceSessionProvider>,
      );

      assert.ok(screen.getByText('Channel Forward'));
      assert.ok(screen.getByText('Higher Tempo'));
      assert.ok(screen.getByText(/board_confidence/));

      // 1. Arm Reset and disarm via Cancel — no mutation occurs
      fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
      assert.ok(screen.getByRole('button', { name: 'Confirm reset' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      assert.equal(screen.queryByRole('button', { name: 'Confirm reset' }), null);
      assert.equal(savedCalls.length, 0);

      // 2. Arm Reset and disarm via Escape — no mutation occurs
      fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
      assert.ok(screen.getByRole('button', { name: 'Confirm reset' }));
      fireEvent.keyDown(harness.window, { key: 'Escape' });
      assert.equal(screen.queryByRole('button', { name: 'Confirm reset' }), null);
      assert.equal(savedCalls.length, 0);

      // 3. Arm Reset and disarm when clubKey changes
      fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
      assert.ok(screen.getByRole('button', { name: 'Confirm reset' }));
      rerender(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:beta"
          sessionResetNonce={0}
          storage={storage}
        >
          <CalibrationGovernanceTab
            {...makeBaseProps({
              dict: initialDict,
              mappingCounts: {
                roles: 1,
                teamInstructions: 1,
                styleCodes: 0,
                playerInstructions: 0,
                governanceRules: 1,
                total: 3,
              },
              onNotifySaved: (nextDict, msg) => savedCalls.push({ dict: nextDict, msg }),
            })}
          />
        </WorkspaceSessionProvider>,
      );
      assert.equal(screen.queryByRole('button', { name: 'Confirm reset' }), null);

      // 4. Delete role rule and verify Undo restores it in storage + notifies parent
      fireEvent.click(screen.getByRole('button', { name: 'Delete rule ST::ip::core-01' }));
      assert.equal(savedCalls.length, 1);
      assert.equal(savedCalls[0].dict.roleMappings['ST::ip::core-01'], undefined);
      assert.match(savedCalls[0].msg, /Removed role rule/);
      const roleUndo = feedbackMessages.at(-1);
      assert.equal(roleUndo?.isUndo, true);
      assert.equal(roleUndo?.action?.label, 'Undo');
      roleUndo?.action?.run();
      assert.equal(savedCalls.length, 2);
      assert.equal(savedCalls[1].dict.roleMappings['ST::ip::core-01']?.roleName, 'Channel Forward');
      assert.equal(
        loadFm27BinaryDictionary(storage).roleMappings['ST::ip::core-01']?.roleName,
        'Channel Forward',
      );
      // Clicking Undo a second time is an idempotent no-op
      roleUndo?.action?.run();
      assert.equal(savedCalls.length, 2);

      // 5. Delete team instruction rule and verify Undo restores it
      fireEvent.click(screen.getByRole('button', { name: 'Delete rule ti_4_2' }));
      assert.equal(savedCalls.length, 3);
      assert.equal(savedCalls[2].dict.teamInstructionMappings['ti_4_2'], undefined);
      assert.match(savedCalls[2].msg, /Removed TI rule/);
      const tiUndo = feedbackMessages.at(-1);
      assert.equal(tiUndo?.isUndo, true);
      tiUndo?.action?.run();
      assert.equal(savedCalls.length, 4);
      assert.equal(savedCalls[3].dict.teamInstructionMappings['ti_4_2']?.label, 'Higher Tempo');
      assert.equal(
        loadFm27BinaryDictionary(storage).teamInstructionMappings['ti_4_2']?.label,
        'Higher Tempo',
      );

      // 6. Delete governance offset rule and verify Undo restores it
      fireEvent.click(screen.getByRole('button', { name: 'Delete rule gov-rule-1' }));
      assert.equal(savedCalls.length, 5);
      assert.equal(savedCalls[4].dict.governanceOffsetRules['gov-rule-1'], undefined);
      assert.match(savedCalls[4].msg, /Removed governance rule/);
      const govUndo = feedbackMessages.at(-1);
      assert.equal(govUndo?.isUndo, true);
      govUndo?.action?.run();
      assert.equal(savedCalls.length, 6);
      assert.equal(
        savedCalls[5].dict.governanceOffsetRules['gov-rule-1']?.targetField,
        'board_confidence',
      );
      assert.equal(
        loadFm27BinaryDictionary(storage).governanceOffsetRules['gov-rule-1']?.targetField,
        'board_confidence',
      );

      // 7. Two-step confirm Reset dictionary and verify Undo restores full snapshot
      fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));
      assert.equal(savedCalls.length, 7);
      assert.deepEqual(savedCalls[6].dict.roleMappings, {});
      assert.deepEqual(savedCalls[6].dict.teamInstructionMappings, {});
      assert.deepEqual(savedCalls[6].dict.governanceOffsetRules, {});
      assert.match(savedCalls[6].msg, /Reset FM27 Binary Dictionary/);
      assert.deepEqual(loadFm27BinaryDictionary(storage).roleMappings, {});

      const resetUndo = feedbackMessages.at(-1);
      assert.equal(resetUndo?.isUndo, true);
      assert.equal(resetUndo?.action?.label, 'Undo');
      resetUndo?.action?.run();
      assert.equal(savedCalls.length, 8);
      assert.equal(savedCalls[7].dict.roleMappings['ST::ip::core-01']?.roleName, 'Channel Forward');
      assert.equal(savedCalls[7].dict.teamInstructionMappings['ti_4_2']?.label, 'Higher Tempo');
      assert.equal(
        savedCalls[7].dict.governanceOffsetRules['gov-rule-1']?.targetField,
        'board_confidence',
      );
      const restoredFromStorage = loadFm27BinaryDictionary(storage);
      assert.equal(
        restoredFromStorage.roleMappings['ST::ip::core-01']?.roleName,
        'Channel Forward',
      );
      assert.equal(restoredFromStorage.teamInstructionMappings['ti_4_2']?.label, 'Higher Tempo');
      assert.equal(
        restoredFromStorage.governanceOffsetRules['gov-rule-1']?.targetField,
        'board_confidence',
      );
    } finally {
      unsubFeedback();
    }
  });

  test('emits calibration_dictionary_imported (read_error) and calibration_dictionary_mutated (rule_deleted & reset) without leaking rule keys', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_calib_gov_tab_test' },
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
      const dict = makePopulatedDict();
      const notices: string[] = [];
      const view = render(
        <CalibrationGovernanceTab
          {...makeBaseProps({
            dict,
            mappingCounts: {
              roles: 1,
              teamInstructions: 1,
              styleCodes: 0,
              playerInstructions: 0,
              governanceRules: 1,
              total: 3,
            },
            onSetStatusNotice: (msg) => notices.push(msg),
          })}
        />,
      );

      // 1. File read failure emits calibration_dictionary_imported with outcome: 'read_error'
      const fileInput = harness.document.getElementById(
        'calibration-dictionary-json-upload',
      ) as HTMLInputElement;
      const unreadableFile = new File(['{}'], 'private_club_dict.json', {
        type: 'application/json',
      });
      unreadableFile.text = async () => {
        throw new Error('disk read error');
      };
      fireEvent.change(fileInput, { target: { files: [unreadableFile] } });
      await waitFor(() => {
        assert.equal(
          captured.filter((e) => e.event === 'calibration_dictionary_imported').length,
          1,
        );
      });
      assert.deepEqual(
        captured.find((e) => e.event === 'calibration_dictionary_imported')?.properties,
        { app_version: '1.0.0', outcome: 'read_error' },
      );
      assert.ok(notices.includes('Could not read JSON file.'));

      // 2. Role, TI, and governance rule deletions + dictionary reset emit calibration_dictionary_mutated
      captured.length = 0;
      fireEvent.click(screen.getByRole('button', { name: 'Delete rule ST::ip::core-01' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete rule ti_4_2' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete rule gov-rule-1' }));
      fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));

      const mutEvents = captured.filter((e) => e.event === 'calibration_dictionary_mutated');
      assert.equal(mutEvents.length, 4);
      assert.deepEqual(mutEvents[0].properties, {
        app_version: '1.0.0',
        action: 'rule_deleted',
        rule_kind: 'role',
        remaining_count: 2,
      });
      assert.deepEqual(mutEvents[1].properties, {
        app_version: '1.0.0',
        action: 'rule_deleted',
        rule_kind: 'team_instruction',
        remaining_count: 2,
      });
      assert.deepEqual(mutEvents[2].properties, {
        app_version: '1.0.0',
        action: 'rule_deleted',
        rule_kind: 'governance_offset',
        remaining_count: 2,
      });
      assert.deepEqual(mutEvents[3].properties, {
        app_version: '1.0.0',
        action: 'reset',
        remaining_count: 0,
      });
      assert.equal(
        JSON.stringify(mutEvents).includes('ST::ip::core-01'),
        false,
        'Rule keys must never leak into calibration_dictionary_mutated',
      );

      view.unmount();
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('renders patch diagnostic StatusBadge pills with wrapping enabled for narrow mobile cards', () => {
    const payload = makeDecodedPayload();
    render(
      <CalibrationGovernanceTab
        {...makeBaseProps({
          decodedPayload: payload,
          patchCompat: payload.meta.patchCompatibility ?? null,
        })}
      />,
    );

    const sectionLabels = ['Players:', 'Tactics:', 'Finances:', 'Promises:'];
    for (const label of sectionLabels) {
      const labelEl = screen.getByText(label);
      const badge = labelEl.closest('span.inline-flex');
      assert.ok(badge, `expected StatusBadge wrapper for ${label}`);
      assert.match(badge.className, /\bwhitespace-normal\b/);
      assert.match(badge.className, /\bbreak-words\b/);
      assert.match(badge.className, /\bmax-w-full\b/);
      assert.match(badge.className, /\bflex-wrap\b/);
      assert.doesNotMatch(badge.className, /\bwhitespace-nowrap\b/);
      assert.match(badge.parentElement?.className || '', /\bflex-wrap\b/);
    }
  });

  test('hands off keyboard focus to neighbor delete buttons on rule deletion and to Import JSON File on empty list or Reset', () => {
    const storage = createMemoryStorage();
    const initialDict = saveFm27BinaryDictionary(makePopulatedDict(), storage);

    function StatefulGovernanceHarness({ startDict }: { startDict: Fm27BinaryDictionary }) {
      const [dict, setDict] = React.useState(startDict);
      return (
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:focus-handoff"
          sessionResetNonce={0}
          storage={storage}
        >
          <CalibrationGovernanceTab
            {...makeBaseProps({
              dict,
              mappingCounts: countDictionaryMappings(dict),
              onNotifySaved: (nextDict) => setDict(nextDict),
            })}
          />
        </WorkspaceSessionProvider>
      );
    }

    const view = render(<StatefulGovernanceHarness startDict={initialDict} />);
    const importBtn = screen.getByRole('button', { name: /Import JSON File/i });

    // 1. Delete first rule (role) -> focus moves to next rule (team instruction)
    const roleDeleteBtn = screen.getByRole('button', { name: 'Delete rule ST::ip::core-01' });
    roleDeleteBtn.focus();
    fireEvent.click(roleDeleteBtn);
    const tiDeleteBtn = screen.getByRole('button', { name: 'Delete rule ti_4_2' });
    assert.equal(document.activeElement, tiDeleteBtn);

    // 2. Delete last rule (governance) -> focus moves to previous rule (team instruction)
    const govDeleteBtn = screen.getByRole('button', { name: 'Delete rule gov-rule-1' });
    govDeleteBtn.focus();
    fireEvent.click(govDeleteBtn);
    assert.equal(document.activeElement, tiDeleteBtn);

    // 3. Delete final remaining rule -> focus moves to Import JSON File fallback (not document.body)
    fireEvent.click(tiDeleteBtn);
    assert.equal(document.activeElement, importBtn);

    view.unmount();

    // 4. Confirming Reset (which disables Reset when total becomes 0) moves focus to Import JSON File
    const resetDict = saveFm27BinaryDictionary(makePopulatedDict(), storage);
    render(<StatefulGovernanceHarness startDict={resetDict} />);
    const importBtnAfterReset = screen.getByRole('button', { name: /Import JSON File/i });
    fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));
    assert.equal(document.activeElement, importBtnAfterReset);
  });
});
