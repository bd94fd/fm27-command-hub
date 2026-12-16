# FM27 Command Hub — Mobile Design System ("Manager's Desk")

Last updated: 16 December 2026 (R246)

This document is the binding UI contract for all mobile (`< md`: `390×844`, `412×915`, `320×568`) and shared Information Architecture work in `bd94fd/fm27-command-hub`. Every future PR and agent must follow these rules so mobile screens never drift back into mismatched tabs, double headers, or cluttered cards.

## 1. Core Principle: Glance → Tap → Deep Dive

- **Glance:** Calm surface with high-signal headlines, clean icons, and zero wall-of-text banners.
- **Tap:** Full context, explanations, and actions live 1 tap away in a predictable drawer, lens, or `MobileSheetFrame` overlay.
- **Deep Dive:** Detailed tables, secondary charts, and full attribute grids stay accessible without crowding the first phone screen.

## 2. 5-Tab Everyday Strip & Header `Ask` Button

- **Mobile Top Header (`AppHeader.tsx`):**
  - Left: `[☰ Menu]` (`44×44px`) + truncated `[Club Name]` (returns to `Hub`; scales down cleanly below `360px` so `"FM27 Command Hub"` remains untruncated).
  - Right: compact `[Import]` icon button (`44×44px`, displays live `%` when background sync is running) + bright emerald **`[Ask]`** pill button (`min-h-[44px] min-w-[44px]`, `aria-label="Ask AI Analyst"`, 1 tap from *every* screen) + `[Search]` (`44×44px`).
- **Primary 5-Tab Everyday Strip (`grid-cols-5`, non-scrolling):** `Hub · Tactics · Matches · Squad · Transfers`.
  - Source of truth: `MOBILE_PRIMARY_SECTION_ORDER` in `src/utils/mobileSwipeNav.ts`.
  - Horizontal swipe glides cleanly across these 5 primary tabs (stepping inner sub-tabs first) and returns `null` on secondary screens so chat/admin screens never swipe away accidentally.
- **Secondary Screens (`Analyst`, `Staff`, `Finances`, `Journey`, `Save Diagnostics`):**
  - Surfaced as live 2×2 visual cards on `Hub` (`buildTodayAdminTiles` in `src/utils/mobileClubHomeSummary.ts`: `Finances`, `Staff`, `Journey`, `Analyst`, showing `--` when no save is loaded) and 1 tap away in `MobileMoreSheet`. Primary top-bar tabs (`Tactics`) never duplicate inside `buildTodayAdminTiles`.
  - Every secondary screen renders **`MobileSectionBanner`** (`src/components/mobile/MobileSectionBanner.tsx`): `← Hub` back button + untruncated section title + optional `ml-auto` right-hand action slot with `flush` support and clean wrapping at `320px`.
  - **Zero double headers on Analyst chat:** `MobileSectionBanner` absorbs `AnalystLevelPicker` (hiding the timing badge below `sm`) and the `…` tools button on mobile chat so there is strictly one header row above the conversation.

## 3. Shared Sub-Tabs, Summaries, Lens Pickers & Card Surfaces

1. **`MobileSubTabBar` (`src/components/mobile/MobileSubTabBar.tsx`):**
   - **One style everywhere:** Emerald active pill (`bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40`), `min-h-[44px] md:min-h-[36px]`, `role="tablist"` / `role="tab"`, roving keyboard navigation, and `scroll` / `grid2` / `grid3` / `wrap` layouts.
   - **Hard rule: max one visible `[role="tablist"]` row per mobile screen.** Never stack a second `[role="tablist"]` bar underneath a section's sub-tabs; move inner chart/view/lens switchers into `MobileViewLensPicker` (`src/components/mobile/MobileViewLensPicker.tsx`).
   - **Shared IA ownership:**
     - **Tactics:** `Pitch XI | Match Prep | Set Pieces` (`grid3`, with `Playbook` inside `KnowledgeBasePanel` and pitch lens in `MobileViewLensPicker` on `< md`).
     - **Matches:** `Matches (N) | Trends & xG` (`grid2`, placed directly above `MobileSummaryBar`, emerald Season/Competition/Venue filter pills).
     - **Squad:** `Players | Analytics | Compare | Training | Progress` (`wrap` layout so all five labels display untruncated from `320px` to `448px`; Analytics and Compare inner switchers use `MobileViewLensPicker` on `< md`).
     - **Transfers:** Unified emerald sub-tabs (`Decisions | Shortlist | Squad Audit`).
     - **Staff:** `Directory | Training & Dept Matrix | Org Chart` (emerald active pills; amber reserved only for `Expiring` warning chips).
2. **`MobileSummaryBar` (`src/components/mobile/MobileSummaryBar.tsx`):**
   - Always sits directly *below* `MobileSubTabBar` on screens with a collapsible overview drawer (Matches, Transfers, Staff).
   - Always uses Lucide `ChevronDown` / `ChevronUp` + `"Summary"` / `"Hide"` (never Unicode `▼`/`▲`), exposes truncated summary text via `title`, and auto-collapses when switching sub-tabs.
3. **Unified Card Surfaces:**
   - All mobile cards (including Staff Directory cards) use individual `rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900` cards supporting both light and dark themes cleanly.
   - Universal 3-line `MobilePlayerCard` capped at **3 status/signal symbols** + 1-tap `VS`, single sticky `VS` Compare header, and 4-Lens Tactic Pitch (`Roles · Status · Rest Def · Form`).

## 4. Non-Negotiable Guardrails

- **Zero Fake Data & Zero Raw CA/PA:** Boot cleanly into `"Awaiting .fm Save"` with `--` placeholders; never expose raw CA/PA or hidden attributes.
- **Mobile Ergonomics:** `0px` horizontal overflow at `320×568`, `390×844`, and `412×915`; `>= 44×44px` preferred mobile touch targets (`>= 36px` hard floor); WCAG 2.5.3 `aria-label` matches visible button text; `MobileSheetFrame` sticky footer with safe-area padding.
