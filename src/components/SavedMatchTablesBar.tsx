/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { DisclosureButton } from './DisclosureButton';
import { PrimaryButton } from './ui/PrimaryButton';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import {
  SAVED_MATCH_TABLE_NAME_MAX_LENGTH,
  SAVED_MATCH_TABLES_LIMIT,
  doesSavedTableMatchFilters,
  suggestSavedMatchTableName,
  type SavedMatchTable,
  type SavedMatchTableFilters,
  type SavedMatchTableSummary,
} from '../utils/savedMatchTables';

export interface SavedMatchTablesBarProps {
  summaries: SavedMatchTableSummary[];
  activeFilters: SavedMatchTableFilters;
  activeOpponentLabel?: string | null;
  onSaveCurrentView: (name: string) => { ok: boolean; error?: string };
  onApplyTable: (table: SavedMatchTable) => void;
  onRenameTable: (id: string, nextName: string) => void;
  onDeleteTable: (id: string) => void;
}

export const SavedMatchTablesBar: React.FC<SavedMatchTablesBarProps> = ({
  summaries,
  activeFilters,
  activeOpponentLabel = null,
  onSaveCurrentView,
  onApplyTable,
  onRenameTable,
  onDeleteTable,
}) => {
  const panelId = useId();
  const [expanded, setExpanded] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [createDraft, setCreateDraft] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const createInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const { registerTarget, requestFocus } = useInlineFocusHandoff();
  const saveTriggerRef = useMemo(() => registerTarget('save-current-view-btn'), [registerTarget]);

  const isAtLimit = summaries.length >= SAVED_MATCH_TABLES_LIMIT;

  const handleOpenCreate = () => {
    if (isAtLimit) return;
    setExpanded(true);
    setEditingId(null);
    setCreateError(null);
    setCreateDraft(suggestSavedMatchTableName(activeFilters, activeOpponentLabel));
    setIsCreating(true);
    requestAnimationFrame(() => {
      createInputRef.current?.focus();
      createInputRef.current?.select();
    });
  };

  const handleCancelCreate = () => {
    requestFocus('save-current-view-btn');
    setIsCreating(false);
    setCreateError(null);
  };

  const handleSubmitCreate = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const outcome = onSaveCurrentView(createDraft);
    if (!outcome.ok) {
      setCreateError(outcome.error ?? 'Could not save record table.');
      return;
    }
    requestFocus('save-current-view-btn');
    setIsCreating(false);
    setCreateError(null);
    setCreateDraft('');
  };

  const handleStartRename = (table: SavedMatchTable) => {
    setIsCreating(false);
    setCreateError(null);
    setEditingId(table.id);
    setRenameDraft(table.name);
    requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  };

  const handleCancelRename = (tableId: string) => {
    requestFocus(`rename-${tableId}`);
    setEditingId(null);
    setRenameDraft('');
  };

  const handleSubmitRename = (event: React.SubmitEvent<HTMLFormElement>, tableId: string) => {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    requestFocus(`rename-${tableId}`);
    onRenameTable(tableId, trimmed);
    setEditingId(null);
    setRenameDraft('');
  };

  const handleDelete = (tableId: string) => {
    const orderedIds = summaries.map((entry) => entry.table.id);
    const neighborKeys = resolveNeighborFocusKeys(orderedIds, tableId, 'delete-');
    requestFocus([...neighborKeys, 'save-current-view-btn']);
    if (editingId === tableId) {
      setEditingId(null);
      setRenameDraft('');
    }
    onDeleteTable(tableId);
  };

  return (
    <div
      data-purpose="saved-record-tables-bar"
      className="rounded-xl border surface-recessed p-3 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DisclosureButton
          expanded={expanded}
          controlsId={panelId}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-2 min-h-[44px] desktop-shell:min-h-[32px] px-2 py-1 rounded-lg text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <span>Saved Record Tables ({summaries.length})</span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
        </DisclosureButton>

        <button
          ref={saveTriggerRef}
          type="button"
          disabled={isAtLimit}
          onClick={handleOpenCreate}
          title={
            isAtLimit
              ? `Maximum of ${SAVED_MATCH_TABLES_LIMIT} saved record tables reached`
              : 'Save current Match Log filters as a live record table'
          }
          className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-emerald-500/60 bg-transparent text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            {isAtLimit
              ? `Limit Reached (${SAVED_MATCH_TABLES_LIMIT}/${SAVED_MATCH_TABLES_LIMIT})`
              : 'Save Current View'}
          </span>
        </button>
      </div>

      {expanded && (
        <div id={panelId} className="space-y-3">
          {isCreating && (
            <form
              onSubmit={handleSubmitCreate}
              data-purpose="save-record-table-form"
              className="rounded-lg border border-emerald-500/50 surface-elevated p-3 space-y-2"
            >
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <label className="sr-only" htmlFor={`${panelId}-name-input`}>
                  Saved record table name
                </label>
                <input
                  id={`${panelId}-name-input`}
                  ref={createInputRef}
                  type="text"
                  maxLength={SAVED_MATCH_TABLE_NAME_MAX_LENGTH}
                  value={createDraft}
                  onChange={(e) => {
                    setCreateDraft(e.target.value);
                    if (createError) setCreateError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      handleCancelCreate();
                    }
                  }}
                  placeholder="e.g. Home League 4-3-3"
                  className="flex-1 min-w-0 min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 surface-recessed px-3 py-1 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <PrimaryButton type="submit" size="sm">
                    Save
                  </PrimaryButton>
                  <button
                    type="button"
                    onClick={handleCancelCreate}
                    className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-slate-300 dark:border-slate-700 surface-recessed px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              {createError && (
                <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">
                  {createError}
                </p>
              )}
            </form>
          )}

          {summaries.length === 0 ? (
            <p className="text-xs text-slate-600 dark:text-slate-400 px-2">
              Save your current Season, Competition, Venue, Formation, and Opponent filters as a
              live record table that updates automatically as new matches arrive.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {summaries.map(({ table, record }) => {
                const isActive = doesSavedTableMatchFilters(table, activeFilters);
                const isRenaming = editingId === table.id;
                const xgTone =
                  record.xgDiff === null
                    ? 'text-slate-500 dark:text-slate-400'
                    : record.xgDiff >= 0
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-rose-700 dark:text-rose-300';

                return (
                  <div
                    key={table.id}
                    data-purpose="saved-record-table-card"
                    data-active={isActive ? 'true' : 'false'}
                    className={`rounded-lg border p-3 transition ${
                      isActive
                        ? 'border-emerald-500/60 bg-emerald-500/10 dark:border-emerald-500/50 dark:bg-emerald-950/20'
                        : 'surface-elevated border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {isRenaming ? (
                      <form onSubmit={(e) => handleSubmitRename(e, table.id)} className="space-y-2">
                        <label className="sr-only" htmlFor={`rename-input-${table.id}`}>
                          Rename {table.name}
                        </label>
                        <input
                          id={`rename-input-${table.id}`}
                          ref={renameInputRef}
                          type="text"
                          maxLength={SAVED_MATCH_TABLE_NAME_MAX_LENGTH}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelRename(table.id);
                            }
                          }}
                          className="w-full min-h-[44px] desktop-shell:min-h-[32px] rounded-md border border-slate-300 dark:border-slate-700 surface-recessed px-2 py-1 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <PrimaryButton type="submit" size="sm">
                            Save
                          </PrimaryButton>
                          <button
                            type="button"
                            onClick={() => handleCancelRename(table.id)}
                            className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center rounded-lg border border-slate-300 dark:border-slate-700 surface-recessed px-2 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => onApplyTable(table)}
                          className="flex-1 min-w-0 text-left space-y-1 rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          <div
                            title={table.name}
                            className="text-sm font-semibold text-slate-900 dark:text-white truncate"
                          >
                            {table.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 font-mono type-meta tabular-nums text-slate-600 dark:text-slate-300">
                            <span>{record.played} GP</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                              {record.won}W-{record.drawn}D-{record.lost}L
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{record.winPct}%</span>
                            <span aria-hidden="true">·</span>
                            <span>{record.ppg.toFixed(2)} PPG</span>
                            <span aria-hidden="true">·</span>
                            <span className={`font-semibold ${xgTone}`}>
                              {record.xgDiff !== null
                                ? `xGD ${record.xgDiff >= 0 ? '+' : ''}${record.xgDiff.toFixed(2)}`
                                : 'No xG'}
                            </span>
                          </div>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            ref={registerTarget(`rename-${table.id}`)}
                            type="button"
                            aria-label={`Rename ${table.name}`}
                            onClick={() => handleStartRename(table)}
                            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          </button>
                          <button
                            ref={registerTarget(`delete-${table.id}`)}
                            type="button"
                            aria-label={`Delete ${table.name}`}
                            onClick={() => handleDelete(table.id)}
                            className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
