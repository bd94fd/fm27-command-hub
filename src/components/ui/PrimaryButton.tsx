/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical semantic action button primitive (R539 / R647).
 * Locks dark-mode fill, ink polarity, rounded-lg control geometry (or
 * rounded-full for floating jump pills), font-semibold label weight, and
 * 44px mobile / 36px desktop touch targets across primary, danger, warning,
 * and info actions.
 */

import React from 'react';

export type ActionButtonVariant = 'primary' | 'danger' | 'warning' | 'info';
export type PrimaryButtonVariant = ActionButtonVariant;
export type PrimaryButtonSize = 'sm' | 'md';
export type PrimaryButtonShape = 'control' | 'pill';

export interface PrimaryButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Semantic action tone (defaults to `primary`). */
  variant?: ActionButtonVariant;
  size?: PrimaryButtonSize;
  /** Use `pill` strictly for floating jump pills (e.g. jump-to-latest / jump-to-top). */
  shape?: PrimaryButtonShape;
}

export type ActionButtonProps = PrimaryButtonProps;

const VARIANT_CLASSES: Readonly<Record<ActionButtonVariant, string>> = {
  primary: 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 focus-visible:ring-emerald-400',
  danger: 'bg-rose-600 hover:bg-rose-500 text-white focus-visible:ring-rose-400',
  warning: 'bg-amber-400 hover:bg-amber-300 text-slate-950 focus-visible:ring-amber-400',
  info: 'bg-sky-500 hover:bg-sky-400 text-slate-950 focus-visible:ring-sky-400',
};

const SIZE_PADDING_CLASSES: Readonly<Record<PrimaryButtonSize, string>> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-xs',
};

const SHAPE_CLASSES: Readonly<Record<PrimaryButtonShape, string>> = {
  control: 'rounded-lg',
  pill: 'rounded-full',
};

const BASE_CLASSES =
  'inline-flex items-center justify-center gap-1.5 font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50 disabled:cursor-not-allowed';

const HAS_MOBILE_MIN_H_RX = /(?:^|\s)min-h-/;
const HAS_DESKTOP_MIN_H_RX = /(?:^|\s)desktop-shell:min-h-/;

export function getActionButtonClassName({
  variant = 'primary',
  size = 'md',
  shape = 'control',
  className = '',
}: {
  variant?: ActionButtonVariant;
  size?: PrimaryButtonSize;
  shape?: PrimaryButtonShape;
  className?: string;
} = {}): string {
  const mobileHeight = HAS_MOBILE_MIN_H_RX.test(className) ? '' : 'min-h-[44px]';
  const desktopHeight = HAS_DESKTOP_MIN_H_RX.test(className) ? '' : 'desktop-shell:min-h-[36px]';
  return `${BASE_CLASSES} ${VARIANT_CLASSES[variant]} ${SHAPE_CLASSES[shape]} ${mobileHeight} ${desktopHeight} ${SIZE_PADDING_CLASSES[size]} ${className}`
    .trim()
    .replace(/\s+/g, ' ');
}

export const PrimaryButton = React.forwardRef<HTMLButtonElement, PrimaryButtonProps>(
  function PrimaryButton(
    {
      variant = 'primary',
      size = 'md',
      shape = 'control',
      type = 'button',
      className = '',
      children,
      ...rest
    },
    ref,
  ) {
    const mergedClass = getActionButtonClassName({ variant, size, shape, className });

    return (
      <button ref={ref} type={type} className={mergedClass} {...rest}>
        {children}
      </button>
    );
  },
);

export const ActionButton = PrimaryButton;
