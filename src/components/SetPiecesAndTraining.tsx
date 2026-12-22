import React, { useMemo, useRef, useState } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { Crosshair, Download, Shield, Upload } from 'lucide-react';
import { EmptyStatePanel } from './EmptyStatePanel';
import { DataTable } from './DataTable';
import { OverlayBoundary } from './LazyBoundary';
import { MobileViewLensPicker, type MobileViewLensOption } from './mobile/MobileViewLensPicker';
import type { ImportedRoutineErrorState } from './SetPieceImportAuditDrawer';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { PrimaryButton } from './ui/PrimaryButton';
import { EMPTY_STATES } from '../utils/emptyStateCopy';
import { PlayerRecord, SetPieceHubGroup, SetPiecePhase, SetPieceRoutine } from '../types/fm27';
import { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { buildDynamicSetPieceRoutines } from '../utils/fmSyncEngine';
import { MISSING_VALUE } from '../utils/formatting';
import {
  decodeSetPiecesByCategory,
  formatDecodedSetPiecesForCategory,
  formatDecodedSetPiecesSummary,
} from '../utils/trainingPlanner';
import type { ImportedRoutineAuditResult } from '../utils/fmfSetPieceExporter';
import { feedback } from '../utils/feedbackBus';
import type { DecodedMentoringGroup } from '../utils/mentoringOptimizer';

const MAX_FMF_ARCHIVE_BYTES = 2 * 1024 * 1024;

const SetPieceImportAuditDrawer = createRetryableLazy(() =>
  import('./SetPieceImportAuditDrawer').then((m) => ({ default: m.SetPieceImportAuditDrawer })),
);

interface SetPiecesAndTrainingProps {
  players: PlayerRecord[];
  allPlayers?: PlayerRecord[];
  mentoringGroups?: DecodedMentoringGroup[];
  setPieces?: Record<string, unknown> | null;
  saveDate: string;
  upcomingFixtures: DecodedFmSavePayload['upcomingFixtures'];
  clubName: string;
  onRequestImport?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  onAskAnalyst?: (prompt: string) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
}

const CATEGORY_OPTIONS: readonly MobileViewLensOption<SetPieceHubGroup>[] = [
  {
    id: 'corners',
    label: 'Corners',
    detail: 'Attacking & defending corner routines',
  },
  {
    id: 'free_kicks',
    label: 'Free Kicks',
    detail: 'Direct, wide, and indirect routines',
  },
  {
    id: 'throw_ins',
    label: 'Throw-ins',
    detail: 'Attacking & defending throw-in routines',
  },
  { id: 'penalties', label: 'Penalties', detail: 'Penalty taker ladder synced with Matchday' },
];

interface SpecialistRow {
  rankLabel: string;
  name: string;
  metrics: string;
}

interface SpecialistCardSpec {
  title: string;
  badge: string;
  tone: 'positive' | 'info' | 'neutral';
  rows: SpecialistRow[];
}

const toRows = <T extends { name: string }>(
  items: T[],
  limit: number,
  rankFn: (item: T, idx: number) => string,
  metricsFn: (item: T) => string,
): SpecialistRow[] =>
  items.slice(0, limit).map((item, idx) => ({
    rankLabel: rankFn(item, idx),
    name: item.name,
    metrics: metricsFn(item),
  }));

export const SetPiecesAndTraining: React.FC<SetPiecesAndTrainingProps> = ({
  players,
  setPieces = null,
  clubName,
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
}) => {
  const decodedSetPiecesLine = useMemo(() => formatDecodedSetPiecesSummary(setPieces), [setPieces]);
  const decodedByCategory = useMemo(() => decodeSetPiecesByCategory(setPieces), [setPieces]);
  const setPieceSummary = useMemo(() => buildDynamicSetPieceRoutines(players), [players]);

  const [activeCategory, setActiveCategory] = useState<SetPieceHubGroup>('corners');
  const [activePhase, setActivePhase] = useState<SetPiecePhase>('attacking');
  const [selectedRoutineByKey, setSelectedRoutineByKey] = useState<Record<string, string>>({});
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [importedAudit, setImportedAudit] = useState<ImportedRoutineAuditResult | null>(null);
  const [importError, setImportError] = useState<ImportedRoutineErrorState | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  if (players.length === 0) {
    return (
      <EmptyStatePanel
        copy={EMPTY_STATES.setpieces}
        onRequestImport={onRequestImport}
        onTrySampleClub={onTrySampleClub}
        isLoadingSampleClub={isLoadingSampleClub}
        isColdStartHydrated={isColdStartHydrated}
        icon={<Crosshair className="h-5 w-5" />}
      />
    );
  }

  const displayClub =
    clubName && clubName !== '--' && clubName !== 'Awaiting .fm Save' ? clubName : 'Managed Club';

  const filteredRoutines: SetPieceRoutine[] =
    activeCategory === 'penalties'
      ? []
      : setPieceSummary.routines.filter(
          (r) => r.hubGroup === activeCategory && r.phase === activePhase,
        );

  const selectionKey = `${activeCategory}:${activePhase}`;
  const preferredId = selectedRoutineByKey[selectionKey];
  const activeRoutine =
    filteredRoutines.find((r) => r.id === preferredId) || filteredRoutines[0] || null;

  const categoryDecodedLine =
    formatDecodedSetPiecesForCategory(decodedByCategory, activeCategory) || decodedSetPiecesLine;

  const activeCategoryLabel =
    CATEGORY_OPTIONS.find((o) => o.id === activeCategory)?.label ?? 'Corners';

  const specialistCards: SpecialistCardSpec[] = (() => {
    const s = setPieceSummary;
    const fmt = (value: number | null) => (value !== null ? String(value) : MISSING_VALUE);
    const rankNum = (i: { rank: number }) => String(i.rank);
    const penMetrics = (i: (typeof s.penaltyTakers)[number]) =>
      `Pen ${fmt(i.penalties)} · Cmp ${fmt(i.composure)} · Fin ${fmt(i.finishing)}`;
    const aerialRows = (n: number) =>
      toRows(
        s.aerialThreats,
        n,
        rankNum,
        (i) => `JR ${fmt(i.jumpingReach)} · Hdr ${fmt(i.heading)} · Brv ${fmt(i.bravery)}`,
      );
    const markerRows = () =>
      toRows(
        s.defensiveMarkers,
        3,
        rankNum,
        (i) => `Mrk ${fmt(i.marking)} · Pos ${fmt(i.positioning)} · JR ${fmt(i.jumpingReach)}`,
      );
    const recoveryRows = (n: number) =>
      toRows(
        s.recoveryDefenders,
        n,
        (_, idx) => `D${idx + 1}`,
        (i) => `Pac ${fmt(i.pace)} · Acc ${fmt(i.acceleration)} · Tck ${fmt(i.tackling)}`,
      );

    if (activeCategory === 'corners') {
      return [
        {
          title: 'Aerial Box Targets',
          badge: 'JR + HDR',
          tone: 'positive',
          rows: toRows(
            s.aerialThreats,
            4,
            (i) => `A${i.rank}`,
            (i) => `JR ${fmt(i.jumpingReach)} · Hdr ${fmt(i.heading)}`,
          ),
        },
        {
          title: 'Corner Takers (L / R)',
          badge: 'INSWING',
          tone: 'info',
          rows: [
            ...toRows(
              s.leftFootTakers,
              2,
              () => 'L',
              (i) => `Cor ${fmt(i.corners)} · Cro ${fmt(i.crossing)} · Tec ${fmt(i.technique)}`,
            ),
            ...toRows(
              s.rightFootTakers,
              2,
              () => 'R',
              (i) => `Cor ${fmt(i.corners)} · Cro ${fmt(i.crossing)} · Tec ${fmt(i.technique)}`,
            ),
          ],
        },
        {
          title: 'Fast Recovery Defenders',
          badge: 'REST DEF',
          tone: 'neutral',
          rows: recoveryRows(4),
        },
      ];
    }

    if (activeCategory === 'free_kicks') {
      return [
        {
          title: 'Direct Free Kick Takers',
          badge: 'TOP 3',
          tone: 'positive',
          rows: toRows(
            s.directFreeKickTakers,
            3,
            rankNum,
            (i) => `FK ${fmt(i.freeKicks)} · Tec ${fmt(i.technique)} · LSh ${fmt(i.longShots)}`,
          ),
        },
        {
          title: 'Wide Delivery Takers',
          badge: 'IN / OUT',
          tone: 'info',
          rows: toRows(
            s.wideFreeKickTakers,
            3,
            rankNum,
            (i) => `FK ${fmt(i.freeKicks)} · Cro ${fmt(i.crossing)} · Pas ${fmt(i.passing)}`,
          ),
        },
        {
          title: activePhase === 'defending' ? 'Set-Piece Markers' : 'Aerial Box Targets',
          badge: activePhase === 'defending' ? 'MARKING' : 'FAR POST',
          tone: 'neutral',
          rows: activePhase === 'defending' ? markerRows() : aerialRows(3),
        },
      ];
    }

    if (activeCategory === 'throw_ins') {
      return [
        {
          title: 'Long Throw Specialists',
          badge: 'LONG THROW',
          tone: 'positive',
          rows: toRows(
            s.longThrowTakers,
            3,
            rankNum,
            (i) => `LTh ${fmt(i.longThrows)} · Str ${fmt(i.strength)} · Bal ${fmt(i.balance)}`,
          ),
        },
        {
          title: 'Aerial Box Targets',
          badge: 'FLICK-ON',
          tone: 'info',
          rows: aerialRows(3),
        },
        {
          title: activePhase === 'defending' ? 'Touchline Markers' : 'Rest Defence Cover',
          badge: activePhase === 'defending' ? 'LOCKDOWN' : 'RECOVERY',
          tone: 'neutral',
          rows: activePhase === 'defending' ? markerRows() : recoveryRows(3),
        },
      ];
    }

    const topPen = s.penaltyTakers.slice(0, 3);
    const backupPen = s.penaltyTakers.slice(3, 6);
    const composureSorted = [...s.penaltyTakers].sort(
      (a, b) =>
        (b.composure ?? -1) - (a.composure ?? -1) || (b.penalties ?? -1) - (a.penalties ?? -1),
    );

    return [
      {
        title: 'Primary Penalty Takers',
        badge: 'TOP 3',
        tone: 'positive',
        rows: toRows(topPen, 3, rankNum, penMetrics),
      },
      {
        title: 'Shootout Backups',
        badge: '4TH - 6TH',
        tone: 'info',
        rows: toRows(backupPen.length > 0 ? backupPen : topPen, 3, rankNum, penMetrics),
      },
      {
        title: 'Highest Composure',
        badge: 'PRESSURE',
        tone: 'neutral',
        rows: toRows(
          composureSorted,
          3,
          (_, idx) => String(idx + 1),
          (i) => `Cmp ${fmt(i.composure)} · Pen ${fmt(i.penalties)} · Fin ${fmt(i.finishing)}`,
        ),
      },
    ];
  })();

  const handleExportRoutine = async (routine: SetPieceRoutine) => {
    try {
      const { serializeSetPieceRoutineFmf, triggerFmfDownload } =
        await import('../utils/fmfSetPieceExporter');
      const file = serializeSetPieceRoutineFmf(routine, displayClub);
      triggerFmfDownload(file.filename, file.bytes);
      feedback.success(
        `Exported ${file.filename} (${file.extension}) — copy it into your Football Manager set pieces folder to load in-game.`,
      );
    } catch {
      feedback.error(
        'Could not load the set-piece export module. Check your connection and try again.',
      );
    }
  };

  const handleExportAllPack = async () => {
    try {
      const { serializeSetPiecePackFmf, triggerFmfDownload } =
        await import('../utils/fmfSetPieceExporter');
      const pack = serializeSetPiecePackFmf(setPieceSummary.routines, displayClub);
      triggerFmfDownload(pack.filename, pack.bytes);
      feedback.success(
        `Exported ${pack.filename} (${pack.entries.length} calibrated routines across all 10 categories) — copy it into your Football Manager set pieces folder to load in-game.`,
      );
    } catch {
      feedback.error(
        'Could not load the set-piece export module. Check your connection and try again.',
      );
    }
  };

  const handleRequestRoutineImport = () => {
    importFileInputRef.current?.click();
  };

  const handleImportRoutineFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > MAX_FMF_ARCHIVE_BYTES) {
      setImportedAudit(null);
      setImportError({
        filename: file.name,
        message: `This file is larger than the ${Math.round(MAX_FMF_ARCHIVE_BYTES / (1024 * 1024))} MB set-piece import limit. Choose a standard FM27 routine or pack file.`,
      });
      setAuditDrawerOpen(true);
      return;
    }

    let codec: typeof import('../utils/fmfSetPieceExporter');
    try {
      codec = await import('../utils/fmfSetPieceExporter');
    } catch {
      feedback.error(
        'Could not load the set-piece import module. Check your connection and try again.',
      );
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const decoded = codec.parseFmfV8Archive(new Uint8Array(buffer));
      const auditResult = codec.auditImportedFmfRoutine(decoded, players, file.name);
      setImportError(null);
      setImportedAudit(auditResult);
      setAuditDrawerOpen(true);
      const isPackImport = auditResult.archive.isPack || auditResult.routines.length > 1;
      if (isPackImport) {
        const routineCount = auditResult.routines.length;
        const routineWord = routineCount === 1 ? 'routine' : 'routines';
        const errorSuffix =
          auditResult.entryErrors.length > 0
            ? `; ${auditResult.entryErrors.length} could not be read`
            : '';
        feedback.success(
          `Audited ${routineCount} ${routineWord} from ${file.name} (${auditResult.totalMatchedCount}/${auditResult.totalPackSlots} slots matched${errorSuffix})`,
        );
      } else {
        feedback.success(
          `Audited ${file.name} (${auditResult.matchedCount}/${auditResult.totalSlots} slots matched)`,
        );
      }
    } catch (error) {
      const message = codec.formatFmfImportError(error);
      setImportedAudit(null);
      setImportError({
        filename: file.name,
        message,
      });
      setAuditDrawerOpen(true);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* 1. Category Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {/* Mobile (< md): Lens picker so there is at most one visible tablist on mobile */}
          <MobileViewLensPicker
            options={CATEGORY_OPTIONS}
            activeId={activeCategory}
            onChange={setActiveCategory}
            prefix="Category"
            dialogTitle="Set Piece Category"
            dialogSubtitle="Switch between Corners, Free Kicks, Throw-ins, and Penalties"
            className="md:hidden"
          />

          {/* Desktop (md+): Compact category filter group */}
          <div
            role="group"
            aria-label="Set Piece Categories"
            className="hidden md:inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800"
          >
            {CATEGORY_OPTIONS.map((opt) => {
              const isActive = opt.id === activeCategory;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setActiveCategory(opt.id)}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-3 py-1 rounded-md border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isActive
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeCategory !== 'penalties' && (
            <div
              role="group"
              aria-label="Phase toggle"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800"
            >
              {(['attacking', 'defending'] as const).map((phase) => {
                const isActive = activePhase === phase;
                return (
                  <button
                    key={phase}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setActivePhase(phase)}
                    className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      isActive
                        ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 border border-slate-200 dark:border-slate-700 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {phase === 'attacking' ? 'Attacking' : 'Defending'}
                  </button>
                );
              })}
            </div>
          )}

          <input
            ref={importFileInputRef}
            type="file"
            accept=".acspr,.dcspr,.afkspr,.dfkspr,.tispr,.fmf"
            onChange={handleImportRoutineFile}
            aria-label="Import FM27 set-piece routine file"
            className="sr-only"
          />

          <button
            type="button"
            onClick={handleRequestRoutineImport}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Upload
              className="h-4 w-4 text-slate-600 dark:text-slate-300 shrink-0"
              aria-hidden="true"
            />
            <span>Import Routine (.fmf)</span>
          </button>

          <button
            type="button"
            onClick={handleExportAllPack}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Download
              className="h-4 w-4 text-slate-600 dark:text-slate-300 shrink-0"
              aria-hidden="true"
            />
            <span>Export All Pack (.fmf)</span>
          </button>
        </div>
      </div>

      {/* 2. Compact Decoded Save Banner */}
      {categoryDecodedLine && (
        <div className="w-full rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 border-l-4 border-l-sky-500 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Shield
              className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0"
              aria-hidden="true"
            />
            <span className="font-semibold text-sky-700 dark:text-sky-400">
              Saved Set Pieces · {activeCategoryLabel}
            </span>
            <span className="text-slate-400 dark:text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-slate-700 dark:text-slate-200 break-words">
              {categoryDecodedLine}
            </span>
          </div>
          {decodedByCategory && (
            <span className="font-mono type-meta text-slate-600 dark:text-slate-400">
              {decodedByCategory.totalRoutines} routines · {decodedByCategory.totalSlots} active
              slots
            </span>
          )}
        </div>
      )}

      {/* 3. Contextual Specialist Cards */}
      <div className="space-y-4 sm:space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {specialistCards.map((card) => (
            <article
              key={card.title}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <SectionHeading
                  level={2}
                  scale="section"
                  className="text-slate-900 dark:text-slate-100"
                >
                  {card.title}
                </SectionHeading>
                <StatusBadge tone={card.tone} size="xs">
                  {card.badge}
                </StatusBadge>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {card.rows.map((row, idx) => (
                  <div
                    key={`${row.rankLabel}-${row.name}-${idx}`}
                    className="py-2 first:pt-1 last:pb-0 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-mono font-bold w-6 shrink-0 tabular-nums ${
                          idx === 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {row.rankLabel}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {row.name}
                      </span>
                    </div>
                    <span className="font-mono type-meta text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/70 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 shrink-0 tabular-nums">
                      {row.metrics}
                    </span>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>

        {/* 4. Main Routine Card or Penalty Taker Ladder */}
        {activeCategory === 'penalties' ? (
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900/70">
              <div>
                <SectionHeading
                  level={2}
                  scale="section"
                  className="text-slate-900 dark:text-slate-100"
                >
                  {displayClub} · Penalty Taker Ladder (Synced with Matchday)
                </SectionHeading>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Ranked strictly from visible FM27 attributes (Penalties, Composure, Finishing,
                  Technique) and shared directly with the Matchday Companion checklist.
                </p>
              </div>
              <StatusBadge tone="positive" size="sm">
                #1 {setPieceSummary.penaltyTakers[0]?.name ?? 'Unassigned'}
              </StatusBadge>
            </div>

            <div className="p-4">
              <div
                className="md:hidden space-y-2.5"
                role="region"
                aria-label="Penalty taker ladder"
              >
                {setPieceSummary.penaltyTakers.map((taker) => (
                  <article
                    key={taker.playerId}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        #{taker.rank}
                      </span>
                      <span className="text-xs text-slate-600 dark:text-slate-400">
                        {taker.position}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {taker.name}
                    </div>
                    <div className="font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                      Pen {taker.penalties} · Cmp {taker.composure} · Fin {taker.finishing}
                    </div>
                  </article>
                ))}
              </div>

              <div className="hidden md:block">
                <DataTable
                  label="Penalty taker ladder"
                  containerClassName="overflow-x-auto overflow-y-auto max-h-96 rounded-lg border border-slate-200 dark:border-slate-800"
                  rows={setPieceSummary.penaltyTakers}
                  getRowKey={(t) => t.playerId}
                  rowClassName="hover:bg-slate-50 dark:hover:bg-slate-800/70"
                  columns={[
                    {
                      id: 'rank',
                      header: 'Order',
                      align: 'left',
                      numeric: true,
                      cellClassName:
                        'font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap',
                      render: (t) => `#${t.rank}`,
                    },
                    {
                      id: 'player',
                      header: 'Penalty Taker',
                      align: 'left',
                      cellClassName:
                        'font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap',
                      render: (t) => t.name,
                    },
                    {
                      id: 'position',
                      header: 'Position',
                      align: 'left',
                      cellClassName: 'text-slate-600 dark:text-slate-400 whitespace-nowrap',
                      render: (t) => t.position,
                    },
                    {
                      id: 'penalties',
                      header: 'Penalties',
                      align: 'right',
                      numeric: true,
                      cellClassName: 'font-mono font-semibold text-slate-900 dark:text-slate-100',
                      render: (t) => t.penalties,
                    },
                    {
                      id: 'composure',
                      header: 'Composure',
                      align: 'right',
                      numeric: true,
                      cellClassName: 'font-mono text-slate-700 dark:text-slate-300',
                      render: (t) => t.composure,
                    },
                    {
                      id: 'finishing',
                      header: 'Finishing',
                      align: 'right',
                      numeric: true,
                      cellClassName: 'font-mono text-slate-700 dark:text-slate-300',
                      render: (t) => t.finishing,
                    },
                  ]}
                />
              </div>
            </div>
          </section>
        ) : (
          activeRoutine && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              {/* Card Header */}
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900/70">
                <div className="flex flex-wrap items-center gap-3 min-w-0">
                  <SectionHeading
                    level={2}
                    scale="section"
                    className="text-slate-900 dark:text-slate-100"
                  >
                    {displayClub} · {activeRoutine.name.split('—')[0]?.trim() || activeRoutine.name}
                  </SectionHeading>

                  {filteredRoutines.length > 1 && (
                    <div
                      role="group"
                      aria-label="Sub-routine switcher"
                      className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
                    >
                      {filteredRoutines.map((routine) => {
                        const isActive = activeRoutine.id === routine.id;
                        return (
                          <button
                            key={routine.id}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() =>
                              setSelectedRoutineByKey((prev) => ({
                                ...prev,
                                [selectionKey]: routine.id,
                              }))
                            }
                            className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              isActive
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                : 'border-transparent text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                            }`}
                          >
                            <span>
                              {routine.subType ||
                                routine.name.split('—')[1]?.trim() ||
                                routine.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <PrimaryButton
                  onClick={() => handleExportRoutine(activeRoutine)}
                  className="gap-2 flex-wrap max-w-full whitespace-normal sm:whitespace-nowrap text-center"
                >
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Export Routine</span>
                  {activeRoutine.fmfExtension && (
                    <span className="font-mono type-meta bg-slate-900/95 text-emerald-300 px-1.5 py-0.5 rounded-md">
                      {activeRoutine.fmfExtension}
                    </span>
                  )}
                </PrimaryButton>
              </div>

              {/* 5. 2-Column Split Inside Routine Card */}
              <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
                <aside className="lg:col-span-4 p-4 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <div>
                      <span className="type-meta uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        Active Routine
                      </span>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {activeRoutine.name.split('—')[1]?.trim() || activeRoutine.name}
                      </p>
                    </div>
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                      <span className="type-meta text-slate-600 dark:text-slate-400">Delivery</span>
                      <p className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                        {activeRoutine.delivery}
                      </p>
                    </div>
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs space-y-2">
                      <div>
                        <span className="text-slate-600 dark:text-slate-400">
                          Left Flank Taker:
                        </span>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 break-words">
                          {activeRoutine.leftTaker}
                        </div>
                      </div>
                      <div>
                        <span className="text-slate-600 dark:text-slate-400">
                          Right Flank Taker:
                        </span>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 break-words">
                          {activeRoutine.rightTaker}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1">
                    <div className="flex items-center gap-1.5 text-sky-700 dark:text-sky-400">
                      <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="text-xs font-semibold">Calibration Note</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {activeRoutine.auditNote}
                    </p>
                  </div>
                </aside>

                <div className="md:hidden space-y-2.5">
                  <div role="region" aria-label="Set-piece assignments" className="space-y-2.5">
                    {activeRoutine.assignments.map((a) => (
                      <article
                        key={a.code}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                            {a.code}
                          </span>
                          <span className="text-xs text-slate-600 dark:text-slate-400 text-right">
                            {a.role}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-slate-100 break-words">
                          {a.player}
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed break-words">
                          {a.instruction}
                        </p>
                      </article>
                    ))}
                  </div>
                </div>

                <div className="hidden md:block lg:col-span-8">
                  <DataTable
                    label="Set-piece assignments"
                    containerClassName="overflow-x-auto overflow-y-auto max-h-96 rounded-lg border border-slate-200 dark:border-slate-800"
                    rows={activeRoutine.assignments}
                    getRowKey={(a) => a.code}
                    rowClassName="hover:bg-slate-50 dark:hover:bg-slate-800/70"
                    columns={[
                      {
                        id: 'slot',
                        header: 'Slot',
                        align: 'left',
                        numeric: true,
                        cellClassName:
                          'font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap',
                        render: (a) => a.code,
                      },
                      {
                        id: 'bucket',
                        header: 'Role Group',
                        align: 'left',
                        cellClassName:
                          'text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums',
                        render: (a) => a.role,
                      },
                      {
                        id: 'specialist',
                        header: 'Assigned Specialist',
                        align: 'left',
                        cellClassName:
                          'font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums',
                        render: (a) => a.player,
                      },
                      {
                        id: 'instruction',
                        header: 'Exact FM27 Instruction',
                        align: 'left',
                        numeric: true,
                        cellClassName: 'text-slate-700 dark:text-slate-300',
                        render: (a) => a.instruction,
                      },
                    ]}
                  />
                </div>
              </div>
            </section>
          )
        )}
      </div>
      {auditDrawerOpen && (
        <OverlayBoundary
          scopeLabel="Imported Routine Audit"
          size="drawer"
          onClose={() => setAuditDrawerOpen(false)}
        >
          <SetPieceImportAuditDrawer
            open={auditDrawerOpen}
            audit={importedAudit}
            error={importError}
            clubName={displayClub}
            onClose={() => setAuditDrawerOpen(false)}
            onImportAnother={handleRequestRoutineImport}
          />
        </OverlayBoundary>
      )}
    </div>
  );
};
