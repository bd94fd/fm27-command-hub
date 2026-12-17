/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared accessible-name helpers enforcing WCAG 2.2 SC 2.5.3 Label in Name
 * (W3C Technique G208 / preventing Failure F96).
 */

/**
 * Builds an accessible `aria-label` that begins with the control's visible
 * label text followed by supplementary context (WCAG 2.2 SC 2.5.3 / G208).
 *
 * If the supplementary context already begins with the visible text
 * (case-insensitively), returns the normalized context directly without
 * duplicating the prefix.
 */
export function buildVisiblePrefixAriaLabel(
  visibleLabel: string,
  supplementaryContext: string,
  separator = ': ',
): string {
  const visible = visibleLabel.replace(/\s+/g, ' ').trim();
  const context = supplementaryContext.replace(/\s+/g, ' ').trim();
  if (!visible) return context;
  if (!context) return visible;
  if (context.toLowerCase().startsWith(visible.toLowerCase())) {
    return context;
  }
  return `${visible}${separator}${context}`;
}
