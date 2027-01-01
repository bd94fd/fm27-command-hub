# Linting, formatting and releases

Last updated: 24 December 2026. Roadmap: R772.

## The local gate

### Pre-commit hook

Running `npm install` in a local clone automatically executes the `prepare` script in `package.json`, which configures `git config core.hooksPath .githooks` (and exits cleanly with status `0` when `.git` is absent or `CI` is set, such as in GitHub Actions, Docker, or Vercel).

`.githooks/pre-commit` invokes `node scripts/run-pre-commit.mjs` to run fast, read-only checks on staged files only:

- `npx --no-install oxlint` on staged `.ts`, `.tsx`, `.js`, and `.mjs` files under `src/`, `server/`, `scripts/`, and `evals/`, plus `server.ts`, `vite.config.ts`, `public/fm-save-worker.js`, and the three wired `.agents/skills/*/scripts/*.mjs` audit scripts (`mobile-ux-audit.mjs`, `bug-hunt-walk.mjs`, `improvement-radar.mjs`)
- `npx --no-install prettier --check` on staged files within the `format:check` surface (`.github/**/*.yml`, `package.json`, `tsconfig.json`, `vercel.json`, `server.ts`, `vite.config.ts`, `public/fm-save-worker.js`, `evals/**/*.mjs`, `.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs`, `.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs`, `.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs`, `scripts/**/*.mjs`, `server/**/*.ts`, and `src/**/*.{ts,tsx,css}`, respecting `.prettierignore`)
- `python3 -m py_compile` on staged `public/*.py`, `scripts/*.py`, and `tests/python/*.py` files with `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache` (preventing `__pycache__` pollution)
- `node scripts/check-typography.mjs` when staged files include non-test `src/**/*.{ts,tsx}` files, `scripts/typography-baseline.json`, `scripts/lib/typography-audit.mjs`, `scripts/lib/ast-audit-helpers.mjs`, or `scripts/check-typography.mjs`
- `node scripts/check-test-determinism.mjs` when staged files include `src/**/*.test.{ts,tsx}`, `server/**/*.test.{ts,tsx}`, `scripts/test-determinism-baseline.json`, `scripts/lib/test-determinism-audit.mjs`, `scripts/lib/ast-audit-helpers.mjs`, or `scripts/check-test-determinism.mjs`
- `node scripts/check-formatting-contract.mjs` when staged files include non-test `.ts` or `.tsx` files under `src/components/` or `src/utils/`, or `scripts/check-formatting-contract.mjs`
- `node scripts/check-fmsave-sync.mjs` when staged files include fmsave release pin or sync files (`config/fmsave-release.json`, `Dockerfile`, `requirements-fmsave.txt`, `public/fm-save-worker.js`, `public/fm_layout_patcher.py`, `.github/workflows/*.yml`, `src/utils/fm27SaveCompatibility.ts`, `src/utils/decoderFieldCoverage.ts`, `src/data/fm27KnowledgeBase.ts`, `src/data/fm27PatchVersion.ts`, `src/data/fm27GuidanceRegistry.ts`, `src/data/fm27Roles.json`, `docs/save-compatibility-matrix.md`, `docs/decoder-field-coverage.md`, `docs/data-parity-contract-map.md`, `docs/upstream-fmsave-watch.md`, `docs/release-process.md`, `AGENTS.md`, or `scripts/check-fmsave-sync.mjs`)
- `node scripts/check-peer-deps-contract.mjs` when staged files include active build, container, workflow, or setup files (`Dockerfile`, `.devcontainer/devcontainer.json`, `README.md`, `docs/github-repository-health.md`, `package.json`, `vercel.json`, `scripts/check-peer-deps-contract.mjs`, `.github/workflows/*.{yml,yaml}`, or `.github/actions/**/action.{yml,yaml}`)
- `node scripts/check-licenses.mjs` when staged files include `package-lock.json` or `scripts/check-licenses.mjs`
- `node scripts/check-app-map.mjs` when staged files include app-map files (`scripts/check-app-map.mjs`, `docs/app-map.json`, `docs/app-map.md`, `docs/navigation-ia.md`, `config/fmsave-release.json`, `src/utils/decoderVersion.ts`, `src/data/fm27PatchVersion.ts`, `src/utils/navigationUrl.ts`, `src/components/shell/AppOverlays.tsx`, non-test `src/components/**/*.tsx`, `server.ts`, `server/routes/fm27Routes.ts`, or `server/routes/fmDecodeRoutes.ts`)

