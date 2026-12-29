import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isSwipeExcludedTarget } from '../hooks/useMobileSwipeNav';

const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
const mobileSheetFrameSource = readFileSync(
  new URL('../components/MobileSheetFrame.tsx', import.meta.url),
  'utf8',
);
const commandPaletteSource = readFileSync(
  new URL('../components/CommandPaletteModal.tsx', import.meta.url),
  'utf8',
);
const playerDetailSource = readFileSync(
  new URL('../components/PlayerDetailModal.tsx', import.meta.url),
  'utf8',
);
const appSource = readFileSync(new URL('../CommandHubApp.tsx', import.meta.url), 'utf8');
const useAppNavSource = readFileSync(
  new URL('../hooks/useAppNavigation.ts', import.meta.url),
  'utf8',
);

interface FakeNodeConfig {
  parent?: FakeNode | null;
  matchedSelectors?: Set<string>;
  scrollWidth?: number;
  clientWidth?: number;
  overflowX?: string;
}

class FakeNode {
  parentElement: FakeElement | null;
  parentNode: FakeNode | null;

  constructor(parent: FakeElement | null = null) {
    this.parentElement = parent;
    this.parentNode = parent;
  }
}

class FakeElement extends FakeNode {
  private matchedSelectors: Set<string>;

  constructor(config: FakeNodeConfig = {}) {
    super(config.parent instanceof FakeElement ? config.parent : null);
    this.matchedSelectors = config.matchedSelectors ?? new Set();
  }

  closest(selectorList: string): FakeElement | null {
    const selectors = selectorList.split(',').map((s) => s.trim());
    if (selectors.some((sel) => this.matchedSelectors.has(sel))) {
      return this;
    }
    let current: FakeElement | null = this.parentElement;
    while (current) {
      if (selectors.some((sel) => current!.matchedSelectors.has(sel))) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }
}

class FakeHTMLElement extends FakeElement {
  scrollWidth: number;
  clientWidth: number;
  overflowX: string;

