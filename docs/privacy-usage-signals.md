# Privacy-friendly usage signals

R46 adds first-party usage signals so the next roadmap item can be chosen from
how the app is used rather than from guesswork. The signal is deliberately
small and contains no save data.

## What is sent

The browser and server share one allow list in `src/types/usageSignals.ts`:

| Field | Values |
| --- | --- |
| `name` | `section_view`, `feature_open` |
| `section` | `hub`, `mobile_home`, `squad`, `tactics`, `transfers`, `matches`, `staff`, `setpieces` |
| `feature` | `analyst_prompt`, `save_import`, `squad_view_import`, `backup_export`, `backup_restore`, `share_open`, `knowledge_base_open`, `command_palette_open`, `calibration_open`, `player_detail_open`, `staff_detail_open`, `scout_target_detail_open`, `find_similar_replacements_open`, `mobile_more_open` |
| `transport` | `phone`, `server` (only with `save_import`) |
| `appVersion` | a short version string such as `1.0.0` |
| `receivedAtIso` | set by the server, never trusted from the browser |

A section event is sent when the visible section changes. A feature event is
sent when one of the listed actions is used. The `save_import` event says only
whether the save was decoded on the phone or by the server; it does not carry a
file name, club, date, player or save payload.

## What is never sent (background usage signals & error reports)

The following are never sent by background usage signals, page speed metrics, or
automatic error reports:

- No club, player, staff, contract, wage, transfer or match values.
- No `.fm` file, decoded payload, save fingerprint or file name.
- No Analyst prompt, response, report or chat history.
- No cookie, GeoIP location, device id, device model, session id, window id,
  account, email, IP-address field, user agent, referrer, route with a query
  string or timestamp from the browser. Automatic error reports strip
  `userAgent` and client `createdAtIso` before leaving the browser, and the
  server records its own `createdAtIso` while omitting `userAgent`. Optional
  PostHog analytics additionally suppresses GeoIP enrichment
  (`$geoip_disable: true`), disables client performance/web-vitals capture
  (`capture_performance: false`) and external dependency loading
  (`disable_external_dependency_loading: true`), and strips `$raw_user_agent`,
  `$device_model`, `$device_id`, `$session_id`, `$window_id`, `$ip`,
  `$timezone`, `$timezone_offset`, `$browser_language`,
  `$browser_language_prefix`, `$referrer`, `$referring_domain`,
  `$session_entry_referrer`, `$session_entry_referring_domain`,
  `$initial_referrer`, `$initial_referring_domain`, and `$geoip_*` fields via
  `property_denylist` and `before_send` while retaining
  only a tab-scoped anonymous `sessionStorage` `distinct_id` for in-tab
  funnels. Manual **Copy Error Report** keeps local timestamp and browser
  string in memory so you can review and share them deliberately. The host
  still sees the connection, as any web server does; that address is not copied
  into the event or the app's log line.
- No session recordings, heatmaps, DOM autocapture, person profiles, or
  advertising scripts.

Explicit user-initiated features are separate: **AI Analyst** sends your prompt
and compact tactical summary only when you ask a question, and optional **Server
Decode** uploads your `.fm` file only when you choose server decoding.

## Optional cookieless PostHog, Sentry, and Speed Insights

Builds that configure `VITE_POSTHOG_KEY` or `VITE_SENTRY_DSN` dynamically load
optional third-party telemetry in `src/utils/telemetry.ts` only while
`isUsageSignalsEnabled()` is `true`:

