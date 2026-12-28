import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KpiTile } from './KpiTile';
import { SectionHeading } from './ui/SectionHeading';
import { Calculator, RotateCcw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  formatClubMoney,
  formatCompactAnnualMoney,
  formatSignedWeeklyWageDelta,
  resolveCurrencySymbol,
} from '../utils/formatting';
import {
  FinanceScenarioDeltas,
  FinanceScenarioProjection,
  projectFinanceScenario,
} from '../utils/financeScenarios';
import { captureEvent } from '../utils/telemetry';

const SCENARIO_DEBOUNCE_MS = 600;

interface FinanceScenarioPanelProps {
  balance: number | null;
  monthlyNet: number | null;
  monthlyBurnRate: number | null;
  wagePayrollWeekly: number | null;
  wageBudgetWeekly: number | null;
  currencySymbol: string;
  /** The runway the Finances card shows, so the "before" side matches it exactly. */
  baselineRunwayMonths: number | null;
  baselineRunwayLabel: string;
}

const parseAmount = (raw: string): number => {
  const cleaned = raw.replace(/[,\s]/g, '');
  if (cleaned === '' || cleaned === '-') return 0;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : 0;
};

const ScenarioStat: React.FC<{
  label: string;
  value: string;
  valueClassName?: string;
}> = ({ label, value, valueClassName }) => (
  <KpiTile
    label={label}
    value={value}
    size="compact"
    valueTitle={value}
    valueClassName={valueClassName}
  />
);

const ScenarioField: React.FC<{
  id: string;
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  currencySymbol: string;
  formattedValue: string;
}> = ({ id, label, hint, value, onChange, onBlur, currencySymbol, formattedValue }) => (
  <div className="min-w-0">
    <label htmlFor={id} className="block type-label text-slate-400">
      {label}
    </label>
    <div className="mt-1 flex items-stretch">
      <span
        aria-hidden="true"
        className="flex items-center rounded-l-lg border border-r-0 border-slate-700 bg-slate-900 px-2 font-mono text-sm text-slate-400"
      >
        {currencySymbol}
      </span>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        aria-describedby={`${id}-hint`}
        className="min-w-0 flex-1 rounded-r-lg border border-slate-700 surface-recessed px-3 py-2 min-h-11 font-mono text-base sm:text-sm tabular-nums text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
      />
    </div>
    <p id={`${id}-hint`} className="mt-1 text-xs text-slate-400">
      {hint}
      {formattedValue ? (
        <span className="font-mono tabular-nums text-slate-200"> — {formattedValue}</span>
      ) : null}
    </p>
  </div>
);

const runwayTone = (projection: FinanceScenarioProjection): string => {
  if (projection.statusAfter === 'Critical') return 'text-rose-300';
  if (projection.statusAfter === 'Warning') return 'text-amber-300';
  return 'text-emerald-300';
};

/**
 * Turns the decoded finance figures into a decision: what one signing, sale, fee or
 * sponsorship change does to the balance, the monthly cash flow and the runway. Every
 * number comes from `projectFinanceScenario`, which reads the same canonical values the
 * Finances cards above show. It refuses to project when the save lacks the inputs.
 */
