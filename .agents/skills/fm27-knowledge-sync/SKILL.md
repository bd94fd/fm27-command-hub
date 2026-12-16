---
name: fm27-knowledge-sync
description: This skill should be used when the user asks to "sync FM27 patch notes", "ingest a new FM27 patch", "update the FM27 knowledge base", "triage Steam patch drift", "deprecate stale FM27 advice", or "fix broken knowledge base provenance URLs" in fm27-command-hub. Guides official source verification, rumor rejection, Fm27KnowledgeEntry lifecycle updates, release manifest synchronization, and offline verification.
---

# FM27 Knowledge Sync

Keep `src/data/fm27KnowledgeBase.ts`, `config/fmsave-release.json`, and Analyst guidance synchronized with official Sports Interactive Football Manager 27 patches without introducing rumours, broken citations, or retired FM24 terminology.

## When to Run

Trigger this skill when:

- The weekly `[Upstream Watch] FM27 patch drift detected` issue reports a newer Steam News FM27 build than `verifiedFm27Patch` in `config/fmsave-release.json`.
- The weekly `[Upstream Watch] Knowledge base provenance link failures` issue flags a broken or dead source URL in `src/data/fm27KnowledgeBase.ts`.
- A maintainer asks to ingest an official FM27 patch changelist, verify current match-engine facts, or retire/supersede stale tactical guidance.

## Step 1: Gather Official Patch Signals

Run the unified upstream check to inspect current patch drift and link health:

```bash
npm run check:upstream -- --json
```

Inspect:

1. `fm27Patch.verifiedPatch` vs `fm27Patch.latestPatch`.
2. `fm27Patch.announcements` (Steam News `appid 4530370` changelist URLs) and `fm27Patch.forumUrls` (official Sports Interactive forum topics).
3. `knowledgeLinks.broken` (any entry IDs with persistent non-2xx provenance URLs).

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

Only advance `verifiedFm27Patch` in `config/fmsave-release.json` once the new build's patch notes and save compatibility are verified. Keep all offline sync sites aligned:

1. `config/fmsave-release.json` (`verifiedFm27Patch`, `verifiedBuilds`).
2. `src/utils/fm27SaveCompatibility.ts` (`FM27_SAVE_COMPATIBILITY_MATRIX` row).
3. `src/data/fm27KnowledgeBase.ts` (at least one entry with `lastVerifiedBuild` matching `verifiedFm27Patch`).
4. `docs/save-compatibility-matrix.md` and `docs/upstream-fmsave-watch.md`.

Verify alignment offline:

```bash
npm run check:fmsave:sync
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
