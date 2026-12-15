import React, { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LayoutDashboard, Shield, Sparkles, User, Zap } from 'lucide-react';
import { LazyBoundary } from './LazyBoundary';
import { ChartStackSkeleton, WorkspaceCardSkeleton } from './WorkspaceSkeletons';
import { MobileSheetFrame } from './MobileSheetFrame';
import { DetailEntitySwitcherBar } from './DetailEntitySwitcherBar';
import { shouldResetDetailTabOnPlayerChange } from '../utils/detailEntitySwitcher';
import { OverviewTab } from './player-detail/OverviewTab';
import {
  formatFootLabel,
  normalizeAttrKey,
  readOptionalAttr,
} from '../utils/playerDetailFormat';
import { PlayerQuickActionBar } from './PlayerModalMobileStrip';
import { PlayerRecord, ShortlistRecord } from '../types/fm27';
import {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import type { ShortlistTargetAdvice } from '../utils/shortlistAdviceEngine';
import { evaluateSquadPlayerCard } from '../utils/cardIntelligenceEngine';
import {
  FM27_ROLES,
  FM27_ROLE_ATTR_MAP,
  getNaturalRolesForPlayer,
  resolveNaturalDefaultRoles,
} from '../utils/fm27RoleMatcher';

import {
  formatAge,
  formatContractExpiry,
  formatNation,
} from '../utils/squadViewHelpers';
import {
  MISSING_VALUE,
  formatCappedMarketValueLabel,
  formatCompactMoney,
  formatWeeklyWage,
} from '../utils/formatting';
import { useCurrency } from '../context/CurrencyContext';
import {
  analyzePlayerCard,
  getPrimaryPositionCode,
  getRealShirtNumber,
} from '../utils/playerCardAnalysis';
import { isSuspensionActiveForCompetition } from '../utils/bestXiSolver';
import { evaluatePlayerMetaScore } from '../utils/metaScoreEngine';
import { MetaRatingBadge } from './meta/MetaRatingBadge';
import { StatusPillOverflow } from './StatusPillOverflow';
import {
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  getAvailabilityTone,
  type PrioritizedStatusPill,
} from '../design/statusTokens';
import { evaluateDualPhaseRoles } from '../utils/dualPhaseRoleEngine';

const AttributesTab = lazy(() =>
  import('./player-detail/AttributesTab').then((m) => ({
    default: m.AttributesTab,
  }))
);
const ContractTab = lazy(() =>
  import('./player-detail/ContractTab').then((m) => ({
    default: m.ContractTab,
  }))
);
const RolesTab = lazy(() =>
  import('./player-detail/RolesTab').then((m) => ({
    default: m.RolesTab,
  }))
);
const EngineTab = lazy(() =>
  import('./player-detail/EngineTab').then((m) => ({
    default: m.EngineTab,
  }))
);

interface PlayerDetailModalProps {
  player: PlayerRecord | null;
  squadPlayers?: PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  divisionBenchmarks?: DivisionBenchmarks | null;
  governance?: ClubGovernanceState | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  nextCompetitionName?: string | null;
  isFastSync?: boolean;
  playedMatchesCount?: number;
  shortlists: ShortlistRecord[];
  shortlistUpgrades?: ShortlistTargetAdvice[];
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  isManagedClubPlayer?: boolean;
  isTracked?: boolean;
  onClose: () => void;
  onAddRecruitment: (player: PlayerRecord) => void;
  onToggleTrack?: (player: PlayerRecord) => void;
  onAddToShortlist: (shortlistId: string, playerId: string) => void;
}

type DetailTab = 'overview' | 'attributes' | 'positions' | 'metrics' | 'contract';

const DETAIL_TAB_LABELS: Record<DetailTab, string> = {
  overview: 'Overview',
  attributes: 'Attributes',
  positions: 'Roles & Fit',
  metrics: 'Engine & Charts',
  contract: 'Contract',
};

export const PlayerDetailModal: React.FC<PlayerDetailModalProps> = ({
  player,
  squadPlayers = [],
  onSelectPlayer,
  divisionBenchmarks = null,
  governance = null,
  lastMatchTactic = null,
  nextCompetitionName = null,
  isFastSync = false,
  playedMatchesCount,
  shortlists,
  shortlistUpgrades = [],
  onOpenShortlistTarget,
  isManagedClubPlayer = false,
  isTracked = false,
  onClose,
  onAddRecruitment,
  onToggleTrack,
  onAddToShortlist,
}) => {
  const { currencySymbol } = useCurrency();
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [mobileAttrGroup, setMobileAttrGroup] = useState<'all' | 'primary' | 'mental' | 'physical'>('all');
  const [selectedIpRole, setSelectedIpRole] = useState<string>('');
  const [selectedOopRole, setSelectedOopRole] = useState<string>('');
  const [comparePlayerId, setComparePlayerId] = useState<string>('__AUTO__');
  const [selectedShortlistId, setSelectedShortlistId] = useState<string>('');
  const [shortlistFeedback, setShortlistFeedback] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const prevPlayerIdRef = useRef<string | null>(null);
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const [tabScrollFade, setTabScrollFade] = useState<{
    canScrollLeft: boolean;
    canScrollRight: boolean;
  }>({ canScrollLeft: false, canScrollRight: false });

  const updateTabScrollFade = useCallback(() => {
    const el = tabStripRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const nextLeft = maxScroll > 4 && el.scrollLeft > 4;
    const nextRight = maxScroll > 4 && el.scrollLeft < maxScroll - 4;
    setTabScrollFade((prev) =>
      prev.canScrollLeft === nextLeft && prev.canScrollRight === nextRight
        ? prev
        : { canScrollLeft: nextLeft, canScrollRight: nextRight }
    );
  }, []);

  useEffect(() => {
    if (!player) return;
    updateTabScrollFade();
    const el = tabStripRef.current;
    if (!el) return;
    const handleResize = () => updateTabScrollFade();
    window.addEventListener('resize', handleResize);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateTabScrollFade);
      observer.observe(el);
    }
    return () => {
      window.removeEventListener('resize', handleResize);
      observer?.disconnect();
    };
  }, [player, updateTabScrollFade]);

  React.useEffect(() => {
    const nextId = player?.id ?? null;
    if (shouldResetDetailTabOnPlayerChange(prevPlayerIdRef.current, nextId)) {
      setActiveTab('overview');
    }
    prevPlayerIdRef.current = nextId;
    setMobileAttrGroup('all');
    setSelectedIpRole('');
    setSelectedOopRole('');
    setComparePlayerId('__AUTO__');
  }, [player?.id]);

  const analysis = useMemo(
    () =>
      player
        ? analyzePlayerCard(player, squadPlayers, divisionBenchmarks, {
            isFastSync,
            playedMatchesCount,
          })
        : null,
    [player, squadPlayers, divisionBenchmarks, isFastSync, playedMatchesCount]
  );

  const cardIntel = useMemo(
    () =>
      player
        ? evaluateSquadPlayerCard(player, squadPlayers, {
            divisionBenchmarks,
            activeTactic: lastMatchTactic,
            governance,
          })
        : null,
    [player, squadPlayers, divisionBenchmarks, lastMatchTactic, governance]
  );

  const naturalDefaults = useMemo(
    () =>
      player ? resolveNaturalDefaultRoles(player) : { ipRole: '', oopRole: '' },
    [player]
  );

  const scopedIpRoles = useMemo(
    () => (player ? getNaturalRolesForPlayer(player, 'In Possession') : []),
    [player]
  );

  const scopedOopRoles = useMemo(
    () => (player ? getNaturalRolesForPlayer(player, 'Out of Possession') : []),
    [player]
  );

  const effectiveIpRole =
    selectedIpRole && scopedIpRoles.some((r) => r.name === selectedIpRole)
      ? selectedIpRole
      : naturalDefaults.ipRole;
  const effectiveOopRole =
    selectedOopRole && scopedOopRoles.some((r) => r.name === selectedOopRole)
      ? selectedOopRole
      : naturalDefaults.oopRole;

  const highlightedKeys = useMemo(() => {
    const keySet = new Set<string>();
    const prefSet = new Set<string>();
    const matchRole = (name: string, phase: 'In Possession' | 'Out of Possession') =>
      FM27_ROLES.find(
        (r) =>
          r.phase === phase &&
          (r.name.toLowerCase() === name.toLowerCase() ||
            name.toLowerCase().includes(r.name.toLowerCase()))
      );

    for (const [roleName, phase] of [
      [effectiveIpRole, 'In Possession'],
      [effectiveOopRole, 'Out of Possession'],
    ] as const) {
      if (!roleName) continue;
      const found = matchRole(roleName, phase);
      if (found?.priorities) {
        for (const [snakeKey, tier] of Object.entries(found.priorities)) {
          const camelKey = FM27_ROLE_ATTR_MAP[snakeKey] || snakeKey;
          const normKey = normalizeAttrKey(String(camelKey));
          const normSnake = normalizeAttrKey(snakeKey);
          if (tier === 'primary') {
            keySet.add(normKey);
            keySet.add(normSnake);
          } else {
            prefSet.add(normKey);
            prefSet.add(normSnake);
          }
        }
      }
    }
    return { keySet, prefSet };
  }, [effectiveIpRole, effectiveOopRole]);

  const compareCandidates = useMemo(
    () =>
      player
        ? squadPlayers
            .filter((p) => p.id !== player.id)
            .sort((a, b) => b.ability - a.ability)
        : [],
    [player, squadPlayers]
  );

  const resolvedComparePlayer = useMemo(() => {
    if (!player) return null;
    if (comparePlayerId === '__NONE__') return null;
    if (comparePlayerId === '__AUTO__') {
      return analysis?.squadDepth?.bestTeammate || null;
    }
    return compareCandidates.find((p) => p.id === comparePlayerId) || null;
  }, [player, comparePlayerId, analysis, compareCandidates]);

  if (!player || !analysis) return null;

  const a = player.attributes;
  const realNumber = getRealShirtNumber(player);
  const posCode = getPrimaryPositionCode(player.position);

  const technicalAttrs: Array<{ label: string; value: number | null }> = [
    { label: 'Corners', value: readOptionalAttr(a.corners) },
    { label: 'Crossing', value: readOptionalAttr(a.crossing) },
    { label: 'Dribbling', value: readOptionalAttr(a.dribbling) },
    { label: 'Finishing', value: readOptionalAttr(a.finishing) },
    { label: 'First Touch', value: readOptionalAttr(a.firstTouch) },
    { label: 'Free Kicks', value: readOptionalAttr(a.freeKicks) },
    { label: 'Heading', value: readOptionalAttr(a.heading) },
    { label: 'Long Shots', value: readOptionalAttr(a.longShots) },
    { label: 'Long Throws', value: readOptionalAttr(a.longThrows) },
    { label: 'Marking', value: readOptionalAttr(a.marking) },
    { label: 'Passing', value: readOptionalAttr(a.passing) },
    { label: 'Penalties', value: readOptionalAttr(a.penalties) },
    { label: 'Tackling', value: readOptionalAttr(a.tackling) },
    { label: 'Technique', value: readOptionalAttr(a.technique) },
  ];

  const mentalAttrs: Array<{ label: string; value: number | null }> = [
    { label: 'Aggression', value: readOptionalAttr(a.aggression) },
    { label: 'Anticipation', value: readOptionalAttr(a.anticipation) },
    { label: 'Bravery', value: readOptionalAttr(a.bravery) },
    { label: 'Composure', value: readOptionalAttr(a.composure) },
    { label: 'Concentration', value: readOptionalAttr(a.concentration) },
    { label: 'Decisions', value: readOptionalAttr(a.decisions) },
    { label: 'Determination', value: readOptionalAttr(a.determination) },
    { label: 'Flair', value: readOptionalAttr(a.flair) },
    { label: 'Leadership', value: readOptionalAttr(a.leadership) },
    { label: 'Off The Ball', value: readOptionalAttr(a.offTheBall) },
    { label: 'Positioning', value: readOptionalAttr(a.positioning) },
    { label: 'Teamwork', value: readOptionalAttr(a.teamwork) },
    { label: 'Vision', value: readOptionalAttr(a.vision) },
    { label: 'Work Rate', value: readOptionalAttr(a.workRate) },
  ];

  const physicalAttrs: Array<{ label: string; value: number | null }> = [
    { label: 'Acceleration', value: readOptionalAttr(a.acceleration) },
    { label: 'Agility', value: readOptionalAttr(a.agility) },
    { label: 'Balance', value: readOptionalAttr(a.balance) },
    { label: 'Jumping Reach', value: readOptionalAttr(a.jumpingReach) },
    { label: 'Natural Fitness', value: readOptionalAttr(a.naturalFitness) },
    { label: 'Pace', value: readOptionalAttr(a.pace) },
    { label: 'Stamina', value: readOptionalAttr(a.stamina) },
    { label: 'Strength', value: readOptionalAttr(a.strength) },
  ];

  const posUpperNormalized = (player.position || '').toUpperCase();
  const isGoalkeeper =
    posUpperNormalized.includes('GK') ||
    (!posUpperNormalized.trim() &&
      typeof a.reflexes === 'number' &&
      a.reflexes >= 12 &&
      typeof a.handling === 'number' &&
      a.handling >= 12);

  const gkAttrs: Array<{ label: string; value: number | null }> = [
    { label: 'Aerial Reach', value: readOptionalAttr(a.aerialReach) },
    { label: 'Command of Area', value: readOptionalAttr(a.commandOfArea) },
    { label: 'Communication', value: readOptionalAttr(a.communication) },
    { label: 'Eccentricity', value: readOptionalAttr(a.eccentricity) },
    { label: 'Handling', value: readOptionalAttr(a.handling) },
    { label: 'Kicking', value: readOptionalAttr(a.kicking) },
    { label: 'One on Ones', value: readOptionalAttr(a.oneOnOnes) },
    { label: 'Punching', value: readOptionalAttr(a.punching) },
    { label: 'Reflexes', value: readOptionalAttr(a.reflexes) },
    { label: 'Rushing Out', value: readOptionalAttr(a.rushingOut) },
    { label: 'Throwing', value: readOptionalAttr(a.throwing) },
  ];

  const scoutBadges = player.scoutBadges || [];
  const traits = player.traits || [];
  const formTrend = player.last5Form;

  const handleShortlistAdd = () => {
    const targetId = selectedShortlistId || shortlists[0]?.id;
    if (!targetId) return;
    onAddToShortlist(targetId, player.id);
    setShortlistFeedback('Added to shortlist');
    setTimeout(() => setShortlistFeedback(null), 2000);
  };

  const handleExportPlayerCardPng = () => {
    void import('../utils/playerCardExport')
      .then(({ buildPlayerCardModel, exportPlayerCardPng }) => {
        const model = buildPlayerCardModel({
          player,
          analysis,
          effectiveIpRole,
          effectiveOopRole,
          isGoalkeeper,
          scoutBadges,
        });
        if (!exportPlayerCardPng(model)) return;
        setExportFeedback('PNG Exported');
        setTimeout(() => setExportFeedback(null), 2200);
      })
      .catch(() => {
        // Ignore transient chunk load failure
      });
  };

  return (
    <MobileSheetFrame
      isOpen={Boolean(player)}
      onClose={onClose}
      ariaLabel={`Player profile for ${player.name}`}
      closeAriaLabel="Close player modal"
      maxWidthClass="sm:max-w-4xl"
      bodyClassName="p-4 sm:p-5 space-y-4"
      hideMobileDoneFooter
      header={
        <div className="space-y-1.5 sm:space-y-2 min-w-0">
          {onSelectPlayer && squadPlayers.length > 1 && (
            <DetailEntitySwitcherBar
              entityLabel="player"
              items={squadPlayers.map((p) => ({
                id: p.id,
                name: p.name,
                subtitle: `${p.position} · ${formatWeeklyWage(p.wagePw, currencySymbol)} · exp ${formatContractExpiry(p.expires)}`,
                badge: `${p.ability.toFixed(1)}★`,
              }))}
              currentId={player.id}
              contextHint={DETAIL_TAB_LABELS[activeTab]}
              onSelectId={(id) => {
                const next = squadPlayers.find((p) => p.id === id);
                if (next) onSelectPlayer(next);
              }}
            />
          )}
          <div className="flex items-center sm:items-start gap-2 sm:gap-3 min-w-0">
            <div
              className="flex h-8 w-8 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl bg-slate-800 border border-slate-700 text-slate-200 font-bold text-xs sm:text-sm font-mono"
              title={realNumber ? `Squad Number #${realNumber}` : `Primary Position: ${posCode}`}
            >
              {realNumber ? `#${realNumber}` : posCode}
            </div>
            <div className="space-y-1 min-w-0 flex-1">
              {(() => {
                const dual = evaluateDualPhaseRoles(player, 1);
                const headerPills: PrioritizedStatusPill[] = [];

                if (player.activeSuspensions && player.activeSuspensions.length > 0) {
                  const nextBan = player.activeSuspensions.find((b) =>
                    isSuspensionActiveForCompetition(b, nextCompetitionName)
                  );
                  const firstBan = nextBan || player.activeSuspensions[0];
                  if (nextBan) {
                    headerPills.push({
                      id: 'active-ban',
                      label: `BANNED (${nextBan.matchesRemaining}m)`,
                      ariaLabel: `Suspended for ${nextBan.matchesRemaining} matches`,
                      tone: getAvailabilityTone('banned'),
                      priority: STATUS_PRIORITY.availabilityCritical,
                    });
                  } else {
                    const scopeLabel =
                      firstBan.scope === 'cup' ? 'CUP BAN ONLY' : 'OTHER-COMP BAN';
                    headerPills.push({
                      id: 'other-comp-ban',
                      label: `${scopeLabel} (${firstBan.matchesRemaining}m)`,
                      ariaLabel: `Suspended in another competition for ${firstBan.matchesRemaining} matches`,
                      tone: getAvailabilityTone('cup-ban'),
                      priority: STATUS_PRIORITY.availabilityWarning,
                    });
                  }
                }

                if (player.status === 'Injured') {
                  headerPills.push({
                    id: 'injured',
                    label: 'INJURED',
                    ariaLabel: 'Currently injured',
                    tone: getAvailabilityTone('injured'),
                    priority: STATUS_PRIORITY.availabilityCritical + 1,
                  });
                }

                headerPills.push({
                  id: 'star-rating',
                  label: `${player.ability.toFixed(1)}★ / ${player.potential.toFixed(1)}★`,
                  ariaLabel: `Current ability ${player.ability.toFixed(1)} stars, potential ${player.potential.toFixed(1)} stars`,
                  title: 'Star rating relative to your current squad',
                  tone: 'warning',
                  priority: STATUS_PRIORITY.verdictOrFit,
                });

                if (analysis.bestIpRole) {
                  headerPills.push({
                    id: 'best-fit',
                    label: `Best Fit: ${analysis.bestIpRole.role.name} · ${analysis.bestIpRole.fitPct}%`,
                    ariaLabel: `Best role fit ${analysis.bestIpRole.role.name} at ${analysis.bestIpRole.fitPct} percent`,
                    tone: 'info',
                    priority: STATUS_PRIORITY.verdictOrFit + 1,
                  });
                }

                if (player.onLoan) {
                  headerPills.push({
                    id: 'on-loan',
                    label: 'On Loan',
                    ariaLabel: 'On loan',
                    tone: getAvailabilityTone('loan'),
                    priority: STATUS_PRIORITY.availabilityInfo,
                  });
                }

                if (player.onTrial) {
                  headerPills.push({
                    id: 'on-trial',
                    label: 'On Trial',
                    ariaLabel: 'On trial',
                    tone: getAvailabilityTone('trial'),
                    priority: STATUS_PRIORITY.availabilityInfo + 1,
                  });
                }

                if (player.squadUnit && player.squadUnit !== 'First Team') {
                  headerPills.push({
                    id: 'squad-unit',
                    label: player.squadUnit,
                    ariaLabel: `Squad unit: ${player.squadUnit}`,
                    tone: 'info',
                    priority: STATUS_PRIORITY.secondaryMeta,
                    detailLabel: 'Squad Unit',
                    detailValue: player.squadUnit,
                  });
                }

                if (player.isCaptain) {
                  headerPills.push({
                    id: 'captain',
                    label: 'Club Captain',
                    ariaLabel: 'Club Captain',
                    tone: 'warning',
                    priority: STATUS_PRIORITY.secondaryMeta + 1,
                    detailLabel: 'Leadership',
                    detailValue: 'Club Captain',
                  });
                } else if (player.isViceCaptain) {
                  headerPills.push({
                    id: 'vice-captain',
                    label: 'Vice-Captain',
                    ariaLabel: 'Vice-Captain',
                    tone: 'info',
                    priority: STATUS_PRIORITY.secondaryMeta + 1,
                    detailLabel: 'Leadership',
                    detailValue: 'Vice-Captain',
                  });
                }

                if (dual.bestInPossession || dual.bestOutOfPossession) {
                  const dualText = `IP ${dual.bestInPossession?.name ?? MISSING_VALUE} · OOP ${dual.bestOutOfPossession?.name ?? MISSING_VALUE}`;
                  headerPills.push({
                    id: 'dual-phase',
                    label: dualText,
                    ariaLabel: `Dual-phase roles: ${dualText}`,
                    title: 'FM27 Touchline Dual-Phase Best Roles (In-Possession / Out-of-Possession)',
                    tone: 'neutral',
                    priority: STATUS_PRIORITY.secondaryMeta + 2,
                    detailLabel: 'Dual-Phase Roles',
                    detailValue: dualText,
                  });
                }

                if (player.morale) {
                  const moraleLower = player.morale.toLowerCase();
                  const moraleTone =
                    moraleLower.includes('superb') || moraleLower.includes('very good')
                      ? 'positive'
                      : moraleLower.includes('poor') || moraleLower.includes('abysmal')
                        ? 'critical'
                        : 'neutral';
                  headerPills.push({
                    id: 'morale',
                    label: `Morale: ${player.morale}`,
                    ariaLabel: `Morale: ${player.morale}`,
                    tone: moraleTone,
                    priority: STATUS_PRIORITY.secondaryMeta + 3,
                    detailLabel: 'Morale',
                    detailValue: player.morale,
                  });
                }

                return (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2
                      className={
                        onSelectPlayer && squadPlayers.length > 1
                          ? 'sr-only sm:not-sr-only text-base sm:text-lg font-bold text-white leading-tight break-words'
                          : 'text-base sm:text-lg font-bold text-white leading-tight break-words'
                      }
                    >
                      {player.name}
                    </h2>
                    <span className="rounded-md bg-slate-800 border border-slate-700 px-2 py-0.5 text-xs font-mono font-semibold text-slate-200">
                      {player.position}
                    </span>
                    <StatusPillOverflow
                      pills={headerPills}
                      maxVisible={STATUS_PILL_CAPS.modalHeader}
                      popoverAriaLabel="Additional player status"
                      size="sm"
                      trailingSlot={
                        <span className="hidden sm:inline-flex">
                          <MetaRatingBadge player={player} />
                        </span>
                      }
                    />
                  </div>
                );
              })()}
              <p className="type-body sm:text-xs text-slate-400 leading-snug">
                Age {formatAge(player.age)} · {formatNation(player.nation)} ·{' '}
                {formatFootLabel(player)}
                {player.heightCm ? ` · ${player.heightCm} cm` : ''}
                <span className="hidden sm:inline"> · {player.personality}</span> ·{' '}
                {formatWeeklyWage(player.wagePw, currencySymbol)}
                <span className="hidden sm:inline">
                  {' '}
                  (exp {formatContractExpiry(player.expires)})
                </span>
                {player.marketValueCapped || player.marketValueState === 'capped'
                  ? ` · ${formatCappedMarketValueLabel(currencySymbol, 'short')}`
                  : typeof player.marketValue === 'number' && player.marketValue > 0
                    ? ` · ${formatCompactMoney(player.marketValue, currencySymbol)}`
                    : ''}
              </p>
            </div>
          </div>

          <div className="hidden sm:block">
            <PlayerQuickActionBar
              player={player}
              isManagedClubPlayer={isManagedClubPlayer}
              isTracked={isTracked}
              shortlists={shortlists}
              selectedShortlistId={selectedShortlistId}
              onSelectShortlistId={setSelectedShortlistId}
              exportFeedback={exportFeedback}
              shortlistFeedback={shortlistFeedback}
              onExportPng={handleExportPlayerCardPng}
              onToggleTrack={onToggleTrack}
              onAddRecruitment={onAddRecruitment}
              onShortlistAdd={handleShortlistAdd}
            />
          </div>
        </div>
      }
      subHeader={
        <div className="relative border-b border-slate-800 bg-slate-950/60">
          <div
            ref={tabStripRef}
            onScroll={updateTabScrollFade}
            className="flex gap-1 overflow-x-auto px-3 sm:px-5 scroll-pl-3 sm:scroll-pl-5 pt-1 no-scrollbar snap-x"
          >
            {(
              [
                { id: 'overview', label: 'Overview', shortLabel: 'Overview', icon: LayoutDashboard },
                { id: 'attributes', label: 'Attributes', shortLabel: 'Attrs', icon: Sparkles },
                { id: 'positions', label: 'Roles & Pitch', shortLabel: 'Roles', icon: Shield },
                { id: 'metrics', label: 'Engine & Charts', shortLabel: 'Charts', icon: Zap },
                { id: 'contract', label: 'Stats & Contract', shortLabel: 'Contract', icon: User },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`min-h-[44px] inline-flex shrink-0 snap-start items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 sm:px-3 py-2 text-xs font-medium transition cursor-pointer ${
                    activeTab === t.id
                      ? 'border-emerald-400 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="sm:hidden">{t.shortLabel}</span>
                  <span className="hidden sm:inline">{t.label}</span>
                </button>
              );
            })}
          </div>
          {tabScrollFade.canScrollLeft && (
            <div
              aria-hidden="true"
              data-tab-fade="left"
              className="sm:hidden pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-slate-950 via-slate-950/85 to-transparent flex items-center justify-start pl-1"
            >
              <ChevronLeft className="h-3.5 w-3.5 text-slate-400/90" />
            </div>
          )}
          {tabScrollFade.canScrollRight && (
            <div
              aria-hidden="true"
              data-tab-fade="right"
              className="sm:hidden pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-slate-950 via-slate-950/85 to-transparent flex items-center justify-end pr-1.5"
            >
              <ChevronRight className="h-3.5 w-3.5 text-slate-400/90" />
            </div>
          )}
        </div>
      }
    >
          {/* Mobile-only compact intelligence tags & 44px action bar (keeps sticky sheet header slim on Android) */}
          <div className="sm:hidden space-y-2.5 rounded-xl border border-slate-800/90 bg-slate-950/60 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {analysis.bestIpRole && (
                <span className="rounded-md bg-sky-500/15 border border-sky-500/35 px-2 py-0.5 text-micro font-semibold text-sky-300">
                  Best Fit: {analysis.bestIpRole.role.name} · {analysis.bestIpRole.fitPct}%
                </span>
              )}
              {(() => {
                const meta = evaluatePlayerMetaScore(player);
                return meta.metaScore !== null ? (
                  <MetaRatingBadge player={player} className="text-micro" />
                ) : null;
              })()}
              {player.squadUnit && player.squadUnit !== 'First Team' && (
                <span className="rounded-md bg-indigo-500/15 border border-indigo-500/35 px-2 py-0.5 text-micro font-semibold text-indigo-300">
                  {player.squadUnit}
                </span>
              )}
              {player.onLoan && (
                <span className="rounded-md bg-purple-500/15 border border-purple-500/35 px-2 py-0.5 text-micro font-semibold text-purple-300">
                  On Loan
                </span>
              )}
              {player.onTrial && (
                <span className="rounded-md bg-cyan-500/15 border border-cyan-500/35 px-2 py-0.5 text-micro font-semibold text-cyan-300">
                  On Trial
                </span>
              )}
              {player.isCaptain && (
                <span className="rounded-md bg-amber-500/15 border border-amber-500/40 px-2 py-0.5 text-micro font-semibold text-amber-300">
                  Club Captain
                </span>
              )}
              {player.isViceCaptain && !player.isCaptain && (
                <span className="rounded-md bg-sky-500/15 border border-sky-500/40 px-2 py-0.5 text-micro font-semibold text-sky-300">
                  Vice-Captain
                </span>
              )}
              {player.morale && (
                <span className="rounded-md bg-slate-800 border border-slate-700 px-2 py-0.5 text-micro text-slate-300">
                  Morale: {player.morale}
                </span>
              )}
              <span className="rounded-md bg-slate-900 border border-slate-800 px-2 py-0.5 text-micro text-slate-400">
                {player.personality} · exp {formatContractExpiry(player.expires)}
              </span>
            </div>
            <PlayerQuickActionBar
              player={player}
              isManagedClubPlayer={isManagedClubPlayer}
              isTracked={isTracked}
              shortlists={shortlists}
              selectedShortlistId={selectedShortlistId}
              onSelectShortlistId={setSelectedShortlistId}
              exportFeedback={exportFeedback}
              shortlistFeedback={shortlistFeedback}
              onExportPng={handleExportPlayerCardPng}
              onToggleTrack={onToggleTrack}
              onAddRecruitment={onAddRecruitment}
              onShortlistAdd={handleShortlistAdd}
            />
          </div>

          {player.activeSuspensions && player.activeSuspensions.length > 0 && (() => {
            const appliesNext = player.activeSuspensions.some((b) =>
              isSuspensionActiveForCompetition(b, nextCompetitionName)
            );
            return (
              <div
                className={`rounded-xl border px-4 py-3 text-xs space-y-1 ${
                  appliesNext
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                <div
                  className={`font-bold uppercase tracking-wider ${
                    appliesNext ? 'text-rose-300' : 'text-amber-300'
                  }`}
                >
                  {appliesNext
                    ? 'Active Disciplinary Suspension — Do Not Select for Next Match'
                    : 'Other-Competition Suspension Only — Eligible for Next Match'}
                </div>
                {player.activeSuspensions.map((ban, idx) => (
                  <div key={`${ban.competitionName}-${idx}`}>
                    Banned for{' '}
                    <strong className="font-mono text-white">
                      {ban.matchesRemaining} match{ban.matchesRemaining === 1 ? '' : 'es'}
                    </strong>{' '}
                    in <strong>{ban.competitionName}</strong> ({ban.scope}) — {ban.reason}.
                  </div>
                ))}
              </div>
            );
          })()}

          {/* TAB 1: OVERVIEW (Instant Manager's Briefing) */}
          {activeTab === 'overview' && (
            <OverviewTab
              player={player}
              analysis={analysis}
              cardIntel={cardIntel}
              shortlistUpgrades={shortlistUpgrades}
              onOpenShortlistTarget={onOpenShortlistTarget}
              onClose={onClose}
            />
          )}

          {/* TAB 2: ATTRIBUTES */}
          {activeTab === 'attributes' && (
            <LazyBoundary
              scopeLabel="Player Attributes"
              fallback={
                <WorkspaceCardSkeleton
                  label="Player attributes"
                  heightClass="min-h-[320px]"
                  rows={4}
                />
              }
            >
              <AttributesTab
                player={player}
                scoutBadges={scoutBadges}
                traits={traits}
                formTrend={formTrend}
                isGoalkeeper={isGoalkeeper}
                gkAttrs={gkAttrs}
                technicalAttrs={technicalAttrs}
                mentalAttrs={mentalAttrs}
                physicalAttrs={physicalAttrs}
                highlightedKeys={highlightedKeys}
                scopedIpRoles={scopedIpRoles}
                scopedOopRoles={scopedOopRoles}
                effectiveIpRole={effectiveIpRole}
                effectiveOopRole={effectiveOopRole}
                naturalDefaults={naturalDefaults}
                mobileAttrGroup={mobileAttrGroup}
                onMobileAttrGroupChange={setMobileAttrGroup}
                onSelectIpRole={setSelectedIpRole}
                onSelectOopRole={setSelectedOopRole}
              />
            </LazyBoundary>
          )}

          {/* TAB 3: ROLES & PITCH */}
          {activeTab === 'positions' && (
            <LazyBoundary
              scopeLabel="Player Roles"
              fallback={
                <WorkspaceCardSkeleton
                  label="Player roles and pitch"
                  heightClass="min-h-[320px]"
                  rows={4}
                />
              }
            >
              <RolesTab player={player} analysis={analysis} />
            </LazyBoundary>
          )}

          {/* TAB 4: ENGINE & CHARTS */}
          {activeTab === 'metrics' && (
            <LazyBoundary
              scopeLabel="Player Engine & Charts"
              fallback={
                <ChartStackSkeleton
                  label="Player charts"
                  cards={2}
                  showRibbon={false}
                />
              }
            >
              <EngineTab
                player={player}
                analysis={analysis}
                squadPlayers={squadPlayers}
                divisionBenchmarks={divisionBenchmarks}
                effectiveIpRole={effectiveIpRole}
                effectiveOopRole={effectiveOopRole}
                highlightedPrimaryKeys={highlightedKeys.keySet}
                compareCandidates={compareCandidates}
                comparePlayerId={comparePlayerId}
                onComparePlayerChange={setComparePlayerId}
                resolvedComparePlayer={resolvedComparePlayer}
              />
            </LazyBoundary>
          )}

          {/* TAB 5: STATS & CONTRACT */}
          {activeTab === 'contract' && (
            <LazyBoundary
              scopeLabel="Player Contract & Stats"
              fallback={
                <WorkspaceCardSkeleton
                  label="Player contract and stats"
                  heightClass="min-h-[260px]"
                  rows={3}
                />
              }
            >
              <ContractTab player={player} analysis={analysis} />
            </LazyBoundary>
          )}
    </MobileSheetFrame>
  );
};
