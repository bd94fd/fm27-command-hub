import { PlayerRecord, SetPieceRoutine, TrainingSessionDay } from '../types/fm27';
import { DOUBLE_GW_CONGESTION_DAYS, FM27_GUIDANCE_REGISTRY } from '../data/fm27GuidanceRegistry';
import { isGoalkeeperPlayer } from './goalkeeperHelpers';
import { readValidAttribute } from './attributeValidity';
import { MISSING_VALUE } from './formatting';
export { computeCompetitiveSummary } from './competitiveSummary';

function formatAttrDisplay(value: number | undefined): string {
  const valid = readValidAttribute(value);
  return valid !== null ? String(valid) : MISSING_VALUE;
}

function clampIndex0To100(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function readAttr1To20(value: unknown, fallback = 10): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(1, Math.min(20, num));
}

/**
 * Computes transparent 0–100 physical attribute indexes for a player from visible
 * FM27 attributes only (zero raw CA/PA and zero unverified physical unit conversions).
 */
export function computeFm27EngineMetrics(player: PlayerRecord): {
  speedIndex: number;
  aerialIndex: number;
  staminaIndex: number;
  physicalEngineScore: number;
} {
  const pace = readAttr1To20(player.attributes?.pace, 10);
  const acceleration = readAttr1To20(player.attributes?.acceleration, 10);
  const jumpingReach = readAttr1To20(player.attributes?.jumpingReach, 10);
  const heading = readAttr1To20(player.attributes?.heading, jumpingReach);
  const stamina = readAttr1To20(player.attributes?.stamina, 10);
  const naturalFitness = readAttr1To20(player.attributes?.naturalFitness, stamina);

  // Transparent 0–100 attribute-weighted relative indexes (1–20 scale normalized to 0–100)
  const speedIndex = clampIndex0To100(((pace * 0.55 + acceleration * 0.45) / 20) * 100);
  const aerialIndex = clampIndex0To100(((jumpingReach * 0.7 + heading * 0.3) / 20) * 100);
  const staminaIndex = clampIndex0To100(((stamina * 0.7 + naturalFitness * 0.3) / 20) * 100);

  // Weighted physical score (0-100) emphasizing Pace, Acceleration, Jumping Reach, Stamina
  const raw = pace * 1.4 + acceleration * 1.5 + jumpingReach * 1.1 + stamina * 1.0;
  const physicalEngineScore = clampIndex0To100(raw);

  return {
    speedIndex,
    aerialIndex,
    staminaIndex,
    physicalEngineScore,
  };
}

export interface DirectFreeKickTakerRanking {
  rank: number;
  name: string;
  foot: string;
  freeKicks: number;
  technique: number;
  longShots: number;
}

export interface WideFreeKickTakerRanking {
  rank: number;
  name: string;
  foot: string;
  freeKicks: number;
  crossing: number;
  passing: number;
}

export interface LongThrowTakerRanking {
  rank: number;
  name: string;
  position: string;
  longThrows: number;
  strength: number;
  balance: number;
}

export interface DefensiveMarkerRanking {
  rank: number;
  name: string;
  position: string;
  marking: number;
  positioning: number;
  jumpingReach: number;
  heading: number;
}

export interface PenaltyTakerRanking {
  rank: number;
  playerId: string;
  name: string;
  position: string;
  penalties: number;
  composure: number;
  finishing: number;
  score: number;
}

export interface DynamicSetPieceSummary {
  routines: SetPieceRoutine[];
  aerialThreats: Array<{
    rank: number;
    name: string;
    position: string;
    jumpingReach: number;
    heading: number;
    bravery: number;
    aerialScore: number;
  }>;
  leftFootTakers: Array<{
    name: string;
    foot: string;
    corners: number;
    crossing: number;
    technique: number;
  }>;
  rightFootTakers: Array<{
    name: string;
    foot: string;
    corners: number;
    crossing: number;
    technique: number;
  }>;
  recoveryDefenders: Array<{
    name: string;
    pace: number;
    acceleration: number;
    tackling: number;
    positioning: number;
  }>;
  directFreeKickTakers: DirectFreeKickTakerRanking[];
  wideFreeKickTakers: WideFreeKickTakerRanking[];
  longThrowTakers: LongThrowTakerRanking[];
  defensiveMarkers: DefensiveMarkerRanking[];
  penaltyTakers: PenaltyTakerRanking[];
}

/**
 * Shared penalty-taker ranking strictly from visible 1-20 attributes
 * (Penalties, Composure, Finishing, Technique) with zero raw CA/PA.
 * Consumed by both SetPiecesAndTraining and MatchdayCompanionView.
 */
