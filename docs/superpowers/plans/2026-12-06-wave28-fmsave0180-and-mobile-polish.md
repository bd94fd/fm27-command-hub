# Wave 28 (`R150`–`R152`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reclaim bundle headroom (`R152`), cut Tactics & Corners mobile scroll depth and enlarge `MetricInfoPopover` touch targets (`R151`), and upgrade to `fmsave 0.18.0` with real club captaincy, training/youth facility scores, player training flags, staff scouting knowledge, and loan wage percentages across UI and AI Analyst (`R150`).

**Architecture:** Deliver three small, independently shippable pull requests in dependency order: (1) `R152` prep PR trimming unused non-Latin font subsets from `dist/`, trimming any non-startup entry code, and updating safe dev/icon tooling; (2) `R151` mobile UX PR folding secondary cards in `Tactics & Corners` into collapsed-on-mobile drawers (`md+` unchanged) and expanding `MetricInfoPopover` (`?`) touch targets while tightening `mobile:gate` noise filters; (3) `R150` `fmsave 0.18.0` data-parity PR bumping Python/worker cache-busters (`?v=42` → `?v=43`), wiring new model extractors, TypeScript hydrators, shared `src/utils/` selectors, UI surfaces, `tacticalAnalystContext.ts`, and `docs/data-parity-contract-map.md`.

**Tech Stack:** React 19, TypeScript 7 (`"strict": true`), Vite 8, Tailwind CSS v4, Express 5, Pyodide `314.0.8` (`compression.zstd` + `WORKERFS`), Python `fmsave==0.18.0`, Node built-in test runner (`node --test`), `oxlint`, Prettier, headless Chrome CDP gates.

**Spec:** [ROADMAP.md](../../../ROADMAP.md), [TOOLING-WATCHLIST.md](../../../TOOLING-WATCHLIST.md), [docs/mobile-design-system.md](../../mobile-design-system.md), [docs/data-parity-contract-map.md](../../data-parity-contract-map.md), [docs/performance-budgets.md](../../performance-budgets.md), and `rhiever/fmsave v0.18.0` release notes (`6 Dec 2026`).

## Global Constraints

- Zero Fake Data & Zero Raw CA/PA: every screen and prompt uses relative `1.0★–5.0★` ratings and qualitative Scout Badges; missing values print blank/`--`/`Unknown` and never invent defaults.
- Strict TypeScript: `"strict": true` with zero `any` in `src/` or `server/` (`src/utils/typeSafety.test.ts` enforces this).
- Money & Attribute Formatting: reuse helpers in `src/utils/clubFinances.ts`, `src/utils/squadViewHelpers.ts`, and `clampAttributeValue` in `src/types/fmSave.ts` (never add private copies).
- Mobile-First Full Sync: phone Pyodide `WORKERFS` remains default; server upload stays opt-in; never load `public/fm-save-mapper.py` (~11k lines) wholesale — inspect via `rg -n` and bounded slices.
- Cache-Buster Sync: `R150` bumps `WORKER_CACHE_BUSTER` (`?v=42` → `?v=43`) and syncs every reference (`public/fm-save-mapper.py`, `public/fm-save-worker.js`, `src/utils/decoderVersion.ts`, `Dockerfile`, `.github/workflows/ci.yml`, tests, docs, and `.agent/rules/fm-save-parser.md`) in the same PR.
- Python Environment Hygiene: keep system `python3` free of `fmsave` so `fm27PatchDiagnostics.test.ts` stays green in `npm test`; install `fmsave==0.18.0` only in `/tmp/fmsave-venv` and pass `FMSAVE_PYTHON=/tmp/fmsave-venv/bin/python3` for real-save regression and server checks.
- Budget Discipline: keep all limits in `src/utils/performanceBudget.ts` unchanged (`3.05 MB` `dist/`, `600.6 KiB` total JS gzip, `132.8 KiB` initial JS gzip, `130` precache entries).
- Prettier Surface: keep `.github/**/*.yml`, `package.json`, `tsconfig.json`, `vercel.json`, `server.ts`, `vite.config.ts`, `scripts/**/*.mjs`, and `server/**/*.ts` formatted cleanly (`npm run format:check`).

## Review Focus

- `ClubFacilities.training_facilities` and `youth_facilities` in `fmsave 0.18.0` are plain `int | None` (`0–20`) rather than `CodedValue`: verify `_format_facility_rating` handles `0` (`None` / unknown, not `0/20`) and integers `1–20`, and test both fast (`_extract_club_facilities_fast`) and fallback paths against `auto_save.fm`.
- `save.captaincy()` can raise `UnsupportedGameError` on unsupported layouts or return empty / `None` UIDs on multi-manager or vacant clubs: verify missing/empty `captaincy()` degrades gracefully without failing decode, and captain/vice-captain UID resolution handles squad-pool players cleanly while omitting empty strings.
- `LoanOffer.playing_wage_percent` and `unused_wage_percent` use `0` for both `0%` and unspecified values: label or omit ambiguous `0%` honestly instead of claiming `"0% wage paid"`, and preserve existing `"£X/mo playing fee"` formatting when wage % is absent.
- `Staff.scouting_knowledge` stores raw `nation_id` + `0..100` knowledge per staff member and could have unmapped IDs or long lists: drop unknown `nation_id` entries safely, map `{ nation, knowledgePct }` concisely, and cap Analyst `backroom_staff` knowledge formatting (top 5 nations per scout/DoF) so the `18,000`-character prompt budget stays intact.
- `MetricInfoPopover` (`?`) hit-area expansion (`min-h-[36px] min-w-[36px]`) and `Tactics & Corners` mobile drawers (`md:block`): ensure expanded touch padding inside inline stat rows does not push narrow `320px`/`390px`/`448px` cards into horizontal overflow and never hides `LastMatchTacticBlueprintCard` or `PlayVsInstructionsCard` on `md+` desktop viewports.

