import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShareUrl,
  copyTextToClipboard,
  downloadBlob,
  downloadReportCardPng,
  downloadTextFile,
  printHtmlDocument,
  shareReportLink,
  svgToPngBlob,
} from './reportDelivery.ts';

function withMockedGlobal<T>(
  key: 'navigator' | 'document' | 'Image' | 'Blob' | 'setTimeout',
  value: unknown,
  fn: () => Promise<T>,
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
      () => copyTextToClipboard('tactical summary'),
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
          () => copyTextToClipboard('blocked copy'),
        ),
    );

    assert.equal(ok, false);
    assert.equal(execCommandCalled, false);
  });

  it('returns false when navigator or navigator.clipboard.writeText is absent', async () => {
    const withoutNavigator = await withMockedGlobal('navigator', undefined, () =>
      copyTextToClipboard('no navigator'),
    );
    assert.equal(withoutNavigator, false);

    const withoutClipboard = await withMockedGlobal('navigator', {}, () =>
      copyTextToClipboard('no clipboard'),
    );
    assert.equal(withoutClipboard, false);

    const withoutWriteText = await withMockedGlobal('navigator', { clipboard: {} }, () =>
      copyTextToClipboard('no writeText'),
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
        }),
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
        }),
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
        }),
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
        }),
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
        }),
    );
    assert.equal(failedOnReject, 'failed');

    const failedWhenAbsent = await withMockedGlobal('navigator', undefined, () =>
      shareReportLink({
        title: 'Club summary',
        text: 'Read-only FM27 club summary.',
        url: 'https://example.test/?share=tok4',
      }),
    );
    assert.equal(failedWhenAbsent, 'failed');
  });

  it('builds a clean share URL with or without a trailing slash', () => {
    assert.equal(
      buildShareUrl('https://example.test', '/', 'token-1'),
      'https://example.test/?share=token-1',
    );
    assert.equal(
      buildShareUrl('https://example.test', '/hub/', 'token-2'),
      'https://example.test/hub/?share=token-2',
    );
  });
});

