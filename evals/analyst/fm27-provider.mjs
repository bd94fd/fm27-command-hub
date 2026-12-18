/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Custom Promptfoo provider that sends manager questions to the live local
 * FM27 Command Hub /api/fm27/tactical-chat endpoint so Promptfoo grades the
 * exact system prompt, context builder, and Gemini Fast/Deep failover path.
 */

export const VALID_REASONING_MODES = ['fast_lite', 'deep_high', 'max_xhigh'];

const DEFAULT_CLUB_NAME = 'KVV Zelzate';
const DEFAULT_SAVE_DATE = '15/09/2027';
const DEFAULT_SAVE_CONTEXT =
  'Club: KVV Zelzate | Date: 15/09/2027 | Balance: -£631K | Wage bill: £8.66K/wk | Wage budget: £9.50K/wk | Runway: overdrawn | Squad: 28 First Team | Key players: Nathan Kaninda (AMR, 4.0★, 6 months left), René Vanden Borre (GK, 4.0★).';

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
    const saveContext = vars.saveContext ?? DEFAULT_SAVE_CONTEXT;
    const clubName = vars.clubName ?? DEFAULT_CLUB_NAME;
    const currentSaveDate = vars.currentSaveDate ?? DEFAULT_SAVE_DATE;
    const history = Array.isArray(vars.history) ? vars.history : [];

    const payload = {
      message: prompt,
      liveAppContext: saveContext,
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

    const headers = { 'Content-Type': 'application/json' };
    if (process.env.HUB_ACCESS_TOKEN) {
      headers['x-hub-access-token'] = process.env.HUB_ACCESS_TOKEN;
    }

    const res = await fetch(`${baseUrl}/api/fm27/tactical-chat`, {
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
      return { error: 'Response from /api/fm27/tactical-chat was not valid JSON.' };
    }

    if (!data || typeof data.analysisMarkdown !== 'string') {
      return {
        error: 'Missing or non-string analysisMarkdown in /api/fm27/tactical-chat response.',
      };
    }

    const metadata = {};
    if (Array.isArray(data.accuracyWarnings)) {
      metadata.accuracyWarnings = data.accuracyWarnings;
    }
    if (Array.isArray(data.sourceCitations)) {
      metadata.sourceCitations = data.sourceCitations;
    }

    return Object.keys(metadata).length > 0
      ? { output: data.analysisMarkdown, metadata }
      : { output: data.analysisMarkdown };
  }
}
