import type { SquadPlannerSlot } from '../types/fmSave';

export interface SquadPlannerPositionMeta {
  code: string;
  label: string;
  line: 'GK' | 'DEF' | 'MID' | 'FWD';
  sortOrder: number;
}

/**
 * Exact FM27 27-slot (0..26) Squad Planner pitch grid mapping.
 * Verified 1-to-1 against live FM27 27.1.0 saves:
 *  Row 0: 1=GK, 2=SW
 *  Row 1 (DEF): 3=DR, 4=DCR, 5=DC, 6=DCL, 7=DL
 *  Row 2 (WB/DM): 8=WBR, 9=DMR, 10=DM, 11=DML, 12=WBL
 *  Row 3 (MID): 13=MR, 14=MCR, 15=MC, 16=MCL, 17=ML
 *  Row 4 (AM): 18=AMR, 19=AMCR, 20=AMC, 21=AMCL, 22=AML
 *  Row 5 (ST): 23=STCR, 24=STC, 25=STCL
 */
export const FM27_SQUAD_PLANNER_SLOT_MAP: Record<number, SquadPlannerPositionMeta> = {
  1: { code: 'GK', label: 'Goalkeeper', line: 'GK', sortOrder: 1 },
  2: { code: 'SW', label: 'Sweeper', line: 'DEF', sortOrder: 2 },
  3: { code: 'DR', label: 'Right-Back', line: 'DEF', sortOrder: 3 },
  4: { code: 'DCR', label: 'Right Centre-Back', line: 'DEF', sortOrder: 4 },
  5: { code: 'DC', label: 'Centre-Back', line: 'DEF', sortOrder: 5 },
  6: { code: 'DCL', label: 'Left Centre-Back', line: 'DEF', sortOrder: 6 },
  7: { code: 'DL', label: 'Left-Back', line: 'DEF', sortOrder: 7 },
  8: { code: 'WBR', label: 'Right Wing-Back', line: 'DEF', sortOrder: 8 },
  9: { code: 'DMR', label: 'Right Defensive Mid', line: 'MID', sortOrder: 9 },
  10: { code: 'DM', label: 'Defensive Midfielder', line: 'MID', sortOrder: 10 },
  11: { code: 'DML', label: 'Left Defensive Mid', line: 'MID', sortOrder: 11 },
  12: { code: 'WBL', label: 'Left Wing-Back', line: 'DEF', sortOrder: 12 },
  13: { code: 'MR', label: 'Right Midfielder', line: 'MID', sortOrder: 13 },
  14: { code: 'MCR', label: 'Right Central Mid', line: 'MID', sortOrder: 14 },
  15: { code: 'MC', label: 'Central Midfielder', line: 'MID', sortOrder: 15 },
  16: { code: 'MCL', label: 'Left Central Mid', line: 'MID', sortOrder: 16 },
  17: { code: 'ML', label: 'Left Midfielder', line: 'MID', sortOrder: 17 },
  18: { code: 'AMR', label: 'Right Winger / IF', line: 'FWD', sortOrder: 18 },
  19: { code: 'AMCR', label: 'Right Attacking Mid', line: 'MID', sortOrder: 19 },
  20: { code: 'AMC', label: 'Attacking Midfielder', line: 'MID', sortOrder: 20 },
  21: { code: 'AMCL', label: 'Left Attacking Mid', line: 'MID', sortOrder: 21 },
  22: { code: 'AML', label: 'Left Winger / IF', line: 'FWD', sortOrder: 22 },
  23: { code: 'STCR', label: 'Right Striker', line: 'FWD', sortOrder: 23 },
  24: { code: 'STC', label: 'Centre Striker', line: 'FWD', sortOrder: 24 },
  25: { code: 'STCL', label: 'Left Striker', line: 'FWD', sortOrder: 25 },
};

const CODE_TO_META: Record<string, SquadPlannerPositionMeta> = Object.values(
  FM27_SQUAD_PLANNER_SLOT_MAP,
).reduce<Record<string, SquadPlannerPositionMeta>>((acc, meta) => {
  acc[meta.code] = meta;
  return acc;
}, {});

