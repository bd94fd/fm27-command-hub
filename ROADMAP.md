# FM27 Command Hub roadmap

Last updated: 13 December 2026 · Status: active
Archived roadmaps:
- [docs/roadmap-2026-12-13.md](./docs/roadmap-2026-12-13.md) (Waves 29–30, `R153`–`R159`)
- [docs/roadmap-2026-12-06.md](./docs/roadmap-2026-12-06.md) (Waves 1–28, `R54`–`R152`)
- [docs/roadmap-2026-11-28.md](./docs/roadmap-2026-11-28.md) (`R01`–`R53` baseline)

## Rules

- One roadmap item per Go (or one scoped wave); finish and verify before moving on.
- Every item gets a matching test, plus a real-save browser check when touching save data or layout.
- Mobile changes cut scroll without hiding data behind unmarked controls.
- Read-only share links remain club summaries; never commit `.fm` saves, decoded payloads, screenshots, `__pycache__/`, or build output.
- **Bug terms:** **P0** crash/data loss/broken boot; **P1** wrong result or screen/Analyst disagreement; **P2** layout, scroll, wording, or minor visual fault.

## Current baseline (13 December 2026)

- **Save decoder:** `fmsave==0.18.4` in Docker `/opt/fmsave-venv` and browser Pyodide `314.0.8` (`?v=45`).
- **Tests & coverage:** `1,243+` TypeScript tests + `81` Python tests (`92%` lines, `79%` branches, `89%` functions floors).
- **App shell:** Six sections (`Hub & Analyst`, `Squad`, `Tactics & Corners`, `Transfers`, `Matches`, `Staff`); 4-world mobile strip (`Today · Matchday · Squad · Transfers` + header `Ask`) verified at `390×844`, `412×915`, and `448×998`.

## Deferred trust items (only when explicitly requested)

| ID | Item | Status / Note | Effort |
| --- | --- | --- | --- |
| R60 | Second-club real-save coverage | Deferred — needs second-club `.fm` file & self-hosted runner (`FM27_REAL_SAVE_DIR`). | M |
| R62 | Manual screen-reader pass | Deferred — requires hands-on TalkBack/VoiceOver walk (`a11y:audit` covers WCAG 2.2 AA). | M |
| R63 | Real-phone offline proof | Deferred — requires physical Android PWA offline check (`offline:check` covers Chromium). | M |

## Status

- **R160** — Done. Deep space reclaim & Neon medium-thinking quota diet: pruned 22 unused generic skills from `.agents/skills/` (`3.4 MB → 196 KB`, `30 → 8` indexed skills); archived `R153`–`R159` to `docs/roadmap-2026-12-13.md` and trimmed `ROADMAP.md`, `ARCHITECTURE.md`, `AGENTS.md`, and `.agent/rules/*.md` (`35.9 KB → ~18 KB` always-loaded context); extended `vite.config.ts` `compact-dist-python` with AST-verified type-annotation stripping (`dist/*.py` `-11.4 KB`) and added build-time `esbuild` minification of `dist/fm-save-worker.js` (`-7.8 KB`), leaving `public/` source files and `?v=45` untouched; verified with `verify:gate`, real-save regression, and `smoke:e2e`.
- **Next up:** Select the next item with Bobby (recommended: **R161**; excluding `R60`, `R62`, and `R63`).
