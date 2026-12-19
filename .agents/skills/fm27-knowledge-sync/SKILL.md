---
name: fm27-knowledge-sync
description: This skill should be used when the user asks to "sync FM27 patch notes", "ingest a new FM27 patch", "update the FM27 knowledge base", "triage Steam patch drift", "deprecate stale FM27 advice", or "fix broken knowledge base provenance URLs" in fm27-command-hub. Guides official source verification, rumor rejection, Fm27KnowledgeEntry lifecycle updates, release manifest synchronization, and offline verification.
---

# FM27 Knowledge Sync

Keep `src/data/fm27KnowledgeBase.ts`, `config/fmsave-release.json`, and Analyst guidance synchronized with official Sports Interactive Football Manager 27 patches without introducing rumours, broken citations, or retired FM24 terminology.

## When to Run

Trigger this skill when:

- The weekly `[Upstream Watch] FM27 patch drift detected` issue reports a newer Steam News FM27 build than `verifiedFm27Patch` in `config/fmsave-release.json`.
- The weekly `[Upstream Watch] Knowledge Base citation link failures detected` issue flags a broken or dead citation URL in `src/data/fm27KnowledgeBase.ts`, `src/data/fm27GuidanceRegistry.ts`, or `src/data/fm27Roles.json`.
- A maintainer asks to ingest an official FM27 patch changelist, verify current match-engine facts, or retire/supersede stale tactical guidance.

## Step 1: Gather Official Patch & Citation Signals

Run the upstream patch check and the Knowledge Base citation link audit separately:

```bash
npm run check:upstream -- --json
npm run check:kb-sources -- --json
```

Inspect:

1. From `check:upstream`: `fm27Patch.verifiedPatch` vs `fm27Patch.latestPatch`, `fm27Patch.announcements` (Steam News `appid 4530370` changelist URLs), and `fm27Patch.forumUrls` (official Sports Interactive forum topics).
2. From `check:kb-sources`: `failedCount` and `failures` across all three `KB_SOURCE_FILES` (`src/data/fm27KnowledgeBase.ts`, `src/data/fm27GuidanceRegistry.ts`, `src/data/fm27Roles.json`). Note that `community.sports-interactive.com` topic IDs are verified against the Steam News API (`appid 4530370`) to avoid Cloudflare HTTP `403` false failures. Confirm `failedCount === 0` after remediation.

Follow the full procedure in `docs/fm27-patch-ingestion-runbook.md`.

## Step 2: Apply Source-Tier Triage & Reject Rumours

Classify every candidate fact using the canonical `VERIFICATION_TIERS` in `src/data/fm27KnowledgeBase.ts`:

1. `developer-primary` — Official Sports Interactive Steam News (`appid 4530370`), SI official forum patch notes (`community.sports-interactive.com`), or `footballmanager.com` articles.
2. `reproducible-test` — Verified locally against a real `.fm` save or deterministic test suite (e.g., `fmsave` schema verification).
3. `community-benchmark` — Controlled multi-season community testing with published methodology (e.g., FM Arena).
4. `personal-heuristic` — Clearly labelled user playbook preference rules.

**Strict exclusion rules:**

- Reject unverified leaks, social media rumours, undocumented "stealth patch" speculation, and anecdotal single-match claims.
- Reject memory-editor, cheat, or raw numeric CA/PA claims.
- Reject retired FM24 role names (`Mezzala`, `Enganche`, `Trequartista`, `Carrilero`, `Raumdeuter`, `Segundo Volante`, `Pressing Forward`, etc.) and legacy `Defend`/`Support`/`Attack` duties.

## Step 3: Update Knowledge Base Entries & Lifecycle Fields

Edit `src/data/fm27KnowledgeBase.ts` following `Fm27KnowledgeEntry` schema rules (enforced by `src/data/fm27KnowledgeBase.test.ts`):

- **New patch entry:** Set `introducedInBuild`, `lastVerifiedBuild`, `patchVerified`, ISO `verifiedDate` (`YYYY-MM-DD`), `status: 'active'`, and at least one HTTPS `sources[]` entry with `label`, `url`, and ISO `retrievedAt`.
- **Re-verified unchanged entry:** Advance `lastVerifiedBuild`, `patchVerified`, and `verifiedDate` once confirmed still accurate on the new build.
- **Deprecated or superseded guidance:** Never silently rewrite history if old guidance was invalidated by a patch. Set `status: 'deprecated'` or `status: 'superseded'`, set `deprecatedInBuild` to the patch that changed the behaviour, and set `supersededById` to the active replacement entry's `id`.
- **Broken provenance URLs:** Replace dead URLs with verified live HTTPS official URLs and update `retrievedAt`.

## Step 4: Synchronize Release Manifest & Docs (When Advancing `verifiedFm27Patch`)

Only advance `verifiedFm27Patch` in `config/fmsave-release.json` once the new build's patch notes and save compatibility are verified. Keep all offline sync sites checked by `scripts/check-fmsave-sync.mjs` and `scripts/probe-kb-build-sync.mjs` aligned:

1. `config/fmsave-release.json` (`verifiedFm27Patch`, `verifiedBuilds`).
2. `public/fm_layout_patcher.py` (`_VERIFIED_FM27_BUILD_CORES` covering every build core in `verifiedBuilds`).
3. `src/utils/fm27SaveCompatibility.ts` (a `level: 'verified'` row in `FM27_SAVE_COMPATIBILITY_MATRIX` whose `buildPrefixes` array covers the new build core, e.g. `buildPrefixes: ['27.2.0', '27.2.1']` on `id: '27.2'`).
4. `src/data/fm27PatchVersion.ts` (`VERIFIED_FM27_PATCH`) and `src/data/fm27GuidanceRegistry.ts` (`VERIFIED_FM27_PATCH` re-export).
5. `src/data/fm27KnowledgeBase.ts` (at least one active entry with `lastVerifiedBuild` matching `verifiedFm27Patch`, a dedicated patch entry matching the build slug, and a reference to the pinned `fmsaveVersion`).
6. `src/data/fm27Roles.json` (every role's `lastVerifiedBuild` and `patchVerified`).
7. `docs/save-compatibility-matrix.md` (`Verified` table row) and `docs/upstream-fmsave-watch.md` (plus `Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js`, `.github/workflows/{ci,smoke-e2e,release}.yml`, `docs/release-process.md`, and `AGENTS.md` when bumping `fmsaveVersion`).

Verify alignment offline:

```bash
npm run check:fmsave:sync
npm run probe:kb-build-sync
```

## Step 5: Verify Offline Gate & Analyst Evals

Run the full offline verification gate (zero network calls):

```bash
npm run verify:gate
```

When `GEMINI_API_KEY` and a local production server are available, also run the AI Analyst evaluation suite to verify patch-accuracy and deprecated-guidance assertions in `evals/analyst/promptfooconfig.yaml`:

```bash
npm run eval:analyst
```

## Guardrails

- Never weaken `src/data/fm27KnowledgeBase.test.ts` provenance, HTTPS, ISO-date, or retired-FM24-role checks.
- Never add network calls to `npm run verify:gate` or `scripts/check-fmsave-sync.mjs`.
- Keep automatic code edits and automatic PR creation out of scheduled workflows; all knowledge updates go through human/agent review and `npm run verify:gate`.
