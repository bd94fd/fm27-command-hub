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
    2: ['page', 'section'],
    3: ['card'],
    4: ['card', 'eyebrow'],
  };

const SCALE_CLASS: Record<SectionHeadingScale, string> = {
  page: 'heading-page',
  section: 'heading-section',
  card: 'heading-card',
  eyebrow: 'heading-eyebrow',
};

/**
 * Matches font-size utilities and typography-role classes that would override
 * the canonical `heading-*` scale resolved by `SectionHeading`.
 * Colour utilities (`text-white`, `text-slate-400`), alignment (`text-center`),
 * wrapping, layout, and `sr-only` utilities are intentionally permitted.
 */
export const SECTION_HEADING_FORBIDDEN_CLASS_TOKEN_RE =
  /^(?:(?:[a-z0-9-]+):)*(?:text-(?:3xs|2xs|micro|xs|sm|base|lg|xl|[2-9]xl)(?:\/[^\s]+)?|text-\[\d+(?:\.\d+)?(?:px|rem|em)\]|type-(?:kpi-value|body|label|meta|pitch-chip)|heading-(?:page|section|card|eyebrow))$/;

export function isForbiddenSectionHeadingClassToken(token: string): boolean {
  return SECTION_HEADING_FORBIDDEN_CLASS_TOKEN_RE.test(token);
}

export function sanitizeSectionHeadingClassName(className: string): string {
  if (!className) return '';
  return className
    .split(/\s+/)
    .filter((token) => token.length > 0 && !isForbiddenSectionHeadingClassToken(token))
    .join(' ');
}

export function resolveSectionHeadingScale(
  level: SectionHeadingLevel,
  scale?: SectionHeadingScale,
): SectionHeadingScale {
  if (!scale) return DEFAULT_SCALE_BY_LEVEL[level];
  return ALLOWED_SCALES_BY_LEVEL[level].includes(scale) ? scale : DEFAULT_SCALE_BY_LEVEL[level];
}

interface SectionHeadingBaseProps {
  id?: string;
  ref?: React.Ref<HTMLHeadingElement>;
  tabIndex?: number;
  title?: string;
  className?: string;
  children?: React.ReactNode;
}

export type SectionHeadingProps = SectionHeadingBaseProps &
  (
    | { level: 1; scale?: Exclude<SectionHeadingScale, 'eyebrow'> }
    | { level: 2; scale?: 'page' | 'section' }
    | { level: 3; scale?: 'card' }
    | { level: 4; scale?: 'card' | 'eyebrow' }
    | { level: SectionHeadingLevel; scale?: Exclude<SectionHeadingScale, 'eyebrow'> }
  );

export const SectionHeading: React.FC<SectionHeadingProps> = ({
  level,
  scale,
  id,
  ref,
  tabIndex,
  title,
  className = '',
  children,
}) => {
  const resolvedScale = resolveSectionHeadingScale(level, scale);
  const sanitizedCallerClass = sanitizeSectionHeadingClassName(className);
  const mergedClass = sanitizedCallerClass
    ? `${SCALE_CLASS[resolvedScale]} ${sanitizedCallerClass}`
    : SCALE_CLASS[resolvedScale];

  switch (level) {
    case 1:
      return (
        <h1 id={id} ref={ref} tabIndex={tabIndex} title={title} className={mergedClass}>
          {children}
        </h1>
      );
    case 2:
      return (
        <h2 id={id} ref={ref} tabIndex={tabIndex} title={title} className={mergedClass}>
          {children}
        </h2>
      );
    case 3:
      return (
        <h3 id={id} ref={ref} tabIndex={tabIndex} title={title} className={mergedClass}>
          {children}
        </h3>
      );
    case 4:
      return (
        <h4 id={id} ref={ref} tabIndex={tabIndex} title={title} className={mergedClass}>
          {children}
        </h4>
      );
  }
};