---

## PR 1 — `R152`: Dist/Bundle Headroom Trim & Safe Tooling Refresh

### Task 1: Strip unused non-Latin `@fontsource-variable` `.woff2` subsets from `dist/`

**Files:**
- Modify: `src/index.css:1-6`
- Modify: `vite.config.ts:70-82`
- Modify: `src/utils/startupBundle.test.ts` (add assertion verifying zero non-Latin font imports in `src/index.css`)
- Test: `src/utils/startupBundle.test.ts`

**Interfaces:**
- Consumes: `@fontsource-variable/{plus-jakarta-sans,outfit,jetbrains-mono}/files/*-latin*-wght-normal.woff2` unicode-range `@font-face` declarations from those packages.
- Produces: Clean `dist/assets/` containing only Latin + Latin-ext variable fonts (~36 KB smaller `dist/`), allowing simplification of `vite.config.ts` `globIgnores` while staying under `132.8 KiB` initial JS and `3.05 MB` `dist/`.

- [ ] **Step 1: Write failing bundle/font-subset contract test in `src/utils/startupBundle.test.ts`**

Add a test `test('R152: src/index.css imports Latin-only font-face subsets without bundling cyrillic/greek/vietnamese woff2', () => ...)` reading `src/index.css` and asserting it contains explicit `@font-face` rules or `./*-latin*.woff2` subset declarations rather than bare whole-package `@import "@fontsource-variable/jetbrains-mono";` that pulls Cyrillic, Greek, and Vietnamese font files into `dist/`.

- [ ] **Step 2: Run the test to confirm it fails**

Run: `node --import tsx --test src/utils/startupBundle.test.ts`
Expected: FAIL because `src/index.css` currently uses barrel imports (`@import "@fontsource-variable/...";`).

- [ ] **Step 3: Replace barrel `@fontsource-variable` imports in `src/index.css:2-4` with explicit Latin + Latin-ext `@font-face` blocks**

Copy the exact `latin-ext-wght-normal` and `latin-wght-normal` `@font-face` blocks (preserving `font-weight`, `font-display: swap`, and `unicode-range`) referencing `@fontsource-variable/{plus-jakarta-sans,outfit,jetbrains-mono}/files/*` into `src/index.css`, then prune the redundant non-Latin font exclusion patterns in `vite.config.ts:78-80`.

- [ ] **Step 4: Run test, build, and budget verification**

Run: `node --import tsx --test src/utils/startupBundle.test.ts && npm run build && npm run budget:check && npm run verify:precache`
Expected: PASS; confirm non-Latin `.woff2` files are absent from `dist/assets/` and `total dist size` drops from `3.02 MB` to ~`2.98 MB`.

- [ ] **Step 5: Commit**

```bash
git add src/index.css vite.config.ts src/utils/startupBundle.test.ts
git commit -m "perf(bundle): exclude non-Latin font subsets from dist assets (R152)"
```

---

### Task 2: Check entry chunk trim, apply `lucide-react` `1.87.0 → 1.88.0`, review `impeccable engine-v0.1.38`, and sync `ROADMAP.md` / `TOOLING-WATCHLIST.md`

**Files:**
- Modify: `package.json`, `package-lock.json`
- Modify: `TOOLING-WATCHLIST.md` (record `engine-v0.1.38` check in Decision log)
- Modify: `ROADMAP.md` (add Wave 28 table `R150`–`R152`, mark `R152` Done)
- Modify: `docs/performance-budgets.md` (record `R152` `dist/` headroom win)

**Interfaces:**
- Consumes: `npm outdated`, `npm run check:upstream`, existing icon allow-list in `vite.config.ts` (`lucide-lazy-icons`).
- Produces: Up-to-date `lucide-react@1.88.0`, verified `npm run audit:security` & `npm run licenses:check`, documented `impeccable` `engine-v0.1.38` Watch note.

- [ ] **Step 1: Verify whether `impeccable` `engine-v0.1.38` warrants a bump and inspect `dist/assets/index-*.js` imports**

Run: `gh api repos/pbakaus/impeccable/releases/latest --jq '.body' && npx vite-bundle-visualizer` (or inspect `src/App.tsx` top-level imports for any lazy modal/util pulled eagerly). Note: only extract a lazy import if it clearly removes ≥ `0.5 KiB` from initial JS without regressing first paint.

