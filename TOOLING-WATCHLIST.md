# FM27 tooling watchlist

Last updated: 31 December 2026
Purpose: remember tools and skills worth adding later, so we do not search for them again.

## How to use this list

- Read it at the start of every task, before planning or changing code.
- Check the available MCP tools each session. No MCP server is installed by default; candidates are listed below with their roadmap item.
- Move an item to **In use** only after it is installed and checked.
- Keep the roadmap item and the reason for the timing.
- Add new candidates with a source, licence and risk note.
- Do not add a tool just because it is popular. Add it when a roadmap item needs it.
- When the roadmap item needs a repo-level tool, install it and test it in the same PR or a small prep PR. A watchlist entry alone is not completion.
- For host-level tools such as MCP servers, record the exact setup and tell the user once if the environment does not provide it.
- R54–R65 are the active roadmap items. Older IDs below point to the closed 28 November roadmap and are kept as history.

## In use

| Tool or skill | Type | Use it for | Added |
| --- | --- | --- | --- |
| `playwright-skill` | Skill | Repeatable browser runs, screenshots, end-to-end checks. | 25 Nov 2026 |
| `web-quality-audit` | Skill | Lighthouse evidence and page quality. | 25 Nov 2026 |
| `performance` | Skill | Load measurement, traces and runtime performance. | 25 Nov 2026 |
| `accessibility` | Skill | WCAG 2.2, keyboard, screen reader and focus checks. | 25 Nov 2026 |
| `core-web-vitals` | Skill | LCP, INP and CLS diagnosis. | 25 Nov 2026 |
| `best-practices` | Skill | Security and modern code-quality checks. | 25 Nov 2026 |
| `seo` | Skill | Crawlability, metadata and structured data. | 25 Nov 2026 |
| `ui-ux-audit` | Skill | Optional measured rubric for contrast, spacing and alignment. | 25 Nov 2026 |
| `impeccable` | Skill | Design critique, audit, polish, layout, adapt and anti-slop detection. | 25 Nov 2026 |
| `fm27-save-safety` | Project skill | Backup, restore, fixture and re-sync checks. | 25 Nov 2026 |
| `fm27-performance-audit` | Project skill | Android-first save benchmark and memory checks. | 25 Nov 2026 |
| `fm27-release-check` | Project skill | Full release gate and file-scope guard. | 25 Nov 2026 |
| Playwright MCP (`playwright`) | MCP server | Live UI inspection, clicking, screenshots and console checks. | 26 Nov 2026 |
| Chrome DevTools MCP (`chrome-devtools`) | MCP server | Performance traces, long tasks, memory and network diagnostics. | 26 Nov 2026 |
| `oxlint` | Dev dependency | Correctness linting for `src/`, `server/` and `scripts/`. | 28 Nov 2026 |
| `prettier` | Dev dependency | Formatting gate for workflows, configs, scripts and `server/`. | 28 Nov 2026 |
| `fm27-mobile-ux-audit` | Project skill | Measured mobile scroll depth, first-action position, bottom-nav clearance, overlay stacking, one-hand reach, tap targets and overflow on the real build. | 28 Nov 2026 |
| `fm27-bug-hunt` | Project skill | Real-save CDP bug walk, console/request/broken-state capture, P0/P1/P2 triage, and regression-test discipline. | 28 Nov 2026 |
| `promptfoo` | On-demand CLI (`npx`) | Local LLM evaluation suite (`npm run eval:analyst`) grading AI Analyst factual grounding, FM27 tactical sense, and Fast vs Deep quality (R66). | 28 Nov 2026 |
| `fm27-improvement-radar` | Project skill | On-demand external-first radar (`npm run radar:sweep`) scanning FM27 repos, AI skills/QA tools, and mobile/AI libraries with strict Adopt/Watch/Skip filtering (R105). | 29 Nov 2026 |

## Add at a specific roadmap item

