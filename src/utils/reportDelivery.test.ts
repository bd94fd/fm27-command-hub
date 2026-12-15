import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShareUrl,
  copyTextToClipboard,
  shareReportLink,
} from './reportDelivery.ts';

function withMockedGlobal<T>(
  key: 'navigator' | 'document',
  value: unknown,
  fn: () => Promise<T>
): Promise<T> {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
  });
  return fn().finally(() => {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, key, originalDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  });
}

describe('reportDelivery clipboard and sharing helpers', () => {
  it('copies text when navigator.clipboard.writeText resolves', async () => {
    let written = '';
    const ok = await withMockedGlobal(
      'navigator',
      {
        clipboard: {
          writeText: async (text: string) => {
            written = text;
          },
        },
      },
      () => copyTextToClipboard('tactical summary')
    );

    assert.equal(ok, true);
    assert.equal(written, 'tactical summary');
  });

  it('returns false when navigator.clipboard.writeText rejects without calling execCommand', async () => {
    let execCommandCalled = false;
    const ok = await withMockedGlobal(
      'document',
      {
        createElement: () => {
          throw new Error('Unexpected DOM fallback');
        },
        execCommand: () => {
          execCommandCalled = true;
          return true;
        },
      },
      () =>
        withMockedGlobal(
          'navigator',
          {
            clipboard: {
              writeText: async () => {
                throw new Error('NotAllowedError');
              },
            },
          },
          () => copyTextToClipboard('blocked copy')
        )
    );

    assert.equal(ok, false);
    assert.equal(execCommandCalled, false);
  });

  it('returns false when navigator or navigator.clipboard.writeText is absent', async () => {
    const withoutNavigator = await withMockedGlobal('navigator', undefined, () =>
      copyTextToClipboard('no navigator')
    );
    assert.equal(withoutNavigator, false);

    const withoutClipboard = await withMockedGlobal('navigator', {}, () =>
      copyTextToClipboard('no clipboard')
    );
    assert.equal(withoutClipboard, false);

    const withoutWriteText = await withMockedGlobal(
      'navigator',
      { clipboard: {} },
      () => copyTextToClipboard('no writeText')
    );
    assert.equal(withoutWriteText, false);
  });

  it('shares a report link via navigator.share when available', async () => {
    let sharedPayload: Record<string, string> | null = null;
    const outcome = await withMockedGlobal(
      'navigator',
      {
        share: async (data: Record<string, string>) => {
          sharedPayload = data;
        },
      },
      () =>
        shareReportLink({
          title: 'Club summary',
          text: 'Read-only FM27 club summary.',
          url: 'https://example.test/?share=abc123',
        })
    );

    assert.equal(outcome, 'shared');
    assert.deepEqual(sharedPayload, {
      title: 'Club summary',
      text: 'Read-only FM27 club summary.',
      url: 'https://example.test/?share=abc123',
    });
  });

  it('reports cancelled when navigator.share is dismissed with AbortError', async () => {
    const outcome = await withMockedGlobal(
      'navigator',
      {
        share: async () => {
          const error = new Error('User cancelled');
          error.name = 'AbortError';
          throw error;
        },
      },
      () =>
        shareReportLink({
          title: 'Club summary',
          text: 'Read-only FM27 club summary.',
          url: 'https://example.test/?share=abc123',
        })
    );

    assert.equal(outcome, 'cancelled');
  });

  it('falls back to clipboard copy when navigator.share is unavailable or fails', async () => {
    let copiedUrl = '';
    const copiedWhenNoShare = await withMockedGlobal(
      'navigator',
      {
        clipboard: {
          writeText: async (text: string) => {
            copiedUrl = text;
          },
        },
      },
      () =>
        shareReportLink({
          title: 'Club summary',
          text: 'Read-only FM27 club summary.',
          url: 'https://example.test/?share=tok1',
        })
    );
    assert.equal(copiedWhenNoShare, 'copied');
    assert.equal(copiedUrl, 'https://example.test/?share=tok1');

    const copiedAfterShareError = await withMockedGlobal(
      'navigator',
      {
        share: async () => {
          throw new Error('Share sheet unavailable');
        },
        clipboard: {
          writeText: async (text: string) => {
            copiedUrl = text;
          },
        },
      },
      () =>
        shareReportLink({
          title: 'Club summary',
          text: 'Read-only FM27 club summary.',
          url: 'https://example.test/?share=tok2',
        })
    );
    assert.equal(copiedAfterShareError, 'copied');
    assert.equal(copiedUrl, 'https://example.test/?share=tok2');
  });

  it('returns failed when neither navigator.share nor clipboard copy succeeds', async () => {
    const failedOnReject = await withMockedGlobal(
      'navigator',
      {
        clipboard: {
          writeText: async () => {
            throw new Error('Permission denied');
          },
        },
      },
      () =>
        shareReportLink({
          title: 'Club summary',
          text: 'Read-only FM27 club summary.',
          url: 'https://example.test/?share=tok3',
        })
    );
    assert.equal(failedOnReject, 'failed');

    const failedWhenAbsent = await withMockedGlobal('navigator', undefined, () =>
      shareReportLink({
        title: 'Club summary',
        text: 'Read-only FM27 club summary.',
        url: 'https://example.test/?share=tok4',
      })
    );
    assert.equal(failedWhenAbsent, 'failed');
  });

  it('builds a clean share URL with or without a trailing slash', () => {
    assert.equal(
      buildShareUrl('https://example.test', '/', 'token-1'),
      'https://example.test/?share=token-1'
    );
    assert.equal(
      buildShareUrl('https://example.test', '/hub/', 'token-2'),
      'https://example.test/hub/?share=token-2'
    );
  });
});
