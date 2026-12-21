# Active Handover Tracker

Persistent queue of remaining work across all 14 loops so new chats never lose track of progress or remaining tasks.

## Live Status

- **Repository:** `bd94fd/fm27-command-hub` (default branch `main`)
- **Remaining Active Tasks:** **91** across **14 loops** (4 loops already at 0 active tasks: Ensure Web Accessibility, Strengthen CI/CD Best Practices, Synchronize linked repositories, and Harden Application Security)
- **Next Roadmap Number:** **`Roadmap: R656`** (always verify the latest `Roadmap: R<N>` on `main` and check `gh pr list --state open` before opening a PR)
- **Recommended Next Batch (`R656`):** Complete the remaining **5 tasks** in **Loop 1 — Strengthen Offline & State Reliability** (bringing Loop 1 to 0 active tasks).

### Recent Merged PRs

- **PR #828 (`Roadmap: R652`)** — Loop 1 P1s 1–3: Save Library career switch isolation, Save Library freshness on imports/restores/clears, and restoring real saved campaign on scouting shortlist import in Demo Mode.
- **PR #829 (`Roadmap: R653`)** — Loop 1 P2s 4–6: Protect actively used careers from save cache eviction, preserve real save data when importing from Demo Mode, and make `Reload View` retry transient lazy-chunk failures (also archived `R611`–`R634` into `docs/roadmap-2026-12-21.md`).
- **PR #830 (`Roadmap: R654`)** — Additional offline reliability hardening: Save Library missing/corrupt entry recovery, PWA offline update-check cooldown & reload fallback, autosave failure alert reset after reload/sync, and `BroadcastChannel` self-healing.
- **PR #831 (`Roadmap: R655`)** — Added this tracked `docs/active-handover.md` queue.

## Workflow & Handover Rules

1. **One PR at a time:** wait for CI checks and merge before starting the next PR to avoid merge conflicts and overlapping edits.
2. **Scope boundaries:** keep changes strictly inside each loop's scope (especially shared files like `server/prompts.ts`, `src/data/*`, `public/fm-save-mapper.py`, and `mobile` vs `desktop` viewports).
3. **Update this file in every PR:** remove completed tasks from the list below, update **Remaining Active Tasks**, add the PR under **Recent Merged PRs**, and advance **Next Roadmap Number** alongside `ROADMAP.md`.
4. **At every pause / end of chat:** state which tasks were completed, confirm `docs/active-handover.md` is updated on `main` (or the active PR), and remind the user that the next chat only needs:
   `Read docs/active-handover.md and run the next PR.`
5. **No manual setup noise:** do not include manual dashboard/secret setup steps unless something is actually broken.
6. **Governance note:** the 4 tasks under **Loop 14 — Improve Existing Loops** are workspace loop-governance changes (not app code PRs) and should be reviewed separately with the user.

---

## Remaining Tasks (91 Total)

### 1. Strengthen Offline & State Reliability — 5 remaining (items 1–6 done in R652–R653)
*Focus: Demo export/restore storage gaps, cross-tab sync, and import cancellation races.*
1. **P2:** Backup restore and Demo export have storage gaps
2. **P2:** Cross-tab sync leaves autosave paused after partial recovery
3. **P2:** Superseded FM save drop corrupts active import state
4. **P2:** Cancelled interim checkpoints apply after lazy runtime load
5. **P3:** Storage event fallback drops cross-tab campaign rollbacks

### 2. Protect Save Parsing & Data Accuracy — 10 tasks
*Focus: Save parser accuracy, division fixtures, mentor market, watchlist diffs, and tactical/league calculations.*
1. **P1:** Agreed deals scan triggers full database decode
2. **P1:** Division fixture extraction fails on real saves
3. **P1:** Mentor market recommends invalid fees, goalkeepers, and personalities
4. **P1:** Watchlist and recheck diffs emit false alerts
5. **P2:** Shortlist eligibility and bid realism mishandle missing fields
6. **P2:** League projections distort odds, zones, and trajectories
7. **P2:** Player cards and awards miscount trialists and loans
8. **P2:** Parser mislabels unknown staff and drops loanee history
9. **P2:** Tactical diagnostics and role matcher misread wide positions
10. **P2:** Unknown ages misclassify senior players as youth

