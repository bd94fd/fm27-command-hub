# Design system

R26. What the app is allowed to use, and what a test will stop you adding.

The point is not a rewrite. It is that six near-identical card backgrounds and
870 hand-written pixel font sizes made the app feel noisy without anyone being
able to say why. They are now a small named scale.

## Type

R187 introduced semantic `type-*` utility classes in `src/index.css` as the
primary typography standard, establishing a 12px (`0.75rem`) floor for all
standard headings, body copy, labels, and metadata.

Earlier R26 named tokens (`text-3xs`, `text-2xs`, `text-micro`) remain defined
in `@theme` in `src/index.css` for backwards compatibility with legacy dense
badges and pitch-canvas elements, but they are **legacy or pitch-scoped
tokens** and must not be used for new or migrated labels, headings, metadata,
or controls.

| Token | Size | Line height | Status & Use |
| --- | --- | --- | --- |
| `text-3xs` | 9px | 12px | **Pitch-scoped / reserved.** Forbidden outside pitch canvas files (`InteractivePitchBuilder.tsx`, `PitchBenchRail.tsx`). |
| `text-2xs` | 10px | 14px | **Legacy / pitch-scoped.** Do not use for standard labels, metadata, or controls; prefer `type-label`, `type-meta`, or `type-pitch-chip` (pitch canvas only). |
| `text-micro` | 11px | 16px | **Legacy.** Retained only for unmigrated dense badges; do not use for new or migrated labels, helper lines, or metadata (use `type-label` / `type-meta`). |
| `text-xs` | 12px | 16px | Minimum standard UI scale (Tailwind default). |
| `text-sm` | 14px | 20px | Default body (Tailwind default). |
| `text-base` | 16px | 24px | Headings, mobile inputs, article copy. |
| `text-lg` and up | | | Screen titles and headline numbers. |

Rules:

- Prefer the semantic `type-*` utilities below for all new and migrated UI.
- No `text-[13px]`, no `text-[9.5px]`. Pixel-literal font sizes are banned.
- `text-3xs` is forbidden outside `InteractivePitchBuilder.tsx` and `PitchBenchRail.tsx`.
- Sub-12px tokens (`text-3xs`, `text-2xs`, `text-micro`) are banned on `h1`–`h4`, `p`, and `td` everywhere, and on `th`, `dt`, `label`, and `button` outside pitch canvas files (enforced by `npm run verify:gate`).
- Inputs are forced to 16px below 768px so Android and iOS do not zoom on focus. That rule lives in `index.css` and is not part of the scale.

## Surfaces

The dark theme had six card backgrounds that all looked the same until you put
two next to each other. Five roles remain, all slate, differing only in opacity.

| Role | Class | Used for |
| --- | --- | --- |
| Surface | `bg-slate-950/60` | Cards, panels, empty states |
| Raised | `bg-slate-900/70` | Wells and tab rows inside a card |
| Recess | `bg-slate-900/50` | Dashed inner panels, nested detail blocks |
| Control | `bg-slate-800/70` | Buttons and chips sitting on a raised surface |
| Opaque | `bg-slate-900/95` | Modal panels, sticky table headers, error cards |
| Overlay | `bg-slate-950/85` | Chart tooltips and callouts floating over content |
| Scrim | `bg-slate-950/75` | Modal backdrops only. Always with `inset-0` |

The scrim is deliberately its own value: a test fails if it appears without
`inset-0`, because that means someone used the backdrop colour as a card.

## Radius

Five roles, in Tailwind terms:

| Role | Class | Used for |
| --- | --- | --- |
| Chip | `rounded-md` | Badges, tags, keyboard hints, small inline chips |
| Control | `rounded-lg` | Buttons, inputs, small panels |
| Card | `rounded-xl` | Cards, panels, chart frames |
| Sheet | `rounded-2xl` | Modals, sheets, large hero blocks |
| Pill | `rounded-full` | Avatars, toggle pills, counters |

Bare `rounded` and `rounded-sm` are retired. They measured 4px and read as a
mistake next to 8px controls. Both now resolve to `rounded-md`.

## Weight

`font-medium`, `font-semibold`, `font-bold`. Nothing thinner, nothing heavier.
The app had four `font-extrabold` headings; they are now `font-bold` like every
other heading.

## Type roles

Use the R187 semantic `type-*` utility classes defined in `src/index.css` as the
primary typography standard. Each role pairs font family, size, weight, and
line height so headings, KPI figures, body copy, labels, and metadata maintain
a clear visual hierarchy at a 12px minimum floor:

