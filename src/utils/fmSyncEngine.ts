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

export interface DynamicSetPieceSummary {
  routines: SetPieceRoutine[];
  aerialThreats: Array<{
    rank: number;
    name: string;
    position: string;
    jumpingReach: number;
    heading: number;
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
  }>;
}

/**
 * Dynamically ranks Set-Piece Aerial Threats (Jumping Reach + Heading),
 * Left/Right-footed Corner Takers, and Recovery Defenders strictly from the imported squad.
 */
export function buildDynamicSetPieceRoutines(players: PlayerRecord[]): DynamicSetPieceSummary {
  if (!players || players.length === 0) {
    return {
      routines: [],
      aerialThreats: [],
      leftFootTakers: [],
      rightFootTakers: [],
      recoveryDefenders: [],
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

  const a1 = sortedAerial[0] || pool[0];
  const a2 = sortedAerial[1] || a1;
  const a3 = sortedAerial[2] || a2;
  const d1 = sortedRecovery[0] || pool[0];
  const d2 = sortedRecovery[1] || d1;
  const d3 = sortedRecovery[2] || creators[2] || d2;
  const c1 = creators[0] || pool[0];
  const c2 = creators[1] || c1;
  const b1 = creators[2] || c1;

  const rTaker = rightFootTakers[0];
  const lTaker = leftFootTakers[0];

  const leftSideTakerStr = rTaker
    ? `${rTaker.name} (R-Foot: Cor ${rTaker.corners}, Cro ${rTaker.crossing}, Tec ${rTaker.technique})`
    : 'Best Right-Footed Taker';
  const rightSideTakerStr = lTaker
    ? `${lTaker.name} (L-Foot: Cor ${lTaker.corners}, Cro ${lTaker.crossing}, Tec ${lTaker.technique})`
    : 'Best Left-Footed Taker';

  const routines: SetPieceRoutine[] = [
    {
      id: 'routine-2-centre',
      name: 'Attacking Corners — Routine 2 (Primary Active)',
      delivery: 'Inswinger · Aim For Centre',
      leftTaker: leftSideTakerStr,
      rightTaker: rightSideTakerStr,
      assignments: [
        {
          code: 'A1',
          role: 'Aerial Threat 1',
          player: `${a1.name} (JR ${formatAttrDisplay(a1.attributes.jumpingReach)}, Hdr ${formatAttrDisplay(a1.attributes.heading)})`,
          instruction: 'Attack Near Post',
        },
        {
          code: 'A2',
          role: 'Aerial Threat 2',
          player: `${a2.name} (JR ${formatAttrDisplay(a2.attributes.jumpingReach)}, Hdr ${formatAttrDisplay(a2.attributes.heading)})`,
          instruction: 'Mark Keeper',
        },
        {
          code: 'A3',
          role: 'Aerial Threat 3',
          player: `${a3.name} (JR ${formatAttrDisplay(a3.attributes.jumpingReach)}, Hdr ${formatAttrDisplay(a3.attributes.heading)})`,
          instruction: 'Attack Far Post',
        },
        {
          code: 'B1',
          role: 'Box Threat 1',
          player: `${b1.name} (Fin ${formatAttrDisplay(b1.attributes.finishing)}, OtB ${formatAttrDisplay(b1.attributes.offTheBall)})`,
          instruction: 'Attack Ball from Edge of Area',
        },
        {
          code: 'C1',
          role: 'Creator 1',
          player: `${c1.name} (Fir ${formatAttrDisplay(c1.attributes.firstTouch)}, Pas ${formatAttrDisplay(c1.attributes.passing)})`,
          instruction: 'Lurk Outside Area (Near Side)',
        },
        {
          code: 'C2',
          role: 'Creator 2',
          player: `${c2.name} (Fin ${formatAttrDisplay(c2.attributes.finishing)}, Pas ${formatAttrDisplay(c2.attributes.passing)})`,
          instruction: 'Lurk Outside Area (Far Side)',
        },
        {
          code: 'D1',
          role: 'Recovery Def 1',
          player: `${d1.name} (Pac ${formatAttrDisplay(d1.attributes.pace)}, Acc ${formatAttrDisplay(d1.attributes.acceleration)})`,
          instruction: 'Stay Back',
        },
        {
          code: 'D2',
          role: 'Recovery Def 2',
          player: `${d2.name} (Pac ${formatAttrDisplay(d2.attributes.pace)}, Acc ${formatAttrDisplay(d2.attributes.acceleration)})`,
          instruction: 'Stay Back',
        },
        {
          code: 'D3',
          role: 'Recovery Def 3',
          player: `${d3.name} (Dec ${formatAttrDisplay(d3.attributes.decisions)}, Tck ${formatAttrDisplay(d3.attributes.tackling)})`,
          instruction: 'Lurk Outside Area (Centre)',
        },
      ],
      auditNote: `Auto-built from imported squad: separates top 3 aerial threats (${a1.name}, ${a2.name}, ${a3.name}) across Near Post, Mark Keeper, and Far Post, backed by a 3-man counter-press wall on the 18-yard arc.`,
    },
    {
      id: 'routine-1-far',
      name: 'Attacking Corners — Routine 1 (Back-Post Isolation)',
      delivery: 'Inswinger · Aim For Far Post',
      leftTaker: leftSideTakerStr,
      rightTaker: rightSideTakerStr,
      assignments: [
        {
          code: 'A1',
          role: 'Aerial Threat 1',
          player: `${a1.name} (JR ${formatAttrDisplay(a1.attributes.jumpingReach)})`,
          instruction: 'Attack Far Post (1v1 Isolation)',
        },
        {
          code: 'A2',
          role: 'Aerial Threat 2',
          player: `${a2.name} (JR ${formatAttrDisplay(a2.attributes.jumpingReach)})`,
          instruction: 'Attack Near Post',
        },
        {
          code: 'A3',
          role: 'Aerial Threat 3',
          player: `${a3.name} (JR ${formatAttrDisplay(a3.attributes.jumpingReach)})`,
          instruction: 'Mark Keeper',
        },
        {
          code: 'B1',
          role: 'Box Threat 1',
          player: b1.name,
          instruction: 'Attack Ball from Edge of Area',
        },
        {
          code: 'C1',
          role: 'Creator 1',
          player: c1.name,
          instruction: 'Lurk Outside Area (Near Side)',
        },
        {
          code: 'C2',
          role: 'Creator 2',
          player: c2.name,
          instruction: 'Lurk Outside Area (Far Side)',
        },
        {
          code: 'D1/D2',
          role: 'Recovery Pair',
          player: `${d1.name} & ${d2.name}`,
          instruction: 'Stay Back',
        },
      ],
      auditNote: `Isolates #1 aerial target ${a1.name} (JR ${formatAttrDisplay(a1.attributes.jumpingReach)}) at the Far Post while ${a2.name} pins the near-post zone.`,
    },
    {
      id: 'defending-corners',
      name: 'Defending Corners — Routine 1 (Zonal Wall + Edge Hub)',
      delivery: 'Zonal 6-Yard Wall + Edge Second-Ball Hub',
      leftTaker: 'Opposition Left Corner',
      rightTaker: 'Opposition Right Corner',
      assignments: [
        {
          code: 'A1',
          role: '6-Yard Centre',
          player: `${a1.name} (JR ${formatAttrDisplay(a1.attributes.jumpingReach)})`,
          instruction: 'Zonal Mark 6-Yd Centre',
        },
        {
          code: 'A2',
          role: '6-Yard Near Centre',
          player: `${a2.name} (JR ${formatAttrDisplay(a2.attributes.jumpingReach)})`,
          instruction: 'Zonal Mark 6-Yd Near Centre',
        },
        {
          code: 'A3',
          role: '6-Yard Far Centre',
          player: `${a3.name} (JR ${formatAttrDisplay(a3.attributes.jumpingReach)})`,
          instruction: 'Zonal Mark 6-Yd Far Centre',
        },
        {
          code: 'B1',
          role: 'Tracker 1',
          player: `${d1.name} (Tck ${formatAttrDisplay(d1.attributes.tackling)})`,
          instruction: 'Player Mark Secondary Runner',
        },
        {
          code: 'B2',
          role: 'Second-Ball Hub',
          player: `${c1.name} (Fir ${formatAttrDisplay(c1.attributes.firstTouch)}, Pas ${formatAttrDisplay(c1.attributes.passing)})`,
          instruction: 'Edge of Area (Win 2nd Balls & Launch Counter)',
        },
        {
          code: 'C1',
          role: 'Counter Outlet',
          player: `${d2.name} (Pac ${formatAttrDisplay(d2.attributes.pace)}, Acc ${formatAttrDisplay(d2.attributes.acceleration)})`,
          instruction: 'Stay Forward (Centre)',
        },
      ],
      auditNote: `Stations top 3 aerial headers (${a1.name}, ${a2.name}, ${a3.name}) across the 6-yard line and places ${c1.name} at Edge of Area to clear second balls.`,
    },
  ];

  return {
    routines,
    aerialThreats,
    leftFootTakers,
    rightFootTakers,
    recoveryDefenders,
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
