import React, { useId, useRef } from 'react';
import { Copy, Layers, RotateCcw, Trash2, Upload } from 'lucide-react';
import { IconButton } from '../IconButton';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import type { PatchCompatibilitySectionStatus } from '../../types/fmSave';
import type { DecodedFmSavePayload } from '../../utils/fmSaveHydrator';
import {
  countDictionaryMappings,
  deleteDictionaryRule,
  exportAnonymizedProbeSummary,
  resetFm27BinaryDictionary,
  saveFm27BinaryDictionary,
  type DictionaryMergePreview,
  type Fm27BinaryDictionary,
} from '../../utils/fm27BinaryDictionary';
import type { Fm27BuildProfile } from '../../utils/fm27BuildMemory';
import { LabeledTextarea } from '../form/FormField';
import { VERIFIED_FM27_PATCH } from '../../data/fm27GuidanceRegistry';
import { formatDisplayDate } from '../../utils/formatting';
import { DataTable } from '../DataTable';
import { StatusBanner } from '../StatusBanner';
import { useWorkspaceSession } from '../../context/WorkspaceSessionContext';
import { ArmedConfirmButton } from '../ui/ArmedConfirmButton';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import type { SemanticTone } from '../../design/statusTokens';
import { feedback } from '../../utils/feedbackBus';
import { captureEvent } from '../../utils/telemetry';

const PATCH_SECTION_TONES: Record<PatchCompatibilitySectionStatus, SemanticTone> = {
  clean: 'positive',
  patched: 'info',
  fallback: 'warning',
  unavailable: 'neutral',
};

function snapshotDictionary(source: Fm27BinaryDictionary): Fm27BinaryDictionary {
  return {
    ...source,
    roleMappings: { ...source.roleMappings },
    teamInstructionMappings: { ...source.teamInstructionMappings },
    styleCodeMappings: { ...source.styleCodeMappings },
    playerInstructionMappings: { ...source.playerInstructionMappings },
    governanceOffsetRules: { ...source.governanceOffsetRules },
  };
}

function formatBytes(n?: number | null): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '--';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export interface CalibrationGovernanceTabProps {
  decodedPayload: DecodedFmSavePayload | null;
  dict: Fm27BinaryDictionary;
  patchCompat: NonNullable<DecodedFmSavePayload['meta']['patchCompatibility']> | null;
  handoffVerdict: { headline: string; detail: string };
  buildProfile: Fm27BuildProfile | null;
  priorBuildRuns: number;
  mappingCounts: {
    roles: number;
    teamInstructions: number;
    styleCodes: number;
    playerInstructions: number;
    governanceRules: number;
    total: number;
  };
  jsonFileInputRef: React.RefObject<HTMLInputElement | null>;
  importJsonText: string;
  mergePreview: DictionaryMergePreview | null;
  overwriteConflicts: boolean;
  onChangeOverwriteConflicts: (checked: boolean) => void;
  onCopyPatchDiagnosticReport: () => void;
  onCopyAgentHandoff: () => void;
  onImportJsonPreview: (raw: string) => void;
  onApplyImportMerge: () => void;
  onDownloadTextFile: (filename: string, content: string) => void;
  onNotifySaved: (nextDict: Fm27BinaryDictionary, msg: string) => void;
  onSetStatusNotice: (msg: string) => void;
}

