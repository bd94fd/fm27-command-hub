# FM27 Command Hub — Antigravity Handoff

Last updated: 28 November 2026. Status: current handoff. The original Phase 1–6 porting cycle is complete.

This repository is now the production repository. The Phase 1–6 porting cycle
described in earlier versions of this file has landed, and the old five-batch
merge instructions and benchmark ledger are preserved only in git history. Do
not re-run them against the current tree.

Read these first:

- `AGENTS.md` — working rules, data-safety contract and verification commands.
- `ROADMAP.md` — the active work queue and the current item. The closed
  28 November roadmap is in `docs/roadmap-2026-11-28.md`.
- `ARCHITECTURE.md` — subsystem map and file ownership.
- `README.md` — quick start and documentation index.
- `docs/component-map.md`, `docs/test-coverage.md`, `docs/release-process.md` —
  the three pages most handoffs need.

## Pick up here

Active item: **R56 — Share and export, end to end.** Wave 1 (**R54** `fm27-mobile-ux-audit` and **R55** `fm27-bug-hunt`) is complete and merged on `main`.

Before changing code in Google Antigravity (`/home/antigravity/bd94fd/fm27-command-hub`):

1. Run `git pull --ff-only` on `main`.
2. Read `ROADMAP.md`, `AGENTS.md`, `SKILLS-MAP.md` and `TOOLING-WATCHLIST.md`.
3. If `.agents_tmp/uploads/auto_save.fm` is not present in the VM, fetch it via `gdrive readonly download 1x9_iKKyOkJbXhQ9_eODeJyzYxRQYCMlo --out .agents_tmp/uploads/auto_save.fm` (never commit `.fm` files).
4. Build `dist/` (`npm run build`), serve on port `12000`, and run one browser gate at a time (`npm run mobile:audit`, `npm run bug:hunt`, `npm run ui:audit`, `npm run smoke:e2e`).
5. Open a ready-for-review PR with `Roadmap: Rxx` and merge after CI passes unless the user says otherwise.

## Recent work

- `3b91329` — R55: built and proved `fm27-bug-hunt` (`npm run bug:hunt`).
- `6ee665a` — R54: built and proved `fm27-mobile-ux-audit` (`npm run mobile:audit`).
- `2ade9ba` — new active roadmap R54–R65. The old roadmap is archived at `docs/roadmap-2026-11-28.md`.

## Roadmap at a glance

| ID | Item | Status |
| --- | --- | --- |
| R54 | Build `fm27-mobile-ux-audit` | Done |
| R55 | Build `fm27-bug-hunt` | Done |
| R56 | Share and export, end to end | Next |
| R57 | Mobile scroll depth and reachability | Queued |
| R58 | Mobile detail views and overlays | Queued |
| R59 | Known-bug zero pass | Queued |
| R60 | Second-club real-save coverage | Carried from R03 |
| R61 | Undo coverage for destructive actions | Carried from R27 |
| R62 | Manual screen-reader pass | Carried from R30 |
| R63 | Real-phone offline proof | Carried from R31 |
| R64 | Mobile UX regression gate | Queued |
| R65 | Bug queue and recurring sweep | Queued |

The user-reported issues are deliberately first-class: share and export feel
club-only (R56), and mobile has too much scrolling (R57). R59 is allowed to
claim “no known P0/P1 bugs”, not “all bugs are impossible”.

## Current state

- Android Chrome and the installed PWA come first. Full Sync decodes the `.fm`
  on the phone by default with Pyodide 3.14 (`314.0.8`) and zero-copy
  `WORKERFS`. The server upload is a user choice, not a silent default.
- The server route accepts saves up to 1 GB in 2 MB slices (four at a time),
  with an 8 MB per-request cap, resume, retry and a `507` OOM fallback.
- `fmsave` is pinned and tested at `0.18.0` in the Dockerfile and CI. Install it locally only in `/tmp/fmsave-venv` (passed via `FMSAVE_PYTHON`) so system `python3` remains clean for `fm27PatchDiagnostics.test.ts`.
- The worker, mapper and hydrator share cache-buster `?v=43`. Any decoder
  change must bump every synced reference in the same pull request, including
  `README.md`, `ARCHITECTURE.md` and `.agent/rules/fm-save-parser.md`.
- Gemini models are `gemini-3.5-flash-lite` (Fast / Fallback) and
  `gemini-3.6-flash` (Deep), with 45 s / 60 s timeouts and automatic failover.
- The unit suite passes all TypeScript tests plus Python tests (keeping 13 local
  private-save cases skipped when `fmsave` is absent from system `python3`),
  above the 92% lines / 79% branches / 89% functions coverage floors.
- CI runs Python compile/tests, `npm run lint` (TypeScript plus `oxlint`),
  `npm run format:check`, `npm test`, `npm run test:coverage`, `npm run build`,
  `npm run budget:check`, `npm run verify:precache` and publishes a bundle size
  summary.
- A `v*` tag runs `.github/workflows/release.yml`, which tests, builds and
  creates or updates the GitHub release from the commits since the last tag.
- Vercel (`vercel.json`) provides pull-request previews and the static
  production deploy (with CSP/security headers matching `server/contentSecurityPolicy.ts`
  and `server/contentSecurityPolicy.test.ts`). The Render blueprint runs the free
  plan, so treat memory as limited and keep the `507` OOM fallback and bounded
  25 MB global body cap intact.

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
- Three real saves are in `.agents_tmp/uploads/`:
  `auto_save.fm` (253 MB), `last_save_overwrite_backup.fm` (252 MB) and
  `auto_save_v03_.fm` (243 MB). They are local only and must never be committed.
- All three are the same club, KVV Zelzate. R60 needs a second club.
- Install `fmsave==0.18.0` only into `/tmp/fmsave-venv` (passed via
  `FMSAVE_PYTHON=/tmp/fmsave-venv/bin/python3`) so system `python3` stays clean
  for `fm27PatchDiagnostics.test.ts` while Python real-save regression and
  server decode can still run locally.
- The app server is started transiently when running browser gates (`npm run ui:audit`, `device:matrix`, `mobile:gate`, `bug:hunt`, `sanity:check`, `a11y:audit`, `offline:check`), which drive headless Chrome (`/usr/bin/google-chrome`) directly over CDP via `scripts/lib/browser.mjs` (or optional Playwright/DevTools MCP if exposed).

## Verification before handing work back

```sh
python3 -m py_compile public/*.py
python3 -m unittest discover -s tests/python -v
npm run lint
npm run format:check
npm test
npm run test:coverage
npm run build
npm run budget:check
npm run verify:precache
```

For a UI change, add `npm run ui:audit`; for save flows add `npm run
smoke:e2e` and `npm run offline:check` with a real `.fm`; for a refactor that
must not change the layout, run `npm run parity:snapshot` then `npm run
parity:compare`. Run one browser gate at a time because they share Chromium.

## Sandbox hygiene

Never commit `.env` files, `.fm` saves, decoded payloads, `.agents_tmp/`,
`node_modules/`, `dist/`, local caches or `__pycache__`. Keep only the
fingerprint manifest for real-save regression coverage. See
`docs/real-save-regression.md` and `docs/release-process.md`.
