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

export type BudgetUnit = 'bytes' | 'count';

export const BUDGET_UTILIZATION_WARNING_THRESHOLD = 0.95;

export const PERFORMANCE_BUDGETS = {
  bundle: {
    // R970: Restored >=5% operating headroom on aggregate caps (`totalDistBytes`, `totalJsGzipBytes`)
    // after decoupling misgrouped shared chunks, isolating Shortlist lazy imports, and splitting 3 lazy chunks.
    // All six critical-path startup caps remain unchanged. Historical adjustments: docs/performance-budgets-history.md.
    totalDistBytes: 6_050_000,
    totalJsGzipBytes: 1_450_000,
    entryJsGzipBytes: 142_000,
    initialCssGzipBytes: 27_500,
    initialShellGzipBytes: 180_000,
    largestAsyncJsGzipBytes: 45_000,
    fontBytes: 250_000,
    precacheEntries: 30,
  },
  serverDecode: {
    peakRssMb: 400,
    peakHeapUsedMb: 80,
  },
} as const satisfies { bundle: BundleBudget; serverDecode: Record<string, number> };

const LABELS: Record<keyof BundleBudget, { name: string; docLabel: string; unit: BudgetUnit }> = {
  totalDistBytes: {
    name: 'total dist size',
    docLabel: 'Total `dist/` size',
    unit: 'bytes',
  },
  totalJsGzipBytes: {
    name: 'app JavaScript (gzip)',
    docLabel: 'App JavaScript, all chunks, gzip',
    unit: 'bytes',
  },
  entryJsGzipBytes: {
    name: 'initial JavaScript (gzip)',
    docLabel: 'Initial JavaScript, gzip',
    unit: 'bytes',
  },
  initialCssGzipBytes: {
    name: 'initial CSS (gzip)',
    docLabel: 'Initial CSS, gzip',
    unit: 'bytes',
  },
  initialShellGzipBytes: {
    name: 'initial shell transfer (gzip)',
    docLabel: 'Initial shell transfer, gzip',
    unit: 'bytes',
  },
  largestAsyncJsGzipBytes: {
    name: 'largest lazy JavaScript chunk (gzip)',
    docLabel: 'Largest lazy JavaScript chunk, gzip',
    unit: 'bytes',
  },
  fontBytes: {
    name: 'font files',
    docLabel: 'Font files',
    unit: 'bytes',
  },
  precacheEntries: {
    name: 'service-worker precache entries',
    docLabel: 'Service-worker precache entries',
    unit: 'count',
  },
};

export const BUDGET_DOC_ROWS: ReadonlyArray<readonly [keyof BundleBudget, string, BudgetUnit]> = (
  Object.keys(LABELS) as Array<keyof BundleBudget>
).map((key) => [key, LABELS[key].docLabel, LABELS[key].unit]);

export function formatBudgetValue(value: number, unit: BudgetUnit): string {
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
      return `${name} ${formatBudgetValue(measurement[key], unit)} exceeds budget ${formatBudgetValue(
        budget[key],
        unit,
      )}`;
    });
}

export interface BudgetUtilizationEntry {
  readonly label: string;
  readonly value: number;
  readonly limit: number;
  readonly unit?: BudgetUnit;
}

export interface BudgetUtilizationWarning {
  readonly label: string;
  readonly value: number;
  readonly limit: number;
  readonly utilization: number;
  readonly headroomPercent: number;
  readonly message: string;
}

export function findHighUtilizationWarnings(
  entries: readonly BudgetUtilizationEntry[],
  threshold: number = BUDGET_UTILIZATION_WARNING_THRESHOLD,
): BudgetUtilizationWarning[] {
  const warnings: BudgetUtilizationWarning[] = [];
  for (const entry of entries) {
    if (entry.limit <= 0 || entry.value > entry.limit) continue;
    const utilization = entry.value / entry.limit;
    if (utilization >= threshold) {
      const unit = entry.unit ?? 'bytes';
      const utilizationPercent = (utilization * 100).toFixed(1);
      const headroomPercent = Math.max(0, (1 - utilization) * 100);
      warnings.push({
        label: entry.label,
        value: entry.value,
        limit: entry.limit,
        utilization,
        headroomPercent,
        message: `${entry.label} is at ${utilizationPercent}% of budget (${formatBudgetValue(entry.value, unit)} / ${formatBudgetValue(entry.limit, unit)}, ${headroomPercent.toFixed(1)}% headroom remaining)`,
      });
    }
  }
  return warnings;
}

export function findStaleChunkPatterns(
  patterns: readonly RegExp[],
  assetNames: readonly string[],
): RegExp[] {
  return patterns.filter((pattern) => !assetNames.some((assetName) => pattern.test(assetName)));
}

export function isStandaloneViewChunkCandidate(assetName: string): boolean {
  if (!assetName.endsWith('.js')) return false;
  return /^[A-Z][A-Za-z0-9]*-/.test(assetName) || /^lazy-[a-z0-9-]+-/.test(assetName);
}

