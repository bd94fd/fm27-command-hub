/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 1-Tap Agent Quote / Scout Check Editor Sheet (R142).
 * Lets the manager log real FM27 Agent quotes (interest, deal type, quoted
 * weekly wage, quoted fee/monthly loan fee, and optional note) so Shortlist
 * budget checks and AI Analyst verdicts use verified FM27 numbers.
 */

import React, { useEffect, useId, useState } from 'react';
import { MessageSquareQuote, Trash2 } from 'lucide-react';
import { useCurrency } from '../../context/CurrencyContext';
import { formatExactMoney, formatExactWeeklyWage } from '../../utils/formatting';
import type { RecruitmentTarget } from '../../types/fmSave';
import {
  AGENT_QUOTE_DISMISS_REASON_LABELS,
  validateAgentQuoteDraft,
  type AgentQuoteDealType,
  type AgentQuoteDismissReason,
  type AgentQuoteInterest,
  type ShortlistAgentQuote,
} from '../../utils/shortlistAgentQuotes';
import { DisclosureButton } from '../DisclosureButton';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';

const DISMISS_REASON_OPTIONS: ReadonlyArray<{ id: AgentQuoteDismissReason; label: string }> = [
  { id: 'unwilling', label: AGENT_QUOTE_DISMISS_REASON_LABELS.unwilling },
  { id: 'too_expensive', label: AGENT_QUOTE_DISMISS_REASON_LABELS.too_expensive },
  { id: 'wrong_profile', label: AGENT_QUOTE_DISMISS_REASON_LABELS.wrong_profile },
  { id: 'signed_elsewhere', label: AGENT_QUOTE_DISMISS_REASON_LABELS.signed_elsewhere },
  { id: 'other', label: AGENT_QUOTE_DISMISS_REASON_LABELS.other },
];

export interface AgentQuoteEditorModalProps {
  target: RecruitmentTarget | null;
  existingQuote: ShortlistAgentQuote | null;
  saveDate?: string | null;
  clubName?: string;
  wageBudgetWeekly?: number | null;
  onClose: () => void;
  onSave: (quote: ShortlistAgentQuote) => void;
  onClear: (targetUid: number) => void;
}