- [ ] **Step 2: Apply `lucide-react` `1.87.0 → 1.88.0` safely**

Run: `npm install --save-exact --legacy-peer-deps lucide-react@1.88.0 && npm run lint && npm run format:check && npm run audit:security && npm run licenses:check`
Expected: Zero lint/format/security/licence errors.

- [ ] **Step 3: Run full test & budget check, update `ROADMAP.md`, `TOOLING-WATCHLIST.md`, and `docs/performance-budgets.md`**

Run: `npm test && npm run build && npm run budget:check && npm run verify:precache`
Expected: PASS within all budgets (`initial JS <= 132.8 KiB`, `total dist <= 3.05 MB`).

- [ ] **Step 4: Commit and land PR 1 (`Roadmap: R152`)**

```bash
git add package.json package-lock.json ROADMAP.md TOOLING-WATCHLIST.md docs/performance-budgets.md
git commit -m "chore(deps,roadmap): queue Wave 28, bump lucide-react 1.88.0 & log R152 headroom win (R152)"
```

---

## PR 2 — `R151`: Tactics & Corners Mobile Scroll Reduction & `MetricInfoPopover` Touch Targets

### Task 3: Fold secondary Tactics cards into tap-to-expand mobile drawers (`Tactics & Corners`)

**Files:**
- Modify: `src/components/TacticalWarRoom.tsx:390-436`
- Modify: `src/utils/r138InteractivePitch.test.ts` (add regression test asserting mobile drawer wrappers & pitch-first order)
- Test: `src/utils/r138InteractivePitch.test.ts`

**Interfaces:**
- Consumes: `LastMatchTacticBlueprintCard`, `PlayVsInstructionsCard`, `InteractivePitchBuilder` props in `TacticalWarRoom.tsx`.
- Produces: Default-collapsed mobile disclosure drawers (`< md`) for `LastMatchTacticBlueprint` and `Play vs Instructions` with one-line live verdicts on their toggle bars (`hidden md:block` bypassed cleanly on desktop so `md+` renders identically without extra clicks), dropping `Tactics & Corners` mobile height from `5.54` screens (`390x844`) / `4.52` (`448x998`) to `<= 3.8` screens.

- [ ] **Step 1: Write failing test in `src/utils/r138InteractivePitch.test.ts`**

Add test `test('R151: Tactics & Corners collapses LastMatchTacticBlueprint and PlayVsInstructions into >= 36px mobile drawers while keeping desktop inline', () => ...)` asserting `TacticalWarRoom.tsx` declares independent mobile toggle state (`showMobileLastMatch`, `showMobilePlayCheck`) with `min-h-[40px]` toggle buttons containing `aria-expanded` inside `md:hidden` containers and `hidden md:block` for desktop pass-through.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/utils/r138InteractivePitch.test.ts`
Expected: FAIL because `TacticalWarRoom.tsx` currently renders full `LastMatchTacticBlueprintCard` and `PlayVsInstructionsCard` expanded on mobile.

- [ ] **Step 3: Implement collapsible mobile drawers in `src/components/TacticalWarRoom.tsx:390-436`**

Keep `InteractivePitchBuilder` (`order-1`) unfiltered above the fold. Wrap `LastMatchTacticBlueprintCard` (`order-2`) and `PlayVsInstructionsCard` cleanly with a mobile toggle header (`md:hidden`, `min-h-[40px]`, emerald chevron, concise 1-line summary of tactic style/mentality or Play-vs-Instructions verdict) controlling visibility on `< md` (`showMobileLastMatch ? 'block' : 'hidden md:block'`). Preserve `md:order-1` / `md:block` identically for desktop (`npm run parity:compare` clean on `desktop` if verified).

- [ ] **Step 4: Verify unit test and lint**

Run: `node --import tsx --test src/utils/r138InteractivePitch.test.ts && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/TacticalWarRoom.tsx src/utils/r138InteractivePitch.test.ts
git commit -m "feat(mobile): collapse secondary Tactics cards on phones to cut scroll depth (R151)"
```

---

### Task 4: Expand `MetricInfoPopover` (`?`) hit targets to `>= 36px` and exclude hidden skip links from mobile tap-target counts

**Files:**
- Modify: `src/components/MetricInfoPopover.tsx:99-111`
- Modify: `src/utils/accessibilityContract.test.ts` (add test asserting `MetricInfoPopover` button has `>= 36px` min touch bounds on mobile)
- Modify: `.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs:190-196` (skip `1×1px` visually-hidden clip/sr-only links like `device-matrix.mjs` does)
- Modify: `ROADMAP.md` (mark `R151` Done), `docs/known-issues.md` (append Wave 28 mobile UX check row)
- Test: `src/utils/accessibilityContract.test.ts`, `src/utils/r130ExplainersAndLevelGuide.test.ts`

**Interfaces:**
- Consumes: `MetricInfoPopover` (`src/components/MetricInfoPopover.tsx`) call sites across `OverviewTab`, `PlayerModalMobileStrip`, `HubFinancesPanel`, `SquadDepthVerdictCard`, `FinishingDumbbellChart`, `PressingLeadersCard`.
- Produces: Touch-compliant `min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px]` trigger button (reducing `Player Detail` `<36px` count from `5` to `0` on mobile) and clean `0`-false-positive `mobile:gate` telemetry.

- [ ] **Step 1: Write failing contract test in `src/utils/accessibilityContract.test.ts`**

Add test `test('MetricInfoPopover trigger meets 36px minimum touch height on mobile', () => ...)` checking `src/components/MetricInfoPopover.tsx` for `min-h-[36px] min-w-[36px]`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/utils/accessibilityContract.test.ts`
Expected: FAIL because `MetricInfoPopover.tsx:107` currently uses `p-1` without a `36px` floor.

