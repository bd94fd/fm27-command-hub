import type { PatchCompatibilitySection, PatchCompatibilitySummary } from '../types/fmSave';

export type SaveCompatibilityLevel =
  'verified' | 'supported' | 'partial' | 'untested' | 'unsupported' | 'unknown';

export interface DegradedSaveSection {
  id: string;
  label: string;
  status: 'fallback' | 'unavailable';
  summary: string;
}

export interface SaveCompatibilityMatrixRow {
  id: string;
  label: string;
  buildPrefixes: string[];
  layoutBase: string | null;
  level: Exclude<SaveCompatibilityLevel, 'unknown' | 'unsupported' | 'partial'>;
  fieldsChanged: string[];
  note: string;
}

export interface SaveCompatibilityBuildGate {
  readonly id: string;
  readonly field: string;
  readonly label: string;
  readonly verifiedBuilds: readonly string[];
  readonly disabledBuilds: readonly string[];
  readonly note: string;
}

/**
 * Active upstream fmsave 0.25.0 FM27 build gates not unlocked by runtime patching.
 * fmsave 0.25.0 ships five FM27 layouts (27.0.0 through 27.2.1) with zero 27.3 layouts.
 */
export const FM27_FMSAVE_BUILD_GATES: readonly SaveCompatibilityBuildGate[] = [
  {
    id: 'individualTrainingIntensity',
    field: 'players[].individualTrainingIntensity',
    label: 'Player individualTrainingIntensity',
    verifiedBuilds: ['27.1.1', '27.2.0'],
    disabledBuilds: ['27.2.1'],
    note: 'Decodes on verified 27.1.1 and 27.2.0 builds only; disabled on 27.2.1 in fmsave 0.25.0.',
  },
  {
    id: 'facilityGrades',
    field: 'facilities.training / facilities.youth',
    label: 'Plain-integer 1..20 facility grades',
    verifiedBuilds: ['27.1.1', '27.2.0'],
    disabledBuilds: ['27.2.1'],
    note: 'Decodes on verified 27.1.1 and 27.2.0 builds only; disabled on 27.2.1 in fmsave 0.25.0.',
  },
  {
    id: 'loanWageShares',
    field: 'activeTransferOffers[].playingWagePercent / unusedWagePercent',
    label: 'Loan offer wage share percentages (playingWagePercent / unusedWagePercent)',
    verifiedBuilds: ['27.1.1', '27.2.0'],
    disabledBuilds: ['27.2.1'],
    note: 'Decodes on verified 27.1.1 and 27.2.0 builds (schema 36 only); disabled on 27.2.1 in fmsave 0.25.0.',
  },
  {
    id: 'promisePositionRoleLabels',
    field: 'governance.clubPromises[].position / role',
    label: 'Promise preferred-position and role labels',
    verifiedBuilds: ['27.1.1'],
    disabledBuilds: ['27.2.0', '27.2.1'],
    note: 'Decodes on verified 27.1.1 only; returns empty on 27.2.0 and 27.2.1 in fmsave 0.25.0.',
  },
  {
    id: 'boardRejectionNews',
    field: 'governance.boardRequests[].rejectionReason',
    label: 'Board rejection news',
    verifiedBuilds: ['27.1.1'],
    disabledBuilds: ['27.2.0', '27.2.1'],
    note: 'Decodes on verified 27.1.1 only; returns empty on 27.2.0 and 27.2.1 in fmsave 0.25.0.',
  },
];

/**
 * Known FM27 patches and the save-format fields they changed. 27.2.1 is the latest
 * verified baseline (fmsave 0.25.0), with 27.2.0 and 27.2.1 verified on the native
 * 27.2 layout; 27.1.1 and 27.1.0 remain verified on the 27.1 layout; 27.0 is accepted
 * on its own layout; later 27.2.2+ and unseen 27.x builds inherit the closest layout
 * and must be treated as untested until their sections decode cleanly.
 */
