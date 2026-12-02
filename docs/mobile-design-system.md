# FM27 Command Hub — Mobile Design System ("Manager's Desk")

Last updated: 2 December 2026 (Wave 24 / R135)

This document is the binding UI contract for all mobile (`< md`: `390×844`, `412×915`) and shared Information Architecture work in `bd94fd/fm27-command-hub`. Every future PR and agent must follow these rules so mobile screens never drift back into mismatched tabs, double headers, or cluttered cards.

## 1. Core Principle: Glance → Tap → Deep Dive

- **Glance:** Calm surface with high-signal headlines, clean icons, and zero wall-of-text banners.
- **Tap:** Full context, explanations, and actions live 1 tap away in a predictable drawer, lens, or `MobileSheetFrame` overlay.
- **Deep Dive:** Detailed tables, secondary charts, and full attribute grids stay accessible without crowding the first phone screen.

## 2. 4-World Top Shell & Header `Ask` Button

- **Mobile Top Header (`AppHeader.tsx`):**
  - Left: `[☰ Menu]` (`40×40px`) + truncated `[Club Name]` (returns to `Today`).
  - Right: bright emerald **`[Ask]`** pill button (`aria-label="Ask AI Analyst"`, 1 tap from *every* screen) + `[Search]` (`40×40px`) + compact `[Sync]` icon button (displays live `%` when background sync is running).
- **Primary 4-World Strip (`grid-cols-4`, non-scrolling):** `Today · Matchday · Squad · Transfers`.
  - Source of truth: `MOBILE_PRIMARY_SECTION_ORDER` in `src/utils/mobileSwipeNav.ts`.
  - Horizontal swipe glides cleanly across these 4 worlds (stepping inner sub-tabs first) and returns `null` on secondary screens so chat/admin screens never swipe away accidentally.
- **Secondary Screens (`Analyst`, `Staff`, `Finances`, `Journey`, `Save Diagnostics`):**
  - Surfaced as live visual cards on `Today` (`buildTodayAdminTiles` in `src/utils/mobileClubHomeSummary.ts`, showing `--` when no save is loaded) and 1 tap away in `MobileMoreSheet`.
  - Every secondary screen renders **`MobileSectionBanner`** (`src/components/mobile/MobileSectionBanner.tsx`): `← Today` back button + section title + optional right-hand action slot.
  - **Zero double headers on Analyst chat:** `MobileSectionBanner` absorbs `AnalystLevelPicker` and the `…` tools button on mobile chat so there is strictly one header row above the conversation.

## 3. Shared Sub-Tabs, Summaries & Card Surfaces

1. **`MobileSubTabBar` (`src/components/mobile/MobileSubTabBar.tsx`):**
   - **One style everywhere:** Emerald active pill (`bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40`), `min-h-[38px]`, `role="tablist"` / `role="tab"`, auto-centred active pill via `useAutoCenterActiveChip`.
   - **Hard rule: max one sub-tab row per mobile screen.** Never stack a second `[role="tablist"]` bar underneath a section's sub-tabs.
   - **Shared IA ownership:**
     - **Matchday:** `Matches | Tactics | Prep & Set Pieces` (Playbook v2.0 lives inside `KnowledgeBasePanel`).
     - **Squad:** `Players | Analytics | Compare | Training | Progress` (Training & Mentoring lives in `Squad → Training`).
     - **Transfers:** Unified emerald sub-tabs (streamlining to 3 action-first views `Decisions | Shortlist | Squad Audit` in `R139`).
     - **Staff:** `Directory | Training & Dept Matrix | Org Chart` (emerald active pills, no sky-blue mismatch).
2. **`MobileSummaryBar` (`src/components/mobile/MobileSummaryBar.tsx`):**
   - Always sits directly *below* `MobileSubTabBar` on screens with a collapsible overview drawer (Matches, Transfers, Staff).
   - Always uses Lucide `ChevronDown` / `ChevronUp` + `"Summary"` / `"Hide"` (never Unicode `▼`/`▲`), and auto-collapses when switching sub-tabs.
3. **Unified Card Surfaces:**
   - All mobile cards (including Staff Directory cards) use individual `rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900` cards supporting both light and dark themes cleanly.
   - Upcoming `R136–R138` rules: universal 3-line `MobilePlayerCard` capped at **3 status/signal symbols** + 1-tap `VS` (retiring mobile Compare Tray), single sticky `VS` Compare header, and 4-Lens Tactic Pitch (`Roles · Status · Rest Def · Form`).

## 4. Non-Negotiable Guardrails

- **Zero Fake Data & Zero Raw CA/PA:** Boot cleanly into `"Awaiting .fm Save"` with `--` placeholders; never expose raw CA/PA or hidden attributes.
- **Mobile Ergonomics:** `0px` horizontal overflow at `390×844` and `412×915`; `>= 36px` minimum touch targets (`44×44px` preferred); WCAG 2.5.3 `aria-label` matches visible button text; `MobileSheetFrame` sticky footer with safe-area padding.