- **PostHog (`VITE_POSTHOG_KEY`):** initialized strictly cookieless with
  tab-scoped `sessionStorage` persistence (`persistence: 'sessionStorage'`,
  `person_profiles: 'never'`, `autocapture: false`, `capture_pageview: false`,
  `capture_pageleave: false`, `capture_performance: false`,
  `enable_heatmaps: false`, `disable_session_recording: true`,
  `disable_external_dependency_loading: true`, `advanced_disable_flags: true`,
  `advanced_disable_feature_flags: true`, `advanced_disable_decide: true`, and a strict `property_denylist`
  blocking `$raw_user_agent`, `$device_model`, `$device_id`, `$session_id`,
  `$window_id`, `$ip`, `$timezone`, `$timezone_offset`, `$browser_language`,
  `$browser_language_prefix`, `$referrer`, `$referring_domain`,
  `$session_entry_referrer`, `$session_entry_referring_domain`,
  `$initial_referrer`, `$initial_referring_domain`, `$browser_version`,
  `$os_version`, `$screen_*`, `$viewport_*`, `$device_type`, and `$geoip_*`
  fields) via the no-external
  bundle (`posthog-js/dist/module.no-external`) so in-tab reloads and PWA
  updates preserve a single anonymous tab `distinct_id` without cookies,
  `localStorage` identity, or cross-tab/cross-session tracking. The
  `before_send` privacy filter (`filterPostHogEventForPrivacy`) injects
  `$geoip_disable: true` on every allowed event and strips `$raw_user_agent`,
  `$device_model`, `$device_id`, `$session_id`, `$window_id`, `$ip`,
  `$timezone`, `$timezone_offset`, `$browser_language`,
  `$browser_language_prefix`, `$referrer`, `$referring_domain`,
  `$session_entry_referrer`, `$session_entry_referring_domain`,
  `$initial_referrer`, `$initial_referring_domain`, and any
  `$geoip_*` keys before events leave the browser. Only explicit allowlisted
  events passed to `captureEvent()` are sent (including a single tab-scoped
  `session_started` event deduplicated via `fm27_session_started_v1` in
  `sessionStorage` with coarse on-device return buckets — `is_returning_user`,
  `has_existing_save`, `days_since_last_visit_bucket`,
  `days_since_first_visit_bucket`, `save_sync_count_bucket`, and
  `is_pwa_standalone` — plus
  `is_repeat_sync`, `is_cache_hit`, and `from_demo` booleans on
  `fm_save_imported`, plus strict enum-only crash signals
  `client_crash_boundary_hit` (`error_kind`, `boundary_mode`, optional
  `section`) and `client_runtime_error_captured` (`error_kind`, `source`,
  optional `section`), where `error_kind` is bucketed strictly into
  `chunk_load_error`, `react_render_error`, or `runtime_error` with
  `capture_exceptions: false` so raw error messages, stack traces, and
  filenames never enter PostHog, plus strict enum-only recovery signals
  `client_crash_recovery_action` (`action`, `boundary_mode`, `is_demo_mode`,
  optional `copy_succeeded`, optional `section`) and
  `inline_error_banner_action` (`action`, `surface`, `has_technical_details`,
  optional `expanded`, optional `section`), plus strict allowlisted workflow
  engagement signals such as `season_recap_turning_points_interacted`
  (`action`, `active_flip_count`, optional `match_rank`, `zone_changed`) and
  `league_match_evidence_interacted` (`action`, `filter`, `club_role`,
  `source`), transfer-decision and rival-scouting signals
  (`transfer_decision_queue_toggled`, `transfer_decision_action_clicked`,
  `positional_depth_item_clicked`, `rival_squad_filtered`,
  `rival_squad_action_clicked`), and tactics sandbox, preset, cover-sheet, and
  export signals (`tactics_sandbox_toggled`, `tactics_sandbox_draft_committed`,
  `tactics_sandbox_draft_discarded`, `tactics_preset_renamed`,
  `tactics_preset_duplicated`, `tactics_cover_sheet_opened`,
  `tactics_cover_sheet_action`, `tactics_export_opened`) with zero club,
  opponent, player, preset-name, search-text, fixture, or scoreline fields,
  all gated on
  `isUsageSignalsEnabled()` and suppressed completely when Usage signals are
  turned off, browser DNT/GPC is active, or a `?share=` read-only link is open),
  and toggling Usage signals off immediately calls
  `posthog.opt_out_capturing()` and clears tab-scoped PostHog and
  `fm27_session_started_v1` `sessionStorage` state. To compute those coarse
  buckets without cookies or identifiers, `src/utils/returnSignals.ts` stores
  only coarse UTC calendar dates (first visit day, last visit day) and an
  integer save-sync count in `localStorage` under `fm27_return_signals_v1`
  while `isUsageSignalsEnabled()` is `true` and outside `?share=` sessions; raw
  dates and counts never leave the browser, and turning Usage signals off,
  active browser DNT/GPC opt-out, or **Clear all data** immediately deletes
  `fm27_return_signals_v1` and clears tab `sessionStorage` analytics keys
  without touching save data, tactical plans, or other settings.
