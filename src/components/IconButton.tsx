/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared icon-only button primitive enforcing WCAG 2.2 SC 2.5.8 Target Size
 * (Minimum) via the `target-min` utility (24x24 CSS px on desktop fine pointer,
 * 36x36 CSS px on mobile/touch) and a required accessible name (`aria-label`).
 */

import React from 'react';

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-label'> {
  /** Required accessible label because icon-only buttons have no visible text. */
  'aria-label': string;
  /** Defaults to 'button' so icon actions never submit surrounding forms accidentally. */
  type?: 'button' | 'submit' | 'reset';
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton({ className = '', type = 'button', children, ...rest }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        className={`target-min inline-flex items-center justify-center shrink-0 cursor-pointer ${className}`.trim()}
        {...rest}
      >
        {children}
      </button>
    );
  }
);
