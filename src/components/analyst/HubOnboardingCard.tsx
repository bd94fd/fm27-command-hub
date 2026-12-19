import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, Download, Lock, Sparkles, Upload, Zap } from 'lucide-react';
import {
  DECODE_HELP,
  FAST_SYNC_HELP,
  FIRST_TASKS,
  ONBOARDING_INTRO,
  ONBOARDING_STEPS,
  ONBOARDING_TITLE,
  ONBOARDING_UPLOAD_HELPER,
  SAMPLE_CLUB_HELPER,
  SAVE_FILE_FALLBACK,
  SAVE_FILE_LOCATIONS,
  SQUAD_VIEW_EXPORT_STEPS,
  SQUAD_VIEW_EXPORT_TIP,
  STARTER_CSV_TEMPLATE_FILENAME,
  STARTER_CSV_TEMPLATE_HREF,
} from '../../utils/onboardingCopy';
import { FM_IMPORT_ACCEPT } from '../../utils/sectionLabels';
import {
  trackOnboardingViewed,
  type OnboardingSurface,
  type ViewportClass,
} from '../../utils/activationFunnel';
import { VERIFIED_FM27_PATCH_LABEL } from '../../data/fm27PatchVersion';
import { SectionHeading, type SectionHeadingLevel } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { PrimaryButton } from '../ui/PrimaryButton';
import { InlineAiErrorBanner } from '../InlineAiErrorBanner';

export interface HubOnboardingImportError {
  message: string;
  technicalDetail?: string;
  retryLabel?: string;
  onRetry?: () => void;
  retryDisabled?: boolean;
  secondaryAction?: React.ReactNode;
  onDismiss: () => void;
}

