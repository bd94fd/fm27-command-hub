---
name: fm27-ui-ux-review
description: Mobile-first UI/UX audit and polish guidelines for fm27-command-hub. Use when reviewing or revising UI in this repo, checking touch targets, overlay stacking, bottom-nav clearance, or horizontal overflow.
triggers:
- /ui-review
- /qa-changes
---

# fm27-command-hub UI/UX Review Standards

When auditing or revising UI/UX in `bd94fd/fm27-command-hub`, read `docs/mobile-design-system.md` first and enforce these rules:

## 1. Mobile-First Layout (390×844 & 412×915 Viewports)
- **4-World Shell & Header `Ask`:** Mobile uses a 4-column non-scrolling strip (`Today · Matchday · Squad · Transfers`), a header `Ask` (AI Analyst) button 1 tap from every screen, live `Today` admin tiles (`Finances`, `Staff`, `Journey`, `Save Diagnostics`), and `MobileSectionBanner` (`← Today`) on secondary screens (absorbing the Analyst level picker + tools tray on chat so there is never a double mobile header).
- **Single Sub-Tab & Summary Rule:** Use `MobileSubTabBar` (unified emerald active pills, max 1 row per screen — never stack two sub-tab bars) and `MobileSummaryBar` (Lucide chevrons, below sub-tabs, auto-collapsed on sub-tab switch).
- **Unified Cards & Touch Targets:** Use individual light/dark `rounded-xl` cards (including Staff Directory). Ensure all interactive buttons, pills, and toggles measure at least `36px` tall (`44×44px` preferred for primary actions) with adequate spacing and WCAG 2.5.3 label-content-name match.
- **Portals & Stacking (`z-index`):** Never render `position: fixed` bottom sheets, modals, or tooltips inside ancestors using `backdrop-blur`, `transform`, or `overflow-hidden`. Portal overlays to `document.body` with explicit `z-index` layering above parent sheets (`z-50` base sheet, `z-[80]` nested sheet/popover).
- **Horizontal Overflow:** Verify zero horizontal page scroll (`document.documentElement.scrollWidth <= window.innerWidth`) across `Today`, `Matchday`, `Squad` (including `Training`), `Transfers`, `Analyst`, `Staff`, `Finances`, `Journey`, `Save Diagnostics`, and the `☰` menu sheet.

## 2. Data Density & Clarity
- **Empty & Loading States:** Keep `--` placeholders for missing KPIs; never inject mock or placeholder player/match figures.
- **Scannability:** Keep stat pills, star ratings, role fit percentages, and Meta badges visually distinct with consistent colour coding and accessible contrast on dark surfaces.

## 3. Verification Method
- Build `dist/` (`npm run build`) and serve the production bundle on port `12000` (avoiding Vite dev-server host blocks and stale Service Worker caches) before running visual checks at both `1920×1080` and `390×844`.
- The standard check is `npm run ui:audit` (`scripts/ui-audit.mjs`). It launches headless Chromium when no DevTools endpoint is listening, clears the service worker so the fresh build is measured, walks every tab at `390×844` and `1920×1080`, and fails on any touch target under `36px` or any horizontal overflow:

  ```bash
  npm run build
  NODE_ENV=production PORT=12000 npm start &
  npm run ui:audit                        # PASS/FAIL summary
  npm run ui:audit -- --json              # machine-readable report
  npm run ui:audit -- --seed=seed.json    # also exercise the Compare Tray dock
  ```

  `--seed` takes a saved `fm27_command_hub_state_v1` payload so the dock check has squad rows to toggle; without it the dock measurement is skipped.
