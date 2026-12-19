# FM27 Patch Ingestion & Knowledge Sync Runbook

This runbook defines the repeatable process for turning official Sports Interactive Football Manager 27 patch announcements into verified knowledge-base entries, retiring stale guidance, fixing broken provenance links, and keeping release metadata synchronized.

Invoke the companion agent skill `.agents/skills/fm27-knowledge-sync/SKILL.md` whenever running this workflow.

---

## 1. How Patch Drift & Broken Links Are Detected

The weekly scheduled workflow (`.github/workflows/weekly-upstream-check.yml`) runs every Monday at `08:00 UTC` (and on manual `workflow_dispatch`). It executes two separate checks:

1. **Steam News FM27 Patch Watch (`npm run check:upstream`)**: Queries Steam's `ISteamNews/GetNewsForApp/v2` endpoint (`appid 4530370`) for official `steam_community_announcements`, extracts semantic `27.x.y` patch versions and Sports Interactive forum URLs, and compares the newest version against `verifiedFm27Patch` in `config/fmsave-release.json` (alongside `fmsave`, `watchedRepos`, and `npmOutdated` checks — `check:upstream` does not audit KB citation links).
   - When a newer patch ships, the workflow creates or updates a single open GitHub issue titled **`[Upstream Watch] FM27 patch drift detected`**.
2. **Knowledge Base Citation Link Audit (`npm run check:kb-sources`)**: Extracts every unique citation URL across all three `KB_SOURCE_FILES` (`src/data/fm27KnowledgeBase.ts`, `src/data/fm27GuidanceRegistry.ts`, and `src/data/fm27Roles.json`).
   - Direct hosts are probed via HTTP `HEAD` (with `GET` fallback on HTTP `403`/`405`), requiring HTTP `2xx`.
   - `community.sports-interactive.com` forum URLs are verified by matching their topic IDs against the official Steam News API feed for FM27 (`appid 4530370`) so Cloudflare HTTP `403` challenges do not cause false failures on live patch threads while fabricated or unconfirmed topic IDs still fail.
   - When any URL fails (`failedCount > 0` / non-empty `failures`), the workflow reports the failing URLs in the job summary and creates or updates a single open GitHub issue titled **`[Upstream Watch] Knowledge Base citation link failures detected`** (the workflow retains the older title `[Upstream Watch] Knowledge base provenance link failures` only as `legacyTitle` to auto-close pre-existing open issues once links recover).

You can run both checks locally at any time:

```bash
npm run check:upstream -- --json
npm run check:kb-sources -- --json
```

> **Offline CI invariant:** `npm run verify:gate`, `npm run check:fmsave:sync`, and `npm run probe:kb-build-sync` remain strictly offline so CI never fails due to external Steam or forum outages.

---

## 2. Official Source Verification & Rumour Exclusion

Before adding or editing any fact in `src/data/fm27KnowledgeBase.ts`, verify its source against the four canonical `VERIFICATION_TIERS`:

| Tier | Accepted Sources | Example |
| :--- | :--- | :--- |
| `developer-primary` | Official Steam News (`appid 4530370`), Sports Interactive official forum patch notes, `footballmanager.com` official guides | [FM27 Update 27.2.0 Official Patch Notes](https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes) |
| `reproducible-test` | Reproducible local save decode or deterministic test evidence | `fmsave` schema verification against a real `.fm` save |
| `community-benchmark` | Controlled multi-season testing with published sample size & methodology | FM Arena attribute impact tables |
| `personal-heuristic` | Explicitly scoped personal playbook rules | Club-specific tactical or mentoring templates |

### Rumour Exclusion Checklist

Reject and do **not** ingest:

- Unverified leaks, social media threads, or speculative "stealth match-engine nerf" claims without official changelist confirmation or reproducible test data.
- Advice referencing memory editors, in-game editors, or raw numeric `CA`/`PA` values.
- Retired FM24 roles (`Mezzala`, `Enganche`, `Trequartista`, `Carrilero`, `Raumdeuter`, `Segundo Volante`, `Pressing Forward`, `Inverted Wing-Back`, etc.) or legacy `Defend`/`Support`/`Attack` duties.

---

## 3. Updating `Fm27KnowledgeEntry` Lifecycle Fields

Every entry in `src/data/fm27KnowledgeBase.ts` carries explicit build-lifecycle metadata enforced by `src/data/fm27KnowledgeBase.test.ts`:

- `introducedInBuild`: Semver build where the mechanic or patch change first appeared (e.g. `'27.2.0'`).
- `lastVerifiedBuild`: Latest semver build where the entry's facts were confirmed accurate (must satisfy `introducedInBuild <= lastVerifiedBuild`).
- `verifiedDate`: ISO `YYYY-MM-DD` date of the verification pass.
- `patchVerified`: Human-readable patch label (e.g. `'FM27 27.2.0'`).
- `status`: `'active' | 'deprecated' | 'superseded'`.
- `deprecatedInBuild` *(optional)*: Semver build where the guidance stopped applying.
- `supersededById` *(optional)*: Must reference the `id` of an existing `'active'` entry in `FM27_KNOWLEDGE_BASE`.
- `sources`: Non-empty array of `{ label, url, retrievedAt }` where every `url` uses `https://` and every `retrievedAt` is an ISO `YYYY-MM-DD` date.