| Tool or skill | Add when | Why | Source | Licence | Risk or note |
| --- | --- | --- | --- | --- | --- |
| `axe-core` | R62 Accessibility audit | Adopted: a dev dependency driven over the DevTools protocol by `scripts/a11y-audit.mjs`, so no Playwright runtime is needed. | https://github.com/dequelabs/axe-core | MPL-2.0 | Run against the shipped build, never mocks. `@axe-core/playwright` was not needed because the repo drives Chromium directly. |
| `Pa11y` or `pa11y-ci` | R62, if axe is not enough | Not adopted. One engine is enough; the remaining gaps are manual screen-reader checks, which Pa11y cannot do either. | https://github.com/pa11y/pa11y | LGPL-3.0 | Revisit only if CI needs HTML reports. |
| Lighthouse CI | R45 Performance budgets | Fails CI when performance or accessibility drops below a budget. | https://github.com/GoogleChrome/lighthouse-ci | Apache-2.0 | Needs a stable preview URL and a budget file. |
| `size-limit` | R45 Performance budgets | Fails CI when the bundle grows past a limit. | https://github.com/ai/size-limit | MIT | Set limits after the R18 baseline, not before. |
| `web-vitals` | R05 and R45 | Real-user LCP, INP and CLS from the app. | https://github.com/GoogleChrome/web-vitals | Apache-2.0 | Needs a privacy-safe reporting endpoint. |
| `vite-bundle-visualizer` or `rollup-plugin-visualizer` | R18 Bundle and startup audit | Shows what is in the production bundle. | https://github.com/btd/rollup-plugin-visualizer | MIT | Use once for the baseline; do not keep it in the runtime bundle. |
| `workbox-build` 8 (via `vite-plugin-pwa`) | When it depends on `glob@^14` | `package.json` overrides (`glob@^14.0.9`, `minimatch@^11.0.31`) already cleared `npm audit` to 0 vulnerabilities; remove those overrides once `workbox-build` upgrades natively to `glob@^14`. See `docs/dependency-security.md`. | https://github.com/GoogleChrome/workbox | MIT | Keep `npm run verify:precache` as the precache guard after any bump or override removal. |
| `knip` | R38 Dead code audit | Finds unused files, exports and dependencies. | https://github.com/webpro-nl/knip | ISC | Expect noise in a large app. Review findings, do not delete blindly. |
| `dependency-cruiser` | R38 and R40 | Shows dependency cycles and layering problems. | https://github.com/sverweij/dependency-cruiser | MIT | Add rules only after the first graph review. |
| `unlighthouse` | R18 or R45 | Runs Lighthouse across many routes. | https://github.com/harlan-zw/unlighthouse | MIT | Useful after the single-page baseline is stable. |
| Chromatic, Percy or BackstopJS | R62 | Visual regression across screens and states. R29 shipped a flow smoke test with CDP instead, because the flows were where the breakage was. Screenshot diffing is still open and moves to the accessibility and polish pass. | https://github.com/garris/BackstopJS | MIT for BackstopJS | Hosted tools cost money. Start with Playwright screenshots if possible. |
| Storybook and its a11y addon | R26, if a component library grows | Component states and accessibility in one place. | https://storybook.js.org/addons/@storybook/addon-a11y | MIT | Only worth it if shared components become a real system. |
| Sentry or OpenTelemetry | R06 Error reporting | Real error reports with redaction. | https://github.com/getsentry/sentry-javascript | MIT for the SDK | Do a privacy review before sending any save data. |
| `verify-regression-tests` | R60 and R64 | Counterfactual check that a regression guard fails for the intended drift and passes again after restore. | https://github.com/aiopshwang/verify-regression-tests | MIT | Skill-only, no runtime dependency. Use when a new regression guard is added; the manual known-bad check is enough for the current fingerprint test. |
| `emilkowalski/skills` | R61 Motion and feedback | Motion review, animation performance and mobile-native guidance. | https://github.com/emilkowalski/skills | MIT | Add only the motion skills, not the whole design set. |
| `obra/superpowers` (`systematic-debugging`) | R55 / R59 (reference only) | Four-phase root-cause and failing-regression-test-first discipline; distilled into `fm27-bug-hunt`. | https://github.com/obra/superpowers | MIT | Guidance-only; no runtime dependency needed. |
| `danpeg/bug-hunt` | R55 / R59 (reference only) | Adversarial Hunter/Skeptic/Referee false-positive filter; skeptic check distilled into `fm27-bug-hunt`. | https://github.com/danpeg/bug-hunt | MIT | Full 3-subagent swarm is too heavy for routine sweeps. |
| Vercel `react-best-practices` | R18, R39 and R40 | React performance and bundle rules from Vercel Engineering. | https://github.com/vercel-labs/agent-skills | MIT | Some rules target Next.js and do not apply to Vite. Filter them. |
| Vercel `composition-patterns` | R39 and R40 | Compound components and cleaner component APIs. | https://github.com/vercel-labs/agent-skills | MIT | Useful during the large-component split. |
| Vercel `react-view-transitions` | R27, if we add page transitions | Native view transitions without a heavy animation library. | https://github.com/vercel-labs/agent-skills | MIT | Only use where motion communicates a real spatial change. |
| `plugin87/ux-ui-agent-skills` | R54 or R62, only if we adopt the full kit | Strong design QA and accessibility gates. | https://github.com/plugin87/ux-ui-agent-skills | MIT | The copied skill alone is guidance-only. The gates need the full kit. |
| `nextlevelbuilder/ui-ux-pro-max-skill` | R26, for new design work | Design generation and styling intelligence. | https://github.com/nextlevelbuilder/ui-ux-pro-max-skill | MIT | It generates designs; it does not audit an existing screen. |
| `Nutlope/hallmark` | R22 or R26 | Anti-AI-slop design guidance. | https://github.com/Nutlope/hallmark | MIT | A style skill, not a measured audit. |
| Pure-JS `.fm` decoding (`fzstd` approach) | Future mobile decode speed wave | Reads `.fm` saves in browser JS with an 8 KB zstd library, avoiding the ~15s Pyodide cold boot. | https://github.com/iinatee/half-space | MIT | Watch only; keep battle-tested `fmsave` as source of truth until a JS parser proves full build parity. |
| `github/awesome-copilot` | On-demand reference only | Large curated catalogue of reusable AI instructions and QA skills. Checked 29 Nov 2026: no skill beats our existing FM27 suite yet. | https://github.com/github/awesome-copilot | MIT | Cherry-pick individual skills only when a roadmap item needs one; never bulk-install. |

