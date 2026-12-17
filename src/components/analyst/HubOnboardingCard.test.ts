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

test('R297: HubOnboardingCard emits a single onboarding_viewed event per mount with allowlisted decode_target only', () => {
  const cardSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/analyst/HubOnboardingCard.tsx'),
    'utf8',
  );
  assert.match(cardSrc, /hasTrackedOnboardingViewRef\s*=\s*useRef\(false\)/);
  assert.match(
    cardSrc,
    /const safeDecodeTarget = decodeTarget === 'server' \? 'server' : 'local';/,
  );
  assert.match(
    cardSrc,
    /captureEvent\('onboarding_viewed',\s*\{\s*decode_target:\s*safeDecodeTarget\s*\}\);/,
  );
});

test('R297: onboarding and quick_sync import CTAs emit allowlisted import_started events', () => {
  const workspaceSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/CommandHubApp.tsx'), 'utf8');

  assert.match(
    workspaceSrc,
    /const handleWelcomeImportClick = \(\) => \{[\s\S]{0,120}captureEvent\('import_started',\s*\{\s*entry_point:\s*'onboarding'\s*\}\);/,
  );
  assert.match(
    appSrc,
    /const handleMobileQuickSyncClick = useCallback\(\(\) => \{[\s\S]{0,220}captureEvent\('import_started',\s*\{\s*entry_point:\s*'quick_sync'\s*\}\);/,
  );
});

test('R306: HubOnboardingCard renders Try Sample Club CTA, Download Starter CSV Template link, and no Ctrl+P/Cmd+P', () => {
  const html = renderToStaticMarkup(
    React.createElement(HubOnboardingCard, makeProps({ onTrySampleClub: () => {} })),
  );
  assert.match(html, /Try Sample Club/);
  assert.match(html, /Download Starter CSV Template/);
  assert.match(html, /href="\/fm27-starter-squad-template\.csv"/);
  assert.match(html, /download="fm27-starter-squad-template\.csv"/);
  assert.doesNotMatch(html, /Ctrl\+P|Cmd\+P/i);
});
