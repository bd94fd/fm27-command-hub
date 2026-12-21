# FM27 Command Hub — Antigravity Handoff

Last updated: 21 December 2026. Status: current handoff. The original Phase 1–6 porting cycle is complete.

This repository is now the production repository. The Phase 1–6 porting cycle
described in earlier versions of this file has landed, and the old five-batch
merge instructions and benchmark ledger are preserved only in git history. Do
not re-run them against the current tree.

Read these first:

- `AGENTS.md` — working rules, data-safety contract and verification commands.
- `ROADMAP.md` — the active work queue and recent completed items (`R661`–`R684`).
  Older completed waves are archived in `docs/roadmap-2026-12-21.md`,
  `docs/roadmap-2026-12-20.md`, `docs/roadmap-2026-12-13.md`,
  `docs/roadmap-2026-12-06.md`, and `docs/roadmap-2026-11-28.md`.
- `docs/app-map.md` (and `docs/app-map.json`) — single source of truth for all
  6 tabs, 24 sub-panels, 23 overlays, 14 Express endpoints, URL params, nested
  sub-views, Empty/Fast Sync/Demo Mode gates, `?share=` modes, and
  offline/privacy contracts (verified by `npm run check:app-map`).
- `ARCHITECTURE.md` — subsystem map and file ownership.
- `README.md` — quick start and documentation index.
- `docs/component-map.md`, `docs/test-coverage.md`, `docs/release-process.md` —
  the three pages most handoffs need.

## Pick up here

