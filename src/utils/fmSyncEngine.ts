import {
  PlayerRecord,
  SetPieceRoutine,
  TrainingSessionDay,
} from '../types/fm27';
export { computeCompetitiveSummary } from './competitiveSummary';

/**
 * Calculates the FM27 physical match engine speed & aerial index for a player
 * based on the community-verified Patch 27.1.0 formulas from the FM27 guide.
 */
export function computeFm27EngineMetrics(player: PlayerRecord): {
  topSpeedMps: number;
  jumpHeightMeters: number;
  sprintDrainRate: number;
  physicalEngineScore: number;
} {
  const pace = Number(player.attributes?.pace) || 10;
  const acceleration = Number(player.attributes?.acceleration) || 10;
  const jumpingReach = Number(player.attributes?.jumpingReach) || 10;
  const stamina = Number(player.attributes?.stamina) || 10;
  // Top speed: 8.05 + 0.11 * Pace m/s
  const topSpeedMps = Number((8.05 + 0.11 * pace).toFixed(2));
  // Jumping reach height above standing reach: (Jumping Reach + 5) / 30 m
  const jumpHeightMeters = Number(((jumpingReach + 5) / 30).toFixed(2));
  // Sprint drain rate: 2.5 - 0.075 * Stamina (lower is better)
  const sprintDrainRate = Number((2.5 - 0.075 * stamina).toFixed(2));

  // Weighted physical score (0-100) emphasizing Pace, Acceleration, Jumping Reach, Stamina
  const raw =
    pace * 1.4 + acceleration * 1.5 + jumpingReach * 1.1 + stamina * 1.0;
  const physicalEngineScore = Math.min(100, Math.round((raw / 100) * 100));

  return {
    topSpeedMps,
    jumpHeightMeters,
    sprintDrainRate,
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

function isGoalkeeperCandidate(p: PlayerRecord): boolean {
  const pr = p.positionRatings;
  if (pr && Object.values(pr).some((v) => typeof v === 'number' && v > 1)) {
    for (const [k, v] of Object.entries(pr)) {
      if (k.toLowerCase() === 'gk' && typeof v === 'number' && Number.isFinite(v)) {
        return v >= 15;
      }
    }
    return false;
  }
  return (p.position || '').toUpperCase().includes('GK');
}

/**
 * Dynamically ranks Set-Piece Aerial Threats (Jumping Reach + Heading),
 * Left/Right-footed Corner Takers, and Recovery Defenders strictly from the imported squad.
 */
export function buildDynamicSetPieceRoutines(
  players: PlayerRecord[]
): DynamicSetPieceSummary {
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
    p.status === 'Surplus' ||
    /surplus/i.test(p.contractDetails?.promisedPlayingTime || '');

  const nonSurplusOutfield = players.filter(
    (p) =>
      !isGoalkeeperCandidate(p) &&
      p.status !== 'Injured' &&
      !isSurplusPlayer(p)
  );
  const firstTeamActiveOutfield = nonSurplusOutfield.filter(
    (p) => p.teamSlot === undefined || p.teamSlot === 0
  );
  const allOutfield = players.filter(
    (p) => !isGoalkeeperCandidate(p) && p.status !== 'Injured'
  );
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
    aerialScore:
      (p.attributes.jumpingReach || 10) + (p.attributes.heading || 10),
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
      (typeof p.leftFoot === 'number' &&
        p.leftFoot >= 15 &&
        p.leftFoot >= (p.rightFoot || 0)) ||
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
        (typeof p.rightFoot === 'number' && p.rightFoot >= 15)
    )
    .sort((a, b) => takerScore(b) - takerScore(a));

  const allTakersSorted = [...pool].sort(
    (a, b) => takerScore(b) - takerScore(a)
  );

  const leftFootTakers = (
    leftCandidates.length > 0 ? leftCandidates : allTakersSorted
  )
    .slice(0, 3)
    .map((p) => ({
      name: p.name,
      foot: p.preferredFoot || 'Left/Either',
      corners: p.attributes.corners || 10,
      crossing: p.attributes.crossing || 10,
      technique: p.attributes.technique || 10,
    }));

  const rightFootTakers = (
    rightCandidates.length > 0 ? rightCandidates : allTakersSorted
  )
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
          player: `${a1.name} (JR ${a1.attributes.jumpingReach}, Hdr ${a1.attributes.heading ?? 10})`,
          instruction: 'Attack Near Post',
        },
        {
          code: 'A2',
          role: 'Aerial Threat 2',
          player: `${a2.name} (JR ${a2.attributes.jumpingReach}, Hdr ${a2.attributes.heading ?? 10})`,
          instruction: 'Mark Keeper',
        },
        {
          code: 'A3',
          role: 'Aerial Threat 3',
          player: `${a3.name} (JR ${a3.attributes.jumpingReach}, Hdr ${a3.attributes.heading ?? 10})`,
          instruction: 'Attack Far Post',
        },
        {
          code: 'B1',
          role: 'Box Threat 1',
          player: `${b1.name} (Fin ${b1.attributes.finishing}, OtB ${b1.attributes.offTheBall})`,
          instruction: 'Attack Ball from Edge of Area',
        },
        {
          code: 'C1',
          role: 'Creator 1',
          player: `${c1.name} (Fir ${c1.attributes.firstTouch}, Pas ${c1.attributes.passing})`,
          instruction: 'Lurk Outside Area (Near Side)',
        },
        {
          code: 'C2',
          role: 'Creator 2',
          player: `${c2.name} (Fin ${c2.attributes.finishing}, Pas ${c2.attributes.passing})`,
          instruction: 'Lurk Outside Area (Far Side)',
        },
        {
          code: 'D1',
          role: 'Recovery Def 1',
          player: `${d1.name} (Pac ${d1.attributes.pace}, Acc ${d1.attributes.acceleration})`,
          instruction: 'Stay Back',
        },
        {
          code: 'D2',
          role: 'Recovery Def 2',
          player: `${d2.name} (Pac ${d2.attributes.pace}, Acc ${d2.attributes.acceleration})`,
          instruction: 'Stay Back',
        },
        {
          code: 'D3',
          role: 'Recovery Def 3',
          player: `${d3.name} (Dec ${d3.attributes.decisions}, Tck ${d3.attributes.tackling})`,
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
          player: `${a1.name} (JR ${a1.attributes.jumpingReach})`,
          instruction: 'Attack Far Post (1v1 Isolation)',
        },
        {
          code: 'A2',
          role: 'Aerial Threat 2',
          player: `${a2.name} (JR ${a2.attributes.jumpingReach})`,
          instruction: 'Attack Near Post',
        },
        {
          code: 'A3',
          role: 'Aerial Threat 3',
          player: `${a3.name} (JR ${a3.attributes.jumpingReach})`,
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
      auditNote: `Isolates #1 aerial target ${a1.name} (JR ${a1.attributes.jumpingReach}) at the Far Post while ${a2.name} pins the near-post zone.`,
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
          player: `${a1.name} (JR ${a1.attributes.jumpingReach})`,
          instruction: 'Zonal Mark 6-Yd Centre',
        },
        {
          code: 'A2',
          role: '6-Yard Near Centre',
          player: `${a2.name} (JR ${a2.attributes.jumpingReach})`,
          instruction: 'Zonal Mark 6-Yd Near Centre',
        },
        {
          code: 'A3',
          role: '6-Yard Far Centre',
          player: `${a3.name} (JR ${a3.attributes.jumpingReach})`,
          instruction: 'Zonal Mark 6-Yd Far Centre',
        },
        {
          code: 'B1',
          role: 'Tracker 1',
          player: `${d1.name} (Tck ${d1.attributes.tackling})`,
          instruction: 'Player Mark Secondary Runner',
        },
        {
          code: 'B2',
          role: 'Second-Ball Hub',
          player: `${c1.name} (Fir ${c1.attributes.firstTouch}, Pas ${c1.attributes.passing})`,
          instruction: 'Edge of Area (Win 2nd Balls & Launch Counter)',
        },
        {
          code: 'C1',
          role: 'Counter Outlet',
          player: `${d2.name} (Pac ${d2.attributes.pace}, Acc ${d2.attributes.acceleration})`,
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
  }>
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
        directive:
          'Target FM27 Tactical Effectiveness 51+ threshold in Build Up & Chance Creation while monitoring squad condition.',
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
      const diffMs =
        new Date(fix.dateIso).getTime() - new Date(prevIso).getTime();
      if (Number.isFinite(diffMs) && diffMs > 0) {
        daysBetween = Math.round(diffMs / (1000 * 60 * 60 * 24));
      }
    }
    prevIso = fix.dateIso;

    const isCongested = daysBetween <= 4;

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
        slot3: 'Rest (Stamina Buffer — 13.8% → 4.0% Injury Roll)',
        directive: `CRITICAL DOUBLE-GW BUFFER (${daysBetween} days after previous match): Mandatory Recovery + full Rest slot and <=125m outfield rotation cap.`,
      });
    } else {
      schedule.push({
        week: `Fixture Block #${idx + 1} (${daysBetween}d window)`,
        date: `Week of ${fixDate}`,
        fixtureContext: `vs ${fix.opponent} (${venueStr} · ${fix.competition})`,
        slot1: 'Build Up',
        slot2: 'Chance Creation',
        slot3: 'Pressing Trap & Individual Dev',
        directive: `Full ${daysBetween}-day training cycle: push Build Up & Chance Creation familiarity above 51+ before ${fix.opponent} (${venueStr}).`,
      });
    }
  });

  return schedule;
}
