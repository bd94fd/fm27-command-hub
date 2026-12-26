import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, GitCompare } from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import { useCompareTrayActions, useCompareTrayTargets } from '../context/CompareTrayContext';
import { isTargetInCompareTray } from '../utils/compareTray';
import { feedback } from '../utils/feedbackBus';
import {
  buildCompareTargetFromSquadPlayer,
  resolveSquadPlayerUid,
} from '../utils/recruitmentHelpers';

interface CompareTrayToggleProps {
  player: PlayerRecord;
  clubName?: string | null;
  /** Compact icon-only form for narrow table cells. */
  iconOnly?: boolean;
  className?: string;
}

export const CompareTrayToggle: React.FC<CompareTrayToggleProps> = ({
  player,
  clubName,
  iconOnly = false,
  className = '',
}) => {
  const targets = useCompareTrayTargets();
  const { toggle } = useCompareTrayActions();
  const uid = useMemo(() => resolveSquadPlayerUid(player), [player]);
  const inTray = isTargetInCompareTray(targets, uid);
  const [showFullHint, setShowFullHint] = useState(false);
  const hintTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    },
    [],
  );

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const result = toggle(buildCompareTargetFromSquadPlayer(player, clubName));
    if (result !== 'full') return;
    feedback.info('Compare tray holds up to 3 players — remove one first.');
    setShowFullHint(true);
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setShowFullHint(false), 2000);
  };

  const label = inTray ? 'In Compare' : showFullHint ? 'Tray full' : '+ Compare';
  const iconOnlyAriaLabel = inTray
    ? `Remove ${player.name} from the compare tray`
    : showFullHint
      ? `Tray full — ${player.name} not added (3 players maximum)`
      : `Add ${player.name} to the compare tray`;
  const srContext = inTray
    ? ` — remove ${player.name} from the compare tray`
    : showFullHint
      ? ` — ${player.name} not added (3 players maximum)`
      : ` — add ${player.name} to the compare tray`;

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-pressed={inTray}
      aria-label={iconOnly ? iconOnlyAriaLabel : undefined}
      title={inTray ? 'Remove from compare tray' : 'Add to compare tray (3 players maximum)'}
      className={`inline-flex min-h-[44px] desktop-shell:min-h-[30px] min-w-[44px] desktop-shell:min-w-0 items-center justify-center gap-1 rounded-lg border px-2 py-1 type-meta font-semibold transition cursor-pointer shrink-0 ${
        inTray
          ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300 hover:bg-emerald-500/25'
          : 'bg-slate-100/80 dark:bg-slate-800/70 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500/45 hover:text-emerald-600 dark:hover:text-emerald-300'
      } ${className}`}
    >
      {inTray ? (
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <GitCompare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      {!iconOnly && (
        <>
          <span className="whitespace-nowrap">{label}</span>
          <span className="sr-only">{srContext}</span>
        </>
      )}
    </button>
  );
};
