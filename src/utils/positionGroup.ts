export type PositionGroup = 'GK' | 'DEF' | 'MID' | 'FWD';

export type PositionGroupFilter = 'ALL' | PositionGroup;

export interface ClassifyPositionGroupOptions {
  wingersAsForward?: boolean;
}

export interface MatchesPositionGroupOptions extends ClassifyPositionGroupOptions {
  multiPosition?: boolean;
}

const GK_SEGMENT_RE = /\bGK\b/;
const DEF_SEGMENT_RE = /\b(DC|DL|DR|CB|LB|RB|WB|WBL|WBR|DEF)\b|\bD\s*\(|^D$/;
const FWD_SEGMENT_RE = /\b(ST|STC|CF|SC|FWD)\b|\bF\s*\(|^F$/;
const WINGER_SEGMENT_RE = /\b(AML|AMR|LW|RW)\b|\bAM\s*\([^)]*[LR]/;
const MID_SEGMENT_RE = /\b(DM|MC|CM|ML|MR|AM|AMC|AML|AMR|LW|RW|MID)\b|\bM\s*\(|^M$/;

function splitPositionSegments(position: string): string[] {
  const normalized = String(position ?? '')
    .toUpperCase()
    .trim();
  if (!normalized) return [];
  return normalized
    .split(/[,/;]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

function classifySegment(segment: string, wingersAsForward: boolean): PositionGroup | null {
  if (GK_SEGMENT_RE.test(segment)) return 'GK';
  if (DEF_SEGMENT_RE.test(segment)) return 'DEF';
  if (FWD_SEGMENT_RE.test(segment)) return 'FWD';
  if (wingersAsForward && WINGER_SEGMENT_RE.test(segment)) return 'FWD';
  if (MID_SEGMENT_RE.test(segment)) return 'MID';
  return null;
}

/**
 * Classifies an FM27 position string into one of four canonical groups
 * (`GK`, `DEF`, `MID`, `FWD`), inspecting the primary segment before falling
 * back to secondary segments and defaulting to `MID`.
 */
export function classifyPositionGroup(
  position: string,
  options?: ClassifyPositionGroupOptions,
): PositionGroup {
  const segments = splitPositionSegments(position);
  if (segments.length === 0) return 'MID';
  const wingersAsForward = Boolean(options?.wingersAsForward);
  for (const segment of segments) {
    const matched = classifySegment(segment, wingersAsForward);
    if (matched !== null) return matched;
  }
  return 'MID';
}

/**
 * Checks whether an FM27 position string matches a position group filter.
 * When `multiPosition` is true, any recognized segment in a multi-position
 * string may satisfy the filter.
 */
export function matchesPositionGroup(
  position: string,
  group: PositionGroupFilter,
  options?: MatchesPositionGroupOptions,
): boolean {
  if (group === 'ALL') return true;
  if (!options?.multiPosition) {
    return classifyPositionGroup(position, options) === group;
  }
  const segments = splitPositionSegments(position);
  if (segments.length === 0) return group === 'MID';
  const wingersAsForward = Boolean(options.wingersAsForward);
  let recognizedAny = false;
  for (const segment of segments) {
    const matched = classifySegment(segment, wingersAsForward);
    if (matched !== null) {
      recognizedAny = true;
      if (matched === group) return true;
    }
  }
  return !recognizedAny && group === 'MID';
}
