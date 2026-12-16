# FM27 skill map

Last updated: 16 December 2026

Repo skills live in `.agents/skills` (strictly the 9 repo-specific `fm27-*` skills — generic third-party skills were pruned in `R160` to cut ~3.1 MB of repo space and per-turn skill-index token overhead). Load only **1–2 matching `fm27-*` skills** per task.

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
| `fm27-knowledge-sync` | Official FM27 patch-note ingestion, source-tier triage, rumour exclusion, stale entry deprecation, and KB provenance link repair. | Patch sync / R282 |
| `fm27-release-check` | Pre-PR gate (`npm run verify:gate`) and merge readiness. | All PRs |

*Closed November roadmap skill history (`R01`–`R46`) was moved to [docs/roadmap-2026-11-28.md](./docs/roadmap-2026-11-28.md).*
