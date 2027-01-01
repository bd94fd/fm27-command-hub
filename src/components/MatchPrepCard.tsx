/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import { EmptyStatePanel } from './EmptyStatePanel';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { PrimaryButton } from './ui/PrimaryButton';
import { DisclosureButton } from './DisclosureButton';
import {
  EMPTY_STATES,
  PARTIAL_IMPORT_EMPTY_STATES,
  resolveImportCoverage,
  type ImportCoverage,
} from '../utils/emptyStateCopy';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  ChevronDown,
  ChevronUp,
  Compass,
  Flag,
  History,
  Shield,
  Timer,
} from 'lucide-react';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import { ActiveSuspensionRecord, LeagueTableRow, NextOpponentScout } from '../types/fmSave';
import { HydratedSaveState } from '../utils/fmSaveHydrator';
import { FixtureRunInStrip } from './FixtureRunInStrip';
import { PoissonMatchOddsBlock } from './PoissonMatchOddsBlock';
import { buildFixtureRunInSummary, computeManagedXiOutfieldProfile } from '../utils/fixtureRunIn';
import { computeNextMatchPoissonOdds } from '../utils/leagueProjections';
import { formatDisplayDate } from '../utils/dateFormat';
import { MISSING_VALUE } from '../utils/formatting';
import { findRematchMemoryMatches, normalizeManagerNote } from '../utils/matchScopeHelpers';
import { captureEvent } from '../utils/telemetry';
import {
  buildSuspensionLookup,
  evaluatePlayerForSlot,
  formatSuspensionRemaining,
  getPlayerSuspension,
  SolvedSlot,
} from '../utils/bestXiSolver';

export interface MatchPrepCardProps {
  players: PlayerRecord[];
  matches?: MatchLogEntry[];
  activeSlots?: SolvedSlot[];
  hydratedFmSave: HydratedSaveState | null;
  importCoverage?: ImportCoverage;
  activeSuspensions?: ActiveSuspensionRecord[];
  clubName: string;
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onJumpToPitch?: () => void;
}

interface SetPieceTakers {
  corners: PlayerRecord | null;
  penalties: PlayerRecord | null;
  freeKicks: PlayerRecord | null;
}

function pickSetPieceTakers(pool: PlayerRecord[]): SetPieceTakers {
  const outfield = pool.filter((p) => !(p.position || '').toUpperCase().includes('GK'));
  if (outfield.length === 0) {
    return { corners: null, penalties: null, freeKicks: null };
  }

  const pickBest = (getter: (p: PlayerRecord) => number): PlayerRecord | null => {
    return [...outfield].sort((a, b) => {
      const diff = getter(b) - getter(a);
      if (diff !== 0) return diff;
      return b.ability - a.ability;
    })[0];
  };

  return {
    corners: pickBest((p) => p.attributes.corners ?? p.attributes.passing ?? 0),
    penalties: pickBest((p) => p.attributes.penalties ?? p.attributes.finishing ?? 0),
    freeKicks: pickBest((p) => p.attributes.freeKicks ?? p.attributes.passing ?? 0),
  };
}

const EMPTY_MATCHES: MatchLogEntry[] = [];

