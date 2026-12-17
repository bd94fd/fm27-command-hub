/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reusable `happy-dom` + `react-dom/client` React hook test harness.
 * Scopes all `globalThis` assignments per test and restores original property
 * descriptors on teardown so `--experimental-test-isolation=none` stays leak-free.
 */

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window as HappyDomWindow } from 'happy-dom';

type GlobalRecord = Record<string, unknown>;

export interface DomTestEnvOptions {
  url?: string;
  width?: number;
  height?: number;
  userAgent?: string;
  onLine?: boolean;
}

export interface VisualViewportStub extends EventTarget {
  width: number;
  height: number;
  offsetLeft: number;
  offsetTop: number;
  pageLeft: number;
  pageTop: number;
  scale: number;
  setSize: (width: number, height: number) => void;
  dispatch: (type: 'resize' | 'scroll') => void;
}

export interface MatchMediaStubController {
  setMatches: (matcher: (query: string) => boolean) => void;
  triggerChange: (query: string, matches: boolean) => void;
}

export interface ServiceWorkerStubController {
  serviceWorker: EventTarget & {
    controller: ServiceWorker | null;
    getRegistration: () => Promise<ServiceWorkerRegistration | undefined>;
    ready: Promise<ServiceWorkerRegistration>;
  };
  setController: (controller: ServiceWorker | null) => void;
  dispatchControllerChange: () => void;
}

export interface LaunchFileHandleLike {
  getFile: () => Promise<File>;
}

export interface LaunchQueueStubController {
  dispatchFiles: (handles: LaunchFileHandleLike[]) => void;
}

export interface DomTestEnv {
  window: Window & typeof globalThis;
  document: Document;
  cleanup: () => void;
  registerCleanup: (fn: () => void) => void;
  stubVisualViewport: (initial?: { width?: number; height?: number }) => VisualViewportStub;
  stubMatchMedia: (matcher: (query: string) => boolean) => MatchMediaStubController;
  stubServiceWorker: (options?: {
    controller?: ServiceWorker | null;
    registration?: ServiceWorkerRegistration | undefined;
    readyRegistration?: ServiceWorkerRegistration;
    getRegistration?: () => Promise<ServiceWorkerRegistration | undefined>;
  }) => ServiceWorkerStubController;
  stubLaunchQueue: () => LaunchQueueStubController;
  flushMicrotasks: (turns?: number) => Promise<void>;
}

const GLOBAL_KEYS_TO_SYNC = [
  'window',
  'document',
  'navigator',
  'history',
  'location',
  'localStorage',
  'HTMLElement',
  'HTMLInputElement',
  'Element',
  'Node',
  'CustomEvent',
  'KeyboardEvent',
  'PopStateEvent',
  'MouseEvent',
  'FileReader',
  'Image',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
  'matchMedia',
] as const;

function defineGlobalProperty(key: string, value: unknown): void {
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
    enumerable: true,
  });
}

function restoreGlobalProperty(key: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(globalThis, key, descriptor);
  } else {
    delete (globalThis as GlobalRecord)[key];
  }
}

