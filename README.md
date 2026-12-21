# FM27 Command Hub & AI Tactical Co-Pilot

[![CI](https://github.com/bd94fd/fm27-command-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/bd94fd/fm27-command-hub/actions/workflows/ci.yml)
[![Live App](https://img.shields.io/badge/Live_App-Render-46E3B7?logo=render&logoColor=white)](https://fm27-command-hub.onrender.com)

A production-ready Football Manager 27 web application unifying:
- **On-Phone Decode First, Server Decode on Request**: Full Sync on Android Chrome decodes the `.fm` on the phone by default with **Pyodide 3.14 (`314.0.8`) + zero-copy `WORKERFS` (`?v=74`)**. A 1 GB server route is opt-in when the user chooses it or the phone cannot finish: 2 MB slices sent four at a time (8 MB per-request cap) to native Python `fmsave` 0.18.7 on Render / Cloud Run.
- **Verified FM27 (Patch 27.2.1) Knowledge Base & Dual-Phase IP/OOP Engine**: Grounded in Patch 27.2.1 Dual-Phase In-Possession (IP) and Out-of-Possession (OOP) roles—never retired FM24 roles or legacy duties.
- **AI Tactical Analyst (Fast vs. Deep) & Multi-Save Journey Diffs**: Multi-turn tactical co-pilot powered by `gemini-3.5-flash-lite` (Fast / Fallback) and `gemini-3.6-flash` (Deep), with automatic failover, offline tactical briefings, and same-club save-to-save Journey diffs.
- **Dynamic Tactical War Room, Set Pieces, Training Planner (`fm27-trainer` JSON/CSV), Squad Analytics, Recruitment Pipeline, Staff Ratings & Local `fm-cli` Live Bridge (`http://127.0.0.1:7777`)**.

---

## Core Architecture Guarantees

1. **Zero Fake or Pre-Filled Data**: Boots cleanly into `"Awaiting .fm Save"` with empty tables and `--` KPIs until a real `.fm` save or structured FM27 export is imported.
2. **Zero Raw CA/PA Guarantee**: Raw internal numeric CA/PA values are never displayed in any UI table, modal, receipt card, or AI prompt—only relative Star Ratings (`1.0★–5.0★`), qualitative Scout Report Badges, and custom FM27 Engine Metrics (Sprint Speed `m/s`, Aerial Jump Height, Physical Score `/100`, Role Fit %).
3. **FM27 Patch 27.2.1 Dual-Phase IP/OOP Compliance**: Every AI prompt and fact-checker enforces authentic FM27 IP/OOP role pairings (e.g., *Tracking Winger OOP*, *Inside Forward IP*) and flags retired FM24 roles or legacy duties.
4. **Cross-Session Persistence & Repo Map**: Persists squad, staff, matches, recruitment targets, shortlists, progression snapshots, and save history in IndexedDB + `localStorage`. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the subsystem map.

---

## Environment Variables

| Variable | Required | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes | Strictly server-side Google Gemini API key (never exposed via `VITE_*`). |
| `GEMINI_MODEL` | No | Optional Deep model override (defaults to `gemini-3.6-flash`). |
| `GEMINI_FAST_MODEL` | No | Optional Fast/fallback model override (defaults to `gemini-3.5-flash-lite`). |
| `HUB_ACCESS_TOKEN` | No | Optional bearer / `x-hub-access-token` guard for AI & decode endpoints. |
| `FMSAVE_PYTHON` | No | Optional path to Python binary with `fmsave` installed (auto-detects `/opt/fmsave-venv/bin/python3` or `python3`). |
| `TRUST_PROXY` | No | Optional Express `trust proxy` setting (defaults to `false`). Set to `1` behind a single reverse proxy (Render, Cloud Run), or pass a non-negative hop count / subnet value. |
| `PORT` | No | HTTP server port (default `3000`; `8080` in Render/Docker). |
| `VITE_SENTRY_DSN` | No | Optional public Sentry DSN for client-side error tracking (`@sentry/react` is dynamically imported only when set and Usage signals are enabled; `sendDefaultPii: false`, scrubbed before send). |
| `VITE_POSTHOG_KEY` | No | Optional public PostHog project API key for cookieless, tab-scoped `sessionStorage` usage analytics (`persistence: 'sessionStorage'`, `person_profiles: 'never'`; session replay, heatmaps, and autocapture disabled; `posthog-js` is dynamically imported only when set and Usage signals are enabled). |
| `VITE_POSTHOG_HOST` | No | Optional PostHog ingestion host (defaults to `https://eu.i.posthog.com` when `VITE_POSTHOG_KEY` is set). |
| `POSTHOG_API_KEY` | No | Optional PostHog project API key for server-side LLM Analytics / AI Observability (`@posthog/ai` + `posthog-node` wrapping Gemini calls; automatically falls back to `VITE_POSTHOG_KEY` if set, no-op when unset). |
| `POSTHOG_HOST` | No | Optional PostHog ingestion host for server-side AI Observability (falls back to `VITE_POSTHOG_HOST`, defaults to `https://eu.i.posthog.com`). |
| `POSTHOG_AI_PRIVACY_MODE` | No | Always enabled (`true`) in runtime code so prompt/completion text and save context are always redacted from PostHog `$ai_generation` events while still tracking model, latency, tokens, and cost. |
| `SENTRY_DSN` | No | Optional server-side Sentry DSN for Express & Node.js error and trace monitoring (`@sentry/node` is a no-op when unset). |
| `SENTRY_ENVIRONMENT` | No | Optional Sentry environment name for the server (defaults to `NODE_ENV`). |
| `SENTRY_RELEASE` | No | Optional Sentry release identifier for linking server errors to deployments. |
| `SENTRY_TRACES_SAMPLE_RATE` | No | Optional server trace sample rate between `0` and `1` (defaults to `1.0` in development, `0.1` in production). |

---

## Running Locally

```bash
cp .env.example .env
# Set GEMINI_API_KEY in .env

npm install
npm run dev
```

Open `http://localhost:3000`.

### Verification Commands

```bash
python3 -m py_compile public/*.py
python3 -m unittest discover -s tests/python -v
npm run lint          # TypeScript plus oxlint correctness rules
npm run format:check  # Prettier on workflows, configs, vercel.json, scripts and server
npm run audit:security # high or critical dependency advisories
npm run licenses:check # production licence allow list
npm test              # TypeScript unit tests
npm run test:coverage # coverage floors
npm run build         # Production Vite bundle (dist/)
npm run budget:check  # bundle, first-load weight and memory budgets
npm run verify:precache
```

The full browser gates are `npm run smoke:e2e`, `npm run a11y:audit`,
`npm run keyboard:audit`, `npm run ui:audit`, `npm run device:matrix`,
`npm run mobile:gate`, `npm run sanity:check`, and `npm run offline:check`. They
need a production build and, except for `ui:audit` and `device:matrix`, a real `.fm` save. See
`docs/release-process.md` for the release gate and tag workflow.

---

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — subsystem map and file ownership.
- [ROADMAP.md](./ROADMAP.md) — the active work queue, with the current item.
- [docs/roadmap-2026-11-28.md](./docs/roadmap-2026-11-28.md) — the closed 28 November roadmap, kept for history.
- [docs/ANTIGRAVITY_HANDOFF.md](./docs/ANTIGRAVITY_HANDOFF.md) — current handoff, next item and local setup.
- [AGENTS.md](./AGENTS.md) — repository rules, data-safety contract and verification notes.
- [docs/test-coverage.md](./docs/test-coverage.md) — coverage floors and the engines under test.
- [docs/release-process.md](./docs/release-process.md) — lint, formatting, previews and releases.
- [docs/github-repository-health.md](./docs/github-repository-health.md) — branch protection, required checks, Dependabot and repository settings.
- [docs/performance-budgets.md](./docs/performance-budgets.md) — bundle, first-load and decode-memory limits.
- [docs/privacy-usage-signals.md](./docs/privacy-usage-signals.md) — what usage signals collect, opt-out and how to read them.
- [docs/data-parity-contract-map.md](./docs/data-parity-contract-map.md) — the UI-to-Analyst data contract.
- [docs/component-map.md](./docs/component-map.md) — which component file owns what.
- [docs/mcp-setup.md](./docs/mcp-setup.md) — browser and performance tooling.

---

## Deployment Options

### Option A: Render / Google Cloud Run (Recommended — Native Python `fmsave` + 1 GB Chunked Decode)
- **Render**: Choose **New → Blueprint** and select this repository (`render.yaml` and `Dockerfile` pre-install Python + `fmsave` in `/opt/fmsave-venv` and set `TRUST_PROXY=1` for Render's reverse proxy). Set `GEMINI_API_KEY` and deploy.
- **Google Cloud Run / Docker**:
  ```bash
  docker build -t fm27-command-hub .
  # Direct Docker (leave TRUST_PROXY unset so spoofed X-Forwarded-For headers are ignored)
  docker run -p 8080:8080 -e GEMINI_API_KEY=your_key fm27-command-hub
  # Behind Cloud Run or a single reverse proxy: add -e TRUST_PROXY=1
  ```
- Health check endpoint: `GET /api/health` • Native decoder probe: `GET /api/fm27/decode-status`.

### Option B: Vercel / Static-Only Hosting (Browser Pyodide Fallback)
- `vercel.json` provides static SPA routing (excluding `/api/*`), strict production CSP/security headers tested for parity against `server/contentSecurityPolicy.ts`, and `no-cache` shell/SW/worker/mapper rules.
- When native Python `fmsave` or API endpoints are unavailable (`503` or `404` on `/api/fm27/*`), the client stays local with in-browser **Pyodide 3.14 (`314.0.8`) + `WORKERFS`** (`public/fm-save-worker.js?v=43`) and instant offline tactical briefings without duplicate failure retries.
- On mobile browsers, Full Sync stays on the phone by default. The server upload is a user choice, not a silent default, and Fast Sync is the fallback when memory pressure triggers a worker or server OOM (`507`).

---

## Tip: FM27 Save Compression

In Football Manager 27, go to **Preferences → General → Compress Save Game Files** and keep compression **ON** (default). Compressed `.fm` saves (Zstandard) are significantly smaller, upload faster over mobile connections, and decode faster in both native Python `fmsave` and Pyodide 3.14.
