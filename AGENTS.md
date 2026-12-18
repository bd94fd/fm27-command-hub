# AGENTS.md

## Working with this user

- The user does not code and does not want to be a relay: handle implementation, verification, commits, pushes, PRs, and merges end-to-end.
- Report in plain UK English: what changed, what it means for the app, and what the user needs to do (usually nothing). Keep code snippets, raw logs, and low-level detail out of the main answer unless asked.
- Open PRs as ready for review and auto-merge once checks pass unless told otherwise. Ask only before genuinely destructive actions (deleting user data, force-pushing, rewriting history).
- Latest explicit instruction wins; treat file bans as scoped to that request.
- `public/*.py` and `?v=` cache busters are editable by default; bump every synced `?v=` reference when the mapper or worker changes.
- Use real `.fm` files in `.agents_tmp/` or `/home/antigravity/upload/` (download via `gdrive readonly download 1x9_iKKyOkJbXhQ9_eODeJyzYxRQYCMlo --out .agents_tmp/uploads/auto_save.fm`). Keep `.fm` files and decoded payloads out of Git; compare SHA-256 against `tests/fixtures/real-saves/manifest.json` before treating a save as new coverage.

## Decode performance priorities

- Phone `On this phone` Pyodide decoding is the primary Full Sync path; server decoding is opt-in backup. Optimise browser Pyodide first and never present server/desktop timings as phone speed (state plainly if not tested on a physical phone).

## Start-of-task & lean skills gate

- Before planning or editing, read `ROADMAP.md` and `ARCHITECTURE.md` (use `rg -n` + bounded 40–120 line slices for big files; never read `public/fm-save-mapper.py`, `package-lock.json`, `dist/`, or fixtures wholesale).
- Read `TOOLING-WATCHLIST.md`, `SKILLS-MAP.md`, and `docs/mcp-setup.md` **only** when searching for new tools, editing skills, or troubleshooting browser/MCP runners.
- Load **1–2 primary `fm27-*` skills** matching the domain (`fm27-data-parity`, `fm27-save-safety`, `fm27-performance-audit`, `fm27-ui-ux-review`, `fm27-mobile-ux-audit`, `fm27-bug-hunt`, `fm27-release-check`).
- Priority on conflict: latest user instruction > `AGENTS.md` > task skill > general guidance.
- Every PR title/body includes `Roadmap: Rxx`, plus `Skills applied:` and `MCP checked:` lines (and include both in the final reply).

## Domain invariants

- **Save data, Analyst, staff, finances, decoder:** use `fm27-data-parity`; update `docs/data-parity-contract-map.md` for core fields.
- **Finance projections:** start from `buildClubFinancesPanel` in one pure `src/utils/` selector; match runway label; weekly wage rises move monthly net down (`financeScenarios.test.ts`); never send user scenarios to Analyst.
- **Staff org chart:** build from `buildStaffOrgChart` (`docs/staff-org-chart.md`); never present inferred heads as fact or flag 1-person boards.
- **Share & export:** read-only outputs via `buildReportRows`/`buildReportCsv`/`buildReportCardModel`/`buildShareSummary` (`docs/share-and-export.md`) and `buildFinancesPanelFromSave`. Missing/`0` weekly wages print blank; read-only links carry counts, club totals, and top 5 ratings only.
- **User plans (`transferPlan` / `contractPlan`):** store separately from decoded save state (`fm27_command_hub_transfer_plan_v1`, `fm27_contract_plan_v1` per club); `transferPlan` delegates money math to `projectFinanceScenario`; keep Transfers' 12-month horizon separate from Staff's 190-day badge (`docs/transfer-plan.md`, `docs/contract-expiry-centre.md`).
- **Type boundaries & formatters:** parse model output with `parseAnalystChatResponse` (`src/utils/analystResponse.ts`); zero `any` in `src/` or `server/` (`typeSafety.test.ts`). Reuse `moneyFormat.ts`/`clubFinances.ts` formatters, `formatWeeklyWage`, and `clampAttributeValue` (`clubFinances.test.ts` fails on duplicates).
- **Mobile & UI layout:** read `docs/mobile-design-system.md` before screen changes; preserve 4-world strip (`Today · Matchday · Squad · Transfers`), header `Ask`, `MobileSectionBanner`, single-row `MobileSubTabBar`, `MobileSummaryBar`, `rounded-xl` cards, and `>= 36px` tap targets.

## Planning & code structure