### Deprecating or Superseding Stale Advice

When a new patch reverses or replaces an older match-engine rule:

1. Add the new `'active'` entry with official Steam News and/or SI forum sources and `introducedInBuild` / `lastVerifiedBuild` set to the new patch.
2. On the stale entry, set:
   - `status: 'superseded'` (or `'deprecated'` if no replacement exists)
   - `deprecatedInBuild: '<new-patch>'`
   - `supersededById: '<new-entry-id>'` (when `status === 'superseded'`)
3. Verify that `src/data/fm27KnowledgeBase.test.ts` passes with zero retired-role warnings and valid `supersededById` links.

---

## 4. Remediating Broken Citation URLs

When **`[Upstream Watch] Knowledge Base citation link failures detected`** reports a failing URL:

1. Run `npm run check:kb-sources -- --json` and inspect `failures` to see each failing URL and which `KB_SOURCE_FILES` entry (`src/data/fm27KnowledgeBase.ts`, `src/data/fm27GuidanceRegistry.ts`, or `src/data/fm27Roles.json`) references it.
2. Check whether the official source moved to a new canonical HTTPS URL on `community.sports-interactive.com`, `footballmanager.com`, or Steam News (`steamstore-a.akamaihd.net` / `store.steampowered.com`). For `community.sports-interactive.com` links, confirm the forum topic ID appears in the official FM27 Steam News feed (`appid 4530370`).
3. Update `url` / `sourceUrl` (and `retrievedAt` where applicable), then re-run `npm run check:kb-sources -- --json` to confirm `failedCount === 0` (`failures` is empty).

---

## 5. Synchronizing `config/fmsave-release.json` & Compatibility Docs

When advancing `verifiedFm27Patch` in `config/fmsave-release.json`, keep all offline-checked release surfaces in sync (`scripts/check-fmsave-sync.mjs`):

1. `config/fmsave-release.json` — update `verifiedFm27Patch` and `verifiedBuilds`.
2. `public/fm_layout_patcher.py` — ensure `_VERIFIED_FM27_BUILD_CORES` includes every verified build core from `verifiedBuilds`.
3. `src/utils/fm27SaveCompatibility.ts` — ensure `FM27_SAVE_COMPATIBILITY_MATRIX` includes a `level: 'verified'` row whose `buildPrefixes` covers each verified build core (e.g. `27.2.0` and `27.2.1` grouped under `id: '27.2'` with `buildPrefixes: ['27.2.0', '27.2.1']`) rather than requiring a separate per-patch row `id`.
4. `src/data/fm27PatchVersion.ts` and `src/data/fm27GuidanceRegistry.ts` — update `VERIFIED_FM27_PATCH` to match `verifiedFm27Patch` and preserve the `VERIFIED_FM27_PATCH` re-export in `src/data/fm27GuidanceRegistry.ts`.
5. `src/data/fm27KnowledgeBase.ts` — ensure at least one active entry has `lastVerifiedBuild: '<verifiedFm27Patch>'` (plus a dedicated patch entry matching the build slug for `probe:kb-build-sync`) and references the pinned `fmsaveVersion`.
6. `src/data/fm27Roles.json` — update every role's `lastVerifiedBuild` (`<verifiedFm27Patch>`) and `patchVerified` (`FM27 <verifiedFm27Patch>`).
7. `docs/save-compatibility-matrix.md` — record the verified FM27 patch (with status `Verified`) and `fmsave` version.
8. `docs/upstream-fmsave-watch.md` — log the patch verification summary and pinned `fmsave` version.
9. When bumping `fmsaveVersion` as well, keep the pinned wheel and `fmsave==<version>` references aligned across `Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js`, `.github/workflows/ci.yml`, `.github/workflows/smoke-e2e.yml`, `.github/workflows/release.yml`, `docs/release-process.md`, and `AGENTS.md`.

Run both offline sync checks (`scripts/check-fmsave-sync.mjs` and `scripts/probe-kb-build-sync.mjs`):

```bash
npm run check:fmsave:sync
npm run probe:kb-build-sync
```

---

## 6. Final Verification & AI Analyst Evals

Before opening a pull request:

1. Run the full offline verification gate:

   ```bash
   npm run verify:gate
   ```

2. Update or add patch-specific test cases in `evals/analyst/promptfooconfig.yaml` if the new patch introduces notable match-engine changes or deprecates prior tactical advice.
3. When `GEMINI_API_KEY` is configured against a running local production server (`NODE_ENV=production PORT=12000 npm start`), run the AI Analyst evaluation suite:

   ```bash
   npm run eval:analyst
   ```