export const FM27_SAVE_COMPATIBILITY_MATRIX: SaveCompatibilityMatrixRow[] = [
  {
    id: '27.1.1',
    label: 'FM27 27.1.1',
    buildPrefixes: ['27.1.1'],
    layoutBase: '27.1',
    level: 'verified',
    fieldsChanged: [
      'Player individualTrainingIntensity (verified 27.1.1 and 27.2.0 builds only; disabled on 27.2.1 in fmsave 0.25.0)',
      'Player weakerFootTraining (fmsave 0.18.0+)',
      'Staff scoutingKnowledge (fmsave 0.18.0+)',
      'Club captaincy (captain / vice-captain)',
      'Club boardObjectives (competition_objectives)',
      'Plain-integer 1..20 facility grades (verified 27.1.1 and 27.2.0 builds only; disabled on 27.2.1 in fmsave 0.25.0)',
      'Loan offer wage share percentages playingWagePercent / unusedWagePercent (verified 27.1.1 and 27.2.0 builds, schema 36 only; disabled on 27.2.1 in fmsave 0.25.0)',
      'Promise preferred-position and role labels (verified 27.1.1 only; empty on 27.2.0 and 27.2.1 in fmsave 0.25.0)',
      'Board rejection news (verified 27.1.1 only; empty on 27.2.0 and 27.2.1 in fmsave 0.25.0)',
    ],
    note: 'Verified on fmsave 0.25.0. Individual training intensity, plain-integer 1..20 facility grades, and loan offer wage share percentages (schema 36 only) decode on verified 27.1.1 and 27.2.0 builds (disabled on 27.2.1); promise preferred-position/role labels and board rejection news decode on 27.1.1 only (empty on 27.2.0 and 27.2.1).',
  },
  {
    id: '27.1',
    label: 'FM27 27.1.x',
    buildPrefixes: ['27.1.0'],
    layoutBase: '27.1',
    level: 'verified',
    fieldsChanged: [
      'Staff Preferred Jobs (job_ratings)',
      'Staff secondary job',
      'Sponsorship dates_reordered warning',
      'ClubTable 5-byte finance tail',
      'Tactics set-piece markers',
    ],
    note: 'Verified baseline. These fields are expected to decode cleanly.',
  },
  {
    id: '27.0',
    label: 'FM27 27.0.x',
    buildPrefixes: ['27.0'],
    layoutBase: '27.0',
    level: 'supported',
    fieldsChanged: [
      'ClubTable 0-byte finance tail',
      'No Preferred Jobs on staff records',
      'Older tactics set-piece layout',
    ],
    note: 'Supported on the 27.0 layout. Newer 27.1 fields may be absent.',
  },
  {
    id: '27.2',
    label: 'FM27 27.2.0 / 27.2.1',
    buildPrefixes: ['27.2.0', '27.2.1'],
    layoutBase: '27.2',
    level: 'verified',
    fieldsChanged: [
      'StadiumTable 184-byte rows (27.2 layout)',
      'Training weekly record layout (27.2)',
      'Competition ID pairs compact tail (27.2)',
      'Tactics schema 27 with 63-marker patch',
      'Club captaincy 27.2 schema (24, 27)',
      'Governance build-gate unlocks (27.2)',
      'Verified 27.2.1 PlayerSeasonStats.{average_rating,clearances,penalties_faced,penalties_saved} (including goalkeeper clearances, with goalkeeper tackle counts returning missing values on 27.2.1)',
      '27.2.0/27.2.1 training weeks and mentoring groups after optional calendar record extensions',
      'Raw FM27 player fatigue (fmsave 0.23.0+)',
      'SaveInfo.career_id (fmsave 0.24.0+)',
      'ContractOfferStatus and ContractChainEntry.offer_status for future FM27 contracts (fmsave 0.25.0, #207 / PR #211)',
      'Counted contract terms for agent_contract_discussions and pending_contract_renewals (27.2)',
      'Loan offer wage share percentages playingWagePercent / unusedWagePercent (27.2.0 schema 36 only; disabled on 27.2.1 in fmsave 0.25.0)',
      'Promise preferred-position/role labels and board rejection news remain 27.1.1-only (empty on 27.2.0 and 27.2.1 in fmsave 0.25.0)',
      'Future contract.chain entries are filtered to ACCEPTED or absent offer_status (R815, excluding OPEN, NOT_ACCEPTED, and UNKNOWN offers), but per fmsave 0.25.0 (#207 / PR #211) ACCEPTED offers can still await club confirmation so a future start date alone does not prove a confirmed transfer',
    ],
    note: 'Verified on fmsave 0.25.0 using the native 27.2 layout. Individual training intensity, plain-integer 1..20 facility grades, and loan offer wage share percentages (schema 36 only) decode on 27.2.0 but are disabled on 27.2.1; promise preferred-position/role labels and board rejection news decode on 27.1.1 only (empty on 27.2.0 and 27.2.1). In fmsave 0.25.0 (#207 / PR #211), the adapter filters future contract.chain entries to ACCEPTED or absent offer_status (R815, excluding OPEN, NOT_ACCEPTED, and UNKNOWN offers), though ACCEPTED offers can still await club confirmation and do not prove a confirmed transfer. Later 27.2.2+ builds inherit 27.2 and are treated as untested.',
  },
];