- **Sentry (`VITE_SENTRY_DSN`):** initialized with `sendDefaultPii: false`,
  DOM breadcrumbs disabled (`breadcrumbsIntegration({ dom: false })`), and
  default global error handlers disabled
  (`globalHandlersIntegration({ onerror: false, onunhandledrejection: false })`
  so `src/utils/errorReport.ts` is the sole global error reporter with sanitized
  `scope` and `tab` tags), gated on `isUsageSignalsEnabled()`. As defense in
  depth, `scrubSentryEvent` also drops any `ui.*` or `type: "user"` breadcrumbs
  before events leave the browser so interactive `aria-label` attributes never
  leak club or player names. When Usage signals are off or browser
  DNT/GPC is active, Sentry is never loaded or initialized; if Usage signals
  are turned off after initialization, the active Sentry client is immediately
  disabled (`enabled = false`) so zero errors or spans leave the browser, and
  re-enabled in place (`enabled = true`) if turned back on without duplicating
  integrations.
- **Vercel Speed Insights (`@vercel/speed-insights/react`):** dynamically
  imported and mounted by `src/components/GatedSpeedInsights.tsx` only after
  full Hub entry (`hubEntered`) and while `isUsageSignalsEnabled()` is `true`.
  Subscribing to `subscribeUsageSignalsPreference()` unmounts `SpeedInsights`
  immediately when Usage signals are turned off.

Unconfigured builds (when `VITE_*` variables are unset) and opted-out or
`?share=` read-only sessions perform zero third-party telemetry imports and zero
background network requests.

## Opt-out & AI session headers and server observability

All API requests sent through `hubAuthFetch()` (`src/utils/hubAuth.ts`) enforce
the unified privacy preference on the wire:

- **`x-fm27-telemetry-opt-out: 1`:** attached whenever `isUsageSignalsEnabled()`
  is `false` (including when browser DNT or GPC is active), and resets any
  in-memory ephemeral tab session token to `null`. Server routes honor
  `x-fm27-telemetry-opt-out: 1`, `Sec-GPC: 1`, and `DNT: 1` via
  `isTelemetryOptOutRequest()` (`server/aiObservability.ts`).
- **`x-fm27-session-id` (AI Analyst routes only):** when Usage signals are
  enabled, `hubAuthFetch()` generates one random in-memory-only per-tab UUID
  (never written to cookies, `localStorage`, or `sessionStorage`) and attaches
  it **only** to the three AI Analyst endpoints (`/api/fm27/tactical-chat`,
  `/api/fm27/match-debrief`, and `/api/fm27/journey-report`). All non-AI
  endpoints — including background `POST /api/fm27/usage`, automatic
  `POST /api/fm27/client-error`, `/api/fm27/decode-save/*`, and `/api/health` —
  never mint or transmit `x-fm27-session-id` (and any caller-supplied
  `x-fm27-session-id` header is stripped before sending).

Optional server-side observability modules reuse the same opt-out and privacy
guardrails when configured on the host:

- **PostHog AI Observability (`server/aiObservability.ts`):** wraps Gemini calls
  with `PostHogGoogleGenAI` using forced `privacyMode: true` (prompt and
  response bodies are never sent to PostHog), fixed server-level
  `DEFAULT_AI_DISTINCT_ID`, and validated `$ai_session_id` from
  `extractValidatedSessionId()` on the three AI Analyst routes. When a request
  is opted out, the server bypasses `PostHogGoogleGenAI` and invokes a plain
  `GoogleGenAI` client directly.
- **PostHog OTLP Logs (`server/posthogLogs.ts`):** uses a dedicated, lazy
  OpenTelemetry `LoggerProvider` (not attached to `console`) to emit structured
  operational logs (such as AI model failover events and server save decode
  rejections) with safe metadata only, suppressing logs for opted-out requests.
- **Server Sentry (`server/sentryObservability.ts`):** initializes `@sentry/node`
  with `sendDefaultPii: false`, gates trace sampling (`tracesSampler`),
  `beforeSend`, `beforeSendTransaction`, and Express error middleware on
  `isTelemetryOptOutRequest()` (failing closed on errors and ignoring
  `parentSampled: true` for opted-out requests), scrubs events, transactions,
  and spans via `scrubSentryEvent` / `scrubSentrySpan` (failing closed on
  scrubber errors), and alerts on server 5xx failures plus explicitly flagged
  upstream Gemini HTTP 429 quota failures while excluding generic 4xx client
  errors.

