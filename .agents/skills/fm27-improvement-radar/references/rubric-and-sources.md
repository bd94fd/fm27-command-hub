# FM27 Improvement Radar — Rubric, Sources & Shortlist Template

## 1. The Three External Radar Buckets

Every sweep puts external discovery first across three buckets:

1. **FM27 Community & Save Readers (`fm27-community`)**
   - `rhiever/fmsave` releases, commits, and open schema issues.
   - Read-only Football Manager 26/27 analytics, scouting, tactics, set-piece, and save-reader repositories.
   - Always reject memory editors, live editors, cheat engines, and raw CA/PA revealers.

2. **AI Agent Skills & QA Tools (`ai-skills-qa`)**
   - Reusable agent skills, mobile UX / accessibility checkers, LLM evaluation tools (`promptfoo` patterns), and regression-testing utilities.
   - Check against `TOOLING-WATCHLIST.md` first so no duplicate skill or linter is proposed.

3. **Mobile / AI Web Libraries & Pyodide Speed Tricks (`mobile-ai-web`)**
   - Pyodide / WASM wheel caching and worker-decode speedups for Android Chrome.
   - Lightweight PWA / Workbox offline improvements, mobile charting/visualisation patterns, and `@google/genai` capabilities.

## 2. Strict Filtering Rubric (Anti-Bloat Gate)

A candidate may enter the Top 3–5 shortlist only if it passes every hard check:

- **Free & open-source**: Permissive licence (`MIT`, `Apache-2.0`, `ISC`, `BSD`, `MPL-2.0`) for Adopt; unclear licence is Watch/reference-only; paid-only tools are Skip.
- **Phone-first fit**: Must improve or protect Android Chrome speed, memory, or clarity. Reject heavy runtime dependencies that threaten `npm run budget:check`.
- **Zero fake data & zero raw CA/PA**: Read-only `.fm` save data only. Reject any tool or feature idea that relies on live memory editing or hidden numeric CA/PA.
- **No duplicates**: Skip anything already in `In use` or `Rejected for now` in `TOOLING-WATCHLIST.md`.
- **Capped at 3–5 picks**: Rank ruthlessly. Never pad a sweep to hit 5 if only 3 strong picks exist.

## 3. Plain-English Shortlist Format

Present the shortlist in chat using this concise structure:

```markdown
### Top Picks from This Radar Sweep

1. **[Adopt / Watch / Skip] <Short plain-English title>** (<Bucket> · Effort: S/M/L)
   - **What it is:** One plain sentence.
   - **How it helps your app:** Concrete benefit on your phone or in FM27 decisions.
   - **Safety & licence:** Free/open-source (<licence>), zero fake data, phone-safe.
```

## 4. Post-Sweep Handoff Protocol

1. Show the Top 3–5 shortlist first and wait for the user's choices.
2. Add chosen app upgrades to the next wave in `ROADMAP.md`.
3. Add chosen tools/repos to `TOOLING-WATCHLIST.md` with roadmap item, source, licence, and risk note.
4. Record explicitly declined candidates in `Rejected for now` in `TOOLING-WATCHLIST.md` so `parseWatchlistEntries` automatically filters them out in future sweeps.
