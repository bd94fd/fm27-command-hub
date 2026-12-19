import fm27RolesRaw from './fm27Roles.json';
import { FM27_GUIDANCE_REGISTRY } from './fm27GuidanceRegistry';
import {
  checkFm27ResponseWarnings,
  RAW_CA_PA_LEAK_PATTERNS,
  RETIRED_FM24_DUTY_PATTERNS,
  RETIRED_FM24_ROLES,
} from '../utils/fm27AccuracyCheck';
import {
  getCanonicalAttributeLabel,
  type PlayerAttributeKey,
} from '../utils/fm27AttributeRegistry';
import type { RoleAttributeSpec } from '../utils/roleAttributeFit';
import { getTopMetaWeights, META_SCORE_PROVENANCE } from '../utils/metaScoreEngine';

const TOP_OUTFIELD_META_FACT_LIST = (() => {
  const names = getTopMetaWeights(false, 5).map((entry) =>
    entry.label.replace(/\b\w/g, (ch) => ch.toUpperCase()),
  );
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
    : (names[0] ?? '');
})();

export { RETIRED_FM24_ROLES, RETIRED_FM24_DUTY_PATTERNS, RAW_CA_PA_LEAK_PATTERNS };

export const KNOWLEDGE_CATEGORIES = [
  'Match Engine & Patch Notes',
  'Dual-Phase Tactics (IP/OOP)',
  'Tactical Effectiveness',
  'Attributes & Engine Metrics',
  'Training & Fatigue',
  'Set Pieces',
  'Recruitment, SCR & Contracts',
  'Squad Dynamics & Mentoring',
] as const;

export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];

export const VERIFICATION_TIERS = [
  'developer-primary',
  'reproducible-test',
  'community-benchmark',
  'personal-heuristic',
] as const;

export type VerificationTier = (typeof VERIFICATION_TIERS)[number];

export type KnowledgeEntryStatus = 'active' | 'deprecated' | 'superseded';

export interface KnowledgeSource {
  label: string;
  url: string;
  retrievedAt: string;
}

export interface Fm27KnowledgeEntry {
  id: string;
  title: string;
  category: KnowledgeCategory;
  patchVerified: string;
  verificationTier: VerificationTier;
  sources: KnowledgeSource[];
  verifiedDate: string;
  introducedInBuild: string;
  lastVerifiedBuild: string;
  status: KnowledgeEntryStatus;
  deprecatedInBuild?: string;
  supersededById?: string;
  summary: string;
  keyFacts: string[];
  tags: string[];
}

export interface Fm27AccuracyCheckResult {
  passed: boolean;
  warnings: string[];
  citedVerifiedRoles: string[];
  matchedTopicCount: number;
}

interface RawRoleDef {
  positionGroup: string;
  positionGroups: string[];
  name: string;
  phase: 'In Possession' | 'Out of Possession';
  attributes: {
    primary: PlayerAttributeKey[];
    secondary: PlayerAttributeKey[];
  };
  patchVerified: string;
  verificationTier: VerificationTier;
  sources: KnowledgeSource[];
  lastVerifiedBuild: string;
}

export interface Fm27RoleCatalogEntry {
  id: string;
  positionGroup: string;
  positionGroups: string[];
  name: string;
  phase: 'IP' | 'OOP';
  rawPhase: 'In Possession' | 'Out of Possession';
  attributes: RoleAttributeSpec;
  primaryAttributes: string[];
  secondaryAttributes: string[];
  priorities: Record<string, string>;
  patchVerified: string;
  verificationTier: VerificationTier;
  sources: KnowledgeSource[];
  lastVerifiedBuild: string;
}

const RAW_ROLES: RawRoleDef[] = Array.isArray(fm27RolesRaw)
  ? (fm27RolesRaw as unknown as RawRoleDef[])
  : [];

/**
 * Pure FM27 Dual-Phase Role Catalog sourced strictly from src/data/fm27Roles.json.
 * Zero legacy Defend/Support/Attack duties and zero retired FM24 roles.
 */
