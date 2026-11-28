# Privacy-friendly usage signals

R46 adds first-party usage signals so the next roadmap item can be chosen from
how the app is used rather than from guesswork. The signal is deliberately
small and contains no save data.

## What is sent

The browser and server share one allow list in `src/types/usageSignals.ts`:

| Field | Values |
| --- | --- |
| `name` | `section_view`, `feature_open` |
| `section` | `hub`, `squad`, `tactics`, `transfers`, `matches`, `staff`, `setpieces` |
| `feature` | `analyst_prompt`, `save_import`, `backup_export`, `backup_restore`, `share_open`, `shared_view_open`, `knowledge_base_open`, `command_palette_open`, `calibration_open`, `player_detail_open`, `staff_detail_open` |
| `transport` | `phone`, `server` (only with `save_import`) |
| `appVersion` | a short version string such as `1.0.0` |
| `receivedAtIso` | set by the server, never trusted from the browser |

A section event is sent when the visible section changes. A feature event is
sent when one of the listed actions is used. The `save_import` event says only
whether the save was decoded on the phone or by the server; it does not carry a
file name, club, date, player or save payload.

## What is never sent

- No club, player, staff, contract, wage, transfer or match values.
- No `.fm` file, decoded payload, save fingerprint or file name.
- No Analyst prompt, response, report or chat history.
- No cookie, device id, session id, account, email, IP-address field, user
  agent, referrer, route with a query string or timestamp from the browser.
  The host still sees the connection, as any web server does; that address is
  not copied into the event or the app's log line.
- No third-party analytics, advertising or tracking script.

The existing error report is separate. It is redacted before it leaves the
browser and again on the server; it now adds the current section name (for
example `matches`) so an error can be placed on a screen without collecting the
screen's data. See `docs/security-review.md`.

## How it is sent

`src/utils/usageSignals.ts` keeps a small in-memory queue. It sends at most 20
events, waits about five seconds, and also flushes when the page is hidden or
closed. Nothing is written to localStorage except the on/off preference.

The endpoint is `POST /api/fm27/usage`. The server validates the version, name
and every value again with `server/usageSignals.ts`, drops unknown fields, and
logs one line per accepted event:

```
[FM27 usage] {"type":"usage","v":1,"name":"feature_open","feature":"save_import","transport":"phone","receivedAtIso":"…","appVersion":"1.0.0"}
```

The endpoint is behind the same optional `HUB_ACCESS_TOKEN` and rate limiter as
the rest of `/api/fm27`. It accepts 1–20 events and a body of at most 8 KB.

## How to read the numbers

The server keeps aggregate counters for the life of the process:

```
curl https://<your-host>/api/fm27/usage-summary
# with a token:
curl -H "x-hub-access-token: $HUB_ACCESS_TOKEN" https://<your-host>/api/fm27/usage-summary
```

The response contains `startedAtIso`, `total`, `byName`, `bySection`,
`byFeature` and `byTransport`, and never the raw events. The counters reset on
each Render deploy or restart, so they answer "since this deploy". For a longer
window, filter the host's logs for `[FM27 usage]` and count them in a
spreadsheet. No extra database or paid service is involved.

This is intentional: a durable analytics store would add a data-retention
decision, a new dependency and a new privacy surface for a one-person app. If
the logs become too short-lived, the next step is a deliberate choice of sink,
not a silent third-party tag.

## Turning it off

Usage signals are on by default because they carry no personal data. They are
off automatically when the browser sends either:

- `navigator.globalPrivacyControl === true` (Global Privacy Control), or
- `navigator.doNotTrack === '1'` / `window.doNotTrack === '1'` (Do Not Track).

The user can also turn them off on the device:

- mobile: More sheet → Privacy → Usage signals;
- desktop: Command palette (Ctrl/Cmd+K) → “Usage signals: On” → select it.

The choice is stored in `localStorage` under `fm27_usage_signals_v1`. Turning it
off clears anything already queued and sends nothing further. Because the
preference is local, it is per browser profile and survives a reload. Clearing
site data turns the signal back on unless the browser also sends a privacy
signal.

## Files and tests

- `src/types/usageSignals.ts` — the shared allow list.
- `src/utils/usageSignals.ts` — the queue, sender, preference and lifecycle.
- `src/utils/usageSignals.test.ts` — allow list, opt-out, DNT/GPC, batching,
  queue clearing and subscriber notification.
- `server/usageSignals.ts` — server validation, redaction by omission, logging
  and aggregate counters.
- `server/usageSignals.test.ts` — unknown fields and values are rejected.
- `server/routes.test.ts` — endpoint contract and aggregate-only summary.
- `src/components/MobileMoreSheet.tsx` — the on/off switch.
- `src/components/CommandPaletteModal.tsx` — the desktop switch.
- `src/utils/errorReport.ts` — adds the current section to an error report.

The unit tests are in the normal suite, so `npm test` and
`npm run test:coverage` cover them.
