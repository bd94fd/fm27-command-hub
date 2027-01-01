# Navigation and information architecture

Where every destination lives, what the address bar says, and what Back does.
For the full machine-checked inventory of tabs, sub-panels, overlays, and endpoints, see [`docs/app-map.md`](./app-map.md) (verified by `npm run check:app-map`).

## The map

Six top-level tabs, with 25 URL-mapped sub-panels across all six tabs (0 local-only).

| Tab | URL | Panels inside it |
| --- | --- | --- |
| Hub & Analyst | `?tab=sync` | `analyst` (Analyst), `league` (League), `finances` (Finances), `journey` (Journey), `quality` (Diagnostics, Developer Mode only) |
| Squad | `?tab=squad` | `table` (Squad List), `analytics` (Analytics), `compare` (Compare), `training` (Training), `progression` (Progression), `medical` (Medical) |
| Tactics & Corners | `?tab=tactics` | `pitch` (Pitch XI), `prep` (Match Prep), `setpieces` (Set Pieces) |
| Transfers | `?tab=recruitment` | `decisions` (Contracts & Loans), `shortlist` (Shortlist), `audit` (Depth Audit), `raids` (Relegated Raids) |
| Matches | `?tab=matches` | `matches` (Match Log), `trends` (Trends & xG) |
| Staff | `?tab=staff` | `directory` (Directory), `matrix` (Matrix), `chart` (Org Chart), `jobs` (Job Market), `targets` (Hire Targets) |

On a phone, `AppHeader.tsx` renders a sticky top 5-tab section bar (`Hub · Tactics · Matches · Squad · Transfers`) with zero bottom tab bar. `Staff`, `MobileClubHome`, Save Library, FM27 Knowledge Base, backup/share, and settings live inside `MobileMoreSheet` opened from the header Menu button.

Panels for all six tabs (`sync`, `squad`, `tactics`, `recruitment`, `matches`, and `staff`) are addressable with `?panel=`:

```
/?tab=sync&panel=league          Hub opens on League
/?tab=sync&panel=finances        Hub opens on Finances
/?tab=squad&panel=training       Squad opens on Training
/?tab=tactics&panel=setpieces    Tactics opens on Set Pieces
/?tab=recruitment&panel=shortlist Transfers opens on Shortlist
/?tab=matches&panel=trends       Matches opens on Trends & xG
/?tab=staff&panel=targets        Staff opens on Hire Targets
/?tab=setpieces                  alias for /?tab=tactics&panel=setpieces
```

Panel ids are checked against the tab that owns them. An id that does not belong there, or a tab that does not exist, is dropped and the URL is rewritten rather than left lying. `?tab=matches&panel=finances` becomes `?tab=matches`, and `?tab=sync&panel=quality` redirects to `analyst` when Developer Mode is off.

## What Back does

Back unwinds what the user opened, in order, and then leaves the app:

1. A nested sheet closes.
2. A panel returns to the previous panel.
3. A tab returns to the previous tab.
4. The next Back leaves the app.

Each step is one history entry, so the browser's own Back button, Android's system Back and the swipe gesture all behave the same way. A section changed by the app itself, such as a finished import jumping to the Hub, replaces the current entry instead of stacking one the user did not ask for.

## What R21 changed

Before this item, the tab was in the URL but the panel was not. That had three effects: a shared link could not open Finances or Set Pieces, a reload dropped the panel and returned to Analyst Chat or Pitch XI, and Back left the tab entirely instead of returning to the panel the user was on. In-app, `?tab=setpieces` looked like a valid destination but was silently ignored and dumped the user on the Hub.

Now:

- `/src/utils/navigationUrl.ts` is the one place that decides what a URL means: valid tabs, valid panels per tab, defaults, and the `setpieces` alias.
- `useSectionHistory` keeps `{tab, panel}` together in one history entry and one URL. It replaces the old tab-only hook.
- App owns the Hub panel and the Tactics panel, so a panel click and a URL change go through the same path. `AutoSyncWorkspace` and `TacticalWarRoom` report panel changes up rather than keeping their own quiet copy.

## Verification

Measured on the phone-size viewport (390×844) against the production build, after clearing the service worker so the fresh bundle was in use:

| Check | Result |
| --- | --- |
| `?tab=sync&panel=finances` | Finances selected on first paint, URL unchanged |
| Click Save Journey | URL becomes `?tab=sync&panel=journey` |
| Back | Returns to `?tab=sync&panel=finances` with Finances selected |
| `?tab=setpieces` | URL becomes `?tab=tactics&panel=setpieces`, Set Pieces selected, Tactics highlighted in the top mobile bar |
| `?tab=matches&panel=finances` | URL becomes `?tab=matches`, no panel claimed |

Automated: `src/utils/navigationUrl.test.ts` covers parsing, the alias, invalid values, URL building and the Hub panel id mapping; `src/hooks/useHistoryNavigation.test.ts` covers the wiring between App, the Hub and the tactics room. `npm run check:app-map` verifies live tabs and URL panels against `docs/app-map.json`, and `npm run ui:audit` checks both viewports.

## Limits

- Standing on a panel for a while and then reloading returns to that panel, but scroll position inside a long panel is not restored.
- Staff is reached via `MobileMoreSheet` (header Menu button) rather than the 5-tab mobile bar (`Hub · Tactics · Matches · Squad · Transfers`). That is a deliberate trade for a five-slot strip, not an oversight.