export const FinanceScenarioPanel: React.FC<FinanceScenarioPanelProps> = ({
  balance,
  monthlyNet,
  monthlyBurnRate,
  wagePayrollWeekly,
  wageBudgetWeekly,
  currencySymbol,
  baselineRunwayMonths,
  baselineRunwayLabel,
}) => {
  const [fields, setFields] = useState({
    wageDeltaWeekly: '',
    transferFeeOut: '',
    transferFeeIn: '',
    sponsorshipDeltaAnnual: '',
  });

  const deltas: FinanceScenarioDeltas = useMemo(
    () => ({
      wageDeltaWeekly: parseAmount(fields.wageDeltaWeekly),
      transferFeeOut: Math.abs(parseAmount(fields.transferFeeOut)),
      transferFeeIn: Math.abs(parseAmount(fields.transferFeeIn)),
      sponsorshipDeltaAnnual: parseAmount(fields.sponsorshipDeltaAnnual),
    }),
    [fields],
  );

  const projection = useMemo(
    () =>
      projectFinanceScenario({
        balance,
        monthlyNet,
        monthlyBurnRate,
        wagePayrollWeekly,
        wageBudgetWeekly,
        currencySymbol,
        baselineRunwayMonths,
        baselineRunwayLabel,
        deltas,
      }),
    [
      balance,
      monthlyNet,
      monthlyBurnRate,
      wagePayrollWeekly,
      wageBudgetWeekly,
      currencySymbol,
      baselineRunwayMonths,
      baselineRunwayLabel,
      deltas,
    ],
  );

  const hasInput = projection.changed;
  const activeInputCount =
    (deltas.wageDeltaWeekly !== 0 ? 1 : 0) +
    (deltas.sponsorshipDeltaAnnual !== 0 ? 1 : 0) +
    (deltas.transferFeeOut !== 0 ? 1 : 0) +
    (deltas.transferFeeIn !== 0 ? 1 : 0);

  const lastEmittedSignatureRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPendingDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const commitProjectionTelemetry = useCallback(() => {
    clearPendingDebounce();
    if (!projection.available || !projection.changed || !projection.statusAfter) return;
    const signature = `${deltas.wageDeltaWeekly}|${deltas.sponsorshipDeltaAnnual}|${deltas.transferFeeOut}|${deltas.transferFeeIn}`;
    if (signature === lastEmittedSignatureRef.current) return;
    lastEmittedSignatureRef.current = signature;
    captureEvent('finance_scenario_projected', {
      has_wage_delta: deltas.wageDeltaWeekly !== 0,
      has_sponsorship_delta: deltas.sponsorshipDeltaAnnual !== 0,
      has_fee_out: deltas.transferFeeOut !== 0,
      has_fee_in: deltas.transferFeeIn !== 0,
      active_input_count: activeInputCount,
      status_after: projection.statusAfter,
    });
  }, [
    activeInputCount,
    clearPendingDebounce,
    deltas.sponsorshipDeltaAnnual,
    deltas.transferFeeIn,
    deltas.transferFeeOut,
    deltas.wageDeltaWeekly,
    projection.available,
    projection.changed,
    projection.statusAfter,
  ]);

  useEffect(() => {
    if (!projection.available || !projection.changed || !projection.statusAfter) {
      clearPendingDebounce();
      lastEmittedSignatureRef.current = null;
      return;
    }
    const signature = `${deltas.wageDeltaWeekly}|${deltas.sponsorshipDeltaAnnual}|${deltas.transferFeeOut}|${deltas.transferFeeIn}`;
    if (signature === lastEmittedSignatureRef.current) return;
    clearPendingDebounce();
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      commitProjectionTelemetry();
    }, SCENARIO_DEBOUNCE_MS);
    return clearPendingDebounce;
  }, [
    clearPendingDebounce,
    commitProjectionTelemetry,
    deltas.sponsorshipDeltaAnnual,
    deltas.transferFeeIn,
    deltas.transferFeeOut,
    deltas.wageDeltaWeekly,
    projection.available,
    projection.changed,
    projection.statusAfter,
  ]);

  const reset = () => {
    clearPendingDebounce();
    lastEmittedSignatureRef.current = null;
    captureEvent('finance_scenario_reset', {
      active_input_count: activeInputCount,
    });
    setFields({
      wageDeltaWeekly: '',
      transferFeeOut: '',
      transferFeeIn: '',
      sponsorshipDeltaAnnual: '',
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <SectionHeading level={3} scale="card" className="text-white flex items-center gap-1.5">
            <Calculator className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            What if…
          </SectionHeading>
          <p className="text-xs text-slate-400 mt-0.5">
            One change at a time, on top of your latest month (which includes staff wages and club
            running costs, so player wage cuts alone will not clear a non-player deficit). Nothing
            is sent anywhere.
          </p>
        </div>
        {projection.available && hasInput && (
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-2 min-h-11 text-xs font-semibold text-slate-300 hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>
        )}
      </div>

      {!projection.available ? (
        <p className="rounded-lg border border-slate-700 surface-recessed px-3 py-2 text-xs text-slate-300">
          {projection.unavailableReason}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ScenarioField
              id="scenario-wage"
              label="Weekly wage change"
              hint="Negative for a sale, positive for a signing."
              currencySymbol={currencySymbol}
              formattedValue={
                deltas.wageDeltaWeekly === 0
                  ? ''
                  : formatSignedWeeklyWageDelta(
                      deltas.wageDeltaWeekly,
                      resolveCurrencySymbol(currencySymbol),
                      'compact',
                    )
              }
              value={fields.wageDeltaWeekly}
              onChange={(v) => setFields((f) => ({ ...f, wageDeltaWeekly: v }))}
              onBlur={commitProjectionTelemetry}
            />
            <ScenarioField
              id="scenario-sponsorship"
              label="Sponsorship change a year"
              hint="Spread over 12 months here; in FM27 most deals pay as one annual lump sum."
              currencySymbol={currencySymbol}
              formattedValue={
                deltas.sponsorshipDeltaAnnual === 0
                  ? ''
                  : `${deltas.sponsorshipDeltaAnnual > 0 ? '+' : ''}${formatCompactAnnualMoney(deltas.sponsorshipDeltaAnnual, resolveCurrencySymbol(currencySymbol))}`
              }
              value={fields.sponsorshipDeltaAnnual}
              onChange={(v) => setFields((f) => ({ ...f, sponsorshipDeltaAnnual: v }))}
              onBlur={commitProjectionTelemetry}
            />
            <ScenarioField
              id="scenario-fee-out"
              label="Transfer fee paid"
              hint="Cash leaving the bank now."
              currencySymbol={currencySymbol}
              formattedValue={
                deltas.transferFeeOut === 0
                  ? ''
                  : formatClubMoney(deltas.transferFeeOut, currencySymbol)
              }
              value={fields.transferFeeOut}
              onChange={(v) => setFields((f) => ({ ...f, transferFeeOut: v }))}
              onBlur={commitProjectionTelemetry}
            />
            <ScenarioField
              id="scenario-fee-in"
              label="Transfer fee received"
              hint="Cash arriving in the bank now."
              currencySymbol={currencySymbol}
              formattedValue={
                deltas.transferFeeIn === 0
                  ? ''
                  : formatClubMoney(deltas.transferFeeIn, currencySymbol)
              }
              value={fields.transferFeeIn}
              onChange={(v) => setFields((f) => ({ ...f, transferFeeIn: v }))}
              onBlur={commitProjectionTelemetry}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <ScenarioStat
              label="Balance after"
              value={projection.balanceAfterLabel}
              valueClassName={
                projection.balanceAfter !== null && projection.balanceAfter < 0
                  ? 'text-rose-300'
                  : 'text-emerald-300'
              }
            />
            <ScenarioStat
              label="Monthly net after"
              value={projection.monthlyNetAfterLabel}
              valueClassName={
                projection.monthlyNetAfter !== null && projection.monthlyNetAfter < 0
                  ? 'text-rose-300'
                  : 'text-emerald-300'
              }
            />
            <div className="col-span-2 sm:col-span-1">
              <ScenarioStat
                label="Runway after"
                value={
                  hasInput
                    ? `${projection.runwayBeforeLabel} → ${projection.runwayAfterLabel}`
                    : projection.runwayAfterLabel
                }
                valueClassName={hasInput ? runwayTone(projection) : undefined}
              />
            </div>
          </div>

          {projection.basisNote && <p className="text-xs text-slate-400">{projection.basisNote}</p>}

          <p
            role="status"
            aria-live="polite"
            className="flex items-start gap-1.5 rounded-lg border border-slate-700 surface-recessed px-3 py-2 text-xs text-slate-200"
          >
            {hasInput &&
              (projection.runwayMonthsAfter === null ||
              (projection.runwayMonthsBefore !== null &&
                projection.runwayMonthsAfter >= projection.runwayMonthsBefore) ? (
                <TrendingUp
                  className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-500"
                  aria-hidden="true"
                />
              ) : (
                <TrendingDown
                  className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-500"
                  aria-hidden="true"
                />
              ))}
            <span>{projection.verdict}</span>
          </p>
        </>
      )}
    </div>
  );
};
