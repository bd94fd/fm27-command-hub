import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Users,
} from 'lucide-react';
import { PlayerRecord } from '../types/fm27';
import { VERIFIED_FM27_PATCH_LABEL } from '../data/fm27GuidanceRegistry';
import { DeepTacticRecord, LastMatchTacticBlueprint, TacticSlotAssignment } from '../types/fmSave';
import { buildLastMatchTacticBlueprint } from '../utils/clubGovernanceAndTactics';
import { loadFm27BinaryDictionary } from '../utils/fm27BinaryDictionary';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { useDeveloperDiagnostics } from '../hooks/useDeveloperDiagnostics';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import { describeFm27RoleBrief, filterMeaningfulInstructions } from '../utils/squadPlannerHelper';
import { DisclosureButton } from './DisclosureButton';
import { ToggleButton } from './ToggleButton';
import { SectionHeading } from './ui/SectionHeading';
import {
  buildTacticOverrideKey,
  clearTacticRoleOverrides,
  getFm27RoleTendencies,
  getValidFm27RolesForSlot,
  loadTacticRoleOverrides,
  restoreTacticRoleOverrides,
  saveTacticRoleOverride,
  TACTIC_ROLE_OVERRIDES_STORAGE_KEY,
  TacticRoleResolutionSource,
} from '../utils/fm27TacticRoleInference';
import { emitStorageQuotaWarning, feedback } from '../utils/feedbackBus';
import { formatDisplayDate } from '../utils/dateFormat';
import {
  evaluateTacticalSynergy,
  normalizeBlueprintStartersToSynergySlots,
} from '../utils/tacticalSynergyEngine';
import { StatusBadge } from './ui/StatusBadge';
import { captureEvent } from '../utils/telemetry';

interface LastMatchTacticBlueprintCardProps {
  decodedPayload?: DecodedFmSavePayload | null;
  defaultBlueprint?: LastMatchTacticBlueprint | null;
  players: PlayerRecord[];
  selectedTacticIdx?: number;
  onSelectTacticIdx?: (idx: number) => void;
  dictionaryVersion?: number;
  developerDiagnosticsEnabled?: boolean;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onAskAnalyst?: (prompt: string) => void;
}

const SUBSTITUTES_PREVIEW_LIMIT = 9;

