import React from 'react';
import { BookmarkPlus, ClipboardPlus, Download, Search } from 'lucide-react';
import { CompareTrayToggle } from './CompareTrayToggle';
import { MetricInfoPopover } from './MetricInfoPopover';
import { KpiStrip, KpiTile } from './KpiTile';
import { formatPlayerPressingSummary } from '../utils/clubGovernanceAndTactics';
import { MISSING_VALUE } from '../utils/formatting';
import type { PlayerRecord, ShortlistRecord } from '../types/fm27';
import type { PlayerCardAnalysis } from '../utils/playerCardAnalysis';
import type { CardIntelligenceSummary } from '../utils/cardIntelligenceEngine';

export interface PlayerQuickActionBarProps {
  player: PlayerRecord;
  isManagedClubPlayer: boolean;
  isTracked: boolean;
  shortlists: ShortlistRecord[];
  selectedShortlistId: string;
  onSelectShortlistId: (id: string) => void;
  exportFeedback: string | null;
  shortlistFeedback: string | null;
  onExportPng: () => void;
  onFindSimilar?: (player: PlayerRecord) => void;
  onToggleTrack?: (player: PlayerRecord) => void;
  onAddRecruitment: (player: PlayerRecord) => void;
  onShortlistAdd: () => void;
}

/**
 * Touch-friendly (44px on mobile) player action bar that wraps cleanly at 360px
 * without overflowing or bloating the sticky modal header.
 */
