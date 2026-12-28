/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import type { MatchLogEntry, ShortlistRecord } from '../types/fm27';
import { createSaveHistoryPoint, type ChronicleChapter } from '../services/saveCache';
import { decodeSharePayload } from '../utils/shareSummary';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { ShareReportModal, type ShareReportLoaders } from './ShareReportModal';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeMatch(): MatchLogEntry {
  return {
    id: 'm-r499-1',
    eventNumber: 1,
    date: '14/05/2027',
    opponent: 'Feyenoord',
    venue: 'H',
    competition: 'Eredivisie',
    score: '2-0',
    result: 'W',
    xGFor: 2.1,
    xGAgainst: 0.5,
    possession: 61,
    shotsFor: '15 (7)',
    shotsAgainst: '6 (2)',
    cccFor: 3,
    cccAgainst: 0,
    passCompletion: 86,
    goalTimeline: '',
    potm: 'Brian Brobbey',
    defensiveWatchpoints: '',
    tacticalAudit: '',
  };
}

function makeChapter(title: string): ChronicleChapter {
  return {
    id: 'ch-r499-1',
    clubScope: 'ajax',
    kicker: 'Season 2026/27',
    title,
    pullQuote: 'Title clinched on the final day.',
    body: 'Unbeaten home run sealed the Eredivisie crown.',
    startDate: '01/08/2026',
    endDate: '18/05/2027',
    sortOrder: 0,
    createdAt: '2026-08-01T10:00:00.000Z',
    updatedAt: '2027-05-18T10:00:00.000Z',
  };
}

