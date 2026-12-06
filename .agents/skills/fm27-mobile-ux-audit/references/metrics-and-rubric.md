# Mobile UX Audit Metrics and Rubric

This reference defines the seven measurements collected by `scripts/mobile-ux-audit.mjs`, their thresholds, and the JSON output schema used for before/after comparisons in R57, R58, and R64.

## Viewports

Run every audit across the primary Android viewports:

- `390x844` (2x DPR, mobile touch)
- `412x915` (2x DPR, mobile touch)
- `448x998` (2.625x DPR, Pixel 10 Pro XL portrait touch)

## Metric Definitions and Thresholds

| Metric | Measurement | Target / Pass | Warning / Regression |
| --- | --- | --- | --- |
| **Scroll depth** | `scrollHeight / innerHeight` per tab, plus median across all 6 tabs | Median reduced by ≥ 25% in R57; no unbounded runaway list | High screen count (> 6 screens) or regression > +0.5 screens |
| **First-action position** | First visible primary button/action inside `main` (`top`, `bottom`) | `bottom <= innerHeight` (reachable within first screen without scrolling) | `top >= innerHeight` (user must scroll before seeing any primary action) |
| **Bottom-nav clearance** | Intersection of `nav[aria-label="Mobile sections"]` or `nav[aria-label="Mobile navigation"]` rect with floating docks, fixed/sticky controls, or bottom-scrolled primary actions | `0` overlapping controls | Any interactive control obscured by mobile navigation |
| **Overlay stacking** | Active `[role="dialog"]` or `#mobile-more-sheet` computed `z-index` vs bottom nav, plus ancestor check for `overflow: hidden`, `transform`, or `backdrop-filter` | `z-index >= bottomNavZ` and `0` clipping ancestors | Dialog rendered under bottom nav or clipped by an ancestor |
| **One-hand reach** | Share of visible primary actions and overlay action/close controls with vertical centre `>= innerHeight * 0.40` (lower 60% thumb zone) | Tracked as percentage; overlay primary/close actions reachable without top-edge stretch | Primary/close controls isolated in top 15% with no thumb-zone alternative |
| **Tap targets** | Visible interactive elements (`button, a[href], input, select, textarea, [role="button"]`) | `0` targets `< 36px` height (FM27 hard floor); track `< 44px` mobile preferred | Any target `< 36px` tall is a hard failure |
| **Horizontal overflow** | `document.documentElement.scrollWidth - window.innerWidth` | `<= 0px` on every tab and overlay | Any positive overflow (`> 0px`) is a hard failure |

## Report JSON Schema

`report.json` contains:

- `generatedAt`: ISO timestamp.
- `url`: Audited URL.
- `save`: Save file basename and byte size (never raw player names or payloads).
- `viewports`: Array of viewport results, each containing:
  - `name`, `width`, `height`
  - `summary`: `{ medianScreens, tabsWithFirstActionInScreen, totalTabs, totalUnder36, totalUnder44, totalOverflowTabs, totalBottomNavOverlaps, totalOverlayStackingIssues, avgThumbZonePct }`
  - `tabs`: Array of 6 section measurements (`Hub & Analyst`, `Squad`, `Tactics & Corners`, `Transfers`, `Matches`, `Staff`)
  - `overlays`: Array of overlay measurements (`More sheet`, `Share & Export`, `Player Detail`)
- `comparison` (when `--compare=<baseline.json>` is passed): Per-viewport deltas for median scroll depth, first-action-in-screen count, tap-target offenders, overflow tabs, bottom-nav overlaps, and thumb-zone percentage.
