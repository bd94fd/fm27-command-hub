import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DisclosureButton } from './DisclosureButton';
import {
  AlertTriangle,
  Briefcase,
  ChevronDown,
  ChevronUp,
  Database,
  ShieldCheck,
  Target,
  Users,
} from 'lucide-react';
import { ClubGovernanceState, FmExtractionManifest } from '../types/fmSave';
import type { PlayerRecord } from '../types/fm27';
import { buildCaptaincyAudit } from '../utils/captaincyAudit';
import { StatusBadge } from './ui/StatusBadge';
import {
  formatAgentContractDiscussionsSummary,
  formatBoardRequestsSummary,
  formatCaptaincySummary,
  formatPendingContractRenewalsSummary,
  formatPromiseAuditStatus,
} from '../utils/clubGovernanceAndTactics';
import { formatDisplayDate } from '../utils/dateFormat';
import { formatContractExpiry } from '../utils/displayValue';
import { MISSING_VALUE, formatWeeklyWage } from '../utils/formatting';
import { useCurrency } from '../context/CurrencyContext';
import { PLAYER_COPY } from '../utils/playerCopyCatalog';
import { InlineMetricStrip } from './shell/InlineMetricStrip';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { SectionHeading } from './ui/SectionHeading';
import type { FinancesFocusSection, SectionFocusRequest } from '../utils/managerActionRadar';
import { captureEvent } from '../utils/telemetry';
import { prefersReducedMotion } from '../utils/viewportBreakpoints';

interface ClubGovernanceBannerProps {
  governance: ClubGovernanceState | null | undefined;
  players?: PlayerRecord[];
  saveDate?: string | null;
  extractionManifest?: FmExtractionManifest | null;
  developerDiagnosticsEnabled?: boolean;
  focusRequest?: SectionFocusRequest<FinancesFocusSection> | null;
  onConsumeFocusRequest?: (requestId: number) => void;
  onAskAnalyst?: (prompt: string) => void;
  onRequestFullSync?: () => void;
  onSelectPlayer?: (playerId: string) => void;
}

