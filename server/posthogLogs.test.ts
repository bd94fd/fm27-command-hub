import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { SeverityNumber } from '@opentelemetry/api-logs';
import {
  configurePostHogLogsForTests,
  emitPostHogLog,
  resetPostHogLogsForTests,
  shutdownPostHogLogs,
  type PostHogLogRecord,
} from './posthogLogs.ts';

describe('posthogLogs', () => {
  afterEach(() => {
    resetPostHogLogsForTests();
  });

  test('emitPostHogLog and shutdownPostHogLogs are safe no-ops when env vars are unset', async () => {
    let created = 0;
    configurePostHogLogsForTests({
      env: {},
      createProvider: () => {
        created += 1;
        return {
          getLogger: () => ({ emit: () => {} }),
          shutdown: async () => {},
        };
      },
    });

    emitPostHogLog('info', 'FM27 Command Hub server started', { port: 3000 });
    await shutdownPostHogLogs();
    assert.equal(created, 0);
  });

  test('emitPostHogLog initializes lazily, maps severities, and flushes on shutdown', async () => {
    const createdOptions: Array<{ token: string; host: string; environment: string }> = [];
    const records: PostHogLogRecord[] = [];
    let shutdownCalls = 0;

    configurePostHogLogsForTests({
      env: {
        VITE_POSTHOG_KEY: ' phc_logs_key ',
        VITE_POSTHOG_HOST: ' https://eu.i.posthog.com ',
        NODE_ENV: 'production',
      },
      createProvider: (options) => {
        createdOptions.push(options);
        return {
          getLogger: () => ({
            emit: (record) => {
              records.push(record);
            },
          }),
          shutdown: async () => {
            shutdownCalls += 1;
          },
        };
      },
    });

    emitPostHogLog('info', 'FM27 Command Hub server started', {
      port: 8080,
      node_env: 'production',
      hub_access_token_required: true,
    });
    emitPostHogLog('warn', 'Slow shutdown warning');
    emitPostHogLog('error', 'Server failure', { code: 500 });
    emitPostHogLog('debug', 'Verbose trace');

    assert.deepEqual(createdOptions, [
      {
        token: 'phc_logs_key',
        host: 'https://eu.i.posthog.com',
        environment: 'production',
      },
    ]);
    assert.equal(records.length, 4);
    assert.deepEqual(records[0], {
      severityNumber: SeverityNumber.INFO,
      severityText: 'INFO',
      body: 'FM27 Command Hub server started',
      attributes: {
        port: 8080,
        node_env: 'production',
        hub_access_token_required: true,
      },
    });
    assert.equal(records[1].severityNumber, SeverityNumber.WARN);
    assert.equal(records[2].severityNumber, SeverityNumber.ERROR);
    assert.equal(records[3].severityNumber, SeverityNumber.DEBUG);

    await shutdownPostHogLogs();
    await shutdownPostHogLogs();
    assert.equal(shutdownCalls, 1);
  });

  test('emitPostHogLog and shutdownPostHogLogs swallow provider and emitter failures', async () => {
    configurePostHogLogsForTests({
      env: {
        POSTHOG_API_KEY: 'phc_server_key',
        POSTHOG_HOST: 'https://eu.i.posthog.com',
      },
      createProvider: () => ({
        getLogger: () => ({
          emit: () => {
            throw new Error('emit boom');
          },
        }),
        shutdown: async () => {
          throw new Error('shutdown boom');
        },
      }),
    });

    assert.doesNotThrow(() => emitPostHogLog('info', 'Test message'));
    await assert.doesNotReject(() => shutdownPostHogLogs(50));

    // Provider construction failure is also swallowed
    configurePostHogLogsForTests({
      env: {
        VITE_POSTHOG_KEY: 'phc_key',
        VITE_POSTHOG_HOST: 'https://eu.i.posthog.com',
      },
      createProvider: () => {
        throw new Error('provider init failed');
      },
    });
    assert.doesNotThrow(() => emitPostHogLog('info', 'Should not throw'));
  });

  test('emitPostHogLog resolves the same normalized EU host as server/config.ts when host is unset or has trailing slashes', () => {
    const createdOptions: Array<{ token: string; host: string; environment: string }> = [];

    configurePostHogLogsForTests({
      env: {
        POSTHOG_API_KEY: 'phc_eu_only_key',
        NODE_ENV: 'production',
      },
      createProvider: (options) => {
        createdOptions.push(options);
        return {
          getLogger: () => ({ emit: () => {} }),
          shutdown: async () => {},
        };
      },
    });
    emitPostHogLog('info', 'Default EU host check');

    configurePostHogLogsForTests({
      env: {
        POSTHOG_API_KEY: 'phc_eu_only_key',
        POSTHOG_HOST: ' https://eu.i.posthog.com/// ',
        NODE_ENV: 'production',
      },
      createProvider: (options) => {
        createdOptions.push(options);
        return {
          getLogger: () => ({ emit: () => {} }),
          shutdown: async () => {},
        };
      },
    });
    emitPostHogLog('info', 'Normalized EU host check');

    assert.deepEqual(createdOptions, [
      {
        token: 'phc_eu_only_key',
        host: 'https://eu.i.posthog.com',
        environment: 'production',
      },
      {
        token: 'phc_eu_only_key',
        host: 'https://eu.i.posthog.com',
        environment: 'production',
      },
    ]);
  });

  test('emitPostHogLog builds the default OTLP provider when createProvider is not overridden', async () => {
    configurePostHogLogsForTests({
      env: {
        POSTHOG_API_KEY: 'phc_default_provider_key',
        POSTHOG_HOST: 'http://127.0.0.1:1///',
        NODE_ENV: '   ',
      },
    });
    assert.doesNotThrow(() => emitPostHogLog('info', 'Default provider smoke check'));
    await assert.doesNotReject(() => shutdownPostHogLogs(50));
  });
});
