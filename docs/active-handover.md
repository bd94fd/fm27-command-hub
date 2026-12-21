# Active Handover Tracker

Persistent queue of remaining work across all 14 loops so new chats never lose track of progress or remaining tasks.

## Live Status

- **Repository:** `bd94fd/fm27-command-hub` (default branch `main`)
- **Remaining Active Tasks:** **37** across **14 loops** (10 loops at 0 active tasks: Loops 1, 2, 3, 4, 6, 7, plus Accessibility, CI/CD, Repo Sync, and Security)
- **Next Roadmap Number:** **`Roadmap: R681`** (always verify the latest `Roadmap: R<N>` on `main` and check `gh pr list --state open` before opening a PR)
- **Recommended Next Batch (`R681`):** Start **Wave 3 — Desktop UI & Product Polish (Loops 8–10, 7 items)**.

### Recent Merged PRs

- **`Roadmap: R680`** — Wave 2 (Loop 7 final 5 items): mentoring map wrap & mobile SVG hit targets, Matches analytics strip 44px button, League `All` view sticky mobile widths, Analyst chat 44px buttons, and 44px mobile controls across shared views (Loop 7 now at 0 active tasks).
- **PR #855 (`Roadmap: R679`)** — Wave 1: expanded `docs/app-map.json`/`docs/app-map.md`, strengthened `scripts/check-app-map.mjs`, and reconciled `docs/navigation-ia.md`, `docs/ANTIGRAVITY_HANDOFF.md`, `docs/active-handover.md`, and `ROADMAP.md` archives (`R635`–`R660`).
- **PR #854 (`Roadmap: R678`)** — Loop 7 Batch 2: `SaveLibraryDrawer`, `BackupRestoreConfirmModal`, `RivalSquadDrawer`, `MetaRatingBadge`, `DetailEntitySwitcherBar`, and `ScoutTargetDetailModal` mobile chrome/focus/touch-target fixes.
- **PR #853 (`Roadmap: R677`)** — Loop 7 Batch 1: mobile action bars clipping, Demo Mode banner zoom wrapping, `ClearSavedDataModal` pinned chrome, and `AmberWarningBanner` stacking.
- **PR #852 (`Roadmap: R676`)** — Loop 6 Batch 4: retired `lazy-hub-cards`, extracted narrow leaf helpers, and tightened lazy chunk closure guards (Loop 6 now at 0 active tasks).
- **PR #851 (`Roadmap: R675`)** — Loop 6 Batch 3: Python Full Sync decoder speedups (`?v=93`).
- **PR #850 (`Roadmap: R674`)** — Loop 4: AI opt-out propagation, session correlation, and `429` alerts (Loop 4 now at 0 active tasks).
- **PR #849 (`Roadmap: R673`)** — Loop 6 Batch 2: shared snapshot read cache, shortlist/audit memoization, and virtualization.
- **PR #848 (`Roadmap: R672`)** — Loop 4: unified sub-tab and retention feature telemetry.
- **PR #846 (`Roadmap: R670`)** — Loop 6 Batch 1: UI main-thread stall fixes across Mentoring, League Report, Formation Ranker, and Hire Targets.
- **PR #845 (`Roadmap: R668`) / PR #843 (`Roadmap: R667`)** — Loop 4: import funnels, Save Library telemetry, return signals, Sentry scrubbing, and tab `sessionStorage` for PostHog.
- **PR #841 (`Roadmap: R665`) / PR #840 (`R664`) / PR #839 (`R663`) / PR #837 (`R661`)** — Loop 3: AI route guards, privacy/accuracy checks, Demo isolation, offline briefings, context budget, eval harness, and markdown parsing (Loop 3 now at 0 active tasks).
- **PR #836 (`Roadmap: R660`) / `R659` / `R658` / `R657`** — Loop 2: agreed deals fast scan, division fixtures, mentor market guards, watchlist diffs, shortlist eligibility, league projections, loans/trialists, staff employment, wide positions, and positive-age validation (Loop 2 now at 0 active tasks).

## Workflow & Handover Rules

1. **One PR at a time:** wait for CI checks and merge before starting the next PR to avoid merge conflicts and overlapping edits.
2. **Scope boundaries:** keep changes strictly inside each loop's scope (especially shared files like `server/prompts.ts`, `src/data/*`, `public/fm-save-mapper.py`, and `mobile` vs `desktop` viewports).
3. **Update this file in every PR:** remove completed tasks from the list below, update **Remaining Active Tasks**, add the PR under **Recent Merged PRs**, and advance **Next Roadmap Number** alongside `ROADMAP.md`.
4. **At every pause / end of chat:** state which tasks were completed, confirm `docs/active-handover.md` is updated on `main` (or the active PR), and remind the user that the next chat only needs:
   `Read docs/active-handover.md and run the next PR.`
