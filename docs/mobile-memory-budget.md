# Mobile memory budget and large-save fallback (R17)

Date: 26 November 2026
Status: guardrails added and unit-tested; physical Android confirmation remains

## The constraint

The deployment is declared as Render's free plan (`render.yaml`), while the local benchmark measured the server process tree peaking at about 1.2–1.3 GB during a 252 MB save decode. A 512 MB host therefore cannot reliably decode the largest saves. When the host kills the Python child, the Hub already returns a 507 and switches to the local browser decoder.

That fallback is the risk this change addresses: a phone asked to start a Full Sync browser decode after the server ran out of memory is likely to run out of memory too.

## Existing limits (audited)

| Layer | Limit | Effect |
| --- | --- | --- |
| Upload chunk | 2 MB | Small peak buffer; 4 parallel chunk writes on desktop and mobile, with file reads serialized so cloud providers never deadlock. |
| Browser worker buffer | 64 MB | Above this, an ArrayBuffer is refused; the file-picker WORKERFS path is zero-copy. |
| Server upload | 1 GB | Rejected before upload. |
| Pending uploads | 2 GB | Caps concurrent upload sessions. |
| Server stdout | 100 MB | Guards against a runaway payload. |
| Concurrent native decodes | 1 | Prevents two Python decoders competing for the same memory host. |

## Change

- Phones now default to **On this phone** decoding. The server upload is an explicit **Server backup** choice. This keeps the 242 MB upload off the phone and avoids waiting on Render's free CPU.
- The phone's Pyodide runtime is warmed in the background when the device has enough memory and is not on a data saver or 2G connection. The warmup starts before the user picks a save, so the first import skips most of the Python boot.
- New pure helper `src/utils/saveMemoryBudget.ts` classifies a large save (200 MB or more), a low-memory device (4 GB or less reported) and the fallback sync mode.
- A browser fallback keeps Full Sync whenever the device has enough memory. A large save on a device reporting 4 GB or less, or on a mobile device whose browser omits `navigator.deviceMemory` (such as iOS/iPadOS Safari), is upgraded to Fast Sync while desktop browsers keep Full Sync.
- A phone that reports enough memory keeps Full Sync. A real 242 MB save completed in Full Sync on a phone in 162 seconds without crashing.
- The fallback progress label names the chosen mode, and the server/client out-of-memory copy no longer claims a fixed 512 MB tier.

## Verification

- Unit tests cover the large-save threshold, low-memory detection, adequate-memory Full Sync, low-memory Fast Sync, small saves and explicit Fast Sync.
- TypeScript, lint, the full unit suite, build and the UI audit pass.
- The existing 252 MB repeat-import test exercised the native path, not the browser fallback. No tab crash or OOM was seen.

## Still needed

- Force a 507 on a physical Android Chrome session with a real 250–265 MB save and confirm the fallback starts in Fast Sync and completes without a tab crash.
- Repeat the same run in the installed PWA with a dropped connection.
- Only tune chunk size or worker memory further if those runs show a specific bottleneck. Mobile uses 4 parallel 2 MB writes with serialized reads; the phone-first decoder is the main path.