## FM27 ecosystem GitHub watchlist (R69)

External Football Manager 26/27 repositories tracked for decoder updates, schema research, and read-only UX ideas. We never adopt live memory editors or expose raw CA/PA.

| Repository | Role / Why track it | Source | Safety / Adoption note |
| --- | --- | --- | --- |
| `rhiever/fmsave` | Core `.fm` save decoder (pinned `0.26.4` across `config/fmsave-release.json`, `Dockerfile`, `requirements-fmsave.txt`, Pyodide `?v=114`, `ci.yml`, `smoke-e2e.yml`, and `release.yml` — restoring missing training and youth facility grades for more FM27 `27.2.0`/`27.2.1` clubs (`#138`) and adding `AcademyCoaching.BASIC` / `YouthRecruitment.LIMITED` labels, building on `0.26.3` FM27 `27.2.0`/`27.2.1` facility grade decoding (`#138`), building on `0.26.2` `allow_calendar_variants` facility recovery for `27.2.0`/`27.2.1`, multi-header facility bounding fixes, `YouthRecruitment.FAIRLY_BASIC` (`8`) and `EXCELLENT` (`17`), and optional `SeasonStatsLayout.goalkeeper_xg_offsets` with nullable `expected_goals_prevented` on `27.2.1`, building on `0.26.1` FM27 `27.2.1+2536568` facility grades (`#138`), submitted loan wage share percentages (`#142`), and individual training intensity (`#151`), `Player.retirement_announcement_date` & `Player.retirement_date` (`#213`), `ValidationReport.field_status()`, `__setstate__` pickle restoration fixes on `ContractChainEntry`/`Player`/`ScoutedPlayer`, `ContractOfferStatus` & `ContractChainEntry.offer_status` for future FM27 contracts (`#207`, adopted in R815), `SaveInfo.career_id`, FM27 `27.2.0`/`27.2.1` training weeks & mentoring groups calendar-extension fix, `Save.reader_availability()` loan offer check, raw FM27 player fatigue, `27.2.1` GK `penalties_faced`/`penalties_saved` (with GK tackle counts returning missing values), FM26 multiplayer manager scoping, FM27 current-season goalkeeper `clearances` fix, verified `Team.{raw_max_age,max_age,name,short_name}` & `27.2.1` `PlayerSeasonStats.{average_rating,clearances}`, additive `TeamType`/`TeamTableLayout` metadata, structured `UnknownBuildWarning` fields, compact person boundary fixes, `ClubLayouts.fallback` (`LayoutMatch`), FM27 `27.2.0` stadium short-row recovery, player name recovery, `27.2.0+2531741` & `27.2.1+2536568` layouts, `27.2.1` objective & stadium fixes, compact competition tail decoding, `#152` club captain/vice-captain, `#151` player individual training intensity & weaker-foot training, plain-int `0..20` training/youth facilities, staff `scouting_knowledge`, loan `playing_wage_percent`/`unused_wage_percent`, and `SponsorType.OTHER_INCOME`; still tracking `#143` Inbox and `#141` Board/Supporter confidence). | https://github.com/rhiever/fmsave | Direct dependency; review release notes before bumping (`npm run check:upstream`). |
| `iinatee/half-space` | Browser-based FM27 tactics, squad & scouting board (pure JS + `fzstd`). | https://github.com/iinatee/half-space | Reference only (Watch); never adopt raw CA/PA columns. Inspired R107 read-only tactical & depth verdicts. |
| `ziwtir/fm-mentor-optimizer` | Open-source FM27 mentoring group optimiser built on `fmsave` (v0.4.1). | https://github.com/ziwtir/fm-mentor-optimizer | Reference only; never adopt hidden attributes or raw CA/PA. Inspired R108 visible-personality Mentoring Group Optimiser. |
| `YagoBi123/FM27-Season-Recap-KR` | Magazine-style FM27 season recap & AI review mod (v7.11.1). | https://github.com/YagoBi123/FM27-Season-Recap-KR | Reference only (uses BepInEx plugin); inspired R109 read-only Season Recap & Awards Card. |
| `tmdavid/dugout` | Browser scouting, league report & season story built on `fmsave`, aimed at small clubs (MIT). | https://github.com/tmdavid/dugout | Reference only (Watch, R145/R146); read-only inspiration for small-club quick searches & "What's coming" snapshot; never adopt raw CA/PA. |
| `j4ckwinter/mezzala` | FM27 MCP server answering natural-language save questions (MIT). | https://github.com/j4ckwinter/mezzala | Reference only (Watch, R145/R146); read-only inspiration for "near misses" search feedback & post-leaver wage room; never adopt hidden attributes. |
| `aitester2025tgl-collab/fm27-explorer` | Browser tactic-aware scouting built on `fmsave` (MIT). | https://github.com/aitester2025tgl-collab/fm27-explorer | Reference only (Watch); read-only role-fit scouting reference; never adopt raw CA/PA or hidden attributes. |
| `FMSuperScout/FMSuperScout` | Open-source FM27/FM26 scouting tool. Reference for scouting filters and presentation. | https://github.com/FMSuperScout/FMSuperScout | Reference only; keep zero raw CA/PA rule. |
| `PolygonPhaseAbyss/fm27-contract-hunter-2026` | Read-only FM27 save reader for expiring contracts and high-potential youngsters. | https://github.com/PolygonPhaseAbyss/fm27-contract-hunter-2026 | Reference only; compare against Transfers → Contracts. |
| `osnsyc/FMMatchLens` | Match-data analytics dashboard. Reference for post-match visuals. | https://github.com/osnsyc/FMMatchLens | Reference only (uses BepInEx plugin; we stay `.fm` save-only). |
| `caiograco289/Fm-Match-Lab` | FM27 match engine lab and `.fmf` tactic/set-piece parser. | https://github.com/caiograco289/Fm-Match-Lab | Reference only; macOS local simulator. |
| `barak14/fm-editor` | Detailed FM27 contract and staff layout documentation (v0.6.0). | https://github.com/barak14/fm-editor | Docs reference only if a future FM27 patch shifts fields; never adopt memory writing. |

