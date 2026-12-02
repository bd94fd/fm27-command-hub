# R135 — Mobile Manager's Desk Shell, Shared Rulebook & IA Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver `R135` — the foundational Wave 24 PR that establishes the shared Mobile Design Rulebook (`docs/mobile-design-system.md`), the 4-world mobile navigation shell (`Today · Matchday · Squad · Transfers` + header `Ask` Analyst button + live `Today` admin tiles), shared mobile primitives (`MobileSubTabBar`, `MobileSummaryBar`, `MobileSectionBanner`), the shared IA moves (`Squad → Training`, `KnowledgeBasePanel → Playbook`), unified Staff mobile cards, and synced agent rules/skills/browser gates.

**Architecture:** Extract three small, reusable mobile shell primitives under `src/components/mobile/` and make `mobileSwipeNav.ts` the single source of truth for the 4 primary worlds (`home`, `matchday`, `squad`, `transfers`) and 5 secondary destinations (`analyst`, `staff`, `finances`, `journey`, `diagnostics`). Split `SetPiecesAndTraining.tsx` by responsibility into Set Pieces (Matchday) and Training & Mentoring (Squad), migrate `PLAYBOOK_V2_REFERENCE_RULES` into `KnowledgeBasePanel`, and update all skills and browser gates in lockstep so every check guards the new architecture.

**Tech Stack:** React 19, TypeScript (`"strict": true`, zero `any`), Tailwind CSS v4, Lucide React, Node 22 built-in test runner (`node --import tsx --test`), Vite 8, Workbox PWA, headless Chrome CDP gates.

**Spec:** [docs/superpowers/specs/2026-12-02-mobile-managers-desk-design.md](../specs/2026-12-02-mobile-managers-desk-design.md)  
*(Scope note: Per `ROADMAP.md` "one item per Go", Wave 24 is delivered across `R135–R139` plus queued `R140`. This plan implements `R135` cleanly as an independently shippable, fully tested PR; `R136–R139` and `R140` follow in their own dedicated plans.)*

## Global Constraints

- Zero fake/mock data: `"Awaiting .fm Save"` boots with `--` placeholders and empty tables (except static Knowledge Base / Playbook).
- Zero raw numeric CA/PA or raw hidden attributes anywhere in UI or AI Analyst prompts.
- Strict TypeScript (`no any` in `src/` or `server/`, enforced by `src/utils/typeSafety.test.ts`).
- Shared money/wage/attribute formatters only (`src/utils/clubFinances.ts`, `src/utils/squadViewHelpers.ts`, `src/types/fmSave.ts`).
- Mobile viewports `390×844` and `412×915`: `0px` horizontal overflow, `>= 36px` minimum tap targets (`44×44px` preferred), WCAG 2.5.3 label-content-name match, `MobileSheetFrame` safe-area sticky footer & focus return.
- Coverage floors: `>= 92%` lines, `>= 79%` branches, `>= 89%` functions (`npm run test:coverage`); bundle budget (`npm run budget:check`); Service Worker precache guard (`npm run verify:precache`); Prettier check (`npm run format:check`).
- Never push directly to `main`; deliver on a feature branch with a ready-for-review PR titled/annotated with `Roadmap: R135`.

## Review Focus

1. **Legacy URL & preference coercion:** Stale `?tab=setpieces`, `?tab=tactics&panel=playbook`, or persisted `squadView` values must route cleanly (`Squad → Training`, Knowledge Base Playbook modal, or default `Players`) instead of leaving an empty or unrendered view — pinned in Task 1 & Task 4.
2. **`390px` header overflow & WCAG 2.5.3 label match:** A long club name plus `☰`, `Ask`, `Search`, and a live `Sync 72%` badge in `AppHeader` must never overflow `390px` width or mismatch `aria-label` against visible button text — pinned in Task 3.
3. **Single mobile header on AI Analyst chat:** Opening `Analyst` on mobile must render `MobileSectionBanner` absorbing `AnalystLevelPicker` and the `…` tools tray with zero duplicate header row below it — pinned in Task 3.
4. **Swipe boundaries on secondary screens:** Swiping left/right on `Analyst`, `Finances`, `Staff`, `Journey`, or `Save Diagnostics` must return `null` from `stepMobileSection` so admin/chat screens never jump away accidentally — pinned in Task 1.
5. **Empty-save `Today` live admin tiles & `Squad → Training`:** With zero save loaded (`hasSave = false`), `Today` admin tiles must show honest `--` placeholders and `Squad → Training` must render the clean `EmptyStatePanel` with zero fake figures — pinned in Task 3 & Task 4.

