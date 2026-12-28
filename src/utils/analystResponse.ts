import type { PlayerRecord } from '../types/fm27';
import { scrubRawCaPaTokens } from './caPaPrivacy';
import {
  hasRetiredFm24Duty,
  isIpOnlyFm27Role,
  isOopOnlyFm27Role,
  isRetiredFm24Role,
} from './fm27AccuracyCheck';
import { isRecord } from './storeSchemaGuards';

export const ANALYST_SQUAD_STATUSES = [
  'Starter',
  'Rotation',
  'Injured',
  'Surplus',
  'Youth',
] as const satisfies readonly PlayerRecord['status'][];

export interface AnalystPlayerUpdate {
  name: string;
  notes: string;
  ipRole?: string;
  oopRole?: string;
  status?: PlayerRecord['status'];
  condition?: number;
  rating?: number;
  goalsAdded?: number;
  assistsAdded?: number;
  minutesAdded?: number;
}

export interface AnalystMatchFields {
  opponent: string;
  score: string;
  competition: string | null;
  venue: 'H' | 'A';
  result: 'W' | 'D' | 'L';
  formation: string | null;
  xGFor: number | null;
  xGAgainst: number | null;
  possession: number | null;
  passCompletion: number | null;
  shotsFor: string | null;
  shotsAgainst: string | null;
  cccFor: number | null;
  cccAgainst: number | null;
  goalTimeline: string | null;
  potm: string | null;
  defensiveWatchpoints: string | null;
  tacticalAudit: string | null;
}