export function rankPenaltyTakers(players: PlayerRecord[]): PenaltyTakerRanking[] {
  if (!players || players.length === 0) return [];
  const outfield = players.filter((p) => !isGoalkeeperPlayer(p));
  const pool = outfield.length > 0 ? outfield : players;

  const scored = pool.map((p) => {
    const penalties = readAttr1To20(p.attributes?.penalties ?? p.attributes?.finishing, 10);
    const composure = readAttr1To20(p.attributes?.composure ?? p.attributes?.decisions, 10);
    const finishing = readAttr1To20(p.attributes?.finishing, 10);
    const technique = readAttr1To20(p.attributes?.technique, 10);
    const score = Number(
      (penalties * 1.8 + composure * 1.2 + finishing * 0.8 + technique * 0.4).toFixed(2),
    );
    return {
      player: p,
      penalties,
      composure,
      finishing,
      score,
    };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.penalties - a.penalties ||
      b.composure - a.composure ||
      a.player.name.localeCompare(b.player.name),
  );

  return scored.map((entry, idx) => ({
    rank: idx + 1,
    playerId: entry.player.id,
    name: entry.player.name,
    position: entry.player.position,
    penalties: entry.penalties,
    composure: entry.composure,
    finishing: entry.finishing,
    score: entry.score,
  }));
}

/**
 * Picks the highest-ranked penalty taker from a player list (e.g. Matchday starters)
 * using the shared `rankPenaltyTakers` formula.
 */
export function pickBestPenaltyTaker(players: PlayerRecord[]): PlayerRecord | null {
  const ranked = rankPenaltyTakers(players);
  if (ranked.length === 0) return null;
  return players.find((p) => p.id === ranked[0].playerId) ?? null;
}

/**
 * Dynamically ranks Set-Piece specialists and builds calibrated routines across
 * all 10 FM27 set-piece categories (attacking/defending corners, direct/wide/indirect
 * free kicks, attacking/defending throw-ins) plus the penalty taker ladder strictly
 * from visible 1-20 squad attributes (zero raw CA/PA).
 */
export function buildDynamicSetPieceRoutines(players: PlayerRecord[]): DynamicSetPieceSummary {
  if (!players || players.length === 0) {
    return {
      routines: [],
      aerialThreats: [],
      leftFootTakers: [],
      rightFootTakers: [],
      recoveryDefenders: [],
      directFreeKickTakers: [],
      wideFreeKickTakers: [],
      longThrowTakers: [],
      defensiveMarkers: [],
      penaltyTakers: [],
    };
  }

  const isSurplusPlayer = (p: PlayerRecord) =>
    p.status === 'Surplus' || /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');

  const nonSurplusOutfield = players.filter(
    (p) => !isGoalkeeperPlayer(p) && p.status !== 'Injured' && !isSurplusPlayer(p),
  );
  const firstTeamActiveOutfield = nonSurplusOutfield.filter(
    (p) => p.teamSlot === undefined || p.teamSlot === 0,
  );
  const allOutfield = players.filter((p) => !isGoalkeeperPlayer(p) && p.status !== 'Injured');
  const pool =
    firstTeamActiveOutfield.length >= 6
      ? firstTeamActiveOutfield
      : nonSurplusOutfield.length >= 6
        ? nonSurplusOutfield
        : allOutfield.length >= 6
          ? allOutfield
          : players;

  // 1. Aerial Threats ranked by Jumping Reach + Heading
  const sortedAerial = [...pool].sort((a, b) => {
    const scoreB =
      (b.attributes.jumpingReach || 10) * 1.6 +
      (b.attributes.heading || 10) * 1.2 +
      (b.minutes > 0 ? 2 : 0);
    const scoreA =
      (a.attributes.jumpingReach || 10) * 1.6 +
      (a.attributes.heading || 10) * 1.2 +
      (a.minutes > 0 ? 2 : 0);
    return scoreB - scoreA;
  });

  const aerialThreats = sortedAerial.slice(0, 6).map((p, idx) => ({
    rank: idx + 1,
    name: p.name,
    position: p.position,
    jumpingReach: p.attributes.jumpingReach || 10,
    heading: p.attributes.heading || 10,
    bravery: readAttr1To20(p.attributes.bravery, 10),
    aerialScore: (p.attributes.jumpingReach || 10) + (p.attributes.heading || 10),
  }));

  // 2. Corner Takers split by Left vs Right foot
  const takerScore = (p: PlayerRecord) =>
    (p.attributes.corners || 10) * 1.5 +
    (p.attributes.crossing || 10) * 1.3 +
    (p.attributes.technique || 10) * 1.1 +
    (p.attributes.passing || 10) * 0.9;

  const isLeftFoot = (p: PlayerRecord) => {
    const pf = (p.preferredFoot || '').toLowerCase();
    return (
      pf.includes('left') ||
      pf === 'either' ||
      (typeof p.leftFoot === 'number' && p.leftFoot >= 15 && p.leftFoot >= (p.rightFoot || 0)) ||
      (!pf && /\([RLC]*L[RLC]*\)|DL|WBL|ML|AML/.test(p.position))
    );
  };

  const leftCandidates = [...pool]
    .filter((p) => isLeftFoot(p))
    .sort((a, b) => takerScore(b) - takerScore(a));

  const rightCandidates = [...pool]
    .filter(
      (p) =>
        !(p.preferredFoot || '').toLowerCase().startsWith('left') ||
        (typeof p.rightFoot === 'number' && p.rightFoot >= 15),
    )
    .sort((a, b) => takerScore(b) - takerScore(a));

  const allTakersSorted = [...pool].sort((a, b) => takerScore(b) - takerScore(a));

  const leftFootTakers = (leftCandidates.length > 0 ? leftCandidates : allTakersSorted)
    .slice(0, 3)
    .map((p) => ({
      name: p.name,
      foot: p.preferredFoot || 'Left/Either',
      corners: p.attributes.corners || 10,
      crossing: p.attributes.crossing || 10,
      technique: p.attributes.technique || 10,
    }));

  const rightFootTakers = (rightCandidates.length > 0 ? rightCandidates : allTakersSorted)
    .slice(0, 3)
    .map((p) => ({
      name: p.name,
      foot: p.preferredFoot || 'Right',
      corners: p.attributes.corners || 10,
      crossing: p.attributes.crossing || 10,
      technique: p.attributes.technique || 10,
    }));

  // 3. Recovery Defenders (exclude top 3 aerial threats so A1-A3 stay in the box)
  const top3AerialIds = new Set(sortedAerial.slice(0, 3).map((p) => p.id));
  const sortedRecovery = [...pool]
    .filter((p) => !top3AerialIds.has(p.id))
    .sort((a, b) => {
      const scoreB =
        (b.attributes.pace || 10) * 1.5 +
        (b.attributes.acceleration || 10) * 1.5 +
        (b.attributes.tackling || 10) * 1.2 +
        (b.attributes.decisions || 10) * 1.0;
      const scoreA =
        (a.attributes.pace || 10) * 1.5 +
        (a.attributes.acceleration || 10) * 1.5 +
        (a.attributes.tackling || 10) * 1.2 +
        (a.attributes.decisions || 10) * 1.0;
      return scoreB - scoreA;
    });

  const recoveryDefenders = sortedRecovery.slice(0, 4).map((p) => ({
    name: p.name,
    pace: p.attributes.pace || 10,
    acceleration: p.attributes.acceleration || 10,
    tackling: p.attributes.tackling || 10,
    positioning: readAttr1To20(p.attributes.positioning, 10),
  }));

  // 4. Creators / Box Threats from remaining players
  const recIds = new Set(sortedRecovery.slice(0, 2).map((p) => p.id));
  const creators = [...pool]
    .filter((p) => !top3AerialIds.has(p.id) && !recIds.has(p.id))
    .sort((a, b) => {
      const scoreB =
        (b.attributes.firstTouch || 10) +
        (b.attributes.passing || 10) +
        (b.attributes.finishing || 10) +
        (b.attributes.offTheBall || 10);
      const scoreA =
        (a.attributes.firstTouch || 10) +
        (a.attributes.passing || 10) +
        (a.attributes.finishing || 10) +
        (a.attributes.offTheBall || 10);
      return scoreB - scoreA;
    });

  // 5. Direct Free Kick Takers (Free Kicks + Technique + Long Shots)
  const directFkScore = (p: PlayerRecord) =>
    readAttr1To20(p.attributes.freeKicks, 10) * 1.8 +
    readAttr1To20(p.attributes.technique, 10) * 1.2 +
    readAttr1To20(p.attributes.longShots, 10) * 1.1 +
    readAttr1To20(p.attributes.composure, 10) * 0.5;
  const sortedDirectFk = [...pool].sort((a, b) => directFkScore(b) - directFkScore(a));
  const directFreeKickTakers: DirectFreeKickTakerRanking[] = sortedDirectFk
    .slice(0, 4)
    .map((p, idx) => ({
      rank: idx + 1,
      name: p.name,
      foot: p.preferredFoot || (isLeftFoot(p) ? 'Left' : 'Right'),
      freeKicks: readAttr1To20(p.attributes.freeKicks, 10),
      technique: readAttr1To20(p.attributes.technique, 10),
      longShots: readAttr1To20(p.attributes.longShots, 10),
    }));

  // 6. Wide / Indirect Free Kick Delivery Takers (Free Kicks + Crossing + Passing)
  const wideFkScore = (p: PlayerRecord) =>
    readAttr1To20(p.attributes.freeKicks, 10) * 1.5 +
    readAttr1To20(p.attributes.crossing, 10) * 1.4 +
    readAttr1To20(p.attributes.passing, 10) * 1.1 +
    readAttr1To20(p.attributes.technique, 10) * 0.8;
  const sortedWideFk = [...pool].sort((a, b) => wideFkScore(b) - wideFkScore(a));
  const wideFreeKickTakers: WideFreeKickTakerRanking[] = sortedWideFk.slice(0, 4).map((p, idx) => ({
    rank: idx + 1,
    name: p.name,
    foot: p.preferredFoot || (isLeftFoot(p) ? 'Left' : 'Right'),
    freeKicks: readAttr1To20(p.attributes.freeKicks, 10),
    crossing: readAttr1To20(p.attributes.crossing, 10),
    passing: readAttr1To20(p.attributes.passing, 10),
  }));

  // 7. Long Throw-in Specialists (Long Throws + Strength + Balance)
  const longThrowScore = (p: PlayerRecord) =>
    readAttr1To20(p.attributes.longThrows, 10) * 2.0 +
    readAttr1To20(p.attributes.strength, 10) * 0.9 +
    readAttr1To20(p.attributes.balance, 10) * 0.6;
  const sortedLongThrows = [...pool].sort((a, b) => longThrowScore(b) - longThrowScore(a));
  const longThrowTakers: LongThrowTakerRanking[] = sortedLongThrows.slice(0, 4).map((p, idx) => ({
    rank: idx + 1,
    name: p.name,
    position: p.position,
    longThrows: readAttr1To20(p.attributes.longThrows, 10),
    strength: readAttr1To20(p.attributes.strength, 10),
    balance: readAttr1To20(p.attributes.balance, 10),
  }));

  // 8. Defensive Set-Piece Markers (Marking + Positioning + Jumping Reach + Heading)
  const markerScore = (p: PlayerRecord) =>
    readAttr1To20(p.attributes.marking, 10) * 1.5 +
    readAttr1To20(p.attributes.positioning, 10) * 1.4 +
    readAttr1To20(p.attributes.jumpingReach, 10) * 1.1 +
    readAttr1To20(p.attributes.heading, 10) * 0.9;
  const sortedMarkers = [...pool].sort((a, b) => markerScore(b) - markerScore(a));
  const defensiveMarkers: DefensiveMarkerRanking[] = sortedMarkers.slice(0, 5).map((p, idx) => ({
    rank: idx + 1,
    name: p.name,
    position: p.position,
    marking: readAttr1To20(p.attributes.marking, 10),
    positioning: readAttr1To20(p.attributes.positioning, 10),
    jumpingReach: readAttr1To20(p.attributes.jumpingReach, 10),
    heading: readAttr1To20(p.attributes.heading, 10),
  }));

  // 9. Penalty Taker Ladder (shared with MatchdayCompanionView)
  const penaltyTakers = rankPenaltyTakers(pool).slice(0, 6);

  const a1 = sortedAerial[0] || pool[0];
  const a2 = sortedAerial[1] || a1;
  const a3 = sortedAerial[2] || a2;
  const d1 = sortedRecovery[0] || pool[0];
  const d2 = sortedRecovery[1] || d1;
  const d3 = sortedRecovery[2] || creators[2] || d2;
  const c1 = creators[0] || pool[0];
  const c2 = creators[1] || c1;
  const b1 = creators[2] || c1;
  const nonAerialMarkers = sortedMarkers.filter((p) => !top3AerialIds.has(p.id));
  const m1 = nonAerialMarkers[0] || sortedMarkers[0] || a1;
  const m2 = nonAerialMarkers[1] || nonAerialMarkers[0] || sortedMarkers[1] || a2;
  const m3 =
    nonAerialMarkers[2] || nonAerialMarkers[1] || nonAerialMarkers[0] || sortedMarkers[2] || a3;
  const fkDirectPrimary = sortedDirectFk[0] || pool[0];
  const fkDirectBackup = sortedDirectFk[1] || fkDirectPrimary;
  const fkWideLeft = sortedWideFk.find((p) => !isLeftFoot(p)) || sortedWideFk[0] || pool[0];
  const fkWideRight = sortedWideFk.find((p) => isLeftFoot(p)) || sortedWideFk[1] || fkWideLeft;
  const lt1 = sortedLongThrows[0] || pool[0];
  const lt2 = sortedLongThrows[1] || lt1;

  const rTaker = rightFootTakers[0];
  const lTaker = leftFootTakers[0];

  const leftSideTakerStr = rTaker
    ? `${rTaker.name} (R-Foot: Cor ${rTaker.corners}, Cro ${rTaker.crossing}, Tec ${rTaker.technique})`
    : 'Best Right-Footed Taker';
  const rightSideTakerStr = lTaker
    ? `${lTaker.name} (L-Foot: Cor ${lTaker.corners}, Cro ${lTaker.crossing}, Tec ${lTaker.technique})`
    : 'Best Left-Footed Taker';

  const ATTR_KEYS: Record<string, keyof PlayerRecord['attributes']> = {
    JR: 'jumpingReach',
    Hdr: 'heading',
    Fin: 'finishing',
    OtB: 'offTheBall',
    Fir: 'firstTouch',
    Pas: 'passing',
    Pac: 'pace',
    Acc: 'acceleration',
    Dec: 'decisions',
    Tck: 'tackling',
    FK: 'freeKicks',
    Tec: 'technique',
    LSh: 'longShots',
    Cro: 'crossing',
    Brv: 'bravery',
    Pos: 'positioning',
    Mrk: 'marking',
    LTh: 'longThrows',
    Str: 'strength',
    Bal: 'balance',
  };
  const pa = (p: PlayerRecord, ...tags: string[]) =>
    `${p.name} (${tags.map((t) => `${t} ${formatAttrDisplay(p.attributes[ATTR_KEYS[t]])}`).join(', ')})`;
  const slot = (code: string, role: string, player: string, instruction: string) => ({
    code,
    role,
    player,
    instruction,
  });
  const rt = (
    id: string,
    name: string,
    delivery: string,
    leftTaker: string,
    rightTaker: string,
    category: SetPieceRoutine['category'],
    hubGroup: SetPieceRoutine['hubGroup'],
    phase: SetPieceRoutine['phase'],
    subType: string,
    fmfExtension: SetPieceRoutine['fmfExtension'],
    assignments: SetPieceRoutine['assignments'],
    auditNote: string,
  ): SetPieceRoutine => ({
    id,
    name,
    delivery,
    leftTaker,
    rightTaker,
    category,
    hubGroup,
    phase,
    subType,
    fmfExtension,
    assignments,
    auditNote,
  });

  const isLongThrow = readAttr1To20(lt1.attributes.longThrows, 10) >= 14;
  const routines: SetPieceRoutine[] = [
    rt(
      'routine-2-centre',
      'Attacking Corners — Routine 2 (Primary Active)',
      'Inswinger · Aim For Centre',
      leftSideTakerStr,
      rightSideTakerStr,
      'attacking_corners',
      'corners',
      'attacking',
      'Centre',
      '.acspr',
      [
        slot('A1', 'Aerial Threat 1', pa(a1, 'JR', 'Hdr'), 'Attack Near Post'),
        slot('A2', 'Aerial Threat 2', pa(a2, 'JR', 'Hdr'), 'Mark Keeper'),
        slot('A3', 'Aerial Threat 3', pa(a3, 'JR', 'Hdr'), 'Attack Far Post'),
        slot('B1', 'Box Threat 1', pa(b1, 'Fin', 'OtB'), 'Attack Ball from Edge of Area'),
        slot('C1', 'Creator 1', pa(c1, 'Fir', 'Pas'), 'Lurk Outside Area (Near Side)'),
        slot('C2', 'Creator 2', pa(c2, 'Fin', 'Pas'), 'Lurk Outside Area (Far Side)'),
        slot('D1', 'Recovery Def 1', pa(d1, 'Pac', 'Acc'), 'Stay Back'),
        slot('D2', 'Recovery Def 2', pa(d2, 'Pac', 'Acc'), 'Stay Back'),
        slot('D3', 'Recovery Def 3', pa(d3, 'Dec', 'Tck'), 'Lurk Outside Area (Centre)'),
      ],
      `Splits top 3 aerial targets (${a1.name}, ${a2.name}, ${a3.name}) across Near Post, Keeper, and Far Post with a 3-man edge screen.`,
    ),
    rt(
      'routine-1-far',
      'Attacking Corners — Routine 1 (Back-Post Isolation)',
      'Inswinger · Aim For Far Post',
      leftSideTakerStr,
      rightSideTakerStr,
      'attacking_corners',
      'corners',
      'attacking',
      'Far Post',
      '.acspr',
      [
        slot('A1', 'Aerial Threat 1', pa(a1, 'JR'), 'Attack Far Post (1v1 Isolation)'),
        slot('A2', 'Aerial Threat 2', pa(a2, 'JR'), 'Attack Near Post'),
        slot('A3', 'Aerial Threat 3', pa(a3, 'JR'), 'Mark Keeper'),
        slot('B1', 'Box Threat 1', b1.name, 'Attack Ball from Edge of Area'),
        slot('C1', 'Creator 1', c1.name, 'Lurk Outside Area (Near Side)'),
        slot('C2', 'Creator 2', c2.name, 'Lurk Outside Area (Far Side)'),
        slot('D1/D2', 'Recovery Pair', `${d1.name} & ${d2.name}`, 'Stay Back'),
      ],
      `Isolates ${a1.name} (JR ${formatAttrDisplay(a1.attributes.jumpingReach)}) at Far Post while ${a2.name} pins near post.`,
    ),
    rt(
      'defending-corners',
      'Defending Corners — Routine 1 (Zonal Wall + Edge Hub)',
      'Zonal 6-Yard Wall + Edge Second-Ball Hub',
      'Opposition Left Corner',
      'Opposition Right Corner',
      'defending_corners',
      'corners',
      'defending',
      'Zonal Wall',
      '.dcspr',
      [
        slot('A1', '6-Yard Centre', pa(a1, 'JR'), 'Zonal Mark 6-Yd Centre'),
        slot('A2', '6-Yard Near Centre', pa(a2, 'JR'), 'Zonal Mark 6-Yd Near Centre'),
        slot('A3', '6-Yard Far Centre', pa(a3, 'JR'), 'Zonal Mark 6-Yd Far Centre'),
        slot('B1', 'Tracker 1', pa(d1, 'Tck'), 'Player Mark Secondary Runner'),
        slot('B2', 'Second-Ball Hub', pa(c1, 'Fir', 'Pas'), 'Edge of Area (Win 2nd Balls)'),
        slot('C1', 'Counter Outlet', pa(d2, 'Pac', 'Acc'), 'Stay Forward (Centre)'),
      ],
      `Stations ${a1.name}, ${a2.name}, ${a3.name} on the 6-yard line with ${c1.name} clearing second balls.`,
    ),
    rt(
      'attacking-fk-direct',
      'Attacking Free Kicks (Direct) — Shot & Rebound Screen',
      'Direct Strike · Wall Disruptor + Rebound Runners',
      pa(fkDirectPrimary, 'FK', 'Tec'),
      pa(fkDirectBackup, 'FK', 'LSh'),
      'attacking_fk_direct',
      'free_kicks',
      'attacking',
      'Direct',
      '.afkspr',
      [
        slot('A1', 'Wall Disruptor', pa(a1, 'JR', 'Brv'), 'Disrupt Wall (Sightline)'),
        slot('A2', 'Rebound Poacher 1', pa(a2, 'Fin', 'OtB'), 'Attack Far Post Rebound'),
        slot('A3', 'Rebound Poacher 2', pa(a3, 'OtB', 'Hdr'), 'Attack Near Post Rebound'),
        slot('B1', 'Decoy / Lay-Off', pa(c1, 'Pas', 'Tec'), 'Stand Over Ball / Lay-Off'),
        slot('D1', 'Rest Defence 1', pa(d1, 'Pac', 'Acc'), 'Stay Back If Needed'),
        slot('D2', 'Rest Defence 2', pa(d2, 'Pac', 'Tck'), 'Stay Back'),
      ],
      `Prioritises ${fkDirectPrimary.name} (FK ${formatAttrDisplay(fkDirectPrimary.attributes.freeKicks)}) with ${a1.name} screening the keeper.`,
    ),
    rt(
      'attacking-fk-wide',
      'Attacking Free Kicks (Wide) — Far-Post Overload',
      'Inswinger · Aim For Far Post',
      pa(fkWideLeft, 'FK', 'Cro'),
      pa(fkWideRight, 'FK', 'Cro'),
      'attacking_fk_wide',
      'free_kicks',
      'attacking',
      'Wide',
      '.afkspr',
      [
        slot('A1', 'Primary Target', pa(a1, 'JR', 'Hdr'), 'Attack Far Post'),
        slot('A2', 'Secondary Target', pa(a2, 'JR', 'Hdr'), 'Attack Near Post'),
        slot('A3', 'Central Disruptor', pa(a3, 'JR', 'Brv'), 'Mark Keeper / Disrupt'),
        slot('B1', 'Creator / Short', pa(c1, 'Pas', 'Fir'), 'Lurk Outside Area'),
        slot('B2', 'Edge Collector', pa(c2, 'Dec', 'Pas'), 'Edge of Area (Screen)'),
        slot('D1', 'Rest Defence', pa(d1, 'Pac', 'Acc'), 'Stay Back If Needed'),
        slot('D2', 'Rest Defence', pa(d2, 'Pac', 'Tck'), 'Stay Back'),
      ],
      `Targets ${a1.name} (JR ${formatAttrDisplay(a1.attributes.jumpingReach)}) at the far post with an edge-of-box screen.`,
    ),
    rt(
      'attacking-fk-indirect',
      'Attacking Free Kicks (Indirect) — Deep Diagonal & Recycle',
      'Lofted Diagonal · Back-Post Knockdown',
      pa(fkWideLeft, 'FK', 'Pas'),
      pa(fkWideRight, 'FK', 'Pas'),
      'attacking_fk_indirect',
      'free_kicks',
      'attacking',
      'Indirect',
      '.afkspr',
      [
        slot('A1', 'Back-Post Target', pa(a1, 'JR', 'Hdr'), 'Attack Far Post (Knockdown)'),
        slot('A2', 'Central Runner', pa(a2, 'JR', 'OtB'), 'Attack Penalty Spot'),
        slot('B1', 'Short Pivot', pa(c1, 'Pas', 'Fir'), 'Offer Short Recycle Option'),
        slot('B2', 'Second-Phase Runner', pa(b1, 'OtB', 'Fin'), 'Lurk Outside Area'),
        slot('D1', 'Rest Defence 1', pa(d1, 'Pac', 'Pos'), 'Stay Back'),
        slot('D2', 'Rest Defence 2', pa(d2, 'Pac', 'Tck'), 'Stay Back'),
      ],
      `Lofts deep diagonal to ${a1.name} for knockdowns to ${a2.name} and ${b1.name} with ${d1.name}/${d2.name} back.`,
    ),
    rt(
      'defending-fk-direct',
      'Defending Free Kicks (Direct) — Compact Wall + Rebound Line',
      '4-Man Wall · Edge Rebound Screen',
      'Opposition Direct (Left)',
      'Opposition Direct (Right)',
      'defending_fk_direct',
      'free_kicks',
      'defending',
      'Direct',
      '.dfkspr',
      [
        slot('W1', 'Wall Anchor 1', pa(a1, 'JR', 'Brv'), 'Form Wall (Inside Post)'),
        slot('W2', 'Wall Anchor 2', pa(a2, 'JR', 'Brv'), 'Form Wall (Centre)'),
        slot('M1', 'Primary Marker', pa(m1, 'Mrk', 'Pos'), 'Man Mark Tallest Runner'),
        slot('M2', 'Secondary Marker', pa(m2, 'Mrk', 'Pos'), 'Man Mark Penalty Spot'),
        slot('E1', 'Short-Pass Disruptor', pa(d1, 'Pac', 'Tck'), 'Close Down Lay-Off'),
        slot('C1', 'Counter Outlet', pa(d2, 'Pac', 'Acc'), 'Stay Forward (Halfway)'),
      ],
      `Pairs ${a1.name} and ${a2.name} in the wall with ${m1.name} and ${m2.name} holding the rebound line.`,
    ),
    rt(
      'defending-fk-wide',
      'Defending Free Kicks (Wide) — High Zonal Line + Far-Post Guard',
      '2-Man Wall · High Offside Line',
      'Opposition Wide (Left)',
      'Opposition Wide (Right)',
      'defending_fk_wide',
      'free_kicks',
      'defending',
      'Wide',
      '.dfkspr',
      [
        slot('Z1', 'Near-Post Zonal', pa(a1, 'JR', 'Hdr'), 'Zonal Mark Near Post'),
        slot('Z2', 'Central Zonal', pa(a2, 'JR', 'Pos'), 'Zonal Mark Penalty Spot'),
        slot('Z3', 'Far-Post Zonal', pa(a3, 'JR', 'Hdr'), 'Zonal Mark Far Post'),
        slot('M1', 'Tracker 1', pa(m1, 'Mrk', 'Pos'), 'Man Mark Primary Aerial Threat'),
        slot('W1', 'Wide Wall Screen', pa(d1, 'Pac', 'Tck'), 'Form 2-Man Wall'),
        slot('C1', 'Counter Outlet', pa(d2, 'Pac', 'Acc'), 'Stay Forward (Channel)'),
      ],
      `Holds a 3-man zonal line (${a1.name}, ${a2.name}, ${a3.name}) while ${m1.name} tracks the main runner.`,
    ),
    rt(
      'defending-fk-indirect',
      'Defending Free Kicks (Indirect) — High Squeeze + Second-Ball Cover',
      'High Line Squeeze · Edge Second-Ball Cover',
      'Opposition Deep (Left)',
      'Opposition Deep (Right)',
      'defending_fk_indirect',
      'free_kicks',
      'defending',
      'Indirect',
      '.dfkspr',
      [
        slot('Z1', 'Central Sweeper', pa(a1, 'JR', 'Pos'), 'Hold 18-Yd Line (Centre)'),
        slot('Z2', 'Back-Post Guard', pa(a2, 'JR', 'Hdr'), 'Protect Far-Post Diagonal'),
        slot('M1', 'Marker 1', pa(m1, 'Mrk', 'Pos'), 'Man Mark Central Runner'),
        slot('M2', 'Marker 2', pa(m3, 'Mrk', 'Tck'), 'Screen Short Pass Option'),
        slot('C1', 'Counter Outlet', pa(d2, 'Pac', 'Acc'), 'Stay Forward (Press Taker)'),
      ],
      `Squeezes the 18-yard line with ${a1.name}/${a2.name} while ${m3.name} shuts down short lay-offs.`,
    ),
    rt(
      'attacking-throw-ins',
      'Attacking Throw-ins — Long Throw Overload & Short Triangle',
      isLongThrow
        ? 'Long Throw Into Box · Near-Post Flick-On'
        : 'Short Triangle · Quick Recycle & Cross',
      pa(lt1, 'LTh', 'Str'),
      pa(lt2, 'LTh', 'Bal'),
      'attacking_throw_ins',
      'throw_ins',
      'attacking',
      'Final Third',
      '.tispr',
      [
        slot(
          'T1',
          'Throw-In Taker',
          pa(lt1, 'LTh', 'Str'),
          isLongThrow ? 'Launch Long Throw (Near Post)' : 'Take Quick Short Throw',
        ),
        slot('A1', 'Near-Post Flick-On', pa(a1, 'JR', 'Hdr'), 'Attack Near Post (Flick-On)'),
        slot('A2', 'Far-Post Finisher', pa(a2, 'JR', 'Fin'), 'Attack Far Post'),
        slot('B1', 'Short Support', pa(c1, 'Fir', 'Pas'), 'Come Short (Bounce Pass)'),
        slot('B2', 'Edge Recycle', pa(c2, 'Pas', 'Dec'), 'Lurk Outside Area'),
        slot('D1', 'Rest Defence 1', pa(d1, 'Pac', 'Acc'), 'Stay Back (Channel)'),
        slot('D2', 'Rest Defence 2', pa(d2, 'Pac', 'Tck'), 'Stay Back (Centre)'),
      ],
      `Assigns ${lt1.name} (LTh ${formatAttrDisplay(lt1.attributes.longThrows)}) to throw-ins with ${a1.name} at near post and ${c1.name} short.`,
    ),
    rt(
      'defending-throw-ins',
      'Defending Throw-ins — Touchline Lock & Box Protection',
      'Man-Mark Short Options · Zonal Near Post',
      'Opposition Left Throw-In',
      'Opposition Right Throw-In',
      'defending_throw_ins',
      'throw_ins',
      'defending',
      'Touchline Lock',
      '.tispr',
      [
        slot('M1', 'Touchline Marker', pa(m1, 'Mrk', 'Tck'), 'Mark Short Receiver Tightly'),
        slot('A1', 'Near-Post Guard', pa(a1, 'JR', 'Hdr'), 'Zonal Mark Near Post'),
        slot('A2', 'Central Box Guard', pa(a2, 'JR', 'Pos'), 'Zonal Mark 6-Yd Centre'),
        slot('M2', 'Edge Screener', pa(m2, 'Pos', 'Mrk'), 'Cut Back-Pass Lane'),
        slot('C1', 'Counter Outlet', pa(d2, 'Pac', 'Acc'), 'Stay Forward (Transition)'),
      ],
      `Locks the short receiver with ${m1.name} while ${a1.name}/${a2.name} guard the near post.`,
    ),
  ];

  return {
    routines,
    aerialThreats,
    leftFootTakers,
    rightFootTakers,
    recoveryDefenders,
    directFreeKickTakers,
    wideFreeKickTakers,
    longThrowTakers,
    defensiveMarkers,
    penaltyTakers,
  };
}

/**
 * Dynamically builds the upcoming Training & Recovery Periodisation schedule
 * from the imported .fm save's in-game date and upcoming fixtures.
 */
export function buildDynamicTrainingSchedule(
  saveDateLabel: string,
  upcomingFixtures: Array<{
    dateIso: string | null;
    dateDmy: string | null;
    competition: string;
    opponent: string;
    venue: 'H' | 'A';
  }>,
): TrainingSessionDay[] {
  if (!saveDateLabel || saveDateLabel === '--') {
    return [];
  }

  if (!upcomingFixtures || upcomingFixtures.length === 0) {
    return [
      {
        week: 'Current Save Checkpoint',
        date: saveDateLabel,
        fixtureContext: 'Open Schedule / Pre-Fixture Block',
        slot1: 'Build Up',
        slot2: 'Chance Creation',
        slot3: 'Individual Development',
        directive: `${FM27_GUIDANCE_REGISTRY.tacticalEffectivenessFocus.shortDirective} Monitor squad condition across sessions.`,
      },
    ];
  }

  const schedule: TrainingSessionDay[] = [];
  let prevIso: string | null = null;

  upcomingFixtures.slice(0, 6).forEach((fix, idx) => {
    const fixDate = fix.dateDmy || fix.dateIso || `Fixture #${idx + 1}`;
    const venueStr = fix.venue === 'H' ? 'Home' : 'Away';
    let daysBetween = 7;
    if (prevIso && fix.dateIso) {
      const diffMs = new Date(fix.dateIso).getTime() - new Date(prevIso).getTime();
      if (Number.isFinite(diffMs) && diffMs > 0) {
        daysBetween = Math.round(diffMs / (1000 * 60 * 60 * 24));
      }
    }
    prevIso = fix.dateIso;

    const isCongested = daysBetween <= DOUBLE_GW_CONGESTION_DAYS;

    if (idx === 0) {
      schedule.push({
        week: `Next Fixture Prep (#1)`,
        date: `Now (${saveDateLabel}) → ${fixDate}`,
        fixtureContext: `vs ${fix.opponent} (${venueStr} · ${fix.competition})`,
        slot1: 'In Possession Shape',
        slot2: 'Defensive Positioning',
        slot3: 'Attacking & Defending Corners',
        directive: `Active pre-match block for ${fix.opponent} (${venueStr}): lock Tracking Wingers OOP, Standard Passing, and Centre-delivery corners.`,
      });
    } else if (isCongested) {
      schedule.push({
        week: `Double-GW Buffer (${daysBetween}d turnaround)`,
        date: `Before ${fixDate}`,
        fixtureContext: `CONGESTED GW — vs ${fix.opponent} (${venueStr})`,
        slot1: 'Recovery',
        slot2: 'Defensive Positioning',
        slot3: 'Rest (Post-Match Recovery Buffer)',
        directive: `CRITICAL DOUBLE-GW BUFFER (${daysBetween} days after previous match): ${FM27_GUIDANCE_REGISTRY.doubleGameweekRotation.shortDirective}`,
      });
    } else {
      schedule.push({
        week: `Fixture Block #${idx + 1} (${daysBetween}d window)`,
        date: `Week of ${fixDate}`,
        fixtureContext: `vs ${fix.opponent} (${venueStr} · ${fix.competition})`,
        slot1: 'Build Up',
        slot2: 'Chance Creation',
        slot3: 'Pressing Intensity & Individual Dev',
        directive: `Full ${daysBetween}-day training cycle before ${fix.opponent} (${venueStr}): ${FM27_GUIDANCE_REGISTRY.tacticalEffectivenessFocus.shortDirective}`,
      });
    }
  });

  return schedule;
}
