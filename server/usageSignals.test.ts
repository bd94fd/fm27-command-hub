import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getUsageSummary,
  recordUsageEvent,
  resetUsageCountersForTests,
  sanitizeUsageEvent,
} from './usageSignals.ts';

describe('server usage signals', () => {
  beforeEach(() => {
    resetUsageCountersForTests();
  });

  it('keeps only an allow-listed section and ignores save data', () => {
    const event = sanitizeUsageEvent(
      {
        v: 1,
        name: 'section_view',
        section: 'squad',
        clubName: 'Secret FC',
        player: 'John Smith',
        saveName: 'auto_save.fm',
        prompt: 'sell everyone',
        createdAtIso: '1999-01-01T00:00:00.000Z',
      },
      new Date('2026-01-02T03:04:05.000Z'),
    );

    assert.ok(event);
    assert.equal(event.name, 'section_view');
    assert.equal(event.section, 'squad');
    assert.equal(event.receivedAtIso, '2026-01-02T03:04:05.000Z');
    assert.equal('clubName' in event, false);
    assert.equal('player' in event, false);
    assert.equal('saveName' in event, false);
    assert.equal('prompt' in event, false);
    assert.equal('createdAtIso' in event, false);
  });

  it('accepts a feature with a valid transport and rejects bad values', () => {
    const event = sanitizeUsageEvent({
      v: 1,
      name: 'feature_open',
      feature: 'save_import',
      transport: 'phone',
      appVersion: '1.2.3',
    });
    assert.ok(event);
    assert.equal(event.feature, 'save_import');
    assert.equal(event.transport, 'phone');
    assert.equal(event.appVersion, '1.2.3');

    assert.equal(
      sanitizeUsageEvent({ v: 1, name: 'feature_open', feature: 'not-a-feature' }),
      null,
    );
    assert.equal(
      sanitizeUsageEvent({ v: 1, name: 'feature_open', feature: 'shared_view_open' }),
      null,
    );
    assert.equal(sanitizeUsageEvent({ v: 1, name: 'section_view', section: 'secrets' }), null);
    assert.equal(
      sanitizeUsageEvent({
        v: 1,
        name: 'feature_open',
        feature: 'save_import',
        transport: 'email',
      }),
      null,
    );
    assert.equal(sanitizeUsageEvent({ v: 2, name: 'section_view', section: 'hub' }), null);
    assert.equal(sanitizeUsageEvent('not-an-object'), null);
    assert.equal(sanitizeUsageEvent(null), null);
  });

  it('sanitises the app version and aggregates counts without event detail', () => {
    const section = sanitizeUsageEvent({
      v: 1,
      name: 'section_view',
      section: 'hub',
      appVersion: '<script>alert(1)</script>',
    });
    const feature = sanitizeUsageEvent({
      v: 1,
      name: 'feature_open',
      feature: 'share_open',
      transport: 'server',
      appVersion: 'abc-123',
    });
    assert.ok(section && feature);
    assert.equal(section.appVersion, 'unknown');
    assert.equal(feature.appVersion, 'abc-123');

    recordUsageEvent(section, false);
    recordUsageEvent(feature, false);
    const summary = getUsageSummary();

    assert.equal(summary.total, 2);
    assert.deepEqual(summary.byName, { section_view: 1, feature_open: 1 });
    assert.deepEqual(summary.bySection, { hub: 1 });
    assert.deepEqual(summary.byFeature, { share_open: 1 });
    assert.deepEqual(summary.byTransport, { server: 1 });
    assert.equal('events' in summary, false);
  });

  it('R836: accepts mobile_home section views and aggregates them under bySection', () => {
    const mobileHome = sanitizeUsageEvent(
      {
        v: 1,
        name: 'section_view',
        section: 'mobile_home',
        appVersion: '1.1.0',
        clubName: 'Secret FC',
      },
      new Date('2026-12-26T10:00:00.000Z'),
    );
    assert.ok(mobileHome);
    assert.equal(mobileHome.name, 'section_view');
    assert.equal(mobileHome.section, 'mobile_home');
    assert.equal('clubName' in mobileHome, false);

    recordUsageEvent(mobileHome, false);
    const summary = getUsageSummary();
    assert.equal(summary.total, 1);
    assert.deepEqual(summary.bySection, { mobile_home: 1 });
  });

  it('R849: accepts scout_target_detail_open and find_similar_replacements_open feature opens and rejects unknown values', () => {
    const dossierOpen = sanitizeUsageEvent({
      v: 1,
      name: 'feature_open',
      feature: 'scout_target_detail_open',
      playerName: 'Hidden Player',
    });
    const similarOpen = sanitizeUsageEvent({
      v: 1,
      name: 'feature_open',
      feature: 'find_similar_replacements_open',
      clubName: 'Hidden FC',
    });
    assert.ok(dossierOpen);
    assert.ok(similarOpen);
    assert.equal(dossierOpen.feature, 'scout_target_detail_open');
    assert.equal(similarOpen.feature, 'find_similar_replacements_open');
    assert.equal('playerName' in dossierOpen, false);
    assert.equal('clubName' in similarOpen, false);
    assert.equal(
      sanitizeUsageEvent({ v: 1, name: 'feature_open', feature: 'unknown_recruitment_overlay' }),
      null,
    );

    recordUsageEvent(dossierOpen, false);
    recordUsageEvent(similarOpen, false);
    const summary = getUsageSummary();
    assert.equal(summary.total, 2);
    assert.deepEqual(summary.byFeature, {
      scout_target_detail_open: 1,
      find_similar_replacements_open: 1,
    });
  });
});
