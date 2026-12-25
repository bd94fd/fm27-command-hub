import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import {
  subscribeFeedback,
  subscribeUndoDismissal,
  type FeedbackMessage,
} from '../utils/feedbackBus';

interface FeedbackToastProps {
  message: FeedbackMessage | null;
  onDismiss: (id: number) => void;
}

const TONE_STYLES = {
  success: {
    frame: 'border-emerald-500/40 bg-slate-900/95 text-emerald-200',
    icon: 'text-emerald-400',
    Icon: CheckCircle2,
  },
  error: {
    frame: 'border-rose-500/50 bg-slate-900/95 text-rose-200',
    icon: 'text-rose-400',
    Icon: AlertTriangle,
  },
  info: {
    frame: 'border-sky-500/40 bg-slate-900/95 text-sky-200',
    icon: 'text-sky-400',
    Icon: Info,
  },
} as const;

export const FeedbackToast: React.FC<FeedbackToastProps> = ({ message, onDismiss }) => {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(0);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const idRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(
    (ms: number) => {
      clearTimer();
      remainingRef.current = ms;
      startedAtRef.current = Date.now();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (idRef.current !== null) onDismiss(idRef.current);
      }, ms);
    },
    [clearTimer, onDismiss],
  );

  useEffect(() => {
    if (!message) {
      clearTimer();
      remainingRef.current = 0;
      idRef.current = null;
      return;
    }
    idRef.current = message.id;
    setPaused(false);
    if (message.durationMs === null) {
      clearTimer();
      remainingRef.current = 0;
      return;
    }
    startTimer(message.durationMs);
    return clearTimer;
  }, [message, startTimer, clearTimer]);

  useEffect(() => {
    if (!message) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      clearTimer();
      onDismiss(message.id);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [message, clearTimer, onDismiss]);

  const pause = (event?: React.PointerEvent<HTMLDivElement> | React.FocusEvent<HTMLDivElement>) => {
    if (event && 'pointerType' in event && event.pointerType === 'touch') return;
    if (!message || message.durationMs === null) return;
    if (timerRef.current === null) return;
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(1000, remainingRef.current - elapsed);
    clearTimer();
    setPaused(true);
  };

  const resume = (
    event?: React.PointerEvent<HTMLDivElement> | React.FocusEvent<HTMLDivElement>,
  ) => {
    if (event && 'pointerType' in event && event.pointerType === 'touch') return;
    if (!message || message.durationMs === null) return;
    setPaused(false);
    startTimer(remainingRef.current || message.durationMs);
  };

  const runAction = async () => {
    if (!message?.action) return;
    const id = message.id;
    clearTimer();
    // Dismiss first: the action may unmount the surface that raised the toast,
    // and a toast frozen over stale content reads as a bug.
    onDismiss(id);
    try {
      await message.action.run();
    } catch (err) {
      console.warn('Feedback action failed:', err);
    }
  };

  const isError = message?.tone === 'error';
  const toneStyle = message ? TONE_STYLES[message.tone] : null;
  const Icon = toneStyle?.Icon;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-auto bottom-[calc(max(var(--bottom-dock-offset,0px),env(safe-area-inset-bottom,0px))+0.75rem)] z-[70] flex justify-center px-3 transition-[bottom] duration-200 desktop-shell:top-auto desktop-shell:bottom-[calc(var(--bottom-dock-offset,0px)+3.75rem)] desktop-shell:justify-end desktop-shell:px-6 short-viewport:top-auto short-viewport:bottom-[calc(max(var(--bottom-dock-offset,0px),env(safe-area-inset-bottom,0px))+0.75rem)] short-viewport:justify-end short-viewport:px-4">
      <div
        role={isError ? 'alert' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
        aria-atomic="true"
        onPointerEnter={pause}
        onPointerLeave={resume}
        onFocus={pause}
        onBlur={resume}
        className={
          message && toneStyle
            ? `pointer-events-auto flex w-full max-w-md items-center gap-2 rounded-xl border px-3 py-2.5 short-viewport:py-1.5 text-xs font-semibold shadow-2xl backdrop-blur motion-safe:animate-feedback-in desktop-shell:max-w-lg ${toneStyle.frame}`
            : 'sr-only'
        }
      >
        {message && toneStyle && Icon ? (
          <>
            <Icon className={`h-4 w-4 shrink-0 ${toneStyle.icon}`} aria-hidden="true" />
            <span className="min-w-0 flex-1 leading-snug">{message.text}</span>
            {message.action && (
              <button
                type="button"
                onClick={() => void runAction()}
                className="min-h-[44px] shrink-0 rounded-md border border-current/40 px-3 type-label font-bold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 desktop-shell:min-h-[36px]"
              >
                {message.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(message.id)}
              aria-label="Dismiss message"
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md text-current/70 hover:bg-white/10 hover:text-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 desktop-shell:min-h-[36px] desktop-shell:min-w-[36px]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {paused && <span className="sr-only">Message timer paused</span>}
          </>
        ) : null}
      </div>
    </div>
  );
};

/**
 * Isolated toast host that subscribes directly to the feedback bus so toast
 * notifications never trigger re-renders in CommandHubApp or active workspaces.
 */
export const FeedbackToastHost: React.FC = React.memo(function FeedbackToastHost() {
  const [feedbackMessage, setFeedbackMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => subscribeFeedback(setFeedbackMessage), []);
  useEffect(
    () =>
      subscribeUndoDismissal(() => {
        setFeedbackMessage((prev) => (prev?.isUndo ? null : prev));
      }),
    [],
  );

  const handleDismiss = useCallback((id: number) => {
    setFeedbackMessage((prev) => (prev && prev.id === id ? null : prev));
  }, []);

  return <FeedbackToast message={feedbackMessage} onDismiss={handleDismiss} />;
});