### Managed PostHog dashboards (EU project `401618`)

Because client-side PostHog runs strictly cookieless with `autocapture: false`,
`capture_pageview: false`, `capture_pageleave: false`, and
`person_profiles: 'never'`, PostHog's default starter dashboard (`1215017`,
querying `$pageview`, `$autocapture`, and `$screen`) and person-based
`RetentionQuery` tiles always read zero.

Instead, the product dashboard is version-controlled in
`config/posthog-dashboards.json` and reconciled idempotently by
`scripts/sync-posthog-dashboards.mjs`:

- **Dry-run (default, zero network writes):**
  ```bash
  npm run posthog:sync
  # or explicitly:
  node scripts/sync-posthog-dashboards.mjs --dry-run
  ```
- **Apply to PostHog EU project `401618`:**
  ```bash
  POSTHOG_PERSONAL_API_KEY=phx_... POSTHOG_PROJECT_ID=401618 npm run posthog:sync -- --apply
  ```
  - `POSTHOG_PERSONAL_API_KEY` — personal API key with dashboard and insight
    write access (CLI-only; never commit secrets to the repository or set in
    browser/client bundles).
  - `POSTHOG_PROJECT_ID` — target PostHog project ID (defaults to `401618` from
    `config/posthog-dashboards.json`).
  - `POSTHOG_APP_HOST` — optional REST API origin override (defaults to
    `https://eu.posthog.com`).

Applying the spec creates or updates the managed **FM27 Activation & Retention**
dashboard and its tiles in place (covering activation funnels, import
reliability and failure reasons, squad view activation breakdowns, demo club
conversion, cookieless return buckets, repeat syncs, PWA adoption, share-link
conversions, and core navigation) using stable metadata tags (`fm27-managed`,
`fm27-dashboard:*`, `fm27-tile:*`), pins it as the default dashboard, unpins
starter dashboard `1215017`, and preserves dashboard `1215047` untouched. Unit
tests (`src/utils/posthogDashboards.test.ts`) validate every event and breakdown
property against `ANALYTICS_EVENT_CATALOG` and never perform mutating API calls
during `npm test` or CI.

#### Automated GitHub Actions sync and manual dispatch runbook

`.github/workflows/posthog-dashboard-sync.yml` keeps PostHog EU project `401618`
in sync automatically:

- **Automatic trigger:** Runs on `push` to `main` whenever
  `config/posthog-dashboards.json`, `scripts/sync-posthog-dashboards.mjs`,
  `scripts/lib/posthog-dashboard-spec.mjs`, or
  `.github/workflows/posthog-dashboard-sync.yml` changes.
- **Always dry-run first:** Every run executes `npm run posthog:sync -- --dry-run`
  and writes the planned operations to `GITHUB_STEP_SUMMARY`.
- **Secret-gated apply:** Runs `npm run posthog:sync -- --apply` only when
  `POSTHOG_PERSONAL_API_KEY` is configured in repository secrets (and
  `dry_run` is `false` on manual dispatches). On forks or repositories without
  the secret, `--apply` is skipped cleanly with exit code `0`.

**GitHub Actions secret setup (one-time):**

1. In PostHog EU (`https://eu.posthog.com`), create a personal API key (`phx_...`)
   scoped for dashboard and insight write access on project `401618`.
2. In GitHub, open **Settings -> Secrets and variables -> Actions -> Secrets**
   and add a repository secret named `POSTHOG_PERSONAL_API_KEY` containing that
   key. Never commit the key to the repository or expose it to Vite/browser
   bundles.
3. Optional: add repository variables `POSTHOG_PROJECT_ID` (defaults to `401618`)
   or `POSTHOG_APP_HOST` (defaults to `https://eu.posthog.com`) under
   **Settings -> Secrets and variables -> Actions -> Variables** if targeting a
   different project or host.

**Manual dispatch runbook:**

