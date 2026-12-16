import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HubOnboardingCard, type HubOnboardingCardProps } from './HubOnboardingCard.tsx';

function makeProps(overrides: Partial<HubOnboardingCardProps> = {}): HubOnboardingCardProps {
  return {
    mobileHubView: 'chat',
    welcomeFileInputRef: { current: null },
    onWelcomeImportClick: () => {},
    onFilesSelected: () => {},
    decodeTarget: 'server',
    onChangeDecodeTarget: () => {},
    localDecodeLabel: 'On this device',
    isDeviceOnline: true,
    serverDecodeAvailable: true,
    fastSync: false,
    onToggleFastSync: () => {},
    ...overrides,
  };
}

test('R244: HubOnboardingCard shows plain-language warning and switch button when Server backup is unavailable', () => {
  const unavailableHtml = renderToStaticMarkup(
    React.createElement(HubOnboardingCard, makeProps({ serverDecodeAvailable: false })),
  );
  assert.match(unavailableHtml, /Server backup isn&#x27;t available right now/i);
  assert.match(unavailableHtml, /Switch to On this device/);
  assert.match(unavailableHtml, /role="status"/);

  const offlineHtml = renderToStaticMarkup(
    React.createElement(
      HubOnboardingCard,
      makeProps({ isDeviceOnline: false, serverDecodeAvailable: false }),
    ),
  );
  assert.match(offlineHtml, /You&#x27;re offline, so Server backup can&#x27;t be reached/i);
  assert.match(offlineHtml, /Switch to On this device/);

  const healthyHtml = renderToStaticMarkup(
    React.createElement(HubOnboardingCard, makeProps({ serverDecodeAvailable: true })),
  );
  assert.doesNotMatch(healthyHtml, /Switch to On this device/);

  const localHtml = renderToStaticMarkup(
    React.createElement(
      HubOnboardingCard,
      makeProps({ decodeTarget: 'local', serverDecodeAvailable: false }),
    ),
  );
  assert.doesNotMatch(localHtml, /Switch to On this device/);
});

test('R244: AutoSyncWorkspace probes /api/fm27/decode-status on [decodeTarget, isDeviceOnline] and passes serverDecodeAvailable to HubOnboardingCard', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  assert.match(
    src,
    /probeServerDecodeAvailability\(\)[\s\S]{0,600}\[decodeTarget,\s*isDeviceOnline\]/,
  );
  assert.match(
    src,
    /<HubOnboardingCard[\s\S]{0,500}serverDecodeAvailable=\{serverDecodeAvailable\}/,
  );
});
