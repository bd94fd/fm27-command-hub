import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KpiTile } from './KpiTile';
import { SectionHeading } from './ui/SectionHeading';
import { ArmedConfirmButton } from './ui/ArmedConfirmButton';
import { StatusBanner } from './StatusBanner';
import { AlertTriangle, Calculator, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { PlayerRecord } from '../types/fm27';
import { formatClubMoney } from '../utils/clubFinances';
import { formatSignedWeeklyWageDelta, formatWeeklyWage } from '../utils/formatting';
import { classifyPositionGroup } from '../utils/positionGroup';
import { useCurrency } from '../context/CurrencyContext';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import {
  PLAN_MOVE_LABELS,
  PLAN_POSITION_LABELS,
  PlanFinanceContext,
  PlanMove,
  PlanMoveKind,
  PlanPositionGroup,
  buildPlanImpact,
} from '../utils/transferPlan';
import { emitFeedback, feedback, formatStorageWriteWarning } from '../utils/feedbackBus';
import { captureEvent } from '../utils/telemetry';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import {
  PLAN_MAX_MOVES,
  clearPlanMoves,
  loadPlanMoves,
  makePlanMoveId,
  savePlanMoves,
  subscribeTransferPlanUpdates,
} from '../services/transferPlan';

interface TransferPlanSandboxProps {
  squad: PlayerRecord[];
  finance: PlanFinanceContext;
}

const KIND_ORDER: PlanMoveKind[] = ['sign', 'sell', 'release', 'wage'];
const GROUP_ORDER: PlanPositionGroup[] = ['GK', 'DEF', 'MID', 'FWD'];

export const parseAmount = (raw: string): number | null => {
  const cleaned = raw.replace(/[,\s£$€]/g, '');
  if (cleaned === '') return null;
  const match = /^(\d+(?:\.\d+)?|\.\d+)([km])?$/i.exec(cleaned);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base) || base < 0) return null;
  const suffix = match[2]?.toLowerCase();
  const multiplier = suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1;
  const value = base * multiplier;
  return Number.isFinite(value) && value >= 0 ? value : null;
};

const Stat: React.FC<{ label: string; value: string; hint?: string; tone?: string }> = ({
  label,
  value,
  hint,
  tone,
}) => (
  <KpiTile
    label={label}
    value={value}
    sublabel={hint}
    size="compact"
    valueTitle={value}
    valueClassName={tone}
  />
);

const Field: React.FC<{
  id: string;
  label: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}> = ({ id, label, hint, error, children }) => (
  <div className="min-w-0">
    <label htmlFor={id} className="block type-label text-slate-400">
      {label}
    </label>
    <div className="mt-1">{children}</div>
    {hint && (
      <p id={`${id}-hint`} className="mt-1 type-body text-slate-400">
        {hint}
      </p>
    )}
    {error && (
      <p id={`${id}-error`} role="alert" className="mt-1 type-body text-rose-300">
        {error}
      </p>
    )}
  </div>
);

const inputClass =
  'w-full min-h-11 rounded-lg border border-slate-700 surface-recessed px-3 py-2 text-base sm:text-sm text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500';

/**
 * A planning board for transfers, sales, releases and wage changes. It stacks any number of
 * moves and projects the money through `buildPlanImpact`, which reuses the same finance
 * projection the What if panel above uses. The plan is kept in its own storage key, so
 * nothing here can rewrite the decoded save.
 */
