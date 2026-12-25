/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Validation helpers for `config/posthog-dashboards.json` (R494).
 * Keeps the versioned PostHog dashboard specification strictly aligned with
 * `ANALYTICS_EVENT_CATALOG` and enforces cookieless privacy guardrails
 * (no `$pageview`, `$autocapture`, `$screen`, or person-based `RetentionQuery`).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const DEFAULT_POSTHOG_SPEC_PATH = 'config/posthog-dashboards.json';

export const FORBIDDEN_POSTHOG_EVENTS = new Set(['$pageview', '$autocapture', '$screen']);
export const FORBIDDEN_POSTHOG_QUERY_KINDS = new Set(['RetentionQuery']);
export const ALLOWED_SOURCE_QUERY_KINDS = new Set(['TrendsQuery', 'FunnelsQuery']);
export const ALLOWED_LEGACY_ACTIONS = new Set(['unpin', 'archive']);

/**
 * Explicit allowlist for server-emitted PostHog events (e.g. `@posthog/ai`
 * `$ai_generation`) and their known safe metadata properties. Kept separate
 * from frontend `ANALYTICS_EVENT_CATALOG` so client event validation stays strict.
 */
export const SERVER_ANALYTICS_EVENT_ALLOWLIST = Object.freeze({
  $ai_generation: new Set([
    'app_version',
    '$ai_is_error',
    'route',
    'reasoning_mode',
    'is_failover',
  ]),
});

/**
 * Global event-level properties allowed in tile `properties` filters (such as
 * excluding the synthetic server `distinct_id` on user-facing tiles) without
 * permitting them as arbitrary breakdown properties or relaxing catalog checks.
 */
export const ALLOWED_GLOBAL_EVENT_FILTER_PROPERTIES = new Set(['distinct_id']);

/**
 * Loads and parses the PostHog dashboard spec JSON from disk.
 *
 * @param {string} [specPath]
 * @param {string} [cwd]
 */
export function loadDashboardSpec(specPath = DEFAULT_POSTHOG_SPEC_PATH, cwd = process.cwd()) {
  const absolutePath = resolve(cwd, specPath);
  const raw = readFileSync(absolutePath, 'utf8');
  return JSON.parse(raw);
}

/**
 * Recursively collects all `kind` values found anywhere inside a query object.
 *
 * @param {unknown} node
 * @param {string[]} [out]
 * @returns {string[]}
 */
export function collectQueryKinds(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectQueryKinds(item, out);
    }
    return out;
  }
  const record = /** @type {Record<string, unknown>} */ (node);
  if (typeof record.kind === 'string') {
    out.push(record.kind);
  }
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') {
      collectQueryKinds(value, out);
    }
  }
  return out;
}

/**
 * Extracts queried event names, breakdown properties, and event property filters
 * from a tile's PostHog query object.
 *
 * @param {unknown} query
 * @returns {{
 *   sourceKind: string | null,
 *   allKinds: string[],
 *   events: string[],
 *   breakdowns: string[],
 *   eventProperties: Array<{ event: string | null, property: string }>,
 * }}
 */
