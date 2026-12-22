import React from 'react';
import { PrimaryButton } from '../ui/PrimaryButton';
import { captureEvent } from '../../utils/telemetry';

interface SquadStatsNoticeProps {
  showStatsNotice: boolean;
  statsNoticeMode: 'fast_sync' | 'preseason' | 'unavailable';
  onRequestFullSync?: () => void;
}

export const SquadStatsNotice: React.FC<SquadStatsNoticeProps> = ({
  showStatsNotice,
  statsNoticeMode,
  onRequestFullSync,
}) => {
  const showRecoveryButton =
    Boolean(onRequestFullSync) &&
    (statsNoticeMode === 'fast_sync' || statsNoticeMode === 'unavailable');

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
            {statsNoticeMode === 'fast_sync' ? (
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
          {showRecoveryButton && onRequestFullSync && (
            <PrimaryButton
              size="sm"
              onClick={() => {
                captureEvent('full_sync_cta_clicked', { source: 'squad_stats_notice' });
                onRequestFullSync();
              }}
              className="shrink-0"
            >
              Run Full Sync
            </PrimaryButton>
          )}
        </div>
      )}
    </>
  );
};