describe('R723 reportDelivery download, PNG conversion, and print helpers', () => {
  it('downloadBlob and downloadTextFile trigger anchor download, revoke URL via timer, and return false when DOM/Blob APIs fail', async (t) => {
    const origCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const origRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    t.after(() => {
      if (origCreateObjectURL) {
        Object.defineProperty(URL, 'createObjectURL', origCreateObjectURL);
      } else {
        Reflect.deleteProperty(URL, 'createObjectURL');
      }
      if (origRevokeObjectURL) {
        Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectURL);
      } else {
        Reflect.deleteProperty(URL, 'revokeObjectURL');
      }
    });

    // Missing document returns false
    const noDoc = await withMockedGlobal('document', undefined, async () =>
      downloadBlob('report.csv', new Blob(['a,b'])),
    );
    assert.equal(noDoc, false);

    // Happy path with mocked document, URL, and setTimeout
    const appended: unknown[] = [];
    let clicked = false;
    let removed = false;
    const revoked: string[] = [];
    const scheduled: Array<() => void> = [];

    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: () => 'blob:fm27-report/1',
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: (url: string) => revoked.push(url),
    });

    const fakeLink = {
      href: '',
      download: '',
      rel: '',
      click: () => {
        clicked = true;
      },
      remove: () => {
        removed = true;
      },
    };

    const ok = await withMockedGlobal(
      'setTimeout',
      ((fn: () => void) => {
        scheduled.push(fn);
        return 1;
      }) as unknown as typeof setTimeout,
      () =>
        withMockedGlobal(
          'document',
          {
            createElement: () => fakeLink,
            body: {
              appendChild: (node: unknown) => appended.push(node),
            },
          },
          async () => downloadTextFile('squad.csv', 'name,age\nSam,22'),
        ),
    );

    assert.equal(ok, true);
    assert.equal(fakeLink.href, 'blob:fm27-report/1');
    assert.equal(fakeLink.download, 'squad.csv');
    assert.equal(fakeLink.rel, 'noopener');
    assert.equal(appended.length, 1);
    assert.equal(clicked, true);
    assert.equal(removed, true);
    assert.equal(scheduled.length, 1);
    scheduled[0]!();
    assert.deepEqual(revoked, ['blob:fm27-report/1']);

    // Blob constructor throwing returns false cleanly
    const failedBlob = await withMockedGlobal(
      'Blob',
      class ThrowingBlob {
        constructor() {
          throw new Error('Blob unsupported');
        }
      },
      async () => downloadTextFile('bad.csv', 'x'),
    );
    assert.equal(failedBlob, false);
  });

  it('svgToPngBlob and downloadReportCardPng handle missing APIs, image errors, null 2d context, and happy path', async (t) => {
    const origCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const origRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    t.after(() => {
      if (origCreateObjectURL) {
        Object.defineProperty(URL, 'createObjectURL', origCreateObjectURL);
      } else {
        Reflect.deleteProperty(URL, 'createObjectURL');
      }
      if (origRevokeObjectURL) {
        Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectURL);
      } else {
        Reflect.deleteProperty(URL, 'revokeObjectURL');
      }
    });

    // Missing document / Image returns null -> downloadReportCardPng returns false
    assert.equal(
      await withMockedGlobal('document', undefined, () =>
        downloadReportCardPng('<svg/>', 'card.png'),
      ),
      false,
    );

    // Image load error returns null
    class ErrorImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    const errBlob = await withMockedGlobal('Image', ErrorImage, () =>
      withMockedGlobal('document', { createElement: () => ({}) }, () => svgToPngBlob('<svg/>')),
    );
    assert.equal(errBlob, null);

    // Image loads, null 2d context returns null
    class OkImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    const nullCtxBlob = await withMockedGlobal('Image', OkImage, () =>
      withMockedGlobal(
        'document',
        {
          createElement: () => ({
            width: 0,
            height: 0,
            getContext: () => null,
          }),
        },
        () => svgToPngBlob('<svg/>'),
      ),
    );
    assert.equal(nullCtxBlob, null);

    // Happy path: draws SVG to canvas and downloads PNG blob
    const pngBlob = new Blob(['png-bytes'], { type: 'image/png' });
    let fillRectCalled = false;
    let drawImageCalled = false;
    let linkClicked = false;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: () => 'blob:fm27-png/1',
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: () => {},
    });

    const downloaded = await withMockedGlobal(
      'setTimeout',
      ((fn: () => void) => {
        fn();
        return 1;
      }) as unknown as typeof setTimeout,
      () =>
        withMockedGlobal('Image', OkImage, () =>
          withMockedGlobal(
            'document',
            {
              body: { appendChild: () => {} },
              createElement: (tag: string) => {
                if (tag === 'canvas') {
                  return {
                    width: 0,
                    height: 0,
                    getContext: () => ({
                      fillStyle: '',
                      fillRect: () => {
                        fillRectCalled = true;
                      },
                      drawImage: () => {
                        drawImageCalled = true;
                      },
                    }),
                    toBlob: (cb: (b: Blob | null) => void) => cb(pngBlob),
                  };
                }
                return {
                  href: '',
                  download: '',
                  rel: '',
                  click: () => {
                    linkClicked = true;
                  },
                  remove: () => {},
                };
              },
            },
            () => downloadReportCardPng('<svg></svg>', 'report-card.png'),
          ),
        ),
    );

    assert.equal(downloaded, true);
    assert.equal(fillRectCalled, true);
    assert.equal(drawImageCalled, true);
    assert.equal(linkClicked, true);
  });

  it('printHtmlDocument handles missing document/body, missing frame handles, write errors, print errors, and happy path', async () => {
    // Missing document
    assert.equal(
      await withMockedGlobal('document', undefined, async () => printHtmlDocument('<p>Hi</p>')),
      false,
    );

    // Missing contentDocument/contentWindow
    let removedMissing = false;
    const missingFrame = await withMockedGlobal(
      'document',
      {
        body: { appendChild: () => {} },
        createElement: () => ({
          setAttribute: () => {},
          style: { cssText: '' },
          contentDocument: null,
          contentWindow: null,
          remove: () => {
            removedMissing = true;
          },
        }),
      },
      async () => printHtmlDocument('<p>Hi</p>'),
    );
    assert.equal(missingFrame, false);
    assert.equal(removedMissing, true);

    // frameDocument.write throws
    let removedOnWriteErr = false;
    const writeErr = await withMockedGlobal(
      'document',
      {
        body: { appendChild: () => {} },
        createElement: () => ({
          setAttribute: () => {},
          style: { cssText: '' },
          contentDocument: {
            open: () => {},
            write: () => {
              throw new Error('Blocked');
            },
            close: () => {},
          },
          contentWindow: {},
          remove: () => {
            removedOnWriteErr = true;
          },
        }),
      },
      async () => printHtmlDocument('<p>Hi</p>'),
    );
    assert.equal(writeErr, false);
    assert.equal(removedOnWriteErr, true);

    // afterprint throws + print() throws -> returns false
    const printErr = await withMockedGlobal(
      'setTimeout',
      ((fn: () => void) => {
        fn();
        return 1;
      }) as unknown as typeof setTimeout,
      () =>
        withMockedGlobal(
          'document',
          {
            body: { appendChild: () => {} },
            createElement: () => ({
              setAttribute: () => {},
              style: { cssText: '' },
              contentDocument: { open: () => {}, write: () => {}, close: () => {} },
              contentWindow: {
                addEventListener: () => {
                  throw new Error('no afterprint');
                },
                focus: () => {},
                print: () => {
                  throw new Error('Print failed');
                },
              },
              remove: () => {},
            }),
          },
          async () => printHtmlDocument('<p>Hi</p>'),
        ),
    );
    assert.equal(printErr, false);

    // Happy path with afterprint cleanup callback
    let afterPrintHandler: (() => void) | null = null;
    let printCount = 0;
    let removeCount = 0;
    const scheduled: Array<() => void> = [];
    const ok = await withMockedGlobal(
      'setTimeout',
      ((fn: () => void) => {
        scheduled.push(fn);
        return scheduled.length;
      }) as unknown as typeof setTimeout,
      () =>
        withMockedGlobal(
          'document',
          {
            body: { appendChild: () => {} },
            createElement: () => ({
              setAttribute: () => {},
              style: { cssText: '' },
              contentDocument: { open: () => {}, write: () => {}, close: () => {} },
              contentWindow: {
                addEventListener: (_evt: string, fn: () => void) => {
                  afterPrintHandler = fn;
                },
                focus: () => {},
                print: () => {
                  printCount += 1;
                },
              },
              remove: () => {
                removeCount += 1;
              },
            }),
          },
          async () => {
            const printed = printHtmlDocument('<h1>Club Report</h1>');
            if (afterPrintHandler) {
              (afterPrintHandler as () => void)();
            }
            return printed;
          },
        ),
    );
    assert.equal(ok, true);
    assert.equal(printCount, 1);
    assert.ok(afterPrintHandler);
    for (const fn of scheduled) fn();
    assert.ok(removeCount >= 2);
  });
});