export function extractTileQueryReferences(query) {
  const allKinds = collectQueryKinds(query);
  const queryObj =
    query && typeof query === 'object' ? /** @type {Record<string, unknown>} */ (query) : null;
  const source =
    queryObj && queryObj.source && typeof queryObj.source === 'object'
      ? /** @type {Record<string, unknown>} */ (queryObj.source)
      : queryObj;

  const sourceKind = source && typeof source.kind === 'string' ? source.kind : null;
  const events = [];
  const breakdowns = [];
  const eventProperties = [];

  if (source) {
    const series = Array.isArray(source.series) ? source.series : [];
    for (const item of series) {
      if (!item || typeof item !== 'object') continue;
      const entry = /** @type {Record<string, unknown>} */ (item);
      const eventName = typeof entry.event === 'string' ? entry.event : null;
      if (eventName) {
        events.push(eventName);
      }
      if (Array.isArray(entry.properties)) {
        for (const prop of entry.properties) {
          if (prop && typeof prop === 'object') {
            const propRecord = /** @type {Record<string, unknown>} */ (prop);
            if (
              typeof propRecord.key === 'string' &&
              (propRecord.type === undefined || propRecord.type === 'event')
            ) {
              eventProperties.push({ event: eventName, property: propRecord.key });
            }
          }
        }
      }
    }

    // Also scan retentionFilter targetEntity/returningEntity if present so forbidden events are caught.
    const retentionFilter =
      source.retentionFilter && typeof source.retentionFilter === 'object'
        ? /** @type {Record<string, unknown>} */ (source.retentionFilter)
        : null;
    if (retentionFilter) {
      for (const entityKey of ['targetEntity', 'returningEntity']) {
        const entity = retentionFilter[entityKey];
        if (entity && typeof entity === 'object') {
          const entityRecord = /** @type {Record<string, unknown>} */ (entity);
          if (typeof entityRecord.id === 'string') {
            events.push(entityRecord.id);
          }
        }
      }
    }

    const breakdownFilter =
      source.breakdownFilter && typeof source.breakdownFilter === 'object'
        ? /** @type {Record<string, unknown>} */ (source.breakdownFilter)
        : null;
    if (breakdownFilter) {
      if (Array.isArray(breakdownFilter.breakdowns)) {
        for (const entry of breakdownFilter.breakdowns) {
          if (entry && typeof entry === 'object') {
            const breakdownRecord = /** @type {Record<string, unknown>} */ (entry);
            if (typeof breakdownRecord.property === 'string') {
              breakdowns.push(breakdownRecord.property);
            }
          }
        }
      }
      if (typeof breakdownFilter.breakdown === 'string') {
        breakdowns.push(breakdownFilter.breakdown);
      } else if (Array.isArray(breakdownFilter.breakdown)) {
        for (const prop of breakdownFilter.breakdown) {
          if (typeof prop === 'string') {
            breakdowns.push(prop);
          }
        }
      }
    }

    if (Array.isArray(source.properties)) {
      for (const prop of source.properties) {
        if (prop && typeof prop === 'object') {
          const propRecord = /** @type {Record<string, unknown>} */ (prop);
          if (
            typeof propRecord.key === 'string' &&
            (propRecord.type === undefined || propRecord.type === 'event')
          ) {
            eventProperties.push({ event: null, property: propRecord.key });
          }
        }
      }
    }
  }

  return { sourceKind, allKinds, events, breakdowns, eventProperties };
}