export const ClubGovernanceBanner: React.FC<ClubGovernanceBannerProps> = ({
  governance,
  players = [],
  saveDate = null,
  extractionManifest = null,
  developerDiagnosticsEnabled = false,
  focusRequest = null,
  onConsumeFocusRequest,
  onAskAnalyst,
  onRequestFullSync,
  onSelectPlayer,
}) => {
  const { currencySymbol } = useCurrency();
  const [showPromises, setShowPromises] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [showAllObjectives, setShowAllObjectives] = useState(false);
  const [showAllPromises, setShowAllPromises] = useState(false);
  const activePromisesRef = useRef<HTMLDivElement | null>(null);
  const playingTimeSectionRef = useRef<HTMLDivElement | null>(null);
  const lastHandledFocusIdRef = useRef<number | null>(null);
  const panelIdPrefix = useId();
  const promisesPanelId = `${panelIdPrefix}-promises`;
  const auditPanelId = `${panelIdPrefix}-extraction-coverage`;
  const objectivesPanelId = `${panelIdPrefix}-objectives`;
  const clubPromisesPanelId = `${panelIdPrefix}-club-promises`;
  const captaincyAudit = useMemo(
    () => (players.length > 0 ? buildCaptaincyAudit(players, saveDate) : null),
    [players, saveDate],
  );
  const clubPromisesCount = Array.isArray(governance?.clubPromises)
    ? governance.clubPromises.length
    : 0;
  const playerPromiseAuditsCount = Array.isArray(governance?.playerPromiseAudits)
    ? governance.playerPromiseAudits.length
    : 0;

  useEffect(() => {
    if (!governance || !focusRequest || focusRequest.requestId <= 0) return;
    if (lastHandledFocusIdRef.current === focusRequest.requestId) return;
    lastHandledFocusIdRef.current = focusRequest.requestId;

    const behavior: ScrollBehavior = prefersReducedMotion() ? 'instant' : 'smooth';
    if (focusRequest.section === 'promises_playing_time') {
      if (playerPromiseAuditsCount > 0) {
        setShowPromises(true);
      }
      const target = playingTimeSectionRef.current;
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior, block: 'start' });
      }
    } else if (focusRequest.section === 'promises_club') {
      if (clubPromisesCount > 5) {
        setShowAllPromises(true);
      }
      const target = activePromisesRef.current;
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior, block: 'start' });
      }
    }
    onConsumeFocusRequest?.(focusRequest.requestId);
  }, [
    governance,
    focusRequest,
    playerPromiseAuditsCount,
    clubPromisesCount,
    onConsumeFocusRequest,
  ]);

  if (!governance) return null;

  const managerContract = governance.managerContract ?? {
    available: false,
    managerName: 'Manager',
  };
  const boardConfidence = governance.boardConfidence ?? {
    available: false,
    grade: null,
    score: null,
    summary: null,
  };
  const supporterConfidence = governance.supporterConfidence ?? {
    available: false,
    grade: null,
    score: null,
    summary: null,
  };
  const boardObjectives = Array.isArray(governance.boardObjectives)
    ? governance.boardObjectives
    : [];
  const clubPromises = Array.isArray(governance.clubPromises) ? governance.clubPromises : [];
  const boardRequests = Array.isArray(governance.boardRequests) ? governance.boardRequests : [];
  const pendingContractRenewals = Array.isArray(governance.pendingContractRenewals)
    ? governance.pendingContractRenewals
    : [];
  const agentContractDiscussions = Array.isArray(governance.agentContractDiscussions)
    ? governance.agentContractDiscussions
    : [];
  const captaincy = governance.captaincy ?? null;
  const playerPromiseAudits = Array.isArray(governance.playerPromiseAudits)
    ? governance.playerPromiseAudits
    : [];
  const seasonStatsAvailable = governance.seasonStatsAvailable ?? true;
  const boardRequestsSummary = formatBoardRequestsSummary(boardRequests);
  const pendingRenewalsSummary = formatPendingContractRenewalsSummary(
    pendingContractRenewals,
    currencySymbol,
  );
  const agentDiscussionsSummary = formatAgentContractDiscussionsSummary(
    agentContractDiscussions,
    currencySymbol,
  );
  const captaincySummary = formatCaptaincySummary(captaincy);

  const atRiskAudits = playerPromiseAudits.filter(
    (a) => a.status === 'breached' || a.status === 'at_risk',
  );
  const onTrackAudits = playerPromiseAudits.filter(
    (a) => a.status === 'on_track' || a.status === 'met',
  );
  const isFastSyncUnverified = seasonStatsAvailable === false;
  const isPreseasonAwaitingMatches =
    !isFastSyncUnverified && atRiskAudits.length === 0 && onTrackAudits.length === 0;

  return (
    <section
      aria-label="Manager Contract, Club Governance and Promises"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Briefcase className="h-4 w-4 text-emerald-400 shrink-0" />
          <SectionHeading level={2} scale="section" className="text-white">
            Manager Mandate, Board Standing &amp; Promises
          </SectionHeading>
          <span className="type-meta text-slate-400">{PLAYER_COPY.governance.loadedFromSave}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onAskAnalyst && (
            <button
              type="button"
              onClick={() => {
                captureEvent('analyst_handoff_clicked', { surface: 'club_governance' });
                onAskAnalyst(
                  'Audit my manager contract, board/supporter expectations, and every At-Risk squad playing-time promise in the current save. Give me an exact rotation and contract plan so I satisfy board targets and prevent dressing-room unrest.',
                );
              }}
              className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 type-meta font-semibold text-sky-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              Audit Governance in Analyst
            </button>
          )}
        </div>
      </div>

      {/* 4-column flat governance KPI strip */}
      <InlineMetricStrip
        ariaLabel="Club governance summary"
        size="summary"
        gridClassName="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
        className="py-2"
        items={[
          {
            id: 'manager-contract',
            label: 'Manager Contract',
            value: managerContract.managerName || 'Manager',
            sublabel: managerContract.available ? (
              <>
                {managerContract.wagePw != null
                  ? formatWeeklyWage(managerContract.wagePw, currencySymbol)
                  : MISSING_VALUE}
                {' · '}
                {managerContract.expires
                  ? formatContractExpiry(managerContract.expires)
                  : MISSING_VALUE}
                {managerContract.contractExpiryMonths != null && (
                  <span className="text-slate-400"> ({managerContract.contractExpiryMonths}m)</span>
                )}
              </>
            ) : (
              'Contract wage/expiry not exposed in this FM27 save'
            ),
            sublabelClassName: managerContract.available
              ? 'font-mono tabular-nums text-emerald-300'
              : 'text-slate-500',
          },
          {
            id: 'board-rating',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                Board Rating
              </span>
            ),
            value: boardConfidence.available
              ? boardConfidence.grade ||
                (boardConfidence.score != null ? `${boardConfidence.score}/100` : 'Active')
              : 'Not exposed in this FM27 save',
            valueClassName: boardConfidence.available
              ? 'text-white'
              : 'text-xs font-medium text-slate-400',
            sublabel: boardConfidence.available
              ? boardConfidence.summary || undefined
              : 'Not recorded in this save',
          },
          {
            id: 'supporter-rating',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                Supporter Rating
              </span>
            ),
            value: supporterConfidence.available
              ? supporterConfidence.grade ||
                (supporterConfidence.score != null ? `${supporterConfidence.score}/100` : 'Active')
              : 'Not exposed in this FM27 save',
            valueClassName: supporterConfidence.available
              ? 'text-white'
              : 'text-xs font-medium text-slate-400',
            sublabel: supporterConfidence.available
              ? supporterConfidence.summary || undefined
              : 'Not recorded in this save',
          },
          {
            id: 'playing-time-promises',
            label: (
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isFastSyncUnverified
                      ? 'text-slate-400'
                      : atRiskAudits.length > 0
                        ? 'text-rose-400'
                        : isPreseasonAwaitingMatches
                          ? 'text-sky-400'
                          : 'text-emerald-400'
                  }`}
                />
                Playing-Time Promises
              </span>
            ),
            value: isFastSyncUnverified ? (
              <>
                <span className="text-slate-300">Fast Sync</span>
                <span className="text-slate-500 font-normal">
                  {' '}
                  · {playerPromiseAudits.length} Tracked · Unverified
                </span>
              </>
            ) : isPreseasonAwaitingMatches ? (
              <>
                <span className="text-sky-300">Pre-season</span>
                <span className="text-slate-500 font-normal">
                  {' '}
                  · {playerPromiseAudits.length} Tracked
                </span>
              </>
            ) : (
              <>
                <span className={atRiskAudits.length > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                  {atRiskAudits.length} At Risk
                </span>
                <span className="text-slate-500 font-normal">
                  {' '}
                  · {onTrackAudits.length} On Track · {playerPromiseAudits.length} Audited
                </span>
              </>
            ),
            sublabel: isFastSyncUnverified
              ? 'Season minutes skipped by Fast Sync'
              : atRiskAudits.length > 0
                ? `Flagged: ${atRiskAudits
                    .slice(0, 2)
                    .map((a) => a.playerName)
                    .join(', ')}`
                : isPreseasonAwaitingMatches
                  ? 'Tracked promises await competitive matches'
                  : 'All tracked squad promises currently on track',
          },
        ]}
      />

      {isFastSyncUnverified && (
        <PartialSaveNotice
          title="Fast Sync skipped season minutes"
          description="Playing-time promise audits require full season minutes from your .fm save. Run Full Sync to verify every squad promise."
          actionLabel="Run Full Sync"
          onAction={onRequestFullSync}
          tone="amber"
          testId="governance-fast-sync-notice"
          telemetryEventName="full_sync_cta_clicked"
          telemetrySource="club_governance"
        />
      )}

      {/* Board Objectives + Club Promises + Board Requests + Contract Talks + Captaincy row (only rendered when extracted from save) */}
      {(() => {
        const hasLeadershipCard = Boolean(
          captaincySummary || (captaincyAudit && captaincyAudit.topCandidates.length > 0),
        );
        const visibleSubCardIds = [
          hasLeadershipCard ? 'leadership' : null,
          boardObjectives.length > 0 ? 'objectives' : null,
          clubPromises.length > 0 ? 'promises' : null,
          boardRequestsSummary ? 'boardRequests' : null,
          pendingRenewalsSummary ? 'pendingRenewals' : null,
          agentDiscussionsSummary ? 'agentDiscussions' : null,
        ].filter((id): id is string => id !== null);
        if (visibleSubCardIds.length === 0) return null;
        const fullWidthOddCardId =
          visibleSubCardIds.length % 2 === 1
            ? visibleSubCardIds[visibleSubCardIds.length - 1]
            : null;
        const subCardSpanClass = (id: string) =>
          fullWidthOddCardId === id ? ' md:col-span-2' : '';

        return (
          <div
            data-testid="governance-subcards-grid"
            className="grid grid-cols-1 md:grid-cols-2 items-start gap-3 text-xs"
          >
            {hasLeadershipCard && (
              <div
                data-testid="governance-club-leadership-card"
                className={`rounded-lg border surface-recessed p-3 space-y-2${subCardSpanClass('leadership')}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="type-label uppercase tracking-wider text-slate-400 font-semibold">
                    Club Leadership
                  </div>
                  {captaincyAudit && captaincyAudit.concerns.length > 0 && (
                    <StatusBadge
                      tone={
                        captaincyAudit.concerns.some((c) => c.severity === 'high')
                          ? 'critical'
                          : 'warning'
                      }
                    >
                      {captaincyAudit.concerns.length} succession{' '}
                      {captaincyAudit.concerns.length === 1 ? 'alert' : 'alerts'}
                    </StatusBadge>
                  )}
                </div>
                {captaincySummary && (
                  <p className="text-slate-200 leading-snug break-words">{captaincySummary}</p>
                )}
                {captaincyAudit && (
                  <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                    {captaincyAudit.concerns
                      .filter((c) => c.severity === 'high')
                      .slice(0, 2)
                      .map((concern) => (
                        <div
                          key={concern.id}
                          className="flex flex-wrap items-center gap-1.5 type-meta text-rose-300"
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{concern.title}</span>
                          {onSelectPlayer && concern.playerId ? (
                            <button
                              type="button"
                              onClick={() => onSelectPlayer(concern.playerId as string)}
                              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-semibold text-white hover:text-emerald-300 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                            >
                              ({concern.playerName})
                            </button>
                          ) : (
                            <span>({concern.playerName})</span>
                          )}
                        </div>
                      ))}
                    {captaincyAudit.topRecommendedSuccessor && (
                      <div className="flex flex-wrap items-center justify-between gap-2 type-meta text-slate-300">
                        <span className="inline-flex flex-wrap items-center gap-1">
                          <span>Top successor:</span>
                          {onSelectPlayer ? (
                            <button
                              type="button"
                              onClick={() =>
                                onSelectPlayer(captaincyAudit.topRecommendedSuccessor!.playerId)
                              }
                              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-semibold text-emerald-300 hover:text-emerald-200 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                            >
                              {captaincyAudit.topRecommendedSuccessor.name}
                            </button>
                          ) : (
                            <strong className="text-emerald-300">
                              {captaincyAudit.topRecommendedSuccessor.name}
                            </strong>
                          )}
                          <span>
                            ({captaincyAudit.topRecommendedSuccessor.position} ·{' '}
                            {captaincyAudit.topRecommendedSuccessor.score}/100)
                          </span>
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {boardObjectives.length > 0 && (
              <div
                className={`rounded-lg border surface-recessed p-3 space-y-1.5${subCardSpanClass('objectives')}`}
              >
                <div className="flex items-center gap-1.5 type-label uppercase tracking-wider text-slate-400 font-semibold">
                  <Target className="h-3.5 w-3.5 text-emerald-400" /> Board Targets &amp; Rules (
                  {boardObjectives.length})
                </div>
                <ul id={objectivesPanelId} className="space-y-1.5 text-slate-200">
                  {(showAllObjectives ? boardObjectives : boardObjectives.slice(0, 5)).map(
                    (obj, idx) => (
                      <li
                        key={`${obj.id}-${idx}`}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2"
                      >
                        <span className="leading-snug break-words">
                          <span className="font-medium text-white">{obj.title}</span>
                          {obj.target ? (
                            <span className="text-slate-300"> — {obj.target}</span>
                          ) : null}
                        </span>
                        {obj.importance && (
                          <span className="type-meta font-mono text-slate-400 shrink-0 self-start sm:self-auto">
                            {obj.importance}
                          </span>
                        )}
                      </li>
                    ),
                  )}
                </ul>
                {boardObjectives.length > 5 && (
                  <DisclosureButton
                    expanded={showAllObjectives}
                    controlsId={objectivesPanelId}
                    onClick={() => setShowAllObjectives((prev) => !prev)}
                    className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    {showAllObjectives ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {showAllObjectives
                        ? 'Show fewer targets'
                        : `Show all targets (${boardObjectives.length})`}
                    </span>
                  </DisclosureButton>
                )}
              </div>
            )}

            {clubPromises.length > 0 && (
              <div
                ref={activePromisesRef}
                data-testid="governance-active-promises-card"
                className={`rounded-lg border surface-recessed p-3 space-y-1.5${subCardSpanClass('promises')}`}
              >
                <div className="type-label uppercase tracking-wider text-slate-400 font-semibold">
                  Active Promises ({clubPromises.length})
                </div>
                <ul id={clubPromisesPanelId} className="space-y-1 text-slate-200">
                  {(showAllPromises ? clubPromises : clubPromises.slice(0, 5)).map((pr, idx) => (
                    <li
                      key={`${pr.id}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-1.5"
                    >
                      <span className="break-words">
                        {pr.subject}
                        {pr.targetName ? ` · ${pr.targetName}` : ''}
                        {pr.role || pr.position
                          ? ` (${[pr.role, pr.position].filter(Boolean).join(' · ')})`
                          : ''}
                      </span>
                      {pr.dueDate && (
                        <span className="type-meta font-mono text-amber-300 shrink-0">
                          {formatDisplayDate(pr.dueDate)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {clubPromises.length > 5 && (
                  <DisclosureButton
                    expanded={showAllPromises}
                    controlsId={clubPromisesPanelId}
                    onClick={() => setShowAllPromises((prev) => !prev)}
                    className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    {showAllPromises ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {showAllPromises
                        ? 'Show fewer promises'
                        : `Show all promises (${clubPromises.length})`}
                    </span>
                  </DisclosureButton>
                )}
              </div>
            )}

            {boardRequestsSummary && (
              <div
                className={`rounded-lg border surface-recessed p-3 space-y-1.5${subCardSpanClass('boardRequests')}`}
              >
                <div className="type-label uppercase tracking-wider text-slate-400 font-semibold">
                  Board Requests ({boardRequests.length})
                </div>
                <p className="text-slate-200 leading-snug break-words">{boardRequestsSummary}</p>
              </div>
            )}

            {pendingRenewalsSummary && (
              <div
                className={`rounded-lg border surface-recessed p-3 space-y-1.5${subCardSpanClass('pendingRenewals')}`}
              >
                <div className="type-label uppercase tracking-wider text-slate-400 font-semibold">
                  Pending Contract Renewals ({pendingContractRenewals.length})
                </div>
                <p className="text-slate-200 leading-snug break-words">{pendingRenewalsSummary}</p>
              </div>
            )}

            {agentDiscussionsSummary && (
              <div
                className={`rounded-lg border surface-recessed p-3 space-y-1.5${subCardSpanClass('agentDiscussions')}`}
              >
                <div className="type-label uppercase tracking-wider text-slate-400 font-semibold">
                  Agent Contract Talks ({agentContractDiscussions.length})
                </div>
                <p className="text-slate-200 leading-snug break-words">{agentDiscussionsSummary}</p>
              </div>
            )}
          </div>
        );
      })()}

      {/* Expandable Playing-Time Promise Audit & Extraction Coverage */}
      <div ref={playingTimeSectionRef} className="flex flex-wrap items-center gap-2 pt-1">
        {playerPromiseAudits.length > 0 && (
          <DisclosureButton
            expanded={showPromises}
            controlsId={promisesPanelId}
            onClick={() => setShowPromises((v) => !v)}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/95 px-3 type-meta font-semibold text-slate-300 hover:text-white transition-colors"
          >
            {showPromises ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            Squad Playing-Time Audits ({playerPromiseAudits.length})
          </DisclosureButton>
        )}

        {developerDiagnosticsEnabled && extractionManifest && (
          <DisclosureButton
            expanded={showAudit}
            controlsId={auditPanelId}
            onClick={() => setShowAudit((v) => !v)}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/95 px-3 type-meta font-semibold text-slate-400 hover:text-slate-200 transition-colors"
          >
            <Database className="h-3.5 w-3.5 text-sky-400" />
            {showAudit ? 'Hide' : 'Show'} .fm Extraction Coverage
          </DisclosureButton>
        )}
      </div>

      {showPromises && playerPromiseAudits.length > 0 && (
        <div
          id={promisesPanelId}
          tabIndex={0}
          role="region"
          aria-label="Player promise audit list"
          className="rounded-lg border surface-recessed divide-y divide-slate-800/70 max-h-56 overflow-y-auto text-xs focus-visible:outline-offset-[-2px]"
        >
          {playerPromiseAudits.map((a, idx) => {
            const statusDisplay = formatPromiseAuditStatus(a.status);
            return (
              <div
                key={a.playerId || `${a.playerName}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0 flex flex-wrap items-center gap-2">
                  {onSelectPlayer ? (
                    <button
                      type="button"
                      onClick={() => onSelectPlayer(a.playerId)}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-semibold text-white hover:text-emerald-300 hover:underline transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                    >
                      {a.playerName}
                    </button>
                  ) : (
                    <span className="font-semibold text-white">{a.playerName}</span>
                  )}
                  <span className="text-slate-400">Promised: {a.promisedPlayingTime}</span>
                </div>
                <div className="flex items-center gap-3 font-mono type-meta tabular-nums">
                  <span className="text-slate-300">
                    {a.status === 'unverified'
                      ? 'Full Sync required'
                      : `${a.minutesPlayed}m (${a.actualMinutesSharePct}% share)`}
                  </span>
                  <span className={statusDisplay.textClassName}>{statusDisplay.label}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {developerDiagnosticsEnabled && showAudit && extractionManifest && (
        <div
          id={auditPanelId}
          className="rounded-lg border surface-recessed p-3 type-meta font-mono text-slate-300 grid grid-cols-2 sm:grid-cols-4 gap-2"
        >
          <div>Squad: {extractionManifest.totalPlayers}</div>
          <div>Matches: {extractionManifest.playedMatches}</div>
          <div>
            Tactics: {extractionManifest.tactics} ({extractionManifest.tacticInstructionsCount ?? 0}{' '}
            instr)
          </div>
          <div>Planner: {extractionManifest.squadPlannerSlots ?? 0} slots</div>
          <div>Staff: {extractionManifest.staff}</div>
          <div>Shortlist: {extractionManifest.shortlistScouted}</div>
          <div>Set Pieces: {extractionManifest.setPieceRoutines ?? 0}</div>
          <div>Mentoring: {extractionManifest.mentoringGroups ?? 0}</div>
          <div>Captaincy: {extractionManifest.hasCaptaincy ? 'Decoded' : '--'}</div>
          <div>Staff Knowledge: {extractionManifest.scoutingKnowledgeStaffCount ?? 0}</div>
        </div>
      )}
    </section>
  );
};
