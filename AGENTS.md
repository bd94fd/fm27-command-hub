# AGENTS.md

## Working with this user

- The user does not code and does not want to be a relay. Handle implementation, verification, commits, pushes, and PR updates end-to-end.
- Report in plain UK English: what changed, what it means for the app, and what the user needs to do (usually nothing). Keep code snippets, raw logs, and low-level detail out of the main answer unless asked.
- Merge pull requests automatically once checks pass unless told otherwise. Ask only before genuinely destructive actions (deleting user data, force-pushing, rewriting history). Open PRs as ready for review, not drafts.
- Latest explicit instruction about which files to touch wins; treat file bans as scoped to the request that stated them.
- Python save-decoder files (`public/*.py`) and cache busters are in scope by default; when a mapper/worker change ships, bump every synced `?v=` cache-buster reference in the same PR.
- Use real `.fm` files already in `.agents_tmp/` or `/home/antigravity/upload/` for parity checks (download via `gdrive readonly download 1x9_iKKyOkJbXhQ9_eODeJyzYxRQYCMlo --out .agents_tmp/uploads/auto_save.fm`). Keep `.fm` files and decoded payloads out of Git; compare SHA-256 against `tests/fixtures/real-saves/manifest.json` before treating a save as new coverage.

## Decode performance priorities

- Phone `On this phone` Pyodide decoding is the primary Full Sync path; server decoding is opt-in backup. Optimise browser Pyodide first for Full Sync speed work and do not present server/desktop timings as phone speed (say plainly if not tested on a physical phone).

## Start-of-task & lean skills gate

- Before planning or changing code, read `ROADMAP.md` and `ARCHITECTURE.md` (use `rg -n` + bounded 40–120 line slices for big files; never read `public/fm-save-mapper.py`, `package-lock.json`, `dist/`, or fixtures wholesale).
- Read `TOOLING-WATCHLIST.md`, `SKILLS-MAP.md`, and `docs/mcp-setup.md` **only** when searching for new tools, adding/updating skills, or troubleshooting browser/MCP runners. Check if `playwright` / `chrome-devtools` MCP servers exist; otherwise repo CDP scripts in `scripts/` handle browser checks.
- Invoke **1–2 primary repo-specific `fm27-*` skills** matching the domain (`fm27-data-parity`, `fm27-save-safety`, `fm27-performance-audit`, `fm27-ui-ux-review`, `fm27-mobile-ux-audit`, `fm27-bug-hunt`, `fm27-release-check`). Do not bulk-load generic rubric skills on routine tasks unless running a formal audit or asked.
- Priority on conflict: latest explicit user instruction > `AGENTS.md` > task skill > general guidance.
- Every PR title/body includes `Roadmap: Rxx`, plus short `Skills applied:` and `MCP checked:` lines (and include `Skills applied:` + `MCP checked:` in the final response).

## Domain invariants

- **Save data, Analyst, staff, finances, decoder:** use `fm27-data-parity`; update `docs/data-parity-contract-map.md` in the same change for core fields.
- **Finance projections:** start from `buildClubFinancesPanel` values in one pure `src/utils/` selector; match the card's runway label; weekly wage rises move monthly net down (`financeScenarios.test.ts`); scenarios are user input, never send to Analyst.
- **Staff org chart:** build from `buildStaffOrgChart` (`docs/staff-org-chart.md`); never present inferred heads to Analyst as fact or flag 1-person boards.
- **Share & export:** read-only outputs via `buildReportRows` / `buildReportCsv` / `buildReportCardModel` / `buildShareSummary` (`docs/share-and-export.md`) and `buildFinancesPanelFromSave`. Missing or `0` weekly wages print blank; read-only links carry counts, club totals, and top 5 ratings only.
- **User plans (`transferPlan` / `contractPlan`):** store separately from decoded save state (`fm27_command_hub_transfer_plan_v1`, `fm27_contract_plan_v1` keyed per club); `transferPlan` delegates money math to `projectFinanceScenario`; contract expiry reuses `PlayerTransferAdvice` / `staffContractDaysRemaining` without merging Transfers' 12-month horizon with Staff's 190-day badge (`docs/transfer-plan.md`, `docs/contract-expiry-centre.md`).
- **Type boundaries & formatters:** parse external/model output with `parseAnalystChatResponse` (`src/utils/analystResponse.ts`); zero `any` in `src/` or `server/` (`src/utils/typeSafety.test.ts`). Use `clubFinances.ts` formatters (`formatClubMoney`, `formatSignedClubMoney`, `formatWeeklyAmount`), `formatWeeklyWage` (`squadViewHelpers.ts`), and `clampAttributeValue` (`src/types/fmSave.ts`) — `clubFinances.test.ts` fails on duplicates.
- **Mobile & UI layout:** read `docs/mobile-design-system.md` before screen changes; preserve the 4-world strip (`Today · Matchday · Squad · Transfers`), header `Ask`, `MobileSectionBanner`, single-row `MobileSubTabBar`, `MobileSummaryBar`, `rounded-xl` cards, and `>= 36px` mobile tap targets.

## Planning & code structure

- `ROADMAP.md` is the only work queue; update status when work finishes and avoid unrequested adjacent edits. Name the next roadmap item by ID when suggesting follow-ups.
- `src/components/analyst/` holds Analyst panels (props down only); `src/utils/analystPayload.ts` may import `tacticalAnalystContext.ts`, never the reverse; `src/components/shell/` holds chrome (`AppHeader`, `ClubBaselineStrip`, `BackgroundSyncPill`, `AppMainContent`, `AppOverlays`); check `docs/component-map.md` before adding to a large file.

## Verification & operational lessons

- **Single-command gate:** run `npm run verify:gate` before pushing (executes Python compile/tests under `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache`, `npm run lint`, `npm run format:check`, single-pass `npm run test:coverage:quiet`, `npm run build`, `npm run budget:check`, and `npm run verify:precache`). Pass `-- --browser=ui` for screen changes or `-- --browser=save` for save/decode/offline changes (`--browser=all` runs all serial Chrome gates on port `12000`/`9222`). Run one browser gate at a time.
- **Python venv:** keep system `python3` free of `fmsave` (`fm_layout_patcher` tests assert clean system `python3`); use `FMSAVE_PYTHON=/tmp/fmsave-venv/bin/python3` (`fmsave==0.18.0`) for local server decode and real-save Python tests.
- **Gates & floors:** `test:coverage:quiet` enforces `92%` lines, `79%` branches, `89%` functions across `src/**/*.ts` and `server/**/*.ts`; `budget:check` enforces `src/utils/performanceBudget.ts`; `verify:precache` checks `dist/sw.js`; `audit:security` and `licenses:check` run after dependency changes.
- **Browser gate gotchas:** clear origin storage from CDP (`Storage.clearDataForOrigin`), handle `beforeunload`, disable HTTP cache, and unregister stale service workers before trusting a failed UI measurement (`ui:audit`, `device:matrix`, `mobile:gate`, `sanity:check`, `a11y:audit`, `keyboard:audit`, `offline:check`, `smoke:e2e`, and Pixel 10 Pro XL `448x998`). Use a single server in-place for `parity:snapshot` / `parity:compare`.
- **Security & telemetry:** mirror CSP changes between `server/contentSecurityPolicy.ts` and `vercel.json`; never bundle `HUB_ACCESS_TOKEN`; keep usage signals strictly allow-listed in `src/types/usageSignals.ts` (`docs/privacy-usage-signals.md`).