/**
 * Validates the structural and cookieless privacy invariants of a dashboard spec.
 *
 * @param {unknown} spec
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateDashboardSpecStructure(spec) {
  const errors = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { valid: false, errors: ['Spec root must be a JSON object.'] };
  }

  const root = /** @type {Record<string, unknown>} */ (spec);

  if (typeof root.host !== 'string' || !/^https:\/\/[^/\s]+/i.test(root.host.trim())) {
    errors.push('Spec must specify a valid HTTPS `host` (e.g. "https://eu.posthog.com").');
  }

  if (
    typeof root.projectId !== 'number' ||
    !Number.isInteger(root.projectId) ||
    root.projectId <= 0
  ) {
    errors.push('Spec must specify a positive integer `projectId`.');
  }

  const preservedIds = new Set();
  if (root.preservedDashboardIds !== undefined) {
    if (!Array.isArray(root.preservedDashboardIds)) {
      errors.push('`preservedDashboardIds` must be an array of positive integers when provided.');
    } else {
      for (const id of root.preservedDashboardIds) {
        if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
          errors.push(`Invalid preserved dashboard id: ${String(id)}.`);
        } else {
          preservedIds.add(id);
        }
      }
    }
  }

  if (root.legacyDashboards !== undefined) {
    if (!Array.isArray(root.legacyDashboards)) {
      errors.push('`legacyDashboards` must be an array when provided.');
    } else {
      for (const entry of root.legacyDashboards) {
        if (!entry || typeof entry !== 'object') {
          errors.push('Each `legacyDashboards` entry must be an object.');
          continue;
        }
        const legacy = /** @type {Record<string, unknown>} */ (entry);
        if (typeof legacy.id !== 'number' || !Number.isInteger(legacy.id) || legacy.id <= 0) {
          errors.push(`Invalid legacy dashboard id: ${String(legacy.id)}.`);
        } else if (preservedIds.has(legacy.id)) {
          errors.push(
            `Legacy dashboard ${legacy.id} conflicts with \`preservedDashboardIds\` and must not be modified.`,
          );
        }
        if (typeof legacy.action !== 'string' || !ALLOWED_LEGACY_ACTIONS.has(legacy.action)) {
          errors.push(
            `Legacy dashboard ${String(legacy.id)} has invalid action "${String(legacy.action)}" (expected "unpin" or "archive").`,
          );
        }
      }
    }
  }

  if (root.unplottedEvents !== undefined) {
    if (
      !root.unplottedEvents ||
      typeof root.unplottedEvents !== 'object' ||
      Array.isArray(root.unplottedEvents)
    ) {
      errors.push(
        '`unplottedEvents` must be a JSON object mapping event names to non-empty reason strings when provided.',
      );
    } else {
      for (const [eventName, reason] of Object.entries(
        /** @type {Record<string, unknown>} */ (root.unplottedEvents),
      )) {
        if (!eventName.trim()) {
          errors.push('`unplottedEvents` must not contain empty event names.');
        }
        if (typeof reason !== 'string' || !reason.trim()) {
          errors.push(
            `\`unplottedEvents.${eventName}\` must specify a non-empty reason string explaining why the event is intentionally unplotted.`,
          );
        }
      }
    }
  }

  if (!Array.isArray(root.dashboards) || root.dashboards.length === 0) {
    errors.push('Spec must define at least one managed dashboard in `dashboards`.');
    return { valid: errors.length === 0, errors };
  }

  const seenDashboardSlugs = new Set();
  const seenTileSlugs = new Set();

  for (const dashboardRaw of root.dashboards) {
    if (!dashboardRaw || typeof dashboardRaw !== 'object') {
      errors.push('Every entry in `dashboards` must be an object.');
      continue;
    }
    const dashboard = /** @type {Record<string, unknown>} */ (dashboardRaw);
    const dashSlug = typeof dashboard.slug === 'string' ? dashboard.slug.trim() : '';
    const dashName = typeof dashboard.name === 'string' ? dashboard.name.trim() : '';

    if (!dashSlug) {
      errors.push('Managed dashboard is missing a non-empty `slug`.');
    } else if (seenDashboardSlugs.has(dashSlug)) {
      errors.push(`Duplicate managed dashboard slug "${dashSlug}".`);
    } else {
      seenDashboardSlugs.add(dashSlug);
    }

    if (!dashName) {
      errors.push(
        `Managed dashboard "${dashSlug || '<unnamed>'}" is missing a non-empty \`name\`.`,
      );
    }

    const dashTags = Array.isArray(dashboard.tags) ? dashboard.tags : [];
    const expectedDashTag = `fm27-dashboard:${dashSlug}`;
    if (dashSlug && !dashTags.includes(expectedDashTag)) {
      errors.push(
        `Managed dashboard "${dashSlug}" must include stable tag "${expectedDashTag}" in \`tags\`.`,
      );
    }

    if (!Array.isArray(dashboard.tiles) || dashboard.tiles.length === 0) {
      errors.push(`Managed dashboard "${dashSlug || dashName}" must define at least one tile.`);
      continue;
    }

    for (const tileRaw of dashboard.tiles) {
      if (!tileRaw || typeof tileRaw !== 'object') {
        errors.push(`Dashboard "${dashSlug}" contains a non-object tile.`);
        continue;
      }
      const tile = /** @type {Record<string, unknown>} */ (tileRaw);
      const tileSlug = typeof tile.slug === 'string' ? tile.slug.trim() : '';
      const tileName = typeof tile.name === 'string' ? tile.name.trim() : '';
      const tileLabel = tileSlug || tileName || '<unnamed tile>';

      if (!tileSlug) {
        errors.push(`Tile "${tileLabel}" in dashboard "${dashSlug}" is missing a \`slug\`.`);
      } else if (seenTileSlugs.has(tileSlug)) {
        errors.push(`Duplicate tile slug "${tileSlug}".`);
      } else {
        seenTileSlugs.add(tileSlug);
      }

      if (!tileName) {
        errors.push(`Tile "${tileLabel}" in dashboard "${dashSlug}" is missing a \`name\`.`);
      }

      const tileTags = Array.isArray(tile.tags) ? tile.tags : [];
      const expectedTileTag = `fm27-tile:${tileSlug}`;
      if (tileSlug && !tileTags.includes(expectedTileTag)) {
        errors.push(`Tile "${tileSlug}" must include stable tag "${expectedTileTag}" in \`tags\`.`);
      }

      const refs = extractTileQueryReferences(tile.query);

      for (const kind of refs.allKinds) {
        if (FORBIDDEN_POSTHOG_QUERY_KINDS.has(kind)) {
          errors.push(
            `Tile "${tileLabel}" uses forbidden person-based query kind "${kind}" (incompatible with cookieless person_profiles: 'never').`,
          );
        }
      }

      if (!refs.sourceKind || !ALLOWED_SOURCE_QUERY_KINDS.has(refs.sourceKind)) {
        errors.push(
          `Tile "${tileLabel}" must use an allowed source query kind (${Array.from(ALLOWED_SOURCE_QUERY_KINDS).join(', ')}), found "${String(refs.sourceKind)}".`,
        );
      }

      if (refs.events.length === 0) {
        errors.push(`Tile "${tileLabel}" must query at least one event in \`series\`.`);
      }

      for (const eventName of refs.events) {
        if (FORBIDDEN_POSTHOG_EVENTS.has(eventName)) {
          errors.push(
            `Tile "${tileLabel}" queries forbidden disabled cookieless event "${eventName}".`,
          );
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validates the dashboard spec structurally AND against `ANALYTICS_EVENT_CATALOG`.
 *
 * @param {unknown} spec
 * @param {Readonly<Record<string, Readonly<Record<string, unknown>>>>} catalog
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateDashboardSpecAgainstCatalog(spec, catalog) {
  const structure = validateDashboardSpecStructure(spec);
  const errors = [...structure.errors];

  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return { valid: false, errors };
  }

  const root = /** @type {Record<string, unknown>} */ (spec);
  const dashboards = Array.isArray(root.dashboards) ? root.dashboards : [];
  const plottedEvents = new Set();

  for (const dashboardRaw of dashboards) {
    if (!dashboardRaw || typeof dashboardRaw !== 'object') continue;
    const dashboard = /** @type {Record<string, unknown>} */ (dashboardRaw);
    const tiles = Array.isArray(dashboard.tiles) ? dashboard.tiles : [];

    for (const tileRaw of tiles) {
      if (!tileRaw || typeof tileRaw !== 'object') continue;
      const tile = /** @type {Record<string, unknown>} */ (tileRaw);
      const tileLabel =
        (typeof tile.slug === 'string' && tile.slug.trim()) ||
        (typeof tile.name === 'string' && tile.name.trim()) ||
        '<unnamed tile>';
      const refs = extractTileQueryReferences(tile.query);

      for (const eventName of refs.events) {
        if (FORBIDDEN_POSTHOG_EVENTS.has(eventName)) {
          continue; // Already reported by structural check.
        }
        if (Object.hasOwn(catalog, eventName)) {
          plottedEvents.add(eventName);
        } else if (!Object.hasOwn(SERVER_ANALYTICS_EVENT_ALLOWLIST, eventName)) {
          errors.push(
            `Tile "${tileLabel}" references unknown event "${eventName}" not present in ANALYTICS_EVENT_CATALOG.`,
          );
        }
      }

      const breakdownTargetEvents =
        refs.sourceKind === 'FunnelsQuery' ? refs.events.slice(0, 1) : refs.events;
      for (const breakdownProp of refs.breakdowns) {
        if (breakdownTargetEvents.length === 0) continue;
        for (const eventName of breakdownTargetEvents) {
          if (Object.hasOwn(catalog, eventName)) {
            const schema = catalog[eventName];
            if (!schema || !Object.hasOwn(schema, breakdownProp)) {
              errors.push(
                `Tile "${tileLabel}" breaks down event "${eventName}" by unknown property "${breakdownProp}" not present in ANALYTICS_EVENT_CATALOG.${eventName}.`,
              );
            }
          } else if (Object.hasOwn(SERVER_ANALYTICS_EVENT_ALLOWLIST, eventName)) {
            const allowedServerProps =
              SERVER_ANALYTICS_EVENT_ALLOWLIST[
                /** @type {keyof typeof SERVER_ANALYTICS_EVENT_ALLOWLIST} */ (eventName)
              ];
            if (!allowedServerProps.has(breakdownProp)) {
              errors.push(
                `Tile "${tileLabel}" breaks down server event "${eventName}" by unknown property "${breakdownProp}" not present in SERVER_ANALYTICS_EVENT_ALLOWLIST.${eventName}.`,
              );
            }
          }
        }
      }

      for (const filterRef of refs.eventProperties) {
        if (ALLOWED_GLOBAL_EVENT_FILTER_PROPERTIES.has(filterRef.property)) {
          continue;
        }
        const targetEvents = filterRef.event ? [filterRef.event] : refs.events;
        for (const eventName of targetEvents) {
          if (Object.hasOwn(catalog, eventName)) {
            const schema = catalog[eventName];
            if (!schema || !Object.hasOwn(schema, filterRef.property)) {
              errors.push(
                `Tile "${tileLabel}" filters event "${eventName}" by unknown property "${filterRef.property}" not present in ANALYTICS_EVENT_CATALOG.${eventName}.`,
              );
            }
          } else if (Object.hasOwn(SERVER_ANALYTICS_EVENT_ALLOWLIST, eventName)) {
            const allowedServerProps =
              SERVER_ANALYTICS_EVENT_ALLOWLIST[
                /** @type {keyof typeof SERVER_ANALYTICS_EVENT_ALLOWLIST} */ (eventName)
              ];
            if (!allowedServerProps.has(filterRef.property)) {
              errors.push(
                `Tile "${tileLabel}" filters server event "${eventName}" by unknown property "${filterRef.property}" not present in SERVER_ANALYTICS_EVENT_ALLOWLIST.${eventName}.`,
              );
            }
          }
        }
      }
    }
  }

  const allowlistedEvents = new Set();
  if (
    root.unplottedEvents &&
    typeof root.unplottedEvents === 'object' &&
    !Array.isArray(root.unplottedEvents)
  ) {
    for (const eventName of Object.keys(
      /** @type {Record<string, unknown>} */ (root.unplottedEvents),
    )) {
      allowlistedEvents.add(eventName);
      if (!Object.hasOwn(catalog, eventName)) {
        errors.push(
          `\`unplottedEvents\` references unknown event "${eventName}" not present in ANALYTICS_EVENT_CATALOG.`,
        );
      }
      if (plottedEvents.has(eventName)) {
        errors.push(
          `Event "${eventName}" is both plotted on a managed tile and listed in \`unplottedEvents\`. Remove it from \`unplottedEvents\`.`,
        );
      }
    }
  }

  for (const catalogEvent of Object.keys(catalog)) {
    if (!plottedEvents.has(catalogEvent) && !allowlistedEvents.has(catalogEvent)) {
      errors.push(
        `Catalog event "${catalogEvent}" is neither plotted on a managed dashboard tile nor listed in \`unplottedEvents\`.`,
      );
    }
  }

  return { valid: errors.length === 0, errors };
}
