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
  isUndo?: boolean;
}

export interface FeedbackSessionScope {
  isDemoMode: boolean;
  clubKey: string;
  sessionResetNonce: number;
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
type UndoDismissListener = () => void;

interface FeedbackSessionScopeEntry {
  token: symbol;
  fingerprint: string;
}

const listeners = new Set<Listener>();
const undoDismissListeners = new Set<UndoDismissListener>();
const storageWarningLastEmittedAt = new Map<string, number>();
const activeSessionScopeStack: FeedbackSessionScopeEntry[] = [];
let activeSessionFingerprint: string | null = null;
let pendingUndoDismissal = false;
let undoSessionEpoch = 0;
let nextId = 1;

function formatFeedbackSessionFingerprint(scope: FeedbackSessionScope): string {
  return `${scope.isDemoMode ? '1' : '0'}|${scope.clubKey}|${scope.sessionResetNonce}`;
}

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
  isUndo?: boolean;
}): FeedbackMessage {
  const tone = input.tone ?? (input.action ? 'info' : 'success');
  const message: FeedbackMessage = {
    id: nextId++,
    tone,
    text: input.text,
    durationMs: feedbackDuration(tone, Boolean(input.action)),
    action: input.action,
    ...(input.isUndo ? { isUndo: true } : {}),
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

/**
 * Subscribes to undo-only dismissal events broadcast when the active workspace
 * session changes or resets.
 */
export function subscribeUndoDismissal(listener: UndoDismissListener): () => void {
  undoDismissListeners.add(listener);
  return () => {
    undoDismissListeners.delete(listener);
  };
}

/**
 * Advances the monotonic undo session epoch so any previously captured
 * `feedback.undo` callbacks become no-ops and broadcasts an undo-only toast
 * dismissal event.
 */
export function dismissUndoFeedback(): number {
  undoSessionEpoch += 1;
  pendingUndoDismissal = false;
  for (const listener of [...undoDismissListeners]) listener();
  return undoSessionEpoch;
}

/** Returns the current monotonic undo session epoch. */
export function getUndoSessionEpoch(): number {
  return undoSessionEpoch;
}

/**
 * Synchronizes the active workspace session fingerprint for `token`.
 * Whenever the active top-of-stack fingerprint changes (Demo Mode toggle,
 * club switch, or session reset nonce bump), invalidates prior undo closures
 * immediately and broadcasts an undo-only dismissal event (or defers the
 * listener broadcast until the layout effect when `notifyListeners: false` is
 * passed during render).
 */
export function syncFeedbackSessionScope(
  token: symbol,
  scope: FeedbackSessionScope,
  options?: { notifyListeners?: boolean },
): boolean {
  const notifyListeners = options?.notifyListeners !== false;
  const fingerprint = formatFeedbackSessionFingerprint(scope);
  const existingIndex = activeSessionScopeStack.findIndex((entry) => entry.token === token);
  if (existingIndex >= 0) {
    activeSessionScopeStack[existingIndex] = { token, fingerprint };
  } else {
    activeSessionScopeStack.push({ token, fingerprint });
  }
  const topFingerprint =
    activeSessionScopeStack[activeSessionScopeStack.length - 1]?.fingerprint ?? null;
  if (activeSessionFingerprint !== null && topFingerprint !== activeSessionFingerprint) {
    activeSessionFingerprint = topFingerprint;
    if (notifyListeners) {
      dismissUndoFeedback();
    } else {
      undoSessionEpoch += 1;
      pendingUndoDismissal = true;
    }
    return true;
  }
  activeSessionFingerprint = topFingerprint;
  if (notifyListeners && pendingUndoDismissal) {
    pendingUndoDismissal = false;
    for (const listener of [...undoDismissListeners]) listener();
  }
  return false;
}

/**
 * Removes the session scope registered under `token` on provider unmount.
 */
export function releaseFeedbackSessionScope(token: symbol): void {
  const existingIndex = activeSessionScopeStack.findIndex((entry) => entry.token === token);
  if (existingIndex >= 0) {
    activeSessionScopeStack.splice(existingIndex, 1);
  }
  if (activeSessionScopeStack.length === 0) {
    activeSessionFingerprint = null;
    return;
  }
  const topFingerprint =
    activeSessionScopeStack[activeSessionScopeStack.length - 1]?.fingerprint ?? null;
  if (activeSessionFingerprint !== null && topFingerprint !== activeSessionFingerprint) {
    activeSessionFingerprint = topFingerprint;
    dismissUndoFeedback();
    return;
  }
  activeSessionFingerprint = topFingerprint;
}

export const feedback = {
  success: (text: string) => emitFeedback({ text, tone: 'success' }),
  info: (text: string) => emitFeedback({ text, tone: 'info' }),
  error: (text: string) => emitFeedback({ text, tone: 'error' }),
  undo: (text: string, run: FeedbackAction['run']) => {
    let executed = false;
    const capturedEpoch = undoSessionEpoch;
    return emitFeedback({
      text,
      tone: 'info',
      isUndo: true,
      action: {
        label: 'Undo',
        run: () => {
          if (executed || capturedEpoch !== undoSessionEpoch) return;
          executed = true;
          return run();
        },
      },
    });
  },
};

export function __resetFeedbackBusForTests(): void {
  listeners.clear();
  undoDismissListeners.clear();
  storageWarningLastEmittedAt.clear();
  activeSessionScopeStack.length = 0;
  activeSessionFingerprint = null;
  pendingUndoDismissal = false;
  undoSessionEpoch = 0;
  nextId = 1;
}