export const CalibrationGovernanceTab: React.FC<CalibrationGovernanceTabProps> = ({
  decodedPayload,
  dict,
  patchCompat,
  handoffVerdict,
  buildProfile,
  priorBuildRuns,
  mappingCounts,
  jsonFileInputRef,
  importJsonText,
  mergePreview,
  overwriteConflicts,
  onChangeOverwriteConflicts,
  onCopyPatchDiagnosticReport,
  onCopyAgentHandoff,
  onImportJsonPreview,
  onApplyImportMerge,
  onDownloadTextFile,
  onNotifySaved,
  onSetStatusNotice,
}) => {
  const { storage: sessionStorage, clubKey, sessionResetNonce } = useWorkspaceSession();
  const mergeErrorId = useId();
  const hasMergeError = Boolean(mergePreview && !mergePreview.valid);
  const forensics = decodedPayload?.binaryForensics ?? null;
  const importJsonButtonRef = useRef<HTMLButtonElement | null>(null);
  const dictionaryFocusHandoff = useInlineFocusHandoff({ fallbackRef: importJsonButtonRef });
  const roleRules = Object.values(dict.roleMappings);
  const teamInstructionRules = Object.values(dict.teamInstructionMappings);
  const governanceRules = Object.values(dict.governanceOffsetRules);
  const allRuleFocusKeys = [
    ...roleRules.map((r) => `role:${r.key}`),
    ...teamInstructionRules.map((ti) => `ti:${ti.key}`),
    ...governanceRules.map((gr) => `gov:${gr.id}`),
  ];

  const emitDictionaryUndo = (
    toastText: string,
    priorSnapshot: Fm27BinaryDictionary,
    targetStorage: typeof sessionStorage,
    restoreNotice: string,
  ) => {
    feedback.undo(toastText, () => {
      const restored = saveFm27BinaryDictionary(priorSnapshot, targetStorage);
      onNotifySaved(restored, restoreNotice);
    });
  };

  const handleResetDictionary = () => {
    const priorSnapshot = snapshotDictionary(dict);
    const targetStorage = sessionStorage;
    const cleared = resetFm27BinaryDictionary(
      decodedPayload?.meta?.build || dict.fmBuild,
      targetStorage,
    );
    captureEvent('calibration_dictionary_mutated', {
      action: 'reset',
      remaining_count: countDictionaryMappings(cleared).total,
    });
    const resetMsg = 'Reset FM27 Binary Dictionary to clean baseline.';
    dictionaryFocusHandoff.requestFocus([]);
    onNotifySaved(cleared, resetMsg);
    emitDictionaryUndo(resetMsg, priorSnapshot, targetStorage, 'Restored FM27 Binary Dictionary.');
  };

  return (
    <div className="space-y-6">
      {/* Patch Compatibility Self-Diagnostics */}
      <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <SectionHeading level={3} scale="card" className="text-white">
              Patch Compatibility Self-Diagnostics
            </SectionHeading>
            <p className="text-xs text-slate-400">
              Detects future FM27 builds and shows which sections decoded cleanly versus through a
              runtime fallback.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onCopyPatchDiagnosticReport}
              disabled={!decodedPayload}
              className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 type-meta font-medium text-slate-200 hover:border-sky-500/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5 text-sky-400" /> Copy Patch Diagnostic Report
            </button>
            <button
              type="button"
              onClick={onCopyAgentHandoff}
              disabled={!decodedPayload}
              title="Copy a Markdown packet to paste into an agent that can investigate the decode failure"
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 type-meta font-medium text-amber-100 hover:border-amber-400/60 hover:bg-amber-500/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5 text-amber-300" /> Copy Agent Handoff
            </button>
          </div>
        </div>
        {patchCompat ? (
          <>
            <p className="text-xs text-slate-300">
              <span className="font-semibold text-slate-100">{handoffVerdict.headline}.</span>{' '}
              {handoffVerdict.detail}
            </p>
            <p className="text-xs font-mono tabular-nums text-slate-400">{patchCompat.summary}</p>
            {buildProfile && (
              <p className="type-body text-slate-400">
                {priorBuildRuns > 0
                  ? `Seen ${buildProfile.seenCount} times`
                  : 'First run for this build'}
                {' · '}first {formatDisplayDate(buildProfile.firstSeenIso)}
                {' · '}last {formatDisplayDate(buildProfile.lastSeenIso)}
              </p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {patchCompat.sections.map((section) => (
                <StatusBadge
                  key={section.id}
                  tone={PATCH_SECTION_TONES[section.status] ?? 'neutral'}
                  className="flex-wrap font-mono font-normal"
                >
                  <span>{section.label}:</span>
                  <strong className="font-semibold text-white">{section.status}</strong>
                  {section.fallbacks ? <span>({section.fallbacks})</span> : null}
                </StatusBadge>
              ))}
            </div>
            {patchCompat.advisory && <p className="text-xs text-sky-300">{patchCompat.advisory}</p>}
          </>
        ) : (
          <p className="text-xs text-slate-400">
            No patch diagnostics yet — import a live .fm save to populate this panel.
          </p>
        )}
      </div>

      {/* Shareable JSON Dictionary Manager */}
      <div className="space-y-3 pb-5 border-b border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <SectionHeading level={3} scale="card" className="text-white">
              Shareable FM27 JSON ID Dictionary
            </SectionHeading>
            <p className="text-xs text-slate-400 font-mono tabular-nums">
              Roles: {mappingCounts.roles} · Team Instr: {mappingCounts.teamInstructions} · Styles:{' '}
              {mappingCounts.styleCodes} · Player Instr: {mappingCounts.playerInstructions} ·
              Governance Rules: {mappingCounts.governanceRules}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={jsonFileInputRef}
              id="calibration-dictionary-json-upload"
              name="dictionaryImportJson"
              aria-label="Import calibration dictionary JSON"
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                f.text()
                  .then((txt) => onImportJsonPreview(txt))
                  .catch(() => {
                    captureEvent('calibration_dictionary_imported', { outcome: 'read_error' });
                    onSetStatusNotice('Could not read JSON file.');
                  });
                e.target.value = '';
              }}
            />
            <button
              ref={importJsonButtonRef}
              type="button"
              onClick={() => jsonFileInputRef.current?.click()}
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-200 hover:text-white"
            >
              <Upload className="h-3.5 w-3.5 text-sky-400" /> Import JSON File
            </button>
            {decodedPayload && (
              <button
                type="button"
                onClick={() =>
                  onDownloadTextFile(
                    `fm27-anonymized-structure-probe-${(decodedPayload.meta.build || VERIFIED_FM27_PATCH).replace(/[^a-z0-9.+-]/gi, '_')}.json`,
                    exportAnonymizedProbeSummary({
                      fmBuild: decodedPayload.meta.build || 'unknown',
                      fmsaveVersion: decodedPayload.meta.fmsaveVersion,
                      tactics: decodedPayload.tactics || [],
                      binaryForensics: decodedPayload.binaryForensics ?? null,
                    }),
                  )
                }
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-300 hover:text-white"
              >
                <Layers className="h-3.5 w-3.5 text-amber-400" /> Export Anonymized Probe
              </button>
            )}
            <ArmedConfirmButton
              triggerLabel="Reset"
              confirmLabel="Confirm reset"
              cancelLabel="Cancel"
              triggerIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
              disabled={mappingCounts.total === 0}
              resetKey={`${clubKey}::${sessionResetNonce}`}
              heightClassName="min-h-[44px] desktop-shell:min-h-[36px]"
              triggerClassName="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 surface-recessed px-3 text-xs font-medium text-slate-400 hover:text-rose-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:cursor-not-allowed disabled:opacity-45"
              armedMessage="Confirm resetting the FM27 Binary Dictionary. Press Escape or Cancel to keep your rules."
              cancelledMessage="Dictionary reset cancelled."
              confirmedMessage="FM27 Binary Dictionary reset to clean baseline."
              data-testid="calibration-reset-dictionary-guardrail"
              onConfirm={handleResetDictionary}
            />
          </div>
        </div>

        {/* Paste JSON Box + Merge Preview */}
        <div className="space-y-2">
          <LabeledTextarea
            label="Paste calibration dictionary JSON"
            value={importJsonText}
            onChange={(e) => onImportJsonPreview(e.target.value)}
            rows={3}
            placeholder="Paste a shared FM27 Binary Dictionary JSON here to preview and merge rules…"
            aria-invalid={hasMergeError ? 'true' : undefined}
            aria-describedby={hasMergeError ? mergeErrorId : undefined}
            className="w-full rounded-lg border border-slate-800 bg-slate-900/70 p-3 font-mono text-xs text-slate-200 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
          />

          <StatusBanner
            id={mergeErrorId}
            severity="error"
            persistent
            message={
              mergePreview && !mergePreview.valid
                ? `Invalid dictionary JSON: ${mergePreview.error}`
                : null
            }
            className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-300"
          />

          {mergePreview?.valid && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/5 p-3 text-xs space-y-2 text-slate-200">
              <div className="font-mono tabular-nums">
                Ready to merge: +{mergePreview.stats.newRoles} roles · +
                {mergePreview.stats.newTeamInstructions} team instr · +
                {mergePreview.stats.newStyleCodes} styles · +
                {mergePreview.stats.newPlayerInstructions} player instr · +
                {mergePreview.stats.newGovernanceRules} gov rules · {mergePreview.stats.conflicts}{' '}
                conflict(s)
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={overwriteConflicts}
                    onChange={(e) => onChangeOverwriteConflicts(e.target.checked)}
                  />
                  Overwrite existing conflicting rules
                </label>
                <PrimaryButton size="sm" onClick={onApplyImportMerge}>
                  Apply Merge
                </PrimaryButton>
              </div>
            </div>
          )}
        </div>

        {/* Active Dictionary Rules List (Quick Delete) */}
        {mappingCounts.total > 0 && (
          <div className="rounded-lg border border-slate-800 divide-y divide-slate-800/80 max-h-48 overflow-y-auto text-xs">
            {roleRules.map((r) => (
              <div key={r.key} className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="truncate">
                  <span className="font-mono text-emerald-300">{r.key}</span>
                  <span className="text-slate-400"> → </span>
                  <span className="text-white font-medium">{r.roleName}</span>
                </div>
                <IconButton
                  ref={dictionaryFocusHandoff.registerTarget(`role:${r.key}`)}
                  onClick={() => {
                    const priorSnapshot = snapshotDictionary(dict);
                    const targetStorage = sessionStorage;
                    const next = deleteDictionaryRule(dict, 'roleMappings', r.key, targetStorage);
                    captureEvent('calibration_dictionary_mutated', {
                      action: 'rule_deleted',
                      rule_kind: 'role',
                      remaining_count: countDictionaryMappings(next).total,
                    });
                    const removedMsg = `Removed role rule ${r.key}`;
                    dictionaryFocusHandoff.requestFocus(
                      resolveNeighborFocusKeys(allRuleFocusKeys, `role:${r.key}`),
                    );
                    onNotifySaved(next, removedMsg);
                    emitDictionaryUndo(
                      removedMsg,
                      priorSnapshot,
                      targetStorage,
                      `Restored role rule ${r.key}`,
                    );
                  }}
                  aria-label={`Delete rule ${r.key}`}
                  className="rounded-md text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </div>
            ))}
            {teamInstructionRules.map((ti) => (
              <div key={ti.key} className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="truncate">
                  <span className="font-mono text-amber-300">
                    TI[{String(ti.byteIndex).padStart(2, '0')}]={ti.matchValue}
                  </span>
                  <span className="text-slate-400"> → </span>
                  <span className="text-white font-medium">{ti.label}</span>
                </div>
                <IconButton
                  ref={dictionaryFocusHandoff.registerTarget(`ti:${ti.key}`)}
                  onClick={() => {
                    const priorSnapshot = snapshotDictionary(dict);
                    const targetStorage = sessionStorage;
                    const next = deleteDictionaryRule(
                      dict,
                      'teamInstructionMappings',
                      ti.key,
                      targetStorage,
                    );
                    captureEvent('calibration_dictionary_mutated', {
                      action: 'rule_deleted',
                      rule_kind: 'team_instruction',
                      remaining_count: countDictionaryMappings(next).total,
                    });
                    const removedMsg = `Removed TI rule ${ti.key}`;
                    dictionaryFocusHandoff.requestFocus(
                      resolveNeighborFocusKeys(allRuleFocusKeys, `ti:${ti.key}`),
                    );
                    onNotifySaved(next, removedMsg);
                    emitDictionaryUndo(
                      removedMsg,
                      priorSnapshot,
                      targetStorage,
                      `Restored TI rule ${ti.key}`,
                    );
                  }}
                  aria-label={`Delete rule ${ti.key}`}
                  className="rounded-md text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </div>
            ))}
            {governanceRules.map((gr) => (
              <div key={gr.id} className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="truncate">
                  <span className="font-mono text-sky-300">
                    {gr.section}.{gr.anchorLabel} +{gr.relOffset}
                  </span>
                  <span className="text-slate-400"> → </span>
                  <span className="text-white font-medium">
                    {gr.targetField} ({gr.encoding})
                  </span>
                </div>
                <IconButton
                  ref={dictionaryFocusHandoff.registerTarget(`gov:${gr.id}`)}
                  onClick={() => {
                    const priorSnapshot = snapshotDictionary(dict);
                    const targetStorage = sessionStorage;
                    const next = deleteDictionaryRule(
                      dict,
                      'governanceOffsetRules',
                      gr.id,
                      targetStorage,
                    );
                    captureEvent('calibration_dictionary_mutated', {
                      action: 'rule_deleted',
                      rule_kind: 'governance_offset',
                      remaining_count: countDictionaryMappings(next).total,
                    });
                    const removedMsg = `Removed governance rule ${gr.id}`;
                    dictionaryFocusHandoff.requestFocus(
                      resolveNeighborFocusKeys(allRuleFocusKeys, `gov:${gr.id}`),
                    );
                    onNotifySaved(next, removedMsg);
                    emitDictionaryUndo(
                      removedMsg,
                      priorSnapshot,
                      targetStorage,
                      `Restored governance rule ${gr.id}`,
                    );
                  }}
                  aria-label={`Delete rule ${gr.id}`}
                  className="rounded-md text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </IconButton>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* .fm Section Schema Inventory & Binary Probes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="space-y-2">
          <SectionHeading level={4} scale="eyebrow" className="text-slate-400">
            .fm Archive Section Inventory ({forensics?.sections?.length ?? 0})
          </SectionHeading>
          {!forensics || forensics.sections.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-400">
              Re-import your <span className="font-mono">.fm</span> save with v19 to populate the
              archive section inventory.
            </div>
          ) : (
            <DataTable
              label="Archive section inventory"
              dense
              containerClassName="overflow-x-auto rounded-lg border border-slate-800 max-h-60 overflow-y-auto"
              tbodyClassName="divide-y divide-slate-800/70 type-meta"
              rows={forensics.sections}
              getRowKey={(sec) => sec.name}
              columns={[
                {
                  id: 'section',
                  header: 'Section',
                  align: 'left',
                  rowHeader: true,
                  numeric: true,
                  cellClassName: 'text-slate-200',
                  render: (sec) => sec.name,
                },
                {
                  id: 'schema',
                  header: 'Schema',
                  align: 'right',
                  numeric: true,
                  cellClassName: 'text-slate-400',
                  render: (sec) => sec.schema ?? '--',
                },
                {
                  id: 'size',
                  header: 'Size',
                  align: 'right',
                  numeric: true,
                  cellClassName: 'text-slate-400',
                  render: (sec) => formatBytes(sec.sizeBytes),
                },
              ]}
            />
          )}
        </div>

        <div className="space-y-2">
          <SectionHeading level={4} scale="eyebrow" className="text-slate-400">
            Anchored Governance Probes ({forensics?.governanceProbes?.length ?? 0}) &amp; Promise
            Candidates ({forensics?.promiseCandidates?.length ?? 0})
          </SectionHeading>
          {!forensics ||
          (forensics.governanceProbes.length === 0 && forensics.promiseCandidates.length === 0) ? (
            <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-400">
              Anchored binary probes and player promise candidates appear here once decoded from
              your <span className="font-mono">.fm</span> save.
            </div>
          ) : (
            <div
              role="region"
              aria-label="Governance probes"
              tabIndex={0}
              className="rounded-lg border border-slate-800 divide-y divide-slate-800/80 max-h-60 overflow-y-auto text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              {forensics.governanceProbes.map((pr) => (
                <div key={pr.id} className="p-3 space-y-1">
                  <div className="flex items-center justify-between font-mono type-meta tabular-nums">
                    <span className="text-sky-300">
                      {pr.section}.{pr.anchorLabel}
                    </span>
                    <span className="text-slate-500">@{pr.anchorOffset}</span>
                  </div>
                  <div className="type-meta text-slate-400">
                    {pr.u8Values.length}B window
                    {pr.candidateDates?.length
                      ? ` · Dates: ${pr.candidateDates
                          .slice(0, 3)
                          .map((d) => d.dmy)
                          .join(', ')}`
                      : ''}
                  </div>
                </div>
              ))}
              {forensics.promiseCandidates.map((pc) => (
                <div key={pc.id} className="p-3 space-y-0.5 bg-slate-900/50">
                  <div className="font-medium text-amber-200">
                    Promise Candidate · {pc.playerName || `UID ${pc.playerUid}`}
                  </div>
                  <div className="font-mono type-meta text-slate-400 tabular-nums">
                    {pc.section}@{pc.anchorOffset} · Due {formatDisplayDate(pc.dueDateDmy)} · type=
                    {pc.typeCode ?? '--'} · status={pc.statusCode ?? '--'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