export function resolveSquadPlannerSlotMeta(
  slot: Pick<SquadPlannerSlot, 'slot' | 'positionCode'>,
): SquadPlannerPositionMeta {
  const explicit = (slot.positionCode || '').trim().toUpperCase();
  if (explicit && CODE_TO_META[explicit]) {
    return CODE_TO_META[explicit];
  }
  if (explicit && !/^SLOT\s*\d+$/i.test(explicit)) {
    return {
      code: explicit,
      label: explicit,
      line: explicit.startsWith('GK')
        ? 'GK'
        : explicit.startsWith('D') || explicit.startsWith('WB')
          ? 'DEF'
          : explicit.startsWith('ST') || explicit.startsWith('AM')
            ? 'FWD'
            : 'MID',
      sortOrder: slot.slot || 99,
    };
  }
  const mapped = FM27_SQUAD_PLANNER_SLOT_MAP[slot.slot];
  if (mapped) return mapped;
  return {
    code: `Pos ${slot.slot}`,
    label: `Pitch Slot ${slot.slot}`,
    line: 'MID',
    sortOrder: slot.slot || 99,
  };
}

export function normalizeTacticPositionToPlannerCode(pos: string | null | undefined): string {
  const clean = (pos || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (!clean) return '';
  if (clean === 'ST' || clean === 'CF') return 'STC';
  if (clean === 'RB') return 'DR';
  if (clean === 'LB') return 'DL';
  if (clean === 'RCB' || clean === 'CBR') return 'DCR';
  if (clean === 'LCB' || clean === 'CBL') return 'DCL';
  if (clean === 'CB') return 'DC';
  if (clean === 'RW') return 'AMR';
  if (clean === 'LW') return 'AML';
  if (clean === 'RCM') return 'MCR';
  if (clean === 'LCM') return 'MCL';
  if (clean === 'CM') return 'MC';
  if (clean === 'RWB') return 'WBR';
  if (clean === 'LWB') return 'WBL';
  if (clean === 'CAM' || clean === 'AM') return 'AMC';
  if (clean === 'CDM') return 'DM';
  if (clean === 'RM') return 'MR';
  if (clean === 'LM') return 'ML';
  return clean;
}

export function formatSquadPlannerSeasonLabel(seasonOffset: number): string {
  if (seasonOffset <= 0) return 'Current Season';
  if (seasonOffset === 1) return 'Next Season (+1)';
  return `In ${seasonOffset} Seasons (+${seasonOffset})`;
}

/**
 * Filters out opaque/unmapped binary placeholder labels like "Setting 1",
 * "Instruction #4", or bare numbers so UI cards & AI prompts only ever
 * display real human-readable FM27 tactical instructions.
 */
export function filterMeaningfulInstructions(rawList?: string[] | null): string[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of rawList) {
    const txt = String(item || '').trim();
    if (!txt) continue;
    if (/^setting[\s_#-]*\d+(?:\s*:\s*[\d.\w-]+)?$/i.test(txt)) continue;
    if (/^instruction[\s_#-]*\d+(?:\s*:\s*[\d.\w-]+)?$/i.test(txt)) continue;
    if (/^\d+(?:\.\d+)?$/.test(txt)) continue;
    if (!seen.has(txt)) {
      seen.add(txt);
      clean.push(txt);
    }
  }
  return clean;
}

export type Fm27RoleBriefPhase = 'ip' | 'oop';

function normalizeFm27RoleKey(roleName: string): string {
  return roleName.trim().toLowerCase().replace(/\s+/g, ' ');
}

const FM27_IP_ROLE_BRIEFS: Readonly<Record<string, string>> = {
  // Goalkeepers (IP)
  goalkeeper:
    'Offers a conservative in-possession recycling option with simple, low-risk distribution.',
  'ball-playing goalkeeper':
    'Steps out with the ball at feet to act as an extra build-up option and launch progressive passes.',
  'no-nonsense goalkeeper':
    'Prioritises safe direct clearances over risky short build-up passes when in possession.',
  // Centre-Backs (IP)
  'centre-back':
    'Holds central rest-defence shape in possession, recycling the ball cleanly to midfield or wide outlets.',
  'ball-playing centre-back':
    'Steps into midfield lanes in possession to break opponent lines with vertical passes.',
  'no-nonsense centre-back':
    'Keeps distribution direct and risk-free in possession, clearing lines early rather than carrying out.',
  'wide centre-back':
    'Splits wide in build-up to stretch the first press and support flank progression from the back line.',
  'advanced centre-back':
    'Steps aggressively into midfield during sustained possession to create central overloads and shoot or thread passes.',
  'overlapping centre-back':
    'Surges beyond the wide defender in possession to create underlapping and overlapping flank overloads.',
  // Full-Backs & Wing-Backs (IP)
  'full-back':
    'Provides measured flank width and safe recycling angles in possession without abandoning rest defence.',
  'inside full-back':
    'Tucks into a back three or central half-space in possession to secure rest defence and support build-up.',
  'inside wing-back':
    'Moves into central midfield/half-spaces in possession to create central overloads and protect transitions.',
  'playmaking wing-back':
    'Drifts into wide playmaking pockets in possession to dictate tempo and thread diagonal passes.',
  'wing-back':
    'Pushes high down the touchline in possession to hold width, combine with wide attackers, and deliver crosses.',
  'advanced wing-back':
    'Bombs relentlessly into the final third touchline in possession to stretch the opposition block and attack the byline.',
  // Defensive Midfielders (IP)
  'defensive midfielder':
    'Anchors the base of midfield in possession, offering a reliable recycling outlet and shielding transitions.',
  'box-to-box midfielder':
    'Covers both penalty boxes with relentless vertical shuttling, supporting build-up and arriving late to finish.',
  'box-to-box playmaker':
    'Carries and circulates play from deep into the final third, blending shuttle runs with progressive passing.',
  'deep-lying playmaker':
    'Dictates tempo from deep with line-breaking passes while anchoring transition cover.',
  'half-back':
    'Drops between the centre-backs during build-up to create a back three and free the full-backs.',
  // Central Midfielders (IP)
  'central midfielder':
    'Provides balanced midfield link-up, ball progression, and structured central support in possession.',
  'advanced playmaker':
    'Finds pockets between the lines in the final third to thread through-balls and unlock compact blocks.',
  'midfield playmaker':
    'Controls central build-up tempo and threads line-breaking through-balls from midfield.',
  'wide central midfielder':
    'Drifts into wide channels in possession to combine with full-backs, overload flanks, and deliver early crosses.',
  'channel midfielder':
    'Drives diagonally into the half-space channels between opposition full-back and centre-back in possession.',
  // Wide Midfielders & Wingers (IP)
  'wide midfielder':
    'Maintains balanced wide structure in possession, linking midfield circulation with measured flank delivery.',
  'inside winger':
    'Drives inside with the ball to open overlapping lanes for the full-back and thread diagonals.',
  'playmaking winger':
    'Comes off the touchline into half-space pockets in possession to orchestrate attacks and play incisive passes.',
  winger:
    'Holds touchline width in possession to beat the full-back 1v1 and deliver early or byline crosses.',
  'wide forward':
    'Attacks diagonally from wide starting zones in possession to run behind the full-back and finish in the box.',
  'inside forward':
    'Cuts inside off the flank onto their stronger foot to attack the half-space and shoot on goal.',
  // Attacking Midfielders (IP)
  'attacking midfielder':
    'Operates in the pocket behind the striker to combine, turn, and create final-third chances.',
  'free role':
    'Roams freely across the attacking third in possession to find pockets of space and spark creative overloads.',
  'second striker':
    'Surges beyond the centre-forward into the box as a primary goalscoring runner from deep.',
  // Strikers (IP)
  'centre forward':
    'Leads the line centrally in possession, combining box presence with direct runs behind the defence.',
  'channel forward':
    'Pulls into the channels behind the full-backs to stretch the back line and run onto vertical balls.',
  'deep-lying forward':
    'Drops between the lines in possession to link midfield build-up and bring wide runners into play.',
  'false nine':
    'Vacates the striker line to overload midfield in possession and drag centre-backs out of position.',
  poacher:
    'Plays on the shoulder of the last defender, prioritising box movement and clinical first-time finishes over link-up play.',
  'target forward': 'Uses aerial strength and hold-up play to bring runners into the attack.',
};

const FM27_OOP_ROLE_BRIEFS: Readonly<Record<string, string>> = {
  // Goalkeepers (OOP)
  goalkeeper:
    'Holds a balanced penalty-area position out of possession, prioritising shot-stopping and claiming crosses.',
  'line-holding keeper':
    'Stays glued near the goal line out of possession to maximise reaction time against shots and limit lob risk.',
  'sweeper keeper':
    'Sweeps high behind the defensive line out of possession to clear through-balls and initiate quick counters.',
  // Centre-Backs (OOP)
  'centre-back':
    'Maintains compact central defensive spacing out of possession, tracking runners and clearing danger.',
  'wide centre-back':
    'Defends the wide channel beside the central defender out of possession, shuffling out to cover flank threats.',
  'covering centre-back':
    'Drops slightly deeper out of possession to sweep balls played in behind the defensive line.',
  'stopping centre-back':
    'Steps aggressively out of the back line out of possession to engage receivers before they can turn.',
  'covering wide centre-back':
    'Holds a deeper covering angle in the wide channel out of possession to sweep through-balls behind the flank.',
  'stopping wide centre-back':
    'Steps forward into the wide half-space out of possession to close down receivers before they can turn.',
  // Full-Backs & Wing-Backs (OOP)
  'full-back':
    'Holds disciplined wide defensive coverage out of possession, tracking opposing wingers and protecting the far post.',
  'holding full-back':
    'Holds a conservative wide defensive position out of possession to protect the flank and preserve back-line shape; presses aggressively on the flank in FM27.',
  'pressing full-back': 'Steps high out of possession to jump onto opposition wide outlets early.',
  'wing-back':
    'Recovers into the wide defensive lane out of possession to engage flank ball carriers and track overlapping runs.',
  'holding wing-back':
    'Drops into a conservative wide defensive line out of possession to seal the flank rather than jumping high.',
  'pressing wing-back':
    'Jumps aggressively up the touchline out of possession to trap opposition full-backs and wingers early.',
  // Defensive Midfielders (OOP)
  'defensive midfielder':
    'Shields the back four out of possession, closing central lanes and breaking up opposition counters.',
  'dropping defensive midfielder':
    'Sinks deep toward the centre-backs out of possession to reinforce the penalty box and block cutbacks.',
  'pressing defensive midfielder':
    'Steps forward out of possession to hunt the ball carrier in the middle third.',
  'screening defensive midfielder':
    'Protects central Zone 14 passing lanes out of possession, blocking vertical feeds into the opposition striker.',
  'wide covering defensive midfielder':
    'Shuffles laterally out of possession to cover spaces vacated by advancing full-backs on either flank.',
  // Central Midfielders (OOP)
  'central midfielder':
    'Holds compact central midfield shape out of possession, shifting horizontally to deny central progression.',
  'pressing central midfielder':
    'Triggers aggressive midfield pressing out of possession to squeeze time on the ball.',
  'screening central midfielder':
    'Holds compact central spacing out of possession to block vertical lanes and funnel opponents wide.',
  'wide covering central midfielder':
    'Slides across into the wide half-spaces out of possession to double up and cover flank transitions.',
  // Wide Midfielders & Wingers (OOP)
  'wide midfielder':
    'Drops into the midfield bank out of possession to protect the flank and preserve horizontal compactness.',
  'tracking wide midfielder':
    'Tracks opposing full-backs deep into the defensive third out of possession to prevent wide overloads.',
  'wide outlet wide midfielder':
    'Holds a higher touchline position out of possession to stay poised for immediate counter-attacking transitions.',
  winger:
    'Presses opposition full-backs from a high wide starting slot out of possession while covering the flank lane.',
  'inside outlet winger':
    'Tucks into the inside channel high up the pitch out of possession to spring direct central counter-attacks.',
  'tracking winger':
    'Tracks back diligently out of possession to double up against overlapping full-backs and protect the flank.',
  'wide outlet winger':
    'Holds high on the touchline out of possession to stay poised for immediate counter-attack switches.',
  // Attacking Midfielders (OOP)
  'attacking midfielder':
    'Screens the opposition holding midfielder out of possession and supports the first wave of pressing.',
  'central outlet attacking midfielder':
    'Stays high in the central pocket out of possession to receive immediate forward passes on turnovers.',
  'splitting outlet attacking midfielder':
    'Peels into the half-space channel out of possession to threaten the gap behind advancing opposition full-backs.',
  'tracking attacking midfielder':
    'Drops into the midfield block out of possession to screen the opposition pivot.',
  // Strikers (OOP)
  'centre forward':
    'Applies measured first-line pressure out of possession while staying positioned to lead transitions.',
  'central outlet centre forward':
    'Stays high centrally out of possession to pin opposing centre-backs and provide a direct counter-attack outlet.',
  'splitting outlet centre forward':
    'Drifts into the wide channels out of possession to attack the space behind opposition full-backs on turnovers.',
  'tracking centre forward':
    'Leads the first line of press out of possession, hurrying centre-backs and forcing errors.',
};

export function describeFm27RoleBrief(
  roleName: string | null | undefined,
  phase?: Fm27RoleBriefPhase,
): string | null {
  const clean = (roleName || '').trim();
  if (!clean) return null;
  const key = normalizeFm27RoleKey(clean);
  if (phase === 'ip') {
    return FM27_IP_ROLE_BRIEFS[key] ?? FM27_OOP_ROLE_BRIEFS[key] ?? null;
  }
  if (phase === 'oop') {
    return FM27_OOP_ROLE_BRIEFS[key] ?? FM27_IP_ROLE_BRIEFS[key] ?? null;
  }
  return FM27_IP_ROLE_BRIEFS[key] ?? FM27_OOP_ROLE_BRIEFS[key] ?? null;
}
