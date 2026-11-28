# Browser and MCP tooling setup

Last updated: 28 November 2026.

## What is configured in Google Antigravity

Browser automation in this repository does not require MCP servers to be installed. Every browser gate (`ui:audit`, `mobile:audit`, `bug:hunt`, `smoke:e2e`, `a11y:audit`, `keyboard:audit`, `offline:check`) drives headless Google Chrome (`/usr/bin/google-chrome`) directly over Chrome DevTools Protocol via `scripts/lib/browser.mjs` with zero extra npm dependencies.

If `playwright` or `chrome-devtools` MCP servers are also enabled in the host environment, follow this selection order:

1. **Playwright MCP** — live UI inspection, clicking, screenshots and console checks.
2. **Chrome DevTools MCP** — performance traces, long tasks, memory and network diagnostics.
3. **Repo CDP scripts (`npm run mobile:audit`, `npm run bug:hunt`, `npm run ui:audit`, `npm run smoke:e2e`)** — repeatable, real-save gates and before/after measurements.

Do not use an MCP server and a repo script for the same check in one pass.

## Verify in a new conversation

- Every PR and final summary must state `MCP checked:` with the result. Example:
  `MCP checked: playwright, chrome-devtools not exposed in this session (used headless Chrome over CDP via scripts/lib/browser.mjs)`.
- The browser binary in the Google Antigravity VM is `/usr/bin/google-chrome`. If a script defaults to `chromium`, pass `CHROME_BIN=/usr/bin/google-chrome` (or use `mobile:audit` / `bug:hunt`, which auto-detect `google-chrome`).

## If Chrome DevTools fails to launch its browser

Symptom: the tools are listed, but every call fails with
`Protocol error (Target.setDiscoverTargets): Target closed`. That is Chromium
exiting at start, not a missing tool.

Cause in this sandbox: Chromium cannot create a sandbox as root. Verified
directly on 26 November 2026:

- `/usr/bin/chromium --headless --dump-dom about:blank` exits 1 with
  `No usable sandbox!`;
- the same command with `--no-sandbox` exits 0.

Fix: pass the flag to Chrome through the server, because the server launches the
browser itself. Use `--chromeArg=--no-sandbox` in the server arguments, which is
now part of the recommended command in the table above. Playwright already had
`--no-sandbox`; Chrome DevTools did not, which is why only one of the two worked.

Applying it needs the account-level MCP settings plus a new conversation, since
a running conversation cannot reload its MCP servers.

## Safety

- Both servers run headless and use an isolated browser profile.
- Playwright file access is restricted to the workspace by default.
- Chrome DevTools file access is restricted to the OS temp directory because the
  client does not request MCP roots.
- Chrome DevTools sends no trace URLs to the CrUX API (`--no-performance-crux`)
  and has usage statistics disabled.
- Do not expose save files, tokens or personal data to either browser server
  beyond what the task needs.
