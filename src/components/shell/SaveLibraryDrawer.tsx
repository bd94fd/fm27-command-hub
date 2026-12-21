/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R604: Dedicated IndexedDB Save Library drawer & mobile sheet.
 * Lists lightweight save metadata from `save_library_index`, supports one-click
 * career switching, inline two-step per-save removal, and importing a new `.fm`
 * save while strictly enforcing Demo Mode isolation and zero raw CA/PA.
 */

import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, Loader2, Plus, ShieldCheck, X } from 'lucide-react';
import type { SaveLibraryEntry } from '../../services/saveCache';
import { MISSING_VALUE } from '../../utils/formatting';
import { useModalDialog } from '../../hooks/useModalDialog';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { trapTabKey } from '../../utils/focusTrap';
import { ActionButton, PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';

export const DEFAULT_MAX_CACHED_SAVES = 5;

export interface SaveLibraryDrawerProps {
  isOpen: boolean;
  entries: readonly SaveLibraryEntry[];
  maxCachedSaves?: number;
  activeSaveKey: string | null;
  loading?: boolean;
  busyKey?: string | null;
  isDemoMode?: boolean;
  onClose: () => void;
  onOpenSave: (entry: SaveLibraryEntry) => void;
  onDeleteSave: (entry: SaveLibraryEntry) => void;
  onImportNewSave: () => void;
  onExitDemoMode?: () => void;
}

export function formatSaveFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Size unavailable';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

export function formatSaveLibraryOpenedAt(iso: string, nowMs: number = Date.now()): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 'Opened recently';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return 'Opened just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Opened ${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Opened ${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `Opened ${diffDays}d ago`;
  return `Opened ${new Date(parsed).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })}`;
}

export function resolveActiveSaveLibraryKey(
  entries: readonly SaveLibraryEntry[],
  activeSaveKey: string | null,
  clubName: string,
  saveDate: string,
): string | null {
  if (activeSaveKey && entries.some((entry) => entry.cacheKey === activeSaveKey)) {
    return activeSaveKey;
  }
  const normalizedClub = clubName.trim().toLowerCase();
  const normalizedDate = saveDate.trim().toLowerCase();
  if (!normalizedClub || normalizedClub === 'fm27 command hub') return null;
  const exactMatch = entries.find(
    (entry) =>
      entry.clubName.trim().toLowerCase() === normalizedClub &&
      normalizedDate.length > 0 &&
      entry.inGameDate.trim().toLowerCase() === normalizedDate,
  );
  if (exactMatch) return exactMatch.cacheKey;
  const clubMatch = entries.find((entry) => entry.clubName.trim().toLowerCase() === normalizedClub);
  return clubMatch ? clubMatch.cacheKey : null;
}

