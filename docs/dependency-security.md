# Dependency security

What Dependabot reports, why some alerts stay open, and what would let us close them.

## Resolved alerts via overrides: glob and minimatch

Two moderate advisories previously reached us through one build-only chain (four packages were reported because the advisory propagated up the tree):

```
vite-plugin-pwa 2.0.0  (build-only dependency)
└── workbox-build 7.4.1
    └── glob 11.1.0  (overridden to ^14.0.9)
        └── minimatch 10.2.6  (overridden to ^11.0.13)
```

| Advisory | Package | Affected | Patched in | Status |
| --- | --- | --- | --- | --- |
| [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) — AbortSignal cancellation bypass allows post-timeout filesystem traversal | `glob` | 9.0.0 – 14.0.1 | 14.0.2 | Cleared via `package.json` override (`^14.0.9`) |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) — denial of service via globparts amplification | `minimatch` | 7.0.0 – 11.0.0 | 11.0.1 | Cleared via `package.json` override (`^11.0.13`) |

Both are transitive and build-time only (`vite-plugin-pwa`, `workbox-build`, `glob`, and `minimatch` never ship in `dist/` or `sw.js`).

## Current mitigation (`package.json` overrides)

- `package.json` sets `"overrides": { "glob": "^14.0.9", "minimatch": "^11.0.13" }` (added in R169 / PR #280), which resolves both transitive advisories together and brings `npm audit` to **0 vulnerabilities** without breaking the CommonJS `workbox-build` pipeline or emptying the service worker precache.
- Overriding `minimatch` alone under `glob@11` had previously broken brace expansion (`**/*.{js,css,html,svg,png,woff2,json}`) and emptied the precache to 0 files; pairing `glob@^14.0.9` with `minimatch@^11.0.13` keeps the precache intact and verified by `npm run verify:precache`.
- Remove both entries from `package.json` `overrides` once `workbox-build` (via `vite-plugin-pwa`) natively upgrades to `glob@^14`, and keep `npm run verify:precache` in CI as the precache guard.

## The guards we added instead

- `npm run audit:security` runs `npm audit` at the `high` threshold. It fails on a high or critical advisory in any dependency, while allowing the known moderate build-only pair. CI runs it immediately after install.
- `npm run licenses:check` reads `package-lock.json`, counts the licence of every production package, and fails on an unknown or unapproved licence. CI runs it after the security check.
- `npm run verify:precache` reads `dist/sw.js` and fails when the precache list is empty, short, missing `index.html`, or missing any JS bundle. CI runs it straight after `npm run build`, so a future dependency change that quietly empties the precache turns the build red instead of shipping.

The licence allow list is in `scripts/check-licenses.mjs`. It covers the permissive licences in use (MIT, ISC, BSD, Apache-2.0, 0BSD, BlueOak-1.0.0), the OFL font licences, the CC-BY data notice for `caniuse-lite`, and MPL-2.0 for the unmodified `lightningcss` binaries. A new dependency with a different licence needs a deliberate update to that list and a note here, rather than a silent pass.

## Outdated packages reviewed in R44

`npm update` moved the in-range packages to their newest compatible versions: Vite `8.3.8` to `8.4.0`, `lucide-react` `1.78.0` to `1.83.0`, `@types/node` `26.6.6` to `26.6.11` and `@types/react` `19.3.0` to `19.3.3`. The production build, precache, unit and coverage gates all pass on those versions.

`virtua` stays at `0.55.0`. The newest is `0.56.0`, but it is a `0.x` minor, the library drives the virtualised lists, and the workspace has no real save available to exercise those lists. A dependency bump without that check would be a guess; take it when a save is back and the smoke or device gate can cover it.

`vite-plugin-pwa` has no newer release. The audit suggestion to downgrade to `1.1.0` is still rejected for the reason above: it is a major downgrade and its older `workbox-build` line still contains `glob` in the affected range.

## When to revisit

- `workbox-build` starts depending on `glob@^14` (likely workbox 8), or
- we replace `vite-plugin-pwa` with our own service worker.

Then run `npm audit`, bump, and confirm `npm run verify:precache` still reports about 100 files.

Do not add `ignore` rules for `glob` or `minimatch` in `dependabot.yml`: that would also suppress the security PR when a real fix lands.
