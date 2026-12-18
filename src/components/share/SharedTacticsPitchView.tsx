/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only 2D pitch view for v2 `tactics` share links.
 * Renders only decoded URL payload fields with zero local storage or network calls.
 */

import React, { useMemo, useState } from 'react';
import { BarChart3, ShieldCheck } from 'lucide-react';
import type { ShareTacticSlot, ShareV2TacticsPayload } from '../../utils/shareSummary';
import { resolveShareSlotCoords } from '../../utils/formationCoords';
import { MISSING_VALUE } from '../../utils/formatting';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import { SectionHeading } from '../ui/SectionHeading';
import { SharedModeChrome, SharedPrivacyFooter } from './SharedModeChrome';

type PitchPhaseView = 'ip' | 'oop' | 'dual';
const PITCH_PHASE_TABS: ReadonlyArray<{ id: PitchPhaseView; label: string }> = [
  { id: 'ip', label: 'In-Possession' },
  { id: 'oop', label: 'Out-of-Possession' },
  { id: 'dual', label: 'Dual-Phase' },
];
const PITCH_PHASE_IDS: readonly PitchPhaseView[] = ['ip', 'oop', 'dual'];

interface SharedTacticsPitchViewProps {
  payload: ShareV2TacticsPayload;
  onOpenOwnHub: () => void;
}

function abbreviateRole(role: string): string {
  const cleaned = role.trim();
  if (!cleaned) return '--';
  const words = cleaned.split(/[\s-]+/).filter(Boolean);
  if (words.length === 1) return cleaned.slice(0, 4).toUpperCase();
  return words
    .map((word) => word[0])
    .join('')
    .slice(0, 4)
    .toUpperCase();
}

function shortPlayerName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) return name.slice(0, 14);
  const last = parts[parts.length - 1];
  if (last.length >= 12) return last.slice(0, 14);
  return `${parts[0][0]}. ${last}`.slice(0, 16);
}

function formatStars(stars: number | null): string {
  if (stars === null) return MISSING_VALUE;
  return `${stars.toFixed(1)}★`;
}

