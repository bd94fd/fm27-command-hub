export type FeedbackTone = 'success' | 'error' | 'info';

export interface FeedbackAction {
  label: string;
  run: () => void | Promise<void>;
}

export interface FeedbackMessage {
  id: number;
  tone: FeedbackTone;
  text: string;
  durationMs: number | null;
  action?: FeedbackAction;
}

/**
 * Errors get longer than confirmations: they carry a cause and often a fix, and
 * a toast that vanishes before it is read is worse than no toast.
 */
const TONE_DURATION_MS: Record<FeedbackTone, number> = {
  success: 5000,
  info: 6000,
  error: 9000,
};

/** Cooldown window during which repeated storage warnings for the same store are suppressed. */
export const STORAGE_WARNING_COOLDOWN_MS = 10000;

type Listener = (message: FeedbackMessage) => void;

const listeners = new Set<Listener>();
const storageWarningLastEmittedAt = new Map<string, number>();
let nextId = 1;

export interface StorageQuotaWarningInput {
  storeKey: string;
  featureLabel: string;
  quotaExceeded?: boolean;
  cooldownMs?: number;
  now?: number;
}

export function formatStorageWriteWarning(
  featureLabel: string,
  options?: { quotaExceeded?: boolean },
): string {
  const reason =
    options?.quotaExceeded === true
      ? 'browser storage is full'
      : options?.quotaExceeded === false
        ? 'browser storage is unavailable'
        : 'browser storage is full or unavailable';
  return `${featureLabel} could not be saved because ${reason}. Changes will not persist after reload.`;
}

/**
 * Actionable toasts (such as Undo) persist (`null`) until activated, dismissed,
 * or replaced, avoiding a timed control limit (WCAG 2.2 SC 2.2.1).
 */
export function feedbackDuration(tone: FeedbackTone, hasAction: boolean): number | null {
  return hasAction ? null : TONE_DURATION_MS[tone];
}

export function emitFeedback(input: {
  text: string;
  tone?: FeedbackTone;
  action?: FeedbackAction;
}): FeedbackMessage {
  const tone = input.tone ?? (input.action ? 'info' : 'success');
  const message: FeedbackMessage = {
    id: nextId++,
    tone,
    text: input.text,
    durationMs: feedbackDuration(tone, Boolean(input.action)),
    action: input.action,
  };
  for (const listener of [...listeners]) listener(message);
  return message;
}

/**
 * Emits a deduplicated error toast when a companion store write fails.
 * Suppresses repeated warnings for the same `storeKey` during `cooldownMs`.
 */
export function emitStorageQuotaWarning(input: StorageQuotaWarningInput): FeedbackMessage | null {
  const now = input.now ?? Date.now();
  const cooldownMs = input.cooldownMs ?? STORAGE_WARNING_COOLDOWN_MS;
  const lastEmittedAt = storageWarningLastEmittedAt.get(input.storeKey);
  if (lastEmittedAt !== undefined && now - lastEmittedAt < cooldownMs) {
    return null;
  }
  storageWarningLastEmittedAt.set(input.storeKey, now);
  return emitFeedback({
    text: formatStorageWriteWarning(input.featureLabel, {
      quotaExceeded: input.quotaExceeded,
    }),
    tone: 'error',
  });
}

export function subscribeFeedback(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const feedback = {
  success: (text: string) => emitFeedback({ text, tone: 'success' }),
  info: (text: string) => emitFeedback({ text, tone: 'info' }),
  error: (text: string) => emitFeedback({ text, tone: 'error' }),
  undo: (text: string, run: FeedbackAction['run']) => {
    let executed = false;
    return emitFeedback({
      text,
      tone: 'info',
      action: {
        label: 'Undo',
        run: () => {
          if (executed) return;
          executed = true;
          return run();
        },
      },
    });
  },
};

export function __resetFeedbackBusForTests(): void {
  listeners.clear();
  storageWarningLastEmittedAt.clear();
  nextId = 1;
}
