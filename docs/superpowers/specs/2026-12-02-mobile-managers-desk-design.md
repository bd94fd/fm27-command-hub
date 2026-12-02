# Mobile Experience Redesign — "Manager's Desk" Design Specification

**Date:** 2 December 2026  
**Scope:** Mobile UI/UX architecture (`390×844`, `412×915`), shared Information Architecture across mobile and desktop, universal card & navigation system, Transfers, Compare, Tactic Pitch, Player Charts, and matching updates to agent rules, skills, and browser audit gates.  
**Status:** Approved by user (2 December 2026) — ready for implementation planning (`R135–R139`), with `R140` (Personal Custom Playbook & Templates) queued immediately after.  
**Target Roadmap Wave:** Wave 24 (`R135–R139` approved; `R140` Personal Custom Playbook & Templates queued for dedicated design & build).

---

## 1. Intent & Why

Over Waves 1–23, FM27 Command Hub gained deep `.fm` save coverage, mobile scroll reductions, and rich football analytics. Because those features landed wave by wave across different screens, the mobile experience now feels **inconsistent and unclear**:

1. **Inconsistent chrome and navigation:** Matchday stacks two rows of sub-tabs (`Matchday → Prep & Set Pieces → Set Pieces & Mentoring`), Squad uses a solid emerald pill bar, Transfers uses outlined emerald buttons, and Staff switches to sky-blue buttons. Opening `Staff`, `Finances`, `Journey`, or `Save Diagnostics` from the `☰` menu leaves the top bar unhighlighted with no mobile section title showing where you are.
2. **Mismatched summaries and surfaces:** Matches places its collapsible `Summary ▼` bar above sub-tabs, Transfers and Staff place theirs below (using different icons — Lucide chevron vs Unicode `▼`), and Transfers/Staff hardcode dark-only surfaces while Squad/Matches/Home support light and dark tokens.
3. **Different cards for the same entities:** A player card looks and reads differently in Squad vs Transfers (stars and verdict pills move positions), and Staff uses a flat divided list instead of cards.
4. **Overwhelming Transfers:** Five sub-tabs (`Squad Advice`, `Loans`, `Expiring`, `Needs`, `Shortlist`) plus a summary drawer plus seven verdict filters make it easy to lose track of what actually needs a decision.
5. **Clunky Head-to-Head Compare:** On mobile, `Squad → Compare` stacks two full-width `<select>` pickers with sub-lines and then immediately repeats the same player details in two more snapshot boxes underneath before showing the actual comparison.
6. **Thin mobile Tactic Pitch:** The pitch graphic looks appealing, but on phones each tile only displays `POS %` and surname (hiding role names, sharpness/availability, rest-defence roles, and form).
7. **Generic Player Charts:** `Player Detail → Engine & Charts` looks polished, but shows the same four stacked chart blocks for every player without explaining what the numbers mean for *that specific player's* position and role.

### Guiding Principle: "Glance → Tap → Deep Dive"

Every mobile screen must follow one rule: **high signal on glance, full detail one tap away, never crammed onto the surface and never hidden three menus deep.** Icons and short tags do the glanceable work; clean drawers, lenses, and bottom sheets reveal deeper tables and charts on demand.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Establish **one shared mobile design rulebook** (`docs/mobile-design-system.md`) enforced across every section, sub-tab bar, summary strip, page header, and card.
- Reorganise mobile around **4 calm top-level worlds** (`Today`, `Matchday`, `Squad`, `Transfers`) with a prominent **1-tap `Ask` (Analyst) button** in the top header bar and **live visual club-admin tiles** on `Today` (`Finances`, `Staff`, `Journey`, `Save Diagnostics`), plus a clear `← Today · <Section>` header whenever a secondary screen or Analyst is open.
- Share the cleaner **Information Architecture across both mobile and desktop** — 3-view Transfers (`Decisions · Shortlist · Squad Audit`), `Training & Mentoring` inside `Squad`, and `Playbook v2.0` inside `KnowledgeBasePanel` — so both devices agree on where information lives while desktop keeps its wide tables and full top nav.
- Make an **upgraded, symbol-tagged Player Card** the single card language across Squad, Transfers, Shortlist, and Pitch drill-downs, replacing the mobile `+ Compare` button and floating `Compare Tray` with a clean **1-tap `VS` button** that opens a unified Head-to-Head sheet from anywhere.
- Frame **Player Detail → Engine & Charts** around *that player's actual role and position* with a plain-English Role Verdict first and deeper visuals tucked behind a 1-tap drawer.
- Redesign **Head-to-Head Compare** around a single sticky `VS` header (zero duplicated player summary cards) and clean tug-of-war bars.
- Upgrade the **Tactic Pitch** with a **Tactic Pulse Strip** (`IP | OOP` shape toggle + collapsible `Setup` drawer so the pitch sits above the fold), a **4-Lens Switcher** (`Roles`, `Status`, `Rest Def`, `Form`) right on the pitch tiles, and **1-tap position depth/cover drill-down**.
- **Update agent rules, skills, unit invariants, and browser audit scripts** (`AGENTS.md`, `fm27-ui-ux-review`, `fm27-mobile-ux-audit`, `fm27-bug-hunt`, `ui:audit`, `sanity:check`, `a11y:audit`, `keyboard:audit`) in lockstep so future work protects the new design instead of reverting or breaking it.