export const SharedTacticsPitchView: React.FC<SharedTacticsPitchViewProps> = ({
  payload,
  onOpenOwnHub,
}) => {
  const [phase, setPhase] = useState<PitchPhaseView>('dual');
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const { getTablistProps, getTabProps, getPanelProps } = useRovingTablist<PitchPhaseView>({
    items: PITCH_PHASE_IDS,
    activeId: phase,
    onChange: setPhase,
    ariaLabel: 'Tactical phase view',
    idPrefix: 'shared-tactics-phase',
  });

  const positionedSlots = useMemo(
    () =>
      payload.slots.map((slot, index) => ({
        slot,
        index,
        coords: resolveShareSlotCoords(payload.f, slot.id, slot.l, index),
      })),
    [payload.f, payload.slots],
  );

  const safeSelectedIndex =
    selectedIndex >= 0 && selectedIndex < positionedSlots.length ? selectedIndex : 0;
  const selectedSlot: ShareTacticSlot | null = positionedSlots[safeSelectedIndex]?.slot ?? null;

  const assignedCount = useMemo(
    () => payload.slots.filter((slot) => slot.n && slot.n !== 'Unassigned').length,
    [payload.slots],
  );

  const instructionGroups = useMemo(() => {
    const groups: Array<{ label: string; items: string[] }> = [];
    if (payload.ti?.ip?.length) groups.push({ label: 'In-Possession', items: payload.ti.ip });
    if (payload.ti?.tr?.length) groups.push({ label: 'In-Transition', items: payload.ti.tr });
    if (payload.ti?.oop?.length) groups.push({ label: 'Out-of-Possession', items: payload.ti.oop });
    return groups;
  }, [payload.ti]);

  const subtitleParts = [payload.f, payload.p, payload.m].filter(Boolean);

  return (
    <SharedModeChrome
      club={payload.club}
      saveDate={payload.saveDate}
      created={payload.created}
      modeLabel="Tactic link"
      maxWidthClass="max-w-6xl"
      headerRight={
        (payload.rd !== null || payload.rds) && (
          <div
            data-testid="shared-rest-defense-badge"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-2 text-xs font-semibold text-slate-100 tabular-nums self-start md:self-auto"
          >
            <ShieldCheck aria-hidden="true" className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              {payload.rd !== null ? `Rest-Defence ${payload.rd}/100` : 'Rest-Defence'}
              {payload.rds ? ` · ${payload.rds}` : ''}
            </span>
          </div>
        )
      }
    >
      {/* Balanced Two-Column Layout */}
      <section
        aria-label="Shared tactic pitch and details"
        className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      >
        {/* Left Column: Interactive 2D Pitch Card (7 cols) */}
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              <SectionHeading
                level={2}
                scale="card"
                className="text-sm sm:text-base font-semibold text-white truncate"
              >
                {subtitleParts.join(' · ')}
              </SectionHeading>
            </div>

            <div
              {...getTablistProps()}
              className="inline-flex p-1 rounded-lg bg-slate-950 border border-slate-800 self-start sm:self-auto"
            >
              {PITCH_PHASE_TABS.map((tab, index) => {
                const active = phase === tab.id;
                return (
                  <button
                    key={tab.id}
                    {...getTabProps(tab.id, index)}
                    className={`min-h-[36px] px-2 sm:px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      active ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {positionedSlots.length === 0 ? (
            <div
              {...getPanelProps(phase)}
              className="rounded-xl border border-slate-800 bg-slate-950 p-8 text-center text-sm text-slate-400"
            >
              No starting XI slots were included in this tactic link.
            </div>
          ) : (
            <div
              {...getPanelProps(phase)}
              data-testid="shared-tactics-pitch"
              className="relative w-full aspect-[3/4] sm:aspect-[10/11] rounded-xl bg-emerald-950/60 border border-emerald-500/25 overflow-hidden select-none"
            >
              {/* Pitch markings */}
              <div
                aria-hidden="true"
                className="absolute inset-3 sm:inset-4 border border-emerald-400/20 rounded-md pointer-events-none"
              >
                <div className="absolute top-1/2 left-0 right-0 h-px bg-emerald-400/20" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-24 h-24 sm:w-28 sm:h-28 rounded-full border border-emerald-400/20" />
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-emerald-400/35" />
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-44 sm:w-52 h-20 sm:h-24 border-b border-x border-emerald-400/20" />
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-20 sm:w-24 h-8 border-b border-x border-emerald-400/20" />
                <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-44 sm:w-52 h-20 sm:h-24 border-t border-x border-emerald-400/20" />
                <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-20 sm:w-24 h-8 border-t border-x border-emerald-400/20" />
              </div>

              {/* Clickable Player Nodes */}
              {positionedSlots.map(({ slot, index, coords }) => {
                const isSelected = index === safeSelectedIndex;
                const roleSummary =
                  phase === 'ip'
                    ? abbreviateRole(slot.ip)
                    : phase === 'oop'
                      ? abbreviateRole(slot.oop)
                      : `${abbreviateRole(slot.ip)} / ${abbreviateRole(slot.oop)}`;
                const fitValue =
                  phase === 'ip'
                    ? (slot.if ?? slot.f)
                    : phase === 'oop'
                      ? (slot.of ?? slot.f)
                      : slot.f;
                const highFit = fitValue !== null && fitValue >= 85;
                const shortName = shortPlayerName(slot.n);
                const srContextParts: string[] = [];
                if (shortName !== slot.n) {
                  srContextParts.push(slot.n);
                }
                srContextParts.push(`In-Possession ${slot.ip}`, `Out-of-Possession ${slot.oop}`);

                return (
                  <button
                    key={`${slot.id}-${index}`}
                    type="button"
                    data-testid={`shared-pitch-slot-${slot.id}`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedIndex(index)}
                    style={{ left: `${coords.x}%`, top: `${coords.y}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-lg"
                  >
                    <span
                      className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full border-2 flex items-center justify-center text-xs font-bold tabular-nums transition-all ${
                        isSelected
                          ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200 ring-4 ring-emerald-400/25'
                          : highFit
                            ? 'bg-slate-900 border-emerald-400/70 text-white group-hover:border-emerald-300'
                            : 'bg-slate-900 border-sky-400/70 text-white group-hover:border-emerald-300'
                      }`}
                    >
                      {slot.l}
                    </span>{' '}
                    <span
                      className={`flex flex-col items-center rounded-md border px-1 sm:px-2 py-0.5 max-w-[74px] sm:max-w-[116px] ${
                        isSelected
                          ? 'bg-slate-950 border-emerald-400/60'
                          : 'bg-slate-950 border-slate-700/80'
                      }`}
                    >
                      <span
                        className={`text-xs font-semibold leading-tight truncate max-w-[66px] sm:max-w-[104px] ${
                          isSelected ? 'text-emerald-300' : 'text-slate-100'
                        }`}
                      >
                        {shortName}
                      </span>{' '}
                      <span className="text-xs text-slate-400 tabular-nums leading-tight whitespace-nowrap">
                        <span className="hidden sm:inline">{roleSummary}</span>
                        {fitValue !== null ? (
                          <span className="text-sky-300 font-medium">
                            <span className="hidden sm:inline"> · </span>
                            {fitValue}%
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="sr-only">{` (${srContextParts.join(', ')})`}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Selected Slot Inspector, Team Instructions & Summary (5 cols) */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          {selectedSlot && (
            <section
              aria-label="Selected slot details"
              data-testid="shared-slot-inspector"
              className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 flex flex-col gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <SectionHeading
                  level={2}
                  scale="card"
                  className="type-label uppercase tracking-wider text-slate-400"
                >
                  Selected slot
                </SectionHeading>
                <span className="rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-xs font-semibold text-slate-100">
                  {selectedSlot.l}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-400/60 flex items-center justify-center text-xs font-bold text-emerald-300 shrink-0">
                    {selectedSlot.l}
                  </div>
                  <div className="min-w-0">
                    <SectionHeading
                      level={3}
                      scale="card"
                      className="text-base font-bold text-white truncate"
                    >
                      {selectedSlot.n}
                    </SectionHeading>
                    <p className="text-xs text-slate-400">Slot {selectedSlot.id}</p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-lg font-bold text-sky-300 tabular-nums">
                    {selectedSlot.f !== null ? `${selectedSlot.f}%` : MISSING_VALUE}
                  </div>
                  <div className="text-xs font-semibold text-emerald-300 tabular-nums">
                    {formatStars(selectedSlot.s)}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2">
                  <span className="text-xs text-slate-400">In-Possession Role</span>
                  <span className="text-xs sm:text-sm font-medium text-slate-100 text-right tabular-nums">
                    {selectedSlot.ip}
                    {selectedSlot.if !== undefined && selectedSlot.if !== null
                      ? ` (${selectedSlot.if}%)`
                      : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2">
                  <span className="text-xs text-slate-400">Out-of-Possession Role</span>
                  <span className="text-xs sm:text-sm font-medium text-slate-100 text-right tabular-nums">
                    {selectedSlot.oop}
                    {selectedSlot.of !== undefined && selectedSlot.of !== null
                      ? ` (${selectedSlot.of}%)`
                      : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2">
                  <span className="text-xs text-slate-400">Combined Fit</span>
                  <span className="text-xs sm:text-sm font-semibold text-sky-300 tabular-nums">
                    {selectedSlot.f !== null ? `${selectedSlot.f}%` : MISSING_VALUE} ·{' '}
                    {formatStars(selectedSlot.s)}
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* Team Instructions Card */}
          <section
            aria-label="Team instructions"
            className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 flex flex-col gap-3"
          >
            <SectionHeading
              level={2}
              scale="card"
              className="type-label uppercase tracking-wider text-slate-400"
            >
              Team instructions
            </SectionHeading>
            {instructionGroups.length === 0 ? (
              <p className="text-xs text-slate-400">
                No custom team instructions were included in this tactic snapshot.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {instructionGroups.map((group) => (
                  <div key={group.label} className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      {group.label}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {group.items.map((chip) => (
                        <span
                          key={`${group.label}-${chip}`}
                          className="rounded-md border border-slate-700 bg-slate-800/70 px-3 py-1 text-xs font-medium text-slate-100"
                        >
                          {chip}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Compact Summary Bar */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm text-slate-200 tabular-nums">
              <BarChart3 aria-hidden="true" className="w-4 h-4 text-sky-400 shrink-0" />
              <span>
                Avg XI Fit{' '}
                <strong className="font-semibold text-sky-300">
                  {payload.af !== null ? `${payload.af}%` : MISSING_VALUE}
                </strong>{' '}
                · {assignedCount}/11 Assigned
              </span>
            </div>
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Read-only XI
            </span>
          </div>

          <SharedPrivacyFooter onOpenOwnHub={onOpenOwnHub} />
        </div>
      </section>
    </SharedModeChrome>
  );
};
