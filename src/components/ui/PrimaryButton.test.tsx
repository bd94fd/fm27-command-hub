import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PrimaryButton } from './PrimaryButton';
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
  } finally {
    harness.cleanup();
  }
});
