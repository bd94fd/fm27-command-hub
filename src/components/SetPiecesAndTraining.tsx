import React, { useMemo, useState } from 'react';
import { Crosshair } from 'lucide-react';
import { EmptyStatePanel } from './EmptyStatePanel';
import { DataTable } from './DataTable';
import { EMPTY_STATES } from '../utils/emptyStateCopy';
import { PlayerRecord } from '../types/fm27';
import { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { buildDynamicSetPieceRoutines } from '../utils/fmSyncEngine';
import { formatDecodedSetPiecesSummary } from '../utils/trainingPlanner';
import type { DecodedMentoringGroup } from '../utils/mentoringOptimizer';

interface SetPiecesAndTrainingProps {
  players: PlayerRecord[];
  allPlayers?: PlayerRecord[];
  mentoringGroups?: DecodedMentoringGroup[];
  setPieces?: Record<string, unknown> | null;
  saveDate: string;
  upcomingFixtures: DecodedFmSavePayload['upcomingFixtures'];
  clubName: string;
  onRequestImport?: () => void;
  onAskAnalyst?: (prompt: string) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
}

export const SetPiecesAndTraining: React.FC<SetPiecesAndTrainingProps> = ({
  players,
  setPieces = null,
  clubName,
  onRequestImport,
}) => {
  const decodedSetPiecesLine = useMemo(
    () => formatDecodedSetPiecesSummary(setPieces),
    [setPieces]
  );
  const setPieceSummary = buildDynamicSetPieceRoutines(players);

  const [activeRoutineId, setActiveRoutineId] =
    useState<string>('routine-2-centre');

  if (players.length === 0) {
    return (
      <EmptyStatePanel
        copy={EMPTY_STATES.setpieces}
        onRequestImport={onRequestImport}
        icon={<Crosshair className="h-5 w-5" />}
      />
    );
  }

  const routines = setPieceSummary.routines;
  const activeRoutine =
    routines.find((r) => r.id === activeRoutineId) || routines[0];
  const displayClub =
    clubName && clubName !== '--' && clubName !== 'Awaiting .fm Save'
      ? clubName
      : 'Managed Club';

  return (
    <div className="space-y-6 sm:space-y-8">
      {decodedSetPiecesLine && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-3 py-2 text-xs text-slate-700 dark:text-slate-300">
          <span className="font-mono text-2xs uppercase tracking-wider text-violet-600 dark:text-violet-400 font-semibold">
            Saved Set Pieces
          </span>
          <span className="text-slate-600 dark:text-slate-300">{decodedSetPiecesLine}</span>
        </div>
      )}
      {/* Dynamic Set-Piece Specialist Rankings (Aerial Threats, L/R Takers, Recovery Defenders) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
          <div className="text-xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            1. Top Aerial Threats (JR + Hdr)
          </div>
          <div className="space-y-1.5 text-xs">
            {setPieceSummary.aerialThreats.slice(0, 5).map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-2"
              >
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  A{item.rank}. {item.name}
                </span>
                <span className="font-mono text-micro text-emerald-600 dark:text-emerald-400 shrink-0">
                  JR {item.jumpingReach} · Hdr {item.heading}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
          <div className="text-xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            2. Left-Footed Takers (Right Corner)
          </div>
          <div className="space-y-1.5 text-xs">
            {setPieceSummary.leftFootTakers.map((item, idx) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-2"
              >
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {idx + 1}. {item.name}
                </span>
                <span className="font-mono text-micro text-slate-600 dark:text-slate-400 shrink-0">
                  Cor {item.corners} · Cro {item.crossing} · Tec{' '}
                  {item.technique}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
          <div className="text-xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            3. Right-Footed Takers (Left Corner)
          </div>
          <div className="space-y-1.5 text-xs">
            {setPieceSummary.rightFootTakers.map((item, idx) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-2"
              >
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {idx + 1}. {item.name}
                </span>
                <span className="font-mono text-micro text-slate-600 dark:text-slate-400 shrink-0">
                  Cor {item.corners} · Cro {item.crossing} · Tec{' '}
                  {item.technique}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
          <div className="text-xs font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            4. Fast Recovery Defenders (Pac + Acc)
          </div>
          <div className="space-y-1.5 text-xs">
            {setPieceSummary.recoveryDefenders.map((item, idx) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-2"
              >
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  D{idx + 1}. {item.name}
                </span>
                <span className="font-mono text-micro text-slate-600 dark:text-slate-400 shrink-0">
                  Pac {item.pace} · Acc {item.acceleration} · Tck{' '}
                  {item.tackling}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Calibrated Set-Piece Routines Built from Imported Squad */}
      {activeRoutine && (
        <div className="p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {displayClub} · Calibrated FM27 Set-Piece Routines (Auto-Built
                from Squad Attributes)
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Inswinging Centre &amp; Far-Post attacking routines paired with
                the Zonal 6-Yard Wall + Edge-of-Area Counter-Attack Hub.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {routines.map((routine) => (
                <button
                  key={routine.id}
                  type="button"
                  onClick={() => setActiveRoutineId(routine.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeRoutine.id === routine.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {routine.name.split('—')[1]?.trim() || routine.name}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 p-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-3">
              <div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Active Routine
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {activeRoutine.name}
                </h3>
                <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                  {activeRoutine.delivery}
                </p>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">
                    Left-Side Taker (R-Foot Inswinger):
                  </span>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {activeRoutine.leftTaker}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">
                    Right-Side Taker (L-Foot Inswinger):
                  </span>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {activeRoutine.rightTaker}
                  </div>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                <strong className="text-slate-900 dark:text-slate-200">
                  Calibration Note:
                </strong>{' '}
                {activeRoutine.auditNote}
              </div>
            </div>

            <DataTable
              label="Set-piece assignments"
              containerClassName="lg:col-span-8 overflow-x-auto overflow-y-auto max-h-96 rounded-lg border border-slate-200 dark:border-slate-800"
              rows={activeRoutine.assignments}
              getRowKey={(a) => a.code}
              rowClassName="hover:bg-slate-50 dark:hover:bg-slate-800/70"
              columns={[
                {
                  id: 'slot',
                  header: 'Slot',
                  align: 'left',
                  numeric: true,
                  cellClassName: 'font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap',
                  render: (a) => a.code,
                },
                {
                  id: 'bucket',
                  header: 'Bucket Category',
                  align: 'left',
                  cellClassName: 'text-slate-600 dark:text-slate-400 whitespace-nowrap',
                  render: (a) => a.role,
                },
                {
                  id: 'specialist',
                  header: 'Assigned Specialist',
                  align: 'left',
                  cellClassName: 'font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap',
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
      )}
    </div>
  );
};