export type Fm27BuildSemver = readonly [number, number, number];

/**
 * Parses an FM27 build string (e.g. "27.1.1+2511875", "27.1.0", "27.2") into a
 * [major, minor, patch] tuple. Returns null when the string does not start with
 * a valid numeric version.
 */
export function parseFm27BuildSemver(build: string | null | undefined): Fm27BuildSemver | null {
  if (!build) return null;
  const match = build.trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = match[3] ? Number.parseInt(match[3], 10) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }
  return [major, minor, patch];
}

/**
 * Compares two FM27 build strings by [major, minor, patch].
 * Returns -1 when a < b, 0 when equal, 1 when a > b, or null if either build cannot be parsed.
 */
export function compareFm27Builds(
  a: string | null | undefined,
  b: string | null | undefined,
): -1 | 0 | 1 | null {
  const left = parseFm27BuildSemver(a);
  const right = parseFm27BuildSemver(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i += 1) {
    if (left[i] < right[i]) return -1;
    if (left[i] > right[i]) return 1;
  }
  return 0;
}

export interface VerifiedBaselineSummary {
  patch: string;
  fmsaveVersion: string;
}

const FMSAVE_NOTE_VERSION_RE = /\bfmsave\s+(\d+\.\d+\.\d+)\b/i;

/**
 * Derives the latest verified FM27 patch and fmsave decoder baseline directly
 * from a compatibility matrix (picking the highest semver verified build).
 */
export function deriveVerifiedBaselinesFromMatrix(
  matrix: readonly SaveCompatibilityMatrixRow[],
): VerifiedBaselineSummary {
  let latestPatch: string | null = null;
  let latestPatchNote: string | null = null;
  let fallbackFmsave: string | null = null;

  for (const row of matrix) {
    if (row.level !== 'verified') continue;
    const noteMatch = row.note.match(FMSAVE_NOTE_VERSION_RE);
    if (noteMatch && !fallbackFmsave) {
      fallbackFmsave = noteMatch[1];
    }
    const candidates = row.buildPrefixes.length > 0 ? row.buildPrefixes : [row.id];
    for (const candidate of candidates) {
      if (!parseFm27BuildSemver(candidate)) continue;
      if (!latestPatch || compareFm27Builds(candidate, latestPatch) === 1) {
        latestPatch = candidate;
        latestPatchNote = row.note;
      }
    }
  }

  const winningNoteFmsave = latestPatchNote?.match(FMSAVE_NOTE_VERSION_RE)?.[1] ?? null;
  return {
    patch: latestPatch ?? '27.2.1',
    fmsaveVersion: winningNoteFmsave ?? fallbackFmsave ?? '0.25.0',
  };
}