1. Open **Actions -> PostHog Dashboard Sync -> Run workflow** on `main`.
2. Keep `dry_run` checked (`true`, default) to preview planned operations without
   network writes, or uncheck `dry_run` (`false`) to reconcile PostHog EU project
   `401618` immediately.
3. Inspect the workflow **Summary** (`GITHUB_STEP_SUMMARY`) to verify created/updated
   tiles, pinned managed dashboard, unpinned starter dashboard `1215017`, and
   preserved dashboard `1215047`.

The first-party error report (`POST /api/fm27/client-error`) follows the same
unified privacy gate. `sendErrorReport()` in `src/utils/errorReport.ts` checks
for inactive `?share=` share-link mode and `isUsageSignalsEnabled()` (including
browser DNT/GPC) before posting, and strips `userAgent` and client
`createdAtIso` from the automatic outbound payload (the server stamps its own
`createdAtIso` and omits `userAgent` in `buildClientErrorEvent()`).
`installDeferredGlobalErrorReporting()` in
`src/main.tsx` is deferred into `activateHubRuntime()` so `?share=` read-only
views never register outbound global error listeners. If a stale deploy causes
the deferred `lazy-error-recovery` chunk (`AppErrorBoundaryFallback` or
`errorReport.ts`) to reject at crash time, a minimal inline fallback in
`src/components/AppErrorBoundary.tsx` and `src/main.tsx` verifies inactive
`?share=` mode, `localStorage` key `fm27_usage_signals_v1`, and inactive
browser DNT/GPC before posting a minimal redacted payload to
`POST /api/fm27/client-error` (`keepalive: true`, omitting `userAgent` and
`createdAtIso`). When outbound reporting is
off, local `rememberLastErrorReport()` and manual `copyErrorReport()` remain
available with local timestamp and browser diagnostics so users can still copy
redacted diagnostics deliberately. Reports are redacted
before they leave the browser and again on the server; they add the current
section name (for example `matches`) so an error can be placed on a screen
without collecting the screen's data. See `docs/security-review.md`.

## How it is sent

`src/utils/usageSignals.ts` keeps a small in-memory queue. It sends at most 20
events, waits about five seconds, and also flushes when the page is hidden or
closed. First-party usage signals write only the on/off preference to
`localStorage`; optional return-bucket metadata (`fm27_return_signals_v1`)
stores only coarse UTC calendar dates and an integer save-sync count locally
while usage signals are enabled and is deleted immediately on opt-out, when
browser DNT/GPC is active, or by **Clear all data**.

The endpoint is `POST /api/fm27/usage`. The server validates the version, name
and every value again with `server/usageSignals.ts`, drops unknown fields, and
logs one line per accepted event:

```
[FM27 usage] {"type":"usage","v":1,"name":"feature_open","feature":"save_import","transport":"phone","receivedAtIso":"…","appVersion":"1.0.0"}
```

The endpoint is behind the same optional `HUB_ACCESS_TOKEN` and rate limiter as
the rest of `/api/fm27`. It accepts 1–20 events and a body of at most 8 KB.

## How to read the numbers

The server keeps aggregate counters for the life of the process:

```
curl https://<your-host>/api/fm27/usage-summary
# with a token:
curl -H "x-hub-access-token: $HUB_ACCESS_TOKEN" https://<your-host>/api/fm27/usage-summary
```

The response contains `startedAtIso`, `total`, `byName`, `bySection`,
`byFeature` and `byTransport`, and never the raw events. The counters reset on
each Render deploy or restart, so they answer "since this deploy". For a longer
window, filter the host's logs for `[FM27 usage]` and count them in a
spreadsheet. No extra database or paid service is involved.

This is intentional: a durable analytics store would add a data-retention
decision, a new dependency and a new privacy surface for a one-person app. If
the logs become too short-lived, the next step is a deliberate choice of sink,
not a silent third-party tag.

## Turning it off

Usage signals are on by default because they carry no personal data. They are
off automatically when the browser sends either:

- `navigator.globalPrivacyControl === true` (Global Privacy Control), or
- `navigator.doNotTrack === '1'` / `window.doNotTrack === '1'` (Do Not Track).

The user can also turn them off on the device:

- desktop: **Privacy** button in the top header → **Usage signals** switch, or
  Command palette (`Ctrl/Cmd+K`) → “Usage signals: On” → select it;
