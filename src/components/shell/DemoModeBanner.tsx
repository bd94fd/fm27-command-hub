/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

interface DemoModeBannerProps {
  variant: 'desktop' | 'mobile';
  onImportOwnSave?: () => void;
  onExitDemoMode?: () => void;
}

export function DemoModeBanner({ variant, onImportOwnSave, onExitDemoMode }: DemoModeBannerProps) {
  const isMobile = variant === 'mobile';
  const btnMinH = isMobile ? 'min-h-[44px]' : 'min-h-[36px] font-mono';
  const containerClass = isMobile
    ? 'desktop-shell:hidden flex flex-wrap items-center justify-between gap-2 border-t border-emerald-500/35 bg-emerald-500/10 dark:bg-slate-900/95 pl-[calc(0.5rem+env(safe-area-inset-left,0px))] pr-[calc(0.5rem+env(safe-area-inset-right,0px))] py-2 text-xs'
    : 'min-h-[44px] px-4 py-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 dark:bg-slate-900/95 flex flex-wrap items-center justify-between gap-3 text-xs';

  return (
    <div
      role="region"
      aria-label="Demo mode"
      data-demo-mode-banner={variant}
      className={containerClass}
    >
      <div className={`flex items-center ${isMobile ? 'gap-1.5' : 'gap-2'} min-w-0`}>
        <span
          aria-hidden="true"
          className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-emerald-400 inline-block shrink-0"
        />
        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
          Demo Mode · Sample Club
        </span>
      </div>
      <div
        className={`flex flex-wrap items-center ${isMobile ? 'gap-1.5' : 'gap-2'} min-w-0 max-w-full`}
      >
        {onImportOwnSave && (
          <button
            type="button"
            onClick={onImportOwnSave}
            className={`inline-flex ${btnMinH} max-w-full items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 px-3 py-2 text-center text-xs font-semibold text-slate-900 dark:text-slate-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500`}
          >
            Import Your Save
          </button>
        )}
        {onExitDemoMode && (
          <button
            type="button"
            onClick={onExitDemoMode}
            className={`inline-flex ${btnMinH} max-w-full items-center justify-center rounded-lg px-3 py-2 text-center text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500`}
          >
            Exit Demo
          </button>
        )}
      </div>
    </div>
  );
}

export default DemoModeBanner;