### 3. Improve AI Analyst Quality — 7 tasks
*Focus: AI route guards, Demo data isolation, offline briefing stability, context accuracy, and markdown formatting.*
1. **P1:** AI routes skip contract, privacy, and currency guards
2. **P1:** Privacy and FM27 accuracy checks leak and misfire
3. **P1:** Analyst dispatch leaks Demo data and corrupts clubs
4. **P2:** Offline briefings crash, misroute queries, and corrupt lineups
5. **P2:** Analyst context shrinks squads, crashes, and fabricates figures
6. **P2:** Analyst eval harness skips screenshots and structured checks
7. **P3:** Analyst markdown leaks asterisks, punctuation, and broken tables

### 4. Grow User Activation & Analytics — 8 tasks
*Focus: Privacy scrubbing on performance telemetry, Demo return signals, and missing funnel/error tracking.*
1. **P1:** Demo mode imports discard saved return signals
2. **P1:** Sentry performance transactions bypass privacy scrubber
3. **P2:** Import funnels miss non-onboarding flows and entry points
4. **P2:** Page reloads inflate sessions and split funnels
5. **P2:** Retention features and core sub-tabs lack telemetry
6. **P2:** Save Library lacks analytics and error reporting
7. **P2:** Server AI telemetry lacks opt-out and 429 alerts
8. **P2:** Unsupported and FMF file drops emit no telemetry

### 5. Maintain verified FM27 knowledge — 4 tasks
*Focus: Canonical FM27 roles, tactical instructions, recruitment rules, and save compatibility docs.*
1. **P2:** Save compatibility docs omit fmsave 0.21.0 gates
2. **P2:** Tactical audit and playbooks use stale FM24 instructions
3. **P2:** Pitch badges and planner miss canonical FM27 roles
4. **P2:** Recruitment helpers misapply FIFA U18 and England rules

### 6. Optimize System Performance — 12 tasks
*Focus: Bundle splitting, avoiding redundant save decompression/snapshot reads, and main-thread responsiveness.*
1. **P2:** Mentor market finder stalls typing and mobile load
2. **P2:** League Report blocks opening with unused simulations
3. **P2:** Multiple views repeatedly read all cached snapshots
4. **P2:** Formation ranker computes unused B-team lineups
5. **P2:** Full Sync scans all save tables for vacancies
6. **P2:** Single chunk couples nine lazy Hub cards
7. **P2:** Shortlist Show All creates unbounded DOM and observers
8. **P2:** Overlays and Analyst bypass shortlist evaluation cache
9. **P2:** Staff market scan decodes all staff records unfiltered
10. **P2:** Full Sync re-decompresses game_db after releasing it
11. **P2:** Narrow helper imports bloat lazy workspace bundles
12. **P3:** Hire Targets search rescores candidates on keystroke

### 7. Improve mobile experience — 12 tasks
*Focus: 44px touch targets, clipping/overflow on 390px/320px/landscape viewports, and mobile drawers/modals.*
1. **P2:** Mobile action bars clip buttons off-screen
2. **P2:** Save Library drawer collapses career list on mobile
3. **P2:** Mentoring map shrinks touch targets and clips toggle
4. **P2:** Demo Mode banner clips Exit Demo at 200%
5. **P2:** Backup restore modal hides title on mobile
6. **P2:** Mobile controls drop below 44px across seven views
7. **P2:** Rival squad drawer collapses roster on mobile
8. **P2:** Matches analytics strip shows 32px button in landscape
9. **P2:** League table All view hides mobile stats
10. **P2:** Detail modals clip popovers and shrink mobile targets
11. **P2:** Clear modal and recovery banner clip on mobile
12. **P2:** Analyst chat buttons render at 36px on mobile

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
