/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared browser evaluation expression for auditing WCAG 2.2 SC 1.3.1 / G141
 * heading outline order, monotonic visual font-size scale, and minimum h2 size.
 *
 * Consumed by `scripts/a11y-audit.mjs`, `scripts/e2e-seeded.mjs`, and
 * `scripts/probe-visual-hierarchy.mjs`.
 */

export const HEADING_HIERARCHY_AUDIT_EXPR = `(() => {
  const isExposedToAT = (el) => {
    if (el.closest('[aria-hidden="true"], [inert]')) return false;
    const ownStyle = getComputedStyle(el);
    if (ownStyle.visibility === 'hidden' || ownStyle.visibility === 'collapse') return false;
    for (let node = el; node; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return false;
    }
    return true;
  };

  const isVisuallyHidden = (el) => {
    if (el.classList.contains('sr-only')) return true;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (rect.width <= 1 && rect.height <= 1 && style.overflow === 'hidden') return true;
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clip === 'rect(0, 0, 0, 0)') return true;
    return false;
  };

  const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
    .filter(isExposedToAT)
    .map((el) => ({
      level: Number(el.tagName.slice(1)),
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 50),
      fontSize: parseFloat(getComputedStyle(el).fontSize),
      visuallyHidden: isVisuallyHidden(el),
    }));

  const levelJumpViolations = [];
  let prev = null;
  for (const current of headings) {
    if (prev && current.level > prev.level + 1) {
      levelJumpViolations.push({
        from: prev.tag,
        fromText: prev.text,
        to: current.tag,
        toText: current.text,
      });
    }
    prev = current;
  }

  // Visual heading-scale monotonicity: on visible headings, a deeper heading level
  // (e.g. h3) must not render visually larger than a higher heading level (e.g. h2).
  const visualInversions = [];
  const visibleByLevel = new Map();
  for (const h of headings) {
    if (h.visuallyHidden || !Number.isFinite(h.fontSize) || h.fontSize <= 0) continue;
    if (!visibleByLevel.has(h.level)) visibleByLevel.set(h.level, []);
    visibleByLevel.get(h.level).push(h);
  }
  const levels = [...visibleByLevel.keys()].sort((a, b) => a - b);
  for (let i = 0; i < levels.length; i += 1) {
    for (let j = i + 1; j < levels.length; j += 1) {
      const higherLevel = levels[i];
      const lowerLevel = levels[j];
      const minHigher = visibleByLevel
        .get(higherLevel)
        .reduce((best, item) => (item.fontSize < best.fontSize ? item : best));
      const maxLower = visibleByLevel
        .get(lowerLevel)
        .reduce((best, item) => (item.fontSize > best.fontSize ? item : best));
      if (maxLower.fontSize > minHigher.fontSize + 0.5) {
        visualInversions.push({
          higherTag: minHigher.tag,
          higherText: minHigher.text,
          higherSize: Number(minHigher.fontSize.toFixed(1)),
          lowerTag: maxLower.tag,
          lowerText: maxLower.text,
          lowerSize: Number(maxLower.fontSize.toFixed(1)),
        });
      }
    }
  }

  const undersizedH2 = [];
  for (const h of visibleByLevel.get(2) || []) {
    if (h.fontSize < 13.5) {
      undersizedH2.push({
        tag: h.tag,
        text: h.text,
        fontSize: Number(h.fontSize.toFixed(1)),
      });
    }
  }

  return JSON.stringify({
    headingCount: headings.length,
    levelJumpViolations,
    visualInversions,
    undersizedH2,
  });
})()`;
