import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppHeader } from '../components/shell/AppHeader.tsx';
import { MobileMoreSheet } from '../components/MobileMoreSheet.tsx';
import {
  attachPopoverFocusManagement,
  type PopoverElementLike,
  type PopoverKeyEventLike,
} from '../hooks/usePopoverDialog.ts';
import { getAnalystCloudNotice, PRIVACY_COPY } from './privacyCopy.ts';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function renderHeader(hasData: boolean, usageSignalsEnabled = true): string {
  return renderToStaticMarkup(
    React.createElement(AppHeader, {
      clubName: 'Arsenal FC',
      activeTab: 'sync',
      mobileHomeOpen: false,
      hubPanel: 'analyst',
      squadCount: hasData ? 25 : 0,
      matchCount: hasData ? 12 : 0,
      staffCount: hasData ? 10 : 0,
      hasData,
      isMenuOpen: false,
      backgroundSync: null,
      usageSignalsEnabled,
      quickFmInputRef: { current: null },
      backupInputRef: { current: null },
      onSelectTab: () => {},
      onOpenHome: () => {},
      onOpenMobileSection: () => {},
      onToggleMenu: () => {},
      onToggleUsageSignals: () => {},
      onQuickSync: () => {},
      onQuickFmPicked: () => {},
      onImportBackup: () => {},
      onOpenSearch: () => {},
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => {},
      onExportBackup: () => {},
      onResetMemory: () => {},
    }),
  );
}

test('R231: desktop AppHeader renders persistent Privacy button in both empty and populated states without importing lazy Shield icon', () => {
  for (const hasData of [false, true]) {
    const html = renderHeader(hasData);
    assert.match(
      html,
      /aria-label="Privacy &amp; usage signals"/,
      `Expected Privacy trigger button when hasData=${String(hasData)}`,
    );
    assert.match(html, /aria-haspopup="dialog"/);
    assert.match(html, />Privacy</);
  }

  const headerSrc = readSrc('src/components/shell/AppHeader.tsx');
  assert.doesNotMatch(
    headerSrc,
    /\bShield\b/,
    'AppHeader must use an inline SVG instead of importing lazy-only Shield from lucide-react',
  );
  assert.match(headerSrc, /trapFocus:\s*true/);
  assert.match(headerSrc, /id="desktop-privacy-popover"/);
  assert.match(headerSrc, /PRIVACY_COPY\.sentSummary/);
  assert.match(headerSrc, /PRIVACY_COPY\.neverSentSummary/);
});