export function createDomTestEnv(options: DomTestEnvOptions = {}): DomTestEnv {
  const width = options.width ?? 1280;
  const height = options.height ?? 800;
  const url = options.url ?? 'https://fm27.test/';

  const happyWindow = new HappyDomWindow({ url, width, height });
  const win = happyWindow as unknown as Window & typeof globalThis;
  const doc = win.document;

  if (options.userAgent !== undefined) {
    Object.defineProperty(win.navigator, 'userAgent', {
      value: options.userAgent,
      configurable: true,
    });
  }
  if (options.onLine !== undefined) {
    Object.defineProperty(win.navigator, 'onLine', {
      value: options.onLine,
      configurable: true,
    });
  }

  const savedDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const recordAndSet = (key: string, value: unknown) => {
    if (!savedDescriptors.has(key)) {
      savedDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    defineGlobalProperty(key, value);
  };

  const applyGlobals = () => {
    recordAndSet('IS_REACT_ACT_ENVIRONMENT', true);
    for (const key of GLOBAL_KEYS_TO_SYNC) {
      const winRecord = win as unknown as GlobalRecord;
      if (key === 'window') {
        recordAndSet('window', win);
      } else if (key in winRecord && winRecord[key] !== undefined) {
        recordAndSet(key, winRecord[key]);
      }
    }
  };
  applyGlobals();

  const extraCleanups: Array<() => void> = [];
  const registerCleanup = (fn: () => void) => {
    extraCleanups.push(fn);
  };

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (extraCleanups.length > 0) {
      applyGlobals();
    }
    while (extraCleanups.length > 0) {
      const fn = extraCleanups.pop();
      try {
        fn?.();
      } catch {
        // continue tearing down remaining hooks and globals
      }
    }
    try {
      happyWindow.happyDOM.abort();
      happyWindow.close();
    } catch {
      // ignore teardown errors on already-closed window
    }
    for (const [key, descriptor] of savedDescriptors.entries()) {
      restoreGlobalProperty(key, descriptor);
    }
    savedDescriptors.clear();
  };

  const stubVisualViewport = (initial?: {
    width?: number;
    height?: number;
  }): VisualViewportStub => {
    const target = new win.EventTarget() as VisualViewportStub;
    target.width = initial?.width ?? win.innerWidth;
    target.height = initial?.height ?? win.innerHeight;
    target.offsetLeft = 0;
    target.offsetTop = 0;
    target.pageLeft = 0;
    target.pageTop = 0;
    target.scale = 1;
    target.setSize = (nextWidth: number, nextHeight: number) => {
      target.width = nextWidth;
      target.height = nextHeight;
    };
    target.dispatch = (type: 'resize' | 'scroll') => {
      target.dispatchEvent(new win.Event(type));
    };
    Object.defineProperty(win, 'visualViewport', {
      value: target,
      configurable: true,
      writable: true,
    });
    return target;
  };

  const stubMatchMedia = (initialMatcher: (query: string) => boolean): MatchMediaStubController => {
    let currentMatcher = initialMatcher;
    const listenersByQuery = new Map<string, Set<(event: MediaQueryListEvent) => void>>();

    const matchMediaImpl = (query: string): MediaQueryList => {
      const listeners = listenersByQuery.get(query) ?? new Set();
      listenersByQuery.set(query, listeners);
      const mql: MediaQueryList = {
        get matches() {
          return currentMatcher(query);
        },
        media: query,
        onchange: null,
        addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
          if (type !== 'change') return;
          if (typeof listener === 'function') {
            listeners.add(listener as (event: MediaQueryListEvent) => void);
          }
        },
        removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
          if (type !== 'change') return;
          if (typeof listener === 'function') {
            listeners.delete(listener as (event: MediaQueryListEvent) => void);
          }
        },
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => true,
      };
      return mql;
    };

    Object.defineProperty(win, 'matchMedia', {
      value: matchMediaImpl,
      configurable: true,
      writable: true,
    });
    recordAndSet('matchMedia', matchMediaImpl);

    return {
      setMatches: (matcher) => {
        currentMatcher = matcher;
      },
      triggerChange: (query, matches) => {
        const listeners = listenersByQuery.get(query);
        if (!listeners) return;
        const event = { matches, media: query } as MediaQueryListEvent;
        for (const listener of [...listeners]) {
          listener(event);
        }
      },
    };
  };

  const stubServiceWorker = (
    swOptions: {
      controller?: ServiceWorker | null;
      registration?: ServiceWorkerRegistration | undefined;
      readyRegistration?: ServiceWorkerRegistration;
      getRegistration?: () => Promise<ServiceWorkerRegistration | undefined>;
    } = {},
  ): ServiceWorkerStubController => {
    const swTarget = new win.EventTarget() as EventTarget & {
      controller: ServiceWorker | null;
      getRegistration: () => Promise<ServiceWorkerRegistration | undefined>;
      ready: Promise<ServiceWorkerRegistration>;
    };
    swTarget.controller = swOptions.controller ?? null;
    swTarget.getRegistration = swOptions.getRegistration ?? (async () => swOptions.registration);
    swTarget.ready = swOptions.readyRegistration
      ? Promise.resolve(swOptions.readyRegistration)
      : new Promise<ServiceWorkerRegistration>(() => {});

    Object.defineProperty(win.navigator, 'serviceWorker', {
      value: swTarget,
      configurable: true,
      writable: true,
    });

    return {
      serviceWorker: swTarget,
      setController: (controller) => {
        swTarget.controller = controller;
      },
      dispatchControllerChange: () => {
        swTarget.dispatchEvent(new win.Event('controllerchange'));
      },
    };
  };

  const stubLaunchQueue = (): LaunchQueueStubController => {
    let consumer: ((params: { files?: LaunchFileHandleLike[] }) => void) | null = null;
    Object.defineProperty(win, 'launchQueue', {
      value: {
        setConsumer: (fn: (params: { files?: LaunchFileHandleLike[] }) => void) => {
          consumer = fn;
        },
      },
      configurable: true,
      writable: true,
    });
    return {
      dispatchFiles: (handles) => {
        consumer?.({ files: handles });
      },
    };
  };

  const flushMicrotasks = async (turns = 4): Promise<void> => {
    for (let i = 0; i < turns; i += 1) {
      await Promise.resolve();
    }
  };

  return {
    window: win,
    document: doc,
    cleanup,
    registerCleanup,
    stubVisualViewport,
    stubMatchMedia,
    stubServiceWorker,
    stubLaunchQueue,
    flushMicrotasks,
  };
}

