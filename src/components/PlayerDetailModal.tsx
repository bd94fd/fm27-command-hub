import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import {
  ChevronLeft,
  ChevronRight,
  LayoutDashboard,
  Shield,
  Sparkles,
  User,
  Zap,
} from 'lucide-react';
import { LazyBoundary } from './LazyBoundary';
import { ChartStackSkeleton, WorkspaceCardSkeleton } from './WorkspaceSkeletons';
import { MobileSheetFrame } from './MobileSheetFrame';
import { SectionHeading } from './ui/SectionHeading';
import { DetailEntitySwitcherBar } from './DetailEntitySwitcherBar';
import { shouldResetDetailTabOnPlayerChange } from '../utils/detailEntitySwitcher';
import { OverviewTab } from './player-detail/OverviewTab';
import { formatFootLabel, normalizeAttrKey, readOptionalAttr } from '../utils/playerDetailFormat';
import { PlayerQuickActionBar } from './PlayerModalMobileStrip';
import { feedback } from '../utils/feedbackBus';
import {
  captureEvent,
  runTrackedReportExport,
  type PlayerDetailAttrFilterGroupValue,
  type PlayerDetailQuickActionSurfaceValue,
} from '../utils/telemetry';
import { buildRoleWeightKey } from '../utils/roleAttributeFit';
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
  FM27_ROLE_ATTR_MAP,
  findCanonicalFm27Role,
  getNaturalRolesForPlayer,
  resolveNaturalDefaultRoles,
} from '../utils/fm27RoleMatcher';

import { formatAge, formatContractExpiry, formatNation } from '../utils/displayValue';
import {
  MISSING_VALUE,
  formatCappedMarketValueLabel,
  formatCompactMoney,
  formatStarRating,
  formatWeeklyWage,
} from '../utils/formatting';
import { useCurrency } from '../context/CurrencyContext';
import {
  analyzePlayerCard,
  getPrimaryPositionCode,
  getRealShirtNumber,
} from '../utils/playerCardAnalysis';
import type { ActiveInjuryLike } from '../utils/individualTrainingAudit';
import { isSuspensionActiveForCompetition } from '../utils/suspensionHelpers';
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
import { useRovingTablist } from '../hooks/useRovingTablist';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { useRoleWeightProfiles } from '../hooks/useRoleWeightProfiles';

const AttributesTab = createRetryableLazy(
  () =>
    import('./player-detail/AttributesTab').then((m) => ({
      default: m.AttributesTab,
    })),
  'PlayerDetailModal:AttributesTab',
);
const ContractTab = createRetryableLazy(
  () =>
    import('./player-detail/ContractTab').then((m) => ({
      default: m.ContractTab,
    })),
  'PlayerDetailModal:ContractTab',
);
const RolesTab = createRetryableLazy(
  () =>
    import('./player-detail/RolesTab').then((m) => ({
      default: m.RolesTab,
    })),
  'PlayerDetailModal:RolesTab',
);
const EngineTab = createRetryableLazy(
  () =>
    import('./player-detail/EngineTab').then((m) => ({
      default: m.EngineTab,
    })),
  'PlayerDetailModal:EngineTab',
);

interface PlayerDetailModalProps {
  player: PlayerRecord | null;
  squadPlayers?: PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  divisionBenchmarks?: DivisionBenchmarks | null;
  governance?: ClubGovernanceState | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  nextCompetitionName?: string | null;
  saveDate?: string;
  activeInjuries?: readonly ActiveInjuryLike[];
  isFastSync?: boolean;
  isDemoMode?: boolean;
  playedMatchesCount?: number;
  shortlists: ShortlistRecord[];
  shortlistUpgrades?: ShortlistTargetAdvice[];
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onFindSimilar?: (player: PlayerRecord) => void;
  isManagedClubPlayer?: boolean;
  isTracked?: boolean;
  onClose: () => void;
  onAddRecruitment: (player: PlayerRecord) => void;
  onToggleTrack?: (player: PlayerRecord) => void;
  onAddToShortlist: (shortlistId: string, playerId: string) => void;
  onRequestFullSync?: () => void;
}

type DetailTab = 'overview' | 'attributes' | 'positions' | 'metrics' | 'contract';