---

### Task 1: 4-World Navigation State, Swipe Map & URL Coercion

**Files:**
- Modify: `src/utils/mobileSwipeNav.ts`
- Modify: `src/utils/navigationUrl.ts`
- Modify: `src/components/squad/squadTableConfig.ts`
- Test: `src/utils/mobileSwipeNav.test.ts`
- Test: `src/utils/navigationUrl.test.ts`
- Test: `src/utils/r135ManagersDeskShell.test.ts` (new)

**Interfaces:**
- Consumes: `ActiveTab` (`src/hooks/useAppNavigation.ts`), `HubPanel` (`src/utils/navigationUrl.ts`).
- Produces:
  - `MOBILE_PRIMARY_SECTION_ORDER = ['home', 'matchday', 'squad', 'transfers'] as const`
  - `MOBILE_SECONDARY_SECTION_ORDER = ['analyst', 'staff', 'finances', 'journey', 'diagnostics'] as const`
  - `MOBILE_SECTION_DESTINATIONS.home.label === 'Today'`
  - `SquadViewMode = 'table' | 'analytics' | 'compare' | 'training' | 'progression'`
  - `TACTICS_PANELS = ['pitch', 'prep', 'setpieces'] as const` (with `?panel=playbook` handled via `isLegacyPlaybookPanelParam(search: string): boolean` so `App.tsx` opens `KnowledgeBasePanel` directly on the Playbook tab).

- [ ] **Step 1: Write failing tests in `src/utils/r135ManagersDeskShell.test.ts` and update `mobileSwipeNav.test.ts` / `navigationUrl.test.ts`**

Assert:
- `MOBILE_PRIMARY_SECTION_ORDER` equals `['home', 'matchday', 'squad', 'transfers']` and `MOBILE_SECTION_DESTINATIONS.home.label === 'Today'`.
- `MOBILE_SECONDARY_SECTION_ORDER` equals `['analyst', 'staff', 'finances', 'journey', 'diagnostics']`.
- `stepMobileSection('home', 'next') === 'matchday'`, `stepMobileSection('transfers', 'next') === null`, and `stepMobileSection(id, 'next' | 'prev') === null` for every secondary ID (`analyst`, `staff`, `finances`, `journey`, `diagnostics`).
- `coerceSquadViewMode('training') === 'training'` and invalid values fall back to `'table'`.
- `parseNavigationParams('?tab=setpieces')` returns `{ tab: 'tactics', panel: 'setpieces' }` and `isLegacyPlaybookPanelParam('?tab=tactics&panel=playbook') === true`.

- [ ] **Step 2: Run targeted tests to confirm failure**

Run: `node --import tsx --test src/utils/r135ManagersDeskShell.test.ts src/utils/mobileSwipeNav.test.ts src/utils/navigationUrl.test.ts`
Expected: FAIL on old 5-item `MOBILE_PRIMARY_SECTION_ORDER` (`'analyst'` in primary) and missing `'training'` / `isLegacyPlaybookPanelParam`.

- [ ] **Step 3: Implement navigation model updates**

- Update `MOBILE_PRIMARY_SECTION_ORDER`, `MOBILE_SECONDARY_SECTION_ORDER`, and `MOBILE_SECTION_DESTINATIONS` (`home.label = 'Today'`) in `src/utils/mobileSwipeNav.ts`.
- Add `'training'` to `SquadViewMode` and `SQUAD_VIEW_MODES` in `src/components/squad/squadTableConfig.ts`.
- Update `TACTICS_PANELS` to `['pitch', 'prep', 'setpieces'] as const` and export `isLegacyPlaybookPanelParam(search: string): boolean` in `src/utils/navigationUrl.ts`.

