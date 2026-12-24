/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared `happy-dom` + `@testing-library/react` component test harness (R312).
 * Builds cleanly alongside `src/testUtils/hookTestHarness.ts`, mounts a scoped
 * `happy-dom` window, registers deterministic browser stubs (`ResizeObserver`,
 * `matchMedia`, `navigator.clipboard`, `requestAnimationFrame`, `fetch`), and
 * runs Testing Library `cleanup()` before tearing down globals.
 */

import './registerDom';
import {
  act,
  cleanup as rtlCleanup,
  configure,
  fireEvent,
  render,
  waitFor,
  within,
} from '@testing-library/react';
import {
  createDomTestEnv,
  type DomTestEnv,
  type DomTestEnvOptions,
  type MatchMediaStubController,
} from '../testUtils/hookTestHarness';
import {
  DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS,
  DEFAULT_DOM_ASYNC_TIMEOUT_MS,
  resolveDomAsyncTimeoutMs,
} from '../testUtils/timingGuardrail';

export {
  act,
  DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS,
  DEFAULT_DOM_ASYNC_TIMEOUT_MS,
  fireEvent,
  render,
  resolveDomAsyncTimeoutMs,
  waitFor,
  within,
};

/**
 * Configures Testing Library's `asyncUtilTimeout` using the active coverage
 * instrumentation state so lazy module imports under parallel V8 coverage
 * workers never hit fixed 1000ms/5000ms timeouts.
 */
export function configureDomAsyncTimeout(
  defaultMs: number = DEFAULT_DOM_ASYNC_TIMEOUT_MS,
  coverageMs: number = DEFAULT_COVERAGE_DOM_ASYNC_TIMEOUT_MS,
): number {
  const asyncUtilTimeout = resolveDomAsyncTimeoutMs(defaultMs, coverageMs);
  configure({ asyncUtilTimeout });
  return asyncUtilTimeout;
}

configureDomAsyncTimeout();

type BoundScreenQueries = ReturnType<typeof within>;

/**
 * Dynamic `screen` proxy bound to the active `globalThis.document.body` so each
 * test can mount a fresh `happy-dom` window in `beforeEach` without stale
 * import-time `document.body` bindings from `@testing-library/dom`.
 */
export const screen: BoundScreenQueries = new Proxy({} as BoundScreenQueries, {
  get(_target, prop, receiver) {
    if (typeof globalThis.document === 'undefined' || !globalThis.document.body) {
      throw new Error(
        'Component test harness is not active: call createComponentTestHarness() before using screen.',
      );
    }
    const queries = within(globalThis.document.body);
    return Reflect.get(queries, prop, receiver);
  },
});

type GlobalRecord = Record<string, unknown>;

const EXTRA_GLOBAL_KEYS = [
  'Event',
  'FocusEvent',
  'InputEvent',
  'PointerEvent',
  'UIEvent',
  'MutationObserver',
  'DocumentFragment',
  'SVGElement',
  'HTMLButtonElement',
  'HTMLDivElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'HTMLAnchorElement',
  'HTMLFormElement',
  'File',
  'Blob',
  'DataTransfer',
  'DOMException',
  'sessionStorage',
  'AbortController',
  'AbortSignal',
] as const;

export interface ResizeObserverStubController {
  observed: Element[];
  disconnectCount: number;
  trigger: (target?: Element) => void;
}

export interface ClipboardStubController {
  writtenTexts: string[];
  setFailNext: (fail: boolean) => void;
  setShouldFail: (fail: boolean) => void;
}

export interface AnimationFrameStubController {
  pendingCount: () => number;
  flush: (timestamp?: number) => void;
}

export interface FetchStubCall {
  url: string;
  init?: RequestInit;
}