  constructor(config: FakeNodeConfig = {}) {
    super(config);
    this.scrollWidth = config.scrollWidth ?? 100;
    this.clientWidth = config.clientWidth ?? 100;
    this.overflowX = config.overflowX ?? 'visible';
  }
}

class FakeSVGElement extends FakeElement {}

function withFakeDom(run: (body: FakeHTMLElement) => void): void {
  const g = globalThis as Record<string, unknown>;
  const prevNode = g.Node;
  const prevElement = g.Element;
  const prevHTMLElement = g.HTMLElement;
  const prevDocument = g.document;
  const prevWindow = g.window;

  const body = new FakeHTMLElement();

  g.Node = FakeNode;
  g.Element = FakeElement;
  g.HTMLElement = FakeHTMLElement;
  g.document = { body };
  g.window = {
    getComputedStyle: (el: FakeHTMLElement) => ({
      overflowX: el.overflowX,
    }),
  };

  try {
    run(body);
  } finally {
    if (prevNode === undefined) delete g.Node;
    else g.Node = prevNode;
    if (prevElement === undefined) delete g.Element;
    else g.Element = prevElement;
    if (prevHTMLElement === undefined) delete g.HTMLElement;
    else g.HTMLElement = prevHTMLElement;
    if (prevDocument === undefined) delete g.document;
    else g.document = prevDocument;
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
}

test('R247: short-viewport CSS variant and landscape modal guardrails are wired across MobileSheetFrame, CommandPaletteModal, and PlayerDetailModal', () => {
  assert.match(
    indexCss,
    /@custom-variant\s+short-viewport\s+\(@media\s+\(max-height:\s*500px\)\);/,
  );
  assert.match(mobileSheetFrameSource, /short-viewport:py-1\.5/);
  assert.match(commandPaletteSource, /footerClassName="hidden sm:block short-viewport:hidden"/);

  // PlayerDetailModal keeps heading visible on mobile/short viewports with a compact switcher bar
  assert.match(playerDetailSource, /<DetailEntitySwitcherBar \{\.\.\.switcherProps\} compact \/>/);
  assert.match(playerDetailSource, /className="text-white leading-tight break-words"/);
  assert.doesNotMatch(playerDetailSource, /sr-only sm:not-sr-only short-viewport:sr-only/);
  assert.match(playerDetailSource, /hidden sm:inline short-viewport:hidden/);
  assert.match(playerDetailSource, /hidden sm:block short-viewport:hidden/);
  assert.match(playerDetailSource, /sm:hidden short-viewport:block/);
});

test('R247: isSwipeExcludedTarget excludes SVG and nested path targets inside [data-swipe-ignore="true"] containers', () => {
  withFakeDom((body) => {
    const switcher = new FakeHTMLElement({
      parent: body,
      matchedSelectors: new Set(['[data-swipe-ignore="true"]']),
    });
    const button = new FakeHTMLElement({ parent: switcher });
    const svg = new FakeSVGElement({ parent: button });
    const path = new FakeSVGElement({ parent: svg });

    assert.equal(isSwipeExcludedTarget(svg as unknown as EventTarget), true);
    assert.equal(isSwipeExcludedTarget(path as unknown as EventTarget), true);
  });
});

test('R247: isSwipeExcludedTarget excludes SVG and nested path targets inside horizontally scrollable strips', () => {
  withFakeDom((body) => {
    const scrollStrip = new FakeHTMLElement({
      parent: body,
      scrollWidth: 640,
      clientWidth: 360,
      overflowX: 'auto',
    });
    const tabButton = new FakeHTMLElement({ parent: scrollStrip });
    const svg = new FakeSVGElement({ parent: tabButton });
    const path = new FakeSVGElement({ parent: svg });

    assert.equal(isSwipeExcludedTarget(svg as unknown as EventTarget), true);
    assert.equal(isSwipeExcludedTarget(path as unknown as EventTarget), true);
  });
});

test('R247: isSwipeExcludedTarget allows page swipes on decorative SVG icons inside non-scrollable cards and handles Text/null targets', () => {
  withFakeDom((body) => {
    const card = new FakeHTMLElement({
      parent: body,
      scrollWidth: 320,
      clientWidth: 320,
      overflowX: 'visible',
    });
    const svg = new FakeSVGElement({ parent: card });
    const path = new FakeSVGElement({ parent: svg });
    const textNode = new FakeNode(card);
    const detachedNode = new FakeNode(null);

    assert.equal(isSwipeExcludedTarget(svg as unknown as EventTarget), false);
    assert.equal(isSwipeExcludedTarget(path as unknown as EventTarget), false);
    assert.equal(isSwipeExcludedTarget(textNode as unknown as EventTarget), false);
    assert.equal(isSwipeExcludedTarget(detachedNode as unknown as EventTarget), false);
    assert.equal(isSwipeExcludedTarget(null), false);

    // Text node inside a swipe-ignored container still resolves to parentElement and excludes swipe
    const ignored = new FakeHTMLElement({
      parent: body,
      matchedSelectors: new Set(['[data-swipe-ignore="true"]']),
    });
    const ignoredText = new FakeNode(ignored);
    assert.equal(isSwipeExcludedTarget(ignoredText as unknown as EventTarget), true);
  });
});

test('R247: handleSwipeMainSection routes Hub swipes through openMobileHome and passes dest.hubPanel directly to selectTab', () => {
  const swipeBlockMatch = appSource.match(
    /const handleSwipeMainSection = useCallback\([\s\S]*?\n  \);/,
  );
  assert.ok(swipeBlockMatch, 'Expected handleSwipeMainSection in src/App.tsx');
  const swipeBlock = swipeBlockMatch[0];

  assert.match(
    swipeBlock,
    /if \(dest\.isHome\)\s*\{\s*setShowMoreSheet\(false\);\s*openMobileHome\(\);\s*\}/,
  );
  assert.doesNotMatch(swipeBlock, /setMobileHomeOpen\(true\)/);
  assert.doesNotMatch(swipeBlock, /handleScrollToTop\(\)/);
  assert.match(swipeBlock, /selectTab\('sync',\s*dest\.hubPanel\)/);
  assert.match(swipeBlock, /selectTab\(dest\.tab\)/);
  assert.doesNotMatch(swipeBlock, /handleHubPanelChange\(/);

  // Confirm openMobileHome pushes a history entry with mobileHome: true
  assert.match(
    useAppNavSource,
    /const openMobileHome = useCallback\(\(\) => \{\s*setMobileHomeOpen\(true\);\s*pushSection\(\{\s*tab: navSection\.tab,\s*panel: navSection\.panel,\s*mobileHome: true,\s*\}\);/,
  );
});