Slow checks (`tsc --noEmit`, `test:coverage:quiet`, `vite build`, and browser audits) are deliberately omitted from pre-commit to keep commits fast. **`npm run verify:gate` remains required before pushing.**

Troubleshooting and local bypass:

- If hooks do not trigger in an existing clone, activate them manually with `git config core.hooksPath .githooks`.
- To fix Prettier failures, run `npm run format:write` and re-stage the updated files.
- To bypass the hook for an emergency local commit (for example, a WIP checkpoint), use `git commit --no-verify`.

### Full pre-push gate

Run `npm run verify:gate` on the Node version pinned in `.nvmrc` (Node 26, matching `package.json` `engines.node`) before pushing. All five Node.js dependency-installing workflows (`ci.yml`, `release.yml`, `weekly-upstream-check.yml`, `analyst-eval.yml`, and `smoke-e2e.yml`) provision Node 26 and `node_modules` through the shared local composite action `.github/actions/setup-node-deps/action.yml`, which pins `actions/setup-node` (without `cache: 'npm'`) and `actions/cache` keyed on `node-modules-${{ runner.os }}-${{ hashFiles('.nvmrc', 'package-lock.json') }}`, running `npm ci` only on cache misses. In CI (`.github/workflows/ci.yml`), `verify` runs `npm run verify:gate` (which includes `build:server`, `licenses:check`, and `smoke:analyst-eval`) alongside `npm run audit:security` and `npm run check:fmsave`, while a parallel `build-browser-bundle` job + 5-way `browser-suite` matrix (`fail-fast: false`, without Python/`fmsave`) builds `dist/` and `dist-server/server.mjs` (`npm run build && npm run build:server`) and runs `npm run e2e:seeded -- --profile=desktop` (`e2e-seeded-desktop`), `npm run e2e:seeded -- --profile=mobile` (`e2e-seeded-mobile`), `npm run a11y:audit -- --seed=builtin`, `npm run ui:audit -- --seed=builtin`, and `npm run device:matrix -- --seed=builtin` concurrently against the bundled production server (`node dist-server/server.mjs`) on port `12000`, aggregated by the `browser-audits` job (`needs: [browser-suite]`, `if: always()`). In releases (`.github/workflows/release.yml`), `build-and-verify` invokes `npm run audit:security` and offline `npm run verify:gate` (which already includes `build:server`, `licenses:check`, and `smoke:analyst-eval`) in parallel with `build-browser-bundle` and a 5-way `browser-audits` matrix (`e2e-seeded-desktop`, `e2e-seeded-mobile`, `a11y-audit`, `ui-audit`, `device-matrix` running `device:matrix -- --seed=builtin`, booting `node dist-server/server.mjs` via `scripts/with-prod-server.mjs`). Workflows install `fmsave==0.26.3` from `requirements-fmsave.txt` with `actions/setup-python@v7` pip caching keyed on `requirements-fmsave.txt`, `.github/workflows/auto-merge.yml` cleans `refs/pull/<number>/merge` Actions caches inline after automated merges, and `.github/workflows/cache-cleanup.yml` handles manual PR closes (`pull_request` `closed`) and daily stale-PR sweeps (`17 3 * * *`).

`npm run verify:gate` runs all 18 non-browser checks in order:

