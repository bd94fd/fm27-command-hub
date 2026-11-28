# GitHub repository health audit

Date: 25 November 2026; re-audited 26 and 28 November 2026
Repository: `bd94fd/fm27-command-hub`
Scope: branch protection, required checks, secrets, Dependabot, issue and pull request templates, release notes, and merge settings.

The audit used the authenticated GitHub CLI and the repository files. No secret values were read or printed.

## Summary

| Area | Finding | Status |
| --- | --- | --- |
| Branch protection | Ruleset `1` is active on the default branch and blocks deletions and force-pushes. Required checks are enforced. A required pull-request rule is still missing; the automation token cannot add it. See the 28 November re-audit below. | Partially fixed; owner action |
| Required checks | `roadmap` and `verify` are required status checks on the default branch. | Fixed |
| Secrets | The repository-secrets API returned 403 with the available token. No `.env*` file is tracked except `.env.example`. A tracked-file pattern scan found no obvious API keys, tokens, or private keys. | Cannot fully verify; no leak found |
| Dependabot | `.github/dependabot.yml` covers npm, GitHub Actions, and Docker. GraphQL says vulnerability alerts are enabled, but its count returned 0 while GitHub's push banner reported 2 moderate vulnerabilities on the default branch. `npm audit` reports 4 moderate advisories and no high or critical advisories; R44 owns remediation. Alert detail and Dependabot security-update state are not readable. | Enabled; 2 moderate reported; detail unverified |
| Issue templates | No issue templates existed. Bug report, feature request, and template chooser were added. | Fixed |
| Pull request template | A roadmap gate existed. Verification steps now cover type-check, tests, build, UI audit, and diff hygiene. | Fixed |
| Release notes | There are no tags or releases. `.github/release.yml` groups manual GitHub-generated notes by labels, and the missing `breaking-change` label was added on 28 November. The tag-triggered workflow from R42 builds notes from conventional commits. | Fixed configuration; no release yet |
| Merge settings | `delete_branch_on_merge` is true. Squash merging is the only enabled merge method; merge commits and rebase merging are off. | Fixed |
| Actions hardening | Workflow files set `contents: read`, and the release workflow adds `contents: write` only for publishing. The account-level default token permission cannot be read with this token. | Fixed at workflow level; default unverified |
| Security policy | No `SECURITY.md` existed. A private-reporting policy was added. | Fixed |
| Licence | MIT licence is present. | Pass |
| Code scanning and secret scanning | The available token cannot read these alerts or settings. | Cannot verify |

## Re-audit, 26 November 2026

The owner applied the branch rules, and the state below was read back with the
automation token after the change.

| Setting | Verified state |
| --- | --- |
| Ruleset `1` | `enforcement: active`, target `branch`, conditions `ref_name: ~ALL` |
| Rules | `deletion`, `non_fast_forward`, `required_status_checks` (`roadmap`, `verify`) |
| Strict up-to-date policy | Off, so a branch does not need to be rebased before merging |
| `delete_branch_on_merge` | `true` |
| Merge methods | `allow_merge_commit: true`, `allow_squash_merge: true`, `allow_rebase_merge: false` |
| Bypass list | Deploy key, repository roles `2`, `4`, `5`, and five integrations, all `bypass_mode: always` |
| Dependabot alerts | Still unreadable with this token (403) |

Reading back `GET /repos/{owner}/{repo}/rules/branches/main` returned exactly
three rules, all from ruleset `27718811`, so the checks are enforced rather than
merely configured.

What is still open:

- Squash-only merging. Squash is on and rebase is off. Merge commits are still allowed, so one box in repository settings is left.
- Dependabot alert and security-update state, which needs owner confirmation
  because the alerts endpoint is not readable with the automation token.
- The bypass list was deliberately kept as it is on 26 November 2026. The
  required checks therefore bind contributors who are not on that list, while
  the listed roles and integrations can still merge without them.

## Re-audit, 28 November 2026

Read back with the authenticated GitHub CLI and GraphQL. No secret values were
read or printed.

| Setting | Verified state |
| --- | --- |
| Ruleset `1` | `enforcement: active`, target `branch`, condition `ref_name: ~DEFAULT_BRANCH` |
| Rules | `deletion`, `non_fast_forward`, `required_status_checks` (`roadmap`, `verify`) |
| Pull-request rule | Absent. A ruleset update returned 403 `Resource not accessible by integration`. |
| Merge methods | `allow_merge_commit: false`, `allow_squash_merge: true`, `allow_rebase_merge: false` |
| `delete_branch_on_merge` | `true` |
| Dependabot alerts | `hasVulnerabilityAlertsEnabled: true`. The GraphQL count returned 0, but the push banner reported 2 moderate alerts on the default branch, so the count is not reliable with this token. |
| Release-note label | `breaking-change` created, so the `.github/release.yml` category resolves |
| Actions and secret scanning | Endpoints return 403; account-level default unverified |
| Tags and releases | None |

