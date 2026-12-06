---
name: fm27-mobile-ux-audit
description: This skill should be used when the user asks to "audit mobile UX", "measure mobile scroll depth", "check one-hand reach", "check bottom-nav clearance", "audit mobile overlays", "run mobile UX baseline", or before and after mobile layout changes in fm27-command-hub (R54, R57, R58, R64). Drives the shipped production build with a real .fm save at 390x844 and 412x915 and records before/after evidence.
---

# FM27 Mobile UX Audit

Run a repeatable, measured mobile UX audit against the shipped FM27 Command Hub production build loaded with a real `.fm` save. Measure all six sections (`Hub & Analyst`, `Squad`, `Tactics & Corners`, `Transfers`, `Matches`, `Staff`) and core mobile overlays (`More` sheet, `Share & Export` dialog, `Player Detail` sheet) across `390x844`, `412x915`, and `448x998` (Pixel 10 Pro XL portrait).

Use this skill alongside `fm27-ui-ux-review` and `accessibility` before and after any mobile layout, scroll-depth, or overlay change.

## Prerequisites

1. Build the production bundle (`npm run build`).
2. Serve `dist/` on port `12000` (`NODE_ENV=production PORT=12000 npm start`).
3. Ensure a real `.fm` save is available locally in `.agents_tmp/uploads/` (never commit `.fm` files or decoded payloads to Git).
4. Run one browser gate at a time because browser scripts share Chromium on port `9222`.

## Running the Audit

Execute the bundled CDP measurement script via npm or directly with Node 22+:

```bash
npm run mobile:audit -- --save=.agents_tmp/uploads/auto_save.fm
```

Common options:

- `--save=<path>`: Path to a real `.fm` save. Defaults to the newest `.fm` file in `.agents_tmp/uploads/`.
- `--url=<url>`: Target server URL. Defaults to `http://localhost:12000`.
- `--viewports=390x844,412x915,448x998`: Comma-separated mobile viewports to measure.
- `--out=<dir>`: Output directory for `report.json` and `report.md`. Defaults to `.agents_tmp/mobile-ux-audit`.
- `--compare=<baseline.json>`: Compare the current run against a prior `report.json` and print before/after deltas.
- `--json`: Print the full JSON report to stdout.

If Chromium is installed under `google-chrome` instead of `chromium`, pass `CHROME_BIN=/usr/bin/google-chrome` (the script also auto-detects `chromium`, `google-chrome`, and `chromium-browser`).

## What the Audit Measures

The script clears origin storage from the browser side (`Storage.clearDataForOrigin`), disables HTTP cache, unregisters any stale Service Worker, imports the real `.fm` save via the phone/browser decode path, and records seven dimensions per viewport:

1. **Scroll depth**: `scrollHeight`, `innerHeight`, `screens = scrollHeight / innerHeight`, and median screens across the six sections.
2. **First-action position**: Top/bottom Y coordinates of the first primary interactive control in `main` and whether it sits within one screen (`bottom <= innerHeight`).
3. **Bottom-nav clearance**: Bounding-box overlap checks between `nav[aria-label="Mobile sections"], nav[aria-label="Mobile navigation"]` and floating docks, sticky bars, or bottom-of-page actions.
4. **Overlay stacking**: Verifies active dialogs and sheets (`[role="dialog"]`, `#mobile-more-sheet`) sit above mobile navigation in `z-index` without clipping ancestors (`overflow: hidden`, `transform`, `backdrop-filter`).
5. **One-hand reach**: Share of primary actions and overlay close/action controls inside the lower 60% thumb zone (`y >= innerHeight * 0.40`), plus a list of top-edge-only controls.
6. **Tap targets**: Counts and offenders below `36px` tall (FM27 minimum) and below `44x44px` (mobile preferred).
7. **Horizontal overflow**: `document.documentElement.scrollWidth > window.innerWidth` and overflow delta in pixels.

Consult `references/metrics-and-rubric.md` for exact thresholds, severity rules, and the JSON report schema.

## Before-and-After Workflow

1. Capture a baseline before editing UI code:
   ```bash
   npm run mobile:audit -- --save=.agents_tmp/uploads/auto_save.fm --out=.agents_tmp/mobile-ux-before
   ```
2. Implement the mobile layout or overlay changes and rebuild `dist/` (`npm run build`).
3. Restart the production server on port `12000` so it serves the fresh bundle.
4. Run the after-pass with `--compare`:
   ```bash
   npm run mobile:audit -- --save=.agents_tmp/uploads/auto_save.fm --out=.agents_tmp/mobile-ux-after --compare=.agents_tmp/mobile-ux-before/report.json
   ```
5. Record the before/after table (median scroll depth, first-action within 1 screen, tap-target offenders, overflow, bottom-nav overlap, and overlay stacking) in the PR summary.

## Guardrails

- Never run the audit against mocked or seeded fake data when a real `.fm` save is available.
- Never commit `.agents_tmp/` reports, screenshots, or `.fm` saves.
- Do not trust a "still broken" measurement until the Service Worker and caches have been cleared; the bundled script handles this automatically.

## Additional Resources

### Reference Files

- **`references/metrics-and-rubric.md`** — Exact metric definitions, pass/warn/fail thresholds, and JSON output schema.

### Scripts

- **`scripts/mobile-ux-audit.mjs`** — Repeatable headless-Chromium CDP audit runner for `390x844`, `412x915`, and `448x998`.
