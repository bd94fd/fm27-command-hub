/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { DisclosureButton } from './DisclosureButton';
import { StatusBanner } from './StatusBanner';
import { PrimaryButton } from './ui/PrimaryButton';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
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
  /** Optional initial expanded state (defaults to `summaries.length > 0` when omitted). */
  defaultExpanded?: boolean;
  onSaveCurrentView: (name: string) => { ok: boolean; error?: string };
  onApplyTable: (table: SavedMatchTable) => void;
  onRenameTable: (id: string, nextName: string) => void;
  onDeleteTable: (id: string) => void;
  onToggleExpanded?: (expanded: boolean) => void;
}

export const SavedMatchTablesBar: React.FC<SavedMatchTablesBarProps> = ({
  summaries,
  activeFilters,
  activeOpponentLabel = null,
  defaultExpanded,
  onSaveCurrentView,
  onApplyTable,
  onRenameTable,
  onDeleteTable,
  onToggleExpanded,
}) => {
  const panelId = useId();
  const [expanded, setExpanded] = useState(() => defaultExpanded ?? summaries.length > 0);
  const [isCreating, setIsCreating] = useState(false);
  const [createDraft, setCreateDraft] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<{ message: string; nonce: number }>({
    message: '',
    nonce: 0,
  });
  const createInputRef = useRef<HTMLInputElement | null>(null);

  const announceAction = (message: string) => {
    setActionStatus((prev) => ({ message, nonce: prev.nonce + 1 }));
  };
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const lastArmedIdRef = useRef<string | null>(null);

  const { registerTarget, requestFocus } = useInlineFocusHandoff();
  const saveTriggerRef = useMemo(() => registerTarget('save-current-view-btn'), [registerTarget]);
  const disclosureToggleRef = useMemo(() => registerTarget('disclosure-toggle'), [registerTarget]);

  const deleteConfirm = useInlineConfirm<string>({
    armedMessage: (tableId) => {
      const tableName = summaries.find((entry) => entry.table.id === tableId)?.table.name;
      return `Confirm deleting ${tableName ? `"${tableName}"` : 'saved record table'}. Activate Confirm Delete to remove it, or press Escape or Cancel.`;
    },
    cancelledMessage: 'Delete saved record table cancelled.',
    confirmedMessage: 'Saved record table deleted.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });
  const cancelDeleteConfirm = deleteConfirm.cancel;

  const disarmDeleteSilently = () => {
    if (!deleteConfirm.armed) return;
    lastArmedIdRef.current = null;
    deleteConfirm.triggerRef.current = null;
    cancelDeleteConfirm({ restoreFocus: false, silent: true });
  };

  useEffect(() => {
    if (
      deleteConfirm.armedKey !== null &&
      (!expanded || !summaries.some((entry) => entry.table.id === deleteConfirm.armedKey))
    ) {
      lastArmedIdRef.current = null;
      deleteConfirm.triggerRef.current = null;
      cancelDeleteConfirm({ restoreFocus: false, silent: true });
    }
  }, [expanded, summaries, deleteConfirm.armedKey, deleteConfirm.triggerRef, cancelDeleteConfirm]);

  const isAtLimit = summaries.length >= SAVED_MATCH_TABLES_LIMIT;

  const handleOpenCreate = () => {
    if (isAtLimit) return;
    disarmDeleteSilently();
    setExpanded(true);
    setEditingId(null);
    setRenameDraft('');
    setRenameError(null);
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
    const savedName = createDraft.trim() || 'Saved record table';
    announceAction(`Saved record table "${savedName}".`);
    requestFocus(['save-current-view-btn', 'apply-latest', 'apply-first', 'disclosure-toggle']);
    setIsCreating(false);
    setCreateError(null);
    setCreateDraft('');
  };

  const handleStartRename = (table: SavedMatchTable) => {
    disarmDeleteSilently();
    setIsCreating(false);
    setCreateError(null);
    setEditingId(table.id);
    setRenameDraft(table.name);
    setRenameError(null);
    requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  };

  const handleCancelRename = (tableId: string) => {
    requestFocus(`rename-${tableId}`);
    setEditingId(null);
    setRenameDraft('');
    setRenameError(null);
  };

  const handleSubmitRename = (event: React.SubmitEvent<HTMLFormElement>, tableId: string) => {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenameError('Enter a name for this saved record table.');
      renameInputRef.current?.focus();
      return;
    }
    setRenameError(null);
    requestFocus(`rename-${tableId}`);
    onRenameTable(tableId, trimmed);
    announceAction(`Renamed saved record table to "${trimmed}".`);
    setEditingId(null);
    setRenameDraft('');
  };

  const handleApplyTableClick = (table: SavedMatchTable) => {
    onApplyTable(table);
    announceAction(`Applied saved record table "${table.name}".`);
  };

  const handleArmDelete = (tableId: string) => {
    setIsCreating(false);
    setCreateError(null);
    setEditingId(null);
    setRenameDraft('');
    setRenameError(null);
    lastArmedIdRef.current = tableId;
    deleteConfirm.arm(tableId);
  };

  const handleConfirmDelete = (tableId: string) => {
    lastArmedIdRef.current = null;
    deleteConfirm.triggerRef.current = null;
    deleteConfirm.complete();
    const orderedIds = summaries.map((entry) => entry.table.id);
    const neighborKeys = resolveNeighborFocusKeys(orderedIds, tableId, 'delete-');
    requestFocus([...neighborKeys, 'save-current-view-btn']);
    if (editingId === tableId) {
      setEditingId(null);
      setRenameDraft('');
    }
    setRenameError(null);
    onDeleteTable(tableId);
  };

  return (
    <div
      data-purpose="saved-record-tables-bar"
      className="rounded-xl border surface-recessed px-3 py-2"
    >
      <div {...deleteConfirm.statusRegionProps} className="sr-only">
        {deleteConfirm.statusMessage}
      </div>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="saved-match-tables-action-status"
        className="sr-only"
      >
        {actionStatus.message
          ? actionStatus.nonce % 2 === 1
            ? `${actionStatus.message}\u00A0`
            : actionStatus.message
          : ''}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DisclosureButton
          ref={disclosureToggleRef}
          expanded={expanded}
          controlsId={panelId}
          onClick={() => {
            const nextExpanded = !expanded;
            setExpanded(nextExpanded);
            onToggleExpanded?.(nextExpanded);
          }}
          className="inline-flex items-center gap-2 min-h-[44px] desktop-shell:min-h-[32px] px-2 py-1 rounded-lg text-xs font-semibold uppercase tracking-wide text-slate-300 hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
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
          className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-emerald-500/60 bg-transparent text-xs font-semibold text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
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
        <div id={panelId} className="mt-3 space-y-3">
          {isCreating && (
            <form
              onSubmit={handleSubmitCreate}
              data-purpose="save-record-table-form"
              className="rounded-lg border border-emerald-500/50 surface-elevated p-3 space-y-2"
            >
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="sr-only" htmlFor={`${panelId}-name-input`}>
                  Saved record table name
                </label>
                <input
                  id={`${panelId}-name-input`}
                  ref={createInputRef}
                  type="text"
                  maxLength={SAVED_MATCH_TABLE_NAME_MAX_LENGTH}
                  value={createDraft}
                  aria-invalid={createError ? 'true' : undefined}
                  aria-describedby={createError ? `${panelId}-create-error` : undefined}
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
                  className="w-full sm:flex-1 min-w-0 min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-recessed px-3 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
                />
                <div className="flex flex-wrap items-center justify-end gap-2 sm:shrink-0 min-w-0">
                  <PrimaryButton type="submit" size="sm">
                    Save
                  </PrimaryButton>
                  <button
                    type="button"
                    onClick={handleCancelCreate}
                    className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-slate-700 surface-recessed px-3 py-1 text-xs font-semibold text-slate-300 hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              <StatusBanner
                id={`${panelId}-create-error`}
                severity="error"
                as="p"
                message={createError}
                className="text-xs text-rose-300"
              />
            </form>
          )}

          {summaries.length === 0 ? (
            <p className="text-xs text-slate-400 px-2">
              Save your current Season, Competition, Venue, Formation, and Opponent filters as a
              live record table that updates automatically as new matches arrive.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {summaries.map(({ table, record }, index) => {
                const isActive = doesSavedTableMatchFilters(table, activeFilters);
                const isRenaming = editingId === table.id;
                const isConfirmingDelete = deleteConfirm.isArmed(table.id);
                const renameErrorId = `rename-error-${table.id}`;
                const xgTone =
                  record.xgDiff === null
                    ? 'text-slate-400'
                    : record.xgDiff >= 0
                      ? 'text-emerald-300'
                      : 'text-rose-300';

                return (
                  <div
                    key={table.id}
                    data-purpose="saved-record-table-card"
                    data-active={isActive ? 'true' : 'false'}
                    className={`rounded-lg border p-3 transition ${
                      isActive
                        ? 'border-emerald-500/50 bg-emerald-950/20'
                        : 'surface-elevated border-slate-800 hover:border-slate-700'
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
                          aria-invalid={renameError ? 'true' : undefined}
                          aria-describedby={renameError ? renameErrorId : undefined}
                          onChange={(e) => {
                            setRenameDraft(e.target.value);
                            if (renameError) setRenameError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelRename(table.id);
                            }
                          }}
                          className="w-full min-h-[44px] desktop-shell:min-h-[32px] rounded-md border border-slate-700 surface-recessed px-2 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500"
                        />
                        {renameError && (
                          <p id={renameErrorId} role="alert" className="text-xs text-rose-300">
                            {renameError}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
                          <PrimaryButton type="submit" size="sm">
                            Save
                          </PrimaryButton>
                          <button
                            type="button"
                            onClick={() => handleCancelRename(table.id)}
                            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-slate-700 surface-recessed px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                          <button
                            ref={(node) => {
                              registerTarget(`apply-${table.id}`)(node);
                              if (index === 0) {
                                registerTarget('apply-first')(node);
                              }
                              if (index === summaries.length - 1) {
                                registerTarget('apply-latest')(node);
                              }
                            }}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => handleApplyTableClick(table)}
                            className="w-full sm:flex-1 min-w-0 text-left space-y-1 rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            <div
                              title={table.name}
                              className="text-sm font-semibold text-white break-words sm:truncate"
                            >
                              {table.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-1 font-mono type-meta tabular-nums text-slate-300">
                              <span>{record.played} GP</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-emerald-300">
                                {record.won}W-{record.drawn}D-{record.lost}L
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{record.winPct}%</span>
                              <span aria-hidden="true">·</span>
                              <span>{record.ppg.toFixed(2)} PPG</span>
                              <span aria-hidden="true">·</span>
                              <span className={`font-semibold ${xgTone}`}>
                                {record.xgDiff !== null
                                  ? `xGD ${record.xgDiff > 0 ? '+' : ''}${record.xgDiff.toFixed(2)}`
                                  : 'No xG'}
                              </span>
                            </div>
                          </button>

                          {!isConfirmingDelete && (
                            <div className="flex items-center gap-1 self-end sm:self-auto shrink-0">
                              <button
                                ref={registerTarget(`rename-${table.id}`)}
                                type="button"
                                aria-label={`Rename ${table.name}`}
                                onClick={() => handleStartRename(table)}
                                className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                              >
                                <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              </button>
                              <button
                                ref={(node) => {
                                  registerTarget(`delete-${table.id}`)(node);
                                  if (node && lastArmedIdRef.current === table.id) {
                                    deleteConfirm.triggerRef.current = node;
                                  }
                                }}
                                type="button"
                                aria-label={`Delete ${table.name}`}
                                onClick={() => handleArmDelete(table.id)}
                                className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>

                        {isConfirmingDelete && (
                          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800">
                            <button
                              ref={deleteConfirm.confirmRef}
                              type="button"
                              onClick={() => handleConfirmDelete(table.id)}
                              className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center rounded-lg border border-rose-500/60 bg-rose-500/20 hover:bg-rose-500/30 px-3 py-1 text-xs font-semibold text-rose-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteConfirm.cancel()}
                              className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center rounded-lg border border-slate-700 surface-recessed px-3 py-1 text-xs font-semibold text-slate-300 hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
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
