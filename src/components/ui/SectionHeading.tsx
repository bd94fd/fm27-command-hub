/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export type SectionHeadingLevel = 1 | 2 | 3 | 4;
export type SectionHeadingScale = 'page' | 'section' | 'card' | 'eyebrow';

const DEFAULT_SCALE_BY_LEVEL: Record<SectionHeadingLevel, SectionHeadingScale> = {
  1: 'page',
  2: 'section',
  3: 'card',
  4: 'eyebrow',
};

const SCALE_CLASS: Record<SectionHeadingScale, string> = {
  page: 'heading-page',
  section: 'heading-section',
  card: 'heading-card',
  eyebrow: 'heading-eyebrow',
};

export interface SectionHeadingProps {
  level: SectionHeadingLevel;
  scale?: SectionHeadingScale;
  id?: string;
  className?: string;
  children: React.ReactNode;
}

export const SectionHeading: React.FC<SectionHeadingProps> = ({
  level,
  scale,
  id,
  className = '',
  children,
}) => {
  const resolvedScale = scale ?? DEFAULT_SCALE_BY_LEVEL[level];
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