export interface AnalystChatResponse {
  screenDetected: string;
  inGameDate: string;
  analysisMarkdown: string;
  immediateClicks: string[];
  followUpQuestions: string[];
  isMatchResult: boolean;
  chronicleTitle: string;
  chronicleOutcomeMetric: string;
  playerUpdates: AnalystPlayerUpdate[];
  matchFields: AnalystMatchFields | null;
  sourceCitations: string[];
  accuracyWarnings?: string[];
  failoverUsed?: boolean;
  /** Repairs the parser had to make. Empty means the model answered in the documented shape. */
  issues: string[];
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

const scrubbedText = (value: unknown): string => scrubRawCaPaTokens(text(value));

const scrubbedStringList = (value: unknown): string[] => stringList(value).map(scrubRawCaPaTokens);

function parseStatus(value: unknown): PlayerRecord['status'] | undefined {
  const raw = text(value);
  return ANALYST_SQUAD_STATUSES.find((status) => status.toLowerCase() === raw.toLowerCase());
}

/**
 * Shared lightweight validator/normalizer for structured Analyst player updates.
 * Reused by both `parseAnalystChatResponse` and `applyAnalystPlayerUpdates` so
 * role/duty checks, numeric clamping, and note-less partial updates stay identical.
 */
export function sanitizeAnalystPlayerUpdate(
  value: unknown,
  issues?: string[],
): AnalystPlayerUpdate | null {
  if (!isRecord(value)) return null;
  const name = scrubbedText(value.name);
  if (!name) return null;

  const hasStringNotes = typeof value.notes === 'string';
  const notesOmittedOrNull = value.notes === undefined || value.notes === null;
  if (!hasStringNotes && !notesOmittedOrNull) return null;

  const sanitizedNotes = hasStringNotes ? scrubRawCaPaTokens(value.notes as string) : '';
  const hasNonEmptyNotes = sanitizedNotes.trim().length > 0;

  const update: AnalystPlayerUpdate = {
    name,
    notes: sanitizedNotes,
  };
  let hasValidNonNoteField = false;

  const ipRole = scrubbedText(value.ipRole);
  const oopRole = scrubbedText(value.oopRole);
  const rawStatus = scrubbedText(value.status);
  const status = parseStatus(value.status);
  if (ipRole) {
    if (isRetiredFm24Role(ipRole)) {
      issues?.push(`dropped retired FM24 ipRole "${ipRole}" for ${name}`);
    } else if (isOopOnlyFm27Role(ipRole)) {
      issues?.push(`dropped OOP-only ipRole "${ipRole}" for ${name}`);
    } else if (hasRetiredFm24Duty(ipRole)) {
      issues?.push(`dropped legacy FM24 duty ipRole "${ipRole}" for ${name}`);
    } else {
      update.ipRole = ipRole;
      hasValidNonNoteField = true;
    }
  }
  if (oopRole) {
    if (isRetiredFm24Role(oopRole)) {
      issues?.push(`dropped retired FM24 oopRole "${oopRole}" for ${name}`);
    } else if (isIpOnlyFm27Role(oopRole)) {
      issues?.push(`dropped IP-only oopRole "${oopRole}" for ${name}`);
    } else if (hasRetiredFm24Duty(oopRole)) {
      issues?.push(`dropped legacy FM24 duty oopRole "${oopRole}" for ${name}`);
    } else {
      update.oopRole = oopRole;
      hasValidNonNoteField = true;
    }
  }
  if (status) {
    update.status = status;
    hasValidNonNoteField = true;
  } else if (rawStatus) {
    issues?.push(`dropped unrecognized status "${rawStatus}" for ${name}`);
  }

  const condition = finite(value.condition);
  if (condition !== null) {
    update.condition = Math.max(1, Math.min(100, Math.round(condition)));
    hasValidNonNoteField = true;
  }
  const rating = finite(value.rating);
  if (rating !== null) {
    if (rating >= 0 && rating <= 10) {
      update.rating = rating;
      hasValidNonNoteField = true;
    } else {
      issues?.push(`dropped out-of-range rating ${rating} for ${name}`);
    }
  }
  const goalsAdded = finite(value.goalsAdded);
  if (goalsAdded !== null) {
    update.goalsAdded = Math.max(0, Math.round(goalsAdded));
    hasValidNonNoteField = true;
  }
  const assistsAdded = finite(value.assistsAdded);
  if (assistsAdded !== null) {
    update.assistsAdded = Math.max(0, Math.round(assistsAdded));
    hasValidNonNoteField = true;
  }
  const minutesAdded = finite(value.minutesAdded);
  if (minutesAdded !== null) {
    update.minutesAdded = Math.max(0, Math.round(minutesAdded));
    hasValidNonNoteField = true;
  }

  if (!hasNonEmptyNotes && !hasValidNonNoteField) {
    return null;
  }

  return update;
}

function parsePlayerUpdate(value: unknown, issues: string[]): AnalystPlayerUpdate | null {
  return sanitizeAnalystPlayerUpdate(value, issues);
}

const MATCH_VENUE_SYNONYMS: Record<string, 'H' | 'A'> = {
  home: 'H',
  away: 'A',
};

const MATCH_RESULT_SYNONYMS: Record<string, 'W' | 'D' | 'L'> = {
  win: 'W',
  won: 'W',
  draw: 'D',
  drew: 'D',
  loss: 'L',
  lost: 'L',
};

function parseMatchVenue(value: unknown, issues: string[]): 'H' | 'A' | null {
  const raw = text(value);
  if (!raw) {
    issues.push('matchFields had unrecognized venue ""');
    return null;
  }
  const upper = raw.toUpperCase();
  if (upper === 'H' || upper === 'A') {
    return upper;
  }
  const normalized = MATCH_VENUE_SYNONYMS[raw.toLowerCase()];
  if (normalized) {
    issues.push(`normalized matchFields venue "${raw}" to "${normalized}"`);
    return normalized;
  }
  issues.push(`matchFields had unrecognized venue "${raw}"`);
  return null;
}

function parseMatchResult(value: unknown, issues: string[]): 'W' | 'D' | 'L' | null {
  const raw = text(value);
  if (!raw) {
    issues.push('matchFields had unrecognized result ""');
    return null;
  }
  const upper = raw.toUpperCase();
  if (upper === 'W' || upper === 'D' || upper === 'L') {
    return upper;
  }
  const normalized = MATCH_RESULT_SYNONYMS[raw.toLowerCase()];
  if (normalized) {
    issues.push(`normalized matchFields result "${raw}" to "${normalized}"`);
    return normalized;
  }
  issues.push(`matchFields had unrecognized result "${raw}"`);
  return null;
}

function parseMatchFields(value: unknown, issues: string[]): AnalystMatchFields | null {
  if (!isRecord(value)) return null;
  const opponent = scrubRawCaPaTokens(text(value.opponent));
  const score = scrubRawCaPaTokens(text(value.score));
  if (!opponent || !score) return null;

  const venue = parseMatchVenue(value.venue, issues);
  const result = parseMatchResult(value.result, issues);
  if (!venue || !result) return null;

  const optionalText = (input: unknown): string | null => {
    const valueText = text(input);
    return valueText ? scrubRawCaPaTokens(valueText) : null;
  };
  const boundedNumber = (
    field: string,
    rawVal: unknown,
    min: number,
    max?: number,
  ): number | null => {
    const num = finite(rawVal);
    if (num === null) return null;
    if (num < min || (max !== undefined && num > max)) {
      issues.push(`dropped out-of-range matchFields.${field} (${num})`);
      return null;
    }
    return num;
  };
  return {
    opponent,
    score,
    competition: optionalText(value.competition),
    venue,
    result,
    formation: optionalText(value.formation),
    xGFor: boundedNumber('xGFor', value.xGFor, 0),
    xGAgainst: boundedNumber('xGAgainst', value.xGAgainst, 0),
    possession: boundedNumber('possession', value.possession, 0, 100),
    passCompletion: boundedNumber('passCompletion', value.passCompletion, 0, 100),
    shotsFor: optionalText(value.shotsFor),
    shotsAgainst: optionalText(value.shotsAgainst),
    cccFor: boundedNumber('cccFor', value.cccFor, 0),
    cccAgainst: boundedNumber('cccAgainst', value.cccAgainst, 0),
    goalTimeline: optionalText(value.goalTimeline),
    potm: optionalText(value.potm),
    defensiveWatchpoints: optionalText(value.defensiveWatchpoints),
    tacticalAudit: optionalText(value.tacticalAudit),
  };
}

export interface ParsedMatchDebriefResponse {
  headlineVerdict: string;
  xgAndExecutionAudit: string;
  primaryTacticalFlaws: string[];
  subOptimalRoleCombinations: string[];
  inGameAdjustmentRecommendations: string[];
  sourceCitations?: string[];
  accuracyWarnings?: string[];
}

export interface ParsedJourneyBriefingResponse {
  headline: string;
  journeyArc: string;
  whatImproved: string[];
  whatWorsened: string[];
  thingsToNote: string[];
  tacticalEvolution: string;
  governanceAndPromisesAudit: string;
  priorityNextActions: string[];
  sourceCitations?: string[];
  accuracyWarnings?: string[];
  generatedAtIso?: string;
}

/**
 * Pure validator/normalizer for `/api/fm27/match-debrief` responses.
 * Requires a plain object with a non-empty `headlineVerdict` string and a valid
 * `primaryTacticalFlaws` array, and safely narrows all text and list fields.
 */
export function parseMatchDebriefResponse(raw: unknown): ParsedMatchDebriefResponse | null {
  if (!isRecord(raw)) return null;
  const headlineVerdict = scrubbedText(raw.headlineVerdict);
  if (!headlineVerdict || !Array.isArray(raw.primaryTacticalFlaws)) {
    return null;
  }

  const sourceCitations = scrubbedStringList(raw.sourceCitations);
  const accuracyWarnings = scrubbedStringList(raw.accuracyWarnings)
    .map((item) => item.trim())
    .filter(Boolean);

  return {
    headlineVerdict,
    xgAndExecutionAudit: scrubbedText(raw.xgAndExecutionAudit),
    primaryTacticalFlaws: scrubbedStringList(raw.primaryTacticalFlaws),
    subOptimalRoleCombinations: scrubbedStringList(raw.subOptimalRoleCombinations),
    inGameAdjustmentRecommendations: scrubbedStringList(raw.inGameAdjustmentRecommendations),
    ...(sourceCitations.length > 0 ? { sourceCitations } : {}),
    ...(accuracyWarnings.length > 0 ? { accuracyWarnings } : {}),
  };
}

/**
 * Pure validator/normalizer for `/api/fm27/journey-report` responses and cached
 * IndexedDB briefing payloads. Accepts either a nested `{ briefing }` envelope
 * or a top-level briefing object, returning `null` unless the resolved record
 * has a non-empty trimmed `headline`.
 */
export function parseJourneyBriefingResponse(raw: unknown): ParsedJourneyBriefingResponse | null {
  if (!isRecord(raw)) return null;
  const target = raw.briefing !== undefined ? raw.briefing : raw;
  if (!isRecord(target)) return null;

  const headline = scrubbedText(target.headline);
  if (!headline) return null;

  const rawCitations =
    target !== raw ? (target.sourceCitations ?? raw.sourceCitations) : target.sourceCitations;
  const sourceCitations = scrubbedStringList(rawCitations);
  const rawWarnings =
    target !== raw ? (target.accuracyWarnings ?? raw.accuracyWarnings) : target.accuracyWarnings;
  const accuracyWarnings = scrubbedStringList(rawWarnings)
    .map((item) => item.trim())
    .filter(Boolean);
  const generatedAtIso = text(target.generatedAtIso);

  return {
    headline,
    journeyArc: scrubbedText(target.journeyArc),
    whatImproved: scrubbedStringList(target.whatImproved),
    whatWorsened: scrubbedStringList(target.whatWorsened),
    thingsToNote: scrubbedStringList(target.thingsToNote),
    tacticalEvolution: scrubbedText(target.tacticalEvolution),
    governanceAndPromisesAudit: scrubbedText(target.governanceAndPromisesAudit),
    priorityNextActions: scrubbedStringList(target.priorityNextActions),
    ...(sourceCitations.length > 0 ? { sourceCitations } : {}),
    ...(accuracyWarnings.length > 0 ? { accuracyWarnings } : {}),
    ...(generatedAtIso ? { generatedAtIso } : {}),
  };
}

/**
 * The Analyst answer is model output over the network, so nothing in it is trusted.
 * Every field is narrowed here and anything that does not match the documented
 * schema is dropped, with the repair noted in `issues`, so a drifting model can
 * never write a malformed player, match or note into the app.
 */
export function parseAnalystChatResponse(raw: unknown): AnalystChatResponse {
  const issues: string[] = [];
  if (!isRecord(raw)) {
    return {
      screenDetected: '',
      inGameDate: '',
      analysisMarkdown: '',
      immediateClicks: [],
      followUpQuestions: [],
      isMatchResult: false,
      chronicleTitle: '',
      chronicleOutcomeMetric: '',
      playerUpdates: [],
      matchFields: null,
      sourceCitations: [],
      issues: [raw === null ? 'response was null' : 'response was not an object'],
    };
  }

  const analysisMarkdown =
    typeof raw.analysisMarkdown === 'string' ? scrubRawCaPaTokens(raw.analysisMarkdown) : '';
  if (typeof raw.analysisMarkdown !== 'string') issues.push('analysisMarkdown was not a string');

  const rawUpdates = Array.isArray(raw.playerUpdates) ? raw.playerUpdates : [];
  if (raw.playerUpdates !== undefined && !Array.isArray(raw.playerUpdates)) {
    issues.push('playerUpdates was not an array');
  }
  const playerUpdates = rawUpdates
    .map((item) => parsePlayerUpdate(item, issues))
    .filter((update): update is AnalystPlayerUpdate => update !== null);
  const droppedUpdates = rawUpdates.length - playerUpdates.length;
  if (droppedUpdates > 0) {
    issues.push(`dropped ${droppedUpdates} player update${droppedUpdates === 1 ? '' : 's'}`);
  }

  const issuesBeforeMatchFields = issues.length;
  const matchFields = parseMatchFields(raw.matchFields, issues);
  if (
    raw.matchFields !== undefined &&
    raw.matchFields !== null &&
    !matchFields &&
    issues.length === issuesBeforeMatchFields
  ) {
    issues.push('matchFields lacked an opponent or a score');
  }
  const isMatchResult = raw.isMatchResult === true && matchFields !== null;
  if (raw.isMatchResult === true && !matchFields) {
    issues.push('isMatchResult was true but no usable matchFields arrived');
  }

  const parsedAccuracyWarnings = Array.isArray(raw.accuracyWarnings)
    ? scrubbedStringList(raw.accuracyWarnings)
        .map((item) => item.trim())
        .filter(Boolean)
    : undefined;
  const failoverUsed = raw.failoverUsed === true;

  return {
    screenDetected: scrubbedText(raw.screenDetected),
    inGameDate: scrubbedText(raw.inGameDate),
    analysisMarkdown,
    immediateClicks: scrubbedStringList(raw.immediateClicks),
    followUpQuestions: scrubbedStringList(raw.followUpQuestions),
    isMatchResult,
    chronicleTitle: scrubbedText(raw.chronicleTitle),
    chronicleOutcomeMetric: scrubbedText(raw.chronicleOutcomeMetric),
    playerUpdates,
    matchFields,
    sourceCitations: scrubbedStringList(raw.sourceCitations),
    ...(parsedAccuracyWarnings && parsedAccuracyWarnings.length > 0
      ? { accuracyWarnings: parsedAccuracyWarnings }
      : {}),
    ...(failoverUsed ? { failoverUsed: true } : {}),
    issues,
  };
}
