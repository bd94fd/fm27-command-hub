# Real-save regression set

The real-save guard runs the production decoder against local `.fm` files and compares a safe fingerprint. It catches drift that synthetic unit tests miss without putting a save file or decoded payload in Git.

## What is stored

`tests/fixtures/real-saves/manifest.json` stores only:

- file name, byte size, and SHA-256;
- FM build, game date, and layout compatibility status;
- section counts and extraction totals;
- hashes of players, staff, targets, matches, tactics, training, finances, and the other decoded sections.

It never stores player names, staff names, club names, manager names, raw attributes, or the decoded payload. The hashes are one-way.

The local corpus currently covers three saves from one club, including FM27 `27.1.0` and `27.0.1` builds. Add a second club when a save is available. The files stay in `.agents_tmp/uploads/` or in the directory named by `FM27_REAL_SAVE_DIR`.

## Recovering the corpus in a new conversation

The `.fm` files are not in Git, so a fresh workspace has only the manifest. Before asking the user to upload them again, check the most recent paused sandbox for this repository. The previous sandbox normally still holds all three files.

1. List recent conversations with `GET https://app.all-hands.dev/api/v1/app-conversations/search?limit=20` and the `OPENHANDS_API_KEY` bearer token.
2. Fetch a candidate with `GET /api/v1/app-conversations?ids=<conversation-id>`. Keep `sandbox_id`, `conversation_url` and `session_api_key` in shell variables; do not print the session key.
3. Resume a paused sandbox with `POST /api/v1/sandboxes/<sandbox-id>/resume`, then poll until `sandbox_status` is `RUNNING` and both connection fields are present.
4. On the agent server, run `find /workspace/project/fm27-command-hub/.agents_tmp/uploads -maxdepth 1 -type f -name '*.fm' -printf '%s %p\n'`.
5. Download each file with `GET <agent-server>/api/file/download?path=<absolute-path>` and the `X-Session-API-Key` header.
6. Check `sha256sum` against this manifest. Do not use a file whose hash does not match.
7. Pause the source sandbox again with `POST /api/v1/sandboxes/<sandbox-id>/pause`.
8. Keep the files in `.agents_tmp/uploads/`; they remain ignored by Git.

If no sandbox holds the files, say so plainly before asking for an upload.

## Run locally

Install the pinned decoder dependency in a throwaway environment:

```bash
python3 -m venv /tmp/fmsave-venv
/tmp/fmsave-venv/bin/pip install fmsave==0.18.4
```

Run the guard against the default local folder:

```bash
/tmp/fmsave-venv/bin/python -m unittest tests.python.test_real_save_regression -v
```

`npm run test:python` also runs the manifest self-check and skips the corpus test when fmsave is not installed. `npm run test:real-saves` is a shortcut for the direct test, but it uses the active `python3`, so run it from `/tmp/fmsave-venv` (or pass `FMSAVE_PYTHON`) while keeping system `python3` clean of `fmsave`.

Or point it at another folder:

```bash
FM27_REAL_SAVE_DIR=/path/to/saves \
  /tmp/fmsave-venv/bin/python -m unittest tests.python.test_real_save_regression -v
```

Set `FM27_REAL_SAVE_REQUIRED=1` to turn a missing folder, missing file, or missing fmsave install into a failure instead of a skip. `FM27_REAL_SAVE_TIMEOUT_SEC` changes the per-save timeout from its 600-second default. `FM27_REAL_SAVE_MANIFEST` points at a temporary manifest when you want to prove a known-bad control fails.

## Update the manifest

Only update the manifest after an intentional decoder change. `scripts/real-save-manifest.py` preserves existing entries (such as `auto_save_v03_` and `last_save_overwrite_backup`) and updates matching entries in place by default; pass `--replace-all` only when intentionally rebuilding the full corpus:

```bash
/tmp/fmsave-venv/bin/python scripts/real-save-manifest.py \
  --save-dir .agents_tmp/uploads \
  --output tests/fixtures/real-saves/manifest.json
```

Review the manifest diff before committing it. A changed hash is a signal, not an automatic approval. On 6 December 2026 (`R149`), `auto_save` was refreshed on `fmsave==0.17.0` to include the `promisesCount` (9) and `boardRequestsCount` (3) fields added across Waves 21–25 while preserving all prior corpus entries, and `R150` refreshed `auto_save` on `fmsave==0.18.0` (`hasCaptaincy: true`, `scoutingKnowledgeStaffCount: 38`, `warningsCount: 0`).

## CI

The `real-save-regression` job is opt-in because a hosted runner does not have the private save corpus. Configure both repository variables:

- `FM27_REAL_SAVE_DIR`: the absolute save directory on the runner.
- `FM27_REAL_SAVE_RUNNER`: the runner label that has that directory.

To prevent untrusted pull requests (including fork PRs, which still receive repository `vars.*` in GitHub Actions) from executing PR-controlled code on the self-hosted runner, `real-save-regression` skips `pull_request` events and runs only on trusted `push` events to `main` (`github.event_name == 'push'`). The job installs the pinned fmsave version, sets `FM27_REAL_SAVE_REQUIRED=1`, and runs the same test. When either variable is unset, the job is skipped. This keeps the repository free of save data, protects the self-hosted runner boundary, and avoids a false green from an empty corpus.

## Privacy and failure output

The test prints file names, counts, totals, and hashes only. It does not print decoded player or staff data. A failure lists the fingerprint path that changed, such as `fingerprint.extractionManifest.staff`, so the cause is visible without exposing the save.

## What the corpus has caught

On 27 November 2026 the 27.1.0 save stopped matching its recorded fingerprint. The squad-scoped season-stats walk assumed the section stores player keys in ascending order and returned as soon as it met a key above the highest wanted one. On this build the keys are not in that order, so only 6 of 47 squad players matched and 3 kept their season totals and last-five ratings.

The walk now reads the whole frame and keeps only the wanted records. The same save returns 21 players with minutes and 21 last-five form sets, the recorded fingerprint matches with no manifest change, and the season-stats step costs 616 ms instead of 312 ms on a 264 MB save. This is the case the corpus exists for: the UI looked plausible with 3 players' form and 44 blank rows, and only the recorded fingerprint noticed.
