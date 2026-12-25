import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  isShareLinkSession,
  parseShareToken,
  readCurrentShareToken,
  stripShareParam,
} from './useShareSummary.ts';

test('parseShareToken keeps a trimmed token and ignores an empty one', () => {
  assert.equal(parseShareToken(''), null);
  assert.equal(parseShareToken('?tab=squad'), null);
  assert.equal(parseShareToken('?share='), null);
  assert.equal(parseShareToken('?share=%20%20'), null);
  assert.equal(parseShareToken('?share=abc123'), 'abc123');
  assert.equal(parseShareToken('?share=%20abc123%20'), 'abc123');
});

test('readCurrentShareToken and isShareLinkSession inspect window.location.search safely', () => {
  const originalWindow = globalThis.window;
  try {
    Reflect.deleteProperty(globalThis, 'window');
    assert.equal(readCurrentShareToken(), null);
    assert.equal(isShareLinkSession(), false);

    Object.defineProperty(globalThis, 'window', {
      value: { location: { search: '?tab=squad' } },
      configurable: true,
      writable: true,
    });
    assert.equal(readCurrentShareToken(), null);
    assert.equal(isShareLinkSession(), false);

    Object.defineProperty(globalThis, 'window', {
      value: { location: { search: '?share=%20v2token%20' } },
      configurable: true,
      writable: true,
    });
    assert.equal(readCurrentShareToken(), 'v2token');
    assert.equal(isShareLinkSession(), true);
  } finally {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('stripShareParam returns the owner view of the same page', () => {
  assert.equal(stripShareParam('https://hub.test/?share=abc&tab=squad'), '/?tab=squad');
  assert.equal(stripShareParam('https://hub.test/tactics?share=abc#pitch'), '/tactics#pitch');
  assert.equal(stripShareParam('https://hub.test/'), '/');
});

test('R242: openOwnHub strips ?share= via replaceState and clears state without reloading', () => {
  const source = readFileSync(new URL('./useShareSummary.ts', import.meta.url), 'utf8');
  assert.match(source, /useState<string \| null>/);
  assert.match(source, /setShareToken\(null\)/);
  assert.match(source, /window\.history\.replaceState\(\{\},\s*'',\s*stripShareParam\(/);
  assert.doesNotMatch(source, /window\.location\.reload\s*\(/);
});