- [ ] **Step 3: Update `MetricInfoPopover.tsx:107` and `mobile-ux-audit.mjs:190-196`**

- In `MetricInfoPopover.tsx:107`, set `min-h-[36px] min-w-[36px] sm:min-h-[28px] sm:min-w-[28px]` with centered `HelpCircle` icon and `-m-1.5 sm:m-0` negative margin only if needed to preserve visual text alignment without horizontal overflow (`0px` overflow verified across `320px`, `390x844`, `448x998`).
- In `mobile-ux-audit.mjs:190-196` `isVisible(el)`, mirror `device-matrix.mjs:144-145` by excluding clipped `sr-only` skip links (`style.clip === 'rect(0px, 0px, 0px, 0px)' || (rect.width <= 1 && rect.height <= 1)`).

- [ ] **Step 4: Build and run real-save mobile + accessibility browser gates**

Run:
1. `npm test && npm run lint && npm run format:check && npm run build && npm run budget:check`
2. Start server daemon `NODE_ENV=production PORT=12000 npm start` and run serially:
   `npm run ui:audit && npm run device:matrix && npm run mobile:gate -- --save=.agents_tmp/uploads/auto_save.fm && npm run a11y:audit -- --save=.agents_tmp/uploads/auto_save.fm`
3. Stop daemon cleanly.
Expected:
- `ui:audit`: `0px` overflow, `under36px=0` on `mobile`, `pixel-10-pro-xl`, `desktop`.
- `device:matrix`: `7/7` clean.
- `mobile:gate`: `Tactics & Corners` `<= 3.8` screens at `390x844`, median `<= 2.4` screens, `0` non-sr-only `<36px` targets across all 6 tabs AND `Player Detail` overlay, `0` overflow, `0` nav overlaps.
- `a11y:audit`: `43/43` PASS.

- [ ] **Step 5: Update `ROADMAP.md` (`R151` Done), commit, and land PR 2 (`Roadmap: R151`)**

```bash
git add src/components/MetricInfoPopover.tsx src/utils/accessibilityContract.test.ts .agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs docs/known-issues.md ROADMAP.md
git commit -m "fix(mobile,a11y): expand MetricInfoPopover tap area & record R151 scroll gains (R151)"
```

---

## PR 3 — `R150`: `fmsave 0.18.0` Upgrade & New Real Save Fields (`?v=43`)

### Task 5: Validate `fm_layout_patcher.py` on `fmsave 0.18.0` + `auto_save.fm` and sync version pins (`?v=43`)

**Files:**
- Modify: `Dockerfile:2,15,25` (`fmsave==0.18.0`)
- Modify: `.github/workflows/ci.yml:131` (`fmsave==0.18.0`)
- Modify: `public/fm-save-worker.js:4,10-12` (`FMSAVE_VERSION = '0.18.0'`, PyPI URL `https://files.pythonhosted.org/packages/6a/71/85b257f21d8baf44b6cd1e295ec53d20789f0de8aa2c5365423397e608a3/fmsave-0.18.0-py3-none-any.whl`, `?v=43`)
- Modify: `src/utils/decoderVersion.ts:12,15` (`WORKER_CACHE_BUSTER = '?v=43'`)
- Modify: `public/fm-save-mapper.py` (`MAPPER_CACHE_BUSTER = "?v=43"`)
- Modify: `src/utils/fmSaveHydrator.test.ts:568-570,1448-1452,1747` & `src/utils/mobileFixes.test.ts:734` (update synced `?v=43` assertions; review `src/utils/decoderCacheBuster.test.ts` hash expectations)

**Interfaces:**
- Consumes: Clean `/tmp/fmsave-venv` upgraded cleanly in isolation (`pip install fmsave==0.18.0`) while leaving system `python3` free of `fmsave`.
- Produces: Synchronised `0.18.0` pin and `?v=43` cache-buster across worker, mapper, Docker, CI, and TypeScript clients, plus confirmed zero layout-patcher conflicts on `auto_save.fm`.

- [ ] **Step 1: Audit `fm_layout_patcher.py` & verify `fmsave 0.18.0` compatibility in `/tmp/fmsave-venv` BEFORE modifying repo pins**