export type FetchStubHandler = (
  url: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined;

export interface FetchStubController {
  calls: FetchStubCall[];
  setHandler: (handler: FetchStubHandler) => void;
  respondJson: (
    matcher: string | RegExp,
    body: unknown,
    options?: { status?: number; ok?: boolean },
  ) => void;
  reset: () => void;
}

export interface CapturedDownload {
  filename: string;
  href: string;
  blob: Blob | null;
  readText: () => Promise<string>;
}

export interface DownloadStubController {
  entries: CapturedDownload[];
  revokedUrls: string[];
  setShouldFail: (fail: boolean) => void;
  reset: () => void;
}

export interface ComponentTestHarness {
  env: DomTestEnv;
  window: Window & typeof globalThis;
  document: Document;
  matchMedia: MatchMediaStubController;
  resizeObserver: ResizeObserverStubController;
  clipboard: ClipboardStubController;
  animationFrame: AnimationFrameStubController;
  fetchStub: FetchStubController;
  downloads: DownloadStubController;
  cleanup: () => void;
  flushMicrotasks: (turns?: number) => Promise<void>;
}

export interface ComponentTestOptions extends DomTestEnvOptions {
  /** Initial `matchMedia` predicate; defaults to `() => false`. */
  matchMedia?: (query: string) => boolean;
  /** Default JSON response status for unmatched `fetch` requests (default 200 `{}`). */
  defaultFetchStatus?: number;
  /** Whether to stub `HTMLElement.prototype.getClientRects` so focus-trap visibility checks pass. */
  stubClientRects?: boolean;
  /**
   * When `true`, allows React `act(...)` warnings on `console.error` without failing `cleanup()`.
   * Defaults to `false` (strict mode — unhandled React `act(...)` warnings fail `cleanup()`).
   */
  allowActWarnings?: boolean;
}

const REACT_ACT_WARNING_RE = /not wrapped in act\(/i;

function formatConsoleErrorArgs(args: unknown[]): string {
  if (args.length === 0) return '';
  const [first, ...rest] = args;
  if (typeof first === 'string') {
    let idx = 0;
    const formatted = first.replace(/%[sdifoO]/g, (token) => {
      if (idx >= rest.length) return token;
      const val = rest[idx];
      idx += 1;
      return typeof val === 'string' ? val : String(val);
    });
    const trailing = rest
      .slice(idx)
      .map((item) => (typeof item === 'string' ? item : String(item)));
    return trailing.length > 0 ? `${formatted} ${trailing.join(' ')}` : formatted;
  }
  return args.map((item) => (typeof item === 'string' ? item : String(item))).join(' ');
}

function makeJsonResponse(body: unknown, status = 200): Response {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(payload, {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function resolveFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

export function createComponentTestHarness(
  options: ComponentTestOptions = {},
): ComponentTestHarness {
  configureDomAsyncTimeout();
  const env = createDomTestEnv(options);
  const { window: win, document: doc } = env;

  const allowActWarnings = options.allowActWarnings === true;
  const origConsoleError = console.error;
  const actWarnings: string[] = [];
  if (!allowActWarnings) {
    console.error = (...args: unknown[]) => {
      const formatted = formatConsoleErrorArgs(args);
      if (REACT_ACT_WARNING_RE.test(formatted)) {
        actWarnings.push(formatted.split('\n')[0] || formatted);
        return;
      }
      origConsoleError.apply(console, args);
    };
  }

  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (key: string, value: unknown) => {
    if (!savedGlobals.has(key)) {
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
      enumerable: true,
    });
  };

  const winRecord = win as unknown as GlobalRecord;
  for (const key of EXTRA_GLOBAL_KEYS) {
    if (key in winRecord && winRecord[key] !== undefined) {
      setGlobal(key, winRecord[key]);
    }
  }

  // Ensure `getClientRects` returns a visible rect for connected elements when requested
  // so focus-trap visibility helpers (like OverlayErrorDialog) work deterministically in happy-dom.
  const shouldStubClientRects = options.stubClientRects ?? true;
  if (shouldStubClientRects) {
    const htmlProto = win.HTMLElement.prototype;
    const origGetClientRects = htmlProto.getClientRects;
    const stubbedRects = function (this: HTMLElement): DOMRectList {
      if (this.hidden || this.style.display === 'none' || this.style.visibility === 'hidden') {
        return [] as unknown as DOMRectList;
      }
      const rect = {
        x: 0,
        y: 0,
        width: 100,
        height: 40,
        top: 0,
        left: 0,
        right: 100,
        bottom: 40,
        toJSON: () => ({}),
      } as DOMRect;
      const list = [rect] as unknown as DOMRectList & { item: (i: number) => DOMRect | null };
      list.item = (i: number) => (i === 0 ? rect : null);
      return list;
    };
    Object.defineProperty(htmlProto, 'getClientRects', {
      value: stubbedRects,
      configurable: true,
      writable: true,
    });
    env.registerCleanup(() => {
      Object.defineProperty(htmlProto, 'getClientRects', {
        value: origGetClientRects,
        configurable: true,
        writable: true,
      });
    });
  }

  // 1. matchMedia stub
  const matchMedia = env.stubMatchMedia(options.matchMedia ?? (() => false));

  // 2. ResizeObserver stub
  const observed: Element[] = [];
  const callbacks = new Set<ResizeObserverCallback>();
  const observerInstances = new Set<ResizeObserver>();
  let disconnectCount = 0;

  class StubResizeObserver implements ResizeObserver {
    private readonly cb: ResizeObserverCallback;
    private readonly targets = new Set<Element>();

    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
      callbacks.add(cb);
      observerInstances.add(this);
    }

    observe(target: Element): void {
      this.targets.add(target);
      if (!observed.includes(target)) {
        observed.push(target);
      }
    }

    unobserve(target: Element): void {
      this.targets.delete(target);
    }

    disconnect(): void {
      disconnectCount += 1;
      this.targets.clear();
      callbacks.delete(this.cb);
      observerInstances.delete(this);
    }
  }

  Object.defineProperty(win, 'ResizeObserver', {
    value: StubResizeObserver,
    configurable: true,
    writable: true,
  });
  setGlobal('ResizeObserver', StubResizeObserver);

  const resizeObserver: ResizeObserverStubController = {
    observed,
    get disconnectCount() {
      return disconnectCount;
    },
    trigger: (target?: Element) => {
      const resolvedTarget = target ?? observed[0];
      if (!resolvedTarget) return;
      const entry = {
        target: resolvedTarget,
        contentRect: {
          x: 0,
          y: 0,
          width: 320,
          height: 48,
          top: 0,
          left: 0,
          right: 320,
          bottom: 48,
          toJSON: () => ({}),
        },
        borderBoxSize: [],
        contentBoxSize: [],
        devicePixelContentBoxSize: [],
      } as unknown as ResizeObserverEntry;
      for (const cb of [...callbacks]) {
        const inst = [...observerInstances][0] ?? new StubResizeObserver(() => {});
        cb([entry], inst);
      }
    },
  };

  // 3. navigator.clipboard stub
  const writtenTexts: string[] = [];
  let shouldFailClipboard = false;
  let failNextClipboard = false;

  const clipboardImpl = {
    writeText: async (text: string): Promise<void> => {
      if (shouldFailClipboard || failNextClipboard) {
        failNextClipboard = false;
        throw new Error('Clipboard write denied');
      }
      writtenTexts.push(text);
    },
    readText: async (): Promise<string> => writtenTexts[writtenTexts.length - 1] ?? '',
  };

  Object.defineProperty(win.navigator, 'clipboard', {
    value: clipboardImpl,
    configurable: true,
    writable: true,
  });

  const clipboard: ClipboardStubController = {
    writtenTexts,
    setFailNext: (fail: boolean) => {
      failNextClipboard = fail;
    },
    setShouldFail: (fail: boolean) => {
      shouldFailClipboard = fail;
    },
  };

  // 4. Deterministic requestAnimationFrame / cancelAnimationFrame stub
  let nextRafId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();

  const stubRaf = (cb: FrameRequestCallback): number => {
    const id = nextRafId;
    nextRafId += 1;
    rafQueue.set(id, cb);
    return id;
  };
  const stubCancelRaf = (id: number): void => {
    rafQueue.delete(id);
  };

  Object.defineProperty(win, 'requestAnimationFrame', {
    value: stubRaf,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(win, 'cancelAnimationFrame', {
    value: stubCancelRaf,
    configurable: true,
    writable: true,
  });
  setGlobal('requestAnimationFrame', stubRaf);
  setGlobal('cancelAnimationFrame', stubCancelRaf);

  const animationFrame: AnimationFrameStubController = {
    pendingCount: () => rafQueue.size,
    flush: (timestamp = 16) => {
      const pending = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of pending) {
        cb(timestamp);
      }
    },
  };

  // 4b. Track window/globalThis timers (timeouts & intervals) so component timers never leak past teardown
  const pendingWinTimeouts = new Set<ReturnType<typeof setTimeout>>();
  const pendingWinIntervals = new Set<ReturnType<typeof setInterval>>();
  const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
  const nativeClearTimeout = globalThis.clearTimeout.bind(globalThis);
  const nativeSetInterval = globalThis.setInterval.bind(globalThis);
  const nativeClearInterval = globalThis.clearInterval.bind(globalThis);
  const trackedSetTimeout = ((
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ): ReturnType<typeof setTimeout> => {
    const id = nativeSetTimeout(() => {
      pendingWinTimeouts.delete(id);
      if (typeof handler === 'function') {
        (handler as (...fnArgs: unknown[]) => void)(...args);
      }
    }, timeout);
    pendingWinTimeouts.add(id);
    return id;
  }) as unknown as typeof window.setTimeout;
  const trackedClearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
    if (id !== undefined) {
      pendingWinTimeouts.delete(id);
      nativeClearTimeout(id);
    }
  }) as typeof window.clearTimeout;
  const trackedSetInterval = ((
    handler: TimerHandler,
    timeout?: number,
    ...args: unknown[]
  ): ReturnType<typeof setInterval> => {
    const id = nativeSetInterval(() => {
      if (typeof handler === 'function') {
        (handler as (...fnArgs: unknown[]) => void)(...args);
      }
    }, timeout);
    pendingWinIntervals.add(id);
    return id;
  }) as unknown as typeof window.setInterval;
  const trackedClearInterval = ((id?: ReturnType<typeof setInterval>) => {
    if (id !== undefined) {
      pendingWinIntervals.delete(id);
      nativeClearInterval(id);
    }
  }) as typeof window.clearInterval;

  Object.defineProperty(win, 'setTimeout', {
    value: trackedSetTimeout,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(win, 'clearTimeout', {
    value: trackedClearTimeout,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(win, 'setInterval', {
    value: trackedSetInterval,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(win, 'clearInterval', {
    value: trackedClearInterval,
    configurable: true,
    writable: true,
  });
  setGlobal('setTimeout', trackedSetTimeout);
  setGlobal('clearTimeout', trackedClearTimeout);
  setGlobal('setInterval', trackedSetInterval);
  setGlobal('clearInterval', trackedClearInterval);

  // 5. Deterministic offline fetch stub
  const fetchCalls: FetchStubCall[] = [];
  const routeOverrides: Array<{
    matcher: string | RegExp;
    body: unknown;
    status: number;
  }> = [];
  let customFetchHandler: FetchStubHandler | null = null;
  const defaultStatus = options.defaultFetchStatus ?? 200;

  const stubFetch: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = resolveFetchUrl(input);
    fetchCalls.push({ url, init });
    if (customFetchHandler) {
      const handled = await customFetchHandler(url, init);
      if (handled) return handled;
    }
    for (let i = routeOverrides.length - 1; i >= 0; i -= 1) {
      const route = routeOverrides[i];
      const matches =
        typeof route.matcher === 'string' ? url.includes(route.matcher) : route.matcher.test(url);
      if (matches) {
        return makeJsonResponse(route.body, route.status);
      }
    }
    return makeJsonResponse({}, defaultStatus);
  };

  Object.defineProperty(win, 'fetch', {
    value: stubFetch,
    configurable: true,
    writable: true,
  });
  setGlobal('fetch', stubFetch);

  const fetchStub: FetchStubController = {
    calls: fetchCalls,
    setHandler: (handler: FetchStubHandler) => {
      customFetchHandler = handler;
    },
    respondJson: (matcher, body, opts = {}) => {
      routeOverrides.push({
        matcher,
        body,
        status: opts.status ?? (opts.ok === false ? 500 : 200),
      });
    },
    reset: () => {
      fetchCalls.length = 0;
      routeOverrides.length = 0;
      customFetchHandler = null;
    },
  };

  // 6. Deterministic offline download stub (URL.createObjectURL / revokeObjectURL + a[download].click)
  const downloadEntries: CapturedDownload[] = [];
  const revokedUrls: string[] = [];
  const blobsByObjectUrl = new Map<string, Blob>();
  let nextBlobUrlId = 1;
  let shouldFailDownload = false;

  const origCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const origRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  const stubCreateObjectURL = (obj: Blob | MediaSource): string => {
    if (shouldFailDownload) {
      throw new Error('Object URL creation disabled by test stub');
    }
    const url = `blob:fm27-test/${nextBlobUrlId}`;
    nextBlobUrlId += 1;
    if (obj instanceof Blob) {
      blobsByObjectUrl.set(url, obj);
    }
    return url;
  };
  const stubRevokeObjectURL = (url: string): void => {
    revokedUrls.push(url);
  };
  Object.defineProperty(URL, 'createObjectURL', {
    value: stubCreateObjectURL,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: stubRevokeObjectURL,
    configurable: true,
    writable: true,
  });

  const anchorProto = win.HTMLAnchorElement.prototype;
  const origAnchorClick = anchorProto.click;
  Object.defineProperty(anchorProto, 'click', {
    value: function (this: HTMLAnchorElement) {
      if (this.download) {
        const href = this.getAttribute('href') ?? this.href ?? '';
        const blob = blobsByObjectUrl.get(href) ?? null;
        downloadEntries.push({
          filename: this.download,
          href,
          blob,
          readText: async () => (blob ? blob.text() : ''),
        });
        return;
      }
      if (typeof origAnchorClick === 'function') {
        origAnchorClick.call(this);
      }
    },
    configurable: true,
    writable: true,
  });

  const downloads: DownloadStubController = {
    entries: downloadEntries,
    revokedUrls,
    setShouldFail: (fail: boolean) => {
      shouldFailDownload = fail;
    },
    reset: () => {
      downloadEntries.length = 0;
      revokedUrls.length = 0;
      blobsByObjectUrl.clear();
      shouldFailDownload = false;
    },
  };

  let cleaned = false;
  const clearTrackedTimers = () => {
    rafQueue.clear();
    for (const id of pendingWinTimeouts) {
      nativeClearTimeout(id);
    }
    pendingWinTimeouts.clear();
    for (const id of pendingWinIntervals) {
      nativeClearInterval(id);
    }
    pendingWinIntervals.clear();
  };
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTrackedTimers();
    if (origCreateObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', origCreateObjectURL);
    } else {
      delete (URL as unknown as GlobalRecord).createObjectURL;
    }
    if (origRevokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectURL);
    } else {
      delete (URL as unknown as GlobalRecord).revokeObjectURL;
    }
    Object.defineProperty(anchorProto, 'click', {
      value: origAnchorClick,
      configurable: true,
      writable: true,
    });
    blobsByObjectUrl.clear();
    try {
      rtlCleanup();
    } catch {
      // ensure global teardown still runs even if RTL cleanup throws
    }
    clearTrackedTimers();
    try {
      win.localStorage?.clear();
      win.sessionStorage?.clear();
    } catch {
      // ignore storage teardown errors on restricted or closed windows
    }
    // Restore harness-level globals BEFORE env.cleanup() (LIFO order) so globals
    // also synced by hookTestHarness (e.g. requestAnimationFrame) revert to their
    // true pre-test descriptors instead of closed happy-dom methods.
    for (const [key, descriptor] of savedGlobals.entries()) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        delete (globalThis as GlobalRecord)[key];
      }
    }
    savedGlobals.clear();
    env.cleanup();
    if (!allowActWarnings) {
      console.error = origConsoleError;
      if (actWarnings.length > 0) {
        const details = actWarnings.map((warning, i) => `  ${i + 1}. ${warning}`).join('\n');
        throw new Error(
          `Unhandled React act(...) warning(s) detected during component test (${actWarnings.length}):\n${details}`,
        );
      }
    }
  };

  return {
    env,
    window: win,
    document: doc,
    matchMedia,
    resizeObserver,
    clipboard,
    animationFrame,
    fetchStub,
    downloads,
    cleanup,
    flushMicrotasks: env.flushMicrotasks,
  };
}

/**
 * Normalizes visible text or accessible names for WCAG 2.2 SC 2.5.3 Label in Name
 * comparisons (lowercase, punctuation collapsed to single spaces, `%` preserved).
 */
export function normalizeAccessibleText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isHiddenFromVisualTree(el: Element): boolean {
  if (el.getAttribute('aria-hidden') === 'true') return true;
  if (el.hasAttribute('hidden')) return true;
  if (el.classList.contains('sr-only')) return true;
  const htmlEl = el as HTMLElement;
  if (htmlEl.style?.display === 'none' || htmlEl.style?.visibility === 'hidden') return true;
  return false;
}

function isHiddenFromAccessibilityTree(el: Element): boolean {
  if (el.getAttribute('aria-hidden') === 'true') return true;
  if (el.hasAttribute('hidden')) return true;
  const htmlEl = el as HTMLElement;
  if (htmlEl.style?.display === 'none' || htmlEl.style?.visibility === 'hidden') return true;
  return false;
}

function collectElementText(root: Element, excludeVisuallyHidden: boolean): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const text = (node.textContent || '').trim();
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return;
    if (el !== root) {
      if (excludeVisuallyHidden ? isHiddenFromVisualTree(el) : isHiddenFromAccessibilityTree(el)) {
        return;
      }
    }
    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }
  };
  walk(root);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/** Extracts visible text presented inside an interactive element (excluding sr-only and aria-hidden). */
export function getVisibleElementText(element: Element): string {
  return collectElementText(element, true);
}

/**
 * Computes the accessible name of an interactive element following ARIA priority:
 * `aria-labelledby` -> `aria-label` -> accessible descendant text (including `sr-only`).
 */
export function getAccessibleName(element: Element): string {
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy && element.ownerDocument) {
    const resolved = labelledBy
      .split(/\s+/)
      .map((id) => element.ownerDocument?.getElementById(id)?.textContent || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (resolved) return resolved;
  }
  const ariaLabel = element.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
  return collectElementText(element, false);
}

export interface LabelInNameResult {
  visibleText: string;
  accessibleName: string;
  normalizedVisible: string;
  normalizedName: string;
}

/**
 * Asserts WCAG 2.2 SC 2.5.3 (Label in Name): when an interactive element displays
 * visible text, its accessible name must contain the normalized visible text.
 * Single-character labels (such as `W`, `D`, `L`) are matched on word boundaries
 * so incidental letters inside unrelated words do not false-pass.
 */
export function assertLabelInName(
  element: Element,
  options: { requirePrefix?: boolean } = {},
): LabelInNameResult {
  const visibleText = getVisibleElementText(element);
  const accessibleName = getAccessibleName(element);
  const normalizedVisible = normalizeAccessibleText(visibleText);
  const normalizedName = normalizeAccessibleText(accessibleName);

  if (!normalizedVisible) {
    return { visibleText, accessibleName, normalizedVisible, normalizedName };
  }

  const escaped = normalizedVisible.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = options.requirePrefix
    ? normalizedVisible.length === 1
      ? new RegExp(`^${escaped}(?:\\s|$)`).test(normalizedName)
      : normalizedName.startsWith(normalizedVisible)
    : normalizedVisible.length === 1
      ? new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(normalizedName)
      : normalizedName.includes(normalizedVisible);

  if (!matches) {
    throw new Error(
      `WCAG 2.2 SC 2.5.3 Label in Name violation on <${element.tagName.toLowerCase()}>: ` +
        `visible text "${visibleText}" (normalized "${normalizedVisible}") is not ${
          options.requirePrefix ? 'at the start of' : 'contained in'
        } accessible name "${accessibleName}" (normalized "${normalizedName}").`,
    );
  }

  return { visibleText, accessibleName, normalizedVisible, normalizedName };
}
