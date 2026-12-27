/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { PresetTeamInstructions } from '../../services/fmStorage';
import {
  DEFAULT_PRESET_MENTALITY,
  EMPTY_PRESET_TEAM_INSTRUCTIONS,
  FM27_MENTALITY_OPTIONS,
  getInstructionGroupsForPhase,
  toggleTeamInstruction,
  type InstructionPhase,
} from '../../utils/tacticalSynergyEngine';
import { DisclosureButton } from '../DisclosureButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { PrimaryButton } from '../ui/PrimaryButton';
import { captureEvent } from '../../utils/telemetry';

export interface PresetTeamInstructionsEditorProps {
  presetName: string;
  mentality?: string;
  teamInstructions?: PresetTeamInstructions;
  readOnly?: boolean;
  canLoadFromSave: boolean;
  saveTacticLabel?: string;
  onChangeMentality: (mentality: string) => void;
  onChangeTeamInstructions: (instructions: PresetTeamInstructions) => void;
  onCopyToPreset?: () => void;
  onLoadFromSave?: () => void;
  onResetDefaults: () => void;
}

const PHASE_META: ReadonlyArray<{
  phase: InstructionPhase;
  heading: string;
  headingTone: string;
  activeChipCls: string;
}> = [
  {
    phase: 'inPossession',
    heading: 'In Possession',
    headingTone: 'text-emerald-700 dark:text-emerald-400',
    activeChipCls:
      'bg-emerald-500/15 border-emerald-500/50 text-emerald-800 dark:text-emerald-300 font-semibold',
  },
  {
    phase: 'inTransition',
    heading: 'In Transition',
    headingTone: 'text-amber-700 dark:text-amber-300',
    activeChipCls:
      'bg-amber-500/15 border-amber-500/50 text-amber-800 dark:text-amber-300 font-semibold',
  },
  {
    phase: 'outOfPossession',
    heading: 'Out of Possession',
    headingTone: 'text-sky-700 dark:text-sky-400',
    activeChipCls: 'bg-sky-500/15 border-sky-500/50 text-sky-800 dark:text-sky-300 font-semibold',
  },
];