const DERIVED_VERIFIED_BASELINES = deriveVerifiedBaselinesFromMatrix(
  FM27_SAVE_COMPATIBILITY_MATRIX,
);

/** Canonical latest verified FM27 patch derived directly from FM27_SAVE_COMPATIBILITY_MATRIX. */
export const VERIFIED_FM27_PATCH_BASELINE: string = DERIVED_VERIFIED_BASELINES.patch;

/** Human-readable verified FM27 patch label derived from VERIFIED_FM27_PATCH_BASELINE. */
export const VERIFIED_FM27_PATCH_BASELINE_LABEL: string = `Patch ${VERIFIED_FM27_PATCH_BASELINE}`;

/** Canonical verified fmsave decoder version derived directly from FM27_SAVE_COMPATIBILITY_MATRIX. */
export const VERIFIED_FMSAVE_BASELINE: string = DERIVED_VERIFIED_BASELINES.fmsaveVersion;

/**
 * Formats an active FM27 save build (e.g. "27.1.0+2505117" or "27.1.0") as a
 * "Patch ..." label, falling back to VERIFIED_FM27_PATCH_BASELINE_LABEL when omitted or unknown.
 */
export function resolveFm27PatchLabel(activeBuild?: string | null): string {
  const trimmed = typeof activeBuild === 'string' ? activeBuild.trim() : '';
  if (!trimmed || /^unknown$/i.test(trimmed)) {
    return VERIFIED_FM27_PATCH_BASELINE_LABEL;
  }
  const stripped = trimmed.replace(/^patch\s+/i, '').trim();
  if (!stripped || /^unknown$/i.test(stripped)) {
    return VERIFIED_FM27_PATCH_BASELINE_LABEL;
  }
  return `Patch ${stripped}`;
}

/**
 * Resolves the active fmsave decoder version string, falling back to
 * VERIFIED_FMSAVE_BASELINE when omitted or unknown.
 */
export function resolveFmsaveVersion(fmsaveVersion?: string | null): string {
  const trimmed = typeof fmsaveVersion === 'string' ? fmsaveVersion.trim() : '';
  const stripped = trimmed.replace(/^fmsave\s+/i, '').trim();
  if (!stripped || /^unknown$/i.test(stripped)) {
    return VERIFIED_FMSAVE_BASELINE;
  }
  return stripped;
}

/**
 * Returns true when `activeBuild` is equal to or newer than `targetBuild`.
 * Accepts either a raw build string or a SaveCompatibilityResolution.
 */
export function isBuildAtOrAfter(
  activeBuild: string | SaveCompatibilityResolution | null | undefined,
  targetBuild: string | null | undefined,
): boolean {
  const rawBuild = typeof activeBuild === 'string' ? activeBuild : activeBuild?.build;
  const cmp = compareFm27Builds(rawBuild, targetBuild);
  return cmp !== null && cmp >= 0;
}

export interface SaveCompatibilityMetaInput {
  build?: string | null;
  game?: string | null;
  knownBuild?: boolean | null;
  fmsaveVersion?: string | null;
  patchCompatibility?: PatchCompatibilitySummary | null;
}

export interface SaveCompatibilityResolution {
  level: SaveCompatibilityLevel;
  rowId: string;
  label: string;
  build: string;
  fmsaveVersion: string;
  layoutBase: string | null;
  fieldsChanged: string[];
  degradedSections: DegradedSaveSection[];
  advisory: string | null;
  message: string;
  needsAttention: boolean;
}

