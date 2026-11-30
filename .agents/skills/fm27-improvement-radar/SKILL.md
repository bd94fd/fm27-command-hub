---
name: fm27-improvement-radar
description: This skill should be used when the user asks to "find ways to improve the app", "run an improvement sweep", "find new tools", "run a radar sweep", "check for new FM27 tools or skills", or "what should we build next" in fm27-command-hub. Runs an on-demand, external-radar-first discovery sweep across FM27 community repos, AI skills/QA tools, and mobile/AI web libraries plus a light internal health check, then delivers a strict Top 3–5 Adopt/Watch/Skip shortlist in plain English.
---

# FM27 Improvement Radar

Run an on-demand, external-first discovery sweep to uncover high-value tools, AI skills, FM27 community ideas, and app improvements without bloat or duplicate suggestions.

## When to Run

Trigger this skill only on demand when the user asks to find ways or tools to improve the app, or when planning the next roadmap wave. Do not run it automatically on unrelated feature or bug-fix tasks.

## Step 1: Run the Repeatable Radar Script

Execute the bundled radar runner from the repository root:

```bash
npm run radar:sweep
```

Common options:

- `--out=<dir>`: Output directory for `report.json` and `report.md` (defaults to `.agents_tmp/improvement-radar`).
- `--limit=<1-5>`: Maximum shortlist size (defaults to `5`).
- `--json`: Print the full JSON dossier to stdout.

The script automatically:

1. Parses `TOOLING-WATCHLIST.md` (`In use`, `Add at a specific roadmap item`, `FM27 ecosystem GitHub watchlist`, and `Rejected for now`) so already-adopted or previously skipped tools are never suggested again.
2. Checks watched FM27 and tooling GitHub repositories for recent commits and releases (last 30 days) plus the pinned `fmsave` PyPI version.
3. Searches GitHub across the three agreed external buckets:
   - **FM27 community & save readers** (read-only analytics, tactics, scouting, schema research).
   - **AI agent skills & QA tools** (browser/mobile testing, AI evals, accessibility, design QA).
   - **Mobile/AI web libraries & Pyodide speed tricks** (Gemini/AI SDKs, PWA/Workbox, WASM/Pyodide speedups, lightweight mobile visuals).
4. Enforces the strict exclusion rubric: skips memory editors, cheat/raw-CA-PA tools, archived repos, paid-only tools, and items already in `TOOLING-WATCHLIST.md`.
5. Captures a light internal health snapshot (open roadmap items, `docs/known-issues.md` count, and key dependency versions) without launching a heavy browser suite.

## Step 2: Supplement with Targeted Live Inspection

Review `.agents_tmp/improvement-radar/report.md` and inspect the strongest 2–3 external signals directly (for example, check release notes on `rhiever/fmsave`, read a promising repo README, or run a targeted web search for newly released AI skills, Pyodide/Workbox features, or Gemini capabilities).

Apply the full filtering rubric in `references/rubric-and-sources.md` before keeping any candidate:

- Free and open-source (or already covered by the user's current stack; never suggest paid hosting or paid SaaS unless asked).
- Phone-friendly (must respect the app's mobile bundle, memory, and scroll budgets).
- Strict zero fake data, zero raw CA/PA, and read-only `.fm` save safety.
- Solves a concrete gap not already covered by an existing skill or script.

## Step 3: Present the Plain-English Top 3–5 Shortlist

Present a strict **Top 3–5** shortlist in plain UK English (no code dumps or developer jargon). For each pick, include:

1. **Verdict**: `Adopt`, `Watch`, or `Skip`.
2. **What it is** in one plain sentence.
3. **Why it helps FM27 Command Hub** (what changes on a phone or for FM27 decisions).
4. **Effort & safety note** (`S` / `M` / `L`, licence, and zero-fake-data check).

Do not modify `ROADMAP.md` or `TOOLING-WATCHLIST.md` before the user chooses which picks they want.

## Step 4: Record the User's Decisions

Once the user selects picks from the shortlist:

1. Add chosen app features or integrations to the next wave in `ROADMAP.md`.
2. Add chosen tools, skills, or repos to `TOOLING-WATCHLIST.md` with roadmap ID, source, licence, and risk note.
3. Add explicitly skipped picks to `Rejected for now` in `TOOLING-WATCHLIST.md` with a one-line reason so future sweeps never re-suggest them.

## Guardrails

- Never commit `.agents_tmp/improvement-radar/` outputs.
- Never recommend live memory editors, cheat tools, or anything exposing raw CA/PA.
- Keep the internal check light; use `fm27-bug-hunt` or `fm27-mobile-ux-audit` separately when a full browser audit is needed.

## Additional Resources

### Reference Files

- **`references/rubric-and-sources.md`** — Detailed filtering rubric, external search buckets, shortlist output template, and handoff rules.

### Scripts

- **`scripts/improvement-radar.mjs`** — Deterministic external-first radar runner and light internal health snapshot generator.
