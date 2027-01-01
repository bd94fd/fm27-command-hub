# Design system

R26 / R187 / R191 / R192 / R235 / R236 / R364 / R365 / R366. What the app is
allowed to use, and what automated tests stop you adding.

The point is not a rewrite. It is that six near-identical card backgrounds and
870 hand-written pixel font sizes made the app feel noisy without anyone being
able to say why. They are now a small named scale backed by active CSS
utilities, shared UI primitives, and zero-slack test ratchets.

## Type

R187 introduced semantic `type-*` utility classes in `src/index.css` as the
primary typography standard, establishing a 12px (`0.75rem`) floor for all
standard headings, body copy, labels, and metadata. R191/R235 unified all
headings on four monotonic `heading-*` utilities rendered through
`<SectionHeading>`.

Earlier R26 named tokens (`text-3xs`, `text-2xs`, `text-micro`) remain defined
in `@theme` in `src/index.css` for backwards compatibility with legacy dense
badges and pitch-canvas elements, but they are **legacy or pitch-scoped
tokens** and must not be used for new or migrated labels, headings, metadata,
or controls.

| Token            | Size | Line height | Status & Use                                                                                                                                                  |
| ---------------- | ---- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text-3xs`       | 9px  | 12px        | **Pitch-scoped / reserved.** Forbidden outside pitch canvas files (`InteractivePitchBuilder.tsx`, `PitchBenchRail.tsx`).                                      |
| `text-2xs`       | 10px | 14px        | **Legacy / pitch-scoped.** Do not use for standard labels, metadata, or controls; prefer `type-label`, `type-meta`, or `type-pitch-chip` (pitch canvas only). |
| `text-micro`     | 11px | 16px        | **Legacy.** Retained only for unmigrated dense badges; do not use for new or migrated labels, helper lines, or metadata (use `type-label` / `type-meta`).     |
| `text-xs`        | 12px | 16px        | Minimum standard UI scale (Tailwind default).                                                                                                                 |
| `text-sm`        | 14px | 20px        | Default body (Tailwind default).                                                                                                                              |
| `text-base`      | 16px | 24px        | Headings, mobile inputs, article copy.                                                                                                                        |
| `text-lg` and up |      |             | Screen titles and headline numbers.                                                                                                                           |

Rules:

- Prefer `<SectionHeading>` (`heading-*`) for headings and semantic `type-*` utilities below for all new and migrated UI.
- No `text-[13px]`, no `text-[9.5px]`. Pixel-literal font sizes are banned.
- `text-3xs` is forbidden outside `InteractivePitchBuilder.tsx` and `PitchBenchRail.tsx`.
- Sub-12px tokens (`text-3xs`, `text-2xs`, `text-micro`) are banned on `h1`–`h4`, `p`, and `td` everywhere, and on `th`, `dt`, `label`, `button`, `select`, `input`, and `a` outside pitch canvas files (enforced by `npm run verify:gate`).
- Inputs are forced to 16px below 1024px or on coarse pointers so Android and iOS do not zoom on focus. That rule lives in `src/index.css` and is not part of the scale.

## Surfaces

R192 replaced ad-hoc nested dark boxes with three semantic elevation utilities
defined in `src/index.css` (paired with `:root` and `.dark` CSS custom
properties) plus the borderless `InlineMetricStrip` primitive
(`src/components/shell/InlineMetricStrip.tsx`) for scan-friendly KPI rows:

| Primitive / Utility   | Source                                       | Used for                                                                                                              |
| --------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `surface-recessed`    | `src/index.css`                              | Recessed page canvas, secondary summary rails, nested detail blocks, skeleton wells                                   |
| `surface-elevated`    | `src/index.css`                              | Primary data surfaces (tables, pitch containers, cards, expiring rows)                                                |
| `surface-strip`       | `src/index.css`                              | Borderless header or toolbar strip with a hairline bottom divider                                                     |
| `<InlineMetricStrip>` | `src/components/shell/InlineMetricStrip.tsx` | Compact hairline-divided KPI row (`horizontal`) or stacked summary rail (`stacked`) replacing nested 4-card KPI boxes |

Where raw slate opacity utilities are still needed (or exist in unmigrated
files), only seven opacity values pass the guard test:

| Role            | Class             | Status & Use                                                                                                                          |
| --------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Raised          | `bg-slate-900/70` | Wells and tab rows inside a card                                                                                                      |
| Recess          | `bg-slate-900/50` | Dashed inner panels, nested detail blocks                                                                                             |
| Control         | `bg-slate-800/70` | Buttons and chips sitting on a raised surface                                                                                         |
| Opaque          | `bg-slate-900/95` | Modal panels, sticky table headers, error cards                                                                                       |
| Scrim           | `bg-slate-950/75` | Modal backdrops only. Always paired with `inset-0`                                                                                    |
| Legacy dark box | `bg-slate-950/60` | **Legacy capped token.** Do not use for new or migrated cards/panels; use `surface-recessed`, `surface-elevated`, or `surface-strip`. |
| Legacy overlay  | `bg-slate-950/85` | **Legacy capped token.** Capped repo-wide and banned in flattened hotspots; use `surface-recessed` or `bg-slate-900/95`.              |

The scrim (`bg-slate-950/75`) is deliberately its own value: a test fails if it
appears without `inset-0`, because that means someone used the backdrop colour
as a card.

## Radius

Five roles, in Tailwind terms:

| Role    | Class          | Used for                                                          |
| ------- | -------------- | ----------------------------------------------------------------- |
| Chip    | `rounded-md`   | Badges, tags, keyboard hints, small inline chips, `<StatusBadge>` |
| Control | `rounded-lg`   | Buttons, inputs, small panels                                     |
| Card    | `rounded-xl`   | Cards, panels, chart frames                                       |
| Sheet   | `rounded-2xl`  | Modals, sheets, large hero blocks                                 |
| Pill    | `rounded-full` | Avatars, toggle pills, notification dots, counters                |

Bare `rounded` and `rounded-sm` are retired. They measured 4px and read as a
mistake next to 8px controls. Both now resolve to `rounded-md`.

## Weight

`font-medium`, `font-semibold`, `font-bold`. Nothing thinner, nothing heavier.
The app had four `font-extrabold` headings; they are now `font-bold` like every
other heading.

## Headings & Type roles

### Headings (`heading-*` & `<SectionHeading>`)

Use `<SectionHeading>` (`src/components/ui/SectionHeading.tsx`) instead of raw
`<h1>`–`<h4>` elements. It maps semantic heading levels to the four strictly
monotonic Outfit Variable utilities defined in `src/index.css`:

| Role          | Utility           | Spec                                                               | Default level & use                              |
| ------------- | ----------------- | ------------------------------------------------------------------ | ------------------------------------------------ |
| Page title    | `heading-page`    | Outfit, 20px (`sm:` 24px), bold, leading 1.25, tracking `-0.02em`  | `level={1}` workspace and view titles            |
| Section title | `heading-section` | Outfit, 16px (`sm:` 18px), bold, leading 1.35, tracking `-0.015em` | `level={2}` top-level section and modal headings |
| Card title    | `heading-card`    | Outfit, 14px (`sm:` 15px), bold, leading 1.35                      | `level={3}` card, panel, and sheet titles        |
| Eyebrow       | `heading-eyebrow` | Outfit, 12px, leading 16px, bold, uppercase, tracking `0.06em`     | `level={4}` sub-section eyebrow headings         |

### Non-heading type roles (`type-*`)

Use the R187/R235 semantic `type-*` utility classes defined in `src/index.css`
for KPI figures, body copy, labels, and metadata at a 12px minimum floor:

| Role       | Utility           | Spec                                                           | Use                                                                                                                           |
| ---------- | ----------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| KPI value  | `type-kpi-value`  | JetBrains Mono (tabular), 18px (`sm:` 20px), bold, leading 1.2 | Primary KPI figures and headline stats                                                                                        |
| Body       | `type-body`       | Plus Jakarta Sans, 13px (`sm:` 14px), leading 1.5              | Explanations, onboarding copy, and prose                                                                                      |
| Label      | `type-label`      | 12px, leading 16px, semibold, uppercase, tracking `0.05em`     | KPI labels, table headers (`th`), definition terms (`dt`), form labels, and sub-section eyebrows                              |
| Metadata   | `type-meta`       | 12px, leading 16px                                             | Helper lines, sublabels, badges, status pills, compact buttons, and secondary facts                                           |
| Pitch chip | `type-pitch-chip` | JetBrains Mono (tabular), 10px, leading 13px                   | **Pitch canvas only.** Strictly scoped to fixed-width pitch markers in `InteractivePitchBuilder.tsx` and `PitchBenchRail.tsx` |

Legacy `text-micro` and `text-2xs` classes must not be used for standard labels
or metadata when writing new UI or migrating existing components. Keep standard
labels on `type-label` and metadata/helper copy on `type-meta`.

## Status tones & `StatusBadge`

All semantic status indicators are restricted to five canonical Tailwind hue
families defined in `STATUS_TONE_CLASSES` (`src/design/statusTokens.ts`) and
rendered through `<StatusBadge>` (`src/components/ui/StatusBadge.tsx`), which
locks `rounded-md` geometry, 12px semantic typography (`xs` / `sm`), optional
`interactive` hover styles, and opt-in `live` region semantics:

| Semantic tone | Canonical hue | Used for                                                       |
| ------------- | ------------- | -------------------------------------------------------------- |
| `critical`    | `rose`        | Errors, injuries, bans, expiring-soon risks, sell verdicts     |
| `warning`     | `amber`       | Caution alerts, load management, monitor risks, draws          |
| `positive`    | `emerald`     | Healthy status, wins, elite tiers, primary actions             |
| `info`        | `sky`         | Informational callouts, loans, strong tiers, backup highlights |
| `neutral`     | `slate`       | Unrated, default metadata, secondary counts                    |

Off-palette hues (`purple`, `teal`, `indigo`, `cyan`, `orange`, `violet`,
`red`, `blue`, `lime`) and non-canonical SVG/chart hex literals are banned
across `src/components/` and `src/utils/` by the R236/R365/R704 status palette
gate in `src/utils/designSystem.test.ts`; use canonical chart hex tokens from
`src/design/chartTokens.ts` (`CHART_COLORS` / `CANONICAL_CHART_HEX_ALLOWLIST`).

## Primary & semantic actions (`<PrimaryButton>` / `<ActionButton>`)

Every solid semantic CTA button across the workspace uses the shared
`<PrimaryButton>` / `<ActionButton>` primitive (`src/components/ui/PrimaryButton.tsx`,
plus `getActionButtonClassName` for `<label htmlFor="...">` file-picker triggers) so
top-bar controls, empty-state CTAs, modal confirms, recovery banners, and staff actions
share one visual contract:

| Variant | Fill & ink polarity | Focus ring | Used for |
| --- | --- | --- | --- |
| `primary` (default) | `bg-emerald-500 hover:bg-emerald-400 text-slate-950` (~9.1:1 WCAG AAA) | `focus-visible:ring-emerald-400` | Primary workspace CTAs (Import, Export Routine, Save, Run Full Sync) |
| `danger` | `bg-rose-600 hover:bg-rose-500 text-white` (~4.7:1 WCAG AA) | `focus-visible:ring-rose-400` | Destructive confirms and error recovery retries |
| `warning` | `bg-amber-400 hover:bg-amber-300 text-slate-950` (~11.9:1 WCAG AAA) | `focus-visible:ring-amber-400` | Paused sync, partial recovery, cross-tab conflict, and live-AI retry actions |
| `info` | `bg-sky-500 hover:bg-sky-400 text-slate-950` (~7.5:1 WCAG AAA) | `focus-visible:ring-sky-400` | Informational prompts (Ask Analyst, PWA Install) |

- **Typography & radius**: `font-semibold` and `rounded-lg` by default (`shape="pill"` opts into `rounded-full` for floating scroll/jump pills)
- **Sizing & touch targets**:
  - `size="md"` (default): `min-h-[44px] desktop-shell:min-h-[36px] px-4 py-2 text-xs`
  - `size="sm"`: `min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 text-xs`
- **Focus & disabled states**: `focus-visible:outline-none focus-visible:ring-2` (variant-matched ring) and `disabled:opacity-50 disabled:cursor-not-allowed`
- **Secondary / inline Ask Analyst triggers (R937)**: When a panel header or card toolbar already carries a primary workspace action and uses a lower-emphasis raw `<button>` for an AI Analyst handoff (`onAskAnalyst*`), use the canonical translucent `sky` outline (`border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 focus-visible:ring-sky-400`) instead of emerald, amber, rose, or slate styling. Standalone solid Analyst CTAs continue to use `<PrimaryButton variant="info">` / `<ActionButton variant="info">`.
- **Active toggle, tab, and radio contract (R647)**: Reserve solid `bg-emerald-500 text-slate-950` strictly for `<PrimaryButton>` primary CTAs. Active toggle, tab, and radio controls (`aria-pressed`, `aria-selected`, `aria-checked`, `role="tab|radio"`, `ToggleButton`, `DisclosureButton`) must use the translucent emerald outline (`bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300`) so active state highlights never compete visually with primary CTAs.
- **Exceptions**: Toggle switch tracks (`role="switch"`), active navigation items (`aria-current`), non-button status indicators (`<StatusBadge>`), and pitch slot markers (`data-pitch-slot-id`) do not use `<PrimaryButton>`.

## Charts (`ResponsiveChartFrame`)

Custom SVG charts use `<ResponsiveChartFrame>` and `useMeasuredChartWidth`
(`src/components/charts/ResponsiveChartFrame.tsx`) to observe the container's
rendered CSS width via `ResizeObserver` and render child SVGs at 1:1 CSS pixels
without `viewBox` text or stroke distortion. Provide a deterministic
`fallbackWidth` and `height` (number or width-derived function) so unit tests
and first paint stay layout-stable.

## Spacing

Stays on the Tailwind scale (`0.5` steps). Pixel literals such as `p-[13px]`
are banned; the guard test fails on them. Card padding roles:

- `p-3` dense stat cards
- `p-4` standard cards
- `px-4 py-3` panel headers with a title and a hint

Half steps such as `p-3.5` and `px-2.5` are legacy, not a target. They are
capped repo-wide with zero slack and banned in all flattened hotspot files;
use standard whole-step values (`p-3`, `p-4`, `px-3`, `px-4`, `py-2`) whenever
adding or touching UI.

## The guard

`src/utils/designSystem.test.ts` and `src/utils/accessibilityContract.test.ts`
scan the source on every `npm test` and `npm run verify:gate`, failing on:

- **R26 base scale**: any `text-[Npx]` or `text-[Nrem]` literal; bare `rounded` or `rounded-sm`/`xs`/`3xl`/`4xl`/`[…]`; surface opacities outside the allowed 7-value table; `bg-slate-950/75` scrim without `inset-0`; `font-thin` … `font-extrabold`, `font-black`; pixel spacing literals
- **R235 / R366 / R704 / R844 typography & heading ratchet**: non-pitch `text-3xs`; non-pitch sub-12px `<button>`, `h1`–`h4`, `p`, `td`, `th`, `dt`, `label`; non-pitch SVG chart `<text fontSize>` below `12px` across `src/components/charts/*.tsx`, `LeagueTrajectoryChart.tsx`, and `MentoringInfluenceMap.tsx`; bold/semibold `text-xs` card/empty-state titles placed above `type-body` prose (`scripts/lib/typography-audit.mjs`); any regression or stale slack against `scripts/typography-baseline.json`; banned raw headings outside `<SectionHeading>` / `heading-*`
- **R236 / R365 / R704 status palette gate**: any `bg|text|border|ring|from|to|via` utility using `purple`, `teal`, `indigo`, `cyan`, `orange`, `violet`, `red`, `blue`, or `lime` in `src/components/*.tsx` or `src/utils/*.ts`, plus any SVG `fill`, `stroke`, inline `style`, or chart palette hex literal in `src/components/**/*.tsx` outside `CANONICAL_CHART_HEX_ALLOWLIST` (`src/design/chartTokens.ts`)
- **R236 / R364 / R538 / R646 / R704 / R770 / R844 / R846 / R878 / R913 / R930 / R978 surface, spacing & status-pill ratchet**: any non-scrim `dark:bg-slate-950` or `bg-slate-950/*` dark box, bare `bg-slate-950` container, `(p|px|py)-(2.5|3.5)` half-step padding, directional `(pt|pb|pl|pr)-(2.5|3.5)` padding, half-step `(gap|gap-x|gap-y|space-x|space-y)-(2.5|3.5)` token, invalid `py-0.2` padding, or AST-detected ad-hoc semantic inline status-pill `<span>` / inline `<div>` (`rounded-md|lg|full` + semantic `bg-*` or imported `.badgeClass` interpolations — including borderless pills, JSX `>` expressions, local helper functions / derived tone variables, and fixed-size `w-5|w-6|w-7` × `h-5|h-6|h-7` semantic pills — + `py-0.5|1` or compact `px-*` sizing including `py-px`, `h-5`, `min-h-[26px]`, and omitted-`py` pills while ignoring `aria-hidden="true"` decorative dots/icons and exempting canonical `STATUS_TONE_CLASSES` / `getStatusBadgeClass` / `getStatusInteractiveBadgeClass`) outside `<StatusBadge>` in all auto-discovered desktop/shared components under `src/components/**/*.tsx` (excluding mobile-only files), or any regression / stale slack against the zero-slack repo-wide caps (`6` dark boxes, `5` bare `bg-slate-950` containers, `23` half-step paddings, `3` directional half-step paddings, `10` half-step `gap`/`space` tokens, `5` inline status pills — all mobile-only)
- **R539 / R647 primary & semantic button AST guard**: `scripts/lib/primary-button-audit.mjs` scans `src/components/**/*.tsx` and rejects (1) solid emerald fills (`bg-emerald-400|500|600|700`) on toggle, tab, and radio `<button>` elements, (2) raw `<button>` elements outside `src/components/ui/PrimaryButton.tsx` using `bg-emerald-400`, `bg-emerald-600`, `bg-emerald-700`, or `bg-emerald-500` paired with `text-white`, and (3) raw solid `bg-rose-*`, `bg-sky-*`, or `bg-amber-*` action `<button>` elements outside `src/components/ui/PrimaryButton.tsx` (exempting `role="switch"`, `aria-current` nav items, and `data-pitch-slot-id` pitch markers)

It scans files that contain `className`, so a local variable called `rounded`
in a helper is not a false alarm.

## Verification

Every design-system change is verified with:

- `npm test` (including `src/utils/designSystem.test.ts` and `src/utils/accessibilityContract.test.ts`)
- `npx tsc --noEmit`
- `npm run build`
- `npm run verify:gate` (formatting, lint, AST typography audit, bundle/budget checks, and test suites)
- Browser audits (`npm run ui:audit`, `npm run a11y:audit`, and `npm run smoke:e2e`) across mobile (`390×844`) and desktop (`1440×900`) viewports confirming the 12px semantic floor, touch-target minimums, and zero horizontal overflow.

## Still not covered

Light theme is still not a shipped state: `index.html` hard-codes
`class="dark"`. Surface tokens in `src/index.css` define both `:root` and
`.dark` custom properties so a light theme would only need a root class toggle,
but nothing depends on that yet.
