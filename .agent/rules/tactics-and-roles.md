---
trigger: glob
globs: "src/data/fm27Roles.json, src/utils/bestXiSolver.ts, src/utils/dualPhaseRoleEngine.ts, src/utils/transferAudit.ts, src/utils/tacticalAnalystContext.ts, src/utils/squadViewHelpers.ts, src/utils/cardIntelligenceEngine.ts, server/prompts.ts"
---

# FM27 Tactics, Roles & Cross-Screen Consistency

- **FM27 IP + OOP Roles:** Use `src/data/fm27Roles.json` only; never output retired FM24 duties (*Defend/Support/Attack*) or roles (*Mezzala, Enganche, Trequartista, Carrilero, Raumdeuter, Segundo Volante*).
- **Consistency & Defaults:** Tactics opens on Last Match XI (switchable to Best XI / Rotated XI). War Room, Best/Rotated XI, Transfers depth/advice, Set Pieces, and Analyst must agree from one deterministic context.
- **Selection Laws:** Enforce `PosFam` (1–20) gate and `ST`↔`STC` aliasing. `Surplus` / `Sell / Transfer List` take `-22` penalty and must not start when active cover exists; `Promote to Backup (DO NOT LOAN OUT)` youth must never be recommended for loan.
- **Stats & UX:** Lead fitness with Durability over volatile condition; cite Apps, Minutes, Goals/xG, Assists/xA, Avg Rating (never rating alone). Keep Squad presets, mobile cards, Player Cards + PNG export, Youth Radar, Wake Lock, Cmd+K, and Error Boundaries.
