---
trigger: glob
globs: "public/*.py, public/fm-save-worker.js, server/routes/fmDecodeRoutes.ts, src/workers/**, src/services/fmSaveReader.ts, src/utils/fmSaveHydrator.ts"
---

# FM27 `.fm` Save Parser & Hydration Guardrails

- **Pyodide 3.14 + `WORKERFS`:** Use native `compression.zstd` (never `backports.zstd`), zero-copy `WORKERFS`, unlink `BUFFER_TMP` in `finally`, refuse ArrayBuffers > 64 MB on MEMFS.
- **Peak-RAM Hygiene:** Share one `game_db` borrow across Steps 2–3; never open `span` while `game_db_cm` is open; scope to `club_uid=managed_club_uid`; call `_evict_finished_*` + `gc.collect()` between stages; destroy PyProxies.
- **Zero Double-Parsing:** `_finalize_payload_dict()` scrubs once; CLI streams `json.dump`; `fmDecodeRoutes.ts` stores `rawPayloadJson` and clears buffers on error; clear `_STATE["player_match_stats_raw"]`/`_STATE["players_fast_decoded"]` in `step_close()`; reset telemetry in `step_open()`.
- **Mobile Defaults & Cache Buster (`?v=46`):** Default to Full Sync on mobile, keep hidden-tab watchdog, 20s fixtures cap, `fmsave 0.18.4` (`0.14.4+` compat), `507` OOM fallback, and `fm_layout_patcher.py`. On mapper/worker edits, bump `WORKER_CACHE_BUSTER` + `MAPPER_CACHE_BUSTER` and every synced `?v=` reference + `decoderCacheBuster.test.ts` hashes.
- **Competitive Stats, Values & Bans:** Strip friendlies/reserves/youth/international rows from current-season stats, Last-5, and career history (filter from 1 July). When `squadHasSeasonStats` is true, 0-app players stay `0`/`null`. Distinguish `£0` from unknown transfer value; hydrate `activeInjuries` as `Injured`; uppercase `positionRatings` keys; track bans per competition (`[CUP-BAN-ONLY]`).