Run: `/tmp/fmsave-venv/bin/pip install --upgrade "fmsave==0.18.0" && FM27_REAL_SAVE_DIR=.agents_tmp/uploads /tmp/fmsave-venv/bin/python -m unittest tests.python.test_fm_layout_patcher tests.python.test_real_save_regression -v`
Audit `public/fm_layout_patcher.py` against `fmsave 0.18.0`'s shipped schema and drop or simplify any patches now superseded upstream while preserving compatibility with tested older builds. Also run a quick one-liner reading `auto_save.fm` with `fmsave==0.18.0` to inspect what `save.captaincy()`, `save.facilities()`, `p.weaker_foot_training`, `p.individual_training_intensity`, `s.scouting_knowledge`, and `save.loan_offers()` return on Bobby's real save!

- [ ] **Step 2: Write failing version-sync test updates in `src/utils/fmSaveHydrator.test.ts` & `src/utils/mobileFixes.test.ts`**

Update `?v=42` expectations in `fmSaveHydrator.test.ts:568-570,1448-1452,1747` and `mobileFixes.test.ts:734` to `?v=43` and run `node --import tsx --test src/utils/fmSaveHydrator.test.ts src/utils/decoderCacheBuster.test.ts` to confirm failure.

- [ ] **Step 3: Bump `0.18.0` + `?v=43` across `Dockerfile`, `.github/workflows/ci.yml`, `public/fm-save-worker.js`, `public/fm-save-mapper.py`, and `src/utils/decoderVersion.ts`**

Ensure every script URL in `public/fm-save-worker.js` (`fm-save-mapper.py?v=43`, `fm_layout_patcher.py?v=43`) and `MAPPER_CACHE_BUSTER` matches `WORKER_CACHE_BUSTER`.

- [ ] **Step 4: Run Python, Docker & Pyodide (`?v=43`) wheel verification**

