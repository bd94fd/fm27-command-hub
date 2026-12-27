/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R766: Shared-Budget Multi-Position Window Transfer Plan panel.
 * Renders prioritized squad-gap slots with inline alternative swapping,
 * a sticky Shared Window Budget rail with suggested-exit toggling, and
 * one-click export to `TransferPlanSandbox` via `savePlanMoves`.
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Plus,
  Zap,
} from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { PostDealBudgetLedger } from '../../utils/postDealBudgetLedger';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { PositionBucketCode } from '../../utils/transferAudit';
import type { PlayerAdviceItem, SquadAudit } from './recruitmentTypes';
import {
  buildPlanMovesFromWindowPlan,
  buildWindowTransferPlan,
  countFlaggedPositionalGaps,
  resolveBaseSpendingRoom,
  resolveBudgetStatus,
  type WindowPlanBudgetStatus,
  type WindowPlanDealRoute,
} from '../../utils/windowTransferPlanner';
import { subscribeCrossTabStore } from '../../services/crossTabSync';
import {
  loadPlanMoves,
  makePlanMoveId,
  PLAN_MAX_MOVES,
  savePlanMoves,
  subscribeTransferPlanUpdates,
} from '../../services/transferPlan';
import { isMemoryStorage } from '../../utils/browserStorage';
import { emitFeedback, feedback, formatStorageWriteWarning } from '../../utils/feedbackBus';
import {
  captureEvent,
  type WindowPlanExitToggleActionValue,
  type WindowPlanExitToggleScopeValue,
} from '../../utils/telemetry';
import {
  formatCompactCurrency,
  formatCompactMoney,
  formatCompactWeeklyWageOrZero,
  formatSignedCompactWeeklyWage,
  MISSING_VALUE,
  type CurrencySymbol,
} from '../../utils/formatting';
import { formatAge } from '../../utils/displayValue';
import { useCurrency } from '../../context/CurrencyContext';
import { useWorkspaceSession } from '../../context/WorkspaceSessionContext';
import { useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import type { SemanticTone } from '../../design/statusTokens';
import { DisclosureButton } from '../DisclosureButton';
import { ToggleButton } from '../ToggleButton';
import { ArmedConfirmButton } from '../ui/ArmedConfirmButton';
import { FilterResultsStatus } from '../ui/FilterResultsStatus';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';

export interface WindowTransferPlannerPanelProps {
  audit: SquadAudit;
  shortlistByBucketCode: Readonly<Record<string, readonly ShortlistTargetAdvice[]>>;
  moveOnItems: readonly PlayerAdviceItem[];
  postDealBudgetLedger?: PostDealBudgetLedger | null;
  defaultExpanded?: boolean;
  isExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  shortlistAuditReady?: boolean;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onOpenFinances?: () => void;
}

function getDealRouteTone(route: WindowPlanDealRoute): SemanticTone {
  switch (route) {
    case 'free_agent':
    case 'pre_contract':
      return 'positive';
    case 'loan_option':
      return 'info';
    case 'cash_fee':
      return 'warning';
    case 'not_for_sale':
      return 'critical';
  }
}

function getBudgetStatusTone(status: WindowPlanBudgetStatus): SemanticTone {
  switch (status) {
    case 'on_track':
      return 'positive';
    case 'tight':
      return 'warning';
    case 'over_budget':
      return 'critical';
  }
}

function computeUsagePercent(used: number, total: number | null): number {
  if (total === null) {
    return used > 0 ? 100 : 0;
  }
  if (total < 0) {
    return 100;
  }
  if (total === 0) {
    return used > 0 ? 100 : 0;
  }
  return Math.max(0, Math.min(100, Math.round((used / total) * 1000) / 10));
}

function formatRemainingCash(value: number | null, currencySymbol: CurrencySymbol): string {
  if (value === null || !Number.isFinite(value)) return MISSING_VALUE;
  return value < 0
    ? `${formatCompactCurrency(Math.abs(value), currencySymbol)} over`
    : `${formatCompactCurrency(value, currencySymbol)} left`;
}

function formatRemainingWage(value: number | null, currencySymbol: CurrencySymbol): string {
  if (value === null || !Number.isFinite(value)) return MISSING_VALUE;
  return value < 0
    ? `${formatCompactWeeklyWageOrZero(Math.abs(value), currencySymbol)} over`
    : `${formatCompactWeeklyWageOrZero(value, currencySymbol)} left`;
}

export const WindowTransferPlannerPanel: React.FC<WindowTransferPlannerPanelProps> = ({
  audit,
  shortlistByBucketCode,
  moveOnItems,
  postDealBudgetLedger = null,
  defaultExpanded = false,
  isExpanded: controlledExpanded,
  onExpandedChange,
  shortlistAuditReady = true,
  onOpenShortlistTarget,
  onSelectPlayer,
  onOpenFinances,
}) => {
  const { currencySymbol } = useCurrency();
  const { clubKey, storage, isDemoMode, sessionResetNonce } = useWorkspaceSession();
  const baseId = useId();

  const clubKeyRef = useRef(clubKey);
  const storageRef = useRef(storage);
  const sessionKey = `${clubKey}::${isDemoMode}::${sessionResetNonce}`;
  const lastSessionKeyRef = useRef<string>(sessionKey);
  const plannerToggleRef = useRef<HTMLButtonElement | null>(null);
  const pendingTelemetryRef = useRef<
    | { kind: 'auto_build'; hadOverrides: boolean }
    | { kind: 'alternative_picked'; bucketCode: PositionBucketCode }
    | {
        kind: 'exits_toggled';
        action: WindowPlanExitToggleActionValue;
        scope: WindowPlanExitToggleScopeValue;
      }
    | null
  >(null);
  const [telemetryNonce, setTelemetryNonce] = useState(0);
  const { registerTarget, requestFocus } = useInlineFocusHandoff({
    fallbackRef: plannerToggleRef,
  });
  useEffect(() => {
    clubKeyRef.current = clubKey;
    storageRef.current = storage;
  }, [clubKey, storage]);

  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
  const isPlannerExpanded = controlledExpanded ?? uncontrolledExpanded;
  const setIsPlannerExpanded = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(isPlannerExpanded) : next;
    if (controlledExpanded === undefined) {
      setUncontrolledExpanded(resolved);
    }
    onExpandedChange?.(resolved);
  };
  const [overrides, setOverrides] = useState<Partial<Record<PositionBucketCode, string | null>>>(
    {},
  );
  const [expandedSlot, setExpandedSlot] = useState<PositionBucketCode | null>(null);
  const [includedExitIds, setIncludedExitIds] = useState<ReadonlySet<string>>(() => new Set());
  const [savedMoveCount, setSavedMoveCount] = useState<number>(
    () => loadPlanMoves(clubKey, storage).length,
  );
  const [exportStatus, setExportStatus] = useState<{
    tone: 'positive' | 'warning';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (lastSessionKeyRef.current === sessionKey) return;
    lastSessionKeyRef.current = sessionKey;
    setOverrides({});
    setExpandedSlot(null);
    setIncludedExitIds(new Set());
    setExportStatus(null);
    pendingTelemetryRef.current = null;
  }, [sessionKey]);

  useEffect(() => {
    setSavedMoveCount(loadPlanMoves(clubKey, storage).length);
    return subscribeTransferPlanUpdates(() => {
      setSavedMoveCount(loadPlanMoves(clubKey, storage).length);
    }, storage);
  }, [clubKey, storage, sessionResetNonce]);

  useEffect(() => {
    if (isDemoMode || isMemoryStorage(storage)) return;
    return subscribeCrossTabStore('transferPlan', () => {
      setSavedMoveCount(loadPlanMoves(clubKey, storage).length);
      setExportStatus(null);
    });
  }, [isDemoMode, clubKey, storage]);

  const plan = useMemo(
    () =>
      isPlannerExpanded
        ? buildWindowTransferPlan({
            audit,
            shortlistByBucketCode,
            moveOnItems,
            postDealBudgetLedger,
            overrides,
            includedExitIds,
            currencySymbol,
          })
        : null,
    [
      isPlannerExpanded,
      audit,
      shortlistByBucketCode,
      moveOnItems,
      postDealBudgetLedger,
      overrides,
      includedExitIds,
      currencySymbol,
    ],
  );

  const collapsedRoom = useMemo(
    () =>
      isPlannerExpanded ? null : resolveBaseSpendingRoom(audit, postDealBudgetLedger).baseRoom,
    [isPlannerExpanded, audit, postDealBudgetLedger],
  );

  const collapsedGapCount = useMemo(
    () => (isPlannerExpanded ? 0 : countFlaggedPositionalGaps(audit.positionalNeeds ?? [])),
    [isPlannerExpanded, audit.positionalNeeds],
  );

  const allExitsIncluded = Boolean(
    plan && plan.suggestedExits.length > 0 && plan.includedExitCount === plan.suggestedExits.length,
  );
  const confirmResetKey = sessionKey;

  useEffect(() => {
    const pending = pendingTelemetryRef.current;
    if (!pending || !plan) return;
    if (pending.kind === 'auto_build' && !shortlistAuditReady) return;
    pendingTelemetryRef.current = null;
    if (pending.kind === 'auto_build') {
      captureEvent('window_transfer_plan_auto_built', {
        filled_slot_count: plan.filledSlotCount,
        total_slot_count: plan.slots.length,
        budget_status: plan.budgetStatus,
        had_overrides: pending.hadOverrides,
      });
    } else if (pending.kind === 'alternative_picked') {
      captureEvent('window_transfer_plan_alternative_picked', {
        position_bucket: pending.bucketCode,
        budget_status: plan.budgetStatus,
      });
    } else {
      captureEvent('window_transfer_plan_exits_toggled', {
        enabled: plan.includedExitCount > 0,
        suggested_exit_count: plan.suggestedExits.length,
        included_exit_count: plan.includedExitCount,
        action: pending.action,
        scope: pending.scope,
        budget_status: plan.budgetStatus,
      });
    }
  }, [shortlistAuditReady, plan, telemetryNonce]);

  const handleAutoBuild = () => {
    const priorOverrides = { ...overrides };
    const overrideCount = Object.keys(priorOverrides).length;
    const hadOverrides = overrideCount > 0;
    if (hadOverrides) {
      requestFocus(['auto-build-run', 'auto-build-reset']);
    }
    setOverrides({});
    setExpandedSlot(null);
    setExportStatus(null);
    setIsPlannerExpanded(true);
    pendingTelemetryRef.current = { kind: 'auto_build', hadOverrides };
    setTelemetryNonce((n) => n + 1);
    if (hadOverrides) {
      let undone = false;
      const overrideWord = overrideCount === 1 ? 'override' : 'overrides';
      feedback.undo(`Reset ${overrideCount} manual slot ${overrideWord} to auto-build.`, () => {
        if (undone) return;
        undone = true;
        setOverrides(priorOverrides);
        setExportStatus(null);
      });
    }
  };

  const handlePickAlternative = (bucketCode: PositionBucketCode, candidateKey: string) => {
    const nextOverrides = { ...overrides, [bucketCode]: candidateKey };
    requestFocus(`slot-swap-${bucketCode}`);
    setOverrides(nextOverrides);
    setExpandedSlot(null);
    setExportStatus(null);
    pendingTelemetryRef.current = { kind: 'alternative_picked', bucketCode };
    setTelemetryNonce((n) => n + 1);
  };

  const applyIncludedExits = (
    nextIds: ReadonlySet<string>,
    action: WindowPlanExitToggleActionValue,
    scope: WindowPlanExitToggleScopeValue,
  ) => {
    setIncludedExitIds(nextIds);
    setExportStatus(null);
    pendingTelemetryRef.current = { kind: 'exits_toggled', action, scope };
    setTelemetryNonce((n) => n + 1);
  };

  const handleToggleExit = (playerId: string) => {
    const nextIds = new Set(includedExitIds);
    const action: WindowPlanExitToggleActionValue = nextIds.has(playerId) ? 'exclude' : 'include';
    if (action === 'exclude') {
      nextIds.delete(playerId);
    } else {
      nextIds.add(playerId);
    }
    applyIncludedExits(nextIds, action, 'single');
  };

  const handleToggleAllExits = () => {
    if (!plan) return;
    const action: WindowPlanExitToggleActionValue = allExitsIncluded ? 'exclude' : 'include';
    const nextIds =
      action === 'exclude'
        ? new Set<string>()
        : new Set(plan.suggestedExits.map((exit) => exit.playerId));
    applyIncludedExits(nextIds, action, 'all');
  };

  const handleExportToSandbox = () => {
    if (!plan) return;
    const moves = buildPlanMovesFromWindowPlan(plan, {
      maxMoves: PLAN_MAX_MOVES,
      makeId: () => makePlanMoveId(),
    });
    if (moves.length === 0) return;

    const targetClub = clubKey;
    const targetStorage = storage;
    const priorMoves = loadPlanMoves(targetClub, targetStorage).map((move) => ({ ...move }));

    const ok = savePlanMoves(moves, targetClub, targetStorage);
    if (!ok) {
      const warning = formatStorageWriteWarning('Transfer plan');
      setExportStatus({ tone: 'warning', message: warning });
      emitFeedback({ text: warning, tone: 'error' });
      return;
    }

    requestFocus(['export-sandbox-confirm', 'export-sandbox-btn']);
    setSavedMoveCount(moves.length);
    captureEvent('window_transfer_plan_exported', {
      move_count: moves.length,
      filled_slot_count: plan.filledSlotCount,
      included_exit_count: plan.includedExitCount,
      budget_status: plan.budgetStatus,
      is_demo_mode: isDemoMode,
    });

    const moveWord = moves.length === 1 ? 'move' : 'moves';
    const suffix = isDemoMode ? ' (Demo session)' : '';
    const message = `Sent ${moves.length} ${moveWord} to Finance Sandbox${suffix}.`;
    setExportStatus({ tone: 'positive', message });

    if (priorMoves.length > 0) {
      let undone = false;
      feedback.undo(message, () => {
        if (undone) return;
        undone = true;
        const restoredOk = savePlanMoves(priorMoves, targetClub, targetStorage);
        if (clubKeyRef.current === targetClub && storageRef.current === targetStorage) {
          if (restoredOk) {
            const priorWord = priorMoves.length === 1 ? 'move' : 'moves';
            setSavedMoveCount(priorMoves.length);
            setExportStatus({
              tone: 'positive',
              message: `Restored ${priorMoves.length} prior Finance Sandbox ${priorWord}.`,
            });
          } else {
            const warning = formatStorageWriteWarning('Transfer plan');
            setExportStatus({ tone: 'warning', message: warning });
            emitFeedback({ text: warning, tone: 'error' });
          }
        }
      });
    } else {
      emitFeedback({ text: message, tone: 'success' });
    }
  };

  const cashStarting = plan
    ? plan.effectiveStartingRoom.transferCash
    : (collapsedRoom?.transferCash ?? null);
  const cashRemaining = plan
    ? plan.remainingRoom.transferCash
    : (collapsedRoom?.transferCash ?? null);
  const cashUsedPct = computeUsagePercent(plan ? plan.totalTransferSpend : 0, cashStarting);
  const cashOver = cashRemaining !== null && cashRemaining < 0;

  const wageStarting = plan
    ? plan.effectiveStartingRoom.weeklyWageRoom
    : (collapsedRoom?.weeklyWageRoom ?? null);
  const wageRemaining = plan
    ? plan.remainingRoom.weeklyWageRoom
    : (collapsedRoom?.weeklyWageRoom ?? null);
  const wageUsedPct = computeUsagePercent(plan ? plan.totalWeeklyWageAdded : 0, wageStarting);
  const wageOver = wageRemaining !== null && wageRemaining < 0;

  const budgetStatusInfo = plan
    ? { status: plan.budgetStatus, label: plan.budgetStatusLabel }
    : resolveBudgetStatus(
        { transferCash: cashStarting, weeklyWageRoom: wageStarting },
        { transferCash: cashRemaining, weeklyWageRoom: wageRemaining },
      );

  const exportableMoveCount = plan ? plan.filledSlotCount + plan.includedExitCount : 0;
  const hasManualOverrides = Object.keys(overrides).length > 0;
  const bodyId = `${baseId}-body`;
  const filledSlotsSummary = !plan
    ? collapsedGapCount === 0
      ? '0 squad gaps flagged'
      : `${collapsedGapCount} squad ${collapsedGapCount === 1 ? 'gap' : 'gaps'} flagged`
    : plan.slots.length === 0
      ? '0 squad gaps flagged'
      : !shortlistAuditReady
        ? `${plan.slots.length} squad ${plan.slots.length === 1 ? 'gap' : 'gaps'} flagged`
        : `${plan.filledSlotCount}/${plan.slots.length} ${
            plan.slots.length === 1 ? 'slot' : 'slots'
          } filled`;

  return (
    <section
      aria-labelledby={`${baseId}-heading`}
      data-testid="window-transfer-planner"
      className="px-4 py-3 space-y-3"
    >
      {/* Header row: inline Auto-build and Expand/Collapse controls on desktop */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0 flex-1">
          <SectionHeading
            id={`${baseId}-heading`}
            level={2}
            scale="section"
            className="text-slate-900 dark:text-white"
          >
            Window Transfer Plan
          </SectionHeading>
          <p className="type-meta text-slate-600 dark:text-slate-400">
            Shared-budget allocation across flagged squad gaps using visible attributes, role fit,
            and real fees.
          </p>
        </div>
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          {hasManualOverrides ? (
            <ArmedConfirmButton
              triggerRef={registerTarget('auto-build-reset')}
              triggerLabel="Reset to Auto-build"
              confirmLabel="Confirm reset"
              cancelLabel="Cancel"
              triggerIcon={
                <Zap
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400"
                />
              }
              resetKey={confirmResetKey}
              onConfirm={handleAutoBuild}
              armedMessage="Confirm resetting manual slot overrides back to auto-build. Press Escape or Cancel to keep your overrides."
              cancelledMessage="Reset to auto-build cancelled."
              confirmedMessage="Manual slot overrides reset to auto-build."
              heightClassName="min-h-[44px] desktop-shell:min-h-[36px]"
              triggerClassName="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-normal text-center transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              data-testid="window-plan-reset-confirm"
            />
          ) : (
            <button
              ref={registerTarget('auto-build-run')}
              type="button"
              onClick={handleAutoBuild}
              data-testid="window-plan-auto-build-btn"
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-normal text-center transition cursor-pointer"
            >
              <Zap
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400"
              />
              <span>Auto-build window plan</span>
            </button>
          )}
          <DisclosureButton
            ref={plannerToggleRef}
            expanded={isPlannerExpanded}
            controlsId={bodyId}
            onClick={() => setIsPlannerExpanded((prev) => !prev)}
            data-testid="window-plan-toggle-btn"
            className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold whitespace-normal text-center transition cursor-pointer ${
              isPlannerExpanded
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100'
            }`}
          >
            <span>{isPlannerExpanded ? 'Collapse' : 'Expand plan'}</span>
            {isPlannerExpanded ? (
              <ChevronUp aria-hidden="true" className="h-4 w-4 shrink-0" />
            ) : (
              <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
            )}
          </DisclosureButton>
        </div>
      </div>

      <FilterResultsStatus
        message={`Shared Window Budget ${budgetStatusInfo.label}: ${plan ? plan.includedExitCount : 0} of ${plan ? plan.suggestedExits.length : 0} suggested sales included, transfer cash ${formatRemainingCash(cashRemaining, currencySymbol)}, wage room ${formatRemainingWage(wageRemaining, currencySymbol)}.`}
        changeKey={`${plan ? plan.includedExitCount : 0}|${budgetStatusInfo.status}|${cashRemaining ?? 'na'}|${wageRemaining ?? 'na'}`}
        testId="window-plan-budget-live-status"
      />

      {/* Collapsed summary bar */}
      {!isPlannerExpanded && (
        <div
          data-testid="window-plan-summary-bar"
          className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed px-3 py-2 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span
              data-testid="window-plan-filled-summary"
              className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums"
            >
              {filledSlotsSummary}
            </span>
            <StatusBadge
              tone={getBudgetStatusTone(budgetStatusInfo.status)}
              size="sm"
              wrap
              data-testid="window-plan-budget-status"
            >
              {budgetStatusInfo.label}
            </StatusBadge>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
            <span
              data-testid="window-plan-summary-cash"
              className="text-slate-600 dark:text-slate-400"
            >
              {cashOver ? 'Cash:' : 'Cash left:'}{' '}
              <span
                className={
                  cashOver
                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                    : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                }
              >
                {cashRemaining === null || !Number.isFinite(cashRemaining)
                  ? MISSING_VALUE
                  : cashOver
                    ? `${formatCompactCurrency(Math.abs(cashRemaining), currencySymbol)} over`
                    : formatCompactMoney(cashRemaining, currencySymbol)}
              </span>
            </span>
            <span
              data-testid="window-plan-summary-wage"
              className="text-slate-600 dark:text-slate-400"
            >
              Wage room:{' '}
              <span
                className={
                  wageOver
                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                    : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                }
              >
                {wageRemaining === null || !Number.isFinite(wageRemaining)
                  ? MISSING_VALUE
                  : wageOver
                    ? `${formatCompactWeeklyWageOrZero(Math.abs(wageRemaining), currencySymbol)} over`
                    : formatSignedCompactWeeklyWage(wageRemaining, currencySymbol)}
              </span>
            </span>
          </div>
        </div>
      )}

      {/* Expanded full-width planner body */}
      {isPlannerExpanded && plan && (
        <div id={bodyId} data-testid="window-plan-body" className="space-y-3 min-w-0">
          {/* Horizontal Shared Window Budget strip */}
          <div
            role="region"
            aria-labelledby={`${baseId}-budget-heading`}
            data-testid="window-plan-budget-rail"
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <SectionHeading
                  id={`${baseId}-budget-heading`}
                  level={3}
                  scale="card"
                  className="text-slate-900 dark:text-white"
                >
                  Shared Window Budget
                </SectionHeading>
                <StatusBadge
                  tone={getBudgetStatusTone(plan.budgetStatus)}
                  size="sm"
                  wrap
                  data-testid="window-plan-budget-status"
                >
                  {plan.budgetStatusLabel}
                </StatusBadge>
              </div>
              <div
                data-testid="window-plan-route-breakdown"
                className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums"
              >
                <span>{plan.routeCounts.free_agent} Free Agent</span>
                <span>{plan.routeCounts.pre_contract} Pre-Contract</span>
                <span>{plan.routeCounts.loan_option} Loan</span>
                <span>{plan.routeCounts.cash_fee} Cash Fee</span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Transfer Cash bar */}
              <div className="space-y-2 min-w-0">
                <div className="space-y-1 text-xs">
                  <div className="text-slate-600 dark:text-slate-400">Transfer Cash</div>
                  <div
                    data-testid="window-plan-cash-summary"
                    className="font-mono text-slate-900 dark:text-white tabular-nums"
                  >
                    {formatCompactCurrency(plan.totalTransferSpend, currencySymbol)} spent of{' '}
                    {cashStarting !== null
                      ? formatCompactMoney(cashStarting, currencySymbol)
                      : MISSING_VALUE}{' '}
                    <span
                      className={
                        cashOver
                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                          : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      }
                    >
                      ({formatRemainingCash(cashRemaining, currencySymbol)})
                    </span>
                  </div>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                  <div
                    className={`h-full transition-all duration-300 ${
                      cashOver ? 'bg-rose-500' : 'bg-amber-500'
                    }`}
                    style={{ width: `${cashUsedPct}%` }}
                  />
                  {!cashOver && (
                    <div
                      className="h-full bg-emerald-500/40 transition-all duration-300"
                      style={{ width: `${Math.max(0, 100 - cashUsedPct)}%` }}
                    />
                  )}
                </div>
              </div>

              {/* Weekly Wage Room bar */}
              <div className="space-y-2 min-w-0">
                <div className="space-y-1 text-xs">
                  <div className="text-slate-600 dark:text-slate-400">Weekly Wage Room</div>
                  <div
                    data-testid="window-plan-wage-summary"
                    className="font-mono text-slate-900 dark:text-white tabular-nums"
                  >
                    +{formatCompactWeeklyWageOrZero(plan.totalWeeklyWageAdded, currencySymbol)} of{' '}
                    {wageStarting !== null
                      ? formatSignedCompactWeeklyWage(wageStarting, currencySymbol)
                      : MISSING_VALUE}{' '}
                    <span
                      className={
                        wageOver
                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                          : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      }
                    >
                      ({formatRemainingWage(wageRemaining, currencySymbol)})
                    </span>
                  </div>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex">
                  <div
                    className={`h-full transition-all duration-300 ${
                      wageOver ? 'bg-rose-500' : 'bg-amber-500'
                    }`}
                    style={{ width: `${wageUsedPct}%` }}
                  />
                  {!wageOver && (
                    <div
                      className="h-full bg-emerald-500/40 transition-all duration-300"
                      style={{ width: `${Math.max(0, 100 - wageUsedPct)}%` }}
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              {plan.suggestedExits.length > 0 && (
                <div
                  data-testid="window-plan-suggested-exits"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                      Suggested Sales ({plan.includedExitCount}/{plan.suggestedExits.length}{' '}
                      included)
                    </span>
                    <button
                      type="button"
                      onClick={handleToggleAllExits}
                      data-testid="window-plan-sales-toggle"
                      className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center rounded-md border border-slate-300 dark:border-slate-700 bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 px-3 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 transition cursor-pointer"
                    >
                      {allExitsIncluded ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <div
                    role="group"
                    aria-label="Suggested player sales to include in transfer budget"
                    className="flex flex-wrap gap-2"
                  >
                    {plan.suggestedExits.map((exit) => {
                      const feeText =
                        exit.estimatedFeeIn > 0
                          ? `+${formatCompactCurrency(exit.estimatedFeeIn, currencySymbol)}`
                          : null;
                      const wageText =
                        exit.weeklyWageRelief > 0
                          ? `+${formatCompactWeeklyWageOrZero(exit.weeklyWageRelief, currencySymbol)}`
                          : null;
                      const reliefText = [feeText, wageText].filter(Boolean).join(', ');
                      return (
                        <div
                          key={exit.playerId}
                          data-testid={`window-plan-exit-chip-${exit.playerId}`}
                          className={`flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1 transition-colors ${
                            exit.included
                              ? 'border-emerald-500/40 bg-emerald-500/15'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70'
                          }`}
                        >
                          {onSelectPlayer ? (
                            <button
                              type="button"
                              onClick={() => onSelectPlayer(exit.player)}
                              data-testid={`window-plan-exit-inspect-${exit.playerId}`}
                              className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center text-xs font-semibold text-slate-900 dark:text-slate-100 hover:underline underline-offset-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-md px-1"
                            >
                              {exit.player.name}
                            </button>
                          ) : (
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 px-1">
                              {exit.player.name}
                            </span>
                          )}
                          <ToggleButton
                            pressed={exit.included}
                            onClick={() => handleToggleExit(exit.playerId)}
                            data-testid={`window-plan-exit-toggle-${exit.playerId}`}
                            className={`min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-xs font-semibold tabular-nums transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                              exit.included
                                ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                                : 'border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {exit.included ? (
                              <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <Plus aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span className="sr-only">Include {exit.player.name} sale </span>
                            <span>{reliefText}</span>
                          </ToggleButton>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                {savedMoveCount > 0 ? (
                  <ArmedConfirmButton
                    triggerRef={registerTarget('export-sandbox-confirm')}
                    triggerLabel="Send plan to Finance Sandbox"
                    confirmLabel={`Replace ${savedMoveCount} saved ${savedMoveCount === 1 ? 'move' : 'moves'}`}
                    cancelLabel="Cancel"
                    triggerIcon={<ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />}
                    disabled={exportableMoveCount === 0}
                    resetKey={confirmResetKey}
                    onConfirm={handleExportToSandbox}
                    armedMessage={`Confirm replacing ${savedMoveCount} saved Finance Sandbox ${savedMoveCount === 1 ? 'move' : 'moves'}. Press Escape or Cancel to keep them.`}
                    cancelledMessage="Export to Finance Sandbox cancelled."
                    confirmedMessage="Replaced Finance Sandbox moves with window plan."
                    heightClassName="min-h-[44px] desktop-shell:min-h-[36px]"
                    triggerClassName="inline-flex items-center justify-center gap-2 rounded-lg border border-amber-500/50 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200 whitespace-normal text-center transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:opacity-45 disabled:cursor-not-allowed"
                    data-testid="window-plan-export-confirm"
                  />
                ) : (
                  <PrimaryButton
                    ref={registerTarget('export-sandbox-btn')}
                    variant="warning"
                    size="md"
                    disabled={exportableMoveCount === 0}
                    onClick={handleExportToSandbox}
                    data-testid="window-plan-export-btn"
                    className="w-full sm:w-auto shrink-0"
                  >
                    <span>Send plan to Finance Sandbox</span>
                    <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
                  </PrimaryButton>
                )}
              </div>
            </div>

            {/* Live export status */}
            <div role="status" aria-live="polite" aria-atomic="true">
              {exportStatus && (
                <div
                  data-testid="window-plan-export-status"
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                    exportStatus.tone === 'positive'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 mt-0.5" />
                    <span className="min-w-0 break-words">{exportStatus.message}</span>
                  </div>
                  {exportStatus.tone === 'positive' && onOpenFinances && (
                    <button
                      type="button"
                      onClick={onOpenFinances}
                      data-testid="window-plan-open-finances-btn"
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200 whitespace-nowrap shrink-0 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    >
                      <span>Open Finance Sandbox</span>
                      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Full-width prioritized position slots */}
          {plan.slots.length === 0 ? (
            <div
              data-testid="window-plan-empty"
              className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-4 text-xs text-slate-600 dark:text-slate-400"
            >
              No urgent positional gaps, expiring starter slots, or succession shortages are
              currently flagged in your squad audit.
            </div>
          ) : (
            <div className="space-y-3">
              {plan.slots.map((slot) => {
                const isExpanded = expandedSlot === slot.bucketCode;
                const drawerId = `${baseId}-alts-${slot.bucketCode}`;
                const pick = slot.picked;
                const feeLabel = pick
                  ? pick.estimatedFee > 0
                    ? formatCompactCurrency(pick.estimatedFee, currencySymbol)
                    : `${currencySymbol}0`
                  : MISSING_VALUE;
                const wageLabel = pick
                  ? formatCompactWeeklyWageOrZero(pick.expectedWagePw, currencySymbol)
                  : MISSING_VALUE;

                return (
                  <article
                    key={slot.bucketCode}
                    data-testid={`window-plan-slot-${slot.bucketCode}`}
                    className={`rounded-xl border p-4 space-y-3 transition-colors ${
                      isExpanded
                        ? 'border-amber-500/60 bg-white dark:bg-slate-900/70'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                            {slot.bucketCode} · {slot.primaryIssueLabel}
                          </span>
                          {pick ? (
                            <StatusBadge tone={getDealRouteTone(pick.dealRoute)} size="sm">
                              {pick.dealRouteLabel}
                            </StatusBadge>
                          ) : (
                            <StatusBadge tone="warning" size="sm">
                              Unfilled
                            </StatusBadge>
                          )}
                        </div>

                        {pick ? (
                          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 min-w-0">
                            {onOpenShortlistTarget ? (
                              <button
                                type="button"
                                onClick={() => onOpenShortlistTarget(pick.advice.target)}
                                data-testid={`window-plan-inspect-pick-${slot.bucketCode}`}
                                className="min-h-[44px] desktop-shell:min-h-[28px] inline-flex items-center text-left text-sm font-semibold text-slate-900 dark:text-white hover:underline underline-offset-2 break-words cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-md"
                              >
                                Picked: {pick.playerName} (Age {formatAge(pick.age)})
                              </button>
                            ) : (
                              <span className="text-sm font-semibold text-slate-900 dark:text-white break-words">
                                Picked: {pick.playerName} (Age {formatAge(pick.age)})
                              </span>
                            )}
                            <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums break-words">
                              {feeLabel} fee · {wageLabel} · Role Fit {pick.roleFitPct}%
                              {pick.dnaFitPct !== null ? ` · DNA ${pick.dnaFitPct}%` : ''}
                            </span>
                          </div>
                        ) : (
                          <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                            No affordable shortlisted target picked
                          </div>
                        )}
                      </div>

                      {slot.alternatives.length > 0 && (
                        <DisclosureButton
                          ref={registerTarget(`slot-swap-${slot.bucketCode}`)}
                          expanded={isExpanded}
                          controlsId={drawerId}
                          onClick={() =>
                            setExpandedSlot((prev) =>
                              prev === slot.bucketCode ? null : slot.bucketCode,
                            )
                          }
                          data-testid={`window-plan-swap-btn-${slot.bucketCode}`}
                          className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                            isExpanded
                              ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              : 'border-slate-300 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {isExpanded
                            ? `Hide alternatives (${slot.alternatives.length})`
                            : `Swap alternative (${slot.alternatives.length})`}
                        </DisclosureButton>
                      )}
                    </div>

                    {slot.warning && (
                      <div
                        data-testid={`window-plan-warning-${slot.bucketCode}`}
                        className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
                      >
                        <AlertTriangle
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400"
                        />
                        <span className="min-w-0 break-words">{slot.warning}</span>
                      </div>
                    )}

                    {isExpanded && slot.alternatives.length > 0 && (
                      <div
                        id={drawerId}
                        data-testid={`window-plan-alternatives-${slot.bucketCode}`}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed overflow-hidden"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-3 py-2">
                          <span className="font-mono text-xs font-medium text-slate-600 dark:text-slate-400">
                            Ranked Shortlisted Backups · {slot.bucketCode}
                          </span>
                          <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                            {slot.totalAlternativeCount > slot.alternatives.length && (
                              <span data-testid={`window-plan-alternatives-cap-${slot.bucketCode}`}>
                                Showing top {slot.alternatives.length} of{' '}
                                {slot.totalAlternativeCount} alternatives
                              </span>
                            )}
                            <span>Sorted by Fit &amp; Affordability</span>
                          </div>
                        </div>
                        <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                          {slot.alternatives.map((alt, idx) => {
                            const altFee =
                              alt.estimatedFee > 0
                                ? formatCompactCurrency(alt.estimatedFee, currencySymbol)
                                : `${currencySymbol}0`;
                            const altWage = formatCompactWeeklyWageOrZero(
                              alt.expectedWagePw,
                              currencySymbol,
                            );
                            return (
                              <div
                                key={alt.candidateKey}
                                className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                              >
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                      #{idx + 1}
                                    </span>
                                    {onOpenShortlistTarget ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenShortlistTarget(alt.advice.target)}
                                        data-testid={`window-plan-inspect-alt-${slot.bucketCode}-${idx + 1}`}
                                        className="min-h-[44px] desktop-shell:min-h-[28px] inline-flex items-center text-left text-sm font-medium text-slate-900 dark:text-white hover:underline underline-offset-2 break-words cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-md"
                                      >
                                        {alt.playerName} (Age {formatAge(alt.age)})
                                      </button>
                                    ) : (
                                      <span className="text-sm font-medium text-slate-900 dark:text-white break-words">
                                        {alt.playerName} (Age {formatAge(alt.age)})
                                      </span>
                                    )}
                                    <StatusBadge tone={getDealRouteTone(alt.dealRoute)} size="xs">
                                      {alt.dealRouteLabel}
                                    </StatusBadge>
                                  </div>
                                  {alt.blockedReason && (
                                    <p className="text-xs text-amber-700 dark:text-amber-300 break-words">
                                      {alt.blockedReason}
                                    </p>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                  <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                                    Role Fit {alt.roleFitPct}% · {altFee} · {altWage}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handlePickAlternative(slot.bucketCode, alt.candidateKey)
                                    }
                                    data-testid={`window-plan-pick-${slot.bucketCode}-${idx + 1}`}
                                    aria-label={`Pick ${alt.playerName} for ${slot.bucketCode}`}
                                    className="min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 px-3 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 transition cursor-pointer"
                                  >
                                    Pick
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
