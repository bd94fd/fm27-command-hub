/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared disclosure button primitive enforcing WCAG 2.2 SC 4.1.2 (Name, Role,
 * Value) via required `expanded` (`aria-expanded`) and optional `controlsId`
 * (`aria-controls`) on a native `<button type="button">` element.
 */

import React from 'react';

export interface DisclosureButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'aria-expanded' | 'aria-controls'
> {
  /** Required disclosure state exposed to assistive technology via `aria-expanded`. */
  expanded: boolean;
  /** Unique DOM `id` of the controlled disclosure panel, exposed via `aria-controls`. */
  controlsId?: string;
  /**
   * Set to `true` only when the controlled panel remains mounted in the DOM
   * while collapsed. By default `aria-controls` is omitted when `expanded` is
   * `false` so collapsed triggers never reference unmounted IDs (WCAG 2.2 SC 4.1.2).
   */
  alwaysMounted?: boolean;
  /** Defaults to 'button' so disclosure toggles never submit surrounding forms accidentally. */
  type?: 'button' | 'submit' | 'reset';
  ref?: React.Ref<HTMLButtonElement>;
}

export function DisclosureButton({
  expanded,
  controlsId,
  alwaysMounted = false,
  type = 'button',
  ref,
  children,
  ...rest
}: DisclosureButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      aria-expanded={expanded}
      aria-controls={expanded || alwaysMounted ? controlsId : undefined}
      {...rest}
    >
      {children}
    </button>
  );
}