export interface RenderHookOptions<TProps> {
  initialProps?: TProps;
  env?: DomTestEnv;
  dom?: DomTestEnvOptions;
}

export interface RenderHookResult<TResult, TProps> {
  result: { current: TResult };
  rerender: (nextProps: TProps) => void;
  unmount: () => void;
  act: typeof act;
  env: DomTestEnv;
}

export function renderHook<TResult, TProps = undefined>(
  useHook: (props: TProps) => TResult,
  options: RenderHookOptions<TProps> = {},
): RenderHookResult<TResult, TProps> {
  const ownsEnv = !options.env;
  const env = options.env ?? createDomTestEnv(options.dom);
  const container = env.document.createElement('div');
  env.document.body.appendChild(container);

  const result: { current: TResult } = { current: undefined as unknown as TResult };
  let currentProps = options.initialProps as TProps;

  function TestHarness({ hookProps }: { hookProps: TProps }): ReactElement | null {
    result.current = useHook(hookProps);
    return null;
  }

  let root: Root | null = null;
  act(() => {
    root = createRoot(container);
    root.render(createElement(TestHarness, { hookProps: currentProps }));
  });

  const rerender = (nextProps: TProps) => {
    currentProps = nextProps;
    act(() => {
      root?.render(createElement(TestHarness, { hookProps: currentProps }));
    });
  };

  let unmounted = false;
  const unmount = () => {
    if (unmounted) return;
    unmounted = true;
    try {
      defineGlobalProperty('window', env.window);
      defineGlobalProperty('document', env.document);
      defineGlobalProperty('navigator', env.window.navigator);
      defineGlobalProperty('IS_REACT_ACT_ENVIRONMENT', true);
      act(() => {
        root?.unmount();
      });
    } finally {
      container.remove();
      if (ownsEnv) {
        env.cleanup();
      }
    }
  };

  if (!ownsEnv) {
    env.registerCleanup(unmount);
  }

  return { result, rerender, unmount, act, env };
}
