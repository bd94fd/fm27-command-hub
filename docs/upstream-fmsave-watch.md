# Upstream fmsave watch

The Hub pins the `fmsave` decoder (currently `0.18.7`) in `config/fmsave-release.json` and across six active pin sites:

- `Dockerfile`: native server decode (`fmsave==0.18.7`).
- `public/fm-save-worker.js`: browser Pyodide decode (`FMSAVE_VERSION`, `FMSAVE_WHEEL_URL`, and `FMSAVE_WHEEL_SHA256`).
- `.github/workflows/ci.yml` (`verify` job): CI Python contract and unit test venv.
- `.github/workflows/ci.yml` (`real-save-regression` job): real-save regression runner.
- `.github/workflows/smoke-e2e.yml`: real-save E2E smoke runner.
- `.github/workflows/release.yml`: release build and verification venv.

Run these before and during each roadmap item:

```bash
npm run check:fmsave
npm run check:fmsave:sync
```

`npm run check:fmsave` prints all six pinned sites, asks PyPI for the latest release, and reports whether the Hub is behind. `npm run check:fmsave:sync` verifies offline that `config/fmsave-release.json` (including `wheelSha256`), all six pin sites, `FMSAVE_WHEEL_SHA256`, compatibility matrix, knowledge base, and docs agree with zero drift. CI runs `check:fmsave` as an informational step and `check:fmsave:sync` as a blocking gate inside `npm run verify:gate`.

When a release is relevant:

1. Read the upstream release notes and verify the wheel filename and SHA-256 digest from PyPI.
2. Bump `config/fmsave-release.json` (`fmsaveVersion`, `testedFmsaveRange`, `wheelFilename`, `wheelSha256`), all six pin sites (including `FMSAVE_WHEEL_URL` and `FMSAVE_WHEEL_SHA256` in `public/fm-save-worker.js`), and the synced worker cache-buster query version (`?v=`).
3. Run `npm run check:fmsave:sync` and `FM27_REQUIRE_FMSAVE=1 /tmp/fmsave-venv/bin/python3 scripts/run-python-tests.py -v` to confirm zero pin drift and private-surface signature parity.
4. Decode one real save with the old and new version and compare player, staff, warnings, and extraction-manifest output.
5. Run `npm run verify:gate -- --browser=browser-e2e` and update `docs/save-compatibility-matrix.md` and this log with the tested `fmsave` version.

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

## 18 December 2026

- `fmsave 0.18.7` pinned across `config/fmsave-release.json` (wheel `fmsave-0.18.7-py3-none-any.whl`, SHA-256 `1669584535fef8580c0d416f8e5940d75f022fd7c50475ca7c9914526eddd4f3`) and all six active pin sites (`Dockerfile`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml` `verify` and `real-save-regression`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=74`.
- Updated `_patched_fm27_manager_humans_layout` in `public/fm_layout_patcher.py` to accept and forward `*args, **kwargs` so `fmsave 0.18.7`'s keyword-only `additional_builds` parameter works without `TypeError` on FM27 `27.2.1+2536568` while preserving `0.18.6` compatibility.
- Expanded `tests/python/test_fmsave_private_surface.py` to assert both positional and keyword-only parameter contracts on all monkey-patched targets (including `additional_builds` on `Save._fm27_manager_humans_layout`) plus a post-patch regression test.
- Added `!patchError`-guarded auto-close for `[Upstream Watch] FM27 patch drift detected` issues in `.github/workflows/weekly-upstream-check.yml` and dynamic pin-site counting in `scripts/check-upstream.mjs`.

## FM27 Steam Patch Watch & Knowledge Sync (R282)

- `npm run check:upstream` now also checks official FM27 Steam News announcements (`appid 4530370`) against `verifiedFm27Patch` in `config/fmsave-release.json` and validates every provenance URL in `src/data/fm27KnowledgeBase.ts`.
- Weekly automation (`.github/workflows/weekly-upstream-check.yml`) maintains dedicated open GitHub issues for `fmsave` drift, FM27 patch drift (`[Upstream Watch] FM27 patch drift detected`), and broken knowledge-base provenance URLs (`[Upstream Watch] Knowledge base provenance link failures`).
- To ingest an official FM27 patch or repair broken citations, invoke `.agents/skills/fm27-knowledge-sync/SKILL.md` and follow [docs/fm27-patch-ingestion-runbook.md](./fm27-patch-ingestion-runbook.md).
