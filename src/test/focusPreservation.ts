import assert from 'node:assert/strict';
import { fireEvent } from '@testing-library/react';

export interface AssertFocusPreservedOptions {
  /** Optional description for assertion failure messages. */
  label?: string;
  /** Optional predicate verifying the expected element received focus. */
  expectTarget?: (activeElement: HTMLElement) => boolean;
  /** Optional human-readable description of the expected focus target. */
  expectedDescription?: string;
}

/**
 * Focuses an interactive control, activates it via click, and asserts that keyboard focus
 * remains on a connected element rather than dropping to `document.body` (WCAG 2.2 SC 2.4.3).
 */
export function activateAndAssertFocusPreserved(
  control: HTMLElement,
  options?: AssertFocusPreservedOptions,
): HTMLElement {
  control.focus();
  assert.ok(
    document.activeElement === control,
    `Expected ${options?.label ?? 'control'} to receive focus before activation`,
  );
  fireEvent.click(control);
  return assertFocusNotDroppedToBody(options);
}

/**
 * Asserts that `document.activeElement` is a connected `HTMLElement` other than `document.body`
 * (and optionally satisfies `expectTarget`).
 */
export function assertFocusNotDroppedToBody(options?: AssertFocusPreservedOptions): HTMLElement {
  const active = document.activeElement;
  const context = options?.label ? ` after ${options.label}` : '';
  assert.ok(
    active instanceof HTMLElement && active !== document.body && active.isConnected,
    `Expected keyboard focus to remain on a connected element${context}, but activeElement was ${active?.tagName ?? 'null'}`,
  );
  if (options?.expectTarget) {
    assert.ok(
      options.expectTarget(active),
      `Expected focus${context} to land on ${options.expectedDescription ?? 'expected target'}, but activeElement was <${active.tagName.toLowerCase()}> "${active.getAttribute('aria-label') ?? active.textContent?.trim() ?? ''}"`,
    );
  }
  return active;
}
