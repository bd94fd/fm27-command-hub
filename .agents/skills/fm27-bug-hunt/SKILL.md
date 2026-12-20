---
name: fm27-bug-hunt
description: This skill should be used when the user asks to "hunt for bugs", "run a bug sweep", "triage bugs", "reproduce a bug on a real save", "check for console errors or broken states", or during R55, R59, and R65 in fm27-command-hub. Walks the shipped production build with a real .fm save, captures console errors, failed requests, and broken UI states, triages findings by P0/P1/P2, and enforces a regression test for every fix.
---

# FM27 Bug Hunt

Run a repeatable, real-save bug walk against the shipped FM27 Command Hub production build, triage every finding by severity, verify it is not a false positive, and close every bug with a regression test.

Use this skill alongside `fm27-save-safety` and `fm27-data-parity` whenever hunting for runtime defects, verifying user-reported bugs, or running a post-release sweep.

## Prerequisites

1. Build the production bundle (`npm run build`).
2. Serve `dist/` on port `12000` (`NODE_ENV=production PORT=12000 npm start`).
3. Ensure a real `.fm` save is available locally in `.agents_tmp/uploads/` (never commit `.fm` files or decoded payloads to Git).
4. Run one browser gate at a time because browser scripts share Chromium on port `9222`.

## Step 1: Run the Real-Save Bug Walk

Execute the bundled CDP walk script via npm or Node 22+:

```bash
npm run bug:hunt -- --save=.agents_tmp/uploads/auto_save.fm
```

Common options:

- `--save=<path>`: Path to a real `.fm` save. Defaults to the newest `.fm` file in `.agents_tmp/uploads/`.
- `--url=<url>`: Target server URL. Defaults to `http://localhost:12000`.
- `--viewport=390x844`: Single viewport to walk (defaults to mobile `390x844`; pass `--viewport=1440x900` for desktop).
- `--viewports=390x844,448x998,1440x900`: Comma-separated list of viewports (mobile `390x844`, Pixel 10 Pro XL `448x998`, desktop `1440x900`) combined into one report.
- `--out=<dir>`: Output directory for `report.json` and `report.md`. Defaults to `.agents_tmp/bug-hunt`.
- `--json`: Print the full JSON report to stdout.

The script automatically:

1. Clears origin storage from the browser side (`Storage.clearDataForOrigin`), disables HTTP cache, and unregisters stale Service Workers.
2. Verifies clean first-run boot (`Awaiting .fm Save`, zero console errors, zero 4xx/5xx responses).
3. Imports the real `.fm` save through the real browser input (`input[type="file"][accept*=".fm"]`) and waits for the squad to hydrate.
4. Walks all six sections (`Hub & Analyst`, `Squad`, `Tactics & Corners`, `Transfers`, `Matches`, `Staff`) and core overlays (`More sheet`, `Share & Export`, `Player Detail`).
5. Records console errors, uncaught exceptions, failed HTTP requests (4xx/5xx), failed tab switches, React error boundaries, and broken rendered values (`NaN`, `undefined`, `[object Object]`).

## Step 2: Triage and Verify Findings

Before writing any fix, consult `references/triage-and-regression.md` and run a two-step check on every finding:

1. **False-positive check**: Confirm the defect reproduces on a fresh production build with cleared Service Worker caches and a real save — never file a bug caused by a stale bundle or missing local API key.
2. **Severity classification**:
   - **P0**: Data loss, crash, or inability to import, back up, or open the app.
   - **P1**: A primary action gives the wrong result or no result (including share, export, sync, or data shown differently in two places).
   - **P2**: Layout, scrolling, unclear wording, or minor visual fault.

Fix P0 bugs first, then P1, then P2.

## Step 3: Root-Cause Fix and Regression Test

Follow the four-phase discipline in `references/triage-and-regression.md`:

1. **Root cause**: Trace the exact file, state transition, or data boundary causing the defect. Do not patch symptoms.
2. **Failing regression test**: Write a unit, integration, or browser regression test that fails before the fix and passes after.
3. **Minimal fix**: Implement the smallest clean fix that preserves all FM27 guardrails (zero fake data, zero raw CA/PA, strict TypeScript, no `any`).
4. **Re-run the walk**: Rebuild `dist/`, restart the server, and re-run `npm run bug:hunt` to prove the finding is gone and no new errors appeared.

Never close a bug without a regression test, or a written reason why it cannot be automated.

## Guardrails

- Never commit `.agents_tmp/` reports, screenshots, decoded payloads, or `.fm` saves.
- Do not claim "all bugs are impossible"; report "zero open P0/P1 bugs and zero uncaught errors in the full real-save walk."
- If a real-save walk uncovers a data mismatch between UI and Analyst, invoke `fm27-data-parity`.

## Additional Resources

### Reference Files

- **`references/triage-and-regression.md`** — Severity definitions, false-positive verification checklist, 4-phase root-cause workflow, and `docs/known-issues.md` entry format.

### Scripts

- **`scripts/bug-hunt-walk.mjs`** — Repeatable headless-Chromium CDP real-save bug walk runner.