export const MatchPrepCard: React.FC<MatchPrepCardProps> = ({
  players,
  matches = EMPTY_MATCHES,
  activeSlots = [],
  hydratedFmSave,
  importCoverage,
  activeSuspensions = [],
  clubName,
  onRequestImport,
  onRequestFullSync,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
  onSelectPlayer,
  onJumpToPitch,
}) => {
  const decoded = hydratedFmSave?.decodedPayload ?? null;
  const hasLiveSave = Boolean(decoded) || players.length > 0;
  const effectiveCoverage =
    importCoverage ??
    resolveImportCoverage({
      hasHydratedFmSave: Boolean(hydratedFmSave),
      playerCount: players.length,
    });
  const isSquadViewImport = effectiveCoverage === 'squad_view' && players.length > 0;

  const nextFixtureObj = decoded?.upcomingFixtures?.[0] ?? null;
  const rematchNotes = useMemo(
    () =>
      nextFixtureObj
        ? findRematchMemoryMatches(
            matches,
            nextFixtureObj.opponent,
            nextFixtureObj.dateIso || nextFixtureObj.dateDmy,
          )
        : [],
    [matches, nextFixtureObj],
  );
  const [showEarlierRematchNotes, setShowEarlierRematchNotes] = useState(false);
  const earlierRematchPanelId = useId();
  const nextFixtureResetKey = `${nextFixtureObj?.opponent ?? ''}::${nextFixtureObj?.dateIso ?? nextFixtureObj?.dateDmy ?? ''}`;

  useEffect(() => {
    setShowEarlierRematchNotes(false);
  }, [nextFixtureResetKey]);

  const latestRematchNote = rematchNotes[0] ?? null;
  const earlierRematchNotes = rematchNotes.length > 1 ? rematchNotes.slice(1) : [];

  const leagueStanding = decoded?.leagueStanding ?? null;
  const isFastSync = Boolean(
    hydratedFmSave?.fastSync ?? decoded?.fastSync ?? decoded?.meta?.fastSync,
  );
  const fullSyncAction = onRequestFullSync ?? onRequestImport;
  const handleFullSyncClick = fullSyncAction
    ? () => {
        captureEvent('full_sync_cta_clicked', { source: 'match_prep' });
        fullSyncAction();
      }
    : undefined;

  const fixtureRunIn = useMemo(
    () => buildFixtureRunInSummary(decoded?.upcomingFixtures, leagueStanding),
    [decoded?.upcomingFixtures, leagueStanding],
  );

  const poissonOdds = useMemo(
    () =>
      computeNextMatchPoissonOdds({
        leagueStanding,
        upcomingFixtures: decoded?.upcomingFixtures,
        clubName: decoded?.meta?.clubName || clubName,
        clubUid: decoded?.clubUid ?? null,
      }),
    [
      leagueStanding,
      decoded?.upcomingFixtures,
      decoded?.meta?.clubName,
      decoded?.clubUid,
      clubName,
    ],
  );

  const nextOpponentScout: NextOpponentScout | null = useMemo(() => {
    const raw = decoded?.nextOpponentScout ?? null;
    if (!raw || typeof raw !== 'object') return null;
    return raw;
  }, [decoded?.nextOpponentScout]);

  // Resolve opponent standing from nextOpponentStanding or league_tables rows
  const opponentStanding = useMemo(() => {
    if (leagueStanding?.nextOpponentStanding) {
      return leagueStanding.nextOpponentStanding;
    }
    if (!nextFixtureObj || !leagueStanding?.rows?.length) return null;
    const oppLower = nextFixtureObj.opponent.trim().toLowerCase();
    const row: LeagueTableRow | undefined = leagueStanding.rows.find(
      (r) =>
        r.clubName.trim().toLowerCase() === oppLower ||
        r.clubName.trim().toLowerCase().includes(oppLower),
    );
    if (!row) return null;
    return {
      clubName: row.clubName,
      position: row.position,
      played: row.played,
      points: row.points,
      goalDiff: row.goalDifference,
    };
  }, [leagueStanding, nextFixtureObj]);

  const activeXiPlayers: PlayerRecord[] = useMemo(() => {
    const fromSlots = activeSlots.map((s) => s.player).filter((p): p is PlayerRecord => Boolean(p));
    if (fromSlots.length > 0) return fromSlots;
    return players.slice(0, 11);
  }, [activeSlots, players]);

  const suspensionLookup = useMemo(
    () => buildSuspensionLookup(players, activeSuspensions, nextFixtureObj?.competition ?? null),
    [players, activeSuspensions, nextFixtureObj],
  );

  // Active XI injury / ban / sharpness & durability warnings
  const xiWarnings = useMemo(() => {
    const items: Array<{
      playerId: string;
      playerRecord: PlayerRecord;
      player: string;
      badge: string;
      detail: string;
      severity: 'error' | 'warning';
    }> = [];
    for (const p of activeXiPlayers) {
      if (p.status === 'Injured') {
        items.push({
          playerId: p.id,
          playerRecord: p,
          player: p.name,
          badge: 'INJURED',
          detail: 'Flagged injured in save',
          severity: 'error',
        });
      }
      const ban = getPlayerSuspension(p, suspensionLookup);
      if (ban) {
        const duration = formatSuspensionRemaining(ban.matchesRemaining, '');
        items.push({
          playerId: p.id,
          playerRecord: p,
          player: p.name,
          badge: duration ? `BANNED (${duration})` : 'BANNED',
          detail: `${ban.competitionName} · ${ban.reason}`,
          severity: 'error',
        });
      }
      if (typeof p.sharpness === 'number' && p.sharpness < 65) {
        items.push({
          playerId: p.id,
          playerRecord: p,
          player: p.name,
          badge: `SHARP ${p.sharpness}%`,
          detail: 'Low match sharpness — build rhythm via bench cameo or reserves',
          severity: 'warning',
        });
      }
      if (
        p.scoutBadges?.some((b) => b.toLowerCase().includes('injury')) &&
        (p.attributes.stamina || 10) <= 11
      ) {
        items.push({
          playerId: p.id,
          playerRecord: p,
          player: p.name,
          badge: `LOAD RISK`,
          detail: `Injury-Prone · Stamina ${p.attributes.stamina} — plan 62' sub`,
          severity: 'warning',
        });
      }
    }
    return items;
  }, [activeXiPlayers, suspensionLookup]);

  // 62' & 75' stamina & durability substitution scripts (never subbing both starting CBs together)
  const subScripts = useMemo(() => {
    const xiIds = new Set(activeXiPlayers.map((p) => p.id));
    const bench = players.filter(
      (p) =>
        !xiIds.has(p.id) &&
        p.status !== 'Injured' &&
        !getPlayerSuspension(p, suspensionLookup) &&
        !(p.position || '').toUpperCase().includes('GK'),
    );

    const isCbSlot = (slot: SolvedSlot) => slot.positionGroup === 'Centre-Back';
    const isGkSlot = (slot: SolvedSlot) => slot.positionGroup === 'Goalkeeper';

    // Candidate non-GK starters sorted by lowest long-term durability (Stamina + Natural Fitness + Sharpness)
    const subCandidates =
      activeSlots.length > 0
        ? activeSlots
            .filter((s) => s.player && !isGkSlot(s))
            .sort((a, b) => {
              const aScore =
                (a.player!.attributes.stamina || 10) * 5 +
                (a.player!.attributes.naturalFitness || 10) * 3 +
                (a.player!.sharpness ?? 80);
              const bScore =
                (b.player!.attributes.stamina || 10) * 5 +
                (b.player!.attributes.naturalFitness || 10) * 3 +
                (b.player!.sharpness ?? 80);
              return aScore - bScore;
            })
        : [];

    const window62: string[] = [];
    const window75: string[] = [];
    const usedBenchIds = new Set<string>();
    let cbSubbedCount = 0;

    for (const slot of subCandidates) {
      if (!slot.player) continue;
      // Tactical continuity rule: NEVER sub both starting CBs when protecting a lead
      if (isCbSlot(slot) && cbSubbedCount >= 1) continue;

      const availableBench = bench.filter((b) => !usedBenchIds.has(b.id));
      if (availableBench.length === 0) break;

      const rankedBench = availableBench
        .map((candidate) => ({
          candidate,
          fit: evaluatePlayerForSlot(
            candidate,
            slot.positionGroup,
            slot.ipRole,
            slot.oopRole,
            slot.flank,
          ),
        }))
        .sort((a, b) => {
          if (a.fit.isNaturalPosition !== b.fit.isNaturalPosition) {
            return a.fit.isNaturalPosition ? -1 : 1;
          }
          if (b.fit.combinedFitPct !== a.fit.combinedFitPct) {
            return b.fit.combinedFitPct - a.fit.combinedFitPct;
          }
          return (b.candidate.sharpness ?? 80) - (a.candidate.sharpness ?? 80);
        });

      const bestMatch = rankedBench[0];
      if (!bestMatch || (!bestMatch.fit.isNaturalPosition && bestMatch.fit.combinedFitPct < 45)) {
        continue;
      }

      const replacement = bestMatch.candidate;
      usedBenchIds.add(replacement.id);
      if (isCbSlot(slot)) cbSubbedCount++;

      const sharpTag =
        typeof slot.player.sharpness === 'number' ? `, Shp ${slot.player.sharpness}%` : '';
      const line = `${replacement.name} (${replacement.position}, ${bestMatch.fit.combinedFitPct}% fit) ON for ${slot.player.name} (${slot.label}, Sta ${slot.player.attributes.stamina}${sharpTag})`;
      if (window62.length < 2) {
        window62.push(line);
      } else if (window75.length < 2) {
        window75.push(line);
      } else {
        break;
      }
    }

    return { window62, window75 };
  }, [activeSlots, activeXiPlayers, players, suspensionLookup]);

  // CamelCase set-piece takers (corners, penalties, freeKicks)
  const setPieceTakers = useMemo(() => pickSetPieceTakers(activeXiPlayers), [activeXiPlayers]);

  // Tactical home/away/table cues
  const tacticalCues = useMemo(() => {
    const cues: string[] = [];
    const venue = nextFixtureObj?.venue;
    const oppPos = opponentStanding?.position ?? null;
    const totalTeams = leagueStanding?.totalTeams ?? 16;

    if (venue === 'A' && oppPos !== null && oppPos <= 4) {
      cues.push(
        'Away at Top-4 Opponent: Start Balanced Mentality + Standard Tempo; lock both AML/AMR to Tracking Winger OOP.',
      );
    } else if (venue === 'A') {
      cues.push(
        'Away Fixture: Keep Mid Block + Higher Defensive Line (Step Up More OFF vs Pace 15+ strikers) and Balanced Ground Build-Up.',
      );
    } else if (venue === 'H' && oppPos !== null && oppPos > Math.ceil(totalTeams / 2)) {
      cues.push(
        'Home vs Lower-Half Opponent: Positive Mentality + Slightly Higher Tempo; attack half-spaces while keeping 3-man midfield intact.',
      );
    } else if (venue === 'H') {
      cues.push(
        'Home Fixture: Positive Mentality + Standard Passing Directness; batch all subs into 62m & 75m windows.',
      );
    } else {
      cues.push(
        'Tactical Baseline: Balanced Ground Build-Up, Tracking Wingers OOP, 1 structural tweak per 20-25m.',
      );
    }

    cues.push(
      'Dual-CB 90m Continuity Lock: Never substitute both starting Centre-Backs together when protecting a lead.',
    );
    return cues;
  }, [nextFixtureObj, opponentStanding, leagueStanding]);

  const managedXiOutfieldProfile = useMemo(
    () => computeManagedXiOutfieldProfile(activeXiPlayers),
    [activeXiPlayers],
  );

  // Save-backed Opponent Scouting context (with table-only fallback when Fast Sync or partial save)
  const oppositionIntel = useMemo(() => {
    const oppName =
      nextOpponentScout?.clubName || nextFixtureObj?.opponent || opponentStanding?.clubName || null;
    if (!oppName) return null;

    const firstRunInItem = fixtureRunIn.items[0] ?? null;
    const ppg = opponentStanding
      ? opponentStanding.played > 0
        ? opponentStanding.points / opponentStanding.played
        : null
      : (firstRunInItem?.opponentPpg ?? null);

    const fullRow: LeagueTableRow | undefined = leagueStanding?.rows?.find(
      (r) =>
        r.clubName.trim().toLowerCase() === oppName.trim().toLowerCase() ||
        r.clubName.trim().toLowerCase().includes(oppName.trim().toLowerCase()),
    );
    const gfPerGame = fullRow && fullRow.played > 0 ? fullRow.goalsFor / fullRow.played : null;
    const gaPerGame = fullRow && fullRow.played > 0 ? fullRow.goalsAgainst / fullRow.played : null;

    const last5Results = nextOpponentScout?.last5Results ?? [];
    const last5Points = last5Results.reduce(
      (sum, entry) => sum + (entry.result === 'W' ? 3 : entry.result === 'D' ? 1 : 0),
      0,
    );

    return {
      oppName,
      difficultyTier: firstRunInItem?.difficultyTier ?? null,
      rank: opponentStanding?.position ?? firstRunInItem?.opponentRank ?? null,
      ppg: ppg !== null ? ppg.toFixed(2) : null,
      gfPerGame: gfPerGame !== null ? gfPerGame.toFixed(2) : null,
      gaPerGame: gaPerGame !== null ? gaPerGame.toFixed(2) : null,
      hasFullScout: Boolean(nextOpponentScout),
      last5Results,
      last5Points,
      last5MaxPoints: last5Results.length * 3,
      absences: nextOpponentScout?.absences ?? [],
      outfieldAttributes: nextOpponentScout?.outfieldAttributes ?? null,
      truncated: Boolean(nextOpponentScout?.truncated),
    };
  }, [nextOpponentScout, nextFixtureObj, opponentStanding, leagueStanding, fixtureRunIn]);

  if (!hasLiveSave) {
    return (
      <div className="rounded-xl border p-2 border-slate-800 bg-slate-900">
        <EmptyStatePanel
          copy={EMPTY_STATES.matchPrep}
          onRequestImport={onRequestImport}
          onTrySampleClub={onTrySampleClub}
          isLoadingSampleClub={isLoadingSampleClub}
          isColdStartHydrated={isColdStartHydrated}
          icon={<Calendar className="h-5 w-5" />}
          className="border-0 bg-transparent"
        />
      </div>
    );
  }

  return (
    <div className="p-6 bg-slate-900 border border-slate-800 rounded-xl space-y-5">
      {/* Header: Real Next Opponent + Standing */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-emerald-500" />
            <span className="text-xs font-mono uppercase tracking-wider text-emerald-400 font-bold">
              Matchday Prep Card
            </span>
          </div>
          <SectionHeading level={2} scale="section" className="text-slate-100 mt-0.5">
            {nextFixtureObj ? (
              <>
                {clubName && clubName !== '--' ? clubName : 'Managed Club'} vs{' '}
                {nextFixtureObj.opponent}{' '}
                <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 ml-1">
                  {nextFixtureObj.venue === 'H' ? 'HOME' : 'AWAY'}
                </span>
              </>
            ) : isSquadViewImport ? (
              'Squad View Matchday Prep'
            ) : (
              'Next Fixture: -- (No upcoming fixture in save)'
            )}
          </SectionHeading>
          {nextFixtureObj && (
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {formatDisplayDate(nextFixtureObj.dateIso || nextFixtureObj.dateDmy)} ·{' '}
              {nextFixtureObj.competition}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2 tabular-nums">
          {opponentStanding && (
            <div className="px-3 py-2 rounded-lg surface-recessed border border-slate-800 space-y-0.5">
              <div className="type-label text-slate-400">Opponent Standing</div>
              <div className="type-kpi-value text-slate-100">
                #{opponentStanding.position} · {opponentStanding.points} pts (
                {opponentStanding.goalDiff > 0 ? '+' : ''}
                {opponentStanding.goalDiff} GD)
              </div>
            </div>
          )}
          {leagueStanding && (
            <div className="px-3 py-2 rounded-lg surface-recessed border border-slate-800 space-y-0.5">
              <div className="type-label text-slate-400">Our Standing</div>
              <div className="type-kpi-value text-emerald-400">
                #{leagueStanding.position}/{leagueStanding.totalTeams} · {leagueStanding.points} pts
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Rematch Memory Banner (prior manager notes vs upcoming opponent) */}
      {nextFixtureObj && latestRematchNote && (
        <section
          aria-label="Rematch Memory"
          data-testid="match-prep-rematch-memory"
          className="rounded-xl border border-amber-500/35 bg-amber-950/20 px-4 py-3 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 type-label font-bold uppercase tracking-wider text-amber-400 shrink-0">
                <History className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Rematch Memory</span>
              </span>
              <StatusBadge
                tone={
                  latestRematchNote.result === 'W'
                    ? 'positive'
                    : latestRematchNote.result === 'D'
                      ? 'warning'
                      : 'critical'
                }
                size="sm"
                className="font-mono tabular-nums"
              >
                {latestRematchNote.result} {latestRematchNote.score}
              </StatusBadge>
              <span className="type-meta font-mono tabular-nums text-slate-300">
                {formatDisplayDate(latestRematchNote.date)} · {latestRematchNote.competition} ·{' '}
                {latestRematchNote.venue === 'H' ? 'Home' : 'Away'}
              </span>
            </div>
            {earlierRematchNotes.length > 0 && (
              <DisclosureButton
                expanded={showEarlierRematchNotes}
                controlsId={earlierRematchPanelId}
                onClick={() => setShowEarlierRematchNotes((prev) => !prev)}
                className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-slate-900/70 px-3 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-500/15 transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <span>
                  {showEarlierRematchNotes
                    ? 'Hide earlier'
                    : `+${earlierRematchNotes.length} earlier ${earlierRematchNotes.length === 1 ? 'note' : 'notes'}`}
                </span>
                {showEarlierRematchNotes ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
              </DisclosureButton>
            )}
          </div>
          <blockquote className="border-l-2 border-amber-500/60 pl-3 text-xs text-slate-200 italic break-words">
            &ldquo;{normalizeManagerNote(latestRematchNote.managerNote)}&rdquo;
          </blockquote>
          {showEarlierRematchNotes && earlierRematchNotes.length > 0 && (
            <div
              id={earlierRematchPanelId}
              data-testid="match-prep-rematch-earlier-notes"
              className="pt-2 border-t border-amber-500/20 space-y-2"
            >
              {earlierRematchNotes.map((entry) => (
                <div key={entry.id} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      tone={
                        entry.result === 'W'
                          ? 'positive'
                          : entry.result === 'D'
                            ? 'warning'
                            : 'critical'
                      }
                      size="sm"
                      className="font-mono tabular-nums"
                    >
                      {entry.result} {entry.score}
                    </StatusBadge>
                    <span className="type-meta font-mono tabular-nums text-slate-400">
                      {formatDisplayDate(entry.date)} · {entry.competition} ·{' '}
                      {entry.venue === 'H' ? 'Home' : 'Away'}
                    </span>
                  </div>
                  <blockquote className="border-l-2 border-slate-700 pl-3 text-xs text-slate-300 italic break-words">
                    &ldquo;{normalizeManagerNote(entry.managerNote)}&rdquo;
                  </blockquote>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {isSquadViewImport && (
        <PartialSaveNotice
          variant="inline"
          tone="amber"
          testId="match-prep-partial-save-notice"
          title={PARTIAL_IMPORT_EMPTY_STATES.matchPrep.title}
          description={PARTIAL_IMPORT_EMPTY_STATES.matchPrep.detail}
          actionLabel="Import Full Save"
          onAction={onRequestImport}
        />
      )}

      {/* Pre-Match Poisson Odds (R603) */}
      {poissonOdds && <PoissonMatchOddsBlock odds={poissonOdds} variant="full" />}

      {/* 8-Match Fixture Run-In Timeline Strip */}
      {fixtureRunIn.items.length > 0 && (
        <FixtureRunInStrip summary={fixtureRunIn} headingLevel={3} />
      )}

      {/* Two-Column Save-Backed Opponent Scouting Report */}
      {oppositionIntel && (
        <section
          data-testid="opponent-scouting-report"
          className="p-4 rounded-xl surface-recessed border border-slate-800 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <BarChart3 className="w-4 h-4 text-sky-400 shrink-0" />
              <SectionHeading level={3} scale="card" className="text-slate-100 truncate">
                Opponent Scouting Report: {oppositionIntel.oppName}
              </SectionHeading>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs tabular-nums">
              {oppositionIntel.truncated && (
                <StatusBadge tone="warning" data-testid="opponent-scout-truncated-badge">
                  Partial Scan
                </StatusBadge>
              )}
              {oppositionIntel.difficultyTier && (
                <StatusBadge
                  tone={
                    oppositionIntel.difficultyTier === 'Top 4'
                      ? 'critical'
                      : oppositionIntel.difficultyTier === 'Cup/Non-League'
                        ? 'warning'
                        : oppositionIntel.difficultyTier === 'Mid-Table'
                          ? 'info'
                          : 'neutral'
                  }
                >
                  {oppositionIntel.difficultyTier}
                </StatusBadge>
              )}
              {oppositionIntel.ppg && (
                <StatusBadge tone="neutral" size="sm" className="font-mono tabular-nums">
                  {oppositionIntel.rank !== null ? `#${oppositionIntel.rank} · ` : ''}
                  {oppositionIntel.ppg} PPG
                  {oppositionIntel.gfPerGame
                    ? ` · ${oppositionIntel.gfPerGame} GF/g · ${oppositionIntel.gaPerGame} GA/g`
                    : ''}
                </StatusBadge>
              )}
            </div>
          </div>

          {!oppositionIntel.hasFullScout ? (
            <div
              data-testid="opponent-scout-fallback"
              className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-4 text-xs text-amber-200 space-y-1"
            >
              <div className="font-semibold text-amber-300">
                {isFastSync
                  ? 'Full Sync required for detailed opponent scouting'
                  : 'Detailed opponent scouting not present in this save'}
              </div>
              <p className="text-slate-300 leading-relaxed">
                {isFastSync
                  ? 'Fast Sync skips opponent squad, recent form, and injury/suspension lookups to stay fast. Run Full Sync to load the next opponent’s last 5 results, unavailable players, and visible 1-20 outfield attribute matchups.'
                  : 'Table context and the 8-match fixture run-in remain available above. Run a Full Sync of a complete .fm save to populate opponent form, absences, and visible 1-20 outfield attribute comparisons.'}
              </p>
              {handleFullSyncClick && (
                <div className="pt-1.5">
                  <PrimaryButton size="sm" onClick={handleFullSyncClick}>
                    Run Full Sync
                  </PrimaryButton>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {oppositionIntel.truncated && (
                <div
                  data-testid="opponent-scout-truncated-caveat"
                  className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-950/25 p-3 text-xs text-amber-200"
                >
                  <AlertTriangle
                    className="w-4 h-4 text-amber-400 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Opponent scan stopped early due to the scan time limit. Unavailable players and
                    outfield averages below may be incomplete.
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Left Column: Last 5 Form + Unavailable Players */}
                <div className="lg:col-span-5 flex flex-col gap-3">
                  {/* Last 5 Form */}
                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-100">Last 5 Form</span>
                      <span className="font-mono text-xs tabular-nums text-slate-400">
                        {oppositionIntel.last5Results.length > 0
                          ? `${oppositionIntel.last5Points} pts / ${oppositionIntel.last5MaxPoints}`
                          : MISSING_VALUE}
                      </span>
                    </div>
                    {oppositionIntel.last5Results.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5" data-testid="opponent-last5-form">
                        {oppositionIntel.last5Results.slice(0, 5).map((entry, idx) => {
                          const pillCls =
                            entry.result === 'W'
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                              : entry.result === 'L'
                                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                : 'bg-slate-800 border-slate-700 text-slate-300';
                          return (
                            <div
                              key={`${entry.dateIso ?? idx}-${entry.opponent}-${idx}`}
                              title={`${formatDisplayDate(entry.dateIso || entry.dateDmy)} · ${entry.competition} · ${entry.venue === 'H' ? 'vs' : '@'} ${entry.opponent} (${entry.score})`}
                              className={`flex-1 min-w-[4.25rem] whitespace-nowrap flex flex-col items-center justify-center p-1.5 rounded-lg border font-mono text-xs font-semibold tabular-nums ${pillCls}`}
                            >
                              <span>
                                {entry.result} {(entry.score ?? '').replace(/\s+/g, '')}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        No recent played results found for {oppositionIntel.oppName} in this save.
                      </p>
                    )}
                  </div>

                  {/* Unavailable Players */}
                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex-1 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-100">Unavailable Players</span>
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          oppositionIntel.absences.length > 0
                            ? 'text-rose-400'
                            : oppositionIntel.truncated
                              ? 'text-amber-300'
                              : 'text-slate-400'
                        }`}
                      >
                        {oppositionIntel.truncated
                          ? oppositionIntel.absences.length > 0
                            ? `${oppositionIntel.absences.length}+ Out`
                            : 'Scan Incomplete'
                          : `${oppositionIntel.absences.length} Out`}
                      </span>
                    </div>
                    {oppositionIntel.absences.length > 0 ? (
                      <div
                        className="divide-y divide-slate-800"
                        data-testid="opponent-absences-list"
                      >
                        {oppositionIntel.absences.map((absence, idx) => (
                          <div
                            key={`${absence.playerUid ?? absence.playerName}-${absence.kind}-${idx}`}
                            className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5"
                          >
                            <div className="min-w-0 flex-1 basis-36">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-100 break-words">
                                  {absence.playerName}
                                </span>
                                {absence.position && (
                                  <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-300 shrink-0">
                                    {absence.position}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-400 break-words">
                                {absence.detail}
                                {absence.expectedReturn
                                  ? ` · Return ${formatDisplayDate(absence.expectedReturn)}`
                                  : ''}
                              </div>
                            </div>
                            <StatusBadge
                              tone={absence.kind === 'injured' ? 'critical' : 'warning'}
                              wrap
                              className="shrink-0 max-w-full [overflow-wrap:anywhere]"
                            >
                              {absence.kind === 'injured' ? 'INJURED' : 'SUSPENDED'}
                            </StatusBadge>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        {oppositionIntel.truncated
                          ? `Opponent scan stopped early — injury and suspension availability for ${oppositionIntel.oppName} could not be fully verified.`
                          : `No active injuries or suspensions recorded for ${oppositionIntel.oppName}.`}
                      </p>
                    )}
                  </div>
                </div>

                {/* Right Column: Visible 1-20 Outfield Attribute Comparison */}
                <div className="lg:col-span-7 p-3 rounded-xl bg-slate-900 border border-slate-800 flex flex-col justify-between gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-100">
                      Outfield Attribute Comparison (Visible 1-20)
                    </span>
                    <div className="flex items-center gap-3 font-mono text-xs">
                      <span className="inline-flex items-center gap-1.5 text-emerald-400">
                        <span
                          className="w-2.5 h-2.5 rounded-full bg-emerald-500"
                          aria-hidden="true"
                        />
                        Our XI
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-sky-400">
                        <span className="w-2.5 h-2.5 rounded-full bg-sky-500" aria-hidden="true" />
                        Opponent Fit XI
                      </span>
                    </div>
                  </div>

                  {oppositionIntel.outfieldAttributes && managedXiOutfieldProfile ? (
                    <div className="space-y-3" data-testid="opponent-attribute-comparison">
                      {(
                        [
                          { key: 'pace', label: 'Pace' },
                          { key: 'passing', label: 'Passing' },
                          { key: 'defending', label: 'Defending' },
                          { key: 'aerial', label: 'Aerial' },
                          { key: 'physical', label: 'Physical' },
                          { key: 'mental', label: 'Mental' },
                        ] as const
                      ).map(({ key, label }) => {
                        const rawOurVal = managedXiOutfieldProfile[key];
                        const rawOppVal = oppositionIntel.outfieldAttributes![key];
                        const ourVal =
                          typeof rawOurVal === 'number' &&
                          Number.isFinite(rawOurVal) &&
                          rawOurVal > 0
                            ? rawOurVal
                            : null;
                        const oppVal =
                          typeof rawOppVal === 'number' &&
                          Number.isFinite(rawOppVal) &&
                          rawOppVal > 0
                            ? rawOppVal
                            : null;
                        const ourPct =
                          ourVal !== null ? Math.max(0, Math.min(100, (ourVal / 20) * 100)) : 0;
                        const oppPct =
                          oppVal !== null ? Math.max(0, Math.min(100, (oppVal / 20) * 100)) : 0;
                        return (
                          <div key={key} className="space-y-1">
                            <div className="flex items-center justify-between font-mono text-xs">
                              <span className="text-slate-100 font-semibold">{label}</span>
                              <div className="flex items-center gap-2 tabular-nums">
                                <span
                                  className={
                                    ourVal !== null
                                      ? 'text-emerald-400 font-semibold'
                                      : 'text-slate-400 font-semibold'
                                  }
                                >
                                  {ourVal !== null ? ourVal.toFixed(1) : MISSING_VALUE}
                                </span>
                                <span className="text-slate-400">vs</span>
                                <span
                                  className={
                                    oppVal !== null
                                      ? 'text-sky-400 font-semibold'
                                      : 'text-slate-400 font-semibold'
                                  }
                                >
                                  {oppVal !== null ? oppVal.toFixed(1) : MISSING_VALUE}
                                </span>
                              </div>
                            </div>
                            <div className="space-y-1">
                              <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${ourVal !== null ? 'bg-emerald-500' : 'bg-slate-700'}`}
                                  style={{ width: `${ourPct}%` }}
                                />
                              </div>
                              <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${oppVal !== null ? 'bg-sky-500' : 'bg-slate-700'}`}
                                  style={{ width: `${oppPct}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Visible outfield attribute averages are unavailable for this matchup.
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 3-Column Matchday Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. Active XI Availability & Fitness Warnings */}
        <div className="p-4 rounded-xl surface-recessed border border-slate-800 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            Active XI Warnings ({xiWarnings.length})
          </div>
          {xiWarnings.length === 0 ? (
            isSquadViewImport ? (
              <div
                data-testid="xi-readiness-squad-view"
                className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3 space-y-2 text-xs text-slate-300"
              >
                <p>
                  Injury, suspension, and match sharpness checks are unavailable in Squad View.
                  Import a full .fm save to verify starter availability.
                </p>
                {onRequestImport && (
                  <button
                    type="button"
                    onClick={onRequestImport}
                    className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    Import Full Save
                  </button>
                )}
              </div>
            ) : isFastSync ? (
              <div
                data-testid="xi-readiness-fast-sync"
                className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 space-y-2 text-xs text-amber-100"
              >
                <p>
                  Partial check: no suspension or sharpness warnings found, but Fast Sync skips
                  global injuries. Run Full Sync to verify all starters are fit.
                </p>
                {handleFullSyncClick && (
                  <button
                    type="button"
                    onClick={handleFullSyncClick}
                    className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    Run Full Sync
                  </button>
                )}
              </div>
            ) : activeXiPlayers.length < 11 ? (
              <p data-testid="xi-readiness-incomplete" className="text-xs text-slate-300">
                {activeXiPlayers.length} of 11 starters checked — no injury, suspension, durability,
                or sharpness warnings for the {activeXiPlayers.length} loaded starter
                {activeXiPlayers.length === 1 ? '' : 's'}.
              </p>
            ) : (
              <p className="text-xs text-emerald-400">
                All 11 starters are uninjured, eligible for this match, and carry no durability or
                sharpness warnings.
              </p>
            )
          ) : (
            <div className="space-y-2">
              {isFastSync && (
                <p
                  data-testid="xi-warnings-fast-sync-caveat"
                  className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
                >
                  Fast Sync skips global injuries — run Full Sync to confirm no other starters are
                  injured.
                </p>
              )}
              <ul className="space-y-1.5 text-xs">
                {xiWarnings.map((w, idx) => (
                  <li
                    key={`${w.playerId}-${w.badge}-${idx}`}
                    className={`p-2 rounded-md border flex flex-wrap items-center justify-between gap-2 ${
                      w.severity === 'error'
                        ? 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                        : 'bg-amber-500/10 border-amber-500/40 text-amber-200'
                    }`}
                  >
                    {onSelectPlayer ? (
                      <button
                        type="button"
                        onClick={() => onSelectPlayer(w.playerRecord)}
                        className="min-h-[44px] desktop-shell:min-h-[36px] flex-1 min-w-0 text-left hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                      >
                        <strong>{w.player}</strong>{' '}
                        <span className="font-mono font-bold">[{w.badge}]</span> — {w.detail}
                      </button>
                    ) : (
                      <div className="flex-1 min-w-0">
                        <strong>{w.player}</strong>{' '}
                        <span className="font-mono font-bold">[{w.badge}]</span> — {w.detail}
                      </div>
                    )}
                    {onJumpToPitch && (
                      <button
                        type="button"
                        onClick={onJumpToPitch}
                        aria-label={`Jump to pitch lineup for ${w.player}`}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-current/30 bg-slate-900/50 px-2 py-1 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Pitch
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* 2. 62' & 75' Stamina Substitution Scripts */}
        <div className="p-4 rounded-xl surface-recessed border border-slate-800 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100">
            <Timer className="w-4 h-4 text-emerald-500" />
            62&apos; &amp; 75&apos; Stamina Sub Script
          </div>
          <div className="space-y-2 text-xs text-slate-300">
            <div>
              <div className="font-mono font-bold text-emerald-400">Window 1 (62&apos;)</div>
              {subScripts.window62.length > 0 ? (
                subScripts.window62.map((line, i) => (
                  <div key={i} className="mt-0.5">
                    • {line}
                  </div>
                ))
              ) : (
                <div className="text-slate-500">No bench replacements available.</div>
              )}
            </div>
            <div>
              <div className="font-mono font-bold text-sky-400">Window 2 (75&apos;)</div>
              {subScripts.window75.length > 0 ? (
                subScripts.window75.map((line, i) => (
                  <div key={i} className="mt-0.5">
                    • {line}
                  </div>
                ))
              ) : (
                <div className="text-slate-500">Reserve for tactical closer.</div>
              )}
            </div>
          </div>
        </div>

        {/* 3. Set-Piece Takers & Match Cues */}
        <div className="p-4 rounded-xl surface-recessed border border-slate-800 space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100">
              <Flag className="w-4 h-4 text-sky-500" />
              Set-Piece Takers (Active XI)
            </div>
            <div className="grid grid-cols-1 gap-1 text-xs font-mono">
              <div>
                <span className="text-slate-500">Corners:</span>{' '}
                <strong className="text-slate-100">
                  {setPieceTakers.corners
                    ? `${setPieceTakers.corners.name} (${setPieceTakers.corners.attributes.corners ?? '--'})`
                    : '--'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Penalties:</span>{' '}
                <strong className="text-slate-100">
                  {setPieceTakers.penalties
                    ? `${setPieceTakers.penalties.name} (${setPieceTakers.penalties.attributes.penalties ?? '--'})`
                    : '--'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Free Kicks:</span>{' '}
                <strong className="text-slate-100">
                  {setPieceTakers.freeKicks
                    ? `${setPieceTakers.freeKicks.name} (${setPieceTakers.freeKicks.attributes.freeKicks ?? '--'})`
                    : '--'}
                </strong>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100">
              <Compass className="w-4 h-4 text-emerald-500" />
              Match Cues
            </div>
            {tacticalCues.map((cue, idx) => (
              <div key={idx} className="flex items-start gap-1.5 type-meta text-slate-400">
                <Shield className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span>{cue}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