test('R231: privacy disclosure copy is centralized and shared across AppHeader, MobileMoreSheet, and CommandPaletteModal', () => {
  const headerSrc = readSrc('src/components/shell/AppHeader.tsx');
  const mobileSrc = readSrc('src/components/MobileMoreSheet.tsx');
  const paletteSrc = readSrc('src/components/CommandPaletteModal.tsx');
  const docsSrc = readSrc('docs/privacy-usage-signals.md');

  for (const src of [headerSrc, mobileSrc, paletteSrc]) {
    assert.match(src, /PRIVACY_COPY/);
    assert.match(src, /hasPrivacyOptOutSignal/);
  }

  assert.match(docsSrc, /persistence: 'sessionStorage'/);
  assert.match(docsSrc, /person_profiles: 'never'/);
  assert.match(docsSrc, /disable_session_recording: true/);
  assert.match(docsSrc, /isUsageSignalsEnabled\(\)/);
  assert.match(docsSrc, /Privacy\*\* button in the top header/);
  assert.match(docsSrc, /GatedSpeedInsights\.tsx/);
  assert.match(docsSrc, /AI Analyst/);
  assert.match(docsSrc, /Server\s+Decode/);

  // R383: "Never sent" is explicitly scoped to usage signals and error reports,
  // and distinguishes user-initiated AI Analyst, Save Journey Briefing, Match Log Deep AI Debrief, and Server Decode features.
  assert.match(PRIVACY_COPY.neverSentSummary, /usage signals or error reports/i);
  assert.match(PRIVACY_COPY.neverSentSummary, /AI Analyst/);
  assert.match(PRIVACY_COPY.neverSentSummary, /Save Journey Briefing/);
  assert.match(PRIVACY_COPY.neverSentSummary, /Match Log Deep AI Debrief/);
  assert.match(PRIVACY_COPY.neverSentSummary, /club save summary/i);
  assert.match(PRIVACY_COPY.neverSentSummary, /raw CA\/PA/i);
  assert.match(PRIVACY_COPY.neverSentSummary, /Server Decode/);
  assert.match(PRIVACY_COPY.commandPaletteOnSubtitle, /AI Analyst/);
  assert.match(PRIVACY_COPY.commandPaletteOnSubtitle, /Save Journey Briefing/);
  assert.match(PRIVACY_COPY.commandPaletteOnSubtitle, /Match Log Deep AI Debrief/);
  assert.match(PRIVACY_COPY.commandPaletteOnSubtitle, /club save summary/i);
  assert.match(PRIVACY_COPY.commandPaletteOnSubtitle, /raw CA\/PA/i);
  assert.match(PRIVACY_COPY.commandPaletteOnSubtitle, /Server Decode/);
  assert.match(PRIVACY_COPY.commandPaletteOffSubtitle, /error reports/i);
  assert.match(PRIVACY_COPY.commandPaletteBrowserOptOutSubtitle, /error reports/i);

  // R869 + Cloud AI opt-in disclosures: Shared inline cloud notices for AI Analyst, Save Journey, and Match Debrief
  assert.match(PRIVACY_COPY.analystPreSaveCloudNotice, /message|image/i);
  assert.match(PRIVACY_COPY.analystPreSaveCloudNotice, /cloud AI/i);
  assert.doesNotMatch(PRIVACY_COPY.analystPreSaveCloudNotice, /club save summary/i);
  assert.match(PRIVACY_COPY.analystQuickPromptPreSaveCloudNotice, /cloud AI/i);
  assert.doesNotMatch(PRIVACY_COPY.analystQuickPromptPreSaveCloudNotice, /club save summary/i);
  assert.match(PRIVACY_COPY.journeyBriefingCloudNotice, /club name/i);
  assert.match(PRIVACY_COPY.journeyBriefingCloudNotice, /player names/i);
  assert.match(PRIVACY_COPY.journeyBriefingCloudNotice, /wages/i);
  assert.match(PRIVACY_COPY.journeyBriefingCloudNotice, /tactical shifts/i);
  assert.match(PRIVACY_COPY.journeyBriefingCloudNotice, /raw CA\/PA removed/i);
  assert.match(PRIVACY_COPY.journeyBriefingCloudNotice, /cloud AI/i);
  assert.match(PRIVACY_COPY.journeyBriefingCloudNotice, /caches the result locally/i);
  assert.match(PRIVACY_COPY.matchDebriefCloudNotice, /club/i);
  assert.match(PRIVACY_COPY.matchDebriefCloudNotice, /tactic/i);
  assert.match(PRIVACY_COPY.matchDebriefCloudNotice, /squad/i);
  assert.match(PRIVACY_COPY.matchDebriefCloudNotice, /playbook/i);
  assert.match(PRIVACY_COPY.matchDebriefCloudNotice, /manager notes/i);
  assert.match(PRIVACY_COPY.matchDebriefCloudNotice, /cloud AI/i);
  assert.match(PRIVACY_COPY.analystCloudNotice, /club save summary/i);
  assert.match(PRIVACY_COPY.analystCloudNotice, /raw CA\/PA removed/i);
  assert.match(PRIVACY_COPY.analystCloudNotice, /cloud AI/i);
  assert.match(PRIVACY_COPY.analystCloudNotice, /\.fm file decode stays on-device/i);
  assert.match(PRIVACY_COPY.analystCloudServerDecodeNotice, /club save summary/i);
  assert.match(PRIVACY_COPY.analystCloudServerDecodeNotice, /raw CA\/PA removed/i);
  assert.match(PRIVACY_COPY.analystCloudServerDecodeNotice, /cloud AI/i);
  assert.match(PRIVACY_COPY.analystCloudServerDecodeNotice, /Server decoder uploads \.fm files/i);
  assert.match(PRIVACY_COPY.analystCloudServerDecodeNotice, /deletes them afterwards/i);
  assert.doesNotMatch(PRIVACY_COPY.analystCloudServerDecodeNotice, /stays on-device/i);
  assert.equal(getAnalystCloudNotice('local'), PRIVACY_COPY.analystCloudNotice);
  assert.equal(getAnalystCloudNotice('server'), PRIVACY_COPY.analystCloudServerDecodeNotice);
  assert.match(PRIVACY_COPY.analystQuickPromptCloudNotice, /club save summary/i);
  assert.match(PRIVACY_COPY.analystQuickPromptCloudNotice, /raw CA\/PA removed/i);
  assert.match(PRIVACY_COPY.analystQuickPromptCloudNotice, /cloud AI/i);

  // R477: Command Palette subtitles wrap up to two lines with native tooltips
  assert.match(paletteSrc, /maxWidthClass="sm:max-w-2xl"/);
  assert.match(paletteSrc, /className="type-meta text-slate-400 line-clamp-2"/);
  assert.match(paletteSrc, /title=\{item\.title\}/);
  assert.match(paletteSrc, /title=\{item\.subtitle\}/);

  // R504: README, error-reporting docs, privacy docs, and PRIVACY_COPY agree on runtime defaults
  const readmeSrc = readSrc('README.md');
  const errorDocSrc = readSrc('docs/error-reporting.md');
  assert.match(readmeSrc, /cookieless, tab-scoped `sessionStorage` usage analytics/i);
  assert.match(readmeSrc, /persistence: 'sessionStorage'/);
  assert.match(readmeSrc, /session replay, heatmaps, and autocapture disabled/i);
  assert.match(readmeSrc, /https:\/\/eu\.i\.posthog\.com/);
  assert.doesNotMatch(readmeSrc, /https:\/\/us\.i\.posthog\.com/);
  assert.match(readmeSrc, /POSTHOG_AI_PRIVACY_MODE.*Always enabled \(`true`\)/);
  assert.match(errorDocSrc, /strip `createdAtIso` and `userAgent`/);
  assert.match(errorDocSrc, /server-generated `createdAtIso`, omits `userAgent`/);
  assert.match(docsSrc, /immediately deletes\s+`fm27_return_signals_v1`/);
  assert.match(PRIVACY_COPY.sentSummary, /local visit dates and sync count while enabled/i);
  assert.match(PRIVACY_COPY.sentSummary, /deleted immediately on opt-out/i);
  assert.match(PRIVACY_COPY.neverSentSummary, /user-agent/i);
  assert.match(PRIVACY_COPY.neverSentSummary, /client timestamps/i);
});