export const PlayerQuickActionBar: React.FC<PlayerQuickActionBarProps> = ({
  player,
  isManagedClubPlayer,
  isTracked,
  shortlists,
  selectedShortlistId,
  onSelectShortlistId,
  exportFeedback,
  shortlistFeedback,
  onExportPng,
  onFindSimilar,
  onToggleTrack,
  onAddRecruitment,
  onShortlistAdd,
}) => {
  return (
    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
      {onFindSimilar && (
        <button
          type="button"
          onClick={() => onFindSimilar(player)}
          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 px-3 sm:px-2.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer shrink-0"
          title={`Find similar replacements for ${player.name}`}
        >
          <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span>Find Similar</span>
        </button>
      )}

      <button
        type="button"
        onClick={onExportPng}
        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 hover:bg-slate-800 px-3 sm:px-2.5 py-1.5 text-xs font-medium text-slate-200 transition cursor-pointer shrink-0"
        title="Export 1-Click Shareable FM27 Player Card (PNG)"
      >
        <Download className="h-3.5 w-3.5 text-slate-400 shrink-0" />
        <span>{exportFeedback || 'Export PNG'}</span>
      </button>

      <CompareTrayToggle
        player={player}
        className="min-h-[44px] desktop-shell:min-h-[36px] px-3 sm:px-2.5 py-1.5 text-xs"
      />

      {!isManagedClubPlayer && (
        <button
          type="button"
          onClick={() => (onToggleTrack ? onToggleTrack(player) : onAddRecruitment(player))}
          className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 sm:px-2.5 py-1.5 text-xs font-medium transition cursor-pointer shrink-0 ${
            isTracked
              ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 text-emerald-300'
              : 'bg-slate-900/70 hover:bg-slate-800 border-slate-700 text-slate-200'
          }`}
        >
          <ClipboardPlus className="h-3.5 w-3.5 shrink-0" />
          <span>{isTracked ? '✓ Tracked' : '+ Track'}</span>
        </button>
      )}

      {shortlists.length > 0 && (
        <div className="flex items-center gap-1.5 min-w-0 basis-full sm:basis-auto flex-1 sm:flex-none">
          <select
            aria-label="Select shortlist"
            value={selectedShortlistId || shortlists[0]?.id || ''}
            onChange={(e) => onSelectShortlistId(e.target.value)}
            className="min-h-[44px] desktop-shell:min-h-[36px] min-w-[140px] flex-1 sm:flex-none sm:max-w-[160px] rounded-lg border border-slate-700 bg-slate-900/70 px-2.5 py-1 text-xs text-slate-200"
          >
            {shortlists.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onShortlistAdd}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900/70 hover:bg-slate-800 border border-slate-700 px-3 sm:px-2.5 py-1.5 text-xs font-medium text-slate-200 transition cursor-pointer shrink-0"
          >
            <BookmarkPlus className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span>{shortlistFeedback || 'Shortlist'}</span>
          </button>
        </div>
      )}
    </div>
  );
};

export interface PlayerOverviewKpiStripProps {
  player: PlayerRecord;
  analysis: PlayerCardAnalysis;
  cardIntel: CardIntelligenceSummary | null;
  durabilityBadgeClass: string;
}

/**
 * Compact 2x2 (mobile) / 4-column (desktop) at-a-glance snapshot bar at the top
 * of Player Card Overview so Android users immediately see Form, DNA, Role Fit,
 * and Durability without scrolling through text walls.
 */
export const PlayerOverviewKpiStrip: React.FC<PlayerOverviewKpiStripProps> = ({
  player,
  analysis,
  cardIntel,
  durabilityBadgeClass,
}) => {
  const hasPlayed = analysis.seasonProduction.hasPlayed;
  const ratingText =
    hasPlayed && player.rating !== null && player.rating > 0
      ? player.rating.toFixed(2)
      : MISSING_VALUE;
  const pressingText = formatPlayerPressingSummary(player);
  const seasonSub = hasPlayed
    ? `${player.apps} apps · ${player.goals}G ${player.assists}A${pressingText ? ` · Pr ${pressingText}` : ''}`
    : analysis.seasonProduction.mode === 'preseason_no_matches'
      ? 'Pre-season (0 apps)'
      : '0 competitive apps';

  const dnaPct = cardIntel ? cardIntel.dnaFitPct : analysis.clubDna.overallDnaScore;
  const bestIpPct = analysis.bestIpRole?.fitPct ?? null;
  const bestOopPct = analysis.bestOopRole?.fitPct ?? null;

  return (
    <KpiStrip columns={4} className="sm:grid-cols-4">
      <KpiTile
        size="compact"
        label="Season Rating"
        value={ratingText}
        valueClassName="text-emerald-300"
        sublabel={seasonSub}
      />
      <KpiTile
        size="compact"
        label="Club DNA Fit"
        badge={<MetricInfoPopover metricId="club_dna_fit" />}
        value={dnaPct !== null ? `${dnaPct}%` : MISSING_VALUE}
        valueClassName="text-sky-300"
        sublabel={analysis.clubDna.bestArchetypeLabel}
      />
      <KpiTile
        size="compact"
        label="Dual-Phase Fit"
        badge={<MetricInfoPopover metricId="role_fit_vs_stars" />}
        value={
          <>
            {bestIpPct !== null ? `${bestIpPct}%` : MISSING_VALUE}
            <span className="text-xs font-normal text-slate-400"> / </span>
            <span className="text-sky-300">
              {bestOopPct !== null ? `${bestOopPct}%` : MISSING_VALUE}
            </span>
          </>
        }
        valueClassName="text-white"
        sublabel="IP / OOP natural fit"
      />
      <KpiTile
        size="compact"
        label="Durability"
        badge={<MetricInfoPopover metricId="durability" />}
        value={
          <>
            {analysis.physical.durability.stamina ?? MISSING_VALUE}
            <span className="text-xs font-normal text-slate-400"> / </span>
            {analysis.physical.durability.naturalFitness ?? MISSING_VALUE}
          </>
        }
        valueClassName="text-slate-100"
        sublabel={
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <span className="truncate" title="Stamina / Nat Fit">
              Stamina / Nat Fit
            </span>
            <span
              className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold shrink-0 whitespace-nowrap ${durabilityBadgeClass}`}
            >
              {analysis.physical.durability.tier}
            </span>
          </div>
        }
      />
    </KpiStrip>
  );
};