- [ ] **Step 4: Re-run targeted tests to confirm pass**

Run: `node --import tsx --test src/utils/r135ManagersDeskShell.test.ts src/utils/mobileSwipeNav.test.ts src/utils/navigationUrl.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 1**

```bash
git add src/utils/mobileSwipeNav.ts src/utils/navigationUrl.ts src/components/squad/squadTableConfig.ts src/utils/mobileSwipeNav.test.ts src/utils/navigationUrl.test.ts src/utils/r135ManagersDeskShell.test.ts
git commit -m "feat(mobile): move to 4-world primary nav, Squad training mode & Playbook URL redirect (R135)"
```

---

### Task 2: Shared Mobile Shell Primitives (`MobileSubTabBar`, `MobileSummaryBar`, `MobileSectionBanner`)

**Files:**
- Create: `src/components/mobile/MobileSubTabBar.tsx`
- Create: `src/components/mobile/MobileSummaryBar.tsx`
- Create: `src/components/mobile/MobileSectionBanner.tsx`
- Test: `src/utils/r135ManagersDeskShell.test.ts` (append primitive contract assertions)

**Interfaces:**
- Consumes: `useAutoCenterActiveChip` (`src/hooks/useMobileSwipeNav.ts`), Lucide icons (`ArrowLeft`, `ChevronDown`, `ChevronUp`).
- Produces:
  - `MobileSubTabItem<T extends string> = { id: T; label: string; icon?: React.ReactNode; badge?: string | number }`
  - `MobileSubTabBar<T extends string>({ items, activeId, onChange, ariaLabel, layout?: 'scroll' | 'grid' })` — unified emerald active pill (`bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40`), `min-h-[38px]`, `role="tablist"` / `role="tab"` / `aria-selected`, auto-centring active chip, unified light/dark surface.
  - `MobileSummaryBar({ summaryContent, expanded, onToggle, tone?: 'neutral' | 'emerald' | 'amber' | 'rose', ariaLabel?: string })` — always uses Lucide `ChevronDown`/`ChevronUp` + `"Summary"` / `"Hide"` (never `▼`/`▲`), `min-h-[38px]`, `aria-expanded`.
  - `MobileSectionBanner({ title, backLabel?: string, onBack, rightSlot?: React.ReactNode })` — mobile-only (`md:hidden`) slim 1-row banner with `← Today` back button (`min-h-[38px]`), crisp `h2` section title, and optional right-hand action slot (used by Analyst, Finances, Staff, Journey, Save Diagnostics).

- [ ] **Step 1: Add failing contract tests in `src/utils/r135ManagersDeskShell.test.ts`**

Assert the three primitive files exist, export `MobileSubTabBar`, `MobileSummaryBar`, and `MobileSectionBanner`, enforce `min-h-[38px]`+, use `ChevronDown`/`ChevronUp` (no Unicode `▼`/`▲`), use emerald active styling, and include `role="tablist"` + `aria-expanded`.

- [ ] **Step 2: Run targeted test to confirm failure**

Run: `node --import tsx --test src/utils/r135ManagersDeskShell.test.ts`
Expected: FAIL (`ENOENT` on new files).

- [ ] **Step 3: Implement the three primitives under `src/components/mobile/`**

Build `MobileSubTabBar.tsx`, `MobileSummaryBar.tsx`, and `MobileSectionBanner.tsx` with clean light & dark surface tokens (`bg-white dark:bg-slate-900`, `border-slate-200 dark:border-slate-800`) and zero `any`.

- [ ] **Step 4: Re-run targeted test to confirm pass**

Run: `node --import tsx --test src/utils/r135ManagersDeskShell.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 2**

```bash
git add src/components/mobile/ src/utils/r135ManagersDeskShell.test.ts
git commit -m "feat(mobile): add shared MobileSubTabBar, MobileSummaryBar & MobileSectionBanner primitives (R135)"
```

---

