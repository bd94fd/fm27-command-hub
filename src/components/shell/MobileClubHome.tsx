/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Live Mobile Club Home Dashboard (R80 + R93):
 * Because every section is already 1-tap in the sticky header strip (R92),
 * Home now surfaces live matchday & club intelligence pulled directly from
 * the decoded .fm save (zero fake data, zero duplicate menu tiles).
 */

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  ChevronRight,
  ClipboardCheck,
  MessageSquare,
  Share2,
  Sparkles,
  Trophy,
  Upload,
} from 'lucide-react';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HubPanel } from '../../utils/navigationUrl';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../../types/fm27';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import {
  buildMobileClubHomeSummary,
  buildTodayAdminTiles,
  type TodayAdminTile,
} from '../../utils/mobileClubHomeSummary';
import { CANONICAL_LABELS } from '../../utils/sectionLabels';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import { SectionHeading, type SectionHeadingLevel } from '../ui/SectionHeading';

export interface MobileClubHomeProps {
  headingLevel?: SectionHeadingLevel;
  clubName: string;
  saveDate: string;
  hasSave: boolean;
  hydrated: HydratedSaveState | null;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  staff: StaffRecord[];
  leagueRecordLabel: string;
  leagueStandingSub: string;
  nextFixture: string;
  balance: string;
  wageSpend: string;
  activeShape: string;
  onOpenSection: (tab: ActiveTab, hubPanel?: HubPanel) => void;
  onSelectPlayer: (player: PlayerRecord) => void;
  onAskAnalystPrompt: (prompt: string) => void;
  onQuickSync: () => void;
  onOpenKnowledgeBase: () => void;
  onOpenShare: () => void;
}

const ALERT_TONES = {
  rose: 'border-rose-500/35 bg-rose-950/20 text-rose-200',
  amber: 'border-amber-500/35 bg-amber-950/20 text-amber-200',
  sky: 'border-sky-500/35 bg-sky-950/20 text-sky-200',
  emerald: 'border-emerald-500/35 bg-emerald-950/20 text-emerald-200',
} as const;

const ALERT_ICON_TONES = {
  rose: 'text-rose-400',
  amber: 'text-amber-400',
  sky: 'text-sky-400',
  emerald: 'text-emerald-400',
} as const;

const FORM_BADGE_TONES = {
  W: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  D: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  L: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
} as const;

