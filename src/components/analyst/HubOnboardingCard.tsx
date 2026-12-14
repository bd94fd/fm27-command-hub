import React from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Sparkles,
  Upload,
  Zap,
} from 'lucide-react';
import {
  DECODE_HELP,
  FAST_SYNC_HELP,
  FIRST_TASKS,
  ONBOARDING_INTRO,
  ONBOARDING_STEPS,
  ONBOARDING_TITLE,
  SAVE_FILE_FALLBACK,
  SAVE_FILE_LOCATIONS,
} from '../../utils/onboardingCopy';

interface HubOnboardingCardProps {
  mobileHubView: 'chat' | 'finances' | 'journey' | 'data';
  welcomeFileInputRef: React.RefObject<HTMLInputElement | null>;
  onWelcomeImportClick: () => void;
  onFilesSelected: (e: React.ChangeEvent<HTMLInputElement>) => void;
  decodeTarget: 'local' | 'server';
  onChangeDecodeTarget: (target: 'local' | 'server') => void;
  localDecodeLabel: string;
  isDeviceOnline: boolean;
  fastSync: boolean;
  onToggleFastSync: (enabled: boolean) => void;
  onNavigate?: (tab: 'sync' | 'squad' | 'tactics' | 'recruitment' | 'matches' | 'staff') => void;
}

export const HubOnboardingCard: React.FC<HubOnboardingCardProps> = ({
  mobileHubView,
  welcomeFileInputRef,
  onWelcomeImportClick,
  onFilesSelected,
  decodeTarget,
  onChangeDecodeTarget,
  localDecodeLabel,
  isDeviceOnline,
  fastSync,
  onToggleFastSync,
  onNavigate,
}) => (
  <div
    className={`${
      mobileHubView === 'chat' ? 'block' : 'hidden md:block'
    } p-5 sm:p-8 bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950/60`}
  >
    <div className="max-w-xl mx-auto space-y-4 text-center">
      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-micro font-semibold text-emerald-300">
        <Sparkles className="w-3.5 h-3.5" />
        Football Manager 27 · Patch 27.1.0 ready
      </div>

      <div className="space-y-2">
        <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
          {ONBOARDING_TITLE}
        </h2>
        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
          {ONBOARDING_INTRO}
        </p>
      </div>

      <button
        type="button"
        onClick={onWelcomeImportClick}
        className="w-full inline-flex min-h-[48px] items-center justify-center gap-2 px-6 py-3 text-sm font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl shadow-lg shadow-emerald-500/20 cursor-pointer transition"
      >
        <Upload className="w-4 h-4" />
        <span>Import .fm Save File</span>
      </button>
      <input
        ref={welcomeFileInputRef}
        id="welcome-fm-upload"
        name="welcomeFmSave"
        aria-label="Import .fm save file"
        type="file"
        accept=".fm,image/*,.csv,.html,.htm,.rtf,.txt"
        multiple
        onChange={onFilesSelected}
        className="hidden"
      />

      <details className="group text-left rounded-xl border border-slate-700 bg-slate-900/70">
        <summary className="flex min-h-[44px] list-none cursor-pointer items-center justify-between gap-2 px-3.5 text-xs font-semibold text-slate-200 [&::-webkit-details-marker]:hidden">
          <span>Where is my save file?</span>
          <ChevronDown className="w-4 h-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-2 px-3.5 pb-3 text-micro leading-relaxed text-slate-400">
          <ul className="space-y-1.5">
            {SAVE_FILE_LOCATIONS.map((location) => (
              <li key={location.platform}>
                <span className="font-semibold text-slate-300">
                  {location.platform}:
                </span>{' '}
                <span className="font-mono break-words">{location.path}</span>
              </li>
            ))}
          </ul>
          <p>{SAVE_FILE_FALLBACK}</p>
        </div>
      </details>

      <div className="space-y-2 text-left">
        <h3 className="text-xs font-bold text-slate-300">What happens next</h3>
        <ol className="space-y-2">
          {ONBOARDING_STEPS.map((step, index) => (
            <li
              key={step.id}
              className="flex gap-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-3"
            >
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-micro font-bold text-emerald-300">
                {index + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-bold text-slate-100">
                  {step.title}
                </span>
                <span className="mt-0.5 block text-micro leading-relaxed text-slate-400">
                  {step.body}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </div>

      <div className="space-y-2 text-left">
        <div
          role="group"
          aria-label="Where to decode the save"
          className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-700 bg-slate-900/70 p-1"
        >
          <button
            type="button"
            aria-pressed={decodeTarget === 'local'}
            onClick={() => onChangeDecodeTarget('local')}
            className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2 text-xs font-bold rounded-lg transition cursor-pointer ${
              decodeTarget === 'local'
                ? 'bg-emerald-400 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {decodeTarget === 'local' && (
              <Check className="w-3.5 h-3.5 shrink-0" />
            )}
            {localDecodeLabel}
          </button>
          <button
            type="button"
            aria-pressed={decodeTarget === 'server'}
            onClick={() => onChangeDecodeTarget('server')}
            className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
              decodeTarget === 'server'
                ? 'bg-emerald-400 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {decodeTarget === 'server' && (
              <Check className="w-3.5 h-3.5 shrink-0" />
            )}
            Server backup
          </button>
        </div>
        <p className="text-micro leading-relaxed text-slate-400">
          {decodeTarget === 'local' ? DECODE_HELP.local : DECODE_HELP.server}
        </p>
        {decodeTarget === 'server' && !isDeviceOnline && (
          <p
            role="status"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-micro leading-relaxed text-amber-800 dark:text-amber-200"
          >
            You&apos;re offline, so the server backup can&apos;t be reached. Imports will not upload until the
            signal returns — switch to on-device decoding to import now.
          </p>
        )}

        <label
          htmlFor="fm-fast-sync-welcome-toggle"
          className={`flex min-h-[44px] items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition select-none ${
            fastSync
              ? 'bg-amber-500/10 border-amber-500/40'
              : 'bg-slate-900/70 border-slate-800 hover:border-slate-600'
          }`}
        >
          <input
            id="fm-fast-sync-welcome-toggle"
            type="checkbox"
            checked={fastSync}
            onChange={(e) => onToggleFastSync(e.target.checked)}
            className="mt-0.5 accent-amber-500 w-4 h-4 cursor-pointer"
          />
          <span className="min-w-0">
            <span className="flex items-center gap-1 text-xs font-bold text-slate-100">
              <Zap className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              Fast Sync
            </span>
            <span className="mt-0.5 block text-micro leading-relaxed text-slate-400">
              {FAST_SYNC_HELP}
            </span>
          </span>
        </label>
      </div>

      <div className="space-y-2 text-left">
        <h3 className="text-xs font-bold text-slate-300">
          After it loads, start with
        </h3>
        <div className="grid grid-cols-1 gap-1.5">
          {FIRST_TASKS.map((task) => (
            <button
              key={task.id}
              type="button"
              onClick={() => onNavigate?.(task.tab)}
              className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-left transition cursor-pointer hover:border-emerald-500/50"
            >
              <span className="min-w-0">
                <span className="block text-xs font-bold text-slate-100">
                  {task.label}
                </span>
                <span className="block text-micro leading-relaxed text-slate-400">
                  {task.hint}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 shrink-0 text-emerald-300" />
            </button>
          ))}
        </div>
      </div>
    </div>
  </div>
);