| Role | Utility | Spec | Use |
| --- | --- | --- | --- |
| Section title | `type-section-title` | Outfit, 16px (`sm:` 18px), bold, leading 1.35 | Top-level section `h2` headings |
| Card title | `type-card-title` | Outfit, 14px, bold, leading 1.35 | Card, panel, and sheet titles |
| KPI value | `type-kpi-value` | JetBrains Mono (tabular), 18px (`sm:` 20px), bold, leading 1.2 | Primary KPI figures and headline stats |
| Body | `type-body` | Plus Jakarta Sans, 13px (`sm:` 14px), leading 1.5 | Explanations, onboarding copy, and prose |
| Label | `type-label` | 12px, leading 16px, semibold, uppercase, tracking `0.05em` | KPI labels, table headers (`th`), definition terms (`dt`), form labels, and sub-section eyebrows |
| Metadata | `type-meta` | 12px, leading 16px | Helper lines, sublabels, badges, status pills, compact buttons, and secondary facts |
| Pitch chip | `type-pitch-chip` | JetBrains Mono (tabular), 10px, leading 13px | **Pitch canvas only.** Strictly scoped to fixed-width pitch markers in `InteractivePitchBuilder.tsx` and `PitchBenchRail.tsx` |

Legacy `text-micro` and `text-2xs` classes must not be used for standard labels
or metadata when writing new UI or migrating existing components. Keep standard
labels on `type-label` and metadata/helper copy on `type-meta`.

## Spacing

Stays on the Tailwind scale (`0.5` steps). Pixel literals such as `p-[13px]`
are banned; the guard test fails on them. Card padding roles:

- `p-3` dense stat cards
- `p-4` standard cards
- `px-4 py-3` panel headers with a title and a hint

Half steps such as `p-3.5` and `px-2.5` are still in the codebase. They are
legacy, not a target. Do not add new ones, and prefer the role values when
touching a card anyway.

## The guard

`src/utils/designSystem.test.ts` scans the source on every `npm test` and fails
on:

- any `text-[Npx]` or `text-[Nrem]` literal
- a bare `rounded`, or `rounded-sm` / `rounded-xs` / `rounded-3xl` / `rounded-[…]`
- a surface opacity outside the table above
- the scrim class without `inset-0`
- `font-thin` … `font-extrabold`, `font-black`
- pixel spacing literals

It scans files that contain `className`, so a local variable called `rounded`
in a helper is not a false alarm.

## What changed, measured

| | Before | After |
| --- | --- | --- |
| Pixel-literal font sizes | 874 | 0 |
| Distinct card background families | 6 | 2 (surface, raised) |
| Distinct surface opacity values | 14 | 7, each with a named role |
| Radius values in use | 7 | 5 |
| Font weights in use | 6 | 3 |

Verified with `npm test` (579 pass), `npx tsc --noEmit`, `npm run build`,
`npm run ui:audit` (PASS, no target under 36px, no horizontal overflow on any of
the six tabs at 360 and 390px), and Lighthouse accessibility 1.00 on Squad,
Staff, Transfers and Hub after the change. No horizontal overflow at 1440px
either. Screenshots reviewed at 390×844 and 1440×900.

## Loaded-save verification

The original R26 pass did not render screens that need a save. That gap is now
closed. On 28 November 2026 the production build loaded the real 252.29 MB
`auto_save.fm` for KVV Zelzate and rendered all six sections at 390×844 and
1440×900:

- Hub & Analyst, Squad, Tactics & Corners, Transfers, Matches and Staff all
  showed their loaded content, including player rows, staff rows, finance cards
  and the empty match state.
- The player profile sheet was opened and its Overview and Attributes tabs were
  checked. The type roles above held: block headings stayed at 12px, labels
  above values at 11px or 10px, and no new pixel, radius or surface literal
  appeared.
- `npm test` passed 1006 tests. `npm run ui:audit` passed with no overflow and no
  touch target under 36px. `npm run a11y:audit -- --save=…` passed 43 checks and
  `npm run smoke:e2e -- --save=…` passed 52 checks across desktop and mobile.
- `impeccable detect --scope type src/components` returned no findings.

This is a visual and structural check, not a pixel-diff regression. The browser
gates and the guard test remain the repeatable proof.

## Still not covered

Light theme is still not a shipped state: `index.html` hard-codes
`class="dark"`. Tokens here are written so a light theme would only need a
`@theme` override of the surface colours, but nothing depends on that yet.
