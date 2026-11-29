# FM27 Decoder Research Findings (Wave 11: R97–R100)

Date: 29 November 2026
Roadmap: R97, R98, R99, R100
Status: Complete — feeds Wave 12 (**R101–R104**)

This report consolidates measured evidence from all four decoder research tracks on `auto_save.fm` (252.3 MB, FM27 `27.1.0+2505117`, SHA-256 `5d2a264e...`) running `fmsave 0.14.9` and Pyodide `314.0.8`.

---

## 1. Track 1 (R97): Phone-First Pyodide Speed, Cold-Boot Caching & Memory

Full stage tables live in [`docs/decode-stage-profiling.md`](./decode-stage-profiling.md#browser-pyodide-stage-profile-r97).

### Measured Baseline (Mobile-Emulated Chrome `412×915`, Zero-Copy `WORKERFS`)
- **Full tab ready:** **85.25 s** (Hydration + React state + render = **78 ms**).
- **Cold-boot overhead:** **15.75 s** (`11.40 s` Pyodide WASM boot + `4.35 s` `micropip.install('fmsave==0.14.9')`).
- **Save fingerprint (`fingerprintMs`):** **4.35–8.76 s** hashing 264.5 MB in 4 MB chunks (`src/utils/saveFileFingerprint.ts`).
- **Python WASM decode:** **74.63 s**, dominated by three stages (**70.5% / 52.6 s**): `step_1_open` (20.9 s), `step_2_players` (16.4 s), and `step_5_fixtures` (15.3 s).
- **5× `emitCheckpoint()` calls:** **~2.44 s** combined (`step_snapshot_payload` + `JSON.parse` + `postMessage` + `gc.collect()`).

### Key Findings & Decisions
1. **Workbox `CacheFirst` for direct `fmsave` wheel URL (Adopt — R101):** `vite.config.ts` caches `cdn.jsdelivr.net/pyodide/` via `CacheFirst`, but has **no cache route** for `pypi.org` or `files.pythonhosted.org`. `fmsave-0.14.9-py3-none-any.whl` is only **537 KB** with **zero runtime dependencies on Python 3.14**. Installing directly from the pinned `files.pythonhosted.org` wheel URL + adding a Workbox `CacheFirst` route for `https://files.pythonhosted.org/` adds **0 KB** to `dist/` (preserving the 3.05 MB budget), skips the PyPI JSON lookup, cuts warm/offline `Init 2/2` from 4.35 s to < 0.5 s, and prevents cold-boot `Failed to fetch` failures.
2. **Parallel Fingerprint + Worker Warmup (Adopt — R101):** Keep full-file chained SHA-256 (required by `saveFileFingerprint.test.ts`), but overlap `computeSaveFileFingerprint` with `worker.warmup()` so cold-boot Pyodide initialization runs in parallel rather than waiting serially.
3. **Checkpoint Trim 5 → 2 (Adopt — R101):** Keep `stage_1_squad` (fast first paint) and `stage_4_fixtures_league` (safety net before final stats), dropping `stage_2_club_core`, `stage_3_club_ops`, and `stage_4_player_stats` to save ~1.7 s and reduce WASM GC pauses.
4. **Physical phone proof:** Emulated Linux Chrome is a proxy only; real Android phone measurement stays tracked under **R63**.

---

## 2. Track 2 (R98): Field-Coverage & Live Analyst Parity Gaps

Full re-baseline numbers live in [`docs/decoder-field-coverage.md`](./decoder-field-coverage.md#fmsave-0149-re-baseline-r98--29-november-2026).

### Actionable Mapper Bugs Found (Queued as R102)
- **Qualitative Scout Badges (`_extract_reliability_badges`, `public/fm-save-mapper.py:1003`):** Never checks `p.attributes`, where `fmsave 0.14.9` stores `consistency`, `important_matches`, `injury_proneness`, and `versatility`. Fixing this unlocks genuine FM27 qualitative Scout Badges while strictly preserving **zero raw CA/PA and zero raw hidden integers**.
- **Division Benchmarks (`step_3_3_secondary_ops`, `public/fm-save-mapper.py:6576`):** Checks non-existent `Club.division_id`/`league_id`/`competition_id` and blocks its `league_tables()` fallback whenever `game_db_cm` is open (always true in Stage 3).

### Confirmed Upstream `fmsave 0.14.9` Schema Limits (Do Not Hack / Invent)
- `Player`: no `shirt_number` or `morale`.
- `ClubFacilities`: `corporate_facilities` only (no training or youth facility levels).
- `CompetitionRules`: no `max_squad_size`, `matchday_subs_limit`, or `max_foreign_players`.
- `Save`: no `board_confidence`, `supporter_confidence`, `board_objectives`, or `promises`.

### Untapped `fmsave 0.14.9` Fields & Live Analyst Parity (Queued as R103)
- **Already decoded, not yet in live Analyst:** `training` (`calendar`, `scheduleLibrary`) and full `playedMatches` stats (`possession`, `passCompletion`, `shotsFor/Against`, `cccFor/Against` — present on 15/15 matches).
- **Available in `fmsave 0.14.9`, not yet extracted:**
  - `Player`: `home_grown_club_uids`, `home_grown_nation_ids`, `club_join_date` (squad registration & loyalty).
  - `PlayerSeasonStats`: `expected_goals_prevented`, `saves_held`/`saves_parried`/`saves_tipped` (authentic GK analytics), `clear_cut_chances_created`, `pressures_attempted`/`completed`, `mistakes_leading_to_goal`.
  - `TeamMatchStats`: `non_penalty_expected_goals`, `final_third_passes`, `progressive_passes`, `woodwork`, `corners`.
  - `LeagueTableRow`: `home`/`away`/`first_half`/`second_half` splits.
  - `Stadium` (`save.stadiums()`): capacity & pitch dimensions; `Club.parent_club_name` (true parent club link); `Save.staff_candidates()` (hireable staff pool for the R91 Backroom Action Plan).

---

## 3. Track 3 (R99): Upstream `fmsave` & FM27 Ecosystem Audit

### `rhiever/fmsave` (`0.14.9` & Open Issues)
- **Pinned `0.14.9` is latest on PyPI** (released 29 Nov 2026). Commit `455c4be` added cached-player `game_db` decompression skipping for season stats/history and incremental column packing in `docs/app/reader.py`.
- **Runtime overlays still required on `0.14.9` (`auto_save.fm`, `27.1.0+2505117`):**
  - `tactics_set_piece` (`patched`), `club_table` (`patched` — upstream `#107`), `squad_planner` (`1 fallback`), `managed_club` (`1 fallback`), `scouting_budget` (`1 fallback`). All 5 overlays in `public/fm_layout_patcher.py` remain necessary until upstream merges fixes.
- **Open upstream issues to watch via `npm run check:upstream`:** `#107` (27.1.0 club table +5 byte finance tail), `#127` (coach training assignments), `#129` (high-UID `"?"` player names), `#133` (27.1.1 sponsorship validation).

### FM27 Ecosystem Watchlist — Adopt / Defer / Reject

| Repository | Finding | Verdict | Reason / Guardrail |
| --- | --- | --- | --- |
| `rhiever/fmsave` | Core `.fm` decoder (`0.14.9`); active upstream fixes and memory wins. | **Adopt** | Primary dependency; keep weekly `check:upstream` cadence and verify overlays on each release. |
| `barak14/fm-editor` | Rust live-memory editor with detailed FM27 contract/type byte docs (`docs/fm27/memory-layout.md`). | **Defer (Docs Ref Only)** | Useful read-only reference if a future FM27 patch shifts contract fields; **strictly reject** any memory reading/writing. |
| `mavarobli/FMSuperScout` | Desktop scouting tool reading live game/save data with raw CA/PA and hidden attributes. | **Reject (UX Ref Only)** | Violates our **Zero Raw CA/PA** rule; keep as UX presentation reference only. |
| `PolygonPhaseAbyss/fm27-contract-hunter-2026` | Read-only Python save reader for expiring contracts & youngsters. | **Defer (Ref Only)** | Our `Transfers → Expiring Soon` + `fmsave` contract reader already exceeds its scope. |
| `caiograco289/Fm-Match-Lab` | macOS match-engine simulator & `.fmf` parser (`docs/RESEARCH.md`). | **Defer (Ref Only)** | Useful reference for tactical/match-engine research; not a `.fm` save decoder. |

---

## 4. Track 4 (R100): Patch Resilience, Layout Caching & Mapper Maintainability

1. **Per-build layout-base caching (Adopt — R104):** Persist `{ build, layoutBase }` in `src/utils/fm27BuildMemory.ts` (and pass through to `fm_layout_patcher.py` / `--layout-base`) so future or older FM27 builds never pay a ~25 s double-decode trial after the first successful decode.
2. **Stale alias cleanup (Adopt — R104):** Clean up the 18 stale payload aliases in lockstep across `public/fm-save-mapper.py`, `src/types/fmSave.ts`, and `src/utils/decoderFieldCoverage.ts` (`squadPlanner[].positionCode` type declaration, duplicate `meta.fastSync`, 5 legacy flat staff ratings, and snake_case `SponsorshipDeal` / `JobVacancyEntry` normalisation boundaries).
3. **Mapper file structure (~10,186 LOC):** **Keep `public/fm-save-mapper.py` as a single file for Pyodide.** Splitting into 8–10 Python modules would add multiple mobile HTTP fetches on cold boot and complicate `?v=N` cache-busting without improving WASM decode speed. Instead, maintain clean internal section boundaries and trim dead/duplicate aliases.