export const TransferPlanSandbox: React.FC<TransferPlanSandboxProps> = ({ squad, finance }) => {
  const { currencySymbol } = useCurrency();
  const { isDemoMode, clubKey, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
  const [moves, setMoves] = useState<PlanMove[]>(() => loadPlanMoves(clubKey, sessionStorage));
  const [kind, setKind] = useState<PlanMoveKind>('sign');
  const [name, setName] = useState('');
  const [group, setGroup] = useState<PlanPositionGroup>('FWD');
  const [playerId, setPlayerId] = useState('');
  const [wage, setWage] = useState('');
  const [fee, setFee] = useState('');
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const movesRef = useRef<PlanMove[]>(moves);
  movesRef.current = moves;
  const clubKeyRef = useRef(clubKey);
  clubKeyRef.current = clubKey;
  const lastReloadKeyRef = useRef<string>(`${clubKey}::${sessionResetNonce}`);
  const lastStorageRef = useRef(sessionStorage);
  const isCommittingRef = useRef(false);
  const planFocusHandoff = useInlineFocusHandoff();

  useEffect(() => {
    const nextReloadKey = `${clubKey}::${sessionResetNonce}`;
    if (lastReloadKeyRef.current !== nextReloadKey || lastStorageRef.current !== sessionStorage) {
      lastReloadKeyRef.current = nextReloadKey;
      lastStorageRef.current = sessionStorage;
      setMoves(loadPlanMoves(clubKey, sessionStorage));
      setSavedNote(null);
    }
  }, [clubKey, sessionResetNonce, sessionStorage]);

  useEffect(() => {
    return subscribeTransferPlanUpdates(() => {
      if (isCommittingRef.current) return;
      setMoves(loadPlanMoves(clubKey, sessionStorage));
      setSavedNote(null);
    }, sessionStorage);
  }, [clubKey, sessionStorage]);

  useEffect(() => {
    if (isDemoMode) return;
    return subscribeCrossTabStore('transferPlan', () => {
      setMoves(loadPlanMoves(clubKey, sessionStorage));
      setSavedNote(null);
      emitFeedback({ text: 'Transfer plan updated from another tab.', tone: 'info' });
    });
  }, [isDemoMode, clubKey, sessionStorage]);

  const persistMoves = useCallback(
    (next: PlanMove[]) => {
      isCommittingRef.current = true;
      try {
        if (next.length === 0) {
          clearPlanMoves(clubKey, sessionStorage);
          setSavedNote(null);
          return;
        }
        const ok = savePlanMoves(next, clubKey, sessionStorage);
        setSavedNote(ok ? null : formatStorageWriteWarning('Transfer plan'));
      } finally {
        isCommittingRef.current = false;
      }
    },
    [clubKey, sessionStorage],
  );

  const controllableSquad = useMemo(() => squad.filter((player) => !player.onTrial), [squad]);

  const selectedPlayer = useMemo(
    () => controllableSquad.find((player) => player.id === playerId) ?? null,
    [controllableSquad, playerId],
  );

  const impact = useMemo(() => buildPlanImpact(squad, moves, finance), [squad, moves, finance]);

  const resetForm = useCallback(() => {
    setName('');
    setPlayerId('');
    setWage('');
    setFee('');
  }, []);

  const atMoveLimit = moves.length >= PLAN_MAX_MOVES;
  const wageActive = kind === 'sign' || kind === 'wage';
  const feeActive = kind === 'sign' || kind === 'sell';
  const parsedWage = parseAmount(wage);
  const wageError =
    wageActive && wage.trim().length > 0 && parsedWage === null
      ? 'Enter a valid non-negative amount (e.g. 12k, 4500, or 1.5m).'
      : null;
  const parsedFee = fee.trim().length === 0 ? 0 : parseAmount(fee);
  const feeError =
    feeActive && fee.trim().length > 0 && parsedFee === null
      ? 'Enter a valid non-negative amount (e.g. 500k, 2.5m, or leave blank for 0).'
      : null;

  const addMove = useCallback(() => {
    if (movesRef.current.length >= PLAN_MAX_MOVES) return;
    if (wageError || feeError) return;
    let newMove: PlanMove;
    if (kind === 'sign') {
      const trimmed = name.trim();
      if (!trimmed || parsedWage === null || parsedFee === null) return;
      newMove = {
        id: makePlanMoveId(),
        kind,
        playerId: null,
        playerName: trimmed,
        position: group,
        age: null,
        wagePw: parsedWage,
        fee: parsedFee,
        note: null,
      };
    } else {
      if (!selectedPlayer) return;
      if (kind === 'wage' && parsedWage === null) return;
      if (kind === 'sell' && parsedFee === null) return;
      newMove = {
        id: makePlanMoveId(),
        kind,
        playerId: selectedPlayer.id,
        playerName: selectedPlayer.name,
        position: classifyPositionGroup(selectedPlayer.position),
        age: selectedPlayer.age,
        wagePw: kind === 'wage' ? parsedWage : (selectedPlayer.wagePw ?? null),
        fee: kind === 'sell' ? (parsedFee ?? 0) : 0,
        note: null,
      };
    }
    const next: PlanMove[] = [...movesRef.current, newMove];
    setMoves(next);
    persistMoves(next);
    captureEvent('transfer_plan_move_added', {
      kind: newMove.kind,
      position_group: newMove.position,
      total_move_count: next.length,
    });
    resetForm();
  }, [
    feeError,
    group,
    kind,
    name,
    parsedFee,
    parsedWage,
    persistMoves,
    resetForm,
    selectedPlayer,
    wageError,
  ]);

  const canAdd =
    !atMoveLimit &&
    !wageError &&
    !feeError &&
    (kind === 'sign'
      ? name.trim().length > 0 && parsedWage !== null
      : selectedPlayer !== null && (kind !== 'wage' || parsedWage !== null));

  const removeMove = (id: string) => {
    const current = movesRef.current;
    const idx = current.findIndex((m) => m.id === id);
    if (idx === -1) return;
    const removed: PlanMove = { ...current[idx] };
    const next = current.filter((m) => m.id !== id);
    const targetClub = clubKey;
    const targetStorage = sessionStorage;
    setMoves(next);
    persistMoves(next);
    captureEvent('transfer_plan_move_removed', {
      kind: removed.kind,
      remaining_move_count: next.length,
    });
    let undone = false;
    feedback.undo(`Removed ${removed.playerName} from transfer plan`, () => {
      if (undone) return;
      undone = true;
      const restoreInto = (list: PlanMove[]) => {
        if (list.some((m) => m.id === removed.id) || list.length >= PLAN_MAX_MOVES) return list;
        const copy = [...list];
        copy.splice(Math.min(idx, copy.length), 0, removed);
        return copy;
      };
      if (clubKeyRef.current !== targetClub) {
        savePlanMoves(
          restoreInto(loadPlanMoves(targetClub, targetStorage)),
          targetClub,
          targetStorage,
        );
        return;
      }
      setMoves((latest) => {
        const restored = restoreInto(latest);
        persistMoves(restored);
        return restored;
      });
    });
  };

  const handleClearPlan = useCallback(() => {
    const prior = movesRef.current.map((m) => ({ ...m }));
    if (prior.length === 0) return;
    const targetClub = clubKey;
    const targetStorage = sessionStorage;
    planFocusHandoff.requestFocus('first-move-kind');
    setMoves([]);
    persistMoves([]);
    captureEvent('transfer_plan_cleared', {
      cleared_count: prior.length,
    });
    let undone = false;
    feedback.undo(
      `Cleared ${prior.length} planned ${prior.length === 1 ? 'move' : 'moves'}`,
      () => {
        if (undone) return;
        undone = true;
        if (clubKeyRef.current !== targetClub) {
          savePlanMoves(prior, targetClub, targetStorage);
          return;
        }
        setMoves(prior);
        persistMoves(prior);
      },
    );
  }, [clubKey, persistMoves, planFocusHandoff, sessionStorage]);

  const money = (amount: number | null) => formatClubMoney(amount, finance.currencySymbol);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <SectionHeading level={3} scale="card" className="text-white flex items-center gap-1.5">
            <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Plan several moves
          </SectionHeading>
          <p className="text-xs text-slate-400 mt-0.5">
            Stack signings, sales, releases and wage changes and see the combined effect. The plan
            is kept on this device and never changes your save.
          </p>
        </div>
        {moves.length > 0 && (
          <ArmedConfirmButton
            triggerLabel="Clear plan"
            confirmLabel="Confirm clear"
            cancelLabel="Cancel"
            triggerIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
            resetKey={`${clubKey}::${sessionResetNonce}`}
            onConfirm={handleClearPlan}
            armedMessage="Confirm clearing all planned transfer moves. Press Escape or Cancel to keep them."
            cancelledMessage="Clear transfer plan cancelled."
            confirmedMessage="Transfer plan cleared."
            data-testid="clear-transfer-plan-guardrail"
          />
        )}
      </div>

      <div role="group" aria-label="Type of planned move" className="flex flex-wrap gap-1.5">
        {KIND_ORDER.map((option, index) => (
          <button
            key={option}
            ref={index === 0 ? planFocusHandoff.registerTarget('first-move-kind') : undefined}
            type="button"
            aria-pressed={kind === option}
            onClick={() => {
              setKind(option);
              resetForm();
            }}
            className={`min-h-11 rounded-lg px-3 py-1.5 text-xs font-semibold border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
              kind === option
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/45'
                : 'bg-slate-900/70 text-slate-400 border-slate-800 hover:text-slate-200'
            }`}
          >
            {PLAN_MOVE_LABELS[option]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {kind === 'sign' ? (
          <>
            <Field id="plan-name" label="Player name">
              <input
                id="plan-name"
                type="text"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Who are you signing?"
                className={inputClass}
              />
            </Field>
            <Field id="plan-group" label="Position">
              <select
                id="plan-group"
                value={group}
                onChange={(e) => setGroup(e.target.value as PlanPositionGroup)}
                className={inputClass}
              >
                {GROUP_ORDER.map((option) => (
                  <option key={option} value={option}>
                    {PLAN_POSITION_LABELS[option]}
                  </option>
                ))}
              </select>
            </Field>
          </>
        ) : (
          <Field
            id="plan-player"
            label="Squad member"
            hint={
              selectedPlayer
                ? `Currently ${formatWeeklyWage(selectedPlayer.wagePw, currencySymbol)}`
                : undefined
            }
          >
            <select
              id="plan-player"
              value={playerId}
              onChange={(e) => setPlayerId(e.target.value)}
              aria-describedby={selectedPlayer ? 'plan-player-hint' : undefined}
              className={inputClass}
            >
              <option value="">Choose a player…</option>
              {controllableSquad.map((player) => (
                <option key={player.id} value={player.id}>
                  {player.name} — {player.position} —{' '}
                  {formatWeeklyWage(player.wagePw, currencySymbol)}
                </option>
              ))}
            </select>
          </Field>
        )}

        {kind !== 'sell' && kind !== 'release' && (
          <Field
            id="plan-wage"
            label={kind === 'wage' ? 'New weekly wage' : 'Weekly wage offered'}
            hint={
              kind === 'wage' && selectedPlayer
                ? `Was ${formatWeeklyWage(selectedPlayer.wagePw, currencySymbol)}. Shorthand like 12k or 1.5m works.`
                : 'Per week, the way the squad screens show it. Shorthand like 12k or 1.5m works.'
            }
            error={wageError}
          >
            <input
              id="plan-wage"
              type="text"
              inputMode="text"
              autoComplete="off"
              value={wage}
              onChange={(e) => setWage(e.target.value)}
              aria-invalid={Boolean(wageError)}
              aria-describedby={wageError ? 'plan-wage-hint plan-wage-error' : 'plan-wage-hint'}
              placeholder="0"
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
        )}

        {(kind === 'sign' || kind === 'sell') && (
          <Field
            id="plan-fee"
            label={kind === 'sign' ? 'Transfer fee paid' : 'Transfer fee received'}
            hint="Cash moving now, in the club's currency. Shorthand like 500k or 2.5m works; leave blank for 0."
            error={feeError}
          >
            <input
              id="plan-fee"
              type="text"
              inputMode="text"
              autoComplete="off"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              aria-invalid={Boolean(feeError)}
              aria-describedby={feeError ? 'plan-fee-hint plan-fee-error' : 'plan-fee-hint'}
              placeholder="0"
              className={`${inputClass} font-mono tabular-nums`}
            />
          </Field>
        )}
      </div>

      <button
        type="button"
        onClick={addMove}
        disabled={!canAdd}
        className="w-full min-h-11 inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500/20 border border-amber-500/45 px-3 text-xs font-bold text-amber-300 hover:bg-amber-500/30 transition disabled:bg-slate-800/70 disabled:border-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        Add to plan
      </button>

      {atMoveLimit && (
        <StatusBanner
          severity="warning"
          as="p"
          message={`Transfer plan is full (${PLAN_MAX_MOVES}/${PLAN_MAX_MOVES} moves). Remove a move before adding another.`}
          className="type-body text-amber-300"
        />
      )}

      <StatusBanner
        severity="warning"
        as="p"
        message={savedNote}
        className="type-body text-amber-300"
      />

      {moves.length === 0 ? (
        <p className="rounded-lg border border-slate-800 surface-recessed px-3 py-2 text-xs text-slate-400">
          No moves planned yet. Add one above and the combined effect appears here.
        </p>
      ) : (
        <div className="rounded-xl border border-slate-800 overflow-hidden">
          <div className="px-3 py-1.5 surface-recessed type-label font-bold uppercase tracking-wider text-slate-400">
            Planned moves ({moves.length}/{PLAN_MAX_MOVES})
          </div>
          <ul className="divide-y divide-slate-800">
            {impact.moves.map((row) => (
              <li key={row.moveId} className="flex items-start justify-between gap-2 px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white break-words">{row.label}</div>
                  <div className="mt-0.5 type-meta text-slate-400 break-words">
                    {row.wageDeltaWeekly === 0
                      ? 'no wage change'
                      : formatSignedWeeklyWageDelta(row.wageDeltaWeekly, currencySymbol, 'compact')}
                    {row.feeIn > 0 && ` · ${money(row.feeIn)} in`}
                    {row.feeOut > 0 && ` · ${money(row.feeOut)} out`}
                    {row.status === 'stale' && ' · player left the save'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removeMove(row.moveId)}
                  aria-label={`Remove ${row.label} from the plan`}
                  className="shrink-0 inline-flex items-center justify-center h-11 w-11 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-rose-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {impact.hasMoves && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <Stat
              label="Squad contracts"
              value={`${formatWeeklyWage(impact.squadWageAfter, currencySymbol)}`}
              hint={`was ${formatWeeklyWage(impact.squadWageBefore, currencySymbol)}`}
              tone={
                impact.wageDeltaWeekly > 0
                  ? 'text-rose-300'
                  : impact.wageDeltaWeekly < 0
                    ? 'text-emerald-300'
                    : undefined
              }
            />
            <Stat
              label="Squad size"
              value={`${impact.squadSizeAfter}`}
              hint={`was ${impact.squadSizeBefore}`}
            />
            <Stat
              label="Cap headroom with plan"
              value={impact.finance.wageHeadroomAfterLabel}
              tone={
                impact.finance.wageHeadroomAfterWeekly !== null &&
                impact.finance.wageHeadroomAfterWeekly < 0
                  ? 'text-rose-300'
                  : 'text-emerald-300'
              }
            />
            <Stat
              label="Runway with plan"
              value={impact.finance.runwayAfterLabel}
              hint={
                impact.finance.available ? `now ${impact.finance.runwayBeforeLabel}` : undefined
              }
              tone={
                impact.finance.statusAfter === 'Critical'
                  ? 'text-rose-300'
                  : impact.finance.statusAfter === 'Warning'
                    ? 'text-amber-300'
                    : 'text-emerald-300'
              }
            />
          </div>

          <p className="text-xs text-slate-400 font-mono tabular-nums">
            Cash after the plan: balance {impact.finance.balanceAfterLabel} · monthly net{' '}
            {impact.finance.monthlyNetAfterLabel}
          </p>

          <p
            role="status"
            aria-live="polite"
            className="rounded-lg border border-slate-700 surface-recessed px-3 py-2 text-xs text-slate-200"
          >
            {impact.verdict}
            {!impact.finance.available && impact.finance.unavailableReason
              ? ` ${impact.finance.unavailableReason}`
              : ''}
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {impact.depth.map((row) => (
              <div
                key={row.group}
                className={`rounded-lg border px-2 py-1.5 min-w-0 ${
                  row.warning
                    ? 'border-amber-500/45 bg-amber-950/30'
                    : 'border-slate-800 surface-recessed'
                }`}
              >
                <div className="type-label uppercase tracking-wider text-slate-400">
                  {row.label}
                </div>
                <div className="font-mono text-sm sm:text-base font-bold text-white tabular-nums">
                  {row.before} → {row.after}
                </div>
              </div>
            ))}
          </div>

          {impact.warnings.length > 0 && (
            <ul className="space-y-1">
              {impact.warnings.map((warning) => (
                <li key={warning} className="flex items-start gap-1.5 text-xs text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{warning}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {moves.length > 0 && (
        <p className="type-body text-slate-400 flex items-start gap-1.5">
          <Trash2 className="h-3 w-3 shrink-0 mt-0.5" aria-hidden="true" />
          Plans are estimates: they use the wages and fees you enter, not anything the game would
          charge.
        </p>
      )}
    </div>
  );
};
