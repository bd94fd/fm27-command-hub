#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Idempotent PostHog dashboard provisioning script (R494).
 *
 * Usage:
 *   node scripts/sync-posthog-dashboards.mjs --dry-run   # default; zero network writes
 *   node scripts/sync-posthog-dashboards.mjs --apply     # syncs project via PostHog REST API
 *
 * Required environment variables for `--apply`:
 *   POSTHOG_PERSONAL_API_KEY  PostHog personal API key (phx_...) with dashboard/insight write scope
 *   POSTHOG_PROJECT_ID        Optional override (defaults to spec.projectId, e.g. 401618)
 *   POSTHOG_APP_HOST          Optional override (defaults to spec.host, e.g. https://eu.posthog.com)
 */

import { pathToFileURL } from 'node:url';
import {
  DEFAULT_POSTHOG_SPEC_PATH,
  loadDashboardSpec,
  validateDashboardSpecStructure,
} from './lib/posthog-dashboard-spec.mjs';

const MAX_PAGINATION_PAGES = 50;

/**
 * Normalizes a PostHog host URL to the REST API app origin
 * (converting ingestion hosts such as `eu.i.posthog.com` to `eu.posthog.com`).
 *
 * @param {string | undefined} rawHost
 * @param {string} [fallback]
 * @returns {string}
 */
export function normalizePostHogAppHost(rawHost, fallback = 'https://eu.posthog.com') {
  const trimmed = typeof rawHost === 'string' ? rawHost.trim() : '';
  const candidate = trimmed || fallback;
  const parsed = new URL(candidate);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported PostHog host protocol: ${parsed.protocol}`);
  }
  const normalizedHostname = parsed.hostname.replace(
    /^([a-z0-9-]+)\.i\.posthog\.com$/i,
    '$1.posthog.com',
  );
  parsed.hostname = normalizedHostname;
  parsed.pathname = '';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Parses CLI flags for `sync-posthog-dashboards.mjs`.
 *
 * @param {string[]} argv
 */
export function parseSyncArgs(argv) {
  let mode = 'dry-run';
  let sawDryRun = false;
  let sawApply = false;
  let specPath = DEFAULT_POSTHOG_SPEC_PATH;
  let projectId = undefined;
  let host = undefined;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      sawDryRun = true;
      mode = 'dry-run';
    } else if (arg === '--apply') {
      sawApply = true;
      mode = 'apply';
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--spec') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --spec');
      }
      specPath = next;
      i += 1;
    } else if (arg.startsWith('--spec=')) {
      specPath = arg.slice('--spec='.length);
    } else if (arg === '--project-id') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --project-id');
      }
      projectId = Number(next);
      i += 1;
    } else if (arg.startsWith('--project-id=')) {
      projectId = Number(arg.slice('--project-id='.length));
    } else if (arg === '--host') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --host');
      }
      host = next;
      i += 1;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (sawDryRun && sawApply) {
    throw new Error('Pass either --dry-run or --apply, not both.');
  }

  if (projectId !== undefined && (!Number.isInteger(projectId) || projectId <= 0)) {
    throw new Error(`Invalid --project-id value: ${String(projectId)}`);
  }

  return { mode, specPath, projectId, host, json, help };
}

/**
 * Matches an existing non-deleted dashboard by stable metadata tag or exact name.
 *
 * @param {Array<Record<string, unknown>>} existingDashboards
 * @param {{ slug: string, name: string, tags?: string[] }} dashboardSpec
 */
export function findManagedDashboard(existingDashboards, dashboardSpec) {
  const slugTag = `fm27-dashboard:${dashboardSpec.slug}`;
  const active = existingDashboards.filter((item) => item && item.deleted !== true);

  const byTag = active.find((item) => Array.isArray(item.tags) && item.tags.includes(slugTag));
  if (byTag) return byTag;

  return active.find((item) => item.name === dashboardSpec.name) ?? null;
}

/**
 * Matches an existing non-deleted insight by stable metadata tag or exact name on the dashboard.
 *
 * @param {Array<Record<string, unknown>>} existingInsights
 * @param {{ slug: string, name: string, tags?: string[] }} tileSpec
 * @param {number | null} dashboardId
 */
export function findManagedInsight(existingInsights, tileSpec, dashboardId) {
  const slugTag = `fm27-tile:${tileSpec.slug}`;
  const active = existingInsights.filter((item) => item && item.deleted !== true);

  const byTag = active.find((item) => Array.isArray(item.tags) && item.tags.includes(slugTag));
  if (byTag) return byTag;

  if (dashboardId !== null) {
    const onDashboard = active.find(
      (item) =>
        item.name === tileSpec.name &&
        Array.isArray(item.dashboards) &&
        item.dashboards.includes(dashboardId),
    );
    if (onDashboard) return onDashboard;
  }

  return active.find((item) => item.name === tileSpec.name) ?? null;
}

/**
 * Builds an offline dry-run plan directly from the validated spec with zero network calls.
 *
 * @param {Record<string, unknown>} spec
 */
export function buildOfflineDryRunPlan(spec) {
  const operations = [];
  const dashboards = /** @type {Array<Record<string, unknown>>} */ (spec.dashboards ?? []);
  const preservedIds = new Set(
    /** @type {number[]} */ (
      Array.isArray(spec.preservedDashboardIds) ? spec.preservedDashboardIds : []
    ),
  );
  const legacyDashboards = /** @type {Array<Record<string, unknown>>} */ (
    Array.isArray(spec.legacyDashboards) ? spec.legacyDashboards : []
  );

  for (const dashboard of dashboards) {
    const slug = String(dashboard.slug);
    const name = String(dashboard.name);
    const pinned = Boolean(dashboard.pinned);
    operations.push({
      action: 'upsert-dashboard',
      target: 'dashboard',
      slug,
      name,
      pinned,
      tags: dashboard.tags ?? [],
      detail: `Create or update dashboard "${name}" (tag: fm27-dashboard:${slug})`,
    });

    if (pinned) {
      operations.push({
        action: 'pin-dashboard',
        target: 'dashboard',
        slug,
        name,
        detail: `Pin dashboard "${name}" as default`,
      });
    }

    const tiles = /** @type {Array<Record<string, unknown>>} */ (dashboard.tiles ?? []);
    for (const tile of tiles) {
      const tileSlug = String(tile.slug);
      const tileName = String(tile.name);
      operations.push({
        action: 'upsert-insight',
        target: 'insight',
        dashboardSlug: slug,
        slug: tileSlug,
        name: tileName,
        tags: tile.tags ?? [],
        detail: `Create or update tile "${tileName}" (tag: fm27-tile:${tileSlug})`,
      });
    }
  }

  for (const legacy of legacyDashboards) {
    const id = Number(legacy.id);
    if (preservedIds.has(id)) continue;
    const legacyAction = String(legacy.action);
    const legacyName = String(legacy.name ?? `Dashboard ${id}`);
    operations.push({
      action: legacyAction === 'archive' ? 'archive-dashboard' : 'unpin-dashboard',
      target: 'dashboard',
      id,
      name: legacyName,
      detail:
        legacyAction === 'archive'
          ? `Unpin and archive starter dashboard ${id} ("${legacyName}")`
          : `Unpin starter dashboard ${id} ("${legacyName}")`,
    });
  }

  for (const preservedId of preservedIds) {
    operations.push({
      action: 'preserve-dashboard',
      target: 'dashboard',
      id: preservedId,
      detail: `Preserve existing dashboard ${preservedId} untouched`,
    });
  }

  return operations;
}

/**
 * Issues an authenticated JSON request to the PostHog REST API.
 *
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {{ method?: string, apiKey: string, body?: unknown }} options
 */
async function posthogRequest(fetchImpl, url, { method = 'GET', apiKey, body }) {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
  };
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  const response = await fetchImpl(url, init);
  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }

  if (!response.ok) {
    const detail =
      parsed && typeof parsed === 'object' && 'detail' in parsed
        ? String(parsed.detail)
        : text.slice(0, 240);
    throw new Error(`PostHog API ${method} ${url} failed (${response.status}): ${detail}`);
  }

  return parsed;
}

/**
 * Fetches all paginated results from a PostHog list endpoint.
 *
 * @param {typeof fetch} fetchImpl
 * @param {string} initialUrl
 * @param {string} apiKey
 */
async function fetchPaginatedResults(fetchImpl, initialUrl, apiKey) {
  const results = [];
  let nextUrl = initialUrl;
  let pages = 0;

  while (nextUrl && pages < MAX_PAGINATION_PAGES) {
    pages += 1;
    const payload = await posthogRequest(fetchImpl, nextUrl, { method: 'GET', apiKey });
    if (payload && Array.isArray(payload.results)) {
      results.push(...payload.results);
    }
    nextUrl =
      payload && typeof payload.next === 'string' && payload.next.trim() ? payload.next : null;
  }

  return results;
}

/**
 * Merges a managed dashboard ID into an insight's existing dashboard list without duplicates.
 *
 * @param {unknown} existingDashboards
 * @param {number} dashboardId
 * @returns {number[]}
 */
function mergeInsightDashboardIds(existingDashboards, dashboardId) {
  const ids = new Set();
  if (Array.isArray(existingDashboards)) {
    for (const id of existingDashboards) {
      if (typeof id === 'number' && Number.isInteger(id)) {
        ids.add(id);
      }
    }
  }
  ids.add(dashboardId);
  return Array.from(ids);
}

/**
 * Synchronizes PostHog dashboards and insights from `config/posthog-dashboards.json`.
 * Defaults to `dry-run` with zero network writes.
 *
 * @param {{
 *   mode?: 'dry-run' | 'apply',
 *   specPath?: string,
 *   spec?: Record<string, unknown>,
 *   projectId?: number,
 *   host?: string,
 *   apiKey?: string,
 *   cwd?: string,
 *   fetchImpl?: typeof fetch,
 * }} [options]
 */
export async function syncPostHogDashboards(options = {}) {
  const mode = options.mode ?? 'dry-run';
  const cwd = options.cwd ?? process.cwd();
  const specPath = options.specPath ?? DEFAULT_POSTHOG_SPEC_PATH;
  const spec = options.spec ?? loadDashboardSpec(specPath, cwd);

  const validation = validateDashboardSpecStructure(spec);
  if (!validation.valid) {
    throw new Error(`Invalid PostHog dashboard spec:\n- ${validation.errors.join('\n- ')}`);
  }

  const projectId =
    options.projectId ??
    (process.env.POSTHOG_PROJECT_ID ? Number(process.env.POSTHOG_PROJECT_ID) : spec.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error(`Invalid PostHog project ID: ${String(projectId)}`);
  }

  const host = normalizePostHogAppHost(
    options.host ?? process.env.POSTHOG_APP_HOST ?? process.env.POSTHOG_HOST,
    String(spec.host),
  );

  if (mode === 'dry-run') {
    const operations = buildOfflineDryRunPlan(spec);
    return {
      mode: 'dry-run',
      host,
      projectId,
      specPath,
      networkWrites: 0,
      operations,
    };
  }

  const apiKey = (options.apiKey ?? process.env.POSTHOG_PERSONAL_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new Error(
      'Missing POSTHOG_PERSONAL_API_KEY. Set POSTHOG_PERSONAL_API_KEY in your environment before running with --apply.',
    );
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Global fetch is unavailable in this Node runtime.');
  }

  const baseApi = `${host}/api/projects/${projectId}`;
  const [existingDashboards, existingInsights] = await Promise.all([
    fetchPaginatedResults(fetchImpl, `${baseApi}/dashboards/?limit=100`, apiKey),
    fetchPaginatedResults(fetchImpl, `${baseApi}/insights/?limit=100`, apiKey),
  ]);

  const operations = [];
  let networkWrites = 0;

  const preservedIds = new Set(
    /** @type {number[]} */ (
      Array.isArray(spec.preservedDashboardIds) ? spec.preservedDashboardIds : []
    ),
  );

  const managedDashboards = /** @type {Array<Record<string, unknown>>} */ (spec.dashboards ?? []);
  for (const dashboardSpec of managedDashboards) {
    const slug = String(dashboardSpec.slug);
    const name = String(dashboardSpec.name);
    const description =
      typeof dashboardSpec.description === 'string' ? dashboardSpec.description : '';
    const pinned = Boolean(dashboardSpec.pinned);
    const tags = Array.isArray(dashboardSpec.tags) ? dashboardSpec.tags : [];

    const existing = findManagedDashboard(existingDashboards, { slug, name, tags });
    let dashboardId;

    if (existing && typeof existing.id === 'number') {
      dashboardId = existing.id;
      await posthogRequest(fetchImpl, `${baseApi}/dashboards/${dashboardId}/`, {
        method: 'PATCH',
        apiKey,
        body: {
          name,
          description,
          pinned,
          tags,
          deleted: false,
        },
      });
      networkWrites += 1;
      operations.push({
        action: 'update-dashboard',
        target: 'dashboard',
        id: dashboardId,
        slug,
        name,
        pinned,
        detail: `Updated dashboard ${dashboardId} ("${name}")${pinned ? ' and pinned' : ''}`,
      });
    } else {
      const created = await posthogRequest(fetchImpl, `${baseApi}/dashboards/`, {
        method: 'POST',
        apiKey,
        body: {
          name,
          description,
          pinned,
          tags,
        },
      });
      networkWrites += 1;
      dashboardId = Number(created?.id);
      if (!Number.isInteger(dashboardId) || dashboardId <= 0) {
        throw new Error(`PostHog did not return a valid dashboard id when creating "${name}".`);
      }
      operations.push({
        action: 'create-dashboard',
        target: 'dashboard',
        id: dashboardId,
        slug,
        name,
        pinned,
        detail: `Created dashboard ${dashboardId} ("${name}")${pinned ? ' and pinned' : ''}`,
      });
    }

    const tiles = /** @type {Array<Record<string, unknown>>} */ (dashboardSpec.tiles ?? []);
    for (const tileSpec of tiles) {
      const tileSlug = String(tileSpec.slug);
      const tileName = String(tileSpec.name);
      const tileDescription = typeof tileSpec.description === 'string' ? tileSpec.description : '';
      const tileTags = Array.isArray(tileSpec.tags) ? tileSpec.tags : [];
      const existingInsight = findManagedInsight(
        existingInsights,
        { slug: tileSlug, name: tileName, tags: tileTags },
        dashboardId,
      );

      if (existingInsight && typeof existingInsight.id === 'number') {
        const insightId = existingInsight.id;
        const dashboardsList = mergeInsightDashboardIds(existingInsight.dashboards, dashboardId);
        await posthogRequest(fetchImpl, `${baseApi}/insights/${insightId}/`, {
          method: 'PATCH',
          apiKey,
          body: {
            name: tileName,
            description: tileDescription,
            tags: tileTags,
            query: tileSpec.query,
            dashboards: dashboardsList,
            saved: true,
            deleted: false,
          },
        });
        networkWrites += 1;
        operations.push({
          action: 'update-insight',
          target: 'insight',
          id: insightId,
          dashboardId,
          slug: tileSlug,
          name: tileName,
          detail: `Updated insight ${insightId} ("${tileName}") on dashboard ${dashboardId}`,
        });
      } else {
        const createdInsight = await posthogRequest(fetchImpl, `${baseApi}/insights/`, {
          method: 'POST',
          apiKey,
          body: {
            name: tileName,
            description: tileDescription,
            tags: tileTags,
            query: tileSpec.query,
            dashboards: [dashboardId],
            saved: true,
          },
        });
        networkWrites += 1;
        const insightId = Number(createdInsight?.id);
        operations.push({
          action: 'create-insight',
          target: 'insight',
          id: Number.isInteger(insightId) ? insightId : null,
          dashboardId,
          slug: tileSlug,
          name: tileName,
          detail:
            `Created insight ${Number.isInteger(insightId) ? insightId : ''} ("${tileName}") on dashboard ${dashboardId}`.replace(
              '  ',
              ' ',
            ),
        });
      }
    }
  }

  const legacyDashboards = /** @type {Array<Record<string, unknown>>} */ (
    Array.isArray(spec.legacyDashboards) ? spec.legacyDashboards : []
  );

  for (const legacy of legacyDashboards) {
    const legacyId = Number(legacy.id);
    if (preservedIds.has(legacyId)) {
      continue;
    }
    const remoteLegacy = existingDashboards.find((item) => item && item.id === legacyId);
    if (!remoteLegacy) {
      operations.push({
        action: 'skip-missing-legacy-dashboard',
        target: 'dashboard',
        id: legacyId,
        detail: `Legacy dashboard ${legacyId} not found in project ${projectId}; skipped`,
      });
      continue;
    }

    const legacyAction = String(legacy.action);
    const patchBody =
      legacyAction === 'archive' ? { pinned: false, deleted: true } : { pinned: false };

    const alreadySatisfied =
      legacyAction === 'archive'
        ? remoteLegacy.pinned === false && remoteLegacy.deleted === true
        : remoteLegacy.pinned === false;

    if (alreadySatisfied) {
      operations.push({
        action: legacyAction === 'archive' ? 'archive-dashboard-noop' : 'unpin-dashboard-noop',
        target: 'dashboard',
        id: legacyId,
        detail: `Legacy dashboard ${legacyId} already ${legacyAction === 'archive' ? 'archived' : 'unpinned'}`,
      });
      continue;
    }

    await posthogRequest(fetchImpl, `${baseApi}/dashboards/${legacyId}/`, {
      method: 'PATCH',
      apiKey,
      body: patchBody,
    });
    networkWrites += 1;
    operations.push({
      action: legacyAction === 'archive' ? 'archive-dashboard' : 'unpin-dashboard',
      target: 'dashboard',
      id: legacyId,
      detail:
        legacyAction === 'archive'
          ? `Archived and unpinned legacy dashboard ${legacyId}`
          : `Unpinned legacy dashboard ${legacyId}`,
    });
  }

  for (const preservedId of preservedIds) {
    operations.push({
      action: 'preserve-dashboard',
      target: 'dashboard',
      id: preservedId,
      detail: `Preserved dashboard ${preservedId} untouched`,
    });
  }

  return {
    mode: 'apply',
    host,
    projectId,
    specPath,
    networkWrites,
    operations,
  };
}

/**
 * Formats a sync report for stdout.
 *
 * @param {Awaited<ReturnType<typeof syncPostHogDashboards>>} report
 * @returns {string}
 */
export function formatSyncReport(report) {
  const lines = [
    `PostHog dashboard sync (${report.mode})`,
    `  Host: ${report.host}`,
    `  Project: ${report.projectId}`,
    `  Spec: ${report.specPath}`,
    `  Network writes: ${report.networkWrites}`,
    '  Operations:',
    ...report.operations.map((op) => `    - [${op.action}] ${op.detail}`),
  ];
  return `${lines.join('\n')}\n`;
}

function printUsage() {
  process.stdout.write(
    [
      'Usage: node scripts/sync-posthog-dashboards.mjs [--dry-run | --apply] [options]',
      '',
      'Options:',
      '  --dry-run            Validate spec and print planned operations (default, zero network writes)',
      '  --apply              Reconcile dashboards and insights against the PostHog REST API',
      '  --spec <path>        Path to dashboard spec JSON (default: config/posthog-dashboards.json)',
      '  --project-id <id>    Override PostHog project ID (default: POSTHOG_PROJECT_ID or spec.projectId)',
      '  --host <url>         Override PostHog app host (default: POSTHOG_APP_HOST or spec.host)',
      '  --json               Emit machine-readable JSON output',
      '  -h, --help           Show this help message',
      '',
    ].join('\n'),
  );
}

async function main() {
  try {
    const parsed = parseSyncArgs(process.argv.slice(2));
    if (parsed.help) {
      printUsage();
      process.exit(0);
    }

    const report = await syncPostHogDashboards({
      mode: parsed.mode,
      specPath: parsed.specPath,
      projectId: parsed.projectId,
      host: parsed.host,
    });

    if (parsed.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(formatSyncReport(report));
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${message}\n`);
    process.exit(1);
  }
}

const isDirectExecution =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  await main();
}