const PLAIN_SECTION_LABELS: Readonly<Record<string, string>> = {
  tactics_set_piece: 'Tactics & set-piece takers',
  squad_planner: 'Squad planner selectors',
  managed_club: 'Managed club summary',
  scouting_budget: 'Scouting budget',
  club_table: 'Club finances',
  players: 'Squad & player attributes',
  staff: 'Club staff',
  finances: 'Finances & cash runway',
  tactics: 'Tactics & mentoring',
  selections: 'Selections',
  set_pieces: 'Set pieces',
  season_stats: 'Season & match stats',
  fixtures: 'Fixtures & results',
  league_table: 'League table',
  governance: 'Board & governance',
  captaincy: 'Club captaincy',
  competition_objectives: 'Board competition objectives',
  pending_contract_renewals: 'Pending contract renewals',
  agent_contract_discussions: 'Agent contract discussions',
  board_requests: 'Board requests',
};

const ALWAYS_DEGRADED_UNAVAILABLE_IDS: ReadonlySet<string> = new Set([
  'captaincy',
  'competition_objectives',
  'pending_contract_renewals',
  'agent_contract_discussions',
  'board_requests',
]);

const NORMAL_EMPTY_SECTION_DETAIL_RE = /^no rows decoded/i;
const READER_REJECTED_DETAIL_RE =
  /\breader\b.*\brejected\b|\breader\b.*\berror\b|\bcompatibility error\b|\bdegraded\b/i;
const RAW_JARGON_LABEL_RE = /\bfmsave\b|\blayout\b|Error\b/i;

function humanizeSectionId(sectionId: string): string {
  const words = sectionId
    .split(/[_\s-]+/)
    .map((word) => word.trim())
    .filter(Boolean);
  if (words.length === 0) return 'Save section';
  return words
    .map((word, index) =>
      index === 0 ? `${word[0].toUpperCase()}${word.slice(1)}` : word.toLowerCase(),
    )
    .join(' ');
}

function resolvePlainSectionLabel(section: PatchCompatibilitySection): string {
  const normalizedId = section.id.trim().toLowerCase();
  const mapped = PLAIN_SECTION_LABELS[normalizedId];
  if (mapped) return mapped;
  const rawLabel = typeof section.label === 'string' ? section.label.trim() : '';
  if (rawLabel && !RAW_JARGON_LABEL_RE.test(rawLabel)) {
    return rawLabel;
  }
  return humanizeSectionId(normalizedId);
}

/**
 * Extracts user-visible degraded sections (runtime fallbacks and reader-rejected
 * unavailable sections) from `meta.patchCompatibility.sections`, excluding internal
 * `binary_forensics` and normal empty optional sections.
 */
export function extractDegradedSaveSections(
  sections: readonly PatchCompatibilitySection[] | null | undefined,
): DegradedSaveSection[] {
  if (!Array.isArray(sections) || sections.length === 0) return [];
  const seen = new Set<string>();
  const degraded: DegradedSaveSection[] = [];

  for (const section of sections) {
    if (!section || typeof section.id !== 'string') continue;
    const normalizedId = section.id.trim().toLowerCase();
    if (!normalizedId || normalizedId === 'binary_forensics' || seen.has(normalizedId)) {
      continue;
    }

    if (section.status === 'fallback') {
      seen.add(normalizedId);
      degraded.push({
        id: normalizedId,
        label: resolvePlainSectionLabel(section),
        status: 'fallback',
        summary: 'Read with a compatibility fallback',
      });
      continue;
    }

    if (section.status === 'unavailable') {
      const detail = typeof section.detail === 'string' ? section.detail.trim() : '';
      if (NORMAL_EMPTY_SECTION_DETAIL_RE.test(detail)) continue;
      const isReaderRejected =
        READER_REJECTED_DETAIL_RE.test(detail) ||
        (!detail && ALWAYS_DEGRADED_UNAVAILABLE_IDS.has(normalizedId));
      if (!isReaderRejected) continue;
      seen.add(normalizedId);
      degraded.push({
        id: normalizedId,
        label: resolvePlainSectionLabel(section),
        status: 'unavailable',
        summary: 'Could not be read from this save',
      });
    }
  }

  return degraded;
}