export const FM27_ROLE_CATALOG: Fm27RoleCatalogEntry[] = RAW_ROLES.map((r, idx) => {
  const primaryKeys = r.attributes?.primary ?? [];
  const secondaryKeys = r.attributes?.secondary ?? [];
  const primaryAttributes = primaryKeys.map((key) => getCanonicalAttributeLabel(key));
  const secondaryAttributes = secondaryKeys.map((key) => getCanonicalAttributeLabel(key));
  const priorities: Record<string, string> = {};
  for (const key of primaryKeys) priorities[key] = 'primary';
  for (const key of secondaryKeys) priorities[key] = 'secondary';
  const phase: 'IP' | 'OOP' = r.phase === 'Out of Possession' ? 'OOP' : 'IP';
  return {
    id: `${phase.toLowerCase()}-${r.positionGroup.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${idx}`,
    positionGroup: r.positionGroup,
    positionGroups: r.positionGroups,
    name: r.name,
    phase,
    rawPhase: r.phase,
    attributes: { primary: primaryKeys, secondary: secondaryKeys },
    primaryAttributes,
    secondaryAttributes,
    priorities,
    patchVerified: r.patchVerified,
    verificationTier: r.verificationTier,
    sources: r.sources,
    lastVerifiedBuild: r.lastVerifiedBuild,
  };
});

const CANONICAL_ROLE_NAMES: string[] = Array.from(new Set(FM27_ROLE_CATALOG.map((r) => r.name)));

interface CanonicalRolePattern {
  roleName: string;
  cleanLength: number;
  regex: RegExp;
}

