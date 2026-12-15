import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COMPACT_SHELL_MEDIA_QUERY,
  DESKTOP_SHELL_MIN_WIDTH,
  MOBILE_MD_MAX_WIDTH,
  MOBILE_SM_MAX_WIDTH,
  isCompactTouchViewport,
  mediaQueryForBreakpoint,
} from '../utils/viewportBreakpoints.ts';
import {
  getMediaQuerySnapshot,
  subscribeToMediaQuery,
} from './useIsMobileViewport.ts';

test('mediaQueryForBreakpoint returns exact queries for sm, md, and compact', () => {
  assert.equal(
    mediaQueryForBreakpoint('sm'),
    `(max-width: ${MOBILE_SM_MAX_WIDTH}px)`
  );
  assert.equal(
    mediaQueryForBreakpoint('md'),
    `(max-width: ${MOBILE_MD_MAX_WIDTH}px)`
  );
  assert.equal(mediaQueryForBreakpoint('compact'), COMPACT_SHELL_MEDIA_QUERY);
});

test('isCompactTouchViewport classifies portrait phones, landscape phones, portrait tablets, and desktop accurately', () => {
  const makeWin = (
    innerWidth: number,
    innerHeight: number,
    coarse: boolean
  ) => ({
    innerWidth,
    innerHeight,
    matchMedia: (query: string) => ({
      matches:
        query === COMPACT_SHELL_MEDIA_QUERY
          ? innerWidth < DESKTOP_SHELL_MIN_WIDTH ||
            (coarse && innerHeight <= 500)
          : query === '(pointer: coarse)'
            ? coarse
            : false,
    }),
  });

  // Portrait phone (390x844) -> compact
  assert.equal(isCompactTouchViewport(makeWin(390, 844, true)), true);
  // Landscape phone (844x390) -> compact
  assert.equal(isCompactTouchViewport(makeWin(844, 390, true)), true);
  // Portrait tablet (768x1024) -> compact
  assert.equal(isCompactTouchViewport(makeWin(768, 1024, true)), true);
  // Wide coarse-pointer short landscape phone (1080x450) -> compact
  assert.equal(isCompactTouchViewport(makeWin(1080, 450, true)), true);
  // Desktop 1024x800 with fine pointer -> desktop
  assert.equal(isCompactTouchViewport(makeWin(1024, 800, false)), false);
  // Desktop 1280x800 with fine pointer -> desktop
  assert.equal(isCompactTouchViewport(makeWin(1280, 800, false)), false);
  // SSR / null window -> desktop fallback (false)
  assert.equal(isCompactTouchViewport(null), false);
});

test('isCompactTouchViewport falls back to innerWidth/innerHeight when matchMedia is unavailable', () => {
  assert.equal(
    isCompactTouchViewport({ innerWidth: 768, innerHeight: 1024 }),
    true
  );
  assert.equal(
    isCompactTouchViewport({ innerWidth: 1280, innerHeight: 800 }),
    false
  );
});

test('getMediaQuerySnapshot and subscribeToMediaQuery handle matchMedia changes and legacy listeners', () => {
  const listeners = new Set<() => void>();
  let matches = true;

  const mockWin = {
    matchMedia: () => ({
      get matches() {
        return matches;
      },
      addEventListener: (_type: string, cb: () => void) => {
        listeners.add(cb);
      },
      removeEventListener: (_type: string, cb: () => void) => {
        listeners.delete(cb);
      },
    }),
  } as unknown as Pick<Window, 'matchMedia'>;

  assert.equal(getMediaQuerySnapshot('(max-width: 767px)', mockWin), true);
  let calls = 0;
  const unsub = subscribeToMediaQuery(
    '(max-width: 767px)',
    () => {
      calls += 1;
    },
    mockWin
  );
  matches = false;
  for (const cb of listeners) cb();
  assert.equal(calls, 1);
  assert.equal(getMediaQuerySnapshot('(max-width: 767px)', mockWin), false);
  unsub();
  assert.equal(listeners.size, 0);

  // Legacy addListener / removeListener fallback
  const legacyListeners = new Set<() => void>();
  const legacyWin = {
    matchMedia: () => ({
      matches: false,
      addListener: (cb: () => void) => legacyListeners.add(cb),
      removeListener: (cb: () => void) => legacyListeners.delete(cb),
    }),
  } as unknown as Pick<Window, 'matchMedia'>;
  const unsubLegacy = subscribeToMediaQuery(
    '(max-width: 767px)',
    () => {
      calls += 1;
    },
    legacyWin
  );
  assert.equal(legacyListeners.size, 1);
  unsubLegacy();
  assert.equal(legacyListeners.size, 0);

  // Null / SSR fallback
  assert.equal(getMediaQuerySnapshot('(max-width: 767px)', null), false);
  const noopUnsub = subscribeToMediaQuery('(max-width: 767px)', () => {}, null);
  assert.doesNotThrow(() => noopUnsub());
});
