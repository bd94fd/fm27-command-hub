# Upstream fmsave watch

The Hub pins the `fmsave` decoder in three places:

- `Dockerfile`: native server decode.
- `public/fm-save-worker.js`: browser Pyodide decode.
- `.github/workflows/ci.yml`: real-save regression runner.

Run this before and during each roadmap item:

```bash
npm run check:fmsave
```

It prints the pinned versions, asks PyPI for the latest release and says whether the Hub is behind. CI also runs it as an informational step, so a new release is visible on every pull request without blocking unrelated work.

When a release is relevant:

1. Read the upstream release notes.
2. Bump the three pins together.
3. Decode one real save with the old and new version and compare player, staff, warnings and extraction-manifest output.
4. Run `npx tsc --noEmit && npm run lint && npm test && npm run build && npm run ui:audit`.
5. Update `docs/save-compatibility-matrix.md` with the tested fmsave version.

## 25 November 2026

- `fmsave 0.14.5` released.
- Fix: overflow when Pyodide reads season statistics from large saves.
- Hub pins moved from `0.14.4` to `0.14.5`.
- Verified against `auto_save_v03_.fm` (242 MB, FM27 27.0.1): same player UIDs, staff UIDs, warnings and extraction manifest as `0.14.4`. Decode time was 24.5 s in both runs.

## 27 November 2026

- `fmsave 0.14.6` released: fills blank tactic role labels for Advanced Playmaker and Channel Forward in possession, and Central Midfielder, Pressing Central Midfielder and Winger out of possession.
- Hub pins stay at `0.14.5`. The Hub's own role tables name all five of those roles, and the mapper prefers them, so the release changes nothing the app shows.
- Do not bump yet. Applying `public/fm_layout_patcher.py` against `0.14.6` raises `UnsupportedGameError: multiple SponsorChainLayout layouts fit the build and schema information for 'game_db'`, so the patcher needs a review against 0.14.6 before the pin moves.
- `0.14.6` still fails on the user's two FM27 builds, 27.0.1+2503222 and 27.1.0+2505117: `tactics()`, `selections()` and `set_pieces()` raise the `tactics_man` set-piece marker error, and `squad_planner()` raises the `humans` lead error. Both are what the patcher repairs.
- Widening `fm27_27_0_0.TACTICS.taker_markers` from three values to `(b, 5, 2)` for `b` in 1–63, with nothing else patched, makes all three tactic readers succeed on both saves: 15 tactics, 11 selections, 102 set pieces.
- Two bug reports are written and ready in `docs/upstream-fmsave-reports/`, with the trimmed `validate` output and no save file. They are not posted: the workspace credential can only write to this repository.

## 14 December 2026

- `fmsave 0.18.5` verified and pinned across `config/fmsave-release.json`, `Dockerfile`, `public/fm-save-worker.js`, and `.github/workflows/ci.yml`.
- Verified against FM27 `27.1.1` (`27.1.1+2511875`) and `27.1.0` (`27.1.0+2505117`) saves with 100% real-save fingerprint parity and zero warnings.
- Decoded `27.1.1+` / `fmsave 0.18.0+` fields verified end-to-end: `individualTrainingIntensity`, `weakerFootTraining`, `scoutingKnowledge`, `captaincy`, `boardObjectives` (`competition_objectives`), and plain-integer `1..20` facility grades.
- Added offline CI sync gate (`npm run check:fmsave:sync` via `scripts/check-fmsave-sync.mjs`) inside `npm run verify:gate` to prevent future drift between pins, compatibility matrix, knowledge base, and docs.

## 15 December 2026

- `fmsave 0.18.6` pinned across all active pin sites (`config/fmsave-release.json`, `Dockerfile`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`) with Python 3.14 aligned across CI and production.
- Extended `public/fm_layout_patcher.py` with native `27.2` layout routing (`27.2.0+2531741`, `27.2.1+2536568`, and dynamic `27.2.x` inheritance) plus 63-marker `TACTICS` patching, and adapted `_extract_club_season_stats_fast` in `public/fm-save-mapper.py` for `0.18.6`'s 3-argument `_decode` signature while keeping `0.18.5` compatibility (`?v=54`).
- Enforced `FM27_REQUIRE_FMSAVE=1` in CI `verify` and expanded `tests/python/test_fmsave_private_surface.py` to AST-scan both `public/fm-save-mapper.py` and `public/fm_layout_patcher.py` with `inspect.signature` checks.

## FM27 Steam Patch Watch & Knowledge Sync (R282)

- `npm run check:upstream` now also checks official FM27 Steam News announcements (`appid 4530370`) against `verifiedFm27Patch` in `config/fmsave-release.json` and validates every provenance URL in `src/data/fm27KnowledgeBase.ts`.
- Weekly automation (`.github/workflows/weekly-upstream-check.yml`) maintains dedicated open GitHub issues for `fmsave` drift, FM27 patch drift (`[Upstream Watch] FM27 patch drift detected`), and broken knowledge-base provenance URLs (`[Upstream Watch] Knowledge base provenance link failures`).
- To ingest an official FM27 patch or repair broken citations, invoke `.agents/skills/fm27-knowledge-sync/SKILL.md` and follow [docs/fm27-patch-ingestion-runbook.md](./fm27-patch-ingestion-runbook.md).
