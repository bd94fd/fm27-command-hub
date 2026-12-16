# FM27 Patch Ingestion & Knowledge Sync Runbook

This runbook defines the repeatable process for turning official Sports Interactive Football Manager 27 patch announcements into verified knowledge-base entries, retiring stale guidance, fixing broken provenance links, and keeping release metadata synchronized.

Invoke the companion agent skill `.agents/skills/fm27-knowledge-sync/SKILL.md` whenever running this workflow.

---

## 1. How Patch Drift & Broken Links Are Detected

The weekly scheduled workflow (`.github/workflows/weekly-upstream-check.yml`) runs `npm run check:upstream` every Monday at `08:00 UTC` (and on manual `workflow_dispatch`). It executes:

1. **Steam News FM27 Patch Watch (`appid 4530370`)**: Queries Steam's `ISteamNews/GetNewsForApp/v2` endpoint for official `steam_community_announcements`, extracts semantic `27.x.y` patch versions and Sports Interactive forum URLs, and compares the newest version against `verifiedFm27Patch` in `config/fmsave-release.json`.
   - When a newer patch ships, the workflow creates or updates a single open GitHub issue titled **`[Upstream Watch] FM27 patch drift detected`**.
2. **Knowledge Base Provenance Link Check**: Sends HTTP `HEAD` (with `GET` fallback and retry) to every source URL in `src/data/fm27KnowledgeBase.ts`.
   - When any URL returns a persistent HTTP 404, 5xx, or network error, the workflow reports the failing entry ID and URL in the job summary and creates or updates a single open GitHub issue titled **`[Upstream Watch] Knowledge base provenance link failures`**.

You can run the exact same check locally at any time:

```bash
npm run check:upstream -- --json
```

> **Offline CI invariant:** `npm run verify:gate` and `npm run check:fmsave:sync` remain strictly offline so CI never fails due to external Steam or forum outages.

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

## 4. Remediating Broken Provenance URLs

When `[Upstream Watch] Knowledge base provenance link failures` reports a broken URL:

1. Locate the failing `entryId` in `src/data/fm27KnowledgeBase.ts`.
2. Check whether the official source moved to a new canonical HTTPS URL on `community.sports-interactive.com`, `footballmanager.com`, or Steam News (`steamstore-a.akamaihd.net` / `store.steampowered.com`).
3. Update `url` and `retrievedAt` in `sources[]`, then re-run `npm run check:upstream -- --json` to confirm `knowledgeLinks.brokenCount === 0`.

---

## 5. Synchronizing `config/fmsave-release.json` & Compatibility Docs

When advancing `verifiedFm27Patch` in `config/fmsave-release.json`, keep all offline-checked release surfaces in sync:

1. `config/fmsave-release.json` — update `verifiedFm27Patch` and `verifiedBuilds`.
2. `src/utils/fm27SaveCompatibility.ts` — ensure `FM27_SAVE_COMPATIBILITY_MATRIX` includes a row with `id: '<verifiedFm27Patch>'`.
3. `src/data/fm27KnowledgeBase.ts` — ensure at least one entry has `lastVerifiedBuild: '<verifiedFm27Patch>'` and references the pinned `fmsaveVersion`.
4. `docs/save-compatibility-matrix.md` — record the verified FM27 patch and `fmsave` version.
5. `docs/upstream-fmsave-watch.md` — log the patch verification summary.

Run the offline sync gate (`scripts/check-fmsave-sync.mjs`):

```bash
npm run check:fmsave:sync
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
