# FM27 skill map

Last updated: 6 December 2026

Repo skills live in `.agents/skills`. To keep session costs low, read this file only when adding or tuning skills — normal tasks load only **1–2 primary `fm27-*` skills** whose domain rules apply.

## Active task-to-skill guide

| Skill | Use it for | Roadmap focus |
| --- | --- | --- |
| `fm27-data-parity` | Save data, `.fm` decoder, hydrators, selectors, contracts, finances, share/export parity, Analyst context. | Save / domain / R60 |
| `fm27-save-safety` | Real-save fixtures, IndexedDB/localStorage cache safety, backup, restore, re-sync. | Save / R60 |
| `fm27-performance-audit` | Phone Pyodide decode speed, memory, bundle budget, cache freshness. | Decode / bundle |
| `fm27-ui-ux-review` | Mobile layout (`390×844`, `412×915`, `448×998`), 4-world shell, tap targets, overlay stacking. | Mobile UI |
| `fm27-mobile-ux-audit` | Measured `npm run mobile:audit` / `mobile:gate` scroll depth and reachability checks. | Mobile metrics |
| `fm27-bug-hunt` | Measured `npm run bug:hunt` sweep on a real save and P0/P1/P2 triage. | Bug triage |
| `fm27-improvement-radar` | On-demand external FM27 ecosystem + QA tooling sweep (`npm run radar:sweep`). | Tooling radar |
| `fm27-release-check` | Pre-PR gate (`npm run verify:gate`) and merge readiness. | All PRs |

Supporting skills (load **only** when explicitly running that specialised pass): `accessibility` / `qa-changes` (R62 screen-reader pass), `impeccable` (explicit UI critique/polish), `playwright-skill` (new scripted flows), `github-actions` (workflow edits), `security` (auth/privacy audit), `skill-creator` (authoring a new skill).

*Closed November roadmap skill history (`R01`–`R46`) was moved to [docs/roadmap-2026-11-28.md](./docs/roadmap-2026-11-28.md).*