### Task 3: 4-World Top Header (`Ask` Button), Live `Today` Admin Tiles & Single-Header Secondary Pages

**Files:**
- Modify: `src/components/shell/AppHeader.tsx`
- Modify: `src/components/shell/MobileClubHome.tsx`
- Modify: `src/utils/mobileClubHomeSummary.ts`
- Modify: `src/components/shell/AppMainContent.tsx`
- Modify: `src/components/AutoSyncWorkspace.tsx`
- Modify: `src/components/MobileMoreSheet.tsx`
- Test: `src/utils/mobileClubHomeSummary.test.ts`
- Test: `src/utils/r135ManagersDeskShell.test.ts`

**Interfaces:**
- Consumes: `MobileSectionBanner` (Task 2), `MOBILE_PRIMARY_SECTION_ORDER` (Task 1), `buildClubFinancesPanel` (`src/utils/clubFinances.ts`), `countMissingNonBoardStaffRoles` (`src/utils/staffStandardRoles.ts`).
- Produces:
  - `AppHeader` mobile top row: `[☰]` | `[Club Name]` | `[Ask]` (emerald button opening `('sync', 'analyst')`, `aria-label="Ask AI Analyst"` containing visible text `"Ask"`, highlighted when Analyst is active) + `[Search]` + `[Sync]` (compact icon button showing live `%` badge when `backgroundSync` is running; desktop retains full `Sync .fm` label).
  - `AppHeader` mobile primary nav strip: `grid grid-cols-4` rendering `Today · Matchday · Squad · Transfers`.
  - `buildTodayAdminTiles(input)` in `src/utils/mobileClubHomeSummary.ts`: returns 4 live tile models (`finances`, `staff`, `journey`, `diagnostics`) with real decoded headlines (or `--` when `!hasSave`, zero fake data).
  - `AutoSyncWorkspace` mobile header consolidation: replaces its separate mobile Analyst header row (`mobileHubView === 'chat'`) and secondary header bars (`Club Finances`, `Season Journey`, `Save Diagnostics`) with `MobileSectionBanner` (`← Today · AI Analyst` absorbing `AnalystLevelPicker` + `…` tools tray into `rightSlot` so there is strictly ONE mobile header row on chat).

- [ ] **Step 1: Write failing tests in `src/utils/mobileClubHomeSummary.test.ts` and `src/utils/r135ManagersDeskShell.test.ts`**

Assert:
- `buildTodayAdminTiles` returns 4 tiles (`finances`, `staff`, `journey`, `diagnostics`) with `--` values when `hasSave` is false, and real cash/runway, staff count/alerts, competitive W-D-L/PPG, and decoded save status when populated.
- `AppHeader.tsx` uses `grid-cols-4` for mobile sections, renders the `Ask` button with accessible label containing `Ask` (WCAG 2.5.3), and keeps live `backgroundSync.progressPct` visible.
- `AutoSyncWorkspace.tsx` renders `MobileSectionBanner` for Analyst (with `AnalystLevelPicker` inside its `rightSlot`), Finances, Journey, and Save Diagnostics with zero stacked double mobile headers.
- `AppMainContent.tsx` renders `MobileSectionBanner` (`← Today · Backroom Staff`) above `StaffDirectory` on mobile.

- [ ] **Step 2: Run targeted tests to confirm failure**

Run: `node --import tsx --test src/utils/mobileClubHomeSummary.test.ts src/utils/r135ManagersDeskShell.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement header, Today live admin tiles & single-header secondary banners**

- Update `AppHeader.tsx` (4-world strip + `Ask` pill + compact mobile `Sync` icon with `%` badge).
- Add `buildTodayAdminTiles` in `src/utils/mobileClubHomeSummary.ts` and render the 2×2 live admin tile grid at the bottom of `MobileClubHome.tsx` (`aria-label="Club sections"`).
- Wire `MobileSectionBanner` into `AutoSyncWorkspace.tsx` (absorbing `AnalystLevelPicker` + tools tray on mobile chat) and `AppMainContent.tsx` (for `Staff`), passing `onOpenHome` down cleanly.
- Update `MobileMoreSheet.tsx` labels so `Home` reads `Today` cleanly across the 3×3 quick-jump grid.

- [ ] **Step 4: Re-run targeted tests to confirm pass**

Run: `node --import tsx --test src/utils/mobileClubHomeSummary.test.ts src/utils/r135ManagersDeskShell.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 3**

