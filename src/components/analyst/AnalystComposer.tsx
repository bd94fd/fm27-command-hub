import React, { useEffect, useRef, useState } from 'react';
import { ClipboardPaste, Send, SlidersHorizontal, Upload, Zap } from 'lucide-react';

export interface AnalystComposerProps {
  messageInput: string;
  onMessageInputChange: (value: string) => void;
  onSubmit: (event?: React.FormEvent) => void;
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
}

/** Message box plus the attach, paste and decode-target controls under it. */
export const AnalystComposer: React.FC<AnalystComposerProps> = ({
  messageInput,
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
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [showSyncOptions, setShowSyncOptions] = useState(false);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 48), 128)}px`;
  }, [messageInput]);

  const handleImportClick = () => {
    if (decodeTarget === 'local') {
      void import('../../services/fmSaveReader').then((mod) => mod.warmBrowserDecoder());
    }
    fileInputRef.current?.click();
  };

  return (
    <form
      onSubmit={onSubmit}
      className="sticky bottom-0 z-10 md:static bg-white/95 dark:bg-slate-900/95 md:bg-transparent md:dark:bg-transparent backdrop-blur md:backdrop-blur-none pt-1.5 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] md:p-0 space-y-1.5 md:space-y-2"
    >
      <div className="flex items-end gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={handleImportClick}
          aria-label="Import .fm / Image"
          title="Import .fm save or attach a screenshot"
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl cursor-pointer transition shrink-0"
        >
          <Upload className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span className="hidden sm:inline">Import .fm / Image</span>
        </button>
        <input
          ref={fileInputRef}
          id="chat-multi-file-upload"
          name="analystAttachments"
          aria-label="Import .fm save or attach image"
          type="file"
          accept=".fm,image/*,.csv,.html,.htm,.rtf,.txt"
          multiple
          onChange={onFilesSelected}
          className="hidden"
        />

        <button
          type="button"
          onClick={onPasteButtonClick}
          aria-label="Paste text or screenshot"
          title="Paste text or a screenshot from your clipboard"
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl cursor-pointer transition shrink-0"
        >
          <ClipboardPaste className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          <span className="hidden md:inline">Paste</span>
        </button>

        <textarea
          ref={textareaRef}
          id="analyst-chat-input"
          name="analystMessage"
          rows={2}
          aria-label="Message your FM27 Tactical Analyst"
          placeholder="Ask tactics, drop a .fm save, or paste screenshots…"
          value={messageInput}
          onChange={(e) => onMessageInputChange(e.target.value)}
          onPaste={onTextareaPaste}
          className="flex-1 min-w-0 min-h-[48px] max-h-32 overflow-y-auto px-3 py-2 text-base md:text-xs leading-snug bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
        />

        <button
          type="submit"
          aria-label="Send message"
          disabled={isSending || isDecoding}
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2.5 text-xs font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl transition cursor-pointer shrink-0 disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </div>

      {hasLoadedSave && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-micro">
            <button
              type="button"
              onClick={() => setShowSyncOptions((prev) => !prev)}
              aria-expanded={showSyncOptions}
              aria-controls="analyst-composer-sync-options"
              className="inline-flex items-center gap-1.5 min-h-[36px] md:min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>{showSyncOptions ? 'Hide sync options' : 'Sync options'}</span>
            </button>
            <span className={`truncate ${syncStatusWarning ? 'text-amber-300 font-medium' : 'text-slate-500 dark:text-slate-400'}`}>
              {syncStatusLabel}
            </span>
          </div>

          <div
            id="analyst-composer-sync-options"
            className={`${
              showSyncOptions ? 'flex' : 'hidden'
            } flex-wrap items-center justify-between gap-2 text-micro text-slate-600 dark:text-slate-400`}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <label
                htmlFor="fm-ondevice-composer-toggle"
                className="inline-flex min-h-[36px] items-center gap-1.5 cursor-pointer select-none hover:text-slate-900 dark:hover:text-slate-200"
              >
                <input
                  id="fm-ondevice-composer-toggle"
                  type="checkbox"
                  checked={decodeTarget === 'local'}
                  onChange={(e) =>
                    onDecodeTargetChange(e.target.checked ? 'local' : 'server')
                  }
                  className="accent-emerald-500 w-3.5 h-3.5 cursor-pointer"
                />
                <span>On-device decode</span>
              </label>
              <label
                htmlFor="fm-fast-sync-composer-toggle"
                className="inline-flex min-h-[36px] items-center gap-1.5 cursor-pointer select-none hover:text-slate-900 dark:hover:text-slate-200"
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
          </div>
        </div>
      )}
    </form>
  );
};