## MCP status (Google Antigravity)

- `playwright` / `chrome-devtools` MCP servers are optional in Google Antigravity and not required for browser gates.
- All repo browser scripts (`mobile:audit`, `bug:hunt`, `ui:audit`, `smoke:e2e`, `a11y:audit`, `keyboard:audit`, `offline:check`) drive headless Google Chrome (`/usr/bin/google-chrome`) directly over CDP via `scripts/lib/browser.mjs`. See `docs/mcp-setup.md`.

## Decision log

- 25 Nov 2026: added Playwright, the addyosmani web quality set and the small UI/UX audit rubric.
- 25 Nov 2026: made `fm27-ui-ux-review`, `accessibility` and `web-quality-audit` the primary UI path. Kept `ui-ux-audit` as a supporting rubric.
- 25 Nov 2026: reviewed `pbakaus/impeccable`. It is popular and capable, so it was added with a pinned engine, checksum verification, no hook and no live mode (its separate setup note is no longer present in `.agents/skills/`).
- 25 Nov 2026: trialled Impeccable on the loaded Staff and Hub screens. Staff had 135 mobile and 106 desktop findings, mostly the same 9px card labels repeated. Hub had 12 findings. Verdict: useful for targeted audits with JSON and dedupe, not yet a blocking CI gate.
- 25 Nov 2026: searched for regression-test skills while starting R03. Added `verify-regression-tests` to the candidate list. It was not installed because the real-save fingerprint guard needed a small manual known-bad check, not a new runtime dependency.
- 26 Nov 2026: enabled Playwright MCP and Chrome DevTools MCP for new conversations. Pinned both versions, disabled Chrome DevTools CrUX/usage reporting, and documented the selection rule in `AGENTS.md` and `docs/mcp-setup.md`.
- 26 Nov 2026: found that Chrome DevTools MCP could list its tools but could not start a browser (`Target closed`). Cause: Chromium cannot create a sandbox as root, and only Playwright had `--no-sandbox`. Documented the `--chromeArg=--no-sandbox` fix rather than adding a second trace tool.

