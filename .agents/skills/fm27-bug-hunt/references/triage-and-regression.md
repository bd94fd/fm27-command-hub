# Bug Triage, Verification, and Regression Discipline

This reference defines how `fm27-bug-hunt` classifies, verifies, fixes, and records defects across R55, R59, and R65.

## Severity Rubric (from `ROADMAP.md`)

- **P0 (Blocker)**: Data loss, uncaught crash, blank screen, or the user cannot import a save, back up data, or open the app.
- **P1 (Major)**: A main action gives the wrong result or no result. Includes share, export, sync, or any figure shown differently in two places (UI vs Analyst, Finances vs Report).
- **P2 (Minor)**: Layout, scrolling, unclear wording, or minor visual fault. Still gets a regression test, but never blocks a P0 or P1 fix.

## False-Positive Verification (Skeptic Check)

Before logging or fixing a finding from `bug-hunt-walk.mjs`, confirm all four:

1. **Fresh bundle**: `dist/` was rebuilt and the browser ran with HTTP cache disabled and Service Worker cleared.
2. **Real save**: The defect occurred on a real `.fm` save, not an empty state or synthetic fixture.
3. **Expected environment**: Ignore expected local-only absence of optional secrets (for example, `GEMINI_API_KEY` not set in a local offline test) unless the app crashes instead of showing a clean message.
4. **Reproducible steps**: The exact tab, action, and observed error are recorded so another run can confirm the fix.

## Four-Phase Root-Cause & Regression Workflow

1. **Investigate root cause**: Read the stack trace, network response, or DOM state. Identify the exact source file and condition. Never apply a blind workaround.
2. **Check sibling patterns**: Search for the same pattern in related tabs or selectors so the same bug does not survive in a second place.
3. **Write a failing regression test first**: Add a focused test in `src/**/*.test.ts`, `server/**/*.test.ts`, `tests/python/`, or a browser gate that reproduces the bug and fails before the fix.
4. **Implement and re-verify**: Apply the fix, confirm the new regression test passes, run `npm run bug:hunt` on the rebuilt production bundle, and run the full pre-push verification suite.

## Known-Issues Entry Format (`docs/known-issues.md`)

When recording an issue in R59 or R65, include:

```markdown
| ID | Severity | Area | Summary & Repro Steps | Status | Guarding Test |
| --- | --- | --- | --- | --- | --- |
| BUG-001 | P1 | Share & Export | Steps to reproduce... | Open / Fixed | `src/utils/reportExport.test.ts` (or written reason if manual) |
```