export const PresetTeamInstructionsEditor: React.FC<PresetTeamInstructionsEditorProps> = ({
  presetName,
  mentality,
  teamInstructions,
  readOnly = false,
  canLoadFromSave,
  saveTacticLabel,
  onChangeMentality,
  onChangeTeamInstructions,
  onCopyToPreset,
  onLoadFromSave,
  onResetDefaults,
}) => {
  const [showAllGroups, setShowAllGroups] = useState(false);
  const mentalitySelectId = useId();
  const expandedGroupsId = useId();

  const activeMentality = mentality || DEFAULT_PRESET_MENTALITY;
  const currentInstructions = teamInstructions ?? EMPTY_PRESET_TEAM_INSTRUCTIONS;

  const totalActiveCount =
    currentInstructions.inPossession.length +
    currentInstructions.inTransition.length +
    currentInstructions.outOfPossession.length;

  const hasCustomizations = totalActiveCount > 0 || activeMentality !== DEFAULT_PRESET_MENTALITY;

  const handleToggle = (phase: InstructionPhase, label: string) => {
    if (readOnly) return;
    const nextInstructions = toggleTeamInstruction(currentInstructions, phase, label);
    const nextActiveCount =
      nextInstructions.inPossession.length +
      nextInstructions.inTransition.length +
      nextInstructions.outOfPossession.length;
    captureEvent('tactics_preset_instructions_updated', {
      action: 'instruction_toggled',
      phase,
      active_instruction_count: nextActiveCount,
    });
    onChangeTeamInstructions(nextInstructions);
  };

  return (
    <section
      aria-label="Team Instructions Editor"
      data-testid="team-instructions-editor"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-4"
    >
      {/* Header Row: Title + Mentality Selector/Pill + Copy to Preset / Load from Save / Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800/80">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-1.5">
            <SlidersHorizontal className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
            <SectionHeading
              level={2}
              scale="section"
              className="text-slate-900 dark:text-slate-100"
            >
              {readOnly ? 'Team Instructions · Save Tactic (Read-Only)' : 'Team Instructions'}
            </SectionHeading>
            {!readOnly && (
              <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
                · {presetName}
              </span>
            )}
          </div>

          {readOnly ? (
            <StatusBadge data-testid="save-mode-mentality-pill" tone="positive" size="sm">
              Mentality: {activeMentality}
            </StatusBadge>
          ) : (
            <div className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-0 desktop-shell:py-1">
              <label
                htmlFor={mentalitySelectId}
                className="type-meta font-medium text-slate-600 dark:text-slate-400"
              >
                Mentality
              </label>
              <select
                id={mentalitySelectId}
                value={activeMentality}
                onChange={(e) => {
                  const nextMentality = e.target.value;
                  if (nextMentality === activeMentality) return;
                  captureEvent('tactics_preset_instructions_updated', {
                    action: 'mentality_changed',
                    active_instruction_count: totalActiveCount,
                  });
                  onChangeMentality(nextMentality);
                }}
                className="bg-transparent border-0 p-0 pr-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 focus:outline-none focus:ring-0 cursor-pointer min-h-[44px] desktop-shell:min-h-[30px]"
              >
                {FM27_MENTALITY_OPTIONS.map((opt) => (
                  <option
                    key={opt}
                    value={opt}
                    className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {readOnly ? (
            <PrimaryButton
              size="sm"
              onClick={onCopyToPreset ?? onLoadFromSave}
              className="min-h-[44px] desktop-shell:min-h-[36px]"
            >
              Copy to Preset to Edit
            </PrimaryButton>
          ) : (
            <>
              <button
                type="button"
                disabled={!canLoadFromSave}
                onClick={onLoadFromSave}
                title={
                  canLoadFromSave
                    ? `Copy mentality & instructions from ${saveTacticLabel || 'active save tactic'}`
                    : 'Import a .fm save to load decoded team instructions'
                }
                className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                Load from Save
              </button>

              <button
                type="button"
                disabled={!hasCustomizations}
                onClick={onResetDefaults}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Reset to Defaults</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* 3-Column Phase Instructions Matrix */}
      <div id={expandedGroupsId} className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PHASE_META.map(({ phase, heading, headingTone, activeChipCls }) => {
          const activeList = currentInstructions[phase];
          const activeLower = new Set(activeList.map((i) => i.toLowerCase()));
          const groups = getInstructionGroupsForPhase(phase);

          // In compact mode, show quickOptions + any active instruction from other groups
          const compactChips: string[] = [];
          const seenCompact = new Set<string>();
          for (const g of groups) {
            for (const opt of g.quickOptions) {
              if (!seenCompact.has(opt.toLowerCase())) {
                seenCompact.add(opt.toLowerCase());
                compactChips.push(opt);
              }
            }
          }
          for (const activeItem of activeList) {
            if (!seenCompact.has(activeItem.toLowerCase())) {
              seenCompact.add(activeItem.toLowerCase());
              compactChips.push(activeItem);
            }
          }

          return (
            <div key={phase} className="flex flex-col gap-2 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className={`type-label uppercase tracking-wider ${headingTone}`}>
                  {heading}
                </span>
                {activeList.length > 0 && (
                  <span className="type-meta font-mono text-slate-500 dark:text-slate-400">
                    {activeList.length} active
                  </span>
                )}
              </div>

              {!showAllGroups ? (
                <div className="flex flex-wrap gap-2 desktop-shell:gap-1.5">
                  {compactChips.map((label) => {
                    const isActive = activeLower.has(label.toLowerCase());
                    return (
                      <button
                        key={label}
                        type="button"
                        disabled={readOnly}
                        aria-pressed={isActive}
                        onClick={() => handleToggle(phase, label)}
                        className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md border text-xs transition-colors text-left ${
                          readOnly ? 'cursor-default' : 'cursor-pointer'
                        } ${
                          isActive
                            ? activeChipCls
                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-400 dark:hover:border-slate-600'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {groups.map((group) => (
                    <div key={group.id} className="space-y-1">
                      <div className="type-meta text-slate-500 dark:text-slate-400 font-medium">
                        {group.label}
                      </div>
                      <div className="flex flex-wrap gap-2 desktop-shell:gap-1.5">
                        {group.options.map((label) => {
                          const isActive = activeLower.has(label.toLowerCase());
                          return (
                            <button
                              key={label}
                              type="button"
                              disabled={readOnly}
                              aria-pressed={isActive}
                              onClick={() => handleToggle(phase, label)}
                              className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md border text-xs transition-colors text-left ${
                                readOnly ? 'cursor-default' : 'cursor-pointer'
                              } ${
                                isActive
                                  ? activeChipCls
                                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-400 dark:hover:border-slate-600'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer: Toggle full canonical FM27 instruction groups */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/70">
        <span className="type-meta text-slate-500 dark:text-slate-400">
          Mutually exclusive groups auto-swap when toggled · {totalActiveCount} active
        </span>
        <DisclosureButton
          expanded={showAllGroups}
          controlsId={expandedGroupsId}
          alwaysMounted
          onClick={() => setShowAllGroups((prev) => !prev)}
          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 px-3 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
        >
          <span>{showAllGroups ? 'Compact View' : 'All FM27 Instructions'}</span>
          {showAllGroups ? (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </DisclosureButton>
      </div>
    </section>
  );
};
