import React from 'react';
import { AlertTriangle, CheckCircle2, GitBranch, ShieldAlert } from 'lucide-react';
import {
  FM27_SAVE_COMPATIBILITY_MATRIX,
  formatPlainSaveAdvisory,
  type SaveCompatibilityLevel,
  type SaveCompatibilityResolution,
} from '../utils/fm27SaveCompatibility';
export { resolveSaveCompatibility } from '../utils/fm27SaveCompatibility';
import { StatusBadge } from './ui/StatusBadge';
import { SectionHeading } from './ui/SectionHeading';
import type { SemanticTone } from '../design/statusTokens';

interface SaveCompatibilityPanelProps {
  compatibility: SaveCompatibilityResolution;
}

const LEVEL_LABEL: Record<SaveCompatibilityLevel, string> = {
  verified: 'Verified',
  supported: 'Supported',
  partial: 'Partial decode',
  untested: 'Untested',
  unsupported: 'Unsupported',
  unknown: 'Unknown',
};

function levelStatusTone(level: SaveCompatibilityLevel): SemanticTone {
  switch (level) {
    case 'verified':
      return 'positive';
    case 'supported':
      return 'info';
    case 'partial':
    case 'untested':
      return 'warning';
    default:
      return 'critical';
  }
}

export const SaveCompatibilityPanel: React.FC<SaveCompatibilityPanelProps> = ({
  compatibility,
}) => {
  const Icon =
    compatibility.level === 'unsupported'
      ? ShieldAlert
      : compatibility.needsAttention
        ? AlertTriangle
        : compatibility.level === 'verified'
          ? CheckCircle2
          : AlertTriangle;
  const plainAdvisory = compatibility.advisory
    ? formatPlainSaveAdvisory(compatibility.advisory)
    : null;
  const showAdvisoryNote = Boolean(plainAdvisory && !compatibility.message.includes(plainAdvisory));

  return (
    <section
      aria-labelledby="hub-save-compatibility-heading"
      className="mt-3 rounded-2xl border border-slate-200 dark:border-slate-800 surface-recessed p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <SectionHeading
            level={3}
            scale="card"
            id="hub-save-compatibility-heading"
            className="text-slate-900 dark:text-white flex items-center gap-2"
          >
            <GitBranch className="h-4 w-4 text-sky-500 dark:text-sky-400 shrink-0" />
            Save Compatibility
          </SectionHeading>
          <p className="mt-0.5 text-xs text-slate-400">
            Which FM27 patches and save formats this Hub can trust.
          </p>
        </div>
        <StatusBadge tone={levelStatusTone(compatibility.level)} size="sm" className="font-mono">
          {LEVEL_LABEL[compatibility.level]}
        </StatusBadge>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3 sm:p-4 min-w-0 flex flex-col justify-between">
          <div className="type-label text-slate-500 dark:text-slate-400">Detected Build</div>
          <div
            title={compatibility.build}
            className="mt-1 font-mono text-sm sm:text-base font-bold leading-tight tabular-nums text-slate-900 dark:text-white truncate"
          >
            {compatibility.build}
          </div>
          <div className="mt-1 type-meta text-slate-500 dark:text-slate-400 truncate">
            Save Format {compatibility.fmsaveVersion}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3 sm:p-4 min-w-0 flex flex-col justify-between">
          <div className="type-label text-slate-500 dark:text-slate-400">Save Structure</div>
          <div
            title={compatibility.layoutBase ?? '--'}
            className="mt-1 font-mono text-sm sm:text-base font-bold leading-tight tabular-nums text-slate-900 dark:text-white truncate"
          >
            {compatibility.layoutBase ?? '--'}
          </div>
          <div className="mt-1 type-meta text-slate-500 dark:text-slate-400 truncate">
            {compatibility.label}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3 sm:p-4 min-w-0 flex flex-col justify-between">
          <div className="type-label text-slate-500 dark:text-slate-400">Changed Fields</div>
          <div className="mt-1 font-mono text-sm sm:text-base font-bold leading-tight tabular-nums text-slate-900 dark:text-white">
            {compatibility.fieldsChanged.length}
          </div>
          <div className="mt-1 type-meta text-slate-500 dark:text-slate-400 truncate">
            {compatibility.fieldsChanged.length > 0 ? 'listed below' : 'none recorded'}
          </div>
        </div>
      </div>

      <p
        className={`flex items-start gap-1.5 rounded-lg border px-3 py-1.5 type-body ${
          compatibility.needsAttention
            ? 'border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
            : 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
        }`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0 mt-0.5" />
        <span>{compatibility.message}</span>
      </p>

      {compatibility.degradedSections.length > 0 && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-2 space-y-1.5">
          <div className="type-label font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
            Affected save sections ({compatibility.degradedSections.length})
          </div>
          <ul className="space-y-1">
            {compatibility.degradedSections.map((section) => (
              <li
                key={section.id}
                className="flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="font-semibold text-slate-900 dark:text-white">
                  {section.label}
                </span>
                <span className="type-meta text-amber-800 dark:text-amber-300">
                  {section.summary}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showAdvisoryNote && plainAdvisory && (
        <p className="rounded-lg border border-amber-500/35 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-2 type-body text-amber-800 dark:text-amber-200">
          <span className="font-semibold">Decoder note: </span>
          {plainAdvisory}
        </p>
      )}

      {compatibility.fieldsChanged.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {compatibility.fieldsChanged.map((field) => (
            <StatusBadge key={field} tone="neutral" size="xs" className="font-normal">
              {field}
            </StatusBadge>
          ))}
        </div>
      )}

      <details className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed">
        <summary className="cursor-pointer list-none px-3 py-2 type-label font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-lg">
          Known builds and changed fields
        </summary>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {FM27_SAVE_COMPATIBILITY_MATRIX.map((row) => (
            <div key={row.id} className="px-3 py-2 space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="heading-card text-slate-900 dark:text-white">{row.label}</span>
                <StatusBadge tone={levelStatusTone(row.level)} size="xs" className="font-mono">
                  {LEVEL_LABEL[row.level]}
                </StatusBadge>
                <span className="type-meta text-slate-400">
                  save structure {row.layoutBase ?? '--'}
                </span>
              </div>
              <p className="type-body text-slate-400">{row.note}</p>
              {row.fieldsChanged.length > 0 && (
                <p className="type-body text-slate-400">Changed: {row.fieldsChanged.join(' · ')}</p>
              )}
            </div>
          ))}
          <div className="px-3 py-2 space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="heading-card text-slate-900 dark:text-white">Any other build</span>
              <StatusBadge tone={levelStatusTone('unsupported')} size="xs" className="font-mono">
                Unsupported
              </StatusBadge>
            </div>
            <p className="type-body text-slate-400">
              The Hub does not trust FM27 fields. Import a supported 27.0, 27.1, or 27.2 save.
            </p>
          </div>
        </div>
      </details>
    </section>
  );
};
