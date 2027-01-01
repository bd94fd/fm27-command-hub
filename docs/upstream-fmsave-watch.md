# Upstream fmsave watch

The Hub pins the `fmsave` decoder (currently `0.26.4`) in `config/fmsave-release.json` and across seven active pin sites:

- `Dockerfile`: native server decode (`fmsave==0.26.4`).
- `requirements-fmsave.txt`: shared CI/release Python venv pin (`fmsave==0.26.4`).
- `public/fm-save-worker.js` (`FMSAVE_VERSION`): browser Pyodide decode version (`0.26.4`).
- `public/fm-save-worker.js` (`FMSAVE_WHEEL_URL` and `FMSAVE_WHEEL_SHA256`): direct PyPI wheel URL and integrity digest.
- `.github/workflows/ci.yml` (`verify` and `real-save-regression` jobs): CI Python contract, unit test, and real-save regression venvs (`-r requirements-fmsave.txt`).
- `.github/workflows/smoke-e2e.yml`: real-save E2E smoke runner (`-r requirements-fmsave.txt`).
- `.github/workflows/release.yml`: release build and verification venv (`-r requirements-fmsave.txt`).

Run these before and during each roadmap item:

```bash
npm run check:fmsave
npm run check:fmsave:sync
```

`npm run check:fmsave` prints all seven pinned sites, asks PyPI for the latest release, and reports whether the Hub is behind. `npm run check:fmsave:sync` verifies offline that `config/fmsave-release.json` (including `wheelSha256`), all seven pin sites, `FMSAVE_WHEEL_SHA256`, compatibility matrix, knowledge base, and docs agree with zero drift. CI runs `check:fmsave` as an informational step and `check:fmsave:sync` as a blocking gate inside `npm run verify:gate`.

When a release is relevant:

