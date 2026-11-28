# Dependency security

What Dependabot reports, why some alerts stay open, and what would let us close them.

## Open alerts: glob and minimatch

Two moderate advisories reach us through one build-only chain (four packages are reported because the advisory propagates up the tree):

```
vite-plugin-pwa 2.0.0  (build-only dependency)
└── workbox-build 7.4.1
    └── glob 11.1.0
        └── minimatch 10.2.6
```

| Advisory | Package | Affected | Patched in |
| --- | --- | --- | --- |
| [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) — AbortSignal cancellation bypass allows post-timeout filesystem traversal | `glob` | 9.0.0 – 14.0.1 | 14.0.2 |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) — denial of service via globparts amplification | `minimatch` | 7.0.0 – 11.0.0 | 11.0.1 |

Both are transitive, both are `moderate`, and neither ships to a browser: `vite-plugin-pwa`, `workbox-build`, `glob` and `minimatch` are build-time only and none of them appear in `dist/` or `sw.js`.

## Why they are not patched yet

- `vite-plugin-pwa@2.0.0` is the newest release and depends on `workbox-build@^7.4.1`; `workbox-build@7.4.1` is also the newest release and pins `glob@^11.0.1`.
- The `glob` fix only exists in 14.0.2, which is `"type": "module"` and ESM-only. Forcing it under a CommonJS consumer like `workbox-build` breaks the build.
- The `minimatch` fix (11.0.1) is outside `glob@11`'s own range (`^10.1.1`). Forcing it was tested and rejected: with `overrides: { "glob": { "minimatch": "^11.0.1" } }` the build still succeeded but the service worker precached **0 files instead of 102**, with only a warning ("One of the glob patterns doesn't match any files"). minimatch 11 no longer expands the `**/*.{js,css,html,svg,png,woff2,json}` brace pattern the way glob 11 expects. Offline support would have died silently.
- Dependabot's own suggested "fix" is to downgrade `vite-plugin-pwa` to 1.1.0. That is a major downgrade of a working plugin and does not help: every `glob` from 9.0.0 to 14.0.1 is affected, so the older `workbox-build` line is vulnerable too. The Dependabot update jobs for these two packages fail with `dependency_still_vulnerable`, which is expected.

Practical exposure is close to zero. Both advisories need attacker-controlled glob patterns and timeouts; every pattern we pass is a literal in `vite.config.ts`, and no user input reaches the build.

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