5. **No manual setup noise:** do not include manual dashboard/secret setup steps unless something is actually broken.
6. **Governance note:** the 4 tasks under **Loop 14 — Improve Existing Loops** are workspace loop-governance changes (not app code PRs) and should be reviewed separately with the user.

---

## Remaining Tasks (37 Total)

### 1. Strengthen Offline & State Reliability — 0 remaining (completed in R652–R656)
*All offline, backup/restore, cross-tab sync, and import cancellation tasks are complete.*

### 2. Protect Save Parsing & Data Accuracy — 0 remaining (completed in R657–R660)
*All save parser accuracy, division fixtures, mentor market, watchlist diffs, and tactical/league calculation tasks are complete.*

### 3. Improve AI Analyst Quality — 0 remaining (completed in R661, R663–R665)
*All AI route guards, Demo data isolation, offline briefing stability, context accuracy, eval harness, and markdown formatting tasks are complete.*

### 4. Grow User Activation & Analytics — 0 remaining (completed in R667–R668, R672, R674)
*All telemetry privacy scrubbing, return signals, import funnels, Save Library analytics, AI opt-out, and 429 alerting tasks are complete.*

### 5. Maintain verified FM27 knowledge — 4 tasks
*Focus: Canonical FM27 roles, tactical instructions, recruitment rules, and save compatibility docs.*
1. **P2:** Save compatibility docs omit fmsave 0.21.0 gates
2. **P2:** Tactical audit and playbooks use stale FM24 instructions
3. **P2:** Pitch badges and planner miss canonical FM27 roles
4. **P2:** Recruitment helpers misapply FIFA U18 and England rules

### 6. Optimize System Performance — 0 remaining (completed in R670, R673, R675–R676)
*All UI main-thread stall fixes, snapshot read caching, virtualization, Python Full Sync decoder speedups, and bundle chunking optimizations are complete.*

### 7. Improve mobile experience — 0 remaining (completed in R677–R678, R680)
*All mobile action bars, drawers, modals, mentoring map targets, League All view widths, Matches analytics strip, Analyst chat, and shared 44px touch targets are complete.*

### 8. Refine product UI design — 4 tasks
*Focus: Desktop (1280x800) layout crowding, header clipping, and filter/card placement.*
1. **P2:** Shortlist hides filters and pushes cards below fold
2. **P2:** Squad Training crowds desktop layout and overlaps labels
3. **P2:** League Report crowds desktop chrome and duplicates CTAs
4. **P2:** Desktop header clips nav and drawer crowds CTAs

### 9. Maintain Product Excellence — 2 tasks
1. **P2:** Save Library hides removal impact and mislabels status
2. **P2:** Reopened targets and wage cap hints lack actions

### 10. Refine visual information hierarchy — 1 task
1. **P2:** New SVG charts bypass ResponsiveChartFrame and type floor

### 11. Achieve Competitor Parity — 5 tasks
*Focus: Read-only companion feature parity (respecting the no save-editor / no raw CA/PA rules).*
1. **P2:** No multi-variant set-piece editor vs Fm-Match-Lab
2. **P2:** Guessed squad tiers ignore TeamType vs FMSuperScout
3. **P2:** No former-player post-exit tracker vs mezzala
4. **P2:** No custom role attribute weights vs fm27-explorer
5. **P2:** No ball-zone pitch phase simulator vs half-space

### 12. Expand Test Coverage & QA — 7 tasks
*Note: Best run after feature/fix waves land so new tests cover the updated behavior.*
1. **P2:** Seeded browser E2E skips R596 to R605 workflows
2. **P2:** Twelve grandfathered React views lack interaction tests
3. **P2:** Core Python mapper stages lack unit tests
4. **P2:** Strict wall-clock budgets cause flaky test failures
5. **P2:** Coverage floors and baselines allow silent regressions
6. **P2:** Core hooks and validator leave recovery paths untested
7. **P2:** Browser E2E lacks recovery tests and drifts post-R640

### 13. Improve Code Health — 10 tasks
*Note: Best run last so dead-code and duplicate cleanup sweeps up anything left after the waves above.*
1. **P2:** Duplicated primary role resolution causes behavioral drift
2. **P2:** WebKit matrix script duplicates Chromium audit helpers
3. **P2:** Server routers duplicate body-parser error middleware
4. **P2:** Empty states duplicate import and sample buttons
5. **P2:** Duplicated mentoring trio scoring risks silent drift
6. **P2:** Seven files use deprecated React 19 APIs
7. **P2:** Save library and decode modules contain dead exports
8. **P2:** Seven UI components declare 18 unused props
9. **P3:** Legacy hasOwnProperty calls remain across 13 files
10. **P3:** Analytics and recruitment utilities contain unused exports

### 14. Improve Existing Loops — 4 tasks *(Workspace governance — requires user approval)*
1. **P1:** Unguarded auto-submit loops collide on core files
2. **P2:** Ten peer loop pairs lack scope boundaries
3. **P2:** Four loop metrics drift or cross boundaries
4. **P2:** Four loops show stale health after merges
