import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHook } from '../testUtils/hookTestHarness.ts';
import type { DeepJourneyReport } from '../services/saveCache.ts';
import { useAnalystHandoff } from './useAnalystHandoff.ts';

function makeJourneyReport(summary: string): DeepJourneyReport {
  return {
    generatedAt: '2026-09-01T10:00:00.000Z',
    summary,
  } as unknown as DeepJourneyReport;
}

test('useAnalystHandoff manages pendingPrompt, async Journey report promise handoff, and reset', async (t) => {
  const promiseRef: { current: Promise<DeepJourneyReport | null> | null } = { current: null };

  const { result, unmount, act } = renderHook(() =>
    useAnalystHandoff({ latestJourneyPromiseRef: promiseRef }),
  );
  t.after(unmount);

  assert.equal(result.current.pendingPrompt, null);
  assert.equal(result.current.latestJourneyReport, null);
  assert.equal(await result.current.getLatestJourneyReportAsync(), null);

  // Pending prompt set & clear
  act(() => {
    result.current.setPendingPrompt('Audit our left-back depth');
  });
  assert.equal(result.current.pendingPrompt, 'Audit our left-back depth');

  act(() => {
    result.current.clearPrompt();
  });
  assert.equal(result.current.pendingPrompt, null);

  // Stored Journey report fallback when ref is null
  const storedReport = makeJourneyReport('Stored season report');
  act(() => {
    result.current.setLatestJourneyReport(storedReport);
  });
  assert.equal(result.current.latestJourneyReport, storedReport);
  assert.equal(await result.current.getLatestJourneyReportAsync(), storedReport);

  // In-flight Journey report promise takes precedence over state
  const inflightReport = makeJourneyReport('Fresh in-flight report');
  promiseRef.current = Promise.resolve(inflightReport);
  assert.equal(await result.current.getLatestJourneyReportAsync(), inflightReport);

  // clearJourneyReport resets both the ref and React state
  act(() => {
    result.current.clearJourneyReport();
  });
  assert.equal(promiseRef.current, null);
  assert.equal(result.current.latestJourneyReport, null);
  assert.equal(await result.current.getLatestJourneyReportAsync(), null);

  // R566: hasUnreadJourneyDiff and pendingPromptSource lifecycle
  assert.equal(result.current.hasUnreadJourneyDiff, false);
  assert.equal(result.current.pendingPromptSource, null);

  act(() => {
    result.current.setHasUnreadJourneyDiff(true);
    result.current.setPendingPrompt('Check backroom staff');
    result.current.setPendingPromptSource('staff_audit');
  });
  assert.equal(result.current.hasUnreadJourneyDiff, true);
  assert.equal(result.current.pendingPromptSource, 'staff_audit');

  act(() => {
    result.current.clearPrompt();
  });
  assert.equal(result.current.pendingPrompt, null);
  assert.equal(result.current.pendingPromptSource, null);

  act(() => {
    result.current.clearJourneyReport();
  });
  assert.equal(result.current.hasUnreadJourneyDiff, false);
});
