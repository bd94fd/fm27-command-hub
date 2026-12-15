import assert from 'node:assert/strict';
import test from 'node:test';
import { executeClearAllData } from './useClearAllData.ts';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus.ts';

test('executeClearAllData wipes all stores, notifies success, and resumes autosave', async () => {
  const events: string[] = [];
  const toasts: string[] = [];

  const ok = await executeClearAllData(
    {
      pauseAutosave: () => events.push('pause'),
      cancelPendingRestore: () => events.push('cancelRestore'),
      resumeAutosave: () => events.push('resume'),
      onCleared: () => events.push('cleared'),
      onResetNonce: () => events.push('resetNonce'),
      showToast: (msg) => toasts.push(msg),
    },
    {
      clearPersisted: async () => {
        events.push('clearPersisted');
      },
      loadClearModules: async () => [
        { clearProgressionArchive: () => events.push('clearProgression') },
        {
          clearAllSaveCache: async () => {
            events.push('clearSaveCache');
          },
        },
        { clearAllChatHistory: () => events.push('clearChat') },
      ],
      scheduleResume: (fn) => fn(),
    }
  );

  assert.equal(ok, true);
  assert.deepEqual(events, [
    'pause',
    'cancelRestore',
    'clearPersisted',
    'clearProgression',
    'clearChat',
    'clearSaveCache',
    'clearPersisted',
    'cleared',
    'resetNonce',
    'resume',
  ]);
  assert.deepEqual(toasts, ['All saved data and cached snapshots cleared.']);
});

test('executeClearAllData always resumes autosave and emits an error toast when clearing fails', async () => {
  __resetFeedbackBusForTests();
  const feedbackEvents: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => feedbackEvents.push(m));
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    let paused = false;
    let resumed = false;
    let cleared = false;
    let toastShown = false;

    const ok = await executeClearAllData(
      {
        pauseAutosave: () => {
          paused = true;
        },
        cancelPendingRestore: () => {},
        resumeAutosave: () => {
          resumed = true;
        },
        onCleared: () => {
          cleared = true;
        },
        onResetNonce: () => {},
        showToast: () => {
          toastShown = true;
        },
      },
      {
        clearPersisted: async () => {
          throw new Error('IndexedDB transaction aborted');
        },
        scheduleResume: (fn) => fn(),
      }
    );

    assert.equal(ok, false);
    assert.equal(paused, true);
    assert.equal(resumed, true, 'resumeAutosave must always run in finally');
    assert.equal(cleared, false);
    assert.equal(toastShown, false);
    assert.equal(feedbackEvents.length, 1);
    assert.equal(feedbackEvents[0]?.tone, 'error');
    assert.match(feedbackEvents[0]?.text ?? '', /Could not clear all saved data/i);
  } finally {
    console.warn = originalWarn;
    off();
  }
});

test('executeClearAllData resumes autosave when dynamic module or saveCache wipe rejects', async () => {
  const errors: string[] = [];
  let resumed = false;
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    const ok = await executeClearAllData(
      {
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {
          resumed = true;
        },
        onCleared: () => {},
        onResetNonce: () => {},
        showToast: () => {},
      },
      {
        clearPersisted: async () => {},
        loadClearModules: async () => [
          { clearProgressionArchive: () => {} },
          {
            clearAllSaveCache: async () => {
              throw new Error('Cache wipe failed');
            },
          },
          { clearAllChatHistory: () => {} },
        ],
        notifyError: (msg) => errors.push(msg),
        scheduleResume: (fn) => fn(),
      }
    );

    assert.equal(ok, false);
    assert.equal(resumed, true);
    assert.equal(errors.length, 1);
    assert.match(errors[0] ?? '', /Could not clear all saved data/i);
  } finally {
    console.warn = originalWarn;
  }
});
