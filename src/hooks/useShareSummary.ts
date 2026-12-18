/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useState } from 'react';

/** `?share=` carries a read-only report; everything else is the owner's own hub. */
export function parseShareToken(search: string): string | null {
  if (!search) return null;
  const token = new URLSearchParams(search).get('share');
  return token && token.trim() ? token.trim() : null;
}

/** The same page without `?share=`, so the owner can leave the read-only view. */
export function stripShareParam(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('share');
  return `${url.pathname}${url.search}${url.hash}`;
}

export type ShareConversionMode = 'club' | 'tactics' | 'shortlist';
export type ShareEntryAction = 'open_hub' | 'try_sample_club';

export interface ShareEntryIntent {
  mode: ShareConversionMode;
  action: ShareEntryAction;
}

export interface ShareSummaryState {
  shareToken: string | null;
  shareEntryIntent: ShareEntryIntent | null;
  openOwnHub: (mode?: ShareConversionMode) => void;
  trySampleClubFromShare: (mode?: ShareConversionMode) => void;
  consumeShareEntryIntent: () => void;
}

function isShareConversionMode(value: unknown): value is ShareConversionMode {
  return value === 'club' || value === 'tactics' || value === 'shortlist';
}

export function useShareSummary(): ShareSummaryState {
  const [shareToken, setShareToken] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : parseShareToken(window.location.search),
  );
  const [shareEntryIntent, setShareEntryIntent] = useState<ShareEntryIntent | null>(null);

  const leaveShareView = useCallback((action: ShareEntryAction, mode?: ShareConversionMode) => {
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', stripShareParam(window.location.href));
    }
    if (isShareConversionMode(mode)) {
      setShareEntryIntent({ mode, action });
    } else if (action === 'try_sample_club') {
      setShareEntryIntent({ mode: 'club', action });
    } else {
      setShareEntryIntent(null);
    }
    setShareToken(null);
  }, []);

  const openOwnHub = useCallback(
    (mode?: ShareConversionMode) => {
      leaveShareView('open_hub', mode);
    },
    [leaveShareView],
  );

  const trySampleClubFromShare = useCallback(
    (mode?: ShareConversionMode) => {
      leaveShareView('try_sample_club', mode);
    },
    [leaveShareView],
  );

  const consumeShareEntryIntent = useCallback(() => {
    setShareEntryIntent(null);
  }, []);

  return {
    shareToken,
    shareEntryIntent,
    openOwnHub,
    trySampleClubFromShare,
    consumeShareEntryIntent,
  };
}
