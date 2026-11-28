/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Custom Promptfoo provider that sends manager questions to the live local
 * FM27 Command Hub /api/fm27/tactical-chat endpoint so Promptfoo grades the
 * exact system prompt, context builder, and Gemini Fast/Deep failover path.
 */

export default class Fm27AnalystProvider {
  constructor(options = {}) {
    this.config = options.config || {};
    this.label = options.id || `fm27-analyst-${this.config.mode || 'fast'}`;
  }

  id() {
    return this.label;
  }

  async callApi(prompt, context) {
    const baseUrl = (process.env.FM27_EVAL_URL || 'http://localhost:12000').replace(/\/$/, '');
    const mode = this.config.mode || 'fast';
    const saveContext =
      context?.vars?.saveContext ||
      'Club: KVV Zelzate | Date: 15/09/2027 | Balance: -£631K | Wage bill: £8.66K/wk | Wage budget: £9.50K/wk | Runway: overdrawn | Squad: 28 First Team | Key players: Nathan Kaninda (AMR, 4.0★, 6 months left), René Vanden Borre (GK, 4.0★).';

    const headers = { 'Content-Type': 'application/json' };
    if (process.env.HUB_ACCESS_TOKEN) {
      headers['x-hub-access-token'] = process.env.HUB_ACCESS_TOKEN;
    }

    const res = await fetch(`${baseUrl}/api/fm27/tactical-chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: prompt,
        liveAppContext: saveContext,
        reasoningMode: mode === 'deep' ? 'deep' : 'fast',
        clubName: 'KVV Zelzate',
        currentSaveDate: '15/09/2027',
        history: [],
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { error: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    }
    const data = await res.json();
    return {
      output: typeof data.reply === 'string' ? data.reply : JSON.stringify(data),
    };
  }
}