export interface HubOnboardingCardProps {
  mobileHubView: 'chat' | 'league' | 'finances' | 'journey' | 'data';
  welcomeFileInputRef: React.RefObject<HTMLInputElement | null>;
  onWelcomeImportClick: () => void;
  onFilesSelected: (e: React.ChangeEvent<HTMLInputElement>) => void;
  decodeTarget: 'local' | 'server';
  onChangeDecodeTarget: (target: 'local' | 'server') => void;
  localDecodeLabel: string;
  isDeviceOnline: boolean;
  serverDecodeAvailable?: boolean | null;
  fastSync: boolean;
  onToggleFastSync: (enabled: boolean) => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  headingLevel?: SectionHeadingLevel;
  importError?: HubOnboardingImportError | null;
  isVisible?: boolean;
  isColdStartHydrated?: boolean;
  onboardingSurface?: OnboardingSurface;
  viewportClass?: ViewportClass;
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
  serverDecodeAvailable = null,
  fastSync,
  onToggleFastSync,
  onTrySampleClub,
  isLoadingSampleClub = false,
  headingLevel = 1,
  importError = null,
  isVisible = true,
  isColdStartHydrated = true,
  onboardingSurface = 'hub_onboarding_card',
  viewportClass = 'desktop',
}) => {
  const needsOfflineWarning = decodeTarget === 'server' && !isDeviceOnline;
  const needsServerUnavailableWarning =
    decodeTarget === 'server' && isDeviceOnline && serverDecodeAvailable === false;
  const needsServerWarning = needsOfflineWarning || needsServerUnavailableWarning;
  const [isOptionsOpen, setIsOptionsOpen] = useState<boolean>(() => needsOfflineWarning);

  useEffect(() => {
    if (!isColdStartHydrated || isLoadingSampleClub || !isVisible || mobileHubView !== 'chat') {
      return;
    }
    trackOnboardingViewed({
      surface: onboardingSurface,
      viewportClass,
      decodeTarget,
    });
  }, [
    decodeTarget,
    isColdStartHydrated,
    isLoadingSampleClub,
    isVisible,
    mobileHubView,
    onboardingSurface,
    viewportClass,
  ]);

  useEffect(() => {
    if (needsOfflineWarning) {
      setIsOptionsOpen(true);
    }
  }, [needsOfflineWarning]);

  const activeDecodeSummary = `${
    decodeTarget === 'local' ? localDecodeLabel : 'Server backup'
  } · ${fastSync ? 'Fast Sync' : 'Standard sync'}`;
  const subHeadingLevel: SectionHeadingLevel = headingLevel === 1 ? 2 : 3;

  if (!isColdStartHydrated) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={isLoadingSampleClub ? 'Loading Sample Club' : 'Loading workspace'}
        className={`${
          mobileHubView === 'chat' ? 'block' : 'hidden'
        } p-4 sm:p-5 bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950/60`}
      >
        <span className="sr-only">
          {isLoadingSampleClub ? 'Loading Sample Club…' : 'Loading workspace…'}
        </span>
        <div className="max-w-2xl mx-auto space-y-3 text-center">
          <div className="mx-auto h-6 w-48 rounded-full bg-slate-800 animate-pulse motion-reduce:animate-none" />
          <div className="mx-auto h-7 w-72 max-w-full rounded-md bg-slate-800 animate-pulse motion-reduce:animate-none" />
          <div className="mx-auto h-4 w-96 max-w-full rounded-md bg-slate-800/70 animate-pulse motion-reduce:animate-none" />
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
            <div className="h-[46px] w-full sm:flex-1 rounded-xl bg-slate-800 animate-pulse motion-reduce:animate-none" />
            <div className="h-[46px] w-full sm:w-44 rounded-xl bg-slate-800/70 animate-pulse motion-reduce:animate-none" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${
        mobileHubView === 'chat' ? 'block' : 'hidden'
      } p-4 sm:p-5 bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950/60`}
    >
      <div className="max-w-2xl mx-auto space-y-3 text-center">
        <StatusBadge tone="positive" icon={<Sparkles className="w-3.5 h-3.5" />}>
          Football Manager 27 · {VERIFIED_FM27_PATCH_LABEL} ready
        </StatusBadge>

        <div className="space-y-1.5">
          <SectionHeading level={headingLevel} scale="page" className="text-white">
            {ONBOARDING_TITLE}
          </SectionHeading>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-xl mx-auto">
            {ONBOARDING_INTRO}
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
            <PrimaryButton
              onClick={onWelcomeImportClick}
              className="w-full sm:w-auto sm:flex-1 min-h-[46px] gap-2 px-5 text-sm shadow-lg shadow-emerald-500/20 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
            >
              <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Import .fm Save or Squad View</span>
            </PrimaryButton>
            {onTrySampleClub && (
              <button
                type="button"
                onClick={onTrySampleClub}
                disabled={isLoadingSampleClub}
                aria-busy={isLoadingSampleClub || undefined}
                className="w-full sm:w-auto inline-flex min-h-[46px] items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-slate-100 bg-slate-900/70 hover:bg-slate-800 border border-slate-700 hover:border-slate-500 rounded-xl cursor-pointer transition disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
              >
                <Sparkles className="w-4 h-4 shrink-0 text-emerald-400" aria-hidden="true" />
                <span>{isLoadingSampleClub ? 'Loading Sample Club…' : 'Try Sample Club'}</span>
              </button>
            )}
          </div>
          <p className="type-meta text-slate-400">
            {onTrySampleClub ? SAMPLE_CLUB_HELPER : ONBOARDING_UPLOAD_HELPER}
          </p>
        </div>
        {importError && <InlineAiErrorBanner {...importError} className="text-left" />}
        <input
          ref={welcomeFileInputRef}
          id="welcome-fm-upload"
          name="welcomeFmSave"
          aria-label="Import .fm save file or squad view export"
          type="file"
          accept={FM_IMPORT_ACCEPT}
          multiple
          onChange={onFilesSelected}
          className="hidden"
        />

        <div className="space-y-2">
          <details className="group text-left rounded-xl border border-slate-700 bg-slate-900/70">
            <summary className="flex min-h-[44px] list-none cursor-pointer items-center justify-between gap-2 px-3.5 text-xs font-semibold text-slate-200 [&::-webkit-details-marker]:hidden">
              <span>Where is my save file?</span>
              <ChevronDown className="w-4 h-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-2 px-3.5 pb-3 type-body text-slate-400">
              <ul className="space-y-1.5">
                {SAVE_FILE_LOCATIONS.map((location) => (
                  <li key={location.platform}>
                    <span className="font-semibold text-slate-300">{location.platform}:</span>{' '}
                    <span className="font-mono break-words">{location.path}</span>
                  </li>
                ))}
              </ul>
              <p>{SAVE_FILE_FALLBACK}</p>
            </div>
          </details>

          <details
            id="squad-view-export-guide"
            className="group text-left rounded-xl border border-slate-700 bg-slate-900/70"
          >
            <summary className="flex min-h-[44px] list-none cursor-pointer items-center justify-between gap-2 px-3.5 text-xs font-semibold text-slate-200 [&::-webkit-details-marker]:hidden">
              <span>How to export a squad view</span>
              <ChevronDown className="w-4 h-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-2.5 px-4 pb-4 type-body text-slate-400">
              <ol className="list-decimal pl-4 space-y-1.5">
                {SQUAD_VIEW_EXPORT_STEPS.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p>{SQUAD_VIEW_EXPORT_TIP}</p>
              <div className="pt-1">
                <a
                  href={STARTER_CSV_TEMPLATE_HREF}
                  download={STARTER_CSV_TEMPLATE_FILENAME}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 hover:border-slate-500 px-3 py-2 text-xs font-semibold text-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <Download className="w-4 h-4 shrink-0 text-emerald-400" aria-hidden="true" />
                  <span>Download Starter CSV Template</span>
                </a>
              </div>
            </div>
          </details>
        </div>

        <div className="space-y-1.5 text-left">
          <SectionHeading level={subHeadingLevel} scale="card" className="text-slate-300">
            What happens next
          </SectionHeading>
          <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {ONBOARDING_STEPS.map((step, index) => (
              <li
                key={step.id}
                className="flex gap-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5"
              >
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 type-meta font-bold text-emerald-300">
                  {index + 1}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-slate-100 leading-snug">
                    {step.title}
                  </span>
                  <span className="mt-0.5 block type-meta leading-snug text-slate-400">
                    {step.body}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <details
          open={isOptionsOpen}
          onToggle={(e) => setIsOptionsOpen(e.currentTarget.open)}
          className="group text-left rounded-xl border border-slate-700 bg-slate-900/70"
        >
          <summary className="flex min-h-[44px] list-none cursor-pointer items-center justify-between gap-2 px-3.5 text-xs font-semibold text-slate-200 [&::-webkit-details-marker]:hidden">
            <span>Import &amp; privacy options</span>
            <span className="flex items-center gap-2 min-w-0 type-meta font-medium text-slate-400">
              <span className="truncate">{activeDecodeSummary}</span>
              <ChevronDown className="w-4 h-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" />
            </span>
          </summary>
          <div className="space-y-2.5 px-3.5 pb-3.5 pt-1">
            <div
              role="group"
              aria-label="Where to decode the save"
              className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-700 bg-slate-950/60 p-1"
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
                {decodeTarget === 'local' && <Check className="w-3.5 h-3.5 shrink-0" />}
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
                {decodeTarget === 'server' && <Check className="w-3.5 h-3.5 shrink-0" />}
                Server backup
              </button>
            </div>
            <p className="type-body leading-relaxed text-slate-400">
              {decodeTarget === 'local' ? DECODE_HELP.local : DECODE_HELP.server}
            </p>
            {needsServerWarning && (
              <div
                role="status"
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 space-y-2 type-body leading-relaxed text-amber-800 dark:text-amber-200"
              >
                <p>
                  {needsOfflineWarning
                    ? "You're offline, so Server backup can't be reached right now. Switch to on-device decoding to import your save immediately."
                    : "Server backup isn't available right now. Switch to on-device decoding so your save can be read directly in your browser."}
                </p>
                <PrimaryButton size="sm" onClick={() => onChangeDecodeTarget('local')}>
                  Switch to {localDecodeLabel}
                </PrimaryButton>
              </div>
            )}

            <label
              htmlFor="fm-fast-sync-welcome-toggle"
              className={`flex min-h-[44px] items-start gap-2.5 rounded-xl border p-3 cursor-pointer transition select-none ${
                fastSync
                  ? 'bg-amber-500/10 border-amber-500/40'
                  : 'bg-slate-950/60 border-slate-800 hover:border-slate-600'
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
                <span className="mt-0.5 block type-body leading-relaxed text-slate-400">
                  {FAST_SYNC_HELP}
                </span>
              </span>
            </label>
          </div>
        </details>

        <div className="space-y-1.5 text-left">
          <div className="flex items-center justify-between gap-2">
            <SectionHeading level={subHeadingLevel} scale="card" className="text-slate-300">
              After it loads, start with
            </SectionHeading>
            <span className="type-meta font-medium text-slate-400">
              Unlocks with your save or sample club
            </span>
          </div>
          <ul className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {FIRST_TASKS.map((task) => (
              <li
                key={task.id}
                className="flex items-start gap-2 rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2 text-left select-none"
              >
                <Lock className="mt-0.5 w-3.5 h-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-300 leading-snug">
                    {task.label}
                  </span>
                  <span className="mt-0.5 block type-meta leading-snug text-slate-400">
                    {task.hint}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};
