/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared toggle button primitive enforcing WCAG 2.2 SC 4.1.2 (Name, Role,
 * Value) via required `pressed` (`aria-pressed`) on a native
 * `<button type="button">` element.
 *
 * Stable-label contract: never pair `aria-pressed` with a swapping accessible
 * name (e.g. changing between "Edit" / "Done" or "Active" / "Off"). Keep the
 * button's visible text constant across `pressed={false}` and `pressed={true}`,
 * or provide a constant `aria-label` when visual text displays state. For
 * action-swapping controls, use a regular `<button type="button">` without
 * `aria-pressed`.
 */

import React from 'react';

export interface ToggleButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'aria-pressed'
> {
  /**
   * Required pressed state exposed to assistive technology via `aria-pressed`.
   * Must be paired with a stable accessible name (constant visible label or
   * constant `aria-label`) across `false` and `true` states.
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