```bash
git add src/components/shell/AppHeader.tsx src/components/shell/MobileClubHome.tsx src/utils/mobileClubHomeSummary.ts src/utils/mobileClubHomeSummary.test.ts src/components/shell/AppMainContent.tsx src/components/AutoSyncWorkspace.tsx src/components/MobileMoreSheet.tsx src/utils/r135ManagersDeskShell.test.ts
git commit -m "feat(mobile): 4-world header with Ask button, live Today admin tiles & single-row section banners (R135)"
```

---

### Task 4: Shared IA Moves (`Squad → Training`, `KnowledgeBase → Playbook`) & Unified Sub-Tabs / Summaries / Staff Cards

**Files:**
- Create: `src/components/squad/SquadTrainingView.tsx` (extracted Training Schedule + `MentoringOptimizerCard` from `SetPiecesAndTraining.tsx`)
- Modify: `src/components/SetPiecesAndTraining.tsx` (focused on Set Pieces & Corners, keeping backwards-compatible props or exporting `SetPiecesPanel`)
- Modify: `src/components/SquadAnalyticsTable.tsx` (5 flat sub-tabs via `MobileSubTabBar`: `Players · Analytics · Compare · Training · Progress`, lazy-loading `SquadTrainingView`)
- Modify: `src/components/TacticalWarRoom.tsx` (remove `Playbook` sub-tab + eliminate mobile stacked sub-tab bar; keep `Matchday Prep` + `Set Pieces & Corners` in one clean view under `Prep & Set Pieces` with `FM27 Why / Playbook` button)
- Modify: `src/components/KnowledgeBasePanel.tsx` (add 3rd `Playbook` tab rendering `PLAYBOOK_V2_REFERENCE_RULES` — zero content lost, ready for `R140` custom Playbook manager)
- Modify: `src/components/MatchLogArchive.tsx` (use `MobileSummaryBar` positioned cleanly with Lucide chevron; inline segmented `Matches | Trends & xG` toggle)
- Modify: `src/components/recruitment/RecruitmentHeader.tsx` (use `MobileSubTabBar` + `MobileSummaryBar` with unified light/dark tokens)
- Modify: `src/components/StaffDirectory.tsx` (use `MobileSubTabBar` with emerald active styling + `MobileSummaryBar` + convert mobile divided list into individual `rounded-xl` light/dark cards)
- Modify: `src/App.tsx` & `src/components/shell/AppMainContent.tsx` & `src/hooks/useOverlayState.ts` (wire `initialTab?: 'mechanics' | 'roles' | 'playbook'` for Knowledge Base + legacy `?panel=playbook` redirect + pass `mentoringGroups` & `upcomingFixtures` into `SquadAnalyticsTable`)
- Test: `src/utils/r135ManagersDeskShell.test.ts`

**Interfaces:**
- Consumes: `MobileSubTabBar`, `MobileSummaryBar` (Task 2), `PLAYBOOK_V2_REFERENCE_RULES` (`src/data/matchAndTacticsData.ts`), `MentoringOptimizerCard` (`src/components/MentoringOptimizerCard.tsx`), `EmptyStatePanel` (`src/components/EmptyStatePanel.tsx`).
- Produces:
  - `SquadTrainingView({ players, allPlayers, mentoringGroups, saveDate, upcomingFixtures, clubName, onRequestImport, onAskAnalyst, onOpenKnowledgeBase })` — lazy-loaded inside `SquadAnalyticsTable` when `viewMode === 'training'`, showing `EmptyStatePanel` cleanly when `players.length === 0`.
  - `KnowledgeBasePanel` `DrawerTab = 'mechanics' | 'roles' | 'playbook'` with optional `initialTab?: DrawerTab` prop.

- [ ] **Step 1: Write failing tests in `src/utils/r135ManagersDeskShell.test.ts`**

