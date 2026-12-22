/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import {
  buildLocalCacheStatusSummary,
  readLocalCacheDiagnostics,
  type StoragePersistenceStatus,
} from '../../utils/mobileNavHelpers';
import type { SaveCacheStats } from '../../services/saveCache';

const DEFAULT_CACHE_STATS: SaveCacheStats = {
  cachedSavesCount: 0,
  cachedBriefingsCount: 0,
  snapshotPointsCount: 0,
  indexedDbAvailable: false,
};

const ROW_CLASS =
  'rounded-lg bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 px-3 py-2 flex items-start justify-between gap-3 text-xs min-w-0';

function ToggleSwitch({
  checked,
  label,
  describedBy,
  disabled = false,
  onClick,
}: {
  checked: boolean;
  label: string;
  describedBy: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
        disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
      } ${checked ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-5 w-5 rounded-full shadow transition-transform ${
          checked ? 'translate-x-5 bg-slate-950' : 'translate-x-0 bg-white dark:bg-slate-200'
        }`}
      />
    </button>
  );
}

export interface DesktopPrivacyDiagnosticsProps {
  hasData: boolean;
  clubName: string;
  saveDate?: string;
  squadCount: number;
  matchCount: number;
  staffCount: number;
  isOnline?: boolean;
  isRestoredFromMemory?: boolean;
  isDemoMode: boolean;
  developerDiagnosticsEnabled?: boolean;
  onToggleDeveloperDiagnostics?: () => void;
  isClearingMemory?: boolean;
  onResetMemory?: () => void;
}

export default function DesktopPrivacyDiagnostics({
  hasData,
  clubName,
  saveDate = '--',
  squadCount,
  matchCount,
  staffCount,
  isOnline = true,
  isRestoredFromMemory = false,
  isDemoMode,
  developerDiagnosticsEnabled = false,
  onToggleDeveloperDiagnostics,
  isClearingMemory = false,
  onResetMemory,
}: DesktopPrivacyDiagnosticsProps) {
  const [cacheStats, setCacheStats] = useState<SaveCacheStats>(DEFAULT_CACHE_STATS);
  const [storageUsageBytes, setStorageUsageBytes] = useState<number | null>(null);
  const [storageQuotaBytes, setStorageQuotaBytes] = useState<number | null>(null);
  const [storagePersistence, setStoragePersistence] =
    useState<StoragePersistenceStatus>('unsupported');
  const [loadingCache, setLoadingCache] = useState<boolean>(false);

  useEffect(() => {
    if (isDemoMode) {
      setCacheStats(DEFAULT_CACHE_STATS);
      setStorageUsageBytes(null);
      setStorageQuotaBytes(null);
      setStoragePersistence('unsupported');
      setLoadingCache(false);
      return;
    }
    let cancelled = false;
    setLoadingCache(true);
    void readLocalCacheDiagnostics({ isDemoMode }).then((diag) => {
      if (cancelled) return;
      setCacheStats(diag.cacheStats);
      setStorageUsageBytes(diag.storageUsageBytes);
      setStorageQuotaBytes(diag.storageQuotaBytes);
      setStoragePersistence(diag.storagePersistence);
      setLoadingCache(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isDemoMode, hasData, squadCount, matchCount]);

  const cacheSummary = useMemo(
    () =>
      buildLocalCacheStatusSummary({
        hasLoadedSave: hasData,
        clubName,
        saveDate,
        playersCount: squadCount,
        matchesCount: matchCount,
        staffCount,
        isOnline,
        isRestoredFromMemory,
        isDemoMode,
        cacheStats,
        storageUsageBytes,
        storageQuotaBytes,
        storagePersistence,
      }),
    [
      hasData,
      clubName,
      saveDate,
      squadCount,
      matchCount,
      staffCount,
      isOnline,
      isRestoredFromMemory,
      isDemoMode,
      cacheStats,
      storageUsageBytes,
      storageQuotaBytes,
      storagePersistence,
    ],
  );

  const compactSummaryText = loadingCache ? 'Checking…' : cacheSummary.compactSummary;
  const savesValueText = loadingCache ? 'Checking…' : cacheSummary.savesLabel;
  const snapshotsValueText = loadingCache ? 'Checking…' : cacheSummary.snapshotsLabel;
  const protectionValueText = loadingCache ? 'Checking…' : cacheSummary.storageProtectionLabel;

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 shrink-0">
            Local Storage
          </span>
          <span
            title={compactSummaryText}
            className="text-xs text-slate-600 dark:text-slate-400 text-right min-w-0"
          >
            {compactSummaryText}
          </span>
        </div>
        <p className="text-xs leading-snug text-slate-600 dark:text-slate-400">
          {cacheSummary.subline}
        </p>
        <div className="space-y-2">
          <div className={ROW_CLASS}>
            <span className="text-slate-600 dark:text-slate-400 shrink-0">Cached Saves</span>
            <span
              title={savesValueText}
              className="font-semibold text-slate-900 dark:text-slate-100 text-right break-words min-w-0"
            >
              {savesValueText}
            </span>
          </div>
          <div className={ROW_CLASS}>
            <span className="text-slate-600 dark:text-slate-400 shrink-0">Save Journey</span>
            <span
              title={snapshotsValueText}
              className="font-semibold text-slate-900 dark:text-slate-100 text-right break-words min-w-0"
            >
              {snapshotsValueText}
            </span>
          </div>
          <div className={ROW_CLASS}>
            <span className="text-slate-600 dark:text-slate-400 shrink-0">Storage Protection</span>
            <span
              title={protectionValueText}
              className={`font-semibold text-right break-words min-w-0 ${
                cacheSummary.storagePersistence === 'persisted'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {protectionValueText}
            </span>
          </div>
        </div>
        <p className="text-xs leading-snug text-slate-600 dark:text-slate-400">
          {cacheSummary.offlineNote}
        </p>
        {!isDemoMode && cacheSummary.hasLocalData && onResetMemory && (
          <button
            type="button"
            onClick={onResetMemory}
            disabled={isClearingMemory}
            aria-busy={isClearingMemory || undefined}
            aria-label={isClearingMemory ? 'Clearing saved data…' : 'Clear Saved Data'}
            title={
              isClearingMemory ? 'Clearing saved data…' : 'Clear saved campaign data on this device'
            }
            className="w-full min-h-[36px] px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 flex items-center justify-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {isClearingMemory ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{isClearingMemory ? 'Clearing…' : 'Clear Saved Data'}</span>
          </button>
        )}
      </div>

      {onToggleDeveloperDiagnostics && (
        <>
          <div role="separator" className="border-t border-slate-200 dark:border-slate-800" />
          <div className="flex items-center justify-between gap-3 py-1">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                Developer diagnostics
              </div>
              <div
                id="desktop-developer-diagnostics-note"
                className="text-xs text-slate-600 dark:text-slate-400 leading-snug mt-1"
              >
                Show save verification cards and calibration lab
              </div>
            </div>
            <ToggleSwitch
              checked={developerDiagnosticsEnabled}
              label="Developer diagnostics"
              describedBy="desktop-developer-diagnostics-note"
              onClick={onToggleDeveloperDiagnostics}
            />
          </div>
        </>
      )}
    </div>
  );
}