```sh
python -m py_compile public/*.py scripts/*.py   # 1. Python syntax check (with PYTHONPYCACHEPREFIX=/tmp/fm27-pycache)
python scripts/run-python-tests.py              # 2. Python unit tests + line coverage floors (CI provisions Python 3.14 + fmsave==0.26.3)
npm run lint                                    # 3. TypeScript and oxlint
npm run format:check                            # 4. Prettier on src, scripts, server, workflows, configs, and wired skill scripts
npm run check:typography                        # 5. Static AST typography audit
npm run check:test-determinism                  # 6. Static test determinism ratchet
npm run check:formatting                        # 7. UI and utils formatting contract check
npm run check:peer-deps                         # 8. No --legacy-peer-deps contract check
npm run check:fmsave:sync                       # 9. Offline fmsave / FM27 release sync check
npm run check:app-map                           # 10. Static app-map drift check
npm run test:coverage:quiet                     # 11. Unit tests and tiered coverage floors
npm run build                                   # 12. Production frontend bundle (dist/)
npm run build:server                            # 13. Production server bundle (dist-server/server.mjs)
npm run verify:bundle                           # 14. Strict post-build dist/ integrity (REQUIRE_DIST_BUNDLE_CHECKS=1)
npm run budget:check                            # 15. Bundle, first-load weight and memory budgets
npm run verify:precache                         # 16. Service worker precache verification
npm run licenses:check                          # 17. Production licence allow list (offline)
npm run smoke:analyst-eval                      # 18. Offline AI Analyst eval smoke check
```

For full local PR CI parity (all 18 offline checks plus the 4 deterministic local PR browser checks — `e2e:seeded`, `a11y:audit -- --seed=builtin`, `ui:audit -- --seed=builtin`, and `device:matrix -- --seed=builtin` against `node dist-server/server.mjs`, ignoring any local `.fm` save — alongside wheel-dependent Python tests), run:

```sh
npm run verify:gate -- --browser=ci
/tmp/fmsave-venv/bin/python3 scripts/run-python-tests.py -v
```

Networked security advisory check (also run in CI, releases, and weekly upstream watch):

```sh
npm run audit:security # high or critical dependency advisories
```

## Linting

`npm run lint` runs two checks:

1. `tsc --noEmit` for types, unused locals, unused parameters and the strict
   compiler flags recorded in `docs/type-safety.md`.
2. `oxlint` across `src`, `server`, `scripts`, `evals`, `server.ts`, `vite.config.ts`,
   `public/fm-save-worker.js`, and the three wired `.agents/skills/*/scripts/*.mjs`
   audit scripts for correctness
   rules that TypeScript does not express, such as an unused catch binding, an unsafe
   optional chain, or a regular expression with a needless escape.

`.oxlintrc.json` enables the `correctness` category only. Four `unicorn` rules
are switched off because they flag deliberate patterns: `new Array(n)` in
decoder tests, empty fallbacks in spreads that keep a shape readable, and two
style preferences. Style rules that do not catch a defect stay out of the gate;
code review and Prettier own style.

## Formatting

Prettier settings live in `.prettierrc.json`: 100 columns, single quotes,
trailing commas. `npm run format:write` applies them and `npm run format:check`
fails CI when the formatted surface drifts.

The formatted surface covers:

- `.github/**/*.yml`
- `package.json`, `tsconfig.json`, `vercel.json`, `server.ts`, `vite.config.ts`
- `public/fm-save-worker.js`, `evals/**/*.mjs`
- `.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs`, `.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs`, `.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs`
- `scripts/**/*.mjs`
- `server/**/*.ts`
- `src/**/*.{ts,tsx,css}`

Generated or tabular data assets under `src/` (such as `src/data/fm27Roles.json` and fixture CSV files) remain outside the glob. The one-time mechanical `src/` reformat commit is recorded in `.git-blame-ignore-revs` so `git blame` preserves historical authorship.

## Vercel deployments

Vercel is connected to the repository and deploys production automatically when
changes land on `main`. `vercel.json` codifies three repository-managed build
guardrails alongside the static SPA rewrites (excluding `/api/*`), shell and SW
`no-cache` headers, immutable `/assets/*` caching, and the same strict CSP and
security headers tested against `server/contentSecurityPolicy.ts` (so browser
Pyodide `.fm` decoding works cleanly in production too):

- **Strict lockfile install (`installCommand`):** `vercel.json` sets
  `"installCommand": "npm ci"` so production frontend builds honour
  `package-lock.json` and peer-dependency checks identically to CI
  (`.github/workflows/ci.yml`, `.github/workflows/release.yml`) and Docker
  (`Dockerfile`). `npm run check:peer-deps` (`scripts/check-peer-deps-contract.mjs`)
  scans `vercel.json` for `--legacy-peer-deps` and fails if `installCommand` or
  `ignoreCommand` drifts.
