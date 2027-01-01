import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import { type NavSection, useSectionHistory, useSheetHistory } from './useHistoryNavigation.ts';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('MobileSheetFrame and App both register history layers', () => {
  const frame = readSrc('src/components/MobileSheetFrame.tsx');
  const overlays = readSrc('src/hooks/useOverlayState.ts');
  const app = readSrc('src/CommandHubApp.tsx');
  const nav = readSrc('src/hooks/useAppNavigation.ts');
  const hook = readSrc('src/hooks/useHistoryNavigation.ts');

  assert.match(frame, /useSheetHistory\(isOpen,\s*\(\)\s*=>\s*handleDismiss\('browser_back'\)\)/);
  assert.match(nav, /useSectionHistory\(navSection/);
  // The overlays that are not sheet-frame based keep their Back entries in the
  // overlay hook, which the shell calls.
  assert.match(overlays, /useSheetHistory\(showMoreSheet/);
  assert.match(overlays, /useSheetHistory\(showKnowledgeBase/);
  assert.match(overlays, /useSheetHistory\(calibrationLabOpen/);
  assert.match(app, /useOverlayState\(\)/);
  assert.match(hook, /addEventListener\('popstate'/);
  assert.match(hook, /history\.pushState/);
  assert.match(hook, /history\.back\(\)/);
  assert.doesNotMatch(app, /cleanUrl/);
});

test('a panel change reaches history through the navigation hook, not through the component', () => {
  const app = readSrc('src/CommandHubApp.tsx');
  const nav = readSrc('src/hooks/useAppNavigation.ts');
  const hub = readSrc('src/components/AutoSyncWorkspace.tsx');
  const tactics = readSrc('src/components/TacticalWarRoom.tsx');

  assert.match(app, /onPanelChange=\{handleHubPanelChange\}/);
  assert.match(app, /onSubTabChange=\{handleTacticsSubTabChange\}/);
  assert.match(nav, /pushSection\(\{ tab: 'sync', panel \}\)/);
  assert.match(nav, /pushSection\(\{ tab: 'tactics', panel \}\)/);
  assert.match(hub, /onPanelChange\?\.\(VIEW_TO_HUB_PANEL\[view\]\)/);
  assert.match(tactics, /onSubTabChange\?\.\(next\)/);
});

test('the section in the address bar is restored when the user presses Back', () => {
  const nav = readSrc('src/hooks/useAppNavigation.ts');
  assert.match(nav, /useSectionHistory\(navSection, \(next\) =>/);
  assert.match(nav, /if \(tab === 'sync' && panel\)\s+setHubPanelState/);
  assert.match(nav, /if \(tab === 'tactics' && panel\) setTacticsSubTabState/);
});

test('a first load reads the tab and panel from the URL before rendering', () => {
  const nav = readSrc('src/hooks/useAppNavigation.ts');
  assert.match(nav, /parseNavigationParams\(search\)/);
  assert.match(nav, /parsePwaLaunchParams\(search\)\.initialTab/);
  assert.match(nav, /useState<HubPanel>/);
  assert.match(nav, /useState<TacticsPanel>/);
});

test('useSheetHistory defers history.back() so sheet-to-sheet transitions (e.g. menu -> Knowledge Base) stay open (R80 / BUG-006)', () => {
  const hook = readSrc('src/hooks/useHistoryNavigation.ts');
  assert.match(
    hook,
    /queueMicrotask\(\(\) => \{[\s\S]*readHistoryState\(\)\[SHEET_STATE_KEY\] === layerId[\s\S]*window\.history\.back\(\)/,
  );
});

test('runtime: useSheetHistory pushes entry, closes on popstate, and defers history.back() across sheet-to-sheet transitions', async (t) => {
  const env = createDomTestEnv({ url: 'https://fm27.test/?tab=sync' });
  t.after(env.cleanup);

  let backCalls = 0;
  env.window.history.back = () => {
    backCalls += 1;
  };

  let closeA = 0;
  let closeB = 0;

  const { rerender, unmount, act } = renderHook(
    (props: { openA: boolean; openB: boolean }) => {
      useSheetHistory(props.openA, () => {
        closeA += 1;
      });
      useSheetHistory(props.openB, () => {
        closeB += 1;
      });
      return null;
    },
    { env, initialProps: { openA: false, openB: false } },
  );
  t.after(unmount);

  // Opening sheet A pushes its layer ID
  rerender({ openA: true, openB: false });
  const layerA = (env.window.history.state as Record<string, unknown> | null)?.__fm27Sheet;
  assert.equal(typeof layerA, 'string');

  // popstate with same layer ID does NOT close A
  act(() => {
    env.window.dispatchEvent(
      new env.window.PopStateEvent('popstate', { state: { __fm27Sheet: layerA } }),
    );
  });
  assert.equal(closeA, 0);

  // popstate with different state closes A
  act(() => {
    env.window.dispatchEvent(new env.window.PopStateEvent('popstate', { state: {} }));
  });
  assert.equal(closeA, 1);

  // Sheet-to-sheet transition: closing A and opening B in the same render must NOT call history.back()
  rerender({ openA: false, openB: true });
  await env.flushMicrotasks(4);
  assert.equal(backCalls, 0);
  const layerB = (env.window.history.state as Record<string, unknown> | null)?.__fm27Sheet;
  assert.equal(typeof layerB, 'string');
  assert.notEqual(layerB, layerA);

  // Closing B alone triggers deferred history.back() on microtask
  rerender({ openA: false, openB: false });
  assert.equal(backCalls, 0);
  await env.flushMicrotasks(4);
  assert.equal(backCalls, 1);
  assert.equal(closeB, 0);
});

test('runtime: useSectionHistory syncs URL, pushes/replaces entries, handles popstate, and cleans up', (t) => {
  const env = createDomTestEnv({ url: 'https://fm27.test/' });
  t.after(env.cleanup);

  let pushCount = 0;
  let replaceCount = 0;
  const origPush = env.window.history.pushState.bind(env.window.history);
  const origReplace = env.window.history.replaceState.bind(env.window.history);
  env.window.history.pushState = (data, unused, url) => {
    pushCount += 1;
    origPush(data, unused, url);
  };
  env.window.history.replaceState = (data, unused, url) => {
    replaceCount += 1;
    origReplace(data, unused, url);
  };

  const popped: NavSection[] = [];
  const { result, rerender, unmount, act } = renderHook(
    (section: NavSection) =>
      useSectionHistory(section, (next) => {
        popped.push(next);
      }),
    { env, initialProps: { tab: 'sync', panel: 'analyst', mobileHome: true } as NavSection },
  );
  t.after(unmount);

  // Initial mount replaces current entry
  assert.equal(replaceCount, 1);
  assert.equal(pushCount, 0);

  // pushSection skips identical section, pushes distinct section
  act(() => {
    result.current.pushSection({ tab: 'sync', panel: 'analyst', mobileHome: true });
  });
  assert.equal(pushCount, 0);

  act(() => {
    result.current.pushSection({ tab: 'squad', panel: null, mobileHome: false });
  });
  assert.equal(pushCount, 1);
  assert.match(env.window.location.search, /tab=squad/);

  // replaceSection updates current entry without pushing
  act(() => {
    result.current.replaceSection({ tab: 'tactics', panel: 'prep', mobileHome: false });
  });
  assert.equal(replaceCount, 2);
  assert.match(env.window.location.search, /tab=tactics/);

  // Programmatic prop change replaces entry
  rerender({ tab: 'matches', panel: null, mobileHome: false });
  assert.equal(replaceCount, 3);

  // popstate with valid state calls onPop; invalid or identical state is ignored
  act(() => {
    env.window.dispatchEvent(new env.window.PopStateEvent('popstate', { state: null }));
    env.window.dispatchEvent(
      new env.window.PopStateEvent('popstate', {
        state: { __fm27Tab: 'matches', __fm27Panel: null, __fm27MobileHome: false },
      }),
    );
    env.window.dispatchEvent(
      new env.window.PopStateEvent('popstate', {
        state: { __fm27Tab: 'sync', __fm27Panel: 'finances', __fm27MobileHome: false },
      }),
    );
  });
  assert.deepEqual(popped, [{ tab: 'sync', panel: 'finances', mobileHome: false }]);

  // Cleanup removes popstate listener
  unmount();
  env.window.dispatchEvent(
    new env.window.PopStateEvent('popstate', {
      state: { __fm27Tab: 'staff', __fm27Panel: null, __fm27MobileHome: false },
    }),
  );
  assert.equal(popped.length, 1);
});
