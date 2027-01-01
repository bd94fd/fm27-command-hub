import React, { useEffect, useRef, useState } from 'react';
import { useRovingTablist } from '../hooks/useRovingTablist';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { ToggleButton } from './ToggleButton';
import { PrimaryButton } from './ui/PrimaryButton';
import { useCurrency } from '../context/CurrencyContext';
import {
  formatExactWeeklyWage,
  formatPlayedMinutes,
  formatWeeklyWage,
  MISSING_VALUE,
} from '../utils/formatting';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Clock,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { PlayerRecord } from '../types/fm27';
import { VERIFIED_FM27_PATCH_LABEL } from '../data/fm27GuidanceRegistry';
import {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import { evaluateScoutTargetCard } from '../utils/cardIntelligenceEngine';
import { evaluateTargetEligibility } from '../utils/fifaEligibility';
import type { ClubDnaPillarWeights } from '../utils/clubDnaEngine';
import type { ShortlistTargetAdvice } from '../utils/shortlistAdviceEngine';
import { formatAgentQuoteBadge, type ShortlistAgentQuote } from '../utils/shortlistAgentQuotes';
import { AttributeRadarChart, PercentilePizzaChart } from './charts/PlayerRadarAndPizzaCharts';
import { MobileSheetFrame } from './MobileSheetFrame';
import { InlineMetricStrip } from './shell/InlineMetricStrip';
import { StatusBadge } from './ui/StatusBadge';
import { SectionHeading } from './ui/SectionHeading';
import { formatAge, formatContractExpiry, formatNation } from '../utils/displayValue';
import { captureEvent } from '../utils/telemetry';

export interface ScoutTargetDetailModalProps {
  target: RecruitmentTarget | null;
  shortlistAdvice?: ShortlistTargetAdvice | null;
  agentQuote: ShortlistAgentQuote | null;
  managedClubCountry?: string | null;
  gameDateIso?: string | null;
  squadPlayers: PlayerRecord[];
  divisionBenchmarks?: DivisionBenchmarks | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  governance?: ClubGovernanceState | null;
  clubDnaWeights: ClubDnaPillarWeights;
  isTracked: boolean;
  onToggleTrack: (target: RecruitmentTarget) => void;
  onAskAnalyst: (prompt: string) => void;
  onClose: () => void;
  zIndexClass?: string;
}

type DossierTab = 'fit' | 'attributes' | 'compare';

const DOSSIER_TABS: readonly DossierTab[] = ['fit', 'attributes', 'compare'];

const TONE_TEXT: Record<string, string> = {
  emerald: 'text-emerald-300',
  sky: 'text-sky-300',
  teal: 'text-emerald-300',
  purple: 'text-sky-300',
  amber: 'text-amber-300',
  rose: 'text-rose-300',
  slate: 'text-slate-300',
};

const TONE_BORDER: Record<string, string> = {
  emerald: 'border-emerald-500/40 bg-emerald-500/10',
  sky: 'border-sky-500/40 bg-sky-500/10',
  teal: 'border-emerald-500/40 bg-emerald-500/10',
  purple: 'border-sky-500/40 bg-sky-500/10',
  amber: 'border-amber-500/40 bg-amber-500/10',
  rose: 'border-rose-500/40 bg-rose-500/10',
  slate: 'border-slate-700 bg-slate-900/70',
};

const OUTFIELD_ATTR_GROUPS: Array<{
  title: string;
  items: Array<{ key: keyof PlayerRecord['attributes']; label: string }>;
}> = [
  {
    title: 'Technical',
    items: [
      { key: 'corners', label: 'Corners' },
      { key: 'crossing', label: 'Crossing' },
      { key: 'dribbling', label: 'Dribbling' },
      { key: 'finishing', label: 'Finishing' },
      { key: 'firstTouch', label: 'First Touch' },
      { key: 'freeKicks', label: 'Free Kicks' },
      { key: 'heading', label: 'Heading' },
      { key: 'longShots', label: 'Long Shots' },
      { key: 'longThrows', label: 'Long Throws' },
      { key: 'marking', label: 'Marking' },
      { key: 'passing', label: 'Passing' },
      { key: 'penalties', label: 'Penalties' },
      { key: 'tackling', label: 'Tackling' },
      { key: 'technique', label: 'Technique' },
    ],
  },
  {
    title: 'Mental',
    items: [
      { key: 'aggression', label: 'Aggression' },
      { key: 'anticipation', label: 'Anticipation' },
      { key: 'bravery', label: 'Bravery' },
      { key: 'composure', label: 'Composure' },
      { key: 'concentration', label: 'Concentration' },
      { key: 'decisions', label: 'Decisions' },
      { key: 'determination', label: 'Determination' },
      { key: 'flair', label: 'Flair' },
      { key: 'leadership', label: 'Leadership' },
      { key: 'offTheBall', label: 'Off The Ball' },
      { key: 'positioning', label: 'Positioning' },
      { key: 'teamwork', label: 'Teamwork' },
      { key: 'vision', label: 'Vision' },
      { key: 'workRate', label: 'Work Rate' },
    ],
  },
  {
    title: 'Physical',
    items: [
      { key: 'acceleration', label: 'Acceleration' },
      { key: 'agility', label: 'Agility' },
      { key: 'balance', label: 'Balance' },
      { key: 'jumpingReach', label: 'Jumping Reach' },
      { key: 'naturalFitness', label: 'Natural Fitness' },
      { key: 'pace', label: 'Pace' },
      { key: 'stamina', label: 'Stamina' },
      { key: 'strength', label: 'Strength' },
    ],
  },
];

const GK_ATTR_GROUP: Array<{ key: keyof PlayerRecord['attributes']; label: string }> = [
  { key: 'aerialReach', label: 'Aerial Reach' },
  { key: 'commandOfArea', label: 'Command of Area' },
  { key: 'communication', label: 'Communication' },
  { key: 'eccentricity', label: 'Eccentricity' },
  { key: 'handling', label: 'Handling' },
  { key: 'kicking', label: 'Kicking' },
  { key: 'oneOnOnes', label: 'One on Ones' },
  { key: 'punching', label: 'Punching' },
  { key: 'reflexes', label: 'Reflexes' },
  { key: 'rushingOut', label: 'Rushing Out' },
  { key: 'throwing', label: 'Throwing' },
];

function attrToneClass(val: number): string {
  if (val >= 16) return 'text-emerald-300 font-bold';
  if (val >= 13) return 'text-sky-300 font-semibold';
  if (val >= 10) return 'text-amber-200';
  return 'text-slate-400';
}

export const ScoutTargetDetailModal: React.FC<ScoutTargetDetailModalProps> = ({
  target,
  shortlistAdvice = null,
  agentQuote,
  managedClubCountry = null,
  gameDateIso = null,
  squadPlayers,
  divisionBenchmarks = null,
  lastMatchTactic = null,
  governance = null,
  clubDnaWeights,
  isTracked,
  onToggleTrack,
  onAskAnalyst,
  onClose,
  zIndexClass,
}) => {
  const { currencySymbol } = useCurrency();
  const isCompactViewport = useIsMobileViewport('compact');
  const [activeTab, setActiveTab] = useState<DossierTab>('fit');
  const wasOpenRef = useRef(false);
  const isOpen = Boolean(target);
  const hasVerifiedQuote = Boolean(
    agentQuote ? formatAgentQuoteBadge(agentQuote, currencySymbol) : null,
  );

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      captureEvent('entity_detail_modal_opened', {
        entity_kind: 'scout_target',
        viewport_class: isCompactViewport ? 'mobile' : 'desktop',
        has_switcher: false,
        is_managed_club: false,
        has_verified_quote: hasVerifiedQuote,
        is_tracked: isTracked,
      });
    }
    wasOpenRef.current = isOpen;
  }, [hasVerifiedQuote, isCompactViewport, isOpen, isTracked]);
  const handleTabChange = (nextTab: DossierTab) => {
    if (nextTab === activeTab) return;
    setActiveTab(nextTab);
    captureEvent('scout_dossier_tab_changed', { tab: nextTab });
  };
  const dossierTablist = useRovingTablist<DossierTab>({
    items: DOSSIER_TABS,
    activeId: activeTab,
    onChange: handleTabChange,
    ariaLabel: 'Scout dossier sections',
    idPrefix: 'scout-dossier',
  });

  useEffect(() => {
    setActiveTab('fit');
  }, [target?.uid]);

  if (!target) return null;

  const intel = evaluateScoutTargetCard(target, squadPlayers, {
    divisionBenchmarks,
    activeTactic: lastMatchTactic,
    governance,
    clubDnaWeights,
    currencySymbol,
  });

  const incumbent = shortlistAdvice?.targetIncumbent ?? intel.starterRecord;
  const incumbentName = incumbent?.name ?? intel.starterName;
  const displayTone = shortlistAdvice?.badgeTone ?? intel.tone;
  const displayVerdict = shortlistAdvice?.tierLabel ?? intel.verdictLabel;
  const displayIpRole = shortlistAdvice?.bestIpRole ?? intel.bestIpRole;
  const displayOopRole = shortlistAdvice?.bestOopRole ?? intel.bestOopRole;
  const displayRoleFit = shortlistAdvice?.ipRoleFitPct ?? intel.bestRoleFitPct;
  const personality =
    shortlistAdvice?.character.personalityLabel || target.personality || 'Balanced';
  const currentClubWage = Math.round(target.currentWagePw ?? 0);
  const knownDemandedWage = Math.round(target.demandedWageEur ?? 0);
  const verifiedQuoteBadge = agentQuote ? formatAgentQuoteBadge(agentQuote, currencySymbol) : null;
  const wageStatusLabel = verifiedQuoteBadge
    ? verifiedQuoteBadge.label
    : target.isFreeAgent
      ? knownDemandedWage > 0
        ? `Demand ${formatWeeklyWage(knownDemandedWage, currencySymbol)}`
        : 'Free Agent · wage demand unverified'
      : currentClubWage > 0
        ? `Current club wage ${formatWeeklyWage(currentClubWage, currencySymbol)} (demand unverified)`
        : 'Wage demand unverified';
  const wageExactTitle = verifiedQuoteBadge
    ? undefined
    : target.isFreeAgent
      ? knownDemandedWage > 0
        ? `Exact: ${formatExactWeeklyWage(knownDemandedWage, currencySymbol)}`
        : undefined
      : currentClubWage > 0
        ? `Exact: ${formatExactWeeklyWage(currentClubWage, currencySymbol)}`
        : undefined;
  const clubLabel = target.currentClub || 'Unattached';
  const isGk = (target.primaryPosition || '').toUpperCase().includes('GK');

  const posEntries = Object.entries(
    target.positionRatings || intel.syntheticPlayerRecord.positionRatings || {},
  )
    .filter(([, v]) => typeof v === 'number' && v >= 12)
    .sort((a, b) => b[1] - a[1]);

  const handleAsk = () => {
    captureEvent('scout_dossier_analyst_handoff', {
      has_verified_quote: Boolean(verifiedQuoteBadge),
    });
    const prompt = verifiedQuoteBadge
      ? `Give me a realistic FM27 ${VERIFIED_FM27_PATCH_LABEL} shortlist verdict on ${target.name} (${target.primaryPosition}, Age ${formatAge(target.age)}, ${clubLabel}, Personality: ${personality}, VERIFIED ${verifiedQuoteBadge.label}${agentQuote?.notes ? ` · Note: "${agentQuote.notes}"` : ''}, expires ${formatContractExpiry(target.expires)}). Evaluate his tactical fit NOW vs long-term (keeping any loan strictly as 1-season cover), compare him directly against ${incumbentName || 'our current starter'} for ${displayIpRole} IP / ${displayOopRole} OOP, and give a clear go/no-go verdict using our real club finances and verified agent quote.`
      : `Give me a realistic FM27 ${VERIFIED_FM27_PATCH_LABEL} shortlist verdict on ${target.name} (${target.primaryPosition}, Age ${formatAge(target.age)}, ${clubLabel}, Personality: ${personality}, ${wageStatusLabel}, ${shortlistAdvice?.budget.feeLabel || intel.valueTag}, expires ${formatContractExpiry(target.expires)}). Evaluate his tactical fit NOW vs long-term (keeping any loan strictly as 1-season cover), compare him directly against ${incumbentName || 'our current starter'} for ${displayIpRole} IP / ${displayOopRole} OOP, be honest about what is unverified (interest, real wage demand, listing/loan terms, sell-on clauses, and unbanked exits), and tell me what to ask his agent in FM27 so I can reply with the real numbers.`;
    onClose();
    onAskAnalyst(prompt);
  };

  return (
    <MobileSheetFrame
      isOpen={Boolean(target)}
      onClose={onClose}
      ariaLabel={`Shortlist player profile for ${target.name}`}
      closeAriaLabel="Close player dossier"
      maxWidthClass="sm:max-w-3xl"
      zIndexClass={zIndexClass}
      bodyClassName="p-4 sm:p-6 space-y-4"
      header={
        <div className="min-w-0 flex flex-wrap items-center gap-2">
          <SectionHeading
            level={2}
            scale="section"
            className="text-white leading-tight break-words"
          >
            {target.name}
          </SectionHeading>
          <StatusBadge tone="info" size="xs" className="font-mono">
            {target.primaryPosition}
          </StatusBadge>
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <ToggleButton
            pressed={isTracked}
            onClick={() => onToggleTrack(target)}
            className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-2 rounded-lg px-4 text-xs font-semibold border transition-colors cursor-pointer ${
              isTracked
                ? 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                : 'border-slate-700 surface-recessed text-slate-200 hover:border-amber-400/40'
            }`}
          >
            {isTracked ? (
              <>
                <BookmarkCheck aria-hidden="true" className="h-4 w-4" /> ★ Priority Pinned
              </>
            ) : (
              <>
                <Bookmark aria-hidden="true" className="h-4 w-4" /> Pin Priority Target
              </>
            )}
          </ToggleButton>

          <PrimaryButton variant="info" onClick={handleAsk} className="gap-2">
            <MessageSquare aria-hidden="true" className="h-4 w-4" /> Ask Analyst About{' '}
            {target.name.split(' ').slice(-1)[0]}
          </PrimaryButton>
        </div>
      }
    >
      {/* Secondary Metadata & Summary (scrolls with dossier body on mobile/short viewports) */}
      <div data-testid="scout-dossier-metadata" className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {target.shortlistOrigin === 'in_game_shortlist' && (
            <StatusBadge tone="info" size="sm" className="uppercase tracking-wide font-bold">
              In-Game Shortlist
            </StatusBadge>
          )}
          {target.shortlistOrigin === 'save_market_scan' && (
            <StatusBadge tone="info" size="sm" className="uppercase tracking-wide font-bold">
              {target.marketCohort === 'release_clause'
                ? 'Release Clauses'
                : target.marketCohort === 'surplus_pool'
                  ? 'Surplus / League Pool'
                  : 'Expiring Market'}
            </StatusBadge>
          )}
          <span className="text-xs text-slate-400">
            Age {formatAge(target.age)} · {formatNation(target.nationality)}
            {target.secondNationality
              ? ` / ${formatNation(target.secondNationality)} (Dual)`
              : ''}{' '}
            · {clubLabel}
          </span>
        </div>
        <p className="text-xs text-slate-400">
          {personality}
          {target.preferredFoot ? ` · ${target.preferredFoot} Foot` : ''}
          {target.heightCm ? ` · ${target.heightCm}cm` : ''} ·{' '}
          <span className="font-mono text-slate-200">
            {shortlistAdvice?.budget.feeLabel || intel.valueTag}
          </span>{' '}
          ·{' '}
          <span title={wageExactTitle} className="font-mono text-slate-200">
            {wageStatusLabel}
          </span>
        </p>
      </div>

      {/* 3-Tab Dossier Switcher */}
      <div
        {...dossierTablist.getTablistProps()}
        data-testid="scout-dossier-tab-bar"
        className="flex flex-wrap gap-1.5 rounded-xl surface-recessed border p-1"
      >
        {(
          [
            { id: 'fit', label: 'Fit & Verdict' },
            { id: 'attributes', label: '52 Attrs & Positions' },
            { id: 'compare', label: 'Head-to-Head' },
          ] as const
        ).map((tab, index) => (
          <button
            key={tab.id}
            {...dossierTablist.getTabProps(tab.id, index)}
            className={`flex-1 min-h-[44px] desktop-shell:min-h-[38px] rounded-lg px-2 py-1.5 text-xs font-semibold text-center whitespace-normal leading-snug transition cursor-pointer ${
              activeTab === tab.id
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div {...dossierTablist.getPanelProps(activeTab)}>
        {/* TAB 1: FIT & VERDICT (NOW VS FUTURE) */}
        {activeTab === 'fit' && (
          <div className="space-y-4">
            {/* Verdict Banner */}
            <div
              className={`rounded-xl border p-4 space-y-2 ${TONE_BORDER[displayTone] || TONE_BORDER.slate}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={`text-sm font-bold ${TONE_TEXT[displayTone] || 'text-white'}`}>
                  {displayVerdict}
                  {shortlistAdvice ? ` · ${shortlistAdvice.headline}` : ''}
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-200">
                  Club DNA {intel.dnaFitPct !== null ? `${intel.dnaFitPct}%` : '--'} · Role Fit{' '}
                  {displayRoleFit !== null ? `${displayRoleFit}%` : '--'}
                </span>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">
                {shortlistAdvice?.whyUpgradeOrHold || intel.inlineRationale}
              </p>
            </div>

            {/* How He Fits NOW vs IN FUTURE */}
            {shortlistAdvice && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 space-y-1.5">
                  <div className="flex items-center gap-1.5 type-label font-bold uppercase tracking-wider text-emerald-300">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    How He Helps Right Now
                  </div>
                  <p className="text-slate-200 leading-relaxed">{shortlistAdvice.howFitsNow}</p>
                </div>
                <div className="rounded-xl border border-sky-500/30 bg-sky-950/20 p-4 space-y-1.5">
                  <div className="flex items-center gap-1.5 type-label font-bold uppercase tracking-wider text-sky-300">
                    <Clock className="h-3.5 w-3.5 shrink-0" />
                    1–3 Year Future Outlook
                  </div>
                  <p className="text-slate-200 leading-relaxed">{shortlistAdvice.howFitsFuture}</p>
                </div>
              </div>
            )}

            {/* Deal Economics & Strict Budget Gate Strip */}
            <InlineMetricStrip
              ariaLabel="Deal economics and role fit summary"
              size="summary"
              className="grid-cols-1 sm:grid-cols-3 py-2"
              items={[
                {
                  id: 'dual-phase-roles',
                  label: 'FM27 Dual-Phase Roles',
                  value:
                    displayRoleFit !== null
                      ? `IP: ${displayIpRole} (${displayRoleFit}%)`
                      : `IP: ${displayIpRole} (Unrated)`,
                  valueClassName: 'text-emerald-300',
                  sublabel: `OOP: ${displayOopRole}${shortlistAdvice ? ` (${shortlistAdvice.oopRoleFitPct}%)` : ''}`,
                  sublabelClassName: 'font-semibold text-sky-300',
                },
                {
                  id: 'incumbent-comparison',
                  label: `vs. ${shortlistAdvice?.incumbentRoleLabel || 'Current Starter'}`,
                  value: incumbentName || 'Fills open depth slot',
                  valueClassName: 'text-white',
                  sublabel:
                    shortlistAdvice?.footballDelta != null
                      ? `${shortlistAdvice.footballDelta > 0 ? '+' : ''}${shortlistAdvice.footballDelta.toFixed(1)} overall role/DNA delta`
                      : intel.starterDnaDelta != null
                        ? `${intel.starterDnaDelta > 0 ? '+' : ''}${intel.starterDnaDelta}% Club DNA delta`
                        : 'Direct gap coverage',
                  sublabelClassName: `font-mono tabular-nums ${
                    (shortlistAdvice?.footballDelta ?? intel.starterDnaDelta ?? 0) >= 0
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                  }`,
                },
                {
                  id: 'budget-gate',
                  label: (
                    <span className="inline-flex items-center gap-1">
                      {shortlistAdvice?.budget.passesBudgetGate === false ? (
                        <AlertTriangle className="h-3 w-3 text-amber-400 shrink-0" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />
                      )}
                      Budget Gate &amp; Deal
                    </span>
                  ),
                  value: shortlistAdvice?.budget.feeLabel || intel.valueTag,
                  valueClassName: 'text-slate-100',
                  sublabel:
                    shortlistAdvice?.dealStructureAdvice ||
                    intel.promiseTag ||
                    'Within club guidelines',
                },
              ]}
            />

            {/* Bid Estimator, Signing Realism (Rep vs You) & Loan Availability */}
            {shortlistAdvice &&
              (shortlistAdvice.bidEstimate ||
                shortlistAdvice.willingness ||
                shortlistAdvice.loanRealism) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {shortlistAdvice.bidEstimate && (
                    <div className="rounded-xl border surface-recessed p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="type-label font-bold uppercase tracking-wider text-slate-300">
                          Bid Estimator
                        </span>
                        <span className="type-meta text-slate-400">Deterministic Estimate</span>
                      </div>
                      {(shortlistAdvice.bidEstimate.openingBidLabel ||
                        shortlistAdvice.bidEstimate.askingRangeLabel ||
                        shortlistAdvice.bidEstimate.walkAwayLabel) && (
                        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-2 font-mono tabular-nums">
                          <div className="min-w-0 rounded-lg border border-slate-700/80 bg-slate-900/70 p-2">
                            <div className="type-meta font-sans text-slate-400">Opening Bid</div>
                            <div className="mt-0.5 type-kpi-value text-emerald-300 break-words tabular-nums">
                              {shortlistAdvice.bidEstimate.openingBidLabel ?? MISSING_VALUE}
                            </div>
                          </div>
                          <div className="min-w-0 rounded-lg border border-slate-700/80 bg-slate-900/70 p-2">
                            <div className="type-meta font-sans text-slate-400">Est. Asking</div>
                            <div className="mt-0.5 type-kpi-value text-white break-words tabular-nums">
                              {shortlistAdvice.bidEstimate.askingRangeLabel ?? MISSING_VALUE}
                            </div>
                          </div>
                          <div className="min-w-0 rounded-lg border border-slate-700/80 bg-slate-900/70 p-2">
                            <div className="type-meta font-sans text-slate-400">Walk-Away Cap</div>
                            <div className="mt-0.5 type-kpi-value text-amber-300 break-words tabular-nums">
                              {shortlistAdvice.bidEstimate.walkAwayLabel ?? MISSING_VALUE}
                            </div>
                          </div>
                        </div>
                      )}
                      <p className="type-meta text-slate-300 leading-relaxed">
                        {shortlistAdvice.bidEstimate.basisNote}
                      </p>
                      {shortlistAdvice.bidEstimate.instalmentTip && (
                        <p className="type-meta text-sky-300 leading-relaxed">
                          {shortlistAdvice.bidEstimate.instalmentTip}
                        </p>
                      )}
                      {shortlistAdvice.bidEstimate.sellOnTip && (
                        <p className="type-meta text-slate-300 leading-relaxed">
                          {shortlistAdvice.bidEstimate.sellOnTip}
                        </p>
                      )}
                      {shortlistAdvice.bidEstimate.u24TribunalWarning && (
                        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200 type-meta leading-relaxed flex items-start gap-2">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />
                          <span>{shortlistAdvice.bidEstimate.u24TribunalWarning}</span>
                        </div>
                      )}
                      {shortlistAdvice.bidEstimate.fifaMinorWarning && (
                        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200 type-meta leading-relaxed flex items-start gap-2">
                          <AlertTriangle
                            className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{shortlistAdvice.bidEstimate.fifaMinorWarning}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {!shortlistAdvice?.bidEstimate?.fifaMinorWarning &&
                    (() => {
                      const eligibilityWarning = evaluateTargetEligibility(target, {
                        managedClubCountry,
                        gameDateIso,
                      }).fifaMinorWarning;
                      if (!eligibilityWarning) return null;
                      return (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-amber-200 type-meta leading-relaxed flex items-start gap-2">
                          <AlertTriangle
                            className="h-4 w-4 text-amber-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{eligibilityWarning}</span>
                        </div>
                      );
                    })()}

                  {shortlistAdvice.willingness && (
                    <div className="rounded-xl border surface-recessed p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="type-label font-bold uppercase tracking-wider text-slate-300">
                          Rep vs You · Signing Realism
                        </span>
                        <StatusBadge
                          tone={
                            shortlistAdvice.willingness.verdict === 'Likely'
                              ? 'positive'
                              : shortlistAdvice.willingness.verdict === 'Possible'
                                ? 'warning'
                                : shortlistAdvice.willingness.verdict === 'Unlikely'
                                  ? 'critical'
                                  : 'neutral'
                          }
                          size="sm"
                          className="font-bold"
                        >
                          {shortlistAdvice.willingness.verdict}
                        </StatusBadge>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 type-meta font-mono tabular-nums text-slate-300">
                        {shortlistAdvice.willingness.repDelta !== null && (
                          <span>
                            Rep Gap vs You:{' '}
                            <strong
                              className={
                                shortlistAdvice.willingness.repDelta < 500
                                  ? 'text-emerald-300'
                                  : shortlistAdvice.willingness.repDelta < 1500
                                    ? 'text-amber-300'
                                    : 'text-rose-300'
                              }
                            >
                              {shortlistAdvice.willingness.repDelta > 0 ? '+' : ''}
                              {shortlistAdvice.willingness.repDelta.toLocaleString()}
                            </strong>
                          </span>
                        )}
                        {target.squadStatus && (
                          <span className="font-sans text-slate-400">
                            · Squad Status:{' '}
                            <strong className="text-slate-200">{target.squadStatus}</strong>
                          </span>
                        )}
                      </div>
                      <ul className="space-y-1 type-meta text-slate-300 list-disc pl-4">
                        {shortlistAdvice.willingness.reasons.map((reason, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {shortlistAdvice.loanRealism && (
                    <div
                      data-testid="loan-availability-promise-panel"
                      className="rounded-xl border surface-recessed p-4 space-y-2 sm:col-span-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="type-label font-bold uppercase tracking-wider text-slate-300">
                          Loan Availability &amp; Promise
                        </span>
                        <StatusBadge
                          tone={
                            shortlistAdvice.loanRealism.verdict === 'Realistic'
                              ? 'positive'
                              : shortlistAdvice.loanRealism.verdict === 'Stretch'
                                ? 'warning'
                                : 'critical'
                          }
                          size="sm"
                          className="font-bold"
                        >
                          {shortlistAdvice.loanRealism.verdict}
                        </StatusBadge>
                      </div>
                      <InlineMetricStrip
                        ariaLabel="Loan availability assessment"
                        size="compact"
                        gridClassName="grid-cols-1 sm:grid-cols-3"
                        items={[
                          {
                            id: 'parent-club-status',
                            label: 'Parent Club Status',
                            value: shortlistAdvice.loanRealism.parentClubStatus ?? 'Unverified',
                            valueClassName: 'font-sans text-white',
                          },
                          {
                            id: 'demanded-promise',
                            label: 'Demanded Promise',
                            value:
                              shortlistAdvice.loanRealism.demandedPromise ??
                              'Not Available for Loan',
                            valueClassName: 'font-sans text-slate-100',
                          },
                          {
                            id: 'offered-role',
                            label: 'Your Offered Role',
                            value: shortlistAdvice.loanRealism.offeredRole,
                            sublabel: `Starter ${shortlistAdvice.loanRealism.starterFloor.toFixed(1)}★ / Rot ${shortlistAdvice.loanRealism.rotationFloor.toFixed(1)}★`,
                            sublabelClassName: 'font-mono tabular-nums text-slate-400',
                            valueClassName: `font-sans ${
                              shortlistAdvice.loanRealism.verdict === 'Realistic'
                                ? 'text-emerald-300'
                                : shortlistAdvice.loanRealism.verdict === 'Stretch'
                                  ? 'text-amber-300'
                                  : 'text-rose-300'
                            }`,
                          },
                        ]}
                      />
                      <ul className="space-y-1 type-meta text-slate-300 list-disc pl-4">
                        {shortlistAdvice.loanRealism.reasons.map((reason, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

            {/* Season Output Breakdown Panel */}
            <div className="rounded-xl border surface-recessed p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="type-label font-bold uppercase tracking-wider text-slate-200">
                    Season Output
                  </div>
                  {target.seasonStats ? (
                    <div className="type-meta font-mono tabular-nums text-slate-400 mt-0.5">
                      {formatPlayedMinutes(target.seasonStats.minutes)} ·{' '}
                      {target.seasonStats.starts} ({target.seasonStats.subApps}) apps
                    </div>
                  ) : null}
                </div>
                {target.seasonStats && (
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-sm font-bold text-white">
                      {target.seasonStats.averageRating !== null
                        ? `${target.seasonStats.averageRating.toFixed(2)} Avg Rating`
                        : `${MISSING_VALUE} Avg Rating`}
                      {target.seasonStats.minutes >= 450 &&
                        target.seasonStats.ratingVsLeaguePeer !== null && (
                          <span
                            className={`ml-1.5 text-xs font-semibold ${
                              target.seasonStats.ratingVsLeaguePeer >= 0
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                            }`}
                          >
                            ({target.seasonStats.ratingVsLeaguePeer > 0 ? '+' : ''}
                            {target.seasonStats.ratingVsLeaguePeer.toFixed(2)} vs peers)
                          </span>
                        )}
                    </div>
                    {target.seasonStats.minutes >= 450 &&
                      target.seasonStats.leaguePeerMedianRating !== null && (
                        <div className="type-meta text-slate-400">
                          {target.seasonStats.leaguePeerMedianRating.toFixed(2)} League Peer Median
                        </div>
                      )}
                  </div>
                )}
              </div>

              {target.seasonStats ? (
                <>
                  {target.seasonStats.minutes >= 450 &&
                    target.seasonStats.averageRating !== null &&
                    target.seasonStats.leaguePeerMedianRating !== null &&
                    (() => {
                      const playerPct = Math.max(
                        0,
                        Math.min(100, ((target.seasonStats.averageRating - 6.0) / 2.0) * 100),
                      );
                      const medianPct = Math.max(
                        0,
                        Math.min(
                          100,
                          ((target.seasonStats.leaguePeerMedianRating - 6.0) / 2.0) * 100,
                        ),
                      );
                      return (
                        <div className="space-y-1">
                          <div className="relative h-2 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{ width: `${playerPct}%` }}
                            />
                            <div
                              className="absolute top-0 bottom-0 w-0.5 bg-sky-300"
                              style={{ left: `${medianPct}%` }}
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 type-meta font-mono tabular-nums text-slate-400">
                            <span>6.00</span>
                            <span className="text-sky-300">
                              {target.seasonStats.leaguePeerMedianRating.toFixed(2)} Median
                            </span>
                            <span className="text-emerald-300">
                              {target.seasonStats.averageRating.toFixed(2)}{' '}
                              {target.name.split(' ').slice(-1)[0]}
                            </span>
                            <span>8.00</span>
                          </div>
                        </div>
                      );
                    })()}

                  <InlineMetricStrip
                    ariaLabel="Season per-90 output"
                    size="summary"
                    gridClassName="grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"
                    items={[
                      {
                        id: 'g-90',
                        label: 'G/90',
                        value:
                          target.seasonStats.goalsPer90 !== null
                            ? target.seasonStats.goalsPer90.toFixed(2)
                            : MISSING_VALUE,
                      },
                      {
                        id: 'xg-90',
                        label: 'xG/90',
                        value:
                          target.seasonStats.xGPer90 !== null
                            ? target.seasonStats.xGPer90.toFixed(2)
                            : MISSING_VALUE,
                      },
                      {
                        id: 'a-90',
                        label: 'A/90',
                        value:
                          target.seasonStats.assistsPer90 !== null
                            ? target.seasonStats.assistsPer90.toFixed(2)
                            : MISSING_VALUE,
                      },
                      {
                        id: 'xa-90',
                        label: 'xA/90',
                        value:
                          target.seasonStats.xAPer90 !== null
                            ? target.seasonStats.xAPer90.toFixed(2)
                            : MISSING_VALUE,
                      },
                      {
                        id: 'kp-90',
                        label: 'Key Passes/90',
                        value:
                          target.seasonStats.keyPassesPer90 !== null
                            ? target.seasonStats.keyPassesPer90.toFixed(2)
                            : MISSING_VALUE,
                      },
                      {
                        id: 'ti-90',
                        label: 'Tck+Int/90',
                        value:
                          target.seasonStats.tacklesIntPer90 !== null
                            ? target.seasonStats.tacklesIntPer90.toFixed(2)
                            : MISSING_VALUE,
                      },
                    ]}
                  />

                  {target.seasonStats.minutes >= 450 &&
                    (target.seasonStats.goalsMinusXg !== null ||
                      target.seasonStats.assistsMinusXa !== null) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80 type-meta font-mono tabular-nums">
                        {target.seasonStats.goalsMinusXg !== null && (
                          <span
                            className={
                              target.seasonStats.goalsMinusXg >= 0
                                ? 'text-emerald-300 font-semibold'
                                : 'text-amber-300 font-semibold'
                            }
                          >
                            {target.seasonStats.goalsMinusXg > 0 ? '+' : ''}
                            {target.seasonStats.goalsMinusXg.toFixed(2)} Goals vs xG (
                            {target.seasonStats.goals}G /{' '}
                            {target.seasonStats.expectedGoals?.toFixed(2) ?? MISSING_VALUE} xG)
                          </span>
                        )}
                        {target.seasonStats.assistsMinusXa !== null && (
                          <span
                            className={
                              target.seasonStats.assistsMinusXa >= 0
                                ? 'text-sky-300 font-semibold'
                                : 'text-amber-300 font-semibold'
                            }
                          >
                            {target.seasonStats.assistsMinusXa > 0 ? '+' : ''}
                            {target.seasonStats.assistsMinusXa.toFixed(2)} Assists vs xA (
                            {target.seasonStats.assists}A /{' '}
                            {target.seasonStats.expectedAssists?.toFixed(2) ?? MISSING_VALUE} xA)
                          </span>
                        )}
                      </div>
                    )}
                </>
              ) : (
                <p className="type-meta text-slate-400">
                  No current-season match output decoded for this target yet (run Full Sync to load
                  external season stats).
                </p>
              )}
            </div>

            {/* Personality, Scout Badges & Traits */}
            <div className="rounded-xl border surface-recessed p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="type-label font-bold uppercase tracking-wider text-slate-400">
                  Personality, Reliability &amp; Player Traits
                </span>
                <span className="font-mono type-meta text-slate-200">
                  {personality} · Det {intel.syntheticPlayerRecord.attributes.determination}/20
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(target.scoutBadges || []).map((badge) => (
                  <StatusBadge
                    key={badge}
                    tone={badge === 'Injury-Prone' ? 'critical' : 'positive'}
                    size="sm"
                  >
                    {badge}
                  </StatusBadge>
                ))}
                {(shortlistAdvice?.character.traitNotes || []).map((note, idx) => (
                  <StatusBadge key={idx} tone={note.startsWith('!') ? 'warning' : 'info'} size="sm">
                    {note}
                  </StatusBadge>
                ))}
                {(!target.traits || target.traits.length === 0) &&
                  (!target.scoutBadges || target.scoutBadges.length === 0) && (
                    <span className="type-meta text-slate-400">
                      No special traits or reliability flags recorded in save.
                    </span>
                  )}
              </div>
            </div>

            {/* Tactical Fit, Strengths & Risks */}
            <div className="grid grid-cols-1 sm:grid-cols-3 rounded-xl border surface-recessed divide-y sm:divide-y-0 sm:divide-x divide-slate-800/80 text-xs">
              <div className="p-3 space-y-1">
                <div className="flex items-center gap-1.5 type-label uppercase tracking-wider text-emerald-400 font-semibold">
                  <TrendingUp className="h-3.5 w-3.5" /> Top Strength
                </div>
                <p className="text-slate-200">{intel.topStrength}</p>
              </div>
              <div className="p-3 space-y-1">
                <div className="flex items-center gap-1.5 type-label uppercase tracking-wider text-amber-400 font-semibold">
                  <ShieldCheck className="h-3.5 w-3.5" /> Primary Risk
                </div>
                <p className="text-slate-200">
                  {shortlistAdvice?.character.riskSignals.length
                    ? shortlistAdvice.character.riskSignals.join(' · ')
                    : intel.primaryRisk}
                </p>
              </div>
              <div className="p-3 space-y-1">
                <div className="type-label uppercase tracking-wider text-sky-400 font-semibold">
                  Active Tactic Fit
                </div>
                <p className="text-slate-200">{intel.tacticalFitNote}</p>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: FULL 52 ATTRIBUTES & POSITIONAL FAMILIARITY */}
        {activeTab === 'attributes' && (
          <div className="space-y-4">
            {posEntries.length > 0 && (
              <div className="rounded-xl border surface-recessed p-4 space-y-2">
                <div className="type-label font-bold uppercase tracking-wider text-slate-400">
                  Positional Familiarity (1–20)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {posEntries.map(([code, rating]) => (
                    <StatusBadge
                      key={code}
                      tone={rating >= 18 ? 'positive' : rating >= 15 ? 'info' : 'warning'}
                      size="sm"
                      className="font-mono tabular-nums"
                    >
                      {code}: {rating}/20
                    </StatusBadge>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(isGk
                ? [
                    { title: 'Goalkeeping', items: GK_ATTR_GROUP },
                    OUTFIELD_ATTR_GROUPS[1],
                    OUTFIELD_ATTR_GROUPS[2],
                  ]
                : OUTFIELD_ATTR_GROUPS
              ).map((group) => (
                <div
                  key={group.title}
                  className="rounded-xl border surface-recessed p-3 space-y-1.5"
                >
                  <div className="type-label font-bold uppercase tracking-wider text-emerald-400 pb-1 border-b border-slate-800">
                    {group.title}
                  </div>
                  {group.items.map((item) => {
                    const val = Math.round(
                      Number(intel.syntheticPlayerRecord.attributes[item.key] ?? 10),
                    );
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between text-xs py-0.5"
                      >
                        <span className="text-slate-300">{item.label}</span>
                        <span className={`font-mono tabular-nums ${attrToneClass(val)}`}>
                          {val}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: HEAD-TO-HEAD VISUAL COMPARISON */}
        {activeTab === 'compare' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border surface-recessed p-4 flex items-center justify-center">
                <PercentilePizzaChart
                  slices={intel.pizzaSlices}
                  playerName={target.name}
                  subtitle="8-spoke percentile vs. squad & division"
                  size={255}
                />
              </div>
              <div className="rounded-xl border surface-recessed p-4 flex items-center justify-center">
                <AttributeRadarChart
                  player={intel.syntheticPlayerRecord}
                  comparePlayer={incumbent}
                  size={250}
                />
              </div>
            </div>

            {shortlistAdvice?.comparison && incumbent && (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
                {shortlistAdvice.comparison.radarAxes.map((ax) => (
                  <div
                    key={ax.label}
                    className="min-w-0 rounded-xl border surface-recessed px-3 py-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs font-mono"
                  >
                    <span className="text-slate-300 font-semibold">{ax.label}</span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-emerald-300 font-bold">{ax.targetVal}</span>
                      <span className="text-slate-500">/</span>
                      <span className="text-sky-300">{ax.starterVal}</span>
                      <StatusBadge
                        tone={ax.delta > 0 ? 'positive' : ax.delta < 0 ? 'critical' : 'neutral'}
                        wrap={false}
                      >
                        {ax.delta > 0 ? `+${ax.delta}` : ax.delta}
                      </StatusBadge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </MobileSheetFrame>
  );
};
