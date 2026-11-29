# Decode stage profiling (R14)

Date: 26 November 2026
Status: profiled in a mobile Chromium proxy; physical Android and installed-PWA confirmation still required

R14 splits the save load into upload, native decode, JSON transfer, hydration and render, then splits the decoder into its own stages. It does not optimise anything. The goal is to show where the wait actually is.

## Environment

| Item | Value |
| --- | --- |
| Host | Linux container, headless Chromium from `/usr/bin/chromium` |
| Device profile | Playwright Pixel 7 emulation (412 × 915 CSS px, touch, Android user agent) |
| Server | Local Hub on `http://localhost:3000` |
| Decoder | Python 3.13.15 + `fmsave` 0.14.5 |
| Network | Loopback |
| Saves | `auto_save.fm` 252.3 MB, `last_save_overwrite_backup.fm` 251.2 MB, `auto_save_v03_.fm` 242.0 MB |
| Mode | Full Sync, one cold import and one warm reload per save |

This is the same proxy as the R05 baseline, not a physical Android or installed-PWA run.

## Whole-load stages

All values are milliseconds from the start of the import.

| Save | Upload | Decode | Transfer | Hydrate | Render | First useful screen | Full ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `auto_save.fm` | 4,333 | 21,737 | 12 | 65 | 47 | 16,480 | 26,640 |
| `last_save_overwrite_backup.fm` | 4,290 | 21,713 | 5 | 49 | 50 | 16,432 | 26,610 |
| `auto_save_v03_.fm` | 4,284 | 55,421 | 6 | 49 | 46 | 16,419 | 60,240 |

- Decode dominates by a wide margin. Transfer, hydration and render together are under 130 ms.
- The interim checkpoint still gives Squad, Staff and Tactics at about 16.4 s on all three saves.
- The slow save spends an extra 33.7 s in decode. That is the only real target.

## Decoder stages

These are the timings the Python decoder records itself. The table shows the largest stages.

| Stage | `auto_save.fm` | `last_save_overwrite_backup.fm` | `auto_save_v03_.fm` |
| --- | ---: | ---: | ---: |
| Open save | 3,834 | 3,879 | 3,851 |
| Players & attributes | 4,986 | 4,958 | 4,880 |
| Fixtures & results | 5,247 | 5,297 | 4,779 |
| League table | 240 | 232 | **7,411** |
| Staff | 1,019 | 993 | 993 |
| Season stats | 939 | 947 | 856 |
| Player season history | 508 | 518 | 474 |
| Market scan | 497 | 495 | 505 |
| Team match stats | 459 | 486 | 447 |
| All other stages | 716 | 693 | 712 |
| Decoder total | 18,445 | 18,498 | 24,908 |

The slow save's league-table read is 7.4 s instead of about 0.24 s. That explains 7.2 s of its extra time, but not the full 33.7 s.

## The missing time is layout auto-trial

The server process runs longer than the decoder's own stage timer:

| Save | Server job total | Decoder measured | Difference |
| --- | ---: | ---: | ---: |
| `auto_save.fm` | 21,157 | 18,445 | 2,712 |
| `last_save_overwrite_backup.fm` | 20,906 | 18,498 | 2,408 |
| `auto_save_v03_.fm` | 54,938 | 24,908 | **30,030** |

A direct decoder run on the slow save isolates the cause:

| Run | Wall time | Decoder total |
| --- | ---: | ---: |
| No auto-layout trial | 25.2 s | 24,763 ms |
| With `--auto-try-layout` | **51.7 s** | 24,641 ms |
| Hub server decode | 54.9 s | 24,908 ms |

`--auto-try-layout` is on for the Hub's native decode. On the FM27 27.0.1 save it tries both the 27.0 and 27.1 layouts, then keeps the 27.0 base. That trial costs about **27 s** and is not inside the decoder's `stepTimingsMs`. The 27.1 saves do not pay it.

Conclusion: the slow save is not a JSON, transfer or React problem. The Hub is paying for a second full layout attempt on an older build.

## Follow-up: bounded fallbacks no longer repeat the full decode

Date: 26 November 2026

The 27.0.1 save produces three bounded fallbacks (`squad_planner`, `managed_club`, `scouting_budget`) and an unavailable league table. A forced 27.1 pass produced exactly the same summary, so the second attempt cannot improve it.

Auto-try now starts a second decode only when a critical section (`players`, `staff`, `finances`, `tactics`, `fixtures`) is unavailable, or when the first summary is clearly worse than a bounded set of fallbacks (more than one unavailable section or more than three fallbacks).

| Run | Wall time | Chosen base | Compatibility summary |
| --- | ---: | --- | --- |
| Before | 51.7 s | 27.0 | 12 clean, 3 fallback, 1 unavailable |
| After | **25.3 s** | 27.0 | 12 clean, 3 fallback, 1 unavailable |

The slow save keeps the same data and warnings, but first useful data and full ready both drop by roughly 25 seconds. The other two saves already had clean first passes and were unaffected.

## Next step

R14 is measurement only, so it does not change the decode path. The next decode optimisation should:

1. Cache the chosen layout per save fingerprint or build so the same save does not repeat the trial.
2. Skip the second layout when the first pass is fully clean, or when the build is already mapped to a known base.
3. Re-run this profile before and after the change.

## Reproduce

Start a local server with a Python that has `fmsave` installed, then run:

```bash
npm run bench:save-load -- \
  --url http://localhost:3000 \
  --save .agents_tmp/uploads/auto_save.fm \
  --save .agents_tmp/uploads/last_save_overwrite_backup.fm \
  --save .agents_tmp/uploads/auto_save_v03_.fm \
  --mode mobile --warm --server-pid <server-pid> \
  --out .agents_tmp/benchmarks/save-load-r14-mobile.json

npm run profile:decode -- \
  --benchmark .agents_tmp/benchmarks/save-load-r14-mobile.json \
  --decoded-dir .agents_tmp/decoded \
  --out .agents_tmp/benchmarks/decode-stage-profile.json
```

The benchmark and profile JSON stay local and are not committed. They contain timings, sizes and counts only, never player or save content.

---

## Browser Pyodide Stage Profile (R96)

Date: 29 November 2026
Status: measured in mobile-emulated Google Chrome (`412×915`, Android Pixel 7 UA, Linux VM proxy); physical Android phone confirmation still required under **R63**.

Unlike R14 above (which measured server-side native Python), R96 measured the **primary phone path**: Pyodide `314.0.8` + `fmsave 0.14.9` + zero-copy `WORKERFS` inside `public/fm-save-worker.js` on `auto_save.fm` (252.3 MB, FM27 `27.1.0+2505117`, Full Sync, 0 console errors, 0 HTTP errors).

### Whole-load breakdown (Browser Pyodide, cold boot)

| Stage | Time (ms) | Share | Notes |
| --- | ---: | ---: | --- |
| Pyodide WASM boot (`Init 1/2`) | 11,403 | 13.4% | Cached via Workbox `CacheFirst` (`cdn.jsdelivr.net/pyodide/`) after first run |
| `micropip.install('fmsave==0.14.9')` (`Init 2/2`) | 4,351 | 5.1% | **Uncached in Workbox** (`pypi.org` / `files.pythonhosted.org`); hit a transient `Failed to fetch` on an earlier cold run |
| Save fingerprint (`fingerprintMs`) | 8,762 | — | 4 MB chained SHA-256 over 264.5 MB; overlaps partially with worker boot |
| First useful screen (`stage_1_squad`) | 52,508 | — | Squad (47 players) rendered before Stage 2–4 complete |
| Python WASM decode (`totalDecodeMs`) | 74,632 | 87.5% | Zero-copy `WORKERFS`, `fmsave 0.14.9`, 0 warnings |
| Hydrate + React state + render | 78 | 0.1% | 47 ms hydrate + 5 ms state + 26 ms render |
| **Full tab ready** | **85,252** | **100%** | Main-thread JS heap settled at 12 MB used / 21 MB total |

### Pyodide decoder stages (`auto_save.fm`, `fmsave 0.14.9`)

| Stage | Browser Pyodide (ms) | Native Python 3.12 (ms) | Share of Pyodide decode |
| --- | ---: | ---: | ---: |
| `step_1_open` (`game_db` decompress + clubs) | **20,877** | 16,092 | 28.0% |
| `step_2_players` (`player_records` + `name_pools`) | **16,446** | 11,659 | 22.0% |
| `step_5_fixtures` (`span` decompress + scan) | **15,302** | 10,607 | 20.5% |
| `step_3_2_staff` | 3,508 | 2,435 | 4.7% |
| `step_3_4_market_scan` | 2,741 | 987 | 3.7% |
| `step_4_1_season_stats` | 2,299 | 1,264 | 3.1% |
| `step_4_3_season_history` | 1,556 | 499 | 2.1% |
| `step_4_team_match_stats` | 1,443 | 1,364 | 1.9% |
| `step_3_3_secondary_ops` | 1,186 | 613 | 1.6% |
| `step_3_3_transfer_windows` | 1,134 | 569 | 1.5% |
| `step_5_2_league_table` | 736 | 405 | 1.0% |
| All other stages (`finances`, `tactics`, `injuries`, `facilities`, `player_match_stats`) | 772 | 230 | 1.0% |
| 5× `emitCheckpoint()` (`step_snapshot_payload` + `JSON.parse` + `gc.collect()`) | **~2,443** | — | 3.3% |
| **Total decode** | **74,632** | **46,820** | **100%** |

### Key R96 takeaways (queued as R100)

1. **The Big 3 (`step_1_open` + `step_2_players` + `step_5_fixtures`) are 70.5% (52.6 s) of Pyodide decode.** Hydration and React render are negligible (78 ms).
2. **Cache the `fmsave` wheel in Workbox:** `fmsave-0.14.9-py3-none-any.whl` is only **537 KB** with zero extra dependencies on Python 3.14. Installing directly from the pinned `files.pythonhosted.org` wheel URL with a Workbox `CacheFirst` route costs **0 KB** of `dist/`, eliminates the PyPI JSON round-trip, cuts warm/offline `Init 2/2` from ~4.35 s to < 0.5 s, and fixes cold-boot offline fragility.
3. **Overlap fingerprinting with worker warmup:** Running `computeSaveFileFingerprint` in parallel with `worker.warmup()` hides cold-boot latency without relaxing full-file byte-sensitivity.
4. **Trim checkpoints from 5 to 2:** Dropping intermediate checkpoints (`stage_2_club_core`, `stage_3_club_ops`, `stage_4_player_stats`) while keeping `stage_1_squad` (fast first paint) and `stage_4_fixtures_league` saves ~1.7 s and cuts WASM GC spikes.

