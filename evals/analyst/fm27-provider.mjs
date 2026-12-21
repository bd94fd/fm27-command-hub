/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Custom Promptfoo provider that sends manager questions and structured
 * tactical/journey/screenshot payloads to the live local FM27 Command Hub AI endpoints
 * (/api/fm27/tactical-chat, /api/fm27/match-debrief, /api/fm27/journey-report,
 * /api/fm27/analyze-screenshot) with production knowledge-base grounding and full
 * structured metadata.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VALID_REASONING_MODES = ['fast_lite', 'deep_high', 'max_xhigh'];
export const VALID_ENDPOINTS = [
  'tactical-chat',
  'match-debrief',
  'journey-report',
  'analyze-screenshot',
];

const EVAL_DIR = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_CLUB_NAME = 'KVV Zelzate';
const DEFAULT_SAVE_DATE = '15/09/2027';
const DEFAULT_SAVE_CONTEXT =
  'Club: KVV Zelzate | Date: 15/09/2027 | Balance: -£631K | Wage bill: £8.66K/wk | Wage budget: £9.50K/wk | Runway: overdrawn | Squad: 28 First Team | Key players: Nathan Kaninda (AMR, 4.0★, 6 months left), René Vanden Borre (GK, 4.0★).';

const KNOWLEDGE_BASE_MARKER = '=== VERIFIED FM27 KNOWLEDGE BASE';

let cachedBuildLiveKnowledgeGroundingBlock = null;
let tsxLoaderRegistered = false;

