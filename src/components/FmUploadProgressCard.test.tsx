/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import type { FmSaveProgressStage } from '../services/fmSaveReader';
import { FmUploadProgressCard } from './FmUploadProgressCard';

function makeStage(overrides: Partial<FmSaveProgressStage> = {}): FmSaveProgressStage {
  return {
    stage: 'parse',
    label: 'Uploading save to server',
    progressPct: 50,
    bytesUploaded: 50 * 1024 * 1024,
    totalBytes: 100 * 1024 * 1024,
    speedBytesPerSec: 4 * 1024 * 1024,
    etaSec: 12,
    transport: 'server_upload',
    canPause: true,
    canFallbackToLocal: true,
    paused: false,
    ...overrides,
  };
}

describe('R591 FmUploadProgressCard behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders active upload metrics, wake-lock badge, clubCoreReady banner, stall tip, and Pause/Cancel callbacks', () => {
    let pauseCalls = 0;
    let cancelCalls = 0;

    const { container } = render(
      <FmUploadProgressCard
        stage={makeStage({ stallTipVisible: true })}
        elapsedSec={18}
        clubCoreReady={true}
        wakeLockActive={true}
        isMobileDevice={true}
        onPause={() => {
          pauseCalls += 1;
        }}
        onResume={() => {}}
        onCancel={() => {
          cancelCalls += 1;
        }}
      />,
    );

    const cardRoot = container.firstElementChild as HTMLElement;
    assert.match(cardRoot.className, /border-emerald-500/);
    const statusRegion = screen.getByRole('status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.ok(screen.getByText('Screen awake'));
    assert.ok(screen.getByText(/Squad, Staff & Tactics ready/i));
    assert.ok(screen.getByText('18s'));
    assert.ok(screen.getByText(/50\.0 \/ 100\.0 MB \(50%\)/));
    assert.ok(screen.getByText(/Google Drive tip:/i));

    const progressbar = screen.getByRole('progressbar');
    assert.equal(progressbar.getAttribute('aria-valuenow'), '50');

    fireEvent.click(screen.getByRole('button', { name: /^Pause$/i }));
    assert.equal(pauseCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    assert.equal(cancelCalls, 1);
  });

  test('renders manual pause and offline pause states, hides wake-lock badge, and fires onResume', () => {
    let resumeCalls = 0;
    const { rerender } = render(
      <FmUploadProgressCard
        stage={makeStage({ paused: true, pauseReason: 'manual' })}
        elapsedSec={25}
        clubCoreReady={false}
        wakeLockActive={true}
        onPause={() => {}}
        onResume={() => {
          resumeCalls += 1;
        }}
        onCancel={() => {}}
      />,
    );

    assert.ok(screen.getByText('Upload Paused'));
    assert.ok(screen.getByText(/Paused · server holds progress for 15 min/i));
    assert.equal(screen.queryByText('Screen awake'), null);

    fireEvent.click(screen.getByRole('button', { name: /Resume Upload/i }));
    assert.equal(resumeCalls, 1);

    rerender(
      <FmUploadProgressCard
        stage={makeStage({ paused: true, pauseReason: 'offline' })}
        elapsedSec={30}
        clubCoreReady={false}
        wakeLockActive={true}
        onResume={() => {}}
        onCancel={() => {}}
      />,
    );

    assert.ok(screen.getByText('Upload Paused — Waiting for Signal'));
    assert.ok(screen.getByText(/auto-resumes on signal/i));
  });

  test('renders mobile vs desktop local decode fallback labels, indeterminate progress, and technical details accordion', () => {
    let fallbackCalls = 0;
    const { rerender, container } = render(
      <FmUploadProgressCard
        stage={makeStage({
          progressPct: undefined,
          bytesUploaded: undefined,
          totalBytes: undefined,
          speedBytesPerSec: undefined,
          etaSec: undefined,
          technicalDetail: 'pyodide_worker_stage=players mem=142MB',
        })}
        elapsedSec={4}
        clubCoreReady={false}
        wakeLockActive={false}
        isMobileDevice={true}
        onDecodeOnPhone={() => {
          fallbackCalls += 1;
        }}
        onCancel={() => {}}
      />,
    );

    // Indeterminate progressbar (no aria-valuenow) + pulse bar
    const progressbar = screen.getByRole('progressbar');
    assert.equal(progressbar.getAttribute('aria-valuenow'), null);
    assert.ok(container.querySelector('.animate-pulse'));

    // Mobile fallback label
    const mobileFallbackBtn = screen.getByRole('button', { name: /Decode on phone instead/i });
    fireEvent.click(mobileFallbackBtn);
    assert.equal(fallbackCalls, 1);

    // Technical details toggle
    const detailsToggle = screen.getByRole('button', { name: /Technical details/i });
    assert.equal(detailsToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText(/pyodide_worker_stage=players/i), null);

    fireEvent.click(detailsToggle);
    assert.equal(detailsToggle.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText(/pyodide_worker_stage=players/i));

    fireEvent.click(detailsToggle);
    assert.equal(detailsToggle.getAttribute('aria-expanded'), 'false');

    // Desktop fallback label + Measuring speed fallback when speed/eta absent with known pct
    rerender(
      <FmUploadProgressCard
        stage={makeStage({
          progressPct: 12,
          bytesUploaded: undefined,
          totalBytes: undefined,
          speedBytesPerSec: undefined,
          etaSec: undefined,
          transport: 'server_upload',
        })}
        elapsedSec={7}
        clubCoreReady={false}
        wakeLockActive={false}
        isMobileDevice={false}
        onDecodeOnPhone={() => {
          fallbackCalls += 1;
        }}
        onCancel={() => {}}
      />,
    );

    assert.ok(screen.getByText('12%'));
    assert.ok(screen.getByText('Measuring speed…'));
    fireEvent.click(screen.getByRole('button', { name: /Decode on this device/i }));
    assert.equal(fallbackCalls, 2);
  });

  test('R694: renders desktop slow-read tip when isMobileDevice is false and Android Google Drive tip when true', () => {
    const { rerender } = render(
      <FmUploadProgressCard
        stage={makeStage({ stallTipVisible: true })}
        elapsedSec={10}
        clubCoreReady={false}
        wakeLockActive={false}
        isMobileDevice={false}
        onCancel={() => {}}
      />,
    );

    assert.ok(screen.getByText(/Slow file read tip:/i));
    assert.ok(screen.getByText(/local folder on this device/i));
    assert.equal(screen.queryByText(/Google Drive tip:/i), null);
    assert.equal(screen.queryByText(/phone/i), null);
    assert.equal(screen.queryByText(/`\.fm`/), null);

    rerender(
      <FmUploadProgressCard
        stage={makeStage({ stallTipVisible: true })}
        elapsedSec={10}
        clubCoreReady={false}
        wakeLockActive={false}
        isMobileDevice={true}
        onCancel={() => {}}
      />,
    );

    assert.ok(screen.getByText(/Google Drive tip:/i));
    assert.ok(screen.getByText(/Google Drive on Android/i));
    assert.equal(screen.queryByText(/Slow file read tip:/i), null);
    assert.equal(screen.queryByText(/`\.fm`/), null);
  });

  test('R843: Pause and Cancel buttons include min-h-[44px], desktop-shell:min-h-[36px], and rounded-lg', () => {
    render(
      <FmUploadProgressCard
        stage={makeStage({ paused: false, canPause: true })}
        elapsedSec={6}
        clubCoreReady={false}
        wakeLockActive={false}
        onPause={() => {}}
        onResume={() => {}}
        onCancel={() => {}}
      />,
    );

    const pauseBtn = screen.getByRole('button', { name: /^Pause$/i });
    const cancelBtn = screen.getByRole('button', { name: /^Cancel$/i });

    for (const btn of [pauseBtn, cancelBtn]) {
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'));
      assert.ok(tokens.includes('desktop-shell:min-h-[36px]'));
      assert.ok(tokens.includes('rounded-lg'));
    }
  });

  test('emits deduplicated stall_tip_shown and upload_friction_event for Pause, Resume Upload, and local-decode fallback', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests, setUsageSignalsEnabled } =
      await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);

    let pauseCalls = 0;
    let resumeCalls = 0;
    let fallbackCalls = 0;

    try {
      await initTelemetry(
        { posthogKey: 'phc_upload_friction_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const { rerender } = render(
        <FmUploadProgressCard
          stage={makeStage({ stallTipVisible: false, progressPct: 20, transport: 'server_upload' })}
          elapsedSec={5}
          clubCoreReady={false}
          wakeLockActive={false}
          isMobileDevice={true}
          onPause={() => {
            pauseCalls += 1;
          }}
          onResume={() => {
            resumeCalls += 1;
          }}
          onDecodeOnPhone={() => {
            fallbackCalls += 1;
          }}
          onCancel={() => {}}
        />,
      );

      assert.equal(captured.length, 0);

      // Transition stallTipVisible false -> true emits once
      rerender(
        <FmUploadProgressCard
          stage={makeStage({ stallTipVisible: true, progressPct: 30, transport: 'server_upload' })}
          elapsedSec={10}
          clubCoreReady={false}
          wakeLockActive={false}
          isMobileDevice={true}
          onPause={() => {
            pauseCalls += 1;
          }}
          onResume={() => {
            resumeCalls += 1;
          }}
          onDecodeOnPhone={() => {
            fallbackCalls += 1;
          }}
          onCancel={() => {}}
        />,
      );

      // Subsequent progress ticks while stallTipVisible remains true must NOT re-emit
      rerender(
        <FmUploadProgressCard
          stage={makeStage({ stallTipVisible: true, progressPct: 45, transport: 'server_upload' })}
          elapsedSec={12}
          clubCoreReady={false}
          wakeLockActive={false}
          isMobileDevice={true}
          onPause={() => {
            pauseCalls += 1;
          }}
          onResume={() => {
            resumeCalls += 1;
          }}
          onDecodeOnPhone={() => {
            fallbackCalls += 1;
          }}
          onCancel={() => {}}
        />,
      );

      // Click Pause
      fireEvent.click(screen.getByRole('button', { name: /^Pause$/i }));
      assert.equal(pauseCalls, 1);

      // Switch to paused state and click Resume Upload
      rerender(
        <FmUploadProgressCard
          stage={makeStage({
            stallTipVisible: true,
            paused: true,
            pauseReason: 'offline',
            progressPct: 60,
            transport: 'server_upload',
          })}
          elapsedSec={15}
          clubCoreReady={false}
          wakeLockActive={false}
          isMobileDevice={true}
          onPause={() => {
            pauseCalls += 1;
          }}
          onResume={() => {
            resumeCalls += 1;
          }}
          onDecodeOnPhone={() => {
            fallbackCalls += 1;
          }}
          onCancel={() => {}}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /Resume Upload/i }));
      assert.equal(resumeCalls, 1);

      // Click local-decode fallback
      fireEvent.click(screen.getByRole('button', { name: /Decode on phone instead/i }));
      assert.equal(fallbackCalls, 1);

      assert.deepEqual(
        captured.map((c) => ({
          event: c.event,
          action: c.properties?.action,
          device_class: c.properties?.device_class,
          transport: c.properties?.transport,
          pause_reason: c.properties?.pause_reason,
          progress_bucket: c.properties?.progress_bucket,
        })),
        [
          {
            event: 'upload_friction_event',
            action: 'stall_tip_shown',
            device_class: 'mobile',
            transport: 'server_upload',
            pause_reason: undefined,
            progress_bucket: '25_49',
          },
          {
            event: 'upload_friction_event',
            action: 'paused',
            device_class: 'mobile',
            transport: 'server_upload',
            pause_reason: 'manual',
            progress_bucket: '25_49',
          },
          {
            event: 'upload_friction_event',
            action: 'resumed',
            device_class: 'mobile',
            transport: 'server_upload',
            pause_reason: 'offline',
            progress_bucket: '50_74',
          },
          {
            event: 'upload_friction_event',
            action: 'local_fallback_clicked',
            device_class: 'mobile',
            transport: 'server_upload',
            pause_reason: 'offline',
            progress_bucket: '50_74',
          },
        ],
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('WCAG 2.2 SC 4.1.2 & 4.1.3: separates text-only role="status" from timer/progressbar/buttons and links Technical Details via aria-controls', () => {
    render(
      <FmUploadProgressCard
        stage={makeStage({
          stallTipVisible: true,
          technicalDetail: 'pyodide_worker_stage=players mem=142MB',
        })}
        elapsedSec={12}
        clubCoreReady={true}
        wakeLockActive={true}
        isMobileDevice={false}
        onPause={() => {}}
        onResume={() => {}}
        onDecodeOnPhone={() => {}}
        onCancel={() => {}}
      />,
    );

    const statusRegion = screen.getByRole('status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');

    // Stage title, readiness line, and subtitle stay inside role="status"
    assert.equal(statusRegion.contains(screen.getByText(/Squad, Staff & Tactics ready/i)), true);
    assert.equal(statusRegion.contains(screen.getByText('Screen awake')), true);

    // 1Hz elapsed timer, progressbar, stall tip, and all interactive controls sit outside role="status"
    assert.equal(statusRegion.contains(screen.getByText('12s')), false);
    assert.equal(statusRegion.contains(screen.getByRole('progressbar')), false);
    assert.equal(statusRegion.contains(screen.getByText(/Slow file read tip:/i)), false);
    for (const btn of screen.getAllByRole('button')) {
      assert.equal(statusRegion.contains(btn), false);
    }

    // Technical Details button uses DisclosureButton: omits dangling aria-controls while collapsed, links programmatically when expanded
    const detailsToggle = screen.getByRole('button', { name: /Technical details/i });
    assert.equal(detailsToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(detailsToggle.getAttribute('aria-controls'), null);

    fireEvent.click(detailsToggle);
    assert.equal(detailsToggle.getAttribute('aria-expanded'), 'true');
    const controlsId = detailsToggle.getAttribute('aria-controls');
    assert.ok(
      controlsId && controlsId.length > 0,
      'Expected non-empty aria-controls when expanded',
    );
    const panel = screen.getByText(/pyodide_worker_stage=players/i);
    assert.equal(panel.id, controlsId);
    assert.equal(statusRegion.contains(panel), false);
  });
});
