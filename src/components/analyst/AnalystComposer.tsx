import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ClipboardPaste, Plus, Send, SlidersHorizontal, Upload, Zap } from 'lucide-react';
import { getStatusTextClass } from '../../design/statusTokens';
import { assignRef } from '../../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import { usePopoverDialog } from '../../hooks/usePopoverDialog';
import { DECODE_HELP } from '../../utils/onboardingCopy';
import { PRIVACY_COPY } from '../../utils/privacyCopy';
import { FM_IMPORT_ACCEPT } from '../../utils/sectionLabels';
import { createLazyModuleLoader } from '../../utils/lazyModuleCache';
import { DisclosureButton } from '../DisclosureButton';
import { PrimaryButton } from '../ui/PrimaryButton';

const fmSaveReaderLoader = createLazyModuleLoader(
  () => import('../../services/fmSaveReader'),
  'AnalystComposer:fmSaveReader',
);

export const ANALYST_COMPOSER_MOBILE_PLACEHOLDER = 'Ask tactics or attach a .fm save / view…';
export const ANALYST_COMPOSER_DESKTOP_PLACEHOLDER =
  'Ask tactics, drop a .fm save or squad view (.html, .rtf, .csv), or paste screenshots…';

export function getAnalystComposerPlaceholder(isMobileViewport: boolean): string {
  return isMobileViewport
    ? ANALYST_COMPOSER_MOBILE_PLACEHOLDER
    : ANALYST_COMPOSER_DESKTOP_PLACEHOLDER;
}

export interface ComposerKeyDownGuardInput {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  isSending: boolean;
  isDecoding: boolean;
  isCoarsePointer: boolean;
}

/**
 * Returns true when pressing Enter inside the Analyst composer should submit
 * the message (plain Enter on non-coarse pointers while not composing or busy).
 */
export function shouldSubmitComposerOnKeyDown(input: ComposerKeyDownGuardInput): boolean {
  if (input.key !== 'Enter') return false;
  if (input.shiftKey || input.ctrlKey || input.altKey || input.metaKey) return false;
  if (input.isComposing || input.keyCode === 229) return false;
  if (input.isSending || input.isDecoding) return false;
  if (input.isCoarsePointer) return false;
  return true;
}

export interface AnalystComposerHandle {
  getValue: () => string;
  setValue: (next: string | ((prev: string) => string)) => void;
  clear: () => void;
}

