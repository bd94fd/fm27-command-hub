/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Personal Custom Playbook & Templates Manager (R140).
 * Rendered inside KnowledgeBasePanel -> Playbook tab. Lets the user switch
 * between built-in templates (including Bobby Dean's Playbook v2.0) or create,
 * edit, and activate their own custom Playbook & club aims that immediately
 * feed both the app and the AI Analyst.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Edit3, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useWorkspaceSession } from '../../context/WorkspaceSessionContext';
import { useInlineConfirm } from '../../hooks/useInlineConfirm';
import { SectionHeading } from '../ui/SectionHeading';
import { ActionButton, PrimaryButton } from '../ui/PrimaryButton';
import { subscribeCrossTabStore } from '../../services/crossTabSync';
import { emitFeedback, emitStorageQuotaWarning } from '../../utils/feedbackBus';
import { captureEvent, reportStorageWriteFailure } from '../../utils/telemetry';
import {
  BUILT_IN_PLAYBOOK_TEMPLATES,
  MAX_PLAYBOOK_NAME_LENGTH,
  MAX_PLAYBOOK_NON_NEGOTIABLE_LENGTH,
  MAX_PLAYBOOK_NON_NEGOTIABLES,
  MAX_PLAYBOOK_SHAPE_LENGTH,
  MAX_PLAYBOOK_TEXTAREA_LENGTH,
  PERSONAL_PLAYBOOK_STORAGE_KEY,
  cloneTemplateToCustomPlaybook,
  createBlankCustomPlaybook,
  getActivePlaybook,
  getAllPlaybooks,
  readPersonalPlaybookStore,
  writePersonalPlaybookStore,
  type PersonalPlaybook,
  type PersonalPlaybookStore,
} from '../../utils/personalPlaybook';

interface PlaybookDraftSnapshot {
  name: string;
  preferredShape: string;
  playingStyle: string;
  clubAims: string;
  recruitmentPhilosophy: string;
  nonNegotiablesText: string;
}

type PendingPlaybookDiscardKey = 'cancel' | 'activate' | 'template' | 'blank';

type PendingPlaybookDiscardAction =
  | { kind: 'cancel' }
  | { kind: 'activate'; id: string }
  | { kind: 'template'; template: PersonalPlaybook }
  | { kind: 'blank' };

function createPlaybookDraftSnapshot(
  draft: PersonalPlaybook,
  nonNegotiablesText: string,
): PlaybookDraftSnapshot {
  return {
    name: draft.name,
    preferredShape: draft.preferredShape,
    playingStyle: draft.playingStyle,
    clubAims: draft.clubAims,
    recruitmentPhilosophy: draft.recruitmentPhilosophy,
    nonNegotiablesText,
  };
}