function formatRoleSourceBadge(
  source?: TacticRoleResolutionSource,
  confidence?: number,
  showDiagnostics = false,
): { label: string; className: string } {
  if (source === 'dictionary_decoded') {
    return {
      label: showDiagnostics ? 'Binary Decoded' : 'From Save',
      className: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (source === 'confirmed') {
    return {
      label: 'Confirmed',
      className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (source === 'fingerprint_matched') {
    return {
      label: 'Auto-Matched',
      className: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    };
  }
  if (source === 'save_decoded') {
    return {
      label: showDiagnostics ? 'Auto-Decoded (.fm)' : 'From Save',
      className: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300',
    };
  }
  return {
    label: `Worked Out${confidence ? ` · ${confidence}%` : ''}`,
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  };
}

const LastMatchTacticBlueprintCardInner: React.FC<LastMatchTacticBlueprintCardProps> = ({
  decodedPayload = null,
  defaultBlueprint = null,
  players,
  selectedTacticIdx: controlledTacticIdx,
  onSelectTacticIdx,
  dictionaryVersion = 0,
  developerDiagnosticsEnabled,
  onSelectPlayer,
  onAskAnalyst,
}) => {
  const { isDemoMode, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
  const hookDeveloperDiagnostics = useDeveloperDiagnostics();
  const showDiagnostics = developerDiagnosticsEnabled ?? hookDeveloperDiagnostics;
  const [showAllSubstitutes, setShowAllSubstitutes] = useState(false);
  const substitutesPanelId = useId();
  const [internalTacticIdx, setInternalTacticIdx] = useState(0);
  const selectedTacticIdx = controlledTacticIdx ?? internalTacticIdx;
  const setSelectedTacticIdx = (idx: number) => {
    if (idx !== selectedTacticIdx) {
      captureEvent('tactics_blueprint_action', { action: 'tactic_switched' });
    }
    setInternalTacticIdx(idx);
    onSelectTacticIdx?.(idx);
  };
  const [phaseView, setPhaseView] = useState<'ip' | 'oop'>('ip');
  const handlePhaseViewChange = (nextPhase: 'ip' | 'oop') => {
    if (nextPhase === phaseView) return;
    setPhaseView(nextPhase);
    captureEvent('tactics_blueprint_action', {
      action: 'phase_switched',
      phase: nextPhase,
    });
  };
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number | null>(null);
  const [overrideNonce, setOverrideNonce] = useState(0);

  useEffect(() => {
    if (isDemoMode) return;
    const unsubOverrides = subscribeCrossTabStore('tacticRoleOverrides', () => {
      setOverrideNonce((n) => n + 1);
    });
    const unsubDictionary = subscribeCrossTabStore('binaryDictionary', () => {
      setOverrideNonce((n) => n + 1);
    });
    return () => {
      unsubOverrides();
      unsubDictionary();
    };
  }, [isDemoMode]);

  const savedTactics: DeepTacticRecord[] = decodedPayload?.tactics || [];

  const blueprint = useMemo<LastMatchTacticBlueprint | null>(() => {
    void overrideNonce;
    void dictionaryVersion;
    void isDemoMode;
    void sessionResetNonce;
    const overrides = loadTacticRoleOverrides(sessionStorage);
    const dictionary = loadFm27BinaryDictionary(sessionStorage);
    if (decodedPayload && savedTactics.length > 0) {
      return buildLastMatchTacticBlueprint(
        decodedPayload,
        players,
        selectedTacticIdx,
        overrides,
        dictionary,
      );
    }
    return defaultBlueprint;
  }, [
    decodedPayload,
    savedTactics.length,
    players,
    selectedTacticIdx,
    defaultBlueprint,
    overrideNonce,
    dictionaryVersion,
    isDemoMode,
    sessionResetNonce,
    sessionStorage,
  ]);

  if (!blueprint) {
    return null;
  }

  const chosenRawTactic = savedTactics[selectedTacticIdx] || savedTactics[0] || null;
  const tacticKey = buildTacticOverrideKey(
    blueprint.tacticName,
    chosenRawTactic?.index ?? selectedTacticIdx,
  );

  const confirmedSlotsCount = blueprint.starters.filter(
    (s) => s.ipRoleSource === 'confirmed' || s.oopRoleSource === 'confirmed',
  ).length;

  const activeStarter: TacticSlotAssignment | null =
    selectedSlotIdx !== null && blueprint.starters[selectedSlotIdx]
      ? blueprint.starters[selectedSlotIdx]
      : null;

  const ti = blueprint.teamInstructions;
  const totalTeamInstr =
    ti.inPossession.length + ti.inTransition.length + ti.outOfPossession.length;

  const synergySummary = evaluateTacticalSynergy({
    slots: normalizeBlueprintStartersToSynergySlots(blueprint.starters),
    mentality: blueprint.mentality,
    teamInstructions: ti,
    shape: blueprint.inPossessionFormation,
  });

  const effTone =
    blueprint.tacticalEffectivenessScore >= 75
      ? 'text-emerald-400'
      : blueprint.tacticalEffectivenessScore >= 55
        ? 'text-amber-300'
        : 'text-rose-400';

  const formattedMatchDate = formatDisplayDate(blueprint.matchDate);
  const matchDatePrefix = formattedMatchDate === '--' ? '' : `${formattedMatchDate} `;
  const lastMatchLabel = blueprint.opponent
    ? `${matchDatePrefix}vs ${blueprint.opponent}${blueprint.score ? ` (${blueprint.result || ''} ${blueprint.score})` : ''}`.trim()
    : null;

  const handleConfirmRole = (slot: TacticSlotAssignment, phase: 'ip' | 'oop', roleName: string) => {
    if (!roleName) return;
    saveTacticRoleOverride(
      {
        tacticKey,
        slotIndex: slot.slotIndex,
        phase,
        roleName,
        positionCode:
          phase === 'ip' ? slot.position : slot.outOfPossessionPosition || slot.position,
        binaryFingerprint: phase === 'ip' ? slot.ipBinaryFingerprint : slot.oopBinaryFingerprint,
        roleBits: phase === 'ip' ? slot.ipRoleBits : slot.oopRoleBits,
        trailBits: phase === 'ip' ? slot.ipTrailBits : slot.oopTrailBits,
        roleCoreSignature: phase === 'ip' ? slot.ipRoleCoreSignature : slot.oopRoleCoreSignature,
      },
      sessionStorage,
    );
    setOverrideNonce((n) => n + 1);
    captureEvent('tactics_blueprint_action', {
      action: 'role_confirmed',
      phase,
    });
  };

  const handleResetOverrides = () => {
    const activeStorage = sessionStorage;
    const previousOverrides = loadTacticRoleOverrides(activeStorage);
    const prefix = `${tacticKey}::`;
    const previousTacticSlotCount = Object.keys(previousOverrides.bySlot).filter((k) =>
      k.startsWith(prefix),
    ).length;
    clearTacticRoleOverrides(tacticKey, activeStorage);
    setOverrideNonce((n) => n + 1);
    if (previousTacticSlotCount === 0) return;

    captureEvent('tactics_blueprint_overrides_reset', {
      cleared_count: previousTacticSlotCount,
    });

    const targetTacticKey = tacticKey;
    const roleLabel = previousTacticSlotCount === 1 ? 'role lock' : 'role locks';
    let undone = false;
    feedback.undo(
      `Reset ${previousTacticSlotCount} confirmed ${roleLabel} for "${blueprint.tacticName}"`,
      () => {
        if (undone) return;
        undone = true;
        const writeResult = restoreTacticRoleOverrides(
          previousOverrides,
          targetTacticKey,
          activeStorage,
        );
        if (!writeResult.ok) {
          emitStorageQuotaWarning({
            storeKey: TACTIC_ROLE_OVERRIDES_STORAGE_KEY,
            featureLabel: 'Confirmed role locks',
            quotaExceeded: writeResult.quotaExceeded,
          });
        }
        setOverrideNonce((n) => n + 1);
      },
    );
  };

  const handleAuditTactic = () => {
    if (!onAskAnalyst) return;
    captureEvent('tactics_blueprint_action', { action: 'audit_requested' });
    onAskAnalyst(
      `Audit my exact last-game / active FM27 tactic "${blueprint.tacticName}" (IP ${blueprint.inPossessionFormation} / OOP ${blueprint.outOfPossessionFormation}, ${blueprint.mentality} mentality, ${blueprint.styleName}). Check every starter's IP & OOP role, decoded In-Possession / Transition / Out-of-Possession instructions, and ${VERIFIED_FM27_PATCH_LABEL} risks (especially Holding Full-Back pressing, wide OOP Tracking Winger cover, and counter transitions). Give me the top 3 concrete tactical improvements.`,
    );
  };

  return (
    <section
      aria-label="Last Game and Active FM27 Save Tactic Blueprint"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4"
    >
      {/* Header + Slot Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Shield className="h-4 w-4 text-emerald-400 shrink-0" />
            <SectionHeading level={2} scale="section" className="text-white">
              Last Match &amp; Active Save Tactic: {blueprint.tacticName}
            </SectionHeading>
            <span className={`font-mono text-xs font-bold tabular-nums ${effTone}`}>
              {blueprint.tacticalEffectivenessScore}/100 Effectiveness
            </span>
          </div>
          <p className="text-xs text-slate-400">
            IP <span className="font-mono text-emerald-300">{blueprint.inPossessionFormation}</span>
            {' · '}OOP{' '}
            <span className="font-mono text-sky-300">{blueprint.outOfPossessionFormation}</span>
            {' · '}
            <span className="text-slate-200">{blueprint.mentality}</span>
            {' · '}
            <span className="text-slate-300">{blueprint.styleName}</span>
            {lastMatchLabel && <span className="text-slate-400"> · Last: {lastMatchLabel}</span>}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedTactics.length > 1 && (
            <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900/95 p-0.5 type-meta">
              {savedTactics.slice(0, 3).map((tac, idx) => (
                <ToggleButton
                  key={`${tac.name}-${idx}`}
                  pressed={selectedTacticIdx === idx}
                  onClick={() => {
                    setSelectedTacticIdx(idx);
                    setSelectedSlotIdx(null);
                  }}
                  className={`min-h-[44px] desktop-shell:min-h-[34px] px-3 rounded-md font-semibold transition-colors ${
                    selectedTacticIdx === idx
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Slot {idx + 1}
                </ToggleButton>
              ))}
            </div>
          )}

          {confirmedSlotsCount > 0 && (
            <button
              type="button"
              onClick={handleResetOverrides}
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/95 px-3 type-meta font-medium text-slate-300 hover:text-white transition-colors"
              title="Reset confirmed IP & OOP role locks for this tactic"
            >
              <RotateCcw className="h-3 w-3" /> Reset ({confirmedSlotsCount})
            </button>
          )}

          {onAskAnalyst && (
            <button
              type="button"
              onClick={handleAuditTactic}
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 type-meta font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
            >
              <MessageSquare className="h-3.5 w-3.5" /> Audit Tactic in Analyst
            </button>
          )}
        </div>
      </div>

      {/* 3-Lane Team Instructions Matrix (In Possession / In Transition / Out of Possession) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 type-meta">
          <span className="inline-flex items-center gap-1.5 type-label text-slate-400">
            <Sliders className="h-3.5 w-3.5 text-sky-400" />
            Decoded Team Instructions (
            {totalTeamInstr > 0 ? `${totalTeamInstr} active` : 'Standard defaults'})
          </span>
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900/95 p-0.5">
            <ToggleButton
              pressed={phaseView === 'ip'}
              onClick={() => handlePhaseViewChange('ip')}
              className={`min-h-[44px] desktop-shell:min-h-[30px] px-3 rounded-md type-meta font-semibold transition-colors ${
                phaseView === 'ip'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              IP Roles ({blueprint.inPossessionFormation})
            </ToggleButton>
            <ToggleButton
              pressed={phaseView === 'oop'}
              onClick={() => handlePhaseViewChange('oop')}
              className={`min-h-[44px] desktop-shell:min-h-[30px] px-3 rounded-md type-meta font-semibold transition-colors ${
                phaseView === 'oop'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              OOP Roles ({blueprint.outOfPossessionFormation})
            </ToggleButton>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {/* In Possession */}
          <div className="rounded-lg border surface-recessed p-3 space-y-1.5">
            <div className="type-label text-emerald-400">
              In Possession ({ti.inPossession.length})
            </div>
            {ti.inPossession.length > 0 ? (
              <ul className="space-y-1">
                {ti.inPossession.map((label, idx) => (
                  <li key={`${label}-${idx}`} className="type-meta text-slate-200">
                    {label}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="type-body text-slate-500">Balanced / Standard in-possession defaults</p>
            )}
          </div>

          {/* In Transition */}
          <div className="rounded-lg border surface-recessed p-3 space-y-1.5">
            <div className="type-label text-amber-300">
              In Transition ({ti.inTransition.length})
            </div>
            {ti.inTransition.length > 0 ? (
              <ul className="space-y-1">
                {ti.inTransition.map((label, idx) => (
                  <li key={`${label}-${idx}`} className="type-meta text-slate-200">
                    {label}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="type-body text-slate-500">
                Standard transition &amp; distribution defaults
              </p>
            )}
          </div>

          {/* Out of Possession */}
          <div className="rounded-lg border surface-recessed p-3 space-y-1.5">
            <div className="type-label text-sky-400">
              Out of Possession ({ti.outOfPossession.length})
            </div>
            {ti.outOfPossession.length > 0 ? (
              <ul className="space-y-1">
                {ti.outOfPossession.map((label, idx) => (
                  <li key={`${label}-${idx}`} className="type-meta text-slate-200">
                    {label}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="type-body text-slate-500">Standard mid-block pressing defaults</p>
            )}
          </div>
        </div>

        {/* Pre-Match Diagnostics Summary Strip */}
        <div className="surface-recessed rounded-lg p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
              {synergySummary.alerts.length === 0 ? (
                <CheckCircle2
                  className="h-3.5 w-3.5 text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-300 shrink-0" aria-hidden="true" />
              )}
              Pre-Match Diagnostics:{' '}
              <span
                className={
                  synergySummary.alerts.length === 0
                    ? 'text-emerald-300'
                    : synergySummary.summary.contradictionCount > 0
                      ? 'text-rose-300'
                      : 'text-amber-300'
                }
              >
                {synergySummary.summary.verdict}
              </span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5 type-meta font-mono">
              {synergySummary.channels.map((ch) => {
                const worst =
                  ch.penetration === 'Risk' || ch.solidity === 'Risk' || ch.support === 'Risk'
                    ? 'Risk'
                    : ch.penetration === 'Watch' ||
                        ch.solidity === 'Watch' ||
                        ch.support === 'Watch'
                      ? 'Watch'
                      : 'Healthy';
                const badgeCls =
                  worst === 'Healthy'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : worst === 'Watch'
                      ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-300';
                return (
                  <span key={ch.channel} className={`px-2 py-0.5 rounded-md border ${badgeCls}`}>
                    {ch.channel}: {worst}
                  </span>
                );
              })}
            </div>
          </div>
          {synergySummary.alerts.length > 0 ? (
            <ul className="space-y-1 text-xs">
              {synergySummary.alerts.slice(0, 3).map((alert) => (
                <li key={alert.id} className="flex flex-wrap items-baseline gap-1.5 text-slate-300">
                  <span
                    className={`font-semibold ${
                      alert.kind === 'contradiction' ? 'text-rose-300' : 'text-amber-300'
                    }`}
                  >
                    [{alert.scope}] {alert.title}:
                  </span>
                  <span className="type-meta text-slate-400">{alert.recommendation}</span>
                </li>
              ))}
              {synergySummary.alerts.length > 3 && (
                <li className="type-meta text-slate-400">
                  +{synergySummary.alerts.length - 3} more diagnostic alert
                  {synergySummary.alerts.length - 3 === 1 ? '' : 's'} — open Pitch XI to inspect and
                  tune preset instructions.
                </li>
              )}
            </ul>
          ) : (
            <p className="type-meta text-slate-400">
              No instruction contradictions or flank partnership clashes detected in this save
              tactic.
            </p>
          )}
        </div>
      </div>

      {/* Interactive Starting XI Role + Instruction Roster */}
      {blueprint.starters.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
            <span className="type-label">
              Starting XI Used ({blueprint.starters.length} slots) — Tap any player to inspect or
              confirm IP/OOP roles
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {blueprint.starters.map((slot, idx) => {
              const isSelected = selectedSlotIdx === idx;
              const ipList = filterMeaningfulInstructions(slot.inPossessionInstructions);
              const oopList = filterMeaningfulInstructions(slot.outOfPossessionInstructions);
              const decodedPiCount = ipList.length + oopList.length;
              const ipFlagCount = slot.settingCountIp ?? ipList.length;
              const oopFlagCount = slot.settingCountOop ?? oopList.length;
              const oopPos = slot.outOfPossessionPosition || slot.position;
              const shiftsShape = Boolean(oopPos && oopPos !== slot.position);
              const ipRoleLabel = slot.inPossessionRole || slot.ipRole || 'Standard';
              const oopRoleLabel = slot.outOfPossessionRole || slot.oopRole || ipRoleLabel;
              const isConfirmed =
                slot.ipRoleSource === 'save_decoded' ||
                slot.oopRoleSource === 'save_decoded' ||
                slot.ipRoleSource === 'dictionary_decoded' ||
                slot.oopRoleSource === 'dictionary_decoded' ||
                slot.ipRoleSource === 'confirmed' ||
                slot.oopRoleSource === 'confirmed' ||
                slot.ipRoleSource === 'fingerprint_matched' ||
                slot.oopRoleSource === 'fingerprint_matched';

              return (
                <ToggleButton
                  key={`${slot.position}-${slot.playerUid ?? idx}`}
                  pressed={isSelected}
                  onClick={() => setSelectedSlotIdx((curr) => (curr === idx ? null : idx))}
                  className={`text-left rounded-lg border p-3 transition-colors space-y-1 ${
                    isSelected
                      ? 'border-emerald-500/60 bg-emerald-500/10'
                      : 'surface-recessed hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono type-meta font-bold text-emerald-300 shrink-0">
                        {phaseView === 'ip' ? slot.position : oopPos}
                      </span>
                      {shiftsShape && (
                        <span className="inline-flex items-center gap-0.5 font-mono type-meta text-slate-500">
                          <ArrowRight className="h-2.5 w-2.5" />
                          {phaseView === 'ip' ? oopPos : slot.position}
                        </span>
                      )}
                      <span className="font-semibold text-white truncate">
                        {slot.playerName || 'Vacant Slot'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isConfirmed && (
                        <StatusBadge
                          tone="positive"
                          size="xs"
                          icon={<CheckCircle2 className="h-3 w-3" />}
                          title="Confirmed IP/OOP role"
                          className="shrink-0"
                        >
                          Confirmed
                          <span className="sr-only"> IP/OOP tactical role</span>
                        </StatusBadge>
                      )}
                      {slot.lastMatchRating != null && (
                        <span className="font-mono type-meta font-semibold text-amber-300 tabular-nums">
                          {slot.lastMatchRating.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="type-meta text-slate-300 truncate">
                    {phaseView === 'ip' ? (
                      <>
                        <span className="text-emerald-300 font-medium">{ipRoleLabel}</span>
                        <span className="text-slate-500"> / OOP: {oopRoleLabel}</span>
                      </>
                    ) : (
                      <>
                        <span className="text-sky-300 font-medium">{oopRoleLabel}</span>
                        <span className="text-slate-500"> / IP: {ipRoleLabel}</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center justify-between type-meta font-mono text-slate-500">
                    <span>
                      {decodedPiCount > 0
                        ? showDiagnostics
                          ? `${decodedPiCount} decoded PI${decodedPiCount === 1 ? '' : 's'}`
                          : `${decodedPiCount} custom instruction${decodedPiCount === 1 ? '' : 's'}`
                        : ipFlagCount > 0 || oopFlagCount > 0
                          ? `${ipFlagCount} IP · ${oopFlagCount} OOP flags`
                          : showDiagnostics
                            ? 'Standard role PIs'
                            : 'Standard instructions'}
                    </span>
                    {slot.lastMatchMinutes != null && <span>{slot.lastMatchMinutes}m played</span>}
                  </div>
                </ToggleButton>
              );
            })}
          </div>

          {/* Selected Starter Dual-Phase IP & OOP Role Working-Out + Confirmation Drawer */}
          {activeStarter &&
            (() => {
              const ipRole = activeStarter.inPossessionRole || activeStarter.ipRole || 'Standard';
              const oopRole = activeStarter.outOfPossessionRole || activeStarter.oopRole || ipRole;
              const ipPos = activeStarter.position;
              const oopPos = activeStarter.outOfPossessionPosition || activeStarter.position;
              const ipDecoded = filterMeaningfulInstructions(
                activeStarter.inPossessionInstructions,
              );
              const oopDecoded = filterMeaningfulInstructions(
                activeStarter.outOfPossessionInstructions,
              );
              const ipBrief = describeFm27RoleBrief(ipRole, 'ip');
              const oopBrief = describeFm27RoleBrief(oopRole, 'oop');
              const ipTendencies = getFm27RoleTendencies(ipRole);
              const oopTendencies = getFm27RoleTendencies(oopRole);
              const ipFlagCount = activeStarter.settingCountIp ?? ipDecoded.length;
              const oopFlagCount = activeStarter.settingCountOop ?? oopDecoded.length;
              const ipBadge = formatRoleSourceBadge(
                activeStarter.ipRoleSource,
                activeStarter.ipRoleConfidence,
                showDiagnostics,
              );
              const oopBadge = formatRoleSourceBadge(
                activeStarter.oopRoleSource,
                activeStarter.oopRoleConfidence,
                showDiagnostics,
              );
              const validIpRoles = getValidFm27RolesForSlot(ipPos, 'ip').map((r) => r.name);
              const validOopRoles = getValidFm27RolesForSlot(oopPos, 'oop').map((r) => r.name);

              return (
                <div className="rounded-lg border border-emerald-500/35 surface-recessed p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-white">
                      {activeStarter.playerName || 'Selected Slot'}{' '}
                      <span className="font-mono text-emerald-300 ml-1">
                        IP {ipPos} ({ipRole}) → OOP {oopPos} ({oopRole})
                      </span>
                    </div>
                    {activeStarter.lastMatchRating != null && (
                      <span className="font-mono text-amber-300 tabular-nums">
                        Last Match: {activeStarter.lastMatchRating.toFixed(2)} rt
                        {activeStarter.lastMatchMinutes != null
                          ? ` · ${activeStarter.lastMatchMinutes}m`
                          : ''}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 type-meta">
                    {/* IN POSSESSION CARD */}
                    <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="type-label text-emerald-400">In Possession · {ipPos}</div>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 font-mono type-meta font-semibold ${ipBadge.className}`}
                        >
                          {ipBadge.label}
                        </span>
                      </div>

                      <div className="text-sm font-semibold text-white">{ipRole}</div>
                      {activeStarter.ipRoleReasoning && (
                        <p className="type-body text-slate-400 leading-snug">
                          {activeStarter.ipRoleReasoning}
                        </p>
                      )}
                      {ipBrief && <p className="text-slate-200 leading-relaxed">{ipBrief}</p>}

                      {ipTendencies.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {ipTendencies.map((t) => (
                            <span
                              key={t}
                              className="rounded-md border border-emerald-500/20 surface-recessed px-1.5 py-0.5 type-meta text-emerald-200"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Quick-Pick Worked-Out Candidates + Full Position Role Selector */}
                      <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                        <div className="flex items-center justify-between text-slate-400">
                          <span className="type-label">Confirm / Change IP Role ({ipPos})</span>
                          {showDiagnostics && activeStarter.ipBinaryFingerprint && (
                            <span className="font-mono type-meta text-slate-500">
                              FP {activeStarter.ipBinaryFingerprint}
                            </span>
                          )}
                        </div>
                        {activeStarter.ipRoleCandidates &&
                          activeStarter.ipRoleCandidates.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {activeStarter.ipRoleCandidates.map((cand) => {
                                const active = cand.name === ipRole;
                                return (
                                  <ToggleButton
                                    key={cand.name}
                                    pressed={active}
                                    onClick={() =>
                                      handleConfirmRole(activeStarter, 'ip', cand.name)
                                    }
                                    className={`inline-flex items-center min-h-[44px] desktop-shell:min-h-0 rounded-md border px-2 py-1 type-meta font-medium transition-colors ${
                                      active
                                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                                        : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-emerald-500/50 hover:text-white'
                                    }`}
                                  >
                                    {cand.name}{' '}
                                    <span className="font-mono opacity-75">{cand.fitPct}%</span>
                                  </ToggleButton>
                                );
                              })}
                            </div>
                          )}
                        {validIpRoles.length > 0 && (
                          <select
                            aria-label={`Select In-Possession role for ${activeStarter.playerName || ipPos}`}
                            value={validIpRoles.includes(ipRole) ? ipRole : ''}
                            onChange={(e) => handleConfirmRole(activeStarter, 'ip', e.target.value)}
                            className="w-full min-h-[44px] desktop-shell:min-h-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 type-meta text-slate-200 focus-visible:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
                          >
                            {!validIpRoles.includes(ipRole) && (
                              <option value="">{ipRole} (select FM27 role...)</option>
                            )}
                            {validIpRoles.map((rName) => (
                              <option key={rName} value={rName}>
                                {rName}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      {ipDecoded.length > 0 ? (
                        <div className="pt-1.5 border-t border-slate-800/80 text-emerald-200 leading-relaxed">
                          <span className="type-label text-slate-400 mr-1.5">Save PIs:</span>
                          {ipDecoded.join(' · ')}
                        </div>
                      ) : (
                        <div className="pt-1.5 border-t border-slate-800/80 type-meta text-slate-500 leading-relaxed">
                          {ipFlagCount > 0
                            ? `${ipFlagCount} custom in-possession instruction${ipFlagCount === 1 ? '' : 's'} detected in save (confirming a role calibrates matching slots automatically).`
                            : 'Standard in-possession role defaults active.'}
                        </div>
                      )}
                    </div>

                    {/* OUT OF POSSESSION CARD */}
                    <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="type-label text-sky-400">Out of Possession · {oopPos}</div>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 font-mono type-meta font-semibold ${oopBadge.className}`}
                        >
                          {oopBadge.label}
                        </span>
                      </div>

                      <div className="text-sm font-semibold text-white">{oopRole}</div>
                      {activeStarter.oopRoleReasoning && (
                        <p className="type-body text-slate-400 leading-snug">
                          {activeStarter.oopRoleReasoning}
                        </p>
                      )}
                      {oopBrief && <p className="text-slate-200 leading-relaxed">{oopBrief}</p>}

                      {oopTendencies.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {oopTendencies.map((t) => (
                            <span
                              key={t}
                              className="rounded-md border border-sky-500/20 surface-recessed px-1.5 py-0.5 type-meta text-sky-200"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Quick-Pick Worked-Out Candidates + Full Position Role Selector */}
                      <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                        <div className="flex items-center justify-between text-slate-400">
                          <span className="type-label">Confirm / Change OOP Role ({oopPos})</span>
                          {showDiagnostics && activeStarter.oopBinaryFingerprint && (
                            <span className="font-mono type-meta text-slate-500">
                              FP {activeStarter.oopBinaryFingerprint}
                            </span>
                          )}
                        </div>
                        {activeStarter.oopRoleCandidates &&
                          activeStarter.oopRoleCandidates.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {activeStarter.oopRoleCandidates.map((cand) => {
                                const active = cand.name === oopRole;
                                return (
                                  <ToggleButton
                                    key={cand.name}
                                    pressed={active}
                                    onClick={() =>
                                      handleConfirmRole(activeStarter, 'oop', cand.name)
                                    }
                                    className={`inline-flex items-center min-h-[44px] desktop-shell:min-h-0 rounded-md border px-2 py-1 type-meta font-medium transition-colors ${
                                      active
                                        ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                                        : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-sky-500/50 hover:text-white'
                                    }`}
                                  >
                                    {cand.name}{' '}
                                    <span className="font-mono opacity-75">{cand.fitPct}%</span>
                                  </ToggleButton>
                                );
                              })}
                            </div>
                          )}
                        {validOopRoles.length > 0 && (
                          <select
                            aria-label={`Select Out-of-Possession role for ${activeStarter.playerName || oopPos}`}
                            value={validOopRoles.includes(oopRole) ? oopRole : ''}
                            onChange={(e) =>
                              handleConfirmRole(activeStarter, 'oop', e.target.value)
                            }
                            className="w-full min-h-[44px] desktop-shell:min-h-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 type-meta text-slate-200 focus-visible:border-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
                          >
                            {!validOopRoles.includes(oopRole) && (
                              <option value="">{oopRole} (select FM27 role...)</option>
                            )}
                            {validOopRoles.map((rName) => (
                              <option key={rName} value={rName}>
                                {rName}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      {oopDecoded.length > 0 ? (
                        <div className="pt-1.5 border-t border-slate-800/80 text-sky-200 leading-relaxed">
                          <span className="type-label text-slate-400 mr-1.5">Save PIs:</span>
                          {oopDecoded.join(' · ')}
                        </div>
                      ) : (
                        <div className="pt-1.5 border-t border-slate-800/80 type-meta text-slate-500 leading-relaxed">
                          {oopFlagCount > 0
                            ? `${oopFlagCount} custom out-of-possession instruction${oopFlagCount === 1 ? '' : 's'} detected in save (confirming a role calibrates matching slots automatically).`
                            : 'Standard out-of-possession role defaults active.'}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
        </div>
      )}

      {/* Matchday Substitutes + FM27 Tactical Effectiveness Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs pt-1 border-t border-slate-800">
        {blueprint.substitutes.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 type-label text-slate-400">
              <Users className="h-3.5 w-3.5 text-slate-400" /> Matchday Bench / Substitutes (
              {blueprint.substitutes.length})
            </div>
            <div
              id={substitutesPanelId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 type-meta text-slate-300"
            >
              {(showAllSubstitutes
                ? blueprint.substitutes
                : blueprint.substitutes.slice(0, SUBSTITUTES_PREVIEW_LIMIT)
              ).map((sub) => {
                const subNameNorm = sub.playerName.trim().toLowerCase();
                const matchedPlayer = onSelectPlayer
                  ? players.find(
                      (p) =>
                        (sub.playerUid != null && p.uid === sub.playerUid) ||
                        p.name.trim().toLowerCase() === subNameNorm,
                    )
                  : undefined;

                return (
                  <span
                    key={`${sub.playerUid ?? sub.playerName}`}
                    className="font-mono inline-flex items-center"
                  >
                    {matchedPlayer && onSelectPlayer ? (
                      <button
                        type="button"
                        onClick={() => onSelectPlayer(matchedPlayer)}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left text-white font-sans font-medium hover:text-emerald-300 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                      >
                        {sub.playerName}
                      </button>
                    ) : (
                      <span className="text-white font-sans font-medium">{sub.playerName}</span>
                    )}{' '}
                    <span className="text-slate-500 ml-1">({sub.position || 'Sub'})</span>
                    {sub.lastMatchRating != null && (
                      <span className="text-amber-300 ml-1 tabular-nums">
                        {sub.lastMatchRating.toFixed(2)}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
            {blueprint.substitutes.length > SUBSTITUTES_PREVIEW_LIMIT && (
              <DisclosureButton
                expanded={showAllSubstitutes}
                controlsId={substitutesPanelId}
                onClick={() => setShowAllSubstitutes((prev) => !prev)}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                {showAllSubstitutes ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {showAllSubstitutes
                    ? 'Show fewer substitutes'
                    : `Show all substitutes (${blueprint.substitutes.length})`}
                </span>
              </DisclosureButton>
            )}
          </div>
        )}

        {blueprint.tacticalEffectivenessNotes.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 type-label text-emerald-400">
              <Sparkles className="h-3.5 w-3.5" /> FM27 {VERIFIED_FM27_PATCH_LABEL} Engine Audit
            </div>
            <ul className="space-y-1 type-meta text-slate-300">
              {blueprint.tacticalEffectivenessNotes.map((note, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
};

export const LastMatchTacticBlueprintCard = React.memo(LastMatchTacticBlueprintCardInner);