- **Path-aware `ignoreCommand` (`scripts/vercel-ignore-build.mjs`):**
  `vercel.json` sets `"ignoreCommand": "node scripts/vercel-ignore-build.mjs"`.
  Because Vercel runs `ignoreCommand` before `installCommand` installs
  `node_modules`, the script uses Node built-in modules only. Under Vercel's
  exit-code semantics (exit `0` skips the build; exit `1` runs the build):
  - Any non-`main` branch (`VERCEL_GIT_COMMIT_REF !== 'main'`) exits `0`
    immediately without running `git`.
  - On `main`, the script diffs `VERCEL_GIT_PREVIOUS_SHA` (falling back to
    `HEAD^` when unset or all-zeros) against `HEAD` and exits `0` when no
    changed file affects the frontend production build (for example, changes
    limited to `docs/`, `*.md`, `.github/`, `.githooks/`, `config/`, `evals/`, `server/`,
    `server.ts`, `tests/`, `src/test/`, `src/testUtils/`, `src/**/__fixtures__/`,
    `**/*.test.ts`, `**/*.test.tsx`, `Dockerfile`, or `render.yaml`).
  - Changes to frontend production paths — `index.html`, `src/**` (excluding
    `src/test/**`, `src/testUtils/**`, `src/**/__fixtures__/**`, `**/*.test.ts`,
    and `**/*.test.tsx`), `public/**`,
    `vite.config.ts`, `tsconfig.json`, `package-lock.json`, `vercel.json`,
    `.nvmrc`, and `scripts/vercel-ignore-build.mjs` — exit `1` and proceed to
    `npm ci` + `vite build`.
  - When `package.json` is the only matched frontend file, the script compares
    `baseRef:package.json` and `HEAD:package.json` and skips the build (exit
    `0`) for scripts-only or metadata-only edits unless a build- or
    runtime-relevant field (`dependencies`, `devDependencies`, `overrides`,
    `engines`, `type`, or `scripts.build`) changed.
  - **Fail-open fallback:** If git history is shallow, missing (such as an
    initial deploy), unreadable, or `package.json` cannot be parsed, the script
    exits `1` so frontend releases are never silently skipped.
- **Branch deployment gate (`git.deploymentEnabled`):** `vercel.json` sets
  `git.deploymentEnabled` (`"**": false`, `"main": true`) so feature-branch pull
  requests and temporary GitHub Merge Queue branches
  (`gh-readonly-queue/main/*`) do not trigger Vercel preview builds or exhaust
  the daily build quota; pull requests and merge groups are verified by GitHub
  Actions (`roadmap` in `.github/workflows/roadmap-check.yml`, plus `verify` and
  `browser-audits` — which aggregates the 5-way `browser-suite` matrix — in
  `.github/workflows/ci.yml`). Both `.github/workflows/roadmap-check.yml` (with
  a pass-through `roadmap` step on `merge_group`) and `.github/workflows/ci.yml`
  listen on `merge_group` with `cancel-in-progress` scoped to `pull_request`
  only, and `.github/workflows/auto-merge.yml` listens on `[CI, Roadmap Check]`
  (verifying that `CI` completed with `success` on `HEAD_SHA` before merging) to
  enqueue verified PRs via `gh pr merge --auto --squash` when repository
  `allow_auto_merge` is enabled (and falls back safely to direct squash merge +
  `ci.yml` dispatch, path-gated `posthog-dashboard-sync.yml` dispatch, and
  inline `refs/pull/<number>/merge` cache cleanup when Merge Queue / auto-merge
  are not enabled on ruleset `27718811`, while `.github/workflows/cache-cleanup.yml`
  handles manual PR closes and daily sweeps).

### Manual Vercel dashboard alignment (`prj_6VPjJ6YrN8CGiyNsD3kFnmnE9EmZ`)

Vercel project dashboard overrides take precedence over `vercel.json` (for
`installCommand`) and protect branches that predate `vercel.json` updates (for
`Ignored Build Step`). Keep the live `fm27-command-hub` project
(`prj_6VPjJ6YrN8CGiyNsD3kFnmnE9EmZ`) aligned with these manual settings:

1. **Clear the dashboard `Install Command` override:** In **Settings -> General
   -> Build & Development Settings -> Install Command**, turn off any dashboard
   override (such as `npm install --legacy-peer-deps`) so Vercel uses
   `"installCommand": "npm ci"` from `vercel.json`.