The 26 November entry said the ruleset used `ref_name: ~ALL`. The 28 November
read back shows `ref_name: ~DEFAULT_BRANCH`, so the enforced scope is `main`,
not every branch.

What remains:

- Add the pull-request rule. The owner must do it in **Settings > Rules >
  Rulesets > 1**: enable **Require a pull request before merging**, set
  required approvals to `0` for this single-maintainer repository, enable
  **Require conversation resolution before merging**, and allow squash merging
  only. The API token has repository admin read access but cannot write
  rulesets.
- Confirm Dependabot security updates and secret scanning in **Settings > Code
  security and analysis**. The token cannot read either setting.
- Decide whether to keep the bypass list. It was deliberately kept on 26
  November 2026.

## What this means

The most important gap at the first audit was that `main` had no protection and no required checks: the CI checks were useful, but GitHub did not block a merge when they failed. That is fixed for checks and force-pushes. Merge commits and rebase merging are also off, so squash is the only merge method. The remaining protection gap is a required pull-request rule, which also turns on conversation resolution.

The automation token has repository admin read access, but it is a GitHub App token with a limited permission set. It can read the ruleset and merge settings, and it can create labels. It can also read a Dependabot alert *count* through GraphQL, but that count returned 0 while the push banner reported 2 moderate alerts, so the count cannot be trusted. It cannot write rulesets, read Actions permissions, list secrets, or read code-scanning and secret-scanning alerts. Those endpoints return 403 `Resource not accessible by integration`, so the owner must make the remaining settings changes in the GitHub UI.

## Owner-only settings

These steps need a GitHub account with repository administration permission. They cannot be applied with the current automation token.

1. Branch rules for `main` — done through ruleset `1`.
   - Done: block force pushes and deletions.
   - Done: require status checks `roadmap` and `verify`.
   - Remaining: require a pull request before merging and require conversation resolution. Set required approvals to `0` for this single-maintainer repository.
   - Remaining: decide whether to keep the repository roles and integrations on the bypass list.
2. Open `Settings > Code security and analysis`.
   - Done: Dependabot alerts are enabled.
   - Confirm: the 2 moderate alerts currently reported on `main`, and Dependabot security updates.
   - Confirm: secret scanning and push protection if the repository plan offers them.
3. Open `Settings > General > Pull Requests`.
   - Done: automatic deletion of head branches after merge.
   - Done: squash merging is the only enabled merge method.
4. Open `Settings > Actions > General`.
   - Confirm the default workflow token is read-only.
   - Disable the option for Actions to create and approve pull requests unless a workflow needs it.
5. Create the first release when the release process is ready.
   - Tag a tested commit on `main` as `vX.X.X`.
   - The tag-triggered release workflow from R42 builds notes from conventional commits and publishes the GitHub release.
   - `.github/release.yml` is for a manual GitHub-generated release from the UI; the automated workflow does not read it.
   - No tag or release exists yet.

## Repository-side changes in this audit

- Added bug-report and feature-request issue forms, plus a template chooser that disables blank issues.
- Added `SECURITY.md` with private vulnerability reporting and safe-handling rules.
- Added `.github/release.yml` with release-note categories for the labels already used by the repository.
- Created the missing `breaking-change` label on 28 November 2026 so the release-note category resolves.
- Expanded the pull request template with type-check, UI-audit, and diff-hygiene checks.
- Changed CI dependency installation from `npm install` to `npm ci`.
- Removed the CI path ignore so required checks run for documentation-only pull requests.
- Made the roadmap gate run when a pull request is edited, so adding `Roadmap: Rxx` after opening a PR re-runs the check.
- Made the roadmap gate pass explicitly for Dependabot PRs instead of skipping the job, so the job can be a required check.
- Disabled checkout credential persistence in CI.

## Verification

- `npm ci --legacy-peer-deps`
- `npm run audit:security` (4 moderate, 0 high, 0 critical)
- `npx tsc --noEmit`
- `npm run lint`
- `npm test`
- `npm run build`
- `git diff --check`
- `gh api repos/bd94fd/fm27-command-hub --jq '{allow_merge_commit,allow_squash_merge,allow_rebase_merge,delete_branch_on_merge}'`
- `gh api repos/bd94fd/fm27-command-hub/rules/branches/main`
- `gh api graphql` for `hasVulnerabilityAlertsEnabled` and `vulnerabilityAlerts.totalCount`. The count returned 0, but the push banner reported 2 moderate alerts; treat the count as unverified.
- `gh label list` to confirm every `.github/release.yml` category label exists
- A tracked-file scan for `.env*`, key files, and high-confidence token patterns. The only matches are deliberately fake test keys.

## Follow-ups

- The owner adds the pull-request rule and confirms the remaining security toggles, then this audit is re-run.
- The first release tag is a release decision, not part of this audit.
- R03 owns the wider real-save regression set. R42's release workflow is already in place.
