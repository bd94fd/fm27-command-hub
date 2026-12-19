/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock, X } from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { trapTabKey } from '../utils/focusTrap';
import { SectionHeading } from './ui/SectionHeading';

export interface HubAccessModalProps {
  isOpen: boolean;
  rejectedPreviousToken?: boolean;
  onSubmit: (token: string) => void;
  onCancel: () => void;
}

export const HubAccessModal: React.FC<HubAccessModalProps> = ({
  isOpen,
  rejectedPreviousToken = false,
  onSubmit,
  onCancel,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);

  useModalDialog({
    isOpen,
    onClose: onCancel,
    surfaceRef,
    rootRef,
  });

  useEffect(() => {
    if (!isOpen) {
      setToken('');
      setShowToken(false);
      return;
    }
    inputRef.current?.focus();
  }, [isOpen]);

  if (!isOpen) return null;

  const trimmedToken = token.trim();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    trapTabKey(event, surfaceRef.current, document.activeElement);
  };

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!trimmedToken) return;
    onSubmit(trimmedToken);
  };

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm"
      style={{
        paddingTop: 'calc(1rem + env(safe-area-inset-top, 0px))',
        paddingRight: 'calc(1rem + env(safe-area-inset-right, 0px))',
        paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'calc(1rem + env(safe-area-inset-left, 0px))',
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onCancel();
        }
      }}
    >
      <div
        ref={surfaceRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="hub-access-modal-title"
        aria-describedby="hub-access-modal-description"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="w-full max-w-md max-h-full overflow-y-auto overscroll-contain rounded-2xl border border-slate-700/80 bg-slate-950 shadow-2xl shadow-black/70 focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
              aria-hidden="true"
            >
              <Lock className="h-4 w-4" />
            </div>
            <SectionHeading
              level={2}
              scale="section"
              id="hub-access-modal-title"
              className="text-white truncate"
            >
              Unlock Protected Hub
            </SectionHeading>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="inline-flex min-h-11 min-w-11 desktop-shell:min-h-9 desktop-shell:min-w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-5 pb-5 space-y-4">
          <p id="hub-access-modal-description" className="text-xs text-slate-300 leading-relaxed">
            This Hub requires an access token to run AI and save tools. Paste the token from your
            Hub host. It stays on this device only.
          </p>

          {rejectedPreviousToken && (
            <div
              role="alert"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200 leading-relaxed"
            >
              That access token was not accepted. Check the token from your Hub host and try again.
            </div>
          )}

          <div>
            <label
              htmlFor="hub-access-token-input"
              className="block text-xs font-semibold text-slate-200 mb-1.5"
            >
              Access token
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                id="hub-access-token-input"
                name="hub-access-token"
                type={showToken ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="Paste your access token"
                className="w-full min-h-11 rounded-lg border border-slate-700 bg-slate-900/70 pl-3.5 pr-12 py-2 text-base sm:text-sm text-white placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                aria-label={showToken ? 'Hide access token' : 'Show access token'}
                aria-pressed={showToken}
                className="absolute inset-y-0 right-0 inline-flex min-w-11 items-center justify-center rounded-lg text-slate-400 hover:text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                {showToken ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="min-h-11 desktop-shell:min-h-9 rounded-lg px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800/70 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!trimmedToken}
              className="min-h-11 desktop-shell:min-h-9 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-sm hover:bg-emerald-400 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Unlock &amp; Retry
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
