import React from 'react';
import { PrimaryButton } from '../ui/PrimaryButton';
import { captureEvent } from '../../utils/telemetry';

export type SquadStatsNoticeMode = 'fast_sync' | 'preseason' | 'unavailable' | 'squad_view';

interface SquadStatsNoticeProps {
  showStatsNotice: boolean;
  statsNoticeMode: SquadStatsNoticeMode;
  onRequestFullSync?: () => void;
  onRequestImport?: () => void;
}

export const SquadStatsNotice: React.FC<SquadStatsNoticeProps> = ({
  showStatsNotice,
  statsNoticeMode,
  onRequestFullSync,
  onRequestImport,
}) => {
  const isSquadView = statsNoticeMode === 'squad_view';
  const recoveryAction = isSquadView ? (onRequestImport ?? onRequestFullSync) : onRequestFullSync;
  const showRecoveryButton =
    Boolean(recoveryAction) &&
    (statsNoticeMode === 'fast_sync' || statsNoticeMode === 'unavailable' || isSquadView);

  return (
    <>
      {showStatsNotice && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs leading-relaxed flex flex-wrap items-center justify-between gap-2 ${
            statsNoticeMode === 'preseason'
              ? 'border-sky-500/30 bg-sky-950/25 text-sky-200'
              : 'border-amber-500/35 bg-amber-950/25 text-amber-200'
          }`}
        >
          <div className="min-w-0 flex-1">
            {isSquadView ? (
              <>
                <strong>Squad View import active:</strong> Squad View exports include attributes and
                squad metadata without season match stats. Import a full <strong>.fm</strong> save
                in the <strong>Hub</strong> tab to populate appearances, ratings, goals, and xG.
              </>
            ) : statsNoticeMode === 'fast_sync' ? (
              <>
                <strong>Fast Sync mode active:</strong> Season match stats were skipped to keep
                mobile decoding fast. Run <strong>Full Sync</strong> in the <strong>Hub</strong> tab
                to populate appearances, ratings, goals, and xG.
              </>
            ) : statsNoticeMode === 'preseason' ? (
              <>
                <strong>Pre-season snapshot (0 competitive matches played):</strong> This save was
                loaded with Full Sync, and no competitive fixtures have been played yet this season.
                Appearances, ratings, goals, and xG will populate automatically after your first
                competitive match.
              </>
            ) : (
              <>
                <strong>Season match stats unavailable in this snapshot:</strong> Your save was
                loaded with Full Sync, but per-player season stats were not populated (incomplete
                save data from this import). Re-import in the <strong>Hub</strong> tab or check{' '}
                <strong>Data &amp; Save</strong> in Hub for details.
              </>
            )}
          </div>
          {showRecoveryButton && recoveryAction && (
            <PrimaryButton
              size="sm"
              onClick={() => {
                captureEvent('full_sync_cta_clicked', { source: 'squad_stats_notice' });
                recoveryAction();
              }}
              className="shrink-0"
            >
              {isSquadView ? 'Import Full Save' : 'Run Full Sync'}
            </PrimaryButton>
          )}
        </div>
      )}
    </>
  );
};
