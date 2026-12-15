/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 1-Tap Agent Quote / Scout Check Editor Sheet (R142).
 * Lets the manager log real FM27 Agent quotes (interest, deal type, quoted
 * weekly wage, quoted fee/monthly loan fee, and optional note) so Shortlist
 * budget checks and AI Analyst verdicts use verified FM27 numbers.
 */

import React, { useEffect, useState } from 'react';
import { MessageSquareQuote, Trash2 } from 'lucide-react';
import { useCurrency } from '../../context/CurrencyContext';
import type { RecruitmentTarget } from '../../types/fmSave';
import type {
  AgentQuoteDealType,
  AgentQuoteInterest,
  ShortlistAgentQuote,
} from '../../utils/shortlistAgentQuotes';
import { MobileSheetFrame } from '../MobileSheetFrame';

export interface AgentQuoteEditorModalProps {
  target: RecruitmentTarget | null;
  existingQuote: ShortlistAgentQuote | null;
  onClose: () => void;
  onSave: (quote: ShortlistAgentQuote) => void;
  onClear: (targetUid: number) => void;
}

export const AgentQuoteEditorModal: React.FC<AgentQuoteEditorModalProps> = ({
  target,
  existingQuote,
  onClose,
  onSave,
  onClear,
}) => {
  const { currencySymbol } = useCurrency();
  const [interest, setInterest] = useState<AgentQuoteInterest>('interested');
  const [dealType, setDealType] = useState<AgentQuoteDealType>('loan_1yr');
  const [wageInput, setWageInput] = useState<string>('');
  const [feeInput, setFeeInput] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  useEffect(() => {
    if (!target) return;
    if (existingQuote) {
      setInterest(existingQuote.interest);
      setDealType(existingQuote.dealType);
      setWageInput(
        existingQuote.quotedWagePw !== null ? String(existingQuote.quotedWagePw) : ''
      );
      setFeeInput(
        existingQuote.quotedFee !== null ? String(existingQuote.quotedFee) : ''
      );
      setNotes(existingQuote.notes || '');
    } else {
      setInterest('interested');
      setDealType(
        target.isFreeAgent
          ? 'free'
          : target.isLoanCandidate
            ? 'loan_1yr'
            : 'permanent'
      );
      setWageInput('');
      setFeeInput('');
      setNotes('');
    }
  }, [target, existingQuote]);

  if (!target) return null;

  const parseNum = (raw: string): number | null => {
    const cleaned = raw.replace(/[^0-9]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      targetUid: target.uid,
      interest,
      dealType,
      quotedWagePw: parseNum(wageInput),
      quotedFee: dealType === 'free' ? 0 : parseNum(feeInput),
      notes: notes.trim() || undefined,
      updatedAt: new Date().toISOString().slice(0, 10),
    });
    onClose();
  };

  return (
    <MobileSheetFrame
      isOpen={Boolean(target)}
      onClose={onClose}
      ariaLabel={`Log FM27 Agent Quote for ${target.name}`}
      closeAriaLabel="Close agent quote editor"
      maxWidthClass="sm:max-w-md"
      bodyClassName="p-4 space-y-4"
      header={
        <div className="min-w-0">
          <div className="text-2xs font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
            <MessageSquareQuote aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            Log FM27 Agent Quote
          </div>
          <h3 className="text-sm font-bold text-white truncate mt-0.5">
            {target.name} ({target.primaryPosition})
          </h3>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Interest */}
        <div className="space-y-1.5">
          <div className="text-2xs font-bold uppercase tracking-wider text-slate-400">
            Player Interest (from Scout Report / Agent)
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'interested', label: 'Interested', cls: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200' },
                { id: 'unsure', label: 'Unsure', cls: 'border-amber-500/50 bg-amber-500/20 text-amber-200' },
                { id: 'not_interested', label: 'Not Interested', cls: 'border-rose-500/50 bg-rose-500/20 text-rose-200' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={interest === opt.id}
                onClick={() => setInterest(opt.id)}
                className={`min-h-[44px] rounded-xl border px-2 text-xs font-semibold transition cursor-pointer ${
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

        {/* Deal Type */}
        <div className="space-y-1.5">
          <div className="text-2xs font-bold uppercase tracking-wider text-slate-400">
            Deal Type
          </div>
          <div className="grid grid-cols-3 gap-1.5">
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
                className={`min-h-[44px] rounded-xl border px-2 text-xs font-semibold transition cursor-pointer ${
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
          <label className="space-y-1 text-xs text-slate-300">
            <span className="font-semibold">
              {dealType === 'loan_1yr'
                ? `Our Weekly Wage Share (${currencySymbol}/wk)`
                : `Quoted Wage Demand (${currencySymbol}/wk)`}
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={wageInput}
              onChange={(e) => setWageInput(e.target.value)}
              placeholder="e.g. 250"
              className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs font-mono text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </label>

          {dealType !== 'free' && (
            <label className="space-y-1 text-xs text-slate-300">
              <span className="font-semibold">
                {dealType === 'loan_1yr'
                  ? `Monthly Loan Fee (${currencySymbol}, 0 if none)`
                  : `Quoted Asking Fee (${currencySymbol})`}
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={feeInput}
                onChange={(e) => setFeeInput(e.target.value)}
                placeholder={dealType === 'loan_1yr' ? 'e.g. 0' : 'e.g. 50000'}
                className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs font-mono text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>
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
            className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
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
            <button
              type="submit"
              className="min-h-[44px] rounded-xl border border-emerald-500/40 bg-emerald-700 hover:bg-emerald-800 text-white dark:bg-emerald-500 dark:text-slate-950 px-4 text-xs font-bold cursor-pointer"
            >
              Save Quote
            </button>
          </div>
        </div>
      </form>
    </MobileSheetFrame>
  );
};
