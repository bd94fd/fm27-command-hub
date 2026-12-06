---
name: fm27-release-check
description: Run the FM27 release gate before pushing or merging. Use when a change is ready for verification, when CI fails, or when preparing a pull request.
---
# FM27 release check

Run the unified pre-push gate from the repository root (`PYTHONPYCACHEPREFIX=/tmp/fm27-pycache` is automatic):

```bash
npm run verify:gate
```

- Screen or layout changes: add `-- --browser=ui --save=.agents_tmp/uploads/auto_save.fm`.
- Save-flow, decoder, or offline changes: add `-- --browser=save --save=.agents_tmp/uploads/auto_save.fm`.
- Dependency or lockfile changes: also run `npm run audit:security` and `npm run licenses:check`.

## Before the gate

- Run `git status` and stage only files changed for the task.
- Never commit `.agents_tmp/`, real `.fm` saves, decoded payloads, `node_modules`, `dist`, or `__pycache__`.
- Python decoder files (`public/*.py`) and `?v=` cache busters are editable when needed unless explicitly excluded by the user; when `fm-save-mapper.py` or `fm-save-worker.js` changes, bump every synced `?v=` reference in the same PR.

## Pull request

- Open a ready-for-review PR (never draft unless asked) with `Roadmap: Rxx`, what changed in plain English, exact checks and results, `Skills applied:`, and `MCP checked:`.
- Merge automatically once `roadmap`, `verify`, and `Vercel` checks pass.
