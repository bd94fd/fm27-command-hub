/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile Club Home launcher (R80): replaces the bottom tab bar and Club KPIs
 * dropdown with a clean, glanceable club snapshot and 1-tap tile grid into
 * every section of FM27 Command Hub.
 */

import React from 'react';
import {
  BookOpen,
  Briefcase,
  History,
  MessageSquare,
  Share2,
  Shield,
  ShieldCheck,
  Trophy,
  Upload,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HubPanel } from '../../utils/navigationUrl';

export interface MobileClubHomeProps {
  clubName: string;
  saveDate: string;
  hasSave: boolean;
  leagueRecordLabel: string;
  leagueStandingSub: string;
  nextFixture: string;
  balance: string;
  wageSpend: string;
  squadCount: number;
  matchCount: number;
  staffCount: number;
  activeShape: string;
  hasJourneyReport: boolean;
  onOpenSection: (tab: ActiveTab, hubPanel?: HubPanel) => void;
  onQuickSync: () => void;
  onOpenKnowledgeBase: () => void;
  onOpenShare: () => void;
}

export const MobileClubHome: React.FC<MobileClubHomeProps> = ({
  clubName,
  saveDate,
  hasSave,
  leagueRecordLabel,
  leagueStandingSub,
  nextFixture,
  balance,
  wageSpend,
  squadCount,
  matchCount,
  staffCount,
  activeShape,
  hasJourneyReport,
  onOpenSection,
  onQuickSync,
  onOpenKnowledgeBase,
  onOpenShare,
}) => {
  const tiles: Array<{
    id: string;
    label: string;
    detail: string;
    icon: React.ComponentType<{ className?: string }>;
    tone: string;
    onClick: () => void;
  }> = [
    {
      id: 'analyst',
      label: 'AI Analyst',
      detail: 'Tactical chat & plans',
      icon: MessageSquare,
      tone: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/15 border-emerald-500/30',
      onClick: () => onOpenSection('sync', 'analyst'),
    },
    {
      id: 'squad',
      label: 'Squad',
      detail: hasSave ? `${squadCount} players` : 'Roster & ratings',
      icon: Users,
      tone: 'text-sky-600 dark:text-sky-400 bg-sky-500/15 border-sky-500/30',
      onClick: () => onOpenSection('squad'),
    },
    {
      id: 'tactics',
      label: 'Tactics',
      detail: hasSave ? activeShape : 'Shape & set pieces',
      icon: Shield,
      tone: 'text-indigo-600 dark:text-indigo-400 bg-indigo-500/15 border-indigo-500/30',
      onClick: () => onOpenSection('tactics'),
    },
    {
      id: 'transfers',
      label: 'Transfers',
      detail: 'Loans, deals & shortlist',
      icon: Briefcase,
      tone: 'text-amber-600 dark:text-amber-400 bg-amber-500/15 border-amber-500/30',
      onClick: () => onOpenSection('recruitment'),
    },
    {
      id: 'matches',
      label: 'Matches',
      detail: hasSave ? `${matchCount} logged` : 'Results & xG',
      icon: Trophy,
      tone: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/15 border-emerald-500/30',
      onClick: () => onOpenSection('matches'),
    },
    {
      id: 'staff',
      label: 'Staff',
      detail: hasSave ? `${staffCount} staff` : 'Coaches & scouts',
      icon: UserCheck,
      tone: 'text-sky-600 dark:text-sky-400 bg-sky-500/15 border-sky-500/30',
      onClick: () => onOpenSection('staff'),
    },
    {
      id: 'finances',
      label: 'Finances',
      detail: hasSave ? balance : 'Cash & wage cap',
      icon: Wallet,
      tone: 'text-amber-600 dark:text-amber-400 bg-amber-500/15 border-amber-500/30',
      onClick: () => onOpenSection('sync', 'finances'),
    },
    {
      id: 'journey',
      label: 'Save Journey',
      detail: hasJourneyReport ? 'AI briefing ready' : 'Compare saves',
      icon: History,
      tone: 'text-purple-600 dark:text-purple-400 bg-purple-500/15 border-purple-500/30',
      onClick: () => onOpenSection('sync', 'journey'),
    },
  ];

  return (
    <section
      aria-label="Club Home"
      className="md:hidden space-y-2.5 pb-2"
    >
      {/* Clean 2x2 Live Club Snapshot (replaces the old Club KPIs dropdown) */}
      {hasSave ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-2xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-semibold">
                Live Save · {saveDate}
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {clubName}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenSection('sync', 'analyst')}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shrink-0 cursor-pointer transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              Ask Analyst
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-w-0">
              <div className="text-2xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Standing
              </div>
              <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate mt-0.5">
                {leagueRecordLabel || '--'}
              </div>
              <div className="text-2xs text-slate-500 dark:text-slate-400 truncate">
                {leagueStandingSub || '--'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-w-0">
              <div className="text-2xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Next Match
              </div>
              <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                {nextFixture || '--'}
              </div>
              <div className="text-2xs text-slate-500 dark:text-slate-400 truncate">
                {activeShape}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-w-0">
              <div className="text-2xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Balance
              </div>
              <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate mt-0.5">
                {balance || '--'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-w-0">
              <div className="text-2xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Wage Bill
              </div>
              <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate mt-0.5">
                {wageSpend || '--'}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-emerald-500/30 bg-white dark:bg-slate-900 p-3 space-y-2.5">
          <div>
            <div className="text-2xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-semibold">
              Awaiting .fm Save
            </div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
              Import your FM27 save to unlock your club hub
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Decodes directly on your phone with zero fake data. Or jump straight into AI Analyst or the FM27 Playbook below.
            </p>
          </div>
          <button
            type="button"
            onClick={onQuickSync}
            className="w-full inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer transition-colors"
          >
            <Upload className="w-4 h-4 shrink-0" />
            Sync .fm Save
          </button>
        </div>
      )}

      {/* 2-Column 1-Tap Section Launcher Grid */}
      <div className="grid grid-cols-2 gap-2">
        {tiles.map((tile) => {
          const Icon = tile.icon;
          return (
            <button
              key={tile.id}
              type="button"
              onClick={tile.onClick}
              className="min-h-[56px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-500/40 px-2.5 py-2 flex items-center gap-2 text-left transition-colors cursor-pointer"
            >
              <span
                className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${tile.tone}`}
              >
                <Icon className="w-4 h-4 shrink-0" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-bold text-slate-900 dark:text-white truncate">
                  {tile.label}
                </span>
                <span className="block text-2xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {tile.detail}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Quick Tools Row: Knowledge Base, Share & Export, Data Quality */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={onOpenKnowledgeBase}
          className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 py-1.5 flex items-center justify-center gap-1.5 text-micro font-semibold text-slate-800 dark:text-slate-200 cursor-pointer transition-colors"
        >
          <BookOpen className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span className="truncate">Playbook KB</span>
        </button>
        <button
          type="button"
          onClick={onOpenShare}
          className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 py-1.5 flex items-center justify-center gap-1.5 text-micro font-semibold text-slate-800 dark:text-slate-200 cursor-pointer transition-colors"
        >
          <Share2 className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
          <span className="truncate">Share</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenSection('sync', 'quality')}
          className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 py-1.5 flex items-center justify-center gap-1.5 text-micro font-semibold text-slate-800 dark:text-slate-200 cursor-pointer transition-colors"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-sky-500 shrink-0" />
          <span className="truncate">Data Info</span>
        </button>
      </div>
    </section>
  );
};