### Non-Goals
- Redesigning desktop (`md+`) visual chrome, desktop multi-column tables, or desktop's top section bar (desktop only adopts the cleaner shared sub-section IA for Transfers, Training & Mentoring, and Playbook, plus shared Compare/Chart upgrades).
- Adding new Python `.fm` save decoder fields (100% of this redesign uses already-decoded `.fm` save data).
- Deleting existing football data, user plans (`fm27_contract_plan_v1`, `fm27_command_hub_transfer_plan_v1`), or AI Analyst capabilities.
- Changing Gemini models or backend AI endpoints.

### Anti-Goals (Failure Conditions)
- Turning Player Cards into badge soup (strict cap: max **3** compact status/signal symbols in the card's icon rail).
- Hiding metrics behind cryptic symbols with no plain-English label or explainer on tap.
- Stacking double sub-tab bars or double mobile headers on any screen (including Analyst chat).
- Breaking Zero Fake Data (`"Awaiting .fm Save"` with `--` placeholders), Zero Raw CA/PA, Data Parity with the AI Analyst, offline PWA decoding, WCAG 2.2 AA accessibility, or bundle performance budgets (`npm run budget:check`).
- Leaving `AGENTS.md`, skills, or browser gates pointing at the old mobile layout.

---

## 3. Constraints

- **Data integrity:** Zero fake/mock data; zero raw numeric CA/PA or hidden attributes; all money/wage/attribute formatting must reuse existing shared formatters (`src/utils/clubFinances.ts`, `src/utils/squadViewHelpers.ts`, `src/types/fmSave.ts`).
- **Data parity:** Any new pure verdict/summary helper (e.g., Role Chart Verdict, Transfers Decisions grouping) must stay consistent with `docs/data-parity-contract-map.md` and never contradict the AI Analyst.
- **Mobile ergonomics:** Tested on `390×844` and `412×915`; `0px` horizontal overflow; minimum `36px` tap targets (`44×44px` preferred for primary controls); `MobileSheetFrame` sticky one-thumb footer with safe-area padding and focus return; WCAG 2.5.3 label-content-name match.
- **URL & persistence safety:** Existing URL query aliases (`?tab=setpieces`, `?panel=playbook`) and old stored view preferences (`recruitmentView`, `squadView`) must coerce cleanly to their new destinations (`Squad → Training`, `KnowledgeBasePanel` Playbook section, `Transfers → Decisions`).
- **Engineering gates:** Strict TypeScript (no `any`), coverage floors (`>= 92%` lines, `>= 79%` branches, `>= 89%` functions), bundle budget (`npm run budget:check`), Service Worker precache check (`npm run verify:precache`), and one-item-per-PR delivery under `ROADMAP.md`.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Outcome |
| :--- | :--- | :--- | :--- |
| **Option 1: "Manager's Desk" (4 Worlds + Pitch Lenses + Action-First Transfers + Borrowed `VS` & Pitch Drill-Down)** | Reorganise mobile around 4 everyday worlds (`Today`, `Matchday`, `Squad`, `Transfers`) + 1-tap header `Ask` Analyst + live visual admin tiles on `Today`; add 4-Lens Tactic Pitch with position drill-down, universal symbol-tagged Player Cards with 1-tap `VS`, clean VS Compare, role-tailored Player Charts, and 3-view Action-First Transfers shared with desktop. | Rethinks Transfers and mobile navigation structure across a 5-item wave; requires updating browser gates and agent skills in lockstep. | **Selected by user** — best blend of fresh mobile-native UX, calm progressive disclosure, and fast list scanning when needed. |
| **Option 2: "Visual Football OS" (Pitch-as-Hub + Anywhere Sheets + Floating Analyst)** | Make the pitch the primary navigation canvas for XI, depth, contracts, and needs; remove separate Compare tab in favour of sheets; floating context-aware Analyst button. | Bold native sports-app feel, but slows down bulk admin tasks (scanning 25 contracts, sorting 47 attributes, reviewing match history) and carries higher engineering risk. | Not selected as whole architecture; **borrowed its two best ideas** (1-tap `VS` on any Player Card + position drill-down from the Pitch) into Option 1. |
| **Option 3: "One Strict Rulebook" (Keep Current 5 Tabs, Unify Inside)** | Keep existing 5 top tabs and `☰` menu untouched; fix visual inconsistencies, trim Transfers to 3 tabs, tidy Compare, add pitch labels and chart headlines. | Fastest and lowest risk, but stays locked inside the desktop-inherited tab structure without fresher ways to explore the save. | Not selected — user wanted creative, mobile-native presentation not bound by current tabs. |

---

## 5. Detailed Design Specification

### 5.1 Shared Mobile Design Rulebook & 4-World Navigation Shell

Create `docs/mobile-design-system.md` as the canonical UI contract and introduce four small shared primitives under `src/components/mobile/`:

1. **`MobileTopShell` (in `AppHeader.tsx` + `mobileSwipeNav.ts`):**
   - **Header row (mobile `< md`, calibrated for `390px` width):**
     - Left: `[☰ Menu]` (`40×40px`) + truncated `[Club Name]` (tapping returns to `Today`).
     - Right: prominent emerald **`[Ask]`** pill button (AI Analyst, `min-h-[38px]`, active-highlighted when Analyst is open — always 1 tap from *every* screen) + `[Search 🔍]` (`38×38px`) + `[Sync]` icon button (`38×38px`; displays live `%` badge when a background decode is running, alongside `BackgroundSyncPill`).
   - **Primary 4-world strip directly underneath (`grid-cols-4`, non-scrolling):** `Today` · `Matchday` · `Squad` · `Transfers`.
     - *Confirmed by user:* `MOBILE_PRIMARY_SECTION_ORDER = ['home', 'matchday', 'squad', 'transfers']`. Horizontal swipe glides cleanly across these 4 worlds (stepping through inner sub-tabs first, stopping at `Today` and `Transfers`).
   - **Secondary Screens (`Analyst`, `Finances`, `Staff`, `Journey`, `Save Diagnostics`):**
     - `Finances`, `Staff`, `Journey`, and `Save Diagnostics` are surfaced as **live visual cards** on `Today` showing real headline figures (cash balance + runway, missing staff roles + expiring count, competitive W-D-L/PPG, and decoded build status) AND remain 1 tap away inside the `☰` menu.
     - Opening any secondary screen renders **`MobileSectionBanner`** (one slim top bar with `← Today` back button + section title + optional right-hand action slot).
     - *Designer call (zero double headers on Analyst chat):* When `Analyst` is open on mobile, `MobileSectionBanner` absorbs the compact `AnalystLevelPicker` pill and `…` tools tray (`Sync Status`, `Copy Chat`, `Clear Chat`) into its right-hand slot, replacing `AutoSyncWorkspace`'s separate mobile header row so the chat screen has exactly **one** compact header row above the conversation.

2. **`MobileSubTabBar` (one style, max one row per screen):**
   - Single-row horizontal scrollable pill strip (`min-h-[38px]`, auto-centred active pill via `useAutoCenterActiveChip`, edge fade when overflowing).
   - **Unified emerald active styling** across *all* sections (Matchday, Squad, Transfers, Staff) — retiring Staff's sky-blue mismatch and Squad's different grey segmented container.
   - **Hard rule: never stack two sub-tab bars on mobile.**
     - **Matchday** has 3 flat sub-tabs: `Pitch`, `Matches`, `Prep & Set Pieces`.
       - Inside `Matches`, switching between Match Log and Trends & xG uses an inline segmented toggle inside the list header (not a second sub-tab bar).
       - Inside `Prep & Set Pieces`, `Matchday Prep` (with its exclusive `Touchline View` toggle) and `Set Pieces & Corners` sit cleanly inside one view without a nested tab bar.
       - *Designer call:* Migrate `PLAYBOOK_V2_REFERENCE_RULES` into a dedicated **Playbook v2.0** tab/section inside `KnowledgeBasePanel` (linked from `FM27 Why` and the `☰` menu) so removing the old `Playbook` sub-tab loses zero content on mobile or desktop.
     - **Squad** *(shared IA across mobile & desktop, confirmed by user)* has **5 flat scrollable sub-tabs** *(designer call — avoids nested toggles)*: `Players`, `Analytics`, `Compare`, `Training`, `Progress`.
       - Split `SetPiecesAndTraining.tsx` cleanly so **Set Pieces & Corners** remains in Matchday (`Prep & Set Pieces`) while **Training & Mentoring** (training schedule + `MentoringOptimizerCard`) lives in `Squad → Training`.
     - **Transfers** *(shared IA across mobile & desktop, confirmed by user)* has **3 flat sub-tabs**: `Decisions`, `Shortlist`, `Squad Audit`.
     - **Staff** has **3 flat sub-tabs**: `Directory`, `Matrix`, `Org Chart`.

3. **`MobileSummaryBar` (one placement, one interaction):**
   - Always sits directly *below* `MobileSubTabBar` on screens that have a collapsible KPI/overview drawer (Matchday Matches, Transfers, Staff).
   - Uses Lucide `ChevronDown` / `ChevronUp` + consistent `"Summary"` / `"Hide"` label (retiring `▼`/`▲` text arrows), auto-collapses when switching sub-tabs.

4. **Unified Card Surfaces:**
   - Standardise all mobile cards on `rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900` (fixing dark-only hardcoding on Transfers and Staff).
   - Convert `StaffDirectory` mobile rows from a flat divided container into individual `rounded-xl` cards matching the Player Card spacing and visual hierarchy.

---

### 5.2 Universal Symbol-Tagged Player Card & 1-Tap `VS`

Create a reusable `MobilePlayerCard` component (`src/components/mobile/MobilePlayerCard.tsx`) used by `SquadCardsList`, Transfers (`Decisions` + `Squad Audit`), `ShortlistView` (target variant), and Pitch position drill-down sheets.

**Strict 3-Line Anatomy:**
- **Line 1 (Identity & Rating):** Optional `#shirt` + **Player Name** (truncated cleanly) + `POS` mono badge + `Age` on the left; **Ability★/Potential★** strictly right-aligned on every surface.
- **Line 2 (Context & Compact Icon Rail):**
  - Left: **1 single context verdict badge** (e.g., `First Choice` / `Backup` / `Prospect` on Squad; `Sell` / `Renew` / `Loan Out` on Transfers; `XI Upgrade` on Shortlist) + compact `IP / OOP role` text.
  - Right: **Compact Signal Rail (strict cap: max 3 symbols/tags, ordered by urgency):**
    1. Availability: `🏥` injured / `🟥` suspended (red)
    2. Contract urgency: `⏳ ≤6m` (red) or `⏳ ≤12m` (amber) — omitted for `onTrial` players (who show a clean `Trial` tag instead)
    3. Sharpness / Fatigue: `⚡` warning icon if low sharpness or `Manage Load`
    4. Form momentum: `▲` hot form (`>= 7.20`) or `▼` cold form (`<= 6.55`) when `>= 3` apps
    5. Leadership / Status: `★` mentor/leader or `Loan` / `U21` tag when space remains
  - Every symbol carries an accessible `aria-label` / `title` (and readable legend inside the Knowledge Base "How Ratings & Scores Work" card) and never displays raw CA/PA.
- **Line 3 (Numbers & Quick Action):**
  - Left: Compact metric strip — shared `formatWeeklyWage` (`--` when missing/0), season apps/G/A or rating, plus active sort-metric badge when sorted by a non-default metric.
  - Right: Compact **`VS`** button (`min-h-[36px] min-w-[36px]`, `aria-label="Compare <Name>"`, stopping card-click propagation).
- **Retiring Mobile Compare Tray *(confirmed by user)*:**
  - Remove `CompareTrayToggle` (`+ Compare` / `+ Tray`) from mobile cards and `PlayerModalMobileStrip`, and hide the floating `SelectionCompareDock` on mobile (`< md`). Multi-player (up to 3) comparison remains available inside `Squad → Compare`.
  - Lift the unified **`QuickCompareSheet`** (backed by `MobileSheetFrame` + `HeadToHeadPanel`) into `AppOverlays.tsx` so any screen (Squad, Transfers, Shortlist, Pitch drill-down) can invoke it in 1 tap.

---

### 5.3 Role-Personalised Player Charts (`Player Detail → Engine & Charts`)

Upgrade `src/components/player-detail/EngineTab.tsx` backed by a new pure selector `src/utils/playerRoleChartProfile.ts`:

1. **Role Profile Verdict Banner (top of tab):**
   - Framed explicitly around *this player's* position group (`GK`, `CB`, `FB/WB`, `DM/CM`, `Winger/AM`, `ST`) and active `IP Role / OOP Role`.
   - Generates a plain-English 2-line verdict grounded in real decoded stats & attributes (zero raw CA/PA):
     - **Standout strengths** for this role (top 2 metrics where player ranks high vs position/squad peers, e.g., *"Top 15% for xA/90 and Key Passes — fits Inside Forward IP"*).
     - **Watch-out / gap** for this role (e.g., *"Pressures won (28%) lags peers for Pressing Forward OOP"*).
   - Honest fallback when `< 90` competitive minutes are played: pivots transparently to **Role Attribute Fit** strengths/gaps instead of showing empty output percentiles.
2. **Compact Physical Strip:**
   - Replace the 4 tall stacked physical cards with one compact 2×2 / 4-column summary strip (`Physical /100`, `Sprint km/h`, `Aerial +m`, `Durability`) with tap-to-expand explanations.
3. **Role-Focused Primary Visual:**
   - Default `OutputPercentilePizzaChart` to the player's **position-group cohort** (when sufficient peers exist, otherwise Squad with clear label) and visually highlight the 3–4 slices that matter most for their active role (`Role Key`).
4. **Progressive Disclosure (`More visuals & teammate radar`):**
   - Tuck `RolePercentilePizzaChart`, `6-Axis Comparison Radar`, and `PlayerProgressionSparkline` inside a clean 1-tap expandable section (collapsed by default on mobile `< sm`, expanded on desktop `sm+`).

---

### 5.4 Clean Head-to-Head Compare (`Squad → Compare` + Unified `VS` Sheet)

Redesign `HeadToHeadPanel.tsx` and `SquadCompareView.tsx` so both `Squad → Compare` and `QuickCompareSheet` share one uncluttered layout:

1. **Single Sticky `VS` Header (zero duplicate player boxes):**
   - Remove the two stacked `<select>` dropdowns *and* remove the duplicate 2-player snapshot cards inside `HeadToHeadPanel`.
   - Replace both with one compact **2-column sticky `VS` Header**:
     - Left chip (emerald border): **Player A Name ▾** + 1 sub-line (`ST · 23y · 3.5★ · £850/wk`).
     - Centre: compact `VS` badge (plus subtle `+3rd` button on `Squad → Compare` only).
     - Right chip (sky border): **Player B Name ▾** + 1 sub-line (`ST · 25y · 3.0★ · £620/wk`).
   - Tapping either player chip opens a clean, searchable **Player Picker** (showing *"Same position"* teammates first, then full squad/shortlist).
2. **Scannable Verdict & Edge Chips:**
   - Replace the text bullet wall in `Who Has the Edge` with a single plain-English **Verdict Line** plus a wrap of compact **Edge Chips** (`Role Fit: De Vries +8%`, `Output: Peeters`, `Wage Value: Peeters`), colour-coded emerald (Player A) / sky (Player B) / neutral.
3. **Cleaner View Switcher & Metric Bars:**
   - Streamline the 5 tabs (`Head-to-Head`, `Radar`, `Pizza %`, `Bars`, `Attributes`) into **3 clear tabs**:
     - `Head-to-Head` (tug-of-war bars for `Role Fit & Contract` + `Real Season Per-90 Output`, minimum `11px`–`12px` readable labels, no `text-3xs` role text, plus 1-tap `Ask Analyst` CTA).
     - `Charts` (unified `Radar` / `Pizza %` / `Bars` toggle inside the chart card).
     - `Attributes` (GK-aware attribute table highlighting meaningful `>= 2` differences).
4. **Shortlist `VS Starter` Integration *(designer call)*:**
   - `QuickCompareSheet` supersedes `CompareTargetModal` by supporting a **Shortlist Target mode** when opened via `VS Starter`: displays the budget/wage-cap gate pill, asking fee & wage delta, and footer actions (`+ Track Target` and `Open Target Card`) alongside the full Head-to-Head comparison so zero recruitment workflow features are lost.

---

### 5.5 Interactive Tactic Pitch with 4 Lenses & Position Drill-Down

Upgrade `InteractivePitchBuilder.tsx` and `PitchInspectStrip.tsx` so the pitch visual sits immediately above the fold on `390×844` and communicates rich football context:

1. **Compact Tactic Pulse Strip (directly above the pitch):**
   - 1-line summary bar showing active **Formation** (e.g. `4-3-3 DM Wide`), a compact **`[IP | OOP]`** phase toggle *(designer call — preserves full IP vs OOP coordinate shape-shifting on mobile!)*, **Rest-Defence balance pill** (`3-2 Base`), tappable **Alerts pill** (when Playbook guardrails fire), and a 1-tap **`Setup ▾`** button.
   - *Designer call (above-the-fold Pitch):* On mobile (`< md`), tuck the stacked tactic setup controls (`LastMatchTacticBlueprintCard` details, `Last Match XI / Best XI / B-Team` mode, Formation picker, `Sharp Only`, `Analyst Sandbox Only`) inside the collapsible **`Setup ▾`** drawer (default collapsed on mobile, always expanded on desktop `md+`) so the Pitch is immediately visible on screen 1.
2. **4-Mode Pitch Lens Bar (`Roles` | `Status` | `Rest Def` | `Form`):**
   - Rendered directly above the grass; switching lenses transforms the 3rd line / badge on every mobile pitch tile (slightly widened to `~70–72px` with collision-safe coordinates verified at `390px` width):
     - **`Roles` (default):** `POS` + `Surname` + **short Role badge** (`BPD`, `IF`, `DM`, `WB`, `AF`) matching the active `IP` or `OOP` phase + colour-coded fit dot (`>=80%` emerald, `65–79%` sky, `<65%` amber).
     - **`Status`:** `POS` + `Surname` + **Sharpness %** (or `🏥` / `🟥` / `Load` warning badge).
     - **`Rest Def`:** Activates the Rest-Defence shape/corridors overlay and shows **Base / Shuttle / Outlet** badge & matching ring colour on each tile.
     - **`Form`:** `POS` + `Surname` + **Season Avg Rating** (e.g. `7.24`) or `--` if unplayed.
3. **1-Tap Position Depth & Cover Drill-Down:**
   - Inside `PitchInspectStrip` (docked directly below the pitch for the selected slot), keep full Name, Stars, IP & OOP roles, Rest Defence job, and `Edit Role` — and add:
     - **`View Card`** (1 tap to open `PlayerDetailModal` for the selected starter).
     - **`Cover (N)`** (1 tap to open a `MobileSheetFrame` listing every squad player who covers that slot's position, plus matching shortlisted targets, using `MobilePlayerCard` with 1-tap `VS` against the starter and 1-tap `Swap into XI`).

---

### 5.6 Action-First Transfers (Shared 3-View IA Across Mobile & Desktop)

Simplify `RecruitmentWorkspace.tsx` and `RecruitmentHeader.tsx` into **3 calm views** using `MobileSubTabBar` + `MobileSummaryBar` (applied across both mobile and desktop, with desktop keeping wider multi-column cards/grids inside each view):

1. **`Decisions` (default view):**
   - Replaces separate `Loans`, `Expiring`, `Needs`, and verdict-filtered `Squad Advice` hunting with **4 clean collapsible Action Queues** showing live counts upfront (first non-empty urgent queue expanded by default; others 1 tap to expand):
     - **Contracts Expiring (≤12m):** Players + Staff (preserving the `All / Players / Staff` filter and `Renew / Sell / Release` decision plan stored in `fm27_contract_plan_v1`, plus the collapsed `Longer-term contracts (12m+)` drawer).
     - **Move On / Wage Relief:** Players tagged `Sell / Transfer List`, `Replace Before Selling`, or `Let Expire`, rendered with `MobilePlayerCard` + single verdict pill + projected weekly saving.
     - **Loan Decisions:** Incoming loan priorities + youth development loans out + active loans to monitor.
     - **Position Gaps & Succession:** Thin spots and U23 succession needs, each with a 1-tap jump to matching Shortlist targets.
2. **`Shortlist`:**
   - Uses `CompactListToolbar` (search, sort, position filter, single-row tier chips) and `MobilePlayerCard` target layout with a 1-tap **`VS Starter`** button opening the unified `QuickCompareSheet` against the current incumbent.
3. **`Squad Audit`:**
   - Full searchable/sortable squad list (using `CompactListToolbar` + verdict filter chips) for managers who want to scan every player's verdict, keep/renew status, and wage impact in one place.

---

### 5.7 Updating Agent Rules, Skills & Automated Gates

To ensure no future agent or PR accidentally reintroduces mismatched tabs, double bars, or broken mobile audits, update the governance and verification layer in lockstep:

1. **Documentation & Agent Rules:**
   - Add **`docs/mobile-design-system.md`** documenting the 4-world shell, header `Ask` button, `MobileSubTabBar`, `MobileSummaryBar`, `MobileSectionBanner`, universal `MobilePlayerCard` (including the 3-symbol rail cap), Pitch Lenses, and Glance → Tap → Deep Dive rule.
   - Update **`AGENTS.md`** (Skills & Where code goes sections) to reference `docs/mobile-design-system.md` as the mandatory mobile UI contract and update section/tab descriptions.
2. **Skills:**
   - Update **`.agents/skills/fm27-ui-ux-review/SKILL.md`** to check the 4-world + header `Ask` + secondary-screen architecture, single sub-tab rule, and card consistency.
   - Update **`.agents/skills/fm27-mobile-ux-audit/SKILL.md`**, `references/metrics-and-rubric.md`, and `scripts/mobile-ux-audit.mjs` to walk `Today`, `Matchday`, `Squad`, `Transfers`, `Analyst`, and secondary admin screens (`Finances`, `Staff`, `Journey`, `Save Diagnostics`), plus assert zero double-stacked sub-tab bars and zero duplicate Compare headers.
   - Update **`.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs`** so its real-save walk exercises the new navigation, Pitch Lenses, `VS` sheet, and Transfers `Decisions` queues.
3. **Automated Browser & Unit Gates:**
   - Update **`scripts/ui-audit.mjs`**, **`scripts/sanity-check.mjs`**, **`scripts/a11y-audit.mjs`**, and **`scripts/keyboard-audit.mjs`** for the new mobile tab labels and overlays.
   - Update `src/utils/wave8MobileShell.test.ts` and `src/utils/r128CalmMobileShell.test.ts` (plus add Wave 24 invariant tests) locking in the 4-world shell, single sub-tab rule, `MobileSectionBanner`, universal `MobilePlayerCard`, Pitch Lenses, and 3-view Transfers.

---

## 6. Proposed Rollout Order (Wave 24 in `ROADMAP.md`)

| ID | Item | Effort |
| :--- | :--- | :--- |
| **R135** | Mobile Design Rulebook, 4-World Navigation Shell (`Today · Matchday · Squad · Transfers` + header `Ask` Analyst), Live `Today` Admin Tiles, `Squad → Training` + `KnowledgeBase` Playbook Migration, `Staff` Cards & Rules/Skills Update (`docs/mobile-design-system.md`, `AGENTS.md`, UI/mobile skills) | M |
| **R136** | Universal Symbol-Tagged `MobilePlayerCard` (3-symbol cap, retiring mobile Compare Tray), 1-Tap `VS` Trigger & Role-Personalised Player Charts (`EngineTab` verdict + focused output pizza + collapsible extra visuals) | M |
| **R137** | Clean Head-to-Head Compare Redesign (sticky `VS` header, zero duplicate boxes, Edge Chips, unified `QuickCompareSheet` in `AppOverlays` replacing `CompareTargetModal`) | M |
| **R138** | Interactive Tactic Pitch 4-Lens Switcher (`Roles`, `Status`, `Rest Def`, `Form`), Tactic Pulse Strip (`IP | OOP` toggle + collapsible `Setup` drawer) & 1-Tap Position Depth/Cover Drill-Down | M |
| **R139** | Action-First Transfers Redesign (`Decisions` collapsible queues, `Shortlist` with 1-tap `VS Starter`, `Squad Audit`) + Full Browser Gate & Skill Sync (`mobile:gate`, `ui:audit`, `bug:hunt`, `sanity:check`, `a11y:audit`, `keyboard:audit`) | M |
| **R140** | Personal Custom Playbook & Templates (App + AI Analyst): turn the Knowledge Base `Playbook` tab into a personal Playbook manager with **"Bobby Dean's Playbook v2.0"** as a built-in template, let users create/edit/switch their own tactical philosophy & club aims in user-intent storage, and wire the active Playbook into both app reference/guardrails and the live AI Analyst prompt context *(queued next; short design check before build)* | M |

---

## 7. Summary of Confirmed Decisions & Designer Calls

### Confirmed by User
1. **4-world top bar + header `Ask` button:** `Today · Matchday · Squad · Transfers` in the main strip, with a bright green `Ask` button in the header always 1 tap away from every screen.
2. **1-tap `VS` replaces mobile `+ Compare` & floating Compare Tray:** Cleaner cards with no floating bottom tray on phones (3-player compare stays inside `Squad → Compare`).
3. **Shared IA across mobile and desktop:** Both devices use the calmer 3-view Transfers (`Decisions · Shortlist · Squad Audit`), `Training & Mentoring` inside `Squad`, and `Playbook` inside `Knowledge Base` (while desktop keeps its wide tables and full top nav).
4. **Personal Custom Playbook (`R140`):** Move the existing Playbook into Knowledge Base in `R135` with zero loss, then upgrade it in `R140` so users can pick **"Bobby Dean's Playbook v2.0"** as a template or create/switch their own custom Playbook & aims that automatically update both the app and the AI Analyst context.

### Designer Calls (Check While Reading)
1. **Zero double headers on Analyst chat:** `MobileSectionBanner` absorbs the compact Analyst level picker and `…` tools tray on mobile so chat stays clean with a single header row.
2. **Pitch `IP | OOP` toggle + collapsible `Setup` drawer:** Kept IP vs OOP shape-shifting via a compact `[IP | OOP]` toggle right in the Tactic Pulse Strip, and tucked the stacked tactic setup controls into a 1-tap `Setup ▾` drawer on mobile so the pitch itself sits above the fold.
3. **Squad uses 5 flat scrollable sub-tabs:** `Players · Analytics · Compare · Training · Progress` so we never introduce a nested toggle bar.
4. **Playbook v2.0 preserved in Knowledge Base:** Moved `PLAYBOOK_V2_REFERENCE_RULES` into `KnowledgeBasePanel` so removing the old Matchday sub-tab loses nothing.
5. **Shortlist `VS Starter` keeps budget/fee/track tools:** The unified `QuickCompareSheet` absorbs asking fee, budget gate, `+ Track`, and `Open Full Card` when comparing a shortlisted target.
6. **3-symbol rail cap on Player Cards:** Keeps the new symbols high-signal without turning cards noisy.

---

## 8. Left to the Builder

- Exact Tailwind utility classes, `lucide-react` icon choices, and animation curves (respecting `prefers-reduced-motion`).
- Exact file splits and pure helper signatures under `src/utils/` (following `docs/type-safety.md` and `docs/component-map.md`).
- Collision-safe mobile pitch coordinates for `~70–72px` pitch tiles at `390×844` (verified by `ui:audit` and `mobile:gate`).
- Exact unit test and browser-gate assertions to keep coverage above the 92%/79%/89% floors.