Assert:
- `SquadAnalyticsTable.tsx` uses `MobileSubTabBar` with 5 flat tabs (`Players`, `Analytics`, `Compare`, `Training`, `Progress`) and lazy-loads `SquadTrainingView`.
- `TacticalWarRoom.tsx` no longer renders a mobile second sub-tab bar (`aria-label="Prep and Set Pieces views"` removed) and no longer hardcodes `PLAYBOOK_V2_REFERENCE_RULES` inline.
- `KnowledgeBasePanel.tsx` renders the `Playbook` tab with `PLAYBOOK_V2_REFERENCE_RULES`.
- `StaffDirectory.tsx`, `MatchLogArchive.tsx`, and `RecruitmentHeader.tsx` use `MobileSummaryBar` (zero Unicode `▼`/`▲` summary arrows), `StaffDirectory.tsx` uses emerald `MobileSubTabBar` (no `bg-sky-500/20` tab mismatch) and individual `rounded-xl` mobile cards (no `divide-y` flat list).

- [ ] **Step 2: Run targeted test to confirm failure**

Run: `node --import tsx --test src/utils/r135ManagersDeskShell.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the IA moves and shared sub-tab/summary/card unification**

- Extract `SquadTrainingView.tsx` and keep `SetPiecesAndTraining.tsx` focused cleanly on Set Pieces & Corners (keeping bundle splitting clean via `lazy()`).
- Wire `Squad → Training` in `SquadAnalyticsTable.tsx` and `AppMainContent.tsx`.
- Remove the mobile double sub-tab bar in `TacticalWarRoom.tsx`, add a 1-tap `Open Playbook` link, and move `PLAYBOOK_V2_REFERENCE_RULES` into `KnowledgeBasePanel.tsx`'s new `Playbook` tab.
- Switch `SquadAnalyticsTable`, `AppMainContent` (Matchday), `RecruitmentHeader`, and `StaffDirectory` to `MobileSubTabBar`, and switch `MatchLogArchive`, `RecruitmentHeader`, and `StaffDirectory` to `MobileSummaryBar` + unified light/dark `rounded-xl` cards.

- [ ] **Step 4: Re-run unit tests**

Run: `node --import tsx --test src/utils/r135ManagersDeskShell.test.ts src/utils/r128CalmMobileShell.test.ts src/utils/wave8MobileShell.test.ts`
Expected: New tests PASS; note any superseded assertions in `r128CalmMobileShell.test.ts` / `wave8MobileShell.test.ts` to update cleanly in Task 5.

- [ ] **Step 5: Commit Task 4**

```bash
git add src/components/squad/SquadTrainingView.tsx src/components/SetPiecesAndTraining.tsx src/components/SquadAnalyticsTable.tsx src/components/TacticalWarRoom.tsx src/components/KnowledgeBasePanel.tsx src/components/MatchLogArchive.tsx src/components/recruitment/RecruitmentHeader.tsx src/components/StaffDirectory.tsx src/components/shell/AppMainContent.tsx src/hooks/useOverlayState.ts src/App.tsx src/utils/r135ManagersDeskShell.test.ts
git commit -m "feat(ui): move Training to Squad, Playbook to Knowledge Base & unify sub-tabs, summaries and Staff cards (R135)"
```

---

### Task 5: Update Rules, Skills, Docs, `ROADMAP.md` & Automated Gates

**Files:**
- Create: `docs/mobile-design-system.md`
- Modify: `AGENTS.md`
- Modify: `ROADMAP.md` (add Wave 24 `R135–R140`, mark `R135` Done upon verification)
- Modify: `.agents/skills/fm27-ui-ux-review/SKILL.md`
- Modify: `.agents/skills/fm27-mobile-ux-audit/SKILL.md`
- Modify: `.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs`
- Modify: `.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs`
- Modify: `scripts/ui-audit.mjs`
- Modify: `scripts/sanity-check.mjs`
- Modify: `scripts/a11y-audit.mjs`
- Modify: `scripts/keyboard-audit.mjs`
- Modify: `src/utils/r128CalmMobileShell.test.ts` & `src/utils/wave8MobileShell.test.ts` (update superseded R128 5-tab assertions to R135 4-world + header `Ask` contract)

**Interfaces:**
- Consumes: Final mobile DOM structure, `aria-label`s, and tab names from Tasks 1–4.
- Produces: Canonical `docs/mobile-design-system.md`, updated `AGENTS.md` and skill files, and green browser audit scripts asserting `0px` overflow, `>= 36px` tap targets, single sub-tab row, and `MobileSectionBanner` on secondary pages.

- [ ] **Step 1: Write `docs/mobile-design-system.md` and update `AGENTS.md`, `ROADMAP.md`, `fm27-ui-ux-review/SKILL.md`, and `fm27-mobile-ux-audit/SKILL.md`**

Document the Manager's Desk rulebook cleanly:
- 4-world primary strip (`Today · Matchday · Squad · Transfers`) + header `Ask` button + live `Today` admin tiles (`Finances`, `Staff`, `Journey`, `Save Diagnostics`) + `MobileSectionBanner` on secondary screens.
- Single `MobileSubTabBar` rule (emerald active pills, max 1 row, zero stacked bars).
- Single `MobileSummaryBar` rule (below sub-tabs, Lucide chevrons, auto-collapse on sub-tab switch).
- Unified light/dark `rounded-xl` card surfaces across all sections.
- Preview rules for upcoming `R136–R139` (3-symbol cap on `MobilePlayerCard`, sticky `VS` Compare header, Pitch Lenses, 3-view Transfers) and queued `R140` (Personal Custom Playbook).

- [ ] **Step 2: Update browser audit scripts and superseded unit assertions**

Update tab/selector walks in `scripts/ui-audit.mjs`, `.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs`, `.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs`, `scripts/sanity-check.mjs`, `scripts/a11y-audit.mjs`, and `scripts/keyboard-audit.mjs` so they navigate the new 4-world bar + header `Ask` button + `Today` admin tiles cleanly, and add an automated check in `mobile-ux-audit.mjs` that no screen stacks two `[role="tablist"]` bars vertically on mobile.

- [ ] **Step 3: Run the full mandatory verification sequence (one browser gate at a time)**

Run in order:
1. `python3 -m py_compile public/*.py`
2. `python3 -m unittest discover -s tests/python -v`
3. `npm run lint`
4. `npm run format:check`
5. `npm test` *(confirm only the known local container `fm_layout_patcher` fmsave-absent assertion differs)*
6. `npm run test:coverage` *(must meet >= 92% lines, >= 79% branches, >= 89% functions)*
7. `npm run build`
8. `npm run budget:check`
9. `npm run verify:precache`

Then serve `dist/` on port `12000` (`NODE_ENV=production PORT=12000 npm start`) and run sequentially (one at a time, with newest `.fm` in `.agents_tmp/uploads/`):
10. `npm run ui:audit`
11. `npm run mobile:gate -- --save=.agents_tmp/uploads/auto_save.fm`
12. `npm run bug:hunt -- --save=.agents_tmp/uploads/auto_save.fm`
13. `npm run sanity:check -- --save=.agents_tmp/uploads/auto_save.fm`
14. `npm run a11y:audit -- --save=.agents_tmp/uploads/auto_save.fm`

Expected: All gates PASS (`0px` horizontal overflow, `0` tap targets `< 36px`, `0` uncaught errors, `0` a11y violations, bundle budgets green).

- [ ] **Step 4: Commit Task 5 and open ready-for-review PR (`Roadmap: R135`)**

```bash
git add docs/mobile-design-system.md AGENTS.md ROADMAP.md .agents/skills/ scripts/ src/utils/r128CalmMobileShell.test.ts src/utils/wave8MobileShell.test.ts
git commit -m "docs(mobile): add mobile design system, sync agent rules/skills & browser gates (R135)"
```
Open a ready-for-review PR against `main` including `Roadmap: R135`, `Skills applied:`, `MCP checked:`, and before/after `mobile:audit` numbers, wait for CI, then merge automatically once green.