1. Read the upstream release notes and verify the wheel filename and SHA-256 digest from PyPI.
2. Bump `config/fmsave-release.json` (`fmsaveVersion`, `testedFmsaveRange`, `wheelFilename`, `wheelSha256`), all seven pin sites (including `requirements-fmsave.txt` plus `FMSAVE_VERSION`, `FMSAVE_WHEEL_URL`, and `FMSAVE_WHEEL_SHA256` in `public/fm-save-worker.js`), and the synced worker cache-buster query version (`?v=`).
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
- `fmsave 0.20.0` pinned across `config/fmsave-release.json` (wheel `fmsave-0.20.0-py3-none-any.whl`, SHA-256 `edec8cf0b5d2e37ea2e64e2df10790c51a08bb1607a20cc5af976dc66dfc99e1`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=79` (R514).
- Updated `_patched_find_club_layouts` in `public/fm_layout_patcher.py` to support `ClubLayouts.fallback` (`LayoutMatch`) introduced in `fmsave 0.19.0` and kept in `0.20.0` while preserving legacy `fallback_table` (`0.18.7`) compatibility, and added a post-patch `find_club_layouts` regression guard in `tests/python/test_fmsave_private_surface.py` across all verified FM27 builds plus synthetic `27.2.2+9999999`.

## 19 December 2026

- `fmsave 0.21.0` pinned across `config/fmsave-release.json` (wheel `fmsave-0.21.0-py3-none-any.whl`, SHA-256 `6dde712eaaed32b2cfdc034beac23dffd46342e8e2c44fbb6e93afc4fdd8ca64`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=86` and `PINNED_FMSAVE_VERSION` updated to `0.21.0` (R598).
- Verified private-surface contracts and FM27 `27.0.0`–`27.3.0` build compatibility cleanly under `FM27_REQUIRE_FMSAVE=1` with `fmsave 0.21.0` (additive `TeamType`/`TeamTableLayout` metadata, structured `UnknownBuildWarning` fields, and compact person boundary fixes) with no save-parser internal changes required.

## 22 December 2026

- `fmsave 0.22.0` pinned across `config/fmsave-release.json` (wheel `fmsave-0.22.0-py3-none-any.whl`, SHA-256 `78bee02be7eee46ec4ee01bfd69980d01c5b68939066a7a7dacf999b2ccb6cdf`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=95` and `PINNED_FMSAVE_VERSION` updated to `0.22.0` (R700).
- Verified private-surface contracts and FM27 `27.0.0`–`27.3.0` build compatibility cleanly under `FM27_REQUIRE_FMSAVE=1` with `fmsave 0.22.0` (additive `Save.reader_availability()`, FM27 current-season goalkeeper `clearances` fix, and verified `Team.{raw_max_age,max_age,name,short_name}` plus `27.2.1` `PlayerSeasonStats.{average_rating,clearances}`) with zero save-parser internal changes required.

## 23 December 2026

- `fmsave 0.24.0` pinned across `config/fmsave-release.json` (wheel `fmsave-0.24.0-py3-none-any.whl`, SHA-256 `16889c428524e3d8e2321662f1d2052d0c3d5def967f30d32e48aa1b227461b8`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=98` and `PINNED_FMSAVE_VERSION` updated to `0.24.0` (R734).
- Verified private-surface contracts (`tests/python/test_fmsave_private_surface.py`) and all 280 Python unit tests cleanly under `FM27_REQUIRE_FMSAVE=1` with `fmsave 0.24.0` (including `0.23.0` + `0.24.0` changes: `Save.reader_availability()` loan offer check, raw FM27 player fatigue, `27.2.1` GK `penalties_faced`/`penalties_saved` with GK tackles returning missing values, `SaveInfo.career_id`, `27.2.0`/`27.2.1` training weeks & mentoring groups after optional calendar extensions, and FM26 multiplayer manager scoping) with zero save-parser internal changes required.

## 25 December 2026

- `fmsave 0.25.0` pinned across `config/fmsave-release.json` (wheel `fmsave-0.25.0-py3-none-any.whl`, SHA-256 `06ef083a3e6ffef252d0da80ea730db837c6c2a452a9d22dffcaf71b629c3457`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=102` and `PINNED_FMSAVE_VERSION` updated to `0.25.0` (R803).
- Verified private-surface contracts (`tests/python/test_fmsave_private_surface.py`) cleanly under `FM27_REQUIRE_FMSAVE=1` with `fmsave 0.25.0` (additive `ContractOfferStatus` and `ContractChainEntry.offer_status` for future FM27 contracts, PR `#207`) with zero save-parser internal changes required; adapter adoption of `offer_status` is deferred to a separate follow-up.

## 28 December 2026

- `fmsave 0.26.0` pinned across `config/fmsave-release.json` (wheel `fmsave-0.26.0-py3-none-any.whl`, SHA-256 `a131e10d9d267d22f0da0faf394074a06d14797da46b08a284169160504860ae`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=107` and `PINNED_FMSAVE_VERSION` updated to `0.26.0`.
- Verified private-surface contracts (`tests/python/test_fmsave_private_surface.py`) and Python 3.14 tests cleanly under `FM27_REQUIRE_FMSAVE=1` with `fmsave 0.26.0` (additive `Player.retirement_announcement_date` & `Player.retirement_date` `#213`, `ValidationReport.field_status()`, and `__setstate__` pickle restoration fixes on `ContractChainEntry`/`Player`/`ScoutedPlayer`; zero `_layouts/` changes) with zero save-parser internal changes required.

## 29 December 2026

- `fmsave 0.26.1` pinned across `config/fmsave-release.json` (wheel `fmsave-0.26.1-py3-none-any.whl`, SHA-256 `e25155fb91517e45f5e4dcb64c9ebfd117d61f36dc66429d73bce22edf2ea9b7`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=109` and `PINNED_FMSAVE_VERSION` updated to `0.26.1`.
- Verified private-surface contracts (`tests/python/test_fmsave_private_surface.py`, 19/19) and Python 3.14.10 tests (314 passed, 1 skipped) cleanly under `FM27_REQUIRE_FMSAVE=1` with `fmsave 0.26.1` (restored FM27 `27.2.1+2536568` facility grades `#138`, submitted loan wage percentages `#142`, and individual training intensity `#151`; zero `_layouts/` changes) with zero save-parser internal changes required; unlocking the fast-extractor `27.2.1+2536568` gates in `public/fm_fmsave_adapter.py` subsequently landed in PR `#1136` (`?v=110`).
- `fmsave 0.26.2` pinned across `config/fmsave-release.json` (wheel `fmsave-0.26.2-py3-none-any.whl`, SHA-256 `260353f669d0d57740375b73fd4eee75f4952154d08ebcb26fa28ba15dd662b1`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=111` and `PINNED_FMSAVE_VERSION` updated to `0.26.2` (R925).
- Verified private-surface contracts (`tests/python/test_fmsave_private_surface.py`) and Python 3.14.10 tests cleanly under `FM27_REQUIRE_FMSAVE=1` with `fmsave 0.26.2` (`allow_calendar_variants` facility recovery for `27.2.0`/`27.2.1`, multi-header facility bounding fixes, `YouthRecruitment.FAIRLY_BASIC` (8) and `EXCELLENT` (17), and optional `SeasonStatsLayout.goalkeeper_xg_offsets` with nullable `expected_goals_prevented` on `27.2.1`) with zero save-parser internal changes required, and aligned FM27 `27.2.1` build-gate catalogs/docs/KB/tests with `fmsave 0.26.2` and live `main` adapter behavior.

## 30 December 2026

- `fmsave 0.26.3` pinned across `config/fmsave-release.json` (wheel `fmsave-0.26.3-py3-none-any.whl`, SHA-256 `94ef75a915093935dc8b4aeca68e8e03ab1863a2b13a0089804f3c93857a26d6`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=113` and `PINNED_FMSAVE_VERSION` updated to `0.26.3` (R931).
- Forwarded `table_row_count` and `record_spans` on `_MiniClubs` in `public/fm_fmsave_adapter.py` so `fmsave 0.26.3` fast-path facility grade decoding (`#138`) passes cleanly across FM27 `27.2.0` and `27.2.1` under `FM27_REQUIRE_FMSAVE=1`.

## 31 December 2026

- `fmsave 0.26.4` pinned across `config/fmsave-release.json` (wheel `fmsave-0.26.4-py3-none-any.whl`, SHA-256 `448bada2263995b5865895da3dc90b69c16c51c8313da9e8e5190e7aad0d34c6`) and all seven active pin sites (`Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js` `FMSAVE_VERSION` + `FMSAVE_WHEEL_URL` + `FMSAVE_WHEEL_SHA256`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, and `.github/workflows/release.yml`), with worker Python cache-busters bumped to `?v=114` and `PINNED_FMSAVE_VERSION` updated to `0.26.4` (R965).
- Verified private-surface contracts (`tests/python/test_fmsave_private_surface.py`) and Python unit tests cleanly under `FM27_REQUIRE_FMSAVE=1` with `fmsave 0.26.4` (restoring missing training and youth facility grades for FM27 `27.2.0` and `27.2.1` clubs, `#138`, plus `AcademyCoaching.BASIC` and `YouthRecruitment.LIMITED` enum labels; zero `_layouts/` changes) with zero changes required to `public/fm_fmsave_adapter.py` or `public/fm_layout_patcher.py`.

## FM27 Steam Patch Watch & Knowledge Sync (R282)

- `npm run check:upstream` checks official FM27 Steam News announcements (`appid 4530370`) against `verifiedFm27Patch` in `config/fmsave-release.json`, while `npm run check:kb-sources` validates every provenance URL in `src/data/fm27KnowledgeBase.ts`.
- Weekly automation (`.github/workflows/weekly-upstream-check.yml`) maintains dedicated open GitHub issues for `fmsave` drift, FM27 patch drift (`[Upstream Watch] FM27 patch drift detected`), and broken knowledge-base provenance URLs (`[Upstream Watch] Knowledge Base citation link failures detected`).
- To ingest an official FM27 patch or repair broken citations, invoke `.agents/skills/fm27-knowledge-sync/SKILL.md` and follow [docs/fm27-patch-ingestion-runbook.md](./fm27-patch-ingestion-runbook.md).
