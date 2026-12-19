import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createBooleanPreferenceChannel, createLazySubscription } from './preferenceChannel';

describe('preferenceChannel', () => {
  test('createBooleanPreferenceChannel subscribes, notifies, unsubscribes, and clears listeners', () => {
    const channel = createBooleanPreferenceChannel('fm27-test-preference');
    const calls: string[] = [];

    const unsubA = channel.subscribe(() => calls.push('a'));
    channel.subscribe(() => calls.push('b'));

    channel.notify();
    assert.deepEqual(calls, ['a', 'b']);

    unsubA();
    channel.notify();
    assert.deepEqual(calls, ['a', 'b', 'b']);

    channel.clear();
    channel.notify();
    assert.deepEqual(calls, ['a', 'b', 'b']);
  });

  test('emit notifies listeners before dispatching a CustomEvent and notify does not dispatch', () => {
    const channel = createBooleanPreferenceChannel('fm27-test-emit-event');
    const originalWindow = globalThis.window;
    const originalCustomEvent = globalThis.CustomEvent;
    const events: Array<{ type: string; detail: unknown }> = [];
    const order: string[] = [];

    try {
      class MockCustomEvent {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      }

      Object.defineProperty(globalThis, 'CustomEvent', {
        configurable: true,
        writable: true,
        value: MockCustomEvent,
      });
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: {
          dispatchEvent(event: { type: string; detail: unknown }) {
            order.push('event');
            events.push({ type: event.type, detail: event.detail });
            return true;
          },
        },
      });

      channel.subscribe(() => {
        order.push('listener');
      });

      channel.notify();
      assert.deepEqual(order, ['listener']);
      assert.equal(events.length, 0);

      channel.emit(true);
      assert.deepEqual(order, ['listener', 'listener', 'event']);
      assert.deepEqual(events, [{ type: 'fm27-test-emit-event', detail: { enabled: true } }]);

      channel.emit(false);
      assert.deepEqual(events[1], { type: 'fm27-test-emit-event', detail: { enabled: false } });
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: originalWindow,
      });
      Object.defineProperty(globalThis, 'CustomEvent', {
        configurable: true,
        writable: true,
        value: originalCustomEvent,
      });
    }
  });

  test('emit safely skips CustomEvent dispatch when window or CustomEvent is unavailable', () => {
    const channel = createBooleanPreferenceChannel('fm27-test-no-window');
    const originalWindow = globalThis.window;
    let listenerCalls = 0;

    try {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: undefined,
      });

      channel.subscribe(() => {
        listenerCalls += 1;
      });

      assert.doesNotThrow(() => channel.emit(true));
      assert.equal(listenerCalls, 1);
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: originalWindow,
      });
    }
  });

  test('createLazySubscription is idempotent on ensure and cleans up cleanly on reset', () => {
    let subscribeCalls = 0;
    let unsubscribeCalls = 0;

    const lazy = createLazySubscription(() => {
      subscribeCalls += 1;
      return () => {
        unsubscribeCalls += 1;
      };
    });

    // Reset before ensure is a safe no-op
    lazy.reset();
    assert.equal(subscribeCalls, 0);
    assert.equal(unsubscribeCalls, 0);

    lazy.ensure();
    lazy.ensure();
    assert.equal(subscribeCalls, 1);
    assert.equal(unsubscribeCalls, 0);

    lazy.reset();
    assert.equal(unsubscribeCalls, 1);

    // Second reset is a no-op; subsequent ensure subscribes again
    lazy.reset();
    assert.equal(unsubscribeCalls, 1);

    lazy.ensure();
    assert.equal(subscribeCalls, 2);
    lazy.reset();
    assert.equal(unsubscribeCalls, 2);
  });
});
