export interface BundleBudget {
  readonly totalDistBytes: number;
  readonly totalJsGzipBytes: number;
  readonly entryJsGzipBytes: number;
  readonly initialCssGzipBytes: number;
  readonly initialShellGzipBytes: number;
  readonly largestAsyncJsGzipBytes: number;
  readonly fontBytes: number;
  readonly precacheEntries: number;
}

export type BundleMeasurement = BundleBudget;

export const PERFORMANCE_BUDGETS = {
  bundle: {
    // R765: +~15 KB dist / +~4 KB gzip from Loan-In Realism Engine, shortlist filter/badges, dossier panel, and overlay realism parity.
    totalDistBytes: 4_970_000,
    totalJsGzipBytes: 1_125_000,
    entryJsGzipBytes: 142_000,
    initialCssGzipBytes: 30_000,
    initialShellGzipBytes: 180_000,
    largestAsyncJsGzipBytes: 45_000,
    fontBytes: 250_000,
    precacheEntries: 130,
  },
  serverDecode: {
    peakRssMb: 400,
    peakHeapUsedMb: 80,
  },
} as const satisfies { bundle: BundleBudget; serverDecode: Record<string, number> };

const LABELS: Record<keyof BundleBudget, { name: string; unit: 'bytes' | 'count' }> = {
  totalDistBytes: { name: 'total dist size', unit: 'bytes' },
  totalJsGzipBytes: { name: 'app JavaScript (gzip)', unit: 'bytes' },
  entryJsGzipBytes: { name: 'initial JavaScript (gzip)', unit: 'bytes' },
  initialCssGzipBytes: { name: 'initial CSS (gzip)', unit: 'bytes' },
  initialShellGzipBytes: { name: 'initial shell transfer (gzip)', unit: 'bytes' },
  largestAsyncJsGzipBytes: { name: 'largest lazy JavaScript chunk (gzip)', unit: 'bytes' },
  fontBytes: { name: 'font files', unit: 'bytes' },
  precacheEntries: { name: 'service-worker precache entries', unit: 'count' },
};

function formatValue(value: number, unit: 'bytes' | 'count'): string {
  if (unit === 'count') return `${value}`;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  return `${(value / 1024).toFixed(1)} KiB`;
}

export function evaluateBundleBudget(
  measurement: BundleMeasurement,
  budget: BundleBudget = PERFORMANCE_BUDGETS.bundle,
): string[] {
  return (Object.keys(LABELS) as Array<keyof BundleBudget>)
    .filter((key) => measurement[key] > budget[key])
    .map((key) => {
      const { name, unit } = LABELS[key];
      return `${name} ${formatValue(measurement[key], unit)} exceeds budget ${formatValue(
        budget[key],
        unit,
      )}`;
    });
}
