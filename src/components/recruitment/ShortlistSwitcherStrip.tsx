/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Compact custom shortlist switcher strip with inline New List creation form
 * and per-list delete control. Keeps sibling buttons flat (zero nested
 * interactive elements).
 */

import React, { useId, useState } from 'react';
import { DisclosureButton } from '../DisclosureButton';
import { Plus, Trash2, X } from 'lucide-react';
import type { ShortlistRecord } from '../../types/fm27';
import { useCurrency } from '../../context/CurrencyContext';
import { formatClubMoney } from '../../utils/formatting';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { PrimaryButton } from '../ui/PrimaryButton';

export const IN_GAME_SHORTLIST_ID = '__in_game__';
export const EXPIRING_MARKET_LIST_ID = '__expiring_market__';
export const RELEASE_CLAUSES_MARKET_LIST_ID = '__release_clauses_market__';
export const SURPLUS_POOL_MARKET_LIST_ID = '__surplus_pool_market__';

export interface ShortlistSwitcherStripProps {
  inGameCount: number;
  expiringMarketCount?: number;
  releaseClausesCount?: number;
  surplusPoolCount?: number;
  shortlists: readonly ShortlistRecord[];
  activeListId: string;
  onSelectList: (listId: string) => void;
  onCreateShortlist?: (name: string, description: string) => void;
  onDeleteShortlist?: (id: string) => void;
  embedded?: boolean;
}

