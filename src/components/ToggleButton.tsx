/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared toggle button primitive enforcing WCAG 2.2 SC 4.1.2 (Name, Role,
 * Value) via required `pressed` (`aria-pressed`) on a native
 * `<button type="button">` element.
 *
 * Stable-label contract (WCAG 2.2 SC 2.5.3 Label in Name): never pair
 * `aria-pressed` with a swapping visible label (e.g. changing between "Edit" /
 * "Done" or "Active" / "Off") and never override visible state text with a
 * mismatched `aria-label`. Keep the button's visible text constant across
 * `pressed={false}` and `pressed={true}` (use `aria-label` only for icon-only
 * toggles or when it begins with the exact visible text). For action-swapping
 * controls, use a regular `<button type="button">` without `aria-pressed`.
 */

import React from 'react';

export interface ToggleButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'aria-pressed'
> {
  /**
   * Required pressed state exposed to assistive technology via `aria-pressed`.
   * Must be paired with constant visible text (or an icon-only `aria-label`)
   * across `false` and `true` states so the accessible name stays stable and
   * contains any visible label text.
   */
  pressed: boolean;
  /** Defaults to 'button' so toggle controls never submit surrounding forms accidentally. */
  type?: 'button' | 'submit' | 'reset';
  ref?: React.Ref<HTMLButtonElement>;
}

export function ToggleButton({
  pressed,
  type = 'button',
  ref,
  children,
  ...rest
}: ToggleButtonProps) {
  return (
    <button ref={ref} type={type} aria-pressed={pressed} {...rest}>
      {children}
    </button>
  );
}