const CANONICAL_ROLE_PATTERNS: CanonicalRolePattern[] = CANONICAL_ROLE_NAMES.map((roleName) => {
  const clean = roleName.replace(/\s*\([^)]*\)\s*/g, '').trim();
  return {
    roleName,
    cleanLength: clean.length,
    regex: new RegExp(`\\b${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'),
  };
})
  .filter((entry) => entry.cleanLength >= 4)
  .sort((a, b) => b.cleanLength - a.cleanLength);

export const FM27_KNOWLEDGE_BASE: Fm27KnowledgeEntry[] = [
  {
    id: 'patch-27-2-1-hotfix',
    title: 'Patch 27.2.1 Hotfix & Native 27.2 Save Layout Verification',
    category: 'Match Engine & Patch Notes',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive — FM27 Update 27.2.1 Changelist (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1851729137133652',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.2.1',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Update 27.2.1 (rolling out 15 December 2026, save-compatible) fixes reloaded match highlights, an Instant Result match-outcome edge case, and a Start Screen legacy-save soft lock, and is verified on build 27.2.1+2536568 with fmsave 0.20.0.',
    keyFacts: [
      'Resolved an error causing some previous matches to display incorrect details and highlights when reloaded (applies to existing saves).',
      'Resolved rare instances of a match outcome being altered when selecting Instant Result at specific moments during a match.',
      'Resolved instances of a soft lock on the Start Screen when selecting the option to load saved games from previous versions.',
      'Verified on FM27 build 27.2.1+2536568 (and 27.2.0+2531741) with fmsave 0.20.0 on the native 27.2 save layout (184-byte StadiumTable rows, 27.2 weekly training records, compact competition ID pairs, and 63-marker Tactics schema 27).',
    ],
    tags: [
      'patch',
      '27.2.1',
      '27.2',
      'hotfix',
      'instant result',
      'highlights',
      'save compatibility',
      'fmsave',
      '0.20.0',
      'match engine',
    ],
  },
  {
    id: 'patch-27-2-0-match-engine',
    title: 'Patch 27.2.0 Match Engine Attacking, Defending & Referee Changes',
    category: 'Match Engine & Patch Notes',
    patchVerified: 'FM27 27.2.0 (verified on 27.2.1)',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive — FM27 Update 27.2.0 Changelist (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1851095567587143',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'Sports Interactive — FM27 27.2.0 Update Out Now (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1851729137110145',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'Sports Interactive Forums — FM27 Update 27.2.0 Official Patch Notes',
        url: 'https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.2.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Update 27.2.0 refined attacking decision-making, wide movement, defensive jockeying, goalkeeper box passing, defensive line positioning, and referee offside/set-piece logic (carried forward into 27.2.1).',
    keyFacts: [
      'Attacking: improved attackers’ decision-making in front of goal, wide player movement toward the far post and runs in behind, tweaked first-time pass frequency, reduced uninstructed long shots, kept defensive midfielders from venturing as far forward during attacks, and stopped slight deflections from being given as own goals.',
      'Defending: improved defensive jockeying and out-of-possession positioning from goal kicks; goalkeepers make fewer risky passes in their own penalty box; full-backs no longer sit noticeably deeper during counter-attacks; centre-backs no longer step out wide too early.',
      'General & Set Pieces: improved AI manager set-piece logic, fixed rare occasions of free-kick instructions not being followed, unlocked some player instructions for the Inside Wing-Back role, fixed referees ignoring offside after advantage or delaying clear offside calls, and fixed Instant Result making no substitutions when no match plan is set.',
      'Also fixed injured goalkeepers failing to be substituted off, shortened penalty shootout highlights, and improved U21 AI team selection so U18 players are not overwhelmingly picked.',
    ],
    tags: [
      'patch',
      '27.2.0',
      '27.2.1',
      '27.2',
      'match engine',
      'attacking',
      'defending',
      'jockeying',
      'long shots',
      'goal kicks',
      'offside',
      'set pieces',
      'inside wing-back',
      'instant result',
    ],
  },
  {
    id: 'patch-27-2-0-tactical-effectiveness-gameplay',
    title: 'Patch 27.2.0 Tactical Effectiveness, Training & Recruitment Updates',
    category: 'Tactical Effectiveness',
    patchVerified: 'FM27 27.2.0 (verified on 27.2.1)',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive — FM27 Update 27.2.0 Changelist (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1851095567587143',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'Sports Interactive Forums — FM27 Update 27.2.0 Official Patch Notes',
        url: 'https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.2.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Update 27.2.0 rebalanced Tactical Effectiveness across Match Exposure, season breaks, and lower-league clubs, integrated it across scouting and advice workflows, and upgraded delegated training and transfer/wage governance.',
    keyFacts: [
      'Rebalanced Tactical Effectiveness around Match Exposure, season breaks, and lower-league clubs; added descriptor strings, Trending Arrows with timeframe comparisons on full-screen reports, and Projected Tactical Effectiveness impact in Training Scheduling and Pre-Season messages.',
      'Integrated Tactical Effectiveness into the Advice system, Recruitment Focus, Press Conferences, Scout Report Pros/Cons, Transfer Speculation news, Reduced Playing Time, and Loan interactions.',
      'Delegated team training now prioritises Tactical Understanding sessions on lowest-scoring areas, recent changes appear in Training Review messages, and custom training schedules created at semi-pro clubs can now be applied to the training calendar.',
      'Tweaked AI transfer behaviour, youth players’ wage demands, and player contract promise demands; fixed Potential Wage Budget Impact for outgoing transfers, prevented selecting out-of-budget scouting ranges, and added key-attribute highlighting in Player Comparison and Player Search.',
    ],
    tags: [
      'patch',
      '27.2.0',
      '27.2.1',
      '27.2',
      'tactical effectiveness',
      'tactical understanding',
      'training',
      'delegated training',
      'recruitment',
      'scouting',
      'semi-pro',
      'transfers',
      'wages',
      'promises',
    ],
  },
  {
    id: 'dual-phase-ip-oop',
    title: 'Dual-Phase Tactics: In-Possession (IP) vs Out-of-Possession (OOP)',
    category: 'Dual-Phase Tactics (IP/OOP)',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive — FM27 Tactical Tweaks and Match Engine Upgrades',
        url: 'https://www.footballmanager.com/fm27/features/fm27-tactical-tweaks-and-match-engine-upgrades',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.0.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'FM27 replaces legacy FM24 role duties (Defend/Support/Attack) with separate In-Possession (IP) and Out-of-Possession (OOP) roles for every position slot.',
    keyFacts: [
      'Every outfield slot requires an authentic IP role and an authentic OOP role from the 79-role FM27 dual-phase catalog.',
      'Retired FM24 roles (Mezzala, Enganche, Trequartista, Carrilero, Raumdeuter, Segundo Volante) and legacy Defend/Support/Attack duties do not exist in FM27.',
      'Out-of-Possession roles (such as Tracking Winger OOP) govern defensive block shape and pressing triggers independently of In-Possession ball progression.',
      'Central Outlet Centre Forward and Splitting Outlet Centre Forward stay high as counter-attacking references while Tracking Centre Forward triggers high-line harassment out of possession.',
    ],
    tags: [
      'ip',
      'oop',
      'roles',
      'tactics',
      'pressing',
      'tracking winger',
      'outlet',
      'duties',
      'dual phase',
      '4-3-3',
      '4-2-3-1',
    ],
  },
  {
    id: 'dual-phase-flank-protection-heuristic',
    title: 'Tracking Winger OOP Flank-Protection Playbook Rule',
    category: 'Dual-Phase Tactics (IP/OOP)',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'personal-heuristic',
    sources: [
      {
        label: 'FM27 Command Hub — Personal Playbook Reference Rules',
        url: 'https://github.com/bd94fd/fm27-command-hub/blob/main/src/data/matchAndTacticsData.ts',
        retrievedAt: '2026-12-14',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.1.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Personal tactical preference favoring Tracking Winger (TW) OOP on both flanks over Wide Outlet Winger OOP to prevent 2v1 full-back overlaps.',
    keyFacts: [
      'Tracking Winger (TW) OOP on both flanks protects full-backs against overlapping wing-backs in defensive transition.',
      'Avoid pairing Wide Outlet Winger OOP on both flanks simultaneously when defending narrow leads away from home.',
    ],
    tags: ['tracking winger', 'wide outlet winger', 'flank', 'oop', 'playbook', 'overlaps'],
  },
  {
    id: 'tactical-effectiveness',
    title: 'Tactical Effectiveness System (FM27 Core Loop)',
    category: 'Tactical Effectiveness',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive Forums — FM27 Update 27.1.0 Changelist',
        url: 'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'Sports Interactive — FM27 Update 27.1.0 Out Now (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849458702693861',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.0.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Tactical Effectiveness links your IP/OOP setup, player positional familiarity, match-prep training, scout reports, and opposition analysis into one execution multiplier.',
    keyFacts: [
      'Playing players in natural IP and OOP positions is the fastest way to maximize Tactical Effectiveness.',
      'Avoid stacking excessive team instructions early; build familiarity incrementally across the two highest-impact pillars: Chance Creation and Pressing Intensity.',
      'Patch 27.1.0 rebalanced Tactical Effectiveness and Match Exposure progression, improved semi-pro Training Contribution, and added a Tactical Effectiveness column to Player Discovery and Scout screens.',
      'Employing strong Performance Analysts for Next Match Info lets you tailor specific Tactical Tweaks; against unfamiliar opponents, keep instructions simple and adapt live.',
    ],
    tags: [
      'tactical effectiveness',
      'familiarity',
      'chance creation',
      'pressing intensity',
      'scouting',
      'analyst',
      'semi-pro',
    ],
  },
  {
    id: 'patch-27-1-1-save-and-training',
    title: 'Patch 27.1.1 Save Schema, Training Intensity & Facility Grades',
    category: 'Match Engine & Patch Notes',
    patchVerified: 'FM27 27.1.1 (verified on 27.2.1)',
    verificationTier: 'reproducible-test',
    sources: [
      {
        label: 'fmsave 0.20.0 Release & FM27 27.1.1 Schema Verification',
        url: 'https://pypi.org/project/fmsave/0.20.0/',
        retrievedAt: '2026-12-18',
      },
    ],
    verifiedDate: '2026-12-18',
    introducedInBuild: '27.1.1',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'FM27 27.1.1 (verified with fmsave 0.20.0 on build 27.1.1+2511875) preserves the 27.1 tactical layout while exposing weaker-foot training, staff scouting knowledge, captaincy, and board competition objectives, plus individual training intensity and plain-integer 1–20 facility grades on verified 27.1.1 and 27.2.0 builds (disabled on 27.2.1 in fmsave 0.20.0).',
    keyFacts: [
      'Weaker-foot training (`weakerFootTraining`) decodes on FM27 saves with fmsave 0.18.0+, while individual training intensity (`individualTrainingIntensity`) decodes on verified 27.1.1 and 27.2.0 builds only and is disabled on 27.2.1 in fmsave 0.20.0.',
      'Staff scouting knowledge (`staff[].scoutingKnowledge`), club captaincy (`isCaptain` / `isViceCaptain`), and board competition objectives (`boardObjectives`) decode cleanly on 27.1.1 (with `boardObjectives` also supported on 27.2.0 and 27.2.1).',
      'Plain-integer 1–20 club facility grades (`facilities.training` and `facilities.youth`) decode on verified 27.1.1 and 27.2.0 builds only and are disabled on 27.2.1 in fmsave 0.20.0 (academy coaching and youth recruitment remain decoded across 27.1.1, 27.2.0, and 27.2.1).',
      'Match engine dual-phase IP/OOP roles and set-piece markers remain compatible with the 27.1 layout baseline.',
    ],
    tags: [
      'patch',
      '27.1.1',
      'fmsave',
      '0.20.0',
      'training intensity',
      'weaker foot',
      'scouting knowledge',
      'captaincy',
      'board objectives',
      'facilities',
      'match engine',
    ],
  },
  {
    id: 'patch-27-1-0-attacking',
    title: 'Patch 27.1.0 Attacking Match Engine Changes',
    category: 'Match Engine & Patch Notes',
    patchVerified: 'FM27 27.1.0 (verified on 27.2.1)',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive Forums — FM27 Update 27.1.0 Changelist',
        url: 'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'Sports Interactive — FM27 Update 27.1.0 Out Now (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849458702693861',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.1.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Update 27.1.0 refined attacking transitions, offside timing, short/long passing accuracy, and AMC wide movement (carried forward into 27.2.1).',
    keyFacts: [
      'Improved passing and dribbling decision-making during counter-attack transitions.',
      'Reduced frequency of attackers drifting offside, resulting in fewer disallowed goals and cleaner through-ball timing.',
      'Improved AMC movement to drift wider in possession to create half-space overloads.',
      'Improved short-pass accuracy under minimal pressure and pass reception logic; fixed rare GK punching during attacking set pieces.',
    ],
    tags: [
      'patch',
      '27.1.0',
      '27.1.1',
      'attacking',
      'counter',
      'offside',
      'amc',
      'passing',
      'shooting',
      'match engine',
    ],
  },
  {
    id: 'patch-27-1-0-defending',
    title: 'Patch 27.1.0 Defending, Pressing & Goalkeeper Changes',
    category: 'Match Engine & Patch Notes',
    patchVerified: 'FM27 27.1.0 (verified on 27.2.1)',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive Forums — FM27 Update 27.1.0 Changelist',
        url: 'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'Sports Interactive — FM27 Update 27.1.0 Out Now (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849458702693861',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.1.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Update 27.1.0 strengthened wide OOP pressing, secondary marker cover, Holding Full-Back aggression, and last-man corner discipline (carried forward into 27.2.1).',
    keyFacts: [
      'Improved OOP pressing in wide areas and increased pressing aggression of the Holding Full-Back role.',
      'Reworked secondary markers covering positions and pressure when defending.',
      'Last-man defender no longer steps up recklessly, especially when your team takes attacking corners.',
      'Improved 50/50 duel reactions, reduced pushes/yellow cards, and improved GK reactions on back passes (fewer own goals).',
    ],
    tags: [
      'patch',
      '27.1.0',
      '27.1.1',
      'defending',
      'pressing',
      'oop',
      'holding full-back',
      'goalkeeper',
      'corners',
      'markers',
    ],
  },
  {
    id: 'engine-attribute-weights',
    title: 'Match Engine Attribute Weights & Physical Dominance',
    category: 'Attributes & Engine Metrics',
    patchVerified: META_SCORE_PROVENANCE.metaWeights.patchStatus,
    verificationTier: 'community-benchmark',
    sources: [
      {
        label: 'mavarobli/FMSuperScout — FM-Arena Adapted Attribute Meta Weights',
        url: 'https://github.com/mavarobli/FMSuperScout',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'FM27 Command Hub — Meta Score Weights & Provenance Definition',
        url: 'https://github.com/bd94fd/fm27-command-hub/blob/main/src/utils/metaScoreMetadata.ts',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.0.0',
    lastVerifiedBuild: '27.0.0',
    status: 'active',
    summary:
      'FM-Arena attribute weights serve as an unverified FM27 reference baseline highlighting physical attributes, condition, and sharpness over raw star labels or minor slider tweaks.',
    keyFacts: [
      `Top outfield Meta Score weights (${META_SCORE_PROVENANCE.metaWeights.tierLabel}, ${META_SCORE_PROVENANCE.metaWeights.source}): ${TOP_OUTFIELD_META_FACT_LIST}.`,
      `Projected potential (Pot) uplift is a ${META_SCORE_PROVENANCE.projectedPotential.tierLabel} (${META_SCORE_PROVENANCE.projectedPotential.verificationTier}) based on remaining star headroom and age taper, not an official FM27 formula.`,
      'Match Condition and Match Sharpness exert massive influence over duel win rates and late-game error rates.',
      'Always evaluate players via relative Star Ratings plus custom FM27 Engine Metrics (Speed Index, Aerial Index, Role Fit Score, Stamina Load Risk) rather than hidden internal numbers.',
      'High Pace + Acceleration on wide forwards and full-backs creates disproportionate xG and recovery-tackle value across all tiers.',
    ],
    tags: [
      'attributes',
      'pace',
      'acceleration',
      'jumping reach',
      'dribbling',
      'balance',
      'stamina',
      'condition',
      'sharpness',
      'engine',
      'meta',
      'ratings',
    ],
  },
  {
    id: 'training-fatigue-subs',
    title: 'Fixture Congestion Load, Recovery & Concussion Protocol',
    category: 'Training & Fatigue',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'reproducible-test',
    sources: [
      {
        label: 'Sports Interactive — FM27 Training and Tactical Effectiveness',
        url: 'https://www.footballmanager.com/fm27/features/fm27-training-and-tactical-effectiveness',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.0.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Managing match load across congested 4-day turnarounds protects condition, reduces injury risk, and enforces mandatory recovery protocols.',
    keyFacts: [
      FM27_GUIDANCE_REGISTRY.congestionLoadAndConcussion.summary,
      'Schedule Recovery and Match Review sessions after congested fixtures while using Build Up, Chance Creation, and Pressing Intensity sessions to build Tactical Effectiveness.',
      'Use individual training intensity adjustments on 27.1.1+ saves to ease workload during double-gameweek stretches.',
    ],
    tags: [
      'training',
      'fatigue',
      'stamina',
      'substitutions',
      'double gw',
      'rotation',
      'concussion',
      'injury',
      'recovery',
      'congestion',
    ],
  },
  {
    id: 'training-sub-windows-heuristic',
    title: 'Double-GW Minute Cap & 2H Substitution Window Playbook',
    category: 'Training & Fatigue',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'personal-heuristic',
    sources: [
      {
        label: 'FM27 Command Hub — Personal Playbook Reference Rules',
        url: 'https://github.com/bd94fd/fm27-command-hub/blob/main/src/data/matchAndTacticsData.ts',
        retrievedAt: '2026-12-14',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.1.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Personal match-management heuristics for capping double-gameweek minutes and batching second-half substitutions.',
    keyFacts: [
      FM27_GUIDANCE_REGISTRY.doubleGameweekRotation.summary,
      'Batch all 5 substitutions into 2 second-half windows (60m–65m and 75m+) so you never exhaust all 3 stoppages early.',
      'Never substitute both starting Centre-Backs simultaneously when protecting a lead, and keep a 3-man midfield structure late instead of dropping the DM.',
    ],
    tags: ['substitutions', 'sub windows', 'double gw', 'playbook', 'centre-backs', 'rotation'],
  },
  {
    id: 'set-pieces-fm27',
    title: 'Attacking & Defending Set Pieces in FM27',
    category: 'Set Pieces',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'reproducible-test',
    sources: [
      {
        label: 'Sports Interactive Forums — FM27 Update 27.1.0 Set Piece & Corner Changes',
        url: 'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'Sports Interactive — FM27 Update 27.1.0 Out Now (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849458702693861',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.0.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Inswinging deliveries paired with high Jumping Reach + Heading targets remain one of the highest-ROI xG sources in FM27.',
    keyFacts: [
      'Assign Left-footed takers to Right corners (inswingers) and Right-footed takers to Left corners (inswingers) using highest Corners + Crossing + Technique.',
      'Target Near Post and Central 6-yard zones with your highest Aerial Index (Jumping Reach + Heading + Strength) Centre-Backs and Strikers.',
      'Patch 27.1.0 prevents the last-man defender from stepping up recklessly on attacking corners, reducing counter-attack concessions.',
      'Defensively, place your 2–3 best aerial defenders zonally across the 6-yard box and mark key opposition aerial threats tightly.',
    ],
    tags: [
      'set pieces',
      'corners',
      'free kicks',
      'aerial',
      'jumping reach',
      'heading',
      'inswinging',
      'near post',
    ],
  },
  {
    id: 'recruitment-scr-contracts',
    title: 'Recruitment, Squad Cost Ratio (SCR) & Contract Governance',
    category: 'Recruitment, SCR & Contracts',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive Forums — FM27 Recruitment, SCR & Scouting Updates',
        url: 'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
        retrievedAt: '2026-12-16',
      },
      {
        label: 'Sports Interactive — FM27 Update 27.1.0 Out Now (Steam News)',
        url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849458702693861',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.0.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'FM27 enforces tighter 2026/27 Squad Cost Ratio (SCR) wage/amortization ceilings alongside Tactical Effectiveness scouting columns.',
    keyFacts: [
      'Keep weekly wage payroll cleanly inside board wage budget and monitor expiring contracts 9–12 months ahead.',
      'Use the Patch 27.1.0+ Tactical Effectiveness column on Player Discovery and Scout screens to prioritize signings who fit your exact IP/OOP roles immediately.',
      'Avoid bloated release clauses or excessive unused-sub bonuses; align Squad Status promises with realistic minutes to protect dressing-room morale.',
      'Track transfer targets through structured stages (Scouted → Shortlisted → Agent Enquiry → Bid Submitted → Contract Talks → Agreed).',
    ],
    tags: [
      'recruitment',
      'transfers',
      'scr',
      'finances',
      'wages',
      'contracts',
      'shortlist',
      'scouting',
      'budget',
    ],
  },
  {
    id: 'mentoring-dynamics',
    title: 'Squad Dynamics, Hidden Personality & Mentoring Mechanics',
    category: 'Squad Dynamics & Mentoring',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'developer-primary',
    sources: [
      {
        label: 'Sports Interactive — FM27 Deeper, More Immersive World',
        url: 'https://www.footballmanager.com/fm27/features/deeper-more-immersive-world',
        retrievedAt: '2026-12-16',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.0.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Mentoring groups transfer Professionalism, Determination, and Pressure handling according to squad hierarchy influence, while playing-time promises drive morale.',
    keyFacts: [
      'Higher-influence senior players exert the strongest personality transfer effect within a mentoring group—both positive and negative traits can transfer.',
      'Consistent dressing-room cohesion and realistic playing-time promises reduce morale drops after away defeats.',
      'Align mentoring groups with players who train in the same squad unit so personality and player traits develop steadily.',
    ],
    tags: [
      'mentoring',
      'personality',
      'determination',
      'professionalism',
      'dynamics',
      'youth',
      'development',
      'morale',
    ],
  },
  {
    id: 'mentoring-group-rules-heuristic',
    title: '3-Player Mentoring Group Construction Playbook',
    category: 'Squad Dynamics & Mentoring',
    patchVerified: 'FM27 27.2.1',
    verificationTier: 'personal-heuristic',
    sources: [
      {
        label: 'FM27 Command Hub — Personal Playbook Reference Rules',
        url: 'https://github.com/bd94fd/fm27-command-hub/blob/main/src/data/matchAndTacticsData.ts',
        retrievedAt: '2026-12-14',
      },
    ],
    verifiedDate: '2026-12-16',
    introducedInBuild: '27.1.0',
    lastVerifiedBuild: '27.2.1',
    status: 'active',
    summary:
      'Personal mentoring group template anchoring 3-player pods around one Model Citizen, Professional, or Driven senior leader.',
    keyFacts: [
      'Build 3-player mentoring groups anchored by a High-Influence senior player with Model Citizen, Professional, or Driven personality.',
      'Never include Low-Determination or Unambitious senior leaders in a youth mentoring group.',
    ],
    tags: ['mentoring', '3-player', 'model citizen', 'playbook', 'youth'],
  },
];

/**
 * Searches the FM27 Knowledge Base for entries most relevant to a user question or topic.
 * Empty queries return the default catalog browse slice; unmatched non-empty queries return [].
 */
export function searchFm27KnowledgeBase(query: string, limit = 4): Fm27KnowledgeEntry[] {
  const q = (query || '').trim().toLowerCase();
  if (!q) {
    return FM27_KNOWLEDGE_BASE.slice(0, limit);
  }

  const tokens = q.split(/[^a-z0-9.]+/).filter((t) => t.length >= 2);

  const scored = FM27_KNOWLEDGE_BASE.map((entry) => {
    let score = 0;
    const titleLower = entry.title.toLowerCase();
    const summaryLower = entry.summary.toLowerCase();
    const catLower = entry.category.toLowerCase();
    const factsJoined = entry.keyFacts.join(' ').toLowerCase();

    if (titleLower.includes(q)) score += 12;
    if (catLower.includes(q)) score += 8;

    for (const tag of entry.tags) {
      if (q.includes(tag) || tag.includes(q)) score += 6;
      for (const tok of tokens) {
        if (tag.includes(tok)) score += 3;
      }
    }

    for (const tok of tokens) {
      if (titleLower.includes(tok)) score += 4;
      if (summaryLower.includes(tok)) score += 2;
      if (factsJoined.includes(tok)) score += 1;
    }

    if (score > 0 && entry.verificationTier === 'personal-heuristic') {
      score *= 0.85;
    }

    return { entry, score };
  });

  return scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.entry);
}

/**
 * Formats retrieved FM27 Knowledge Base entries into a compact prompt grounding block
 * so the AI Analyst cross-checks every response against verified FM27 27.2.1 facts.
 * Returns "" when no entries match the query.
 */
export function buildFm27KnowledgeGroundingBlock(query: string, limit = 3): string {
  const entries = searchFm27KnowledgeBase(query, limit);
  if (entries.length === 0) return '';
  const lines = entries.map(
    (e) =>
      `[${e.category} · ${e.verificationTier} · verified ${e.lastVerifiedBuild}] ${e.title}:\n${e.keyFacts
        .map((f) => `  - ${f}`)
        .join('\n')}`,
  );
  return `=== VERIFIED FM27 KNOWLEDGE BASE (FACT-CHECK GROUNDING) ===\n${lines.join('\n\n')}`;
}

/**
 * Fact-checks an AI response (or tactical note) against FM27 Dual-Phase rules:
 * 1. Flags retired FM24 roles (Mezzala, Enganche, Trequartista, etc.)
 * 2. Flags legacy FM24 duties (Defend/Support/Attack)
 * 3. Flags any accidental raw CA/PA number leaks
 * 4. Lists verified canonical FM27 roles cited in the response
 */
export function verifyFm27Accuracy(text: string): Fm27AccuracyCheckResult {
  const safeText = text || '';
  const { passed, warnings } = checkFm27ResponseWarnings(safeText);

  let workingText = safeText;
  const matchedRoles: Array<{ roleName: string; firstIndex: number }> = [];

  for (const pattern of CANONICAL_ROLE_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const firstMatch = pattern.regex.exec(workingText);
    if (!firstMatch) continue;
    matchedRoles.push({ roleName: pattern.roleName, firstIndex: firstMatch.index });
    pattern.regex.lastIndex = 0;
    workingText = workingText.replace(pattern.regex, (matched) => ' '.repeat(matched.length));
  }

  const citedVerifiedRoles = matchedRoles
    .sort((a, b) => a.firstIndex - b.firstIndex)
    .slice(0, 8)
    .map((entry) => entry.roleName);

  const trimmed = safeText.trim();
  const matchedTopicCount = trimmed ? searchFm27KnowledgeBase(trimmed, 5).length : 0;

  return {
    passed,
    warnings,
    citedVerifiedRoles,
    matchedTopicCount,
  };
}
