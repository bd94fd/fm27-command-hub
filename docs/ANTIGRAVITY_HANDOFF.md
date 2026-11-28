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

## Current state

- Android Chrome and the installed PWA come first. Full Sync decodes the `.fm`
  on the phone by default with Pyodide 3.14 (`314.0.8`) and zero-copy
  `WORKERFS`. The server upload is a user choice, not a silent default.
- The server route accepts saves up to 1 GB in 2 MB slices (four at a time),
  with an 8 MB per-request cap, resume, retry and a `507` OOM fallback.
- `fmsave` is pinned and tested at `0.14.5` in the Dockerfile and CI. `0.14.6`
  is not a drop-in: the runtime patcher fails against it. Leave the pin until
  the patcher is reviewed (see `docs/upstream-fmsave-reports.md`).
- The worker, mapper and hydrator share cache-buster `?v=26`. Any decoder
  change must bump every synced reference in the same pull request, including
  `README.md`, `ARCHITECTURE.md` and `.agent/rules/fm-save-parser.md`.
- Gemini models are `gemini-3.5-flash-lite` (Fast / Fallback) and
  `gemini-3.6-flash` (Deep), with 45 s / 60 s timeouts and automatic failover.
- The unit suite is 1006 TypeScript tests plus 57 Python tests (44 run, 13 local
  private-save cases skip without the corpus). Coverage is 93.24% lines,
  80.30% branches and 89.85% functions on Node 24; the previous Node 22 run
  measured 93.25 / 80.25 / 89.80, and CI uses Node 22.
- CI runs Python compile/tests, `npm run lint` (TypeScript plus `oxlint`),
  `npm run format:check`, `npm test`, `npm run test:coverage`, `npm run build`,
  `npm run budget:check`, `npm run verify:precache` and publishes a bundle size
  summary.
- A `v*` tag runs `.github/workflows/release.yml`, which tests, builds and
  creates or updates the GitHub release from the commits since the last tag.
- Vercel provides pull-request previews and the production deploy. The Render
  blueprint runs the free plan, so treat memory as limited and keep the OOM
  fallback intact.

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
