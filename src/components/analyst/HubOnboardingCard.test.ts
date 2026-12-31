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

test('R244: HubOnboardingCard shows plain-language warning and switch button when Server decoder is unavailable', () => {
  const unavailableHtml = renderToStaticMarkup(
    React.createElement(HubOnboardingCard, makeProps({ serverDecodeAvailable: false })),
  );
  assert.match(unavailableHtml, /Server decoder isn&#x27;t available right now/i);
  assert.match(unavailableHtml, /Switch to On this device/);
  assert.match(unavailableHtml, /role="status"/);

  const offlineHtml = renderToStaticMarkup(
    React.createElement(
      HubOnboardingCard,
      makeProps({ isDeviceOnline: false, serverDecodeAvailable: false }),
    ),
  );
  assert.match(offlineHtml, /You&#x27;re offline, so Server decoder can&#x27;t be reached/i);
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

test('R297/R438: HubOnboardingCard delegates onboarding_viewed to trackOnboardingViewed gated on visibility', () => {
  const cardSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/analyst/HubOnboardingCard.tsx'),
    'utf8',
  );
  assert.match(
    cardSrc,
    /if\s*\(\s*!isColdStartHydrated\s*\|\|\s*isLoadingSampleClub\s*\|\|\s*!isVisible\s*\|\|\s*mobileHubView !== 'chat'\s*\)/,
  );
  assert.match(cardSrc, /trackOnboardingViewed\(\{/);
  assert.doesNotMatch(cardSrc, /captureEvent\('onboarding_viewed'/);
});

test('R297/R438: onboarding, finances, and quick_sync click handlers do not emit import_started before file selection', () => {
  const workspaceSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/CommandHubApp.tsx'), 'utf8');

  assert.doesNotMatch(workspaceSrc, /captureEvent\('import_started'/);
  assert.doesNotMatch(appSrc, /captureEvent\('import_started'/);
  assert.match(
    workspaceSrc,
    /const handleWelcomeImportClick = \(\) =>\s*openImportPicker\('onboarding',/,
  );
  assert.match(appSrc, /entryPoint:\s*pendingEntryPoint\s*\?\?\s*'quick_sync'/);
  assert.match(appSrc, /externalFmFileEntryPoint=\{[\s\S]{0,180}externalFmFileRequest\.entryPoint/);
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

test('R488: HubOnboardingCard auto-expands Import & privacy options on server warnings (offline or unavailable), keeps local collapsed, and AutoSyncWorkspace defaults to local when server decoding is unavailable', () => {
  const onlineUnavailableHtml = renderToStaticMarkup(
    React.createElement(
      HubOnboardingCard,
      makeProps({ decodeTarget: 'server', isDeviceOnline: true, serverDecodeAvailable: false }),
    ),
  );
  assert.match(
    onlineUnavailableHtml,
    /<details open=""[^>]*><summary[^>]*><span>Import &amp; privacy options<\/span>/,
  );

  const localDefaultHtml = renderToStaticMarkup(
    React.createElement(
      HubOnboardingCard,
      makeProps({ decodeTarget: 'local', isDeviceOnline: true, serverDecodeAvailable: false }),
    ),
  );
  assert.doesNotMatch(
    localDefaultHtml,
    /<details open=""[^>]*><summary[^>]*><span>Import &amp; privacy options<\/span>/,
  );
  assert.doesNotMatch(localDefaultHtml, /role="status"/);

  const offlineServerHtml = renderToStaticMarkup(
    React.createElement(
      HubOnboardingCard,
      makeProps({ decodeTarget: 'server', isDeviceOnline: false, serverDecodeAvailable: false }),
    ),
  );
  assert.match(
    offlineServerHtml,
    /<details open=""[^>]*><summary[^>]*><span>Import &amp; privacy options<\/span>/,
  );

  const workspaceSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  assert.match(workspaceSrc, /decodeTargetManuallySelectedRef/);
  assert.match(
    workspaceSrc,
    /if\s*\(!available && decodeTarget === 'server' && !decodeTargetManuallySelectedRef\.current\)\s*\{\s*setDecodeTarget\('local'\);/,
  );
  assert.match(workspaceSrc, /Ask your FM27 Tactical Analyst/);
  assert.match(workspaceSrc, /flex-wrap items-center gap-2/);
  assert.doesNotMatch(workspaceSrc, /items-center gap-1\.5 overflow-x-auto pb-1/);
});