export interface AnalystComposerProps {
  composerRef?: React.Ref<AnalystComposerHandle>;
  /** Optional ref attached to the composer textarea for inline focus handoff (R841). */
  textareaRef?: React.Ref<HTMLTextAreaElement>;
  initialMessageInput?: string;
  messageInput?: string;
  onMessageInputChange?: (value: string) => void;
  onSubmit: (event?: React.SubmitEvent<HTMLFormElement>) => void;
  isSending: boolean;
  isDecoding: boolean;
  hasLoadedSave: boolean;
  decodeTarget: 'local' | 'server';
  onDecodeTargetChange: (target: 'local' | 'server') => void;
  fastSync: boolean;
  onFastSyncToggle: (checked: boolean) => void;
  onFilesSelected: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onPasteButtonClick: () => void;
  onTextareaPaste: (event: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  syncStatusLabel: string;
  syncStatusWarning: boolean;
  fullSyncRecoveryNonce?: number;
  fullSyncHighlighted?: boolean;
}

/** Message box plus the attach, paste and decode-target controls under it. */
const AnalystComposerInner: React.FC<AnalystComposerProps> = ({
  composerRef,
  textareaRef: externalTextareaRef,
  initialMessageInput = '',
  messageInput: controlledMessageInput,
  onMessageInputChange,
  onSubmit,
  isSending,
  isDecoding,
  hasLoadedSave,
  decodeTarget,
  onDecodeTargetChange,
  fastSync,
  onFastSyncToggle,
  onFilesSelected,
  onPasteButtonClick,
  onTextareaPaste,
  syncStatusLabel,
  syncStatusWarning,
  fullSyncRecoveryNonce = 0,
  fullSyncHighlighted = false,
}) => {
  const isMobileViewport = useIsMobileViewport('compact');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const attachTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [internalMessageInput, setInternalMessageInput] = useState(initialMessageInput);
  const isControlled = controlledMessageInput !== undefined;
  const messageInput = isControlled ? controlledMessageInput : internalMessageInput;
  const valueRef = useRef<string>(messageInput);
  valueRef.current = messageInput;
  const [showSyncOptions, setShowSyncOptions] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const lastRecoveryNonceRef = useRef(0);

  useEffect(() => {
    if (fullSyncRecoveryNonce > lastRecoveryNonceRef.current) {
      lastRecoveryNonceRef.current = fullSyncRecoveryNonce;
      setShowSyncOptions(true);
    }
  }, [fullSyncRecoveryNonce]);

  const updateMessageInput = useCallback(
    (next: string | ((prev: string) => string)) => {
      const resolved = typeof next === 'function' ? next(valueRef.current) : next;
      valueRef.current = resolved;
      if (!isControlled) {
        setInternalMessageInput(resolved);
      }
      onMessageInputChange?.(resolved);
    },
    [isControlled, onMessageInputChange],
  );

  useImperativeHandle(
    composerRef,
    () => ({
      getValue: () => valueRef.current,
      setValue: (next) => {
        updateMessageInput(next);
      },
      clear: () => {
        updateMessageInput('');
      },
    }),
    [updateMessageInput],
  );

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const isShortViewport =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-height: 500px)').matches;
    const minHeight = isShortViewport ? 44 : isMobileViewport ? 62 : 48;
    el.rows = isShortViewport ? 1 : 2;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, minHeight), 128)}px`;
  }, [isMobileViewport, messageInput]);

  usePopoverDialog({
    isOpen: attachMenuOpen,
    isNarrow: false,
    autoFocus: true,
    roleMode: 'menu',
    onClose: () => setAttachMenuOpen(false),
    triggerRef: attachTriggerRef,
    panelRef: attachMenuRef,
  });

  const handleImportClick = () => {
    if (decodeTarget === 'local') {
      void fmSaveReaderLoader
        .load()
        .then((mod) => mod.warmBrowserDecoder())
        .catch(() => {});
    }
    fileInputRef.current?.click();
  };

  const handleTextareaKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    if (
      shouldSubmitComposerOnKeyDown({
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        isComposing: event.nativeEvent?.isComposing ?? false,
        keyCode: event.keyCode,
        isSending,
        isDecoding,
        isCoarsePointer,
      })
    ) {
      event.preventDefault();
      onSubmit();
    }
  };

  return (
    <form
      onSubmit={onSubmit}
      className="sticky bottom-0 z-10 desktop-shell:static bg-white/95 dark:bg-slate-900/95 desktop-shell:bg-transparent desktop-shell:dark:bg-transparent backdrop-blur desktop-shell:backdrop-blur-none pt-1.5 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] desktop-shell:p-0 space-y-1.5 desktop-shell:space-y-2"
    >
      <div className="flex items-end gap-1.5 sm:gap-2">
        <input
          ref={fileInputRef}
          id="chat-multi-file-upload"
          name="analystAttachments"
          aria-label="Import .fm save, exported squad view (.html, .rtf, .csv), or image"
          type="file"
          accept={FM_IMPORT_ACCEPT}
          multiple
          onChange={onFilesSelected}
          className="hidden"
        />

        {/* Compact shell: single 44x44px attach menu collapsing Import .fm / View / Image + Paste */}
        <div className="relative desktop-shell:hidden shrink-0">
          <DisclosureButton
            ref={attachTriggerRef}
            onClick={() => setAttachMenuOpen((prev) => !prev)}
            aria-label="Attach .fm save, squad view, image, or paste"
            title="Attach .fm save, exported squad view (.html, .rtf, .csv), image, or paste"
            aria-haspopup="menu"
            expanded={attachMenuOpen}
            controlsId="analyst-composer-attach-menu"
            className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              attachMenuOpen
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                : 'text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-700'
            }`}
          >
            <Plus
              aria-hidden="true"
              className={`w-5 h-5 transition-transform ${
                attachMenuOpen
                  ? 'rotate-45 text-emerald-600 dark:text-emerald-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            />
          </DisclosureButton>

          {attachMenuOpen && (
            <div
              ref={attachMenuRef}
              id="analyst-composer-attach-menu"
              role="menu"
              aria-label="Attach or paste"
              tabIndex={-1}
              className="absolute left-0 bottom-full mb-2 z-50 w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl shadow-black/20 dark:shadow-black/60 p-1.5 space-y-1 focus:outline-none"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAttachMenuOpen(false);
                  handleImportClick();
                }}
                aria-label="Import .fm / View / Image"
                className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <Upload
                  aria-hidden="true"
                  className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                />
                <span>Import .fm / View / Image</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAttachMenuOpen(false);
                  onPasteButtonClick();
                }}
                aria-label="Paste text or screenshot"
                className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <ClipboardPaste
                  aria-hidden="true"
                  className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0"
                />
                <span>Paste</span>
              </button>
            </div>
          )}
        </div>

        {/* Desktop shell: inline Import .fm / View / Image + Paste buttons */}
        <button
          type="button"
          onClick={handleImportClick}
          aria-label="Import .fm / View / Image"
          title="Import .fm save, exported squad view (.html, .rtf, .csv), or screenshot"
          className="hidden desktop-shell:inline-flex min-h-[44px] desktop-shell:min-h-[36px] min-w-[44px] items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer transition shrink-0"
        >
          <Upload className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span>Import .fm / View / Image</span>
        </button>

        <button
          type="button"
          onClick={onPasteButtonClick}
          aria-label="Paste text or screenshot"
          title="Paste text or a screenshot from your clipboard"
          className="hidden desktop-shell:inline-flex min-h-[44px] desktop-shell:min-h-[36px] min-w-[44px] items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer transition shrink-0"
        >
          <ClipboardPaste className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          <span className="hidden desktop-shell:inline">Paste</span>
        </button>

        <textarea
          ref={(node) => {
            textareaRef.current = node;
            assignRef(externalTextareaRef, node);
          }}
          id="analyst-chat-input"
          name="analystMessage"
          rows={2}
          aria-label="Message your FM27 Tactical Analyst"
          placeholder={getAnalystComposerPlaceholder(isMobileViewport)}
          value={messageInput}
          onChange={(e) => updateMessageInput(e.target.value)}
          onKeyDown={handleTextareaKeyDown}
          onPaste={onTextareaPaste}
          className="flex-1 min-w-0 min-h-[62px] short-viewport:min-h-[44px] desktop-shell:min-h-[48px] max-h-32 overflow-y-auto px-3 py-2 text-base desktop-shell:text-xs leading-snug bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
        />

        <PrimaryButton
          type="submit"
          aria-label="Send message"
          title="Send message (Enter)"
          disabled={isSending || isDecoding}
          className="min-w-[44px] px-3 sm:px-4 shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Send</span>
        </PrimaryButton>
      </div>

      {hasLoadedSave && (
        <div className="space-y-1.5">
          <p className="type-meta text-slate-600 dark:text-slate-400 leading-snug">
            {PRIVACY_COPY.analystCloudNotice}
          </p>
          <div className="flex items-center justify-between gap-2 type-meta">
            <button
              type="button"
              onClick={() => setShowSyncOptions((prev) => !prev)}
              aria-expanded={showSyncOptions}
              aria-controls="analyst-composer-sync-options"
              className="inline-flex items-center gap-1.5 min-h-[44px] desktop-shell:min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>{showSyncOptions ? 'Hide sync options' : 'Sync options'}</span>
            </button>
            <span
              className={`truncate ${
                syncStatusWarning
                  ? `${getStatusTextClass('warning')} font-medium`
                  : fullSyncHighlighted
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {syncStatusLabel}
            </span>
          </div>

          <div
            id="analyst-composer-sync-options"
            className={`${
              showSyncOptions ? 'flex' : 'hidden'
            } flex-wrap items-center justify-between gap-2 type-meta text-slate-600 dark:text-slate-400`}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <label
                htmlFor="fm-ondevice-composer-toggle"
                className="inline-flex min-h-[44px] desktop-shell:min-h-[36px] items-center gap-1.5 cursor-pointer select-none hover:text-slate-900 dark:hover:text-slate-200"
              >
                <input
                  id="fm-ondevice-composer-toggle"
                  type="checkbox"
                  checked={decodeTarget === 'local'}
                  onChange={(e) => onDecodeTargetChange(e.target.checked ? 'local' : 'server')}
                  className="accent-emerald-500 w-3.5 h-3.5 cursor-pointer"
                />
                <span>On-device decode</span>
              </label>
              <label
                htmlFor="fm-fast-sync-composer-toggle"
                className="inline-flex min-h-[44px] desktop-shell:min-h-[36px] items-center gap-1.5 cursor-pointer select-none hover:text-slate-900 dark:hover:text-slate-200"
              >
                <input
                  id="fm-fast-sync-composer-toggle"
                  type="checkbox"
                  checked={fastSync}
                  onChange={(e) => onFastSyncToggle(e.target.checked)}
                  className="accent-amber-500 w-3.5 h-3.5 cursor-pointer"
                />
                <Zap className="w-3 h-3 text-amber-400" />
                <span>Fast Sync on next .fm upload</span>
              </label>
            </div>
            {decodeTarget === 'server' && (
              <p className="w-full type-meta text-amber-700 dark:text-amber-300">
                {DECODE_HELP.server}
              </p>
            )}
          </div>
        </div>
      )}
    </form>
  );
};

export const AnalystComposer = React.memo(AnalystComposerInner);