export const SaveLibraryDrawer: React.FC<SaveLibraryDrawerProps> = ({
  isOpen,
  entries,
  maxCachedSaves = DEFAULT_MAX_CACHED_SAVES,
  activeSaveKey,
  loading = false,
  busyKey = null,
  isDemoMode = false,
  onClose,
  onOpenSave,
  onDeleteSave,
  onImportNewSave,
  onExitDemoMode,
}) => {
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const importButtonRef = useRef<HTMLButtonElement | null>(null);
  const focusHandoff = useInlineFocusHandoff({
    enabled: isOpen,
    fallbackRef: importButtonRef,
  });

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteKey(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (confirmDeleteKey && !entries.some((entry) => entry.cacheKey === confirmDeleteKey)) {
      setConfirmDeleteKey(null);
    }
  }, [confirmDeleteKey, entries]);

  useModalDialog({
    isOpen,
    onClose: () => {
      if (confirmDeleteKey) {
        focusHandoff.requestFocus(`remove:${confirmDeleteKey}`);
        setConfirmDeleteKey(null);
        return;
      }
      onClose();
    },
    surfaceRef,
    rootRef,
  });

  if (!isOpen) return null;

  const isAnyBusy = Boolean(busyKey);

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end"
      role="presentation"
    >
      {/* Dimmed backdrop keeping the workspace visible */}
      <div
        className="fixed inset-0 bg-slate-950/75 backdrop-blur-[1px] transition-opacity"
        aria-hidden="true"
        onClick={onClose}
      />

      {/* Right-side slide-over on desktop; responsive bottom sheet on mobile */}
      <aside
        ref={surfaceRef}
        id="save-library-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-library-drawer-title"
        tabIndex={-1}
        onKeyDown={(event) => trapTabKey(event, surfaceRef.current, document.activeElement)}
        className="relative z-10 flex w-full max-h-[92dvh] short-viewport:max-h-full sm:h-full sm:max-h-full sm:max-w-[420px] flex-col rounded-t-2xl sm:rounded-none border-t sm:border-t-0 sm:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl outline-none overflow-y-auto overscroll-contain"
      >
        {/* Mobile grab handle */}
        <div className="pt-2 pb-1 flex justify-center sm:hidden short-viewport:hidden shrink-0">
          <span
            aria-hidden="true"
            className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700"
          />
        </div>

        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 short-viewport:py-2 sm:pt-[calc(1rem+env(safe-area-inset-top,0px))] border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="min-w-0">
            <SectionHeading
              id="save-library-drawer-title"
              level={2}
              scale="section"
              className="text-slate-900 dark:text-white"
            >
              Save Library
            </SectionHeading>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
              {entries.length} of {maxCachedSaves} cached careers stored locally in this browser
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Save Library"
            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Body: Demo Mode Notice & Stacked Career Cards */}
        <div
          data-scrollable-sheet-body="true"
          className="flex-1 min-h-[11rem] overflow-y-auto overscroll-contain px-5 py-4 space-y-3"
        >
          {/* Demo Mode isolation notice */}
          {isDemoMode && (
            <div
              role="status"
              data-testid="save-library-demo-notice"
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 flex flex-col gap-2"
            >
              <div className="flex items-start gap-2">
                <ShieldCheck
                  aria-hidden="true"
                  className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                />
                <p className="text-xs text-amber-900 dark:text-amber-200 leading-snug">
                  Demo Mode is active. Your saved careers are protected in read-only view until you
                  exit Demo Mode.
                </p>
              </div>
              {onExitDemoMode && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onExitDemoMode();
                  }}
                  className="self-start min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-amber-500/40 bg-white dark:bg-slate-900 text-xs font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/15 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                  Exit Demo Mode
                </button>
              )}
            </div>
          )}
          {loading ? (
            <div
              role="status"
              className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-6 flex items-center justify-center gap-2 text-xs text-slate-600 dark:text-slate-300"
            >
              <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin text-emerald-500" />
              <span>Loading saved careers…</span>
            </div>
          ) : entries.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-5 text-center space-y-2">
              <div className="mx-auto w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <FolderOpen aria-hidden="true" className="w-4 h-4" />
              </div>
              <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-slate-100">
                No cached careers yet
              </SectionHeading>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Import a .fm save to cache it locally in this browser for instant switching between
                careers.
              </p>
            </div>
          ) : (
            entries.map((entry) => {
              const isActive = !isDemoMode && activeSaveKey === entry.cacheKey;
              const isArmed = confirmDeleteKey === entry.cacheKey;
              const isRowBusy = busyKey === entry.cacheKey;
              const divisionAndDate = entry.divisionName
                ? `${entry.divisionName} · ${entry.inGameDate || MISSING_VALUE}`
                : entry.inGameDate || MISSING_VALUE;

              return (
                <div
                  key={entry.cacheKey}
                  data-save-library-card={entry.cacheKey}
                  className={`rounded-xl border p-4 transition-colors ${
                    isArmed
                      ? 'border-rose-500/60 bg-slate-50 dark:bg-slate-800'
                      : 'border-slate-200 dark:border-slate-700/80 surface-recessed hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <SectionHeading
                        level={3}
                        scale="card"
                        className="text-slate-900 dark:text-slate-100 truncate"
                      >
                        {entry.clubName}
                      </SectionHeading>
                      {isActive ? (
                        <StatusBadge tone="positive">Active</StatusBadge>
                      ) : isDemoMode ? (
                        <StatusBadge tone="warning">Paused (Demo)</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">Cached</StatusBadge>
                      )}
                    </div>
                    {entry.syncMode === 'fast' && (
                      <StatusBadge tone="neutral">Fast Sync</StatusBadge>
                    )}
                  </div>

                  <p className="text-xs text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
                    {divisionAndDate}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 tabular-nums break-words">
                    {entry.saveFileName} · {formatSaveFileSize(entry.fileSizeBytes)} ·{' '}
                    {formatSaveLibraryOpenedAt(entry.lastOpenedAt)}
                  </p>

                  <div className="flex flex-col gap-2 mt-3 pt-3 border-t border-slate-200 dark:border-slate-700/70">
                    {isArmed ? (
                      <>
                        <p className="text-xs text-rose-700 dark:text-rose-200 leading-snug">
                          {isActive && entries.length > 1
                            ? 'Removing this active career deletes its cached copy and switches to your next most recent saved career.'
                            : isActive
                              ? 'Removing your only cached career deletes it from this browser and resets the workspace to Awaiting .fm Save.'
                              : 'Removes this cached career from this browser only. Your active career stays untouched.'}
                        </p>
                        <div className="flex items-center justify-end gap-2 w-full">
                          <button
                            ref={focusHandoff.registerTarget(`cancel:${entry.cacheKey}`)}
                            type="button"
                            onClick={() => {
                              focusHandoff.requestFocus(`remove:${entry.cacheKey}`);
                              setConfirmDeleteKey(null);
                            }}
                            disabled={isAnyBusy}
                            className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                          >
                            Cancel
                          </button>
                          <ActionButton
                            variant="danger"
                            size="sm"
                            onClick={() => {
                              const neighborKeys = resolveNeighborFocusKeys(
                                entries.map((item) => item.cacheKey),
                                entry.cacheKey,
                              ).flatMap((key) => [`open:${key}`, `remove:${key}`]);
                              focusHandoff.requestFocus({
                                keys: neighborKeys,
                                fallbackRef: importButtonRef,
                              });
                              setConfirmDeleteKey(null);
                              onDeleteSave(entry);
                            }}
                            disabled={isAnyBusy || isDemoMode}
                          >
                            {isRowBusy ? 'Removing…' : 'Confirm Remove?'}
                          </ActionButton>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-2 w-full">
                        {isActive ? (
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-400 select-none">
                            Current Save
                          </span>
                        ) : (
                          <PrimaryButton
                            ref={focusHandoff.registerTarget(`open:${entry.cacheKey}`)}
                            size="sm"
                            onClick={() => onOpenSave(entry)}
                            disabled={isDemoMode || isAnyBusy}
                            aria-label={`Open ${entry.clubName}`}
                            className="desktop-shell:min-h-[36px]"
                          >
                            {isRowBusy ? 'Opening…' : 'Open'}
                          </PrimaryButton>
                        )}
                        <button
                          ref={focusHandoff.registerTarget(`remove:${entry.cacheKey}`)}
                          type="button"
                          onClick={() => {
                            focusHandoff.requestFocus(`cancel:${entry.cacheKey}`);
                            setConfirmDeleteKey(entry.cacheKey);
                          }}
                          disabled={isDemoMode || isAnyBusy}
                          aria-label={`Remove ${entry.clubName}`}
                          className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-rose-500/40 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Drawer Footer */}
        <div
          className="px-5 py-4 short-viewport:py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0"
          style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <PrimaryButton
            ref={importButtonRef}
            size="md"
            onClick={() => {
              onClose();
              onImportNewSave();
            }}
            disabled={isAnyBusy}
            className="w-full justify-center desktop-shell:min-h-[40px]"
          >
            <Plus aria-hidden="true" className="w-4 h-4 shrink-0" />
            <span>Import New .fm Save</span>
          </PrimaryButton>
          <p className="text-xs text-slate-600 dark:text-slate-400 text-center mt-2">
            Read-only companion. Local .fm files are never modified.
          </p>
        </div>
      </aside>
    </div>
  );
};

export default SaveLibraryDrawer;