export const ShortlistSwitcherStrip: React.FC<ShortlistSwitcherStripProps> = ({
  inGameCount,
  expiringMarketCount = 0,
  releaseClausesCount = 0,
  surplusPoolCount = 0,
  shortlists,
  activeListId,
  onSelectList,
  onCreateShortlist,
  onDeleteShortlist,
  embedded = false,
}) => {
  const { currencySymbol } = useCurrency();
  const [isCreating, setIsCreating] = useState(false);
  const createFormId = useId();
  const [draftName, setDraftName] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const focusHandoff = useInlineFocusHandoff();

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = draftName.trim();
    if (!trimmedName || !onCreateShortlist) return;
    focusHandoff.requestFocus(['new-list', 'in-game']);
    onCreateShortlist(trimmedName, draftNote.trim());
    setDraftName('');
    setDraftNote('');
    setIsCreating(false);
  };

  return (
    <div className="space-y-2">
      <div
        role="region"
        aria-label="Shortlist switcher"
        className={`flex items-center overflow-x-auto no-scrollbar ${
          embedded ? 'gap-1.5 desktop-shell:gap-1 pb-0' : 'gap-2 pb-1'
        }`}
      >
        <button
          ref={focusHandoff.registerTarget('in-game')}
          type="button"
          aria-pressed={activeListId === IN_GAME_SHORTLIST_ID}
          onClick={() => onSelectList(IN_GAME_SHORTLIST_ID)}
          className={`min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center gap-1.5 px-3 desktop-shell:px-2 py-2 desktop-shell:py-1 rounded-lg border text-xs font-semibold transition cursor-pointer shrink-0 whitespace-nowrap ${
            activeListId === IN_GAME_SHORTLIST_ID
              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
          }`}
        >
          <span className="tabular-nums">In-Game Shortlist ({inGameCount})</span>
        </button>

        <button
          type="button"
          aria-pressed={activeListId === EXPIRING_MARKET_LIST_ID}
          onClick={() => onSelectList(EXPIRING_MARKET_LIST_ID)}
          className={`min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center gap-1.5 px-3 desktop-shell:px-2 py-2 desktop-shell:py-1 rounded-lg border text-xs font-semibold transition cursor-pointer shrink-0 whitespace-nowrap ${
            activeListId === EXPIRING_MARKET_LIST_ID
              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
          }`}
        >
          <span className="tabular-nums">Expiring ({expiringMarketCount})</span>
        </button>

        <button
          type="button"
          aria-pressed={activeListId === RELEASE_CLAUSES_MARKET_LIST_ID}
          onClick={() => onSelectList(RELEASE_CLAUSES_MARKET_LIST_ID)}
          className={`min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center gap-1.5 px-3 desktop-shell:px-2 py-2 desktop-shell:py-1 rounded-lg border text-xs font-semibold transition cursor-pointer shrink-0 whitespace-nowrap ${
            activeListId === RELEASE_CLAUSES_MARKET_LIST_ID
              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
          }`}
        >
          <span className="tabular-nums">Release Clauses ({releaseClausesCount})</span>
        </button>

        <button
          type="button"
          aria-pressed={activeListId === SURPLUS_POOL_MARKET_LIST_ID}
          onClick={() => onSelectList(SURPLUS_POOL_MARKET_LIST_ID)}
          className={`min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center gap-1.5 px-3 desktop-shell:px-2 py-2 desktop-shell:py-1 rounded-lg border text-xs font-semibold transition cursor-pointer shrink-0 whitespace-nowrap ${
            activeListId === SURPLUS_POOL_MARKET_LIST_ID
              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
              : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
          }`}
        >
          <span className="tabular-nums">Surplus / League Pool ({surplusPoolCount})</span>
        </button>

        {shortlists.map((list) => {
          const isActive = activeListId === list.id;
          return (
            <div
              key={list.id}
              className={`inline-flex items-center rounded-lg border shrink-0 transition ${
                isActive
                  ? 'bg-emerald-500/15 border-emerald-500/45'
                  : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
              }`}
            >
              <button
                ref={focusHandoff.registerTarget(`list:${list.id}`)}
                type="button"
                aria-pressed={isActive}
                onClick={() => onSelectList(list.id)}
                className={`min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center gap-1.5 pl-4 desktop-shell:pl-3 pr-2 py-1.5 desktop-shell:py-1 rounded-l-lg text-xs font-medium cursor-pointer whitespace-nowrap ${
                  isActive ? 'text-emerald-300 font-semibold' : 'text-slate-200 hover:text-white'
                }`}
              >
                <span className="max-w-[160px] truncate">{list.name}</span>
                <span className="font-mono tabular-nums text-slate-400">
                  ({list.playerIds.length})
                </span>
              </button>
              {onDeleteShortlist && (
                <button
                  type="button"
                  aria-label={`Delete ${list.name}`}
                  title={`Delete ${list.name}`}
                  onClick={() => {
                    const orderedIds = shortlists.map((item) => item.id);
                    focusHandoff.requestFocus([
                      ...resolveNeighborFocusKeys(orderedIds, list.id, 'list:'),
                      'in-game',
                      'new-list',
                    ]);
                    onDeleteShortlist(list.id);
                  }}
                  className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-[30px] inline-flex items-center justify-center rounded-r-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800/70 transition cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}

        {onCreateShortlist && (
          <DisclosureButton
            ref={focusHandoff.registerTarget('new-list')}
            expanded={isCreating}
            controlsId={createFormId}
            onClick={() => setIsCreating((prev) => !prev)}
            className="min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center gap-1 px-4 desktop-shell:px-2 py-1.5 desktop-shell:py-1 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-dashed border-slate-600 text-slate-200 text-xs font-medium transition cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New List</span>
          </DisclosureButton>
        )}
      </div>

      {isCreating && onCreateShortlist && (
        <form
          id={createFormId}
          onSubmit={handleSubmit}
          aria-label="Create custom shortlist"
          className="rounded-xl border border-emerald-500/35 bg-slate-900/70 p-3 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="List name (e.g. Summer Window Targets)"
            aria-label="Custom shortlist name"
            required
            className="flex-1 min-w-[180px] min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 surface-recessed px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <input
            type="text"
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            placeholder={`Optional note (e.g. Left-footed wingbacks <= ${formatClubMoney(5_000_000, currencySymbol)})`}
            aria-label="Custom shortlist note"
            className="flex-1 min-w-[180px] min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 surface-recessed px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <div className="flex items-center gap-1.5 shrink-0">
            <PrimaryButton type="submit" disabled={!draftName.trim()}>
              Create List
            </PrimaryButton>
            <button
              type="button"
              onClick={() => {
                focusHandoff.requestFocus(['new-list', 'in-game']);
                setIsCreating(false);
                setDraftName('');
                setDraftNote('');
              }}
              aria-label="Cancel creating shortlist"
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800/70 text-slate-300 hover:text-white transition cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
