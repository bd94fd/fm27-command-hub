# FM27 Command Hub — Workspace Quota & Non-Negotiable Rules

1. **Follow `AGENTS.md` (single source of truth):** Read `ROADMAP.md` and `ARCHITECTURE.md` at task start; load `TOOLING-WATCHLIST.md` / `SKILLS-MAP.md` only when adding tools or skills, and invoke only **1–2 matching `fm27-*` skills**.
2. **Keep reads bounded (save quota):** Use `rg -n` before reading 40–120 line slices. Never read `public/fm-save-mapper.py`, `package-lock.json`, `dist/`, or fixtures wholesale. Batch independent reads in parallel.
3. **Iterate targeted, verify once:** Use `node --import tsx --test --test-reporter=./scripts/lib/quiet-test-reporter.mjs <file>` while iterating, then run `npm run verify:gate` once before pushing (add `-- --browser=ui` for screen changes, `-- --browser=save` for save/offline flows, `audit:security` + `licenses:check` on dependency changes). Never pass `--legacy-peer-deps` unless `npm install` hits `ERESOLVE`.
4. **Zero Fake Data & Zero Raw CA/PA:** Boot into `"Awaiting .fm Save"` with `--` KPIs; never expose raw numeric CA/PA or hidden attributes in UI, JSON, or AI prompts. Always explain "why" in plain UK football English.
5. **Ship cleanly:** Work on a feature branch, open a ready-for-review PR (`Roadmap: Rxx`), wait for green CI (`roadmap`, `verify`, `Vercel`), auto-merge via squash, and reply to Bobby in plain UK English without raw logs or code snippets.