export const AgentQuoteEditorModal: React.FC<AgentQuoteEditorModalProps> = ({
  target,
  existingQuote,
  saveDate = null,
  clubName,
  wageBudgetWeekly = null,
  onClose,
  onSave,
  onClear,
}) => {
  const { currencySymbol } = useCurrency();
  const dismissReasonGroupId = useId();
  const [interest, setInterest] = useState<AgentQuoteInterest>(
    () => existingQuote?.interest ?? 'interested',
  );
  const [dealType, setDealType] = useState<AgentQuoteDealType>(() => {
    if (existingQuote) return existingQuote.dealType;
    if (target?.isFreeAgent) return 'free';
    if (target?.isLoanCandidate) return 'loan_1yr';
    return 'permanent';
  });
  const [wageInput, setWageInput] = useState<string>(() =>
    existingQuote && existingQuote.quotedWagePw !== null ? String(existingQuote.quotedWagePw) : '',
  );
  const [feeInput, setFeeInput] = useState<string>(() =>
    existingQuote && existingQuote.quotedFee !== null ? String(existingQuote.quotedFee) : '',
  );
  const [notes, setNotes] = useState<string>(() => existingQuote?.notes || '');
  const [dismissReason, setDismissReason] = useState<AgentQuoteDismissReason | undefined>(
    () => existingQuote?.dismissReason,
  );
  const [dismissPickerOpen, setDismissPickerOpen] = useState<boolean>(
    () => Boolean(existingQuote?.dismissReason) || existingQuote?.interest === 'not_interested',
  );

  useEffect(() => {
    if (!target) return;
    if (existingQuote) {
      setInterest(existingQuote.interest);
      setDealType(existingQuote.dealType);
      setWageInput(existingQuote.quotedWagePw !== null ? String(existingQuote.quotedWagePw) : '');
      setFeeInput(existingQuote.quotedFee !== null ? String(existingQuote.quotedFee) : '');
      setNotes(existingQuote.notes || '');
      setDismissReason(existingQuote.dismissReason);
      setDismissPickerOpen(
        Boolean(existingQuote.dismissReason) || existingQuote.interest === 'not_interested',
      );
    } else {
      setInterest('interested');
      setDealType(target.isFreeAgent ? 'free' : target.isLoanCandidate ? 'loan_1yr' : 'permanent');
      setWageInput('');
      setFeeInput('');
      setNotes('');
      setDismissReason(undefined);
      setDismissPickerOpen(false);
    }
  }, [target, existingQuote]);

  if (!target) return null;

  const validation = validateAgentQuoteDraft({
    dealType,
    wageInput,
    feeInput,
  });

  const handleInterestChange = (nextInterest: AgentQuoteInterest) => {
    setInterest(nextInterest);
    if (nextInterest === 'not_interested') {
      setDismissPickerOpen(true);
      setDismissReason((prev) => prev ?? 'unwilling');
    }
  };

  const handleSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!validation.isValid) return;
    const today = new Date().toISOString().slice(0, 10);
    const activeSaveDate =
      typeof saveDate === 'string' && saveDate.trim() && saveDate.trim() !== '--'
        ? saveDate.trim()
        : undefined;
    const isNewDismissal = Boolean(dismissReason) && !existingQuote?.dismissReason;
    onSave({
      targetUid: target.uid,
      interest,
      dealType,
      quotedWagePw: validation.quotedWagePw,
      quotedFee: dealType === 'free' ? 0 : validation.quotedFee,
      notes: notes.trim() || undefined,
      updatedAt: today,
      ...(dismissReason
        ? {
            dismissReason,
            dismissedAt: existingQuote?.dismissedAt || today,
            dismissedSaveDate: isNewDismissal
              ? activeSaveDate
              : (existingQuote?.dismissedSaveDate ?? activeSaveDate),
            dismissedClubName: isNewDismissal
              ? clubName?.trim() || undefined
              : (existingQuote?.dismissedClubName ?? (clubName?.trim() || undefined)),
            dismissedWageBudgetWeekly: isNewDismissal
              ? wageBudgetWeekly
              : (existingQuote?.dismissedWageBudgetWeekly ?? wageBudgetWeekly),
          }
        : {}),
    });
    onClose();
  };

  const wageMessageId = 'agent-quote-wage-feedback';
  const feeMessageId = 'agent-quote-fee-feedback';
  const hasWagePreview = !validation.wageError && validation.quotedWagePw !== null;
  const hasFeePreview =
    dealType !== 'free' && !validation.feeError && validation.quotedFee !== null;
  const showDismissPicker =
    interest === 'not_interested' || dismissPickerOpen || Boolean(dismissReason);

  return (
    <MobileSheetFrame
      isOpen={Boolean(target)}
      onClose={onClose}
      ariaLabel={`Log FM27 Agent Quote for ${target.name}`}
      closeAriaLabel="Close agent quote editor"
      maxWidthClass="sm:max-w-md"
      bodyClassName="min-w-0 max-w-full p-4 space-y-4"
      header={
        <div className="min-w-0">
          <div className="type-label font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
            <MessageSquareQuote aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            Log FM27 Agent Quote
          </div>
          <SectionHeading level={3} scale="card" className="text-white truncate mt-0.5">
            {target.name} ({target.primaryPosition})
          </SectionHeading>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="min-w-0 max-w-full space-y-4">
        {/* Interest */}
        <div className="space-y-1.5">
          <div className="type-label font-bold uppercase tracking-wider text-slate-400">
            Player Interest (from Scout Report / Agent)
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] gap-1.5">
            {(
              [
                {
                  id: 'interested',
                  label: 'Interested',
                  cls: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200',
                },
                {
                  id: 'unsure',
                  label: 'Unsure',
                  cls: 'border-amber-500/50 bg-amber-500/20 text-amber-200',
                },
                {
                  id: 'not_interested',
                  label: 'Not Interested',
                  cls: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={interest === opt.id}
                onClick={() => handleInterestChange(opt.id)}
                className={`min-h-[44px] min-w-0 rounded-xl border px-2 text-xs font-semibold transition cursor-pointer ${
                  interest === opt.id
                    ? opt.cls
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Dismissal Reason Picker */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 type-label font-bold uppercase tracking-wider text-slate-400">
              Dismiss Target from Active Shortlist
            </div>
            {interest !== 'not_interested' && (
              <DisclosureButton
                expanded={showDismissPicker}
                controlsId={dismissReasonGroupId}
                onClick={() => {
                  if (showDismissPicker) {
                    setDismissPickerOpen(false);
                    setDismissReason(undefined);
                  } else {
                    setDismissPickerOpen(true);
                    setDismissReason((prev) => prev ?? 'too_expensive');
                  }
                }}
                className={`min-h-[44px] desktop-shell:min-h-[32px] rounded-lg border px-3 text-xs font-semibold transition cursor-pointer ${
                  showDismissPicker
                    ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                }`}
              >
                {showDismissPicker ? 'Clear Dismissal' : 'Dismiss Target'}
              </DisclosureButton>
            )}
          </div>
          {showDismissPicker && (
            <div
              id={dismissReasonGroupId}
              role="group"
              aria-label="Dismissal reason"
              className="grid grid-cols-2 sm:grid-cols-3 gap-1.5"
            >
              {DISMISS_REASON_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={dismissReason === opt.id}
                  onClick={() => setDismissReason(opt.id)}
                  className={`min-h-[44px] rounded-xl border px-2 text-xs font-semibold transition cursor-pointer ${
                    dismissReason === opt.id
                      ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                      : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Deal Type */}
        <div className="space-y-1.5">
          <div className="type-label font-bold uppercase tracking-wider text-slate-400">
            Deal Type
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] gap-1.5">
            {(
              [
                { id: 'free', label: 'Free' },
                { id: 'loan_1yr', label: '1-Yr Loan' },
                { id: 'permanent', label: 'Permanent' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={dealType === opt.id}
                onClick={() => setDealType(opt.id)}
                className={`min-h-[44px] min-w-0 rounded-xl border px-2 text-xs font-semibold transition cursor-pointer ${
                  dealType === opt.id
                    ? 'border-sky-500/50 bg-sky-500/20 text-sky-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Quoted Wage & Fee */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label
              htmlFor="agent-quote-wage"
              className="block text-xs font-semibold text-slate-300"
            >
              {dealType === 'loan_1yr'
                ? `Our Weekly Wage Share (${currencySymbol}/wk)`
                : `Quoted Wage Demand (${currencySymbol}/wk)`}
            </label>
            <input
              id="agent-quote-wage"
              type="text"
              value={wageInput}
              onChange={(e) => setWageInput(e.target.value)}
              placeholder="e.g. 250 or 1.2k"
              aria-invalid={validation.wageError ? 'true' : undefined}
              aria-describedby={validation.wageError || hasWagePreview ? wageMessageId : undefined}
              className={`w-full min-h-[44px] rounded-xl border surface-recessed px-3 text-xs font-mono tabular-nums text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                validation.wageError
                  ? 'border-rose-500/80 focus:ring-rose-500'
                  : hasWagePreview
                    ? 'border-emerald-500/70 focus:ring-emerald-500'
                    : 'border-slate-700 focus:ring-emerald-500'
              }`}
            />
            {validation.wageError ? (
              <p id={wageMessageId} role="alert" className="text-xs text-rose-400 leading-snug">
                {validation.wageError}
              </p>
            ) : hasWagePreview ? (
              <p
                id={wageMessageId}
                className="text-xs font-mono tabular-nums text-emerald-400 leading-snug"
              >
                Saves as {formatExactWeeklyWage(validation.quotedWagePw, currencySymbol)}
                {validation.wageWasRounded ? ' (nearest whole)' : ''}
              </p>
            ) : null}
          </div>

          {dealType !== 'free' && (
            <div className="space-y-1">
              <label
                htmlFor="agent-quote-fee"
                className="block text-xs font-semibold text-slate-300"
              >
                {dealType === 'loan_1yr'
                  ? `Monthly Loan Fee (${currencySymbol}, 0 if none)`
                  : `Quoted Asking Fee (${currencySymbol})`}
              </label>
              <input
                id="agent-quote-fee"
                type="text"
                value={feeInput}
                onChange={(e) => setFeeInput(e.target.value)}
                placeholder={dealType === 'loan_1yr' ? 'e.g. 0 or 2.5k' : 'e.g. 50k'}
                aria-invalid={validation.feeError ? 'true' : undefined}
                aria-describedby={validation.feeError || hasFeePreview ? feeMessageId : undefined}
                className={`w-full min-h-[44px] rounded-xl border surface-recessed px-3 text-xs font-mono tabular-nums text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
                  validation.feeError
                    ? 'border-rose-500/80 focus:ring-rose-500'
                    : hasFeePreview
                      ? 'border-emerald-500/70 focus:ring-emerald-500'
                      : 'border-slate-700 focus:ring-emerald-500'
                }`}
              />
              {validation.feeError ? (
                <p id={feeMessageId} role="alert" className="text-xs text-rose-400 leading-snug">
                  {validation.feeError}
                </p>
              ) : hasFeePreview ? (
                <p
                  id={feeMessageId}
                  className="text-xs font-mono tabular-nums text-emerald-400 leading-snug"
                >
                  Saves as {formatExactMoney(validation.quotedFee, currencySymbol)}
                  {validation.feeWasRounded ? ' (nearest whole)' : ''}
                </p>
              ) : null}
            </div>
          )}
        </div>

        {/* Optional Note */}
        <label className="block space-y-1 text-xs text-slate-300">
          <span className="font-semibold">Agent / Scout Note (optional)</span>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Wants Regular Starter promise · 20% sell-on clause"
            className="w-full min-h-[44px] rounded-xl border border-slate-700 surface-recessed px-3 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </label>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
          {existingQuote ? (
            <button
              type="button"
              onClick={() => {
                onClear(target.uid);
                onClose();
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 text-xs font-semibold text-rose-200 cursor-pointer"
            >
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
              Clear
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-4 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <PrimaryButton
              type="submit"
              disabled={!validation.isValid}
              className="disabled:bg-slate-800 disabled:text-slate-400 disabled:hover:bg-slate-800"
            >
              Save Quote
            </PrimaryButton>
          </div>
        </div>
      </form>
    </MobileSheetFrame>
  );
};