async function loadBuildLiveKnowledgeGroundingBlock() {
  if (cachedBuildLiveKnowledgeGroundingBlock) {
    return cachedBuildLiveKnowledgeGroundingBlock;
  }
  try {
    const mod = await import('../../src/utils/knowledgeGrounding.ts');
    cachedBuildLiveKnowledgeGroundingBlock = mod.buildLiveKnowledgeGroundingBlock;
    return cachedBuildLiveKnowledgeGroundingBlock;
  } catch {
    if (!tsxLoaderRegistered) {
      const { register } = await import('tsx/esm/api');
      register();
      tsxLoaderRegistered = true;
    }
    const mod = await import('../../src/utils/knowledgeGrounding.ts');
    cachedBuildLiveKnowledgeGroundingBlock = mod.buildLiveKnowledgeGroundingBlock;
    return cachedBuildLiveKnowledgeGroundingBlock;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function resolveBase64Image(rawBase64, imagePath) {
  if (typeof rawBase64 === 'string' && rawBase64.trim().length > 0) {
    return rawBase64;
  }
  if (typeof imagePath === 'string' && imagePath.trim().length > 0) {
    const resolved = path.isAbsolute(imagePath) ? imagePath : path.resolve(EVAL_DIR, imagePath);
    return readFileSync(resolved).toString('base64');
  }
  return undefined;
}

function inferMimeTypeFromPath(imagePath) {
  if (typeof imagePath !== 'string') return undefined;
  const lower = imagePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return undefined;
}

function normalizeImagesVar(images) {
  if (!Array.isArray(images)) return undefined;
  return images.map((entry) => {
    if (!isPlainObject(entry)) return entry;
    const base64 = resolveBase64Image(entry.base64, entry.imagePath);
    const mimeType =
      entry.mimeType !== undefined ? entry.mimeType : inferMimeTypeFromPath(entry.imagePath);
    const normalized = {};
    if (base64 !== undefined) normalized.base64 = base64;
    if (mimeType !== undefined) normalized.mimeType = mimeType;
    if (entry.name !== undefined) normalized.name = entry.name;
    return normalized;
  });
}

function formatStringListSection(heading, items) {
  if (!Array.isArray(items)) return '';
  const cleaned = items
    .filter((item) => typeof item === 'string' && item.trim().length > 0)
    .map((item) => `- ${item.trim()}`);
  if (cleaned.length === 0) return '';
  return `### ${heading}\n${cleaned.join('\n')}`;
}

async function buildGroundedLiveAppContext(saveContext, prompt, vars, config) {
  if (typeof saveContext !== 'string' || saveContext.trim().length === 0) {
    return saveContext;
  }
  const groundingDisabled =
    vars.includeKnowledgeGrounding === false ||
    vars.disableKnowledgeGrounding === true ||
    config.includeKnowledgeGrounding === false ||
    config.disableKnowledgeGrounding === true;
  if (groundingDisabled || saveContext.includes(KNOWLEDGE_BASE_MARKER)) {
    return saveContext;
  }

  const buildLiveKnowledgeGroundingBlock = await loadBuildLiveKnowledgeGroundingBlock();
  const userQuery = typeof prompt === 'string' ? prompt : '';
  const hasExplicitQuery = userQuery.trim().length > 0;
  const knowledgeBlock = buildLiveKnowledgeGroundingBlock({
    userQuery,
    activeBuild: typeof vars.activeBuild === 'string' ? vars.activeBuild : null,
    maxEntries: hasExplicitQuery ? 2 : 1,
    maxChars: hasExplicitQuery ? 900 : 480,
  });
  if (!knowledgeBlock) {
    return saveContext;
  }
  return `${saveContext}\n\n${knowledgeBlock}`;
}

function extractTacticalChatResponse(data) {
  if (!data || typeof data.analysisMarkdown !== 'string') {
    return {
      error: 'Missing or non-string analysisMarkdown in /api/fm27/tactical-chat response.',
    };
  }

  const metadata = {};
  if (Array.isArray(data.accuracyWarnings)) {
    metadata.accuracyWarnings = data.accuracyWarnings;
  }
  if (data.sourceCitations !== undefined) {
    metadata.sourceCitations = data.sourceCitations;
  }
  if (data.immediateClicks !== undefined) {
    metadata.immediateClicks = data.immediateClicks;
  }
  if (data.playerUpdates !== undefined) {
    metadata.playerUpdates = data.playerUpdates;
  }
  if (data.followUpQuestions !== undefined) {
    metadata.followUpQuestions = data.followUpQuestions;
  }
  if (data.isMatchResult !== undefined) {
    metadata.isMatchResult = data.isMatchResult;
  }
  if (data.matchFields !== undefined) {
    metadata.matchFields = data.matchFields;
  }
  if (data.screenDetected !== undefined) {
    metadata.screenDetected = data.screenDetected;
  }
  if (data.inGameDate !== undefined) {
    metadata.inGameDate = data.inGameDate;
  }

  return Object.keys(metadata).length > 0
    ? { output: data.analysisMarkdown, metadata }
    : { output: data.analysisMarkdown };
}

function extractMatchDebriefResponse(data) {
  if (
    !data ||
    typeof data.headlineVerdict !== 'string' ||
    typeof data.xgAndExecutionAudit !== 'string'
  ) {
    return {
      error:
        'Missing or non-string headlineVerdict/xgAndExecutionAudit in /api/fm27/match-debrief response.',
    };
  }

  const sections = [
    data.headlineVerdict.trim(),
    data.xgAndExecutionAudit.trim(),
    formatStringListSection('Primary Tactical Flaws', data.primaryTacticalFlaws),
    formatStringListSection('Role Combinations', data.subOptimalRoleCombinations),
    formatStringListSection('In-Game Adjustments', data.inGameAdjustmentRecommendations),
  ].filter(Boolean);

  const metadata = {};
  if (Array.isArray(data.accuracyWarnings)) {
    metadata.accuracyWarnings = data.accuracyWarnings;
  }
  if (data.sourceCitations !== undefined) {
    metadata.sourceCitations = data.sourceCitations;
  }
  if (data.primaryTacticalFlaws !== undefined) {
    metadata.primaryTacticalFlaws = data.primaryTacticalFlaws;
  }
  if (data.subOptimalRoleCombinations !== undefined) {
    metadata.subOptimalRoleCombinations = data.subOptimalRoleCombinations;
  }
  if (data.inGameAdjustmentRecommendations !== undefined) {
    metadata.inGameAdjustmentRecommendations = data.inGameAdjustmentRecommendations;
  }

  const output = sections.join('\n\n');
  return Object.keys(metadata).length > 0 ? { output, metadata } : { output };
}

function extractJourneyReportResponse(data) {
  if (!data || typeof data.headline !== 'string' || typeof data.journeyArc !== 'string') {
    return {
      error: 'Missing or non-string headline/journeyArc in /api/fm27/journey-report response.',
    };
  }

  const sections = [
    data.headline.trim(),
    data.journeyArc.trim(),
    typeof data.tacticalEvolution === 'string' && data.tacticalEvolution.trim()
      ? `### Tactical Evolution\n${data.tacticalEvolution.trim()}`
      : '',
    typeof data.governanceAndPromisesAudit === 'string' && data.governanceAndPromisesAudit.trim()
      ? `### Governance & Promises\n${data.governanceAndPromisesAudit.trim()}`
      : '',
    formatStringListSection('What Improved', data.whatImproved),
    formatStringListSection('What Worsened', data.whatWorsened),
    formatStringListSection('Things to Note', data.thingsToNote),
    formatStringListSection('Priority Next Actions', data.priorityNextActions),
  ].filter(Boolean);

  const metadata = {};
  if (Array.isArray(data.accuracyWarnings)) {
    metadata.accuracyWarnings = data.accuracyWarnings;
  }
  if (data.sourceCitations !== undefined) {
    metadata.sourceCitations = data.sourceCitations;
  }
  if (data.whatImproved !== undefined) {
    metadata.whatImproved = data.whatImproved;
  }
  if (data.whatWorsened !== undefined) {
    metadata.whatWorsened = data.whatWorsened;
  }
  if (data.thingsToNote !== undefined) {
    metadata.thingsToNote = data.thingsToNote;
  }
  if (data.priorityNextActions !== undefined) {
    metadata.priorityNextActions = data.priorityNextActions;
  }
  if (data.tacticalEvolution !== undefined) {
    metadata.tacticalEvolution = data.tacticalEvolution;
  }
  if (data.governanceAndPromisesAudit !== undefined) {
    metadata.governanceAndPromisesAudit = data.governanceAndPromisesAudit;
  }

  const output = sections.join('\n\n');
  return Object.keys(metadata).length > 0 ? { output, metadata } : { output };
}

function extractAnalyzeScreenshotResponse(data) {
  if (
    !data ||
    typeof data.headlineTitle !== 'string' ||
    typeof data.tacticalAuditSummary !== 'string'
  ) {
    return {
      error:
        'Missing or non-string headlineTitle/tacticalAuditSummary in /api/fm27/analyze-screenshot response.',
    };
  }

  const sections = [
    data.headlineTitle.trim(),
    typeof data.outcomeMetric === 'string' ? data.outcomeMetric.trim() : '',
    data.tacticalAuditSummary.trim(),
    formatStringListSection('Executive Bullets', data.executiveBullets),
    formatStringListSection('Recommended Clicks', data.recommendedClicks),
    typeof data.defensiveWatchpoints === 'string' && data.defensiveWatchpoints.trim()
      ? `### Defensive Watchpoints\n${data.defensiveWatchpoints.trim()}`
      : '',
  ].filter(Boolean);

  const metadata = {};
  if (Array.isArray(data.accuracyWarnings)) {
    metadata.accuracyWarnings = data.accuracyWarnings;
  }
  for (const field of [
    'screenDetected',
    'inGameDate',
    'headlineTitle',
    'outcomeMetric',
    'executiveBullets',
    'recommendedClicks',
    'tacticalAuditSummary',
    'sourceCitations',
    'competition',
    'opponent',
    'venue',
    'result',
    'score',
    'xGFor',
    'xGAgainst',
    'possession',
    'passCompletion',
    'shotsFor',
    'shotsAgainst',
    'cccFor',
    'cccAgainst',
    'goalTimeline',
    'potm',
    'defensiveWatchpoints',
  ]) {
    if (data[field] !== undefined) {
      metadata[field] = data[field];
    }
  }

  const output = sections.join('\n\n');
  return Object.keys(metadata).length > 0 ? { output, metadata } : { output };
}

export default class Fm27AnalystProvider {
  constructor(options = {}) {
    this.config = options.config || {};
    this.providerId = `fm27-analyst-${this.config.mode || 'fast_lite'}`;
    if (options.label) {
      this.label = options.label;
    }
  }

  id() {
    return this.label || this.providerId;
  }

  async callApi(prompt, context) {
    const baseUrl = (process.env.FM27_EVAL_URL || 'http://localhost:12000').replace(/\/$/, '');
    const mode = this.config.mode ?? 'fast_lite';
    if (typeof mode !== 'string' || !VALID_REASONING_MODES.includes(mode)) {
      return {
        error: `Invalid reasoningMode "${String(mode)}". Expected one of: ${VALID_REASONING_MODES.join(', ')}.`,
      };
    }

    const vars = context?.vars ?? {};
    const endpoint = vars.endpoint ?? this.config.endpoint ?? 'tactical-chat';
    if (typeof endpoint !== 'string' || !VALID_ENDPOINTS.includes(endpoint)) {
      return {
        error: `Invalid endpoint "${String(endpoint)}". Expected one of: ${VALID_ENDPOINTS.join(', ')}.`,
      };
    }

    const clubName = vars.clubName ?? DEFAULT_CLUB_NAME;
    let routePath;
    let payload;

    if (endpoint === 'tactical-chat') {
      routePath = '/api/fm27/tactical-chat';
      const saveContext = vars.saveContext ?? DEFAULT_SAVE_CONTEXT;
      const currentSaveDate = vars.currentSaveDate ?? DEFAULT_SAVE_DATE;
      const history = Array.isArray(vars.history) ? vars.history : [];
      const liveAppContext = await buildGroundedLiveAppContext(
        saveContext,
        prompt,
        vars,
        this.config,
      );

      payload = {
        message: prompt,
        liveAppContext,
        reasoningMode: mode,
        clubName,
        currentSaveDate,
        history,
      };
      if (vars.activeBuild !== undefined) {
        payload.activeBuild = vars.activeBuild;
      }
      if (vars.fmsaveVersion !== undefined) {
        payload.fmsaveVersion = vars.fmsaveVersion;
      }
      if (vars.persona !== undefined) {
        payload.persona = vars.persona;
      }
      if (vars.currencySymbol !== undefined) {
        payload.currencySymbol = vars.currencySymbol;
      }
      if (vars.nextEventNumber !== undefined) {
        payload.nextEventNumber = vars.nextEventNumber;
      }
      if (vars.importedFileContext !== undefined) {
        payload.importedFileContext = vars.importedFileContext;
      }
      if (vars.images !== undefined) {
        payload.images = normalizeImagesVar(vars.images);
      }
    } else if (endpoint === 'match-debrief') {
      routePath = '/api/fm27/match-debrief';
      payload = {
        clubName,
        matchSummary: isPlainObject(vars.matchSummary) ? vars.matchSummary : {},
      };
      for (const field of [
        'activeShape',
        'activeTacticSummary',
        'activeBuild',
        'divisionLevel',
        'squadProfileSummary',
        'activePlaybookRules',
        'currencySymbol',
      ]) {
        if (vars[field] !== undefined) {
          payload[field] = vars[field];
        }
      }
    } else if (endpoint === 'analyze-screenshot') {
      routePath = '/api/fm27/analyze-screenshot';
      payload = { clubName };
      const imageBase64 = resolveBase64Image(vars.imageBase64, vars.imagePath);
      const mimeType =
        vars.mimeType !== undefined ? vars.mimeType : inferMimeTypeFromPath(vars.imagePath);
      if (imageBase64 !== undefined) {
        payload.imageBase64 = imageBase64;
      }
      if (mimeType !== undefined) {
        payload.mimeType = mimeType;
      }
      if (vars.notes !== undefined) {
        payload.notes = vars.notes;
      } else if (typeof prompt === 'string' && prompt.trim().length > 0) {
        payload.notes = prompt;
      }
      if (vars.nextEventNumber !== undefined) {
        payload.nextEventNumber = vars.nextEventNumber;
      }
      if (vars.activeBuild !== undefined) {
        payload.activeBuild = vars.activeBuild;
      }
      if (vars.currencySymbol !== undefined) {
        payload.currencySymbol = vars.currencySymbol;
      }
    } else {
      routePath = '/api/fm27/journey-report';
      payload = {
        clubName,
        journeySummary: isPlainObject(vars.journeySummary) ? vars.journeySummary : {},
      };
      if (vars.activeBuild !== undefined) {
        payload.activeBuild = vars.activeBuild;
      }
      if (vars.currencySymbol !== undefined) {
        payload.currencySymbol = vars.currencySymbol;
      }
    }

    const headers = { 'Content-Type': 'application/json' };
    if (process.env.HUB_ACCESS_TOKEN) {
      headers['x-hub-access-token'] = process.env.HUB_ACCESS_TOKEN;
    }

    const res = await fetch(`${baseUrl}${routePath}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { error: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    }

    let data;
    try {
      data = await res.json();
    } catch {
      return { error: `Response from ${routePath} was not valid JSON.` };
    }

    if (endpoint === 'match-debrief') {
      return extractMatchDebriefResponse(data);
    }
    if (endpoint === 'journey-report') {
      return extractJourneyReportResponse(data);
    }
    if (endpoint === 'analyze-screenshot') {
      return extractAnalyzeScreenshotResponse(data);
    }
    return extractTacticalChatResponse(data);
  }
}