export const PersonalPlaybookManager: React.FC = () => {
  const { isDemoMode, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
  const [store, setStore] = useState<PersonalPlaybookStore>(() =>
    readPersonalPlaybookStore(sessionStorage),
  );
  const [editingDraft, setEditingDraft] = useState<PersonalPlaybook | null>(null);
  const [initialDraftSnapshot, setInitialDraftSnapshot] = useState<PlaybookDraftSnapshot | null>(
    null,
  );
  const [nonNegotiablesText, setNonNegotiablesText] = useState<string>('');
  const [hasAttemptedSave, setHasAttemptedSave] = useState(false);
  const pendingDiscardActionRef = useRef<PendingPlaybookDiscardAction | null>(null);
  const deleteConfirm = useInlineConfirm<string>({
    armedMessage:
      'Confirm deleting custom playbook. Activate Tap Again to Delete to remove it, or press Escape or Cancel.',
    cancelledMessage: 'Delete playbook cancelled.',
    confirmedMessage: 'Custom playbook deleted.',
    focusConfirmOnArm: false,
    restoreFocusOnCancel: true,
  });
  const discardConfirm = useInlineConfirm<PendingPlaybookDiscardKey>({
    armedMessage:
      'You have unsaved playbook edits. Activate Discard Changes to continue, or press Escape or Keep Editing.',
    cancelledMessage: 'Discard cancelled. Keeping your playbook edits.',
    confirmedMessage: 'Unsaved playbook changes discarded.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });
  const confirmDeleteId = deleteConfirm.armedKey;
  const cancelDeleteConfirm = deleteConfirm.cancel;
  const cancelDiscardConfirm = discardConfirm.cancel;
  const lastSessionKeyRef = useRef<string>(`${isDemoMode}::${sessionResetNonce}`);
  const lastStorageRef = useRef(sessionStorage);
  const prevDeleteStatusRef = useRef(deleteConfirm.statusMessage);
  const prevDiscardStatusRef = useRef(discardConfirm.statusMessage);
  const liveStatusMessageRef = useRef('');

  if (deleteConfirm.statusMessage !== prevDeleteStatusRef.current) {
    prevDeleteStatusRef.current = deleteConfirm.statusMessage;
    if (deleteConfirm.statusMessage) {
      liveStatusMessageRef.current = deleteConfirm.statusMessage;
    }
  }
  if (discardConfirm.statusMessage !== prevDiscardStatusRef.current) {
    prevDiscardStatusRef.current = discardConfirm.statusMessage;
    if (discardConfirm.statusMessage) {
      liveStatusMessageRef.current = discardConfirm.statusMessage;
    }
  }

  const isDraftDirty = useMemo(() => {
    if (!editingDraft || !initialDraftSnapshot) return false;
    return (
      editingDraft.name !== initialDraftSnapshot.name ||
      editingDraft.preferredShape !== initialDraftSnapshot.preferredShape ||
      editingDraft.playingStyle !== initialDraftSnapshot.playingStyle ||
      editingDraft.clubAims !== initialDraftSnapshot.clubAims ||
      editingDraft.recruitmentPhilosophy !== initialDraftSnapshot.recruitmentPhilosophy ||
      nonNegotiablesText !== initialDraftSnapshot.nonNegotiablesText
    );
  }, [editingDraft, initialDraftSnapshot, nonNegotiablesText]);

  useEffect(() => {
    if ((!editingDraft || !isDraftDirty) && discardConfirm.armed) {
      pendingDiscardActionRef.current = null;
      cancelDiscardConfirm({ restoreFocus: false, silent: true });
    }
  }, [editingDraft, isDraftDirty, discardConfirm.armed, cancelDiscardConfirm]);

  useEffect(() => {
    const nextSessionKey = `${isDemoMode}::${sessionResetNonce}`;
    if (lastSessionKeyRef.current !== nextSessionKey || lastStorageRef.current !== sessionStorage) {
      lastSessionKeyRef.current = nextSessionKey;
      lastStorageRef.current = sessionStorage;
      setStore(readPersonalPlaybookStore(sessionStorage));
      setEditingDraft(null);
      setInitialDraftSnapshot(null);
      setNonNegotiablesText('');
      setHasAttemptedSave(false);
      pendingDiscardActionRef.current = null;
      cancelDeleteConfirm({ restoreFocus: false, silent: true });
      cancelDiscardConfirm({ restoreFocus: false, silent: true });
    }
  }, [isDemoMode, sessionResetNonce, sessionStorage, cancelDeleteConfirm, cancelDiscardConfirm]);

  useEffect(() => {
    if (isDemoMode) return;
    return subscribeCrossTabStore('personalPlaybook', () => {
      setStore(readPersonalPlaybookStore(sessionStorage));
      emitFeedback({ text: 'Personal playbooks updated from another tab.', tone: 'info' });
    });
  }, [isDemoMode, sessionStorage]);

  const allPlaybooks = useMemo(() => getAllPlaybooks(store), [store]);
  const activePlaybook = useMemo(() => getActivePlaybook(store), [store]);

  const persistStore = (
    next: PersonalPlaybookStore,
    stage: 'activate' | 'save' | 'delete',
  ): boolean => {
    setStore(next);
    const result = writePersonalPlaybookStore(next, sessionStorage);
    if (!result.ok) {
      emitStorageQuotaWarning({
        storeKey: PERSONAL_PLAYBOOK_STORAGE_KEY,
        featureLabel: 'Personal playbooks',
        quotaExceeded: result.quotaExceeded,
      });
      reportStorageWriteFailure('personal_playbook', stage, stage === 'delete' ? 'delete' : 'put');
      return false;
    }
    return true;
  };

  const closeEditor = () => {
    setEditingDraft(null);
    setInitialDraftSnapshot(null);
    setNonNegotiablesText('');
    setHasAttemptedSave(false);
  };

  const openDraftEditor = (draft: PersonalPlaybook, nextNonNegotiablesText: string) => {
    setEditingDraft(draft);
    setNonNegotiablesText(nextNonNegotiablesText);
    setInitialDraftSnapshot(createPlaybookDraftSnapshot(draft, nextNonNegotiablesText));
    setHasAttemptedSave(false);
  };

  const nonEmptyRuleLines = useMemo(
    () =>
      nonNegotiablesText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    [nonNegotiablesText],
  );
  const overRuleCount = nonEmptyRuleLines.length > MAX_PLAYBOOK_NON_NEGOTIABLES;
  const tooLongRuleIndex = nonEmptyRuleLines.findIndex(
    (line) => line.length > MAX_PLAYBOOK_NON_NEGOTIABLE_LENGTH,
  );
  const trimmedDraftName = editingDraft?.name.trim() ?? '';
  const nameError =
    hasAttemptedSave && trimmedDraftName.length === 0
      ? 'Enter a playbook name before saving.'
      : null;
  const rulesError = overRuleCount
    ? `Keep at most ${MAX_PLAYBOOK_NON_NEGOTIABLES} non-empty rules (currently ${nonEmptyRuleLines.length}).`
    : tooLongRuleIndex >= 0
      ? `Rule ${tooLongRuleIndex + 1} exceeds the ${MAX_PLAYBOOK_NON_NEGOTIABLE_LENGTH}-character limit.`
      : null;

  const executeActivate = (id: string) => {
    deleteConfirm.cancel({ restoreFocus: false, silent: true });
    closeEditor();
    if (id === store.activePlaybookId) return;
    const isCustom = store.customPlaybooks.some((p) => p.id === id);
    if (persistStore({ ...store, activePlaybookId: id }, 'activate')) {
      captureEvent('personal_playbook_activated', {
        source: isCustom ? 'custom' : 'template',
        custom_count: store.customPlaybooks.length,
      });
    }
  };

  const executeStartFromTemplate = (template: PersonalPlaybook) => {
    deleteConfirm.cancel({ restoreFocus: false, silent: true });
    const cloned = cloneTemplateToCustomPlaybook(template);
    openDraftEditor(cloned, cloned.nonNegotiables.join('\n'));
    captureEvent('personal_playbook_editor_opened', {
      mode: 'template',
      custom_count: store.customPlaybooks.length,
    });
  };

  const executeStartBlank = () => {
    deleteConfirm.cancel({ restoreFocus: false, silent: true });
    const blank = createBlankCustomPlaybook();
    openDraftEditor(blank, '');
    captureEvent('personal_playbook_editor_opened', {
      mode: 'blank',
      custom_count: store.customPlaybooks.length,
    });
  };

  const armDiscardConfirm = (action: PendingPlaybookDiscardAction) => {
    deleteConfirm.cancel({ restoreFocus: false, silent: true });
    pendingDiscardActionRef.current = action;
    discardConfirm.arm(action.kind);
  };

  const handleActivate = (id: string) => {
    if (editingDraft && isDraftDirty) {
      armDiscardConfirm({ kind: 'activate', id });
      return;
    }
    pendingDiscardActionRef.current = null;
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    executeActivate(id);
  };

  const handleStartFromTemplate = (template: PersonalPlaybook) => {
    if (editingDraft && isDraftDirty) {
      armDiscardConfirm({ kind: 'template', template });
      return;
    }
    pendingDiscardActionRef.current = null;
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    executeStartFromTemplate(template);
  };

  const handleStartBlank = () => {
    if (editingDraft && isDraftDirty) {
      armDiscardConfirm({ kind: 'blank' });
      return;
    }
    pendingDiscardActionRef.current = null;
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    executeStartBlank();
  };

  const handleEditCustom = (playbook: PersonalPlaybook) => {
    deleteConfirm.cancel({ restoreFocus: false, silent: true });
    pendingDiscardActionRef.current = null;
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    openDraftEditor(
      { ...playbook, nonNegotiables: [...playbook.nonNegotiables] },
      playbook.nonNegotiables.join('\n'),
    );
    captureEvent('personal_playbook_editor_opened', {
      mode: 'edit',
      custom_count: store.customPlaybooks.length,
    });
  };

  const handleCancelEdit = () => {
    if (editingDraft && isDraftDirty) {
      armDiscardConfirm({ kind: 'cancel' });
      return;
    }
    pendingDiscardActionRef.current = null;
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    closeEditor();
  };

  const handleConfirmDiscard = () => {
    const pending = pendingDiscardActionRef.current;
    pendingDiscardActionRef.current = null;
    discardConfirm.complete('Unsaved playbook changes discarded.');
    if (!pending || pending.kind === 'cancel') {
      closeEditor();
      return;
    }
    if (pending.kind === 'activate') {
      executeActivate(pending.id);
      return;
    }
    if (pending.kind === 'template') {
      executeStartFromTemplate(pending.template);
      return;
    }
    executeStartBlank();
  };

  const handleKeepEditing = () => {
    pendingDiscardActionRef.current = null;
    discardConfirm.cancel({ restoreFocus: true });
  };

  const handleSaveDraft = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingDraft) return;
    setHasAttemptedSave(true);
    if (trimmedDraftName.length === 0 || overRuleCount || tooLongRuleIndex >= 0) {
      return;
    }
    const nonNegotiables = nonEmptyRuleLines;

    const saved: PersonalPlaybook = {
      ...editingDraft,
      name: trimmedDraftName,
      subtitle: editingDraft.subtitle.trim() || 'Personal tactical philosophy and club objectives.',
      source: 'custom',
      nonNegotiables,
      updatedAt: new Date().toISOString().slice(0, 10),
    };

    const exists = store.customPlaybooks.some((p) => p.id === saved.id);
    const nextCustom = exists
      ? store.customPlaybooks.map((p) => (p.id === saved.id ? saved : p))
      : [...store.customPlaybooks, saved];

    pendingDiscardActionRef.current = null;
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    if (
      persistStore(
        {
          activePlaybookId: saved.id,
          customPlaybooks: nextCustom,
        },
        'save',
      )
    ) {
      captureEvent('personal_playbook_saved', {
        is_update: exists,
        rule_count: nonNegotiables.length,
        custom_count: nextCustom.length,
      });
      emitFeedback({
        text: `Playbook "${saved.name}" saved and activated.`,
        tone: 'success',
      });
    }
    closeEditor();
  };

  const handleCancelDelete = () => {
    deleteConfirm.cancel({ restoreFocus: true });
  };

  const handleRequestDeleteCustom = (id: string) => {
    pendingDiscardActionRef.current = null;
    discardConfirm.cancel({ restoreFocus: false, silent: true });
    if (!deleteConfirm.isArmed(id)) {
      deleteConfirm.arm(id);
      return;
    }
    deleteConfirm.complete('Custom playbook deleted.');
    handleDeleteCustom(id);
  };

  const handleDeleteCustom = (id: string) => {
    const wasActive = store.activePlaybookId === id;
    const nextCustom = store.customPlaybooks.filter((p) => p.id !== id);
    const nextActiveId = wasActive ? BUILT_IN_PLAYBOOK_TEMPLATES[0].id : store.activePlaybookId;
    if (
      persistStore(
        {
          activePlaybookId: nextActiveId,
          customPlaybooks: nextCustom,
        },
        'delete',
      )
    ) {
      captureEvent('personal_playbook_deleted', {
        remaining_count: nextCustom.length,
        was_active: wasActive,
      });
    }
    if (editingDraft?.id === id) {
      closeEditor();
    }
  };

  return (
    <div className="space-y-4" data-testid="personal-playbook-manager">
      <div {...deleteConfirm.statusRegionProps} className="sr-only">
        {liveStatusMessageRef.current}
      </div>
      {/* Active Playbook Selector & Actions */}
      <div className="rounded-xl border border-emerald-500/35 bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="inline-flex items-center gap-1.5 type-label font-bold text-emerald-400">
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              Active for App &amp; AI Analyst
            </div>
            <SectionHeading level={3} scale="card" className="text-white">
              {activePlaybook.name}
            </SectionHeading>
            <p className="text-xs text-slate-300 leading-relaxed">{activePlaybook.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full desktop-shell:shrink-0">
            <button
              type="button"
              onClick={() => handleStartFromTemplate(activePlaybook)}
              className="min-h-[44px] desktop-shell:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 text-xs font-semibold text-emerald-200 transition cursor-pointer"
            >
              <Copy aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              Use as Template
            </button>
            <button
              type="button"
              onClick={handleStartBlank}
              className="min-h-[44px] desktop-shell:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 text-xs font-semibold text-slate-100 transition cursor-pointer"
            >
              <Plus aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              New Custom
            </button>
          </div>
        </div>

        {/* Playbook Switcher Pills */}
        <div className="space-y-1.5">
          <div className="type-label text-slate-400">
            Switch Active Playbook ({allPlaybooks.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {allPlaybooks.map((pb) => {
              const isActive = pb.id === activePlaybook.id;
              return (
                <button
                  key={pb.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handleActivate(pb.id)}
                  className={`min-h-[44px] desktop-shell:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition cursor-pointer ${
                    isActive
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'border-slate-700 surface-recessed text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {isActive && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
                  <span>{pb.name}</span>
                  <span className="type-meta">
                    {pb.source === 'custom' ? '· Custom' : '· Template'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {activePlaybook.source === 'custom' && !editingDraft && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => handleEditCustom(activePlaybook)}
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 text-xs font-semibold text-sky-200 cursor-pointer"
            >
              <Edit3 aria-hidden="true" className="h-3.5 w-3.5" />
              Edit This Playbook
            </button>
            {confirmDeleteId === activePlaybook.id ? (
              <ActionButton
                ref={deleteConfirm.triggerRef}
                variant="danger"
                size="sm"
                onClick={() => handleRequestDeleteCustom(activePlaybook.id)}
                className="border border-rose-400"
              >
                <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                Tap Again to Delete
              </ActionButton>
            ) : (
              <button
                ref={deleteConfirm.triggerRef}
                type="button"
                onClick={() => handleRequestDeleteCustom(activePlaybook.id)}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 text-xs font-semibold text-rose-200 transition cursor-pointer"
              >
                <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                Delete
              </button>
            )}
            {confirmDeleteId === activePlaybook.id && (
              <button
                type="button"
                onClick={handleCancelDelete}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>
        )}
      </div>

      {/* Custom Playbook Editor Form */}
      {editingDraft && (
        <form
          onSubmit={handleSaveDraft}
          noValidate
          className="rounded-xl border border-sky-500/40 bg-slate-900 p-4 space-y-3"
        >
          <div className="text-xs font-bold uppercase tracking-wider text-sky-300">
            Customise Your Playbook (Updates App &amp; AI Analyst)
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1 text-xs text-slate-300">
              <label htmlFor="playbook-name-input" className="block font-semibold">
                Playbook Name
              </label>
              <input
                id="playbook-name-input"
                type="text"
                required
                maxLength={MAX_PLAYBOOK_NAME_LENGTH}
                value={editingDraft.name}
                onChange={(e) => setEditingDraft({ ...editingDraft, name: e.target.value })}
                placeholder="e.g. Zelzate Promotion Blueprint"
                aria-invalid={nameError ? 'true' : undefined}
                aria-describedby={nameError ? 'playbook-name-error' : undefined}
                className={`w-full min-h-[44px] rounded-lg border surface-recessed px-3 text-base sm:text-xs text-white focus:outline-none focus:ring-2 ${
                  nameError
                    ? 'border-rose-500/80 focus:ring-rose-500'
                    : 'border-slate-700 focus:ring-emerald-500'
                }`}
              />
              {nameError && (
                <p
                  id="playbook-name-error"
                  role="alert"
                  className="text-xs text-rose-400 leading-snug"
                >
                  {nameError}
                </p>
              )}
            </div>

            <label className="space-y-1 text-xs text-slate-300">
              <span className="font-semibold">Preferred Formation / Shape</span>
              <input
                type="text"
                maxLength={MAX_PLAYBOOK_SHAPE_LENGTH}
                value={editingDraft.preferredShape}
                onChange={(e) =>
                  setEditingDraft({
                    ...editingDraft,
                    preferredShape: e.target.value,
                  })
                }
                placeholder="e.g. 4-3-3 DM Wide or 3-4-2-1"
                className="w-full min-h-[44px] rounded-lg border border-slate-700 surface-recessed px-3 text-base sm:text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs text-slate-300">
            <span className="font-semibold">Playing Style &amp; Tactical Identity</span>
            <textarea
              rows={2}
              maxLength={MAX_PLAYBOOK_TEXTAREA_LENGTH}
              value={editingDraft.playingStyle}
              onChange={(e) => setEditingDraft({ ...editingDraft, playingStyle: e.target.value })}
              placeholder="How do you want your team to build up, press, and defend?"
              className="w-full rounded-lg border border-slate-700 surface-recessed p-3 text-base sm:text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </label>

          <label className="block space-y-1 text-xs text-slate-300">
            <span className="font-semibold">Club Aims &amp; Season Objectives</span>
            <textarea
              rows={2}
              maxLength={MAX_PLAYBOOK_TEXTAREA_LENGTH}
              value={editingDraft.clubAims}
              onChange={(e) => setEditingDraft({ ...editingDraft, clubAims: e.target.value })}
              placeholder="e.g. Avoid relegation while cutting wage bill by 15% and developing U21 starters"
              className="w-full rounded-lg border border-slate-700 surface-recessed p-3 text-base sm:text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </label>

          <label className="block space-y-1 text-xs text-slate-300">
            <span className="font-semibold">Recruitment &amp; Transfer Philosophy</span>
            <textarea
              rows={2}
              maxLength={MAX_PLAYBOOK_TEXTAREA_LENGTH}
              value={editingDraft.recruitmentPhilosophy}
              onChange={(e) =>
                setEditingDraft({
                  ...editingDraft,
                  recruitmentPhilosophy: e.target.value,
                })
              }
              placeholder="e.g. Free transfers and U23 loans only; high Work Rate and Determination"
              className="w-full rounded-lg border border-slate-700 surface-recessed p-3 text-base sm:text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </label>

          <div className="space-y-1 text-xs text-slate-300">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="playbook-rules-textarea" className="font-semibold">
                Non-Negotiable Rules (one per line)
              </label>
              <span
                id="playbook-rules-count"
                className={`font-mono tabular-nums ${
                  rulesError ? 'text-rose-400 font-semibold' : 'text-slate-400'
                }`}
              >
                {nonEmptyRuleLines.length} / {MAX_PLAYBOOK_NON_NEGOTIABLES} rules
              </span>
            </div>
            <textarea
              id="playbook-rules-textarea"
              rows={3}
              value={nonNegotiablesText}
              onChange={(e) => setNonNegotiablesText(e.target.value)}
              placeholder={`One key rule per line (max ${MAX_PLAYBOOK_NON_NEGOTIABLES} rules, ${MAX_PLAYBOOK_NON_NEGOTIABLE_LENGTH} chars each)...`}
              aria-invalid={rulesError ? 'true' : undefined}
              aria-describedby={
                rulesError ? 'playbook-rules-error playbook-rules-count' : 'playbook-rules-count'
              }
              className={`w-full rounded-lg border surface-recessed p-3 text-base sm:text-xs text-white focus:outline-none focus:ring-2 ${
                rulesError
                  ? 'border-rose-500/80 focus:ring-rose-500'
                  : 'border-slate-700 focus:ring-emerald-500'
              }`}
            />
            {rulesError && (
              <p
                id="playbook-rules-error"
                role="alert"
                className="text-xs text-rose-400 leading-snug"
              >
                {rulesError}
              </p>
            )}
          </div>

          {discardConfirm.armed && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 min-w-0 max-w-full">
              <p className="text-xs font-medium text-amber-200 min-w-0">
                You have unsaved playbook changes. Discard them?
              </p>
              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full desktop-shell:shrink-0">
                <ActionButton
                  ref={discardConfirm.confirmRef}
                  variant="danger"
                  size="sm"
                  onClick={handleConfirmDiscard}
                  className="border border-rose-400"
                >
                  Discard Changes
                </ActionButton>
                <button
                  type="button"
                  onClick={handleKeepEditing}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Keep Editing
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              ref={discardConfirm.triggerRef}
              type="button"
              onClick={handleCancelEdit}
              className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-4 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <PrimaryButton type="submit">Save &amp; Activate Playbook</PrimaryButton>
          </div>
        </form>
      )}

      {/* Active Playbook Philosophy Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-1.5">
          <div className="type-label font-bold text-emerald-400">Preferred Shape &amp; Style</div>
          <div className="text-sm sm:text-base font-mono font-bold text-white">
            {activePlaybook.preferredShape}
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            {activePlaybook.playingStyle || 'No playing style notes added yet.'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-1.5">
          <div className="type-label font-bold text-sky-400">Club Aims &amp; Recruitment</div>
          <p className="text-xs text-slate-200 leading-relaxed">
            {activePlaybook.clubAims || 'No club aims set yet.'}
          </p>
          {activePlaybook.recruitmentPhilosophy && (
            <p className="type-body text-slate-400 leading-relaxed pt-1 border-t border-slate-800">
              {activePlaybook.recruitmentPhilosophy}
            </p>
          )}
        </div>
      </div>

      {/* Non-Negotiables */}
      {activePlaybook.nonNegotiables.length > 0 && (
        <div className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-2">
          <div className="type-label font-bold text-amber-300">
            Non-Negotiable Rules Sent to AI Analyst
          </div>
          <ul className="space-y-1.5 text-xs text-slate-200">
            {activePlaybook.nonNegotiables.map((rule, idx) => (
              <li key={idx} className="flex items-start gap-2 leading-snug">
                <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span>{rule}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Detailed Reference Rule Cards */}
      {activePlaybook.rules.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {activePlaybook.rules.map((rule) => (
            <div
              key={rule.id}
              className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 type-meta text-slate-400">
                <span>{rule.section || 'Playbook Law'}</span>
                <span className="font-mono text-emerald-400 font-semibold">{rule.tag}</span>
              </div>
              <SectionHeading level={4} scale="eyebrow" className="text-white">
                {rule.title}
              </SectionHeading>
              <p className="type-body text-slate-300 leading-relaxed">{rule.summary}</p>
              {rule.inGameSetting && (
                <div className="pt-2 border-t border-slate-800 type-meta font-mono text-emerald-300">
                  {rule.inGameSetting}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