test('R231: MobileMoreSheet surfaces Usage signals status and switch visibly even while storage details are collapsed', () => {
  const html = renderToStaticMarkup(
    React.createElement(MobileMoreSheet, {
      isOpen: true,
      onClose: () => {},
      activeTab: 'sync',
      onSelectSecondaryTab: () => {},
      onOpenMobileSection: () => {},
      onOpenKnowledgeBase: () => {},
      clubName: 'Arsenal FC',
      saveDate: '14/03/2027',
      playersCount: 25,
      matchesCount: 12,
      staffCount: 10,
      hasLoadedSave: true,
      hasBackupableData: true,
      isOnline: true,
      isRestoredFromMemory: false,
      isInstalled: false,
      canPromptInstall: false,
      isIosSafari: false,
      updateAvailable: false,
      usageSignalsEnabled: true,
      onToggleUsageSignals: () => {},
      onPromptInstall: () => {},
      onApplyUpdate: () => {},
      onCheckForUpdate: () => {},
      onExportBackup: () => {},
      onOpenShare: () => {},
      onRequestRestore: () => {},
      onResetMemory: () => {},
    }),
  );

  assert.match(html, /role="switch"/);
  assert.match(html, /Usage signals/);
  assert.match(html, />On</);
  assert.ok(html.includes(PRIVACY_COPY.sentSummary));
  assert.ok(html.includes(PRIVACY_COPY.neverSentSummary));
});

test('R231: attachPopoverFocusManagement traps Tab on desktop popovers when trapFocus is true without locking body scroll', () => {
  let focused: string | null = null;
  let closed = false;
  const keydownListeners: Array<(event: PopoverKeyEventLike) => void> = [];

  const firstButton = {
    focus: () => {
      focused = 'first';
    },
    getClientRects: () => [{}],
  };
  const secondButton = {
    focus: () => {
      focused = 'second';
    },
    getClientRects: () => [{}],
  };
  const trigger: PopoverElementLike = {
    contains: () => false,
    focus: () => {
      focused = 'trigger';
    },
    querySelectorAll: <E extends Element = Element>() => [] as unknown as NodeListOf<E>,
    getClientRects: () => [{}],
  };
  const panel: PopoverElementLike = {
    contains: (node: Node | null) =>
      node === (firstButton as unknown as Node) || node === (secondButton as unknown as Node),
    focus: () => {
      focused = 'panel';
    },
    querySelectorAll: <E extends Element = Element>() =>
      [firstButton, secondButton] as unknown as NodeListOf<E>,
  };

  const body = { style: { overflow: '' } } as unknown as HTMLElement;
  const doc = {
    activeElement: secondButton as unknown as EventTarget,
    body,
    contains: () => true,
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const win = {
    addEventListener: (type: 'keydown', listener: (event: PopoverKeyEventLike) => void) => {
      if (type === 'keydown') keydownListeners.push(listener);
    },
    removeEventListener: () => {},
  };

  const cleanup = attachPopoverFocusManagement({
    isNarrow: false,
    trapFocus: true,
    autoFocus: true,
    getPanel: () => panel,
    getTrigger: () => trigger,
    onClose: () => {
      closed = true;
    },
    win,
    doc,
  });

  assert.equal(focused, 'first');
  assert.equal(body.style.overflow, '', 'Desktop popover with trapFocus must not lock body scroll');

  // Pressing Tab from last focusable element wraps back to first
  let tabPrevented = false;
  for (const listener of keydownListeners) {
    listener({
      key: 'Tab',
      shiftKey: false,
      preventDefault: () => {
        tabPrevented = true;
      },
      stopPropagation: () => {},
    });
  }
  assert.equal(tabPrevented, true);
  assert.equal(focused, 'first');

  // Pressing Escape closes the popover and cleanup restores focus to trigger
  let escPrevented = false;
  for (const listener of keydownListeners) {
    listener({
      key: 'Escape',
      shiftKey: false,
      preventDefault: () => {
        escPrevented = true;
      },
      stopPropagation: () => {},
    });
  }
  assert.equal(escPrevented, true);
  assert.equal(closed, true);

  cleanup();
  assert.equal(focused, 'trigger');
});