- mobile: **More** sheet → **Privacy** row → **Usage signals** switch.

The choice is stored in `localStorage` under `fm27_usage_signals_v1`. Turning it
off (or having browser DNT/GPC active) clears anything already queued,
immediately deletes `fm27_return_signals_v1` from `localStorage` (without
affecting save data, tactical plans, or other settings), unmounts
`SpeedInsights` immediately, calls `posthog.opt_out_capturing()` when PostHog
is active, halts optional Sentry and PostHog initialization, suppresses
automatic `POST /api/fm27/client-error` reports, and sends nothing further. Because the preference is local, it is per
browser profile and survives a reload. Clearing site data turns the signal back
on unless the browser also sends a privacy signal.

## Files and tests

- `src/types/usageSignals.ts` — the shared allow list.
- `src/utils/usageSignals.ts` — the queue, sender, preference and lifecycle.
- `src/utils/usageSignals.test.ts` — allow list, opt-out, DNT/GPC, batching,
  queue clearing and subscriber notification.
- `src/utils/telemetry.ts` — cookieless tab-scoped `sessionStorage` PostHog
  initialization and opt-out-gated Sentry initialization.
- `src/utils/telemetry.test.ts` — PostHog cookieless options and Sentry opt-out
  gating tests.
- `config/posthog-dashboards.json` — version-controlled PostHog EU dashboard
  specification validated against `ANALYTICS_EVENT_CATALOG`.
- `scripts/sync-posthog-dashboards.mjs` — idempotent PostHog EU dashboard sync
  CLI (`--dry-run` default with zero network writes; `--apply` to reconcile).
- `.github/workflows/posthog-dashboard-sync.yml` — automated GitHub Actions
  workflow running `--dry-run` on every run and secret-gated `--apply` on pushes
  to `main` or manual `workflow_dispatch`.
- `src/utils/posthogDashboards.test.ts` — validates every queried event and
  breakdown property against `ANALYTICS_EVENT_CATALOG` and rejects disabled
  cookieless events or person-based `RetentionQuery` definitions.
- `src/utils/privacyCopy.ts` — centralized plain-language privacy disclosure
  copy shared across desktop and mobile surfaces.
- `src/utils/hubAuth.ts` — attaches `x-hub-access-token`, propagates
  `x-fm27-telemetry-opt-out: 1` when opted out, and scopes ephemeral
  `x-fm27-session-id` strictly to the three AI Analyst routes.
- `src/utils/hubAuth.test.ts` — opt-out header, AI-route-only session header
  scoping, and non-AI header stripping tests.
- `server/aiObservability.ts` — PostHog AI Observability wrapper with forced
  `privacyMode: true`, validated `$ai_session_id`, and per-request opt-out
  bypass.
- `server/posthogLogs.ts` — dedicated PostHog OTLP operational log emitter
  suppressed for opted-out sessions.
- `server/sentryObservability.ts` — server-side Sentry initialization with
  `sendDefaultPii: false` and fail-closed privacy scrubbing for events,
  transactions, and spans.
- `server/usageSignals.ts` — server validation, redaction by omission, logging
  and aggregate counters.
- `server/usageSignals.test.ts` — unknown fields and values are rejected.
- `server/routes.test.ts` — endpoint contract and aggregate-only summary.
- `src/components/shell/AppHeader.tsx` — persistent desktop Privacy button and
  popover.
- `src/components/MobileMoreSheet.tsx` — visible mobile Privacy status and
  on/off switch.
- `src/components/CommandPaletteModal.tsx` — Command Palette switch.
- `src/components/GatedSpeedInsights.tsx` — dynamically loads and mounts Vercel
  Speed Insights only when `hubEntered` and `isUsageSignalsEnabled()` are both
  true, unmounting immediately on opt-out.
- `src/components/GatedSpeedInsights.test.tsx` — SpeedInsights dynamic import,
  opt-out, DNT/GPC, and live unmount tests.
- `src/utils/errorReport.ts` — adds the current section to an error report and
  gates outbound `sendErrorReport()` on `isUsageSignalsEnabled()` and inactive
  share-link mode while keeping local `rememberLastErrorReport()` and
  `copyErrorReport()` functional.

The unit tests are in the normal suite, so `npm test` and
`npm run test:coverage` cover them.
