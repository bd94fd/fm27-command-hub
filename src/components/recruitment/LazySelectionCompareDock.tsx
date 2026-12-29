/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import { useCompareTrayTargets } from '../../context/CompareTrayContext';
import { LazyBoundary } from '../LazyBoundary';
import type { SelectionCompareDockProps } from './SelectionCompareDock';

const SelectionCompareDock = createRetryableLazy(
  () =>
    import('./SelectionCompareDock').then((m) => ({
      default: m.SelectionCompareDock,
    })),
  'LazySelectionCompareDock:SelectionCompareDock',
);

/**
 * Lightweight compare-tray gate that defers downloading `SelectionCompareDock`
 * (and `shared-lazy-compare`) until the user adds at least one player to the tray.
 */
export const LazySelectionCompareDock: React.FC<SelectionCompareDockProps> = React.memo((props) => {
  const targets = useCompareTrayTargets();
  const { onSingleShortlistTargetChange } = props;

  useEffect(() => {
    if (targets.length === 0) {
      onSingleShortlistTargetChange?.(false);
    }
  }, [targets.length, onSingleShortlistTargetChange]);

  if (targets.length === 0) {
    return null;
  }

  return (
    <LazyBoundary
      scopeLabel="Player Compare Tray"
      fallback={<span className="sr-only" aria-hidden="true" />}
    >
      <SelectionCompareDock {...props} />
    </LazyBoundary>
  );
});
