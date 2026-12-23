import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActionButton, PrimaryButton, getActionButtonClassName } from './PrimaryButton';
import { createComponentTestHarness, fireEvent, render } from '../../test/domTestHarness';

test('PrimaryButton renders canonical emerald fill, dark-ink polarity, rounded-lg geometry, semibold weight, and touch target classes', () => {
  const html = renderToStaticMarkup(<PrimaryButton>Import .fm Save</PrimaryButton>);

  assert.match(html, /^<button\b/);
  assert.match(html, /\btype="button"/);
  assert.match(html, /\bbg-emerald-500\b/);
  assert.match(html, /\bhover:bg-emerald-400\b/);
  assert.match(html, /\btext-slate-950\b/);
  assert.match(html, /\brounded-lg\b/);
  assert.match(html, /\bfont-semibold\b/);
  assert.match(html, /\bmin-h-\[44px\]/);
  assert.match(html, /\bdesktop-shell:min-h-\[36px\]/);
  assert.match(html, /\bfocus-visible:ring-2\b/);
  assert.match(html, /\bdisabled:opacity-50\b/);
  assert.match(html, /\bpx-4\b/);
  assert.match(html, /\bpy-2\b/);
  assert.match(html, />Import \.fm Save<\/button>/);
});

test('PrimaryButton supports size="sm", shape="pill", type override, leading icons, and native button attributes', () => {
  const smHtml = renderToStaticMarkup(
    <PrimaryButton
      size="sm"
      shape="pill"
      type="submit"
      disabled
      aria-label="Jump to latest message"
      title="Jump to latest"
      data-testid="jump-pill"
      className="whitespace-nowrap shadow-md"
    >
      <svg aria-hidden="true" className="w-3.5 h-3.5" />
      <span>Latest</span>
    </PrimaryButton>,
  );

  assert.match(smHtml, /\btype="submit"/);
  assert.match(smHtml, /\bdisabled=""/);
  assert.match(smHtml, /\brounded-full\b/);
  assert.doesNotMatch(smHtml, /\brounded-lg\b/);
  assert.match(smHtml, /\bpx-3\b/);
  assert.match(smHtml, /\bpy-1\.5\b/);
  assert.match(smHtml, /\baria-label="Jump to latest message"/);
  assert.match(smHtml, /\btitle="Jump to latest"/);
  assert.match(smHtml, /\bdata-testid="jump-pill"/);
  assert.match(smHtml, /\bwhitespace-nowrap\b/);
  assert.match(smHtml, /\bshadow-md\b/);
  assert.match(smHtml, /<svg\b/);
  assert.match(smHtml, />Latest<\/span>/);
});

test('PrimaryButton forwards ref and handles click and disabled states in DOM', () => {
  const harness = createComponentTestHarness();
  try {
    const buttonRef = React.createRef<HTMLButtonElement>();
    let clicks = 0;

    const { rerender } = render(
      <PrimaryButton
        ref={buttonRef}
        onClick={() => {
          clicks += 1;
        }}
      >
        Save
      </PrimaryButton>,
    );

    assert.ok(buttonRef.current !== null, 'ref should attach to the rendered HTMLButtonElement');
    assert.equal(buttonRef.current?.tagName, 'BUTTON');
    assert.equal(buttonRef.current?.disabled, false);

    fireEvent.click(buttonRef.current!);
    assert.equal(clicks, 1);

    rerender(
      <PrimaryButton
        ref={buttonRef}
        disabled
        onClick={() => {
          clicks += 1;
        }}
      >
        Save
      </PrimaryButton>,
    );

    assert.equal(buttonRef.current?.disabled, true);
    fireEvent.click(buttonRef.current!);
    assert.equal(clicks, 1);

    let callbackNode: HTMLButtonElement | null = null;
    rerender(
      <PrimaryButton
        ref={(node) => {
          callbackNode = node;
        }}
      >
        Save
      </PrimaryButton>,
    );
    assert.ok(
      callbackNode !== null,
      'callback ref should attach to the rendered HTMLButtonElement',
    );
    assert.equal((callbackNode as HTMLButtonElement).tagName, 'BUTTON');
  } finally {
    harness.cleanup();
  }
});

test('ActionButton and PrimaryButton support danger, warning, and info semantic variants with locked tokens', () => {
  assert.equal(ActionButton, PrimaryButton);

  const dangerHtml = renderToStaticMarkup(
    <ActionButton variant="danger">Clear Saved Data</ActionButton>,
  );
  assert.match(dangerHtml, /\bbg-rose-600\b/);
  assert.match(dangerHtml, /\bhover:bg-rose-500\b/);
  assert.match(dangerHtml, /\btext-white\b/);
  assert.match(dangerHtml, /\bfocus-visible:ring-rose-400\b/);
  assert.match(dangerHtml, /\brounded-lg\b/);
  assert.match(dangerHtml, /\bfont-semibold\b/);
  assert.match(dangerHtml, /\bmin-h-\[44px\]/);
  assert.match(dangerHtml, /\bdesktop-shell:min-h-\[36px\]/);

  const warningHtml = renderToStaticMarkup(
    <ActionButton variant="warning" size="sm">
      Retry Live AI
    </ActionButton>,
  );
  assert.match(warningHtml, /\bbg-amber-400\b/);
  assert.match(warningHtml, /\bhover:bg-amber-300\b/);
  assert.match(warningHtml, /\btext-slate-950\b/);
  assert.match(warningHtml, /\bfocus-visible:ring-amber-400\b/);
  assert.match(warningHtml, /\brounded-lg\b/);
  assert.match(warningHtml, /\bfont-semibold\b/);

  const infoHtml = renderToStaticMarkup(<ActionButton variant="info">Ask Analyst</ActionButton>);
  assert.match(infoHtml, /\bbg-sky-500\b/);
  assert.match(infoHtml, /\bhover:bg-sky-400\b/);
  assert.match(infoHtml, /\btext-slate-950\b/);
  assert.match(infoHtml, /\bfocus-visible:ring-sky-400\b/);
  assert.match(infoHtml, /\brounded-lg\b/);
  assert.match(infoHtml, /\bfont-semibold\b/);

  const labelClass = getActionButtonClassName({
    variant: 'warning',
    size: 'sm',
    className: 'desktop-shell:min-h-[32px]',
  });
  assert.match(labelClass, /\bbg-amber-400\b/);
  assert.match(labelClass, /\bmin-h-\[44px\]/);
  assert.match(labelClass, /\bdesktop-shell:min-h-\[32px\]/);
  assert.doesNotMatch(labelClass, /\bdesktop-shell:min-h-\[36px\]/);
});
