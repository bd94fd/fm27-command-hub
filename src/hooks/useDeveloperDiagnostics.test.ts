import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import {
  resetDeveloperDiagnosticsSessionForTests,
  setDeveloperDiagnosticsEnabled,
} from '../utils/developerDiagnostics.ts';
import { useDeveloperDiagnostics } from './useDeveloperDiagnostics.ts';

test('R641: useDeveloperDiagnostics defaults to false, updates reactively on runtime toggles, and returns false on SSR', (t) => {
  resetDeveloperDiagnosticsSessionForTests();
  t.after(() => {
    resetDeveloperDiagnosticsSessionForTests();
  });

  function ServerProbe() {
    const enabled = useDeveloperDiagnostics();
    return React.createElement('span', null, enabled ? 'on' : 'off');
  }
  assert.equal(renderToStaticMarkup(React.createElement(ServerProbe)), '<span>off</span>');

  const env = createDomTestEnv({ url: 'https://fm27.test/' });
  t.after(env.cleanup);

  const { result, unmount, act } = renderHook(() => useDeveloperDiagnostics(), { env });
  t.after(unmount);

  assert.equal(result.current, false);

  act(() => {
    setDeveloperDiagnosticsEnabled(true);
  });
  assert.equal(result.current, true);

  act(() => {
    setDeveloperDiagnosticsEnabled(false);
  });
  assert.equal(result.current, false);
});
