import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FormField, LabeledInput, LabeledSelect, LabeledTextarea } from './FormField.tsx';

function extractAttr(html: string, tag: string, attr: string): string | null {
  const match = html.match(new RegExp(`<${tag}[^>]*\\s${attr}="([^"]+)"`));
  return match ? match[1] : null;
}

test('LabeledSelect binds label htmlFor to generated select id with unique IDs per instance', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(
        LabeledSelect,
        {
          label: 'In-Possession (IP) Role Highlight',
          value: 'Deep-Lying Playmaker',
          onChange: () => {},
        },
        React.createElement('option', { value: 'Deep-Lying Playmaker' }, 'Deep-Lying Playmaker'),
      ),
      React.createElement(
        LabeledSelect,
        {
          label: 'Out-of-Possession (OOP) Role Highlight',
          value: 'Pressing Midfielder',
          onChange: () => {},
        },
        React.createElement('option', { value: 'Pressing Midfielder' }, 'Pressing Midfielder'),
      ),
    ),
  );

  const labelFors = [...html.matchAll(/<label[^>]*\sfor="([^"]+)"/g)].map((m) => m[1]);
  const selectIds = [...html.matchAll(/<select[^>]*\sid="([^"]+)"/g)].map((m) => m[1]);

  assert.equal(labelFors.length, 2);
  assert.equal(selectIds.length, 2);
  assert.deepEqual(labelFors, selectIds);
  assert.notEqual(selectIds[0], selectIds[1]);
  assert.match(html, /In-Possession \(IP\) Role Highlight/);
  assert.match(html, /Out-of-Possession \(OOP\) Role Highlight/);
});

test('LabeledInput renders sr-only label class when srOnlyLabel is true', () => {
  const html = renderToStaticMarkup(
    React.createElement(LabeledInput, {
      label: 'Search FM27 mechanics',
      srOnlyLabel: true,
      type: 'text',
      value: '',
      onChange: () => {},
      placeholder: 'Search FM27 mechanics…',
    }),
  );

  const labelFor = extractAttr(html, 'label', 'for');
  const inputId = extractAttr(html, 'input', 'id');
  const labelClass = extractAttr(html, 'label', 'class');

  assert.ok(labelFor);
  assert.equal(labelFor, inputId);
  assert.equal(labelClass, 'sr-only');
  assert.match(html, />Search FM27 mechanics<\/label>/);
});

test('LabeledTextarea wires aria-labelledby and omits duplicate label when labelledById is provided', () => {
  const html = renderToStaticMarkup(
    React.createElement(LabeledTextarea, {
      label: 'FM27 Accuracy Checker',
      labelledById: 'accuracy-checker-heading',
      rows: 2,
      value: '',
      onChange: () => {},
    }),
  );

  assert.equal(html.includes('<label'), false);
  assert.equal(extractAttr(html, 'textarea', 'aria-labelledby'), 'accuracy-checker-heading');
  assert.ok(extractAttr(html, 'textarea', 'id'));
});

test('LabeledTextarea renders visible compact label when labelledById is omitted', () => {
  const html = renderToStaticMarkup(
    React.createElement(LabeledTextarea, {
      label: 'Paste calibration dictionary JSON',
      rows: 3,
      value: '',
      onChange: () => {},
    }),
  );

  const labelFor = extractAttr(html, 'label', 'for');
  const textareaId = extractAttr(html, 'textarea', 'id');
  const labelClass = extractAttr(html, 'label', 'class');

  assert.ok(labelFor);
  assert.equal(labelFor, textareaId);
  assert.ok(labelClass && !labelClass.includes('sr-only'));
  assert.equal(extractAttr(html, 'textarea', 'aria-labelledby'), null);
});

test('FormField passes generated id and custom labelClassName to render-prop children', () => {
  const html = renderToStaticMarkup(
    React.createElement(FormField, {
      label: 'Custom field',
      labelClassName: 'text-micro font-semibold text-emerald-400',
      containerClassName: 'min-w-0',
      children: (controlProps) => React.createElement('input', { ...controlProps, type: 'search' }),
    }),
  );

  const labelFor = extractAttr(html, 'label', 'for');
  const inputId = extractAttr(html, 'input', 'id');
  assert.ok(labelFor);
  assert.equal(labelFor, inputId);
  assert.match(html, /class="min-w-0"/);
  assert.match(html, /class="text-micro font-semibold text-emerald-400"/);
});