2. **Remove `NPM_CONFIG_LEGACY_PEER_DEPS`:** In **Settings -> Environment
   Variables**, delete any `NPM_CONFIG_LEGACY_PEER_DEPS` variable (Production,
   Preview, and Development) so npm peer-dependency resolution is never
   weakened.
3. **Set project-level `Ignored Build Step` (aligned with `vercel.json`):** In
   **Settings -> Git -> Ignored Build Step**, keep the command set to
   `node scripts/vercel-ignore-build.mjs` (matching `ignoreCommand` in
   `vercel.json` and audited by `npm run check:vercel:config`). Every
   long-lived non-`main` branch should also retain `git.deploymentEnabled`
   (`"**": false`, `"main": true`) in its own `vercel.json`.
4. **Keep Node.js Version aligned with `.nvmrc`:** In **Settings -> General ->
   Node.js Version**, keep `26.x` selected to match `.nvmrc` (`26`).

To audit live Vercel dashboard settings against these guardrails (read-only;
never prints token or environment variable values, and skips cleanly when
`VERCEL_TOKEN` is unset or offline):

```sh
VERCEL_TOKEN=<read-only-token> npm run check:vercel:config
```

`.github/workflows/weekly-upstream-check.yml` also runs `npm run check:vercel:config`
when a read-only `VERCEL_TOKEN` repository secret is configured (and skips
cleanly with exit `0` when absent).

## GitHub branch ruleset parity (`27718811`)

Main-branch protection is enforced by live GitHub Ruleset `27718811` on
`~DEFAULT_BRANCH` (`main`) with the following baseline contract:

1. **Enforcement:** `active` on `~DEFAULT_BRANCH` (`main`).
2. **Branch safety rules:** `deletion` (blocks deleting `main`) and
   `non_fast_forward` (blocks force-pushes to `main`).
3. **Required status checks (`required_status_checks`):** requires `roadmap`
   (reported by `.github/workflows/roadmap-check.yml`) and `verify` (reported by
   `.github/workflows/ci.yml`), with `strict_required_status_checks_policy: false`.
4. **CI & merge-readiness scope (outside Ruleset `27718811`):**
   `browser-audits` (aggregating `e2e-seeded-desktop`, `e2e-seeded-mobile`,
   `a11y-audit`, `ui-audit`, and `device-matrix`) continues to run alongside
   `verify` in
   `.github/workflows/ci.yml` on every pull request, and
   `.github/workflows/auto-merge.yml` still verifies that `CI` completed with
   `success` on `HEAD_SHA` before merging. Ruleset `27718811` does not enforce
   `merge_queue` or `browser-audits` at the ruleset level (if a `merge_queue`
   rule is ever added, `check:ruleset:parity` still validates that its
   `merge_method` is `SQUASH`).

Run the read-only parity audit locally (requires authenticated `gh` CLI) to
confirm live Ruleset `27718811` has not drifted:

```sh
npm run check:ruleset:parity
```

## Render deployments

Render deploys the Docker web service (`fm27-command-hub`) automatically from `main` using `Dockerfile` and the blueprint in `render.yaml`. To avoid burning free-tier build minutes on non-runtime merges, `render.yaml` declares `buildFilter.ignoredPaths` covering `docs/**`, `scripts/**`, `tests/**`, `evals/**`, `.github/**`, `.agents/**`, `.agent/**`, `.devcontainer/**`, `.githooks/**`, `config/**`, `src/test/**`, `src/testUtils/**`, `src/utils/__fixtures__/**`, `server/__fixtures__/**`, `**/*.test.ts`, `**/*.test.tsx`, `**/*.md`, `vercel.json`, `.oxlintrc.json`, `.prettierignore`, `.prettierrc.json`, `.git-blame-ignore-revs`, `.antigravityignore`, `.geminiignore`, `.env.example`, `skills-lock.json`, and `requirements-fmsave.txt`. `render.yaml` itself is intentionally kept out of `ignoredPaths` so future Blueprint updates continue to sync, while `Dockerfile` keeps its `fmsave` pin synced with `requirements-fmsave.txt` via `npm run check:fmsave:sync`.

