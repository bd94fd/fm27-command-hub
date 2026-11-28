# Known Issues & Bug Sweep Ledger

Last updated: 28 November 2026
Last sweep: **R59** (`npm run bug:hunt` on `auto_save.fm`, 252.3 MB, `390×844` and `1440×900`) — **CLEAN (0 open P0, 0 open P1, 0 open P2)**.

## Open Issues

None.

## Resolved Issues (Wave 2 — R56–R59)

| ID | Severity | Area | Summary | Status | Guarding Test / Check |
| --- | --- | --- | --- | --- | --- |
| BUG-001 | P1 | Share & Export | Report card preview and PNG download ignored the selected report kind and hardcoded `squad` / generic club card, making mobile Share & Export feel club-only. | Fixed (R56, PR #165) | `src/utils/reportExport.test.ts` (`buildReportCardModel and SVG reflect every selected report kind (R56)`) |
| BUG-002 | P2 | Mobile Scroll Depth | Squad (11.02 screens) and Staff (8.35 screens) rendered too many cards by default on mobile `390×844`, producing a 7.55-screen median. | Fixed (R57, PR #166) | `npm run mobile:audit` (`390×844`: 7.55 → 4.18 screens, -44.6%; `412×915`: 6.89 → 3.71 screens, -46.2%) |
| BUG-003 | P2 | Mobile Overlays | Detail sheets without a custom footer only had a top-right `X` close button, out of one-thumb reach on mobile. | Fixed (R58, PR #167) | `MobileSheetFrame` built-in sticky `sm:hidden` 44px **Done** footer with safe-area padding + `npm run bug:hunt` |

## Sweep History

| Date | Roadmap | Viewports | Save | Result |
| --- | --- | --- | --- | --- |
| 28 Nov 2026 | R59 | `390×844`, `1440×900` | `auto_save.fm` (252.3 MB) | CLEAN (9/9 steps PASS, 0 console errors, 0 HTTP 4xx/5xx, 0 broken tokens) |