- `ROADMAP.md` is the only work queue; update status when done, avoid unrequested adjacent edits, and name the next item by ID when suggesting follow-ups.
- `src/components/analyst/` holds Analyst panels (props down only); `analystPayload.ts` may import `tacticalAnalystContext.ts`, never reverse; `src/components/shell/` holds chrome; check `docs/component-map.md` before adding to a large file.

## Verification & operational lessons

- **Pre-commit hook:** `npm install` runs the `prepare` script to set `git config core.hooksPath .githooks` automatically inside local Git worktrees (exiting `0` cleanly when `.git` is absent or `CI` is set). `.githooks/pre-commit` invokes `node scripts/run-pre-commit.mjs` in read-only mode on staged files: `oxlint` (`src/`, `server/`, `scripts/`, `server.ts`, `vite.config.ts`, `public/fm-save-worker.js`, `evals/analyst/fm27-provider.mjs`), `prettier --check` on the `format:check` surface (including `src/**/*.{ts,tsx,css}`, `public/fm-save-worker.js`, and `evals/analyst/fm27-provider.mjs`), `python3 -m py_compile` on `public/*.py` with `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache`, `node scripts/check-formatting-contract.mjs` when non-test `src/components/` or `src/utils/` files are staged, and `node scripts/check-fmsave-sync.mjs` when fmsave release pin, worker/patcher, workflow (`.github/workflows/*.yml`), compatibility matrix/KB/patch-version, or synced doc files are staged. If the hook is not active locally, run `git config core.hooksPath .githooks`; for an emergency local bypass, pass `git commit --no-verify`. Pre-commit is a fast commit-time guardrail only — `npm run verify:gate` remains required before pushing.
- **Single-command gate:** run `npm run verify:gate` on the Node version pinned in `.nvmrc` (Node 26, matching `package.json` `engines.node`) before pushing. Both `.github/workflows/ci.yml` (`verify`) and `.github/workflows/release.yml` (`build-and-verify`) run `npm run verify:gate` directly, executing all 12 non-browser checks: Python compile/tests under `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache`, `lint`, `format:check` (`npm run format:check` and `npm run format:write` cover `src/**/*.{ts,tsx,css}`, `public/fm-save-worker.js`, and `evals/analyst/fm27-provider.mjs` alongside scripts, server, workflows, and root configs), static typography audit, `check:formatting`, `check:fmsave:sync`, `test:coverage:quiet`, `build`, `verify:bundle` (strict post-build `REQUIRE_DIST_BUNDLE_CHECKS=1` bundle integrity check; run `npm run verify:bundle` locally after `npm run build`), `budget:check`, and `verify:precache`. In `.github/workflows/ci.yml`, a parallel `browser-audits` job (without Python/`fmsave`) builds the app and runs `npm run a11y:audit -- --seed=builtin`, `npm run ui:audit -- --seed=builtin`, and `npm run device:matrix` sequentially against a single managed production server on port `12000`. Locally, add `-- --browser=ui` for screen changes (runs `ui:audit` and `device:matrix`, falling back to `ui:audit -- --seed=builtin` and `a11y:audit -- --seed=builtin` when no `.fm` save is present, or running real-save `sanity:check`, `a11y:audit`, and `mobile:gate` when `--save` or `.agents_tmp/uploads/*.fm` exists) or `-- --browser=save` for save/decode/offline changes (`--browser=all` runs all serial Chrome gates on port `12000`/`9222`). Run one browser gate at a time.
- **Python venv:** keep system `python3` free of `fmsave`; use `FMSAVE_PYTHON=/tmp/fmsave-venv/bin/python3` (`fmsave==0.18.6`) for local server decode and real-save Python tests, or run `/tmp/fmsave-venv/bin/python3 -m unittest discover -s tests/python -v` locally for CI parity (CI provisions Python 3.14 with cached `fmsave==0.18.6` and `FM27_REQUIRE_FMSAVE=1`).
- **Floors:** `test:coverage:quiet` enforces `92%` lines / `79%` branches / `89%` functions across `src/**/*.ts` and `server/**/*.ts`; `budget:check` enforces `performanceBudget.ts`; run `audit:security` and `licenses:check` after dependency changes.
- **Browser gates:** clear origin storage (`Storage.clearDataForOrigin`), handle `beforeunload`, disable HTTP cache, and unregister stale service workers before trusting a failed measurement. Use one server in-place for `parity:snapshot`/`parity:compare`.
- **Security & telemetry:** mirror CSP between `server/contentSecurityPolicy.ts` and `vercel.json`; never bundle `HUB_ACCESS_TOKEN`; keep usage signals strictly allow-listed in `src/types/usageSignals.ts`.
