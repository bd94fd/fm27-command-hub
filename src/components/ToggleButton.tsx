/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared toggle button primitive enforcing WCAG 2.2 SC 4.1.2 (Name, Role,
 * Value) via required `pressed` (`aria-pressed`) on a native
 * `<button type="button">` element.
 */

import React from 'react';

export interface ToggleButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'aria-pressed'
> {
  /** Required pressed state exposed to assistive technology via `aria-pressed`. */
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