Roadmap status: **R01–R682, R684 complete** (R683 pending in PR #861; see `ROADMAP.md` and `docs/active-handover.md` for upcoming wave planning).

Before changing code in Google Antigravity (`/home/antigravity/bd94fd/fm27-command-hub`):

1. Run `git pull --ff-only` on `main`.
2. Read `ROADMAP.md`, `ARCHITECTURE.md`, `AGENTS.md`, and `docs/app-map.md`.
3. For real-save browser checks, use the newest local `.fm` save available per `AGENTS.md` (never commit `.fm` files or decoded payloads).
4. Run `npm run verify:gate` before pushing (add `-- --browser=ci` for deterministic PR browser parity, or `-- --browser=ui` / `-- --browser=save` for targeted checks; run one browser gate at a time).
5. Open a ready-for-review PR with `Roadmap: Rxx` and merge after CI passes unless the user says otherwise.

## Recent work

- `R682` — Fixed Stage 3.4 Staff Hire Targets fast-path crash and restored unattached free-agent staff discovery (`?v=94`, PR #860).
- `R684` — Completed Loop 5 verified FM27 knowledge: `fmsave 0.21.0` build gates documented, canonical FM27 instructions/roles in built-in playbooks, canonical IP/OOP role badge abbreviations & planner aliases, and intra-UK Home Nations 16+ FIFA Art. 19 rule.
- `R681` — Completed Wave 3 UI polish: `ChartRankedListToggle` wrap, `ResponsiveChartFrame` + `12px` axis labels on `LeagueTrajectoryChart` and `MentoringInfluenceMap`, `LeagueReportPanel` `All` view sticky mobile widths, `SaveLibraryDrawer` status badges & removal-impact guidance, `ShortlistView` `View Dossier` & `Apply Cap Filter`, and `AppHeader` `1280px` nav spacing.
- `R680` — Raised mobile touch targets to 44px with `desktop-shell:` overrides and aligned Matches and Analyst Chat breakpoints to `compact-shell` / `desktop-shell`.
- `R679` — Expanded `docs/app-map.json`/`docs/app-map.md` (nested sub-views, multi-owner overlays, Empty/Fast Sync gates, `?share=` modes, offline/privacy contracts), strengthened `scripts/check-app-map.mjs`, and reconciled `docs/navigation-ia.md`, `docs/ANTIGRAVITY_HANDOFF.md`, `docs/active-handover.md`, and `ROADMAP.md` archives.

## Current state

- Android Chrome and the installed PWA come first. Full Sync decodes `.fm` saves
  on-device by default on both desktop and mobile with Pyodide 3.14 (`314.0.8`)
  and zero-copy `WORKERFS`. Server upload is an opt-in backup, not a silent default.
- The server route accepts saves up to 1 GB in 2 MB slices (four at a time),
  with an 8 MB per-request cap, resume, retry and a `507` OOM fallback.
- `fmsave` is pinned and tested at `0.21.0` (`config/fmsave-release.json`,
  `requirements-fmsave.txt`, `Dockerfile`, CI, and FM27 Patch `27.2.1`). Install
  it locally only in `/tmp/fmsave-venv` (passed via `FMSAVE_PYTHON`) so system
  `python3` remains clean for `fm27PatchDiagnostics.test.ts`.
- The worker, mapper and hydrator share cache-buster `?v=93`. Any decoder
  change must bump every synced reference in the same pull request, including
  `README.md`, `ARCHITECTURE.md` and `.agent/rules/fm-save-parser.md`.
- Gemini models are `gemini-3.5-flash-lite` (Fast / Fallback) and
  `gemini-3.6-flash` (Deep), with 45 s / 60 s timeouts and automatic failover.
- `npm run verify:gate` runs all 17 offline checks (Python compile/tests, `lint`,
  `format:check`, static typography audit, `check:formatting`, `check:peer-deps`,
  `check:fmsave:sync`, `check:app-map`, `test:coverage:quiet` with four-tier
  coverage floors, `build`, `build:server`, `verify:bundle`, `budget:check`,
  `verify:precache`, `licenses:check`, and `smoke:analyst-eval`), and CI runs a
  parallel 4-way `browser-suite` (`e2e:seeded`, `a11y:audit`, `ui:audit`,
  `device:matrix`).
- A `v*` tag runs `.github/workflows/release.yml`, which tests, builds and
  creates or updates the GitHub release from the commits since the last tag.
- Vercel (`vercel.json`) provides pull-request previews and the static
  production deploy (with CSP/security headers matching `server/contentSecurityPolicy.ts`
  and `server/contentSecurityPolicy.test.ts`). The Render blueprint runs the free
  plan, so treat memory as limited and keep the `507` OOM fallback and bounded
  body caps intact.

## Current guardrails

- Zero fake or seeded clubs and players. Boot into `Awaiting .fm Save` with
  empty tables and `--` KPIs until a real save is imported.
- Zero raw numeric CA/PA in UI tables, modals, JSON or AI prompts. Use stars,
  Scout Report Badges and the documented engine metrics.
- Authentic FM27 dual-phase IP/OOP roles only. Never reintroduce retired FM24
  roles or legacy duties.
- The Analyst answer is untrusted model output. It must pass through
  `parseAnalystChatResponse`; never read it directly.
- Plans (transfers, contracts, wages) are user intentions in their own keys.
  They are never merged into decoded save state and never sent to the Analyst.
- Money and date formatters have one home. Do not add private copies.
- Keep `"strict": true`, no `any` in `src/` or `server/`, and validate every
  external edge with a parser plus a garbage-input test.
- Python decoder files and cache busters are in scope when the roadmap item
  needs them. A file ban applies only to the task that stated it.

## Environment and save data

- The app starts with `npm run dev` and serves on `http://localhost:12000`.
- Keep local `.fm` saves in `.agents_tmp/uploads/` (gitignored; never commit save files or decoded payloads) and compare SHA-256 against `tests/fixtures/real-saves/manifest.json` for regression coverage.
- Install `fmsave==0.21.0` only into `/tmp/fmsave-venv` (passed via
  `FMSAVE_PYTHON=/tmp/fmsave-venv/bin/python3`) so system `python3` stays clean
  for `fm27PatchDiagnostics.test.ts` while Python real-save regression and
  server decode can still run locally.
- The app server is started transiently when running browser gates (`npm run ui:audit`, `device:matrix`, `mobile:gate`, `bug:hunt`, `sanity:check`, `a11y:audit`, `offline:check`), which drive headless Chrome (`/usr/bin/google-chrome`) directly over CDP via `scripts/lib/browser.mjs` (or optional Playwright/DevTools MCP if exposed).

## Verification before handing work back

```sh
npm run verify:gate
```

For full PR browser parity, run `npm run verify:gate -- --browser=ci`. For a UI change, add `npm run ui:audit`; for save flows add `npm run smoke:e2e` and `npm run offline:check` with a real `.fm`; for a refactor that must not change the layout, run `npm run parity:snapshot` then `npm run parity:compare`. Run one browser gate at a time because they share Chromium.

## Sandbox hygiene

Never commit `.env` files, `.fm` saves, decoded payloads, `.agents_tmp/`,
`node_modules/`, `dist/`, local caches or `__pycache__`. Keep only the
fingerprint manifest for real-save regression coverage. See
`docs/real-save-regression.md` and `docs/release-process.md`.
