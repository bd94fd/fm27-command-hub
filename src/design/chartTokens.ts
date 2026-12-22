/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical five-tone SVG & chart hex color tokens for FM27 Command Hub (R704).
 * Mirrors the five canonical Tailwind semantic hue families (emerald, sky,
 * amber, rose, slate) from src/design/statusTokens.ts so SVG fills, strokes,
 * inline markers, and chart palettes stay synchronized with UI badges.
 */

export const CHART_COLORS = {
  emerald: {
    50: '#ecfdf5',
    100: '#d1fae5',
    200: '#a7f3d0',
    300: '#6ee7b7',
    400: '#34d399',
    500: '#10b981',
    600: '#059669',
    700: '#047857',
    800: '#065f46',
    900: '#064e3b',
    950: '#022c22',
  },
  sky: {
    50: '#f0f9ff',
    100: '#e0f2fe',
    200: '#bae6fd',
    300: '#7dd3fc',
    400: '#38bdf8',
    500: '#0ea5e9',
    600: '#0284c7',
    700: '#0369a1',
    800: '#075985',
    900: '#0c4a6e',
    950: '#082f49',
  },
  amber: {
    50: '#fffbeb',
    100: '#fef3c7',
    200: '#fde68a',
    300: '#fcd34d',
    400: '#fbbf24',
    500: '#f59e0b',
    600: '#d97706',
    700: '#b45309',
    800: '#92400e',
    900: '#78350f',
    950: '#451a03',
  },
  rose: {
    50: '#fff1f2',
    100: '#ffe4e6',
    200: '#fecdd3',
    300: '#fda4af',
    400: '#fb7185',
    500: '#f43f5e',
    600: '#e11d48',
    700: '#be123c',
    800: '#9f1239',
    900: '#881337',
    950: '#4c0519',
  },
  slate: {
    50: '#f8fafc',
    100: '#f1f5f9',
    200: '#e2e8f0',
    300: '#cbd5e1',
    400: '#94a3b8',
    500: '#64748b',
    600: '#475569',
    700: '#334155',
    800: '#1e293b',
    900: '#0f172a',
    950: '#020617',
  },
  white: '#ffffff',
} as const;

export const CANONICAL_CHART_HEX_ALLOWLIST: ReadonlySet<string> = new Set<string>([
  ...Object.values(CHART_COLORS.emerald),
  ...Object.values(CHART_COLORS.sky),
  ...Object.values(CHART_COLORS.amber),
  ...Object.values(CHART_COLORS.rose),
  ...Object.values(CHART_COLORS.slate),
  CHART_COLORS.white,
  '#000',
  '#000000',
]);

/**
 * Checks whether a hex color literal (e.g. `#38bdf8`) belongs to the canonical
 * five-tone chart palette allowlist.
 */
export function isCanonicalChartHex(hex: string): boolean {
  return CANONICAL_CHART_HEX_ALLOWLIST.has(hex.trim().toLowerCase());
}
