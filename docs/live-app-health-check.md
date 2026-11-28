# Live app health check

Checked 28 November 2026 against the production deployment at
<https://fm27-command-hub.onrender.com>.

## Method and scope

- Headless Chromium 156 through the Playwright MCP server.
- Desktop at 1440×900 and phone at 390×844.
- A separate Android user-agent context at 390×844 for the decode default only.
- Walked the first-run screen, the save-file help, all six sections, the mobile
  More sheet, the command palette and the Tab order.
- Read console messages and API requests after each pass.

No real `.fm` save was present in the workspace at the time of the first pass.
This check covers first-run and empty states. A loaded-state follow-up appears
below after the three reference saves were recovered.

## What passed

- The page loaded with the expected title. No console errors, no warnings and no
  failed API calls. `GET /api/fm27/decode-status` returned 200 and
  `POST /api/fm27/usage` returned 202.
- At 390 px, `document.documentElement.scrollWidth` stayed at 390 on the
  first-run screen, the help disclosure and the six section empty states. No
  horizontal page scroll.
- All six sections could be reached from the desktop tabs. The URL followed the
  section, for example `?tab=squad`, `?tab=tactics&panel=pitch`,
  `?tab=recruitment`, `?tab=matches` and `?tab=staff`.
- Each empty state said what was missing, what would appear, and offered
  **Open the Hub to import**.
- The save-file help opened and named the Windows, Mac, Game Pass and custom
  install cases.
- The Android context selected **On this phone** with `aria-pressed="true"` and
  left **Server backup** unpressed. Desktop selected **Server backup**. This
  matches the phone-first decode rule.
- The mobile More sheet opened as a named dialog. Escape closed it and focus
  returned to the **More** button.
- Ctrl+K opened the command palette, the search field took focus, recent views
  were listed and Escape closed it.
- Mobile bottom-navigation buttons measured 46 px high, above the 36 px floor.
  The active **More** button was visually highlighted on Staff.

## Findings

### 1. Desktop keyboard users cannot start an import

Severity: major for keyboard and screen-reader users.

The two visible import controls are labels for hidden file inputs:

- `label[for="welcome-fm-upload"]` — **Import .fm Save File**
- `label[for="chat-multi-file-upload"]` — **Import .fm / Image**

Both labels have `tabIndex -1`. Their inputs have `display: none`. At 1440 px the
header **Sync .fm** button is also `display: none`. In the tested Tab order,
focus moves from the header **Restore** button to the save-file summary and then
to **On this device**, skipping both import controls entirely.

A mouse works. A keyboard or screen-reader user on desktop has no tested way to
open the file picker. Mobile keeps the visible **Sync .fm** button, so the phone
path is not blocked in the same way.

Resolved in R51 on 28 November 2026: both visible import controls are real
buttons that open their hidden file inputs, and the header **Sync .fm** button is
visible on desktop. Tab reached both import buttons at 390 and 1440, and Enter
opened the picker and imported the real save.

### 2. The Transfers empty state prints zero money

Severity: medium, because it conflicts with the missing-data rule.

With no save loaded, the Transfers header shows:

- `Projected Savings (Unbanked)` with `Banked: £0/wk · 0 sell · 0 exit`
- `Renew / Youth Protection` with `0 U21 protected · 0 exp ≤12m`
- `Senior Depth & Succession` with `0 Senior · 0 U21/Res`

The main values beside these summaries are `--`, and the page also says
**Awaiting .fm Save**. The zero money label is therefore not a real figure. A
value the save lacks must print blank or be explained, never zero.

Resolved in R52 on 28 November 2026: the three sub-labels are hidden until a
save supplies at least one player, so the cards keep `--` and no invented zeros.
A loaded save keeps real zero values. Two server-rendered tests cover both
states.

### 3. Mobile More has no announced active state

Severity: minor.

On Staff and Matches at 390 px, the **More** button carries the active colour and
background classes, so sighted users can see it. Its DOM has `aria-expanded`
but no `aria-current`. A screen reader is not told that the current section sits
inside More.

Resolved in R51 on 28 November 2026: `isMobileNavItemCurrent` maps Staff and
Matches to More, so the button carries `aria-current="page"` there while
`aria-expanded` still reports the sheet.

### 4. Low observation: old shorthand remains in two places

R22 says the old first-run shorthand is gone. The live Tactics tab and the More
sheet still say **Playbook v2.0**, and the command palette and knowledge base use
the same words. This may be an intentional product name. It is recorded here so
the wording is a decision rather than an accident. No follow-up was opened.

## Loaded-state follow-up

The three saves named in `tests/fixtures/real-saves/manifest.json` were still in
the previous conversation's paused sandbox. They were copied into this
workspace, and all three SHA-256 hashes matched the manifest.

- `npm run smoke:e2e -- --save=.agents_tmp/uploads/auto_save.fm` passed 52
  checks across desktop and mobile. It covered import, all six sections, the
  Analyst fallback, backup, restore and reload.
- The three-save real-save regression passed 4 tests in 54 seconds. Every
  decoder fingerprint matched.
- The local server had no `fmsave`, so the smoke run used the phone decoder on
  both profiles. The server upload path was not exercised.

## Limits

- The first pass covered first-run and empty states. The loaded-state screens
  were covered by the smoke run above, not by a manual walk.
- Headless Chromium only. No physical phone, iPhone Safari, Firefox or installed
  PWA.
- No screen-reader run. The keyboard order was checked, but a real screen reader
  was not driven.
- The Android user-agent context proves the default control state, not a real
  phone decode or a real upload.

## Follow-ups

- R51: done. Import is reachable by keyboard, desktop has a visible import path
  and the active mobile section is announced.
- R52: done. The no-save Transfers summary no longer prints zero money.

No application code changed during this audit; R51 and R52 fixed the findings afterwards.