export function findUnguardedStandaloneViewChunks(
  assetNames: readonly string[],
  guardedPrefixes: readonly string[],
  allowlistedPrefixes: readonly string[],
): string[] {
  const coveredPrefixes = [...guardedPrefixes, ...allowlistedPrefixes];
  return assetNames
    .filter((assetName) => isStandaloneViewChunkCandidate(assetName))
    .filter((assetName) => !coveredPrefixes.some((prefix) => assetName.startsWith(prefix)))
    .sort();
}

export interface PerformanceBudgetDocRow {
  readonly label: string;
  readonly budgetText: string;
  readonly measuredText: string;
}

export function parseFormattedBudgetNumber(text: string, unit: BudgetUnit): number | null {
  const trimmed = text.trim();
  if (unit === 'count') {
    const match = trimmed.match(/^(\d+)\b/);
    return match ? Number.parseInt(match[1], 10) : null;
  }
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(MB|KiB|B)\b/i);
  if (!match) return null;
  const numeric = Number.parseFloat(match[1]);
  if (!Number.isFinite(numeric)) return null;
  const suffix = match[2].toLowerCase();
  if (suffix === 'mb') return Math.round(numeric * 1024 * 1024);
  if (suffix === 'kib') return Math.round(numeric * 1024);
  return Math.round(numeric);
}

export function parsePerformanceBudgetDocTable(
  markdown: string,
): Map<string, PerformanceBudgetDocRow> {
  const rows = new Map<string, PerformanceBudgetDocRow>();
  for (const line of markdown.split('\n')) {
    const match = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/);
    if (!match) continue;
    const label = match[1].trim();
    const budgetText = match[2].trim();
    const measuredText = match[3].trim();
    if (!label || label === 'Measurement' || /^-+$/.test(label)) continue;
    rows.set(label, { label, budgetText, measuredText });
  }
  return rows;
}

export interface DocSyncOptions {
  readonly relativeTolerance?: number;
  readonly minBytesTolerance?: number;
}

export function evaluatePerformanceBudgetDocSync(
  markdown: string,
  measurement: BundleMeasurement,
  budget: BundleBudget = PERFORMANCE_BUDGETS.bundle,
  options: DocSyncOptions = {},
): string[] {
  const relativeTolerance = options.relativeTolerance ?? 0.05;
  const minBytesTolerance = options.minBytesTolerance ?? 2048;
  const docRows = parsePerformanceBudgetDocTable(markdown);
  const issues: string[] = [];

  for (const [key, docLabel, unit] of BUDGET_DOC_ROWS) {
    const row = docRows.get(docLabel);
    const expectedBudget = formatBudgetValue(budget[key], unit);
    const expectedMeasured = formatBudgetValue(measurement[key], unit);
    if (!row) {
      issues.push(`docs/performance-budgets.md is missing summary row "${docLabel}"`);
      continue;
    }
    if (row.budgetText !== expectedBudget) {
      issues.push(
        `docs/performance-budgets.md budget for "${docLabel}" is "${row.budgetText}" but performanceBudget.ts expects "${expectedBudget}"`,
      );
    }
    const parsedMeasured = parseFormattedBudgetNumber(row.measuredText, unit);
    if (parsedMeasured === null) {
      issues.push(
        `docs/performance-budgets.md measured baseline for "${docLabel}" ("${row.measuredText}") could not be parsed (expected ~${expectedMeasured})`,
      );
      continue;
    }
    const actual = measurement[key];
    if (unit === 'count') {
      if (parsedMeasured !== actual) {
        issues.push(
          `docs/performance-budgets.md baseline for "${docLabel}" is ${parsedMeasured} but current build measured ${actual} (run \`npm run budget:check -- --sync-docs\`)`,
        );
      }
    } else {
      const tolerance = Math.max(minBytesTolerance, Math.round(actual * relativeTolerance));
      if (Math.abs(parsedMeasured - actual) > tolerance) {
        issues.push(
          `docs/performance-budgets.md baseline for "${docLabel}" is "${row.measuredText}" but current build measured "${expectedMeasured}" (run \`npm run budget:check -- --sync-docs\`)`,
        );
      }
    }
  }

  return issues;
}

export function syncPerformanceBudgetDocTable(
  markdown: string,
  measurement: BundleMeasurement,
  budget: BundleBudget = PERFORMANCE_BUDGETS.bundle,
  verifiedDateLabel?: string,
): string {
  const rowByLabel = new Map<string, { budgetText: string; measuredText: string }>();
  for (const [key, docLabel, unit] of BUDGET_DOC_ROWS) {
    rowByLabel.set(docLabel, {
      budgetText: formatBudgetValue(budget[key], unit),
      measuredText: formatBudgetValue(measurement[key], unit),
    });
  }

  return markdown
    .split('\n')
    .map((line) => {
      if (verifiedDateLabel && /^\|\s*Measurement\s*\|/.test(line)) {
        return `| Measurement | Budget | Verified build (${verifiedDateLabel}) |`;
      }
      const match = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/);
      if (!match) return line;
      const label = match[1].trim();
      const updated = rowByLabel.get(label);
      if (!updated) return line;
      return `| ${label} | ${updated.budgetText} | ${updated.measuredText} |`;
    })
    .join('\n');
}
