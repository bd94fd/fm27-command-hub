/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical primary action button primitive (R539).
 * Locks the dark-mode primary CTA contract to bg-emerald-500 hover:bg-emerald-400
 * text-slate-950, rounded-lg control geometry (or rounded-full for floating jump
 * pills), font-semibold label weight, and 44px mobile / 36px desktop touch targets.
 */

import React from 'react';

export type PrimaryButtonSize = 'sm' | 'md';
export type PrimaryButtonShape = 'control' | 'pill';

export interface PrimaryButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: PrimaryButtonSize;
  /** Use `pill` strictly for floating jump pills (e.g. jump-to-latest / jump-to-top). */
  shape?: PrimaryButtonShape;
}

const SIZE_PADDING_CLASSES: Readonly<Record<PrimaryButtonSize, string>> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-xs',
};

const SHAPE_CLASSES: Readonly<Record<PrimaryButtonShape, string>> = {
  control: 'rounded-lg',
  pill: 'rounded-full',
};

const BASE_CLASSES =
  'inline-flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed';

const HAS_MOBILE_MIN_H_RX = /(?:^|\s)min-h-/;
const HAS_DESKTOP_MIN_H_RX = /(?:^|\s)desktop-shell:min-h-/;

export const PrimaryButton = React.forwardRef<HTMLButtonElement, PrimaryButtonProps>(
  function PrimaryButton(
    { size = 'md', shape = 'control', type = 'button', className = '', children, ...rest },
    ref,
  ) {
    const mobileHeight = HAS_MOBILE_MIN_H_RX.test(className) ? '' : 'min-h-[44px]';
    const desktopHeight = HAS_DESKTOP_MIN_H_RX.test(className) ? '' : 'desktop-shell:min-h-[36px]';
    const mergedClass =
      `${BASE_CLASSES} ${SHAPE_CLASSES[shape]} ${mobileHeight} ${desktopHeight} ${SIZE_PADDING_CLASSES[size]} ${className}`
        .trim()
        .replace(/\s+/g, ' ');

    return (
      <button ref={ref} type={type} className={mergedClass} {...rest}>
        {children}
      </button>
    );
  },
);