function formatPlainSectionList(sections: readonly DegradedSaveSection[]): string {
  const labels = sections.map((section) => section.label);
  if (labels.length === 0) return '';
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`;
}

function buildPartialDecodeMessage(degradedSections: readonly DegradedSaveSection[]): string {
  const names = formatPlainSectionList(degradedSections);
  const hasUnavailable = degradedSections.some((section) => section.status === 'unavailable');
  const hasFallback = degradedSections.some((section) => section.status === 'fallback');
  if (hasUnavailable && hasFallback) {
    return `Partial decode. ${names} could not be read cleanly or used a compatibility fallback, so related panels may be incomplete.`;
  }
  if (hasFallback) {
    return `Partial decode. ${names} used a compatibility fallback, so review related panels before relying on them.`;
  }
  return `Partial decode. ${names} could not be read from this save, so related panels may appear empty.`;
}

/**
 * Sanitises a decoder advisory for user-facing plain-copy surfaces by stripping
 * raw exception class names and internal decoder jargon while preserving clean
 * human-readable wording.
 */
export function formatPlainSaveAdvisory(advisory: string): string {
  return advisory
    .replace(/\s*\([A-Za-z0-9_]*Error\)/g, '')
    .replace(/\bfmsave\b/gi, 'save reader')
    .replace(/\bLayouts\b/g, 'Save structures')
    .replace(/\bLayout\b/g, 'Save structure')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const UNSUPPORTED_MESSAGE =
  'Unsupported save. This is not a recognised FM27 27.x build, so the Hub does not trust any FM27 field from it. Import a save from a supported FM27 27.0, 27.1, or 27.2 build.';

function unsupported(
  build: string,
  fmsaveVersion: string,
  label = 'Unsupported save',
): SaveCompatibilityResolution {
  return {
    level: 'unsupported',
    rowId: 'unsupported',
    label,
    build,
    fmsaveVersion,
    layoutBase: null,
    fieldsChanged: [],
    degradedSections: [],
    advisory: null,
    message: UNSUPPORTED_MESSAGE,
    needsAttention: true,
  };
}

function matchesBuildPrefix(normalised: string, prefix: string): boolean {
  if (!normalised.startsWith(prefix)) return false;
  if (normalised.length === prefix.length) return true;
  const nextChar = normalised[prefix.length];
  const isThreePart = prefix.split('.').length >= 3;
  return isThreePart ? nextChar === '+' : nextChar === '.' || nextChar === '+';
}

function matchRow(
  build: string,
  matrix: readonly SaveCompatibilityMatrixRow[] = FM27_SAVE_COMPATIBILITY_MATRIX,
): SaveCompatibilityMatrixRow | null {
  const normalised = build.trim().toLowerCase();
  return (
    matrix.find((row) =>
      row.buildPrefixes.some((prefix) => matchesBuildPrefix(normalised, prefix)),
    ) ?? null
  );
}

/**
 * Resolves the current save against the known compatibility matrix. The UI and the Analyst
 * use this one answer so a save is never "verified" on one surface and "unsupported" on another.
 */
export function resolveSaveCompatibility(
  meta: SaveCompatibilityMetaInput | null | undefined,
  options?: { matrix?: readonly SaveCompatibilityMatrixRow[] },
): SaveCompatibilityResolution {
  const compat = meta?.patchCompatibility ?? null;
  const build = (compat?.detectedBuild || meta?.build || 'unknown').trim() || 'unknown';
  const fmsaveVersion = meta?.fmsaveVersion || 'unknown';

  if (compat && compat.isFm27 === false) {
    return unsupported(build, fmsaveVersion, 'Not an FM27 save');
  }

  const game = (meta?.game || '').trim().toLowerCase();
  if (game && !game.includes('fm27') && !game.includes('football manager 27')) {
    return unsupported(build, fmsaveVersion, 'Not an FM27 save');
  }

  const degradedSections = extractDegradedSaveSections(compat?.sections);
  const advisory =
    typeof compat?.advisory === 'string' && compat.advisory.trim().length > 0
      ? compat.advisory.trim()
      : null;
  const plainAdvisory = advisory ? formatPlainSaveAdvisory(advisory) : null;
  const row = matchRow(build, options?.matrix ?? FM27_SAVE_COMPATIBILITY_MATRIX);
  if (row) {
    const inherited = compat?.layoutStatus === 'dynamic' || compat?.isUntestedBuild;
    const baseLevel: SaveCompatibilityLevel =
      (row.level === 'verified' || row.level === 'supported') && inherited ? 'untested' : row.level;
    const hasDegraded = degradedSections.length > 0;
    const hasAdvisory = advisory !== null;
    const level: SaveCompatibilityLevel =
      (baseLevel === 'verified' || baseLevel === 'supported') && hasDegraded
        ? 'partial'
        : baseLevel;
    const layoutBase = compat?.layoutBase ?? row.layoutBase;
    const message =
      level === 'partial'
        ? buildPartialDecodeMessage(degradedSections)
        : level === 'verified'
          ? plainAdvisory
            ? `Verified. ${plainAdvisory}`
            : `Verified. These fields decode on the known ${layoutBase ?? '27.1'} layout.`
          : level === 'supported'
            ? plainAdvisory
              ? `Supported. ${plainAdvisory}`
              : `Supported. The save uses the ${layoutBase ?? '27.0'} layout, so newer 27.1 fields may be absent.`
            : 'Untested build. Import continues with the inherited layout; check fallback and unavailable sections before trusting edge-case fields.';
    return {
      level,
      rowId: row.id,
      label: row.label,
      build,
      fmsaveVersion,
      layoutBase,
      fieldsChanged: row.fieldsChanged,
      degradedSections,
      advisory,
      message,
      needsAttention: level === 'untested' || level === 'partial' || hasAdvisory,
    };
  }

  if (compat && (compat.isUntestedBuild || compat.layoutStatus === 'dynamic')) {
    return {
      level: 'untested',
      rowId: 'dynamic',
      label: 'New FM27 build',
      build,
      fmsaveVersion,
      layoutBase: compat.layoutBase,
      fieldsChanged: ['Layout inherited from the closest 27.x base'],
      degradedSections,
      advisory,
      message:
        'Untested build. Import continues with the inherited layout; check fallback and unavailable sections before trusting edge-case fields.',
      needsAttention: true,
    };
  }

  const parsedBuild = parseFm27BuildSemver(build);
  if (meta?.knownBuild === false || (parsedBuild !== null && parsedBuild[0] === 27)) {
    return {
      level: 'untested',
      rowId: 'unknown',
      label: 'Unverified FM27 build',
      build,
      fmsaveVersion,
      layoutBase: compat?.layoutBase ?? null,
      fieldsChanged: [],
      degradedSections,
      advisory,
      message:
        'Unverified build. The decoder could not confirm this layout, so check every section before relying on it.',
      needsAttention: true,
    };
  }

  return unsupported(build, fmsaveVersion, 'Build not recognised');
}

export function formatSaveCompatibilityForAnalyst(resolution: SaveCompatibilityResolution): string {
  return [
    `Save compatibility: ${resolution.label} · ${resolution.build} · fmsave ${resolution.fmsaveVersion}`,
    `Level: ${resolution.level}${resolution.layoutBase ? ` · layout ${resolution.layoutBase}` : ''}`,
    resolution.fieldsChanged.length > 0
      ? `Fields changed: ${resolution.fieldsChanged.join('; ')}`
      : null,
    resolution.degradedSections.length > 0
      ? `Degraded sections (do not assume empty): ${resolution.degradedSections
          .map((section) => `${section.label} (${section.status})`)
          .join(', ')}`
      : null,
    resolution.advisory ? `Advisory: ${resolution.advisory}` : null,
    `Behavior: ${resolution.message}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');
}