Run:
1. `python3 -m unittest discover -s tests/python -v && node --import tsx --test src/utils/fmSaveHydrator.test.ts src/utils/decoderCacheBuster.test.ts src/utils/mobileFixes.test.ts`
2. Verify the `fmsave==0.18.0` wheel installs and decodes cleanly in BOTH the `Dockerfile` server configuration and the browser Pyodide Web Worker (`?v=43`, via `npm run offline:check` / `npm run smoke:e2e`).
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add Dockerfile .github/workflows/ci.yml public/fm-save-worker.js public/fm-save-mapper.py src/utils/decoderVersion.ts src/utils/fmSaveHydrator.test.ts src/utils/mobileFixes.test.ts
git commit -m "build(decoder): upgrade pinned fmsave to 0.18.0 and bump cache buster to ?v=43 (R150)"
```

---

### Task 6: Decode `captaincy()`, `facilities` (plain int `0..20`), player training, staff scouting knowledge & loan wage % in `fm-save-mapper.py`

**Files:**
- Modify: `public/fm-save-mapper.py`:
  - `step_1_save_meta` / `step_3_*` governance builder (`captaincy` dict `{ captainUid, captainName, viceCaptainUid, viceCaptainName }`)
  - `step_2_players` (`weakerFootTraining: bool | None`, `individualTrainingIntensity: str | None`)
  - `step_2_3_staff` (`scoutingKnowledge: [{ nation: str, nationId: int, knowledgePct: int }]` sorted descending, top 5 nations per staff via `_build_nation_lookup`)
  - `_format_facility_rating` (`public/fm-save-mapper.py:6641-6652`) & `_extract_club_facilities_fast` (`public/fm-save-mapper.py:6688-6702`) — handle plain `int` `1..20` (`"{val}/20"`; treat `0` or out-of-range as `None`), keeping string labels on `CodedValue`
  - `_extract_loan_offers` block (`public/fm-save-mapper.py:1947-1984`) — extract `playingWagePercent` and `unusedWagePercent` (`int | None`)
  - `extractionManifest` (`hasCaptaincy?: bool`, `scoutingKnowledgeCount?: int`)
- Modify: `tests/python/test_fm_save_mapper.py` (or create `tests/python/test_fmsave0180_extraction.py`)
- Test: `tests/python/test_fmsave0180_extraction.py`, `tests/python/test_real_save_regression.py`

**Interfaces:**
- Consumes: `fmsave 0.18.0` APIs (`save.captaincy()`, `ClubFacilities.training_facilities` / `youth_facilities`, `Player.weaker_foot_training` / `individual_training_intensity`, `Staff.scouting_knowledge`, `LoanOffer.playing_wage_percent` / `unused_wage_percent`).
- Produces: Backwards-compatible additive fields in `Pass0ExtractionPayload` / `DecodedFmSavePayload` JSON (`governance.captaincy`, `facilities.training` / `youth`, `players[].weakerFootTraining`, `players[].individualTrainingIntensity`, `staff[].scoutingKnowledge`, `activeTransferOffers[].playingWagePercent` / `unusedWagePercent`) with `deep_scrub_ca_pa()` intact.

- [ ] **Step 1: Write failing Python unit tests covering all 5 `0.18.0` additions + edge cases**

In `tests/python/test_fmsave0180_extraction.py`:
1. `test_format_facility_rating_handles_plain_ints_and_zero_safely`: `_format_facility_rating(12) == "12/20"`, `_format_facility_rating(0) is None`, `_format_facility_rating(CodedValue)` keeps formatted label.
2. `test_extract_captaincy_resolves_names_and_handles_unsupported_gracefully`: verifies `{ captainUid, captainName, viceCaptainUid, viceCaptainName }` on matching managed club and `None` / omitted when `captaincy()` raises `UnsupportedGameError` or has `None` UIDs.
3. `test_extract_staff_scouting_knowledge_resolves_nations_drops_unknowns_and_caps_top5`: maps `StaffScoutingKnowledge(nation_id, raw_knowledge)` to sorted top 5 known nations, omitting unresolved IDs.
4. `test_extract_loan_offer_wage_percents_preserve_ints`: reads `playing_wage_percent` and `unused_wage_percent` cleanly without clobbering monthly fees.
5. `test_extract_player_training_flags_preserve_none_when_absent`: emits `weakerFootTraining` / `individualTrainingIntensity` when present and `None` when absent.

- [ ] **Step 2: Run Python test to confirm failure**

Run: `/tmp/fmsave-venv/bin/python -m unittest tests.python.test_fmsave0180_extraction -v`
Expected: FAIL.

- [ ] **Step 3: Implement additive `0.18.0` extractors in `public/fm-save-mapper.py`**

Implement helper functions cleanly inside `public/fm-save-mapper.py`:
- `_extract_captaincy(save, club_uid, squad_name_by_uid) -> dict[str, Any] | None`
- `_extract_staff_scouting_knowledge(staff_obj, nation_lookup) -> list[dict[str, Any]]` (sorted descending by `raw_knowledge`, capped at 5)
- Update `_format_facility_rating` to accept plain `int` `1 <= raw <= 20` (never treat `bool` as `int`, never emit `"0/20"`).
- Add `weakerFootTraining` and `individualTrainingIntensity` (whitelisting `'half' | 'normal' | 'double' | 'automatic'`) in player mapping; omit/pass `None` when absent.
- Add `playingWagePercent` and `unusedWagePercent` on loan items in `active_offers_out`.

- [ ] **Step 4: Re-run Python tests + refresh `auto_save` manifest carefully**

Run:
1. `python3 -m py_compile public/*.py`
2. `/tmp/fmsave-venv/bin/python -m unittest discover -s tests/python -v`
3. Inspect any legitimate hash/count diff on `auto_save.fm` via `/tmp/fmsave-venv/bin/python scripts/real-save-manifest.py --save-dir .agents_tmp/uploads --output tests/fixtures/real-saves/manifest.json` (remember merge-in-place preserves `auto_save_v03_` and `last_save_overwrite_backup`), then re-run `test_real_save_regression`!
Expected: All Python unit tests and `4/4` real-save regression tests PASS.

- [ ] **Step 5: Commit**

```bash
git add public/fm-save-mapper.py tests/python/test_fmsave0180_extraction.py tests/fixtures/real-saves/manifest.json
git commit -m "feat(decoder): extract fmsave 0.18.0 captaincy, facilities, training flags, scouting knowledge & loan wage % (R150)"
```

---

### Task 7: Hydrate TypeScript models & shared selectors (`src/types/`, `src/utils/`)

**Files:**
- Modify: `src/types/fmSave.ts` (add `CaptaincyAssignment` on `ClubGovernanceState`, `StaffScoutingKnowledgeEntry` interface, `playingWagePercent` / `unusedWagePercent` on `ActiveTransferOffer`, optional manifest counts)
- Modify: `src/types/fm27.ts` (`isCaptain?: boolean`, `isViceCaptain?: boolean`, `weakerFootTraining?: boolean | null`, `individualTrainingIntensity?: 'half' | 'normal' | 'double' | 'automatic' | null` on `PlayerRecord`; `scoutingKnowledge?: StaffScoutingKnowledgeEntry[] | null` on `StaffRecord`)
- Modify: `src/utils/fmSaveHydrator.ts`, `src/utils/hydratePlayerMerge.ts`, `src/utils/hydrateStaff.ts` (copy new fields cleanly; clear stale captaincy badges cleanly on re-sync)
- Modify: `src/utils/clubGovernanceAndTactics.ts` (update `formatActiveTransferOffersSummary` to surface positive `playingWagePercent`/`unusedWagePercent` cleanly, leaving ambiguous `0%` unlabelled as `"wage % not specified"` only when explicit; add shared `formatCaptaincySummary`, `formatStaffScoutingKnowledgeSummary`, and `formatPlayerTrainingPlanBadge` pure selectors)
- Modify: `src/utils/transferAudit.ts` & callers (`AppMainContent.tsx`, `tacticalAnalystContext.ts`) — wire decoded `governance?.captaincy` names automatically into `leagueContext.captainNames`!
- Test: `src/utils/fmsave0180Parity.test.ts` (new dedicated parity test suite)

**Interfaces:**
- Consumes: Decoded payload properties from Task 6.
- Produces: Shared selectors in `src/utils/clubGovernanceAndTactics.ts` imported identically by both UI components (Task 8) and `src/utils/tacticalAnalystContext.ts` (zero formatting divergence per `fm27-data-parity`).

- [ ] **Step 1: Write failing parity tests in `src/utils/fmsave0180Parity.test.ts`**

Write tests asserting:
1. `hydrateFmSave` sets `isCaptain` / `isViceCaptain` from `governance.captaincy` and clears stale flags when a subsequent save reassigns or omits captaincy.
2. `buildSquadTransferAudit` receives decoded captain names automatically and shields the named club captain from routine surplus/wage sale nudges (reusing existing `leagueContext.captainNames` rule).
3. `formatActiveTransferOffersSummary` formats `{ isLoan: true, playingWagePercent: 50, unusedWagePercent: 100 }` using exact text and handles `{ playingWagePercent: 0, unusedWagePercent: 0 }` without inventing `"0% wage"`.
4. `formatStaffScoutingKnowledgeSummary` formats sorted nations (`"Belgium (90%) · France (75%)"`) and returns `null` when empty.
5. `formatPlayerTrainingPlanBadge` formats intensity + weaker-foot training cleanly (`"Double Intensity · Weaker Foot"`) and returns `null` for `null`/`undefined`.
6. Legacy `?v=42` IndexedDB save payloads (missing `governance.captaincy`, `scoutingKnowledge`, `weakerFootTraining`, `individualTrainingIntensity`, loan wage `%`, or carrying legacy/zero facility strings) hydrate cleanly and degrade without emitting fake `0/20` values or throwing UI/Analyst crashes until the user re-imports.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/utils/fmsave0180Parity.test.ts`
Expected: FAIL because new types/selectors do not exist yet.

- [ ] **Step 3: Implement TypeScript types, hydrators, and shared selectors**

Add typed interfaces cleanly (`no any`), wire `hydrateStaff`, `hydratePlayerMerge` (`isCaptain`/`isViceCaptain`/`weakerFootTraining`/`individualTrainingIntensity`), `formatActiveTransferOffersSummary`, `formatCaptaincySummary`, `formatStaffScoutingKnowledgeSummary`, and `formatPlayerTrainingPlanBadge`. Pass decoded `captainNames` from `governance.captaincy` into `transferAudit` callsites.

- [ ] **Step 4: Run targeted parity tests + `typeSafety.test.ts` + `clubFinances.test.ts`**

Run: `node --import tsx --test src/utils/fmsave0180Parity.test.ts src/utils/typeSafety.test.ts src/utils/clubFinances.test.ts src/utils/hydrateStaff.test.ts && npm run lint`
Expected: PASS (`0` TS/oxlint errors, `0` `any`).

- [ ] **Step 5: Commit**

```bash
git add src/types/fmSave.ts src/types/fm27.ts src/utils/fmSaveHydrator.ts src/utils/hydratePlayerMerge.ts src/utils/hydrateStaff.ts src/utils/clubGovernanceAndTactics.ts src/utils/transferAudit.ts src/utils/fmsave0180Parity.test.ts src/components/shell/AppMainContent.tsx
git commit -m "feat(hydrator,parity): wire fmsave 0.18.0 types, captaincy transfer shields & shared selectors (R150)"
```

---

### Task 8: Surface `0.18.0` data in UI & AI Analyst, update `data-parity-contract-map.md`, `decoderFieldCoverage.ts`, and docs (`R150`)

**Files:**
- Modify: `src/utils/tacticalAnalystContext.ts` (feed `formatCaptaincySummary` + captain tags, `formatStaffScoutingKnowledgeSummary` for scouts/DoF, `formatPlayerTrainingPlanBadge`, and update line `1132` scope note: agreed future transfers remain undecoded, while club captaincy & facility ratings are decoded on supported layouts)
- Modify: `src/components/mobile/MobilePlayerCard.tsx` / `src/components/player-detail/OverviewTab.tsx` (render subtle `C` / `VC` captaincy pill + training intensity/weaker-foot indicator when present)
- Modify: `src/components/StaffDetailModal.tsx` (render shared `formatStaffScoutingKnowledgeSummary` pill block when present)
- Modify: `src/components/ClubGovernanceBanner.tsx` (render `Captaincy` line via `formatCaptaincySummary` alongside facilities)
- Modify: `src/utils/decoderFieldCoverage.ts` & `docs/decoder-field-coverage.md` (record new `0.18.0` supplied fields & tests)
- Modify: `docs/data-parity-contract-map.md` (add rows 121–125 for Captaincy, Facilities `int`, Player Training flags, Staff Scouting Knowledge, Loan Wage %)
- Modify: `README.md`, `ARCHITECTURE.md`, `docs/ANTIGRAVITY_HANDOFF.md`, `docs/real-save-regression.md`, `.agent/rules/fm-save-parser.md`, `ROADMAP.md` (mark `R150` Done, **Wave 28 complete**)
- Modify: `src/utils/r127DynamicsAndAnalyst.test.ts` (update line 200 scope note assertion from `0.17.0` undecoded-captaincy to `0.18.0` decoded-captaincy + future-transfer scope)
- Test: `src/utils/fmsave0180Parity.test.ts`, `src/utils/dataParityContract.test.ts`, `src/utils/r122CoverageAndSetPieces.test.ts`

**Interfaces:**
- Consumes: Shared selectors (`formatCaptaincySummary`, `formatStaffScoutingKnowledgeSummary`, `formatPlayerTrainingPlanBadge`, updated `formatActiveTransferOffersSummary`) from Task 7.
- Produces: Synchronised UI cards, 18k-budget-compliant AI Analyst prompt blocks, complete `data-parity-contract-map.md` rows, and verified end-to-end tests.

- [ ] **Step 1: Add UI & AI Analyst parity assertions in `src/utils/fmsave0180Parity.test.ts` + update `r127DynamicsAndAnalyst.test.ts:200`**

Assert `buildLiveTacticalAnalystContext()` renders identical `formatCaptaincySummary`, `formatStaffScoutingKnowledgeSummary`, `formatClubFacilitiesSummary` (`Training=12/20`), and updated `Scope (fmsave 0.18.0)` within the 18k char cap, and confirm `dataParityContract.test.ts` expects the new contract rows cleanly.

- [ ] **Step 2: Run targeted tests to confirm failure before UI/Analyst wiring**

Run: `node --import tsx --test src/utils/fmsave0180Parity.test.ts src/utils/r127DynamicsAndAnalyst.test.ts src/utils/dataParityContract.test.ts`
Expected: FAIL.

- [ ] **Step 3: Wire selectors into `tacticalAnalystContext.ts`, `OverviewTab.tsx`, `MobilePlayerCard.tsx`, `StaffDetailModal.tsx`, `ClubGovernanceBanner.tsx`, `decoderFieldCoverage.ts`, and docs**

Ensure `src/components/mobile/MobilePlayerCard.tsx` preserves its 3-signal limit (treat `C`/`VC` cleanly in header beside player name rather than adding a 4th urgent pill; preserve `dark:text-slate-400` contrast and `aria-label="VS — Compare ..."` WCAG contract). Check `StaffDetailModal` keeps zero raw hidden attributes and hides scouting knowledge when absent.

- [ ] **Step 4: Run complete pre-push verification suite & full real-save CDP browser gates (`auto_save.fm`)**

Run in order:
1. `python3 -m py_compile public/*.py && python3 -m unittest discover -s tests/python -v && FM27_REAL_SAVE_DIR=.agents_tmp/uploads /tmp/fmsave-venv/bin/python -m unittest tests.python.test_real_save_regression -v`
2. `npm run lint && npm run format:check && npm run audit:security && npm run licenses:check && npm test && npm run test:coverage && npm run build && npm run budget:check && npm run verify:precache`
3. Serve production `dist/` on `PORT=12000` with `FMSAVE_PYTHON=/tmp/fmsave-venv/bin/python3` and run browser gates serially:
   `npm run ui:audit && npm run device:matrix && node .agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs --save=.agents_tmp/uploads/auto_save.fm --viewports=390x844,448x998,1440x900 && npm run mobile:gate -- --save=.agents_tmp/uploads/auto_save.fm && npm run sanity:check -- --save=.agents_tmp/uploads/auto_save.fm && npm run a11y:audit -- --save=.agents_tmp/uploads/auto_save.fm && npm run offline:check -- --save=.agents_tmp/uploads/auto_save.fm`

- [ ] **Step 5: Commit and land PR 3 (`Roadmap: R150`)**

```bash
git add -A
git commit -m "feat(fmsave-0.18): wire captaincy, facility grades, training flags, scouting knowledge & loan wages (R150)"
```

---

## Plan Self-Review

1. **Spec coverage:** Covers every priority gap after Waves 1–27 while excluding `R60`, `R62`, and `R63`: tight bundle headroom (`R152`), `Tactics & Corners` `5.54`-screen mobile scroll + `MetricInfoPopover` 5 `<36px` touch targets (`R151`), and `fmsave 0.18.0` released 6 Dec 2026 (`R150`).
2. **Step scan:** Every step specifies exact files, function names, assertions, and verification commands; zero ambiguous placeholders (`TBD` / `handle edge cases`).
3. **Type consistency:** Every field name (`weakerFootTraining`, `individualTrainingIntensity`, `scoutingKnowledge`, `playingWagePercent`, `unusedWagePercent`, `governance.captaincy`) and selector name (`formatCaptaincySummary`, `formatStaffScoutingKnowledgeSummary`, `formatPlayerTrainingPlanBadge`) matches across Tasks 6, 7, and 8.
4. **Review Focus coverage:** All five failure modes are explicitly tested inside Tasks 3, 4, 6, 7, and 8.
5. **Proportion:** Concise signatures and assertions across three right-sized PRs (`R152`, `R151`, `R150`), each independently shippable and browser-verified.