- 26 Nov 2026: R28 added the Safari leg of the device matrix. Playwright stays an on-demand tool, not a dependency: `scripts/webkit-matrix.mjs` imports `playwright` if present and exits with install instructions if not, so `npm install` and CI do not download a second browser engine. WebKit on this Linux image needed `libgstreamer-plugins-bad1.0-0`, `libgtk-4-1`, `libsecret-1-0`, `libenchant-2-2` and `libmanette-0.2-0` before `webkit.launch()` would start.
- 28 Nov 2026: R41 used Node's built-in test coverage (`--experimental-test-coverage`) and its threshold flags instead of adding `c8` or `nyc`. No new dependency, and the same runner and transform already drive the suite. The threshold flags were checked on Node 22.23.5, the version CI installs, as well as Node 24.
- 28 Nov 2026: R42 added `oxlint` and `prettier`. Oxlint runs the `correctness` category only: TypeScript already owns types and unused locals, and the four `unicorn` rules it flagged were style preferences on deliberate patterns, so those rules are off. Prettier is scoped to workflows, configs, scripts and `server/`; `src/` is left out until a separate formatting pass so a mechanical reformat does not hide behaviour changes.
- 2 Dec 2026: R144 GitHub radar sweep bumped `pbakaus/impeccable` (`v4.11.0` → `skill-v4.13.1`, engine `0.1.35`, checksum-verified, no live mode/hooks) and `oxlint` (`1.95.0` → `1.96.0`); added `tmdavid/dugout`, `j4ckwinter/mezzala`, and `aitester2025tgl-collab/fm27-explorer` as read-only Watch references; logged 6 desktop/memory-editor/raw-CA-PA repos under Rejected for now; and queued R145–R146 in Wave 26.
- 6 Dec 2026: R152 checked `pbakaus/impeccable` `engine-v0.1.38` (prebuilt engine-only release with no new `skill-v*` release tag, keeping checksum-verified `skill-v4.13.1` / engine `0.1.35` with no live mode/hooks), bumped `lucide-react` (`1.87.0` → `1.88.0`), trimmed non-Latin `.woff2` font subsets (`src/index.css`), and queued `rhiever/fmsave 0.18.0` (published 6 Dec 2026) as Wave 28 `R150`.
- 6 Dec 2026: R150 shipped the `rhiever/fmsave 0.18.0` upgrade across Dockerfile, Pyodide (`?v=43`), and CI workflows after auditing `public/fm_layout_patcher.py` (confirming all 6 overlays remain required on `27.1.0+2505117`), wired captaincy armbands, plain-integer facilities, individual training flags, staff scouting knowledge, positive loan wage share %, and `SponsorType.OTHER_INCOME` cleanly with `?v=42` degradation protection.
- 29 Dec 2026: Synced `rhiever/fmsave` from `0.26.0` to `0.26.1` across all seven active pin sites (`?v=109`), updated `YagoBi123/FM27-Season-Recap-KR` reference tracking (`v7.7.0` → `v7.7.2`), and reviewed `pbakaus/impeccable` `skill-v4.13.22` as watch-only (no hook/live-mode adoption).
- 29 Dec 2026 (R925): Synced `rhiever/fmsave` from `0.26.1` to `0.26.2` across all seven active pin sites (`?v=111`), aligned FM27 `27.2.1` build-gate catalogs/docs/KB/tests with `fmsave 0.26.2` and live adapter unlocks, and updated `YagoBi123/FM27-Season-Recap-KR` reference tracking (`v7.7.2` → `v7.9.1`).
- 30 Dec 2026 (R931): Synced `rhiever/fmsave` from `0.26.2` to `0.26.3` across all seven active pin sites (`?v=113`) with a minimal `_MiniClubs` proxy shim (`table_row_count`, `record_spans`) in `public/fm_fmsave_adapter.py`, and updated `YagoBi123/FM27-Season-Recap-KR` reference tracking (`v7.9.1` → `v7.10.1`).
- 31 Dec 2026 (R965): Synced `rhiever/fmsave` from `0.26.3` to `0.26.4` across all seven active pin sites (`?v=114`) with zero changes to `public/fm_fmsave_adapter.py` or `public/fm_layout_patcher.py`, refreshed `minimatch` override note (`^11.0.31`) and `YagoBi123/FM27-Season-Recap-KR` reference tracking (`v7.10.1` → `v7.11.1`), and updated six routine direct npm dependencies (`posthog-node`, `posthog-js`, `lucide-react`, and three `@fontsource-variable/*` packages).

