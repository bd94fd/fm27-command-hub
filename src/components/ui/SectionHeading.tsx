/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export type SectionHeadingLevel = 1 | 2 | 3 | 4;
export type SectionHeadingScale = 'page' | 'section' | 'card' | 'eyebrow';

export const DEFAULT_SCALE_BY_LEVEL: Record<SectionHeadingLevel, SectionHeadingScale> = {
  1: 'page',
  2: 'section',
  3: 'card',
  4: 'eyebrow',
};

export const ALLOWED_SCALES_BY_LEVEL: Record<SectionHeadingLevel, readonly SectionHeadingScale[]> =
  {
    1: ['page'],
    2: ['page', 'section', 'card'],
    3: ['card', 'eyebrow'],
    4: ['eyebrow'],
  };

const SCALE_CLASS: Record<SectionHeadingScale, string> = {
  page: 'heading-page',
  section: 'heading-section',
  card: 'heading-card',
  eyebrow: 'heading-eyebrow',
};

export function resolveSectionHeadingScale(
  level: SectionHeadingLevel,
  scale?: SectionHeadingScale,
): SectionHeadingScale {
  if (!scale) return DEFAULT_SCALE_BY_LEVEL[level];
  return ALLOWED_SCALES_BY_LEVEL[level].includes(scale) ? scale : DEFAULT_SCALE_BY_LEVEL[level];
}

interface SectionHeadingBaseProps {
  id?: string;
  className?: string;
  children?: React.ReactNode;
}

export type SectionHeadingProps = SectionHeadingBaseProps &
  (
    | { level: 1; scale?: Exclude<SectionHeadingScale, 'eyebrow'> }
    | { level: 2; scale?: Exclude<SectionHeadingScale, 'eyebrow'> }
    | { level: 3; scale?: SectionHeadingScale }
    | { level: 4; scale?: SectionHeadingScale }
    | { level: SectionHeadingLevel; scale?: Exclude<SectionHeadingScale, 'eyebrow'> }
  );

export const SectionHeading: React.FC<SectionHeadingProps> = ({
  level,
  scale,
  id,
  className = '',
  children,
}) => {
  const resolvedScale = resolveSectionHeadingScale(level, scale);
  const mergedClass = `${SCALE_CLASS[resolvedScale]} ${className}`.trim();

  switch (level) {
    case 1:
      return (
        <h1 id={id} className={mergedClass}>
          {children}
        </h1>
      );
    case 2:
      return (
        <h2 id={id} className={mergedClass}>
          {children}
        </h2>
      );
    case 3:
      return (
        <h3 id={id} className={mergedClass}>
          {children}
        </h3>
      );
    case 4:
      return (
        <h4 id={id} className={mergedClass}>
          {children}
        </h4>
      );
  }
};