- **Manual service dashboard sync:** Services that were provisioned manually in Render rather than synced from a Blueprint — including the live `fm27-command-hub` service (`srv-dc080uom7kps73d6j630`) — do not automatically inherit `buildFilter` changes from `render.yaml`. After updating `render.yaml`, apply the matching **Ignored Paths** list in the Render dashboard (`Settings -> Build & Deploy -> Build Filters`) as a one-time sync step unless the service is managed via Blueprint sync.
- **Docker build context hardening:** `.dockerignore` excludes `src/**/*.test.ts`, `src/**/*.test.tsx`, `src/test`, `src/testUtils`, `src/utils/__fixtures__`, `server/**/*.test.ts`, `server/**/*.test.tsx`, `server/__fixtures__`, `config`, `docs`, `scripts`, `tests`, `evals`, `.github`, `.agent`, `.agents`, `.devcontainer`, `.githooks`, `*.md`, `README.md`, `render.yaml`, `vercel.json`, `.oxlintrc.json`, `.prettierignore`, `.prettierrc.json`, `.git-blame-ignore-revs`, `.antigravityignore`, `.geminiignore`, `.env.example`, `skills-lock.json`, and `requirements-fmsave.txt` so test files and non-runtime assets stay out of the Docker build context and production runtime image.

## Releases

Releases are tag-driven and also support manual dry-run rehearsals via `workflow_dispatch`. Push a tag that starts with `v` matching `"version"` in `package.json` from a commit on `origin/main`, for example:

```sh
git tag v1.2.3
git push origin v1.2.3
```

To rehearse the full build, verification, browser audits, release notes, and archive packaging pipeline without publishing a GitHub Release or provenance attestation, trigger `.github/workflows/release.yml` manually via **Actions -> Release -> Run workflow** (with an optional `dry_run_tag` input such as `v1.0.0-dryrun`; defaults to `v<package.json version>-dryrun`).

`.github/workflows/release.yml` enforces least-privilege permissions (`contents: read` at workflow level), shares `.github/actions/setup-node-deps` across its Node.js jobs (Node 26 from `.nvmrc` with `node_modules` caching and no `cache: 'npm'`), and splits release verification and publishing into four jobs:

1. **`build-and-verify` (read-only):**
   - checks out the full history (`fetch-depth: 0`) so the previous tag and `origin/main` are visible,
   - provisions Node from `.nvmrc` (Node 26) and cached `node_modules` via `./.github/actions/setup-node-deps`, and Python 3.14 with pip cache keyed on `requirements-fmsave.txt` (`fmsave==0.26.3`),
   - validates tag pushes against `package.json` (`github.ref_name == "v" + version`) and `git merge-base --is-ancestor HEAD origin/main` (or validates/defaults `dry_run_tag` on `workflow_dispatch`),
   - runs `npm run audit:security` and offline `npm run verify:gate` (which includes `build:server`, `licenses:check`, and `smoke:analyst-eval` with `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache`),
   - uploads hidden source maps to Sentry on tag pushes (when configured) and strips `.map` files before packaging,
   - builds `RELEASE_NOTES.md` from the commits since the previous `v*` tag,
   - packages `dist/` into a deterministic gzipped tarball `fm27-command-hub-<tag>-dist.tar.gz` (sorted entries, tagged commit timestamp, `0:0` numeric ownership, `gzip -n -9`) and generates `SHA256SUMS.txt`,
   - uploads `RELEASE_NOTES.md`, the tarball, and `SHA256SUMS.txt` as a short-lived workflow artifact.
2. **`build-browser-bundle` (read-only, parallel with `build-and-verify`):**
   - restores Node 26 and cached `node_modules` via `./.github/actions/setup-node-deps`, builds `dist/` and `dist-server/server.mjs` (`npm run build && npm run build:server`), and uploads the short-lived `release-browser-bundle` artifact.