describe('R499 ShareReportModal per-report loading guards, shortlist fallback removal, and retry', () => {
  let harness: ComponentTestHarness;
  let origCreateObjectURL: typeof URL.createObjectURL;
  let origRevokeObjectURL: typeof URL.revokeObjectURL;
  let downloadedBlobs: string[];

  beforeEach(() => {
    harness = createComponentTestHarness();
    downloadedBlobs = [];
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      if (blob instanceof Blob) {
        void blob.text().then((text) => downloadedBlobs.push(text));
      }
      return 'blob:r499-test';
    };
    URL.revokeObjectURL = () => {};
  });

  afterEach(() => {
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    harness.cleanup();
  });

  test('shortlist disables exports while loading, never emits raw player IDs or empty csvRows, and enables once resolved', async () => {
    const shortlistDeferred = createDeferred<typeof import('../utils/shortlistShareBuilder')>();
    const player = makeComponentPlayer({
      id: 'internal-pid-77',
      name: 'Mika Godts',
      position: 'AML',
    });
    const shortlists: ShortlistRecord[] = [
      {
        id: 'sl-1',
        name: 'Summer Wingers',
        description: 'Top wide targets',
        playerIds: ['internal-pid-77'],
        createdAt: '2026-12-01',
      },
    ];

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[player]}
        staff={[]}
        matches={[makeMatch()]}
        shortlists={shortlists}
        initialKind="shortlist"
        loaders={{
          loadShortlist: () => shortlistDeferred.promise,
        }}
      />,
    );

    assert.ok(screen.getByText(/Loading Shortlist report/i));
    assert.equal(screen.queryByText(/No saved shortlists or recruitment targets yet/i), null);
    assert.equal(screen.queryByText(/internal-pid-77/), null);

    const csvBtn = screen.getByRole('button', {
      name: /Download Shortlist CSV/i,
    }) as HTMLButtonElement;
    const pngBtn = screen.getByRole('button', { name: /Save Shortlist PNG/i }) as HTMLButtonElement;
    const printBtn = screen.getByRole('button', {
      name: /Print \/ PDF Shortlist/i,
    }) as HTMLButtonElement;
    const shareBtn = screen.getByRole('button', {
      name: /Share shortlist link/i,
    }) as HTMLButtonElement;
    assert.equal(csvBtn.disabled, true);
    assert.equal(pngBtn.disabled, true);
    assert.equal(printBtn.disabled, true);
    assert.equal(shareBtn.disabled, true);

    await act(async () => {
      const realMod = await import('../utils/shortlistShareBuilder');
      shortlistDeferred.resolve(realMod);
      await harness.flushMicrotasks(6);
    });

    await waitFor(() => {
      assert.equal(csvBtn.disabled, false);
      assert.equal(pngBtn.disabled, false);
      assert.equal(printBtn.disabled, false);
      assert.equal(shareBtn.disabled, false);
    });

    assert.ok(screen.getByText(/Summer Wingers \(1 target\)/));
    fireEvent.click(csvBtn);
    await waitFor(() => {
      assert.ok(downloadedBlobs.length > 0);
    });
    assert.match(downloadedBlobs[0], /Mika Godts/);
    assert.doesNotMatch(downloadedBlobs[0], /internal-pid-77/);
  });

  test('tactics disables exports while tacticsBuilder is pending, prevents 0-slot links, and builds 11-slot link when ready', async () => {
    const tacticsDeferred = createDeferred<typeof import('../utils/pitchTacticHelpers')>();
    const squad = makeComponentSquad();

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={squad}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="tactics"
        loaders={{
          loadTactics: () => tacticsDeferred.promise,
        }}
      />,
    );

    assert.ok(screen.getByText(/Loading Tactics report/i));
    const shareBtn = screen.getByRole('button', {
      name: /Share tactic pitch link/i,
    }) as HTMLButtonElement;
    const csvBtn = screen.getByRole('button', {
      name: /Download Tactics CSV/i,
    }) as HTMLButtonElement;
    assert.equal(shareBtn.disabled, true);
    assert.equal(csvBtn.disabled, true);
    assert.equal(
      screen.getByTestId('share-link-length-guardrail').textContent?.startsWith('0 /'),
      true,
    );

    await act(async () => {
      const realMod = await import('../utils/pitchTacticHelpers');
      tacticsDeferred.resolve(realMod);
      await harness.flushMicrotasks(6);
    });

    await waitFor(() => {
      assert.equal(shareBtn.disabled, false);
      assert.equal(csvBtn.disabled, false);
    });

    fireEvent.click(shareBtn);
    await waitFor(() => {
      assert.ok(screen.getByLabelText(/Your link/i));
    });
    const urlInput = screen.getByLabelText(/Your link/i) as HTMLInputElement;
    const parsedUrl = new URL(urlInput.value);
    const token = parsedUrl.searchParams.get('share');
    assert.ok(token, 'Expected encoded share token in URL');
    const decoded = decodeSharePayload(token);
    assert.ok(decoded && decoded.v === 2 && decoded.mode === 'tactics');
    assert.equal(decoded.slots.length, 11);
  });

  test('save_chronicle disables HTML and Markdown exports until storage and enrichment resolve, then exports loaded chapters', async () => {
    const storageDeferred = createDeferred<typeof import('../services/chronicleStorage')>();
    const enricherDeferred = createDeferred<typeof import('../utils/saveChronicle')>();
    const toasts: string[] = [];

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[makeComponentPlayer()]}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="save_chronicle"
        onToast={(msg) => toasts.push(msg)}
        loaders={{
          loadChronicleStorage: () => storageDeferred.promise,
          loadChronicleEnricher: () => enricherDeferred.promise,
        }}
      />,
    );

    assert.ok(screen.getByText(/Loading Save Chronicle report/i));
    const htmlBtn = screen.getByRole('button', {
      name: /Export Save Chronicle HTML/i,
    }) as HTMLButtonElement;
    const mdBtn = screen.getByRole('button', {
      name: /Export Save Chronicle Markdown/i,
    }) as HTMLButtonElement;
    const csvBtn = screen.getByRole('button', {
      name: /Download Save Chronicle CSV/i,
    }) as HTMLButtonElement;
    assert.equal(htmlBtn.disabled, true);
    assert.equal(mdBtn.disabled, true);
    assert.equal(csvBtn.disabled, true);

    await act(async () => {
      const realEnricher = await import('../utils/saveChronicle');
      enricherDeferred.resolve(realEnricher);

      storageDeferred.resolve({
        DEMO_CHRONICLE_STORAGE_KEY: 'fm27_demo_chronicle_chapters_v1',
        createChronicleStorageAdapter: () => ({
          listChapters: async () => [makeChapter('Eredivisie Title Triumph')],
          listAllChapters: async () => [makeChapter('Eredivisie Title Triumph')],
          putChapter: async () => true,
          deleteChapter: async () => true,
          saveChaptersOrder: async () => true,
          clearChapters: async () => true,
          listHistoryPoints: async () => [],
        }),
      });
      await harness.flushMicrotasks(8);
    });

    await waitFor(() => {
      assert.equal(htmlBtn.disabled, false);
      assert.equal(mdBtn.disabled, false);
      assert.equal(csvBtn.disabled, false);
    });

    fireEvent.click(htmlBtn);
    fireEvent.click(mdBtn);

    await waitFor(() => {
      assert.ok(toasts.some((t) => /Save Chronicle HTML saved/i.test(t)));
      assert.ok(toasts.some((t) => /Save Chronicle Markdown saved/i.test(t)));
      assert.ok(downloadedBlobs.length >= 2);
    });

    assert.ok(
      downloadedBlobs.some((txt) => txt.includes('Eredivisie Title Triumph')),
      'Expected exported chronicle output to contain loaded chapter title',
    );
  });

  test('failed dynamic import shows inline error banner with Retry, does not block other report kinds, and recovers on Retry', async () => {
    let shortlistAttempts = 0;
    const loaders: Partial<ShareReportLoaders> = {
      loadShortlist: async () => {
        shortlistAttempts += 1;
        if (shortlistAttempts === 1) {
          throw new Error('Chunk load failed');
        }
        return import('../utils/shortlistShareBuilder');
      },
    };

    const player = makeComponentPlayer({ id: 'p-10', name: 'Kenneth Taylor', position: 'MC' });
    const shortlists: ShortlistRecord[] = [
      {
        id: 'sl-mid',
        name: 'Midfield Targets',
        description: '',
        playerIds: ['p-10'],
        createdAt: '2026-12-01',
      },
    ];

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[player]}
        staff={[]}
        matches={[makeMatch()]}
        shortlists={shortlists}
        initialKind="shortlist"
        loaders={loaders}
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('alert'));
      assert.ok(screen.getByText(/Could not load Shortlist report data/i));
    });

    const csvBtn = screen.getByRole('button', {
      name: /Download Shortlist CSV/i,
    }) as HTMLButtonElement;
    assert.equal(csvBtn.disabled, true);
    assert.equal(shortlistAttempts, 1);

    // Switching to an unaffected report kind remains instant and enabled
    fireEvent.click(screen.getByRole('button', { name: 'Squad' }));
    assert.equal(screen.queryByRole('alert'), null);
    const squadCsvBtn = screen.getByRole('button', {
      name: /Download Squad CSV/i,
    }) as HTMLButtonElement;
    assert.equal(squadCsvBtn.disabled, false);

    // Switching back keeps error state until Retry is clicked
    fireEvent.click(screen.getByRole('button', { name: 'Shortlist' }));
    assert.ok(screen.getByRole('alert'));
    assert.equal(shortlistAttempts, 1);

    // Clicking Retry reloads the module and enables exports
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => {
      assert.equal(screen.queryByRole('alert'), null);
      const recoveredCsvBtn = screen.getByRole('button', {
        name: /Download Shortlist CSV/i,
      }) as HTMLButtonElement;
      assert.equal(recoveredCsvBtn.disabled, false);
    });
    assert.equal(shortlistAttempts, 2);
  });

  test('save_chronicle storage rejection shows inline error with Retry and recovers when storage succeeds', async () => {
    let storageCalls = 0;
    const loaders: Partial<ShareReportLoaders> = {
      loadChronicleStorage: async () => ({
        DEMO_CHRONICLE_STORAGE_KEY: 'fm27_demo_chronicle_chapters_v1',
        createChronicleStorageAdapter: () => ({
          listChapters: async () => [makeChapter('Recovered Chapter')],
          listAllChapters: async () => {
            storageCalls += 1;
            if (storageCalls === 1) {
              throw new Error('Storage unavailable');
            }
            return [makeChapter('Recovered Chapter')];
          },
          putChapter: async () => true,
          deleteChapter: async () => true,
          saveChaptersOrder: async () => true,
          clearChapters: async () => true,
          listHistoryPoints: async () => [],
        }),
      }),
    };

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[makeComponentPlayer()]}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="save_chronicle"
        loaders={loaders}
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('alert'));
      assert.ok(screen.getByText(/Could not load Save Chronicle chapters/i));
    });

    const htmlBtn = screen.getByRole('button', {
      name: /Export Save Chronicle HTML/i,
    }) as HTMLButtonElement;
    assert.equal(htmlBtn.disabled, true);

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      assert.equal(screen.queryByRole('alert'), null);
      assert.equal(htmlBtn.disabled, false);
    });
    assert.equal(storageCalls, 2);
  });

  test('finances dynamic import failure blocks Finances tab with Retry without blocking Squad, and recovers on Retry', async () => {
    let financesAttempts = 0;
    const loaders: Partial<ShareReportLoaders> = {
      loadFinances: async () => {
        financesAttempts += 1;
        if (financesAttempts === 1) {
          throw new Error('Finances chunk failed');
        }
        return import('../utils/clubFinances');
      },
    };

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[makeComponentPlayer()]}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="finances"
        loaders={loaders}
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('alert'));
      assert.ok(screen.getByText(/Could not load Finances report data/i));
    });

    const financesCsvBtn = screen.getByRole('button', {
      name: /Download Finances CSV/i,
    }) as HTMLButtonElement;
    assert.equal(financesCsvBtn.disabled, true);

    fireEvent.click(screen.getByRole('button', { name: 'Squad' }));
    assert.equal(screen.queryByRole('alert'), null);
    assert.equal(
      (screen.getByRole('button', { name: /Download Squad CSV/i }) as HTMLButtonElement).disabled,
      false,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Finances' }));
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      assert.equal(screen.queryByRole('alert'), null);
      assert.equal(
        (screen.getByRole('button', { name: /Download Finances CSV/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    assert.equal(financesAttempts, 2);
  });

  test('switching kind mid-load cancels stale load cleanly and reloads when returning to that kind', async () => {
    const firstTactics = createDeferred<typeof import('../utils/pitchTacticHelpers')>();
    const secondTactics = createDeferred<typeof import('../utils/pitchTacticHelpers')>();
    let callCount = 0;

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={makeComponentSquad()}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="tactics"
        loaders={{
          loadTactics: () => {
            callCount += 1;
            return callCount === 1 ? firstTactics.promise : secondTactics.promise;
          },
        }}
      />,
    );

    assert.equal(callCount, 1);
    assert.ok(screen.getByText(/Loading Tactics report/i));

    // Switch away before first load settles
    fireEvent.click(screen.getByRole('button', { name: 'Squad' }));
    assert.equal(screen.queryByText(/Loading Tactics report/i), null);

    // Resolve stale first load while on Squad — must be ignored by cancellation guard
    let realTactics!: typeof import('../utils/pitchTacticHelpers');
    await act(async () => {
      realTactics = await import('../utils/pitchTacticHelpers');
      firstTactics.resolve(realTactics);
      await harness.flushMicrotasks(6);
    });

    // Switch back to Tactics — should start a fresh load instead of getting stuck
    fireEvent.click(screen.getByRole('button', { name: 'Tactics' }));
    await waitFor(() => {
      assert.equal(callCount, 2);
    });
    assert.equal(
      (screen.getByRole('button', { name: /Share tactic pitch link/i }) as HTMLButtonElement)
        .disabled,
      true,
    );

    await act(async () => {
      secondTactics.resolve(realTactics);
      await harness.flushMicrotasks(6);
    });
    await waitFor(() => {
      assert.equal(
        (screen.getByRole('button', { name: /Share tactic pitch link/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
  });

  test('chronicleExport dynamic import rejection in HTML/Markdown export is caught and reports error toast', async () => {
    const toasts: Array<{ msg: string; tone?: string }> = [];

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[makeComponentPlayer()]}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="season_recap"
        onToast={(msg, tone) => toasts.push({ msg, tone })}
        loaders={{
          loadChronicleExport: async () => {
            throw new Error('Export chunk failed');
          },
        }}
      />,
    );

    const htmlBtn = screen.getByRole('button', {
      name: /Export Season Recap HTML/i,
    }) as HTMLButtonElement;
    await waitFor(() => {
      assert.equal(htmlBtn.disabled, false);
    });

    fireEvent.click(htmlBtn);
    await waitFor(() => {
      assert.ok(
        toasts.some(
          (t) =>
            t.tone === 'error' && /Could not prepare the Season Recap HTML export/i.test(t.msg),
        ),
      );
    });
    assert.equal(htmlBtn.disabled, false);
  });

  test('R387: disables shortlist export/share buttons and shows guidance when shortlist has zero targets after builder resolves', async () => {
    const labels = [
      /Download Shortlist CSV/i,
      /Save Shortlist PNG/i,
      /Print \/ PDF Shortlist/i,
      /Share shortlist link/i,
    ];
    const assertButtonsDisabled = (disabled: boolean) => {
      for (const pattern of labels) {
        const btn = screen.getByRole('button', { name: pattern }) as HTMLButtonElement;
        assert.equal(btn.disabled, disabled);
      }
    };

    const view1 = render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Arsenal FC"
        saveDate="14 Dec 2026"
        players={[]}
        staff={[]}
        matches={[]}
        shortlists={[
          {
            id: 'sl-empty',
            name: 'Winter Watchlist',
            description: 'Empty list',
            playerIds: [],
            createdAt: '2026-12-14',
          },
        ]}
        trackedTargets={[]}
        initialKind="shortlist"
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByText(/Winter Watchlist \(0 targets\)/));
      assert.ok(screen.getByText(/No saved shortlists or recruitment targets yet/));
    });
    assertButtonsDisabled(true);
    view1.unmount();

    const view2 = render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Arsenal FC"
        saveDate="14 Dec 2026"
        players={[]}
        staff={[]}
        matches={[]}
        shortlists={[]}
        trackedTargets={[
          {
            uid: 1001,
            name: 'Nico Williams',
            age: 24,
            nationality: 'ESP',
            primaryPosition: 'AML',
            currentClub: 'Athletic Club',
            isFreeAgent: false,
            contractExpiryMonths: 18,
            expires: 'Jun 2028',
            transferValue: 58_000_000,
            demandedWageEur: 180_000,
            attributes: { pace: 18, acceleration: 18, dribbling: 17 },
          },
        ]}
        initialKind="shortlist"
      />,
    );

    await waitFor(() => {
      assertButtonsDisabled(false);
    });
    assert.equal(screen.queryByText(/No saved shortlists or recruitment targets yet/), null);
    view2.unmount();
  });

  test('R565: HTML, Markdown, CSV, PNG, print, and share link failure branches report to Sentry and failure analytics without leaking club names', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
      [];
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const originalWindowOpen = window.open;
    const originalNavigatorShare = navigator.share;
    const originalClipboard = navigator.clipboard;

    try {
      await initTelemetry(
        {
          sentryDsn: 'https://public@o123.ingest.sentry.io/456',
          posthogKey: 'phc_r565_share_modal',
        },
        {
          loadSentry: async () => ({
            init: () => {},
            captureException: (exception, context) => {
              sentryCalls.push({ exception, context });
            },
          }),
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              posthogCalls.push({ event, properties });
            },
          }),
        },
      );

      // 1. HTML and Markdown catch blocks (bound error from loadChronicleExport)
      const failingLoaders: Partial<ShareReportLoaders> = {
        loadChronicleExport: async () => {
          throw new Error('Chronicle export chunk failed for club "Arsenal FC"');
        },
      };
      const recapView = render(
        <ShareReportModal
          isOpen
          onClose={() => {}}
          clubName="Arsenal FC"
          saveDate="18/05/2027"
          players={makeComponentSquad()}
          staff={[]}
          matches={[makeMatch()]}
          initialKind="season_recap"
          loaders={failingLoaders}
        />,
      );

      await waitFor(() => {
        const htmlBtn = screen.getByRole('button', {
          name: /Export Season Recap HTML/i,
        }) as HTMLButtonElement;
        assert.equal(htmlBtn.disabled, false);
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Season Recap HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Season Recap Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      recapView.unmount();

      // 2. CSV, PNG, Print, and Share Link failure branches on Squad report
      URL.createObjectURL = () => {
        throw new Error('Blob URL blocked');
      };
      window.open = () => null;
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async () => {
            throw new Error('Clipboard denied');
          },
        },
        configurable: true,
      });

      const squadView = render(
        <ShareReportModal
          isOpen
          onClose={() => {}}
          clubName="Arsenal FC"
          saveDate="18/05/2027"
          players={makeComponentSquad()}
          staff={[]}
          matches={[makeMatch()]}
          initialKind="squad"
        />,
      );

      await waitFor(() => {
        const shareBtn = screen.getByRole('button', {
          name: /Share club summary link/i,
        }) as HTMLButtonElement;
        assert.equal(shareBtn.disabled, false);
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Download Squad CSV/i }));
        fireEvent.click(screen.getByRole('button', { name: /Save Squad PNG/i }));
        fireEvent.click(screen.getByRole('button', { name: /Print \/ PDF Squad/i }));
        fireEvent.click(screen.getByRole('button', { name: /Share .* link/i }));
        await harness.flushMicrotasks(12);
      });
      squadView.unmount();

      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'report_export_failed' &&
            e.properties?.report_kind === 'season_recap' &&
            e.properties?.format === 'html' &&
            e.properties?.stage === 'prepare',
        ),
        'Expected HTML prepare failure telemetry',
      );
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'report_export_failed' &&
            e.properties?.report_kind === 'season_recap' &&
            e.properties?.format === 'markdown' &&
            e.properties?.stage === 'prepare',
        ),
        'Expected Markdown prepare failure telemetry',
      );
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'report_export_failed' &&
            e.properties?.report_kind === 'squad' &&
            e.properties?.format === 'csv' &&
            e.properties?.stage === 'download',
        ),
        'Expected CSV download failure telemetry',
      );
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'report_export_failed' &&
            e.properties?.report_kind === 'squad' &&
            e.properties?.format === 'png' &&
            e.properties?.stage === 'render',
        ),
        'Expected PNG render failure telemetry',
      );
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'report_export_failed' &&
            e.properties?.report_kind === 'squad' &&
            e.properties?.format === 'print' &&
            e.properties?.stage === 'print',
        ),
        'Expected Print failure telemetry',
      );
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'share_link_failed' &&
            e.properties?.mode === 'club' &&
            e.properties?.reason === 'share_failed',
        ),
        'Expected Share Link failure telemetry',
      );

      assert.equal(sentryCalls.length, 6);
      const serialized = JSON.stringify({
        messages: sentryCalls.map((c) => (c.exception as Error).message),
        tags: sentryCalls.map((c) => c.context?.tags),
        events: posthogCalls,
      });
      assert.doesNotMatch(serialized, /Arsenal FC/i);
    } finally {
      window.open = originalWindowOpen;
      Object.defineProperty(navigator, 'share', {
        value: originalNavigatorShare,
        configurable: true,
      });
      Object.defineProperty(navigator, 'clipboard', {
        value: originalClipboard,
        configurable: true,
      });
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R579: squad tab disables club-link sharing while loadFinances is pending, keeps CSV/PNG/Print unblocked, and encodes full finances once loaded', async () => {
    const financesDeferred = createDeferred<typeof import('../utils/clubFinances')>();
    const squad = makeComponentSquad();

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={squad}
        staff={[]}
        matches={[makeMatch()]}
        balanceLabel="£25.0M"
        wageSpendLabel="£450K / £600K pw"
        initialKind="squad"
        loaders={{
          loadFinances: () => financesDeferred.promise,
        }}
      />,
    );

    const csvBtn = screen.getByRole('button', {
      name: /Download Squad CSV/i,
    }) as HTMLButtonElement;
    const pngBtn = screen.getByRole('button', {
      name: /Save Squad PNG/i,
    }) as HTMLButtonElement;
    const printBtn = screen.getByRole('button', {
      name: /Print \/ PDF Squad/i,
    }) as HTMLButtonElement;
    const loadingShareBtn = screen.getByRole('button', {
      name: /Loading finances for link/i,
    }) as HTMLButtonElement;

    assert.equal(csvBtn.disabled, false);
    assert.equal(pngBtn.disabled, false);
    assert.equal(printBtn.disabled, false);
    assert.equal(loadingShareBtn.disabled, true);
    assert.equal(
      screen.getByTestId('share-link-length-guardrail').textContent?.startsWith('0 /'),
      true,
    );

    await act(async () => {
      const realMod = await import('../utils/clubFinances');
      financesDeferred.resolve(realMod);
      await harness.flushMicrotasks(6);
    });

    await waitFor(() => {
      const shareBtn = screen.getByRole('button', {
        name: /Share club summary link/i,
      }) as HTMLButtonElement;
      assert.equal(shareBtn.disabled, false);
    });

    const shareBtn = screen.getByRole('button', {
      name: /Share club summary link/i,
    }) as HTMLButtonElement;
    fireEvent.click(shareBtn);
    await waitFor(() => {
      assert.ok(screen.getByLabelText(/Your link/i));
    });
    const urlInput = screen.getByLabelText(/Your link/i) as HTMLInputElement;
    const token = new URL(urlInput.value).searchParams.get('share');
    assert.ok(token, 'Expected encoded club share token');
    const decoded = decodeSharePayload(token);
    assert.ok(decoded && decoded.v === 2 && decoded.mode === 'club');
    assert.notEqual(decoded.balance, null);
    assert.notEqual(decoded.wageBillPw, null);
    assert.ok(screen.getByText(/Wage bill, wage budget, balance and runway/i));
  });

  test('R579: squad tab shows inline finance retry notice when loadFinances fails and recovers on Retry finances', async () => {
    let attempts = 0;
    const loaders: Partial<ShareReportLoaders> = {
      loadFinances: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('Finances chunk unavailable');
        }
        return import('../utils/clubFinances');
      },
    };

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={makeComponentSquad()}
        staff={[]}
        matches={[makeMatch()]}
        balanceLabel="£18.0M"
        initialKind="squad"
        loaders={loaders}
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByTestId('club-link-finances-error'));
    });

    assert.equal(
      (screen.getByRole('button', { name: /Download Squad CSV/i }) as HTMLButtonElement).disabled,
      false,
    );
    assert.equal(
      (screen.getByRole('button', { name: /Share club summary link/i }) as HTMLButtonElement)
        .disabled,
      true,
    );
    assert.equal(attempts, 1);

    fireEvent.click(screen.getByRole('button', { name: /Retry finances/i }));

    await waitFor(() => {
      assert.equal(screen.queryByTestId('club-link-finances-error'), null);
      assert.equal(
        (screen.getByRole('button', { name: /Share club summary link/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    assert.equal(attempts, 2);
  });

  test('R579: explicit finances={null} enables club-link sharing immediately without async load and omits financial disclosure', () => {
    let financeLoads = 0;

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={makeComponentSquad()}
        staff={[]}
        matches={[makeMatch()]}
        finances={null}
        initialKind="squad"
        loaders={{
          loadFinances: async () => {
            financeLoads += 1;
            return import('../utils/clubFinances');
          },
        }}
      />,
    );

    const shareBtn = screen.getByRole('button', {
      name: /Share club summary link/i,
    }) as HTMLButtonElement;
    assert.equal(shareBtn.disabled, false);
    assert.equal(financeLoads, 0);
    assert.equal(screen.queryByText(/Wage bill, wage budget, balance and runway/i), null);
  });

  test('R618: season_recap dynamic import failure shows Retry banner without blocking Squad and recovers on Retry', async () => {
    let recapAttempts = 0;
    const loaders: Partial<ShareReportLoaders> = {
      loadSeasonRecap: async () => {
        recapAttempts += 1;
        if (recapAttempts === 1) {
          throw new Error('Season recap chunk failed');
        }
        return import('../utils/seasonRecapAwards');
      },
    };

    render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={makeComponentSquad()}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="season_recap"
        loaders={loaders}
      />,
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('alert'));
      assert.ok(screen.getByText(/Could not load Season Recap report data/i));
    });

    const htmlBtn = screen.getByRole('button', {
      name: /Export Season Recap HTML/i,
    }) as HTMLButtonElement;
    const mdBtn = screen.getByRole('button', {
      name: /Export Season Recap Markdown/i,
    }) as HTMLButtonElement;
    assert.equal(htmlBtn.disabled, true);
    assert.equal(mdBtn.disabled, true);
    assert.equal(recapAttempts, 1);

    // Switching to an unaffected tab remains instant and enabled
    fireEvent.click(screen.getByRole('button', { name: 'Squad' }));
    assert.equal(screen.queryByRole('alert'), null);
    assert.equal(
      (screen.getByRole('button', { name: /Download Squad CSV/i }) as HTMLButtonElement).disabled,
      false,
    );

    // Switching back keeps error state until Retry is clicked
    fireEvent.click(screen.getByRole('button', { name: 'Season Recap' }));
    assert.ok(screen.getByRole('alert'));
    assert.equal(recapAttempts, 1);

    // Clicking Retry reloads season_recap and enables exports
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => {
      assert.equal(screen.queryByRole('alert'), null);
      assert.equal(
        (screen.getByRole('button', { name: /Export Season Recap HTML/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
      assert.equal(
        (screen.getByRole('button', { name: /Export Season Recap Markdown/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    assert.equal(recapAttempts, 2);
  });

  test('R638: Demo Mode displays sample-club notice, labels SVG preview, and encodes demo: true in v2 club, tactics, and shortlist share links', async () => {
    let copiedUrl = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copiedUrl = text;
        },
      },
    });
    const player = makeComponentPlayer({
      id: 'demo-p1',
      name: 'Sam Northbridge',
      position: 'AML',
    });
    const shortlists: ShortlistRecord[] = [
      {
        id: 'sl-demo-1',
        name: 'Demo Wingers',
        description: 'Bundled sample targets',
        playerIds: ['demo-p1'],
        createdAt: '2026-11-14',
      },
    ];

    render(
      <WorkspaceSessionProvider isDemoMode clubKey="fc-northbridge" sessionResetNonce={0}>
        <ShareReportModal
          isOpen
          onClose={() => {}}
          clubName="FC Northbridge"
          saveDate="14 Nov 2026"
          players={[player]}
          staff={[]}
          matches={[makeMatch()]}
          shortlists={shortlists}
        />
      </WorkspaceSessionProvider>,
    );

    const notice = screen.getByTestId('share-demo-mode-notice');
    assert.match(notice.textContent ?? '', /Demo Mode · Sample club data/);

    const previewImg = screen.getByAltText(/FC Northbridge/i) as HTMLImageElement;
    const decodedSvg = decodeURIComponent(
      previewImg.src.replace(/^data:image\/svg\+xml;charset=utf-8,/, ''),
    );
    assert.match(decodedSvg, /DEMO SAMPLE CLUB/);
    assert.match(decodedSvg, /Demo Mode sample club data/);
    assert.doesNotMatch(decodedSvg, /Figures come from your save file/);

    // Club link encodes demo: true
    await waitFor(() => {
      assert.equal(
        (screen.getByRole('button', { name: /Share club summary link/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: /Share club summary link/i }));
    await waitFor(() => {
      assert.ok(copiedUrl.includes('?share='));
    });
    const clubToken = new URL(copiedUrl).searchParams.get('share');
    const decodedClub = decodeSharePayload(clubToken);
    assert.ok(decodedClub && decodedClub.v === 2 && decodedClub.mode === 'club');
    assert.equal(decodedClub.demo, true);

    // Tactics link encodes demo: true
    copiedUrl = '';
    fireEvent.click(screen.getByRole('button', { name: 'Tactics' }));
    await waitFor(() => {
      assert.equal(
        (screen.getByRole('button', { name: /Share tactic pitch link/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: /Share tactic pitch link/i }));
    await waitFor(() => {
      assert.ok(copiedUrl.includes('?share='));
    });
    const tacticsToken = new URL(copiedUrl).searchParams.get('share');
    const decodedTactics = decodeSharePayload(tacticsToken);
    assert.ok(decodedTactics && decodedTactics.v === 2 && decodedTactics.mode === 'tactics');
    assert.equal(decodedTactics.demo, true);

    // Shortlist link encodes demo: true
    copiedUrl = '';
    fireEvent.click(screen.getByRole('button', { name: 'Shortlist' }));
    await waitFor(() => {
      assert.equal(
        (screen.getByRole('button', { name: /Share shortlist link/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: /Share shortlist link/i }));
    await waitFor(() => {
      assert.ok(copiedUrl.includes('?share='));
    });
    const shortlistToken = new URL(copiedUrl).searchParams.get('share');
    const decodedShortlist = decodeSharePayload(shortlistToken);
    assert.ok(
      decodedShortlist && decodedShortlist.v === 2 && decodedShortlist.mode === 'shortlist',
    );
    assert.equal(decodedShortlist.demo, true);
  });

  test('R811: report-kind selector uses wrapping flex layout without grid-cols-3 and keeps all 9 buttons 44px+ and wrappable', () => {
    render(
      <ShareReportModal
        isOpen={true}
        onClose={() => {}}
        clubName="Arsenal"
        saveDate="15/08/2026"
        players={makeComponentSquad()}
        staff={[]}
        matches={[makeMatch()]}
        finances={null}
      />,
    );

    const group = screen.getByRole('group', { name: 'Report to export' });
    const groupTokens = group.className.split(/\s+/);
    assert.ok(groupTokens.includes('flex'));
    assert.ok(groupTokens.includes('flex-wrap'));
    assert.equal(groupTokens.includes('grid-cols-3'), false);

    const buttons = Array.from(group.querySelectorAll('button')) as HTMLButtonElement[];
    assert.equal(buttons.length, 9);
    const pressedButtons = buttons.filter((btn) => btn.getAttribute('aria-pressed') === 'true');
    assert.equal(pressedButtons.length, 1);

    for (const btn of buttons) {
      const tokens = btn.className.split(/\s+/);
      assert.ok(
        tokens.includes('min-h-[44px]'),
        `Button "${btn.textContent}" missing min-h-[44px]`,
      );
      assert.ok(tokens.includes('max-w-full'), `Button "${btn.textContent}" missing max-w-full`);
      assert.ok(tokens.includes('min-w-0'), `Button "${btn.textContent}" missing min-w-0`);
      assert.ok(tokens.includes('py-2'), `Button "${btn.textContent}" missing py-2`);
      assert.ok(
        tokens.includes('whitespace-normal'),
        `Button "${btn.textContent}" missing whitespace-normal`,
      );
      assert.ok(tokens.includes('break-words'), `Button "${btn.textContent}" missing break-words`);
      assert.ok(
        btn.getAttribute('aria-pressed') === 'true' || btn.getAttribute('aria-pressed') === 'false',
      );
    }
  });

  test('R834: ShareReportModal forwards hydratedFmSave.fastSync into Season Recap exports with Fast Sync notice and zero F-grade/0W-0D-0L regressions', async () => {
    const captured: Array<{ filename: string; content: string }> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origCreateElement = harness.document.createElement.bind(harness.document);
    const blobStore = new Map<string, Blob>();
    let seq = 0;

    URL.createObjectURL = ((blob: Blob) => {
      const url = `blob:r834-share-${++seq}`;
      blobStore.set(url, blob);
      return url;
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    harness.document.createElement = ((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        const anchor = el as HTMLAnchorElement;
        anchor.click = () => {
          const blob = blobStore.get(anchor.href);
          if (blob) {
            void blob.text().then((content) => {
              captured.push({ filename: anchor.download, content });
            });
          }
        };
      }
      return el;
    }) as typeof harness.document.createElement;

    try {
      const zeroStatPlayers = [
        makeComponentPlayer({
          id: 'fs-p1',
          name: 'Fast Sync Midfielder',
          minutes: 0,
          rating: null,
          goals: 0,
          assists: 0,
        }),
      ];

      render(
        <ShareReportModal
          isOpen
          onClose={() => {}}
          clubName="KVV Zelzate"
          saveDate="15/08/2026"
          players={zeroStatPlayers}
          staff={[]}
          matches={[]}
          hydratedFmSave={
            {
              fastSync: true,
              decodedPayload: {
                finances: { balance: 500_000 },
              },
            } as unknown as Parameters<typeof ShareReportModal>[0]['hydratedFmSave']
          }
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Season Recap' }));
      await waitFor(() => {
        assert.equal(
          (screen.getByRole('button', { name: /Export Season Recap HTML/i }) as HTMLButtonElement)
            .disabled,
          false,
        );
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Season Recap HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.length, 1);
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Season Recap Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(captured.length, 2);
      });

      assert.ok(captured[0].content.includes('class="fast-sync-notice"'));
      assert.equal(
        captured[0].content.includes('0W-0D-0L competitive record across 0 matches'),
        false,
      );
      assert.equal(captured[0].content.includes('Full Squad Grades'), false);

      assert.ok(captured[1].content.includes('> **Fast Sync:**'));
      assert.equal(
        captured[1].content.includes('0W-0D-0L competitive record across 0 matches'),
        false,
      );
      assert.equal(captured[1].content.includes('## Squad Grades'), false);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      harness.document.createElement = origCreateElement;
    }
  });

  test('R866: shows PartialSaveNotice with working Run Full Sync CTA during Fast Sync without blocking exports, propagates fastSync to SVG preview & club link, and hides notice during Full Sync', async () => {
    let copiedUrl = '';
    Object.defineProperty(harness.window.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copiedUrl = value;
        },
      },
    });
    Object.defineProperty(harness.window.navigator, 'share', {
      configurable: true,
      value: undefined,
    });

    let closeCount = 0;
    let fullSyncCount = 0;
    const player = makeComponentPlayer({
      id: 'r866-p1',
      name: 'Sam Peeters',
      position: 'ST',
      rating: null,
    });

    const fastSyncRender = render(
      <ShareReportModal
        isOpen
        onClose={() => {
          closeCount += 1;
        }}
        onRequestFullSync={() => {
          fullSyncCount += 1;
        }}
        clubName="KVV Zelzate"
        saveDate="15/08/2026"
        players={[player]}
        staff={[]}
        matches={[]}
        initialKind="matches"
        hydratedFmSave={
          {
            fastSync: true,
            decodedPayload: {
              finances: { balance: 500_000 },
            },
          } as unknown as Parameters<typeof ShareReportModal>[0]['hydratedFmSave']
        }
      />,
    );

    // PartialSaveNotice renders during Fast Sync
    const notice = screen.getByTestId('share-fast-sync-notice');
    assert.match(notice.textContent ?? '', /Fast Sync · Partial save data/);
    assert.match(
      notice.textContent ?? '',
      /Match history and player season stats need a Full Sync/,
    );

    // Matches SVG preview carries Fast Sync disclaimer and pending labels instead of 0-0-0
    const previewImg = screen.getByAltText(/KVV Zelzate/i) as HTMLImageElement;
    const decodedSvg = decodeURIComponent(
      previewImg.src.replace(/^data:image\/svg\+xml;charset=utf-8,/, ''),
    );
    assert.match(decodedSvg, /FAST SYNC · MATCHES REPORT/);
    assert.match(decodedSvg, /Pending Full Sync/);
    assert.doesNotMatch(decodedSvg, />0-0-0</);

    // Export and share buttons remain non-blocking, and club link encodes fastSync: true + disclosure line
    await waitFor(() => {
      assert.equal(
        (screen.getByRole('button', { name: /Share club summary link/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    assert.equal(
      (screen.getByRole('button', { name: /Download Matches CSV/i }) as HTMLButtonElement).disabled,
      false,
    );
    assert.ok(screen.getByText(/Fast Sync partial-save label/i));

    fireEvent.click(screen.getByRole('button', { name: /Share club summary link/i }));
    await waitFor(() => {
      assert.ok(copiedUrl.includes('?share='));
    });
    const clubToken = new URL(copiedUrl).searchParams.get('share');
    const decodedClub = decodeSharePayload(clubToken);
    assert.ok(decodedClub && decodedClub.v === 2 && decodedClub.mode === 'club');
    assert.equal(decodedClub.fastSync, true);

    // Clicking Run Full Sync triggers onClose and onRequestFullSync
    fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(closeCount, 1);
    assert.equal(fullSyncCount, 1);
    fastSyncRender.unmount();

    // Full Sync hides PartialSaveNotice and omits fastSync flag
    copiedUrl = '';
    const fullSyncRender = render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        onRequestFullSync={() => {
          fullSyncCount += 1;
        }}
        clubName="KVV Zelzate"
        saveDate="15/08/2026"
        players={[player]}
        staff={[]}
        matches={[makeMatch()]}
        hydratedFmSave={
          {
            fastSync: false,
            decodedPayload: {
              finances: { balance: 500_000 },
            },
          } as unknown as Parameters<typeof ShareReportModal>[0]['hydratedFmSave']
        }
      />,
    );
    assert.equal(screen.queryByTestId('share-fast-sync-notice'), null);
    await waitFor(() => {
      assert.equal(
        (screen.getByRole('button', { name: /Share club summary link/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: /Share club summary link/i }));
    await waitFor(() => {
      assert.ok(copiedUrl.includes('?share='));
    });
    const fullToken = new URL(copiedUrl).searchParams.get('share');
    const decodedFull = decodeSharePayload(fullToken);
    assert.ok(decodedFull && decodedFull.v === 2 && decodedFull.mode === 'club');
    assert.equal(decodedFull.fastSync, undefined);
    fullSyncRender.unmount();
  });

  test('R906: Save Chronicle in ShareReportModal shows This Club / All Clubs toggle for multi-club saves, defaults to All Clubs, and omits Road to Here in This Club or single-club saves', async () => {
    const wrexhamChapter: ChronicleChapter = {
      id: 'ch-wrx-share-1',
      clubScope: 'wrexham_afc',
      kicker: '2025/26 · Opener',
      title: 'Racecourse Promotion',
      pullQuote: 'Up we go.',
      body: 'Won the National League at Wrexham.',
      startDate: '01/08/2025',
      endDate: '15/05/2026',
      sortOrder: 0,
      createdAt: '2025-08-01T10:00:00.000Z',
      updatedAt: '2026-05-15T10:00:00.000Z',
    };
    const coventryChapter: ChronicleChapter = {
      id: 'ch-cov-share-1',
      clubScope: 'coventry_city',
      kicker: '2028/29 · Arrival',
      title: 'Coventry Rebuild',
      pullQuote: 'New era.',
      body: 'Took over Coventry in the Championship.',
      startDate: '01/08/2028',
      endDate: '10/01/2029',
      sortOrder: 0,
      createdAt: '2028-08-01T10:00:00.000Z',
      updatedAt: '2029-01-10T10:00:00.000Z',
    };
    const wrexhamSnap = {
      ...createSaveHistoryPoint({
        saveName: 'wrexham.fm',
        inGameDate: '15/05/2026',
        clubName: 'Wrexham AFC',
        divisionName: 'National League',
        seasonLabel: '2025/26',
        leaguePosition: 1,
        points: 98,
        players: [makeComponentPlayer({ id: 'p-wrx', name: 'Paul Mullin' })],
      }),
      capturedAt: '2026-05-15T10:00:00.000Z',
    };
    const coventrySnap = {
      ...createSaveHistoryPoint({
        saveName: 'coventry.fm',
        inGameDate: '10/01/2029',
        clubName: 'Coventry City',
        divisionName: 'Championship',
        seasonLabel: '2028/29',
        leaguePosition: 7,
        points: 42,
        players: [makeComponentPlayer({ id: 'p-cov', name: 'Ben Sheaf' })],
      }),
      capturedAt: '2029-01-10T10:00:00.000Z',
    };

    const multiRender = render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Coventry City"
        saveDate="10/01/2029"
        players={[makeComponentPlayer({ id: 'p-cov', name: 'Ben Sheaf' })]}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="save_chronicle"
        loaders={{
          loadChronicleStorage: async () => ({
            DEMO_CHRONICLE_STORAGE_KEY: 'fm27_demo_chronicle_chapters_v1',
            createChronicleStorageAdapter: () => ({
              listChapters: async () => [coventryChapter],
              listAllChapters: async () => [wrexhamChapter, coventryChapter],
              putChapter: async () => true,
              deleteChapter: async () => true,
              saveChaptersOrder: async () => true,
              clearChapters: async () => true,
              listHistoryPoints: async () => [wrexhamSnap, coventrySnap],
            }),
          }),
        }}
      />,
    );

    const scopeGroup = await waitFor(() => screen.getByRole('group', { name: 'Chronicle scope' }));
    const allClubsBtn = screen.getByRole('button', { name: 'All Clubs' });
    const thisClubBtn = screen.getByRole('button', { name: 'This Club' });
    assert.ok(scopeGroup);
    assert.equal(allClubsBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(thisClubBtn.getAttribute('aria-pressed'), 'false');

    // Default All Clubs export includes both clubs and Road to Here
    fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle HTML/i }));
    fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle Markdown/i }));
    await waitFor(() => {
      assert.ok(downloadedBlobs.length >= 2);
    });
    const allHtml = downloadedBlobs.find((b) => b.includes('<!doctype html>')) ?? '';
    const allMd = downloadedBlobs.find((b) => b.startsWith('# Coventry City')) ?? '';
    assert.match(allHtml, /All-Clubs Save Chronicle/);
    assert.match(allHtml, /Road to Here/);
    assert.match(allHtml, /Racecourse Promotion/);
    assert.match(allHtml, /Coventry Rebuild/);
    assert.match(allMd, /# Coventry City — All-Clubs Save Chronicle/);
    assert.match(allMd, /## Road to Here/);
    assert.match(allMd, /Racecourse Promotion/);
    assert.match(allMd, /Coventry Rebuild/);

    // Switch to This Club -> omits Road to Here and earlier club chapters
    downloadedBlobs.length = 0;
    fireEvent.click(thisClubBtn);
    assert.equal(thisClubBtn.getAttribute('aria-pressed'), 'true');
    fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle HTML/i }));
    fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle Markdown/i }));
    await waitFor(() => {
      assert.ok(downloadedBlobs.length >= 2);
    });
    const clubHtml = downloadedBlobs.find((b) => b.includes('<!doctype html>')) ?? '';
    const clubMd = downloadedBlobs.find((b) => b.startsWith('# Coventry City')) ?? '';
    assert.match(clubHtml, /Coventry City — Save Chronicle/);
    assert.doesNotMatch(clubHtml, /Road to Here/);
    assert.doesNotMatch(clubHtml, /Racecourse Promotion/);
    assert.match(clubHtml, /Coventry Rebuild/);
    assert.match(clubMd, /# Coventry City — Save Chronicle/);
    assert.doesNotMatch(clubMd, /## Road to Here/);
    assert.doesNotMatch(clubMd, /Racecourse Promotion/);
    multiRender.unmount();

    // Single-club save hides the scope toggle and omits Road to Here
    downloadedBlobs.length = 0;
    const singleRender = render(
      <ShareReportModal
        isOpen
        onClose={() => {}}
        clubName="Ajax"
        saveDate="18/05/2027"
        players={[makeComponentPlayer()]}
        staff={[]}
        matches={[makeMatch()]}
        initialKind="save_chronicle"
        loaders={{
          loadChronicleStorage: async () => ({
            DEMO_CHRONICLE_STORAGE_KEY: 'fm27_demo_chronicle_chapters_v1',
            createChronicleStorageAdapter: () => ({
              listChapters: async () => [makeChapter('Ajax Crown')],
              listAllChapters: async () => [makeChapter('Ajax Crown')],
              putChapter: async () => true,
              deleteChapter: async () => true,
              saveChaptersOrder: async () => true,
              clearChapters: async () => true,
              listHistoryPoints: async () => [],
            }),
          }),
        }}
      />,
    );
    await waitFor(() => {
      assert.equal(
        (screen.getByRole('button', { name: /Export Save Chronicle HTML/i }) as HTMLButtonElement)
          .disabled,
        false,
      );
    });
    assert.equal(screen.queryByRole('group', { name: 'Chronicle scope' }), null);
    fireEvent.click(screen.getByRole('button', { name: /Export Save Chronicle HTML/i }));
    await waitFor(() => {
      assert.ok(downloadedBlobs.length >= 1);
    });
    assert.match(downloadedBlobs[0], /Ajax — Save Chronicle/);
    assert.doesNotMatch(downloadedBlobs[0], /Road to Here/);
    singleRender.unmount();
  });
});