export const MobileClubHome: React.FC<MobileClubHomeProps> = ({
  headingLevel,
  clubName,
  saveDate,
  hasSave,
  hydrated,
  players,
  matches,
  staff,
  leagueRecordLabel,
  leagueStandingSub,
  nextFixture,
  balance,
  wageSpend,
  activeShape,
  onOpenSection,
  onSelectPlayer,
  onAskAnalystPrompt,
  onQuickSync,
  onOpenKnowledgeBase,
  onOpenShare,
}) => {
  const isCompactShell = useIsMobileViewport('compact');
  const resolvedHeadingLevel: SectionHeadingLevel = headingLevel ?? (isCompactShell ? 1 : 2);
  const summary = useMemo(
    () =>
      hasSave
        ? buildMobileClubHomeSummary({
            hydrated,
            players,
            matches,
            staff,
            saveDate,
          })
        : null,
    [hasSave, hydrated, players, matches, staff, saveDate],
  );

  return (
    <section aria-label="Club Home" className="desktop-shell:hidden space-y-2.5 pb-2">
      {/* 1. Live Club Snapshot (zero truncation on Wage Bill or Standing) */}
      {hasSave ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-2xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-semibold">
                Live Save · {saveDate}
              </div>
              <SectionHeading
                level={resolvedHeadingLevel}
                scale="page"
                className="text-slate-900 dark:text-white truncate"
              >
                {clubName}
              </SectionHeading>
            </div>
            <button
              type="button"
              onClick={() => onOpenSection('sync', 'analyst')}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 text-xs font-semibold shrink-0 cursor-pointer transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              Ask Analyst
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onOpenSection('matches')}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-w-0 text-left cursor-pointer hover:border-emerald-500/40 transition-colors"
            >
              <div className="text-2xs uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Standing
              </div>
              <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5 leading-snug">
                {leagueRecordLabel || '--'}
              </div>
              <div className="text-2xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                {leagueStandingSub || '--'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenSection('tactics')}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-w-0 text-left cursor-pointer hover:border-emerald-500/40 transition-colors"
            >
              <div className="text-2xs uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Active Tactic
              </div>
              <div className="text-xs font-bold text-indigo-700 dark:text-indigo-300 mt-0.5 leading-snug">
                {activeShape}
              </div>
              <div className="text-2xs text-slate-600 dark:text-slate-400 mt-0.5">
                {players.length} players · {staff.length} staff
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenSection('sync', 'finances')}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-w-0 text-left cursor-pointer hover:border-emerald-500/40 transition-colors"
            >
              <div className="text-2xs uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Balance
              </div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {balance || '--'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenSection('sync', 'finances')}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-w-0 text-left cursor-pointer hover:border-emerald-500/40 transition-colors"
            >
              <div className="text-2xs uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Wage Bill
              </div>
              {(() => {
                const raw = (wageSpend || '--').trim();
                const parenIdx = raw.indexOf(' (');
                if (parenIdx === -1) {
                  return (
                    <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5 leading-snug whitespace-nowrap truncate">
                      {raw}
                    </div>
                  );
                }
                const mainPart = raw.slice(0, parenIdx);
                const notePart = raw.slice(parenIdx + 1);
                return (
                  <div className="mt-0.5 space-y-0.5">
                    <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-snug whitespace-nowrap truncate">
                      {mainPart}
                    </div>
                    <div className="text-2xs font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap truncate">
                      {notePart}
                    </div>
                  </div>
                );
              })()}
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-emerald-500/30 bg-white dark:bg-slate-900 p-3.5 space-y-2.5">
          <div>
            <div className="text-2xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-semibold">
              Awaiting .fm Save
            </div>
            <SectionHeading
              level={resolvedHeadingLevel}
              scale="page"
              className="text-slate-900 dark:text-white mt-0.5"
            >
              Import your FM27 save to unlock your club briefing
            </SectionHeading>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Decodes directly on your phone with zero fake data. Use the top bar to open AI Analyst
              or the FM27 Playbook anytime.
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

      {/* 2. Next Match Briefing + Recent Competitive Form */}
      {hasSave &&
        (summary?.nextMatch ||
          (summary?.recentForm.length ?? 0) > 0 ||
          (nextFixture && nextFixture !== '--')) && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-2xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-semibold">
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {summary?.nextMatch
                      ? `Next Match · ${summary.nextMatch.dateLabel} · ${summary.nextMatch.venueLabel}`
                      : 'Next Match'}
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5 leading-snug">
                  {summary?.nextMatch ? summary.nextMatch.opponentName : nextFixture}
                </div>
                {summary?.nextMatch && (
                  <div className="text-micro text-slate-600 dark:text-slate-400 mt-0.5">
                    {summary.nextMatch.competition}
                    {summary.nextMatch.opponentStandingLabel
                      ? ` · ${summary.nextMatch.opponentStandingLabel}`
                      : ''}
                  </div>
                )}
              </div>
              {summary?.nextMatch && (
                <button
                  type="button"
                  onClick={() => onAskAnalystPrompt(summary.nextMatch!.suggestedPrompt)}
                  className="inline-flex items-center gap-1 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-800 dark:text-emerald-300 text-xs font-semibold shrink-0 cursor-pointer transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Match Plan</span>
                </button>
              )}
            </div>

            {summary && summary.recentForm.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenSection('matches')}
                className="w-full min-h-[36px] pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <span className="text-2xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 shrink-0">
                  Last {summary.recentForm.length}
                </span>
                <span className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {summary.recentForm.map((m) => (
                    <span
                      key={m.id}
                      title={`${m.date}: ${m.venue} vs ${m.opponent} (${m.score})`}
                      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-2xs font-bold tabular-nums shrink-0 ${FORM_BADGE_TONES[m.result]}`}
                    >
                      <span>{m.result}</span>
                      <span className="font-normal opacity-90">{m.score}</span>
                    </span>
                  ))}
                </span>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            )}
          </div>
        )}

      {/* 3. Manager Action Radar (live save alerts, 1-tap straight to the right screen) */}
      {hasSave && summary && summary.alerts.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Needs Attention
            </h2>
            <span className="text-2xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
              {summary.alerts.length} active
            </span>
          </div>
          <div className="space-y-1.5">
            {summary.alerts.map((alert) => (
              <button
                key={alert.id}
                type="button"
                onClick={() => onOpenSection(alert.tab, alert.hubPanel)}
                className={`w-full min-h-[44px] rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer transition-opacity hover:opacity-90 ${ALERT_TONES[alert.tone]}`}
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${ALERT_ICON_TONES[alert.tone]}`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold leading-tight">{alert.title}</div>
                    <div className="text-micro opacity-90 leading-snug line-clamp-2 mt-0.5">
                      {alert.detail}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 shrink-0 opacity-75" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. Top Season Performers (1-tap straight into Player Detail) */}
      {hasSave && summary && summary.topPerformers.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Top Form</span>
            </h2>
            <button
              type="button"
              onClick={() => onOpenSection('squad')}
              className="min-h-[36px] px-2 text-micro font-semibold text-emerald-700 dark:text-emerald-400 cursor-pointer"
            >
              Full Squad →
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {summary.topPerformers.map(({ player, ratingLabel, outputLabel }) => (
              <button
                key={player.id}
                type="button"
                onClick={() => onSelectPlayer(player)}
                className="w-full min-h-[44px] py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {player.name}
                  </div>
                  <div className="text-2xs text-slate-600 dark:text-slate-400 truncate">
                    {player.position} · {outputLabel}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="rounded-md bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 font-mono text-xs font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                    {ratingLabel}
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 5. Live Club Admin Tiles (Finances, Staff, Journey, Tactics) + Quick Tools */}
      {(() => {
        const adminTiles = buildTodayAdminTiles({
          hasSave,
          hydrated,
          staff,
          matches,
          balance,
          saveDate,
        });
        const tileIcon = (id: TodayAdminTile['id']) => {
          if (id === 'finances')
            return <Sparkles className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
          if (id === 'staff') return <Calendar className="w-3.5 h-3.5 text-sky-500 shrink-0" />;
          if (id === 'journey') return <Trophy className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
          return <ClipboardCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
        };
        const tileToneBorder = (tone: TodayAdminTile['tone']) => {
          if (tone === 'rose') return 'border-rose-500/35';
          if (tone === 'amber') return 'border-amber-500/35';
          return 'border-slate-200 dark:border-slate-800';
        };
        return (
          <div className="space-y-2" aria-label="Club sections">
            <div className="grid grid-cols-2 gap-2">
              {adminTiles.map((tile) => (
                <button
                  key={tile.id}
                  type="button"
                  onClick={() => onOpenSection(tile.tab, tile.hubPanel)}
                  className={`min-h-[60px] rounded-xl border ${tileToneBorder(tile.tone)} bg-white dark:bg-slate-900 p-2.5 text-left flex flex-col justify-between gap-1 cursor-pointer transition-colors hover:border-emerald-500/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 text-2xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 truncate">
                      {tileIcon(tile.id)}
                      <span className="truncate">{tile.label}</span>
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-slate-400 shrink-0"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                      {tile.headline}
                    </div>
                    <div className="text-2xs text-slate-600 dark:text-slate-400 truncate">
                      {tile.sublabel}
                    </div>
                  </div>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onOpenKnowledgeBase}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer transition-colors hover:border-emerald-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <BookOpen aria-hidden="true" className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="whitespace-nowrap">{CANONICAL_LABELS.knowledgeBase}</span>
              </button>
              <button
                type="button"
                onClick={onOpenShare}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer transition-colors hover:border-emerald-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <Share2 aria-hidden="true" className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span className="truncate">Share &amp; Export</span>
              </button>
            </div>
          </div>
        );
      })()}
    </section>
  );
};