3. **`browser-audits` (`needs: [build-browser-bundle]`, read-only 5-way matrix with `fail-fast: false`, parallel with `build-and-verify`):**
   - restores Node 26 and cached `node_modules` via `./.github/actions/setup-node-deps`, downloads `release-browser-bundle`, and runs `e2e-seeded-desktop` (`npm run e2e:seeded -- --profile=desktop`), `e2e-seeded-mobile` (`npm run e2e:seeded -- --profile=mobile`), `a11y-audit` (`npm run a11y:audit -- --seed=builtin`), `ui-audit` (`npm run ui:audit -- --seed=builtin`), and `device-matrix` (`npm run device:matrix -- --seed=builtin`) in parallel against `node dist-server/server.mjs` on port `12000` via `scripts/with-prod-server.mjs`.
4. **`publish-release` (`needs: [build-and-verify, browser-audits]`, gated on `github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')`, `contents: write`, `id-token: write`, `attestations: write`, no checkout):**
   - downloads the build artifacts,
   - generates GitHub SLSA build provenance attestations for `fm27-command-hub-<tag>-dist.tar.gz` and `SHA256SUMS.txt` via `actions/attest-build-provenance`,
   - creates the GitHub Release attaching both assets, or updates the release notes and replaces assets with `gh release upload --clobber` if the tag is re-run.

### Verifying a published release

Download `fm27-command-hub-<tag>-dist.tar.gz` and `SHA256SUMS.txt` from the GitHub Release page, then verify file integrity and SLSA build provenance:

```sh
sha256sum -c SHA256SUMS.txt
gh attestation verify fm27-command-hub-<tag>-dist.tar.gz --repo bd94fd/fm27-command-hub
gh attestation verify SHA256SUMS.txt --repo bd94fd/fm27-command-hub
```

Release notes are built by `src/utils/releaseNotes.ts` (tested directly) and
`scripts/release-notes.mjs` (reads git). Commit subjects are grouped into
Breaking changes, Added, Fixed, Changed and Maintenance. A PR number at the end
of the subject, such as `feat: add a filter (#150)`, becomes a link in the note.

To preview the notes locally:

```sh
npm run release:notes -- --version=v1.2.3 --output=/tmp/RELEASE_NOTES.md
```

Use `--from=<tag>` to choose the starting point, `--to=<ref>` for the end point
and `--repo-url=<url>` when the remote is not a GitHub HTTPS URL.

## PostHog dashboard sync

PostHog EU project `401618` dashboards are managed declaratively in `config/posthog-dashboards.json` and reconciled by `.github/workflows/posthog-dashboard-sync.yml` (calling `npm run posthog:sync`).

- **Automatic sync on `main`:** Pushes to `main` touching `config/posthog-dashboards.json`, `scripts/sync-posthog-dashboards.mjs`, `scripts/lib/posthog-dashboard-spec.mjs`, or `.github/workflows/posthog-dashboard-sync.yml` always run `npm run posthog:sync -- --dry-run` and publish the plan to `GITHUB_STEP_SUMMARY`, then run `npm run posthog:sync -- --apply` when `POSTHOG_PERSONAL_API_KEY` is configured.
- **Graceful fork / unconfigured skip:** When `POSTHOG_PERSONAL_API_KEY` is unset (such as on forks or before initial setup), the `--apply` step skips cleanly with exit code `0` and records the skip reason in `GITHUB_STEP_SUMMARY`.
- **Repository secret setup:** Add `POSTHOG_PERSONAL_API_KEY` (`phx_...` with dashboard and insight write scope) under **Settings -> Secrets and variables -> Actions -> Secrets**. Optional repository variables `POSTHOG_PROJECT_ID` (default `401618`) and `POSTHOG_APP_HOST` (default `https://eu.posthog.com`) may be set under **Actions -> Variables**. Never place personal API keys in browser bundles or committed files.
- **Manual dispatch runbook:** Trigger **Actions -> PostHog Dashboard Sync -> Run workflow** on `main` with `dry_run: true` (default) to preview changes or `dry_run: false` to apply immediately, then review the step summary. See `docs/privacy-usage-signals.md` for tile catalog and cookieless privacy rules.

## Bundle budgets

`npm run budget:check` runs after the build in CI and in the release workflow.
It fails when total `dist/`, app JavaScript, the initial shell transfer, the
largest lazy chunk, fonts or the precache count crosses an agreed limit. The
server decode stress tests assert the two peak-memory limits too. The constants
are in `src/utils/performanceBudget.ts`, and the current numbers, headroom and
what is deliberately not covered are in `docs/performance-budgets.md` (R45).