const DETAIL_TAB_ORDER: readonly DetailTab[] = [
  'overview',
  'attributes',
  'positions',
  'metrics',
  'contract',
] as const;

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
  saveDate,
  activeInjuries,
  isFastSync = false,
  isDemoMode = false,
  playedMatchesCount,
  shortlists,
  shortlistUpgrades = [],
  onOpenShortlistTarget,
  onFindSimilar,
  isManagedClubPlayer = false,
  isTracked = false,
  onClose,
  onAddRecruitment,
  onToggleTrack,
  onAddToShortlist,
  onRequestFullSync,
}) => {
  const { currencySymbol } = useCurrency();
  const { activeRoleWeights } = useRoleWeightProfiles();
  const isCompactViewport = useIsMobileViewport('compact');
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const handleTabChange = useCallback(
    (nextTab: DetailTab) => {
      if (nextTab === activeTab) return;
      setActiveTab(nextTab);
      captureEvent('player_detail_tab_changed', { tab: nextTab });
    },
    [activeTab],
  );
  const detailTablist = useRovingTablist<DetailTab>({
    items: DETAIL_TAB_ORDER,
    activeId: activeTab,
    onChange: handleTabChange,
    ariaLabel: 'Player profile sections',
    idPrefix: 'player-detail',
  });
  const [mobileAttrGroup, setMobileAttrGroup] = useState<'all' | 'primary' | 'mental' | 'physical'>(
    'all',
  );
  const [selectedIpRole, setSelectedIpRole] = useState<string>('');
  const [selectedOopRole, setSelectedOopRole] = useState<string>('');
  const [comparePlayerId, setComparePlayerId] = useState<string>('__AUTO__');
  const [selectedShortlistId, setSelectedShortlistId] = useState<string>('');
  const [shortlistFeedback, setShortlistFeedback] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const prevPlayerIdRef = useRef<string | null>(null);
  const wasOpenRef = useRef(false);
  const isModalOpen = Boolean(player);
  const hasSwitcher = Boolean(onSelectPlayer && squadPlayers.length > 1);
  const hasShortlistUpgrades = shortlistUpgrades.length > 0;

  useEffect(() => {
    if (isModalOpen && !wasOpenRef.current) {
      captureEvent('entity_detail_modal_opened', {
        entity_kind: 'player',
        viewport_class: isCompactViewport ? 'mobile' : 'desktop',
        has_switcher: hasSwitcher,
        is_managed_club: isManagedClubPlayer,
        has_shortlist_upgrades: hasShortlistUpgrades,
        is_tracked: isTracked,
      });
    }
    wasOpenRef.current = isModalOpen;
  }, [
    hasShortlistUpgrades,
    hasSwitcher,
    isCompactViewport,
    isManagedClubPlayer,
    isModalOpen,
    isTracked,
  ]);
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
        : { canScrollLeft: nextLeft, canScrollRight: nextRight },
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
        ? analyzePlayerCard(
            player,
            squadPlayers,
            divisionBenchmarks,
            {
              isFastSync,
              playedMatchesCount,
            },
            saveDate,
            activeInjuries,
            activeRoleWeights,
          )
        : null,
    [
      player,
      squadPlayers,
      divisionBenchmarks,
      isFastSync,
      playedMatchesCount,
      saveDate,
      activeInjuries,
      activeRoleWeights,
    ],
  );

  const cardIntel = useMemo(
    () =>
      player
        ? evaluateSquadPlayerCard(player, squadPlayers, {
            divisionBenchmarks,
            activeTactic: lastMatchTactic,
            governance,
            isFastSync,
          })
        : null,
    [player, squadPlayers, divisionBenchmarks, lastMatchTactic, governance, isFastSync],
  );

  const naturalDefaults = useMemo(
    () =>
      player
        ? resolveNaturalDefaultRoles(player, { customRoleWeights: activeRoleWeights })
        : { ipRole: '', oopRole: '' },
    [player, activeRoleWeights],
  );

  const scopedIpRoles = useMemo(
    () => (player ? getNaturalRolesForPlayer(player, 'In Possession') : []),
    [player],
  );

  const scopedOopRoles = useMemo(
    () => (player ? getNaturalRolesForPlayer(player, 'Out of Possession') : []),
    [player],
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

    for (const [roleName, phase] of [
      [effectiveIpRole, 'In Possession'],
      [effectiveOopRole, 'Out of Possession'],
    ] as const) {
      if (!roleName) continue;
      const found = findCanonicalFm27Role(roleName, phase);
      if (found?.attributes) {
        for (const attrKey of found.attributes.primary) {
          keySet.add(normalizeAttrKey(attrKey));
        }
        for (const attrKey of found.attributes.secondary) {
          prefSet.add(normalizeAttrKey(attrKey));
        }
      } else if (found?.priorities) {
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
        ? squadPlayers.filter((p) => p.id !== player.id).sort((a, b) => b.ability - a.ability)
        : [],
    [player, squadPlayers],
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

  const handleShortlistAdd = (surface: PlayerDetailQuickActionSurfaceValue) => {
    const targetId = selectedShortlistId || shortlists[0]?.id;
    if (!targetId) return;
    captureEvent('player_detail_quick_action_clicked', {
      action: 'shortlist_add',
      surface,
      is_managed_club: isManagedClubPlayer,
    });
    onAddToShortlist(targetId, player.id);
    setShortlistFeedback('Added to shortlist');
    setTimeout(() => setShortlistFeedback(null), 2000);
  };

  const makeFindSimilarHandler = (surface: PlayerDetailQuickActionSurfaceValue) =>
    onFindSimilar
      ? (targetPlayer: PlayerRecord) => {
          captureEvent('player_detail_quick_action_clicked', {
            action: 'find_similar',
            surface,
            is_managed_club: isManagedClubPlayer,
          });
          onFindSimilar(targetPlayer);
        }
      : undefined;

  const makeToggleTrackHandler = (surface: PlayerDetailQuickActionSurfaceValue) =>
    onToggleTrack
      ? (targetPlayer: PlayerRecord) => {
          captureEvent('player_detail_quick_action_clicked', {
            action: 'track_toggle',
            surface,
            is_managed_club: isManagedClubPlayer,
          });
          onToggleTrack(targetPlayer);
        }
      : undefined;

  const makeAddRecruitmentHandler =
    (surface: PlayerDetailQuickActionSurfaceValue) => (targetPlayer: PlayerRecord) => {
      captureEvent('player_detail_quick_action_clicked', {
        action: 'track_toggle',
        surface,
        is_managed_club: isManagedClubPlayer,
      });
      onAddRecruitment(targetPlayer);
    };

  const handleSelectIpRole = (nextRole: string) => {
    if (nextRole === effectiveIpRole) return;
    setSelectedIpRole(nextRole);
    captureEvent('player_detail_role_fit_changed', {
      phase: 'in_possession',
      is_assigned_default: nextRole === naturalDefaults.ipRole,
      has_custom_weight: Boolean(activeRoleWeights?.[buildRoleWeightKey('in', nextRole)]),
    });
  };

  const handleSelectOopRole = (nextRole: string) => {
    if (nextRole === effectiveOopRole) return;
    setSelectedOopRole(nextRole);
    captureEvent('player_detail_role_fit_changed', {
      phase: 'out_of_possession',
      is_assigned_default: nextRole === naturalDefaults.oopRole,
      has_custom_weight: Boolean(activeRoleWeights?.[buildRoleWeightKey('out', nextRole)]),
    });
  };

  const handleMobileAttrGroupChange = (nextGroup: PlayerDetailAttrFilterGroupValue) => {
    if (nextGroup === mobileAttrGroup) return;
    setMobileAttrGroup(nextGroup);
    captureEvent('player_detail_attr_filter_changed', {
      group: nextGroup,
      is_goalkeeper: isGoalkeeper,
    });
  };

  const handleComparePlayerChange = (nextId: string) => {
    if (nextId === comparePlayerId) return;
    setComparePlayerId(nextId);
    captureEvent('player_detail_compare_changed', {
      mode: nextId === '__AUTO__' ? 'auto' : nextId === '__NONE__' ? 'none' : 'teammate',
      candidate_count: compareCandidates.length,
    });
  };

  const handleOpenShortlistTarget = onOpenShortlistTarget
    ? (target: RecruitmentTarget) => {
        captureEvent('player_detail_shortlist_upgrade_opened', {
          upgrade_count: shortlistUpgrades.length,
          has_multiple_upgrades: shortlistUpgrades.length > 1,
        });
        onOpenShortlistTarget(target);
      }
    : undefined;

  const handleExportPlayerCardPng = () => {
    void runTrackedReportExport(
      {
        reportKind: 'player_card',
        format: 'png',
        scope: 'player_detail.card_export',
        failureStage: 'render',
        prepareStage: 'prepare',
        message: 'Player card PNG export failed',
        prepareMessage: 'Player card PNG export module load failed',
      },
      async () => {
        const { buildPlayerCardModel, exportPlayerCardPng } =
          await import('../utils/playerCardExport');
        const model = buildPlayerCardModel({
          player,
          analysis,
          effectiveIpRole,
          effectiveOopRole,
          isGoalkeeper,
          scoutBadges,
          currencySymbol,
          isDemoMode,
        });
        return exportPlayerCardPng(model);
      },
    ).then((outcome) => {
      if (!outcome.ok) {
        feedback.error(`Could not export player card PNG for ${player.name}.`);
        return;
      }
      setExportFeedback('PNG Exported');
      feedback.success(`Exported player card PNG for ${player.name}.`);
      setTimeout(() => setExportFeedback(null), 2200);
    });
  };

  const dual = evaluateDualPhaseRoles(player, 1, activeRoleWeights);
  const headerPills: PrioritizedStatusPill[] = [];

  if (player.activeSuspensions && player.activeSuspensions.length > 0) {
    const nextBan = player.activeSuspensions.find((b) =>
      isSuspensionActiveForCompetition(b, nextCompetitionName),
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
      const scopeLabel = firstBan.scope === 'cup' ? 'CUP BAN ONLY' : 'OTHER-COMP BAN';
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

  const abilityLabel = formatStarRating(player.ability);
  const potentialLabel = formatStarRating(player.potential);
  headerPills.push({
    id: 'star-rating',
    label: `${abilityLabel} / ${potentialLabel}`,
    ariaLabel: `Current ability ${abilityLabel}, potential ${potentialLabel}`,
    title: 'Star rating relative to your current squad',
    tone: 'warning',
    priority: STATUS_PRIORITY.verdictOrFit,
  });

  if (analysis.bestIpRole) {
    const roleWords = analysis.bestIpRole.role.name
      .trim()
      .split(/[\s-]+/)
      .filter((w) => w.length > 0 && !/^(?:to|of|the|in|and)$/i.test(w));
    const compactRoleCode =
      roleWords.length >= 2
        ? roleWords.map((w) => w[0].toUpperCase()).join('')
        : analysis.bestIpRole.role.name === 'Goalkeeper'
          ? 'GK'
          : analysis.bestIpRole.role.name === 'Striker'
            ? 'ST'
            : analysis.bestIpRole.role.name.slice(0, 3).toUpperCase();
    headerPills.push({
      id: 'best-fit',
      label: `Best Fit: ${analysis.bestIpRole.role.name} · ${analysis.bestIpRole.fitPct}%`,
      compactLabel: `${compactRoleCode} · ${analysis.bestIpRole.fitPct}%`,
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

  const bestIpRoleName = analysis.bestIpRole?.role.name ?? dual.bestInPossession?.name ?? null;
  const bestOopRoleName = analysis.bestOopRole?.role.name ?? dual.bestOutOfPossession?.name ?? null;
  if (bestIpRoleName || bestOopRoleName) {
    const dualText = `IP ${bestIpRoleName ?? MISSING_VALUE} · OOP ${bestOopRoleName ?? MISSING_VALUE}`;
    headerPills.push({
      id: 'dual-phase',
      label: 'Dual-Phase',
      ariaLabel: `Dual-phase roles: ${dualText}`,
      title: `FM27 Dual-Phase Best Roles: ${dualText}`,
      tone: 'neutral',
      priority: STATUS_PRIORITY.secondaryMeta + 10,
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

  if (player.personality) {
    headerPills.push({
      id: 'personality',
      label: player.personality,
      ariaLabel: `Personality: ${player.personality}`,
      tone: 'neutral',
      priority: STATUS_PRIORITY.secondaryMeta + 4,
      detailLabel: 'Personality',
      detailValue: player.personality,
    });
  }

  if (player.expires) {
    const formattedExpiry = formatContractExpiry(player.expires);
    headerPills.push({
      id: 'contract-expiry',
      label: `Exp ${formattedExpiry}`,
      ariaLabel: `Contract expires ${formattedExpiry}`,
      tone: 'neutral',
      priority: STATUS_PRIORITY.secondaryMeta + 5,
      detailLabel: 'Contract Expiry',
      detailValue: formattedExpiry,
    });
  }

  const metaEval = evaluatePlayerMetaScore(player);
  const switcherProps =
    onSelectPlayer && squadPlayers.length > 1
      ? {
          entityLabel: 'player' as const,
          items: squadPlayers.map((p) => ({
            id: p.id,
            name: p.name,
            subtitle: `${p.position} · ${formatWeeklyWage(p.wagePw, currencySymbol)} · exp ${formatContractExpiry(p.expires)}`,
            badge: formatStarRating(p.ability),
          })),
          currentId: player.id,
          contextHint: DETAIL_TAB_LABELS[activeTab],
          onSelectId: (id: string) => {
            const next = squadPlayers.find((p) => p.id === id);
            if (next) onSelectPlayer(next);
          },
        }
      : null;

  const statusPillStrip = (
    <StatusPillOverflow
      pills={headerPills}
      maxVisible={STATUS_PILL_CAPS.modalHeader}
      mobileMaxVisible={2}
      mobileTwoRow
      desktopSingleRow
      popoverAriaLabel="Additional player status"
      size="sm"
      leadingSlot={
        <span className="rounded-md bg-slate-800 border border-slate-700 px-2 py-0.5 text-xs font-mono font-semibold text-slate-200 whitespace-nowrap shrink-0">
          {player.position}
        </span>
      }
      trailingSlot={metaEval.metaScore !== null ? <MetaRatingBadge player={player} /> : null}
    />
  );

  const headerMetadataSummary = [
    `Age ${formatAge(player.age)}`,
    formatNation(player.nation),
    formatFootLabel(player),
    ...(player.heightCm ? [`${player.heightCm} cm`] : []),
    ...(player.personality ? [player.personality] : []),
    `${formatWeeklyWage(player.wagePw, currencySymbol)} (exp ${formatContractExpiry(player.expires)})`,
    ...(player.marketValueCapped || player.marketValueState === 'capped'
      ? [formatCappedMarketValueLabel(currencySymbol, 'short')]
      : typeof player.marketValue === 'number' && player.marketValue > 0
        ? [formatCompactMoney(player.marketValue, currencySymbol)]
        : []),
  ].join(' · ');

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
        <div className="space-y-1.5 sm:space-y-0 short-viewport:space-y-1 min-w-0">
          {switcherProps && (
            <div className="sm:hidden short-viewport:block">
              <DetailEntitySwitcherBar {...switcherProps} compact />
            </div>
          )}
          <div className="flex items-center gap-2 sm:gap-3 short-viewport:gap-2 min-w-0">
            <div
              className="flex h-9 w-9 sm:h-10 sm:w-10 short-viewport:h-8 short-viewport:w-8 shrink-0 items-center justify-center rounded-xl bg-slate-800 border border-slate-700 text-slate-200 font-bold text-xs sm:text-sm short-viewport:text-xs font-mono"
              title={realNumber ? `Squad Number #${realNumber}` : `Primary Position: ${posCode}`}
            >
              {realNumber ? `#${realNumber}` : posCode}
            </div>
            <div className="min-w-0 flex-1">
              <SectionHeading
                level={2}
                scale="section"
                className="text-white leading-tight break-words"
              >
                {player.name}
              </SectionHeading>
              <p
                title={headerMetadataSummary}
                className="type-meta sm:text-xs text-slate-400 leading-snug truncate sm:whitespace-normal short-viewport:truncate"
              >
                Age {formatAge(player.age)} · {formatNation(player.nation)} ·{' '}
                {formatFootLabel(player)}
                {player.heightCm ? (
                  <span className="hidden sm:inline short-viewport:hidden">
                    {' '}
                    · {player.heightCm} cm
                  </span>
                ) : null}
                {player.personality ? (
                  <span className="hidden sm:inline short-viewport:hidden">
                    {' '}
                    · {player.personality}
                  </span>
                ) : null}{' '}
                · {formatWeeklyWage(player.wagePw, currencySymbol)}
                <span className="hidden sm:inline short-viewport:hidden">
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
        </div>
      }
      headerActions={
        <div className="hidden sm:flex short-viewport:hidden items-center gap-2 shrink-0">
          <div className="hidden sm:block short-viewport:hidden">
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
              onFindSimilar={makeFindSimilarHandler('desktop_header')}
              onToggleTrack={makeToggleTrackHandler('desktop_header')}
              onAddRecruitment={makeAddRecruitmentHandler('desktop_header')}
              onShortlistAdd={() => handleShortlistAdd('desktop_header')}
            />
          </div>
          {switcherProps && <DetailEntitySwitcherBar compact {...switcherProps} />}
        </div>
      }
      headerBottom={
        isCompactViewport ? undefined : (
          <div className="hidden desktop-shell:block">{statusPillStrip}</div>
        )
      }
      subHeader={
        <div className="relative border-b border-slate-800 surface-recessed">
          <div
            {...detailTablist.getTablistProps()}
            ref={tabStripRef}
            onScroll={updateTabScrollFade}
            className="flex gap-1 overflow-x-auto px-2 sm:px-5 scroll-pl-3 sm:scroll-pl-5 pt-1 no-scrollbar snap-x"
          >
            {(
              [
                {
                  id: 'overview',
                  label: 'Overview',
                  shortLabel: 'Overview',
                  icon: LayoutDashboard,
                },
                { id: 'attributes', label: 'Attributes', shortLabel: 'Attrs', icon: Sparkles },
                { id: 'positions', label: 'Roles & Pitch', shortLabel: 'Roles', icon: Shield },
                { id: 'metrics', label: 'Engine & Charts', shortLabel: 'Charts', icon: Zap },
                { id: 'contract', label: 'Stats & Contract', shortLabel: 'Contract', icon: User },
              ] as const
            ).map((t, index) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  {...detailTablist.getTabProps(t.id, index)}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] shrink-0 snap-start inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap border-b-2 px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                    activeTab === t.id
                      ? 'border-emerald-400 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon aria-hidden="true" className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0" />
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
              className="sm:hidden pointer-events-none absolute inset-y-0 left-0 w-10 bg-linear-to-r from-slate-950 via-slate-950/85 to-transparent flex items-center justify-start pl-1"
            >
              <ChevronLeft className="h-3.5 w-3.5 text-slate-400" />
            </div>
          )}
          {tabScrollFade.canScrollRight && (
            <div
              aria-hidden="true"
              data-tab-fade="right"
              className="sm:hidden pointer-events-none absolute inset-y-0 right-0 w-12 bg-linear-to-l from-slate-950 via-slate-950/85 to-transparent flex items-center justify-end pr-1.5"
            >
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            </div>
          )}
        </div>
      }
    >
      {/* Compact-viewport status pills move into scrollable body to keep fixed sheet chrome < 40% */}
      {isCompactViewport && <div className="desktop-shell:hidden">{statusPillStrip}</div>}

      {/* Mobile-only & short-viewport 44px quick action bar */}
      <div className="sm:hidden short-viewport:block rounded-xl border surface-recessed p-3">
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
          onFindSimilar={makeFindSimilarHandler('mobile_strip')}
          onToggleTrack={makeToggleTrackHandler('mobile_strip')}
          onAddRecruitment={makeAddRecruitmentHandler('mobile_strip')}
          onShortlistAdd={() => handleShortlistAdd('mobile_strip')}
        />
      </div>

      {player.activeSuspensions &&
        player.activeSuspensions.length > 0 &&
        (() => {
          const appliesNext = player.activeSuspensions.some((b) =>
            isSuspensionActiveForCompetition(b, nextCompetitionName),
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

      <div {...detailTablist.getPanelProps(activeTab)} className="space-y-4">
        {/* TAB 1: OVERVIEW (Instant Manager's Briefing) */}
        {activeTab === 'overview' && (
          <OverviewTab
            player={player}
            analysis={analysis}
            cardIntel={cardIntel}
            shortlistUpgrades={shortlistUpgrades}
            isFastSync={isFastSync}
            onOpenShortlistTarget={handleOpenShortlistTarget}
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
              customRoleWeights={activeRoleWeights}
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
              onMobileAttrGroupChange={handleMobileAttrGroupChange}
              onSelectIpRole={handleSelectIpRole}
              onSelectOopRole={handleSelectOopRole}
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
            fallback={<ChartStackSkeleton label="Player charts" cards={2} showRibbon={false} />}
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
              onComparePlayerChange={handleComparePlayerChange}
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
            <ContractTab
              player={player}
              analysis={analysis}
              onRequestFullSync={
                onRequestFullSync
                  ? () => {
                      onClose();
                      onRequestFullSync();
                    }
                  : undefined
              }
            />
          </LazyBoundary>
        )}
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
          data-testid="player-shortlist-status"
        >
          {shortlistFeedback ?? ''}
        </div>
      </div>
    </MobileSheetFrame>
  );
};