## Rejected for now

| Tool or skill | Why not now |
| --- | --- |
| `datadog`, `vercel`, `docker` | Not primary workflows for this project. |
| `code-review` | `fm27-data-parity` already owns the project review workflow. |
| `iterate` | Requires draft pull requests and conflicts with the ready-PR rule. |
| `frontend-design` | Would compete with the FM27 design language. |
| Full `impeccable` hook and live mode | Too much write access and agent autonomy for the current stage. Revisit after the data-safety work. |
| `farukkavlak/fm-cli` | PC-only BepInEx live game-control mod; we stay phone-first read-only `.fm` save analysis. |
| `scenario-labs/skills` | 3D/video art generation skills; unrelated to FM27 analytics. |
| `erkamyaman/unslop-anything` | Duplicates `pbakaus/impeccable` which is already installed. |
| `google/skills` | Mostly Ads/Cloud/Gerrit/Rust skills; nothing needed for our Vite/React/Gemini stack. |
| `hukun2005/scoutmind-fm27` | Windows desktop tool using live memory scanning (`FMSuperScout`) and exposing raw numeric CA/PA; conflicts with phone-first read-only `.fm` save and zero-raw-CA/PA rules. |
| `pangzixiang/fm27-ai-assistant` | PC-only BepInEx 6 IL2CPP in-game mod; we stay phone-first read-only `.fm` save analysis. |
| `Malm4l/SaveRay` | Centres on hidden attributes and raw CA/PA; conflicts with zero-raw-CA/PA rule. |
| `gabriel-arquiter/radar-fm27` | Windows BepInEx 6 IL2CPP in-game mod; conflicts with phone-first read-only `.fm` save rule. |
| `HerikR0drigues/pitchlens` | Desktop live-memory scouting reader; conflicts with phone-first `.fm` save-file workflow. |
| `hawkers63/Box2Box` | Proprietary Windows desktop fixture viewer (All Rights Reserved); not open-source or mobile-web. |
| `tozmoz/FMLibreEditor` | Live memory / save editor; strictly excluded by read-only save policy. |
| `Ishtare/FM27E0-CAgrowth` | Live memory / CA-growth cheat editor; strictly excluded by read-only and zero-raw-CA/PA policy. |
